import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { handleSttApi } = require('../src/stt-api.cjs');

test('Whisper proxy streams bytes before download finishes and caches the complete file', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jackyun-whisper-test-'));
  const previousDir = process.env.JACKYUN_DESKTOP_DATA_DIR;
  process.env.JACKYUN_DESKTOP_DATA_DIR = dir;
  const originalFetch = globalThis.fetch;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  globalThis.fetch = async () => new Response(new ReadableStream({
    async start(controller) {
      controller.enqueue(new Uint8Array([1, 2, 3]));
      await gate;
      controller.enqueue(new Uint8Array([4, 5, 6]));
      controller.close();
    },
  }), { headers: { 'content-length': '6' } });
  const server = http.createServer((req, res) => handleSttApi(req, res, new URL(req.url, 'http://localhost')));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}/__desktop/v1/stt/hf/test/model/resolve/main/test.bin`;
  try {
    const response = await originalFetch(url);
    const reader = response.body.getReader();
    assert.deepEqual([...((await reader.read()).value)], [1, 2, 3]);
    release();
    assert.deepEqual([...((await reader.read()).value)], [4, 5, 6]);
    assert.equal((await reader.read()).done, true);
    const cached = await originalFetch(url);
    assert.deepEqual([...new Uint8Array(await cached.arrayBuffer())], [1, 2, 3, 4, 5, 6]);
  } finally {
    release(); server.closeAllConnections(); server.close(); globalThis.fetch = originalFetch;
    if (previousDir === undefined) delete process.env.JACKYUN_DESKTOP_DATA_DIR; else process.env.JACKYUN_DESKTOP_DATA_DIR = previousDir;
    rmSync(dir, { recursive: true, force: true });
  }
});
