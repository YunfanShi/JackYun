'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import DesktopPluginSdkFrame, {
  type DesktopPluginNativeApp,
  type DesktopPluginRecord,
} from '@/components/layout/desktop-plugin-sdk-frame';
import {
  SIDEBAR_PINS_CHANGED_EVENT,
  readPinnedSidebarPluginIds,
  togglePinnedSidebarPlugin,
} from '@/components/layout/desktop-sidebar-plugins';
import { PLUGINS_CHANGED_EVENT } from '@/components/layout/desktop-plugin-host';
import { useLanguage } from '@/components/language-provider';
import { DESKTOP_I18N } from '@/lib/desktop-i18n';
import DesktopMcpHub from '@/components/ai/desktop-mcp-hub';

interface PluginBackendMeta {
  runtime: string;
  entry: string;
  healthPath?: string;
}

interface ExtendedPluginRecord extends DesktopPluginRecord {
  backend?: PluginBackendMeta | null;
}

interface CatalogEntry {
  id: string;
  name: string;
  description: string;
  version: string;
  capabilities: string[];
  permissions: string[];
  ui?: {
    title: string;
    entry: string;
    surface?: 'workspace' | 'widget';
    icon?: string;
    accent?: string;
    category?: string;
  } | null;
  backend?: PluginBackendMeta | null;
  nativeApp?: DesktopPluginNativeApp | null;
  contributes?: {
    commands?: Array<{
      id: string;
      title: string;
      icon?: string;
      shortcut?: string;
      action?: string;
      args?: string[];
    }>;
  } | null;
  sourcePath: string;
  installed: boolean;
  installedVersion: string | null;
  enabled: boolean;
}

interface HarnessToolItem {
  name: string;
  description: string;
  owner?: string;
  access?: 'read' | 'write';
  requiresNetwork?: boolean;
  parameters?: Record<string, unknown>;
}

interface PromptSkillItem {
  id: string;
  name: string;
  command: string;
  description: string;
  category: string;
  enabled: boolean;
  body: string;
  updatedAt?: string;
}

interface DrivePreset {
  id: string;
  name: string;
  hotkeyIndex: number;
  sfSymbol: string;
  kind: 'google_drive_desktop' | 'google_drive_api' | 'local_folder';
  driveFolderPath: string;
  driveFolderID: string;
  localFolderPath: string;
}

interface DriveConfigClient {
  autoUploadAfterExport: boolean;
  preferredKind: string;
  oauthClientID: string;
  hasClientSecret: boolean;
  isOAuthConnected: boolean;
  accountEmail: string;
  customDriveMountRoot: string;
  activePresetID: string;
  presets: DrivePreset[];
}

interface DriveHistoryRecord {
  id: string;
  timestamp: string;
  fileName: string;
  localPath: string;
  presetID: string;
  presetName: string;
  destinationPath: string;
  remoteFileID?: string | null;
  remoteWebLink?: string | null;
  status: string;
  errorMessage?: string | null;
}

interface GitHubPluginEntry {
  id: string;
  name: string;
  description: string;
  version: string;
  platforms: string[];
  capabilities: string[];
  permissions: string[];
  ui?: {
    title: string;
    entry: string;
    surface?: 'workspace' | 'widget';
    icon?: string;
    accent?: string;
    category?: string;
  } | null;
  backend?: PluginBackendMeta | null;
  nativeApp?: DesktopPluginNativeApp | null;
  archive?: string | null;
  archiveSize?: number;
  releaseDownloadUrl?: string | null;
  rawBaseUrl?: string;
  installed: boolean;
  installedVersion: string | null;
  enabled: boolean;
  status: 'not_installed' | 'update_available' | 'up_to_date';
  hasUpdate: boolean;
}

type ViewTab = 'software' | 'plugins' | 'github' | 'native' | 'drive' | 'harness' | 'skills' | 'creator';
type CategoryFilter = 'all' | 'native' | 'study' | 'ai' | 'backend' | 'lan' | 'widget';
type QualityTier = 'featured' | 'standard' | 'experimental';
type QualityFilter = 'all' | QualityTier;
type NativeKind = 'macos-app' | 'binary' | 'cli' | 'script' | 'url-scheme';

const EXT_TIER_STORAGE_KEY = 'jackyun_ext_tier_overrides_v1';
const FEATURED_DEFAULT_IDS = new Set([
  'jackyun-scanner',
  'local-llm-studio',
  'python-study-engine',
  'class-island',
  'cue-explorer',
]);
const EXPERIMENTAL_DEFAULT_IDS = new Set([
  'keep-awake',
  'bionic-reader',
  'sample-notes',
]);

function isNativeSoftwareItem(item: { nativeApp?: unknown; ui?: { category?: string } | null; capabilities?: string[] }): boolean {
  return Boolean(item.nativeApp) || item.ui?.category === 'native-software' || (item.capabilities || []).includes('native-app');
}

function resolveQualityTier(
  item: { id: string; nativeApp?: unknown; ui?: { surface?: string; category?: string } | null; capabilities?: string[] },
  overrides: Record<string, QualityTier>,
): QualityTier {
  const custom = overrides[item.id];
  if (custom === 'featured' || custom === 'standard' || custom === 'experimental') return custom;
  if (FEATURED_DEFAULT_IDS.has(item.id) || isNativeSoftwareItem(item)) return 'featured';
  if (EXPERIMENTAL_DEFAULT_IDS.has(item.id)) return 'experimental';
  if (item.ui?.surface === 'widget' && !(item.capabilities || []).includes('backend') && !(item.capabilities || []).includes('lan')) {
    return 'experimental';
  }
  return 'standard';
}

const OBSIDIAN_CARD =
  'rounded-2xl border border-[var(--card-border)] bg-[var(--card)] shadow-[inset_0_1px_0_rgba(255,255,255,0.085),0_12px_32px_-16px_rgba(0,0,0,0.65)] transition-colors duration-150';
const OBSIDIAN_SUBCARD =
  'rounded-xl border border-[var(--card-border)] bg-[var(--background)]/80 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]';

function trimTrailingSlashes(s: string): string {
  return String(s || '').trim().replace(/\/+$/, '');
}

function sanitizeDriveRelPath(s: string): string {
  return String(s || '')
    .split('/')
    .map((seg) => seg.trim())
    .filter((seg) => seg && seg !== '.' && seg !== '..')
    .join('/');
}

function resolveDrivePresetDestination(
  preset: DrivePreset,
  cfg: DriveConfigClient | null,
  detectedRoots: string[],
  locale: 'zh' | 'en',
): { ready: boolean; displayPath: string; localDir: string; warning: string } {
  const local = trimTrailingSlashes(preset.localFolderPath);
  const rel = sanitizeDriveRelPath(preset.driveFolderPath);
  const customRoot = trimTrailingSlashes(cfg?.customDriveMountRoot || '');
  const mountRoot = customRoot || trimTrailingSlashes(detectedRoots[0] || '');

  if (preset.kind === 'local_folder') {
    const dir = local || `~/Documents/${rel || preset.name || 'JackYun'}`;
    return { ready: true, displayPath: dir, localDir: local, warning: '' };
  }
  if (preset.kind === 'google_drive_api') {
    const cloud = rel ? `Google Drive / ${rel}` : 'Google Drive';
    if (cfg?.isOAuthConnected) {
      return { ready: true, displayPath: cloud, localDir: '', warning: '' };
    }
    return {
      ready: false,
      displayPath: cloud,
      localDir: '',
      warning:
        locale === 'en'
          ? 'Google Drive API is not authorized yet. Connect OAuth on the right or pick a local folder.'
          : 'Google Drive API 尚未授权，请先在右侧完成浏览器授权，或直接选取本地目录。',
    };
  }
  if (local) {
    return { ready: true, displayPath: local, localDir: local, warning: '' };
  }
  if (mountRoot) {
    const joined = rel ? `${mountRoot}/${rel}` : mountRoot;
    return { ready: true, displayPath: joined, localDir: joined, warning: '' };
  }
  if (cfg?.isOAuthConnected) {
    return {
      ready: true,
      displayPath: rel ? `Google Drive / ${rel}` : 'Google Drive',
      localDir: '',
      warning: '',
    };
  }
  return {
    ready: false,
    displayPath: rel ? `Google Drive / ${rel}` : (locale === 'en' ? 'Unconfigured' : '未配置路径'),
    localDir: '',
    warning:
      locale === 'en'
        ? 'No mounted Google Drive folder detected. Pick a folder directly or bind your Drive root / OAuth.'
        : '未检测到本机 Google Drive 同步盘。请点击「选取目录」直接指定保存目录，或在右侧绑定根目录 / OAuth。',
  };
}

function bindPickedDriveFolder(
  pickedPath: string,
  preset: DrivePreset,
  cfg: DriveConfigClient | null,
  detectedRoots: string[],
): DrivePreset {
  const clean = trimTrailingSlashes(pickedPath);
  const candidates: string[] = [];
  if (cfg?.customDriveMountRoot) candidates.push(trimTrailingSlashes(cfg.customDriveMountRoot));
  for (const r of detectedRoots) {
    if (r) candidates.push(trimTrailingSlashes(r));
  }
  const matchedRoot = candidates.find((root) => clean === root || clean.startsWith(`${root}/`));
  const isCloudDrive = clean.toLowerCase().includes('/library/cloudstorage/googledrive');
  if (matchedRoot) {
    const rel = clean === matchedRoot ? '' : clean.slice(matchedRoot.length + 1);
    return {
      ...preset,
      kind: 'google_drive_desktop',
      localFolderPath: clean,
      driveFolderPath: rel || preset.driveFolderPath,
    };
  }
  if (isCloudDrive) {
    let relGuess = preset.driveFolderPath;
    const idx = clean.indexOf('/My Drive/');
    if (idx >= 0) relGuess = clean.slice(idx + '/My Drive/'.length);
    return {
      ...preset,
      kind: 'google_drive_desktop',
      localFolderPath: clean,
      driveFolderPath: relGuess,
    };
  }
  return {
    ...preset,
    kind: 'local_folder',
    localFolderPath: clean,
  };
}

function pluginIconName(
  id: string,
  uiIcon?: string,
  surface?: string,
  nativeApp?: DesktopPluginNativeApp | null,
) {
  if (uiIcon && /^[a-z0-9_]+$/.test(uiIcon)) return uiIcon;
  if (id.includes('scanner')) return 'document_scanner';
  if (nativeApp?.kind === 'macos-app') return 'apps';
  if (nativeApp?.kind === 'url-scheme') return 'link';
  if (nativeApp) return 'terminal';
  if (id.includes('pomodoro') || surface === 'widget') return 'timer';
  if (id.includes('drop')) return 'swap_horiz';
  if (id.includes('music')) return 'graphic_eq';
  if (id.includes('llm') || id.includes('ai')) return 'memory';
  if (id.includes('python') || id.includes('engine')) return 'terminal';
  if (id.includes('awake')) return 'bolt';
  if (id.includes('cue') || id.includes('sql')) return 'manage_search';
  if (id.includes('notes')) return 'edit_note';
  return 'extension';
}

function runtimeTags(
  item: {
    permissions?: string[];
    backend?: PluginBackendMeta | null;
    nativeApp?: DesktopPluginNativeApp | null;
    ui?: { surface?: string } | null;
  },
  lang: 'zh' | 'en',
) {
  const tags: string[] = [];
  if (item.nativeApp?.kind) {
    const map: Record<string, [string, string]> = {
      'macos-app': ['macOS 原生软件', 'macOS Native App'],
      binary: ['原生二进制', 'Native Binary'],
      cli: ['CLI 命令行', 'CLI Tool'],
      script: ['本地脚本引擎', 'Local Script'],
      'url-scheme': ['URL 协议联动', 'URL Scheme'],
    };
    const pair = map[item.nativeApp.kind];
    tags.push(pair ? (lang === 'en' ? pair[1] : pair[0]) : item.nativeApp.kind);
  }
  if (item.backend?.runtime) {
    const labelMap: Record<string, [string, string]> = {
      python3: ['Python 3 Sidecar', 'Python 3 Sidecar'],
      node: ['Node.js Sidecar', 'Node.js Sidecar'],
      binary: ['原生二进制后端', 'Native Binary'],
      java: ['Java 后端', 'Java Backend'],
      dotnet: ['.NET 后端', '.NET Backend'],
    };
    const pair = labelMap[item.backend.runtime];
    tags.push(pair ? (lang === 'en' ? pair[1] : pair[0]) : item.backend.runtime);
  }
  if (item.ui?.surface === 'widget') tags.push(lang === 'en' ? 'Floating Widget' : '悬浮胶囊');
  const perms = item.permissions || [];
  if (perms.includes('google-drive')) tags.push('Google Drive');
  if (perms.includes('camera-device')) tags.push(lang === 'en' ? 'Camera / OCR' : '摄像头 / OCR');
  if (perms.includes('local-llm')) tags.push(lang === 'en' ? 'Zero-CORS Local AI' : '免跨域本地模型');
  if (perms.includes('power-control')) tags.push(lang === 'en' ? 'macOS Keep Awake' : '原生防休眠');
  if (perms.includes('lan-sync')) tags.push(lang === 'en' ? 'Direct LAN Drop' : '局域网直连');
  if (perms.includes('read-cues')) tags.push(lang === 'en' ? 'SQLite Review Bank' : '本地错题库');
  if (perms.includes('island-live')) tags.push(lang === 'en' ? 'Dynamic Island' : '灵动岛联动');
  if (perms.includes('notes-vault')) tags.push(lang === 'en' ? 'Notes Vault' : '本地笔记库');
  if (perms.includes('notifications')) tags.push(lang === 'en' ? 'macOS Notify' : '原生通知');
  if (tags.length === 0) tags.push(lang === 'en' ? 'HTML Sandbox' : 'HTML 沙箱');
  return tags;
}

function matchesCategory(
  item: {
    id: string;
    permissions?: string[];
    backend?: PluginBackendMeta | null;
    nativeApp?: DesktopPluginNativeApp | null;
    ui?: { surface?: string; category?: string } | null;
  },
  cat: CategoryFilter,
) {
  if (cat === 'all') return true;
  if (cat === 'native') return Boolean(item.nativeApp) || (item.permissions || []).includes('native-app-launch');
  if (cat === 'widget') return item.ui?.surface === 'widget';
  if (cat === 'backend') return Boolean(item.backend) || (item.permissions || []).includes('native-backend');
  if (cat === 'ai') return item.ui?.category === 'ai' || (item.permissions || []).includes('local-llm');
  if (cat === 'lan') return item.ui?.category === 'lan' || (item.permissions || []).includes('lan-sync');
  if (cat === 'study') {
    return (
      item.ui?.category === 'study' ||
      item.ui?.category === 'focus' ||
      item.ui?.category === 'system' ||
      item.ui?.category === 'native-software'
    );
  }
  return true;
}

const NATIVE_PRESET_TEMPLATES: Record<
  string,
  {
    label: string;
    kind: NativeKind;
    id: string;
    name: string;
    description: string;
    target: string;
    args: string;
    interpreter: string;
    icon: string;
    commandsJson: string;
  }
> = {
  macosApp: {
    label: 'macOS 原生软件 (.app)',
    kind: 'macos-app',
    id: 'vscode-bridge',
    name: 'Visual Studio Code',
    description: '将本机任意 macOS .app 原生应用注册为 JackYun 插件，支持一键启动、带参数唤起与 ⌘K 命令面板直达。',
    target: '/Applications/Visual Studio Code.app',
    args: '',
    interpreter: 'python3',
    icon: 'code',
    commandsJson: JSON.stringify(
      [{ id: 'vscode.launch', title: '打开 VS Code', icon: 'code', action: 'native-launch', args: [] }],
      null,
      2,
    ),
  },
  cliTool: {
    label: 'CLI / 编译二进制',
    kind: 'cli',
    id: 'ffmpeg-toolkit',
    name: 'FFmpeg 媒体工具箱',
    description: '将 Swift / Rust / Go / C++ 可执行文件或系统 CLI 接入 JackYun，面板内传参运行并实时输出 stdout/stderr。',
    target: '/opt/homebrew/bin/ffmpeg',
    args: '-version',
    interpreter: 'python3',
    icon: 'terminal',
    commandsJson: JSON.stringify(
      [{ id: 'ffmpeg.ver', title: '检测 FFmpeg 版本', icon: 'terminal', action: 'native-launch', args: ['-version'] }],
      null,
      2,
    ),
  },
  scriptEngine: {
    label: 'Python / Shell / AppleScript 脚本',
    kind: 'script',
    id: 'local-py-script',
    name: '自定义 Python 批处理脚本',
    description: '无需 HTML，直接把本地 .py / .sh / .scpt / .swift 脚本挂载为桌面工具并接入命令面板。',
    target: '~/scripts/task.py',
    args: '',
    interpreter: 'python3',
    icon: 'integration_instructions',
    commandsJson: JSON.stringify(
      [{ id: 'script.run', title: '运行本地脚本', icon: 'play_arrow', action: 'native-launch', args: [] }],
      null,
      2,
    ),
  },
  urlScheme: {
    label: 'URL Scheme 跨软件联动',
    kind: 'url-scheme',
    id: 'obsidian-vault',
    name: 'Obsidian 知识库联动',
    description: '通过 macOS URL Scheme（obsidian://、raycast://、shortcuts:// 等）零代码串联任意第三方桌面软件。',
    target: 'obsidian://open',
    args: '',
    interpreter: 'python3',
    icon: 'link',
    commandsJson: JSON.stringify(
      [{ id: 'obsidian.open', title: '唤起 Obsidian 主库', icon: 'link', action: 'native-launch', args: [] }],
      null,
      2,
    ),
  },
};

const CREATOR_TEMPLATES: Record<
  string,
  {
    labelZh: string;
    labelEn: string;
    surface: 'widget' | 'workspace';
    icon: string;
    permissions: string[];
    description: string;
    backendRuntime?: '' | 'python3' | 'node';
    backendCode?: string;
    agentToolsJson?: string;
    html: string;
  }
> = {
  widget: {
    labelZh: '悬浮胶囊',
    labelEn: 'Floating Widget',
    surface: 'widget',
    icon: 'timer',
    permissions: ['module-storage'],
    description: '常驻工作台角落的极简黑曜石悬浮组件，可收起为胶囊。',
    backendRuntime: '',
    html: `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <script src="/__desktop/v1/sdk.js"></script>
  <style>
    body { margin: 0; padding: 14px; font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", system-ui, sans-serif; color: #f5f5f7; background: transparent; }
    .box { border-radius: 16px; padding: 16px; background: rgba(15,17,26,0.85); border: 1px solid rgba(255,255,255,0.1); backdrop-filter: blur(24px); }
    .label { font-size: 11px; color: rgba(255,255,255,0.58); letter-spacing: 0.06em; text-transform: uppercase; }
    .count { font-size: 36px; font-weight: 600; font-variant-numeric: tabular-nums; text-align: center; margin: 12px 0; letter-spacing: -0.03em; }
    .row { display: flex; gap: 8px; }
    button { flex: 1; border: 1px solid rgba(255,255,255,0.12); border-radius: 10px; padding: 8px; font-size: 12px; font-weight: 600; cursor: pointer; background: rgba(255,255,255,0.06); color: #f5f5f7; }
    button.primary { background: #60a5fa; color: #060913; border-color: transparent; }
  </style>
</head>
<body>
  <div class="box">
    <div class="label">Daily Counter</div>
    <div id="count" class="count">0</div>
    <div class="row">
      <button id="add" class="primary" type="button">+1</button>
      <button id="reset" type="button">Reset</button>
    </div>
  </div>
  <script>
    var n = 0;
    function sync() {
      document.getElementById('count').textContent = String(n);
      window.parent.postMessage({ type: 'jackyun-widget-badge', text: n + ' Done', running: n > 0 }, '*');
      window.JackYunDesktop.storage.set('count', n).catch(function(){});
    }
    document.getElementById('add').onclick = function () { n += 1; sync(); };
    document.getElementById('reset').onclick = function () { n = 0; sync(); };
    window.JackYunDesktop.storage.get('count').then(function (r) {
      if (r && typeof r.value === 'number') n = r.value;
      sync();
    }).catch(sync);
  </script>
</body>
</html>`,
  },
  pythonBackend: {
    labelZh: 'Python 3 原生后端',
    labelEn: 'Python 3 Backend',
    surface: 'workspace',
    icon: 'terminal',
    permissions: ['module-storage', 'native-backend'],
    description: '网页仅作前端界面，真正业务逻辑运行在独立 Python 3 进程中。',
    backendRuntime: 'python3',
    backendCode: `import json, os, sys
from http.server import BaseHTTPRequestHandler, HTTPServer

PORT = int(os.environ.get("JACKYUN_PLUGIN_PORT", "0"))
TOKEN = os.environ.get("JACKYUN_PLUGIN_TOKEN", "")

class H(BaseHTTPRequestHandler):
    def log_message(self, *args): return
    def _json(self, code, data):
        b = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)
    def do_GET(self):
        if self.path == "/health": return self._json(200, {"ok": True})
        if TOKEN and self.headers.get("X-JackYun-Plugin-Token") != TOKEN:
            return self._json(403, {"error": "forbidden"})
        if self.path == "/ping":
            return self._json(200, {"message": "Hello from Python " + sys.version.split()[0], "pid": os.getpid()})
        self._json(404, {"error": "not found"})

HTTPServer(("127.0.0.1", PORT), H).serve_forever()
`,
    html: `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <script src="/__desktop/v1/sdk.js"></script>
  <style>
    body { margin: 0; padding: 28px; font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", system-ui, sans-serif; color: #f5f5f7; background: #09090d; }
    button { border: 0; border-radius: 10px; padding: 10px 18px; background: #60a5fa; color: #060913; font-size: 13px; font-weight: 600; cursor: pointer; }
    pre { margin-top: 14px; padding: 16px; border-radius: 14px; background: rgba(255,255,255,0.048); border: 1px solid rgba(255,255,255,0.095); font-size: 12px; color: #d4d4d8; }
  </style>
</head>
<body>
  <h2 style="margin:0 0 10px;font-weight:600;">My Python Backend Plugin</h2>
  <button id="ping" type="button">Ping Python 3 Backend</button>
  <pre id="out">Click to start Python sidecar…</pre>
  <script>
    document.getElementById('ping').onclick = function () {
      window.JackYunDesktop.backend.fetch('/ping').then(function (r) {
        document.getElementById('out').textContent = JSON.stringify(r.data, null, 2);
      }).catch(function (e) {
        document.getElementById('out').textContent = 'Error: ' + e.message;
      });
    };
  </script>
</body>
</html>`,
  },
  pythonAgentTool: {
    labelZh: 'Python Sidecar + Agent 工具',
    labelEn: 'Python Sidecar + Agent Tool',
    surface: 'workspace',
    icon: 'hub',
    permissions: ['module-storage', 'native-backend'],
    description: '同时为插件页面和 /ai Agent Harness 注册真实可调用工具的 Python 后端扩展。',
    backendRuntime: 'python3',
    agentToolsJson: JSON.stringify(
      [
        {
          name: 'solve_quadratic',
          description: '求解二次方程 ax^2 + bx + c = 0 的实数或复数根',
          endpoint: '/tool',
          requiresApproval: false,
          parameters: {
            type: 'object',
            properties: {
              a: { type: 'number', description: '二次项系数 a' },
              b: { type: 'number', description: '一次项系数 b' },
              c: { type: 'number', description: '常数项 c' },
            },
            required: ['a', 'b', 'c'],
          },
        },
      ],
      null,
      2,
    ),
    backendCode: `import cmath, json, os
from http.server import BaseHTTPRequestHandler, HTTPServer

PORT = int(os.environ.get("JACKYUN_PLUGIN_PORT", "0"))
TOKEN = os.environ.get("JACKYUN_PLUGIN_TOKEN", "")

class H(BaseHTTPRequestHandler):
    def log_message(self, *args): return
    def _json(self, code, data):
        b = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)
    def do_GET(self):
        if self.path == "/health": return self._json(200, {"ok": True})
        self._json(404, {"error": "not found"})
    def do_POST(self):
        if TOKEN and self.headers.get("X-JackYun-Plugin-Token") != TOKEN:
            return self._json(403, {"error": "forbidden"})
        if self.path == "/tool":
            length = int(self.headers.get("Content-Length", "0"))
            args = json.loads(self.rfile.read(length).decode("utf-8") or "{}")
            a, b, c = float(args.get("a", 1)), float(args.get("b", 0)), float(args.get("c", 0))
            if a == 0:
                return self._json(200, {"error": "a cannot be 0"})
            disc = b * b - 4 * a * c
            r1 = (-b + cmath.sqrt(disc)) / (2 * a)
            r2 = (-b - cmath.sqrt(disc)) / (2 * a)
            return self._json(200, {"discriminant": disc, "roots": [str(r1), str(r2)]})
        self._json(404, {"error": "not found"})

HTTPServer(("127.0.0.1", PORT), H).serve_forever()
`,
    html: `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <script src="/__desktop/v1/sdk.js"></script>
  <style>
    body { margin: 0; padding: 28px; font-family: -apple-system, BlinkMacSystemFont, system-ui, sans-serif; color: #f5f5f7; background: #09090d; }
    button { border: 0; border-radius: 10px; padding: 10px 16px; background: #10b981; color: #09090d; font-weight: 600; cursor: pointer; }
    pre { margin-top: 14px; padding: 14px; border-radius: 12px; background: rgba(255,255,255,0.048); border: 1px solid rgba(255,255,255,0.1); font-size: 12px; }
  </style>
</head>
<body>
  <h2 style="margin:0 0 8px;">Python Agent 工具插件</h2>
  <p style="font-size:13px;color:rgba(255,255,255,0.58);">启用后，AI 对话「Agent 模式」将自动挂载此后端提供的 <code>solve_quadratic</code> 工具。</p>
  <button id="test" type="button">本地测试 x^2 - 5x + 6 = 0</button>
  <pre id="out">点击测试工具接口…</pre>
  <script>
    document.getElementById('test').onclick = function () {
      window.JackYunDesktop.backend.fetch('/tool', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ a: 1, b: -5, c: 6 }) })
        .then(function (r) { document.getElementById('out').textContent = JSON.stringify(r.data, null, 2); })
        .catch(function (e) { document.getElementById('out').textContent = 'Error: ' + e.message; });
    };
  </script>
</body>
</html>`,
  },
  workspace: {
    labelZh: '工作台工具',
    labelEn: 'Workspace Tool',
    surface: 'workspace',
    icon: 'extension',
    permissions: ['module-storage'],
    description: '挂载到工作台的独立全画布桌面工具，数据持久化在隔离 SQLite 中。',
    backendRuntime: '',
    html: `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <script src="/__desktop/v1/sdk.js"></script>
  <style>
    body { margin: 0; padding: 28px; font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", system-ui, sans-serif; color: #f5f5f7; background: #09090d; }
    .wrap { max-width: 820px; margin: 0 auto; }
    textarea { width: 100%; height: 280px; border-radius: 14px; border: 1px solid rgba(255,255,255,0.095); background: rgba(255,255,255,0.048); color: #f5f5f7; padding: 16px; font-size: 14px; outline: none; }
    button { margin-top: 14px; border: 0; border-radius: 10px; padding: 10px 18px; background: #60a5fa; color: #060913; font-size: 13px; font-weight: 600; cursor: pointer; }
  </style>
</head>
<body>
  <div class="wrap">
    <h2>Scratchpad</h2>
    <textarea id="pad"></textarea>
    <div><button id="save" type="button">Save</button> <span id="status"></span></div>
  </div>
  <script>
    var pad = document.getElementById('pad');
    window.JackYunDesktop.storage.get('draft').then(function (r) { if (r && typeof r.value === 'string') pad.value = r.value; });
    document.getElementById('save').onclick = function () {
      window.JackYunDesktop.storage.set('draft', pad.value).then(function () {
        document.getElementById('status').textContent = 'Saved';
      });
    };
  </script>
</body>
</html>`,
  },
};

export default function PluginsPlatformPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { lang } = useLanguage();
  const locale = lang === 'en' ? 'en' : 'zh';
  const t = DESKTOP_I18N[locale];
  const openId = searchParams.get('open');
  const rawTabParam = searchParams.get('tab');

  const resolveTabParam = (v: string | null): ViewTab => {
    if (v === 'software') return 'software';
    if (v === 'plugins' || v === 'extensions' || v === 'discover') return 'plugins';
    if (v === 'github' || v === 'store' || v === 'market') return 'github';
    if (v === 'native') return 'native';
    if (v === 'drive') return 'drive';
    if (v === 'harness') return 'harness';
    if (v === 'skills') return 'skills';
    if (v === 'creator') return 'creator';
    return 'plugins';
  };

  const [tab, setTab] = useState<ViewTab>(() => resolveTabParam(rawTabParam));
  const [extSection, setExtSection] = useState<'installed' | 'discover'>(
    rawTabParam === 'discover' ? 'discover' : 'installed',
  );
  const [plugins, setPlugins] = useState<ExtendedPluginRecord[]>([]);
  const [catalog, setCatalog] = useState<CatalogEntry[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [category, setCategory] = useState<CategoryFilter>('all');
  const [qualityFilter, setQualityFilter] = useState<QualityFilter>('all');
  const [showExperimental, setShowExperimental] = useState(false);
  const [tierOverrides, setTierOverrides] = useState<Record<string, QualityTier>>(() => {
    if (typeof window === 'undefined') return {};
    try {
      const raw = window.localStorage.getItem(EXT_TIER_STORAGE_KEY);
      return raw ? (JSON.parse(raw) as Record<string, QualityTier>) : {};
    } catch {
      return {};
    }
  });
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [localPath, setLocalPath] = useState('');

  // GitHub Plugin Store & Direct Update State
  const [ghRepo, setGhRepo] = useState('YunfanShi/JackYun');
  const [ghBranch, setGhBranch] = useState('main');
  const [ghPlugins, setGhPlugins] = useState<GitHubPluginEntry[]>([]);
  const [ghLoading, setGhLoading] = useState(false);
  const [ghInstallingId, setGhInstallingId] = useState<string | null>(null);
  const [ghUpdateCount, setGhUpdateCount] = useState(0);
  const [ghSource, setGhSource] = useState('');
  const [ghUpdatedAt, setGhUpdatedAt] = useState('');
  const [ghError, setGhError] = useState('');

  // Native Software Universal Registration State (VS Code-style)
  const [nativePresetKey, setNativePresetKey] = useState<string>('macosApp');
  const [nativeId, setNativeId] = useState(NATIVE_PRESET_TEMPLATES.macosApp.id);
  const [nativeName, setNativeName] = useState(NATIVE_PRESET_TEMPLATES.macosApp.name);
  const [nativeDesc, setNativeDesc] = useState(NATIVE_PRESET_TEMPLATES.macosApp.description);
  const [nativeKind, setNativeKind] = useState<NativeKind>(NATIVE_PRESET_TEMPLATES.macosApp.kind);
  const [nativeTarget, setNativeTarget] = useState(NATIVE_PRESET_TEMPLATES.macosApp.target);
  const [nativeArgs, setNativeArgs] = useState(NATIVE_PRESET_TEMPLATES.macosApp.args);
  const [nativeInterpreter, setNativeInterpreter] = useState('python3');
  const [nativeIcon, setNativeIcon] = useState(NATIVE_PRESET_TEMPLATES.macosApp.icon);
  const [nativeEnableDrive, setNativeEnableDrive] = useState(false);
  const [nativeCommandsJson, setNativeCommandsJson] = useState(NATIVE_PRESET_TEMPLATES.macosApp.commandsJson);

  // Google Drive & Quick-Save Path Hub State
  const [driveConfig, setDriveConfig] = useState<DriveConfigClient | null>(null);
  const [detectedDriveRoots, setDetectedDriveRoots] = useState<string[]>([]);
  const [driveHistory, setDriveHistory] = useState<DriveHistoryRecord[]>([]);
  const [oauthSecretInput, setOauthSecretInput] = useState('');
  const [editPresetName, setEditPresetName] = useState('');
  const [editPresetKind, setEditPresetKind] = useState<'google_drive_desktop' | 'google_drive_api' | 'local_folder'>('google_drive_desktop');
  const [editPresetDrivePath, setEditPresetDrivePath] = useState('');
  const [editPresetLocalPath, setEditPresetLocalPath] = useState('');

  // Harness Tools & Skills State
  const [harnessTools, setHarnessTools] = useState<HarnessToolItem[]>([]);
  const [harnessPluginsCount, setHarnessPluginsCount] = useState(0);
  const [testingToolName, setTestingToolName] = useState<string | null>(null);
  const [testingToolArgs, setTestingToolArgs] = useState('{}');
  const [testingToolResult, setTestingToolResult] = useState('');

  const [skills, setSkills] = useState<PromptSkillItem[]>([]);
  const [skillFormId, setSkillFormId] = useState('');
  const [skillFormName, setSkillFormName] = useState('');
  const [skillFormCmd, setSkillFormCmd] = useState('');
  const [skillFormDesc, setSkillFormDesc] = useState('');
  const [skillFormCategory, setSkillFormCategory] = useState('study');
  const [skillFormBody, setSkillFormBody] = useState('');

  // HTML / Sidecar Creator Mode State
  const [creatorTemplate, setCreatorTemplate] = useState<string>('widget');
  const [creatorId, setCreatorId] = useState('my-focus-counter');
  const [creatorName, setCreatorName] = useState('Daily Counter');
  const [creatorDesc, setCreatorDesc] = useState(CREATOR_TEMPLATES.widget.description);
  const [creatorSurface, setCreatorSurface] = useState<'widget' | 'workspace'>('widget');
  const [creatorPerms, setCreatorPerms] = useState<string[]>(['module-storage']);
  const [creatorBackendRuntime, setCreatorBackendRuntime] = useState<'' | 'python3' | 'node'>('');
  const [creatorBackendCode, setCreatorBackendCode] = useState('');
  const [creatorAgentToolsJson, setCreatorAgentToolsJson] = useState('');
  const [creatorHtml, setCreatorHtml] = useState(CREATOR_TEMPLATES.widget.html);

  const callApi = useCallback(async (payload: Record<string, unknown>) => {
    const response = await fetch('/__desktop/v1/packages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Operation failed');
    return data.result;
  }, []);

  const callDriveApi = useCallback(async (payload: Record<string, unknown>) => {
    const response = await fetch('/__desktop/v1/google-drive', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Google Drive 操作失败');
    return data.result;
  }, []);

  const callSkillsApi = useCallback(async (payload: Record<string, unknown>) => {
    const response = await fetch('/__desktop/v1/skills', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Skills 操作失败');
    return data.result;
  }, []);

  const syncPresetEditor = useCallback((cfg: DriveConfigClient | null) => {
    if (!cfg || !Array.isArray(cfg.presets) || cfg.presets.length === 0) return;
    const cur = cfg.presets.find((p) => p.id === cfg.activePresetID) || cfg.presets[0];
    if (!cur) return;
    setEditPresetName(cur.name || '');
    setEditPresetKind(cur.kind || 'google_drive_desktop');
    setEditPresetDrivePath(cur.driveFolderPath || '');
    setEditPresetLocalPath(cur.localFolderPath || '');
  }, []);

  const refresh = useCallback(async () => {
    if (process.env.NEXT_PUBLIC_JACKYUN_DESKTOP !== '1') return;
    try {
      const [listRes, catalogRes, harnessRes, skillsRes, driveRes] = await Promise.all([
        callApi({ action: 'list' }),
        callApi({ action: 'catalog' }),
        fetch('/__desktop/v1/harness', { cache: 'no-store' }).then((r) => r.json()).catch(() => ({})),
        fetch('/__desktop/v1/skills', { cache: 'no-store' }).then((r) => r.json()).catch(() => ({})),
        fetch('/__desktop/v1/google-drive', { cache: 'no-store' }).then((r) => r.json()).catch(() => ({})),
      ]);
      setPlugins((listRes?.packages || []).filter((p: ExtendedPluginRecord) => p.kind === 'module'));
      setCatalog(catalogRes?.catalog || []);
      if (harnessRes?.result) {
        setHarnessTools(Array.isArray(harnessRes.result.tools) ? harnessRes.result.tools : []);
        setHarnessPluginsCount(Array.isArray(harnessRes.result.plugins) ? harnessRes.result.plugins.length : 0);
      }
      if (skillsRes?.result && Array.isArray(skillsRes.result.skills)) {
        setSkills(skillsRes.result.skills as PromptSkillItem[]);
      }
      if (driveRes?.result?.config) {
        const cfg = driveRes.result.config as DriveConfigClient;
        setDriveConfig(cfg);
        setDetectedDriveRoots(Array.isArray(driveRes.result.detectedDriveRoots) ? driveRes.result.detectedDriveRoots : []);
        setDriveHistory(Array.isArray(driveRes.result.history) ? driveRes.result.history : []);
        syncPresetEditor(cfg);
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Failed to load plugins');
    }
  }, [callApi, syncPresetEditor]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const tabParam = searchParams.get('tab');
    if (tabParam) {
      setTab(resolveTabParam(tabParam));
      if (tabParam === 'discover') setExtSection('discover');
      if (tabParam === 'installed') setExtSection('installed');
    }
  }, [searchParams]);

  // Quick hotkey Cmd+1..6 when on Google Drive tab
  useEffect(() => {
    if (tab !== 'drive' || !driveConfig) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey) {
        const num = Number(e.key);
        if (num >= 1 && num <= 6) {
          const matched = driveConfig.presets.find((p) => Number(p.hotkeyIndex) === num);
          if (matched) {
            e.preventDefault();
            void callDriveApi({ action: 'select-preset', presetId: matched.id })
              .then((res) => {
                if (res?.config) {
                  setDriveConfig(res.config as DriveConfigClient);
                  syncPresetEditor(res.config as DriveConfigClient);
                  setNotice(`已切换快捷归档路径至「${matched.name}」（⌘${num}），并实时同步到 JackYun Scanner`);
                }
              })
              .catch(() => {});
          }
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [tab, driveConfig, callDriveApi, syncPresetEditor]);

  const notifyChanged = () => {
    window.dispatchEvent(new Event(PLUGINS_CHANGED_EVENT));
  };

  const toggleFeaturedTier = useCallback((id: string, currentTier: QualityTier) => {
    const nextTier: QualityTier = currentTier === 'featured' ? 'standard' : 'featured';
    setTierOverrides((prev) => {
      const next = { ...prev, [id]: nextTier };
      try {
        window.localStorage.setItem(EXT_TIER_STORAGE_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
    setNotice(nextTier === 'featured' ? '已设为主推精选，置顶展示' : '已移出主推精选');
  }, []);

  const installedSoftware = useMemo(() => plugins.filter((p) => isNativeSoftwareItem(p)), [plugins]);
  const installedPluginsOnly = useMemo(() => plugins.filter((p) => !isNativeSoftwareItem(p)), [plugins]);
  const catalogSoftware = useMemo(() => catalog.filter((item) => isNativeSoftwareItem(item)), [catalog]);
  const catalogPluginsOnly = useMemo(() => catalog.filter((item) => !isNativeSoftwareItem(item)), [catalog]);

  const filteredInstalled = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const baseList = tab === 'software' ? installedSoftware : installedPluginsOnly;
    return baseList.filter((p) => {
      if (tab === 'plugins' && !matchesCategory(p, category)) return false;
      if (qualityFilter !== 'all' && resolveQualityTier(p, tierOverrides) !== qualityFilter) return false;
      if (!q) return true;
      return `${p.name} ${p.description} ${p.id}`.toLowerCase().includes(q);
    });
  }, [tab, installedSoftware, installedPluginsOnly, searchQuery, category, qualityFilter, tierOverrides]);

  const filteredCatalog = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const baseList = tab === 'software' ? catalogSoftware : catalogPluginsOnly;
    return baseList.filter((item) => {
      if (tab === 'plugins' && !matchesCategory(item, category)) return false;
      if (qualityFilter !== 'all' && resolveQualityTier(item, tierOverrides) !== qualityFilter) return false;
      if (!q) return true;
      return `${item.name} ${item.description} ${item.id}`.toLowerCase().includes(q);
    });
  }, [tab, catalogSoftware, catalogPluginsOnly, searchQuery, category, qualityFilter, tierOverrides]);

  const scannerPlugin = useMemo(() => plugins.find((p) => p.id === 'jackyun-scanner'), [plugins]);

  const handleNativeControl = async (pluginId: string, op: 'launch' | 'stop', args: string[] = []) => {
    setBusy(true);
    setNotice('');
    try {
      const res = await callApi({ action: 'native-control', id: pluginId, op, args });
      setNotice(
        op === 'launch'
          ? `已启动原生软件：${res?.target || pluginId}`
          : res?.stopped
            ? `已发送退出请求：${pluginId}`
            : `目标应用当前未运行`,
      );
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '原生软件调用失败');
    } finally {
      setBusy(false);
    }
  };

  const [pinnedSidebarIds, setPinnedSidebarIds] = useState<string[]>([]);
  useEffect(() => {
    setPinnedSidebarIds(readPinnedSidebarPluginIds());
    const onPins = () => setPinnedSidebarIds(readPinnedSidebarPluginIds());
    window.addEventListener(SIDEBAR_PINS_CHANGED_EVENT, onPins);
    return () => window.removeEventListener(SIDEBAR_PINS_CHANGED_EVENT, onPins);
  }, []);

  const handleToggle = async (plugin: ExtendedPluginRecord) => {
    setBusy(true);
    setNotice('');
    try {
      await callApi({ action: 'toggle', id: plugin.id, enabled: !plugin.enabled });
      await refresh();
      notifyChanged();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Failed');
    } finally {
      setBusy(false);
    }
  };

  const handleInstallFromPath = async (sourcePath: string, name?: string) => {
    if (!sourcePath.trim()) return;
    setBusy(true);
    setNotice('');
    try {
      const installed = await callApi({ action: 'install', sourcePath: sourcePath.trim() });
      await refresh();
      notifyChanged();
      setLocalPath('');
      setNotice(
        locale === 'en'
          ? `Installed ${name || installed.name} v${installed.version}`
          : `已安装并启用「${name || installed.name}」v${installed.version}`,
      );
      if (installed.ui?.surface !== 'widget') {
        router.push(`/plugins?open=${encodeURIComponent(installed.id)}`);
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Install failed');
    } finally {
      setBusy(false);
    }
  };

  const handleUninstall = async (plugin: ExtendedPluginRecord) => {
    setBusy(true);
    setNotice('');
    try {
      await callApi({ action: 'uninstall', id: plugin.id });
      await refresh();
      notifyChanged();
      if (openId === plugin.id) router.push('/plugins');
      setNotice(locale === 'en' ? `Uninstalled ${plugin.name}` : `已卸载「${plugin.name}」`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Uninstall failed');
    } finally {
      setBusy(false);
    }
  };

  const handleRollback = async (plugin: ExtendedPluginRecord) => {
    setBusy(true);
    setNotice('');
    try {
      const rolled = await callApi({ action: 'rollback', id: plugin.id });
      await refresh();
      notifyChanged();
      setNotice(locale === 'en' ? `Rolled back to v${rolled.active}` : `已回退至 v${rolled.active}`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Rollback failed');
    } finally {
      setBusy(false);
    }
  };

  const applyNativePreset = (key: string) => {
    const tpl = NATIVE_PRESET_TEMPLATES[key];
    if (!tpl) return;
    setNativePresetKey(key);
    setNativeKind(tpl.kind);
    setNativeId(tpl.id);
    setNativeName(tpl.name);
    setNativeDesc(tpl.description);
    setNativeTarget(tpl.target);
    setNativeArgs(tpl.args);
    setNativeInterpreter(tpl.interpreter);
    setNativeIcon(tpl.icon);
    setNativeCommandsJson(tpl.commandsJson);
  };

  const handlePickNativeApp = async () => {
    setBusy(true);
    try {
      const res = await callApi({ action: 'pick-native-app' });
      if (res && !res.cancelled && res.path) {
        setNativeTarget(String(res.path));
        if (res.suggestedKind) setNativeKind(res.suggestedKind as NativeKind);
        if (res.name) {
          const cleanName = String(res.name);
          setNativeName(cleanName);
          const slug = cleanName
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '');
          if (slug && /^[a-z]/.test(slug)) setNativeId(slug.slice(0, 42));
        }
        setNotice(`已选取本地软件：${res.path}`);
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '打开 Finder 选择器失败');
    } finally {
      setBusy(false);
    }
  };

  const handleRegisterNativePlugin = async () => {
    setBusy(true);
    setNotice('');
    try {
      let commands: unknown = undefined;
      if (nativeCommandsJson.trim()) {
        commands = JSON.parse(nativeCommandsJson);
      }
      const installed = await callApi({
        action: 'register-native-plugin',
        plugin: {
          id: nativeId.trim(),
          name: nativeName.trim(),
          description: nativeDesc.trim(),
          kind: nativeKind,
          target: nativeTarget.trim(),
          args: nativeArgs.trim(),
          interpreter: nativeInterpreter,
          icon: nativeIcon.trim() || 'apps',
          enableGoogleDrive: nativeEnableDrive,
          ...(Array.isArray(commands) ? { commands } : {}),
        },
      });
      await refresh();
      notifyChanged();
      setNotice(`已将「${installed.name}」接入 JackYun 开放平台并同步到 ⌘K 命令面板`);
      router.push(`/plugins?open=${encodeURIComponent(installed.id)}`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '注册原生软件插件失败');
    } finally {
      setBusy(false);
    }
  };

  const handleSelectDrivePreset = async (presetId: string) => {
    if (driveConfig) {
      const optimistic: DriveConfigClient = { ...driveConfig, activePresetID: presetId };
      setDriveConfig(optimistic);
      syncPresetEditor(optimistic);
      const target = optimistic.presets.find((p) => p.id === presetId);
      if (target) {
        setNotice(`已切换默认归档路径至「${target.name}」（与 JackYun Scanner 实时同步）`);
      }
    }
    try {
      const res = await callDriveApi({ action: 'select-preset', presetId });
      if (res?.config) {
        setDriveConfig(res.config as DriveConfigClient);
        syncPresetEditor(res.config as DriveConfigClient);
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '切换路径失败');
    }
  };

  const handleSaveDrivePatch = async (patch: Record<string, unknown>, okMsg: string) => {
    setBusy(true);
    setNotice('');
    try {
      const res = await callDriveApi({ action: 'save-config', config: patch });
      if (res?.config) {
        setDriveConfig(res.config as DriveConfigClient);
        if (Array.isArray(res.detectedDriveRoots)) setDetectedDriveRoots(res.detectedDriveRoots);
        syncPresetEditor(res.config as DriveConfigClient);
        setNotice(okMsg);
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '保存 Google Drive 配置失败');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveCurrentPreset = async () => {
    if (!driveConfig) return;
    const updated = driveConfig.presets.map((p) =>
      p.id === driveConfig.activePresetID
        ? {
            ...p,
            name: editPresetName.trim() || p.name,
            kind: editPresetKind,
            driveFolderPath: editPresetDrivePath.trim(),
            localFolderPath: editPresetLocalPath.trim(),
          }
        : p,
    );
    await handleSaveDrivePatch({ presets: updated }, '快捷路径已保存并同步至 JackYun Scanner');
  };

  const handleAddDrivePreset = async () => {
    if (!driveConfig) return;
    const idx = driveConfig.presets.length + 1;
    const newId = `preset-custom-${Date.now()}`;
    const nextPresets: DrivePreset[] = [
      ...driveConfig.presets,
      {
        id: newId,
        name: `快捷目录 ${idx}`,
        hotkeyIndex: idx,
        sfSymbol: 'folder',
        kind: 'google_drive_desktop',
        driveFolderPath: `JackYun/目录${idx}`,
        driveFolderID: '',
        localFolderPath: '',
      },
    ];
    await handleSaveDrivePatch({ presets: nextPresets, activePresetID: newId }, `已新增快捷路径：快捷目录 ${idx}`);
  };

  const handleDeleteCurrentPreset = async () => {
    if (!driveConfig || driveConfig.presets.length <= 1) return;
    const nextPresets = driveConfig.presets
      .filter((p) => p.id !== driveConfig.activePresetID)
      .map((p, i) => ({ ...p, hotkeyIndex: i + 1 }));
    await handleSaveDrivePatch(
      { presets: nextPresets, activePresetID: nextPresets[0].id },
      '已删除快捷路径',
    );
  };

  const handleUploadLocalFileToDrive = async () => {
    setBusy(true);
    setNotice('');
    try {
      const picked = await callDriveApi({ action: 'pick-file' });
      if (picked?.cancelled || !picked?.path) return;
      const res = await callDriveApi({
        action: 'upload-file',
        filePath: picked.path,
        presetId: driveConfig?.activePresetID,
      });
      if (Array.isArray(res?.history)) setDriveHistory(res.history as DriveHistoryRecord[]);
      setNotice(`已归档「${res?.record?.fileName}」-> ${res?.record?.destinationPath}`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '上传文件失败');
    } finally {
      setBusy(false);
    }
  };

  const handleStartGoogleOAuth = async () => {
    if (!driveConfig?.oauthClientID.trim()) {
      setNotice('请先填写 Google OAuth Desktop Client ID');
      return;
    }
    setBusy(true);
    setNotice('已拉起系统默认浏览器进行 Google Drive OAuth 2.0 授权，请在浏览器确认…');
    try {
      const res = await callDriveApi({
        action: 'start-oauth',
        clientId: driveConfig.oauthClientID.trim(),
        clientSecret: oauthSecretInput.trim() || undefined,
      });
      if (res?.config) {
        setDriveConfig(res.config as DriveConfigClient);
        setOauthSecretInput('');
        setNotice('Google Drive API OAuth 2.0 授权成功，并与原生扫描仪共享凭据！');
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Google OAuth 授权失败');
    } finally {
      setBusy(false);
    }
  };

  const applyTemplate = (key: string) => {
    const tpl = CREATOR_TEMPLATES[key];
    if (!tpl) return;
    setCreatorTemplate(key);
    setCreatorSurface(tpl.surface);
    setCreatorPerms(tpl.permissions);
    setCreatorDesc(tpl.description);
    setCreatorBackendRuntime(tpl.backendRuntime || '');
    setCreatorBackendCode(tpl.backendCode || '');
    setCreatorAgentToolsJson(tpl.agentToolsJson || '');
    setCreatorHtml(tpl.html);
    if (key === 'pythonBackend') {
      setCreatorId('my-python-tool');
      setCreatorName('My Python Tool');
    } else if (key === 'pythonAgentTool') {
      setCreatorId('math-solver-agent');
      setCreatorName('Math Solver Agent');
    }
  };

  const togglePerm = (perm: string) => {
    setCreatorPerms((prev) => (prev.includes(perm) ? prev.filter((p) => p !== perm) : [...prev, perm]));
  };

  const handleTestHarnessTool = async (name: string) => {
    setBusy(true);
    setTestingToolResult('');
    try {
      const parsedArgs = testingToolArgs.trim() ? JSON.parse(testingToolArgs) : {};
      const res = await fetch('/__desktop/v1/harness', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'execute-tool', name, args: parsedArgs, sandboxMode: 'workspace-write' }),
      });
      const j = await res.json().catch(() => ({}));
      setTestingToolResult(JSON.stringify(res.ok ? j.result : { error: j.error }, null, 2));
    } catch (err) {
      setTestingToolResult(err instanceof Error ? err.message : '调用失败');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSkill = async () => {
    setBusy(true);
    setNotice('');
    try {
      await callSkillsApi({
        action: 'upsert',
        id: skillFormId.trim() || undefined,
        name: skillFormName.trim(),
        command: skillFormCmd.trim(),
        description: skillFormDesc.trim(),
        category: skillFormCategory.trim() || 'study',
        body: skillFormBody.trim(),
      });
      await refresh();
      setSkillFormId('');
      setSkillFormName('');
      setSkillFormCmd('');
      setSkillFormDesc('');
      setSkillFormBody('');
      setNotice('已保存 Markdown Prompt 技能，可在 AI 对话输入 / 立即调用。');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '保存技能失败');
    } finally {
      setBusy(false);
    }
  };

  const handleCreatePlugin = async () => {
    setBusy(true);
    setNotice('');
    try {
      let parsedAgentTools: unknown = undefined;
      if (creatorBackendRuntime && creatorAgentToolsJson.trim()) {
        parsedAgentTools = JSON.parse(creatorAgentToolsJson);
      }
      const installed = await callApi({
        action: 'create-plugin',
        plugin: {
          id: creatorId,
          name: creatorName,
          description: creatorDesc,
          surface: creatorSurface,
          icon: creatorBackendRuntime ? 'terminal' : creatorSurface === 'widget' ? 'timer' : 'extension',
          permissions: creatorPerms,
          html: creatorHtml,
          ...(creatorBackendRuntime && creatorBackendCode.trim()
            ? { backend: { runtime: creatorBackendRuntime, code: creatorBackendCode } }
            : {}),
          ...(Array.isArray(parsedAgentTools) ? { agentTools: parsedAgentTools } : {}),
        },
      });
      await refresh();
      notifyChanged();
      setNotice(locale === 'en' ? `Mounted ${installed.name}` : `已生成并热挂载「${installed.name}」`);
      if (creatorSurface === 'workspace') {
        router.push(`/plugins?open=${encodeURIComponent(installed.id)}`);
      } else {
        setTab('plugins');
        setExtSection('installed');
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Create failed');
    } finally {
      setBusy(false);
    }
  };

  if (process.env.NEXT_PUBLIC_JACKYUN_DESKTOP !== '1') {
    return (
      <div className={`mx-auto max-w-3xl p-8 text-center ${OBSIDIAN_CARD}`}>
        <h1 className="text-xl font-semibold tracking-tight">{t.tabInstalled}</h1>
      </div>
    );
  }

  const activePlugin = openId ? plugins.find((p) => p.id === openId && p.enabled) : null;

  if (activePlugin) {
    return (
      <div className="mx-auto flex h-full max-w-7xl flex-col gap-3">
        <div className={`flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 ${OBSIDIAN_CARD}`}>
          <div className="flex min-w-0 items-center gap-3.5">
            <button
              type="button"
              onClick={() => router.push('/plugins')}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[var(--card-border)] bg-[var(--background)]/75 px-3 py-1.5 text-xs font-medium text-[var(--foreground)] hover:border-[var(--foreground)]/25"
            >
              <span className="material-icons-round text-sm">arrow_back</span>
              <span>{t.btnBack}</span>
            </button>
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-sky-400/25 bg-sky-500/10 text-sky-300">
              <span className="material-icons-round text-lg">
                {pluginIconName(activePlugin.id, activePlugin.ui?.icon, activePlugin.ui?.surface, activePlugin.nativeApp)}
              </span>
            </span>
            <div className="min-w-0">
              <h1 className="truncate text-sm font-semibold tracking-tight text-[var(--foreground)]">{activePlugin.name}</h1>
              <p className="truncate text-[11px] text-[var(--muted-foreground)]">
                v{activePlugin.version || activePlugin.active} · {runtimeTags(activePlugin, locale).join(' · ')}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {activePlugin.nativeApp && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleNativeControl(activePlugin.id, 'launch')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#60a5fa] px-3 py-1.5 text-xs font-semibold text-[#060913] transition-all hover:brightness-110 disabled:opacity-50"
              >
                <span className="material-icons-round text-sm">rocket_launch</span>
                <span>{locale === 'en' ? 'Launch Native App' : '直接启动原生软件'}</span>
              </button>
            )}
            {activePlugin.previous && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRollback(activePlugin)}
                className="rounded-lg border border-[var(--card-border)] px-3 py-1.5 text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
              >
                {t.btnRollback} v{activePlugin.previous}
              </button>
            )}
            {!activePlugin.nativeApp && (
              <button
                type="button"
                onClick={() => setPinnedSidebarIds(togglePinnedSidebarPlugin(activePlugin.id))}
                className={`inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 text-xs font-medium transition-all ${
                  pinnedSidebarIds.includes(activePlugin.id)
                    ? 'border-indigo-400/45 bg-indigo-500/18 text-indigo-300'
                    : 'border-[var(--card-border)] text-[var(--muted-foreground)] hover:border-indigo-400/35 hover:text-[var(--foreground)]'
                }`}
              >
                <span className="material-icons-round text-[14px]">push_pin</span>
                <span>
                  {pinnedSidebarIds.includes(activePlugin.id)
                    ? (locale === 'en' ? 'Pinned to Sidebar' : '已固定到侧边栏')
                    : (locale === 'en' ? 'Pin to Sidebar' : '固定到侧边栏')}
                </span>
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleToggle(activePlugin)}
              className="rounded-lg border border-[var(--card-border)] px-3 py-1.5 text-xs text-[var(--muted-foreground)] hover:border-rose-500/40 hover:text-rose-400"
            >
              {t.btnDisable}
            </button>
          </div>
        </div>
        <div className={`flex-1 overflow-hidden ${OBSIDIAN_CARD}`} style={{ minHeight: 680 }}>
          <DesktopPluginSdkFrame
            plugin={activePlugin}
            className="w-full border-0"
            style={{ height: 'calc(100vh - 11rem)', minHeight: 680 }}
          />
        </div>
      </div>
    );
  }

  const categoryPills: { id: CategoryFilter; label: string }[] = [
    { id: 'all', label: t.catAll },
    { id: 'study', label: t.catStudy },
    { id: 'ai', label: t.catAi },
    { id: 'backend', label: t.catBackend },
    { id: 'lan', label: t.catLan },
    { id: 'widget', label: t.catWidget },
  ];

  const qualityPills: { id: QualityFilter; label: string; icon: string }[] = [
    { id: 'all', icon: 'view_agenda', label: locale === 'en' ? 'All Tiers' : '全部分级' },
    { id: 'featured', icon: 'star', label: locale === 'en' ? 'Featured' : '主推精选' },
    { id: 'standard', icon: 'verified', label: locale === 'en' ? 'Utility' : '实用工具' },
    { id: 'experimental', icon: 'science', label: locale === 'en' ? 'Light / Lab' : '轻量实验' },
  ];

  const activeDrivePreset =
    driveConfig?.presets.find((p) => p.id === driveConfig.activePresetID) || driveConfig?.presets[0] || null;

  return (
    <div className="relative mx-auto max-w-7xl space-y-6 pb-14">
      {/* Zero-cost Obsidian Radial Ambient Backdrop */}
      <div
        className="pointer-events-none fixed inset-0 -z-10"
        aria-hidden="true"
        style={{
          backgroundImage:
            'radial-gradient(circle at 10% 8%, rgba(55, 48, 163, 0.28) 0%, transparent 45%), radial-gradient(circle at 90% 92%, rgba(88, 28, 135, 0.24) 0%, transparent 46%), radial-gradient(circle at 52% 38%, rgba(3, 105, 161, 0.18) 0%, transparent 42%)',
        }}
      />

      {/* Hero Header — Obsidian Fluid Frosted Glass */}
      <section className={`relative overflow-hidden p-6 sm:p-8 ${OBSIDIAN_CARD}`}>
        <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-sky-300/35 to-transparent" />
        <div className="flex flex-wrap items-end justify-between gap-6">
          <div className="max-w-2xl">
            <div className="inline-flex items-center gap-2 rounded-full border border-sky-400/25 bg-sky-500/10 px-3 py-1 text-[11px] font-semibold tracking-wide text-sky-300">
              <span className="h-1.5 w-1.5 rounded-full bg-sky-400 shadow-[0_0_8px_#60a5fa]" />
              <span>
                {locale === 'en'
                  ? 'JackYun Universal Extension Platform · v2.3'
                  : 'JackYun 通用扩展开放平台 · v2.3（类 VS Code 全栈架构）'}
              </span>
            </div>
            <h1 className="mt-4 text-3xl font-semibold tracking-[-0.03em] text-[var(--foreground)] sm:text-4xl">
              {locale === 'en' ? 'Universal Software & Extension Hub' : '通用软件插件与云端扩展中心'}
            </h1>
            <p className="mt-2.5 text-sm leading-6 text-[var(--muted-foreground)]">
              {locale === 'en'
                ? 'Mount any macOS native .app, Swift/Rust/Go binary, CLI, Python/Shell script, URL Scheme, MCP server, or HTML sandbox into JackYun Desktop with live ⌘K commands and Google Drive auto-sync.'
                : '不再局限于 HTML：可将任意 macOS 原生 .app 软件、CLI/二进制工具、Python/Shell 脚本、URL Scheme、Sidecar 后端、MCP 与 Prompt 技能统一接入 JackYun，并联动 Google Drive 自动归档。'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {scannerPlugin && scannerPlugin.enabled && (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void handleNativeControl(
                    scannerPlugin.id,
                    'launch',
                    [
                      ...(driveConfig?.activePresetID ? ['--preset', driveConfig.activePresetID] : []),
                      ...(driveConfig?.autoUploadAfterExport ? ['--auto-upload'] : []),
                    ],
                  )
                }
                className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#60a5fa] to-[#3b82f6] px-4 py-2.5 text-xs font-semibold text-[#060913] shadow-[0_8px_24px_-8px_rgba(96,165,250,0.65)] transition-all hover:brightness-110"
              >
                <span className="material-icons-round text-base">document_scanner</span>
                <span>{locale === 'en' ? 'Launch JackYun Scanner' : '一键启动 JackYun Scanner'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setTab('native')}
              className="inline-flex items-center gap-1.5 rounded-xl border border-sky-400/30 bg-sky-500/12 px-4 py-2.5 text-xs font-semibold text-sky-300 transition-colors hover:bg-sky-500/20"
            >
              <span className="material-icons-round text-base">add_box</span>
              <span>{locale === 'en' ? 'Mount Any Software' : '接入任意软件'}</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('drive')}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--card-border)] bg-[var(--background)]/75 px-4 py-2.5 text-xs font-semibold text-[var(--foreground)] transition-colors hover:border-sky-400/35"
            >
              <span className="material-icons-round text-base text-sky-400">cloud_upload</span>
              <span>{locale === 'en' ? 'Google Drive Paths' : 'Google Drive 快捷路径'}</span>
            </button>
            <Link
              href="/ai"
              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-2.5 text-xs font-semibold text-emerald-400 transition-colors hover:bg-emerald-500/15"
            >
              <span className="material-icons-round text-base">auto_awesome</span>
              <span>{locale === 'en' ? 'AI Workbench' : 'AI 工作台'}</span>
            </Link>
          </div>
        </div>

        {/* Navigation Glass Bar */}
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--card-border)] pt-5">
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { id: 'software' as const, icon: 'desktop_mac', label: locale === 'en' ? `Software (${installedSoftware.length})` : `软件 (${installedSoftware.length})` },
              { id: 'plugins' as const, icon: 'extension', label: locale === 'en' ? `Plugins (${installedPluginsOnly.length})` : `插件 (${installedPluginsOnly.length})` },
              { id: 'github' as const, icon: 'cloud_download', label: locale === 'en' ? `GitHub Store${ghUpdateCount > 0 ? ` (${ghUpdateCount})` : ''}` : `GitHub 插件市场${ghUpdateCount > 0 ? ` (${ghUpdateCount} 更新)` : ''}` },
              { id: 'native' as const, icon: 'add_box', label: locale === 'en' ? 'Mount Software' : '接入新软件' },
              { id: 'drive' as const, icon: 'cloud_sync', label: locale === 'en' ? 'Google Drive Paths' : 'Google Drive 快捷路径' },
              { id: 'harness' as const, icon: 'hub', label: locale === 'en' ? `MCP & Agent (${harnessTools.length})` : `MCP 与 Agent (${harnessTools.length})` },
              { id: 'skills' as const, icon: 'auto_fix_high', label: locale === 'en' ? `Prompt Skills (${skills.length})` : `Prompt 技能 (${skills.length})` },
              { id: 'creator' as const, icon: 'code', label: locale === 'en' ? 'HTML / Sidecar Studio' : 'HTML / Sidecar 创作' },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setTab(item.id);
                  if (item.id === 'software' || item.id === 'plugins') {
                    setCategory('all');
                    setQualityFilter('all');
                  }
                }}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium transition-all ${
                  tab === item.id
                    ? 'bg-[var(--foreground)] text-[var(--background)] shadow-sm'
                    : 'text-[var(--muted-foreground)] hover:bg-white/[0.06] hover:text-[var(--foreground)]'
                }`}
              >
                <span className="material-icons-round text-[15px]">{item.icon}</span>
                <span>{item.label}</span>
              </button>
            ))}
          </div>

          {(tab === 'software' || tab === 'plugins') && (
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={tab === 'software' ? (locale === 'en' ? 'Search software...' : '搜索已接入或可安装软件...') : t.searchPlaceholder}
              className="w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)]/75 px-3.5 py-2 text-xs text-[var(--foreground)] outline-none focus:border-sky-400/45 sm:w-64"
            />
          )}
        </div>

        {(tab === 'software' || tab === 'plugins') && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {qualityPills.map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setQualityFilter(pill.id)}
                  className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-[11px] font-medium transition-colors ${
                    qualityFilter === pill.id
                      ? pill.id === 'featured'
                        ? 'border-amber-400/55 bg-amber-500/18 text-amber-200'
                        : 'border-sky-400/50 bg-sky-500/18 text-sky-300'
                      : 'border-[var(--card-border)] bg-[var(--background)]/60 text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                  }`}
                >
                  <span className="material-icons-round text-[13px]">{pill.icon}</span>
                  <span>{pill.label}</span>
                </button>
              ))}
              {tab === 'plugins' && (
                <>
                  <span className="mx-1 h-3.5 w-px bg-[var(--card-border)]" />
                  {categoryPills.map((pill) => (
                    <button
                      key={pill.id}
                      type="button"
                      onClick={() => setCategory(pill.id)}
                      className={`rounded-full border px-3 py-1 text-[11px] font-medium transition-colors ${
                        category === pill.id
                          ? 'border-sky-400/50 bg-sky-500/18 text-sky-300'
                          : 'border-[var(--card-border)] bg-[var(--background)]/60 text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                      }`}
                    >
                      {pill.label}
                    </button>
                  ))}
                </>
              )}
            </div>
            <div className="inline-flex rounded-xl border border-[var(--card-border)] bg-[var(--background)]/75 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setExtSection('installed')}
                className={`rounded-lg px-3 py-1 font-medium ${extSection === 'installed' ? 'bg-[var(--foreground)] text-[var(--background)]' : 'text-[var(--muted-foreground)]'}`}
              >
                {t.tabInstalled} ({tab === 'software' ? installedSoftware.length : installedPluginsOnly.length})
              </button>
              <button
                type="button"
                onClick={() => setExtSection('discover')}
                className={`rounded-lg px-3 py-1 font-medium ${extSection === 'discover' ? 'bg-[var(--foreground)] text-[var(--background)]' : 'text-[var(--muted-foreground)]'}`}
              >
                {t.tabDiscover} ({tab === 'software' ? catalogSoftware.length : catalogPluginsOnly.length})
              </button>
            </div>
          </div>
        )}

        {notice && (
          <div className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-sky-400/30 bg-sky-500/10 px-4 py-2.5 text-xs text-sky-200">
            <div className="flex items-center gap-2">
              <span className="material-icons-round text-base text-sky-400">info</span>
              <span>{notice}</span>
            </div>
            <button type="button" onClick={() => setNotice('')} className="text-[var(--muted-foreground)] hover:text-[var(--foreground)]">
              <span className="material-icons-round text-sm">close</span>
            </button>
          </div>
        )}
      </section>

      {/* TAB 1 & 2: Software (Native Apps) vs Plugins (Web/Study/AI/Widget) with Quality Tiering */}
      {(tab === 'software' || tab === 'plugins') && (() => {
        const isSoftwareTab = tab === 'software';
        const renderTierBadge = (tier: QualityTier) => {
          if (tier === 'featured') {
            return (
              <span className="inline-flex items-center gap-0.5 rounded-md border border-amber-400/40 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200">
                <span className="material-icons-round text-[11px]">star</span>
                <span>{locale === 'en' ? 'Featured' : '主推精选'}</span>
              </span>
            );
          }
          if (tier === 'experimental') {
            return (
              <span className="rounded-md border border-white/10 bg-white/[0.04] px-1.5 py-0.5 text-[10px] font-medium text-[var(--muted-foreground)]">
                {locale === 'en' ? 'Light / Lab' : '轻量实验'}
              </span>
            );
          }
          return (
            <span className="rounded-md border border-sky-400/25 bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-medium text-sky-300">
              {locale === 'en' ? 'Utility' : '实用工具'}
            </span>
          );
        };

        const renderInstalledCard = (plugin: ExtendedPluginRecord) => {
          const tier = resolveQualityTier(plugin, tierOverrides);
          return (
            <article
              key={plugin.id}
              className={`flex flex-col justify-between gap-5 p-6 hover:border-white/20 ${OBSIDIAN_CARD} ${
                tier === 'featured' ? 'border-amber-400/25' : ''
              }`}
            >
              <div className="flex items-start justify-between gap-4">
                <div className="flex min-w-0 items-start gap-3.5">
                  <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl border shadow-[inset_0_1px_0_rgba(255,255,255,0.18)] ${
                    tier === 'featured'
                      ? 'border-amber-300/25 bg-gradient-to-br from-amber-500/20 via-sky-500/15 to-indigo-500/20 text-amber-200'
                      : 'border-white/12 bg-gradient-to-br from-sky-500/20 via-indigo-500/15 to-purple-500/20 text-sky-300'
                  }`}>
                    <span className="material-icons-round text-xl">
                      {pluginIconName(plugin.id, plugin.ui?.icon, plugin.ui?.surface, plugin.nativeApp)}
                    </span>
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <h2 className="truncate text-sm font-semibold tracking-tight text-[var(--foreground)]">
                        {plugin.name}
                      </h2>
                      {renderTierBadge(tier)}
                      <span className="rounded-md border border-[var(--card-border)] bg-[var(--background)]/75 px-1.5 py-0.5 font-mono text-[10px] text-[var(--muted-foreground)]">
                        v{plugin.version || plugin.active}
                      </span>
                    </div>
                    <p className="mt-1.5 text-xs leading-5 text-[var(--muted-foreground)]">
                      {plugin.description}
                    </p>
                    {plugin.contributes?.commands && plugin.contributes.commands.length > 0 && (
                      <div className="mt-2 flex flex-wrap items-center gap-1 text-[10px] text-sky-300/80">
                        <span className="material-icons-round text-xs">keyboard_command_key</span>
                        <span>已向 ⌘K 注入 {plugin.contributes.commands.length} 条命令</span>
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => toggleFeaturedTier(plugin.id, tier)}
                    title={tier === 'featured' ? '取消主推' : '设为主推精选'}
                    className={`grid h-7 w-7 place-items-center rounded-lg border transition-colors ${
                      tier === 'featured'
                        ? 'border-amber-400/40 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25'
                        : 'border-[var(--card-border)] bg-[var(--background)]/70 text-[var(--muted-foreground)] hover:text-amber-300'
                    }`}
                  >
                    <span className="material-icons-round text-[15px]">
                      {tier === 'featured' ? 'star' : 'star_outline'}
                    </span>
                  </button>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={plugin.enabled}
                    disabled={busy}
                    onClick={() => void handleToggle(plugin)}
                    className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                      plugin.enabled ? 'bg-[#60a5fa]' : 'bg-[var(--muted-foreground)]/30'
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 transform rounded-full shadow-sm transition-transform ${
                        plugin.enabled ? 'translate-x-[18px] bg-[#060913]' : 'translate-x-1 bg-white'
                      }`}
                    />
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--card-border)] pt-4">
                <div className="flex flex-wrap gap-1.5">
                  {runtimeTags(plugin, locale).map((tag) => (
                    <span
                      key={tag}
                      className="rounded-md border border-[var(--card-border)] bg-[var(--background)]/70 px-2 py-0.5 text-[10px] font-medium text-[var(--muted-foreground)]"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {plugin.enabled && plugin.nativeApp && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void handleNativeControl(
                          plugin.id,
                          'launch',
                          plugin.id === 'jackyun-scanner'
                            ? [
                                ...(driveConfig?.activePresetID ? ['--preset', driveConfig.activePresetID] : []),
                                ...(driveConfig?.autoUploadAfterExport ? ['--auto-upload'] : []),
                              ]
                            : [],
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-lg bg-[#60a5fa] px-3 py-1.5 text-xs font-semibold text-[#060913] hover:brightness-110"
                    >
                      <span className="material-icons-round text-sm">play_arrow</span>
                      <span>{locale === 'en' ? 'Launch' : '启动软件'}</span>
                    </button>
                  )}
                  {plugin.enabled && !plugin.nativeApp && (
                    <button
                      type="button"
                      onClick={() => setPinnedSidebarIds(togglePinnedSidebarPlugin(plugin.id))}
                      title={pinnedSidebarIds.includes(plugin.id)
                        ? (locale === 'en' ? 'Unpin from sidebar' : '从侧边栏取消固定')
                        : (locale === 'en' ? 'Pin to left sidebar' : '固定到左侧边栏')}
                      className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-all ${
                        pinnedSidebarIds.includes(plugin.id)
                          ? 'border-indigo-400/45 bg-indigo-500/18 text-indigo-300'
                          : 'border-[var(--card-border)] bg-[var(--background)]/70 text-[var(--muted-foreground)] hover:border-indigo-400/35 hover:text-[var(--foreground)]'
                      }`}
                    >
                      <span className="material-icons-round text-[14px]">push_pin</span>
                      <span>{pinnedSidebarIds.includes(plugin.id) ? (locale === 'en' ? 'Pinned' : '已置顶') : (locale === 'en' ? 'Sidebar' : '侧边栏')}</span>
                    </button>
                  )}
                  {plugin.enabled && plugin.ui?.surface !== 'widget' && (
                    <button
                      type="button"
                      onClick={() => router.push(`/plugins?open=${encodeURIComponent(plugin.id)}`)}
                      className="rounded-lg border border-[var(--card-border)] bg-[var(--background)]/80 px-3 py-1.5 text-xs font-semibold text-[var(--foreground)] hover:border-sky-400/40"
                    >
                      {plugin.nativeApp ? (locale === 'en' ? 'Control Hub' : '控制面板') : t.btnOpen}
                    </button>
                  )}
                  {plugin.enabled && plugin.ui?.surface === 'widget' && (
                    <button
                      type="button"
                      onClick={() => {
                        void fetch('/__desktop/v1/windows', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({
                            action: 'open-plugin',
                            pluginId: plugin.id,
                            title: plugin.name,
                            width: plugin.id === 'pomodoro-focus' ? 344 : 340,
                            height: plugin.id === 'pomodoro-focus' ? 400 : 370,
                          }),
                        });
                      }}
                      className="rounded-lg bg-[var(--foreground)] px-3 py-1.5 text-xs font-semibold text-[var(--background)] hover:opacity-90"
                    >
                      {locale === 'en' ? 'Pop Out Float' : '弹出浮窗'}
                    </button>
                  )}
                  {plugin.previous && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleRollback(plugin)}
                      className="rounded-lg border border-[var(--card-border)] px-2.5 py-1 text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                    >
                      {t.btnRollback}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleUninstall(plugin)}
                    className="rounded-lg px-2 py-1 text-xs text-[var(--muted-foreground)] hover:text-rose-400"
                  >
                    {t.btnUninstall}
                  </button>
                </div>
              </div>
            </article>
          );
        };

        const renderCatalogCard = (item: CatalogEntry) => {
          const hasUpdate = Boolean(item.installed && item.installedVersion && item.installedVersion !== item.version);
          const tier = resolveQualityTier(item, tierOverrides);
          return (
            <article
              key={item.id}
              className={`flex flex-col justify-between gap-5 p-6 hover:border-white/20 ${OBSIDIAN_CARD} ${
                tier === 'featured' ? 'border-amber-400/25' : ''
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-3.5">
                  <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl border ${
                    tier === 'featured'
                      ? 'border-amber-300/25 bg-gradient-to-br from-amber-500/20 via-sky-500/15 to-indigo-500/20 text-amber-200'
                      : 'border-white/12 bg-gradient-to-br from-sky-500/20 via-indigo-500/15 to-purple-500/20 text-sky-300'
                  }`}>
                    <span className="material-icons-round text-xl">
                      {pluginIconName(item.id, item.ui?.icon, item.ui?.surface, item.nativeApp)}
                    </span>
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <h2 className="truncate text-sm font-semibold tracking-tight text-[var(--foreground)]">{item.name}</h2>
                      {renderTierBadge(tier)}
                      <span className="rounded-md border border-[var(--card-border)] bg-[var(--background)]/75 px-1.5 py-0.5 font-mono text-[10px] text-[var(--muted-foreground)]">
                        v{item.version}
                      </span>
                    </div>
                    <p className="mt-1.5 text-xs leading-5 text-[var(--muted-foreground)]">{item.description}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => toggleFeaturedTier(item.id, tier)}
                  title={tier === 'featured' ? '取消主推' : '设为主推精选'}
                  className={`grid h-7 w-7 shrink-0 place-items-center rounded-lg border transition-colors ${
                    tier === 'featured'
                      ? 'border-amber-400/40 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25'
                      : 'border-[var(--card-border)] bg-[var(--background)]/70 text-[var(--muted-foreground)] hover:text-amber-300'
                  }`}
                >
                  <span className="material-icons-round text-[15px]">
                    {tier === 'featured' ? 'star' : 'star_outline'}
                  </span>
                </button>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--card-border)] pt-4">
                <div className="flex flex-wrap gap-1.5">
                  {runtimeTags(item, locale).map((tag) => (
                    <span
                      key={tag}
                      className="rounded-md border border-[var(--card-border)] bg-[var(--background)]/70 px-2 py-0.5 text-[10px] font-medium text-[var(--muted-foreground)]"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
                {hasUpdate ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleInstallFromPath(item.sourcePath, item.name)}
                    className="rounded-lg bg-[#60a5fa] px-3.5 py-1.5 text-xs font-semibold text-[#060913] hover:brightness-110 disabled:opacity-50"
                  >
                    {t.btnUpdateTo} v{item.version}
                  </button>
                ) : item.installed ? (
                  <button
                    type="button"
                    onClick={() => {
                      if (item.ui?.surface === 'widget') setExtSection('installed');
                      else router.push(`/plugins?open=${encodeURIComponent(item.id)}`);
                    }}
                    className="rounded-lg border border-[var(--card-border)] bg-[var(--background)]/80 px-3.5 py-1.5 text-xs font-medium text-[var(--foreground)]"
                  >
                    {item.ui?.surface === 'widget' ? t.btnInstalled : t.btnOpen}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleInstallFromPath(item.sourcePath, item.name)}
                    className="rounded-lg bg-[#60a5fa] px-4 py-1.5 text-xs font-semibold text-[#060913] hover:brightness-110 disabled:opacity-50"
                  >
                    {t.btnInstall}
                  </button>
                )}
              </div>
            </article>
          );
        };

        const renderTieredGroups = <T extends { id: string; nativeApp?: unknown; ui?: { surface?: string; category?: string } | null; capabilities?: string[] }>(
          items: T[],
          renderCard: (item: T) => React.ReactNode,
        ) => {
          if (qualityFilter !== 'all' || isSoftwareTab) {
            return <div className="grid gap-4 md:grid-cols-2">{items.map(renderCard)}</div>;
          }
          const featuredItems = items.filter((it) => resolveQualityTier(it, tierOverrides) === 'featured');
          const standardItems = items.filter((it) => resolveQualityTier(it, tierOverrides) === 'standard');
          const experimentalItems = items.filter((it) => resolveQualityTier(it, tierOverrides) === 'experimental');
          const hasPrimary = featuredItems.length > 0 || standardItems.length > 0;
          return (
            <div className="space-y-7">
              {featuredItems.length > 0 && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="material-icons-round text-base text-amber-300">star</span>
                      <h3 className="text-sm font-semibold text-[var(--foreground)]">
                        {locale === 'en' ? 'Featured & Flagship' : '主推精选'}
                      </h3>
                      <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-200">
                        {featuredItems.length}
                      </span>
                    </div>
                    <span className="text-[11px] text-[var(--muted-foreground)]">
                      {locale === 'en' ? 'Click ★ on any card to pin or unpin' : '点击任意卡片右上角 ★ 可自由设为主推或移出'}
                    </span>
                  </div>
                  <div className="grid gap-4 md:grid-cols-2">{featuredItems.map(renderCard)}</div>
                </div>
              )}
              {standardItems.length > 0 && (
                <div className="space-y-3">
                  <div className="flex items-center gap-2">
                    <span className="material-icons-round text-base text-sky-400">verified</span>
                    <h3 className="text-sm font-semibold text-[var(--foreground)]">
                      {locale === 'en' ? 'Utility Plugins' : '实用工具插件'}
                    </h3>
                    <span className="rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] font-semibold text-sky-300">
                      {standardItems.length}
                    </span>
                  </div>
                  <div className="grid gap-4 md:grid-cols-2">{standardItems.map(renderCard)}</div>
                </div>
              )}
              {experimentalItems.length > 0 && (
                <div className="space-y-3">
                  <button
                    type="button"
                    onClick={() => setShowExperimental((prev) => !prev)}
                    className="flex w-full items-center justify-between rounded-xl border border-[var(--card-border)] bg-[var(--background)]/60 px-4 py-2.5 text-left transition-colors hover:border-white/20"
                  >
                    <div className="flex items-center gap-2">
                      <span className="material-icons-round text-base text-[var(--muted-foreground)]">science</span>
                      <span className="text-xs font-semibold text-[var(--foreground)]">
                        {locale === 'en' ? 'Lightweight & Experimental Plugins' : '轻量与实验性插件'}
                      </span>
                      <span className="rounded-full bg-white/[0.08] px-2 py-0.5 text-[10px] font-medium text-[var(--muted-foreground)]">
                        {experimentalItems.length}
                      </span>
                    </div>
                    <span className="inline-flex items-center gap-1 text-[11px] text-[var(--muted-foreground)]">
                      <span>{showExperimental || !hasPrimary ? (locale === 'en' ? 'Collapse' : '收起') : (locale === 'en' ? 'Expand' : '点击展开')}</span>
                      <span className="material-icons-round text-base">
                        {showExperimental || !hasPrimary ? 'expand_less' : 'expand_more'}
                      </span>
                    </span>
                  </button>
                  {(showExperimental || !hasPrimary) && (
                    <div className="grid gap-4 md:grid-cols-2 opacity-90">{experimentalItems.map(renderCard)}</div>
                  )}
                </div>
              )}
            </div>
          );
        };

        return (
          <section className="space-y-5">
            {isSoftwareTab && (
              <div className={`flex flex-wrap items-center justify-between gap-3 p-4 sm:px-5 ${OBSIDIAN_SUBCARD}`}>
                <div className="flex items-center gap-3">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-sky-400/30 bg-sky-500/15 text-sky-300">
                    <span className="material-icons-round text-lg">desktop_mac</span>
                  </span>
                  <div>
                    <p className="text-xs font-semibold text-[var(--foreground)]">
                      {locale === 'en' ? 'Native Software & Desktop Apps' : '原生软件与桌面应用（独立于轻量插件）'}
                    </p>
                    <p className="text-[11px] text-[var(--muted-foreground)]">
                      {locale === 'en' ? 'Full macOS .app bundles, CLI tools, and native integrations shown in your sidebar Software group.' : '这里仅管理具备独立原生程序的软件（如 JackYun Scanner），并自动显示在左侧边栏「软件」分组中。'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setTab('native')}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#60a5fa] px-3.5 py-2 text-xs font-semibold text-[#060913] hover:brightness-110"
                >
                  <span className="material-icons-round text-sm">add</span>
                  <span>{locale === 'en' ? 'Mount Software' : '接入新软件'}</span>
                </button>
              </div>
            )}

            {extSection === 'installed' ? (
              filteredInstalled.length === 0 ? (
                <div className={`p-12 text-center border-dashed ${OBSIDIAN_CARD}`}>
                  <p className="text-base font-semibold tracking-tight text-[var(--foreground)]">
                    {isSoftwareTab
                      ? (locale === 'en' ? 'No native software mounted yet' : '当前筛选下暂无已接入的原生软件')
                      : (installedPluginsOnly.length === 0 ? t.emptyInstalled : t.emptyFiltered)}
                  </p>
                  <p className="mt-2 text-xs text-[var(--muted-foreground)]">{t.emptyInstalledHint}</p>
                  <div className="mt-5 flex justify-center gap-3">
                    <button
                      type="button"
                      onClick={() => setExtSection('discover')}
                      className="rounded-xl bg-[var(--foreground)] px-4 py-2 text-xs font-semibold text-[var(--background)]"
                    >
                      {t.pluginsBrowseMarket}
                    </button>
                    {isSoftwareTab && (
                      <button
                        type="button"
                        onClick={() => setTab('native')}
                        className="rounded-xl border border-sky-400/35 bg-sky-500/10 px-4 py-2 text-xs font-semibold text-sky-300"
                      >
                        接入任意原生软件
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                renderTieredGroups(filteredInstalled, renderInstalledCard)
              )
            ) : (
              <>
                {filteredCatalog.length === 0 ? (
                  <div className={`p-10 text-center border-dashed ${OBSIDIAN_CARD}`}>
                    <p className="text-sm font-medium text-[var(--muted-foreground)]">
                      {locale === 'en' ? 'No matching items in store' : '当前筛选下暂无匹配的商店项目'}
                    </p>
                  </div>
                ) : (
                  renderTieredGroups(filteredCatalog, renderCatalogCard)
                )}

                <div className={`p-6 ${OBSIDIAN_CARD}`}>
                  <h3 className="text-sm font-semibold tracking-tight text-[var(--foreground)]">{t.importTitle}</h3>
                  <p className="mt-1 text-xs text-[var(--muted-foreground)]">{t.importDesc}</p>
                  <div className="mt-3.5 flex flex-wrap gap-2">
                    <input
                      type="text"
                      value={localPath}
                      onChange={(e) => setLocalPath(e.target.value)}
                      placeholder="/path/to/my-plugin-1.0.0"
                      className="min-w-0 flex-1 rounded-xl border border-[var(--card-border)] bg-[var(--background)]/75 px-3.5 py-2 text-xs text-[var(--foreground)] outline-none focus:border-sky-400/45"
                    />
                    <button
                      type="button"
                      disabled={busy || !localPath.trim()}
                      onClick={() => void handleInstallFromPath(localPath)}
                      className="rounded-xl bg-[var(--foreground)] px-4 py-2 text-xs font-semibold text-[var(--background)] disabled:opacity-40"
                    >
                      {t.importBtn}
                    </button>
                  </div>
                </div>
              </>
            )}
          </section>
        );
      })()}

      {/* TAB 2: Universal Native Software Extension Registration (VS Code Style — Zero HTML Required) */}
      {tab === 'native' && (
        <section className={`p-6 sm:p-7 space-y-6 ${OBSIDIAN_CARD}`}>
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--card-border)] pb-5">
            <div>
              <div className="inline-flex items-center gap-1.5 rounded-full border border-sky-400/25 bg-sky-500/10 px-2.5 py-0.5 text-[11px] font-medium text-sky-300">
                <span className="material-icons-round text-xs">layers</span>
                <span>VS Code 风格通用软件宿主 · 无需编写 HTML</span>
              </div>
              <h2 className="mt-2.5 text-lg font-semibold tracking-tight text-[var(--foreground)]">
                将任意桌面软件、命令行工具、脚本或 URL 协议接入 JackYun
              </h2>
              <p className="mt-1 text-xs text-[var(--muted-foreground)]">
                系统将自动生成 Obsidian 流体磨砂玻璃启动控制面板、写入 SHA-256 校验包，并将你定义的命令实时注入 ⌘K / ⌘⇧P 全局命令面板。
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {Object.entries(NATIVE_PRESET_TEMPLATES).map(([key, tpl]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => applyNativePreset(key)}
                  className={`rounded-xl border px-3 py-1.5 text-xs font-medium transition-all ${
                    nativePresetKey === key
                      ? 'border-sky-400/50 bg-sky-500/18 text-sky-200'
                      : 'border-[var(--card-border)] bg-[var(--background)]/70 text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                  }`}
                >
                  {tpl.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <label className="block text-xs">
              <span className="font-medium text-[var(--muted-foreground)]">插件 ID（唯一标识）</span>
              <input
                type="text"
                value={nativeId}
                onChange={(e) => setNativeId(e.target.value)}
                placeholder="例如：obsidian-vault"
                className="mt-1.5 w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)]/75 px-3 py-2 font-mono text-xs text-[var(--foreground)] outline-none focus:border-sky-400/45"
              />
            </label>
            <label className="block text-xs">
              <span className="font-medium text-[var(--muted-foreground)]">显示名称</span>
              <input
                type="text"
                value={nativeName}
                onChange={(e) => setNativeName(e.target.value)}
                placeholder="例如：Obsidian / Blender / FFmpeg"
                className="mt-1.5 w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)]/75 px-3 py-2 text-xs text-[var(--foreground)] outline-none focus:border-sky-400/45"
              />
            </label>
            <label className="block text-xs">
              <span className="font-medium text-[var(--muted-foreground)]">接入运行时类型</span>
              <select
                value={nativeKind}
                onChange={(e) => setNativeKind(e.target.value as NativeKind)}
                className="mt-1.5 w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)]/75 px-3 py-2 text-xs text-[var(--foreground)] outline-none focus:border-sky-400/45"
              >
                <option value="macos-app">macOS 原生应用 (.app)</option>
                <option value="binary">原生编译二进制 (Swift/Rust/Go/C++)</option>
                <option value="cli">系统 CLI 命令行工具</option>
                <option value="script">本地脚本 (Python/Node/Shell/AppleScript)</option>
                <option value="url-scheme">URL Scheme 跨软件协议</option>
              </select>
            </label>
            <label className="block text-xs">
              <span className="font-medium text-[var(--muted-foreground)]">Material 图标名</span>
              <input
                type="text"
                value={nativeIcon}
                onChange={(e) => setNativeIcon(e.target.value)}
                placeholder="apps / terminal / document_scanner"
                className="mt-1.5 w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)]/75 px-3 py-2 font-mono text-xs text-[var(--foreground)] outline-none focus:border-sky-400/45"
              />
            </label>
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            <label className="block text-xs lg:col-span-2">
              <span className="font-medium text-[var(--muted-foreground)]">
                {nativeKind === 'url-scheme' ? '目标 URL Scheme（如 obsidian://open）' : '软件路径 (.app) / 可执行文件 / 脚本绝对路径'}
              </span>
              <div className="mt-1.5 flex gap-2">
                <input
                  type="text"
                  value={nativeTarget}
                  onChange={(e) => setNativeTarget(e.target.value)}
                  placeholder="/Applications/YourApp.app"
                  className="min-w-0 flex-1 rounded-xl border border-[var(--card-border)] bg-[var(--background)]/75 px-3.5 py-2 font-mono text-xs text-[var(--foreground)] outline-none focus:border-sky-400/45"
                />
                {nativeKind !== 'url-scheme' && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handlePickNativeApp()}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-sky-400/35 bg-sky-500/12 px-3.5 py-2 text-xs font-semibold text-sky-300 hover:bg-sky-500/20"
                  >
                    <span className="material-icons-round text-sm">folder_open</span>
                    <span>从 macOS 选择软件</span>
                  </button>
                )}
              </div>
            </label>

            {nativeKind === 'script' ? (
              <label className="block text-xs">
                <span className="font-medium text-[var(--muted-foreground)]">脚本解释器</span>
                <select
                  value={nativeInterpreter}
                  onChange={(e) => setNativeInterpreter(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)]/75 px-3 py-2 text-xs text-[var(--foreground)] outline-none"
                >
                  <option value="python3">python3</option>
                  <option value="node">node</option>
                  <option value="zsh">zsh</option>
                  <option value="bash">bash</option>
                  <option value="osascript">osascript (AppleScript)</option>
                  <option value="swift">swift</option>
                </select>
              </label>
            ) : (
              <label className="block text-xs">
                <span className="font-medium text-[var(--muted-foreground)]">默认启动参数（空格分隔，可选）</span>
                <input
                  type="text"
                  value={nativeArgs}
                  onChange={(e) => setNativeArgs(e.target.value)}
                  placeholder="--flag value"
                  className="mt-1.5 w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)]/75 px-3 py-2 font-mono text-xs text-[var(--foreground)] outline-none"
                />
              </label>
            )}
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div className="space-y-3">
              <label className="block text-xs">
                <span className="font-medium text-[var(--muted-foreground)]">插件功能描述</span>
                <textarea
                  rows={3}
                  value={nativeDesc}
                  onChange={(e) => setNativeDesc(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)]/75 p-3 text-xs leading-5 text-[var(--foreground)] outline-none focus:border-sky-400/45"
                />
              </label>
              <label className={`flex cursor-pointer items-center justify-between gap-3 p-3.5 text-xs ${OBSIDIAN_SUBCARD}`}>
                <div>
                  <div className="font-semibold text-[var(--foreground)]">同时授予 Google Drive 云端读写权限</div>
                  <div className="mt-0.5 text-[11px] text-[var(--muted-foreground)]">
                    允许该插件通过 JackYunDesktop.drive SDK 联动统一 Google Drive 快捷路径
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={nativeEnableDrive}
                  onChange={(e) => setNativeEnableDrive(e.target.checked)}
                  className="h-4 w-4 accent-[#60a5fa]"
                />
              </label>
            </div>

            <label className="block text-xs">
              <span className="font-medium text-[var(--muted-foreground)]">
                VS Code 风格命令贡献（contributes.commands，自动注册到 ⌘K 命令面板）
              </span>
              <textarea
                rows={6}
                spellCheck={false}
                value={nativeCommandsJson}
                onChange={(e) => setNativeCommandsJson(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-[var(--card-border)] bg-[var(--card-elevated)] p-3 font-mono text-[11px] leading-5 text-zinc-200 outline-none focus:border-sky-400/45"
              />
            </label>
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              disabled={busy || !nativeId.trim() || !nativeName.trim() || !nativeTarget.trim()}
              onClick={() => void handleRegisterNativePlugin()}
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#60a5fa] to-[#3b82f6] px-5 py-2.5 text-xs font-semibold text-[#060913] shadow-[0_8px_24px_-8px_rgba(96,165,250,0.6)] hover:brightness-110 disabled:opacity-45"
            >
              <span className="material-icons-round text-base">bolt</span>
              <span>生成 Obsidian 玻璃插件包并立即热挂载</span>
            </button>
          </div>
        </section>
      )}

      {/* TAB 3: Google Drive & Quick-Save Path Shortcuts Hub */}
      {tab === 'drive' && (
        <section className="space-y-5">
          <div className="grid gap-5 lg:grid-cols-12">
            {/* Left 7 cols: Quick Save Path Shortcuts (Cmd+1..6) */}
            <div className={`p-6 space-y-4 lg:col-span-7 ${OBSIDIAN_CARD}`}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="flex items-center gap-2 text-base font-semibold text-[var(--foreground)]">
                    <span className="material-icons-round text-lg text-sky-400">folder_special</span>
                    <span>快捷保存路径（无数量限制 · 全局实时同步）</span>
                  </h2>
                  <p className="mt-1 text-xs text-[var(--muted-foreground)]">
                    点击卡片即可切换默认归档目录，支持无限新增路径，JackYun Scanner 扫描导出与桌面端直传共享同一份实时配置。
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleUploadLocalFileToDrive()}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#60a5fa] px-3.5 py-2 text-xs font-semibold text-[#060913] hover:brightness-110"
                  >
                    <span className="material-icons-round text-sm">upload_file</span>
                    <span>选文件立即传 Drive</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleAddDrivePreset()}
                    className="rounded-xl border border-[var(--card-border)] bg-[var(--background)]/75 px-3 py-2 text-xs font-medium text-[var(--foreground)] hover:border-sky-400/40 disabled:opacity-40"
                  >
                    + 新增路径
                  </button>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                {(driveConfig?.presets || []).map((p) => {
                  const isActive = p.id === driveConfig?.activePresetID;
                  const resolved = resolveDrivePresetDestination(p, driveConfig, detectedDriveRoots, locale);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => void handleSelectDrivePreset(p.id)}
                      className={`flex flex-col gap-2 rounded-2xl border p-4 text-left transition-all ${
                        isActive
                          ? 'border-sky-400/55 bg-sky-500/15 shadow-[inset_0_1px_0_rgba(255,255,255,0.16),0_10px_28px_-14px_rgba(96,165,250,0.65)]'
                          : 'border-[var(--card-border)] bg-[var(--background)]/65 hover:border-white/20'
                      }`}
                    >
                      <div className="flex w-full items-center justify-between gap-2">
                        <span className="truncate text-sm font-semibold text-[var(--foreground)]">{p.name}</span>
                      </div>
                      <div className="w-full truncate font-mono text-[11px] text-[var(--muted-foreground)]" title={resolved.displayPath}>
                        {resolved.displayPath}
                      </div>
                      <div className="flex w-full items-center justify-between text-[10px]">
                        <span className={`rounded px-2 py-0.5 ${resolved.ready ? 'bg-emerald-500/15 text-emerald-300' : 'bg-amber-500/15 text-amber-300'}`}>
                          {p.kind === 'google_drive_api'
                            ? 'Drive API v3'
                            : p.kind === 'local_folder'
                              ? (locale === 'en' ? 'Local Folder' : '本地文件夹')
                              : (locale === 'en' ? 'Drive Sync' : 'Drive 桌面同步盘')}
                        </span>
                        <span className={isActive ? 'font-semibold text-sky-300' : 'text-[var(--muted-foreground)]'}>
                          {isActive ? (locale === 'en' ? 'Active' : '当前激活') : (locale === 'en' ? 'Select' : '点击切换')}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Active Preset Editor */}
              {activeDrivePreset && (() => {
                const liveResolved = resolveDrivePresetDestination(
                  {
                    ...activeDrivePreset,
                    name: editPresetName || activeDrivePreset.name,
                    kind: editPresetKind,
                    driveFolderPath: editPresetDrivePath,
                    localFolderPath: editPresetLocalPath,
                  },
                  driveConfig,
                  detectedDriveRoots,
                  locale,
                );
                return (
                <div className={`p-4 space-y-3 ${OBSIDIAN_SUBCARD}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[var(--foreground)]">
                      {locale === 'en'
                        ? `Edit Preset (⌘${activeDrivePreset.hotkeyIndex} · ${activeDrivePreset.name})`
                        : `编辑当前快捷路径（⌘${activeDrivePreset.hotkeyIndex} · ${activeDrivePreset.name}）`}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={busy || (driveConfig?.presets.length || 0) <= 1}
                        onClick={() => void handleDeleteCurrentPreset()}
                        className="rounded-lg border border-rose-500/25 bg-rose-500/10 px-2.5 py-1 text-[11px] font-medium text-rose-300 disabled:opacity-40"
                      >
                        {locale === 'en' ? 'Delete' : '删除'}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleSaveCurrentPreset()}
                        className="rounded-lg bg-[#60a5fa] px-3 py-1 text-[11px] font-semibold text-[#060913]"
                      >
                        {locale === 'en' ? 'Save' : '保存修改'}
                      </button>
                    </div>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block text-[11px] text-[var(--muted-foreground)]">
                      <span>{locale === 'en' ? 'Name' : '快捷名称'}</span>
                      <input
                        value={editPresetName}
                        onChange={(e) => setEditPresetName(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-3 py-1.5 text-xs text-[var(--foreground)] outline-none"
                      />
                    </label>
                    <label className="block text-[11px] text-[var(--muted-foreground)]">
                      <span>{locale === 'en' ? 'Storage Mode' : '归档方式'}</span>
                      <select
                        value={editPresetKind}
                        onChange={(e) =>
                          setEditPresetKind(e.target.value as 'google_drive_desktop' | 'google_drive_api' | 'local_folder')
                        }
                        className="mt-1 w-full rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-3 py-1.5 text-xs text-[var(--foreground)] outline-none"
                      >
                        <option value="google_drive_desktop">{locale === 'en' ? 'Google Drive Desktop Mount' : 'Google Drive 桌面同步盘（零配置推荐）'}</option>
                        <option value="google_drive_api">{locale === 'en' ? 'Google Drive API v3' : 'Google Drive API v3 云端直传'}</option>
                        <option value="local_folder">{locale === 'en' ? 'Local Folder' : '自定义本地目录'}</option>
                      </select>
                    </label>
                  </div>
                  <label className="block text-[11px] text-[var(--muted-foreground)]">
                    <span>{locale === 'en' ? 'Google Drive Subpath' : 'Google Drive 目标子路径（自动创建多级目录）'}</span>
                    <input
                      value={editPresetDrivePath}
                      onChange={(e) => setEditPresetDrivePath(e.target.value)}
                      placeholder="JackYun/数学试卷"
                      className="mt-1 w-full rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-3 py-1.5 font-mono text-xs text-[var(--foreground)] outline-none"
                    />
                  </label>
                  <label className="block text-[11px] text-[var(--muted-foreground)]">
                    <span>{locale === 'en' ? 'Bound Folder Path (auto-saves on pick)' : '本地 / 同步盘绝对路径（选取后自动识别并立即保存）'}</span>
                    <div className="mt-1 flex gap-2">
                      <input
                        value={editPresetLocalPath}
                        onChange={(e) => setEditPresetLocalPath(e.target.value)}
                        placeholder="/Users/.../Library/CloudStorage/GoogleDrive-.../My Drive/JackYun/数学试卷"
                        className="min-w-0 flex-1 rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-3 py-1.5 font-mono text-xs text-[var(--foreground)] outline-none"
                      />
                      <button
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          if (!driveConfig || !activeDrivePreset) return;
                          const picked = await callDriveApi({ action: 'pick-folder' }).catch(() => null);
                          if (!picked || picked.cancelled || !picked.path) return;
                          const bound = bindPickedDriveFolder(
                            String(picked.path),
                            {
                              ...activeDrivePreset,
                              name: editPresetName.trim() || activeDrivePreset.name,
                              kind: editPresetKind,
                              driveFolderPath: editPresetDrivePath.trim(),
                              localFolderPath: editPresetLocalPath.trim(),
                            },
                            driveConfig,
                            detectedDriveRoots,
                          );
                          setEditPresetKind(bound.kind);
                          setEditPresetDrivePath(bound.driveFolderPath);
                          setEditPresetLocalPath(bound.localFolderPath);
                          const updatedPresets = driveConfig.presets.map((p) => (p.id === activeDrivePreset.id ? bound : p));
                          await handleSaveDrivePatch(
                            { presets: updatedPresets },
                            locale === 'en'
                              ? `Bound & saved folder: ${bound.localFolderPath}`
                              : `已绑定并自动保存路径：${bound.localFolderPath}`,
                          );
                        }}
                        className="shrink-0 rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] hover:border-sky-400/40"
                      >
                        {locale === 'en' ? 'Choose Folder' : '选取目录'}
                      </button>
                    </div>
                  </label>
                  <div
                    className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-[11px] ${
                      liveResolved.ready
                        ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-200'
                        : 'border-amber-500/30 bg-amber-500/10 text-amber-200'
                    }`}
                  >
                    <span className="min-w-0 flex-1 break-all font-mono">
                      {liveResolved.ready
                        ? (locale === 'en' ? `Save target: ${liveResolved.displayPath}` : `实际保存路径：${liveResolved.displayPath}`)
                        : liveResolved.warning}
                    </span>
                    {liveResolved.localDir && (
                      <button
                        type="button"
                        onClick={() => void callDriveApi({ action: 'open-file', filePath: liveResolved.localDir }).catch(() => {})}
                        className="shrink-0 rounded border border-white/15 bg-white/10 px-2 py-0.5 text-[10px] font-medium text-white hover:bg-white/20"
                      >
                        {locale === 'en' ? 'Open in Finder' : '访达打开'}
                      </button>
                    )}
                  </div>
                </div>
                );
              })()}
            </div>

            {/* Right 5 cols: Google Drive Auto-Upload Dual Engine */}
            <div className={`p-6 space-y-4 lg:col-span-5 ${OBSIDIAN_CARD}`}>
              <div>
                <h2 className="flex items-center gap-2 text-base font-semibold text-[var(--foreground)]">
                  <span className="material-icons-round text-lg text-sky-400">cloud_done</span>
                  <span>Google Drive 双引擎连接</span>
                </h2>
                <p className="mt-1 text-xs text-[var(--muted-foreground)]">
                  同时支持 macOS Google Drive 桌面同步盘与 Google Drive API v3 OAuth 2.0 直传。
                </p>
              </div>

              <label className={`flex cursor-pointer items-center justify-between gap-3 p-3.5 ${OBSIDIAN_SUBCARD}`}>
                <div>
                  <div className="text-xs font-semibold text-[var(--foreground)]">导出 PDF 后自动上传 Google Drive</div>
                  <div className="mt-0.5 text-[11px] text-[var(--muted-foreground)]">
                    开启后，JackYun Scanner 导出完成立即按当前 ⌘ 路径自动同步
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={Boolean(driveConfig?.autoUploadAfterExport)}
                  onChange={(e) =>
                    void handleSaveDrivePatch(
                      { autoUploadAfterExport: e.target.checked },
                      e.target.checked ? '已开启扫描后自动上传 Google Drive' : '已关闭扫描后自动上传',
                    )
                  }
                  className="h-4 w-4 accent-[#60a5fa]"
                />
              </label>

              <div className={`p-4 space-y-2.5 ${OBSIDIAN_SUBCARD}`}>
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[var(--foreground)]">引擎 A · Google Drive 桌面同步盘</span>
                  <span
                    className={`rounded-md px-2 py-0.5 text-[10px] font-semibold ${
                      driveConfig?.customDriveMountRoot || detectedDriveRoots.length > 0
                        ? 'bg-emerald-500/15 text-emerald-400'
                        : 'bg-amber-500/15 text-amber-400'
                    }`}
                  >
                    {driveConfig?.customDriveMountRoot
                      ? '已指定根目录'
                      : detectedDriveRoots.length > 0
                        ? '已自动检测到挂载'
                        : '未检测到本地挂载'}
                  </span>
                </div>
                <div className="flex gap-2">
                  <input
                    value={driveConfig?.customDriveMountRoot || ''}
                    onChange={(e) =>
                      setDriveConfig((prev) => (prev ? { ...prev, customDriveMountRoot: e.target.value } : prev))
                    }
                    placeholder={detectedDriveRoots[0] || '留空自动识别 ~/Library/CloudStorage/GoogleDrive-*'}
                    className="min-w-0 flex-1 rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-3 py-1.5 font-mono text-[11px] text-[var(--foreground)] outline-none"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      const picked = await callDriveApi({ action: 'pick-folder' }).catch(() => null);
                      if (picked && !picked.cancelled && picked.path) {
                        await handleSaveDrivePatch({ customDriveMountRoot: String(picked.path) }, '已绑定 Google Drive 同步盘根目录');
                      }
                    }}
                    className="shrink-0 rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)]"
                  >
                    选取
                  </button>
                </div>
              </div>

              <div className={`p-4 space-y-2.5 ${OBSIDIAN_SUBCARD}`}>
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[var(--foreground)]">引擎 B · Drive API v3 (OAuth PKCE)</span>
                  <span
                    className={`rounded-md px-2 py-0.5 text-[10px] font-semibold ${
                      driveConfig?.isOAuthConnected ? 'bg-emerald-500/15 text-emerald-400' : 'bg-white/[0.08] text-[var(--muted-foreground)]'
                    }`}
                  >
                    {driveConfig?.isOAuthConnected ? driveConfig.accountEmail || '已授权' : '未授权'}
                  </span>
                </div>
                <input
                  value={driveConfig?.oauthClientID || ''}
                  onChange={(e) => setDriveConfig((prev) => (prev ? { ...prev, oauthClientID: e.target.value } : prev))}
                  placeholder="Google OAuth Desktop Client ID"
                  className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-3 py-1.5 font-mono text-[11px] text-[var(--foreground)] outline-none"
                />
                <input
                  type="password"
                  value={oauthSecretInput}
                  onChange={(e) => setOauthSecretInput(e.target.value)}
                  placeholder="Client Secret（可选，已保存则留空）"
                  className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-3 py-1.5 font-mono text-[11px] text-[var(--foreground)] outline-none"
                />
                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void handleSaveDrivePatch(
                        {
                          customDriveMountRoot: driveConfig?.customDriveMountRoot || '',
                          oauthClientID: driveConfig?.oauthClientID || '',
                          ...(oauthSecretInput.trim() ? { oauthClientSecret: oauthSecretInput.trim() } : {}),
                        },
                        '已保存 Google Drive 凭据配置',
                      )
                    }
                    className="rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)]"
                  >
                    保存配置
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleStartGoogleOAuth()}
                    className="rounded-lg bg-[#60a5fa] px-3 py-1.5 text-xs font-semibold text-[#060913]"
                  >
                    浏览器授权连接
                  </button>
                  {driveConfig?.isOAuthConnected && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        const res = await callDriveApi({ action: 'disconnect-oauth' }).catch(() => null);
                        if (res?.config) {
                          setDriveConfig(res.config as DriveConfigClient);
                          setNotice('已断开 Google Drive OAuth 授权');
                        }
                      }}
                      className="rounded-lg border border-rose-500/25 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-300"
                    >
                      断开
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Sync History */}
          <div className={`p-6 space-y-3 ${OBSIDIAN_CARD}`}>
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-[var(--foreground)]">
                <span className="material-icons-round text-base text-sky-400">history</span>
                <span>最近扫描与 Google Drive 归档记录（{driveHistory.length}）</span>
              </h3>
              <button
                type="button"
                onClick={() => void refresh()}
                className="rounded-lg border border-[var(--card-border)] bg-[var(--background)]/75 px-3 py-1 text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
              >
                刷新记录
              </button>
            </div>
            {driveHistory.length === 0 ? (
              <p className="text-xs text-[var(--muted-foreground)]">
                暂无归档记录。在 JackYun Scanner 扫描导出 PDF 或点击上方「选文件立即传 Drive」后，这里将实时展示上传与同步状态。
              </p>
            ) : (
              <div className="space-y-2">
                {driveHistory.slice(0, 12).map((rec) => (
                  <div
                    key={rec.id}
                    className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3 ${OBSIDIAN_SUBCARD}`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-xs font-semibold text-[var(--foreground)]">{rec.fileName}</span>
                        <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-sky-300">
                          {rec.presetName}
                        </span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                            rec.status === 'failed'
                              ? 'bg-rose-500/15 text-rose-400'
                              : 'bg-emerald-500/15 text-emerald-400'
                          }`}
                        >
                          {rec.status === 'uploaded_drive_api'
                            ? 'Google Drive 云端'
                            : rec.status === 'synced_drive_desktop'
                              ? 'Drive 同步盘'
                              : rec.status === 'failed'
                                ? '失败'
                                : '本地保存'}
                        </span>
                      </div>
                      <div className="mt-1 truncate font-mono text-[11px] text-[var(--muted-foreground)]">
                        {rec.destinationPath}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {rec.localPath && (
                        <button
                          type="button"
                          onClick={() => void callDriveApi({ action: 'reveal-file', filePath: rec.localPath }).catch(() => {})}
                          className="rounded-lg border border-[var(--card-border)] px-2.5 py-1 text-[11px] text-[var(--foreground)] hover:border-sky-400/40"
                        >
                          Finder
                        </button>
                      )}
                      {rec.remoteWebLink && (
                        <a
                          href={rec.remoteWebLink}
                          target="_blank"
                          rel="noreferrer"
                          className="rounded-lg bg-[#60a5fa] px-2.5 py-1 text-[11px] font-semibold text-[#060913]"
                        >
                          打开 Drive
                        </a>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {/* TAB 4: MCP & Agent Harness */}
      {tab === 'harness' && (
        <section className="space-y-6">
          <div className={`p-6 ${OBSIDIAN_CARD}`}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-[var(--foreground)]">
                  Cordis 微内核已挂载 Agent 工具（{harnessPluginsCount} 插件 · {harnessTools.length} 工具）
                </h2>
                <p className="mt-1 text-xs text-[var(--muted-foreground)]">
                  在 JackYun AI 开启「Agent 模式」时，大模型可直接调用这些本地工具、Python 计算沙箱、MCP 服务或插件 Sidecar。
                </p>
              </div>
              <button
                type="button"
                onClick={() => void refresh()}
                className="rounded-xl border border-[var(--card-border)] bg-[var(--background)]/75 px-3 py-1.5 text-xs font-medium text-[var(--foreground)]"
              >
                刷新工具状态
              </button>
            </div>
            <div className="mt-4 grid gap-3 md:grid-cols-2 lg:grid-cols-3">
              {harnessTools.map((tool) => (
                <div key={tool.name} className={`flex flex-col justify-between gap-3 p-4 ${OBSIDIAN_SUBCARD}`}>
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="font-mono text-xs font-semibold text-[var(--foreground)]">{tool.name}</span>
                      <div className="flex items-center gap-1">
                        {tool.requiresNetwork && (
                          <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-sky-400">NET</span>
                        )}
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                            tool.access === 'write' ? 'bg-amber-500/15 text-amber-500' : 'bg-emerald-500/15 text-emerald-500'
                          }`}
                        >
                          {tool.access === 'write' ? 'WRITE · 需确认' : 'READ'}
                        </span>
                      </div>
                    </div>
                    <p className="mt-1.5 text-xs leading-5 text-[var(--muted-foreground)]">{tool.description}</p>
                  </div>
                  <div className="flex items-center justify-between border-t border-[var(--card-border)] pt-2.5 text-[11px] text-[var(--muted-foreground)]">
                    <span className="truncate font-mono">{tool.owner || 'builtin'}</span>
                    {tool.access !== 'write' && (
                      <button
                        type="button"
                        onClick={() => {
                          setTestingToolName(tool.name);
                          setTestingToolArgs(
                            tool.name === 'run_python_calc'
                              ? '{"code":"import math\\nprint(round(math.pi * 5**2, 4))"}'
                              : '{}',
                          );
                          setTestingToolResult('');
                        }}
                        className="font-semibold text-sky-400 hover:underline"
                      >
                        测试调用
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
            {testingToolName && (
              <div className="mt-4 space-y-2.5 rounded-xl border border-sky-400/40 bg-[var(--background)]/85 p-4">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs font-semibold text-[var(--foreground)]">调试工具：{testingToolName}</span>
                  <button
                    type="button"
                    onClick={() => setTestingToolName(null)}
                    className="text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                  >
                    关闭
                  </button>
                </div>
                <textarea
                  value={testingToolArgs}
                  onChange={(e) => setTestingToolArgs(e.target.value)}
                  rows={3}
                  spellCheck={false}
                  className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--card)] p-2.5 font-mono text-xs text-[var(--foreground)] outline-none"
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleTestHarnessTool(testingToolName)}
                  className="rounded-lg bg-[#60a5fa] px-3.5 py-1.5 text-xs font-semibold text-[#060913] disabled:opacity-50"
                >
                  运行只读测试
                </button>
                {testingToolResult && (
                  <pre className="max-h-56 overflow-auto rounded-lg border border-[var(--card-border)] bg-[var(--card-elevated)] p-3 font-mono text-[11px] text-zinc-200">
                    {testingToolResult}
                  </pre>
                )}
              </div>
            )}
          </div>

          <DesktopMcpHub variant="inline" onChanged={() => void refresh()} />
        </section>
      )}

      {/* TAB 5: Prompt Skills */}
      {tab === 'skills' && (
        <section className="grid gap-5 lg:grid-cols-3">
          <div className="space-y-3 lg:col-span-2">
            {skills.map((sk) => (
              <article key={sk.id} className={`space-y-2.5 p-5 ${OBSIDIAN_CARD}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-emerald-400">{sk.command}</span>
                    <h3 className="text-sm font-semibold text-[var(--foreground)]">{sk.name}</h3>
                    <span className="rounded bg-[var(--background)]/75 px-2 py-0.5 text-[10px] text-[var(--muted-foreground)]">
                      {sk.category}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        void callSkillsApi({ action: 'toggle', id: sk.id, enabled: !sk.enabled }).then(() => refresh());
                      }}
                      className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold ${
                        sk.enabled ? 'bg-emerald-500/15 text-emerald-400' : 'bg-[var(--background)]/75 text-[var(--muted-foreground)]'
                      }`}
                    >
                      {sk.enabled ? '已启用' : '已停用'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSkillFormId(sk.id);
                        setSkillFormName(sk.name);
                        setSkillFormCmd(sk.command);
                        setSkillFormDesc(sk.description);
                        setSkillFormCategory(sk.category);
                        setSkillFormBody(sk.body);
                      }}
                      className="rounded-lg border border-[var(--card-border)] px-2.5 py-1 text-[11px] text-[var(--foreground)]"
                    >
                      编辑
                    </button>
                    <button
                      type="button"
                      onClick={() => void callSkillsApi({ action: 'delete', id: sk.id }).then(() => refresh())}
                      className="rounded-lg px-2 py-1 text-[11px] text-[var(--muted-foreground)] hover:text-rose-400"
                    >
                      删除
                    </button>
                  </div>
                </div>
                {sk.description && <p className="text-xs text-[var(--muted-foreground)]">{sk.description}</p>}
                <pre className="max-h-32 overflow-auto whitespace-pre-wrap rounded-xl border border-[var(--card-border)] bg-[var(--background)]/75 p-3 text-xs leading-5 text-[var(--foreground)]/90">
                  {sk.body}
                </pre>
              </article>
            ))}
          </div>

          <div className={`h-fit space-y-3 p-5 ${OBSIDIAN_CARD}`}>
            <h3 className="text-sm font-semibold text-[var(--foreground)]">
              {skillFormId ? `编辑技能 (${skillFormId})` : '新建 Markdown Prompt 技能'}
            </h3>
            <p className="text-xs text-[var(--muted-foreground)]">
              保存到本地 Markdown 文件，在 `/ai` 输入 `/` 即可随时唤醒并切换当前学习助手风格。
            </p>
            <input
              placeholder="技能名称（如 物理 9702 考官）"
              value={skillFormName}
              onChange={(e) => setSkillFormName(e.target.value)}
              className="w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)]/75 px-3 py-2 text-xs text-[var(--foreground)] outline-none"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                placeholder="斜杠指令（如 /phy）"
                value={skillFormCmd}
                onChange={(e) => setSkillFormCmd(e.target.value)}
                className="rounded-xl border border-[var(--card-border)] bg-[var(--background)]/75 px-3 py-2 font-mono text-xs text-[var(--foreground)] outline-none"
              />
              <input
                placeholder="分类（study/coding）"
                value={skillFormCategory}
                onChange={(e) => setSkillFormCategory(e.target.value)}
                className="rounded-xl border border-[var(--card-border)] bg-[var(--background)]/75 px-3 py-2 text-xs text-[var(--foreground)] outline-none"
              />
            </div>
            <input
              placeholder="简短描述（可选）"
              value={skillFormDesc}
              onChange={(e) => setSkillFormDesc(e.target.value)}
              className="w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)]/75 px-3 py-2 text-xs text-[var(--foreground)] outline-none"
            />
            <textarea
              placeholder="输入 System Prompt / 学科指南正文…"
              value={skillFormBody}
              onChange={(e) => setSkillFormBody(e.target.value)}
              rows={8}
              className="w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)]/75 p-3 text-xs leading-5 text-[var(--foreground)] outline-none"
            />
            <div className="flex justify-end gap-2">
              {skillFormId && (
                <button
                  type="button"
                  onClick={() => {
                    setSkillFormId('');
                    setSkillFormName('');
                    setSkillFormCmd('');
                    setSkillFormDesc('');
                    setSkillFormBody('');
                  }}
                  className="rounded-xl border border-[var(--card-border)] px-3 py-2 text-xs text-[var(--muted-foreground)]"
                >
                  重置
                </button>
              )}
              <button
                type="button"
                disabled={busy || !skillFormName.trim() || !skillFormBody.trim()}
                onClick={() => void handleSaveSkill()}
                className="rounded-xl bg-[var(--foreground)] px-4 py-2 text-xs font-semibold text-[var(--background)] disabled:opacity-40"
              >
                保存技能
              </button>
            </div>
          </div>
        </section>
      )}

      {/* TAB: GitHub Plugin Store & Direct Download/Update System */}
      {tab === 'github' && (
        <section className="space-y-5">
          <div className={`p-6 space-y-4 ${OBSIDIAN_CARD}`}>
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
                  <span className="material-icons-round text-xs">cloud_download</span>
                  <span>{locale === 'en' ? 'Direct GitHub Download & SHA-256 Verified Updates' : 'GitHub 直连下载 · SHA-256 校验 · 自动支持版本回退'}</span>
                </div>
                <h2 className="mt-2.5 text-lg font-semibold tracking-tight text-[var(--foreground)]">
                  {locale === 'en' ? 'GitHub Official Plugin Store & Updater' : 'GitHub 官方插件下载与更新中心'}
                </h2>
                <p className="mt-1 text-xs text-[var(--muted-foreground)]">
                  {locale === 'en'
                    ? 'Fetch plugins directly from GitHub plugins/registry.json & Releases, compare versions, and install or update with one click.'
                    : '直接从 GitHub 仓库 plugins/ 目录与 Releases 拉取插件清单，对比本地已装版本，支持单插件下载/更新与一键全部更新。'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={ghLoading || busy}
                  onClick={async () => {
                    setGhLoading(true);
                    setGhError('');
                    try {
                      const res = await callApi({
                        action: 'github-plugin-registry',
                        repo: ghRepo.trim() || 'YunfanShi/JackYun',
                        branch: ghBranch.trim() || 'main',
                      });
                      if (!res?.ok) {
                        setGhError(res?.error || '拉取 GitHub 插件清单失败');
                        setGhPlugins([]);
                      } else {
                        setGhPlugins(Array.isArray(res.plugins) ? res.plugins : []);
                        setGhUpdateCount(Number(res.updateCount || 0));
                        setGhSource(String(res.source || 'github'));
                        setGhUpdatedAt(String(res.updatedAt || ''));
                        setNotice(
                          locale === 'en'
                            ? `Loaded ${res.pluginCount} plugins from GitHub (${res.updateCount} updates available)`
                            : `已从 GitHub 拉取 ${res.pluginCount} 个插件（发现 ${res.updateCount} 个可更新）`,
                        );
                      }
                    } catch (err) {
                      setGhError(err instanceof Error ? err.message : '检查更新失败');
                    } finally {
                      setGhLoading(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#60a5fa] px-4 py-2 text-xs font-semibold text-[#060913] hover:brightness-110 disabled:opacity-50"
                >
                  <span className="material-icons-round text-sm">sync</span>
                  <span>{ghLoading ? (locale === 'en' ? 'Checking...' : '正在检查...') : (locale === 'en' ? 'Check GitHub Updates' : '检查 GitHub 插件更新')}</span>
                </button>
                {ghUpdateCount > 0 && (
                  <button
                    type="button"
                    disabled={ghLoading || busy}
                    onClick={async () => {
                      setBusy(true);
                      setNotice('');
                      try {
                        const res = await callApi({
                          action: 'update-all-github-plugins',
                          repo: ghRepo.trim() || 'YunfanShi/JackYun',
                          branch: ghBranch.trim() || 'main',
                        });
                        await refresh();
                        notifyChanged();
                        const reg = await callApi({
                          action: 'github-plugin-registry',
                          repo: ghRepo.trim() || 'YunfanShi/JackYun',
                          branch: ghBranch.trim() || 'main',
                        });
                        if (reg?.ok) {
                          setGhPlugins(Array.isArray(reg.plugins) ? reg.plugins : []);
                          setGhUpdateCount(Number(reg.updateCount || 0));
                        }
                        const count = Array.isArray(res?.updated) ? res.updated.length : 0;
                        setNotice(locale === 'en' ? `Updated ${count} plugins from GitHub` : `已从 GitHub 一键更新 ${count} 个插件`);
                      } catch (err) {
                        setNotice(err instanceof Error ? err.message : '批量更新失败');
                      } finally {
                        setBusy(false);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-400 px-4 py-2 text-xs font-semibold text-[#060913] hover:brightness-110 disabled:opacity-50"
                  >
                    <span className="material-icons-round text-sm">system_update_alt</span>
                    <span>{locale === 'en' ? `Update All (${ghUpdateCount})` : `一键全部更新 (${ghUpdateCount})`}</span>
                  </button>
                )}
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <label className="block text-xs sm:col-span-2">
                <span className="font-medium text-[var(--muted-foreground)]">GitHub 仓库（owner/repo）</span>
                <input
                  type="text"
                  value={ghRepo}
                  onChange={(e) => setGhRepo(e.target.value)}
                  placeholder="YunfanShi/JackYun"
                  className="mt-1 w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)]/75 px-3 py-2 font-mono text-xs text-[var(--foreground)] outline-none focus:border-sky-400/45"
                />
              </label>
              <label className="block text-xs">
                <span className="font-medium text-[var(--muted-foreground)]">分支（Branch）</span>
                <input
                  type="text"
                  value={ghBranch}
                  onChange={(e) => setGhBranch(e.target.value)}
                  placeholder="main"
                  className="mt-1 w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)]/75 px-3 py-2 font-mono text-xs text-[var(--foreground)] outline-none focus:border-sky-400/45"
                />
              </label>
            </div>

            {(ghSource || ghUpdatedAt) && (
              <div className="flex flex-wrap items-center gap-3 text-[11px] text-[var(--muted-foreground)]">
                <span>数据源：<code className="text-sky-300">{ghSource}</code></span>
                {ghUpdatedAt && <span>注册表更新日期：{ghUpdatedAt}</span>}
              </div>
            )}

            {ghError && (
              <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-300">
                {ghError}
              </div>
            )}
          </div>

          {ghPlugins.length === 0 ? (
            <div className={`p-10 text-center border-dashed ${OBSIDIAN_CARD}`}>
              <p className="text-sm font-semibold text-[var(--foreground)]">
                {locale === 'en' ? 'Click "Check GitHub Updates" to load official plugins' : '点击上方「检查 GitHub 插件更新」从 GitHub 拉取官方插件列表'}
              </p>
              <p className="mt-1.5 text-xs text-[var(--muted-foreground)]">
                {locale === 'en'
                  ? 'Supports direct download from YunfanShi/JackYun/plugins/ with per-file SHA-256 verification.'
                  : '支持从 YunfanShi/JackYun 的 plugins/ 独立目录与 Releases 自动下载、校验并热安装。'}
              </p>
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {ghPlugins.map((item) => {
                const isInstalling = ghInstallingId === item.id;
                return (
                  <article key={item.id} className={`flex flex-col justify-between gap-4 p-6 ${OBSIDIAN_CARD}`}>
                    <div className="flex items-start gap-3.5">
                      <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-white/12 bg-gradient-to-br from-sky-500/20 via-indigo-500/15 to-purple-500/20 text-sky-300">
                        <span className="material-icons-round text-xl">
                          {pluginIconName(item.id, item.ui?.icon, item.ui?.surface, item.nativeApp)}
                        </span>
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <h3 className="truncate text-sm font-semibold text-[var(--foreground)]">{item.name}</h3>
                          <span className="rounded-md border border-[var(--card-border)] bg-[var(--background)]/75 px-1.5 py-0.5 font-mono text-[10px] text-sky-300">
                            v{item.version}
                          </span>
                          {item.hasUpdate && (
                            <span className="rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                              v{item.installedVersion} → v{item.version}
                            </span>
                          )}
                          {item.status === 'up_to_date' && (
                            <span className="rounded-md bg-white/[0.08] px-1.5 py-0.5 text-[10px] text-[var(--muted-foreground)]">
                              已是最新
                            </span>
                          )}
                        </div>
                        <p className="mt-1.5 text-xs leading-5 text-[var(--muted-foreground)]">{item.description}</p>
                        <div className="mt-2 flex flex-wrap gap-1">
                          {(item.platforms || []).map((pf) => (
                            <span key={pf} className="rounded bg-sky-500/10 px-1.5 py-0.5 font-mono text-[10px] text-sky-300">
                              {pf}
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--card-border)] pt-3.5">
                      <span className="font-mono text-[10px] text-[var(--muted-foreground)]">{item.id}</span>
                      <button
                        type="button"
                        disabled={isInstalling || busy}
                        onClick={async () => {
                          setGhInstallingId(item.id);
                          setNotice('');
                          try {
                            const res = await callApi({
                              action: 'install-github-plugin',
                              id: item.id,
                              repo: ghRepo.trim() || 'YunfanShi/JackYun',
                              branch: ghBranch.trim() || 'main',
                            });
                            await refresh();
                            notifyChanged();
                            const reg = await callApi({
                              action: 'github-plugin-registry',
                              repo: ghRepo.trim() || 'YunfanShi/JackYun',
                              branch: ghBranch.trim() || 'main',
                            });
                            if (reg?.ok) {
                              setGhPlugins(Array.isArray(reg.plugins) ? reg.plugins : []);
                              setGhUpdateCount(Number(reg.updateCount || 0));
                            }
                            setNotice(`已从 GitHub (${res?.source || 'github'}) 安装「${item.name}」v${res?.version || item.version}`);
                          } catch (err) {
                            setNotice(err instanceof Error ? err.message : '从 GitHub 安装失败');
                          } finally {
                            setGhInstallingId(null);
                          }
                        }}
                        className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all disabled:opacity-50 ${
                          item.hasUpdate
                            ? 'bg-emerald-400 text-[#060913] hover:brightness-110'
                            : item.installed
                              ? 'border border-[var(--card-border)] bg-[var(--background)]/80 text-[var(--foreground)] hover:border-sky-400/40'
                              : 'bg-[#60a5fa] text-[#060913] hover:brightness-110'
                        }`}
                      >
                        {isInstalling
                          ? '正在从 GitHub 下载...'
                          : item.hasUpdate
                            ? `从 GitHub 更新至 v${item.version}`
                            : item.installed
                              ? '重新下载覆盖'
                              : '从 GitHub 下载安装'}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* TAB 6: HTML / Sidecar Creator Mode */}
      {tab === 'creator' && (
        <section className={`p-6 sm:p-7 ${OBSIDIAN_CARD}`}>
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--card-border)] pb-5">
            <div>
              <h2 className="text-base font-semibold tracking-tight text-[var(--foreground)]">{t.creatorTitle}</h2>
              <p className="mt-1 text-xs text-[var(--muted-foreground)]">{t.creatorDesc}</p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {Object.entries(CREATOR_TEMPLATES).map(([key, tpl]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => applyTemplate(key)}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                    creatorTemplate === key
                      ? 'border-sky-400/50 bg-sky-500/18 text-sky-200'
                      : 'border-[var(--card-border)] bg-[var(--background)]/75 text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                  }`}
                >
                  {locale === 'en' ? tpl.labelEn : tpl.labelZh}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <label className="block text-xs">
              <span className="font-medium text-[var(--muted-foreground)]">{t.creatorId}</span>
              <input
                type="text"
                value={creatorId}
                onChange={(e) => setCreatorId(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)]/75 px-3 py-2 text-xs text-[var(--foreground)] outline-none focus:border-sky-400/45"
              />
            </label>
            <label className="block text-xs">
              <span className="font-medium text-[var(--muted-foreground)]">{t.creatorName}</span>
              <input
                type="text"
                value={creatorName}
                onChange={(e) => setCreatorName(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)]/75 px-3 py-2 text-xs text-[var(--foreground)] outline-none focus:border-sky-400/45"
              />
            </label>
            <label className="block text-xs">
              <span className="font-medium text-[var(--muted-foreground)]">{t.creatorSurface}</span>
              <select
                value={creatorSurface}
                onChange={(e) => setCreatorSurface(e.target.value === 'widget' ? 'widget' : 'workspace')}
                className="mt-1.5 w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)]/75 px-3 py-2 text-xs text-[var(--foreground)] outline-none focus:border-sky-400/45"
              >
                <option value="widget">{t.surfaceWidget}</option>
                <option value="workspace">{t.surfaceWorkspace}</option>
              </select>
            </label>
            <label className="block text-xs">
              <span className="font-medium text-[var(--muted-foreground)]">{t.creatorBackend}</span>
              <select
                value={creatorBackendRuntime}
                onChange={(e) => setCreatorBackendRuntime((e.target.value as '' | 'python3' | 'node') || '')}
                className="mt-1.5 w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)]/75 px-3 py-2 text-xs text-[var(--foreground)] outline-none focus:border-sky-400/45"
              >
                <option value="">{t.creatorBackendNone}</option>
                <option value="python3">{t.creatorBackendPy}</option>
                <option value="node">{t.creatorBackendNode}</option>
              </select>
            </label>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-3.5 text-xs">
            <span className="font-medium text-[var(--muted-foreground)]">{t.creatorPerms}</span>
            {[
              'module-storage',
              'read-cues',
              'lan-sync',
              'power-control',
              'local-llm',
              'native-backend',
              'native-app-launch',
              'google-drive',
              'filesystem-export',
              'camera-device',
              'island-live',
              'notes-vault',
              'notifications',
            ].map((perm) => (
              <label key={perm} className="inline-flex items-center gap-1.5 text-[var(--foreground)]">
                <input type="checkbox" checked={creatorPerms.includes(perm)} onChange={() => togglePerm(perm)} />
                <span>{perm}</span>
              </label>
            ))}
          </div>

          <div className={`mt-5 grid gap-4 ${creatorBackendRuntime ? 'lg:grid-cols-2' : ''}`}>
            <label className="block text-xs">
              <span className="font-medium text-[var(--muted-foreground)]">{t.creatorFrontendCode}</span>
              <textarea
                value={creatorHtml}
                onChange={(e) => setCreatorHtml(e.target.value)}
                spellCheck={false}
                className="mt-2 h-72 w-full rounded-xl border border-[var(--card-border)] bg-[var(--card-elevated)] p-4 font-mono text-xs leading-5 text-zinc-200 outline-none focus:border-sky-400/45"
              />
            </label>

            {creatorBackendRuntime && (
              <div className="space-y-4">
                <label className="block text-xs">
                  <span className="font-medium text-[var(--muted-foreground)]">
                    {t.creatorBackendCode} ({creatorBackendRuntime === 'python3' ? 'backend/server.py' : 'backend/server.js'})
                  </span>
                  <textarea
                    value={creatorBackendCode}
                    onChange={(e) => setCreatorBackendCode(e.target.value)}
                    spellCheck={false}
                    className="mt-2 h-52 w-full rounded-xl border border-[var(--card-border)] bg-[var(--card-elevated)] p-4 font-mono text-xs leading-5 text-zinc-200 outline-none focus:border-sky-400/45"
                  />
                </label>
                <label className="block text-xs">
                  <span className="font-medium text-[var(--muted-foreground)]">
                    向 AI Agent 暴露的 Tool 清单（JSON 数组，可选）
                  </span>
                  <textarea
                    value={creatorAgentToolsJson}
                    onChange={(e) => setCreatorAgentToolsJson(e.target.value)}
                    placeholder='[{"name":"my_tool","description":"...","endpoint":"/tool","parameters":{"type":"object","properties":{}}}]'
                    spellCheck={false}
                    className="mt-1.5 h-32 w-full rounded-xl border border-[var(--card-border)] bg-[var(--card-elevated)] p-3 font-mono text-xs leading-5 text-zinc-200 outline-none focus:border-sky-400/45"
                  />
                </label>
              </div>
            )}
          </div>

          <div className="mt-5 flex justify-end">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleCreatePlugin()}
              className="rounded-xl bg-[var(--foreground)] px-5 py-2.5 text-xs font-semibold text-[var(--background)] hover:opacity-90 disabled:opacity-50"
            >
              {busy ? t.creatorSubmitting : t.creatorSubmit}
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
