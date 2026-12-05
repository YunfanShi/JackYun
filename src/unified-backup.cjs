'use strict';

const fs = require('node:fs');
const { join } = require('node:path');
const { openCueImages } = require('./cue-image-store.cjs');
const { openWorkspace } = require('./workspace-store.cjs');
const { openLearningDb } = require('./learning-db.cjs');
const { openModuleKv } = require('./module-runtime.cjs');

const BACKUP_FORMAT = 'jackyun-desktop-backup-v1';
const MAX_UNIFIED_REQUEST = 64 * 1024 * 1024;

function sendJson(response, status, data) {
  const body = JSON.stringify(data);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(body);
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
  const cueBackup = cueStore.backup();
  const snapshots = workspaceStore.list();
  const latestSnapshotRaw = snapshots.length ? workspaceStore.read(snapshots[0].id) : null;
  const learningDbRaw = learningDb.exportWorkspaceJson();
  const moduleData = collectModuleData(dataDir);
  return {
    format: BACKUP_FORMAT,
    createdAt: new Date().toISOString(),
    cueImages: cueBackup,
    learningSnapshotRaw: latestSnapshotRaw,
    learningDbRaw,
    moduleData,
  };
}

function normalizeArchive(archive) {
  if (!archive || typeof archive !== 'object') {
    throw new Error('备份文件格式无效');
  }
  if (archive.format === BACKUP_FORMAT) {
    return {
      sourceKind: 'unified',
      createdAt: archive.createdAt || null,
      cueImages: archive.cueImages && Array.isArray(archive.cueImages.images) ? archive.cueImages : null,
      learningSnapshotRaw: typeof archive.learningSnapshotRaw === 'string' ? archive.learningSnapshotRaw : null,
      learningDbRaw: typeof archive.learningDbRaw === 'string' ? archive.learningDbRaw : null,
      moduleData: archive.moduleData && typeof archive.moduleData === 'object' ? archive.moduleData : {},
    };
  }
  if (Array.isArray(archive.images)) {
    return {
      sourceKind: 'cue-images-only',
      createdAt: archive.exportedAt || null,
      cueImages: archive,
      learningSnapshotRaw: null,
      learningDbRaw: null,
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
      moduleData: {},
    };
  }
  throw new Error('无法识别的备份或导入文件格式');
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
      warnings.push('学习数据快照 JSON 无法解析，将在导入时跳过。');
    }
  }
  if (normalized.learningDbRaw) {
    try {
      const parsed = JSON.parse(normalized.learningDbRaw);
      if (Array.isArray(parsed.cues)) learningDbCueCount = parsed.cues.length;
      else warnings.push('SQL 索引数据缺少有效 cues 数组，将在导入时跳过。');
    } catch {
      warnings.push('SQL 索引数据 JSON 无法解析，将在导入时跳过。');
    }
  }
  const moduleSummary = Object.entries(normalized.moduleData).map(([id, items]) => ({
    id,
    keyCount: Array.isArray(items) ? items.length : 0,
  }));
  return {
    valid: true,
    sourceKind: normalized.sourceKind,
    createdAt: normalized.createdAt,
    cueImageCount,
    newCueImages,
    duplicateCueImages,
    hasLearningSnapshot: Boolean(normalized.learningSnapshotRaw),
    snapshotCueCount,
    hasLearningDb: Boolean(normalized.learningDbRaw),
    learningDbCueCount,
    moduleSummary,
    warnings,
  };
}

function applyUnifiedImport(dataDir, archive, currentLearningRaw) {
  const normalized = normalizeArchive(archive);
  const cueStore = openCueImages(dataDir);
  const workspaceStore = openWorkspace(dataDir);
  const learningDb = openLearningDb(dataDir);

  // Pre-flight validation BEFORE mutating any database so failed imports never leave half-restored state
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

  // Safety guard: before importing, save a non-destructive snapshot of current local learning data if provided
  let safetySnapshotId = null;
  if (typeof currentLearningRaw === 'string' && currentLearningRaw.trim()) {
    try {
      const saved = workspaceStore.save(currentLearningRaw);
      safetySnapshotId = saved.id;
    } catch {
      // Non-fatal if current browser data is empty or invalid
    }
  }

  let restoredImages = { added: 0, skipped: 0 };
  if (normalized.cueImages) {
    restoredImages = cueStore.restore(normalized.cueImages);
  }

  let importedSnapshot = null;
  if (normalized.learningSnapshotRaw) {
    importedSnapshot = workspaceStore.save(normalized.learningSnapshotRaw);
  }

  let restoredLearningDb = null;
  if (sqlSource) {
    restoredLearningDb = learningDb.syncFromWorkspaceJson(sqlSource);
  }

  let restoredModuleKeys = 0;
  for (const [moduleId, items] of Object.entries(normalized.moduleData)) {
    const kv = openModuleKv(dataDir, moduleId);
    for (const item of items) {
      kv.set(item.key, item.value);
      restoredModuleKeys += 1;
    }
  }

  return {
    sourceKind: normalized.sourceKind,
    safetySnapshotId,
    restoredImages,
    importedSnapshot,
    restoredLearningDb,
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

module.exports = {
  BACKUP_FORMAT,
  exportUnifiedBackup,
  previewUnifiedImport,
  applyUnifiedImport,
  handleUnifiedStorage,
};
