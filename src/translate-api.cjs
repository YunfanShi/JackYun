'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { atomicWriteFileSync, ensurePrivateDirSync } = require('./safe-fs.cjs');

const CJK_RE = /[\u3400-\u9fff\uf900-\ufaff]/;
const LATIN_WORD_RE = /[A-Za-z]{2,}/g;

// Brand names, exam acronyms, and technical terms preserved in Chinese mode
const PRESERVE_IN_ZH = new Set([
  'jackyun', 'desktop', 'macos', 'ios', 'ipad', 'iphone', 'chrome', 'safari', 'edge', 'firefox',
  'ai', 'llm', 'api', 'url', 'uri', 'http', 'https', 'json', 'csv', 'pdf', 'html', 'css', 'js', 'ts',
  'sql', 'sqlite', 'md', 'markdown', 'svg', 'png', 'jpg', 'jpeg', 'webp', 'mp3', 'wav', 'mp4',
  'sdk', 'mcp', 'stt', 'tts', 'lan', 'ip', 'dns', 'mdns', 'usb', 'wi-fi', 'wifi', 'cors', 'pwa',
  'cue', 'cues', 'fsrs', 'sm-2', 'sm2', 'anki', 'obsidian', 'notion', 'github', 'git', 'node', 'python',
  'ollama', 'lm', 'studio', 'whisper', 'qwen', 'deepseek', 'llama', 'gemma', 'gemini', 'openai', 'claude',
  'ielts', 'toefl', 'sat', 'act', 'ap', 'ib', 'igcse', 'gcse', 'alevel', 'a-level', 'as', 'a2', 'epq',
  'caie', 'edexcel', 'aqa', 'ocr', 'cie', 'stem', 'gpa', 'bionic', 'localdrop', 'localsend', 'pomodoro',
  'cordis', 'read', 'write', 'ok', 'id', 'ui', 'ux', 'hz', 'khz', 'kb', 'mb', 'gb', 'ms', 'fps',
  'cpu', 'gpu', 'ram', 'vram', 'beta', 'pro', 'ce', 'v1', 'v2', 'v3', 'v4', 'ctrl', 'cmd', 'alt',
  'shift', 'esc', 'tab', 'enter', 'caffeinate',
]);

// High-priority exact terminology glossary (instant 0ms translation for core JackYun UI)
const GLOSSARY_ZH_TO_EN = Object.freeze({
  '首页': 'Home',
  '工作台': 'Workbench',
  '工作台首页': 'Workbench Home',
  '仪表盘': 'Dashboard',
  '任务安排': 'Task Planner',
  '课表与专注': 'Timetable & Focus',
  '本地笔记库': 'Notes Vault',
  '笔记库': 'Notes Vault',
  '错题本': 'Mistake Book',
  '错题集': 'Mistake Book',
  '记忆曲线': 'Memory Curve',
  '复习计划': 'Review Schedule',
  '专注管控': 'Focus Guard',
  '番茄钟': 'Pomodoro',
  '番茄专注': 'Pomodoro Focus',
  '闪卡': 'Flashcards',
  '知识库': 'Knowledge Base',
  '插件': 'Plugins',
  '插件中心': 'Plugin Center',
  '扩展插件': 'Extensions',
  '设置': 'Settings',
  '帮助中心': 'Help Center',
  '学习指南': 'Study Guide',
  '工具箱': 'Tools',
  '成绩追踪': 'Grade Tracker',
  '目标管理': 'Goal Manager',
  '新窗口': 'New Window',
  '打开新窗口': 'Open New Window',
  '局域网协同': 'LAN Sync',
  '数据与隐私': 'Data & Privacy',
  '通用': 'General',
  '外观': 'Appearance',
  '关于': 'About',
  '今日学习与课表': "Today's Study & Timetable",
  '今日课程': "Today's Classes",
  '待复习': 'Due for Review',
  '今日完成': 'Completed Today',
  '当前模式': 'Current Mode',
  '学期': 'Term',
  '假期': 'Holiday',
  'Cue 管理': 'Manage CUEs',
  '添加任务': 'Add Task',
  '导入课表': 'Import Timetable',
  '今日': 'Today',
  '周课表': 'Weekly Timetable',
  '学习': 'Study',
  '题库': 'Question Bank',
  '学习记录': 'Study Log',
  '备忘录': 'Memos',
  '知识': 'Knowledge',
  '练习': 'Practice',
  'CUE 知识学习': 'CUE Knowledge Study',
  '刷新工具状态': 'Refresh Tools',
  '测试调用': 'Test Call',
  'WRITE · 需确认': 'WRITE · Approval Required',
  '保存': 'Save',
  '取消': 'Cancel',
  '确认': 'Confirm',
  '删除': 'Delete',
  '编辑': 'Edit',
  '新建': 'New',
  '添加': 'Add',
  '搜索': 'Search',
  '全站搜索': 'Search Everywhere',
  '刷新': 'Refresh',
  '重置': 'Reset',
  '清空': 'Clear',
  '导入': 'Import',
  '导出': 'Export',
  '返回': 'Back',
  '关闭': 'Close',
  '开启': 'Enable',
  '已开启': 'Enabled',
  '已关闭': 'Disabled',
  '运行中': 'Running',
  '未启动': 'Stopped',
  '加载中…': 'Loading…',
  '加载中...': 'Loading...',
  '简体中文': 'Simplified Chinese',
  '繁體中文': 'Traditional Chinese',
});

const GLOSSARY_EN_TO_ZH = Object.freeze({
  'Home': '首页',
  'Workbench': '工作台',
  'Dashboard': '工作台',
  'Task Planner': '任务安排',
  'Timetable & Focus': '课表与专注',
  'Notes Vault': '本地笔记库',
  'Mistake Book': '错题本',
  'Memory Curve': '记忆曲线',
  'Focus Guard': '专注管控',
  'Knowledge Base': '知识库',
  'Plugins': '插件',
  'Settings': '设置',
  'Help Center': '帮助中心',
  'Study Guide': '学习指南',
  'New Window': '新窗口',
  'Open New Window': '打开新窗口',
  'Save': '保存',
  'Cancel': '取消',
  'Confirm': '确认',
  'Delete': '删除',
  'Edit': '编辑',
  'Search': '搜索',
  'Refresh': '刷新',
  'Reset': '重置',
  'Clear': '清空',
  'Import': '导入',
  'Export': '导出',
  'Back': '返回',
  'Close': '关闭',
  'Loading...': '加载中...',
  'Loading…': '加载中…',
});

function getDataDir() {
  return process.env.JACKYUN_DESKTOP_DATA_DIR || path.join(os.homedir(), 'Library', 'Application Support', 'JackYun Desktop');
}

const CACHE_FILE = () => path.join(getDataDir(), 'translation-cache.json');
const MAX_CACHE_ENTRIES = 60000;

let cacheLoaded = false;
let cacheMap = Object.create(null);
let cacheCount = 0;
let saveTimer = null;

function loadCacheOnce() {
  if (cacheLoaded) return;
  cacheLoaded = true;
  try {
    const file = CACHE_FILE();
    if (!fs.existsSync(file)) return;
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (raw && typeof raw === 'object') {
      for (const [k, v] of Object.entries(raw)) {
        if (typeof v === 'string') {
          cacheMap[k] = v;
          cacheCount++;
        }
      }
    }
  } catch {
    // Ignore corrupt cache file
  }
}

function scheduleCacheSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      const file = CACHE_FILE();
      ensurePrivateDirSync(path.dirname(file));
      atomicWriteFileSync(file, JSON.stringify(cacheMap), { encoding: 'utf8', mode: 0o600 });
    } catch {
      // Best-effort persistence
    }
  }, 800);
}

function cacheGet(target, text) {
  loadCacheOnce();
  const key = `${target}::${text}`;
  return Object.prototype.hasOwnProperty.call(cacheMap, key) ? cacheMap[key] : undefined;
}

function cacheSet(target, text, translated) {
  loadCacheOnce();
  if (!translated || typeof translated !== 'string') return;
  const key = `${target}::${text}`;
  if (!Object.prototype.hasOwnProperty.call(cacheMap, key)) {
    if (cacheCount >= MAX_CACHE_ENTRIES) {
      const keys = Object.keys(cacheMap);
      const drop = Math.floor(MAX_CACHE_ENTRIES * 0.1);
      for (let i = 0; i < drop; i++) delete cacheMap[keys[i]];
      cacheCount -= drop;
    }
    cacheCount++;
  }
  cacheMap[key] = translated;
  scheduleCacheSave();
}

function normalizeLang(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'english' || s === 'en' || s.startsWith('en-') || s.startsWith('en_')) return 'en';
  if (s === 'chinese_simplified' || s === 'chinese_traditional' || s === 'zh' || s.startsWith('zh-') || s.startsWith('zh_')) return 'zh';
  return 'en';
}

function isTechnicalIdentifier(trimmed) {
  // Single-token snake_case, namespace:id, or CLI flags like get_today_timetable, builtin:focus
  if (!/\s/.test(trimmed) && /^[a-zA-Z0-9_.:/-]+$/.test(trimmed)) {
    if (trimmed.includes('_') || trimmed.includes(':') || trimmed.startsWith('/') || trimmed.startsWith('--')) {
      return true;
    }
  }
  return false;
}

function needsTranslation(text, target) {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (/^[\d\s.,:;!?+\-*/%=()[\]{}<>|\\/@#$^&~`'"_–—·•…℃°%⌘⇧⌥⌃←→↑↓]+$/.test(trimmed)) return false;
  if (/^(https?:\/\/|mailto:)/.test(trimmed)) return false;
  if (isTechnicalIdentifier(trimmed)) return false;

  if (target === 'en') {
    return CJK_RE.test(trimmed);
  }
  const words = trimmed.match(LATIN_WORD_RE);
  if (!words || words.length === 0) return false;
  return words.some((w) => !PRESERVE_IN_ZH.has(w.toLowerCase()));
}

function preserveWhitespace(original, translated) {
  const trimmed = original.trim();
  if (!trimmed) return original;
  const start = original.indexOf(trimmed);
  const lead = original.slice(0, start);
  const trail = original.slice(start + trimmed.length);
  return lead + translated + trail;
}

const EDGE_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0';

// ── Provider 1: Edge Direct Translate (exact xnx3/translate v4.0.0 endpoint, zero auth needed) ──
async function translateBatchWithEdgeDirect(texts, target) {
  const toCode = target === 'en' ? 'en' : 'zh-CHS';
  const results = new Array(texts.length);

  let i = 0;
  while (i < texts.length) {
    const chunk = [];
    let chars = 0;
    const startIdx = i;
    while (i < texts.length && chunk.length < 40 && (chars + texts[i].length < 6000 || chunk.length === 0)) {
      chunk.push(texts[i]);
      chars += texts[i].length;
      i++;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const url = `https://edge.microsoft.com/translate/translatetext?from=&to=${encodeURIComponent(toCode)}&isEnterpriseClient=false`;
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': EDGE_UA,
        },
        body: JSON.stringify(chunk),
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`Edge direct HTTP ${res.status}`);
      const json = await res.json();
      if (!Array.isArray(json) || json.length !== chunk.length) {
        throw new Error('Edge direct length mismatch');
      }
      for (let j = 0; j < chunk.length; j++) {
        const translated = json[j]?.translations?.[0]?.text;
        results[startIdx + j] = typeof translated === 'string' && translated.length > 0 ? translated : texts[startIdx + j];
      }
    } finally {
      clearTimeout(timer);
    }
  }
  return results;
}

// ── Provider 2: Edge Auth Token + Cognitive Translator v3.0 ──
let edgeToken = '';
let edgeTokenExp = 0;

async function getEdgeAuthToken() {
  const now = Date.now();
  if (edgeToken && now < edgeTokenExp) return edgeToken;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const res = await fetch('https://edge.microsoft.com/translate/auth', {
      method: 'GET',
      headers: { 'User-Agent': EDGE_UA },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`Edge auth HTTP ${res.status}`);
    const token = (await res.text()).trim();
    if (!token || token.length < 20) throw new Error('Empty Edge auth token');
    edgeToken = token;
    edgeTokenExp = now + 7 * 60 * 1000;
    return token;
  } finally {
    clearTimeout(timer);
  }
}

async function translateBatchWithEdgeCognitive(texts, target) {
  const token = await getEdgeAuthToken();
  const toCode = target === 'en' ? 'en' : 'zh-Hans';
  const results = new Array(texts.length);

  let i = 0;
  while (i < texts.length) {
    const chunk = [];
    let chars = 0;
    const startIdx = i;
    while (i < texts.length && chunk.length < 40 && (chars + texts[i].length < 6000 || chunk.length === 0)) {
      chunk.push({ Text: texts[i] });
      chars += texts[i].length;
      i++;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const res = await fetch(
        `https://api-edge.cognitive.microsofttranslator.com/translate?api-version=3.0&to=${encodeURIComponent(toCode)}&includeSentenceLength=false`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(chunk),
          signal: controller.signal,
        },
      );
      if (res.status === 401 || res.status === 403) {
        edgeToken = '';
        edgeTokenExp = 0;
      }
      if (!res.ok) throw new Error(`Edge cognitive HTTP ${res.status}`);
      const json = await res.json();
      if (!Array.isArray(json) || json.length !== chunk.length) {
        throw new Error('Edge cognitive length mismatch');
      }
      for (let j = 0; j < chunk.length; j++) {
        const translated = json[j]?.translations?.[0]?.text;
        results[startIdx + j] = typeof translated === 'string' && translated.length > 0 ? translated : texts[startIdx + j];
      }
    } finally {
      clearTimeout(timer);
    }
  }
  return results;
}

// ── Provider 3: Google Translate free gtx endpoint ──
async function translateSingleWithGoogle(text, target) {
  const tl = target === 'en' ? 'en' : 'zh-CN';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(tl)}&dt=t&q=${encodeURIComponent(text)}`;
    const res = await fetch(url, {
      method: 'GET',
      headers: { 'User-Agent': EDGE_UA },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`Google translate HTTP ${res.status}`);
    const data = await res.json();
    if (!Array.isArray(data) || !Array.isArray(data[0])) throw new Error('Invalid Google payload');
    let out = '';
    for (const seg of data[0]) {
      if (Array.isArray(seg) && typeof seg[0] === 'string') out += seg[0];
    }
    return out || text;
  } finally {
    clearTimeout(timer);
  }
}

async function translateBatchWithGoogle(texts, target) {
  const results = new Array(texts.length);
  const concurrency = 6;
  let cursor = 0;
  async function worker() {
    while (cursor < texts.length) {
      const idx = cursor++;
      results[idx] = await translateSingleWithGoogle(texts[idx], target);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, texts.length) }, () => worker()));
  return results;
}

// ── Core Pipeline: Glossary -> Disk Cache -> Edge Direct -> Edge Cognitive -> Google ──
async function translateTexts(rawList, targetRaw) {
  const target = normalizeLang(targetRaw);
  const glossary = target === 'en' ? GLOSSARY_ZH_TO_EN : GLOSSARY_EN_TO_ZH;
  const output = new Array(rawList.length);
  const missUnique = [];
  const missMap = new Map();

  for (let i = 0; i < rawList.length; i++) {
    const raw = typeof rawList[i] === 'string' ? rawList[i] : String(rawList[i] ?? '');
    const trimmed = raw.trim();
    if (!trimmed) {
      output[i] = raw;
      continue;
    }
    if (Object.prototype.hasOwnProperty.call(glossary, trimmed)) {
      output[i] = preserveWhitespace(raw, glossary[trimmed]);
      continue;
    }
    if (!needsTranslation(raw, target)) {
      output[i] = raw;
      continue;
    }
    const cached = cacheGet(target, trimmed);
    if (cached !== undefined) {
      output[i] = preserveWhitespace(raw, cached);
      continue;
    }
    if (!missMap.has(trimmed)) {
      missMap.set(trimmed, []);
      missUnique.push(trimmed);
    }
    missMap.get(trimmed).push(i);
  }

  if (missUnique.length > 0) {
    let translatedUnique = null;
    try {
      translatedUnique = await translateBatchWithEdgeDirect(missUnique, target);
    } catch {
      try {
        translatedUnique = await translateBatchWithEdgeCognitive(missUnique, target);
      } catch {
        try {
          translatedUnique = await translateBatchWithGoogle(missUnique, target);
        } catch {
          translatedUnique = missUnique.slice();
        }
      }
    }

    for (let u = 0; u < missUnique.length; u++) {
      const src = missUnique[u];
      const dst = translatedUnique[u] || src;
      if (dst !== src || !needsTranslation(dst, target)) {
        cacheSet(target, src, dst);
      }
      const indices = missMap.get(src);
      for (const idx of indices) {
        output[idx] = preserveWhitespace(rawList[idx], dst);
      }
    }
  }

  return output;
}

function readRequestBody(request, maxBytes = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    request.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Payload too large'));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    request.on('error', reject);
  });
}

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  response.end(JSON.stringify(payload));
}

function parseTranslatePayload(rawBody, contentType) {
  const ct = String(contentType || '').toLowerCase();
  if (ct.includes('application/json') || rawBody.trim().startsWith('{')) {
    const parsed = JSON.parse(rawBody || '{}');
    const texts = Array.isArray(parsed.texts)
      ? parsed.texts
      : Array.isArray(parsed.text)
        ? parsed.text
        : typeof parsed.text === 'string'
          ? JSON.parse(parsed.text)
          : [];
    return {
      from: String(parsed.from || 'chinese_simplified'),
      to: String(parsed.to || 'english'),
      texts,
    };
  }
  const params = new URLSearchParams(rawBody);
  const from = params.get('from') || 'chinese_simplified';
  const to = params.get('to') || 'english';
  const textParam = params.get('text') || '[]';
  let texts = [];
  try {
    texts = JSON.parse(textParam);
  } catch {
    try {
      texts = JSON.parse(decodeURIComponent(textParam));
    } catch {
      texts = [];
    }
  }
  return { from, to, texts: Array.isArray(texts) ? texts : [] };
}

function handleTranslateApi(request, response, url) {
  const subpath = url.pathname.replace(/^\/__desktop\/v1\/translate\/?/, '');

  if (subpath === 'language.json') {
    sendJson(response, 200, {
      result: 1,
      list: [
        { id: 'chinese_simplified', name: '简体中文' },
        { id: 'english', name: 'English' },
      ],
    });
    return true;
  }

  if (subpath === 'connectTest.json') {
    void (async () => {
      let host = '';
      try {
        const raw = await readRequestBody(request, 8192);
        const params = new URLSearchParams(raw);
        host = params.get('host') || '';
      } catch {
        host = '';
      }
      sendJson(response, 200, { result: 1, info: host });
    })();
    return true;
  }

  if (subpath === 'init.json' || subpath === 'ip.json') {
    sendJson(response, 200, { result: 1 });
    return true;
  }

  if (subpath === 'translate.json' || subpath === '') {
    if (request.method !== 'POST') {
      sendJson(response, 405, { result: 0, info: 'Method Not Allowed' });
      return true;
    }
    void (async () => {
      try {
        const rawBody = await readRequestBody(request);
        const { from, to, texts } = parseTranslatePayload(rawBody, request.headers['content-type']);
        if (!Array.isArray(texts) || texts.length === 0) {
          sendJson(response, 200, { result: 1, from, to, text: [] });
          return;
        }
        const translated = await translateTexts(texts, to);
        sendJson(response, 200, {
          result: 1,
          from,
          to,
          text: translated,
        });
      } catch (err) {
        sendJson(response, 200, {
          result: 0,
          info: err instanceof Error ? err.message : 'Translation error',
        });
      }
    })();
    return true;
  }

  sendJson(response, 404, { result: 0, info: 'Not found' });
  return true;
}

module.exports = {
  handleTranslateApi,
  translateTexts,
};
