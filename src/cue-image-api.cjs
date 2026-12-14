'use strict';
const { openCueImages } = require('./cue-image-store.cjs');
const { openWorkspace } = require('./workspace-store.cjs');
const MAX_REQUEST = 2 * 1024 * 1024 * 1024; // 2 GB local desktop image backup limit
let store, workspace;
function send(response, status, data) {
  const body = JSON.stringify(data);
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  response.end(body);
}
function handleCueImages(request, response) {
  if (request.method !== 'POST' || !(request.headers['content-type'] || '').toLowerCase().startsWith('application/json')) return send(response, 400, { error: '请求格式无效' });
  let bytes = 0, chunks = [], tooLarge = false;
  request.on('data', (chunk) => {
    bytes += chunk.length;
    if (bytes > MAX_REQUEST) { tooLarge = true; chunks = []; return; }
    if (!tooLarge) chunks.push(chunk);
  });
  request.on('end', () => {
    if (tooLarge) return send(response, 413, { error: '请求超过 2 GB 上限' });
    try {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      let result;
      if (typeof body.action === 'string' && body.action.startsWith('workspace-')) workspace ||= openWorkspace(process.env.JACKYUN_DESKTOP_DATA_DIR);
      else store ||= openCueImages(process.env.JACKYUN_DESKTOP_DATA_DIR);
      switch (body.action) {
        case 'workspace-save': result = workspace.save(body.raw); break;
        case 'workspace-list': result = workspace.list(); break;
        case 'workspace-read': result = workspace.read(body.id); break;
        case 'workspace-subjects': result = workspace.subjects(body.id); break;
        case 'list': result = store.list(body.cueId); break;
        case 'add': result = store.add(body.cueId, body.dataUrl, { id: body.id, role: body.role, caption: body.caption, dedupeByContent: Boolean(body.dedupeByContent) }); break;
        case 'update-meta': result = store.updateMeta(body.cueId, body.id, { role: body.role, caption: body.caption }); break;
        case 'remove': result = { removed: store.remove(body.cueId, body.id) }; break;
        case 'backup': result = store.backup(); break;
        case 'restore': result = store.restore(body.archive); break;
        default: return send(response, 400, { error: '不支持的操作' });
      }
      if (body.action === 'backup' && Buffer.byteLength(JSON.stringify(result)) > MAX_REQUEST) return send(response, 413, { error: '图片备份超过 2 GB 上限' });
      return send(response, 200, { result });
    } catch (error) { return send(response, 400, { error: error instanceof Error ? error.message : '图片处理失败' }); }
  });
}
module.exports = { handleCueImages };
