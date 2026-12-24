import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  isRemotePathBlocked,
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
  const gw = createLanHostGateway({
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
});
