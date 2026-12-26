'use strict';

const VALID_WIN_ID = /^[a-z][a-z0-9_-]{1,48}$/;
const activeWindows = new Map();
let workspaceWindowSeq = 0;

function sendJson(response, status, data) {
  const body = JSON.stringify(data);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(body);
}

function readJsonBody(request, maxBytes = 64 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    request.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('请求体过大'));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8').trim();
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('无效的 JSON 请求'));
      }
    });
    request.on('error', reject);
  });
}

function sanitizeRelativePath(raw) {
  const s = String(raw || '/float/timetable').trim();
  if (!s.startsWith('/') || s.startsWith('//') || s.includes('\n') || s.includes('\r')) {
    return '/float/timetable';
  }
  return s.slice(0, 300);
}

function emitNativeWindowCommand(payload) {
  // Leading newline guarantees JACKYUN_DESKTOP_CMD always starts at column 0 for Tauri's line reader
  process.stdout.write(`\nJACKYUN_DESKTOP_CMD:${JSON.stringify(payload)}\n`);
}

function openFloatingWindow(opts = {}) {
  const id = String(opts.id || '').trim().toLowerCase();
  if (!VALID_WIN_ID.test(id) || id === 'main') {
    throw new Error('无效的悬浮窗标识');
  }
  const width = Math.max(id === 'float-timetable' ? 56 : 240, Math.min(1400, Math.round(Number(opts.width) || 360)));
  const height = Math.max(44, Math.min(900, Math.round(Number(opts.height) || 260)));
  const title = String(opts.title || 'JackYun Float').replace(/[\r\n]/g, ' ').slice(0, 80);
  const path = sanitizeRelativePath(opts.path);
  const alwaysOnTop = opts.alwaysOnTop !== false;
  const visibleOnAllWorkspaces = opts.visibleOnAllWorkspaces !== false;
  const resizable = opts.resizable !== false;
  const decorations = opts.decorations !== false;
  const transparent = opts.transparent === true;
  const position = typeof opts.position === 'string' ? opts.position : '';
  const action = opts.toggle ? 'toggle' : 'open';

  if (action === 'toggle' && activeWindows.has(id)) {
    activeWindows.delete(id);
  } else {
    activeWindows.set(id, {
      id,
      title,
      path,
      width,
      height,
      alwaysOnTop,
      visibleOnAllWorkspaces,
      decorations,
      transparent,
      position,
      openedAt: Date.now(),
    });
  }

  emitNativeWindowCommand({
    cmd: action,
    id,
    title,
    path,
    width,
    height,
    alwaysOnTop,
    visibleOnAllWorkspaces,
    resizable,
    decorations,
    transparent,
    ...(position ? { position } : {}),
  });

  return {
    id,
    action,
    open: activeWindows.has(id),
    windows: [...activeWindows.values()],
  };
}

function resizeFloatingWindow(idRaw, widthRaw, heightRaw) {
  const id = String(idRaw || '').trim().toLowerCase();
  if (!VALID_WIN_ID.test(id) || id === 'main') throw new Error('无效的悬浮窗标识');
  const width = Math.max(id === 'float-timetable' ? 56 : 240, Math.min(1400, Math.round(Number(widthRaw) || 720)));
  const height = Math.max(52, Math.min(900, Math.round(Number(heightRaw) || 68)));
  const existing = activeWindows.get(id);
  if (existing) activeWindows.set(id, { ...existing, width, height });
  emitNativeWindowCommand({ cmd: 'resize', id, width, height });
  return { id, width, height };
}

function closeFloatingWindow(idRaw) {
  const id = String(idRaw || '').trim().toLowerCase();
  if (!VALID_WIN_ID.test(id) || id === 'main') {
    throw new Error('无效的悬浮窗标识');
  }
  activeWindows.delete(id);
  emitNativeWindowCommand({ cmd: 'close', id });
  return { id, open: false, windows: [...activeWindows.values()] };
}

function focusMainWindow(path) {
  const payload = { cmd: 'focus_main' };
  if (typeof path === 'string' && path.startsWith('/') && !path.startsWith('//')) {
    payload.path = sanitizeRelativePath(path);
  }
  emitNativeWindowCommand(payload);
  return { ok: true };
}

function listFloatingWindows() {
  return [...activeWindows.values()];
}

const WINDOW_PRESETS = {
  timetable: {
    id: 'float-timetable',
    title: 'JackYun · 课表灵动岛',
    path: '/float/timetable',
    width: 396,
    height: 60,
    alwaysOnTop: true,
    visibleOnAllWorkspaces: true,
    resizable: false,
    decorations: false,
    transparent: true,
    position: 'top-center',
  },
  'focus-guard': {
    id: 'float-focus-guard',
    title: 'JackYun · 专注守护',
    path: '/float/focus-guard',
    width: 390,
    height: 300,
    alwaysOnTop: true,
    visibleOnAllWorkspaces: true,
    resizable: true,
  },
  pomodoro: {
    id: 'float-pomodoro',
    title: 'JackYun · 悬浮番茄钟',
    path: '/float/plugin?id=pomodoro-focus',
    width: 344,
    height: 400,
    alwaysOnTop: true,
    visibleOnAllWorkspaces: true,
    resizable: true,
  },
  'keep-awake': {
    id: 'float-keep-awake',
    title: 'JackYun · 防休眠',
    path: '/float/plugin?id=keep-awake',
    width: 340,
    height: 370,
    alwaysOnTop: true,
    visibleOnAllWorkspaces: true,
    resizable: true,
  },
  guide: {
    id: 'float-guide',
    title: 'JackYun · 快捷引导与权限',
    path: '/float/guide',
    width: 440,
    height: 540,
    alwaysOnTop: true,
    visibleOnAllWorkspaces: true,
    resizable: true,
  },
  'ai-studio': {
    id: 'win-ai-studio',
    title: 'JackYun AI',
    path: '/ai',
    width: 1280,
    height: 840,
    alwaysOnTop: false,
    visibleOnAllWorkspaces: false,
    resizable: true,
    decorations: true,
  },
  'ai-quick': {
    id: 'float-ai-quick',
    title: 'JackYun · AI 悬浮快问',
    path: '/float/ai-quick',
    width: 430,
    height: 600,
    alwaysOnTop: true,
    visibleOnAllWorkspaces: true,
    resizable: true,
    decorations: true,
  },
  'feynman-study': {
    id: 'win-feynman-study',
    title: 'JackYun · ChatGPT 分屏费曼复习',
    path: '/float/feynman',
    width: 480,
    height: 860,
    alwaysOnTop: false,
    visibleOnAllWorkspaces: false,
    resizable: true,
    decorations: true,
  },
};

function openPresetWindow(presetKey, options = {}) {
  const preset = WINDOW_PRESETS[presetKey];
  if (!preset) throw new Error(`未知的悬浮窗预设：${presetKey}`);
  const merged = { ...preset, ...options };
  if (options.query && typeof options.query === 'string') {
    const sep = merged.path.includes('?') ? '&' : '?';
    merged.path = `${merged.path}${sep}${options.query.replace(/^\?/, '')}`;
  }
  return openFloatingWindow(merged);
}

function openWorkspaceWindow(opts = {}) {
  workspaceWindowSeq += 1;
  const suffix = Date.now().toString(36).slice(-4);
  const id = `win-${workspaceWindowSeq}-${suffix}`;
  const path = sanitizeRelativePath(opts.path || '/dashboard');
  const title = String(opts.title || 'JackYun Desktop').replace(/[\r\n]/g, ' ').slice(0, 80);
  const width = Math.max(720, Math.min(1400, Math.round(Number(opts.width) || 1280)));
  const height = Math.max(520, Math.min(900, Math.round(Number(opts.height) || 840)));

  return openFloatingWindow({
    id,
    title,
    path,
    width,
    height,
    alwaysOnTop: false,
    visibleOnAllWorkspaces: false,
    resizable: true,
    decorations: true,
    transparent: false,
  });
}

function handleWindowsApi(request, response) {
  if (request.method === 'GET') {
    return sendJson(response, 200, {
      result: {
        nativeSupported: true,
        windows: listFloatingWindows(),
        presets: Object.keys(WINDOW_PRESETS),
      },
    });
  }
  if (request.method !== 'POST') {
    return sendJson(response, 405, { error: 'Method Not Allowed' });
  }
  void (async () => {
    try {
      const body = await readJsonBody(request);
      const action = String(body.action || 'list');
      if (action === 'list') {
        return sendJson(response, 200, { result: { nativeSupported: true, windows: listFloatingWindows() } });
      }
      if (action === 'new-window') {
        const res = openWorkspaceWindow(body);
        return sendJson(response, 200, { result: res });
      }
      if (action === 'open' || action === 'toggle') {
        if (body.preset && WINDOW_PRESETS[body.preset]) {
          const res = openPresetWindow(body.preset, {
            toggle: action === 'toggle',
            query: typeof body.query === 'string' ? body.query : undefined,
          });
          return sendJson(response, 200, { result: res });
        }
        const res = openFloatingWindow({ ...body, toggle: action === 'toggle' });
        return sendJson(response, 200, { result: res });
      }
      if (action === 'resize') {
        const res = resizeFloatingWindow(body.id, body.width, body.height);
        return sendJson(response, 200, { result: res });
      }
      if (action === 'ghost') {
        const id = String(body.id || 'float-timetable').trim().toLowerCase();
        if (!VALID_WIN_ID.test(id)) {
          return sendJson(response, 400, { error: '无效的悬浮窗标识' });
        }
        const enabled = Boolean(body.enabled);
        emitNativeWindowCommand({ cmd: 'ghost', id, enabled });
        return sendJson(response, 200, { result: { ok: true, id, enabled } });
      }
      if (action === 'close') {
        const res = closeFloatingWindow(body.id);
        return sendJson(response, 200, { result: res });
      }
      if (action === 'focus-main') {
        const res = focusMainWindow(body.path);
        return sendJson(response, 200, { result: res });
      }
      if (action === 'open-plugin') {
        const pluginId = String(body.pluginId || '').trim().toLowerCase();
        if (!/^[a-z][a-z0-9-]{1,48}$/.test(pluginId)) {
          return sendJson(response, 400, { error: '无效的插件 ID' });
        }
        const res = openFloatingWindow({
          id: `float-plugin-${pluginId}`,
          title: body.title ? `JackYun · ${body.title}` : `JackYun · ${pluginId}`,
          path: `/float/plugin?id=${encodeURIComponent(pluginId)}`,
          width: Number(body.width) || 340,
          height: Number(body.height) || 300,
          toggle: Boolean(body.toggle),
          alwaysOnTop: true,
          visibleOnAllWorkspaces: true,
        });
        return sendJson(response, 200, { result: res });
      }
      return sendJson(response, 400, { error: `不支持的窗口操作：${action}` });
    } catch (error) {
      return sendJson(response, 400, {
        error: error instanceof Error ? error.message : '窗口控制失败',
      });
    }
  })();
}

module.exports = {
  handleWindowsApi,
  openFloatingWindow,
  openWorkspaceWindow,
  closeFloatingWindow,
  openPresetWindow,
  focusMainWindow,
  listFloatingWindows,
  WINDOW_PRESETS,
  emitWindowCommand: emitNativeWindowCommand,
};
