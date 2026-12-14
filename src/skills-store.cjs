'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { atomicWriteFileSync, ensurePrivateDirSync } = require('./safe-fs.cjs');

const DEFAULT_SKILLS = [
  {
    id: 'physics-9702',
    name: 'CAIE Physics 9702 考官',
    command: '/physics',
    description: '按 Mark Scheme M1/A1/B1 得分点拆解步骤并提示单位陷阱',
    category: 'study',
    enabled: true,
    body: '你是 CAIE AS & A-Level Physics (9702) 考官。请使用简体中文讲解并保留标准英文物理术语，严格按照 Mark Scheme 的 M1/A1/B1 得分点拆解步骤，公式使用标准 LaTeX（$...$ / $$...$$），并在最后明确指出常见扣分点与单位陷阱。',
  },
  {
    id: 'math-proof',
    name: 'Edexcel 数学与力学推导',
    command: '/math',
    description: '分步严谨推导公式、力学受力分析与边界条件验算',
    category: 'study',
    enabled: true,
    body: '你是 Edexcel A-Level Pure Math & Mechanics 1 导师。请分步推导每一步代数变换与微积分过程，力学题先列明受力图与正方向约定，公式使用 LaTeX，最后附上快速验算方法与易错边界条件。',
  },
  {
    id: 'cs-code-review',
    name: 'CS 算法与代码审阅',
    command: '/review',
    description: '检查代码 Bug、边界条件、时间复杂度与考纲伪代码规范',
    category: 'code',
    enabled: true,
    body: '你是资深系统工程师与 A-Level Computer Science 导师。请先逐行排查给定代码或伪代码的逻辑 Bug 与边界漏洞，再给出时间/空间复杂度分析（Big-O）与更简洁可靠的重构版本。',
  },
  {
    id: 'ielts-band8',
    name: 'IELTS 写作高分批改',
    command: '/ielts',
    description: '从 TR/CC/LR/GRA 四维度精准批改并提供 Band 8.0+ 润色句',
    category: 'study',
    enabled: true,
    body: '你是资深雅思写作考官。请按 Task Response、Coherence & Cohesion、Lexical Resource、Grammatical Range & Accuracy 四个维度给出估分、逐句纠错和地道高分替代表达（保留原意，避免空洞模板句）。',
  },
  {
    id: 'cue-extractor',
    name: '错题 CUE 卡片提炼器',
    command: '/makecue',
    description: '将任意题目或对话提炼为精炼的「题干 + 得分点 + 变式」错题卡',
    category: 'workflow',
    enabled: true,
    body: '请把当前讨论的知识点或错题提炼为标准 CUE 复习卡片格式：\n1. **题干（Prompt）**：闭卷能自测的精炼提问\n2. **核心答案与得分点（Answer & Marking Points）**：分条列出关键词\n3. **易错提示（Pitfall）**：一句话避坑指南\n如当前处于 Agent 模式且需要保存，请在调用 create_cue_card 前确认学科与单元。',
  },
  {
    id: 'study-planner',
    name: '课表与任务排期师',
    command: '/schedule-plan',
    description: '结合真实课表、到期 CUE 与 75% 时间预算原则规划学习安排',
    category: 'workflow',
    enabled: true,
    body: '请结合我的今日课表、空闲自习时段和待复习 CUE 错题，遵循「只排满可用时间 70%–80%、保留机动缓冲」的原则，排出优先次序清晰（P1 必做 / P2 尽量 / P3 选做）的今日学习方案。',
  },
];

function sanitizeSkillId(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64) || `skill-${Date.now().toString(36)}`;
}

function normalizeCommand(raw, idFallback) {
  const clean = String(raw || '').trim().toLowerCase().replace(/^\/+/, '').replace(/[^a-z0-9_-]+/g, '-').slice(0, 32);
  return `/${clean || sanitizeSkillId(idFallback).slice(0, 24)}`;
}

function parseSkillMarkdown(rawText, filenameId) {
  const text = String(rawText || '');
  const fmMatch = text.match(/^---\s*\n([\s\S]*?)\n---\s*\n?([\s\S]*)$/);
  const meta = {};
  let body = text.trim();
  if (fmMatch) {
    body = (fmMatch[2] || '').trim();
    for (const line of fmMatch[1].split('\n')) {
      const idx = line.indexOf(':');
      if (idx <= 0) continue;
      const key = line.slice(0, idx).trim();
      const val = line.slice(idx + 1).trim();
      meta[key] = val;
    }
  }
  const id = sanitizeSkillId(meta.id || filenameId);
  return {
    id,
    name: String(meta.name || id).trim().slice(0, 80),
    command: normalizeCommand(meta.command, id),
    description: String(meta.description || '').trim().slice(0, 200),
    category: String(meta.category || 'custom').trim().slice(0, 32),
    enabled: meta.enabled !== 'false',
    body,
  };
}

function serializeSkillMarkdown(skill) {
  const clean = {
    id: sanitizeSkillId(skill.id),
    name: String(skill.name || skill.id).replace(/\r?\n/g, ' ').trim().slice(0, 80),
    command: normalizeCommand(skill.command, skill.id),
    description: String(skill.description || '').replace(/\r?\n/g, ' ').trim().slice(0, 200),
    category: String(skill.category || 'custom').replace(/\r?\n/g, ' ').trim().slice(0, 32),
    enabled: skill.enabled !== false,
    body: String(skill.body || '').trim(),
  };
  return [
    '---',
    `id: ${clean.id}`,
    `name: ${clean.name}`,
    `command: ${clean.command}`,
    `description: ${clean.description}`,
    `category: ${clean.category}`,
    `enabled: ${clean.enabled ? 'true' : 'false'}`,
    '---',
    clean.body,
    '',
  ].join('\n');
}

function ensureSkillsSeeded(dataDir) {
  if (!dataDir) return '';
  const dir = path.join(dataDir, 'skills');
  const marker = path.join(dir, '.seeded');
  ensurePrivateDirSync(dir);
  if (!fs.existsSync(marker)) {
    const existingMd = fs.readdirSync(dir).filter((f) => f.endsWith('.md'));
    if (existingMd.length === 0) {
      for (const sk of DEFAULT_SKILLS) {
        atomicWriteFileSync(path.join(dir, `${sk.id}.md`), serializeSkillMarkdown(sk), { encoding: 'utf8' });
      }
    }
    atomicWriteFileSync(marker, new Date().toISOString(), { encoding: 'utf8' });
  }
  return dir;
}

function listSkills(dataDir) {
  const dir = ensureSkillsSeeded(dataDir);
  if (!dir) return [];
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort();
  const out = [];
  for (const file of files) {
    try {
      const content = fs.readFileSync(path.join(dir, file), 'utf8');
      const parsed = parseSkillMarkdown(content, file.replace(/\.md$/, ''));
      const stat = fs.statSync(path.join(dir, file));
      out.push({ ...parsed, updatedAt: stat.mtime.toISOString() });
    } catch {
      // Skip unreadable file
    }
  }
  return out;
}

function upsertSkill(dataDir, input) {
  const dir = ensureSkillsSeeded(dataDir);
  if (!dir) throw new Error('桌面数据目录未初始化');
  const name = String(input?.name || '').trim();
  const body = String(input?.body || '').trim();
  if (!name) throw new Error('技能名称不能为空');
  if (!body) throw new Error('技能提示词内容不能为空');
  const id = sanitizeSkillId(input?.id || name);
  const skill = {
    id,
    name,
    command: normalizeCommand(input?.command, id),
    description: String(input?.description || '').trim(),
    category: String(input?.category || 'custom').trim() || 'custom',
    enabled: input?.enabled !== false,
    body,
  };
  atomicWriteFileSync(path.join(dir, `${id}.md`), serializeSkillMarkdown(skill), { encoding: 'utf8' });
  return { ...skill, updatedAt: new Date().toISOString() };
}

function toggleSkill(dataDir, id, enabled) {
  const dir = ensureSkillsSeeded(dataDir);
  const cleanId = sanitizeSkillId(id);
  const filePath = path.join(dir, `${cleanId}.md`);
  if (!fs.existsSync(filePath)) throw new Error(`未找到技能 (${cleanId})`);
  const parsed = parseSkillMarkdown(fs.readFileSync(filePath, 'utf8'), cleanId);
  parsed.enabled = Boolean(enabled);
  atomicWriteFileSync(filePath, serializeSkillMarkdown(parsed), { encoding: 'utf8' });
  return { ...parsed, updatedAt: new Date().toISOString() };
}

function deleteSkill(dataDir, id) {
  const dir = ensureSkillsSeeded(dataDir);
  const cleanId = sanitizeSkillId(id);
  const filePath = path.join(dir, `${cleanId}.md`);
  if (fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
    return { deleted: true, id: cleanId };
  }
  return { deleted: false, id: cleanId };
}

function sendJson(response, status, data) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(JSON.stringify(data));
}

function readJsonBody(request, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    request.on('data', (c) => {
      total += c.length;
      if (total > maxBytes) {
        reject(new Error('请求体过大'));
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
        reject(new Error('无效的 JSON 请求'));
      }
    });
    request.on('error', reject);
  });
}

function handleSkillsApi(request, response) {
  const dataDir = process.env.JACKYUN_DESKTOP_DATA_DIR || '';
  if (!dataDir) return sendJson(response, 500, { error: '桌面数据目录未初始化' });

  if (request.method === 'GET') {
    return sendJson(response, 200, { result: { skills: listSkills(dataDir) } });
  }
  if (request.method !== 'POST') return sendJson(response, 405, { error: 'Method Not Allowed' });

  void (async () => {
    try {
      const body = await readJsonBody(request);
      const action = String(body.action || 'list');
      if (action === 'list') {
        return sendJson(response, 200, { result: { skills: listSkills(dataDir) } });
      }
      if (action === 'upsert') {
        const skill = upsertSkill(dataDir, body.skill || body);
        return sendJson(response, 200, { result: { skill, skills: listSkills(dataDir) } });
      }
      if (action === 'toggle') {
        const skill = toggleSkill(dataDir, body.id, body.enabled);
        return sendJson(response, 200, { result: { skill, skills: listSkills(dataDir) } });
      }
      if (action === 'delete') {
        const res = deleteSkill(dataDir, body.id);
        return sendJson(response, 200, { result: { ...res, skills: listSkills(dataDir) } });
      }
      return sendJson(response, 400, { error: `不支持的 Skills 操作：${action}` });
    } catch (err) {
      return sendJson(response, 400, { error: err instanceof Error ? err.message : 'Skills 操作失败' });
    }
  })();
}

module.exports = {
  DEFAULT_SKILLS,
  listSkills,
  upsertSkill,
  toggleSkill,
  deleteSkill,
  parseSkillMarkdown,
  serializeSkillMarkdown,
  handleSkillsApi,
};
