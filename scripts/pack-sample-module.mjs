import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPackageFromDir, DESKTOP_CORE_VERSION } from '../src/package-store.mjs';

const desktop = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outRoot = resolve(process.env.JACKYUN_PACKAGE_OUT || join(desktop, 'dist-packages'));

const v1 = await createPackageFromDir(join(desktop, 'examples/sample-notes-v1'), join(outRoot, 'sample-notes-1.0.0'), {
  id: 'sample-notes',
  name: '桌面随手记',
  description: '用于验证桌面模块挂载、独立 SQLite 存储、升级与回退的示例扩展。',
  version: '1.0.0',
  kind: 'module',
  entry: 'index.html',
  capabilities: ['ui', 'storage'],
  permissions: ['module-storage'],
  ui: { title: '桌面随手记', entry: 'index.html' },
  minDesktopVersion: DESKTOP_CORE_VERSION,
});

const v2 = await createPackageFromDir(join(desktop, 'examples/sample-notes-v2'), join(outRoot, 'sample-notes-1.1.0'), {
  id: 'sample-notes',
  name: '桌面随手记',
  description: '新增笔记关键字搜索，保留 v1.0.0 独立 SQLite 数据。',
  version: '1.1.0',
  kind: 'module',
  entry: 'index.html',
  capabilities: ['ui', 'storage'],
  permissions: ['module-storage'],
  ui: { title: '桌面随手记', entry: 'index.html' },
  minDesktopVersion: DESKTOP_CORE_VERSION,
});

const cueExplorer = await createPackageFromDir(join(desktop, 'examples/cue-explorer'), join(outRoot, 'cue-explorer-1.0.0'), {
  id: 'cue-explorer',
  name: 'CUE SQL 检索器',
  description: '基于桌面 SDK 1.0.0 与 read-cues 权限，支持按学科与关键字即时检索 SQL 主库并收藏。',
  version: '1.0.0',
  kind: 'module',
  entry: 'index.html',
  capabilities: ['ui', 'storage'],
  permissions: ['module-storage', 'read-cues'],
  ui: { title: 'CUE SQL 检索器', entry: 'index.html' },
  minDesktopVersion: DESKTOP_CORE_VERSION,
});

const lanMusic = await createPackageFromDir(join(desktop, 'examples/lan-music-sync'), join(outRoot, 'lan-music-sync-1.0.0'), {
  id: 'lan-music-sync',
  name: '局域网同步音乐控制台',
  description: '基于 SDK v1.2.0 与 lan-sync 权限，向同 Wi-Fi 手机/平板广播同步音乐播放与进度。',
  version: '1.0.0',
  kind: 'module',
  entry: 'index.html',
  capabilities: ['ui', 'storage'],
  permissions: ['module-storage', 'lan-sync'],
  ui: { title: '局域网同步音乐控制台', entry: 'index.html' },
  minDesktopVersion: DESKTOP_CORE_VERSION,
});

console.log(`Packed sample modules:\n- ${v1.outDir}\n- ${v2.outDir}\n- ${cueExplorer.outDir}\n- ${lanMusic.outDir}`);
