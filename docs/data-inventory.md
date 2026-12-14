# JackYun 桌面端学习数据存储盘点与 SQLite 迁移规划

- **盘点基线**：`jackyun-portal` v3.86.2（提交 `6e8ed228`）+ `JackYun-Desktop` v0.4.1（2026-12-14）
- **核心原则**：**保留现有 AI 使用的 JSON 复制、粘贴、导入与导出流程**；SQLite 负责桌面端长期存储、关系查询、事务一致性与备份恢复。

---

## 1. 学习数据存储位置与读写盘点

| 数据类别 | 当前存储键 / 位置 | 主要读写页面 / 模块 | 数据结构要点 | 迁移阶段 |
|---|---|---|---|---|
| **CUE 卡片** | `workspaceStorage` → `jackyun_schedule_control_v1`（`.cues[]`） | `/schedule`（`schedule-control.tsx`）、设置页快照/SQL 面板、扩展模块（`read-cues`） | `StudyCue[]`：含 `id`、`subjectId`、`subjectName`、`unit`、`prompt`、`answer`、`status`、`intervalDays`、`easeFactor`、`streak`、`nextReviewDate`、`lastReviewedAt` | **第二阶段优先迁移（已接入 Schema v3）** |
| **CUE 复习记录** | `workspaceStorage` → `jackyun_schedule_control_v1`（`.cueReviews[]`） | `/schedule`（`completeCueReviews`、`recordCueStudyAssessment`） | `CueReview[]`：含 `id`、`cueId`、`taskKey`、`subjectId`、`status`、`note`、`reviewedAt`、`nextReviewDate`、`intervalDays`、`easeFactor` | **第二阶段优先迁移（已接入 Schema v3）** |
| **学科与单元目录** | `workspaceStorage` → `jackyun_schedule_control_v1`（`.learningCatalog[]`） | `/schedule`、`/study` | `LearningCatalogSubject[]`：含 `id`、`name`、`units[]`、`materialProgress` | **第二阶段优先迁移（已接入 Schema v3）** |
| **学习计划与课表** | `workspaceStorage` → `jackyun_schedule_control_v1`（`.timetable`、`.manualTasks`、`.completions`、`.cancellations`、`.learningRecords`） | `/schedule`、`/study/tasks`、`/dashboard` | 完整保真保留在 `learning_state.raw_json` 中，确保 JSON 导入导出零丢字段 | 第二阶段后续拆分表 |
| **CUE 图片附件** | 桌面独立 SQLite：`<app_data_dir>/cue-images.sqlite` | `/schedule`（`desktop-cue-images.tsx`）、设置页图片备份 | 以 `cue_id` 关联 `StudyCue.id`，物理独立于网页包与浏览器存储 | **已完成（SQLite 主存储）** |
| **题库与刷题记录** | `workspaceStorage` → `quizwise_current_questions`、`quizwise_version` 等 | `/quiz`、`/mock-portal` | 题库图片当前为 data URL 存在浏览器存储 | 后续阶段独立迁入 SQLite |
| **界面与个人设置** | `workspaceStorage` / `localStorage` → `jackyun_theme`、`show_fullscreen_btn`、`jackyun_sidebar_preferences`、`jackyun_interface_customization` | `/settings`、`sidebar.tsx`、`theme-provider.tsx` | 轻量 UI 偏好，暂保留在浏览器稳定本地源 `127.0.0.1:45817` | 暂留浏览器存储 |
| **扩展模块数据** | 桌面独立 SQLite：`<app_data_dir>/module-data/<id>/kv.sqlite` | 各沙箱扩展模块（通过 SDK `storage` 通道） | 按模块 ID 物理隔离，已纳入一体化备份 | **已完成（SQLite 隔离存储）** |

---

## 2. 迁移安全边界与防丢保证

1. **迁移前强制备份**：每次执行迁移前，自动把旧 SQLite 状态写入 `learning_sync_backups`（最多保留最近 5 份），并且**不修改、不删除浏览器原数据**。
2. **幂等可重试**：以 `id` 为主键执行事务级写入，重复运行迁移不会产生重复的 CUE、学科或复习记录。
3. **校验通过才允许切换主数据源**：迁移事务内逐项核对 CUE、复习记录、学科数量与关键字段；未完成校验前禁止切换至 `sqlite-primary` 模式，且随时可一键切回 `browser` 模式。
4. **AI JSON 零破坏**：`exportWorkspaceJson()` 始终基于最新 SQLite 中的 `cues`、`cueReviews`、`subjects` 与保留的完整 `raw_json` 重建标准 `jackyun_schedule_control_v1` JSON，保证 AI 复制、粘贴、导入、导出与图片 `cueId` 关联 100% 兼容。

## 当前桌面构建的补充盘点

- **任务与任务提醒**：任务安排写入 `learning.sqlite`。今日工作台和悬浮窗通过 `task-reminder-state` 查询当天任务及仍未完成的积压。完整规划器单独读取本周、未来和历史数据。
- **课表**：日程保存学习课表，专注与悬浮窗使用专注库中的展示投影。由学习页和桌面导入路径将课表写入投影；双存储仍需跨窗口一致性验收。
- **CUE 和复习**：`browser` 与 `sqlite-primary` 仍是显式存储模式。切入 SQLite 主库要求已有迁移验证且数据库完整性通过，切换前写入并校验包含 CUE 图片的统一恢复点。学习页按窗口串行提交 SQLite 快照。
- **Companion 资料**：待发送资料保存在扩展本地存储。桌面端配对后按资料 ID 写入 `companion-inbox.sqlite`，保存网页来源、文本和可选图片。统一备份导出资料，旧归档缺少此字段时保留本机收件箱。机器配对码单独保存在本机。
- **低频数据**：题库、界面设置和当前学习草稿依然有浏览器存储路径。迁移计划按数据类别推进，JSON 继续用于导入导出和与 AI 交换。
