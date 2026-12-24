'use strict';

const fs = require('node:fs');
const os = require('node:os');
const { readFile, writeFile } = require('node:fs/promises');
const { join } = require('node:path');
const { DESKTOP_CORE_VERSION, listPackages } = require('./package-store.cjs');
const { defaultPowerController } = require('./power-api.cjs');
const { emitWindowCommand, listFloatingWindows } = require('./window-api.cjs');

const startedAt = Date.now();

function sendJson(response, status, data) {
  const body = JSON.stringify(data);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(body);
}

function readJsonBody(request, maxBytes = 32 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    request.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('请求体过大'));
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
        reject(new Error('无效的 JSON 请求'));
      }
    });
    request.on('error', reject);
  });
}

function fileSizeSafe(filePath) {
  try {
    return fs.statSync(filePath).size;
  } catch {
    return 0;
  }
}

async function readRecentLogs(dataDir, maxLines = 80) {
  if (!dataDir) return [];
  try {
    const raw = await readFile(join(dataDir, 'logs', 'desktop.log'), 'utf8');
    const lines = raw.trim().split('\n').filter(Boolean);
    return lines.slice(-maxLines);
  } catch {
    return [];
  }
}

function collectHostTelemetry() {
  const cpus = os.cpus() || [];
  const totalMemBytes = os.totalmem();
  const freeMemBytes = os.freemem();
  const usedMemBytes = Math.max(0, totalMemBytes - freeMemBytes);
  const usedMemPercent = totalMemBytes > 0 ? Math.round((usedMemBytes / totalMemBytes) * 100) : 0;
  const load = os.loadavg ? os.loadavg() : [0, 0, 0];
  return {
    hostname: os.hostname(),
    osRelease: os.release(),
    cpuCount: cpus.length,
    cpuModel: cpus[0]?.model ? String(cpus[0].model).trim() : process.arch,
    totalMemMb: Math.round(totalMemBytes / (1024 * 1024)),
    freeMemMb: Math.round(freeMemBytes / (1024 * 1024)),
    usedMemPercent,
    loadAvg1m: Number((load[0] || 0).toFixed(2)),
    loadAvg5m: Number((load[1] || 0).toFixed(2)),
  };
}

function handleHealth(request, response) {
  if (request.method !== 'GET') return sendJson(response, 405, { error: 'Method Not Allowed' });
  return sendJson(response, 200, {
    result: {
      ok: true,
      desktopVersion: DESKTOP_CORE_VERSION || process.env.JACKYUN_DESKTOP_VERSION,
      portalSource: process.env.JACKYUN_PORTAL_SOURCE || 'bundled',
      uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
      powerActive: defaultPowerController.status().active,
    },
  });
}

function handleDiagnostics(request, response) {
  if (request.method === 'POST') {
    void (async () => {
      try {
        const body = await readJsonBody(request);
        const action = String(body.action || '').trim();
        const dataDir = process.env.JACKYUN_DESKTOP_DATA_DIR || '';

        if (action === 'open-data-dir') {
          emitWindowCommand({ cmd: 'reveal_path', target: 'data' });
          return sendJson(response, 200, { result: { ok: true, target: 'data' } });
        }
        if (action === 'open-logs') {
          emitWindowCommand({ cmd: 'reveal_path', target: 'logs' });
          return sendJson(response, 200, { result: { ok: true, target: 'logs' } });
        }
        if (action === 'open-settings') {
          const pane = ['accessibility', 'automation', 'screen', 'microphone', 'notifications'].includes(body.pane)
            ? body.pane
            : 'accessibility';
          emitWindowCommand({ cmd: 'open_system_settings', pane });
          return sendJson(response, 200, { result: { ok: true, pane } });
        }
        if (action === 'request-permission') {
          const permission = ['notifications', 'microphone', 'accessibility', 'automation', 'all'].includes(body.permission)
            ? body.permission
            : 'all';
          emitWindowCommand({ cmd: 'request_permission', permission });
          return sendJson(response, 200, { result: { ok: true, permission } });
        }
        if (action === 'toggle-power') {
          const current = defaultPowerController.status();
          const wantEnable = typeof body.enabled === 'boolean' ? body.enabled : !current.active;
          const power = wantEnable
            ? defaultPowerController.start(Number(body.minutes) || 0)
            : defaultPowerController.stop();
          return sendJson(response, 200, { result: { ok: true, power } });
        }
        if (action === 'notify') {
          const title = String(body.title || 'JackYun Desktop').slice(0, 80);
          const subtitle = String(body.subtitle || '').slice(0, 80);
          const message = String(body.body || '系统通知通道运行正常。').slice(0, 180);
          emitWindowCommand({ cmd: 'notify', title, subtitle, body: message });
          return sendJson(response, 200, { result: { ok: true } });
        }
        if (action === 'clear-logs') {
          if (dataDir) {
            const logFile = join(dataDir, 'logs', 'desktop.log');
            try {
              await writeFile(logFile, '', 'utf8');
            } catch {
              // Ignore if log file doesn't exist yet
            }
          }
          return sendJson(response, 200, { result: { ok: true, cleared: true } });
        }
        return sendJson(response, 400, { error: `不支持的系统操作：${action}` });
      } catch (error) {
        return sendJson(response, 400, {
          error: error instanceof Error ? error.message : '执行系统操作失败',
        });
      }
    })();
    return;
  }

  if (request.method !== 'GET') return sendJson(response, 405, { error: 'Method Not Allowed' });
  void (async () => {
    try {
      const dataDir = process.env.JACKYUN_DESKTOP_DATA_DIR || '';
      const packages = dataDir ? await listPackages(join(dataDir, 'packages')) : [];
      const recentLogs = await readRecentLogs(dataDir, 80);
      const mem = process.memoryUsage();
      const databases = {
        learningDbBytes: fileSizeSafe(join(dataDir, 'learning.sqlite')),
        focusDbBytes: fileSizeSafe(join(dataDir, 'focus.sqlite')),
        cueImagesBytes: fileSizeSafe(join(dataDir, 'cue-images.sqlite')),
        workspaceBytes: fileSizeSafe(join(dataDir, 'workspace.sqlite')),
        aiChatsBytes: fileSizeSafe(join(dataDir, 'ai-chats.sqlite')),
        kbBytes: fileSizeSafe(join(dataDir, 'kb.sqlite')),
        notesBytes: fileSizeSafe(join(dataDir, 'notes.sqlite')),
      };
      const totalDbBytes = Object.values(databases).reduce((sum, n) => sum + n, 0);

      return sendJson(response, 200, {
        result: {
          desktopVersion: DESKTOP_CORE_VERSION || process.env.JACKYUN_DESKTOP_VERSION,
          nodeVersion: process.version,
          platform: process.platform,
          arch: process.arch,
          portalSource: process.env.JACKYUN_PORTAL_SOURCE || 'bundled',
          rollbackNotice: process.env.JACKYUN_PORTAL_ROLLBACK_NOTICE || '',
          dataDir,
          uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
          memoryRssMb: Number((mem.rss / (1024 * 1024)).toFixed(1)),
          memoryHeapUsedMb: Number((mem.heapUsed / (1024 * 1024)).toFixed(1)),
          memoryHeapTotalMb: Number((mem.heapTotal / (1024 * 1024)).toFixed(1)),
          host: collectHostTelemetry(),
          power: defaultPowerController.status(),
          activeWindows: listFloatingWindows(),
          databases: {
            ...databases,
            totalDbBytes,
          },
          installedPackagesCount: packages.length,
          recentLogs,
        },
      });
    } catch (error) {
      return sendJson(response, 500, {
        error: error instanceof Error ? error.message : '读取系统诊断信息失败',
      });
    }
  })();
}

module.exports = { handleHealth, handleDiagnostics };
