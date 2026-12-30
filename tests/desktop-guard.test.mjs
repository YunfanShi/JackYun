import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import http from 'node:http';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPackageFromDir } from '../src/package-store.mjs';

const guard = fileURLToPath(new URL('../src/desktop-guard.cjs', import.meta.url));
const secret = 'a'.repeat(64);

test('desktop server requires its session and rejects cross-origin requests', async () => {
  const reservation = createServer();
  await new Promise((resolve) => reservation.listen(0, '127.0.0.1', resolve));
  const port = reservation.address().port;
  await new Promise((resolve) => reservation.close(resolve));
  const dataDir = await mkdtemp(join(tmpdir(), 'guard-data-'));
  const child = spawn(process.execPath, ['--require', guard, '-e', "require('node:http').createServer((req,res)=>res.end('private')).listen(Number(process.env.PORT),'127.0.0.1')"], {
    env: { ...process.env, JACKYUN_DESKTOP_SECRET: secret, JACKYUN_DESKTOP_DATA_DIR: dataDir, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    const [output] = await Promise.race([once(child.stdout, 'data'), new Promise((_, reject) => setTimeout(() => reject(new Error('server startup timeout')), 5000))]);
    assert.match(String(output), /JACKYUN_DESKTOP_READY/);
    const base = `http://127.0.0.1:${port}`;
    assert.equal((await fetch(`${base}/api/data`)).status, 403);
    // Unauthenticated loopback health endpoints must return 200 for atomic updater probes,
    // while still rejecting cross-origin / cross-site / bad-host requests.
    for (const healthPath of ['/api/health', '/__desktop/v1/health']) {
      const hRes = await fetch(`${base}${healthPath}`);
      assert.equal(hRes.status, 200, `${healthPath} must be reachable without session cookie on loopback`);
      const hJson = await hRes.json();
      assert.equal(hJson.result.ok, true);
      assert.equal(hJson.result.bundleId, 'top.jackyun.desktop');
      assert.equal((await fetch(`${base}${healthPath}`, { headers: { origin: 'https://evil.example' } })).status, 403);
      assert.equal((await fetch(`${base}${healthPath}`, { headers: { 'sec-fetch-site': 'cross-site' } })).status, 403);
    }
    assert.equal((await fetch(`${base}/__desktop_bootstrap?token=wrong`, { redirect: 'manual' })).status, 403);
    const bootstrap = await fetch(`${base}/__desktop_bootstrap?token=${secret}`, { redirect: 'manual' });
    assert.equal(bootstrap.status, 303);
    assert.match(bootstrap.headers.get('set-cookie'), /HttpOnly; SameSite=Lax/);
    const cookie = bootstrap.headers.get('set-cookie').split(';')[0];
    assert.equal(await (await fetch(`${base}/api/data`, { headers: { cookie } })).text(), 'private');
    assert.equal((await fetch(`${base}/api/data`, { headers: { cookie, origin: 'https://evil.example' } })).status, 403);
    assert.equal((await fetch(`${base}/api/data`, { headers: { cookie, 'sec-fetch-site': 'cross-site' } })).status, 403);
    const badHost = await new Promise((resolve, reject) => { const req = http.get(`${base}/api/data`, { headers: { cookie, host: `localhost:${port}` } }, (response) => { response.resume(); resolve(response.statusCode); }); req.on('error', reject); });
    assert.equal(badHost, 403);
    assert.equal((await fetch(`${base}/api/data`, { headers: { cookie: `${cookie}; ${cookie}` } })).status, 403);
    const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==';
    const send = (body, headers = {}) => fetch(`${base}/__desktop/cue-images`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
    assert.equal((await send({ action: 'backup' })).status, 403);
    assert.equal((await send({ action: 'add', cueId: 'cue-1', dataUrl: image }, { cookie })).status, 200);
    const list = await (await send({ action: 'list', cueId: 'cue-1' }, { cookie })).json();
    assert.equal(list.result[0].dataUrl, image);
    const backup = await (await send({ action: 'backup' }, { cookie })).json();
    assert.equal(backup.result.images.length, 1);
    const raw = JSON.stringify({ schemaVersion: 1, cues: [{ id: 'c1', prompt: 'Question', subjectName: 'Math', unit: '1' }] });
    const saved = await (await send({ action: 'workspace-save', raw }, { cookie })).json();
    assert.equal(saved.result.cueCount, 1);
    const recovered = await (await send({ action: 'workspace-read', id: saved.result.id }, { cookie })).json();
    assert.equal(recovered.result, raw);

    // Packages API: gated by session cookie, supports install/list/uninstall and restart signal
    const sendPkg = (body, headers = {}) => fetch(`${base}/__desktop/packages`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
    assert.equal((await sendPkg({ action: 'list' })).status, 403);
    const beforeOverview = await (await sendPkg({ action: 'list' }, { cookie })).json();
    const beforeCount = beforeOverview.result.packages.length;
    const pkgSrc = join(dataDir, 'tmp-src');
    const pkgOut = join(dataDir, 'tmp-pkg');
    await mkdir(pkgSrc, { recursive: true });
    await writeFile(join(pkgSrc, 'entry.mjs'), 'export default 1;');
    await createPackageFromDir(pkgSrc, pkgOut, { id: 'sample-api', name: 'Sample API', version: '1.0.0', kind: 'module', entry: 'entry.mjs', minDesktopVersion: '0.1.0' });
    const installed = await (await sendPkg({ action: 'install', sourcePath: pkgOut }, { cookie })).json();
    assert.equal(installed.result.id, 'sample-api');
    const overview = await (await sendPkg({ action: 'list' }, { cookie })).json();
    assert.equal(overview.result.packages.length, beforeCount + 1);
    assert.ok(overview.result.packages.some((p) => p.id === 'sample-api'));
    assert.equal((await sendPkg({ action: 'uninstall', id: 'sample-api' }, { cookie })).status, 200);
    const afterOverview = await (await sendPkg({ action: 'list' }, { cookie })).json();
    assert.equal(afterOverview.result.packages.length, beforeCount);
    const restartSignal = once(child.stdout, 'data');
    assert.equal((await sendPkg({ action: 'restart-portal' }, { cookie })).status, 200);
    const [signalOut] = await Promise.race([restartSignal, new Promise((_, reject) => setTimeout(() => reject(new Error('restart signal timeout')), 2000))]);
    assert.match(String(signalOut), /JACKYUN_DESKTOP_RESTART_PORTAL/);
  } finally { child.kill(); await once(child, 'exit'); await rm(dataDir, { recursive: true, force: true }); }
});
