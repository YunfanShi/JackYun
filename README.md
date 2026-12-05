# JackYun Desktop

JackYun 的独立 Mac 桌面项目。当前是开发预览版，不应存放敏感数据，也不代表所有网站功能已经离线可用。

网站源代码单独管理，版本固定在 [website-version.json](website-version.json)。当前固定的 GitHub `main` 提交为 `6e8ed228b4d3cb782340ba13a55a86763af019ac`（3.86.2）。`website/` 是被 Git 忽略的本地构建副本，不会提交到本仓库。桌面设置适配存放在 `overlays/` 和 `scripts/adapt-portal.mjs`，不会修改上游仓库。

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

`build:portal` 默认使用无效的云端占位地址进行预览，不会连接真实 Supabase；不能由此推断网站的云端功能或 AI 已经可用。`.env` 文件不会被准备脚本复制；公开的 Next.js 环境变量可能被编译进客户端，不得放入私密密钥。

## 当前状态

* 桌面进程启动本地 Next.js 服务器，网页的原有服务端功能得以保留；设置的“关于”页面有桌面版信息。
* `src/package-store.mjs` 是独立的本地软件包存储原型，能校验文件摘要、保留版本并回退。它尚未接入应用界面、签名验证或远程下载，不能用来安装不受信任的包。
* 现有网站的数据迁移、独立更新、CUE 图片、完整离线模式及正式 DMG 签名还未完成。
* 固定的 `127.0.0.1:45817` 地址用于保持 WebView 存储。每次启动生成新的会话密钥并检查访问来源；通过子进程的启动信号确认服务归属。此保护主要抵御其他网页的访问，不隔离本机同一用户的恶意进程，预览版仍不应用于敏感数据。外部链接当前也未放行。

运行 `npm test` 验证本地包存储。网站依赖与架构边界见 [docs/architecture.md](docs/architecture.md)。
