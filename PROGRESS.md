# JackYun Desktop 开发进度追踪（PROGRESS）

- **最后更新**：2026-12-14
- **当前版本**：`v0.4.1`（单一真源：[`releases.json`](./releases.json)）
- **用户版更新说明**：[`RELEASE_NOTES.md`](./RELEASE_NOTES.md)（通俗易懂，面向日常使用者）
- **开发者技术日志**：[`CHANGELOG.md`](./CHANGELOG.md) · [`docs/releases/INDEX.md`](./docs/releases/INDEX.md)
- **版本管理规范**：[`docs/version-management.md`](./docs/version-management.md)
- **当前分支**：`main`
- **基线环境**：Tauri 2（macOS Apple Silicon）+ 内置 Node 运行时（含 `node:sqlite`）+ `jackyun-portal` v3.86.2（上游固定提交 `6e8ed228`）

## 总览进度

| 阶段 | 目标 | 状态 | 备注 |
|---|---|---|---|
| **第一阶段** | 模块空源沙箱隔离、SQLite 同步防清空保护、一体化备份覆盖 `learning.sqlite`、安装入口强制验签策略 | ✅ 已完成 | 禁用 `allow-same-origin`，改用 `postMessage` 桥接 |
| **第二阶段** | 数据盘点、SQLite Schema（含 `cue_reviews`）、幂等迁移、真实 `/schedule` CUE 页面双向接入 SQLite 主数据源 | ✅ 已完成 | `overlays/desktop-schedule-sql-bridge.ts` 已注入 `schedule-control.tsx` |
| **第三阶段** | 安装前清单/权限预览、网页独立热重启与故障回退、Ed25519 验签公钥管理、GitHub Releases 检查闭环 | ✅ 已完成 | 真实 GitHub Release 联调待发布首个线上 Release 后验证 |
| **第四阶段** | 局域网协同主机、开放插件 SDK v1.3.0 + 脚手架、本地 AI 工作台、SEIUE 课表同步、课表灵动岛与专注中心 | ✅ 已完成 | 含 Companion v2.5.0 浏览器插件多源净网引擎、本地互联与专注拦截联动 |
| **第五阶段** | AI 自适应 CUE 重练、智能分级 Whisper 语音路由、批量/AI 导入 CUE 配图、AI 工作台套件与统一双轨版本管理（`v0.4.1`） | ✅ 已完成 | 已接入 `releases.json` 单一真源、`/update` 三视图与智能硬件/场景分级 STT |
| **第六阶段** | Apple Developer ID 正式签名公证与 GitHub Release 线上分发 | 🔄 待外部签名证书 | 当前本地构建产物为未公证的 Apple Silicon `.app` |

## 近期关键里程碑（v0.4.0 → v0.4.1）

1. **CUE 批量 / AI 智能配图导入**：新增 `overlays/desktop-cue-batch-images.tsx`，支持编号对照表一键复制、按文件名编号/关键词零 AI 成本自动归类，以及按需视觉模型识图归类与批量入库。
2. **智能分级语音识别（Whisper STT）**：新增 `Large v3 Turbo` 与 `Medium` 档位（缓存上限升至 1.5 GB），默认 `auto` 按设备核心数/内存与场景（快问 `fast` vs CUE 口述 `accurate`）自动切换，切模型前自动 `dispose()` 释放内存；修复强制中文导致的英文复读幻觉。
3. **AI 工作台套件升级**：整合独立画布（Canvas）、RAG 知识库、长期记忆、角色市场、多模型竞技场与实时语音通话，修复流式回调类型错误。
4. **JackYun Companion v2.5.0**：全面直连本机 `127.0.0.1:45817`，去除外部网站跳转依赖，集成多源开源规则净网引擎、“在此网站暂停一次”会话放行、VPN 诊断与笔记剪藏互通。

## 剩余阻塞与明确边界

1. **Apple Developer ID 签名与公证（外部阻塞）**：需要有效的 Apple Developer 账号证书与公证凭据，当前本地 `.app` 为开发自签名产物。
2. **线上 GitHub Release 首次发布**：远程更新检查、SHA-256 校验与 Ed25519 验签已在本地自动化测试中验证，需推送首个正式 Release 后完成线上端到端实测。
