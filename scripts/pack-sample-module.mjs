import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPackageFromDir, DESKTOP_CORE_VERSION } from '../src/package-store.mjs';

const desktop = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outRoot = resolve(process.env.JACKYUN_PACKAGE_OUT || join(desktop, 'dist-packages'));

const classIsland = await createPackageFromDir(join(desktop, 'examples/class-island'), join(outRoot, 'class-island-1.0.0'), {
  id: 'class-island',
  name: 'Class Island 课表灵动岛',
  description: '参考 ClassIsland。常驻顶部的极简课表胶囊，实时显示当前课程与下课倒计时。',
  version: '1.0.0',
  kind: 'module',
  entry: 'index.html',
  capabilities: ['ui', 'storage', 'widget'],
  permissions: ['module-storage'],
  ui: { title: 'Class Island', entry: 'index.html', surface: 'widget', icon: 'event', category: 'study' },
  minDesktopVersion: DESKTOP_CORE_VERSION,
});

const keepAwake = await createPackageFromDir(join(desktop, 'examples/keep-awake'), join(outRoot, 'keep-awake-1.0.0'), {
  id: 'keep-awake',
  name: 'Keep Awake 防休眠引擎',
  description: '替代 Amphetamine（安非他命）。调用 macOS 原生 caffeinate，支持 30m/1h/2h/无限常亮与顶部悬浮胶囊。',
  version: '1.0.0',
  kind: 'module',
  entry: 'index.html',
  capabilities: ['ui', 'storage', 'widget'],
  permissions: ['module-storage', 'power-control'],
  ui: { title: 'Keep Awake', entry: 'index.html', surface: 'widget', icon: 'bolt', category: 'system' },
  minDesktopVersion: DESKTOP_CORE_VERSION,
});

const bionicReader = await createPackageFromDir(join(desktop, 'examples/bionic-reader'), join(outRoot, 'bionic-reader-1.0.0'), {
  id: 'bionic-reader',
  name: 'Bionic Reading 仿生速读台',
  description: '替代 Bionic。粘贴雅思阅读或 A-Level 英文文献，实时调节锚点加粗强度与字号，本地离线保存。',
  version: '1.0.0',
  kind: 'module',
  entry: 'index.html',
  capabilities: ['ui', 'storage'],
  permissions: ['module-storage'],
  ui: { title: 'Bionic Reader', entry: 'index.html', surface: 'workspace', icon: 'auto_stories', category: 'study' },
  minDesktopVersion: DESKTOP_CORE_VERSION,
});

const localLlm = await createPackageFromDir(join(desktop, 'examples/local-llm-studio'), join(outRoot, 'local-llm-studio-1.2.0'), {
  id: 'local-llm-studio',
  name: 'Local LLM Studio 本地模型台',
  description: '由桌面兼容层自动探测并直连本机 LM Studio / Ollama / llama.cpp / MLX，含 3 步连接排查与零 CORS 推理。',
  version: '1.2.0',
  kind: 'module',
  entry: 'index.html',
  capabilities: ['ui', 'storage'],
  permissions: ['module-storage', 'local-llm'],
  ui: { title: 'Local LLM Studio', entry: 'index.html', surface: 'workspace', icon: 'memory', category: 'ai' },
  minDesktopVersion: DESKTOP_CORE_VERSION,
});

const deepCalmness = await createPackageFromDir(join(desktop, 'examples/deep-calmness'), join(outRoot, 'deep-calmness-1.0.0'), {
  id: 'deep-calmness',
  name: 'Deep Calmness 专注声景工坊',
  description: '100% 本地 Web Audio 实时合成白噪音（雨声/褐噪/粉噪/海浪/风声）、40Hz Gamma 专注双耳节拍与 4-7-8/盒式呼吸引导。',
  version: '1.0.0',
  kind: 'module',
  entry: 'index.html',
  capabilities: ['ui', 'storage'],
  permissions: ['module-storage'],
  ui: { title: 'Deep Calmness', entry: 'index.html', surface: 'workspace', icon: 'spa', category: 'focus' },
  minDesktopVersion: DESKTOP_CORE_VERSION,
});

const pythonEngine = await createPackageFromDir(join(desktop, 'examples/python-study-engine'), join(outRoot, 'python-study-engine-1.0.0'), {
  id: 'python-study-engine',
  name: 'Python Study Engine 原生后端',
  description: '多语言后端兼容层示例：由桌面核心拉起独立 Python 3 进程处理 SM-2 记忆曲线与成绩统计。',
  version: '1.0.0',
  kind: 'module',
  entry: 'index.html',
  capabilities: ['ui', 'storage', 'backend'],
  permissions: ['module-storage', 'native-backend'],
  ui: { title: 'Python Study Engine', entry: 'index.html', surface: 'workspace', icon: 'terminal', category: 'study' },
  backend: { runtime: 'python3', entry: 'backend/server.py', healthPath: '/health' },
  minDesktopVersion: DESKTOP_CORE_VERSION,
});

const pomodoro = await createPackageFromDir(join(desktop, 'examples/pomodoro-focus'), join(outRoot, 'pomodoro-focus-1.0.0'), {
  id: 'pomodoro-focus',
  name: 'Pomodoro Focus 番茄钟',
  description: '常驻工作台的可拖动黑曜石番茄专注悬浮组件，支持折叠胶囊态（25:00 Focus）与本地专注轮次统计。',
  version: '1.0.0',
  kind: 'module',
  entry: 'index.html',
  capabilities: ['ui', 'storage', 'widget'],
  permissions: ['module-storage'],
  ui: { title: 'Pomodoro Focus', entry: 'index.html', surface: 'widget', icon: 'timer', category: 'focus' },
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
  ui: { title: '桌面随手记', entry: 'index.html', surface: 'workspace', icon: 'edit_note', category: 'study' },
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
  ui: { title: '桌面随手记', entry: 'index.html', surface: 'workspace', icon: 'edit_note', category: 'study' },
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
  ui: { title: 'CUE SQL 检索器', entry: 'index.html', surface: 'workspace', icon: 'manage_search', category: 'study' },
  minDesktopVersion: DESKTOP_CORE_VERSION,
});

const lanFileDrop = await createPackageFromDir(join(desktop, 'examples/lan-file-drop'), join(outRoot, 'lan-file-drop-1.0.0'), {
  id: 'lan-file-drop',
  name: 'LocalDrop 校园免发现快传',
  description: '替代 LocalSend。不依赖 mDNS 发现，校园网直连 IP 或热点/USB 共享即可与手机互传文件、图片和文本。',
  version: '1.0.0',
  kind: 'module',
  entry: 'index.html',
  capabilities: ['ui', 'storage'],
  permissions: ['module-storage', 'lan-sync'],
  ui: { title: 'LocalDrop 快传', entry: 'index.html', surface: 'workspace', icon: 'swap_horiz', category: 'lan' },
  minDesktopVersion: DESKTOP_CORE_VERSION,
});

const lanMusic = await createPackageFromDir(join(desktop, 'examples/lan-music-sync'), join(outRoot, 'lan-music-sync-1.0.0'), {
  id: 'lan-music-sync',
  name: '局域网同步音乐室',
  description: '基于 SDK 与 lan-sync 权限，向同 Wi-Fi 手机/平板广播毫秒同步音乐播放与进度。',
  version: '1.0.0',
  kind: 'module',
  entry: 'index.html',
  capabilities: ['ui', 'storage'],
  permissions: ['module-storage', 'lan-sync'],
  ui: { title: '局域网同步音乐室', entry: 'index.html', surface: 'workspace', icon: 'graphic_eq', category: 'lan' },
  minDesktopVersion: DESKTOP_CORE_VERSION,
});

console.log(`Packed 8 built-in plugins:\n- ${keepAwake.outDir}\n- ${bionicReader.outDir}\n- ${localLlm.outDir}\n- ${pomodoro.outDir}\n- ${v1.outDir}\n- ${v2.outDir}\n- ${cueExplorer.outDir}\n- ${lanMusic.outDir}`);
