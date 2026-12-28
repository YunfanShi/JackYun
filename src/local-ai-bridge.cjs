'use strict';

const http = require('node:http');

const KNOWN_SERVERS = [
  { id: 'lmstudio', name: 'LM Studio', port: 1234, protocol: 'openai' },
  { id: 'ollama', name: 'Ollama', port: 11434, protocol: 'ollama' },
  { id: 'llamacpp', name: 'llama.cpp', port: 8080, protocol: 'openai' },
  { id: 'mlx', name: 'MLX / vLLM', port: 8000, protocol: 'openai' },
];

const EMBEDDING_NAME_RE = /(^|[-_/.:])(embed|embedding|embeddings|bge|e5-|gte-|nomic-embed|mxbai-embed|snowflake-arctic-embed|rerank|reranker)([-_/.:]|$)/i;
const VISION_NAME_RE = /(^|[-_/.:])(vl|vlm|vision|llava|pixtral|qwen2\.5-vl|qwen3-vl|gemma-3|internvl|minicpm-v)([-_/.:]|$)/i;

function classifyModelKind(id, explicitType) {
  const t = String(explicitType || '').toLowerCase().trim();
  if (t === 'embeddings' || t === 'embedding') return 'embedding';
  if (t === 'vlm' || t === 'vision') return 'vision';
  if (t === 'llm' || t === 'chat') {
    return VISION_NAME_RE.test(String(id || '')) ? 'vision' : 'chat';
  }
  const cleanId = String(id || '');
  if (EMBEDDING_NAME_RE.test(cleanId)) return 'embedding';
  if (VISION_NAME_RE.test(cleanId)) return 'vision';
  return 'chat';
}

// Model names are heuristic; mobile attachment capability must be explicit.
function explicitVisionCapability(item) {
  if (!item || typeof item !== 'object') return 'unknown';
  if (Array.isArray(item.capabilities)) {
    return item.capabilities.some(c => String(c).toLowerCase() === 'vision') ? 'yes' : 'no';
  }
  if (typeof item.supportsVision === 'boolean') return item.supportsVision ? 'yes' : 'no';
  if (['vlm', 'vision'].includes(String(item.type || '').toLowerCase())) return 'yes';
  return 'unknown';
}

function normalizeModelRecords(rawModels) {
  const details = [];
  const seen = new Set();
  for (const item of Array.isArray(rawModels) ? rawModels : []) {
    const id = String(typeof item === 'string' ? item : item?.id || item?.name || item?.model || '').trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const rawState = typeof item === 'object' && item ? String(item.state || '').toLowerCase() : '';
    const state = rawState === 'loaded' ? 'loaded' : rawState === 'not-loaded' ? 'not-loaded' : 'unknown';
    const kind = classifyModelKind(id, typeof item === 'object' && item ? item.type : '');
    details.push({
      id,
      state,
      kind,
      supportsVision: kind === 'vision',
      visionCapability: explicitVisionCapability(item),
      arch: typeof item === 'object' && item?.arch ? String(item.arch) : '',
      quantization: typeof item === 'object' && item?.quantization ? String(item.quantization) : '',
      maxContextLength: typeof item === 'object' && Number.isFinite(Number(item?.max_context_length))
        ? Number(item.max_context_length)
        : null,
    });
  }
  // Deduplicate LM Studio multi-instance suffixes (e.g. qwen3.5-4b-mlx:2, :3) when base model exists
  const byBase = new Map();
  for (const item of details) {
    const m = item.id.match(/^(.+):(\d+)$/);
    const baseId = m ? m[1] : item.id;
    const isInstanceSuffix = Boolean(m);
    const existing = byBase.get(baseId);
    if (!existing) {
      byBase.set(baseId, { item, isInstanceSuffix });
    } else {
      const rankState = { loaded: 0, unknown: 1, 'not-loaded': 2 };
      const curRank = rankState[item.state] ?? 1;
      const oldRank = rankState[existing.item.state] ?? 1;
      if (curRank < oldRank || (curRank === oldRank && existing.isInstanceSuffix && !isInstanceSuffix)) {
        byBase.set(baseId, { item, isInstanceSuffix });
      }
    }
  }
  const deduped = [...byBase.values()].map((e) => e.item);
  // Sort: loaded first, then unknown, then not-loaded
  const rank = { loaded: 0, unknown: 1, 'not-loaded': 2 };
  deduped.sort((a, b) => (rank[a.state] ?? 1) - (rank[b.state] ?? 1) || a.id.localeCompare(b.id));
  const chatModels = deduped.filter((m) => m.kind !== 'embedding');
  const embeddingModels = deduped.filter((m) => m.kind === 'embedding');
  return {
    models: chatModels.map((m) => m.id),
    modelDetails: chatModels,
    embeddingModels: embeddingModels.map((m) => m.id),
  };
}

function createAbortError(message = '请求已取消') {
  const err = new Error(message);
  err.name = 'AbortError';
  err.code = 'ABORT_ERR';
  return err;
}

function formatLocalAiDiagnostic(err, port) {
  if (err && (err.name === 'AbortError' || err.code === 'ABORT_ERR')) return err;
  const raw = String(err?.message || err || '');
  if (/ECONNREFUSED|EHOSTUNREACH/i.test(raw)) {
    return new Error(`本地模型服务未启动或端口 ${port} 未监听（请检查 LM Studio / Ollama）`);
  }
  if (/no models loaded|model.*not found|not loaded/i.test(raw)) {
    return new Error(`本地模型服务已在线（:${port}），但尚未加载目标模型，请在 LM Studio / Ollama 中先加载模型`);
  }
  if (/timeout|超时/i.test(raw)) {
    return new Error(`本地模型（:${port}）响应超时，请缩短提问或切换更轻量的模型`);
  }
  return err instanceof Error ? err : new Error(raw || '本地模型调用失败');
}

async function withTransientRetry(fn, { signal = null, port = 1234, retries = 1 } = {}) {
  let attempt = 0;
  while (true) {
    if (signal?.aborted) throw createAbortError();
    try {
      return await fn();
    } catch (err) {
      if (signal?.aborted || err?.name === 'AbortError' || err?.code === 'ABORT_ERR') {
        throw createAbortError();
      }
      const msg = String(err?.message || '');
      const transient = /ECONNRESET|socket hang up|HTTP 502|HTTP 503|HTTP 429|temporarily unavailable/i.test(msg);
      if (attempt < retries && transient) {
        attempt += 1;
        await new Promise((r) => setTimeout(r, 600 * attempt));
        continue;
      }
      throw formatLocalAiDiagnostic(err, port);
    }
  }
}

function messageTextLength(m) {
  return Array.isArray(m?.content)
    ? m.content.reduce((sum,p) => sum + (p?.type === 'text' ? String(p.text || '').length : 0), 0)
    : String(m?.content || '').length;
}

function toOllamaMessages(messages) {
  return messages.map(m => {
    if (!Array.isArray(m.content)) return m;
    const text = [], images = [];
    for (const part of m.content) {
      if (part?.type === 'text') text.push(String(part.text || ''));
      else if (part?.type === 'image_url') {
        const url = typeof part.image_url === 'string' ? part.image_url : part.image_url?.url;
        const match = typeof url === 'string' && url.match(/^data:image\/(?:jpeg|png|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/i);
        if (!match) throw new Error('Ollama 图片必须是有效的本地 JPEG/PNG/WebP/GIF 数据');
        images.push(match[1]);
      } else throw new Error('Ollama 不支持此附件类型');
    }
    return { ...m, content: text.join('\n'), ...(images.length ? {images} : {}) };
  });
}

function trimMessagesToBudget(messages, maxChars = 48_000) {
  if (!Array.isArray(messages) || messages.length <= 2) return messages;
  const total = messages.reduce((s, m) => s + messageTextLength(m), 0);
  if (total <= maxChars) return messages;
  const sys = messages.filter((m) => m?.role === 'system');
  const rest = messages.filter((m) => m?.role !== 'system');
  const kept = [];
  let budget = Math.max(8000, maxChars - sys.reduce((s, m) => s + messageTextLength(m), 0));
  for (let i = rest.length - 1; i >= 0; i -= 1) {
    const len = messageTextLength(rest[i]);
    if (kept.length >= 2 && len > budget) break;
    kept.unshift(rest[i]);
    budget -= len;
  }
  return [...sys, ...kept];
}

function httpJson({ host = '127.0.0.1', port, path, method = 'GET', body = null, timeoutMs = 1600, signal = null }) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(createAbortError());
      return;
    }
    const payload = body ? Buffer.from(JSON.stringify(body), 'utf8') : null;
    let settled = false;
    const cleanup = () => {
      if (signal) signal.removeEventListener('abort', onAbort);
    };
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
          if (settled) return;
          settled = true;
          cleanup();
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {
            // Non-JSON response
          }
          resolve({ status: res.statusCode || 0, json, text });
        });
        res.on('error', (err) => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(err);
        });
      },
    );
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      req.destroy(createAbortError());
      reject(createAbortError());
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(signal?.aborted ? createAbortError() : err);
    });
    req.on('timeout', () => req.destroy(new Error('连接本地模型服务超时')));
    if (payload) req.write(payload);
    req.end();
  });
}

async function httpJsonLoopback({ port, path, method = 'GET', body = null, timeoutMs = 1600, signal = null }) {
  if (signal?.aborted) throw createAbortError();
  try {
    const res = await httpJson({ host: '127.0.0.1', port, path, method, body, timeoutMs, signal });
    return { ...res, host: '127.0.0.1' };
  } catch (err) {
    if (err?.name === 'AbortError' || signal?.aborted) throw createAbortError();
    const res = await httpJson({ host: '::1', port, path, method, body, timeoutMs, signal });
    return { ...res, host: '::1' };
  }
}

function streamHttpChat({ host = '127.0.0.1', port, path, body, protocol, modelId, timeoutMs = 120_000, signal = null, onDelta = null }) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(createAbortError());
      return;
    }
    const payload = Buffer.from(JSON.stringify(body), 'utf8');
    let settled = false;
    let content = '';
    let reasoning = '';
    let resolvedModel = modelId;
    let finishReason = '';
    let firstByte = false;
    const toolCallMap = new Map();
    const cleanup = () => {
      if (signal) signal.removeEventListener('abort', onAbort);
    };
    const buildToolCalls = () => {
      const out = [];
      for (const idx of [...toolCallMap.keys()].sort((a, b) => a - b)) {
        const tc = toolCallMap.get(idx);
        if (!tc?.name) continue;
        let args = {};
        try {
          args = tc.rawArgs ? JSON.parse(tc.rawArgs) : {};
        } catch {
          args = { _raw: tc.rawArgs };
        }
        out.push({ id: tc.id || `call_${idx}`, name: tc.name, args });
      }
      return out;
    };
    const req = http.request(
      {
        hostname: host,
        port,
        path,
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Content-Length': String(payload.length) },
        timeout: timeoutMs,
      },
      (res) => {
        firstByte = true;
        const status = res.statusCode || 0;
        if (status < 200 || status >= 300) {
          const chunks = [];
          let errBytes = 0;
          res.on('data', (c) => {
            if (errBytes < 65536) {
              chunks.push(c);
              errBytes += c.length;
            }
          });
          res.on('error', (err) => {
            if (settled) return;
            settled = true;
            cleanup();
            reject(signal?.aborted ? createAbortError() : err);
          });
          res.on('end', () => {
            if (settled) return;
            settled = true;
            cleanup();
            const text = Buffer.concat(chunks).toString('utf8');
            let msg = `本地模型返回 HTTP ${status}`;
            try {
              const j = JSON.parse(text);
              msg = j?.error?.message || j?.error || msg;
            } catch {
              if (text.trim()) msg = `${msg}: ${text.trim().slice(0, 200)}`;
            }
            reject(new Error(msg));
          });
          return;
        }
        let buf = '';
        res.on('data', (chunk) => {
          if (signal?.aborted) return;
          buf += chunk.toString('utf8');
          if (buf.length > 4 * 1024 * 1024) {
            buf = '';
            return;
          }
          const lines = buf.split('\n');
          buf = lines.pop() || '';
          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line) continue;
            if (protocol === 'ollama') {
              try {
                const item = JSON.parse(line);
                if (item?.model) resolvedModel = item.model;
                const token = item?.message?.content || '';
                const reasoningToken = item?.message?.thinking || '';
                if (Array.isArray(item?.message?.tool_calls)) {
                  item.message.tool_calls.forEach((tc, idx) => {
                    if (!tc?.function?.name) return;
                    const argsStr = typeof tc.function.arguments === 'string'
                      ? tc.function.arguments
                      : JSON.stringify(tc.function.arguments || {});
                    toolCallMap.set(toolCallMap.size + idx, {
                      id: tc.id || `ollama_call_${idx}`,
                      name: tc.function.name,
                      rawArgs: argsStr,
                    });
                  });
                }
                if (item?.done) {
                  finishReason = item.done_reason || (toolCallMap.size > 0 ? 'tool_calls' : 'stop');
                }
                if (token) content += token;
                if (reasoningToken) reasoning += reasoningToken;
                if ((token || reasoningToken) && typeof onDelta === 'function') {
                  onDelta({ token, reasoningToken, content, reasoning });
                }
              } catch {
                // Ignore partial line
              }
            } else {
              if (!line.startsWith('data:')) continue;
              const data = line.slice(5).trim();
              if (!data || data === '[DONE]') continue;
              try {
                const item = JSON.parse(data);
                if (item?.model) resolvedModel = item.model;
                const choice = item?.choices?.[0];
                if (choice?.finish_reason) finishReason = choice.finish_reason;
                const delta = choice?.delta || {};
                const token = typeof delta.content === 'string' ? delta.content : '';
                const reasoningToken = typeof delta.reasoning_content === 'string'
                  ? delta.reasoning_content
                  : (typeof delta.reasoning === 'string' ? delta.reasoning : '');
                if (Array.isArray(delta.tool_calls)) {
                  for (const tc of delta.tool_calls) {
                    const idx = Number.isInteger(tc?.index) ? tc.index : toolCallMap.size;
                    const entry = toolCallMap.get(idx) || { id: '', name: '', rawArgs: '' };
                    if (tc.id) entry.id = tc.id;
                    if (tc.function?.name) entry.name += tc.function.name;
                    if (typeof tc.function?.arguments === 'string') {
                      entry.rawArgs += tc.function.arguments;
                    } else if (tc.function?.arguments && typeof tc.function.arguments === 'object') {
                      entry.rawArgs = JSON.stringify(tc.function.arguments);
                    }
                    toolCallMap.set(idx, entry);
                  }
                }
                if (Array.isArray(choice?.message?.tool_calls)) {
                  choice.message.tool_calls.forEach((tc, idx) => {
                    if (!tc?.function?.name) return;
                    const argsStr = typeof tc.function.arguments === 'string'
                      ? tc.function.arguments
                      : JSON.stringify(tc.function.arguments || {});
                    toolCallMap.set(idx, {
                      id: tc.id || `call_${idx}`,
                      name: tc.function.name,
                      rawArgs: argsStr,
                    });
                  });
                }
                if (token) content += token;
                if (reasoningToken) reasoning += reasoningToken;
                if ((token || reasoningToken) && typeof onDelta === 'function') {
                  onDelta({ token, reasoningToken, content, reasoning });
                }
              } catch {
                // Ignore malformed SSE chunk
              }
            }
          }
        });
        res.on('end', () => {
          if (settled) return;
          if (buf.trim()) {
            const tail = buf.trim();
            if (protocol === 'openai' && tail.startsWith('data:')) {
              const data = tail.slice(5).trim();
              if (data && data !== '[DONE]') {
                try {
                  const item = JSON.parse(data);
                  const choice = item?.choices?.[0];
                  if (choice?.finish_reason) finishReason = choice.finish_reason;
                  const delta = choice?.delta || {};
                  if (typeof delta.content === 'string') content += delta.content;
                  if (typeof delta.reasoning_content === 'string') reasoning += delta.reasoning_content;
                  else if (typeof delta.reasoning === 'string') reasoning += delta.reasoning;
                  if (Array.isArray(delta.tool_calls)) {
                    for (const tc of delta.tool_calls) {
                      const idx = Number.isInteger(tc?.index) ? tc.index : toolCallMap.size;
                      const entry = toolCallMap.get(idx) || { id: '', name: '', rawArgs: '' };
                      if (tc.id) entry.id = tc.id;
                      if (tc.function?.name) entry.name += tc.function.name;
                      if (typeof tc.function?.arguments === 'string') entry.rawArgs += tc.function.arguments;
                      else if (tc.function?.arguments && typeof tc.function.arguments === 'object') entry.rawArgs = JSON.stringify(tc.function.arguments);
                      toolCallMap.set(idx, entry);
                    }
                  }
                } catch {}
              }
            }
          }
          settled = true;
          cleanup();
          resolve({ content, reasoning, model: resolvedModel, toolCalls: buildToolCalls(), finishReason });
        });
        res.on('error', (err) => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(signal?.aborted ? createAbortError() : err);
        });
      },
    );
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      req.destroy(createAbortError());
      reject(createAbortError());
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (signal?.aborted) {
        reject(createAbortError());
        return;
      }
      if (host === '127.0.0.1' && !firstByte) {
        streamHttpChat({ host: '::1', port, path, body, protocol, modelId, timeoutMs, signal, onDelta }).then(resolve, reject);
        return;
      }
      reject(err);
    });
    req.on('timeout', () => req.destroy(new Error('连接本地模型服务超时')));
    req.write(payload);
    req.end();
  });
}

async function probeServer(server) {
  try {
    if (server.protocol === 'ollama') {
      const res = await httpJsonLoopback({ port: server.port, path: '/api/tags', timeoutMs: 1600 });
      if (res.status < 200 || res.status >= 300 || !res.json) {
        return { ...server, online: false, status: 'offline', models: [], modelDetails: [], embeddingModels: [], host: null, error: '' };
      }
      const norm = normalizeModelRecords(res.json.models || []);
      // /api/tags does not declare vision capabilities. Ask /api/show for a bounded
      // number of entries; old versions or unavailable metadata stay unknown.
      await Promise.all(norm.modelDetails.slice(0,8).map(async m => {
        if (m.visionCapability !== 'unknown') return;
        try {
          const show = await httpJsonLoopback({ port:server.port,path:'/api/show',method:'POST',body:{model:m.id},timeoutMs:1200 });
          if (show.status >= 200 && show.status < 300) m.visionCapability = explicitVisionCapability(show.json);
        } catch {}
      }));
      return {
        ...server,
        online: true,
        status: norm.models.length > 0 ? 'ready' : 'online_no_models',
        ...norm,
        host: res.host,
        error: '',
      };
    }

    // For LM Studio, query /api/v0/models FIRST to get accurate loaded/not-loaded & embedding/vlm metadata
    if (server.id === 'lmstudio') {
      try {
        const v0 = await httpJsonLoopback({ port: server.port, path: '/api/v0/models', timeoutMs: 1600 });
        if (v0.status >= 200 && v0.status < 300 && Array.isArray(v0.json?.data)) {
          const norm = normalizeModelRecords(v0.json.data);
          return {
            ...server,
            online: true,
            status: norm.models.length > 0 ? 'ready' : 'online_no_models',
            ...norm,
            host: v0.host,
            error: '',
          };
        }
      } catch {
        // Fallback to /v1/models below
      }
    }

    const res = await httpJsonLoopback({ port: server.port, path: '/v1/models', timeoutMs: 1600 });
    if (res.status >= 200 && res.status < 300 && res.json) {
      const norm = normalizeModelRecords(res.json.data || []);
      return {
        ...server,
        online: true,
        status: norm.models.length > 0 ? 'ready' : 'online_no_models',
        ...norm,
        host: res.host,
        error: '',
      };
    }
    return { ...server, online: false, status: 'offline', models: [], modelDetails: [], embeddingModels: [], host: null, error: '' };
  } catch {
    return { ...server, online: false, status: 'offline', models: [], modelDetails: [], embeddingModels: [], host: null, error: '' };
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

async function chatLocalAi({ port, protocol = 'openai', model, messages, tools = [], temperature = 0.7, maxTokens = 8192, enableThinking = false, thinkingEffort, signal = null, onDelta = null }) {
  if (signal?.aborted) throw createAbortError();
  const p = Number(port);
  if (!Number.isInteger(p) || p < 1024 || p > 65535) {
    throw new Error('无效的本地模型端口');
  }
  const modelId = String(model || '').trim();
  if (!modelId) throw new Error('请选择一个本地模型');
  if (!Array.isArray(messages) || messages.length === 0) throw new Error('消息不能为空');

  const safeMessages = messages.slice(-28).map((m) => {
    const role = ['system', 'user', 'assistant', 'tool'].includes(m?.role) ? m.role : 'user';
    const content = Array.isArray(m?.content) ? m.content : String(m?.content ?? '').slice(0, 24000);
    return {
      role,
      content,
      ...(m?.tool_call_id ? { tool_call_id: String(m.tool_call_id) } : {}),
      ...(Array.isArray(m?.tool_calls) ? { tool_calls: m.tool_calls } : {}),
    };
  });
  const { applyThinkingControl, normalizeThinkingEffort } = require('./desktop-ai-local.cjs');
  const effort = normalizeThinkingEffort(thinkingEffort, enableThinking);
  const allowThink = effort !== 'off';
  const wireMessages = applyThinkingControl(safeMessages, modelId, allowThink, effort);
  const safeMaxTokens = Number.isFinite(Number(maxTokens)) ? Math.max(64, Math.min(32768, Math.round(Number(maxTokens)))) : 8192;
  const wantStream = typeof onDelta === 'function';
  const validTools = Array.isArray(tools) && tools.length > 0 ? tools : null;
  const reasoningTokenBudgets = { off: 0, low: 320, medium: 1024, high: 4096 };
  const thinkingBudget = reasoningTokenBudgets[effort] ?? 0;

  if (protocol === 'ollama') {
    const ollamaMessages = toOllamaMessages(wireMessages);
    const body = {
      model: modelId,
      messages: ollamaMessages,
      stream: wantStream,
      think: allowThink,
      ...(validTools ? { tools: validTools } : {}),
      options: {
        temperature: Number(temperature) || 0.7,
        num_predict: safeMaxTokens,
        repeat_penalty: 1.18,
        repeat_last_n: 128,
      },
    };
    if (wantStream) {
      return withTransientRetry(
        () => streamHttpChat({ port: p, path: '/api/chat', body: { ...body, messages: trimMessagesToBudget(ollamaMessages) }, protocol: 'ollama', modelId, timeoutMs: 120_000, signal, onDelta }),
        { signal, port: p, retries: 1 },
      );
    }
    const res = await withTransientRetry(
      () => httpJsonLoopback({ port: p, path: '/api/chat', method: 'POST', body: { ...body, messages: trimMessagesToBudget(ollamaMessages) }, timeoutMs: 120_000, signal }),
      { signal, port: p, retries: 1 },
    );
    if (res.status < 200 || res.status >= 300) {
      throw new Error(res.json?.error || `Ollama 返回 HTTP ${res.status}`);
    }
    const ollamaCalls = Array.isArray(res.json?.message?.tool_calls)
      ? res.json.message.tool_calls.map((tc, idx) => ({
          id: tc.id || `ollama_call_${idx}`,
          name: tc.function?.name || '',
          args: typeof tc.function?.arguments === 'string'
            ? (() => { try { return JSON.parse(tc.function.arguments); } catch { return {}; } })()
            : (tc.function?.arguments || {}),
        })).filter((t) => t.name)
      : [];
    return {
      content: String(res.json?.message?.content || ''),
      model: res.json?.model || modelId,
      toolCalls: ollamaCalls,
      finishReason: res.json?.done_reason || 'stop',
    };
  }

  const body = {
    model: modelId,
    messages: wireMessages,
    temperature: Number(temperature) || 0.7,
    max_tokens: safeMaxTokens,
    stream: wantStream,
    frequency_penalty: 0.45,
    presence_penalty: 0.45,
    repeat_penalty: 1.18,
    enable_thinking: allowThink,
    chat_template_kwargs: { enable_thinking: allowThink, reasoning_effort: allowThink ? effort : 'none' },
    reasoning_effort: allowThink ? effort : 'none',
    reasoning: { effort: allowThink ? effort : 'none', ...(allowThink ? { max_tokens: thinkingBudget } : {}) },
    ...(allowThink ? { thinking_budget: thinkingBudget, max_reasoning_tokens: thinkingBudget } : {}),
    ...(validTools ? { tools: validTools, tool_choice: 'auto' } : {}),
  };
  if (wantStream) {
    return withTransientRetry(
      () => streamHttpChat({ port: p, path: '/v1/chat/completions', body: { ...body, messages: trimMessagesToBudget(wireMessages) }, protocol: 'openai', modelId, timeoutMs: 120_000, signal, onDelta }),
      { signal, port: p, retries: 1 },
    );
  }
  const res = await withTransientRetry(
    () => httpJsonLoopback({ port: p, path: '/v1/chat/completions', method: 'POST', body: { ...body, messages: trimMessagesToBudget(wireMessages) }, timeoutMs: 120_000, signal }),
    { signal, port: p, retries: 1 },
  );
  if (res.status < 200 || res.status >= 300) {
    throw new Error(res.json?.error?.message || res.json?.error || `本地模型返回 HTTP ${res.status}`);
  }
  const choice = res.json?.choices?.[0];
  const rawCalls = Array.isArray(choice?.message?.tool_calls) ? choice.message.tool_calls : [];
  const toolCalls = rawCalls
    .map((tc, idx) => {
      if (!tc?.function?.name) return null;
      let args = {};
      try { args = tc.function.arguments ? JSON.parse(tc.function.arguments) : {}; } catch {}
      return { id: tc.id || `call_${idx}`, name: tc.function.name, args };
    })
    .filter(Boolean);
  return {
    content: String(choice?.message?.content || ''),
    model: res.json?.model || modelId,
    toolCalls,
    finishReason: choice?.finish_reason || 'stop',
  };
}

module.exports = {
  discoverLocalAi,
  chatLocalAi,
  classifyModelKind,
  normalizeModelRecords,
  explicitVisionCapability,
  toOllamaMessages,
  createAbortError,
};
