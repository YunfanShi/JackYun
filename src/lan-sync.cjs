'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const DEFAULT_LAN_PORT = 45818;
const MAX_LAN_BODY = 64 * 1024;
const MAX_DROP_FILE_BYTES = 25 * 1024 * 1024;
const MAX_DROP_ITEMS = 40;
const MAX_RECENT_EVENTS = 30;
const PIN_MAX_FAILURES = 5;
const PIN_WINDOW_MS = 60_000;
const PIN_LOCKOUT_MS = 5 * 60_000;

function generatePin() {
  return String(crypto.randomInt(100000, 1000000));
}

function getLocalNetworkInterfaces() {
  const interfaces = os.networkInterfaces();
  const list = [];
  for (const [name, entries] of Object.entries(interfaces)) {
    if (!Array.isArray(entries)) continue;
    for (const item of entries) {
      if (item && item.family === 'IPv4' && !item.internal) {
        let hint = '局域网';
        if (name.startsWith('bridge')) hint = 'USB / 热点直连';
        else if (name.startsWith('en0')) hint = 'Wi-Fi';
        else if (name.startsWith('en')) hint = '有线 / USB 网卡';
        else if (name.startsWith('utun')) hint = '虚拟通道';
        list.push({ name, address: item.address, hint });
      }
    }
  }
  return list;
}

function sanitizeFileName(raw) {
  const base = path.basename(String(raw || 'file')).replace(/[\r\n\t<>:"/\\|?*\x00-\x1f]/g, '_').trim();
  return (base || 'file').slice(0, 120);
}

function companionHtml() {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>JackYun LocalDrop · 校园免发现快传</title>
  <style>
    :root { color-scheme: dark; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100dvh;
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", system-ui, sans-serif;
      background: #09090b;
      color: #f4f4f5;
      padding: 20px 14px 40px;
    }
    .wrap { max-width: 560px; margin: 0 auto; display: flex; flex-direction: column; gap: 14px; }
    .card {
      background: #111113;
      border: 1px solid rgba(255, 255, 255, 0.085);
      border-radius: 18px;
      padding: 18px;
    }
    h1 { margin: 0; font-size: 18px; font-weight: 600; letter-spacing: -0.02em; }
    h2 { margin: 0 0 10px; font-size: 14px; font-weight: 600; color: #e4e4e7; }
    .muted { font-size: 12px; color: #8b8b94; margin: 6px 0 0; line-height: 1.5; }
    .row { display: flex; gap: 8px; margin-top: 12px; }
    input, textarea {
      flex: 1;
      min-width: 0;
      background: #18181b;
      border: 1px solid rgba(255, 255, 255, 0.1);
      border-radius: 11px;
      padding: 10px 12px;
      color: #f4f4f5;
      font-size: 14px;
      outline: none;
    }
    input:focus, textarea:focus { border-color: rgba(255, 255, 255, 0.35); }
    button, .btn {
      border: 1px solid rgba(255, 255, 255, 0.12);
      border-radius: 11px;
      padding: 10px 15px;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      background: #1c1c21;
      color: #f4f4f5;
      text-decoration: none;
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }
    button.primary { background: #f4f4f5; color: #09090b; border-color: #f4f4f5; }
    .drop-item {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 10px 12px;
      border-radius: 12px;
      background: #16161a;
      border: 1px solid rgba(255, 255, 255, 0.06);
      margin-top: 8px;
      font-size: 13px;
    }
    .drop-meta { min-width: 0; flex: 1; }
    .drop-name { font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .drop-sub { font-size: 11px; color: #8b8b94; margin-top: 2px; }
    audio { width: 100%; margin-top: 12px; border-radius: 10px; }
    .pill {
      display: inline-block;
      margin-top: 8px;
      padding: 3px 9px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.06);
      border: 1px solid rgba(255, 255, 255, 0.08);
      font-size: 11px;
      color: #a1a1aa;
    }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="card">
      <h1>JackYun LocalDrop 跨设备快传</h1>
      <p class="muted">不依赖 mDNS / 广播发现，校园网直连 IP 或手机热点/USB 共享即可互传文件、图片与文本。</p>
      <div class="row">
        <input id="pinInput" inputmode="numeric" maxlength="6" placeholder="输入桌面端 6 位配对码" />
        <button id="joinBtn" class="primary" type="button">连接</button>
      </div>
      <p id="status" class="muted">未连接</p>
    </div>

    <div class="card" id="dropCard" style="display:none">
      <h2>文件、图片与剪贴板互传</h2>
      <div class="row" style="margin-top:0">
        <input id="fileInput" type="file" multiple style="padding:7px 10px;font-size:12px" />
        <button id="uploadBtn" class="primary" type="button">发送文件</button>
      </div>
      <div class="row">
        <input id="textInput" placeholder="发送一段文字、链接或笔记给 Mac…" />
        <button id="textBtn" type="button">发文字</button>
      </div>
      <p id="dropStatus" class="muted"></p>
      <div id="fileList" style="margin-top:10px"></div>
    </div>

    <div class="card" id="roomCard" style="display:none">
      <h2>同步音乐播放器</h2>
      <p class="muted" id="clockInfo">时钟偏差计算中…</p>
      <div id="musicBox" class="drop-item" style="display:block">等待桌面端广播音频或播放状态…</div>
      <audio id="player" controls playsinline preload="auto"></audio>
      <div class="row">
        <button id="unlockBtn" class="primary" type="button">解锁自动同步播放</button>
        <button id="resyncBtn" type="button">对齐时钟</button>
      </div>
      <span id="syncPill" class="pill">等待音频流</span>
    </div>
  </div>
  <script>
    let pin = '';
    let es = null;
    let clockOffsetMs = 0;
    let lastMusic = null;
    const statusEl = document.getElementById('status');
    const dropCard = document.getElementById('dropCard');
    const dropStatus = document.getElementById('dropStatus');
    const fileList = document.getElementById('fileList');
    const roomCard = document.getElementById('roomCard');
    const clockInfo = document.getElementById('clockInfo');
    const musicBox = document.getElementById('musicBox');
    const syncPill = document.getElementById('syncPill');
    const player = document.getElementById('player');

    function fmtSize(n) {
      if (!n) return '';
      if (n < 1024) return n + ' B';
      if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
      return (n / (1024 * 1024)).toFixed(2) + ' MB';
    }

    function renderDrops(items) {
      fileList.innerHTML = '';
      if (!Array.isArray(items) || !items.length) {
        fileList.innerHTML = '<div class="muted">暂无传输记录。上传文件或发送文字后会实时同步到 Mac。</div>';
        return;
      }
      items.forEach((item) => {
        const div = document.createElement('div');
        div.className = 'drop-item';
        const meta = document.createElement('div');
        meta.className = 'drop-meta';
        const name = document.createElement('div');
        name.className = 'drop-name';
        name.textContent = item.kind === 'text' ? item.text : item.name;
        const sub = document.createElement('div');
        sub.className = 'drop-sub';
        sub.textContent = (item.kind === 'text' ? '文本片段' : fmtSize(item.size)) + ' · ' + (item.from || '设备');
        meta.appendChild(name);
        meta.appendChild(sub);
        div.appendChild(meta);
        if (item.kind === 'file') {
          const a = document.createElement('a');
          a.className = 'btn';
          a.href = '/lan/files/download/' + encodeURIComponent(item.id) + '?pin=' + encodeURIComponent(pin);
          a.textContent = '下载';
          div.appendChild(a);
        } else {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.textContent = '复制';
          btn.onclick = () => navigator.clipboard?.writeText(item.text || '');
          div.appendChild(btn);
        }
        fileList.appendChild(div);
      });
    }

    async function syncClock() {
      const t0 = Date.now();
      const res = await fetch('/lan/time');
      const t3 = Date.now();
      const data = await res.json();
      const rtt = t3 - t0;
      clockOffsetMs = Math.round(data.serverTimeMs - (t0 + rtt / 2));
      clockInfo.textContent = 'RTT: ' + rtt + ' ms · 时钟偏差: ' + clockOffsetMs + ' ms';
    }

    function applyAudioSync(m) {
      if (!m) return;
      lastMusic = m;
      const elapsed = m.playing ? Math.max(0, (Date.now() + clockOffsetMs - m.updatedAtMs) / 1000) : 0;
      const targetSec = Math.max(0, Number(m.positionSec || 0) + elapsed);
      musicBox.textContent = (m.playing ? '▶ 播放中：' : '⏸ 已暂停：') + (m.title || '未命名音轨') + '（' + targetSec.toFixed(1) + 's）';
      const src = m.url && m.url.startsWith('/lan/audio')
        ? m.url + (m.url.includes('?') ? '&' : '?') + 'pin=' + encodeURIComponent(pin)
        : m.url;
      if (src && player.dataset.src !== src) {
        player.dataset.src = src;
        player.src = src;
        player.load();
      }
      if (!src) { syncPill.textContent = '仅状态同步'; return; }
      if (Math.abs(player.currentTime - targetSec) > 0.22) {
        try { player.currentTime = targetSec; } catch {}
      }
      player.playbackRate = Number(m.playbackRate || 1);
      if (m.playing) {
        player.play().then(() => { syncPill.textContent = '同步播放中'; }).catch(() => {
          syncPill.textContent = '请轻点「解锁自动同步播放」';
        });
      } else {
        player.pause();
        syncPill.textContent = '已同步暂停';
      }
    }

    function renderState(state) {
      if (Array.isArray(state.drops)) renderDrops(state.drops);
      if (state.music && (state.music.title || state.music.url)) applyAudioSync(state.music);
    }

    document.getElementById('uploadBtn').onclick = async () => {
      const files = document.getElementById('fileInput').files;
      if (!files || !files.length || !pin) return;
      dropStatus.textContent = '正在发送 ' + files.length + ' 个文件…';
      for (const f of files) {
        const res = await fetch('/lan/files/upload', {
          method: 'POST',
          headers: {
            'X-JackYun-Pin': pin,
            'X-File-Name': encodeURIComponent(f.name),
            'Content-Type': f.type || 'application/octet-stream',
          },
          body: f,
        });
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          dropStatus.textContent = '发送失败：' + (err.error || res.status);
          return;
        }
      }
      document.getElementById('fileInput').value = '';
      dropStatus.textContent = '已发送完成';
    };

    document.getElementById('textBtn').onclick = async () => {
      const input = document.getElementById('textInput');
      const text = input.value.trim();
      if (!text || !pin) return;
      const res = await fetch('/lan/files/text', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-JackYun-Pin': pin },
        body: JSON.stringify({ text, from: '手机' }),
      });
      if (res.ok) {
        input.value = '';
        dropStatus.textContent = '已发送文本';
      }
    };

    document.getElementById('unlockBtn').onclick = async () => {
      try { await player.play(); if (!lastMusic || !lastMusic.playing) player.pause(); } catch {}
      if (lastMusic) applyAudioSync(lastMusic);
    };
    document.getElementById('resyncBtn').onclick = async () => { await syncClock(); if (lastMusic) applyAudioSync(lastMusic); };

    async function connectWithPin(candidate) {
      pin = candidate.trim();
      if (!/^\\d{6}$/.test(pin)) { statusEl.textContent = '请输入 6 位数字配对码'; return; }
      try {
        await syncClock();
        const res = await fetch('/lan/state', { headers: { 'X-JackYun-Pin': pin } });
        if (res.status === 429) throw new Error('尝试次数过多，请稍后再试');
        if (!res.ok) throw new Error('配对码错误或服务已关闭');
        const state = await res.json();
        dropCard.style.display = 'block';
        roomCard.style.display = 'block';
        statusEl.textContent = '已直连 Mac（在线终端 ' + (state.peerCount + 1) + ' 台）';
        renderState(state);
        if (es) es.close();
        es = new EventSource('/lan/events?pin=' + encodeURIComponent(pin));
        es.onmessage = (ev) => { try { renderState(JSON.parse(ev.data)); } catch {} };
      } catch (err) {
        statusEl.textContent = err.message;
      }
    }

    document.getElementById('joinBtn').onclick = () => connectWithPin(document.getElementById('pinInput').value);
    const urlPin = new URLSearchParams(location.search).get('pin');
    if (urlPin && /^\\d{6}$/.test(urlPin)) {
      document.getElementById('pinInput').value = urlPin;
      connectWithPin(urlPin);
    }
  </script>
</body>
</html>`;
}

function createLanSyncHub() {
  let server = null;
  let activePort = null;
  let pin = generatePin();
  let musicState = null;
  let hostedAudioFile = null;
  const recentEvents = [];
  const dropItems = []; // { id, kind: 'file'|'text', name, mime, size, filePath, text, from, createdAt }
  const sseClients = new Set();
  const pinAttempts = new Map();

  function dropDir() {
    const base = process.env.JACKYUN_DESKTOP_DATA_DIR || os.tmpdir();
    const dir = path.join(base, 'lan-drop');
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  function publicDropList() {
    return dropItems.map((d) => ({
      id: d.id,
      kind: d.kind,
      name: d.name,
      mime: d.mime,
      size: d.size,
      text: d.text,
      from: d.from,
      createdAt: d.createdAt,
    }));
  }

  function clientIp(req) {
    return String(req.socket?.remoteAddress || 'unknown');
  }

  function checkPinRateLimit(ip) {
    const now = Date.now();
    const record = pinAttempts.get(ip);
    if (!record) return { blocked: false };
    if (record.lockedUntil && record.lockedUntil > now) {
      return { blocked: true, retryAfterSec: Math.ceil((record.lockedUntil - now) / 1000) };
    }
    if (now - record.windowStart > PIN_WINDOW_MS) pinAttempts.delete(ip);
    return { blocked: false };
  }

  function recordPinFailure(ip) {
    const now = Date.now();
    const record = pinAttempts.get(ip);
    if (!record || now - record.windowStart > PIN_WINDOW_MS) {
      pinAttempts.set(ip, { count: 1, windowStart: now, lockedUntil: 0 });
      return;
    }
    record.count += 1;
    if (record.count >= PIN_MAX_FAILURES) record.lockedUntil = now + PIN_LOCKOUT_MS;
  }

  function clearPinFailures(ip) {
    pinAttempts.delete(ip);
  }

  function snapshot() {
    const interfaces = getLocalNetworkInterfaces();
    return {
      running: Boolean(server),
      port: activePort,
      pin: server ? pin : null,
      interfaces: server && activePort ? interfaces.map((i) => ({ ...i, url: `http://${i.address}:${activePort}` })) : [],
      urls: server && activePort ? interfaces.map((i) => `http://${i.address}:${activePort}`) : [],
      peerCount: sseClients.size,
      music: musicState,
      drops: publicDropList(),
      recentEvents: recentEvents.slice(-12),
    };
  }

  function pushToPeers() {
    const payload = `data: ${JSON.stringify({
      peerCount: sseClients.size,
      music: musicState,
      drops: publicDropList(),
      recentEvents: recentEvents.slice(-12),
      serverTimeMs: Date.now(),
    })}\n\n`;
    for (const res of sseClients) {
      try {
        res.write(payload);
      } catch {
        sseClients.delete(res);
      }
    }
  }

  function pinMatches(candidate) {
    if (typeof candidate !== 'string' || !/^\d{6}$/.test(candidate)) return false;
    return crypto.timingSafeEqual(Buffer.from(candidate), Buffer.from(pin));
  }

  function saveDropFile({ name, mime, buffer, from = '设备' }) {
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) throw new Error('文件内容为空');
    if (buffer.length > MAX_DROP_FILE_BYTES) throw new Error('单个文件不能超过 25 MB');
    const id = `drop-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    const safeName = sanitizeFileName(name);
    const filePath = path.join(dropDir(), `${id}-${safeName}`);
    fs.writeFileSync(filePath, buffer);
    const record = {
      id,
      kind: 'file',
      name: safeName,
      mime: String(mime || 'application/octet-stream').slice(0, 120),
      size: buffer.length,
      filePath,
      text: '',
      from: String(from || '设备').slice(0, 32),
      createdAt: new Date().toISOString(),
    };
    dropItems.unshift(record);
    while (dropItems.length > MAX_DROP_ITEMS) {
      const removed = dropItems.pop();
      if (removed?.filePath) fs.rmSync(removed.filePath, { force: true });
    }
    pushToPeers();
    return { id: record.id, kind: record.kind, name: record.name, size: record.size, from: record.from, createdAt: record.createdAt };
  }

  function addTextDrop(text, from = 'Mac') {
    const clean = String(text || '').trim().slice(0, 16000);
    if (!clean) throw new Error('文本内容不能为空');
    const id = `txt-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    const record = {
      id,
      kind: 'text',
      name: clean.slice(0, 40),
      mime: 'text/plain; charset=utf-8',
      size: Buffer.byteLength(clean, 'utf8'),
      filePath: null,
      text: clean,
      from: String(from || 'Mac').slice(0, 32),
      createdAt: new Date().toISOString(),
    };
    dropItems.unshift(record);
    while (dropItems.length > MAX_DROP_ITEMS) {
      const removed = dropItems.pop();
      if (removed?.filePath) fs.rmSync(removed.filePath, { force: true });
    }
    pushToPeers();
    return { id: record.id, kind: record.kind, text: record.text, from: record.from, createdAt: record.createdAt };
  }

  function deleteDrop(id) {
    const idx = dropItems.findIndex((d) => d.id === id);
    if (idx === -1) return false;
    const [removed] = dropItems.splice(idx, 1);
    if (removed?.filePath) fs.rmSync(removed.filePath, { force: true });
    pushToPeers();
    return true;
  }

  function setLocalAudioFile(filePath) {
    if (!filePath) {
      hostedAudioFile = null;
      return null;
    }
    const resolved = path.resolve(String(filePath));
    const ext = path.extname(resolved).toLowerCase();
    const mimeMap = {
      '.mp3': 'audio/mpeg',
      '.m4a': 'audio/mp4',
      '.wav': 'audio/wav',
      '.ogg': 'audio/ogg',
      '.flac': 'audio/flac',
    };
    if (!mimeMap[ext]) throw new Error('仅支持 MP3/M4A/WAV/OGG/FLAC 本地音频文件');
    const stat = fs.statSync(resolved);
    if (!stat.isFile()) throw new Error('音频路径不是有效文件');
    hostedAudioFile = { path: resolved, mime: mimeMap[ext], size: stat.size };
    return '/lan/audio';
  }

  function broadcast(channel, payload) {
    if (typeof channel !== 'string' || !/^[a-zA-Z0-9:._-]{1,64}$/.test(channel)) {
      throw new Error('无效的局域网广播频道名');
    }
    const nowMs = Date.now();
    if (channel === 'music:sync' && payload && typeof payload === 'object') {
      let audioUrl = typeof payload.url === 'string' ? payload.url.slice(0, 500) : '';
      if (typeof payload.localFilePath === 'string' && payload.localFilePath.trim()) {
        audioUrl = setLocalAudioFile(payload.localFilePath.trim());
      }
      musicState = {
        title: typeof payload.title === 'string' ? payload.title.slice(0, 120) : '',
        url: audioUrl,
        playing: Boolean(payload.playing),
        positionSec: Number.isFinite(Number(payload.positionSec)) ? Math.max(0, Number(payload.positionSec)) : 0,
        playbackRate: Number.isFinite(Number(payload.playbackRate)) ? Number(payload.playbackRate) : 1,
        updatedAtMs: nowMs,
      };
    }
    const event = {
      id: `lan-${nowMs}-${crypto.randomBytes(3).toString('hex')}`,
      channel,
      payload: payload === undefined ? null : payload,
      serverTimeMs: nowMs,
    };
    recentEvents.push(event);
    if (recentEvents.length > MAX_RECENT_EVENTS) recentEvents.splice(0, recentEvents.length - MAX_RECENT_EVENTS);
    pushToPeers();
    return event;
  }

  function sendJson(res, status, data, extraHeaders = {}) {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders,
    });
    res.end(JSON.stringify(data));
  }

  function serveAudioRange(req, res) {
    if (!hostedAudioFile || !fs.existsSync(hostedAudioFile.path)) {
      return sendJson(res, 404, { error: '当前未托管本地音频文件' });
    }
    const { size, mime } = hostedAudioFile;
    const range = req.headers.range;
    if (range) {
      const match = /^bytes=(\d+)-(\d*)$/.exec(range);
      if (!match) {
        res.writeHead(416, { 'Content-Range': `bytes */${size}` });
        return res.end();
      }
      const start = Number(match[1]);
      const end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
      if (start >= size || start > end) {
        res.writeHead(416, { 'Content-Range': `bytes */${size}` });
        return res.end();
      }
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${size}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': String(end - start + 1),
        'Content-Type': mime,
        'Cache-Control': 'no-store',
      });
      fs.createReadStream(hostedAudioFile.path, { start, end }).pipe(res);
      return;
    }
    res.writeHead(200, {
      'Content-Length': String(size),
      'Content-Type': mime,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
    });
    fs.createReadStream(hostedAudioFile.path).pipe(res);
  }

  function start(port = DEFAULT_LAN_PORT) {
    if (server) return Promise.resolve(snapshot());
    const targetPort = Number.isInteger(Number(port)) && Number(port) >= 0 && Number(port) <= 65535 ? Number(port) : DEFAULT_LAN_PORT;
    pin = generatePin();
    pinAttempts.clear();
    return new Promise((resolve, reject) => {
      const srv = http.createServer((req, res) => {
        let url;
        try {
          url = new URL(req.url, 'http://localhost');
        } catch {
          return sendJson(res, 400, { error: 'Bad Request' });
        }
        if (req.method === 'GET' && url.pathname === '/') {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
          return res.end(companionHtml());
        }
        if (req.method === 'GET' && url.pathname === '/lan/time') {
          return sendJson(res, 200, { serverTimeMs: Date.now() });
        }
        const ip = clientIp(req);
        const limit = checkPinRateLimit(ip);
        if (limit.blocked) {
          return sendJson(
            res,
            429,
            { error: '配对码尝试次数过多，已临时锁定' },
            { 'Retry-After': String(limit.retryAfterSec) },
          );
        }
        const suppliedPin = req.headers['x-jackyun-pin'] || url.searchParams.get('pin') || '';
        if (!pinMatches(String(suppliedPin))) {
          recordPinFailure(ip);
          return sendJson(res, 403, { error: '配对码无效' });
        }
        clearPinFailures(ip);

        if (req.method === 'GET' && url.pathname === '/lan/audio') {
          return serveAudioRange(req, res);
        }
        if (req.method === 'GET' && url.pathname === '/lan/files') {
          return sendJson(res, 200, { drops: publicDropList() });
        }
        if (req.method === 'GET' && url.pathname.startsWith('/lan/files/download/')) {
          const id = decodeURIComponent(url.pathname.slice('/lan/files/download/'.length));
          const item = dropItems.find((d) => d.id === id && d.kind === 'file');
          if (!item || !item.filePath || !fs.existsSync(item.filePath)) {
            return sendJson(res, 404, { error: '文件不存在或已清理' });
          }
          res.writeHead(200, {
            'Content-Type': item.mime,
            'Content-Length': String(item.size),
            'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(item.name)}`,
            'Cache-Control': 'no-store',
          });
          fs.createReadStream(item.filePath).pipe(res);
          return;
        }
        if (req.method === 'POST' && url.pathname === '/lan/files/upload') {
          let bytes = 0;
          let tooLarge = false;
          const chunks = [];
          req.on('data', (chunk) => {
            bytes += chunk.length;
            if (bytes > MAX_DROP_FILE_BYTES) {
              tooLarge = true;
              chunks.length = 0;
              return;
            }
            if (!tooLarge) chunks.push(chunk);
          });
          req.on('end', () => {
            if (tooLarge) return sendJson(res, 413, { error: '文件超过 25 MB 限制' });
            try {
              const rawName = req.headers['x-file-name']
                ? decodeURIComponent(String(req.headers['x-file-name']))
                : 'upload.bin';
              const item = saveDropFile({
                name: rawName,
                mime: req.headers['content-type'] || 'application/octet-stream',
                buffer: Buffer.concat(chunks),
                from: '手机 / 远端',
              });
              return sendJson(res, 200, { ok: true, item });
            } catch (err) {
              return sendJson(res, 400, { error: err instanceof Error ? err.message : '上传失败' });
            }
          });
          return;
        }
        if (req.method === 'POST' && url.pathname === '/lan/files/text') {
          let bytes = 0;
          const chunks = [];
          req.on('data', (chunk) => {
            bytes += chunk.length;
            if (bytes <= MAX_LAN_BODY) chunks.push(chunk);
          });
          req.on('end', () => {
            if (bytes > MAX_LAN_BODY) return sendJson(res, 413, { error: '文本过大' });
            try {
              const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
              const item = addTextDrop(body.text, body.from || '手机');
              return sendJson(res, 200, { ok: true, item });
            } catch (err) {
              return sendJson(res, 400, { error: err instanceof Error ? err.message : '发送文本失败' });
            }
          });
          return;
        }
        if (req.method === 'GET' && url.pathname === '/lan/state') {
          return sendJson(res, 200, {
            peerCount: sseClients.size,
            music: musicState,
            drops: publicDropList(),
            recentEvents: recentEvents.slice(-12),
            serverTimeMs: Date.now(),
          });
        }
        if (req.method === 'GET' && url.pathname === '/lan/events') {
          res.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
          });
          sseClients.add(res);
          pushToPeers();
          req.on('close', () => {
            sseClients.delete(res);
            pushToPeers();
          });
          return;
        }
        if (req.method === 'POST' && url.pathname === '/lan/broadcast') {
          let bytes = 0;
          const chunks = [];
          req.on('data', (chunk) => {
            bytes += chunk.length;
            if (bytes <= MAX_LAN_BODY) chunks.push(chunk);
          });
          req.on('end', () => {
            if (bytes > MAX_LAN_BODY) return sendJson(res, 413, { error: '广播内容超过 64 KB 限制' });
            try {
              const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
              const event = broadcast(body.channel, body.payload);
              return sendJson(res, 200, { ok: true, event });
            } catch (err) {
              return sendJson(res, 400, { error: err instanceof Error ? err.message : '广播失败' });
            }
          });
          return;
        }
        return sendJson(res, 404, { error: 'Not Found' });
      });

      srv.once('error', (err) => reject(err));
      srv.listen(targetPort, '0.0.0.0', () => {
        server = srv;
        const addr = srv.address();
        activePort = addr && typeof addr === 'object' ? addr.port : targetPort;
        resolve(snapshot());
      });
    });
  }

  function stop() {
    if (!server) return Promise.resolve(snapshot());
    for (const res of sseClients) {
      try {
        res.end();
      } catch {
        // ignore
      }
    }
    sseClients.clear();
    pinAttempts.clear();
    const closing = server;
    server = null;
    activePort = null;
    return new Promise((resolve) => {
      closing.close(() => resolve(snapshot()));
    });
  }

  function rotatePin() {
    pin = generatePin();
    pinAttempts.clear();
    for (const res of sseClients) {
      try {
        res.end();
      } catch {
        // ignore
      }
    }
    sseClients.clear();
    return snapshot();
  }

  return {
    start,
    stop,
    rotatePin,
    broadcast,
    setLocalAudioFile,
    saveDropFile,
    addTextDrop,
    deleteDrop,
    listDrops: publicDropList,
    snapshot,
  };
}

const defaultLanHub = createLanSyncHub();

function handleLanApi(request, response) {
  const send = (status, data) => {
    response.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    response.end(JSON.stringify(data));
  };
  if (
    request.method !== 'POST' ||
    !(request.headers['content-type'] || '').toLowerCase().startsWith('application/json')
  ) {
    return send(400, { error: '请求格式无效' });
  }
  let bytes = 0;
  let tooLarge = false;
  const chunks = [];
  request.on('data', (chunk) => {
    bytes += chunk.length;
    if (bytes > 16 * 1024 * 1024) {
      tooLarge = true;
      chunks.length = 0;
      return;
    }
    if (!tooLarge) chunks.push(chunk);
  });
  request.on('end', () => {
    if (tooLarge) return send(413, { error: '请求体过大' });
    void (async () => {
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        let result;
        switch (body.action) {
          case 'status':
            result = defaultLanHub.snapshot();
            break;
          case 'start':
            result = await defaultLanHub.start(body.port);
            break;
          case 'stop':
            result = await defaultLanHub.stop();
            break;
          case 'rotate-pin':
            result = defaultLanHub.rotatePin();
            break;
          case 'broadcast':
            result = defaultLanHub.broadcast(body.channel, body.payload);
            break;
          case 'files-list':
            result = { drops: defaultLanHub.listDrops() };
            break;
          case 'files-text':
            result = defaultLanHub.addTextDrop(body.text, body.from || 'Mac');
            break;
          case 'files-upload': {
            const buf = Buffer.from(String(body.base64 || ''), 'base64');
            result = defaultLanHub.saveDropFile({
              name: body.name || 'file.bin',
              mime: body.mime || 'application/octet-stream',
              buffer: buf,
              from: body.from || 'Mac',
            });
            break;
          }
          case 'files-delete':
            result = { deleted: defaultLanHub.deleteDrop(body.id) };
            break;
          default:
            return send(400, { error: '不支持的局域网操作' });
        }
        return send(200, { result });
      } catch (err) {
        return send(400, { error: err instanceof Error ? err.message : '局域网服务操作失败' });
      }
    })();
  });
}

module.exports = {
  DEFAULT_LAN_PORT,
  createLanSyncHub,
  defaultLanHub,
  handleLanApi,
};
