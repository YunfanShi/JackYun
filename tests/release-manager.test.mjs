import test from 'node:test';
import assert from 'node:assert/strict';
import {
  bumpSemver,
  checkStatus,
  compareSemver,
  renderDeveloperChangelog,
  renderDocsIndex,
  renderUserReleaseNotes,
  validateManifest,
} from '../scripts/release-manager.mjs';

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
