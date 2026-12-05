'use strict';

const { openLearningDb } = require('./learning-db.cjs');

const MAX_SQL_REQUEST = 16 * 1024 * 1024;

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
    if (tooLarge) return sendJson(response, 413, { error: '请求体超过 16 MB 限制' });
    try {
      const dataDir = process.env.JACKYUN_DESKTOP_DATA_DIR;
      if (!dataDir) return sendJson(response, 500, { error: '桌面数据目录未初始化' });
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const db = openLearningDb(dataDir);
      let result;
      switch (body.action) {
        case 'sync':
          result = db.syncFromWorkspaceJson(body.raw, { allowEmpty: Boolean(body.allowEmpty) });
          break;
        case 'migrate':
          result = db.migrateFromBrowserJson(body.raw, { allowEmpty: Boolean(body.allowEmpty) });
          break;
        case 'set-primary':
          result = db.setPrimarySource(body.mode);
          break;
        case 'migration-status':
          result = db.getMigrationStatus();
          break;
        case 'cue-create':
          result = db.createCue(body.cue);
          break;
        case 'cue-update':
          result = db.updateCue(body.id, body.patch);
          break;
        case 'cue-review':
          result = db.recordCueReview(body.review);
          break;
        case 'cue-reviews-list':
          result = db.listCueReviews(body.cueId, body.limit);
          break;
        case 'query':
          result = db.queryCues({
            subject: body.subject,
            query: body.query,
            status: body.status,
            limit: body.limit,
            offset: body.offset,
          });
          break;
        case 'stats':
          result = db.getStats();
          break;
        case 'export-json':
          result = db.exportWorkspaceJson();
          break;
        default:
          return sendJson(response, 400, { error: '不支持的 SQL 数据操作' });
      }
      return sendJson(response, 200, { result });
    } catch (error) {
      return sendJson(response, 400, {
        error: error instanceof Error ? error.message : 'SQL 操作失败',
      });
    }
  });
}

module.exports = { handleSqlApi };
