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

function collectExtraSqliteDbs(dataDir) {
  const out = {};
  for (const filename of EXTRA_SQLITE_STORES) {
    const srcPath = join(dataDir, filename);
    if (!fs.existsSync(srcPath)) continue;
    const tmpPath = join(os.tmpdir(), `jy-bak-${process.pid}-${Date.now()}-${filename}`);
    let db = null;
    try {
      db = new DatabaseSync(srcPath, { readOnly: true });
      const escaped = tmpPath.replace(/'/g, "''");
      db.exec(`VACUUM INTO '${escaped}'`);
      out[filename] = fs.readFileSync(tmpPath).toString('base64');
    } catch {
      try { out[filename] = fs.readFileSync(srcPath).toString('base64'); } catch {}
    } finally {
      try { db?.close(); } catch {}
      try { fs.unlinkSync(tmpPath); } catch {}
    }
  }
  return out;
}

function restoreExtraSqliteDbs(dataDir, extraMap) {
  if (!extraMap || typeof extraMap !== 'object') return 0;
  let restored = 0;
  for (const filename of EXTRA_SQLITE_STORES) {
    const b64 = extraMap[filename];
    if (typeof b64 !== 'string' || !b64.trim()) continue;
    const buf = Buffer.from(b64, 'base64');
    if (buf.length < 16 || buf.subarray(0, 15).toString('utf8') !== 'SQLite format 3') continue;
    const dstPath = join(dataDir, filename);
    ensurePrivateDirSync(dataDir);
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
  return {
    format: BACKUP_FORMAT,
    createdAt: new Date().toISOString(),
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

function applyUnifiedImport(dataDir, archive, currentLearningRaw) {
  const normalized = normalizeArchive(archive);
  const cueStore = openCueImages(dataDir);
  const workspaceStore = openWorkspace(dataDir);
  const learningDb = openLearningDb(dataDir);

  const inboxRecords = normalized.companionInbox === undefined ? undefined : validateInbox(normalized.companionInbox);

  // Full upfront pre-check BEFORE mutating any store
  const sqlSource = normalized.learningDbRaw || normalized.learningSnapshotRaw;
  if (sqlSource) {
    learningDb.validateWorkspacePayload(sqlSource);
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

  // Create full pre-restore unified safety snapshot across all stores BEFORE writing
  const { snapshot: preRestoreSnapshot, snapshotPath: preRestoreSnapshotPath } = savePreRestoreUnifiedSnapshot(dataDir);

  let safetySnapshotId = null;
  if (typeof currentLearningRaw === 'string' && currentLearningRaw.trim()) {
    try {
      const saved = workspaceStore.save(currentLearningRaw);
      safetySnapshotId = saved.id;
    } catch {
      // Non-fatal
    }
  }

  const completedSteps = [];
  let currentStep = 'init';
  let restoredImages = { added: 0, skipped: 0 };
  let importedSnapshot = null;
  let restoredLearningDb = null;
  let restoredFocus = null;
  let restoredAiChats = null;
  let restoredModuleKeys = 0;

  try {
    if (normalized.cueImages) {
      currentStep = 'cueImages';
      restoredImages = cueStore.restore(normalized.cueImages);
      completedSteps.push('cueImages');
    }

    if (normalized.learningSnapshotRaw) {
      currentStep = 'learningSnapshot';
      importedSnapshot = workspaceStore.save(normalized.learningSnapshotRaw);
      completedSteps.push('learningSnapshot');
    }

    if (sqlSource) {
      currentStep = 'learningDb';
      restoredLearningDb = learningDb.syncFromWorkspaceJson(sqlSource, { replaceTasks: true });
      completedSteps.push('learningDb');
    }

    if (normalized.focusData) {
      currentStep = 'focusData';
      const focusDb = openFocusDb(dataDir);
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

    if (normalized.aiChatsData && Array.isArray(normalized.aiChatsData.conversations)) {
      currentStep = 'aiChats';
      const aiDb = openAiChatDb(dataDir);
      restoredAiChats = aiDb.importAllJson(normalized.aiChatsData, { createBackup: true, backupLabel: 'pre-unified-restore' });
      completedSteps.push('aiChats');
    }

    if (Object.keys(normalized.moduleData).length > 0) {
      currentStep = 'moduleData';
      for (const [moduleId, items] of Object.entries(normalized.moduleData)) {
        const kv = openModuleKv(dataDir, moduleId);
        for (const item of items) {
          kv.set(item.key, item.value);
          restoredModuleKeys += 1;
        }
      }
      completedSteps.push('moduleData');
    }
    if (inboxRecords !== undefined) {
      currentStep = 'companionInbox';
      replaceInbox(dataDir, inboxRecords);
      completedSteps.push('companionInbox');
    }
    const offlineStudyPayload = normalized.offlineStudyData || (archive.offlineStudyData && typeof archive.offlineStudyData === 'object' ? archive.offlineStudyData : null);
    if (offlineStudyPayload) {
      const dir = join(dataDir, 'offline-study');
      ensurePrivateDirSync(dir);
      for (const [name, payload] of Object.entries(offlineStudyPayload)) {
        if (/^[a-z0-9-]+\.json$/.test(name)) {
          atomicWriteFileSync(join(dir, name), JSON.stringify(payload, null, 2), { encoding: 'utf8' });
        }
      }
      completedSteps.push('offlineStudyData');
    }
    if (normalized.extraSqliteDbs) {
      currentStep = 'extraSqliteDbs';
      const restoredExtra = restoreExtraSqliteDbs(dataDir, normalized.extraSqliteDbs);
      if (restoredExtra > 0) completedSteps.push('extraSqliteDbs');
    }
  } catch (err) {
    const rollbackNotes = [];
    if (completedSteps.includes('companionInbox')) {
      try {
        replaceInbox(dataDir, preRestoreSnapshot.companionInbox);
        rollbackNotes.push('companionInbox:已回滚');
      } catch {
        rollbackNotes.push('companionInbox:回滚失败');
      }
    }
    if (completedSteps.includes('learningDb') && preRestoreSnapshot.learningDbRaw) {
      try {
        learningDb.syncFromWorkspaceJson(preRestoreSnapshot.learningDbRaw, { allowEmpty: true, replaceTasks: true });
        rollbackNotes.push('learningDb:已回滚');
      } catch {
        rollbackNotes.push('learningDb:回滚失败');
      }
    }
    if (completedSteps.includes('focusData') && preRestoreSnapshot.focusData) {
      try {
        const focusDb = openFocusDb(dataDir);
        if (Array.isArray(preRestoreSnapshot.focusData.timetable)) {
          focusDb.replaceTimetable(preRestoreSnapshot.focusData.timetable);
        }
        rollbackNotes.push('focusData:已回滚');
      } catch {
        rollbackNotes.push('focusData:回滚失败');
      }
    }
    const baseMsg = err instanceof Error ? err.message : String(err);
    const writtenList = completedSteps.length > 0 ? completedSteps.join(', ') : '无';
    const rbSummary = rollbackNotes.length > 0 ? `；自动回滚结果：${rollbackNotes.join(', ')}` : '';
    throw new Error(
      `统一恢复在步骤 [${currentStep}] 失败：${baseMsg}。此前已写入步骤：[${writtenList}]${rbSummary}。完整恢复前快照已保存于：${preRestoreSnapshotPath}`,
    );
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
  TIME_MACHINE_RETENTION,
  exportUnifiedBackup,
  previewUnifiedImport,
  applyUnifiedImport,
  listTimeMachineSnapshots,
  createTimeMachineSnapshot,
  ensureDailyTimeMachineBackup,
  restoreTimeMachineSnapshot,
  handleUnifiedStorage,
};
