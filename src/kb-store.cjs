const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { DatabaseSync } = require('node:sqlite');
const { atomicWriteFileSync, ensurePrivateDirSync, hardenSqlite } = require('./safe-fs.cjs');
const {
  LOCAL_VECTOR_MODEL,
  embedChunksForDoc,
  embedAllChunks,
  getRagStatus,
  searchChunksHybrid,
} = require('./kb-rag-engine.cjs');
let pdfParseMod = null;
try { pdfParseMod = require('pdf-parse'); } catch {}
let mammothMod = null;
try { mammothMod = require('mammoth'); } catch {}
let xlsxMod = null;
try { xlsxMod = require('xlsx'); } catch {}

const DB_FILENAME = 'kb.sqlite';
const MAX_UPLOAD_BYTES = 100 * 1024 * 1024; // 100 MiB
const CHUNK_SIZE = 800;
const CHUNK_OVERLAP = 120;

const openDbs = new Map();

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function getDbPath(dataDir) {
  return path.join(dataDir, DB_FILENAME);
}

function openKbDb(dataDir) {
  ensurePrivateDirSync(dataDir);
  const dbPath = getDbPath(dataDir);
  if (openDbs.has(dbPath)) {
    return openDbs.get(dbPath);
  }
  const db = new DatabaseSync(dbPath);
  hardenSqlite(db, dbPath);
  db.exec(`
    CREATE TABLE IF NOT EXISTS kb_documents (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      filename TEXT NOT NULL,
      mime_type TEXT NOT NULL DEFAULT 'text/plain',
      size_bytes INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'ready',
      error_message TEXT NOT NULL DEFAULT '',
      char_count INTEGER NOT NULL DEFAULT 0,
      chunk_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS kb_chunks (
      id TEXT PRIMARY KEY,
      doc_id TEXT NOT NULL,
      chunk_index INTEGER NOT NULL,
      page_hint INTEGER NOT NULL DEFAULT 1,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (doc_id) REFERENCES kb_documents(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_kb_chunks_doc ON kb_chunks(doc_id, chunk_index);
  `);
  try {
    const cols = db.prepare('PRAGMA table_info(kb_documents)').all();
    if (!cols.some((c) => c.name === 'category')) {
      db.exec("ALTER TABLE kb_documents ADD COLUMN category TEXT NOT NULL DEFAULT '未分类'");
    }
    if (!cols.some((c) => c.name === 'raw_path')) {
      db.exec("ALTER TABLE kb_documents ADD COLUMN raw_path TEXT NOT NULL DEFAULT ''");
    }
    const chunkCols = db.prepare('PRAGMA table_info(kb_chunks)').all();
    if (!chunkCols.some((c) => c.name === 'embedding')) {
      db.exec('ALTER TABLE kb_chunks ADD COLUMN embedding BLOB');
    }
    if (!chunkCols.some((c) => c.name === 'embedding_model')) {
      db.exec("ALTER TABLE kb_chunks ADD COLUMN embedding_model TEXT NOT NULL DEFAULT ''");
    }
    if (!chunkCols.some((c) => c.name === 'embedding_dim')) {
      db.exec('ALTER TABLE kb_chunks ADD COLUMN embedding_dim INTEGER NOT NULL DEFAULT 0');
    }
  } catch {}
  openDbs.set(dbPath, db);
  return db;
}

function closeKbDb(dataDir) {
  const dbPath = getDbPath(dataDir);
  const db = openDbs.get(dbPath);
  if (db) {
    try {
      db.close();
    } catch {}
    openDbs.delete(dbPath);
  }
}

function decodePdfLiteralString(raw) {
  let out = '';
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch !== '\\') {
      out += ch;
      continue;
    }
    const next = raw[i + 1];
    if (next === undefined) break;
    i += 1;
    if (next === 'n') out += '\n';
    else if (next === 'r') out += '\r';
    else if (next === 't') out += '\t';
    else if (next === 'b') out += '\b';
    else if (next === 'f') out += '\f';
    else if (next === '(' || next === ')' || next === '\\') out += next;
    else if (next >= '0' && next <= '7') {
      let oct = next;
      if (raw[i + 1] >= '0' && raw[i + 1] <= '7') { oct += raw[++i]; }
      if (raw[i + 1] >= '0' && raw[i + 1] <= '7') { oct += raw[++i]; }
      out += String.fromCharCode(parseInt(oct, 8));
    } else if (next === '\r' || next === '\n') {
      if (next === '\r' && raw[i + 1] === '\n') i += 1;
    } else {
      out += next;
    }
  }
  return out;
}

function decodePdfHexString(hex) {
  const clean = hex.replace(/[^0-9a-fA-F]/g, '');
  if (!clean) return '';
  const padded = clean.length % 2 === 1 ? `${clean}0` : clean;
  const buf = Buffer.from(padded, 'hex');
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    let out = '';
    for (let i = 2; i + 1 < buf.length; i += 2) {
      out += String.fromCharCode((buf[i] << 8) | buf[i + 1]);
    }
    return out;
  }
  return buf.toString('utf8');
}

function extractTextOperators(streamText) {
  const pieces = [];
  const btRegex = /BT([\s\S]*?)ET/g;
  let block;
  while ((block = btRegex.exec(streamText)) !== null) {
    const body = block[1];
    const lineParts = [];
    // Match (...) Tj, <...> Tj, and [...] TJ
    const opRegex = /(\((?:\\.|[^\\()])*\)|<[0-9a-fA-F\s]+>)\s*Tj|\[([\s\S]*?)\]\s*TJ/g;
    let m;
    while ((m = opRegex.exec(body)) !== null) {
      if (m[1]) {
        const token = m[1];
        lineParts.push(
          token.startsWith('(')
            ? decodePdfLiteralString(token.slice(1, -1))
            : decodePdfHexString(token.slice(1, -1)),
        );
      } else if (m[2]) {
        const inner = m[2];
        const innerRegex = /\((?:\\.|[^\\()])*\)|<[0-9a-fA-F\s]+>/g;
        let sub;
        while ((sub = innerRegex.exec(inner)) !== null) {
          const tok = sub[0];
          lineParts.push(
            tok.startsWith('(')
              ? decodePdfLiteralString(tok.slice(1, -1))
              : decodePdfHexString(tok.slice(1, -1)),
          );
        }
      }
    }
    const joined = lineParts.join('').replace(/\s+/g, ' ').trim();
    if (joined) pieces.push(joined);
  }
  return pieces.join('\n');
}

function extractPdfText(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 8) {
    return { ok: false, code: 'corrupt', error: 'PDF 文件为空或已损坏。', text: '' };
  }
  const header = buffer.subarray(0, 1024).toString('latin1');
  if (!header.includes('%PDF-')) {
    return { ok: false, code: 'corrupt', error: '文件不是有效的 PDF（缺少 %PDF 文件头）。', text: '' };
  }
  const latin = buffer.toString('latin1');
  if (/\/Encrypt\s+\d+\s+\d+\s+R|\/Encrypt\s*<</.test(latin)) {
    return { ok: false, code: 'encrypted', error: '该 PDF 已加密受保护，无法直接提取文字。请先解除密码保护后再导入。', text: '' };
  }

  const extractedPages = [];
  let cursor = 0;
  while (cursor < buffer.length) {
    const streamIdx = buffer.indexOf('stream', cursor, 'latin1');
    if (streamIdx === -1) break;
    let dataStart = streamIdx + 6;
    if (buffer[dataStart] === 0x0d && buffer[dataStart + 1] === 0x0a) dataStart += 2;
    else if (buffer[dataStart] === 0x0a || buffer[dataStart] === 0x0d) dataStart += 1;
    const endIdx = buffer.indexOf('endstream', dataStart, 'latin1');
    if (endIdx === -1) break;
    const dictStart = Math.max(0, streamIdx - 512);
    const dictSlice = buffer.subarray(dictStart, streamIdx).toString('latin1');
    const rawStream = buffer.subarray(dataStart, endIdx);
    cursor = endIdx + 9;

    // Skip embedded image streams
    if (/\/Subtype\s*\/Image\b/.test(dictSlice)) continue;

    let decoded = rawStream;
    if (/\/Filter[\s\S]*?\/FlateDecode/.test(dictSlice)) {
      try {
        decoded = zlib.inflateSync(rawStream);
      } catch {
        try {
          decoded = zlib.inflateRawSync(rawStream);
        } catch {
          continue;
        }
      }
    }
    const streamStr = decoded.toString('latin1');
    if (streamStr.includes('BT') && (streamStr.includes('Tj') || streamStr.includes('TJ'))) {
      const txt = extractTextOperators(streamStr);
      if (txt) extractedPages.push(txt);
    }
  }

  // Fallback for uncompressed inline content outside stream blocks
  if (extractedPages.length === 0 && latin.includes('BT') && (latin.includes('Tj') || latin.includes('TJ'))) {
    const inlineTxt = extractTextOperators(latin);
    if (inlineTxt) extractedPages.push(inlineTxt);
  }

  const fullText = extractedPages
    .join('\n\f\n')
    .replace(/\u0000/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .trim();

  const readableChars = fullText.replace(/[\s\f\r\n]/g, '').length;
  if (readableChars < 10) {
    return {
      ok: false,
      code: 'scanned_or_empty',
      error: '未从该 PDF 中提取到可用文本（可能是扫描版/纯图片 PDF 或使用了特殊字体编码）。建议先 OCR 或转为 Markdown/TXT 后再导入。',
      text: '',
    };
  }
  return { ok: true, code: 'ready', error: '', text: fullText };
}

async function extractPdfTextAsync(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 8) {
    return { ok: false, code: 'corrupt', error: 'PDF 文件为空或已损坏。', text: '', pages: 0 };
  }
  const header = buffer.subarray(0, 1024).toString('latin1');
  if (!header.includes('%PDF-')) {
    return { ok: false, code: 'corrupt', error: '文件不是有效的 PDF（缺少 %PDF 文件头）。', text: '', pages: 0 };
  }
  if (pdfParseMod && typeof pdfParseMod.PDFParse === 'function') {
    let parser = null;
    try {
      parser = new pdfParseMod.PDFParse({ data: new Uint8Array(buffer) });
      const result = await parser.getText({ pageJoiner: '\n\f\n' });
      const fullText = String(result?.text || '').replace(/\u0000/g, '').replace(/[ \t]+\n/g, '\n').trim();
      const readableChars = fullText.replace(/[\s\f\r\n]/g, '').length;
      if (readableChars >= 10) {
        return { ok: true, code: 'ready', error: '', text: fullText, pages: Number(result?.total || result?.pages?.length || 1) };
      }
    } catch (err) {
      const name = String(err?.name || '');
      const msg = String(err?.message || '');
      if (name === 'PasswordException' || /password|encrypted/i.test(msg)) {
        return { ok: false, code: 'encrypted', error: '该 PDF 已加密受保护，无法直接提取文字。请先解除密码保护后再导入。', text: '', pages: 0 };
      }
      if (name === 'InvalidPDFException' || name === 'FormatError') {
        return { ok: false, code: 'corrupt', error: 'PDF 结构损坏或格式无效，无法解析。', text: '', pages: 0 };
      }
    } finally {
      if (parser && typeof parser.destroy === 'function') {
        try { await parser.destroy(); } catch {}
      }
    }
  }
  const fallback = extractPdfText(buffer);
  return { ...fallback, pages: fallback.text ? Math.max(1, fallback.text.split('\f').length) : 0 };
}

function chunkText(text, options = {}) {
  const chunkSize = Math.max(200, Math.min(2000, Number(options.chunkSize || CHUNK_SIZE)));
  const overlap = Math.max(0, Math.min(Math.floor(chunkSize / 3), Number(options.overlap || CHUNK_OVERLAP)));
  const normalized = String(text || '').replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  const pages = normalized.split('\f');
  const chunks = [];
  let chunkIndex = 0;

  pages.forEach((pageText, pageIdx) => {
    const cleanPage = pageText.trim();
    if (!cleanPage) return;
    let pos = 0;
    while (pos < cleanPage.length) {
      let end = Math.min(cleanPage.length, pos + chunkSize);
      if (end < cleanPage.length) {
        const breakAt = cleanPage.lastIndexOf('\n', end);
        if (breakAt > pos + chunkSize * 0.5) end = breakAt;
      }
      const slice = cleanPage.slice(pos, end).trim();
      if (slice) {
        chunks.push({
          chunkIndex,
          pageHint: pageIdx + 1,
          content: slice,
        });
        chunkIndex += 1;
      }
      if (end >= cleanPage.length) break;
      pos = Math.max(pos + 1, end - overlap);
    }
  });

  return chunks;
}

function importDocument(dataDir, payload = {}) {
  const db = openKbDb(dataDir);
  const now = new Date().toISOString();
  const filename = path.basename(String(payload.filename || 'untitled.txt').trim() || 'untitled.txt');
  const ext = path.extname(filename).toLowerCase();
  const title = String(payload.title || filename).trim() || filename;
  const category = String(payload.category || '未分类').trim().slice(0, 40) || '未分类';
  const mimeType = String(payload.mimeType || (ext === '.pdf' ? 'application/pdf' : ext === '.md' ? 'text/markdown' : 'text/plain'));
  const id = `kb-${crypto.randomUUID()}`;

  let extractedText = '';
  let sizeBytes = 0;
  let status = 'ready';
  let errorMessage = '';
  let rawBuffer = null;
  let rawPath = '';

  try {
    if (ext === '.pdf' || mimeType === 'application/pdf') {
      const buf = payload.base64Content
        ? Buffer.from(String(payload.base64Content), 'base64')
        : Buffer.from(String(payload.textContent || ''), 'binary');
      rawBuffer = buf;
      sizeBytes = buf.length;
      if (sizeBytes > MAX_UPLOAD_BYTES) {
        status = 'error';
        errorMessage = `文件超过 ${Math.round(MAX_UPLOAD_BYTES / 1024 / 1024)} MB 限制。`;
      } else {
        const pdf = extractPdfText(buf);
        if (!pdf.ok) {
          status = 'error';
          errorMessage = pdf.error;
        } else {
          extractedText = pdf.text;
        }
      }
    } else {
      extractedText = payload.textContent !== undefined
        ? String(payload.textContent)
        : payload.base64Content
          ? Buffer.from(String(payload.base64Content), 'base64').toString('utf8')
          : '';
      rawBuffer = Buffer.from(extractedText, 'utf8');
      sizeBytes = rawBuffer.length;
      if (sizeBytes > MAX_UPLOAD_BYTES) {
        status = 'error';
        errorMessage = `文件超过 ${Math.round(MAX_UPLOAD_BYTES / 1024 / 1024)} MB 限制。`;
      } else if (!extractedText.trim()) {
        status = 'error';
        errorMessage = '文件内容为空，无法建立索引。';
      }
    }
  } catch (err) {
    status = 'error';
    errorMessage = err instanceof Error ? err.message : '解析文件时发生未知错误。';
  }

  if (rawBuffer && rawBuffer.length > 0 && rawBuffer.length <= MAX_UPLOAD_BYTES) {
    try {
      const rawDir = path.join(dataDir, 'kb-files');
      ensurePrivateDirSync(rawDir);
      const safeName = filename.replace(/[^a-zA-Z0-9\u4e00-\u9fa5._-]/g, '_').slice(0, 80) || 'file';
      rawPath = path.join(rawDir, `${id}-${safeName}`);
      atomicWriteFileSync(rawPath, rawBuffer);
    } catch {
      rawPath = '';
    }
  }

  const chunks = status === 'ready' ? chunkText(extractedText) : [];
  if (status === 'ready' && chunks.length === 0) {
    status = 'error';
    errorMessage = '未切分出有效文本片段。';
  }

  db.prepare(`
    INSERT INTO kb_documents (id, title, filename, category, raw_path, mime_type, size_bytes, status, error_message, char_count, chunk_count, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, title, filename, category, rawPath, mimeType, sizeBytes, status, errorMessage, extractedText.length, chunks.length, now, now);

  if (chunks.length > 0) {
    const insertChunk = db.prepare(`
      INSERT INTO kb_chunks (id, doc_id, chunk_index, page_hint, content, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    for (const c of chunks) {
      insertChunk.run(`chunk-${crypto.randomUUID()}`, id, c.chunkIndex, c.pageHint, c.content, now);
    }
  }

  return {
    id,
    title,
    filename,
    category,
    mimeType,
    sizeBytes,
    status,
    errorMessage,
    charCount: extractedText.length,
    chunkCount: chunks.length,
    hasRawFile: Boolean(rawPath),
    createdAt: now,
  };
}

function listDocuments(dataDir) {
  const db = openKbDb(dataDir);
  return db
    .prepare(`
      SELECT id, title, filename, category, raw_path AS rawPath, mime_type AS mimeType, size_bytes AS sizeBytes,
             status, error_message AS errorMessage, char_count AS charCount,
             chunk_count AS chunkCount, created_at AS createdAt, updated_at AS updatedAt
      FROM kb_documents
      ORDER BY created_at DESC
    `)
    .all()
    .map((d) => ({ ...d, hasRawFile: Boolean(d.rawPath && fs.existsSync(d.rawPath)), rawPath: undefined }));
}

function renameDocument(dataDir, id, { title, category } = {}) {
  const db = openKbDb(dataDir);
  const existing = db.prepare('SELECT id, title, category FROM kb_documents WHERE id = ?').get(String(id || ''));
  if (!existing) throw new Error('未找到指定知识库文档');
  const nextTitle = typeof title === 'string' && title.trim() ? title.trim().slice(0, 120) : existing.title;
  const nextCategory = typeof category === 'string' && category.trim() ? category.trim().slice(0, 40) : existing.category;
  const now = new Date().toISOString();
  db.prepare('UPDATE kb_documents SET title = ?, category = ?, updated_at = ? WHERE id = ?').run(nextTitle, nextCategory, now, existing.id);
  return { id: existing.id, title: nextTitle, category: nextCategory, updatedAt: now };
}

function reindexDocument(dataDir, id) {
  const db = openKbDb(dataDir);
  const doc = db.prepare('SELECT * FROM kb_documents WHERE id = ?').get(String(id || ''));
  if (!doc) throw new Error('未找到指定知识库文档');
  if (!doc.raw_path || !fs.existsSync(doc.raw_path)) {
    throw new Error('原文件副本不存在，无法重建索引（请重新导入文件）。');
  }
  const rawBuf = fs.readFileSync(doc.raw_path);
  const ext = path.extname(doc.filename || '').toLowerCase();
  let extractedText = '';
  let status = 'ready';
  let errorMessage = '';
  if (ext === '.pdf' || doc.mime_type === 'application/pdf') {
    const pdf = extractPdfText(rawBuf);
    if (!pdf.ok) { status = 'error'; errorMessage = pdf.error; } else { extractedText = pdf.text; }
  } else {
    extractedText = rawBuf.toString('utf8');
    if (!extractedText.trim()) { status = 'error'; errorMessage = '文件内容为空，无法建立索引。'; }
  }
  const chunks = status === 'ready' ? chunkText(extractedText) : [];
  if (status === 'ready' && chunks.length === 0) { status = 'error'; errorMessage = '未切分出有效文本片段。'; }
  const now = new Date().toISOString();
  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM kb_chunks WHERE doc_id = ?').run(doc.id);
    const insertChunk = db.prepare('INSERT INTO kb_chunks (id, doc_id, chunk_index, page_hint, content, created_at) VALUES (?, ?, ?, ?, ?, ?)');
    for (const c of chunks) {
      insertChunk.run(`chunk-${crypto.randomUUID()}`, doc.id, c.chunkIndex, c.pageHint, c.content, now);
    }
    db.prepare('UPDATE kb_documents SET status = ?, error_message = ?, char_count = ?, chunk_count = ?, updated_at = ? WHERE id = ?').run(
      status, errorMessage, extractedText.length, chunks.length, now, doc.id,
    );
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return { id: doc.id, status, errorMessage, charCount: extractedText.length, chunkCount: chunks.length, updatedAt: now };
}

function deleteDocument(dataDir, id) {
  const db = openKbDb(dataDir);
  const existing = db.prepare('SELECT raw_path FROM kb_documents WHERE id = ?').get(String(id || ''));
  db.prepare('DELETE FROM kb_documents WHERE id = ?').run(String(id || ''));
  if (existing?.raw_path && fs.existsSync(existing.raw_path)) {
    try { fs.unlinkSync(existing.raw_path); } catch {}
  }
  return { deleted: true, id };
}

function getDocumentChunks(dataDir, docId, limit = 12) {
  const db = openKbDb(dataDir);
  const safeLimit = Math.max(1, Math.min(50, Number(limit || 12)));
  return db
    .prepare(`
      SELECT c.id, c.doc_id AS docId, d.title AS docTitle, d.filename,
             c.chunk_index AS chunkIndex, c.page_hint AS pageHint, c.content
      FROM kb_chunks c
      JOIN kb_documents d ON d.id = c.doc_id
      WHERE c.doc_id = ?
      ORDER BY c.chunk_index ASC
      LIMIT ?
    `)
    .all(String(docId || ''), safeLimit);
}

function tokenizeQuery(query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return [];
  const tokens = new Set();
  for (const part of q.split(/[\s,.;:!?()[\]{}"'`、，。；：！？]+/)) {
    if (!part) continue;
    tokens.add(part);
    // Add Chinese bigrams for better CJK substring recall
    if (/[\u4e00-\u9fa5]/.test(part) && part.length >= 2) {
      for (let i = 0; i < part.length - 1; i += 1) {
        tokens.add(part.slice(i, i + 2));
      }
    }
  }
  return [...tokens].filter((t) => t.length >= 2 || /[\u4e00-\u9fa5]/.test(t));
}

function searchChunks(dataDir, { query = '', docIds = [], limit = 6 } = {}) {
  const db = openKbDb(dataDir);
  const safeLimit = Math.max(1, Math.min(20, Number(limit || 6)));
  const qLower = String(query || '').trim().toLowerCase();
  const tokens = tokenizeQuery(qLower);

  let rows;
  if (Array.isArray(docIds) && docIds.length > 0) {
    const placeholders = docIds.map(() => '?').join(',');
    rows = db
      .prepare(`
        SELECT c.id, c.doc_id AS docId, d.title AS docTitle, d.filename,
               c.chunk_index AS chunkIndex, c.page_hint AS pageHint, c.content
        FROM kb_chunks c
        JOIN kb_documents d ON d.id = c.doc_id
        WHERE d.status = 'ready' AND c.doc_id IN (${placeholders})
      `)
      .all(...docIds);
  } else {
    rows = db
      .prepare(`
        SELECT c.id, c.doc_id AS docId, d.title AS docTitle, d.filename,
               c.chunk_index AS chunkIndex, c.page_hint AS pageHint, c.content
        FROM kb_chunks c
        JOIN kb_documents d ON d.id = c.doc_id
        WHERE d.status = 'ready'
      `)
      .all();
  }

  if (!qLower) {
    return rows.slice(0, safeLimit).map((r) => ({
      ...r,
      score: 1,
      citation: `${r.filename} · 第${r.pageHint}页 · 片段#${r.chunkIndex + 1}`,
    }));
  }

  const scored = [];
  for (const r of rows) {
    const hay = `${r.docTitle} ${r.content}`.toLowerCase();
    let score = 0;
    if (hay.includes(qLower)) score += 10;
    for (const tok of tokens) {
      if (hay.includes(tok)) {
        score += tok.length >= 3 ? 3 : 1.5;
      }
    }
    if (score > 0) {
      scored.push({
        ...r,
        score,
        citation: `${r.filename} · 第${r.pageHint}页 · 片段#${r.chunkIndex + 1}`,
      });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.chunkIndex - b.chunkIndex);
  return scored.slice(0, safeLimit);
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
      if (total > 160 * 1024 * 1024) {
        reject(new Error('请求体过大（超过 160 MB）'));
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

async function prepareImportTextPayload(payload = {}) {
  const filename = path.basename(String(payload.filename || 'untitled.txt').trim() || 'untitled.txt');
  const ext = path.extname(filename).toLowerCase();
  const mimeType = String(payload.mimeType || '');
  if ((ext === '.pdf' || mimeType === 'application/pdf') && payload.base64Content) {
    const buf = Buffer.from(String(payload.base64Content), 'base64');
    if (buf.length <= MAX_UPLOAD_BYTES) {
      const pdf = await extractPdfTextAsync(buf);
      if (pdf.ok) {
        return { ...payload, filename: `${filename}.txt`, mimeType: 'text/plain', title: payload.title || filename, textContent: pdf.text };
      }
    }
  }
  if ((ext === '.docx' || mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') && mammothMod && payload.base64Content) {
    try {
      const buf = Buffer.from(String(payload.base64Content), 'base64');
      const res = await mammothMod.extractRawText({ buffer: buf });
      if (res?.value && res.value.trim()) {
        return { ...payload, filename: `${filename}.txt`, mimeType: 'text/plain', title: payload.title || filename, textContent: res.value };
      }
    } catch {}
  }
  if ((ext === '.xlsx' || ext === '.xls') && xlsxMod && payload.base64Content) {
    try {
      const buf = Buffer.from(String(payload.base64Content), 'base64');
      const wb = xlsxMod.read(buf, { type: 'buffer', cellDates: true });
      const text = (wb.SheetNames || []).map((n) => `--- ${n} ---\n${xlsxMod.utils.sheet_to_csv(wb.Sheets[n])}`).join('\n\n');
      if (text.trim()) {
        return { ...payload, filename: `${filename}.txt`, mimeType: 'text/plain', title: payload.title || filename, textContent: text };
      }
    } catch {}
  }
  return payload;
}

async function handleKbRequest(request, response, dataDir) {
  try {
    const db = openKbDb(dataDir);
    if (request.method === 'GET') {
      const documents = listDocuments(dataDir);
      const ragStatus = await getRagStatus(db);
      sendJson(response, 200, { ok: true, result: { documents, ragStatus } });
      return;
    }
    if (request.method === 'POST') {
      const body = await readJsonBody(request);
      const action = String(body.action || '');
      if (action === 'import') {
        const prepared = await prepareImportTextPayload(body);
        const doc = importDocument(dataDir, prepared);
        let embedInfo = { embedded: 0, model: LOCAL_VECTOR_MODEL };
        if (doc.status === 'ready' && doc.chunkCount > 0) {
          try { embedInfo = await embedChunksForDoc(db, doc.id); } catch {}
        }
        sendJson(response, 200, {
          ok: true,
          result: { document: { ...doc, embeddedCount: embedInfo.embedded, embeddingModel: embedInfo.model } },
        });
        return;
      }
      if (action === 'delete') {
        const res = deleteDocument(dataDir, body.id);
        sendJson(response, 200, { ok: true, result: res });
        return;
      }
      if (action === 'rename') {
        const res = renameDocument(dataDir, body.id, { title: body.title, category: body.category });
        sendJson(response, 200, { ok: true, result: res });
        return;
      }
      if (action === 'reindex') {
        const res = reindexDocument(dataDir, body.id);
        let embedInfo = { embedded: 0, model: LOCAL_VECTOR_MODEL };
        if (res.status === 'ready' && res.chunkCount > 0) {
          try { embedInfo = await embedChunksForDoc(db, res.id); } catch {}
        }
        sendJson(response, 200, { ok: true, result: { ...res, embeddedCount: embedInfo.embedded, embeddingModel: embedInfo.model } });
        return;
      }
      if (action === 'embed-all') {
        const res = await embedAllChunks(db, { force: Boolean(body.force) });
        const ragStatus = await getRagStatus(db);
        sendJson(response, 200, { ok: true, result: { ...res, ragStatus } });
        return;
      }
      if (action === 'rag-status') {
        const ragStatus = await getRagStatus(db);
        sendJson(response, 200, { ok: true, result: { ragStatus } });
        return;
      }
      if (action === 'search') {
        const { chunks, meta } = await searchChunksHybrid(db, {
          query: body.query || '',
          docIds: Array.isArray(body.docIds) ? body.docIds : [],
          limit: body.limit || 6,
          mode: body.mode || 'hybrid',
          tokenizeQuery,
        });
        sendJson(response, 200, { ok: true, result: { chunks, meta } });
        return;
      }
      if (action === 'get-chunks') {
        const chunks = getDocumentChunks(dataDir, body.docId, body.limit || 12);
        sendJson(response, 200, { ok: true, result: { chunks } });
        return;
      }
      sendJson(response, 400, { ok: false, error: `未知知识库操作：${action}` });
      return;
    }
    sendJson(response, 405, { ok: false, error: 'Method Not Allowed' });
  } catch (err) {
    sendJson(response, 500, { ok: false, error: err instanceof Error ? err.message : '知识库服务错误' });
  }
}

module.exports = {
  openKbDb,
  closeKbDb,
  extractPdfText,
  extractPdfTextAsync,
  chunkText,
  importDocument,
  listDocuments,
  renameDocument,
  reindexDocument,
  deleteDocument,
  getDocumentChunks,
  searchChunks,
  handleKbRequest,
};
