'use client';

import { useState } from 'react';
import { useLanguage } from '@/components/language-provider';

interface LocalAiServerInfo {
  id: string;
  name: string;
  port: number;
  online: boolean;
  models: string[];
}

export default function FloatGuidePage() {
  const { lang } = useLanguage();
  const isEn = lang === 'en';
  const [aiProbing, setAiProbing] = useState(false);
  const [aiServers, setAiServers] = useState<LocalAiServerInfo[] | null>(null);

  async function probeLocalAi() {
    setAiProbing(true);
    try {
      const res = await fetch('/__desktop/v1/local-ai/discover');
      const data = await res.json().catch(() => ({}));
      setAiServers(Array.isArray(data?.result?.servers) ? data.result.servers : []);
    } catch {
      setAiServers([]);
    } finally {
      setAiProbing(false);
    }
  }

  async function goMain(path: string) {
    await fetch('/__desktop/v1/windows', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'focus-main', path }),
    }).catch(() => {});
  }

  async function openTimetableFloat() {
    await fetch('/__desktop/v1/windows', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'open', preset: 'timetable' }),
    }).catch(() => {});
  }

  return (
    <div
      className="min-h-screen bg-[#09090b] p-5 text-[#f4f4f5]"
      style={{ backgroundColor: '#09090b', color: '#f4f4f5' }}
    >
      <div className="flex items-center gap-2">
        <span className="h-2 w-2 rounded-full bg-emerald-400" />
        <h1 className="text-sm font-semibold tracking-tight">
          {isEn ? 'Desktop Floating Guide & Permissions' : '桌面端悬浮引导与权限助手'}
        </h1>
      </div>
      <p className="mt-1 text-xs leading-5 text-zinc-400">
        {isEn
          ? 'This always-on-top window lets you follow setup steps while configuring System Settings, LM Studio, or your browser.'
          : '本窗口为独立置顶系统悬浮窗，你可以一边对照步骤打开系统设置、LM Studio 或浏览器，一边完成配置。'}
      </p>

      <div className="mt-4 space-y-3">
        <div className="rounded-xl border border-white/10 bg-[#121216] p-3.5">
          <div className="text-xs font-semibold text-white">
            {isEn ? '1. Configure Timetable & Focus Shield' : '1. 配置周课表与系统专注管控'}
          </div>
          <p className="mt-1 text-[11px] leading-5 text-zinc-400">
            {isEn
              ? 'Import your weekly timetable (ClassIsland JSON compatible) and enable auto keep-awake & app/URL blocking.'
              : '一键导入你的完整周课表（支持 ClassIsland JSON 互通），开启上课自动防休眠与软件/URL 拦截。'}
          </p>
          <div className="mt-2.5 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void goMain('/focus')}
              className="rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-zinc-950"
            >
              {isEn ? 'Open Focus Center' : '打开课表与专注中心'}
            </button>
            <button
              type="button"
              onClick={() => void openTimetableFloat()}
              className="rounded-lg border border-white/20 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:border-white/30"
            >
              {isEn ? 'Float Timetable' : '弹出悬浮课表岛'}
            </button>
          </div>
        </div>

        <div className="rounded-xl border border-white/10 bg-[#121216] p-3.5">
          <div className="text-xs font-semibold text-white">
            {isEn ? '2. Connect Local AI Models (Zero CORS)' : '2. 连接本机大模型（免配置 CORS）'}
          </div>
          <p className="mt-1 text-[11px] leading-5 text-zinc-400">
            {isEn
              ? 'Open LM Studio → Developer → Start Server (port 1234), or start Ollama, then click Detect below.'
              : '打开 LM Studio → 左侧开发者图标 → 点击「Start Server」（默认端口 1234），或启动 Ollama 后点击检测。'}
          </p>
          <div className="mt-2.5 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={aiProbing}
              onClick={() => void probeLocalAi()}
              className="rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-zinc-950 disabled:opacity-50"
            >
              {aiProbing ? (isEn ? 'Scanning…' : '检测中…') : (isEn ? 'Detect Local Models' : '一键检测本机模型')}
            </button>
            <button
              type="button"
              onClick={() => void goMain('/ai')}
              className="rounded-lg border border-white/20 px-3 py-1.5 text-xs font-medium text-zinc-200"
            >
              {isEn ? 'Open JackYun AI' : '打开 JackYun AI 工作台'}
            </button>
          </div>
          {aiServers && (
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {aiServers.map((s) => (
                <span
                  key={s.id}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10px] font-medium ${
                    s.online
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                      : 'border-white/10 text-zinc-500'
                  }`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${s.online ? 'bg-emerald-400' : 'bg-zinc-600'}`} />
                  <span>{s.name} :{s.port} {s.online ? `(${s.models.length})` : ''}</span>
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-white/10 bg-[#121216] p-3.5">
          <div className="text-xs font-semibold text-white">
            {isEn ? '3. Campus LAN Drop & Local Network Permission' : '3. 校园网跨设备传文件与本地网络权限'}
          </div>
          <p className="mt-1 text-[11px] leading-5 text-zinc-400">
            {isEn
              ? 'If school Wi-Fi blocks mDNS discovery, use LocalDrop direct IP or hotspot; allow macOS Local Network access when prompted.'
              : '若学校 Wi-Fi 禁用 mDNS 设备发现，请直接使用 LocalDrop 本机直连地址或手机热点；首次启用时允许 macOS「本地网络」权限。'}
          </p>
          <button
            type="button"
            onClick={() => void goMain('/plugins?tab=discover')}
            className="mt-2.5 rounded-lg border border-white/20 px-3 py-1.5 text-xs font-medium text-zinc-200"
          >
            {isEn ? 'Open Marketplace →' : '前往开放平台 →'}
          </button>
        </div>
      </div>
    </div>
  );
}
