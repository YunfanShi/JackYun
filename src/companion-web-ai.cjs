'use strict';

const crypto = require('node:crypto');

const MAX_BODY_BYTES = 640 * 1024;
const JOB_TTL_MS = 15 * 60_000;
const ONLINE_WINDOW_MS = 45_000;

const ALLOWED_PROVIDERS = new Set(['chatgpt', 'gemini', 'claude', 'deepseek', 'qwen', 'perplexity']);
const ALLOWED_MODES = new Set(['new', 'recent', 'jackyun']);

const jobs = new Map();
let lastCompanionHeartbeatAt = 0;
let openProviders = [];

function pruneExpiredJobs() {
  const now = Date.now();
  for (const [id, job] of jobs.entries()) {
    if (now - job.updatedAt > JOB_TTL_MS) {
      jobs.delete(id);
    }
  }
}

function setCorsHeaders(request, response) {
  const origin = String(request.headers.origin || '');
  if (origin.startsWith('chrome-extension://') || origin.startsWith('moz-extension://')) {
    response.setHeader('Access-Control-Allow-Origin', origin);
    response.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    response.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-JackYun-Companion');
  }
}

function sendJson(response, statusCode, payload) {
  const body = JSON.stringify(payload);
  response.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  response.end(body);
}

function readJsonBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('请求体过大'));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      if (!chunks.length) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('无效的 JSON 请求体'));
      }
    });
    request.on('error', reject);
  });
}

function isCompanionOnline() {
  return Date.now() - lastCompanionHeartbeatAt <= ONLINE_WINDOW_MS;
}

function publicJob(job) {
  if (!job) return null;
  return {
    requestId: job.requestId,
    provider: job.provider,
    conversationMode: job.conversationMode,
    model: job.model,
    source: job.source,
    stage: job.stage,
    detail: job.detail,
    reply: job.reply,
    error: job.error,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
  };
}

async function handleCompanionWebAi(request, response, url) {
  setCorsHeaders(request, response);
  if (request.method === 'OPTIONS') {
    response.writeHead(204);
    response.end();
    return true;
  }

  pruneExpiredJobs();
  const subPath = url.pathname.replace(/^\/__desktop\/v1\/companion\/web-ai\/?/, '');

  try {
    // 1. Desktop queries bridge status & currently open web AI providers
    if (request.method === 'GET' && subPath === 'status') {
      let activeJobCount = 0;
      for (const job of jobs.values()) {
        if (!['complete', 'error', 'cancelled'].includes(job.stage)) activeJobCount += 1;
      }
      sendJson(response, 200, {
        ok: true,
        companionOnline: isCompanionOnline(),
        openProviders: isCompanionOnline() ? openProviders : [],
        providers: [...ALLOWED_PROVIDERS],
        activeJobCount,
        lastHeartbeatAt: lastCompanionHeartbeatAt,
      });
      return true;
    }

    // 2. Desktop submits a new Web AI relay job
    if (request.method === 'POST' && subPath === 'request') {
      const body = await readJsonBody(request);
      const provider = String(body.provider || 'chatgpt').trim().toLowerCase();
      const prompt = String(body.prompt || '').trim();
      if (!ALLOWED_PROVIDERS.has(provider)) {
        sendJson(response, 400, { ok: false, error: `不支持的网页 AI 提供方：${provider}` });
        return true;
      }
      if (!prompt || prompt.length > 480_000) {
        sendJson(response, 400, { ok: false, error: 'Prompt 为空或超过长度上限' });
        return true;
      }
      const conversationMode = ALLOWED_MODES.has(String(body.conversationMode || ''))
        ? String(body.conversationMode)
        : 'jackyun';
      const requestId = `webai_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
      const now = Date.now();
      const job = {
        requestId,
        provider,
        prompt,
        conversationMode,
        model: String(body.model || '').slice(0, 80),
        source: String(body.source || 'desktop').slice(0, 40),
        stage: 'queued',
        detail: '已提交至本机插件队列，等待 JackYun Companion 接单…',
        reply: '',
        error: '',
        createdAt: now,
        updatedAt: now,
      };
      jobs.set(requestId, job);
      sendJson(response, 200, {
        ok: true,
        requestId,
        companionOnline: isCompanionOnline(),
        job: publicJob(job),
      });
      return true;
    }

    // 3. Desktop polls job progress & result
    if (request.method === 'GET' && subPath === 'job') {
      const requestId = String(url.searchParams.get('requestId') || '').trim();
      const job = jobs.get(requestId);
      if (!job) {
        sendJson(response, 404, { ok: false, error: '任务不存在或已过期' });
        return true;
      }
      sendJson(response, 200, {
        ok: true,
        companionOnline: isCompanionOnline(),
        job: publicJob(job),
      });
      return true;
    }

    // 4. Desktop cancels an active job
    if (request.method === 'POST' && subPath === 'cancel') {
      const body = await readJsonBody(request);
      const requestId = String(body.requestId || '').trim();
      const job = jobs.get(requestId);
      if (job && !['complete', 'error'].includes(job.stage)) {
        job.stage = 'cancelled';
        job.detail = '已取消';
        job.error = '用户已取消任务';
        job.updatedAt = Date.now();
      }
      sendJson(response, 200, { ok: true });
      return true;
    }

    // 5. Companion polls for next queued job and reports heartbeat + open providers
    if (request.method === 'GET' && subPath === 'pull') {
      lastCompanionHeartbeatAt = Date.now();
      const rawOpen = String(url.searchParams.get('openProviders') || '').trim();
      if (rawOpen) {
        openProviders = rawOpen
          .split(',')
          .map((item) => item.trim().toLowerCase())
          .filter((item) => ALLOWED_PROVIDERS.has(item));
      } else if (url.searchParams.has('openProviders')) {
        openProviders = [];
      }

      let nextJob = null;
      for (const job of jobs.values()) {
        if (job.stage === 'queued') {
          nextJob = job;
          break;
        }
      }
      if (nextJob) {
        nextJob.stage = 'opening';
        nextJob.detail = `JackYun Companion 已接单，正在连接 ${nextJob.provider}…`;
        nextJob.updatedAt = Date.now();
        sendJson(response, 200, {
          ok: true,
          job: {
            requestId: nextJob.requestId,
            provider: nextJob.provider,
            prompt: nextJob.prompt,
            conversationMode: nextJob.conversationMode,
            model: nextJob.model,
            source: nextJob.source,
          },
        });
        return true;
      }
      sendJson(response, 200, { ok: true, job: null });
      return true;
    }

    // 6. Companion posts stage progress or final reply/error
    if (request.method === 'POST' && subPath === 'progress') {
      lastCompanionHeartbeatAt = Date.now();
      const body = await readJsonBody(request);
      const requestId = String(body.requestId || '').trim();
      const job = jobs.get(requestId);
      if (!job) {
        sendJson(response, 404, { ok: false, error: '未找到对应任务' });
        return true;
      }
      if (job.stage === 'cancelled') {
        sendJson(response, 200, { ok: true, cancelled: true });
        return true;
      }
      const stage = String(body.stage || job.stage);
      job.stage = stage;
      if (typeof body.detail === 'string') job.detail = body.detail.slice(0, 400);
      if (typeof body.reply === 'string' && body.reply.length > 0) job.reply = body.reply;
      if (typeof body.error === 'string' && body.error.length > 0) job.error = body.error.slice(0, 600);
      job.updatedAt = Date.now();
      sendJson(response, 200, { ok: true });
      return true;
    }

    sendJson(response, 404, { ok: false, error: 'Unknown companion web-ai endpoint' });
    return true;
  } catch (error) {
    sendJson(response, 500, { ok: false, error: error instanceof Error ? error.message : String(error) });
    return true;
  }
}

module.exports = { handleCompanionWebAi };
