'use client';

import { useEffect, useState } from 'react';
import DesktopPluginSdkFrame, { type DesktopPluginRecord } from '@/components/layout/desktop-plugin-sdk-frame';
import { useLanguage } from '@/components/language-provider';

export default function FloatPluginPage() {
  const { lang } = useLanguage();
  const isEn = lang === 'en';
  const [plugin, setPlugin] = useState<DesktopPluginRecord | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('id') || '';
    if (!id) {
      setError(isEn ? 'Missing plugin ID' : '缺少插件标识');
      return;
    }
    void (async () => {
      try {
        const res = await fetch('/__desktop/v1/packages', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'list' }),
        });
        if (!res.ok) throw new Error(isEn ? 'Failed to load plugin list' : '读取插件列表失败');
        const data = await res.json();
        const found = (data?.result?.packages || []).find((p: DesktopPluginRecord) => p.id === id);
        if (!found) throw new Error(isEn ? `Plugin not found: ${id}` : `未找到插件：${id}`);
        setPlugin(found);
      } catch (e) {
        setError(e instanceof Error ? e.message : (isEn ? 'Failed to load plugin' : '加载插件失败'));
      }
    })();
  }, [isEn]);

  if (error) {
    return (
      <div className="grid min-h-screen place-items-center bg-[#09090b] p-4 text-xs text-zinc-400">
        {error}
      </div>
    );
  }

  if (!plugin) {
    return (
      <div className="grid min-h-screen place-items-center bg-[#09090b] p-4 text-xs text-zinc-400">
        {isEn ? 'Loading floating widget…' : '正在加载独立悬浮组件…'}
      </div>
    );
  }

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#09090b]">
      <DesktopPluginSdkFrame plugin={plugin} className="h-full w-full flex-1 border-0 bg-transparent" />
    </div>
  );
}
