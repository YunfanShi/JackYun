'use strict';

const fs = require('node:fs');
const os = require('node:os');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { atomicWriteFileSync, ensurePrivateDirSync } = require('./safe-fs.cjs');

const EXTRA_SQLITE_STORES = [
  'ai-memories.sqlite',
  'ai-personas.sqlite',
  'kb.sqlite',
  'agent-goals-jobs.sqlite',
  'epq-research.sqlite',
];

function snapshotSqliteConsistent(srcPath, filename = 'database.sqlite') {
  const safeFile = String(filename || 'database.sqlite').replace(/[^a-zA-Z0-9._-]/g, '_');
  const tmpPath = join(
    os.tmpdir(),
    `jy-bak-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${safeFile}`,
  );
  const escaped = tmpPath.replace(/'/g, "''");

  const runVacuum = (readOnly) => {
    let db = null;
    try {
      db = readOnly ? new DatabaseSync(srcPath, { readOnly: true }) : new DatabaseSync(srcPath);
      if (!readOnly) {
        db.exec('PRAGMA busy_timeout = 3000;');
      }
      db.exec(`VACUUM INTO '${escaped}'`);
    } finally {
      try { db?.close(); } catch {}
    }
  };

  try {
    try {
      runVacuum(true);
    } catch {
      try { fs.unlinkSync(tmpPath); } catch {}
      runVacuum(false);
    }

    const buf = fs.readFileSync(tmpPath);
    if (buf.length < 16 || buf.subarray(0, 15).toString('utf8') !== 'SQLite format 3') {
      throw new Error('快照文件头不是有效的 SQLite format 3');
    }

    let verifyDb = null;
    try {
      verifyDb = new DatabaseSync(tmpPath, { readOnly: true });
      const row = verifyDb.prepare('PRAGMA quick_check').get();
      const checkVal = row ? Object.values(row)[0] : null;
      if (checkVal !== 'ok') {
        throw new Error(`PRAGMA quick_check 返回异常: ${String(checkVal)}`);
      }
    } finally {
      try { verifyDb?.close(); } catch {}
    }

    return buf;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`SQLite 一致性快照失败 (${filename}): ${msg}`);
  } finally {
    try { fs.unlinkSync(tmpPath); } catch {}
    try { fs.unlinkSync(`${tmpPath}-wal`); } catch {}
    try { fs.unlinkSync(`${tmpPath}-shm`); } catch {}
  }
}

function collectExtraSqliteDbs(dataDir) {
  const out = {};
  for (const filename of EXTRA_SQLITE_STORES) {
    const srcPath = join(dataDir, filename);
    if (!fs.existsSync(srcPath)) continue;
    const buf = snapshotSqliteConsistent(srcPath, filename);
    out[filename] = buf.toString('base64');
  }
  return out;
}

function stageAndValidateExtraSqliteDbs(extraMap) {
  const staged = new Map();
  if (!extraMap || typeof extraMap !== 'object') return staged;
  const stageDir = fs.mkdtempSync(join(os.tmpdir(), 'jy-restore-stage-'));
  try {
    for (const filename of EXTRA_SQLITE_STORES) {
      if (!Object.hasOwn(extraMap, filename)) continue;
      const b64 = extraMap[filename];
      if (b64 === null || b64 === undefined || (typeof b64 === 'string' && !b64.trim())) continue;
      if (typeof b64 !== 'string') {
        throw new Error(`备份中的 SQLite 文件 (${filename}) 格式无效，已中止导入`);
      }
      const buf = Buffer.from(b64, 'base64');
      if (buf.length < 16 || buf.subarray(0, 15).toString('utf8') !== 'SQLite format 3') {
        throw new Error(`备份中的 SQLite 文件 (${filename}) 头校验失败，已中止导入`);
      }
      const stagedPath = join(stageDir, filename);
      fs.writeFileSync(stagedPath, buf, { mode: 0o600 });
      let verifyDb = null;
      try {
        verifyDb = new DatabaseSync(stagedPath, { readOnly: true });
        const row = verifyDb.prepare('PRAGMA quick_check').get();
        const checkVal = row ? Object.values(row)[0] : null;
        if (checkVal !== 'ok') {
          throw new Error(`PRAGMA quick_check 返回异常: ${String(checkVal)}`);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new Error(`备份中的 SQLite 文件 (${filename}) 完整性校验失败：${msg}，已中止导入`);
      } finally {
        try { verifyDb?.close(); } catch {}
      }
      staged.set(filename, buf);
    }
  } finally {
    try { fs.rmSync(stageDir, { recursive: true, force: true }); } catch {}
  }
  return staged;
}

function restoreExtraSqliteBuffers(dataDir, bufferMap) {
  if (!bufferMap || bufferMap.size === 0) return 0;
  let restored = 0;
  ensurePrivateDirSync(dataDir);
  for (const [filename, buf] of bufferMap.entries()) {
    const dstPath = join(dataDir, filename);
    atomicWriteFileSync(dstPath, buf);
    try { fs.unlinkSync(`${dstPath}-wal`); } catch {}
    try { fs.unlinkSync(`${dstPath}-shm`); } catch {}
    restored += 1;
  }
  return restored;
}
const { openCueImages } = require('./cue-image-store.cjs');
const { openWorkspace } = require('./workspace-store.cjs');
const { openLearningDb } = require('./learning-db.cjs');
const { openModuleKv } = require('./module-runtime.cjs');
const { openFocusDb } = require('./focus-db.cjs');
const { openAiChatDb } = require('./ai-chat-db.cjs');
const { exportInbox, validateInbox, replaceInbox } = require('./companion-inbox.cjs');

const BACKUP_FORMAT = 'jackyun-desktop-backup-v1';
const MAX_UNIFIED_REQUEST = 2 * 1024 * 1024 * 1024; // 2 GB local desktop backup limit

function sendJson(response, status, data) {
  const body = JSON.stringify(data);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(body);
}

function collectOfflineStudyData(dataDir) {
  const dir = join(dataDir, 'offline-study');
  const out = {};
  if (!fs.existsSync(dir)) return out;
  for (const name of ['review-queue.json', 'focus-sessions.json', 'navigation-usage.json']) {
    const p = join(dir, name);
    if (!fs.existsSync(p)) continue;
    try { out[name] = JSON.parse(fs.readFileSync(p, 'utf8')); } catch {}
  }
  return out;
}

function collectModuleData(dataDir) {
  const root = join(dataDir, 'module-data');
  const out = {};
  if (!fs.existsSync(root)) return out;
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^[a-z][a-z0-9-]{0,63}$/.test(entry.name)) continue;
    const dbPath = join(root, entry.name, 'kv.sqlite');
    if (!fs.existsSync(dbPath)) continue;
    const kv = openModuleKv(dataDir, entry.name);
    out[entry.name] = kv.list();
  }
  return out;
}

function exportUnifiedBackup(dataDir) {
  const cueStore = openCueImages(dataDir);
  const workspaceStore = openWorkspace(dataDir);
  const learningDb = openLearningDb(dataDir);
  const focusDb = openFocusDb(dataDir);
  const aiChatDb = openAiChatDb(dataDir);
  const cueBackup = cueStore.backup();
  const snapshots = workspaceStore.list();
  const latestSnapshotRaw = snapshots.length ? workspaceStore.read(snapshots[0].id) : null;
  const learningDbRaw = learningDb.exportWorkspaceJson();
  const moduleData = collectModuleData(dataDir);
  const focusData = {
    timetable: focusDb.listTimetable(),
    rules: focusDb.listRules(),
    settings: focusDb.getSettings(),
  };
  const aiChatsData = aiChatDb.exportAllJson();
  const offlineStudyData = collectOfflineStudyData(dataDir);
  const extraSqliteDbs = collectExtraSqliteDbs(dataDir);
  const verifiedAt = new Date().toISOString();
  return {
    format: BACKUP_FORMAT,
    createdAt: verifiedAt,
    sqliteSnapshotsVerified: {
      verifiedAt,
      stores: Object.keys(extraSqliteDbs),
    },
    cueImages: cueBackup,
    learningSnapshotRaw: latestSnapshotRaw,
    learningDbRaw,
    focusData,
    aiChatsData,
    offlineStudyData,
    extraSqliteDbs,
    moduleData,
    companionInbox: exportInbox(dataDir),
  };
}

function normalizeArchive(archive) {
  if (!archive || typeof archive !== 'object') {
    throw new Error('备份文件格式无效');
  }
  if (archive.format === BACKUP_FORMAT) {
    return {
      sourceKind: 'unified',
      companionInbox: Object.hasOwn(archive, 'companionInbox') ? archive.companionInbox : undefined,
      createdAt: archive.createdAt || null,
      cueImages: archive.cueImages && Array.isArray(archive.cueImages.images) ? archive.cueImages : null,
      learningSnapshotRaw: typeof archive.learningSnapshotRaw === 'string' ? archive.learningSnapshotRaw : null,
      learningDbRaw: typeof archive.learningDbRaw === 'string' ? archive.learningDbRaw : null,
      focusData: archive.focusData && typeof archive.focusData === 'object' ? archive.focusData : null,
      aiChatsData: archive.aiChatsData && typeof archive.aiChatsData === 'object' ? archive.aiChatsData : null,
      offlineStudyData: archive.offlineStudyData && typeof archive.offlineStudyData === 'object' ? archive.offlineStudyData : null,
      extraSqliteDbs: archive.extraSqliteDbs && typeof archive.extraSqliteDbs === 'object' ? archive.extraSqliteDbs : null,
      moduleData: archive.moduleData && typeof archive.moduleData === 'object' ? archive.moduleData : {},
    };
  }
  if (archive.format === 'jackyun-cross-device-export-v1') {
    const cues = Array.isArray(archive.cues) ? archive.cues : [];
    const learningRaw = cues.length > 0 ? JSON.stringify({ cues }) : null;
    const moduleData = {};
    if (archive.localStorage && typeof archive.localStorage === 'object') {
      moduleData['cross-device-prefs'] = Object.entries(archive.localStorage)
        .filter(([k, v]) => typeof k === 'string' && k.length > 0 && typeof v === 'string')
        .map(([key, value]) => ({ key, value }));
    }
    return {
      sourceKind: 'cross-device-export',
      createdAt: archive.exportedAt || null,
      cueImages: null,
      learningSnapshotRaw: learningRaw,
      learningDbRaw: learningRaw,
      focusData: null,
      aiChatsData: null,
      moduleData,
    };
  }
  if (Array.isArray(archive.images)) {
    return {
      sourceKind: 'cue-images-only',
      createdAt: archive.exportedAt || null,
      cueImages: archive,
      learningSnapshotRaw: null,
      learningDbRaw: null,
      focusData: null,
      moduleData: {},
    };
  }
  if (Array.isArray(archive.cues)) {
    const raw = JSON.stringify(archive);
    return {
      sourceKind: 'learning-json',
      createdAt: null,
      cueImages: null,
      learningSnapshotRaw: raw,
      learningDbRaw: raw,
      focusData: null,
      moduleData: {},
    };
  }
  throw new Error('无法识别的备份或导入文件格式');
}

function validateFocusRule(rule, idx) {
  if (!rule || typeof rule !== 'object') {
    return `第 ${idx + 1} 条专注规则格式无效`;
  }
  const ruleType = String(rule.ruleType || '').trim();
  const pattern = String(rule.pattern || '').trim();
  if (!['app_block', 'url_block', 'url_allow', 'title_block'].includes(ruleType)) {
    return `第 ${idx + 1} 条专注规则类型无效 (${ruleType || 'empty'})`;
  }
  if (!pattern) {
    return `第 ${idx + 1} 条专注规则缺少匹配模式 (pattern)`;
  }
  if (rule.matchMode === 'regex') {
    try {
      new RegExp(pattern, 'i');
    } catch {
      return `第 ${idx + 1} 条专注规则的正则表达式无效`;
    }
  }
  return null;
}

function previewUnifiedImport(dataDir, archive) {
  const normalized = normalizeArchive(archive);
  const cueStore = openCueImages(dataDir);
  const existingBackup = cueStore.backup();
  const existingIds = new Set(existingBackup.images.map((item) => item.id));
  let cueImageCount = 0;
  let newCueImages = 0;
  let duplicateCueImages = 0;
  if (normalized.cueImages) {
    cueImageCount = normalized.cueImages.images.length;
    for (const img of normalized.cueImages.images) {
      if (existingIds.has(img.id)) duplicateCueImages += 1;
      else newCueImages += 1;
    }
  }
  let snapshotCueCount = 0;
  let learningDbCueCount = 0;
  const warnings = [];
  if (normalized.learningSnapshotRaw) {
    try {
      const parsed = JSON.parse(normalized.learningSnapshotRaw);
      snapshotCueCount = Array.isArray(parsed.cues) ? parsed.cues.length : 0;
    } catch {
      warnings.push('学习数据快照 JSON 无法解析，将在导入时中止。');
    }
  }
  if (normalized.learningDbRaw) {
    try {
      const parsed = JSON.parse(normalized.learningDbRaw);
      if (Array.isArray(parsed.cues)) learningDbCueCount = parsed.cues.length;
      else warnings.push('SQL 索引数据缺少有效 cues 数组，将在导入时中止。');
    } catch {
      warnings.push('SQL 索引数据 JSON 无法解析，将在导入时中止。');
    }
  }
  const focusTimetableCount = Array.isArray(normalized.focusData?.timetable) ? normalized.focusData.timetable.length : 0;
  const focusRulesCount = Array.isArray(normalized.focusData?.rules) ? normalized.focusData.rules.length : 0;
  if (Array.isArray(normalized.focusData?.rules)) {
    normalized.focusData.rules.forEach((rule, idx) => {
      const err = validateFocusRule(rule, idx);
      if (err) warnings.push(err);
    });
  }
  const aiChatsCount = Array.isArray(normalized.aiChatsData?.conversations) ? normalized.aiChatsData.conversations.length : 0;
  if (normalized.aiChatsData && !Array.isArray(normalized.aiChatsData.conversations)) {
    warnings.push('AI 会话备份缺少有效的 conversations 数组，将在导入时中止。');
  }
  let companionInboxCount = null;
  if (normalized.companionInbox !== undefined) {
    try { companionInboxCount = validateInbox(normalized.companionInbox).length; }
    catch (error) { warnings.push(error instanceof Error ? error.message : '收件箱备份无效'); }
  }
  const moduleSummary = Object.entries(normalized.moduleData).map(([id, items]) => ({
    id,
    keyCount: Array.isArray(items) ? items.length : 0,
  }));
  return {
    valid: warnings.length === 0,
    sourceKind: normalized.sourceKind,
    createdAt: normalized.createdAt,
    cueImageCount,
    newCueImages,
    duplicateCueImages,
    hasLearningSnapshot: Boolean(normalized.learningSnapshotRaw),
    snapshotCueCount,
    hasLearningDb: Boolean(normalized.learningDbRaw),
    learningDbCueCount,
    hasFocusData: Boolean(normalized.focusData),
    focusTimetableCount,
    focusRulesCount,
    hasAiChatsData: Boolean(normalized.aiChatsData),
    aiChatsCount,
    moduleSummary,
    companionInboxCount,
    warnings,
  };
}

function savePreRestoreUnifiedSnapshot(dataDir) {
  const backupDir = join(dataDir, 'backups');
  ensurePrivateDirSync(backupDir);
  const snapshot = exportUnifiedBackup(dataDir);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const snapshotPath = join(backupDir, `pre-unified-restore-${stamp}.json`);
  atomicWriteFileSync(snapshotPath, JSON.stringify(snapshot), { encoding: 'utf8' });
  return { snapshot, snapshotPath };
}

function applyUnifiedImport(dataDir, archiveOrRaw, currentLearningRawOrOptions, maybeOptions) {
  let archive = archiveOrRaw;
  if (typeof archiveOrRaw === 'string') {
    try {
      archive = JSON.parse(archiveOrRaw);
    } catch {
      throw new Error('备份文件 JSON 解析失败');
    }
  }
  let currentLearningRaw = '';
  let options = {};
  if (currentLearningRawOrOptions && typeof currentLearningRawOrOptions === 'object') {
    options = currentLearningRawOrOptions;
    currentLearningRaw = typeof options.currentLearningRaw === 'string' ? options.currentLearningRaw : '';
  } else {
    currentLearningRaw = typeof currentLearningRawOrOptions === 'string' ? currentLearningRawOrOptions : '';
    options = maybeOptions && typeof maybeOptions === 'object' ? maybeOptions : {};
  }

  // ==================== STAGE 1: Staging & Validation (zero live writes) ====================
  const normalized = normalizeArchive(archive);
  const cueStore = openCueImages(dataDir);
  const workspaceStore = openWorkspace(dataDir);
  const learningDb = openLearningDb(dataDir);

  const inboxRecords = normalized.companionInbox === undefined ? undefined : validateInbox(normalized.companionInbox);

  const sqlSource = normalized.learningDbRaw || normalized.learningSnapshotRaw;
  if (sqlSource) {
    learningDb.validateWorkspacePayload(sqlSource);
  }
  if (normalized.learningSnapshotRaw) {
    let snapParsed;
    try {
      snapParsed = JSON.parse(normalized.learningSnapshotRaw);
    } catch {
      throw new Error('备份中的学习数据快照 JSON 无法解析，已中止导入');
    }
    if (!snapParsed || snapParsed.schemaVersion !== 1 || (snapParsed.cues !== undefined && !Array.isArray(snapParsed.cues))) {
      throw new Error('备份中的学习数据快照结构无效，已中止导入');
    }
  }
  if (normalized.cueImages) {
    if (!Array.isArray(normalized.cueImages.images)) {
      throw new Error('备份中的图片列表格式无效');
    }
    for (const img of normalized.cueImages.images) {
      if (!img || typeof img !== 'object' || typeof img.cueId !== 'string' || typeof img.dataUrl !== 'string') {
        throw new Error('备份中包含损坏的图片记录，已中止导入');
      }
    }
  }
  if (normalized.focusData) {
    if (normalized.focusData.timetable !== undefined && !Array.isArray(normalized.focusData.timetable)) {
      throw new Error('备份中的课表数据格式无效，已中止导入');
    }
    if (normalized.focusData.rules !== undefined) {
      if (!Array.isArray(normalized.focusData.rules)) {
        throw new Error('备份中的专注规则格式无效，已中止导入');
      }
      for (let i = 0; i < normalized.focusData.rules.length; i += 1) {
        const ruleErr = validateFocusRule(normalized.focusData.rules[i], i);
        if (ruleErr) throw new Error(`${ruleErr}，已中止导入（未修改任何现有数据）`);
      }
    }
  }
  if (normalized.aiChatsData) {
    if (!Array.isArray(normalized.aiChatsData.conversations)) {
      throw new Error('备份中的 AI 会话列表格式无效，已中止导入');
    }
    for (let i = 0; i < normalized.aiChatsData.conversations.length; i += 1) {
      const conv = normalized.aiChatsData.conversations[i];
      if (!conv || typeof conv !== 'object' || typeof conv.id !== 'string' || !conv.id.trim()) {
        throw new Error(`备份中第 ${i + 1} 条 AI 会话记录损坏，已中止导入（未修改任何现有数据）`);
      }
    }
  }
  for (const [moduleId, items] of Object.entries(normalized.moduleData)) {
    if (!/^[a-z][a-z0-9-]{0,63}$/.test(moduleId) || !Array.isArray(items)) {
      throw new Error(`备份中的模块数据 (${moduleId}) 格式无效，已中止导入`);
    }
    for (const item of items) {
      if (!item || typeof item !== 'object' || typeof item.key !== 'string' || !item.key) {
        throw new Error(`备份中的模块 (${moduleId}) 记录损坏，已中止导入`);
      }
    }
  }
  const offlineStudyPayload =
    normalized.offlineStudyData ||
    (archive.offlineStudyData && typeof archive.offlineStudyData === 'object' ? archive.offlineStudyData : null);
  const stagedExtraSqlite = stageAndValidateExtraSqliteDbs(normalized.extraSqliteDbs);

  // ==================== STAGE 2: Reversible Checkpoints for ALL 9 Domains ====================
  const { snapshot: preRestoreSnapshot, snapshotPath: preRestoreSnapshotPath } = savePreRestoreUnifiedSnapshot(dataDir);

  const preCueBackup = cueStore.backup();
  const preCueIds = new Set(preCueBackup.images.map((item) => item.id));

  const preSnapshotIds = new Set(workspaceStore.list().map((s) => s.id));
  const preLearningDbRaw = learningDb.exportWorkspaceJson();

  const focusDb = openFocusDb(dataDir);
  const preFocus = {
    timetable: focusDb.listTimetable(),
    rules: focusDb.listRules(),
    settings: focusDb.getSettings(),
  };
  const preFocusRuleIds = new Set(preFocus.rules.map((r) => r.id));

  const aiDb = openAiChatDb(dataDir);
  const preAiChats = aiDb.exportAllJson();
  const preAiConvIds = new Set((preAiChats.conversations || []).map((c) => c.id));

  const preModuleData = collectModuleData(dataDir);
  const moduleRoot = join(dataDir, 'module-data');
  const preModuleDirs = new Set();
  if (fs.existsSync(moduleRoot)) {
    for (const entry of fs.readdirSync(moduleRoot, { withFileTypes: true })) {
      if (entry.isDirectory()) preModuleDirs.add(entry.name);
    }
  }

  const preInbox = exportInbox(dataDir);

  const offlineDir = join(dataDir, 'offline-study');
  const preOfflineFiles = new Map();
  if (fs.existsSync(offlineDir)) {
    for (const entry of fs.readdirSync(offlineDir, { withFileTypes: true })) {
      if (!entry.isFile() || !/^[a-z0-9-]+\.json$/.test(entry.name)) continue;
      preOfflineFiles.set(entry.name, fs.readFileSync(join(offlineDir, entry.name), 'utf8'));
    }
  }

  const preExtraSqlite = new Map();
  for (const filename of EXTRA_SQLITE_STORES) {
    const srcPath = join(dataDir, filename);
    if (fs.existsSync(srcPath)) {
      preExtraSqlite.set(filename, snapshotSqliteConsistent(srcPath, filename));
    } else {
      preExtraSqlite.set(filename, null);
    }
  }

  let safetySnapshotId = null;
  if (typeof currentLearningRaw === 'string' && currentLearningRaw.trim()) {
    try {
      const saved = workspaceStore.save(currentLearningRaw);
      safetySnapshotId = saved.id;
    } catch {
      // Non-fatal
    }
  }

  // ==================== STAGE 3: Apply + Fault-Injection + Reverse Rollback ====================
  const completedSteps = [];
  const writtenOfflineFiles = new Set();
  const touchedModuleIds = new Set();
  let currentStep = 'init';
  let restoredImages = { added: 0, skipped: 0 };
  let importedSnapshot = null;
  let restoredLearningDb = null;
  let restoredFocus = null;
  let restoredAiChats = null;
  let restoredModuleKeys = 0;
  let restoredExtraSqlite = 0;

  const maybeFaultInject = (stepName) => {
    if (options._faultInjectAtStep === stepName) {
      throw new Error(`Injected fault at step ${stepName}`);
    }
  };

  try {
    currentStep = 'cueImages';
    maybeFaultInject('cueImages');
    if (normalized.cueImages) {
      restoredImages = cueStore.restore(normalized.cueImages);
      completedSteps.push('cueImages');
    }

    currentStep = 'learningSnapshot';
    maybeFaultInject('learningSnapshot');
    if (normalized.learningSnapshotRaw) {
      importedSnapshot = workspaceStore.save(normalized.learningSnapshotRaw);
      completedSteps.push('learningSnapshot');
    }

    currentStep = 'learningDb';
    maybeFaultInject('learningDb');
    if (sqlSource) {
      restoredLearningDb = learningDb.syncFromWorkspaceJson(sqlSource, { replaceTasks: true });
      completedSteps.push('learningDb');
    }

    currentStep = 'focusData';
    maybeFaultInject('focusData');
    if (normalized.focusData) {
      let timetableCount = 0;
      let rulesCount = 0;
      if (Array.isArray(normalized.focusData.timetable)) {
        timetableCount = focusDb.replaceTimetable(normalized.focusData.timetable).length;
      }
      if (Array.isArray(normalized.focusData.rules)) {
        for (const r of normalized.focusData.rules) {
          focusDb.upsertRule(r);
          rulesCount += 1;
        }
      }
      if (normalized.focusData.settings && typeof normalized.focusData.settings === 'object') {
        focusDb.updateSettings(normalized.focusData.settings);
      }
      restoredFocus = { timetableCount, rulesCount };
      completedSteps.push('focusData');
    }

    currentStep = 'aiChats';
    maybeFaultInject('aiChats');
    if (normalized.aiChatsData && Array.isArray(normalized.aiChatsData.conversations)) {
      restoredAiChats = aiDb.importAllJson(normalized.aiChatsData, { createBackup: true, backupLabel: 'pre-unified-restore' });
      completedSteps.push('aiChats');
    }

    currentStep = 'moduleData';
    maybeFaultInject('moduleData');
    if (Object.keys(normalized.moduleData).length > 0) {
      for (const [moduleId, items] of Object.entries(normalized.moduleData)) {
        touchedModuleIds.add(moduleId);
        const kv = openModuleKv(dataDir, moduleId);
        for (const item of items) {
          kv.set(item.key, item.value);
          restoredModuleKeys += 1;
        }
      }
      completedSteps.push('moduleData');
    }

    currentStep = 'companionInbox';
    maybeFaultInject('companionInbox');
    if (inboxRecords !== undefined) {
      replaceInbox(dataDir, inboxRecords);
      completedSteps.push('companionInbox');
    }

    currentStep = 'offlineStudyData';
    maybeFaultInject('offlineStudyData');
    if (offlineStudyPayload) {
      ensurePrivateDirSync(offlineDir);
      for (const [name, payload] of Object.entries(offlineStudyPayload)) {
        if (/^[a-z0-9-]+\.json$/.test(name)) {
          writtenOfflineFiles.add(name);
          atomicWriteFileSync(join(offlineDir, name), JSON.stringify(payload, null, 2), { encoding: 'utf8' });
        }
      }
      completedSteps.push('offlineStudyData');
    }

    currentStep = 'extraSqliteDbs';
    maybeFaultInject('extraSqliteDbs');
    if (stagedExtraSqlite.size > 0) {
      restoredExtraSqlite = restoreExtraSqliteBuffers(dataDir, stagedExtraSqlite);
      if (restoredExtraSqlite > 0) completedSteps.push('extraSqliteDbs');
    }
  } catch (err) {
    const rollbackNotes = [];
    const rollbackHandlers = {
      extraSqliteDbs() {
        for (const filename of stagedExtraSqlite.keys()) {
          const dstPath = join(dataDir, filename);
          const prevBuf = preExtraSqlite.get(filename);
          try { fs.unlinkSync(`${dstPath}-wal`); } catch {}
          try { fs.unlinkSync(`${dstPath}-shm`); } catch {}
          if (prevBuf) {
            atomicWriteFileSync(dstPath, prevBuf);
          } else {
            try { fs.unlinkSync(dstPath); } catch {}
          }
        }
      },
      offlineStudyData() {
        for (const name of writtenOfflineFiles) {
          const target = join(offlineDir, name);
          if (preOfflineFiles.has(name)) {
            atomicWriteFileSync(target, preOfflineFiles.get(name), { encoding: 'utf8' });
          } else {
            try { fs.unlinkSync(target); } catch {}
          }
        }
      },
      companionInbox() {
        replaceInbox(dataDir, preInbox);
      },
      moduleData() {
        for (const moduleId of touchedModuleIds) {
          const kv = openModuleKv(dataDir, moduleId);
          if (!preModuleDirs.has(moduleId)) {
            for (const item of kv.list()) {
              kv.remove(item.key);
            }
            kv.close();
            try { fs.rmSync(join(moduleRoot, moduleId), { recursive: true, force: true }); } catch {}
          } else {
            const preItems = preModuleData[moduleId] || [];
            const preMap = new Map(preItems.map((it) => [it.key, it.value]));
            for (const item of kv.list()) {
              if (!preMap.has(item.key)) kv.remove(item.key);
            }
            for (const [k, v] of preMap.entries()) {
              kv.set(k, v);
            }
          }
        }
      },
      aiChats() {
        const currentConvs = aiDb.listConversations({ limit: 200, includeMessages: false });
        for (const conv of currentConvs) {
          if (!preAiConvIds.has(conv.id)) {
            aiDb.deleteConversation(conv.id);
          }
        }
        for (const conv of preAiChats.conversations || []) {
          aiDb.upsertConversation(conv);
          aiDb.replaceConversationMessages(conv.id, conv.messages || []);
        }
      },
      focusData() {
        focusDb.replaceTimetable(preFocus.timetable);
        for (const rule of focusDb.listRules()) {
          if (!preFocusRuleIds.has(rule.id)) {
            focusDb.deleteRule(rule.id);
          }
        }
        for (const rule of preFocus.rules) {
          focusDb.upsertRule(rule);
        }
        focusDb.updateSettings(preFocus.settings);
      },
      learningDb() {
        learningDb.syncFromWorkspaceJson(preLearningDbRaw, { allowEmpty: true, replaceTasks: true });
      },
      learningSnapshot() {
        if (importedSnapshot && !importedSnapshot.existing && !preSnapshotIds.has(importedSnapshot.id)) {
          let wsDb = null;
          try {
            wsDb = new DatabaseSync(join(dataDir, 'learning-workspace.sqlite'));
            wsDb.exec('PRAGMA foreign_keys = ON;');
            wsDb.prepare('DELETE FROM snapshots WHERE id = ?').run(importedSnapshot.id);
          } finally {
            try { wsDb?.close(); } catch {}
          }
        }
      },
      cueImages() {
        const currentImages = cueStore.backup().images;
        for (const img of currentImages) {
          if (!preCueIds.has(img.id)) {
            cueStore.remove(img.cueId, img.id);
          }
        }
      },
    };

    for (const step of [...completedSteps].reverse()) {
      const handler = rollbackHandlers[step];
      if (!handler) continue;
      try {
        handler();
        rollbackNotes.push(`${step}:已回滚`);
      } catch {
        rollbackNotes.push(`${step}:回滚失败`);
      }
    }

    const baseMsg = err instanceof Error ? err.message : String(err);
    const writtenList = completedSteps.length > 0 ? completedSteps.join(', ') : '无';
    const rbSummary = rollbackNotes.length > 0 ? `；自动回滚结果：${rollbackNotes.join(', ')}` : '';
    const wrapped = new Error(
      `统一恢复在步骤 [${currentStep}] 失败：${baseMsg}。此前已写入步骤：[${writtenList}]${rbSummary}。完整恢复前快照已保存于：${preRestoreSnapshotPath}`,
    );
    wrapped.preRestoreSnapshotPath = preRestoreSnapshotPath;
    wrapped.completedSteps = completedSteps;
    wrapped.rollbackNotes = rollbackNotes;
    throw wrapped;
  }

  return {
    sourceKind: normalized.sourceKind,
    safetySnapshotId,
    preRestoreSnapshotPath,
    completedSteps,
    restoredImages,
    importedSnapshot,
    restoredLearningDb,
    restoredFocus,
    restoredAiChats,
    restoredModuleKeys,
    restoredExtraSqlite,
  };
}

function handleUnifiedStorage(request, response) {
  if (
    request.method !== 'POST' ||
    !(request.headers['content-type'] || '').toLowerCase().startsWith('application/json')
  ) {
    return sendJson(response, 400, { error: '请求格式无效' });
  }
  let bytes = 0;
  let chunks = [];
  let tooLarge = false;
  request.on('data', (chunk) => {
    bytes += chunk.length;
    if (bytes > MAX_UNIFIED_REQUEST) {
      tooLarge = true;
      chunks = [];
      return;
    }
    if (!tooLarge) chunks.push(chunk);
  });
  request.on('end', () => {
    if (tooLarge) return sendJson(response, 413, { error: '备份文件超过 64 MB 限制' });
    try {
      const dataDir = process.env.JACKYUN_DESKTOP_DATA_DIR;
      if (!dataDir) return sendJson(response, 500, { error: '桌面数据目录未初始化' });
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      let result;
      switch (body.action) {
        case 'export-all':
          result = exportUnifiedBackup(dataDir);
          if (Buffer.byteLength(JSON.stringify(result), 'utf8') > MAX_UNIFIED_REQUEST) {
            return sendJson(response, 413, { error: '一体化备份超过 64 MB 限制' });
          }
          break;
        case 'preview-import':
          result = previewUnifiedImport(dataDir, body.archive);
          break;
        case 'apply-import':
          result = applyUnifiedImport(dataDir, body.archive, body.currentLearningRaw);
          break;
        case 'list-time-machine':
          result = listTimeMachineSnapshots(dataDir);
          break;
        case 'create-time-machine':
          result = createTimeMachineSnapshot(dataDir, body.reason === 'pre-restore' ? 'pre-restore' : 'manual');
          break;
        case 'restore-time-machine':
          result = restoreTimeMachineSnapshot(dataDir, body.id, body.currentLearningRaw);
          break;
        default:
          return sendJson(response, 400, { error: '不支持的数据操作' });
      }
      return sendJson(response, 200, { result });
    } catch (error) {
      return sendJson(response, 400, {
        error: error instanceof Error ? error.message : '数据备份/导入失败',
      });
    }
  });
}

const TIME_MACHINE_RETENTION = 14;

function getTimeMachineDir(dataDir) {
  return join(dataDir, 'backups', 'time-machine');
}

function localDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function countCuesFromRaw(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return 0;
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed?.cues)) return parsed.cues.length;
    if (Array.isArray(parsed?.state?.cues)) return parsed.state.cues.length;
  } catch {}
  return 0;
}

function exportCompactTimeMachineArchive(dataDir, reason = 'daily-auto') {
  const learningDb = openLearningDb(dataDir);
  const focusDb = openFocusDb(dataDir);
  const learningDbRaw = learningDb.exportWorkspaceJson();
  const aiChatsData = openAiChatDb(dataDir).exportAllJson();
  const moduleData = collectModuleData(dataDir);
  const focusData = {
    timetable: focusDb.listTimetable(),
    rules: focusDb.listRules(),
    settings: focusDb.getSettings(),
  };
  const offlineStudyData = collectOfflineStudyData(dataDir);
  const createdAt = new Date().toISOString();
  const dateKey = localDateKey();
  return {
    format: BACKUP_FORMAT,
    timeMachineMeta: {
      dateKey,
      createdAt,
      reason,
      cueCount: countCuesFromRaw(learningDbRaw),
      aiChatCount: Array.isArray(aiChatsData?.conversations) ? aiChatsData.conversations.length : 0,
      timetableCount: Array.isArray(focusData.timetable) ? focusData.timetable.length : 0,
    },
    createdAt,
    cueImages: null,
    learningSnapshotRaw: null,
    learningDbRaw,
    focusData,
    aiChatsData,
    offlineStudyData,
    moduleData,
    companionInbox: exportInbox(dataDir),
  };
}

function pruneTimeMachineSnapshots(dir) {
  if (!fs.existsSync(dir)) return;
  const files = fs
    .readdirSync(dir)
    .filter((name) => /^tm-[0-9]{4}-[0-9]{2}-[0-9]{2}.*\.json$/.test(name))
    .map((name) => {
      const fullPath = join(dir, name);
      const stat = fs.statSync(fullPath);
      return { name, fullPath, mtimeMs: stat.mtimeMs };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
  for (const stale of files.slice(TIME_MACHINE_RETENTION)) {
    try { fs.unlinkSync(stale.fullPath); } catch {}
  }
}

function listTimeMachineSnapshots(dataDir) {
  const dir = getTimeMachineDir(dataDir);
  if (!fs.existsSync(dir)) {
    return { dir, retentionDays: TIME_MACHINE_RETENTION, snapshots: [] };
  }
  const snapshots = fs
    .readdirSync(dir)
    .filter((name) => /^tm-[0-9]{4}-[0-9]{2}-[0-9]{2}.*\.json$/.test(name))
    .map((name) => {
      const fullPath = join(dir, name);
      const stat = fs.statSync(fullPath);
      const id = name.replace(/\.json$/, '');
      let meta = {
        dateKey: id.slice(3, 13),
        createdAt: new Date(stat.mtimeMs).toISOString(),
        reason: 'daily-auto',
        cueCount: 0,
        aiChatCount: 0,
        timetableCount: 0,
      };
      try {
        const parsed = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
        if (parsed?.timeMachineMeta && typeof parsed.timeMachineMeta === 'object') {
          meta = { ...meta, ...parsed.timeMachineMeta };
        } else {
          meta.cueCount = countCuesFromRaw(parsed?.learningDbRaw);
          meta.aiChatCount = Array.isArray(parsed?.aiChatsData?.conversations) ? parsed.aiChatsData.conversations.length : 0;
        }
      } catch {}
      return {
        id,
        fileName: name,
        sizeBytes: stat.size,
        ...meta,
      };
    })
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return { dir, retentionDays: TIME_MACHINE_RETENTION, snapshots };
}

function createTimeMachineSnapshot(dataDir, reason = 'manual') {
  const dir = getTimeMachineDir(dataDir);
  ensurePrivateDirSync(dir);
  const now = new Date();
  const dateKey = localDateKey(now);
  const stamp = reason === 'daily-auto'
    ? `tm-${dateKey}`
    : `tm-${dateKey}-${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}-${reason}`;
  const archive = exportCompactTimeMachineArchive(dataDir, reason);
  const filePath = join(dir, `${stamp}.json`);
  const payload = JSON.stringify(archive);
  atomicWriteFileSync(filePath, payload, { mode: 0o600 });
  pruneTimeMachineSnapshots(dir);
  return {
    id: stamp,
    fileName: `${stamp}.json`,
    sizeBytes: Buffer.byteLength(payload, 'utf8'),
    ...archive.timeMachineMeta,
  };
}

function ensureDailyTimeMachineBackup(dataDir) {
  if (!dataDir) return { skipped: true, reason: 'no-data-dir' };
  const dir = getTimeMachineDir(dataDir);
  const todayFile = join(dir, `tm-${localDateKey()}.json`);
  if (fs.existsSync(todayFile)) {
    pruneTimeMachineSnapshots(dir);
    return { skipped: true, reason: 'already-exists' };
  }
  const created = createTimeMachineSnapshot(dataDir, 'daily-auto');
  return { skipped: false, snapshot: created };
}

function restoreTimeMachineSnapshot(dataDir, id, currentLearningRaw) {
  if (typeof id !== 'string' || !/^tm-[0-9]{4}-[0-9]{2}-[0-9]{2}[a-zA-Z0-9-]*$/.test(id)) {
    throw new Error('无效的时光机快照编号');
  }
  const filePath = join(getTimeMachineDir(dataDir), `${id}.json`);
  if (!fs.existsSync(filePath)) {
    throw new Error('找不到指定的时光机快照');
  }
  const preRestore = createTimeMachineSnapshot(dataDir, 'pre-restore');
  const archive = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  const restored = applyUnifiedImport(dataDir, archive, currentLearningRaw);
  return {
    restoredId: id,
    preRestoreId: preRestore.id,
    ...restored,
  };
}

module.exports = {
  BACKUP_FORMAT,
  EXTRA_SQLITE_STORES,
  TIME_MACHINE_RETENTION,
  snapshotSqliteConsistent,
  exportUnifiedBackup,
  previewUnifiedImport,
  applyUnifiedImport,
  listTimeMachineSnapshots,
  createTimeMachineSnapshot,
  ensureDailyTimeMachineBackup,
  restoreTimeMachineSnapshot,
  handleUnifiedStorage,
};
