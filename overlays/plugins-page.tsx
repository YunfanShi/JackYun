'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import DesktopPluginSdkFrame, { type DesktopPluginRecord } from '@/components/layout/desktop-plugin-sdk-frame';
import { PLUGINS_CHANGED_EVENT } from '@/components/layout/desktop-plugin-host';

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
  sourcePath: string;
  installed: boolean;
  installedVersion: string | null;
  enabled: boolean;
}

type ViewTab = 'installed' | 'discover' | 'creator';

function pluginIconName(id: string, surface?: string) {
  if (id.includes('pomodoro') || surface === 'widget') return 'timer';
  if (id.includes('music') || id.includes('lan')) return 'graphic_eq';
  if (id.includes('cue') || id.includes('sql')) return 'manage_search';
  if (id.includes('notes')) return 'edit_note';
  return 'extension';
}

const CREATOR_TEMPLATES: Record<
  string,
  {
    label: string;
    surface: 'widget' | 'workspace';
    icon: string;
    permissions: string[];
    description: string;
    html: string;
  }
> = {
  widget: {
    label: 'Floating Widget',
    surface: 'widget',
    icon: 'timer',
    permissions: ['module-storage'],
    description: '常驻工作台角落的极简黑曜石悬浮组件，可收起为胶囊。',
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
      <button id="add" class="primary" type="button">+1 完成</button>
      <button id="reset" type="button">清零</button>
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
  workspace: {
    label: 'Workspace Tool',
    surface: 'workspace',
    icon: 'extension',
    permissions: ['module-storage'],
    description: '挂载到侧边栏的独立全画布桌面工具，数据持久化在隔离 SQLite 中。',
    html: `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <script src="/__desktop/v1/sdk.js"></script>
  <style>
    body { margin: 0; padding: 28px; font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", system-ui, sans-serif; color: #f4f4f5; background: #09090b; }
    .wrap { max-width: 820px; margin: 0 auto; }
    h2 { margin: 0 0 6px; font-size: 20px; font-weight: 600; letter-spacing: -0.02em; }
    p { margin: 0 0 18px; color: #8b8b94; font-size: 13px; }
    textarea { width: 100%; height: 280px; border-radius: 14px; border: 1px solid rgba(255,255,255,0.08); background: #111113; color: #f4f4f5; padding: 16px; font-size: 14px; outline: none; }
    textarea:focus { border-color: rgba(255,255,255,0.25); }
    button { margin-top: 14px; border: 0; border-radius: 10px; padding: 10px 18px; background: #f4f4f5; color: #09090b; font-size: 13px; font-weight: 600; cursor: pointer; }
    .status { margin-left: 12px; font-size: 12px; color: #8b8b94; }
  </style>
</head>
<body>
  <div class="wrap">
    <h2>Scratchpad Workspace</h2>
    <p>通过 JackYun Desktop SDK 存储在完全隔离的本地 SQLite 中，离线随时可用。</p>
    <textarea id="pad" placeholder="写下思路、公式或实验记录…"></textarea>
    <div>
      <button id="save" type="button">保存到本地</button>
      <span id="status" class="status"></span>
    </div>
  </div>
  <script>
    var pad = document.getElementById('pad');
    var status = document.getElementById('status');
    window.JackYunDesktop.storage.get('draft').then(function (r) {
      if (r && typeof r.value === 'string') pad.value = r.value;
    });
    document.getElementById('save').onclick = function () {
      window.JackYunDesktop.storage.set('draft', pad.value).then(function () {
        status.textContent = '已保存 · ' + new Date().toLocaleTimeString();
      });
    };
  </script>
</body>
</html>`,
  },
  cues: {
    label: 'CUE Data Tool',
    surface: 'workspace',
    icon: 'manage_search',
    permissions: ['module-storage', 'read-cues'],
    description: '只读访问本地 SQLite 错题库，自定义你的复习视图与统计面板。',
    html: `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <script src="/__desktop/v1/sdk.js"></script>
  <style>
    body { margin: 0; padding: 28px; font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", system-ui, sans-serif; color: #f4f4f5; background: #09090b; }
    .card { padding: 16px; border-radius: 14px; background: #111113; border: 1px solid rgba(255,255,255,0.08); margin-top: 14px; font-size: 12px; color: #a1a1aa; }
    button { border: 0; border-radius: 10px; padding: 9px 16px; background: #f4f4f5; color: #09090b; font-size: 13px; font-weight: 600; cursor: pointer; }
  </style>
</head>
<body>
  <h2 style="margin:0 0 12px;font-weight:600;letter-spacing:-0.02em;">CUE Analytics</h2>
  <button id="load" type="button">读取本地 SQLite 错题统计</button>
  <pre id="out" class="card" style="white-space:pre-wrap;">点击按钮加载…</pre>
  <script>
    document.getElementById('load').onclick = function () {
      window.JackYunDesktop.cues.stats().then(function (s) {
        document.getElementById('out').textContent = JSON.stringify(s, null, 2);
      }).catch(function (e) {
        document.getElementById('out').textContent = '读取失败: ' + e.message;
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
  const openId = searchParams.get('open');
  const initialTab = (searchParams.get('tab') as ViewTab | null) || 'installed';

  const [tab, setTab] = useState<ViewTab>(
    initialTab === 'discover' || initialTab === 'creator' ? initialTab : 'installed',
  );
  const [plugins, setPlugins] = useState<DesktopPluginRecord[]>([]);
  const [catalog, setCatalog] = useState<CatalogEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [localPath, setLocalPath] = useState('');

  const [creatorTemplate, setCreatorTemplate] = useState<string>('widget');
  const [creatorId, setCreatorId] = useState('my-focus-counter');
  const [creatorName, setCreatorName] = useState('Daily Counter');
  const [creatorDesc, setCreatorDesc] = useState(CREATOR_TEMPLATES.widget.description);
  const [creatorSurface, setCreatorSurface] = useState<'widget' | 'workspace'>('widget');
  const [creatorPerms, setCreatorPerms] = useState<string[]>(['module-storage']);
  const [creatorHtml, setCreatorHtml] = useState(CREATOR_TEMPLATES.widget.html);

  const callApi = useCallback(async (payload: Record<string, unknown>) => {
    const response = await fetch('/__desktop/v1/packages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || '操作失败');
    return data.result;
  }, []);

  const refresh = useCallback(async () => {
    if (process.env.NEXT_PUBLIC_JACKYUN_DESKTOP !== '1') return;
    try {
      const [listRes, catalogRes] = await Promise.all([
        callApi({ action: 'list' }),
        callApi({ action: 'catalog' }),
      ]);
      setPlugins((listRes?.packages || []).filter((p: DesktopPluginRecord) => p.kind === 'module'));
      setCatalog(catalogRes?.catalog || []);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '加载插件状态失败');
    }
  }, [callApi]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const t = searchParams.get('tab');
    if (t === 'installed' || t === 'discover' || t === 'creator') setTab(t);
  }, [searchParams]);

  const notifyChanged = () => {
    window.dispatchEvent(new Event(PLUGINS_CHANGED_EVENT));
  };

  const handleToggle = async (plugin: DesktopPluginRecord) => {
    setBusy(true);
    setNotice('');
    try {
      await callApi({ action: 'toggle', id: plugin.id, enabled: !plugin.enabled });
      await refresh();
      notifyChanged();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '切换失败');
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
      setNotice(`已安装并启用「${name || installed.name}」v${installed.version}`);
      if (installed.ui?.surface !== 'widget') {
        router.push(`/plugins?open=${encodeURIComponent(installed.id)}`);
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '安装失败');
    } finally {
      setBusy(false);
    }
  };

  const handleUninstall = async (plugin: DesktopPluginRecord) => {
    setBusy(true);
    setNotice('');
    try {
      await callApi({ action: 'uninstall', id: plugin.id });
      await refresh();
      notifyChanged();
      if (openId === plugin.id) router.push('/plugins');
      setNotice(`已卸载「${plugin.name}」`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '卸载失败');
    } finally {
      setBusy(false);
    }
  };

  const handleRollback = async (plugin: DesktopPluginRecord) => {
    setBusy(true);
    setNotice('');
    try {
      const rolled = await callApi({ action: 'rollback', id: plugin.id });
      await refresh();
      notifyChanged();
      setNotice(`已将「${plugin.name}」回退至 v${rolled.active}`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '回退失败');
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
    setCreatorHtml(tpl.html);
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
          icon: creatorSurface === 'widget' ? 'timer' : 'extension',
          permissions: creatorPerms,
          html: creatorHtml,
        },
      });
      await refresh();
      notifyChanged();
      setNotice(`已生成并热挂载「${installed.name}」${creatorSurface === 'widget' ? '（已悬浮至右下角）' : ''}`);
      if (creatorSurface === 'workspace') {
        router.push(`/plugins?open=${encodeURIComponent(installed.id)}`);
      } else {
        setTab('installed');
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '创建插件失败');
    } finally {
      setBusy(false);
    }
  };

  if (process.env.NEXT_PUBLIC_JACKYUN_DESKTOP !== '1') {
    return (
      <div className="mx-auto max-w-3xl rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-8 text-center">
        <h1 className="text-xl font-semibold tracking-tight">JackYun Plugins</h1>
        <p className="mt-2 text-sm text-[var(--muted-foreground)]">该页面仅在 JackYun Desktop 本地桌面端可用。</p>
      </div>
    );
  }

  const activePlugin = openId ? plugins.find((p) => p.id === openId && p.enabled) : null;

  if (activePlugin) {
    return (
      <div className="mx-auto flex h-full max-w-7xl flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--card-border)] bg-[var(--card)] px-5 py-3.5">
          <div className="flex items-center gap-3.5">
            <button
              type="button"
              onClick={() => router.push('/plugins')}
              className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] hover:border-[var(--foreground)]/25"
            >
              ← 返回
            </button>
            <span className="grid h-9 w-9 place-items-center rounded-xl border border-[var(--card-border)] bg-[var(--background)] text-[var(--foreground)]">
              <span className="material-icons-round text-lg">
                {pluginIconName(activePlugin.id, activePlugin.ui?.surface)}
              </span>
            </span>
            <div>
              <h1 className="text-sm font-semibold tracking-tight text-[var(--foreground)]">{activePlugin.name}</h1>
              <p className="text-[11px] text-[var(--muted-foreground)]">
                v{activePlugin.version} · Opaque Sandbox · {(activePlugin.permissions || []).join(', ') || 'none'}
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
                回退至 v{activePlugin.previous}
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleToggle(activePlugin)}
              className="rounded-lg border border-[var(--card-border)] px-3 py-1.5 text-xs text-[var(--muted-foreground)] hover:border-rose-500/40 hover:text-rose-400"
            >
              停用
            </button>
          </div>
        </div>
        <div className="min-h-[660px] flex-1 overflow-hidden rounded-2xl border border-[var(--card-border)] bg-[var(--card)]">
          <DesktopPluginSdkFrame plugin={activePlugin} className="h-[calc(100vh-11rem)] min-h-[660px] w-full border-0" />
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl space-y-6 pb-12">
      {/* DeepSeek Harness-grade Monochrome Hero */}
      <section className="rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-7 sm:p-9">
        <div className="flex flex-wrap items-end justify-between gap-6">
          <div className="max-w-2xl">
            <div className="inline-flex items-center gap-2 rounded-full border border-[var(--card-border)] bg-[var(--background)] px-3 py-1 text-[11px] font-medium tracking-wide text-[var(--muted-foreground)]">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              <span>EVERYTHING IS A PLUGIN · LOCAL-FIRST</span>
            </div>
            <h1 className="mt-4 text-3xl font-semibold tracking-[-0.03em] text-[var(--foreground)] sm:text-4xl">
              Expanding capabilities. Work on your terms.
            </h1>
            <p className="mt-3 text-sm leading-6 text-[var(--muted-foreground)]">
              安装扩展工具与悬浮组件，或在 Creator Mode 中直接编写并热挂载自定义能力。所有插件运行在空源沙箱中，不依赖云端即可离线使用。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => setTab('discover')}
              className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-4 py-2.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:border-[var(--foreground)]/25"
            >
              浏览能力市场 ({catalog.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('creator')}
              className="rounded-xl bg-[var(--foreground)] px-4 py-2.5 text-xs font-semibold text-[var(--background)] transition-opacity hover:opacity-90"
            >
              + Creator Mode
            </button>
          </div>
        </div>

        <div className="mt-7 flex flex-wrap items-center gap-1 border-t border-[var(--card-border)] pt-5">
          {[
            { id: 'installed' as const, label: `Installed (${plugins.length})` },
            { id: 'discover' as const, label: `Discover (${catalog.length})` },
            { id: 'creator' as const, label: 'Creator Mode' },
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

        {notice && (
          <div className="mt-4 rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-4 py-2.5 text-xs text-[var(--foreground)]">
            {notice}
          </div>
        )}
      </section>

      {/* TAB 1: Installed */}
      {tab === 'installed' && (
        <section>
          {plugins.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[var(--card-border)] bg-[var(--card)] p-12 text-center">
              <p className="text-base font-semibold tracking-tight text-[var(--foreground)]">暂无已安装插件</p>
              <p className="mt-2 text-xs text-[var(--muted-foreground)]">
                前往 Discover 一键安装 Pomodoro Focus 悬浮番茄钟、局域网同步音乐室，或在 Creator Mode 编写自己的插件。
              </p>
              <div className="mt-5 flex justify-center gap-3">
                <button
                  type="button"
                  onClick={() => setTab('discover')}
                  className="rounded-xl bg-[var(--foreground)] px-4 py-2 text-xs font-semibold text-[var(--background)]"
                >
                  浏览能力市场
                </button>
                <button
                  type="button"
                  onClick={() => setTab('creator')}
                  className="rounded-xl border border-[var(--card-border)] px-4 py-2 text-xs font-medium text-[var(--foreground)]"
                >
                  打开 Creator Mode
                </button>
              </div>
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {plugins.map((plugin) => (
                <article
                  key={plugin.id}
                  className="flex flex-col justify-between gap-5 rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-6 transition-colors hover:border-[var(--foreground)]/20"
                >
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex items-start gap-3.5">
                      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-[var(--card-border)] bg-[var(--background)] text-[var(--foreground)]">
                        <span className="material-icons-round text-xl">
                          {pluginIconName(plugin.id, plugin.ui?.surface)}
                        </span>
                      </span>
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="text-sm font-semibold tracking-tight text-[var(--foreground)]">
                            {plugin.name}
                          </h2>
                          <span className="rounded-md border border-[var(--card-border)] bg-[var(--background)] px-1.5 py-0.5 text-[10px] text-[var(--muted-foreground)]">
                            v{plugin.version}
                          </span>
                          <span className="rounded-md border border-[var(--card-border)] bg-[var(--background)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--muted-foreground)]">
                            {plugin.ui?.surface === 'widget' ? 'Widget' : 'Workspace'}
                          </span>
                        </div>
                        <p className="mt-1.5 text-xs leading-5 text-[var(--muted-foreground)]">
                          {plugin.description || '独立沙箱桌面插件'}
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
                        className={`inline-block h-3.5 w-3.5 transform rounded-full transition-transform ${
                          plugin.enabled
                            ? 'translate-x-[18px] bg-[var(--background)]'
                            : 'translate-x-1 bg-white'
                        }`}
                      />
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--card-border)] pt-4">
                    <div className="flex flex-wrap gap-1.5">
                      {(plugin.permissions || []).map((perm) => (
                        <span
                          key={perm}
                          className="rounded-md border border-[var(--card-border)] bg-[var(--background)] px-2 py-0.5 text-[10px] text-[var(--muted-foreground)]"
                        >
                          {perm}
                        </span>
                      ))}
                    </div>
                    <div className="flex items-center gap-2">
                      {plugin.enabled && plugin.ui?.surface !== 'widget' && (
                        <button
                          type="button"
                          onClick={() => router.push(`/plugins?open=${encodeURIComponent(plugin.id)}`)}
                          className="rounded-lg bg-[var(--foreground)] px-3 py-1.5 text-xs font-semibold text-[var(--background)] hover:opacity-90"
                        >
                          打开
                        </button>
                      )}
                      {plugin.enabled && plugin.ui?.surface === 'widget' && (
                        <span className="text-[11px] text-emerald-500">● 悬浮运行中</span>
                      )}
                      {plugin.previous && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleRollback(plugin)}
                          className="rounded-lg border border-[var(--card-border)] px-2.5 py-1 text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                        >
                          回退
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleUninstall(plugin)}
                        className="rounded-lg px-2.5 py-1 text-xs text-[var(--muted-foreground)] hover:text-rose-400"
                      >
                        卸载
                      </button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      {/* TAB 2: Discover */}
      {tab === 'discover' && (
        <section className="space-y-5">
          <div className="grid gap-4 md:grid-cols-2">
            {catalog.map((item) => (
              <article
                key={item.id}
                className="flex flex-col justify-between gap-5 rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-6 transition-colors hover:border-[var(--foreground)]/20"
              >
                <div className="flex items-start gap-3.5">
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-[var(--card-border)] bg-[var(--background)] text-[var(--foreground)]">
                    <span className="material-icons-round text-xl">
                      {pluginIconName(item.id, item.ui?.surface)}
                    </span>
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-sm font-semibold tracking-tight text-[var(--foreground)]">{item.name}</h2>
                      <span className="rounded-md border border-[var(--card-border)] bg-[var(--background)] px-1.5 py-0.5 text-[10px] text-[var(--muted-foreground)]">
                        v{item.version}
                      </span>
                      <span className="rounded-md border border-[var(--card-border)] bg-[var(--background)] px-1.5 py-0.5 text-[10px] text-[var(--muted-foreground)]">
                        {item.ui?.surface === 'widget' ? 'Widget' : 'Workspace'}
                      </span>
                    </div>
                    <p className="mt-1.5 text-xs leading-5 text-[var(--muted-foreground)]">{item.description}</p>
                  </div>
                </div>
                <div className="flex items-center justify-between border-t border-[var(--card-border)] pt-4">
                  <div className="flex flex-wrap gap-1.5">
                    {item.permissions.map((perm) => (
                      <span
                        key={perm}
                        className="rounded-md border border-[var(--card-border)] bg-[var(--background)] px-2 py-0.5 text-[10px] text-[var(--muted-foreground)]"
                      >
                        {perm}
                      </span>
                    ))}
                  </div>
                  {item.installed ? (
                    <button
                      type="button"
                      onClick={() => {
                        if (item.ui?.surface === 'widget') setTab('installed');
                        else router.push(`/plugins?open=${encodeURIComponent(item.id)}`);
                      }}
                      className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-3.5 py-1.5 text-xs font-medium text-[var(--foreground)]"
                    >
                      {item.ui?.surface === 'widget' ? '已安装' : '打开'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleInstallFromPath(item.sourcePath, item.name)}
                      className="rounded-lg bg-[var(--foreground)] px-4 py-1.5 text-xs font-semibold text-[var(--background)] hover:opacity-90 disabled:opacity-50"
                    >
                      安装
                    </button>
                  )}
                </div>
              </article>
            ))}
          </div>

          <div className="rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-6">
            <h3 className="text-sm font-semibold tracking-tight text-[var(--foreground)]">从本地目录安装</h3>
            <p className="mt-1 text-xs text-[var(--muted-foreground)]">
              支持通过 <code className="rounded bg-[var(--background)] px-1.5 py-0.5">npm run create:plugin</code> 生成或第三方分享的本地插件包目录。
            </p>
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
                校验并安装
              </button>
            </div>
          </div>
        </section>
      )}

      {/* TAB 3: Creator Mode */}
      {tab === 'creator' && (
        <section className="rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-6 sm:p-7">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--card-border)] pb-5">
            <div>
              <h2 className="text-base font-semibold tracking-tight text-[var(--foreground)]">Creator Mode</h2>
              <p className="mt-1 text-xs text-[var(--muted-foreground)]">
                选择模板并编辑代码，系统将自动计算 SHA-256 清单、安装进空源沙箱并实时热挂载。
              </p>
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
                  {tpl.label}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-5 grid gap-4 sm:grid-cols-3">
            <label className="block text-xs">
              <span className="font-medium text-[var(--muted-foreground)]">插件 ID</span>
              <input
                type="text"
                value={creatorId}
                onChange={(e) => setCreatorId(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)] outline-none focus:border-[var(--foreground)]/30"
              />
            </label>
            <label className="block text-xs">
              <span className="font-medium text-[var(--muted-foreground)]">插件名称</span>
              <input
                type="text"
                value={creatorName}
                onChange={(e) => setCreatorName(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)] outline-none focus:border-[var(--foreground)]/30"
              />
            </label>
            <label className="block text-xs">
              <span className="font-medium text-[var(--muted-foreground)]">挂载形态</span>
              <select
                value={creatorSurface}
                onChange={(e) => setCreatorSurface(e.target.value === 'widget' ? 'widget' : 'workspace')}
                className="mt-1.5 w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)] outline-none focus:border-[var(--foreground)]/30"
              >
                <option value="widget">Floating Widget（悬浮组件）</option>
                <option value="workspace">Workspace Tool（侧边栏独立工具）</option>
              </select>
            </label>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-4 text-xs">
            <span className="font-medium text-[var(--muted-foreground)]">沙箱权限：</span>
            {['module-storage', 'read-cues', 'lan-sync'].map((perm) => (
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

          <label className="mt-5 block text-xs">
            <span className="font-medium text-[var(--muted-foreground)]">
              index.html · 内置 <code>window.JackYunDesktop</code> SDK
            </span>
            <textarea
              value={creatorHtml}
              onChange={(e) => setCreatorHtml(e.target.value)}
              spellCheck={false}
              className="mt-2 h-72 w-full rounded-xl border border-[var(--card-border)] bg-[#09090b] p-4 font-mono text-xs leading-5 text-zinc-200 outline-none focus:border-white/25"
            />
          </label>

          <div className="mt-5 flex justify-end">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleCreatePlugin()}
              className="rounded-xl bg-[var(--foreground)] px-5 py-2.5 text-xs font-semibold text-[var(--background)] hover:opacity-90 disabled:opacity-50"
            >
              {busy ? '正在打包并挂载…' : '生成并立即挂载'}
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
