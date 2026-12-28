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

type LanHostClient = {
  id: string;
  ip: string;
  device: string;
  lastSeenAt: number;
};

type LanHostStatus = {
  running: boolean;
  encrypted?: boolean;
  transport?: 'https' | 'http' | null;
  port: number | null;
  pin: string | null;
  hostName: string;
  version: string;
  urls: string[];
  mdnsUrl: string | null;
  bonjourActive: boolean;
  qrJoinUrl: string | null;
  qrSvgDataUrl: string | null;
  qrTokenExpiresAt: number;
  clientCount: number;
  clients: LanHostClient[];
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

async function callLanHost<T>(body: object): Promise<T> {
  const response = await fetch('/__desktop/v1/lan-host', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await response.json()) as { result?: T; error?: string };
  if (!response.ok || data.result === undefined) throw new Error(data.error || '局域网主机操作失败');
  return data.result;
}

export default function DesktopLanPanel() {
  const { lang } = useLanguage();
  const isEn = lang === 'en';
  const [status, setStatus] = useState<LanStatus | null>(null);
  const [hostStatus, setHostStatus] = useState<LanHostStatus | null>(null);
  const [hostBusy, setHostBusy] = useState(false);
  const [hostMsg, setHostMsg] = useState('');
  const [copiedText, setCopiedText] = useState('');
  const [trackTitle, setTrackTitle] = useState('');
  const [audioSource, setAudioSource] = useState('');
  const [positionSec, setPositionSec] = useState('0');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const [info, hostInfo] = await Promise.all([
      callLan<LanStatus>({ action: 'status' }),
      callLanHost<LanHostStatus>({ action: 'status' }).catch(() => null),
    ]);
    setStatus(info);
    if (hostInfo) setHostStatus(hostInfo);
  }, []);

  async function toggleLanHost() {
    if (!hostStatus) return;
    setHostBusy(true);
    setHostMsg('');
    try {
      const next = await callLanHost<LanHostStatus>({ action: hostStatus.running ? 'stop' : 'start' });
      setHostStatus(next);
      setHostMsg(
        next.running
          ? (isEn
            ? `Full-featured LAN Host running on port ${next.port} (Bonjour _jackyun._tcp active).`
            : `全功能局域网主机已开启（端口 ${next.port}），同 Wi-Fi 手机/平板浏览器或 Android 端可直接访问。`)
          : (isEn ? 'LAN Host stopped and all remote sessions closed.' : '全功能局域网主机已关闭，全部远程会话已断开。'),
      );
    } catch (err) {
      setHostMsg(err instanceof Error ? err.message : (isEn ? 'LAN Host toggle failed' : '切换局域网主机失败'));
    } finally {
      setHostBusy(false);
    }
  }

  async function rotateHostPin() {
    setHostBusy(true);
    setHostMsg('');
    try {
      const next = await callLanHost<LanHostStatus>({ action: 'rotate-pin' });
      setHostStatus(next);
      setHostMsg(isEn ? 'Host PIN rotated and all remote clients disconnected.' : '已刷新 6 位主机配对码并踢出所有已连设备。');
    } catch (err) {
      setHostMsg(err instanceof Error ? err.message : (isEn ? 'Rotate PIN failed' : '刷新配对码失败'));
    } finally {
      setHostBusy(false);
    }
  }

  async function revokeHostClient(clientId: string) {
    setHostBusy(true);
    setHostMsg('');
    try {
      const next = await callLanHost<LanHostStatus>({ action: 'revoke-client', clientId });
      setHostStatus(next);
      setHostMsg(isEn ? 'Device access revoked; pairing is required again.' : '已撤销该设备的连接权限，再次使用需要配对。');
    } catch (err) {
      setHostMsg(err instanceof Error ? err.message : '撤销设备失败');
    } finally { setHostBusy(false); }
  }

  async function refreshHostQr() {
    setHostBusy(true);
    try {
      const next = await callLanHost<LanHostStatus>({ action: 'refresh-qr' });
      setHostStatus(next);
      setHostMsg(isEn ? 'QR code refreshed (valid 15 min).' : '已刷新免密扫码二维码（有效期 15 分钟）。');
    } catch (err) {
      setHostMsg(err instanceof Error ? err.message : (isEn ? 'Failed to refresh QR' : '刷新二维码失败'));
    } finally {
      setHostBusy(false);
    }
  }

  async function copyQuick(value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedText(label);
      window.setTimeout(() => setCopiedText(''), 1800);
    } catch {}
  }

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
      {/* Full-Featured LAN Host Gateway Card */}
      <div className="rounded-2xl border border-[var(--card-border)] bg-[var(--background)] p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`inline-block h-2.5 w-2.5 rounded-full ${hostStatus?.running ? 'bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.7)]' : 'bg-zinc-500'}`} />
              <h3 className="text-sm font-semibold text-[var(--foreground)]">
                {isEn ? 'Full-Featured LAN Host (Phone / iPad / Android)' : '局域网全功能 JackYun 主机（手机 / 平板 / Android 直连）'}
              </h3>
              {hostStatus?.bonjourActive && (
                <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-400">
                  Bonjour _jackyun._tcp
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-[var(--muted-foreground)]">
              {isEn
                ? 'Expose your Mac JackYun workspace (SQLite CUE, Notes, Tasks, Local AI, Music) over local Wi-Fi with 6-digit PIN auth & native-API isolation.'
                : '将 Mac 本机完整工作台（课表、CUE、笔记、本地 AI、音乐）安全共享至同一 Wi-Fi，默认关闭，支持 6 位配对码鉴权、Bonjour 自动发现与原生敏感接口隔离。'}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {hostStatus?.running && (
              <button
                type="button"
                disabled={hostBusy}
                onClick={() => void rotateHostPin()}
                className="rounded-full border border-[var(--card-border)] bg-[var(--card)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] hover:opacity-90 disabled:opacity-50"
              >
                {isEn ? 'Rotate PIN / Kick All' : '刷新配对码并踢出'}
              </button>
            )}
            <button
              type="button"
              disabled={hostBusy || !hostStatus}
              onClick={() => void toggleLanHost()}
              className={`rounded-full px-4 py-1.5 text-xs font-semibold transition-all disabled:opacity-50 ${
                hostStatus?.running
                  ? 'bg-rose-500/20 text-rose-300 ring-1 ring-rose-500/40 hover:bg-rose-500/30'
                  : 'bg-[var(--foreground)] text-[var(--background)] hover:opacity-90'
              }`}
            >
              {hostStatus?.running ? (isEn ? 'Stop LAN Host' : '关闭局域网主机') : (isEn ? 'Start LAN Host' : '开启局域网主机')}
            </button>
          </div>
        </div>

        {hostStatus?.running && (
          <div className="mt-4 grid gap-3 sm:grid-cols-12">
            {/* Offline Scannable QR Code Card */}
            {hostStatus.qrSvgDataUrl && (
              <div className="flex flex-col items-center justify-center rounded-xl border border-[var(--card-border)] bg-[var(--card)] p-3 sm:col-span-4">
                <div className="rounded-xl bg-white p-2 shadow-md">
                  <img
                    src={hostStatus.qrSvgDataUrl}
                    alt={isEn ? 'Scan to join JackYun LAN Host' : '扫码直连 JackYun 局域网主机'}
                    className="h-32 w-32 block"
                  />
                </div>
                <div className="mt-2 text-center text-[11px] font-medium text-[var(--foreground)]">
                  {isEn ? 'Scan to Join (No PIN Needed)' : '手机/平板扫码免密直连'}
                </div>
                <button
                  type="button"
                  disabled={hostBusy}
                  onClick={() => void refreshHostQr()}
                  className="mt-1 rounded-full border border-[var(--card-border)] px-2.5 py-0.5 text-[10px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] disabled:opacity-50"
                >
                  {isEn ? 'Refresh QR (15m)' : '刷新二维码 (15分钟有效)'}
                </button>
              </div>
            )}

            <div className={`flex flex-col gap-3 ${hostStatus.qrSvgDataUrl ? 'sm:col-span-8' : 'sm:col-span-12'}`}>
              <div className="rounded-xl border border-[var(--card-border)] bg-[var(--card)] p-3">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
                  {isEn ? '6-Digit PIN' : '6 位访问配对码'}
                </div>
                <div className="mt-1 flex items-center justify-between gap-2">
                  <span className="font-mono text-lg font-bold tracking-[0.18em] text-[var(--foreground)]">
                    {hostStatus.pin}
                  </span>
                  <button
                    type="button"
                    onClick={() => void copyQuick(hostStatus.pin || '', 'pin')}
                    className="rounded-full border border-[var(--card-border)] px-2.5 py-0.5 text-[10px] text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                  >
                    {copiedText === 'pin' ? (isEn ? 'Copied' : '已复制') : (isEn ? 'Copy' : '复制')}
                  </button>
                </div>
                <div className="mt-1 text-[10px] text-[var(--muted-foreground)]">
                  {isEn ? `Connected devices: ${hostStatus.clientCount}` : `当前已连设备：${hostStatus.clientCount} 台`}
                </div>
              </div>

              <div className="rounded-xl border border-[var(--card-border)] bg-[var(--card)] p-3">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
                  {isEn ? 'LAN Access URLs (Same Wi-Fi)' : '局域网访问地址（同 Wi-Fi 浏览器直接打开）'}
                </div>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {hostStatus.urls.map((u) => (
                    <button
                      key={u}
                      type="button"
                      onClick={() => void copyQuick(u, u)}
                      className="inline-flex items-center gap-1.5 rounded-full border border-[var(--card-border)] bg-[var(--background)] px-2.5 py-1 font-mono text-[11px] text-[var(--foreground)] hover:border-sky-400/50"
                    >
                      <span>{u}</span>
                      <span className="text-[10px] text-sky-400">{copiedText === u ? '✓' : (isEn ? 'Copy' : '复制')}</span>
                    </button>
                  ))}
                  {hostStatus.mdnsUrl && (
                    <button
                      type="button"
                      onClick={() => void copyQuick(hostStatus.mdnsUrl || '', 'mdns')}
                      className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 font-mono text-[11px] text-emerald-300"
                    >
                      <span>{hostStatus.mdnsUrl}</span>
                      <span className="text-[10px]">{copiedText === 'mdns' ? '✓' : 'mDNS'}</span>
                    </button>
                  )}
                </div>
                {hostStatus.qrJoinUrl && (
                  <div className="mt-2 flex items-center justify-between gap-2 text-[11px]">
                    <span className="truncate text-[var(--muted-foreground)]">
                      {isEn ? 'One-click passwordless join link (15 min):' : '15 分钟免输密码快捷直连链接：'}
                    </span>
                    <button
                      type="button"
                      onClick={() => void copyQuick(hostStatus.qrJoinUrl || '', 'join')}
                      className="shrink-0 rounded-full bg-sky-500/20 px-2.5 py-0.5 text-[10px] font-medium text-sky-300 hover:bg-sky-500/30"
                    >
                      {copiedText === 'join' ? (isEn ? 'Copied ✓' : '已复制链接 ✓') : (isEn ? 'Copy Join Link' : '复制免密直连链接')}
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {hostStatus?.running && (
          <div className="mt-3 space-y-3">
            <div className={`rounded-xl border p-3 text-xs ${hostStatus.encrypted ? 'border-emerald-500/25 text-emerald-400' : 'border-amber-500/25 text-amber-300'}`}>
              {hostStatus.encrypted
                ? (isEn ? 'HTTPS enabled — clients must trust the configured certificate.' : 'HTTPS 已启用，设备必须信任配置的证书。')
                : (isEn ? 'HTTP connection is not encrypted. Use only a trusted Wi-Fi or hotspot.' : '当前 HTTP 传输未加密，请仅在可信 Wi-Fi 或个人热点使用。')}
            </div>
            <div className="rounded-xl border border-[var(--card-border)] bg-[var(--card)] p-3">
              <h4 className="text-xs font-semibold">{isEn ? 'Paired devices' : '已配对设备'}</h4>
              {!hostStatus.clients.length ? <p className="mt-2 text-xs text-[var(--muted-foreground)]">{isEn ? 'No paired devices' : '暂无已配对设备'}</p> :
                <ul className="mt-2 divide-y divide-[var(--card-border)]">
                  {hostStatus.clients.map(client => <li className="flex items-center justify-between gap-2 py-2" key={client.id}>
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium">{client.device} · {client.ip}</p>
                      <p className="text-[10px] text-[var(--muted-foreground)]">{isEn ? 'Last activity: ' : '最近活动：'}{new Date(client.lastSeenAt).toLocaleString()}</p>
                    </div>
                    <button type="button" disabled={hostBusy} onClick={() => void revokeHostClient(client.id)} className="shrink-0 rounded-lg border border-[var(--card-border)] px-2 py-1 text-xs text-red-400 disabled:opacity-50">
                      {isEn ? 'Revoke' : '撤销信任'}
                    </button>
                  </li>)}
                </ul>}
            </div>
          </div>
        )}
        {hostMsg && (
          <div className="mt-3 text-xs text-emerald-400">{hostMsg}</div>
        )}
      </div>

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
