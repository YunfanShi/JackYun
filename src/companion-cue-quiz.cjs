'use strict';

const MAX_BODY = 256 * 1024;
const SEND_TTL_MS = 90_000;
const COMMAND_TTL_MS = 30_000;
const ONLINE_WINDOW_MS = 12_000;

let sendSeq = 0;
let cmdSeq = 0;
let companionHeartbeatAt = 0;
let pendingSend = null;
let lastAck = null;
let sessionMeta = {
  active: false,
  cueId: '',
  subjectName: '',
  unit: '',
  index: 0,
  total: 0,
  cardPrompt: '',
  updatedAt: 0,
};
let pendingCommand = null;

function buildHeaders(request) {
  const reqOrigin = String(request.headers.origin || '');
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  };
  if (reqOrigin.startsWith('chrome-extension://') || reqOrigin.startsWith('moz-extension://')) {
    headers['Access-Control-Allow-Origin'] = reqOrigin;
    headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Content-Type, X-JackYun-Companion';
    headers['Access-Control-Allow-Private-Network'] = 'true';
    headers.Vary = 'Origin';
  }
  return headers;
}

function sendJson(request, response, status, data) {
  response.writeHead(status, buildHeaders(request));
  response.end(JSON.stringify(data));
}

function readJsonBody(request, callback) {
  let bytes = 0;
  const chunks = [];
  let tooLarge = false;
  request.on('data', (chunk) => {
    bytes += chunk.length;
    if (bytes > MAX_BODY) {
      tooLarge = true;
      chunks.length = 0;
      return;
    }
    if (!tooLarge) chunks.push(chunk);
  });
  request.on('end', () => {
    if (tooLarge) return callback(new Error('请求体过大'));
    try {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      callback(null, raw ? JSON.parse(raw) : {});
    } catch {
      callback(new Error('JSON 格式无效'));
    }
  });
}

function isCompanionOnline(now = Date.now()) {
  return companionHeartbeatAt > 0 && now - companionHeartbeatAt < ONLINE_WINDOW_MS;
}

function pruneExpired(now = Date.now()) {
  if (pendingSend && now - pendingSend.createdAt > SEND_TTL_MS) {
    pendingSend = null;
  }
  if (pendingCommand && now - pendingCommand.createdAt > COMMAND_TTL_MS) {
    pendingCommand = null;
  }
}

function handleCompanionCueQuiz(request, response, url) {
  if (request.method === 'OPTIONS') {
    response.writeHead(204, buildHeaders(request));
    response.end();
    return true;
  }

  const now = Date.now();
  pruneExpired(now);
  const sub = url.pathname.slice('/__desktop/v1/companion/cue-quiz/'.length);

  if (sub === 'push' && request.method === 'POST') {
    readJsonBody(request, (err, body) => {
      if (err) return sendJson(request, response, 400, { ok: false, error: err.message });
      const promptText = typeof body.promptText === 'string' ? body.promptText.trim().slice(0, 24_000) : '';
      if (!promptText) return sendJson(request, response, 400, { ok: false, error: '缺少发题内容' });
      sendSeq += 1;
      const cueId = typeof body.cueId === 'string' ? body.cueId.slice(0, 200) : '';
      const subjectName = typeof body.subjectName === 'string' ? body.subjectName.slice(0, 120) : '';
      const unit = typeof body.unit === 'string' ? body.unit.slice(0, 160) : '';
      const cardPrompt = typeof body.cardPrompt === 'string' ? body.cardPrompt.slice(0, 500) : '';
      const index = Number.isInteger(body.index) ? body.index : 0;
      const total = Number.isInteger(body.total) ? body.total : 0;
      const mode = body.mode === 'new' ? 'new' : 'reuse';
      const isFirstInSession = body.isFirstInSession === true;

      pendingSend = {
        seq: sendSeq,
        cueId,
        subjectName,
        unit,
        index,
        total,
        cardPrompt,
        promptText,
        mode,
        isFirstInSession,
        createdAt: Date.now(),
      };
      sessionMeta = {
        active: true,
        cueId,
        subjectName,
        unit,
        index,
        total,
        cardPrompt,
        updatedAt: Date.now(),
      };
      return sendJson(request, response, 200, {
        ok: true,
        seq: sendSeq,
        companionOnline: isCompanionOnline(),
      });
    });
    return true;
  }

  if (sub === 'sync-meta' && request.method === 'POST') {
    readJsonBody(request, (err, body) => {
      if (err) return sendJson(request, response, 400, { ok: false, error: err.message });
      sessionMeta = {
        active: body.active !== false,
        cueId: typeof body.cueId === 'string' ? body.cueId.slice(0, 200) : sessionMeta.cueId,
        subjectName: typeof body.subjectName === 'string' ? body.subjectName.slice(0, 120) : sessionMeta.subjectName,
        unit: typeof body.unit === 'string' ? body.unit.slice(0, 160) : sessionMeta.unit,
        index: Number.isInteger(body.index) ? body.index : sessionMeta.index,
        total: Number.isInteger(body.total) ? body.total : sessionMeta.total,
        cardPrompt: typeof body.cardPrompt === 'string' ? body.cardPrompt.slice(0, 500) : sessionMeta.cardPrompt,
        updatedAt: Date.now(),
      };
      return sendJson(request, response, 200, {
        ok: true,
        sessionMeta,
        companionOnline: isCompanionOnline(),
      });
    });
    return true;
  }

  if (sub === 'pull' && request.method === 'GET') {
    companionHeartbeatAt = now;
    const afterSeq = Number(url.searchParams.get('afterSeq') || '0') || 0;
    const nextSend = pendingSend && pendingSend.seq > afterSeq ? pendingSend : null;
    return sendJson(request, response, 200, {
      ok: true,
      pendingSend: nextSend,
      sessionMeta,
    });
  }

  if (sub === 'ack' && request.method === 'POST') {
    companionHeartbeatAt = now;
    readJsonBody(request, (err, body) => {
      if (err) return sendJson(request, response, 400, { ok: false, error: err.message });
      const seq = Number(body.seq || 0);
      lastAck = {
        seq,
        ok: body.ok !== false,
        tabUrl: typeof body.tabUrl === 'string' ? body.tabUrl.slice(0, 400) : '',
        error: typeof body.error === 'string' ? body.error.slice(0, 400) : '',
        at: Date.now(),
      };
      if (pendingSend && seq >= pendingSend.seq) {
        pendingSend = null;
      }
      return sendJson(request, response, 200, { ok: true });
    });
    return true;
  }

  if (sub === 'command' && request.method === 'POST') {
    companionHeartbeatAt = now;
    readJsonBody(request, (err, body) => {
      if (err) return sendJson(request, response, 400, { ok: false, error: err.message });
      const allowedTypes = new Set(['next', 'prev', 'skip', 'rate', 'send-current', 'close']);
      const type = typeof body.type === 'string' && allowedTypes.has(body.type) ? body.type : '';
      if (!type) return sendJson(request, response, 400, { ok: false, error: '无效的控制指令' });
      if (type === 'close') {
        sessionMeta = { ...sessionMeta, active: false, updatedAt: Date.now() };
      }
      cmdSeq += 1;
      const status = body.status === 'stable' || body.status === 'partial' || body.status === 'unclear' ? body.status : undefined;
      const grade = body.grade === 1 || body.grade === 2 || body.grade === 3 || body.grade === 4 ? body.grade : undefined;
      pendingCommand = {
        seq: cmdSeq,
        type,
        cueId: typeof body.cueId === 'string' ? body.cueId.slice(0, 200) : '',
        ...(status ? { status } : {}),
        ...(grade ? { grade } : {}),
        autoSendNext: body.autoSendNext === true,
        advanceAfter: body.advanceAfter !== false,
        createdAt: Date.now(),
      };
      return sendJson(request, response, 200, { ok: true, seq: cmdSeq });
    });
    return true;
  }

  if (sub === 'status' && request.method === 'GET') {
    const afterCmdSeq = Number(url.searchParams.get('afterCmdSeq') || '0') || 0;
    const nextCommand = pendingCommand && pendingCommand.seq > afterCmdSeq ? pendingCommand : null;
    if (nextCommand) {
      // Consume once Desktop reads a newer command
      pendingCommand = null;
    }
    return sendJson(request, response, 200, {
      ok: true,
      companionOnline: isCompanionOnline(now),
      lastAck,
      pendingCommand: nextCommand,
      sessionMeta,
    });
  }

  if (sub === 'session-end' && request.method === 'POST') {
    sessionMeta = { ...sessionMeta, active: false, updatedAt: now };
    pendingSend = null;
    return sendJson(request, response, 200, { ok: true });
  }

  return sendJson(request, response, 404, { ok: false, error: '未知的 CUE 考评联动接口' });
}

module.exports = { handleCompanionCueQuiz };
