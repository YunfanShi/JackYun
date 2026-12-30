'use client';

import { useEffect, useRef, type CSSProperties } from 'react';
import { useLanguage } from '@/components/language-provider';
import {
  publishDesktopLiveActivity,
  summonDesktopIsland,
  type ActivitySource,
} from '@/lib/desktop-live-activities';

export interface DesktopPluginUi {
  title: string;
  entry: string;
  surface?: 'workspace' | 'widget';
  icon?: string;
  accent?: string;
  category?: string;
}

export interface DesktopPluginNativeApp {
  kind: 'macos-app' | 'binary' | 'cli' | 'script' | 'url-scheme';
  appPath?: string;
  fallbackPaths?: string[];
  executable?: string;
  scriptPath?: string;
  interpreter?: string;
  urlScheme?: string;
  bundleId?: string;
  args?: string[];
}

export interface DesktopPluginCommand {
  id: string;
  title: string;
  icon?: string;
  shortcut?: string;
  action?: 'native-launch' | 'open-panel' | 'drive-select-preset' | 'drive-preset';
  args?: string[];
  presetId?: string;
}

export interface DesktopPluginRecord {
  id: string;
  name: string;
  description: string;
  kind: 'portal' | 'module';
  version: string;
  active?: string;
  previous: string | null;
  enabled: boolean;
  capabilities?: string[];
  permissions?: string[];
  ui?: DesktopPluginUi | null;
  backend?: { runtime: string; entry: string; healthPath?: string } | null;
  nativeApp?: DesktopPluginNativeApp | null;
  contributes?: { commands?: DesktopPluginCommand[] } | null;
}

interface Props {
  plugin: DesktopPluginRecord;
  className?: string;
  style?: CSSProperties;
  onWidgetBadge?: (badge: { text: string; running?: boolean }) => void;
}

const ALLOWED_ISLAND_SOURCES = new Set<ActivitySource>(['pomodoro', 'whisper', 'lan-drop', 'ai', 'custom']);

export default function DesktopPluginSdkFrame({ plugin, className = 'h-[540px] w-full border-0', style, onWidgetBadge }: Props) {
  const { lang } = useLanguage();
  const langRef = useRef(lang);
  langRef.current = lang;
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const badgeRef = useRef(onWidgetBadge);
  badgeRef.current = onWidgetBadge;
  const publishedSourcesRef = useRef<Set<ActivitySource>>(new Set());

  // Broadcast live language & theme updates to the sandboxed plugin iframe
  useEffect(() => {
    try {
      iframeRef.current?.contentWindow?.postMessage({ type: 'jackyun-language', language: lang }, '*');
    } catch {
      // Frame not ready
    }
  }, [lang]);

  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;
    const pushTheme = () => {
      try {
        const theme = document.documentElement.dataset.theme || 'dark';
        iframeRef.current?.contentWindow?.postMessage({ type: 'jackyun-theme', theme }, '*');
      } catch {
        // Frame not ready
      }
    };
    const observer = new MutationObserver(pushTheme);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, []);

  // Clean up any Dynamic Island live activities published by this plugin on unmount
  useEffect(() => {
    const ownerId = `plugin-${plugin.id}`;
    const sources = publishedSourcesRef.current;
    return () => {
      for (const src of sources) {
        publishDesktopLiveActivity(src, ownerId, null);
      }
      sources.clear();
    };
  }, [plugin.id]);

  useEffect(() => {
    const ownerId = `plugin-${plugin.id}`;
    const onMessage = async (event: MessageEvent) => {
      const win = iframeRef.current?.contentWindow;
      if (!win || event.source !== win) return;
      const msg = event.data;
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'jackyun-widget-badge' && typeof msg.text === 'string') {
        badgeRef.current?.({ text: msg.text.slice(0, 40), running: Boolean(msg.running) });
        return;
      }

      if (msg.type === 'jackyun-sdk-lang-req') {
        try {
          win.postMessage({ type: 'jackyun-language', language: langRef.current }, '*');
        } catch {
          // ignore
        }
        return;
      }

      if (msg.type !== 'jackyun-sdk-req' || typeof msg.requestId !== 'string') return;
      const isEn = langRef.current === 'en';
      const reply = (ok: boolean, payload: { result?: unknown; error?: string }) => {
        try {
          win.postMessage({ type: 'jackyun-sdk-res', requestId: msg.requestId, ok, ...payload }, '*');
        } catch {
          // Frame navigated or closed
        }
      };

      try {
        // Direct host-handled v2.2 SDK channels (Dynamic Island, Native Notify, Route Navigation)
        if (msg.channel === 'island') {
          const body = (msg.body || {}) as Record<string, unknown>;
          const action = String(body.action || 'publish');
          const rawSrc = String(body.source || (plugin.id === 'pomodoro-focus' ? 'pomodoro' : 'custom')) as ActivitySource;
          const source: ActivitySource = ALLOWED_ISLAND_SOURCES.has(rawSrc) ? rawSrc : 'custom';
          if (action === 'clear') {
            publishDesktopLiveActivity(source, ownerId, null);
            publishedSourcesRef.current.delete(source);
            reply(true, { result: { ok: true, cleared: true } });
            return;
          }
          if (action === 'summon') {
            summonDesktopIsland();
            reply(true, { result: { ok: true } });
            return;
          }
          const label = typeof body.label === 'string' ? body.label.trim().slice(0, 60) : '';
          if (!label) {
            publishDesktopLiveActivity(source, ownerId, null);
            publishedSourcesRef.current.delete(source);
            reply(true, { result: { ok: true, cleared: true } });
            return;
          }
          publishDesktopLiveActivity(source, ownerId, {
            label,
            subtitle: typeof body.subtitle === 'string' ? body.subtitle.slice(0, 60) : plugin.name,
            pct: typeof body.pct === 'number' && Number.isFinite(body.pct) ? Math.max(0, Math.min(100, body.pct)) : undefined,
            accent: typeof body.accent === 'string' ? body.accent.slice(0, 20) : plugin.ui?.accent,
            icon: typeof body.icon === 'string' ? body.icon.slice(0, 32) : plugin.ui?.icon,
            path: typeof body.path === 'string' ? body.path.slice(0, 120) : `/plugins?open=${encodeURIComponent(plugin.id)}`,
          });
          publishedSourcesRef.current.add(source);
          if (body.summon === true) summonDesktopIsland();
          reply(true, { result: { ok: true } });
          return;
        }

        if (msg.channel === 'notify') {
          const body = (msg.body || {}) as Record<string, unknown>;
          const response = await fetch('/__desktop/v1/diagnostics', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'notify',
              title: typeof body.title === 'string' ? body.title.slice(0, 80) : plugin.name,
              subtitle: typeof body.subtitle === 'string' ? body.subtitle.slice(0, 80) : '',
              body: typeof body.body === 'string' ? body.body.slice(0, 180) : '',
            }),
          });
          const data = await response.json().catch(() => ({}));
          if (!response.ok) {
            reply(false, { error: data.error || 'Notify failed' });
            return;
          }
          reply(true, { result: data.result });
          return;
        }

        if (msg.channel === 'open-route') {
          const body = (msg.body || {}) as Record<string, unknown>;
          const routePath = typeof body.path === 'string' && body.path.startsWith('/') ? body.path.slice(0, 160) : '/dashboard';
          await fetch('/__desktop/v1/windows', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'focus-main', path: routePath }),
          });
          reply(true, { result: { ok: true, path: routePath } });
          return;
        }

        let url = '';
        let method: 'GET' | 'POST' = 'POST';
        if (msg.channel === 'storage') {
          url = `/__desktop/v1/modules/${encodeURIComponent(plugin.id)}/storage`;
        } else if (msg.channel === 'cues') {
          url = `/__desktop/v1/modules/${encodeURIComponent(plugin.id)}/cues`;
        } else if (msg.channel === 'lan') {
          url = `/__desktop/v1/modules/${encodeURIComponent(plugin.id)}/lan`;
        } else if (msg.channel === 'power') {
          url = `/__desktop/v1/modules/${encodeURIComponent(plugin.id)}/power`;
        } else if (msg.channel === 'ai') {
          url = `/__desktop/v1/modules/${encodeURIComponent(plugin.id)}/ai`;
        } else if (msg.channel === 'backend') {
          url = `/__desktop/v1/modules/${encodeURIComponent(plugin.id)}/backend`;
        } else if (msg.channel === 'native') {
          url = `/__desktop/v1/modules/${encodeURIComponent(plugin.id)}/native`;
        } else if (msg.channel === 'drive') {
          url = `/__desktop/v1/modules/${encodeURIComponent(plugin.id)}/drive`;
        } else if (msg.channel === 'notes') {
          url = '/__desktop/v1/notes';
        } else if (msg.channel === 'translate') {
          const body = (msg.body || {}) as Record<string, unknown>;
          const texts = Array.isArray(body.texts) ? body.texts : [];
          const targetLang: 'zh' | 'en' = body.to === 'english' || body.to === 'en' ? 'en' : 'zh';
          const engine = (window as unknown as { __jackyunBilingual?: { translate: (t: string, l?: 'zh' | 'en') => string } }).__jackyunBilingual;
          const translated = texts.map((t) => (typeof t === 'string' && engine ? engine.translate(t, targetLang) : String(t ?? '')));
          reply(true, { result: translated });
          return;
        } else if (msg.channel === 'epq') {
          const body = (msg.body || {}) as { method?: string; payload?: unknown };
          const epqMethod = body.method === 'PUT' ? 'PUT' : 'GET';
          const epqRes = await fetch('/__desktop/v1/epq/screening', {
            method: epqMethod,
            cache: 'no-store',
            credentials: 'same-origin',
            headers: epqMethod === 'PUT' ? { 'Content-Type': 'application/json' } : undefined,
            body: epqMethod === 'PUT' ? JSON.stringify(body.payload ?? {}) : undefined,
          });
          const epqData = await epqRes.json().catch(() => ({}));
          if (!epqRes.ok) {
            reply(false, { error: String(epqRes.status) });
            return;
          }
          reply(true, { result: epqData });
          return;
        } else if (msg.channel === 'desktop-api') {
          const body = (msg.body || {}) as { path?: string; method?: string; body?: unknown };
          const reqPath = typeof body.path === 'string' ? body.path.trim() : '';
          const blockedPrefixes = [
            '/api/auth',
            '/__desktop/v1/remote-update',
            '/__desktop/v1/packages',
            '/__desktop/v1/security',
            '/__desktop/v1/settings/secrets',
            '/__desktop/v1/ai/profiles',
          ];
          const isAllowedPrefix = reqPath.startsWith('/__desktop/v1/') || reqPath.startsWith('/api/');
          const isBlocked = !isAllowedPrefix || reqPath.includes('..') || blockedPrefixes.some((p) => reqPath === p || reqPath.startsWith(`${p}/`) || reqPath.startsWith(`${p}?`));
          if (isBlocked) {
            reply(false, { error: isEn ? 'Blocked by minimal security guardrail' : '受基础安全护栏限制（仅拦截认证/密钥/自更新接口）' });
            return;
          }
          const reqMethod = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(String(body.method || 'GET').toUpperCase())
            ? String(body.method || 'GET').toUpperCase()
            : 'GET';
          const hasBody = reqMethod !== 'GET' && body.body !== undefined;
          const apiRes = await fetch(reqPath, {
            method: reqMethod,
            cache: 'no-store',
            credentials: 'same-origin',
            headers: hasBody ? { 'Content-Type': 'application/json' } : undefined,
            body: hasBody ? JSON.stringify(body.body) : undefined,
          });
          const apiData = await apiRes.json().catch(() => ({}));
          if (!apiRes.ok) {
            reply(false, { error: String(apiData?.error || apiRes.status) });
            return;
          }
          reply(true, { result: apiData });
          return;
        } else if (msg.channel === 'health') {
          url = '/__desktop/v1/health';
          method = 'GET';
        } else {
          reply(false, { error: isEn ? 'Unsupported SDK capability channel' : '不支持的 SDK 能力通道' });
          return;
        }
        const response = await fetch(url, {
          method,
          headers: method === 'POST' ? { 'Content-Type': 'application/json' } : undefined,
          body: method === 'POST' ? JSON.stringify(msg.body || {}) : undefined,
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
          reply(false, { error: data.error || (isEn ? 'Plugin capability request denied' : '插件能力调用被拒绝') });
          return;
        }
        reply(true, { result: method === 'GET' ? data : data.result });
      } catch (err) {
        reply(false, { error: err instanceof Error ? err.message : (isEn ? 'Plugin capability request failed' : '插件能力调用失败') });
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [plugin.id, plugin.name, plugin.ui?.accent, plugin.ui?.icon]);

  if (!plugin.ui?.entry) return null;
  const currentTheme = typeof document !== 'undefined' && (document.documentElement.dataset.theme === 'light' || document.documentElement.dataset.theme === 'gray' || document.documentElement.dataset.theme === 'dark') ? document.documentElement.dataset.theme : 'dark';
  const src = `/__desktop/v1/modules/${encodeURIComponent(plugin.id)}/${plugin.ui.entry}?v=${encodeURIComponent(plugin.version)}&lang=${encodeURIComponent(langRef.current)}&theme=${encodeURIComponent(currentTheme)}`;

  return (
    <iframe
      ref={iframeRef}
      title={plugin.ui.title || plugin.name}
      src={src}
      onLoad={() => {
        try {
          const liveTheme = typeof document !== 'undefined' ? (document.documentElement.dataset.theme || currentTheme) : currentTheme;
          iframeRef.current?.contentWindow?.postMessage({ type: 'jackyun-language', language: langRef.current }, '*');
          iframeRef.current?.contentWindow?.postMessage({ type: 'jackyun-theme', theme: liveTheme }, '*');
        } catch {
          // ignore
        }
      }}
      sandbox="allow-scripts allow-forms allow-modals allow-downloads allow-popups allow-popups-to-escape-sandbox"
      allow="clipboard-read; clipboard-write; microphone; camera; fullscreen"
      referrerPolicy="no-referrer"
      className={className}
      style={{ background: 'transparent', ...style }}
    />
  );
}
