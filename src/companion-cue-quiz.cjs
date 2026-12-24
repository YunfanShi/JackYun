'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const MAX_BODY = 256 * 1024;
const SEND_TTL_MS = 90_000;
// Keep queued Companion commands (e.g. ratings) for 24 hours and persist to disk so app restarts/reinstalls never drop progress
const COMMAND_TTL_MS = 24 * 60 * 60_000;
const MAX_QUEUED_COMMANDS = 200;
const ONLINE_WINDOW_MS = 12_000;

function getStateFilePath() {
  const baseDir = String(process.env.JACKYUN_DATA_DIR || '').trim()
    || path.join(os.homedir(), 'Library', 'Application Support', 'top.jackyun.desktop');
  return path.join(baseDir, 'companion-cue-quiz-state.json');
}

const serverBootId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
let sendSeq = 0;
let cmdSeq = 0;
let companionHeartbeatAt = 0;
let pendingSend = null;
let lastAck = null;
let sessionMeta = {
  active: false,
  sessionMode: 'single',
  aiStyle: 'batch-qa',
  aiInputMode: 'voice',
  batchNumber: 0,
  cueId: '',
  subjectName: '',
  unit: '',
  index: 0,
  total: 0,
  cardPrompt: '',
  promptText: '',
  batchItems: [],
  remainingCount: 0,
  updatedAt: 0,
};
let pendingCommands = [];

function savePersistedState() {
  try {
    const filePath = getStateFilePath();
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmpPath = `${filePath}.${process.pid}.tmp`;
    const payload = JSON.stringify({
      version: 1,
      savedAt: Date.now(),
      sessionMeta,
      pendingCommands,
    });
    fs.writeFileSync(tmpPath, payload, 'utf8');
    fs.renameSync(tmpPath, filePath);
  } catch {
    // Non-fatal persistence fallback
  }
}

function loadPersistedState() {
  try {
    const filePath = getStateFilePath();
    if (!fs.existsSync(filePath)) return;
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && parsed.sessionMeta && typeof parsed.sessionMeta === 'object') {
      const m = parsed.sessionMeta;
      sessionMeta = {
        active: Boolean(m.active),
        sessionMode: m.sessionMode === 'ai-batch' ? 'ai-batch' : 'single',
        aiStyle: sanitizeAiStyle(m.aiStyle),
        aiInputMode: m.aiInputMode === 'silent' ? 'silent' : 'voice',
        batchNumber: Number.isInteger(m.batchNumber) && m.batchNumber >= 0 ? m.batchNumber : 0,
        cueId: typeof m.cueId === 'string' ? m.cueId.slice(0, 200) : '',
        subjectName: typeof m.subjectName === 'string' ? m.subjectName.slice(0, 120) : '',
        unit: typeof m.unit === 'string' ? m.unit.slice(0, 160) : '',
        index: Number.isInteger(m.index) ? m.index : 0,
        total: Number.isInteger(m.total) ? m.total : 0,
        cardPrompt: typeof m.cardPrompt === 'string' ? m.cardPrompt.slice(0, 500) : '',
        promptText: typeof m.promptText === 'string' ? m.promptText.slice(0, 24_000) : '',
        batchItems: sanitizeBatchItems(m.batchItems),
        remainingCount: Number.isInteger(m.remainingCount) && m.remainingCount >= 0 ? m.remainingCount : 0,
        updatedAt: Number.isFinite(Number(m.updatedAt)) ? Number(m.updatedAt) : Date.now(),
      };
    }
    if (Array.isArray(parsed?.pendingCommands)) {
      const now = Date.now();
      pendingCommands = parsed.pendingCommands
        .filter((item) => item && typeof item === 'object' && now - Number(item.createdAt || 0) <= COMMAND_TTL_MS)
        .slice(-MAX_QUEUED_COMMANDS);
      for (const c of pendingCommands) {
        if (Number(c.seq) > cmdSeq) cmdSeq = Number(c.seq);
      }
    }
  } catch {
    // Ignore corrupted state file
  }
}

loadPersistedState();

function sanitizeAiStyle(raw) {
  return raw === 'scenario' || raw === 'feynman' ? raw : 'batch-qa';
}

function sanitizeBatchItems(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, 15)
    .map((item, idx) => {
      if (!item || typeof item !== 'object') return null;
      const cueId = typeof item.cueId === 'string' ? item.cueId.trim().slice(0, 200) : '';
      if (!cueId) return null;
      const slot = Number.isInteger(item.slot) && item.slot > 0 ? item.slot : idx + 1;
      const ratedGrade = item.ratedGrade === 1 || item.ratedGrade === 2 || item.ratedGrade === 3 || item.ratedGrade === 4
        ? item.ratedGrade
        : undefined;
      const code = typeof item.code === 'string' && item.code.trim() ? item.code.trim().slice(0, 24) : '';
      const markingPoints = Array.isArray(item.markingPoints)
        ? item.markingPoints.filter((p) => typeof p === 'string' && p.trim()).map((p) => p.trim().slice(0, 180)).slice(0, 8)
        : [];
      const hitPoints = Array.isArray(item.hitPoints)
        ? item.hitPoints.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n >= 1 && n <= 12)
        : [];
      const missedPoints = Array.isArray(item.missedPoints)
        ? item.missedPoints.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n >= 1 && n <= 12)
        : [];
      return {
        slot,
        ...(code ? { code } : {}),
        cueId,
        subjectName: typeof item.subjectName === 'string' ? item.subjectName.slice(0, 120) : '',
        unit: typeof item.unit === 'string' ? item.unit.slice(0, 160) : '',
        prompt: typeof item.prompt === 'string' ? item.prompt.slice(0, 280) : '',
        ...(markingPoints.length ? { markingPoints } : {}),
        ...(hitPoints.length ? { hitPoints } : {}),
        ...(missedPoints.length ? { missedPoints } : {}),
        ...(item.isRetry ? { isRetry: true } : {}),
        ...(ratedGrade ? { ratedGrade } : {}),
      };
    })
    .filter(Boolean);
}

function buildPublicMeta() {
  return {
    active: sessionMeta.active,
    sessionMode: sessionMeta.sessionMode || 'single',
    aiStyle: sessionMeta.aiStyle || 'batch-qa',
    aiInputMode: sessionMeta.aiInputMode === 'silent' ? 'silent' : 'voice',
    batchNumber: Number.isInteger(sessionMeta.batchNumber) ? sessionMeta.batchNumber : 0,
    cueId: sessionMeta.cueId,
    subjectName: sessionMeta.subjectName,
    unit: sessionMeta.unit,
    index: sessionMeta.index,
    total: sessionMeta.total,
    cardPrompt: sessionMeta.cardPrompt,
    batchItems: Array.isArray(sessionMeta.batchItems) ? sessionMeta.batchItems : [],
    remainingCount: Number.isFinite(sessionMeta.remainingCount) ? sessionMeta.remainingCount : 0,
    updatedAt: sessionMeta.updatedAt,
  };
}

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
  if (pendingCommands.length > 0) {
    pendingCommands = pendingCommands.filter((item) => now - item.createdAt <= COMMAND_TTL_MS);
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
      const sessionMode = body.sessionMode === 'ai-batch' ? 'ai-batch' : 'single';
      const aiStyle = sanitizeAiStyle(body.aiStyle);
      const aiInputMode = body.aiInputMode === 'silent' ? 'silent' : 'voice';
      const batchNumber = Number.isInteger(body.batchNumber) && body.batchNumber >= 0
        ? body.batchNumber
        : (sessionMode === 'ai-batch' ? Math.max(1, sessionMeta.batchNumber || 1) : 0);
      const batchItems = sessionMode === 'ai-batch' ? sanitizeBatchItems(body.batchItems) : [];
      const remainingCount = Number.isInteger(body.remainingCount) && body.remainingCount >= 0 ? body.remainingCount : 0;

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
        sessionMode,
        aiStyle,
        aiInputMode,
        batchNumber,
        batchItems,
        remainingCount,
        createdAt: Date.now(),
      };
      sessionMeta = {
        active: true,
        sessionMode,
        aiStyle,
        aiInputMode,
        batchNumber,
        cueId,
        subjectName,
        unit,
        index,
        total,
        cardPrompt,
        promptText,
        batchItems,
        remainingCount,
        updatedAt: Date.now(),
      };
      savePersistedState();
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
      const nextSessionMode = body.sessionMode === 'ai-batch' || body.sessionMode === 'single'
        ? body.sessionMode
        : sessionMeta.sessionMode;
      const nextAiStyle = body.aiStyle ? sanitizeAiStyle(body.aiStyle) : sessionMeta.aiStyle;
      const nextBatchItems = Array.isArray(body.batchItems)
        ? sanitizeBatchItems(body.batchItems)
        : (nextSessionMode === 'ai-batch' ? sessionMeta.batchItems : []);
      const nextRemaining = Number.isInteger(body.remainingCount) && body.remainingCount >= 0
        ? body.remainingCount
        : sessionMeta.remainingCount;
      sessionMeta = {
        active: body.active !== false,
        sessionMode: nextSessionMode,
        aiStyle: nextAiStyle,
        aiInputMode: body.aiInputMode === 'silent' || body.aiInputMode === 'voice' ? body.aiInputMode : sessionMeta.aiInputMode,
        batchNumber: Number.isInteger(body.batchNumber) && body.batchNumber >= 0 ? body.batchNumber : sessionMeta.batchNumber,
        cueId: nextCueId,
        subjectName: typeof body.subjectName === 'string' ? body.subjectName.slice(0, 120) : sessionMeta.subjectName,
        unit: typeof body.unit === 'string' ? body.unit.slice(0, 160) : sessionMeta.unit,
        index: Number.isInteger(body.index) ? body.index : sessionMeta.index,
        total: Number.isInteger(body.total) ? body.total : sessionMeta.total,
        cardPrompt: typeof body.cardPrompt === 'string' ? body.cardPrompt.slice(0, 500) : sessionMeta.cardPrompt,
        promptText: nextPromptText,
        batchItems: nextBatchItems,
        remainingCount: nextRemaining,
        updatedAt: Date.now(),
      };
      savePersistedState();
      return sendJson(request, response, 200, {
        ok: true,
        serverBootId,
        sessionMeta: buildPublicMeta(),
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
    return sendJson(request, response, 200, {
      ok: true,
      serverBootId,
      pendingSend: nextSend,
      sessionMeta: buildPublicMeta(),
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
      const allowedTypes = new Set(['next', 'prev', 'skip', 'rate', 'batch-rate', 'clear-rating', 'request-next-batch', 'finish-session', 'send-current', 'upgrade-points', 'close']);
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
      const ratings = type === 'batch-rate' && Array.isArray(body.ratings)
        ? body.ratings
            .slice(0, 15)
            .map((r) => {
              if (!r || typeof r !== 'object') return null;
              const cid = typeof r.cueId === 'string' ? r.cueId.trim().slice(0, 200) : '';
              const g = r.grade === 1 || r.grade === 2 || r.grade === 3 || r.grade === 4 ? r.grade : 0;
              if (!cid || !g) return null;
              const st = g === 1 ? 'unclear' : g === 2 ? 'partial' : 'stable';
              const note = typeof r.note === 'string' && r.note.trim() ? r.note.trim().slice(0, 200) : undefined;
              const hitPoints = Array.isArray(r.hitPoints)
                ? r.hitPoints.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n >= 1 && n <= 12)
                : undefined;
              const missedPoints = Array.isArray(r.missedPoints)
                ? r.missedPoints.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n >= 1 && n <= 12)
                : undefined;
              return {
                cueId: cid,
                grade: g,
                status: st,
                ...(note ? { note } : {}),
                ...(hitPoints && hitPoints.length ? { hitPoints } : {}),
                ...(missedPoints && missedPoints.length ? { missedPoints } : {}),
              };
            })
            .filter(Boolean)
        : undefined;
      if (type === 'clear-rating' && reqCueId && Array.isArray(sessionMeta.batchItems)) {
        sessionMeta = {
          ...sessionMeta,
          batchItems: sessionMeta.batchItems.map((item) => {
            if (item.cueId !== reqCueId) return item;
            const copy = { ...item };
            delete copy.ratedGrade;
            delete copy.hitPoints;
            delete copy.missedPoints;
            return copy;
          }),
          updatedAt: Date.now(),
        };
        savePersistedState();
        return sendJson(request, response, 200, {
          ok: true,
          serverBootId,
          sessionMeta: buildPublicMeta(),
        });
      }
      if (type === 'batch-rate' && ratings && ratings.length && Array.isArray(sessionMeta.batchItems)) {
        const ratingMap = new Map(ratings.map((r) => [r.cueId, r]));
        sessionMeta = {
          ...sessionMeta,
          batchItems: sessionMeta.batchItems.map((item) => {
            const matched = ratingMap.get(item.cueId);
            if (!matched) return item;
            return {
              ...item,
              ratedGrade: matched.grade,
              ...(matched.hitPoints ? { hitPoints: matched.hitPoints } : {}),
              ...(matched.missedPoints ? { missedPoints: matched.missedPoints } : {}),
            };
          }),
          updatedAt: Date.now(),
        };
      }
      const aiStyle = type === 'request-next-batch' && body.aiStyle ? sanitizeAiStyle(body.aiStyle) : undefined;
      const cmdItem = {
        seq,
        type,
        cueId: reqCueId,
        ...(status ? { status } : {}),
        ...(grade ? { grade } : {}),
        ...(ratings && ratings.length ? { ratings } : {}),
        ...(aiStyle ? { aiStyle } : {}),
        ...(markingPoints && markingPoints.length ? { markingPoints } : {}),
        ...(weakPoints && weakPoints.length ? { weakPoints } : {}),
        autoSendNext: body.autoSendNext === true,
        advanceAfter: body.advanceAfter !== false,
        createdAt: Date.now(),
      };
      pendingCommands.push(cmdItem);
      if (pendingCommands.length > MAX_QUEUED_COMMANDS) {
        pendingCommands = pendingCommands.slice(-MAX_QUEUED_COMMANDS);
      }
      savePersistedState();
      return sendJson(request, response, 200, {
        ok: true,
        seq,
        serverBootId,
        queued: pendingCommands.length,
        sessionMeta: buildPublicMeta(),
      });
    });
    return true;
  }

  if (sub === 'status' && request.method === 'GET') {
    const afterCmdSeq = Number(url.searchParams.get('afterCmdSeq') || '0') || 0;
    const effectiveAfterCmdSeq = afterCmdSeq > cmdSeq ? 0 : afterCmdSeq;
    const nextCommands = pendingCommands.filter((item) => item.seq > effectiveAfterCmdSeq);
    if (nextCommands.length > 0) {
      // Consume all delivered commands once Desktop reads them
      const maxDeliveredSeq = nextCommands[nextCommands.length - 1].seq;
      pendingCommands = pendingCommands.filter((item) => item.seq > maxDeliveredSeq);
      savePersistedState();
    }
    return sendJson(request, response, 200, {
      ok: true,
      serverBootId,
      companionOnline: isCompanionOnline(now),
      lastAck,
      pendingCommand: nextCommands[0] ?? null,
      pendingCommands: nextCommands,
      sessionMeta: buildPublicMeta(),
    });
  }

  if (sub === 'session-end' && request.method === 'POST') {
    sessionMeta = { ...sessionMeta, active: false, updatedAt: now };
    pendingSend = null;
    savePersistedState();
    return sendJson(request, response, 200, { ok: true });
  }

  return sendJson(request, response, 404, { ok: false, error: '未知的 CUE 考评联动接口' });
}

module.exports = { handleCompanionCueQuiz };
