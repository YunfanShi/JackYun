'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const https = require('node:https');
const { spawn } = require('node:child_process');
const { atomicWriteFileSync, ensurePrivateDirSync } = require('./safe-fs.cjs');

const VALID_SERVER_ID = /^[a-z0-9][a-z0-9_-]{0,47}$/i;

function normalizeServerId(raw) {
  const clean = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return VALID_SERVER_ID.test(clean) ? clean : `mcp-${Date.now().toString(36)}`;
}

function sanitizeToolSegment(raw) {
  return String(raw || 'tool')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64) || 'tool';
}

function getEnrichedPathEntries() {
  const home = os.homedir();
  const candidates = [
    '/opt/homebrew/bin',
    '/opt/homebrew/sbin',
    '/usr/local/bin',
    '/usr/local/sbin',
    path.join(home, '.local', 'bin'),
    path.join(home, '.cargo', 'bin'),
    path.join(home, '.volta', 'bin'),
    path.join(home, '.bun', 'bin'),
    path.join(home, '.fnm', 'current', 'bin'),
    '/opt/local/bin',
    path.dirname(process.execPath),
  ];

  // Discover latest nvm Node bin if present
  try {
    const nvmDir = path.join(home, '.nvm', 'versions', 'node');
    if (fs.existsSync(nvmDir)) {
      const versions = fs.readdirSync(nvmDir)
        .filter((d) => /^v\d+/.test(d))
        .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
      if (versions[0]) {
        candidates.unshift(path.join(nvmDir, versions[0], 'bin'));
      }
    }
  } catch {}

  const existing = String(process.env.PATH || '').split(path.delimiter).filter(Boolean);
  const seen = new Set();
  const out = [];
  for (const dir of [...candidates, ...existing, '/usr/bin', '/bin', '/usr/sbin', '/sbin']) {
    if (!dir || seen.has(dir)) continue;
    seen.add(dir);
    out.push(dir);
  }
  return out;
}

function getEnrichedPath() {
  return getEnrichedPathEntries().join(path.delimiter);
}

function resolveExecutable(cmd, customPath = '') {
  const raw = String(cmd || '').trim();
  if (!raw) return '';
  if (raw.includes('/') || raw.includes('\\')) {
    const expanded = raw.startsWith('~/') ? path.join(os.homedir(), raw.slice(2)) : raw;
    try {
      fs.accessSync(expanded, fs.constants.X_OK);
      return expanded;
    } catch {
      return '';
    }
  }
  const entries = (customPath ? customPath.split(path.delimiter) : getEnrichedPathEntries()).filter(Boolean);
  for (const dir of entries) {
    const full = path.join(dir, raw);
    try {
      const st = fs.statSync(full);
      if (st.isFile()) {
        fs.accessSync(full, fs.constants.X_OK);
        return full;
      }
    } catch {}
  }
  return '';
}

const RUNTIME_PROBE_TTL_MS = 30_000;
let _runtimeProbeCache = null;
let _runtimeProbeCacheAt = 0;

function probeRuntimes({ force = false } = {}) {
  const now = Date.now();
  if (!force && _runtimeProbeCache && (now - _runtimeProbeCacheAt) < RUNTIME_PROBE_TTL_MS) {
    return Object.fromEntries(Object.entries(_runtimeProbeCache).map(([k, v]) => [k, { ...v }]));
  }
  const enrichedPath = getEnrichedPath();
  const bins = ['npx', 'node', 'uvx', 'python3', 'docker', 'git'];
  const items = {};
  for (const bin of bins) {
    const resolved = resolveExecutable(bin, enrichedPath);
    items[bin] = {
      available: Boolean(resolved),
      path: resolved || '',
    };
  }
  _runtimeProbeCache = items;
  _runtimeProbeCacheAt = now;
  return Object.fromEntries(Object.entries(items).map(([k, v]) => [k, { ...v }]));
}

/**
 * Lightweight zero-dependency parser for Codex CLI `~/.codex/config.toml`
 * `[mcp_servers.<id>]` and `[mcp_servers.<id>.env]` sections.
 */
function parseCodexTomlMcpServers(tomlText) {
  const lines = String(tomlText || '').split(/\r?\n/);
  const servers = {};
  let currentId = '';
  let inEnv = false;

  const parseScalar = (rawVal) => {
    const trimmed = rawVal.trim();
    if (!trimmed) return '';
    if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
      return trimmed.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
    }
    if (trimmed === 'true') return true;
    if (trimmed === 'false') return false;
    if (/^-?\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
    return trimmed;
  };

  const parseArray = (rawVal) => {
    const inner = rawVal.trim().replace(/^\[/, '').replace(/\]$/, '').trim();
    if (!inner) return [];
    const items = [];
    let cur = '';
    let quote = '';
    let escaped = false;
    for (let i = 0; i < inner.length; i += 1) {
      const ch = inner[i];
      if (escaped) {
        cur += ch;
        escaped = false;
        continue;
      }
      if (ch === '\\' && quote === '"') {
        escaped = true;
        continue;
      }
      if (quote) {
        if (ch === quote) quote = '';
        else cur += ch;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        continue;
      }
      if (ch === ',') {
        const s = cur.trim();
        if (s) items.push(s);
        cur = '';
        continue;
      }
      cur += ch;
    }
    const tail = cur.trim();
    if (tail) items.push(tail);
    return items;
  };

  const parseInlineTable = (rawVal) => {
    const inner = rawVal.trim().replace(/^\{/, '').replace(/\}$/, '').trim();
    const obj = {};
    if (!inner) return obj;
    for (const part of inner.split(',')) {
      const eq = part.indexOf('=');
      if (eq < 0) continue;
      const k = part.slice(0, eq).trim().replace(/^["']|["']$/g, '');
      const v = parseScalar(part.slice(eq + 1));
      if (k) obj[k] = String(v);
    }
    return obj;
  };

  for (let i = 0; i < lines.length; i += 1) {
    // Strip inline comments outside quotes
    let line = lines[i].trim();
    if (!line || line.startsWith('#')) continue;
    const secMatch = line.match(/^\[([^\]]+)\]$/);
    if (secMatch) {
      const sec = secMatch[1].trim();
      const envMatch = sec.match(/^mcp_servers\.([a-zA-Z0-9_-]+|"[^"]+"|'[^']+')\.env$/);
      const srvMatch = sec.match(/^mcp_servers\.([a-zA-Z0-9_-]+|"[^"]+"|'[^']+')$/);
      if (envMatch) {
        currentId = envMatch[1].replace(/^["']|["']$/g, '');
        inEnv = true;
        if (!servers[currentId]) servers[currentId] = { id: currentId, name: currentId, env: {} };
      } else if (srvMatch) {
        currentId = srvMatch[1].replace(/^["']|["']$/g, '');
        inEnv = false;
        if (!servers[currentId]) servers[currentId] = { id: currentId, name: currentId, env: {} };
      } else {
        currentId = '';
        inEnv = false;
      }
      continue;
    }
    if (!currentId) continue;
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    const key = line.slice(0, eq).trim().replace(/^["']|["']$/g, '');
    let valStr = line.slice(eq + 1).trim();
    // Handle multi-line arrays
    if (valStr.startsWith('[') && !valStr.endsWith(']')) {
      while (i + 1 < lines.length && !valStr.includes(']')) {
        i += 1;
        valStr += ' ' + lines[i].trim();
      }
    }
    // Strip trailing comment if not inside quotes
    if (!valStr.startsWith('"') && !valStr.startsWith("'")) {
      const hashIdx = valStr.indexOf(' #');
      if (hashIdx >= 0) valStr = valStr.slice(0, hashIdx).trim();
    }
    const target = servers[currentId];
    if (inEnv) {
      target.env[key] = String(parseScalar(valStr));
      continue;
    }
    if (key === 'command') target.command = String(parseScalar(valStr));
    else if (key === 'url') target.url = String(parseScalar(valStr));
    else if (key === 'transport' || key === 'type') target.transport = String(parseScalar(valStr));
    else if (key === 'args') target.args = parseArray(valStr);
    else if (key === 'enabled') target.enabled = Boolean(parseScalar(valStr));
    else if (key === 'env' && valStr.startsWith('{')) target.env = { ...target.env, ...parseInlineTable(valStr) };
    else if (key === 'http_headers' && valStr.startsWith('{')) target.headers = { ...(target.headers || {}), ...parseInlineTable(valStr) };
  }

  return Object.values(servers);
}

function getExternalClientDescriptors() {
  const home = os.homedir();
  return [
    {
      id: 'claude-desktop',
      name: 'Claude Desktop',
      format: 'json',
      configPath: path.join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json'),
    },
    {
      id: 'cursor',
      name: 'Cursor',
      format: 'json',
      configPath: path.join(home, '.cursor', 'mcp.json'),
    },
    {
      id: 'codex-cli',
      name: 'OpenAI Codex CLI',
      format: 'toml',
      configPath: path.join(home, '.codex', 'config.toml'),
    },
    {
      id: 'windsurf',
      name: 'Windsurf',
      format: 'json',
      configPath: path.join(home, '.codeium', 'windsurf', 'mcp_config.json'),
    },
    {
      id: 'vscode',
      name: 'VS Code',
      format: 'json',
      configPath: path.join(home, 'Library', 'Application Support', 'Code', 'User', 'mcp.json'),
    },
  ];
}

function getCuratedMcpPresets(dataDir = '') {
  const notesDir = dataDir ? path.join(dataDir, 'study-notes') : '~/Library/Application Support/top.jackyun.desktop/study-notes';
  const learningDbPath = dataDir ? path.join(dataDir, 'learning.sqlite') : '~/Library/Application Support/top.jackyun.desktop/learning.sqlite';
  const memoryGraphPath = dataDir ? path.join(dataDir, 'mcp-memory-graph.json') : '~/Library/Application Support/top.jackyun.desktop/mcp-memory-graph.json';
  return [
    {
      id: 'sequential-thinking',
      name: 'Sequential Thinking（结构化分步推理）',
      description: '官方 MIT 开源 MCP 服务：让本地或云端模型具备动态拆解步骤、回溯假设与多步推演工具。',
      license: 'MIT',
      transport: 'stdio',
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-sequential-thinking'],
      env: {},
      requiresNetwork: false,
      requireApproval: false,
      category: 'reasoning',
    },
    {
      id: 'memory-graph',
      name: 'Knowledge Graph Memory（长期实体图谱记忆）',
      description: '官方 MIT 开源 MCP 服务：在本地维护跨会话的知识图谱（实体、关系与观察），打造 DeepMind 级长期记忆。',
      license: 'MIT',
      transport: 'stdio',
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-memory'],
      env: { MEMORY_FILE_PATH: memoryGraphPath },
      requiresNetwork: false,
      requireApproval: false,
      category: 'reasoning',
    },
    {
      id: 'context7-docs',
      name: 'Context7（实时开源文档检索）',
      description: 'MIT 开源 MCP 服务：联网按库名和版本查询最新的 API 文档与代码示例，避免模型幻觉。',
      license: 'MIT',
      transport: 'stdio',
      command: 'npx',
      args: ['-y', '@upstash/context7-mcp'],
      env: {},
      requiresNetwork: true,
      requireApproval: false,
      category: 'docs',
    },
    {
      id: 'playwright-browser',
      name: 'Playwright Browser（真实浏览器自动化）',
      description: 'Microsoft Apache-2.0 开源 MCP 服务：驱动真实浏览器访问动态网页、提取结构化 DOM 与截屏。',
      license: 'Apache-2.0',
      transport: 'stdio',
      command: 'npx',
      args: ['-y', '@playwright/mcp@latest'],
      env: {},
      requiresNetwork: true,
      requireApproval: true,
      category: 'web',
    },
    {
      id: 'fetch-web',
      name: 'Fetch Web（轻量网页正文抓取）',
      description: '官方 MIT 开源 MCP 服务：将公开网页抓取并转换为干净 Markdown，供模型精读与引用。',
      license: 'MIT',
      transport: 'stdio',
      command: 'uvx',
      args: ['mcp-server-fetch'],
      env: {},
      requiresNetwork: true,
      requireApproval: false,
      category: 'web',
    },
    {
      id: 'filesystem-study',
      name: 'Filesystem Study（学习笔记目录访问）',
      description: '官方 MIT 开源 MCP 服务：仅授权访问你的本地学习笔记目录（study-notes），支持搜索与读写 Markdown。',
      license: 'MIT',
      transport: 'stdio',
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-filesystem', notesDir],
      env: {},
      requiresNetwork: false,
      requireApproval: true,
      category: 'files',
    },
    {
      id: 'git-repo',
      name: 'Git Repository（代码仓库状态与 Diff）',
      description: '官方 MIT 开源 MCP 服务：检查 Git 提交历史、分支、Diff 与文件变更，对标 Codex 仓库分析。',
      license: 'MIT',
      transport: 'stdio',
      command: 'uvx',
      args: ['mcp-server-git', '--repository', os.homedir()],
      env: {},
      requiresNetwork: false,
      requireApproval: false,
      category: 'dev',
    },
    {
      id: 'sqlite-explorer',
      name: 'SQLite Explorer（本地学习库分析）',
      description: 'MIT 开源 MCP 服务：以只读/分析视角探查本地 SQLite（learning.sqlite）表结构与统计数据。',
      license: 'MIT',
      transport: 'stdio',
      command: 'uvx',
      args: ['mcp-server-sqlite', '--db-path', learningDbPath],
      env: {},
      requiresNetwork: false,
      requireApproval: true,
      category: 'data',
    },
    {
      id: 'time-tz',
      name: 'Time & Timezone（全球时区精确换算）',
      description: '官方 MIT 开源 MCP 服务：提供准确的当前时间与跨时区换算，避免国际考试/面试排期出错。',
      license: 'MIT',
      transport: 'stdio',
      command: 'uvx',
      args: ['mcp-server-time'],
      env: {},
      requiresNetwork: false,
      requireApproval: false,
      category: 'utility',
    },
  ];
}

function createMcpManager(dataDirProvider) {
  const sessions = new Map();
  const toolMetaMap = new Map();
  let boundKernel = null;

  function getDataDir() {
    return typeof dataDirProvider === 'function' ? dataDirProvider() : dataDirProvider;
  }

  function getConfigPath() {
    const dir = getDataDir();
    if (!dir) return '';
    return path.join(dir, 'mcp-servers.json');
  }

  function readConfigs() {
    const cfgPath = getConfigPath();
    if (!cfgPath || !fs.existsSync(cfgPath)) return [];
    try {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      const list = Array.isArray(parsed?.servers) ? parsed.servers : Array.isArray(parsed) ? parsed : [];
      return list.map(normalizeServerConfig).filter(Boolean);
    } catch {
      return [];
    }
  }

  function writeConfigs(servers) {
    const cfgPath = getConfigPath();
    if (!cfgPath) throw new Error('桌面数据目录未初始化');
    ensurePrivateDirSync(path.dirname(cfgPath));
    const payload = { version: 2, updatedAt: new Date().toISOString(), servers };
    atomicWriteFileSync(cfgPath, JSON.stringify(payload, null, 2), { encoding: 'utf8' });
    return servers;
  }

  function normalizeServerConfig(raw = {}) {
    if (!raw || typeof raw !== 'object') return null;
    const id = normalizeServerId(raw.id || raw.name);
    const rawTransport = String(raw.transport || raw.type || '').trim().toLowerCase();
    let transport = 'stdio';
    if (rawTransport === 'sse') {
      transport = 'sse';
    } else if (rawTransport === 'http' || rawTransport === 'streamable-http' || rawTransport === 'streamable_http' || (!raw.command && raw.url)) {
      transport = String(raw.url || '').includes('/sse') && rawTransport !== 'http' ? 'sse' : 'http';
    }
    const command = String(raw.command || '').trim();
    const url = String(raw.url || '').trim();
    if (transport === 'stdio' && !command) return null;
    if ((transport === 'http' || transport === 'sse') && !/^https?:\/\//i.test(url)) return null;
    const args = Array.isArray(raw.args) ? raw.args.map((a) => String(a)) : [];
    const env = raw.env && typeof raw.env === 'object' && !Array.isArray(raw.env)
      ? Object.fromEntries(Object.entries(raw.env).map(([k, v]) => [String(k), String(v)]))
      : {};
    const headers = raw.headers && typeof raw.headers === 'object' && !Array.isArray(raw.headers)
      ? Object.fromEntries(Object.entries(raw.headers).map(([k, v]) => [String(k), String(v)]))
      : {};
    return {
      id,
      name: String(raw.name || id).trim().slice(0, 80) || id,
      description: String(raw.description || '').trim().slice(0, 240),
      transport,
      command,
      args,
      env,
      url,
      headers,
      enabled: raw.enabled !== false,
      autoConnect: raw.autoConnect !== false,
      requiresNetwork: Boolean(raw.requiresNetwork || transport === 'http' || transport === 'sse'),
      requireApproval: raw.requireApproval !== false,
      license: String(raw.license || '').trim().slice(0, 48),
      source: String(raw.source || '').trim().slice(0, 48),
      updatedAt: raw.updatedAt || new Date().toISOString(),
    };
  }

  function getSessionInfo(serverId) {
    const sess = sessions.get(serverId);
    if (!sess) {
      return { status: 'disconnected', error: '', tools: [], resources: [], prompts: [], stderrLogs: [] };
    }
    return {
      status: sess.status,
      error: sess.error || '',
      tools: Array.isArray(sess.tools) ? sess.tools : [],
      resources: Array.isArray(sess.resources) ? sess.resources : [],
      prompts: Array.isArray(sess.prompts) ? sess.prompts : [],
      stderrLogs: Array.isArray(sess.stderrLogs) ? sess.stderrLogs : [],
      connectedAt: sess.connectedAt || null,
      serverInfo: sess.serverInfo || null,
    };
  }

  function listServers() {
    return readConfigs().map((cfg) => ({
      ...cfg,
      ...getSessionInfo(cfg.id),
    }));
  }

  function listAllResources() {
    const out = [];
    for (const cfg of readConfigs()) {
      const sess = sessions.get(cfg.id);
      if (!sess || sess.status !== 'connected' || !Array.isArray(sess.resources)) continue;
      for (const r of sess.resources) {
        out.push({
          serverId: cfg.id,
          serverName: cfg.name,
          uri: r.uri,
          name: r.name || r.uri,
          description: r.description || '',
          mimeType: r.mimeType || '',
        });
      }
    }
    return out;
  }

  function listAllPrompts() {
    const out = [];
    for (const cfg of readConfigs()) {
      const sess = sessions.get(cfg.id);
      if (!sess || sess.status !== 'connected' || !Array.isArray(sess.prompts)) continue;
      for (const p of sess.prompts) {
        out.push({
          serverId: cfg.id,
          serverName: cfg.name,
          name: p.name,
          description: p.description || '',
          arguments: Array.isArray(p.arguments) ? p.arguments : [],
        });
      }
    }
    return out;
  }

  function upsertServer(input) {
    const normalized = normalizeServerConfig(input);
    if (!normalized) {
      throw new Error('MCP 服务配置无效：stdio 模式需要 command，HTTP/SSE 模式需要有效的 http/https url');
    }
    const list = readConfigs();
    const idx = list.findIndex((s) => s.id === normalized.id);
    if (idx >= 0) list[idx] = { ...list[idx], ...normalized, updatedAt: new Date().toISOString() };
    else list.push(normalized);
    writeConfigs(list);
    if (!normalized.enabled) {
      void disconnectServer(normalized.id);
    }
    return { ...normalized, ...getSessionInfo(normalized.id) };
  }

  function parseExternalServersFromContent(rawInput, formatHint = 'auto', sourceTag = '') {
    if (typeof rawInput === 'string') {
      const trimmed = rawInput.trim();
      const looksToml = formatHint === 'toml' || (!trimmed.startsWith('{') && !trimmed.startsWith('[') && /\[mcp_servers\./.test(trimmed));
      if (looksToml) {
        return parseCodexTomlMcpServers(trimmed)
          .map((item) => normalizeServerConfig({ ...item, source: sourceTag || 'codex-toml' }))
          .filter(Boolean);
      }
    }
    const parsed = typeof rawInput === 'string' ? JSON.parse(rawInput) : rawInput;
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('配置格式无效，支持 Claude/Cursor JSON（mcpServers）或 Codex TOML（[mcp_servers.*]）');
    }
    const incoming = [];
    const objMap = parsed.mcpServers && typeof parsed.mcpServers === 'object' && !Array.isArray(parsed.mcpServers)
      ? parsed.mcpServers
      : (parsed.servers && typeof parsed.servers === 'object' && !Array.isArray(parsed.servers) ? parsed.servers : null);

    if (objMap) {
      for (const [key, val] of Object.entries(objMap)) {
        if (!val || typeof val !== 'object') continue;
        const cfg = normalizeServerConfig({ id: key, name: val.name || key, source: sourceTag || 'json-import', ...val });
        if (cfg) incoming.push(cfg);
      }
    } else if (Array.isArray(parsed.servers)) {
      for (const val of parsed.servers) {
        const cfg = normalizeServerConfig({ source: sourceTag || 'json-import', ...val });
        if (cfg) incoming.push(cfg);
      }
    } else if (parsed.command || parsed.url) {
      const cfg = normalizeServerConfig({ source: sourceTag || 'json-import', ...parsed });
      if (cfg) incoming.push(cfg);
    }
    return incoming;
  }

  function importMcpJson(rawInput, { format = 'auto', source = '' } = {}) {
    const incoming = parseExternalServersFromContent(rawInput, format, source);
    if (incoming.length === 0) {
      throw new Error('未在配置中解析到有效的 MCP 服务（支持 Claude/Cursor JSON 与 Codex TOML）');
    }
    const existing = readConfigs();
    const map = new Map(existing.map((s) => [s.id, s]));
    for (const cfg of incoming) {
      map.set(cfg.id, cfg);
    }
    const merged = [...map.values()];
    writeConfigs(merged);
    return { imported: incoming.length, importedIds: incoming.map((s) => s.id), servers: listServers() };
  }

  function discoverExternalClientConfigs() {
    const out = [];
    for (const desc of getExternalClientDescriptors()) {
      const exists = fs.existsSync(desc.configPath);
      if (!exists) {
        out.push({ id: desc.id, name: desc.name, format: desc.format, configPath: desc.configPath, exists: false, serverCount: 0, serverNames: [] });
        continue;
      }
      try {
        const raw = fs.readFileSync(desc.configPath, 'utf8');
        const parsed = parseExternalServersFromContent(raw, desc.format, desc.id);
        out.push({
          id: desc.id,
          name: desc.name,
          format: desc.format,
          configPath: desc.configPath,
          exists: true,
          serverCount: parsed.length,
          serverNames: parsed.map((s) => s.id).slice(0, 12),
        });
      } catch {
        out.push({ id: desc.id, name: desc.name, format: desc.format, configPath: desc.configPath, exists: true, serverCount: 0, serverNames: [] });
      }
    }
    return out;
  }

  function importFromExternalClient(clientId) {
    const desc = getExternalClientDescriptors().find((d) => d.id === String(clientId || '').trim());
    if (!desc) throw new Error(`未知的外部客户端：${clientId}`);
    if (!fs.existsSync(desc.configPath)) {
      throw new Error(`本机未找到 ${desc.name} 配置文件（${desc.configPath}）`);
    }
    const raw = fs.readFileSync(desc.configPath, 'utf8');
    return {
      client: desc.name,
      ...importMcpJson(raw, { format: desc.format, source: desc.id }),
    };
  }

  function deleteServer(serverId) {
    const cleanId = normalizeServerId(serverId);
    void disconnectServer(cleanId);
    const next = readConfigs().filter((s) => s.id !== cleanId);
    writeConfigs(next);
    return { deleted: true, id: cleanId };
  }

  function syncServerToKernel(cfg, tools) {
    if (!boundKernel) return;
    const pluginName = `mcp:${cfg.id}`;
    for (const [k, v] of toolMetaMap.entries()) {
      if (v.serverId === cfg.id) toolMetaMap.delete(k);
    }
    if (!cfg.enabled || !Array.isArray(tools) || tools.length === 0) {
      boundKernel.disposePlugin(pluginName);
      return;
    }
    boundKernel.plugin(pluginName, (ctx) => {
      ctx.provide(`mcp_${sanitizeToolSegment(cfg.id)}`, { serverId: cfg.id, name: cfg.name }, {
        description: `MCP 扩展服务：${cfg.name} (${tools.length} tools)`,
      });
      for (const tool of tools) {
        const rawToolName = String(tool.name || '').trim();
        if (!rawToolName) continue;
        const fullName = `mcp__${sanitizeToolSegment(cfg.id)}__${sanitizeToolSegment(rawToolName)}`;
        const isLikelyWrite = cfg.requireApproval || /(write|create|edit|delete|remove|execute|run|sql|insert|update|drop|move|click|type|submit|commit|push)/i.test(rawToolName);
        toolMetaMap.set(fullName, {
          serverId: cfg.id,
          serverName: cfg.name,
          rawToolName,
          requiresApproval: Boolean(isLikelyWrite),
          requiresNetwork: Boolean(cfg.requiresNetwork),
        });
        ctx.registerTool({
          name: fullName,
          description: `[MCP · ${cfg.name}] ${tool.description || rawToolName}`,
          parameters: tool.inputSchema && typeof tool.inputSchema === 'object'
            ? tool.inputSchema
            : { type: 'object', properties: {} },
          execute: async (args) => {
            return callMcpTool(cfg.id, rawToolName, args || {});
          },
        });
      }
    });
  }

  function unmountServerFromKernel(serverId) {
    if (boundKernel) {
      boundKernel.disposePlugin(`mcp:${serverId}`);
    }
    for (const [k, v] of toolMetaMap.entries()) {
      if (v.serverId === serverId) toolMetaMap.delete(k);
    }
  }

  function parseStdioFrames(sess, chunk) {
    sess.buffer = Buffer.concat([sess.buffer, chunk]);
    if (sess.buffer.length > 16 * 1024 * 1024) {
      sess.buffer = Buffer.alloc(0);
      sess.stderrLogs.push('[MCP] stdio 接收缓冲超过 16 MiB 上限，已清空防止内存溢出');
      if (sess.stderrLogs.length > 40) sess.stderrLogs.splice(0, sess.stderrLogs.length - 40);
      return;
    }
    while (sess.buffer.length > 0) {
      const str = sess.buffer.toString('utf8');
      if (/^Content-Length:\s*\d+/i.test(str)) {
        const headerEnd = sess.buffer.indexOf('\r\n\r\n');
        if (headerEnd < 0) break;
        const headerText = sess.buffer.slice(0, headerEnd).toString('utf8');
        const m = headerText.match(/Content-Length:\s*(\d+)/i);
        const len = m ? Number(m[1]) : 0;
        const total = headerEnd + 4 + len;
        if (sess.buffer.length < total) break;
        const bodyStr = sess.buffer.slice(headerEnd + 4, total).toString('utf8');
        sess.buffer = sess.buffer.slice(total);
        handleRpcIncoming(sess, bodyStr);
        continue;
      }
      const nlIdx = sess.buffer.indexOf(0x0a);
      if (nlIdx < 0) break;
      const line = sess.buffer.slice(0, nlIdx).toString('utf8').trim();
      sess.buffer = sess.buffer.slice(nlIdx + 1);
      if (line) handleRpcIncoming(sess, line);
    }
  }

  function handleRpcIncoming(sess, rawLine) {
    let msg;
    try {
      msg = JSON.parse(rawLine);
    } catch {
      return;
    }
    if (msg && msg.id !== undefined && sess.pending.has(msg.id)) {
      const entry = sess.pending.get(msg.id);
      sess.pending.delete(msg.id);
      clearTimeout(entry.timer);
      if (msg.error) {
        entry.reject(new Error(msg.error.message || `MCP RPC Error (${msg.error.code || 'unknown'})`));
      } else {
        entry.resolve(msg.result);
      }
    }
  }

  function sendStdioRpc(sess, method, params, timeoutMs = 20_000) {
    return new Promise((resolve, reject) => {
      if (!sess.proc || sess.proc.killed || !sess.proc.stdin?.writable) {
        reject(new Error('MCP 进程未运行或已退出'));
        return;
      }
      const id = sess.nextId++;
      const payload = JSON.stringify({ jsonrpc: '2.0', id, method, ...(params !== undefined ? { params } : {}) }) + '\n';
      const timer = setTimeout(() => {
        if (sess.pending.has(id)) {
          sess.pending.delete(id);
          reject(new Error(`MCP 请求超时：${method}`));
        }
      }, timeoutMs);
      sess.pending.set(id, { resolve, reject, timer });
      sess.proc.stdin.write(payload, 'utf8');
    });
  }

  function notifyStdioRpc(sess, method, params) {
    if (!sess.proc || sess.proc.killed || !sess.proc.stdin?.writable) return;
    const payload = JSON.stringify({ jsonrpc: '2.0', method, ...(params !== undefined ? { params } : {}) }) + '\n';
    sess.proc.stdin.write(payload, 'utf8');
  }

  function sendHttpRpc(cfg, sess, method, params, isNotification = false, timeoutMs = 20_000) {
    return new Promise((resolve, reject) => {
      let target;
      try {
        target = new URL(cfg.url);
      } catch {
        reject(new Error(`无效的 MCP HTTP 地址：${cfg.url}`));
        return;
      }
      const id = isNotification ? undefined : sess.nextId++;
      const bodyObj = isNotification
        ? { jsonrpc: '2.0', method, ...(params !== undefined ? { params } : {}) }
        : { jsonrpc: '2.0', id, method, ...(params !== undefined ? { params } : {}) };
      const payload = Buffer.from(JSON.stringify(bodyObj), 'utf8');
      const transport = target.protocol === 'https:' ? https : http;
      const headers = {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        'Content-Length': String(payload.length),
        ...(cfg.headers || {}),
        ...(sess.sessionId ? { 'Mcp-Session-Id': sess.sessionId } : {}),
      };
      const req = transport.request(
        target,
        { method: 'POST', headers, timeout: timeoutMs },
        (res) => {
          const sid = res.headers['mcp-session-id'];
          if (typeof sid === 'string' && sid) sess.sessionId = sid;
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => {
            if (isNotification) {
              resolve(null);
              return;
            }
            const raw = Buffer.concat(chunks).toString('utf8').trim();
            if ((res.statusCode || 500) >= 400) {
              reject(new Error(`MCP HTTP ${res.statusCode}: ${raw.slice(0, 200)}`));
              return;
            }
            if (!raw) {
              resolve({});
              return;
            }
            let parsed = null;
            if (raw.startsWith('data:') || raw.includes('\ndata:')) {
              for (const line of raw.split('\n')) {
                const t = line.trim();
                if (!t.startsWith('data:')) continue;
                const d = t.slice(5).trim();
                if (!d || d === '[DONE]') continue;
                try {
                  const item = JSON.parse(d);
                  if (item.id === id || item.result !== undefined || item.error !== undefined) {
                    parsed = item;
                  }
                } catch {}
              }
            } else {
              try {
                parsed = JSON.parse(raw);
              } catch {
                reject(new Error(`MCP 返回了非 JSON 响应：${raw.slice(0, 160)}`));
                return;
              }
            }
            if (!parsed) {
              reject(new Error('MCP HTTP 响应缺少有效 JSON-RPC 结果'));
              return;
            }
            if (parsed.error) {
              reject(new Error(parsed.error.message || 'MCP HTTP RPC Error'));
            } else {
              resolve(parsed.result);
            }
          });
        },
      );
      req.on('timeout', () => req.destroy(new Error(`MCP HTTP 请求超时：${method}`)));
      req.on('error', reject);
      req.write(payload);
      req.end();
    });
  }

  function openLegacySseStream(cfg, sess, timeoutMs = 15_000) {
    return new Promise((resolve, reject) => {
      let target;
      try {
        target = new URL(cfg.url);
      } catch {
        reject(new Error(`无效的 MCP SSE 地址：${cfg.url}`));
        return;
      }
      const mod = target.protocol === 'https:' ? https : http;
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          try { req.destroy(); } catch {}
          reject(new Error('MCP SSE 握手超时：未收到 endpoint 事件'));
        }
      }, timeoutMs);

      const req = mod.request(
        target,
        {
          method: 'GET',
          headers: {
            Accept: 'text/event-stream',
            'Cache-Control': 'no-cache',
            ...(cfg.headers || {}),
          },
        },
        (res) => {
          if ((res.statusCode || 500) >= 400) {
            clearTimeout(timer);
            settled = true;
            reject(new Error(`MCP SSE HTTP ${res.statusCode}`));
            res.resume();
            return;
          }
          sess.sseReq = req;
          sess.sseRes = res;
          let buf = '';
          let curEvent = 'message';
          let curData = [];
          const flushEvent = () => {
            if (curData.length === 0) return;
            const dataStr = curData.join('\n').trim();
            const evName = curEvent || 'message';
            curEvent = 'message';
            curData = [];
            if (evName === 'endpoint' && dataStr) {
              try {
                sess.ssePostUrl = new URL(dataStr, target).toString();
                if (!settled) {
                  settled = true;
                  clearTimeout(timer);
                  resolve(sess.ssePostUrl);
                }
              } catch (e) {
                if (!settled) {
                  settled = true;
                  clearTimeout(timer);
                  reject(e);
                }
              }
              return;
            }
            if (dataStr && dataStr !== '[DONE]') {
              handleRpcIncoming(sess, dataStr);
            }
          };

          res.on('data', (chunk) => {
            buf += chunk.toString('utf8');
            if (buf.length > 4 * 1024 * 1024) {
              buf = '';
              curData = [];
              return;
            }
            let idx;
            while ((idx = buf.indexOf('\n')) >= 0) {
              const line = buf.slice(0, idx).replace(/\r$/, '');
              buf = buf.slice(idx + 1);
              if (line === '') {
                flushEvent();
              } else if (line.startsWith('event:')) {
                curEvent = line.slice(6).trim();
              } else if (line.startsWith('data:')) {
                curData.push(line.slice(5).trim());
              }
            }
          });
          res.on('error', (err) => {
            if (!settled) {
              settled = true;
              clearTimeout(timer);
              reject(err);
            }
            if (sess.status === 'connected') {
              sess.status = 'disconnected';
              unmountServerFromKernel(cfg.id);
            }
          });
          res.on('end', () => {
            if (!settled) {
              settled = true;
              clearTimeout(timer);
              reject(new Error('MCP SSE 流提前关闭'));
            }
            if (sess.status === 'connected') {
              sess.status = 'disconnected';
              unmountServerFromKernel(cfg.id);
            }
          });
        },
      );
      req.on('error', (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(err);
        }
      });
      req.end();
    });
  }

  function sendSseRpc(cfg, sess, method, params, isNotification = false, timeoutMs = 20_000) {
    return new Promise((resolve, reject) => {
      if (!sess.ssePostUrl) {
        reject(new Error('MCP SSE endpoint 尚未就绪'));
        return;
      }
      const target = new URL(sess.ssePostUrl);
      const id = isNotification ? undefined : sess.nextId++;
      const bodyObj = isNotification
        ? { jsonrpc: '2.0', method, ...(params !== undefined ? { params } : {}) }
        : { jsonrpc: '2.0', id, method, ...(params !== undefined ? { params } : {}) };
      const payload = Buffer.from(JSON.stringify(bodyObj), 'utf8');
      const mod = target.protocol === 'https:' ? https : http;

      if (!isNotification) {
        const timer = setTimeout(() => {
          if (sess.pending.has(id)) {
            sess.pending.delete(id);
            reject(new Error(`MCP SSE 请求超时：${method}`));
          }
        }, timeoutMs);
        sess.pending.set(id, { resolve, reject, timer });
      }

      const req = mod.request(
        target,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': String(payload.length),
            ...(cfg.headers || {}),
          },
          timeout: timeoutMs,
        },
        (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => {
            if ((res.statusCode || 500) >= 400) {
              const errMsg = `MCP SSE POST ${res.statusCode}: ${Buffer.concat(chunks).toString('utf8').slice(0, 160)}`;
              if (!isNotification && sess.pending.has(id)) {
                const entry = sess.pending.get(id);
                sess.pending.delete(id);
                clearTimeout(entry.timer);
                entry.reject(new Error(errMsg));
              } else if (isNotification) {
                reject(new Error(errMsg));
              }
              return;
            }
            if (isNotification) {
              resolve(null);
              return;
            }
            // Some SSE servers also reply directly in the POST body
            const raw = Buffer.concat(chunks).toString('utf8').trim();
            if (raw && raw.startsWith('{')) {
              handleRpcIncoming(sess, raw);
            }
          });
        },
      );
      req.on('timeout', () => req.destroy(new Error(`MCP SSE 请求超时：${method}`)));
      req.on('error', (err) => {
        if (!isNotification && sess.pending.has(id)) {
          const entry = sess.pending.get(id);
          sess.pending.delete(id);
          clearTimeout(entry.timer);
          entry.reject(err);
        } else if (isNotification) {
          reject(err);
        }
      });
      req.write(payload);
      req.end();
    });
  }

  function dispatchRpc(cfg, sess, method, params, isNotification = false, timeoutMs = 20_000) {
    if (cfg.transport === 'stdio') {
      if (isNotification) {
        notifyStdioRpc(sess, method, params);
        return Promise.resolve(null);
      }
      return sendStdioRpc(sess, method, params, timeoutMs);
    }
    if (cfg.transport === 'sse') {
      return sendSseRpc(cfg, sess, method, params, isNotification, timeoutMs);
    }
    return sendHttpRpc(cfg, sess, method, params, isNotification, timeoutMs);
  }

  async function connectServer(serverId) {
    const cleanId = normalizeServerId(serverId);
    const cfg = readConfigs().find((s) => s.id === cleanId);
    if (!cfg) throw new Error(`未找到 MCP 服务 (${cleanId})`);
    if (!cfg.enabled) throw new Error(`MCP 服务「${cfg.name}」当前已停用，请先启用后再连接`);

    await disconnectServer(cleanId);

    const sess = {
      serverId: cleanId,
      transport: cfg.transport,
      proc: null,
      sseReq: null,
      sseRes: null,
      ssePostUrl: '',
      nextId: 1,
      pending: new Map(),
      buffer: Buffer.alloc(0),
      tools: [],
      resources: [],
      prompts: [],
      stderrLogs: [],
      sessionId: '',
      serverInfo: null,
      status: 'connecting',
      error: '',
      connectedAt: null,
    };
    sessions.set(cleanId, sess);

    try {
      if (cfg.transport === 'stdio') {
        const enrichedPath = getEnrichedPath();
        const mergedEnv = { ...process.env, PATH: enrichedPath, ...(cfg.env || {}) };
        const resolvedCmd = resolveExecutable(cfg.command, mergedEnv.PATH) || cfg.command;
        const proc = spawn(resolvedCmd, cfg.args || [], {
          shell: false,
          env: mergedEnv,
          stdio: ['pipe', 'pipe', 'pipe'],
        });
        sess.proc = proc;
        proc.stdout.on('data', (chunk) => parseStdioFrames(sess, chunk));
        proc.stderr.on('data', (chunk) => {
          const lines = String(chunk).split('\n').map((l) => l.trim()).filter(Boolean);
          for (const l of lines) {
            sess.stderrLogs.push(l.slice(0, 240));
            if (sess.stderrLogs.length > 40) sess.stderrLogs.shift();
          }
        });
        proc.on('error', (err) => {
          sess.status = 'error';
          sess.error = `进程启动失败（${cfg.command}）：${err.message}`;
          for (const entry of sess.pending.values()) {
            clearTimeout(entry.timer);
            entry.reject(new Error(sess.error));
          }
          sess.pending.clear();
          unmountServerFromKernel(cleanId);
        });
        proc.on('exit', (code, signal) => {
          const msg = `进程已退出 (code=${code ?? 'null'}, signal=${signal ?? 'none'})`;
          for (const entry of sess.pending.values()) {
            clearTimeout(entry.timer);
            entry.reject(new Error(msg));
          }
          sess.pending.clear();
          if (sess.status !== 'disconnected') {
            sess.status = code === 0 ? 'disconnected' : 'error';
            if (code !== 0) {
              const tailErr = sess.stderrLogs.slice(-2).join(' | ');
              sess.error = tailErr ? `${msg}：${tailErr}` : msg;
            }
          }
          unmountServerFromKernel(cleanId);
        });
      } else if (cfg.transport === 'sse') {
        await openLegacySseStream(cfg, sess);
      }

      const initRes = await dispatchRpc(cfg, sess, 'initialize', {
        protocolVersion: '2024-11-05',
        capabilities: { roots: { listChanged: false } },
        clientInfo: { name: 'jackyun-desktop', version: '0.3.0' },
      });
      sess.serverInfo = initRes?.serverInfo || null;
      await dispatchRpc(cfg, sess, 'notifications/initialized', {}, true).catch(() => {});

      const listed = await dispatchRpc(cfg, sess, 'tools/list', {}).catch(() => ({ tools: [] }));
      sess.tools = Array.isArray(listed?.tools) ? listed.tools : [];

      // Discover optional MCP Resources & Prompts (gracefully ignore if unsupported)
      const [resList, promptList] = await Promise.all([
        dispatchRpc(cfg, sess, 'resources/list', {}, false, 8_000).catch(() => null),
        dispatchRpc(cfg, sess, 'prompts/list', {}, false, 8_000).catch(() => null),
      ]);
      sess.resources = Array.isArray(resList?.resources) ? resList.resources : [];
      sess.prompts = Array.isArray(promptList?.prompts) ? promptList.prompts : [];

      sess.status = 'connected';
      sess.error = '';
      sess.connectedAt = new Date().toISOString();
      syncServerToKernel(cfg, sess.tools);
      return { ...cfg, ...getSessionInfo(cleanId) };
    } catch (err) {
      sess.status = 'error';
      const detail = err instanceof Error ? err.message : String(err);
      const tailErr = sess.stderrLogs.slice(-2).join(' | ');
      sess.error = tailErr && !detail.includes(tailErr) ? `${detail} (${tailErr})` : detail;
      if (sess.proc && !sess.proc.killed) {
        try { sess.proc.kill('SIGTERM'); } catch {}
      }
      if (sess.sseReq) {
        try { sess.sseReq.destroy(); } catch {}
      }
      unmountServerFromKernel(cleanId);
      throw new Error(sess.error);
    }
  }

  async function disconnectServer(serverId) {
    const cleanId = normalizeServerId(serverId);
    const sess = sessions.get(cleanId);
    unmountServerFromKernel(cleanId);
    if (!sess) return { disconnected: true, id: cleanId };
    sess.status = 'disconnected';
    for (const entry of sess.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(new Error('MCP 连接已主动断开'));
    }
    sess.pending.clear();
    if (sess.proc && !sess.proc.killed) {
      try { sess.proc.kill('SIGTERM'); } catch {}
    }
    if (sess.sseReq) {
      try { sess.sseReq.destroy(); } catch {}
    }
    sessions.delete(cleanId);
    return { disconnected: true, id: cleanId };
  }

  async function ensureConnectedSession(serverId) {
    const cleanId = normalizeServerId(serverId);
    const cfg = readConfigs().find((s) => s.id === cleanId);
    if (!cfg || !cfg.enabled) {
      throw new Error(`MCP 服务「${cleanId}」未启用`);
    }
    let sess = sessions.get(cleanId);
    if (!sess || sess.status !== 'connected') {
      await connectServer(cleanId);
      sess = sessions.get(cleanId);
    }
    if (!sess || sess.status !== 'connected') {
      throw new Error(`MCP 服务「${cfg.name}」连接不可用`);
    }
    return { cfg, sess, cleanId };
  }

  async function callMcpTool(serverId, rawToolName, args = {}) {
    const { cfg, sess, cleanId } = await ensureConnectedSession(serverId);
    const rpcResult = await dispatchRpc(cfg, sess, 'tools/call', { name: rawToolName, arguments: args || {} }, false, 30_000);
    const contentArr = Array.isArray(rpcResult?.content) ? rpcResult.content : [];
    const textParts = contentArr
      .map((item) => (item?.type === 'text' ? item.text : JSON.stringify(item)))
      .filter(Boolean);
    const outputText = textParts.join('\n').slice(0, 16_000);
    if (rpcResult?.isError) {
      throw new Error(outputText || `MCP 工具 ${rawToolName} 执行返回错误`);
    }
    return {
      serverId: cleanId,
      tool: rawToolName,
      text: outputText,
      structuredContent: rpcResult?.structuredContent ?? null,
      content: contentArr,
    };
  }

  async function readMcpResource(serverId, uri) {
    const { cfg, sess, cleanId } = await ensureConnectedSession(serverId);
    const cleanUri = String(uri || '').trim();
    if (!cleanUri) throw new Error('缺少资源 URI');
    const rpcResult = await dispatchRpc(cfg, sess, 'resources/read', { uri: cleanUri }, false, 20_000);
    const contents = Array.isArray(rpcResult?.contents) ? rpcResult.contents : [];
    const text = contents
      .map((c) => (typeof c?.text === 'string' ? c.text : c?.blob ? `[base64:${c.mimeType || 'binary'}, ${c.blob.length} chars]` : ''))
      .filter(Boolean)
      .join('\n')
      .slice(0, 20_000);
    return { serverId: cleanId, uri: cleanUri, text, contents };
  }

  async function getMcpPrompt(serverId, name, args = {}) {
    const { cfg, sess, cleanId } = await ensureConnectedSession(serverId);
    const cleanName = String(name || '').trim();
    if (!cleanName) throw new Error('缺少 Prompt 名称');
    const rpcResult = await dispatchRpc(cfg, sess, 'prompts/get', { name: cleanName, arguments: args || {} }, false, 20_000);
    const messages = Array.isArray(rpcResult?.messages) ? rpcResult.messages : [];
    const text = messages
      .map((m) => {
        const c = m?.content;
        if (typeof c === 'string') return c;
        if (c && typeof c.text === 'string') return c.text;
        return JSON.stringify(c || '');
      })
      .filter(Boolean)
      .join('\n\n')
      .slice(0, 20_000);
    return { serverId: cleanId, name: cleanName, description: rpcResult?.description || '', text, messages };
  }

  async function autoConnectEnabled() {
    const targets = readConfigs().filter((cfg) => cfg.enabled && cfg.autoConnect !== false);
    const results = [];
    // Connect sequentially in small batches of 3 so startup stays snappy
    for (let i = 0; i < targets.length; i += 3) {
      const slice = targets.slice(i, i + 3);
      const settled = await Promise.allSettled(slice.map((cfg) => connectServer(cfg.id)));
      settled.forEach((r, idx) => {
        results.push({
          id: slice[idx].id,
          ok: r.status === 'fulfilled',
          error: r.status === 'rejected' ? (r.reason?.message || String(r.reason)) : '',
        });
      });
    }
    return results;
  }

  function mountOnKernel(kernel) {
    boundKernel = kernel;
    for (const cfg of readConfigs()) {
      const sess = sessions.get(cfg.id);
      if (sess && sess.status === 'connected') {
        syncServerToKernel(cfg, sess.tools);
      }
    }
  }

  function getToolMeta(fullToolName) {
    return toolMetaMap.get(fullToolName) || null;
  }

  function shutdownAll() {
    for (const id of [...sessions.keys()]) {
      void disconnectServer(id);
    }
  }

  function sendJson(response, status, data) {
    response.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    response.end(JSON.stringify(data));
  }

  function readJsonBody(request, maxBytes = 2 * 1024 * 1024) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let total = 0;
      request.on('data', (c) => {
        total += c.length;
        if (total > maxBytes) {
          reject(new Error('请求体过大'));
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
          reject(new Error('无效的 JSON 请求'));
        }
      });
      request.on('error', reject);
    });
  }

  function buildListPayload(dir) {
    return {
      servers: listServers(),
      presets: getCuratedMcpPresets(dir),
      runtimes: probeRuntimes(),
      discoveredClients: discoverExternalClientConfigs(),
    };
  }

  function handleMcpApi(request, response) {
    const dir = getDataDir();
    if (!dir) return sendJson(response, 500, { error: '桌面数据目录未初始化' });

    if (request.method === 'GET') {
      return sendJson(response, 200, { result: buildListPayload(dir) });
    }
    if (request.method !== 'POST') return sendJson(response, 405, { error: 'Method Not Allowed' });

    void (async () => {
      try {
        const body = await readJsonBody(request);
        const action = String(body.action || 'list');
        if (action === 'list') {
          return sendJson(response, 200, { result: buildListPayload(dir) });
        }
        if (action === 'presets') {
          return sendJson(response, 200, { result: { presets: getCuratedMcpPresets(dir) } });
        }
        if (action === 'probe-runtimes') {
          return sendJson(response, 200, { result: { runtimes: probeRuntimes({ force: true }) } });
        }
        if (action === 'discover-clients') {
          return sendJson(response, 200, { result: { discoveredClients: discoverExternalClientConfigs() } });
        }
        if (action === 'import-client') {
          const out = importFromExternalClient(body.clientId);
          return sendJson(response, 200, { result: out });
        }
        if (action === 'upsert') {
          const server = upsertServer(body.server || body);
          return sendJson(response, 200, { result: { server, servers: listServers() } });
        }
        if (action === 'import-json') {
          const out = importMcpJson(body.json ?? body.data ?? body.text, { format: body.format || 'auto' });
          return sendJson(response, 200, { result: out });
        }
        if (action === 'toggle') {
          const cleanId = normalizeServerId(body.id);
          const list = readConfigs();
          const idx = list.findIndex((s) => s.id === cleanId);
          if (idx < 0) return sendJson(response, 404, { error: `未找到 MCP 服务 (${cleanId})` });
          list[idx].enabled = Boolean(body.enabled);
          list[idx].updatedAt = new Date().toISOString();
          writeConfigs(list);
          if (!list[idx].enabled) await disconnectServer(cleanId);
          return sendJson(response, 200, { result: { server: { ...list[idx], ...getSessionInfo(cleanId) }, servers: listServers() } });
        }
        if (action === 'delete') {
          const res = deleteServer(body.id);
          return sendJson(response, 200, { result: { ...res, servers: listServers() } });
        }
        if (action === 'connect') {
          const server = await connectServer(body.id);
          return sendJson(response, 200, { result: { server, servers: listServers() } });
        }
        if (action === 'disconnect') {
          await disconnectServer(body.id);
          return sendJson(response, 200, { result: { servers: listServers() } });
        }
        if (action === 'reconnect-all') {
          const results = await autoConnectEnabled();
          return sendJson(response, 200, { result: { results, servers: listServers() } });
        }
        if (action === 'test-tool') {
          const out = await callMcpTool(body.serverId, body.toolName, body.args || {});
          return sendJson(response, 200, { result: out });
        }
        if (action === 'read-resource') {
          const out = await readMcpResource(body.serverId, body.uri);
          return sendJson(response, 200, { result: out });
        }
        if (action === 'get-prompt') {
          const out = await getMcpPrompt(body.serverId, body.name, body.args || {});
          return sendJson(response, 200, { result: out });
        }
        return sendJson(response, 400, { error: `不支持的 MCP 操作：${action}` });
      } catch (err) {
        return sendJson(response, 400, { error: err instanceof Error ? err.message : 'MCP 操作失败' });
      }
    })();
  }

  return {
    listServers,
    listAllResources,
    listAllPrompts,
    upsertServer,
    importMcpJson,
    discoverExternalClientConfigs,
    importFromExternalClient,
    probeRuntimes,
    deleteServer,
    connectServer,
    disconnectServer,
    autoConnectEnabled,
    callMcpTool,
    readMcpResource,
    getMcpPrompt,
    mountOnKernel,
    getToolMeta,
    shutdownAll,
    handleMcpApi,
    getCuratedPresets: () => getCuratedMcpPresets(getDataDir()),
  };
}

module.exports = {
  createMcpManager,
  getCuratedMcpPresets,
  normalizeServerId,
  sanitizeToolSegment,
  getEnrichedPath,
  resolveExecutable,
  probeRuntimes,
  parseCodexTomlMcpServers,
};
