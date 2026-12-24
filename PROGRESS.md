# JackYun Desktop 开发进度追踪（PROGRESS）

- **最后更新**：2026-12-21
- **当前版本**：`v0.4.5`（单一真源：[`releases.json`](./releases.json)）
- **覆盖平台**：macOS Desktop (`arm64`) · Web Edition · Android (`APK`) · Chrome Companion (`v2.6.0`) · 12 个官方插件 · JackYun Scanner
- **用户版更新说明**：[`RELEASE_NOTES.md`](./RELEASE_NOTES.md)（通俗易懂，面向日常使用者）
- **开发者技术日志**：[`CHANGELOG.md`](./CHANGELOG.md) · [`docs/releases/INDEX.md`](./docs/releases/INDEX.md)
- **版本管理规范**：[`docs/version-management.md`](./docs/version-management.md)
- **当前分支**：`main`
- **基线环境**：Tauri 2（macOS Apple Silicon）+ 内置 Node 运行时（含 `node:sqlite`）+ `jackyun-portal` v3.86.2 + Android Gradle 8.10.2 / SDK 35

## 总览进度

| 阶段 | 目标 | 状态 | 备注 |
|---|---|---|---|
| **第一阶段** | 模块空源沙箱隔离、SQLite 同步防清空保护、一体化备份覆盖 `learning.sqlite`、安装入口强制验签策略 | ✅ 已完成 | 禁用 `allow-same-origin`，改用 `postMessage` 桥接 |
| **第二阶段** | 数据盘点、SQLite Schema（含 `cue_reviews`）、幂等迁移、真实 `/schedule` CUE 页面双向接入 SQLite 主数据源 | ✅ 已完成 | `overlays/desktop-schedule-sql-bridge.ts` 已注入 `schedule-control.tsx` |
| **第三阶段** | 安装前清单/权限预览、网页独立热重启与故障回退、Ed25519 验签公钥管理、原子 `.app` 自更新与 GitHub Releases 闭环 | ✅ 已完成 | 已实机跑通 GitHub Release 发布与原子更新脚本校验 |
| **第四阶段** | 局域网协同主机、开放插件 SDK + 12 个官方插件、本地 AI 工作台、SEIUE 课表同步、课表灵动岛与专注中心 | ✅ 已完成 | 含 Companion 浏览器插件净网引擎、本地互联与专注拦截联动 |
| **第五阶段** | FSRS-4.5 考期感知调度、智能分级 Whisper 语音路由、JackYunMusic 本地/流媒体舞台、Obsidian 流体磨砂玻璃全站统一 | ✅ 已完成 | 涵盖 AI Chat 品牌图标、模型+思考深度浮层、Companion 1:1 双向会话与子模型切换 |
| **第六阶段** | 跨平台统一发版流水线（macOS + Web + Android + Plugins）、Android 正式签名硬化、CI 测试扩充与版本一致性自动校验 | ✅ 已完成 | `release-manager.mjs` 联动校验 `android/app/build.gradle.kts`；`release-desktop.yml` 支持 Android Release Keystore Secrets 与 17 项核心单测 |
| **第七阶段** | Apple Developer ID 正式签名公证、Android 固定生产 Keystore Secrets 配置与超大单文件模块化拆分 | 🔄 进行中 | macOS 当前为 ad-hoc 自签名；Android 在配置 `ANDROID_KEYSTORE_*` Secrets 后即可自动启用正式签名 |

## 近期关键里程碑（v0.4.2 → v0.4.5）

1. **全站 Obsidian / Porcelain 流体磨砂玻璃重构**：统一 `PortalShell` 流体光晕底布、悬浮圆角毛玻璃侧边栏、无边框悬浮顶栏、三层玻璃性能令牌与 Obsidian DMG 安装背景。
2. **AI Chat & Companion v2.6.0 深度协同**：支持真实模型品牌图标、ChatGPT 风格「模型 + 思考深度」一体浮层、按模型隔离历史记录、Companion 网页端 1:1 双向会话联动与子模型/思考深度透传，并排除 `_metadata/` 避免污染源码与发布包。
3. **JackYunMusic 专业音乐工作台**：合并同步听歌与沉浸舞台，支持本地持久化曲库、MP3/FLAC 标签与封面解析、HTTP Range 流式播放、10 段 EQ、4 轨学习白噪音混音台，以及网易云/酷狗实时检测与精准歌词匹配。
4. **三端发布与工程硬化**：接入 Android Edition（Kotlin + WebView）、Web Edition 与 12 个官方插件独立打包；`release-manager.mjs` 自动校验并同步 Android `versionName`/`versionCode`；GitHub Actions `release-desktop.yml` 修复测试与 DMG 路径问题并扩展至 17 项核心单元测试。

## 剩余阻塞与后续规划

1. **外部签名凭据**：
   - macOS：接入 Apple Developer ID 证书与公证流程，去除首次打开 Gatekeeper 拦截。
   - Android：在 GitHub Repo Secrets 中配置 `ANDROID_KEYSTORE_BASE64`、`ANDROID_KEYSTORE_PASSWORD`、`ANDROID_KEY_ALIAS`、`ANDROID_KEY_PASSWORD` 后即可全自动产出可覆盖升级的正式签名 APK。
2. **超大单文件持续拆分**：按模块逐步拆解 `desktop-ai-workspace.tsx`、`float-timetable-page.tsx`、`desktop-music-studio.tsx`、`desktop-tasks-page.tsx` 与 `learning-db.cjs`，降低渲染与维护成本。
