'use strict';

const { openLearningDb } = require('./learning-db.cjs');
const { openFocusDb } = require('./focus-db.cjs');
const { parseScheduleTimetable } = require('./focus-api.cjs');

const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { atomicWriteFileSync, ensurePrivateDirSync } = require('./safe-fs.cjs');

function checkpointSourceSwitch(dataDir) {
  const { exportUnifiedBackup } = require('./unified-backup.cjs');
  const directory = join(dataDir, 'backups');
  ensurePrivateDirSync(directory);
  const path = join(directory, `pre-source-switch-${randomUUID()}.json`);
  const raw = JSON.stringify(exportUnifiedBackup(dataDir));
  atomicWriteFileSync(path, raw);
  if (readFileSync(path, 'utf8') !== raw) throw new Error('数据源切换前的备份读回校验失败');
}

const MAX_SQL_REQUEST = 512 * 1024 * 1024;

function mirrorScheduleTimetableToFocus(dataDir, rawWorkspaceJson) {
  try {
    const parsed = typeof rawWorkspaceJson === 'string' ? JSON.parse(rawWorkspaceJson) : rawWorkspaceJson;
    const scheduleTimetable = parsed?.timetable;
    if (!scheduleTimetable || !Array.isArray(scheduleTimetable.courses) || scheduleTimetable.courses.length === 0) {
      return;
    }
    const fdb = openFocusDb(dataDir);
    const converted = parseScheduleTimetable(scheduleTimetable, fdb.listTimetable());
    if (converted.length > 0) {
      fdb.replaceTimetable(converted);
    }
  } catch {
    // Non-fatal: never block learning.sqlite persistence
  }
}

function sendJson(response, status, data) {
  const body = JSON.stringify(data);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(body);
}

function handleSqlApi(request, response) {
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
    if (bytes > MAX_SQL_REQUEST) {
      tooLarge = true;
      chunks = [];
      return;
    }
    if (!tooLarge) chunks.push(chunk);
  });
  request.on('end', () => {
    if (tooLarge) return sendJson(response, 413, { error: '请求体超过 512 MB 限制' });
    try {
      const dataDir = process.env.JACKYUN_DESKTOP_DATA_DIR;
      if (!dataDir) return sendJson(response, 500, { error: '桌面数据目录未初始化' });
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const db = openLearningDb(dataDir);
      let result;
      switch (body.action) {
        case 'sync':
          result = db.syncFromWorkspaceJson(body.raw, {
            allowEmpty: Boolean(body.allowEmpty),
            expectedSourceHash: typeof body.expectedSourceHash === 'string'
              ? body.expectedSourceHash
              : (typeof body.baseSourceHash === 'string' ? body.baseSourceHash : undefined),
            requireVersion: !body.force,
            force: Boolean(body.force),
          });
          mirrorScheduleTimetableToFocus(dataDir, body.raw);
          break;
        case 'migrate':
          result = db.migrateFromBrowserJson(body.raw, { allowEmpty: Boolean(body.allowEmpty) });
          mirrorScheduleTimetableToFocus(dataDir, body.raw);
          break;
        case 'set-primary': {
          const status = db.getMigrationStatus();
          if (body.mode === 'sqlite-primary' && status.mode !== body.mode && status.verified && status.integrityOk) {
            checkpointSourceSwitch(dataDir);
          }
          if (body.mode === 'sqlite-primary' && !status.integrityOk) throw new Error('SQLite 完整性校验失败');
          result = db.setPrimarySource(body.mode);
          break;
        }
        case 'migration-status':
          result = db.getMigrationStatus();
          break;
        case 'cue-get':
          result = db.getCue(body.id);
          break;
        case 'cue-create':
          result = db.createCue(body.cue, { allowExisting: Boolean(body.allowExisting) });
          break;
        case 'cue-update':
          result = db.updateCue(body.id, body.patch);
          break;
        case 'cue-review':
          result = db.recordCueReview(body.review, body.operationId);
          break;
        case 'cue-reviews-list':
          result = db.listCueReviews(body.cueId, body.limit);
          break;
        case 'query':
          result = db.queryCues({
            subject: body.subject,
            query: body.query,
            status: body.status,
            dueOnly: Boolean(body.dueOnly),
            today: body.today,
            limit: body.limit,
            offset: body.offset,
          });
          break;
        case 'task-create':
          result = db.createManualTasks(body.tasks || (body.task ? [body.task] : []), body.operationId);
          break;
        case 'task-batch-from-courses':
          result = db.createTasksFromCheckedCourses({
            date: body.date,
            scopeBucket: body.scopeBucket,
            items: body.items,
          });
          break;
        case 'task-merge-similar':
          result = db.mergeSimilarTasks(body.date);
          break;
        case 'trash-list':
          result = db.listTrash({ includeSnapshots: Boolean(body.includeSnapshots) });
          break;
        case 'trash-restore':
          result = db.restoreTrashItem(body.id);
          break;
        case 'trash-empty':
          result = db.emptyTrash();
          break;
        case 'cue-find-similar':
          result = db.findSimilarCues(body.prompt, body.subjectName, body.excludeId, body.threshold, body.limit);
          break;
        case 'cue-fts-search':
          result = db.searchCuesFts(body.query, { subject: body.subject, limit: body.limit });
          break;
        case 'incremental-changes':
          result = db.getIncrementalChanges(body.since);
          break;
        case 'task-smart-parse':
          result = db.smartParseTask(body.text, body.date);
          break;
        case 'task-update':
          result = db.updateManualTask(body.id, body.patch, body.operationId);
          break;
        case 'task-subtask':
          result = db.manageTaskSubtask({
            taskId: body.taskId || body.id,
            subAction: body.subAction,
            subtaskId: body.subtaskId,
            title: body.title,
            done: body.done,
            orderedIds: body.orderedIds,
          });
          break;
        case 'task-log-focus':
          result = db.logTaskFocus(body.id, {
            minutes: body.minutes,
            completedPomodoro: Boolean(body.completedPomodoro),
            markDone: Boolean(body.markDone),
            returnToTodo: body.returnToTodo === true,
          });
          break;
        case 'task-reorder':
          result = db.reorderManualTasks(body.orderedIds);
          break;
        case 'task-split':
          result = db.splitManualTask(body.id, body.subtasks);
          break;
        case 'task-delete':
          result = db.deleteManualTask(body.id, body.operationId);
          break;
        case 'task-day-plan-save':
          result = db.saveDailyTaskPlan(body.date, body.plan);
          break;
        case 'task-reminder-state':
          result = db.getTaskReminderState({ date: body.date });
          break;
        case 'task-planner-state':
          result = db.getTaskPlannerState({ date: body.date });
          break;
        case 'task-list':
          result = db.listManualTasks({
            date: body.date,
            scopeBucket: body.scopeBucket,
            status: body.status,
            courseId: body.courseId,
            subject: body.subject,
            tag: body.tag,
            query: body.query,
            limit: body.limit,
          });
          break;
        case 'exam-track-list':
          result = db.listExamTracks({ includeArchived: Boolean(body.includeArchived) });
          break;
        case 'exam-track-upsert':
          result = db.upsertExamTrack(body.track || body);
          break;
        case 'exam-track-bump-papers':
          result = db.bumpExamTrackPapers(body.id, body.delta ?? 1);
          break;
        case 'exam-track-delete':
          result = db.deleteExamTrack(body.id);
          break;
        case 'stats':
          result = db.getStats();
          break;
        case 'cue-learning-analytics':
          result = db.getCueLearningAnalytics({ mode:body.mode, budget:body.budget, subject:body.subject, unit:body.unit });
          break;
        case 'insights':
          result = db.getStudyInsights();
          break;
        case 'export-json':
          result = db.exportWorkspaceJson();
          break;
        case 'export-snapshot':
          result = db.exportWorkspaceSnapshot();
          break;
        default:
          return sendJson(response, 400, { error: '不支持的 SQL 数据操作' });
      }
      return sendJson(response, 200, { result });
    } catch (error) {
      if (error && typeof error === 'object' && error.code === 'SYNC_CONFLICT') {
        return sendJson(response, 409, {
          error: error.message || '同步版本冲突',
          code: 'SYNC_CONFLICT',
          currentSourceHash: error.currentSourceHash || '',
          expectedSourceHash: error.expectedSourceHash || '',
        });
      }
      return sendJson(response, 400, {
        error: error instanceof Error ? error.message : 'SQL 操作失败',
      });
    }
  });
}

module.exports = { handleSqlApi };
