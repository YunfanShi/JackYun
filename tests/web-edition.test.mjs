import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

function invokeGuardedInProcess({ webMode = true, passcode = '', requests = [] }) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jackyun-web-test-'));
  const secret = crypto.randomBytes(32).toString('hex');
  const script = `
    const http = require('node:http');
    const { EventEmitter } = require('node:events');
    const reqs = JSON.parse(process.env.TEST_REQS);
    const server = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('OK:' + req.url);
    });
    async function run() {
      const results = [];
      for (const spec of reqs) {
        const req = new EventEmitter();
        req.method = spec.method || 'GET';
        req.url = spec.url;
        req.headers = { host: '192.168.1.50:45817', ...(spec.headers || {}) };
        let status = 200;
        const headers = {};
        const chunks = [];
        const done = new Promise((resolve) => {
          const res = {
            headersSent: false,
            setHeader(k, v) { headers[k.toLowerCase()] = v; },
            getHeader(k) { return headers[k.toLowerCase()]; },
            writeHead(code, hdrs) {
              status = code;
              if (hdrs && typeof hdrs === 'object') {
                for (const [k, v] of Object.entries(hdrs)) headers[k.toLowerCase()] = v;
              }
              res.headersSent = true;
            },
            write(c) { chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(String(c))); },
            end(c) {
              if (c) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(String(c)));
              resolve({ status, headers, body: Buffer.concat(chunks).toString('utf8') });
            },
          };
          server.emit('request', req, res);
          if (spec.body !== undefined) {
            req.emit('data', Buffer.from(spec.body, 'utf8'));
            req.emit('end');
          }
        });
        results.push(await done);
      }
      process.stdout.write(JSON.stringify(results));
      process.exit(0);
    }
    run();
  `;
  try {
    const out = execFileSync(
      process.execPath,
      ['-r', path.join(repoRoot, 'src', 'desktop-guard.cjs'), '-e', script],
      {
        env: {
          ...process.env,
          NODE_ENV: 'test',
          PORT: '45817',
          JACKYUN_DESKTOP_SECRET: secret,
          JACKYUN_DESKTOP_DATA_DIR: dataDir,
          TEST_REQS: JSON.stringify(requests),
          ...(webMode ? { JACKYUN_WEB_MODE: '1' } : {}),
          ...(passcode ? { JACKYUN_WEB_PASSCODE: passcode } : {}),
        },
        encoding: 'utf8',
      },
    );
    return JSON.parse(out);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

test('Web Edition serves /manifest.webmanifest, /__desktop/v1/platform, and auto-issues session cookie when no passcode is set', () => {
  const [manifestRes, platformRes] = invokeGuardedInProcess({
    webMode: true,
    passcode: '',
    requests: [
      { method: 'GET', url: '/manifest.webmanifest' },
      { method: 'GET', url: '/__desktop/v1/platform' },
    ],
  });

  assert.equal(manifestRes.status, 200);
  const manifest = JSON.parse(manifestRes.body);
  assert.equal(manifest.short_name, 'JackYun');

  assert.equal(platformRes.status, 200);
  assert.ok(String(platformRes.headers['set-cookie'] || '').includes('jackyun_desktop_session='));
  const platformData = JSON.parse(platformRes.body);
  assert.equal(platformData.result.platform, 'web');
  assert.equal(platformData.result.webMode, true);
  assert.equal(platformData.result.capabilities.githubPluginStore, true);
});

test('Web Edition enforces JACKYUN_WEB_PASSCODE and unlocks via /__web_login', () => {
  const [unauthApi, wrongLogin, okLogin] = invokeGuardedInProcess({
    webMode: true,
    passcode: 'study2026',
    requests: [
      { method: 'GET', url: '/__desktop/v1/platform' },
      {
        method: 'POST',
        url: '/__web_login',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: 'passcode=wrong',
      },
      {
        method: 'POST',
        url: '/__web_login',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: 'passcode=study2026',
      },
    ],
  });

  assert.equal(unauthApi.status, 401);
  assert.equal(wrongLogin.status, 401);
  assert.equal(okLogin.status, 303);
  assert.ok(String(okLogin.headers['set-cookie'] || '').startsWith('jackyun_desktop_session='));
});

test('Android and Web Edition project scaffolds exist with aligned metadata and Mac interop', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  const gradlePath = path.join(repoRoot, 'android', 'app', 'build.gradle.kts');
  assert.equal(fs.existsSync(gradlePath), true);
  const gradle = fs.readFileSync(gradlePath, 'utf8');
  assert.ok(gradle.includes(`versionName = "${pkg.version}"`), `Expected gradle versionName = "${pkg.version}"`);
  const mainActivityPath = path.join(repoRoot, 'android', 'app', 'src', 'main', 'java', 'top', 'jackyun', 'android', 'MainActivity.kt');
  assert.equal(fs.existsSync(mainActivityPath), true);
  const mainActivity = fs.readFileSync(mainActivityPath, 'utf8');
  for (const token of ['jackyun.top', 'portal-shell', 'syncTheme', 'saveExportedFile', 'pushBytesToMacLan', 'currentDeviceClass', 'openMacConnectHub', 'onShowCustomView', 'showMacInboxDialog', 'checkForUpdatesFromGitHub']) {
    assert.ok(mainActivity.includes(token), `MainActivity.kt missing ${token}`);
  }
  assert.equal(fs.existsSync(path.join(repoRoot, 'android', 'app', 'src', 'main', 'assets', 'www', 'offline.html')), true);
  assert.equal(fs.existsSync(path.join(repoRoot, 'android', 'app', 'src', 'main', 'assets', 'www', 'macos-mobile-design.css')), true);
  assert.equal(fs.existsSync(path.join(repoRoot, 'android', 'app', 'src', 'main', 'res', 'xml', 'file_paths.xml')), true);
  assert.equal(fs.existsSync(path.join(repoRoot, 'android', 'app', 'src', 'main', 'res', 'xml', 'shortcuts.xml')), true);
  assert.equal(fs.existsSync(path.join(repoRoot, 'android', 'app', 'src', 'main', 'res', 'values-v28', 'styles.xml')), true);
  assert.equal(fs.existsSync(path.join(repoRoot, 'web', 'Dockerfile')), true);
  assert.equal(fs.existsSync(path.join(repoRoot, 'web', 'docker-compose.yml')), true);
});

test('macOS unified-backup natively accepts Android/Web jackyun-cross-device-export-v1 archives', async () => {
  const { createRequire } = await import('node:module');
  const req = createRequire(import.meta.url);
  const { previewUnifiedImport } = req(path.join(repoRoot, 'src', 'unified-backup.cjs'));
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jackyun-interop-test-'));
  try {
    const preview = previewUnifiedImport(tmpDir, {
      format: 'jackyun-cross-device-export-v1',
      sourcePlatform: 'android',
      exportedAt: new Date().toISOString(),
      cues: [{ id: 'c1', question: '2+2', answer: '4' }],
      localStorage: { theme: 'dark', lang: 'zh' },
    });
    assert.equal(preview.valid, true);
    assert.equal(preview.sourceKind, 'cross-device-export');
    assert.equal(preview.learningDbCueCount, 1);
    assert.equal(preview.moduleSummary.length, 1);
    assert.equal(preview.moduleSummary[0].keyCount, 2);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
