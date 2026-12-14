import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';

test('Companion captures, retries and safely reports SEIUE synchronization', async () => {
  const adblockEngine = await import('../overlays/companion-extension/adblock-engine.mjs');
  const vpnDiagnostics = await import('../overlays/companion-extension/vpn-diagnostics.mjs');
  const path = new URL('../website/jackyun-portal/companion-extension/background.js', import.meta.url);
  const source = (await readFile(path, 'utf8')).replace(/^\s*import\s[\s\S]*?;\s*/gm, '');
  const storage = {};
  const listeners = {};
  const listenerLists = {};
  let requests = 0;
  let fail = true;
  const event = name => ({
    addListener(fn) {
      if (!listenerLists[name]) listenerLists[name] = [];
      listenerLists[name].push(fn);
      listeners[name] = async (...args) => {
        let last;
        for (const handler of listenerLists[name]) {
          last = await handler(...args);
        }
        return last;
      };
    },
  });
  const id = 'extension-id';
  const chrome = {
    runtime: { id, getManifest: () => ({ version: '1.8.0' }), getURL: path => `chrome-extension://${id}/${path}`, onInstalled: event('installed'), onStartup: event('startup'), onMessage: event('message') },
    storage: {
      local: { async get(keys) { return Object.fromEntries(keys.filter(k => k in storage).map(k => [k, storage[k]])); }, async set(value) { Object.assign(storage, structuredClone(value)); }, async remove() {} },
      session: { async get() { return {}; }, async set() {}, async remove() {} },
    },
    tabs: { async query() { return []; } },
    alarms: { onAlarm: event('alarm'), create() {} },
  };
  const context = vm.createContext({
    ...adblockEngine,
    ...vpnDiagnostics,
    chrome, crypto: webcrypto, TextEncoder, URL, AbortSignal, setTimeout, clearTimeout, setInterval: () => 0, clearInterval: () => {},
    navigator: { userAgent: 'Chrome', platform: 'Mac' },
    btoa: value => Buffer.from(value, 'binary').toString('base64'),
    fetch: async (url, options) => {
      const target = String(url || '');
      if (target.endsWith('/seiue/bridge-status?source=companion')) {
        if (fail) throw new Error('connection refused');
        return new Response(JSON.stringify({ ok: true, connected: true, needsRenew: false, focus: { active: false, blockedRules: [], allowedRules: [] } }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (target.endsWith('/companion/overview')) {
        if (fail) throw new Error('connection refused');
        return new Response(JSON.stringify({ ok: true, online: true, notesCount: 5, localAi: { online: true, activeModel: 'qwen3' }, timetable: { state: 'free', todayCount: 2 } }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (target.endsWith('/companion/activity-sync')) {
        return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (target.endsWith('/companion/open-app')) {
        const body = JSON.parse(options.body);
        return new Response(JSON.stringify({ ok: true, mode: body.mode || 'main', path: body.path || '', preset: body.preset || '' }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (target.endsWith('/companion/clip')) {
        const body = JSON.parse(options.body);
        return new Response(JSON.stringify({ ok: true, note: { filename: '剪藏-test.md', title: body.title } }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      requests += 1;
      assert.equal(JSON.parse(options.body).helperBundle.token, 'test-token-only-12345');
      if (fail) throw new Error('connection refused');
      return new Response(JSON.stringify({ ok: true, result: { syncedLessons: 3 } }), { status: 200, headers: { 'content-type': 'application/json' } });
    },
  });
  vm.runInContext(source, context);
  const send = (message, sender) => new Promise(resolve => listeners.message(message, sender, resolve));
  const bundle = { version: 1, role: 'student', token: 'test-token-only-12345', reflectionId: 'student', schoolId: 'school', schoolSite: 'https://chalk-c3.seiue.com/' };
  const capture = { id, tab: { id: 4 }, url: 'https://chalk-c3.seiue.com/timetable' };
  const popup = { id, url: `chrome-extension://${id}/popup.html` };
  let response = await send({ type: 'SEIUE_TOKEN_CAPTURED', bundle }, capture);
  assert.equal(response.ok, true);
  assert.equal(response.result.synced, false);
  assert.equal(storage.seiueBridge.lastSyncOk, false);
  assert.equal(response.result.pendingBundle, undefined);
  response = await send({ type: 'POPUP_BOOTSTRAP' }, popup);
  assert.equal(response.ok, true, response.error);
  assert.equal(response.result.seiueBridge.pendingBundle, undefined);
  assert.equal(JSON.stringify(response.result.seiueBridge).includes(bundle.token), false);
  assert.equal((await send({ type: 'SEIUE_TOKEN_CAPTURED', bundle }, { id, tab: { id: 1 }, url: 'https://example.com/' })).ok, false);
  assert.equal((await send({ type: 'SEIUE_BRIDGE_SYNC_NOW' }, capture)).ok, false);
  fail = false;
  response = await send({ type: 'SEIUE_BRIDGE_SYNC_NOW' }, popup);
  assert.equal(response.result.syncedLessons, 3);
  assert.equal(response.result.lastSyncOk, true);
  response = await send({ type: 'SEIUE_TOKEN_CAPTURED', bundle }, capture);
  assert.equal(response.result.skippedDuplicate, true);
  assert.equal(requests, 2);
  assert.equal(JSON.stringify(response.result).includes(bundle.token), false);

  // Verify Desktop-first interoperability actions (open-app & clip)
  response = await send({ type: 'OPEN_DESKTOP_APP', payload: { mode: 'main', path: '/settings?section=ai' } }, popup);
  assert.equal(response.ok, true);
  assert.equal(response.result.path, '/settings?section=ai');
  response = await send({ type: 'CLIP_TO_DESKTOP', payload: { url: 'https://example.org/notes', title: 'Physics Notes', selection: 'F = ma' } }, popup);
  assert.equal(response.ok, true);
  assert.equal(response.result.clippedToDesktop, true);
  assert.equal(response.result.note.filename, '剪藏-test.md');

  fail = true;
  await send({ type: 'SEIUE_TOKEN_CAPTURED', bundle }, capture);
  // A forced sync can fail even when a recent automatic sync succeeded.
  response = await send({ type: 'SEIUE_BRIDGE_SYNC_NOW' }, popup);
  assert.equal(response.result.synced, false);
  fail = false;
  await listeners.alarm({ name: 'companion-sync' });
  assert.equal(storage.seiueBridge.lastSyncOk, true);
  assert.equal(requests, 4);
});

test('page hook captures student API requests and leaves unrelated traffic intact', async () => {
  const source = await readFile(new URL('../website/jackyun-portal/companion-extension/seiue-page-hook.js', import.meta.url), 'utf8');
  const messages = [];
  const calls = [];
  class Xhr {
    open(...args) { calls.push(['open', ...args]); }
    setRequestHeader(...args) { calls.push(['header', ...args]); }
    send(...args) { calls.push(['send', ...args]); }
  }
  const location = new URL('https://chalk-c3.seiue.com/student/weekly');
  const window = {
    fetch: async (...args) => { calls.push(['fetch', ...args]); return { ok: true }; },
    postMessage: (payload, origin) => messages.push({ payload, origin }),
  };
  const context = vm.createContext({ window, location, URL, Headers, Request, XMLHttpRequest: Xhr });
  vm.runInContext(source, context);
  const headers = { Authorization: 'Bearer test-token-only-12345', 'X-Reflection-Id': 'student', 'X-School-Id': 'school', 'X-Role': 'student' };
  await window.fetch('https://example.com/', { headers });
  assert.equal(messages.length, 0);
  await window.fetch('https://api.seiue.com/path', { headers });
  assert.equal(messages.length, 1);
  assert.equal(messages[0].payload.bundle.schoolSite, 'https://chalk-c3.seiue.com/');
  assert.equal(messages[0].origin, location.origin);
  await window.fetch('https://api.seiue.com/second', { headers });
  assert.equal(messages.length, 1);
  const xhr = new Xhr();
  xhr.open('GET', 'https://api.seiue.com/personals/other/path');
  xhr.setRequestHeader('Authorization', 'Bearer another-test-token-12345');
  xhr.setRequestHeader('X-School-Id', 'school');
  xhr.send();
  assert.equal(messages.length, 2);
  assert.equal(messages[1].payload.bundle.reflectionId, 'other');
  assert.equal(calls.filter(entry => entry[0] === 'fetch').length, 3);
});
