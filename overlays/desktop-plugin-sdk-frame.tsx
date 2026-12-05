'use client';

import { useEffect, useRef } from 'react';

export interface DesktopPluginUi {
  title: string;
  entry: string;
  surface?: 'workspace' | 'widget';
  icon?: string;
  accent?: string;
  category?: string;
}

export interface DesktopPluginRecord {
  id: string;
  name: string;
  description: string;
  kind: 'portal' | 'module';
  version: string;
  previous: string | null;
  enabled: boolean;
  capabilities?: string[];
  permissions?: string[];
  ui?: DesktopPluginUi | null;
}

interface Props {
  plugin: DesktopPluginRecord;
  className?: string;
  onWidgetBadge?: (badge: { text: string; running?: boolean }) => void;
}

export default function DesktopPluginSdkFrame({ plugin, className = 'h-[540px] w-full border-0', onWidgetBadge }: Props) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const badgeRef = useRef(onWidgetBadge);
  badgeRef.current = onWidgetBadge;

  useEffect(() => {
    const onMessage = async (event: MessageEvent) => {
      const win = iframeRef.current?.contentWindow;
      if (!win || event.source !== win) return;
      const msg = event.data;
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'jackyun-widget-badge' && typeof msg.text === 'string') {
        badgeRef.current?.({ text: msg.text.slice(0, 40), running: Boolean(msg.running) });
        return;
      }

      if (msg.type !== 'jackyun-sdk-req' || typeof msg.requestId !== 'string') return;
      const reply = (ok: boolean, payload: { result?: unknown; error?: string }) => {
        try {
          win.postMessage({ type: 'jackyun-sdk-res', requestId: msg.requestId, ok, ...payload }, '*');
        } catch {
          // Frame navigated or closed
        }
      };

      try {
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
        } else if (msg.channel === 'health') {
          url = '/__desktop/v1/health';
          method = 'GET';
        } else {
          reply(false, { error: '不支持的 SDK 能力通道' });
          return;
        }
        const response = await fetch(url, {
          method,
          headers: method === 'POST' ? { 'Content-Type': 'application/json' } : undefined,
          body: method === 'POST' ? JSON.stringify(msg.body || {}) : undefined,
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
          reply(false, { error: data.error || '插件能力调用被拒绝' });
          return;
        }
        reply(true, { result: method === 'GET' ? data : data.result });
      } catch (err) {
        reply(false, { error: err instanceof Error ? err.message : '插件能力调用失败' });
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [plugin.id]);

  if (!plugin.ui?.entry) return null;
  const src = `/__desktop/v1/modules/${encodeURIComponent(plugin.id)}/${plugin.ui.entry}?v=${encodeURIComponent(plugin.version)}`;

  return (
    <iframe
      ref={iframeRef}
      title={plugin.ui.title || plugin.name}
      src={src}
      sandbox="allow-scripts allow-forms"
      referrerPolicy="no-referrer"
      className={className}
    />
  );
}
