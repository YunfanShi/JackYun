# JackYun

**本地优先、AI 驱动的跨平台学习与生产力工作台（macOS · Web · Android）**

> 当前版本：`v0.4.5` · 官方仓库：[https://github.com/YunfanShi/JackYun](https://github.com/YunfanShi/JackYun)

JackYun 将**间隔重复记忆（CUE / FSRS）**、**滴答清单级任务与课表**、**Markdown 笔记与知识库**、**本地大模型 + 云端 AI 助手（RAG / 记忆 / 角色 / MCP）**、**沉浸式番茄专注与系统防分心**、**无损本地音乐与歌词**以及**可扩展插件生态**融为一体。所有核心数据默认保存在用户本地（SQLite + Markdown），同时支持 Google Drive 双向同步、局域网多端互通与自动 Time Machine 快照备份。

---

## 多端矩阵（macOS / Web / Android）

从 `v0.4.5` 起，JackYun 正式提供 **macOS 桌面端**、**Web 网页版（PWA / Docker / 自托管）** 与 **Android 移动端（APK）** 三个完整版本：

| 核心能力 | macOS 桌面端 (`.dmg`) | Web 网页版 (`tar.gz` / Docker) | Android 客户端 (`.apk`) |
| --- | --- | --- | --- |
| **运行形态** | Tauri 2 + 内置便携 Node 原生应用 | Vercel 线上 Portal + 自托管 Web / PWA | 原生 Android Portal 外壳（与 macOS 同源套壳架构） |
| **CUE 智能记忆卡（FSRS）** | 完整支持（含图片批改 / AI 出题） | 完整支持 | 完整支持（与网页版 / macOS 云端实时同步） |
| **任务工作台与课表** | 完整支持（含自然语言录入 + 系统通知） | 完整支持 | 完整支持（含移动端触控与安全区适配） |
| **Markdown 笔记与 RAG 知识库** | 完整支持（本地目录 + 向量检索） | 完整支持 | 完整支持（同源 Portal 全功能） |
| **AI 工作台（本地 / 云端）** | Ollama / LM Studio / OpenAI / MCP / STT & TTS | 完整支持 | 完整支持（支持切换连接局域网自托管服务） |
| **番茄专注与环境音** | 完整支持 + 系统级应用/网站防分心 + 灵动岛 | 完整支持 | 完整支持 + Android 原生防息屏与系统通知 |
| **音乐与双源歌词** | 完整支持（含桌面灵动岛歌词） | 完整支持 | 完整支持 |
| **GitHub 插件市场与一键更新** | 完整支持（含原生宿主插件） | 完整支持（GitHub 直连插件目录） | 完整支持（同源 Portal 插件市场） |
| **同步与备份** | Google Drive 双向同步 / Time Machine / LAN 同步 | 云端实时同步 + 离线缓存恢复 | 持久化登录态 + 离线缓存 + 支持切局域网服务 |
| **适用场景** | Apple Silicon Mac 主力深度学习与工作 | Windows / Linux / iPad / 任意浏览器即开即用 | Android 手机与平板原生 App 体验，全功能云端同步 |

---

## 核心功能一览

### 1. CUE 智能学习与间隔重复引擎
- 基于 **FSRS** 间隔重复算法，自动在遗忘临界点安排卡片复习，支持 4 档记忆评分与单轮误点重选。
- 支持图文卡片、LaTeX/KaTeX 公式渲染、OLED 纯黑夜间模式、整卷考试计时器与 AI 自动解析批改。

### 2. 任务工作台与课表管理
- **滴答清单级任务系统**：支持自然语言一句话录入时间段、地点、优先级与提前提醒，支持重复规则（RRULE）与任务看板。
- **课表与实时状态**：自动识别当前课程与下一节课，支持 SEIUE 教务桥接自动同步。

### 3. AI 工作室（本地优先 + 云端自由切换）
- **本地大模型零配置发现**：自动探测本机或局域网内的 Ollama、LM Studio 等本地运行时，结构化 JSON 输出自动启用约束解码。
- **Agent 能力体系**：内置长期记忆（AI Memory）、自定义角色（Personas）、本地 RAG 知识库、文件解析（PDF / Word / Excel）以及 **MCP（Model Context Protocol）** 工具扩展。
- **语音交互**：支持 Whisper 本地语音转文字（STT）与 Edge Neural 语音合成（TTS）。

### 4. Markdown 笔记库与网页剪藏
- 纯文本 Markdown 文件管理，零厂商锁定，支持全文检索、标签归档与 AI 一键总结。
- 搭配 **JackYun Companion 浏览器扩展**，可一键将网页正文、划词摘录剪藏到桌面笔记库，并在浏览器中同步专注状态。

### 5. 专注护航、防分心与桌面灵动岛
- 番茄钟与白噪音/粉噪音环境声合成，专注完成自动触发系统通知。
- macOS 桌面端提供原生系统级专注护航、可穿透幽灵模式悬浮窗与 **Class Island / 音乐灵动岛**。

### 6. 本地无损音乐与双源歌词
- 扫描本地音乐库，提供高质感桌面音乐工作室界面与网易云 / LRCLIB 双源逐行歌词同步。

### 7. 数据主权：本地 SQLite + 双引擎备份
- 核心数据全部存储在本地 SQLite 数据库与 Markdown 文件中，完全离线可用。
- 支持 **Google Drive 双向加密同步**、每日静默 **Time Machine 快照备份**、一键全量导入导出以及局域网设备间直接传输同步。

---

## 快速下载与安装

前往仓库 Releases 页面（`https://github.com/YunfanShi/JackYun/releases`）获取最新 `v0.4.5` 三端安装包与校验文件（`SHA256SUMS.txt`）：

### macOS 桌面端（Apple Silicon）
1. 下载 `JackYun-Desktop-0.4.5-macos-arm64.dmg` 并打开，将 **JackYun Desktop** 拖入「应用程序」。
2. 首次打开若 macOS 提示未签名，双击镜像内附带的「首次无法打开修复.command」即可一键放行。
3. 后续版本支持在应用内「设置 → 检查更新」一键原子自更新（启动异常自动回退）。

### Web 网页版（Windows / Linux / macOS / Docker / NAS）

**方式 A：解压即用（需要 Node.js 22+）**
```bash
tar -xzf jackyun-web-0.4.5.tar.gz -C jackyun-web
cd jackyun-web
node start.cjs
```
启动后浏览器访问本机 `45817` 端口的 `/dashboard` 即可使用；手机或平板在同一局域网下可直接访问终端打印的 LAN 地址。可选设置 `JACKYUN_WEB_PASSCODE=你的口令` 开启登录保护。

**方式 B：Docker Compose**
```bash
npm run build:web
docker compose -f web/docker-compose.yml up -d --build
```

**方式 C：从源码启动 Web 版**
```bash
npm install
npm run prepare:portal
npm run build:web
npm run start:web
```

### Android 客户端（Android 7.0+ / API 24+）
1. 在 GitHub Releases 下载 `JackYun-Android-0.4.5-universal.apk` 并安装。
2. **与 macOS 同源套壳架构**：打开即进入完整 JackYun Portal（功能、界面与云端数据与网页版 / macOS 100% 一致），并针对手机屏幕进行了安全区、触控防误触、手势返回与沉浸式深色状态栏适配。
3. **原生能力增强**：内置持久 Cookie 登录态、PWA 离线缓存恢复、系统 `DownloadManager` 文件下载、相机/文件上传、专注防息屏（`FLAG_KEEP_SCREEN_ON`）、原生通知与系统分享，并支持一键切换到局域网自托管服务器。

---

## 插件系统与 GitHub 直连更新

所有官方插件统一独立存放在仓库根目录的 [`plugins/`](./plugins/) 文件夹中，并由 [`plugins/registry.json`](./plugins/registry.json) 维护全局索引与 SHA-256 完整性校验：

- **独立管理**：每个插件位于 `plugins/<plugin-id>/`，包含 `manifest.json`（版本号、平台标记 `macos` / `web` / `android`、文件 SHA-256 哈希）与源码文件。
- **直接从 GitHub 下载与更新**：
  - **macOS 与 Web 版**：打开「插件 → **GitHub 插件市场**」，支持一键检查更新、按平台查看兼容性、单插件安装/更新以及「一键全部更新」（优先下载 GitHub Release `.tar.gz` 归档包并校验 SHA-256，不可用时自动降级从 `raw.githubusercontent.com` 逐文件拉取并校验哈希）。
  - **Android 版**：在底部「插件」页直接拉取 GitHub 插件目录，一键安装、更新与沙盒运行跨平台插件。
- **内置 12 款官方插件**：`bionic-reader`（仿生阅读）、`class-island`（灵动课表岛）、`cue-explorer`（CUE 卡片浏览器）、`deep-calmness`（深度静心）、`jackyun-scanner`（文档扫描器）、`keep-awake`（防休眠）、`lan-file-drop`（局域网快传）、`lan-music-sync`（局域网音乐同步）、`local-llm-studio`（本地模型工坊）、`pomodoro-focus`（番茄专注）、`python-study-engine`（Python 离线学习引擎）、`sample-notes`（示例笔记插件）。

详见 [`plugins/README.md`](./plugins/README.md) 与 [`PLUGIN_SPEC.md`](./PLUGIN_SPEC.md)。

---

## 仓库结构

```text
JackYun/
├── src/                    # Node.js 核心后端服务（SQLite、AI、RAG、插件注册表、同步、Web 模式）
├── src-tauri/              # Tauri 2 macOS 原生外壳（Rust）
├── website/jackyun-portal/ # Next.js 16 前端门户源码
├── overlays/               # 桌面端与 Web 端增强 UI 组件及 Companion 浏览器扩展
├── web/                    # Web 网页版 PWA Manifest、Dockerfile、docker-compose 与部署文档
├── android/                # Android 原生 Kotlin 全功能 Portal 外壳工程（与 macOS 同源架构）
├── plugins/                # 独立官方插件目录（12 款插件源码 + manifest.json + registry.json）
├── scripts/                # 构建、打包（macOS / Web / 插件）、版本同步与发版脚本
├── tests/                  # 自动化单元测试与回归测试
└── releases.json           # 单一版本真相源（驱动三端版本号与 Release Notes）
```

---

## 开发者常用命令

```bash
# 安装依赖
npm install

# 打包所有 plugins/ 官方插件并生成 plugins/registry.json 与发布压缩包
npm run pack:plugins

# 构建前端 Portal 并准备独立运行环境
npm run prepare:portal

# 构建并启动 Web 版
npm run build:web
npm run start:web

# 版本同步与一致性检查
npm run version:sync
npm run version:check

# 运行全套自动化测试
npm test
```

---

## 许可与贡献

欢迎提交 Issue、PR 或基于 [`PLUGIN_SPEC.md`](./PLUGIN_SPEC.md) 贡献你的插件。如果你喜欢 JackYun，欢迎点亮 Star！
