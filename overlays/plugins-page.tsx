'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import DesktopPluginSdkFrame, { type DesktopPluginRecord } from '@/components/layout/desktop-plugin-sdk-frame';
import { PLUGINS_CHANGED_EVENT } from '@/components/layout/desktop-plugin-host';
import { useLanguage } from '@/components/language-provider';
import { DESKTOP_I18N } from '@/lib/desktop-i18n';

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

type ViewTab = 'installed' | 'discover' | 'creator';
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
  const initialTab = (searchParams.get('tab') as ViewTab | null) || 'installed';

  const [tab, setTab] = useState<ViewTab>(
    initialTab === 'discover' || initialTab === 'creator' ? initialTab : 'installed',
  );
  const [plugins, setPlugins] = useState<ExtendedPluginRecord[]>([]);
  const [catalog, setCatalog] = useState<CatalogEntry[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [category, setCategory] = useState<CategoryFilter>('all');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [localPath, setLocalPath] = useState('');

  const [creatorTemplate, setCreatorTemplate] = useState<string>('widget');
  const [creatorId, setCreatorId] = useState('my-focus-counter');
  const [creatorName, setCreatorName] = useState('Daily Counter');
  const [creatorDesc, setCreatorDesc] = useState(CREATOR_TEMPLATES.widget.description);
  const [creatorSurface, setCreatorSurface] = useState<'widget' | 'workspace'>('widget');
  const [creatorPerms, setCreatorPerms] = useState<string[]>(['module-storage']);
  const [creatorBackendRuntime, setCreatorBackendRuntime] = useState<'' | 'python3' | 'node'>('');
  const [creatorBackendCode, setCreatorBackendCode] = useState('');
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

  const refresh = useCallback(async () => {
    if (process.env.NEXT_PUBLIC_JACKYUN_DESKTOP !== '1') return;
    try {
      const [listRes, catalogRes] = await Promise.all([
        callApi({ action: 'list' }),
        callApi({ action: 'catalog' }),
      ]);
      setPlugins((listRes?.packages || []).filter((p: ExtendedPluginRecord) => p.kind === 'module'));
      setCatalog(catalogRes?.catalog || []);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Failed to load plugins');
    }
  }, [callApi]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const tabParam = searchParams.get('tab');
    if (tabParam === 'installed' || tabParam === 'discover' || tabParam === 'creator') setTab(tabParam);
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
    setCreatorHtml(tpl.html);
    if (key === 'pythonBackend') {
      setCreatorId('my-python-tool');
      setCreatorName('My Python Tool');
    }
  };

  const togglePerm = (perm: string) => {
    setCreatorPerms((prev) => (prev.includes(perm) ? prev.filter((p) => p !== perm) : [...prev, perm]));
  };

  const handleCreatePlugin = async () => {
    setBusy(true);
    setNotice('');
    try {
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
        },
      });
      await refresh();
      notifyChanged();
      setNotice(locale === 'en' ? `Mounted ${installed.name}` : `已生成并热挂载「${installed.name}」`);
      if (creatorSurface === 'workspace') {
        router.push(`/plugins?open=${encodeURIComponent(installed.id)}`);
      } else {
        setTab('installed');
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
        <div className="min-h-[660px] flex-1 overflow-hidden rounded-2xl border border-[var(--card-border)] bg-[var(--card)]">
          <DesktopPluginSdkFrame plugin={activePlugin} className="h-[calc(100vh-11rem)] min-h-[660px] w-full border-0" />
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
            <button
              type="button"
              onClick={() => setTab('discover')}
              className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-4 py-2.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:border-[var(--foreground)]/25"
            >
              {t.pluginsBrowseMarket} ({catalog.length})
            </button>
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
              { id: 'installed' as const, label: `${t.tabInstalled} (${plugins.length})` },
              { id: 'discover' as const, label: `${t.tabDiscover} (${catalog.length})` },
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

          {tab !== 'creator' && (
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t.searchPlaceholder}
              className="w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3.5 py-1.5 text-xs text-[var(--foreground)] outline-none focus:border-[var(--foreground)]/30 sm:w-64"
            />
          )}
        </div>

        {tab !== 'creator' && (
          <div className="mt-3.5 flex flex-wrap items-center gap-1.5">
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
        )}

        {notice && (
          <div className="mt-4 rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-4 py-2.5 text-xs text-[var(--foreground)]">
            {notice}
          </div>
        )}
      </section>

      {tab === 'installed' && (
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
                  onClick={() => setTab('discover')}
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
                        <span className="text-[11px] font-medium text-emerald-500">{t.widgetRunning}</span>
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

      {tab === 'discover' && (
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
                          if (item.ui?.surface === 'widget') setTab('installed');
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
            {['module-storage', 'read-cues', 'lan-sync', 'power-control', 'local-llm', 'native-backend'].map((perm) => (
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
              <label className="block text-xs">
                <span className="font-medium text-[var(--muted-foreground)]">
                  {t.creatorBackendCode} ({creatorBackendRuntime === 'python3' ? 'backend/server.py' : 'backend/server.js'})
                </span>
                <textarea
                  value={creatorBackendCode}
                  onChange={(e) => setCreatorBackendCode(e.target.value)}
                  spellCheck={false}
                  className="mt-2 h-72 w-full rounded-xl border border-[var(--card-border)] bg-[#09090b] p-4 font-mono text-xs leading-5 text-zinc-200 outline-none focus:border-white/25"
                />
              </label>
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
