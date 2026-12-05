import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const desktop = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { createSidecarManager } = require(join(desktop, 'src/sidecar-runtime.cjs'));
const { discoverLocalAi, chatLocalAi } = require(join(desktop, 'src/local-ai-bridge.cjs'));

test('polyglot sidecar manager spawns python3 backend, proxies JSON, and cleans up', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'jackyun-sidecar-'));
  const manager = createSidecarManager();
  try {
    const pkgDir = join(desktop, 'examples/python-study-engine');
    const rec = await manager.ensureStarted({
      moduleId: 'python-study-engine',
      packageDir: pkgDir,
      backend: { runtime: 'python3', entry: 'backend/server.py', healthPath: '/health' },
      dataDir,
    });
    assert.ok(rec.port > 0);
    assert.equal(manager.status('python-study-engine').running, true);

    const infoRes = await manager.proxyRequest(rec, { method: 'GET', targetPath: '/info' });
    assert.equal(infoRes.status, 200);
    const info = JSON.parse(infoRes.body.toString('utf8'));
    assert.equal(info.runtime, 'python3');
    assert.ok(info.pid > 0);

    const sm2Body = Buffer.from(
      JSON.stringify({ quality: 5, repetitions: 2, easeFactor: 2.5, intervalDays: 6 }),
      'utf8',
    );
    const sm2Res = await manager.proxyRequest(rec, {
      method: 'POST',
      targetPath: '/sm2',
      headers: { 'content-type': 'application/json' },
      bodyBuf: sm2Body,
    });
    assert.equal(sm2Res.status, 200);
    const sm2 = JSON.parse(sm2Res.body.toString('utf8'));
    assert.equal(sm2.repetitions, 3);
    assert.equal(sm2.intervalDays, 15);

    assert.equal(manager.stop('python-study-engine'), true);
    assert.equal(manager.status('python-study-engine').running, false);
  } finally {
    manager.stopAll();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('local AI bridge discovers custom OpenAI-compatible server and chats without CORS', async () => {
  const mockServer = http.createServer((req, res) => {
    if (req.url === '/v1/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'qwen2.5-7b-local' }] }));
      return;
    }
    if (req.url === '/v1/chat/completions' && req.method === 'POST') {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            model: body.model,
            choices: [{ message: { role: 'assistant', content: `ECHO:${body.messages.at(-1).content}` } }],
          }),
        );
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((r) => mockServer.listen(0, '127.0.0.1', r));
  const { port } = mockServer.address();
  try {
    const discovered = await discoverLocalAi(port);
    const custom = discovered.servers.find((s) => s.port === port);
    assert.ok(custom);
    assert.equal(custom.online, true);
    assert.deepEqual(custom.models, ['qwen2.5-7b-local']);

    const reply = await chatLocalAi({
      port,
      protocol: 'openai',
      model: 'qwen2.5-7b-local',
      messages: [{ role: 'user', content: 'Hello local LLM' }],
    });
    assert.equal(reply.content, 'ECHO:Hello local LLM');
    assert.equal(reply.model, 'qwen2.5-7b-local');
  } finally {
    await new Promise((r) => mockServer.close(r));
  }
});
