'use strict';

const http = require('node:http');
const https = require('node:https');
const { sessionFingerprint, sessionProofFor, readLanTlsConfig, isSameOriginMutation } = require('./lan-security.cjs');
const crypto = require('node:crypto');
const os = require('node:os');
const { spawn, execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { generateQrSvg } = require('./qr-svg.cjs');
const { getActiveReleaseChannel } = require('./release-channel.cjs');

const DEFAULT_LAN_HOST_PORT = Number(process.env.JACKYUN_LAN_PORT) || getActiveReleaseChannel().lanPort;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const QR_TOKEN_TTL_MS = 15 * 60 * 1000; // 15 minutes
const SESSION_COOKIE_NAME = 'jackyun_lan_session';

// Native macOS-only routes that must NEVER be invoked by remote LAN clients
const REMOTE_BLOCKED_PREFIXES = [
  '/__desktop/v1/windows',
  '/__desktop/v1/packages',
  '/__desktop/v1/updates',
  '/__desktop/v1/lan-host',
  '/__desktop/v1/drop',
  '/__desktop/v1/companion/prepare-install',
  '/__desktop_bootstrap',
];

function isRemotePathBlocked(pathname) {
  for (const prefix of REMOTE_BLOCKED_PREFIXES) {
    if (pathname === prefix || pathname.startsWith(`${prefix}/`)) {
      return true;
    }
  }
  return false;
}

function isIgnoredVirtualInterface(ifaceName, ip) {
  const name = String(ifaceName || '').toLowerCase();
  if (/^(utun|tun|tap|llw|awdl|anpi|docker|vnic|vmnet|vboxnet|lo|gif|stf|ap\d)/i.test(name)) {
    return true;
  }
  const parts = String(ip || '').split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return true;
  // Filter link-local (169.254.0.0/16) and Clash/Surge/Mihomo fake-IP TUN range (198.18.0.0/15)
  if (parts[0] === 169 && parts[1] === 254) return true;
  if (parts[0] === 198 && (parts[1] === 18 || parts[1] === 19)) return true;
  if (parts[0] === 127) return true;
  // Filter Parallels Desktop (10.211.55.x / 10.37.129.x) & VirtualBox (192.168.56.x) VM bridges
  if (parts[0] === 10 && parts[1] === 211 && parts[2] === 55) return true;
  if (parts[0] === 10 && parts[1] === 37 && parts[2] === 129) return true;
  if (parts[0] === 192 && parts[1] === 168 && parts[2] === 56) return true;
  // Only keep macOS bridge* if it is actually macOS Internet Sharing (192.168.2.x)
  if (/^bridge\d+$/i.test(name) && !(parts[0] === 192 && parts[1] === 168 && parts[2] === 2)) {
    return true;
  }
  return false;
}

function classifyLanInterface(ifaceName, ip) {
  const name = String(ifaceName || '').toLowerCase();
  if (/^172\.20\.10\./.test(ip)) {
    return { kind: 'hotspot', label: 'iPhone 个人热点', priority: 100 };
  }
  if (name === 'bridge100' && /^192\.168\.2\./.test(ip)) {
    return { kind: 'mac-hotspot', label: 'Mac 共享热点', priority: 96 };
  }
  if (/^192\.168\.(43|137|231)\./.test(ip)) {
    return { kind: 'hotspot', label: '手机个人热点', priority: 95 };
  }
  if (name === 'en0' || name === 'en1') {
    return { kind: 'wifi', label: 'Wi-Fi 局域网', priority: 88 };
  }
  if (/^en\d+$/.test(name)) {
    return { kind: 'usb', label: 'USB / 有线直连', priority: 82 };
  }
  if (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(ip)) {
    return { kind: 'mesh', label: '虚拟组网 (Tailscale)', priority: 45 };
  }
  return { kind: 'lan', label: '局域网', priority: 70 };
}

function getRankedLanInterfaces() {
  const nets = os.networkInterfaces();
  const seen = new Set();
  const ranked = [];
  const fallback = [];
  for (const [ifaceName, list] of Object.entries(nets)) {
    for (const info of list || []) {
      if (!info || info.family !== 'IPv4' || info.internal || !info.address) continue;
      const ip = info.address;
      if (seen.has(ip)) continue;
      seen.add(ip);
      if (isIgnoredVirtualInterface(ifaceName, ip)) {
        if (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(ip)) {
          fallback.push({ iface: ifaceName, ip, kind: 'mesh', label: '虚拟组网', priority: 40 });
        }
        continue;
      }
      const meta = classifyLanInterface(ifaceName, ip);
      ranked.push({ iface: ifaceName, ip, ...meta });
    }
  }
  const pool = ranked.length > 0 ? ranked : fallback;
  return pool.sort((a, b) => b.priority - a.priority || a.iface.localeCompare(b.iface));
}

function getLanIPv4Addresses() {
  return getRankedLanInterfaces().map((item) => item.ip);
}

function isMobilePhoneUserAgent(ua) {
  const s = String(ua || '');
  return /iPhone|iPod|Android.*Mobile|Windows Phone|Mobile/i.test(s) && !/iPad/i.test(s);
}

function generateSixDigitPin() {
  return String(crypto.randomInt(100000, 1000000));
}

function timingSafeStringEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function parseCookies(cookieHeader) {
  const map = new Map();
  for (const part of String(cookieHeader || '').split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) map.set(k, v);
  }
  return map;
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderLanLoginPage({ hostName, errorMsg = '' }) {
  const errHtml = errorMsg
    ? `<div class="err">${escapeHtml(errorMsg)}</div>`
    : '';
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"/>
<meta name="theme-color" content="#09090d"/>
<meta name="apple-mobile-web-app-capable" content="yes"/>
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent"/>
<meta name="apple-mobile-web-app-title" content="JackYun"/>
<link rel="manifest" href="/__lan_manifest.webmanifest"/>
<title>JackYun 局域网主机 · ${escapeHtml(hostName)}</title>
<style>
  * { box-sizing: border-box; }
  body {
    margin: 0; min-height: 100dvh; display: grid; place-items: center;
    background: #09090d; color: #f5f5f7; overflow: hidden;
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", sans-serif;
  }
  .orb { position: fixed; border-radius: 9999px; pointer-events: none; transform: translateZ(0); }
  .orb1 { width: 520px; height: 520px; left: -160px; top: -160px; background: radial-gradient(circle, rgba(55,48,163,0.48) 0%, rgba(55,48,163,0.12) 45%, transparent 72%); }
  .orb2 { width: 540px; height: 540px; right: -170px; bottom: -170px; background: radial-gradient(circle, rgba(88,28,135,0.42) 0%, rgba(88,28,135,0.10) 45%, transparent 72%); }
  .card {
    position: relative; z-index: 1; width: min(390px, 90vw); padding: 30px 26px;
    border-radius: 26px; background: rgba(20,22,32,0.88);
    backdrop-filter: blur(16px) saturate(145%); -webkit-backdrop-filter: blur(16px) saturate(145%);
    border: 1px solid rgba(255,255,255,0.12);
    box-shadow: 0 28px 80px rgba(0,0,0,0.65), inset 0 1px 0 rgba(255,255,255,0.1);
  }
  .badge {
    display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px;
    border-radius: 999px; background: rgba(52,211,153,0.14); color: #6ee7b7;
    font-size: 11px; font-weight: 600; margin-bottom: 14px;
  }
  .dot { width: 6px; height: 6px; border-radius: 999px; background: #34d399; }
  h1 { margin: 0 0 6px; font-size: 21px; font-weight: 600; letter-spacing: -0.02em; }
  p.sub { margin: 0 0 22px; font-size: 13px; line-height: 1.5; color: rgba(255,255,255,0.58); }
  input {
    width: 100%; padding: 13px 16px; border-radius: 16px;
    border: 1px solid rgba(255,255,255,0.15); background: rgba(0,0,0,0.36);
    color: #fff; font-size: 18px; letter-spacing: 0.16em; text-align: center; outline: none;
  }
  input:focus { border-color: rgba(96,165,250,0.65); }
  button {
    margin-top: 14px; width: 100%; padding: 13px; border-radius: 999px; border: none;
    background: #fff; color: #09090d; font-weight: 600; font-size: 14px; cursor: pointer;
  }
  button:active { transform: scale(0.985); }
  .err { margin-top: 12px; color: #fca5a5; font-size: 12.5px; text-align: center; }
  .tip { margin-top: 16px; font-size: 11px; color: rgba(255,255,255,0.42); text-align: center; }
</style>
</head>
<body>
  <div class="orb orb1"></div>
  <div class="orb orb2"></div>
  <form class="card" method="POST" action="/__lan_login">
    <div class="badge"><span class="dot"></span>${escapeHtml(hostName)} · 局域网主机</div>
    <h1>连接 JackYun 工作台</h1>
    <p class="sub">输入 Mac 桌面端显示的 6 位配对码，即可使用完整版课表、CUE、笔记、本地 AI 与音乐。</p>
    <input type="password" inputmode="numeric" autocomplete="one-time-code" name="pin" placeholder="输入配对码" autofocus required/>
    <button type="submit">验证并进入工作台</button>
    ${errHtml}
    <div class="tip">所有数据保留在 Mac 本机 · 7 天内免重复验证</div>
  </form>
</body>
</html>`;
}

function landingRouteForUserAgent(ua) {
  return /JackYunAndroid|Android|iPhone|iPad|Mobile/i.test(String(ua || '')) ? '/m' : '/dashboard';
}

function readSmallBody(request, maxBytes = 64 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('请求体过大'));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    request.on('error', reject);
  });
}

function readBodyBuffer(request, maxBytes = 100 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let rejected = false;
    request.on('data', (chunk) => {
      if (rejected) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buf.length;
      if (size > maxBytes) {
        rejected = true;
        const err = new Error('Payload too large');
        err.code = 'PAYLOAD_TOO_LARGE';
        reject(err);
        request.destroy?.();
        return;
      }
      chunks.push(buf);
    });
    request.on('end', () => {
      if (!rejected) resolve(Buffer.concat(chunks));
    });
    request.on('error', (err) => {
      if (!rejected) {
        rejected = true;
        reject(err);
      }
    });
  });
}

function escapeAppleScriptString(str) {
  return String(str || '')
    .replace(/[\r\n\t\x00-\x1f]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .trim()
    .slice(0, 220);
}

function sendMacOsNotification({ title = 'JackYun 隔空投送', subtitle = '', message = '', sound = 'Glass' } = {}) {
  if (process.platform !== 'darwin' || process.env.NODE_ENV === 'test') return;
  const safeMsg = escapeAppleScriptString(message);
  const safeTitle = escapeAppleScriptString(title);
  const safeSub = escapeAppleScriptString(subtitle);
  const safeSound = escapeAppleScriptString(sound);
  if (!safeMsg) return;
  let script = `display notification "${safeMsg}" with title "${safeTitle}"`;
  if (safeSub) script += ` subtitle "${safeSub}"`;
  if (safeSound) script += ` sound name "${safeSound}"`;
  try {
    execFile('/usr/bin/osascript', ['-e', script], { timeout: 4000 }, () => {});
  } catch {}
}

function formatByteSize(bytes) {
  const n = Number(bytes || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function extensionForMime(mime) {
  const clean = String(mime || '').toLowerCase().split(';')[0].trim();
  const map = {
    'image/jpeg': '.jpg',
    'image/jpg': '.jpg',
    'image/png': '.png',
    'image/webp': '.webp',
    'image/heic': '.heic',
    'image/gif': '.gif',
    'application/pdf': '.pdf',
    'text/plain': '.txt',
    'text/markdown': '.md',
    'application/json': '.json',
    'application/zip': '.zip',
  };
  return map[clean] || '.bin';
}

function parseDataUrlOrBase64(dataUrl, base64, fallbackMime = 'application/octet-stream') {
  if (typeof dataUrl === 'string' && dataUrl.startsWith('data:')) {
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx > 5) {
      const header = dataUrl.slice(5, commaIdx);
      const mime = header.split(';')[0].trim() || fallbackMime;
      const isB64 = /;base64/i.test(header);
      const raw = dataUrl.slice(commaIdx + 1);
      const buffer = isB64 ? Buffer.from(raw, 'base64') : Buffer.from(decodeURIComponent(raw), 'utf8');
      return { mime, buffer };
    }
  }
  if (typeof base64 === 'string' && base64.trim()) {
    return { mime: fallbackMime, buffer: Buffer.from(base64.trim(), 'base64') };
  }
  return null;
}

function parseMultipartFormData(bodyBuffer, contentType) {
  const match = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(String(contentType || ''));
  if (!match) return null;
  const boundary = match[1] || match[2];
  const delim = Buffer.from(`--${boundary}`);
  const fields = {};
  const files = [];

  let pos = bodyBuffer.indexOf(delim);
  while (pos !== -1) {
    pos += delim.length;
    if (bodyBuffer[pos] === 45 && bodyBuffer[pos + 1] === 45) break; // --
    if (bodyBuffer[pos] === 13 && bodyBuffer[pos + 1] === 10) pos += 2;
    const nextPos = bodyBuffer.indexOf(delim, pos);
    if (nextPos === -1) break;
    let partEnd = nextPos;
    if (partEnd >= 2 && bodyBuffer[partEnd - 2] === 13 && bodyBuffer[partEnd - 1] === 10) {
      partEnd -= 2;
    }
    const headerEnd = bodyBuffer.indexOf(Buffer.from('\r\n\r\n'), pos);
    if (headerEnd === -1 || headerEnd >= partEnd) {
      pos = nextPos;
      continue;
    }
    const headerStr = bodyBuffer.subarray(pos, headerEnd).toString('utf8');
    const contentBuf = bodyBuffer.subarray(headerEnd + 4, partEnd);
    const dispMatch = /content-disposition:\s*[^\r\n]*\bname="([^"]+)"(?:[^\r\n]*\bfilename="([^"]*)")?/i.exec(headerStr);
    const ctMatch = /content-type:\s*([^\r\n]+)/i.exec(headerStr);
    if (dispMatch) {
      const fieldName = dispMatch[1];
      const fileName = dispMatch[2];
      if (fileName !== undefined && fileName !== '') {
        files.push({
          fieldName,
          fileName,
          mime: (ctMatch ? ctMatch[1].trim() : 'application/octet-stream'),
          buffer: Buffer.from(contentBuf),
        });
      } else {
        fields[fieldName] = contentBuf.toString('utf8');
      }
    }
    pos = nextPos;
  }
  return { fields, files };
}

function createLanHostGateway({
  upstreamPort,
  desktopSecret,
  version = '0.4.6',
  hostName = os.hostname().replace(/\.local$/i, ''),
  enableBonjour = process.platform === 'darwin',
  sessionsPath,
  dropDir: customDropDir,
  scanDir: customScanDir,
  dropHistoryPath: customDropHistoryPath,
  enableNotifications = process.platform === 'darwin' && process.env.NODE_ENV !== 'test',
  notifyHook = null,
  tlsConfig,
  listenHost = '0.0.0.0',
} = {}) {
  let server = null;
  let listenPort = null;
  let pin = null;
  let qrToken = null;
  let qrTokenExpiresAt = 0;
  let lastConsumedQrToken = null;
  let lastConsumedQrIp = '';
  let lastConsumedQrAt = 0;
  let bonjourProc = null;
  let bonjourActive = false;
  let lastIpSignature = '';
  let activeTls = null;
  let networkMonitor = null;
  let lastSessionSave = 0;
  const transportScheme = () => activeTls ? 'https' : 'http';
  const sessions = new Map(); // sessionId -> { id, ip, ua, createdAt, lastSeenAt }
  const recentActivities = []; // Ring buffer (max 16) of live LAN mobile/tablet actions
  const relayItems = []; // Ring buffer (max 12) for cross-device clipboard, links & Handoff
  const recentUploads = []; // Ring buffer (max 12) for streamed LAN file transfers
  const dropHistory = []; // Persisted ring buffer (max 40) for bidirectional JackYun Drop & Scanner Sync
  const MAX_DROP_HISTORY = 40;
  const MAX_DROP_BYTES = 100 * 1024 * 1024; // 100 MB cap for JackYun Drop & Scanner Sync
  let lastScanRequest = null;
  const sseClients = new Map(); // response -> paired session
  const desktopDropSseClients = new Set(); // Mac Desktop UI SSE clients (/__desktop/v1/drop/events)
  const scannerBridge = {
    active: false,
    port: 0,
    token: '',
    sessionTitle: 'A4试卷扫描',
    pageCount: 0,
    updatedAt: 0,
  };

  function notifyMac(payload) {
    if (typeof notifyHook === 'function') {
      try { notifyHook(payload); } catch {}
    }
    if (!enableNotifications) return;
    sendMacOsNotification(payload);
  }

  function broadcastSseEvent(eventName, payload) {
    const line = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const res of sseClients.keys()) {
      try {
        res.write(line);
      } catch {
        sseClients.delete(res);
      }
    }
  }

  function broadcastDesktopDropEvent(eventName, payload) {
    const line = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const res of desktopDropSseClients) {
      try {
        res.write(line);
      } catch {
        desktopDropSseClients.delete(res);
      }
    }
    try {
      const topic = String(eventName || '').replace(/:/g, '.');
      mesh.publishEvent(topic, payload, 'lan-drop');
    } catch {}
  }

  function getDropRootDir() {
    const dir = customDropDir || path.join(os.homedir(), 'Downloads', 'JackYun Drop');
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  function getScanInboxDir() {
    const dir = customScanDir || path.join(getDropRootDir(), 'Scans');
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  function getDropHistoryFilePath() {
    const baseDir = String(process.env.JACKYUN_DESKTOP_DATA_DIR || process.env.JACKYUN_DATA_DIR || '').trim()
      || path.join(os.homedir(), 'Library', 'Application Support', 'top.jackyun.desktop');
    return customDropHistoryPath || path.join(baseDir, 'lan-drop-history.json');
  }

  function saveDropHistoryToDisk() {
    try {
      const filePath = getDropHistoryFilePath();
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      const tmpPath = `${filePath}.${process.pid}.tmp`;
      fs.writeFileSync(
        tmpPath,
        JSON.stringify({ version: 1, savedAt: Date.now(), items: dropHistory.slice(0, MAX_DROP_HISTORY) }),
        { encoding: 'utf8', mode: 0o600 },
      );
      fs.renameSync(tmpPath, filePath);
    } catch {}
  }

  function loadDropHistoryFromDisk() {
    try {
      const filePath = getDropHistoryFilePath();
      if (!fs.existsSync(filePath)) return;
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (Array.isArray(parsed?.items)) {
        for (const item of parsed.items.slice(0, MAX_DROP_HISTORY)) {
          if (item && typeof item.id === 'string') {
            dropHistory.push(item);
          }
        }
      }
    } catch {}
  }

  loadDropHistoryFromDisk();

  function toPublicRemoteDropItem(item) {
    const base = {
      id: item.id,
      direction: item.direction,
      kind: item.kind,
      name: item.name,
      mime: item.mime || 'application/octet-stream',
      sizeBytes: Number(item.sizeBytes || 0),
      text: item.kind === 'text' ? String(item.text || '') : '',
      deviceName: item.deviceName || 'Device',
      pageCount: Number(item.pageCount || 0),
      subject: item.subject || '',
      acked: Boolean(item.acked),
      ackedAt: item.ackedAt || null,
      createdAt: item.createdAt,
    };
    if ((item.kind === 'file' || item.kind === 'image') && item.savedPath) {
      base.downloadUrl = `/__lan/drop/file/${encodeURIComponent(item.id)}`;
    }
    if (Array.isArray(item.pages) && item.pages.length > 0) {
      base.pages = item.pages.map(({ savedPath, ...p }) => p);
    }
    return base;
  }

  function toDesktopDropItem(item) {
    return {
      ...toPublicRemoteDropItem(item),
      savedPath: item.savedPath || '',
      scanDir: item.scanDir || '',
    };
  }

  function pushDropRecord(record) {
    dropHistory.unshift(record);
    if (dropHistory.length > MAX_DROP_HISTORY) {
      dropHistory.length = MAX_DROP_HISTORY;
    }
    saveDropHistoryToDisk();
    return record;
  }

  function getScannerBridgePublicState() {
    const isFresh = scannerBridge.active && scannerBridge.port > 0 && Date.now() - scannerBridge.updatedAt < 4 * 60 * 60 * 1000;
    return {
      active: isFresh,
      sessionTitle: scannerBridge.sessionTitle,
      pageCount: scannerBridge.pageCount,
      updatedAt: scannerBridge.updatedAt,
      lastScanRequest,
      proxyBase: '/__scan',
    };
  }

  const { getDefaultPlatformMesh } = require('./platform-mesh.cjs');
  const mesh = getDefaultPlatformMesh({ hostName, version });

  function registerScannerBridge(info = {}) {
    scannerBridge.active = Boolean(info.active) && Number(info.port) > 0;
    scannerBridge.port = Number(info.port) || 0;
    scannerBridge.token = typeof info.token === 'string' ? info.token : '';
    if (typeof info.sessionTitle === 'string' && info.sessionTitle.trim()) {
      scannerBridge.sessionTitle = info.sessionTitle.trim().slice(0, 120);
    }
    if (Number.isFinite(Number(info.pageCount))) {
      scannerBridge.pageCount = Math.max(0, Math.round(Number(info.pageCount)));
    }
    scannerBridge.updatedAt = Date.now();
    // Mirror into unified Platform Mesh service registry (/__svc/scanner/*)
    try {
      mesh.registerService({
        serviceId: 'scanner',
        pluginId: 'jackyun-scanner',
        title: 'JackYun Scanner',
        active: scannerBridge.active,
        port: scannerBridge.port,
        token: scannerBridge.token,
        tokenHeader: 'x-jy-token',
        capabilities: ['ocr.coreml', 'camera.companion', 'pdf.export'],
        exposedToLan: true,
        meta: {
          sessionTitle: scannerBridge.sessionTitle,
          pageCount: scannerBridge.pageCount,
        },
      });
    } catch {}
    const pub = getScannerBridgePublicState();
    broadcastSseEvent('scanner-status', pub);
    return pub;
  }

  function broadcastScanRequest(info = {}) {
    if (typeof info.sessionTitle === 'string' && info.sessionTitle.trim()) {
      scannerBridge.sessionTitle = info.sessionTitle.trim().slice(0, 120);
    }
    if (Number.isFinite(Number(info.pageCount))) {
      scannerBridge.pageCount = Math.max(0, Math.round(Number(info.pageCount)));
    }
    lastScanRequest = {
      id: `scan-${Date.now().toString(36)}`,
      sessionTitle: scannerBridge.sessionTitle,
      pageCount: scannerBridge.pageCount,
      note: String(info.note || '').slice(0, 140),
      requestedAt: Date.now(),
      proxyBase: '/__scan',
    };
    broadcastSseEvent('scan-request', lastScanRequest);
    try {
      mesh.publishEvent('continuity.camera.request', lastScanRequest, 'jackyun-scanner');
    } catch {}
    return lastScanRequest;
  }
  const loginFailures = new Map(); // ip -> { count, lockedUntil }
  const MAX_PIN_FAILURES = 5;
  const PIN_LOCKOUT_MS = 60_000;
  const MAX_UPLOAD_BYTES = 512 * 1024 * 1024; // 512 MB streaming upload cap

  function getLanUploadsDir() {
    const pathMod = require('node:path');
    const fs = require('node:fs');
    const dir = pathMod.join(os.homedir(), 'Downloads', 'JackYun-LAN');
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  function sanitizeUploadName(rawName) {
    const pathMod = require('node:path');
    const base = pathMod.basename(String(rawName || 'file.bin')).replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim();
    return (base || `upload-${Date.now()}.bin`).slice(0, 120);
  }

  function recordLanActivity({ device = '移动端', ip = '', action = '', detail = '' }) {
    const cleanAction = String(action || '').trim().slice(0, 80);
    if (!cleanAction) return;
    const cleanDetail = String(detail || '').trim().slice(0, 120);
    const now = Date.now();
    // Deduplicate identical consecutive action from same IP within 1.5s
    const head = recentActivities[0];
    if (head && head.ip === ip && head.action === cleanAction && head.detail === cleanDetail && now - head.ts < 1500) {
      head.ts = now;
      return;
    }
    recentActivities.unshift({
      id: `act-${now.toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      ts: now,
      device: String(device || '移动端').slice(0, 32),
      ip: String(ip || '').slice(0, 48),
      action: cleanAction,
      detail: cleanDetail,
    });
    if (recentActivities.length > 16) recentActivities.length = 16;
  }

  function describeProxiedAction(method, pathname) {
    const m = String(method || 'GET').toUpperCase();
    if (pathname.startsWith('/_next/') || pathname.startsWith('/__lan_') || pathname.includes('.')) return null;
    if (m === 'POST' && pathname === '/__desktop/v1/companion/capture') return { action: '拍照上传错题 / 素材', detail: '已推送至收集箱' };
    if (m === 'POST' && pathname === '/__desktop/v1/sql') return { action: '读写任务 / CUE 数据', detail: '实时同步 SQLite' };
    if (m === 'POST' && pathname.startsWith('/__desktop/v1/ai')) return { action: '调用本机 AI 问答', detail: pathname.replace('/__desktop/v1/', '') };
    if (m === 'POST' && pathname.startsWith('/__desktop/v1/notes')) return { action: '编辑学习笔记', detail: '' };
    if (m === 'POST' && pathname.startsWith('/__desktop/v1/focus')) return { action: '操作专注守护', detail: '' };
    if (m === 'GET') {
      const pageMap = {
        '/dashboard': '查看首页工作台',
        '/m': '打开移动学习工作台',
        '/study/tasks': '查看任务工作台',
        '/review': '复习 CUE 错题本',
        '/schedule': '查看课程表',
        '/ai': '打开 AI 助手',
        '/music': '打开音乐工作室',
        '/focus': '查看专注守护',
        '/notes': '查看学习笔记',
        '/pomodoro': '使用番茄钟',
        '/quiz': '模考刷题',
        '/study/inbox': '查看收集箱',
        '/settings': '查看系统设置',
      };
      if (pageMap[pathname]) return { action: pageMap[pathname], detail: pathname };
    }
    return null;
  }

  function getSessionsFilePath() {
    const baseDir = String(process.env.JACKYUN_DATA_DIR || '').trim()
      || require('node:path').join(os.homedir(), 'Library', 'Application Support', 'top.jackyun.desktop');
    return sessionsPath || require('node:path').join(baseDir, 'lan-host-sessions.json');
  }

  function saveSessionsToDisk() {
    try {
      const fs = require('node:fs');
      const pathMod = require('node:path');
      const filePath = getSessionsFilePath();
      fs.mkdirSync(pathMod.dirname(filePath), { recursive: true });
      const tmpPath = `${filePath}.${process.pid}.tmp`;
      const items = Array.from(sessions.values());
      fs.writeFileSync(tmpPath, JSON.stringify({ version: 1, savedAt: Date.now(), sessions: items }), { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmpPath, filePath);
      lastSessionSave = Date.now();
    } catch {}
  }

  function loadSessionsFromDisk() {
    try {
      const fs = require('node:fs');
      const filePath = getSessionsFilePath();
      if (!fs.existsSync(filePath)) return;
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      const now = Date.now();
      if (Array.isArray(parsed?.sessions)) {
        for (const s of parsed.sessions) {
          if (s && typeof s.id === 'string' && /^[a-f0-9]{48}$/.test(s.id) && now - Number(s.lastSeenAt || 0) <= SESSION_TTL_MS) {
            sessions.set(s.id, s);
          }
        }
      }
    } catch {}
  }

  loadSessionsFromDisk();

  function pruneExpiredSessions() {
    const now = Date.now();
    let changed = false;
    for (const [id, sess] of sessions.entries()) {
      if (now - sess.lastSeenAt > SESSION_TTL_MS) {
        sessions.delete(id);
        closeSessionStreams(id);
        changed = true;
      }
    }
    if (changed) saveSessionsToDisk();
  }

  function closeSessionStreams(id) {
    for (const [res, sessionId] of sseClients) {
      if (!id || sessionId === id) {
        sseClients.delete(res);
        try { res.end(); } catch {}
      }
    }
  }

  function invalidateQrGrace() {
    lastConsumedQrToken = null;
    lastConsumedQrIp = '';
    lastConsumedQrAt = 0;
  }

  function refreshQrToken() {
    qrToken = crypto.randomBytes(18).toString('hex');
    qrTokenExpiresAt = Date.now() + QR_TOKEN_TTL_MS;
    return qrToken;
  }

  function startBonjour(port) {
    stopBonjour();
    if (!enableBonjour || process.platform !== 'darwin') return;
    try {
      const serviceName = `JackYun (${hostName})`;
      const primaryIp = getRankedLanInterfaces()[0]?.ip || '';
      const txtRecords = [
        'service=jackyun-lan',
        `hostName=${hostName}`,
        `version=${version}`,
        `appVersion=${version}`,
        'features=sync,scanner,airdrop,clipboard',
        'path=/dashboard',
        `scheme=${transportScheme()}`,
      ];
      if (activeTls?.host) txtRecords.push(`tlsHost=${activeTls.host}`);
      if (primaryIp) txtRecords.push(`lanIp=${primaryIp}`);
      bonjourProc = spawn(
        '/usr/bin/dns-sd',
        ['-R', serviceName, '_jackyun._tcp', 'local', String(port), ...txtRecords],
        { stdio: 'ignore' },
      );
      bonjourActive = true;
      const proc = bonjourProc;
      const clear = () => {
        if (bonjourProc !== proc) return;
        bonjourActive = false;
        bonjourProc = null;
      };
      proc.on('error', clear);
      proc.on('exit', clear);
    } catch {
      bonjourActive = false;
      bonjourProc = null;
    }
  }

  function stopBonjour() {
    if (bonjourProc) {
      try {
        bonjourProc.kill('SIGTERM');
      } catch {}
      bonjourProc = null;
    }
    bonjourActive = false;
  }

  function getStatus() {
    pruneExpiredSessions();
    const rankedIfaces = getRankedLanInterfaces();
    const ips = rankedIfaces.map((item) => item.ip);
    const running = Boolean(server && listenPort);
    const ipSig = ips.join(',');
    if (running && ipSig && ipSig !== lastIpSignature) {
      lastIpSignature = ipSig;
      if (enableBonjour && process.platform === 'darwin') {
        startBonjour(listenPort);
      }
    }
    const urls = running ? (activeTls ? [`https://${activeTls.host}:${listenPort}`] : ips.map((ip) => `http://${ip}:${listenPort}`)) : [];
    const mdnsHost = `${hostName}.local`;
    const mdnsUrl = running ? `${transportScheme()}://${activeTls?.host || mdnsHost}:${listenPort}` : null;
    if (running && (!qrToken || Date.now() > qrTokenExpiresAt - 60_000)) {
      refreshQrToken();
    }
    const endpoints = running
      ? rankedIfaces.map((item) => {
          const baseUrl = `${transportScheme()}://${activeTls?.host || item.ip}:${listenPort}`;
          const joinUrl = qrToken ? `${baseUrl}/__lan_join?token=${qrToken}` : baseUrl;
          let qrSvg = null;
          try {
            const svg = generateQrSvg(joinUrl, { quietZone: 3, darkColor: '#09090d', lightColor: '#ffffff' });
            qrSvg = `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
          } catch {}
          return {
            ip: item.ip,
            iface: item.iface,
            kind: item.kind,
            label: item.label,
            url: baseUrl,
            qrJoinUrl: joinUrl,
            qrSvgDataUrl: qrSvg,
          };
        })
      : [];
    const primaryEndpoint = endpoints[0] || null;
    const primaryUrl = primaryEndpoint?.url || mdnsUrl || (running ? `${transportScheme()}://127.0.0.1:${listenPort}` : null);
    const qrJoinUrl = primaryEndpoint?.qrJoinUrl || (running && primaryUrl && qrToken ? `${primaryUrl}/__lan_join?token=${qrToken}` : null);
    let qrSvgDataUrl = primaryEndpoint?.qrSvgDataUrl || null;
    if (!qrSvgDataUrl && qrJoinUrl) {
      try {
        const svg = generateQrSvg(qrJoinUrl, { quietZone: 3, darkColor: '#09090d', lightColor: '#ffffff' });
        qrSvgDataUrl = `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
      } catch {}
    }

    const clients = [...sessions.values()]
      .sort((a, b) => b.lastSeenAt - a.lastSeenAt)
      .map((s) => ({
        id: sessionFingerprint(s.id).slice(0, 24),
        createdAt: s.createdAt,
        ip: s.ip,
        device: summarizeUserAgent(s.ua),
        lastSeenAt: s.lastSeenAt,
      }));

    return {
      running,
      encrypted: running && Boolean(activeTls),
      transport: running ? transportScheme() : null,
      port: listenPort,
      pin: running ? pin : null,
      hostName,
      version,
      primaryUrl,
      primaryKind: primaryEndpoint?.kind || 'lan',
      primaryLabel: primaryEndpoint?.label || '局域网',
      urls,
      endpoints,
      mdnsUrl,
      bonjourActive: running && bonjourActive,
      qrJoinUrl,
      qrSvgDataUrl,
      qrTokenExpiresAt: running ? qrTokenExpiresAt : 0,
      clientCount: clients.length,
      clients,
      lastActivity: recentActivities[0] || null,
      recentActivities: recentActivities.slice(0, 10),
      relayItems: relayItems.slice(0, 8),
      recentUploads: recentUploads.slice(0, 8),
    };
  }

  function summarizeUserAgent(ua) {
    const s = String(ua || '');
    if (/Android/i.test(s)) return 'Android';
    if (/iPad/i.test(s)) return 'iPad';
    if (/iPhone/i.test(s)) return 'iPhone';
    if (/Macintosh|Mac OS X/i.test(s)) return 'macOS';
    if (/Windows/i.test(s)) return 'Windows';
    if (/Linux/i.test(s)) return 'Linux';
    return 'Browser';
  }

  function issueSessionCookie(request, response) {
    // Replace any current session for this browser so repeated logins do not accumulate trust.
    const currentId = parseCookies(request.headers.cookie).get(SESSION_COOKIE_NAME);
    if (currentId && sessions.delete(currentId)) closeSessionStreams(currentId);
    const id = crypto.randomBytes(24).toString('hex');
    const now = Date.now();
    const rawIp = String(request.socket?.remoteAddress || '').replace(/^::ffff:/, '');
    sessions.set(id, {
      id,
      ip: rawIp || 'lan',
      ua: String(request.headers['user-agent'] || '').slice(0, 180),
      createdAt: now,
      encrypted: Boolean(activeTls),
      lastSeenAt: now,
    });
    const maxAgeSec = Math.floor(SESSION_TTL_MS / 1000);
    response.setHeader(
      'Set-Cookie',
      `${SESSION_COOKIE_NAME}=${id}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeSec}${activeTls ? '; Secure' : ''}`,
    );
    return id;
  }

  function authenticateRequest(request) {
    pruneExpiredSessions();
    const cookies = parseCookies(request.headers.cookie);
    const sid = cookies.get(SESSION_COOKIE_NAME);
    if (!sid) return null;
    const sess = sessions.get(sid);
    if (!sess || Boolean(sess.encrypted) !== Boolean(activeTls)) return null;
    sess.lastSeenAt = Date.now();
    sess.ip = String(request.socket?.remoteAddress || '').replace(/^::ffff:/, '') || sess.ip;
    if (sess.lastSeenAt - lastSessionSave > 60_000) saveSessionsToDisk();
    return sess;
  }

  function proxyToUpstream(request, response, parsedUrl) {
    const targetPort = Number(upstreamPort);
    const upstreamHost = `127.0.0.1:${targetPort}`;
    const headers = { ...request.headers };
    // Strip client cookies & replace with internal desktop session secret so secret never leaves localhost
    delete headers['x-forwarded-host'];
    headers.host = upstreamHost;
    if (headers.origin) {
      headers.origin = `http://${upstreamHost}`;
    }
    if (headers.referer) {
      try {
        const ref = new URL(headers.referer);
        headers.referer = `http://${upstreamHost}${ref.pathname}${ref.search}`;
      } catch {
        delete headers.referer;
      }
    }
    headers.cookie = `jackyun_desktop_session=${desktopSecret}`;
    headers['x-jackyun-remote-lan'] = '1';
    if (headers['sec-fetch-site'] === 'cross-site') {
      headers['sec-fetch-site'] = 'same-origin';
    }
    const remoteIp = String(request.socket?.remoteAddress || '').replace(/^::ffff:/, '');
    if (remoteIp) headers['x-forwarded-for'] = remoteIp;

    const upstreamReq = http.request(
      {
        hostname: '127.0.0.1',
        port: targetPort,
        method: request.method,
        path: `${parsedUrl.pathname}${parsedUrl.search}`,
        headers,
      },
      (upstreamRes) => {
        const resHeaders = { ...upstreamRes.headers };
        // Never leak internal jackyun_desktop_session cookie to LAN clients
        if (resHeaders['set-cookie']) {
          const list = Array.isArray(resHeaders['set-cookie'])
            ? resHeaders['set-cookie']
            : [resHeaders['set-cookie']];
          const filtered = list.filter((c) => !String(c).startsWith('jackyun_desktop_session='));
          if (filtered.length > 0) resHeaders['set-cookie'] = filtered;
          else delete resHeaders['set-cookie'];
        }
        // Rewrite absolute loopback redirects to relative paths so LAN clients stay on LAN origin
        if (typeof resHeaders.location === 'string') {
          resHeaders.location = resHeaders.location.replace(
            new RegExp(`^http://127\\.0\\.0\\.1:${targetPort}(?=/|$)`, 'i'),
            '',
          ) || '/';
        }
        // Prevent mobile/desktop browsers from caching stale HTML that points to old Next.js chunk hashes
        if (String(resHeaders['content-type'] || '').includes('text/html')) {
          resHeaders['cache-control'] = 'no-store, no-cache, must-revalidate';
        }
        response.writeHead(upstreamRes.statusCode || 200, resHeaders);
        upstreamRes.pipe(response);
      },
    );

    // Bound document/chunk waits, but leave long-running AI responses and event
    // streams untouched. A renderer must not wait forever on a dead Mac upstream.
    if (request.method === 'GET' && (parsedUrl.pathname === '/m' || parsedUrl.pathname.startsWith('/_next/static/'))) {
      upstreamReq.setTimeout(12000, () => upstreamReq.destroy(new Error('WORKSPACE_UPSTREAM_TIMEOUT')));
    }
    upstreamReq.on('error', (err) => {
      if (!response.headersSent) {
        response.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
        response.end(JSON.stringify({ error: "Mac 数据服务暂不可用", code: "UPSTREAM_UNAVAILABLE" }));
      } else {
        response.end();
      }
    });

    request.on('aborted', () => upstreamReq.destroy());
    response.on('close', () => { if (!response.writableEnded) upstreamReq.destroy(); });
    request.pipe(upstreamReq);
  }

  async function handleGatewayRequest(request, response) {
    let parsedUrl;
    try {
      parsedUrl = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
    } catch {
      response.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      response.end('Bad Request');
      return;
    }

    const pathname = parsedUrl.pathname;
    if (!isSameOriginMutation(request, Boolean(activeTls))) {
      response.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify({ ok: false, error: '拒绝跨站写入' }));
      return;
    }

    // 1. Public discovery & fast latency ping for Android/iOS Hotspot & LAN probes
    if ((pathname === '/__lan_discover' || pathname === '/__lan_ping') && request.method === 'GET') {
      const lanIp = getRankedLanInterfaces()[0]?.ip || '';
      response.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*',
      });
      response.end(
        JSON.stringify({
          ok: true,
          ts: Date.now(),
          service: 'jackyun-lan',
          product: 'JackYun Desktop',
          hostName,
          version,
          appVersion: version,
          port: listenPort,
          lanIp,
          lanPort: listenPort,
          features: ['sync', 'scanner', 'airdrop', 'clipboard'],
          pairingRequired: true,
          requiresPin: true,
          resumeProofVersion: 1,
          encrypted: Boolean(activeTls),
          scannerActive: getScannerBridgePublicState().active,
        }),
      );
      return;
    }

    // Discovery never authorizes a client. A fresh nonce lets an already paired Android
    // verify possession of the session before moving credentials to a different IP address.
    if (pathname === '/__lan_resume_proof' && request.method === 'GET') {
      pruneExpiredSessions();
      const proof = sessionProofFor(sessions, String(request.headers['x-jackyun-session-hash'] || ''), String(request.headers['x-jackyun-nonce'] || ''));
      response.writeHead(proof ? 200 : 401, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify(proof ? { ok: true, proof } : { ok: false }));
      return;
    }

    // 1b. Public PWA Web App Manifest for iPhone / iPad / Android "Add to Home Screen"
    if (pathname === '/__lan_manifest.webmanifest' && request.method === 'GET') {
      response.writeHead(200, {
        'Content-Type': 'application/manifest+json; charset=utf-8',
        'Cache-Control': 'public, max-age=3600',
      });
      response.end(
        JSON.stringify({
          name: `JackYun · ${hostName}`,
          short_name: 'JackYun',
          description: 'JackYun Mac 局域网全功能学习工作台',
          start_url: '/dashboard',
          scope: '/',
          display: 'standalone',
          orientation: 'any',
          background_color: '#09090d',
          theme_color: '#09090d',
        }),
      );
      return;
    }

    // 2. QR / One-click token join
    // - Ignore HEAD link-previews without consuming token
    // - Keep a 25s same-IP grace window on the just-consumed token so iOS Camera/Safari prefetch + real open never fails!
    if (pathname === '/__lan_join' && request.method === 'HEAD') {
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end();
      return;
    }
    if (pathname === '/__lan_join' && request.method === 'GET') {
      const provided = String(parsedUrl.searchParams.get('token') || '').trim();
      const clientIp = String(request.socket?.remoteAddress || '').replace(/^::ffff:/, '');
      const now = Date.now();
      const isFreshMatch = Boolean(provided && qrToken && now <= qrTokenExpiresAt && timingSafeStringEqual(provided, qrToken));
      const isGraceMatch = Boolean(
        !isFreshMatch &&
        provided &&
        lastConsumedQrToken &&
        now - lastConsumedQrAt <= 25_000 &&
        (!lastConsumedQrIp || lastConsumedQrIp === clientIp) &&
        timingSafeStringEqual(provided, lastConsumedQrToken),
      );
      if (isFreshMatch || isGraceMatch) {
        if (isFreshMatch) {
          lastConsumedQrToken = qrToken;
          lastConsumedQrIp = clientIp;
          lastConsumedQrAt = now;
          refreshQrToken();
        }
        issueSessionCookie(request, response);
        saveSessionsToDisk();
        recordLanActivity({
          device: summarizeUserAgent(request.headers['user-agent']),
          ip: clientIp,
          action: '扫码接入 LAN 本地服务器',
          detail: '免密认证成功',
        });
        const landingRoute = landingRouteForUserAgent(request.headers['user-agent']);
        response.writeHead(303, { Location: landingRoute, 'Cache-Control': 'no-store' });
        response.end();
        return;
      }
      response.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(renderLanLoginPage({ hostName, errorMsg: '快捷二维码已使用或过期，请重新扫码或输入 Mac 端当前 6 位配对码。' }));
      return;
    }

    // 3. LAN PIN login page & submission (with per-IP brute-force rate limiting)
    if (pathname === '/__lan_login') {
      if (request.method === 'GET') {
        response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        response.end(renderLanLoginPage({ hostName }));
        return;
      }
      if (request.method === 'POST') {
        try {
          const clientIp = String(request.socket?.remoteAddress || 'unknown');
          const failRec = loginFailures.get(clientIp);
          const now = Date.now();
          const ct = String(request.headers['content-type'] || '');
          if (failRec && failRec.lockedUntil > now) {
            const waitSec = Math.max(1, Math.ceil((failRec.lockedUntil - now) / 1000));
            const lockMsg = `输错次数过多，请在 ${waitSec} 秒后重试。`;
            if (ct.includes('application/json')) {
              response.writeHead(429, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
              response.end(JSON.stringify({ ok: false, error: lockMsg, retryAfterSeconds: waitSec }));
            } else {
              response.writeHead(429, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
              response.end(renderLanLoginPage({ hostName, errorMsg: lockMsg }));
            }
            return;
          }

          const raw = await readSmallBody(request);
          let submitted = '';
          if (ct.includes('application/json')) {
            submitted = String(JSON.parse(raw || '{}').pin || '');
          } else {
            submitted = String(new URLSearchParams(raw).get('pin') || '');
          }
          if (pin && timingSafeStringEqual(submitted.trim(), pin)) {
            loginFailures.delete(clientIp);
            issueSessionCookie(request, response);
            saveSessionsToDisk();
            recordLanActivity({
              device: summarizeUserAgent(request.headers['user-agent']),
              ip: clientIp.replace(/^::ffff:/, ''),
              action: '配对码接入 LAN 本地服务器',
              detail: '认证成功',
            });
            const landingRoute = landingRouteForUserAgent(request.headers['user-agent']);
            if (ct.includes('application/json')) {
              response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
              response.end(JSON.stringify({ ok: true, redirect: landingRoute }));
            } else {
              response.writeHead(303, { Location: landingRoute, 'Cache-Control': 'no-store' });
              response.end();
            }
            return;
          }
          const nextCount = (failRec && failRec.lockedUntil <= now ? failRec.count : 0) + 1;
          const lockedUntil = nextCount >= MAX_PIN_FAILURES ? now + PIN_LOCKOUT_MS : 0;
          loginFailures.set(clientIp, { count: nextCount >= MAX_PIN_FAILURES ? 0 : nextCount, lockedUntil });
          const errText = lockedUntil
            ? '连续输错 5 次，已临时锁定 60 秒，请核对 Mac 端配对码后重试。'
            : `配对码错误，请检查 Mac 端显示的 6 位数字（还可尝试 ${MAX_PIN_FAILURES - nextCount} 次）。`;
          if (ct.includes('application/json')) {
            response.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
            response.end(JSON.stringify({ ok: false, error: errText }));
          } else {
            response.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
            response.end(renderLanLoginPage({ hostName, errorMsg: errText }));
          }
        } catch {
          response.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
          response.end('Bad Request');
        }
        return;
      }
    }

    // 4. Require valid LAN session cookie for everything else
    const sess = authenticateRequest(request);
    if (!sess) {
      const acceptsHtml = String(request.headers.accept || '').includes('text/html');
      if (request.method === 'GET' && acceptsHtml && !pathname.startsWith('/__desktop/') && !pathname.startsWith('/api/')) {
        response.writeHead(303, { Location: '/__lan_login', 'Cache-Control': 'no-store' });
        response.end();
      } else {
        response.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        response.end(JSON.stringify({ error: '请先输入局域网配对码验证身份', loginUrl: '/__lan_login' }));
      }
      return;
    }

    // 4a. SSE real-time Continuity Event Bus for connected phones/tablets/Android
    if (pathname === '/__lan_events' && request.method === 'GET') {
      response.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      response.write(`event: connected\ndata: ${JSON.stringify({ ok: true, hostName, ts: Date.now() })}\n\n`);
      response.write(`event: scanner-status\ndata: ${JSON.stringify(getScannerBridgePublicState())}\n\n`);
      sseClients.set(response, sess.id);
      const keepAlive = setInterval(() => {
        try {
          pruneExpiredSessions();
          if (!sessions.has(sess.id)) { response.end(); return; }
          response.write(': ping\n\n');
        } catch {
          clearInterval(keepAlive);
          sseClients.delete(response);
        }
      }, 25000);
      response.on('close', () => {
        clearInterval(keepAlive);
        sseClients.delete(response);
      });
      return;
    }

    // 4a-2. Unified Scanner Reverse Proxy (/__scan/* -> 127.0.0.1:<scannerPort>/*)
    // Reuses the existing authenticated LAN session cookie — zero second QR code needed!
    if (pathname === '/__scan' || pathname.startsWith('/__scan/')) {
      const pub = getScannerBridgePublicState();
      if (!pub.active || !scannerBridge.port || !scannerBridge.token) {
        response.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        response.end(JSON.stringify({ ok: false, error: 'Mac 端 JackYun Scanner 尚未开启无线扫描服务' }));
        return;
      }
      const subPath = pathname.slice('/__scan'.length) || '/';
      const qs = parsedUrl.search || '';
      const targetPath = `${subPath}${qs}`;
      const fwdHeaders = { ...request.headers };
      delete fwdHeaders['sec-fetch-site'];
      delete fwdHeaders['sec-fetch-mode'];
      delete fwdHeaders['sec-fetch-dest'];
      delete fwdHeaders.cookie;
      fwdHeaders.host = `127.0.0.1:${scannerBridge.port}`;
      fwdHeaders.origin = `http://127.0.0.1:${scannerBridge.port}`;
      fwdHeaders['x-jy-token'] = scannerBridge.token;

      if (request.method === 'POST' && subPath.startsWith('/upload')) {
        recordLanActivity({
          device: summarizeUserAgent(sess.ua),
          ip: sess.ip,
          action: '接力拍摄直传 Scanner',
          detail: scannerBridge.sessionTitle,
        });
      }

      const proxyReq = http.request(
        {
          hostname: '127.0.0.1',
          port: scannerBridge.port,
          path: targetPath,
          method: request.method,
          headers: fwdHeaders,
        },
        (proxyRes) => {
          const respHeaders = { ...proxyRes.headers };
          respHeaders['cache-control'] = 'no-store';
          response.writeHead(proxyRes.statusCode || 200, respHeaders);
          proxyRes.pipe(response);
        },
      );
      proxyReq.on('error', () => {
        if (!response.headersSent) {
          response.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
          response.end(JSON.stringify({ ok: false, error: '无法连接本机 JackYun Scanner 服务' }));
        } else {
          response.end();
        }
      });
      request.pipe(proxyReq);
      return;
    }

    // 4a-3. Unified Platform Mesh Service Reverse Proxy (/__svc/<serviceId>/*)
    // Allows ANY registered local app/plugin sidecar to be accessed seamlessly over LAN
    if (pathname.startsWith('/__svc/')) {
      const rest = pathname.slice('/__svc/'.length);
      const slashIdx = rest.indexOf('/');
      const serviceId = slashIdx >= 0 ? rest.slice(0, slashIdx) : rest;
      const subPath = (slashIdx >= 0 ? rest.slice(slashIdx) : '/') + (parsedUrl.search || '');
      mesh.proxyServiceRequest(serviceId, subPath, request, response, { isRemoteLan: true });
      return;
    }

    // 4a-4. Unified Platform Mesh SSE Stream (/__mesh/events?topics=...&since=...)
    if (pathname === '/__mesh/events' && request.method === 'GET') {
      mesh.attachSseClient(request, response, {
        topics: parsedUrl.searchParams.get('topics') || '',
        deviceId: parsedUrl.searchParams.get('deviceId') || '',
        lastEventId: parsedUrl.searchParams.get('since') || '',
      });
      return;
    }

    // 4a-5. JackYun Drop (AirDrop-style Bidirectional File / Image / Clipboard Drop)
    // Android -> Mac: POST /__lan/drop/upload (multipart, JSON/base64/dataUrl, text, or raw binary up to 100MB)
    if (pathname === '/__lan/drop/upload' && request.method === 'POST') {
      const contentLen = Number(request.headers['content-length'] || 0);
      if (Number.isFinite(contentLen) && contentLen > MAX_DROP_BYTES) {
        response.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        response.end(JSON.stringify({ ok: false, error: '单次投送最大支持 100 MB' }));
        return;
      }
      try {
        const ct = String(request.headers['content-type'] || '').toLowerCase();
        const bodyBuf = await readBodyBuffer(request, MAX_DROP_BYTES);
        const defaultDevice = summarizeUserAgent(sess.ua);
        let deviceName = String(request.headers['x-device-name'] || defaultDevice).trim().slice(0, 64) || defaultDevice;
        let record = null;

        if (ct.includes('multipart/form-data')) {
          const parsed = parseMultipartFormData(bodyBuf, request.headers['content-type']);
          if (!parsed) {
            response.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
            response.end(JSON.stringify({ ok: false, error: '无法解析 multipart 表单' }));
            return;
          }
          if (parsed.fields.deviceName) deviceName = String(parsed.fields.deviceName).trim().slice(0, 64) || deviceName;
          const filePart = parsed.files[0];
          const textField = String(parsed.fields.text || parsed.fields.content || '').trim();
          if (filePart && filePart.buffer.length > 0) {
            const safeName = sanitizeUploadName(filePart.fileName);
            const dropRoot = getDropRootDir();
            const id = `drop-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
            const savedPath = path.join(dropRoot, `${id}-${safeName}`);
            fs.writeFileSync(savedPath, filePart.buffer);
            const mime = String(filePart.mime || 'application/octet-stream').slice(0, 120);
            record = pushDropRecord({
              id,
              direction: 'android-to-mac',
              kind: mime.startsWith('image/') ? 'image' : 'file',
              name: safeName,
              mime,
              sizeBytes: filePart.buffer.length,
              text: '',
              savedPath,
              deviceName,
              ip: sess.ip,
              acked: false,
              ackedAt: null,
              createdAt: Date.now(),
            });
          } else if (textField) {
            const cleanText = textField.slice(0, 64000);
            const id = `drop-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
            record = pushDropRecord({
              id,
              direction: 'android-to-mac',
              kind: 'text',
              name: cleanText.slice(0, 48),
              mime: 'text/plain; charset=utf-8',
              sizeBytes: Buffer.byteLength(cleanText, 'utf8'),
              text: cleanText,
              savedPath: '',
              deviceName,
              ip: sess.ip,
              acked: false,
              ackedAt: null,
              createdAt: Date.now(),
            });
          } else {
            response.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
            response.end(JSON.stringify({ ok: false, error: '未收到文件或文本内容' }));
            return;
          }
        } else if (ct.includes('application/json')) {
          const payload = JSON.parse(bodyBuf.toString('utf8') || '{}');
          if (payload.deviceName) deviceName = String(payload.deviceName).trim().slice(0, 64) || deviceName;
          const decoded = parseDataUrlOrBase64(
            payload.dataUrl,
            payload.base64,
            String(payload.mime || payload.contentType || 'application/octet-stream'),
          );
          if (decoded && decoded.buffer.length > 0) {
            if (decoded.buffer.length > MAX_DROP_BYTES) {
              response.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8' });
              response.end(JSON.stringify({ ok: false, error: '文件超出 100 MB 限制' }));
              return;
            }
            const rawName = String(payload.name || payload.fileName || `drop-${Date.now()}${extensionForMime(decoded.mime)}`);
            const safeName = sanitizeUploadName(rawName);
            const dropRoot = getDropRootDir();
            const id = `drop-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
            const savedPath = path.join(dropRoot, `${id}-${safeName}`);
            fs.writeFileSync(savedPath, decoded.buffer);
            const mime = String(payload.mime || payload.contentType || decoded.mime || 'application/octet-stream').slice(0, 120);
            const kind = payload.kind === 'image' || mime.startsWith('image/') ? 'image' : 'file';
            record = pushDropRecord({
              id,
              direction: 'android-to-mac',
              kind,
              name: safeName,
              mime,
              sizeBytes: decoded.buffer.length,
              text: '',
              savedPath,
              deviceName,
              ip: sess.ip,
              acked: false,
              ackedAt: null,
              createdAt: Date.now(),
            });
          } else {
            const cleanText = String(payload.text || payload.content || '').trim().slice(0, 64000);
            if (!cleanText) {
              response.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
              response.end(JSON.stringify({ ok: false, error: '文件内容或文本不能为空' }));
              return;
            }
            const id = `drop-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
            record = pushDropRecord({
              id,
              direction: 'android-to-mac',
              kind: 'text',
              name: String(payload.name || cleanText.slice(0, 48)).trim().slice(0, 80),
              mime: 'text/plain; charset=utf-8',
              sizeBytes: Buffer.byteLength(cleanText, 'utf8'),
              text: cleanText,
              savedPath: '',
              deviceName,
              ip: sess.ip,
              acked: false,
              ackedAt: null,
              createdAt: Date.now(),
            });
          }
        } else {
          if (bodyBuf.length === 0) {
            response.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
            response.end(JSON.stringify({ ok: false, error: '上传内容为空' }));
            return;
          }
          const rawHeaderName = request.headers['x-file-name'] ? decodeURIComponent(String(request.headers['x-file-name'])) : '';
          const rawName = parsedUrl.searchParams.get('name') || rawHeaderName || `drop-${Date.now()}${extensionForMime(ct)}`;
          const safeName = sanitizeUploadName(rawName);
          const dropRoot = getDropRootDir();
          const id = `drop-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
          const savedPath = path.join(dropRoot, `${id}-${safeName}`);
          fs.writeFileSync(savedPath, bodyBuf);
          const mime = String(ct || 'application/octet-stream').split(';')[0].trim().slice(0, 120) || 'application/octet-stream';
          record = pushDropRecord({
            id,
            direction: 'android-to-mac',
            kind: mime.startsWith('image/') ? 'image' : 'file',
            name: safeName,
            mime,
            sizeBytes: bodyBuf.length,
            text: '',
            savedPath,
            deviceName,
            ip: sess.ip,
            acked: false,
            ackedAt: null,
            createdAt: Date.now(),
          });
        }

        const notifMessage =
          record.kind === 'text'
            ? `收到来自 ${record.deviceName} 的剪贴板：${record.text.slice(0, 60)}`
            : `收到来自 ${record.deviceName} 的文件：${record.name} (${formatByteSize(record.sizeBytes)})`;

        recordLanActivity({
          device: record.deviceName,
          ip: sess.ip,
          action: record.kind === 'text' ? '隔空投送文本到 Mac' : '隔空投送文件到 Mac',
          detail: record.kind === 'text' ? record.text.slice(0, 48) : `${record.name} (${formatByteSize(record.sizeBytes)})`,
        });

        notifyMac({
          title: 'JackYun 隔空投送',
          message: notifMessage,
          sound: 'Glass',
        });
        broadcastDesktopDropEvent('drop:incoming', toDesktopDropItem(record));

        response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        response.end(JSON.stringify({ ok: true, item: toPublicRemoteDropItem(record) }));
      } catch (err) {
        const status = err?.code === 'PAYLOAD_TOO_LARGE' ? 413 : 400;
        if (!response.headersSent) {
          response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          response.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : '投送失败' }));
        }
      }
      return;
    }

    // Mac -> Android: GET /__lan/drop/inbox (pending Mac->Android items)
    if (pathname === '/__lan/drop/inbox' && request.method === 'GET') {
      const includeAcked = parsedUrl.searchParams.get('includeAcked') === '1';
      const items = dropHistory
        .filter((item) => item.direction === 'mac-to-android' && (includeAcked || !item.acked))
        .map(toPublicRemoteDropItem);
      response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify({ ok: true, items }));
      return;
    }

    // GET /__lan/drop/file/:id (download drop file by ID)
    if (pathname.startsWith('/__lan/drop/file/') && request.method === 'GET') {
      const id = decodeURIComponent(pathname.slice('/__lan/drop/file/'.length));
      const item = dropHistory.find((d) => d.id === id && d.savedPath);
      if (!item || !fs.existsSync(item.savedPath)) {
        response.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        response.end(JSON.stringify({ ok: false, error: '文件不存在或已过期' }));
        return;
      }
      try {
        const stat = fs.statSync(item.savedPath);
        if (!stat.isFile()) throw new Error('missing');
        const stream = fs.createReadStream(item.savedPath);
        response.writeHead(200, {
          'Content-Type': item.mime || 'application/octet-stream',
          'Content-Length': String(stat.size),
          'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(item.name)}`,
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        });
        stream.on('error', () => response.destroy());
        response.on('close', () => stream.destroy());
        stream.pipe(response);
      } catch {
        response.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
        response.end(JSON.stringify({ ok: false, error: '读取文件失败' }));
      }
      return;
    }

    // POST /__lan/drop/ack (Android acknowledges receipt of Mac->Android drop item(s))
    if (pathname === '/__lan/drop/ack' && request.method === 'POST') {
      try {
        const raw = await readSmallBody(request, 16 * 1024);
        const body = JSON.parse(raw || '{}');
        const idList = Array.isArray(body.ids)
          ? body.ids.map((x) => String(x || '').trim()).filter(Boolean)
          : body.id
            ? [String(body.id).trim()]
            : [];
        if (idList.length === 0) {
          response.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          response.end(JSON.stringify({ ok: false, error: '缺少 id' }));
          return;
        }
        const idSet = new Set(idList);
        const ackedIds = [];
        const now = Date.now();
        for (const item of dropHistory) {
          if (idSet.has(item.id) && item.direction === 'mac-to-android') {
            item.acked = true;
            item.ackedAt = now;
            ackedIds.push(item.id);
          }
        }
        if (ackedIds.length > 0) saveDropHistoryToDisk();
        response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        response.end(JSON.stringify({ ok: true, ackedIds }));
      } catch {
        response.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        response.end(JSON.stringify({ ok: false, error: '无效的确认请求' }));
      }
      return;
    }

    // 4a-6. Direct Android -> Mac Scanner Sync (POST /__lan/scan/upload & GET /__lan/scan/recent)
    if (pathname === '/__lan/scan/upload' && request.method === 'POST') {
      const contentLen = Number(request.headers['content-length'] || 0);
      if (Number.isFinite(contentLen) && contentLen > MAX_DROP_BYTES) {
        response.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        response.end(JSON.stringify({ ok: false, error: '扫描件总大小不能超过 100 MB' }));
        return;
      }
      try {
        const ct = String(request.headers['content-type'] || '').toLowerCase();
        const bodyBuf = await readBodyBuffer(request, MAX_DROP_BYTES);
        const defaultDevice = summarizeUserAgent(sess.ua);
        let title = `扫描件 ${new Date().toLocaleTimeString('zh-CN', { hour12: false }).replace(/:/g, '-')}`;
        let subject = '';
        let deviceName = String(request.headers['x-device-name'] || defaultDevice).trim().slice(0, 64) || defaultDevice;
        const rawPages = [];

        if (ct.includes('application/json')) {
          const payload = JSON.parse(bodyBuf.toString('utf8') || '{}');
          if (typeof payload.title === 'string' && payload.title.trim()) title = payload.title.trim().slice(0, 100);
          if (typeof payload.subject === 'string' && payload.subject.trim()) subject = payload.subject.trim().slice(0, 64);
          if (typeof payload.deviceName === 'string' && payload.deviceName.trim()) deviceName = payload.deviceName.trim().slice(0, 64);

          if (Array.isArray(payload.pages) && payload.pages.length > 0) {
            for (const p of payload.pages) {
              const decoded = parseDataUrlOrBase64(p?.dataUrl, p?.base64, String(p?.mime || 'image/jpeg'));
              if (decoded && decoded.buffer.length > 0) {
                rawPages.push({
                  buffer: decoded.buffer,
                  mime: decoded.mime,
                  width: Number(p?.width || 0) || 0,
                  height: Number(p?.height || 0) || 0,
                });
              }
            }
          } else {
            const single = parseDataUrlOrBase64(payload.dataUrl, payload.base64, String(payload.mime || 'image/jpeg'));
            if (single && single.buffer.length > 0) {
              rawPages.push({
                buffer: single.buffer,
                mime: single.mime,
                width: Number(payload.width || 0) || 0,
                height: Number(payload.height || 0) || 0,
              });
            }
          }
        } else if (ct.includes('multipart/form-data')) {
          const parsed = parseMultipartFormData(bodyBuf, request.headers['content-type']);
          if (parsed) {
            if (parsed.fields.title) title = String(parsed.fields.title).trim().slice(0, 100) || title;
            if (parsed.fields.subject) subject = String(parsed.fields.subject).trim().slice(0, 64);
            if (parsed.fields.deviceName) deviceName = String(parsed.fields.deviceName).trim().slice(0, 64) || deviceName;
            for (const f of parsed.files) {
              if (f.buffer.length > 0) {
                rawPages.push({ buffer: f.buffer, mime: f.mime || 'image/jpeg', width: 0, height: 0 });
              }
            }
          }
        } else if (bodyBuf.length > 0) {
          const mime = String(ct || 'image/jpeg').split(';')[0].trim() || 'image/jpeg';
          rawPages.push({ buffer: bodyBuf, mime, width: 0, height: 0 });
        }

        if (rawPages.length === 0) {
          response.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          response.end(JSON.stringify({ ok: false, error: '未收到有效扫描页面' }));
          return;
        }

        const totalBytes = rawPages.reduce((sum, p) => sum + p.buffer.length, 0);
        if (totalBytes > MAX_DROP_BYTES) {
          response.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8' });
          response.end(JSON.stringify({ ok: false, error: '扫描件总大小超出 100 MB 限制' }));
          return;
        }

        const scanId = `scan-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
        const safeFolderTitle = sanitizeUploadName(title).replace(/\s+/g, '_').slice(0, 64);
        const targetScanDir = path.join(getScanInboxDir(), `${scanId}-${safeFolderTitle}`);
        fs.mkdirSync(targetScanDir, { recursive: true });

        const savedPages = [];
        for (let i = 0; i < rawPages.length; i += 1) {
          const p = rawPages[i];
          const ext = extensionForMime(p.mime);
          const fileName = `page-${String(i + 1).padStart(2, '0')}${ext}`;
          const filePath = path.join(targetScanDir, fileName);
          fs.writeFileSync(filePath, p.buffer);
          savedPages.push({
            index: i + 1,
            fileName,
            mime: p.mime,
            sizeBytes: p.buffer.length,
            width: p.width,
            height: p.height,
            savedPath: filePath,
          });
        }

        const createdAt = Date.now();
        const manifest = {
          id: scanId,
          title,
          subject,
          deviceName,
          pageCount: savedPages.length,
          sizeBytes: totalBytes,
          createdAt,
          pages: savedPages.map(({ savedPath, ...rest }) => rest),
        };
        fs.writeFileSync(path.join(targetScanDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');

        // Best-effort forward to active native JackYun Scanner sidecar if running
        const pubScanner = getScannerBridgePublicState();
        if (pubScanner.active && scannerBridge.port > 0 && scannerBridge.token) {
          for (const page of rawPages) {
            try {
              const fwdReq = http.request({
                hostname: '127.0.0.1',
                port: scannerBridge.port,
                path: '/upload',
                method: 'POST',
                headers: {
                  'Content-Type': page.mime || 'image/jpeg',
                  'Content-Length': String(page.buffer.length),
                  'x-jy-token': scannerBridge.token,
                },
              });
              fwdReq.on('error', () => {});
              fwdReq.end(page.buffer);
            } catch {}
          }
          scannerBridge.pageCount += rawPages.length;
          scannerBridge.updatedAt = Date.now();
        }

        const record = pushDropRecord({
          id: scanId,
          direction: 'android-to-mac',
          kind: 'scan',
          name: title,
          mime: savedPages[0]?.mime || 'image/jpeg',
          sizeBytes: totalBytes,
          text: '',
          savedPath: savedPages[0]?.savedPath || targetScanDir,
          scanDir: targetScanDir,
          subject,
          pageCount: savedPages.length,
          pages: savedPages,
          deviceName,
          ip: sess.ip,
          acked: false,
          ackedAt: null,
          createdAt,
        });

        recordLanActivity({
          device: deviceName,
          ip: sess.ip,
          action: '同步扫描件到 Mac',
          detail: `${title}（${savedPages.length} 页）`,
        });

        notifyMac({
          title: 'JackYun 扫描同步',
          message: `📄 收到来自 ${deviceName} 的扫描件：${title}（${savedPages.length} 页）`,
          sound: 'Glass',
        });

        const desktopPayload = toDesktopDropItem(record);
        broadcastDesktopDropEvent('scan:incoming', desktopPayload);
        broadcastSseEvent('scan:incoming', toPublicRemoteDropItem(record));

        response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        response.end(JSON.stringify({ ok: true, scan: manifest }));
      } catch (err) {
        const status = err?.code === 'PAYLOAD_TOO_LARGE' ? 413 : 400;
        if (!response.headersSent) {
          response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          response.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : '扫描件同步失败' }));
        }
      }
      return;
    }

    if (pathname === '/__lan/scan/recent' && request.method === 'GET') {
      const scans = dropHistory.filter((item) => item.kind === 'scan').map(toPublicRemoteDropItem);
      response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify({ ok: true, scans }));
      return;
    }

    // 4b. Authenticated LAN client metadata & logout endpoints for mobile/tablet shell
    if (pathname === '/__lan_client_info' && request.method === 'GET') {
      response.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      response.end(
        JSON.stringify({
          ok: true,
          isLanClient: true,
          hostName,
          version,
          port: listenPort,
          device: summarizeUserAgent(sess.ua),
          ip: sess.ip,
          clientCount: sessions.size,
          features: {
            tasks: true,
            cue: true,
            schedule: true,
            ai: true,
            notes: true,
            music: true,
            focus: true,
            cameraCapture: true,
            trash: true,
            deskBoard: true,
            remoteControl: true,
          },
        }),
      );
      return;
    }

    // 4c. Mac <-> Android Live Desk Board snapshot (StandBy / Task Board / Now Doing)
    if (pathname === '/__lan/live-status' && request.method === 'GET') {
      try {
        const { buildLiveDeskSnapshot } = require('./lan-desk-companion.cjs');
        const snap = buildLiveDeskSnapshot({
          hostName,
          version,
          relayItems,
          clientsCount: sessions.size,
        });
        response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        response.end(JSON.stringify(snap));
      } catch (err) {
        response.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        response.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : '读取 Mac 实时状态失败' }));
      }
      return;
    }

    // 4d. Mac <-> Android Remote Control (KDE Connect / Stream Deck actions)
    if (pathname === '/__lan/remote-control' && request.method === 'POST') {
      try {
        const raw = await readSmallBody(request, 32 * 1024);
        const body = JSON.parse(raw || '{}');
        const { executeRemoteControl } = require('./lan-desk-companion.cjs');
        const device = summarizeUserAgent(sess.ua);
        const result = await executeRemoteControl(body.action, body.payload || body, {
          onClipboardPushed: (text) => {
            const item = {
              id: `rel-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
              ts: Date.now(),
              device,
              kind: 'text',
              content: text.slice(0, 12000),
            };
            relayItems.unshift(item);
            if (relayItems.length > 12) relayItems.length = 12;
          },
        });
        recordLanActivity({
          device,
          ip: sess.ip,
          action: `remote:${String(body.action || 'unknown')}`,
          detail: result.ok ? '已执行' : String(result.error || '失败'),
        });
        const statusCode = result.ok ? 200 : (result.statusCode || 400);
        response.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        response.end(JSON.stringify(result));
      } catch (err) {
        response.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        response.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : '遥控指令执行失败' }));
      }
      return;
    }

    if (pathname === '/__lan_activity' && request.method === 'POST') {
      try {
        const raw = await readSmallBody(request, 8 * 1024);
        const body = JSON.parse(raw || '{}');
        recordLanActivity({
          device: summarizeUserAgent(sess.ua),
          ip: sess.ip,
          action: body.action,
          detail: body.detail,
        });
        response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        response.end(JSON.stringify({ ok: true }));
      } catch {
        response.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        response.end(JSON.stringify({ ok: false }));
      }
      return;
    }

    // Cross-device Clipboard / Link / Handoff Relay
    if (pathname === '/__lan_relay') {
      if (request.method === 'GET') {
        response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        response.end(JSON.stringify({ ok: true, items: relayItems.slice(0, 10) }));
        return;
      }
      if (request.method === 'POST') {
        try {
          const raw = await readSmallBody(request, 64 * 1024);
          const body = JSON.parse(raw || '{}');
          const content = String(body.content || '').trim().slice(0, 12000);
          if (!content) {
            response.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
            response.end(JSON.stringify({ ok: false, error: '内容不能为空' }));
            return;
          }
          const kind = body.kind === 'url' || body.kind === 'handoff' ? body.kind : 'text';
          const device = summarizeUserAgent(sess.ua);
          const item = {
            id: `rel-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
            ts: Date.now(),
            device,
            kind,
            content,
          };
          relayItems.unshift(item);
          if (relayItems.length > 12) relayItems.length = 12;
          recordLanActivity({
            device,
            ip: sess.ip,
            action: kind === 'handoff' ? '接力页面到 Mac' : '发送剪贴板内容',
            detail: content.slice(0, 48),
          });
          const dropRec = pushDropRecord({
            id: item.id,
            direction: 'android-to-mac',
            kind: 'text',
            name: content.slice(0, 48),
            mime: 'text/plain; charset=utf-8',
            sizeBytes: Buffer.byteLength(content, 'utf8'),
            text: content,
            savedPath: '',
            deviceName: device,
            ip: sess.ip,
            acked: false,
            ackedAt: null,
            createdAt: item.ts,
          });
          notifyMac({
            title: 'JackYun 隔空投送',
            message: `收到来自 ${device} 的剪贴板：${content.slice(0, 60)}`,
            sound: 'Glass',
          });
          broadcastDesktopDropEvent('drop:incoming', toDesktopDropItem(dropRec));
          response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          response.end(JSON.stringify({ ok: true, item }));
        } catch {
          response.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          response.end(JSON.stringify({ ok: false, error: '解析失败' }));
        }
        return;
      }
    }

    // Streaming LAN File Upload (up to 64 MB -> ~/Downloads/JackYun-LAN/)
    if (pathname === '/__lan_upload' && request.method === 'POST') {
      const contentLen = Number(request.headers['content-length'] || 0);
      if (Number.isFinite(contentLen) && contentLen > MAX_UPLOAD_BYTES) {
        response.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8' });
        response.end(JSON.stringify({ ok: false, error: '单文件最大支持 512 MB' }));
        return;
      }
      const fs = require('node:fs');
      const pathMod = require('node:path');
      const encodedName = String(request.headers['x-file-name'] || 'upload.bin');
      let rawName = parsedUrl.searchParams.get('name') || encodedName;
      if (request.headers['x-file-name']) {
        try { rawName = decodeURIComponent(encodedName); }
        catch {
          response.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          response.end(JSON.stringify({ ok: false, error: '文件名编码无效' }));
          return;
        }
      }
      const safeName = sanitizeUploadName(rawName);
      const dir = getLanUploadsDir();
      const targetName = `${Date.now().toString(36)}-${safeName}`;
      const targetPath = pathMod.join(dir, targetName);
      const device = summarizeUserAgent(sess.ua);
      let receivedBytes = 0;
      let aborted = false;

      const out = fs.createWriteStream(targetPath);
      request.on('data', (chunk) => {
        receivedBytes += chunk.length;
        if (receivedBytes > MAX_UPLOAD_BYTES && !aborted) {
          aborted = true;
          out.destroy();
          try { fs.unlinkSync(targetPath); } catch {}
          if (!response.headersSent) {
            response.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8' });
            response.end(JSON.stringify({ ok: false, error: '文件超出 512 MB 限制' }));
          }
          request.destroy();
        }
      });
      request.pipe(out);
      out.on('finish', () => {
        if (aborted) return;
        const entry = {
          id: `up-${Date.now().toString(36)}-${crypto.randomBytes(5).toString('hex')}`,
          ts: Date.now(),
          device,
          name: safeName,
          savedName: targetName,
          savedPath: targetPath,
          sizeBytes: receivedBytes,
        };
        recentUploads.unshift(entry);
        if (recentUploads.length > 12) recentUploads.length = 12;
        recordLanActivity({
          device,
          ip: sess.ip,
          action: '快传文件到 Mac',
          detail: `${safeName} (${(receivedBytes / 1024 / 1024).toFixed(2)} MB)`,
        });
        const dropRec = pushDropRecord({
          id: entry.id,
          direction: 'android-to-mac',
          kind: /\.(png|jpe?g|webp|heic|gif)$/i.test(safeName) ? 'image' : 'file',
          name: safeName,
          mime: 'application/octet-stream',
          sizeBytes: receivedBytes,
          text: '',
          savedPath: targetPath,
          deviceName: device,
          ip: sess.ip,
          acked: false,
          ackedAt: null,
          createdAt: entry.ts,
        });
        notifyMac({
          title: 'JackYun 隔空投送',
          message: `收到来自 ${device} 的文件：${safeName} (${formatByteSize(receivedBytes)})`,
          sound: 'Glass',
        });
        broadcastDesktopDropEvent('drop:incoming', toDesktopDropItem(dropRec));
        if (!response.headersSent) {
          response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          response.end(JSON.stringify({ ok: true, file: entry }));
        }
      });
      out.on('error', () => {
        if (aborted) return;
        aborted = true;
        try { fs.unlinkSync(targetPath); } catch {}
        if (!response.headersSent) {
          response.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
          response.end(JSON.stringify({ ok: false, error: '写入文件失败' }));
        }
      });
      return;
    }

    if (pathname === '/__lan_uploads' && request.method === 'GET') {
      response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify({ ok: true, files: recentUploads.slice(0, 12).map(({ savedPath, ...item }) => item) }));
      return;
    }

    if (pathname.startsWith('/__lan_uploads/') && request.method === 'GET') {
      const id = pathname.slice('/__lan_uploads/'.length);
      // Only files recorded by this gateway, never arbitrary host disk paths.
      const entry = recentUploads.find((item) => item.id === id);
      if (!entry) { response.writeHead(404); response.end(); return; }
      const fs = require('node:fs');
      try {
        const stat = fs.statSync(entry.savedPath);
        if (!stat.isFile()) throw new Error('missing');
        const stream = fs.createReadStream(entry.savedPath);
        response.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Length': stat.size,
          'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(entry.name)}`,
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        });
        stream.on('error', () => response.destroy());
        response.on('close', () => stream.destroy());
        stream.pipe(response);
      } catch { response.writeHead(404); response.end(); }
      return;
    }

    if (pathname === '/__lan_logout' && request.method === 'POST') {
      const cookies = parseCookies(request.headers.cookie);
      const sid = cookies.get(SESSION_COOKIE_NAME);
      recordLanActivity({
        device: summarizeUserAgent(sess.ua),
        ip: sess.ip,
        action: '断开 LAN 连接',
        detail: '',
      });
      if (sid && sessions.delete(sid)) {
        closeSessionStreams(sid);
        saveSessionsToDisk();
      }
      response.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Set-Cookie': `${SESSION_COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${activeTls ? '; Secure' : ''}`,
      });
      response.end(JSON.stringify({ ok: true, loginUrl: '/__lan_login' }));
      return;
    }

    // 5. Block Mac-native-only sensitive endpoints for remote LAN clients
    // Allow read-only GET /__desktop/v1/packages to return an empty list instead of 403 so LAN dashboards don't pop JY-1002
    if (request.method === 'GET' && (pathname === '/__desktop/v1/packages' || pathname === '/__desktop/packages')) {
      response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify({ ok: true, packages: [], lanReadOnly: true }));
      return;
    }
    if (isRemotePathBlocked(pathname)) {
      response.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify({ error: '此原生桌面功能仅限在 Mac 主机端操作', remoteBlocked: true }));
      return;
    }

    // 6. Record passive activity & proxy transparently to local JackYun Desktop server
    const inferred = describeProxiedAction(request.method, pathname);
    if (inferred) {
      recordLanActivity({
        device: summarizeUserAgent(sess.ua),
        ip: sess.ip,
        action: inferred.action,
        detail: inferred.detail,
      });
    }
    proxyToUpstream(request, response, parsedUrl);
  }

  async function bindPortRange(startPort) {
    // Android, Bonjour, QR and the unified gateway must agree on the configured port.
    // Do not silently bind a different port when 45820 is occupied.
    const candidates = [startPort];

    let lastErr = null;
    for (const candidate of candidates) {
      const handler = (req, res) => {
        void handleGatewayRequest(req, res).catch(() => {
          if (!res.headersSent && !res.destroyed) {
            res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
            res.end(JSON.stringify({ error: '局域网请求失败', code: 'LAN_GATEWAY_ERROR' }));
          } else if (!res.destroyed) res.destroy();
        });
      };
      const srv = activeTls ? https.createServer(activeTls.options, handler) : http.createServer(handler);
      srv.__jackyunLanGateway = true;
      try {
        await new Promise((resolve, reject) => {
          srv.once('error', reject);
          srv.listen(candidate, listenHost, () => {
            srv.off('error', reject);
            resolve();
          });
        });
        const addr = srv.address();
        return { srv, port: typeof addr === 'object' && addr ? addr.port : candidate };
      } catch (err) {
        lastErr = err;
        try { srv.close(); } catch {}
      }
    }
    if (lastErr?.code === 'EADDRINUSE') throw new Error(`局域网端口 ${startPort} 已被占用，请关闭占用程序后重试`);
    throw lastErr || new Error('无法监听局域网共享端口');
  }

  let lifecycle = Promise.resolve();
  function queueLifecycle(operation) {
    const next = lifecycle.then(operation, operation);
    lifecycle = next.catch(() => {});
    return next;
  }
  function start(options = {}) { return queueLifecycle(() => startInternal(options)); }
  function stop() { return queueLifecycle(stopInternal); }

  async function startInternal({ port = DEFAULT_LAN_HOST_PORT, customPin = '' } = {}) {
    if (server && listenPort) {
      return getStatus();
    }
    activeTls = tlsConfig === undefined ? readLanTlsConfig() : tlsConfig;
    // A session established over cleartext must be re-paired before HTTPS is enabled.
    for (const [id, session] of sessions) if (Boolean(session.encrypted) !== Boolean(activeTls)) sessions.delete(id);
    saveSessionsToDisk();
    const { srv, port: boundPort } = await bindPortRange(port);
    server = srv;
    listenPort = boundPort;
    pin = String(customPin || '').trim() || generateSixDigitPin();
    refreshQrToken();
    lastIpSignature = getLanIPv4Addresses().join(',');
    startBonjour(boundPort);
    networkMonitor = setInterval(() => {
      const signature = getLanIPv4Addresses().join(',');
      if (signature !== lastIpSignature || (!bonjourActive && enableBonjour)) {
        lastIpSignature = signature;
        startBonjour(boundPort);
      }
      pruneExpiredSessions();
    }, 10000);
    networkMonitor.unref?.();
    return getStatus();
  }

  async function sendToAndroid(payload = {}) {
    const deviceName = String(payload.deviceName || hostName || 'Mac').trim().slice(0, 64);
    let record = null;

    if (typeof payload.filePath === 'string' && payload.filePath.trim()) {
      const resolved = path.resolve(payload.filePath.trim());
      const stat = fs.statSync(resolved);
      if (!stat.isFile()) throw new Error('指定路径不是有效文件');
      if (stat.size > MAX_DROP_BYTES) throw new Error('单次投送最大支持 100 MB');
      const safeName = sanitizeUploadName(payload.name || path.basename(resolved));
      const dropRoot = getDropRootDir();
      const id = `drop-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
      const savedPath = path.join(dropRoot, `${id}-${safeName}`);
      fs.copyFileSync(resolved, savedPath);
      const mime = String(payload.mime || 'application/octet-stream').slice(0, 120);
      record = pushDropRecord({
        id,
        direction: 'mac-to-android',
        kind: mime.startsWith('image/') ? 'image' : 'file',
        name: safeName,
        mime,
        sizeBytes: stat.size,
        text: '',
        savedPath,
        deviceName,
        ip: '127.0.0.1',
        acked: false,
        ackedAt: null,
        createdAt: Date.now(),
      });
    } else {
      const decoded = parseDataUrlOrBase64(
        payload.dataUrl,
        payload.base64,
        String(payload.mime || payload.contentType || 'application/octet-stream'),
      );
      if (decoded && decoded.buffer.length > 0) {
        if (decoded.buffer.length > MAX_DROP_BYTES) throw new Error('单次投送最大支持 100 MB');
        const rawName = String(payload.name || payload.fileName || `mac-drop-${Date.now()}${extensionForMime(decoded.mime)}`);
        const safeName = sanitizeUploadName(rawName);
        const dropRoot = getDropRootDir();
        const id = `drop-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
        const savedPath = path.join(dropRoot, `${id}-${safeName}`);
        fs.writeFileSync(savedPath, decoded.buffer);
        const mime = String(payload.mime || payload.contentType || decoded.mime || 'application/octet-stream').slice(0, 120);
        record = pushDropRecord({
          id,
          direction: 'mac-to-android',
          kind: payload.kind === 'image' || mime.startsWith('image/') ? 'image' : 'file',
          name: safeName,
          mime,
          sizeBytes: decoded.buffer.length,
          text: '',
          savedPath,
          deviceName,
          ip: '127.0.0.1',
          acked: false,
          ackedAt: null,
          createdAt: Date.now(),
        });
      } else {
        const cleanText = String(payload.text || payload.content || '').trim().slice(0, 64000);
        if (!cleanText) throw new Error('请提供要发送的文件或文本内容');
        const id = `drop-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
        record = pushDropRecord({
          id,
          direction: 'mac-to-android',
          kind: 'text',
          name: String(payload.name || cleanText.slice(0, 48)).trim().slice(0, 80),
          mime: 'text/plain; charset=utf-8',
          sizeBytes: Buffer.byteLength(cleanText, 'utf8'),
          text: cleanText,
          savedPath: '',
          deviceName,
          ip: '127.0.0.1',
          acked: false,
          ackedAt: null,
          createdAt: Date.now(),
        });
      }
    }

    const remoteItem = toPublicRemoteDropItem(record);
    broadcastSseEvent('drop:incoming', remoteItem);
    broadcastDesktopDropEvent('drop:sent', toDesktopDropItem(record));
    return toDesktopDropItem(record);
  }

  function getRecentDrops({ direction = '', limit = 20 } = {}) {
    const cap = Math.max(1, Math.min(MAX_DROP_HISTORY, Number(limit) || 20));
    const list = direction ? dropHistory.filter((item) => item.direction === direction) : dropHistory;
    return list.slice(0, cap).map(toDesktopDropItem);
  }

  function handleDesktopDropApi(request, response, parsedUrl) {
    if (request.headers['x-jackyun-remote-lan'] === '1') {
      response.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify({ ok: false, error: '此接口仅限 Mac 桌面端使用', remoteBlocked: true }));
      return true;
    }

    const pathname = parsedUrl.pathname;

    // 1. Desktop UI SSE stream: GET /__desktop/v1/drop/events
    if (pathname === '/__desktop/v1/drop/events' && request.method === 'GET') {
      response.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      response.write(`event: connected\ndata: ${JSON.stringify({ ok: true, hostName, recent: getRecentDrops({ limit: 8 }), ts: Date.now() })}\n\n`);
      desktopDropSseClients.add(response);
      const keepAlive = setInterval(() => {
        try {
          response.write(': ping\n\n');
        } catch {
          clearInterval(keepAlive);
          desktopDropSseClients.delete(response);
        }
      }, 25000);
      if (typeof keepAlive.unref === 'function') keepAlive.unref();
      const cleanup = () => {
        clearInterval(keepAlive);
        desktopDropSseClients.delete(response);
      };
      request.on('close', cleanup);
      response.on('close', cleanup);
      return true;
    }

    // 2. Recent incoming & outgoing drops/scans: GET /__desktop/v1/drop/recent
    if (pathname === '/__desktop/v1/drop/recent' && request.method === 'GET') {
      const direction = String(parsedUrl.searchParams.get('direction') || '').trim();
      const limit = Number(parsedUrl.searchParams.get('limit') || 20);
      response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify({ ok: true, items: getRecentDrops({ direction, limit }) }));
      return true;
    }

    // 3. Mac -> Android send: POST /__desktop/v1/drop/send
    if (pathname === '/__desktop/v1/drop/send' && request.method === 'POST') {
      void (async () => {
        try {
          const bodyBuf = await readBodyBuffer(request, MAX_DROP_BYTES);
          const payload = JSON.parse(bodyBuf.toString('utf8') || '{}');
          const item = await sendToAndroid(payload);
          response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          response.end(JSON.stringify({ ok: true, item }));
        } catch (err) {
          const status = err?.code === 'PAYLOAD_TOO_LARGE' ? 413 : 400;
          if (!response.headersSent) {
            response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
            response.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : '发送失败' }));
          }
        }
      })();
      return true;
    }

    // 4. Open or Reveal in Finder for a recorded drop/scan: POST /__desktop/v1/drop/open
    if (pathname === '/__desktop/v1/drop/open' && request.method === 'POST') {
      void (async () => {
        try {
          const raw = await readSmallBody(request, 16 * 1024);
          const body = JSON.parse(raw || '{}');
          const id = String(body.id || '').trim();
          const action = body.action === 'reveal' ? 'reveal' : 'open';
          const record = dropHistory.find((item) => item.id === id);
          const targetPath = record?.kind === 'scan'
            ? (action === 'reveal' ? (record.scanDir || record.savedPath) : (record.savedPath || record.scanDir))
            : record?.savedPath;
          if (!targetPath || !fs.existsSync(targetPath)) {
            response.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
            response.end(JSON.stringify({ ok: false, error: '文件不存在或已移动' }));
            return;
          }
          if (process.platform === 'darwin') {
            const args = action === 'reveal' ? ['-R', targetPath] : [targetPath];
            execFile('/usr/bin/open', args, () => {});
          }
          response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          response.end(JSON.stringify({ ok: true, action, path: targetPath }));
        } catch (err) {
          response.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          response.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : '打开失败' }));
        }
      })();
      return true;
    }

    return false;
  }

  async function stopInternal() {
    stopBonjour();
    clearInterval(networkMonitor);
    networkMonitor = null;
    closeSessionStreams();
    for (const res of desktopDropSseClients) {
      try { res.end(); } catch {}
    }
    desktopDropSseClients.clear();
    sessions.clear();
    saveSessionsToDisk();
    pin = null;
    qrToken = null;
    qrTokenExpiresAt = 0;
    invalidateQrGrace();
    const prev = server;
    server = null;
    listenPort = null;
    if (prev) {
      await new Promise((resolve) => { prev.close(() => resolve()); prev.closeAllConnections?.(); });
    }
    return getStatus();
  }

  function rotatePin(customPin = '') {
    if (!server || !listenPort) return getStatus();
    pin = String(customPin || '').trim() || generateSixDigitPin();
    sessions.clear();
    closeSessionStreams();
    saveSessionsToDisk();
    invalidateQrGrace();
    refreshQrToken();
    return getStatus();
  }

  function kickAllClients() {
    closeSessionStreams();
    sessions.clear();
    saveSessionsToDisk();
    invalidateQrGrace();
    refreshQrToken();
    return getStatus();
  }

  function revokeClient(publicId) {
    if (typeof publicId !== 'string' || !/^[a-f0-9]{24}$/.test(publicId)) throw new Error('无效设备编号');
    for (const [id] of sessions) {
      if (sessionFingerprint(id).slice(0, 24) === publicId) {
        sessions.delete(id);
        closeSessionStreams(id);
        saveSessionsToDisk();
        invalidateQrGrace();
        refreshQrToken();
        break;
      }
    }
    return getStatus();
  }

  process.once('exit', stopBonjour);

  return {
    start,
    stop,
    rotatePin,
    kickAllClients,
    revokeClient,
    refreshQr() {
      if (server && listenPort) { invalidateQrGrace(); refreshQrToken(); }
      return getStatus();
    },
    getStatus,
    registerScannerBridge,
    broadcastScanRequest,
    getScannerBridgePublicState,
    sendToAndroid,
    getRecentDrops,
    handleRequest: handleGatewayRequest,
    handleDesktopDropApi,
  };
}

let defaultGateway = null;

function getDefaultGateway({ upstreamPort, desktopSecret, version } = {}) {
  if (!defaultGateway) {
    defaultGateway = createLanHostGateway({
      upstreamPort: upstreamPort || Number(process.env.PORT || 45817),
      desktopSecret: desktopSecret || String(process.env.JACKYUN_DESKTOP_SECRET || ''),
      version: version || process.env.JACKYUN_DESKTOP_VERSION || '0.4.6',
    });
  }
  return defaultGateway;
}

function handleLanHostApi(request, response, options = {}) {
  if (request.headers['x-jackyun-remote-lan'] === '1') {
    response.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
    response.end(JSON.stringify({ error: '局域网主机开关仅限在 Mac 本机控制', remoteBlocked: true }));
    return true;
  }

  const gateway = getDefaultGateway(options);
  if (request.method === 'GET') {
    response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    response.end(JSON.stringify({ result: gateway.getStatus() }));
    return true;
  }

  if (request.method !== 'POST') {
    response.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8' });
    response.end(JSON.stringify({ error: 'Method Not Allowed' }));
    return true;
  }

  void (async () => {
    try {
      const raw = await readSmallBody(request);
      const body = raw ? JSON.parse(raw) : {};
      const action = String(body.action || 'status');
      let result;
      if (action === 'start') {
        result = await gateway.start({
          port: Number.isInteger(body.port) ? body.port : DEFAULT_LAN_HOST_PORT,
          customPin: typeof body.customPin === 'string' ? body.customPin : '',
        });
      } else if (action === 'stop') {
        result = await gateway.stop();
      } else if (action === 'rotate-pin') {
        result = gateway.rotatePin(typeof body.customPin === 'string' ? body.customPin : '');
      } else if (action === 'kick-all') {
        result = gateway.kickAllClients();
      } else if (action === 'revoke-client') {
        result = gateway.revokeClient(body.clientId);
      } else if (action === 'refresh-qr') {
        result = gateway.refreshQr();
      } else {
        result = gateway.getStatus();
      }
      response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify({ result }));
    } catch (err) {
      response.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify({ error: err instanceof Error ? err.message : '局域网主机操作失败' }));
    }
  })();
  return true;
}

module.exports = {
  landingRouteForUserAgent,
  DEFAULT_LAN_HOST_PORT,
  REMOTE_BLOCKED_PREFIXES,
  isRemotePathBlocked,
  createLanHostGateway,
  getDefaultGateway,
  handleLanHostApi,
};
