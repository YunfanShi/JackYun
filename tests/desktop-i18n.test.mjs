import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const root = path.resolve(import.meta.dirname, '..');

function loadEngineWithPack(pack) {
  const code = fs.readFileSync(path.join(root, 'overlays/desktop-bilingual-engine.js'), 'utf8');
  const sandbox = {
    window: {
      location: { search: '' },
      localStorage: { getItem: () => 'en' },
      addEventListener: () => {},
    },
    document: {
      cookie: 'jackyun_language=en',
      readyState: 'complete',
      documentElement: { lang: 'en', setAttribute: () => {} },
      body: null,
      addEventListener: () => {},
      querySelectorAll: () => [],
    },
    URLSearchParams,
    fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve(pack) }),
    setTimeout: () => 0,
    clearTimeout: () => {},
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(code, sandbox);
  return sandbox;
}

function walk(dir, exts, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', '.next', 'target', '.git', 'admin', 'actions'].includes(ent.name)) continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(full, exts, out);
    else if (exts.some((e) => ent.name.endsWith(e))) out.push(full);
  }
  return out;
}

test('desktop-i18n-pack.json parses cleanly, has no pass-through CJK entries, and includes core UI strings', () => {
  const pack = JSON.parse(fs.readFileSync(path.join(root, 'overlays/desktop-i18n-pack.json'), 'utf8'));
  assert.ok(Object.keys(pack.zh2en).length >= 15500, 'zh2en pack should have >= 15500 entries');
  assert.ok(Object.keys(pack.en2zh).length >= 14500, 'en2zh pack should have >= 14500 entries');

  for (const [k, v] of Object.entries(pack.zh2en)) {
    assert.notEqual(v, k, `Pass-through untranslated entry found: ${k}`);
  }

  const requiredSamples = [
    'CUE 统一导入导出 & AI 提示词',
    '任务导入导出',
    '笔记库统一导入导出',
    '课表统一导入导出',
    '写完了，AI 语义对照',
    '🎙️ 语音设置',
    '必做完成率 (Must-do)',
    '专注进行中 (In Progress)',
    '已逾期',
    '前往 JackYun AI',
  ];
  for (const s of requiredSamples) {
    assert.ok(typeof pack.zh2en[s] === 'string' && pack.zh2en[s].length > 0, `Missing zh2en entry: ${s}`);
    assert.ok(!/[\u4e00-\u9fff]/.test(pack.zh2en[s]), `Translation still contains CJK for: ${s}`);
  }
});

test('desktop-bilingual-engine translates dynamic UI templates without leftover CJK', async () => {
  const pack = JSON.parse(fs.readFileSync(path.join(root, 'overlays/desktop-i18n-pack.json'), 'utf8'));
  const sandbox = loadEngineWithPack(pack);
  await new Promise((r) => setImmediate(r));
  assert.equal(sandbox.window.__jackyunBilingual.getPack().loaded, true);

  const translate = sandbox.window.__jackyunBilingual.translate;
  const cases = [
    'Cordis 微内核已挂载 Agent 工具（10 插件 · 18 工具）',
    '之前的作答（最近 3 次）',
    '版本 2/5',
    '极速非思考 · qwen3-8b',
    '✓ 本机 AI 语义对比完成（qwen3-8b · 1.4s）',
    '基础字面对比 · 字面重合 82%',
    '已连接本机：qwen3-8b',
    '12月10日 星期四',
    '正在进行：Physics（距本节结束还有 12 分钟）。',
    '下一节：Mathematics（14:30 开始，还有 8 分钟）。',
    '已开启 25 分钟深度专注',
    '当前已启用 4 条软件与 URL 规则',
    '约 3 分钟阅读',
    '剩 15 分钟',
    '进入第 2 组',
    '第 3 / 10 题',
    '累计 42 次复习记录',
    '共 5 门学科 · 当前到期 3 条 · 薄弱 2 条',
    '当前所在页面：Notes（Physics.md）',
    '引用划词（48 字）',
    '今日待复习卡片（共 12 条，已选 5 条）',
    '可编辑复习安排（已选 3 项 · 共 60 分钟）',
    '已索引「notes.pdf」（18 个片段，4200 字）',
    '立即闭卷复习刚保存的 CUE（2 / 5）',
    '已导入 6 条任务（自动跳过重复 ID，未覆盖已有数据）',
    '备份恢复完成。新增 4 项缺失页面数据，保留 10 项已有数据。',
    '3天04时12分05秒',
    '45分钟（2次专注）',
    '⏳ Physics Paper 4 剩余 30 秒，结束时要播放铃声吗？',
    '距离 IGCSE 考试：42 天',
    '已完成 12 张（报考范围内 10 张 · 范围外 2 张）',
    '学习网站收录',
    '找到 43 个资源',
    'Cambridge 官方科目目录，可查 syllabus、past papers、examiner reports、样卷与推荐教材。',
    '覆盖 Cambridge IGCSE、AS 与 A Level 的历年试卷、mark scheme、grade threshold 与其他资料。',
    '显示 8 / 12 首诗词',
    '复习此组 (15)',
    '正在重定向到 ZNotes … 3s',
  ];
  for (const input of cases) {
    const out = translate(input, 'en');
    assert.ok(!/[\u4e00-\u9fff]/.test(out), `Expected full English translation for "${input}", got "${out}"`);
  }
});

test('all learning-resources.ts descriptions and categories translate cleanly to English', async () => {
  const pack = JSON.parse(fs.readFileSync(path.join(root, 'overlays/desktop-i18n-pack.json'), 'utf8'));
  const sandbox = loadEngineWithPack(pack);
  await new Promise((r) => setImmediate(r));
  const translate = sandbox.window.__jackyunBilingual.translate;

  const lrSrc = fs.readFileSync(path.join(root, 'website/jackyun-portal/src/lib/learning-resources.ts'), 'utf8');
  const strings = [...lrSrc.matchAll(/(["'`])((?:\\.|(?!\1)[^\\\n])+)\1/g)]
    .map((m) => m[2])
    .filter((s) => /[\u4e00-\u9fff]/.test(s));
  assert.ok(strings.length >= 60, 'Expected at least 60 Chinese strings in learning-resources.ts');
  for (const s of strings) {
    const out = translate(s, 'en');
    assert.ok(!/[\u4e00-\u9fff]/.test(out), `Untranslated learning resource string: "${s}" -> "${out}"`);
  }
});

test('all static JSX and public HTML Chinese UI labels translate cleanly to English', async () => {
  const pack = JSON.parse(fs.readFileSync(path.join(root, 'overlays/desktop-i18n-pack.json'), 'utf8'));
  const sandbox = loadEngineWithPack(pack);
  await new Promise((r) => setImmediate(r));
  assert.equal(sandbox.window.__jackyunBilingual.getPack().loaded, true);

  const translate = sandbox.window.__jackyunBilingual.translate;
  const files = [
    ...walk(path.join(root, 'overlays'), ['.tsx', '.ts']),
    ...walk(path.join(root, 'website/jackyun-portal/src/components'), ['.tsx']),
    ...walk(path.join(root, 'website/jackyun-portal/src/app/(portal)'), ['.tsx']),
    ...walk(path.join(root, 'website/jackyun-portal/public'), ['.html']),
  ];

  const failures = [];
  const jsxRe = />([^<>{}\n]{1,60}[\u4e00-\u9fff][^<>{}\n]{0,60})</g;
  for (const file of files) {
    if (file.includes('desktop-i18n')) continue;
    const txt = fs.readFileSync(file, 'utf8');
    let m;
    while ((m = jsxRe.exec(txt))) {
      const s = m[1].replace(/\\n/g, ' ').replace(/\s+/g, ' ').trim();
      if (!s || /=>|className=|const |return |\/\/|\+\s*['"]|['"]\s*\+/.test(s)) continue;
      if (/[\u4e00-\u9fff]/.test(translate(s, 'en'))) {
        failures.push(`${path.relative(root, file)}: ${s}`);
      }
    }
  }
  assert.equal(failures.length, 0, `Untranslated static UI strings:\n${failures.slice(0, 15).join('\n')}`);
});

test('desktop-i18next.ts keeps zh and en namespaces symmetric', () => {
  const src = fs.readFileSync(path.join(root, 'overlays/desktop-i18next.ts'), 'utf8');
  const expectedNamespaces = ['transfer', 'common', 'window', 'platform', 'review', 'notes', 'focus', 'study', 'insights', 'quickAi'];
  for (const ns of expectedNamespaces) {
    const matches = src.match(new RegExp(`\\b${ns}:\\s*\\{`, 'g')) || [];
    assert.equal(matches.length, 2, `Namespace "${ns}" should appear in both zh and en resources`);
  }
});
