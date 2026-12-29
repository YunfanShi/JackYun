'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const https = require('node:https');
const { execFile, spawn, spawnSync } = require('node:child_process');

const { getActiveReleaseChannel } = require('./release-channel.cjs');

function getKeychainService() {
  const ch = getActiveReleaseChannel();
  return ch.id === 'stable'
    ? 'com.jackyun.desktop.ai-profile'
    : `com.jackyun.desktop.${ch.id}.ai-profile`;
}

function maskApiKey(key) {
  const raw = String(key || '').trim();
  if (!raw) return '';
  if (raw.length <= 8) return `${raw.slice(0, 2)}••••`;
  return `${raw.slice(0, 4)}••••${raw.slice(-4)}`;
}

function canUseMacKeychain() {
  return process.platform === 'darwin' && process.env.JACKYUN_DISABLE_KEYCHAIN !== '1';
}

function saveKeychainSecret(account, secret) {
  if (!canUseMacKeychain() || !account || !secret) return false;
  try {
    const res = spawnSync('/usr/bin/security', ['add-generic-password', '-U', '-s', getKeychainService(), '-a', account, '-w', secret], {
      encoding: 'utf8',
      timeout: 3000,
    });
    return res.status === 0;
  } catch {
    return false;
  }
}

function readKeychainSecret(account) {
  if (!canUseMacKeychain() || !account) return '';
  try {
    const res = spawnSync('/usr/bin/security', ['find-generic-password', '-s', getKeychainService(), '-a', account, '-w'], {
      encoding: 'utf8',
      timeout: 3000,
    });
    return res.status === 0 ? String(res.stdout || '').trim() : '';
  } catch {
    return '';
  }
}

function deleteKeychainSecret(account) {
  if (!canUseMacKeychain() || !account) return;
  try {
    spawnSync('/usr/bin/security', ['delete-generic-password', '-s', getKeychainService(), '-a', account], {
      encoding: 'utf8',
      timeout: 3000,
    });
  } catch {
    // Quiet
  }
}

function classifyLocalAiError(statusCode, rawMessage, port) {
  const text = String(rawMessage || '');
  const lower = text.toLowerCase();
  if (lower.includes('econnrefused') || lower.includes('connect')) {
    return {
      code: 'service_offline',
      message: `本地模型服务未启动（端口 :${port} 无法连接）。请打开 LM Studio（Developer → Start Server）或运行 ollama serve，然后点击「扫描本机」。`,
    };
  }
  if (lower.includes('not loaded') || lower.includes('no model') || lower.includes('model not found') || statusCode === 404) {
    return {
      code: 'model_not_loaded',
      message: `所选模型尚未在本地服务中加载（${text || `HTTP ${statusCode}`}）。请在 LM Studio 顶部加载模型，或切换带 [已加载] 标记的模型。`,
    };
  }
  if (lower.includes('超时') || lower.includes('timeout')) {
    return {
      code: 'timeout',
      message: `${text}。建议关闭「深度思考」改用快速直答，或检查 LM Studio 模型负载后重试。`,
    };
  }
  if (lower.includes('econnreset') || lower.includes('hang up') || lower.includes('aborted')) {
    return {
      code: 'connection_aborted',
      message: `本地模型连接中途断开（${text}）。请检查 LM Studio 是否仍在运行；已生成内容已自动保留，可点击「继续生成」或「重试」。`,
    };
  }
  return {
    code: 'model_error',
    message: text || `本地模型返回错误（HTTP ${statusCode || 502}）`,
  };
}
const { atomicWriteFileSync, ensurePrivateDirSync } = require('./safe-fs.cjs');
const { discoverLocalAi } = require('./local-ai-bridge.cjs');
const { openFocusDb } = require('./focus-db.cjs');
const { openLearningDb } = require('./learning-db.cjs');

function getConfigPath(dataDir) {
  return path.join(dataDir, 'ai-config.json');
}

function getProfilesPath(dataDir) {
  return path.join(dataDir, 'ai-profiles.json');
}

function readLocalAiConfig(dataDir) {
  if (!dataDir) return { baseUrl: '', model: '', providerMode: 'local' };
  try {
    const parsed = JSON.parse(fs.readFileSync(getConfigPath(dataDir), 'utf8'));
    return {
      baseUrl: String(parsed.baseUrl || '').trim(),
      model: String(parsed.model || '').trim(),
      providerMode: String(parsed.providerMode || 'local'),
    };
  } catch {
    return { baseUrl: '', model: '', providerMode: 'local' };
  }
}

function writeLocalAiConfig(dataDir, patch) {
  if (!dataDir) throw new Error('桌面数据目录未初始化');
  const current = readLocalAiConfig(dataDir);
  const next = {
    baseUrl: typeof patch.baseUrl === 'string' ? patch.baseUrl.trim().replace(/\/+$/, '') : current.baseUrl,
    model: typeof patch.model === 'string' ? patch.model.trim().slice(0, 160) : current.model,
    providerMode: typeof patch.providerMode === 'string' ? patch.providerMode : current.providerMode,
    updatedAt: new Date().toISOString(),
  };
  ensurePrivateDirSync(dataDir);
  atomicWriteFileSync(getConfigPath(dataDir), JSON.stringify(next, null, 2), { encoding: 'utf8' });
  return next;
}

function normalizeVisionCapability(value) {
  if (value === 'yes' || value === true) return 'yes';
  if (value === 'no' || value === false) return 'no';
  return 'unknown';
}

function normalizeThinkingEffort(effort, enableThinking) {
  const raw = String(effort || '').toLowerCase().trim();
  if (raw === 'off' || raw === 'none') return 'off';
  if (raw === 'low' || raw === 'medium' || raw === 'high') return raw;
  return enableThinking === true ? 'medium' : 'off';
}

function isDeepSeekEndpoint(endpoint) {
  return Boolean(endpoint && /(?:^|\.)deepseek\.com$/i.test(endpoint.hostname || ''));
}

function deepSeekOptions(endpoint, effort, modelName = '') {
  if (!isDeepSeekEndpoint(endpoint)) return {};
  const isReasonerModel = /reasoner/i.test(String(modelName || ''));
  const enabled = isReasonerModel || effort !== 'off';
  return {
    thinking: { type: enabled ? 'enabled' : 'disabled' },
    ...(enabled && !isReasonerModel && effort !== 'off' ? { reasoning_effort: effort } : {}),
  };
}

function readAiProfiles(dataDir) {
  if (!dataDir) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(getProfilesPath(dataDir), 'utf8'));
    if (!Array.isArray(parsed)) return [];
    return parsed.map((p) => {
      const id = String(p.id || '').slice(0, 64);
      const fromKeychain = p.apiKeyStorage === 'keychain' && id ? readKeychainSecret(id) : '';
      const apiKey = fromKeychain || String(p.apiKey || '').trim();
      return {
        ...p,
        id,
        apiKey,
        apiKeyMasked: p.apiKeyMasked || maskApiKey(apiKey),
        apiKeyStorage: p.apiKeyStorage || (fromKeychain ? 'keychain' : 'local-file'),
        hasApiKey: Boolean(apiKey || p.hasApiKey),
        visionCapability: normalizeVisionCapability(p.visionCapability),
      };
    });
  } catch {
    return [];
  }
}

function writeAiProfiles(dataDir, profiles) {
  if (!dataDir) throw new Error('桌面数据目录未初始化');
  const existing = readAiProfiles(dataDir);
  const existingMap = new Map(existing.map((p) => [p.id, p]));
  const incoming = (Array.isArray(profiles) ? profiles : []).slice(0, 30);
  const nextIds = new Set();
  const diskRecords = [];
  const hydratedRecords = [];

  for (const p of incoming) {
    const id = String(p.id || `prof-${Date.now()}`).slice(0, 64);
    nextIds.add(id);
    const name = String(p.name || 'Custom API').trim().slice(0, 60);
    const baseUrl = String(p.baseUrl || '').trim().replace(/\/+$/, '').slice(0, 300);
    const model = String(p.model || '').trim().slice(0, 160);
    const visionCapability = normalizeVisionCapability(p.visionCapability ?? existingMap.get(id)?.visionCapability);
    const incomingKey = String(p.apiKey || '').trim().slice(0, 400);
    const apiKey = incomingKey || existingMap.get(id)?.apiKey || '';
    const updatedAt = new Date().toISOString();
    const mustUseKeychain = canUseMacKeychain();
    const storedInKeychain = apiKey && mustUseKeychain ? saveKeychainSecret(id, apiKey) : false;
    if (apiKey && mustUseKeychain && !storedInKeychain) {
      throw new Error('macOS 钥匙串写入失败，已拒绝将 API Key 明文写入本地磁盘。请检查系统钥匙串解锁状态或权限后重试。');
    }
    const masked = maskApiKey(apiKey);
    diskRecords.push({
      id,
      name,
      baseUrl,
      model,
      visionCapability,
      apiKey: storedInKeychain ? '' : (mustUseKeychain ? '' : apiKey),
      apiKeyMasked: masked,
      apiKeyStorage: storedInKeychain ? 'keychain' : 'local-file',
      hasApiKey: Boolean(apiKey),
      updatedAt,
    });
    hydratedRecords.push({
      id,
      name,
      baseUrl,
      model,
      visionCapability,
      apiKey,
      apiKeyMasked: masked,
      apiKeyStorage: storedInKeychain ? 'keychain' : 'local-file',
      hasApiKey: Boolean(apiKey),
      updatedAt,
    });
  }

  for (const oldId of existingMap.keys()) {
    if (!nextIds.has(oldId)) deleteKeychainSecret(oldId);
  }

  ensurePrivateDirSync(dataDir);
  atomicWriteFileSync(getProfilesPath(dataDir), JSON.stringify(diskRecords, null, 2), { encoding: 'utf8' });
  return hydratedRecords;
}

function sendJson(response, status, data, extraHeaders = {}) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  response.end(JSON.stringify(data));
}

function parseLocalModelSpec(modelStr) {
  const raw = String(modelStr || '').trim();
  if (!raw.startsWith('local::')) return null;
  const parts = raw.split('::');
  if (parts.length < 4) return null;
  const port = Number(parts[1]);
  const protocol = parts[2] === 'ollama' ? 'ollama' : 'openai';
  const modelId = parts.slice(3).join('::').trim();
  if (!Number.isInteger(port) || port < 1024 || port > 65535 || !modelId) return null;
  return { port, protocol, modelId };
}

function readJsonBody(request, maxBytes = 160 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    request.on('data', (c) => {
      total += c.length;
      if (total > maxBytes) {
        reject(new Error('请求内容过大'));
        request.destroy();
        return;
      }
      chunks.push(c);
    });
    request.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8').trim();
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('无效的 JSON 请求体'));
      }
    });
    request.on('error', reject);
  });
}

function normalizeOllamaMessages(messages) {
  return (Array.isArray(messages) ? messages : []).map((m) => {
    if (!Array.isArray(m?.content)) return m;
    const textParts = [];
    const images = [];
    for (const part of m.content) {
      if (part?.type === 'text' && typeof part.text === 'string') {
        textParts.push(part.text);
      } else if (part?.type === 'image_url' && typeof part.image_url?.url === 'string') {
        const rawUrl = part.image_url.url;
        const commaIdx = rawUrl.indexOf(',');
        images.push(commaIdx >= 0 ? rawUrl.slice(commaIdx + 1) : rawUrl);
      }
    }
    return {
      role: m.role,
      content: textParts.join('\n').trim() || '请分析这张图片',
      ...(images.length > 0 ? { images } : {}),
    };
  });
}

function isQwenThinkingModel(modelId) {
  return /(?:qwen[-_.\s]?3|qwq)/i.test(String(modelId || ''));
}

function isTrivialGreetingPrompt(messages) {
  if (!Array.isArray(messages) || messages.length === 0) return false;
  let lastText = '';
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i]?.role !== 'user') continue;
    const c = messages[i]?.content;
    if (typeof c === 'string') {
      lastText = c.trim();
    } else if (Array.isArray(c)) {
      if (c.some((p) => p?.type === 'image_url')) return false;
      lastText = c.filter((p) => p?.type === 'text').map((p) => p.text || '').join(' ').trim();
    }
    break;
  }
  if (!lastText || lastText.length > 14) return false;
  if (/[=+\-*/^∫∑√{}[\]<>`]|```/u.test(lastText)) return false;
  return /^(你好|您好|嗨|哈喽|在吗|在不在|早上好|下午好|晚上好|晚安|谢谢|多谢|好的|收到|测试|hi|hello|hey|yo|ok|okay|thanks|thank you|test)[!！。.,，?？~～\s]*$/i.test(lastText);
}

function applyThinkingControl(messages, modelId, enableThinking = false, thinkingEffort = undefined) {
  if (!Array.isArray(messages) || messages.length === 0) return messages;
  let effort = normalizeThinkingEffort(thinkingEffort, enableThinking);
  // Prevent small local models from spending 30-50s over-thinking trivial greetings like "你好"
  if (effort !== 'off' && isTrivialGreetingPrompt(messages)) {
    effort = effort === 'high' ? 'low' : 'off';
  }
  const allowThink = effort !== 'off';

  const budgetDirectives = {
    off: '【输出模式：极速直答】直接输出清晰准确的最终答案，不展开冗长推理；每句话只推进新信息，严禁重复复述。',
    low: '【思考预算：轻度（Low）】仅做极简 2–3 条要点思考（严格不超过 120 字），得出结论后立刻结束思考并输出精炼回答；严禁反复验算、自我怀疑或重复同一句话。',
    medium: '【思考预算：中度（Medium）】进行有条理的分步思考（控制在 350–500 字以内），理清核心逻辑后立即输出结构化回答；严禁在思考中原地打转或重复复述。',
    high: '【思考预算：深度（High）】请展开严谨的多步推理、公式推导与边界检验，但每一步必须推进新结论，严禁重复相同句子或陷入自我确认循环；完成推导后立即给出完整清晰的最终答案。',
  };
  const directive = budgetDirectives[effort] || budgetDirectives.off;

  let next = messages.map((m) => (m && typeof m === 'object' ? { ...m } : m));
  const sysIdx = next.findIndex((m) => m?.role === 'system' && typeof m.content === 'string');
  if (sysIdx >= 0) {
    // Strip any stale budget directive before appending the active one
    const cleanedSys = next[sysIdx].content
      .replace(/\n*【(?:思考预算|输出模式)：[^\n]*】[^\n]*/g, '')
      .trim();
    next[sysIdx] = { ...next[sysIdx], content: cleanedSys ? `${cleanedSys}\n\n${directive}` : directive };
  } else {
    next = [{ role: 'system', content: directive }, ...next];
  }

  if (!isQwenThinkingModel(modelId)) return next;
  // Qwen3.5 uses provider template parameters rather than /think and /no_think soft switches.
  if (/qwen[-_.\s]?3[._-]5(?:\D|$)/i.test(String(modelId || ''))) return next;
  let lastUserIdx = -1;
  for (let i = next.length - 1; i >= 0; i -= 1) {
    if (next[i]?.role === 'user') {
      lastUserIdx = i;
      break;
    }
  }
  if (lastUserIdx < 0) return next;
  const tag = allowThink ? '/think' : '/no_think';
  const target = next[lastUserIdx];

  if (typeof target.content === 'string') {
    if (/\/(no_think|think)\b/i.test(target.content)) return next;
    next[lastUserIdx] = { ...target, content: `${target.content}\n${tag}` };
    return next;
  }

  if (Array.isArray(target.content)) {
    const hasExplicitTag = target.content.some(
      (part) => part?.type === 'text' && typeof part.text === 'string' && /\/(no_think|think)\b/i.test(part.text),
    );
    if (hasExplicitTag) return next;
    const nextParts = target.content.map((part) => (part && typeof part === 'object' ? { ...part } : part));
    let lastTextIdx = -1;
    for (let i = nextParts.length - 1; i >= 0; i -= 1) {
      if (nextParts[i]?.type === 'text' && typeof nextParts[i].text === 'string') {
        lastTextIdx = i;
        break;
      }
    }
    if (lastTextIdx >= 0) {
      nextParts[lastTextIdx].text = `${nextParts[lastTextIdx].text}\n${tag}`;
    } else {
      nextParts.push({ type: 'text', text: tag });
    }
    next[lastUserIdx] = { ...target, content: nextParts };
    return next;
  }

  return next;
}

function isStructuredJsonRequest(messages, isStream, responseFormat) {
  if (responseFormat) return true;
  if (isStream) return false;
  if (!Array.isArray(messages)) return false;
  return messages.some((m) => {
    const content = typeof m?.content === 'string' ? m.content : '';
    return /\bJSON\b|json_schema|json_object|严格合法的\s*JSON|只输出\s*JSON|返回\s*JSON/i.test(content);
  });
}

function streamLoopbackOpenAi({ host = '127.0.0.1', port, modelId, messages, temperature, maxTokens, enableThinking = false, thinkingEffort, isStream, responseFormat = null, displayName, request, response }) {
  return new Promise((resolve) => {
    let effort = normalizeThinkingEffort(thinkingEffort, enableThinking);
    if (effort !== 'off' && isTrivialGreetingPrompt(messages)) {
      effort = effort === 'high' ? 'low' : 'off';
    }
    const jsonMode = isStructuredJsonRequest(messages, isStream, responseFormat);
    const allowThink = effort !== 'off';
    const defaultMax = allowThink ? 8192 : 2048;
    const safeMax = Number.isFinite(maxTokens) && maxTokens > 0 ? Math.min(32768, Math.round(maxTokens)) : defaultMax;
    const wireMessages = applyThinkingControl(messages, modelId, allowThink, effort);
    const reasoningTokenBudgets = { off: 0, low: 280, medium: 960, high: 3600 };
    // Hard character cap for reasoning phase when local servers (e.g. LM Studio MLX) ignore thinking_budget.
    // Once reached before any final answer starts, we cleanly switch to a direct-answer phase using the draft reasoning.
    const reasoningCharCaps = { off: 0, low: 420, medium: 1500, high: 5500 };
    const thinkingBudget = reasoningTokenBudgets[effort] ?? 0;
    const reasoningCharCap = reasoningCharCaps[effort] ?? 0;
    // CRITICAL: Never apply frequency/presence/repeat penalties when requesting structured JSON!
    // JSON requires repeating `"`, `:`, `,`, `{`, `}`, `[`, `]` and repeated keys; penalties > 0
    // cause 4B/8B local models to substitute broken punctuation or corrupt JSON syntax.
    const buildPayload = (msgs, useThink, eff, includeResponseFormat = true) => ({
      model: modelId,
      messages: msgs,
      temperature: jsonMode ? Math.min(temperature, 0.2) : temperature,
      max_tokens: safeMax,
      stream: Boolean(isStream),
      ...(jsonMode
        ? { frequency_penalty: 0, presence_penalty: 0, repeat_penalty: 1.0 }
        : { frequency_penalty: 0.45, presence_penalty: 0.45, repeat_penalty: 1.18 }),
      ...(includeResponseFormat && responseFormat ? { response_format: responseFormat } : {}),
      enable_thinking: useThink,
      chat_template_kwargs: { enable_thinking: useThink, reasoning_effort: useThink ? eff : 'none' },
      ...(useThink
        ? {
            reasoning_effort: eff,
            reasoning: { effort: eff, max_tokens: thinkingBudget },
            thinking_budget: thinkingBudget,
            max_reasoning_tokens: thinkingBudget,
          }
        : { reasoning_effort: 'none', reasoning: { effort: 'none' } }),
    });
    const bodyBuf = Buffer.from(JSON.stringify(buildPayload(wireMessages, allowThink, effort)), 'utf8');
    let settled = false;
    let firstByte = false;
    let idleTimer = null;
    let activeReq = null;
    let switchedToAnswerPhase = false;
    const finish = () => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = null;
      if (!settled) { settled = true; resolve(); }
    };

    const startDirectAnswerContinuation = (reasoningDraft) => {
      if (settled || response.writableEnded) {
        finish();
        return;
      }
      const draftExcerpt = String(reasoningDraft || '').trim().slice(0, reasoningCharCap);
      const baseMessages = applyThinkingControl(messages, modelId, false, 'off');
      const continuationNote = `\n\n[阶段思考已达当前预算上限，以下是你已完成的思考草稿。请直接基于草稿输出完整、清晰的最终回答，不要再继续思考或重复草稿]\n${draftExcerpt}`;
      const sysIdx = baseMessages.findIndex((m) => m?.role === 'system' && typeof m.content === 'string');
      if (sysIdx >= 0) {
        baseMessages[sysIdx] = { ...baseMessages[sysIdx], content: `${baseMessages[sysIdx].content}${continuationNote}` };
      } else {
        baseMessages.unshift({ role: 'system', content: continuationNote.trim() });
      }
      const phase2Buf = Buffer.from(JSON.stringify(buildPayload(baseMessages, false, 'off')), 'utf8');
      const phase2Req = http.request(
        {
          hostname: host,
          port,
          path: '/v1/chat/completions',
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Content-Length': String(phase2Buf.length) },
          timeout: 90_000,
        },
        (res2) => {
          const resetIdle2 = () => {
            if (idleTimer) clearTimeout(idleTimer);
            idleTimer = setTimeout(() => phase2Req.destroy(new Error('生成流超过 90 秒无新内容')), 90_000);
          };
          resetIdle2();
          res2.on('data', (chunk) => {
            resetIdle2();
            if (!response.writableEnded) response.write(chunk);
          });
          res2.on('end', () => {
            if (!response.writableEnded) response.end();
            finish();
          });
          res2.on('error', () => {
            if (!response.writableEnded) response.end();
            finish();
          });
        },
      );
      activeReq = phase2Req;
      phase2Req.on('timeout', () => phase2Req.destroy(new Error('生成流响应超时（90s）')));
      phase2Req.on('error', () => {
        if (!response.writableEnded) response.end();
        finish();
      });
      phase2Req.write(phase2Buf);
      phase2Req.end();
    };

    const req = http.request(
      {
        hostname: host,
        port,
        path: '/v1/chat/completions',
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Content-Length': String(bodyBuf.length) },
        timeout: 90_000,
      },
      (upstreamRes) => {
        firstByte = true;
        const status = upstreamRes.statusCode || 502;
        if (status < 200 || status >= 300) {
          const chunks = [];
          let errBytes = 0;
          upstreamRes.on('data', (c) => {
            if (errBytes < 65536) {
              chunks.push(c);
              errBytes += c.length;
            }
          });
          upstreamRes.on('error', () => {
            if (!response.headersSent) sendJson(response, 502, { error: classifyLocalAiError(502, '本地模型连接异常中断', port) });
            finish();
          });
          upstreamRes.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf8');
            // If an older local server rejects response_format with 400/422, transparently retry once without it.
            if (responseFormat && (status === 400 || status === 422) && !settled && !response.headersSent) {
              settled = true;
              streamLoopbackOpenAi({
                host,
                port,
                modelId,
                messages,
                temperature,
                maxTokens,
                enableThinking,
                thinkingEffort,
                isStream,
                responseFormat: null,
                displayName,
                request,
                response,
              }).then(resolve);
              return;
            }
            let msg = `本地模型返回 HTTP ${status}`;
            try {
              const j = JSON.parse(text);
              msg = j?.error?.message || j?.error || msg;
            } catch {
              if (text.trim()) msg = `${msg}: ${text.trim().slice(0, 200)}`;
            }
            const classified = classifyLocalAiError(status, msg, port);
            if (!response.headersSent) sendJson(response, status, { error: classified });
            finish();
          });
          return;
        }
        const headers = { 'X-JackYun-Model': encodeURIComponent(displayName || modelId) };
        if (isStream) {
          response.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
            ...headers,
          });
          const resetIdle = () => {
            if (idleTimer) clearTimeout(idleTimer);
            idleTimer = setTimeout(() => req.destroy(new Error('生成流超过 90 秒无新内容')), 90_000);
          };
          resetIdle();
          let sseLineBuf = '';
          let reasoningBuf = '';
          let contentChars = 0;
          let insideThinkTag = false;
          upstreamRes.on('data', (chunk) => {
            if (switchedToAnswerPhase) return;
            resetIdle();
            const textChunk = chunk.toString('utf8');
            if (!response.writableEnded) response.write(chunk);
            if (!allowThink || reasoningCharCap <= 0) return;

            sseLineBuf += textChunk;
            const lines = sseLineBuf.split('\n');
            sseLineBuf = lines.pop() || '';
            for (const rawLine of lines) {
              const line = rawLine.trim();
              if (!line.startsWith('data:')) continue;
              const dataStr = line.slice(5).trim();
              if (!dataStr || dataStr === '[DONE]') continue;
              try {
                const parsed = JSON.parse(dataStr);
                const delta = parsed?.choices?.[0]?.delta;
                if (!delta) continue;
                const rTok = typeof delta.reasoning_content === 'string'
                  ? delta.reasoning_content
                  : (typeof delta.reasoning === 'string' ? delta.reasoning : '');
                if (rTok) reasoningBuf += rTok;
                if (typeof delta.content === 'string' && delta.content) {
                  const c = delta.content;
                  if (c.includes('<think>')) insideThinkTag = true;
                  if (insideThinkTag) {
                    reasoningBuf += c.replace(/<\/?think>/gi, '');
                    if (c.includes('</think>')) insideThinkTag = false;
                  } else {
                    contentChars += c.trim().length;
                  }
                }
              } catch {
                // Ignore partial JSON
              }
            }
            if (contentChars === 0 && reasoningBuf.length >= reasoningCharCap) {
              switchedToAnswerPhase = true;
              if (insideThinkTag && !response.writableEnded) {
                response.write(
                  `data: ${JSON.stringify({
                    id: `cap-${Date.now()}`,
                    object: 'chat.completion.chunk',
                    model: modelId,
                    choices: [{ index: 0, delta: { content: '</think>\n' }, finish_reason: null }],
                  })}\n\n`,
                );
              }
              req.destroy();
              startDirectAnswerContinuation(reasoningBuf);
            }
          });
          upstreamRes.on('end', () => {
            if (switchedToAnswerPhase) return;
            if (!response.writableEnded) response.end();
            finish();
          });
          upstreamRes.on('error', () => {
            if (switchedToAnswerPhase) return;
            if (!response.writableEnded) response.end();
            finish();
          });
          return;
        }
        const chunks = [];
        upstreamRes.on('data', (c) => chunks.push(c));
        upstreamRes.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          try {
            const parsed = JSON.parse(text);
            // Local small thinking models (e.g. Qwen3.5 / DeepSeek-R1) sometimes leave message.content empty
            // and place their JSON/answer inside reasoning_content when max_tokens is tight or template ignores enable_thinking:false.
            const firstMsg = parsed?.choices?.[0]?.message;
            if (firstMsg && typeof firstMsg === 'object') {
              const rawContent = typeof firstMsg.content === 'string' ? firstMsg.content : '';
              const rawReasoning = typeof firstMsg.reasoning_content === 'string'
                ? firstMsg.reasoning_content
                : (typeof firstMsg.reasoning === 'string' ? firstMsg.reasoning : '');
              if (!rawContent.trim() && rawReasoning.trim()) {
                firstMsg.content = rawReasoning;
              } else if (!allowThink && rawContent.includes('<think>')) {
                const stripped = rawContent.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
                if (stripped) firstMsg.content = stripped;
              }
            }
            sendJson(response, 200, parsed, headers);
          } catch {
            sendJson(response, 502, { error: { message: '本地模型返回了非 JSON 内容' } });
          }
          finish();
        });
      },
    );
    activeReq = req;
    const onAbort = () => { if (!settled) { try { activeReq?.destroy(); } catch {} finish(); } };
    if (request) request.once('close', onAbort);
    response.once('close', onAbort);
    req.on('timeout', () => req.destroy(new Error('等待本地模型首字响应超时（90 秒），请确认模型已在 LM Studio 中完成加载')));
    req.on('error', (err) => {
      if (switchedToAnswerPhase) return;
      if (host === '127.0.0.1' && !firstByte && !response.writableEnded && !settled) {
        settled = true;
        streamLoopbackOpenAi({ host: '::1', port, modelId, messages, temperature, maxTokens, enableThinking, thinkingEffort, isStream, displayName, request, response }).then(resolve);
        return;
      }
      if (!response.headersSent && !response.writableEnded) {
        sendJson(response, 502, { error: classifyLocalAiError(502, err.message, port) });
      } else if (!response.writableEnded) {
        response.end();
      }
      finish();
    });
    req.write(bodyBuf);
    req.end();
  });
}

function streamLoopbackOllama({ host = '127.0.0.1', port, modelId, messages, temperature, maxTokens, enableThinking = false, thinkingEffort, isStream, responseFormat = null, displayName, request, response }) {
  return new Promise((resolve) => {
    let effort = normalizeThinkingEffort(thinkingEffort, enableThinking);
    if (effort !== 'off' && isTrivialGreetingPrompt(messages)) {
      effort = effort === 'high' ? 'low' : 'off';
    }
    const jsonMode = isStructuredJsonRequest(messages, isStream, responseFormat);
    const allowThink = effort !== 'off';
    const safeMax = Number.isFinite(maxTokens) && maxTokens > 0 ? Math.min(32768, Math.round(maxTokens)) : (allowThink ? 8192 : 2048);
    const wireMessages = applyThinkingControl(messages, modelId, allowThink, effort);
    const ollamaFormat = responseFormat?.type === 'json_schema' && responseFormat?.json_schema?.schema
      ? responseFormat.json_schema.schema
      : (jsonMode ? 'json' : undefined);
    const payload = {
      model: modelId,
      messages: normalizeOllamaMessages(wireMessages),
      stream: Boolean(isStream),
      think: allowThink,
      keep_alive: '15m',
      ...(ollamaFormat ? { format: ollamaFormat } : {}),
      options: {
        temperature: jsonMode ? Math.min(temperature, 0.2) : temperature,
        num_predict: safeMax,
        repeat_penalty: jsonMode ? 1.0 : 1.18,
        repeat_last_n: 128,
      },
    };
    const bodyBuf = Buffer.from(JSON.stringify(payload), 'utf8');
    const headers = { 'X-JackYun-Model': encodeURIComponent(displayName || `Ollama · ${modelId}`) };
    let settled = false;
    let firstByte = false;
    const finish = () => {
      if (!settled) {
        settled = true;
        resolve();
      }
    };

    const req = http.request(
      {
        hostname: host,
        port,
        path: '/api/chat',
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Content-Length': String(bodyBuf.length) },
        timeout: 180_000,
      },
      (upstreamRes) => {
        firstByte = true;
        const status = upstreamRes.statusCode || 502;
        if (status < 200 || status >= 300) {
          const chunks = [];
          let errBytes = 0;
          upstreamRes.on('data', (c) => {
            if (errBytes < 65536) {
              chunks.push(c);
              errBytes += c.length;
            }
          });
          upstreamRes.on('error', () => {
            if (!response.headersSent) {
              sendJson(response, 502, { error: { message: 'Ollama 连接异常中断' } });
            }
            finish();
          });
          upstreamRes.on('end', () => {
            if (!response.headersSent) {
              sendJson(response, status, { error: { message: `Ollama 返回错误 (${status})：${Buffer.concat(chunks).toString('utf8').slice(0, 200)}` } });
            }
            finish();
          });
          return;
        }
        if (!isStream) {
          const chunks = [];
          let bodyBytes = 0;
          upstreamRes.on('data', (c) => {
            if (bodyBytes < 16 * 1024 * 1024) {
              chunks.push(c);
              bodyBytes += c.length;
            }
          });
          upstreamRes.on('error', () => {
            if (!response.headersSent) {
              sendJson(response, 502, { error: { message: 'Ollama 响应流异常中断' } });
            }
            finish();
          });
          upstreamRes.on('end', () => {
            try {
              const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
              sendJson(
                response,
                200,
                {
                  id: `ollama-${Date.now()}`,
                  object: 'chat.completion',
                  model: modelId,
                  choices: [{ index: 0, message: { role: 'assistant', content: String(parsed?.message?.content || '') }, finish_reason: parsed?.done_reason || 'stop' }],
                },
                headers,
              );
            } catch {
              sendJson(response, 502, { error: { message: 'Ollama 返回了无效 JSON' } });
            }
            finish();
          });
          return;
        }

        // True token-by-token NDJSON -> OpenAI SSE translation
        response.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
          ...headers,
        });
        let buf = '';
        upstreamRes.on('data', (chunk) => {
          if (response.writableEnded) return;
          buf += chunk.toString('utf8');
          if (buf.length > 4 * 1024 * 1024) {
            buf = '';
            return;
          }
          const lines = buf.split('\n');
          buf = lines.pop() || '';
          for (const line of lines) {
            if (response.writableEnded) break;
            const trimmed = line.trim();
            if (!trimmed) continue;
            try {
              const item = JSON.parse(trimmed);
              const token = item?.message?.content || '';
              const thinkTok = allowThink ? (item?.message?.thinking || '') : '';
              if (token || thinkTok) {
                response.write(
                  `data: ${JSON.stringify({
                    id: `ollama-${Date.now()}`,
                    object: 'chat.completion.chunk',
                    model: modelId,
                    choices: [{ index: 0, delta: { ...(token ? { content: token } : {}), ...(thinkTok ? { reasoning_content: thinkTok } : {}) }, finish_reason: null }],
                  })}\n\n`,
                );
              }
              if (item?.done && !response.writableEnded) {
                response.write(
                  `data: ${JSON.stringify({
                    id: `ollama-${Date.now()}`,
                    object: 'chat.completion.chunk',
                    model: modelId,
                    choices: [{ index: 0, delta: {}, finish_reason: item.done_reason || 'stop' }],
                  })}\n\n`,
                );
                response.write('data: [DONE]\n\n');
              }
            } catch {
              // Ignore partial line
            }
          }
        });
        upstreamRes.on('end', () => {
          if (!response.writableEnded) {
            response.write('data: [DONE]\n\n');
            response.end();
          }
          finish();
        });
        upstreamRes.on('error', () => {
          try { if (!response.writableEnded) response.end(); } catch {}
          finish();
        });
      },
    );
    const onAbort = () => {
      if (!settled) {
        req.destroy();
        finish();
      }
    };
    if (request) request.once('close', onAbort);
    response.once('close', onAbort);
    req.on('timeout', () => req.destroy(new Error('Ollama 响应超时')));
    req.on('error', (err) => {
      if (host === '127.0.0.1' && !firstByte && !response.writableEnded && !settled) {
        settled = true;
        streamLoopbackOllama({ host: '::1', port, modelId, messages, temperature, maxTokens, enableThinking, thinkingEffort, isStream, displayName, request, response }).then(resolve);
        return;
      }
      if (!response.headersSent && !response.writableEnded) {
        sendJson(response, 502, { error: { message: `无法连接本地 Ollama (:${port})：${err.message}` } });
      } else if (!response.writableEnded) {
        response.end();
      }
      finish();
    });
    req.write(bodyBuf);
    req.end();
  });
}

function buildStudyContextSummary(dataDir) {
  const summary = {
    generatedAt: new Date().toISOString(),
    timetable: null,
    cues: { total: 0, dueCount: 0, subjects: [], dueSamples: [] },
    promptSnippet: '',
  };
  if (!dataDir) return summary;

  const lines = [];
  try {
    const fdb = openFocusDb(dataDir);
    const live = fdb.getLiveTimetableStatus();
    const todaySlots = fdb.listTimetable(live.dayOfWeek);
    summary.timetable = {
      current: live.current ? `${live.current.subject} (${live.current.startTime}-${live.current.endTime})` : null,
      next: live.next ? `${live.next.subject} (${live.next.startTime}-${live.next.endTime})` : null,
      todayCount: todaySlots.length,
    };
    if (todaySlots.length > 0) {
      lines.push(`【今日课表】共 ${todaySlots.length} 节：${todaySlots.map((s) => `${s.startTime}-${s.endTime} ${s.subject}`).join('；')}`);
    }
    if (live.current) {
      lines.push(`【当前课程】${live.current.subject}（剩余 ${live.current.remainingMin} 分钟）`);
    } else if (live.next) {
      lines.push(`【下一节课】${live.next.subject}（${live.next.startTime}，${live.next.untilMin} 分钟后）`);
    }
  } catch {
    // Ignore
  }

  try {
    const ldb = openLearningDb(dataDir);
    const stats = ldb.getStats();
    const insights = ldb.getStudyInsights();
    const due = Array.isArray(insights.topWeakCues) ? insights.topWeakCues.slice(0, 8) : [];
    const totalCues = Number(stats.totalCues || insights.totalCues || 0);
    const dueCount = Number(insights.totalDue || due.length || 0);
    summary.cues = {
      total: totalCues,
      dueCount,
      subjects: (stats.subjects || []).slice(0, 12),
      dueSamples: due.map((c) => ({
        subject: c.subject || '未分类',
        title: String(c.prompt || '').slice(0, 40) || '未命名错题',
      })),
    };
    if (totalCues > 0) {
      lines.push(`【本地错题库】总计 ${totalCues} 条 CUE，当前待复习 ${dueCount} 条。`);
      if (due.length > 0) {
        lines.push(`【待复习错题摘要】${due.map((c) => `[${c.subject || '未分类'}] ${String(c.prompt || '').slice(0, 45)}`).join('；')}`);
      }
    }
  } catch {
    // Ignore
  }

  summary.promptSnippet = lines.join('\n');
  return summary;
}

function sanitizeProfileForClient(p) {
  return {
    id: p.id,
    name: p.name,
    baseUrl: p.baseUrl,
    model: p.model,
    visionCapability: normalizeVisionCapability(p.visionCapability),
    apiKeyMasked: p.apiKeyMasked || maskApiKey(p.apiKey),
    apiKeyStorage: p.apiKeyStorage || 'keychain',
    hasApiKey: Boolean(p.hasApiKey || p.apiKey),
    updatedAt: p.updatedAt,
  };
}

function handleLocalAiProfilesRoute(request, response) {
  const dataDir = process.env.JACKYUN_DESKTOP_DATA_DIR || '';
  if (request.method === 'GET') {
    return sendJson(response, 200, { result: { profiles: readAiProfiles(dataDir).map(sanitizeProfileForClient) } });
  }
  if (request.method !== 'POST') return sendJson(response, 405, { error: 'Method Not Allowed' });
  void (async () => {
    try {
      const body = await readJsonBody(request);
      const saved = writeAiProfiles(dataDir, body.profiles);
      return sendJson(response, 200, { result: { profiles: saved.map(sanitizeProfileForClient) } });
    } catch (err) {
      return sendJson(response, 400, { error: err instanceof Error ? err.message : '保存失败' });
    }
  })();
}

function streamCloudProfileChat({ profile, messages, temperature, maxTokens, enableThinking = false, thinkingEffort, isStream, request, response }) {
  return new Promise((resolve) => {
    let endpointUrl;
    try {
      const base = String(profile.baseUrl || '').replace(/\/+$/, '');
      endpointUrl = new URL(base.endsWith('/chat/completions') ? base : `${base}/chat/completions`);
      if (endpointUrl.protocol !== 'https:' && endpointUrl.protocol !== 'http:') {
        throw new Error('仅支持 http/https 接口地址');
      }
    } catch (err) {
      sendJson(response, 400, { error: { message: err instanceof Error ? err.message : 'API 地址无效' } });
      resolve();
      return;
    }
    const modelName = profile.model || 'deepseek-chat';
    const effort = normalizeThinkingEffort(thinkingEffort, enableThinking);
    const allowThink = effort !== 'off';
    const wireMessages = applyThinkingControl(messages, modelName, allowThink);
    const supportsEffortParam = /(?:^|\/)(?:o[134]|gpt-5|codex)/i.test(modelName);
    const dsOpts = deepSeekOptions(endpointUrl, effort, modelName);
    const omitTemp = Boolean(dsOpts.thinking?.type === 'enabled');
    const payload = {
      model: modelName,
      messages: wireMessages,
      ...(omitTemp ? {} : { temperature }),
      ...dsOpts,
      ...(Number.isFinite(maxTokens) && maxTokens > 0 ? { max_tokens: Math.min(32768, Math.round(maxTokens)) } : {}),
      ...(isQwenThinkingModel(modelName) ? { enable_thinking: allowThink } : {}),
      ...(supportsEffortParam && allowThink ? { reasoning_effort: effort } : {}),
      stream: Boolean(isStream),
    };
    const bodyBuf = Buffer.from(JSON.stringify(payload), 'utf8');
    const transport = endpointUrl.protocol === 'https:' ? https : http;
    let settled = false;
    const finish = () => { if (!settled) { settled = true; resolve(); } };
    const req = transport.request(
      endpointUrl,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': String(bodyBuf.length),
          Authorization: `Bearer ${profile.apiKey}`,
        },
        timeout: 60_000,
      },
      (upstreamRes) => {
        const status = upstreamRes.statusCode || 502;
        if (status < 200 || status >= 300) {
          const chunks = [];
          upstreamRes.on('data', (c) => chunks.push(c));
          upstreamRes.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf8');
            let msg = `云端 API 返回 HTTP ${status}`;
            try {
              const j = JSON.parse(text);
              msg = j?.error?.message || j?.error || j?.message || msg;
            } catch {
              if (text.trim()) msg = `${msg}: ${text.trim().slice(0, 200)}`;
            }
            if (!response.headersSent) sendJson(response, status, { error: { message: msg } });
            finish();
          });
          return;
        }
        if (isStream) {
          response.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
            'X-JackYun-Model': encodeURIComponent(profile.model || profile.name),
          });
          upstreamRes.on('data', (chunk) => { if (!response.writableEnded) response.write(chunk); });
          upstreamRes.on('end', () => { if (!response.writableEnded) response.end(); finish(); });
          upstreamRes.on('error', () => { if (!response.writableEnded) response.end(); finish(); });
          return;
        }
        const chunks = [];
        upstreamRes.on('data', (c) => chunks.push(c));
        upstreamRes.on('end', () => {
          try {
            sendJson(response, 200, JSON.parse(Buffer.concat(chunks).toString('utf8')));
          } catch {
            sendJson(response, 502, { error: { message: '云端 API 返回了非 JSON 内容' } });
          }
          finish();
        });
      },
    );
    const onAbort = () => { if (!settled) { req.destroy(); finish(); } };
    if (request) request.once('close', onAbort);
    response.once('close', onAbort);
    req.on('timeout', () => req.destroy(new Error('云端 API 响应超时（60 秒）')));
    req.on('error', (err) => {
      if (!response.headersSent && !response.writableEnded) {
        sendJson(response, 502, { error: { message: `连接云端 API 失败：${err.message}` } });
      } else if (!response.writableEnded) {
        response.end();
      }
      finish();
    });
    req.write(bodyBuf);
    req.end();
  });
}

function handleLocalAiContextRoute(request, response) {
  const dataDir = process.env.JACKYUN_DESKTOP_DATA_DIR || '';
  const summary = buildStudyContextSummary(dataDir);
  return sendJson(response, 200, { result: summary });
}

function handleLocalAiChatRoute(request, response) {
  if (request.method !== 'POST') return sendJson(response, 405, { error: { message: 'Method Not Allowed' } });
  const dataDir = process.env.JACKYUN_DESKTOP_DATA_DIR || '';

  void (async () => {
    let body;
    try {
      body = await readJsonBody(request);
    } catch (err) {
      return sendJson(response, 400, { error: { message: err instanceof Error ? err.message : '无效请求' } });
    }

    if (body._save_ai_config === true) {
      try {
        writeLocalAiConfig(dataDir, body);
        return sendJson(response, 200, { ok: true, desktop: true });
      } catch (err) {
        return sendJson(response, 400, { error: err instanceof Error ? err.message : '保存失败' });
      }
    }

    if (body._get_config_only === true) {
      if (body._check_admin === true) {
        return sendJson(response, 200, { available: true, isAdmin: false, desktop: true });
      }
      const discovered = await discoverLocalAi().catch(() => ({ servers: [] }));
      const localCount = discovered.servers.reduce((n, s) => n + (s.online ? s.models.length : 0), 0);
      return sendJson(response, 200, { available: true, desktop: true, localModelCount: localCount });
    }

    const isStream = body.stream === true;
    const forceNoThink = body._no_thinking === true || body.thinkingMode === 'off';
    const thinkingEffort = forceNoThink ? 'off' : normalizeThinkingEffort(body.thinking_effort ?? body.thinkingEffort, body.enable_thinking ?? body.enableThinking);
    const enableThinking = thinkingEffort !== 'off';
    const temperature = Number.isFinite(Number(body.temperature)) ? Number(body.temperature) : 0.7;
    const tokenLimit = body.max_tokens ?? body.maxTokens;
    const maxTokens = tokenLimit != null && Number.isFinite(Number(tokenLimit)) ? Number(tokenLimit) : undefined;
    const rawMessages = Array.isArray(body.messages) ? body.messages : [];
    const nowStr = new Date().toLocaleString(body.interfaceLanguage === 'en' ? 'en-US' : 'zh-CN', { hour12: false });
    const langInst = body.interfaceLanguage === 'en'
      ? (thinkingEffort === 'off'
        ? `[Context: UI Language=English | Local Time=${nowStr}] Output mode: FAST DIRECT ANSWER. Do NOT output <think> blocks or step-by-step internal monologue. Reply concisely in English.`
        : thinkingEffort === 'low'
          ? `[Context: UI Language=English | Local Time=${nowStr}] Respond in English. Use brief, focused reasoning before giving a concise final answer.`
          : thinkingEffort === 'high'
            ? `[Context: UI Language=English | Local Time=${nowStr}] Respond in English. Think deeply step by step, verify edge cases, and then give a clear final answer.`
            : `[Context: UI Language=English | Local Time=${nowStr}] Respond in English with balanced step-by-step reasoning.`)
      : (thinkingEffort === 'off'
        ? `[上下文：界面语言=简体中文 | 本地时间=${nowStr}] 【极速直答模式】禁止输出 <think> 思考过程或冗余铺垫，直接用简体中文给出准确清晰的最终答案。`
        : thinkingEffort === 'low'
          ? `[上下文：界面语言=简体中文 | 本地时间=${nowStr}] 请使用简体中文回答：简要思考核心思路即可，不要过度展开推理，尽快给出清晰答案。`
          : thinkingEffort === 'high'
            ? `[上下文：界面语言=简体中文 | 本地时间=${nowStr}] 请使用简体中文深入分步推理、检查边界条件与验算步骤，最后给出严谨完整的最终答案。`
            : `[上下文：界面语言=简体中文 | 本地时间=${nowStr}] 请使用简体中文进行适度分步思考后给出清晰答案。`);
    // Merge language/thinking directive into an existing leading system message instead of prepending
    // a second system message — many local Jinja templates (Qwen/Gemma/Llama) drop or deprioritize a
    // second system prompt, which breaks caller JSON schema instructions.
    const messages = rawMessages.length > 0 && rawMessages[0]?.role === 'system' && typeof rawMessages[0].content === 'string'
      ? [{ ...rawMessages[0], content: `${rawMessages[0].content}\n\n${langInst}` }, ...rawMessages.slice(1)]
      : [{ role: 'system', content: langInst }, ...rawMessages];

    if (typeof body.model === 'string' && body.model.startsWith('profile::')) {
      const profileId = body.model.slice('profile::'.length).trim();
      const prof = readAiProfiles(dataDir).find((p) => p.id === profileId);
      if (!prof || !prof.baseUrl || !prof.apiKey) {
        return sendJson(response, 400, { error: { message: '未找到有效的 API 档案或钥匙串中缺少密钥，请重新保存该档案。' } });
      }
      return streamCloudProfileChat({ profile: prof, messages, temperature, maxTokens, enableThinking, thinkingEffort, isStream, request, response });
    }

    let target = parseLocalModelSpec(body.model);
    if (!target && typeof body.model === 'string' && body.model.trim() && body.port != null) {
      const port = Number(body.port);
      const protocol = body.protocol || 'openai';
      if (!Number.isInteger(port) || port < 1 || port > 65535 || !['openai', 'ollama'].includes(protocol)) {
        return sendJson(response, 400, { error: { message: '无效的本地模型地址' } });
      }
      target = { port, protocol, modelId: body.model.trim() };
    }
    let displayName = target ? target.modelId : '';

    let autoStartNote = '';
    if (!target) {
      const usable = (s) => s.online && Array.isArray(s.models) && s.models.length > 0;
      const requestedPort = Number(body.port);
      const hasRequestedPort = body.port != null && body.port !== '';
      const pickReady = (servers) => (hasRequestedPort
        ? servers.find((s) => s.port === requestedPort && usable(s))
        : servers.find(usable));

      let discovered = await discoverLocalAi(body.port).catch(() => ({ servers: [] }));
      let ready = pickReady(discovered.servers || []);
      if (!ready && !hasRequestedPort) {
        const boot = await autoStartLocalAiServer({ target: 'auto', force: false }).catch(() => null);
        if (boot?.servers) discovered = { servers: boot.servers };
        if (boot?.message) autoStartNote = boot.message;
        ready = pickReady(discovered.servers || []);
      }
      if (ready) {
        target = { port: ready.port, protocol: ready.protocol, modelId: ready.models[0] };
        displayName = `${ready.name} · ${ready.models[0]}`;
      }
    }

    if (!target) {
      return sendJson(response, 400, {
        error: {
          code: 'service_offline',
          message:
            autoStartNote ||
            '已自动扫描本机并尝试拉起本地大模型，但暂未发现可用模型（LM Studio :1234 / Ollama :11434），且未配置个人 API 档案。请先安装/加载本地模型，或点击「API 档案」配置。',
        },
      });
    }

    const responseFormat = (body.response_format && typeof body.response_format === 'object')
      ? body.response_format
      : ((body.responseFormat && typeof body.responseFormat === 'object') ? body.responseFormat : null);
    if (target.protocol === 'ollama') {
      return streamLoopbackOllama({
        port: target.port,
        modelId: target.modelId,
        messages,
        temperature,
        maxTokens,
        enableThinking,
        thinkingEffort,
        isStream,
        responseFormat,
        displayName,
        request,
        response,
      });
    }
    return streamLoopbackOpenAi({
      port: target.port,
      modelId: target.modelId,
      messages,
      temperature,
      maxTokens,
      enableThinking,
      thinkingEffort,
      isStream,
      responseFormat,
      displayName,
      request,
      response,
    });
  })();
}

function chatCloudProfile({ profile, messages, tools = [], temperature = 0.7, maxTokens, enableThinking = false, thinkingEffort, signal = null, onDelta = null }) {
  const { createAbortError } = require('./local-ai-bridge.cjs');
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(createAbortError());
      return;
    }
    let endpointUrl;
    try {
      const base = String(profile.baseUrl || '').replace(/\/+$/, '');
      endpointUrl = new URL(base.endsWith('/chat/completions') ? base : `${base}/chat/completions`);
      if (endpointUrl.protocol !== 'https:' && endpointUrl.protocol !== 'http:') {
        throw new Error('仅支持 http/https 接口地址');
      }
    } catch (err) {
      reject(err);
      return;
    }

    const modelName = profile.model || 'deepseek-chat';
    const effort = normalizeThinkingEffort(thinkingEffort, enableThinking);
    const allowThink = effort !== 'off';
    const wireMessages = applyThinkingControl(messages, modelName, allowThink);
    const supportsEffortParam = /(?:^|\/)(?:o[134]|gpt-5|codex)/i.test(modelName);
    const validTools = Array.isArray(tools) && tools.length > 0 ? tools : null;
    const dsOpts = deepSeekOptions(endpointUrl, effort, modelName);
    const omitTemp = Boolean(dsOpts.thinking?.type === 'enabled');
    const payload = {
      model: modelName,
      messages: wireMessages,
      ...(omitTemp ? {} : { temperature }),
      ...dsOpts,
      ...(Number.isFinite(maxTokens) && maxTokens > 0 ? { max_tokens: Math.min(32768, Math.round(maxTokens)) } : {}),
      ...(isQwenThinkingModel(modelName) ? { enable_thinking: allowThink } : {}),
      ...(supportsEffortParam && allowThink ? { reasoning_effort: effort } : {}),
      ...(validTools ? { tools: validTools, tool_choice: 'auto' } : {}),
      stream: true,
    };

    const bodyBuf = Buffer.from(JSON.stringify(payload), 'utf8');
    const transport = endpointUrl.protocol === 'https:' ? https : http;
    let settled = false;
    let content = '';
    let reasoning = '';
    let resolvedModel = modelName;
    let finishReason = '';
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

    const req = transport.request(
      endpointUrl,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': String(bodyBuf.length),
          Authorization: `Bearer ${profile.apiKey}`,
        },
        timeout: 90_000,
      },
      (res) => {
        const status = res.statusCode || 502;
        if (status < 200 || status >= 300) {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => {
            if (settled) return;
            settled = true;
            cleanup();
            const text = Buffer.concat(chunks).toString('utf8');
            let msg = `云端 API 返回 HTTP ${status}`;
            try {
              const j = JSON.parse(text);
              msg = j?.error?.message || j?.error || j?.message || msg;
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
          const lines = buf.split('\n');
          buf = lines.pop() || '';
          for (const rawLine of lines) {
            const line = rawLine.trim();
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
                  const idx = Number.isInteger(tc?.index) ? tc.index : 0;
                  const entry = toolCallMap.get(idx) || { id: '', name: '', rawArgs: '' };
                  if (tc.id) entry.id = tc.id;
                  if (tc.function?.name) entry.name += tc.function.name;
                  if (typeof tc.function?.arguments === 'string') entry.rawArgs += tc.function.arguments;
                  toolCallMap.set(idx, entry);
                }
              }
              if (token) content += token;
              if (reasoningToken) reasoning += reasoningToken;
              if ((token || reasoningToken) && typeof onDelta === 'function') {
                onDelta({ token, reasoningToken, content, reasoning });
              }
            } catch {
              // Ignore partial SSE chunk
            }
          }
        });
        res.on('end', () => {
          if (settled) return;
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
    req.on('timeout', () => req.destroy(new Error('云端 API 响应超时（90 秒）')));
    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(signal?.aborted ? createAbortError() : err);
    });
    req.write(bodyBuf);
    req.end();
  });
}

async function chatUnifiedAi({ modelSpec, dataDir, messages, tools = [], temperature = 0.7, maxTokens, enableThinking = false, thinkingEffort, signal = null, onDelta = null }) {
  const { chatLocalAi, createAbortError } = require('./local-ai-bridge.cjs');
  if (signal?.aborted) throw createAbortError();

  if (typeof modelSpec === 'string' && modelSpec.startsWith('profile::')) {
    const profileId = modelSpec.slice('profile::'.length).trim();
    const prof = readAiProfiles(dataDir).find((p) => p.id === profileId);
    if (!prof || !prof.baseUrl || !prof.apiKey) {
      throw new Error('未找到有效的云端 API 档案或钥匙串中缺少密钥，请重新保存该档案。');
    }
    return chatCloudProfile({
      profile: prof,
      messages,
      tools,
      temperature,
      maxTokens,
      enableThinking,
      thinkingEffort,
      signal,
      onDelta,
    });
  }

  let target = parseLocalModelSpec(modelSpec);
  let autoStartMsg = '';
  if (!target) {
    let discovered = await discoverLocalAi().catch(() => ({ servers: [] }));
    if (signal?.aborted) throw createAbortError();
    let ready = discovered.servers.find((s) => s.online && Array.isArray(s.models) && s.models.length > 0);
    if (!ready) {
      const boot = await autoStartLocalAiServer({ target: 'auto', force: false }).catch(() => null);
      if (signal?.aborted) throw createAbortError();
      if (boot?.servers) discovered = { servers: boot.servers };
      if (boot?.message) autoStartMsg = boot.message;
      ready = (discovered.servers || []).find((s) => s.online && Array.isArray(s.models) && s.models.length > 0);
    }
    if (ready) target = { port: ready.port, protocol: ready.protocol, modelId: ready.models[0] };
  }
  if (!target) {
    throw new Error(autoStartMsg || '已自动探测并尝试启动本机大模型，但暂未发现可用模型（LM Studio / Ollama），也未选择云端 API 档案。');
  }
  return chatLocalAi({
    port: target.port,
    protocol: target.protocol,
    model: target.modelId,
    messages,
    tools,
    temperature,
    maxTokens,
    enableThinking,
    thinkingEffort,
    signal,
    onDelta,
  });
}

function findExecutable(candidates) {
  for (const p of candidates) {
    if (!p) continue;
    try {
      if (fs.existsSync(p)) return p;
    } catch {}
  }
  return null;
}

function buildProbeEnv() {
  const home = os.homedir();
  const extra = [
    path.join(home, '.lmstudio', 'bin'),
    path.join(home, '.cache', 'lm-studio', 'bin'),
    path.join(home, '.local', 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    '/Applications/Ollama.app/Contents/Resources',
    '/usr/bin',
    '/bin',
  ];
  const cur = String(process.env.PATH || '').split(':').filter(Boolean);
  const merged = [...new Set([...extra, ...cur])].join(':');
  return { ...process.env, PATH: merged };
}

function execFileAsync(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    try {
      execFile(cmd, args, { env: buildProbeEnv(), timeout: 5000, ...opts }, (err, stdout, stderr) => {
        resolve({
          ok: !err,
          stdout: String(stdout || '').trim(),
          stderr: String(stderr || '').trim(),
          error: err ? err.message : '',
        });
      });
    } catch (err) {
      resolve({ ok: false, stdout: '', stderr: '', error: err instanceof Error ? err.message : String(err) });
    }
  });
}

async function resolveCommandInPath(cmd) {
  const res = await execFileAsync('/usr/bin/which', [cmd], { timeout: 2500 });
  if (res.ok && res.stdout) {
    const first = res.stdout.split('\n')[0].trim();
    if (first && fs.existsSync(first)) return first;
  }
  return null;
}

async function findMacAppBundle(appFileName, bundleId = '') {
  const home = os.homedir();
  const direct = findExecutable([
    path.join('/Applications', appFileName),
    path.join(home, 'Applications', appFileName),
  ]);
  if (direct) return direct;
  if (process.platform !== 'darwin') return null;
  const query = bundleId
    ? `kMDItemCFBundleIdentifier == '${bundleId}' || kMDItemFSName == '${appFileName}'`
    : `kMDItemFSName == '${appFileName}'`;
  const res = await execFileAsync('/usr/bin/mdfind', [query], { timeout: 2500 });
  if (res.ok && res.stdout) {
    const candidate = res.stdout
      .split('\n')
      .map((line) => line.trim())
      .find((line) => line.endsWith('.app') && !line.includes('/.Trash/') && fs.existsSync(line));
    if (candidate) return candidate;
  }
  return null;
}

async function isProcessRunning(pattern) {
  if (process.platform !== 'darwin' && process.platform !== 'linux') return false;
  const res = await execFileAsync('/usr/bin/pgrep', ['-fi', pattern], { timeout: 2000 });
  return res.ok && Boolean(res.stdout);
}

async function detectInstalledLocalRuntimes() {
  const home = os.homedir();
  const [lmStudioApp, ollamaApp, lmsFromPath, ollamaFromPath, llamaServerBin, mlxServerBin, lmRunning, ollamaRunning] = await Promise.all([
    findMacAppBundle('LM Studio.app', 'ai.elementlabs.lmstudio'),
    findMacAppBundle('Ollama.app', 'com.electron.ollama'),
    resolveCommandInPath('lms'),
    resolveCommandInPath('ollama'),
    resolveCommandInPath('llama-server'),
    resolveCommandInPath('mlx_lm.server'),
    isProcessRunning('LM Studio'),
    isProcessRunning('ollama'),
  ]);

  const lmsBin = findExecutable([
    lmsFromPath,
    path.join(home, '.lmstudio', 'bin', 'lms'),
    path.join(home, '.cache', 'lm-studio', 'bin', 'lms'),
    '/opt/homebrew/bin/lms',
    '/usr/local/bin/lms',
    lmStudioApp ? path.join(lmStudioApp, 'Contents', 'Resources', 'app', '.webpack', 'lms') : null,
  ]);

  const ollamaBin = findExecutable([
    ollamaFromPath,
    '/opt/homebrew/bin/ollama',
    '/usr/local/bin/ollama',
    ollamaApp ? path.join(ollamaApp, 'Contents', 'Resources', 'ollama') : null,
    '/Applications/Ollama.app/Contents/Resources/ollama',
  ]);

  return {
    lmstudio: {
      installed: Boolean(lmsBin || lmStudioApp),
      cliPath: lmsBin,
      appPath: lmStudioApp,
      processRunning: lmRunning,
    },
    ollama: {
      installed: Boolean(ollamaBin || ollamaApp),
      cliPath: ollamaBin,
      appPath: ollamaApp,
      processRunning: ollamaRunning,
    },
    llamaCpp: {
      installed: Boolean(llamaServerBin),
      cliPath: llamaServerBin,
    },
    mlx: {
      installed: Boolean(mlxServerBin),
      cliPath: mlxServerBin,
    },
  };
}

async function pollServerOnline(port, waitMs = 6500) {
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    const discovered = await discoverLocalAi(port).catch(() => ({ servers: [] }));
    const hit = (discovered.servers || []).find((s) => s.port === port && s.online);
    if (hit) return { hit, servers: discovered.servers };
    await new Promise((r) => setTimeout(r, 550));
  }
  const finalDisc = await discoverLocalAi(port).catch(() => ({ servers: [] }));
  const hit = (finalDisc.servers || []).find((s) => s.port === port && s.online) || null;
  return { hit, servers: finalDisc.servers || [] };
}

let lastAutoStartAttemptAt = 0;
let inFlightAutoStart = null;
const AUTO_START_COOLDOWN_MS = 45_000;

async function autoStartLocalAiServer({ target = 'auto', waitMs = 6500, force = false } = {}) {
  const normalizedTarget = String(target || 'auto').trim().toLowerCase();
  if (!force && inFlightAutoStart) return inFlightAutoStart;
  if (!force && Date.now() - lastAutoStartAttemptAt < AUTO_START_COOLDOWN_MS) {
    const [discovered, installedRuntimes] = await Promise.all([
      discoverLocalAi().catch(() => ({ servers: [] })),
      detectInstalledLocalRuntimes().catch(() => null),
    ]);
    const online = (discovered.servers || []).find((s) => s.online);
    return {
      started: Boolean(online),
      attempted: false,
      cooldownSkipped: true,
      target: online?.id || normalizedTarget,
      port: online?.port || null,
      message: online ? `已连接 ${online.name} (:${online.port})` : '',
      steps: [],
      installedRuntimes,
      servers: discovered.servers || [],
    };
  }

  const task = (async () => {
    if (!force) lastAutoStartAttemptAt = Date.now();
    const steps = [];
    const initial = await discoverLocalAi().catch(() => ({ servers: [] }));
    const alreadyOnline = (initial.servers || []).find((s) =>
      s.online && (normalizedTarget === 'auto' || s.id === normalizedTarget),
    );
    const installedRuntimes = await detectInstalledLocalRuntimes();

    if (alreadyOnline) {
      const modelCount = Array.isArray(alreadyOnline.models) ? alreadyOnline.models.length : 0;
      return {
        started: true,
        attempted: false,
        target: alreadyOnline.id,
        port: alreadyOnline.port,
        message: modelCount > 0
          ? `${alreadyOnline.name} (: ${alreadyOnline.port}) 已在运行，检测到 ${modelCount} 个模型。`.replace('(: ', '(:')
          : `${alreadyOnline.name} (:${alreadyOnline.port}) 已在线，但尚未加载模型。`,
        steps,
        installedRuntimes,
        servers: initial.servers || [],
      };
    }

    const tryLmStudio = normalizedTarget === 'auto' || normalizedTarget === 'lmstudio';
    const tryOllama = normalizedTarget === 'auto' || normalizedTarget === 'ollama';

    if (tryLmStudio && installedRuntimes.lmstudio.installed) {
      const { cliPath, appPath, processRunning } = installedRuntimes.lmstudio;
      if (cliPath) {
        steps.push(`检测到 LM Studio CLI (${cliPath})，正在尝试启动服务 (:1234)…`);
        const res = await execFileAsync(cliPath, ['server', 'start', '--port', '1234'], { timeout: 10_000 });
        const outText = `${res.stdout}\n${res.stderr}`.trim();
        if (res.ok || /already running|listening|1234/i.test(outText)) {
          const polled = await pollServerOnline(1234, waitMs);
          if (polled.hit) {
            const count = Array.isArray(polled.hit.models) ? polled.hit.models.length : 0;
            return {
              started: true,
              attempted: true,
              target: 'lmstudio',
              port: 1234,
              message: count > 0
                ? `已自动检测到 LM Studio 并拉起本地服务 (:1234)，发现 ${count} 个模型。`
                : '已自动拉起 LM Studio 本地服务 (:1234)，当前尚未加载模型，可在 LM Studio 顶部加载一个模型。',
              steps,
              installedRuntimes,
              servers: polled.servers,
            };
          }
        } else {
          steps.push(`lms server start 未就绪：${outText || res.error}`);
        }
      }

      if (appPath && process.platform === 'darwin') {
        if (!processRunning) {
          steps.push(`检测到 ${path.basename(appPath)}，正在后台拉起应用…`);
          await execFileAsync('/usr/bin/open', ['-g', '-a', appPath], { timeout: 5000 });
          await new Promise((r) => setTimeout(r, 2000));
        }
        if (cliPath) {
          await execFileAsync(cliPath, ['server', 'start', '--port', '1234'], { timeout: 8000 });
        }
        const polled = await pollServerOnline(1234, waitMs);
        if (polled.hit) {
          const count = Array.isArray(polled.hit.models) ? polled.hit.models.length : 0;
          return {
            started: true,
            attempted: true,
            target: 'lmstudio',
            port: 1234,
            message: count > 0
              ? `已自动启动 LM Studio 并开启本地服务 (:1234)，检测到 ${count} 个模型。`
              : '已自动启动 LM Studio 本地服务 (:1234)，请在 LM Studio 顶部加载一个模型。',
            steps,
            installedRuntimes,
            servers: polled.servers,
          };
        }
        steps.push('已尝试拉起 LM Studio，但 :1234 尚未响应（可能需在 LM Studio 的 Model Server 打开服务开关）。');
      }
    }

    if (tryOllama && installedRuntimes.ollama.installed) {
      const { cliPath, appPath } = installedRuntimes.ollama;
      if (cliPath) {
        steps.push(`检测到 Ollama CLI (${cliPath})，正在后台启动 ollama serve (:11434)…`);
        try {
          const child = spawn(cliPath, ['serve'], { detached: true, stdio: 'ignore', env: buildProbeEnv() });
          child.unref();
        } catch (err) {
          steps.push(`启动 ollama serve 失败：${err instanceof Error ? err.message : String(err)}`);
        }
      } else if (appPath && process.platform === 'darwin') {
        steps.push(`检测到 ${path.basename(appPath)}，正在后台拉起 Ollama…`);
        await execFileAsync('/usr/bin/open', ['-g', '-a', appPath], { timeout: 5000 });
      }
      const polled = await pollServerOnline(11434, waitMs);
      if (polled.hit) {
        const count = Array.isArray(polled.hit.models) ? polled.hit.models.length : 0;
        return {
          started: true,
          attempted: true,
          target: 'ollama',
          port: 11434,
          message: count > 0
            ? `已自动检测到 Ollama 并在后台启动 (:11434)，发现 ${count} 个模型。`
            : '已自动启动 Ollama 本地服务 (:11434)，当前尚未拉取模型（可执行 ollama pull qwen2.5:7b）。',
          steps,
          installedRuntimes,
          servers: polled.servers,
        };
      }
      steps.push('已尝试启动 Ollama，但 :11434 暂未响应。');
    }

    const finalDisc = await discoverLocalAi().catch(() => ({ servers: [] }));
    const foundAny = installedRuntimes.lmstudio.installed || installedRuntimes.ollama.installed || installedRuntimes.llamaCpp.installed || installedRuntimes.mlx.installed;
    const message = foundAny
      ? `已自动探测并尝试拉起本机模型服务，但端口暂未就绪。${steps.length ? `（${steps[steps.length - 1]}）` : ''}`
      : '已自动搜索本机路径与应用程序（LM Studio / Ollama / llama.cpp / MLX），均未检测到安装。可先安装 LM Studio 或 Ollama，或配置个人云端 API 档案。';

    return {
      started: false,
      attempted: foundAny,
      target: normalizedTarget,
      port: null,
      message,
      steps,
      installedRuntimes,
      servers: finalDisc.servers || [],
    };
  })();

  if (!force) {
    inFlightAutoStart = task.finally(() => { inFlightAutoStart = null; });
    return inFlightAutoStart;
  }
  return task;
}

function handleLocalAiStartServerRoute(request, response) {
  if (request.method !== 'POST') return sendJson(response, 405, { error: 'Method Not Allowed' });
  void (async () => {
    try {
      const body = await readJsonBody(request, 16_384);
      const target = String(body.target || 'auto').trim().toLowerCase();
      if (!['auto', 'lmstudio', 'ollama'].includes(target)) {
        return sendJson(response, 400, { error: `不支持的启动目标：${target}` });
      }
      const res = await autoStartLocalAiServer({ target, force: true, waitMs: 7500 });
      if (!res.started) {
        return sendJson(response, 404, { error: res.message, result: res });
      }
      return sendJson(response, 200, { result: res });
    } catch (err) {
      return sendJson(response, 400, { error: err instanceof Error ? err.message : '启动本地模型服务失败' });
    }
  })();
}

module.exports = {
  handleLocalAiChatRoute,
  handleLocalAiProfilesRoute,
  handleLocalAiContextRoute,
  handleLocalAiStartServerRoute,
  detectInstalledLocalRuntimes,
  autoStartLocalAiServer,
  chatUnifiedAi,
  chatCloudProfile,
  buildStudyContextSummary,
  readLocalAiConfig,
  writeLocalAiConfig,
  readAiProfiles,
  writeAiProfiles,
  parseLocalModelSpec,
  sanitizeProfileForClient,
  isQwenThinkingModel,
  applyThinkingControl,
  normalizeThinkingEffort,
  deepSeekOptions,
  normalizeVisionCapability,
};
