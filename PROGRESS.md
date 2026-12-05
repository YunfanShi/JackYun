# JackYun Desktop 开发进度追踪（PROGRESS）

- **最后更新**：2026-12-05
- **当前分支**：`main`
- **基线环境**：Tauri 2（macOS Apple Silicon）+ Node `v22.23.5`（内置 `node:sqlite`）+ `jackyun-portal` v3.86.2（上游固定提交 `6e8ed228`）
- **当前定位**：桌面底座、空源沙箱模块平台、真实 `/schedule` 页面 SQLite 双向主源桥接、局域网协同主机、远程 `.tar.gz` 验签解包安装与 `.app` 构建均已实现并通过自动化测试；**仍待完成第五阶段真机人工验收与 Apple Developer ID 正式签名公证**。

---

## 总览进度

| 阶段 | 目标 | 状态 | 备注 |
|---|---|---|---|
| **第一阶段** | 模块空源沙箱隔离、SQLite 同步防清空保护、一体化备份覆盖 `learning.sqlite`、安装入口强制验签策略 | ✅ 已完成（自动化通过） | 禁用 `allow-same-origin`，改用 `postMessage` 桥接 |
| **第二阶段** | 数据盘点、SQLite Schema v3（含 `cue_reviews`）、幂等迁移、**真实 `/schedule` CUE 页面双向接入 SQLite 主数据源**、安全切回导回核对 | ✅ 已完成（自动化通过） | `overlays/desktop-schedule-sql-bridge.ts` 已注入 `schedule-control.tsx` |
| **第三阶段** | 安装前清单/权限预览、网页独立热重启与故障回退、Ed25519 验签公钥管理、GitHub Releases 检查与远程 `.tar.gz` 校验解包安装闭环 | ✅ 已完成（自动化通过） | 真实 GitHub Release 联调待发布首个 Release 后验证 |
| **第四阶段** | 局域网协同主机（同步音乐 + 插件广播）、开放插件 SDK v1.2.0 + `create:plugin` 脚手架、Liquid Glass 按需懒加载控制中心、离线/联网边界说明 | ✅ 已完成（自动化通过） | 四个示例插件全部打包就绪 |
| **第五阶段** | 真机 Mac `.app`/DMG 断网重启、全量导入迁移对比、Apple Developer ID 签名公证与人工验收 | 🔄 `.app` 已构建，待真机人工验收与正式签名证书 | 缺少 Apple Developer ID 证书（外部阻塞） |

---

## 剩余阻塞与明确边界（不夸大已完成度）

1. **Apple Developer ID 签名与公证（外部阻塞）**：需要有效的 Apple Developer 账号证书与公证凭据，当前本地构建产物为未公证的 Apple Silicon `.app`。
2. **真实 GitHub Release 远程联调**：远程检查、下载、SHA-256 校验、防 Zip-Slip 安全解包与强制 Ed25519 验签安装已通过完整自动化测试；需在 `YunfanShi/JackYun` 发布首个带签名 `.tar.gz` 的 GitHub Release 后完成线上实测。
3. **非 CUE 模块数据迁移**：`learning.sqlite` 现已真实接管 `/schedule` 页面的 CUE、学科与复习记录读写（当用户校验迁移并切换至 `sqlite-primary` 后），并完整保留 AI JSON 导入导出；题库图片与旧版 HTML 独立 `localStorage` 键仍在浏览器本地存储，设置页已明确告知。
