<div align="center">

# JackYun

**本地优先的跨平台学习工作台（macOS · Web · LAN 移动端 · Android）**

[![Release](https://img.shields.io/github/v/release/YunfanShi/JackYun?style=flat-square&color=111827)](https://github.com/YunfanShi/JackYun/releases/latest)
[![Platform](https://img.shields.io/badge/platform-macOS%20arm64%20%7C%20Web%20%7C%20Android-3b82f6?style=flat-square)](https://github.com/YunfanShi/JackYun/releases)
[![Companion](https://img.shields.io/badge/companion-v2.6.0-6366f1?style=flat-square)](https://github.com/YunfanShi/JackYun/releases/latest)

[English](./README.md) · **简体中文**

[安装](#安装) · [模块](#模块) · [局域网与移动端](#mac-局域网主机与移动端-m) · [插件](#插件) · [架构](#仓库结构) · [开发](#本地开发) · [变更日志](./CHANGELOG.md)

</div>

---

JackYun 将间隔重复卡片（FSRS）、任务与课表、Markdown 笔记、本地/云端大模型工具、专注拦截与本地音乐整合在一个本地优先的应用中。核心数据存储在本地 SQLite（WAL + FTS5）与纯文本 Markdown 中，支持局域网手机直连、Google Drive 同步与快照备份。

## 模块

- **CUE 与 FSRS 复习** — 间隔重复卡片，支持 KaTeX 公式、配图、相似题去重、整卷考试计时与 FTS5 中英文三元组全文检索。
- **任务与课表** — 支持自然语言录入（时间段、优先级、RRULE 重复规则）、按科拆分子任务、7 天回收站、合并撤销与 SEIUE 课表同步。
- **AI 工作台** — 支持本机推理服务（LM Studio、Ollama、MLX）及 OpenAI 兼容接口；内置本地文档 RAG、长期记忆、MCP 工具、Whisper STT 与 Edge Neural TTS。
- **专注与防分心** — 番茄钟、环境白噪音、macOS 应用/网站拦截（支持 Clash / v2fly / Surge / Hosts 规则导入）及课表/专注悬浮窗。
- **音乐工作室** — 本地音频库，支持双轨 Crossfade 切歌、macOS 物理媒体键接管与网易云 / LRCLIB 双源歌词同步。
- **Companion 扩展（`v2.6.0`）** — Chrome / Edge 扩展，提供 ChatGPT 右侧费曼复习分屏（采分点追踪、防剧透遮罩）、网页剪藏与专注拦截页。
- **JackYun Scanner 4K** — 配套 macOS 原生扫描应用（Swift / Metal / CoreML），支持 A4 试卷扫描、离线 OCR 与框选错题直推 CUE。

## 安装

各平台安装包与 `SHA256SUMS.txt` 发布于 [GitHub Releases](https://github.com/YunfanShi/JackYun/releases/latest)。

| 平台 | 安装包 | 运行环境 |
| --- | --- | --- |
| **macOS 桌面端** | `JackYun-Desktop-0.4.7-macos-arm64.dmg` | Apple Silicon，macOS 14+ |
| **Web 自托管版** | `jackyun-web-0.4.7.tar.gz` | Node.js 22+ 或 Docker |
| **Android 客户端** | `JackYun-Android-0.4.7-universal.apk` | Android 7.0+（API 24+） |
| **浏览器扩展** | `jackyun-companion-v2.6.0.zip` | Chrome / Edge（MV3） |

### macOS

1. 打开 `JackYun-Desktop-0.4.7-macos-arm64.dmg`，将 **JackYun Desktop** 拖入「应用程序」。
2. 当前安装包为自签名版本；首次打开若被系统拦截，双击镜像内附带的 `首次无法打开修复.command` 放行一次即可。
3. 后续更新可在应用内「设置 → 更新」直接原子替换 `.app` 并重启（若健康检查失败自动回退上一版本）。

### Web 自托管版

```bash
tar -xzf jackyun-web-0.4.7.tar.gz -C jackyun-web
cd jackyun-web
node start.cjs
```

浏览器访问 `http://127.0.0.1:45817/dashboard`。如需局域网/公网口令保护，设置环境变量 `JACKYUN_WEB_PASSCODE`。Docker Compose 与更多参数见 [`web/README.md`](./web/README.md)。

### Android

安装 `JackYun-Android-0.4.7-universal.apk`，支持云端模式（`jackyun.top`）与直连 Mac 局域网主机双模式，详见 [`android/README.md`](./android/README.md)。

## Mac 局域网主机与移动端（`/m`）

在桌面端右下角 **LAN** 胶囊或「设置 → 局域网」中开启主机模式后，Mac 会在 `45820` 端口向同一 Wi-Fi 或个人热点提供局域网访问：

- 自动过滤虚拟机与 VPN 虚拟网卡（`utun`、Parallels、Docker），优先识别个人热点与真实 Wi-Fi。
- 支持一次性二维码令牌或带失败锁定的 6 位 PIN 配对，设备会话本地持久化。
- 手机扫码默认进入 `/m` 移动端界面（今日任务、CUE 闪卡、AI 对话、专注、Mac 音乐遥控、64 MB 文件快传、剪贴板接力与拍照传 CUE）。
- 内置离线读缓存、弱网降级、指数退避自动重连与断网补传队列。

## 插件

官方插件位于 [`plugins/`](./plugins/)，由 [`plugins/registry.json`](./plugins/registry.json) 维护版本与文件 SHA-256 索引，支持在应用内直接从 GitHub 安装和更新。详见 [`plugins/README.md`](./plugins/README.md) 与 [`PLUGIN_SPEC.md`](./PLUGIN_SPEC.md)。

## 仓库结构

```text
JackYun/
├── src/                # Node.js 本地服务（SQLite WAL/FTS5、AI 桥接、LAN 网关、同步、插件）
├── src-tauri/          # Tauri 2 macOS 原生壳（Rust、多窗口、托盘、原子更新）
├── overlays/           # 桌面/Web 增强组件、/m 移动端与 Companion MV3 扩展
├── android/            # Android Kotlin 客户端（云端 + Mac LAN 自动发现）
├── web/                # Web 自托管打包与 Docker 配置
├── plugins/            # 12 款官方插件与 SHA-256 注册表
├── scripts/            # 构建、Portal 适配、DMG/tarball/插件打包脚本
├── tests/              # Node 单元与回归测试
└── docs/               # 架构说明、数据清单与插件 SDK 文档
```

Next.js 16 前端源码维护在独立仓库 [`YunfanShi/YunfanShi.github.io`](https://github.com/YunfanShi/YunfanShi.github.io)，桌面构建时检出至 `website/`。

## 本地开发

需要 **Node.js 22+** 与 **Rust**（仅编译 Tauri 时需要）。

```bash
# 安装依赖
npm install

# 运行测试
npm test

# 适配并构建前端 Portal（需先在 website/ 检出前端仓库）
npm run adapt:portal
npm run build:portal
npm run prepare:portal

# 构建 Web 自托管压缩包
npm run build:web

# 重新打包官方插件并刷新 registry.json
npm run pack:plugins

# 校验多端版本号一致性
npm run version:check
```

## 相关文档

- [更新说明（用户版）](./RELEASE_NOTES.md)
- [变更日志](./CHANGELOG.md)
- [系统架构](./docs/architecture.md)
- [插件规范](./PLUGIN_SPEC.md)
- [第三方开源许可](./THIRD_PARTY_LICENSES.md)
