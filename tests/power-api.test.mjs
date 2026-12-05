import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createPowerController } = require('../src/power-api.cjs');

test('macOS power controller starts caffeinate, reports active status, and cleans up on stop', () => {
  const power = createPowerController();
  assert.equal(power.status().active, false);

  const started = power.start(1);
  assert.equal(started.active, true);
  assert.equal(started.indefinite, false);
  assert.ok(started.remainingSec > 0 && started.remainingSec <= 60);

  const stopped = power.stop();
  assert.equal(stopped.active, false);
  assert.equal(stopped.remainingSec, null);
});
