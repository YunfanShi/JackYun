'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { atomicWriteFileSync, ensurePrivateDirSync, hardenSqlite } = require('./safe-fs.cjs');

const dbCache = new Map();

function openAiChatDb(dataDir) {
  if (!dataDir) throw new Error('桌面数据目录未初始化');
  if (dbCache.has(dataDir)) return dbCache.get(dataDir);
  ensurePrivateDirSync(dataDir);
  const dbPath = path.join(dataDir, 'ai-chats.sqlite');
  const db = new DatabaseSync(dbPath);
  hardenSqlite(db, dbPath);

  db.exec(`

    CREATE TABLE IF NOT EXISTS ai_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ai_conversations (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL DEFAULT '新对话',
      model_key TEXT NOT NULL DEFAULT '',
      pinned INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ai_conv_updated ON ai_conversations(pinned DESC, updated_at DESC);

    CREATE TABLE IF NOT EXISTS ai_messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      role TEXT NOT NULL,
      content TEXT NOT NULL DEFAULT '',
      reasoning TEXT NOT NULL DEFAULT '',
      model_name TEXT NOT NULL DEFAULT '',
      failed INTEGER NOT NULL DEFAULT 0,
      elapsed_ms INTEGER NOT NULL DEFAULT 0,
      chars_per_sec INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'complete',
      tool_trace_json TEXT NOT NULL DEFAULT '[]',
      attachments_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      FOREIGN KEY (conversation_id) REFERENCES ai_conversations(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_ai_msg_conv_seq ON ai_messages(conversation_id, seq ASC);

    CREATE TABLE IF NOT EXISTS ai_attachments (
      id TEXT PRIMARY KEY,
      message_id TEXT NOT NULL,
      name TEXT NOT NULL,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      content_text TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      FOREIGN KEY (message_id) REFERENCES ai_messages(id) ON DELETE CASCADE
    );
  `);

  try {
    const convCols = db.prepare('PRAGMA table_info(ai_conversations)').all();
    if (!convCols.some((c) => c.name === 'archived')) {
      db.exec('ALTER TABLE ai_conversations ADD COLUMN archived INTEGER NOT NULL DEFAULT 0');
    }
    if (!convCols.some((c) => c.name === 'settings_json')) {
      db.exec("ALTER TABLE ai_conversations ADD COLUMN settings_json TEXT NOT NULL DEFAULT '{}'");
    }
    const cols = db.prepare('PRAGMA table_info(ai_messages)').all();
    if (!cols.some((c) => c.name === 'finish_reason')) db.exec("ALTER TABLE ai_messages ADD COLUMN finish_reason TEXT NOT NULL DEFAULT ''");
    if (!cols.some((c) => c.name === 'context_divider')) db.exec('ALTER TABLE ai_messages ADD COLUMN context_divider INTEGER NOT NULL DEFAULT 0');
    if (!cols.some((c) => c.name === 'status')) {
      db.exec("ALTER TABLE ai_messages ADD COLUMN status TEXT NOT NULL DEFAULT 'complete'");
    }
    if (!cols.some((c) => c.name === 'images_json')) db.exec("ALTER TABLE ai_messages ADD COLUMN images_json TEXT NOT NULL DEFAULT '[]'");
    if (!cols.some((c) => c.name === 'versions_json')) db.exec("ALTER TABLE ai_messages ADD COLUMN versions_json TEXT NOT NULL DEFAULT '[]'");
    if (!cols.some((c) => c.name === 'active_version')) db.exec('ALTER TABLE ai_messages ADD COLUMN active_version INTEGER');
    if (!cols.some((c) => c.name === 'error_message')) db.exec("ALTER TABLE ai_messages ADD COLUMN error_message TEXT NOT NULL DEFAULT ''");
  } catch {
    // Quiet
  }
  db.prepare("UPDATE ai_messages SET status = 'interrupted' WHERE status = 'streaming'").run();
  db.prepare("INSERT OR REPLACE INTO ai_meta (key, value) VALUES ('schema_version', '4')").run();

  function safeJson(str, fallback) {
    try {
      const parsed = JSON.parse(str);
      return parsed ?? fallback;
    } catch {
      return fallback;
    }
  }

  function mapMessage(r) {
    return {
      id: r.id,
      role: r.role === 'user' ? 'user' : 'assistant',
      content: r.content,
      ...(r.finish_reason ? { finishReason: r.finish_reason } : {}),
      ...(r.context_divider ? { isContextDivider: true } : {}),
      ...(r.reasoning ? { reasoning: r.reasoning } : {}),
      ...(r.model_name ? { modelName: r.model_name } : {}),
      ...(r.failed ? { failed: true } : {}),
      ...(r.status && r.status !== 'complete' ? { status: r.status } : {}),
      ...(r.error_message ? { errorMessage: r.error_message } : {}),
      ...(r.elapsed_ms ? { elapsedMs: Number(r.elapsed_ms) } : {}),
      ...(r.chars_per_sec ? { charsPerSec: Number(r.chars_per_sec) } : {}),
      ...(r.tool_trace_json && r.tool_trace_json !== '[]' ? { toolTrace: safeJson(r.tool_trace_json, []) } : {}),
      ...(r.attachments_json && r.attachments_json !== '[]' ? { attachments: safeJson(r.attachments_json, []) } : {}),
      ...(r.images_json && r.images_json !== '[]' ? { images: safeJson(r.images_json, []) } : {}),
      ...(r.versions_json && r.versions_json !== '[]' ? { versions: safeJson(r.versions_json, []), activeVersion: r.active_version } : {}),
      createdAt: r.created_at,
    };
  }

  function getMessages(conversationId) {
    return db
      .prepare('SELECT * FROM ai_messages WHERE conversation_id = ? ORDER BY seq ASC, created_at ASC')
      .all(String(conversationId))
      .map(mapMessage);
  }

  function listConversations({ query = '', limit = 80, includeMessages = true } = {}) {
    const safeLimit = Math.max(1, Math.min(200, Number(limit) || 80));
    const q = String(query || '').trim();
    let rows;
    if (q) {
      const like = `%${q}%`;
      rows = db
        .prepare(`
          SELECT DISTINCT c.* FROM ai_conversations c
          LEFT JOIN ai_messages m ON m.conversation_id = c.id
          WHERE c.title LIKE ? OR m.content LIKE ?
          ORDER BY c.pinned DESC, c.updated_at DESC
          LIMIT ?
        `)
        .all(like, like, safeLimit);
    } else {
      rows = db
        .prepare('SELECT * FROM ai_conversations ORDER BY pinned DESC, updated_at DESC LIMIT ?')
        .all(safeLimit);
    }
    return rows.map((r) => mapConversation(r, includeMessages));
  }

  function mapConversation(r, includeMessages = true) {
    return {
      id: r.id,
      title: r.title,
      modelKey: r.model_key,
      pinned: Boolean(r.pinned),
      archived: Boolean(r.archived),
      settings: safeJson(r.settings_json || '{}', {}),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      messages: includeMessages ? getMessages(r.id) : [],
    };
  }

  function getConversation(id) {
    const row = db.prepare('SELECT * FROM ai_conversations WHERE id = ?').get(String(id));
    return row ? mapConversation(row) : null;
  }

  // The workspace already searches its in-memory chats, including unsaved edits.
  // Return short excerpts for older chats without loading images or settings.
  function searchHistory({ query, role, excludeIds, offset } = {}) {
    const q = String(query || '').trim().slice(0, 160);
    const filter = role === 'user' || role === 'assistant' ? role : '';
    const skip = Number.isSafeInteger(offset) && offset > 0 ? offset : 0;
    const excluded = Array.isArray(excludeIds) ? excludeIds.filter(id => typeof id === 'string') : [];
    const rows = db.prepare(`
      WITH chats AS (
        SELECT id, title, archived, updated_at FROM ai_conversations
        WHERE id NOT IN (SELECT value FROM json_each(:excluded))
      ), matches AS (
        SELECT c.id, c.title, c.archived, c.updated_at, NULL AS messageId,
               'title' AS role, '' AS snippet, NULL AS seq
        FROM chats c
        WHERE :role = '' AND instr(lower(c.title), lower(:q)) > 0
        UNION ALL
        SELECT c.id, c.title, c.archived, c.updated_at, m.id, m.role,
               substr(m.content, max(1, instr(lower(m.content), lower(:q)) - 36), length(:q) + 112),
               m.seq
        FROM chats c JOIN ai_messages m ON m.conversation_id = c.id
        WHERE :q != '' AND (:role = '' OR m.role = :role)
          AND instr(lower(m.content), lower(:q)) > 0
      )
      SELECT id, title, archived, updated_at AS updatedAt, messageId, role, snippet
      FROM matches ORDER BY updated_at DESC, id, (messageId IS NULL) DESC, seq DESC, messageId
      LIMIT 41 OFFSET :skip
    `).all({ ':q': q, ':role': filter, ':excluded': JSON.stringify(excluded), ':skip': skip });
    return { hits: rows.slice(0, 40).map(row => ({ ...row, archived: Boolean(row.archived) })), hasMore: rows.length > 40 };
  }

  function upsertConversation({ id, title = '新对话', modelKey = '', pinned = false, archived = false, settings, createdAt, updatedAt }) {
    const cleanId = String(id || `conv-${Date.now()}`).slice(0, 80);
    const now = new Date().toISOString();
    const cleanTitle = String(title || '新对话').trim().slice(0, 120) || '新对话';
    const settingsJson = settings && typeof settings === 'object' ? JSON.stringify(settings) : null;
    db.prepare(`
      INSERT INTO ai_conversations (id, title, model_key, pinned, archived, settings_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        title = excluded.title,
        model_key = CASE WHEN excluded.model_key != '' THEN excluded.model_key ELSE ai_conversations.model_key END,
        pinned = excluded.pinned,
        archived = excluded.archived,
        settings_json = CASE WHEN ? IS NOT NULL THEN excluded.settings_json ELSE ai_conversations.settings_json END,
        updated_at = excluded.updated_at
    `).run(
      cleanId,
      cleanTitle,
      String(modelKey || '').slice(0, 200),
      pinned ? 1 : 0,
      archived ? 1 : 0,
      settingsJson || '{}',
      createdAt || now,
      updatedAt || now,
      settingsJson,
    );
    return db.prepare('SELECT * FROM ai_conversations WHERE id = ?').get(cleanId);
  }

  // Retrying a lost initial response must not reset pin/archive/settings of an existing thread.
  function createConversationIfMissing(conversation) {
    const current = getConversation(conversation?.id);
    if (current) return current;
    upsertConversation(conversation || {});
    return getConversation(conversation?.id);
  }

  function upsertMessage(conversationId, msg, seqOverride) {
    const convId = String(conversationId || '').slice(0, 80);
    if (!convId) throw new Error('缺少 conversationId');
    const now = new Date().toISOString();
    // Ensure parent conversation exists
    db.prepare(`
      INSERT OR IGNORE INTO ai_conversations (id, title, model_key, pinned, created_at, updated_at)
      VALUES (?, '新对话', '', 0, ?, ?)
    `).run(convId, now, now);

    const msgId = String(msg.id || `msg-${Date.now()}`).slice(0, 80);
    const existing = db.prepare('SELECT seq FROM ai_messages WHERE id = ?').get(msgId);
    let seq = Number.isInteger(seqOverride) ? seqOverride : existing ? Number(existing.seq) : null;
    if (seq === null) {
      const maxRow = db.prepare('SELECT COALESCE(MAX(seq), -1) AS m FROM ai_messages WHERE conversation_id = ?').get(convId);
      seq = Number(maxRow.m) + 1;
    }

    const statusVal = ['complete', 'streaming', 'stopped', 'interrupted', 'error'].includes(msg.status)
      ? msg.status
      : (msg.failed ? 'error' : 'complete');
    db.prepare(`
      INSERT INTO ai_messages (id, conversation_id, seq, role, content, reasoning, model_name, failed, elapsed_ms, chars_per_sec, status, error_message, tool_trace_json, attachments_json, images_json, versions_json, active_version, context_divider, finish_reason, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        seq = excluded.seq,
        content = excluded.content,
        reasoning = excluded.reasoning,
        model_name = excluded.model_name,
        failed = excluded.failed,
        elapsed_ms = excluded.elapsed_ms,
        chars_per_sec = excluded.chars_per_sec,
        status = excluded.status,
        error_message = excluded.error_message,
        tool_trace_json = excluded.tool_trace_json,
        attachments_json = excluded.attachments_json,
        images_json = excluded.images_json,
        versions_json = excluded.versions_json,
        active_version = excluded.active_version,
        context_divider = excluded.context_divider,
        finish_reason = excluded.finish_reason
    `).run(
      msgId,
      convId,
      seq,
      msg.role === 'user' ? 'user' : 'assistant',
      String(msg.content || ''),
      String(msg.reasoning || ''),
      String(msg.modelName || '').slice(0, 160),
      msg.failed ? 1 : 0,
      Number(msg.elapsedMs) || 0,
      Number(msg.charsPerSec) || 0,
      statusVal,
      String(msg.errorMessage || ''),
      JSON.stringify(Array.isArray(msg.toolTrace) ? msg.toolTrace : []),
      JSON.stringify(Array.isArray(msg.attachments) ? msg.attachments : []),
      JSON.stringify(Array.isArray(msg.images) ? msg.images : []),
      JSON.stringify(Array.isArray(msg.versions) ? msg.versions : []),
      Number.isInteger(msg.activeVersion) ? msg.activeVersion : null,
      msg.isContextDivider ? 1 : 0,
      String(msg.finishReason || '').slice(0, 64),
      msg.createdAt || now,
    );

    if (Array.isArray(msg.attachmentContents)) {
      const insAtt = db.prepare(`
        INSERT OR REPLACE INTO ai_attachments (id, message_id, name, size_bytes, content_text, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      for (const att of msg.attachmentContents.slice(0, 10)) {
        insAtt.run(
          String(att.id || `att-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`).slice(0, 80),
          msgId,
          String(att.name || 'file.txt').slice(0, 160),
          Number(att.size) || 0,
          String(att.content || '').slice(0, 100000),
          now,
        );
      }
    }

    db.prepare('UPDATE ai_conversations SET updated_at = ? WHERE id = ?').run(now, convId);
    return { id: msgId, seq };
  }

  function replaceConversationMessages(conversationId, messages) {
    const convId = String(conversationId || '').slice(0, 80);
    db.exec('BEGIN');
    try {
      db.prepare('DELETE FROM ai_messages WHERE conversation_id = ?').run(convId);
      (Array.isArray(messages) ? messages : []).forEach((m, idx) => {
        upsertMessage(convId, m, idx);
      });
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    return getMessages(convId);
  }

  function deleteConversation(id) {
    db.prepare('DELETE FROM ai_conversations WHERE id = ?').run(String(id || ''));
    return { deleted: true, id };
  }

  function exportAllJson() {
    const conversations = listConversations({ limit: 200, includeMessages: true });
    return {
      format: 'jackyun-ai-chats-v1',
      exportedAt: new Date().toISOString(),
      conversationCount: conversations.length,
      conversations,
    };
  }

  function importAllJson(payload, { createBackup = false, backupLabel = 'pre-import' } = {}) {
    const list = Array.isArray(payload) ? payload : Array.isArray(payload?.conversations) ? payload.conversations : [];
    if (list.length === 0) return { importedCount: 0, backupPath: null };

    let backupPath = null;
    if (createBackup) {
      const existing = exportAllJson();
      const backupDir = path.join(dataDir, 'backups');
      ensurePrivateDirSync(backupDir);
      backupPath = path.join(backupDir, `ai-chats-${backupLabel}-${Date.now()}.json`);
      atomicWriteFileSync(backupPath, JSON.stringify(existing, null, 2), { encoding: 'utf8' });
    }

    let importedCount = 0;
    db.exec('BEGIN');
    try {
      for (const conv of list.slice(0, 200)) {
        if (!conv || !conv.id) continue;
        upsertConversation({
          id: conv.id,
          title: conv.title || '新对话',
          modelKey: conv.modelKey || '',
          pinned: Boolean(conv.pinned),
          archived: Boolean(conv.archived),
          settings: conv.settings && typeof conv.settings === 'object' ? conv.settings : undefined,
          createdAt: conv.createdAt || conv.updatedAt,
          updatedAt: conv.updatedAt,
        });
        const msgs = Array.isArray(conv.messages) ? conv.messages : [];
        msgs.forEach((m, idx) => {
          upsertMessage(conv.id, m, idx);
        });
        importedCount += 1;
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    return { importedCount, backupPath };
  }

  function getStats() {
    const convCount = Number(db.prepare('SELECT COUNT(*) AS c FROM ai_conversations').get().c);
    const msgCount = Number(db.prepare('SELECT COUNT(*) AS c FROM ai_messages').get().c);
    const attCount = Number(db.prepare('SELECT COUNT(*) AS c FROM ai_attachments').get().c);
    return { convCount, msgCount, attCount, dbPath };
  }

  function close() {
    db.close();
    dbCache.delete(dataDir);
  }

  const api = {
    listConversations,
    searchHistory,
    getConversation,
    getMessages,
    upsertConversation,
    createConversationIfMissing,
    upsertMessage,
    removeDivider(conversationId, messageId) {
      db.prepare('DELETE FROM ai_messages WHERE conversation_id = ? AND id = ? AND context_divider = 1').run(String(conversationId), String(messageId));
    },
    replaceConversationMessages,
    deleteConversation,
    exportAllJson,
    importAllJson,
    getStats,
    close,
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

function readJsonBody(request, maxBytes = 32 * 1024 * 1024) {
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

function handleAiChatsApi(request, response, url) {
  const dataDir = process.env.JACKYUN_DESKTOP_DATA_DIR || '';
  if (!dataDir) return sendJson(response, 500, { error: '桌面数据目录未初始化' });
  const db = openAiChatDb(dataDir);

  if (request.method === 'GET') {
    if (url.searchParams.get('export') === 'json') {
      return sendJson(response, 200, { result: db.exportAllJson() });
    }
    const q = url.searchParams.get('q') || '';
    return sendJson(response, 200, {
      result: {
        conversations: db.listConversations({ query: q, includeMessages: url.searchParams.get('includeMessages') !== '0' }),
        stats: db.getStats(),
      },
    });
  }

  if (request.method !== 'POST') return sendJson(response, 405, { error: 'Method Not Allowed' });
  void (async () => {
    try {
      const body = await readJsonBody(request);
      const action = String(body.action || 'list');
      if (action === 'search-history') {
        return sendJson(response, 200, { result: db.searchHistory(body) });
      }
      if (action === 'get-conversation') {
        return sendJson(response, 200, { result: { conversation: db.getConversation(body.id) } });
      }
      if (action === 'create-conversation-if-missing') {
        const conv = body.conversation;
        if (!conv || typeof conv.id !== 'string' || !conv.id.trim() || conv.id.length > 80) {
          return sendJson(response, 400, { error: '无效会话 ID' });
        }
        return sendJson(response, 200, { result: { conversation: db.createConversationIfMissing(conv) } });
      }
      if (action === 'upsert-conversation') {
        const conv = db.upsertConversation(body.conversation || body);
        return sendJson(response, 200, { result: { conversation: conv, stats: db.getStats() } });
      }
      if (action === 'upsert-message') {
        const res = db.upsertMessage(body.conversationId, body.message || {});
        return sendJson(response, 200, { result: res });
      }
      if (action === 'remove-divider') {
        db.removeDivider(body.conversationId, body.messageId);
        return sendJson(response, 200, { result: { removed: true } });
      }
      if (action === 'replace-messages') {
        const messages = db.replaceConversationMessages(body.conversationId, body.messages || []);
        return sendJson(response, 200, { result: { messages } });
      }
      if (action === 'delete-conversation') {
        db.deleteConversation(body.id);
        return sendJson(response, 200, { result: { deleted: true, stats: db.getStats() } });
      }
      if (action === 'migrate-legacy' || action === 'import-json') {
        const res = db.importAllJson(body.payload || body.data || body.conversations || [], {
          createBackup: true,
          backupLabel: action === 'migrate-legacy' ? 'pre-migration' : 'pre-import',
        });
        return sendJson(response, 200, {
          result: { ...res, conversations: db.listConversations(), stats: db.getStats() },
        });
      }
      if (action === 'export-json') {
        return sendJson(response, 200, { result: db.exportAllJson() });
      }
      return sendJson(response, 400, { error: `不支持的会话数据库操作：${action}` });
    } catch (err) {
      return sendJson(response, 400, { error: err instanceof Error ? err.message : '操作失败' });
    }
  })();
}

module.exports = { openAiChatDb, handleAiChatsApi };
