import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

test('desktop report proxy discovers and calls an OpenAI-compatible local model without an account or API key', async () => {
  let requestBody;
  const model = http.createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/v1/models') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ data: [{ id: 'report-test-model', state: 'loaded', type: 'llm' }] }));
    }
    if (req.method === 'POST' && req.url === '/v1/chat/completions') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      requestBody = JSON.parse(Buffer.concat(chunks).toString());
      assert.equal(req.headers.authorization, undefined);
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '依据记录生成的本地报告' } }] }));
    }
    res.writeHead(404); res.end();
  });
  const dataDir = await mkdtemp(join(tmpdir(), 'jackyun-offline-report-'));
  let child;
  try {
    model.listen(0, '127.0.0.1'); await once(model, 'listening');
    const reserve = http.createServer(); reserve.listen(0, '127.0.0.1'); await once(reserve, 'listening');
    const port = reserve.address().port;
    await new Promise(resolve => reserve.close(resolve));
    const guard = fileURLToPath(new URL('../src/desktop-guard.cjs', import.meta.url));
    const secret = 'd'.repeat(64);
    child = spawn(process.execPath, ['--require', guard, '-e', "require('node:http').createServer((req,res)=>res.end('unexpected')).listen(Number(process.env.PORT),'127.0.0.1')"], {
      env: { ...process.env, JACKYUN_DESKTOP_SECRET: secret, JACKYUN_DESKTOP_DATA_DIR: dataDir, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    const [ready] = await Promise.race([once(child.stdout, 'data'), new Promise((_, reject) => setTimeout(() => reject(new Error('desktop startup timed out')), 8000))]);
    assert.match(String(ready), /JACKYUN_DESKTOP_READY/);
    const base = `http://127.0.0.1:${port}`;
    const bootstrap = await fetch(`${base}/__desktop_bootstrap?token=${secret}`, { redirect: 'manual' });
    const cookie = bootstrap.headers.get('set-cookie').split(';')[0];
    const response = await fetch(`${base}/api/llm-proxy`, {
      method: 'POST', headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ port: model.address().port, feature: 'chat', stream: false, messages: [{ role: 'user', content: '根据本地学习记录生成报告' }] }),
    });
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.choices[0].message.content, '依据记录生成的本地报告');
    assert.equal(requestBody.model, 'report-test-model');
  } finally {
    if (child) { child.kill(); await once(child, 'exit'); }
    model.closeAllConnections(); model.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('report request with no model field automatically selects a discovered local model', async () => {
  let body;
  const model = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    body = JSON.parse(Buffer.concat(chunks).toString());
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '已生成报告' } }] }));
  });
  const dataDir = await mkdtemp(join(tmpdir(), 'jackyun-auto-report-'));
  let child;
  try {
    model.listen(0, '127.0.0.1'); await once(model, 'listening');
    const reserve = http.createServer(); reserve.listen(0, '127.0.0.1'); await once(reserve, 'listening');
    const port = reserve.address().port;
    await new Promise(resolve => reserve.close(resolve));
    const bridge = fileURLToPath(new URL('../src/local-ai-bridge.cjs', import.meta.url));
    const guard = fileURLToPath(new URL('../src/desktop-guard.cjs', import.meta.url));
    const { writeFile } = await import('node:fs/promises');
    const shim = join(dataDir, 'discovery-shim.cjs');
    await writeFile(shim, `const bridge = require(${JSON.stringify(bridge)}); bridge.discoverLocalAi = async () => ({ servers: [{ online: true, port: ${model.address().port}, protocol: 'openai', name: 'test', models: ['auto-model'] }] });`);
    const secret = 'e'.repeat(64);
    child = spawn(process.execPath, ['--require', shim, '--require', guard, '-e', "require('node:http').createServer((req,res)=>res.end('unexpected')).listen(Number(process.env.PORT),'127.0.0.1')"], {
      env: { ...process.env, JACKYUN_DESKTOP_SECRET: secret, JACKYUN_DESKTOP_DATA_DIR: dataDir, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    const [ready] = await Promise.race([once(child.stdout, 'data'), new Promise((_, reject) => setTimeout(() => reject(new Error('desktop startup timed out')), 8000))]);
    assert.match(String(ready), /JACKYUN_DESKTOP_READY/);
    const base = `http://127.0.0.1:${port}`;
    const bootstrap = await fetch(`${base}/__desktop_bootstrap?token=${secret}`, { redirect: 'manual' });
    const cookie = bootstrap.headers.get('set-cookie').split(';')[0];
    const response = await fetch(`${base}/api/llm-proxy`, {
      method: 'POST', headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ feature: 'chat', stream: false, messages: [{ role: 'user', content: '样本：练习 1 次' }] }),
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).choices[0].message.content, '已生成报告');
    assert.equal(body.model, 'auto-model');
  } finally {
    if (child) { child.kill(); await once(child, 'exit'); }
    model.closeAllConnections(); model.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});
