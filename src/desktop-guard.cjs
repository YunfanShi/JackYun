'use strict';

// Loaded before Next's standalone server. The server remains on a stable origin
// for WebView storage, while a per-launch secret gates requests to that origin.
const http = require('node:http');
const crypto = require('node:crypto');
const { handleCueImages } = require('./cue-image-api.cjs');
const { handlePackages } = require('./package-api.cjs');
const { handleModuleRequest } = require('./module-runtime.cjs');
const { handleDiagnostics, handleHealth } = require('./system-api.cjs');
const { handleSqlApi } = require('./sql-api.cjs');
const { handleLanApi } = require('./lan-sync.cjs');
const { handleUnifiedStorage } = require('./unified-backup.cjs');
const { discoverLocalAi } = require('./local-ai-bridge.cjs');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const sdkSource = readFileSync(join(__dirname, 'module-sdk.js'), 'utf8');

const secret = process.env.JACKYUN_DESKTOP_SECRET;
const port = Number(process.env.PORT);
if (!/^[a-f0-9]{64}$/.test(secret || '') || !Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('Desktop server requires a session secret and valid port');
}
const host = `127.0.0.1:${port}`;
const origin = `http://${host}`;
const tokenMatches = (value) => {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) return false;
  return crypto.timingSafeEqual(Buffer.from(value, 'hex'), Buffer.from(secret, 'hex'));
};
const deny = (response) => {
  response.writeHead(403, { 'Cache-Control': 'no-store', 'Content-Type': 'text/plain; charset=utf-8' });
  response.end('Forbidden');
};

const originalEmit = http.Server.prototype.emit;
http.Server.prototype.emit = function (event, ...args) {
  if (event === 'listening') {
    const address = this.address();
    if (address && typeof address === 'object' && address.address === '127.0.0.1' && address.port === port) {
      process.stdout.write('JACKYUN_DESKTOP_READY\n');
    }
  }
  if (event === 'upgrade') {
    args[1].destroy();
    return true;
  }
  if (event !== 'request') return originalEmit.call(this, event, ...args);
  const [request, response] = args;
  if (
    request.headers.host !== host ||
    (request.headers.origin && request.headers.origin !== origin) ||
    ['cross-site', 'same-site'].includes(request.headers['sec-fetch-site'])
  ) {
    deny(response);
    return true;
  }
  let url;
  try {
    url = new URL(request.url, origin);
  } catch {
    deny(response);
    return true;
  }
  if (url.pathname === '/__desktop_bootstrap') {
    if (request.method !== 'GET' || !tokenMatches(url.searchParams.get('token'))) {
      deny(response);
      return true;
    }
    response.writeHead(303, {
      'Set-Cookie': `jackyun_desktop_session=${secret}; HttpOnly; SameSite=Strict; Path=/`,
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      Location: '/dashboard?jy_boot=1',
    });
    response.end();
    return true;
  }
  const cookies = (request.headers.cookie || '').split(';').map((cookie) => cookie.trim());
  const sessions = cookies.filter((cookie) => cookie.startsWith('jackyun_desktop_session='));
  if (sessions.length !== 1 || !tokenMatches(sessions[0].slice('jackyun_desktop_session='.length))) {
    deny(response);
    return true;
  }

  // Versioned desktop capability bus (/ __desktop/v1/*) + legacy aliases
  if (url.pathname === '/__desktop/v1/health') {
    handleHealth(request, response);
    return true;
  }
  if (url.pathname === '/__desktop/v1/diagnostics') {
    handleDiagnostics(request, response);
    return true;
  }
  if (url.pathname === '/__desktop/v1/sql') {
    handleSqlApi(request, response);
    return true;
  }
  if (url.pathname === '/__desktop/v1/lan') {
    handleLanApi(request, response);
    return true;
  }
  if (url.pathname === '/__desktop/v1/local-ai/discover') {
    void (async () => {
      try {
        const result = await discoverLocalAi(url.searchParams.get('port'));
        response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        response.end(JSON.stringify({ result }));
      } catch (err) {
        response.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        response.end(JSON.stringify({ error: err instanceof Error ? err.message : '探测失败' }));
      }
    })();
    return true;
  }
  if (url.pathname === '/__desktop/v1/sdk.js') {
    response.writeHead(200, {
      'Content-Type': 'application/javascript; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    response.end(sdkSource);
    return true;
  }
  if (url.pathname === '/__desktop/v1/storage') {
    handleUnifiedStorage(request, response);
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
  return originalEmit.call(this, event, ...args);
};
