import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import http from 'node:http';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

const guard = fileURLToPath(new URL('../src/desktop-guard.cjs', import.meta.url));
const secret = 'a'.repeat(64);

test('desktop server requires its session and rejects cross-origin requests', async () => {
  const reservation = createServer();
  await new Promise((resolve) => reservation.listen(0, '127.0.0.1', resolve));
  const port = reservation.address().port;
  await new Promise((resolve) => reservation.close(resolve));
  const child = spawn(process.execPath, ['--require', guard, '-e', "require('node:http').createServer((req,res)=>res.end('private')).listen(Number(process.env.PORT),'127.0.0.1')"], {
    env: { ...process.env, JACKYUN_DESKTOP_SECRET: secret, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    const [output] = await Promise.race([once(child.stdout, 'data'), new Promise((_, reject) => setTimeout(() => reject(new Error('server startup timeout')), 5000))]);
    assert.match(String(output), /JACKYUN_DESKTOP_READY/);
    const base = `http://127.0.0.1:${port}`;
    assert.equal((await fetch(`${base}/api/data`)).status, 403);
    assert.equal((await fetch(`${base}/__desktop_bootstrap?token=wrong`, { redirect: 'manual' })).status, 403);
    const bootstrap = await fetch(`${base}/__desktop_bootstrap?token=${secret}`, { redirect: 'manual' });
    assert.equal(bootstrap.status, 303);
    assert.match(bootstrap.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
    const cookie = bootstrap.headers.get('set-cookie').split(';')[0];
    assert.equal(await (await fetch(`${base}/api/data`, { headers: { cookie } })).text(), 'private');
    assert.equal((await fetch(`${base}/api/data`, { headers: { cookie, origin: 'https://evil.example' } })).status, 403);
    const badHost = await new Promise((resolve, reject) => { const req = http.get(`${base}/api/data`, { headers: { cookie, host: `localhost:${port}` } }, (response) => { response.resume(); resolve(response.statusCode); }); req.on('error', reject); });
    assert.equal(badHost, 403);
    assert.equal((await fetch(`${base}/api/data`, { headers: { cookie: `${cookie}; ${cookie}` } })).status, 403);
  } finally { child.kill(); }
});
