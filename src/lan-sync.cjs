'use strict';

const crypto = require('node:crypto');
const http = require('node:http');
const os = require('node:os');

const DEFAULT_LAN_PORT = 45818;
const MAX_LAN_BODY = 64 * 1024;
const MAX_RECENT_EVENTS = 30;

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
  <title>JackYun 局域网协同终端</title>
  <style>
    :root { color-scheme: light dark; }
    body { font-family: -apple-system, BlinkMacSystemFont, sans-serif; max-width: 600px; margin: 28px auto; padding: 0 18px; line-height: 1.55; }
    .card { border: 1px solid #8884; border-radius: 16px; padding: 18px; margin-bottom: 14px; }
    .row { display: flex; gap: 8px; flex-wrap: wrap; }
    input, button { padding: 10px 12px; border-radius: 10px; border: 1px solid #8884; background: transparent; color: inherit; font-size: 14px; }
    input { flex: 1; min-width: 140px; }
    button { cursor: pointer; font-weight: 600; }
    .primary { background: #4285F4; border-color: #4285F4; color: #fff; }
    .muted { font-size: 12px; opacity: 0.7; }
    pre { overflow: auto; font-size: 12px; padding: 10px; border-radius: 10px; border: 1px solid #8883; }
  </style>
</head>
<body>
  <div class="card">
    <h2 style="margin:0 0 6px">JackYun 局域网协同终端</h2>
    <p class="muted" style="margin:0 0 12px">同一 Wi-Fi 下低延迟直连桌面端，无需云端服务器。</p>
    <div class="row">
      <input id="pinInput" inputmode="numeric" maxlength="6" placeholder="输入桌面端 6 位配对码" />
      <button id="joinBtn" class="primary" type="button">连接房间</button>
    </div>
    <p id="status" class="muted" style="margin:10px 0 0">未连接</p>
  </div>
  <div class="card" id="roomCard" style="display:none">
    <h3 style="margin:0 0 8px">同步状态与局域网时钟</h3>
    <p class="muted" id="clockInfo">时钟偏差计算中...</p>
    <div id="musicBox" style="margin:10px 0;font-size:14px">等待桌面端广播同步音乐或插件消息...</div>
    <div class="row" style="margin-top:10px">
      <input id="msgInput" placeholder="发送一条局域网测试消息..." />
      <button id="sendBtn" type="button">广播</button>
    </div>
    <pre id="eventLog"></pre>
  </div>
  <script>
    let pin = '';
    let es = null;
    let clockOffsetMs = 0;
    const statusEl = document.getElementById('status');
    const roomCard = document.getElementById('roomCard');
    const clockInfo = document.getElementById('clockInfo');
    const musicBox = document.getElementById('musicBox');
    const eventLog = document.getElementById('eventLog');

    async function syncClock() {
      const t0 = Date.now();
      const res = await fetch('/lan/time');
      const t3 = Date.now();
      const data = await res.json();
      const rtt = t3 - t0;
      clockOffsetMs = Math.round(data.serverTimeMs - (t0 + rtt / 2));
      clockInfo.textContent = '局域网 RTT: ' + rtt + ' ms · 时钟偏差: ' + clockOffsetMs + ' ms';
    }

    function renderState(state) {
      if (state.music && state.music.title) {
        const m = state.music;
        const elapsed = m.playing ? Math.max(0, (Date.now() + clockOffsetMs - m.updatedAtMs) / 1000) : 0;
        const pos = (Number(m.positionSec || 0) + elapsed).toFixed(1);
        musicBox.textContent = (m.playing ? '▶ 播放中：' : '⏸ 已暂停：') + m.title + '（同步进度 ' + pos + 's）';
      }
      if (Array.isArray(state.recentEvents)) {
        eventLog.textContent = state.recentEvents.slice(-8).map((e) => '[' + e.channel + '] ' + JSON.stringify(e.payload)).join('\\n');
      }
    }

    document.getElementById('joinBtn').onclick = async () => {
      pin = document.getElementById('pinInput').value.trim();
      if (!/^\\d{6}$/.test(pin)) { statusEl.textContent = '请输入 6 位数字配对码'; return; }
      try {
        await syncClock();
        const res = await fetch('/lan/state', { headers: { 'X-JackYun-Pin': pin } });
        if (!res.ok) throw new Error('配对码错误或房间已关闭');
        const state = await res.json();
        roomCard.style.display = 'block';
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
  const recentEvents = [];
  const sseClients = new Set();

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

  function broadcast(channel, payload) {
    if (typeof channel !== 'string' || !/^[a-zA-Z0-9:._-]{1,64}$/.test(channel)) {
      throw new Error('无效的局域网广播频道名');
    }
    const nowMs = Date.now();
    if (channel === 'music:sync' && payload && typeof payload === 'object') {
      musicState = {
        title: typeof payload.title === 'string' ? payload.title.slice(0, 120) : '',
        url: typeof payload.url === 'string' ? payload.url.slice(0, 500) : '',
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

  function sendJson(res, status, data) {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(JSON.stringify(data));
  }

  function start(port = DEFAULT_LAN_PORT) {
    if (server) return Promise.resolve(snapshot());
    const targetPort = Number.isInteger(Number(port)) && Number(port) >= 0 && Number(port) <= 65535 ? Number(port) : DEFAULT_LAN_PORT;
    pin = generatePin();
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
        const suppliedPin = req.headers['x-jackyun-pin'] || url.searchParams.get('pin') || '';
        if (!pinMatches(String(suppliedPin))) {
          return sendJson(res, 403, { error: '配对码无效' });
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
    const closing = server;
    server = null;
    activePort = null;
    return new Promise((resolve) => {
      closing.close(() => resolve(snapshot()));
    });
  }

  function rotatePin() {
    pin = generatePin();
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

  return { start, stop, rotatePin, broadcast, snapshot };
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
