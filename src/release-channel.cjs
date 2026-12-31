'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const RELEASE_CHANNELS = Object.freeze({
  stable: Object.freeze({
    id: 'stable',
    label: 'Stable · 稳定版',
    appName: 'JackYun Desktop',
    bundleId: 'top.jackyun.desktop',
    localPort: 45817,
    fallbackPorts: Object.freeze([45817, 45818, 45819]),
    lanPort: 45820,
    dataDirName: 'top.jackyun.desktop',
    branchPattern: 'main',
    tauriConfigOverlay: null,
  }),
  beta: Object.freeze({
    id: 'beta',
    label: 'Beta · 测试版',
    appName: 'JackYun Beta',
    bundleId: 'top.jackyun.desktop.beta',
    localPort: 45822,
    fallbackPorts: Object.freeze([45822, 45823, 45824]),
    lanPort: 45825,
    dataDirName: 'top.jackyun.desktop.beta',
    branchPattern: 'release/*',
    tauriConfigOverlay: 'src-tauri/tauri.beta.conf.json',
  }),
  dev: Object.freeze({
    id: 'dev',
    label: 'Dev · 开发版',
    appName: 'JackYun Dev',
    bundleId: 'top.jackyun.desktop.dev',
    localPort: 45827,
    fallbackPorts: Object.freeze([45827, 45828, 45829]),
    lanPort: 45830,
    dataDirName: 'top.jackyun.desktop.dev',
    branchPattern: 'develop / feature/*',
    tauriConfigOverlay: 'src-tauri/tauri.dev.conf.json',
  }),
});

const ALL_DESKTOP_CANDIDATE_PORTS = Object.freeze([
  ...RELEASE_CHANNELS.stable.fallbackPorts,
  ...RELEASE_CHANNELS.beta.fallbackPorts,
  ...RELEASE_CHANNELS.dev.fallbackPorts,
]);

function normalizeChannel(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'dev' || s === 'nightly' || s === 'canary') return 'dev';
  if (s === 'beta' || s === 'rc' || s === 'preview') return 'beta';
  return 'stable';
}

function getActiveReleaseChannel(env = process.env) {
  if (env?.JACKYUN_CHANNEL) {
    return RELEASE_CHANNELS[normalizeChannel(env.JACKYUN_CHANNEL)];
  }
  const dataDir = String(env?.JACKYUN_DESKTOP_DATA_DIR || '').toLowerCase();
  if (dataDir.endsWith('.dev') || dataDir.includes('/top.jackyun.desktop.dev')) return RELEASE_CHANNELS.dev;
  if (dataDir.endsWith('.beta') || dataDir.includes('/top.jackyun.desktop.beta')) return RELEASE_CHANNELS.beta;
  return RELEASE_CHANNELS.stable;
}

function classifyReleaseTag(tagName, isPrerelease = false) {
  const tag = String(tagName || '').toLowerCase();
  if (/-dev(?:\.|$|-)|-nightly(?:\.|$|-)|-canary(?:\.|$|-)/.test(tag)) return 'dev';
  if (/-beta(?:\.|$|-)|-rc(?:\.|$|-)|-alpha(?:\.|$|-)/.test(tag) || isPrerelease) return 'beta';
  return 'stable';
}

function releaseMatchesChannel(release, channelId = 'stable') {
  if (!release || release.draft) return false;
  const ch = normalizeChannel(channelId);
  const relTrack = classifyReleaseTag(release.tag_name || release.name, Boolean(release.prerelease));
  if (ch === 'stable') return relTrack === 'stable' && !release.prerelease;
  if (ch === 'beta') return relTrack === 'stable' || relTrack === 'beta';
  return true; // dev accepts dev + beta + stable
}

function selectReleaseForChannel(releases, channelId = 'stable') {
  if (!Array.isArray(releases)) return null;
  for (const rel of releases) {
    if (releaseMatchesChannel(rel, channelId)) return rel;
  }
  return null;
}

const SEEDABLE_SQLITE_FILES = [
  'learning.sqlite',
  'focus.sqlite',
  'cue-images.sqlite',
  'ai-chats.sqlite',
  'ai-memory.sqlite',
  'kb.sqlite',
  'agent-goals-jobs.sqlite',
];

function resolveDefaultStableDataDir() {
  const appSupport = path.join(os.homedir(), 'Library', 'Application Support');
  const primary = path.join(appSupport, RELEASE_CHANNELS.stable.dataDirName);
  if (fs.existsSync(primary)) return primary;
  const legacy = path.join(appSupport, 'JackYun Desktop');
  if (fs.existsSync(legacy)) return legacy;
  return primary;
}

function copySqliteReadOnly(srcPath, dstPath) {
  // Always open Stable DB strictly read-only; never write to or lock Stable.
  if (fs.existsSync(dstPath)) fs.rmSync(dstPath, { force: true });
  if (fs.existsSync(`${dstPath}-wal`)) fs.rmSync(`${dstPath}-wal`, { force: true });
  if (fs.existsSync(`${dstPath}-shm`)) fs.rmSync(`${dstPath}-shm`, { force: true });

  let db = null;
  try {
    db = new DatabaseSync(srcPath, { readOnly: true });
    const escaped = dstPath.replace(/'/g, "''");
    db.exec(`VACUUM INTO '${escaped}'`);
    return true;
  } catch {
    // Fallback: raw read-only file copy (+ WAL/SHM if present)
    try {
      fs.copyFileSync(srcPath, dstPath);
      if (fs.existsSync(`${srcPath}-wal`)) fs.copyFileSync(`${srcPath}-wal`, `${dstPath}-wal`);
      if (fs.existsSync(`${srcPath}-shm`)) fs.copyFileSync(`${srcPath}-shm`, `${dstPath}-shm`);
      return true;
    } catch {
      return false;
    }
  } finally {
    try { db?.close(); } catch {}
  }
}

/**
 * Safely seeds a Beta/Dev channel's isolated data directory with a read-only
 * snapshot of Stable's SQLite databases and Markdown notes.
 * Guarantees Stable is NEVER mutated and Dev/Beta edits remain 100% isolated.
 */
function seedChannelFromStableReadOnly({
  channelId = getActiveReleaseChannel().id,
  targetDataDir,
  stableDataDir = resolveDefaultStableDataDir(),
  force = false,
} = {}) {
  const ch = normalizeChannel(channelId);
  if (ch === 'stable') return { seeded: false, reason: 'already_stable', filesCopied: [], notesCopied: 0 };
  if (!targetDataDir || !stableDataDir) return { seeded: false, reason: 'missing_dir', filesCopied: [], notesCopied: 0 };

  const resolvedTarget = path.resolve(targetDataDir);
  const resolvedStable = path.resolve(stableDataDir);
  if (resolvedTarget === resolvedStable) return { seeded: false, reason: 'same_dir', filesCopied: [], notesCopied: 0 };
  if (!fs.existsSync(resolvedStable)) return { seeded: false, reason: 'stable_not_found', filesCopied: [], notesCopied: 0 };

  fs.mkdirSync(resolvedTarget, { recursive: true });
  const targetLearning = path.join(resolvedTarget, 'learning.sqlite');
  if (!force && fs.existsSync(targetLearning)) {
    return { seeded: false, reason: 'already_initialized', filesCopied: [], notesCopied: 0 };
  }

  const filesCopied = [];
  for (const name of SEEDABLE_SQLITE_FILES) {
    const src = path.join(resolvedStable, name);
    if (!fs.existsSync(src)) continue;
    const dst = path.join(resolvedTarget, name);
    if (copySqliteReadOnly(src, dst)) filesCopied.push(name);
  }

  let notesCopied = 0;
  const srcNotes = path.join(resolvedStable, 'notes');
  const dstNotes = path.join(resolvedTarget, 'notes');
  if (fs.existsSync(srcNotes)) {
    fs.mkdirSync(dstNotes, { recursive: true });
    for (const entry of fs.readdirSync(srcNotes, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      try {
        fs.copyFileSync(path.join(srcNotes, entry.name), path.join(dstNotes, entry.name));
        notesCopied += 1;
      } catch {}
    }
  }

  const seededAt = new Date().toISOString();
  try {
    fs.writeFileSync(
      path.join(resolvedTarget, 'stable-snapshot-meta.json'),
      JSON.stringify({ seededAt, channel: ch, sourceDir: resolvedStable, filesCopied, notesCopied, mode: 'read-only-snapshot' }, null, 2),
      'utf8',
    );
  } catch {}

  return { seeded: true, reason: force ? 'forced_refresh' : 'first_launch_seed', seededAt, filesCopied, notesCopied };
}

module.exports = {
  RELEASE_CHANNELS,
  ALL_DESKTOP_CANDIDATE_PORTS,
  normalizeChannel,
  getActiveReleaseChannel,
  classifyReleaseTag,
  releaseMatchesChannel,
  selectReleaseForChannel,
  resolveDefaultStableDataDir,
  seedChannelFromStableReadOnly,
};
