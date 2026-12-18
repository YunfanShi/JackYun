'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFile } = require('node:child_process');
const { atomicWriteFileSync, ensurePrivateDirSync } = require('./safe-fs.cjs');
const { parseLrc } = require('./lyrics-api.cjs');

const AUDIO_EXT_MIME = {
  '.mp3': 'audio/mpeg',
  '.flac': 'audio/flac',
  '.m4a': 'audio/mp4',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.aac': 'audio/aac',
  '.opus': 'audio/opus',
};

const MAX_SCAN_DEPTH = 6;
const MAX_SCAN_TRACKS = 2000;
const MAX_HEADER_READ = 2 * 1024 * 1024; // 2MB covers ID3v2 / FLAC tags + embedded artwork

function getDataDir() {
  const fromEnv = String(process.env.JACKYUN_DATA_DIR || '').trim();
  if (fromEnv) return fromEnv;
  return path.join(os.homedir(), 'Library', 'Application Support', 'top.jackyun.desktop');
}

function getLibraryFilePath() {
  const dir = getDataDir();
  ensurePrivateDirSync(dir);
  return path.join(dir, 'local-music-library.json');
}

function makeTrackId(filePath) {
  return crypto.createHash('sha1').update(filePath).digest('hex').slice(0, 16);
}

function decodeId3Text(buf) {
  if (!buf || buf.length === 0) return '';
  const enc = buf[0];
  const body = buf.subarray(1);
  if (enc === 0) {
    return body.toString('latin1').replace(/\0+$/, '').trim();
  }
  if (enc === 3) {
    return body.toString('utf8').replace(/\0+$/, '').trim();
  }
  if (enc === 1 || enc === 2) {
    let start = 0;
    let isBe = enc === 2;
    if (body.length >= 2) {
      if (body[0] === 0xff && body[1] === 0xfe) {
        isBe = false;
        start = 2;
      } else if (body[0] === 0xfe && body[1] === 0xff) {
        isBe = true;
        start = 2;
      }
    }
    const slice = body.subarray(start);
    if (isBe) {
      const swapped = Buffer.allocUnsafe(slice.length - (slice.length % 2));
      for (let i = 0; i + 1 < slice.length; i += 2) {
        swapped[i] = slice[i + 1];
        swapped[i + 1] = slice[i];
      }
      return swapped.toString('utf16le').replace(/\0+$/, '').trim();
    }
    return slice.toString('utf16le').replace(/\0+$/, '').trim();
  }
  return body.toString('utf8').replace(/\0+$/, '').trim();
}

function parseId3v2(buffer, extractCover = false) {
  const meta = { title: '', artist: '', album: '', hasCover: false, cover: null };
  if (!buffer || buffer.length < 10) return meta;
  if (buffer.toString('ascii', 0, 3) !== 'ID3') return meta;

  const majorVer = buffer[3];
  const tagSize =
    ((buffer[6] & 0x7f) << 21) |
    ((buffer[7] & 0x7f) << 14) |
    ((buffer[8] & 0x7f) << 7) |
    (buffer[9] & 0x7f);
  const limit = Math.min(buffer.length, 10 + tagSize);
  let pos = 10;

  while (pos + 10 <= limit) {
    const frameId = buffer.toString('ascii', pos, pos + 4);
    if (!/^[A-Z0-9]{4}$/.test(frameId)) break;
    const frameSize =
      majorVer === 4
        ? ((buffer[pos + 4] & 0x7f) << 21) |
          ((buffer[pos + 5] & 0x7f) << 14) |
          ((buffer[pos + 6] & 0x7f) << 7) |
          (buffer[pos + 7] & 0x7f)
        : buffer.readUInt32BE(pos + 4);
    if (frameSize <= 0 || pos + 10 + frameSize > limit) break;

    const payload = buffer.subarray(pos + 10, pos + 10 + frameSize);
    if (frameId === 'TIT2' && !meta.title) meta.title = decodeId3Text(payload);
    else if (frameId === 'TPE1' && !meta.artist) meta.artist = decodeId3Text(payload);
    else if (frameId === 'TALB' && !meta.album) meta.album = decodeId3Text(payload);
    else if (frameId === 'APIC' && payload.length > 16) {
      meta.hasCover = true;
      if (extractCover && !meta.cover) {
        const enc = payload[0];
        const mimeEnd = payload.indexOf(0, 1);
        if (mimeEnd > 1) {
          const mime = payload.toString('ascii', 1, mimeEnd) || 'image/jpeg';
          let descEnd = mimeEnd + 2; // skip null + picture type byte
          if (enc === 1 || enc === 2) {
            while (descEnd + 1 < payload.length) {
              if (payload[descEnd] === 0 && payload[descEnd + 1] === 0) {
                descEnd += 2;
                break;
              }
              descEnd += 2;
            }
          } else {
            const z = payload.indexOf(0, descEnd);
            descEnd = z >= 0 ? z + 1 : descEnd;
          }
          if (descEnd < payload.length) {
            meta.cover = {
              mime: mime.startsWith('image/') ? mime : 'image/jpeg',
              data: payload.subarray(descEnd),
            };
          }
        }
      }
    }
    pos += 10 + frameSize;
  }
  return meta;
}

function parseFlac(buffer, extractCover = false) {
  const meta = { title: '', artist: '', album: '', hasCover: false, cover: null };
  if (!buffer || buffer.length < 8) return meta;
  if (buffer.toString('ascii', 0, 4) !== 'fLaC') return meta;

  let pos = 4;
  while (pos + 4 <= buffer.length) {
    const header = buffer[pos];
    const isLast = (header & 0x80) !== 0;
    const blockType = header & 0x7f;
    const blockLen = (buffer[pos + 1] << 16) | (buffer[pos + 2] << 8) | buffer[pos + 3];
    pos += 4;
    if (pos + blockLen > buffer.length) break;

    if (blockType === 4) {
      // VORBIS_COMMENT
      let cPos = pos;
      if (cPos + 4 <= pos + blockLen) {
        const vendorLen = buffer.readUInt32LE(cPos);
        cPos += 4 + vendorLen;
        if (cPos + 4 <= pos + blockLen) {
          const count = buffer.readUInt32LE(cPos);
          cPos += 4;
          for (let i = 0; i < count && cPos + 4 <= pos + blockLen; i += 1) {
            const len = buffer.readUInt32LE(cPos);
            cPos += 4;
            if (cPos + len > pos + blockLen) break;
            const entry = buffer.toString('utf8', cPos, cPos + len);
            const eq = entry.indexOf('=');
            if (eq > 0) {
              const key = entry.slice(0, eq).toUpperCase();
              const val = entry.slice(eq + 1).trim();
              if (key === 'TITLE' && !meta.title) meta.title = val;
              else if (key === 'ARTIST' && !meta.artist) meta.artist = val;
              else if (key === 'ALBUM' && !meta.album) meta.album = val;
            }
            cPos += len;
          }
        }
      }
    } else if (blockType === 6) {
      // PICTURE
      meta.hasCover = true;
      if (extractCover && !meta.cover && blockLen > 32) {
        let pPos = pos + 4; // skip picture type
        const mimeLen = buffer.readUInt32BE(pPos);
        pPos += 4;
        const mime = buffer.toString('ascii', pPos, pPos + mimeLen) || 'image/jpeg';
        pPos += mimeLen;
        const descLen = buffer.readUInt32BE(pPos);
        pPos += 4 + descLen + 16; // skip width/height/depth/colors
        if (pPos + 4 <= pos + blockLen) {
          const dataLen = buffer.readUInt32BE(pPos);
          pPos += 4;
          if (pPos + dataLen <= pos + blockLen) {
            meta.cover = {
              mime: mime.startsWith('image/') ? mime : 'image/jpeg',
              data: buffer.subarray(pPos, pPos + dataLen),
            };
          }
        }
      }
    }

    pos += blockLen;
    if (isLast) break;
  }
  return meta;
}

function readAudioHeader(filePath, maxBytes = MAX_HEADER_READ) {
  let fd = -1;
  try {
    fd = fs.openSync(filePath, 'r');
    const stat = fs.fstatSync(fd);
    const len = Math.min(stat.size, maxBytes);
    const buf = Buffer.allocUnsafe(len);
    const bytesRead = fs.readSync(fd, buf, 0, len, 0);
    return buf.subarray(0, bytesRead);
  } catch {
    return null;
  } finally {
    if (fd >= 0) {
      try { fs.closeSync(fd); } catch {}
    }
  }
}

function parseFilenameFallback(filePath) {
  const base = path.basename(filePath, path.extname(filePath)).trim();
  const dash = base.indexOf(' - ');
  if (dash > 0 && dash < base.length - 3) {
    return {
      artist: base.slice(0, dash).trim(),
      title: base.slice(dash + 3).trim(),
    };
  }
  return { artist: '', title: base };
}

function extractTrackMeta(filePath, rootFolder) {
  const ext = path.extname(filePath).toLowerCase();
  const stat = fs.statSync(filePath);
  const header = readAudioHeader(filePath, ext === '.mp3' || ext === '.flac' ? 512 * 1024 : 64 * 1024);
  let parsed = { title: '', artist: '', album: '', hasCover: false };
  if (ext === '.mp3' && header) parsed = parseId3v2(header, false);
  else if (ext === '.flac' && header) parsed = parseFlac(header, false);

  const fallback = parseFilenameFallback(filePath);
  const lrcPath = filePath.slice(0, -ext.length) + '.lrc';
  const hasLrc = fs.existsSync(lrcPath);

  return {
    id: makeTrackId(filePath),
    filePath,
    folder: path.basename(rootFolder),
    rootFolder,
    ext: ext.slice(1).toUpperCase(),
    title: parsed.title || fallback.title,
    artist: parsed.artist || fallback.artist,
    album: parsed.album || '',
    sizeBytes: stat.size,
    mtimeMs: Math.round(stat.mtimeMs),
    hasCover: Boolean(parsed.hasCover),
    hasLrc,
  };
}

function scanFolders(folders) {
  const tracks = [];
  const seen = new Set();

  function walk(dir, rootFolder, depth) {
    if (depth > MAX_SCAN_DEPTH || tracks.length >= MAX_SCAN_TRACKS) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (tracks.length >= MAX_SCAN_TRACKS) break;
      if (entry.name.startsWith('.')) continue;
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath, rootFolder, depth + 1);
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (!AUDIO_EXT_MIME[ext]) continue;
        if (seen.has(fullPath)) continue;
        seen.add(fullPath);
        try {
          tracks.push(extractTrackMeta(fullPath, rootFolder));
        } catch {
          // skip unreadable file
        }
      }
    }
  }

  for (const folder of folders) {
    if (folder && fs.existsSync(folder)) {
      walk(folder, folder, 0);
    }
  }

  tracks.sort((a, b) => a.title.localeCompare(b.title, 'zh-Hans-CN'));
  return tracks;
}

let cachedLibrary = null;

function loadLibrary() {
  if (cachedLibrary) return cachedLibrary;
  const filePath = getLibraryFilePath();
  try {
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (parsed && Array.isArray(parsed.folders) && Array.isArray(parsed.tracks)) {
        cachedLibrary = parsed;
        return cachedLibrary;
      }
    }
  } catch {
    // ignore corrupt cache
  }
  cachedLibrary = { folders: [], tracks: [], scannedAt: 0 };
  return cachedLibrary;
}

function saveLibrary(lib) {
  cachedLibrary = lib;
  try {
    atomicWriteFileSync(getLibraryFilePath(), JSON.stringify(lib, null, 2));
  } catch {
    // ignore write failure
  }
}

function getSuggestedMusicFolders() {
  const home = os.homedir();
  const candidates = [
    path.join(home, 'Music'),
    path.join(home, 'Music', '网易云音乐'),
    path.join(home, 'Downloads'),
  ];
  return candidates.filter((p) => {
    try {
      return fs.existsSync(p) && fs.statSync(p).isDirectory();
    } catch {
      return false;
    }
  });
}

function pickFolderNativeMac() {
  return new Promise((resolve) => {
    execFile(
      '/usr/bin/osascript',
      ['-e', 'POSIX path of (choose folder with prompt "选择本地音乐文件夹")'],
      { timeout: 60_000 },
      (err, stdout) => {
        if (err || !stdout) return resolve('');
        resolve(String(stdout).trim().replace(/\/+$/, ''));
      },
    );
  });
}

function findTrackById(id) {
  const lib = loadLibrary();
  const track = lib.tracks.find((t) => t.id === id);
  if (!track) return null;
  // Security: ensure track path still sits inside one of the registered folders
  const resolved = path.resolve(track.filePath);
  const allowed = lib.folders.some((f) => {
    const rf = path.resolve(f);
    return resolved === rf || resolved.startsWith(rf + path.sep);
  });
  if (!allowed || !fs.existsSync(resolved)) return null;
  return track;
}

function streamTrack(track, request, response) {
  const ext = path.extname(track.filePath).toLowerCase();
  const mime = AUDIO_EXT_MIME[ext] || 'application/octet-stream';
  let stat;
  try {
    stat = fs.statSync(track.filePath);
  } catch {
    response.writeHead(404);
    response.end('Not found');
    return;
  }
  const total = stat.size;
  const rangeHeader = request.headers.range;
  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(String(rangeHeader).trim());
    if (!match) {
      response.writeHead(416, { 'Content-Range': `bytes */${total}` });
      response.end();
      return;
    }
    const start = match[1] ? parseInt(match[1], 10) : 0;
    const end = match[2] ? Math.min(total - 1, parseInt(match[2], 10)) : total - 1;
    if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= total) {
      response.writeHead(416, { 'Content-Range': `bytes */${total}` });
      response.end();
      return;
    }
    response.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${total}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': String(end - start + 1),
      'Content-Type': mime,
      'Cache-Control': 'private, max-age=3600',
    });
    fs.createReadStream(track.filePath, { start, end }).pipe(response);
    return;
  }

  response.writeHead(200, {
    'Accept-Ranges': 'bytes',
    'Content-Length': String(total),
    'Content-Type': mime,
    'Cache-Control': 'private, max-age=3600',
  });
  fs.createReadStream(track.filePath).pipe(response);
}

function serveCover(track, response) {
  const ext = path.extname(track.filePath).toLowerCase();
  const header = readAudioHeader(track.filePath, MAX_HEADER_READ);
  let cover = null;
  if (ext === '.mp3' && header) cover = parseId3v2(header, true).cover;
  else if (ext === '.flac' && header) cover = parseFlac(header, true).cover;

  if (!cover || !cover.data || cover.data.length === 0) {
    response.writeHead(404, { 'Cache-Control': 'public, max-age=3600' });
    response.end();
    return;
  }
  response.writeHead(200, {
    'Content-Type': cover.mime,
    'Content-Length': String(cover.data.length),
    'Cache-Control': 'public, max-age=86400',
  });
  response.end(cover.data);
}

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  response.end(JSON.stringify(payload));
}

function readJsonBody(request) {
  return new Promise((resolve) => {
    const chunks = [];
    request.on('data', (c) => chunks.push(c));
    request.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch {
        resolve({});
      }
    });
    request.on('error', () => resolve({}));
  });
}

function handleLocalMusicApi(request, response, url) {
  const action = url.searchParams.get('action') || '';

  if (request.method === 'GET') {
    if (action === 'stream') {
      const id = url.searchParams.get('id') || '';
      const track = findTrackById(id);
      if (!track) {
        response.writeHead(404);
        response.end('Track not found');
        return;
      }
      streamTrack(track, request, response);
      return;
    }
    if (action === 'cover') {
      const id = url.searchParams.get('id') || '';
      const track = findTrackById(id);
      if (!track) {
        response.writeHead(404);
        response.end();
        return;
      }
      serveCover(track, response);
      return;
    }
    if (action === 'lrc') {
      const id = url.searchParams.get('id') || '';
      const track = findTrackById(id);
      if (!track) {
        return sendJson(response, 404, { error: 'Track not found' });
      }
      const ext = path.extname(track.filePath);
      const lrcPath = track.filePath.slice(0, -ext.length) + '.lrc';
      if (!fs.existsSync(lrcPath)) {
        return sendJson(response, 200, { result: { lines: [], provider: 'none' } });
      }
      try {
        const text = fs.readFileSync(lrcPath, 'utf8');
        return sendJson(response, 200, { result: { lines: parseLrc(text), provider: 'local-lrc' } });
      } catch {
        return sendJson(response, 200, { result: { lines: [], provider: 'none' } });
      }
    }

    const lib = loadLibrary();
    return sendJson(response, 200, {
      result: {
        folders: lib.folders,
        tracks: lib.tracks,
        scannedAt: lib.scannedAt,
        suggestions: getSuggestedMusicFolders(),
      },
    });
  }

  if (request.method === 'POST') {
    void (async () => {
      try {
        const body = await readJsonBody(request);
        const cmd = String(body.action || '');
        const lib = loadLibrary();

        if (cmd === 'pick-folder') {
          const picked = await pickFolderNativeMac();
          if (!picked) {
            return sendJson(response, 200, { result: { cancelled: true, folders: lib.folders, tracks: lib.tracks } });
          }
          const folders = Array.from(new Set([...lib.folders, picked]));
          const tracks = scanFolders(folders);
          const next = { folders, tracks, scannedAt: Date.now() };
          saveLibrary(next);
          return sendJson(response, 200, { result: { picked, ...next } });
        }

        if (cmd === 'add-folder') {
          const rawPath = String(body.path || '').trim().replace(/^~(?=\/|$)/, os.homedir());
          if (!rawPath || !fs.existsSync(rawPath) || !fs.statSync(rawPath).isDirectory()) {
            return sendJson(response, 400, { error: '目录不存在或无法访问' });
          }
          const resolved = path.resolve(rawPath);
          const folders = Array.from(new Set([...lib.folders, resolved]));
          const tracks = scanFolders(folders);
          const next = { folders, tracks, scannedAt: Date.now() };
          saveLibrary(next);
          return sendJson(response, 200, { result: next });
        }

        if (cmd === 'remove-folder') {
          const target = path.resolve(String(body.path || ''));
          const folders = lib.folders.filter((f) => path.resolve(f) !== target);
          const tracks = scanFolders(folders);
          const next = { folders, tracks, scannedAt: Date.now() };
          saveLibrary(next);
          return sendJson(response, 200, { result: next });
        }

        if (cmd === 'rescan') {
          const tracks = scanFolders(lib.folders);
          const next = { folders: lib.folders, tracks, scannedAt: Date.now() };
          saveLibrary(next);
          return sendJson(response, 200, { result: next });
        }

        return sendJson(response, 400, { error: 'Unknown action' });
      } catch (err) {
        return sendJson(response, 500, { error: err instanceof Error ? err.message : 'Local music error' });
      }
    })();
    return;
  }

  sendJson(response, 405, { error: 'Method not allowed' });
}

module.exports = {
  handleLocalMusicApi,
  parseId3v2,
  parseFlac,
  parseFilenameFallback,
};
