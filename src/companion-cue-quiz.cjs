'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');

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
  activeCodes: [],
  remainingCount: 0,
  pendingPatchCount: 0,
  lastActivityText: '',
  lastActivityAt: 0,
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
        ...(typeof item.answer === 'string' && item.answer.trim() ? { answer: item.answer.trim().slice(0, 1200) } : {}),
        ...(typeof item.subtitle === 'string' && item.subtitle.trim() ? { subtitle: item.subtitle.trim().slice(0, 280) } : {}),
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
    activeCodes: Array.isArray(sessionMeta.activeCodes) ? sessionMeta.activeCodes : [],
    remainingCount: Number.isFinite(sessionMeta.remainingCount) ? sessionMeta.remainingCount : 0,
    pendingPatchCount: Number.isFinite(sessionMeta.pendingPatchCount) ? sessionMeta.pendingPatchCount : 0,
    lastActivityText: typeof sessionMeta.lastActivityText === 'string' ? sessionMeta.lastActivityText : '',
    lastActivityAt: Number.isFinite(sessionMeta.lastActivityAt) ? sessionMeta.lastActivityAt : 0,
    updatedAt: sessionMeta.updatedAt,
  };
}

function buildSplitFeynmanPrompt(picked, batchNum, remainingAfter) {
  const cardsBlock = picked
    .map((c, i) => {
      const code = `B${batchNum}-${i + 1}`;
      const lines = [`[${code}] [${c.subjectName || '未分类'}${c.unit ? ' · ' + c.unit : ''}] ${c.prompt || ''}`];
      if (c.subtitle) lines.push(`   补充：${c.subtitle}`);
      if (c.answer) lines.push(`   参考答案（保密）：${c.answer}`);
      if (Array.isArray(c.markingPoints) && c.markingPoints.length) {
        lines.push(`   关键得分点（保密·按 M1/M2… 编号核对）：${c.markingPoints.slice(0, 6).map((p, idx) => `M${idx + 1}:${p}`).join(' | ')}`);
      }
      if (Array.isArray(c.weakPoints) && c.weakPoints.length) {
        lines.push(`   上次易错提醒（保密）：${c.weakPoints.join('；')}`);
      }
      return lines.join('\n');
    })
    .join('\n\n');

  return [
    `【JackYun AI 主导 CUE 复习 · 第 ${batchNum} 批（共 ${picked.length} 题，后续还有 ${remainingAfter} 题）】`,
    '目标是帮我**真正搞懂并考场拿满分**，不需要角色扮演，保持自然、像靠谱私教一样的直接交流。',
    '',
    '【1. 英文学科必须双语提问（严禁把英文题翻成纯中文问！）】：',
    '- 凡是英文原题或 A-Level / IAL 学科（CS / Physics / Math / IELTS），**提问必须保留英文原题干或关键英文专业术语**（可附 1 句简短中文辅助理解，严禁把定义词/术语全部翻成纯中文问）。',
    '- 每题给出具体场景/前提条件，明确指出需要回答哪 1–2 个具体点，绝不剧透答案或得分点原文；每题开头务必带上唯一编号（如 `B' + batchNum + '-1`）。',
    '',
    '【2. 逐句核对原话 · OWTE 意译得分 · 区分未学/超纲内容】：',
    '- **严禁曲解原话**：评分和讲解前逐字核对我刚才的回答，我已经说对的观点严禁反诬为“误区”！',
    '- 除明确要求 `Define / 严格定义` 的题外，其余解释/原理题**只要大白话说出等价核心逻辑即算命中 `M+`**，次要半句只做考场加分提醒不死板判 `✗`。',
    '- 若我明确说某点「老师没教/没学过」，属于未学内容而非遗忘，按已学范围评定通过，不扣分，并可顺手用下方 `[[JY_EDIT: ...]]` 提议移出超纲采分点。',
    '- 我用语音转文字作答，若方向对、只差半步或疑似识别错字，可无剧透连续引导追问 1–3 轮帮我自己悟出，未定分前先不输出 `[[JY: ...]]`。',
    '',
    '【3. 讲透再刹车（英文题必须给英文考场标准定义/答案 + 关键术语）】：',
    '- 只要本轮有任意一题没拿到 A（答错/混淆/漏关键点）：① 按讲解前独立表现锁分；② 对照我原话指出「哪里错了/漏了什么」；③ **英文学科必须同时给出：中文白话原理解释 + 英文考场标准定义/答案（Mark Scheme 级可直接照写）+ 核心英文关键词 + 1 个例子 + 1 句口诀**；④ **在本条回复停住问我“明白了吗？”**，绝不在同条回复末尾直接抛下一组新题！',
    '',
    '【4. 严格明确的 A / B / C / D 四档评分标准（绝不与题面得分混用 · 提示救回不算对）】：',
    '- **【铁律 · 提示救回 ≠ 独立掌握】**：凡是我**先选错/答错概念、靠你给出公式/原理/思路提示后才改对的得分点**，一律算独立作答失败，**必须记入 `M-` 纳入后续间隔复习，严禁标为 `M+` 或给满分**！只要核心点是靠提示改对的，最高只能评 **C（模糊）**，**严禁评 B 或 A**！',
    '- **A（秒过）**：首次独立回答即命中全部核心得分点（100% 或仅极微表述差异），无须追问、无提示、无概念错误；',
    '- **B（想起）**：**没有任何概念错误、也未靠你给公式/思路提示**，仅首次表达漏说 1 个次要细节，经一句中立追问（如“还有补充吗？”）自己补全，或首次独立命中 ≥ 75% 核心得分点；',
    '- **C（模糊）**：首次独立只答对部分（约 30%–70%）、存在概念混淆/选错方向，或**先答错后经你给出提示才改对**（改对的点记 `M-`）；',
    '- **D（忘了）**：完全答不上来、方向全错或直接说“不会”，需你完整从零讲解。',
    '- **【最高铁律 · 用户指定档位绝对优先】**：只要我明确说「这题给我评 A/B/C/D」或「我觉得这题算秒过/想起/模糊/忘了」，**无条件以我指定的档位为准**，立刻按我要求的档位输出 `[[JY: ...]]`！',
    '- 每轮有最终定分的题时，在回复最后一行写入（仍在追问未定分则不写）：',
    `[[JY: B${batchNum}-1=A|M+1,2, B${batchNum}-2=C(错因)|M+1|M-2]]`,
    '',
    '【5. 发现 CUE 题目/答案/采分点本身有误或太死板时（可提议修改，需我二次确认）】：',
    '- 如果讨论中发现某张 CUE 的**题干表述不清、参考答案有误/过时、或采分点过于死板/缺失**，先在正文跟我说明问题与修改建议；',
    '- 并在回复末尾附上修改提案标签（只写需要修改的字段，多项采分点用英文分号 `;` 隔开），右侧工作台会弹出**二次确认对比卡片**等我点同意后才会写入数据库：',
    `[[JY_EDIT: B${batchNum}-1 | prompt=改进后的题干 | answer=改进后的参考答案 | points=采分点1; 采分点2; 采分点3 | reason=原题干歧义/采分点补全]]`,
    '',
    '--- 本批 CUE 题库（参考答案先保密）---',
    cardsBlock,
    '',
    '请按上面规范，清晰地向我发起第一波提问！',
  ].join('\n');
}

function launchChromeChatGpt() {
  if (process.platform !== 'darwin') return;
  execFile('/usr/bin/open', ['-a', 'Google Chrome', 'https://chatgpt.com/'], (err) => {
    if (err) {
      execFile('/usr/bin/open', ['https://chatgpt.com/'], () => {});
    }
  });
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
        const gradeLabels = { 1: '忘了', 2: '模糊', 3: '想起', 4: '秒过' };
        const summaryTags = [];
        sessionMeta = {
          ...sessionMeta,
          batchItems: sessionMeta.batchItems.map((item) => {
            const matched = ratingMap.get(item.cueId);
            if (!matched) return item;
            summaryTags.push(`${item.code || `#${item.slot}`} ${gradeLabels[matched.grade] || ''}`);
            return {
              ...item,
              ratedGrade: matched.grade,
              ...(matched.hitPoints ? { hitPoints: matched.hitPoints } : {}),
              ...(matched.missedPoints ? { missedPoints: matched.missedPoints } : {}),
            };
          }),
          lastActivityText: summaryTags.length ? `已同步 ${summaryTags.slice(0, 3).join(' · ')}` : sessionMeta.lastActivityText,
          lastActivityAt: Date.now(),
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

  // Read-only live snapshot for Dynamic Island / HUDs (NEVER consumes pendingCommands!)
  if (sub === 'live' && request.method === 'GET') {
    return sendJson(request, response, 200, {
      ok: true,
      serverBootId,
      companionOnline: isCompanionOnline(now),
      sessionMeta: buildPublicMeta(),
    });
  }

  // Apply a user-confirmed AI CUE edit patch (prompt / answer / markingPoints / subtitle) directly to SQLite
  if (sub === 'apply-patch' && request.method === 'POST') {
    readJsonBody(request, (err, body) => {
      if (err) return sendJson(request, response, 400, { ok: false, error: err.message });
      const cueId = typeof body.cueId === 'string' ? body.cueId.trim() : '';
      const rawPatch = body.patch && typeof body.patch === 'object' ? body.patch : {};
      if (!cueId) return sendJson(request, response, 400, { ok: false, error: '缺少 cueId' });
      const cleanPatch = {};
      if (typeof rawPatch.prompt === 'string' && rawPatch.prompt.trim()) cleanPatch.prompt = rawPatch.prompt.trim().slice(0, 1200);
      if (typeof rawPatch.answer === 'string' && rawPatch.answer.trim()) cleanPatch.answer = rawPatch.answer.trim().slice(0, 4000);
      if (typeof rawPatch.subtitle === 'string' && rawPatch.subtitle.trim()) cleanPatch.subtitle = rawPatch.subtitle.trim().slice(0, 400);
      if (Array.isArray(rawPatch.markingPoints) && rawPatch.markingPoints.length > 0) {
        const pts = rawPatch.markingPoints
          .filter((p) => typeof p === 'string' && p.trim().length >= 1)
          .map((p) => p.trim().slice(0, 240))
          .slice(0, 10);
        if (pts.length > 0) cleanPatch.markingPoints = pts;
      }
      if (Object.keys(cleanPatch).length === 0) {
        return sendJson(request, response, 400, { ok: false, error: '没有可应用的修改字段' });
      }
      try {
        const { openLearningDb } = require('./learning-db.cjs');
        const db = openLearningDb();
        const updated = db.updateCue(cueId, cleanPatch);
        if (Array.isArray(sessionMeta.batchItems)) {
          sessionMeta.batchItems = sessionMeta.batchItems.map((it) =>
            it.cueId === cueId
              ? {
                  ...it,
                  ...(cleanPatch.prompt ? { prompt: cleanPatch.prompt.slice(0, 280) } : {}),
                  ...(cleanPatch.answer ? { answer: cleanPatch.answer.slice(0, 1200) } : {}),
                  ...(cleanPatch.subtitle ? { subtitle: cleanPatch.subtitle.slice(0, 280) } : {}),
                  ...(cleanPatch.markingPoints ? { markingPoints: cleanPatch.markingPoints.slice(0, 8) } : {}),
                }
              : it
          );
        }
        const label = typeof body.code === 'string' && body.code.trim() ? body.code.trim() : 'CUE';
        sessionMeta.lastActivityText = `已更新 ${label} 题卡`;
        sessionMeta.lastActivityAt = Date.now();
        sessionMeta.updatedAt = Date.now();
        savePersistedState();
        return sendJson(request, response, 200, { ok: true, updated, sessionMeta: buildPublicMeta() });
      } catch (e) {
        return sendJson(request, response, 500, { ok: false, error: e?.message || '更新 CUE 失败' });
      }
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
    sessionMeta = { ...sessionMeta, active: false, activeCodes: [], updatedAt: now };
    pendingSend = null;
    savePersistedState();
    return sendJson(request, response, 200, { ok: true });
  }

  // Sync active wave codes & standalone batch state from Chrome Companion -> Desktop right-pane /float/feynman
  if (sub === 'sync-state' && request.method === 'POST') {
    readJsonBody(request, (err, body) => {
      if (err) return sendJson(request, response, 400, { ok: false, error: err.message });
      const activeCodes = Array.isArray(body.activeCodes)
        ? [...new Set(body.activeCodes.map((c) => String(c || '').trim().toUpperCase()).filter((c) => /^[BS]\d+-\d+$/.test(c)))].slice(0, 12)
        : null;
      const incomingItems = Array.isArray(body.batchItems) && body.batchItems.length > 0
        ? sanitizeBatchItems(body.batchItems)
        : null;
      sessionMeta = {
        ...sessionMeta,
        ...(typeof body.active === 'boolean' ? { active: body.active } : {}),
        ...(body.sessionMode === 'ai-batch' || body.sessionMode === 'single' ? { sessionMode: body.sessionMode } : {}),
        ...(Number.isInteger(body.batchNumber) && body.batchNumber > 0 ? { batchNumber: body.batchNumber } : {}),
        ...(typeof body.subjectName === 'string' && body.subjectName.trim() ? { subjectName: body.subjectName.trim().slice(0, 120) } : {}),
        ...(typeof body.unit === 'string' ? { unit: body.unit.trim().slice(0, 160) } : {}),
        ...(Number.isInteger(body.remainingCount) && body.remainingCount >= 0 ? { remainingCount: body.remainingCount } : {}),
        ...(incomingItems ? { batchItems: incomingItems, total: incomingItems.length, active: true, sessionMode: 'ai-batch' } : {}),
        ...(activeCodes ? { activeCodes } : {}),
        ...(Number.isInteger(body.pendingPatchCount) && body.pendingPatchCount >= 0 ? { pendingPatchCount: body.pendingPatchCount } : {}),
        ...(typeof body.lastActivityText === 'string' ? { lastActivityText: body.lastActivityText.trim().slice(0, 120), lastActivityAt: Date.now() } : {}),
        updatedAt: Date.now(),
      };
      savePersistedState();
      return sendJson(request, response, 200, { ok: true, serverBootId, sessionMeta: buildPublicMeta() });
    });
    return true;
  }

  // Send a direct follow-up message from Desktop /float/feynman -> ChatGPT on the left
  if (sub === 'send-message' && request.method === 'POST') {
    readJsonBody(request, (err, body) => {
      if (err) return sendJson(request, response, 400, { ok: false, error: err.message });
      const text = typeof body.promptText === 'string' ? body.promptText.trim() : '';
      if (!text) return sendJson(request, response, 400, { ok: false, error: '消息不能为空' });
      const seq = nextSendSeq();
      pendingSend = {
        seq,
        cueId: sessionMeta.cueId || '',
        subjectName: sessionMeta.subjectName || '',
        unit: sessionMeta.unit || '',
        index: sessionMeta.index || 0,
        total: sessionMeta.total || 0,
        cardPrompt: sessionMeta.cardPrompt || '',
        promptText: text.slice(0, 24_000),
        mode: 'reuse',
        isFirstInSession: false,
        createdAt: Date.now(),
      };
      if (body.openChrome && !isCompanionOnline(Date.now())) {
        launchChromeChatGpt();
      }
      return sendJson(request, response, 200, { ok: true, seq, companionOnline: isCompanionOnline(Date.now()) });
    });
    return true;
  }

  // 1-Click Split-Screen Feynman Review Launcher (works WITHOUT opening /schedule!)
  // Pulls due CUEs straight from SQLite, queues prompt, opens Chrome ChatGPT if needed, and opens /float/feynman
  if (sub === 'launch-split' && request.method === 'POST') {
    readJsonBody(request, (err, body) => {
      if (err) return sendJson(request, response, 400, { ok: false, error: err.message });
      try {
        const { getLearningDb } = require('./learning-db.cjs');
        const ldb = getLearningDb();
        const limit = Math.max(1, Math.min(12, Number(body.limit) || 10));
        const excludeIds = new Set(Array.isArray(body.excludeIds) ? body.excludeIds.map(String) : []);
        const qRes = ldb.queryCues({ dueOnly: true, limit: 40 });
        const dueIds = new Set((qRes?.items || []).map((c) => c.id));
        const snap = ldb.exportWorkspaceSnapshot?.();
        const allCues = Array.isArray(snap?.cues) ? snap.cues : [];
        let pool = allCues.filter((c) => c && dueIds.has(c.id) && !c.reviewSuspended && !excludeIds.has(c.id));
        if (pool.length === 0 && body.allowFallbackAll) {
          pool = allCues.filter((c) => c && !c.reviewSuspended && !excludeIds.has(c.id));
        }
        const picked = pool.slice(0, limit).map((c) => ({
          id: c.id,
          subjectName: c.subjectName || '未分类',
          unit: c.unit || '',
          prompt: c.prompt || '',
          subtitle: c.subtitle || '',
          answer: c.answer || '',
          markingPoints: Array.isArray(c.markingPoints) ? c.markingPoints.slice(0, 6) : [],
          weakPoints: Array.isArray(c.weakPoints)
            ? c.weakPoints.slice(-3).map((w) => (typeof w === 'string' ? w : w?.text || '')).filter(Boolean)
            : [],
        }));

        if (body.openWindow !== false) {
          try {
            const { openPresetWindow } = require('./window-api.cjs');
            openPresetWindow('feynman-study');
          } catch {}
        }

        if (picked.length === 0) {
          if (body.openChrome !== false) launchChromeChatGpt();
          return sendJson(request, response, 200, {
            ok: true,
            launched: true,
            emptyDue: true,
            companionOnline: isCompanionOnline(Date.now()),
            sessionMeta: buildPublicMeta(),
          });
        }

        const nextBatchNum = (Number(sessionMeta.batchNumber) || 0) + 1;
        const remainingAfter = Math.max(0, pool.length - picked.length);
        const batchItems = picked.map((c, idx) => ({
          slot: idx + 1,
          code: `B${nextBatchNum}-${idx + 1}`,
          cueId: c.id,
          subjectName: c.subjectName,
          unit: c.unit,
          prompt: c.prompt,
          subtitle: c.subtitle,
          answer: c.answer,
          markingPoints: c.markingPoints,
        }));
        const promptText = buildSplitFeynmanPrompt(picked, nextBatchNum, remainingAfter);
        const seq = nextSendSeq();
        sessionMeta = {
          active: true,
          sessionMode: 'ai-batch',
          aiStyle: 'feynman',
          aiInputMode: 'voice',
          batchNumber: nextBatchNum,
          cueId: picked[0].id,
          subjectName: picked[0].subjectName,
          unit: picked[0].unit,
          index: 0,
          total: picked.length,
          cardPrompt: picked[0].prompt,
          promptText,
          batchItems: sanitizeBatchItems(batchItems),
          activeCodes: [`B${nextBatchNum}-1`, ...(picked.length > 1 ? [`B${nextBatchNum}-2`] : [])],
          remainingCount: remainingAfter,
          updatedAt: Date.now(),
        };
        pendingSend = {
          seq,
          cueId: picked[0].id,
          subjectName: picked[0].subjectName,
          unit: picked[0].unit,
          index: 0,
          total: picked.length,
          cardPrompt: picked[0].prompt,
          promptText,
          mode: body.newChat ? 'new' : 'reuse',
          isFirstInSession: nextBatchNum === 1,
          createdAt: Date.now(),
        };
        savePersistedState();

        // Automatically open/focus Chrome at ChatGPT if Companion isn't already active on a tab (or if requested)
        if (body.openChrome !== false && (!isCompanionOnline(Date.now()) || body.forceFocusChrome)) {
          launchChromeChatGpt();
        }

        return sendJson(request, response, 200, {
          ok: true,
          launched: true,
          seq,
          count: picked.length,
          remainingAfter,
          companionOnline: isCompanionOnline(Date.now()),
          sessionMeta: buildPublicMeta(),
        });
      } catch (e) {
        return sendJson(request, response, 500, { ok: false, error: e instanceof Error ? e.message : '启动分屏复习失败' });
      }
    });
    return true;
  }

  return sendJson(request, response, 404, { ok: false, error: '未知的 CUE 考评联动接口' });
}

module.exports = { handleCompanionCueQuiz };
