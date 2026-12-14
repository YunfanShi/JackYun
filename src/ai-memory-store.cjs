'use strict';

const crypto = require('node:crypto');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { ensurePrivateDirSync, hardenSqlite } = require('./safe-fs.cjs');

const VALID_CATEGORIES = new Set(['study', 'preference', 'project', 'fact']);
const dbCache = new Map();

function normalizeCategory(raw) {
  const c = String(raw || 'fact').trim().toLowerCase();
  return VALID_CATEGORIES.has(c) ? c : 'fact';
}

function openAiMemoryDb(dataDir) {
  if (!dataDir) throw new Error('桌面数据目录未初始化');
  if (dbCache.has(dataDir)) return dbCache.get(dataDir);
  ensurePrivateDirSync(dataDir);
  const dbPath = path.join(dataDir, 'ai-memories.sqlite');
  const db = new DatabaseSync(dbPath);
  hardenSqlite(db, dbPath);

  db.exec(`
    CREATE TABLE IF NOT EXISTS ai_memories (
      id TEXT PRIMARY KEY,
      content TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'fact',
      pinned INTEGER NOT NULL DEFAULT 0,
      enabled INTEGER NOT NULL DEFAULT 1,
      source TEXT NOT NULL DEFAULT 'manual',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ai_mem_order ON ai_memories(pinned DESC, updated_at DESC);
  `);

  function mapRow(r) {
    return {
      id: r.id,
      content: r.content,
      category: normalizeCategory(r.category),
      pinned: Boolean(r.pinned),
      enabled: Boolean(r.enabled),
      source: r.source || 'manual',
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }

  function listMemories({ query = '', category = '', enabledOnly = false, limit = 120 } = {}) {
    const cap = Math.max(1, Math.min(300, Number(limit) || 120));
    const where = [];
    const params = [];
    if (enabledOnly) where.push('enabled = 1');
    const cat = String(category || '').trim().toLowerCase();
    if (cat && VALID_CATEGORIES.has(cat)) {
      where.push('category = ?');
      params.push(cat);
    }
    const q = String(query || '').trim();
    if (q) {
      where.push('content LIKE ?');
      params.push(`%${q}%`);
    }
    const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const rows = db
      .prepare(`SELECT * FROM ai_memories ${clause} ORDER BY pinned DESC, updated_at DESC LIMIT ?`)
      .all(...params, cap);
    return rows.map(mapRow);
  }

  function addMemory({ content, category = 'fact', pinned = false, enabled = true, source = 'manual' } = {}) {
    const clean = String(content || '').replace(/\s+/g, ' ').trim().slice(0, 600);
    if (!clean) throw new Error('记忆内容不能为空');
    const cat = normalizeCategory(category);
    const now = new Date().toISOString();

    // Deduplicate identical memory text
    const dup = db.prepare('SELECT * FROM ai_memories WHERE LOWER(TRIM(content)) = LOWER(?) LIMIT 1').get(clean);
    if (dup) {
      db.prepare('UPDATE ai_memories SET category = ?, enabled = 1, updated_at = ? WHERE id = ?').run(cat, now, dup.id);
      return mapRow(db.prepare('SELECT * FROM ai_memories WHERE id = ?').get(dup.id));
    }

    const id = `mem-${crypto.randomUUID().slice(0, 12)}`;
    db.prepare(`
      INSERT INTO ai_memories (id, content, category, pinned, enabled, source, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, clean, cat, pinned ? 1 : 0, enabled === false ? 0 : 1, String(source || 'manual').slice(0, 40), now, now);
    return mapRow(db.prepare('SELECT * FROM ai_memories WHERE id = ?').get(id));
  }

  function updateMemory(id, patch = {}) {
    const cleanId = String(id || '').trim();
    const existing = db.prepare('SELECT * FROM ai_memories WHERE id = ?').get(cleanId);
    if (!existing) throw new Error('未找到指定的长期记忆条目');
    const nextContent = patch.content !== undefined
      ? String(patch.content || '').replace(/\s+/g, ' ').trim().slice(0, 600)
      : existing.content;
    if (!nextContent) throw new Error('记忆内容不能为空');
    const nextCategory = patch.category !== undefined ? normalizeCategory(patch.category) : existing.category;
    const nextPinned = patch.pinned !== undefined ? (patch.pinned ? 1 : 0) : existing.pinned;
    const nextEnabled = patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : existing.enabled;
    const now = new Date().toISOString();
    db.prepare(`
      UPDATE ai_memories
      SET content = ?, category = ?, pinned = ?, enabled = ?, updated_at = ?
      WHERE id = ?
    `).run(nextContent, nextCategory, nextPinned, nextEnabled, now, cleanId);
    return mapRow(db.prepare('SELECT * FROM ai_memories WHERE id = ?').get(cleanId));
  }

  function deleteMemory(id) {
    const cleanId = String(id || '').trim();
    const res = db.prepare('DELETE FROM ai_memories WHERE id = ?').run(cleanId);
    return { deleted: Number(res.changes || 0) > 0, id: cleanId };
  }

  function bulkAddMemories(items = [], source = 'extracted') {
    const list = (Array.isArray(items) ? items : []).slice(0, 20);
    if (list.length === 0) return [];
    const added = [];
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const item of list) {
        const content = typeof item === 'string' ? item : item?.content;
        if (!content || !String(content).trim()) continue;
        added.push(addMemory({
          content,
          category: typeof item === 'object' ? item?.category : 'fact',
          pinned: Boolean(typeof item === 'object' && item?.pinned),
          enabled: true,
          source,
        }));
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    return added;
  }

  function buildMemoryPromptBlock({ limit = 24 } = {}) {
    const active = listMemories({ enabledOnly: true, limit });
    if (active.length === 0) return '';
    const lines = active.map((m) => `- [${m.category}] ${m.content}`);
    return `【跨对话长期记忆（用户已确认保存，回答时请自然结合这些背景与偏好）】\n${lines.join('\n')}`;
  }

  const api = {
    listMemories,
    addMemory,
    updateMemory,
    deleteMemory,
    bulkAddMemories,
    buildMemoryPromptBlock,
    close: () => {
      db.close();
      dbCache.delete(dataDir);
    },
  };
  dbCache.set(dataDir, api);
  return api;
}

function sendJson(response, status, data) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(JSON.stringify(data));
}

function readJsonBody(request, maxBytes = 256 * 1024) {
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
        reject(new Error('无效 JSON 请求'));
      }
    });
    request.on('error', reject);
  });
}

function handleAiMemoryApi(request, response, url) {
  const dataDir = process.env.JACKYUN_DESKTOP_DATA_DIR || '';
  if (!dataDir) return sendJson(response, 500, { error: '桌面数据目录未初始化' });
  const store = openAiMemoryDb(dataDir);

  if (request.method === 'GET') {
    const q = url?.searchParams?.get('q') || '';
    const category = url?.searchParams?.get('category') || '';
    const enabledOnly = url?.searchParams?.get('enabledOnly') === '1';
    const memories = store.listMemories({ query: q, category, enabledOnly });
    return sendJson(response, 200, {
      result: {
        memories,
        enabledCount: memories.filter((m) => m.enabled).length,
        promptBlock: store.buildMemoryPromptBlock(),
      },
    });
  }

  if (request.method !== 'POST') return sendJson(response, 405, { error: 'Method Not Allowed' });
  void (async () => {
    try {
      const body = await readJsonBody(request);
      const action = String(body.action || 'list');
      if (action === 'add') {
        const item = store.addMemory(body.memory || body);
        return sendJson(response, 200, { result: { memory: item, memories: store.listMemories() } });
      }
      if (action === 'bulk-add') {
        const added = store.bulkAddMemories(body.items || body.memories || [], body.source || 'extracted');
        return sendJson(response, 200, { result: { added, memories: store.listMemories() } });
      }
      if (action === 'update' || action === 'toggle' || action === 'pin') {
        const item = store.updateMemory(body.id, body.patch || body);
        return sendJson(response, 200, { result: { memory: item, memories: store.listMemories() } });
      }
      if (action === 'delete') {
        const res = store.deleteMemory(body.id);
        return sendJson(response, 200, { result: { ...res, memories: store.listMemories() } });
      }
      return sendJson(response, 400, { error: `不支持的长期记忆操作：${action}` });
    } catch (err) {
      return sendJson(response, 400, { error: err instanceof Error ? err.message : '长期记忆操作失败' });
    }
  })();
}

module.exports = {
  openAiMemoryDb,
  handleAiMemoryApi,
};
