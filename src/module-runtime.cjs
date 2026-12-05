'use strict';

const fs = require('node:fs');
const { readFile } = require('node:fs/promises');
const { extname, join, normalize } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { DESKTOP_CORE_VERSION, resolveActiveModule } = require('./package-store.cjs');
const { openLearningDb } = require('./learning-db.cjs');
const { defaultLanHub } = require('./lan-sync.cjs');
const { defaultPowerController } = require('./power-api.cjs');

const MAX_STORAGE_REQUEST = 2 * 1024 * 1024;
const MAX_VALUE_BYTES = 1024 * 1024;
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.txt': 'text/plain; charset=utf-8',
};

const moduleDbCache = new Map();

function sendJson(response, status, data) {
  const body = JSON.stringify(data);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(body);
}

function openModuleKv(dataDir, moduleId) {
  const key = `${dataDir}::${moduleId}`;
  if (moduleDbCache.has(key)) return moduleDbCache.get(key);
  const dir = join(dataDir, 'module-data', moduleId);
  fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(join(dir, 'kv.sqlite'));
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS module_kv (
      k TEXT PRIMARY KEY,
      v TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
  const listStmt = db.prepare('SELECT k, v, updated_at FROM module_kv ORDER BY updated_at DESC');
  const getStmt = db.prepare('SELECT k, v, updated_at FROM module_kv WHERE k = ?');
  const setStmt = db.prepare(`
    INSERT INTO module_kv (k, v, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(k) DO UPDATE SET v = excluded.v, updated_at = excluded.updated_at
  `);
  const delStmt = db.prepare('DELETE FROM module_kv WHERE k = ?');

  const api = {
    list() {
      return listStmt.all().map((row) => ({
        key: row.k,
        value: JSON.parse(row.v),
        updatedAt: row.updated_at,
      }));
    },
    get(k) {
      if (typeof k !== 'string' || !k || k.length > 128) throw new Error('Invalid storage key');
      const row = getStmt.get(k);
      return row ? { key: row.k, value: JSON.parse(row.v), updatedAt: row.updated_at } : null;
    },
    set(k, value) {
      if (typeof k !== 'string' || !k || k.length > 128) throw new Error('Invalid storage key');
      const serialized = JSON.stringify(value === undefined ? null : value);
      if (Buffer.byteLength(serialized, 'utf8') > MAX_VALUE_BYTES) {
        throw new Error('Value exceeds 1 MB limit');
      }
      const updatedAt = new Date().toISOString();
      setStmt.run(k, serialized, updatedAt);
      return { key: k, updatedAt };
    },
    remove(k) {
      if (typeof k !== 'string' || !k || k.length > 128) throw new Error('Invalid storage key');
      const result = delStmt.run(k);
      return { removed: result.changes > 0 };
    },
    close() {
      db.close();
      moduleDbCache.delete(key);
    },
  };
  moduleDbCache.set(key, api);
  return api;
}

function handleModuleStorage(request, response, moduleId, dataDir) {
  if (
    request.method !== 'POST' ||
    !(request.headers['content-type'] || '').toLowerCase().startsWith('application/json')
  ) {
    return sendJson(response, 400, { error: '请求格式无效' });
  }
  let bytes = 0;
  let chunks = [];
  let tooLarge = false;
  request.on('data', (chunk) => {
    bytes += chunk.length;
    if (bytes > MAX_STORAGE_REQUEST) {
      tooLarge = true;
      chunks = [];
      return;
    }
    if (!tooLarge) chunks.push(chunk);
  });
  request.on('end', () => {
    if (tooLarge) return sendJson(response, 413, { error: '存储请求超过 2 MB 限制' });
    void (async () => {
      try {
        const store = join(dataDir, 'packages');
        const desktopVersion = process.env.JACKYUN_DESKTOP_VERSION || DESKTOP_CORE_VERSION;
        const active = await resolveActiveModule(store, moduleId, { desktopVersion });
        if (!active) return sendJson(response, 403, { error: '模块未安装或已停用' });
        const caps = Array.isArray(active.manifest.capabilities) ? active.manifest.capabilities : [];
        const perms = Array.isArray(active.manifest.permissions) ? active.manifest.permissions : [];
        if (!caps.includes('storage') && !perms.includes('module-storage')) {
          return sendJson(response, 403, { error: '该模块未声明独立存储权限' });
        }
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        const kv = openModuleKv(dataDir, moduleId);
        let result;
        switch (body.action) {
          case 'list':
            result = kv.list();
            break;
          case 'get':
            result = kv.get(body.key);
            break;
          case 'set':
            result = kv.set(body.key, body.value);
            break;
          case 'remove':
            result = kv.remove(body.key);
            break;
          default:
            return sendJson(response, 400, { error: '不支持的模块存储操作' });
        }
        return sendJson(response, 200, { result });
      } catch (error) {
        return sendJson(response, 400, {
          error: error instanceof Error ? error.message : '模块存储操作失败',
        });
      }
    })();
  });
}

function handleModuleCues(request, response, moduleId, dataDir) {
  if (
    request.method !== 'POST' ||
    !(request.headers['content-type'] || '').toLowerCase().startsWith('application/json')
  ) {
    return sendJson(response, 400, { error: '请求格式无效' });
  }
  let bytes = 0;
  let chunks = [];
  request.on('data', (chunk) => {
    bytes += chunk.length;
    if (bytes <= 64 * 1024) chunks.push(chunk);
  });
  request.on('end', () => {
    if (bytes > 64 * 1024) return sendJson(response, 413, { error: '查询请求过大' });
    void (async () => {
      try {
        const store = join(dataDir, 'packages');
        const desktopVersion = process.env.JACKYUN_DESKTOP_VERSION || DESKTOP_CORE_VERSION;
        const active = await resolveActiveModule(store, moduleId, { desktopVersion });
        if (!active) return sendJson(response, 403, { error: '模块未安装或已停用' });
        const perms = Array.isArray(active.manifest.permissions) ? active.manifest.permissions : [];
        if (!perms.includes('read-cues')) {
          return sendJson(response, 403, { error: '该模块未声明 read-cues 只读权限' });
        }
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        const db = openLearningDb(dataDir);
        if (body.action === 'stats') return sendJson(response, 200, { result: db.getStats() });
        if (body.action === 'query') {
          return sendJson(response, 200, {
            result: db.queryCues({
              subject: body.subject,
              query: body.query,
              status: body.status,
              limit: body.limit,
              offset: body.offset,
            }),
          });
        }
        return sendJson(response, 400, { error: '不支持的 CUE 查询操作' });
      } catch (error) {
        return sendJson(response, 400, {
          error: error instanceof Error ? error.message : 'CUE 查询失败',
        });
      }
    })();
  });
}

function handleModuleLan(request, response, moduleId, dataDir) {
  if (
    request.method !== 'POST' ||
    !(request.headers['content-type'] || '').toLowerCase().startsWith('application/json')
  ) {
    return sendJson(response, 400, { error: '请求格式无效' });
  }
  let bytes = 0;
  const chunks = [];
  request.on('data', (chunk) => {
    bytes += chunk.length;
    if (bytes <= 64 * 1024) chunks.push(chunk);
  });
  request.on('end', () => {
    if (bytes > 64 * 1024) return sendJson(response, 413, { error: '局域网请求过大' });
    void (async () => {
      try {
        const store = join(dataDir, 'packages');
        const desktopVersion = process.env.JACKYUN_DESKTOP_VERSION || DESKTOP_CORE_VERSION;
        const active = await resolveActiveModule(store, moduleId, { desktopVersion });
        if (!active) return sendJson(response, 403, { error: '模块未安装或已停用' });
        const perms = Array.isArray(active.manifest.permissions) ? active.manifest.permissions : [];
        if (!perms.includes('lan-sync')) {
          return sendJson(response, 403, { error: '该模块未声明 lan-sync 局域网协同权限' });
        }
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (body.action === 'status') return sendJson(response, 200, { result: defaultLanHub.snapshot() });
        if (body.action === 'broadcast') {
          const channel = typeof body.channel === 'string' ? body.channel : `plugin:${moduleId}`;
          const event = defaultLanHub.broadcast(channel, body.payload);
          return sendJson(response, 200, { result: event });
        }
        return sendJson(response, 400, { error: '不支持的局域网操作' });
      } catch (error) {
        return sendJson(response, 400, { error: error instanceof Error ? error.message : '局域网操作失败' });
      }
    })();
  });
}

function handleModulePower(request, response, moduleId, dataDir) {
  if (
    request.method !== 'POST' ||
    !(request.headers['content-type'] || '').toLowerCase().startsWith('application/json')
  ) {
    return sendJson(response, 400, { error: '请求格式无效' });
  }
  const chunks = [];
  let bytes = 0;
  request.on('data', (chunk) => {
    bytes += chunk.length;
    if (bytes <= 8192) chunks.push(chunk);
  });
  request.on('end', () => {
    if (bytes > 8192) return sendJson(response, 413, { error: '请求体过大' });
    void (async () => {
      try {
        const store = join(dataDir, 'packages');
        const desktopVersion = process.env.JACKYUN_DESKTOP_VERSION || DESKTOP_CORE_VERSION;
        const active = await resolveActiveModule(store, moduleId, { desktopVersion });
        if (!active) return sendJson(response, 403, { error: '模块未安装或已停用' });
        const perms = Array.isArray(active.manifest.permissions) ? active.manifest.permissions : [];
        if (!perms.includes('power-control')) {
          return sendJson(response, 403, { error: '该模块未声明 power-control 防休眠权限' });
        }
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (body.action === 'status') return sendJson(response, 200, { result: defaultPowerController.status() });
        if (body.action === 'start') return sendJson(response, 200, { result: defaultPowerController.start(body.minutes) });
        if (body.action === 'stop') return sendJson(response, 200, { result: defaultPowerController.stop() });
        return sendJson(response, 400, { error: '不支持的防休眠操作' });
      } catch (error) {
        return sendJson(response, 400, { error: error instanceof Error ? error.message : '防休眠操作失败' });
      }
    })();
  });
}

function handleModuleRequest(request, response, url) {
  const dataDir = process.env.JACKYUN_DESKTOP_DATA_DIR;
  if (!dataDir) return sendJson(response, 500, { error: '桌面数据目录未初始化' });
  const prefix = '/__desktop/v1/modules/';
  const rest = url.pathname.slice(prefix.length);
  const slashIndex = rest.indexOf('/');
  if (slashIndex <= 0) return sendJson(response, 404, { error: '无效的模块路径' });
  const moduleId = rest.slice(0, slashIndex);
  const subPath = rest.slice(slashIndex + 1);

  if (subPath === 'storage') {
    return handleModuleStorage(request, response, moduleId, dataDir);
  }
  if (subPath === 'cues') {
    return handleModuleCues(request, response, moduleId, dataDir);
  }
  if (subPath === 'lan') {
    return handleModuleLan(request, response, moduleId, dataDir);
  }
  if (subPath === 'power') {
    return handleModulePower(request, response, moduleId, dataDir);
  }
  if (request.method !== 'GET') {
    return sendJson(response, 405, { error: '只支持 GET 读取模块资源' });
  }
  void (async () => {
    try {
      const store = join(dataDir, 'packages');
      const desktopVersion = process.env.JACKYUN_DESKTOP_VERSION || DESKTOP_CORE_VERSION;
      const active = await resolveActiveModule(store, moduleId, { desktopVersion });
      if (!active) return sendJson(response, 403, { error: '模块未安装或已停用' });
      const caps = Array.isArray(active.manifest.capabilities) ? active.manifest.capabilities : [];
      if (!caps.includes('ui')) return sendJson(response, 403, { error: '该模块未声明 UI 挂载能力' });
      const normalized = normalize(subPath).replace(/^\/+/, '');
      if (!Object.prototype.hasOwnProperty.call(active.manifest.files, normalized)) {
        return sendJson(response, 404, { error: '模块资源不存在或未在清单中声明' });
      }
      const content = await readFile(join(active.dir, normalized));
      const mime = MIME_TYPES[extname(normalized).toLowerCase()] || 'application/octet-stream';
      response.writeHead(200, {
        'Content-Type': mime,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'self'",
      });
      response.end(content);
    } catch (error) {
      sendJson(response, 500, { error: error instanceof Error ? error.message : '加载模块资源失败' });
    }
  })();
}

module.exports = { openModuleKv, handleModuleRequest };
