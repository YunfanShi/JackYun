# JackYun Desktop

JackYun 的独立 Mac 桌面项目。当前是开发预览版，不应存放敏感数据，也不代表所有网站功能已经离线可用。

网站源代码单独管理，版本固定在 [website-version.json](website-version.json)。当前固定的 GitHub `main` 提交为 `6e8ed228b4d3cb782340ba13a55a86763af019ac`（3.86.2）。`website/` 和 `dist-packages/` 是被 Git 忽略的本地构建副本，不会提交到本仓库。桌面设置适配存放在 `overlays/` 和 `scripts/adapt-portal.mjs`，不会修改上游仓库。

## 构建预览版

需要 Apple 芯片 Mac、Xcode 命令行工具、Rust、Node 22+，以及可以独立运行的 macOS ARM64 Node 可执行文件。Homebrew Node 通常依赖其他动态库，不能直接随应用分发。

```sh
npm ci
npm run fetch:portal
npm ci --prefix website/jackyun-portal
npm run build:portal
JACKYUN_NODE_BINARY=/path/to/official/node/bin/node npm run prepare:portal
npm run dev
```

打包独立本地网页更新包（输出到 `dist-packages/jackyun-portal-<version>`）：

```sh
npm run pack:portal
```

`build:portal` 默认使用无效的云端占位地址进行预览，不会连接真实 Supabase；不能由此推断网站的云端功能或 AI 已经可用。`.env` 文件不会被准备脚本或打包脚本复制；公开的 Next.js 环境变量可能被编译进客户端，不得放入私密密钥。

## 当前状态

* 桌面进程启动本地 Next.js 服务器，网页的原有服务端功能得以保留；设置的“关于”页面有桌面版信息与管理面板。
* **软件安装与独立更新**：`src/package-store.cjs`、`src/package-api.cjs`、`src/portal-control.cjs` 与设置页“软件安装与独立更新”面板已打通，支持从受信任的本地目录安装、启用/停用、更新、回退与卸载软件包，校验 SHA-256 与桌面核心版本兼容性。`jackyun-portal` 网页包更新后可仅重启本地网页服务并自动刷新窗口（桌面窗口保持运行，不覆盖用户数据），启动失败时自动回退到上一版本或内置版本。远程下载与签名验证仍为后续工作，请勿安装不受信任的包。
* **CUE 图片本地存储**：CUE 学习界面支持选择或粘贴图片，图片以 SQLite 存放于应用数据目录；设置中的“关于”可导出或合并图片备份（当前备份上限 64 MB）。图片备份与学习数据备份需分别保存。
* **学习数据库快照**：设置中的“学习数据库快照”可把当前学习数据和按学科组织的 CUE 索引保存到 SQLite，并按需导出原格式。快照为手动创建，不替代网站目前的本地存储，AI 的 JSON 导入导出流程保持不变；单次快照上限 8 MB。
* **安全边界**：固定的 `127.0.0.1:45817` 地址用于保持 WebView 存储。每次启动生成新的会话密钥并检查访问来源；通过子进程的启动信号确认服务归属。此保护主要抵御其他网页的访问，不隔离本机同一用户的恶意进程，预览版仍不应用于敏感数据。外部链接当前也未放行。
* 现有网站的主数据迁移、远程更新签名、完整离线模式及正式 DMG 签名还未完成。

运行 `npm test` 验证本地包存储、会话守卫、CUE 图片与学习快照。网站依赖、离线缺口与实测验证报告见 [docs/architecture.md](docs/architecture.md) 与 [docs/feasibility-report.md](docs/feasibility-report.md)。
