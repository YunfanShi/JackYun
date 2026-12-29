type Trace = { call: { name: string }; output: { pendingApproval?: boolean; rejected?: boolean; error?: string; result?: unknown } };

const TOOL_LABELS: Record<string, { zh: string; en: string; icon: string }> = {
  get_today_timetable: { zh: '读取今日课表', en: 'Read today timetable', icon: 'calendar_today' },
  swap_today_class: { zh: '调整今日课程', en: 'Swap today class', icon: 'swap_horiz' },
  start_focus_session: { zh: '开启专注计时', en: 'Start focus session', icon: 'timer' },
  stop_focus_session: { zh: '结束专注计时', en: 'Stop focus session', icon: 'timer_off' },
  toggle_keep_awake: { zh: '切换防休眠', en: 'Toggle keep awake', icon: 'coffee' },
  search_cues: { zh: '检索 CUE 错题库', en: 'Search CUE cards', icon: 'style' },
  create_cue_card: { zh: '新建 CUE 卡片', en: 'Create CUE card', icon: 'add_card' },
  list_study_tasks: { zh: '读取学习任务', en: 'Read study tasks', icon: 'checklist' },
  create_study_task: { zh: '创建学习任务', en: 'Create study task', icon: 'add_task' },
  search_knowledge_base: { zh: '检索本地知识库', en: 'Search knowledge base', icon: 'menu_book' },
  control_lan_host: { zh: '控制局域网服务', en: 'Control LAN host', icon: 'wifi_tethering' },
  open_floating_window: { zh: '打开灵动岛/悬浮窗', en: 'Open floating window', icon: 'picture_in_picture_alt' },
  close_floating_window: { zh: '关闭悬浮窗', en: 'Close floating window', icon: 'close_fullscreen' },
  list_study_notes: { zh: '列出本地笔记', en: 'List local notes', icon: 'description' },
  read_study_note: { zh: '阅读本地笔记', en: 'Read local note', icon: 'article' },
  write_study_note: { zh: '写入本地笔记', en: 'Write local note', icon: 'edit_note' },
  get_system_status: { zh: '检查系统状态', en: 'Check system status', icon: 'monitoring' },
  check_and_start_local_ai: { zh: '探测/唤醒本地模型', en: 'Probe & start local AI', icon: 'memory' },
  run_python_calc: { zh: '执行 Python 计算', en: 'Run Python calculation', icon: 'calculate' },
  web_search: { zh: '联网搜索资料', en: 'Search the web', icon: 'travel_explore' },
  fetch_webpage: { zh: '抓取网页正文', en: 'Fetch webpage', icon: 'language' },
  update_plan: { zh: '更新执行计划', en: 'Update execution plan', icon: 'fact_check' },
  list_workspace_files: { zh: '浏览工作区文件', en: 'List workspace files', icon: 'folder_open' },
  read_workspace_file: { zh: '读取工作区文件', en: 'Read workspace file', icon: 'draft' },
  search_workspace_text: { zh: '搜索工作区内容', en: 'Search workspace text', icon: 'search' },
  edit_workspace_file: { zh: '修改工作区文件', en: 'Edit workspace file', icon: 'edit' },
  write_workspace_file: { zh: '写入工作区文件', en: 'Write workspace file', icon: 'save' },
  run_workspace_command: { zh: '执行本机命令', en: 'Run local command', icon: 'terminal' },
  recall_memories: { zh: '回忆长期记忆', en: 'Recall memories', icon: 'psychology' },
  remember_fact: { zh: '写入长期记忆', en: 'Save to memory', icon: 'bookmark_add' },
  forget_memory: { zh: '移除长期记忆', en: 'Forget memory', icon: 'bookmark_remove' },
  mcp_list_resources: { zh: '列出 MCP 资源', en: 'List MCP resources', icon: 'hub' },
  mcp_read_resource: { zh: '读取 MCP 资源', en: 'Read MCP resource', icon: 'hub' },
  spawn_subagent: { zh: '委派子智能体调研', en: 'Delegate research sub-agent', icon: 'account_tree' },
  submit_cue_assessment: { zh: '结构化提交 CUE 评分', en: 'Submit structured CUE grade', icon: 'fact_check' },
  create_learning_plugin: { zh: '创建交互学习插件', en: 'Create learning plugin', icon: 'extension' },
};

export function humanizeToolName(name: string, lang: 'zh' | 'en' = 'zh'): { label: string; icon: string } {
  const key = String(name || '').trim();
  const known = TOOL_LABELS[key];
  if (known) return { label: lang === 'en' ? known.en : known.zh, icon: known.icon };
  if (key.startsWith('mcp__') || key.startsWith('mcp_')) {
    const clean = key.replace(/^mcp_+/, '').replace(/__/g, ' · ').replace(/_/g, ' ');
    return { label: lang === 'en' ? `MCP · ${clean}` : `插件工具 · ${clean}`, icon: 'extension' };
  }
  const readable = key.replace(/_/g, ' ').trim() || (lang === 'en' ? 'Tool' : '工具');
  return { label: readable, icon: 'build' };
}

/** Tool outcomes are stored separately from the model's message text. */
export function formatToolFeedback(trace: Trace[] | undefined, lang: 'zh' | 'en' = 'zh'): string {
  if (!trace?.length) return '';
  const isEn = lang === 'en';
  return trace.map(({ call, output }) => {
    const { label } = humanizeToolName(call.name, lang);
    const result = output.result && typeof output.result === 'object' ? output.result as Record<string, unknown> : null;
    const state = output.pendingApproval
      ? (isEn ? 'awaiting user confirmation, not executed yet' : '等待用户确认，尚未执行')
      : output.rejected
        ? (isEn ? 'rejected by user, not executed' : '用户已拒绝，未执行')
        : output.error || result?.ok === false || result?.success === false
          ? (isEn ? 'execution failed' : '执行失败')
          : output.result !== undefined
            ? (isEn ? 'executed, result returned' : '已执行，结果已返回')
            : (isEn ? 'unknown status, cannot confirm success' : '状态未知，不能认定成功');
    const error = output.error || (typeof result?.error === 'string' ? result.error : '');
    return isEn
      ? `Tool ${label}: ${state}${error ? ` (${error.slice(0, 200)})` : ''}`
      : `工具「${label}」：${state}${error ? `（${error.slice(0, 200)}）` : ''}`;
  }).join('\n');
}
