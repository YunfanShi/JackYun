'use strict';

const crypto = require('node:crypto');
const http = require('node:http');
const { execFile } = require('node:child_process');
const { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } = require('node:fs');
const { readdir: readdirAsync, stat: statAsync } = require('node:fs/promises');
const { homedir } = require('node:os');
const { basename, extname, join, resolve } = require('node:path');
const { atomicWriteFileSync, ensurePrivateDirSync } = require('./safe-fs.cjs');

// Grounded Google OAuth 2.0 & Drive API v3 endpoints (matching JackYun Scanner Swift engine)
const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const GOOGLE_DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive';
const GOOGLE_DRIVE_FILES_ENDPOINT = 'https://www.googleapis.com/drive/v3/files';
const GOOGLE_DRIVE_UPLOAD_ENDPOINT = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink';

const DEFAULT_PRESETS = [
  {
    id: 'preset-math',
    name: '数学试卷',
    hotkeyIndex: 1,
    sfSymbol: 'function',
    kind: 'google_drive_desktop',
    driveFolderPath: 'JackYun/数学试卷',
    driveFolderID: '',
    localFolderPath: '',
  },
  {
    id: 'preset-physics',
    name: '物理试卷',
    hotkeyIndex: 2,
    sfSymbol: 'atom',
    kind: 'google_drive_desktop',
    driveFolderPath: 'JackYun/物理试卷',
    driveFolderID: '',
    localFolderPath: '',
  },
  {
    id: 'preset-cs',
    name: 'CS 资料',
    hotkeyIndex: 3,
    sfSymbol: 'cpu',
    kind: 'google_drive_desktop',
    driveFolderPath: 'JackYun/CS资料',
    driveFolderID: '',
    localFolderPath: '',
  },
  {
    id: 'preset-mistakes',
    name: '错题归档',
    hotkeyIndex: 4,
    sfSymbol: 'bookmark',
    kind: 'google_drive_desktop',
    driveFolderPath: 'JackYun/错题归档',
    driveFolderID: '',
    localFolderPath: '',
  },
];

function getSharedScannerConfigDir() {
  if (process.env.JACKYUN_SCANNER_CONFIG_DIR) {
    return resolve(process.env.JACKYUN_SCANNER_CONFIG_DIR);
  }
  return join(homedir(), 'Library', 'Application Support', 'JackYunScanner');
}

function defaultConfig() {
  return {
    autoUploadAfterExport: true,
    preferredKind: 'google_drive_desktop',
    oauthClientID: '',
    oauthClientSecret: '',
    accessToken: '',
    refreshToken: '',
    tokenExpiresAt: null,
    accountEmail: '',
    customDriveMountRoot: '',
    activePresetID: 'preset-math',
    presets: DEFAULT_PRESETS.map((p) => ({ ...p })),
  };
}

function loadRawDriveConfig() {
  const dir = getSharedScannerConfigDir();
  const cfgPath = join(dir, 'google-drive-config.json');
  try {
    const parsed = JSON.parse(readFileSync(cfgPath, 'utf8'));
    const base = defaultConfig();
    const presets = Array.isArray(parsed.presets) && parsed.presets.length > 0 ? parsed.presets : base.presets;
    return {
      ...base,
      ...parsed,
      presets,
      activePresetID: presets.some((p) => p.id === parsed.activePresetID) ? parsed.activePresetID : presets[0].id,
    };
  } catch {
    return defaultConfig();
  }
}

function saveRawDriveConfig(cfg) {
  const dir = getSharedScannerConfigDir();
  ensurePrivateDirSync(dir);
  const cfgPath = join(dir, 'google-drive-config.json');
  atomicWriteFileSync(cfgPath, JSON.stringify(cfg, null, 2), { encoding: 'utf8', mode: 0o600 });
  return cfg;
}

function sanitizeConfigForClient(cfg) {
  return {
    autoUploadAfterExport: Boolean(cfg.autoUploadAfterExport),
    preferredKind: cfg.preferredKind || 'google_drive_desktop',
    oauthClientID: cfg.oauthClientID || '',
    hasClientSecret: Boolean((cfg.oauthClientSecret || '').trim()),
    isOAuthConnected: Boolean((cfg.refreshToken || '').trim() || (cfg.accessToken || '').trim()),
    accountEmail: cfg.accountEmail || '',
    customDriveMountRoot: cfg.customDriveMountRoot || '',
    activePresetID: cfg.activePresetID || (cfg.presets[0] && cfg.presets[0].id) || 'preset-math',
    presets: Array.isArray(cfg.presets) ? cfg.presets : DEFAULT_PRESETS,
  };
}

function loadHistory(limit = 40) {
  const dir = getSharedScannerConfigDir();
  const histPath = join(dir, 'export-history.json');
  try {
    const parsed = JSON.parse(readFileSync(histPath, 'utf8'));
    return Array.isArray(parsed) ? parsed.slice(0, limit) : [];
  } catch {
    return [];
  }
}

function appendHistory(record) {
  const dir = getSharedScannerConfigDir();
  ensurePrivateDirSync(dir);
  const histPath = join(dir, 'export-history.json');
  const list = loadHistory(80);
  list.unshift(record);
  atomicWriteFileSync(histPath, JSON.stringify(list.slice(0, 80), null, 2), { encoding: 'utf8' });
  return record;
}

const DRIVE_ROOTS_CACHE_TTL_MS = 30_000;
const driveRootsCache = {
  roots: null,
  fetchedAt: 0,
  inFlight: null,
};

function detectMountedGoogleDriveRoots(homeDir = homedir()) {
  const isDefaultHome = homeDir === homedir();
  if (isDefaultHome && driveRootsCache.roots && Date.now() - driveRootsCache.fetchedAt < DRIVE_ROOTS_CACHE_TTL_MS) {
    return driveRootsCache.roots.slice();
  }
  const found = [];
  const cloudStorage = join(homeDir, 'Library', 'CloudStorage');
  try {
    const entries = readdirSync(cloudStorage, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory() || !entry.name.toLowerCase().startsWith('googledrive')) continue;
      const base = join(cloudStorage, entry.name);
      let matchedChild = false;
      for (const candidate of ['My Drive', '我的云端硬盘']) {
        const sub = join(base, candidate);
        try {
          if (statSync(sub).isDirectory()) {
            found.push(sub);
            matchedChild = true;
          }
        } catch {}
      }
      if (!matchedChild) found.push(base);
    }
  } catch {}

  for (const rel of ['Google Drive/My Drive', 'Google Drive']) {
    const legacy = join(homeDir, rel);
    try {
      if (statSync(legacy).isDirectory() && !found.includes(legacy)) {
        found.push(legacy);
      }
    } catch {}
  }
  if (isDefaultHome) {
    driveRootsCache.roots = found.slice();
    driveRootsCache.fetchedAt = Date.now();
  }
  return found;
}

async function detectMountedGoogleDriveRootsAsync(homeDir = homedir()) {
  const found = [];
  const cloudStorage = join(homeDir, 'Library', 'CloudStorage');
  try {
    const entries = await readdirAsync(cloudStorage, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory() || !entry.name.toLowerCase().startsWith('googledrive')) continue;
      const base = join(cloudStorage, entry.name);
      let matchedChild = false;
      for (const candidate of ['My Drive', '我的云端硬盘']) {
        const sub = join(base, candidate);
        try {
          if ((await statAsync(sub)).isDirectory()) {
            found.push(sub);
            matchedChild = true;
          }
        } catch {}
      }
      if (!matchedChild) found.push(base);
    }
  } catch {}

  for (const rel of ['Google Drive/My Drive', 'Google Drive']) {
    const legacy = join(homeDir, rel);
    try {
      if ((await statAsync(legacy)).isDirectory() && !found.includes(legacy)) {
        found.push(legacy);
      }
    } catch {}
  }
  return found;
}

function refreshMountedGoogleDriveRootsInBackground() {
  if (driveRootsCache.inFlight) return driveRootsCache.inFlight;
  driveRootsCache.inFlight = detectMountedGoogleDriveRootsAsync(homedir())
    .then((roots) => {
      driveRootsCache.roots = roots.slice();
      driveRootsCache.fetchedAt = Date.now();
      return roots;
    })
    .catch(() => driveRootsCache.roots || [])
    .finally(() => {
      driveRootsCache.inFlight = null;
    });
  return driveRootsCache.inFlight;
}

async function getCachedMountedGoogleDriveRoots(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && driveRootsCache.roots) {
    if (now - driveRootsCache.fetchedAt >= DRIVE_ROOTS_CACHE_TTL_MS) {
      void refreshMountedGoogleDriveRootsInBackground();
    }
    return driveRootsCache.roots.slice();
  }
  const roots = await refreshMountedGoogleDriveRootsInBackground();
  return roots.slice();
}

function expandHome(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (s === '~') return homedir();
  if (s.startsWith('~/')) return join(homedir(), s.slice(2));
  return s;
}

function sanitizeRelPath(raw) {
  return String(raw || '')
    .split('/')
    .map((s) => s.trim())
    .filter((s) => s && s !== '.' && s !== '..')
    .join('/');
}

function resolveLocalDestination(preset, cfg) {
  if (preset.kind === 'local_folder') {
    const explicit = expandHome(preset.localFolderPath);
    if (explicit) return explicit;
    const rel = sanitizeRelPath(preset.driveFolderPath || preset.name || 'JackYun');
    return join(homedir(), 'Documents', rel);
  }
  if (preset.kind === 'google_drive_desktop') {
    const explicit = expandHome(preset.localFolderPath);
    if (explicit) return explicit;
    const customRoot = expandHome(cfg.customDriveMountRoot);
    const root = customRoot || detectMountedGoogleDriveRoots()[0] || '';
    if (!root) return null;
    const rel = sanitizeRelPath(preset.driveFolderPath);
    return rel ? join(root, rel) : root;
  }
  return null;
}

function uniqueDestPath(dir, fileName) {
  const ext = extname(fileName);
  const base = ext ? fileName.slice(0, -ext.length) : fileName;
  let candidate = join(dir, fileName);
  let i = 2;
  while (existsSync(candidate)) {
    candidate = join(dir, `${base}_${i}${ext}`);
    i += 1;
  }
  return candidate;
}

function base64Url(buf) {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function postForm(url, params) {
  const body = new URLSearchParams(params).toString();
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  return res.json().catch(() => ({}));
}

async function ensureValidAccessToken(cfg) {
  const expMs = cfg.tokenExpiresAt ? Date.parse(cfg.tokenExpiresAt) : 0;
  if (cfg.accessToken && expMs > Date.now() + 60_000) {
    return cfg.accessToken;
  }
  if (!cfg.refreshToken || !cfg.oauthClientID) {
    if (cfg.accessToken) return cfg.accessToken;
    throw new Error('尚未授权 Google Drive 账号，请先完成 OAuth 连接');
  }
  const params = {
    client_id: cfg.oauthClientID,
    refresh_token: cfg.refreshToken,
    grant_type: 'refresh_token',
  };
  if (cfg.oauthClientSecret) params.client_secret = cfg.oauthClientSecret;
  const json = await postForm(GOOGLE_TOKEN_ENDPOINT, params);
  if (!json.access_token) {
    throw new Error(`Google OAuth 令牌刷新失败：${json.error_description || json.error || '未知错误'}`);
  }
  cfg.accessToken = json.access_token;
  cfg.tokenExpiresAt = new Date(Date.now() + Math.max(60, (Number(json.expires_in) || 3500) - 90) * 1000).toISOString();
  saveRawDriveConfig(cfg);
  return cfg.accessToken;
}

async function findDriveFolder(name, parentId, accessToken) {
  const escaped = name.replace(/'/g, "\\'");
  const q = `mimeType='application/vnd.google-apps.folder' and name='${escaped}' and '${parentId}' in parents and trashed=false`;
  const u = `${GOOGLE_DRIVE_FILES_ENDPOINT}?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=1`;
  const res = await fetch(u, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!res.ok) throw new Error(`Google Drive 查询目录失败 (HTTP ${res.status})`);
  const data = await res.json();
  return data?.files?.[0]?.id || null;
}

async function createDriveFolder(name, parentId, accessToken) {
  const res = await fetch(`${GOOGLE_DRIVE_FILES_ENDPOINT}?fields=id`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json; charset=utf-8',
    },
    body: JSON.stringify({
      name,
      mimeType: 'application/vnd.google-apps.folder',
      parents: [parentId],
    }),
  });
  if (!res.ok) throw new Error(`Google Drive 创建目录失败 (HTTP ${res.status})`);
  const data = await res.json();
  return data.id;
}

async function ensureDriveFolderId(preset, accessToken) {
  if (preset.driveFolderID && preset.driveFolderID.trim()) return preset.driveFolderID.trim();
  const segments = sanitizeRelPath(preset.driveFolderPath).split('/').filter(Boolean);
  if (!segments.length) return null;
  let parentId = 'root';
  for (const seg of segments) {
    const existing = await findDriveFolder(seg, parentId, accessToken);
    parentId = existing || (await createDriveFolder(seg, parentId, accessToken));
  }
  return parentId;
}

async function uploadToGoogleDriveV3(filePath, preset, cfg) {
  const token = await ensureValidAccessToken(cfg);
  const folderId = await ensureDriveFolderId(preset, token);
  const fileBuf = readFileSync(filePath);
  const fileName = basename(filePath);
  const ext = extname(fileName).toLowerCase();
  const mimeType = ext === '.pdf' ? 'application/pdf' : ext === '.png' ? 'image/png' : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : 'application/octet-stream';
  const boundary = `JackYunDesktopBoundary-${crypto.randomUUID()}`;
  const metadata = { name: fileName, mimeType, ...(folderId ? { parents: [folderId] } : {}) };
  const payload = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`, 'utf8'),
    Buffer.from(JSON.stringify(metadata), 'utf8'),
    Buffer.from(`\r\n--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`, 'utf8'),
    fileBuf,
    Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8'),
  ]);
  const res = await fetch(GOOGLE_DRIVE_UPLOAD_ENDPOINT, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': `multipart/related; boundary=${boundary}`,
    },
    body: payload,
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Google Drive 上传失败 (HTTP ${res.status}): ${txt.slice(0, 200)}`);
  }
  const uploaded = await res.json();
  return appendHistory({
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    fileName,
    localPath: filePath,
    presetID: preset.id,
    presetName: preset.name,
    destinationPath: preset.driveFolderPath ? `Google Drive / ${preset.driveFolderPath}` : 'Google Drive 根目录',
    remoteFileID: uploaded.id || null,
    remoteWebLink: uploaded.webViewLink || null,
    status: 'uploaded_drive_api',
    errorMessage: null,
  });
}

async function syncOrUploadFile(filePath, presetId) {
  const absPath = expandHome(filePath);
  if (!absPath || !existsSync(absPath)) {
    throw new Error(`待上传文件不存在：${filePath}`);
  }
  const cfg = loadRawDriveConfig();
  const preset =
    cfg.presets.find((p) => p.id === presetId) ||
    cfg.presets.find((p) => p.id === cfg.activePresetID) ||
    cfg.presets[0];
  if (!preset) throw new Error('未找到可用的快捷保存路径预设');

  const isOAuth = Boolean((cfg.refreshToken || '').trim() || (cfg.accessToken || '').trim());
  let effectiveKind = preset.kind;
  if (effectiveKind === 'google_drive_desktop' && !resolveLocalDestination(preset, cfg)) {
    if (isOAuth) effectiveKind = 'google_drive_api';
    else throw new Error('未检测到 Google Drive 桌面同步盘，请先指定同步盘根目录或授权 Google Drive API');
  }

  if (effectiveKind === 'google_drive_api') {
    return uploadToGoogleDriveV3(absPath, preset, cfg);
  }

  const destDir = resolveLocalDestination(preset, cfg);
  if (!destDir) throw new Error('无法解析目标文件夹路径');
  mkdirSync(destDir, { recursive: true });
  const finalDest = uniqueDestPath(destDir, basename(absPath));
  if (resolve(absPath) !== resolve(finalDest)) {
    copyFileSync(absPath, finalDest);
  }
  return appendHistory({
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    fileName: basename(finalDest),
    localPath: finalDest,
    presetID: preset.id,
    presetName: preset.name,
    destinationPath: destDir,
    remoteFileID: null,
    remoteWebLink: null,
    status: effectiveKind === 'google_drive_desktop' ? 'synced_drive_desktop' : 'saved_local',
    errorMessage: null,
  });
}

async function startOAuthLoopbackFlow(clientIdInput, clientSecretInput) {
  const cfg = loadRawDriveConfig();
  const clientID = String(clientIdInput || cfg.oauthClientID || '').trim();
  const clientSecret = String(clientSecretInput !== undefined ? clientSecretInput : cfg.oauthClientSecret || '').trim();
  if (!clientID) {
    throw new Error('请先填写 Google OAuth Desktop Client ID');
  }
  const codeVerifier = base64Url(crypto.randomBytes(32));
  const codeChallenge = base64Url(crypto.createHash('sha256').update(codeVerifier).digest());
  const state = base64Url(crypto.randomBytes(16));

  const codeResult = await new Promise((resolvePromise, rejectPromise) => {
    const server = http.createServer((req, res) => {
      try {
        const u = new URL(req.url || '/', 'http://127.0.0.1');
        if (u.pathname !== '/oauth2callback') {
          res.writeHead(404);
          res.end('Not Found');
          return;
        }
        const code = u.searchParams.get('code');
        const cbState = u.searchParams.get('state');
        const err = u.searchParams.get('error');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
          '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>JackYun · Google Drive 授权完成</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#09090d;color:#f5f5f7;font-family:-apple-system,system-ui,sans-serif}.card{padding:28px 34px;border-radius:20px;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.12);text-align:center}</style></head><body><div class="card"><h2>Google Drive 授权完成</h2><p>可以关闭此页面，返回 JackYun Desktop。</p></div></body></html>',
        );
        clearTimeout(timer);
        server.close();
        if (err || !code || cbState !== state) {
          rejectPromise(new Error(err ? `Google 授权拒绝：${err}` : 'Google 授权回调校验失败'));
        } else {
          resolvePromise({ code, redirectURI });
        }
      } catch (e) {
        clearTimeout(timer);
        server.close();
        rejectPromise(e);
      }
    });

    let redirectURI = '';
    const timer = setTimeout(() => {
      server.close();
      rejectPromise(new Error('Google Drive 浏览器授权超时（180秒）'));
    }, 180_000);

    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      redirectURI = `http://127.0.0.1:${addr.port}/oauth2callback`;
      const authUrl = new URL(GOOGLE_AUTH_ENDPOINT);
      authUrl.searchParams.set('client_id', clientID);
      authUrl.searchParams.set('redirect_uri', redirectURI);
      authUrl.searchParams.set('response_type', 'code');
      authUrl.searchParams.set('scope', GOOGLE_DRIVE_SCOPE);
      authUrl.searchParams.set('access_type', 'offline');
      authUrl.searchParams.set('prompt', 'consent');
      authUrl.searchParams.set('code_challenge', codeChallenge);
      authUrl.searchParams.set('code_challenge_method', 'S256');
      authUrl.searchParams.set('state', state);
      execFile('/usr/bin/open', [authUrl.toString()], () => {});
    });
  });

  const tokenParams = {
    client_id: clientID,
    code: codeResult.code,
    code_verifier: codeVerifier,
    grant_type: 'authorization_code',
    redirect_uri: codeResult.redirectURI,
  };
  if (clientSecret) tokenParams.client_secret = clientSecret;
  const tokenJson = await postForm(GOOGLE_TOKEN_ENDPOINT, tokenParams);
  if (!tokenJson.access_token) {
    throw new Error(`Google OAuth 令牌交换失败：${tokenJson.error_description || tokenJson.error || '未知错误'}`);
  }
  cfg.oauthClientID = clientID;
  if (clientSecret) cfg.oauthClientSecret = clientSecret;
  cfg.accessToken = tokenJson.access_token;
  if (tokenJson.refresh_token) cfg.refreshToken = tokenJson.refresh_token;
  cfg.tokenExpiresAt = new Date(Date.now() + Math.max(60, (Number(tokenJson.expires_in) || 3500) - 90) * 1000).toISOString();
  cfg.accountEmail = 'Google Drive OAuth 已授权';
  cfg.preferredKind = 'google_drive_api';
  saveRawDriveConfig(cfg);
  return sanitizeConfigForClient(cfg);
}

function escapeAppleScriptString(str) {
  return String(str || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function runOsascript(script) {
  return new Promise((resolvePromise, rejectPromise) => {
    execFile('/usr/bin/osascript', ['-e', script], { timeout: 60000 }, (err, stdout, stderr) => {
      if (err) {
        const msg = String(stderr || err.message || '');
        if (msg.includes('-128') || msg.toLowerCase().includes('user canceled')) {
          return resolvePromise('');
        }
        return rejectPromise(new Error(`系统目录选择器调用失败：${msg.trim() || err.message}`));
      }
      resolvePromise(String(stdout || '').trim().replace(/\/+$/, ''));
    });
  });
}

async function executeGoogleDriveAction(body) {
  const action = String(body?.action || 'status');
  if (action === 'status') {
    const cfg = loadRawDriveConfig();
    const detectedDriveRoots = await getCachedMountedGoogleDriveRoots(Boolean(body?.forceRefresh));
    return {
      config: sanitizeConfigForClient(cfg),
      detectedDriveRoots,
      history: loadHistory(30),
      configDir: getSharedScannerConfigDir(),
    };
  }
  if (action === 'save-config') {
    const prev = loadRawDriveConfig();
    const patch = body.config && typeof body.config === 'object' ? body.config : {};
    const next = {
      ...prev,
      ...(typeof patch.autoUploadAfterExport === 'boolean' ? { autoUploadAfterExport: patch.autoUploadAfterExport } : {}),
      ...(typeof patch.preferredKind === 'string' ? { preferredKind: patch.preferredKind } : {}),
      ...(typeof patch.oauthClientID === 'string' ? { oauthClientID: patch.oauthClientID.trim() } : {}),
      ...(typeof patch.oauthClientSecret === 'string' && patch.oauthClientSecret.trim() ? { oauthClientSecret: patch.oauthClientSecret.trim() } : {}),
      ...(typeof patch.customDriveMountRoot === 'string' ? { customDriveMountRoot: patch.customDriveMountRoot.trim() } : {}),
      ...(typeof patch.activePresetID === 'string' && patch.activePresetID.trim() ? { activePresetID: patch.activePresetID.trim() } : {}),
    };
    if (Array.isArray(patch.presets) && patch.presets.length > 0) {
      next.presets = patch.presets.map((p, idx) => ({
        id: String(p.id || `preset-${idx + 1}`).trim(),
        name: String(p.name || `快捷路径 ${idx + 1}`).trim().slice(0, 40),
        hotkeyIndex: Math.max(1, Number(p.hotkeyIndex) || idx + 1),
        sfSymbol: String(p.sfSymbol || 'folder').trim().slice(0, 40),
        kind: ['google_drive_api', 'google_drive_desktop', 'local_folder'].includes(p.kind) ? p.kind : 'google_drive_desktop',
        driveFolderPath: String(p.driveFolderPath || '').trim().slice(0, 180),
        driveFolderID: String(p.driveFolderID || '').trim().slice(0, 128),
        localFolderPath: String(p.localFolderPath || '').trim().slice(0, 260),
      }));
      if (!next.presets.some((p) => p.id === next.activePresetID)) {
        next.activePresetID = next.presets[0].id;
      }
    }
    saveRawDriveConfig(next);
    const detectedDriveRoots = await getCachedMountedGoogleDriveRoots();
    return {
      config: sanitizeConfigForClient(next),
      detectedDriveRoots,
    };
  }
  if (action === 'select-preset') {
    const cfg = loadRawDriveConfig();
    const rawPresetId = body.presetId && typeof body.presetId === 'object' ? body.presetId.presetId : body.presetId;
    const rawHotkey = body.hotkeyIndex ?? (body.presetId && typeof body.presetId === 'object' ? body.presetId.hotkeyIndex : undefined);
    let target = null;
    if (rawPresetId) {
      target = cfg.presets.find((p) => p.id === rawPresetId);
    } else if (rawHotkey) {
      target = cfg.presets.find((p) => Number(p.hotkeyIndex) === Number(rawHotkey));
    }
    if (!target) throw new Error('未找到对应的快捷路径预设');
    cfg.activePresetID = target.id;
    saveRawDriveConfig(cfg);
    return { activePreset: target, config: sanitizeConfigForClient(cfg) };
  }
  if (action === 'start-oauth') {
    const updated = await startOAuthLoopbackFlow(body.clientId, body.clientSecret);
    return { config: updated };
  }
  if (action === 'disconnect-oauth') {
    const cfg = loadRawDriveConfig();
    cfg.accessToken = '';
    cfg.refreshToken = '';
    cfg.tokenExpiresAt = null;
    cfg.accountEmail = '';
    saveRawDriveConfig(cfg);
    return { config: sanitizeConfigForClient(cfg) };
  }
  if (action === 'upload-file') {
    const record = await syncOrUploadFile(body.filePath, body.presetId);
    return { record, history: loadHistory(30) };
  }
  if (action === 'pick-folder') {
    const cfg = loadRawDriveConfig();
    let startDir = expandHome(body.defaultPath);
    if (!startDir || !existsSync(startDir)) {
      const roots = await getCachedMountedGoogleDriveRoots();
      startDir = expandHome(cfg.customDriveMountRoot) || roots[0] || homedir();
    }
    const defaultClause = startDir && existsSync(startDir)
      ? ` default location POSIX file "${escapeAppleScriptString(startDir)}"`
      : '';
    const script = `tell application "SystemUIServer"\nactivate\nPOSIX path of (choose folder with prompt "选择 Google Drive 同步盘或本地快捷保存目录"${defaultClause})\nend tell`;
    const picked = await runOsascript(script);
    return { cancelled: !picked, path: picked };
  }
  if (action === 'pick-file') {
    const script = 'tell application "SystemUIServer"\nactivate\nPOSIX path of (choose file with prompt "选择要上传至 Google Drive 的 PDF 或文档")\nend tell';
    const picked = await runOsascript(script);
    return { cancelled: !picked, path: picked };
  }
  if (action === 'test-write') {
    const target = expandHome(body.dirPath || body.filePath);
    if (!target) throw new Error('保存目录路径为空');
    mkdirSync(target, { recursive: true });
    const probe = join(target, `.jackyun_write_test_${Date.now()}.tmp`);
    atomicWriteFileSync(probe, 'ok', { encoding: 'utf8' });
    try { require('node:fs').unlinkSync(probe); } catch {}
    return { ok: true, path: target };
  }
  if (action === 'reveal-file') {
    const target = expandHome(body.filePath);
    if (!target) throw new Error('路径为空');
    if (body.ensureDir) {
      mkdirSync(target, { recursive: true });
      execFile('/usr/bin/open', [target], () => {});
      return { ok: true, path: target };
    }
    if (!existsSync(target)) throw new Error('文件或目录不存在');
    try {
      if (statSync(target).isDirectory()) {
        execFile('/usr/bin/open', [target], () => {});
        return { ok: true, path: target };
      }
    } catch {}
    execFile('/usr/bin/open', ['-R', target], () => {});
    return { ok: true, path: target };
  }
  if (action === 'open-file') {
    const target = expandHome(body.filePath);
    if (!target || !existsSync(target)) throw new Error('文件不存在');
    execFile('/usr/bin/open', [target], () => {});
    return { ok: true };
  }
  throw new Error('不支持的 Google Drive 操作');
}

function sendJson(response, status, data) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(JSON.stringify(data));
}

function handleGoogleDriveApi(request, response) {
  if (request.method === 'GET') {
    void executeGoogleDriveAction({ action: 'status' })
      .then((result) => sendJson(response, 200, { result }))
      .catch((err) => sendJson(response, 400, { error: err instanceof Error ? err.message : '读取 Google Drive 配置失败' }));
    return;
  }
  if (request.method !== 'POST') {
    return sendJson(response, 405, { error: 'Method Not Allowed' });
  }
  const chunks = [];
  let total = 0;
  request.on('data', (c) => {
    total += c.length;
    if (total <= 512 * 1024) chunks.push(c);
  });
  request.on('end', () => {
    void (async () => {
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        const result = await executeGoogleDriveAction(body);
        sendJson(response, 200, { result });
      } catch (err) {
        sendJson(response, 400, { error: err instanceof Error ? err.message : 'Google Drive 操作失败' });
      }
    })();
  });
}

module.exports = {
  getSharedScannerConfigDir,
  loadRawDriveConfig,
  saveRawDriveConfig,
  detectMountedGoogleDriveRoots,
  syncOrUploadFile,
  executeGoogleDriveAction,
  handleGoogleDriveApi,
};
