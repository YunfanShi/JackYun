import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createPlatformMesh, handlePlatformMeshApi } = require('../src/platform-mesh.cjs');

test('Platform Mesh registers devices, filters by capability, and tracks Mac host online', () => {
  const mesh = createPlatformMesh({ hostName: 'TestMac', version: '0.4.7' });
  const initial = mesh.listDevices();
  assert.equal(initial.length, 1);
  assert.equal(initial[0].deviceId, 'mac-host');
  assert.equal(initial[0].online, true);

  mesh.registerDevice({
    deviceId: 'iphone-16',
    name: 'Jack iPhone',
    platform: 'ios',
    role: 'client',
    capabilities: ['camera.rear', 'audio.remote'],
  });

  const cameras = mesh.listDevices({ capability: 'camera.rear' });
  assert.equal(cameras.length, 1);
  assert.equal(cameras[0].deviceId, 'iphone-16');
});

test('Platform Mesh Event Bus supports topic prefix filtering and Last-Event-ID replay', () => {
  const mesh = createPlatformMesh({ hostName: 'TestMac', version: '0.4.7' });
  const e1 = mesh.publishEvent('continuity.camera.request', { title: 'Math P1' }, 'scanner');
  const e2 = mesh.publishEvent('plugin.pomodoro.tick', { sec: 1200 }, 'pomodoro');
  const e3 = mesh.publishEvent('continuity.handoff', { route: '/notes' }, 'iphone-16');

  const replayed = mesh.getEventsSince(e1.id, ['continuity.']);
  assert.equal(replayed.length, 1);
  assert.equal(replayed[0].id, e3.id);
  assert.equal(replayed[0].topic, 'continuity.handoff');
  assert.ok(Number(e2.id) > Number(e1.id));
});

test('Platform Mesh bidirectional Command RPC enforces privileged LAN block and tracks ack lifecycle', () => {
  const mesh = createPlatformMesh({ hostName: 'TestMac', version: '0.4.7' });

  // Remote LAN client can dispatch control-tier command (e.g. phone controlling Mac media)
  const cmd = mesh.dispatchCommand(
    {
      action: 'media.playpause',
      tier: 'control',
      targetDeviceId: 'mac-host',
      payload: { source: 'phone' },
    },
    { isRemoteLan: true },
  );
  assert.equal(cmd.status, 'queued');
  assert.equal(mesh.listPendingCommands('mac-host').length, 1);

  // Remote LAN client is blocked from privileged commands
  assert.throws(
    () =>
      mesh.dispatchCommand(
        { action: 'system.shell', tier: 'privileged', targetDeviceId: 'mac-host' },
        { isRemoteLan: true },
      ),
    (err) => err.statusCode === 403,
  );

  // Acknowledge completion
  const acked = mesh.acknowledgeCommand(cmd.commandId, {
    status: 'completed',
    result: { playing: true },
    responderId: 'mac-host',
  });
  assert.equal(acked.status, 'completed');
  assert.deepEqual(acked.result, { playing: true });
  assert.equal(mesh.listPendingCommands('mac-host').length, 0);
});

test('Platform Mesh Shared State enforces optimistic version CAS and prefix listing', () => {
  const mesh = createPlatformMesh({ hostName: 'TestMac', version: '0.4.7' });
  const s1 = mesh.setState('plugin.music.loop', { a: 12, b: 48 }, { updatedBy: 'mac-host' });
  assert.equal(s1.version, 1);

  // Stale expectedVersion throws 409 Conflict
  assert.throws(
    () => mesh.setState('plugin.music.loop', { a: 15, b: 50 }, { expectedVersion: 0 }),
    (err) => err.statusCode === 409,
  );

  // Matching expectedVersion succeeds
  const s2 = mesh.setState('plugin.music.loop', { a: 15, b: 50 }, { expectedVersion: 1, updatedBy: 'iphone-16' });
  assert.equal(s2.version, 2);
  assert.equal(mesh.listState('plugin.music.').length, 1);
});

test('Platform Mesh Service Registry protects internal tokens and blocks remote registration via HTTP API', async () => {
  const mesh = createPlatformMesh({ hostName: 'TestMac', version: '0.4.7' });

  // Register sidecar locally
  const pub = mesh.registerService({
    serviceId: 'demo-sidecar',
    title: 'Demo Plugin Sidecar',
    port: 54321,
    token: 'super-secret-123',
    tokenHeader: 'x-plugin-secret',
    capabilities: ['ocr.coreml'],
    exposedToLan: true,
  });
  assert.equal(pub.active, true);
  assert.equal(pub.proxyBase, '/__svc/demo-sidecar');
  assert.equal(pub.token, undefined); // never leaked in public metadata
  assert.equal(mesh.listServices({ onlyActive: true }).length, 1);

  // Mock req/res to verify remote LAN registration is rejected with 403
  const { EventEmitter } = await import('node:events');
  const mockReq = Object.assign(new EventEmitter(), { method: 'POST', headers: {} });
  let statusCode = 0;
  let bodyText = '';
  const mockRes = {
    writeHead(code) { statusCode = code; },
    end(chunk) { bodyText = String(chunk || ''); },
  };
  const urlObj = new URL('http://127.0.0.1/__desktop/v1/mesh/services/register');
  handlePlatformMeshApi(mockReq, mockRes, urlObj, { mesh, isRemoteLan: true });
  assert.equal(statusCode, 403);
  assert.match(bodyText, /Only local Mac services/);

  // Verify local-only service blocks remote LAN proxy requests with 403
  mesh.registerService({
    serviceId: 'private-sidecar',
    port: 54322,
    exposedToLan: false,
  });
  statusCode = 0;
  bodyText = '';
  mesh.proxyServiceRequest('private-sidecar', '/ping', mockReq, mockRes, { isRemoteLan: true });
  assert.equal(statusCode, 403);
  assert.match(bodyText, /local-only/);
});
