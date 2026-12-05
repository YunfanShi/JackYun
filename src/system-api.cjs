'use strict';

const fs = require('node:fs');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const { DESKTOP_CORE_VERSION, listPackages } = require('./package-store.cjs');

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

function fileSizeSafe(filePath) {
  try {
    return fs.statSync(filePath).size;
  } catch {
    return 0;
  }
}

async function readRecentLogs(dataDir, maxLines = 40) {
  if (!dataDir) return [];
  try {
    const raw = await readFile(join(dataDir, 'logs', 'desktop.log'), 'utf8');
    const lines = raw.trim().split('\n').filter(Boolean);
    return lines.slice(-maxLines);
  } catch {
    return [];
  }
}

function handleHealth(request, response) {
  if (request.method !== 'GET') return sendJson(response, 405, { error: 'Method Not Allowed' });
  return sendJson(response, 200, {
    result: {
      ok: true,
      desktopVersion: process.env.JACKYUN_DESKTOP_VERSION || DESKTOP_CORE_VERSION,
      portalSource: process.env.JACKYUN_PORTAL_SOURCE || 'bundled',
      uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
    },
  });
}

function handleDiagnostics(request, response) {
  if (request.method !== 'GET') return sendJson(response, 405, { error: 'Method Not Allowed' });
  void (async () => {
    try {
      const dataDir = process.env.JACKYUN_DESKTOP_DATA_DIR || '';
      const packages = dataDir ? await listPackages(join(dataDir, 'packages')) : [];
      const recentLogs = await readRecentLogs(dataDir, 40);
      const mem = process.memoryUsage();
      return sendJson(response, 200, {
        result: {
          desktopVersion: process.env.JACKYUN_DESKTOP_VERSION || DESKTOP_CORE_VERSION,
          nodeVersion: process.version,
          platform: process.platform,
          arch: process.arch,
          portalSource: process.env.JACKYUN_PORTAL_SOURCE || 'bundled',
          rollbackNotice: process.env.JACKYUN_PORTAL_ROLLBACK_NOTICE || '',
          dataDir,
          uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
          memoryRssMb: Number((mem.rss / (1024 * 1024)).toFixed(1)),
          databases: {
            learningDbBytes: fileSizeSafe(join(dataDir, 'learning.sqlite')),
            cueImagesBytes: fileSizeSafe(join(dataDir, 'cue-images.sqlite')),
            workspaceBytes: fileSizeSafe(join(dataDir, 'workspace.sqlite')),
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
