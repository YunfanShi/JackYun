#!/usr/bin/env node
/**
 * JackYun Official Plugin Packer & GitHub Registry Generator
 *
 * Scans ./plugins/<id>/, updates each plugin's manifest.json with per-file SHA-256 hashes,
 * packages .tar.gz archives into ./dist-packages/plugins-release/, mirrors unpacked dirs to
 * ./dist-packages/<id>-<version>/, and writes ./plugins/registry.json + release registry.
 */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPackageFromDir, DESKTOP_CORE_VERSION } from '../src/package-store.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PLUGINS_DIR = join(ROOT, 'plugins');
const OUT_ROOT = resolve(process.env.JACKYUN_PACKAGE_OUT || join(ROOT, 'dist-packages'));
const RELEASE_OUT = join(OUT_ROOT, 'plugins-release');
const GITHUB_REPO = process.env.JACKYUN_UPDATE_REPO || 'YunfanShi/JackYun';
const GITHUB_BRANCH = process.env.JACKYUN_PLUGIN_BRANCH || 'main';

const PLUGIN_DEFAULTS = {
  'jackyun-scanner': {
    id: 'jackyun-scanner',
    name: 'JackYun Scanner',
    description: 'Apple Silicon 原生 Swift/Metal 文档扫描软件：专配 DJI Osmo Pocket 4 与 iPhone 共享相机，空格即扫，本地 Vision OCR 可搜索 PDF，联动 Google Drive 自动上传与无限快捷归档路径。',
    version: '1.0.0',
    platforms: ['macos'],
    capabilities: ['ui', 'storage', 'command', 'native-app', 'cloud-sync'],
    permissions: ['native-app-launch', 'google-drive', 'filesystem-export', 'camera-device', 'module-storage'],
    ui: { title: 'JackYun Scanner', entry: 'index.html', surface: 'workspace', icon: 'document_scanner', accent: '#60a5fa', category: 'native-software' },
    nativeApp: {
      kind: 'macos-app',
      appPath: '/Applications/JackYun Scanner.app',
      fallbackPaths: ['~/Applications/JackYun Scanner.app'],
      bundleId: 'com.jackyun.scanner',
      processName: 'JackYun Scanner',
    },
    minDesktopVersion: '0.4.3',
  },
  'class-island': {
    id: 'class-island',
    name: 'Class Island 课表灵动岛',
    description: '参考 ClassIsland。常驻顶部的极简课表胶囊，实时显示当前课程与下课倒计时。',
    version: '1.0.0',
    platforms: ['macos', 'web', 'android'],
    capabilities: ['ui', 'storage', 'widget'],
    permissions: ['module-storage'],
    ui: { title: 'Class Island', entry: 'index.html', surface: 'widget', icon: 'event', accent: '#60a5fa', category: 'study' },
    minDesktopVersion: '0.4.0',
  },
  'keep-awake': {
    id: 'keep-awake',
    name: 'Keep Awake 防休眠引擎',
    description: '替代 Amphetamine（安非他命）。调用 macOS 原生 caffeinate，支持 30m/1h/2h/无限常亮与顶部悬浮胶囊。',
    version: '1.1.0',
    platforms: ['macos'],
    capabilities: ['ui', 'storage', 'widget'],
    permissions: ['module-storage', 'power-control'],
    ui: { title: 'Keep Awake', entry: 'index.html', surface: 'widget', icon: 'bolt', accent: '#fbbf24', category: 'system' },
    minDesktopVersion: '0.4.0',
  },
  'epq-research': {
    id: 'epq-research',
    name: 'EPQ Research 实验研究台',
    description: 'EPQ 数学 AI 提示策略实验扩展：内置 Model Screening 20 条记录管理、Thinking Effort 控制变量、六维 18 分制/N/A 自动汇总、独立 SQLite 乐观锁持久化（409 冲突保护）、JSON 备份与 CSV 导出。',
    version: '1.0.0',
    platforms: ['macos'],
    capabilities: ['ui', 'storage'],
    permissions: ['module-storage'],
    ui: { title: 'EPQ Research', entry: 'index.html', surface: 'workspace', icon: 'science', accent: '#c084fc', category: 'study' },
    minDesktopVersion: '0.6.7',
  },
  'bionic-reader': {
    id: 'bionic-reader',
    name: 'Bionic Reading 仿生速读台',
    description: '替代 Bionic。粘贴雅思阅读或 A-Level 英文文献，实时调节锚点加粗强度与字号，本地离线保存。',
    version: '1.0.0',
    platforms: ['macos', 'web', 'android'],
    capabilities: ['ui', 'storage'],
    permissions: ['module-storage'],
    ui: { title: 'Bionic Reader', entry: 'index.html', surface: 'workspace', icon: 'auto_stories', accent: '#38bdf8', category: 'study' },
    minDesktopVersion: '0.4.0',
  },
  'local-llm-studio': {
    id: 'local-llm-studio',
    name: 'Local LLM Studio 本地模型台',
    description: '由桌面兼容层自动探测并直连本机 LM Studio / Ollama / llama.cpp / MLX，含 3 步连接排查与零 CORS 推理。',
    version: '1.2.0',
    platforms: ['macos', 'web'],
    capabilities: ['ui', 'storage'],
    permissions: ['module-storage', 'local-llm'],
    ui: { title: 'Local LLM Studio', entry: 'index.html', surface: 'workspace', icon: 'memory', accent: '#a78bfa', category: 'ai' },
    minDesktopVersion: '0.4.0',
  },
  'deep-calmness': {
    id: 'deep-calmness',
    name: 'Deep Calmness 专注声景工坊',
    description: '100% 本地 Web Audio 实时合成白噪音（雨声/褐噪/粉噪/海浪/风声）、40Hz Gamma 专注双耳节拍与 4-7-8/盒式呼吸引导。',
    version: '1.0.0',
    platforms: ['macos', 'web', 'android'],
    capabilities: ['ui', 'storage'],
    permissions: ['module-storage'],
    ui: { title: 'Deep Calmness', entry: 'index.html', surface: 'workspace', icon: 'spa', accent: '#34d399', category: 'focus' },
    minDesktopVersion: '0.4.0',
  },
  'python-study-engine': {
    id: 'python-study-engine',
    name: 'Python Study Engine 原生后端',
    description: '多语言后端兼容层示例：由桌面核心拉起独立 Python 3 进程处理 SM-2 记忆曲线与成绩统计。',
    version: '1.0.0',
    platforms: ['macos', 'web'],
    capabilities: ['ui', 'storage', 'backend'],
    permissions: ['module-storage', 'native-backend'],
    ui: { title: 'Python Study Engine', entry: 'index.html', surface: 'workspace', icon: 'terminal', accent: '#fb923c', category: 'study' },
    backend: { runtime: 'python3', entry: 'backend/server.py', healthPath: '/health' },
    minDesktopVersion: '0.4.0',
  },
  'pomodoro-focus': {
    id: 'pomodoro-focus',
    name: 'Pomodoro Focus 番茄钟',
    description: '常驻工作台的可拖动黑曜石番茄专注悬浮组件，支持折叠胶囊态（25:00 Focus）与本地专注轮次统计。',
    version: '1.1.0',
    platforms: ['macos', 'web', 'android'],
    capabilities: ['ui', 'storage', 'widget'],
    permissions: ['module-storage'],
    ui: { title: 'Pomodoro Focus', entry: 'index.html', surface: 'widget', icon: 'timer', accent: '#f43f5e', category: 'focus' },
    minDesktopVersion: '0.4.0',
  },
  'sample-notes': {
    id: 'sample-notes',
    name: '桌面随手记',
    description: '轻量级本地笔记工作台，支持关键字搜索与独立 SQLite 沙箱存储，可一键升级与回退。',
    version: '1.1.0',
    platforms: ['macos', 'web', 'android'],
    capabilities: ['ui', 'storage'],
    permissions: ['module-storage'],
    ui: { title: '桌面随手记', entry: 'index.html', surface: 'workspace', icon: 'edit_note', accent: '#60a5fa', category: 'study' },
    minDesktopVersion: '0.4.0',
  },
  'cue-explorer': {
    id: 'cue-explorer',
    name: 'CUE SQL 检索器',
    description: '基于桌面 SDK 与 read-cues 权限，按学科与关键字毫秒检索 SQLite 错题库并收藏。',
    version: '1.0.0',
    platforms: ['macos', 'web'],
    capabilities: ['ui', 'storage'],
    permissions: ['module-storage', 'read-cues'],
    ui: { title: 'CUE SQL 检索器', entry: 'index.html', surface: 'workspace', icon: 'manage_search', accent: '#818cf8', category: 'study' },
    minDesktopVersion: '0.4.0',
  },
  'lan-file-drop': {
    id: 'lan-file-drop',
    name: 'LocalDrop 校园免发现快传',
    description: '替代 LocalSend。不依赖 mDNS 发现，校园网直连 IP 或热点/USB 共享即可与手机互传文件、图片和文本。',
    version: '1.0.0',
    platforms: ['macos', 'web'],
    capabilities: ['ui', 'storage'],
    permissions: ['module-storage', 'lan-sync'],
    ui: { title: 'LocalDrop 快传', entry: 'index.html', surface: 'workspace', icon: 'swap_horiz', accent: '#22d3ee', category: 'lan' },
    minDesktopVersion: '0.4.0',
  },
  'lan-music-sync': {
    id: 'lan-music-sync',
    name: '局域网同步音乐室',
    description: '基于 SDK 与 lan-sync 权限，向同 Wi-Fi 手机/平板广播毫秒同步音乐播放与进度。',
    version: '1.0.0',
    platforms: ['macos', 'web'],
    capabilities: ['ui', 'storage'],
    permissions: ['module-storage', 'lan-sync'],
    ui: { title: '局域网同步音乐室', entry: 'index.html', surface: 'workspace', icon: 'graphic_eq', accent: '#c084fc', category: 'lan' },
    minDesktopVersion: '0.4.0',
  },
};

async function collectFiles(baseDir, curDir = baseDir) {
  const out = {};
  const entries = await readdir(curDir, { withFileTypes: true });
  for (const entry of entries) {
    if (
      entry.name.startsWith('.') ||
      entry.name === '.DS_Store' ||
      entry.name === '__pycache__' ||
      entry.name.endsWith('.pyc') ||
      entry.name === 'manifest.json' ||
      entry.name === 'signature.json'
    ) continue;
    const full = join(curDir, entry.name);
    if (entry.isDirectory()) {
      Object.assign(out, await collectFiles(baseDir, full));
    } else if (entry.isFile()) {
      const rel = relative(baseDir, full).replace(/\\/g, '/');
      const buf = await readFile(full);
      out[rel] = createHash('sha256').update(buf).digest('hex');
    }
  }
  return out;
}

async function main() {
  await mkdir(OUT_ROOT, { recursive: true });
  await mkdir(RELEASE_OUT, { recursive: true });

  let currentVersion = DESKTOP_CORE_VERSION;
  try {
    const rel = JSON.parse(await readFile(join(ROOT, 'releases.json'), 'utf8'));
    if (rel?.currentVersion) currentVersion = rel.currentVersion;
  } catch {}
  const releaseTag = `v${currentVersion}`;

  const entries = await readdir(PLUGINS_DIR, { withFileTypes: true });
  const registryPlugins = [];

  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const id = entry.name;
    const pluginSrcDir = join(PLUGINS_DIR, id);
    const manifestPath = join(pluginSrcDir, 'manifest.json');

    let existingManifest = {};
    if (existsSync(manifestPath)) {
      try {
        existingManifest = JSON.parse(await readFile(manifestPath, 'utf8'));
      } catch {}
    }

    const defaults = PLUGIN_DEFAULTS[id] || {};
    const files = await collectFiles(pluginSrcDir);
    if (Object.keys(files).length === 0) continue;

    const mergedMeta = {
      format: 1,
      id: existingManifest.id || defaults.id || id,
      name: existingManifest.name || defaults.name || id,
      description: existingManifest.description || defaults.description || '',
      version: existingManifest.version || defaults.version || '1.0.0',
      kind: 'module',
      entry: existingManifest.entry || defaults.entry || 'index.html',
      platforms: Array.isArray(existingManifest.platforms)
        ? existingManifest.platforms
        : (defaults.platforms || ['macos', 'web']),
      capabilities: existingManifest.capabilities || defaults.capabilities || ['ui', 'storage'],
      permissions: existingManifest.permissions || defaults.permissions || ['module-storage'],
      ui: existingManifest.ui || defaults.ui || { title: id, entry: 'index.html', surface: 'workspace', icon: 'extension', category: 'study' },
      ...(existingManifest.backend || defaults.backend ? { backend: existingManifest.backend || defaults.backend } : {}),
      ...(defaults.nativeApp || existingManifest.nativeApp ? { nativeApp: defaults.nativeApp || existingManifest.nativeApp } : {}),
      ...(existingManifest.contributes || defaults.contributes ? { contributes: existingManifest.contributes || defaults.contributes } : {}),
      ...(existingManifest.agentTools ? { agentTools: existingManifest.agentTools } : {}),
      minDesktopVersion: existingManifest.minDesktopVersion || defaults.minDesktopVersion || '0.4.0',
      files,
    };

    // Write clean manifest.json into plugins/<id>/manifest.json (tracked in Git)
    await writeFile(manifestPath, `${JSON.stringify(mergedMeta, null, 2)}\n`, 'utf8');

    // Mirror unpacked package into dist-packages/<id>-<version>/
    const outDirName = `${mergedMeta.id}-${mergedMeta.version}`;
    const unpackedDir = join(OUT_ROOT, outDirName);
    await createPackageFromDir(pluginSrcDir, unpackedDir, mergedMeta);

    // Build tar.gz archive into dist-packages/plugins-release/plugin-<id>-<version>.tar.gz
    const archiveName = `plugin-${mergedMeta.id}-${mergedMeta.version}.tar.gz`;
    const archivePath = join(RELEASE_OUT, archiveName);
    execFileSync('tar', [
      '--exclude=__pycache__',
      '--exclude=*.pyc',
      '--exclude=.DS_Store',
      '-czf',
      archivePath,
      '-C',
      OUT_ROOT,
      outDirName,
    ]);
    const archiveBuf = await readFile(archivePath);
    const archiveSha256 = createHash('sha256').update(archiveBuf).digest('hex');
    const archiveStat = await stat(archivePath);

    registryPlugins.push({
      id: mergedMeta.id,
      name: mergedMeta.name,
      description: mergedMeta.description,
      version: mergedMeta.version,
      platforms: mergedMeta.platforms,
      capabilities: mergedMeta.capabilities,
      permissions: mergedMeta.permissions,
      ui: mergedMeta.ui,
      ...(mergedMeta.backend ? { backend: mergedMeta.backend } : {}),
      ...(mergedMeta.nativeApp ? { nativeApp: mergedMeta.nativeApp } : {}),
      ...(mergedMeta.contributes ? { contributes: mergedMeta.contributes } : {}),
      minDesktopVersion: mergedMeta.minDesktopVersion,
      archive: archiveName,
      archiveSha256,
      archiveSize: archiveStat.size,
      releaseDownloadUrl: `https://github.com/${GITHUB_REPO}/releases/download/${releaseTag}/${archiveName}`,
      rawBaseUrl: `https://raw.githubusercontent.com/${GITHUB_REPO}/${GITHUB_BRANCH}/plugins/${mergedMeta.id}`,
      files,
    });
  }

  registryPlugins.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));

  const registry = {
    schemaVersion: 1,
    repo: GITHUB_REPO,
    branch: GITHUB_BRANCH,
    releaseTag,
    updatedAt: new Date().toISOString().slice(0, 10),
    pluginCount: registryPlugins.length,
    plugins: registryPlugins,
  };

  const registryJson = `${JSON.stringify(registry, null, 2)}\n`;
  await writeFile(join(PLUGINS_DIR, 'registry.json'), registryJson, 'utf8');
  await writeFile(join(RELEASE_OUT, 'plugins-registry.json'), registryJson, 'utf8');

  console.log(`Packed ${registryPlugins.length} official plugins from ./plugins/ -> ${RELEASE_OUT}`);
  for (const p of registryPlugins) {
    console.log(`  - ${p.id}@${p.version} [${p.platforms.join(',')}] (${p.archive}, ${p.archiveSize} bytes)`);
  }
}

main().catch((err) => {
  console.error('[pack-plugins]', err);
  process.exit(1);
});
