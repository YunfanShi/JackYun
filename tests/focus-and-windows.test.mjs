import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { openFocusDb } = require('../src/focus-db.cjs');
const { createFocusEngine, evaluateAppBlock, evaluateUrlBlock } = require('../src/focus-engine.cjs');
const { parseClassIslandProfile } = require('../src/focus-api.cjs');
const { openFloatingWindow, closeFloatingWindow, listFloatingWindows } = require('../src/window-api.cjs');
const { exportUnifiedBackup, previewUnifiedImport, applyUnifiedImport } = require('../src/unified-backup.cjs');
const { readAiProfiles, writeAiProfiles, buildStudyContextSummary } = require('../src/desktop-ai-local.cjs');
const { CordisKernel } = require('../src/cordis-kernel.cjs');
const { createDesktopHarness } = require('../src/agent-harness.cjs');
const { classifyModelKind, normalizeModelRecords } = require('../src/local-ai-bridge.cjs');
const { openAiChatDb } = require('../src/ai-chat-db.cjs');
const { openLearningDb } = require('../src/learning-db.cjs');
const { importDocument, listDocuments, searchChunks, deleteDocument, closeKbDb } = require('../src/kb-store.cjs');
const { writeNote, listNotes, readNote, renameNote, deleteNote } = require('../src/notes-api.cjs');

test('focus-db stays empty until user seeds or imports, then computes live status and exports ICS', () => {
  const dir = mkdtempSync(join(tmpdir(), 'jy-focus-db-'));
  try {
    const db = openFocusDb(dir);
    assert.equal(db.listTimetable().length, 0, 'fresh timetable should stay empty and not auto-refill');

    // Explicit user preset seed
    const seeded = db.seedPresetTimetable();
    assert.ok(seeded.length >= 40, 'explicit seedPresetTimetable should load weekly preset');

    // Monday 09:15 should be 语文 (09:00-09:40)
    const monMorning = new Date(2026, 11, 7, 9, 15, 0);
    const live = db.getLiveTimetableStatus(monMorning);
    assert.equal(live.dayOfWeek, 1);
    assert.equal(live.current?.subject, '语文');
    assert.equal(live.next?.subject, '数学');

    const ics = db.exportTimetableIcs();
    assert.ok(ics.includes('BEGIN:VCALENDAR'));
    assert.ok(ics.includes('SUMMARY:物理'));
    assert.ok(ics.includes('END:VCALENDAR'));

    // Clearing timetable stays empty across reopen
    db.replaceTimetable([]);
    db.close();
    const reopened = openFocusDb(dir);
    assert.equal(reopened.listTimetable().length, 0, 'cleared timetable must stay empty on reopen');
    reopened.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('unified backup includes and restores focus.sqlite timetable and rules', () => {
  const srcDir = mkdtempSync(join(tmpdir(), 'jy-backup-src-'));
  const dstDir = mkdtempSync(join(tmpdir(), 'jy-backup-dst-'));
  try {
    const srcDb = openFocusDb(srcDir);
    srcDb.upsertTimetableEntry({
      dayOfWeek: 1,
      startTime: '08:10',
      endTime: '08:50',
      subject: 'Further Maths',
      focusPolicy: 'auto',
    });
    const archive = exportUnifiedBackup(srcDir);
    assert.equal(archive.focusData.timetable.length, 1);

    const preview = previewUnifiedImport(dstDir, archive);
    assert.equal(preview.hasFocusData, true);
    assert.equal(preview.focusTimetableCount, 1);

    const applied = applyUnifiedImport(dstDir, archive);
    assert.equal(applied.restoredFocus.timetableCount, 1);

    const dstDb = openFocusDb(dstDir);
    const restored = dstDb.listTimetable();
    assert.equal(restored.length, 1);
    assert.equal(restored[0].subject, 'Further Maths');

    srcDb.close();
    dstDb.close();
  } finally {
    rmSync(srcDir, { recursive: true, force: true });
    rmSync(dstDir, { recursive: true, force: true });
  }
});

test('ClassIsland JSON profile parser converts subjects and layouts cleanly', () => {
  const sample = {
    Subjects: {
      s1: { Name: 'Further Maths', Initial: 'FM' },
      s2: { Name: 'Physics', Initial: 'Phy' },
    },
    TimeLayouts: {
      l1: {
        Layouts: [
          { TimeType: 0, StartSecond: '2026-01-01T08:10:00', EndSecond: '2026-01-01T08:50:00' },
          { TimeType: 1, StartSecond: '2026-01-01T08:50:00', EndSecond: '2026-01-01T09:00:00' },
          { TimeType: 0, StartSecond: '2026-01-01T09:00:00', EndSecond: '2026-01-01T09:40:00' },
        ],
      },
    },
    ClassPlans: {
      p1: {
        TimeLayoutId: 'l1',
        TimeRule: { WeekDay: 1 },
        Classes: [{ SubjectId: 's1' }, { SubjectId: 's2' }],
      },
    },
  };
  const parsed = parseClassIslandProfile(sample);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].subject, 'Further Maths');
  assert.equal(parsed[0].startTime, '08:10');
  assert.equal(parsed[1].subject, 'Physics');
  assert.equal(parsed[1].endTime, '09:40');
});

test('App and URL rule matcher enforces whitelist priority and regex/domain matching', () => {
  const dir = mkdtempSync(join(tmpdir(), 'jy-focus-rules-'));
  try {
    const db = openFocusDb(dir);
    const rules = db.listRules();

    const biliHit = evaluateUrlBlock('https://www.bilibili.com/video/BV123', 'B站', rules);
    assert.ok(biliHit);
    assert.equal(biliHit.pattern, 'bilibili.com');

    const shortsHit = evaluateUrlBlock('https://www.youtube.com/shorts/abc', 'Shorts', rules);
    assert.ok(shortsHit);

    const studyAllowed = evaluateUrlBlock('https://bestexamhelp.com/exam/cambridge-international-a-level/physics-9702', 'Past Papers', rules);
    assert.equal(studyAllowed, null);

    const steamHit = evaluateAppBlock('Steam', rules);
    assert.ok(steamHit);

    const engine = createFocusEngine(dir);
    const started = engine.startManualFocus({ minutes: 30, label: '物理刷题', strict: true });
    assert.equal(started.active, true);
    assert.equal(started.strict, true);
    assert.throws(() => engine.stopManualFocus(false), /严格模式/);
    const stopped = engine.stopManualFocus(true);
    assert.equal(stopped.active, false);

    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('window-api tracks native floating windows and rejects main window close', () => {
  const res = openFloatingWindow({ id: 'float-test', title: 'Test Float', path: '/float/timetable' });
  assert.equal(res.open, true);
  assert.ok(listFloatingWindows().some((w) => w.id === 'float-test'));
  const closed = closeFloatingWindow('float-test');
  assert.equal(closed.open, false);
  assert.throws(() => closeFloatingWindow('main'), /无效/);
});

test('ClassIsland temporary class swap overrides only target date without mutating base timetable', () => {
  const dir = mkdtempSync(join(tmpdir(), 'jy-swap-test-'));
  try {
    const db = openFocusDb(dir);
    const mon = new Date(2026, 11, 7, 9, 15, 0);
    const entry = db.upsertTimetableEntry({
      dayOfWeek: 1,
      startTime: '09:00',
      endTime: '09:40',
      subject: '语文',
    });
    db.setOverride({ dateYmd: '2026-12-07', entryId: entry.id, subject: '数学竞赛' });
    const liveSwapped = db.getLiveTimetableStatus(mon);
    assert.equal(liveSwapped.current?.subject, '数学竞赛');
    assert.equal(liveSwapped.current?.isOverridden, true);
    assert.equal(db.listTimetable(1)[0].subject, '语文');

    db.clearOverride('2026-12-07', entry.id);
    assert.equal(db.getLiveTimetableStatus(mon).current?.subject, '语文');
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('desktop-ai-local persists multi-provider profiles and builds real SQLite study context', () => {
  const dir = mkdtempSync(join(tmpdir(), 'jy-ai-prof-'));
  try {
    writeAiProfiles(dir, [
      { id: 'p1', name: 'DeepSeek', baseUrl: 'https://example.invalid/v1/', model: 'deepseek-chat', apiKey: 'token-1' },
      { id: 'p2', name: 'OpenAI', baseUrl: 'https://example.invalid/v2', model: 'gpt-4o-mini', apiKey: 'token-2' },
    ]);
    const profs = readAiProfiles(dir);
    assert.equal(profs.length, 2);
    assert.equal(profs[0].baseUrl, 'https://example.invalid/v1');

    const db = openFocusDb(dir);
    const now = new Date();
    db.upsertTimetableEntry({
      dayOfWeek: now.getDay(),
      startTime: '08:10',
      endTime: '08:50',
      subject: 'A-Level Physics',
    });
    const ctx = buildStudyContextSummary(dir);
    assert.equal(ctx.timetable.todayCount, 1);
    assert.ok(ctx.promptSnippet.includes('A-Level Physics'));
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('CordisKernel mounts/disposes plugins cleanly and Agent Harness executes real desktop tools', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jy-harness-test-'));
  try {
    const k = new CordisKernel();
    k.plugin('demo:math', (ctx) => {
      ctx.provide('calc', { add: (a, b) => a + b });
      ctx.registerTool({ name: 'add_nums', description: 'add', execute: ({ a, b }) => a + b });
    });
    assert.equal(k.listServices().length, 1);
    const out = await k.executeTool('add_nums', { a: 7, b: 5 });
    assert.equal(out.result, 12);
    k.disposePlugin('demo:math');
    assert.equal(k.listServices().length, 0);
    assert.equal(k.listTools().length, 0);

    const harness = createDesktopHarness(dir);
    const overview = harness.getOverview();
    assert.ok(overview.plugins.length >= 4);
    assert.ok(overview.tools.some((t) => t.name === 'get_today_timetable'));
    assert.ok(overview.tools.some((t) => t.name === 'start_focus_session'));

    const ttRes = await harness.kernel.executeTool('get_today_timetable', {});
    assert.ok(Array.isArray(ttRes.result.todayEntries));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('local-ai-bridge filters embedding models, preserves loaded state, and sorts loaded models first', () => {
  assert.equal(classifyModelKind('text-embedding-nomic-embed-text-v1.5', 'embeddings'), 'embedding');
  assert.equal(classifyModelKind('bge-m3', ''), 'embedding');
  assert.equal(classifyModelKind('qwen2.5-vl-7b', 'vlm'), 'vision');
  assert.equal(classifyModelKind('qwen3.5-4b-mlx', 'llm'), 'chat');

  const norm = normalizeModelRecords([
    { id: 'llama-3.2-3b', state: 'not-loaded', type: 'llm' },
    { id: 'text-embedding-nomic-embed-text-v1.5', state: 'loaded', type: 'embeddings' },
    { id: 'qwen3.5-4b-mlx', state: 'loaded', type: 'llm' },
    { id: 'qwen2.5-vl-7b', state: 'unknown', type: 'vlm' },
  ]);
  assert.deepEqual(norm.models, ['qwen3.5-4b-mlx', 'qwen2.5-vl-7b', 'llama-3.2-3b']);
  assert.deepEqual(norm.embeddingModels, ['text-embedding-nomic-embed-text-v1.5']);
  assert.equal(norm.modelDetails[0].state, 'loaded');
  assert.equal(norm.modelDetails[1].supportsVision, true);
  assert.equal(norm.modelDetails[2].state, 'not-loaded');
});

test('ai-chat-db persists conversations incrementally across reopen, supports search, backup-before-import, and unified backup restore', () => {
  const srcDir = mkdtempSync(join(tmpdir(), 'jy-aichat-src-'));
  const dstDir = mkdtempSync(join(tmpdir(), 'jy-aichat-dst-'));
  try {
    const db = openAiChatDb(srcDir);
    db.upsertConversation({ id: 'c1', title: 'A-Level 物理复习', pinned: true });
    db.upsertMessage('c1', { id: 'm1', role: 'user', content: '解释楞次定律', images: [{ name: '题目.png', dataUrl: 'data:image/png;base64,aGVsbG8=' }] });
    db.upsertMessage('c1', { id: 'm2', role: 'assistant', content: '感应电流的磁场总是阻碍原磁通量变化。', modelName: 'qwen3.5-4b-mlx', versions: [{ content: '第一个答案' }, { content: '第二个答案' }], activeVersion: 1 });
    db.close();

    // Reopen and verify persistence & search
    const reopened = openAiChatDb(srcDir);
    const found = reopened.listConversations({ query: '楞次定律' });
    assert.equal(found.length, 1);
    assert.equal(found[0].pinned, true);
    assert.equal(found[0].messages.length, 2);
    assert.equal(found[0].messages[0].images[0].dataUrl, 'data:image/png;base64,aGVsbG8=');
    assert.equal(found[0].messages[1].versions.length, 2);
    assert.equal(found[0].messages[1].activeVersion, 1);

    // Export JSON and import into clean dir with automatic backup
    const exported = reopened.exportAllJson();
    assert.equal(exported.conversationCount, 1);
    const dstDb = openAiChatDb(dstDir);
    const imp = dstDb.importAllJson(exported, { createBackup: true, backupLabel: 'test' });
    assert.equal(imp.importedCount, 1);
    assert.ok(imp.backupPath);
    assert.equal(dstDb.listConversations()[0].messages[1].content.includes('磁通量'), true);
    assert.equal(dstDb.listConversations()[0].messages[0].images[0].name, '题目.png');

    // Unified backup round-trip includes ai-chats.sqlite
    const archive = exportUnifiedBackup(srcDir);
    assert.equal(archive.aiChatsData.conversationCount, 1);
    const dstDir2 = mkdtempSync(join(tmpdir(), 'jy-aichat-uni-'));
    try {
      const preview = previewUnifiedImport(dstDir2, archive);
      assert.equal(preview.hasAiChatsData, true);
      assert.equal(preview.aiChatsCount, 1);
      const applied = applyUnifiedImport(dstDir2, archive);
      assert.equal(applied.restoredAiChats.importedCount, 1);
      const restoredDb = openAiChatDb(dstDir2);
      assert.equal(restoredDb.listConversations()[0].title, 'A-Level 物理复习');
      restoredDb.close();
    } finally {
      rmSync(dstDir2, { recursive: true, force: true });
    }

    reopened.close();
    dstDb.close();
  } finally {
    rmSync(srcDir, { recursive: true, force: true });
    rmSync(dstDir, { recursive: true, force: true });
  }
});

test('Stage 4 study loop: write/read local study notes and confirm nothing written until user saves', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jy-stage4-'));
  try {
    const harness = createDesktopHarness(dir);
    // Before confirmation: 0 study notes exist
    const before = await harness.kernel.executeTool('list_study_notes', {});
    assert.equal(before.result.count, 0);

    // After explicit confirmation: write study note with source attribution
    const written = await harness.kernel.executeTool('write_study_note', {
      filename: 'lenz-law-review',
      content: '# 楞次定律复习卡\n\n来源关联：CUE-001',
    });
    assert.equal(written.result.saved, true);
    assert.equal(written.result.filename, 'lenz-law-review.md');

    const readBack = await harness.kernel.executeTool('read_study_note', { filename: 'lenz-law-review.md' });
    assert.ok(readBack.result.content.includes('来源关联：CUE-001'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Stage 5 knowledge base: indexes Markdown/text PDF with citations and explicitly flags corrupt, encrypted, and scanned PDFs', () => {
  const dir = mkdtempSync(join(tmpdir(), 'jy-stage5-kb-'));
  try {
    // 1. Markdown document indexing & citation search
    const mdDoc = importDocument(dir, {
      filename: 'physics-notes.md',
      textContent: '# Faraday Law\nElectromagnetic induction depends on the rate of change of magnetic flux linkage.\n\f\n# Lenz Law\nThe direction of induced e.m.f. opposes the change producing it.',
    });
    assert.equal(mdDoc.status, 'ready');
    assert.equal(mdDoc.chunkCount, 2);

    const hits = searchChunks(dir, { query: 'magnetic flux' });
    assert.equal(hits.length, 1);
    assert.ok(hits[0].citation.includes('physics-notes.md'));
    assert.equal(hits[0].pageHint, 1);

    // 2. Valid text PDF extraction
    const validPdf = Buffer.from(
      '%PDF-1.4\n1 0 obj << /Length 55 >> stream\nBT /F1 12 Tf (A-Level Physics Quantum Photoelectric Effect) Tj ET\nendstream endobj\n%%EOF',
      'latin1',
    );
    const pdfDoc = importDocument(dir, {
      filename: 'quantum.pdf',
      mimeType: 'application/pdf',
      base64Content: validPdf.toString('base64'),
    });
    assert.equal(pdfDoc.status, 'ready');
    const pdfHits = searchChunks(dir, { query: 'Photoelectric' });
    assert.equal(pdfHits.length, 1);
    assert.ok(pdfHits[0].citation.includes('quantum.pdf'));

    // 3. Corrupt PDF detection
    const corruptDoc = importDocument(dir, {
      filename: 'broken.pdf',
      mimeType: 'application/pdf',
      base64Content: Buffer.from('not a real pdf file').toString('base64'),
    });
    assert.equal(corruptDoc.status, 'error');
    assert.ok(corruptDoc.errorMessage.includes('%PDF'));

    // 4. Scanned / image-only PDF detection
    const scannedPdf = Buffer.from(
      '%PDF-1.4\n1 0 obj << /Subtype /Image /Length 12 >> stream\n0123456789ab\nendstream endobj\n%%EOF',
      'latin1',
    );
    const scannedDoc = importDocument(dir, {
      filename: 'scanned.pdf',
      mimeType: 'application/pdf',
      base64Content: scannedPdf.toString('base64'),
    });
    assert.equal(scannedDoc.status, 'error');
    assert.ok(scannedDoc.errorMessage.includes('扫描'));

    // 5. Encrypted PDF detection
    const encryptedPdf = Buffer.from('%PDF-1.4\n1 0 obj << /Encrypt 2 0 R >> endobj\n%%EOF', 'latin1');
    const encDoc = importDocument(dir, {
      filename: 'locked.pdf',
      mimeType: 'application/pdf',
      base64Content: encryptedPdf.toString('base64'),
    });
    assert.equal(encDoc.status, 'error');
    assert.ok(encDoc.errorMessage.includes('加密'));

    assert.equal(listDocuments(dir).length, 5);
    deleteDocument(dir, mdDoc.id);
    assert.equal(listDocuments(dir).length, 4);
  } finally {
    closeKbDb(dir);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Built-in Notes Vault API: CRUD, #tags and [[wiki-links]] extraction, and rename', () => {
  const dir = mkdtempSync(join(tmpdir(), 'jy-notes-vault-'));
  try {
    const saved = writeNote(dir, 'waves', '# Stationary Waves\n\n#Physics #A-Level\nSee [[Superposition]] for details.');
    assert.equal(saved.filename, 'waves.md');
    assert.deepEqual(saved.tags, ['Physics', 'A-Level']);
    assert.deepEqual(saved.links, ['Superposition']);

    const list = listNotes(dir);
    assert.equal(list.length, 1);
    assert.equal(list[0].title, 'Stationary Waves');

    const renamed = renameNote(dir, 'waves.md', 'stationary-waves.md');
    assert.equal(renamed.filename, 'stationary-waves.md');
    assert.equal(readNote(dir, 'waves.md'), null);

    deleteNote(dir, 'stationary-waves.md');
    assert.equal(listNotes(dir).length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Section 1 reliability: streaming message auto-recovers as interrupted on reopen and retry does not duplicate rows', () => {
  const dir = mkdtempSync(join(tmpdir(), 'jy-stream-recover-'));
  try {
    const db1 = openAiChatDb(dir);
    db1.upsertConversation({ id: 'conv-r1', title: '中断恢复测试' });
    db1.upsertMessage('conv-r1', { id: 'u1', role: 'user', content: '2+2' });
    db1.upsertMessage('conv-r1', { id: 'a1', role: 'assistant', content: '答案是 4，因为', status: 'streaming' });
    db1.close();

    // Simulate app restart after crash/abnormal exit
    const db2 = openAiChatDb(dir);
    const convs = db2.listConversations();
    assert.equal(convs.length, 1);
    assert.equal(convs[0].messages.length, 2);
    assert.equal(convs[0].messages[1].status, 'interrupted');
    assert.equal(convs[0].messages[1].content, '答案是 4，因为');

    // Retry reuses same assistant message ID -> no duplicate row
    db2.upsertMessage('conv-r1', { id: 'a1', role: 'assistant', content: '4', status: 'complete' });
    const afterRetry = db2.getMessages('conv-r1');
    assert.equal(afterRetry.length, 2);
    assert.equal(afterRetry[1].content, '4');
    assert.equal(afterRetry[1].status, undefined);
    db2.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('DeepSeek Harness parity: 3-tier sandbox blocks writes in read-only mode, KB tool retrieves chunks, and overview exposes 7+ plugins', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jy-dsh-sandbox-'));
  try {
    importDocument(dir, {
      filename: 'epq-guide.md',
      textContent: '# EPQ Research\nCritical evaluation of primary sources strengthens academic rigor.',
    });
    const harness = createDesktopHarness(dir);
    const ov = harness.getOverview();
    assert.ok(ov.plugins.length >= 7);
    assert.ok(ov.tools.some((t) => t.name === 'search_knowledge_base' && t.access === 'read'));
    assert.ok(ov.tools.some((t) => t.name === 'create_cue_card' && t.access === 'write'));

    // Read-only sandbox must block write tools
    assert.throws(() => harness.enforceSandbox('write_study_note', 'read-only'), /只读沙箱/);
    assert.throws(() => harness.enforceSandbox('create_cue_card', 'read-only'), /只读沙箱/);
    assert.equal(harness.enforceSandbox('search_knowledge_base', 'read-only'), 'read-only');
    assert.equal(harness.enforceSandbox('write_study_note', 'workspace-write'), 'workspace-write');

    // Execute real KB tool through Cordis kernel
    const kbRes = await harness.kernel.executeTool('search_knowledge_base', { query: 'primary sources' });
    assert.equal(kbRes.result.matched, 1);
    assert.ok(kbRes.result.chunks[0].citation.includes('epq-guide.md'));
  } finally {
    closeKbDb(dir);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Audit fixes: ai-chat-db preserves errorMessage separately from partial content and survives export/import', () => {
  const dir = mkdtempSync(join(tmpdir(), 'jy-audit-err-'));
  const dir2 = mkdtempSync(join(tmpdir(), 'jy-audit-err-imp-'));
  try {
    const db1 = openAiChatDb(dir);
    db1.upsertConversation({ id: 'conv-err', title: '中断不覆盖测试' });
    db1.upsertMessage('conv-err', {
      id: 'm-part',
      role: 'assistant',
      content: '已生成的第一段正文内容',
      reasoning: '思考链内容',
      status: 'interrupted',
      failed: false,
      errorMessage: '上游连接超时',
    });
    db1.close();

    const dbReopened = openAiChatDb(dir);
    const msgs = dbReopened.getMessages('conv-err');
    assert.equal(msgs.length, 1);
    assert.equal(msgs[0].content, '已生成的第一段正文内容');
    assert.equal(msgs[0].reasoning, '思考链内容');
    assert.equal(msgs[0].status, 'interrupted');
    assert.equal(msgs[0].errorMessage, '上游连接超时');
    assert.equal(msgs[0].failed, undefined);

    const exported = dbReopened.exportAllJson();
    const dbImp = openAiChatDb(dir2);
    dbImp.importAllJson(exported);
    const impMsgs = dbImp.getMessages('conv-err');
    assert.equal(impMsgs[0].errorMessage, '上游连接超时');
    assert.equal(impMsgs[0].content, '已生成的第一段正文内容');
    dbReopened.close();
    dbImp.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(dir2, { recursive: true, force: true });
  }
});

test('Audit fixes: focus-engine evaluateTarget is strictly read-only with zero side effects vs enforceTarget', () => {
  const dir = mkdtempSync(join(tmpdir(), 'jy-audit-focus-'));
  try {
    const db = openFocusDb(dir);
    const engine = createFocusEngine(dir);
    engine.startManualFocus({ minutes: 25, label: '数学刷题', strict: false });

    const beforeLogs = db.listLogs(20).length;
    const beforeBlockEvent = engine.getStatus().lastBlockEvent;
    const evalRes = engine.evaluateTarget({ appName: 'Steam', url: 'https://www.bilibili.com/video/BV1' });
    assert.equal(evalRes.blocked, true);
    assert.equal(db.listLogs(20).length, beforeLogs, 'evaluateTarget must not write focus logs');
    assert.equal(engine.getStatus().lastBlockEvent, beforeBlockEvent, 'evaluateTarget must not mutate lastBlockEvent');

    const enfRes = engine.enforceTarget({ appName: 'Steam', url: 'https://www.bilibili.com/video/BV1' });
    assert.equal(enfRes.blocked, true);
    assert.ok(db.listLogs(20).length > beforeLogs, 'enforceTarget should record a block log');
    engine.stopManualFocus(true);
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Audit fixes: sanitizeProfileForClient strips raw apiKey and keeps only masked metadata', () => {
  const { sanitizeProfileForClient } = require('../src/desktop-ai-local.cjs');
  const sanitized = sanitizeProfileForClient({
    id: 'p-secret',
    name: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    apiKey: 'sk-super-secret-value-123456',
    apiKeyStorage: 'keychain',
  });
  assert.equal(sanitized.apiKey, undefined, 'raw apiKey must never be exposed to frontend');
  assert.equal(sanitized.hasApiKey, true);
  assert.ok(sanitized.apiKeyMasked && !sanitized.apiKeyMasked.includes('super-secret'));
  assert.equal(sanitized.apiKeyStorage, 'keychain');
});

test('Phase 2: ai-chat-db persists archived flag and per-session settings across reopen and export/import', () => {
  const dir = mkdtempSync(join(tmpdir(), 'jy-p2-conv-'));
  const dir2 = mkdtempSync(join(tmpdir(), 'jy-p2-conv-imp-'));
  try {
    const db = openAiChatDb(dir);
    db.upsertConversation({
      id: 'c-arch',
      title: '归档会话',
      modelKey: 'local::1234::openai::qwen3.5-4b-mlx',
      archived: true,
      settings: { temperature: 0.3, maxTokens: 4096, enableThinking: true },
    });
    db.close();

    const reopened = openAiChatDb(dir);
    const list = reopened.listConversations();
    assert.equal(list[0].archived, true);
    assert.equal(list[0].settings.temperature, 0.3);
    assert.equal(list[0].settings.enableThinking, true);

    const exported = reopened.exportAllJson();
    const db2 = openAiChatDb(dir2);
    db2.importAllJson(exported);
    const imp = db2.listConversations();
    assert.equal(imp[0].archived, true);
    assert.equal(imp[0].settings.maxTokens, 4096);
    reopened.close();
    db2.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(dir2, { recursive: true, force: true });
  }
});

test('Phase 2: agent-harness write-tool confirmation requires one-time approvalId, blocks replay/forgery, and logs redacted trajectory', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jy-p2-harness-'));
  try {
    const harness = createDesktopHarness(dir);
    const summary = harness.describeWriteAction('write_study_note', { filename: 'confirm-test.md', content: '# Secret Study Content' });
    assert.ok(summary.includes('confirm-test.md'));

    // Forged or missing approvalId must be rejected
    await assert.rejects(() => harness.approveToolExecution({ sessionId: 's1', approvalId: '' }), /approvalId/);
    await assert.rejects(() => harness.approveToolExecution({ sessionId: 's1', approvalId: 'appr-forged' }), /不存在/);

    // Reject consumes token and writes nothing
    const pending1 = harness.createPendingApproval('s1', 'write_study_note', { filename: 'confirm-test.md', content: '# Secret Study Content' });
    const rej = harness.rejectToolExecution({ sessionId: 's1', approvalId: pending1.approvalId });
    assert.equal(rej.rejected, true);
    const listBefore = await harness.kernel.executeTool('list_study_notes', {});
    assert.equal(listBefore.result.count, 0);

    // Replaying rejected approvalId fails
    await assert.rejects(() => harness.approveToolExecution({ sessionId: 's1', approvalId: pending1.approvalId }), /不存在/);

    // Wrong sessionId cannot approve another session's pending action
    const pending2 = harness.createPendingApproval('s1', 'write_study_note', { filename: 'confirm-test.md', content: '# Secret Study Content' });
    await assert.rejects(() => harness.approveToolExecution({ sessionId: 's-other', approvalId: pending2.approvalId }), /不匹配/);

    // Valid one-time approval executes and writes file, then replay fails
    const app = await harness.approveToolExecution({ sessionId: 's1', approvalId: pending2.approvalId });
    assert.equal(app.result.saved, true);
    await assert.rejects(() => harness.approveToolExecution({ sessionId: 's1', approvalId: pending2.approvalId }), /不存在/);

    // Privacy check: trajectory JSONL must NOT contain raw note content
    const trace = harness.getTrajectory('s1', 20);
    assert.ok(trace.some((e) => e.type === 'tool_rejected'));
    assert.ok(trace.some((e) => e.type === 'tool_approved'));
    const rawTraceJson = JSON.stringify(trace);
    assert.equal(rawTraceJson.includes('Secret Study Content'), false, 'trajectory must redact raw tool args/content');

    // Explicit trajectory deletion works
    const cleared = harness.clearTrajectory('s1');
    assert.equal(cleared.cleared, true);
    assert.equal(harness.getTrajectory('s1', 20).length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Audit Round 2: full-auto cannot bypass write confirmation, AbortSignal stops Agent loop, and streaming events emit live', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jy-audit2-harness-'));
  try {
    const harness = createDesktopHarness(dir);

    // 1. Even in full-auto mode, WRITE_TOOLS must pause for confirmation and not write to disk
    const events = [];
    const writeTurn = await harness.runAgentTurn({
      sessionId: 'sess-fullauto',
      modelSpec: 'local::1234::openai::qwen3.5-4b-mlx',
      messages: [{ role: 'user', content: '敏感学习内容：帮我保存一份物理笔记' }],
      sandboxMode: 'full-auto',
      onEvent: (ev) => events.push(ev),
      chatFn: async ({ onDelta }) => {
        const reply = '<tool_call>{"name":"write_study_note","args":{"filename":"auto-blocked.md","content":"机密笔记正文"}}</tool_call>';
        onDelta({ token: reply, reasoningToken: '', content: reply, reasoning: '' });
        return { content: reply, reasoning: '', model: 'qwen3.5-4b-mlx' };
      },
    });
    assert.ok(writeTurn.pendingApproval?.approvalId, 'full-auto must require one-time approvalId for write tools');
    assert.equal((await harness.kernel.executeTool('list_study_notes', {})).result.count, 0, 'nothing written before approval');
    assert.ok(events.some((e) => e.type === 'step_start'));
    assert.ok(events.some((e) => e.type === 'delta'));
    assert.ok(events.some((e) => e.type === 'pending_approval'));
    assert.ok(events.some((e) => e.type === 'done'));

    // Verify trajectory redacted both user prompt and tool args
    const traceStr = JSON.stringify(harness.getTrajectory('sess-fullauto', 20));
    assert.equal(traceStr.includes('敏感学习内容'), false);
    assert.equal(traceStr.includes('机密笔记正文'), false);

    // 2. AbortSignal cancels Agent loop mid-flight and stops subsequent steps
    const controller = new AbortController();
    let stepsExecuted = 0;
    await assert.rejects(
      () =>
        harness.runAgentTurn({
          sessionId: 'sess-abort',
          modelSpec: 'local::1234::openai::qwen3.5-4b-mlx',
          messages: [{ role: 'user', content: '查课表' }],
          signal: controller.signal,
          chatFn: async ({ signal }) => {
            stepsExecuted += 1;
            if (stepsExecuted === 1) {
              controller.abort();
              assert.equal(signal.aborted, true);
              return { content: '<tool_call>{"name":"get_today_timetable","args":{}}</tool_call>', model: 'qwen3.5-4b-mlx' };
            }
            return { content: 'should never reach step 2', model: 'qwen3.5-4b-mlx' };
          },
        }),
      (err) => err?.name === 'AbortError',
    );
    assert.equal(stepsExecuted, 1, 'aborted Agent loop must not execute step 2');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Audit Round 2: handleHarnessApi execute-tool blocks WRITE_TOOLS with HTTP 403 even without sandboxMode', async () => {
  const { handleHarnessApi } = require('../src/agent-harness.cjs');
  const { EventEmitter } = require('node:events');
  const req = new EventEmitter();
  req.method = 'POST';
  let statusCode = 0;
  let bodyText = '';
  const res = new EventEmitter();
  res.writableEnded = false;
  res.headersSent = false;
  res.writeHead = (code) => { statusCode = code; res.headersSent = true; };
  res.end = (chunk) => { bodyText += String(chunk || ''); res.writableEnded = true; res.emit('finish'); };

  const done = new Promise((resolve) => res.once('finish', resolve));
  handleHarnessApi(req, res);
  req.emit('data', Buffer.from(JSON.stringify({ action: 'execute-tool', name: 'write_study_note', args: { filename: 'bypass.md', content: 'hack' } })));
  req.emit('end');
  await done;

  assert.equal(statusCode, 403);
  assert.ok(bodyText.includes('禁止通过 execute-tool 直接执行'));
});

test('desktop-ai-local applyThinkingControl injects wire-only /no_think for Qwen3/QwQ without mutating history', () => {
  const { applyThinkingControl } = require('../src/desktop-ai-local.cjs');
  const orig = [
    { role: 'system', content: '请使用简体中文回答。' },
    { role: 'user', content: '1+1等于几？' },
  ];

  const fastQwen = applyThinkingControl(orig, 'qwen3.5-4b-mlx', false);
  assert.equal(fastQwen[1].content, '1+1等于几？');
  assert.equal(applyThinkingControl(orig, 'qwen3.5-9b-mlx', true)[1].content, '1+1等于几？');
  assert.equal(orig[1].content, '1+1等于几？', 'must not mutate caller messages');

  const deepQwen = applyThinkingControl(orig, 'Qwen3-8B-Instruct', true);
  assert.equal(deepQwen[1].content, '1+1等于几？\n/think');

  const mmOrig = [{ role: 'user', content: [{ type: 'text', text: '看图解题' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AA==' } }] }];
  const mmFast = applyThinkingControl(mmOrig, 'qwq-32b', false);
  assert.equal(mmFast.find((message) => message.role === 'user').content[0].text, '看图解题\n/no_think');
  assert.equal(mmOrig[0].content[0].text, '看图解题');

  const explicit = [{ role: 'user', content: '证明勾股定理 /think' }];
  assert.equal(applyThinkingControl(explicit, 'qwen3.5-4b-mlx', false).find((message) => message.role === 'user').content, '证明勾股定理 /think');

  assert.equal(applyThinkingControl(orig, 'llama-3.2-3b', false)[1].content, '1+1等于几？');
  assert.equal(applyThinkingControl(orig, 'qwen2.5-7b-instruct', false)[1].content, '1+1等于几？');
});

test('Phase 2: kb-store supports rename/category and safe reindex from preserved raw file', () => {
  const { renameDocument, reindexDocument } = require('../src/kb-store.cjs');
  const dir = mkdtempSync(join(tmpdir(), 'jy-p2-kb-'));
  try {
    const doc = importDocument(dir, {
      filename: 'mechanics-m1.md',
      category: 'Edexcel Math',
      textContent: '# Impulse and Momentum\nImpulse equals change in momentum: I = mv - mu.',
    });
    assert.equal(doc.hasRawFile, true);
    assert.equal(doc.category, 'Edexcel Math');

    const renamed = renameDocument(dir, doc.id, { title: 'M1 动量与冲量讲义', category: 'Mechanics 1' });
    assert.equal(renamed.title, 'M1 动量与冲量讲义');
    assert.equal(renamed.category, 'Mechanics 1');

    const reindexed = reindexDocument(dir, doc.id);
    assert.equal(reindexed.status, 'ready');
    assert.ok(reindexed.chunkCount >= 1);
    const hits = searchChunks(dir, { query: 'Impulse' });
    assert.equal(hits.length, 1);
  } finally {
    closeKbDb(dir);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Audit Round 3: Codex-style 4-tier thinkingEffort and Cloud API visionCapability default to unknown', () => {
  const { normalizeThinkingEffort, normalizeVisionCapability, sanitizeProfileForClient } = require('../src/desktop-ai-local.cjs');
  assert.equal(normalizeThinkingEffort('off', true), 'off');
  assert.equal(normalizeThinkingEffort('low', false), 'low');
  assert.equal(normalizeThinkingEffort('medium', false), 'medium');
  assert.equal(normalizeThinkingEffort('high', false), 'high');
  assert.equal(normalizeThinkingEffort(undefined, true), 'medium');
  assert.equal(normalizeThinkingEffort(undefined, false), 'off');

  assert.equal(normalizeVisionCapability(undefined), 'unknown');
  assert.equal(normalizeVisionCapability('yes'), 'yes');
  assert.equal(normalizeVisionCapability('no'), 'no');

  const dir = mkdtempSync(join(tmpdir(), 'jy-audit3-prof-'));
  try {
    writeAiProfiles(dir, [
      { id: 'p-default', name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat', apiKey: 'sk-test-1' },
      { id: 'p-vision', name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o', visionCapability: 'yes', apiKey: 'sk-test-2' },
    ]);
    const list = readAiProfiles(dir).map(sanitizeProfileForClient);
    assert.equal(list[0].visionCapability, 'unknown', 'cloud profile must default to unknown vision capability');
    assert.equal(list[1].visionCapability, 'yes');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('file-parser extracts DOCX/PPTX/XLSX/PDF/HTML locally with explicit truncation and error reporting', () => {
  const zlib = require('node:zlib');
  const { parseUploadedFile } = require('../src/file-parser.cjs');

  // Helper to build a minimal valid PKZIP buffer in memory (method 8 deflate)
  function makeZip(entries) {
    const localParts = [];
    const centralParts = [];
    let offset = 0;
    for (const [name, content] of entries) {
      const nameBuf = Buffer.from(name, 'utf8');
      const rawBuf = Buffer.from(content, 'utf8');
      const compBuf = zlib.deflateRawSync(rawBuf);
      const local = Buffer.alloc(30 + nameBuf.length);
      local.writeUInt32LE(0x04034b50, 0);
      local.writeUInt16LE(20, 4);
      local.writeUInt16LE(8, 8);
      local.writeUInt32LE(compBuf.length, 18);
      local.writeUInt32LE(rawBuf.length, 22);
      local.writeUInt16LE(nameBuf.length, 26);
      nameBuf.copy(local, 30);
      localParts.push(local, compBuf);

      const central = Buffer.alloc(46 + nameBuf.length);
      central.writeUInt32LE(0x02014b50, 0);
      central.writeUInt16LE(20, 4);
      central.writeUInt16LE(20, 6);
      central.writeUInt16LE(8, 10);
      central.writeUInt32LE(compBuf.length, 20);
      central.writeUInt32LE(rawBuf.length, 24);
      central.writeUInt16LE(nameBuf.length, 28);
      central.writeUInt32LE(offset, 42);
      nameBuf.copy(central, 46);
      centralParts.push(central);
      offset += local.length + compBuf.length;
    }
    const cdBuf = Buffer.concat(centralParts);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(entries.length, 8);
    eocd.writeUInt16LE(entries.length, 10);
    eocd.writeUInt32LE(cdBuf.length, 12);
    eocd.writeUInt32LE(offset, 16);
    return Buffer.concat([...localParts, cdBuf, eocd]);
  }

  // 1. DOCX
  const docxBuf = makeZip([
    ['word/document.xml', '<w:document><w:body><w:p><w:r><w:t>Edexcel M1 Impulse &amp; Momentum</w:t></w:r></w:p></w:body></w:document>'],
  ]);
  const docxRes = parseUploadedFile({ filename: 'm1-notes.docx', base64Content: docxBuf.toString('base64') });
  assert.equal(docxRes.ok, true);
  assert.equal(docxRes.kind, 'docx');
  assert.ok(docxRes.text.includes('Edexcel M1 Impulse & Momentum'));

  // 2. PPTX
  const pptxBuf = makeZip([
    ['ppt/slides/slide1.xml', '<p:sld><a:t>Photoelectric Effect</a:t></p:sld>'],
    ['ppt/slides/slide2.xml', '<p:sld><a:t>Work Function Formula</a:t></p:sld>'],
  ]);
  const pptxRes = parseUploadedFile({ filename: 'quantum.pptx', base64Content: pptxBuf.toString('base64') });
  assert.equal(pptxRes.ok, true);
  assert.equal(pptxRes.pages, 2);
  assert.ok(pptxRes.text.includes('Slide 1') && pptxRes.text.includes('Work Function Formula'));

  // 3. XLSX
  const xlsxBuf = makeZip([
    ['xl/sharedStrings.xml', '<sst><si><t>Subject</t></si><si><t>Score</t></si></sst>'],
    ['xl/worksheets/sheet1.xml', '<worksheet><sheetData><row><c t="s"><v>0</v></c><c t="s"><v>1</v></c></row><row><c t="inlineStr"><is><t>Physics</t></is></c><c><v>95</v></c></row></sheetData></worksheet>'],
  ]);
  const xlsxRes = parseUploadedFile({ filename: 'grades.xlsx', base64Content: xlsxBuf.toString('base64') });
  assert.equal(xlsxRes.ok, true);
  assert.ok(xlsxRes.text.includes('Subject | Score') && xlsxRes.text.includes('Physics | 95'));

  // 4. Truncation metadata
  const longText = 'A'.repeat(2500);
  const truncRes = parseUploadedFile({ filename: 'long.txt', base64Content: Buffer.from(longText).toString('base64'), maxChars: 1000 });
  assert.equal(truncRes.ok, true);
  assert.equal(truncRes.truncated, true);
  assert.equal(truncRes.originalChars, 2500);
  assert.equal(truncRes.includedChars, 1000);

  // 5. Corrupt DOCX rejected explicitly
  const badDocx = parseUploadedFile({ filename: 'broken.docx', base64Content: Buffer.from('not a zip').toString('base64') });
  assert.equal(badDocx.ok, false);
  assert.ok(badDocx.error);
});

test('Audit Round 4: Agent search_cues & create_cue_card and buildStudyContextSummary work end-to-end on real SQLite learning.sqlite', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jy-audit4-cue-'));
  try {
    const harness = createDesktopHarness(dir);

    const created = await harness.kernel.executeTool('create_cue_card', {
      subject: 'CAIE Physics 9702',
      unit: 'Electromagnetism',
      title: '解释楞次定律的能量守恒本质',
      answer: '感应电流的磁场阻碍原磁通量变化，外力克服阻力做功转化为电能。',
    });
    assert.equal(created.result.created, true);
    assert.ok(created.result.id);

    const searched = await harness.kernel.executeTool('search_cues', { query: '楞次定律' });
    assert.equal(searched.result.totalCues, 1);
    assert.equal(searched.result.matched, 1);
    assert.ok(searched.result.items[0].prompt.includes('楞次定律'));

    const dueSearch = await harness.kernel.executeTool('search_cues', { dueOnly: true });
    assert.equal(dueSearch.result.totalCues, 1);

    const ctx = buildStudyContextSummary(dir);
    assert.equal(ctx.cues.total, 1);
    assert.ok(ctx.promptSnippet.includes('总计 1 条 CUE'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Agent due search uses review dates before applying subject, text and result limits', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jy-agent-due-'));
  try {
    const db = openLearningDb(dir);
    for (let i = 0; i < 8; i++) {
      db.createCue({ id: `due-${i}`, subjectName: '物理', prompt: `待复习题 ${i}` });
      db.recordCueReview({ cueId: `due-${i}`, status: 'stable', nextReviewDate: '2000-01-01' });
    }
    db.createCue({ id: 'future', subjectName: '物理', prompt: '未来复习题' });
    db.recordCueReview({ cueId: 'future', status: 'unclear', nextReviewDate: '2999-01-01' });
    db.createCue({ id: 'math', subjectName: '数学', prompt: '待复习数学题' });
    const harness = createDesktopHarness(dir);
    const all = (await harness.kernel.executeTool('search_cues', { dueOnly: true, limit: 20 })).result;
    assert.equal(all.matched, 9);
    assert.ok(all.items.some((item) => item.id === 'due-0'));
    assert.ok(!all.items.some((item) => item.id === 'future'));
    const filtered = (await harness.kernel.executeTool('search_cues', { dueOnly: true, subject: '物理', query: '待复习题', limit: 3 })).result;
    assert.equal(filtered.matched, 8);
    assert.equal(filtered.items.length, 3);
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Audit Round 4: unified backup pre-check rejects invalid focus rules before mutating any store and writes pre-restore snapshot', () => {
  const dir = mkdtempSync(join(tmpdir(), 'jy-audit4-backup-'));
  try {
    const validArchive = exportUnifiedBackup(dir);
    const badArchive = {
      ...validArchive,
      focusData: {
        timetable: [],
        rules: [{ ruleType: 'invalid_type', pattern: '' }],
        settings: {},
      },
    };
    const prev = previewUnifiedImport(dir, badArchive);
    assert.equal(prev.valid, false);
    assert.ok(prev.warnings.length > 0);
    assert.throws(() => applyUnifiedImport(dir, badArchive), /已中止导入/);

    const applied = applyUnifiedImport(dir, validArchive);
    assert.ok(applied.preRestoreSnapshotPath && applied.preRestoreSnapshotPath.includes('pre-unified-restore-'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Unified due CUE rules match website (skipped today, edited after review, reviewed today, 180d ceiling)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'jy-due-parity-'));
  try {
    const db = openLearningDb(dir);
    const today = '2026-12-07';
    db.syncFromWorkspaceJson(JSON.stringify({
      schemaVersion: 1,
      cues: [
        { id: 'c-due-normal', subjectName: 'Physics', unit: 'U1', prompt: 'Normal due', answer: 'A', status: 'partial', nextReviewDate: '2026-12-07', lastReviewedAt: '2026-12-01T10:00:00Z', updatedAt: '2026-12-01T10:00:00Z' },
        { id: 'c-skipped', subjectName: 'Physics', unit: 'U1', prompt: 'Skipped today', answer: 'A', status: 'partial', nextReviewDate: '2026-12-07', reviewSkippedOn: today, updatedAt: '2026-12-01T10:00:00Z' },
        { id: 'c-edited-after', subjectName: 'Physics', unit: 'U1', prompt: 'Edited after review', answer: 'A2', status: 'stable', nextReviewDate: '2026-12-20', lastReviewedAt: '2026-12-05T10:00:00Z', updatedAt: '2026-12-06T12:00:00Z' },
        { id: 'c-reviewed-today', subjectName: 'Physics', unit: 'U1', prompt: 'Reviewed today', answer: 'A', status: 'stable', nextReviewDate: '2026-12-10', lastReviewedAt: '2026-12-07T02:00:00Z', updatedAt: '2026-12-07T01:00:00Z' },
        { id: 'c-180d', subjectName: 'Physics', unit: 'U1', prompt: 'Older than 180d', answer: 'A', status: 'stable', nextReviewDate: '2027-02-01', lastReviewedAt: '2026-06-01T10:00:00Z', updatedAt: '2026-06-01T10:00:00Z' },
      ],
    }), { allowEmpty: false });

    const q = db.queryCues({ dueOnly: true, today, limit: 20 });
    const ids = q.items.map((x) => x.id).sort();
    assert.deepEqual(ids, ['c-180d', 'c-due-normal', 'c-edited-after']);
    assert.equal(q.total, 3);

    const insights = db.getStudyInsights({ today });
    assert.equal(insights.totalDue, 3);
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Today Review Assistant tasks persist in learning.sqlite and Agent create_study_task requires confirmation', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jy-tasks-'));
  try {
    const db = openLearningDb(dir);
    assert.throws(() => db.createManualTasks([{ title: '', date: '2026-12-07' }]), /不能为空/);
    assert.throws(() => db.createManualTasks([{ title: 'Bad date', date: '12/07/2026' }]), /YYYY-MM-DD/);

    const created = db.createManualTasks([
      { title: '物理 · 电磁感应 CUE 闭卷复习', subject: 'Physics', date: '2026-12-07', durationMinutes: 30, type: 'cue-review', cueIds: ['cue-1'] },
    ]);
    assert.equal(created.created.length, 1);
    assert.deepEqual(created.created[0].scope, { cueIds: ['cue-1'] });
    db.close();

    const reopened = openLearningDb(dir);
    const listed = reopened.listManualTasks({ date: '2026-12-07' });
    assert.equal(listed.tasks.length, 1);
    assert.equal(listed.tasks[0].title, '物理 · 电磁感应 CUE 闭卷复习');
    reopened.close();

    const harness = createDesktopHarness(() => dir);
    assert.ok(harness.getOverview().tools.some((t) => t.name === 'create_study_task' && t.access === 'write'));
    assert.throws(() => harness.enforceSandbox('create_study_task', 'read-only'), /只读/);
    const pending = harness.createPendingApproval('sess-task', 'create_study_task', {
      title: '数学 · 错题修复',
      subject: 'Math',
      date: '2026-12-07',
      durationMinutes: 25,
    });
    const approved = await harness.approveToolExecution({ sessionId: 'sess-task', approvalId: pending.approvalId });
    assert.equal(approved.result.created, true);
    assert.equal(approved.result.totalManualTasks, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Task planner supports weekly pool, 70-80% time budget, backlog triage without auto-rollover, split, and daily metrics', () => {
  const dir = mkdtempSync(join(tmpdir(), 'jy-task-planner-'));
  try {
    const db = openLearningDb(dir);
    const today = '2026-12-07';
    const yesterday = '2026-12-06';

    db.saveDailyTaskPlan(today, { availableMinutes: 120, independentAccuracy: 78, weaknessResolved: 2, weaknessNote: 'Lenz law direction', memoNote: 'No overtime tonight' });
    const created = db.createManualTasks([
      { id: 't-old', title: 'P1 Mock Exam', date: yesterday, scopeBucket: 'today', priorityTier: 'must', category: 'exam', durationMinutes: 90, postponeCount: 1 },
      { id: 't-week', title: 'CS Chapter 10', date: today, scopeBucket: 'weekly', priorityTier: 'should', category: 'independent', durationMinutes: 45 },
      { id: 't-hw', title: 'Physics HW', date: today, scopeBucket: 'today', priorityTier: 'must', category: 'homework', durationMinutes: 40 },
      { id: 't-ind', title: 'Mechanics 独立解题', date: today, scopeBucket: 'today', priorityTier: 'must', category: 'independent', durationMinutes: 30 },
      { id: 't-cue', title: 'CUE 复习', date: today, scopeBucket: 'today', priorityTier: 'should', category: 'cue-review', durationMinutes: 20 },
    ]);
    assert.equal(created.created.length, 5);

    const state1 = db.getTaskPlannerState({ date: today });
    assert.deepEqual(db.getTaskReminderState({ date: today }), { date: today, todayTasks: state1.todayTasks, backlogTasks: state1.backlogTasks, examTracks: [] });
    // Yesterday's unfinished task stays in backlogTasks and is NOT auto-rolled into today
    assert.equal(state1.backlogTasks.length, 1);
    assert.equal(state1.backlogTasks[0].id, 't-old');
    assert.equal(state1.weeklyPool.length, 1);
    assert.equal(state1.todayTasks.length, 3);
    assert.equal(state1.budget.plannedMinutes, 90);
    assert.equal(state1.budget.utilizationPct, 75);
    assert.equal(state1.budget.loadStatus, 'optimal');
    assert.equal(state1.budget.bufferMinutes, 30);

    // Completing must-do tasks updates Must-do Completion rate
    db.updateManualTask('t-hw', { status: 'done' });
    const state2 = db.getTaskPlannerState({ date: today });
    assert.deepEqual(db.getTaskReminderState({ date: today }), { date: today, todayTasks: state2.todayTasks, backlogTasks: state2.backlogTasks, examTracks: [] });
    assert.equal(state2.metrics.mustDone, 1);
    assert.equal(state2.metrics.mustTotal, 2);
    assert.equal(state2.metrics.mustCompletionRate, 50);
    assert.equal(state2.metrics.independentAccuracy, 78);
    assert.equal(state2.metrics.weaknessResolved, 2);

    // Postponing yesterday's task increments postponeCount and triggers overload when > 80%
    const moved = db.updateManualTask('t-old', { date: today, scopeBucket: 'today', priorityTier: 'must', incrementPostpone: true });
    assert.equal(moved.task.postponeCount, 2);
    const state3 = db.getTaskPlannerState({ date: today });
    assert.equal(state3.budget.loadStatus, 'overload');

    // Splitting the large 90m task cancels parent and creates 2 smaller subtasks
    const splitRes = db.splitManualTask('t-old', [
      { title: 'P1 Mock Section A', durationMinutes: 30, scopeBucket: 'today', date: today },
      { title: 'P1 Mock Section B', durationMinutes: 30, scopeBucket: 'weekly', date: today },
    ]);
    assert.equal(splitRes.created.length, 2);
    const state4 = db.getTaskPlannerState({ date: today });
    assert.equal(state4.weeklyPool.length, 2);
    assert.equal(state4.budget.plannedMinutes, 120);
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
