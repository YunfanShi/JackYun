'use strict';

const { spawn } = require('node:child_process');

function createPowerController() {
  let child = null;
  let timer = null;
  let startedAtMs = null;
  let expiresAtMs = null;

  function cleanup() {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (child && !child.killed) {
      try {
        child.kill('SIGTERM');
      } catch {
        // Ignore already-exited process
      }
    }
    child = null;
    startedAtMs = null;
    expiresAtMs = null;
  }

  function status() {
    const active = Boolean(child && !child.killed);
    const now = Date.now();
    const remainingSec =
      active && expiresAtMs !== null ? Math.max(0, Math.ceil((expiresAtMs - now) / 1000)) : null;
    return {
      active,
      platform: process.platform,
      startedAtMs: active ? startedAtMs : null,
      expiresAtMs: active ? expiresAtMs : null,
      remainingSec,
      indefinite: active && expiresAtMs === null,
    };
  }

  function start(minutes = 0) {
    cleanup();
    const durationMin = Number.isFinite(Number(minutes)) ? Math.max(0, Math.min(720, Math.floor(Number(minutes)))) : 0;
    if (process.platform === 'darwin') {
      const args = ['-d', '-i'];
      if (durationMin > 0) args.push('-t', String(durationMin * 60));
      child = spawn('/usr/bin/caffeinate', args, { stdio: 'ignore' });
      child.once('exit', () => {
        child = null;
        startedAtMs = null;
        expiresAtMs = null;
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
      });
    } else {
      throw new Error('防休眠引擎当前仅支持 macOS');
    }
    startedAtMs = Date.now();
    expiresAtMs = durationMin > 0 ? startedAtMs + durationMin * 60 * 1000 : null;
    if (durationMin > 0) {
      timer = setTimeout(() => cleanup(), durationMin * 60 * 1000 + 500);
    }
    return status();
  }

  function stop() {
    cleanup();
    return status();
  }

  process.once('exit', cleanup);
  return { start, stop, status };
}

const defaultPowerController = createPowerController();

module.exports = { createPowerController, defaultPowerController };
