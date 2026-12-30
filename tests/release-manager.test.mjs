import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  bumpSemver,
  checkStatus,
  compareSemver,
  extractReleaseNotesForTag,
  renderDeveloperChangelog,
  renderDocsIndex,
  renderUserReleaseNotes,
  validateManifest,
} from '../scripts/release-manager.mjs';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

test('bumpSemver handles patch, minor, major, and explicit versions', () => {
  assert.equal(bumpSemver('0.4.0', 'patch'), '0.4.1');
  assert.equal(bumpSemver('0.4.0', 'minor'), '0.5.0');
  assert.equal(bumpSemver('0.4.0', 'major'), '1.0.0');
  assert.equal(bumpSemver('0.4.0', '0.4.2'), '0.4.2');
  assert.throws(() => bumpSemver('0.4.0', '0.4.0'), /must be greater/);
  assert.throws(() => bumpSemver('0.4.0', '0.3.9'), /must be greater/);
});

test('compareSemver orders versions accurately', () => {
  assert.equal(compareSemver('0.4.0', '0.3.10'), 1);
  assert.equal(compareSemver('0.4.0', '0.4.0'), 0);
  assert.equal(compareSemver('0.3.9', '0.3.10'), -1);
});

test('validateManifest catches missing user/developer tracks and version mismatch', () => {
  const bad = {
    currentVersion: '0.4.0',
    releases: [
      { version: '0.3.0', date: '2026-12-12' },
    ],
  };
  const errs = validateManifest(bad);
  assert.ok(errs.some((e) => e.includes('does not match currentVersion')));
  assert.ok(errs.some((e) => e.includes('user is required')));
  assert.ok(errs.some((e) => e.includes('developer is required')));
});

test('renderUserReleaseNotes, renderDeveloperChangelog, and renderDocsIndex emit dual-track markdown', () => {
  const sample = {
    currentVersion: '1.0.0',
    portalBaseVersion: '3.86.2',
    updatedAt: '2026-12-12',
    releases: [
      {
        version: '1.0.0',
        date: '2026-12-12',
        channel: 'stable',
        user: {
          title: '更快更顺手',
          summary: '整体启动更快，日常复习更省心。',
          categories: ['界面与体验'],
          highlights: [{ label: '打开速度翻倍', detail: '冷启动几乎秒开，不再卡顿。' }],
        },
        developer: {
          title: 'Formal Release',
          summary: 'First formal release.',
          categories: ['稳定性'],
          changes: { added: ['Feature A'], changed: ['Tweak B'], fixed: ['Bug C'] },
        },
        breaking: false,
      },
    ],
  };
  const userMd = renderUserReleaseNotes(sample);
  assert.match(userMd, /## v1\.0\.0 · 2026-12-12/);
  assert.match(userMd, /- \*\*打开速度翻倍\*\*：冷启动几乎秒开/);

  const devMd = renderDeveloperChangelog(sample);
  assert.match(devMd, /## \[v1\.0\.0\] - 2026-12-12/);
  assert.match(devMd, /#### Added\n- Feature A/);
  assert.match(devMd, /#### Fixed\n- Bug C/);

  const idx = renderDocsIndex(sample);
  assert.match(idx, /\| `v1\.0\.0` \| 2026-12-12 \| stable \| 更快更顺手 \| 1 \| \+1 \/ ~1 \/ !1 \|/);
});

test('repository version targets and dual-track docs are all in sync with releases.json', async () => {
  const report = await checkStatus();
  assert.equal(report.schemaErrors.length, 0, `Schema errors: ${report.schemaErrors.join('; ')}`);
  for (const item of report.checks) {
    assert.equal(item.ok, true, `Version drift in ${item.name}: ${item.actual}`);
  }
  assert.equal(report.allOk, true);
});

test('extractReleaseNotesForTag extracts ONLY the single matching version section (with CHANGELOG fallback)', () => {
  const releaseNotesMd = [
    '# JackYun Desktop 更新说明（用户版）',
    '',
    '## v0.6.7 · 2026-12-29',
    '',
    '### 本版亮点',
    '- 修复自动更新回滚',
    '',
    '## v0.6.6 · 2026-12-29',
    '',
    '### 旧版内容',
    '- 不应出现在 v0.6.7 发布说明中',
  ].join('\n');

  const changelogMd = [
    '# Developer Changelog',
    '',
    '## [v0.6.8] - 2026-12-30',
    '',
    '### Only in Changelog',
    '- Fixed release workflow',
    '',
    '## [v0.6.7] - 2026-12-29',
    '',
    '### Older dev entry',
  ].join('\n');

  const v067 = extractReleaseNotesForTag('v0.6.7', { releaseNotesMd, changelogMd });
  assert.match(v067, /^## v0\.6\.7 · 2026-12-29/);
  assert.match(v067, /修复自动更新回滚/);
  assert.doesNotMatch(v067, /v0\.6\.6/);
  assert.doesNotMatch(v067, /旧版内容/);

  // Prerelease tag falls back cleanly to base semver section
  const v067Beta = extractReleaseNotesForTag('v0.6.7-beta.1', { releaseNotesMd, changelogMd });
  assert.match(v067Beta, /^## v0\.6\.7 · 2026-12-29/);
  assert.doesNotMatch(v067Beta, /v0\.6\.6/);

  // Missing from RELEASE_NOTES.md -> falls back to CHANGELOG.md single section
  const v068 = extractReleaseNotesForTag('v0.6.8', { releaseNotesMd, changelogMd });
  assert.match(v068, /^## \[v0\.6\.8\] - 2026-12-30/);
  assert.match(v068, /Fixed release workflow/);
  assert.doesNotMatch(v068, /v0\.6\.7/);

  // CLI smoke check against real repo RELEASE_NOTES.md
  const cliOut = execFileSync(process.execPath, [join(REPO_ROOT, 'scripts/release-manager.mjs'), 'notes', '--tag', 'v0.6.7'], {
    encoding: 'utf8',
  });
  assert.match(cliOut, /^## v0\.6\.7 · /);
  assert.doesNotMatch(cliOut, /## v0\.6\.6/);
});

test('release-desktop.yml uploads only current companion zip and single-version release notes', () => {
  const wf = readFileSync(join(REPO_ROOT, '.github/workflows/release-desktop.yml'), 'utf8');
  assert.doesNotMatch(wf, /--notes-file RELEASE_NOTES\.md/, 'Must NOT dump entire RELEASE_NOTES.md into GitHub Release');
  assert.match(wf, /release-manager\.mjs notes --tag/, 'Must extract single-version notes for current tag');
  assert.doesNotMatch(wf, /jackyun-companion-v\*\.zip/, 'Must NOT glob-copy all historical companion zips');
  assert.match(wf, /COMPANION_MANIFEST=.*companion-release\.json/, 'Must resolve current companion zip from companion-release.json');
});
