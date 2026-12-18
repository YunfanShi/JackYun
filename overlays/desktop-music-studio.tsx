'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLanguage } from '@/components/language-provider';

type StudioTab = 'now-playing' | 'sync' | 'local';
type ActiveView = 'now-playing' | 'local';
type StageStyle = 'cover' | 'vinyl';
type RepeatMode = 'list' | 'one' | 'shuffle';
type LyricSize = 'sm' | 'md' | 'lg';
type LyricAlign = 'left' | 'center';
type LyricProviderPref = 'auto' | 'kugou' | 'netease' | 'lrclib';
type LibraryDrawerTab = 'history' | 'favorites' | 'local';
type LocalFilter = 'all' | 'frequent' | 'instrumental' | 'unfinished';

interface TrackRecord {
  key: string;
  title: string;
  artist: string;
  album: string;
  player: string;
  playedAt: number;
  artwork?: string;
  localTrackId?: string;
}

interface SoundscapeLevels {
  rain: number;
  brown: number;
  pink: number;
  gamma40: number;
}

const EQ_BANDS = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const;
const EQ_LABELS = ['32', '64', '125', '250', '500', '1K', '2K', '4K', '8K', '16K'] as const;
const EQ_PRESETS: Record<string, { labelZh: string; labelEn: string; gains: number[] }> = {
  flat: { labelZh: '平直', labelEn: 'Flat', gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  bass: { labelZh: '低音增强', labelEn: 'Bass', gains: [6, 5, 3, 1, 0, 0, 1, 1, 2, 2] },
  vocal: { labelZh: '人声清晰', labelEn: 'Vocal', gains: [-2, -1, 0, 2, 4, 4, 3, 1, 0, -1] },
  study: { labelZh: '学习专注', labelEn: 'Study', gains: [-2, -1, 1, 2, 1, 0, -1, -1, -2, -2] },
  cinema: { labelZh: '影院空间', labelEn: 'Cinema', gains: [5, 4, 2, 0, -1, 0, 2, 3, 4, 3] },
  night: { labelZh: '深夜柔和', labelEn: 'Late Night', gains: [-3, -2, 0, 1, 1, 0, -2, -3, -4, -4] },
};

interface LyricLine {
  timeSec: number;
  text: string;
  translation?: string;
}

interface LyricsSnapshot {
  active: boolean;
  running: boolean;
  playing: boolean;
  playbackRate?: number;
  source: string;
  player?: 'netease' | 'kugou' | string;
  provider?: string;
  synced?: boolean;
  syncedTimeline?: boolean;
  elapsedSec?: number;
  durationSec?: number;
  track: {
    songId: string;
    title: string;
    artist: string;
    album: string;
  } | null;
  lines: LyricLine[];
  currentIndex: number;
  fetchedAtMs?: number;
}

interface LanSnapshot {
  running?: boolean;
  url?: string;
  neteaseBridge?: boolean;
}

interface LocalTrack {
  id: string;
  name: string;
  artist?: string;
  album?: string;
  ext?: string;
  folder?: string;
  url: string;
  coverUrl?: string;
  hasLrc?: boolean;
  persisted?: boolean;
  sizeBytes: number;
  playCount: number;
  lastPositionSec: number;
  durationSec: number;
}

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

/** Extract 3 rich ambient colors from album artwork dataUrl for Apple Music / Cider mesh backdrop. */
function extractPaletteFromImage(url: string): Promise<[string, string, string]> {
  return new Promise((resolve) => {
    const fallback: [string, string, string] = ['#4c1d95', '#9f1239', '#0f172a'];
    if (!url) return resolve(fallback);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 24;
        canvas.height = 24;
        const ctx = canvas.getContext('2d');
        if (!ctx) return resolve(fallback);
        ctx.drawImage(img, 0, 0, 24, 24);
        const data = ctx.getImageData(0, 0, 24, 24).data;
        const sample = (sx: number, sy: number) => {
          let r = 0, g = 0, b = 0, n = 0;
          for (let y = sy; y < sy + 8; y += 1) {
            for (let x = sx; x < sx + 8; x += 1) {
              const i = (y * 24 + x) * 4;
              r += data[i];
              g += data[i + 1];
              b += data[i + 2];
              n += 1;
            }
          }
          // Slightly boost saturation & cap brightness so white lyrics always pop
          const avgR = Math.min(210, Math.max(24, Math.round(r / n)));
          const avgG = Math.min(210, Math.max(24, Math.round(g / n)));
          const avgB = Math.min(210, Math.max(24, Math.round(b / n)));
          return `rgb(${avgR}, ${avgG}, ${avgB})`;
        };
        resolve([sample(2, 2), sample(14, 4), sample(6, 14)]);
      } catch {
        resolve(fallback);
      }
    };
    img.onerror = () => resolve(fallback);
    img.src = url;
  });
}

export default function DesktopMusicStudio({
  initialTab = 'now-playing',
}: {
  initialTab?: StudioTab;
}) {
  const { lang } = useLanguage();
  const isEn = lang === 'en';

  const [view, setView] = useState<ActiveView>(initialTab === 'local' ? 'local' : 'now-playing');
  const [syncMode, setSyncMode] = useState<boolean>(initialTab === 'sync');
  const [syncDrawerOpen, setSyncDrawerOpen] = useState<boolean>(initialTab === 'sync');
  const [stageStyle, setStageStyle] = useState<StageStyle>('vinyl');
  const [immersive, setImmersive] = useState(false);
  const [screensaverMode, setScreensaverMode] = useState(false);
  const [clockText, setClockText] = useState('');
  const [lyricsHovered, setLyricsHovered] = useState(false);
  const [lyricSize, setLyricSize] = useState<LyricSize>('md');

  const [snapshot, setSnapshot] = useState<LyricsSnapshot | null>(null);
  const [fetchedAt, setFetchedAt] = useState(() => Date.now());
  const [tickNow, setTickNow] = useState(() => Date.now());
  const [artworkUrl, setArtworkUrl] = useState('');
  const [palette, setPalette] = useState<[string, string, string]>(['#3b0764', '#881337', '#0c4a6e']);
  const lastArtworkKeyRef = useRef('');

  const [showTranslation, setShowTranslation] = useState(true);
  const [lyricAlign, setLyricAlign] = useState<LyricAlign>('left');
  const [lyricProviderPref, setLyricProviderPref] = useState<LyricProviderPref>('auto');
  const [offsetMs, setOffsetMs] = useState(0);
  const [trackOffsets, setTrackOffsets] = useState<Record<string, number>>({});
  const [history, setHistory] = useState<TrackRecord[]>([]);
  const [favorites, setFavorites] = useState<TrackRecord[]>([]);
  const [showLibraryDrawer, setShowLibraryDrawer] = useState(false);
  const [libraryTab, setLibraryTab] = useState<LibraryDrawerTab>('history');
  const [librarySearch, setLibrarySearch] = useState('');
  const [prevVolume, setPrevVolume] = useState<number>(50);
  const [showSettingsPop, setShowSettingsPop] = useState(false);
  const [showEqPanel, setShowEqPanel] = useState(false);
  const [cmdBusy, setCmdBusy] = useState('');
  const [toast, setToast] = useState('');
  const [volume, setVolume] = useState<number | null>(null);
  const volumeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [sleepEndAt, setSleepEndAt] = useState<number | null>(null);
  const [sleepAfterTrack, setSleepAfterTrack] = useState(false);
  const sleepTrackKeyRef = useRef('');

  // LAN Sync bridge state
  const [lan, setLan] = useState<LanSnapshot | null>(null);
  const [lanBusy, setLanBusy] = useState(false);

  // Local audio player + Persistent Folders + Lyrics + A-B Loop + Speed + 10-Band EQ
  const [localFolders, setLocalFolders] = useState<string[]>([]);
  const [localSuggestions, setLocalSuggestions] = useState<string[]>([]);
  const [localScanning, setLocalScanning] = useState(false);
  const [localTracks, setLocalTracks] = useState<LocalTrack[]>([]);
  const [activeLocalId, setActiveLocalId] = useState('');
  const [localPlaying, setLocalPlaying] = useState(false);
  const [localTime, setLocalTime] = useState(0);
  const [localDuration, setLocalDuration] = useState(0);
  const [localLyrics, setLocalLyrics] = useState<LyricLine[]>([]);
  const [localLyricProvider, setLocalLyricProvider] = useState<string>('none');
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1);
  const [loopA, setLoopA] = useState<number | null>(null);
  const [loopB, setLoopB] = useState<number | null>(null);
  const [localSearch, setLocalSearch] = useState('');
  const [localFilter, setLocalFilter] = useState<LocalFilter>('all');
  const [repeatMode, setRepeatMode] = useState<RepeatMode>('list');
  const [draggingFiles, setDraggingFiles] = useState(false);
  const [eqPreset, setEqPreset] = useState<string>('flat');
  const [eqGains, setEqGains] = useState<number[]>(() => [...EQ_PRESETS.flat.gains]);
  const [loudnessNorm, setLoudnessNorm] = useState<boolean>(true);
  const [crossfadeSec, setCrossfadeSec] = useState<number>(2);

  const localAudioRef = useRef<HTMLAudioElement | null>(null);
  const spectrumCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const audioAnalyserRef = useRef<AnalyserNode | null>(null);
  const eqFiltersRef = useRef<BiquadFilterNode[]>([]);
  const compressorRef = useRef<DynamicsCompressorNode | null>(null);
  const masterGainRef = useRef<GainNode | null>(null);
  const audioSourceConnectedRef = useRef(false);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  // 4-Track Study Soundscape Mixer (Rain / Deep Waves / Pink Noise / 40Hz Gamma Focus)
  const [soundscape, setSoundscape] = useState<SoundscapeLevels>({ rain: 0, brown: 0, pink: 0, gamma40: 0 });
  const soundscapeCtxRef = useRef<AudioContext | null>(null);
  const soundscapeGainsRef = useRef<Record<keyof SoundscapeLevels, GainNode | null>>({
    rain: null,
    brown: null,
    pink: null,
    gamma40: null,
  });
  const anySoundscapeOn = soundscape.rain > 0 || soundscape.brown > 0 || soundscape.pink > 0 || soundscape.gamma40 > 0;

  const activeLyricRef = useRef<HTMLButtonElement | null>(null);

  const showToastMsg = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((cur) => (cur === msg ? '' : cur));
    }, 2200);
  }, []);

  // Poll live NetEase / Kugou playback + lyrics
  const pollNowPlaying = useCallback(async () => {
    try {
      const t0 = Date.now();
      const res = await fetch('/__desktop/v1/lyrics', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as { result?: LyricsSnapshot };
      const next = data.result ?? null;
      const t1 = Date.now();
      setSnapshot(next);
      setFetchedAt(Math.round((t0 + t1) / 2));
      setTickNow(t1);
    } catch {
      // keep last good state
    }
  }, []);

  useEffect(() => {
    void pollNowPlaying();
    const id = window.setInterval(() => {
      if (!document.hidden) void pollNowPlaying();
    }, 1000);
    return () => window.clearInterval(id);
  }, [pollNowPlaying]);

  useEffect(() => {
    if (!snapshot?.active || !snapshot.playing) return;
    const id = window.setInterval(() => setTickNow(Date.now()), 200);
    return () => window.clearInterval(id);
  }, [snapshot?.active, snapshot?.playing]);

  // Fetch cached album artwork & extract dynamic mesh colors once per track
  const trackKey = snapshot?.track
    ? `${snapshot.player || ''}::${snapshot.track.songId || ''}::${snapshot.track.title}::${snapshot.track.artist}`
    : '';
  useEffect(() => {
    if (!trackKey) {
      lastArtworkKeyRef.current = '';
      setArtworkUrl('');
      setPalette(['#3b0764', '#881337', '#0c4a6e']);
      return;
    }
    if (trackKey === lastArtworkKeyRef.current) return;
    lastArtworkKeyRef.current = trackKey;
    void (async () => {
      try {
        const res = await fetch('/__desktop/v1/lyrics', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'get-artwork', trackKey, player: snapshot?.player || '' }),
        });
        if (!res.ok) return;
        const data = (await res.json()) as { result?: { artworkUrl?: string } };
        const url = data.result?.artworkUrl || '';
        setArtworkUrl(url);
        const colors = await extractPaletteFromImage(url);
        setPalette(colors);
      } catch {
        setArtworkUrl('');
      }
    })();
  }, [trackKey, snapshot?.player]);

  // Fetch initial macOS system volume & LAN status
  useEffect(() => {
    void (async () => {
      try {
        const [vRes, lRes] = await Promise.all([
          fetch('/__desktop/v1/lyrics', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'get-volume' }),
          }).catch(() => null),
          fetch('/__desktop/v1/lan', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'status' }),
          }).catch(() => null),
        ]);
        if (vRes?.ok) {
          const vd = (await vRes.json()) as { result?: { volume?: number | null } };
          if (typeof vd.result?.volume === 'number') setVolume(vd.result.volume);
        }
        if (lRes?.ok) {
          const ld = (await lRes.json()) as { result?: LanSnapshot };
          if (ld.result) setLan(ld.result);
        }
      } catch {
        // ignore
      }
    })();
  }, []);

  // Load persisted EQ / audio prefs
  useEffect(() => {
    try {
      const raw = localStorage.getItem('jackyun_music_audio_prefs_v1');
      if (!raw) return;
      const parsed = JSON.parse(raw) as {
        eqPreset?: string;
        eqGains?: number[];
        loudnessNorm?: boolean;
        crossfadeSec?: number;
        lyricSize?: LyricSize;
      };
      if (typeof parsed.eqPreset === 'string') setEqPreset(parsed.eqPreset);
      if (Array.isArray(parsed.eqGains) && parsed.eqGains.length === 10) setEqGains(parsed.eqGains);
      if (typeof parsed.loudnessNorm === 'boolean') setLoudnessNorm(parsed.loudnessNorm);
      if (typeof parsed.crossfadeSec === 'number') setCrossfadeSec(parsed.crossfadeSec);
      if (parsed.lyricSize === 'sm' || parsed.lyricSize === 'md' || parsed.lyricSize === 'lg') setLyricSize(parsed.lyricSize);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(
        'jackyun_music_audio_prefs_v1',
        JSON.stringify({ eqPreset, eqGains, loudnessNorm, crossfadeSec, lyricSize }),
      );
    } catch {
      // ignore
    }
  }, [eqPreset, eqGains, loudnessNorm, crossfadeSec, lyricSize]);

  // Sleep timer auto-pause (timed with 5s local fade-out)
  useEffect(() => {
    if (!sleepEndAt) return;
    const id = window.setInterval(() => {
      const leftMs = sleepEndAt - Date.now();
      if (leftMs <= 5000 && leftMs > 0 && masterGainRef.current && audioCtxRef.current) {
        masterGainRef.current.gain.setTargetAtTime(Math.max(0.02, leftMs / 5000), audioCtxRef.current.currentTime, 0.2);
      }
      if (leftMs <= 0) {
        setSleepEndAt(null);
        void fetch('/__desktop/v1/lyrics', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'control', command: 'pause' }),
        });
        if (localAudioRef.current) localAudioRef.current.pause();
        if (masterGainRef.current && audioCtxRef.current) {
          masterGainRef.current.gain.setTargetAtTime(1, audioCtxRef.current.currentTime, 0.1);
        }
        setSoundscape({ rain: 0, brown: 0, pink: 0, gamma40: 0 });
        showToastMsg(isEn ? 'Sleep timer ended · Playback paused' : '睡眠定时已到 · 已自动暂停');
      }
    }, 500);
    return () => window.clearInterval(id);
  }, [sleepEndAt, isEn, showToastMsg]);

  // Sleep after current track finishes (for NetEase / Kugou)
  useEffect(() => {
    if (!sleepAfterTrack) return;
    if (!sleepTrackKeyRef.current && trackKey) {
      sleepTrackKeyRef.current = trackKey;
      return;
    }
    if (sleepTrackKeyRef.current && trackKey && trackKey !== sleepTrackKeyRef.current) {
      setSleepAfterTrack(false);
      sleepTrackKeyRef.current = '';
      void fetch('/__desktop/v1/lyrics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'control', command: 'pause' }),
      });
      setSoundscape({ rain: 0, brown: 0, pink: 0, gamma40: 0 });
      showToastMsg(isEn ? 'Track finished · Sleep paused' : '本首已播完 · 已自动暂停');
    }
  }, [sleepAfterTrack, trackKey, isEn, showToastMsg]);

  const live = useMemo(() => {
    if (!snapshot?.active || !snapshot.track) {
      return { elapsedSec: 0, durationSec: 0, activeIndex: -1, lines: [] as LyricLine[] };
    }
    const base = Number.isFinite(snapshot.elapsedSec) ? Number(snapshot.elapsedSec) : 0;
    const rate = snapshot.playing ? (snapshot.playbackRate || 1) : 0;
    const delta = snapshot.playing && snapshot.syncedTimeline ? Math.max(0, (tickNow - fetchedAt) / 1000) * rate : 0;
    const dur = Number.isFinite(snapshot.durationSec) ? Number(snapshot.durationSec) : 0;
    const raw = Math.max(0, base + delta + offsetMs / 1000);
    const elapsedSec = dur > 0 ? (snapshot.playing && raw > dur ? raw % dur : Math.min(dur, raw)) : raw;
    const lines = Array.isArray(snapshot.lines) ? snapshot.lines : [];
    let activeIndex = -1;
    for (let i = 0; i < lines.length; i += 1) {
      if (lines[i].timeSec <= elapsedSec + 0.15) activeIndex = i;
      else break;
    }
    return { elapsedSec, durationSec: dur, activeIndex, lines };
  }, [snapshot, tickNow, fetchedAt, offsetMs]);

  useEffect(() => {
    if (view !== 'now-playing') return;
    activeLyricRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [live.activeIndex, view]);

  const sendControl = useCallback(async (command: 'prev' | 'playpause' | 'next') => {
    if (cmdBusy) return;
    setCmdBusy(command);
    try {
      await fetch('/__desktop/v1/lyrics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'control', command }),
      });
      window.setTimeout(() => void pollNowPlaying(), 220);
      window.setTimeout(() => void pollNowPlaying(), 850);
    } finally {
      setCmdBusy('');
    }
  }, [cmdBusy, pollNowPlaying]);

  const handleSeek = useCallback(async (positionSec: number) => {
    try {
      await fetch('/__desktop/v1/lyrics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'seek', positionSec }),
      });
      window.setTimeout(() => void pollNowPlaying(), 200);
    } catch {
      // ignore
    }
  }, [pollNowPlaying]);

  // Keyboard shortcuts (Space = play/pause, V = vinyl/cover, F = immersive, S = sync mode, E = EQ, L = translation, Arrows = seek/skip)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return;
      if (e.code === 'Space' && view === 'now-playing') {
        e.preventDefault();
        void sendControl('playpause');
      } else if (e.key === 'v' || e.key === 'V') {
        setStageStyle((s) => (s === 'vinyl' ? 'cover' : 'vinyl'));
      } else if (e.key === 'f' || e.key === 'F') {
        setImmersive((v) => !v);
      } else if (e.key === 's' || e.key === 'S') {
        setSyncMode((v) => {
          const next = !v;
          if (!next) setSyncDrawerOpen(false);
          showToastMsg(next ? (isEn ? 'Sync mode enabled' : '已开启同步模式') : (isEn ? 'Sync mode off' : '已关闭同步模式'));
          return next;
        });
      } else if (e.key === 'e' || e.key === 'E') {
        setShowEqPanel((v) => !v);
      } else if (e.key === 'm' || e.key === 'M') {
        setScreensaverMode((v) => !v);
      } else if (e.key === 'l' || e.key === 'L') {
        setShowTranslation((v) => !v);
      } else if (e.key === 'Escape' && (screensaverMode || immersive || showEqPanel || syncDrawerOpen || showLibraryDrawer)) {
        if (screensaverMode) setScreensaverMode(false);
        else if (showEqPanel) setShowEqPanel(false);
        else if (syncDrawerOpen) setSyncDrawerOpen(false);
        else if (showLibraryDrawer) setShowLibraryDrawer(false);
        else setImmersive(false);
      } else if (e.key === 'ArrowRight' && view === 'now-playing') {
        if (e.metaKey || e.ctrlKey || e.shiftKey) {
          e.preventDefault();
          void sendControl('next');
        } else if (live.durationSec > 0) {
          e.preventDefault();
          void handleSeek(Math.min(live.durationSec - 1, live.elapsedSec + 5));
        }
      } else if (e.key === 'ArrowLeft' && view === 'now-playing') {
        if (e.metaKey || e.ctrlKey || e.shiftKey) {
          e.preventDefault();
          void sendControl('prev');
        } else if (live.durationSec > 0) {
          e.preventDefault();
          void handleSeek(Math.max(0, live.elapsedSec - 5));
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [view, immersive, showEqPanel, syncDrawerOpen, isEn, showToastMsg, sendControl, handleSeek, live.durationSec, live.elapsedSec]);

  const handleVolumeChange = useCallback((nextVol: number) => {
    setVolume(nextVol);
    if (volumeTimerRef.current) clearTimeout(volumeTimerRef.current);
    volumeTimerRef.current = setTimeout(() => {
      void fetch('/__desktop/v1/lyrics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'set-volume', volume: nextVol }),
      });
    }, 80);
  }, []);

  const handleOpenApp = useCallback(async (player: 'netease' | 'kugou') => {
    await fetch('/__desktop/v1/lyrics', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'open-app', player }),
    });
    showToastMsg(
      player === 'kugou'
        ? (isEn ? 'Opened Kugou Music' : '已唤起酷狗音乐')
        : (isEn ? 'Opened NetEase Cloud Music' : '已唤起网易云音乐'),
    );
  }, [isEn, showToastMsg]);

  const handleRefreshLyrics = useCallback(async () => {
    await fetch('/__desktop/v1/lyrics', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'clear-cache' }),
    });
    lastArtworkKeyRef.current = '';
    await pollNowPlaying();
    showToastMsg(isEn ? 'Lyrics & artwork rematched' : '已重新匹配歌词与封面');
  }, [pollNowPlaying, isEn, showToastMsg]);

  const handleOpenFloatingIsland = useCallback(async () => {
    await fetch('/__desktop/v1/windows', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'open',
        id: 'float-timetable',
        title: 'JackYun · 课表灵动岛',
        path: '/float/timetable',
        width: 396,
        height: 66,
        alwaysOnTop: true,
        visibleOnAllWorkspaces: true,
        resizable: false,
        decorations: false,
        position: 'top-center',
      }),
    });
    showToastMsg(isEn ? 'Floating Island opened' : '已呼出顶部灵动岛悬浮歌词');
  }, [isEn, showToastMsg]);

  const handleToggleLanBridge = useCallback(async () => {
    if (lanBusy) return;
    setLanBusy(true);
    try {
      const action = lan?.neteaseBridge ? 'netease-bridge-stop' : 'netease-bridge-start';
      const res = await fetch('/__desktop/v1/lan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      if (res.ok) {
        const data = (await res.json()) as { result?: LanSnapshot };
        if (data.result) setLan(data.result);
        showToastMsg(
          data.result?.neteaseBridge
            ? (isEn ? 'LAN broadcast started' : '已开启局域网音乐同步广播')
            : (isEn ? 'LAN broadcast stopped' : '已停止局域网音乐同步广播'),
        );
      }
    } finally {
      setLanBusy(false);
    }
  }, [lanBusy, lan?.neteaseBridge, isEn, showToastMsg]);

  // Live clock for Minimalist Screensaver Mode
  useEffect(() => {
    if (!screensaverMode) return;
    const fmt = () => {
      const d = new Date();
      setClockText(`${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`);
    };
    fmt();
    const id = window.setInterval(fmt, 10000);
    return () => window.clearInterval(id);
  }, [screensaverMode]);

  // Persistent Local Music Library hydration & folder management
  const applyLocalLibraryPayload = useCallback((res: {
    folders?: string[];
    suggestions?: string[];
    tracks?: Array<{
      id: string;
      title: string;
      artist?: string;
      album?: string;
      ext?: string;
      folder?: string;
      sizeBytes: number;
      hasCover?: boolean;
      hasLrc?: boolean;
    }>;
  }) => {
    if (Array.isArray(res.folders)) setLocalFolders(res.folders);
    if (Array.isArray(res.suggestions)) setLocalSuggestions(res.suggestions);
    if (Array.isArray(res.tracks)) {
      const persisted: LocalTrack[] = res.tracks.map((t) => ({
        id: t.id,
        name: t.title,
        artist: t.artist || '',
        album: t.album || '',
        ext: t.ext || '',
        folder: t.folder || '',
        url: `/__desktop/v1/local-music?action=stream&id=${encodeURIComponent(t.id)}`,
        coverUrl: t.hasCover ? `/__desktop/v1/local-music?action=cover&id=${encodeURIComponent(t.id)}` : '',
        hasLrc: Boolean(t.hasLrc),
        persisted: true,
        sizeBytes: t.sizeBytes || 0,
        playCount: 0,
        lastPositionSec: 0,
        durationSec: 0,
      }));
      setLocalTracks((prev) => {
        const tempOnly = prev.filter((item) => !item.persisted);
        const playMeta = new Map(prev.map((item) => [item.id, item]));
        const merged = persisted.map((item) => {
          const old = playMeta.get(item.id);
          return old ? { ...item, playCount: old.playCount, lastPositionSec: old.lastPositionSec, durationSec: old.durationSec } : item;
        });
        return [...merged, ...tempOnly];
      });
    }
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch('/__desktop/v1/local-music', { cache: 'no-store' });
        if (!res.ok) return;
        const data = (await res.json()) as { result?: Parameters<typeof applyLocalLibraryPayload>[0] };
        if (data.result) applyLocalLibraryPayload(data.result);
      } catch {
        // ignore
      }
    })();
  }, [applyLocalLibraryPayload]);

  const handlePickLocalFolder = useCallback(async () => {
    setLocalScanning(true);
    try {
      const res = await fetch('/__desktop/v1/local-music', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'pick-folder' }),
      });
      if (res.ok) {
        const data = (await res.json()) as { result?: Parameters<typeof applyLocalLibraryPayload>[0] & { cancelled?: boolean } };
        if (data.result && !data.result.cancelled) {
          applyLocalLibraryPayload(data.result);
          showToastMsg(isEn ? `Scanned ${data.result.tracks?.length || 0} local tracks` : `已扫描并记住文件夹 · 共 ${data.result.tracks?.length || 0} 首`);
        }
      }
    } finally {
      setLocalScanning(false);
    }
  }, [applyLocalLibraryPayload, isEn, showToastMsg]);

  const handleAddLocalFolder = useCallback(async (folderPath: string) => {
    setLocalScanning(true);
    try {
      const res = await fetch('/__desktop/v1/local-music', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'add-folder', path: folderPath }),
      });
      if (res.ok) {
        const data = (await res.json()) as { result?: Parameters<typeof applyLocalLibraryPayload>[0] };
        if (data.result) {
          applyLocalLibraryPayload(data.result);
          showToastMsg(isEn ? `Added folder · ${data.result.tracks?.length || 0} tracks` : `已添加音乐目录 · 共 ${data.result.tracks?.length || 0} 首`);
        }
      }
    } finally {
      setLocalScanning(false);
    }
  }, [applyLocalLibraryPayload, isEn, showToastMsg]);

  const handleRemoveLocalFolder = useCallback(async (folderPath: string) => {
    setLocalScanning(true);
    try {
      const res = await fetch('/__desktop/v1/local-music', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'remove-folder', path: folderPath }),
      });
      if (res.ok) {
        const data = (await res.json()) as { result?: Parameters<typeof applyLocalLibraryPayload>[0] };
        if (data.result) applyLocalLibraryPayload(data.result);
      }
    } finally {
      setLocalScanning(false);
    }
  }, [applyLocalLibraryPayload]);

  const handleRescanLocal = useCallback(async () => {
    setLocalScanning(true);
    try {
      const res = await fetch('/__desktop/v1/local-music', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'rescan' }),
      });
      if (res.ok) {
        const data = (await res.json()) as { result?: Parameters<typeof applyLocalLibraryPayload>[0] };
        if (data.result) {
          applyLocalLibraryPayload(data.result);
          showToastMsg(isEn ? `Rescanned ${data.result.tracks?.length || 0} tracks` : `重新扫描完成 · 共 ${data.result.tracks?.length || 0} 首`);
        }
      }
    } finally {
      setLocalScanning(false);
    }
  }, [applyLocalLibraryPayload, isEn, showToastMsg]);

  // 4-Track Web Audio Study Soundscape Mixer (Rain / Deep Waves / Pink Noise / 40Hz Gamma)
  useEffect(() => {
    if (!anySoundscapeOn) {
      if (soundscapeCtxRef.current) {
        void soundscapeCtxRef.current.close().catch(() => {});
        soundscapeCtxRef.current = null;
        soundscapeGainsRef.current = { rain: null, brown: null, pink: null, gamma40: null };
      }
      return;
    }
    if (!soundscapeCtxRef.current) {
      try {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const ctx = new AudioCtx();
        const bufferSize = 2 * ctx.sampleRate;

        const makeNoiseBuf = (kind: 'pink' | 'brown') => {
          const buf = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
          const out = buf.getChannelData(0);
          let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, lastOut = 0;
          for (let i = 0; i < bufferSize; i += 1) {
            const w = Math.random() * 2 - 1;
            if (kind === 'brown') {
              out[i] = (lastOut + 0.02 * w) / 1.02;
              lastOut = out[i];
              out[i] *= 2.8;
            } else {
              b0 = 0.99886 * b0 + w * 0.0555179;
              b1 = 0.99332 * b1 + w * 0.0750759;
              b2 = 0.96900 * b2 + w * 0.1538520;
              b3 = 0.86650 * b3 + w * 0.3104856;
              b4 = 0.55000 * b4 + w * 0.5329522;
              b5 = -0.7616 * b5 - w * 0.0168980;
              out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.06;
              b6 = w * 0.115926;
            }
          }
          return buf;
        };

        const pinkBuf = makeNoiseBuf('pink');
        const brownBuf = makeNoiseBuf('brown');

        const attachNoise = (buf: AudioBuffer, filterType: BiquadFilterType, freq: number) => {
          const src = ctx.createBufferSource();
          src.buffer = buf;
          src.loop = true;
          const filter = ctx.createBiquadFilter();
          filter.type = filterType;
          filter.frequency.value = freq;
          const gain = ctx.createGain();
          gain.gain.value = 0;
          src.connect(filter);
          filter.connect(gain);
          gain.connect(ctx.destination);
          src.start();
          return gain;
        };

        const rainGain = attachNoise(pinkBuf, 'bandpass', 1150);
        const brownGain = attachNoise(brownBuf, 'lowpass', 340);
        const pinkGain = attachNoise(pinkBuf, 'lowpass', 820);

        // Soft 40Hz Gamma pulse modulated on warm 200Hz carrier
        const carrier = ctx.createOscillator();
        carrier.type = 'sine';
        carrier.frequency.value = 200;
        const lfo = ctx.createOscillator();
        lfo.type = 'sine';
        lfo.frequency.value = 40;
        const lfoGain = ctx.createGain();
        lfoGain.gain.value = 0.45;
        const modGain = ctx.createGain();
        modGain.gain.value = 0.55;
        const gammaGain = ctx.createGain();
        gammaGain.gain.value = 0;
        lfo.connect(lfoGain);
        lfoGain.connect(modGain.gain);
        carrier.connect(modGain);
        modGain.connect(gammaGain);
        gammaGain.connect(ctx.destination);
        carrier.start();
        lfo.start();

        soundscapeCtxRef.current = ctx;
        soundscapeGainsRef.current = { rain: rainGain, brown: brownGain, pink: pinkGain, gamma40: gammaGain };
      } catch {
        // ignore
      }
    }
    const ctx = soundscapeCtxRef.current;
    if (!ctx) return;
    if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
    const g = soundscapeGainsRef.current;
    if (g.rain) g.rain.gain.setTargetAtTime((soundscape.rain / 100) * 0.35, ctx.currentTime, 0.08);
    if (g.brown) g.brown.gain.setTargetAtTime((soundscape.brown / 100) * 0.35, ctx.currentTime, 0.08);
    if (g.pink) g.pink.gain.setTargetAtTime((soundscape.pink / 100) * 0.32, ctx.currentTime, 0.08);
    if (g.gamma40) g.gamma40.gain.setTargetAtTime((soundscape.gamma40 / 100) * 0.07, ctx.currentTime, 0.08);
  }, [anySoundscapeOn, soundscape]);

  useEffect(() => {
    return () => {
      if (soundscapeCtxRef.current) {
        void soundscapeCtxRef.current.close().catch(() => {});
        soundscapeCtxRef.current = null;
      }
    };
  }, []);

  // Sync live 10-Band EQ gains & Loudness Compressor parameters
  useEffect(() => {
    eqFiltersRef.current.forEach((filter, idx) => {
      filter.gain.value = eqGains[idx] ?? 0;
    });
  }, [eqGains]);

  useEffect(() => {
    const comp = compressorRef.current;
    if (!comp) return;
    if (loudnessNorm) {
      comp.threshold.value = -18;
      comp.knee.value = 18;
      comp.ratio.value = 4;
      comp.attack.value = 0.005;
      comp.release.value = 0.25;
    } else {
      comp.threshold.value = 0;
      comp.ratio.value = 1;
    }
  }, [loudnessNorm]);

  // Real-time Web Audio 10-Band EQ + Compressor + Gain + Spectrum Visualizer for local audio
  useEffect(() => {
    if (view !== 'local' || !localPlaying) return;
    const audioEl = localAudioRef.current;
    const canvas = spectrumCanvasRef.current;
    if (!audioEl || !canvas) return;
    if (!audioSourceConnectedRef.current) {
      try {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const ctx = new AudioCtx();
        const src = ctx.createMediaElementSource(audioEl);
        const filters = EQ_BANDS.map((freq, idx) => {
          const f = ctx.createBiquadFilter();
          f.type = idx === 0 ? 'lowshelf' : idx === EQ_BANDS.length - 1 ? 'highshelf' : 'peaking';
          f.frequency.value = freq;
          f.Q.value = 1.4;
          f.gain.value = eqGains[idx] ?? 0;
          return f;
        });
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = loudnessNorm ? -18 : 0;
        comp.ratio.value = loudnessNorm ? 4 : 1;
        const masterGain = ctx.createGain();
        masterGain.gain.value = 1;
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 64;

        let node: AudioNode = src;
        for (const f of filters) {
          node.connect(f);
          node = f;
        }
        node.connect(comp);
        comp.connect(masterGain);
        masterGain.connect(analyser);
        analyser.connect(ctx.destination);

        audioCtxRef.current = ctx;
        eqFiltersRef.current = filters;
        compressorRef.current = comp;
        masterGainRef.current = masterGain;
        audioAnalyserRef.current = analyser;
        audioSourceConnectedRef.current = true;
      } catch {
        // ignore if already connected
      }
    }
    if (audioCtxRef.current?.state === 'suspended') {
      void audioCtxRef.current.resume().catch(() => {});
    }
    const analyser = audioAnalyserRef.current;
    const ctx2d = canvas.getContext('2d');
    if (!analyser || !ctx2d) return;
    const dataArr = new Uint8Array(analyser.frequencyBinCount);
    let rafId = 0;
    const draw = () => {
      rafId = window.requestAnimationFrame(draw);
      analyser.getByteFrequencyData(dataArr);
      const w = canvas.width;
      const h = canvas.height;
      ctx2d.clearRect(0, 0, w, h);
      const bars = 28;
      const gap = 4;
      const barW = (w - gap * (bars - 1)) / bars;
      for (let i = 0; i < bars; i += 1) {
        const val = dataArr[i] / 255;
        const barH = Math.max(4, val * h * 0.92);
        const x = i * (barW + gap);
        const y = h - barH;
        const grad = ctx2d.createLinearGradient(x, y, x, h);
        grad.addColorStop(0, 'rgba(255,255,255,0.92)');
        grad.addColorStop(1, 'rgba(244,63,94,0.45)');
        ctx2d.fillStyle = grad;
        ctx2d.beginPath();
        ctx2d.roundRect(x, y, barW, barH, 4);
        ctx2d.fill();
      }
    };
    draw();
    return () => window.cancelAnimationFrame(rafId);
  }, [view, localPlaying, eqGains, loudnessNorm]);

  const selectLocalTrack = useCallback((nextId: string) => {
    if (crossfadeSec > 0 && masterGainRef.current && audioCtxRef.current && localPlaying && nextId !== activeLocalId) {
      const ctx = audioCtxRef.current;
      const gain = masterGainRef.current.gain;
      const fadeOut = Math.min(0.6, crossfadeSec * 0.25);
      gain.cancelScheduledValues(ctx.currentTime);
      gain.setValueAtTime(gain.value, ctx.currentTime);
      gain.linearRampToValueAtTime(0.02, ctx.currentTime + fadeOut);
      window.setTimeout(() => {
        setActiveLocalId(nextId);
        gain.cancelScheduledValues(ctx.currentTime);
        gain.setValueAtTime(0.02, ctx.currentTime);
        gain.linearRampToValueAtTime(1, ctx.currentTime + Math.min(crossfadeSec, 4));
      }, Math.round(fadeOut * 1000));
    } else {
      setActiveLocalId(nextId);
    }
    setLocalTracks((prev) =>
      prev.map((t) => (t.id === nextId ? { ...t, playCount: t.playCount + 1 } : t)),
    );
  }, [crossfadeSec, localPlaying, activeLocalId]);

  const handleLocalFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const added: LocalTrack[] = [];
    for (const file of Array.from(files)) {
      if (!file.type.startsWith('audio/') && !/\.(mp3|flac|m4a|wav|ogg|aac)$/i.test(file.name)) continue;
      const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || '';
      const folder = rel.includes('/') ? rel.split('/')[0] : undefined;
      added.push({
        id: `loc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: file.name.replace(/\.[^.]+$/, ''),
        folder,
        url: URL.createObjectURL(file),
        sizeBytes: file.size,
        playCount: 0,
        lastPositionSec: 0,
        durationSec: 0,
      });
    }
    if (added.length > 0) {
      setLocalTracks((prev) => [...prev, ...added]);
      if (!activeLocalId) selectLocalTrack(added[0].id);
      showToastMsg(isEn ? `Added ${added.length} local track(s)` : `已导入 ${added.length} 首本地音频`);
    }
  };

  const handleLocalEnded = () => {
    if (sleepAfterTrack) {
      setSleepAfterTrack(false);
      setLocalPlaying(false);
      showToastMsg(isEn ? 'Track finished · Sleep paused' : '本首已播完 · 已自动暂停');
      return;
    }
    if (localTracks.length === 0) return;
    const idx = localTracks.findIndex((t) => t.id === activeLocalId);
    if (repeatMode === 'one' && localAudioRef.current) {
      localAudioRef.current.currentTime = 0;
      void localAudioRef.current.play();
      return;
    }
    if (repeatMode === 'shuffle') {
      const next = localTracks[Math.floor(Math.random() * localTracks.length)];
      if (next) selectLocalTrack(next.id);
      return;
    }
    const next = localTracks[(idx + 1) % localTracks.length];
    if (next) selectLocalTrack(next.id);
  };

  const filteredLocalTracks = useMemo(() => {
    const q = localSearch.trim().toLowerCase();
    return localTracks.filter((t) => {
      if (q && !t.name.toLowerCase().includes(q) && !(t.folder || '').toLowerCase().includes(q)) return false;
      if (localFilter === 'frequent') return t.playCount > 0;
      if (localFilter === 'instrumental') return /piano|lofi|lo-fi|ambient|study|ost|纯音乐|轻音乐|钢琴|伴奏|instrumental/i.test(t.name);
      if (localFilter === 'unfinished') return t.lastPositionSec > 10 && t.durationSec > 0 && t.lastPositionSec < t.durationSec - 15;
      return true;
    }).sort((a, b) => (localFilter === 'frequent' ? b.playCount - a.playCount : 0));
  }, [localTracks, localSearch, localFilter]);

  // Load persisted history, favorites, and per-track lyric offsets
  useEffect(() => {
    try {
      const h = JSON.parse(localStorage.getItem('jackyun_music_history_v1') || '[]') as TrackRecord[];
      if (Array.isArray(h)) setHistory(h.slice(0, 80));
      const f = JSON.parse(localStorage.getItem('jackyun_music_favorites_v1') || '[]') as TrackRecord[];
      if (Array.isArray(f)) setFavorites(f);
      const o = JSON.parse(localStorage.getItem('jackyun_music_offsets_v1') || '{}') as Record<string, number>;
      if (o && typeof o === 'object') setTrackOffsets(o);
    } catch {
      // ignore
    }
  }, []);

  // Restore saved per-track lyric offset & record track into play history
  const trackSimpleKey = snapshot?.track
    ? `${snapshot.track.title.trim().toLowerCase()}::${(snapshot.track.artist || '').trim().toLowerCase()}`
    : '';
  useEffect(() => {
    if (!trackSimpleKey || !snapshot?.track) return;
    setOffsetMs(trackOffsets[trackSimpleKey] ?? 0);
    setLyricProviderPref('auto');
    setHistory((prev) => {
      const rec: TrackRecord = {
        key: trackSimpleKey,
        title: snapshot.track!.title,
        artist: snapshot.track!.artist || '',
        album: snapshot.track!.album || '',
        player: snapshot.player || '',
        playedAt: Date.now(),
      };
      const next = [rec, ...prev.filter((item) => item.key !== trackSimpleKey)].slice(0, 80);
      try {
        localStorage.setItem('jackyun_music_history_v1', JSON.stringify(next));
      } catch {}
      return next;
    });
  }, [trackSimpleKey, snapshot?.player]); // eslint-disable-line react-hooks/exhaustive-deps

  const adjustOffset = useCallback((deltaMs: number | 'reset') => {
    setOffsetMs((cur) => {
      const next = deltaMs === 'reset' ? 0 : Math.max(-5000, Math.min(5000, cur + deltaMs));
      if (trackSimpleKey) {
        setTrackOffsets((prev) => {
          const updated = { ...prev, [trackSimpleKey]: next };
          try {
            localStorage.setItem('jackyun_music_offsets_v1', JSON.stringify(updated));
          } catch {}
          return updated;
        });
      }
      return next;
    });
  }, [trackSimpleKey]);

  const isCurrentFavorite = Boolean(trackSimpleKey && favorites.some((f) => f.key === trackSimpleKey));

  const toggleFavorite = useCallback((target?: TrackRecord) => {
    const rec: TrackRecord | null = target || (snapshot?.track && trackSimpleKey
      ? {
          key: trackSimpleKey,
          title: snapshot.track.title,
          artist: snapshot.track.artist || '',
          album: snapshot.track.album || '',
          player: snapshot.player || '',
          playedAt: Date.now(),
        }
      : null);
    if (!rec) return;
    setFavorites((prev) => {
      const exists = prev.some((item) => item.key === rec.key);
      const next = exists ? prev.filter((item) => item.key !== rec.key) : [rec, ...prev];
      try {
        localStorage.setItem('jackyun_music_favorites_v1', JSON.stringify(next));
      } catch {}
      showToastMsg(exists ? (isEn ? 'Removed from Favorites' : '已取消收藏') : (isEn ? 'Added to Favorites ♥' : '已收藏到我喜欢的音乐 ♥'));
      return next;
    });
  }, [snapshot, trackSimpleKey, isEn, showToastMsg]);

  const activeLocalTrack = localTracks.find((t) => t.id === activeLocalId) || null;
  const usingLocalInDock = Boolean(activeLocalTrack && (localPlaying || !snapshot?.active));

  const handleSwitchProvider = useCallback(async (prov: LyricProviderPref) => {
    setLyricProviderPref(prov);
    const labelMap: Record<LyricProviderPref, string> = {
      auto: isEn ? 'Auto' : '自动',
      kugou: isEn ? 'Kugou' : '酷狗',
      netease: isEn ? 'NetEase' : '网易云',
      lrclib: 'LRCLIB',
    };
    try {
      if (usingLocalInDock && activeLocalTrack) {
        const res = await fetch('/__desktop/v1/lyrics', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'lookup',
            provider: prov,
            title: activeLocalTrack.name,
            artist: activeLocalTrack.artist || '',
            durationSec: activeLocalTrack.durationSec || 0,
            forceRefresh: true,
          }),
        });
        if (res.ok) {
          const data = (await res.json()) as { result?: { lines?: LyricLine[]; provider?: string } };
          setLocalLyrics(Array.isArray(data.result?.lines) ? data.result!.lines : []);
          setLocalLyricProvider(data.result?.provider || 'none');
        }
        showToastMsg(isEn ? `Lyric source: ${labelMap[prov]}` : `已切换歌词源：${labelMap[prov]}`);
        return;
      }
      if (!snapshot?.track) return;
      const res = await fetch('/__desktop/v1/lyrics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'switch-provider',
          provider: prov,
          title: snapshot.track.title,
          artist: snapshot.track.artist || '',
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as { result?: LyricsSnapshot };
        if (data.result) {
          setSnapshot(data.result);
          setFetchedAt(Date.now());
          setTickNow(Date.now());
        }
      }
      showToastMsg(isEn ? `Lyric source: ${labelMap[prov]}` : `已切换歌词源：${labelMap[prov]}`);
    } catch {
      // ignore
    }
  }, [usingLocalInDock, activeLocalTrack, snapshot?.track, isEn, showToastMsg]);

  const handleCopyLyrics = useCallback(async () => {
    const srcLines = usingLocalInDock ? localLyrics : live.lines;
    if (srcLines.length === 0) return;
    const text = srcLines.map((l) => (l.translation && showTranslation ? `${l.text}\n${l.translation}` : l.text)).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      showToastMsg(isEn ? 'Copied full lyrics' : '已复制整首歌词');
    } catch {
      // ignore
    }
  }, [usingLocalInDock, localLyrics, live.lines, showTranslation, isEn, showToastMsg]);

  // Sync playbackSpeed (pitch-preserved) to local <audio>
  useEffect(() => {
    const el = localAudioRef.current as (HTMLAudioElement & { preservesPitch?: boolean; webkitPreservesPitch?: boolean }) | null;
    if (!el) return;
    el.playbackRate = playbackSpeed;
    if ('preservesPitch' in el) el.preservesPitch = true;
    if ('webkitPreservesPitch' in el) el.webkitPreservesPitch = true;
  }, [playbackSpeed, activeLocalId]);

  // Reset A-B loop & record local track into history + fetch local lyrics & cover palette
  useEffect(() => {
    setLoopA(null);
    setLoopB(null);
    if (!activeLocalTrack) {
      setLocalLyrics([]);
      setLocalLyricProvider('none');
      return;
    }
    const localKey = `local::${activeLocalTrack.id}`;
    setHistory((prev) => {
      const rec: TrackRecord = {
        key: localKey,
        title: activeLocalTrack.name,
        artist: activeLocalTrack.artist || activeLocalTrack.folder || '',
        album: activeLocalTrack.album || '',
        player: 'local',
        playedAt: Date.now(),
        localTrackId: activeLocalTrack.id,
      };
      const next = [rec, ...prev.filter((item) => item.key !== localKey)].slice(0, 80);
      try { localStorage.setItem('jackyun_music_history_v1', JSON.stringify(next)); } catch {}
      return next;
    });

    if (activeLocalTrack.coverUrl) {
      void extractPaletteFromImage(activeLocalTrack.coverUrl).then((colors) => {
        if (usingLocalInDock) setPalette(colors);
      });
    }

    let cancelled = false;
    void (async () => {
      try {
        if (activeLocalTrack.persisted && activeLocalTrack.hasLrc) {
          const lrcRes = await fetch(`/__desktop/v1/local-music?action=lrc&id=${encodeURIComponent(activeLocalTrack.id)}`);
          if (lrcRes.ok) {
            const ld = (await lrcRes.json()) as { result?: { lines?: LyricLine[]; provider?: string } };
            if (!cancelled && ld.result?.lines && ld.result.lines.length > 0) {
              setLocalLyrics(ld.result.lines);
              setLocalLyricProvider('local-lrc');
              return;
            }
          }
        }
        const res = await fetch('/__desktop/v1/lyrics', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'lookup',
            title: activeLocalTrack.name,
            artist: activeLocalTrack.artist || '',
            durationSec: activeLocalTrack.durationSec || 0,
            provider: lyricProviderPref,
          }),
        });
        if (res.ok && !cancelled) {
          const data = (await res.json()) as { result?: { lines?: LyricLine[]; provider?: string } };
          setLocalLyrics(Array.isArray(data.result?.lines) ? data.result!.lines : []);
          setLocalLyricProvider(data.result?.provider || 'none');
        }
      } catch {
        if (!cancelled) {
          setLocalLyrics([]);
          setLocalLyricProvider('none');
        }
      }
    })();
    return () => { cancelled = true; };
  }, [activeLocalTrack?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const localActiveLyricIndex = useMemo(() => {
    if (!localLyrics.length) return -1;
    const t = Math.max(0, localTime + offsetMs / 1000);
    let idx = -1;
    for (let i = 0; i < localLyrics.length; i += 1) {
      if (localLyrics[i].timeSec <= t + 0.15) idx = i;
      else break;
    }
    return idx;
  }, [localLyrics, localTime, offsetMs]);

  useEffect(() => {
    if (view !== 'now-playing' || !usingLocalInDock) return;
    activeLyricRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [localActiveLyricIndex, view, usingLocalInDock]);

  const stageCoverUrl = usingLocalInDock ? (activeLocalTrack?.coverUrl || '') : artworkUrl;
  const stageTitle = usingLocalInDock ? activeLocalTrack!.name : (snapshot?.track?.title || (isEn ? 'Ready to Play' : '等待音乐播放'));
  const stageSubtitle = usingLocalInDock
    ? [activeLocalTrack!.artist, activeLocalTrack!.album, activeLocalTrack!.ext].filter(Boolean).join(' — ') || (isEn ? 'Local Lossless Library' : '本机无损曲库')
    : snapshot?.track
      ? [snapshot.track.artist, snapshot.track.album].filter(Boolean).join(' — ')
      : (isEn ? 'Play in NetEase / Kugou, or pick a local track' : '在网易云/酷狗播放，或在「本机曲库」点播本地音乐');
  const stagePlaying = usingLocalInDock ? localPlaying : Boolean(snapshot?.playing);
  const stageLines = usingLocalInDock ? localLyrics : live.lines;
  const stageActiveIndex = usingLocalInDock ? localActiveLyricIndex : live.activeIndex;
  const stageProvider = usingLocalInDock ? localLyricProvider : (snapshot?.provider || 'none');
  const stageHasTrack = Boolean(usingLocalInDock ? activeLocalTrack : snapshot?.track);

  const dockTitle = usingLocalInDock ? activeLocalTrack!.name : (snapshot?.track?.title || (isEn ? 'Not Playing' : '未在播放'));
  const dockArtist = usingLocalInDock
    ? (activeLocalTrack!.artist || activeLocalTrack!.folder || (isEn ? 'Local Library' : '本机无损曲库'))
    : (snapshot?.track?.artist || '');
  const dockElapsed = usingLocalInDock ? localTime : live.elapsedSec;
  const dockDuration = usingLocalInDock ? localDuration : live.durationSec;
  const dockPlaying = stagePlaying;

  const handleDockPlayPause = useCallback(() => {
    if (usingLocalInDock && localAudioRef.current) {
      if (localAudioRef.current.paused) void localAudioRef.current.play();
      else localAudioRef.current.pause();
      return;
    }
    void sendControl('playpause');
  }, [usingLocalInDock, sendControl]);

  const handleDockSkip = useCallback((dir: 'prev' | 'next') => {
    if (usingLocalInDock && localTracks.length > 0) {
      const idx = localTracks.findIndex((t) => t.id === activeLocalId);
      const nextIdx = dir === 'next' ? (idx + 1) % localTracks.length : (idx - 1 + localTracks.length) % localTracks.length;
      if (localTracks[nextIdx]) selectLocalTrack(localTracks[nextIdx].id);
      return;
    }
    void sendControl(dir);
  }, [usingLocalInDock, localTracks, activeLocalId, selectLocalTrack, sendControl]);

  const handleDockSeek = useCallback((sec: number) => {
    if (usingLocalInDock && localAudioRef.current) {
      localAudioRef.current.currentTime = sec;
      setLocalTime(sec);
      return;
    }
    void handleSeek(sec);
  }, [usingLocalInDock, handleSeek]);

  const playerLabel =
    snapshot?.player === 'kugou'
      ? (isEn ? 'Kugou Music' : '酷狗音乐')
      : snapshot?.player === 'netease'
        ? (isEn ? 'NetEase Music' : '网易云音乐')
        : (isEn ? 'Desktop Player' : '本机播放器');
  const playerAccent = snapshot?.player === 'kugou' ? '#38bdf8' : '#f43f5e';
  const progressPct = dockDuration > 0 ? Math.min(100, (dockElapsed / dockDuration) * 100) : 0;
  const sleepLeftMin = sleepEndAt ? Math.max(1, Math.ceil((sleepEndAt - Date.now()) / 60000)) : null;

  return (
    <div
      className={`${
        immersive
          ? 'fixed inset-0 z-50 m-0 h-[100dvh] w-[100vw]'
          : 'relative -m-3 sm:-m-6 lg:-m-8 h-[calc(100dvh-64px)] w-[calc(100%+1.5rem)] sm:w-[calc(100%+3rem)] lg:w-[calc(100%+4rem)]'
      } flex flex-col overflow-hidden bg-[#09090d] text-white select-none`}
      style={{ fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", sans-serif' }}
    >
      <style>{`
        @keyframes jy-vinyl-spin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
        @keyframes jy-mesh-drift-a {
          0%, 100% { transform: translate(0%, 0%) scale(1); }
          50% { transform: translate(8%, -6%) scale(1.12); }
        }
        @keyframes jy-mesh-drift-b {
          0%, 100% { transform: translate(0%, 0%) scale(1.06); }
          50% { transform: translate(-7%, 8%) scale(0.96); }
        }
        .jy-vinyl-disc {
          animation: jy-vinyl-spin 22s linear infinite;
        }
        .jy-mesh-a { animation: jy-mesh-drift-a 18s ease-in-out infinite; }
        .jy-mesh-b { animation: jy-mesh-drift-b 24s ease-in-out infinite; }
        .jy-lyrics-mask {
          -webkit-mask-image: linear-gradient(180deg, transparent 0%, #000 13%, #000 84%, transparent 100%);
          mask-image: linear-gradient(180deg, transparent 0%, #000 13%, #000 84%, transparent 100%);
        }
        .jy-lyrics-scroll::-webkit-scrollbar { display: none; }
      `}</style>

      {/* Dynamic Fluid Mesh Ambient Backdrop (Apple Music / Cider style) */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
        <div
          className="jy-mesh-a absolute -left-24 -top-24 h-[520px] w-[520px] rounded-full opacity-55 blur-[110px] transition-colors duration-1000"
          style={{ backgroundColor: palette[0] }}
        />
        <div
          className="jy-mesh-b absolute -bottom-28 right-[-80px] h-[560px] w-[560px] rounded-full opacity-50 blur-[120px] transition-colors duration-1000"
          style={{ backgroundColor: palette[1] }}
        />
        <div
          className="absolute left-1/3 top-1/3 h-[420px] w-[420px] rounded-full opacity-35 blur-[120px] transition-colors duration-1000"
          style={{ backgroundColor: palette[2] }}
        />
        {artworkUrl && (
          <div
            className="absolute inset-0 opacity-20 blur-[90px] saturate-150 transition-opacity duration-1000"
            style={{
              backgroundImage: `url(${artworkUrl})`,
              backgroundSize: 'cover',
              backgroundPosition: 'center',
            }}
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-b from-black/35 via-black/45 to-black/75" />
      </div>

      {/* Persistent Root Local Audio Engine (never stops when switching tabs; supports A-B loop & pitch-preserved speed) */}
      <audio
        ref={localAudioRef}
        src={activeLocalTrack?.url || undefined}
        autoPlay={Boolean(activeLocalTrack)}
        className="hidden"
        onPlay={() => setLocalPlaying(true)}
        onPause={() => setLocalPlaying(false)}
        onEnded={handleLocalEnded}
        onTimeUpdate={(e) => {
          const el = e.currentTarget;
          const cur = el.currentTime;
          if (loopA !== null && loopB !== null && loopB > loopA + 0.5 && cur >= loopB) {
            el.currentTime = loopA;
            setLocalTime(loopA);
            return;
          }
          setLocalTime(cur);
          if (activeLocalTrack && Math.floor(cur) % 5 === 0) {
            setLocalTracks((prev) =>
              prev.map((t) => (t.id === activeLocalTrack.id ? { ...t, lastPositionSec: cur } : t)),
            );
          }
        }}
        onLoadedMetadata={(e) => {
          const dur = e.currentTarget.duration;
          setLocalDuration(dur);
          if (activeLocalTrack) {
            setLocalTracks((prev) =>
              prev.map((t) => (t.id === activeLocalTrack.id ? { ...t, durationSec: dur } : t)),
            );
          }
        }}
      />

      {/* Minimalist Big-Lyric Screensaver Mode (Ideal for secondary monitor / deep focus) */}
      {screensaverMode && (
        <div
          onClick={() => setScreensaverMode(false)}
          className="fixed inset-0 z-[60] flex cursor-pointer flex-col items-center justify-center bg-black/45 px-10 text-center backdrop-blur-2xl"
        >
          <div className="absolute right-8 top-6 font-mono text-2xl font-light tracking-wider text-white/55">
            {clockText}
          </div>
          <div className="absolute left-8 top-6 flex items-center gap-2 text-xs text-white/45">
            <span className="h-1.5 w-1.5 rounded-full bg-white/60" />
            <span>{stageTitle}</span>
            {stageSubtitle && <span>· {stageSubtitle}</span>}
          </div>
          <div className="max-w-4xl space-y-6">
            <p className="text-4xl font-bold leading-snug tracking-tight text-white drop-shadow-[0_4px_24px_rgba(255,255,255,0.28)] sm:text-5xl">
              {stageActiveIndex >= 0 && stageLines[stageActiveIndex]
                ? stageLines[stageActiveIndex].text
                : stageTitle}
            </p>
            {showTranslation && stageActiveIndex >= 0 && stageLines[stageActiveIndex]?.translation && (
              <p className="text-xl font-medium text-white/70">
                {stageLines[stageActiveIndex].translation}
              </p>
            )}
            {stageActiveIndex >= 0 && stageLines[stageActiveIndex + 1] && (
              <p className="pt-4 text-2xl font-medium text-white/30">
                {stageLines[stageActiveIndex + 1].text}
              </p>
            )}
          </div>
          <p className="absolute bottom-6 text-[11px] text-white/30">
            {isEn ? 'Click anywhere or press Esc / M to exit' : '点击任意处或按 Esc / M 退出极简大字模式'}
          </p>
        </div>
      )}

      {/* Floating Borderless Top Glass Bar */}
      <header className="relative z-20 flex flex-wrap items-center justify-between gap-3 px-6 pt-4 pb-2">
        <div className="flex items-center gap-2.5">
          <div className="inline-flex items-center rounded-full bg-white/[0.08] p-1 backdrop-blur-2xl ring-1 ring-white/10">
            {([
              { id: 'now-playing', label: isEn ? 'Immersive' : '沉浸播放' },
              { id: 'local', label: isEn ? 'Local Library' : '本机曲库' },
            ] as Array<{ id: ActiveView; label: string }>).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setView(item.id)}
                className={`rounded-full px-4 py-1.5 text-xs font-medium transition-all ${
                  view === item.id
                    ? 'bg-white text-black shadow-sm'
                    : 'text-white/70 hover:text-white'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {syncMode && (
            <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/20 px-3 py-1.5 text-[11px] font-medium text-emerald-200 ring-1 ring-emerald-400/35 backdrop-blur-xl">
              <span className={`h-1.5 w-1.5 rounded-full bg-emerald-400 ${lan?.neteaseBridge ? 'animate-pulse' : ''}`} />
              <span>{isEn ? 'Sync Mode' : '同步模式'}</span>
              <button
                type="button"
                onClick={() => setSyncDrawerOpen((v) => !v)}
                className="ml-1 rounded-full bg-emerald-400/20 px-2 py-0.5 text-[10px] font-semibold text-white transition hover:bg-emerald-400/35"
              >
                {syncDrawerOpen ? (isEn ? 'Hide Room' : '收起房间') : (isEn ? 'Room' : '同步房间')}
              </button>
            </div>
          )}
        </div>

        {/* Right Quick Controls */}
        <div className="flex items-center gap-1.5 text-xs">
          {view === 'now-playing' && (
            <button
              type="button"
              onClick={() => setStageStyle((s) => (s === 'vinyl' ? 'cover' : 'vinyl'))}
              title={isEn ? 'Switch Vinyl / Cover (V)' : '切换黑胶 / 专辑封面模式 (快捷键 V)'}
              className="inline-flex items-center gap-1 rounded-full bg-white/[0.08] px-3 py-1.5 text-[11px] font-medium text-white/80 backdrop-blur-xl ring-1 ring-white/10 transition hover:bg-white/15 hover:text-white"
            >
              <span className="material-icons-round text-[14px]">{stageStyle === 'vinyl' ? 'album' : 'photo'}</span>
              <span>{stageStyle === 'vinyl' ? (isEn ? 'Vinyl' : '黑胶') : (isEn ? 'Cover' : '封面')}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowEqPanel((v) => !v)}
            title={isEn ? '10-Band Equalizer & Audio Engine (E)' : '10 段均衡器与音效引擎 (快捷键 E)'}
            className={`inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-[11px] font-medium backdrop-blur-xl ring-1 transition ${
              showEqPanel || eqPreset !== 'flat'
                ? 'bg-violet-500/25 text-violet-200 ring-violet-400/40'
                : 'bg-white/[0.07] text-white/75 ring-white/10 hover:bg-white/14 hover:text-white'
            }`}
          >
            <span className="material-icons-round text-[14px]">equalizer</span>
            <span>EQ</span>
          </button>
          <button
            type="button"
            onClick={() => void handleOpenApp('netease')}
            className={`rounded-full px-3 py-1.5 text-[11px] font-medium backdrop-blur-xl ring-1 transition ${
              snapshot?.active && snapshot.player === 'netease'
                ? 'bg-rose-500/25 text-rose-200 ring-rose-400/40'
                : 'bg-white/[0.07] text-white/65 ring-white/10 hover:bg-white/14 hover:text-white'
            }`}
          >
            {isEn ? 'NetEase' : '网易云'}
          </button>
          <button
            type="button"
            onClick={() => void handleOpenApp('kugou')}
            className={`rounded-full px-3 py-1.5 text-[11px] font-medium backdrop-blur-xl ring-1 transition ${
              snapshot?.active && snapshot.player === 'kugou'
                ? 'bg-sky-500/25 text-sky-200 ring-sky-400/40'
                : 'bg-white/[0.07] text-white/65 ring-white/10 hover:bg-white/14 hover:text-white'
            }`}
          >
            {isEn ? 'Kugou' : '酷狗'}
          </button>
          <button
            type="button"
            onClick={() => void handleOpenFloatingIsland()}
            title={isEn ? 'Open Floating Island Lyrics' : '呼出桌面悬浮歌词'}
            className="grid h-8 w-8 place-items-center rounded-full bg-white/[0.07] text-white/75 backdrop-blur-xl ring-1 ring-white/10 transition hover:bg-white/15 hover:text-white"
          >
            <span className="material-icons-round text-[16px]">picture_in_picture_alt</span>
          </button>
          <button
            type="button"
            onClick={() => setScreensaverMode((v) => !v)}
            title={isEn ? 'Minimalist Big-Lyric Mode (M)' : '极简大字屏保模式 (快捷键 M)'}
            className="grid h-8 w-8 place-items-center rounded-full bg-white/[0.07] text-white/75 backdrop-blur-xl ring-1 ring-white/10 transition hover:bg-white/15 hover:text-white"
          >
            <span className="material-icons-round text-[16px]">subtitles</span>
          </button>
          <button
            type="button"
            onClick={() => setImmersive((v) => !v)}
            title={isEn ? 'Toggle Immersive Fullscreen (F)' : '沉浸全屏模式 (快捷键 F)'}
            className="grid h-8 w-8 place-items-center rounded-full bg-white/[0.07] text-white/75 backdrop-blur-xl ring-1 ring-white/10 transition hover:bg-white/15 hover:text-white"
          >
            <span className="material-icons-round text-[16px]">
              {immersive ? 'close_fullscreen' : 'open_in_full'}
            </span>
          </button>
        </div>
      </header>

      {/* Main Content Area */}
      <main className={`relative z-10 flex min-h-0 flex-1 flex-col px-6 pt-1 ${view === 'local' ? 'overflow-y-auto pb-4' : 'overflow-hidden'}`}>
        {view === 'now-playing' && (
          <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col">
            {syncMode && (
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-white/[0.07] px-4 py-2.5 text-xs backdrop-blur-2xl ring-1 ring-white/12">
                <div className="flex min-w-0 items-center gap-2">
                  <span className={`h-2 w-2 shrink-0 rounded-full ${lan?.neteaseBridge ? 'animate-pulse bg-emerald-400' : 'bg-white/40'}`} />
                  <span className="truncate text-white/85">
                    {lan?.neteaseBridge
                      ? (isEn
                        ? `LAN Sync Broadcasting${lan.url ? ` · ${lan.url}` : ''}`
                        : `局域网同步广播中${lan.url ? ` · ${lan.url}` : ''}`)
                      : (isEn
                        ? 'Sync Mode active · Broadcast local playback or open a Sync Room'
                        : '同步模式已开启 · 可广播本机网易云/酷狗进度，或展开同步房间')}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    disabled={lanBusy}
                    onClick={() => void handleToggleLanBridge()}
                    className={`rounded-full px-3 py-1 text-[11px] font-semibold transition disabled:opacity-50 ${
                      lan?.neteaseBridge
                        ? 'bg-rose-500 text-white hover:bg-rose-600'
                        : 'bg-white text-black hover:opacity-90'
                    }`}
                  >
                    {lan?.neteaseBridge
                      ? (isEn ? 'Stop Broadcast' : '停止广播')
                      : (isEn ? 'Start LAN Broadcast' : '开启局域网广播')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSyncDrawerOpen((v) => !v)}
                    className="rounded-full bg-white/12 px-3 py-1 text-[11px] font-medium text-white transition hover:bg-white/20"
                  >
                    {syncDrawerOpen ? (isEn ? 'Close Room' : '收起房间面板') : (isEn ? 'Open Sync Room' : '展开同步房间')}
                  </button>
                </div>
              </div>
            )}

            <div className="grid w-full flex-1 items-center gap-8 lg:grid-cols-12">
            {/* Left: Vinyl Turntable OR Apple Music Floating Cover */}
            <section className="flex flex-col items-center justify-center lg:col-span-5">
              {stageStyle === 'vinyl' ? (
                <div className="relative flex h-[320px] w-[320px] items-center justify-center">
                  {/* Animated Tonearm */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute -top-3 right-8 z-20 origin-[16px_16px] transition-transform duration-700 ease-out"
                    style={{ transform: stagePlaying ? 'rotate(24deg)' : 'rotate(-4deg)' }}
                  >
                    <div className="h-7 w-7 rounded-full border-2 border-white/40 bg-zinc-200 shadow-lg" />
                    <div className="mx-auto -mt-1 h-28 w-1.5 rounded-full bg-gradient-to-b from-zinc-200 via-zinc-300 to-zinc-400 shadow-md" />
                    <div className="mx-auto -mt-1 h-5 w-3.5 rotate-12 rounded-sm bg-zinc-100 shadow" />
                  </div>

                  {/* Outer Frosted Platter Ring */}
                  <div className="relative grid h-[292px] w-[292px] place-items-center rounded-full bg-white/[0.07] p-3 shadow-[0_32px_90px_-12px_rgba(0,0,0,0.85)] ring-1 ring-white/15 backdrop-blur-md">
                    {/* Spinning Vinyl Record */}
                    <div
                      className="jy-vinyl-disc relative grid h-full w-full place-items-center rounded-full"
                      style={{
                        animationPlayState: stagePlaying ? 'running' : 'paused',
                        background:
                          'repeating-radial-gradient(circle at center, #111115 0px, #111115 3px, #1b1b22 4px, #111115 6px)',
                        boxShadow: 'inset 0 0 0 2px rgba(255,255,255,0.08), inset 0 0 36px rgba(0,0,0,0.9)',
                      }}
                    >
                      {/* Glossy Vinyl Light Reflection */}
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 rounded-full opacity-25"
                        style={{
                          background:
                            'conic-gradient(from 45deg, transparent 0deg, rgba(255,255,255,0.5) 28deg, transparent 55deg, transparent 180deg, rgba(255,255,255,0.4) 210deg, transparent 240deg)',
                        }}
                      />
                      {/* Center Album Label */}
                      <div className="relative h-[168px] w-[168px] overflow-hidden rounded-full border-4 border-[#0e0e12] bg-zinc-900 shadow-inner">
                        {stageCoverUrl ? (
                          <img src={stageCoverUrl} alt={stageTitle} className="h-full w-full object-cover" />
                        ) : (
                          <div className="grid h-full w-full place-items-center bg-gradient-to-br from-zinc-800 to-zinc-950 text-white/30">
                            <span className="material-icons-round text-5xl">music_note</span>
                          </div>
                        )}
                        <div className="absolute left-1/2 top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/25 bg-[#09090d]" />
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="relative flex h-[320px] w-[320px] items-center justify-center">
                  <div
                    className={`h-[296px] w-[296px] overflow-hidden rounded-[28px] bg-zinc-900 ring-1 ring-white/15 transition-all duration-700 ease-out ${
                      stagePlaying ? 'scale-100 opacity-100' : 'scale-[0.92] opacity-85'
                    }`}
                    style={{
                      boxShadow: `0 36px 80px -16px ${palette[1]}, 0 18px 40px -10px rgba(0,0,0,0.8)`,
                    }}
                  >
                    {stageCoverUrl ? (
                      <img src={stageCoverUrl} alt={stageTitle} className="h-full w-full object-cover" />
                    ) : (
                      <div className="grid h-full w-full place-items-center bg-gradient-to-br from-zinc-800 to-zinc-950 text-white/25">
                        <span className="material-icons-round text-7xl">album</span>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Minimalist Track Title & Artist + Local Speed / A-B Loop */}
              <div className="mt-5 w-full max-w-sm text-center">
                <h1 className="truncate text-2xl font-bold tracking-tight text-white">
                  {stageTitle}
                </h1>
                <p className="mt-1.5 truncate text-sm font-medium text-white/60">
                  {stageSubtitle}
                </p>
                {stageHasTrack && (
                  <div className="mt-3 inline-flex items-center gap-2">
                    <div className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] px-3 py-1 text-[11px] font-medium text-white/75 backdrop-blur-md">
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${stagePlaying ? 'animate-pulse' : ''}`}
                        style={{ backgroundColor: usingLocalInDock ? '#a78bfa' : playerAccent }}
                      />
                      <span>{usingLocalInDock ? (isEn ? 'Local Audio' : '本机曲库') : playerLabel}</span>
                      {stageProvider && stageProvider !== 'none' && (
                        <span className="text-white/40">· {stageProvider}</span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        toggleFavorite(
                          usingLocalInDock && activeLocalTrack
                            ? {
                                key: `local::${activeLocalTrack.id}`,
                                title: activeLocalTrack.name,
                                artist: activeLocalTrack.artist || activeLocalTrack.folder || '',
                                album: activeLocalTrack.album || '',
                                player: 'local',
                                playedAt: Date.now(),
                                localTrackId: activeLocalTrack.id,
                              }
                            : undefined,
                        )
                      }
                      title={isEn ? 'Favorite' : '收藏到我喜欢的音乐'}
                      className={`grid h-7 w-7 place-items-center rounded-full backdrop-blur-md transition ${
                        (usingLocalInDock && activeLocalTrack
                          ? favorites.some((f) => f.key === `local::${activeLocalTrack.id}`)
                          : isCurrentFavorite)
                          ? 'bg-rose-500/25 text-rose-400 hover:bg-rose-500/35'
                          : 'bg-white/[0.08] text-white/60 hover:bg-white/15 hover:text-white'
                      }`}
                    >
                      <span className="material-icons-round text-[16px]">
                        {(usingLocalInDock && activeLocalTrack
                          ? favorites.some((f) => f.key === `local::${activeLocalTrack.id}`)
                          : isCurrentFavorite)
                          ? 'favorite'
                          : 'favorite_border'}
                      </span>
                    </button>
                  </div>
                )}

                {/* Local Audio Speed & A-B Loop Bar */}
                {usingLocalInDock && activeLocalTrack && (
                  <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5 text-[10.5px]">
                    <button
                      type="button"
                      onClick={() => {
                        const speeds = [0.75, 0.9, 1, 1.15, 1.25];
                        const next = speeds[(speeds.indexOf(playbackSpeed) + 1) % speeds.length];
                        setPlaybackSpeed(next);
                        showToastMsg(isEn ? `Speed ${next}x` : `倍速已切换为 ${next}x（不变调）`);
                      }}
                      className="rounded-full bg-white/10 px-2.5 py-1 font-mono text-white/80 hover:bg-white/20"
                    >
                      {playbackSpeed}x
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (loopA === null) {
                          setLoopA(localTime);
                          setLoopB(null);
                          showToastMsg(isEn ? `Loop A set at ${formatClock(localTime)}` : `已设复读起点 A (${formatClock(localTime)})`);
                        } else if (loopB === null) {
                          if (localTime > loopA + 1) {
                            setLoopB(localTime);
                            showToastMsg(isEn ? `A-B Loop: ${formatClock(loopA)}–${formatClock(localTime)}` : `A-B 复读开启：${formatClock(loopA)}–${formatClock(localTime)}`);
                          } else {
                            setLoopA(null);
                          }
                        } else {
                          setLoopA(null);
                          setLoopB(null);
                          showToastMsg(isEn ? 'A-B Loop cleared' : '已取消 A-B 复读');
                        }
                      }}
                      className={`rounded-full px-2.5 py-1 font-medium transition ${
                        loopA !== null
                          ? 'bg-emerald-400/25 text-emerald-200 ring-1 ring-emerald-400/40'
                          : 'bg-white/10 text-white/75 hover:bg-white/20'
                      }`}
                    >
                      {loopA === null
                        ? (isEn ? 'A-B Loop' : 'A-B 复读')
                        : loopB === null
                          ? `A ${formatClock(loopA)} → B?`
                          : `A-B ${formatClock(loopA)}–${formatClock(loopB)}`}
                    </button>
                  </div>
                )}
              </div>
            </section>

            {/* Right: Apple Music / Cider Borderless Fluid Lyrics Stage */}
            <section
              onMouseEnter={() => setLyricsHovered(true)}
              onMouseLeave={() => setLyricsHovered(false)}
              className="relative flex min-h-0 h-full max-h-[calc(100dvh-210px)] flex-col lg:col-span-7"
            >
              {/* Floating Hover Lyric Toolbar (Provider Switch · Per-Song Offset · Align · Copy) */}
              {stageHasTrack && (
                <div
                  className={`absolute right-2 top-1 z-20 flex flex-wrap items-center gap-1.5 rounded-full bg-black/55 px-2.5 py-1 text-[11px] backdrop-blur-2xl ring-1 ring-white/12 transition-opacity duration-300 ${
                    lyricsHovered || offsetMs !== 0 ? 'opacity-100' : 'pointer-events-none opacity-0'
                  }`}
                >
                  <div className="flex items-center gap-0.5 border-r border-white/15 pr-1.5">
                    {([
                      { id: 'auto', label: isEn ? 'Auto' : '自动' },
                      { id: 'kugou', label: isEn ? 'Kugou' : '酷狗' },
                      { id: 'netease', label: isEn ? 'NetEase' : '网易云' },
                      { id: 'lrclib', label: 'LRCLIB' },
                    ] as Array<{ id: LyricProviderPref; label: string }>).map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => void handleSwitchProvider(p.id)}
                        className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium transition ${
                          lyricProviderPref === p.id
                            ? 'bg-white text-black'
                            : 'text-white/65 hover:bg-white/12 hover:text-white'
                        }`}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-1 border-r border-white/15 pr-1.5">
                    <button
                      type="button"
                      onClick={() => adjustOffset(-500)}
                      title={isEn ? 'Lyrics earlier 0.5s' : '歌词提前 0.5 秒'}
                      className="rounded-full bg-white/10 px-1.5 py-0.5 text-[10.5px] text-white/80 hover:bg-white/20"
                    >
                      -0.5s
                    </button>
                    <button
                      type="button"
                      onClick={() => adjustOffset('reset')}
                      title={isEn ? 'Reset lyric offset' : '重置偏移'}
                      className="min-w-[36px] text-center font-mono text-[10.5px] text-white/85 hover:text-white"
                    >
                      {offsetMs >= 0 ? `+${(offsetMs / 1000).toFixed(1)}` : (offsetMs / 1000).toFixed(1)}s
                    </button>
                    <button
                      type="button"
                      onClick={() => adjustOffset(500)}
                      title={isEn ? 'Lyrics later 0.5s' : '歌词延后 0.5 秒'}
                      className="rounded-full bg-white/10 px-1.5 py-0.5 text-[10.5px] text-white/80 hover:bg-white/20"
                    >
                      +0.5s
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => setLyricAlign((a) => (a === 'left' ? 'center' : 'left'))}
                    title={isEn ? 'Toggle lyric alignment' : '切换歌词左对齐 / 居中'}
                    className="grid h-6 w-6 place-items-center rounded-full text-white/70 hover:bg-white/15 hover:text-white"
                  >
                    <span className="material-icons-round text-[14px]">
                      {lyricAlign === 'center' ? 'format_align_center' : 'format_align_left'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCopyLyrics()}
                    title={isEn ? 'Copy lyrics' : '复制整首歌词'}
                    className="grid h-6 w-6 place-items-center rounded-full text-white/70 hover:bg-white/15 hover:text-white"
                  >
                    <span className="material-icons-round text-[14px]">content_copy</span>
                  </button>
                </div>
              )}

              <div className="jy-lyrics-mask jy-lyrics-scroll flex-1 space-y-4 overflow-y-auto px-4 py-24">
                {stageLines.length === 0 ? (
                  <div className="flex h-full flex-col items-center justify-center text-center text-white/45">
                    <span className="material-icons-round mb-3 text-5xl opacity-35">lyrics</span>
                    <p className="text-base font-medium">
                      {stageHasTrack
                        ? (isEn ? 'No synced lyrics matched yet' : '暂未匹配到同步歌词')
                        : (isEn ? 'Play a song to enjoy immersive lyrics' : '播放歌曲后此处将呈现大屏沉浸歌词')}
                    </p>
                    {stageHasTrack && !usingLocalInDock && (
                      <div className="mt-4 flex flex-wrap justify-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handleSwitchProvider('netease')}
                          className="rounded-full bg-white/12 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-white/20"
                        >
                          {isEn ? 'Try NetEase Lyrics' : '尝试网易云歌词'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleSwitchProvider('kugou')}
                          className="rounded-full bg-white/12 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-white/20"
                        >
                          {isEn ? 'Try Kugou Lyrics' : '尝试酷狗歌词'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleSwitchProvider('lrclib')}
                          className="rounded-full bg-white/12 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-white/20"
                        >
                          {isEn ? 'Try LRCLIB' : '尝试 LRCLIB'}
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  stageLines.map((line, idx) => {
                    const isCurrent = idx === stageActiveIndex;
                    const dist = Math.abs(idx - stageActiveIndex);
                    const shouldBlur = !isCurrent && !lyricsHovered && stageActiveIndex >= 0 && dist >= 2;
                    return (
                      <button
                        key={`${line.timeSec}-${idx}`}
                        ref={isCurrent ? activeLyricRef : null}
                        type="button"
                        onClick={() => handleDockSeek(line.timeSec)}
                        className={`block w-full appearance-none border-0 bg-transparent px-3 py-1.5 shadow-none outline-none transition-all duration-500 ease-out focus:outline-none ${
                          lyricAlign === 'center' ? 'origin-center text-center' : 'origin-left text-left'
                        } ${
                          isCurrent
                            ? lyricSize === 'lg'
                              ? 'scale-[1.03] text-[30px] font-bold leading-snug text-white drop-shadow-[0_2px_18px_rgba(255,255,255,0.28)] sm:text-[34px]'
                              : lyricSize === 'sm'
                                ? 'scale-[1.02] text-[22px] font-bold leading-snug text-white drop-shadow-[0_2px_18px_rgba(255,255,255,0.28)] sm:text-[25px]'
                                : 'scale-[1.03] text-[26px] font-bold leading-snug text-white drop-shadow-[0_2px_18px_rgba(255,255,255,0.28)] sm:text-[30px]'
                            : lyricSize === 'lg'
                              ? 'text-[22px] font-semibold leading-snug text-white/30 hover:text-white/80 sm:text-[24px]'
                              : lyricSize === 'sm'
                                ? 'text-[16px] font-semibold leading-snug text-white/30 hover:text-white/80 sm:text-[18px]'
                                : 'text-[19px] font-semibold leading-snug text-white/30 hover:text-white/80 sm:text-[21px]'
                        }`}
                        style={{
                          background: 'transparent',
                          border: 'none',
                          boxShadow: 'none',
                          filter: shouldBlur ? 'blur(1.2px)' : 'none',
                        }}
                      >
                        <div>{line.text}</div>
                        {showTranslation && line.translation && (
                          <div
                            className={`mt-1 font-medium transition-all ${
                              isCurrent ? 'text-[15px] text-white/80' : 'text-[13.5px] text-white/28'
                            }`}
                          >
                            {line.translation}
                          </div>
                        )}
                      </button>
                    );
                  })
                )}
              </div>
            </section>
            </div>
          </div>
        )}

        {view === 'local' && (
          <div className="mx-auto grid w-full max-w-6xl gap-5 pt-2 lg:grid-cols-12">
            {/* Local Audio Player + Live Spectrum Canvas + Folder Import + Smart Playlists */}
            <section
              onDragOver={(e) => {
                e.preventDefault();
                setDraggingFiles(true);
              }}
              onDragLeave={() => setDraggingFiles(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDraggingFiles(false);
                handleLocalFiles(e.dataTransfer.files);
              }}
              className={`rounded-3xl bg-white/[0.06] p-6 backdrop-blur-2xl ring-1 transition lg:col-span-7 ${
                draggingFiles ? 'ring-2 ring-white/60 bg-white/[0.12]' : 'ring-white/10'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-white">{isEn ? 'Local Lossless Library' : '本机无损曲库'}</h2>
                  <p className="mt-0.5 text-xs text-white/55">
                    {isEn ? 'Import folders or drag FLAC / MP3 / M4A / WAV with 10-band EQ & crossfade.' : '支持整文件夹导入或拖入 FLAC / MP3 / M4A / WAV，直通 10 段均衡器与淡入淡出。'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setRepeatMode((m) => (m === 'list' ? 'one' : m === 'one' ? 'shuffle' : 'list'))
                    }
                    className="inline-flex items-center gap-1 rounded-full bg-white/[0.08] px-3 py-1.5 text-[11px] font-medium text-white/80 hover:bg-white/15"
                  >
                    <span className="material-icons-round text-[14px]">
                      {repeatMode === 'one' ? 'repeat_one' : repeatMode === 'shuffle' ? 'shuffle' : 'repeat'}
                    </span>
                    <span>
                      {repeatMode === 'one'
                        ? (isEn ? 'Repeat One' : '单曲循环')
                        : repeatMode === 'shuffle'
                          ? (isEn ? 'Shuffle' : '随机播放')
                          : (isEn ? 'List Loop' : '列表循环')}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={localScanning}
                    onClick={() => void handlePickLocalFolder()}
                    className="rounded-full bg-white px-4 py-1.5 text-xs font-semibold text-black transition hover:opacity-90 disabled:opacity-50"
                  >
                    {localScanning
                      ? (isEn ? 'Scanning...' : '扫描中…')
                      : (isEn ? '+ Add Music Folder' : '+ 添加音乐文件夹')}
                  </button>
                  {localFolders.length > 0 && (
                    <button
                      type="button"
                      disabled={localScanning}
                      onClick={() => void handleRescanLocal()}
                      title={isEn ? 'Rescan music folders' : '重新扫描已保存的音乐目录'}
                      className="rounded-full bg-white/12 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-white/20 disabled:opacity-50"
                    >
                      {isEn ? 'Rescan' : '刷新扫描'}
                    </button>
                  )}
                  <label className="cursor-pointer rounded-full bg-white/10 px-3 py-1.5 text-xs font-medium text-white/85 transition hover:bg-white/20">
                    {isEn ? '+ Files' : '+ 临时文件'}
                    <input
                      type="file"
                      multiple
                      accept="audio/*,.mp3,.flac,.m4a,.wav,.ogg,.aac"
                      className="hidden"
                      onChange={(e) => {
                        handleLocalFiles(e.target.files);
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>
              </div>

              {/* Persisted Music Folders & Quick macOS Folder Suggestions */}
              <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[11px]">
                {localFolders.map((folder) => (
                  <span
                    key={folder}
                    className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 py-1 text-emerald-200 ring-1 ring-emerald-400/30"
                  >
                    <span className="material-icons-round text-[13px]">folder</span>
                    <span className="max-w-[180px] truncate">{folder.split('/').pop() || folder}</span>
                    <button
                      type="button"
                      onClick={() => void handleRemoveLocalFolder(folder)}
                      className="text-emerald-200/70 hover:text-white"
                      aria-label={isEn ? 'Remove folder' : '移除目录'}
                    >
                      ×
                    </button>
                  </span>
                ))}
                {localFolders.length === 0 && localSuggestions.length > 0 && (
                  <>
                    <span className="text-white/45">{isEn ? 'Quick mount:' : '快捷挂载：'}</span>
                    {localSuggestions.map((sug) => (
                      <button
                        key={sug}
                        type="button"
                        disabled={localScanning}
                        onClick={() => void handleAddLocalFolder(sug)}
                        className="rounded-full bg-white/[0.08] px-2.5 py-1 text-white/75 transition hover:bg-white/15 hover:text-white"
                      >
                        + {sug.split('/').pop()}
                      </button>
                    ))}
                  </>
                )}
              </div>

              {/* Smart Playlist Filters & Search */}
              {localTracks.length > 0 && (
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-1.5">
                    {([
                      { id: 'all', label: isEn ? `All (${localTracks.length})` : `全部 (${localTracks.length})` },
                      { id: 'frequent', label: isEn ? 'Frequent' : '最近常听' },
                      { id: 'instrumental', label: isEn ? 'Study / Lo-Fi' : '轻音乐 / 纯音' },
                      { id: 'unfinished', label: isEn ? 'Unfinished' : '未听完' },
                    ] as Array<{ id: LocalFilter; label: string }>).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setLocalFilter(f.id)}
                        className={`rounded-full px-3 py-1 text-[11px] font-medium transition ${
                          localFilter === f.id
                            ? 'bg-white text-black'
                            : 'bg-white/[0.08] text-white/70 hover:bg-white/15 hover:text-white'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                  <input
                    type="search"
                    value={localSearch}
                    onChange={(e) => setLocalSearch(e.target.value)}
                    placeholder={isEn ? 'Filter tracks...' : '搜索本地曲目…'}
                    className="w-40 rounded-full bg-black/35 px-3 py-1 text-xs text-white placeholder-white/40 outline-none ring-1 ring-white/10 focus:ring-white/35"
                  />
                </div>
              )}

              {activeLocalTrack && (
                <div className="mt-4 rounded-2xl bg-black/35 p-4 ring-1 ring-white/10">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      {activeLocalTrack.coverUrl && (
                        <img src={activeLocalTrack.coverUrl} alt="" className="h-9 w-9 shrink-0 rounded-lg object-cover ring-1 ring-white/15" />
                      )}
                      <div className="min-w-0">
                        <div className="truncate text-sm font-semibold text-white">{activeLocalTrack.name}</div>
                        <div className="truncate text-[11px] text-white/50">
                          {[activeLocalTrack.artist, activeLocalTrack.album, activeLocalTrack.ext].filter(Boolean).join(' · ')}
                        </div>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="font-mono text-xs text-white/55">
                        {formatClock(localTime)} / {formatClock(localDuration)}
                      </span>
                      <button
                        type="button"
                        onClick={() => setView('now-playing')}
                        className="rounded-full bg-white/15 px-3 py-1 text-[11px] font-medium text-white transition hover:bg-white/25"
                      >
                        {isEn ? 'Immersive Stage →' : '去沉浸舞台 →'}
                      </button>
                    </div>
                  </div>
                  <canvas ref={spectrumCanvasRef} width={520} height={56} className="mt-3 h-14 w-full rounded-lg" />
                </div>
              )}

              <div className="mt-4 max-h-64 space-y-1 overflow-y-auto pr-1">
                {filteredLocalTracks.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-white/15 py-10 text-center text-xs text-white/45">
                    {localTracks.length === 0
                      ? (isEn ? 'Drop audio files here or click "+ Folder" / "+ Import"' : '把 MP3 / FLAC / M4A 文件直接拖到这里，或点击右上角「+ 文件夹」「+ 导入音频」')
                      : (isEn ? 'No tracks match this smart filter' : '当前智能歌单下暂无匹配曲目')}
                  </div>
                ) : (
                  filteredLocalTracks.map((t, idx) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => selectLocalTrack(t.id)}
                      className={`flex w-full items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 text-left text-xs transition ${
                        t.id === activeLocalId
                          ? 'bg-white/15 font-semibold text-white'
                          : 'text-white/70 hover:bg-white/[0.07] hover:text-white'
                      }`}
                    >
                      <span className="truncate">
                        {idx + 1}. {t.name}
                        {t.folder && <span className="ml-2 text-[10px] text-white/40">[{t.folder}]</span>}
                      </span>
                      <span className="shrink-0 font-mono text-[11px] text-white/45">
                        {t.playCount > 0 ? `${t.playCount}× · ` : ''}
                        {t.id === activeLocalId && localPlaying ? '▶ ' : ''}
                        {(t.sizeBytes / 1024 / 1024).toFixed(1)} MB
                      </span>
                    </button>
                  ))
                )}
              </div>
            </section>

            {/* 4-Track Study Soundscape Mixer (Mixable simultaneously over music) */}
            <section className="rounded-3xl bg-white/[0.06] p-6 backdrop-blur-2xl ring-1 ring-white/10 lg:col-span-5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-white">{isEn ? 'Study Soundscape Mixer' : '多轨学习声景混音台'}</h2>
                  <p className="mt-0.5 text-xs text-white/55">
                    {isEn ? 'Blend multiple ambient tracks simultaneously over your music.' : '4 轨离线合成，可与音乐任意叠加，专为刷题与背诵调校。'}
                  </p>
                </div>
                {anySoundscapeOn && (
                  <button
                    type="button"
                    onClick={() => setSoundscape({ rain: 0, brown: 0, pink: 0, gamma40: 0 })}
                    className="rounded-full bg-white/10 px-2.5 py-1 text-[11px] text-white/75 hover:bg-white/20"
                  >
                    {isEn ? 'Mute All' : '全部关闭'}
                  </button>
                )}
              </div>

              {/* One-click Study Presets */}
              <div className="mt-4 flex flex-wrap gap-1.5 text-[11px]">
                {([
                  { label: isEn ? 'Deep Practice' : '刷题专注', levels: { rain: 40, brown: 10, pink: 0, gamma40: 25 } },
                  { label: isEn ? 'CUE Review' : '背 CUE 记忆', levels: { rain: 0, brown: 15, pink: 35, gamma40: 20 } },
                  { label: isEn ? 'Late Night' : '深夜静心', levels: { rain: 50, brown: 35, pink: 0, gamma40: 0 } },
                ]).map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() => setSoundscape(p.levels)}
                    className="rounded-full bg-white/[0.09] px-3 py-1 font-medium text-white/80 transition hover:bg-white hover:text-black"
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              {/* 4 Independent Channel Sliders */}
              <div className="mt-5 space-y-4">
                {([
                  { key: 'rain', icon: 'water_drop', label: isEn ? 'Soft Rain' : '细雨声' },
                  { key: 'brown', icon: 'waves', label: isEn ? 'Deep Ocean Waves' : '深海低噪' },
                  { key: 'pink', icon: 'graphic_eq', label: isEn ? 'Warm Pink Noise' : '粉红噪音' },
                  { key: 'gamma40', icon: 'psychology', label: isEn ? '40Hz Focus Pulse' : '40Hz 专注脑波' },
                ] as Array<{ key: keyof SoundscapeLevels; icon: string; label: string }>).map((ch) => (
                  <div key={ch.key} className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="inline-flex items-center gap-1.5 text-white/80">
                        <span className="material-icons-round text-[15px] text-white/60">{ch.icon}</span>
                        <span>{ch.label}</span>
                      </span>
                      <span className="font-mono text-[11px] text-white/55">{soundscape[ch.key]}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={soundscape[ch.key]}
                      onChange={(e) => setSoundscape((prev) => ({ ...prev, [ch.key]: Number(e.target.value) }))}
                      className="w-full accent-white"
                    />
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}
      </main>

      {/* Floating Glass Dock Transport Bar (In-flow, centered, zero clipping) */}
      <div className="relative z-20 flex shrink-0 justify-center px-6 pb-4 pt-2">
        <div className="relative w-full max-w-4xl overflow-visible rounded-[26px] bg-black/50 px-5 py-3 shadow-[0_24px_60px_-12px_rgba(0,0,0,0.85)] backdrop-blur-3xl ring-1 ring-white/15">
          {/* Top-Edge Interactive Glow Progress Bar */}
          <button
            type="button"
            aria-label={isEn ? 'Seek playback position' : '点击进度条跳转'}
            onClick={(e) => {
              if (!dockDuration) return;
              const rect = e.currentTarget.getBoundingClientRect();
              const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
              handleDockSeek(ratio * dockDuration);
            }}
            className="group absolute inset-x-6 -top-[3px] flex h-3 items-center border-0 bg-transparent"
          >
            <span className="relative h-[3px] w-full overflow-hidden rounded-full bg-white/15 transition-all group-hover:h-[5px]">
              <span
                className="block h-full rounded-full transition-all duration-200"
                style={{ width: `${progressPct}%`, backgroundColor: '#ffffff' }}
              />
            </span>
          </button>

          <div className="flex items-center justify-between gap-4">
            {/* Left: Mini Cover + Track Info + Favorite */}
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <div className="h-10 w-10 shrink-0 overflow-hidden rounded-xl bg-white/10 ring-1 ring-white/10">
                {stageCoverUrl ? (
                  <img src={stageCoverUrl} alt="" className="h-full w-full object-cover" />
                ) : (
                  <div className="grid h-full w-full place-items-center text-white/40">
                    <span className="material-icons-round text-lg">{usingLocalInDock ? 'library_music' : 'music_note'}</span>
                  </div>
                )}
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="truncate text-xs font-semibold text-white">{dockTitle}</span>
                  {dockArtist && <span className="hidden truncate text-[11px] text-white/45 md:inline">· {dockArtist}</span>}
                </div>
                <div className="mt-0.5 flex items-center gap-1.5 font-mono text-[10.5px] text-white/50 tabular-nums">
                  <span>{formatClock(dockElapsed)}</span>
                  <span>/</span>
                  <span>{formatClock(dockDuration)}</span>
                </div>
              </div>
              {snapshot?.track && !usingLocalInDock && (
                <button
                  type="button"
                  onClick={() => toggleFavorite()}
                  aria-label={isCurrentFavorite ? (isEn ? 'Unfavorite' : '取消收藏') : (isEn ? 'Favorite' : '收藏')}
                  className={`grid h-7 w-7 shrink-0 place-items-center rounded-full transition ${
                    isCurrentFavorite ? 'text-rose-400 hover:bg-rose-500/15' : 'text-white/45 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  <span className="material-icons-round text-[17px]">
                    {isCurrentFavorite ? 'favorite' : 'favorite_border'}
                  </span>
                </button>
              )}
            </div>

            {/* Center: Crisp Transport Controls */}
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                disabled={Boolean(cmdBusy)}
                onClick={() => handleDockSkip('prev')}
                aria-label={isEn ? 'Previous' : '上一首'}
                className="grid h-9 w-9 place-items-center rounded-full text-white/75 transition hover:bg-white/12 hover:text-white active:scale-95"
              >
                <span className="material-icons-round text-[22px]">skip_previous</span>
              </button>
              <button
                type="button"
                disabled={Boolean(cmdBusy)}
                onClick={handleDockPlayPause}
                aria-label={dockPlaying ? (isEn ? 'Pause' : '暂停') : (isEn ? 'Play' : '播放')}
                className="grid h-11 w-11 place-items-center rounded-full bg-white text-black shadow-lg transition hover:scale-105 active:scale-95"
              >
                <span className="material-icons-round text-[26px]">
                  {dockPlaying ? 'pause' : 'play_arrow'}
                </span>
              </button>
              <button
                type="button"
                disabled={Boolean(cmdBusy)}
                onClick={() => handleDockSkip('next')}
                aria-label={isEn ? 'Next' : '下一首'}
                className="grid h-9 w-9 place-items-center rounded-full text-white/75 transition hover:bg-white/12 hover:text-white active:scale-95"
              >
                <span className="material-icons-round text-[22px]">skip_next</span>
              </button>
            </div>

            {/* Right: Ambience · Queue/History · Volume · Settings Popover */}
            <div className="relative flex flex-1 items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  if (anySoundscapeOn) {
                    setSoundscape({ rain: 0, brown: 0, pink: 0, gamma40: 0 });
                    showToastMsg(isEn ? 'Soundscape muted' : '已关闭学习声景');
                  } else {
                    setSoundscape({ rain: 40, brown: 10, pink: 0, gamma40: 25 });
                    showToastMsg(isEn ? 'Study soundscape on (Rain + 40Hz)' : '已开启刷题声景（细雨 + 40Hz 专注）');
                  }
                }}
                title={isEn ? 'Toggle Study Soundscape (Rain + 40Hz)' : '一键开关学习声景（细雨 + 40Hz）'}
                className={`grid h-8 w-8 place-items-center rounded-full transition ${
                  anySoundscapeOn
                    ? 'bg-sky-400/25 text-sky-300 ring-1 ring-sky-400/40'
                    : 'bg-white/10 text-white/70 hover:bg-white/20 hover:text-white'
                }`}
              >
                <span className="material-icons-round text-[16px]">water_drop</span>
              </button>

              <button
                type="button"
                onClick={() => setShowLibraryDrawer((v) => !v)}
                title={isEn ? 'History, Favorites & Queue' : '最近播放、收藏与队列'}
                className={`grid h-8 w-8 place-items-center rounded-full transition ${
                  showLibraryDrawer
                    ? 'bg-white text-black'
                    : 'bg-white/10 text-white/75 hover:bg-white/20 hover:text-white'
                }`}
              >
                <span className="material-icons-round text-[17px]">queue_music</span>
              </button>

              {volume !== null && (
                <div className="hidden items-center gap-1.5 sm:flex">
                  <button
                    type="button"
                    onClick={() => {
                      if (volume > 0) {
                        setPrevVolume(volume);
                        handleVolumeChange(0);
                      } else {
                        handleVolumeChange(prevVolume || 50);
                      }
                    }}
                    aria-label={isEn ? 'Mute / Unmute' : '静音切换'}
                    className="grid h-6 w-6 place-items-center rounded-full text-white/65 hover:text-white"
                  >
                    <span className="material-icons-round text-[16px]">
                      {volume === 0 ? 'volume_off' : volume < 50 ? 'volume_down' : 'volume_up'}
                    </span>
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={volume}
                    aria-label={isEn ? 'System volume' : '系统音量'}
                    onChange={(e) => handleVolumeChange(Number(e.target.value))}
                    className="w-20 accent-white"
                  />
                </div>
              )}

              <button
                type="button"
                onClick={() => setShowSettingsPop((v) => !v)}
                aria-label={isEn ? 'Player & Sync Settings' : '播放与同步设置'}
                className={`inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium transition ${
                  showSettingsPop || sleepLeftMin || sleepAfterTrack || syncMode
                    ? 'bg-white text-black'
                    : 'bg-white/10 text-white/75 hover:bg-white/20 hover:text-white'
                }`}
              >
                <span className="material-icons-round text-[15px]">tune</span>
                {sleepAfterTrack ? (
                  <span className="font-mono text-[10px]">1♪</span>
                ) : sleepLeftMin ? (
                  <span className="font-mono text-[10px]">{sleepLeftMin}m</span>
                ) : null}
              </button>

              {showSettingsPop && (
                <div className="absolute bottom-12 right-0 z-40 w-72 space-y-3 rounded-2xl bg-zinc-900/95 p-4 text-xs shadow-2xl backdrop-blur-2xl ring-1 ring-white/15">
                  <div className="flex items-center justify-between">
                    <span className="text-white/80 font-medium">{isEn ? 'Sync Mode (LAN / Room)' : '同步听歌模式'}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setSyncMode((v) => {
                          const next = !v;
                          if (!next) setSyncDrawerOpen(false);
                          showToastMsg(next ? (isEn ? 'Sync mode enabled' : '已开启同步模式') : (isEn ? 'Sync mode off' : '已关闭同步模式'));
                          return next;
                        });
                      }}
                      className={`rounded-full px-3 py-0.5 text-[11px] font-medium transition ${
                        syncMode ? 'bg-emerald-400 text-black' : 'bg-white/10 text-white/65'
                      }`}
                    >
                      {syncMode ? (isEn ? 'ON' : '已开启') : (isEn ? 'OFF' : '已关闭')}
                    </button>
                  </div>

                  <div className="flex items-center justify-between">
                    <span className="text-white/70">{isEn ? 'Lyric Size' : '歌词字号'}</span>
                    <div className="flex gap-1">
                      {([
                        { id: 'sm', label: isEn ? 'S' : '小' },
                        { id: 'md', label: isEn ? 'M' : '中' },
                        { id: 'lg', label: isEn ? 'L' : '大' },
                      ] as Array<{ id: LyricSize; label: string }>).map((sz) => (
                        <button
                          key={sz.id}
                          type="button"
                          onClick={() => setLyricSize(sz.id)}
                          className={`rounded-md px-2.5 py-0.5 text-[11px] font-medium ${
                            lyricSize === sz.id ? 'bg-white text-black' : 'bg-white/10 text-white/70 hover:bg-white/20'
                          }`}
                        >
                          {sz.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex items-center justify-between">
                    <span className="text-white/70">{isEn ? 'Lyric Offset' : '歌词时间偏移'}</span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => adjustOffset(-500)}
                        className="rounded-md bg-white/10 px-2 py-0.5 hover:bg-white/20"
                      >
                        -0.5s
                      </button>
                      <button
                        type="button"
                        onClick={() => adjustOffset('reset')}
                        className="w-10 text-center font-mono text-[11px] hover:text-white"
                      >
                        {offsetMs >= 0 ? `+${(offsetMs / 1000).toFixed(1)}` : (offsetMs / 1000).toFixed(1)}s
                      </button>
                      <button
                        type="button"
                        onClick={() => adjustOffset(500)}
                        className="rounded-md bg-white/10 px-2 py-0.5 hover:bg-white/20"
                      >
                        +0.5s
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center justify-between">
                    <span className="text-white/70">{isEn ? 'Translation' : '双语译文'}</span>
                    <button
                      type="button"
                      onClick={() => setShowTranslation((v) => !v)}
                      className={`rounded-full px-3 py-0.5 text-[11px] font-medium ${
                        showTranslation ? 'bg-white text-black' : 'bg-white/10 text-white/65'
                      }`}
                    >
                      {showTranslation ? (isEn ? 'ON' : '已开启') : (isEn ? 'OFF' : '已关闭')}
                    </button>
                  </div>

                  <div className="space-y-1.5">
                    <span className="text-white/70">{isEn ? 'Sleep Timer' : '睡眠定时'}</span>
                    <div className="flex flex-wrap gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setSleepEndAt(null);
                          setSleepAfterTrack(false);
                          sleepTrackKeyRef.current = '';
                        }}
                        className={`rounded-md px-2 py-0.5 text-[10.5px] ${
                          !sleepEndAt && !sleepAfterTrack ? 'bg-white text-black font-semibold' : 'bg-white/10 hover:bg-white/20'
                        }`}
                      >
                        {isEn ? 'Off' : '关'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSleepEndAt(null);
                          setSleepAfterTrack(true);
                          sleepTrackKeyRef.current = trackKey;
                          showToastMsg(isEn ? 'Will pause after this track' : '将在播完本首后自动暂停');
                        }}
                        className={`rounded-md px-2 py-0.5 text-[10.5px] ${
                          sleepAfterTrack ? 'bg-white text-black font-semibold' : 'bg-white/10 hover:bg-white/20'
                        }`}
                      >
                        {isEn ? 'End of track' : '播完本首'}
                      </button>
                      {[15, 30, 60].map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => {
                            setSleepAfterTrack(false);
                            setSleepEndAt(Date.now() + m * 60_000);
                            showToastMsg(isEn ? `Sleep timer: ${m}m` : `已设 ${m} 分钟后渐弱暂停`);
                          }}
                          className="rounded-md bg-white/10 px-2 py-0.5 text-[10.5px] hover:bg-white/20"
                        >
                          {m}m
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setShowSettingsPop(false);
                        setShowEqPanel(true);
                      }}
                      className="rounded-xl bg-white/12 py-1.5 text-center font-medium text-white transition hover:bg-white/20"
                    >
                      {isEn ? '10-Band EQ' : '10 段均衡器'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowSettingsPop(false);
                        void handleRefreshLyrics();
                      }}
                      className="rounded-xl bg-white/12 py-1.5 text-center font-medium text-white transition hover:bg-white/20"
                    >
                      {isEn ? 'Rematch Lyrics' : '重配歌词封面'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Slide-Over History, Favorites & Queue Drawer */}
      {showLibraryDrawer && (
        <div className="fixed inset-y-4 right-4 z-40 flex w-[min(380px,calc(100vw-2rem))] flex-col overflow-hidden rounded-3xl bg-zinc-950/92 shadow-2xl ring-1 ring-white/15 backdrop-blur-3xl">
          <div className="flex items-center justify-between border-b border-white/10 px-4 py-3.5">
            <div className="flex items-center gap-1 rounded-full bg-white/[0.08] p-0.5 text-[11px]">
              {([
                { id: 'history', label: isEn ? `History (${history.length})` : `最近播放 (${history.length})` },
                { id: 'favorites', label: isEn ? `Liked (${favorites.length})` : `我喜欢 (${favorites.length})` },
                { id: 'local', label: isEn ? `Local (${localTracks.length})` : `本地 (${localTracks.length})` },
              ] as Array<{ id: LibraryDrawerTab; label: string }>).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setLibraryTab(t.id)}
                  className={`rounded-full px-2.5 py-1 font-medium transition ${
                    libraryTab === t.id ? 'bg-white text-black' : 'text-white/70 hover:text-white'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setShowLibraryDrawer(false)}
              className="grid h-7 w-7 place-items-center rounded-full bg-white/10 text-white/75 hover:bg-white/20 hover:text-white"
              aria-label={isEn ? 'Close drawer' : '关闭抽屉'}
            >
              <span className="material-icons-round text-[16px]">close</span>
            </button>
          </div>

          <div className="px-4 pt-3">
            <input
              type="search"
              value={librarySearch}
              onChange={(e) => setLibrarySearch(e.target.value)}
              placeholder={isEn ? 'Search tracks or artists...' : '搜索歌名或歌手…'}
              className="w-full rounded-xl bg-white/[0.07] px-3 py-2 text-xs text-white placeholder-white/40 outline-none ring-1 ring-white/10 focus:ring-white/35"
            />
          </div>

          <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-4">
            {libraryTab === 'local' ? (
              localTracks.length === 0 ? (
                <div className="py-12 text-center text-xs text-white/45">
                  {isEn ? 'No local tracks imported yet' : '暂未导入本机音频，可切到「本机曲库」导入'}
                </div>
              ) : (
                localTracks
                  .filter((t) => !librarySearch.trim() || t.name.toLowerCase().includes(librarySearch.trim().toLowerCase()))
                  .map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        selectLocalTrack(t.id);
                        setView('local');
                        setShowLibraryDrawer(false);
                      }}
                      className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left text-xs transition ${
                        t.id === activeLocalId ? 'bg-white/15 font-semibold text-white' : 'text-white/75 hover:bg-white/[0.08]'
                      }`}
                    >
                      <span className="truncate">{t.name}</span>
                      <span className="shrink-0 font-mono text-[10.5px] text-white/45">
                        {t.id === activeLocalId && localPlaying ? '▶ ' : ''}
                        {(t.sizeBytes / 1024 / 1024).toFixed(1)}MB
                      </span>
                    </button>
                  ))
              )
            ) : (
              (() => {
                const list = (libraryTab === 'favorites' ? favorites : history).filter((item) => {
                  const q = librarySearch.trim().toLowerCase();
                  return !q || item.title.toLowerCase().includes(q) || item.artist.toLowerCase().includes(q);
                });
                if (list.length === 0) {
                  return (
                    <div className="py-12 text-center text-xs text-white/45">
                      {libraryTab === 'favorites'
                        ? (isEn ? 'Click ♥ on any song to save it here' : '点击任意歌曲旁的红心 ♥ 即可收藏到这里')
                        : (isEn ? 'Songs you listen to will appear here automatically' : '你听过的歌曲会自动记录在这里')}
                    </div>
                  );
                }
                return list.map((item) => {
                  const liked = favorites.some((f) => f.key === item.key);
                  return (
                    <div
                      key={item.key}
                      className="flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs transition hover:bg-white/[0.07]"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          if (item.localTrackId && localTracks.some((t) => t.id === item.localTrackId)) {
                            selectLocalTrack(item.localTrackId);
                            setView('now-playing');
                            setShowLibraryDrawer(false);
                          } else if (item.player === 'kugou' || item.player === 'netease') {
                            void handleOpenApp(item.player);
                          }
                        }}
                        className="min-w-0 flex-1 border-0 bg-transparent text-left outline-none"
                      >
                        <div className="truncate font-medium text-white">
                          {item.localTrackId && <span className="mr-1 text-violet-300">▶</span>}
                          {item.title}
                        </div>
                        <div className="mt-0.5 truncate text-[11px] text-white/50">
                          {item.artist || (isEn ? 'Unknown Artist' : '未知歌手')}
                          {item.player
                            ? ` · ${item.player === 'local' ? (isEn ? 'Local' : '本机曲库') : item.player === 'kugou' ? (isEn ? 'Kugou' : '酷狗') : (isEn ? 'NetEase' : '网易云')}`
                            : ''}
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleFavorite(item)}
                        className={`grid h-7 w-7 shrink-0 place-items-center rounded-full transition ${
                          liked ? 'text-rose-400 hover:bg-rose-500/15' : 'text-white/40 hover:bg-white/10 hover:text-white'
                        }`}
                      >
                        <span className="material-icons-round text-[16px]">{liked ? 'favorite' : 'favorite_border'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard.writeText(`${item.title}${item.artist ? ` - ${item.artist}` : ''}`);
                          showToastMsg(isEn ? 'Copied track name' : '已复制歌名');
                        }}
                        title={isEn ? 'Copy song name' : '复制歌名'}
                        className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-white/45 hover:bg-white/10 hover:text-white"
                      >
                        <span className="material-icons-round text-[15px]">content_copy</span>
                      </button>
                    </div>
                  );
                });
              })()
            )}
          </div>
        </div>
      )}

      {/* Slide-Over Sync Room Drawer (Merged seamlessly inside Immersive UI) */}
      {syncMode && syncDrawerOpen && (
        <div className="fixed inset-y-4 right-4 z-40 flex w-[min(460px,calc(100vw-2rem))] flex-col overflow-hidden rounded-3xl bg-zinc-950/92 shadow-2xl ring-1 ring-white/15 backdrop-blur-3xl">
          <div className="flex items-center justify-between border-b border-white/10 px-5 py-3.5">
            <div className="flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-emerald-400" />
              <span className="text-sm font-semibold text-white">{isEn ? 'Sync Music Room' : '同步听歌房间'}</span>
            </div>
            <button
              type="button"
              onClick={() => setSyncDrawerOpen(false)}
              className="grid h-7 w-7 place-items-center rounded-full bg-white/10 text-white/75 hover:bg-white/20 hover:text-white"
              aria-label={isEn ? 'Close room drawer' : '收起同步房间'}
            >
              <span className="material-icons-round text-[16px]">close</span>
            </button>
          </div>
          <iframe src="/MusicPlayerSync.html" title="Sync Music Room" className="min-h-0 flex-1 w-full border-0" />
        </div>
      )}

      {/* 10-Band Graphic Equalizer + Loudness + Crossfade Modal */}
      {showEqPanel && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-md"
          onClick={() => setShowEqPanel(false)}
        >
          <div
            className="w-full max-w-xl rounded-3xl bg-zinc-950/95 p-6 text-white shadow-2xl ring-1 ring-white/15 backdrop-blur-3xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold">{isEn ? '10-Band Equalizer & Audio Engine' : '10 段图形均衡器与音效引擎'}</h3>
                <p className="mt-0.5 text-xs text-white/55">
                  {isEn ? 'Applies real-time Web Audio DSP to Local Library playback.' : '实时作用于本机无损曲库播放（Biquad 10 段滤波 + 动态响度均衡）。'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowEqPanel(false)}
                className="grid h-8 w-8 place-items-center rounded-full bg-white/10 text-white/75 hover:bg-white/20 hover:text-white"
              >
                <span className="material-icons-round text-[18px]">close</span>
              </button>
            </div>

            {/* Presets */}
            <div className="mt-4 flex flex-wrap gap-1.5">
              {Object.entries(EQ_PRESETS).map(([key, preset]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setEqPreset(key);
                    setEqGains([...preset.gains]);
                  }}
                  className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                    eqPreset === key
                      ? 'bg-white text-black'
                      : 'bg-white/10 text-white/75 hover:bg-white/20 hover:text-white'
                  }`}
                >
                  {isEn ? preset.labelEn : preset.labelZh}
                </button>
              ))}
            </div>

            {/* 10 Vertical Band Sliders */}
            <div className="mt-5 grid grid-cols-10 gap-2 rounded-2xl bg-white/[0.04] p-4 ring-1 ring-white/10">
              {EQ_LABELS.map((label, idx) => (
                <div key={label} className="flex flex-col items-center gap-2">
                  <span className="font-mono text-[10px] text-white/60">
                    {eqGains[idx] > 0 ? `+${eqGains[idx]}` : eqGains[idx]}
                  </span>
                  <div className="flex h-28 items-center justify-center">
                    <input
                      type="range"
                      min={-12}
                      max={12}
                      step={1}
                      value={eqGains[idx]}
                      aria-label={`${label}Hz`}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setEqPreset('custom');
                        setEqGains((prev) => prev.map((g, i) => (i === idx ? val : g)));
                      }}
                      className="h-24 w-2 cursor-pointer appearance-none rounded-full bg-white/15 accent-white [writing-mode:vertical-lr] [direction:rtl]"
                    />
                  </div>
                  <span className="font-mono text-[10px] text-white/50">{label}</span>
                </div>
              ))}
            </div>

            {/* Loudness Normalization + Crossfade */}
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <div className="flex items-center justify-between rounded-2xl bg-white/[0.05] px-4 py-3 ring-1 ring-white/10">
                <div>
                  <div className="text-xs font-semibold">{isEn ? 'Loudness Normalization' : '响度均衡'}</div>
                  <div className="text-[11px] text-white/50">{isEn ? 'Smooth track volume gaps' : '平滑不同曲目音量落差'}</div>
                </div>
                <button
                  type="button"
                  onClick={() => setLoudnessNorm((v) => !v)}
                  className={`rounded-full px-3 py-1 text-[11px] font-semibold ${
                    loudnessNorm ? 'bg-white text-black' : 'bg-white/10 text-white/65'
                  }`}
                >
                  {loudnessNorm ? (isEn ? 'ON' : '开') : (isEn ? 'OFF' : '关')}
                </button>
              </div>
              <div className="flex items-center justify-between rounded-2xl bg-white/[0.05] px-4 py-3 ring-1 ring-white/10">
                <div>
                  <div className="text-xs font-semibold">{isEn ? 'Crossfade' : '切歌淡入淡出'}</div>
                  <div className="text-[11px] text-white/50">{isEn ? 'Smooth transition' : '无缝平滑过渡'}</div>
                </div>
                <div className="flex gap-1">
                  {[0, 2, 4, 6].map((sec) => (
                    <button
                      key={sec}
                      type="button"
                      onClick={() => setCrossfadeSec(sec)}
                      className={`rounded-md px-2 py-0.5 text-[11px] font-medium ${
                        crossfadeSec === sec ? 'bg-white text-black' : 'bg-white/10 text-white/70 hover:bg-white/20'
                      }`}
                    >
                      {sec === 0 ? (isEn ? 'Off' : '关') : `${sec}s`}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div
          role="status"
          className="fixed top-16 left-1/2 z-50 -translate-x-1/2 rounded-full bg-white/95 px-4 py-1.5 text-xs font-semibold text-black shadow-xl"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
