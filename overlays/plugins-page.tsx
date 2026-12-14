'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import DesktopPluginSdkFrame, { type DesktopPluginRecord } from '@/components/layout/desktop-plugin-sdk-frame';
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
  sourcePath: string;
  installed: boolean;
  installedVersion: string | null;
  enabled: boolean;
}

interface McpServerItem {
  id: string;
  name: string;
  transport: 'stdio' | 'http';
  command?: string;
  args?: string[];
  url?: string;
  enabled: boolean;
  requiresNetwork?: boolean;
  requiresApproval?: boolean;
  description?: string;
  status?: 'connected' | 'connecting' | 'error' | 'disconnected';
  error?: string;
  tools?: Array<{ name: string; description: string; inputSchema?: Record<string, unknown> }>;
  stderrLogs?: string[];
}

interface McpPresetItem {
  id: string;
  name: string;
  transport: 'stdio' | 'http';
  command?: string;
  args?: string[];
  url?: string;
  requiresNetwork?: boolean;
  requiresApproval?: boolean;
  description: string;
  note?: string;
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

type ViewTab = 'harness' | 'skills' | 'extensions' | 'creator';
type CategoryFilter = 'all' | 'study' | 'ai' | 'backend' | 'lan' | 'widget';

function pluginIconName(id: string, uiIcon?: string, surface?: string) {
  if (uiIcon && /^[a-z0-9_]+$/.test(uiIcon)) return uiIcon;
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
  item: { permissions?: string[]; backend?: PluginBackendMeta | null; ui?: { surface?: string } | null },
  lang: 'zh' | 'en',
) {
  const tags: string[] = [];
  if (item.backend?.runtime) {
    const labelMap: Record<string, [string, string]> = {
      python3: ['Python 3 后端', 'Python 3 Backend'],
      node: ['Node.js 后端', 'Node.js Backend'],
      binary: ['原生二进制后端', 'Native Binary'],
      java: ['Java 后端', 'Java Backend'],
      dotnet: ['.NET 后端', '.NET Backend'],
    };
    const pair = labelMap[item.backend.runtime];
    tags.push(pair ? (lang === 'en' ? pair[1] : pair[0]) : item.backend.runtime);
  }
  if (item.ui?.surface === 'widget') tags.push(lang === 'en' ? 'Floating Widget' : '悬浮胶囊');
  const perms = item.permissions || [];
  if (perms.includes('local-llm')) tags.push(lang === 'en' ? 'Zero-CORS Local AI' : '免跨域本地模型');
  if (perms.includes('power-control')) tags.push(lang === 'en' ? 'macOS Keep Awake' : '原生防休眠');
  if (perms.includes('lan-sync')) tags.push(lang === 'en' ? 'Direct LAN Drop' : '局域网直连');
  if (perms.includes('read-cues')) tags.push(lang === 'en' ? 'SQLite Review Bank' : '本地错题库');
  if (perms.includes('island-live')) tags.push(lang === 'en' ? 'Dynamic Island' : '灵动岛联动');
  if (perms.includes('notes-vault')) tags.push(lang === 'en' ? 'Notes Vault' : '本地笔记库');
  if (perms.includes('notifications')) tags.push(lang === 'en' ? 'macOS Notify' : '原生通知');
  if (tags.length === 0) tags.push(lang === 'en' ? 'Isolated Sandbox' : '独立沙箱');
  return tags;
}

function matchesCategory(
  item: { id: string; permissions?: string[]; backend?: PluginBackendMeta | null; ui?: { surface?: string; category?: string } | null },
  cat: CategoryFilter,
) {
  if (cat === 'all') return true;
  if (cat === 'widget') return item.ui?.surface === 'widget';
  if (cat === 'backend') return Boolean(item.backend) || (item.permissions || []).includes('native-backend');
  if (cat === 'ai') return item.ui?.category === 'ai' || (item.permissions || []).includes('local-llm');
  if (cat === 'lan') return item.ui?.category === 'lan' || (item.permissions || []).includes('lan-sync');
  if (cat === 'study') return item.ui?.category === 'study' || item.ui?.category === 'focus' || item.ui?.category === 'system';
  return true;
}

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
    body { margin: 0; padding: 14px; font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", system-ui, sans-serif; color: #f4f4f5; background: transparent; }
    .box { border-radius: 16px; padding: 16px; background: #111113; border: 1px solid rgba(255,255,255,0.08); }
    .label { font-size: 11px; color: #8b8b94; letter-spacing: 0.06em; text-transform: uppercase; }
    .count { font-size: 36px; font-weight: 600; font-variant-numeric: tabular-nums; text-align: center; margin: 12px 0; letter-spacing: -0.03em; }
    .row { display: flex; gap: 8px; }
    button { flex: 1; border: 1px solid rgba(255,255,255,0.1); border-radius: 10px; padding: 8px; font-size: 12px; font-weight: 600; cursor: pointer; background: #1c1c21; color: #f4f4f5; }
    button.primary { background: #f4f4f5; color: #09090b; border-color: #f4f4f5; }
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
    body { margin: 0; padding: 28px; font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", system-ui, sans-serif; color: #f4f4f5; background: #09090b; }
    button { border: 0; border-radius: 10px; padding: 10px 18px; background: #f4f4f5; color: #09090b; font-size: 13px; font-weight: 600; cursor: pointer; }
    pre { margin-top: 14px; padding: 16px; border-radius: 14px; background: #111113; border: 1px solid rgba(255,255,255,0.08); font-size: 12px; color: #d4d4d8; }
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
    body { margin: 0; padding: 28px; font-family: -apple-system, BlinkMacSystemFont, system-ui, sans-serif; color: #f4f4f5; background: #09090b; }
    button { border: 0; border-radius: 10px; padding: 10px 16px; background: #10b981; color: #09090b; font-weight: 600; cursor: pointer; }
    pre { margin-top: 14px; padding: 14px; border-radius: 12px; background: #111113; border: 1px solid rgba(255,255,255,0.1); font-size: 12px; }
  </style>
</head>
<body>
  <h2 style="margin:0 0 8px;">Python Agent 工具插件</h2>
  <p style="font-size:13px;color:#a1a1aa;">启用后，AI 对话「Agent 模式」将自动挂载此后端提供的 <code>solve_quadratic</code> 工具。</p>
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
    body { margin: 0; padding: 28px; font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", system-ui, sans-serif; color: #f4f4f5; background: #09090b; }
    .wrap { max-width: 820px; margin: 0 auto; }
    textarea { width: 100%; height: 280px; border-radius: 14px; border: 1px solid rgba(255,255,255,0.08); background: #111113; color: #f4f4f5; padding: 16px; font-size: 14px; outline: none; }
    button { margin-top: 14px; border: 0; border-radius: 10px; padding: 10px 18px; background: #f4f4f5; color: #09090b; font-size: 13px; font-weight: 600; cursor: pointer; }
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
    if (v === 'skills') return 'skills';
    if (v === 'creator') return 'creator';
    if (v === 'installed' || v === 'discover' || v === 'extensions') return 'extensions';
    return 'harness';
  };

  const [tab, setTab] = useState<ViewTab>(() => resolveTabParam(rawTabParam));
  const [extSection, setExtSection] = useState<'installed' | 'discover'>(
    rawTabParam === 'discover' ? 'discover' : 'installed',
  );
  const [plugins, setPlugins] = useState<ExtendedPluginRecord[]>([]);
  const [catalog, setCatalog] = useState<CatalogEntry[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [category, setCategory] = useState<CategoryFilter>('all');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [localPath, setLocalPath] = useState('');

  // Harness Tools, MCP Hub & Skills State
  const [harnessTools, setHarnessTools] = useState<HarnessToolItem[]>([]);
  const [harnessPluginsCount, setHarnessPluginsCount] = useState(0);
  const [mcpServers, setMcpServers] = useState<McpServerItem[]>([]);
  const [mcpPresets, setMcpPresets] = useState<McpPresetItem[]>([]);
  const [testingToolName, setTestingToolName] = useState<string | null>(null);
  const [testingToolArgs, setTestingToolArgs] = useState('{}');
  const [testingToolResult, setTestingToolResult] = useState('');
  const [mcpFormOpen, setMcpFormOpen] = useState(false);
  const [mcpImportOpen, setMcpImportOpen] = useState(false);
  const [mcpImportJson, setMcpImportJson] = useState('{\n  "mcpServers": {\n    "sequential-thinking": {\n      "command": "npx",\n      "args": ["-y", "@modelcontextprotocol/server-sequential-thinking"]\n    }\n  }\n}');
  const [mcpId, setMcpId] = useState('');
  const [mcpName, setMcpName] = useState('');
  const [mcpTransport, setMcpTransport] = useState<'stdio' | 'http'>('stdio');
  const [mcpCommand, setMcpCommand] = useState('npx');
  const [mcpArgsText, setMcpArgsText] = useState('-y @modelcontextprotocol/server-sequential-thinking');
  const [mcpUrl, setMcpUrl] = useState('http://127.0.0.1:8080/mcp');
  const [mcpRequiresNetwork, setMcpRequiresNetwork] = useState(false);
  const [mcpRequiresApproval, setMcpRequiresApproval] = useState(false);

  const [skills, setSkills] = useState<PromptSkillItem[]>([]);
  const [skillFormId, setSkillFormId] = useState('');
  const [skillFormName, setSkillFormName] = useState('');
  const [skillFormCmd, setSkillFormCmd] = useState('');
  const [skillFormDesc, setSkillFormDesc] = useState('');
  const [skillFormCategory, setSkillFormCategory] = useState('study');
  const [skillFormBody, setSkillFormBody] = useState('');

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

  const callMcpApi = useCallback(async (payload: Record<string, unknown>) => {
    const response = await fetch('/__desktop/v1/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'MCP 操作失败');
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

  const refresh = useCallback(async () => {
    if (process.env.NEXT_PUBLIC_JACKYUN_DESKTOP !== '1') return;
    try {
      const [listRes, catalogRes, harnessRes, mcpRes, skillsRes] = await Promise.all([
        callApi({ action: 'list' }),
        callApi({ action: 'catalog' }),
        fetch('/__desktop/v1/harness', { cache: 'no-store' }).then((r) => r.json()).catch(() => ({})),
        fetch('/__desktop/v1/mcp', { cache: 'no-store' }).then((r) => r.json()).catch(() => ({})),
        fetch('/__desktop/v1/skills', { cache: 'no-store' }).then((r) => r.json()).catch(() => ({})),
      ]);
      setPlugins((listRes?.packages || []).filter((p: ExtendedPluginRecord) => p.kind === 'module'));
      setCatalog(catalogRes?.catalog || []);
      if (harnessRes?.result) {
        setHarnessTools(Array.isArray(harnessRes.result.tools) ? harnessRes.result.tools : []);
        setHarnessPluginsCount(Array.isArray(harnessRes.result.plugins) ? harnessRes.result.plugins.length : 0);
      }
      if (mcpRes?.result) {
        setMcpServers(Array.isArray(mcpRes.result.servers) ? mcpRes.result.servers : []);
        setMcpPresets(Array.isArray(mcpRes.result.presets) ? mcpRes.result.presets : []);
      }
      if (skillsRes?.result && Array.isArray(skillsRes.result.skills)) {
        setSkills(skillsRes.result.skills as PromptSkillItem[]);
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Failed to load plugins');
    }
  }, [callApi]);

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

  const notifyChanged = () => {
    window.dispatchEvent(new Event(PLUGINS_CHANGED_EVENT));
  };

  const filteredInstalled = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return plugins.filter((p) => {
      if (!matchesCategory(p, category)) return false;
      if (!q) return true;
      return `${p.name} ${p.description} ${p.id}`.toLowerCase().includes(q);
    });
  }, [plugins, searchQuery, category]);

  const filteredCatalog = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return catalog.filter((item) => {
      if (!matchesCategory(item, category)) return false;
      if (!q) return true;
      return `${item.name} ${item.description} ${item.id}`.toLowerCase().includes(q);
    });
  }, [catalog, searchQuery, category]);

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

  const handleMcpAction = async (payload: Record<string, unknown>, okMsg?: string) => {
    setBusy(true);
    setNotice('');
    try {
      await callMcpApi(payload);
      await refresh();
      if (okMsg) setNotice(okMsg);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'MCP 操作失败');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveMcpServer = async () => {
    await handleMcpAction(
      {
        action: 'upsert',
        server: {
          id: mcpId.trim() || mcpName.trim(),
          name: mcpName.trim() || mcpId.trim(),
          transport: mcpTransport,
          command: mcpCommand.trim(),
          args: mcpArgsText.split(/\s+/).filter(Boolean),
          url: mcpUrl.trim(),
          enabled: true,
          requiresNetwork: mcpRequiresNetwork,
          requiresApproval: mcpRequiresApproval,
        },
      },
      '已保存 MCP 服务配置，点击「连接」即可动态挂载到 Agent Harness。',
    );
    setMcpFormOpen(false);
    setMcpId('');
    setMcpName('');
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
        setTab('extensions');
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
      <div className="mx-auto max-w-3xl rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-8 text-center">
        <h1 className="text-xl font-semibold tracking-tight">{t.tabInstalled}</h1>
      </div>
    );
  }

  const activePlugin = openId ? plugins.find((p) => p.id === openId && p.enabled) : null;

  if (activePlugin) {
    return (
      <div className="mx-auto flex h-full max-w-7xl flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--card-border)] bg-[var(--card)] px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-3.5">
            <button
              type="button"
              onClick={() => router.push('/plugins')}
              className="shrink-0 rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] hover:border-[var(--foreground)]/25"
            >
              {t.btnBack}
            </button>
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-[var(--card-border)] bg-[var(--background)] text-[var(--foreground)]">
              <span className="material-icons-round text-lg">
                {pluginIconName(activePlugin.id, activePlugin.ui?.icon, activePlugin.ui?.surface)}
              </span>
            </span>
            <div className="min-w-0">
              <h1 className="truncate text-sm font-semibold tracking-tight text-[var(--foreground)]">{activePlugin.name}</h1>
              <p className="truncate text-[11px] text-[var(--muted-foreground)]">
                v{activePlugin.version} · {runtimeTags(activePlugin, locale).join(' · ')}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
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
        <div className="flex-1 overflow-hidden rounded-2xl border border-[var(--card-border)] bg-[var(--card)]" style={{ minHeight: 660 }}>
          <DesktopPluginSdkFrame plugin={activePlugin} className="w-full border-0" style={{ height: 'calc(100vh - 11rem)', minHeight: 660 }} />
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

  return (
    <div className="mx-auto max-w-7xl space-y-6 pb-12">
      <section className="rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-6 sm:p-8">
        <div className="flex flex-wrap items-end justify-between gap-6">
          <div className="max-w-2xl">
            <div className="inline-flex items-center gap-2 rounded-full border border-[var(--card-border)] bg-[var(--background)] px-3 py-1 text-[11px] font-medium tracking-wide text-[var(--muted-foreground)]">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              <span>{t.pluginsBadge}</span>
            </div>
            <h1 className="mt-4 text-3xl font-semibold tracking-[-0.03em] text-[var(--foreground)] sm:text-4xl">
              {t.pluginsHeroTitle}
            </h1>
            <p className="mt-2.5 text-sm leading-6 text-[var(--muted-foreground)]">
              {t.pluginsHeroDesc}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <Link
              href="/ai"
              className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-2.5 text-xs font-semibold text-emerald-500 transition-colors hover:bg-emerald-500/15"
            >
              {locale === 'en' ? 'Open AI Workbench ↗' : '前往 AI 工作台 ↗'}
            </Link>
            <button
              type="button"
              onClick={() => setTab('creator')}
              className="rounded-xl bg-[var(--foreground)] px-4 py-2.5 text-xs font-semibold text-[var(--background)] transition-opacity hover:opacity-90"
            >
              {t.pluginsCreatorBtn}
            </button>
          </div>
        </div>

        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--card-border)] pt-5">
          <div className="flex flex-wrap items-center gap-1">
            {[
              { id: 'harness' as const, label: locale === 'en' ? `MCP & Agent Tools (${harnessTools.length})` : `MCP 与 Agent 工具 (${harnessTools.length})` },
              { id: 'skills' as const, label: locale === 'en' ? `Prompt Skills (${skills.length})` : `Prompt 技能库 (${skills.length})` },
              { id: 'extensions' as const, label: locale === 'en' ? `Extensions & Store (${plugins.length}/${catalog.length})` : `已安装扩展与商店 (${plugins.length})` },
              { id: 'creator' as const, label: t.tabCreator },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors ${
                  tab === item.id
                    ? 'bg-[var(--foreground)] text-[var(--background)]'
                    : 'text-[var(--muted-foreground)] hover:bg-[var(--background)] hover:text-[var(--foreground)]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {tab === 'extensions' && (
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t.searchPlaceholder}
              className="w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3.5 py-1.5 text-xs text-[var(--foreground)] outline-none focus:border-[var(--foreground)]/30 sm:w-64"
            />
          )}
        </div>

        {tab === 'extensions' && (
          <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {categoryPills.map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setCategory(pill.id)}
                  className={`rounded-full border px-3 py-1 text-[11px] font-medium transition-colors ${
                    category === pill.id
                      ? 'border-[var(--foreground)] bg-[var(--foreground)] text-[var(--background)]'
                      : 'border-[var(--card-border)] bg-[var(--background)] text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>
            <div className="inline-flex rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setExtSection('installed')}
                className={`rounded-lg px-3 py-1 font-medium ${extSection === 'installed' ? 'bg-[var(--foreground)] text-[var(--background)]' : 'text-[var(--muted-foreground)]'}`}
              >
                {t.tabInstalled} ({plugins.length})
              </button>
              <button
                type="button"
                onClick={() => setExtSection('discover')}
                className={`rounded-lg px-3 py-1 font-medium ${extSection === 'discover' ? 'bg-[var(--foreground)] text-[var(--background)]' : 'text-[var(--muted-foreground)]'}`}
              >
                {t.tabDiscover} ({catalog.length})
              </button>
            </div>
          </div>
        )}

        {notice && (
          <div className="mt-4 rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-4 py-2.5 text-xs text-[var(--foreground)]">
            {notice}
          </div>
        )}
      </section>

      {tab === 'harness' && (
        <section className="space-y-6">
          <div className="rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-6">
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
                className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)]"
              >
                刷新工具状态
              </button>
            </div>
            <div className="mt-4 grid gap-3 md:grid-cols-2 lg:grid-cols-3">
              {harnessTools.map((tool) => (
                <div key={tool.name} className="flex flex-col justify-between gap-3 rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-4">
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="font-mono text-xs font-semibold text-[var(--foreground)]">{tool.name}</span>
                      <div className="flex items-center gap-1">
                        {tool.requiresNetwork && (
                          <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-sky-400">NET</span>
                        )}
                        <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${tool.access === 'write' ? 'bg-amber-500/15 text-amber-500' : 'bg-emerald-500/15 text-emerald-500'}`}>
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
                          setTestingToolArgs(tool.name === 'run_python_calc' ? '{"code":"import math\\nprint(round(math.pi * 5**2, 4))"}' : '{}');
                          setTestingToolResult('');
                        }}
                        className="font-semibold text-[#4285F4] hover:underline"
                      >
                        测试调用
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
            {testingToolName && (
              <div className="mt-4 rounded-xl border border-[#4285F4]/40 bg-[var(--background)] p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs font-semibold text-[var(--foreground)]">调试工具：{testingToolName}</span>
                  <button type="button" onClick={() => setTestingToolName(null)} className="text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)]">关闭</button>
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
                  className="rounded-lg bg-[#4285F4] px-3.5 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                >
                  运行只读测试
                </button>
                {testingToolResult && (
                  <pre className="max-h-56 overflow-auto rounded-lg border border-[var(--card-border)] bg-[#0d1117] p-3 font-mono text-[11px] text-zinc-200">
                    {testingToolResult}
                  </pre>
                )}
              </div>
            )}
          </div>

          <DesktopMcpHub variant="inline" onChanged={() => void refresh()} />
        </section>
      )}

      {tab === 'skills' && (
        <section className="grid gap-5 lg:grid-cols-3">
          <div className="space-y-3 lg:col-span-2">
            {skills.map((sk) => (
              <article key={sk.id} className="rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-emerald-500">{sk.command}</span>
                    <h3 className="text-sm font-semibold text-[var(--foreground)]">{sk.name}</h3>
                    <span className="rounded bg-[var(--background)] px-2 py-0.5 text-[10px] text-[var(--muted-foreground)]">{sk.category}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        void callSkillsApi({ action: 'toggle', id: sk.id, enabled: !sk.enabled }).then(() => refresh());
                      }}
                      className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold ${sk.enabled ? 'bg-emerald-500/15 text-emerald-500' : 'bg-[var(--background)] text-[var(--muted-foreground)]'}`}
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
                      className="rounded-lg px-2 py-1 text-[11px] text-[var(--muted-foreground)] hover:text-rose-500"
                    >
                      删除
                    </button>
                  </div>
                </div>
                {sk.description && <p className="text-xs text-[var(--muted-foreground)]">{sk.description}</p>}
                <pre className="max-h-32 overflow-auto whitespace-pre-wrap rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-3 text-xs leading-5 text-[var(--foreground)]/90">
                  {sk.body}
                </pre>
              </article>
            ))}
          </div>

          <div className="h-fit rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-5 space-y-3">
            <h3 className="text-sm font-semibold text-[var(--foreground)]">
              {skillFormId ? `编辑技能 (${skillFormId})` : '新建 Markdown Prompt 技能'}
            </h3>
            <p className="text-xs text-[var(--muted-foreground)]">
              保存到本地 Markdown 文件，在 `/ai` 输入 `/` 即可随时唤醒并切换当前学习助手风格。
            </p>
            <input placeholder="技能名称（如 物理 9702 考官）" value={skillFormName} onChange={(e) => setSkillFormName(e.target.value)} className="w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)] outline-none" />
            <div className="grid grid-cols-2 gap-2">
              <input placeholder="斜杠指令（如 /phy）" value={skillFormCmd} onChange={(e) => setSkillFormCmd(e.target.value)} className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 font-mono text-xs text-[var(--foreground)] outline-none" />
              <input placeholder="分类（study/coding）" value={skillFormCategory} onChange={(e) => setSkillFormCategory(e.target.value)} className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)] outline-none" />
            </div>
            <input placeholder="简短描述（可选）" value={skillFormDesc} onChange={(e) => setSkillFormDesc(e.target.value)} className="w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)] outline-none" />
            <textarea
              placeholder="输入 System Prompt / 学科指南正文…"
              value={skillFormBody}
              onChange={(e) => setSkillFormBody(e.target.value)}
              rows={8}
              className="w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-3 text-xs leading-5 text-[var(--foreground)] outline-none"
            />
            <div className="flex justify-end gap-2">
              {skillFormId && (
                <button
                  type="button"
                  onClick={() => { setSkillFormId(''); setSkillFormName(''); setSkillFormCmd(''); setSkillFormDesc(''); setSkillFormBody(''); }}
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

      {tab === 'extensions' && extSection === 'installed' && (
        <section>
          {filteredInstalled.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[var(--card-border)] bg-[var(--card)] p-12 text-center">
              <p className="text-base font-semibold tracking-tight text-[var(--foreground)]">
                {plugins.length === 0 ? t.emptyInstalled : t.emptyFiltered}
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
                <button
                  type="button"
                  onClick={() => setTab('creator')}
                  className="rounded-xl border border-[var(--card-border)] px-4 py-2 text-xs font-medium text-[var(--foreground)]"
                >
                  {t.tabCreator}
                </button>
              </div>
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {filteredInstalled.map((plugin) => (
                <article
                  key={plugin.id}
                  className="flex flex-col justify-between gap-5 rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-6 transition-colors hover:border-[var(--foreground)]/20"
                >
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex min-w-0 items-start gap-3.5">
                      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-[var(--card-border)] bg-[var(--background)] text-[var(--foreground)]">
                        <span className="material-icons-round text-xl">
                          {pluginIconName(plugin.id, plugin.ui?.icon, plugin.ui?.surface)}
                        </span>
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="truncate text-sm font-semibold tracking-tight text-[var(--foreground)]">
                            {plugin.name}
                          </h2>
                          <span className="rounded-md border border-[var(--card-border)] bg-[var(--background)] px-1.5 py-0.5 text-[10px] text-[var(--muted-foreground)]">
                            v{plugin.version}
                          </span>
                        </div>
                        <p className="mt-1.5 text-xs leading-5 text-[var(--muted-foreground)]">
                          {plugin.description}
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      role="switch"
                      aria-checked={plugin.enabled}
                      disabled={busy}
                      onClick={() => void handleToggle(plugin)}
                      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                        plugin.enabled ? 'bg-[var(--foreground)]' : 'bg-[var(--muted-foreground)]/30'
                      }`}
                    >
                      <span
                        className={`inline-block h-3.5 w-3.5 transform rounded-full shadow-sm transition-transform ${
                          plugin.enabled
                            ? 'translate-x-[18px] bg-[var(--background)]'
                            : 'translate-x-1 bg-white'
                        }`}
                      />
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--card-border)] pt-4">
                    <div className="flex flex-wrap gap-1.5">
                      {runtimeTags(plugin, locale).map((tag) => (
                        <span
                          key={tag}
                          className="rounded-md border border-[var(--card-border)] bg-[var(--background)] px-2 py-0.5 text-[10px] font-medium text-[var(--muted-foreground)]"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                    <div className="flex items-center gap-2">
                      {plugin.enabled && plugin.ui?.surface !== 'widget' && (
                        <button
                          type="button"
                          onClick={() => router.push(`/plugins?open=${encodeURIComponent(plugin.id)}`)}
                          className="rounded-lg bg-[var(--foreground)] px-3.5 py-1.5 text-xs font-semibold text-[var(--background)] hover:opacity-90"
                        >
                          {t.btnOpen}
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
                        className="rounded-lg px-2.5 py-1 text-xs text-[var(--muted-foreground)] hover:text-rose-400"
                      >
                        {t.btnUninstall}
                      </button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      {tab === 'extensions' && extSection === 'discover' && (
        <section className="space-y-5">
          <div className="grid gap-4 md:grid-cols-2">
            {filteredCatalog.map((item) => {
              const hasUpdate = Boolean(item.installed && item.installedVersion && item.installedVersion !== item.version);
              return (
                <article
                  key={item.id}
                  className="flex flex-col justify-between gap-5 rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-6 transition-colors hover:border-[var(--foreground)]/20"
                >
                  <div className="flex items-start gap-3.5">
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-[var(--card-border)] bg-[var(--background)] text-[var(--foreground)]">
                      <span className="material-icons-round text-xl">
                        {pluginIconName(item.id, item.ui?.icon, item.ui?.surface)}
                      </span>
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="truncate text-sm font-semibold tracking-tight text-[var(--foreground)]">{item.name}</h2>
                        <span className="rounded-md border border-[var(--card-border)] bg-[var(--background)] px-1.5 py-0.5 text-[10px] text-[var(--muted-foreground)]">
                          v{item.version}
                        </span>
                      </div>
                      <p className="mt-1.5 text-xs leading-5 text-[var(--muted-foreground)]">{item.description}</p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--card-border)] pt-4">
                    <div className="flex flex-wrap gap-1.5">
                      {runtimeTags(item, locale).map((tag) => (
                        <span
                          key={tag}
                          className="rounded-md border border-[var(--card-border)] bg-[var(--background)] px-2 py-0.5 text-[10px] font-medium text-[var(--muted-foreground)]"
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
                        className="rounded-lg bg-[var(--foreground)] px-3.5 py-1.5 text-xs font-semibold text-[var(--background)] hover:opacity-90 disabled:opacity-50"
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
                        className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-3.5 py-1.5 text-xs font-medium text-[var(--foreground)]"
                      >
                        {item.ui?.surface === 'widget' ? t.btnInstalled : t.btnOpen}
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleInstallFromPath(item.sourcePath, item.name)}
                        className="rounded-lg bg-[var(--foreground)] px-4 py-1.5 text-xs font-semibold text-[var(--background)] hover:opacity-90 disabled:opacity-50"
                      >
                        {t.btnInstall}
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>

          <div className="rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-6">
            <h3 className="text-sm font-semibold tracking-tight text-[var(--foreground)]">{t.importTitle}</h3>
            <p className="mt-1 text-xs text-[var(--muted-foreground)]">{t.importDesc}</p>
            <div className="mt-3.5 flex flex-wrap gap-2">
              <input
                type="text"
                value={localPath}
                onChange={(e) => setLocalPath(e.target.value)}
                placeholder="/path/to/my-plugin-1.0.0"
                className="min-w-0 flex-1 rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3.5 py-2 text-xs text-[var(--foreground)] outline-none focus:border-[var(--foreground)]/30"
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
        </section>
      )}

      {tab === 'creator' && (
        <section className="rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-6 sm:p-7">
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
                      ? 'border-[var(--foreground)] bg-[var(--foreground)] text-[var(--background)]'
                      : 'border-[var(--card-border)] bg-[var(--background)] text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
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
                className="mt-1.5 w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)] outline-none focus:border-[var(--foreground)]/30"
              />
            </label>
            <label className="block text-xs">
              <span className="font-medium text-[var(--muted-foreground)]">{t.creatorName}</span>
              <input
                type="text"
                value={creatorName}
                onChange={(e) => setCreatorName(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)] outline-none focus:border-[var(--foreground)]/30"
              />
            </label>
            <label className="block text-xs">
              <span className="font-medium text-[var(--muted-foreground)]">{t.creatorSurface}</span>
              <select
                value={creatorSurface}
                onChange={(e) => setCreatorSurface(e.target.value === 'widget' ? 'widget' : 'workspace')}
                className="mt-1.5 w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)] outline-none focus:border-[var(--foreground)]/30"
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
                className="mt-1.5 w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)] outline-none focus:border-[var(--foreground)]/30"
              >
                <option value="">{t.creatorBackendNone}</option>
                <option value="python3">{t.creatorBackendPy}</option>
                <option value="node">{t.creatorBackendNode}</option>
              </select>
            </label>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-3.5 text-xs">
            <span className="font-medium text-[var(--muted-foreground)]">{t.creatorPerms}</span>
            {['module-storage', 'read-cues', 'lan-sync', 'power-control', 'local-llm', 'native-backend', 'island-live', 'notes-vault', 'notifications'].map((perm) => (
              <label key={perm} className="inline-flex items-center gap-1.5 text-[var(--foreground)]">
                <input
                  type="checkbox"
                  checked={creatorPerms.includes(perm)}
                  onChange={() => togglePerm(perm)}
                />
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
                className="mt-2 h-72 w-full rounded-xl border border-[var(--card-border)] bg-[#09090b] p-4 font-mono text-xs leading-5 text-zinc-200 outline-none focus:border-white/25"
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
                    className="mt-2 h-52 w-full rounded-xl border border-[var(--card-border)] bg-[#09090b] p-4 font-mono text-xs leading-5 text-zinc-200 outline-none focus:border-white/25"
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
                    className="mt-1.5 h-32 w-full rounded-xl border border-[var(--card-border)] bg-[#09090b] p-3 font-mono text-xs leading-5 text-zinc-200 outline-none focus:border-white/25"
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
