'use strict';

const MAX_BODY = 256 * 1024;
const SEND_TTL_MS = 90_000;
const COMMAND_TTL_MS = 30_000;
const ONLINE_WINDOW_MS = 12_000;

const serverBootId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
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
  promptText: '',
  updatedAt: 0,
};
let pendingCommand = null;

function nextSendSeq() {
  sendSeq = Math.max(sendSeq + 1, Date.now());
  return sendSeq;
}

function nextCmdSeq() {
  cmdSeq = Math.max(cmdSeq + 1, Date.now());
  return cmdSeq;
}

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
      const seq = nextSendSeq();
      const cueId = typeof body.cueId === 'string' ? body.cueId.slice(0, 200) : '';
      const subjectName = typeof body.subjectName === 'string' ? body.subjectName.slice(0, 120) : '';
      const unit = typeof body.unit === 'string' ? body.unit.slice(0, 160) : '';
      const cardPrompt = typeof body.cardPrompt === 'string' ? body.cardPrompt.slice(0, 500) : '';
      const index = Number.isInteger(body.index) ? body.index : 0;
      const total = Number.isInteger(body.total) ? body.total : 0;
      const mode = body.mode === 'new' ? 'new' : 'reuse';
      const isFirstInSession = body.isFirstInSession === true;

      pendingSend = {
        seq,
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
        promptText,
        updatedAt: Date.now(),
      };
      return sendJson(request, response, 200, {
        ok: true,
        seq,
        serverBootId,
        companionOnline: isCompanionOnline(),
      });
    });
    return true;
  }

  if (sub === 'sync-meta' && request.method === 'POST') {
    readJsonBody(request, (err, body) => {
      if (err) return sendJson(request, response, 400, { ok: false, error: err.message });
      const nextCueId = typeof body.cueId === 'string' ? body.cueId.slice(0, 200) : sessionMeta.cueId;
      const nextPromptText = typeof body.promptText === 'string' && body.promptText.trim()
        ? body.promptText.trim().slice(0, 24_000)
        : (nextCueId === sessionMeta.cueId ? sessionMeta.promptText : '');
      sessionMeta = {
        active: body.active !== false,
        cueId: nextCueId,
        subjectName: typeof body.subjectName === 'string' ? body.subjectName.slice(0, 120) : sessionMeta.subjectName,
        unit: typeof body.unit === 'string' ? body.unit.slice(0, 160) : sessionMeta.unit,
        index: Number.isInteger(body.index) ? body.index : sessionMeta.index,
        total: Number.isInteger(body.total) ? body.total : sessionMeta.total,
        cardPrompt: typeof body.cardPrompt === 'string' ? body.cardPrompt.slice(0, 500) : sessionMeta.cardPrompt,
        promptText: nextPromptText,
        updatedAt: Date.now(),
      };
      const publicMeta = {
        active: sessionMeta.active,
        cueId: sessionMeta.cueId,
        subjectName: sessionMeta.subjectName,
        unit: sessionMeta.unit,
        index: sessionMeta.index,
        total: sessionMeta.total,
        cardPrompt: sessionMeta.cardPrompt,
        updatedAt: sessionMeta.updatedAt,
      };
      return sendJson(request, response, 200, {
        ok: true,
        serverBootId,
        sessionMeta: publicMeta,
        companionOnline: isCompanionOnline(),
      });
    });
    return true;
  }

  if (sub === 'pull' && request.method === 'GET') {
    companionHeartbeatAt = now;
    const afterSeq = Number(url.searchParams.get('afterSeq') || '0') || 0;
    // Recover seamlessly if Desktop restarted and sendSeq is lower than a stale client afterSeq
    const effectiveAfterSeq = afterSeq > sendSeq ? 0 : afterSeq;
    const nextSend = pendingSend && pendingSend.seq > effectiveAfterSeq ? pendingSend : null;
    const publicMeta = {
      active: sessionMeta.active,
      cueId: sessionMeta.cueId,
      subjectName: sessionMeta.subjectName,
      unit: sessionMeta.unit,
      index: sessionMeta.index,
      total: sessionMeta.total,
      cardPrompt: sessionMeta.cardPrompt,
      updatedAt: sessionMeta.updatedAt,
    };
    return sendJson(request, response, 200, {
      ok: true,
      serverBootId,
      pendingSend: nextSend,
      sessionMeta: publicMeta,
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
      const allowedTypes = new Set(['next', 'prev', 'skip', 'rate', 'send-current', 'upgrade-points', 'close']);
      const type = typeof body.type === 'string' && allowedTypes.has(body.type) ? body.type : '';
      if (!type) return sendJson(request, response, 400, { ok: false, error: '无效的控制指令' });
      const reqCueId = typeof body.cueId === 'string' ? body.cueId.slice(0, 200) : '';
      if (type === 'close') {
        sessionMeta = { ...sessionMeta, active: false, updatedAt: Date.now() };
      }
      // Fast-path for "发本题给 AI": if Desktop already synced current card's promptText,
      // promote it directly into pendingSend and return immediateJob so Companion never stalls
      // waiting for a backgrounded Desktop WKWebView setInterval!
      if (
        type === 'send-current' &&
        sessionMeta.active &&
        sessionMeta.promptText &&
        (!reqCueId || reqCueId === sessionMeta.cueId)
      ) {
        const seq = nextSendSeq();
        const immediateJob = {
          seq,
          cueId: sessionMeta.cueId,
          subjectName: sessionMeta.subjectName,
          unit: sessionMeta.unit,
          index: sessionMeta.index,
          total: sessionMeta.total,
          cardPrompt: sessionMeta.cardPrompt,
          promptText: sessionMeta.promptText,
          mode: 'reuse',
          isFirstInSession: false,
          createdAt: Date.now(),
        };
        pendingSend = immediateJob;
        return sendJson(request, response, 200, {
          ok: true,
          seq,
          serverBootId,
          immediateJob,
        });
      }
      const seq = nextCmdSeq();
      const status = body.status === 'stable' || body.status === 'partial' || body.status === 'unclear' ? body.status : undefined;
      const grade = body.grade === 1 || body.grade === 2 || body.grade === 3 || body.grade === 4 ? body.grade : undefined;
      const markingPoints = Array.isArray(body.markingPoints)
        ? body.markingPoints
            .filter((p) => typeof p === 'string' && p.trim().length >= 2)
            .map((p) => p.trim().slice(0, 240))
            .slice(0, 8)
        : undefined;
      const weakPoints = Array.isArray(body.weakPoints)
        ? body.weakPoints
            .filter((p) => typeof p === 'string' && p.trim().length >= 2)
            .map((p) => p.trim().slice(0, 180))
            .slice(0, 6)
        : undefined;
      pendingCommand = {
        seq,
        type,
        cueId: reqCueId,
        ...(status ? { status } : {}),
        ...(grade ? { grade } : {}),
        ...(markingPoints && markingPoints.length ? { markingPoints } : {}),
        ...(weakPoints && weakPoints.length ? { weakPoints } : {}),
        autoSendNext: body.autoSendNext === true,
        advanceAfter: body.advanceAfter !== false,
        createdAt: Date.now(),
      };
      return sendJson(request, response, 200, { ok: true, seq, serverBootId });
    });
    return true;
  }

  if (sub === 'status' && request.method === 'GET') {
    const afterCmdSeq = Number(url.searchParams.get('afterCmdSeq') || '0') || 0;
    const effectiveAfterCmdSeq = afterCmdSeq > cmdSeq ? 0 : afterCmdSeq;
    const nextCommand = pendingCommand && pendingCommand.seq > effectiveAfterCmdSeq ? pendingCommand : null;
    if (nextCommand) {
      // Consume once Desktop reads a newer command
      pendingCommand = null;
    }
    const publicMeta = {
      active: sessionMeta.active,
      cueId: sessionMeta.cueId,
      subjectName: sessionMeta.subjectName,
      unit: sessionMeta.unit,
      index: sessionMeta.index,
      total: sessionMeta.total,
      cardPrompt: sessionMeta.cardPrompt,
      updatedAt: sessionMeta.updatedAt,
    };
    return sendJson(request, response, 200, {
      ok: true,
      serverBootId,
      companionOnline: isCompanionOnline(now),
      lastAck,
      pendingCommand: nextCommand,
      sessionMeta: publicMeta,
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
