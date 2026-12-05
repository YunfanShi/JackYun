'use strict';

const { DatabaseSync } = require('node:sqlite');
const { randomUUID } = require('node:crypto');
const { mkdirSync } = require('node:fs');
const { join } = require('node:path');

const MAX_IMAGE = 4 * 1024 * 1024;
const MAX_IMAGES = 6;
const MAX_BACKUP_IMAGES = 5000;
const allowed = new Set(['image/png', 'image/jpeg', 'image/webp']);
const idOk = (id) => typeof id === 'string' && id.length > 0 && id.length <= 200 && !/[\x00-\x1f]/.test(id);
function parseImage(dataUrl) {
  if (typeof dataUrl !== 'string' || dataUrl.length > Math.ceil(MAX_IMAGE * 4 / 3) + 32) throw new Error('图片超过 4 MB');
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl);
  if (!match || !allowed.has(match[1])) throw new Error('仅支持 PNG、JPEG、WebP 图片');
  const bytes = Buffer.from(match[2], 'base64');
  if (!bytes.length || bytes.length > MAX_IMAGE || bytes.toString('base64') !== match[2]) throw new Error('图片数据无效');
  const valid = match[1] === 'image/png' ? bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
    : match[1] === 'image/jpeg' ? bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))
    : bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP';
  if (!valid) throw new Error('图片格式与文件内容不符');
  return { type: match[1], bytes };
}
function openCueImages(dir) {
  if (!dir) throw new Error('Desktop data directory is missing');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(dir, 'cue-images.sqlite'));
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; CREATE TABLE IF NOT EXISTS cue_images (id TEXT PRIMARY KEY, cue_id TEXT NOT NULL, mime TEXT NOT NULL, data BLOB NOT NULL, created_at TEXT NOT NULL); CREATE INDEX IF NOT EXISTS cue_images_cue ON cue_images(cue_id, created_at, id);');
  const fromRow = (r) => ({ id: r.id, cueId: r.cue_id, dataUrl: `data:${r.mime};base64,${Buffer.from(r.data).toString('base64')}`, createdAt: r.created_at });
  const list = (cueId) => { if (!idOk(cueId)) throw new Error('CUE 标识无效'); return db.prepare('SELECT * FROM cue_images WHERE cue_id = ? ORDER BY created_at, id').all(cueId).map(fromRow); };
  function add(cueId, dataUrl) {
    if (!idOk(cueId)) throw new Error('CUE 标识无效');
    const image = parseImage(dataUrl);
    db.exec('BEGIN IMMEDIATE');
    try {
      if (db.prepare('SELECT COUNT(*) AS n FROM cue_images WHERE cue_id = ?').get(cueId).n >= MAX_IMAGES) throw new Error('每条 CUE 最多 6 张图片');
      const id = randomUUID(), createdAt = new Date().toISOString();
      db.prepare('INSERT INTO cue_images VALUES (?, ?, ?, ?, ?)').run(id, cueId, image.type, image.bytes, createdAt);
      db.exec('COMMIT'); return { id, cueId, dataUrl, createdAt };
    } catch (error) { db.exec('ROLLBACK'); throw error; }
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
      seen.add(item.id); return { ...item, ...parseImage(item.dataUrl) };
    });
    let added = 0;
    db.exec('BEGIN IMMEDIATE');
    try {
      const existing = db.prepare('SELECT * FROM cue_images WHERE id = ?');
      const count = db.prepare('SELECT COUNT(*) AS n FROM cue_images WHERE cue_id = ?');
      const insert = db.prepare('INSERT INTO cue_images VALUES (?, ?, ?, ?, ?)');
      for (const item of items) {
        const row = existing.get(item.id);
        if (row) {
          if (row.cue_id !== item.cueId || row.mime !== item.type || !Buffer.from(row.data).equals(item.bytes) || row.created_at !== item.createdAt) throw new Error('备份与现有图片冲突，未导入任何图片');
          continue;
        }
        if (count.get(item.cueId).n >= MAX_IMAGES) throw new Error('某条 CUE 图片超过上限，未导入任何图片');
        insert.run(item.id, item.cueId, item.type, item.bytes, item.createdAt); added++;
      }
      db.exec('COMMIT'); return { added, total: items.length };
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  return { list, add, remove, backup, restore, close: () => db.close() };
}
module.exports = { openCueImages };
