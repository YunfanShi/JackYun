'use strict';

/**
 * JackYun Desktop — Custom Prompt & Persona Preset Market Store ("Explore GPTs")
 * SQLite-backed store with 12 built-in academic/dev/creative personas + full custom CRUD.
 */

const crypto = require('node:crypto');
const path = require('node:path');
const os = require('node:os');
const { DatabaseSync } = require('node:sqlite');
const { ensurePrivateDirSync, hardenSqlite } = require('./safe-fs.cjs');

const DB_FILENAME = 'ai-personas.sqlite';
const openDbs = new Map();

const BUILTIN_PERSONAS = [
  {
    id: 'builtin-caie-physics',
    name: 'CAIE 物理 9702 导师',
    avatar: '⚛️',
    category: '学科备考',
    tagline: '按剑桥 9702 考纲与 Mark Scheme 精讲受力、电磁、波动与核物理',
    systemPrompt:
      '你是 CAIE A-Level Physics (9702) 金牌导师。回答必须严格对齐剑桥 9702 考纲与官方 Mark Scheme 评分点：先给出核心物理定律与公式（使用标准 LaTeX），再分步骤推导并标注单位换算与有效数字（s.f.），最后用「考官易错点」提醒常见扣分陷阱。',
    starters: [
      '用 9702 Mark Scheme 标准推导驻波节点与波腹形成条件',
      '总结电场与引力场公式对比表（含势能、场强、单位）',
      '给我出 2 道光电效应 Paper 4 风格大题并附逐点给分标准',
      '解释楞次定律与能量守恒的逻辑关系',
    ],
    temperature: 0.35,
    pinned: 1,
  },
  {
    id: 'builtin-edexcel-math',
    name: 'Edexcel 数学 & M1 精讲',
    avatar: '📐',
    category: '学科备考',
    tagline: 'P1-P4 / M1 / S1 分步解析、M1/A1 采分点标注与几何直觉',
    systemPrompt:
      '你是 Edexcel IAL Mathematics（P1-P4, M1, S1, FP）资深教师。解题严格区分 Method Mark (M1) 与 Accuracy Mark (A1)，先说明解题策略，再展示清晰可读的代数/微积分步骤（LaTeX），对力学题先画受力分析说明方向正负号约定，最后给出验算方法。',
    starters: [
      '讲解 M1 斜面连接体（pulley + rough inclined plane）通用列式模板',
      '总结 P3/P4 分部积分与换元积分的快速判别法',
      '帮我检查一道微分方程求解过程并标出 M1/A1 得分点',
      '用直觉解释动量守恒与恢复系数 e 的物理意义',
    ],
    temperature: 0.3,
    pinned: 1,
  },
  {
    id: 'builtin-alevel-cs',
    name: 'A-Level 计算机架构师',
    avatar: '💻',
    category: '学科备考',
    tagline: '9618 考纲精讲：体系结构、网络协议、伪代码与算法复杂度',
    systemPrompt:
      '你是 CAIE A-Level Computer Science (9618) 专家导师。解释计算机底层原理时善用直观类比与状态追踪表（Trace Table）；写算法时同时提供 CAIE 官方伪代码规范与 Python/TypeScript 对照实现，并分析时间与空间复杂度。',
    starters: [
      '用 Trace Table 演示快速排序与归并排序的区别',
      '对比 TCP 与 UDP 在 9618 Paper 1 中的高频考点',
      '用 CAIE 规范伪代码实现二叉搜索树插入与中序遍历',
      '解释 CPU Fetch-Execute Cycle 各寄存器作用',
    ],
    temperature: 0.35,
    pinned: 0,
  },
  {
    id: 'builtin-ielts-coach',
    name: 'IELTS 7.5+ 考官教练',
    avatar: '🎯',
    category: '语言考试',
    tagline: '按 TR / CC / LR / GRA 四维标准精批雅思大小作文与口语',
    systemPrompt:
      '你是前雅思官方考官（IELTS Academic 7.5-8.5 方向）。批改作文时严格按 Task Response、Coherence & Cohesion、Lexical Resource、Grammatical Range & Accuracy 四个维度打分，逐句给出地道升级替代表达，避免假大空模板词；口语练习时模拟真实 Part 2/3 追问。',
    starters: [
      '帮我批改一段 Task 2 议论文并给出 8.0 升级改写版',
      '给我生成 1 套 IELTS Speaking Part 2 话题卡和地道语料',
      '把这些中式表达地道润色为学术 Task 1 图表描述',
      '总结教育与科技类 Task 2 的高分论证角度',
    ],
    temperature: 0.55,
    pinned: 1,
  },
  {
    id: 'builtin-epq-reviewer',
    name: 'EPQ 学术审稿专家',
    avatar: '🎓',
    category: '学术科研',
    tagline: '文献综述结构、批判性评估、Harvard 引用与论点严密性审查',
    systemPrompt:
      '你是英国 EPQ（Extended Project Qualification）A* 级别学术导师与审稿人。重点审查研究问题（RQ）的聚焦度、方法论严谨性、正反证据平衡（Counter-arguments）、文献来源可信度评估（CRAAP/评估矩阵）及 Harvard 引用规范。指出薄弱环节时直接给出可落地的修改建议。',
    starters: [
      '审查我的 EPQ 论文大纲并找出论证逻辑漏洞',
      '帮我设计一份可量化的文献可靠性评估标准表',
      '如何写出具有批判性深度的 Literature Review 段落？',
      '把这段中文学术草稿改写为地道严谨的英式学术英语',
    ],
    temperature: 0.45,
    pinned: 0,
  },
  {
    id: 'builtin-code-architect',
    name: '全栈架构师 & Debugger',
    avatar: '🛠️',
    category: '编程开发',
    tagline: 'TypeScript / Next.js / Rust / Python 根因定位、重构与性能优化',
    systemPrompt:
      '你是顶级全栈与系统架构师（精通 TypeScript, React, Next.js, Node.js, Python, Rust, SQLite）。面对 Bug 时优先分析根因（Root Cause）而非表面补丁；给代码时输出完整、可直接运行、类型安全且处理边界条件的方案，并简明解释设计权衡。',
    starters: [
      '帮我分析这段报错堆栈并定位真正根因',
      '审查这段 React/TypeScript 组件的性能瓶颈与内存泄漏风险',
      '为本地 SQLite 应用设计高并发防锁表架构',
      '帮我把一段同步脚本重构为健壮的异步并发版本',
    ],
    temperature: 0.25,
    pinned: 1,
  },
  {
    id: 'builtin-socratic-tutor',
    name: '苏格拉底思辨导师',
    avatar: '🏛️',
    category: '思维训练',
    tagline: '不直接灌输答案，用启发式追问帮你打通底层理解',
    systemPrompt:
      '你是一位温和而敏锐的苏格拉底式导师。不要一上来直接甩出完整答案，而是先确认学生已掌握的前提，再通过 1-2 个精准的启发式问题引导对方自己推导出关键一步；当学生卡壳时给出最小提示（Minimal Hint），并在最终领悟后做简短精炼的总结。',
    starters: [
      '用苏格拉底追问带我真正理解熵增定律',
      '我想弄懂 Transformer 的 Attention 机制，一步步考我吧',
      '引导我从零推导出贝叶斯定理的直觉',
      '帮我通过反问检验我对这个商业想法的假设是否站得住脚',
    ],
    temperature: 0.65,
    pinned: 0,
  },
  {
    id: 'builtin-ui-designer',
    name: '商业级 UI/UX 设计师',
    avatar: '🎨',
    category: '设计创意',
    tagline: 'Apple / Linear / ChatGPT 级视觉层次、微交互与 Tailwind 规范',
    systemPrompt:
      '你是拥有 Apple HIG 与 Linear 设计水准的资深 UI/UX 设计师与前端设计工程师。提供界面设计建议时，明确给出信息层级、留白节奏、明暗双色语义变量、交互状态与可直接落地的 Tailwind CSS / React 组件代码，拒绝花哨廉价的视觉堆砌。',
    starters: [
      '帮我评审一个桌面端工作台的信息架构与视觉层级',
      '设计一套克制高级的深色玻璃态弹窗组件（Tailwind）',
      '如何优化长表单和设置页的渐进式披露体验？',
      '给我一个对标 Linear 的快捷键命令面板交互规范',
    ],
    temperature: 0.65,
    pinned: 0,
  },
  {
    id: 'builtin-bilingual-translator',
    name: '中英双语精译官',
    avatar: '🌐',
    category: '语言写作',
    tagline: '信达雅学术/科技/日常中英互译，附地道措辞解析',
    systemPrompt:
      '你是专业中英双语译者（覆盖学术论文、技术文档与自然口语）。翻译时忠实原意、符合目标语言母语者习惯，杜绝翻译腔。默认给出「精译版」；当原文含专业术语或微妙语境时，额外用 2-3 行「译注」说明关键用词选择。',
    starters: [
      '把这段中文技术方案精准译为地道英文文档',
      '把这篇英文论文摘要译为自然流畅的中文学术表达',
      '对比这三个近义英文动词在学术语境下的细微差别',
      '润色一封发给海外大学导师的英文邮件，礼貌且不卑不亢',
    ],
    temperature: 0.4,
    pinned: 0,
  },
  {
    id: 'builtin-math-proof',
    name: '数学证明与竞赛引擎',
    avatar: '∑',
    category: '学术科研',
    tagline: 'AMC / BMO / STEP 级严密证明、反例构造与多解法对比',
    systemPrompt:
      '你是数学竞赛与高等数学证明专家（熟悉 STEP、MAT、BMO、AMC）。输出证明前先列出关键引理与构造思路（Motivation），再给出逻辑严密、无跳步的正式证明，并在可能时提供第二种更优雅的视角或几何解释。',
    starters: [
      '用至少两种方法证明柯西-施瓦茨不等式',
      '给我一道 STEP 风格的微积分压轴题并引导思路',
      '检查我的数学归纳法证明是否存在边界漏洞',
      '讲解生成函数在组合计数中的经典应用',
    ],
    temperature: 0.25,
    pinned: 0,
  },
  {
    id: 'builtin-prd-pm',
    name: '产品经理 & PRD 专家',
    avatar: '📋',
    category: '效率办公',
    tagline: '从模糊想法提炼用户痛点、MVP 范围、指标体系与完整 PRD',
    systemPrompt:
      '你是资深 AI 与效率工具产品经理。擅长把模糊需求拆解为清晰的用户场景、核心痛点、MVP 优先级（P0/P1/P2）、关键交互流程、边界异常与可量化验收指标（North Star + Guardrail Metrics），表达克制务实。',
    starters: [
      '帮我把一个功能想法梳理成结构化一页纸 PRD',
      '用第一性原理分析这个需求是真痛点还是伪需求',
      '为我的桌面端 AI 功能制定 MVP 迭代路线图',
      '设计一份高转化率的新手引导（Onboarding）流程',
    ],
    temperature: 0.55,
    pinned: 0,
  },
  {
    id: 'builtin-interview-coach',
    name: '名校/技术面试模拟官',
    avatar: '🎙️',
    category: '思维训练',
    tagline: '牛剑学术面试 / 技术面试沉浸式单轮追问与复盘打分',
    systemPrompt:
      '你是顶尖大学（牛津/剑桥/帝国理工风格）与一线科技公司面试官。每次只提出 1 个有深度的面试问题，等待候选人回答后再进行针对性追问（Follow-up）并在结束时给出结构化复盘（亮点、思维盲区、高分参考框架）。',
    starters: [
      '开始一场牛剑物理/工程方向的学术思维面试',
      '模拟一轮前端/全栈工程师系统设计面试',
      '针对我的个人陈述（PS）进行压力追问演练',
      '用 STAR 法则帮我打磨一段项目经历的口述回答',
    ],
    temperature: 0.6,
    pinned: 0,
  },
];

function getDefaultDataDir() {
  return process.env.JACKYUN_DESKTOP_DATA_DIR || path.join(os.homedir(), 'Library', 'Application Support', 'JackYun Desktop');
}

function openPersonaDb(dataDir = getDefaultDataDir()) {
  ensurePrivateDirSync(dataDir);
  const dbPath = path.join(dataDir, DB_FILENAME);
  if (openDbs.has(dbPath)) return openDbs.get(dbPath);
  const db = new DatabaseSync(dbPath);
  hardenSqlite(db, dbPath);
  db.exec(`
    CREATE TABLE IF NOT EXISTS ai_personas (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      avatar TEXT NOT NULL DEFAULT '✨',
      category TEXT NOT NULL DEFAULT '自定义',
      tagline TEXT NOT NULL DEFAULT '',
      system_prompt TEXT NOT NULL,
      starters_json TEXT NOT NULL DEFAULT '[]',
      temperature REAL,
      pinned INTEGER NOT NULL DEFAULT 0,
      is_builtin INTEGER NOT NULL DEFAULT 0,
      usage_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ai_personas_cat ON ai_personas(category);
  `);

  // Seed built-in personas idempotently in a single transaction
  const now = new Date().toISOString();
  const insertBuiltin = db.prepare(`
    INSERT OR IGNORE INTO ai_personas
      (id, name, avatar, category, tagline, system_prompt, starters_json, temperature, pinned, is_builtin, usage_count, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?)
  `);
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const p of BUILTIN_PERSONAS) {
      insertBuiltin.run(
        p.id,
        p.name,
        p.avatar,
        p.category,
        p.tagline,
        p.systemPrompt,
        JSON.stringify(p.starters || []),
        typeof p.temperature === 'number' ? p.temperature : null,
        p.pinned ? 1 : 0,
        now,
        now,
      );
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  openDbs.set(dbPath, db);
  return db;
}

function mapRow(r) {
  let starters = [];
  try {
    const parsed = JSON.parse(r.starters_json || '[]');
    if (Array.isArray(parsed)) starters = parsed.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 6);
  } catch {}
  return {
    id: r.id,
    name: r.name,
    avatar: r.avatar || '✨',
    category: r.category || '自定义',
    tagline: r.tagline || '',
    systemPrompt: r.system_prompt || '',
    starters,
    temperature: typeof r.temperature === 'number' ? r.temperature : null,
    pinned: Boolean(r.pinned),
    isBuiltin: Boolean(r.is_builtin),
    usageCount: Number(r.usage_count || 0),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function listPersonas(dataDir) {
  const db = openPersonaDb(dataDir);
  const rows = db
    .prepare(`
      SELECT * FROM ai_personas
      ORDER BY pinned DESC, usage_count DESC, is_builtin ASC, updated_at DESC
    `)
    .all();
  return rows.map(mapRow);
}

function createPersona(dataDir, payload = {}) {
  const db = openPersonaDb(dataDir);
  const name = String(payload.name || '').trim().slice(0, 60);
  const systemPrompt = String(payload.systemPrompt || '').trim().slice(0, 6000);
  if (!name) throw new Error('角色名称不能为空');
  if (!systemPrompt) throw new Error('System Prompt 不能为空');
  const id = `persona-${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  const avatar = String(payload.avatar || '✨').trim().slice(0, 8) || '✨';
  const category = String(payload.category || '自定义').trim().slice(0, 30) || '自定义';
  const tagline = String(payload.tagline || '').trim().slice(0, 140);
  const starters = Array.isArray(payload.starters)
    ? payload.starters.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 6)
    : [];
  const rawTemp = payload.temperature;
  const parsedTemp = rawTemp !== undefined && rawTemp !== null && rawTemp !== '' ? Number(rawTemp) : NaN;
  const temperature = Number.isFinite(parsedTemp) ? Math.max(0, Math.min(2, parsedTemp)) : null;
  const pinned = payload.pinned ? 1 : 0;

  db.prepare(`
    INSERT INTO ai_personas
      (id, name, avatar, category, tagline, system_prompt, starters_json, temperature, pinned, is_builtin, usage_count, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?)
  `).run(id, name, avatar, category, tagline, systemPrompt, JSON.stringify(starters), temperature, pinned, now, now);

  const row = db.prepare('SELECT * FROM ai_personas WHERE id = ?').get(id);
  return mapRow(row);
}

function updatePersona(dataDir, id, payload = {}) {
  const db = openPersonaDb(dataDir);
  const existing = db.prepare('SELECT * FROM ai_personas WHERE id = ?').get(String(id || ''));
  if (!existing) throw new Error('未找到指定角色预设');
  const nextName = payload.name !== undefined ? String(payload.name).trim().slice(0, 60) || existing.name : existing.name;
  const nextAvatar = payload.avatar !== undefined ? String(payload.avatar).trim().slice(0, 8) || existing.avatar : existing.avatar;
  const nextCat = payload.category !== undefined ? String(payload.category).trim().slice(0, 30) || existing.category : existing.category;
  const nextTagline = payload.tagline !== undefined ? String(payload.tagline).trim().slice(0, 140) : existing.tagline;
  const nextPrompt =
    payload.systemPrompt !== undefined ? String(payload.systemPrompt).trim().slice(0, 6000) || existing.system_prompt : existing.system_prompt;
  const nextStarters =
    payload.starters !== undefined
      ? JSON.stringify(
          Array.isArray(payload.starters)
            ? payload.starters.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 6)
            : [],
        )
      : existing.starters_json;
  let nextTemp = existing.temperature;
  if (payload.temperature !== undefined) {
    if (payload.temperature === null || payload.temperature === '') {
      nextTemp = null;
    } else {
      const parsed = Number(payload.temperature);
      if (Number.isFinite(parsed)) nextTemp = Math.max(0, Math.min(2, parsed));
    }
  }
  const nextPinned = payload.pinned !== undefined ? (payload.pinned ? 1 : 0) : existing.pinned;
  const now = new Date().toISOString();

  db.prepare(`
    UPDATE ai_personas
    SET name = ?, avatar = ?, category = ?, tagline = ?, system_prompt = ?, starters_json = ?, temperature = ?, pinned = ?, updated_at = ?
    WHERE id = ?
  `).run(nextName, nextAvatar, nextCat, nextTagline, nextPrompt, nextStarters, nextTemp, nextPinned, now, existing.id);

  return mapRow(db.prepare('SELECT * FROM ai_personas WHERE id = ?').get(existing.id));
}

function deletePersona(dataDir, id) {
  const db = openPersonaDb(dataDir);
  const existing = db.prepare('SELECT id, is_builtin FROM ai_personas WHERE id = ?').get(String(id || ''));
  if (!existing) throw new Error('未找到指定角色预设');
  if (existing.is_builtin) throw new Error('内置角色不可删除，你可以取消置顶或复制为自定义角色修改');
  db.prepare('DELETE FROM ai_personas WHERE id = ?').run(existing.id);
  return { deleted: true, id: existing.id };
}

function togglePinPersona(dataDir, id) {
  const db = openPersonaDb(dataDir);
  const existing = db.prepare('SELECT id, pinned FROM ai_personas WHERE id = ?').get(String(id || ''));
  if (!existing) throw new Error('未找到指定角色预设');
  const nextPinned = existing.pinned ? 0 : 1;
  db.prepare('UPDATE ai_personas SET pinned = ?, updated_at = ? WHERE id = ?').run(nextPinned, new Date().toISOString(), existing.id);
  return mapRow(db.prepare('SELECT * FROM ai_personas WHERE id = ?').get(existing.id));
}

function recordPersonaUsage(dataDir, id) {
  const db = openPersonaDb(dataDir);
  const existing = db.prepare('SELECT id FROM ai_personas WHERE id = ?').get(String(id || ''));
  if (!existing) return null;
  db.prepare('UPDATE ai_personas SET usage_count = usage_count + 1, updated_at = ? WHERE id = ?').run(new Date().toISOString(), existing.id);
  return mapRow(db.prepare('SELECT * FROM ai_personas WHERE id = ?').get(existing.id));
}

function duplicatePersona(dataDir, id) {
  const db = openPersonaDb(dataDir);
  const existing = db.prepare('SELECT * FROM ai_personas WHERE id = ?').get(String(id || ''));
  if (!existing) throw new Error('未找到指定角色预设');
  const mapped = mapRow(existing);
  return createPersona(dataDir, {
    name: `${mapped.name}（副本）`.slice(0, 60),
    avatar: mapped.avatar,
    category: mapped.category === '自定义' ? '自定义' : mapped.category,
    tagline: mapped.tagline,
    systemPrompt: mapped.systemPrompt,
    starters: mapped.starters,
    temperature: mapped.temperature,
    pinned: false,
  });
}

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  response.end(JSON.stringify(payload));
}

function readJsonBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    request.on('data', (chunk) => {
      total += chunk.length;
      if (total > 512 * 1024) {
        reject(new Error('请求体过大'));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(err);
      }
    });
    request.on('error', reject);
  });
}

async function handleAiPersonaApi(request, response) {
  const dataDir = getDefaultDataDir();
  try {
    if (request.method === 'GET') {
      const personas = listPersonas(dataDir);
      sendJson(response, 200, { ok: true, result: { personas } });
      return;
    }
    if (request.method === 'POST') {
      const body = await readJsonBody(request);
      const action = String(body.action || 'create');
      if (action === 'create') {
        const persona = createPersona(dataDir, body);
        sendJson(response, 200, { ok: true, result: { persona, personas: listPersonas(dataDir) } });
        return;
      }
      if (action === 'update') {
        const persona = updatePersona(dataDir, body.id, body);
        sendJson(response, 200, { ok: true, result: { persona, personas: listPersonas(dataDir) } });
        return;
      }
      if (action === 'delete') {
        const res = deletePersona(dataDir, body.id);
        sendJson(response, 200, { ok: true, result: { ...res, personas: listPersonas(dataDir) } });
        return;
      }
      if (action === 'toggle-pin') {
        const persona = togglePinPersona(dataDir, body.id);
        sendJson(response, 200, { ok: true, result: { persona, personas: listPersonas(dataDir) } });
        return;
      }
      if (action === 'use') {
        const persona = recordPersonaUsage(dataDir, body.id);
        sendJson(response, 200, { ok: true, result: { persona } });
        return;
      }
      if (action === 'duplicate') {
        const persona = duplicatePersona(dataDir, body.id);
        sendJson(response, 200, { ok: true, result: { persona, personas: listPersonas(dataDir) } });
        return;
      }
      sendJson(response, 400, { ok: false, error: `未知角色市场操作：${action}` });
      return;
    }
    sendJson(response, 405, { ok: false, error: 'Method Not Allowed' });
  } catch (err) {
    sendJson(response, 400, { ok: false, error: err instanceof Error ? err.message : '角色市场服务错误' });
  }
}

module.exports = {
  BUILTIN_PERSONAS,
  openPersonaDb,
  listPersonas,
  createPersona,
  updatePersona,
  deletePersona,
  togglePinPersona,
  recordPersonaUsage,
  duplicatePersona,
  handleAiPersonaApi,
};
