'use strict';

const { readFile, stat } = require('node:fs/promises');
const { extname, join, normalize } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { ensurePrivateDirSync, hardenSqlite } = require('./safe-fs.cjs');
const { DESKTOP_CORE_VERSION, resolveActiveModule } = require('./package-store.cjs');
const { openLearningDb } = require('./learning-db.cjs');
const { defaultLanHub } = require('./lan-sync.cjs');
const { defaultPowerController } = require('./power-api.cjs');
const { defaultSidecarManager } = require('./sidecar-runtime.cjs');
const { discoverLocalAi, chatLocalAi } = require('./local-ai-bridge.cjs');
const { getNativeStatus, launchNativePlugin, stopNativePlugin } = require('./native-plugin-host.cjs');
const { executeGoogleDriveAction } = require('./google-drive-api.cjs');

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
const activeModuleCache = new Map();
const ACTIVE_MODULE_CACHE_TTL_MS = 5000;

async function resolveActiveModuleCached(store, moduleId, desktopVersion) {
  const key = `${store}::${moduleId}::${desktopVersion}`;
  const registryPath = join(store, 'registry.json');
  let regSig = '';
  try {
    const st = await stat(registryPath);
    regSig = `${st.ino}:${st.mtimeMs}:${st.size}`;
  } catch {
    activeModuleCache.delete(key);
    return resolveActiveModule(store, moduleId, { desktopVersion });
  }
  const cached = activeModuleCache.get(key);
  if (cached && cached.regSig === regSig && Date.now() - cached.fetchedAt < ACTIVE_MODULE_CACHE_TTL_MS) {
    return cached.active;
  }
  const active = await resolveActiveModule(store, moduleId, { desktopVersion });
  activeModuleCache.set(key, { regSig, active, fetchedAt: Date.now() });
  return active;
}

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
  ensurePrivateDirSync(dir);
  const dbPath = join(dir, 'kv.sqlite');
  const db = new DatabaseSync(dbPath);
  hardenSqlite(db, dbPath);
  db.exec(`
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
        const desktopVersion = DESKTOP_CORE_VERSION || process.env.JACKYUN_DESKTOP_VERSION;
        const active = await resolveActiveModuleCached(store, moduleId, desktopVersion);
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
        const desktopVersion = DESKTOP_CORE_VERSION || process.env.JACKYUN_DESKTOP_VERSION;
        const active = await resolveActiveModuleCached(store, moduleId, desktopVersion);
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
    if (tooLarge) return sendJson(response, 413, { error: '局域网请求过大' });
    void (async () => {
      try {
        const store = join(dataDir, 'packages');
        const desktopVersion = DESKTOP_CORE_VERSION || process.env.JACKYUN_DESKTOP_VERSION;
        const active = await resolveActiveModuleCached(store, moduleId, desktopVersion);
        if (!active) return sendJson(response, 403, { error: '模块未安装或已停用' });
        const perms = Array.isArray(active.manifest.permissions) ? active.manifest.permissions : [];
        if (!perms.includes('lan-sync')) {
          return sendJson(response, 403, { error: '该模块未声明 lan-sync 局域网协同权限' });
        }
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (body.action === 'status') return sendJson(response, 200, { result: defaultLanHub.snapshot() });
        if (body.action === 'start') return sendJson(response, 200, { result: await defaultLanHub.start(body.port) });
        if (body.action === 'stop') return sendJson(response, 200, { result: await defaultLanHub.stop() });
        if (body.action === 'files-list') return sendJson(response, 200, { result: { drops: defaultLanHub.listDrops() } });
        if (body.action === 'files-text') {
          return sendJson(response, 200, { result: defaultLanHub.addTextDrop(body.text, body.from || 'Mac') });
        }
        if (body.action === 'files-upload') {
          const buf = Buffer.from(String(body.base64 || ''), 'base64');
          const item = defaultLanHub.saveDropFile({
            name: body.name || 'file.bin',
            mime: body.mime || 'application/octet-stream',
            buffer: buf,
            from: body.from || 'Mac',
          });
          return sendJson(response, 200, { result: item });
        }
        if (body.action === 'files-delete') {
          return sendJson(response, 200, { result: { deleted: defaultLanHub.deleteDrop(body.id) } });
        }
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
        const desktopVersion = DESKTOP_CORE_VERSION || process.env.JACKYUN_DESKTOP_VERSION;
        const active = await resolveActiveModuleCached(store, moduleId, desktopVersion);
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

function handleModuleAi(request, response, moduleId, dataDir) {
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
    if (bytes <= 512 * 1024) chunks.push(chunk);
  });
  request.on('end', () => {
    if (bytes > 512 * 1024) return sendJson(response, 413, { error: 'AI 请求体过大' });
    void (async () => {
      try {
        const store = join(dataDir, 'packages');
        const desktopVersion = DESKTOP_CORE_VERSION || process.env.JACKYUN_DESKTOP_VERSION;
        const active = await resolveActiveModuleCached(store, moduleId, desktopVersion);
        if (!active) return sendJson(response, 403, { error: '模块未安装或已停用' });
        const perms = Array.isArray(active.manifest.permissions) ? active.manifest.permissions : [];
        if (!perms.includes('local-llm')) {
          return sendJson(response, 403, { error: '该模块未声明 local-llm 本地模型权限' });
        }
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (body.action === 'discover') {
          const result = await discoverLocalAi(body.customPort);
          return sendJson(response, 200, { result });
        }
        if (body.action === 'chat') {
          const result = await chatLocalAi({
            port: body.port,
            protocol: body.protocol,
            model: body.model,
            messages: body.messages,
            temperature: body.temperature,
          });
          return sendJson(response, 200, { result });
        }
        return sendJson(response, 400, { error: '不支持的本地 AI 操作' });
      } catch (error) {
        return sendJson(response, 400, { error: error instanceof Error ? error.message : '本地 AI 调用失败' });
      }
    })();
  });
}

function handleModuleBackend(request, response, moduleId, dataDir, subPath) {
  const chunks = [];
  let bytes = 0;
  let tooLarge = false;
  request.on('data', (chunk) => {
    bytes += chunk.length;
    if (bytes > 2 * 1024 * 1024) {
      tooLarge = true;
      chunks.length = 0;
      return;
    }
    if (!tooLarge) chunks.push(chunk);
  });
  request.on('end', () => {
    if (tooLarge) return sendJson(response, 413, { error: '后端请求体超过 2 MB 限制' });
    void (async () => {
      try {
        const store = join(dataDir, 'packages');
        const desktopVersion = DESKTOP_CORE_VERSION || process.env.JACKYUN_DESKTOP_VERSION;
        const active = await resolveActiveModuleCached(store, moduleId, desktopVersion);
        if (!active) return sendJson(response, 403, { error: '模块未安装或已停用' });
        const perms = Array.isArray(active.manifest.permissions) ? active.manifest.permissions : [];
        if (!perms.includes('native-backend')) {
          return sendJson(response, 403, { error: '该模块未声明 native-backend 本地后端权限' });
        }
        const backendCfg = active.manifest.backend;
        if (!backendCfg) {
          return sendJson(response, 400, { error: '该模块未配置本地后端进程' });
        }

        if (subPath === 'backend') {
          if (request.method !== 'POST') return sendJson(response, 405, { error: '请使用 POST 调用后端控制通道' });
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          if (body.action === 'status') {
            return sendJson(response, 200, {
              result: { ...defaultSidecarManager.status(moduleId), runtime: backendCfg.runtime, entry: backendCfg.entry },
            });
          }
          if (body.action === 'start') {
            await defaultSidecarManager.ensureStarted({
              moduleId,
              packageDir: active.dir,
              backend: backendCfg,
              dataDir,
            });
            return sendJson(response, 200, { result: defaultSidecarManager.status(moduleId) });
          }
          if (body.action === 'stop') {
            const stopped = defaultSidecarManager.stop(moduleId);
            return sendJson(response, 200, { result: { stopped } });
          }
          if (body.action === 'fetch') {
            const rec = await defaultSidecarManager.ensureStarted({
              moduleId,
              packageDir: active.dir,
              backend: backendCfg,
              dataDir,
            });
            const targetPath = typeof body.path === 'string' && body.path.startsWith('/') ? body.path : '/';
            const reqMethod = typeof body.method === 'string' ? body.method.toUpperCase() : 'GET';
            const payloadBuf = body.body !== undefined ? Buffer.from(JSON.stringify(body.body), 'utf8') : null;
            const proxied = await defaultSidecarManager.proxyRequest(rec, {
              method: reqMethod,
              targetPath,
              headers: { 'content-type': 'application/json' },
              bodyBuf: payloadBuf,
            });
            const rawText = proxied.body.toString('utf8');
            let parsed = rawText;
            if (proxied.contentType.includes('application/json')) {
              try {
                parsed = JSON.parse(rawText);
              } catch {
                // Keep raw text
              }
            }
            return sendJson(response, 200, {
              result: { status: proxied.status, contentType: proxied.contentType, data: parsed },
            });
          }
          return sendJson(response, 400, { error: '不支持的后端控制操作' });
        }

        const rec = await defaultSidecarManager.ensureStarted({
          moduleId,
          packageDir: active.dir,
          backend: backendCfg,
          dataDir,
        });
        const targetPath = '/' + subPath.slice('backend/'.length);
        const proxied = await defaultSidecarManager.proxyRequest(rec, {
          method: request.method || 'GET',
          targetPath,
          headers: request.headers,
          bodyBuf: chunks.length ? Buffer.concat(chunks) : null,
        });
        response.writeHead(proxied.status, {
          'Content-Type': proxied.contentType,
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        });
        response.end(proxied.body);
      } catch (error) {
        return sendJson(response, 502, { error: error instanceof Error ? error.message : '插件后端代理失败' });
      }
    })();
  });
}

function handleModuleNative(request, response, moduleId, dataDir) {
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
    if (bytes <= 64 * 1024) chunks.push(chunk);
  });
  request.on('end', () => {
    if (bytes > 64 * 1024) return sendJson(response, 413, { error: '请求体过大' });
    void (async () => {
      try {
        const store = join(dataDir, 'packages');
        const desktopVersion = DESKTOP_CORE_VERSION || process.env.JACKYUN_DESKTOP_VERSION;
        const active = await resolveActiveModuleCached(store, moduleId, desktopVersion);
        if (!active) return sendJson(response, 403, { error: '模块未安装或已停用' });
        const perms = Array.isArray(active.manifest.permissions) ? active.manifest.permissions : [];
        if (!perms.includes('native-app-launch')) {
          return sendJson(response, 403, { error: '该模块未声明 native-app-launch 原生软件唤起权限' });
        }
        const nativeApp = active.manifest.nativeApp;
        if (!nativeApp) return sendJson(response, 400, { error: '该模块未配置 nativeApp 目标' });
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        if (body.action === 'status') return sendJson(response, 200, { result: await getNativeStatus(nativeApp) });
        if (body.action === 'launch' || body.action === 'run') {
          return sendJson(response, 200, { result: await launchNativePlugin(nativeApp, body.args) });
        }
        if (body.action === 'stop') return sendJson(response, 200, { result: await stopNativePlugin(nativeApp) });
        return sendJson(response, 400, { error: '不支持的原生软件操作' });
      } catch (error) {
        return sendJson(response, 400, { error: error instanceof Error ? error.message : '原生软件调用失败' });
      }
    })();
  });
}

function handleModuleDrive(request, response, moduleId, dataDir) {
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
    if (bytes <= 512 * 1024) chunks.push(chunk);
  });
  request.on('end', () => {
    if (bytes > 512 * 1024) return sendJson(response, 413, { error: '请求体过大' });
    void (async () => {
      try {
        const store = join(dataDir, 'packages');
        const desktopVersion = DESKTOP_CORE_VERSION || process.env.JACKYUN_DESKTOP_VERSION;
        const active = await resolveActiveModuleCached(store, moduleId, desktopVersion);
        if (!active) return sendJson(response, 403, { error: '模块未安装或已停用' });
        const perms = Array.isArray(active.manifest.permissions) ? active.manifest.permissions : [];
        if (!perms.includes('google-drive')) {
          return sendJson(response, 403, { error: '该模块未声明 google-drive 云端联动权限' });
        }
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        const result = await executeGoogleDriveAction(body);
        return sendJson(response, 200, { result });
      } catch (error) {
        return sendJson(response, 400, { error: error instanceof Error ? error.message : 'Google Drive 调用失败' });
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
  if (subPath === 'ai') {
    return handleModuleAi(request, response, moduleId, dataDir);
  }
  if (subPath === 'backend' || subPath.startsWith('backend/')) {
    return handleModuleBackend(request, response, moduleId, dataDir, subPath);
  }
  if (subPath === 'native') {
    return handleModuleNative(request, response, moduleId, dataDir);
  }
  if (subPath === 'drive') {
    return handleModuleDrive(request, response, moduleId, dataDir);
  }
  if (request.method !== 'GET') {
    return sendJson(response, 405, { error: '只支持 GET 读取模块资源' });
  }
  void (async () => {
    try {
      const store = join(dataDir, 'packages');
      const desktopVersion = DESKTOP_CORE_VERSION || process.env.JACKYUN_DESKTOP_VERSION;
      const active = await resolveActiveModuleCached(store, moduleId, desktopVersion);
      if (!active) return sendJson(response, 403, { error: '模块未安装或已停用' });
      const caps = Array.isArray(active.manifest.capabilities) ? active.manifest.capabilities : [];
      if (!caps.includes('ui')) return sendJson(response, 403, { error: '该模块未声明 UI 挂载能力' });
      const normalized = normalize(subPath).replace(/^\/+/, '');
      if (!Object.prototype.hasOwnProperty.call(active.manifest.files, normalized)) {
        return sendJson(response, 404, { error: '模块资源不存在或未在清单中声明' });
      }
      let content = await readFile(join(active.dir, normalized));
      const ext = extname(normalized).toLowerCase();
      const mime = MIME_TYPES[ext] || 'application/octet-stream';
      // Inline local relative <script src="./..."> and <link rel="stylesheet" href="./..."> declared in manifest.files
      // so opaque-origin sandboxed iframes (without allow-same-origin) NEVER get 403/CSP-blocked on sub-resources.
      if (ext === '.html') {
        let html = content.toString('utf8');
        const inlineCache = new Map();
        const readLocalAsset = async (relRef) => {
          const clean = normalize(String(relRef || '').split(/[?#]/)[0]).replace(/^\.\//, '').replace(/^\/+/, '');
          if (!clean || clean.includes('..') || !Object.prototype.hasOwnProperty.call(active.manifest.files, clean)) {
            return null;
          }
          if (inlineCache.has(clean)) return inlineCache.get(clean);
          const txt = await readFile(join(active.dir, clean), 'utf8');
          inlineCache.set(clean, txt);
          return txt;
        };
        // Inline <link rel="stylesheet" href="./...">
        const linkMatches = [...html.matchAll(/<link\b[^>]*rel=["']?stylesheet["']?[^>]*href=["'](\.?\/?[^"']+\.css(?:\?[^"']*)?)["'][^>]*>/gi)];
        for (const m of linkMatches) {
          const css = await readLocalAsset(m[1]);
          if (css !== null) {
            html = html.replace(m[0], () => `<style data-inlined-src="${m[1]}">\n${css}\n</style>`);
          }
        }
        // Inline <script src="./..."></script>
        const scriptMatches = [...html.matchAll(/<script\b[^>]*src=["'](\.?\/?[^"']+\.m?js(?:\?[^"']*)?)["'][^>]*>\s*<\/script>/gi)];
        for (const m of scriptMatches) {
          const js = await readLocalAsset(m[1]);
          if (js !== null) {
            const safeJs = js.replace(/<\/script>/gi, '<\\/script>');
            html = html.replace(m[0], () => `<script data-inlined-src="${m[1]}">\n${safeJs}\n</script>`);
          }
        }
        // Auto-inject JackYun SDK (window.JackYun + unified Indigo Glass theme sync) if not already loaded
        if (!html.includes('__JACKYUN_SDK_INJECTED__') && !html.includes('module-sdk.js')) {
          try {
            const sdkPath = join(__dirname, 'module-sdk.js');
            const sdkJs = (await readFile(sdkPath, 'utf8')).replace(/<\/script>/gi, '<\\/script>');
            const sdkTag = `<script data-jy-sdk="1">window.__JACKYUN_SDK_INJECTED__=1;\n${sdkJs}\n</script>`;
            if (/<head\b[^>]*>/i.test(html)) {
              html = html.replace(/<head\b[^>]*>/i, (headTag) => `${headTag}\n${sdkTag}`);
            } else if (/<body\b[^>]*>/i.test(html)) {
              html = html.replace(/<body\b[^>]*>/i, (bodyTag) => `${sdkTag}\n${bodyTag}`);
            } else {
              html = `${sdkTag}\n${html}`;
            }
          } catch {
            // Optional if sdk missing in minimal test
          }
        }
        content = Buffer.from(html, 'utf8');
      }
      response.writeHead(200, {
        'Content-Type': mime,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'self' http://127.0.0.1:* http://localhost:* data: blob:; script-src 'self' 'unsafe-inline' 'unsafe-eval' http://127.0.0.1:* http://localhost:* blob:; style-src 'self' 'unsafe-inline' http://127.0.0.1:* http://localhost:*; img-src 'self' data: blob: http://127.0.0.1:* http://localhost:*; media-src 'self' data: blob: http://127.0.0.1:* http://localhost:*; connect-src 'self' http://127.0.0.1:* http://localhost:* ws://127.0.0.1:*; frame-ancestors 'self' http://127.0.0.1:* http://localhost:*",
      });
      response.end(content);
    } catch (error) {
      sendJson(response, 500, { error: error instanceof Error ? error.message : '加载模块资源失败' });
    }
  })();
}

module.exports = { openModuleKv, handleModuleRequest };
