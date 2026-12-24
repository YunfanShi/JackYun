export type HelpCategoryId =
  | 'all'
  | 'quickstart'
  | 'cue-ai'
  | 'tasks-island'
  | 'ai-voice'
  | 'scanner-lan'
  | 'study-tools'
  | 'music-plugins'
  | 'sync-security'
  | 'shortcuts';

export interface HelpArticle {
  id: string;
  category: Exclude<HelpCategoryId, 'all' | 'shortcuts'>;
  title: string;
  subtitle: string;
  badge?: string;
  entryPath: string;
  keywords: string[];
  steps: string[];
  tips?: string[];
  action?: {
    label: string;
    href: string;
  };
}

export interface ShortcutItem {
  keys: string;
  scope: string;
  description: string;
}

export const HELP_CATEGORIES: Array<{ id: HelpCategoryId; label: string; enLabel: string }> = [
  { id: 'all', label: '全部指南', enLabel: 'All Guides' },
  { id: 'quickstart', label: '快速上手', enLabel: 'Quick Start' },
  { id: 'cue-ai', label: 'CUE 与 AI 费曼复习', enLabel: 'CUE & AI Feynman' },
  { id: 'tasks-island', label: '任务与灵动岛', enLabel: 'Tasks & Island' },
  { id: 'ai-voice', label: 'AI 工作台与语音', enLabel: 'AI & Voice' },
  { id: 'scanner-lan', label: 'LAN 局域网与扫描', enLabel: 'LAN & Scanner' },
  { id: 'study-tools', label: '刷题、笔记与学科', enLabel: 'Practice & Subjects' },
  { id: 'music-plugins', label: '音乐与插件生态', enLabel: 'Music & Plugins' },
  { id: 'sync-security', label: '多端与数据备份', enLabel: 'Multi-Device & Backup' },
  { id: 'shortcuts', label: '快捷键速查', enLabel: 'Shortcuts' },
];

export const HELP_QUICK_CARDS: Array<{
  title: string;
  desc: string;
  href: string;
  category: Exclude<HelpCategoryId, 'all' | 'shortcuts'>;
  tag: string;
}> = [
  {
    title: 'LAN 局域网共享主机 & 扫码随手拍',
    desc: '设置 → JackYun Desktop → 局域网一键开启，手机/平板/Android 扫码免密直连全功能工作台与连拍。',
    href: '/settings',
    category: 'scanner-lan',
    tag: '最常问',
  },
  {
    title: 'CUE + ChatGPT 费曼复习分屏',
    desc: '右侧分屏工作台、10 题/批动态提问、Mark Scheme 采分点实时红绿追踪与自动同步打卡。',
    href: '/schedule',
    category: 'cue-ai',
    tag: 'v0.4.6 核心',
  },
  {
    title: 'JackYunTasks 任务工作台',
    desc: '课表勾选批量建任务、笔记/CUE 按单科拆分子任务、智能合并、四象限与番茄专注联动。',
    href: '/study/tasks',
    category: 'tasks-island',
    tag: '每日必用',
  },
  {
    title: 'AI 工作台 & 悬浮快问',
    desc: 'ChatGPT / DeepSeek / Gemini / Claude / 本地模型切换、思考深度、Companion 同步与本地 Whisper。',
    href: '/ai',
    category: 'ai-voice',
    tag: '多模型',
  },
  {
    title: 'JackYun Scanner 4K 扫描',
    desc: '自动切边、正反自动识别纠偏、连拍一次两页、AI 自动命名与另存为任意目录。',
    href: '/plugins',
    category: 'scanner-lan',
    tag: '硬件联动',
  },
  {
    title: 'Music Studio & 12+ 官方插件',
    desc: 'Obsidian Glass 流体磨砂玻璃音乐工作室、B 站同步与 GitHub 插件市场一键更新。',
    href: '/music',
    category: 'music-plugins',
    tag: '生态扩展',
  },
];

export const HELP_ARTICLES: HelpArticle[] = [
  {
    id: 'lan-host-companion',
    category: 'scanner-lan',
    title: '如何开启 LAN 局域网全功能共享主机 & 手机扫码随手拍',
    subtitle: '把 Mac 桌面端变成局域网私有学习主机，手机、平板、Windows 浏览器与 Android 客户端同 Wi-Fi 一键直连。',
    badge: 'v0.4.6 新增',
    entryPath: '左侧「系统 → 设置 (/settings)」→ 顶部 JackYun Desktop 卡片 →「局域网」标签页',
    keywords: [
      'lan', '局域网', '打开lan', '开启lan', '局域网共享', '共享主机', '扫码', '二维码', '随手拍',
      '手机连接', '平板', 'ipad', 'android', 'bonjour', 'mdns', 'pin', '45820', 'localdrop', '传文件', '连拍',
    ],
    steps: [
      '打开左侧导航栏底部的「系统 → 设置」（/settings），在页面顶部的 JackYun Desktop 平台面板中点击「局域网」标签页。',
      '打开「局域网全功能共享主机」开关（默认监听 0.0.0.0:45820，透明转发至本机 127.0.0.1:45817，可随时热开/热关，不影响本机服务）。',
      '开启后页面会显示本机局域网地址（如 http://192.168.x.x:45820）、6 位动态 PIN 口令，以及带一次性免密 Token 的二维码。',
      '手机或平板浏览器直接扫码即可免输密码进入全功能 JackYun 工作台（含课表、CUE、任务、笔记、音乐与 Mac 本地 AI 算力）；也可进入「手机扫码随手拍（局域网伴侣）」连续多页拍照上传，Mac 端右上角实时显示操作回执并调用本地大模型自动分类命名。',
      'Android 客户端在同 Wi-Fi 下会通过 Bonjour / mDNS（_jackyun._tcp）自动发现 Mac 主机并一键直连；本机系统控制接口对远程设备自动隔离，并支持在桌面端一键断开在线设备。',
    ],
    tips: [
      '校园网如屏蔽 mDNS 广播，直接扫描页面上的二维码或输入内网 IP + 6 位 PIN 即可连接。',
      '同页面内也提供 LocalDrop 局域网文件互传功能，适合电脑与手机/平板快速传试卷和 PDF。',
    ],
    action: { label: '前往设置 → 局域网', href: '/settings' },
  },
  {
    id: 'workspace-overview',
    category: 'quickstart',
    title: '认识 JackYun Desktop 全功能学习工作台',
    subtitle: '离线优先、本地 SQLite 驱动、跨 macOS / Web / Android 协同的个人学习操作系统。',
    badge: '入门必读',
    entryPath: '左侧导航栏（核心 / 刷题与考试 / 学习与语言 / 媒体与放松 / 工具与扩展 / 系统）',
    keywords: ['工作台', '首页', 'obsidian glass', '磨砂玻璃', '离线', 'sqlite', '介绍', '入门', '功能总览'],
    steps: [
      '核心学习模块位于左侧「核心」区：首页看板（/dashboard）、日程与 CUE（/schedule）、任务（/study/tasks）、专注中心（/focus）、笔记库（/notes）与 AI 助手（/ai）。',
      '全站采用 Obsidian Glass 流体磨砂玻璃界面，右上角可一键切换深浅主题、全局搜索（⌘K）、弹出独立多窗口（⌘N）或打开软件与插件中心（⌘P）。',
      '所有 CUE 卡片、任务、笔记、课表和复习历史默认安全保存在本机 SQLite 数据库中，断网同样秒开、流畅运行。',
    ],
    tips: [
      '首次使用建议先在「日程」配置课表与学科，再到「任务」勾选今日课程批量生成每日计划。',
    ],
    action: { label: '前往首页', href: '/dashboard' },
  },
  {
    id: 'recommended-daily-loop',
    category: 'quickstart',
    title: '推荐的每日高效学习闭环（5 分钟上手）',
    subtitle: '把课表、作业、笔记整理、CUE 复习和专注计时串成一条无摩擦流水线。',
    entryPath: '任务 (/study/tasks) → 日程 (/schedule) → 专注 (/focus)',
    keywords: ['流程', '闭环', '学习方法', '每天', '日程', '上手', '怎么用'],
    steps: [
      '课后收录：用 JackYun Scanner 或手机扫码随手拍归档试卷/笔记，或用浏览器 Companion 扩展划词/截图一键收入 CUE。',
      '规划当日：打开「任务」点击「从课表勾选排任务」，自动生成各科作业、按科拆分的课堂笔记整理与到期 CUE 复习。',
      '闭卷复习：进入「日程」按可用时间（15 / 30 / 60 分钟）智能排题，或在 ChatGPT 打开右侧分屏进行费曼语音复习。',
      '专注执行：在任务卡片点「专注」启动番茄钟，顶部灵动岛实时显示当前课程、任务子步骤与考试倒计时。',
    ],
    action: { label: '打开日程中心', href: '/schedule' },
  },
  {
    id: 'cue-feynman-chatgpt',
    category: 'cue-ai',
    title: 'AI 主导费曼 CUE 复习 & ChatGPT 分屏工作台（Companion v2.6.0）',
    subtitle: '用「AI 提问、你口述讲解」替代枯燥打字，边聊边完成间隔复习与 Mark Scheme 采分点核对。',
    badge: 'v0.4.6 新增',
    entryPath: 'Chrome 浏览器打开 chatgpt.com → 右侧自动展开 JackYun Platform 分屏（Alt+J 切换）',
    keywords: [
      'chatgpt', '费曼', '分屏', 'companion', 'mark scheme', 'ms', '采分点', '得分点',
      '语音', '防剧透', '自动确认', '打卡', '插件', '悬浮窗', '批改',
    ],
    steps: [
      '安装并启用浏览器插件 JackYun Companion（v2.6.0+），打开 chatgpt.com 后右侧会自动嵌入「JackYun Platform for ChatGPT」分屏工作台（按 Alt+J 收起/展开，不会遮挡 ChatGPT 语音和发送按钮）。',
      '点击黑色按钮「开启费曼复习（AI 发问，我用自己的话讲）」：系统默认一次发送 10 张到期 CUE，ChatGPT 会按难易度动态分成 2–4 题一组连续提问。',
      '直接用语音或文字用自己的话讲解。AI 会容忍语音识别错别字，不因口述不清误判；回答有遗漏会先追问补齐，答错（1/2 档）会讲透原理再安排间隔回炉。',
      '批改后分屏会自动解析评分与 Mark Scheme 采分点（答对绿色、未答出红色；全对自动折叠，错漏自动展开）。',
      '支持在倒计时（12s / 20s / 手动确认）内点任意题号标签直接改档，即使忘记点确认也不会丢评分；整轮结束点击「完成本轮并打卡保存」同步回 JackYun Desktop。',
    ],
    tips: [
      '打开面板底部的「防剧透遮罩」，系统会自动模糊发给 ChatGPT 的提示词参考答案与得分点，点击可逐块揭开。',
      '上课或图书馆不方便说话时，可一键切换「静音打字模式」，与传统 CUE 刷卡无缝衔接。',
    ],
    action: { label: '前往 CUE 复习', href: '/schedule' },
  },
  {
    id: 'cue-spaced-repetition',
    category: 'cue-ai',
    title: 'CUE 间隔复习、重练节奏与批量/AI 配图导入',
    subtitle: '科学排期 + 平衡重练，支持 AI 拆卡、批量配图与无损 JSON 交换。',
    entryPath: '左侧「核心 → 日程 (/schedule)」或「刷题与考试 → 错题复习 (/review)」',
    keywords: ['cue', '间隔复习', '重练', '撤回', '配图', '批量导入', '拆卡', '今天练什么', '免复习'],
    steps: [
      '四档评价：1 忘了（次日重学并进入短期回炉）、2 模糊（3 天后巩固）、3 想起（按跨天稳定回忆拉长间隔）、4 秒过（最长延至 180 天）。',
      '按 ⌘Z 撤回后重新评为「想起 / 秒过」会立即移出待重练队列；自动重练采用平衡呼吸间隔，避免过度打断。',
      '「今天练什么」支持按 15 / 30 / 60 分钟可用时间结合历史实测专注时长智能排题，一键开练或加入今日日程。',
      '支持 CUE 批量编号/AI 识图配图、AI 将复杂长卡拆成 2–3 张小卡，以及保留本地复习进度的 JSON 导入导出。',
    ],
    action: { label: '打开 CUE 与错题本', href: '/schedule' },
  },
  {
    id: 'tasks-per-subject',
    category: 'tasks-island',
    title: 'JackYunTasks：课表建任务、按科拆分子任务与智能合并',
    subtitle: '把多科笔记整理和 CUE 复习拆成「一科一行」清单，告别杂乱堆叠。',
    badge: 'v0.4.6 优化',
    entryPath: '左侧「核心 → 任务 (/study/tasks)」',
    keywords: ['任务', 'tasks', '子任务', '按科目', '智能合并', '四象限', '课表', '重复任务', '提醒', '快捷添加'],
    steps: [
      '点击顶部「从课表勾选排任务」，勾选今天上过的课和动作（课后作业、笔记整理、CUE 复习、专项刷题、模考），批量生成带时间段和步骤的任务。',
      '「课堂笔记整理 & 提炼 CUE 卡片」和「到期 CUE / 错题闭卷复习」会自动按单个科目拆分为 1 科 1 行的独立子任务，自动去重并保留已完成勾选状态与各科最新待复习张数。',
      '如果存在历史堆叠任务，点击顶部「智能合并」即可一键整理成干净的按科子任务。',
      '快捷输入框支持中英文自然语言解析，例如「物理 电磁感应大题 45m 明天 20:00 !1 #刷题 ~每天」自动解析学科、时长、象限与重复规则，并支持 macOS 原生到点通知。',
    ],
    action: { label: '打开任务工作台', href: '/study/tasks' },
  },
  {
    id: 'dynamic-island-focus',
    category: 'tasks-island',
    title: '灵动岛悬浮窗 & 番茄专注守护',
    subtitle: '屏幕顶部常驻轻量化状态胶囊，不切窗口就能盯住课程、任务步骤与考试倒计时。',
    entryPath: 'macOS 顶部菜单栏「专注与悬浮窗」或左侧「核心 → 专注 (/focus)」',
    keywords: ['灵动岛', '悬浮窗', '倒计时', '考试', '专注', '番茄钟', '幽灵穿透', '白噪音', '拦截'],
    steps: [
      '通过顶部菜单栏「专注与悬浮窗」可随时显示/隐藏灵动岛，实时展示当前/下节课程、正在进行的任务子步骤进度以及考试倒计时。',
      '支持 CoreGraphics 幽灵穿透模式（鼠标可直接穿透点击底层窗口），读 PDF 或写代码时不挡视线。',
      '配合「专注中心」（/focus）番茄钟、白/粉噪音与网页专注拦截，实测专注时长会自动记入对应任务，用来校准后续排题估时。',
    ],
    action: { label: '打开专注中心', href: '/focus' },
  },
  {
    id: 'ai-workspace-models',
    category: 'ai-voice',
    title: 'AI 工作台：多模型切换、思考深度与 Companion 对话同步',
    subtitle: '一站式聚合 ChatGPT / DeepSeek / Gemini / Claude / 中转 API 与本机 Ollama / LM Studio。',
    badge: '已升级',
    entryPath: '左侧「核心 → AI 助手 (/ai)」',
    keywords: ['ai', 'ai助手', 'chatgpt', 'deepseek', 'gemini', 'claude', '思考深度', '中转', '对话同步', '画布', '角色', '长期记忆'],
    steps: [
      '在 AI 工作台顶部选择模型提供方与具体模型，界面会自动显示对应厂商名称与图标，并支持直接调节思考深度（不思考 / 轻 / 中 / 深）。',
      '与浏览器 Companion 扩展双向联动：在 JackYun 新增对话或点击历史对话时，Companion 侧会同步定位或新建对应对话。',
      '内置画布（Canvas）、项目空间、知识库 RAG、角色市场、长期记忆、交互式物理/数学可视化（jackyun-viz）与 Study & Learn 苏格拉底引导模式。',
    ],
    action: { label: '打开 AI 助手', href: '/ai' },
  },
  {
    id: 'ai-everywhere-whisper',
    category: 'ai-voice',
    title: 'AI 悬浮快问、本地大模型自动拉起与智能 Whisper 语音',
    subtitle: '任意页面右下角随时唤出快问，自动读取帮助文档与当前页面上下文。',
    badge: 'v0.4.6 升级',
    entryPath: '任意页面右下角「AI 快问」悬浮按钮',
    keywords: ['快问', 'ai快问', '悬浮快问', 'ollama', 'lm studio', '本地模型', 'whisper', '语音识别', 'stt', '怎么打开'],
    steps: [
      '在任意页面点击右下角「AI 快问」即可弹出悬浮问答框，支持勾选「绑定当前页面」直接围绕当前内容提问，也可粘贴截图（⌘V）识图。',
      'AI 快问与 AI 工作台已内置 JackYun 帮助知识库检索：直接问「怎么打开 LAN」「费曼复习怎么用」「任务怎么按科拆分」等产品问题，AI 会自动引用帮助文档给出精确入口。',
      '启用本地模型（Ollama / LM Studio）时，后台扫描命名、错题分析等会自动拉起你上次使用过的本地模型。',
      '语音输入内置智能分级本地 Whisper STT（支持 auto / fast / accurate 与 large-v3-turbo），自动防静音复读幻觉与跨语言误识别。',
    ],
    action: { label: '打开 AI 助手', href: '/ai' },
  },
  {
    id: 'scanner-4k',
    category: 'scanner-lan',
    title: 'JackYun Scanner 4K：自动切边、正反纠偏与 AI 自动命名',
    subtitle: '专为试卷、讲义和手写笔记打造的 4K 原生扫描工作台。',
    badge: 'v0.4.6 升级',
    entryPath: '左侧底部「软件 → JackYun Scanner」或「插件 (/plugins)」',
    keywords: ['scanner', '扫描', '切边', '正反', '倒置', '旋转', '连拍', '两页', 'ai命名', '另存为', 'iphone', 'osmo', 'uvc'],
    steps: [
      '支持 Mac 内置摄像头、外接 UVC 相机（如 DJI OsmoAction）与 iPhone；为避免误触提示音，iPhone 不再默认自动直连，手动选择时默认走 Apple File Scanner。',
      '自动切边开启后，拍摄会自动执行边缘透视矫正与 OCR 方向判定，将倒置或侧放的页面自动扶正。',
      '连拍模式针对性适配「一次拍两页」书本/跨页卷子，支持连续多页高效采集。',
      '保存前可由 Mac 本地 AI 自动识别文档类型（笔记/试卷/讲义）与标题命名；除存入快捷库外，也支持「另存为」导出到电脑任意本地路径。',
    ],
    action: { label: '打开插件与软件中心', href: '/plugins' },
  },
  {
    id: 'practice-exam-suite',
    category: 'study-tools',
    title: '刷题与考试套件：答题卡、模考刷题、智能刷题与练习计时器',
    subtitle: '全真限时模考、逐题计时归因、独立题库与 Past Paper 追踪。',
    entryPath: '左侧「刷题与考试」区（/answer-sheet、/mock-portal、/quiz、/practice-timer）',
    keywords: ['答题卡', '模考', '刷题', '智能刷题', '计时器', 'past paper', 'quizwise', '题库', '考试'],
    steps: [
      '答题卡（/answer-sheet）与模考刷题（/mock-portal）：支持按试卷结构填涂/作答、限时计时与评分核对。',
      '智能刷题（/quiz）：支持按知识点或 JSON 导入独立题库，记录首次正确率并与 CUE 错题本双向关联。',
      '练习计时器（/practice-timer）：支持多场未完成练习断点续练、逐题选科目混合练习，以及导出给 AI 批改分析。',
    ],
    action: { label: '打开练习计时器', href: '/practice-timer' },
  },
  {
    id: 'notes-language-suite',
    category: 'study-tools',
    title: '笔记库、学习计划、目标与语言学习模块',
    subtitle: '本地 Markdown 笔记库 + 词汇、雅思读写、英语阅读与古诗文背诵。',
    entryPath: '左侧「核心 → 笔记 (/notes)」及「学习与语言」区',
    keywords: ['笔记', 'markdown', '学习计划', '目标', 'goal', '词库', 'vocab', '雅思', 'ielts', '阅读', '古诗文'],
    steps: [
      '笔记库（/notes）：支持本地 Markdown 编写、文件夹分类、在 AI 对话中一键「引用笔记」，以及 Markdown → Word 导出。',
      '学习计划（/study）与目标（/goal）：制定阶段性备考目标与 Past Paper 套数追踪，并在灵动岛实时展示剩余天数与进度。',
      '语言与记忆：内置词库背诵（/vocab）、雅思写作与阅读（/ielts）、步骤逐条背诵（/steps）与古诗文赏析（/poem）。',
    ],
    action: { label: '打开笔记库', href: '/notes' },
  },
  {
    id: 'music-plugins',
    category: 'music-plugins',
    title: 'Music Studio 音乐工作室 & 12+ 官方插件市场',
    subtitle: 'Obsidian Glass 流体磨砂玻璃音乐台、B 站同步与 GitHub 插件一键更新。',
    entryPath: '左侧「媒体与放松 → 音乐 (/music)」与「工具与扩展 → 插件 (/plugins)」',
    keywords: ['音乐', 'music', '歌单', '歌词', 'b站', '放松', '插件', 'github', '插件市场', '更新插件'],
    steps: [
      'Music Studio（/music）：Obsidian Glass 流体磨砂玻璃沉浸播放界面，支持本地音频导入、网易云/多歌单同步与歌词自动匹配。',
      '软件与插件中心（/plugins 或 ⌘P）：内置 12 款官方插件（含 Scanner、Companion、LocalDrop 等），切换到「GitHub 插件市场」可直接检测更新、SHA-256 校验并一键全部更新。',
    ],
    action: { label: '打开音乐工作室', href: '/music' },
  },
  {
    id: 'multi-device-backup',
    category: 'sync-security',
    title: '三端架构（macOS / Web / Android）与本地/云端双备份',
    subtitle: '离线优先、SHA-256 归档校验、Google Drive 双向同步与原子自更新。',
    entryPath: '左侧「系统 → 设置 (/settings)」→ 本机数据 / 备份 / 更新',
    keywords: ['android', 'web', 'pwa', 'docker', 'google drive', '备份', '导入', '导出', '恢复', '自更新', '同步'],
    steps: [
      '四端形态互通：macOS 桌面主站 + Android 客户端（独立离线 / 连接 Mac 双模）+ 局域网网页访问 + 自托管 Web 版（PWA / Docker）。',
      '数据安全：在「设置 → 本机数据 / 备份中心」可随时导出带 SHA-256 校验的完整本地归档，或配置 Google Drive 双向同步。',
      '桌面端更新（/update）支持原子级 .app 自更新与启动健康检查自动回退，确保升级稳妥无损。',
    ],
    action: { label: '前往设置与备份', href: '/settings' },
  },
];

export const HELP_SHORTCUTS: ShortcutItem[] = [
  { keys: '⌘ K', scope: '全局', description: '打开全局快速搜索与页面跳转' },
  { keys: '⌘ N', scope: '全局', description: '新建独立 JackYun 工作台窗口' },
  { keys: '⌘ P', scope: '全局', description: '打开软件与插件中心' },
  { keys: 'Alt + J', scope: 'ChatGPT 分屏', description: '展开 / 收起右侧 JackYun Platform 分屏工作台' },
  { keys: 'Space', scope: 'CUE 复习 / Scanner', description: '揭示 CUE 答案；在 Scanner 中触发拍摄或保存' },
  { keys: '1 / 2 / 3 / 4', scope: 'CUE 复习', description: '快速评定：忘了 / 模糊 / 想起 / 秒过' },
  { keys: 'K / I', scope: 'CUE 复习', description: 'K 跳过当前卡片一天（5 秒可撤销）；I 移到本轮队列末尾' },
  { keys: '⌘ Z', scope: 'CUE 复习', description: '撤回上一张卡片的评分并重新判定' },
];

const QUERY_SYNONYMS: Array<[RegExp, string[]]> = [
  [/\blan\b|局域网|共享主机|内网|扫码|二维码|随手拍|localdrop|bonjour|45820/i, ['lan', '局域网', '共享主机', '扫码', '随手拍', 'localdrop', 'android']],
  [/费曼|feynman|分屏|chatgpt.*复习|companion|mark\s*scheme|\bms\b|采分点|得分点|防剧透/i, ['费曼', 'chatgpt', '分屏', 'companion', 'mark scheme', '采分点', '防剧透']],
  [/scanner|扫描|切边|正反|倒置|连拍|两页|osmo|uvc|另存为/i, ['scanner', '扫描', '切边', '正反', '连拍', '两页', 'ai命名', '另存为']],
  [/任务|task|子任务|智能合并|合并|四象限|课表.*任务/i, ['任务', '子任务', '智能合并', '按科目', '四象限', '课表']],
  [/灵动岛|悬浮窗|幽灵|穿透|倒计时|番茄|专注/i, ['灵动岛', '悬浮窗', '幽灵穿透', '倒计时', '专注', '番茄钟']],
  [/cue|错题|重练|间隔|撤回|拆卡|配图|今天练什么/i, ['cue', '间隔复习', '重练', '撤回', '配图', '拆卡']],
  [/模型|ollama|lm\s*studio|思考深度|deepseek|gemini|whisper|语音|快问/i, ['ai', '本地模型', 'ollama', 'lm studio', '思考深度', 'whisper', '快问']],
  [/音乐|music|歌单|歌词|插件|plugin|github.*插件|b站/i, ['音乐', 'music', '插件', 'github', '歌单']],
  [/备份|恢复|导出|导入|google\s*drive|同步|android|web|docker|更新/i, ['备份', 'google drive', '同步', 'android', 'web', '自更新']],
  [/快捷键|shortcut|热键|按键/i, ['快捷键']],
  [/答题卡|模考|刷题|计时器|past\s*paper|笔记|词库|雅思|阅读|古诗/i, ['答题卡', '模考', '刷题', '计时器', '笔记', '词库', '雅思']],
];

const PRODUCT_INTENT_RE =
  /怎么|如何|在哪|哪里|打开|开启|关闭|启用|使用|设置|配置|功能|帮助|指南|教程|找不到|报错|jackyun|\blan\b|局域网|灵动岛|悬浮窗|companion|scanner|随手拍|分屏|费曼|智能合并|快捷键|插件/i;

export const COMPACT_JACKYUN_DIRECTORY =
  '【JackYun Desktop 内置功能速览】本软件内置：'
  + '① LAN 局域网全功能共享主机 & 扫码随手拍/LocalDrop（入口：左侧「设置 (/settings)」→ 顶部 JackYun Desktop 面板 →「局域网」标签页，45820 端口 + 6 位 PIN + 二维码）；'
  + '② CUE 复习与 ChatGPT 费曼分屏工作台（入口：「日程 (/schedule)」或 Chrome 打开 chatgpt.com 右侧 Companion v2.6.0 分屏，Alt+J 切换）；'
  + '③ JackYunTasks 任务工作台（入口：「任务 (/study/tasks)」，支持课表批量建任务、按科拆分子任务与「智能合并」）；'
  + '④ 灵动岛与专注守护（顶部菜单栏「专注与悬浮窗」或「专注 (/focus)」）；'
  + '⑤ JackYun Scanner 4K 扫描（左侧底部「软件」或「插件 (/plugins)」）；'
  + '⑥ Music Studio（/music）、AI 助手（/ai）、软件与插件中心（/plugins，⌘P）、更新日志（/update）与帮助中心（/help）。';

/**
 * Retrieve relevant JackYun Desktop help articles for an AI prompt so the assistant
 * can accurately answer product/how-to questions (e.g. "怎么打开LAN") by citing real UI paths.
 */
export function buildAiHelpKnowledgeContext(userQuery: string, options?: { alwaysIncludeDirectory?: boolean; maxArticles?: number }): string {
  const raw = String(userQuery || '').trim();
  const maxArticles = options?.maxArticles ?? 3;
  const parts: string[] = [];

  if (options?.alwaysIncludeDirectory !== false) {
    parts.push(COMPACT_JACKYUN_DIRECTORY);
  }

  if (!raw) return parts.join('\n');

  const qLower = raw.toLowerCase();
  const expandedTokens = new Set<string>();
  for (const token of qLower.split(/[\s,，。？！?!、/\\:：;；()（）\[\]]+/).filter((t) => t.length >= 2)) {
    expandedTokens.add(token);
  }
  for (const [regex, synonyms] of QUERY_SYNONYMS) {
    if (regex.test(raw)) {
      for (const s of synonyms) expandedTokens.add(s.toLowerCase());
    }
  }

  const hasProductIntent = PRODUCT_INTENT_RE.test(raw);
  const scored = HELP_ARTICLES.map((article) => {
    let score = 0;
    const titleLower = article.title.toLowerCase();
    const subLower = article.subtitle.toLowerCase();
    for (const kw of article.keywords) {
      const k = kw.toLowerCase();
      if (qLower.includes(k)) score += k.length >= 3 ? 6 : 4;
      else if (expandedTokens.has(k)) score += 3;
    }
    for (const tok of expandedTokens) {
      if (titleLower.includes(tok)) score += 3;
      else if (subLower.includes(tok)) score += 1;
    }
    return { article, score };
  })
    .filter((item) => item.score >= (hasProductIntent ? 3 : 7))
    .sort((a, b) => b.score - a.score)
    .slice(0, maxArticles);

  const includeShortcuts = /快捷键|shortcut|热键|按键/i.test(raw);

  if (scored.length > 0 || includeShortcuts) {
    parts.push('【JackYun Desktop 帮助中心参考（用户正在询问本软件功能，请优先直接引用以下准确路径和步骤作答，不要给泛泛的通用科普）】');
    for (const { article } of scored) {
      parts.push(
        `### ${article.title}\n- 入口位置：${article.entryPath}\n- 操作步骤：\n${article.steps.map((s, i) => `  ${i + 1}. ${s}`).join('\n')}${article.tips?.length ? `\n- 提示：${article.tips.join(' ')}` : ''}`,
      );
    }
    if (includeShortcuts) {
      parts.push(
        `### 常用快捷键\n${HELP_SHORTCUTS.map((s) => `- ${s.keys}（${s.scope}）：${s.description}`).join('\n')}`,
      );
    }
  }

  return parts.join('\n\n');
}
