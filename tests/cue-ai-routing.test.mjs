import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import { once } from 'node:events';

const require = createRequire(import.meta.url);
const { handleLocalAiChatRoute } = require('../src/desktop-ai-local.cjs');

test('CUE chat targets the chosen model and forwards its generation settings', async () => {
  let forwarded;
  const model = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    forwarded = JSON.parse(Buffer.concat(chunks).toString());
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '收到' } }] }));
  });
  model.listen(0, '127.0.0.1');
  await once(model, 'listening');
  const proxy = http.createServer(handleLocalAiChatRoute);
  proxy.listen(0, '127.0.0.1');
  await once(proxy, 'listening');
  try {
    const response = await fetch(`http://127.0.0.1:${proxy.address().port}/`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ port: model.address().port, protocol: 'openai', model: 'chosen-model', maxTokens: 123, enableThinking: false, messages: [{ role: 'user', content: '你好' }] }),
    });
    assert.equal(response.status, 200);
    assert.equal(forwarded.model, 'chosen-model');
    assert.equal(forwarded.max_tokens, 123);
    assert.equal(forwarded.chat_template_kwargs.enable_thinking, false);
  } finally {
    proxy.closeAllConnections(); proxy.close();
    model.closeAllConnections(); model.close();
  }
});
