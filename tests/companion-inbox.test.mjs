import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { handleInbox, exportInbox } = require('../src/companion-inbox.cjs');
const { exportUnifiedBackup, previewUnifiedImport, applyUnifiedImport } = require('../src/unified-backup.cjs');
const extension = `chrome-extension://${'a'.repeat(32)}`;
const clip = {
  id: '4065282c-f8ef-48e8-9e26-74cccf72abf1',
  title: 'Study image',
  url: 'https://example.org/notes',
  selection: 'Example question',
  image: { type: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==' },
};

async function call(dir, path, { desktop = false, method = 'GET', key, body, origin = desktop ? 'http://127.0.0.1:45817' : extension } = {}) {
  const request = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
  request.method = method;
  request.headers = key ? { 'x-jackyun-pairing': key } : {};
  let status, data;
  await handleInbox(request, {
    writeHead(value) { status = value; },
    end(value) { if (value) data = JSON.parse(value); },
  }, { dir, origin, desktop, path });
  return { status, data };
}

test('paired extension retries one image clip without a duplicate and unified restore preserves it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jack-inbox-'));
  const restored = mkdtempSync(join(tmpdir(), 'jack-inbox-restored-'));
  try {
    assert.equal((await call(dir, 'hello')).data.protocol, 1);
    assert.equal((await call(dir, 'clips', { method: 'POST', body: clip })).status, 401);
    const { key } = (await call(dir, 'pairing', { desktop: true })).data;
    const first = await call(dir, 'clips', { method: 'POST', key, body: clip });
    assert.equal(first.status, 200);
    assert.deepEqual((await call(dir, 'clips', { method: 'POST', key, body: clip })).data, first.data);
    assert.equal((await call(dir, 'clips', { method: 'POST', key, body: clip, origin: 'https://example.org' })).status, 403);
    const { items } = (await call(dir, 'items', { desktop: true })).data;
    assert.equal(items.length, 1);
    assert.equal(items[0].hasImage, true);
    assert.equal(items[0].image, undefined);
    assert.deepEqual((await call(dir, `items/${clip.id}`, { desktop: true })).data.item.image, clip.image);
    const archive = exportUnifiedBackup(dir);
    assert.equal(previewUnifiedImport(restored, archive).valid, true);
    assert.deepEqual(exportInbox(restored), []);
    applyUnifiedImport(restored, archive, '');
    assert.deepEqual(exportInbox(restored), exportInbox(dir));
    await call(dir, 'pairing', { method: 'POST', desktop: true });
    assert.equal((await call(dir, 'clips', { method: 'POST', key, body: clip })).status, 401);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(restored, { recursive: true, force: true });
  }
});

test('Companion persists an offline clip across worker restarts and resends its original ID', async () => {
  const { readFile } = await import('node:fs/promises');
  const { runInNewContext } = await import('node:vm');
  const { webcrypto } = await import('node:crypto');
  const adblockEngine = await import('../overlays/companion-extension/adblock-engine.mjs');
  const vpnDiagnostics = await import('../overlays/companion-extension/vpn-diagnostics.mjs');
  const script = (await readFile(new URL('../overlays/companion-extension/background.js', import.meta.url), 'utf8')).replace(/^\s*import\s[\s\S]*?;\s*/gm, '');
  const dir = mkdtempSync(join(tmpdir(), 'jack-inbox-worker-'));
  const storage = {};
  let online = false;
  const id = 'a'.repeat(32);
  const popup = { id, url: `${extension}/popup.html` };
  function startWorker() {
    let listener;
    const noopEvent = { addListener() {} };
    const chrome = {
      runtime: { id, getManifest: () => ({ version: '2.1.0' }), getURL: path => `${extension}/${path}`, onInstalled: noopEvent, onStartup: noopEvent, onMessage: { addListener(fn) { listener = fn; } } },
      storage: { local: {
        get: async keys => structuredClone(Object.fromEntries(keys.map(key => [key, storage[key]]))),
        set: async values => Object.assign(storage, structuredClone(values)),
        getBytesInUse: async () => Buffer.byteLength(JSON.stringify(storage)),
      } },
      alarms: { onAlarm: noopEvent },
      tabs: { onActivated: noopEvent, onUpdated: noopEvent, onRemoved: noopEvent },
      idle: { onStateChanged: noopEvent },
    };
    runInNewContext(script, { ...adblockEngine, ...vpnDiagnostics, chrome, URL, crypto: webcrypto, AbortSignal, TextEncoder, setTimeout, clearTimeout, setInterval: () => 0, clearInterval: () => {}, navigator: { userAgent: 'Chrome', platform: 'Mac' },
      fetch: async (url, options = {}) => {
        if (!online) throw new TypeError('connection refused');
        const path = new URL(url).pathname.split('/').at(-1);
        const { status, data } = await call(dir, path, { method: options.method || 'GET', key: options.headers?.['X-JackYun-Pairing'], body: options.body && JSON.parse(options.body) });
        return { status, ok: status < 400, json: async () => data };
      },
    });
    return message => new Promise(resolve => listener(message, popup, resolve));
  }
  try {
    const { key } = (await call(dir, 'pairing', { desktop: true })).data;
    const firstWorker = startWorker();
    await firstWorker({ type: 'INBOX_PAIR', key });
    const queued = await firstWorker({ type: 'INBOX_CAPTURE', clip });
    assert.equal(queued.ok, true, queued.error);
    assert.equal(queued.result.items[0].status, 'queued');
    const originalId = queued.result.items[0].id;
    online = true;
    const secondWorker = startWorker();
    const sent = await secondWorker({ type: 'INBOX_SYNC' });
    assert.equal(sent.result.items[0].status, 'sent');
    assert.equal(sent.result.items[0].id, originalId);
    await secondWorker({ type: 'INBOX_SYNC' });
    assert.deepEqual(exportInbox(dir).map(item => [item.id, item.url, item.image]), [[originalId, clip.url, clip.image]]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
