'use strict';

const http = require('node:http');

const KNOWN_SERVERS = [
  { id: 'lmstudio', name: 'LM Studio', port: 1234, protocol: 'openai' },
  { id: 'ollama', name: 'Ollama', port: 11434, protocol: 'ollama' },
  { id: 'llamacpp', name: 'llama.cpp', port: 8080, protocol: 'openai' },
  { id: 'mlx', name: 'MLX / vLLM', port: 8000, protocol: 'openai' },
];

function httpJson({ host = '127.0.0.1', port, path, method = 'GET', body = null, timeoutMs = 1600 }) {
  return new Promise((resolve, reject) => {
    const payload = body ? Buffer.from(JSON.stringify(body), 'utf8') : null;
    const req = http.request(
      {
        hostname: host,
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

async function httpJsonLoopback({ port, path, method = 'GET', body = null, timeoutMs = 1600 }) {
  try {
    const res = await httpJson({ host: '127.0.0.1', port, path, method, body, timeoutMs });
    return { ...res, host: '127.0.0.1' };
  } catch (err) {
    // Fallback to IPv6 loopback (::1) for servers that bind localhost on IPv6 only
    const res = await httpJson({ host: '::1', port, path, method, body, timeoutMs });
    return { ...res, host: '::1' };
  }
}

async function probeServer(server) {
  try {
    if (server.protocol === 'ollama') {
      const res = await httpJsonLoopback({ port: server.port, path: '/api/tags', timeoutMs: 1400 });
      if (res.status < 200 || res.status >= 300 || !res.json) {
        return { ...server, online: false, models: [], host: null };
      }
      const models = Array.isArray(res.json.models)
        ? res.json.models.map((m) => String(m.name || m.model || '')).filter(Boolean)
        : [];
      return { ...server, online: true, models, host: res.host };
    }

    // OpenAI-compatible (/v1/models), with fallback to LM Studio /api/v0/models
    const res = await httpJsonLoopback({ port: server.port, path: '/v1/models', timeoutMs: 1400 });
    if (res.status >= 200 && res.status < 300 && res.json) {
      const models = Array.isArray(res.json.data)
        ? res.json.data.map((m) => String(m.id || '')).filter(Boolean)
        : [];
      if (models.length > 0 || server.id !== 'lmstudio') {
        return { ...server, online: true, models, host: res.host };
      }
      // LM Studio may list downloaded/loaded models under /api/v0/models
      try {
        const v0 = await httpJson({ host: res.host, port: server.port, path: '/api/v0/models', timeoutMs: 1200 });
        if (v0.status >= 200 && v0.status < 300 && Array.isArray(v0.json?.data)) {
          const loaded = v0.json.data
            .filter((m) => m && m.state === 'loaded')
            .map((m) => String(m.id || ''))
            .filter(Boolean);
          const all = v0.json.data.map((m) => String(m.id || '')).filter(Boolean);
          return { ...server, online: true, models: loaded.length ? loaded : all, host: res.host };
        }
      } catch {
        // Ignore v0 fallback failure
      }
      return { ...server, online: true, models: [], host: res.host };
    }
    return { ...server, online: false, models: [], host: null };
  } catch {
    return { ...server, online: false, models: [], host: null };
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
    const res = await httpJsonLoopback({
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

  const res = await httpJsonLoopback({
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
