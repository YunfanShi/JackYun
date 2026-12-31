'use strict';

// Loaded before Next's standalone server. The server remains on a stable origin
// for WebView storage, while a per-launch secret gates requests to that origin.
const http = require('node:http');
const crypto = require('node:crypto');
const { handleCueImages } = require('./cue-image-api.cjs');
const { handlePackages } = require('./package-api.cjs');
const { handleModuleRequest } = require('./module-runtime.cjs');
const { handleDiagnostics, handleHealth } = require('./system-api.cjs');
const { handleInbox } = require('./companion-inbox.cjs');
const { handleCompanionCueQuiz } = require('./companion-cue-quiz.cjs');
const { handleCompanionWebAi } = require('./companion-web-ai.cjs');
const { handleSqlApi } = require('./sql-api.cjs');
const { handleLanApi } = require('./lan-sync.cjs');
const { handleLanHostApi } = require('./lan-host-gateway.cjs');
const { handleUnifiedStorage, ensureDailyTimeMachineBackup } = require('./unified-backup.cjs');
const { discoverLocalAi } = require('./local-ai-bridge.cjs');
const {
  handleLocalAiChatRoute,
  handleLocalAiProfilesRoute,
  handleLocalAiContextRoute,
  handleLocalAiStartServerRoute,
  detectInstalledLocalRuntimes,
  autoStartLocalAiServer,
} = require('./desktop-ai-local.cjs');
const { handleLocalAiParseFileRoute } = require('./file-parser.cjs');
const { handleDeepSeekToolsRoute } = require('./deepseek-tools.cjs');
const { handleWindowsApi, focusMainWindow, openPresetWindow } = require('./window-api.cjs');
const { handleTimetableApi, handleFocusApi } = require('./focus-api.cjs');
const { openFocusDb } = require('./focus-db.cjs');
const { openLearningDb } = require('./learning-db.cjs');
const { defaultFocusEngine } = require('./focus-engine.cjs');
const { syncBundledPlugins } = require('./plugin-platform.cjs');
const { handleHarnessApi, defaultHarness } = require('./agent-harness.cjs');
const { handleGoalsJobsApi } = require('./agent-goals-jobs.cjs');
const { getActiveReleaseChannel, seedChannelFromStableReadOnly } = require('./release-channel.cjs');
const { handleMcpApi } = defaultHarness.mcpManager;
const { handleSkillsApi } = require('./skills-store.cjs');
const { handleAiChatsApi } = require('./ai-chat-db.cjs');
const { handleAiMemoryApi } = require('./ai-memory-store.cjs');
const { handleAiPersonaApi } = require('./ai-persona-store.cjs');
const { handleSttApi } = require('./stt-api.cjs');
const { handleTtsApi } = require('./tts-api.cjs');
const { handleOnboardingApi } = require('./onboarding-api.cjs');
const { handleKbRequest } = require('./kb-store.cjs');
const { handleNotesApi, listNotes, writeNote } = require('./notes-api.cjs');
const { handleTranslateApi } = require('./translate-api.cjs');
const { handleOfflineStudyApi } = require('./offline-study-api.cjs');
const { handleLyricsApi } = require('./lyrics-api.cjs');
const { handleLocalMusicApi } = require('./local-music-api.cjs');
const { handleSeiueApi, handleSeiueBridgeApi, startSeiueAutoSyncDaemon } = require('./seiue-api.cjs');
const { handleAlertsApi } = require('./alerts-api.cjs');
const { handleGoogleDriveApi } = require('./google-drive-api.cjs');
const { atomicWriteFileSync, ensurePrivateDirSync } = require('./safe-fs.cjs');
const { readFileSync, existsSync, mkdirSync } = require('node:fs');
const { join } = require('node:path');
const { homedir } = require('node:os');
const { execFile } = require('node:child_process');
const sdkSource = readFileSync(join(__dirname, 'module-sdk.js'), 'utf8');

if (!globalThis.__jackyunProcessGuardsInstalled) {
  globalThis.__jackyunProcessGuardsInstalled = true;
  // Auto-seed Dev/Beta with a safe read-only snapshot of Stable on first launch
  try {
    const ch = getActiveReleaseChannel();
    const targetDir = process.env.JACKYUN_DESKTOP_DATA_DIR || '';
    if (ch.id !== 'stable' && targetDir && process.env.JACKYUN_DISABLE_STABLE_SEED !== '1') {
      const seedRes = seedChannelFromStableReadOnly({ channelId: ch.id, targetDataDir: targetDir, force: false });
      if (seedRes.seeded) {
        console.log(`[jackyun-channel] Seeded ${ch.id.toUpperCase()} from Stable read-only snapshot (${seedRes.filesCopied.length} DBs, ${seedRes.notesCopied} notes)`);
      }
    }
  } catch {}
  const FATAL_STARTUP_CODES = new Set(['EADDRINUSE', 'EACCES']);
  const formatGuardError = (err) => {
    if (!err) return 'Unknown error';
    if (err instanceof Error) return err.stack || err.message || String(err);
    return typeof err === 'string' ? err : JSON.stringify(err);
  };
  process.on('unhandledRejection', (reason) => {
    console.error(`[jackyun-desktop] ${new Date().toISOString()} unhandledRejection:`, formatGuardError(reason));
  });
  process.on('uncaughtException', (err) => {
    console.error(`[jackyun-desktop] ${new Date().toISOString()} uncaughtException:`, formatGuardError(err));
    if (err && typeof err === 'object' && FATAL_STARTUP_CODES.has(err.code)) {
      process.exit(1);
    }
  });
}

function loadDesktopReleasesManifest() {
  for (const candidate of [join(__dirname, 'releases.json'), join(__dirname, '..', 'releases.json')]) {
    try {
      if (existsSync(candidate)) {
        const parsed = JSON.parse(readFileSync(candidate, 'utf8'));
        if (parsed && typeof parsed.currentVersion === 'string') return parsed;
      }
    } catch {}
  }
  return {
    schemaVersion: 1,
    product: 'JackYun Desktop',
    currentVersion: process.env.JACKYUN_DESKTOP_VERSION || '0.4.0',
    portalBaseVersion: '3.86.2',
    updatedAt: '',
    releases: [],
  };
}
const desktopReleasesManifest = loadDesktopReleasesManifest();
const resolvedDesktopVersion = desktopReleasesManifest.currentVersion || process.env.JACKYUN_DESKTOP_VERSION || '0.4.0';

const isWebMode = process.env.JACKYUN_WEB_MODE === '1' || process.env.JACKYUN_WEB_MODE === 'true';
const webPasscode = String(process.env.JACKYUN_WEB_PASSCODE || '').trim();
const secret = process.env.JACKYUN_DESKTOP_SECRET;
const port = Number(process.env.PORT);
if (!/^[a-f0-9]{64}$/.test(secret || '') || !Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('Desktop server requires a session secret and valid port');
}
const host = `127.0.0.1:${port}`;
const origin = `http://${host}`;
const isAllowedHost = (reqHost) => (isWebMode ? Boolean(reqHost && !/[\r\n\s]/.test(reqHost)) : reqHost === host);
const isAllowedOrigin = (reqOrigin, reqHost) => {
  if (!reqOrigin) return true;
  if (!isWebMode) return reqOrigin === origin;
  try {
    const parsed = new URL(reqOrigin);
    return parsed.host === reqHost;
  } catch {
    return false;
  }
};
const tokenMatches = (value) => {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) return false;
  return crypto.timingSafeEqual(Buffer.from(value, 'hex'), Buffer.from(secret, 'hex'));
};
function passcodeMatches(input) {
  if (!webPasscode || typeof input !== 'string') return false;
  const a = crypto.createHash('sha256').update(input).digest();
  const b = crypto.createHash('sha256').update(webPasscode).digest();
  return crypto.timingSafeEqual(a, b);
}
function renderWebLoginPage(errorMsg = '') {
  const escapedErr = errorMsg ? `<p style="color:#f87171;font-size:13px;margin:10px 0 0;">${errorMsg}</p>` : '';
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>JackYun Web · 访问验证</title><link rel="manifest" href="/manifest.webmanifest"/><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0a0a0c;color:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,sans-serif}.card{width:min(380px,90vw);padding:28px;border-radius:18px;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.1);box-shadow:0 24px 60px rgba(0,0,0,.5)}h1{margin:0 0 8px;font-size:20px;font-weight:600}p.sub{margin:0 0 20px;font-size:13px;color:#a1a1aa}input{width:100%;box-sizing:border-box;padding:12px 14px;border-radius:10px;border:1px solid rgba(255,255,255,.16);background:rgba(0,0,0,.35);color:#fff;font-size:14px;outline:none}button{margin-top:14px;width:100%;padding:12px;border-radius:10px;border:none;background:#f4f4f5;color:#0a0a0c;font-weight:600;font-size:14px;cursor:pointer}</style></head><body><form class="card" method="POST" action="/__web_login"><h1>JackYun Web</h1><p class="sub">当前实例已开启访问口令保护，请输入口令继续。</p><input type="password" name="passcode" placeholder="输入访问口令" autofocus required/><button type="submit">进入工作台</button>${escapedErr}</form></body></html>`;
}
function getWebManifestJson() {
  for (const candidate of [join(__dirname, '..', 'web', 'manifest.webmanifest'), join(__dirname, 'manifest.webmanifest')]) {
    try {
      if (existsSync(candidate)) return readFileSync(candidate, 'utf8');
    } catch {}
  }
  return JSON.stringify({
    name: 'JackYun Web',
    short_name: 'JackYun',
    start_url: '/dashboard',
    display: 'standalone',
    background_color: '#0a0a0c',
    theme_color: '#0a0a0c',
    description: 'JackYun 本地优先学习与生产力工作台（Web 版）',
  });
}
let cachedFocusBridgeToken = null;
function getFocusBridgeToken() {
  if (cachedFocusBridgeToken) return cachedFocusBridgeToken;
  const dataDir = process.env.JACKYUN_DESKTOP_DATA_DIR || '';
  if (!dataDir) return '';
  const tokenFile = join(dataDir, 'focus-bridge-token.txt');
  try {
    const existing = readFileSync(tokenFile, 'utf8').trim();
    if (/^[a-f0-9]{64}$/.test(existing)) {
      cachedFocusBridgeToken = existing;
      return existing;
    }
  } catch {
    // Generate new per-device pairing token
  }
  const generated = crypto.randomBytes(32).toString('hex');
  try {
    ensurePrivateDirSync(dataDir);
    atomicWriteFileSync(tokenFile, generated, { encoding: 'utf8', mode: 0o600 });
  } catch {
    // Best-effort persistence
  }
  cachedFocusBridgeToken = generated;
  return generated;
}
function focusTokenMatches(value) {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) return false;
  if (tokenMatches(value)) return true;
  const paired = getFocusBridgeToken();
  if (!paired || !/^[a-f0-9]{64}$/.test(paired)) return false;
  return crypto.timingSafeEqual(Buffer.from(value, 'hex'), Buffer.from(paired, 'hex'));
}
const deny = (response) => {
  response.writeHead(403, { 'Cache-Control': 'no-store', 'Content-Type': 'text/plain; charset=utf-8' });
  response.end('Forbidden');
};

const MAX_UI_PREFS_BYTES = 512 * 1024;
let cachedDesktopHostId = null;

function getDesktopHostId(dataDir) {
  if (cachedDesktopHostId) return cachedDesktopHostId;
  const ch = getActiveReleaseChannel();
  if (!dataDir) return `jy-${ch.id}-${process.pid}`;
  const hostIdPath = join(dataDir, 'host-id.txt');
  try {
    const existing = readFileSync(hostIdPath, 'utf8').trim();
    if (/^[a-zA-Z0-9._-]{8,80}$/.test(existing)) {
      cachedDesktopHostId = existing;
      return existing;
    }
  } catch {}
  const generated = `jy-${ch.id}-${crypto.randomUUID().slice(0, 12)}`;
  try {
    ensurePrivateDirSync(dataDir);
    atomicWriteFileSync(hostIdPath, generated, { encoding: 'utf8', mode: 0o600 });
  } catch {}
  cachedDesktopHostId = generated;
  return generated;
}

function writeRendezvousFile(dataDir) {
  if (!dataDir) return;
  try {
    const ch = getActiveReleaseChannel();
    const payload = {
      channel: ch.id,
      bundleId: ch.bundleId,
      hostId: getDesktopHostId(dataDir),
      port,
      lanPort: ch.lanPort,
      pid: process.pid,
      updatedAt: new Date().toISOString(),
    };
    ensurePrivateDirSync(dataDir);
    atomicWriteFileSync(join(dataDir, 'rendezvous.json'), JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 });
  } catch {}
}

function handleHealthWithHostId(request, response) {
  if (request.method !== 'GET') {
    handleHealth(request, response);
    return;
  }
  const ch = getActiveReleaseChannel();
  const dataDir = process.env.JACKYUN_DESKTOP_DATA_DIR || '';
  const hostId = getDesktopHostId(dataDir);
  let statusCode = 200;
  let headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  };
  const proxyRes = {
    writeHead(code, hdrs) {
      statusCode = code;
      if (hdrs) headers = hdrs;
    },
    end(body) {
      try {
        const parsed = JSON.parse(String(body || '{}'));
        if (parsed && parsed.result && typeof parsed.result === 'object') {
          parsed.result.channel = ch.id;
          parsed.result.bundleId = ch.bundleId;
          parsed.result.hostId = hostId;
        }
        response.writeHead(statusCode, headers);
        response.end(JSON.stringify(parsed));
      } catch {
        response.writeHead(statusCode, headers);
        response.end(body);
      }
    },
  };
  handleHealth(request, proxyRes);
}

function readUiPrefsStore(dataDir) {
  const prefsPath = join(dataDir, 'ui-preferences.json');
  if (!existsSync(prefsPath)) return {};
  try {
    const parsed = JSON.parse(readFileSync(prefsPath, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function handleUiPrefs(request, response, url) {
  if (request.headers['x-jackyun-remote-lan'] === '1') {
    deny(response);
    return true;
  }
  const dataDir = process.env.JACKYUN_DESKTOP_DATA_DIR || '';
  if (!dataDir) {
    response.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    response.end(JSON.stringify({ ok: false, error: '桌面数据目录未初始化' }));
    return true;
  }
  const jsonHeaders = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  };
  if (request.method === 'GET') {
    const prefs = readUiPrefsStore(dataDir);
    const key = url.searchParams.get('key');
    if (key !== null) {
      const found = Object.hasOwn(prefs, key);
      response.writeHead(200, jsonHeaders);
      response.end(JSON.stringify({ ok: true, key, found, value: found ? prefs[key] : null }));
      return true;
    }
    response.writeHead(200, jsonHeaders);
    response.end(JSON.stringify({ ok: true, prefs }));
    return true;
  }
  if (request.method !== 'POST') {
    response.writeHead(405, jsonHeaders);
    response.end(JSON.stringify({ ok: false, error: 'Method Not Allowed' }));
    return true;
  }
  const chunks = [];
  let bytes = 0;
  let tooLarge = false;
  request.on('data', (chunk) => {
    bytes += chunk.length;
    if (bytes > MAX_UI_PREFS_BYTES) {
      tooLarge = true;
      return;
    }
    chunks.push(chunk);
  });
  request.on('end', () => {
    if (tooLarge) {
      response.writeHead(413, jsonHeaders);
      response.end(JSON.stringify({ ok: false, error: 'UI 偏好数据超过 512 KB 限制' }));
      return;
    }
    try {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      const prefs = readUiPrefsStore(dataDir);
      const isValidKey = (k) => typeof k === 'string' && k.length > 0 && k.length <= 128 && !/[\x00-\x1f]/.test(k);
      if (body.entries && typeof body.entries === 'object' && !Array.isArray(body.entries)) {
        for (const [k, v] of Object.entries(body.entries)) {
          if (!isValidKey(k)) {
            response.writeHead(400, jsonHeaders);
            response.end(JSON.stringify({ ok: false, error: '无效的偏好键名' }));
            return;
          }
          if (v === undefined) delete prefs[k];
          else prefs[k] = v;
        }
      } else {
        if (!isValidKey(body.key)) {
          response.writeHead(400, jsonHeaders);
          response.end(JSON.stringify({ ok: false, error: '无效的偏好键名' }));
          return;
        }
        if (body.delete === true) delete prefs[body.key];
        else prefs[body.key] = body.value === undefined ? null : body.value;
      }
      const serialized = JSON.stringify(prefs, null, 2);
      if (Buffer.byteLength(serialized, 'utf8') > MAX_UI_PREFS_BYTES) {
        response.writeHead(413, jsonHeaders);
        response.end(JSON.stringify({ ok: false, error: 'UI 偏好存储超过 512 KB 上限' }));
        return;
      }
      ensurePrivateDirSync(dataDir);
      atomicWriteFileSync(join(dataDir, 'ui-preferences.json'), serialized, { encoding: 'utf8', mode: 0o600 });
      response.writeHead(200, jsonHeaders);
      response.end(
        JSON.stringify(
          body.key !== undefined ? { ok: true, key: body.key, value: Object.hasOwn(prefs, body.key) ? prefs[body.key] : null } : { ok: true, prefs },
        ),
      );
    } catch {
      response.writeHead(400, jsonHeaders);
      response.end(JSON.stringify({ ok: false, error: '无效的 JSON 请求' }));
    }
  });
  return true;
}

const originalEmit = http.Server.prototype.emit;
http.Server.prototype.emit = function (event, ...args) {
  // Let JackYun's own LAN Host Gateway server (:45820) run its dedicated auth & reverse-proxy pipeline
  if (this && this.__jackyunLanGateway) {
    return originalEmit.call(this, event, ...args);
  }
  if (event === 'listening') {
    const address = this.address();
    if (address && typeof address === 'object' && address.port === port && (isWebMode || address.address === '127.0.0.1')) {
      if (!isWebMode) {
        defaultFocusEngine.startDaemon();
      }
      const dataDir = process.env.JACKYUN_DESKTOP_DATA_DIR || '';
      if (dataDir) {
        writeRendezvousFile(dataDir);
        startSeiueAutoSyncDaemon(dataDir);
        // Non-blocking auto-connect for enabled MCP servers so local AI starts with tools ready
        void defaultHarness.mcpManager.autoConnectEnabled().catch(() => {});
        // Wait for bundled plugins sync BEFORE signaling JACKYUN_DESKTOP_READY so initial package list is deterministic
        void syncBundledPlugins(join(dataDir, 'packages'), {
          desktopVersion: resolvedDesktopVersion,
        })
          .catch(() => {})
          .finally(() => {
            process.stdout.write('JACKYUN_DESKTOP_READY\n');
          });
      } else {
        process.stdout.write('JACKYUN_DESKTOP_READY\n');
      }
    }
  }
  if (event === 'upgrade') {
    args[1].destroy();
    return true;
  }
  if (event !== 'request') return originalEmit.call(this, event, ...args);
  const [request, response] = args;

  let url;
  try {
    url = new URL(request.url, origin);
  } catch {
    deny(response);
    return true;
  }

  const inboxPrefix = '/__desktop/v1/companion-inbox/';
  if (url.pathname === `${inboxPrefix}hello` || url.pathname === `${inboxPrefix}clips`) {
    const dir = process.env.JACKYUN_DESKTOP_DATA_DIR;
    if (request.headers.host !== host || !dir) { deny(response); return true; }
    void handleInbox(request, response, { dir, origin: String(request.headers.origin || ''), desktop: false, path: url.pathname.slice(inboxPrefix.length) });
    return true;
  }

  // Companion / SEIUE extension bridge endpoints on localhost (validates extension/SEIUE origin + live SEIUE token)
  if (
    url.pathname === '/__desktop/v1/scanner/register' ||
    url.pathname === '/__desktop/v1/scanner/request-phone' ||
    url.pathname === '/__desktop/v1/scanner/status'
  ) {
    if (request.headers.host !== host || request.headers['x-jackyun-remote-lan'] === '1') {
      deny(response);
      return true;
    }
    const reqOrigin = String(request.headers.origin || '');
    const secFetchSite = String(request.headers['sec-fetch-site'] || '').toLowerCase();
    const nativeBridgeHeader = String(request.headers['x-jackyun-native-bridge'] || '').trim();
    const isLoopbackNative =
      !reqOrigin &&
      (secFetchSite === '' || secFetchSite === 'none') &&
      (nativeBridgeHeader === 'jackyun-scanner' || url.pathname === '/__desktop/v1/scanner/status');
    const hasDesktopCookie = (request.headers.cookie || '')
      .split(';')
      .map((c) => c.trim())
      .some((c) => c.startsWith('jackyun_desktop_session=') && tokenMatches(c.slice('jackyun_desktop_session='.length)));
    if (!isLoopbackNative && !hasDesktopCookie) {
      deny(response);
      return true;
    }
    const gateway = require('./lan-host-gateway.cjs').getDefaultGateway({
      upstreamPort: port,
      desktopSecret: secret,
      version: resolvedDesktopVersion,
    });
    if (url.pathname === '/__desktop/v1/scanner/status' && request.method === 'GET') {
      response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify({ ok: true, result: gateway.getScannerBridgePublicState() }));
      return true;
    }
    if (request.method !== 'POST') {
      response.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8' });
      response.end(JSON.stringify({ ok: false, error: 'Method Not Allowed' }));
      return true;
    }
    const chunks = [];
    let bytes = 0;
    request.on('data', (c) => {
      bytes += c.length;
      if (bytes <= 16 * 1024) chunks.push(c);
    });
    request.on('end', () => {
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        const result =
          url.pathname === '/__desktop/v1/scanner/register'
            ? gateway.registerScannerBridge(body)
            : gateway.broadcastScanRequest(body);
        const gwStatus = gateway.getStatus();
        response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        response.end(JSON.stringify({
          ok: true,
          result,
          lanRunning: Boolean(gwStatus?.running),
          clientCount: Number(gwStatus?.clientCount || 0),
        }));
      } catch {
        response.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        response.end(JSON.stringify({ ok: false, error: 'Invalid JSON' }));
      }
    });
    return true;
  }

  if (
    url.pathname === '/__desktop/v1/seiue/bridge-sync' ||
    url.pathname === '/__desktop/v1/seiue/bridge-status' ||
    url.pathname === '/__desktop/v1/seiue/request-renew' ||
    url.pathname === '/__desktop/v1/companion/focus-action' ||
    url.pathname === '/__desktop/v1/companion/overview' ||
    url.pathname === '/__desktop/v1/companion/study-context' ||
    url.pathname === '/__desktop/v1/companion/capture' ||
    url.pathname === '/__desktop/v1/companion/cue-direct-rate' ||
    url.pathname === '/__desktop/v1/companion/open-app' ||
    url.pathname === '/__desktop/v1/companion/lan-web-url' ||
    url.pathname === '/__desktop/v1/companion/clip' ||
    url.pathname === '/__desktop/v1/companion/activity-sync' ||
    url.pathname.startsWith('/__desktop/v1/companion/cue-quiz/') ||
    url.pathname.startsWith('/__desktop/v1/companion/web-ai/')
  ) {
    if (request.headers.host !== host) {
      deny(response);
      return true;
    }
    const reqOrigin = String(request.headers.origin || '');
    const secFetchSite = String(request.headers['sec-fetch-site'] || '').toLowerCase();
    const reqReferer = String(request.headers.referer || '');
    const companionHeader = String(request.headers['x-jackyun-companion'] || '').trim();
    const headerToken = String(
      request.headers['x-jackyun-desktop-token'] || request.headers['x-jackyun-focus-token'] || '',
    ).trim();
    const hasDesktopCookie = (request.headers.cookie || '')
      .split(';')
      .map((c) => c.trim())
      .some((c) => c.startsWith('jackyun_desktop_session=') && tokenMatches(c.slice('jackyun_desktop_session='.length)));
    // Chrome/Edge MV3 extension service workers with host_permissions omit the Origin header on GET fetches
    // (and send no Referer and Sec-Fetch-Site: none or omitted), whereas cross-site web pages always send
    // Sec-Fetch-Site: cross-site and/or an http(s) Origin/Referer.
    const isPrivilegedExtensionWorkerFetch =
      !reqOrigin &&
      (secFetchSite === 'none' || !secFetchSite) &&
      (!reqReferer || reqReferer.startsWith('chrome-extension://') || reqReferer.startsWith('moz-extension://'));
    const isValidExtensionOrigin =
      /^chrome-extension:\/\/[a-p]{32}$/i.test(reqOrigin) ||
      /^moz-extension:\/\/[0-9a-f-]{36}$/i.test(reqOrigin);
    const allowedBridgeOrigin =
      isValidExtensionOrigin ||
      /^https:\/\/[a-z0-9-]+\.seiue\.com$/i.test(reqOrigin) ||
      reqOrigin === `http://${host}` ||
      focusTokenMatches(headerToken) ||
      hasDesktopCookie ||
      isPrivilegedExtensionWorkerFetch ||
      Boolean(
        companionHeader &&
          secFetchSite !== 'cross-site' &&
          (!reqOrigin || reqOrigin === `http://${host}` || isValidExtensionOrigin),
      );
    if (!allowedBridgeOrigin) {
      deny(response);
      return true;
    }
    if (
      url.pathname.startsWith('/__desktop/v1/companion/') &&
      request.method !== 'OPTIONS' &&
      !companionHeader &&
      !hasDesktopCookie &&
      !focusTokenMatches(headerToken)
    ) {
      deny(response);
      return true;
    }
    if (url.pathname.startsWith('/__desktop/v1/companion/cue-quiz/')) {
      return handleCompanionCueQuiz(request, response, url);
    }
    if (url.pathname.startsWith('/__desktop/v1/companion/web-ai/')) {
      return handleCompanionWebAi(request, response, url);
    }
    if (url.pathname === '/__desktop/v1/companion/lan-web-url') {
      const corsHeaders = {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        ...(reqOrigin ? { 'Access-Control-Allow-Origin': reqOrigin, Vary: 'Origin' } : {}),
        'Access-Control-Allow-Private-Network': 'true',
      };
      if (request.method === 'OPTIONS') {
        response.writeHead(204, { ...corsHeaders, 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, X-JackYun-Companion' });
        response.end();
        return true;
      }
      void (async () => {
        try {
          const { getDefaultGateway, DEFAULT_LAN_HOST_PORT } = require('./lan-host-gateway.cjs');
          const gw = getDefaultGateway({ upstreamPort: port, desktopSecret: secret, version: resolvedDesktopVersion });
          let status = gw.getStatus();
          if (!status?.running) {
            status = await gw.start({ port: DEFAULT_LAN_HOST_PORT });
          }
          const primary = Array.isArray(status?.endpoints) && status.endpoints.length > 0 ? status.endpoints[0] : null;
          const baseUrl = primary?.baseUrl || status?.url || `http://127.0.0.1:${DEFAULT_LAN_HOST_PORT}`;
          const joinUrl = primary?.joinUrl || status?.joinUrl || `${baseUrl}/dashboard`;
          response.writeHead(200, corsHeaders);
          response.end(JSON.stringify({
            ok: true,
            lanRunning: Boolean(status?.running),
            baseUrl,
            joinUrl,
            pin: status?.pin || '',
          }));
        } catch (err) {
          response.writeHead(500, corsHeaders);
          response.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : '启动 LAN 失败' }));
        }
      })();
      return true;
    }
    if (url.pathname === '/__desktop/v1/companion/focus-action') {
      const corsHeaders = {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      };
      if (isValidExtensionOrigin) {
        corsHeaders['Access-Control-Allow-Origin'] = reqOrigin;
        corsHeaders['Access-Control-Allow-Methods'] = 'POST, OPTIONS';
        corsHeaders['Access-Control-Allow-Headers'] = 'Content-Type, X-JackYun-Companion';
        corsHeaders['Access-Control-Allow-Private-Network'] = 'true';
        corsHeaders.Vary = 'Origin';
      }
      if (request.method === 'OPTIONS') {
        response.writeHead(204, corsHeaders);
        response.end();
        return true;
      }
      if (request.method !== 'POST') {
        response.writeHead(405, corsHeaders);
        response.end(JSON.stringify({ ok: false, error: 'Method Not Allowed' }));
        return true;
      }
      const chunks = [];
      let total = 0;
      request.on('data', (c) => {
        total += c.length;
        if (total <= 16384) chunks.push(c);
      });
      request.on('end', () => {
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
          const action = String(body.action || '');
          let focusStatus;
          if (action === 'start') {
            const mins = Math.max(1, Math.min(480, Math.round(Number(body.minutes) || 25)));
            const label = String(body.label || `Companion 专注 ${mins} 分钟`).trim().slice(0, 60);
            focusStatus = defaultFocusEngine.startManualFocus({ minutes: mins, label, strict: Boolean(body.strict) });
          } else if (action === 'stop') {
            focusStatus = defaultFocusEngine.stopManualFocus(Boolean(body.force));
          } else if (action === 'log-block') {
            defaultFocusEngine.enforceTarget({
              url: String(body.url || ''),
              title: String(body.title || ''),
            });
            focusStatus = defaultFocusEngine.getStatus();
          } else {
            focusStatus = defaultFocusEngine.getStatus();
          }
          response.writeHead(200, corsHeaders);
          response.end(JSON.stringify({
            ok: true,
            focus: {
              active: Boolean(focusStatus?.active),
              source: focusStatus?.source || 'idle',
              label: focusStatus?.label || '',
              strict: Boolean(focusStatus?.strict),
              remainingSec: focusStatus?.remainingSec ?? null,
              expiresAtMs: focusStatus?.expiresAtMs ?? null,
            },
          }));
        } catch (err) {
          response.writeHead(400, corsHeaders);
          response.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : '专注操作失败' }));
        }
      });
      return true;
    }

    // Rich Companion <-> Desktop interoperability endpoints
    if (url.pathname.startsWith('/__desktop/v1/companion/')) {
      const corsHeaders = {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      };
      if (isValidExtensionOrigin) {
        corsHeaders['Access-Control-Allow-Origin'] = reqOrigin;
        corsHeaders['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
        corsHeaders['Access-Control-Allow-Headers'] = 'Content-Type, X-JackYun-Companion';
        corsHeaders['Access-Control-Allow-Private-Network'] = 'true';
        corsHeaders.Vary = 'Origin';
      }
      if (request.method === 'OPTIONS') {
        response.writeHead(204, corsHeaders);
        response.end();
        return true;
      }
      const dataDir = process.env.JACKYUN_DESKTOP_DATA_DIR || join(homedir(), 'Library', 'Application Support', 'JackYun Desktop');

      if (url.pathname === '/__desktop/v1/companion/overview') {
        if (request.method !== 'GET') {
          response.writeHead(405, corsHeaders);
          response.end(JSON.stringify({ ok: false, error: 'Method Not Allowed' }));
          return true;
        }
        void (async () => {
          try {
            let timetable = null;
            try {
              const fdb = openFocusDb(dataDir);
              const live = fdb.getLiveTimetableStatus();
              timetable = {
                state: live?.state || 'free',
                current: live?.current ? { subject: live.current.subject, room: live.current.room || '', startTime: live.current.startTime, endTime: live.current.endTime } : null,
                next: live?.next ? { subject: live.next.subject, room: live.next.room || '', startTime: live.next.startTime, endTime: live.next.endTime } : null,
                todayCount: Array.isArray(live?.todayEntries) ? live.todayEntries.length : 0,
              };
            } catch {}
            let notesCount = 0;
            try { notesCount = listNotes(dataDir).length; } catch {}
            let localAi = { online: false, servers: [], activeModel: '' };
            try {
              const now = Date.now();
              if (!globalThis.__jyCompanionAiCache || now - globalThis.__jyCompanionAiCache.at > 15000) {
                const discovered = await Promise.race([
                  discoverLocalAi().catch(() => ({ servers: [] })),
                  new Promise((r) => setTimeout(() => r({ servers: [] }), 1800)),
                ]);
                const onlineServers = (discovered?.servers || []).filter((s) => s.online);
                const firstModel = onlineServers.flatMap((s) => s.models || [])[0] || '';
                globalThis.__jyCompanionAiCache = {
                  at: now,
                  value: {
                    online: onlineServers.length > 0,
                    servers: onlineServers.map((s) => ({ name: s.name, port: s.port, modelCount: (s.models || []).length })),
                    activeModel: typeof firstModel === 'string' ? firstModel : (firstModel?.id || firstModel?.name || ''),
                  },
                };
              }
              localAi = globalThis.__jyCompanionAiCache.value;
            } catch {}
            const focusStatus = defaultFocusEngine.getStatus();
            let companionActivity = null;
            try {
              const actPath = join(dataDir, 'companion-activity.json');
              if (existsSync(actPath)) companionActivity = JSON.parse(readFileSync(actPath, 'utf8'));
            } catch {}
            const ch = getActiveReleaseChannel();
            response.writeHead(200, corsHeaders);
            response.end(JSON.stringify({
              ok: true,
              online: true,
              channel: ch.id,
              bundleId: ch.bundleId,
              hostId: getDesktopHostId(dataDir),
              version: resolvedDesktopVersion,
              checkedAt: Date.now(),
              timetable,
              notesCount,
              localAi,
              focus: {
                active: Boolean(focusStatus?.active),
                source: focusStatus?.source || 'idle',
                label: focusStatus?.label || '',
                strict: Boolean(focusStatus?.strict),
                remainingSec: focusStatus?.remainingSec ?? null,
              },
              companionActivity,
            }));
          } catch (err) {
            response.writeHead(500, corsHeaders);
            response.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : '读取桌面概览失败' }));
          }
        })();
        return true;
      }

      if (url.pathname === '/__desktop/v1/companion/study-context') {
        if (request.method !== 'GET') {
          response.writeHead(405, corsHeaders);
          response.end(JSON.stringify({ ok: false, error: 'Method Not Allowed' }));
          return true;
        }
        try {
          const ldb = openLearningDb(dataDir);
          const insights = ldb.getStudyInsights();
          const cueProgress = ldb.getCueProgress();
          const dueSubject = String(url.searchParams.get('subject') || '').trim().slice(0, 120);
          const dueUnit = String(url.searchParams.get('unit') || '').trim().slice(0,120);
          const requestedMode = url.searchParams.get('mode');
          let planIds;
          try {
            const raw = url.searchParams.get('planIds');
            if (raw && raw.length <= 24000) { const parsed=JSON.parse(raw); if(Array.isArray(parsed)) planIds=parsed.filter(x=>typeof x==='string').slice(0,120); }
          } catch {}
          const cueAnalytics = ldb.getCueLearningAnalytics({subject:dueSubject,unit:dueUnit,mode:requestedMode,budget:url.searchParams.get('budget'),planIds});
          let dueCount = dueSubject ? (cueProgress.subjects.find(s => s.subject === dueSubject)?.due || 0) : cueProgress.due;
          const allExams = Array.isArray(ldb.listExamTracks?.()) ? ldb.listExamTracks() : [];
          const nowMs = Date.now();
          const exams = allExams
            .filter((e) => e && !e.archived && !e.completed)
            .map((e) => {
              const targetMs = e.examDate ? new Date(`${e.examDate}T09:00:00`).getTime() : 0;
              const daysLeft = targetMs ? Math.max(0, Math.ceil((targetMs - nowMs) / 86_400_000)) : null;
              const papersLeft = Math.max(0, (Number(e.targetPapers) || 0) - (Number(e.completedPapers) || 0));
              return {
                id: e.id,
                title: e.title || e.subjectName || '考试',
                subjectName: e.subjectName || e.subject || '',
                examDate: e.examDate || '',
                daysLeft,
                papersLeft,
              };
            })
            .sort((a, b) => (a.daysLeft ?? 9999) - (b.daysLeft ?? 9999))
            .slice(0, 6);
          const allTasks = Array.isArray(ldb.listManualTasks?.()) ? ldb.listManualTasks() : [];
          const tasks = allTasks
            .filter((t) => t && t.status !== 'done' && t.status !== 'completed')
            .slice(0, 8)
            .map((t) => ({
              id: t.id,
              title: t.title || '',
              subjectName: t.subjectName || '',
              priority: t.priority || 'normal',
            }));
          const focusStatus = defaultFocusEngine.getStatus();
          let timetable = null;
          try {
            const fdb = openFocusDb(dataDir);
            const live = fdb.getLiveTimetableStatus();
            timetable = {
              state: live?.state || 'free',
              current: live?.current ? { subject: live.current.subject, room: live.current.room || '', startTime: live.current.startTime, endTime: live.current.endTime } : null,
              next: live?.next ? { subject: live.next.subject, room: live.next.room || '', startTime: live.next.startTime, endTime: live.next.endTime } : null,
            };
          } catch {}
          let dueCues = [];
          try {
            const qRes = requestedMode ? null : ldb.queryCues({ dueOnly: true, limit: 24, ...(dueSubject ? { subject: dueSubject } : {}) });
            dueCount = requestedMode ? cueAnalytics.plan.eligibleCount : qRes.total;
            const dueIds = new Set(requestedMode ? cueAnalytics.plan.selectedIds.slice(0,16) : (qRes?.items || []).map(c=>c.id));
            if (dueIds.size > 0) {
              const allCues = [...dueIds].map(id => ldb.getCue(id)).filter(Boolean);
              dueCues = allCues
                .filter((c) => c && dueIds.has(c.id) && !c.reviewSuspended)
                .slice(0, 16)
                .map((c) => ({
                  id: c.id,
                  subjectName: c.subjectName || '未分类',
                  unit: c.unit || '',
                  prompt: c.prompt || '',
                  subtitle: c.subtitle || '',
                  answer: c.answer || '',
                  markingPoints: Array.isArray(c.markingPoints) ? c.markingPoints.slice(0, 6) : [],
                  weakPoints: Array.isArray(c.weakPoints)
                    ? c.weakPoints.slice(-3).map((w) => (typeof w === 'string' ? w : w?.text || '')).filter(Boolean)
                    : [],
                }));
            }
          } catch {}
          response.writeHead(200, corsHeaders);
          response.end(JSON.stringify({
            ok: true,
            checkedAt: nowMs,
            insights,
            cueProgress,
            cueAnalytics,
            dueCount,
            dueSubject,
            dueUnit,
            exams,
            tasks,
            dueCues,
            timetable,
            focus: {
              active: Boolean(focusStatus?.active),
              label: focusStatus?.label || '',
              remainingSec: focusStatus?.remainingSec ?? null,
            },
          }));
        } catch (err) {
          response.writeHead(500, corsHeaders);
          response.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : '读取学习档案失败' }));
        }
        return true;
      }

      if (request.method !== 'POST') {
        response.writeHead(405, corsHeaders);
        response.end(JSON.stringify({ ok: false, error: 'Method Not Allowed' }));
        return true;
      }

      const chunks = [];
      let total = 0;
      let tooLarge = false;
      request.on('data', (c) => {
        total += c.length;
        if (total > 128 * 1024) {
          tooLarge = true;
          return;
        }
        chunks.push(c);
      });
      request.on('error', () => {
        if (!response.headersSent) {
          response.writeHead(400, corsHeaders);
          response.end(JSON.stringify({ ok: false, error: '请求流异常中断' }));
        }
      });
      request.on('end', () => {
        if (tooLarge) {
          response.writeHead(413, corsHeaders);
          response.end(JSON.stringify({ ok: false, error: '请求体超过 128 KB 上限' }));
          return;
        }
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');

          if (url.pathname === '/__desktop/v1/companion/open-app') {
            const mode = String(body.mode || 'main');
            if (mode === 'float') {
              const preset = String(body.preset || 'ai-quick');
              const allowedPresets = new Set(['ai-quick', 'timetable', 'focus-guard', 'pomodoro', 'keep-awake', 'ai-studio']);
              if (!allowedPresets.has(preset)) {
                response.writeHead(400, corsHeaders);
                response.end(JSON.stringify({ ok: false, error: `不支持的桌面悬浮窗：${preset}` }));
                return;
              }
              const params = new URLSearchParams();
              if (typeof body.prompt === 'string' && body.prompt.trim()) params.set('prompt', body.prompt.trim().slice(0, 600));
              if (typeof body.context === 'string' && body.context.trim()) params.set('context', body.context.trim().slice(0, 2200));
              const res = openPresetWindow(preset, { query: params.toString() || undefined });
              execFile('/usr/bin/open', ['-a', 'JackYun Desktop'], () => {});
              response.writeHead(200, corsHeaders);
              response.end(JSON.stringify({ ok: true, mode: 'float', preset, result: res }));
              return;
            }
            const rawPath = String(body.path || '/dashboard').trim();
            const safePath = rawPath.startsWith('/') && !rawPath.startsWith('//') && !rawPath.includes('\n') ? rawPath.slice(0, 200) : '/dashboard';
            focusMainWindow(safePath);
            execFile('/usr/bin/open', ['-a', 'JackYun Desktop'], () => {});
            response.writeHead(200, corsHeaders);
            response.end(JSON.stringify({ ok: true, mode: 'main', path: safePath }));
            return;
          }

          if (url.pathname === '/__desktop/v1/companion/cue-direct-rate') {
            const ratings = Array.isArray(body.ratings)
              ? body.ratings.slice(0, 15)
              : (body && typeof body.cueId === 'string' && body.cueId.trim() ? [body] : []);
            if (!ratings.length) {
              response.writeHead(400, corsHeaders);
              response.end(JSON.stringify({ ok: false, error: '缺少评分记录' }));
              return;
            }
            const { localDateKey } = require('./learning-db.cjs');
            const ldb = openLearningDb(dataDir);
            const nowIso = new Date().toISOString();
            const todayYmd = typeof localDateKey === 'function' ? localDateKey() : nowIso.slice(0, 10);
            const plusDaysYmd = (days) => {
              const d = new Date();
              d.setDate(d.getDate() + days);
              return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
            };
            let saved = 0;
            const acknowledged = [];
            for (const r of ratings) {
              if (!r || typeof r.cueId !== 'string' || !r.cueId.trim()) continue;
              const cid = r.cueId.trim();
              let g = Number(r.grade);
              if (r.unskip === true) {
                try {
                  ldb.updateCue(cid, { reviewSkippedOn: null });
                  saved += 1; acknowledged.push(cid);
                } catch { /* skip missing cue */ }
                continue;
              }
              if (r.skipped === true) {
                const days = Math.max(1, Math.min(90, Number(r.snoozeDays) || 1));
                try {
                  ldb.updateCue(cid, { reviewSkippedOn: todayYmd, ...(days > 1 ? { snoozeUntil: plusDaysYmd(days) } : {}) });
                  saved += 1; acknowledged.push(cid);
                } catch { /* skip missing cue */ }
                continue;
              }
              const existingCue = ldb.getCue(cid);
              if (!existingCue || existingCue.reviewSkippedOn === todayYmd || !Number.isInteger(g) || g < 1 || g > 4) continue;
              const pointRecall=require('./cue-point-recall.cjs').normalizePointRecall(r.pointRecall,existingCue.markingPoints?.length);
              g=require('./cue-point-recall.cjs').pointRecallGrade(g,pointRecall);
              const status = g === 1 ? 'unclear' : g === 2 ? 'partial' : 'stable';
              const note = typeof r.note === 'string' ? r.note.trim().slice(0, 180) : '';
              try {
                const id = typeof r.reviewId === 'string' && /^companion:[a-zA-Z0-9_-]{8,150}$/.test(r.reviewId) ? r.reviewId : undefined;
                const reviewedAt = typeof r.reviewedAt === 'string' && Number.isFinite(Date.parse(r.reviewedAt)) ? new Date(r.reviewedAt).toISOString() : undefined;
                if (r.correction === true) ldb.correctLatestCueReview(cid,g,r.expectedGrade,pointRecall);
                else ldb.recordCueReview({ cueId: cid, grade: g, status, note, pointRecall, weakPointSource:'chatgpt',
                  ...(id ? { id } : {}), ...(reviewedAt ? { reviewedAt } : {}), preserveNewer:true });
                saved += 1; acknowledged.push(cid);
              } catch { /* skip missing cue */ }
            }
            response.writeHead(200, corsHeaders);
            response.end(JSON.stringify({ ok: true, saved, acknowledged }));
            return;
          }

          if (url.pathname === '/__desktop/v1/companion/capture') {
            const kind = String(body.kind || '').trim();
            const ldb = openLearningDb(dataDir);
            if (kind === 'cue') {
              const prompt = String(body.prompt || '').trim().slice(0, 800);
              if (!prompt) {
                response.writeHead(400, corsHeaders);
                response.end(JSON.stringify({ ok: false, error: 'CUE 题目不能为空' }));
                return;
              }
              const subjectName = String(body.subjectName || 'ChatGPT 摘录').trim().slice(0, 80);
              const unit = String(body.unit || '').trim().slice(0, 120);
              const answer = String(body.answer || '').trim().slice(0, 4000);
              const markingPoints = Array.isArray(body.markingPoints)
                ? body.markingPoints.filter((p) => typeof p === 'string' && p.trim()).map((p) => p.trim().slice(0, 220)).slice(0, 8)
                : [];
              const created = ldb.createCue({
                subjectName,
                unit,
                prompt,
                answer,
                markingPoints,
                notes: body.sourceUrl ? `ChatGPT: ${String(body.sourceUrl).slice(0, 180)}` : 'ChatGPT Companion',
              });
              response.writeHead(200, corsHeaders);
              response.end(JSON.stringify({ ok: true, kind: 'cue', cue: { id: created.id, prompt: created.prompt, subjectName: created.subjectName } }));
              return;
            }
            if (kind === 'task') {
              const title = String(body.title || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 180);
              if (!title) {
                response.writeHead(400, corsHeaders);
                response.end(JSON.stringify({ ok: false, error: '待办标题不能为空' }));
                return;
              }
              const subjectName = String(body.subjectName || '').trim().slice(0, 80);
              const notes = String(body.notes || '').trim().slice(0, 1200);
              const created = ldb.createManualTasks([{ title, subjectName, notes, priority: body.priority === 'high' ? 'high' : 'normal' }]);
              response.writeHead(200, corsHeaders);
              response.end(JSON.stringify({ ok: true, kind: 'task', count: Array.isArray(created) ? created.length : 1, title }));
              return;
            }
            if (kind === 'note') {
              const title = String(body.title || 'ChatGPT 学习笔记').replace(/[\r\n]+/g, ' ').trim().slice(0, 120) || 'ChatGPT 学习笔记';
              const content = String(body.content || '').trim().slice(0, 16000);
              if (!content) {
                response.writeHead(400, corsHeaders);
                response.end(JSON.stringify({ ok: false, error: '笔记内容不能为空' }));
                return;
              }
              const subjectTag = String(body.subjectName || '').trim().replace(/[^\w\u4e00-\u9fa5-]/g, '-');
              const todayStr = new Date().toLocaleDateString('en-CA');
              const safeSlug = title.replace(/[<>:"/\\|?*\x00-\x1f]/g, '-').replace(/\s+/g, ' ').trim().slice(0, 48) || 'chatgpt-note';
              const filename = `ChatGPT-${todayStr}-${safeSlug}.md`;
              const md = [
                `# ${title}`,
                '',
                `> 记录时间：${new Date().toLocaleString('zh-CN', { hour12: false })}`,
                `> 标签：#ChatGPT #Companion${subjectTag ? ` #${subjectTag}` : ''}`,
                body.sourceUrl ? `> 对话链接：${String(body.sourceUrl).slice(0, 300)}` : '',
                '',
                content,
                '',
              ].filter((l) => l !== '').join('\n');
              const note = writeNote(dataDir, filename, md);
              response.writeHead(200, corsHeaders);
              response.end(JSON.stringify({ ok: true, kind: 'note', note: { filename: note.filename, title } }));
              return;
            }
            response.writeHead(400, corsHeaders);
            response.end(JSON.stringify({ ok: false, error: '不支持的收录类型' }));
            return;
          }

          if (url.pathname === '/__desktop/v1/companion/clip') {
            const pageUrl = String(body.url || '').trim();
            if (!/^https?:\/\//i.test(pageUrl)) {
              response.writeHead(400, corsHeaders);
              response.end(JSON.stringify({ ok: false, error: '仅支持剪藏 http/https 网页' }));
              return;
            }
            const title = String(body.title || pageUrl).replace(/[\r\n]+/g, ' ').trim().slice(0, 120) || '网页剪藏';
            const selection = String(body.selection || '').trim().slice(0, 8000);
            const hostName = (() => { try { return new URL(pageUrl).hostname.replace(/^www\./, ''); } catch { return 'web'; } })();
            const todayStr = new Date().toLocaleDateString('en-CA');
            const safeSlug = title.replace(/[<>:"/\\|?*\x00-\x1f]/g, '-').replace(/\s+/g, ' ').trim().slice(0, 48) || 'web-clip';
            const filename = `剪藏-${todayStr}-${safeSlug}.md`;
            const mdLines = [
              `# ${title}`,
              '',
              `> 来源：[${hostName}](${pageUrl})`,
              `> 剪藏时间：${new Date().toLocaleString('zh-CN', { hour12: false })}`,
              `> 标签：#网页剪藏 #Companion #${hostName.replace(/[^\w\u4e00-\u9fa5-]/g, '-')}`,
              '',
              ...(selection ? ['## 摘录内容', '', selection, ''] : ['## 学习笔记', '', '- （由 JackYun Companion 剪藏，可在桌面端继续补充笔记或按 ⌘J 唤起 AI 总结）', '']),
            ];
            const note = writeNote(dataDir, filename, mdLines.join('\n'));
            response.writeHead(200, corsHeaders);
            response.end(JSON.stringify({ ok: true, note: { filename: note.filename, title, updatedAt: note.updatedAt } }));
            return;
          }

          if (url.pathname === '/__desktop/v1/companion/activity-sync') {
            const payload = {
              date: String(body.date || new Date().toLocaleDateString('en-CA')).slice(0, 16),
              todaySeconds: Math.max(0, Math.min(86400, Math.round(Number(body.todaySeconds) || 0))),
              topSites: Array.isArray(body.topSites)
                ? body.topSites.slice(0, 12).map((s) => ({
                    hostname: String(s?.hostname || '').slice(0, 120),
                    category: String(s?.category || '').slice(0, 40),
                    activeSeconds: Math.max(0, Math.round(Number(s?.activeSeconds) || 0)),
                  }))
                : [],
              syncedAt: Date.now(),
            };
            try {
              ensurePrivateDirSync(dataDir);
              atomicWriteFileSync(join(dataDir, 'companion-activity.json'), JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 });
            } catch {}
            response.writeHead(200, corsHeaders);
            response.end(JSON.stringify({ ok: true, saved: payload }));
            return;
          }

          response.writeHead(404, corsHeaders);
          response.end(JSON.stringify({ ok: false, error: 'Unknown companion endpoint' }));
        } catch (err) {
          response.writeHead(400, corsHeaders);
          response.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : '桌面端互通请求失败' }));
        }
      });
      return true;
    }

    return handleSeiueBridgeApi(request, response, url);
  }

  // Authenticated Focus bridge endpoint (requires native desktop token OR paired browser bridge token)
  if (url.pathname === '/__desktop/v1/focus/public-check') {
    if (request.headers.host !== host) {
      deny(response);
      return true;
    }
    const headerToken = String(
      request.headers['x-jackyun-desktop-token'] || request.headers['x-jackyun-focus-token'] || '',
    ).trim();
    if (!focusTokenMatches(headerToken)) {
      deny(response);
      return true;
    }
    if (request.method !== 'POST') {
      response.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8' });
      response.end(JSON.stringify({ error: 'Method Not Allowed' }));
      return true;
    }
    const chunks = [];
    let total = 0;
    request.on('data', (c) => {
      total += c.length;
      if (total <= 16384) chunks.push(c);
    });
    request.on('end', () => {
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        const mode = body.mode === 'enforce' ? 'enforce' : 'query';
        const res = mode === 'enforce'
          ? defaultFocusEngine.enforceTarget({
              appName: body.appName,
              url: body.url,
              title: body.title,
            })
          : defaultFocusEngine.evaluateTarget({
              appName: body.appName,
              url: body.url,
              title: body.title,
            });
        if (res.redirectPath) {
          res.redirectUrl = `${origin}${res.redirectPath}`;
        }
        response.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        response.end(JSON.stringify({ result: res }));
      } catch {
        response.writeHead(400, {
          'Content-Type': 'application/json; charset=utf-8',
        });
        response.end(JSON.stringify({ error: 'Invalid payload' }));
      }
    });
    return true;
  }

  // The sandboxed plugin iframe has an opaque origin and cannot send our
  // SameSite session cookie. The SDK is static, contains no secrets, and only
  // communicates through the host's permission-checked message bridge.
  if (url.pathname === '/__desktop/v1/sdk.js' && isAllowedHost(request.headers.host) && request.method === 'GET') {
    response.writeHead(200, {
      'Content-Type': 'application/javascript; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    response.end(sdkSource);
    return true;
  }

  if (url.pathname === '/manifest.webmanifest' && isAllowedHost(request.headers.host) && request.method === 'GET') {
    response.writeHead(200, {
      'Content-Type': 'application/manifest+json; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    response.end(getWebManifestJson());
    return true;
  }

  // Static Next.js build chunks & shared scripts on exact local host contain zero user data.
  // Serving them without brittle SameSite cookie checks eliminates WKWebView ChunkLoadError / GlobalError crashes.
  if (
    isAllowedHost(request.headers.host) &&
    request.method === 'GET' &&
    (url.pathname.startsWith('/_next/static/') || url.pathname.startsWith('/shared/'))
  ) {
    return originalEmit.call(this, event, ...args);
  }

  // Allow /float/blocked to render cleanly when redirected from external browsers
  if (url.pathname === '/float/blocked' && isAllowedHost(request.headers.host)) {
    return originalEmit.call(this, event, ...args);
  }

  if (
    !isAllowedHost(request.headers.host) ||
    !isAllowedOrigin(request.headers.origin, request.headers.host) ||
    (!isWebMode && request.headers['sec-fetch-site'] === 'cross-site')
  ) {
    deny(response);
    return true;
  }

  // Unauthenticated loopback health check for atomic self-updater & local readiness probes.
  // Host/Origin/Sec-Fetch-Site are already strictly validated above; returns only non-sensitive channel/version/uptime metadata.
  if (
    request.method === 'GET' &&
    request.headers['x-jackyun-remote-lan'] !== '1' &&
    (url.pathname === '/api/health' || url.pathname === '/__desktop/v1/health')
  ) {
    handleHealthWithHostId(request, response);
    return true;
  }

  if (isWebMode && url.pathname === '/__web_login') {
    if (!webPasscode) {
      response.writeHead(303, {
        'Set-Cookie': `jackyun_desktop_session=${secret}; HttpOnly; SameSite=Lax; Path=/`,
        Location: '/dashboard',
      });
      response.end();
      return true;
    }
    if (request.method === 'GET') {
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(renderWebLoginPage());
      return true;
    }
    if (request.method === 'POST') {
      const chunks = [];
      let total = 0;
      request.on('data', (c) => {
        total += c.length;
        if (total <= 4096) chunks.push(c);
      });
      request.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        let submitted = '';
        try {
          const ct = String(request.headers['content-type'] || '');
          if (ct.includes('application/json')) {
            submitted = String(JSON.parse(raw || '{}').passcode || '');
          } else {
            submitted = String(new URLSearchParams(raw).get('passcode') || '');
          }
        } catch {}
        if (passcodeMatches(submitted)) {
          response.writeHead(303, {
            'Set-Cookie': `jackyun_desktop_session=${secret}; HttpOnly; SameSite=Lax; Path=/`,
            'Cache-Control': 'no-store',
            Location: '/dashboard',
          });
          response.end();
        } else {
          response.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
          response.end(renderWebLoginPage('口令错误，请重试'));
        }
      });
      return true;
    }
  }

  if (url.pathname === '/__desktop_bootstrap') {
    if (request.method !== 'GET' || !tokenMatches(url.searchParams.get('token'))) {
      deny(response);
      return true;
    }
    const rawNext = url.searchParams.get('next') || '';
    const safeNext =
      rawNext.startsWith('/') && !rawNext.startsWith('//') && !rawNext.includes('\n') && !rawNext.includes('\r')
        ? rawNext
        : '/dashboard?jy_boot=1';
    response.writeHead(303, {
      'Set-Cookie': `jackyun_desktop_session=${secret}; HttpOnly; SameSite=Lax; Path=/`,
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      Location: safeNext,
    });
    response.end();
    return true;
  }
  const cookies = (request.headers.cookie || '').split(';').map((cookie) => cookie.trim());
  const sessions = cookies.filter((cookie) => cookie.startsWith('jackyun_desktop_session='));
  const hasValidSession = sessions.length === 1 && tokenMatches(sessions[0].slice('jackyun_desktop_session='.length));
  if (!hasValidSession) {
    if (isWebMode) {
      if (webPasscode) {
        const acceptsHtml = String(request.headers.accept || '').includes('text/html');
        if (request.method === 'GET' && acceptsHtml && !url.pathname.startsWith('/__desktop/')) {
          response.writeHead(303, { Location: '/__web_login', 'Cache-Control': 'no-store' });
          response.end();
        } else {
          response.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          response.end(JSON.stringify({ error: 'Authentication required', loginUrl: '/__web_login' }));
        }
        return true;
      }
      response.setHeader('Set-Cookie', `jackyun_desktop_session=${secret}; HttpOnly; SameSite=Lax; Path=/`);
    } else {
      deny(response);
      return true;
    }
  }

  if (url.pathname.startsWith(inboxPrefix)) {
    const dir = process.env.JACKYUN_DESKTOP_DATA_DIR;
    if (!dir) { deny(response); return true; }
    void handleInbox(request, response, { dir, origin: String(request.headers.origin || ''), desktop: true, path: url.pathname.slice(inboxPrefix.length) });
    return true;
  }

  // Versioned desktop capability bus (/ __desktop/v1/*) + legacy aliases
  if (url.pathname === '/__desktop/v1/health') {
    handleHealthWithHostId(request, response);
    return true;
  }
  if (url.pathname === '/__desktop/v1/ui-prefs') {
    return handleUiPrefs(request, response, url);
  }
  if (url.pathname === '/__desktop/v1/platform') {
    const isRemoteLan = request.headers['x-jackyun-remote-lan'] === '1';
    response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    response.end(JSON.stringify({
      result: {
        platform: isRemoteLan ? 'lan-client' : (isWebMode ? 'web' : (process.platform === 'darwin' ? 'macos' : process.platform)),
        runtime: isRemoteLan ? 'lan' : (isWebMode ? 'web' : 'desktop'),
        version: resolvedDesktopVersion,
        webMode: isWebMode,
        remoteLan: isRemoteLan,
        passcodeProtected: Boolean(isWebMode && webPasscode),
        capabilities: {
          sqlite: true,
          localAi: true,
          plugins: true,
          githubPluginStore: !isRemoteLan,
          notes: true,
          googleDrive: true,
          lanSync: true,
          lanHost: !isWebMode && !isRemoteLan,
          nativeWindows: !isWebMode && !isRemoteLan,
          focusDaemon: !isWebMode && !isRemoteLan,
        },
      },
    }));
    return true;
  }
  if (url.pathname === '/__desktop/v1/releases') {
    response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    response.end(JSON.stringify({ result: loadDesktopReleasesManifest() }));
    return true;
  }
  if (url.pathname === '/__desktop/v1/diagnostics' || url.pathname === '/__desktop/v1/system/diagnostics') {
    handleDiagnostics(request, response);
    return true;
  }
  if (url.pathname === '/__desktop/v1/windows') {
    handleWindowsApi(request, response);
    return true;
  }
  if (url.pathname === '/__desktop/v1/timetable') {
    handleTimetableApi(request, response, url);
    return true;
  }
  if (url.pathname === '/__desktop/v1/focus') {
    handleFocusApi(request, response);
    return true;
  }
  if (url.pathname === '/__desktop/v1/sql') {
    handleSqlApi(request, response);
    return true;
  }
  if (url.pathname === '/__desktop/v1/epq/screening' || url.pathname === '/api/epq/screening/v1') {
    const dataDir = process.env.JACKYUN_DESKTOP_DATA_DIR || join(homedir(), 'Library', 'Application Support', 'JackYun Desktop');
    const { handleEpqScreeningApi } = require('./epq-store.cjs');
    handleEpqScreeningApi(request, response, dataDir);
    return true;
  }
  if (url.pathname === '/__desktop/v1/lan') {
    handleLanApi(request, response);
    return true;
  }
  if (url.pathname === '/__desktop/v1/lan-host') {
    return handleLanHostApi(request, response, {
      upstreamPort: port,
      desktopSecret: secret,
      version: resolvedDesktopVersion,
    });
  }
  if (url.pathname === '/__desktop/v1/desk-companion/live-status' && request.method === 'GET') {
    try {
      const { buildLiveDeskSnapshot } = require('./lan-desk-companion.cjs');
      const snap = buildLiveDeskSnapshot({
        hostName: require('node:os').hostname().replace(/\.local$/i, ''),
        version: resolvedDesktopVersion,
      });
      response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify(snap));
    } catch (err) {
      response.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      response.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : 'live status failed' }));
    }
    return true;
  }
  if (url.pathname === '/__desktop/v1/desk-companion/remote-control' && request.method === 'POST') {
    const chunks = [];
    let bytes = 0;
    request.on('data', (c) => {
      bytes += c.length;
      if (bytes <= 32 * 1024) chunks.push(c);
    });
    request.on('end', async () => {
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        const { executeRemoteControl } = require('./lan-desk-companion.cjs');
        const result = await executeRemoteControl(body.action, body.payload || body);
        response.writeHead(result.ok ? 200 : (result.statusCode || 400), {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        response.end(JSON.stringify(result));
      } catch (err) {
        response.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        response.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : 'remote control failed' }));
      }
    });
    return true;
  }
  if (url.pathname.startsWith('/__desktop/v1/drop/')) {
    const gateway = require('./lan-host-gateway.cjs').getDefaultGateway({
      upstreamPort: port,
      desktopSecret: secret,
      version: resolvedDesktopVersion,
    });
    if (gateway.handleDesktopDropApi(request, response, url)) {
      return true;
    }
  }
  if (url.pathname === '/__desktop/v1/offline-pack' || url.pathname === '/__desktop/v1/offline-pack/push') {
    const dataDir = process.env.JACKYUN_DESKTOP_DATA_DIR || join(homedir(), 'Library', 'Application Support', 'JackYun Desktop');
    const { buildOfflinePack, applyOfflinePackPush, readStudyHandoff } = require('./offline-pack.cjs');
    if (url.pathname === '/__desktop/v1/offline-pack' && request.method === 'GET') {
      try {
        const pack = url.searchParams.get('section') === 'handoff'
          ? { ok: true, handoff: readStudyHandoff(dataDir) } : buildOfflinePack(dataDir);
        response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        response.end(JSON.stringify(pack));
      } catch (err) {
        response.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        response.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : '打包离线数据失败' }));
      }
      return true;
    }
    if (url.pathname === '/__desktop/v1/offline-pack/push' && request.method === 'POST') {
      const chunks = [];
      let bytes = 0;
      request.on('data', (c) => {
        bytes += c.length;
        if (bytes <= 2 * 1024 * 1024) chunks.push(c);
      });
      request.on('end', () => {
        try {
          if (bytes > 2 * 1024 * 1024) {
            response.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8' });
            response.end(JSON.stringify({ ok: false, error: '离线回传包过大' }));
            return;
          }
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
          const result = applyOfflinePackPush(dataDir, body);
          response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          response.end(JSON.stringify(result));
        } catch (err) {
          response.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          response.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : '离线回传同步失败' }));
        }
      });
      return true;
    }
  }
  if (url.pathname === '/__desktop/v1/mesh' || url.pathname.startsWith('/__desktop/v1/mesh/')) {
    const { getDefaultPlatformMesh, handlePlatformMeshApi } = require('./platform-mesh.cjs');
    const mesh = getDefaultPlatformMesh({ version: resolvedDesktopVersion });
    const isRemoteLan = request.headers['x-jackyun-remote-lan'] === '1';
    return handlePlatformMeshApi(request, response, url, { mesh, isRemoteLan });
  }
  if (
    url.pathname === '/__desktop/v1/scanner/register' ||
    url.pathname === '/__desktop/v1/scanner/request-phone' ||
    url.pathname === '/__desktop/v1/scanner/status'
  ) {
    const gateway = require('./lan-host-gateway.cjs').getDefaultGateway({
      upstreamPort: port,
      desktopSecret: secret,
      version: resolvedDesktopVersion,
    });
    if (url.pathname === '/__desktop/v1/scanner/status' && request.method === 'GET') {
      response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify({ ok: true, result: gateway.getScannerBridgePublicState() }));
      return true;
    }
    if (request.headers['x-jackyun-remote-lan'] === '1') {
      response.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
      response.end(JSON.stringify({ ok: false, error: '仅限 Mac 本机注册 Scanner' }));
      return true;
    }
    if (request.method !== 'POST') {
      response.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8' });
      response.end(JSON.stringify({ ok: false, error: 'Method Not Allowed' }));
      return true;
    }
    const chunks = [];
    let bytes = 0;
    request.on('data', (c) => {
      bytes += c.length;
      if (bytes <= 16 * 1024) chunks.push(c);
    });
    request.on('end', () => {
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        const result =
          url.pathname === '/__desktop/v1/scanner/register'
            ? gateway.registerScannerBridge(body)
            : gateway.broadcastScanRequest(body);
        response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        response.end(JSON.stringify({ ok: true, result }));
      } catch {
        response.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        response.end(JSON.stringify({ ok: false, error: 'Invalid JSON' }));
      }
    });
    return true;
  }
  if (url.pathname === '/__desktop/v1/lyrics') {
    handleLyricsApi(request, response);
    return true;
  }
  if (url.pathname === '/__desktop/v1/local-music') {
    handleLocalMusicApi(request, response, url);
    return true;
  }
  if (url.pathname === '/__desktop/v1/seiue' || url.pathname.startsWith('/api/integrations/seiue/')) {
    return handleSeiueApi(request, response, url);
  }
  if (url.pathname === '/__desktop/v1/companion/prepare-install') {
    void (async () => {
      try {
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        let body = {};
        try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch {}
        const action = String(body.action || 'extract-and-open');

        if (action === 'open-chrome-extensions') {
          execFile('/usr/bin/open', ['-a', 'Google Chrome', 'chrome://extensions'], () => {});
          response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          response.end(JSON.stringify({ ok: true }));
          return;
        }

        const candidateDirs = [
          join(__dirname, 'public', 'downloads'),
          join(process.cwd(), 'public', 'downloads'),
        ];
        let downloadsDir = candidateDirs.find((d) => existsSync(d)) || candidateDirs[0];
        let version = '2.5.2';
        let zipRel = '/downloads/jackyun-companion-v2.5.2.zip';
        const manifestPath = join(downloadsDir, 'companion-release.json');
        if (existsSync(manifestPath)) {
          try {
            const meta = JSON.parse(readFileSync(manifestPath, 'utf8'));
            if (meta?.previewVersion) version = String(meta.previewVersion);
            if (meta?.previewZip) zipRel = String(meta.previewZip);
          } catch {}
        }
        const zipFileName = zipRel.split('/').pop() || `jackyun-companion-v${version}.zip`;
        const zipPath = join(downloadsDir, zipFileName);
        if (!existsSync(zipPath)) {
          response.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
          response.end(JSON.stringify({ error: `未找到内置扩展包：${zipFileName}` }));
          return;
        }

        const targetDir = join(homedir(), 'Downloads', `JackYun-Companion-v${version}`);
        mkdirSync(targetDir, { recursive: true });
        await new Promise((resolve, reject) => {
          execFile('/usr/bin/unzip', ['-o', '-q', zipPath, '-d', targetDir], (err, _stdout, stderr) => {
            if (err) reject(new Error(stderr || err.message));
            else resolve();
          });
        });
        execFile('/usr/bin/open', [targetDir], () => {});
        response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        response.end(JSON.stringify({ ok: true, version, extractedDir: targetDir, zipUrl: zipRel }));
      } catch (err) {
        response.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        response.end(JSON.stringify({ error: err instanceof Error ? err.message : '准备 Companion 插件失败' }));
      }
    })();
    return true;
  }
  if (url.pathname === '/__desktop/v1/alerts') {
    return handleAlertsApi(request, response, url);
  }
  if (url.pathname === '/__desktop/v1/local-ai/discover') {
    void (async () => {
      try {
        const customPort = url.searchParams.get('port');
        const autoStartParam = url.searchParams.get('autoStart') === '1' || url.searchParams.get('autoStart') === 'true';
        const probeParam = url.searchParams.get('probe') === '1' || url.searchParams.get('probe') === 'true';
        let result = await discoverLocalAi(customPort);
        const hasOnline = Array.isArray(result.servers) && result.servers.some((s) => s.online);
        let installedRuntimes = null;
        let autoStart = null;

        if (!hasOnline && autoStartParam && !customPort) {
          const boot = await autoStartLocalAiServer({ target: 'auto', force: false }).catch(() => null);
          if (boot) {
            if (Array.isArray(boot.servers) && boot.servers.length > 0) {
              result = { ...result, servers: boot.servers };
            }
            installedRuntimes = boot.installedRuntimes || null;
            autoStart = {
              started: Boolean(boot.started),
              attempted: Boolean(boot.attempted),
              target: boot.target || 'auto',
              port: boot.port || null,
              message: boot.message || '',
              steps: Array.isArray(boot.steps) ? boot.steps : [],
            };
          }
        } else if (!hasOnline || probeParam) {
          installedRuntimes = await detectInstalledLocalRuntimes().catch(() => null);
        }

        response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        response.end(JSON.stringify({ result: { ...result, ...(installedRuntimes ? { installedRuntimes } : {}), ...(autoStart ? { autoStart } : {}) } }));
      } catch (err) {
        response.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        response.end(JSON.stringify({ error: err instanceof Error ? err.message : '探测失败' }));
      }
    })();
    return true;
  }
  if (url.pathname === '/__desktop/v1/local-ai/chat' || url.pathname === '/api/llm-proxy') {
    handleLocalAiChatRoute(request, response);
    return true;
  }
  if (url.pathname === '/__desktop/v1/local-ai/profiles') {
    handleLocalAiProfilesRoute(request, response);
    return true;
  }
  if (url.pathname === '/__desktop/v1/local-ai/context') {
    handleLocalAiContextRoute(request, response);
    return true;
  }
  if (url.pathname === '/__desktop/v1/local-ai/start-server') {
    handleLocalAiStartServerRoute(request, response);
    return true;
  }
  if (url.pathname === '/__desktop/v1/local-ai/parse-file') {
    handleLocalAiParseFileRoute(request, response);
    return true;
  }
  if (url.pathname === '/__desktop/v1/deepseek/tools') {
    handleDeepSeekToolsRoute(request, response, process.env.JACKYUN_DATA_DIR || '');
    return true;
  }
  if (url.pathname.startsWith('/__desktop/v1/stt/')) {
    return handleSttApi(request, response, url);
  }
  if (url.pathname.startsWith('/__desktop/v1/tts/')) {
    return handleTtsApi(request, response, url);
  }
  if (url.pathname.startsWith('/__desktop/v1/onboarding/')) {
    return handleOnboardingApi(request, response, url);
  }
  if (url.pathname === '/__desktop/v1/harness') {
    handleHarnessApi(request, response);
    return true;
  }
  if (url.pathname === '/__desktop/v1/agent/goals-jobs') {
    handleGoalsJobsApi(request, response, getDataDir());
    return true;
  }
  if (url.pathname === '/__desktop/v1/channel/sync-from-stable' && request.method === 'POST') {
    const ch = getActiveReleaseChannel();
    const res = seedChannelFromStableReadOnly({ channelId: ch.id, targetDataDir: getDataDir(), force: true });
    response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    response.end(JSON.stringify({ ok: true, result: res }));
    return true;
  }
  if (url.pathname === '/__desktop/v1/mcp') {
    handleMcpApi(request, response);
    return true;
  }
  if (url.pathname === '/__desktop/v1/skills') {
    handleSkillsApi(request, response);
    return true;
  }
  if (url.pathname === '/__desktop/v1/ai-chats') {
    handleAiChatsApi(request, response, url);
    return true;
  }
  if (url.pathname === '/__desktop/v1/ai-memory') {
    handleAiMemoryApi(request, response, url);
    return true;
  }
  if (url.pathname === '/__desktop/v1/ai-personas') {
    void handleAiPersonaApi(request, response, url);
    return true;
  }
  if (url.pathname === '/__desktop/v1/kb') {
    void handleKbRequest(request, response, process.env.JACKYUN_DESKTOP_DATA_DIR || join(require('node:os').homedir(), 'Library', 'Application Support', 'JackYun Desktop'));
    return true;
  }
  if (url.pathname === '/__desktop/v1/notes') {
    void handleNotesApi(request, response, process.env.JACKYUN_DESKTOP_DATA_DIR || join(require('node:os').homedir(), 'Library', 'Application Support', 'JackYun Desktop'));
    return true;
  }
  if (url.pathname.startsWith('/__desktop/v1/translate/')) {
    return handleTranslateApi(request, response, url);
  }
  if (url.pathname === '/__desktop/v1/storage') {
    handleUnifiedStorage(request, response);
    return true;
  }
  if (url.pathname === '/__desktop/v1/google-drive') {
    handleGoogleDriveApi(request, response);
    return true;
  }
  if (url.pathname === '/__desktop/v1/packages' || url.pathname === '/__desktop/packages') {
    handlePackages(request, response);
    return true;
  }
  if (url.pathname === '/__desktop/cue-images' || url.pathname === '/__desktop/v1/cue-images') {
    handleCueImages(request, response);
    return true;
  }
  if (url.pathname.startsWith('/__desktop/v1/modules/')) {
    handleModuleRequest(request, response, url);
    return true;
  }
  if (handleOfflineStudyApi(request, response, url, process.env.JACKYUN_DESKTOP_DATA_DIR || join(require('node:os').homedir(), 'Library', 'Application Support', 'JackYun Desktop'))) {
    return true;
  }

  // Prevent WKWebView from caching stale HTML/RSC payloads across app rebuilds,
  // which otherwise reference deleted /_next/static/chunks/* hashes (ChunkLoadError).
  if (!url.pathname.startsWith('/_next/static/')) {
    const origWriteHead = response.writeHead.bind(response);
    response.writeHead = function patchedWriteHead(statusCode, statusMessage, headers) {
      response.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      response.setHeader('Pragma', 'no-cache');
      if (headers && typeof headers === 'object') {
        delete headers['cache-control'];
        delete headers['Cache-Control'];
      } else if (statusMessage && typeof statusMessage === 'object') {
        delete statusMessage['cache-control'];
        delete statusMessage['Cache-Control'];
      }
      return origWriteHead(statusCode, statusMessage, headers);
    };
  }

  return originalEmit.call(this, event, ...args);
};

// Daily silent Time Machine snapshot (deferred 8s after boot so startup latency is untouched)
if (process.env.JACKYUN_DESKTOP_DATA_DIR && process.env.NODE_ENV !== 'test') {
  const tmTimer = setTimeout(() => {
    try {
      ensureDailyTimeMachineBackup(process.env.JACKYUN_DESKTOP_DATA_DIR);
    } catch {
      // Never crash desktop server on background snapshot error
    }
  }, 8000);
  if (typeof tmTimer.unref === 'function') tmTimer.unref();
}
