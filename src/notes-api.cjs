'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { atomicWriteFileSync, ensurePrivateDirSync } = require('./safe-fs.cjs');

function getNotesDir(dataDir) {
  const dir = path.join(dataDir, 'study-notes');
  ensurePrivateDirSync(dir);
  return dir;
}

function sanitizeNoteName(raw) {
  const base = path.basename(String(raw || '').trim() || `note-${Date.now()}.md`);
  const clean = base.replace(/[<>:"/\\|?*\x00-\x1f]/g, '-');
  return clean.endsWith('.md') ? clean : `${clean}.md`;
}

function extractTagsAndLinks(content) {
  const text = String(content || '');
  const tags = new Set();
  for (const m of text.matchAll(/(?:^|\s)#([\w\u4e00-\u9fa5-]{1,30})/g)) {
    tags.add(m[1]);
  }
  const links = new Set();
  for (const m of text.matchAll(/\[\[([^\]]{1,80})\]\]/g)) {
    links.add(m[1].trim());
  }
  return { tags: [...tags], links: [...links] };
}

function listNotes(dataDir) {
  const dir = getNotesDir(dataDir);
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const notes = [];
  for (const ent of entries) {
    if (!ent.isFile() || !ent.name.endsWith('.md')) continue;
    const full = path.join(dir, ent.name);
    try {
      const stat = fs.statSync(full);
      const content = fs.readFileSync(full, 'utf8');
      const firstHeading = content.match(/^#\s+(.+)$/m)?.[1]?.trim() || ent.name.replace(/\.md$/i, '');
      const preview = content.replace(/^#.*$/gm, '').replace(/\s+/g, ' ').trim().slice(0, 80);
      const { tags, links } = extractTagsAndLinks(content);
      notes.push({
        filename: ent.name,
        title: firstHeading,
        preview,
        sizeBytes: stat.size,
        updatedAt: stat.mtime.toISOString(),
        tags,
        links,
      });
    } catch {
      // Skip concurrently deleted or unreadable note file
    }
  }
  notes.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return notes;
}

function noteRevision(content) {
  return createHash('sha256').update(String(content ?? ''), 'utf8').digest('hex');
}

function readNote(dataDir, filename) {
  const dir = getNotesDir(dataDir);
  const safe = sanitizeNoteName(filename);
  const full = path.join(dir, safe);
  if (!fs.existsSync(full)) {
    return null;
  }
  const stat = fs.lstatSync(full);
  if (!stat.isFile()) return null;
  const content = fs.readFileSync(full, 'utf8');
  const { tags, links } = extractTagsAndLinks(content);
  return {
    filename: safe,
    content,
    revision: noteRevision(content),
    sizeBytes: stat.size,
    updatedAt: stat.mtime.toISOString(),
    tags,
    links,
  };
}

function writeNote(dataDir, filename, content) {
  const dir = getNotesDir(dataDir);
  const safe = sanitizeNoteName(filename);
  const full = path.join(dir, safe);
  const text = String(content ?? '');
  atomicWriteFileSync(full, text, { encoding: 'utf8' });
  const stat = fs.statSync(full);
  const { tags, links } = extractTagsAndLinks(text);
  return {
    filename: safe,
    content: text,
    revision: noteRevision(text),
    sizeBytes: stat.size,
    updatedAt: stat.mtime.toISOString(),
    tags,
    links,
  };
}

function renameNote(dataDir, oldFilename, newFilename) {
  const dir = getNotesDir(dataDir);
  const safeOld = sanitizeNoteName(oldFilename);
  const safeNew = sanitizeNoteName(newFilename);
  const oldPath = path.join(dir, safeOld);
  const newPath = path.join(dir, safeNew);
  if (!fs.existsSync(oldPath)) throw new Error(`笔记不存在：${safeOld}`);
  if (safeOld !== safeNew && fs.existsSync(newPath)) throw new Error(`目标文件名已存在：${safeNew}`);
  if (safeOld !== safeNew) fs.renameSync(oldPath, newPath);
  return readNote(dataDir, safeNew);
}

function deleteNote(dataDir, filename) {
  const dir = getNotesDir(dataDir);
  const safe = sanitizeNoteName(filename);
  const full = path.join(dir, safe);
  if (fs.existsSync(full)) fs.unlinkSync(full);
  return { deleted: true, filename: safe };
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
      if (total > 50 * 1024 * 1024) {
        reject(new Error('笔记内容超过 50 MB 限制'));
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

async function handleNotesApi(request, response, dataDir) {
  try {
    if (request.method === 'GET') {
      sendJson(response, 200, { ok: true, result: { notes: listNotes(dataDir) } });
      return;
    }
    if (request.method === 'POST') {
      const body = await readJsonBody(request);
      const action = String(body.action || '');
      if (action === 'list') {
        sendJson(response, 200, { ok: true, result: { notes: listNotes(dataDir) } });
        return;
      }
      if (action === 'read') {
        const note = readNote(dataDir, body.filename);
        if (!note) {
          sendJson(response, 404, { ok: false, error: '未找到该笔记' });
          return;
        }
        sendJson(response, 200, { ok: true, result: { note } });
        return;
      }
      if (action === 'write') {
        const current = readNote(dataDir, body.filename);
        if ((typeof body.expectedUpdatedAt === 'string' && (current?.updatedAt || '') !== body.expectedUpdatedAt) ||
            (typeof body.expectedRevision === 'string' && (current?.revision || '') !== body.expectedRevision)) {
          sendJson(response, 409, { ok: false, error: '笔记已在另一设备修改，保留当前草稿后请重新加载。', result: { note: current } });
          return;
        }
        const note = writeNote(dataDir, body.filename, body.content);
        sendJson(response, 200, { ok: true, result: { note } });
        return;
      }
      if (action === 'rename') {
        const note = renameNote(dataDir, body.oldFilename, body.newFilename);
        sendJson(response, 200, { ok: true, result: { note } });
        return;
      }
      if (action === 'delete') {
        const res = deleteNote(dataDir, body.filename);
        sendJson(response, 200, { ok: true, result: res });
        return;
      }
      sendJson(response, 400, { ok: false, error: `未知笔记操作：${action}` });
      return;
    }
    sendJson(response, 405, { ok: false, error: 'Method Not Allowed' });
  } catch (err) {
    sendJson(response, 500, { ok: false, error: err instanceof Error ? err.message : '笔记库服务异常' });
  }
}

module.exports = {
  listNotes,
  noteRevision,
  readNote,
  writeNote,
  renameNote,
  deleteNote,
  handleNotesApi,
};
