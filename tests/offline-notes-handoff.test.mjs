import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { writeNote, readNote, listNotes, handleNotesApi } = require('../src/notes-api.cjs');
const { buildOfflinePack, applyOfflinePackPush, readStudyHandoff } = require('../src/offline-pack.cjs');
const { openLearningDb } = require('../src/learning-db.cjs');
const M = require('../android/app/src/main/assets/www/offline-model.js');

test('offline notes sync edits and new notes, safely preserves simultaneous edits, remaps handoff, and retries idempotently', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jy-offline-notes-'));
  try {
    const original = writeNote(dir, 'Waves.md', '# Waves\nOriginal');
    const pack = buildOfflinePack(dir);
    assert.equal(pack.notes[0].revision, original.revision);
    const edit = { opId:'edit-1', filename:'Waves.md', baseRevision:original.revision, content:'# Waves\nMobile edit', updatedAt:new Date().toISOString() };
    const newNote = { opId:'new-1', filename:'Math.md', baseRevision:'', content:'# Math\nNew note' };
    const res = applyOfflinePackPush(dir,{hostId:pack.hostId,noteUpdates:[edit,newNote]});
    assert.equal(res.appliedNotes,2);
    assert.deepEqual(res.acknowledged.noteUpdates,['edit-1','new-1']);
    assert.equal(readNote(dir,'Waves.md').content,edit.content);
    assert.equal(readNote(dir,'Math.md').content,newNote.content);
    const current = readNote(dir,'Waves.md');
    writeNote(dir,'Waves.md','# Waves\nMac edit');
    const concurrent = {...edit,opId:'conflict-1',baseRevision:current.revision,content:'# Waves\nConcurrent phone edit'};
    const handoff = {opId:'handoff-1',kind:'note',targetId:'Waves.md',label:'Waves',source:'mobile',updatedAt:new Date().toISOString()};
    const body = {hostId:pack.hostId,noteUpdates:[concurrent],handoffs:[handoff]};
    const conflict = applyOfflinePackPush(dir,body);
    assert.equal(conflict.conflicts.length,1);
    const copy = conflict.conflicts[0].copy;
    assert.equal(readNote(dir,'Waves.md').content,'# Waves\nMac edit');
    assert.equal(readNote(dir,copy).content,concurrent.content);
    assert.equal(readStudyHandoff(dir).targetId,copy);
    const retry = applyOfflinePackPush(dir,body);
    assert.equal(retry.appliedNotes,0);
    assert.equal(retry.appliedHandoffs,0);
    assert.equal(listNotes(dir).length,3);
    assert.deepEqual(retry.acknowledged.noteUpdates,['conflict-1']);
    assert.deepEqual(retry.acknowledged.handoffs,['handoff-1']);
    const invalid = applyOfflinePackPush(dir,{noteUpdates:[{...edit,opId:'invalid',filename:'../escape.md'}]});
    assert.deepEqual(invalid.acknowledged.noteUpdates,[]);
    assert.equal(readNote(dir,'escape.md'),null);
    const stale = applyOfflinePackPush(dir,{handoffs:[{...handoff,opId:'stale',targetId:'Math.md',updatedAt:'2020-01-01T00:00:00Z'}]});
    assert.equal(stale.appliedHandoffs,0);
    assert.equal(readStudyHandoff(dir).targetId,copy);
    const normalized = M.normalizePack(pack);
    const overlay = M.mergedNotes(normalized,M.normalizeOutbox({noteUpdates:[edit,newNote]}));
    assert.equal(overlay.find(n=>n.filename==='Waves.md').content,edit.content);
    assert.equal(overlay.find(n=>n.filename==='Math.md').pending,true);
    const db = openLearningDb(dir);
    const cue = db.createCue({subjectName:'Math',prompt:'What is a derivative?',answer:'Rate of change'});
    assert.equal(db.getCue(cue.id).id,cue.id);
    assert.equal(db.getCue('missing'),null);
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});

test('online note revision guard rejects stale writes and exposes current revision', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jy-note-api-'));
  try {
    const original = writeNote(dir,'A.md','one');
    async function request(body) {
      const req = Readable.from([Buffer.from(JSON.stringify(body))]); req.method = 'POST';
      let status, payload;
      await handleNotesApi(req,{writeHead(code){status=code},end(raw){payload=JSON.parse(raw)}},dir);
      return { status, payload };
    }
    const ok = await request({action:'write',filename:'A.md',content:'two',expectedRevision:original.revision});
    assert.equal(ok.status,200);
    const stale = await request({action:'write',filename:'A.md',content:'three',expectedRevision:original.revision});
    assert.equal(stale.status,409);
    assert.equal(stale.payload.result.note.content,'two');
    assert.equal(readNote(dir,'A.md').content,'two');
    const newCollision = await request({action:'write',filename:'A.md',content:'overwrite',expectedUpdatedAt:''});
    assert.equal(newCollision.status,409);
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});
