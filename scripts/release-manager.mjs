#!/usr/bin/env node
/**
 * JackYun Desktop — Unified Dual-Track Version & Changelog Manager
 *
 * Single source of truth: ./releases.json
 * Generates BOTH:
 *   - RELEASE_NOTES.md  (User-facing: plain language, user impact, zero jargon)
 *   - CHANGELOG.md      (Developer-facing: technical Added/Changed/Fixed details)
 *   - docs/releases/INDEX.md
 *   - overlays/desktop-releases.generated.ts
 *
 * Usage:
 *   node scripts/release-manager.mjs status
 *   node scripts/release-manager.mjs check
 *   node scripts/release-manager.mjs sync
 *   node scripts/release-manager.mjs release \
 *     --bump patch|minor|major|x.y.z \
 *     --user-title "给用户看的大白话标题" \
 *     --user-summary "一句话说明对用户有什么提升" \
 *     --highlight "亮点标题|对用户的具体改善" \
 *     --dev-title "给开发者看的技术标题" \
 *     --dev-summary "技术摘要" \
 *     --added "技术新增项" --changed "技术变更项" --fixed "技术修复项" \
 *     [--user-categories "语音与朗读,界面与体验"] \
 *     [--dev-categories "AI 与学习,稳定性"] \
 *     [--channel stable|beta] [--commit] [--tag]
 */

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const RELEASES_PATH = join(ROOT, 'releases.json');
const PACKAGE_JSON_PATH = join(ROOT, 'package.json');
const TAURI_CONF_PATH = join(ROOT, 'src-tauri', 'tauri.conf.json');
const CARGO_TOML_PATH = join(ROOT, 'src-tauri', 'Cargo.toml');
const ANDROID_GRADLE_PATH = join(ROOT, 'android', 'app', 'build.gradle.kts');
const USER_RELEASE_NOTES_PATH = join(ROOT, 'RELEASE_NOTES.md');
const DEV_CHANGELOG_PATH = join(ROOT, 'CHANGELOG.md');
const DOCS_RELEASES_INDEX = join(ROOT, 'docs', 'releases', 'INDEX.md');
const OVERLAY_RELEASES_TS = join(ROOT, 'overlays', 'desktop-releases.generated.ts');

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)$/;

export function parseSemver(version) {
  const m = SEMVER_RE.exec(String(version || '').trim());
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

export function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) throw new Error(`Invalid semver comparison: ${a} vs ${b}`);
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1;
  }
  return 0;
}

export function bumpSemver(current, bump) {
  const parsed = parseSemver(current);
  if (!parsed) throw new Error(`Invalid current version: ${current}`);
  if (SEMVER_RE.test(bump)) {
    if (compareSemver(bump, current) <= 0) {
      throw new Error(`New version ${bump} must be greater than current ${current}`);
    }
    return bump;
  }
  const [maj, min, pat] = parsed;
  if (bump === 'major') return `${maj + 1}.0.0`;
  if (bump === 'minor') return `${maj}.${min + 1}.0`;
  if (bump === 'patch') return `${maj}.${min}.${pat + 1}`;
  throw new Error(`Invalid --bump value "${bump}". Expected patch, minor, major, or X.Y.Z`);
}

export function validateManifest(data) {
  const errors = [];
  if (!data || typeof data !== 'object') {
    return ['releases.json root must be an object'];
  }
  if (!parseSemver(data.currentVersion)) {
    errors.push(`Invalid currentVersion: ${data.currentVersion}`);
  }
  if (!Array.isArray(data.releases) || data.releases.length === 0) {
    errors.push('releases must be a non-empty array');
    return errors;
  }
  if (data.releases[0].version !== data.currentVersion) {
    errors.push(
      `Latest release version (${data.releases[0].version}) does not match currentVersion (${data.currentVersion})`,
    );
  }
  const seen = new Set();
  for (let i = 0; i < data.releases.length; i += 1) {
    const r = data.releases[i];
    if (!parseSemver(r.version)) errors.push(`releases[${i}].version invalid: ${r.version}`);
    if (seen.has(r.version)) errors.push(`Duplicate version in releases.json: ${r.version}`);
    seen.add(r.version);
    if (i > 0 && parseSemver(r.version) && parseSemver(data.releases[i - 1].version)) {
      if (compareSemver(data.releases[i - 1].version, r.version) <= 0) {
        errors.push(
          `releases must be strictly descending by SemVer: ${data.releases[i - 1].version} -> ${r.version}`,
        );
      }
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(r.date || ''))) {
      errors.push(`releases[${i}].date must be YYYY-MM-DD: ${r.date}`);
    }
    if (!r.user || typeof r.user !== 'object') {
      errors.push(`releases[${i}].user is required`);
    } else {
      if (!r.user.title || typeof r.user.title !== 'string') errors.push(`releases[${i}].user.title is required`);
      if (!r.user.summary || typeof r.user.summary !== 'string') errors.push(`releases[${i}].user.summary is required`);
      if (!Array.isArray(r.user.highlights) || r.user.highlights.length === 0) {
        errors.push(`releases[${i}].user.highlights must be a non-empty array`);
      } else {
        for (let j = 0; j < r.user.highlights.length; j += 1) {
          const h = r.user.highlights[j];
          if (!h?.label || !h?.detail) {
            errors.push(`releases[${i}].user.highlights[${j}] requires both label and detail`);
          }
        }
      }
    }
    if (!r.developer || typeof r.developer !== 'object') {
      errors.push(`releases[${i}].developer is required`);
    } else {
      if (!r.developer.title || typeof r.developer.title !== 'string') {
        errors.push(`releases[${i}].developer.title is required`);
      }
      if (!r.developer.summary || typeof r.developer.summary !== 'string') {
        errors.push(`releases[${i}].developer.summary is required`);
      }
    }
  }
  return errors;
}

export function renderUserReleaseNotes(data) {
  const lines = [
    '# JackYun Desktop 更新说明（用户版）',
    '',
    '> 面向日常使用者的版本亮点记录，用通俗语言说明每次更新带来的实际改善。如需查看模块、接口与代码级变更，请查阅 [`CHANGELOG.md`](./CHANGELOG.md)。',
    '',
    `- **当前版本**：\`v${data.currentVersion}\``,
    `- **最近更新**：${data.updatedAt || data.releases[0]?.date || ''}`,
    '',
  ];

  for (const rel of data.releases) {
    const channelTag = rel.channel && rel.channel !== 'stable' ? `（${rel.channel}）` : '';
    lines.push(`## v${rel.version} · ${rel.date}${channelTag}`);
    lines.push('');
    lines.push(`### ${rel.user.title}`);
    lines.push('');
    lines.push(rel.user.summary);
    lines.push('');
    for (const h of rel.user.highlights || []) {
      lines.push(`- **${h.label}**：${h.detail}`);
    }
    lines.push('');
  }

  return `${lines.join('\n').trimEnd()}\n`;
}

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extractMarkdownVersionSection(markdown, targetVersions) {
  if (typeof markdown !== 'string' || !markdown.trim()) return null;
  const lines = markdown.split(/\r?\n/);
  const headingRe = /^##\s+\[?v(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\]?(?=\s|·|-|\(|$)/i;

  for (const ver of targetVersions) {
    const exactRe = new RegExp(`^##\\s+\\[?v${escapeRegExp(ver)}\\]?(?=\\s|·|-|\\(|$)`, 'i');
    const startIdx = lines.findIndex((line) => exactRe.test(line.trim()));
    if (startIdx !== -1) {
      let endIdx = lines.length;
      for (let i = startIdx + 1; i < lines.length; i += 1) {
        if (headingRe.test(lines[i].trim())) {
          endIdx = i;
          break;
        }
      }
      return `${lines.slice(startIdx, endIdx).join('\n').trim()}\n`;
    }
  }
  return null;
}

function extractFirstMarkdownVersionSection(markdown) {
  if (typeof markdown !== 'string' || !markdown.trim()) return null;
  const lines = markdown.split(/\r?\n/);
  const headingRe = /^##\s+\[?v(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\]?(?=\s|·|-|\(|$)/i;
  const startIdx = lines.findIndex((line) => headingRe.test(line.trim()));
  if (startIdx === -1) return null;
  let endIdx = lines.length;
  for (let i = startIdx + 1; i < lines.length; i += 1) {
    if (headingRe.test(lines[i].trim())) {
      endIdx = i;
      break;
    }
  }
  return `${lines.slice(startIdx, endIdx).join('\n').trim()}\n`;
}

/**
 * Extracts ONLY the single version section matching `tag` (e.g. "v0.6.7" or "0.6.7-beta.1")
 * from RELEASE_NOTES.md, falling back to CHANGELOG.md, then the latest section in RELEASE_NOTES.md.
 */
export function extractReleaseNotesForTag(tag, { releaseNotesMd = '', changelogMd = '' } = {}) {
  const rawTag = String(tag || '').trim();
  const stripped = rawTag.replace(/^v/i, '');
  const baseSemverMatch = stripped.match(/^(\d+\.\d+\.\d+)/);
  const candidates = [];
  if (stripped) candidates.push(stripped);
  if (baseSemverMatch && baseSemverMatch[1] !== stripped) candidates.push(baseSemverMatch[1]);

  if (candidates.length > 0) {
    const fromUserNotes = extractMarkdownVersionSection(releaseNotesMd, candidates);
    if (fromUserNotes) return fromUserNotes;
    const fromChangelog = extractMarkdownVersionSection(changelogMd, candidates);
    if (fromChangelog) return fromChangelog;
  }

  const latestUser = extractFirstMarkdownVersionSection(releaseNotesMd);
  if (latestUser) return latestUser;
  const latestDev = extractFirstMarkdownVersionSection(changelogMd);
  if (latestDev) return latestDev;

  return `## ${rawTag || 'Release'}\n\nRelease ${rawTag || 'latest'}\n`;
}

export function renderDeveloperChangelog(data) {
  const lines = [
    '# Developer Changelog · JackYun Desktop',
    '',
    '> 面向开发者的技术变更日志（由 `releases.json` 自动生成，请勿手工直接编辑）。面向用户的通俗更新说明见 [`RELEASE_NOTES.md`](./RELEASE_NOTES.md)。',
    '',
    `- **Current Desktop Version**: \`v${data.currentVersion}\``,
    `- **Portal Base Version**: \`v${data.portalBaseVersion || '3.86.2'}\``,
    `- **Last Updated**: ${data.updatedAt || data.releases[0]?.date || ''}`,
    '',
  ];

  for (const rel of data.releases) {
    const channelTag = rel.channel && rel.channel !== 'stable' ? ` (${rel.channel})` : '';
    const dev = rel.developer;
    lines.push(`## [v${rel.version}] - ${rel.date}${channelTag}`);
    lines.push('');
    lines.push(`### ${dev.title}`);
    lines.push('');
    lines.push(dev.summary);
    lines.push('');
    const changes = dev.changes || {};
    if (Array.isArray(changes.added) && changes.added.length > 0) {
      lines.push('#### Added');
      for (const item of changes.added) lines.push(`- ${item}`);
      lines.push('');
    }
    if (Array.isArray(changes.changed) && changes.changed.length > 0) {
      lines.push('#### Changed');
      for (const item of changes.changed) lines.push(`- ${item}`);
      lines.push('');
    }
    if (Array.isArray(changes.fixed) && changes.fixed.length > 0) {
      lines.push('#### Fixed');
      for (const item of changes.fixed) lines.push(`- ${item}`);
      lines.push('');
    }
  }

  return `${lines.join('\n').trimEnd()}\n`;
}

export function renderDocsIndex(data) {
  const lines = [
    '# JackYun Desktop 版本发布索引',
    '',
    '> 由 `releases.json` 自动同步生成：',
    '> - **用户版更新说明**：[`RELEASE_NOTES.md`](../../RELEASE_NOTES.md)（通俗易懂，只写实际体验变化）',
    '> - **开发者技术日志**：[`CHANGELOG.md`](../../CHANGELOG.md)（模块、接口、参数与迁移明细）',
    '> - **版本管理规范**：[`docs/version-management.md`](../version-management.md)',
    '',
    '| 版本 | 发布日期 | 通道 | 用户版主题 | 亮点数 | 技术变更（增/改/修） |',
    '|---|---|---|---|---:|---|',
  ];
  for (const rel of data.releases) {
    const hl = rel.user?.highlights?.length ?? 0;
    const added = rel.developer?.changes?.added?.length ?? 0;
    const changed = rel.developer?.changes?.changed?.length ?? 0;
    const fixed = rel.developer?.changes?.fixed?.length ?? 0;
    lines.push(
      `| \`v${rel.version}\` | ${rel.date} | ${rel.channel || 'stable'} | ${rel.user.title} | ${hl} | +${added} / ~${changed} / !${fixed} |`,
    );
  }
  lines.push('');
  return `${lines.join('\n')}`;
}

export function renderOverlayTs(data) {
  return `// AUTO-GENERATED from releases.json by scripts/release-manager.mjs — DO NOT EDIT MANUALLY.

export interface DesktopUserHighlight {
  label: string;
  detail: string;
}

export interface DesktopUserReleaseNotes {
  title: string;
  summary: string;
  categories: string[];
  highlights: DesktopUserHighlight[];
}

export interface DesktopDeveloperChanges {
  added: string[];
  changed: string[];
  fixed: string[];
}

export interface DesktopDeveloperReleaseNotes {
  title: string;
  summary: string;
  categories: string[];
  changes: DesktopDeveloperChanges;
}

export interface DesktopReleaseEntry {
  version: string;
  date: string;
  channel: string;
  user: DesktopUserReleaseNotes;
  developer: DesktopDeveloperReleaseNotes;
  breaking: boolean;
}

export const DESKTOP_CURRENT_VERSION = ${JSON.stringify(data.currentVersion)};
export const DESKTOP_PORTAL_BASE_VERSION = ${JSON.stringify(data.portalBaseVersion || '3.86.2')};
export const DESKTOP_RELEASES_UPDATED_AT = ${JSON.stringify(data.updatedAt || data.releases[0]?.date || '')};

export const DESKTOP_RELEASES: DesktopReleaseEntry[] = ${JSON.stringify(data.releases, null, 2)};
`;
}

async function readCargoVersion() {
  const text = await readFile(CARGO_TOML_PATH, 'utf8');
  const m = text.match(/^version\s*=\s*"([^"]+)"/m);
  return m ? m[1] : null;
}

async function writeCargoVersion(version) {
  const text = await readFile(CARGO_TOML_PATH, 'utf8');
  const next = text.replace(/^(version\s*=\s*")[^"]+(")/m, `$1${version}$2`);
  if (next === text) return;
  await writeFile(CARGO_TOML_PATH, next, 'utf8');
}

function semverToAndroidVersionCode(version) {
  const parsed = parseSemver(version);
  if (!parsed) return null;
  const [maj, min, pat] = parsed;
  return maj * 10000 + min * 100 + pat;
}

async function writeAndroidGradleVersion(version) {
  if (!existsSync(ANDROID_GRADLE_PATH)) return;
  const code = semverToAndroidVersionCode(version);
  if (code === null) return;
  const text = await readFile(ANDROID_GRADLE_PATH, 'utf8');
  const next = text
    .replace(/(versionCode\s*=\s*)\d+/, `$1${code}`)
    .replace(/(versionName\s*=\s*")[^"]+(")/, `$1${version}$2`);
  if (next === text) return;
  await writeFile(ANDROID_GRADLE_PATH, next, 'utf8');
}

async function readJson(filePath) {
  return JSON.parse(await readFile(filePath, 'utf8'));
}

export async function checkStatus(rootDir = ROOT) {
  const relPath = join(rootDir, 'releases.json');
  const data = await readJson(relPath);
  const schemaErrors = validateManifest(data);

  const pkg = await readJson(join(rootDir, 'package.json'));
  const tauri = await readJson(join(rootDir, 'src-tauri', 'tauri.conf.json'));
  const cargoText = await readFile(join(rootDir, 'src-tauri', 'Cargo.toml'), 'utf8');
  const cargoMatch = cargoText.match(/^version\s*=\s*"([^"]+)"/m);
  const cargoVersion = cargoMatch ? cargoMatch[1] : null;

  const expectedUserNotes = renderUserReleaseNotes(data);
  const expectedDevChangelog = renderDeveloperChangelog(data);
  const expectedIndex = renderDocsIndex(data);
  const expectedOverlay = renderOverlayTs(data);

  const actualUserNotes = existsSync(join(rootDir, 'RELEASE_NOTES.md'))
    ? await readFile(join(rootDir, 'RELEASE_NOTES.md'), 'utf8')
    : null;
  const actualDevChangelog = existsSync(join(rootDir, 'CHANGELOG.md'))
    ? await readFile(join(rootDir, 'CHANGELOG.md'), 'utf8')
    : null;
  const actualIndex = existsSync(join(rootDir, 'docs', 'releases', 'INDEX.md'))
    ? await readFile(join(rootDir, 'docs', 'releases', 'INDEX.md'), 'utf8')
    : null;
  const actualOverlay = existsSync(join(rootDir, 'overlays', 'desktop-releases.generated.ts'))
    ? await readFile(join(rootDir, 'overlays', 'desktop-releases.generated.ts'), 'utf8')
    : null;

  const androidGradlePath = join(rootDir, 'android', 'app', 'build.gradle.kts');
  let androidCheck = null;
  if (existsSync(androidGradlePath)) {
    const gradleText = await readFile(androidGradlePath, 'utf8');
    const vnMatch = gradleText.match(/versionName\s*=\s*"([^"]+)"/);
    const vcMatch = gradleText.match(/versionCode\s*=\s*(\d+)/);
    const actualVn = vnMatch ? vnMatch[1] : null;
    const actualVc = vcMatch ? Number(vcMatch[1]) : null;
    const expectedVc = semverToAndroidVersionCode(data.currentVersion);
    androidCheck = {
      name: 'android/app/build.gradle.kts',
      actual: `${actualVn || 'missing'} (code ${actualVc ?? 'missing'})`,
      ok: actualVn === data.currentVersion && actualVc === expectedVc,
    };
  }

  const target = data.currentVersion;
  const checks = [
    { name: 'package.json', actual: pkg.version, ok: pkg.version === target },
    { name: 'src-tauri/tauri.conf.json', actual: tauri.version, ok: tauri.version === target },
    { name: 'src-tauri/Cargo.toml', actual: cargoVersion, ok: cargoVersion === target },
    ...(androidCheck ? [androidCheck] : []),
    { name: 'RELEASE_NOTES.md', actual: actualUserNotes === expectedUserNotes ? 'synced' : 'out-of-sync', ok: actualUserNotes === expectedUserNotes },
    { name: 'CHANGELOG.md', actual: actualDevChangelog === expectedDevChangelog ? 'synced' : 'out-of-sync', ok: actualDevChangelog === expectedDevChangelog },
    { name: 'docs/releases/INDEX.md', actual: actualIndex === expectedIndex ? 'synced' : 'out-of-sync', ok: actualIndex === expectedIndex },
    { name: 'overlays/desktop-releases.generated.ts', actual: actualOverlay === expectedOverlay ? 'synced' : 'out-of-sync', ok: actualOverlay === expectedOverlay },
  ];

  const allOk = schemaErrors.length === 0 && checks.every((c) => c.ok);
  return { currentVersion: target, portalBaseVersion: data.portalBaseVersion, schemaErrors, checks, allOk };
}

export async function syncAll() {
  const data = await readJson(RELEASES_PATH);
  const errors = validateManifest(data);
  if (errors.length > 0) {
    throw new Error(`releases.json validation failed:\n- ${errors.join('\n- ')}`);
  }
  const version = data.currentVersion;

  const pkg = await readJson(PACKAGE_JSON_PATH);
  if (pkg.version !== version) {
    pkg.version = version;
    await writeFile(PACKAGE_JSON_PATH, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');
  }

  const tauri = await readJson(TAURI_CONF_PATH);
  if (tauri.version !== version) {
    tauri.version = version;
    await writeFile(TAURI_CONF_PATH, `${JSON.stringify(tauri, null, 2)}\n`, 'utf8');
  }

  if ((await readCargoVersion()) !== version) {
    await writeCargoVersion(version);
  }

  await writeAndroidGradleVersion(version);

  await writeFile(USER_RELEASE_NOTES_PATH, renderUserReleaseNotes(data), 'utf8');
  await writeFile(DEV_CHANGELOG_PATH, renderDeveloperChangelog(data), 'utf8');

  await mkdir(dirname(DOCS_RELEASES_INDEX), { recursive: true });
  await writeFile(DOCS_RELEASES_INDEX, renderDocsIndex(data), 'utf8');

  await writeFile(OVERLAY_RELEASES_TS, renderOverlayTs(data), 'utf8');

  return { version, releaseCount: data.releases.length };
}

function parseArgs(argv) {
  const flags = { highlight: [], added: [], changed: [], fixed: [] };
  const positional = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) {
      positional.push(arg);
      continue;
    }
    const key = arg.slice(2);
    if (key === 'commit' || key === 'breaking') {
      flags[key] = true;
      continue;
    }
    if (key === 'tag') {
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        flags.tag = next;
        i += 1;
      } else {
        flags.tag = true;
      }
      continue;
    }
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) {
      throw new Error(`Missing value for --${key}`);
    }
    i += 1;
    if (key === 'highlight' || key === 'added' || key === 'changed' || key === 'fixed') {
      flags[key].push(next);
    } else {
      flags[key] = next;
    }
  }
  return { command: positional[0] || 'status', positional, flags };
}

function parseHighlightItem(raw) {
  const idx = raw.indexOf('|');
  if (idx === -1) {
    return { label: raw.trim(), detail: raw.trim() };
  }
  return { label: raw.slice(0, idx).trim(), detail: raw.slice(idx + 1).trim() };
}

async function runRelease(flags) {
  const data = await readJson(RELEASES_PATH);
  const errors = validateManifest(data);
  if (errors.length > 0) {
    throw new Error(`releases.json validation failed:\n- ${errors.join('\n- ')}`);
  }
  if (!flags.bump) throw new Error('Missing --bump (patch | minor | major | X.Y.Z)');

  const userTitle = flags['user-title'] || flags.title;
  const userSummary = flags['user-summary'] || flags.summary;
  const devTitle = flags['dev-title'] || userTitle;
  const devSummary = flags['dev-summary'] || userSummary;

  if (!userTitle) throw new Error('Missing --user-title "..."');
  if (!userSummary) throw new Error('Missing --user-summary "..."');
  if (flags.highlight.length === 0) {
    throw new Error('Provide at least one user highlight via --highlight "标题|通俗说明"');
  }
  if (flags.added.length === 0 && flags.changed.length === 0 && flags.fixed.length === 0) {
    throw new Error('Provide at least one developer change via --added, --changed, or --fixed');
  }

  const nextVersion = bumpSemver(data.currentVersion, flags.bump);
  const today = flags.date || new Date().toLocaleDateString('en-CA');
  const splitCats = (val, fallback) =>
    val
      ? String(val)
          .split(/[,，]/)
          .map((s) => s.trim())
          .filter(Boolean)
      : fallback;

  const entry = {
    version: nextVersion,
    date: today,
    channel: flags.channel || 'stable',
    user: {
      title: String(userTitle).trim(),
      summary: String(userSummary).trim(),
      categories: splitCats(flags['user-categories'], ['界面与体验']),
      highlights: flags.highlight.map(parseHighlightItem),
    },
    developer: {
      title: String(devTitle).trim(),
      summary: String(devSummary).trim(),
      categories: splitCats(flags['dev-categories'] || flags.categories, ['稳定性']),
      changes: {
        added: flags.added,
        changed: flags.changed,
        fixed: flags.fixed,
      },
    },
    breaking: Boolean(flags.breaking),
  };

  data.currentVersion = nextVersion;
  data.updatedAt = today;
  data.releases.unshift(entry);
  await writeFile(RELEASES_PATH, `${JSON.stringify(data, null, 2)}\n`, 'utf8');

  const synced = await syncAll();
  console.log(`Released JackYun Desktop v${synced.version} (${synced.releaseCount} total releases synced).`);

  if (flags.commit || flags.tag) {
    const filesToAdd = [
      'releases.json',
      'package.json',
      'src-tauri/tauri.conf.json',
      'src-tauri/Cargo.toml',
      'RELEASE_NOTES.md',
      'CHANGELOG.md',
      'docs/releases/INDEX.md',
      'overlays/desktop-releases.generated.ts',
    ];
    const addRes = spawnSync('git', ['add', ...filesToAdd], { cwd: ROOT, stdio: 'inherit' });
    if (addRes.status !== 0) throw new Error('git add failed');
    const commitRes = spawnSync(
      'git',
      ['commit', '-m', `chore(release): v${nextVersion} - ${entry.developer.title}`],
      { cwd: ROOT, stdio: 'inherit' },
    );
    if (commitRes.status !== 0) throw new Error('git commit failed');
    if (flags.tag) {
      const tagRes = spawnSync(
        'git',
        ['tag', '-a', `v${nextVersion}`, '-m', `JackYun Desktop v${nextVersion}: ${entry.user.title}`],
        { cwd: ROOT, stdio: 'inherit' },
      );
      if (tagRes.status !== 0) throw new Error('git tag failed');
    }
  }
}

async function main() {
  const { command, positional, flags } = parseArgs(process.argv.slice(2));
  if (command === 'status' || command === 'check') {
    const report = await checkStatus();
    console.log(`JackYun Desktop Version Status (source: releases.json -> v${report.currentVersion}, portal base: v${report.portalBaseVersion})`);
    if (report.schemaErrors.length > 0) {
      console.error('Schema errors:');
      for (const err of report.schemaErrors) console.error(`  - ${err}`);
    }
    for (const item of report.checks) {
      console.log(`  [${item.ok ? 'OK' : 'DRIFT'}] ${item.name}: ${item.actual}`);
    }
    if (!report.allOk) {
      console.error('\nRun `npm run version:sync` to reconcile all files with releases.json.');
      process.exit(1);
    }
    return;
  }
  if (command === 'sync') {
    const synced = await syncAll();
    console.log(`Synced JackYun Desktop v${synced.version} across manifests, RELEASE_NOTES.md (User), CHANGELOG.md (Developer), docs/releases/INDEX.md, and overlays.`);
    return;
  }
  if (command === 'release') {
    await runRelease(flags);
    return;
  }
  if (command === 'notes') {
    const tag = (typeof flags.tag === 'string' ? flags.tag : '') || positional[1] || process.env.GITHUB_REF_NAME || '';
    const releaseNotesMd = existsSync(USER_RELEASE_NOTES_PATH) ? await readFile(USER_RELEASE_NOTES_PATH, 'utf8') : '';
    const changelogMd = existsSync(DEV_CHANGELOG_PATH) ? await readFile(DEV_CHANGELOG_PATH, 'utf8') : '';
    const body = extractReleaseNotesForTag(tag, { releaseNotesMd, changelogMd });
    if (flags.out) {
      await writeFile(resolve(flags.out), body, 'utf8');
    } else {
      process.stdout.write(body);
    }
    return;
  }
  throw new Error(`Unknown command "${command}". Expected: status | check | sync | release | notes`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(`[release-manager] ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
