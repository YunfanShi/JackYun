'use strict';

const fs = require('node:fs');
const { join } = require('node:path');
const { atomicWriteFileSync, ensurePrivateDirSync } = require('./safe-fs.cjs');
const {
  DESKTOP_CORE_VERSION,
  previewPackage,
  installPackage,
  listPackages,
  rollbackPackage,
  setPackageEnabled,
  uninstallPackage,
} = require('./package-store.cjs');
const {
  checkGitHubRelease,
  downloadAndInstallRemotePackage,
  readCoreUpdateStatus,
  stageAndApplyCoreAppUpdate,
} = require('./remote-updater.cjs');
const { discoverCatalog, createAndInstallPlugin, registerNativeSoftwarePlugin } = require('./plugin-platform.cjs');
const {
  fetchGitHubPluginRegistry,
  installPluginFromGitHub,
  updateAllPluginsFromGitHub,
} = require('./plugin-registry.cjs');
const { defaultSidecarManager } = require('./sidecar-runtime.cjs');
const { resolveActiveModule } = require('./package-store.cjs');
const {
  getNativeStatus,
  launchNativePlugin,
  stopNativePlugin,
  pickNativeApplicationDialog,
} = require('./native-plugin-host.cjs');

const MAX_REQUEST = 512 * 1024;

function send(response, status, data) {
  const body = JSON.stringify(data);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(body);
}

function getDataDir() {
  const dataDir = process.env.JACKYUN_DESKTOP_DATA_DIR;
  if (!dataDir) throw new Error('桌面数据目录未初始化');
  return dataDir;
}

function getStoreDir() {
  return join(getDataDir(), 'packages');
}

function loadSecurityConfig(dataDir) {
  const secDir = join(dataDir, 'security');
  let trustedPublicKeys = {};
  try {
    const raw = fs.readFileSync(join(secDir, 'trusted-keys.json'), 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      trustedPublicKeys = parsed;
    }
  } catch {
    // No trusted keys configured yet
  }
  let policy = {};
  try {
    const raw = fs.readFileSync(join(secDir, 'policy.json'), 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') policy = parsed;
  } catch {
    // Default policy
  }
  const hasTrustedKeys = Object.keys(trustedPublicKeys).length > 0;
  const envStrict = process.env.JACKYUN_REQUIRE_SIGNATURE === '1';
  const requireSignature =
    typeof policy.requireSignature === 'boolean'
      ? policy.requireSignature
      : envStrict || hasTrustedKeys;
  return {
    trustedPublicKeys,
    trustedKeyIds: Object.keys(trustedPublicKeys),
    requireSignature,
  };
}

function saveSecurityPolicy(dataDir, requireSignature) {
  const secDir = join(dataDir, 'security');
  ensurePrivateDirSync(secDir);
  atomicWriteFileSync(
    join(secDir, 'policy.json'),
    JSON.stringify({ requireSignature: Boolean(requireSignature), updatedAt: new Date().toISOString() }, null, 2),
    { encoding: 'utf8' },
  );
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
        const dataDir = getDataDir();
        const store = getStoreDir();
        const envVer = process.env.JACKYUN_DESKTOP_VERSION;
        const desktopVersion =
          envVer && /^\d+\.\d+\.\d+$/.test(envVer) && envVer !== DESKTOP_CORE_VERSION
            ? (DESKTOP_CORE_VERSION || envVer)
            : (DESKTOP_CORE_VERSION || envVer || '0.4.2');
        const security = loadSecurityConfig(dataDir);
        let result;
        switch (body.action) {
          case 'list': {
            const packages = await listPackages(store);
            let pinnedSidebarIds = [];
            try {
              const rawPins = JSON.parse(readFileSync(join(store, 'sidebar-pins.json'), 'utf8'));
              if (Array.isArray(rawPins)) pinnedSidebarIds = rawPins.filter((id) => typeof id === 'string' && id.trim());
            } catch {}
            result = {
              desktopVersion,
              portalSource: process.env.JACKYUN_PORTAL_SOURCE || 'bundled',
              rollbackNotice: process.env.JACKYUN_PORTAL_ROLLBACK_NOTICE || '',
              coreUpdateStatus: readCoreUpdateStatus(dataDir),
              securityPolicy: {
                requireSignature: security.requireSignature,
                trustedKeyIds: security.trustedKeyIds,
              },
              pinnedSidebarIds,
              packages,
            };
            break;
          }
          case 'sidebar-pins-set': {
            const list = Array.isArray(body.pinnedIds)
              ? [...new Set(body.pinnedIds.filter((id) => typeof id === 'string' && id.trim()).map((id) => id.trim()))].slice(0, 64)
              : [];
            ensurePrivateDirSync(store);
            atomicWriteFileSync(join(store, 'sidebar-pins.json'), JSON.stringify(list, null, 2), { encoding: 'utf8' });
            result = { pinnedSidebarIds: list };
            break;
          }
          case 'catalog': {
            const catalog = await discoverCatalog(store);
            result = { catalog };
            break;
          }
          case 'github-plugin-registry': {
            result = await fetchGitHubPluginRegistry({
              repo: typeof body.repo === 'string' && body.repo.trim() ? body.repo.trim() : undefined,
              branch: typeof body.branch === 'string' && body.branch.trim() ? body.branch.trim() : undefined,
              preferRelease: Boolean(body.preferRelease),
              store,
              desktopVersion,
            });
            break;
          }
          case 'install-github-plugin': {
            const installed = await installPluginFromGitHub({
              id: body.id,
              repo: typeof body.repo === 'string' && body.repo.trim() ? body.repo.trim() : undefined,
              branch: typeof body.branch === 'string' && body.branch.trim() ? body.branch.trim() : undefined,
              store,
              dataDir,
              desktopVersion,
              security,
            });
            result = { ...installed, restartRequired: false };
            break;
          }
          case 'update-all-github-plugins': {
            result = await updateAllPluginsFromGitHub({
              repo: typeof body.repo === 'string' && body.repo.trim() ? body.repo.trim() : undefined,
              branch: typeof body.branch === 'string' && body.branch.trim() ? body.branch.trim() : undefined,
              store,
              dataDir,
              desktopVersion,
              security,
            });
            break;
          }
          case 'create-plugin': {
            const installed = await createAndInstallPlugin({
              store,
              dataDir,
              desktopVersion,
              security,
              input: body.plugin,
            });
            result = { ...installed, restartRequired: false };
            break;
          }
          case 'register-native-plugin': {
            const installed = await registerNativeSoftwarePlugin({
              store,
              dataDir,
              desktopVersion,
              security,
              input: body.plugin,
            });
            result = { ...installed, restartRequired: false };
            break;
          }
          case 'pick-native-app': {
            result = await pickNativeApplicationDialog();
            break;
          }
          case 'native-control': {
            const active = await resolveActiveModule(store, body.id, { desktopVersion });
            if (!active) throw new Error('插件未安装或已停用');
            const nativeApp = active.manifest.nativeApp;
            if (!nativeApp) throw new Error('该插件未绑定原生软件目标');
            const op = String(body.op || 'status');
            if (op === 'status') result = await getNativeStatus(nativeApp);
            else if (op === 'launch' || op === 'run') result = await launchNativePlugin(nativeApp, body.args);
            else if (op === 'stop') result = await stopNativePlugin(nativeApp);
            else throw new Error('不支持的原生插件控制操作');
            break;
          }
          case 'set-security-policy': {
            saveSecurityPolicy(dataDir, Boolean(body.requireSignature));
            const updated = loadSecurityConfig(dataDir);
            result = {
              requireSignature: updated.requireSignature,
              trustedKeyIds: updated.trustedKeyIds,
            };
            break;
          }
          case 'preview': {
            if (typeof body.sourcePath !== 'string' || !body.sourcePath.trim()) {
              throw new Error('请填写本地软件包目录路径');
            }
            result = await previewPackage(store, body.sourcePath.trim(), {
              desktopVersion,
              trustedPublicKeys: security.trustedPublicKeys,
              requireSignature: security.requireSignature,
            });
            break;
          }
          case 'add-trusted-key': {
            const keyId = typeof body.keyId === 'string' ? body.keyId.trim() : '';
            const pem = typeof body.publicKeyPem === 'string' ? body.publicKeyPem.trim() : '';
            if (!/^[a-zA-Z0-9._-]{1,64}$/.test(keyId)) throw new Error('无效的公钥标识 keyId');
            if (!pem.startsWith('-----BEGIN PUBLIC KEY-----') || pem.includes('PRIVATE KEY')) {
              throw new Error('仅接受标准 PEM 公钥，严禁提交私钥');
            }
            const secDir = join(dataDir, 'security');
            ensurePrivateDirSync(secDir);
            const nextKeys = { ...security.trustedPublicKeys, [keyId]: pem };
            atomicWriteFileSync(join(secDir, 'trusted-keys.json'), JSON.stringify(nextKeys, null, 2), { encoding: 'utf8' });
            const updated = loadSecurityConfig(dataDir);
            result = {
              keyId,
              trustedKeyIds: updated.trustedKeyIds,
              requireSignature: updated.requireSignature,
            };
            break;
          }
          case 'check-remote-updates': {
            result = await checkGitHubRelease({
              repo: typeof body.repo === 'string' && body.repo.trim() ? body.repo.trim() : undefined,
              desktopVersion,
              portalVersion: process.env.JACKYUN_PORTAL_SOURCE || 'bundled',
            });
            break;
          }
          case 'install-remote': {
            const installed = await downloadAndInstallRemotePackage({
              url: body.url,
              expectedSha256: body.expectedSha256,
              store,
              dataDir,
              desktopVersion,
              trustedPublicKeys: security.trustedPublicKeys,
              requireSignature: security.requireSignature,
            });
            result = {
              ...installed,
              restartRequired: installed.id === 'jackyun-portal',
            };
            break;
          }
          case 'core-self-update': {
            let targetUrl = typeof body.url === 'string' ? body.url.trim() : '';
            let targetSha = typeof body.expectedSha256 === 'string' ? body.expectedSha256.trim() : '';
            let targetVersion = typeof body.targetVersion === 'string' ? body.targetVersion.trim() : '';
            if (!targetUrl || !targetSha) {
              const latest = await checkGitHubRelease({
                repo: typeof body.repo === 'string' && body.repo.trim() ? body.repo.trim() : undefined,
                desktopVersion,
                portalVersion: process.env.JACKYUN_PORTAL_SOURCE || 'bundled',
              });
              if (!latest.ok || !latest.atomicCoreAsset) {
                throw new Error('远端未找到带 SHA-256 校验的 .app.tar.gz 自更新包，请使用 DMG 手动更新');
              }
              targetUrl = latest.atomicCoreAsset.downloadUrl;
              targetSha = latest.atomicCoreAsset.sha256;
              targetVersion = latest.releaseVersion || latest.tagName || '';
            }
            const staged = await stageAndApplyCoreAppUpdate({
              url: targetUrl,
              expectedSha256: targetSha,
              targetVersion,
              targetAppPath: typeof body.targetAppPath === 'string' ? body.targetAppPath : undefined,
              dataDir,
              appPid: process.ppid || process.pid,
              dryRun: Boolean(body.dryRun),
            });
            send(response, 200, { result: staged });
            if (staged.scheduled && !body.dryRun) {
              setTimeout(() => {
                try {
                  if (process.ppid && process.ppid > 1) process.kill(process.ppid, 'SIGTERM');
                } catch {}
                process.exit(0);
              }, 300);
            }
            return;
          }
          case 'install': {
            if (typeof body.sourcePath !== 'string' || !body.sourcePath.trim()) {
              throw new Error('请填写本地软件包目录路径');
            }
            const installed = await installPackage(store, body.sourcePath.trim(), {
              desktopVersion,
              trustedPublicKeys: security.trustedPublicKeys,
              requireSignature: security.requireSignature,
            });
            result = {
              ...installed,
              restartRequired: installed.id === 'jackyun-portal',
            };
            break;
          }
          case 'toggle': {
            const enabled = Boolean(body.enabled);
            if (!enabled) defaultSidecarManager.stop(body.id);
            result = await setPackageEnabled(store, body.id, enabled);
            break;
          }
          case 'rollback': {
            const rolled = await rollbackPackage(store, body.id, { desktopVersion });
            defaultSidecarManager.stop(body.id);
            result = {
              id: body.id,
              ...rolled,
              restartRequired: body.id === 'jackyun-portal',
            };
            break;
          }
          case 'uninstall': {
            defaultSidecarManager.stop(body.id);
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

module.exports = { loadSecurityConfig, handlePackages };
