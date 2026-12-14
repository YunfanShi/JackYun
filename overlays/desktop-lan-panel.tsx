'use client';
import { useCallback, useEffect, useState } from 'react';
import { useLanguage } from '@/components/language-provider';
import { summonDesktopIsland } from '@/lib/desktop-live-activities';

type LanStatus = {
  running: boolean;
  port: number | null;
  pin: string | null;
  urls: string[];
  peerCount: number;
  music: {
    title: string;
    url?: string;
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
  const { lang } = useLanguage();
  const isEn = lang === 'en';
  const [status, setStatus] = useState<LanStatus | null>(null);
  const [trackTitle, setTrackTitle] = useState('');
  const [audioSource, setAudioSource] = useState('');
  const [positionSec, setPositionSec] = useState('0');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const info = await callLan<LanStatus>({ action: 'status' });
    setStatus(info);
  }, []);

  useEffect(() => {
    void refresh().catch((err: unknown) => setMessage(err instanceof Error ? err.message : (isEn ? 'Failed to read LAN status' : '读取局域网状态失败')));
  }, [refresh, isEn]);

  async function toggleServer() {
    if (!status) return;
    setBusy(true);
    setMessage('');
    try {
      const next = await callLan<LanStatus>({ action: status.running ? 'stop' : 'start' });
      setStatus(next);
      if (next.running) summonDesktopIsland();
      setMessage(
        next.running
          ? (isEn
            ? `LAN service started (port ${next.port}). Devices on the same Wi-Fi can join with the 6-digit PIN.`
            : `局域网协同服务已开启（端口 ${next.port}），同 Wi-Fi 设备输入 6 位配对码即可同步播放。`)
          : (isEn ? 'LAN service stopped.' : '局域网协同服务已安全关闭。'),
      );
    } catch (err) {
      setMessage(err instanceof Error ? err.message : (isEn ? 'Toggle failed' : '切换服务失败'));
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
      setMessage(isEn ? 'PIN rotated. Previous sessions disconnected.' : '已刷新 6 位配对码，旧连接已断开。');
    } catch (err) {
      setMessage(err instanceof Error ? err.message : (isEn ? 'Failed to rotate PIN' : '刷新配对码失败'));
    } finally {
      setBusy(false);
    }
  }

  async function broadcastMusic(playing: boolean) {
    setBusy(true);
    setMessage('');
    try {
      const src = audioSource.trim();
      const isLocalPath = src.startsWith('/');
      await callLan({
        action: 'broadcast',
        channel: 'music:sync',
        payload: {
          title: trackTitle.trim() || '桌面同步曲目',
          url: isLocalPath ? '' : src,
          localFilePath: isLocalPath ? src : '',
          playing,
          positionSec: Number(positionSec) || 0,
          playbackRate: 1,
        },
      });
      await refresh();
      if (playing) summonDesktopIsland();
      setMessage(playing ? (isEn ? 'Broadcasted sync play.' : '已向局域网内全部终端广播同步播放指令。') : (isEn ? 'Broadcasted sync pause.' : '已向局域网内全部终端广播同步暂停指令。'));
    } catch (err) {
      setMessage(err instanceof Error ? err.message : (isEn ? 'Broadcast failed' : '广播失败'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0 flex-1">
            <h3 className="text-sm font-semibold text-[var(--foreground)]">{isEn ? 'LAN Sync & Music Host' : '局域网协同与同步音乐主机'}</h3>
            <p className="mt-1 text-xs leading-5 text-[var(--muted-foreground)]">
              {isEn
                ? 'Off by default. Provides ms-level clock sync, local MP3/M4A streaming, and brute-force protected 6-digit PIN pairing over Wi-Fi.'
                : '默认关闭；开启后在同 Wi-Fi 下提供毫秒级时钟校准、本地 MP3/M4A 音频流同步播放与防爆破 6 位 PIN 校验。'}
            </p>
          </div>
          <div className="flex shrink-0 gap-2">
            <button
              type="button"
              disabled={busy || !status}
              onClick={() => void toggleServer()}
              className={`rounded-lg px-4 py-2 text-xs font-semibold transition-opacity hover:opacity-90 ${
                status?.running
                  ? 'border border-[var(--card-border)] bg-[var(--card)] text-[var(--foreground)]'
                  : 'bg-[var(--foreground)] text-[var(--background)]'
              }`}
            >
              {status?.running ? (isEn ? 'Stop LAN Host' : '关闭局域网服务') : (isEn ? 'Start LAN Host' : '开启局域网服务')}
            </button>
            {status?.running && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void rotatePin()}
                className="rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-3 py-2 text-xs text-[var(--foreground)]"
              >
                {isEn ? 'Rotate PIN' : '重置配对码'}
              </button>
            )}
          </div>
        </div>

        {status?.running && (
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-[var(--card-border)] bg-[var(--card)] p-4">
              <div className="text-[11px] text-[var(--muted-foreground)]">
                {isEn ? '6-Digit LAN PIN (locks after 5 wrong tries)' : '6 位局域网配对码（连续错 5 次自动锁定）'}
              </div>
              <div className="mt-1.5 font-mono text-2xl font-semibold tracking-[0.2em] text-[var(--foreground)]">{status.pin}</div>
              <div className="mt-1.5 text-xs text-[var(--muted-foreground)]">
                {isEn ? `Connected peers: ${status.peerCount}` : `当前已连接终端：${status.peerCount} 台`}
              </div>
            </div>
            <div className="rounded-xl border border-[var(--card-border)] bg-[var(--card)] p-4">
              <div className="text-[11px] text-[var(--muted-foreground)]">
                {isEn ? 'Open on phone / iPad browser' : '手机 / iPad 浏览器打开以下地址'}
              </div>
              <ul className="mt-2 space-y-1.5 text-xs">
                {status.urls.map((entryUrl) => (
                  <li key={entryUrl}>
                    <input
                      type="text"
                      readOnly
                      value={entryUrl}
                      onFocus={(e) => e.currentTarget.select()}
                      className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2.5 py-1.5 font-mono text-xs text-[var(--foreground)]"
                    />
                  </li>
                ))}
                {status.urls.length === 0 && (
                  <li className="text-[var(--muted-foreground)]">
                    {isEn ? `No active Wi-Fi LAN IP detected (port ${status.port})` : `未检测到活跃 Wi-Fi 局域网地址（端口 ${status.port}）`}
                  </li>
                )}
              </ul>
            </div>
          </div>
        )}
      </div>

      {status?.running && (
        <div className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-5">
          <h4 className="text-sm font-semibold text-[var(--foreground)]">{isEn ? 'Sync Audio Broadcast' : '同步音频广播'}</h4>
          <p className="mt-1 text-xs text-[var(--muted-foreground)]">
            {isEn
              ? <>Enter a local file path (e.g. <code>/Users/you/Music/song.mp3</code>) or HTTPS audio URL to stream in sync.</>
              : <>填写本机音频路径（如 <code>/Users/you/Music/song.mp3</code>）或 HTTPS 音频链接，手机端将直接播放并自动对齐进度。</>}
          </p>
          <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
            <input
              type="text"
              value={trackTitle}
              onChange={(e) => setTrackTitle(e.target.value)}
              placeholder={isEn ? 'Track title (e.g. Time - Hans Zimmer)' : '曲目名称（如：Time - Hans Zimmer）'}
              className="rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-3 py-2 text-xs text-[var(--foreground)]"
            />
            <input
              type="text"
              value={audioSource}
              onChange={(e) => setAudioSource(e.target.value)}
              placeholder={isEn ? 'Local MP3/M4A path or audio URL (optional)' : '本机 MP3/M4A 路径或音频 URL（可选）'}
              className="rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-3 py-2 text-xs text-[var(--foreground)]"
            />
          </div>
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <input
              type="number"
              min="0"
              step="0.5"
              value={positionSec}
              onChange={(e) => setPositionSec(e.target.value)}
              className="w-24 rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-3 py-1.5 text-xs text-[var(--foreground)]"
              placeholder={isEn ? 'Seconds' : '秒数'}
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => void broadcastMusic(true)}
              className="rounded-lg bg-[var(--foreground)] px-3.5 py-1.5 text-xs font-semibold text-[var(--background)]"
            >
              {isEn ? '▶ Sync Play' : '▶ 同步播放'}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void broadcastMusic(false)}
              className="rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-3.5 py-1.5 text-xs text-[var(--foreground)]"
            >
              {isEn ? '⏸ Sync Pause' : '⏸ 同步暂停'}
            </button>
          </div>
          {status.music && (
            <p className="mt-2.5 text-xs text-[var(--muted-foreground)]">
              当前广播：{status.music.playing ? '▶ 播放中' : '⏸ 已暂停'} · {status.music.title}（{status.music.positionSec}s）
            </p>
          )}
        </div>
      )}

      {message && <p role="status" className="text-xs text-[var(--foreground)]">{message}</p>}
    </div>
  );
}
