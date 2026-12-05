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
    label: '悬浮小组件 (Widget)',
    surface: 'widget',
    icon: '⚡',
    permissions: ['module-storage'],
    description: '常驻工作台角落的 Liquid Glass 悬浮小组件，可收起为胶囊。',
    html: `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <script src="/__desktop/v1/sdk.js"></script>
  <style>
    body { margin: 0; padding: 12px; font-family: -apple-system, system-ui, sans-serif; color: #f8fafc; background: transparent; }
    .box { border-radius: 16px; padding: 14px; background: rgba(20, 22, 28, 0.94); border: 1px solid rgba(255,255,255,0.12); }
    h3 { margin: 0 0 8px; font-size: 14px; }
    .count { font-size: 32px; font-weight: 700; text-align: center; margin: 10px 0; }
    .row { display: flex; gap: 8px; }
    button { flex: 1; border: 0; border-radius: 10px; padding: 8px; font-weight: 600; cursor: pointer; background: #4285f4; color: #fff; }
    button.sub { background: rgba(255,255,255,0.12); }
  </style>
</head>
<body>
  <div class="box">
    <h3>⚡ 今日打卡计数器</h3>
    <div id="count" class="count">0</div>
    <div class="row">
      <button id="add" type="button">+1 完成</button>
      <button id="reset" class="sub" type="button">清零</button>
    </div>
  </div>
  <script>
    var n = 0;
    function sync() {
      document.getElementById('count').textContent = String(n);
      window.parent.postMessage({ type: 'jackyun-widget-badge', text: '今日 ' + n + ' 项', running: n > 0 }, '*');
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
    label: '工作台工具 (Workspace)',
    surface: 'workspace',
    icon: '🛠️',
    permissions: ['module-storage'],
    description: '挂载到侧边栏的独立全画布桌面工具，数据持久化在隔离 SQLite 中。',
    html: `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <script src="/__desktop/v1/sdk.js"></script>
  <style>
    body { margin: 0; padding: 24px; font-family: -apple-system, system-ui, sans-serif; color: #e2e8f0; background: #0f172a; }
    .wrap { max-width: 760px; margin: 0 auto; }
    textarea { width: 100%; height: 240px; border-radius: 14px; border: 1px solid rgba(255,255,255,0.15); background: rgba(255,255,255,0.05); color: #fff; padding: 14px; font-size: 14px; }
    button { margin-top: 12px; border: 0; border-radius: 10px; padding: 10px 18px; background: #4285f4; color: #fff; font-weight: 600; cursor: pointer; }
    .status { margin-left: 12px; font-size: 12px; color: #94a3b8; }
  </style>
</head>
<body>
  <div class="wrap">
    <h2>🛠️ 我的自定义学习工具</h2>
    <p style="color:#94a3b8;font-size:13px;">通过 JackYun Desktop SDK 存储在完全隔离的本地 SQLite 中，断网也随时可用。</p>
    <textarea id="pad" placeholder="在这里写下公式、思路或待办…"></textarea>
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
    label: 'CUE 错题分析插件',
    surface: 'workspace',
    icon: '📊',
    permissions: ['module-storage', 'read-cues'],
    description: '只读访问本地 SQLite 错题库，自定义你的复习视图与统计面板。',
    html: `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <script src="/__desktop/v1/sdk.js"></script>
  <style>
    body { margin: 0; padding: 24px; font-family: -apple-system, system-ui, sans-serif; color: #e2e8f0; background: #0b1120; }
    .card { padding: 16px; border-radius: 14px; background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.1); margin-bottom: 12px; }
    button { border: 0; border-radius: 10px; padding: 8px 14px; background: #8b5cf6; color: #fff; font-weight: 600; cursor: pointer; }
  </style>
</head>
<body>
  <h2>📊 CUE 错题速览</h2>
  <button id="load" type="button">读取本地 SQLite 错题统计</button>
  <pre id="out" class="card" style="margin-top:14px;white-space:pre-wrap;font-size:12px;">点击按钮加载…</pre>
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

  // Creator mode state
  const [creatorTemplate, setCreatorTemplate] = useState<string>('widget');
  const [creatorId, setCreatorId] = useState('my-focus-counter');
  const [creatorName, setCreatorName] = useState('今日打卡计数器');
  const [creatorDesc, setCreatorDesc] = useState(CREATOR_TEMPLATES.widget.description);
  const [creatorIcon, setCreatorIcon] = useState(CREATOR_TEMPLATES.widget.icon);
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
    setCreatorIcon(tpl.icon);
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
          icon: creatorIcon,
          permissions: creatorPerms,
          html: creatorHtml,
        },
      });
      await refresh();
      notifyChanged();
      setNotice(`已生成并热加载插件「${installed.name}」！${creatorSurface === 'widget' ? '已自动挂载到右下角悬浮胶囊。' : ''}`);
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
        <h1 className="text-xl font-bold">JackYun 开放能力平台</h1>
        <p className="mt-2 text-sm text-[var(--muted-foreground)]">
          该页面仅在 JackYun Desktop 本地桌面端可用。
        </p>
      </div>
    );
  }

  const activePlugin = openId ? plugins.find((p) => p.id === openId && p.enabled) : null;

  // Full-Canvas Workspace Plugin View
  if (activePlugin) {
    return (
      <div className="mx-auto flex h-full max-w-6xl flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--card-border)] bg-[color-mix(in_srgb,var(--card)_84%,transparent)] px-4 py-3 shadow-sm backdrop-blur-xl">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => router.push('/plugins')}
              className="rounded-lg border border-[var(--card-border)] px-3 py-1.5 text-xs font-medium hover:bg-black/5 dark:hover:bg-white/10"
            >
              ← 返回开放平台
            </button>
            <span className="text-xl">{activePlugin.ui?.icon || '🧩'}</span>
            <div>
              <h1 className="text-sm font-bold text-[var(--foreground)]">{activePlugin.name}</h1>
              <p className="text-[11px] text-[var(--muted-foreground)]">
                v{activePlugin.version} · 空源沙箱隔离 · 权限：{(activePlugin.permissions || []).join(', ') || '无'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {activePlugin.previous && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRollback(activePlugin)}
                className="rounded-lg border border-[var(--card-border)] px-3 py-1.5 text-xs hover:bg-black/5 dark:hover:bg-white/10"
              >
                回退至 v{activePlugin.previous}
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleToggle(activePlugin)}
              className="rounded-lg border border-rose-500/30 px-3 py-1.5 text-xs text-rose-500 hover:bg-rose-500/10"
            >
              停用插件
            </button>
          </div>
        </div>
        <div className="min-h-[640px] flex-1 overflow-hidden rounded-2xl border border-[var(--card-border)] bg-[var(--card)] shadow-lg">
          <DesktopPluginSdkFrame plugin={activePlugin} className="h-[calc(100vh-11.5rem)] min-h-[640px] w-full border-0" />
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 pb-10">
      {/* DeepSeek Harness-inspired Hero */}
      <section className="relative overflow-hidden rounded-3xl border border-[var(--card-border)] bg-[color-mix(in_srgb,var(--card)_82%,transparent)] p-6 shadow-lg backdrop-blur-2xl sm:p-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-2xl">
            <div className="inline-flex items-center gap-2 rounded-full border border-[var(--card-border)] bg-[var(--background)] px-3 py-1 text-xs font-medium text-[var(--muted-foreground)]">
              <span className="h-2 w-2 rounded-full bg-emerald-500" />
              <span>Everything is a plugin · 离线优先开放平台</span>
            </div>
            <h1 className="mt-3 text-2xl font-bold tracking-tight text-[var(--foreground)] sm:text-3xl">
              Expanding capabilities. Work on your terms.
            </h1>
            <p className="mt-2 text-sm leading-6 text-[var(--muted-foreground)]">
              万物皆可插件。一键安装悬浮番茄钟、局域网同步音乐室、SQLite 错题工具，或在「创造模式」中直接编写并热挂载属于你自己的工具与悬浮组件——所有插件运行在空源沙箱中，不依赖云端即可离线使用。
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setTab('discover')}
              className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-4 py-2 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--card)]"
            >
              浏览内置能力 ({catalog.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('creator')}
              className="rounded-xl bg-[#4285F4] px-4 py-2 text-xs font-semibold text-white shadow-sm hover:opacity-90"
            >
              + 进入创造模式
            </button>
          </div>
        </div>

        {/* Segmented Tabs */}
        <div className="mt-6 inline-flex flex-wrap gap-1.5 rounded-2xl border border-[var(--card-border)] bg-[var(--background)] p-1.5">
          {[
            { id: 'installed' as const, label: `已安装 (${plugins.length})` },
            { id: 'discover' as const, label: `能力市场 (${catalog.length})` },
            { id: 'creator' as const, label: '✨ 创造模式 (Creator Mode)' },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`rounded-xl px-4 py-2 text-xs font-semibold transition-all ${
                tab === item.id
                  ? 'bg-[#4285F4] text-white shadow-sm'
                  : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {notice && (
          <div className="mt-4 rounded-xl border border-[#4285F4]/30 bg-[#4285F4]/10 px-4 py-2.5 text-xs text-[var(--foreground)]">
            {notice}
          </div>
        )}
      </section>

      {/* TAB 1: Installed Plugins (DeepSeek Harness-style toggle cards) */}
      {tab === 'installed' && (
        <section className="space-y-4">
          {plugins.length === 0 ? (
            <div className="rounded-3xl border border-dashed border-[var(--card-border)] bg-[var(--card)]/60 p-10 text-center">
              <p className="text-base font-semibold text-[var(--foreground)]">还没有安装任何扩展插件</p>
              <p className="mt-1.5 text-xs text-[var(--muted-foreground)]">
                去「能力市场」一键安装 Pomodoro 悬浮番茄钟、局域网同步音乐室，或者进入「创造模式」直接写一个。
              </p>
              <div className="mt-4 flex justify-center gap-3">
                <button
                  type="button"
                  onClick={() => setTab('discover')}
                  className="rounded-xl bg-[#4285F4] px-4 py-2 text-xs font-semibold text-white"
                >
                  前往能力市场
                </button>
                <button
                  type="button"
                  onClick={() => setTab('creator')}
                  className="rounded-xl border border-[var(--card-border)] px-4 py-2 text-xs font-semibold"
                >
                  打开创造模式
                </button>
              </div>
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {plugins.map((plugin) => (
                <article
                  key={plugin.id}
                  className="flex flex-col justify-between gap-4 rounded-2xl border border-[var(--card-border)] bg-[color-mix(in_srgb,var(--card)_86%,transparent)] p-5 shadow-sm backdrop-blur-xl transition-all hover:border-[#4285F4]/40"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl border border-[var(--card-border)] bg-[var(--background)] text-xl">
                        {plugin.ui?.icon || '🧩'}
                      </span>
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="text-sm font-bold text-[var(--foreground)]">{plugin.name}</h2>
                          <span className="rounded-full bg-[var(--background)] px-2 py-0.5 text-[10px] font-medium text-[var(--muted-foreground)]">
                            v{plugin.version}
                          </span>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                              plugin.ui?.surface === 'widget'
                                ? 'bg-rose-500/12 text-rose-500'
                                : 'bg-[#4285F4]/12 text-[#4285F4]'
                            }`}
                          >
                            {plugin.ui?.surface === 'widget' ? '悬浮组件' : '工作台工具'}
                          </span>
                        </div>
                        <p className="mt-1 text-xs leading-5 text-[var(--muted-foreground)]">
                          {plugin.description || '独立沙箱桌面插件'}
                        </p>
                      </div>
                    </div>

                    {/* Live Toggle Switch (like DeepSeek Harness) */}
                    <button
                      type="button"
                      role="switch"
                      aria-checked={plugin.enabled}
                      disabled={busy}
                      onClick={() => void handleToggle(plugin)}
                      title={plugin.enabled ? '点击停用' : '点击启用'}
                      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                        plugin.enabled ? 'bg-[#34A853]' : 'bg-zinc-400/40 dark:bg-zinc-600'
                      }`}
                    >
                      <span
                        className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                          plugin.enabled ? 'translate-x-6' : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--card-border)] pt-3">
                    <div className="flex flex-wrap gap-1.5">
                      {(plugin.permissions || []).map((perm) => (
                        <span
                          key={perm}
                          className="rounded-md bg-[var(--background)] px-2 py-0.5 text-[10px] text-[var(--muted-foreground)]"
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
                          className="rounded-lg bg-[#4285F4] px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90"
                        >
                          打开工具
                        </button>
                      )}
                      {plugin.enabled && plugin.ui?.surface === 'widget' && (
                        <span className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                          ● 已在右下角悬浮运行
                        </span>
                      )}
                      {plugin.previous && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleRollback(plugin)}
                          className="rounded-lg border border-[var(--card-border)] px-2.5 py-1 text-xs hover:bg-black/5 dark:hover:bg-white/10"
                        >
                          回退
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleUninstall(plugin)}
                        className="rounded-lg px-2.5 py-1 text-xs text-rose-500 hover:bg-rose-500/10"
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

      {/* TAB 2: Discover & One-Click Install */}
      {tab === 'discover' && (
        <section className="space-y-5">
          <div className="grid gap-4 md:grid-cols-2">
            {catalog.map((item) => (
              <article
                key={item.id}
                className="flex flex-col justify-between gap-4 rounded-2xl border border-[var(--card-border)] bg-[color-mix(in_srgb,var(--card)_86%,transparent)] p-5 shadow-sm backdrop-blur-xl"
              >
                <div className="flex items-start gap-3">
                  <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl border border-[var(--card-border)] bg-[var(--background)] text-2xl">
                    {item.ui?.icon || '🧩'}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-sm font-bold text-[var(--foreground)]">{item.name}</h2>
                      <span className="rounded-full bg-[var(--background)] px-2 py-0.5 text-[10px] text-[var(--muted-foreground)]">
                        v{item.version}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          item.ui?.surface === 'widget'
                            ? 'bg-rose-500/12 text-rose-500'
                            : 'bg-[#4285F4]/12 text-[#4285F4]'
                        }`}
                      >
                        {item.ui?.surface === 'widget' ? '悬浮组件' : '工作台工具'}
                      </span>
                    </div>
                    <p className="mt-1.5 text-xs leading-5 text-[var(--muted-foreground)]">{item.description}</p>
                  </div>
                </div>
                <div className="flex items-center justify-between border-t border-[var(--card-border)] pt-3">
                  <div className="flex flex-wrap gap-1.5">
                    {item.permissions.map((perm) => (
                      <span
                        key={perm}
                        className="rounded-md bg-[var(--background)] px-2 py-0.5 text-[10px] text-[var(--muted-foreground)]"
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
                      className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-1.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400"
                    >
                      {item.ui?.surface === 'widget' ? '已安装 · 去管理' : '已安装 · 打开'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleInstallFromPath(item.sourcePath, item.name)}
                      className="rounded-xl bg-[#4285F4] px-4 py-1.5 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50"
                    >
                      一键安装
                    </button>
                  )}
                </div>
              </article>
            ))}
          </div>

          <div className="rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-5">
            <h3 className="text-sm font-semibold text-[var(--foreground)]">从本地目录安装自定义插件包</h3>
            <p className="mt-1 text-xs text-[var(--muted-foreground)]">
              支持通过 <code className="rounded bg-[var(--background)] px-1.5 py-0.5">npm run create:plugin</code> 生成或第三方分享的本地插件目录。
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <input
                type="text"
                value={localPath}
                onChange={(e) => setLocalPath(e.target.value)}
                placeholder="/path/to/my-plugin-1.0.0"
                className="min-w-0 flex-1 rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-xs"
              />
              <button
                type="button"
                disabled={busy || !localPath.trim()}
                onClick={() => void handleInstallFromPath(localPath)}
                className="rounded-xl bg-[#4285F4] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
              >
                校验并安装
              </button>
            </div>
          </div>
        </section>
      )}

      {/* TAB 3: Creator Mode */}
      {tab === 'creator' && (
        <section className="rounded-3xl border border-[var(--card-border)] bg-[color-mix(in_srgb,var(--card)_86%,transparent)] p-6 shadow-sm backdrop-blur-xl">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--card-border)] pb-4">
            <div>
              <h2 className="text-base font-bold text-[var(--foreground)]">✨ Creator Mode · 实时创建并热挂载插件</h2>
              <p className="mt-1 text-xs text-[var(--muted-foreground)]">
                选择一个能力模板，修改代码后点击「生成并立即挂载」，系统会自动生成 SHA-256 清单、安装到沙箱并实时挂载到侧边栏或右下角悬浮胶囊。
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {Object.entries(CREATOR_TEMPLATES).map(([key, tpl]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => applyTemplate(key)}
                  className={`rounded-xl border px-3 py-1.5 text-xs font-medium ${
                    creatorTemplate === key
                      ? 'border-[#4285F4] bg-[#4285F4]/12 text-[#4285F4]'
                      : 'border-[var(--card-border)] bg-[var(--background)] text-[var(--muted-foreground)]'
                  }`}
                >
                  {tpl.icon} {tpl.label}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <label className="block text-xs">
              <span className="font-medium text-[var(--muted-foreground)]">插件 ID (唯一标识)</span>
              <input
                type="text"
                value={creatorId}
                onChange={(e) => setCreatorId(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-xs"
              />
            </label>
            <label className="block text-xs">
              <span className="font-medium text-[var(--muted-foreground)]">插件名称</span>
              <input
                type="text"
                value={creatorName}
                onChange={(e) => setCreatorName(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-xs"
              />
            </label>
            <label className="block text-xs">
              <span className="font-medium text-[var(--muted-foreground)]">图标 (Emoji)</span>
              <input
                type="text"
                value={creatorIcon}
                onChange={(e) => setCreatorIcon(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-xs"
              />
            </label>
            <label className="block text-xs">
              <span className="font-medium text-[var(--muted-foreground)]">挂载形态</span>
              <select
                value={creatorSurface}
                onChange={(e) => setCreatorSurface(e.target.value === 'widget' ? 'widget' : 'workspace')}
                className="mt-1 w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-xs"
              >
                <option value="widget">悬浮组件 (Floating Widget)</option>
                <option value="workspace">独立工作台工具 (Workspace)</option>
              </select>
            </label>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-4 text-xs">
            <span className="font-medium text-[var(--muted-foreground)]">申请的沙箱权限：</span>
            {['module-storage', 'read-cues', 'lan-sync'].map((perm) => (
              <label key={perm} className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={creatorPerms.includes(perm)}
                  onChange={() => togglePerm(perm)}
                />
                <span>{perm}</span>
              </label>
            ))}
          </div>

          <label className="mt-4 block text-xs">
            <span className="font-medium text-[var(--muted-foreground)]">
              插件源码 (index.html · 内置 <code>window.JackYunDesktop</code> SDK)
            </span>
            <textarea
              value={creatorHtml}
              onChange={(e) => setCreatorHtml(e.target.value)}
              spellCheck={false}
              className="mt-1.5 h-72 w-full rounded-2xl border border-[var(--card-border)] bg-neutral-950 p-4 font-mono text-xs leading-5 text-emerald-300"
            />
          </label>

          <div className="mt-4 flex justify-end">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleCreatePlugin()}
              className="rounded-xl bg-[#4285F4] px-5 py-2.5 text-xs font-semibold text-white shadow-sm hover:opacity-90 disabled:opacity-50"
            >
              {busy ? '正在打包并挂载…' : '✨ 生成并立即挂载'}
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
