import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createLanHostGateway, isRemotePathBlocked } = require('../src/lan-host-gateway.cjs');

/**
 * In-process HTTP request/response harness for deterministic gateway testing
 * without requiring TCP loopback connect permissions.
 */
function invokeHandler(handlerFn, { method = 'GET', url = '/', headers = {}, body = null, remoteAddress = '192.168.1.55' } = {}) {
  return new Promise((resolve, reject) => {
    const req = new PassThrough();
    req.method = method;
    req.url = url;
    req.headers = { host: '127.0.0.1:45820', ...headers };
    req.socket = { remoteAddress };

    const res = new PassThrough();
    const resHeaders = {};
    const chunks = [];
    res.statusCode = 200;
    res.headersSent = false;
    res.setHeader = (k, v) => {
      resHeaders[String(k).toLowerCase()] = v;
    };
    res.getHeader = (k) => resHeaders[String(k).toLowerCase()];
    res.writeHead = (status, hdrs = {}) => {
      res.statusCode = status;
      res.headersSent = true;
      for (const [k, v] of Object.entries(hdrs)) {
        resHeaders[String(k).toLowerCase()] = v;
      }
      return res;
    };
    res.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
    res.on('end', () => {
      const buf = Buffer.concat(chunks);
      resolve({
        status: res.statusCode,
        headers: resHeaders,
        buffer: buf,
        text: buf.toString('utf8'),
        json() {
          return JSON.parse(buf.toString('utf8'));
        },
      });
    });

    Promise.resolve(handlerFn(req, res)).catch(reject);

    if (body !== null && body !== undefined) {
      req.end(Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8'));
    } else {
      req.end();
    }
  });
}

function attachSseCollector(gateway) {
  const req = new PassThrough();
  req.method = 'GET';
  req.url = '/__desktop/v1/drop/events';
  req.headers = { host: '127.0.0.1:45817' };

  const events = [];
  const res = new PassThrough();
  res.headersSent = false;
  res.writeHead = () => {
    res.headersSent = true;
    return res;
  };
  res.on('data', (chunk) => {
    const raw = chunk.toString('utf8');
    for (const block of raw.split('\n\n')) {
      const trimmed = block.trim();
      if (!trimmed || trimmed.startsWith(':')) continue;
      let event = 'message';
      let data = '';
      for (const line of trimmed.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) data += line.slice(5).trim();
      }
      if (data) {
        try {
          events.push({ event, data: JSON.parse(data) });
        } catch {
          events.push({ event, data });
        }
      }
    }
  });

  gateway.handleDesktopDropApi(req, res, new URL('http://127.0.0.1:45817/__desktop/v1/drop/events'));
  return {
    events,
    close() {
      req.emit('close');
      res.emit('close');
    },
  };
}

async function createTestContext() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jy-airdrop-test-'));
  const notifications = [];
  const gw = createLanHostGateway({
    upstreamPort: 45817,
    desktopSecret: 'a'.repeat(64),
    version: '0.6.7',
    hostName: 'Jacks-MacBook-Pro',
    enableBonjour: false,
    enableNotifications: false,
    notifyHook: (n) => notifications.push(n),
    sessionsPath: path.join(tmpDir, 'sessions.json'),
    dropDir: path.join(tmpDir, 'drop'),
    scanDir: path.join(tmpDir, 'scans'),
    dropHistoryPath: path.join(tmpDir, 'drop-history.json'),
    tlsConfig: null,
    listenHost: '127.0.0.1',
  });
  await gw.start({ port: 0, customPin: '654321' });
  const loginRes = await invokeHandler(gw.handleRequest, {
    method: 'POST',
    url: '/__lan_login',
    headers: { 'content-type': 'application/json', 'user-agent': 'JackYunAndroid/0.6.7' },
    body: JSON.stringify({ pin: '654321' }),
  });
  assert.equal(loginRes.status, 200);
  const cookie = String(loginRes.headers['set-cookie'] || '').split(';')[0];
  assert.ok(cookie.startsWith('jackyun_lan_session='));

  return {
    tmpDir,
    gw,
    cookie,
    notifications,
    async cleanup() {
      await gw.stop();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

test('GET /__lan_ping returns rich commercial discovery metadata for Android auto-discovery', async () => {
  const ctx = await createTestContext();
  try {
    const res = await invokeHandler(ctx.gw.handleRequest, { method: 'GET', url: '/__lan_ping' });
    assert.equal(res.status, 200);
    const body = res.json();
    assert.equal(body.ok, true);
    assert.equal(body.service, 'jackyun-lan');
    assert.equal(body.hostName, 'Jacks-MacBook-Pro');
    assert.equal(body.appVersion, '0.6.7');
    assert.equal(body.version, '0.6.7');
    assert.equal(typeof body.lanIp, 'string');
    assert.equal(typeof body.lanPort, 'number');
    assert.ok(body.lanPort > 0);
    assert.equal(body.port, body.lanPort);
    assert.deepEqual(body.features, ['sync', 'scanner', 'airdrop', 'clipboard']);
    assert.equal(body.pairingRequired, true);
    assert.equal(body.requiresPin, true);
  } finally {
    await ctx.cleanup();
  }
});

test('Android -> Mac POST /__lan/drop/upload supports JSON/base64, multipart, text, persistence, notification, and SSE', async () => {
  const ctx = await createTestContext();
  const sse = attachSseCollector(ctx.gw);
  try {
    // Unauthenticated must be 401
    const unauth = await invokeHandler(ctx.gw.handleRequest, {
      method: 'POST',
      url: '/__lan/drop/upload',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'hello' }),
    });
    assert.equal(unauth.status, 401);

    // 1. JSON base64 file upload
    const pdfBytes = Buffer.from('%PDF-1.4\nhello-airdrop\n%%EOF', 'utf8');
    const upRes = await invokeHandler(ctx.gw.handleRequest, {
      method: 'POST',
      url: '/__lan/drop/upload',
      headers: { cookie: ctx.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({
        name: '../math_notes?.pdf',
        mime: 'application/pdf',
        base64: pdfBytes.toString('base64'),
        deviceName: 'Xiaomi Pad 6',
      }),
    });
    assert.equal(upRes.status, 200);
    const upJson = upRes.json();
    assert.equal(upJson.ok, true);
    assert.equal(upJson.item.kind, 'file');
    assert.equal(upJson.item.direction, 'android-to-mac');
    assert.equal(upJson.item.name, 'math_notes_.pdf');
    assert.equal(upJson.item.sizeBytes, pdfBytes.length);
    assert.equal(upJson.item.deviceName, 'Xiaomi Pad 6');

    // 2. Multipart/form-data file upload
    const boundary = '----JackYunDropTestBoundary';
    const mpBody = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="deviceName"\r\n\r\nPixel 9\r\n`),
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="photo.png"\r\nContent-Type: image/png\r\n\r\n`),
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const mpRes = await invokeHandler(ctx.gw.handleRequest, {
      method: 'POST',
      url: '/__lan/drop/upload',
      headers: { cookie: ctx.cookie, 'content-type': `multipart/form-data; boundary=${boundary}` },
      body: mpBody,
    });
    assert.equal(mpRes.status, 200);
    const mpJson = mpRes.json();
    assert.equal(mpJson.item.kind, 'image');
    assert.equal(mpJson.item.name, 'photo.png');
    assert.equal(mpJson.item.deviceName, 'Pixel 9');

    // 3. Clipboard text upload
    const txtRes = await invokeHandler(ctx.gw.handleRequest, {
      method: 'POST',
      url: '/__lan/drop/upload',
      headers: { cookie: ctx.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'https://jackyun.top/study', deviceName: 'Android Phone' }),
    });
    assert.equal(txtRes.status, 200);
    assert.equal(txtRes.json().item.kind, 'text');

    // Verify Desktop recent list + saved file on disk
    const recentRes = await invokeHandler(
      (req, res) => ctx.gw.handleDesktopDropApi(req, res, new URL('http://127.0.0.1:45817/__desktop/v1/drop/recent')),
      { method: 'GET', url: '/__desktop/v1/drop/recent' },
    );
    assert.equal(recentRes.status, 200);
    const recentItems = recentRes.json().items;
    assert.equal(recentItems.length, 3);
    const pdfRecord = recentItems.find((i) => i.name === 'math_notes_.pdf');
    assert.ok(pdfRecord && fs.existsSync(pdfRecord.savedPath));
    assert.deepEqual(fs.readFileSync(pdfRecord.savedPath), pdfBytes);

    // Verify persisted drop history file on disk
    const historyDisk = JSON.parse(fs.readFileSync(path.join(ctx.tmpDir, 'drop-history.json'), 'utf8'));
    assert.equal(historyDisk.items.length, 3);

    // Verify macOS notifications fired & SSE drop:incoming emitted
    assert.equal(ctx.notifications.length, 3);
    assert.equal(ctx.notifications[0].title, 'JackYun 隔空投送');
    assert.match(ctx.notifications[0].message, /math_notes_\.pdf/);
    const incomingEvents = sse.events.filter((e) => e.event === 'drop:incoming');
    assert.equal(incomingEvents.length, 3);
    assert.equal(incomingEvents[0].data.name, 'math_notes_.pdf');
  } finally {
    sse.close();
    await ctx.cleanup();
  }
});

test('Mac -> Android drop outbox -> GET /__lan/drop/inbox -> GET /__lan/drop/file/:id -> POST /__lan/drop/ack', async () => {
  const ctx = await createTestContext();
  try {
    // Remote LAN must be blocked from Mac-local /__desktop/v1/drop/*
    assert.equal(isRemotePathBlocked('/__desktop/v1/drop/send'), true);
    const remoteBlocked = await invokeHandler(
      (req, res) => ctx.gw.handleDesktopDropApi(req, res, new URL('http://127.0.0.1:45817/__desktop/v1/drop/send')),
      { method: 'POST', url: '/__desktop/v1/drop/send', headers: { 'x-jackyun-remote-lan': '1' }, body: '{}' },
    );
    assert.equal(remoteBlocked.status, 403);

    // Mac sends a file + a clipboard text to Android
    const filePayload = Buffer.from('physics-formula-sheet-content', 'utf8');
    const sendFileRes = await invokeHandler(
      (req, res) => ctx.gw.handleDesktopDropApi(req, res, new URL('http://127.0.0.1:45817/__desktop/v1/drop/send')),
      {
        method: 'POST',
        url: '/__desktop/v1/drop/send',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: 'formulas.txt',
          mime: 'text/plain',
          base64: filePayload.toString('base64'),
        }),
      },
    );
    assert.equal(sendFileRes.status, 200);
    const sentFile = sendFileRes.json().item;
    assert.equal(sentFile.direction, 'mac-to-android');

    const sendTextRes = await invokeHandler(
      (req, res) => ctx.gw.handleDesktopDropApi(req, res, new URL('http://127.0.0.1:45817/__desktop/v1/drop/send')),
      {
        method: 'POST',
        url: '/__desktop/v1/drop/send',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text: '记得今晚复习物理力学' }),
      },
    );
    assert.equal(sendTextRes.status, 200);
    const sentText = sendTextRes.json().item;

    // Android polls GET /__lan/drop/inbox
    const inboxRes = await invokeHandler(ctx.gw.handleRequest, {
      method: 'GET',
      url: '/__lan/drop/inbox',
      headers: { cookie: ctx.cookie },
    });
    assert.equal(inboxRes.status, 200);
    const inboxItems = inboxRes.json().items;
    assert.equal(inboxItems.length, 2);
    const fileInboxItem = inboxItems.find((i) => i.id === sentFile.id);
    assert.ok(fileInboxItem);
    assert.equal(fileInboxItem.downloadUrl, `/__lan/drop/file/${encodeURIComponent(sentFile.id)}`);
    assert.equal(fileInboxItem.savedPath, undefined); // Never leak Mac absolute path to remote LAN

    // Android downloads via GET /__lan/drop/file/:id
    const dlRes = await invokeHandler(ctx.gw.handleRequest, {
      method: 'GET',
      url: fileInboxItem.downloadUrl,
      headers: { cookie: ctx.cookie },
    });
    assert.equal(dlRes.status, 200);
    assert.deepEqual(dlRes.buffer, filePayload);

    // Android acknowledges via POST /__lan/drop/ack
    const ackRes = await invokeHandler(ctx.gw.handleRequest, {
      method: 'POST',
      url: '/__lan/drop/ack',
      headers: { cookie: ctx.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ ids: [sentFile.id, sentText.id] }),
    });
    assert.equal(ackRes.status, 200);
    assert.deepEqual(ackRes.json().ackedIds.sort(), [sentFile.id, sentText.id].sort());

    // Inbox is now empty by default, but includeAcked=1 still returns them
    const emptyInbox = await invokeHandler(ctx.gw.handleRequest, {
      method: 'GET',
      url: '/__lan/drop/inbox',
      headers: { cookie: ctx.cookie },
    });
    assert.equal(emptyInbox.json().items.length, 0);

    const allInbox = await invokeHandler(ctx.gw.handleRequest, {
      method: 'GET',
      url: '/__lan/drop/inbox?includeAcked=1',
      headers: { cookie: ctx.cookie },
    });
    assert.equal(allInbox.json().items.length, 2);
  } finally {
    await ctx.cleanup();
  }
});

test('Android -> Mac POST /__lan/scan/upload syncs multi-page scan, writes manifest, notifies macOS, and emits SSE scan:incoming', async () => {
  const ctx = await createTestContext();
  const sse = attachSseCollector(ctx.gw);
  try {
    const page1 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
    const page2 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const scanRes = await invokeHandler(ctx.gw.handleRequest, {
      method: 'POST',
      url: '/__lan/scan/upload',
      headers: { cookie: ctx.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({
        title: '高二数学期中试卷',
        subject: '数学',
        deviceName: 'OnePlus 12',
        pages: [
          { dataUrl: `data:image/jpeg;base64,${page1.toString('base64')}`, width: 1200, height: 1600 },
          { dataUrl: `data:image/png;base64,${page2.toString('base64')}`, width: 1200, height: 1600 },
        ],
      }),
    });
    assert.equal(scanRes.status, 200);
    const { ok, scan } = scanRes.json();
    assert.equal(ok, true);
    assert.equal(scan.title, '高二数学期中试卷');
    assert.equal(scan.subject, '数学');
    assert.equal(scan.deviceName, 'OnePlus 12');
    assert.equal(scan.pageCount, 2);
    assert.equal(scan.pages.length, 2);
    assert.equal(scan.pages[0].fileName, 'page-01.jpg');
    assert.equal(scan.pages[1].fileName, 'page-02.png');

    // Verify scan directory & manifest.json persisted on disk
    const recent = ctx.gw.getRecentDrops({ limit: 5 });
    const scanRec = recent.find((item) => item.id === scan.id);
    assert.ok(scanRec);
    assert.equal(scanRec.kind, 'scan');
    assert.ok(fs.existsSync(path.join(scanRec.scanDir, 'manifest.json')));
    assert.deepEqual(fs.readFileSync(path.join(scanRec.scanDir, 'page-01.jpg')), page1);
    assert.deepEqual(fs.readFileSync(path.join(scanRec.scanDir, 'page-02.png')), page2);

    // Verify macOS notification & SSE scan:incoming event
    assert.equal(ctx.notifications.length, 1);
    assert.equal(ctx.notifications[0].title, 'JackYun 扫描同步');
    assert.match(ctx.notifications[0].message, /收到来自 OnePlus 12 的扫描件：高二数学期中试卷（2 页）/);
    const scanEvents = sse.events.filter((e) => e.event === 'scan:incoming');
    assert.equal(scanEvents.length, 1);
    assert.equal(scanEvents[0].data.pageCount, 2);

    // Verify GET /__lan/scan/recent
    const recentScansRes = await invokeHandler(ctx.gw.handleRequest, {
      method: 'GET',
      url: '/__lan/scan/recent',
      headers: { cookie: ctx.cookie },
    });
    assert.equal(recentScansRes.status, 200);
    assert.equal(recentScansRes.json().scans.length, 1);
  } finally {
    sse.close();
    await ctx.cleanup();
  }
});

test('Mac <-> Android Live Desk Companion snapshot & safe remote-control actions', async () => {
  const {
    buildLiveDeskSnapshot,
    executeRemoteControl,
    parsePmsetBattery,
    parseOsascriptVolume,
  } = require('../src/lan-desk-companion.cjs');
  const { openLearningDb } = require('../src/learning-db.cjs');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jackyun-desk-companion-'));
  try {
    assert.deepEqual(parsePmsetBattery('Now drawing from \'AC Power\'\n -InternalBattery-0\t88%; charging; 0:42 remaining'), {
      pct: 88,
      charging: true,
      powerSource: 'ac',
    });
    assert.deepEqual(parseOsascriptVolume('64, false'), { pct: 64, muted: false });

    const today = new Date().toISOString().slice(0, 10);
    const ldb = openLearningDb(tmpDir);
    const createdList = ldb.createManualTasks([{
      title: '纯数 P1 刷题 #2',
      date: today,
      dueDate: today,
      durationMinutes: 45,
      priority: 1,
      courseName: 'Pure Math',
    }]);
    const created = Array.isArray(createdList) ? createdList[0] : createdList?.created?.[0];
    ldb.close();

    // Start task via remote control & verify it becomes nowDoing Hero
    const startRes = await executeRemoteControl('task-start', { id: created.id }, { dataDir: tmpDir });
    assert.equal(startRes.ok, true);

    const snap = buildLiveDeskSnapshot({
      dataDir: tmpDir,
      hostName: 'Denia',
      version: '0.6.8',
      includeVitals: false,
      lyricsProvider: () => ({ active: true, playing: true, title: 'Moonlight', artist: 'Debussy', currentLine: 'Calm piano' }),
    });
    assert.equal(snap.ok, true);
    assert.equal(snap.nowDoing.kind, 'task');
    assert.equal(snap.nowDoing.title, '纯数 P1 刷题 #2');
    assert.equal(snap.tasks.total, 1);
    assert.equal(snap.music.title, 'Moonlight');

    // Toggle task done via remote control
    const doneRes = await executeRemoteControl('task-toggle', { id: created.id, done: true }, { dataDir: tmpDir });
    assert.equal(doneRes.ok, true);

    // Whitelisted mac-navigate succeeds, non-whitelisted path rejected
    const navCalls = [];
    const navOk = await executeRemoteControl('mac-navigate', { path: '/ai' }, { windowFocusFn: (p) => navCalls.push(p) });
    assert.equal(navOk.ok, true);
    assert.deepEqual(navCalls, ['/ai']);
    const navBad = await executeRemoteControl('mac-navigate', { path: '/etc/passwd' }, { windowFocusFn: (p) => navCalls.push(p) });
    assert.equal(navBad.ok, false);

    // Unknown action rejected
    const badAct = await executeRemoteControl('rm-rf-everything', {});
    assert.equal(badAct.ok, false);

    // Clipboard push & media playback runner
    let pushed = '';
    const clipRes = await executeRemoteControl('clipboard-push', { text: 'F = ma' }, {
      execFileImpl: () => '',
      onClipboardPushed: (t) => { pushed = t; },
    });
    assert.equal(clipRes.ok, true);
    assert.equal(pushed, 'F = ma');

    const mediaCmds = [];
    const mediaRes = await executeRemoteControl('media-play-pause', {}, {
      playbackRunner: (cmd) => { mediaCmds.push(cmd); return 'ok'; },
    });
    assert.equal(mediaRes.ok, true);
    assert.deepEqual(mediaCmds, ['toggle']);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
