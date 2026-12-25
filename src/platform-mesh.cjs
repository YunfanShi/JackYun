'use strict';

const crypto = require('node:crypto');
const http = require('node:http');

/**
 * JackYun Core Platform Mesh (Continuity + Home Server + Plugin Substrate)
 *
 * Provides 5 unified, zero-dependency primitives for Mac <-> Phone <-> Tablet <-> Android <-> Plugins:
 *   1. Device Presence & Capability Registry (devices)
 *   2. Local Service & Plugin Reverse-Proxy Registry (/__svc/<serviceId>/*)
 *   3. Realtime Pub/Sub Event Bus with SSE & Last-Event-ID replay buffer (bus)
 *   4. Bidirectional Remote Command RPC with permission tiers & ack/result lifecycle (commands)
 *   5. Namespaced Shared State Store with optimistic versioning & TTL (state)
 */

const VALID_ID_RE = /^[a-z][a-z0-9_-]{1,48}$/;
const VALID_TOPIC_RE = /^[a-z][a-z0-9_.-]{1,80}$/;
const VALID_PLATFORMS = new Set(['macos', 'ios', 'ipados', 'android', 'web', 'extension', 'watch', 'linux', 'windows', 'unknown']);
const VALID_ROLES = new Set(['host', 'client', 'helper', 'plugin']);
const VALID_TIERS = new Set(['read', 'control', 'privileged']);

const DEFAULT_DEVICE_TTL_MS = 90 * 1000;
const DEFAULT_SERVICE_TTL_MS = 4 * 60 * 60 * 1000;
const DEFAULT_COMMAND_TTL_MS = 60 * 1000;
const MAX_EVENT_BUFFER = 200;
const MAX_COMMANDS = 120;
const MAX_STATE_KEYS = 256;

function createPlatformMesh({ hostName = 'Mac', version = '0.4.7' } = {}) {
  let eventSeq = 0;
  const eventBuffer = []; // [{ id, topic, source, payload, ts }]
  const sseSubscribers = new Set(); // { res, topicPrefixes, deviceId, keepAlive }
  const devices = new Map(); // deviceId -> deviceRecord
  const services = new Map(); // serviceId -> serviceRecord (token kept internal)
  const commands = new Map(); // commandId -> commandRecord
  const sharedState = new Map(); // key -> { key, value, version, updatedAt, updatedBy, expiresAt }

  // ── 1. Realtime Event Bus (Pub/Sub + SSE + Replay) ─────────────────────────
  function matchesTopic(topic, prefixes) {
    if (!prefixes || prefixes.length === 0) return true;
    return prefixes.some((p) => topic === p || topic.startsWith(p));
  }

  function publishEvent(topic, payload = {}, source = 'host') {
    const cleanTopic = String(topic || '').trim().toLowerCase();
    if (!VALID_TOPIC_RE.test(cleanTopic)) {
      throw new Error(`Invalid event topic: ${topic}`);
    }
    eventSeq += 1;
    const evt = {
      id: String(eventSeq),
      topic: cleanTopic,
      source: String(source || 'host').slice(0, 64),
      payload: payload && typeof payload === 'object' ? payload : { value: payload },
      ts: Date.now(),
    };
    eventBuffer.push(evt);
    if (eventBuffer.length > MAX_EVENT_BUFFER) {
      eventBuffer.shift();
    }

    const frame = `id: ${evt.id}\nevent: ${evt.topic}\ndata: ${JSON.stringify(evt)}\n\n`;
    for (const sub of sseSubscribers) {
      if (!matchesTopic(evt.topic, sub.topicPrefixes)) continue;
      try {
        sub.res.write(frame);
      } catch {
        clearInterval(sub.keepAlive);
        sseSubscribers.delete(sub);
      }
    }
    return evt;
  }

  function getEventsSince(lastEventId, topicPrefixes = []) {
    const minId = Number(lastEventId) || 0;
    return eventBuffer.filter((e) => Number(e.id) > minId && matchesTopic(e.topic, topicPrefixes));
  }

  function attachSseClient(request, response, { topics = '', deviceId = '', lastEventId = '' } = {}) {
    const topicPrefixes = String(topics || '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);

    response.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });

    const hello = {
      ok: true,
      hostName,
      version,
      latestEventId: String(eventSeq),
      devices: listDevices(),
      services: listServices(),
      ts: Date.now(),
    };
    response.write(`event: mesh.connected\ndata: ${JSON.stringify(hello)}\n\n`);

    const resumeFrom = lastEventId || request.headers['last-event-id'] || '';
    if (resumeFrom) {
      for (const missed of getEventsSince(resumeFrom, topicPrefixes)) {
        response.write(`id: ${missed.id}\nevent: ${missed.topic}\ndata: ${JSON.stringify(missed)}\n\n`);
      }
    }

    const sub = {
      res: response,
      topicPrefixes,
      deviceId: String(deviceId || '').slice(0, 64),
      keepAlive: null,
    };
    sub.keepAlive = setInterval(() => {
      try {
        response.write(': ping\n\n');
      } catch {
        clearInterval(sub.keepAlive);
        sseSubscribers.delete(sub);
      }
    }, 25000);
    if (typeof sub.keepAlive.unref === 'function') sub.keepAlive.unref();

    sseSubscribers.add(sub);
    request.on('close', () => {
      clearInterval(sub.keepAlive);
      sseSubscribers.delete(sub);
    });
  }

  // ── 2. Device Presence & Capability Registry ───────────────────────────────
  function registerDevice(input = {}) {
    const rawId = String(input.deviceId || input.id || '').trim().toLowerCase();
    const deviceId = VALID_ID_RE.test(rawId)
      ? rawId
      : `dev-${crypto.randomBytes(4).toString('hex')}`;
    const platform = VALID_PLATFORMS.has(String(input.platform || '').toLowerCase())
      ? String(input.platform).toLowerCase()
      : 'unknown';
    const role = VALID_ROLES.has(String(input.role || '').toLowerCase())
      ? String(input.role).toLowerCase()
      : 'client';
    const capabilities = Array.isArray(input.capabilities)
      ? [...new Set(input.capabilities.map((c) => String(c || '').trim().toLowerCase()).filter(Boolean))].slice(0, 40)
      : [];

    const now = Date.now();
    const existing = devices.get(deviceId);
    const record = {
      deviceId,
      name: String(input.name || existing?.name || deviceId).trim().slice(0, 80),
      platform,
      role,
      capabilities,
      activeRoute: typeof input.activeRoute === 'string' ? input.activeRoute.slice(0, 160) : (existing?.activeRoute || ''),
      ip: typeof input.ip === 'string' ? input.ip.slice(0, 64) : (existing?.ip || ''),
      appVersion: typeof input.appVersion === 'string' ? input.appVersion.slice(0, 32) : (existing?.appVersion || ''),
      meta: input.meta && typeof input.meta === 'object' ? input.meta : (existing?.meta || {}),
      registeredAt: existing?.registeredAt || now,
      lastSeenAt: now,
    };
    devices.set(deviceId, record);

    const topic = existing ? 'device.updated' : 'device.online';
    publishEvent(topic, { ...record, online: true }, deviceId);
    return { ...record, online: true };
  }

  function heartbeatDevice(deviceId, patch = {}) {
    const rec = devices.get(String(deviceId || '').trim().toLowerCase());
    if (!rec) return null;
    rec.lastSeenAt = Date.now();
    if (typeof patch.activeRoute === 'string') rec.activeRoute = patch.activeRoute.slice(0, 160);
    if (Array.isArray(patch.capabilities)) {
      rec.capabilities = [...new Set(patch.capabilities.map((c) => String(c || '').trim().toLowerCase()).filter(Boolean))].slice(0, 40);
    }
    return { ...rec, online: true };
  }

  function listDevices({ capability = '', includeOffline = false } = {}) {
    const now = Date.now();
    const capFilter = String(capability || '').trim().toLowerCase();
    const out = [];
    for (const rec of devices.values()) {
      const online = rec.role === 'host' || now - rec.lastSeenAt <= DEFAULT_DEVICE_TTL_MS;
      if (!includeOffline && !online) continue;
      if (capFilter && !rec.capabilities.includes(capFilter)) continue;
      out.push({ ...rec, online });
    }
    return out;
  }

  // ── 3. Local Service & Plugin Reverse-Proxy Registry (/__svc/<id>/*) ───────
  function registerService(input = {}) {
    const serviceId = String(input.serviceId || input.id || '').trim().toLowerCase();
    if (!VALID_ID_RE.test(serviceId)) {
      throw new Error(`Invalid serviceId: ${serviceId}`);
    }
    const active = input.active !== false && Number(input.port) > 0 && Number(input.port) <= 65535;
    const now = Date.now();
    const record = {
      serviceId,
      title: String(input.title || serviceId).trim().slice(0, 80),
      pluginId: String(input.pluginId || serviceId).trim().slice(0, 64),
      port: active ? Math.round(Number(input.port)) : 0,
      token: typeof input.token === 'string' ? input.token : '',
      tokenHeader: String(input.tokenHeader || 'x-jy-token').trim().toLowerCase(),
      healthPath: String(input.healthPath || '/ping').startsWith('/') ? String(input.healthPath || '/ping') : '/ping',
      capabilities: Array.isArray(input.capabilities)
        ? [...new Set(input.capabilities.map((c) => String(c || '').trim().toLowerCase()).filter(Boolean))].slice(0, 24)
        : [],
      exposedToLan: input.exposedToLan !== false,
      active,
      meta: input.meta && typeof input.meta === 'object' ? input.meta : {},
      updatedAt: now,
    };
    services.set(serviceId, record);
    const pub = sanitizeService(record);
    publishEvent(active ? 'service.registered' : 'service.stopped', pub, serviceId);
    return pub;
  }

  function sanitizeService(rec) {
    const isFresh = rec.active && rec.port > 0 && Date.now() - rec.updatedAt < DEFAULT_SERVICE_TTL_MS;
    return {
      serviceId: rec.serviceId,
      title: rec.title,
      pluginId: rec.pluginId,
      capabilities: rec.capabilities,
      exposedToLan: rec.exposedToLan,
      active: isFresh,
      proxyBase: `/__svc/${rec.serviceId}`,
      meta: rec.meta,
      updatedAt: rec.updatedAt,
    };
  }

  function listServices({ onlyActive = false } = {}) {
    const out = [];
    for (const rec of services.values()) {
      const pub = sanitizeService(rec);
      if (onlyActive && !pub.active) continue;
      out.push(pub);
    }
    return out;
  }

  function proxyServiceRequest(serviceIdRaw, subPath, request, response, { isRemoteLan = true } = {}) {
    const serviceId = String(serviceIdRaw || '').trim().toLowerCase();
    const rec = services.get(serviceId);
    if (!rec || !sanitizeService(rec).active) {
      response.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify({ ok: false, error: `Service "${serviceId}" is offline` }));
      return;
    }
    if (isRemoteLan && !rec.exposedToLan) {
      response.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify({ ok: false, error: `Service "${serviceId}" is local-only` }));
      return;
    }

    const fwdHeaders = { ...request.headers };
    delete fwdHeaders['sec-fetch-site'];
    delete fwdHeaders['sec-fetch-mode'];
    delete fwdHeaders['sec-fetch-dest'];
    delete fwdHeaders.cookie;
    fwdHeaders.host = `127.0.0.1:${rec.port}`;
    fwdHeaders.origin = `http://127.0.0.1:${rec.port}`;
    if (rec.token && rec.tokenHeader) {
      fwdHeaders[rec.tokenHeader] = rec.token;
    }

    const proxyReq = http.request(
      {
        hostname: '127.0.0.1',
        port: rec.port,
        path: subPath || '/',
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
        response.end(JSON.stringify({ ok: false, error: `Cannot reach local service "${serviceId}"` }));
      } else {
        response.end();
      }
    });
    request.pipe(proxyReq);
  }

  // ── 4. Bidirectional Remote Command RPC (Mac <-> Phone / Plugins) ──────────
  function pruneCommands() {
    const now = Date.now();
    for (const [id, cmd] of commands.entries()) {
      if (cmd.status === 'queued' && now > cmd.expiresAt) {
        cmd.status = 'expired';
      }
    }
    if (commands.size > MAX_COMMANDS) {
      const oldestKeys = [...commands.keys()].slice(0, commands.size - MAX_COMMANDS);
      for (const k of oldestKeys) commands.delete(k);
    }
  }

  function dispatchCommand(input = {}, { isRemoteLan = false } = {}) {
    pruneCommands();
    const action = String(input.action || '').trim().toLowerCase();
    if (!VALID_TOPIC_RE.test(action)) {
      throw new Error(`Invalid command action: ${action}`);
    }
    const tier = VALID_TIERS.has(String(input.tier || '').toLowerCase())
      ? String(input.tier).toLowerCase()
      : 'control';
    if (isRemoteLan && tier === 'privileged') {
      const err = new Error('Privileged commands require Mac host approval and cannot be executed directly over LAN');
      err.statusCode = 403;
      throw err;
    }

    const now = Date.now();
    const timeoutMs = Math.max(5000, Math.min(5 * 60 * 1000, Number(input.timeoutMs) || DEFAULT_COMMAND_TTL_MS));
    const cmd = {
      commandId: `cmd-${now.toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
      action,
      tier,
      sourceDeviceId: String(input.sourceDeviceId || (isRemoteLan ? 'lan-client' : 'mac-host')).slice(0, 64),
      targetDeviceId: String(input.targetDeviceId || '*').slice(0, 64),
      payload: input.payload && typeof input.payload === 'object' ? input.payload : {},
      status: 'queued',
      result: null,
      error: null,
      createdAt: now,
      updatedAt: now,
      expiresAt: now + timeoutMs,
    };
    commands.set(cmd.commandId, cmd);
    publishEvent(`control.${action}`, cmd, cmd.sourceDeviceId);
    return cmd;
  }

  function acknowledgeCommand(commandId, { status = 'completed', result = null, error = null, responderId = '' } = {}) {
    const cmd = commands.get(String(commandId || ''));
    if (!cmd) return null;
    const allowed = new Set(['dispatched', 'completed', 'failed']);
    cmd.status = allowed.has(status) ? status : 'completed';
    cmd.result = result;
    cmd.error = error ? String(error).slice(0, 500) : null;
    cmd.responderId = String(responderId || '').slice(0, 64);
    cmd.updatedAt = Date.now();
    publishEvent('control.ack', {
      commandId: cmd.commandId,
      action: cmd.action,
      status: cmd.status,
      result: cmd.result,
      error: cmd.error,
      responderId: cmd.responderId,
    }, cmd.responderId || 'mesh');
    return cmd;
  }

  function listPendingCommands(targetDeviceId = '') {
    pruneCommands();
    const target = String(targetDeviceId || '').trim().toLowerCase();
    const out = [];
    for (const cmd of commands.values()) {
      if (cmd.status !== 'queued') continue;
      if (target && cmd.targetDeviceId !== '*' && cmd.targetDeviceId !== target) continue;
      out.push(cmd);
    }
    return out;
  }

  // ── 5. Namespaced Shared State Store (CAS + TTL) ───────────────────────────
  function setState(keyRaw, value, { updatedBy = 'host', expectedVersion = null, ttlMs = 0 } = {}) {
    const key = String(keyRaw || '').trim().toLowerCase();
    if (!VALID_TOPIC_RE.test(key)) {
      throw new Error(`Invalid state key: ${keyRaw}`);
    }
    const now = Date.now();
    const existing = sharedState.get(key);
    const activeExisting = existing && (!existing.expiresAt || existing.expiresAt > now) ? existing : null;

    if (expectedVersion !== null && expectedVersion !== undefined) {
      const currentVer = activeExisting ? activeExisting.version : 0;
      if (Number(expectedVersion) !== currentVer) {
        const err = new Error(`State version conflict for "${key}": expected ${expectedVersion}, actual ${currentVer}`);
        err.statusCode = 409;
        throw err;
      }
    }

    if (!activeExisting && sharedState.size >= MAX_STATE_KEYS) {
      const firstKey = sharedState.keys().next().value;
      if (firstKey) sharedState.delete(firstKey);
    }

    const next = {
      key,
      value,
      version: (activeExisting ? activeExisting.version : 0) + 1,
      updatedAt: now,
      updatedBy: String(updatedBy || 'host').slice(0, 64),
      expiresAt: ttlMs > 0 ? now + Math.min(24 * 60 * 60 * 1000, Number(ttlMs)) : 0,
    };
    sharedState.set(key, next);
    publishEvent('state.changed', { key: next.key, version: next.version, updatedBy: next.updatedBy, value: next.value }, next.updatedBy);
    return next;
  }

  function getState(keyRaw) {
    const key = String(keyRaw || '').trim().toLowerCase();
    const rec = sharedState.get(key);
    if (!rec) return null;
    if (rec.expiresAt && rec.expiresAt <= Date.now()) {
      sharedState.delete(key);
      return null;
    }
    return rec;
  }

  function listState(prefix = '') {
    const now = Date.now();
    const p = String(prefix || '').trim().toLowerCase();
    const out = [];
    for (const [k, rec] of sharedState.entries()) {
      if (rec.expiresAt && rec.expiresAt <= now) {
        sharedState.delete(k);
        continue;
      }
      if (p && !k.startsWith(p)) continue;
      out.push(rec);
    }
    return out;
  }

  // Register the Mac host itself on boot
  registerDevice({
    deviceId: 'mac-host',
    name: hostName,
    platform: process.platform === 'darwin' ? 'macos' : process.platform,
    role: 'host',
    appVersion: version,
    capabilities: [
      'server.lan',
      'db.sqlite',
      'llm.local',
      'audio.play',
      'focus.guard',
      'file.receive',
      'clipboard.write',
      'plugin.host',
      'window.native',
    ],
  });

  function getSnapshot() {
    return {
      meshVersion: '1.0',
      hostName,
      version,
      latestEventId: String(eventSeq),
      sseSubscribers: sseSubscribers.size,
      devices: listDevices(),
      services: listServices(),
      pendingCommands: listPendingCommands().length,
      stateKeys: listState().length,
    };
  }

  return {
    publishEvent,
    getEventsSince,
    attachSseClient,
    registerDevice,
    heartbeatDevice,
    listDevices,
    registerService,
    listServices,
    proxyServiceRequest,
    dispatchCommand,
    acknowledgeCommand,
    listPendingCommands,
    setState,
    getState,
    listState,
    getSnapshot,
  };
}

let defaultMesh = null;

function getDefaultPlatformMesh(options = {}) {
  if (!defaultMesh) {
    defaultMesh = createPlatformMesh(options);
  }
  return defaultMesh;
}

function readJsonBody(request, maxBytes = 64 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    request.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Payload too large'));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8').trim();
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    request.on('error', reject);
  });
}

function sendJson(response, status, data) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(JSON.stringify(data));
}

/**
 * Unified HTTP handler for /__desktop/v1/mesh/* (accessible from both local Mac and authenticated LAN)
 */
function handlePlatformMeshApi(request, response, urlObj, { mesh, isRemoteLan = false } = {}) {
  const m = mesh || getDefaultPlatformMesh();
  const sub = urlObj.pathname.replace(/^\/__desktop\/v1\/mesh/, '') || '/';

  // Snapshot / overview
  if ((sub === '/' || sub === '/status') && request.method === 'GET') {
    sendJson(response, 200, { ok: true, result: m.getSnapshot() });
    return true;
  }

  // SSE event stream with topic filtering & Last-Event-ID replay
  if (sub === '/events' && request.method === 'GET') {
    m.attachSseClient(request, response, {
      topics: urlObj.searchParams.get('topics') || '',
      deviceId: urlObj.searchParams.get('deviceId') || '',
      lastEventId: urlObj.searchParams.get('since') || '',
    });
    return true;
  }

  // Devices
  if (sub === '/devices' && request.method === 'GET') {
    sendJson(response, 200, {
      ok: true,
      result: m.listDevices({
        capability: urlObj.searchParams.get('capability') || '',
        includeOffline: urlObj.searchParams.get('all') === '1',
      }),
    });
    return true;
  }
  if ((sub === '/devices/register' || sub === '/devices/heartbeat') && request.method === 'POST') {
    void (async () => {
      try {
        const body = await readJsonBody(request);
        const result =
          sub === '/devices/register'
            ? m.registerDevice(body)
            : m.heartbeatDevice(body.deviceId, body);
        if (!result) return sendJson(response, 404, { ok: false, error: 'Device not registered' });
        sendJson(response, 200, { ok: true, result });
      } catch (err) {
        sendJson(response, err.statusCode || 400, { ok: false, error: err.message });
      }
    })();
    return true;
  }

  // Services (local-only registration; read allowed on LAN)
  if (sub === '/services' && request.method === 'GET') {
    sendJson(response, 200, {
      ok: true,
      result: m.listServices({ onlyActive: urlObj.searchParams.get('active') === '1' }),
    });
    return true;
  }
  if (sub === '/services/register' && request.method === 'POST') {
    if (isRemoteLan) {
      sendJson(response, 403, { ok: false, error: 'Only local Mac services/plugins can register reverse-proxy endpoints' });
      return true;
    }
    void (async () => {
      try {
        const body = await readJsonBody(request);
        sendJson(response, 200, { ok: true, result: m.registerService(body) });
      } catch (err) {
        sendJson(response, err.statusCode || 400, { ok: false, error: err.message });
      }
    })();
    return true;
  }

  // Publish custom / plugin event
  if (sub === '/events/publish' && request.method === 'POST') {
    void (async () => {
      try {
        const body = await readJsonBody(request);
        const evt = m.publishEvent(body.topic, body.payload, body.source || (isRemoteLan ? 'lan-client' : 'mac-host'));
        sendJson(response, 200, { ok: true, result: evt });
      } catch (err) {
        sendJson(response, err.statusCode || 400, { ok: false, error: err.message });
      }
    })();
    return true;
  }

  // Bidirectional Commands (RPC)
  if (sub === '/commands' && request.method === 'GET') {
    sendJson(response, 200, {
      ok: true,
      result: m.listPendingCommands(urlObj.searchParams.get('target') || ''),
    });
    return true;
  }
  if (sub === '/commands' && request.method === 'POST') {
    void (async () => {
      try {
        const body = await readJsonBody(request);
        const cmd = m.dispatchCommand(body, { isRemoteLan });
        sendJson(response, 200, { ok: true, result: cmd });
      } catch (err) {
        sendJson(response, err.statusCode || 400, { ok: false, error: err.message });
      }
    })();
    return true;
  }
  if (sub === '/commands/ack' && request.method === 'POST') {
    void (async () => {
      try {
        const body = await readJsonBody(request);
        const cmd = m.acknowledgeCommand(body.commandId, body);
        if (!cmd) return sendJson(response, 404, { ok: false, error: 'Command not found' });
        sendJson(response, 200, { ok: true, result: cmd });
      } catch (err) {
        sendJson(response, err.statusCode || 400, { ok: false, error: err.message });
      }
    })();
    return true;
  }

  // Shared State (KV with optimistic version)
  if (sub === '/state' && request.method === 'GET') {
    const key = urlObj.searchParams.get('key');
    if (key) {
      const rec = m.getState(key);
      return sendJson(response, rec ? 200 : 404, rec ? { ok: true, result: rec } : { ok: false, error: 'Key not found' }), true;
    }
    sendJson(response, 200, { ok: true, result: m.listState(urlObj.searchParams.get('prefix') || '') });
    return true;
  }
  if (sub === '/state' && request.method === 'POST') {
    void (async () => {
      try {
        const body = await readJsonBody(request);
        const rec = m.setState(body.key, body.value, {
          updatedBy: body.updatedBy || (isRemoteLan ? 'lan-client' : 'mac-host'),
          expectedVersion: body.expectedVersion,
          ttlMs: body.ttlMs,
        });
        sendJson(response, 200, { ok: true, result: rec });
      } catch (err) {
        sendJson(response, err.statusCode || 400, { ok: false, error: err.message });
      }
    })();
    return true;
  }

  sendJson(response, 404, { ok: false, error: `Unknown mesh endpoint: ${sub}` });
  return true;
}

module.exports = {
  createPlatformMesh,
  getDefaultPlatformMesh,
  handlePlatformMeshApi,
};
