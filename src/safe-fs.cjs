'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

/**
 * Ensure a directory exists with owner-only permissions (0o700) on POSIX.
 */
function ensurePrivateDirSync(dirPath) {
  if (!dirPath) return;
  fs.mkdirSync(dirPath, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(dirPath, 0o700);
  } catch {
    // Ignore on filesystems that do not support POSIX chmod
  }
}

/**
 * Crash-safe atomic file write:
 * 1. Ensures parent directory exists
 * 2. Writes to a sibling temporary file with mode 0o600 (owner read/write only)
 * 3. Calls fsyncSync so bytes reach disk before rename
 * 4. Atomically renames over target path and enforces mode
 * 5. Cleans up temp file on any error
 */
function atomicWriteFileSync(filePath, data, options = {}) {
  const mode = typeof options.mode === 'number' ? options.mode : 0o600;
  const encoding = options.encoding === undefined ? (Buffer.isBuffer(data) ? undefined : 'utf8') : options.encoding;
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });

  const nonce = crypto.randomBytes(6).toString('hex');
  const tmpPath = path.join(dir, `.${path.basename(filePath)}.tmp.${process.pid}.${nonce}`);

  let fd = null;
  try {
    fd = fs.openSync(tmpPath, 'wx', mode);
    if (Buffer.isBuffer(data)) {
      fs.writeFileSync(fd, data);
    } else {
      fs.writeFileSync(fd, String(data), encoding || 'utf8');
    }
    try {
      fs.fsyncSync(fd);
    } catch {
      // Some virtual/network filesystems reject fsync; continue safely
    }
    fs.closeSync(fd);
    fd = null;

    fs.renameSync(tmpPath, filePath);
    try {
      fs.chmodSync(filePath, mode);
    } catch {
      // Ignore on filesystems that do not support chmod
    }
  } catch (err) {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch {}
    }
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {}
    throw err;
  }
}

/**
 * Harden a SQLite database handle for desktop durability, concurrency, performance,
 * and owner-only file permissions (0o600).
 */
function hardenSqlite(db, dbPath) {
  if (!db) return;
  try {
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 5000;
      PRAGMA temp_store = MEMORY;
      PRAGMA foreign_keys = ON;
      PRAGMA cache_size = -16000;
      PRAGMA wal_autocheckpoint = 1000;
      PRAGMA mmap_size = 67108864;
    `);
  } catch {
    // Fallback if individual PRAGMA fails
    try { db.exec('PRAGMA journal_mode = WAL;'); } catch {}
    try { db.exec('PRAGMA synchronous = NORMAL;'); } catch {}
    try { db.exec('PRAGMA busy_timeout = 5000;'); } catch {}
    try { db.exec('PRAGMA cache_size = -16000;'); } catch {}
  }

  if (dbPath && typeof dbPath === 'string') {
    for (const suffix of ['', '-wal', '-shm']) {
      const target = dbPath + suffix;
      try {
        if (fs.existsSync(target)) fs.chmodSync(target, 0o600);
      } catch {}
    }
  }
}

module.exports = {
  ensurePrivateDirSync,
  atomicWriteFileSync,
  hardenSqlite,
};
