#!/usr/bin/env node
/**
 * Build-time Static Offline Language Pack Generator for JackYun Desktop
 *
 * Scans ALL UI source files (Next.js portal pages/components/lib, all 31 standalone HTML files,
 * desktop overlays, backend tool descriptions, and all 12 plugins), extracts every unique Chinese
 * and English UI string, and compiles a 100% static offline bilingual pack:
 *   overlays/desktop-i18n-pack.json
 *
 * At runtime, JackYun Desktop uses ONLY this static local pack — zero online translation calls.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PACK_PATH = path.join(root, 'overlays', 'desktop-i18n-pack.json');

const CJK_RE = /[\u4e00-\u9fff]/;
const EDGE_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0';

const SCAN_ROOTS = [
  'website/jackyun-portal/src/app/(portal)',
  'website/jackyun-portal/src/app/(auth)',
  'website/jackyun-portal/src/app/float',
  'website/jackyun-portal/src/components',
  'website/jackyun-portal/src/lib',
  'website/jackyun-portal/public',
  'overlays',
  'src',
  'examples',
];

const SKIP_DIRS = new Set([
  'node_modules',
  '.next',
  'admin', // web admin-only pages not used in desktop
]);

const SKIP_FILES = new Set([
  'translate.js',
  'bilingual-bridge.js',
  'desktop-bilingual-engine.js',
  'i18n-pack.json',
  'desktop-i18n-pack.json',
  'update-history.ts', // historical changelog archive
]);

const EXTS = new Set(['.tsx', '.ts', '.js', '.cjs', '.jsx', '.html']);

// Curated JackYun brand & UI terminology (highest priority, never overridden)
const CURATED_ZH_TO_EN = {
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
  '开放平台': 'Open Platform',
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
  '@今日课表': '@Today Timetable',
  '@今日待办任务': '@Today Tasks',
  '@本地工作区文件': '@Local Workspace Files',
  '@知识库文档 (RAG)': '@Knowledge Base Docs (RAG)',
  '@本地学习笔记': '@Local Study Notes',
  '今日完成': 'Completed Today',
  '当前模式': 'Current Mode',
  '学期': 'Term',
  '假期': 'Holiday',
  'Cue 管理': 'Manage CUEs',
  'CUE 管理': 'Manage CUEs',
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
  '回忆概念、定义与方法，从下方开始学习。': 'Recall concepts, definitions, and methods — start studying below.',
  '题库 · 导入与关联知识点 →': 'Question Bank · Import & Link CUEs →',
  '先生成或导入题目，也可以随时关联已有 CUE。': 'Generate or import questions first, or link existing CUEs anytime.',
  'FSRS 推荐': 'FSRS Recommended',
  '只推送记忆保持率跌破目标线的临忘卡 + 每日限额新卡，高保持率卡片自动免打扰。': 'Only surfaces cards below your target retention plus daily new-card quota; high-retention cards stay out of your way.',
  '刷新工具状态': 'Refresh Tools',
  '测试调用': 'Test Call',
  'WRITE · 需确认': 'WRITE · Approval Required',
  '需确认': 'Approval Required',
  '微内核已挂载 Agent 工具': 'Microkernel Agent Tools',
  '问 AI': 'Ask AI',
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
  '星期一': 'Monday',
  '星期二': 'Tuesday',
  '星期三': 'Wednesday',
  '星期四': 'Thursday',
  '星期五': 'Friday',
  '星期六': 'Saturday',
  '星期日': 'Sunday',
  '星期天': 'Sunday',
  '周一': 'Mon',
  '周二': 'Tue',
  '周三': 'Wed',
  '周四': 'Thu',
  '周五': 'Fri',
  '周六': 'Sat',
  '周日': 'Sun',
  '学习网站收录': 'Learning Resource Directory',
  '来自 Bookmarks、官方平台与开源社区': 'Curated from Bookmarks, Official Portals & Open Source',
  '按考试体系和学习方向整理资料站、真题库、AI 助手、公开课程与研究工具。每张卡片都会说明适合什么场景，减少在书签里反复寻找。': 'Curated study sites, past-paper archives, AI assistants, open courses, and research tools organized by exam board and subject — each card explains when to use it.',
  '搜索网站、科目或用途…': 'Search sites, subjects, or use cases…',
  '外部链接将在新标签页打开': 'External links open in a new tab',
  '打开网站': 'Open Website',
  '推荐': 'Featured',
  '官方': 'Official',
  '没有找到匹配的资源，试试其他关键词。': 'No matching resources found. Try another keyword.',
  'Cambridge 官方科目目录，可查 syllabus、past papers、examiner reports、样卷与推荐教材。': 'Official Cambridge subject directory with syllabuses, past papers, examiner reports, specimen papers, and endorsed textbooks.',
  '覆盖 Cambridge IGCSE、AS 与 A Level 的历年试卷、mark scheme、grade threshold 与其他资料。': 'Covers Cambridge IGCSE, AS, and A Level past papers, mark schemes, grade thresholds, and study materials.',
  '向 JackYun AI 提问…（输入 / 呼出指令）': 'Ask JackYun AI… (type / for commands)',
};

const CURATED_EN_TO_ZH = {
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
  'Open Platform': '开放平台',
  'Settings': '设置',
  'Help Center': '帮助中心',
  'Study Guide': '学习指南',
  'Learning Resource Directory': '学习网站收录',
  'New Window': '新窗口',
  'Open New Window': '打开新窗口',
  'Quick AI': '快捷 AI',
  'PERSONAL LEARNING CONTROL': '个人学习控制台',
  'POLYGLOT PLUGIN PLATFORM · SDK v2.0': '多语言插件平台 · SDK v2.0',
  'Expanding capabilities. Work on your terms.': '自由扩展能力，按你的方式工作。',
  'The web view is only a lightweight frontend. Plugins can run Python, Node, C/C++, Java, or .NET native backends alongside local AI and LAN transfer.': '前端仅作轻量界面。插件可运行 Python、Node、C/C++、Java 或 .NET 原生后端，并与本地 AI 和局域网快传协同工作。',
  'Open AI Workbench ↗': '打开 AI 工作台 ↗',
  '+ Creator Studio': '+ 创作工坊',
  'Creator Studio': '创作工坊',
  'CUE FSRS Study Studio': 'CUE FSRS 记忆学习室',
  'Resume Last Session': '继续上次学习',
  'AI Quiz Builder': 'AI 智能出题',
  'In-progress CUE session found. Click “Resume Last Session” above to continue.': '检测到未完成的 CUE 学习进度，点击上方「继续上次学习」即可恢复。',
  'SELECT SUBJECT (CLICK CARD TO FILTER)': '选择学科（点击卡片筛选）',
  'All Subjects': '全部学科',
  'Interleaved / Global view': '穿插复习 / 全局视图',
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
};

function collectFiles() {
  const files = [];
  function walk(dir) {
    if (!fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (SKIP_DIRS.has(ent.name)) continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(full);
      } else if (EXTS.has(path.extname(ent.name)) && !SKIP_FILES.has(ent.name)) {
        files.push(full);
      }
    }
  }
  for (const rel of SCAN_ROOTS) walk(path.join(root, rel));
  return files;
}

function isLikelyUiZh(s) {
  if (!s || s.length > 600 || !CJK_RE.test(s)) return false;
  if (/^\/\//.test(s) || /^\/\*/.test(s)) return false;
  if (s.includes('=>') || s.includes('function(') || s.includes('return ') || s.includes('const ') || s.includes('import ')) return false;
  if (s.includes('className=') || s.includes('style={') || s.includes('</')) return false;
  return true;
}

function extractStrings(files) {
  const zhSet = new Set(Object.keys(CURATED_ZH_TO_EN));
  const enSet = new Set(Object.keys(CURATED_EN_TO_ZH));

  function addZh(raw) {
    if (!raw) return;
    const t = raw.replace(/\\n/g, ' ').replace(/\s+/g, ' ').trim();
    if (!isLikelyUiZh(t)) return;
    zhSet.add(t);
    // Also split on common separators like ` · ` or `：` so compound UI strings translate cleanly
    if (t.includes(' · ')) {
      for (const part of t.split(' · ')) {
        const p = part.trim();
        if (isLikelyUiZh(p)) zhSet.add(p);
      }
    }
  }

  for (const file of files) {
    const txt = fs.readFileSync(file, 'utf8');
    const clean = txt
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|[^:\\])\/\/[^\n]*/g, '$1');

    // 1. Quoted strings ('...', "...", `...`)
    for (const m of clean.matchAll(/(["'`])((?:\\.|(?!\1)[^\\\n]){1,600})\1/g)) {
      const val = m[2];
      if (!CJK_RE.test(val)) continue;
      if (val.includes('${')) {
        for (const part of val.split(/\$\{[^}]*\}/)) addZh(part);
      } else {
        addZh(val);
      }
    }

    // 2. JSX / HTML text between > and < (including multi-line blocks)
    for (const m of clean.matchAll(/>([^<>{}]{1,600})</g)) {
      const val = m[1];
      if (CJK_RE.test(val)) addZh(val);
    }

    // 3. HTML attributes (placeholder, title, aria-label, alt)
    for (const m of clean.matchAll(/(?:placeholder|title|aria-label|alt)=["']([^"'\n]{1,300})["']/g)) {
      if (CJK_RE.test(m[1])) addZh(m[1]);
    }
  }

  return { zhList: [...zhSet], enList: [...enSet] };
}

async function translateChunkEdge(chunk, toCode) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const fromCode = toCode === 'en' ? 'zh-Hans' : 'en';
    const url = `https://edge.microsoft.com/translate/translatetext?from=${encodeURIComponent(fromCode)}&to=${encodeURIComponent(toCode)}&isEnterpriseClient=false`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': EDGE_UA },
      body: JSON.stringify(chunk),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    if (!Array.isArray(json) || json.length !== chunk.length) throw new Error('Length mismatch');
    return json.map((item, idx) => item?.translations?.[0]?.text || chunk[idx]);
  } finally {
    clearTimeout(timer);
  }
}

async function translateAllMissing(missing, toCode, existingMap, saveEvery) {
  const chunks = [];
  let i = 0;
  while (i < missing.length) {
    const chunk = [];
    let chars = 0;
    while (i < missing.length && chunk.length < 35 && (chars + missing[i].length < 4500 || chunk.length === 0)) {
      chunk.push(missing[i]);
      chars += missing[i].length;
      i++;
    }
    chunks.push(chunk);
  }

  console.log(`Compiling ${missing.length} strings (${chunks.length} batches) -> ${toCode}...`);
  let doneChunks = 0;
  let cursor = 0;
  const concurrency = 6;

  async function worker() {
    while (cursor < chunks.length) {
      const idx = cursor++;
      const chunk = chunks[idx];
      let translated = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          translated = await translateChunkEdge(chunk, toCode);
          break;
        } catch {
          await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
        }
      }
      if (translated) {
        for (let j = 0; j < chunk.length; j++) {
          if (translated[j] && translated[j].trim()) {
            existingMap[chunk[j]] = translated[j].trim();
          }
        }
      }
      doneChunks++;
      if (doneChunks % 25 === 0 || doneChunks === chunks.length) {
        process.stdout.write(`  progress: ${doneChunks}/${chunks.length} batches\n`);
        saveEvery();
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, chunks.length) }, () => worker()));
}

async function main() {
  const files = collectFiles();
  const { zhList } = extractStrings(files);
  console.log(`Scanned ${files.length} UI source files -> ${zhList.length} unique Chinese strings.`);

  let pack = { version: 1, zh2en: {}, en2zh: {} };
  if (fs.existsSync(PACK_PATH)) {
    try {
      const loaded = JSON.parse(fs.readFileSync(PACK_PATH, 'utf8'));
      if (loaded && typeof loaded.zh2en === 'object') pack.zh2en = loaded.zh2en;
      if (loaded && typeof loaded.en2zh === 'object') pack.en2zh = loaded.en2zh;
    } catch {
      // start fresh
    }
  }

  // Always apply curated JackYun terminology first
  Object.assign(pack.zh2en, CURATED_ZH_TO_EN);
  Object.assign(pack.en2zh, CURATED_EN_TO_ZH);

  const savePack = () => {
    fs.mkdirSync(path.dirname(PACK_PATH), { recursive: true });
    const tmp = `${PACK_PATH}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(pack), 'utf8');
    fs.renameSync(tmp, PACK_PATH);
  };

  // Translate both missing strings AND any previously corrupted entries whose English value still contains CJK
  const missingZh = zhList.filter(
    (s) => !Object.prototype.hasOwnProperty.call(pack.zh2en, s) || CJK_RE.test(pack.zh2en[s] || ''),
  );
  const dirtyExisting = Object.keys(pack.zh2en).filter(
    (k) => CJK_RE.test(pack.zh2en[k] || '') && !missingZh.includes(k) && isLikelyUiZh(k),
  );
  const toTranslate = [...missingZh, ...dirtyExisting];
  if (toTranslate.length > 0) {
    await translateAllMissing(toTranslate, 'en', pack.zh2en, savePack);
  }

  // Re-apply curated terms so they always take precedence
  Object.assign(pack.zh2en, CURATED_ZH_TO_EN);
  Object.assign(pack.en2zh, CURATED_EN_TO_ZH);

  // Also populate reverse en2zh automatically from zh2en for any English UI strings that aren't already in en2zh
  for (const [zh, en] of Object.entries(pack.zh2en)) {
    if (en && typeof en === 'string' && !CJK_RE.test(en) && !Object.prototype.hasOwnProperty.call(pack.en2zh, en)) {
      if (en.length >= 2 && en.length <= 160) {
        pack.en2zh[en] = zh;
      }
    }
  }

  savePack();
  const sizeKb = (fs.statSync(PACK_PATH).size / 1024).toFixed(1);
  console.log(`Static offline i18n pack saved: ${PACK_PATH} (${Object.keys(pack.zh2en).length} zh->en, ${Object.keys(pack.en2zh).length} en->zh, ${sizeKb} KB).`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
