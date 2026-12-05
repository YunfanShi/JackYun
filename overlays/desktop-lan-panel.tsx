'use client';
import { useCallback, useEffect, useState } from 'react';

type LanStatus = {
  running: boolean;
  port: number | null;
  pin: string | null;
  urls: string[];
  peerCount: number;
  music: {
    title: string;
    playing: boolean;
    positionSec: number;
    updatedAtMs: number;
  } | null;
  recentEvents: Array<{ id: string; channel: string; payload: unknown; serverTimeMs: number }>;
};

async function callLan<T>(body: object): Promise<T> {
  const response = await fetch('/__desktop/v1/lan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await response.json()) as { result?: T; error?: string };
  if (!response.ok || data.result === undefined) throw new Error(data.error || '局域网操作失败');
  return data.result;
}

export default function DesktopLanPanel() {
  const [status, setStatus] = useState<LanStatus | null>(null);
  const [trackTitle, setTrackTitle] = useState('');
  const [positionSec, setPositionSec] = useState('0');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const info = await callLan<LanStatus>({ action: 'status' });
    setStatus(info);
  }, []);

  useEffect(() => {
    void refresh().catch((err: unknown) => setMessage(err instanceof Error ? err.message : '读取局域网状态失败'));
  }, [refresh]);

  async function toggleServer() {
    if (!status) return;
    setBusy(true);
    setMessage('');
    try {
      const next = await callLan<LanStatus>({ action: status.running ? 'stop' : 'start' });
      setStatus(next);
      setMessage(
        next.running
          ? `局域网协同服务已开启（端口 ${next.port}），同 Wi-Fi 设备可输入 6 位配对码直连。`
          : '局域网协同服务已安全关闭。',
      );
    } catch (err) {
      setMessage(err instanceof Error ? err.message : '切换服务失败');
    } finally {
      setBusy(false);
    }
  }

  async function rotatePin() {
    setBusy(true);
    setMessage('');
    try {
      const next = await callLan<LanStatus>({ action: 'rotate-pin' });
      setStatus(next);
      setMessage('已刷新 6 位配对码，旧连接已断开。');
    } catch (err) {
      setMessage(err instanceof Error ? err.message : '刷新配对码失败');
    } finally {
      setBusy(false);
    }
  }

  async function broadcastMusic(playing: boolean) {
    setBusy(true);
    setMessage('');
    try {
      await callLan({
        action: 'broadcast',
        channel: 'music:sync',
        payload: {
          title: trackTitle.trim() || '桌面同步曲目',
          playing,
          positionSec: Number(positionSec) || 0,
          playbackRate: 1,
        },
      });
      await refresh();
      setMessage(playing ? '已向局域网内全部终端广播同步播放指令。' : '已向局域网内全部终端广播同步暂停指令。');
    } catch (err) {
      setMessage(err instanceof Error ? err.message : '广播失败');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-semibold text-[var(--foreground)]">局域网协同与同步音乐主机</h3>
            <p className="mt-1 text-xs text-[var(--muted-foreground)]">
              默认关闭；开启后在独立端口监听同 Wi-Fi 终端，支持毫秒级时钟校准、同步音乐播放与开放插件实时广播，无需云端服务器。
            </p>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy || !status}
              onClick={() => void toggleServer()}
              className={`rounded-lg px-3.5 py-2 text-xs font-medium transition-colors ${
                status?.running
                  ? 'border border-[var(--card-border)] text-[var(--foreground)]'
                  : 'bg-[#4285F4] text-white'
              }`}
            >
              {status?.running ? '关闭局域网服务' : '开启局域网服务'}
            </button>
            {status?.running && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void rotatePin()}
                className="rounded-lg border border-[var(--card-border)] px-3 py-2 text-xs"
              >
                重置配对码
              </button>
            )}
          </div>
        </div>

        {status?.running && (
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-[var(--card-border)] bg-[var(--card)] p-3">
              <div className="text-xs text-[var(--muted-foreground)]">6 位局域网配对码</div>
              <div className="mt-1 font-mono text-2xl font-bold tracking-widest text-[#4285F4]">{status.pin}</div>
              <div className="mt-1 text-xs text-[var(--muted-foreground)]">当前已连接终端：{status.peerCount} 台</div>
            </div>
            <div className="rounded-xl border border-[var(--card-border)] bg-[var(--card)] p-3">
              <div className="text-xs text-[var(--muted-foreground)]">同 Wi-Fi 设备浏览器打开以下地址</div>
              <ul className="mt-1.5 space-y-1.5 text-xs">
                {status.urls.map((entryUrl) => (
                  <li key={entryUrl}>
                    <input
                      type="text"
                      readOnly
                      value={entryUrl}
                      onFocus={(e) => e.currentTarget.select()}
                      className="w-full rounded border border-[var(--card-border)] bg-[var(--background)] px-2 py-1 font-mono text-xs text-[var(--foreground)]"
                    />
                  </li>
                ))}
                {status.urls.length === 0 && (
                  <li className="text-[var(--muted-foreground)]">未检测到活跃 Wi-Fi 局域网地址（端口 {status.port}）</li>
                )}
              </ul>
            </div>
          </div>
        )}
      </div>

      {status?.running && (
        <div className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-4">
          <h4 className="text-sm font-semibold text-[var(--foreground)]">同步音乐快速广播测试</h4>
          <p className="mt-1 text-xs text-[var(--muted-foreground)]">
            可在此直接测试局域网同步播放，或在“扩展与更新”中安装运行 <code>lan-music-sync</code> 等自定义局域网插件。
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <input
              type="text"
              value={trackTitle}
              onChange={(e) => setTrackTitle(e.target.value)}
              placeholder="曲目名称（如：Time - Hans Zimmer）"
              className="flex-1 rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-3 py-1.5 text-xs text-[var(--foreground)]"
            />
            <input
              type="number"
              min="0"
              step="0.5"
              value={positionSec}
              onChange={(e) => setPositionSec(e.target.value)}
              className="w-24 rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-3 py-1.5 text-xs text-[var(--foreground)]"
              placeholder="秒数"
            />
            <button type="button" disabled={busy} onClick={() => void broadcastMusic(true)} className="rounded-lg bg-[#34A853] px-3 py-1.5 text-xs font-medium text-white">
              ▶ 同步播放
            </button>
            <button type="button" disabled={busy} onClick={() => void broadcastMusic(false)} className="rounded-lg border border-[var(--card-border)] px-3 py-1.5 text-xs">
              ⏸ 同步暂停
            </button>
          </div>
          {status.music && (
            <p className="mt-2 text-xs text-[var(--muted-foreground)]">
              当前广播状态：{status.music.playing ? '▶ 播放中' : '⏸ 已暂停'} · {status.music.title}（{status.music.positionSec}s）
            </p>
          )}
        </div>
      )}

      {message && <p role="status" className="text-sm text-[var(--foreground)]">{message}</p>}
    </div>
  );
}
