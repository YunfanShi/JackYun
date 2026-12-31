// AUTO-GENERATED from releases.json by scripts/release-manager.mjs — DO NOT EDIT MANUALLY.

export interface DesktopUserHighlight {
  label: string;
  detail: string;
}

export interface DesktopUserReleaseNotes {
  title: string;
  summary: string;
  categories: string[];
  highlights: DesktopUserHighlight[];
}

export interface DesktopDeveloperChanges {
  added: string[];
  changed: string[];
  fixed: string[];
}

export interface DesktopDeveloperReleaseNotes {
  title: string;
  summary: string;
  categories: string[];
  changes: DesktopDeveloperChanges;
}

export interface DesktopReleaseEntry {
  version: string;
  date: string;
  channel: string;
  user: DesktopUserReleaseNotes;
  developer: DesktopDeveloperReleaseNotes;
  breaking: boolean;
}

export const DESKTOP_CURRENT_VERSION = "0.6.8";
export const DESKTOP_PORTAL_BASE_VERSION = "3.86.2";
export const DESKTOP_RELEASES_UPDATED_AT = "2026-12-31";

export const DESKTOP_RELEASES: DesktopReleaseEntry[] = [
  {
    "version": "0.6.8",
    "date": "2026-12-31",
    "channel": "stable",
    "breaking": false,
    "user": {
      "title": "独立质量审计 16 项全量加固（JY-01–JY-16）+ 全平台原子恢复 + 18/18 浏览器端到端验收全绿",
      "summary": "围绕独立质量审计报告完成全链路可靠性加固：Rust 壳层升级归属校验端口回收与指数退避自愈状态机；统一备份强制 VACUUM INTO 校验并支持全 9 域可逆原子回滚；更新器改为流式落盘防内存峰值；Android 隔空快传升级校验后确认状态机与正式签名防覆盖；离线同步保留完整复习历史与冲突人工处理界面；全面修绿 18/18 套 Playwright 端到端测试并启用强制 Stable 发布门禁。",
      "categories": [
        "质量审计加固",
        "备份与更新",
        "Android 与离线同步",
        "CI / 发布门禁"
      ],
      "highlights": [
        {
          "label": "Rust 壳层归属校验与自愈状态机（JY-02 / JY-08）",
          "detail": "新增 sidecar 归属锁文件避免误杀其他进程或轨道，服务异常时自动指数退避重拉并提供交互式恢复界面。"
        },
        {
          "label": "WAL 安全热备、全 9 域原子回滚与流式更新（JY-03 / JY-04 / JY-12）",
          "detail": "备份强制 VACUUM INTO + quick_check，恢复失败全量逆序回滚；更新下载改为流式落盘与磁盘空间预检，彻底消除内存峰值。"
        },
        {
          "label": "Android 校验确认、离线冲突 UI 与 18/18 E2E 全绿（JY-01 / JY-05–JY-16）",
          "detail": "Android 隔空快传下载校验完成后才回传确认，离线同步不再丢失多条复习记录；修复 /schedule 重复组件与全部 18 套真实浏览器 E2E 测试，Stable 发布门禁零阻塞通过。"
        }
      ]
    },
    "developer": {
      "title": "Independent Quality Audit Remediation (JY-01 to JY-16), Release Gate Hardening & 18/18 Playwright E2E",
      "summary": "Remediated all 16 source-level findings from the independent quality audit, hardened Stable release gate & GitHub Actions provenance, fixed duplicate DesktopCueTransfer rendering, and achieved 18/18 Playwright E2E pass.",
      "categories": [
        "Reliability & Security",
        "Backup & Updater",
        "Android & Offline Sync",
        "QA & Release Gate"
      ],
      "changes": {
        "added": [
          "tests/audit-jy01-jy16.test.mjs: dedicated regression suite covering JY-01 through JY-16.",
          "src-tauri/src/main.rs: portal-sidecar-owner.json ownership lockfile, PortalLifecycle state machine, and interactive recovery HTML.",
          "scripts/release-gate.mjs: mandatory L4 Playwright E2E & zero-skip enforcement with release-gate-receipt.json."
        ],
        "changed": [
          "src/unified-backup.cjs: strict VACUUM INTO + PRAGMA quick_check snapshot and staged 9-domain reversible rollback.",
          "src/remote-updater.cjs: streaming chunked download to disk with live maxBytes abort and free-space check.",
          "android/app/build.gradle.kts & MainActivity.kt: verified Drop download acknowledgment state machine and release signing enforcement.",
          ".github/workflows/release-desktop.yml & scripts/release-all.sh: immutable release-manifest.json, draft-staged Stable publishing, and immutable tag protection."
        ],
        "fixed": [
          "src/offline-pack.cjs & overlays/desktop-lan-mobile-dock.tsx: preserved distinct opId CUE reviews, surfaced task conflict UI, and exact omitted counts.",
          "overlays/desktop-ai-chatgpt-suite.tsx: per-file KB import report with retry for failed files.",
          "schedule-control.tsx & desktop-legacy-theme.js: removed duplicate DesktopCueTransfer render and guarded HTMLSelectElement in non-DOM contexts.",
          "tests/*.browser.cjs: updated selectors and hydration waits so all 18/18 Playwright E2E suites pass with 0 failures."
        ]
      }
    }
  },
  {
    "version": "0.6.7",
    "date": "2026-12-29",
    "channel": "stable",
    "breaking": false,
    "user": {
      "title": "全量备份补齐 4 大 AI 数据库 + 修复酷狗单曲循环歌词消失 + Android 编译与双语全量同步",
      "summary": "统一备份新增 SQLite VACUUM INTO 热备支持，完整纳入 AI 长期记忆、知识库 RAG、自定义角色与长期目标后台任务库；修复酷狗音乐单曲循环超过 1 小时被误判暂停导致灵动岛歌词消失的问题；修复 Android Kotlin 返回键编译错误，补齐 23,311 条离线双语词库，并启用本机 Mac 自托管 Runner (Denia) 混合发布流水线。",
      "categories": [
        "数据与备份",
        "灵动岛与歌词",
        "多端质量门禁"
      ],
      "highlights": [
        {
          "label": "统一备份零遗漏（VACUUM INTO 热备）",
          "detail": "完整纳入 ai-memories.sqlite、ai-personas.sqlite、kb.sqlite 与 agent-goals-jobs.sqlite，换机恢复数据零丢失。"
        },
        {
          "label": "修复酷狗单曲循环歌词消失",
          "detail": "修正 macOS MediaRemote 在单曲循环时 playbackRate=1 但 playing=false 触发 1 小时超时误杀的问题，歌词持续稳定同步。"
        },
        {
          "label": "Android 编译与双语词库全绿",
          "detail": "修复 MainActivity.kt 离线返回键引用错误，补齐 23,311 条离线双语翻译词库与 @提及词条，12 套核心 CI 门禁 234/234 用例全通过。"
        }
      ]
    },
    "developer": {
      "title": "EPQ Model Screening DB + Unified Backup VACUUM INTO + Kugou Lyrics Fix",
      "summary": "Integrated EPQ Research Model Screening SQLite store and /epq route, added VACUUM INTO hot backup for extra AI & EPQ SQLite stores, fixed Kugou repeat stale detection, fixed MainActivity.kt offline back handler, and activated self-hosted macOS ARM64 runner.",
      "categories": [
        "EPQ Research",
        "Backup & Storage",
        "CI / Release"
      ],
      "changes": {
        "added": [
          "src/epq-store.cjs + /__desktop/v1/epq/screening + /epq route: 20-trial EPQ Model Screening SQLite store with optimistic revision locking (409) and 422 schema validation.",
          "src/unified-backup.cjs: VACUUM INTO hot backup for ai-memories, ai-personas, kb, agent-goals-jobs, and epq-research SQLite stores."
        ],
        "changed": [
          ".github/workflows/release-desktop.yml: hybrid self-hosted macOS ARM64 runner (Denia) with local portal sync and cloud fallback."
        ],
        "fixed": [
          "src/lyrics-api.cjs: prevented Kugou repeat stale pause false positives.",
          "android MainActivity.kt: fixed offline back handler Kotlin compilation error."
        ]
      }
    }
  },
  {
    "version": "0.6.6",
    "date": "2026-12-29",
    "channel": "stable",
    "user": {
      "title": "首页学习目标追踪卡片 + 修复 Android Kotlin 编译错误 + 本机 CI 一键直传 GitHub DMG",
      "summary": "首页工作台接入长期学习目标实时进度条与一键 +1 推进；修复本机 CI 捕获的 Android MainActivity 返回键 Kotlin 编译类型不匹配错误；JackYun QA Studio 升级支持「本机打包 macOS Retina DMG 并一键直传 GitHub Release」，彻底摆脱 GitHub Actions Mac 构建频繁失败的问题。",
      "categories": [
        "工作台与目标",
        "Android 修复",
        "本机 CI/CD"
      ],
      "highlights": [
        {
          "label": "首页接入长期学习目标追踪",
          "detail": "自动同步 AI Agent 与本地 SQLite 的长期学习目标，支持在首页直接查看完成度并一键 +1 打卡。"
        },
        {
          "label": "修复 Android Kotlin 编译失败 + 本机 CI 直传 DMG",
          "detail": "修复 MainActivity.kt 第 1697 行 SAM 回调返回标签编译错误；QA Studio 新增本机打包 macOS DMG 并通过 gh CLI 直传 GitHub Release。"
        }
      ]
    },
    "developer": {
      "title": "v0.6.6: Dashboard Learning Goals Widget, Android Kotlin Fix & Local CI DMG Publisher",
      "summary": "Adds SQLite-backed learning goals progress widget to desktop-dashboard.tsx, fixes Kotlin return label error in Android MainActivity.kt:1697, fixes QA Studio Node binary resolution, and adds local DMG build + gh release upload endpoint.",
      "categories": [
        "Dashboard",
        "Android",
        "Local CI/CD"
      ],
      "changes": {
        "added": [
          "desktop-dashboard.tsx: Long-Term Learning Goals progress cards synced with /__desktop/v1/agent/goals-jobs.",
          "JackYun-QA/server.mjs: POST /api/ci/publish-release builds Retina macOS DMG locally and uploads directly to GitHub Releases via gh CLI."
        ],
        "changed": [
          "JackYun-QA/macos/main.swift: prefer /opt/homebrew/bin/node so Node unit suites never break when Tauri rebuilds target/release."
        ],
        "fixed": [
          "android/MainActivity.kt:1697: fixed ValueCallback lambda return type mismatch causing :app:compileDebugKotlin failure."
        ]
      }
    },
    "breaking": false
  },
  {
    "version": "0.6.5",
    "date": "2026-12-29",
    "channel": "stable",
    "user": {
      "title": "DeepSeek Harness 同款宽幅双层输入台 & 纯净对话画布",
      "summary": "彻底重做 AI 输入框为 DeepSeek Harness 经典双层宽幅结构：上方 100% 满宽多行打字区不再被左右按钮挤压，下方单行收束「+ 附件 · 深度思考 · 联网搜索 · Agent · @引用」与模型/语音/发送键；移除空会话顶部刺眼的黄色警告横幅，并将左侧模型筛选折叠进筛选按钮，界面达到真正的极简高级感。",
      "categories": [
        "AI 工作台",
        "界面打磨"
      ],
      "highlights": [
        {
          "label": "DeepSeek Harness 经典双层宽幅输入框",
          "detail": "告别单行挤压的 120px 窄输入槽，改为上方满宽多行输入框 + 下方清晰胶囊工具栏（深度思考 / 联网搜索 / Agent / @引用）。"
        },
        {
          "label": "纯净空状态画布 + 折叠冗余侧栏筛选",
          "detail": "空对话页不再弹出黄色警告横条，左侧「当前模型/全部」切换条收入筛选按钮内，聚焦对话本身。"
        }
      ]
    },
    "developer": {
      "title": "v0.6.5: DeepSeek Harness 2-Tier Full-Width AI Composer & Clean Canvas",
      "summary": "Rebuilds AI composer into a full-width multi-line top textarea with a clean bottom DeepThink/Search/Agent/@Context toolbar, suppresses Qwen hint on empty chats, and moves sidebar model-scope toggle inside the filter popover.",
      "categories": [
        "AI Workspace",
        "UI/UX"
      ],
      "changes": {
        "added": [],
        "changed": [
          "desktop-ai-workspace.tsx: 2-tier DeepSeek Harness composer layout with full-width textarea and bottom action pills.",
          "desktop-ai-workspace.tsx: moved sidebar model-scope toggle into filter drawer and suppressed Qwen warning banner on empty chats."
        ],
        "fixed": [
          "Eliminated cramped 1-line textarea squeezing in AI workspace composer."
        ]
      }
    },
    "breaking": false
  },
  {
    "version": "0.6.4",
    "date": "2026-12-29",
    "channel": "stable",
    "user": {
      "title": "专属灵动岛停靠安全区优化：顶栏与悬浮岛零遮挡",
      "summary": "针对 macOS 顶部悬浮灵动岛全面优化 JackYun Desktop 顶栏与内容区留白：桌面端顶栏自动留出 64px 专属灵动岛停靠区、隐藏被遮挡的冗余品牌文字，并将右侧快捷图标收紧至最右侧安全区，从此灵动岛与界面完全互不遮挡。",
      "categories": [
        "灵动岛适配",
        "界面打磨"
      ],
      "highlights": [
        {
          "label": "64px 专属灵动岛停靠安全区",
          "detail": "桌面端顶栏留白高度精确匹配顶部悬浮灵动岛，移除易被灵动岛遮挡的左上角重复标题，右侧插件/搜索/主题/全屏图标收紧为极简圆钮靠右排列。"
        }
      ]
    },
    "developer": {
      "title": "v0.6.4: Dynamic Island Safe-Zone Topbar & Workspace Layout Polish",
      "summary": "Reserves a clean 64px top-center Dynamic Island docking bay in desktop Topbar, removes redundant left brand text that collided with floating islands, and compacts right-side utility icons into the far-right safe zone.",
      "categories": [
        "UI/UX",
        "Dynamic Island"
      ],
      "changes": {
        "added": [],
        "changed": [
          "topbar.tsx: set lg:h-16 Dynamic Island safe clearance, hide redundant desktop routeBrand label, and compact Plugins button to icon-only pill.",
          "desktop-workspace-tabs.tsx & desktop-ai-workspace.tsx: align top padding and height calc with 64px topbar."
        ],
        "fixed": [
          "Eliminated overlap between floating macOS Dynamic Islands and Topbar brand text / Plugins button."
        ]
      }
    },
    "breaking": false
  },
  {
    "version": "0.6.3",
    "date": "2026-12-29",
    "channel": "stable",
    "user": {
      "title": "DeepSeek Harness 极简风 AI 工作台重构：能力不减、视觉降噪 75%",
      "summary": "参照 DeepSeek Harness 渐进式呈现理念全面重构 AI 工作台：顶栏收束为极简单行 + 统一「能力中心」胶囊（收纳目标/后台任务、MCP 工具、知识库 RAG、AI 角色、长期记忆、多模型对比、自定义指令与本地服务），左侧对话栏回归纯粹历史会话列表，去掉多余的二级工具条，并修复底部输入区与 LAN 按钮重叠。",
      "categories": [
        "AI 工作台",
        "界面重构"
      ],
      "highlights": [
        {
          "label": "统一「能力中心」收纳 8 大 Harness 模块",
          "detail": "零功能删减，将原本散落在侧栏和顶栏的 12+ 按钮全部归入顶栏右上角「能力中心」与「⋯」菜单，视觉清爽度大幅提升。"
        },
        {
          "label": "纯粹对话历史侧栏 + 单行极简顶栏",
          "detail": "去掉对话栏里的 5 个占空间功能卡片与底部 5 个图标按钮，去掉消息区上方冗余工具条，把 85% 空间还给对话内容与交互画布。"
        }
      ]
    },
    "developer": {
      "title": "v0.6.3: DeepSeek Harness Minimalist AI Workspace Redesign",
      "summary": "Consolidates 12+ scattered sidebar and topbar buttons into a unified Capabilities Hub popover and More menu, restores a clean conversation-first sidebar, removes redundant chat toolbar row, and adds composer right clearance for the LAN pill.",
      "categories": [
        "AI Workspace",
        "UI/UX"
      ],
      "changes": {
        "added": [
          "Unified Harness Capabilities Hub popover in AI Workspace top bar housing Goals & Jobs, MCP Tools, RAG Knowledge, Personas, Memory, Arena, Custom Rules, Study Context, Local Models, API Profiles, and Chat Backup."
        ],
        "changed": [
          "Decluttered AI chat sidebar to New Chat + search/filter + spacious conversation history.",
          "Moved Search, Templates, Saved, and Thread Outline into the compact More menu to eliminate the second header row."
        ],
        "fixed": [
          "Added right clearance on the AI composer container so the floating LAN button no longer overlaps send/voice controls."
        ]
      }
    },
    "breaking": false
  },
  {
    "version": "0.6.2",
    "date": "2026-12-29",
    "channel": "stable",
    "user": {
      "title": "AI 工作台原生融入主工作空间 + 顶部导航条极简合流",
      "summary": "彻底移除 AI 工作台割裂的全屏劫持层与重复图标栏，改为原生嵌入 8 大工作空间画布（共享统一侧栏、顶栏、流体背景与深浅色主题）；同时将顶部多出来的两层路径/标签条合二为一，重做为单行无边框胶囊导航，界面更干净通透。",
      "categories": [
        "界面统一",
        "AI 工作台"
      ],
      "highlights": [
        {
          "label": "AI 工作台原生融入 8 大工作空间",
          "detail": "去掉重复的左侧独立图标栏与 fixed 全屏覆盖，直接共享主侧栏、顶栏和流体环境光，彻底杜绝与侧栏和灵动岛重叠。"
        },
        {
          "label": "顶部导航条极简合并为单行无边框胶囊",
          "detail": "移除厚重的双层横线栏，改为单行轻盈胶囊子导航 + 右侧「分屏」按钮，并在 AI 工作台默认隐藏外层多余导航条。"
        }
      ]
    },
    "developer": {
      "title": "v0.6.2: Native Portal-Integrated AI Workspace & Single-Row Floating Pill Navigation",
      "summary": "Removes fixed full-screen takeover and duplicate icon rail from DesktopAiWorkspace so it integrates natively inside the portal shell; collapses double-row workspace tabs into a single borderless floating pill strip.",
      "categories": [
        "UI/UX",
        "Workspace"
      ],
      "changes": {
        "added": [],
        "changed": [
          "desktop-ai-workspace.tsx & desktop-design-system.css: render AI workspace natively inside <main data-portal-main> sharing portal sidebar, topbar, fluid backdrop, and active theme.",
          "desktop-workspace-tabs.tsx: merge double-row sub-tabs and tab bar into one borderless floating pill strip and hide on /ai when split pane is closed."
        ],
        "fixed": [
          "Eliminated visual clash between AI workspace overlay, main sidebar, topbar, and Dynamic Islands."
        ]
      }
    },
    "breaking": false
  },
  {
    "version": "0.6.1",
    "date": "2026-12-29",
    "channel": "stable",
    "user": {
      "title": "修复 AI 工作台背景透底与顶部栏重叠问题",
      "summary": "修复 /ai 全屏工作台容器因局部 --background 透明变量覆盖导致底层侧栏与顶部「右侧分屏」条透底重叠的视觉 Bug，并在全屏独立工作台（/ai、/music）自动隐藏底层多标签栏。",
      "categories": [
        "缺陷修复",
        "AI 工作台"
      ],
      "highlights": [
        {
          "label": "彻底修复 AI 工作台透底重叠",
          "detail": "为 [data-ai-workspace] 锁定不透明深空底色 #09090d，同时在 /ai 与 /music 全屏独立工作台自动隐藏外层多标签与右侧分屏条。"
        }
      ]
    },
    "developer": {
      "title": "Hotfix v0.6.1: Fix AI Workspace Transparent Backdrop Bleed-Through",
      "summary": "Enforces opaque #09090d backdrop on [data-ai-workspace] and hides outer DesktopWorkspaceTabs on full-bleed routes (/ai, /music).",
      "categories": [
        "Bugfix",
        "UI/UX"
      ],
      "changes": {
        "added": [],
        "changed": [],
        "fixed": [
          "desktop-design-system.css: explicitly set opaque background-color: #09090d on [data-ai-workspace] so underlying portal sidebar and workspace tabs cannot bleed through.",
          "desktop-workspace-tabs.tsx: suppress outer tab/split bar on standalone full-bleed routes (/ai, /music, /music-sync)."
        ]
      }
    },
    "breaking": false
  },
  {
    "version": "0.6.0",
    "date": "2026-12-29",
    "channel": "stable",
    "user": {
      "title": "Unified AI Workspace 8 大工作空间、Obsidian 双链图谱与分屏、DeepSeek 工具联网、Education Agent Harness 目标/后台任务、三轨发布与全量放宽上传限制",
      "summary": "JackYun 迈向统一 AI 原生学习工作空间：侧栏收束为 8 大核心工作空间并配备顶部子导航、多标签页与一键右侧分屏；知识库升级反向链接抽屉与交互式知识关联图谱；AI 工作台全面接入 DeepSeek 联网搜索/网页抓取、Education Agent Harness（学习目标追踪、后台诊断任务、事件驱动联动与幂等断点恢复）并彻底解除 4MB 附件限制；落地 Stable/Beta/Dev 三轨物理隔离与自动只读快照；彻底修复 AI 抽搐、悬停抖动并补齐全量防回归单测。",
      "categories": [
        "工作空间重构",
        "AI 与 Agent",
        "知识库图谱",
        "稳定性与三轨发布"
      ],
      "highlights": [
        {
          "label": "8 大核心工作空间 + Obsidian 多标签页 & 一键右侧分屏",
          "detail": "侧栏精简为首页、AI 工作台、学习中心、计划中心、知识库、专注中心、扩展中心、设置（可随时切换展开全部），顶部增加工作空间二级子导航、多标签页与右侧分屏工作区。"
        },
        {
          "label": "DeepSeek 联网搜索/抓取 + Education Agent Harness 目标与后台任务",
          "detail": "原生接入 DeepSeek /v1/tools/search 与 fetch，升级深度思考 Markdown/LaTeX 渲染与统一信源栏；新增长期学习目标追踪、后台诊断队列、Cordis 事件驱动联动、结构化 submit_cue_assessment 评分协议与断点幂等恢复。"
        },
        {
          "label": "Obsidian 式知识库双向链接、反向链接抽屉与 SVG 知识关联图谱",
          "detail": "笔记库支持 [[笔记]] / [[CUE:id]] 双向链接跳转、右侧反向链接抽屉与交互式知识关联图谱（实线双链 + 虚线同标签网络）。"
        },
        {
          "label": "全面解除 4MB 上传限制 + 根治 AI 抽搐 + 三轨物理隔离",
          "detail": "图片与多格式文档上限提升至 100MB 并支持本地自动压缩；彻底消除 AI 快问反复扫描抽搐与按钮悬停抖动；落地 Stable/Beta/Dev 独立端口与 SQLite 隔离，Dev/Beta 首次启动自动只读克隆 Stable 快照。"
        }
      ]
    },
    "developer": {
      "title": "v0.6.0 Unified AI Workspace, DeepSeek Tools, Education Agent Harness, Obsidian Knowledge Graph & Three-Track Isolation",
      "summary": "Introduces 8 unified workspaces with multi-tabs & right split pane, Obsidian backlinks & SVG knowledge graph, DeepSeek search/fetch tools, persistent agent goals & event-driven background jobs, 100MB attachment limits, anti-twitch regression guards, and Stable/Beta/Dev physical isolation with read-only Stable snapshot seeding.",
      "categories": [
        "Workspace",
        "AI & Harness",
        "Knowledge Vault",
        "Reliability"
      ],
      "changes": {
        "added": [
          "overlays/desktop-workspace-tabs.tsx & navigation.ts: 8 unified workspaces, contextual workspace sub-navigation bar, Obsidian-style multi-tabs, and right split-pane workspace.",
          "src/agent-goals-jobs.cjs & overlays/desktop-ai-goals-panel.tsx: SQLite persistent learning goals, background diagnosis jobs queue, and Cordis event-driven hooks (cue:assessed, task:completed).",
          "overlays/notes-knowledge-graph.tsx: interactive SVG knowledge graph and backlinks/wiki-links drawer in Notes Vault.",
          "src/deepseek-tools.cjs: DeepSeek /v1/tools/search & /v1/tools/fetch with TTL cache, 429 retry, and shared WebSourcesBar.",
          "src/release-channel.cjs, scripts/build-channel.mjs & scripts/release-gate.mjs: Stable/Beta/Dev port & data isolation, read-only Stable snapshot seeder, pre-update SQLite snapshot rollback, and mandatory L1-L5 release gate."
        ],
        "changed": [
          "Lifted 4MB upload caps to 100MB across AI Quick Ask, AI Workspace, Mobile AI, CUE images, KB store, file-parser, and Next.js serverActions bodySizeLimit.",
          "Hardened CordisKernel tool argument validation, submit_cue_assessment 3-color mutual exclusion, and idempotent session checkpoint recovery."
        ],
        "fixed": [
          "Eliminated infinite model-scan twitch in DesktopAiEverywhere and hover hit-box displacement flicker in desktop-design-system.css.",
          "Fixed Android LAN ping prefix matching and modal back-button dismissal in MainActivity.kt."
        ]
      }
    },
    "breaking": false
  },
  {
    "version": "0.5.12",
    "date": "2026-12-28",
    "channel": "stable",
    "user": {
      "title": "全局物理动效与纸感浅色主题、专注表盘随记、CUE 易混辨析、Android 本地优先 + 移动 Continuity 全家桶",
      "summary": "重做 Alabaster Paper 学术纸感浅色主题与 9 项全局流体微动效；专注中心新增物理旋转表盘、N 键随记与 5 分钟护眼结算卡；CUE 复习新增上次作答对照与双栏易混辨析卡；首页新增 SEIUE 7 天每日作业负荷条；Companion 升至 v2.10.7 实现静默自动同步与下一批零重复；Android 全面改为本地优先架构并集成文档工作室、手写批注、离线笔记、小组件与 Mac 跨设备接力。",
      "categories": [
        "动效与审美",
        "专注与学习",
        "Android 生态",
        "Companion"
      ],
      "highlights": [
        {
          "label": "9 项全局流体微动效 + Alabaster Paper 学术纸感浅色主题",
          "detail": "侧栏与全站分段 Tab 液态弹簧滑块、切页卡片错落入场、KPI 数字缓动计数、进度条从左生长、弹窗从点击锚点展开、CUE 轻 3D 翻卡、待办勾选微火花与轻触波纹；全面优化暖纸白浅色主题与等宽数字排版。"
        },
        {
          "label": "物理旋转表盘专注台 + N 键专注随记 + 护眼结算",
          "detail": "支持外圈拖拽旋钮设定 1–180 分钟专注、逐位机械滚轮倒计时、专注中按 N 不打断计时速记并一键转待办（支持撤销）、结束自动弹出 5 分钟护眼休息与总结卡。"
        },
        {
          "label": "CUE 易混辨析双栏卡 + 上次作答对照 + SEIUE 7 天负荷条",
          "detail": "翻卡自动对比上次作答记录与薄弱卡点，智能匹配同单元相近概念双栏辨析；首页 SEIUE 面板新增未来 7 天每日作业负荷热力条。"
        },
        {
          "label": "Android 本地优先 + Companion v2.10.7 静默自动同步",
          "detail": "修复 Android 启动误入 jackyun.top、WebView ES2023 toSorted 崩溃、LAN offline-pack 500 及 packages 403 误报；修复错误详情 8 秒自动消失；Companion v2.10.7 改为静默自动直发评分、合并多波次且彻底解决点下一批重发旧卡的问题。"
        }
      ]
    },
    "developer": {
      "title": "Fluid Motion Engine, Rotary Focus Studio, CUE Contrast, Local-First Android & Companion v2.10.7",
      "summary": "Adds global GPU-composited fluid motion engine, Alabaster Paper light theme, rotary focus dial with N-key jots, CUE sibling contrast cards, SEIUE 7-day load strip, ES2023 Array polyfills, non-expiring expanded error notices, and Companion v2.10.7 auto-sync.",
      "categories": [
        "UI/UX",
        "Focus",
        "CUE",
        "Android",
        "Companion"
      ],
      "changes": {
        "added": [
          "desktop-fluid-motion.tsx: global liquid sidebar & tablist pills, staggered card entrance, KPI count-up, progress bar growth, anchor-origin dialog pop, CUE 3D micro-flip, checkbox spark burst, and tap ripples.",
          "desktop-focus-dial-studio.tsx: interactive 1-180m rotary dial, mechanical rolling digits, N-key auto-saved focus jots with 1-click task conversion & undo, and 5-minute eye-rest break summary.",
          "cue-contrast-history.tsx: last-attempt blind-spot comparison & same-unit sibling confusion contrast cards.",
          "desktop-dashboard.tsx: 7-day SEIUE daily assignment load heatmap strip.",
          "Android native DocumentStudioActivity, StudyWidgetProvider, OfflineFocusAlarm, offline notes & Continuity session handoff."
        ],
        "changed": [
          "desktop-design-system.css: Alabaster Paper warm editorial light theme & tabular-nums typography.",
          "MainActivity.kt: default to local-first bundled offline workbench instead of remote jackyun.top.",
          "Companion v2.10.7: silent auto-commit on [[JY:...]], chronological multi-wave merge, and strict hint-rescued grading rubric."
        ],
        "fixed": [
          "desktop-guard.cjs: define missing dataDir in /__desktop/v1/offline-pack route (fixed HTTP 500).",
          "adapt-portal.mjs: inject ES2023 Array.prototype.toSorted/toReversed/toSpliced/with/findLast polyfill in <head> for older Android WebViews.",
          "error-notices.js: never auto-expire or clear on blur while an error details panel is expanded.",
          "lan-host-gateway.cjs: return 200 empty list for read-only GET /__desktop/v1/packages on LAN.",
          "schedule-control.tsx & content.js: prevent request-next-batch race condition from re-sending just-rated CUEs."
        ]
      }
    },
    "breaking": false
  },
  {
    "version": "0.5.11",
    "date": "2026-12-27",
    "channel": "stable",
    "user": {
      "title": "Android 端全面重构（统一 45820 互联 + 零黑屏 + 5 标签离线学习工作台）与 Mac 扫码防卡死修复",
      "summary": "彻底修复 Android 端无法连接 Mac、弹窗重叠、IPv6 错误地址、45818/45820 端口混用报「密码错误」、30 秒黑屏以及 iPhone 扫码预取导致二维码失效等全部核心问题；内置完整的 5 标签离线学习工作台，脱离电脑可独立刷 CUE、勾选/新建待办、看课表倒计时与番茄专注，连上 Mac 后一键双向同步。",
      "categories": [
        "Android 重构",
        "LAN 互联",
        "离线工作台"
      ],
      "highlights": [
        {
          "label": "统一 45820 互联与零黑屏体验",
          "detail": "Android 发现 Mac 时优先读取 Bonjour TXT lanIp 并实测 /__lan_ping 存活校验，彻底杜绝 IPv6/虚拟网卡错误地址；统一以 45820 端口调用 /__lan_login 写入 Cookie 直连 /m，Mac 离线时 1.8 秒内秒切本地离线工作台，告别 30 秒黑屏与弹窗重叠。"
        },
        {
          "label": "iPhone / Apple 扫码防卡死修复",
          "detail": "Mac 局域网网关新增 HEAD /__lan_join 无消耗响应及 25 秒同 IP 宽限窗口，彻底解决 iOS 相机/Safari 预取链接预览导致扫码卡住或提示二维码过期的问题。"
        },
        {
          "label": "全新 5 标签离线学习工作台（无电脑全功能学）",
          "detail": "内置「今天待办」「错题闪卡（学科筛选 + 搜索 + 语音朗读 + 4 档评分）」「课表与考试倒计时」「专注计时」「Mac 双向同步」5 大模块，离线操作全部写入幂等 Outbox，回连 Mac 自动双向合流。"
        }
      ]
    },
    "developer": {
      "title": "Android LAN & Offline Workbench Overhaul + iOS QR Prefetch Fix",
      "summary": "Unifies Android Mac connection on port 45820 with verified IPv4 discovery, /__lan_login cookie injection, 1.8s offline fallback, and a 5-tab offline study workbench; fixes iOS Camera QR prefetch consumption in lan-host-gateway.cjs.",
      "categories": [
        "Android",
        "LAN",
        "Offline"
      ],
      "changes": {
        "added": [
          "lan-host-gateway.cjs: advertise lanIp=<primaryIp> in dns-sd TXT record; add HEAD /__lan_join handler and 25s same-IP QR token grace window for iOS prefetch.",
          "offline.html: rebuild into 5-tab Obsidian Glass offline study workbench (Today, CUE Flashcards, Timetable/Exams, Focus Timer, Mac Sync) with zero disruptive auto-reload loops."
        ],
        "changed": [
          "MainActivity.kt: unify Mac connection on port 45820 with /__lan_login cookie auth, native bidirectional offline pack sync, singleton activeHubDialog guard, and 1.8s LAN pre-flight offline fallback.",
          "offline-pack.cjs: accept both cueReviews/reviews, taskId/id, done/completed, and createdTasks/newTasks aliases."
        ],
        "fixed": [
          "MainActivity.kt: reject IPv6/virtual IPs on NSD discovery and verify /__lan_ping before listing Mac hosts; allow 172.16-31.x iPhone hotspot range in shouldStayInApp.",
          "MainActivity.kt: eliminate overlapping dialogs, 30s black screen on unreachable LAN IPs, and 45818/45820 PIN mismatch errors."
        ]
      }
    },
    "breaking": false
  },
  {
    "version": "0.5.10",
    "date": "2026-12-27",
    "channel": "stable",
    "user": {
      "title": "全平台统一正式版发布（含离线学习时间戳防覆盖保护 + CI 依赖补齐）",
      "summary": "修复 GitHub Actions macOS 发布流水线缺失 Portal 模块导致无法自动发布的问题，并在离线任务回传中加入 updatedAt 时间戳比对（newer-wins），防止旧的离线勾选覆盖 Mac 上更新的状态；现已触发 macOS + Web + Android 三端全绿正式发布。",
      "categories": [
        "正式发布",
        "离线同步"
      ],
      "highlights": [
        {
          "label": "三端全绿 GitHub Release 正式发布",
          "detail": "补齐 Portal 仓库缺失的 ai-progress-bar、mic-music-ducking 与 CUE 扩展模块，macOS DMG + Android APK + Web 自托管包 + Companion v2.10.1 一键发布上线。"
        },
        {
          "label": "离线任务回传时间戳防覆盖（newer-wins）",
          "detail": "offline-pack.cjs 回传任务状态时自动比对 updatedAt，避免过期离线状态覆盖 Mac 最新修改。"
        }
      ]
    },
    "developer": {
      "title": "Fix CI portal module sync for unified 3-platform Release & add newer-wins updatedAt guard in offline-pack",
      "summary": "Synced missing portal modules (ai-progress-bar.tsx, mic-music-ducking.ts, CUE toolkit/exchange files) into YunfanShi.github.io so GitHub Actions macOS + Web + Android release builds green; added updatedAt timestamp comparison in offline-pack.cjs taskUpdates.",
      "categories": [
        "Release",
        "Offline Sync"
      ],
      "changes": {
        "added": [
          "Newer-wins updatedAt timestamp guard for offline taskUpdates in src/offline-pack.cjs"
        ],
        "changed": [
          "Synced 15 portal modules into YunfanShi/YunfanShi.github.io for green CI release builds"
        ],
        "fixed": [
          "Fixed GitHub Actions Build macOS Desktop failure caused by missing ai-progress-bar and mic-music-ducking in portal repo"
        ]
      }
    },
    "breaking": false
  },
  {
    "version": "0.5.9",
    "date": "2026-12-27",
    "channel": "stable",
    "user": {
      "title": "真离线随身学习引擎：修复离线包 5 处后端 BUG、升级 IndexedDB + 幂等回传队列与 Android 离线秒开背 CUE",
      "summary": "彻底打通「连 Mac 打包 → 出门断网背 CUE & 勾待办 → 回家自动合流」全链路：修复 offline-pack 对 learning-db 的 4 处方法名/参数错误与数据目录错配（补齐端到端单测），将手机离线随身包升级至 IndexedDB + 幂等 opId 队列，并让 Android 断网离线页直接内置零网络 CUE 闪卡与待办清单。",
      "categories": [
        "离线学习",
        "Android",
        "LAN 同步"
      ],
      "highlights": [
        {
          "label": "修复 offline-pack 真实打包与回传落库 + 端到端单测",
          "detail": "抽出独立模块 offline-pack.cjs，正确导出全量 CUE（含答案/采分点/到期排序）、任务、考试倒计时与课表，回传支持 opId 幂等去重，不再重复写入或丢记录。"
        },
        {
          "label": "IndexedDB 离线引擎 + 自动回传 + 离线待办勾选",
          "detail": "摆脱 localStorage 5 MB 限制，支持缓存最多 2000 张 CUE 与 400 项任务；离线界面新增「离线待办」页签，连回 Mac 局域网自动静默回传。"
        },
        {
          "label": "Android 零网络离线秒开学习模式",
          "detail": "新增原生文件级 offline_pack.json / offline_outbox.json 桥接，地铁/飞机断网打开 Android App 即可直接点「离线秒开学习」背 CUE 与勾待办。"
        }
      ]
    },
    "developer": {
      "title": "True Offline Takeaway Engine: fix offline-pack DB bindings, IndexedDB + idempotent Outbox, and Android offline study shell",
      "summary": "Extracted src/offline-pack.cjs with real learning-db bindings, idempotent opId deduplication, and tests/offline-pack.test.mjs in test:ci; migrated desktop-lan-mobile-dock.tsx to IndexedDB + Android native mirror; upgraded Android MainActivity.kt and offline.html for zero-network CUE & task study.",
      "categories": [
        "Offline Sync",
        "Android"
      ],
      "changes": {
        "added": [
          "src/offline-pack.cjs and tests/offline-pack.test.mjs wired into npm run test:ci",
          "IndexedDB storage (jackyun_offline_takeaway_v2), idempotent opId outbox, and offline task checklist in desktop-lan-mobile-dock.tsx",
          "Android JackYunBridge saveOfflinePack/loadOfflinePack/saveOfflineOutbox/loadOfflineOutbox and built-in offline CUE/task runner in offline.html"
        ],
        "changed": [
          "Replaced shadowed dataDir and broken learning-db method calls in desktop-guard.cjs offline-pack routes"
        ],
        "fixed": [
          "Fixed offline-pack exporting empty cues/tasks and failing to persist offline cue reviews & task updates"
        ]
      }
    },
    "breaking": false
  },
  {
    "version": "0.5.8",
    "date": "2026-12-27",
    "channel": "stable",
    "user": {
      "title": "CUE AI 增量交换支持批量删除（红色警告 + 二次确认）并升级防题海膨胀提示词",
      "summary": "AI 增量交换协议（jackyun-cue-exchange）现已支持顶层 deletions 数组（允许纯删除批次 cues: []）；导入弹窗高亮展示删除理由与复习次数并强制弹出批量二次确认。同时重写 AI 增量提示词，明确 CUE 只存精简知识点/通用方法（严禁把完整计算题与换数变式新建为 CUE、合并优先于拆卡）。",
      "categories": [
        "CUE 管理",
        "AI 增量交换"
      ],
      "highlights": [
        {
          "label": "AI 增量协议新增 deletions 字段（支持纯删除批次）",
          "detail": "导出的 AI 增量提示词自动告知 AI 使用 deletions: [{ id, reason }] 提出删卡建议，导入时支持多文件合并与按本地 ID / 外部 ID 精准匹配。"
        },
        {
          "label": "醒目红色警告 + 高频老卡提醒 + 批量二次确认",
          "detail": "预览弹窗单独高亮「AI 建议批量删除」区块，标出每张卡的复习次数与删除理由，高频已练卡额外标黄提醒；提交前必须经过独立的红色二次确认清单弹窗才真正执行删除。"
        },
        {
          "label": "防题海膨胀提示词：CUE 只存知识点与通用方法，不塞整题",
          "detail": "明确禁止把完整计算题/换数变式新建为 CUE（具体算式进 examples 或 PQ），要求同知识点合并优先于拆卡、长题干提炼简短问句并保留英文学科术语。"
        }
      ]
    },
    "developer": {
      "title": "Add AI incremental CUE batch deletion (deletions[]) with warning UI and mandatory 2-step confirmation",
      "summary": "Extended cue-exchange.ts to parse/match deletions[] (allowing cues: []) and updated aiPrompt; upgraded desktop-cue-exchange-dialog.tsx with crimson warning section, review-count badges, per-card toggle, and 2-step batch confirmation alertdialog; wired onDeleteCues in schedule-control.tsx.",
      "categories": [
        "CUE Exchange"
      ],
      "changes": {
        "added": [
          "CueExchangeDeletion / matchCueExchangeDeletions in cue-exchange.ts supporting deletions[] and deleteIds[]",
          "Crimson AI batch-deletion warning section and mandatory 2-step confirmation modal in desktop-cue-exchange-dialog.tsx",
          "onDeleteCues batch deletion callback in schedule-control.tsx"
        ],
        "changed": [
          "Updated cueExchangePrompt to document deletions[] protocol and allowed empty cues[] for pure deletion bundles"
        ],
        "fixed": []
      }
    },
    "breaking": false
  },
  {
    "version": "0.5.7",
    "date": "2026-12-27",
    "channel": "stable",
    "user": {
      "title": "修复 Companion 将字母 A 强降为「模糊」的评分 Bug，全面重写英文学科双语提问与考场英文定义提示词",
      "summary": "修复当 ChatGPT 输出 [[JY: B1-5=A|M+1|M-2,3]] 时旧版 Guard 误将显式字母 A 强降为「模糊」的严重 Bug；同步升级桌面端 Schedule 与 Companion v2.10.1 全套提示词：强制英文学科保留英文原题干/专业术语发问、讲错必给「中文原理 + 英文考场标准定义与关键词」、严禁曲解原话反诬答对的观点、未学/超纲内容按已学范围通过不扣分。",
      "categories": [
        "Companion 扩展",
        "CUE 费曼复习"
      ],
      "highlights": [
        {
          "label": "修复显式字母档位 A 被错误降级为「模糊」的 Bug",
          "detail": "Companion v2.10.1 仅对旧数字评分（1–4）启用防串分校正，遇到显式字母 A/B/C/D（如按已学范围通过或用户指定档位）100% 忠实保留原档位。"
        },
        {
          "label": "英文学科强制双语提问 + Mark Scheme 级英文标准定义",
          "detail": "A-Level / IAL 等英文学科发问必须保留英文原题与关键术语，严禁纯中文提问；讲解错题时同步给出中文白话原理 + 英文考场标准答案与核心关键词。"
        },
        {
          "label": "逐句核对原话 + 区分未学内容与遗忘",
          "detail": "禁止把用户已说对的观点反诬为“误区”；老师未教的超纲点不计遗忘、按已学范围通过，并可发起 [[JY_EDIT]] 提议移出超纲采分点。"
        }
      ]
    },
    "developer": {
      "title": "Fix explicit A/B/C/D letter-grade downgrade bug in Companion v2.10.1 and overhaul bilingual English-exam CUE prompts",
      "summary": "Restricted raw-mark Guard 1/2 in content.js to legacy numeric ratings only so explicit letter grades (A/B/C/D) are never downgraded; updated schedule-control.tsx, companion-cue-quiz.cjs, and content.js prompts with bilingual English-exam questioning, Mark Scheme English definitions, strict user-transcript fidelity, and out-of-syllabus fairness.",
      "categories": [
        "Companion",
        "CUE"
      ],
      "changes": {
        "added": [
          "Mandatory bilingual English-exam questioning and Mark Scheme English definitions/keywords across all CUE AI prompts",
          "Out-of-syllabus vs forgotten distinction and strict anti-misattribution rule in CUE AI prompts"
        ],
        "changed": [
          "Bumped Companion extension to v2.10.1"
        ],
        "fixed": [
          "Fixed parseBatchRatingsFromText Guard 2 forcibly downgrading explicit letter grade A to grade 2 (模糊) when missedPoints was non-empty"
        ]
      }
    },
    "breaking": false
  },
  {
    "version": "0.5.6",
    "date": "2026-12-27",
    "channel": "stable",
    "user": {
      "title": "灵动岛全面适配 CUE 费曼实况胶囊、严格 A/B/C/D 评分标准（用户指定优先）与 Companion CUE 修改提案二次确认",
      "summary": "Mac 顶部灵动岛现已实时联动 ChatGPT Companion CUE 复习（进度条、当前在刷题号、实时评分动态与修订提醒）；同时升级 Companion v2.10.0：明确 A/B/C/D 四档分级标准并确立「用户指定档位绝对优先」铁律，支持 ChatGPT 在发现题目/答案/采分点有误时发起修改提案，经右侧对比卡片二次确认后一键写入题库。",
      "categories": [
        "课表灵动岛",
        "Companion 扩展",
        "CUE 费曼复习"
      ],
      "highlights": [
        {
          "label": "灵动岛实时 CUE 费曼实况活动（Apple Live Activity 风格）",
          "detail": "在 Chrome ChatGPT 刷 CUE 时，顶部灵动岛实时展示当前题号、批次进度（如 5/10）、最新同步评分动态及待确认修改提醒。"
        },
        {
          "label": "清晰无歧义的 A/B/C/D 评分标准 + 用户绝对优先铁律",
          "detail": "明确界定 A（首次独立全对）/ B（引导后想出或≥70%）/ C（部分对或需讲解）/ D（不会）四档边界，且只要用户指定档位即无条件以用户为准。"
        },
        {
          "label": "AI 发现错题瑕疵可发起 CUE 修改提案（二次确认安全写入）",
          "detail": "ChatGPT 发现题干/参考答案/采分点有误或过于死板时，可输出 [[JY_EDIT: ...]] 提案，右侧面板弹出旧/新 Diff 对比卡片，经你点击「确认修改」后才写入 SQLite。"
        }
      ]
    },
    "developer": {
      "title": "Dynamic Island CUE Live Activity, explicit A/B/C/D rubric with user-override, and Companion v2.10.0 2-step CUE edit proposals",
      "summary": "Added read-only /companion/cue-quiz/live and /apply-patch endpoints in companion-cue-quiz.cjs, wired CUE Live Activity pill into float-timetable-page.tsx, and upgraded Companion v2.10.0 with [[JY_EDIT:...]] parser, diff confirmation cards, and bulletproof ChatGPT DOM scanning.",
      "categories": [
        "Dynamic Island",
        "Companion",
        "CUE"
      ],
      "changes": {
        "added": [
          "GET /__desktop/v1/companion/cue-quiz/live read-only endpoint and POST /apply-patch SQLite update endpoint",
          "Dynamic Island CUE Feynman Review Live Activity pill with progress bar, live rating toast, and amber pending-patch indicator",
          "Companion v2.10.0 [[JY_EDIT: ...]] proposal parser and before/after Diff 2-step confirmation cards in chatgpt-study-cockpit.js"
        ],
        "changed": [
          "Clarified A/B/C/D grading rubric with mandatory User Override Rule across Desktop and Companion prompts"
        ],
        "fixed": [
          "Fixed ChatGPT new-UI DOM scanning so [[JY: ...]] and [[JY_EDIT: ...]] tags are reliably detected without rescan loops"
        ]
      }
    },
    "breaking": false
  },
  {
    "version": "0.5.5",
    "date": "2026-12-27",
    "channel": "stable",
    "user": {
      "title": "手机端全面流畅升级：彻底消除滚动卡顿、修复无响应与浮层遮挡并补齐核心功能",
      "summary": "针对手机端（LAN 局域网移动版与 Android App）专项重构：移除重度全屏高斯模糊与滚动区 backdrop-filter 卡顿源、修复重复重连与 403 轮询风暴、隐藏遮挡底栏的桌面浮球、拍照前端自动压缩防卡死，并为手机端补齐任务管理、错题搜索/朗读/AI 讲解、AI Markdown+LaTeX 公式渲染、专注联动 Mac 与全部 16 大功能入口。",
      "categories": [
        "手机端体验",
        "性能优化",
        "Android"
      ],
      "highlights": [
        {
          "label": "60/120fps 手机端 GPU 流畅渲染",
          "detail": "移除 /m 与登录页 blur(110px) 全屏高斯模糊，并在移动端关闭滚动卡片 backdrop-filter，显著降低掉帧与发烫；修复任务变化导致整页重复拉取数据的卡顿死循环。"
        },
        {
          "label": "彻底修复按钮无响应与浮层遮挡",
          "detail": "手机端隐藏遮挡底栏的右下角浮球，所有接口补齐超时保护与即时提示，拍照上传前自动等比压缩至 1600px，Android WebView 原生支持直接拉起相机拍照与相册双选。"
        },
        {
          "label": "手机端核心功能完整补齐",
          "detail": "新增任务删除/重要星标/刷新、错题关键词搜索/朗读/配图/一键 AI 讲解、AI 对话 Markdown+KaTeX 公式渲染与模型切换、专注同步 Mac 灵动岛、考场看板直达及全部 16 个模块网格。"
        }
      ]
    },
    "developer": {
      "title": "Mobile & Android performance, responsiveness, and feature parity overhaul",
      "summary": "Eliminated mobile blur(110px)/backdrop-filter scroll jank, fixed tasks.length effect teardown loop in mobile-app-page.tsx, hid desktop floating pills on <1024px, added client-side canvas image compression, Android WebView camera capture chooser, and full task/CUE/AI Markdown+KaTeX/module parity.",
      "categories": [
        "Mobile",
        "Performance",
        "Android"
      ],
      "changes": {
        "added": [
          "Task delete, priority toggle, manual refresh, and priority/duration quick-add in /m",
          "CUE keyword search, TTS read-aloud, skip, image display, and 1-tap AI explanation in /m",
          "DesktopMarkdownRenderer (Markdown + KaTeX), model switcher, stop/clear/copy in /m AI tab",
          "Mac Focus sync, Edexcel Exam Board shortcut, 16-module app grid, and theme switcher in /m",
          "Native camera capture intent + FileProvider chooser in Android MainActivity.kt onShowFileChooser"
        ],
        "changed": [
          "Replaced blur(110px) backdrops with zero-blur GPU radial gradients and disabled mobile scroll-card backdrop-filter",
          "Compressed camera/album uploads via canvas (max 1600px JPEG 0.82) with 20s timeout in /m and mobile dock",
          "Hid desktop AI Quick-Ask and LAN floating pills below 1024px and skipped 403 polling on remote LAN origins"
        ],
        "fixed": [
          "Fixed infinite/double-fetch loop in mobile-app-page.tsx caused by tasks.length dependency in loadTodayData",
          "Fixed unresponsive quick-task, trash-restore, and music control buttons lacking timeout/error handling"
        ]
      }
    },
    "breaking": false
  },
  {
    "version": "0.5.4",
    "date": "2026-12-27",
    "channel": "stable",
    "user": {
      "title": "优化 Edexcel 考试看板铃声音量（默认适中 55% + 可调滑块）并移除语音播报",
      "summary": "移除到点语音播报，将内置提示铃调为清晰但不刺耳的柔和三音（默认音量 55%），并在「铃声设置」新增 15%–100% 音量滑块，同时适配自定义上传音频。",
      "categories": [
        "Edexcel 考试看板",
        "自定义铃声"
      ],
      "highlights": [
        {
          "label": "柔和清晰音量 + 滑块微调（无语音播报）",
          "detail": "彻底移除语音播报；内置铃声与自定义音频默认 55% 适中音量，可在「铃声设置」自由调节并一键试听。"
        }
      ]
    },
    "developer": {
      "title": "Remove TTS announcement and add moderate default volume slider (55%) to DesktopExamBoard",
      "summary": "Removed speechSynthesis announcement from desktop-exam-board.tsx, softened built-in chime to sine triad at 55% default volume, and added 15-100% volume slider.",
      "categories": [
        "Exam Board"
      ],
      "changes": {
        "added": [
          "Ringtone volume slider (15%–100%, default 55%) in DesktopExamBoard"
        ],
        "changed": [
          "Removed TTS voice announcement and softened built-in chime to pleasant moderate volume"
        ],
        "fixed": []
      }
    },
    "breaking": false
  },
  {
    "version": "0.5.3",
    "date": "2026-12-27",
    "channel": "stable",
    "user": {
      "title": "Edexcel 考场看板升级：全屏强提醒遮罩、高音量循环响铃、语音播报与自定义铃声上传",
      "summary": "彻底解决考试到点提示太小、听不见声音的问题：到点瞬间弹出全屏深红「时间到 · 请立即停笔」强提醒遮罩并持续循环响铃 + 中英文语音播报，支持上传本地 MP3/WAV/M4A/OGG 音频作为自定义考场铃声（IndexedDB 持久化）并提供一键试听。",
      "categories": [
        "Edexcel 考试看板",
        "自定义铃声"
      ],
      "highlights": [
        {
          "label": "全屏不可忽视到点遮罩 + 持续循环响铃",
          "detail": "任意科目到达结束时间立刻弹出全屏深红停笔遮罩，循环播放高音量考场三连铃与语音播报，直到手动点击「停止响铃 · 确认停笔」。"
        },
        {
          "label": "支持上传自定义音频铃声 + 一键试听",
          "detail": "顶栏新增「铃声设置」面板，支持上传任意 MP3/WAV/M4A/OGG 音频（最大 15 MB，本地 IndexedDB 持久保存）并随时试听与恢复默认。"
        }
      ]
    },
    "developer": {
      "title": "Add full-screen stop-writing alarm overlay, loud looping chime, TTS voice & IndexedDB custom ringtone upload",
      "summary": "Upgraded overlays/desktop-exam-board.tsx with IndexedDB custom audio storage, unlocked AudioContext loud triple-chime loop, speechSynthesis announcement, and full-screen dismissal overlay.",
      "categories": [
        "Exam Board"
      ],
      "changes": {
        "added": [
          "Custom ringtone audio upload (MP3/WAV/M4A/OGG up to 15 MB stored in IndexedDB) with test preview and reset in DesktopExamBoard",
          "Full-screen crimson TIME IS UP overlay with continuous looping alarm and bilingual TTS voice announcement"
        ],
        "changed": [],
        "fixed": [
          "Unlocked WebKit AudioContext on user interaction and boosted built-in exam bell volume so end-of-exam alerts are never silent"
        ]
      }
    },
    "breaking": false
  },
  {
    "version": "0.5.2",
    "date": "2026-12-26",
    "channel": "stable",
    "user": {
      "title": "Companion v2.9.0 真流式网页 AI 中转 & 真模型/思考切换 + 离开 Mac 离线复习包（Mac/Web/Android 同步）",
      "summary": "本次更新打通 Companion v2.9.0 350ms 实时流式输出与 ChatGPT 新版组合菜单（含 Older models 子菜单与真实思考深度切换），新增「离开 Mac 离线复习包」让手机/平板（LAN Web 与 Android）同步后脱离 Mac 离线背 CUE（含语音朗读）并在回到 Mac 后自动回传进度，同时修复统一备份 offlineStudyData 恢复丢失与句柄泄漏并补全发版 CI 门禁测试。",
      "categories": [
        "Companion v2.9.0",
        "离线带走复习",
        "真流式传输",
        "备份与稳定性"
      ],
      "highlights": [
        {
          "label": "Companion v2.9.0 真流式传输 + 真实 ChatGPT 模型/思考切换",
          "detail": "网页 AI 中转由整段等待升级为 350ms 实时流式逐字回传至 JackYun AI 工作台与悬浮快问；支持自动展开 ChatGPT Older models 子菜单及新版底部组合胶囊（如 6.2 Sol Medium）真实切换模型与思考深度。"
        },
        {
          "label": "离开 Mac 离线复习包（手机/平板/Android 统一体验）",
          "detail": "新增 /__desktop/v1/offline-pack 与 /push 接口：连着 Mac 一键将 CUE 错题、任务与课表打包缓存到本机，跑步/通勤离开 Mac 后直接离线翻卡复习（支持语音朗读），回到 Mac 自动回传评分进度。"
        },
        {
          "label": "统一备份完整性修复 + CI 发布门禁加固",
          "detail": "修复 unified-backup.cjs 恢复时丢弃 offlineStudyData 的 BUG 与导出阶段 SQLite 句柄未关闭问题；release-desktop.yml 正式接入完整 test:ci 门禁。"
        }
      ]
    },
    "developer": {
      "title": "v0.5.2 Companion v2.9.0 live streaming & model switcher, Mac-to-Mobile offline pack & unified-backup fixes",
      "summary": "Upgraded Companion relay to 350ms incremental reply streaming and real ChatGPT Older-models/composer-pill switching; added /__desktop/v1/offline-pack & /push with hands-free TTS CUE runner in desktop-lan-mobile-dock.tsx; fixed offlineStudyData drop & DB handle leaks in unified-backup.cjs; wired npm run test:ci into release-desktop.yml.",
      "categories": [
        "Companion v2.9.0",
        "Offline Sync",
        "Backup & CI"
      ],
      "changes": {
        "added": [
          "GET /__desktop/v1/offline-pack and POST /__desktop/v1/offline-pack/push endpoints in desktop-guard.cjs",
          "Offline Takeaway Pack sync + hands-free TTS CUE flashcard runner with outbox auto-flush in desktop-lan-mobile-dock.tsx"
        ],
        "changed": [
          "Upgraded Companion v2.9.0 (background.js, content.js) & AI Workspace/Quick-Ask to 350ms live streaming and real ChatGPT Older models + composer pill effort switching",
          "Wired npm run test:ci into .github/workflows/release-desktop.yml"
        ],
        "fixed": [
          "Preserved offlineStudyData in unified-backup.cjs normalizeArchive() and closed SQLite handles in exportUnifiedBackup finally block"
        ]
      }
    },
    "breaking": false
  },
  {
    "version": "0.5.1",
    "date": "2026-12-26",
    "channel": "stable",
    "user": {
      "title": "Products 全端产品页与设置中心「产品与生态」全面重构为横向宽屏展示",
      "summary": "参考 Google Products 横向视觉语言，将官网 /products.html 与桌面端设置 →「产品与生态」改为顶部全系横向图标导览栏 + 宽屏左右分栏展示卡（左侧产品定位与下载入口，右侧 2×2 核心特性卡片），并同步更新全系 v0.5.x / Companion v2.8.0 / Watch v3.4.0 介绍文案。",
      "categories": [
        "Products 展示页",
        "视觉升级"
      ],
      "highlights": [
        {
          "label": "Google Products 风格横向图标带 + 宽屏分栏展示",
          "detail": "告别细长竖排卡片，顶部提供 7 大产品横向图标跳转带与快捷胶囊，每个产品采用宽屏横排双栏布局。"
        },
        {
          "label": "全系产品介绍同步至最新能力",
          "detail": "完整涵盖 Codex Harness、120fps AI、Edexcel 严格模考看板、Scanner 苹果扫描自动关镜与 3 分钟休眠、Companion v2.8.0 专属 CUE 对话及 Watch v3.4.0。"
        }
      ]
    },
    "developer": {
      "title": "Redesign products.html & desktop-products-panel.tsx into horizontal showcase layout",
      "summary": "Replaced tall vertical cards with a horizontal product icon ribbon, pill jump bar, and wide 2-column horizontal product rows with 2x2 feature cards.",
      "categories": [
        "Products UI"
      ],
      "changes": {
        "added": [],
        "changed": [
          "Redesigned products.html and desktop-products-panel.tsx with horizontal icon ribbon and wide 2-column product rows"
        ],
        "fixed": []
      }
    },
    "breaking": false
  },
  {
    "version": "0.5.0",
    "date": "2026-12-26",
    "channel": "stable",
    "user": {
      "title": "Codex + DeepSeek + Chatbox 级 AI 工作台与 Agent Harness 全面进化",
      "summary": "里程碑大版本 v0.5.0：彻底升级 AI 渲染引擎（段落级增量锁定 + 未闭合 LaTeX 防炸 + 表格一键复制 Excel/导出 CSV）、重做 DeepSeek/o3 实时计时思考框、极简 5 图标消息操作栏并修好深浅双主题；新增 Chatbox 级 ⌘L 上下文分割线、@ 快捷引用、长文本粘贴折叠、图片灯箱与一键拉取 /v1/models；升级 Codex 级 Agent Harness（工作区文件编辑/创建红绿 Diff 卡片、检查点一键回滚、受控终端执行卡片）及 Canvas ⌘K 局部选中改写。",
      "categories": [
        "Codex Harness",
        "DeepSeek 体验",
        "Chatbox 生产力",
        "120fps 渲染"
      ],
      "highlights": [
        {
          "label": "120fps 段落增量渲染 + DeepSeek/o3 实时计时思考框",
          "detail": "流式输出仅重解析末尾活跃段落且自动保护未闭合 $$ 公式防闪红，停止流式期间写 localStorage 消除卡顿；思考框改为左侧细竖线引文样式并实时秒表计时（已深度思考 · 用时 Xs），表格新增一键复制 Excel / 导出 CSV。"
        },
        {
          "label": "Codex 级本地工作区文件 Diff 编辑、一键回滚与终端执行",
          "detail": "Agent Harness 新增 edit_workspace_file / write_workspace_file / run_workspace_command（含路径越界、敏感文件与高危命令拦截），聊天流原地渲染红绿 Unified Diff 卡片与检查点「回滚此修改」按钮，以及黑底终端退出码/输出卡片。"
        },
        {
          "label": "DeepSeek 双胶囊 + Chatbox 级 ⌘L 分割线 / @ 引用 / Provider Hub",
          "detail": "输入框常驻「深度思考」（DeepSeek V3↔R1 自动切换）、「联网搜索」、「@ 引用」与「并排对比」胶囊；支持 ⌘L 插入上下文分割线、>1500 字长粘贴自动折叠为文件卡、↑ 快速编辑上条、图片灯箱以及 API 档案一键拉取 /v1/models。"
        },
        {
          "label": "极简 5 图标操作栏 + Canvas ⌘K 局部选中改写 + 深浅双主题",
          "detail": "消息底部瘦身为 5 个线性 SVG 图标 + ⋯ 菜单；Canvas 编辑器选中任意片段弹出 ⌘K 局部改写条并保留版本历史；修复主容器硬编码深色以兼容浅色主题。"
        }
      ]
    },
    "developer": {
      "title": "v0.5.0 Codex Workspace Diff/Terminal/Rollback Harness, Incremental Markdown, DeepSeek Pills & Canvas ⌘K",
      "summary": "Upgraded desktop-markdown-renderer.tsx with block-level React.memo and streaming LaTeX stabilization; redesigned ThinkingStreamBox with stopwatch and left-rail quote; added Codex edit_workspace_file, write_workspace_file, run_workspace_command & rollbackCheckpoint in agent-harness.cjs with full unit tests; added ⌘L context divider, @ mentions, /v1/models fetch, DeepSeek V3/R1 auto-switch pills, image lightbox, and Canvas ⌘K partial rewrite.",
      "categories": [
        "Agent Harness",
        "AI Workspace",
        "Markdown Engine",
        "Canvas"
      ],
      "changes": {
        "added": [
          "Codex-grade edit_workspace_file, write_workspace_file, run_workspace_command and rollbackCheckpoint in src/agent-harness.cjs with unit tests (tests/agent-harness-codex.test.mjs)",
          "Red/green Unified Diff cards with 1-click Rollback and Terminal output cards in desktop-ai-workspace.tsx",
          "⌘L Context Clear Divider, @ Mention quick-context menu, >1500-char paste folding, click-to-zoom Image Lightbox, and Provider Hub /v1/models fetch",
          "DeepSeek Dual Pills (DeepThink with V3<->R1 auto-switch + Web Search) and Canvas ⌘K selection partial rewrite"
        ],
        "changed": [
          "Upgraded desktop-markdown-renderer.tsx with block-level memoization, unclosed LaTeX tail protection, and Table Copy-Excel / Export-CSV toolbar",
          "Redesigned ThinkingStreamBox with live elapsed stopwatch and left-border quote style; slimmed message footer to 5 SVG icons + more popover; fixed Light/Dark theme root tokens and eliminated 300ms localStorage writes during streaming"
        ],
        "fixed": []
      }
    },
    "breaking": false
  },
  {
    "version": "0.4.12",
    "date": "2026-12-26",
    "channel": "stable",
    "user": {
      "title": "彻底清除 AI 快问最后残留白框（进度条胶囊化、用户气泡与思考状态去重）",
      "summary": "将 AI 快问底部的白色线框进度条替换为无边框 Obsidian Glass 渐变进度条，修复用户消息 Indigo 胶囊底色，并消除规划中状态文字重复显示。",
      "categories": [
        "AI 体验升级",
        "Obsidian Glass"
      ],
      "highlights": [
        {
          "label": "无边框 Obsidian Glass 进度胶囊",
          "detail": "移除流式生成进度条的刺眼白框，改用柔和毛玻璃底 + Indigo 渐变细进度条。"
        },
        {
          "label": "工具调用结果自动转自然语言、隐藏原始 JSON",
          "detail": "Agent Harness 与 AI 快问系统提示词严禁直接输出工具返回的原始 JSON 代码块，工具卡片已完成态不再裸露参数 JSON。"
        }
      ]
    },
    "developer": {
      "title": "Replace white-bordered AiProgressBar in AI Quick-Ask with borderless Obsidian Glass strip",
      "summary": "Replaced AiProgressBar in desktop-ai-everywhere.tsx with a borderless glass progress strip, fixed bg-indigo-500/25 user pill opacity, and deduplicated agentStatus streaming text.",
      "categories": [
        "AI UI"
      ],
      "changes": {
        "added": [],
        "changed": [
          "Replaced AiProgressBar with borderless Obsidian Glass progress strip in desktop-ai-everywhere.tsx"
        ],
        "fixed": [
          "Fixed user bubble opacity (bg-indigo-500/25) and removed duplicate agentStatus text while streaming"
        ]
      }
    },
    "breaking": false
  },
  {
    "version": "0.4.11",
    "date": "2026-12-26",
    "channel": "stable",
    "user": {
      "title": "修复灵动岛歌词错配不同歌手/语种版本（如英文版错配日文歌词）",
      "summary": "修复酷狗/LRCLIB 兜底搜词缺少歌手强校验导致把同名异歌手的日文歌当成目标歌曲的 BUG，并在网易云搜词中新增完整标题与版本标签（英文版/日文版/中文版/伴奏）加权及歌词语种冲突过滤。",
      "categories": [
        "灵动岛歌词",
        "Bug 修复"
      ],
      "highlights": [
        {
          "label": "酷狗 & LRCLIB 搜词增加严格歌手强校验",
          "detail": "当已知歌手（如 鸣潮先约电台）时，彻底禁止匹配到完全无关歌手的同名歌曲（例如把英文版 APPETITE 错配成酷狗上的另一首日文歌）。"
        },
        {
          "label": "版本标签精准匹配与语种冲突拦截",
          "detail": "网易云/酷狗搜词优先检索带版本标签的完整歌名并扩大候选至 10 条，对「英文版 / 日文版 / 中文版 / 伴奏」做正负加权，同时拦截英文版歌曲误返回日文假名歌词。"
        }
      ]
    },
    "developer": {
      "title": "Fix cross-artist and version-tag mismatch in lyrics-api.cjs",
      "summary": "Added extractVersionTag and lyricsConflictWithVersionTag guards, strict artist matching in fetchFromKugouApi and fetchFromLrclib, and full-title + version-tag scoring in pickBestNeteaseSong.",
      "categories": [
        "Lyrics API",
        "Bugfix"
      ],
      "changes": {
        "added": [],
        "changed": [
          "Prioritize full title with version tag (e.g. 英文版/日文版/中文版) and raise NetEase search limit to 10 in searchNeteaseSongId"
        ],
        "fixed": [
          "Reject unrelated-artist candidates in fetchFromKugouApi and fetchFromLrclib when artist is known",
          "Reject Japanese kana / Korean hangul lyrics when track explicitly specifies 英文版"
        ]
      }
    },
    "breaking": false
  },
  {
    "version": "0.4.10",
    "date": "2026-12-26",
    "channel": "stable",
    "user": {
      "title": "Edexcel 考试看板升级：高临场压迫感严格模考锁死模式与练习双模式",
      "summary": "全科 Edexcel 考试看板正式区分「模考模式」与「练习模式」：模考模式一旦点击正式开考立即锁死考场（不可暂停、不可修改时间与科目、刷新保持锁定，仅支持长按 3 秒强制交卷），并强化真实考场压迫感（超大考场时钟、每科进度条与剩余时间、15 分钟琥珀预警、5 分钟红色脉动警报与到点停笔铃声）；练习模式同样复用该看板且支持随时暂停与调整。",
      "categories": [
        "Edexcel 考试看板",
        "严格模考",
        "练习计时"
      ],
      "highlights": [
        {
          "label": "严格模考模式（开考即锁死，不可暂停/改时）",
          "detail": "点击「正式开考（立即锁定）」后直接按当前真实时间开考并写入本地持久化时间戳，禁止暂停、禁止改时、禁止切换模式；紧急离场需长按 3 秒强制交卷。"
        },
        {
          "label": "真实考场压迫感视觉与阶段预警",
          "detail": "强化高对比深红/白板考场时钟、每科底部进度条与精确剩余倒计时；剩余 ≤15 分钟转琥珀警告，≤5 分钟进入红色脉动警报，到点触发 Web Audio 考场铃声并提示停笔。"
        },
        {
          "label": "练习模式共用看板，灵活可控",
          "detail": "同一套 Edexcel 多科看板一键切至练习模式，支持随时暂停（恢复自动顺延结束时间）、调整时长与增删科目。"
        }
      ]
    },
    "developer": {
      "title": "Strict locked Mock Exam vs Practice dual-mode in DesktopExamBoard",
      "summary": "Upgraded overlays/desktop-exam-board.tsx with persistent lockedStartMs/lockedEndMs strict exam mode, 3-second hold-to-abort safety valve, 15m/5m pressure alerts, Web Audio finish chime, and flexible practice mode with pause-time shifting.",
      "categories": [
        "Exam Board",
        "Practice Timer"
      ],
      "changes": {
        "added": [
          "Strict Mock Exam mode in DesktopExamBoard that locks start/end epochs on start (no pause, no edit, reload-safe, 3s hold-to-abort)",
          "High-pressure exam cues: per-paper progress rail, exact remaining countdown, 15m amber / 5m crimson pulse warnings, and Web Audio stop-writing bell",
          "Practice sub-mode sharing the Edexcel board with pause/resume auto-shifting finish times"
        ],
        "changed": [],
        "fixed": []
      }
    },
    "breaking": false
  },
  {
    "version": "0.4.9",
    "date": "2026-12-26",
    "channel": "stable",
    "user": {
      "title": "AI 快问/聊天室 Obsidian Glass 全面重塑、Companion v2.8.0 专属 CUE 对话管理与 Edexcel 全科考试看板",
      "summary": "本次更新彻底移除 AI 悬浮快问与聊天工作台中的刺眼白框，升级为无边框 Obsidian Glass 质感并新增一键重新生成与悬浮操作条；Companion v2.8.0 新增专属 CUE 对话绑定（按 ID 锁定并支持自定义重命名，自动回到同一线程不丢上下文）；练习计时器新增全科 Edexcel 考试看板模式，支持多科并行仅显示科目名、开始/结束时间与实时时钟。",
      "categories": [
        "AI 体验升级",
        "Companion v2.8.0",
        "Edexcel 考试看板",
        "Obsidian Glass"
      ],
      "highlights": [
        {
          "label": "AI 快问 & 聊天工作台全面焕新",
          "detail": "彻底清除刺眼白色线框，统一为无边框流体毛玻璃层级（用户胶囊、通栏纯净助手正文、柔化工具调用与思考过程胶囊），新增悬停复制与一键重新生成，保持 64ms 合并节流流畅流式输出。"
        },
        {
          "label": "Companion v2.8.0 专属 CUE 对话管理（ID 绑定 + 重命名）",
          "detail": "ChatGPT 右侧 CUE 面板新增「专属 CUE 对话」管理条，自动记录并锁定 `/c/<id>` 线程，支持自定义重命名、一键跳回专属对话、改绑或解绑；从桌面端派发新批次时自动优先聚焦/跳转回该专属线程，彻底避免上下文分散。"
        },
        {
          "label": "练习计时器新增「全科考试看板 (Edexcel)」",
          "detail": "一键切换单卷练习计时与全科考试看板，支持同时排布多门科目，仅展示超大实时时钟、科目名称、开始时间与结束时间（无压迫倒计时），内置 45m–2h30 快捷时长预设、考场全屏与 Obsidian 深色 / 经典考场白板切换。"
        }
      ]
    },
    "developer": {
      "title": "AI Quick-Ask borderless Obsidian Glass redesign, Companion v2.8.0 pinned thread manager & DesktopExamBoard",
      "summary": "Redesigned desktop-ai-everywhere.tsx and desktop-ai-workspace.tsx; added jy_cue_pinned_chat_v1 thread binding/renaming in chatgpt-study-cockpit.js and background.js; created overlays/desktop-exam-board.tsx and integrated Edexcel mode into desktop-practice-timer-frame.tsx.",
      "categories": [
        "AI UI",
        "Companion v2.8.0",
        "Exam Board"
      ],
      "changes": {
        "added": [
          "Dedicated CUE ChatGPT thread manager in Companion v2.8.0 (jy_cue_pinned_chat_v1) with conversation ID binding, inline rename, jump-back, and auto-routing in background.js",
          "Edexcel-style multi-subject Exam Hall Board mode (overlays/desktop-exam-board.tsx) in /practice-timer with giant wall clock, fullscreen, and Obsidian/Whiteboard toggle"
        ],
        "changed": [
          "Redesigned AI Quick-Ask (desktop-ai-everywhere.tsx) & AI Workspace (desktop-ai-workspace.tsx) with borderless Obsidian Glass surfaces, hover Copy/Regenerate actions, and softened tool/thinking cards"
        ],
        "fixed": [
          "Repositioned ChatGPT Companion selection toolbar below selected text so it never covers ChatGPT's native Ask ChatGPT popup"
        ]
      }
    },
    "breaking": false
  },
  {
    "version": "0.4.8",
    "date": "2026-12-26",
    "channel": "stable",
    "user": {
      "title": "Platform Mesh 统一跨端底座、全功能手机/平板适配、ChatGPT 费曼分屏伴读窗与 Companion v2.7.0",
      "summary": "本次更新搭建了统一跨设备与插件底座 Platform Mesh v1.0，手机/平板（Mac LAN 与 Android）全面开放完整版全功能工作台，打通 JackYun Scanner 统一网关接力拍照（免二次扫码），新增专属 /float/feynman 分屏伴读窗，并将 Companion 升级至 v2.7.0（A/B/C/D 字母档位、OWTE 意译判分、多轮苏格拉底引导与讲透再进下一题）。",
      "categories": [
        "跨端底座",
        "手机与平板",
        "费曼分屏",
        "Scanner 接力",
        "Companion v2.7.0"
      ],
      "highlights": [
        {
          "label": "JackYun Platform Mesh v1.0 统一底座",
          "detail": "新增设备在线与能力注册、通用本地服务/插件反向代理（/__svc/<id>/*）、带断线重放的实时 SSE 事件总线（/__mesh/events）、带三级权限护栏的双向远程指令 RPC 及乐观锁共享状态 KV，并配套完整架构与插件规范文档。"
        },
        {
          "label": "手机 / 平板全面开放完整版全功能工作台",
          "detail": "Mac LAN 与 Android 手机端不再局限于精简版，直接进入全功能工作台并叠加专属 Obsidian Glass 响应式 UI（毛玻璃吸顶顶栏、输入法自动避让底部导航、15 模块全量抽屉与 64 MB 传文件到 Mac）。"
        },
        {
          "label": "ChatGPT 费曼复习 Companion v2.7.0 + 专属分屏伴读窗",
          "detail": "同步档位改用 A/B/C/D 彻底杜绝 2/2 误判；新增 OWTE 意译得分（拒绝八股文）、1–3 轮苏格拉底追问与错漏先讲透再进下一题；新增 /float/feynman 窄屏伴读窗，一键自动拉起 Chrome ChatGPT 并实时跟随多题切换，同时修复半屏 CUE 顶栏挤压问题。"
        },
        {
          "label": "JackYun Scanner 接入统一 LAN 网关（免二次扫码）与 4:3 修复",
          "detail": "Scanner 启动无线服务后自动注册到桌面端统一网关（/__scan/*），支持一键呼叫已连手机弹出接力拍照卡片；修复 Mac 内置摄像头优先选中 1760×1328（4:3），并支持 Spotlight / LaunchServices 全盘自动识别原生应用。"
        }
      ]
    },
    "developer": {
      "title": "platform-mesh.cjs、/float/feynman、Companion v2.7.0 与全功能响应式移动壳层",
      "summary": "新增 src/platform-mesh.cjs 与 docs/PLATFORM_MESH_SPEC.md；新增 overlays/float-feynman-page.tsx 与 companion-cue-quiz.cjs 一键拉起 Chrome/多题波次同步；升级 Companion 至 v2.7.0；修复 native-plugin-host.cjs 全盘发现与 CueStudyPage 半屏顶栏排版。",
      "categories": [
        "Platform Mesh",
        "Mobile UI",
        "Companion v2.7.0",
        "Continuity"
      ],
      "changes": {
        "added": [
          "src/platform-mesh.cjs & docs/PLATFORM_MESH_SPEC.md & tests/platform-mesh.test.mjs：统一跨设备与插件底座（Device Registry、/__svc/*、SSE Replay、Bidirectional RPC、CAS KV）。",
          "overlays/float-feynman-page.tsx & src/companion-cue-quiz.cjs (launch-split / sync-state / send-message)：专属窄屏分屏伴读页，支持一键拉起 Chrome ChatGPT 与多题波次自动跟随。",
          "src/lan-host-gateway.cjs (/__lan_events & /__scan/* & /__svc/* & /__mesh/events)：统一局域网 SSE 事件总线与 Scanner 反向代理。"
        ],
        "changed": [
          "overlays/companion-extension (v2.7.0)：改用 A/B/C/D 字母档位防串分、加入 OWTE 意译评分、1–3 轮苏格拉底追问、错题讲透刹车，以及「在浏览器打开 JackYun 分屏/LAN」快捷入口。",
          "overlays/desktop-lan-mobile-dock.tsx & overlays/desktop-design-system.css：手机/平板直达全功能工作台并叠加专属响应式 UI。",
          "overlays/desktop-products-panel.tsx：新增独立 JackYun Watch v3.4.0 卡片并统一指向在线 https://jackyun.top/products。"
        ],
        "fixed": [
          "修复 src/native-plugin-host.cjs 仅查找 /Applications 导致无法识别非默认目录 JackYun Scanner.app 的问题。",
          "修复 src/desktop-guard.cjs 拦截 Scanner 本机回环注册接口（403）导致无法呼叫已连手机的问题。",
          "修复 CueStudyPage 半屏分窗下顶栏挤压成竖排单字及 /m AI 回复 [object Object] 的问题。"
        ]
      }
    },
    "breaking": false
  },
  {
    "version": "0.4.7",
    "date": "2026-12-25",
    "channel": "stable",
    "user": {
      "title": "GitHub/VPN 娱乐屏蔽规则库、CoreML 神经引擎扫描、全局进度中心与精致更新系统",
      "summary": "本次更新为专注管控接入 GitHub/VPN 社区娱乐与软件屏蔽规则库（支持 Clash / v2fly / Surge / Hosts 一键导入），上线全局 Obsidian Glass 进度中心与确认弹窗、右下角局域网快控胶囊，全面美化版本说明排版并杜绝已是最新版本时的重复下载，修复网易云本地歌词多歌手/副标题匹配，并将 JackYun Scanner 升级至 Apple Neural Engine CoreML 文档四角检测与 15 步撤销重做。",
      "categories": [
        "专注管控",
        "体验与动效",
        "AI 与安全",
        "扫描仪 CoreML",
        "更新系统"
      ],
      "highlights": [
        {
          "label": "GitHub / VPN 社区娱乐与软件屏蔽规则库",
          "detail": "专注中心新增 7 套离线规则包（短视频/直播、全球流媒体、社交媒体、游戏平台与客户端、网文漫画、电商购物、资讯摸鱼），并支持一键拉取或粘贴 Clash / Surge / v2fly / AdGuard / Hosts 规则清单，自动保护学习与 AI 白名单域名。"
        },
        {
          "label": "全局 Obsidian Glass 进度胶囊、确认弹窗与右下角局域网快控",
          "detail": "彻底替换全站残留的浏览器原生弹窗，SQLite 迁移与图片备份合并实时展示阶段进度条与失败明细；右下角新增局域网快控胶囊，无需钻设置菜单即可一键启停、扫码与刷新 PIN。"
        },
        {
          "label": "更新系统精排版版本说明 & 防重复下载",
          "detail": "重构远程更新说明渲染器，告别原始 Markdown 文本堆砌；当前已是最新版本时自动展示「已是最新版本」状态徽标，隐藏多余的热更新与 DMG 下载按钮。"
        },
        {
          "label": "AI 快问磨砂玻璃统一 & Qwen3.5 命令权限护栏修复",
          "detail": "彻底清除 AI 悬浮窗内部残留实色黑条；兼容解析本地模型输出的代码块工具调用，使打开悬浮窗等系统命令在 Auto / Review 模式下正确弹出授权确认并生效。"
        },
        {
          "label": "灵动岛歌词匹配与局域网/Android 安全硬化",
          "detail": "修复带中文括号副标题与多歌手斜杠拼接的歌曲歌词无法命中问题；局域网网关新增 PIN 防爆破锁定、一次性扫码令牌与会话持久化，Android 强制公网 HTTPS 并关闭自动备份。"
        },
        {
          "label": "JackYun Scanner CoreML 神经引擎升级与 15 步撤销",
          "detail": "接入 2.4 MB FP16 CoreML DocAligner 文档四角网络（Apple Neural Engine ~3ms/帧），新增 15 步全操作撤销/重做（⌘Z / ⌘⇧Z）、手机扫码连接后自动收起二维码并暂停桌面摄像头，以及 Apple 流体快门飞入动效。"
        }
      ]
    },
    "developer": {
      "title": "focus-blocklist-packs.cjs、PolishedReleaseNotes、desktop-global-feedback.tsx 与安全/歌词/AI 回归修复",
      "summary": "新增 GitHub/VPN 规则解析器与离线包；重构更新卡片渲染与版本防重复下载逻辑；统一 Obsidian Glass 进度中心与 ConfirmDialog；加固 desktop-guard.cjs、lan-host-gateway.cjs 与 Android 网络安全配置；修复 lyrics-api.cjs 副标题/多歌手检索与 agent-harness.cjs 代码块 tool_call 解析。",
      "categories": [
        "Focus",
        "Updater",
        "Security",
        "AI & Lyrics"
      ],
      "changes": {
        "added": [
          "src/focus-blocklist-packs.cjs & src/focus-api.cjs：新增 7 套社区娱乐屏蔽包与通用 Clash/Surge/v2fly/AdGuard/Hosts 解析器及远程拉取接口。",
          "overlays/desktop-global-feedback.tsx & overlays/desktop-topbar-lan-pill.tsx：新增全局 ProgressToast / ConfirmDialog 与右下角局域网快控胶囊。",
          "JackYun-Scanner：新增 CoreMLDocumentDetector.swift（DocAlignerLCNet100.mlmodelc）与 15 步快照撤销/重做栈。"
        ],
        "changed": [
          "overlays/desktop-packages-panel.tsx：新增 PolishedReleaseNotes 排版组件替代 <pre> 原始 Markdown，并仅在存在新版本时显示热更新与 DMG 下载按钮。",
          "overlays/desktop-ai-everywhere.tsx & ai-progress-bar.tsx：全面清除实色黑底块，统一 Obsidian Glass 磨砂质感。",
          "src/lan-host-gateway.cjs & src/desktop-guard.cjs：新增 PIN 输错锁定限流、一次性 qrToken 轮换、会话持久化与严格扩展 Origin/Header 校验。"
        ],
        "fixed": [
          "修复 src/agent-harness.cjs 未解析本地模型输出的代码块 JSON + </tool_call> 导致悬浮窗命令不触发权限确认与不执行的问题。",
          "修复 src/lyrics-api.cjs 对带括号中文副标题及多歌手拼接曲目（如 Where Life Blooms (花与生命之咏)）检索返回 none 的问题。"
        ]
      }
    },
    "breaking": false
  },
  {
    "version": "0.4.6",
    "date": "2026-12-22",
    "channel": "stable",
    "user": {
      "title": "ChatGPT 费曼复习分屏工作台、Obsidian Glass 全站统一、局域网全功能共享主机与 Scanner 全面升级",
      "summary": "本次更新将 AI 主导费曼复习与 ChatGPT 分屏工作台（Companion v2.6.0）彻底打通，全站推进 Obsidian Glass 流体磨砂玻璃视觉统一，上线 Mac 局域网全功能共享主机与扫码随手拍连拍，强化 JackYun Scanner 自动正反纠偏与 AI 自动命名，优化任务工作台按科拆分子任务与 CUE 重练节奏，并全新重构 Obsidian Glass 帮助中心。",
      "categories": [
        "CUE 与学习体验",
        "AI 与插件联动",
        "多端与局域网",
        "扫描与任务",
        "视觉与文档"
      ],
      "highlights": [
        {
          "label": "AI 主导费曼复习 + ChatGPT 分屏工作台（Companion v2.6.0）",
          "detail": "在 ChatGPT 右侧内嵌原生级 JackYun Platform 分屏面板（Alt+J 展开/收起，不遮挡语音与发送按钮）。支持 10 题/批动态节奏发问、语音口述防错词核对、答错细讲、Mark Scheme 采分点实时红绿追踪（全对自动折叠、错漏自动展开）、自动确认防漏评、单题点标签改档、防剧透遮罩与一键打卡保存。"
        },
        {
          "label": "Obsidian Glass 全站视觉统一 & 多模型 AI 工作台",
          "detail": "AI 对话、任务工作台、音乐工作室、更新页与帮助中心全面统一为 Obsidian Glass 磨砂玻璃风格；AI 对话支持按当前调用模型显示对应厂商名称与图标（ChatGPT / DeepSeek / Gemini / Claude / 本地模型）、思考深度调节，以及与 Companion 扩展的对话双向同步。"
        },
        {
          "label": "Mac 局域网全功能共享主机 & 扫码随手拍伴侣",
          "detail": "一键开启局域网共享网关与 6 位 PIN / 二维码免密直连，支持 Bonjour 自动发现与 Android 双模互通；手机与平板扫码进入伴侣页支持连续多页随手拍、平板大屏适配、前端零等待响应，并自动调用 Mac 本地大模型为扫描件智能分类与命名。"
        },
        {
          "label": "JackYun Scanner 4K 扫描全面进化",
          "detail": "新增自动切边、OCR 方向判定与正反自动纠偏、连拍一次拍两页适配、另存为任意本地路径，以及本地 AI 自动识别文档类型（笔记/试卷）与标题命名；iPhone 默认改用 Apple File Scanner 避免误触发提示音。"
        },
        {
          "label": "任务按科拆分子任务 & CUE 重练算法校准",
          "detail": "「课堂笔记整理 & 提炼 CUE 卡片」和「到期 CUE / 错题闭卷复习」严格按单个科目拆分为独立子任务（1 科 = 1 行），自动去重并保留已勾选状态与最新题量；修复 CUE 撤回重评误判与重练过频问题。"
        },
        {
          "label": "全新 Obsidian Glass 帮助中心 & 精致 DMG 安装器",
          "detail": "重写「帮助」页面替代旧版 iframe，提供实时搜索、按模块分栏阅读、快捷键速查与一键跳转各工作台；升级 macOS DMG 安装器背景与排版。"
        }
      ]
    },
    "developer": {
      "title": "Companion v2.6.0 分屏工作台、局域网反向代理网关、任务按科子任务引擎与全新 React 帮助中心",
      "summary": "新增 chatgpt-study-cockpit.js 与 companion-cue-quiz.cjs 费曼闭环；新增 lan-host-gateway.cjs / qr-svg.cjs 局域网共享与扫码能力；重构 learning-db.cjs 滚动合并与按科子任务同步；新增 desktop-help-center.tsx 替换旧 HelpCenter.html iframe。",
      "categories": [
        "Companion",
        "局域网",
        "任务与CUE",
        "UI与文档"
      ],
      "changes": {
        "added": [
          "overlays/companion-extension/chatgpt-study-cockpit.js & src/companion-cue-quiz.cjs：构建 ChatGPT 右侧分屏工作台、AI 主导费曼复习闭环、Mark Scheme 采分点解析（|M+...|M-...）、单题改档与一键打卡保存（/__desktop/v1/companion/cue-direct-rate、finish-session）。",
          "src/lan-host-gateway.cjs & src/qr-svg.cjs：新增局域网全功能共享网关（0.0.0.0:45820 -> 127.0.0.1:45817）、一次性扫码鉴权与设备连接管理。",
          "overlays/desktop-help-center.tsx：全新原生 React Obsidian Glass 帮助中心，覆盖全模块使用指南、快捷键速查、实时搜索与工作台直达链接。"
        ],
        "changed": [
          "src/learning-db.cjs：createManualTasks 与 mergeSimilarTasks 针对 note / cue-review 汇总任务实现按单科拆分与去重（splitSubjectTokens / syncPerSubjectSubtasks），保留 done 状态与最新待复习题量，避免误合并普通自定义任务。",
          "overlays/desktop-cue-practice.ts & website/jackyun-portal/src/lib/learning/cue-practice.ts：校准默认重练间隔与呼吸窗口（jackyun_cue_practice_policy_v4），默认关闭已通过卡片插队。",
          "overlays/companion-extension/content.js & background.js：防剧透遮罩扩展覆盖提示词参考答案区，复用已打开 ChatGPT 标签页并隐藏旧悬浮窗。",
          "overlays/desktop-update-showcase.tsx & scripts/adapt-portal.mjs：接入 Obsidian Glass 视觉与 /help 原生页面替换。"
        ],
        "fixed": [
          "修复 rateCuePractice 撤回后重新评为 stable 仍滞留待重练队列的问题，并补齐 tests/cue-retry-regression.test.mts 7 项回归测试。",
          "修复 /schedule 页面重复渲染 DesktopCueBudgetPanel 与顽固错题 0 次失误文案异常。",
          "修复 ChatGPT 页面 [data-app-shell-frame=\"true\"] 在 100vw 下滑入右侧分屏面板遮挡语音和发送按钮的问题。"
        ]
      }
    },
    "breaking": false
  },
  {
    "version": "0.4.5",
    "date": "2026-12-19",
    "channel": "stable",
    "user": {
      "title": "macOS · Web · Android 三端齐发、独立插件目录与 GitHub 插件直连下载更新系统、全新 README",
      "summary": "JackYun 正式迈入三端时代：除 macOS 桌面端外，新增跨平台 Web 网页版（PWA / Docker / 局域网自托管）与原生 Android 客户端（离线工作台 + 服务器直连双模式）；将 12 款官方插件统一归档至独立 plugins/ 目录并上线 GitHub 插件市场，支持直接从 GitHub 一键下载、SHA-256 校验与批量更新；全面重写 README.md 并升级三端自动发版工作流。",
      "categories": [
        "多端支持",
        "插件生态",
        "文档与发布"
      ],
      "highlights": [
        {
          "label": "Web 网页版（PWA / Docker / 跨平台自托管）",
          "detail": "完整移植核心后端与前端工作台至跨平台浏览器模式，支持局域网与手机直连、可选访问口令保护（JACKYUN_WEB_PASSCODE）、PWA 独立窗口安装以及 Docker Compose 一键部署。"
        },
        {
          "label": "Android 客户端（离线工作台 + 服务器直连双模式）",
          "detail": "全新 Kotlin 原生 Android 应用，内置 Obsidian 暗色毛玻璃离线工作台（CUE 记忆卡、任务、Markdown 笔记、番茄专注与白/粉噪音、AI 对话、GitHub 插件市场、JSON 备份），并支持一键连接局域网或自托管 JackYun Web 服务切换完整版。"
        },
        {
          "label": "独立 plugins/ 目录与 GitHub 插件直连下载/更新系统",
          "detail": "12 款官方插件全部迁入顶级 plugins/ 文件夹并附带统一 registry.json；桌面端、Web 版与 Android 版均可直接从 GitHub 检查更新、下载安装与一键批量更新（优先 Release 归档并校验 SHA-256，自动降级 raw 逐文件校验）。"
        },
        {
          "label": "全新重写 README.md 与三端自动化 CI 发版",
          "detail": "重写 README.md 全面介绍核心功能、三端对比矩阵、下载安装与插件体系；升级 GitHub Actions 工作流，打 tag 后并行构建并发布 macOS DMG、Web tar.gz、Android APK、插件归档与统一 SHA256SUMS.txt。"
        }
      ]
    },
    "developer": {
      "title": "三端架构落地（Web Mode + Android Kotlin 工程）、plugins/ 注册表与 GitHub 插件更新引擎",
      "summary": "扩展 desktop-guard.cjs 支持 JACKYUN_WEB_MODE 与 /__desktop/v1/platform；新增 android/ Gradle 工程与离线 WebApp；新增 scripts/pack-plugins.mjs、src/plugin-registry.cjs 及前端 GitHub 插件市场面板；升级三端并行发布工作流。",
      "categories": [
        "Web版",
        "Android版",
        "插件系统",
        "CI/CD"
      ],
      "changes": {
        "added": [
          "plugins/ 与 scripts/pack-plugins.mjs：统一管理 12 款官方插件源码、manifest.json（含 platforms 与 SHA-256）及 plugins/registry.json。",
          "src/plugin-registry.cjs & src/package-api.cjs：新增 GitHub 插件目录拉取、SemVer 更新检测、Release tar.gz + raw 逐文件 SHA-256 校验安装与一键全部更新接口。",
          "src/web-server.cjs、scripts/build-web.mjs、web/*：新增跨平台 Web 版启动器、PWA Manifest、Dockerfile 与 docker-compose.yml。",
          "android/*：新增完整 Android Kotlin + WebViewAssetLoader 双模式工程与离线移动工作台（CUE / 任务 / 笔记 / 专注 / AI / GitHub 插件）。",
          "tests/plugin-registry.test.mjs & tests/web-edition.test.mjs：补齐 GitHub 插件系统与 Web 版安全认证自动化测试。"
        ],
        "changed": [
          "src/desktop-guard.cjs：支持 JACKYUN_WEB_MODE=1、/__web_login 可选口令保护、/manifest.webmanifest 与 /__desktop/v1/platform 能力探测。",
          "overlays/plugins-page.tsx & scripts/prepare-portal.mjs：新增「GitHub 插件市场」标签页与一键全部更新 UI，打包优先读取 plugins/。",
          "README.md & .github/workflows/release-desktop.yml：全面重写说明文档，升级为 macOS + Web + Android + Plugins 统一发版工作流。"
        ],
        "fixed": [
          "修正 jackyun-scanner 插件清单中的硬编码应用路径为标准 /Applications/JackYun Scanner.app。"
        ]
      }
    },
    "breaking": false
  },
  {
    "version": "0.4.4",
    "date": "2026-12-17",
    "channel": "stable",
    "user": {
      "title": "Google Drive 双向同步增强、桌面音乐工作室与原生插件宿主能力",
      "summary": "完善 Google Drive 双向同步与离线冲突恢复机制，新增桌面音乐工作室界面与原生插件宿主扩展，优化浏览器 Companion 联动体验。",
      "categories": [
        "同步与备份",
        "音乐工作室",
        "插件宿主"
      ],
      "highlights": [
        {
          "label": "Google Drive 双引擎同步增强",
          "detail": "改进云端快照校验与本地变更合并流程，提升多设备数据同步可靠性。"
        },
        {
          "label": "桌面音乐工作室与原生插件宿主",
          "detail": "新增桌面音乐工作室视图与原生插件宿主 API，并完善 PLUGIN_SPEC 规范文档。"
        }
      ]
    },
    "developer": {
      "title": "Google Drive API 增强、原生插件宿主与桌面音乐 UI",
      "summary": "新增 native-plugin-host、desktop-music-studio 与插件规范，优化 Google Drive 同步与 Companion 扩展。",
      "categories": [
        "同步",
        "插件",
        "界面"
      ],
      "changes": {
        "added": [
          "src/native-plugin-host.cjs、overlays/desktop-music-studio.tsx 与 PLUGIN_SPEC.md。"
        ],
        "changed": [
          "src/google-drive-api.cjs 与 overlays/companion-extension/* 联动体验优化。"
        ],
        "fixed": []
      }
    },
    "breaking": false
  },
  {
    "version": "0.4.3",
    "date": "2026-12-15",
    "channel": "stable",
    "user": {
      "title": "滴答清单级任务提醒、CUE 极速答题与纯黑夜间模式、本地小模型 JSON 稳定化、macOS 原生权限与端口冗余",
      "summary": "为任务工作台加入开始/结束时间、位置与 macOS 原生到点提醒，彻底根治 CUE 答题卡输入卡顿与单轮防误判逻辑，解决本地 4B/8B 小模型 JSON 报错与网易云歌词未命中问题，新增 macOS 原生系统权限授权、三层端口冗余自动切换、灵动岛幽灵穿透模式，并将安装包体积再减重 53 MB。",
      "categories": [
        "任务与提醒",
        "CUE 与学习体验",
        "本地 AI 与插件",
        "macOS 原生体验"
      ],
      "highlights": [
        {
          "label": "任务工作台：滴答清单级时间段、位置与到点提醒",
          "detail": "支持一句话自然语言录入（如「15:30 见物理老师 位置 办公室302 提前15分钟提醒 !1」）或面板点选开始/结束时刻、地点与提前提醒，到点同时触发顶部悬浮窗提醒与 macOS 系统通知。"
        },
        {
          "label": "CUE 答题卡零卡顿输入、OLED 纯黑夜间模式与单轮可重选",
          "detail": "彻底隔离答题卡输入框与 1 秒专注计时器，消除打字卡顿；新增纯黑夜间模式（20:00–06:30 自动开启）、高频按钮外置顶栏、本轮判定误点可「重新选择」，并修复按 1–4 判定时卡片偶发消失与 FSRS 状态保护。"
        },
        {
          "label": "本地小模型 JSON 稳定化与 Companion v2.5.6",
          "detail": "结构化 JSON 请求自动关闭重复惩罚并启用 LM Studio / Ollama 原生 json_schema 约束解码，大幅提升 4B/8B 小模型批改成功率；ChatGPT 伴侣升级至 v2.5.6，改用右上角轻量悬浮胶囊与二次确认发送。"
        },
        {
          "label": "macOS 原生系统权限授权、三层端口冗余与灵动岛幽灵模式",
          "detail": "支持通过 macOS 原生 TCC 弹窗主动请求通知、麦克风、辅助功能与自动化权限（设置 → 高级一键触发）；端口 45817 被占时自动回收残留进程并支持 45818–45835 / 系统随机端口三层冗余启动；灵动岛新增 ⌘⇧G 幽灵穿透模式与网易云/LRCLIB 双源歌词修复。"
        },
        {
          "label": "安装包减重 53 MB 与 GitHub Actions 自动发版",
          "detail": "打包自动剔除内置 node_modules 中的类型声明、SourceMap 与测试文档，进一步压缩 .dmg 安装包体积，并补齐 macOS arm64 自动发版工作流。"
        }
      ]
    },
    "developer": {
      "title": "CUE 答题卡组件隔离、结构化 JSON 零惩罚约束解码、原生 macOS TCC FFI 与端口三层兜底",
      "summary": "重构 CUE 答题卡输入状态与学习页计时器隔离渲染，修复本地小模型 repeat_penalty 破坏 JSON 语法的根因，新增 Rust 原生 TCC 权限调用、三层端口冗余和 prepare-portal.mjs 产物瘦身。",
      "categories": [
        "CUE与答题卡",
        "任务工作台",
        "本地AI",
        "macOS原生",
        "工程构建"
      ],
      "changes": {
        "added": [
          "src/task-smart-parser.cjs、src/learning-db.cjs、src/alerts-api.cjs & overlays/desktop-tasks-*.tsx：补齐 location、reminderMinutesBefore、reminderAt 全链路持久化、自然语言解析与浮窗 + macOS 原生通知。",
          "src-tauri/src/main.rs & Info.plist：新增 UNUserNotificationCenter / AVCaptureDevice / AXIsProcessTrustedWithOptions / System Events 原生权限 FFI，新增 45817 自动回收 + 45818–45835 + 127.0.0.1:0 三层端口冗余与 CoreGraphics Ghost Mode。",
          ".github/workflows/release-desktop.yml：新增 macOS arm64 自动化发布工作流。"
        ],
        "changed": [
          "overlays/desktop-cue-answer-card.tsx & schedule-control.tsx：拆出 React.memo 隔离输入组件 AnswerDraftComposer 与独立计时徽章 CueFocusTimerBadge，消除按键与 1s 计时触发的 KaTeX 整页重渲染。",
          "overlays/desktop-tasks-shared.ts & scripts/prepare-portal.mjs：抽离任务工作台公共类型与工具函数，并过滤内置 node_modules 开发文件瘦身 53 MB。"
        ],
        "fixed": [
          "src/desktop-ai-local.cjs & ai-json.ts：结构化 JSON 请求自动置零重复惩罚并透传 json_schema（400 自动降级重试），增强 <think> 剥离与多候选 JSON 修复。",
          "src/lyrics-api.cjs & overlays/desktop-tasks-quick-add.tsx：升级网易云三级搜索 + LRCLIB 模糊时长匹配，并修复任务快捷添加 sqlCall HTTP 200 误判报错。"
        ]
      }
    },
    "breaking": false
  },
  {
    "version": "0.4.2",
    "date": "2026-12-14",
    "channel": "stable",
    "user": {
      "title": "应用内一键原子自更新、精美 macOS 安装器、任务工作台与可靠性全面加固",
      "summary": "补齐桌面端 .app 应用内原子自更新与启动失败自动回退，全面升级 macOS Retina DMG 安装引导，补齐任务工作台、整卷考试计时、全站中英双语语言包与四项核心数据可靠性修复，并统一桌面端、Portal 与 Companion v2.5.0 版本体系。",
      "categories": [
        "客户端更新",
        "任务与考试",
        "界面与多语言",
        "安全与稳定性"
      ],
      "highlights": [
        {
          "label": "一键原子自更新（失败自动回退）",
          "detail": "检查更新时自动绑定线上 SHA256SUMS.txt 校验值，支持在客户端内一键原子替换 .app 并重启；若新版启动异常，25 秒健康检查后自动回退到上一可用版本，不再需要每次手动下载 DMG。"
        },
        {
          "label": "全新 Retina DMG 安装器与非开发者引导",
          "detail": "macOS 安装镜像自带高清视觉拖拽引导与右下角「首次无法打开修复.command」，双击即可一键放行并启动，同时镜像体积压缩至 110 MB。"
        },
        {
          "label": "任务工作台智能解析与整卷考试计时器",
          "detail": "支持自然语言快速录入任务（时长、套数、优先级与课程自动识别）与多行批量添加，隔离输入框状态消除打字卡顿；新增整卷考试计时器与动态建议配时保护。"
        },
        {
          "label": "全站中英双语语言包与首次打开向导",
          "detail": "补齐全部 72 条静态中文界面英文译文，首次打开支持语言选择与中英文服务条款，并内置微软 Edge Neural TTS 自然人声朗读。"
        },
        {
          "label": "四项数据可靠性与安全加固",
          "detail": "修复退出时 sendBeacon 未确认草稿恢复、SQLite 同步版本冲突保护、Companion 原图按内容 SHA-256 精确补传与非严格考试超时封顶；收紧 Tauri CSP 白名单并统一 Companion v2.5.0 版本口径。"
        }
      ]
    },
    "developer": {
      "title": "全链路原子 .app 自更新、版本体系对齐、组件性能优化与 CSP 安全收紧",
      "summary": "实现 SHA256SUMS.txt 自动校验绑定与 macOS .app 同盘原子替换/健康检查回退，将 Portal 热更新包版本号与桌面版本联动（3.86.2-desktop.0.4.2），统一 Companion v2.5.0 发布清单，拆分高危超大组件并收紧 Tauri CSP 策略。",
      "categories": [
        "更新与发布",
        "架构与性能",
        "数据可靠性",
        "安全与测试"
      ],
      "changes": {
        "added": [
          "src/remote-updater.cjs 与 src/package-api.cjs 新增 parseSha256Sums、SHA256SUMS.txt 自动绑定与 stageAndApplyCoreAppUpdate（action: 'core-self-update'），支持 .app.tar.gz 同盘兄弟目录原子交换、/api/health 启动健康检查与失败自动回退。",
          "新增 scripts/build-dmg.mjs（npm run pack:dmg）生成 1320×880 Retina 背景、Finder 自动精排与「首次无法打开修复.command」，新增 scripts/pack-companion.mjs（npm run pack:companion）与 scripts/run-e2e.mjs（npm run test:e2e）。",
          "新增 overlays/desktop-tasks-quick-add.tsx（React.memo 独立任务快速添加）、overlays/desktop-ai-workspace-utils.tsx、overlays/companion-extension/vpn-diagnostics.mjs（从 background.js 拆出 733 行 VPN 诊断引擎）、overlays/desktop-exam-timer.tsx 与 src/tts-api.cjs（Edge Neural TTS 后端代理）。",
          "新增 tests/atomic-updater.test.mjs 与 tests/adblock-engine.test.mjs 单元测试。"
        ],
        "changed": [
          "scripts/pack-portal.mjs、src/package-store.cjs 与 src/remote-updater.cjs 支持带桌面后缀的 Portal 版本号（3.86.2-desktop.0.4.2），彻底避免 overlays 改动与基线版本号冲突。",
          "scripts/pack-companion.mjs 将 companion-release.json 主 version 统一为 2.5.0（status: 'published'），消除 1.1.0 / 2.5.0 双版本口径混杂。",
          "scripts/prepare-portal.mjs 打包桌面端内置 public/downloads/ 时仅保留当前最新 Companion ZIP 与清单，内置下载目录由 12 MB 瘦身至 187 KB。",
          "src-tauri/tauri.conf.json 将 security.csp 从 null 收紧为显式白名单策略（锁定 127.0.0.1:45817、Tauri IPC/Asset、Whisper WASM Worker 及 object-src 'none'）。"
        ],
        "fixed": [
          "修复退出时 sendBeacon 未确认即标记同步（desktop-schedule-sql-bridge.ts）、HTTP sync 未带 expectedSourceHash 覆盖（learning-db.cjs / sql-api.cjs）、Companion 原图误判跳过（cue-image-store.cjs / desktop-inbox-page.tsx）及非严格考试超时总时长溢出（desktop-practice-timer.js）。",
          "修复 4 项单测回归：companion-inbox.test.mjs 与 companion-seiue-bridge.test.mjs 多行 ESM import / 多监听器兼容、desktop-i18n-pack.json 补齐 72 条英文译文、desktop-legacy-theme.js 默认浅色回退。"
        ]
      }
    },
    "breaking": false
  },
  {
    "version": "0.4.1",
    "date": "2026-12-14",
    "channel": "stable",
    "user": {
      "title": "批量/AI 导入 CUE 配图、智能分级语音识别与 AI 工作台全面升级",
      "summary": "告别一张张手动给 CUE 传图，新增按编号秒配与 AI 识图批量导入；语音识别自动按场景和电脑性能匹配最佳档位，并同步升级 AI 工作台与浏览器伴侣。",
      "categories": [
        "CUE 学习",
        "语音与朗读",
        "AI 工作台",
        "浏览器联动"
      ],
      "highlights": [
        {
          "label": "批量 / AI 智能导入 CUE 配图",
          "detail": "在 CUE 管理中支持一键复制编号对照表，按编号命名的图片拖入或粘贴即自动归位；未命名的图片可一键交给 AI 识图匹配，确认后批量写入。"
        },
        {
          "label": "智能分级语音识别，速度与准确兼得",
          "detail": "默认开启智能分级：日常悬浮快问和对话用轻量快速档，CUE 口述作答与语音陪练自动切到高精度档，中英混说与专业术语更准且不再抽搐刷屏。"
        },
        {
          "label": "AI 工作台新增画布、长期记忆与多模型竞技场",
          "detail": "新增独立画布编辑、个人知识库问答、长期记忆管理、角色预设市场、实时语音通话与多模型同题对比。"
        },
        {
          "label": "CUE 复习节奏更轻快、动画更精致",
          "detail": "间隔重练以本地规则优先、仅在遇到瓶颈时按需请求 AI，右上角直接显示距离自动重练的剩余题数，同时优化了卡片特效与桌面性能占用。"
        },
        {
          "label": "JackYun Companion 伴侣全面去云端化",
          "detail": "浏览器插件升级至 2.5.0，内置多源开源规则净网引擎与“在此网站暂停一次”会话放行，所有 AI 快问、网页剪藏与专注拦截均直连本机桌面端，不再误跳转外部网站。"
        }
      ]
    },
    "developer": {
      "title": "CUE 批量/AI 配图导入、智能分级 Whisper 路由与 AI 套件升级",
      "summary": "新增桌面端批量编号与 AI 识图 CUE 图片导入器，建立按硬件与场景自动分级的本地 Whisper 路由及内存释放机制，并整合 AI 工作台套件与 Companion v2.5.0 本地互通。",
      "categories": [
        "AI 与学习",
        "语音与转写",
        "专注与扩展",
        "文档与工程"
      ],
      "changes": {
        "added": [
          "新增 overlays/desktop-cue-batch-images.tsx 批量/AI 识图配图导入器：支持学科/单元筛选、1-based 编号对照表一键复制、按文件名编号/CUE ID/关键词零 AI 成本自动归类，以及按需调用视觉/文本大模型批量匹配并写入 POST /__desktop/v1/cue-images。",
          "overlays/desktop-local-whisper-stt.ts 新增 onnx-community/whisper-large-v3-turbo 与 whisper-medium，并实现按设备核心数/内存与场景（fast / accurate）自动路由的 resolveSmartWhisperModel 与全局持久化（jackyun_whisper_model，默认 auto）。",
          "AI 工作台整合画布（desktop-ai-canvas.tsx）、知识库 RAG / 角色市场 / 实时语音（desktop-ai-chatgpt-suite.tsx）、长期记忆与多模型竞技场（desktop-ai-power-tools.tsx、src/ai-memory-store.cjs、src/ai-persona-store.cjs）。"
        ],
        "changed": [
          "overlays/desktop-ai-everywhere.tsx 与 overlays/desktop-ai-workspace.tsx 接入 fast 语音档位；overlays/desktop-cue-answer-card.tsx 与 overlays/desktop-cue-ai-coach.tsx 接入 accurate 语音档位，并统一同步全局模型选择器。",
          "src/stt-api.cjs 将模型代理缓存上限 MAX_CACHE_FILE_BYTES 提升至 1.5 GB（支持 large-v3-turbo / medium），并将本机 mlx_whisper CLI 默认模型升级为 mlx-community/whisper-large-v3-turbo（附加 --temperature 0）。",
          "overlays/desktop-whisper-stt.worker.ts 对 heavy 模型（large/medium）启用 { encoder_model: 'q8', decoder_model_merged: 'q4' } 量化，并在切换模型前自动 dispose() 旧 pipeline 释放内存。",
          "JackYun Companion 升级至 v2.5.0，内置多源开源净网规则与会话级临时暂停，全面直连 127.0.0.1:45817 桌面端服务，强化专注网页拦截、笔记剪藏与悬浮 AI 快问联动。"
        ],
        "fixed": [
          "修复 overlays/desktop-cue-ai-coach.tsx 旧版默认强制 zh-CN 导致英文口述触发中文复读幻觉的问题，迁移至 jackyun_cue_stt_config_v3 并默认 auto，同时补充静音过滤、峰值归一化与防循环清洗。",
          "修复 overlays/desktop-ai-power-tools.tsx 中 readAiStream 回调签名不匹配导致的 TypeScript 编译错误。",
          "更新 README.md、PROGRESS.md、docs/architecture.md 与双轨版本日志以对齐 v0.4.1 现状。"
        ]
      }
    },
    "breaking": false
  },
  {
    "version": "0.4.0",
    "date": "2026-12-12",
    "channel": "stable",
    "user": {
      "title": "语音更准更快、界面更清爽，复习节奏更懂你",
      "summary": "这次更新重点打磨了语音复习与界面观感，修复了说英文乱复读和朗读音色异常，并整理了全新的版本更新记录。",
      "categories": [
        "语音与朗读",
        "AI 复习",
        "界面与体验",
        "浏览器联动"
      ],
      "highlights": [
        {
          "label": "语音转写更快，不再乱复读",
          "detail": "说英文时不再出现莫名其妙的重复文字，识别速度明显变快，转写过程中还能实时看到进度百分比，随时可以取消。"
        },
        {
          "label": "AI 语音与答题界面更耐看",
          "detail": "去掉了 Qalica / CUE 语音陪练里大面积刺眼的蓝色，统一换成了更简洁、不抢注意力的配色。"
        },
        {
          "label": "朗读恢复微软高质量神经语音",
          "detail": "修复了装了 Edge 却还是默认机械女声的问题，现在会正确使用晓晓、云希、Aria 等自然人声朗读。"
        },
        {
          "label": "间隔重练更聪明，决策一眼可见",
          "detail": "AI 会根据你的掌握情况动态调整每次重练的题量和间隔，右上角新增小巧提示，随时能看到 AI 为什么这样安排。"
        },
        {
          "label": "防休眠改为默认关闭",
          "detail": "不再在后台自动开启防休眠，减少无谓耗电；需要时仍可随时手动打开。"
        },
        {
          "label": "浏览器插件与桌面端真正互通",
          "detail": "保留好用的网站拦截与白名单功能，并与桌面端专注状态联动；登录凭证过期时也会自动协助续期。"
        },
        {
          "label": "悬浮窗呼出更稳定",
          "detail": "修复了让 AI 打开课表灵动岛等悬浮窗时提示成功却没弹出的问题。"
        }
      ]
    },
    "developer": {
      "title": "统一双轨版本管理体系、Whisper 防幻觉管线与 AI 自适应重练",
      "summary": "建立 releases.json 单一真源与用户/开发者双轨日志自动生成，重构 Whisper Worker 解码与分段进度管线，接入 CUE AI 自适应调度与 Companion 本地联动。",
      "categories": [
        "版本与工程",
        "AI 与学习",
        "语音与转写",
        "专注与扩展"
      ],
      "changes": {
        "added": [
          "建立单一真源版本管理体系（releases.json v2 + scripts/release-manager.mjs），一键同步 package.json、src-tauri/tauri.conf.json、src-tauri/Cargo.toml、RELEASE_NOTES.md（用户版）、CHANGELOG.md（开发者版）、docs/releases/INDEX.md 与 overlays/desktop-releases.generated.ts。",
          "新增 GET /__desktop/v1/releases 本地接口，/update 页面支持“更新亮点（用户版）/ 开发者日志 / 网页端基线”三视图切换。",
          "CUE 间隔重练接入 LLM 自适应调度（cue-practice.ts / cue-practice-ai.ts / cue-practice-controls.tsx），并在学习页右上角渲染紧凑 AI 决策胶囊。",
          "本地 Whisper Worker 新增 18 秒分段处理（1.5s overlap）与 400ms 实时进度心跳，前端接入进度条与 AbortController 取消。",
          "新增 docs/version-management.md 版本管理规范文档与 tests/release-manager.test.mjs 回归测试。"
        ],
        "changed": [
          "重构 cue-answer-card.tsx、cue-ai-coach.tsx 与 schedule-control.tsx 语音入口视觉，移除高饱和 --brand 蓝底，统一中性黑白灰层级。",
          "内置 Whisper 默认模型由 whisper-small 切换为 onnx-community/whisper-base，STT 配置升级至 jackyun_cue_stt_config_v3，默认语言改为 auto。",
          "src/focus-db.cjs 将 auto_keep_awake 默认值改为 0，并新增 PRAGMA user_version < 2 一次性迁移关闭历史默认开启状态；focus/page.tsx 首次引导同步关闭。",
          "JackYun Companion 扩展去除冗余云端强依赖，新增本地 Token 过期自动续期桥接与专注网站拦截联动。"
        ],
        "fixed": [
          "修复本地 Whisper 英文口语被强行按中文解码引发的自回归复读幻觉，加入 RMS 静音裁剪、anti-hallucination 解码参数（condition_on_prev_tokens: false、no_repeat_ngram_size: 4、repetition_penalty: 1.15 等）与 n-gram 复读截断器；src/stt-api.cjs 同步增加 --condition-on-previous-text False。",
          "修复桌面端 Edge Neural TTS 直连回退为系统默认语音的问题。",
          "修复 Agent 调用 open_floating_window 缺少 preset 参数校验与窗口唤起失效问题。",
          "修复 src-tauri/Cargo.toml 与 src/desktop-guard.cjs 中残留的 0.2.0 硬编码版本号漂移。"
        ]
      }
    },
    "breaking": false
  },
  {
    "version": "0.3.10",
    "date": "2026-12-10",
    "channel": "stable",
    "user": {
      "title": "本地 AI 工作台、课表自动同步与灵动岛悬浮窗",
      "summary": "把日常学习最常用的 AI 助手、课表提醒、专注控制和笔记库整合进桌面端，断网也能顺畅使用。",
      "categories": [
        "AI 复习",
        "课表与专注",
        "界面与体验"
      ],
      "highlights": [
        {
          "label": "独立本地 AI 与个人知识库",
          "detail": "不用登录云端就能直接连接本机大模型，支持导入学习资料建立个人知识库，随时按快捷键呼出 AI 快问窗。"
        },
        {
          "label": "课表自动同步与变动提醒",
          "detail": "接入 SEIUE 课表后自动同步课程与作业截止时间，遇到换课、换教室或换老师会自动提醒。"
        },
        {
          "label": "课表灵动岛与专注中心",
          "detail": "新增顶部课表灵动岛、专注守护悬浮窗、本地笔记库和任务工作台，上课和自习一目了然。"
        },
        {
          "label": "更新后一次重启即生效",
          "detail": "清理了桌面端残留的旧网页缓存，升级版本后不再出现旧界面卡住或白屏报错。"
        }
      ]
    },
    "developer": {
      "title": "本地 AI 工具链、SEIUE 课表同步与专注中心升级",
      "summary": "完善本地多模型路由、Agent 工具微内核、SEIUE 课表自动同步与多预设原生悬浮窗。",
      "categories": [
        "AI 与学习",
        "专注与扩展",
        "稳定性"
      ],
      "changes": {
        "added": [
          "内置本地 AI 工作台、知识库（kb-store.cjs）、MCP 工具管理（mcp-manager.cjs）与 Skills 扩展存储。",
          "新增课表与专注中心（/focus）、本地笔记库（/notes）、任务工作台（/study/tasks）及多预设原生悬浮窗（/float/*）。",
          "新增 SEIUE 课表自动同步守护进程（seiue-api.cjs）与调课/换教室/换老师变动检测。"
        ],
        "changed": [
          "精简桌面端设置页分类，隐藏纯网页端菜单，补齐中英双语离线语言包与深邃黑曜石默认主题。",
          "禁用桌面端旧版 PWA Service Worker 缓存，并对非静态路由注入 Cache-Control: no-store。"
        ],
        "fixed": [
          "消除离线模式下 /studio、/beta 等路由的云端登录重定向陷阱，补齐 WKWebView ChunkLoadError 自动重载恢复。"
        ]
      }
    },
    "breaking": false
  },
  {
    "version": "0.3.0",
    "date": "2026-12-06",
    "channel": "stable",
    "user": {
      "title": "本机数据库存储、插件中心与局域网协同",
      "summary": "学习记录正式落盘到本机数据库，不用担心浏览器清缓存丢数据，同时上线轻量插件与局域网传文件。",
      "categories": [
        "数据安全",
        "扩展与工具",
        "界面与体验"
      ],
      "highlights": [
        {
          "label": "学习数据存本机，更稳更安全",
          "detail": "CUE 卡片与复习记录支持直接存入本机数据库，并可一键全量备份与恢复。"
        },
        {
          "label": "全新插件中心",
          "detail": "内置番茄专注、防休眠、本地模型工作室、局域网同步听歌等实用小工具，按需开启。"
        },
        {
          "label": "局域网互传更方便",
          "detail": "同一局域网下的设备可以直接发现并同步内容，无需经过云端中转。"
        }
      ]
    },
    "developer": {
      "title": "SQLite 主源桥接、沙箱插件平台与局域网协同",
      "summary": "完成 learning.sqlite 双向主源桥接、空源沙箱插件运行时（SDK v1.3.0）与零发现局域网协同主机。",
      "categories": [
        "架构与数据",
        "专注与扩展",
        "稳定性"
      ],
      "changes": {
        "added": [
          "实现 /schedule CUE 页面与 learning.sqlite 的双向主源桥接（desktop-schedule-sql-bridge.ts）及一体化备份恢复。",
          "内置开放插件平台与空源沙箱隔离运行时（禁用 allow-same-origin，postMessage 能力桥接），附带 4 个示例插件。",
          "新增多语言 Sidecar 运行时（sidecar-runtime.cjs）、零 CORS 本地 AI 桥接与 LocalDrop 局域网协同。"
        ],
        "changed": [
          "将桌面端首页工作台升级为 Obsidian Bento 布局，并集成应用包内建插件启动同步。"
        ],
        "fixed": [
          "修复 SQLite 退出刷盘、tar.gz 验签解包防 Zip-Slip 校验与 Dashboard 宽屏栅格挤压问题。"
        ]
      }
    },
    "breaking": false
  },
  {
    "version": "0.2.0",
    "date": "2026-12-05",
    "channel": "beta",
    "user": {
      "title": "JackYun Desktop 首个桌面版",
      "summary": "将 JackYun 学习工作台带到 macOS 桌面，启动更快、离线可用，不再受浏览器标签页限制。",
      "categories": [
        "基础体验"
      ],
      "highlights": [
        {
          "label": "原生 macOS 桌面应用",
          "detail": "独立桌面窗口运行，支持本地离线打开学习工作台，摆脱浏览器内存占用与多标签干扰。"
        },
        {
          "label": "安全的扩展更新与一键回退",
          "detail": "安装界面包或模块前会自动校验完整性与签名，遇到异常可随时一键退回上一版本。"
        }
      ]
    },
    "developer": {
      "title": "JackYun Desktop 初始桌面底座",
      "summary": "基于 Tauri 2（macOS Apple Silicon）与独立 Node 运行时封装 JackYun Portal，建立本地优先桌面架构。",
      "categories": [
        "架构与数据"
      ],
      "changes": {
        "added": [
          "搭建 Tauri 2 macOS 桌面外壳、本地会话鉴权守卫（desktop-guard.cjs）与独立 Next.js Portal 打包管线。",
          "实现 Ed25519 软件包验签策略、SHA-256 完整性校验与版本一键回滚机制（package-store.cjs）。"
        ],
        "changed": [],
        "fixed": []
      }
    },
    "breaking": false
  }
];
