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

const SUPPORTED_BUNDLE_IDS = {
  netease: ['com.netease.163music'],
  kugou: ['com.kugou.mac.Music'],
};

let lastActivePlayer = 'netease';
let lastActiveBundleId = 'com.netease.163music';
let lastKnownPlaying = false;

function detectPlayerFromBundleId(bundleId) {
  if (!bundleId) return 'netease';
  if (/netease|163music/i.test(bundleId)) return 'netease';
  if (/kugou|酷狗/i.test(bundleId)) return 'kugou';
  return null;
}

function parseMediaControlPayload(data, nowMs = Date.now()) {
  if (!data || typeof data !== 'object') return null;
  const title = typeof data.title === 'string' ? data.title.trim() : '';
  if (!title) return null;
  const bundleId = typeof data.bundleIdentifier === 'string' ? data.bundleIdentifier : '';
  const player = detectPlayerFromBundleId(bundleId);
  if (!player) return null;

  const artist = typeof data.artist === 'string' ? data.artist.trim() : '';
  const album = typeof data.album === 'string' ? data.album.trim() : '';
  const rawRate = Number(data.playbackRate);
  // Both Kugou (always) and NetEase (occasionally on macOS 26/27 resume) may report
  // `playing: false` while actively playing with `playbackRate: 1`.
  let playing = Boolean(data.playing) || (Number.isFinite(rawRate) && rawRate > 0);
  let playbackRate = playing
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
  } else if (!playing && baseElapsedSec !== null) {
    // When paused, freeze at MediaRemote's base elapsedTime instead of `--now` extrapolated time.
    elapsedSec = baseElapsedSec;
  } else if (elapsedNowSec !== null) {
    elapsedSec = elapsedNowSec;
  } else if (baseElapsedSec !== null) {
    elapsedSec = baseElapsedSec;
  }

  // On single-song repeat (especially Kugou Music), macOS MediaRemote often does not reset
  // `timestampEpochMicros` when the track loops back to 0:00, so extrapolated `elapsedSec`
  // keeps growing past `durationSec`. Wrap modulo `durationSec` so lyrics loop seamlessly!
  if (playing && durationSec > 0 && elapsedSec > durationSec) {
    if (!data.playing && !(Number.isFinite(rawRate) && rawRate > 0) && elapsedSec > Math.max(durationSec * 12, 3600)) {
      // Stale for >1h without any update and `playing: false` + `playbackRate: 0` -> treat as stopped
      playing = false;
      playbackRate = 0;
      elapsedSec = baseElapsedSec !== null ? Math.min(durationSec, baseElapsedSec) : 0;
    } else {
      elapsedSec = elapsedSec % durationSec;
    }
  } else if (durationSec > 0) {
    elapsedSec = Math.min(durationSec, elapsedSec);
  }
  elapsedSec = Math.max(0, Number(elapsedSec.toFixed(3)));

  return {
    source: 'media-control',
    player,
    bundleId: bundleId || (player === 'kugou' ? 'com.kugou.mac.Music' : 'com.netease.163music'),
    timestampMs: timestampMs || 0,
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

async function queryMediaControlByBundle(bin, bundleId) {
  const out = await execFileAsync(bin, [
    'get',
    `--bundle-id=${bundleId}`,
    '--no-artwork',
    '--micros',
    '--now',
  ]);
  if (!out || !out.trim() || out.trim() === 'null') return null;
  try {
    const list = JSON.parse(out);
    const entry = Array.isArray(list) ? list[0] : list;
    return parseMediaControlPayload(entry, Date.now());
  } catch {
    return null;
  }
}

function pickBestMediaCandidate(candidates, preferredBundleId = '') {
  const valid = candidates.filter(Boolean);
  if (valid.length === 0) return null;
  // Whichever player is actively playing always wins ("谁在播放谁显示")
  const playingOnes = valid.filter((c) => c.playing);
  const pool = playingOnes.length > 0 ? playingOnes : valid;
  pool.sort((a, b) => {
    if (b.timestampMs !== a.timestampMs) return b.timestampMs - a.timestampMs;
    const aPref = preferredBundleId && a.bundleId === preferredBundleId ? 1 : 0;
    const bPref = preferredBundleId && b.bundleId === preferredBundleId ? 1 : 0;
    return bPref - aPref;
  });
  return pool[0];
}

async function queryMediaControl() {
  const bin = findMediaControlBinary();
  const stdout = await execFileAsync(bin, ['get', '--no-artwork', '--micros', '--now']);
  if (stdout === null) {
    // media-control binary is unavailable / failed to execute
    return { available: false, candidate: null };
  }
  const nowMs = Date.now();
  let primaryCandidate = null;
  if (stdout.trim() && stdout.trim() !== 'null') {
    try {
      primaryCandidate = parseMediaControlPayload(JSON.parse(stdout), nowMs);
      // Fast path: if system Now Playing is NetEase or Kugou AND actively playing, show it immediately!
      if (primaryCandidate && primaryCandidate.playing) {
        return { available: true, candidate: primaryCandidate };
      }
    } catch {
      // Fall through to bundle-specific queries.
    }
  }

  // Query both NetEase Cloud Music and Kugou Music in parallel so whichever is playing wins
  const [neteaseCand, kugouCand] = await Promise.all([
    queryMediaControlByBundle(bin, SUPPORTED_BUNDLE_IDS.netease[0]),
    queryMediaControlByBundle(bin, SUPPORTED_BUNDLE_IDS.kugou[0]),
  ]);

  return {
    available: true,
    candidate: pickBestMediaCandidate(
      [primaryCandidate, neteaseCand, kugouCand],
      primaryCandidate?.bundleId || '',
    ),
  };
}

async function isNeteaseProcessRunning() {
  const out = await execFileAsync('pgrep', ['-x', 'NeteaseMusic'], 1000);
  return Boolean(out && out.trim());
}

async function isKugouProcessRunning() {
  const out = await execFileAsync('pgrep', ['-x', '酷狗音乐'], 1000);
  return Boolean(out && out.trim());
}

async function detectNowPlaying() {
  // 1. Prefer media-control (exact elapsedTime + play/pause state via macOS MediaRemote for both NetEase & Kugou)
  const { available: mcAvailable, candidate: mc } = await queryMediaControl();
  if (mc) {
    lastActivePlayer = mc.player || 'netease';
    lastActiveBundleId = mc.bundleId || (lastActivePlayer === 'kugou' ? 'com.kugou.mac.Music' : 'com.netease.163music');
    lastKnownPlaying = Boolean(mc.playing);
    if (mc.player === 'netease') {
      const localHist = readLocalNeteaseHistory();
      if (localHist && localHist.title.toLowerCase() === mc.title.toLowerCase()) {
        mc.songId = localHist.songId;
        if (!mc.artist && localHist.artist) mc.artist = localHist.artist;
        if (!mc.durationSec && localHist.durationSec) mc.durationSec = localHist.durationSec;
      }
    }
    return mc;
  }

  // When media-control IS available and returned neither NetEase nor Kugou, neither app is
  // currently active in MediaRemote — do NOT fall back to NetEase's stale history file with
  // fake `playing: true`, otherwise the lyrics pill never disappears when music stops/pauses!
  if (mcAvailable) {
    lastKnownPlaying = false;
    return {
      source: 'media-control-idle',
      player: '',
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

  // 2. Fallback ONLY when media-control CLI is not installed on this machine
  const [neteaseRunning, kugouRunning] = await Promise.all([
    isNeteaseProcessRunning(),
    isKugouProcessRunning(),
  ]);
  if (!neteaseRunning && !kugouRunning) {
    return {
      source: 'none',
      player: '',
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

  if (neteaseRunning) {
    const localHist = readLocalNeteaseHistory();
    if (localHist) {
      lastActivePlayer = 'netease';
      lastActiveBundleId = 'com.netease.163music';
      return {
        source: 'netease-history',
        player: 'netease',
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
  }

  return {
    source: kugouRunning && !neteaseRunning ? 'kugou-idle' : 'netease-idle',
    player: kugouRunning && !neteaseRunning ? 'kugou' : 'netease',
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

function stripTitleSubtitle(title) {
  const s = String(title || '').trim();
  const cleaned = s
    .replace(/\s*[\(（\[【][^\)）\]】]*[\)）\]】]\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || s;
}

function extractTitleSubtitle(title) {
  const m = String(title || '').match(/[\(（\[【]([^\)）\]】]{2,})[\)）\]】]/);
  return m ? m[1].trim() : '';
}

function splitArtistTokens(artist) {
  return String(artist || '')
    .split(/[\/,&、，]+/)
    .map((t) => t.trim())
    .filter(Boolean);
}

function extractVersionTag(title) {
  const s = String(title || '').toLowerCase();
  if (/英文版|english\s*ver|eng\.?\s*ver|\(en\)|（en）/.test(s)) return 'en';
  if (/日文版|日语版|japanese\s*ver|jp\.?\s*ver|\(jp\)|（jp）/.test(s)) return 'ja';
  if (/中文版|国语版|chinese\s*ver|cn\.?\s*ver|\(cn\)|（cn）/.test(s)) return 'zh';
  if (/韩文版|韩语版|korean\s*ver|kr\.?\s*ver/.test(s)) return 'ko';
  if (/伴奏|instrumental|off\s*vocal|inst\./.test(s)) return 'inst';
  return '';
}

function lyricsConflictWithVersionTag(lines, wantedVersionTag) {
  if (!wantedVersionTag || !Array.isArray(lines) || lines.length === 0) return false;
  const sample = lines.slice(0, 12).map((l) => String(l?.text || '')).join(' ');
  const kanaCount = (sample.match(/[\u3040-\u30ff]/g) || []).length;
  const hangulCount = (sample.match(/[\uac00-\ud7af]/g) || []).length;
  const latinCount = (sample.match(/[a-zA-Z]/g) || []).length;
  if (wantedVersionTag === 'en' && (kanaCount >= 8 || hangulCount >= 8) && latinCount < 20) return true;
  if (wantedVersionTag === 'zh' && (kanaCount >= 8 || hangulCount >= 8)) return true;
  return false;
}

function pickBestNeteaseSong(songs, title, artist, durationSec) {
  if (!Array.isArray(songs) || songs.length === 0) return '';
  const normTitle = String(title || '').trim().toLowerCase();
  const cleanTitle = stripTitleSubtitle(title).toLowerCase();
  const subTitle = extractTitleSubtitle(title).toLowerCase();
  const wantedVer = extractVersionTag(title);
  const normArtist = String(artist || '').trim().toLowerCase();
  const artistTokens = splitArtistTokens(normArtist).filter((t) => t.length >= 2);
  let bestId = '';
  let bestScore = -Infinity;
  for (const song of songs) {
    if (!song || !song.id) continue;
    let score = 0;
    const sName = String(song.name || '').trim().toLowerCase();
    const sClean = stripTitleSubtitle(sName).toLowerCase();
    const aliases = [
      ...(Array.isArray(song.alia) ? song.alia : []),
      ...(Array.isArray(song.tns) ? song.tns : []),
    ].map((a) => String(a || '').trim().toLowerCase());
    const exactFullTitle = sName === normTitle;
    const exactTitle =
      exactFullTitle ||
      (cleanTitle && (sName === cleanTitle || sClean === cleanTitle)) ||
      (subTitle && aliases.some((a) => a === subTitle));
    const partialTitle =
      (normTitle && (sName.includes(normTitle) || normTitle.includes(sName))) ||
      (cleanTitle && (sName.includes(cleanTitle) || cleanTitle.includes(sClean))) ||
      (subTitle && (sName.includes(subTitle) || aliases.some((a) => a.includes(subTitle))));
    if (exactFullTitle) score += 85;
    else if (exactTitle) score += 60;
    else if (partialTitle) score += 30;
    else continue;

    // Version tag matching (e.g. 英文版 vs 日文版 vs 中文版 vs 伴奏)
    const candVer = extractVersionTag(`${sName} ${aliases.join(' ')}`);
    if (wantedVer) {
      if (candVer === wantedVer) score += 55;
      else if (candVer && candVer !== wantedVer) score -= 75;
    } else if (candVer === 'inst') {
      score -= 60;
    }

    const artists = Array.isArray(song.ar) ? song.ar : Array.isArray(song.artists) ? song.artists : [];
    const artistNames = artists.map((a) => String(a?.name || '').toLowerCase()).join(' ');
    const artistMatched =
      !normArtist ||
      artistNames.includes(normArtist) ||
      artistTokens.some((tok) => artistNames.includes(tok));
    if (normArtist) {
      if (artistMatched) score += 45;
      else score -= 45;
    }

    const dtMs = Number(song.dt ?? song.duration ?? 0);
    let durationClose = false;
    if (durationSec > 0 && Number.isFinite(dtMs) && dtMs > 0) {
      const diff = Math.abs(dtMs / 1000 - durationSec);
      if (diff <= 3) {
        score += 40;
        durationClose = true;
      } else if (diff <= 10) {
        score += 18;
      } else if (diff > 25) {
        score -= 35;
      }
    }

    // Never return a totally unrelated song with a different artist when artist is known
    if (normArtist && !artistMatched && !(exactTitle && durationClose)) {
      continue;
    }
    if (score > bestScore) {
      bestScore = score;
      bestId = String(song.id);
    }
  }
  return bestScore >= 40 ? bestId : '';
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
    { method: 'POST', body: `s=${encodeURIComponent(query)}&type=1&limit=10&offset=0` },
  );
  if (Array.isArray(cloud?.result?.songs) && cloud.result.songs.length > 0) {
    return cloud.result.songs;
  }
  // 2. legacy /api/search/get
  const legacy = await fetchJsonWithTimeout(
    `https://music.163.com/api/search/get?s=${encodeURIComponent(query)}&type=1&limit=10`,
    neteaseHeaders,
  );
  if (Array.isArray(legacy?.result?.songs) && legacy.result.songs.length > 0) {
    return legacy.result.songs;
  }
  // 3. web search endpoint
  const web = await fetchJsonWithTimeout(
    `https://music.163.com/api/search/get/web?s=${encodeURIComponent(query)}&type=1&limit=10`,
    neteaseHeaders,
  );
  return Array.isArray(web?.result?.songs) ? web.result.songs : [];
}

async function searchNeteaseSongId(title, artist, durationSec = 0) {
  const cleanTitle = stripTitleSubtitle(title);
  const subTitle = extractTitleSubtitle(title);
  const wantedVer = extractVersionTag(title);
  const firstArtist = splitArtistTokens(artist)[0] || '';
  const queries = Array.from(
    new Set(
      [
        ...(wantedVer ? [[title, firstArtist].filter(Boolean).join(' ').trim()] : []),
        [cleanTitle, firstArtist].filter(Boolean).join(' ').trim(),
        [title, artist].filter(Boolean).join(' ').trim(),
        String(title || '').trim(),
        cleanTitle,
        subTitle && !wantedVer ? [subTitle, firstArtist].filter(Boolean).join(' ').trim() : '',
      ].filter(Boolean),
    ),
  );
  for (const q of queries) {
    const songs = await queryNeteaseSongs(q);
    const hit = pickBestNeteaseSong(songs, title, artist, durationSec);
    if (hit) return hit;
  }
  return '';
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
  const lrclibHeaders = { 'Lrclib-Client': 'JackYun-Desktop/0.4.6' };
  const cleanTitle = stripTitleSubtitle(title);
  const firstArtist = splitArtistTokens(artist)[0] || '';

  // 1. Exact lookup (try cleaned title + primary artist if parenthesized subtitle exists)
  const params = new URLSearchParams({ track_name: cleanTitle });
  if (firstArtist) params.set('artist_name', firstArtist);
  const exact = await fetchJsonWithTimeout(`https://lrclib.net/api/get?${params.toString()}`, lrclibHeaders);
  const exactParsed = extractLrclibResult(exact);
  if (exactParsed?.synced) return exactParsed;

  // 2. Fuzzy search fallback (handles multi-artist strings & parenthesized CJK subtitles)
  const searchUrls = Array.from(
    new Set([
      `https://lrclib.net/api/search?track_name=${encodeURIComponent(cleanTitle)}`,
      ...(firstArtist ? [`https://lrclib.net/api/search?q=${encodeURIComponent(`${cleanTitle} ${firstArtist}`)}`] : []),
      ...(cleanTitle !== title ? [`https://lrclib.net/api/search?track_name=${encodeURIComponent(title)}`] : []),
    ]),
  );
  const normTitle = cleanTitle.toLowerCase();
  const wantedVer = extractVersionTag(title);
  const normArtist = String(artist || '').trim().toLowerCase();
  const artistTokens = splitArtistTokens(normArtist).filter((t) => t.length >= 2);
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
      const tName = stripTitleSubtitle(item.trackName || item.name || '').toLowerCase();
      const aName = String(item.artistName || '').trim().toLowerCase();
      const artistMatched = !normArtist || aName.includes(normArtist) || artistTokens.some((tok) => aName.includes(tok));
      if (tName === normTitle) score += 50;
      else if (tName.includes(normTitle) || normTitle.includes(tName)) score += 20;
      else continue;
      if (normArtist) {
        if (artistMatched) score += 35;
        else continue; // Never return an unrelated artist's lyrics
      }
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

  const parsed = extractLrclibResult(bestItem) || exactParsed || null;
  if (parsed && lyricsConflictWithVersionTag(parsed.lines, wantedVer)) return null;
  return parsed;
}

function putCache(key, entry) {
  if (lyricCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = lyricCache.keys().next().value;
    if (oldestKey !== undefined) lyricCache.delete(oldestKey);
  }
  lyricCache.set(key, { ...entry, fetchedAt: Date.now() });
}

async function fetchFromKugouApi(title, artist = '', durationSec = 0) {
  if (!title) return null;
  const durationMs = durationSec > 0 ? Math.round(durationSec * 1000) : '';
  const cleanTitle = stripTitleSubtitle(title);
  const subTitle = extractTitleSubtitle(title);
  const firstArtist = splitArtistTokens(artist)[0] || '';
  // Kugou's lyric search API expects `Artist - Title` (not `Title - Artist`)!
  const keywords = Array.from(
    new Set(
      [
        firstArtist ? `${firstArtist} - ${cleanTitle}` : '',
        artist ? `${artist} - ${title}` : '',
        cleanTitle,
        subTitle ? (firstArtist ? `${firstArtist} - ${subTitle}` : subTitle) : '',
        String(title).trim(),
      ].filter(Boolean),
    ),
  );

  let candidates = [];
  for (const keyword of keywords) {
    const searchUrl = `https://lyrics.kugou.com/search?ver=1&man=yes&client=pc&keyword=${encodeURIComponent(keyword)}${durationMs ? `&duration=${durationMs}` : ''}`;
    const searchRes = await fetchJsonWithTimeout(searchUrl, { Referer: 'https://www.kugou.com/' });
    const list = Array.isArray(searchRes?.candidates) ? searchRes.candidates : [];
    if (list.length > 0) {
      candidates = list;
      break;
    }
  }
  if (candidates.length === 0) return null;

  const normTitle = cleanTitle.toLowerCase();
  const wantedVer = extractVersionTag(title);
  const normArtist = String(artist || '').trim().toLowerCase();
  const artistTokens = splitArtistTokens(normArtist).filter((t) => t.length >= 2);
  let best = null;
  let bestScore = -Infinity;
  for (const cand of candidates.slice(0, 8)) {
    if (!cand?.id || !cand?.accesskey) continue;
    let score = Number(cand.score) || 0;
    const rawSong = String(cand.song || '').trim().toLowerCase();
    const sName = stripTitleSubtitle(rawSong).toLowerCase();
    const aName = String(cand.singer || '').trim().toLowerCase();
    const exactTitle = sName === normTitle || rawSong === String(title || '').trim().toLowerCase();
    if (exactTitle) score += 50;
    else if (sName.includes(normTitle) || normTitle.includes(sName)) score += 20;
    else continue;

    const artistMatched =
      !normArtist ||
      aName.includes(normArtist) ||
      artistTokens.some((tok) => aName.includes(tok));
    if (normArtist) {
      if (artistMatched) score += 45;
      else score -= 60;
    }

    const candVer = extractVersionTag(rawSong);
    if (wantedVer) {
      if (candVer === wantedVer) score += 50;
      else if (candVer && candVer !== wantedVer) score -= 75;
    }

    let durationClose = false;
    if (durationSec > 0 && Number(cand.duration) > 0) {
      const diff = Math.abs(Number(cand.duration) / 1000 - durationSec);
      if (diff <= 2.5) {
        score += 45;
        durationClose = true;
      } else if (diff <= 6) {
        score += 20;
      } else if (diff > 12) {
        score -= 45;
      } else if (diff > 8) {
        score -= 20;
      }
    }

    // Strict artist gate: NEVER return an unrelated artist's song (e.g. a Japanese "Appetite" when playing 鸣潮先约电台)
    if (normArtist && !artistMatched && !(exactTitle && durationClose && !wantedVer)) {
      continue;
    }
    if (score > bestScore) {
      bestScore = score;
      best = cand;
    }
  }
  if (!best?.id || !best?.accesskey || bestScore < 45) return null;

  const dlUrl = `https://lyrics.kugou.com/download?ver=1&client=pc&id=${encodeURIComponent(best.id)}&accesskey=${encodeURIComponent(best.accesskey)}&fmt=lrc&charset=utf8`;
  const dlRes = await fetchJsonWithTimeout(dlUrl, { Referer: 'https://www.kugou.com/' });
  if (!dlRes || typeof dlRes.content !== 'string' || !dlRes.content.trim()) return null;
  try {
    const lrcText = Buffer.from(dlRes.content, 'base64').toString('utf8');
    const lines = parseLrc(lrcText);
    if (lines.length === 0) return null;
    if (lyricsConflictWithVersionTag(lines, wantedVer)) return null;
    return { provider: 'kugou', synced: true, lines };
  } catch {
    return null;
  }
}

/** @type {Map<string, 'auto' | 'kugou' | 'netease' | 'lrclib'>} */
const preferredProviderByTrack = new Map();

async function fetchLyricsForTrack({ songId, title, artist, durationSec = 0, player = 'netease', forceRefresh = false }) {
  const prefKey = `${title.toLowerCase()}::${artist.toLowerCase()}`;
  const preferred = preferredProviderByTrack.get(prefKey) || 'auto';
  const cacheKey = `${preferred}:${songId ? `id:${songId}` : `q:${player}:${prefKey}`}`;
  if (!forceRefresh) {
    const cached = lyricCache.get(cacheKey);
    if (cached) {
      const ttl = cached.provider === 'none' ? EMPTY_CACHE_TTL_MS : CACHE_TTL_MS;
      if (Date.now() - cached.fetchedAt < ttl) {
        return cached;
      }
    }
  }

  // Honor explicit user-selected lyric provider when requested
  if (preferred === 'kugou' && title) {
    const kugou = await fetchFromKugouApi(title, artist, durationSec);
    if (kugou) {
      putCache(cacheKey, kugou);
      return kugou;
    }
  } else if (preferred === 'netease' && title) {
    const resolvedSongId = songId || (await searchNeteaseSongId(title, artist, durationSec));
    if (resolvedSongId) {
      const netease = await fetchFromNeteaseApi(resolvedSongId);
      if (netease) {
        putCache(cacheKey, netease);
        return netease;
      }
    }
  } else if (preferred === 'lrclib' && title) {
    const lrclib = await fetchFromLrclib(title, artist, durationSec);
    if (lrclib) {
      putCache(cacheKey, lrclib);
      return lrclib;
    }
  }

  // When Kugou Music is playing, try Kugou Lyric API first (handles Kugou-exclusive tracks seamlessly)
  if (player === 'kugou' && title) {
    const kugou = await fetchFromKugouApi(title, artist, durationSec);
    if (kugou) {
      putCache(cacheKey, kugou);
      return kugou;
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

  // 3. Cross-fallback to Kugou Lyric API if NetEase didn't have it
  if (player !== 'kugou' && title) {
    const kugouFallback = await fetchFromKugouApi(title, artist, durationSec);
    if (kugouFallback) {
      putCache(cacheKey, kugouFallback);
      return kugouFallback;
    }
  }

  // 4. Fallback to open-source LRCLIB (exact + fuzzy search)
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
  let mcCmd = mcMap[command];
  if (!mcCmd) return false;

  // Kugou Music's MediaRemote supportedCommands only exposes Play (0), Pause (1),
  // NextTrack (4), and PreviousTrack (5) — it ignores TogglePlayPause (2)!
  if (command === 'playpause' && lastActivePlayer === 'kugou') {
    mcCmd = lastKnownPlaying ? 'pause' : 'play';
  }

  const mcBin = findMediaControlBinary();
  // Note: media-control control commands do NOT accept --bundle-id (only `get` does).
  const mcOut = await execFileAsync(mcBin, [mcCmd], 1500);
  if (mcOut !== null) {
    if (mcCmd === 'play') lastKnownPlaying = true;
    else if (mcCmd === 'pause') lastKnownPlaying = false;
    else if (mcCmd === 'toggle-play-pause') lastKnownPlaying = !lastKnownPlaying;
    return true;
  }

  // AppleScript fallback targeting the currently active music app (Kugou or NetEase)
  const targetProcess = lastActivePlayer === 'kugou' ? '酷狗音乐' : 'NeteaseMusic';
  const keyScript =
    command === 'playpause' || command === 'play' || command === 'pause'
      ? (lastActivePlayer === 'kugou'
          ? `tell application "System Events" to tell process "${targetProcess}" to key code 49`
          : `tell application "System Events" to tell process "${targetProcess}" to keystroke "p" using command down`)
      : command === 'next'
        ? `tell application "System Events" to tell process "${targetProcess}" to key code 124 using command down`
        : `tell application "System Events" to tell process "${targetProcess}" to key code 123 using command down`;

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
      player: nowPlaying.player || '',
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
    player: nowPlaying.player || 'netease',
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
    player: nowPlaying.player || 'netease',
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

const artworkCache = new Map();
const MAX_ARTWORK_CACHE = 16;

async function fetchCurrentArtworkDataUrl(bundleId = '') {
  const bin = findMediaControlBinary();
  const args = bundleId ? ['get', `--bundle-id=${bundleId}`] : ['get'];
  const stdout = await execFileAsync(bin, args, 2200);
  if (!stdout || !stdout.trim() || stdout.trim() === 'null') return '';
  try {
    const parsed = JSON.parse(stdout);
    const entry = Array.isArray(parsed) ? parsed[0] : parsed;
    if (!entry || typeof entry.artworkData !== 'string' || !entry.artworkData.trim()) return '';
    const mime = typeof entry.artworkMimeType === 'string' && entry.artworkMimeType.startsWith('image/')
      ? entry.artworkMimeType
      : 'image/jpeg';
    return `data:${mime};base64,${entry.artworkData.trim()}`;
  } catch {
    return '';
  }
}

async function getCachedArtwork(trackKey, bundleId = '') {
  if (!trackKey) return '';
  if (artworkCache.has(trackKey)) return artworkCache.get(trackKey);
  const dataUrl = await fetchCurrentArtworkDataUrl(bundleId);
  if (artworkCache.size >= MAX_ARTWORK_CACHE) {
    const oldest = artworkCache.keys().next().value;
    if (oldest !== undefined) artworkCache.delete(oldest);
  }
  artworkCache.set(trackKey, dataUrl);
  return dataUrl;
}

async function seekPlayback(positionSec) {
  const pos = Number(positionSec);
  if (!Number.isFinite(pos) || pos < 0) return false;
  const bin = findMediaControlBinary();
  const out = await execFileAsync(bin, ['seek', pos.toFixed(2)], 1500);
  return out !== null;
}

async function getSystemVolume() {
  const out = await execFileAsync('osascript', ['-e', 'output volume of (get volume settings)'], 1000);
  const num = Number(String(out || '').trim());
  return Number.isFinite(num) ? Math.max(0, Math.min(100, Math.round(num))) : null;
}

async function setSystemVolume(level) {
  const num = Math.max(0, Math.min(100, Math.round(Number(level))));
  if (!Number.isFinite(num)) return false;
  const out = await execFileAsync('osascript', ['-e', `set volume output volume ${num}`], 1000);
  return out !== null;
}

async function openMusicApp(player) {
  const appName = player === 'kugou' ? '酷狗音乐' : player === 'netease' ? 'NeteaseMusic' : '';
  if (!appName) return false;
  const out = await execFileAsync('open', ['-a', appName], 2000);
  return out !== null;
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
        if (body.action === 'seek') {
          const ok = await seekPlayback(body.positionSec);
          return sendJson(response, 200, { result: { ok } });
        }
        if (body.action === 'get-volume') {
          const volume = await getSystemVolume();
          return sendJson(response, 200, { result: { volume } });
        }
        if (body.action === 'set-volume') {
          const ok = await setSystemVolume(body.volume);
          return sendJson(response, 200, { result: { ok } });
        }
        if (body.action === 'open-app') {
          const ok = await openMusicApp(String(body.player || ''));
          return sendJson(response, 200, { result: { ok } });
        }
        if (body.action === 'get-artwork') {
          const key = String(body.trackKey || '').trim();
          const bundleId = body.player === 'kugou' ? 'com.kugou.mac.Music' : body.player === 'netease' ? 'com.netease.163music' : '';
          const dataUrl = await getCachedArtwork(key, bundleId);
          return sendJson(response, 200, { result: { artworkUrl: dataUrl } });
        }
        if (body.action === 'mic-pause') {
          const result = await pauseMusicForMic(body.token);
          return sendJson(response, 200, { result });
        }
        if (body.action === 'mic-resume') {
          const result = await resumeMusicAfterMic(body.token, Boolean(body.immediate));
          return sendJson(response, 200, { result });
        }
        if (body.action === 'lookup') {
          const title = String(body.title || '').trim();
          const artist = String(body.artist || '').trim();
          const durationSec = Number(body.durationSec) || 0;
          const prov = String(body.provider || 'auto').trim().toLowerCase();
          if (!title) return sendJson(response, 200, { result: { provider: 'none', synced: false, lines: [] } });
          if (['kugou', 'netease', 'lrclib'].includes(prov)) {
            preferredProviderByTrack.set(`${title.toLowerCase()}::${artist.toLowerCase()}`, /** @type {'kugou'|'netease'|'lrclib'} */ (prov));
          } else if (prov === 'auto') {
            preferredProviderByTrack.delete(`${title.toLowerCase()}::${artist.toLowerCase()}`);
          }
          const result = await fetchLyricsForTrack({
            songId: '',
            title,
            artist,
            durationSec,
            player: prov === 'kugou' ? 'kugou' : 'netease',
            forceRefresh: Boolean(body.forceRefresh),
          });
          return sendJson(response, 200, { result });
        }
        if (body.action === 'switch-provider') {
          const title = String(body.title || '').trim().toLowerCase();
          const artist = String(body.artist || '').trim().toLowerCase();
          const prov = String(body.provider || 'auto').trim().toLowerCase();
          if (title && ['auto', 'kugou', 'netease', 'lrclib'].includes(prov)) {
            const prefKey = `${title}::${artist}`;
            if (prov === 'auto') preferredProviderByTrack.delete(prefKey);
            else preferredProviderByTrack.set(prefKey, /** @type {'kugou'|'netease'|'lrclib'} */ (prov));
          }
          lyricCache.clear();
          const snapshot = await getLiveLyricsSnapshot();
          return sendJson(response, 200, { result: snapshot });
        }
        if (body.action === 'clear-cache') {
          lyricCache.clear();
          artworkCache.clear();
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
  detectPlayerFromBundleId,
  pickBestMediaCandidate,
};
