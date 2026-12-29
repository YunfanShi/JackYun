import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  isRemotePathBlocked,
  landingRouteForUserAgent,
  createLanHostGateway,
  handleLanHostApi,
} = require('../src/lan-host-gateway.cjs');
const { createQrMatrix, generateQrSvg } = require('../src/qr-svg.cjs');

test('qr-svg generates valid offline ISO/IEC 18004 SVG QR codes for LAN join URLs', () => {
  const url = 'http://192.168.1.42:45820/__lan_join?token=0123456789abcdef0123456789abcdef0123';
  const mat = createQrMatrix(url);
  assert.ok(mat.version >= 4 && mat.version <= 6);
  assert.equal(mat.size, mat.version * 4 + 17);
  // Top-left finder pattern center (3,3) must be dark (1)
  assert.equal(mat.modules[3][3], 1);
  const svg = generateQrSvg(url);
  assert.ok(svg.startsWith('<svg ') && svg.includes('viewBox=') && svg.endsWith('</svg>'));
});

test('isRemotePathBlocked isolates macOS native endpoints while allowing study & AI routes', () => {
  assert.equal(isRemotePathBlocked('/__desktop/v1/windows'), true);
  assert.equal(isRemotePathBlocked('/__desktop/v1/packages/install'), true);
  assert.equal(isRemotePathBlocked('/__desktop/v1/updates'), true);
  assert.equal(isRemotePathBlocked('/__desktop/v1/lan-host'), true);
  assert.equal(isRemotePathBlocked('/__desktop/v1/companion/prepare-install'), true);
  assert.equal(isRemotePathBlocked('/__desktop_bootstrap'), true);

  assert.equal(isRemotePathBlocked('/dashboard'), false);
  assert.equal(isRemotePathBlocked('/__desktop/v1/sql'), false);
  assert.equal(isRemotePathBlocked('/__desktop/v1/local-ai/chat'), false);
  assert.equal(isRemotePathBlocked('/__desktop/v1/local-music'), false);
  assert.equal(isRemotePathBlocked('/__desktop/v1/notes'), false);
});

test('handleLanHostApi rejects remote LAN clients with 403', () => {
  let statusCode = 0;
  let body = '';
  const fakeReq = { method: 'POST', headers: { 'x-jackyun-remote-lan': '1' } };
  const fakeRes = {
    writeHead(code) { statusCode = code; },
    end(payload) { body = String(payload || ''); },
  };
  const handled = handleLanHostApi(fakeReq, fakeRes);
  assert.equal(handled, true);
  assert.equal(statusCode, 403);
  assert.equal(JSON.parse(body).remoteBlocked, true);
});

test('createLanHostGateway starts stopped by default and exposes clean metadata', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jy-lan-stopped-'));
  const gw = createLanHostGateway({
    sessionsPath: path.join(dir, 'sessions.json'),
    upstreamPort: 45817,
    desktopSecret: 'a'.repeat(64),
    version: '0.4.5',
    hostName: 'test-mac',
    enableBonjour: false,
  });
  const st = gw.getStatus();
  assert.equal(st.running, false);
  assert.equal(st.port, null);
  assert.equal(st.pin, null);
  assert.equal(st.hostName, 'test-mac');
  assert.equal(st.clientCount, 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import https from 'node:https';
import { spawnSync } from 'node:child_process';
const { sessionFingerprint, createSessionProof, sessionProofFor, isSameOriginMutation, readLanTlsConfig } = require('../src/lan-security.cjs');

test('resume proof is nonce-bound and mutations reject cross-site origins', () => {
  const token = 'a'.repeat(48);
  assert.notEqual(createSessionProof(token, '0'.repeat(64)), createSessionProof(token, '1'.repeat(64)));
  assert.equal(createSessionProof(token, 'invalid'), null);
  const sessions = new Map([[token, { id: token }]]);
  const nonce = '2'.repeat(64);
  assert.equal(sessionProofFor(sessions, sessionFingerprint(token), nonce), createSessionProof(token, nonce));
  assert.equal(sessionProofFor(sessions, 'f'.repeat(64), nonce), null);
  sessions.delete(token);
  assert.equal(sessionProofFor(sessions, sessionFingerprint(token), nonce), null);
  assert.equal(isSameOriginMutation({ method: 'POST', headers: { host: 'mac.local:45820', origin: 'https://mac.local:45820' } }, true), true);
  assert.equal(isSameOriginMutation({ method: 'POST', headers: { host: 'mac.local:45820', origin: 'http://mac.local:45820' } }, true), false);
  assert.equal(isSameOriginMutation({ method: 'POST', headers: { host: 'mac.local:45820', 'sec-fetch-site': 'cross-site' } }, false), false);
  assert.throws(() => readLanTlsConfig({ JACKYUN_LAN_TLS_HOST: 'mac.local' }), /requires/);
});

test('paired gateway proves possession, revokes individual sessions, and persists revocation', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jy-lan-trust-'));
  const sessionsPath = path.join(dir, 'sessions.json');
  const gw = createLanHostGateway({ hostName: 'test', sessionsPath, enableBonjour: false, tlsConfig: null, listenHost: '127.0.0.1' });
  try {
    let info;
    try { info = await gw.start({ port: 0, customPin: '123456' }); }
    catch (err) { if (['EPERM', 'EACCES'].includes(err.code)) { t.skip('Local listening prohibited by environment'); return; } throw err; }
    const base = 'http://127.0.0.1:' + info.port;
    const login = () => fetch(base + '/__lan_login', {
      method: 'POST', body: JSON.stringify({ pin: '123456' }),
      headers: { 'content-type': 'application/json', 'user-agent': 'JackYunAndroid' },
    });
    const response = await login();
    assert.equal(response.status, 200);
    const cookie = response.headers.get('set-cookie').split(';')[0];
    const token = cookie.split('=')[1];
    const nonce = crypto.randomBytes(32).toString('hex');
    const proofReq = () => fetch(base + '/__lan_resume_proof', {
      headers: { 'x-jackyun-session-hash': sessionFingerprint(token), 'x-jackyun-nonce': nonce },
    });
    const proof = await (await proofReq()).json();
    assert.equal(proof.proof, createSessionProof(token, nonce));
    const second = (await login()).headers.get('set-cookie').split(';')[0];
    assert.equal(gw.getStatus().clientCount, 2);
    const blocked = await fetch(base + '/__lan_relay', { method: 'POST', headers: { cookie, origin: 'https://outside.example' } });
    assert.equal(blocked.status, 403);
    gw.revokeClient(sessionFingerprint(token).slice(0, 24));
    assert.equal((await proofReq()).status, 401);
    assert.equal((await fetch(base + '/__lan_relay', { headers: { cookie } })).status, 401);
    assert.equal((await fetch(base + '/__lan_relay', { headers: { cookie: second } })).status, 200);
    assert.equal(JSON.parse(fs.readFileSync(sessionsPath)).sessions.length, 1);
    gw.rotatePin('123456');
    assert.equal(JSON.parse(fs.readFileSync(sessionsPath)).sessions.length, 0);
  } finally {
    await gw.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('HTTPS LAN gateway requires verified TLS and issues Secure cookies', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jy-lan-tls-'));
  let gw;
  try {
    const certPath = path.join(dir, 'cert.pem');
    const keyPath = path.join(dir, 'key.pem');
    const generated = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
      '-subj', '/CN=localhost', '-keyout', keyPath, '-out', certPath], { stdio: 'ignore' });
    if (generated.status !== 0) { t.skip('openssl unavailable'); return; }
    const cfg = readLanTlsConfig({ JACKYUN_LAN_TLS_CERT: certPath, JACKYUN_LAN_TLS_KEY: keyPath, JACKYUN_LAN_TLS_HOST: 'localhost' });
    gw = createLanHostGateway({ hostName: 'test', sessionsPath: path.join(dir, 'sessions.json'), enableBonjour: false, tlsConfig: cfg, listenHost: '127.0.0.1' });
    let info;
    try { info = await gw.start({ port: 0, customPin: '123456' }); }
    catch (err) { if (['EPERM', 'EACCES'].includes(err.code)) { t.skip('Local listening prohibited by environment'); return; } throw err; }
    assert.equal(info.encrypted, true);
    assert.ok(info.urls.every(url => url.startsWith('https://')));
    const body = JSON.stringify({ pin: '123456' });
    const req = (ca) => new Promise((resolve, reject) => {
      const request = https.request({ hostname: '127.0.0.1', servername: 'localhost',
        port: info.port, path: '/__lan_login', method: 'POST', ca,
        headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) },
      }, response => {
        response.resume();
        response.on('end', () => resolve(response));
      });
      request.on('error', reject);
      request.end(body);
    });
    await assert.rejects(req(undefined));
    const response = await req(fs.readFileSync(certPath));
    assert.equal(response.statusCode, 200);
    assert.match(response.headers['set-cookie'][0], /; Secure/);
  } finally {
    if (gw) await gw.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Android and mobile browsers land in the adaptive workbench, desktop browsers retain dashboard', () => {
  for (const ua of ['JackYunAndroid/0.5.12 Device/tablet', 'Mozilla Android Chrome', 'iPad', 'iPhone Mobile'])
    assert.equal(landingRouteForUserAgent(ua), '/m');
  assert.equal(landingRouteForUserAgent('Mozilla Macintosh Safari'), '/dashboard');
  assert.equal(landingRouteForUserAgent(undefined), '/dashboard');
});
