'use strict';

const fs = require('node:fs');
const os = require('node:os');
const { readFile, writeFile } = require('node:fs/promises');
const { join } = require('node:path');
const { DESKTOP_CORE_VERSION, listPackages } = require('./package-store.cjs');
const { defaultPowerController } = require('./power-api.cjs');
const { emitWindowCommand, listFloatingWindows } = require('./window-api.cjs');
const { getActiveReleaseChannel } = require('./release-channel.cjs');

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

function getLaunchAgentPath() {
  const ch = getActiveReleaseChannel();
  return join(os.homedir(), 'Library', 'LaunchAgents', `${ch.bundleId}.plist`);
}

function isLaunchAtLoginEnabled() {
  if (process.platform !== 'darwin') return false;
  try {
    return fs.existsSync(getLaunchAgentPath());
  } catch {
    return false;
  }
}

function resolveAppBundlePath() {
  const candidates = [
    process.env.JACKYUN_APP_BUNDLE_PATH,
    '/Applications/JackYun Desktop.app',
  ].filter(Boolean);
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) return p;
    } catch {}
  }
  return '/Applications/JackYun Desktop.app';
}

function setLaunchAtLogin(enabled) {
  if (process.platform !== 'darwin') {
    throw new Error('开机自启动目前仅支持 macOS');
  }
  const plistPath = getLaunchAgentPath();
  if (!enabled) {
    try {
      if (fs.existsSync(plistPath)) fs.unlinkSync(plistPath);
    } catch {}
    return false;
  }
  const dir = join(os.homedir(), 'Library', 'LaunchAgents');
  fs.mkdirSync(dir, { recursive: true });
  const appPath = resolveAppBundlePath().replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>top.jackyun.desktop</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/bin/open</string>
    <string>-a</string>
    <string>${appPath}</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <false/>
</dict>
</plist>
`;
  fs.writeFileSync(plistPath, plist, { encoding: 'utf8', mode: 0o644 });
  return true;
}

function createDataSnapshot(dataDir) {
  if (!dataDir) throw new Error('桌面数据目录未初始化');
  const backupsRoot = join(dataDir, 'backups');
  fs.mkdirSync(backupsRoot, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const snapshotName = `snapshot-${stamp}`;
  const destDir = join(backupsRoot, snapshotName);
  fs.mkdirSync(destDir, { recursive: true });

  const dbFiles = [
    'learning.sqlite',
    'focus.sqlite',
    'cue-images.sqlite',
    'workspace.sqlite',
    'ai-chats.sqlite',
    'kb.sqlite',
    'notes.sqlite',
  ];
  let fileCount = 0;
  let totalBytes = 0;
  for (const name of dbFiles) {
    const src = join(dataDir, name);
    if (!fs.existsSync(src)) continue;
    const dst = join(destDir, name);
    fs.copyFileSync(src, dst);
    totalBytes += fileSizeSafe(dst);
    fileCount += 1;
  }

  // Retain latest 10 snapshots to keep disk usage bounded
  try {
    const dirs = fs
      .readdirSync(backupsRoot, { withFileTypes: true })
      .filter((d) => d.isDirectory() && d.name.startsWith('snapshot-'))
      .map((d) => d.name)
      .sort();
    while (dirs.length > 10) {
      const oldest = dirs.shift();
      if (oldest) fs.rmSync(join(backupsRoot, oldest), { recursive: true, force: true });
    }
  } catch {}

  return { snapshotName, destDir, fileCount, totalBytes };
}

function clearTempCaches(dataDir) {
  if (!dataDir) return { freedBytes: 0, removedFiles: 0 };
  let freedBytes = 0;
  let removedFiles = 0;
  for (const sub of ['tmp', 'cache', 'downloads-tmp']) {
    const target = join(dataDir, sub);
    if (!fs.existsSync(target)) continue;
    try {
      for (const entry of fs.readdirSync(target, { withFileTypes: true })) {
        const full = join(target, entry.name);
        try {
          if (entry.isFile()) {
            freedBytes += fileSizeSafe(full);
            fs.unlinkSync(full);
            removedFiles += 1;
          } else if (entry.isDirectory()) {
            fs.rmSync(full, { recursive: true, force: true });
            removedFiles += 1;
          }
        } catch {}
      }
    } catch {}
  }
  const logFile = join(dataDir, 'logs', 'desktop.log');
  const logSize = fileSizeSafe(logFile);
  if (logSize > 2 * 1024 * 1024) {
    try {
      const raw = fs.readFileSync(logFile, 'utf8');
      const tail = raw.split('\n').slice(-300).join('\n');
      fs.writeFileSync(logFile, tail, 'utf8');
      freedBytes += Math.max(0, logSize - Buffer.byteLength(tail, 'utf8'));
    } catch {}
  }
  return { freedBytes, removedFiles };
}

function handleHealth(request, response) {
  if (request.method !== 'GET') return sendJson(response, 405, { error: 'Method Not Allowed' });
  const ch = getActiveReleaseChannel();
  return sendJson(response, 200, {
    result: {
      ok: true,
      channel: ch.id,
      bundleId: ch.bundleId,
      appName: ch.appName,
      port: Number(process.env.PORT || ch.localPort),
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
        if (action === 'set-launch-at-login') {
          const enabled = setLaunchAtLogin(Boolean(body.enabled));
          return sendJson(response, 200, { result: { ok: true, launchAtLogin: enabled } });
        }
        if (action === 'create-data-snapshot') {
          const snapshot = createDataSnapshot(dataDir);
          return sendJson(response, 200, { result: { ok: true, snapshot } });
        }
        if (action === 'clear-caches') {
          const cleared = clearTempCaches(dataDir);
          return sendJson(response, 200, { result: { ok: true, ...cleared } });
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
          launchAtLogin: isLaunchAtLoginEnabled(),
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
