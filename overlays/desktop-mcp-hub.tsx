'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';

export interface McpToolItem {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
}

export interface McpResourceItem {
  uri: string;
  name?: string;
  description?: string;
  mimeType?: string;
}

export interface McpPromptItem {
  name: string;
  description?: string;
  arguments?: Array<{ name: string; description?: string; required?: boolean }>;
}

export interface McpServerRecord {
  id: string;
  name: string;
  description?: string;
  transport: 'stdio' | 'http' | 'sse';
  command?: string;
  args?: string[];
  url?: string;
  enabled: boolean;
  autoConnect?: boolean;
  requiresNetwork?: boolean;
  requireApproval?: boolean;
  license?: string;
  source?: string;
  status: 'connected' | 'connecting' | 'disconnected' | 'error';
  error?: string;
  connectedAt?: string | null;
  tools?: McpToolItem[];
  resources?: McpResourceItem[];
  prompts?: McpPromptItem[];
  stderrLogs?: string[];
}

export interface McpPresetItem {
  id: string;
  name: string;
  description: string;
  license?: string;
  transport: 'stdio' | 'http' | 'sse';
  command: string;
  args: string[];
  env?: Record<string, string>;
  requiresNetwork?: boolean;
  requireApproval?: boolean;
  category?: string;
}

export interface DiscoveredClient {
  id: string;
  name: string;
  format: 'json' | 'toml';
  configPath: string;
  exists: boolean;
  serverCount: number;
  serverNames: string[];
}

export interface RuntimeProbeMap {
  [bin: string]: { available: boolean; path: string };
}

export interface WorkspaceRootRecord {
  id: string;
  label: string;
  path: string;
  exists: boolean;
  addedAt?: string;
}

interface DesktopMcpHubProps {
  variant?: 'modal' | 'inline';
  open?: boolean;
  onClose?: () => void;
  onChanged?: () => void;
  onInsertPrompt?: (text: string) => void;
}

const CATEGORY_LABELS: Record<string, string> = {
  reasoning: '推理与记忆',
  docs: '实时文档',
  web: '网页与浏览器',
  files: '本地文件',
  dev: '代码仓库',
  data: '数据库分析',
  utility: '效率工具',
};

export default function DesktopMcpHub({
  variant = 'inline',
  open = true,
  onClose,
  onChanged,
  onInsertPrompt,
}: DesktopMcpHubProps) {
  const [tab, setTab] = useState<'servers' | 'discover' | 'custom' | 'workspaces'>('servers');
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState('');
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const [servers, setServers] = useState<McpServerRecord[]>([]);
  const [presets, setPresets] = useState<McpPresetItem[]>([]);
  const [runtimes, setRuntimes] = useState<RuntimeProbeMap>({});
  const [clients, setClients] = useState<DiscoveredClient[]>([]);
  const [workspaces, setWorkspaces] = useState<WorkspaceRootRecord[]>([]);

  // Inspector state per server
  const [expandedServerId, setExpandedServerId] = useState<string>('');
  const [testTarget, setTestTarget] = useState<{ serverId: string; toolName: string } | null>(null);
  const [testArgsJson, setTestArgsJson] = useState('{}');
  const [testOutput, setTestOutput] = useState<string>('');
  const [previewTitle, setPreviewTitle] = useState<string>('');
  const [previewBody, setPreviewBody] = useState<string>('');

  // Custom server form state
  const [customName, setCustomName] = useState('');
  const [customTransport, setCustomTransport] = useState<'stdio' | 'http' | 'sse'>('stdio');
  const [customCommand, setCustomCommand] = useState('npx');
  const [customArgs, setCustomArgs] = useState('-y @modelcontextprotocol/server-sequential-thinking');
  const [customUrl, setCustomUrl] = useState('');
  const [customEnvJson, setCustomEnvJson] = useState('');
  const [customHeadersJson, setCustomHeadersJson] = useState('');
  const [customRequireApproval, setCustomRequireApproval] = useState(true);
  const [customRequiresNetwork, setCustomRequiresNetwork] = useState(false);
  const [importText, setImportText] = useState('');

  // Workspace form state
  const [wsPath, setWsPath] = useState('');
  const [wsLabel, setWsLabel] = useState('');

  const flash = useCallback((kind: 'ok' | 'err', text: string) => {
    setNotice({ kind, text });
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [mcpRes, wsRes] = await Promise.all([
        fetch('/__desktop/v1/mcp', { cache: 'no-store' }),
        fetch('/__desktop/v1/harness', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'list-workspaces' }),
        }),
      ]);
      const mcpJson = await mcpRes.json();
      if (mcpRes.ok && mcpJson?.result) {
        setServers(Array.isArray(mcpJson.result.servers) ? mcpJson.result.servers : []);
        setPresets(Array.isArray(mcpJson.result.presets) ? mcpJson.result.presets : []);
        setRuntimes(mcpJson.result.runtimes || {});
        setClients(Array.isArray(mcpJson.result.discoveredClients) ? mcpJson.result.discoveredClients : []);
      }
      const wsJson = await wsRes.json();
      if (wsRes.ok && wsJson?.result) {
        setWorkspaces(Array.isArray(wsJson.result.workspaces) ? wsJson.result.workspaces : []);
      }
    } catch (err) {
      flash('err', err instanceof Error ? err.message : '加载 MCP 状态失败');
    } finally {
      setLoading(false);
    }
  }, [flash]);

  useEffect(() => {
    if (variant === 'inline' || open) {
      void loadAll();
    }
  }, [variant, open, loadAll]);

  useEffect(() => {
    if (variant !== 'modal' || !open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [variant, open, onClose]);

  const stats = useMemo(() => {
    const connected = servers.filter((s) => s.status === 'connected');
    return {
      totalServers: servers.length,
      connectedServers: connected.length,
      tools: connected.reduce((n, s) => n + (s.tools?.length || 0), 0),
      resources: connected.reduce((n, s) => n + (s.resources?.length || 0), 0),
      prompts: connected.reduce((n, s) => n + (s.prompts?.length || 0), 0),
      workspaces: workspaces.length,
    };
  }, [servers, workspaces]);

  const installedIds = useMemo(() => new Set(servers.map((s) => s.id)), [servers]);

  const callMcp = async (payload: Record<string, unknown>, key: string, okMsg?: string) => {
    setBusyId(key);
    setNotice(null);
    try {
      const res = await fetch('/__desktop/v1/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'MCP 操作失败');
      if (Array.isArray(json?.result?.servers)) setServers(json.result.servers);
      if (okMsg) flash('ok', okMsg);
      onChanged?.();
      return json?.result;
    } catch (err) {
      flash('err', err instanceof Error ? err.message : '操作失败');
      return null;
    } finally {
      setBusyId('');
    }
  };

  const handleInstallPreset = async (preset: McpPresetItem) => {
    const saved = await callMcp({ action: 'upsert', server: preset }, `preset:${preset.id}`);
    if (!saved) return;
    const connected = await callMcp(
      { action: 'connect', id: preset.id },
      `preset:${preset.id}`,
      `已接入并连接「${preset.name}」`,
    );
    if (connected) {
      setExpandedServerId(preset.id);
      setTab('servers');
    }
  };

  const handleImportClient = async (client: DiscoveredClient) => {
    const out = await callMcp(
      { action: 'import-client', clientId: client.id },
      `client:${client.id}`,
    );
    if (out) {
      flash('ok', `已从 ${client.name} 导入 ${out.imported || 0} 个 MCP 服务，请点击「连接」或「全部重连」启用`);
      setTab('servers');
    }
  };

  const handleSaveCustom = async () => {
    if (!customName.trim()) {
      flash('err', '请填写服务名称');
      return;
    }
    let env: Record<string, string> = {};
    let headers: Record<string, string> = {};
    try {
      if (customEnvJson.trim()) env = JSON.parse(customEnvJson);
      if (customHeadersJson.trim()) headers = JSON.parse(customHeadersJson);
    } catch {
      flash('err', '环境变量或请求头必须是合法 JSON 对象，例如 {"API_KEY":"xxx"}');
      return;
    }
    const args = customArgs.trim()
      ? customArgs.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g)?.map((a) => a.replace(/^["']|["']$/g, '')) || []
      : [];
    const payload = {
      action: 'upsert',
      server: {
        name: customName.trim(),
        transport: customTransport,
        command: customTransport === 'stdio' ? customCommand.trim() : '',
        args: customTransport === 'stdio' ? args : [],
        url: customTransport !== 'stdio' ? customUrl.trim() : '',
        env,
        headers,
        requireApproval: customRequireApproval,
        requiresNetwork: customRequiresNetwork || customTransport !== 'stdio',
        enabled: true,
      },
    };
    const out = await callMcp(payload, 'custom-save', `已保存 MCP 服务「${customName.trim()}」`);
    if (out?.server?.id) {
      await callMcp({ action: 'connect', id: out.server.id }, 'custom-save', `已保存并连接「${customName.trim()}」`);
      setCustomName('');
      setCustomUrl('');
      setCustomEnvJson('');
      setCustomHeadersJson('');
      setTab('servers');
    }
  };

  const handleImportText = async () => {
    if (!importText.trim()) {
      flash('err', '请先粘贴 Claude/Cursor JSON 或 Codex TOML 配置');
      return;
    }
    const out = await callMcp({ action: 'import-json', text: importText }, 'import-text');
    if (out) {
      flash('ok', `成功导入 ${out.imported || 0} 个 MCP 服务`);
      setImportText('');
      setTab('servers');
    }
  };

  const handleRunTestTool = async () => {
    if (!testTarget) return;
    let parsedArgs: Record<string, unknown> = {};
    try {
      parsedArgs = testArgsJson.trim() ? JSON.parse(testArgsJson) : {};
    } catch {
      setTestOutput('参数 JSON 格式错误，请检查语法');
      return;
    }
    setBusyId(`test:${testTarget.serverId}:${testTarget.toolName}`);
    setTestOutput('正在调用 MCP 工具…');
    try {
      const res = await fetch('/__desktop/v1/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'test-tool',
          serverId: testTarget.serverId,
          toolName: testTarget.toolName,
          args: parsedArgs,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || '调用失败');
      setTestOutput(json?.result?.text || JSON.stringify(json?.result, null, 2));
    } catch (err) {
      setTestOutput(`错误：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusyId('');
    }
  };

  const handleReadResource = async (serverId: string, uri: string) => {
    setBusyId(`res:${serverId}:${uri}`);
    try {
      const res = await fetch('/__desktop/v1/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'read-resource', serverId, uri }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || '读取资源失败');
      setPreviewTitle(`MCP 资源 · ${uri}`);
      setPreviewBody(json?.result?.text || JSON.stringify(json?.result, null, 2));
    } catch (err) {
      flash('err', err instanceof Error ? err.message : '读取资源失败');
    } finally {
      setBusyId('');
    }
  };

  const handleUsePrompt = async (serverId: string, name: string) => {
    setBusyId(`prompt:${serverId}:${name}`);
    try {
      const res = await fetch('/__desktop/v1/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'get-prompt', serverId, name, args: {} }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || '获取 Prompt 失败');
      const text = String(json?.result?.text || '').trim();
      if (onInsertPrompt && text) {
        onInsertPrompt(text);
        onClose?.();
      } else {
        setPreviewTitle(`MCP Prompt · ${name}`);
        setPreviewBody(text || JSON.stringify(json?.result, null, 2));
      }
    } catch (err) {
      flash('err', err instanceof Error ? err.message : '获取 Prompt 失败');
    } finally {
      setBusyId('');
    }
  };

  const handleAddWorkspace = async () => {
    if (!wsPath.trim()) {
      flash('err', '请输入本机项目或学习文件夹路径（例如 ~/Developer/my-project）');
      return;
    }
    setBusyId('ws-add');
    setNotice(null);
    try {
      const res = await fetch('/__desktop/v1/harness', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'add-workspace', path: wsPath.trim(), label: wsLabel.trim() }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || '添加工作区失败');
      setWorkspaces(Array.isArray(json?.result?.workspaces) ? json.result.workspaces : []);
      setWsPath('');
      setWsLabel('');
      flash('ok', `已授权只读工作区：${json?.result?.workspace?.label || wsPath.trim()}`);
      onChanged?.();
    } catch (err) {
      flash('err', err instanceof Error ? err.message : '添加工作区失败');
    } finally {
      setBusyId('');
    }
  };

  const handleRemoveWorkspace = async (id: string) => {
    setBusyId(`ws-del:${id}`);
    try {
      const res = await fetch('/__desktop/v1/harness', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'remove-workspace', id }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || '移除工作区失败');
      setWorkspaces(Array.isArray(json?.result?.workspaces) ? json.result.workspaces : []);
      flash('ok', '已取消该本地工作区授权');
      onChanged?.();
    } catch (err) {
      flash('err', err instanceof Error ? err.message : '移除工作区失败');
    } finally {
      setBusyId('');
    }
  };

  if (variant === 'modal' && !open) return null;

  const content = (
    <div className="flex flex-col gap-4 text-[var(--foreground)]">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--foreground)] text-[var(--background)]">
              <span className="material-icons-round text-[17px]">hub</span>
            </span>
            <h2 className="text-base font-semibold tracking-tight">MCP 与 Agent 能力中心</h2>
            <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-500">
              MCP 2024-11-05 · stdio / HTTP / SSE
            </span>
          </div>
          <p className="mt-1 text-xs text-[var(--muted-foreground)]">
            让本地模型（LM Studio / Ollama）与云端模型无缝挂载外部 MCP 工具、资源、提示词及受控本地代码工作区。
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={loading || busyId === 'reconnect-all'}
            onClick={() => void callMcp({ action: 'reconnect-all' }, 'reconnect-all', '已重新连接全部已启用的 MCP 服务')}
            className="inline-flex items-center gap-1 rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-2.5 py-1.5 text-xs font-medium hover:border-[var(--foreground)]/30 disabled:opacity-50"
          >
            <span className="material-icons-round text-sm">sync</span>
            {busyId === 'reconnect-all' ? '连接中…' : '全部重连'}
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadAll()}
            className="inline-flex items-center gap-1 rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-2.5 py-1.5 text-xs font-medium hover:border-[var(--foreground)]/30 disabled:opacity-50"
          >
            <span className="material-icons-round text-sm">refresh</span>
            刷新
          </button>
          {variant === 'modal' && onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭 MCP 能力中心"
              className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-[var(--card-border)] text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
            >
              <span className="material-icons-round text-base">close</span>
            </button>
          )}
        </div>
      </div>

      {/* Live Telemetry & Runtime Health Strip */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-2">
          <div className="text-[11px] text-[var(--muted-foreground)]">已连接 MCP</div>
          <div className="mt-0.5 text-sm font-semibold">
            {stats.connectedServers} <span className="text-xs font-normal text-[var(--muted-foreground)]">/ {stats.totalServers}</span>
          </div>
        </div>
        <div className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-2">
          <div className="text-[11px] text-[var(--muted-foreground)]">实时挂载工具</div>
          <div className="mt-0.5 text-sm font-semibold">{stats.tools} 个 MCP 工具</div>
        </div>
        <div className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-2">
          <div className="text-[11px] text-[var(--muted-foreground)]">资源与提示词</div>
          <div className="mt-0.5 text-sm font-semibold">
            {stats.resources} 资源 · {stats.prompts} 模板
          </div>
        </div>
        <div className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-2">
          <div className="text-[11px] text-[var(--muted-foreground)]">授权本地工作区</div>
          <div className="mt-0.5 text-sm font-semibold">{stats.workspaces} 个目录</div>
        </div>
      </div>

      {/* Runtime Probes */}
      {Object.keys(runtimes).length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-[11px]">
          <span className="mr-1 font-medium text-[var(--muted-foreground)]">本机运行环境探测：</span>
          {['npx', 'node', 'uvx', 'python3', 'git', 'docker'].map((bin) => {
            const info = runtimes[bin];
            if (!info) return null;
            return (
              <span
                key={bin}
                title={info.available ? `${bin}: ${info.path}` : `未检测到 ${bin}（如需使用基于 ${bin} 的 MCP 服务请先安装）`}
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] ${
                  info.available
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-500'
                    : 'border-[var(--card-border)] text-[var(--muted-foreground)] opacity-70'
                }`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${info.available ? 'bg-emerald-500' : 'bg-zinc-400'}`} />
                {bin}
              </span>
            );
          })}
        </div>
      )}

      {/* Notice Banner */}
      {notice && (
        <div
          className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${
            notice.kind === 'ok'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-500'
              : 'border-rose-500/30 bg-rose-500/10 text-rose-500'
          }`}
        >
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} className="opacity-70 hover:opacity-100">
            <span className="material-icons-round text-sm">close</span>
          </button>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-[var(--card-border)] pb-2">
        {[
          { id: 'servers', label: `已接入服务 (${servers.length})`, icon: 'dns' },
          { id: 'discover', label: '精选市场 & 一键导入', icon: 'explore' },
          { id: 'custom', label: '自定义 / JSON & TOML', icon: 'code' },
          { id: 'workspaces', label: `本地工作区 (${workspaces.length})`, icon: 'folder_open' },
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id as typeof tab)}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition ${
              tab === item.id
                ? 'bg-[var(--foreground)] text-[var(--background)]'
                : 'border border-[var(--card-border)] bg-[var(--background)] text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
            }`}
          >
            <span className="material-icons-round text-sm">{item.icon}</span>
            {item.label}
          </button>
        ))}
      </div>

      {/* TAB 1: Configured & Connected MCP Servers */}
      {tab === 'servers' && (
        <div className="space-y-3">
          {servers.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[var(--card-border)] p-6 text-center">
              <p className="text-sm font-medium">尚未接入任何 MCP 服务</p>
              <p className="mt-1 text-xs text-[var(--muted-foreground)]">
                你可以从「精选市场」一键接入官方 MIT 开源 MCP，或直接从本机 Claude Desktop / Cursor / Codex CLI 一键导入。
              </p>
              <button
                type="button"
                onClick={() => setTab('discover')}
                className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-[var(--foreground)] px-4 py-2 text-xs font-semibold text-[var(--background)]"
              >
                <span className="material-icons-round text-sm">explore</span>
                前往精选市场 & 一键导入
              </button>
            </div>
          ) : (
            servers.map((srv) => {
              const isExpanded = expandedServerId === srv.id;
              const isBusy = busyId === `srv:${srv.id}`;
              return (
                <div
                  key={srv.id}
                  className="rounded-2xl border border-[var(--card-border)] bg-[var(--background)] p-3.5 transition"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`h-2 w-2 shrink-0 rounded-full ${
                            srv.status === 'connected'
                              ? 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.7)]'
                              : srv.status === 'error'
                                ? 'bg-rose-500'
                                : 'bg-zinc-400'
                          }`}
                        />
                        <span className="text-sm font-semibold">{srv.name}</span>
                        <span className="rounded-md border border-[var(--card-border)] px-1.5 py-0.5 font-mono text-[10px] uppercase text-[var(--muted-foreground)]">
                          {srv.transport}
                        </span>
                        {srv.source && (
                          <span className="rounded-md bg-[var(--card)] px-1.5 py-0.5 text-[10px] text-[var(--muted-foreground)]">
                            来源: {srv.source}
                          </span>
                        )}
                        {srv.status === 'connected' && (
                          <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-500">
                            {srv.tools?.length || 0} 工具
                            {(srv.resources?.length || 0) > 0 ? ` · ${srv.resources?.length} 资源` : ''}
                            {(srv.prompts?.length || 0) > 0 ? ` · ${srv.prompts?.length} 模板` : ''}
                          </span>
                        )}
                      </div>
                      <p className="mt-1 truncate font-mono text-[11px] text-[var(--muted-foreground)]">
                        {srv.transport === 'stdio'
                          ? `${srv.command} ${(srv.args || []).join(' ')}`
                          : srv.url}
                      </p>
                      {srv.error && (
                        <p className="mt-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-500">
                          {srv.error}
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {srv.status === 'connected' ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void callMcp({ action: 'disconnect', id: srv.id }, `srv:${srv.id}`, `已断开「${srv.name}」`)}
                          className="rounded-xl border border-[var(--card-border)] px-2.5 py-1 text-xs font-medium hover:border-rose-500/40 hover:text-rose-500 disabled:opacity-50"
                        >
                          断开
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={isBusy || !srv.enabled}
                          onClick={() => void callMcp({ action: 'connect', id: srv.id }, `srv:${srv.id}`, `已连接「${srv.name}」`)}
                          className="rounded-xl bg-[var(--foreground)] px-2.5 py-1 text-xs font-semibold text-[var(--background)] disabled:opacity-50"
                        >
                          {isBusy ? '连接中…' : '连接'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setExpandedServerId(isExpanded ? '' : srv.id)}
                        className="rounded-xl border border-[var(--card-border)] px-2.5 py-1 text-xs font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                      >
                        {isExpanded ? '收起详情' : '检视工具'}
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void callMcp({ action: 'delete', id: srv.id }, `srv:${srv.id}`, `已移除「${srv.name}」`)}
                        className="rounded-xl border border-[var(--card-border)] px-2 py-1 text-xs text-[var(--muted-foreground)] hover:border-rose-500/40 hover:text-rose-500"
                        title="删除此 MCP 服务"
                      >
                        <span className="material-icons-round text-sm">delete_outline</span>
                      </button>
                    </div>
                  </div>

                  {/* Expanded Inspector: Tools + Resources + Prompts + Logs */}
                  {isExpanded && (
                    <div className="mt-3 space-y-3 border-t border-[var(--card-border)] pt-3">
                      {srv.tools && srv.tools.length > 0 && (
                        <div>
                          <div className="mb-1.5 text-[11px] font-semibold text-[var(--muted-foreground)]">
                            暴露工具（AI 已自动可见并可调用）
                          </div>
                          <div className="grid gap-1.5 sm:grid-cols-2">
                            {srv.tools.map((t) => (
                              <div
                                key={t.name}
                                className="flex items-start justify-between gap-2 rounded-xl border border-[var(--card-border)] bg-[var(--card)] p-2"
                              >
                                <div className="min-w-0">
                                  <div className="truncate font-mono text-[11px] font-semibold">{t.name}</div>
                                  {t.description && (
                                    <p className="mt-0.5 line-clamp-2 text-[11px] text-[var(--muted-foreground)]">
                                      {t.description}
                                    </p>
                                  )}
                                </div>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setTestTarget({ serverId: srv.id, toolName: t.name });
                                    setTestArgsJson('{}');
                                    setTestOutput('');
                                  }}
                                  className="shrink-0 rounded-lg border border-[var(--card-border)] px-2 py-0.5 text-[10px] font-medium hover:border-[var(--foreground)]/40"
                                >
                                  测试
                                </button>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {srv.resources && srv.resources.length > 0 && (
                        <div>
                          <div className="mb-1.5 text-[11px] font-semibold text-[var(--muted-foreground)]">
                            外部资源（Resources）
                          </div>
                          <div className="space-y-1">
                            {srv.resources.map((r) => (
                              <div
                                key={r.uri}
                                className="flex items-center justify-between gap-2 rounded-xl border border-[var(--card-border)] bg-[var(--card)] px-2.5 py-1.5 text-xs"
                              >
                                <div className="min-w-0">
                                  <div className="truncate font-medium">{r.name || r.uri}</div>
                                  <div className="truncate font-mono text-[10px] text-[var(--muted-foreground)]">{r.uri}</div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => void handleReadResource(srv.id, r.uri)}
                                  className="shrink-0 rounded-lg border border-[var(--card-border)] px-2 py-0.5 text-[10px] font-medium hover:border-[var(--foreground)]/40"
                                >
                                  读取预览
                                </button>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {srv.prompts && srv.prompts.length > 0 && (
                        <div>
                          <div className="mb-1.5 text-[11px] font-semibold text-[var(--muted-foreground)]">
                            提示词模板（Prompts）
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {srv.prompts.map((p) => (
                              <button
                                key={p.name}
                                type="button"
                                onClick={() => void handleUsePrompt(srv.id, p.name)}
                                className="inline-flex items-center gap-1 rounded-xl border border-[var(--card-border)] bg-[var(--card)] px-2.5 py-1 text-xs hover:border-[var(--foreground)]/40"
                                title={p.description || p.name}
                              >
                                <span className="material-icons-round text-xs">auto_awesome</span>
                                {p.name}
                                {onInsertPrompt && <span className="text-[10px] text-[var(--muted-foreground)]">→填入</span>}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {srv.stderrLogs && srv.stderrLogs.length > 0 && (
                        <details className="rounded-xl border border-[var(--card-border)] bg-[var(--card)] px-2.5 py-1.5">
                          <summary className="cursor-pointer text-[11px] font-medium text-[var(--muted-foreground)]">
                            进程日志 ({srv.stderrLogs.length} 行)
                          </summary>
                          <pre className="mt-1.5 max-h-28 overflow-auto whitespace-pre-wrap font-mono text-[10px] text-[var(--muted-foreground)]">
                            {srv.stderrLogs.join('\n')}
                          </pre>
                        </details>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}

          {/* Inline Tool Test Runner */}
          {testTarget && (
            <div className="rounded-2xl border border-indigo-500/30 bg-indigo-500/5 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-semibold">
                  工具在线调试：<span className="font-mono">{testTarget.serverId} / {testTarget.toolName}</span>
                </div>
                <button type="button" onClick={() => setTestTarget(null)} className="text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)]">
                  关闭
                </button>
              </div>
              <textarea
                value={testArgsJson}
                onChange={(e) => setTestArgsJson(e.target.value)}
                rows={3}
                className="mt-2 w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-2 font-mono text-xs"
                placeholder='{"key": "value"}'
              />
              <div className="mt-2 flex items-center gap-2">
                <button
                  type="button"
                  disabled={busyId.startsWith('test:')}
                  onClick={() => void handleRunTestTool()}
                  className="rounded-xl bg-[var(--foreground)] px-3 py-1.5 text-xs font-semibold text-[var(--background)] disabled:opacity-50"
                >
                  执行测试
                </button>
              </div>
              {testOutput && (
                <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-2.5 font-mono text-[11px]">
                  {testOutput}
                </pre>
              )}
            </div>
          )}

          {/* Resource / Prompt Preview Drawer */}
          {previewTitle && (
            <div className="rounded-2xl border border-[var(--card-border)] bg-[var(--background)] p-3.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold">{previewTitle}</span>
                <button type="button" onClick={() => { setPreviewTitle(''); setPreviewBody(''); }} className="text-xs text-[var(--muted-foreground)]">
                  关闭
                </button>
              </div>
              <pre className="mt-2 max-h-52 overflow-auto whitespace-pre-wrap rounded-xl border border-[var(--card-border)] bg-[var(--card)] p-2.5 font-mono text-[11px]">
                {previewBody}
              </pre>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: Discover External Clients + Curated Open-Source Presets */}
      {tab === 'discover' && (
        <div className="space-y-4">
          {/* Auto-discovered macOS clients */}
          <div className="rounded-2xl border border-[var(--card-border)] bg-[var(--background)] p-3.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold">本机外部 AI 客户端配置一键导入</h3>
                <p className="mt-0.5 text-[11px] text-[var(--muted-foreground)]">
                  自动扫描本机 Claude Desktop、Cursor、OpenAI Codex CLI（config.toml）、Windsurf 与 VS Code 的 MCP 配置，零重复配置。
                </p>
              </div>
            </div>
            <div className="mt-2.5 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {clients.map((c) => (
                <div
                  key={c.id}
                  className="flex flex-col justify-between gap-2 rounded-xl border border-[var(--card-border)] bg-[var(--card)] p-2.5"
                >
                  <div>
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-semibold">{c.name}</span>
                      <span className="rounded bg-[var(--background)] px-1.5 py-0.5 font-mono text-[10px] uppercase text-[var(--muted-foreground)]">
                        {c.format}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-[var(--muted-foreground)]">
                      {!c.exists
                        ? '本机未发现配置文件'
                        : c.serverCount > 0
                          ? `检测到 ${c.serverCount} 个服务：${c.serverNames.slice(0, 3).join(', ')}${c.serverCount > 3 ? '…' : ''}`
                          : '配置文件存在，但未配置 MCP 服务'}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={!c.exists || c.serverCount === 0 || busyId === `client:${c.id}`}
                    onClick={() => void handleImportClient(c)}
                    className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--background)] py-1.5 text-xs font-medium hover:border-[var(--foreground)]/40 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    {busyId === `client:${c.id}` ? '导入中…' : c.serverCount > 0 ? `一键导入 (${c.serverCount})` : '无可导入项'}
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Curated MIT / Apache-2.0 Preset Catalog */}
          <div>
            <h3 className="mb-2 text-xs font-semibold">精选开源 MCP 服务商店（MIT / Apache-2.0）</h3>
            <div className="grid gap-2.5 sm:grid-cols-2">
              {presets.map((p) => {
                const installed = installedIds.has(p.id);
                const runtimeReady = runtimes[p.command]?.available !== false;
                const isBusy = busyId === `preset:${p.id}`;
                return (
                  <div
                    key={p.id}
                    className="flex flex-col justify-between gap-2.5 rounded-2xl border border-[var(--card-border)] bg-[var(--background)] p-3"
                  >
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-semibold">{p.name}</span>
                        {p.category && (
                          <span className="rounded-full bg-[var(--card)] px-2 py-0.5 text-[10px] text-[var(--muted-foreground)]">
                            {CATEGORY_LABELS[p.category] || p.category}
                          </span>
                        )}
                        {p.license && (
                          <span className="rounded border border-[var(--card-border)] px-1 py-0.5 font-mono text-[9px] text-[var(--muted-foreground)]">
                            {p.license}
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-[11px] leading-relaxed text-[var(--muted-foreground)]">
                        {p.description}
                      </p>
                      <div className="mt-1.5 flex items-center gap-2 font-mono text-[10px] text-[var(--muted-foreground)]">
                        <span className={runtimeReady ? 'text-emerald-500' : 'text-amber-500'}>
                          ● 依赖 {p.command} {runtimeReady ? '就绪' : '未检测到'}
                        </span>
                        {p.requiresNetwork && <span>· 需联网</span>}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleInstallPreset(p)}
                      className={`w-full rounded-xl py-1.5 text-xs font-semibold transition ${
                        installed
                          ? 'border border-[var(--card-border)] bg-[var(--card)] text-[var(--foreground)] hover:border-[var(--foreground)]/40'
                          : 'bg-[var(--foreground)] text-[var(--background)] hover:opacity-90'
                      }`}
                    >
                      {isBusy ? '接入并握手中…' : installed ? '重新连接 / 更新配置' : '一键接入并连接'}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: Custom Server + JSON / Codex TOML Paste Import */}
      {tab === 'custom' && (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-2.5 rounded-2xl border border-[var(--card-border)] bg-[var(--background)] p-3.5">
            <h3 className="text-xs font-semibold">手动添加 MCP 服务（stdio / HTTP / SSE）</h3>
            <input
              value={customName}
              onChange={(e) => setCustomName(e.target.value)}
              placeholder="服务名称（如 GitHub MCP / DeepWiki）"
              className="w-full rounded-xl border border-[var(--card-border)] bg-[var(--card)] px-3 py-2 text-xs"
            />
            <div className="grid grid-cols-3 gap-1.5">
              {(['stdio', 'http', 'sse'] as const).map((tr) => (
                <button
                  key={tr}
                  type="button"
                  onClick={() => setCustomTransport(tr)}
                  className={`rounded-xl border py-1.5 font-mono text-xs uppercase ${
                    customTransport === tr
                      ? 'border-[var(--foreground)] bg-[var(--foreground)] text-[var(--background)]'
                      : 'border-[var(--card-border)] text-[var(--muted-foreground)]'
                  }`}
                >
                  {tr === 'http' ? 'Streamable HTTP' : tr}
                </button>
              ))}
            </div>
            {customTransport === 'stdio' ? (
              <>
                <input
                  value={customCommand}
                  onChange={(e) => setCustomCommand(e.target.value)}
                  placeholder="命令（如 npx / uvx / node / python3）"
                  className="w-full rounded-xl border border-[var(--card-border)] bg-[var(--card)] px-3 py-2 font-mono text-xs"
                />
                <input
                  value={customArgs}
                  onChange={(e) => setCustomArgs(e.target.value)}
                  placeholder="启动参数（空格分隔，如 -y @upstash/context7-mcp）"
                  className="w-full rounded-xl border border-[var(--card-border)] bg-[var(--card)] px-3 py-2 font-mono text-xs"
                />
                <textarea
                  value={customEnvJson}
                  onChange={(e) => setCustomEnvJson(e.target.value)}
                  rows={2}
                  placeholder='环境变量 JSON（可选），例如 {"GITHUB_TOKEN":"ghp_..."}'
                  className="w-full rounded-xl border border-[var(--card-border)] bg-[var(--card)] px-3 py-2 font-mono text-xs"
                />
              </>
            ) : (
              <>
                <input
                  value={customUrl}
                  onChange={(e) => setCustomUrl(e.target.value)}
                  placeholder={customTransport === 'sse' ? 'https://example.com/sse' : 'https://example.com/mcp'}
                  className="w-full rounded-xl border border-[var(--card-border)] bg-[var(--card)] px-3 py-2 font-mono text-xs"
                />
                <textarea
                  value={customHeadersJson}
                  onChange={(e) => setCustomHeadersJson(e.target.value)}
                  rows={2}
                  placeholder='自定义 HTTP Headers JSON（可选），例如 {"Authorization":"Bearer ..."}'
                  className="w-full rounded-xl border border-[var(--card-border)] bg-[var(--card)] px-3 py-2 font-mono text-xs"
                />
              </>
            )}
            <div className="flex flex-wrap gap-4 pt-1 text-xs">
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={customRequireApproval}
                  onChange={(e) => setCustomRequireApproval(e.target.checked)}
                />
                <span>写操作需确认弹窗</span>
              </label>
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={customRequiresNetwork}
                  onChange={(e) => setCustomRequiresNetwork(e.target.checked)}
                />
                <span>标记为联网工具</span>
              </label>
            </div>
            <button
              type="button"
              disabled={busyId === 'custom-save'}
              onClick={() => void handleSaveCustom()}
              className="w-full rounded-xl bg-[var(--foreground)] py-2 text-xs font-semibold text-[var(--background)] disabled:opacity-50"
            >
              {busyId === 'custom-save' ? '保存并连接中…' : '保存并立即连接'}
            </button>
          </div>

          <div className="flex flex-col justify-between gap-2.5 rounded-2xl border border-[var(--card-border)] bg-[var(--background)] p-3.5">
            <div>
              <h3 className="text-xs font-semibold">粘贴 JSON 或 Codex TOML 批量导入</h3>
              <p className="mt-1 text-[11px] text-[var(--muted-foreground)]">
                直接粘贴 Claude Desktop / Cursor 的 <code className="font-mono">mcpServers</code> JSON，或 OpenAI Codex CLI 的 <code className="font-mono">[mcp_servers.*]</code> TOML 配置。
              </p>
              <textarea
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
                rows={10}
                placeholder={`// Claude / Cursor JSON 示例:\n{\n  "mcpServers": {\n    "context7": {\n      "command": "npx",\n      "args": ["-y", "@upstash/context7-mcp"]\n    }\n  }\n}\n\n# 或 Codex CLI TOML 示例:\n[mcp_servers.context7]\ncommand = "npx"\nargs = ["-y", "@upstash/context7-mcp"]`}
                className="mt-2 w-full rounded-xl border border-[var(--card-border)] bg-[var(--card)] p-2.5 font-mono text-[11px]"
              />
            </div>
            <button
              type="button"
              disabled={busyId === 'import-text'}
              onClick={() => void handleImportText()}
              className="w-full rounded-xl border border-[var(--foreground)]/30 bg-[var(--card)] py-2 text-xs font-semibold hover:bg-[var(--foreground)] hover:text-[var(--background)] disabled:opacity-50"
            >
              {busyId === 'import-text' ? '解析导入中…' : '解析并批量导入'}
            </button>
          </div>
        </div>
      )}

      {/* TAB 4: Controlled Local Workspaces (Codex-Style Read-Only Allowlist) */}
      {tab === 'workspaces' && (
        <div className="space-y-3">
          <div className="rounded-2xl border border-[var(--card-border)] bg-[var(--background)] p-3.5">
            <h3 className="text-xs font-semibold">受控本地代码与资料工作区（对标 Codex 只读沙箱）</h3>
            <p className="mt-1 text-[11px] leading-relaxed text-[var(--muted-foreground)]">
              授权特定本地项目或学习资料夹后，AI 可直接调用内置的 <code className="font-mono">list_workspace_files</code>、
              <code className="font-mono">read_workspace_file</code>、<code className="font-mono">search_workspace_text</code> 检索代码、论文与笔记。
              安全白名单严格禁止访问系统目录、<code className="font-mono">~/.ssh</code>、<code className="font-mono">.env</code> 及私钥文件。
            </p>
            <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_160px_auto]">
              <input
                value={wsPath}
                onChange={(e) => setWsPath(e.target.value)}
                placeholder="本机文件夹路径，例如 ~/Developer/my-project"
                className="rounded-xl border border-[var(--card-border)] bg-[var(--card)] px-3 py-2 font-mono text-xs"
              />
              <input
                value={wsLabel}
                onChange={(e) => setWsLabel(e.target.value)}
                placeholder="别名（可选）"
                className="rounded-xl border border-[var(--card-border)] bg-[var(--card)] px-3 py-2 text-xs"
              />
              <button
                type="button"
                disabled={busyId === 'ws-add'}
                onClick={() => void handleAddWorkspace()}
                className="rounded-xl bg-[var(--foreground)] px-4 py-2 text-xs font-semibold text-[var(--background)] disabled:opacity-50"
              >
                {busyId === 'ws-add' ? '校验中…' : '添加授权'}
              </button>
            </div>
          </div>

          {workspaces.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[var(--card-border)] p-5 text-center text-xs text-[var(--muted-foreground)]">
              尚未添加本地工作区目录。添加后，你可以直接在对话里让本地 AI 帮你读代码、查 Bug 或整理项目文档。
            </div>
          ) : (
            <div className="space-y-2">
              {workspaces.map((ws) => (
                <div
                  key={ws.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--card-border)] bg-[var(--background)] px-3.5 py-2.5"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="material-icons-round text-base text-[var(--muted-foreground)]">folder</span>
                      <span className="text-xs font-semibold">{ws.label}</span>
                      <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] text-emerald-500">
                        只读沙箱
                      </span>
                      {!ws.exists && (
                        <span className="rounded-full bg-rose-500/10 px-2 py-0.5 text-[10px] text-rose-500">
                          目录不存在
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 truncate font-mono text-[11px] text-[var(--muted-foreground)]">{ws.path}</p>
                  </div>
                  <button
                    type="button"
                    disabled={busyId === `ws-del:${ws.id}`}
                    onClick={() => void handleRemoveWorkspace(ws.id)}
                    className="rounded-xl border border-[var(--card-border)] px-2.5 py-1 text-xs text-[var(--muted-foreground)] hover:border-rose-500/40 hover:text-rose-500"
                  >
                    取消授权
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );

  if (variant === 'inline') {
    return (
      <div className="rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-4 sm:p-5">
        {content}
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/55 p-3 backdrop-blur-sm sm:p-6"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div className="max-h-[88vh] w-full max-w-4xl overflow-y-auto rounded-3xl border border-[var(--card-border)] bg-[var(--card)] p-5 shadow-2xl sm:p-6">
        {content}
      </div>
    </div>
  );
}
