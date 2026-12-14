'use strict';

const { DatabaseSync } = require('node:sqlite');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { randomBytes, timingSafeEqual } = require('node:crypto');
const { atomicWriteFileSync, ensurePrivateDirSync, hardenSqlite } = require('./safe-fs.cjs');

const protocol = 1;
const maxBody = 3 * 1024 * 1024;
const maxImage = 2 * 1024 * 1024;

function withDb(dir, work) {
  ensurePrivateDirSync(dir);
  const dbPath = join(dir, 'companion-inbox.sqlite');
  const db = new DatabaseSync(dbPath);
  try {
    hardenSqlite(db, dbPath);
    db.exec('CREATE TABLE IF NOT EXISTS clips (id TEXT PRIMARY KEY, received_at TEXT NOT NULL, payload TEXT NOT NULL); CREATE INDEX IF NOT EXISTS idx_clips_received ON clips(received_at DESC, id);');
    return work(db);
  } finally {
    db.close();
  }
}

function normalize(input) {
  if (!input || typeof input.id !== 'string' || !/^[a-f0-9-]{36}$/i.test(input.id)) throw Error('无效的资料编号');
  const url = new URL(input.url);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.href.length > 4096) throw Error('无效的资料来源');
  let image = null;
  if (input.image) {
    const type = String(input.image.type);
    const data = String(input.image.data);
    if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(type) || data.length > Math.ceil(maxImage / 3) * 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw Error('图片格式不支持或图片超过 2 MiB');
    if (Buffer.from(data, 'base64').length > maxImage) throw Error('图片超过 2 MiB');
    image = { type, data };
  }
  const receivedAt = input.receivedAt && Number.isFinite(Date.parse(input.receivedAt)) ? new Date(input.receivedAt).toISOString() : new Date().toISOString();
  return { id: input.id.toLowerCase(), url: url.href, title: String(input.title || url.hostname).trim().slice(0, 240), selection: String(input.selection || '').trim().slice(0, 16000), image, receivedAt };
}

function validateInbox(records) {
  if (!Array.isArray(records)) throw Error('无效的 Companion 收件箱备份');
  const normalized = records.map(normalize);
  if (new Set(normalized.map(item => item.id)).size !== normalized.length) throw Error('收件箱包含重复编号');
  return normalized;
}

function exportInbox(dir) {
  return withDb(dir, db => db.prepare('SELECT payload FROM clips ORDER BY received_at DESC, id').all().map(row => JSON.parse(row.payload)));
}

function replaceInbox(dir, records) {
  const normalized = validateInbox(records);
  withDb(dir, db => {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec('DELETE FROM clips');
      const insert = db.prepare('INSERT INTO clips VALUES (?, ?, ?)');
      for (const item of normalized) insert.run(item.id, item.receivedAt, JSON.stringify(item));
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  });
}

function getPairingKey(dir, rotate = false) {
  ensurePrivateDirSync(dir);
  const path = join(dir, 'companion-inbox-pairing');
  if (!rotate) {
    try { return readFileSync(path, 'utf8').trim(); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  const key = randomBytes(24).toString('hex');
  atomicWriteFileSync(path, key, { mode: 0o600 });
  return key;
}

function hasPairingKey(dir, incoming) {
  if (!/^[a-f0-9]{48}$/.test(incoming)) return false;
  const expected = getPairingKey(dir);
  return expected.length === incoming.length && timingSafeEqual(Buffer.from(expected), Buffer.from(incoming));
}

async function readBody(request) {
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size <= maxBody) chunks.push(chunk);
  }
  if (size > maxBody) throw Error('资料超过传输大小上限');
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

async function handleInbox(request, response, { dir, origin, desktop, path }) {
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
  const extensionOrigin = /^chrome-extension:\/\/[a-p]{32}$/.test(origin);
  if (extensionOrigin && !desktop) Object.assign(headers, { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, X-JackYun-Pairing', 'Access-Control-Allow-Private-Network': 'true', Vary: 'Origin' });
  const send = (status, detail) => {
    response.writeHead(status, headers);
    response.end(detail === undefined ? undefined : JSON.stringify(detail));
  };
  try {
    const method = request.method;
    if (!desktop && ((origin && !extensionOrigin) || request.headers['sec-fetch-site'] === 'cross-site' && !extensionOrigin)) return send(403, { error: '不支持的连接来源' });
    if (!desktop && method === 'OPTIONS' && extensionOrigin) return send(204);
    if (desktop && method === 'GET' && path === 'items') {
      return send(200, { items: withDb(dir, db => db.prepare('SELECT payload FROM clips ORDER BY received_at DESC, id LIMIT 100').all().map(row => {
        const { image, ...item } = JSON.parse(row.payload);
        return { ...item, hasImage: Boolean(image) };
      })) });
    }
    if (desktop && method === 'GET' && path.startsWith('items/')) {
      const row = withDb(dir, db => db.prepare('SELECT payload FROM clips WHERE id = ?').get(path.slice(6)));
      return row ? send(200, { item: JSON.parse(row.payload) }) : send(404, { error: '资料不存在' });
    }
    if (desktop && path === 'pairing' && ['GET', 'POST'].includes(method)) return send(200, { key: getPairingKey(dir, method === 'POST'), protocol });
    if (!desktop && path === 'hello' && method === 'GET') return send(200, { protocol, capabilities: ['clips', 'images'] });
    if (!desktop && path === 'clips' && method === 'POST') {
      if (!hasPairingKey(dir, String(request.headers['x-jackyun-pairing'] || ''))) return send(401, { code: 'pairing-required', error: '请在桌面收件箱重新配对' });
      const item = normalize({ ...await readBody(request), receivedAt: undefined });
      const stored = withDb(dir, db => {
        db.prepare('INSERT INTO clips VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING').run(item.id, item.receivedAt, JSON.stringify(item));
        return JSON.parse(db.prepare('SELECT payload FROM clips WHERE id = ?').get(item.id).payload);
      });
      return send(200, { protocol, id: stored.id, receivedAt: stored.receivedAt });
    }
    return send(405, { error: '不支持的收件箱操作' });
  } catch (error) {
    return send(400, { error: error.message });
  }
}

module.exports = { handleInbox, exportInbox, validateInbox, replaceInbox };
