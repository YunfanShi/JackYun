'use strict';

const { DatabaseSync } = require('node:sqlite');
const { createHash, randomUUID } = require('node:crypto');
const { join } = require('node:path');
const { ensurePrivateDirSync, hardenSqlite } = require('./safe-fs.cjs');

const MAX_IMAGE = 100 * 1024 * 1024;
const MAX_IMAGES = 100;
const MAX_BACKUP_IMAGES = 100_000;
const allowed = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/bmp',
  'image/tiff',
  'image/avif',
  'image/heic',
  'image/heif',
  'image/svg+xml',
]);
const idOk = (id) => typeof id === 'string' && id.length > 0 && id.length <= 200 && !/[\x00-\x1f]/.test(id);
function parseImage(dataUrl) {
  if (typeof dataUrl !== 'string' || dataUrl.length > Math.ceil(MAX_IMAGE * 4 / 3) + 64) throw new Error('图片超过 100 MB');
  const match = /^data:(image\/(?:png|jpeg|jpg|webp|gif|bmp|tiff|avif|heic|heif|svg\+xml));base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl.trim());
  if (!match) throw new Error('不支持的图片格式（支持 PNG/JPEG/WebP/GIF/BMP/TIFF/AVIF/HEIC/SVG）');
  const normalizedMime = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
  if (!allowed.has(normalizedMime)) throw new Error('不支持的图片格式');
  const cleanB64 = match[2].replace(/\s+/g, '');
  const bytes = Buffer.from(cleanB64, 'base64');
  if (!bytes.length || bytes.length > MAX_IMAGE) throw new Error('图片数据无效');
  const valid =
    normalizedMime === 'image/png' ? bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
    : normalizedMime === 'image/jpeg' ? bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))
    : normalizedMime === 'image/webp' ? (bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP')
    : normalizedMime === 'image/gif' ? (bytes.subarray(0, 6).toString() === 'GIF87a' || bytes.subarray(0, 6).toString() === 'GIF89a')
    : normalizedMime === 'image/bmp' ? bytes.subarray(0, 2).toString() === 'BM'
    : true;
  if (!valid) throw new Error('图片格式与文件内容不符');
  return { type: normalizedMime, bytes };
}
const ALLOWED_ROLES = new Set(['prompt', 'example', 'answer']);
const normalizeRole = (role) => (typeof role === 'string' && ALLOWED_ROLES.has(role) ? role : 'example');
const normalizeCaption = (caption) => (typeof caption === 'string' ? caption.trim().slice(0, 300) : '');

function openCueImages(dir) {
  if (!dir) throw new Error('Desktop data directory is missing');
  ensurePrivateDirSync(dir);
  const dbPath = join(dir, 'cue-images.sqlite');
  const db = new DatabaseSync(dbPath);
  hardenSqlite(db, dbPath);
  db.exec('CREATE TABLE IF NOT EXISTS cue_images (id TEXT PRIMARY KEY, cue_id TEXT NOT NULL, mime TEXT NOT NULL, data BLOB NOT NULL, created_at TEXT NOT NULL, role TEXT NOT NULL DEFAULT \'example\', caption TEXT NOT NULL DEFAULT \'\'); CREATE INDEX IF NOT EXISTS cue_images_cue ON cue_images(cue_id, created_at, id);');
  const cols = new Set(db.prepare('PRAGMA table_info(cue_images)').all().map((c) => c.name));
  if (!cols.has('role')) db.exec("ALTER TABLE cue_images ADD COLUMN role TEXT NOT NULL DEFAULT 'example'");
  if (!cols.has('caption')) db.exec("ALTER TABLE cue_images ADD COLUMN caption TEXT NOT NULL DEFAULT ''");

  const fromRow = (r) => {
    const buf = Buffer.from(r.data);
    return {
      id: r.id,
      cueId: r.cue_id,
      dataUrl: `data:${r.mime};base64,${buf.toString('base64')}`,
      contentHash: createHash('sha256').update(buf).digest('hex'),
      createdAt: r.created_at,
      role: normalizeRole(r.role),
      caption: normalizeCaption(r.caption),
    };
  };
  const list = (cueId) => { if (!idOk(cueId)) throw new Error('CUE 标识无效'); return db.prepare('SELECT * FROM cue_images WHERE cue_id = ? ORDER BY created_at, id').all(cueId).map(fromRow); };
  function add(cueId, dataUrl, meta = {}) {
    if (!idOk(cueId)) throw new Error('CUE 标识无效');
    const image = parseImage(dataUrl);
    const role = normalizeRole(meta && meta.role);
    const caption = normalizeCaption(meta && meta.caption);
    const requestedId = meta && typeof meta.id === 'string' && idOk(meta.id) ? meta.id : '';
    const dedupeByContent = Boolean(meta && meta.dedupeByContent);
    const incomingHash = createHash('sha256').update(image.bytes).digest('hex');
    db.exec('BEGIN IMMEDIATE');
    try {
      if (requestedId) {
        const existingById = db.prepare('SELECT * FROM cue_images WHERE id = ?').get(requestedId);
        if (existingById) {
          if (existingById.cue_id === cueId) {
            db.exec('COMMIT');
            return { ...fromRow(existingById), alreadyExisted: true };
          }
          throw new Error('图片标识已被其他 CUE 占用');
        }
      }
      if (dedupeByContent) {
        const rows = db.prepare('SELECT * FROM cue_images WHERE cue_id = ? AND mime = ?').all(cueId, image.type);
        const match = rows.find((r) => Buffer.from(r.data).equals(image.bytes));
        if (match) {
          db.exec('COMMIT');
          return { ...fromRow(match), alreadyExisted: true };
        }
      }
      if (db.prepare('SELECT COUNT(*) AS n FROM cue_images WHERE cue_id = ?').get(cueId).n >= MAX_IMAGES) throw new Error('每条 CUE 最多 100 张图片');
      const id = requestedId || randomUUID(), createdAt = new Date().toISOString();
      db.prepare('INSERT INTO cue_images (id, cue_id, mime, data, created_at, role, caption) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, cueId, image.type, image.bytes, createdAt, role, caption);
      db.exec('COMMIT'); return { id, cueId, dataUrl, contentHash: incomingHash, createdAt, role, caption, alreadyExisted: false };
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  function updateMeta(cueId, id, meta = {}) {
    if (!idOk(cueId) || !idOk(id)) throw new Error('图片标识无效');
    const row = db.prepare('SELECT * FROM cue_images WHERE cue_id = ? AND id = ?').get(cueId, id);
    if (!row) throw new Error('图片不存在');
    const nextRole = meta && meta.role !== undefined ? normalizeRole(meta.role) : normalizeRole(row.role);
    const nextCaption = meta && meta.caption !== undefined ? normalizeCaption(meta.caption) : normalizeCaption(row.caption);
    db.prepare('UPDATE cue_images SET role = ?, caption = ? WHERE cue_id = ? AND id = ?').run(nextRole, nextCaption, cueId, id);
    return { id, cueId, role: nextRole, caption: nextCaption };
  }
  function remove(cueId, id) {
    if (!idOk(cueId) || !idOk(id)) throw new Error('图片标识无效');
    return Number(db.prepare('DELETE FROM cue_images WHERE cue_id = ? AND id = ?').run(cueId, id).changes);
  }
  function backup() {
    const rows = db.prepare('SELECT * FROM cue_images ORDER BY cue_id, created_at, id').all();
    if (rows.length > MAX_BACKUP_IMAGES) throw new Error('图片过多，请联系开发者处理备份');
    return { version: 1, images: rows.map(fromRow) };
  }
  function restore(archive) {
    if (!archive || archive.version !== 1 || !Array.isArray(archive.images) || archive.images.length > MAX_BACKUP_IMAGES) throw new Error('备份格式无效');
    const seen = new Set();
    const items = archive.images.map((item) => {
      if (!item || !idOk(item.id) || !idOk(item.cueId) || typeof item.createdAt !== 'string' || !Number.isFinite(Date.parse(item.createdAt)) || seen.has(item.id)) throw new Error('备份中的图片信息无效');
      seen.add(item.id);
      return { ...item, ...parseImage(item.dataUrl), role: normalizeRole(item.role), caption: normalizeCaption(item.caption) };
    });
    let added = 0;
    db.exec('BEGIN IMMEDIATE');
    try {
      const existing = db.prepare('SELECT * FROM cue_images WHERE id = ?');
      const count = db.prepare('SELECT COUNT(*) AS n FROM cue_images WHERE cue_id = ?');
      const insert = db.prepare('INSERT INTO cue_images (id, cue_id, mime, data, created_at, role, caption) VALUES (?, ?, ?, ?, ?, ?, ?)');
      for (const item of items) {
        const row = existing.get(item.id);
        if (row) {
          if (row.cue_id !== item.cueId || row.mime !== item.type || !Buffer.from(row.data).equals(item.bytes) || row.created_at !== item.createdAt) throw new Error('备份与现有图片冲突，未导入任何图片');
          continue;
        }
        if (count.get(item.cueId).n >= MAX_IMAGES) throw new Error('某条 CUE 图片超过上限，未导入任何图片');
        insert.run(item.id, item.cueId, item.type, item.bytes, item.createdAt, item.role, item.caption); added++;
      }
      db.exec('COMMIT'); return { added, total: items.length };
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  return { list, add, updateMeta, remove, backup, restore, close: () => db.close() };
}
module.exports = { openCueImages };
