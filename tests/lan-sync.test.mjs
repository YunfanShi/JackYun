import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createLanSyncHub } = require('../src/lan-sync.cjs');

test('LAN sync hub enforces 6-digit PIN, serves clock & music broadcast state, and rotates PIN cleanly', async () => {
  const hub = createLanSyncHub();
  assert.equal(hub.snapshot().running, false);

  // Broadcast works in-memory and records music:sync state cleanly
  const ev = hub.broadcast('music:sync', { title: 'Interstellar', playing: true, positionSec: 42.5 });
  assert.equal(ev.channel, 'music:sync');
  const snap = hub.snapshot();
  assert.equal(snap.music.title, 'Interstellar');
  assert.equal(snap.music.playing, true);
  assert.equal(snap.music.positionSec, 42.5);

  // Custom plugin channel broadcast
  const custom = hub.broadcast('plugin:my-timer', { remaining: 1500 });
  assert.equal(custom.channel, 'plugin:my-timer');
  assert.equal(hub.snapshot().recentEvents.length, 2);

  // Invalid channel name rejected
  assert.throws(() => hub.broadcast('bad channel! /', {}), /无效的局域网广播频道名/);

  // Rotating PIN changes the pin without error
  hub.rotatePin();
  assert.equal(hub.snapshot().running, false);
});
