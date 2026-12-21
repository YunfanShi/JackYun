'use strict';

const crypto = require('node:crypto');
const http = require('node:http');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { existsSync, mkdirSync } = require('node:fs');
const { join, resolve } = require('node:path');

const ALLOWED_RUNTIMES = new Set(['node', 'python3', 'binary', 'java', 'dotnet']);

function pickFreePort() {
  return new Promise((resolvePort, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = addr && typeof addr === 'object' ? addr.port : 0;
      srv.close(() => resolvePort(port));
    });
  });
}

function resolveCommand(runtime, entryPath, extraArgs = []) {
  const args = Array.isArray(extraArgs) ? extraArgs.map(String) : [];
  switch (runtime) {
    case 'node':
      return { cmd: process.execPath, args: [entryPath, ...args] };
    case 'python3':
      return { cmd: '/usr/bin/python3', args: [entryPath, ...args] };
    case 'binary':
      return { cmd: entryPath, args };
    case 'java':
      return { cmd: 'java', args: ['-jar', entryPath, ...args] };
    case 'dotnet':
      return { cmd: 'dotnet', args: [entryPath, ...args] };
    default:
      throw new Error(`不支持的后端运行时：${runtime}`);
  }
}

function createSidecarManager() {
  const running = new Map(); // moduleId -> { child, port, token, runtime, startedAt, logs }

  function stop(moduleId) {
    const rec = running.get(moduleId);
    if (!rec) return false;
    running.delete(moduleId);
    if (rec.child && !rec.child.killed) {
      try {
        rec.child.kill('SIGTERM');
      } catch {
        // Ignore
      }
    }
    return true;
  }

  function stopAll() {
    for (const id of [...running.keys()]) stop(id);
  }

  function status(moduleId) {
    const rec = running.get(moduleId);
    if (!rec || !rec.child || rec.child.killed) return { running: false };
    return {
      running: true,
      runtime: rec.runtime,
      port: rec.port,
      startedAt: rec.startedAt,
      recentLogs: rec.logs.slice(-20),
    };
  }

  async function waitReady(port, healthPath = '/health', timeoutMs = 6000) {
    const deadline = Date.now() + timeoutMs;
    let pollDelayMs = 25;
    while (Date.now() < deadline) {
      const ok = await new Promise((done) => {
        const req = http.get({ hostname: '127.0.0.1', port, path: healthPath, timeout: 400 }, (res) => {
          res.resume();
          done(res.statusCode >= 200 && res.statusCode < 500);
        });
        req.on('error', () => done(false));
        req.on('timeout', () => {
          req.destroy();
          done(false);
        });
      });
      if (ok) return true;
      await new Promise((r) => setTimeout(r, pollDelayMs));
      pollDelayMs = Math.min(100, pollDelayMs * 2);
    }
    return false;
  }

  async function ensureStarted({ moduleId, packageDir, backend, dataDir }) {
    const existing = running.get(moduleId);
    if (existing && existing.child && !existing.child.killed) {
      return existing;
    }
    if (!backend || !ALLOWED_RUNTIMES.has(backend.runtime)) {
      throw new Error('插件后端配置无效');
    }
    const entryPath = resolve(packageDir, backend.entry);
    if (!entryPath.startsWith(resolve(packageDir)) || !existsSync(entryPath)) {
      throw new Error('插件后端入口文件不存在');
    }
    const port = await pickFreePort();
    const token = crypto.randomBytes(24).toString('hex');
    const pluginDataDir = join(resolve(dataDir), 'module-data', moduleId);
    mkdirSync(pluginDataDir, { recursive: true });

    const expandedArgs = (backend.args || []).map((a) =>
      String(a).replace(/\{\{PORT\}\}/g, String(port)),
    );
    const { cmd, args } = resolveCommand(backend.runtime, entryPath, expandedArgs);
    const child = spawn(cmd, args, {
      cwd: packageDir,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        JACKYUN_PLUGIN_ID: moduleId,
        JACKYUN_PLUGIN_PORT: String(port),
        JACKYUN_PLUGIN_TOKEN: token,
        JACKYUN_PLUGIN_DATA_DIR: pluginDataDir,
      },
    });

    const record = {
      child,
      port,
      token,
      runtime: backend.runtime,
      startedAt: new Date().toISOString(),
      logs: [],
    };
    const pushLog = (chunk) => {
      const line = String(chunk || '').trim();
      if (!line) return;
      record.logs.push(line.slice(0, 400));
      if (record.logs.length > 50) record.logs.shift();
    };
    child.stdout?.on('data', pushLog);
    child.stderr?.on('data', pushLog);
    child.once('exit', () => {
      if (running.get(moduleId) === record) running.delete(moduleId);
    });

    running.set(moduleId, record);
    const ready = await waitReady(port, backend.healthPath || '/health', 6000);
    if (!ready) {
      stop(moduleId);
      throw new Error(`插件后端启动超时（${backend.runtime}）`);
    }
    return record;
  }

  function proxyRequest(record, { method, targetPath, headers, bodyBuf }) {
    return new Promise((resolveRes, reject) => {
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port: record.port,
          path: targetPath.startsWith('/') ? targetPath : `/${targetPath}`,
          method: method || 'GET',
          headers: {
            'Content-Type': headers?.['content-type'] || 'application/json',
            'X-JackYun-Plugin-Token': record.token,
            ...(bodyBuf ? { 'Content-Length': String(bodyBuf.length) } : {}),
          },
          timeout: 30_000,
        },
        (res) => {
          const chunks = [];
          let total = 0;
          res.on('data', (c) => {
            total += c.length;
            if (total <= 4 * 1024 * 1024) chunks.push(c);
          });
          res.on('error', reject);
          res.on('end', () => {
            resolveRes({
              status: res.statusCode || 200,
              contentType: res.headers['content-type'] || 'application/json; charset=utf-8',
              body: Buffer.concat(chunks),
            });
          });
        },
      );
      req.on('error', reject);
      req.on('timeout', () => {
        req.destroy(new Error('插件后端响应超时'));
      });
      if (bodyBuf && bodyBuf.length > 0) req.write(bodyBuf);
      req.end();
    });
  }

  process.once('exit', stopAll);
  return { ensureStarted, proxyRequest, status, stop, stopAll };
}

const defaultSidecarManager = createSidecarManager();

module.exports = {
  ALLOWED_RUNTIMES,
  createSidecarManager,
  defaultSidecarManager,
};
