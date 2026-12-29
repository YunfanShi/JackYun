'use strict';

const crypto = require('node:crypto');
const dns = require('node:dns');
const fs = require('node:fs');
const os = require('node:os');
const http = require('node:http');
const https = require('node:https');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { atomicWriteFileSync, ensurePrivateDirSync } = require('./safe-fs.cjs');
const { CordisKernel } = require('./cordis-kernel.cjs');
const { openFocusDb } = require('./focus-db.cjs');
const { openLearningDb } = require('./learning-db.cjs');
const { registerGoalsJobsPlugin } = require('./agent-goals-jobs.cjs');
const { defaultFocusEngine } = require('./focus-engine.cjs');
const { defaultPowerController } = require('./power-api.cjs');
const { openPresetWindow, closeFloatingWindow, WINDOW_PRESETS } = require('./window-api.cjs');
const { discoverLocalAi, chatLocalAi, createAbortError } = require('./local-ai-bridge.cjs');
const { parseLocalModelSpec, chatUnifiedAi, detectInstalledLocalRuntimes, autoStartLocalAiServer } = require('./desktop-ai-local.cjs');
const { searchChunks, listDocuments } = require('./kb-store.cjs');
const { createMcpManager } = require('./mcp-manager.cjs');
const { defaultSidecarManager } = require('./sidecar-runtime.cjs');
const { openAiMemoryDb } = require('./ai-memory-store.cjs');
const { getDefaultGateway: getLanHostGateway } = require('./lan-host-gateway.cjs');
const { deepseekWebSearch, deepseekWebFetch, resolveDeepSeekConfig } = require('./deepseek-tools.cjs');

function compactWorkingMessages(messages, { maxMessages = 14, maxTotalChars = 48_000, keepRecent = 6 } = {}) {
  if (!Array.isArray(messages) || messages.length <= maxMessages) {
    return { compacted: false, removedCount: 0, messages };
  }
  const totalChars = messages.reduce(
    (sum, m) => sum + String(typeof m?.content === 'string' ? m.content : JSON.stringify(m?.content || '')).length,
    0,
  );
  if (totalChars <= maxTotalChars) {
    return { compacted: false, removedCount: 0, messages };
  }
  const head = messages[0]?.role === 'system' ? [messages[0]] : [];
  const startIdx = head.length;
  const tailStart = Math.max(startIdx + 1, messages.length - keepRecent);
  const middle = messages.slice(startIdx, tailStart);
  if (middle.length < 3) return { compacted: false, removedCount: 0, messages };
  const summaryLines = [];
  for (const m of middle) {
    const role = m?.role || 'unknown';
    const raw = typeof m?.content === 'string' ? m.content : JSON.stringify(m?.content || '');
    const compact = raw.replace(/\s+/g, ' ').trim();
    if (!compact) continue;
    summaryLines.push(`- [${role}] ${compact.slice(0, 220)}${compact.length > 220 ? '…' : ''}`);
    if (summaryLines.length >= 16) break;
  }
  const digestMsg = {
    role: 'system',
    content: `[上下文自动压缩摘要 · 已折叠 ${middle.length} 条早期消息以保持高响应速度]\n${summaryLines.join('\n')}`,
  };
  return {
    compacted: true,
    removedCount: middle.length,
    messages: [...head, digestMsg, ...messages.slice(tailStart)],
  };
}

const NETWORK_TOOLS = new Set(['web_search', 'fetch_webpage']);
const FORBIDDEN_PYTHON_RE = /(?:\b(?:os|subprocess|socket|urllib|http|requests|httpx|shutil|pathlib|ctypes|fcntl|pty|importlib|builtins|sys|signal|multiprocessing|threading)\b|__import__|open\s*\(|exec\s*\(|eval\s*\(|compile\s*\()/i;

function isPrivateIpAddress(ip) {
  const s = String(ip || '').toLowerCase();
  if (!s) return true;
  if (s === '::1' || s === '::' || s.startsWith('fc') || s.startsWith('fd') || s.startsWith('fe80:')) return true;
  const v4 = s.startsWith('::ffff:') ? s.slice(7) : s;
  const parts = v4.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return s.includes(':');
  const [a, b] = parts;
  if (a === 127 || a === 10 || a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

async function assertSafePublicUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    throw new Error('无效的网页 URL');
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error('仅支持 http/https 公网链接');
  }
  const host = parsed.hostname.toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.local')) {
    throw new Error('安全策略已拦截对本机或局域网地址的访问');
  }
  const records = await dns.promises.lookup(host, { all: true });
  if (!Array.isArray(records) || records.length === 0) {
    throw new Error(`无法解析域名：${host}`);
  }
  for (const rec of records) {
    if (isPrivateIpAddress(rec.address)) {
      throw new Error(`安全策略已拦截私网/回环 IP 地址（${rec.address}）`);
    }
  }
  return parsed.toString();
}

function fetchPublicText(rawUrl, maxBytes = 260_000, timeoutMs = 10_000, redirects = 0) {
  return assertSafePublicUrl(rawUrl).then(
    (safeUrl) =>
      new Promise((resolve, reject) => {
        const mod = safeUrl.startsWith('https:') ? https : http;
        let settled = false;
        const req = mod.get(
          safeUrl,
          {
            timeout: timeoutMs,
            headers: {
              'User-Agent': 'JackYunDesktop/1.0 (+https://github.com)',
              Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8',
              'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
            },
          },
          (res) => {
            const status = res.statusCode || 0;
            if (status >= 300 && status < 400 && res.headers.location && redirects < 3) {
              res.resume();
              const nextUrl = new URL(res.headers.location, safeUrl).toString();
              settled = true;
              fetchPublicText(nextUrl, maxBytes, timeoutMs, redirects + 1).then(resolve, reject);
              return;
            }
            if (status >= 400) {
              res.resume();
              if (!settled) {
                settled = true;
                reject(new Error(`HTTP ${status}`));
              }
              return;
            }
            const chunks = [];
            let total = 0;
            res.on('data', (chunk) => {
              if (settled) return;
              const remaining = maxBytes - total;
              if (remaining > 0) {
                chunks.push(chunk.length > remaining ? chunk.subarray(0, remaining) : chunk);
              }
              total += chunk.length;
              if (total >= maxBytes) {
                settled = true;
                resolve({ url: safeUrl, html: Buffer.concat(chunks).toString('utf8') });
                req.destroy();
              }
            });
            res.on('error', (err) => {
              if (!settled) {
                settled = true;
                reject(err);
              }
            });
            res.on('end', () => {
              if (!settled) {
                settled = true;
                resolve({ url: safeUrl, html: Buffer.concat(chunks).toString('utf8') });
              }
            });
          },
        );
        req.on('timeout', () => req.destroy(new Error('网页请求超时（10s）')));
        req.on('error', (err) => {
          if (!settled) {
            settled = true;
            reject(err);
          }
        });
      }),
  );
}

function decodeHtmlEntities(s) {
  return String(s || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

function runSandboxedPython(code) {
  const source = String(code || '').trim();
  if (!source) throw new Error('请提供要执行的 Python 计算代码');
  if (source.length > 16_000) throw new Error('Python 代码长度不能超过 16,000 字符');
  if (FORBIDDEN_PYTHON_RE.test(source)) {
    throw new Error('安全沙箱拦截：Python 计算沙箱仅支持数学/统计/纯数据计算，禁止导入系统、文件或网络模块。');
  }
  const pyBin = fs.existsSync('/usr/bin/python3') ? '/usr/bin/python3' : 'python3';
  const startedAt = Date.now();
  return new Promise((resolve, reject) => {
    const proc = spawn(pyBin, ['-I', '-c', source], {
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { PATH: '/usr/bin:/bin', PYTHONIOENCODING: 'utf-8', LANG: 'en_US.UTF-8' },
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try { proc.kill('SIGKILL'); } catch {}
    }, 8_000);
    proc.stdout.on('data', (chunk) => {
      if (stdout.length < 16_000) stdout += String(chunk);
    });
    proc.stderr.on('data', (chunk) => {
      if (stderr.length < 8_000) stderr += String(chunk);
    });
    proc.on('error', (err) => {
      clearTimeout(timer);
      reject(new Error(`启动 Python 失败：${err.message}`));
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) {
        reject(new Error('Python 计算超时（已超过 8 秒限制）'));
        return;
      }
      resolve({
        ok: code === 0,
        exitCode: code ?? -1,
        stdout: stdout.trim().slice(0, 16_000),
        stderr: stderr.trim().slice(0, 4_000),
        durationMs: Date.now() - startedAt,
      });
    });
  });
}

const WRITE_TOOLS = new Set([
  'swap_today_class',
  'start_focus_session',
  'stop_focus_session',
  'toggle_keep_awake',
  'write_study_note',
  'create_cue_card',
  'submit_cue_assessment',
  'create_study_task',
  'create_learning_goal',
  'update_goal_progress',
  'create_learning_plugin',
  'edit_workspace_file',
  'write_workspace_file',
]);

const COMMAND_TOOLS = new Set([
  'run_python_calc',
  'check_and_start_local_ai',
  'open_floating_window',
  'close_floating_window',
  'control_lan_host',
  'run_workspace_command',
]);

const DATA_READ_TOOLS = new Set([
  'search_cues',
  'get_today_timetable',
  'list_study_tasks',
  'list_study_notes',
  'read_study_note',
  'search_knowledge_base',
  'recall_memories',
  'list_workspace_files',
  'read_workspace_file',
  'search_workspace_text',
  'mcp_list_resources',
  'mcp_read_resource',
  'web_search',
  'fetch_webpage',
  'get_system_status',
]);

const TOOL_DOMAIN_INFO = {
  search_cues: { label: 'CUE 错题库', routes: ['/schedule', '/review', '/study'] },
  get_today_timetable: { label: '课表与日程', routes: ['/schedule', '/dashboard', '/timetable-hub', '/study/tasks'] },
  list_study_tasks: { label: '任务工作台', routes: ['/study/tasks', '/dashboard', '/focus'] },
  list_study_notes: { label: '笔记库', routes: ['/notes'] },
  read_study_note: { label: '笔记库', routes: ['/notes'] },
  search_knowledge_base: { label: '本地知识库 RAG', routes: ['/ai', '/notes', '/resources'] },
  recall_memories: { label: 'AI 长期记忆', routes: ['/ai'] },
  list_workspace_files: { label: '工作区文件', routes: [] },
  read_workspace_file: { label: '工作区文件', routes: [] },
  search_workspace_text: { label: '工作区文件', routes: [] },
  mcp_list_resources: { label: 'MCP 资源', routes: [] },
  mcp_read_resource: { label: 'MCP 资源', routes: [] },
};

function isSamePageDataTool(toolName, activeRoute) {
  const info = TOOL_DOMAIN_INFO[toolName];
  if (!info || !activeRoute) return false;
  const norm = String(activeRoute).trim().toLowerCase();
  return info.routes.some((prefix) => norm === prefix || norm.startsWith(`${prefix}/`));
}

function describeCommandAction(name, args = {}) {
  if (name === 'run_python_calc') {
    const snippet = String(args.code || '').trim().replace(/\s+/g, ' ').slice(0, 60);
    return `【执行命令】运行 Python 计算脚本${snippet ? `（${snippet}${String(args.code || '').length > 60 ? '…' : ''}）` : ''}`;
  }
  if (name === 'check_and_start_local_ai') {
    return `【执行命令】检测并尝试启动本机 AI 服务（${args.target || 'auto'}）`;
  }
  if (name === 'open_floating_window') {
    return `【执行命令】打开悬浮窗（${args.kind || args.route || '默认'}）`;
  }
  if (name === 'close_floating_window') {
    return `【执行命令】关闭悬浮窗（${args.kind || '全部'}）`;
  }
  if (name === 'control_lan_host') {
    const act = String(args.action || 'start');
    if (act === 'stop') return '【执行命令】关闭 LAN 局域网全功能共享主机';
    if (act === 'rotate-pin') return '【执行命令】刷新 LAN 局域网连接 6 位 PIN 码';
    if (act === 'status') return '【执行命令】查询 LAN 局域网全功能共享主机状态';
    return `【执行命令】开启 LAN 局域网全功能共享主机（端口 ${args.port || 45820}）`;
  }
  return `【执行命令】调用系统命令 ${name}`;
}

function describeDataReadAction(name, args = {}, activeRoute = '') {
  const info = TOOL_DOMAIN_INFO[name];
  const domainLabel = info ? info.label : (name === 'web_search' ? '联网搜索' : name === 'fetch_webpage' ? '网页内容' : name === 'get_system_status' ? '系统状态' : name);
  const scopeTag = activeRoute && isSamePageDataTool(name, activeRoute) ? '本页数据检索' : '跨页数据检索';
  const detailParts = [];
  if (args.query) detailParts.push(`关键词「${String(args.query).slice(0, 40)}」`);
  if (args.url) detailParts.push(`链接「${String(args.url).slice(0, 50)}」`);
  if (args.subject) detailParts.push(`科目「${String(args.subject).slice(0, 30)}」`);
  if (args.date) detailParts.push(`日期 ${String(args.date).slice(0, 20)}`);
  if (args.title || args.noteId) detailParts.push(`笔记「${String(args.title || args.noteId).slice(0, 40)}」`);
  if (args.path || args.filePath) detailParts.push(`路径「${String(args.path || args.filePath).slice(0, 50)}」`);
  const detail = detailParts.length > 0 ? `（${detailParts.join(' · ')}）` : '';
  return `【${scopeTag}】读取「${domainLabel}」数据${detail}`;
}

/**
 * JackYun Agent Harness ("Agent = Model + Harness")
 * Inspired by DeepSeek Harness (MIT):
 * - Everything is a plugin mounted onto the Cordis-style micro-kernel
 * - Real multi-step tool-calling loop over local SQLite / Focus / Window / Power services
 * - Append-only JSONL session logs for deterministic replay & inspection
 */
const APPROVAL_TTL_MS = 15 * 60_000;

function normalizeSessionId(sessionId) {
  return String(sessionId || 'default').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'default';
}

function sanitizeLogEvent(event = {}) {
  const clean = { type: String(event.type || 'event') };
  if (event.sandboxMode) clean.sandboxMode = String(event.sandboxMode);
  if (event.model) clean.model = String(event.model);
  if (event.approvalId) clean.approvalId = String(event.approvalId);
  if (typeof event.step === 'number') clean.step = event.step;
  if (typeof event.content === 'string') clean.contentLength = event.content.length;
  if (typeof event.contentLength === 'number') clean.contentLength = event.contentLength;
  if (event.call && typeof event.call === 'object') {
    const argObj = event.call.args && typeof event.call.args === 'object' ? event.call.args : {};
    clean.call = {
      name: String(event.call.name || ''),
      argKeys: Object.keys(argObj).slice(0, 20),
    };
  }
  if (event.output && typeof event.output === 'object') {
    clean.output = {
      tool: String(event.output.tool || event.call?.name || ''),
      ok: !event.output.error && !event.output.blocked && !event.output.rejected,
      ...(event.output.blocked ? { blocked: true } : {}),
      ...(event.output.rejected ? { rejected: true } : {}),
      ...(event.output.pendingApproval ? { pendingApproval: true } : {}),
      ...(typeof event.output.durationMs === 'number' ? { durationMs: event.output.durationMs } : {}),
      ...(event.output.error ? { hasError: true } : {}),
    };
  }
  return clean;
}

const FORBIDDEN_WORKSPACE_ROOTS = [
  '/',
  '/System',
  '/etc',
  '/private/etc',
  '/bin',
  '/sbin',
  '/usr',
  '/var',
  '/private/var',
  '/dev',
  '/Library',
  '/Volumes',
];
const SENSITIVE_HOME_DIRS = ['.ssh', '.gnupg', '.aws', '.kube', '.config/gcloud', 'Library/Keychains'];
const SKIP_WORKSPACE_DIRS = new Set(['node_modules', '.git', '.next', 'dist', 'build', 'target', '.turbo', '__pycache__', '.venv', 'venv', '.cache', '.idea']);
const SENSITIVE_FILE_RE = /(?:^\.env(?:\.|$)|id_rsa|id_ed25519|\.pem$|\.key$|\.p12$|\.keystore$|\.sqlite(?:-wal|-shm)?$|credentials\.json$|secrets?\.ya?ml$)/i;

function createDesktopHarness(dataDirProvider) {
  const kernel = new CordisKernel();
  const pendingApprovals = new Map();
  const pluginWriteTools = new Set();
  const mountedPluginVersions = new Map();
  const sessionPlans = new Map();

  function getDataDir() {
    return typeof dataDirProvider === 'function' ? dataDirProvider() : dataDirProvider;
  }

  const mcpManager = createMcpManager(getDataDir);

  function getWorkspaceRootsPath() {
    const dir = getDataDir();
    return dir ? path.join(dir, 'workspace-roots.json') : '';
  }

  function isForbiddenWorkspaceRoot(realDir) {
    const normalized = path.resolve(realDir);
    if (FORBIDDEN_WORKSPACE_ROOTS.some((f) => normalized === f || (f !== '/' && normalized.startsWith(`${f}/`)))) {
      return true;
    }
    const home = os.homedir();
    if (normalized === home) return true;
    for (const rel of SENSITIVE_HOME_DIRS) {
      const blocked = path.join(home, rel);
      if (normalized === blocked || normalized.startsWith(`${blocked}/`)) return true;
    }
    return false;
  }

  function listWorkspaceRoots() {
    const filePath = getWorkspaceRootsPath();
    if (!filePath || !fs.existsSync(filePath)) return [];
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      const arr = Array.isArray(parsed?.roots) ? parsed.roots : [];
      return arr
        .filter((r) => r && typeof r.path === 'string' && r.path.trim())
        .map((r) => ({
          id: String(r.id || '').trim() || `ws-${crypto.createHash('sha1').update(r.path).digest('hex').slice(0, 8)}`,
          label: String(r.label || path.basename(r.path) || r.path).trim().slice(0, 64),
          path: r.path,
          exists: fs.existsSync(r.path),
          addedAt: r.addedAt || new Date().toISOString(),
        }));
    } catch {
      return [];
    }
  }

  function saveWorkspaceRoots(roots) {
    const filePath = getWorkspaceRootsPath();
    if (!filePath) throw new Error('桌面数据目录未初始化');
    ensurePrivateDirSync(path.dirname(filePath));
    atomicWriteFileSync(filePath, JSON.stringify({ version: 1, updatedAt: new Date().toISOString(), roots }, null, 2), { encoding: 'utf8' });
    return listWorkspaceRoots();
  }

  function addWorkspaceRoot({ targetPath, path: rawPath, label = '' } = {}) {
    const input = String(targetPath || rawPath || '').trim();
    if (!input) throw new Error('请提供要授权的本地文件夹路径');
    if (input.includes('\0')) throw new Error('路径包含非法字符');
    const expanded = input.startsWith('~/') ? path.join(os.homedir(), input.slice(2)) : input;
    const abs = path.resolve(expanded);
    if (!fs.existsSync(abs)) throw new Error(`目录不存在：${abs}`);
    const st = fs.statSync(abs);
    if (!st.isDirectory()) throw new Error(`目标不是文件夹：${abs}`);
    const real = fs.realpathSync(abs);
    if (isForbiddenWorkspaceRoot(real)) {
      throw new Error(`安全策略拦截：禁止将系统目录、用户主目录根目录或敏感密钥目录授权为工作区（${real}）`);
    }
    const existing = listWorkspaceRoots();
    const dup = existing.find((r) => r.path === real);
    if (dup) return dup;
    const entry = {
      id: `ws-${crypto.createHash('sha1').update(real).digest('hex').slice(0, 8)}`,
      label: String(label || path.basename(real) || '工作区').trim().slice(0, 64),
      path: real,
      addedAt: new Date().toISOString(),
    };
    saveWorkspaceRoots([...existing.map(({ id, label: l, path: p, addedAt }) => ({ id, label: l, path: p, addedAt })), entry]);
    return { ...entry, exists: true };
  }

  const fileCheckpoints = new Map();

  function rollbackCheckpoint(checkpointId) {
    const id = String(checkpointId || '').trim();
    const cp = fileCheckpoints.get(id);
    if (!cp) throw new Error('未找到对应的文件检查点（可能已过期或已被回滚）');
    if (cp.existed) {
      fs.mkdirSync(path.dirname(cp.absPath), { recursive: true });
      fs.writeFileSync(cp.absPath, cp.previousContent, 'utf8');
    } else if (fs.existsSync(cp.absPath)) {
      fs.unlinkSync(cp.absPath);
    }
    fileCheckpoints.delete(id);
    return {
      ok: true,
      checkpointId: id,
      path: cp.relPath,
      restored: cp.existed ? 'reverted_content' : 'deleted_created_file',
    };
  }

  function removeWorkspaceRoot(idOrPath) {
    const key = String(idOrPath || '').trim();
    const next = listWorkspaceRoots()
      .filter((r) => r.id !== key && r.path !== key)
      .map(({ id, label, path: p, addedAt }) => ({ id, label, path: p, addedAt }));
    return saveWorkspaceRoots(next);
  }

  function resolveAuthorizedWorkspaceTarget(targetPath = '', rootId = '') {
    const roots = listWorkspaceRoots().filter((r) => r.exists);
    if (roots.length === 0) {
      throw new Error('尚未授权任何本地工作区目录。请点击工具栏「MCP/工具」→「本地工作区」添加允许 AI 只读访问的项目或学习文件夹。');
    }
    const raw = String(targetPath || '').trim();
    if (raw.includes('\0')) throw new Error('路径包含非法字符');
    const baseRoot = rootId ? roots.find((r) => r.id === rootId || r.label === rootId) : roots[0];
    let candidate;
    if (!raw) {
      if (!baseRoot) throw new Error(`未找到授权工作区：${rootId}`);
      candidate = baseRoot.path;
    } else if (path.isAbsolute(raw) || raw.startsWith('~/')) {
      const expanded = raw.startsWith('~/') ? path.join(os.homedir(), raw.slice(2)) : raw;
      candidate = path.resolve(expanded);
    } else {
      if (!baseRoot) throw new Error(`未找到授权工作区：${rootId}`);
      candidate = path.resolve(baseRoot.path, raw);
    }
    if (!fs.existsSync(candidate)) throw new Error(`路径不存在：${candidate}`);
    const real = fs.realpathSync(candidate);
    const matchedRoot = roots.find((r) => real === r.path || real.startsWith(`${r.path}${path.sep}`));
    if (!matchedRoot) {
      throw new Error(`安全沙箱拦截：路径不在已授权工作区目录内（${real}）。`);
    }
    return { realPath: real, root: matchedRoot };
  }

  function isWriteTool(toolName) {
    if (WRITE_TOOLS.has(toolName) || pluginWriteTools.has(toolName)) return true;
    const meta = mcpManager.getToolMeta(toolName);
    return Boolean(meta?.requiresApproval);
  }

  function isNetworkTool(toolName) {
    if (NETWORK_TOOLS.has(toolName)) return true;
    const meta = mcpManager.getToolMeta(toolName);
    return Boolean(meta?.requiresNetwork);
  }

  function isCommandTool(toolName) {
    return COMMAND_TOOLS.has(toolName);
  }

  function resolvePermissionMode(permissionMode, readGuardrail) {
    if (permissionMode === 'review' || permissionMode === 'auto' || permissionMode === 'turbo') {
      return permissionMode;
    }
    if (readGuardrail === 'ask-all') return 'review';
    return 'auto';
  }

  function shouldRequireToolApproval(toolName, permissionMode = 'auto', sandboxMode = 'workspace-write') {
    if (sandboxMode === 'read-only' && isWriteTool(toolName)) return false; // blocked by sandbox instead
    if (permissionMode === 'turbo') return false;
    if (isWriteTool(toolName) || isCommandTool(toolName)) return true;
    if (permissionMode === 'review' && DATA_READ_TOOLS.has(toolName)) return true;
    return false;
  }

  function pruneExpiredApprovals() {
    const now = Date.now();
    for (const [id, rec] of pendingApprovals.entries()) {
      if (rec.expiresAt <= now) pendingApprovals.delete(id);
    }
  }

  function createPendingApproval(sessionId, name, args = {}, resumeContext = null, batchCalls = null) {
    pruneExpiredApprovals();
    const safeSession = normalizeSessionId(sessionId);
    const normalizedBatch = Array.isArray(batchCalls) && batchCalls.length > 0
      ? batchCalls.map((c) => ({
          id: String(c.id || ''),
          name: String(c.name || '').trim(),
          args: c.args && typeof c.args === 'object' ? JSON.parse(JSON.stringify(c.args)) : {},
        }))
      : [{
          id: String(resumeContext?.callId || ''),
          name: String(name || '').trim(),
          args: args && typeof args === 'object' ? JSON.parse(JSON.stringify(args)) : {},
        }];
    const primary = normalizedBatch[0];
    const approvalId = `appr-${crypto.randomUUID()}`;
    const activeRoute = resumeContext?.activeRoute || '';
    const describeOne = (c) => (
      isWriteTool(c.name)
        ? describeWriteAction(c.name, c.args)
        : isCommandTool(c.name)
          ? describeCommandAction(c.name, c.args)
          : describeDataReadAction(c.name, c.args, activeRoute)
    );
    const hasWrite = normalizedBatch.some((c) => isWriteTool(c.name));
    const hasCommand = normalizedBatch.some((c) => isCommandTool(c.name));
    const approvalKind = hasWrite ? 'write' : hasCommand ? 'command' : 'read';
    const summary = normalizedBatch.length === 1
      ? describeOne(primary)
      : (approvalKind === 'read'
          ? `批量检索 ${normalizedBatch.length} 项数据：${normalizedBatch.map((c, idx) => `${idx + 1}. ${describeOne(c)}`).join('；')}`
          : approvalKind === 'command'
            ? `批量执行 ${normalizedBatch.length} 项命令：${normalizedBatch.map((c, idx) => `${idx + 1}. ${describeOne(c)}`).join('；')}`
            : `批量执行 ${normalizedBatch.length} 项操作：${normalizedBatch.map((c, idx) => `${idx + 1}. ${describeOne(c)}`).join('；')}`);
    const record = {
      approvalId,
      sessionId: safeSession,
      name: primary.name,
      args: primary.args,
      batchCalls: normalizedBatch,
      approvalKind,
      summary,
      resumeContext,
      createdAt: Date.now(),
      expiresAt: Date.now() + APPROVAL_TTL_MS,
    };
    pendingApprovals.set(approvalId, record);
    return record;
  }

  function validateWriteToolArgs(name, args) {
    if (name === 'swap_today_class') {
      const entries = openFocusDb(getDataDir()).getLiveTimetableStatus().todayEntries;
      const swaps = Array.isArray(args?.swaps) && args.swaps.length > 0
        ? args.swaps
        : (args?.entryId || args?.subject ? [{ entryId: args.entryId, subject: args.subject }] : []);
      if (swaps.length === 0) {
        return '缺少必要信息：请提供 entryId 和 subject，或提供 swaps 数组（[{ entryId, subject }, ...]）。';
      }
      for (const item of swaps) {
        const eid = String(item?.entryId || '').trim();
        const subj = String(item?.subject || '').trim();
        if (!eid || !subj) {
          return '每条调课记录都必须包含 entryId 和 subject。请先调用 get_today_timetable 核对。';
        }
        if (!entries.some((entry) => String(entry.id) === eid)) {
          return `课程 ID「${eid}」不属于今日课表。请先调用 get_today_timetable 读取今日课表并核对真实 ID，不能猜测。`;
        }
      }
      return '';
    }
    const spec = kernel.listTools().find((tool) => tool.name === name);
    for (const key of spec?.parameters?.required || []) {
      if (args[key] == null || (typeof args[key] === 'string' && !args[key].trim())) {
        return `缺少必要信息：${key}。请先询问用户或读取相关数据，不能猜测。`;
      }
    }
    return '';
  }

  function appendSessionLog(sessionId, event) {
    if (String(sessionId).startsWith('temp-')) return;
    const dir = getDataDir();
    if (!dir) return;
    const safeId = normalizeSessionId(sessionId);
    const logDir = path.join(dir, 'agent-sessions');
    fs.mkdirSync(logDir, { recursive: true });
    const redacted = sanitizeLogEvent(event);
    const line = JSON.stringify({ ts: new Date().toISOString(), ...redacted }) + '\n';
    fs.appendFileSync(path.join(logDir, `${safeId}.jsonl`), line, 'utf8');
  }

  function getTrajectory(sessionId, limit = 60) {
    const dir = getDataDir();
    if (!dir) return [];
    const safeId = normalizeSessionId(sessionId);
    const logFile = path.join(dir, 'agent-sessions', `${safeId}.jsonl`);
    if (!fs.existsSync(logFile)) return [];
    const lines = fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean);
    const out = [];
    for (const l of lines.slice(-Math.max(1, Math.min(200, Number(limit) || 60)))) {
      try { out.push(JSON.parse(l)); } catch {}
    }
    return out;
  }

  function clearTrajectory(sessionId) {
    const dir = getDataDir();
    if (!dir) return { cleared: false };
    const safeId = normalizeSessionId(sessionId);
    const logFile = path.join(dir, 'agent-sessions', `${safeId}.jsonl`);
    if (fs.existsSync(logFile)) {
      fs.unlinkSync(logFile);
      return { cleared: true, sessionId: safeId };
    }
    return { cleared: false, sessionId: safeId };
  }

  // Built-in Plugin 1: Timetable & ClassIsland Service
  kernel.plugin('builtin:timetable', (ctx) => {
    ctx.provide('timetable', { open: () => openFocusDb(getDataDir()) }, { description: 'SQLite 周课表与今日临时调课服务' });

    ctx.registerTool({
      name: 'get_today_timetable',
      description: '读取今天的完整课表（含当前课程、下节课程和今日临时调课记录）。',
      parameters: { type: 'object', properties: {} },
      execute: () => {
        const db = openFocusDb(getDataDir());
        const live = db.getLiveTimetableStatus();
        return {
          dateYmd: live.dateYmd,
          currentTime: live.currentTime,
          current: live.current ? { subject: live.current.subject, startTime: live.current.startTime, endTime: live.current.endTime, remainingMin: live.current.remainingMin } : null,
          next: live.next ? { subject: live.next.subject, startTime: live.next.startTime, untilMin: live.next.untilMin } : null,
          todayEntries: live.todayEntries.map((e) => ({
            id: e.id,
            time: `${e.startTime}-${e.endTime}`,
            subject: e.subject,
            focusPolicy: e.focusPolicy,
            isOverridden: Boolean(e.isOverridden),
          })),
        };
      },
    });

    ctx.registerTool({
      name: 'swap_today_class',
      description: '仅针对今天临时调换一节或多节课的科目（不修改基础周课表）。如需同时调整多节课，请优先传入 swaps 数组一次完成，也可多次调用。',
      parameters: {
        type: 'object',
        properties: {
          entryId: { type: 'string', description: '单节调课的课程 ID（先调用 get_today_timetable 获取）' },
          subject: { type: 'string', description: '单节调课替换后的新课程名称' },
          swaps: {
            type: 'array',
            description: '批量调课列表（一次调整多节今日课程时使用）',
            items: {
              type: 'object',
              properties: {
                entryId: { type: 'string', description: '要调课的课程 ID' },
                subject: { type: 'string', description: '替换后的新课程名称' },
              },
              required: ['entryId', 'subject'],
            },
          },
        },
      },
      execute: ({ entryId, subject, swaps } = {}) => {
        const db = openFocusDb(getDataDir());
        const list = Array.isArray(swaps) && swaps.length > 0
          ? swaps
          : [{ entryId, subject }];
        const applied = [];
        for (const item of list) {
          const eid = String(item?.entryId || '').trim();
          const subj = String(item?.subject || '').trim();
          if (!eid || !subj) continue;
          db.setOverride({ entryId: eid, subject: subj });
          applied.push({ entryId: eid, subject: subj });
        }
        return {
          ok: applied.length > 0,
          swappedCount: applied.length,
          swapped: applied,
          ...(applied.length === 1 ? { entryId: applied[0].entryId, subject: applied[0].subject } : {}),
          live: db.getLiveTimetableStatus().todayEntries.length,
        };
      },
    });
  });

  // Built-in Plugin 2: Focus Shield & Keep-Awake Service
  kernel.plugin('builtin:focus', (ctx) => {
    ctx.provide('focus', defaultFocusEngine, { description: '专注管控与 macOS 防休眠服务' });

    ctx.registerTool({
      name: 'start_focus_session',
      description: '立即开启专注管控（同时按设置自动开启防休眠与悬浮课表岛）。',
      parameters: {
        type: 'object',
        properties: {
          minutes: { type: 'number', description: '专注时长（分钟，1-480，默认 45）' },
          label: { type: 'string', description: '专注主题名称（例如 物理刷题 / 雅思写作）' },
        },
      },
      execute: ({ minutes = 45, label = '深度专注' }) => {
        const st = defaultFocusEngine.startManualFocus({ minutes, label });
        return { active: st.active, label: st.label, remainingSec: st.remainingSec, powerActive: st.powerActive };
      },
    });

    ctx.registerTool({
      name: 'stop_focus_session',
      description: '结束当前的手动专注会话。',
      parameters: { type: 'object', properties: {} },
      execute: () => {
        const st = defaultFocusEngine.stopManualFocus(true);
        return { active: st.active, powerActive: st.powerActive };
      },
    });

    ctx.registerTool({
      name: 'toggle_keep_awake',
      description: '开启或关闭 macOS 防休眠（caffeinate）。',
      parameters: {
        type: 'object',
        properties: {
          enabled: { type: 'boolean', description: 'true 开启防休眠，false 关闭' },
          minutes: { type: 'number', description: '定时分钟数，0 为持续保持唤醒' },
        },
      },
      execute: ({ enabled = true, minutes = 0 }) => {
        return enabled ? defaultPowerController.start(Number(minutes) || 0) : defaultPowerController.stop();
      },
    });
  });

  // Built-in Plugin 3: SQLite CUE Mistake Bank Service
  kernel.plugin('builtin:cues', (ctx) => {
    ctx.provide('cues', { open: () => openLearningDb(getDataDir()) }, { description: '本地 SQLite 错题库与复习队列' });

    ctx.registerTool({
      name: 'search_cues',
      description: '检索本地 SQLite 错题库（CUE），支持按学科、关键词或仅看待复习。',
      parameters: {
        type: 'object',
        properties: {
          subject: { type: 'string', description: '学科名称（可选）' },
          query: { type: 'string', description: '搜索关键词（可选）' },
          dueOnly: { type: 'boolean', description: '是否仅返回当前待复习的错题' },
          limit: { type: 'number', description: '返回条数上限（默认 10）' },
        },
      },
      execute: ({ subject = '', query = '', dueOnly = false, limit = 10 } = {}) => {
        const db = openLearningDb(getDataDir());
        const stats = db.getStats();
        const safeLimit = Math.min(20, Math.max(1, Number(limit) || 10));
        const queried = db.queryCues({ subject, query, dueOnly: Boolean(dueOnly), limit: safeLimit });
        const items = Array.isArray(queried.items) ? queried.items : [];
        return {
          totalCues: Number(stats.totalCues || queried.total || 0),
          matched: queried.total,
          items: items.map((c) => ({
            id: c.id,
            subject: c.subjectName || '未分类',
            unit: c.unit || '',
            prompt: String(c.prompt || '').slice(0, 120),
            status: c.status || 'active',
            dueAt: c.nextReviewDate || null,
          })),
        };
      },
    });

    ctx.registerTool({
      name: 'create_cue_card',
      description: '在本地 SQLite 错题库中创建一条新的 CUE 复习卡片（需经用户确认后执行）。',
      parameters: {
        type: 'object',
        properties: {
          subject: { type: 'string', description: '学科名称' },
          unit: { type: 'string', description: '章节或单元（可选）' },
          prompt: { type: 'string', description: '题干/提问（必填）' },
          title: { type: 'string', description: '卡片标题（prompt 的兼容别名）' },
          question: { type: 'string', description: '题目（prompt 的兼容别名）' },
          answer: { type: 'string', description: '解答与得分要点' },
        },
        required: ['answer'],
      },
      execute: ({ subject, subjectName, unit = '', prompt, title, question, answer = '' } = {}) => {
        const db = openLearningDb(getDataDir());
        const resolvedSubject = String(subjectName || subject || '未分类').trim() || '未分类';
        const resolvedPrompt = String(prompt || question || title || '').trim();
        if (!resolvedPrompt) throw new Error('缺少题干参数（prompt / title / question）');
        const created = db.createCue({
          subjectName: resolvedSubject,
          unit: String(unit || '').trim(),
          prompt: resolvedPrompt,
          answer: String(answer || ''),
        });
        ctx.emit('cue:created', { id: created?.id, subject: resolvedSubject });
        return {
          created: true,
          id: created?.id,
          subject: created?.subjectName || resolvedSubject,
          unit: created?.unit || '',
          prompt: created?.prompt || resolvedPrompt,
        };
      },
    });

    ctx.registerTool({
      name: 'submit_cue_assessment',
      description: '以严格 Schema 校验的结构化协议提交单张 CUE 卡片的复习评分（替代易出错的纯文本标签），同步更新 FSRS 调度与三色采分点，并向事件总线广播 cue:assessed。',
      parameters: {
        type: 'object',
        properties: {
          cueId: { type: 'string', description: '目标 CUE 卡片 ID（必填）' },
          grade: { type: 'string', enum: ['A', 'B', 'C', 'D', 'SKIP'], description: '评分档位：A(秒过)/B(想起)/C(模糊)/D(忘了)/SKIP(今日跳过)' },
          reason: { type: 'string', description: '简短诊断评语（可选）' },
          independentPoints: { type: 'array', description: '首次独立答出的采分点编号数组（1-based）' },
          hintedPoints: { type: 'array', description: '经提示后答出的采分点编号数组（1-based，黄色）' },
          missedPoints: { type: 'array', description: '未答出的采分点编号数组（1-based，红色）' },
        },
        required: ['cueId', 'grade'],
      },
      execute: ({ cueId, grade, reason = '', independentPoints = [], hintedPoints = [], missedPoints = [] }) => {
        const db = openLearningDb(getDataDir());
        const cleanId = String(cueId || '').trim();
        const normGrade = String(grade || '').trim().toUpperCase();
        const today = new Date().toISOString().slice(0, 10);
        if (normGrade === 'SKIP') {
          if (typeof db.setCueSkipToday === 'function') {
            db.setCueSkipToday(cleanId, today, true);
          }
          ctx.emit('cue:assessed', { cueId: cleanId, grade: 'SKIP', date: today });
          return { ok: true, cueId: cleanId, grade: 'SKIP', deferredDate: today };
        }
        const gradeMap = { A: 4, B: 3, C: 2, D: 1 };
        const statusMap = { A: 'mastered', B: 'recalled', C: 'fuzzy', D: 'forgot' };
        const toNumList = (arr) => (Array.isArray(arr) ? [...new Set(arr.map(Number).filter((n) => Number.isInteger(n) && n > 0))] : []);
        const indep = toNumList(independentPoints);
        const hinted = toNumList(hintedPoints);
        const missed = toNumList(missedPoints);
        // Strict green / yellow / red mutual exclusion check
        const seenPts = new Set();
        for (const p of [...indep, ...hinted, ...missed]) {
          if (seenPts.has(p)) {
            throw new Error(`采分点 #${p} 同时出现在多个颜色分组中（独立/提示/未答出必须严格互斥）`);
          }
          seenPts.add(p);
        }
        // Hinted answers can never be graded as first-attempt independent mastery (A)
        if (hinted.length > 0 && normGrade === 'A') {
          throw new Error('存在提示后答出的采分点（黄色），不能评为首次独立掌握 A 档，请改评 B 或 C');
        }
        const total = Math.max(indep.length + hinted.length + missed.length, 0);
        const pointRecall = total > 0 ? { total, independent: indep, hinted, missed } : undefined;
        const reviewResult = db.recordCueReview({
          cueId: cleanId,
          status: statusMap[normGrade] || 'recalled',
          fsrsGrade: gradeMap[normGrade] || 3,
          note: String(reason || '').trim().slice(0, 300),
          ...(pointRecall ? { pointRecall } : {}),
        });
        ctx.emit('cue:assessed', { cueId: cleanId, grade: normGrade, pointRecall });
        return {
          ok: true,
          cueId: cleanId,
          grade: normGrade,
          fsrsGrade: gradeMap[normGrade],
          pointRecall: pointRecall || null,
          nextReviewDate: reviewResult?.nextReviewDate || null,
        };
      },
    });

    ctx.registerTool({
      name: 'list_study_tasks',
      description: '读取指定日期的学习任务规划状态（含今日待办、周任务池、逾期未完成、时间预算以及当日真实课表课程与空闲时段）。',
      parameters: {
        type: 'object',
        properties: {
          date: { type: 'string', description: '查询日期 YYYY-MM-DD（默认今天）' },
        },
      },
      execute: ({ date } = {}) => {
        const db = openLearningDb(getDataDir());
        const st = db.getTaskPlannerState({ date });
        return {
          date: st.date,
          budget: st.budget,
          todayTasks: st.todayTasks.map((t) => ({
            id: t.id,
            title: t.title,
            status: t.status,
            priorityTier: t.priorityTier,
            isUrgent: Boolean(t.isUrgent),
            durationMinutes: t.durationMinutes,
            actualMinutes: t.actualMinutes || 0,
            courseName: t.courseName || t.subject || '',
            start: t.start || null,
            deadline: t.deadline || null,
            subtasksDone: (t.subtasks || []).filter((s) => s.done).length,
            subtasksTotal: (t.subtasks || []).length,
          })),
          weeklyPoolCount: st.weeklyPool.length,
          overdueCount: st.backlogTasks.length,
          todayCourses: (st.timetableContext?.groupedDayCourses || []).map((c) => ({
            courseId: c.courseId,
            shortName: c.shortName,
            slots: c.slots,
            dueCues: c.dueCues,
          })),
          studySlots: st.timetableContext?.studySlots || [],
        };
      },
    });

    ctx.registerTool({
      name: 'create_study_task',
      description: '在本地任务工作台中创建一条关联课表课程的学习任务（支持优先级、检查项步骤、时间段与循环规则，需经用户确认后执行）。',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: '任务标题（必填）' },
          subject: { type: 'string', description: '所属课程或学科（如 纯数 / Computer Science / Physics）' },
          unit: { type: 'string', description: '章节或单元名称（可选）' },
          date: { type: 'string', description: '任务日期 YYYY-MM-DD（默认今天）' },
          scopeBucket: { type: 'string', enum: ['today', 'weekly', 'inbox'], description: '放入清单（默认 today）' },
          priorityTier: { type: 'string', enum: ['must', 'should', 'could'], description: '优先级（must=必做, should=尽量, could=选做）' },
          isUrgent: { type: 'boolean', description: '是否紧急（用于四象限划分）' },
          category: { type: 'string', enum: ['homework', 'independent', 'cue-review', 'exam', 'note', 'preview', 'other'] },
          start: { type: 'string', description: '开始时间 HH:mm（可选）' },
          deadline: { type: 'string', description: '截止日期 YYYY-MM-DD（可选）' },
          durationMinutes: { type: 'number', description: '预计时长（分钟，默认 25）' },
          subtasks: { type: 'array', items: { type: 'string' }, description: '检查项子步骤列表（可选）' },
          tags: { type: 'array', items: { type: 'string' }, description: '标签列表（可选）' },
          recurrencePreset: { type: 'string', enum: ['none', 'daily', 'weekdays', 'course_days', 'weekly'], description: '循环规则（可选）' },
          type: { type: 'string', description: '任务类型（如 cue-review / unit-review / repair / practice / study）' },
          note: { type: 'string', description: '复习重点与执行说明（可选）' },
          cueIds: { type: 'array', items: { type: 'string' }, description: '关联的 CUE ID 列表（可选）' },
        },
        required: ['title'],
      },
      execute: (args = {}) => {
        const db = openLearningDb(getDataDir());
        // Auto-bind to matching timetable course if subject/title matches
        const tt = db.getTimetableContextForDate(args.date);
        const rawSubj = String(args.subject || '').trim().toLowerCase();
        const matched = rawSubj
          ? tt.courses.find(
              (c) =>
                c.shortName.toLowerCase() === rawSubj ||
                c.cueSubject.toLowerCase() === rawSubj ||
                c.name.toLowerCase().includes(rawSubj),
            )
          : null;
        const enriched = matched
          ? {
              ...args,
              courseId: args.courseId || matched.courseId,
              courseName: args.courseName || matched.shortName,
              courseColor: args.courseColor || matched.color,
              subject: matched.cueSubject || matched.shortName,
              courseWeekdays: matched.weekdays,
            }
          : args;
        const out = db.createManualTasks([enriched]);
        return { created: true, task: out.created[0] || null, totalManualTasks: out.totalManualTasks };
      },
    });
  });

  // Built-in Plugin 7: Local Knowledge Base & PDF Retrieval Service
  kernel.plugin('builtin:kb', (ctx) => {
    ctx.provide('kb', { searchChunks, listDocuments }, { description: '本地 PDF/Markdown 知识库分块检索服务' });
    ctx.registerTool({
      name: 'search_knowledge_base',
      description: '在本地知识库（已导入的 PDF/Markdown/TXT）中检索相关片段并返回页码引用。',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: '检索关键词' },
          limit: { type: 'number', description: '返回片段数（默认 5）' },
        },
        required: ['query'],
      },
      execute: ({ query, limit = 5 }) => {
        const dir = getDataDir();
        const hits = searchChunks(dir, { query, limit: Math.min(10, Number(limit) || 5) });
        return { totalDocs: listDocuments(dir).length, matched: hits.length, chunks: hits };
      },
    });
  });

  // Built-in Plugin 4: Native Floating Window Service
  kernel.plugin('builtin:windows', (ctx) => {
    ctx.provide('windows', { openPresetWindow, closeFloatingWindow }, { description: 'macOS 原生置顶悬浮窗控制服务' });

    const resolveWindowPreset = (raw) => {
      const s = String(raw || '').trim().toLowerCase();
      if (!s) return 'timetable';
      if (WINDOW_PRESETS && WINDOW_PRESETS[s]) return s;
      if (s.includes('ai') || s.includes('快问') || s.includes('助手')) return 'ai-quick';
      if (s.includes('pomodoro') || s.includes('番茄')) return 'pomodoro';
      if (s.includes('focus') || s.includes('专注') || s.includes('守护')) return 'focus-guard';
      if (s.includes('awake') || s.includes('休眠') || s.includes('常亮')) return 'keep-awake';
      if (s.includes('guide') || s.includes('引导') || s.includes('权限')) return 'guide';
      return 'timetable';
    };

    ctx.registerTool({
      name: 'control_lan_host',
      description: '直接开启、关闭、刷新 PIN 或查询 JackYun Desktop 的 LAN 局域网全功能共享主机（45820 端口，支持手机/平板/Android 扫码直连与 LocalDrop）。当用户说「帮我打开 LAN / 开启局域网 / 关闭 LAN」时直接调用此工具。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['start', 'stop', 'status', 'rotate-pin'], description: 'start=开启局域网主机，stop=关闭，status=查询状态，rotate-pin=刷新PIN码' },
          port: { type: 'number', description: '可选端口号，默认 45820' },
        },
      },
      async execute(args = {}) {
        const gw = getLanHostGateway();
        const action = String(args.action || 'start');
        let res;
        if (action === 'start') {
          res = await gw.start({ port: Number.isInteger(args.port) ? args.port : 45820 });
        } else if (action === 'stop') {
          res = await gw.stop();
        } else if (action === 'rotate-pin') {
          res = gw.rotatePin();
        } else {
          res = gw.getStatus();
        }
        return {
          ok: true,
          action,
          running: Boolean(res?.running),
          port: res?.port,
          pin: res?.pin,
          urls: res?.urls || [],
          primaryUrl: res?.primaryUrl || (Array.isArray(res?.urls) ? res.urls[0] : ''),
          bonjourName: res?.bonjourName || '',
          settingsHint: '如需扫描二维码，可前往左侧「设置 (/settings) → JackYun Desktop → 局域网」查看。',
        };
      },
    });

    ctx.registerTool({
      name: 'open_floating_window',
      description: '立即弹出系统级独立置顶悬浮窗（timetable=课表灵动岛，ai-quick=AI悬浮快问，focus-guard=专注守护，pomodoro=悬浮番茄钟，keep-awake=防休眠，guide=快捷引导）。未指定 preset 时默认打开课表灵动岛。',
      parameters: {
        type: 'object',
        properties: {
          preset: {
            type: 'string',
            enum: ['timetable', 'ai-quick', 'focus-guard', 'pomodoro', 'keep-awake', 'guide', 'ai-studio'],
            description: '悬浮窗预设类型，默认为 timetable（课表灵动岛）',
          },
        },
      },
      execute: (args = {}) => {
        const resolved = resolveWindowPreset(args?.preset);
        return openPresetWindow(resolved);
      },
    });

    ctx.registerTool({
      name: 'close_floating_window',
      description: '关闭指定的系统级悬浮窗（timetable/ai-quick/focus-guard/pomodoro/keep-awake/guide）。',
      parameters: {
        type: 'object',
        properties: {
          preset: {
            type: 'string',
            enum: ['timetable', 'ai-quick', 'focus-guard', 'pomodoro', 'keep-awake', 'guide'],
          },
        },
      },
      execute: (args = {}) => {
        const resolved = resolveWindowPreset(args?.preset);
        const target = WINDOW_PRESETS?.[resolved];
        return closeFloatingWindow(target?.id || 'float-timetable');
      },
    });
  });

  // Built-in Plugin 5: Local Markdown Study Notes Filesystem Service
  kernel.plugin('builtin:notes', (ctx) => {
    const notesDir = () => {
      const dir = path.join(getDataDir(), 'study-notes');
      fs.mkdirSync(dir, { recursive: true });
      return dir;
    };
    const safeNoteName = (raw) => {
      const cleaned = String(raw || '').trim().replace(/[^a-zA-Z0-9\u4e00-\u9fa5._-]/g, '_').slice(0, 80);
      if (!cleaned) throw new Error('笔记文件名不能为空');
      return cleaned.endsWith('.md') ? cleaned : `${cleaned}.md`;
    };
    ctx.provide('notes', { notesDir }, { description: '本地 Markdown 学习笔记文件系统服务' });

    ctx.registerTool({
      name: 'list_study_notes',
      description: '列出本机学习笔记目录中的所有 Markdown 笔记文件。',
      parameters: { type: 'object', properties: {} },
      execute: () => {
        const dir = notesDir();
        const files = fs.readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => {
          const st = fs.statSync(path.join(dir, f));
          return { name: f, sizeBytes: st.size, updatedAt: st.mtime.toISOString() };
        });
        return { directory: dir, count: files.length, files };
      },
    });

    ctx.registerTool({
      name: 'read_study_note',
      description: '读取本机学习笔记目录中指定 Markdown 文件的内容。',
      parameters: {
        type: 'object',
        properties: { filename: { type: 'string', description: '笔记文件名（如 physics-notes.md）' } },
        required: ['filename'],
      },
      execute: ({ filename }) => {
        const name = safeNoteName(filename);
        const full = path.join(notesDir(), name);
        if (!fs.existsSync(full)) throw new Error(`未找到笔记文件：${name}`);
        return { filename: name, content: fs.readFileSync(full, 'utf8').slice(0, 20000) };
      },
    });

    ctx.registerTool({
      name: 'write_study_note',
      description: '在用户的本机学习笔记目录中创建或更新一份 Markdown 笔记文件。',
      parameters: {
        type: 'object',
        properties: {
          filename: { type: 'string', description: '笔记文件名（如 alevel-calculus.md）' },
          content: { type: 'string', description: 'Markdown 笔记正文' },
        },
        required: ['filename', 'content'],
      },
      execute: ({ filename, content }) => {
        const name = safeNoteName(filename);
        const full = path.join(notesDir(), name);
        const text = String(content || '').slice(0, 100000);
        atomicWriteFileSync(full, text, { encoding: 'utf8' });
        return { saved: true, filename: name, path: full, bytes: Buffer.byteLength(text, 'utf8') };
      },
    });
  });

  // Built-in Plugin 6: macOS System Telemetry Service
  kernel.plugin('builtin:system', (ctx) => {
    const os = require('node:os');
    ctx.provide('system', { platform: process.platform }, { description: '本机硬件资源与桌面运行态遥测' });
    ctx.registerTool({
      name: 'get_system_status',
      description: '获取当前 Mac 内存、CPU 核心数、运行时长、专注状态与已加载 Cordis 插件概况。',
      parameters: { type: 'object', properties: {} },
      execute: () => ({
        platform: process.platform,
        arch: process.arch,
        cpus: os.cpus().length,
        totalMemGB: Number((os.totalmem() / 1024 ** 3).toFixed(1)),
        freeMemGB: Number((os.freemem() / 1024 ** 3).toFixed(1)),
        uptimeMin: Math.round(os.uptime() / 60),
        keepAwake: defaultPowerController.status().active,
        focusActive: defaultFocusEngine.getStatus().active,
        mountedPlugins: kernel.listPlugins().length,
        registeredTools: kernel.listTools().length,
      }),
    });
    ctx.registerTool({
      name: 'check_and_start_local_ai',
      description: '主动探测本机是否已安装或运行 LM Studio / Ollama / llama.cpp / MLX 等本地大模型服务；若未运行且本机已安装，可自动尝试拉起服务并返回真实探测结果。遇到本地模型离线或进程未启动时应先调用此工具自查，不要直接让用户手动查看。',
      parameters: {
        type: 'object',
        properties: {
          target: { type: 'string', enum: ['auto', 'lmstudio', 'ollama'], description: '自动探测或指定目标（默认 auto）' },
          autoStart: { type: 'boolean', description: '若检测到已安装但未运行，是否自动尝试拉起服务（默认 true）' },
        },
      },
      execute: async (args) => {
        const target = String(args?.target || 'auto').trim().toLowerCase();
        const shouldStart = args?.autoStart !== false;
        if (shouldStart) {
          return autoStartLocalAiServer({ target, force: true, waitMs: 7000 });
        }
        const [discovered, installedRuntimes] = await Promise.all([
          discoverLocalAi().catch(() => ({ servers: [] })),
          detectInstalledLocalRuntimes().catch(() => null),
        ]);
        return { servers: discovered.servers || [], installedRuntimes };
      },
    });
  });

  kernel.plugin('builtin:python-calc', (ctx) => {
    ctx.provide('pythonCalc', { timeoutMs: 8000 }, { description: '安全隔离的 Python 数学/物理/统计计算沙箱' });
    ctx.registerTool({
      name: 'run_python_calc',
      description: '在安全无网络沙箱中运行 Python 3 计算代码（支持 math/cmath/statistics/fractions/decimal/itertools），务必 print() 输出结果，用于高精度验算公式、物理题、统计与微积分近似。',
      parameters: {
        type: 'object',
        properties: {
          code: { type: 'string', description: '待执行的 Python 计算脚本（需使用 print 输出结论）' },
        },
        required: ['code'],
      },
      execute: ({ code }) => runSandboxedPython(code),
    });
  });

  kernel.plugin('builtin:web-research', (ctx) => {
    ctx.provide('webResearch', { provider: 'deepseek-tools-with-ddg-fallback' }, { description: '优先使用 DeepSeek Search/Fetch 官方 API 的网页搜索与 Markdown 正文抓取工具' });
    ctx.registerTool({
      name: 'web_search',
      description: '在互联网上搜索最新技术文档、学术概念或时效性资料（优先走 DeepSeek Search API，支持 site/after 过滤，仅在用户开启「联网搜索」时可用）。',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: '搜索关键词' },
          limit: { type: 'number', description: '返回结果数量（1-12，默认 6）' },
          site: { type: 'string', description: '可选：限定域名，如 docs.python.org 或 github.com' },
          after: { type: 'string', description: '可选：限定起始日期（YYYY-MM-DD）' },
          needContent: { type: 'boolean', description: '是否同时返回网页正文摘要（默认 true）' },
        },
        required: ['query'],
      },
      execute: async ({ query, limit = 6, site = '', after = '', needContent = true }, execCtx) => {
        const q = String(query || '').trim().slice(0, 260);
        if (!q) throw new Error('请提供搜索关键词');
        const cap = Math.max(1, Math.min(12, Number(limit) || 6));
        const dsCfg = resolveDeepSeekConfig(getDataDir());
        if (dsCfg.configured) {
          try {
            const dsRes = await deepseekWebSearch({
              query: q,
              count: cap,
              needContent: needContent !== false,
              site,
              after,
              dataDir: getDataDir(),
              signal: execCtx?.signal || null,
            });
            if (dsRes.ok && dsRes.results.length > 0) {
              return dsRes;
            }
          } catch {
            // Fall through to DuckDuckGo HTML fallback on transient DeepSeek error
          }
        }
        const { html } = await fetchPublicText(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`);
        const items = [];
        const linkRe = /<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
        const snippetRe = /<a[^>]*class="result__snippet"[^>]*>([\s\S]*?)<\/a>/gi;
        const links = [...html.matchAll(linkRe)];
        const snippets = [...html.matchAll(snippetRe)];
        for (let i = 0; i < Math.min(cap, links.length); i += 1) {
          let href = decodeHtmlEntities(links[i][1]);
          const uddg = href.match(/[?&]uddg=([^&]+)/);
          if (uddg) {
            try { href = decodeURIComponent(uddg[1]); } catch {}
          }
          const title = decodeHtmlEntities(links[i][2].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
          const snippet = snippets[i]
            ? decodeHtmlEntities(snippets[i][1].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim()
            : '';
          let domain = '';
          try { domain = new URL(href).hostname.replace(/^www\./i, ''); } catch {}
          if (title && href) items.push({ index: items.length + 1, title, url: href, domain, snippet });
        }
        return {
          provider: 'duckduckgo-html',
          query: q,
          results: items,
          sources: items.map((it) => ({ index: it.index, title: it.title, url: it.url, domain: it.domain, snippet: it.snippet })),
          count: items.length,
        };
      },
    });
    ctx.registerTool({
      name: 'fetch_webpage',
      description: '抓取指定公网 URL 网页并转为干净 Markdown 正文（优先走 DeepSeek Fetch API，禁止访问本地回环与内网 IP）。',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: '公网 http/https 链接' },
          maxChars: { type: 'number', description: '最大提取字符数（默认 10000，最大 24000）' },
        },
        required: ['url'],
      },
      execute: async ({ url, maxChars = 10000 }, execCtx) => {
        const cap = Math.max(500, Math.min(24000, Number(maxChars) || 10000));
        await assertSafePublicUrl(url);
        const dsCfg = resolveDeepSeekConfig(getDataDir());
        if (dsCfg.configured) {
          try {
            const dsRes = await deepseekWebFetch({
              url,
              maxChars: cap,
              dataDir: getDataDir(),
              signal: execCtx?.signal || null,
            });
            if (dsRes.ok && dsRes.content) {
              return dsRes;
            }
          } catch {
            // Fall through to local HTML fetcher
          }
        }
        const { url: finalUrl, html } = await fetchPublicText(url);
        const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
        const title = titleMatch ? decodeHtmlEntities(titleMatch[1].replace(/<[^>]+>/g, '')).trim() : '';
        const cleaned = decodeHtmlEntities(
          html
            .replace(/<script[\s\S]*?<\/script>/gi, ' ')
            .replace(/<style[\s\S]*?<\/style>/gi, ' ')
            .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
            .replace(/<[^>]+>/g, ' '),
        )
          .replace(/\s+/g, ' ')
          .trim();
        let domain = '';
        try { domain = new URL(finalUrl).hostname.replace(/^www\./i, ''); } catch {}
        return {
          provider: 'local-html',
          url: finalUrl,
          title,
          domain,
          content: cleaned.slice(0, cap),
          truncated: cleaned.length > cap,
          sources: [{ index: 1, title: title || domain || finalUrl, url: finalUrl, domain, snippet: cleaned.slice(0, 260) }],
        };
      },
    });
  });

  // Built-in Plugin 7b: DeepSeek-Harness Inspired Read-Only Research & Education Sub-Agents
  kernel.plugin('builtin:subagent', (ctx) => {
    const SUBAGENT_PROMPTS = {
      research: '你是 JackYun 只读专项调研子智能体。请直接调用必要的只读工具完成调研任务，最后输出简洁、准确、带关键事实与来源链接的中文摘要，不要客套。',
      exam_grader: '你是 JackYun 试卷批改子智能体（熟悉 CAIE / Edexcel Mark Scheme）。请按 M1/A1/B1 得分点逐项核对学生作答，明确指出失分原因、标准英文考纲表述与改进建议。',
      knowledge_diagnostician: '你是 JackYun 知识诊断子智能体。请优先检索用户的 CUE 错题库与本地笔记，定位根本概念漏洞、易混淆知识点与前置知识缺口，输出结构化诊断报告。',
      study_planner: '你是 JackYun 学习规划子智能体。请读取今日课表、待办任务与到期 CUE 队列，按剩余时间预算生成可执行、无焦虑的分时段学习计划。',
    };
    ctx.provide('subagent', { maxSubSteps: 4, roles: Object.keys(SUBAGENT_PROMPTS) }, { description: '只读独立调研与教育专业子智能体（调研 / 试卷批改 / 知识诊断 / 学习规划）' });
    ctx.registerTool({
      name: 'spawn_subagent',
      description: '启动一个只读独立专业子智能体执行专项任务（支持 research 调研、exam_grader 试卷批改、knowledge_diagnostician 知识诊断、study_planner 学习规划），完成后返回精简结论与来源，不修改任何本地数据。',
      parameters: {
        type: 'object',
        properties: {
          task: { type: 'string', description: '要委派给子智能体的清晰任务描述' },
          role: { type: 'string', enum: ['research', 'exam_grader', 'knowledge_diagnostician', 'study_planner'], description: '子智能体专业角色（默认 research）' },
          allowWebSearch: { type: 'boolean', description: '是否允许子智能体使用联网搜索（仅在主对话已开启联网时有效）' },
          maxSteps: { type: 'number', description: '最大推理步数（1-4，默认 3）' },
        },
        required: ['task'],
      },
      execute: async ({ task, role = 'research', allowWebSearch: subWeb = true, maxSteps = 3 }, execCtx) => {
        const cleanTask = String(task || '').trim();
        if (!cleanTask) throw new Error('请提供子智能体任务描述');
        if (execCtx?.isSubagent) {
          throw new Error('子智能体不能再次嵌套创建子智能体');
        }
        const subBudget = Math.max(1, Math.min(4, Number(maxSteps) || 3));
        const subAllowWeb = Boolean(execCtx?.allowWebSearch && subWeb);
        const roleKey = SUBAGENT_PROMPTS[role] ? role : 'research';
        const subMessages = [
          {
            role: 'system',
            content: SUBAGENT_PROMPTS[roleKey],
          },
          { role: 'user', content: cleanTask },
        ];
        const subRes = await executeAgentLoop({
          sessionId: `${execCtx?.sessionId || 'sub'}-child-${Date.now().toString(36)}`,
          resolvedModelSpec: execCtx?.resolvedModelSpec || '',
          target: execCtx?.target || null,
          workingMessages: subMessages,
          mode: 'read-only',
          stepBudget: subBudget,
          startStep: 0,
          temperature: 0.25,
          enableThinking: false,
          thinkingEffort: 'off',
          allowWebSearch: subAllowWeb,
          toolsEnabled: true,
          permissionMode: 'turbo',
          readGuardrail: 'auto',
          activeRoute: execCtx?.activeRoute || '',
          toolTrace: [],
          initialReasoning: '',
          signal: execCtx?.signal || null,
          onEvent: null,
          chatFn: execCtx?.chatFn || null,
          isSubagent: true,
        });
        const sources = [];
        for (const tr of subRes.toolTrace || []) {
          const list = tr?.output?.result?.sources;
          if (Array.isArray(list)) {
            for (const s of list) {
              if (s?.url && !sources.some((x) => x.url === s.url)) sources.push(s);
            }
          }
        }
        ctx.emit('subagent:completed', { role: roleKey, toolCount: subRes.toolTrace?.length || 0 });
        return {
          ok: true,
          role: roleKey,
          summary: String(subRes.content || '').slice(0, 4000),
          toolCount: Array.isArray(subRes.toolTrace) ? subRes.toolTrace.length : 0,
          sources: sources.slice(0, 12),
        };
      },
    });
  });

  // Built-in Plugin 7c: Natural-Language Plugin Creator (P2 Creator Mode)
  kernel.plugin('builtin:plugin-creator', (ctx) => {
    ctx.provide('pluginCreator', { targetDir: 'plugins' }, { description: '通过自然语言生成并安装独立交互式 JackYun 学习插件（需用户确认）' });
    ctx.registerTool({
      name: 'create_learning_plugin',
      description: '根据用户自然语言需求生成一个可安装的独立交互式 JackYun 学习工具插件（如三角函数交点练习器、公式推导交互画板），写入本机 plugins 目录（需经用户确认后执行）。',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: '插件唯一英文 ID（仅小写字母、数字、短横线，如 trig-intersections）' },
          name: { type: 'string', description: '插件显示名称' },
          description: { type: 'string', description: '一句话功能简介' },
          htmlContent: { type: 'string', description: '完整自包含的单文件 HTML/CSS/JS 交互界面代码' },
        },
        required: ['id', 'name', 'htmlContent'],
      },
      execute: ({ id, name, description = '', htmlContent }) => {
        const cleanId = String(id || '').trim().toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 48);
        if (!cleanId || cleanId.length < 2) throw new Error('插件 ID 无效，请使用小写字母与短横线');
        const dir = getDataDir();
        if (!dir) throw new Error('桌面数据目录未初始化');
        const pluginDir = path.join(dir, 'plugins', cleanId);
        ensurePrivateDirSync(pluginDir);
        const manifest = {
          id: cleanId,
          name: String(name || cleanId).trim().slice(0, 60),
          version: '1.0.0',
          description: String(description || '由 JackYun Creator Mode 自动生成的交互式学习插件').trim().slice(0, 200),
          entry: 'index.html',
          kind: 'module',
          createdBy: 'jackyun-creator-mode',
          createdAt: new Date().toISOString(),
        };
        atomicWriteFileSync(path.join(pluginDir, 'manifest.json'), JSON.stringify(manifest, null, 2), { encoding: 'utf8' });
        atomicWriteFileSync(path.join(pluginDir, 'index.html'), String(htmlContent || ''), { encoding: 'utf8' });
        ctx.emit('plugin:created', { id: cleanId, name: manifest.name, dir: pluginDir });
        return {
          ok: true,
          installed: true,
          id: cleanId,
          name: manifest.name,
          pluginDir,
          openPath: `/plugins?open=${encodeURIComponent(cleanId)}`,
        };
      },
    });
  });

  // Built-in Plugin 7d: Persistent Learning Goals, Background Jobs & Event-driven Agent
  registerGoalsJobsPlugin(kernel, getDataDir);

  // Built-in Plugin 8: Codex / DeepMind Structured Multi-Step Planner
  kernel.plugin('builtin:planner', (ctx) => {
    ctx.provide('planner', { getPlan: (sid) => sessionPlans.get(normalizeSessionId(sid)) || null }, { description: '结构化多步任务规划与进度清单（Codex / DeepMind 级）' });
    ctx.registerTool({
      name: 'update_plan',
      description: '在执行复杂或多步骤任务时，创建或实时更新结构化执行计划清单（每步标注 pending / in_progress / completed），让用户清晰看到当前进度。',
      parameters: {
        type: 'object',
        properties: {
          explanation: { type: 'string', description: '当前阶段说明或计划变更原因（可选）' },
          plan: {
            type: 'array',
            description: '有序步骤列表（建议 2-8 步，同一时刻最多 1 步为 in_progress）',
            items: {
              type: 'object',
              properties: {
                step: { type: 'string', description: '简洁具体的步骤描述' },
                status: { type: 'string', enum: ['pending', 'in_progress', 'completed'] },
              },
              required: ['step', 'status'],
            },
          },
        },
        required: ['plan'],
      },
      execute: ({ explanation = '', plan = [] } = {}, callCtx = {}) => {
        const sid = normalizeSessionId(callCtx.sessionId || 'default');
        const cleanPlan = (Array.isArray(plan) ? plan : [])
          .slice(0, 12)
          .map((item) => ({
            step: String(item?.step || '').trim().slice(0, 140),
            status: ['pending', 'in_progress', 'completed'].includes(item?.status) ? item.status : 'pending',
          }))
          .filter((item) => item.step);
        const state = {
          explanation: String(explanation || '').trim().slice(0, 240),
          plan: cleanPlan,
          completed: cleanPlan.filter((i) => i.status === 'completed').length,
          total: cleanPlan.length,
          updatedAt: new Date().toISOString(),
        };
        sessionPlans.delete(sid);
        sessionPlans.set(sid, state);
        if (sessionPlans.size > 100) {
          const oldestKey = sessionPlans.keys().next().value;
          if (oldestKey !== undefined) sessionPlans.delete(oldestKey);
        }
        return { ok: true, ...state };
      },
    });
  });

  // Built-in Plugin 9: Controlled Local Workspace Codebase Inspector (Read-Only Allowlist)
  kernel.plugin('builtin:workspace', (ctx) => {
    ctx.provide('workspace', { listRoots: listWorkspaceRoots }, { description: '受控只读本地代码/资料工作区检视服务（白名单沙箱）' });

    ctx.registerTool({
      name: 'list_workspace_files',
      description: '列出已授权本地工作区目录中的文件与子目录结构（只读，自动跳过 node_modules/.git 与敏感文件）。',
      parameters: {
        type: 'object',
        properties: {
          rootId: { type: 'string', description: '工作区 ID 或名称（可选，默认第一个已授权工作区）' },
          subPath: { type: 'string', description: '相对路径或授权目录内的绝对路径（可选）' },
          maxDepth: { type: 'number', description: '最大遍历深度（1-5，默认 2）' },
          limit: { type: 'number', description: '返回条目上限（默认 80，最大 150）' },
        },
      },
      execute: ({ rootId = '', subPath = '', maxDepth = 2, limit = 80 } = {}) => {
        const { realPath, root } = resolveAuthorizedWorkspaceTarget(subPath, rootId);
        const st = fs.statSync(realPath);
        if (!st.isDirectory()) throw new Error(`目标不是目录：${realPath}`);
        const depthCap = Math.max(1, Math.min(5, Number(maxDepth) || 2));
        const itemCap = Math.max(1, Math.min(150, Number(limit) || 80));
        const entries = [];
        const walk = (dir, depth) => {
          if (entries.length >= itemCap || depth > depthCap) return;
          let children = [];
          try { children = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
          children.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
          for (const child of children) {
            if (entries.length >= itemCap) break;
            if (child.isDirectory() && SKIP_WORKSPACE_DIRS.has(child.name)) continue;
            if (!child.isDirectory() && SENSITIVE_FILE_RE.test(child.name)) continue;
            const full = path.join(dir, child.name);
            const rel = path.relative(root.path, full);
            entries.push({
              path: rel,
              type: child.isDirectory() ? 'dir' : 'file',
            });
            if (child.isDirectory() && depth < depthCap) {
              walk(full, depth + 1);
            }
          }
        };
        walk(realPath, 1);
        return { rootId: root.id, rootLabel: root.label, rootPath: root.path, count: entries.length, truncated: entries.length >= itemCap, entries };
      },
    });

    ctx.registerTool({
      name: 'read_workspace_file',
      description: '读取已授权本地工作区中指定代码或文本文件的行范围内容（只读，带行号）。',
      parameters: {
        type: 'object',
        properties: {
          filePath: { type: 'string', description: '相对工作区的路径或授权目录内的绝对路径（必填）' },
          rootId: { type: 'string', description: '工作区 ID 或名称（可选）' },
          startLine: { type: 'number', description: '起始行号（1-indexed，默认 1）' },
          endLine: { type: 'number', description: '结束行号（默认 startLine + 199，单次最多 400 行）' },
        },
        required: ['filePath'],
      },
      execute: ({ filePath, rootId = '', startLine = 1, endLine } = {}) => {
        const { realPath, root } = resolveAuthorizedWorkspaceTarget(filePath, rootId);
        const base = path.basename(realPath);
        if (SENSITIVE_FILE_RE.test(base)) {
          throw new Error(`安全沙箱拦截：禁止读取敏感配置文件或密钥（${base}）`);
        }
        const st = fs.statSync(realPath);
        if (!st.isFile()) throw new Error(`目标不是文件：${realPath}`);
        if (st.size > 2 * 1024 * 1024) throw new Error('文件超过 2MB 文本读取上限，请改用 search_workspace_text 检索关键词');
        const buf = fs.readFileSync(realPath);
        if (buf.subarray(0, Math.min(buf.length, 4096)).includes(0)) {
          throw new Error('检测到二进制文件，暂不支持直接按文本读取');
        }
        const lines = buf.toString('utf8').split(/\r?\n/);
        const start = Math.max(1, Number(startLine) || 1);
        const end = Math.min(lines.length, Math.max(start, Number(endLine) || start + 199), start + 399);
        const snippet = lines.slice(start - 1, end).map((l, idx) => `${start + idx}: ${l}`).join('\n').slice(0, 24_000);
        return {
          rootId: root.id,
          path: path.relative(root.path, realPath),
          totalLines: lines.length,
          startLine: start,
          endLine: end,
          content: snippet,
        };
      },
    });

    ctx.registerTool({
      name: 'search_workspace_text',
      description: '在已授权本地工作区中按关键词快速检索代码或文档内容，返回匹配文件路径与行号（只读）。',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: '要搜索的关键词（必填）' },
          rootId: { type: 'string', description: '工作区 ID 或名称（可选）' },
          subPath: { type: 'string', description: '限定子目录（可选）' },
          limit: { type: 'number', description: '最大匹配条数（默认 30，最大 60）' },
        },
        required: ['query'],
      },
      execute: ({ query, rootId = '', subPath = '', limit = 30 } = {}) => {
        const q = String(query || '').trim();
        if (!q) throw new Error('请提供搜索关键词');
        const qLower = q.toLowerCase();
        const { realPath, root } = resolveAuthorizedWorkspaceTarget(subPath, rootId);
        const cap = Math.max(1, Math.min(60, Number(limit) || 30));
        const matches = [];
        let scannedFiles = 0;
        const walk = (dir) => {
          if (matches.length >= cap || scannedFiles >= 400) return;
          let children = [];
          try { children = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
          for (const child of children) {
            if (matches.length >= cap || scannedFiles >= 400) break;
            const full = path.join(dir, child.name);
            if (child.isDirectory()) {
              if (!SKIP_WORKSPACE_DIRS.has(child.name)) walk(full);
              continue;
            }
            if (SENSITIVE_FILE_RE.test(child.name)) continue;
            let st;
            try { st = fs.statSync(full); } catch { continue; }
            if (!st.isFile() || st.size > 512 * 1024) continue;
            scannedFiles += 1;
            let buf;
            try { buf = fs.readFileSync(full); } catch { continue; }
            if (buf.subarray(0, Math.min(buf.length, 2048)).includes(0)) continue;
            const lines = buf.toString('utf8').split(/\r?\n/);
            for (let i = 0; i < lines.length; i += 1) {
              if (lines[i].toLowerCase().includes(qLower)) {
                matches.push({
                  path: path.relative(root.path, full),
                  line: i + 1,
                  text: lines[i].trim().slice(0, 200),
                });
                if (matches.length >= cap) break;
              }
            }
          }
        };
        walk(realPath);
        return { rootId: root.id, query: q, scannedFiles, matched: matches.length, matches };
      },
    });

    // Codex-grade Unified Diff + File Checkpoint Rollback helpers
    const MAX_CHECKPOINTS = 60;
    const DANGEROUS_CMD_RE = /\b(sudo|mkfs|shutdown|reboot|halt|poweroff|diskutil\s+erase)\b|rm\s+-[a-z]*r[a-z]*f\s+\/(?:\s|$)|:\(\)\s*\{|dd\s+if=.*of=\/dev\/|(?:curl|wget)[^|\n]+\|\s*(?:ba)?sh/i;

    function buildSimpleUnifiedDiff(beforeStr, afterStr, relPath) {
      const a = String(beforeStr || '').split(/\r?\n/);
      const b = String(afterStr || '').split(/\r?\n/);
      let prefix = 0;
      while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix += 1;
      let suffix = 0;
      while (
        suffix < a.length - prefix &&
        suffix < b.length - prefix &&
        a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
      ) {
        suffix += 1;
      }
      const removed = a.slice(prefix, a.length - suffix);
      const added = b.slice(prefix, b.length - suffix);
      const ctxBefore = a.slice(Math.max(0, prefix - 2), prefix);
      const ctxAfter = a.slice(a.length - suffix, Math.min(a.length, a.length - suffix + 2));
      const lines = [
        `--- a/${relPath}`,
        `+++ b/${relPath}`,
        `@@ -${Math.max(1, prefix - ctxBefore.length + 1)},${ctxBefore.length + removed.length + ctxAfter.length} +${Math.max(1, prefix - ctxBefore.length + 1)},${ctxBefore.length + added.length + ctxAfter.length} @@`,
        ...ctxBefore.map((l) => ` ${l}`),
        ...removed.map((l) => `-${l}`),
        ...added.map((l) => `+${l}`),
        ...ctxAfter.map((l) => ` ${l}`),
      ];
      return {
        diffText: lines.join('\n').slice(0, 12_000),
        addedLines: added.length,
        removedLines: removed.length,
      };
    }

    function resolveAuthorizedWritablePath(relTarget, rootId = '') {
      const raw = String(relTarget || '').trim();
      if (!raw) throw new Error('请提供目标文件路径');
      const roots = listWorkspaceRoots().filter((r) => r.exists);
      if (roots.length === 0) {
        throw new Error('尚未授权任何本地工作区目录。请先在工作区设置中添加目录。');
      }
      const root = rootId
        ? roots.find((r) => r.id === rootId || r.label === rootId || r.path === rootId)
        : roots[0];
      if (!root) throw new Error(`未找到已授权工作区：${rootId}`);
      const rootReal = fs.realpathSync(root.path);
      const absTarget = path.resolve(rootReal, raw);
      const rel = path.relative(rootReal, absTarget);
      if (rel.startsWith('..') || path.isAbsolute(rel)) {
        throw new Error('安全沙箱拦截：禁止访问授权工作区之外的路径');
      }
      const base = path.basename(absTarget);
      if (SENSITIVE_FILE_RE.test(base)) {
        throw new Error(`安全沙箱拦截：禁止修改敏感配置文件或密钥（${base}）`);
      }
      return { absPath: absTarget, relPath: rel, root };
    }

    function saveFileCheckpoint(absPath, relPath) {
      const existed = fs.existsSync(absPath);
      const previousContent = existed ? fs.readFileSync(absPath, 'utf8') : '';
      const id = `cp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      if (fileCheckpoints.size >= MAX_CHECKPOINTS) {
        const oldest = fileCheckpoints.keys().next().value;
        if (oldest) fileCheckpoints.delete(oldest);
      }
      fileCheckpoints.set(id, { id, absPath, relPath, existed, previousContent, createdAt: Date.now() });
      return { id, existed, previousContent };
    }

    ctx.registerTool({
      name: 'edit_workspace_file',
      description: '在已授权本地工作区中精确替换文件片段（生成红绿 Unified Diff 并自动保存可回滚检查点）。',
      parameters: {
        type: 'object',
        properties: {
          filePath: { type: 'string', description: '相对工作区根路径的文件路径（必填）' },
          target: { type: 'string', description: '要被替换的原始精确文本片段（必填）' },
          replacement: { type: 'string', description: '替换后的新文本（必填）' },
          rootId: { type: 'string', description: '工作区 ID 或名称（可选）' },
        },
        required: ['filePath', 'target', 'replacement'],
      },
      execute: ({ filePath, target, replacement, rootId = '' } = {}) => {
        const { absPath, relPath, root } = resolveAuthorizedWritablePath(filePath, rootId);
        if (!fs.existsSync(absPath)) throw new Error(`文件不存在：${relPath}`);
        const orig = fs.readFileSync(absPath, 'utf8');
        const targetStr = String(target ?? '');
        const replStr = String(replacement ?? '');
        if (!targetStr) throw new Error('target 不能为空');
        if (!orig.includes(targetStr)) {
          throw new Error(`在 ${relPath} 中未找到完全匹配的 target 片段，请先 read_workspace_file 核对内容`);
        }
        const cp = saveFileCheckpoint(absPath, relPath);
        const updated = orig.replace(targetStr, replStr);
        fs.writeFileSync(absPath, updated, 'utf8');
        const diff = buildSimpleUnifiedDiff(orig, updated, relPath);
        return {
          ok: true,
          rootId: root.id,
          path: relPath,
          checkpointId: cp.id,
          ...diff,
        };
      },
    });

    ctx.registerTool({
      name: 'write_workspace_file',
      description: '在已授权本地工作区中新建或覆写文本文件（生成红绿 Unified Diff 并自动保存可回滚检查点）。',
      parameters: {
        type: 'object',
        properties: {
          filePath: { type: 'string', description: '相对工作区根路径的文件路径（必填）' },
          content: { type: 'string', description: '完整文件内容（必填）' },
          rootId: { type: 'string', description: '工作区 ID 或名称（可选）' },
        },
        required: ['filePath', 'content'],
      },
      execute: ({ filePath, content, rootId = '' } = {}) => {
        const { absPath, relPath, root } = resolveAuthorizedWritablePath(filePath, rootId);
        const cp = saveFileCheckpoint(absPath, relPath);
        const nextStr = String(content ?? '');
        fs.mkdirSync(path.dirname(absPath), { recursive: true });
        fs.writeFileSync(absPath, nextStr, 'utf8');
        const diff = buildSimpleUnifiedDiff(cp.previousContent, nextStr, relPath);
        return {
          ok: true,
          created: !cp.existed,
          rootId: root.id,
          path: relPath,
          checkpointId: cp.id,
          ...diff,
        };
      },
    });

    ctx.registerTool({
      name: 'run_workspace_command',
      description: '在已授权本地工作区目录中受控执行终端命令（如 python3、node、pytest、git status 等），返回标准输出与退出码。',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string', description: '要执行的 Shell 命令（必填）' },
          rootId: { type: 'string', description: '工作区 ID 或名称（可选）' },
          timeoutMs: { type: 'number', description: '超时时间毫秒（默认 15000，最大 30000）' },
        },
        required: ['command'],
      },
      execute: ({ command, rootId = '', timeoutMs = 15000 } = {}) => {
        const cmd = String(command || '').trim();
        if (!cmd) throw new Error('请提供要执行的命令');
        if (DANGEROUS_CMD_RE.test(cmd)) {
          throw new Error('安全沙箱拦截：禁止执行高危破坏性系统命令');
        }
        const roots = listWorkspaceRoots().filter((r) => r.exists);
        if (roots.length === 0) {
          throw new Error('尚未授权任何本地工作区目录，无法执行工作区命令');
        }
        const root = rootId
          ? roots.find((r) => r.id === rootId || r.label === rootId || r.path === rootId)
          : roots[0];
        if (!root) throw new Error(`未找到已授权工作区：${rootId}`);
        const cwd = fs.realpathSync(root.path);
        const capTimeout = Math.max(1000, Math.min(30_000, Number(timeoutMs) || 15_000));
        const t0 = Date.now();
        const child = spawnSync('/bin/zsh', ['-lc', cmd], {
          cwd,
          encoding: 'utf8',
          timeout: capTimeout,
          maxBuffer: 256 * 1024,
        });
        const durationMs = Date.now() - t0;
        const exitCode = typeof child.status === 'number' ? child.status : -1;
        return {
          ok: exitCode === 0 && !child.error,
          command: cmd,
          cwd: root.label || cwd,
          exitCode,
          durationMs,
          stdout: String(child.stdout || '').slice(0, 12_000),
          stderr: String(child.stderr || (child.error ? child.error.message : '')).slice(0, 6_000),
        };
      },
    });
  });

  // Built-in Plugin 10: Cross-Conversation Persistent AI Memory (Open WebUI / OpenClaw style)
  kernel.plugin('builtin:memory', (ctx) => {
    ctx.provide('memory', { open: () => openAiMemoryDb(getDataDir()) }, { description: '跨对话持久化长期记忆库（偏好、学科薄弱点与长期目标）' });
    ctx.registerTool({
      name: 'recall_memories',
      description: '检索用户的跨对话长期记忆（学习偏好、薄弱科目、项目背景与历史重要事实）。',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: '关键词（可选，留空返回全部已启用记忆）' },
          category: { type: 'string', enum: ['study', 'preference', 'project', 'fact'], description: '分类筛选（可选）' },
        },
      },
      execute: ({ query = '', category = '' } = {}) => {
        const store = openAiMemoryDb(getDataDir());
        const items = store.listMemories({ query, category, enabledOnly: true, limit: 40 });
        return { count: items.length, memories: items };
      },
    });
    ctx.registerTool({
      name: 'remember_fact',
      description: '将用户的长期偏好、学习目标、薄弱知识点或重要背景写入本地跨对话长期记忆库。',
      parameters: {
        type: 'object',
        properties: {
          content: { type: 'string', description: '简洁明确的长期记忆条目（1-2 句话）' },
          category: { type: 'string', enum: ['study', 'preference', 'project', 'fact'], description: '记忆分类（默认 fact）' },
        },
        required: ['content'],
      },
      execute: ({ content, category = 'fact' } = {}) => {
        const store = openAiMemoryDb(getDataDir());
        const saved = store.addMemory({ content, category, source: 'agent' });
        return { saved: true, memory: saved };
      },
    });
    ctx.registerTool({
      name: 'forget_memory',
      description: '按记忆 ID 删除一条不再适用的跨对话长期记忆。',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: '要删除的记忆 ID（可先调用 recall_memories 获取）' },
        },
        required: ['id'],
      },
      execute: ({ id } = {}) => {
        const store = openAiMemoryDb(getDataDir());
        return store.deleteMemory(id);
      },
    });
  });

  kernel.plugin('builtin:mcp-bridge', (ctx) => {
    ctx.provide('mcpBridge', { protocol: 'json-rpc-2.0' }, { description: 'Model Context Protocol 外部工具与资源动态桥接服务' });
    ctx.registerTool({
      name: 'mcp_list_resources',
      description: '列出所有已连接 MCP 服务暴露的外部资源（Resources）与提示词模板（Prompts）。',
      parameters: { type: 'object', properties: {} },
      execute: () => ({
        resources: mcpManager.listAllResources(),
        prompts: mcpManager.listAllPrompts(),
      }),
    });
    ctx.registerTool({
      name: 'mcp_read_resource',
      description: '读取已连接 MCP 服务提供的指定资源 URI 内容。',
      parameters: {
        type: 'object',
        properties: {
          serverId: { type: 'string', description: 'MCP 服务 ID' },
          uri: { type: 'string', description: '资源 URI' },
        },
        required: ['serverId', 'uri'],
      },
      execute: ({ serverId, uri }) => mcpManager.readMcpResource(serverId, uri),
    });
  });
  mcpManager.mountOnKernel(kernel);

  function syncInstalledPluginAgentTools() {
    const dir = getDataDir();
    if (!dir) return;
    const pkgStore = path.join(dir, 'packages');
    const desired = new Map();

    if (fs.existsSync(pkgStore)) {
      let entries = [];
      try {
        entries = fs.readdirSync(pkgStore, { withFileTypes: true });
      } catch {
        entries = [];
      }
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const pkgId = entry.name;
        const statePath = path.join(pkgStore, pkgId, 'state.json');
        if (!fs.existsSync(statePath)) continue;
        try {
          const state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
          if (state.enabled === false || !state.active) continue;
          const activeDir = path.join(pkgStore, pkgId, 'versions', state.active);
          const manifestPath = path.join(activeDir, 'manifest.json');
          if (!fs.existsSync(manifestPath)) continue;
          const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
          if (Array.isArray(manifest.agentTools) && manifest.agentTools.length > 0 && manifest.backend) {
            desired.set(pkgId, { version: state.active, activeDir, manifest });
          }
        } catch {
          // Ignore malformed package manifest/state
        }
      }
    }

    for (const [oldId] of [...mountedPluginVersions.entries()]) {
      if (!desired.has(oldId) || mountedPluginVersions.get(oldId)?.version !== desired.get(oldId)?.version) {
        kernel.disposePlugin(`plugin:${oldId}`);
        for (const tName of [...pluginWriteTools]) {
          if (tName.startsWith(`plugin__${oldId.replace(/[^a-zA-Z0-9_]/g, '_')}__`)) {
            pluginWriteTools.delete(tName);
          }
        }
        mountedPluginVersions.delete(oldId);
      }
    }

    for (const [pkgId, info] of desired.entries()) {
      if (mountedPluginVersions.has(pkgId)) continue;
      const safePkgSeg = pkgId.replace(/[^a-zA-Z0-9_]/g, '_');
      kernel.plugin(`plugin:${pkgId}`, (ctx) => {
        ctx.provide(`plugin:${pkgId}`, { version: info.version }, { description: `插件 ${info.manifest.name || pkgId} Agent 扩展工具` });
        for (const tool of info.manifest.agentTools) {
          if (!tool || !tool.name) continue;
          const safeToolSeg = String(tool.name).replace(/[^a-zA-Z0-9_]/g, '_');
          const fullName = `plugin__${safePkgSeg}__${safeToolSeg}`;
          if (tool.requiresApproval || tool.access === 'write') {
            pluginWriteTools.add(fullName);
          }
          ctx.registerTool({
            name: fullName,
            description: `[插件:${info.manifest.name || pkgId}] ${tool.description || tool.name}`,
            parameters: tool.parameters && typeof tool.parameters === 'object' ? tool.parameters : { type: 'object', properties: {} },
            execute: async (args = {}) => {
              const record = await defaultSidecarManager.ensureStarted({
                moduleId: pkgId,
                packageDir: info.activeDir,
                backend: info.manifest.backend,
                dataDir: dir,
              });
              const proxied = await defaultSidecarManager.proxyRequest(record, {
                method: 'POST',
                targetPath: tool.endpoint || '/tool',
                headers: { 'Content-Type': 'application/json' },
                bodyBuf: Buffer.from(JSON.stringify(args || {}), 'utf8'),
              });
              const text = Buffer.from(proxied.body || '').toString('utf8');
              if (proxied.statusCode >= 400) {
                throw new Error(`插件工具返回 HTTP ${proxied.statusCode}：${text.slice(0, 200)}`);
              }
              try {
                return JSON.parse(text);
              } catch {
                return { text };
              }
            },
          });
        }
      });
      mountedPluginVersions.set(pkgId, { version: info.version });
    }
  }

  function buildHarnessSystemPrompt(basePrompt, { allowWebSearch = false } = {}) {
    const toolList = kernel.listTools().filter((t) => allowWebSearch || !isNetworkTool(t.name));
    const schemaText = toolList
      .map((t) => `- ${t.name}: ${t.description} 参数: ${JSON.stringify(t.parameters)}`)
      .join('\n');
    return `${basePrompt || '你是 JackYun Desktop 的智能执行助手。'}

你运行在 JackYun Agent Harness（Cordis 插件微内核 + MCP）的多步自主执行循环（ReAct Loop）之上，可以调用以下真实桌面工具：
${schemaText}

【Codex / DeepMind 级多步与多工具执行规范】
1. **复杂任务先规划**：遇到需要 3 步以上或多工具协作的任务（如代码仓库分析、跨资料学习规划、多步外部 MCP 查询）时，可先调用 update_plan 建立清晰步骤清单，并在推进过程中更新每步状态。
2. 你可以**在一轮中同时调用多个工具**，也可以连续多轮循环调用工具，直到用户的全部目标 100% 完成后再输出最终答复。
3. 如果当前模型支持原生函数调用（Function Calling / tool_calls），请优先使用原生工具调用；若不支持原生工具调用且需要查询或操作真实桌面数据时，也可输出一个或多个如下标签（可连续输出多行以批量调用）：
<tool_call>{"name":"工具名","args":{...}}</tool_call>
4. 当用户要求批量修改多项数据（例如把今天多节课调为自习、创建多个任务或卡片）时，务必先读取现状确认全部目标 ID，然后通过批量参数（如 swap_today_class 的 swaps 数组）或一次/多轮调用完成**全部**目标，绝不能只改第一项就提前结束。
5. **优先利用已挂载能力**：当用户提及项目代码、文档或外部工具时，主动检查并调用已授权的本地工作区工具（list_workspace_files / read_workspace_file / search_workspace_text）、已连接的 mcp__* 工具或 mcp_list_resources。
6. **主动自查而非死板甩手**：当涉及本机进程、本地模型服务（如 LM Studio / Ollama）、状态或本地数据时，不要直接让用户自己去查或手动敲命令；只要有对应只读/自检工具（如 check_and_start_local_ai、get_system_status 等），应先主动调用工具探测并尝试拉起，再基于真实结果向用户汇报。
7. 用户拒绝的操作没有执行，不要当作成功或擅自重复；若用户意图、目标课程 ID、日期或修改内容不明确，先提问或读取数据核对，不要猜测。只有收到对应工具的成功结果后才能声称已修改或已保存。如果不需要工具，直接正常回答。
8. **严禁直接贴出工具返回的原始 JSON / 代码块**：调用工具拿到结果后，必须用自然、简洁的人话总结核心信息给用户（例如「已为你打开悬浮窗」「当前有 3 项待办：…」），**不要**把工具返回的原始 JSON、字段名、状态对象或 \`\`\`json 代码块直接输出给用户（除非用户明确要求查看原始 JSON/代码）。`;
  }

  function extractToolCalls(text) {
    const out = [];
    const src = String(text || '');
    // 1. Standard JSON inside <tool_call>{...}</tool_call> (supports both "args" and "arguments")
    const jsonMatches = src.matchAll(/<tool_call>\s*(\{[\s\S]*?\})\s*<\/tool_call>/gi);
    for (const m of jsonMatches) {
      try {
        const parsed = JSON.parse(m[1]);
        if (parsed && typeof parsed.name === 'string' && parsed.name.trim()) {
          const rawArgs = parsed.args ?? parsed.arguments;
          let args = {};
          if (rawArgs && typeof rawArgs === 'object') args = rawArgs;
          else if (typeof rawArgs === 'string') {
            try { args = JSON.parse(rawArgs); } catch {}
          }
          out.push({
            id: `xml_${out.length}_${Date.now()}`,
            name: parsed.name.trim(),
            args,
          });
        }
      } catch {
        // Ignore malformed JSON tool_call tag
      }
    }
    // 2. Qwen3 / Qwen3.5 native XML format: <function=tool_name><parameter=k>v</parameter></function>
    if (out.length === 0) {
      const fnMatches = src.matchAll(/<function=([a-zA-Z0-9_:-]+)>([\s\S]*?)<\/function>/gi);
      for (const fm of fnMatches) {
        const fnName = String(fm[1] || '').trim();
        if (!fnName) continue;
        const args = {};
        const paramMatches = String(fm[2] || '').matchAll(/<parameter=([a-zA-Z0-9_:-]+)>\s*([\s\S]*?)\s*<\/parameter>/gi);
        for (const pm of paramMatches) {
          const pKey = String(pm[1] || '').trim();
          const pVal = String(pm[2] || '').trim();
          if (!pKey) continue;
          try { args[pKey] = JSON.parse(pVal); } catch { args[pKey] = pVal; }
        }
        out.push({
          id: `qwen_xml_${out.length}_${Date.now()}`,
          name: fnName,
          args,
        });
      }
    }
    // 3. Fenced JSON code blocks or unclosed </tool_call> emitted by local models (e.g. Qwen3.5-4B-MLX)
    //    Only accept calls whose `name` matches an actual registered tool to avoid hijacking normal code blocks.
    if (out.length === 0) {
      const knownTools = new Set(kernel.listTools().map((t) => t.name));
      const candidateBodies = [];
      for (const m of src.matchAll(/```(?:json|tool_call)?\s*(\{[\s\S]*?\})\s*(?:<\/tool_call>)?\s*```/gi)) {
        candidateBodies.push(m[1]);
      }
      for (const m of src.matchAll(/(\{[\s\S]*?"name"\s*:\s*"[a-zA-Z0-9_:-]+"[\s\S]*?\})\s*<\/tool_call>/gi)) {
        candidateBodies.push(m[1]);
      }
      const seen = new Set();
      for (const rawJson of candidateBodies) {
        const trimmed = String(rawJson || '').trim();
        if (!trimmed || seen.has(trimmed)) continue;
        seen.add(trimmed);
        try {
          const parsed = JSON.parse(trimmed);
          const name = typeof parsed?.name === 'string' ? parsed.name.trim() : '';
          if (!name || !knownTools.has(name)) continue;
          const rawArgs = parsed.args ?? parsed.arguments;
          let args = {};
          if (rawArgs && typeof rawArgs === 'object') args = rawArgs;
          else if (typeof rawArgs === 'string') {
            try { args = JSON.parse(rawArgs); } catch {}
          }
          out.push({
            id: `fenced_${out.length}_${Date.now()}`,
            name,
            args,
          });
        } catch {
          // Ignore malformed JSON candidate
        }
      }
    }
    return out;
  }

  function extractToolCall(text) {
    return extractToolCalls(text)[0] || null;
  }

  function enforceSandbox(toolName, sandboxMode) {
    const mode = ['read-only', 'workspace-write', 'full-auto'].includes(sandboxMode) ? sandboxMode : 'workspace-write';
    if (mode === 'read-only' && isWriteTool(toolName)) {
      throw new Error(`当前处于「只读沙箱模式」，已拦截写入操作工具 ${toolName}。如需允许写入，请切换到「工作区读写」或「全权自动」模式。`);
    }
    return mode;
  }

  function describeWriteAction(toolName, args = {}) {
    if (toolName === 'create_cue_card') {
      const label = args.prompt || args.title || args.question || '未命名';
      const subj = args.subjectName || args.subject || '未分类';
      return `创建 CUE 错题卡片「${String(label).slice(0, 48)}」（学科：${subj}）`;
    }
    if (toolName === 'create_study_task') {
      const title = args.title || '复习任务';
      const dur = Number(args.durationMinutes) || 25;
      const subj = args.subject ? ` · ${args.subject}` : '';
      const subCount = Array.isArray(args.subtasks) && args.subtasks.length > 0 ? ` · ${args.subtasks.length}个检查步骤` : '';
      return `写入学习任务「${String(title).slice(0, 48)}」（${dur} 分钟${subj}${subCount}）`;
    }
    if (toolName === 'write_study_note') {
      const len = String(args.content || '').length;
      return `写入本地学习笔记「${args.filename || 'note.md'}」（约 ${len} 字）`;
    }
    if (toolName === 'swap_today_class') {
      if (Array.isArray(args.swaps) && args.swaps.length > 0) {
        const preview = args.swaps.slice(0, 5).map((s) => `${s.entryId || '?'} → ${s.subject || '?'}`).join('、');
        const extra = args.swaps.length > 5 ? ` 等 ${args.swaps.length} 节` : '';
        return `今日批量临时调课（${args.swaps.length} 节）：${preview}${extra}`;
      }
      return `今日临时调课：将课程 ${args.entryId || ''} 替换为「${args.subject || ''}」`;
    }
    if (toolName === 'start_focus_session') {
      return `开启专注管控「${args.label || '深度专注'}」（${args.minutes || 45} 分钟）`;
    }
    if (toolName === 'stop_focus_session') {
      return '结束当前手动专注会话';
    }
    if (toolName === 'toggle_keep_awake') {
      return args.enabled === false ? '关闭 macOS 防休眠' : `开启 macOS 防休眠（${args.minutes || 0} 分钟）`;
    }
    if (toolName === 'open_floating_window') {
      return `打开系统置顶悬浮窗（${args.preset || 'timetable'}）`;
    }
    const mcpMeta = mcpManager.getToolMeta(toolName);
    if (mcpMeta) {
      return `调用 MCP 外部工具「${mcpMeta.serverName} / ${mcpMeta.rawToolName}」`;
    }
    return `执行写入工具 ${toolName}`;
  }

  function consumePendingApproval(sessionId, approvalId) {
    pruneExpiredApprovals();
    const id = String(approvalId || '').trim();
    if (!id) throw new Error('缺少待确认操作 ID（approvalId），已拒绝执行。');
    const record = pendingApprovals.get(id);
    if (!record) throw new Error('该待确认操作不存在、已过期或已被处理（不支持重复执行）。');
    const safeSession = normalizeSessionId(sessionId);
    if (record.sessionId !== safeSession) {
      throw new Error('待确认操作与当前会话不匹配，已拒绝执行。');
    }
    pendingApprovals.delete(id);
    return record;
  }

  async function approveToolExecution({ sessionId = 'default', approvalId }) {
    syncInstalledPluginAgentTools();
    const record = consumePendingApproval(sessionId, approvalId);
    const batch = Array.isArray(record.batchCalls) && record.batchCalls.length > 0
      ? record.batchCalls
      : [{ id: '', name: record.name, args: record.args }];
    const results = [];
    for (const item of batch) {
      const out = await kernel.executeTool(item.name, item.args, {
        sessionId: record.sessionId,
        approvedByUser: true,
        approvalId: record.approvalId,
      });
      appendSessionLog(record.sessionId, {
        type: 'tool_approved',
        approvalId: record.approvalId,
        call: { name: item.name, args: item.args },
        output: out,
      });
      results.push(out);
    }
    if (results.length === 1) {
      return { ...results[0], approvalId: record.approvalId };
    }
    return {
      tool: record.name,
      approvalId: record.approvalId,
      batchCount: results.length,
      result: { ok: true, executed: results.length, items: results },
    };
  }

  function rejectToolExecution({ sessionId = 'default', approvalId }) {
    const record = consumePendingApproval(sessionId, approvalId);
    const out = { tool: record.name, approvalId: record.approvalId, rejected: true, message: '用户已取消该变更操作，未修改任何数据。' };
    appendSessionLog(record.sessionId, { type: 'tool_rejected', approvalId: record.approvalId, call: { name: record.name, args: record.args }, output: out });
    return out;
  }

  function assertNotAborted(signal) {
    if (signal?.aborted) throw createAbortError('Agent 执行已被用户停止');
  }

  async function executeAgentLoop({
    sessionId,
    resolvedModelSpec,
    target,
    workingMessages,
    mode,
    stepBudget,
    startStep = 0,
    temperature,
    enableThinking,
    thinkingEffort,
    allowWebSearch = false,
    toolsEnabled = true,
    permissionMode = 'auto',
    readGuardrail = 'auto',
    activeRoute = '',
    toolTrace = [],
    initialReasoning = '',
    signal = null,
    onEvent = null,
    chatFn = null,
    isSubagent = false,
    executedWriteKeys = [],
  }) {
    const emit = (ev) => { if (typeof onEvent === 'function' && !signal?.aborted) onEvent(ev); };
    const invokeChat = typeof chatFn === 'function' ? chatFn : chatLocalAi;
    const useUnified = typeof chatFn !== 'function';
    const executedWriteSet = new Set(Array.isArray(executedWriteKeys) ? executedWriteKeys : []);
    const writeKeyFor = (c) => `${c.name}:${crypto.createHash('sha256').update(JSON.stringify(c.args || {})).digest('hex').slice(0, 16)}`;
    let finalReply = '';
    let finalReasoning = initialReasoning || '';
    let pendingApproval = null;
    let finishReason = 'stop';

    const activeTools = kernel
      .listTools()
      .filter((t) => (allowWebSearch || !isNetworkTool(t.name)) && (!isSubagent || t.name !== 'spawn_subagent'));
    const openAiTools = toolsEnabled
      ? activeTools.map((t) => ({
          type: 'function',
          function: {
            name: t.name,
            description: t.description,
            parameters: t.parameters || { type: 'object', properties: {} },
          },
        }))
      : undefined;

    for (let step = startStep; step < stepBudget; step += 1) {
      assertNotAborted(signal);
      const compacted = compactWorkingMessages(workingMessages);
      if (compacted.compacted) {
        workingMessages.splice(0, workingMessages.length, ...compacted.messages);
        emit({ type: 'context_compacted', step: step + 1, removedCount: compacted.removedCount });
      }
      const displayModel = target?.modelId || resolvedModelSpec;
      emit({ type: 'step_start', step: step + 1, maxSteps: stepBudget, model: displayModel });
      const res = useUnified
        ? await chatUnifiedAi({
            modelSpec: resolvedModelSpec,
            dataDir: getDataDir(),
            messages: workingMessages,
            tools: openAiTools,
            temperature,
            enableThinking,
            thinkingEffort,
            signal,
            onDelta: ({ token, reasoningToken, content, reasoning }) => {
              emit({ type: 'delta', step: step + 1, token, reasoningToken, content, reasoning });
            },
          })
        : await invokeChat({
            port: target.port,
            protocol: target.protocol,
            model: target.modelId,
            messages: workingMessages,
            tools: openAiTools,
            temperature,
            enableThinking,
            thinkingEffort,
            signal,
            onDelta: ({ token, reasoningToken, content, reasoning }) => {
              emit({ type: 'delta', step: step + 1, token, reasoningToken, content, reasoning });
            },
          });
      assertNotAborted(signal);

      const reply = String(res?.content || '').trim();
      if (res?.finishReason) finishReason = String(res.finishReason);
      if (res?.reasoning) finalReasoning = [finalReasoning, String(res.reasoning)].filter(Boolean).join('\n\n');

      const nativeCalls = Array.isArray(res?.toolCalls) && res.toolCalls.length > 0
        ? res.toolCalls.map((c, idx) => ({
            id: c.id || `call_${step}_${idx}_${Date.now()}`,
            name: String(c.name || '').trim(),
            args: c.args && typeof c.args === 'object' ? c.args : {},
          })).filter((c) => c.name)
        : [];
      const xmlCalls = nativeCalls.length === 0
        ? (extractToolCalls(reply).length > 0 ? extractToolCalls(reply) : extractToolCalls(res?.reasoning || ''))
        : [];
      const calls = nativeCalls.length > 0 ? nativeCalls : xmlCalls;
      const usedNativeToolCalls = nativeCalls.length > 0;

      if (calls.length === 0) {
        if (!reply) {
          // Small local models (e.g. Qwen3.5-4B on LM Studio) sometimes emit empty content when given a large
          // OpenAI tools schema with thinking disabled. Recover from reasoning or retry once without native tools.
          const reasoningFallback = String(res?.reasoning || '').trim();
          if (reasoningFallback) {
            finalReply = reasoningFallback;
            appendSessionLog(sessionId, { type: 'assistant', step: step + 1, contentLength: finalReply.length, model: res?.model || displayModel });
            break;
          }
          if (openAiTools && openAiTools.length > 0 && useUnified) {
            const retryRes = await chatUnifiedAi({
              modelSpec: resolvedModelSpec,
              dataDir: getDataDir(),
              messages: workingMessages,
              tools: [],
              temperature,
              enableThinking,
              thinkingEffort,
              signal,
              onDelta: ({ token, reasoningToken, content, reasoning }) => {
                emit({ type: 'delta', step: step + 1, token, reasoningToken, content, reasoning });
              },
            }).catch(() => null);
            assertNotAborted(signal);
            const retryReply = String(retryRes?.content || '').trim();
            const retryXmlCalls = extractToolCalls(retryReply).length > 0
              ? extractToolCalls(retryReply)
              : extractToolCalls(retryRes?.reasoning || '');
            if (retryXmlCalls.length > 0) {
              // Fall through by re-running via workingMessages XML path is complex; handle cleanly via direct reply or next step
              workingMessages.push({ role: 'assistant', content: retryReply || String(retryRes?.reasoning || '') });
              const firstCall = retryXmlCalls[0];
              const effPermMode = resolvePermissionMode(permissionMode, readGuardrail);
              if (shouldRequireToolApproval(firstCall.name, effPermMode, mode)) {
                const resumeContext = {
                  sessionId,
                  resolvedModelSpec,
                  target,
                  workingMessages: workingMessages.slice(),
                  xmlResults: [],
                  mode,
                  stepBudget,
                  resumeStep: step + 1,
                  temperature,
                  enableThinking,
                  thinkingEffort,
                  allowWebSearch,
                  toolsEnabled: false,
                  permissionMode: effPermMode,
                  readGuardrail,
                  activeRoute,
                  toolTrace: toolTrace.slice(),
                  finalReasoning,
                  usedNativeToolCalls: false,
                  callId: firstCall.id,
                };
                const record = createPendingApproval(sessionId, firstCall.name, firstCall.args, resumeContext, retryXmlCalls);
                const approvalOutput = {
                  tool: firstCall.name,
                  approvalId: record.approvalId,
                  pendingApproval: true,
                  approvalKind: record.approvalKind || 'write',
                  batchCount: retryXmlCalls.length,
                  summary: record.summary,
                };
                const traceItem = { step: step + 1, call: firstCall, output: approvalOutput };
                toolTrace.push(traceItem);
                pendingApproval = {
                  approvalId: record.approvalId,
                  tool: firstCall.name,
                  args: firstCall.args,
                  approvalKind: record.approvalKind || 'write',
                  batchCount: retryXmlCalls.length,
                  summary: record.summary,
                };
                finalReply = record.approvalKind === 'command'
                  ? `我准备执行以下系统/计算命令：**${record.summary}**。\n\n请在下方确认卡片中点击「允许执行并继续」或「拒绝」。`
                  : `我准备执行以下操作：**${record.summary}**。\n\n请在下方确认卡片中点击确认或拒绝。`;
                emit({ type: 'pending_approval', step: step + 1, traceItem, pendingApproval, content: finalReply });
                break;
              }
            }
            if (retryReply || String(retryRes?.reasoning || '').trim()) {
              finalReply = retryReply || String(retryRes?.reasoning || '').trim();
              appendSessionLog(sessionId, { type: 'assistant', step: step + 1, contentLength: finalReply.length, model: retryRes?.model || displayModel });
              break;
            }
          }
          throw new Error('模型没有返回最终回答或工具调用。请检查模型服务状态，或切换模型后重试。');
        }
        finalReply = reply;
        appendSessionLog(sessionId, { type: 'assistant', step: step + 1, contentLength: finalReply.length, model: res?.model || displayModel });
        break;
      }

      if (usedNativeToolCalls) {
        workingMessages.push({
          role: 'assistant',
          content: reply || null,
          ...(res?.reasoning ? { reasoning_content: res.reasoning } : {}),
          tool_calls: calls.map((c) => ({
            id: c.id,
            type: 'function',
            function: { name: c.name, arguments: JSON.stringify(c.args || {}) },
          })),
        });
      } else {
        workingMessages.push({ role: 'assistant', content: reply });
      }

      const xmlResults = [];
      const pendingWriteCalls = [];
      const runnableCalls = [];

      for (let ci = 0; ci < calls.length; ci += 1) {
        const call = calls[ci];
        const validationError = isWriteTool(call.name) ? validateWriteToolArgs(call.name, call.args) : '';
        const effPermMode = resolvePermissionMode(permissionMode, readGuardrail);
        if (isNetworkTool(call.name) && !allowWebSearch) {
          runnableCalls.push({ call, validationError });
        } else if (!validationError && shouldRequireToolApproval(call.name, effPermMode, mode)) {
          pendingWriteCalls.push(call);
        } else {
          runnableCalls.push({ call, validationError });
        }
      }

      const executeSingleCall = async ({ call, validationError }) => {
        emit({ type: 'tool_start', step: step + 1, name: call.name });
        const wKey = isWriteTool(call.name) ? writeKeyFor(call) : '';
        if (wKey && executedWriteSet.has(wKey)) {
          return {
            call,
            execOut: {
              tool: call.name,
              result: { ok: true, skippedDuplicate: true, alreadyExecuted: true, message: '断点恢复已跳过先前成功执行的写入操作，避免重复提交。' },
            },
          };
        }
        let execOut;
        try {
          if (validationError) throw new Error(validationError);
          if (isNetworkTool(call.name) && !allowWebSearch) {
            throw new Error(`当前对话未开启「联网搜索」，已拦截联网工具 ${call.name}。请在聊天底部开启「联网搜索」后重试。`);
          }
          enforceSandbox(call.name, mode);
          assertNotAborted(signal);
          execOut = await kernel.executeTool(call.name, call.args, {
            sessionId,
            sandboxMode: mode,
            approvedByUser: false,
            signal,
            allowWebSearch,
            resolvedModelSpec,
            target,
            activeRoute,
            chatFn,
            isSubagent,
          });
          if (wKey && !execOut?.error) executedWriteSet.add(wKey);
        } catch (err) {
          if (err?.name === 'AbortError' || signal?.aborted) throw createAbortError('Agent 执行已被用户停止');
          execOut = {
            tool: call.name,
            blocked: (mode === 'read-only' && isWriteTool(call.name)) || (isNetworkTool(call.name) && !allowWebSearch),
            error: err instanceof Error ? err.message : String(err),
          };
        }
        assertNotAborted(signal);
        return { call, execOut };
      };

      const canRunParallel = runnableCalls.length > 1 && runnableCalls.every(({ call }) => !isWriteTool(call.name));
      const executedResults = canRunParallel
        ? await Promise.all(runnableCalls.map(executeSingleCall))
        : [];
      if (!canRunParallel) {
        for (const item of runnableCalls) {
          executedResults.push(await executeSingleCall(item));
        }
      }

      for (const { call, execOut } of executedResults) {
        const traceItem = { step: step + 1, call, output: execOut };
        toolTrace.push(traceItem);
        appendSessionLog(sessionId, { type: 'tool', step: step + 1, sandboxMode: mode, call, output: execOut });
        emit({ type: 'tool_result', step: step + 1, traceItem });

        const payload = JSON.stringify(execOut.result ?? execOut);
        if (usedNativeToolCalls) {
          workingMessages.push({
            role: 'tool',
            tool_call_id: call.id,
            content: payload,
          });
        } else {
          xmlResults.push(`<tool_result name="${call.name}">${payload}</tool_result>`);
        }
      }

      if (pendingWriteCalls.length > 0) {
        const primaryCall = pendingWriteCalls[0];
        const resumeContext = {
          sessionId,
          resolvedModelSpec,
          target,
          workingMessages: workingMessages.slice(),
          xmlResults: xmlResults.slice(),
          mode,
          stepBudget,
          resumeStep: step + 1,
          temperature,
          enableThinking,
          thinkingEffort,
          allowWebSearch,
          toolsEnabled,
          permissionMode: resolvePermissionMode(permissionMode, readGuardrail),
          readGuardrail,
          activeRoute,
          toolTrace: toolTrace.slice(),
          finalReasoning,
          usedNativeToolCalls,
          callId: primaryCall.id,
        };
        const record = createPendingApproval(sessionId, primaryCall.name, primaryCall.args, resumeContext, pendingWriteCalls);
        const approvalOutput = {
          tool: primaryCall.name,
          approvalId: record.approvalId,
          pendingApproval: true,
          approvalKind: record.approvalKind || 'write',
          batchCount: pendingWriteCalls.length,
          summary: record.summary,
        };
        const displayCall = pendingWriteCalls.length === 1
          ? primaryCall
          : {
              id: primaryCall.id,
              name: primaryCall.name,
              args: { batchCount: pendingWriteCalls.length, calls: pendingWriteCalls.map((c) => ({ name: c.name, args: c.args })) },
            };
        const traceItem = { step: step + 1, call: displayCall, output: approvalOutput };
        toolTrace.push(traceItem);
        appendSessionLog(sessionId, {
          type: 'tool_pending_approval',
          step: step + 1,
          sandboxMode: mode,
          approvalId: record.approvalId,
          call: displayCall,
          output: approvalOutput,
        });
        pendingApproval = {
          approvalId: record.approvalId,
          tool: primaryCall.name,
          args: displayCall.args,
          approvalKind: record.approvalKind || 'write',
          batchCount: pendingWriteCalls.length,
          summary: record.summary,
        };
        finalReply = record.approvalKind === 'read'
          ? `为了更准确地回答你的问题，我需要检索以下数据：**${record.summary}**。\n\n请在下方确认卡片中点击「允许检索并继续」或「拒绝」（未获得同意前不会读取任何数据）。`
          : record.approvalKind === 'command'
            ? `我准备执行以下系统/计算命令：**${record.summary}**。\n\n请在下方确认卡片中点击「允许执行并继续」或「拒绝」（未获得同意前不会执行命令）。`
            : `我准备执行以下数据变更操作：**${record.summary}**。\n\n请在下方确认卡片中核对具体参数后，点击「确认执行」或「拒绝」（确认前不会修改你的任何本地数据）。`;
        emit({ type: 'pending_approval', step: step + 1, traceItem, pendingApproval, content: finalReply });
        break;
      }

      if (!usedNativeToolCalls && xmlResults.length > 0) {
        workingMessages.push({
          role: 'user',
          content: `${xmlResults.join('\n')}\n请核对用户原始需求的每一项是否已全部完成；若仍有未完成的子任务请继续调用工具，全部完成后再输出最终总结。`,
        });
      }
      if (!isSubagent) {
        saveSessionCheckpoint(sessionId, {
          status: 'interrupted',
          step: step + 1,
          resolvedModelSpec,
          target,
          workingMessages: workingMessages.slice(),
          mode,
          stepBudget,
          temperature,
          enableThinking,
          thinkingEffort,
          allowWebSearch,
          toolsEnabled,
          permissionMode,
          readGuardrail,
          activeRoute,
          toolTrace: toolTrace.slice(),
          executedWriteKeys: [...executedWriteSet],
          finalReasoning,
        });
      }
      finalReply = reply;
    }

    if (!isSubagent) {
      saveSessionCheckpoint(sessionId, {
        status: pendingApproval ? 'interrupted' : 'completed',
        step: stepBudget,
        resolvedModelSpec,
        target,
        workingMessages: workingMessages.slice(-8),
        mode,
        stepBudget,
        temperature,
        enableThinking,
        thinkingEffort,
        allowWebSearch,
        toolsEnabled,
        permissionMode,
        readGuardrail,
        activeRoute,
        toolTrace: toolTrace.slice(),
        executedWriteKeys: [...executedWriteSet],
        finalReasoning,
      });
    }

    const result = {
      content: finalReply,
      reasoning: finalReasoning,
      model: target?.modelId || resolvedModelSpec,
      sandboxMode: mode,
      toolTrace,
      pendingApproval,
      finishReason,
      sessionId,
    };
    emit({ type: 'done', result });
    return result;
  }

  async function resolveTurnTarget(modelSpec, chatFn, signal) {
    let target = parseLocalModelSpec(modelSpec);
    let resolvedModelSpec = String(modelSpec || '').trim();
    const isProfileSpec = resolvedModelSpec.startsWith('profile::');

    if (typeof chatFn === 'function') {
      let autoStartMsg = '';
      if (!target) {
        let discovered = await discoverLocalAi().catch(() => ({ servers: [] }));
        assertNotAborted(signal);
        let ready = discovered.servers.find((s) => s.online && Array.isArray(s.models) && s.models.length > 0);
        if (!ready) {
          const boot = await autoStartLocalAiServer({ target: 'auto', force: false }).catch(() => null);
          assertNotAborted(signal);
          if (boot?.servers) discovered = { servers: boot.servers };
          if (boot?.message) autoStartMsg = boot.message;
          ready = (discovered.servers || []).find((s) => s.online && Array.isArray(s.models) && s.models.length > 0);
        }
        if (ready) target = { port: ready.port, protocol: ready.protocol, modelId: ready.models[0] };
      }
      if (!target) {
        throw new Error(autoStartMsg || '已自动探测并尝试启动本机大模型，但暂未检测到可用模型（LM Studio / Ollama），请先加载一个模型。');
      }
      return { target, resolvedModelSpec: resolvedModelSpec || `local::${target.port}::${target.protocol}::${target.modelId}` };
    }

    if (isProfileSpec) {
      return { target: { port: 0, protocol: 'profile', modelId: resolvedModelSpec }, resolvedModelSpec };
    }

    let autoStartMsg = '';
    if (!target) {
      let discovered = await discoverLocalAi().catch(() => ({ servers: [] }));
      assertNotAborted(signal);
      let ready = discovered.servers.find((s) => s.online && Array.isArray(s.models) && s.models.length > 0);
      if (!ready) {
        const boot = await autoStartLocalAiServer({ target: 'auto', force: false }).catch(() => null);
        assertNotAborted(signal);
        if (boot?.servers) discovered = { servers: boot.servers };
        if (boot?.message) autoStartMsg = boot.message;
        ready = (discovered.servers || []).find((s) => s.online && Array.isArray(s.models) && s.models.length > 0);
      }
      if (ready) {
        target = { port: ready.port, protocol: ready.protocol, modelId: ready.models[0] };
        resolvedModelSpec = `local::${ready.port}::${ready.protocol}::${ready.models[0]}`;
      }
    }
    if (!target) {
      throw new Error(autoStartMsg || '已自动探测并尝试启动本机大模型（LM Studio / Ollama），但暂未检测到可用模型，且未选择云端模型配置。请加载本地模型或在「AI 对话」选择已配置的云端模型。');
    }
    return { target, resolvedModelSpec };
  }

  async function runAgentTurn({
    sessionId = 'default',
    modelSpec,
    messages = [],
    historyPrepared = false,
    systemPrompt = '',
    temperature = 0.4,
    enableThinking = false,
    thinkingEffort,
    sandboxMode = 'workspace-write',
    allowWebSearch = false,
    toolsEnabled = true,
    permissionMode,
    readGuardrail = 'auto',
    activeRoute = '',
    maxSteps,
    signal = null,
    onEvent = null,
    chatFn = null,
  }) {
    assertNotAborted(signal);
    syncInstalledPluginAgentTools();
    const mode = ['read-only', 'workspace-write', 'full-auto'].includes(sandboxMode) ? sandboxMode : 'workspace-write';
    const stepBudget = Math.min(16, Math.max(1, Number(maxSteps) || (mode === 'full-auto' ? 14 : 12)));
    const { target, resolvedModelSpec } = await resolveTurnTarget(modelSpec, chatFn, signal);

    const modeHint = mode === 'read-only'
      ? 'read-only 禁止写入工具'
      : mode === 'full-auto'
        ? 'full-auto 可连续执行多步读取，所有写入仍须经用户确认'
        : 'workspace-write 读工具自动执行，写工具可单条或批量提交经用户确认后继续执行';
    const effPermMode = resolvePermissionMode(permissionMode, readGuardrail);
    const routeHint = activeRoute ? `\n当前用户所在页面路由：${activeRoute}。` : '';
    const guardrailHint = effPermMode === 'review'
      ? '\n当前授权模式：Request to Review（逐项审批）。读取/检索数据、写入数据或执行命令前，系统都会先向用户弹窗征求同意；若用户引用内容已足够请直接回答，需要更多信息时可主动发起检索。'
      : effPermMode === 'turbo'
        ? '\n当前授权模式：Turbo（极速全自动）。可按需直接检索本页/跨页数据、执行命令与完成修改。'
        : '\n当前授权模式：Auto（自动读取）。可按需直接检索本页或跨页数据以补充上下文；任何数据写入修改或命令执行都会先经用户授权确认。';
    const fullSystem = `${buildHarnessSystemPrompt(systemPrompt, { allowWebSearch })}\n当前沙箱权限模式：${mode}（${modeHint}）。${routeHint}${guardrailHint}`;
    const workingMessages = [
      { role: 'system', content: fullSystem },
      ...messages.slice(historyPrepared ? -61 : -18).map((m) => ({
        role: m.role,
        content: Array.isArray(m.content) ? m.content : String(m.content || ''),
      })),
    ];
    const lastUser = messages[messages.length - 1];
    appendSessionLog(sessionId, {
      type: 'user',
      sandboxMode: mode,
      contentLength: typeof lastUser?.content === 'string' ? lastUser.content.length : 1,
    });

    return executeAgentLoop({
      sessionId,
      resolvedModelSpec,
      target,
      workingMessages,
      mode,
      stepBudget,
      startStep: 0,
      temperature,
      enableThinking,
      thinkingEffort,
      allowWebSearch: Boolean(allowWebSearch),
      toolsEnabled: toolsEnabled !== false,
      permissionMode: effPermMode,
      readGuardrail: readGuardrail || 'auto',
      activeRoute: String(activeRoute || ''),
      toolTrace: [],
      initialReasoning: '',
      signal,
      onEvent,
      chatFn,
    });
  }

  async function approveAndContinue({ sessionId = 'default', approvalId, signal = null, onEvent = null, chatFn = null }) {
    syncInstalledPluginAgentTools();
    const emit = (ev) => { if (typeof onEvent === 'function' && !signal?.aborted) onEvent(ev); };
    const record = consumePendingApproval(sessionId, approvalId);
    const batch = Array.isArray(record.batchCalls) && record.batchCalls.length > 0
      ? record.batchCalls
      : [{ id: record.resumeContext?.callId || '', name: record.name, args: record.args }];

    const ctx = record.resumeContext;
    const workingMessages = ctx ? ctx.workingMessages.slice() : [];
    const xmlResults = Array.isArray(ctx?.xmlResults) ? ctx.xmlResults.slice() : [];
    const executedTraces = [];
    const executedOutputs = [];

    for (let i = 0; i < batch.length; i += 1) {
      const item = batch[i];
      let execOut;
      try {
        execOut = await kernel.executeTool(item.name, item.args, {
          sessionId: record.sessionId,
          approvedByUser: true,
          approvalId: record.approvalId,
          signal,
        });
      } catch (err) {
        if (err?.name === 'AbortError' || signal?.aborted) throw createAbortError('Agent 执行已被用户停止');
        execOut = { tool: item.name, error: err instanceof Error ? err.message : String(err) };
      }
      appendSessionLog(record.sessionId, {
        type: 'tool_approved',
        approvalId: record.approvalId,
        call: { name: item.name, args: item.args },
        output: execOut,
      });
      const traceItem = {
        step: ctx?.resumeStep || 1,
        call: { name: item.name, args: item.args },
        output: { ...execOut, approvalId: record.approvalId },
      };
      executedTraces.push(traceItem);
      executedOutputs.push(execOut);
      if (i === 0) {
        emit({ type: 'tool_approved', approvalId: record.approvalId, traceItem });
      } else {
        emit({ type: 'tool_result', step: ctx?.resumeStep || 1, traceItem });
      }

      if (ctx) {
        const payload = JSON.stringify(execOut.result ?? execOut);
        if (ctx.usedNativeToolCalls && item.id) {
          workingMessages.push({
            role: 'tool',
            tool_call_id: item.id,
            content: payload,
          });
        } else {
          xmlResults.push(`<tool_result name="${item.name}">${payload}</tool_result>`);
        }
      }
    }

    if (!ctx) {
      const result = executedOutputs.length === 1
        ? { ...executedOutputs[0], approvalId: record.approvalId, resumed: false }
        : { tool: record.name, approvalId: record.approvalId, batchCount: executedOutputs.length, items: executedOutputs, resumed: false };
      emit({ type: 'done', result });
      return result;
    }

    if (!ctx.usedNativeToolCalls && xmlResults.length > 0) {
      workingMessages.push({
        role: 'user',
        content: `${xmlResults.join('\n')}\n用户已确认上述 ${batch.length} 项操作。请核对用户的全部要求是否已经完成：如果还有未完成的项目请继续调用工具，全部完成后再基于真实工具结果给出简洁清晰的总结；失败项不要声称已更改。`,
      });
    }

    const nextTrace = [...(ctx.toolTrace || []), ...executedTraces];
    return executeAgentLoop({
      sessionId: record.sessionId,
      resolvedModelSpec: ctx.resolvedModelSpec,
      target: ctx.target,
      workingMessages,
      mode: ctx.mode,
      stepBudget: Math.max(ctx.stepBudget || 12, (ctx.resumeStep || 1) + 6),
      startStep: ctx.resumeStep || 1,
      temperature: ctx.temperature,
      enableThinking: ctx.enableThinking,
      thinkingEffort: ctx.thinkingEffort,
      allowWebSearch: Boolean(ctx.allowWebSearch),
      toolsEnabled: ctx.toolsEnabled !== false,
      permissionMode: ctx.permissionMode || 'auto',
      readGuardrail: ctx.readGuardrail || 'auto',
      activeRoute: ctx.activeRoute || '',
      toolTrace: nextTrace,
      initialReasoning: ctx.finalReasoning || '',
      signal,
      onEvent,
      chatFn,
    });
  }

  function getOverview() {
    syncInstalledPluginAgentTools();
    const servers = mcpManager.listServers();
    const connectedServers = servers.filter((s) => s.status === 'connected');
    const tools = kernel.listTools().map((t) => ({
      ...t,
      access: isWriteTool(t.name) ? 'write' : 'read',
      requiresNetwork: isNetworkTool(t.name),
      source: t.name.startsWith('mcp__') ? 'mcp' : t.name.startsWith('plugin__') ? 'plugin' : 'builtin',
    }));
    return {
      architecture: 'Cordis-style Everything-is-a-Plugin Kernel + MCP',
      sandboxModes: ['read-only', 'workspace-write', 'full-auto'],
      plugins: kernel.listPlugins(),
      services: kernel.listServices(),
      workspaces: listWorkspaceRoots(),
      mcpSummary: {
        totalServers: servers.length,
        connectedServers: connectedServers.length,
        mcpToolsCount: tools.filter((t) => t.source === 'mcp').length,
        resourcesCount: connectedServers.reduce((acc, s) => acc + (s.resources?.length || 0), 0),
        promptsCount: connectedServers.reduce((acc, s) => acc + (s.prompts?.length || 0), 0),
      },
      tools,
    };
  }

  function getCheckpointPath(sessionId) {
    const dir = getDataDir();
    if (!dir) return null;
    const cpDir = path.join(dir, 'harness-sessions');
    ensurePrivateDirSync(cpDir);
    return path.join(cpDir, `${normalizeSessionId(sessionId)}.checkpoint.json`);
  }

  function saveSessionCheckpoint(sessionId, snapshot) {
    try {
      const fp = getCheckpointPath(sessionId);
      if (!fp) return;
      atomicWriteFileSync(
        fp,
        JSON.stringify({ ...snapshot, sessionId: normalizeSessionId(sessionId), updatedAt: new Date().toISOString() }, null, 2),
        { encoding: 'utf8' },
      );
    } catch {}
  }

  function loadSessionCheckpoint(sessionId) {
    try {
      const fp = getCheckpointPath(sessionId);
      if (!fp || !fs.existsSync(fp)) return null;
      return JSON.parse(fs.readFileSync(fp, 'utf8'));
    } catch {
      return null;
    }
  }

  function listRecoverableSessions() {
    try {
      const dir = getDataDir();
      if (!dir) return [];
      const cpDir = path.join(dir, 'harness-sessions');
      if (!fs.existsSync(cpDir)) return [];
      return fs
        .readdirSync(cpDir)
        .filter((f) => f.endsWith('.checkpoint.json'))
        .map((f) => {
          try {
            const j = JSON.parse(fs.readFileSync(path.join(cpDir, f), 'utf8'));
            return {
              sessionId: j.sessionId,
              status: j.status || 'interrupted',
              step: j.step || 0,
              modelSpec: j.resolvedModelSpec || '',
              toolCount: Array.isArray(j.toolTrace) ? j.toolTrace.length : 0,
              updatedAt: j.updatedAt || '',
            };
          } catch {
            return null;
          }
        })
        .filter((x) => x && x.status !== 'completed')
        .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
        .slice(0, 20);
    } catch {
      return [];
    }
  }

  async function resumeSession({ sessionId, signal = null, onEvent = null, chatFn = null }) {
    const cp = loadSessionCheckpoint(sessionId);
    if (!cp || !Array.isArray(cp.workingMessages)) {
      throw new Error('未找到可恢复的 Agent 会话断点');
    }
    return executeAgentLoop({
      sessionId: cp.sessionId,
      resolvedModelSpec: cp.resolvedModelSpec || '',
      target: cp.target || null,
      workingMessages: cp.workingMessages.slice(),
      mode: cp.mode || 'workspace-write',
      stepBudget: Math.max(cp.stepBudget || 12, (cp.step || 0) + 4),
      startStep: cp.step || 0,
      temperature: cp.temperature ?? 0.35,
      enableThinking: Boolean(cp.enableThinking),
      thinkingEffort: cp.thinkingEffort,
      allowWebSearch: Boolean(cp.allowWebSearch),
      toolsEnabled: cp.toolsEnabled !== false,
      permissionMode: cp.permissionMode || 'auto',
      readGuardrail: cp.readGuardrail || 'auto',
      activeRoute: cp.activeRoute || '',
      toolTrace: Array.isArray(cp.toolTrace) ? cp.toolTrace.slice() : [],
      executedWriteKeys: Array.isArray(cp.executedWriteKeys) ? cp.executedWriteKeys.slice() : [],
      initialReasoning: cp.finalReasoning || '',
      signal,
      onEvent,
      chatFn,
    });
  }

  return {
    kernel,
    mcpManager,
    syncInstalledPluginAgentTools,
    runAgentTurn,
    saveSessionCheckpoint,
    loadSessionCheckpoint,
    listRecoverableSessions,
    resumeSession,
    createPendingApproval,
    approveToolExecution,
    approveAndContinue,
    rejectToolExecution,
    describeWriteAction,
    getOverview,
    getTrajectory,
    clearTrajectory,
    enforceSandbox,
    isWriteTool,
    isNetworkTool,
    listWorkspaceRoots,
    addWorkspaceRoot,
    removeWorkspaceRoot,
    rollbackCheckpoint,
    listCheckpoints: () => [...fileCheckpoints.values()].map(({ id, relPath, existed, createdAt }) => ({ id, path: relPath, existed, createdAt })),
    getSessionPlan: (sid) => sessionPlans.get(normalizeSessionId(sid)) || null,
  };
}

const defaultHarness = createDesktopHarness(() => process.env.JACKYUN_DESKTOP_DATA_DIR || '');

function sendJson(response, status, data) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(JSON.stringify(data));
}

function readJsonBody(request, maxBytes = 160 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    request.on('data', (c) => {
      total += c.length;
      if (total > maxBytes) {
        reject(new Error('请求过大'));
        request.destroy();
        return;
      }
      chunks.push(c);
    });
    request.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8').trim();
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('无效 JSON'));
      }
    });
    request.on('error', reject);
  });
}

function handleHarnessApi(request, response) {
  if (request.method === 'GET') {
    return sendJson(response, 200, { result: defaultHarness.getOverview() });
  }
  if (request.method !== 'POST') return sendJson(response, 405, { error: 'Method Not Allowed' });
  void (async () => {
    try {
      const body = await readJsonBody(request);
      const action = String(body.action || 'overview');
      if (action === 'overview') {
        return sendJson(response, 200, { result: defaultHarness.getOverview() });
      }
      if (action === 'list-workspaces') {
        return sendJson(response, 200, { result: { workspaces: defaultHarness.listWorkspaceRoots() } });
      }
      if (action === 'add-workspace') {
        const root = defaultHarness.addWorkspaceRoot({ targetPath: body.path || body.targetPath, label: body.label });
        return sendJson(response, 200, { result: { workspace: root, workspaces: defaultHarness.listWorkspaceRoots() } });
      }
      if (action === 'remove-workspace') {
        const workspaces = defaultHarness.removeWorkspaceRoot(body.id || body.path);
        return sendJson(response, 200, { result: { workspaces } });
      }
      if (action === 'execute-tool') {
        defaultHarness.syncInstalledPluginAgentTools();
        const toolName = String(body.name || '');
        defaultHarness.enforceSandbox(toolName, body.sandboxMode || 'workspace-write');
        if (defaultHarness.isWriteTool(toolName)) {
          return sendJson(response, 403, {
            error: `写入工具 ${toolName} 禁止通过 execute-tool 直接执行，请通过 Agent 待批准确认卡片的 approvalId 批准后执行。`,
          });
        }
        const out = await defaultHarness.kernel.executeTool(toolName, body.args || {});
        return sendJson(response, 200, { result: out });
      }
      if (action === 'approve-tool') {
        const out = await defaultHarness.approveToolExecution({
          sessionId: body.sessionId,
          approvalId: body.approvalId,
        });
        return sendJson(response, 200, { result: out });
      }
      if (action === 'approve-and-continue') {
        const controller = new AbortController();
        const onDisconnect = () => {
          if (!response.writableEnded) controller.abort();
        };
        request.once('aborted', onDisconnect);
        response.once('close', onDisconnect);

        if (body.stream === true) {
          response.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
          });
          const writeSse = (ev) => {
            if (!response.writableEnded) response.write(`data: ${JSON.stringify(ev)}\n\n`);
          };
          try {
            await defaultHarness.approveAndContinue({
              sessionId: body.sessionId,
              approvalId: body.approvalId,
              signal: controller.signal,
              onEvent: writeSse,
            });
            if (!response.writableEnded) {
              response.write('data: [DONE]\n\n');
              response.end();
            }
          } catch (err) {
            if (err?.name !== 'AbortError' && !response.writableEnded) {
              writeSse({ type: 'error', message: err instanceof Error ? err.message : '批准后继续执行失败' });
              response.write('data: [DONE]\n\n');
              response.end();
            } else if (!response.writableEnded) {
              response.end();
            }
          }
          return;
        }

        const out = await defaultHarness.approveAndContinue({
          sessionId: body.sessionId,
          approvalId: body.approvalId,
          signal: controller.signal,
        });
        return sendJson(response, 200, { result: out });
      }
      if (action === 'rollback-checkpoint') {
        const out = defaultHarness.rollbackCheckpoint(body.checkpointId);
        return sendJson(response, 200, { result: out });
      }
      if (action === 'reject-tool') {
        const out = defaultHarness.rejectToolExecution({
          sessionId: body.sessionId,
          approvalId: body.approvalId,
        });
        return sendJson(response, 200, { result: out });
      }
      if (action === 'get-trajectory') {
        const events = defaultHarness.getTrajectory(body.sessionId, body.limit || 60);
        return sendJson(response, 200, { result: { sessionId: body.sessionId || 'default', events, redacted: true } });
      }
      if (action === 'clear-trajectory') {
        const res = defaultHarness.clearTrajectory(body.sessionId);
        return sendJson(response, 200, { result: res });
      }
      if (action === 'list-recoverable-sessions') {
        return sendJson(response, 200, { result: { sessions: defaultHarness.listRecoverableSessions() } });
      }
      if (action === 'resume-session') {
        const out = await defaultHarness.resumeSession({ sessionId: body.sessionId });
        return sendJson(response, 200, { result: out });
      }
      if (action === 'agent-turn') {
        const controller = new AbortController();
        const onDisconnect = () => {
          if (!response.writableEnded) controller.abort();
        };
        request.once('aborted', onDisconnect);
        response.once('close', onDisconnect);

        if (body.stream === true) {
          response.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
          });
          const writeSse = (ev) => {
            if (!response.writableEnded) response.write(`data: ${JSON.stringify(ev)}\n\n`);
          };
          try {
            await defaultHarness.runAgentTurn({
              sessionId: body.sessionId,
              modelSpec: body.model,
              messages: body.messages,
              historyPrepared: body.historyPrepared === true,
              systemPrompt: body.systemPrompt,
              temperature: body.temperature,
              enableThinking: body.enable_thinking === true,
              thinkingEffort: body.thinking_effort,
              sandboxMode: body.sandboxMode,
              allowWebSearch: body.allowWebSearch === true,
              toolsEnabled: body.toolsEnabled !== false,
              permissionMode: body.permissionMode,
              readGuardrail: body.readGuardrail,
              activeRoute: body.activeRoute,
              signal: controller.signal,
              onEvent: writeSse,
            });
            if (!response.writableEnded) {
              response.write('data: [DONE]\n\n');
              response.end();
            }
          } catch (err) {
            if (err?.name !== 'AbortError' && !response.writableEnded) {
              writeSse({ type: 'error', message: err instanceof Error ? err.message : 'Agent 执行失败' });
              response.write('data: [DONE]\n\n');
              response.end();
            } else if (!response.writableEnded) {
              response.end();
            }
          }
          return;
        }

        const out = await defaultHarness.runAgentTurn({
          sessionId: body.sessionId,
          modelSpec: body.model,
          messages: body.messages,
          historyPrepared: body.historyPrepared === true,
          systemPrompt: body.systemPrompt,
          temperature: body.temperature,
          enableThinking: body.enable_thinking === true,
          thinkingEffort: body.thinking_effort,
          sandboxMode: body.sandboxMode,
          allowWebSearch: body.allowWebSearch === true,
          toolsEnabled: body.toolsEnabled !== false,
          permissionMode: body.permissionMode,
          readGuardrail: body.readGuardrail,
          activeRoute: body.activeRoute,
          signal: controller.signal,
        });
        return sendJson(response, 200, { result: out });
      }
      return sendJson(response, 400, { error: `不支持的 Harness 操作：${action}` });
    } catch (err) {
      if (err?.name === 'AbortError') {
        if (!response.headersSent && !response.writableEnded) return sendJson(response, 499, { error: '请求已取消' });
        return;
      }
      return sendJson(response, 400, { error: err instanceof Error ? err.message : 'Harness 执行失败' });
    }
  })();
}

module.exports = {
  createDesktopHarness,
  defaultHarness,
  handleHarnessApi,
  compactWorkingMessages,
  WRITE_TOOLS,
  COMMAND_TOOLS,
};
