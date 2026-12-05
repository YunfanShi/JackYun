# JackYun Desktop 开发进度追踪（PROGRESS）

- **最后更新**：2026-12-05
- **当前分支**：`main`
- **基线环境**：Tauri 2（macOS Apple Silicon）+ Node `v22.23.5`（内置 `node:sqlite`）+ `jackyun-portal` v3.86.2（上游固定提交 `6e8ed228`）
- **当前定位**：核心框架、安全沙箱、SQLite 迁移引擎与本地/远程更新基础已具备完整实现与自动化测试覆盖；**仍处于开发预览阶段**，尚未完成第五阶段真机 `.app`/DMG 签名公证与全流程人工验收。

---

## 总览进度

| 阶段 | 目标 | 状态 | 对应提交 |
|---|---|---|---|
| **基础原型** | Tauri 壳 + 本地 Next.js 服务 + 会话守卫 + CUE 图片 SQLite | ✅ 已完成 | `f7b80ba`、`42a33bc`、`365a2da`、`67e6229`、`c532ec0`、`0076da5` |
| **第一阶段** | 修复模块隔离、SQLite 同步防清空、统一备份覆盖 `learning.sqlite`、安装入口接入验签策略 | ✅ 已完成并验证 | `8693d0b` |
| **第二阶段** | 数据盘点、SQLite Schema v3（含 `cue_reviews`）、幂等迁移校验、可逆主源切换、完整 CUE SQLite 读写闭环 | ✅ 已完成并验证 | `1755b74` |
| **第三阶段** | 安装前清单与权限预览、网页独立热更新与回退、Ed25519 验签与公钥管理、GitHub Releases 远程更新检查与校验下载 | ✅ 已完成并验证 | `7b30da3` |
| **第四阶段** | 局域网协同主机（同步音乐 + 开放插件广播）、SDK v1.2.0 + `create:plugin` 脚手架、高颜值按需懒加载分页控制中心、离线/联网能力边界说明 | ✅ 已完成并验证 | 本次提交 |
| **第五阶段** | 真机 Mac `.app`/DMG 断网重启、全量导入导出、公证签名与完整人工验收 | ⏳ 待执行 | — |

---

## 阶段明细

### 第一阶段：安全与数据保护（已完成）
- [x] **模块空源沙箱隔离**：移除 `allow-same-origin`，改为 `sandbox="allow-scripts allow-forms"` + 严格 CSP `srcDoc` + 宿主 `postMessage` 能力桥接（`overlays/desktop-packages-panel.tsx`、`src/module-sdk.js`）。
- [x] **SQLite 同步数据保护**：严格校验 `cues`/`cueReviews` 结构、禁止缺失/重复 ID、禁止意外空列表清空、每次覆盖前写入 `learning_sync_backups` 可恢复备份（`src/learning-db.cjs`）。
- [x] **一体化备份完善**：导出/预览/恢复现覆盖 CUE 图片、学习快照、`learning.sqlite` 与模块隔离数据；恢复前全量预校验避免半套写入，设置页明确列出未包含项（`src/unified-backup.cjs`、`overlays/desktop-workspace-panel.tsx`）。
- [x] **安装入口接入签名策略**：`src/package-api.cjs` 自动读取 `<app_data_dir>/security/trusted-keys.json` 与 `policy.json` 并传入 `installPackage`。

### 第二阶段：学习数据逐步迁入 SQLite（已完成）
- [x] **存储与读写盘点**：产出 `docs/data-inventory.md`，梳理全部学习数据键位、读写页面与迁移边界。
- [x] **Schema v3 与受控接口**：新增 `cue_reviews` 与 `migration_state` 表，所有操作走受控函数接口，网页不拼任意 SQL。
- [x] **幂等迁移与可逆主源切换**：支持重复执行不产生重复数据，未完成校验前禁止切至 `sqlite-primary`，随时可无损切回 `browser`。
- [x] **完整 CUE SQLite 读写与 AI JSON 兼容**：验证创建 → 编辑 → 记录复习 → 关闭重开持久化 → 导出 AI 兼容 JSON → 备份恢复保留 CUE 图片关联（`tests/phase2-sqlite-migration.test.mjs`）。

### 第三阶段：软件包与更新系统（已完成）
- [x] **安装前清单与权限预览**：新增 `previewPackage` 与设置页预览卡片，安装前展示版本、文件数、权限、兼容性与签名状态，损坏或不兼容包禁止安装。
- [x] **网页包独立更新与热重启**：`jackyun-portal` 独立打包（`npm run pack:portal`）、热重启不关桌面窗、启动失败自动回退至上一版本或内置版本。
- [x] **签名公钥管理与 GitHub Releases 远程检查**：新增 `src/remote-updater.cjs` 与 `add-trusted-key`（严禁私钥入库），区分桌面核心更新与网页/模块更新，校验下载文件 SHA-256 并在离线/网络中断时优雅降级（`tests/phase3-updates.test.mjs`）。

### 第四阶段与第五阶段：待办项（诚实边界）
- [ ] 在真实 Mac 桌面环境双击运行 `JackYun Desktop.app`，逐项完成第五阶段 8 项端到端人工验收（断网启动、真实迁移、AI JSON 交互、外部链接与剪贴板、损坏包热回退、正式签名与公证 DMG）。
- [ ] 将 `schedule-control.tsx` 日常高频读写逐步接入 `sqlite-primary` 自动双向同步（当前页面主存储仍为浏览器 `workspaceStorage`，通过设置页 SQL 面板进行迁移、校验与读写）。
- [ ] 远程更新包自动解压安装（当前已完成 Release 检查、核心/模块分类与 SHA-256 校验下载，远程压缩包自动解包安装留待下一轮与真实 GitHub Release 联调）。
