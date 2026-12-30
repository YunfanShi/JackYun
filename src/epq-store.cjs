'use strict';

/**
 * JackYun Desktop — EPQ Model Screening SQLite Store & HTTP Handler
 * - Dedicated local SQLite file (`epq-research.sqlite`) isolated per release channel (Stable/Beta/Dev)
 * - Optimistic concurrency control via `revision` (returns 409 on multi-window write conflict)
 * - Strict schema validation (20 runs, 5 models, <= 1 MiB snapshot, 422 on invalid fields)
 * - Desktop-local only (never exposed to LAN, cloud sync, AI memory, or FTS)
 */
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const DB_FILENAME = 'epq-research.sqlite';
const DEFAULT_STUDY_ID = 'desktop-local/epq-screening-20-v1';
const MAX_SNAPSHOT_BYTES = 1024 * 1024; // 1 MiB serialized JSON limit
const MAX_REQUEST_BYTES = 2 * 1024 * 1024; // 2 MiB HTTP body limit

const MIGRATION_SQL = `
CREATE TABLE IF NOT EXISTS epq_screening_v1 (
  study_id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK(revision>=1),
  saved_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  payload TEXT NOT NULL CHECK(json_valid(payload) AND
    json_array_length(payload,'$.runs') IS 20 AND json_array_length(payload,'$.models') IS 5),
  PRIMARY KEY(study_id,revision)
);
CREATE VIEW IF NOT EXISTS epq_screening_current_v1 AS
SELECT s.* FROM epq_screening_v1 s WHERE revision=(
 SELECT max(revision) FROM epq_screening_v1 WHERE study_id=s.study_id
);
CREATE VIEW IF NOT EXISTS epq_runs_v1 AS
SELECT s.study_id,s.revision,r.key+1 AS seq, r.key%5 AS model_index,
 (r.key/5)%2+1 AS question_no, r.key/10+1 AS trial,
 json_extract(r.value,'$.version') AS actual_model,
 json_extract(r.value,'$.effort') AS thinking_effort,
 json_extract(r.value,'$.reply') AS raw_reply,
 json_extract(r.value,'$.a') AS accuracy,
 json_extract(r.value,'$.f') AS adherence,
 json_extract(r.value,'$.r') AS relevance,
 json_extract(r.value,'$.note') AS notes
FROM epq_screening_current_v1 s,json_each(s.payload,'$.runs') r;
`;

function check(ok) {
  if (!ok) throw Object.assign(new Error('Invalid EPQ snapshot'), { status: 422 });
}

const isPlainObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

function validate(x) {
  check(isPlainObject(x) && Object.keys(x).every((k) => ['budget', 'runs', 'models'].includes(k)));
  check(typeof x.budget === 'string' && Array.isArray(x.runs) && x.runs.length === 20 && Array.isArray(x.models) && x.models.length === 5);
  check(Buffer.byteLength(JSON.stringify(x), 'utf8') <= MAX_SNAPSHOT_BYTES);

  function validateFields(v, keys) {
    check(isPlainObject(v));
    for (const [k, s] of Object.entries(v)) {
      check(keys.includes(k) && typeof s === 'string');
      if (['a', 'f', 'r', 'c0', 'c1', 'api', 'cost'].includes(k)) {
        check(['', '0', '1'].includes(s) || (s === 'N/A' && k === 'a') || (s === '2' && ['api', 'cost'].includes(k)));
      }
    }
  }

  x.runs.forEach((r) => validateFields(r, ['version', 'reply', 'effort', 'note', 'a', 'f', 'r']));
  x.models.forEach((m) => validateFields(m, ['api', 'cost', 'c0', 'c1']));
  return x;
}

function createStore(db, studyId = DEFAULT_STUDY_ID) {
  check(typeof studyId === 'string' && studyId.length > 0);
  const current = db.prepare('SELECT revision, payload FROM epq_screening_current_v1 WHERE study_id = ?');
  const insert = db.prepare(
    'INSERT INTO epq_screening_v1(study_id, revision, payload) SELECT ?, ?, ? WHERE (SELECT coalesce(max(revision), 0) FROM epq_screening_v1 WHERE study_id = ?) = ?',
  );
  return {
    read() {
      const row = current.get(studyId);
      return row
        ? { revision: Number(row.revision), data: validate(JSON.parse(row.payload)) }
        : { revision: 0, data: null };
    },
    write({ revision, data } = {}) {
      check(Number.isSafeInteger(revision) && revision >= 0);
      const serialized = JSON.stringify(validate(data));
      const result = insert.run(studyId, revision + 1, serialized, studyId, revision);
      if (Number(result.changes) !== 1) {
        throw Object.assign(new Error('EPQ revision conflict'), { status: 409 });
      }
      return { revision: revision + 1 };
    },
  };
}

/** @type {Map<string, DatabaseSync>} */
const dbCache = new Map();

function openEpqDb(dataDir) {
  const resolved = path.resolve(String(dataDir || ''));
  if (dbCache.has(resolved)) return dbCache.get(resolved);
  fs.mkdirSync(resolved, { recursive: true });
  const dbPath = path.join(resolved, DB_FILENAME);
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  db.exec(MIGRATION_SQL);
  dbCache.set(resolved, db);
  return db;
}

function sendJson(response, status, payload) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(JSON.stringify(payload));
}

function handleEpqScreeningApi(request, response, dataDir) {
  if (!dataDir) {
    return sendJson(response, 500, { error: 'Desktop data directory unavailable' });
  }
  const db = openEpqDb(dataDir);
  const store = createStore(db, DEFAULT_STUDY_ID);

  if (request.method === 'GET') {
    try {
      return sendJson(response, 200, store.read());
    } catch (err) {
      return sendJson(response, err?.status || 500, { error: 'Failed to read EPQ screening data' });
    }
  }

  if (request.method === 'PUT') {
    const chunks = [];
    let bytes = 0;
    let tooLarge = false;
    request.on('data', (chunk) => {
      bytes += chunk.length;
      if (bytes > MAX_REQUEST_BYTES) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      if (!tooLarge) chunks.push(chunk);
    });
    request.on('end', () => {
      if (tooLarge) return sendJson(response, 413, { error: 'EPQ snapshot exceeds 2 MiB limit' });
      let body;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      } catch {
        return sendJson(response, 400, { error: 'Invalid JSON payload' });
      }
      try {
        const result = store.write(body);
        return sendJson(response, 200, result);
      } catch (err) {
        const code = Number(err?.status) || 500;
        const msg =
          code === 409 ? 'Revision conflict' :
          code === 422 ? 'Invalid EPQ snapshot fields' :
          'Failed to write EPQ screening data';
        return sendJson(response, code, { error: msg });
      }
    });
    return;
  }

  return sendJson(response, 405, { error: 'Method not allowed' });
}

module.exports = {
  DB_FILENAME,
  DEFAULT_STUDY_ID,
  migration: MIGRATION_SQL,
  validate,
  createStore,
  openEpqDb,
  handleEpqScreeningApi,
};
