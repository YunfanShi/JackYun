'use strict';

const { join } = require('node:path');
const {
  DESKTOP_CORE_VERSION,
  installPackage,
  listPackages,
  rollbackPackage,
  setPackageEnabled,
  uninstallPackage,
} = require('./package-store.cjs');

const MAX_REQUEST = 64 * 1024;

function send(response, status, data) {
  const body = JSON.stringify(data);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(body);
}

function getStoreDir() {
  const dataDir = process.env.JACKYUN_DESKTOP_DATA_DIR;
  if (!dataDir) throw new Error('桌面数据目录未初始化');
  return join(dataDir, 'packages');
}

function handlePackages(request, response) {
  if (
    request.method !== 'POST' ||
    !(request.headers['content-type'] || '').toLowerCase().startsWith('application/json')
  ) {
    return send(response, 400, { error: '请求格式无效' });
  }
  let bytes = 0;
  let chunks = [];
  let tooLarge = false;
  request.on('data', (chunk) => {
    bytes += chunk.length;
    if (bytes > MAX_REQUEST) {
      tooLarge = true;
      chunks = [];
      return;
    }
    if (!tooLarge) chunks.push(chunk);
  });
  request.on('end', () => {
    if (tooLarge) return send(response, 413, { error: '请求体过大' });
    void (async () => {
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        const store = getStoreDir();
        const desktopVersion = process.env.JACKYUN_DESKTOP_VERSION || DESKTOP_CORE_VERSION;
        let result;
        switch (body.action) {
          case 'list': {
            const packages = await listPackages(store);
            result = {
              desktopVersion,
              portalSource: process.env.JACKYUN_PORTAL_SOURCE || 'bundled',
              rollbackNotice: process.env.JACKYUN_PORTAL_ROLLBACK_NOTICE || '',
              packages,
            };
            break;
          }
          case 'install': {
            if (typeof body.sourcePath !== 'string' || !body.sourcePath.trim()) {
              throw new Error('请填写本地软件包目录路径');
            }
            const installed = await installPackage(store, body.sourcePath.trim(), { desktopVersion });
            result = {
              ...installed,
              restartRequired: installed.id === 'jackyun-portal',
            };
            break;
          }
          case 'toggle': {
            result = await setPackageEnabled(store, body.id, Boolean(body.enabled));
            break;
          }
          case 'rollback': {
            const rolled = await rollbackPackage(store, body.id, { desktopVersion });
            result = {
              id: body.id,
              ...rolled,
              restartRequired: body.id === 'jackyun-portal',
            };
            break;
          }
          case 'uninstall': {
            result = await uninstallPackage(store, body.id, { allowPortalReset: false });
            break;
          }
          case 'reset-portal': {
            await uninstallPackage(store, 'jackyun-portal', { allowPortalReset: true });
            result = { id: 'jackyun-portal', reset: true, restartRequired: true };
            break;
          }
          case 'restart-portal': {
            send(response, 200, { result: { restarting: true } });
            setTimeout(() => {
              process.stdout.write('JACKYUN_DESKTOP_RESTART_PORTAL\n');
            }, 60);
            return;
          }
          default:
            return send(response, 400, { error: '不支持的软件包操作' });
        }
        return send(response, 200, { result });
      } catch (error) {
        return send(response, 400, {
          error: error instanceof Error ? error.message : '软件包操作失败',
        });
      }
    })();
  });
}

module.exports = { handlePackages };
