# JackYun Desktop 版本管理与双轨更新日志规范

本文档定义 `JackYun-Desktop` 的版本号规则、单一真源（`releases.json`）以及**用户版 / 开发者版双轨更新日志**的编写与发布流程。

## 1. 为什么要分两套更新日志？

参考 Apple（用户版 Release Notes vs Developer Release Notes）、Raycast 与 Linear 的做法，一份好的更新记录必须区分读者：

- **用户版（`RELEASE_NOTES.md` & 应用内 `/update` 默认页）**：
  - 只写**用户能直接感受到的变化和好处**（更快、更准、更好看、修了什么恼人的问题）。
  - **禁止出现代码文件名、API 路径、数据库字段、算法术语**（例如不要写 `PRAGMA`、`n-gram`、`WASM`、`releases.json`）。
  - 每条采用「**简短亮点标题** + 一句大白话说明」的结构，3 秒扫完就知道这次值不值得更新。
- **开发者版（`CHANGELOG.md` & 应用内 `/update` 切换到「开发者日志」）**：
  - 遵循 Keep a Changelog，按 `Added / Changed / Fixed` 记录具体模块文件、API 端点、数据库迁移、解码参数与架构调整。
  - 便于代码溯源、排障与回归验证。

## 2. 单一真源（`releases.json`）

两套日志与所有配置文件全部由根目录 `releases.json` 自动同步生成，禁止手改下游文件：

| 文件 | 读者 / 用途 | 同步方式 |
|---|---|---|
| `releases.json` | 唯一真源（同时保存 `user` 与 `developer` 双轨内容） | `npm run release` 或手工维护 |
| `RELEASE_NOTES.md` | **用户版更新说明**（通俗亮点） | `npm run version:sync` 自动生成 |
| `CHANGELOG.md` | **开发者技术日志**（Added / Changed / Fixed） | `npm run version:sync` 自动生成 |
| `docs/releases/INDEX.md` | 文档总览索引表 | `npm run version:sync` 自动生成 |
| `overlays/desktop-releases.generated.ts` | 应用内 `/update` 页面数据源 | `npm run version:sync` 自动生成 |
| `package.json` / `src-tauri/tauri.conf.json` / `src-tauri/Cargo.toml` | 工程与安装包版本号 | `npm run version:sync` 自动同步 |
| `src/desktop-guard.cjs` / `src/package-store.cjs` | 运行时版本与 `/__desktop/v1/releases` 接口 | 启动时动态读取 `releases.json` |

## 3. 常用命令

```bash
# 检查所有版本号与双轨文档是否同步（发现漂移会报错）
npm run version:status

# 从 releases.json 一键同步全部配置文件与文档
npm run version:sync

# 发布新版本（同时记录用户版亮点与开发者版技术变更）
npm run release -- \
  --bump patch \
  --user-title "给用户看的简短标题" \
  --user-summary "一句话说明这次更新让使用体验好在哪里" \
  --highlight "亮点小标题|用大白话写清对用户的影响" \
  --dev-title "给开发者看的技术主题" \
  --dev-summary "技术背景与架构影响" \
  --added "新增模块/接口说明" \
  --changed "优化与改动说明" \
  --fixed "修复的 Bug 与根因"
```

如需同时提交 Git 并打标签，追加 `--commit --tag`。

## 4. 发版前检查清单

1. 若修改了 `overlays/` 映射的前端页面，确认改的是 `overlays/` 源文件（避免 `build:portal` 覆盖）。
2. 运行 `npm run release -- ...` 或更新 `releases.json` 后运行 `npm run version:sync`。
3. 运行 `npm run version:check && npm test` 确认零漂移、全绿通过。
4. 构建并同步至 `JackYun Desktop.app`，`⌘Q` 重启核对 **设置 → 关于** 与 `/update` 页面。
