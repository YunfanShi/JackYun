'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { atomicWriteFileSync, ensurePrivateDirSync } = require('./safe-fs.cjs');

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  response.end(JSON.stringify(payload));
}

function readJsonBody(request, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    request.on('data', (c) => {
      total += c.length;
      if (total > maxBytes) {
        reject(new Error('Payload too large'));
        request.destroy();
        return;
      }
      chunks.push(c);
    });
    request.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch (e) {
        reject(e);
      }
    });
    request.on('error', reject);
  });
}

function getStoreDir(dataDir) {
  const dir = path.join(dataDir, 'offline-study');
  ensurePrivateDirSync(dir);
  return dir;
}

function readStoreFile(dataDir, name, fallback) {
  const file = path.join(getStoreDir(dataDir), name);
  try {
    if (!fs.existsSync(file)) return fallback;
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeStoreFile(dataDir, name, value) {
  const file = path.join(getStoreDir(dataDir), name);
  atomicWriteFileSync(file, JSON.stringify(value, null, 2), { encoding: 'utf8', mode: 0o600 });
}

function buildReviewSnapshot(items) {
  const now = new Date().toISOString();
  const dueItems = items.filter((it) => it.status === 'active' && (!it.next_review_at || it.next_review_at <= now));
  const activeCount = items.filter((it) => it.status === 'active').length;
  const masteredCount = items.filter((it) => it.status === 'mastered').length;
  return {
    dueItems: dueItems.slice(0, 50),
    dueCount: dueItems.length,
    activeCount,
    masteredCount,
    pendingLocal: false,
    verifiedAt: now,
  };
}

function handleOfflineStudyApi(request, response, url, dataDir) {
  const pathname = url.pathname;

  // 1. /api/review/queue (Quiz wrong-question review queue)
  if (pathname === '/api/review/queue') {
    if (request.method === 'GET') {
      const items = readStoreFile(dataDir, 'review-queue.json', []);
      sendJson(response, 200, buildReviewSnapshot(Array.isArray(items) ? items : []));
      return true;
    }
    if (request.method === 'POST') {
      void (async () => {
        try {
          const body = await readJsonBody(request);
          const items = readStoreFile(dataDir, 'review-queue.json', []);
          const list = Array.isArray(items) ? items : [];
          const now = new Date().toISOString();
          const incoming = Array.isArray(body.items) ? body.items : body.item ? [body.item] : [body];
          for (const raw of incoming) {
            if (!raw || typeof raw !== 'object') continue;
            const id = String(raw.id || crypto.randomUUID());
            const idx = list.findIndex((x) => x.id === id);
            const record = {
              id,
              user_id: 'desktop-local',
              subject: String(raw.subject || 'General'),
              prompt: String(raw.prompt || raw.question || ''),
              answer: String(raw.answer || ''),
              explanation: String(raw.explanation || ''),
              status: raw.status === 'mastered' ? 'mastered' : 'active',
              next_review_at: String(raw.next_review_at || now),
              interval_days: Number(raw.interval_days || 1),
              updated_at: now,
              created_at: idx >= 0 ? list[idx].created_at : now,
            };
            if (idx >= 0) list[idx] = { ...list[idx], ...record };
            else list.unshift(record);
          }
          writeStoreFile(dataDir, 'review-queue.json', list);
          sendJson(response, 200, buildReviewSnapshot(list));
        } catch (err) {
          sendJson(response, 400, { error: err instanceof Error ? err.message : 'Invalid review item' });
        }
      })();
      return true;
    }
    if (request.method === 'DELETE') {
      void (async () => {
        try {
          const body = await readJsonBody(request).catch(() => ({}));
          const id = url.searchParams.get('id') || body.id;
          const items = readStoreFile(dataDir, 'review-queue.json', []);
          const next = Array.isArray(items) ? items.filter((x) => x.id !== id) : [];
          writeStoreFile(dataDir, 'review-queue.json', next);
          sendJson(response, 200, buildReviewSnapshot(next));
        } catch {
          sendJson(response, 400, { error: 'Delete failed' });
        }
      })();
      return true;
    }
  }

  // 2. /api/focus-sessions
  if (pathname === '/api/focus-sessions') {
    if (request.method === 'GET') {
      const sessions = readStoreFile(dataDir, 'focus-sessions.json', []);
      sendJson(response, 200, { ok: true, sessions: Array.isArray(sessions) ? sessions : [] });
      return true;
    }
    if (request.method === 'POST') {
      void (async () => {
        try {
          const body = await readJsonBody(request);
          const sessions = readStoreFile(dataDir, 'focus-sessions.json', []);
          const list = Array.isArray(sessions) ? sessions : [];
          const record = {
            id: String(body.id || crypto.randomUUID()),
            ...body,
            savedAt: new Date().toISOString(),
          };
          list.unshift(record);
          writeStoreFile(dataDir, 'focus-sessions.json', list.slice(0, 500));
          sendJson(response, 200, { ok: true, session: record });
        } catch {
          sendJson(response, 400, { ok: false, error: 'Invalid focus session' });
        }
      })();
      return true;
    }
  }

  // 3. /api/navigation-usage
  if (pathname === '/api/navigation-usage') {
    if (request.method === 'POST') {
      void (async () => {
        try {
          const body = await readJsonBody(request);
          const itemId = String(body.itemId || '').trim();
          const usage = readStoreFile(dataDir, 'navigation-usage.json', {});
          const map = usage && typeof usage === 'object' ? usage : {};
          if (itemId) {
            map[itemId] = (Number(map[itemId]) || 0) + 1;
            writeStoreFile(dataDir, 'navigation-usage.json', map);
          }
          sendJson(response, 200, { ok: true });
        } catch {
          sendJson(response, 200, { ok: true });
        }
      })();
      return true;
    }
  }

  // 4. /api/notifications/snapshot
  if (pathname === '/api/notifications/snapshot') {
    sendJson(response, 200, {
      unreadCount: 0,
      notifications: [],
      history: [],
      hasMore: false,
      userId: 'desktop-local',
    });
    return true;
  }

  return false;
}

module.exports = {
  handleOfflineStudyApi,
};
