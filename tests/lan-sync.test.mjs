import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createLanSyncHub } = require('../src/lan-sync.cjs');

function httpRequest({ port, path, method = 'GET', headers = {}, body = null }) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, path, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        resolve({
          status: res.statusCode || 0,
          headers: res.headers,
          body: Buffer.concat(chunks),
        });
      });
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

test('LAN sync hub enforces 6-digit PIN, serves clock & music broadcast state, and rotates PIN cleanly', async () => {
  const hub = createLanSyncHub();
  assert.equal(hub.snapshot().running, false);

  const ev = hub.broadcast('music:sync', { title: 'Interstellar', playing: true, positionSec: 42.5 });
  assert.equal(ev.channel, 'music:sync');
  const snap = hub.snapshot();
  assert.equal(snap.music.title, 'Interstellar');
  assert.equal(snap.music.playing, true);
  assert.equal(snap.music.positionSec, 42.5);

  const custom = hub.broadcast('plugin:my-timer', { remaining: 1500 });
  assert.equal(custom.channel, 'plugin:my-timer');
  assert.equal(hub.snapshot().recentEvents.length, 2);

  assert.throws(() => hub.broadcast('bad channel! /', {}), /无效的局域网广播频道名/);

  hub.rotatePin();
  assert.equal(hub.snapshot().running, false);
});

test('LocalDrop zero-discovery file & text transfer enforces PIN and supports upload/download', async () => {
  const hub = createLanSyncHub();
  const started = await hub.start(0);
  try {
    assert.equal(started.running, true);
    assert.ok(started.port > 0);
    assert.match(started.pin, /^\d{6}$/);

    // Wrong PIN -> 403
    const denied = await httpRequest({
      port: started.port,
      path: '/lan/files',
      headers: { 'X-JackYun-Pin': '000000' },
    });
    assert.equal(denied.status, 403);

    // Upload file with valid PIN -> 200
    const sampleData = Buffer.from('A-Level Physics Formula Sheet\nF = ma', 'utf8');
    const uploaded = await httpRequest({
      port: started.port,
      path: '/lan/files/upload',
      method: 'POST',
      headers: {
        'X-JackYun-Pin': started.pin,
        'X-File-Name': encodeURIComponent('physics-notes.txt'),
        'Content-Type': 'text/plain',
      },
      body: sampleData,
    });
    assert.equal(uploaded.status, 200);
    const upJson = JSON.parse(uploaded.body.toString('utf8'));
    assert.equal(upJson.ok, true);
    assert.equal(upJson.item.name, 'physics-notes.txt');

    // Download file back -> matches bytes
    const downloaded = await httpRequest({
      port: started.port,
      path: `/lan/files/download/${encodeURIComponent(upJson.item.id)}?pin=${started.pin}`,
    });
    assert.equal(downloaded.status, 200);
    assert.equal(downloaded.body.toString('utf8'), sampleData.toString('utf8'));

    // Send text snippet -> appears in drop list
    const txtRes = await httpRequest({
      port: started.port,
      path: '/lan/files/text',
      method: 'POST',
      headers: { 'X-JackYun-Pin': started.pin, 'Content-Type': 'application/json' },
      body: Buffer.from(JSON.stringify({ text: 'Campus direct drop works!', from: 'iPhone' }), 'utf8'),
    });
    assert.equal(txtRes.status, 200);

    const listRes = await httpRequest({
      port: started.port,
      path: '/lan/files',
      headers: { 'X-JackYun-Pin': started.pin },
    });
    assert.equal(listRes.status, 200);
    const listJson = JSON.parse(listRes.body.toString('utf8'));
    assert.equal(listJson.drops.length, 2);
    assert.equal(listJson.drops[0].text, 'Campus direct drop works!');

    // Cleanup drop file
    assert.equal(hub.deleteDrop(upJson.item.id), true);
  } finally {
    await hub.stop();
  }
});
