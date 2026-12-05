import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPackageFromDir, DESKTOP_CORE_VERSION } from '../src/package-store.mjs';

const desktop = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outRoot = resolve(process.env.JACKYUN_PACKAGE_OUT || join(desktop, 'dist-packages'));

const pomodoro = await createPackageFromDir(join(desktop, 'examples/pomodoro-focus'), join(outRoot, 'pomodoro-focus-1.0.0'), {
  id: 'pomodoro-focus',
  name: 'Pomodoro Focus 番茄钟',
  description: '常驻悬浮于工作台之上的 Liquid Glass 番茄专注组件，支持折叠胶囊态（24:36 Focus）与本地专注轮次统计。',
  version: '1.0.0',
  kind: 'module',
  entry: 'index.html',
  capabilities: ['ui', 'storage', 'widget'],
  permissions: ['module-storage'],
  ui: {
    title: 'Pomodoro Focus',
    entry: 'index.html',
    surface: 'widget',
    icon: '🍅',
    accent: '#FF5E5B',
    category: 'focus',
  },
  minDesktopVersion: DESKTOP_CORE_VERSION,
});

const v1 = await createPackageFromDir(join(desktop, 'examples/sample-notes-v1'), join(outRoot, 'sample-notes-1.0.0'), {
  id: 'sample-notes',
  name: '桌面随手记',
  description: '轻量级本地笔记工作台，使用独立 SQLite 沙箱存储，支持版本升级与一键回退。',
  version: '1.0.0',
  kind: 'module',
  entry: 'index.html',
  capabilities: ['ui', 'storage'],
  permissions: ['module-storage'],
  ui: {
    title: '桌面随手记',
    entry: 'index.html',
    surface: 'workspace',
    icon: '📝',
    accent: '#4285F4',
    category: 'study',
  },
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
  ui: {
    title: '桌面随手记',
    entry: 'index.html',
    surface: 'workspace',
    icon: '📝',
    accent: '#4285F4',
    category: 'study',
  },
  minDesktopVersion: DESKTOP_CORE_VERSION,
});

const cueExplorer = await createPackageFromDir(join(desktop, 'examples/cue-explorer'), join(outRoot, 'cue-explorer-1.0.0'), {
  id: 'cue-explorer',
  name: 'CUE SQL 检索器',
  description: '基于桌面 SDK 与 read-cues 权限，按学科与关键字毫秒检索 SQLite 错题库并收藏。',
  version: '1.0.0',
  kind: 'module',
  entry: 'index.html',
  capabilities: ['ui', 'storage'],
  permissions: ['module-storage', 'read-cues'],
  ui: {
    title: 'CUE SQL 检索器',
    entry: 'index.html',
    surface: 'workspace',
    icon: '🔎',
    accent: '#8B5CF6',
    category: 'study',
  },
  minDesktopVersion: DESKTOP_CORE_VERSION,
});

const lanMusic = await createPackageFromDir(join(desktop, 'examples/lan-music-sync'), join(outRoot, 'lan-music-sync-1.0.0'), {
  id: 'lan-music-sync',
  name: '局域网同步音乐室',
  description: '基于 SDK v1.2.0 与 lan-sync 权限，向同 Wi-Fi 手机/平板广播毫秒同步音乐播放与进度。',
  version: '1.0.0',
  kind: 'module',
  entry: 'index.html',
  capabilities: ['ui', 'storage'],
  permissions: ['module-storage', 'lan-sync'],
  ui: {
    title: '局域网同步音乐室',
    entry: 'index.html',
    surface: 'workspace',
    icon: '🎵',
    accent: '#10B981',
    category: 'lan',
  },
  minDesktopVersion: DESKTOP_CORE_VERSION,
});

console.log(`Packed sample modules:\n- ${pomodoro.outDir}\n- ${v1.outDir}\n- ${v2.outDir}\n- ${cueExplorer.outDir}\n- ${lanMusic.outDir}`);
