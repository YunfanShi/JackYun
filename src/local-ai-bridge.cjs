'use strict';

const http = require('node:http');

const KNOWN_SERVERS = [
  { id: 'lmstudio', name: 'LM Studio', port: 1234, protocol: 'openai' },
  { id: 'ollama', name: 'Ollama', port: 11434, protocol: 'ollama' },
  { id: 'llamacpp', name: 'llama.cpp', port: 8080, protocol: 'openai' },
];

function httpJson({ port, path, method = 'GET', body = null, timeoutMs = 2000 }) {
  return new Promise((resolve, reject) => {
    const payload = body ? Buffer.from(JSON.stringify(body), 'utf8') : null;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path,
        method,
        headers: payload
          ? { 'Content-Type': 'application/json', 'Content-Length': String(payload.length) }
          : undefined,
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {
            // Non-JSON response
          }
          resolve({ status: res.statusCode || 0, json, text });
        });
      },
    );
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('连接本地模型超时')));
    if (payload) req.write(payload);
    req.end();
  });
}

async function probeServer(server) {
  try {
    if (server.protocol === 'ollama') {
      const res = await httpJson({ port: server.port, path: '/api/tags', timeoutMs: 1200 });
      if (res.status < 200 || res.status >= 300 || !res.json) {
        return { ...server, online: false, models: [] };
      }
      const models = Array.isArray(res.json.models)
        ? res.json.models.map((m) => String(m.name || m.model || '')).filter(Boolean)
        : [];
      return { ...server, online: true, models };
    }
    const res = await httpJson({ port: server.port, path: '/v1/models', timeoutMs: 1200 });
    if (res.status < 200 || res.status >= 300 || !res.json) {
      return { ...server, online: false, models: [] };
    }
    const models = Array.isArray(res.json.data)
      ? res.json.data.map((m) => String(m.id || '')).filter(Boolean)
      : [];
    return { ...server, online: true, models };
  } catch {
    return { ...server, online: false, models: [] };
  }
}

async function discoverLocalAi(customPort) {
  const list = [...KNOWN_SERVERS];
  const p = Number(customPort);
  if (Number.isInteger(p) && p >= 1024 && p <= 65535 && !list.some((s) => s.port === p)) {
    list.push({ id: 'custom', name: `本地端口 ${p}`, port: p, protocol: 'openai' });
  }
  const servers = await Promise.all(list.map((s) => probeServer(s)));
  return { servers };
}

async function chatLocalAi({ port, protocol = 'openai', model, messages, temperature = 0.7 }) {
  const p = Number(port);
  if (!Number.isInteger(p) || p < 1024 || p > 65535) {
    throw new Error('无效的本地模型端口');
  }
  const modelId = String(model || '').trim();
  if (!modelId) throw new Error('请选择一个本地模型');
  if (!Array.isArray(messages) || messages.length === 0) throw new Error('消息不能为空');

  const safeMessages = messages.slice(-24).map((m) => ({
    role: ['system', 'user', 'assistant'].includes(m?.role) ? m.role : 'user',
    content: String(m?.content || '').slice(0, 16000),
  }));

  if (protocol === 'ollama') {
    const res = await httpJson({
      port: p,
      path: '/api/chat',
      method: 'POST',
      body: {
        model: modelId,
        messages: safeMessages,
        stream: false,
        options: { temperature: Number(temperature) || 0.7 },
      },
      timeoutMs: 120_000,
    });
    if (res.status < 200 || res.status >= 300) {
      throw new Error(res.json?.error || `Ollama 返回 HTTP ${res.status}`);
    }
    return {
      content: String(res.json?.message?.content || ''),
      model: res.json?.model || modelId,
    };
  }

  const res = await httpJson({
    port: p,
    path: '/v1/chat/completions',
    method: 'POST',
    body: {
      model: modelId,
      messages: safeMessages,
      temperature: Number(temperature) || 0.7,
      stream: false,
    },
    timeoutMs: 120_000,
  });
  if (res.status < 200 || res.status >= 300) {
    throw new Error(res.json?.error?.message || res.json?.error || `本地模型返回 HTTP ${res.status}`);
  }
  return {
    content: String(res.json?.choices?.[0]?.message?.content || ''),
    model: res.json?.model || modelId,
  };
}

module.exports = { discoverLocalAi, chatLocalAi };
