'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const DEFAULT_LAN_PORT = 45818;
const MAX_LAN_BODY = 64 * 1024;
const MAX_RECENT_EVENTS = 30;
const PIN_MAX_FAILURES = 5;
const PIN_WINDOW_MS = 60_000;
const PIN_LOCKOUT_MS = 5 * 60_000;

function generatePin() {
  return String(crypto.randomInt(100000, 1000000));
}

function getLocalIpv4Addresses() {
  const interfaces = os.networkInterfaces();
  const ips = [];
  for (const list of Object.values(interfaces)) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (item && item.family === 'IPv4' && !item.internal) {
        ips.push(item.address);
      }
    }
  }
  return ips;
}

function companionHtml() {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>JackYun LAN Companion</title>
  <style>
    :root { color-scheme: dark; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100dvh;
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", system-ui, sans-serif;
      background: #09090b;
      color: #f4f4f5;
      padding: 24px 16px;
    }
    .wrap { max-width: 540px; margin: 0 auto; display: flex; flex-direction: column; gap: 16px; }
    .card {
      background: #111113;
      border: 1px solid rgba(255, 255, 255, 0.08);
      border-radius: 18px;
      padding: 20px;
    }
    h1 { margin: 0; font-size: 18px; font-weight: 600; letter-spacing: -0.02em; }
    h2 { margin: 0 0 10px; font-size: 14px; font-weight: 600; color: #e4e4e7; }
    .muted { font-size: 12px; color: #8b8b94; margin: 6px 0 0; }
    .row { display: flex; gap: 8px; margin-top: 14px; }
    input {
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
    input:focus { border-color: rgba(255, 255, 255, 0.35); }
    button {
      border: 1px solid rgba(255, 255, 255, 0.12);
      border-radius: 11px;
      padding: 10px 16px;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      background: #1c1c21;
      color: #f4f4f5;
    }
    button.primary { background: #f4f4f5; color: #09090b; border-color: #f4f4f5; }
    audio { width: 100%; margin-top: 12px; border-radius: 10px; }
    .track {
      margin-top: 10px;
      padding: 12px 14px;
      border-radius: 12px;
      background: #16161a;
      border: 1px solid rgba(255, 255, 255, 0.06);
      font-size: 13px;
    }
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
    pre {
      margin: 12px 0 0;
      padding: 12px;
      border-radius: 12px;
      background: #0d0d10;
      border: 1px solid rgba(255, 255, 255, 0.06);
      font-size: 11px;
      color: #a1a1aa;
      overflow: auto;
      max-height: 160px;
    }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="card">
      <h1>JackYun 局域网协同终端</h1>
      <p class="muted">同 Wi-Fi 毫秒级时钟同步与音频播放，无需云端服务器。</p>
      <div class="row">
        <input id="pinInput" inputmode="numeric" maxlength="6" placeholder="输入桌面端 6 位配对码" />
        <button id="joinBtn" class="primary" type="button">连接房间</button>
      </div>
      <p id="status" class="muted">未连接</p>
    </div>

    <div class="card" id="roomCard" style="display:none">
      <h2>同步音乐播放器</h2>
      <p class="muted" id="clockInfo">时钟偏差计算中…</p>
      <div id="musicBox" class="track">等待桌面端广播音频或播放状态…</div>
      <audio id="player" controls playsinline preload="auto"></audio>
      <div class="row">
        <button id="unlockBtn" class="primary" type="button">解锁自动同步播放</button>
        <button id="resyncBtn" type="button">立即对齐时钟</button>
      </div>
      <span id="syncPill" class="pill">等待音频流</span>
    </div>

    <div class="card" id="chatCard" style="display:none">
      <h2>局域网消息广播</h2>
      <div class="row" style="margin-top:0">
        <input id="msgInput" placeholder="发送一条局域网消息…" />
        <button id="sendBtn" type="button">发送</button>
      </div>
      <pre id="eventLog"></pre>
    </div>
  </div>
  <script>
    let pin = '';
    let es = null;
    let clockOffsetMs = 0;
    let lastMusic = null;
    const statusEl = document.getElementById('status');
    const roomCard = document.getElementById('roomCard');
    const chatCard = document.getElementById('chatCard');
    const clockInfo = document.getElementById('clockInfo');
    const musicBox = document.getElementById('musicBox');
    const syncPill = document.getElementById('syncPill');
    const eventLog = document.getElementById('eventLog');
    const player = document.getElementById('player');

    async function syncClock() {
      const t0 = Date.now();
      const res = await fetch('/lan/time');
      const t3 = Date.now();
      const data = await res.json();
      const rtt = t3 - t0;
      clockOffsetMs = Math.round(data.serverTimeMs - (t0 + rtt / 2));
      clockInfo.textContent = '局域网 RTT: ' + rtt + ' ms · 时钟偏差: ' + clockOffsetMs + ' ms';
    }

    function applyAudioSync(m) {
      if (!m) return;
      lastMusic = m;
      const elapsed = m.playing ? Math.max(0, (Date.now() + clockOffsetMs - m.updatedAtMs) / 1000) : 0;
      const targetSec = Math.max(0, Number(m.positionSec || 0) + elapsed);
      musicBox.textContent = (m.playing ? '▶ 播放中：' : '⏸ 已暂停：') + (m.title || '未命名音轨') + '（目标进度 ' + targetSec.toFixed(1) + 's）';

      const src = m.url && m.url.startsWith('/lan/audio')
        ? m.url + (m.url.includes('?') ? '&' : '?') + 'pin=' + encodeURIComponent(pin)
        : m.url;

      if (src && player.dataset.src !== src) {
        player.dataset.src = src;
        player.src = src;
        player.load();
      }
      if (!src) {
        syncPill.textContent = '仅状态同步（桌面端未附带音频源 URL）';
        return;
      }
      if (Number.isFinite(player.duration) && player.duration > 0) {
        const clamped = Math.min(targetSec, Math.max(0, player.duration - 0.1));
        if (Math.abs(player.currentTime - clamped) > 0.22) {
          player.currentTime = clamped;
        }
      } else if (Math.abs(player.currentTime - targetSec) > 0.22) {
        try { player.currentTime = targetSec; } catch {}
      }
      player.playbackRate = Number(m.playbackRate || 1);
      if (m.playing) {
        player.play().then(() => {
          syncPill.textContent = '已同步播放中 · 偏差 < 220ms';
        }).catch(() => {
          syncPill.textContent = '浏览器拦截了自动播放，请轻点「解锁自动同步播放」';
        });
      } else {
        player.pause();
        syncPill.textContent = '已同步暂停';
      }
    }

    function renderState(state) {
      if (state.music && (state.music.title || state.music.url)) {
        applyAudioSync(state.music);
      }
      if (Array.isArray(state.recentEvents)) {
        eventLog.textContent = state.recentEvents.slice(-8).map((e) => '[' + e.channel + '] ' + JSON.stringify(e.payload)).join('\\n');
      }
    }

    document.getElementById('unlockBtn').onclick = async () => {
      try {
        await player.play();
        if (!lastMusic || !lastMusic.playing) player.pause();
      } catch {}
      if (lastMusic) applyAudioSync(lastMusic);
    };

    document.getElementById('resyncBtn').onclick = async () => {
      await syncClock();
      if (lastMusic) applyAudioSync(lastMusic);
    };

    document.getElementById('joinBtn').onclick = async () => {
      pin = document.getElementById('pinInput').value.trim();
      if (!/^\\d{6}$/.test(pin)) { statusEl.textContent = '请输入 6 位数字配对码'; return; }
      try {
        await syncClock();
        const res = await fetch('/lan/state', { headers: { 'X-JackYun-Pin': pin } });
        if (res.status === 429) throw new Error('尝试次数过多，请稍后再试');
        if (!res.ok) throw new Error('配对码错误或房间已关闭');
        const state = await res.json();
        roomCard.style.display = 'block';
        chatCard.style.display = 'block';
        statusEl.textContent = '已连接到局域网房间（在线终端 ' + (state.peerCount + 1) + ' 台）';
        renderState(state);
        if (es) es.close();
        es = new EventSource('/lan/events?pin=' + encodeURIComponent(pin));
        es.onmessage = (ev) => { try { renderState(JSON.parse(ev.data)); } catch {} };
      } catch (err) {
        statusEl.textContent = err.message;
      }
    };

    document.getElementById('sendBtn').onclick = async () => {
      const text = document.getElementById('msgInput').value.trim();
      if (!text || !pin) return;
      await fetch('/lan/broadcast', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-JackYun-Pin': pin },
        body: JSON.stringify({ channel: 'lan:chat', payload: { text } }),
      });
      document.getElementById('msgInput').value = '';
    };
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
  const sseClients = new Set();
  const pinAttempts = new Map();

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
    if (now - record.windowStart > PIN_WINDOW_MS) {
      pinAttempts.delete(ip);
    }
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
    if (record.count >= PIN_MAX_FAILURES) {
      record.lockedUntil = now + PIN_LOCKOUT_MS;
    }
  }

  function clearPinFailures(ip) {
    pinAttempts.delete(ip);
  }

  function snapshot() {
    const ips = getLocalIpv4Addresses();
    return {
      running: Boolean(server),
      port: activePort,
      pin: server ? pin : null,
      urls: server && activePort ? ips.map((ip) => `http://${ip}:${activePort}`) : [],
      peerCount: sseClients.size,
      music: musicState,
      recentEvents: recentEvents.slice(-12),
    };
  }

  function pushToPeers() {
    const payload = `data: ${JSON.stringify({
      peerCount: sseClients.size,
      music: musicState,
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
        if (req.method === 'GET' && url.pathname === '/lan/state') {
          return sendJson(res, 200, {
            peerCount: sseClients.size,
            music: musicState,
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

  return { start, stop, rotatePin, broadcast, setLocalAudioFile, snapshot };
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
  const chunks = [];
  request.on('data', (chunk) => {
    bytes += chunk.length;
    if (bytes <= MAX_LAN_BODY) chunks.push(chunk);
  });
  request.on('end', () => {
    if (bytes > MAX_LAN_BODY) return send(413, { error: '请求体过大' });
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
