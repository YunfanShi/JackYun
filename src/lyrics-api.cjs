'use strict';

const { execFile } = require('node:child_process');
const { existsSync, readFileSync } = require('node:fs');
const { homedir } = require('node:os');
const { join } = require('node:path');

const MAX_CACHE_ENTRIES = 64;
const CACHE_TTL_MS = 30 * 60 * 1000;
const EMPTY_CACHE_TTL_MS = 20 * 1000;
const EXEC_TIMEOUT_MS = 1800;
const FETCH_TIMEOUT_MS = 6500;

/** @type {Map<string, { fetchedAt: number, provider: string, synced: boolean, lines: Array<{ timeSec: number, text: string, translation?: string }> }>} */
const lyricCache = new Map();

const MEDIA_CONTROL_CANDIDATES = [
  '/opt/homebrew/bin/media-control',
  '/usr/local/bin/media-control',
  'media-control',
];

function execFileAsync(cmd, args, timeoutMs = EXEC_TIMEOUT_MS) {
  return new Promise((resolve) => {
    execFile(
      cmd,
      args,
      { timeout: timeoutMs, maxBuffer: 512 * 1024, env: { ...process.env, PATH: `/opt/homebrew/bin:/usr/local/bin:${process.env.PATH || ''}` } },
      (err, stdout) => {
        if (err) return resolve(null);
        resolve(typeof stdout === 'string' ? stdout : String(stdout || ''));
      },
    );
  });
}

/**
 * Parse LRC formatted lyrics into chronologically sorted entries.
 * Supports multiple timestamps per line, [mm:ss], [mm:ss.xx], [mm:ss.xxx], and [offset:ms].
 */
function parseLrc(lrcText) {
  if (typeof lrcText !== 'string' || !lrcText.trim()) return [];
  const rawLines = lrcText.replace(/\r\n?/g, '\n').split('\n');
  let offsetSec = 0;
  const entries = [];

  for (const rawLine of rawLines) {
    const offsetMatch = rawLine.match(/^\[offset:\s*([+-]?\d+)\s*\]$/i);
    if (offsetMatch) {
      offsetSec = Number(offsetMatch[1]) / 1000;
      continue;
    }

    const timeTagRegex = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
    const timestamps = [];
    let match;
    while ((match = timeTagRegex.exec(rawLine)) !== null) {
      const minutes = Number(match[1]);
      const seconds = Number(match[2]);
      const fracRaw = match[3] || '0';
      const fracSec = fracRaw.length === 3 ? Number(fracRaw) / 1000 : fracRaw.length === 2 ? Number(fracRaw) / 100 : Number(fracRaw) / 10;
      const total = minutes * 60 + seconds + fracSec - offsetSec;
      if (Number.isFinite(total)) {
        timestamps.push(Math.max(0, Number(total.toFixed(3))));
      }
    }

    if (timestamps.length === 0) continue;
    const text = rawLine.replace(timeTagRegex, '').trim();
    if (!text) continue;
    // Skip pure metadata lines like "作词 : ..." only if empty; keep normal lyrics.
    for (const timeSec of timestamps) {
      entries.push({ timeSec, text });
    }
  }

  entries.sort((a, b) => a.timeSec - b.timeSec);
  return entries;
}

/**
 * Merge main LRC lines with translated LRC lines (tlyric) within a small timestamp tolerance.
 */
function mergeLyricsWithTranslation(mainLines, transLines, toleranceSec = 0.6) {
  if (!Array.isArray(mainLines) || mainLines.length === 0) return [];
  if (!Array.isArray(transLines) || transLines.length === 0) {
    return mainLines.map((line) => ({ timeSec: line.timeSec, text: line.text }));
  }

  let transIdx = 0;
  return mainLines.map((line) => {
    while (transIdx + 1 < transLines.length && transLines[transIdx + 1].timeSec <= line.timeSec + toleranceSec) {
      if (Math.abs(transLines[transIdx + 1].timeSec - line.timeSec) <= Math.abs(transLines[transIdx].timeSec - line.timeSec)) {
        transIdx += 1;
      } else {
        break;
      }
    }
    const candidate = transLines[transIdx];
    const translation =
      candidate && Math.abs(candidate.timeSec - line.timeSec) <= toleranceSec && candidate.text !== line.text
        ? candidate.text
        : undefined;
    return translation ? { timeSec: line.timeSec, text: line.text, translation } : { timeSec: line.timeSec, text: line.text };
  });
}

/**
 * Find the currently active lyric line and next upcoming line for a playback position.
 */
function findActiveLyricLine(lines, elapsedSec) {
  if (!Array.isArray(lines) || lines.length === 0) {
    return { index: -1, current: null, next: null };
  }
  const pos = Number.isFinite(elapsedSec) ? Math.max(0, elapsedSec) : 0;
  let activeIndex = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].timeSec <= pos + 0.15) {
      activeIndex = i;
    } else {
      break;
    }
  }
  const current = activeIndex >= 0 ? lines[activeIndex] : null;
  const next = activeIndex + 1 < lines.length ? lines[activeIndex + 1] : null;
  return { index: activeIndex, current, next };
}

/**
 * Parse NetEase Cloud Music macOS local history JSON file.
 * Supports both `{ track: { id, name, artists/ar, album/al, duration/dt }, time }` and flat shapes.
 */
function parseNeteaseHistoryJson(rawText) {
  if (typeof rawText !== 'string' || !rawText.trim()) return null;
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return null;
  }
  const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.data) ? parsed.data : [];
  if (list.length === 0) return null;

  const first = list[0];
  if (!first || typeof first !== 'object') return null;
  const track = first.track && typeof first.track === 'object' ? first.track : first;

  const songId = track.id !== undefined && track.id !== null ? String(track.id) : '';
  const title = typeof track.name === 'string' ? track.name.trim() : '';
  if (!title) return null;

  const rawArtists = Array.isArray(track.artists) ? track.artists : Array.isArray(track.ar) ? track.ar : [];
  const artist = rawArtists
    .map((item) => (typeof item === 'string' ? item : item && typeof item.name === 'string' ? item.name : ''))
    .filter(Boolean)
    .join(' / ');

  const albumObj = track.album || track.al;
  const album = albumObj && typeof albumObj.name === 'string' ? albumObj.name.trim() : '';

  const durationMs = Number(track.duration ?? track.dt ?? 0);
  const durationSec = Number.isFinite(durationMs) && durationMs > 0 ? Math.round(durationMs / 1000) : 0;
  const updatedAtMs = Number(first.time ?? first.playedAt ?? 0) || 0;

  return { songId, title, artist, album, durationSec, updatedAtMs };
}

function getNeteaseHistoryPaths() {
  const home = homedir();
  return [
    join(home, 'Library', 'Containers', 'com.netease.163music', 'Data', 'Documents', 'storage', 'file_storage', 'webdata', 'file', 'history'),
    join(home, 'Library', 'Application Support', 'NeteaseMusic', 'webdata', 'file', 'history'),
  ];
}

function readLocalNeteaseHistory() {
  for (const filePath of getNeteaseHistoryPaths()) {
    try {
      if (!existsSync(filePath)) continue;
      const raw = readFileSync(filePath, 'utf8');
      const parsed = parseNeteaseHistoryJson(raw);
      if (parsed) return parsed;
    } catch {
      // Permission or transient write error; try next path.
    }
  }
  return null;
}

function readLocalNeteaseLyricCache(songId) {
  if (!songId || !/^\d+$/.test(String(songId))) return null;
  const home = homedir();
  const candidates = [
    join(home, 'Library', 'Containers', 'com.netease.163music', 'Data', 'Caches', 'Lyric', String(songId)),
    join(home, 'Library', 'Containers', 'com.netease.163music', 'Data', 'Documents', 'storage', 'file_storage', 'webdata', 'lyric', String(songId)),
  ];
  for (const filePath of candidates) {
    try {
      if (!existsSync(filePath)) continue;
      const raw = readFileSync(filePath, 'utf8');
      const json = JSON.parse(raw);
      const lrc = json?.lrc?.lyric || json?.lyric || '';
      const tlyric = json?.tlyric?.lyric || '';
      const mainLines = parseLrc(lrc);
      if (mainLines.length > 0) {
        return mergeLyricsWithTranslation(mainLines, parseLrc(tlyric));
      }
    } catch {
      // Ignore invalid or unreadable cache.
    }
  }
  return null;
}

function findMediaControlBinary() {
  for (const candidate of MEDIA_CONTROL_CANDIDATES) {
    if (candidate.startsWith('/') && existsSync(candidate)) return candidate;
  }
  return 'media-control';
}

function parseMediaControlPayload(data, nowMs = Date.now()) {
  if (!data || typeof data !== 'object') return null;
  const title = typeof data.title === 'string' ? data.title.trim() : '';
  if (!title) return null;
  const bundleId = typeof data.bundleIdentifier === 'string' ? data.bundleIdentifier : '';
  const isNetease = !bundleId || /netease|163music/i.test(bundleId);
  if (!isNetease) return null;

  const artist = typeof data.artist === 'string' ? data.artist.trim() : '';
  const album = typeof data.album === 'string' ? data.album.trim() : '';
  const rawRate = Number(data.playbackRate);
  const playing =
    typeof data.playing === 'boolean'
      ? data.playing
      : Number.isFinite(rawRate) && rawRate > 0;
  const playbackRate = playing
    ? (Number.isFinite(rawRate) && rawRate > 0 ? rawRate : 1)
    : 0;

  const durationSec = Number.isFinite(Number(data.durationMicros))
    ? Math.max(0, Number(data.durationMicros) / 1e6)
    : Number.isFinite(Number(data.duration))
      ? Math.max(0, Number(data.duration))
      : 0;

  const baseElapsedSec = Number.isFinite(Number(data.elapsedTimeMicros))
    ? Math.max(0, Number(data.elapsedTimeMicros) / 1e6)
    : Number.isFinite(Number(data.elapsedTime))
      ? Math.max(0, Number(data.elapsedTime))
      : null;

  const elapsedNowSec = Number.isFinite(Number(data.elapsedTimeNowMicros))
    ? Math.max(0, Number(data.elapsedTimeNowMicros) / 1e6)
    : Number.isFinite(Number(data.elapsedTimeNow))
      ? Math.max(0, Number(data.elapsedTimeNow))
      : null;

  let timestampMs = null;
  if (Number.isFinite(Number(data.timestampEpochMicros))) {
    timestampMs = Number(data.timestampEpochMicros) / 1000;
  } else if (typeof data.timestamp === 'string' && data.timestamp.trim()) {
    const parsedTs = Date.parse(data.timestamp);
    if (Number.isFinite(parsedTs)) timestampMs = parsedTs;
  }

  let elapsedSec = 0;
  if (playing && baseElapsedSec !== null && timestampMs !== null) {
    // macOS MediaRemote elapsedTime is the position at `timestamp`; extrapolate live position.
    const driftSec = Math.max(0, (nowMs - timestampMs) / 1000);
    elapsedSec = baseElapsedSec + driftSec * playbackRate;
  } else if (elapsedNowSec !== null) {
    elapsedSec = elapsedNowSec;
  } else if (baseElapsedSec !== null) {
    elapsedSec = baseElapsedSec;
  }

  if (durationSec > 0) {
    elapsedSec = Math.min(durationSec, elapsedSec);
  }
  elapsedSec = Math.max(0, Number(elapsedSec.toFixed(3)));

  return {
    source: 'media-control',
    running: true,
    playing,
    playbackRate,
    elapsedSec,
    durationSec: Number(durationSec.toFixed(3)),
    anchorAtMs: nowMs,
    title,
    artist,
    album,
    songId: '',
  };
}

async function queryMediaControl() {
  const bin = findMediaControlBinary();
  const stdout = await execFileAsync(bin, ['get', '--no-artwork', '--micros', '--now']);
  const nowMs = Date.now();
  if (stdout && stdout.trim() && stdout.trim() !== 'null') {
    try {
      const parsed = parseMediaControlPayload(JSON.parse(stdout), nowMs);
      if (parsed) return parsed;
    } catch {
      // Fall through to bundle-specific query.
    }
  }

  // Fallback: query NetEase Cloud Music directly even if another app (e.g. browser) took Now Playing focus
  const neteaseOut = await execFileAsync(bin, [
    'get',
    '--bundle-id=com.netease.163music',
    '--no-artwork',
    '--micros',
    '--now',
  ]);
  if (!neteaseOut || !neteaseOut.trim() || neteaseOut.trim() === 'null') return null;
  try {
    const list = JSON.parse(neteaseOut);
    const entry = Array.isArray(list) ? list[0] : list;
    return parseMediaControlPayload(entry, Date.now());
  } catch {
    return null;
  }
}

async function isNeteaseProcessRunning() {
  const out = await execFileAsync('pgrep', ['-x', 'NeteaseMusic'], 1000);
  return Boolean(out && out.trim());
}

async function detectNowPlaying() {
  // 1. Prefer media-control (exact elapsedTime + play/pause state via macOS MediaRemote)
  const mc = await queryMediaControl();
  if (mc) {
    const localHist = readLocalNeteaseHistory();
    if (localHist && localHist.title.toLowerCase() === mc.title.toLowerCase()) {
      mc.songId = localHist.songId;
      if (!mc.artist && localHist.artist) mc.artist = localHist.artist;
      if (!mc.durationSec && localHist.durationSec) mc.durationSec = localHist.durationSec;
    }
    return mc;
  }

  // 2. Native zero-dependency fallback: check NeteaseMusic process + local history file
  const running = await isNeteaseProcessRunning();
  if (!running) {
    return {
      source: 'none',
      running: false,
      playing: false,
      elapsedSec: 0,
      durationSec: 0,
      title: '',
      artist: '',
      album: '',
      songId: '',
    };
  }

  const localHist = readLocalNeteaseHistory();
  if (localHist) {
    return {
      source: 'netease-history',
      running: true,
      playing: true,
      elapsedSec: 0,
      durationSec: localHist.durationSec,
      title: localHist.title,
      artist: localHist.artist,
      album: localHist.album,
      songId: localHist.songId,
    };
  }

  return {
    source: 'netease-idle',
    running: true,
    playing: false,
    elapsedSec: 0,
    durationSec: 0,
    title: '',
    artist: '',
    album: '',
    songId: '',
  };
}

async function fetchJsonWithTimeout(url, headers = {}, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: options.method || 'GET',
      body: options.body,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        ...headers,
      },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function pickBestNeteaseSong(songs, title, artist, durationSec) {
  if (!Array.isArray(songs) || songs.length === 0) return '';
  const normTitle = String(title || '').trim().toLowerCase();
  const normArtist = String(artist || '').trim().toLowerCase();
  let bestId = '';
  let bestScore = -Infinity;
  for (const song of songs) {
    if (!song || !song.id) continue;
    let score = 0;
    const sName = String(song.name || '').trim().toLowerCase();
    if (sName === normTitle) score += 60;
    else if (normTitle && (sName.includes(normTitle) || normTitle.includes(sName))) score += 30;
    const artists = Array.isArray(song.ar) ? song.ar : Array.isArray(song.artists) ? song.artists : [];
    const artistNames = artists.map((a) => String(a?.name || '').toLowerCase()).join(' ');
    if (normArtist && artistNames.includes(normArtist)) score += 35;
    const dtMs = Number(song.dt ?? song.duration ?? 0);
    if (durationSec > 0 && Number.isFinite(dtMs) && dtMs > 0) {
      const diff = Math.abs(dtMs / 1000 - durationSec);
      if (diff <= 3) score += 40;
      else if (diff <= 10) score += 20;
      else if (diff > 30) score -= 25;
    }
    if (score > bestScore) {
      bestScore = score;
      bestId = String(song.id);
    }
  }
  return bestId || (songs[0]?.id ? String(songs[0].id) : '');
}

async function queryNeteaseSongs(query) {
  const neteaseHeaders = {
    Referer: 'https://music.163.com/',
    Origin: 'https://music.163.com',
    Cookie: 'appver=2.9.7; os=pc',
  };
  // 1. cloudsearch/pc (POST) — most reliable on NetEase Cloud Music
  const cloud = await fetchJsonWithTimeout(
    'https://music.163.com/api/cloudsearch/pc',
    { ...neteaseHeaders, 'Content-Type': 'application/x-www-form-urlencoded' },
    { method: 'POST', body: `s=${encodeURIComponent(query)}&type=1&limit=6&offset=0` },
  );
  if (Array.isArray(cloud?.result?.songs) && cloud.result.songs.length > 0) {
    return cloud.result.songs;
  }
  // 2. legacy /api/search/get
  const legacy = await fetchJsonWithTimeout(
    `https://music.163.com/api/search/get?s=${encodeURIComponent(query)}&type=1&limit=6`,
    neteaseHeaders,
  );
  if (Array.isArray(legacy?.result?.songs) && legacy.result.songs.length > 0) {
    return legacy.result.songs;
  }
  // 3. web search endpoint
  const web = await fetchJsonWithTimeout(
    `https://music.163.com/api/search/get/web?s=${encodeURIComponent(query)}&type=1&limit=6`,
    neteaseHeaders,
  );
  return Array.isArray(web?.result?.songs) ? web.result.songs : [];
}

async function searchNeteaseSongId(title, artist, durationSec = 0) {
  const fullQuery = [title, artist].filter(Boolean).join(' ').trim();
  if (!fullQuery) return '';
  let songs = await queryNeteaseSongs(fullQuery);
  if (songs.length === 0 && title && artist) {
    // Retry with title only when MediaRemote artist is truncated or multi-artist
    songs = await queryNeteaseSongs(String(title).trim());
  }
  return pickBestNeteaseSong(songs, title, artist, durationSec);
}

async function fetchFromNeteaseApi(songId) {
  if (!songId) return null;
  const headers = {
    Referer: 'https://music.163.com/',
    Cookie: 'appver=2.9.7; os=pc',
  };
  const endpoints = [
    `https://music.163.com/api/song/lyric?id=${encodeURIComponent(songId)}&lv=1&kv=1&tv=-1`,
    `https://interface.music.163.com/api/song/lyric?id=${encodeURIComponent(songId)}&lv=1&kv=1&tv=-1`,
  ];
  for (const url of endpoints) {
    const data = await fetchJsonWithTimeout(url, headers);
    if (!data || typeof data !== 'object') continue;
    const mainLines = parseLrc(data?.lrc?.lyric || '');
    if (mainLines.length === 0) continue;
    const transLines = parseLrc(data?.tlyric?.lyric || '');
    return {
      provider: 'netease',
      synced: true,
      lines: mergeLyricsWithTranslation(mainLines, transLines),
    };
  }
  return null;
}

function extractLrclibResult(data) {
  if (!data || typeof data !== 'object') return null;
  if (typeof data.syncedLyrics === 'string' && data.syncedLyrics.trim()) {
    const lines = parseLrc(data.syncedLyrics);
    if (lines.length > 0) return { provider: 'lrclib', synced: true, lines };
  }
  if (typeof data.plainLyrics === 'string' && data.plainLyrics.trim()) {
    const lines = data.plainLyrics
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((text, idx) => ({ timeSec: idx * 4, text }));
    if (lines.length > 0) return { provider: 'lrclib-plain', synced: false, lines };
  }
  return null;
}

async function fetchFromLrclib(title, artist, durationSec = 0) {
  if (!title) return null;
  const lrclibHeaders = { 'Lrclib-Client': 'JackYun-Desktop/0.4.2' };

  // 1. Exact lookup
  const params = new URLSearchParams({ track_name: title });
  if (artist) params.set('artist_name', artist);
  const exact = await fetchJsonWithTimeout(`https://lrclib.net/api/get?${params.toString()}`, lrclibHeaders);
  const exactParsed = extractLrclibResult(exact);
  if (exactParsed?.synced) return exactParsed;

  // 2. Fuzzy search fallback (crucial when MediaRemote truncates multi-artist names like "茶理理 / TetraCalyx / Hanser" -> "茶理理")
  const searchUrls = [
    `https://lrclib.net/api/search?track_name=${encodeURIComponent(title)}`,
    ...(artist ? [`https://lrclib.net/api/search?q=${encodeURIComponent(`${title} ${artist}`)}`] : []),
  ];
  const normTitle = String(title).trim().toLowerCase();
  const normArtist = String(artist || '').trim().toLowerCase();
  let bestItem = null;
  let bestScore = -Infinity;

  for (const url of searchUrls) {
    const list = await fetchJsonWithTimeout(url, lrclibHeaders);
    if (!Array.isArray(list) || list.length === 0) continue;
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const hasSynced = typeof item.syncedLyrics === 'string' && item.syncedLyrics.trim().length > 0;
      const hasPlain = typeof item.plainLyrics === 'string' && item.plainLyrics.trim().length > 0;
      if (!hasSynced && !hasPlain) continue;
      let score = hasSynced ? 100 : 20;
      const tName = String(item.trackName || item.name || '').trim().toLowerCase();
      const aName = String(item.artistName || '').trim().toLowerCase();
      if (tName === normTitle) score += 50;
      else if (tName.includes(normTitle) || normTitle.includes(tName)) score += 20;
      if (normArtist && aName.includes(normArtist)) score += 30;
      if (durationSec > 0 && Number.isFinite(Number(item.duration)) && Number(item.duration) > 0) {
        const diff = Math.abs(Number(item.duration) - durationSec);
        if (diff <= 3) score += 45;
        else if (diff <= 10) score += 25;
        else if (diff > 25) score -= 30;
      }
      if (score > bestScore) {
        bestScore = score;
        bestItem = item;
      }
    }
    if (bestItem && bestScore >= 120) break;
  }

  return extractLrclibResult(bestItem) || exactParsed || null;
}

function putCache(key, entry) {
  if (lyricCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = lyricCache.keys().next().value;
    if (oldestKey !== undefined) lyricCache.delete(oldestKey);
  }
  lyricCache.set(key, { ...entry, fetchedAt: Date.now() });
}

async function fetchLyricsForTrack({ songId, title, artist, durationSec = 0, forceRefresh = false }) {
  const cacheKey = songId ? `id:${songId}` : `q:${title.toLowerCase()}::${artist.toLowerCase()}`;
  if (!forceRefresh) {
    const cached = lyricCache.get(cacheKey);
    if (cached) {
      const ttl = cached.provider === 'none' ? EMPTY_CACHE_TTL_MS : CACHE_TTL_MS;
      if (Date.now() - cached.fetchedAt < ttl) {
        return cached;
      }
    }
  }

  // 1. Check NetEase local lyric cache first (instant, works offline)
  if (songId) {
    const localLines = readLocalNeteaseLyricCache(songId);
    if (localLines && localLines.length > 0) {
      const result = { provider: 'netease-local', synced: true, lines: localLines };
      putCache(cacheKey, result);
      return result;
    }
  }

  // 2. Fetch from NetEase Cloud Music lyric API
  let resolvedSongId = songId;
  if (!resolvedSongId && title) {
    resolvedSongId = await searchNeteaseSongId(title, artist, durationSec);
  }
  if (resolvedSongId) {
    const netease = await fetchFromNeteaseApi(resolvedSongId);
    if (netease) {
      putCache(cacheKey, netease);
      return netease;
    }
  }

  // 3. Fallback to open-source LRCLIB (exact + fuzzy search)
  const lrclib = await fetchFromLrclib(title, artist, durationSec);
  if (lrclib) {
    putCache(cacheKey, lrclib);
    return lrclib;
  }

  const empty = { provider: 'none', synced: false, lines: [] };
  putCache(cacheKey, empty);
  return empty;
}

async function runPlaybackCommand(command) {
  const mcMap = {
    playpause: 'toggle-play-pause',
    play: 'play',
    pause: 'pause',
    next: 'next-track',
    prev: 'previous-track',
  };
  const mcCmd = mcMap[command];
  if (!mcCmd) return false;

  const mcBin = findMediaControlBinary();
  const mcOut = await execFileAsync(mcBin, [mcCmd], 1500);
  if (mcOut !== null) return true;

  // AppleScript fallback for NetEase Cloud Music menu shortcuts (Cmd+P / Cmd+Right / Cmd+Left)
  const keyScript =
    command === 'playpause' || command === 'play' || command === 'pause'
      ? 'tell application "System Events" to tell process "NeteaseMusic" to keystroke "p" using command down'
      : command === 'next'
        ? 'tell application "System Events" to tell process "NeteaseMusic" to key code 124 using command down'
        : 'tell application "System Events" to tell process "NeteaseMusic" to key code 123 using command down';

  const osaOut = await execFileAsync('osascript', ['-e', keyScript], 1500);
  return osaOut !== null;
}

// ── Microphone ↔ System Music Auto-Ducking (Ref-Counted) ────────────────────

const micDuckState = {
  /** @type {Set<string>} */
  tokens: new Set(),
  pausedByUs: false,
  /** @type {'media-control' | 'applescript' | null} */
  pausedMethod: null,
  /** @type {string[]} */
  pausedApps: [],
  /** @type {NodeJS.Timeout | null} */
  resumeTimer: null,
};

async function queryAnySystemMediaPlaying() {
  const bin = findMediaControlBinary();
  const stdout = await execFileAsync(bin, ['get', '--no-artwork', '--micros', '--now'], 900);
  if (stdout === null) return { available: false, playing: false, bundleId: '', title: '' };
  const trimmed = stdout.trim();
  if (!trimmed || trimmed === 'null') return { available: true, playing: false, bundleId: '', title: '' };
  try {
    const data = JSON.parse(trimmed);
    const bundleId = typeof data?.bundleIdentifier === 'string' ? data.bundleIdentifier : '';
    const rawRate = Number(data?.playbackRate);
    const playing =
      typeof data?.playing === 'boolean'
        ? data.playing
        : Number.isFinite(rawRate) && rawRate > 0;
    const isSelf = /jackyun/i.test(bundleId);
    return {
      available: true,
      playing: playing && !isSelf,
      bundleId,
      title: typeof data?.title === 'string' ? data.title.trim() : '',
    };
  } catch {
    return { available: true, playing: false, bundleId: '', title: '' };
  }
}

async function pauseAppleScriptPlayers() {
  const pausedApps = [];
  for (const appName of ['Music', 'Spotify']) {
    const stateOut = await execFileAsync(
      'osascript',
      ['-e', `if application "${appName}" is running then tell application "${appName}" to get player state as string`],
      800,
    );
    if (stateOut && /playing/i.test(stateOut)) {
      const ok = await execFileAsync('osascript', ['-e', `tell application "${appName}" to pause`], 800);
      if (ok !== null) pausedApps.push(appName);
    }
  }
  return pausedApps;
}

async function resumeAppleScriptPlayers(apps) {
  for (const appName of apps) {
    await execFileAsync('osascript', ['-e', `if application "${appName}" is running then tell application "${appName}" to play`], 900);
  }
}

async function pauseMusicForMic(token = 'default') {
  const key = String(token || 'default');
  if (micDuckState.resumeTimer) {
    clearTimeout(micDuckState.resumeTimer);
    micDuckState.resumeTimer = null;
  }
  micDuckState.tokens.add(key);

  if (micDuckState.pausedByUs) {
    return { ok: true, paused: true, alreadyPaused: true };
  }

  const mcState = await queryAnySystemMediaPlaying();
  if (mcState.available) {
    if (!mcState.playing) {
      return { ok: true, paused: false };
    }
    const bin = findMediaControlBinary();
    const res = await execFileAsync(bin, ['pause'], 900);
    if (res !== null) {
      micDuckState.pausedByUs = true;
      micDuckState.pausedMethod = 'media-control';
      micDuckState.pausedApps = [];
      return { ok: true, paused: true, method: 'media-control', title: mcState.title };
    }
    return { ok: false, paused: false };
  }

  // Fallback when media-control CLI is not installed
  const pausedApps = await pauseAppleScriptPlayers();
  if (pausedApps.length > 0) {
    micDuckState.pausedByUs = true;
    micDuckState.pausedMethod = 'applescript';
    micDuckState.pausedApps = pausedApps;
    return { ok: true, paused: true, method: 'applescript', apps: pausedApps };
  }
  return { ok: true, paused: false };
}

async function performSystemMusicResume() {
  if (micDuckState.tokens.size > 0 || !micDuckState.pausedByUs) return false;
  const method = micDuckState.pausedMethod;
  const apps = [...micDuckState.pausedApps];
  micDuckState.pausedByUs = false;
  micDuckState.pausedMethod = null;
  micDuckState.pausedApps = [];

  if (method === 'media-control') {
    const bin = findMediaControlBinary();
    const res = await execFileAsync(bin, ['play'], 1000);
    return res !== null;
  }
  if (method === 'applescript' && apps.length > 0) {
    await resumeAppleScriptPlayers(apps);
    return true;
  }
  return false;
}

async function resumeMusicAfterMic(token = 'default', immediate = false) {
  const key = String(token || 'default');
  if (key === '*') {
    micDuckState.tokens.clear();
  } else {
    micDuckState.tokens.delete(key);
  }

  if (micDuckState.tokens.size > 0) {
    return { ok: true, resumed: false, remaining: micDuckState.tokens.size };
  }
  if (!micDuckState.pausedByUs) {
    return { ok: true, resumed: false };
  }

  if (micDuckState.resumeTimer) {
    clearTimeout(micDuckState.resumeTimer);
    micDuckState.resumeTimer = null;
  }

  if (immediate) {
    const resumed = await performSystemMusicResume();
    return { ok: true, resumed };
  }

  micDuckState.resumeTimer = setTimeout(() => {
    micDuckState.resumeTimer = null;
    void performSystemMusicResume();
  }, 450);

  return { ok: true, scheduled: true };
}

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  response.end(JSON.stringify(payload));
}

function readJsonBody(request, maxBytes = 8192) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    request.on('data', (chunk) => {
      total += chunk.length;
      if (total <= maxBytes) chunks.push(chunk);
    });
    request.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch (err) {
        reject(err);
      }
    });
    request.on('error', reject);
  });
}

async function getLiveLyricsSnapshot() {
  const nowPlaying = await detectNowPlaying();
  if (!nowPlaying.title) {
    return {
      active: false,
      running: nowPlaying.running,
      playing: false,
      playbackRate: 0,
      source: nowPlaying.source,
      syncedTimeline: nowPlaying.source === 'media-control',
      track: null,
      lines: [],
      currentIndex: -1,
      currentLine: null,
      nextLine: null,
      fetchedAtMs: Date.now(),
    };
  }

  const lyricData = await fetchLyricsForTrack({
    songId: nowPlaying.songId,
    title: nowPlaying.title,
    artist: nowPlaying.artist,
    durationSec: nowPlaying.durationSec,
  });

  const responseNowMs = Date.now();
  const playbackRate = nowPlaying.playing
    ? (Number.isFinite(nowPlaying.playbackRate) && nowPlaying.playbackRate > 0 ? nowPlaying.playbackRate : 1)
    : 0;
  const postFetchDriftSec =
    nowPlaying.playing && nowPlaying.anchorAtMs
      ? Math.max(0, (responseNowMs - nowPlaying.anchorAtMs) / 1000) * playbackRate
      : 0;
  const rawElapsed = (Number.isFinite(nowPlaying.elapsedSec) ? nowPlaying.elapsedSec : 0) + postFetchDriftSec;
  const liveElapsedSec =
    nowPlaying.durationSec > 0
      ? Math.min(nowPlaying.durationSec, rawElapsed)
      : rawElapsed;

  const matched = findActiveLyricLine(lyricData.lines, liveElapsedSec);
  return {
    active: true,
    running: true,
    playing: nowPlaying.playing,
    playbackRate,
    source: nowPlaying.source,
    provider: lyricData.provider,
    synced: lyricData.synced,
    syncedTimeline: nowPlaying.source === 'media-control',
    elapsedSec: Number(liveElapsedSec.toFixed(3)),
    durationSec: nowPlaying.durationSec,
    track: {
      songId: nowPlaying.songId,
      title: nowPlaying.title,
      artist: nowPlaying.artist,
      album: nowPlaying.album,
    },
    lines: lyricData.lines,
    currentIndex: matched.index,
    currentLine: matched.current,
    nextLine: matched.next,
    fetchedAtMs: responseNowMs,
  };
}

function handleLyricsApi(request, response) {
  if (request.method === 'GET') {
    void (async () => {
      try {
        const snapshot = await getLiveLyricsSnapshot();
        return sendJson(response, 200, { result: snapshot });
      } catch (err) {
        return sendJson(response, 500, {
          error: err instanceof Error ? err.message : '歌词服务读取失败',
        });
      }
    })();
    return;
  }

  if (request.method === 'POST') {
    void (async () => {
      try {
        const body = await readJsonBody(request);
        if (body.action === 'control') {
          const ok = await runPlaybackCommand(String(body.command || ''));
          return sendJson(response, 200, { result: { ok } });
        }
        if (body.action === 'mic-pause') {
          const result = await pauseMusicForMic(body.token);
          return sendJson(response, 200, { result });
        }
        if (body.action === 'mic-resume') {
          const result = await resumeMusicAfterMic(body.token, Boolean(body.immediate));
          return sendJson(response, 200, { result });
        }
        if (body.action === 'clear-cache') {
          lyricCache.clear();
          return sendJson(response, 200, { result: { ok: true } });
        }
        return sendJson(response, 400, { error: 'Unsupported action' });
      } catch {
        return sendJson(response, 400, { error: 'Invalid payload' });
      }
    })();
    return;
  }

  sendJson(response, 405, { error: 'Method Not Allowed' });
}

module.exports = {
  handleLyricsApi,
  getLiveLyricsSnapshot,
  runPlaybackCommand,
  pauseMusicForMic,
  resumeMusicAfterMic,
  parseLrc,
  mergeLyricsWithTranslation,
  findActiveLyricLine,
  parseNeteaseHistoryJson,
  parseMediaControlPayload,
};
