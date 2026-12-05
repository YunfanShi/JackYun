# JackYun 桌面平台可行性验证报告

- **验证日期**：2026-12-05
- **桌面核心版本**：`0.1.0`（Tauri 2 + macOS Apple Silicon ARM64）
- **上游网站固定提交**：`6e8ed228b4d3cb782340ba13a55a86763af019ac`（`jackyun-portal` v3.86.2）
- **运行环境**：独立 macOS ARM64 Node.js `v22.23.5`（含内置 `node:sqlite`）+ Next.js `16.3.8` standalone

---

## 1. 网站依赖盘点与适配边界

| 分类 | 页面 / 模块 | 核心依赖 | 桌面端当前状态 | 归类 |
|---|---|---|---|---|
| **导航与框架** | `/dashboard`、侧边栏、顶栏、设置页 `/settings` | Next.js App Router + `src/proxy.ts` + 浏览器存储 | 无需登录直接进入，本机独立 Node 服务运行 | **可直接运行 / 已适配** |
| **CUE 学习与图片** | `/schedule`（CUE 学习与复习）、设置页图片备份 | `workspaceStorage` + 桌面 SQLite（`cue-images.sqlite`） | 支持文件选择与剪贴板粘贴 PNG/JPEG/WebP、独立持久化与事务级备份合并（上限 64 MB） | **已适配** |
| **学习数据管理** | 设置页“学习数据库快照” | `workspaceStorage` + 桌面 SQLite（`workspace.sqlite`） | 支持手动保存原格式快照并按学科索引 CUE（单次上限 8 MB）；保留原 AI JSON 导入导出流程 | **已适配（非破坏性过渡）** |
| **软件安装与独立更新** | 设置页“软件安装与独立更新”、`/__desktop/packages` | `package-store.cjs` + `portal-control.cjs` + Tauri 进程监督 | 支持受信任本地包安装、启用/停用、回退、卸载；`jackyun-portal` 热重启刷新窗口、启动失败自动回退，不覆盖用户数据 | **已实现（本地包阶段）** |
| **时间与本地工具** | `/pomodoro`、`/time-management`、`/md2word`、`/tools`、`/countdown`、`/examcountdown` | 客户端状态 / 浏览器存储 | 断网可直接运行 | **可直接运行** |
| **旧版静态嵌入页** | `/goal`、`/study`、`/study-guide`、`/vocab`、`/poem`、`/relax`、`/control`、`/answer-sheet`、`/mock-portal`、`/timetable-hub`、`/update`、`/help` | `LegacyFrame` + `public/*.html` + `localStorage` | 本地页面可加载；涉及云同步或 AI 请求的功能需联网 | **部分可用（云同步/AI 需联网）** |
| **账号与云同步** | `/login`、`/auth/callback`、`/api/sync/*`、`/api/legacy-sync`、`src/actions/vocab.ts`、`src/actions/export.ts` | Supabase Auth + PostgreSQL + RLS | 预览版使用占位地址 `https://offline.invalid`，云端读写不可用 | **需适配 / 必须联网** |
| **AI 与写作/刷题辅助** | `/ai`、`/api/llm-proxy`、`/quiz`（AI 拆题/批改）、`/ielts-writing`（AI 诊断）、`/studio` | 外部 LLM API / Supabase 加密配置 | 必须联网并配置真实服务 | **必须联网** |
| **第三方媒体与集成** | `/music`、`/music-sync`、`/bilibili-sync`、`/api/bilibili-proxy`、`/api/integrations/dida365/*`、`/api/integrations/seiue/*` | 网易云 / B站 / 滴答清单 / 希悦外部服务 | 必须联网 | **必须联网** |
| **管理后台与多设备实时协同** | `/admin/*`、`/answer-sheet-sync`、`/api/watch/v1/*`、`/api/companion/*` | Supabase 管理员鉴权 + 云端实时通道 | 必须联网 | **必须联网** |

---

## 2. 尚未离线可用的功能清单

1. **云端账号体系与数据导出**：Supabase OAuth/邮箱登录、跨设备云同步（`/api/sync/v2`–`v5`）、依赖云端会话的 `src/actions/vocab.ts` 与 `src/actions/export.ts`。
2. **AI 推理与生成**：`/api/llm-proxy`、AI 助手对话、QuizWise AI 拆题/批改、雅思写作 AI 诊断、BETA 网站工作室 `/studio`。
3. **外部媒体与第三方同步**：网易云音乐流媒体、B站视频代理、滴答清单与希悦集成、多设备同步答题卡/音乐。
4. **学习主数据完全迁入 SQLite**：目前学习数据主存储仍为浏览器端 `localStorage` / IndexedDB，SQLite 仅作为非破坏性快照与 CUE 索引层；完全切换为 SQLite 主库留待下一阶段校验。
5. **远程分发与签名**：GitHub Release 远程下载、差量更新、安装包数字签名验证及 macOS 公证 DMG。

---

## 3. 体积与构建实测指标

| 项目 | 实测结果 | 说明 |
|---|---|---|
| `JackYun Desktop.app` 整包体积 | **202.01 MiB**（磁盘占用 `210 MB`） | Apple Silicon ARM64 独立应用包，无 Homebrew 动态库依赖 |
| 内置 Node.js 运行时 (`resources/runtime`) | **108 MB** | 独立 macOS ARM64 Node `v22.23.5` 二进制 |
| 内置网页服务 (`resources/portal`) | **91 MB** | Next.js `16.3.8` standalone + `.next/static` + `public` + 桌面守卫与 SQLite 模块 |
| 独立网页更新包 (`dist-packages/jackyun-portal-3.86.2`) | **100 MB**（2,959 个文件） | 含 SHA-256 `manifest.json`，不含 `.env*`，可脱离 `.app` 单独更新 |
| Next.js 生产构建耗时 | **12.1 s**（编译 9.6 s + TypeScript 检查 2.5 s） | 100/100 静态页生成通过，零类型错误 |
| Tauri Release 编译与打包耗时 | **12.05 s** | `cargo` 离线编译通过，零新增 Rust 第三方依赖 |

---

## 4. 验证标准核对与测试结果

| 验证项 | 测试覆盖 | 结果 |
|---|---|---|
| **本地服务会话保护** | `tests/desktop-guard.test.mjs`：无会话返回 403、错误 Host/Origin/重复 Cookie 拒绝、有效 bootstrap Cookie 放行 | 通过 |
| **CUE 图片持久化与事务恢复** | `tests/cue-images.test.mjs` + `tests/cue-images.browser.cjs`：文件选择与剪贴板粘贴写入 SQLite、重启保留、合并去重、损坏备份回滚 | 通过 |
| **学习数据库快照与 JSON 兼容** | `tests/workspace-store.test.mjs`：保存原格式快照、按学科索引 CUE、保留原 AI JSON 流程 | 通过 |
| **本地示例软件包生命周期** | `tests/package-store.test.mjs`：安装、列表、启用/停用、更新、回退、卸载；拒绝损坏文件、路径穿越及不兼容桌面版本；卸载不触碰用户 SQLite 数据 | 通过 |
| **网页包独立更新、热重启与自动回退** | `tests/package-store.test.mjs` + `tests/desktop-guard.test.mjs` + `src-tauri/src/main.rs`：`pack:portal` 打包、`/__desktop/packages` 安装与 `JACKYUN_DESKTOP_RESTART_PORTAL` 信号、Tauri 进程监督无感重启本地服务并刷新窗口、启动失败自动调用 `portal-control.cjs rollback` 回退 | 通过 |

---

## 5. 结论与后续建议

- **可行性结论**：基于 Tauri 2 + 内置独立 Node + Next.js standalone 的桌面壳方案可行。在不重写现有网站的前提下，成功实现了零登录离线启动、SQLite 本地扩展能力（CUE 图片与学习快照）以及网页包独立热更新与故障自动回退。
- **下一阶段优先级**：
  1. 在真机双击运行 `JackYun Desktop.app` 做断网端到端体验验收，并补充真实本地更新包的冷/热切换耗时日志。
  2. 为软件包清单接入签名验证（如 Ed25519）与 GitHub Releases 远程检查下载。
  3. 逐步将 `workspaceStorage` 主数据迁入 SQLite 并提供可逆迁移向导。
