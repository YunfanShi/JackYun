'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { listNotes, readNote, writeNote } = require('./notes-api.cjs');
const { atomicWriteFileSync } = require('./safe-fs.cjs');

const MAX_NOTE_BYTES = 96 * 1024;
const MAX_PACK_BYTES = 4 * 1024 * 1024;
const MAX_PACK_NOTES = 250;
function validFilename(name) {
  return typeof name === 'string' && Buffer.byteLength(name, 'utf8') <= 180 && name.endsWith('.md') &&
    !/[<>:"/\\|?*\x00-\x1f]/.test(name) && name !== '.md';
}
function collectOfflineNotes(dataDir) {
  const summaries = listNotes(dataDir);
  const notes = [];
  let bytes = 0;
  for (const summary of summaries) {
    if (notes.length >= MAX_PACK_NOTES || summary.sizeBytes > MAX_NOTE_BYTES ||
        bytes + summary.sizeBytes > MAX_PACK_BYTES) continue;
    let note;
    try { note = readNote(dataDir, summary.filename); } catch { continue; }
    if (!note || !validFilename(note.filename) || note.sizeBytes > MAX_NOTE_BYTES ||
        bytes + note.sizeBytes > MAX_PACK_BYTES) continue;
    notes.push({ ...note, title: summary.title });
    bytes += note.sizeBytes;
  }
  return { notes, notesOmitted: summaries.length - notes.length };
}
function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (err) { if (err.code === 'ENOENT') return fallback; throw err; }
}
function readStudyHandoff(dataDir) {
  return readJson(path.join(dataDir, 'study-handoff.json'), null);
}
function applyStudyHandoff(dataDir, op) {
  if (typeof op?.opId !== 'string' || !op.opId || op.opId.length > 120 ||
      !['note', 'cue'].includes(op.kind) || typeof op.targetId !== 'string' ||
      !op.targetId || op.targetId.length > 180 ||
      (op.kind === 'note' && !validFilename(op.targetId))) throw new Error('无效学习接力');
  const now = Date.now(), requestedAt = Date.parse(op.updatedAt);
  if (!Number.isFinite(requestedAt) || requestedAt > now + 5 * 60 * 1000) throw new Error('无效接力时间');
  const current = readStudyHandoff(dataDir);
  if (current?.opId === op.opId || Date.parse(current?.updatedAt) >= requestedAt) return false;
  const value = { opId: op.opId, kind: op.kind, targetId: op.targetId,
    label: String(op.label || op.targetId).slice(0, 200), updatedAt: new Date(requestedAt).toISOString(),
    source: op.source === 'desktop' ? 'desktop' : 'mobile' };
  atomicWriteFileSync(path.join(dataDir, 'study-handoff.json'), JSON.stringify(value), { encoding: 'utf8' });
  return true;
}
// Revision comparison, not timestamps: simultaneous edits must not silently overwrite either version.
// A deterministic conflict filename also makes retry after a lost HTTP response safe.
function applyOfflineNote(dataDir, op) {
  if (typeof op?.opId !== 'string' || !op.opId || op.opId.length > 120 ||
      !validFilename(op.filename) || typeof op.content !== 'string' ||
      Buffer.byteLength(op.content, 'utf8') > MAX_NOTE_BYTES ||
      typeof op.baseRevision !== 'string' || !/^(?:[a-f0-9]{64})?$/.test(op.baseRevision)) {
    throw new Error('无效离线笔记');
  }
  const file = path.join(dataDir, 'offline-note-receipts.json');
  const receipts = readJson(file, {});
  const key = createHash('sha256').update(op.opId).digest('hex');
  const fingerprint = createHash('sha256').update(JSON.stringify([op.filename, op.baseRevision, op.content])).digest('hex');
  const receipt = receipts[key];
  if (receipt) {
    if (receipt.fingerprint !== fingerprint) throw new Error('笔记同步 ID 重复');
    return { applied: false, conflict: receipt.conflict || null };
  }
  const current = readNote(dataDir, op.filename);
  let conflict = null, applied = false;
  if (current?.content === op.content) {
    // Already applied.
  } else if ((current?.revision || '') === op.baseRevision && (current !== null || !op.baseRevision)) {
    writeNote(dataDir, op.filename, op.content);
    applied = true;
  } else {
    const prefix = [...op.filename.slice(0, -3)].reduce((acc, ch) => Buffer.byteLength(acc + ch, 'utf8') <= 100 ? acc + ch : acc, '');
    const copy = prefix + ' - 手机冲突副本 ' + key.slice(0, 16) + '.md';
    const existingCopy = readNote(dataDir, copy);
    if (existingCopy && existingCopy.content !== op.content) throw new Error('冲突副本已被修改，原记录保留待同步');
    if (!existingCopy) writeNote(dataDir, copy, op.content);
    conflict = { kind: 'note', filename: op.filename, copy, reason: current ? 'Mac 笔记已修改' : 'Mac 笔记已删除' };
    applied = !existingCopy;
  }
  receipts[key] = { fingerprint, conflict };
  atomicWriteFileSync(file, JSON.stringify(receipts), { encoding: 'utf8' });
  return { applied, conflict };
}
module.exports = { collectOfflineNotes, applyOfflineNote, readStudyHandoff, applyStudyHandoff, MAX_NOTE_BYTES };
