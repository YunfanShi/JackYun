# JackYun Desktop

**JackYun Desktop** 是面向 macOS（Apple Silicon M1/M2/M3/M4）的本地优先学习与 AI 工作台桌面应用。所有学习数据、CUE 错题卡片、笔记、专注记录与本地 AI 对话均保存在本机，离线可用、不上传云端。

## 📥 普通用户快速下载与安装（无需编程基础）

1. 前往 [**Releases 最新版本页面**](https://github.com/YunfanShi/JackYun/releases/latest)，只下载 **`JackYun-Desktop-x.x.x-macos-arm64.dmg`** 即可（其他 `.tar.gz` / `.json` 文件供软件自动更新器使用，无需下载）。
2. 双击打开 `.dmg` 安装包，将左侧 **JackYun Desktop** 图标拖入右侧 **Applications** 文件夹。
3. **首次打开如提示“无法验证开发者”或“已损坏”**：
   - **最简单**：直接双击 DMG 安装窗口右下角的 **`首次无法打开修复.command`**，自动放行并启动软件。
   - **或手动放行**：在「应用程序」中**右键点击** `JackYun Desktop` → 点击 **「打开」**；若仍提示拦截，前往 **系统设置 → 隐私与安全性** 底部点击 **「仍要打开」**。

---

- **当前桌面端版本**：`v0.4.1`（版本单一真源：[releases.json](./releases.json)）
- **Portal 基线版本**：`jackyun-portal` `v3.86.2`（上游固定提交见 [website-version.json](./website-version.json)）
- **更新日志**：面向用户的通俗亮点见 [RELEASE_NOTES.md](./RELEASE_NOTES.md) · 面向开发者的技术变更见 [CHANGELOG.md](./CHANGELOG.md)
- **开发进度与架构**：[PROGRESS.md](./PROGRESS.md) · [docs/architecture.md](./docs/architecture.md) · [docs/version-management.md](./docs/version-management.md)

> `website/` 和 `dist-packages/` 为本地构建副本（已加入 `.gitignore`）。所有桌面端适配与扩展页面均维护在 `overlays/` 与 `scripts/adapt-portal.mjs`，不直接修改上游仓库。

---

## 核心能力

### 1. CUE 知识学习与批量 / AI 配图
- **代码优先的间隔重练与 FSRS 调度**：日常排程由本地规则即时完成，仅在识别到学习瓶颈时按需触发 AI 辅助；学习页右上角实时显示距离自动重练的剩余题数，减少无谓 AI 调用与电脑发热。
- **批量 / AI 智能导入 CUE 配图**（`overlays/desktop-cue-batch-images.tsx`）：
  - 在 **知识 CUE 管理 → 导入** 中提供 1-based 编号对照表与一键复制。
  - 支持拖入、多选或 `⌘V` 粘贴图片，按文件名编号（如 `1.png`、`02-a.jpg`、`cue3.webp`、`#4.png`）、CUE ID 或关键词零 AI 成本自动归类。
  - 对未命名图片支持按需调用本地/云端视觉模型识图匹配，预览微调后一键写入独立 SQLite 图库（`cue-images.sqlite`）。
- **答题卡语义批改与费曼语音陪练**：支持口述或打字作答、本地模型极速语义高亮对照与免动手全双工语音私教。

### 2. 智能分级本地语音识别（Whisper STT）与神经语音朗读
- **硬件 + 场景双维度自动分级**（`overlays/desktop-local-whisper-stt.ts`）：
  - 默认 `auto`（智能分级）：高配机（≥ 8 核 & ≥ 8 GB 内存）在悬浮快问/日常对话自动用 `Whisper Small`，在 CUE 答题卡/语音陪练自动用 `Whisper Large v3 Turbo`；标准配置自动降档为 `Base` / `Small`，避免卡顿。
  - 支持 `Large v3 Turbo`、`Medium`、`Small`、`Base`、`Tiny` 5 档本地 ONNX 模型（经本地 Node 代理缓存至磁盘，上限 1.5 GB），切换模型前自动 `dispose()` 释放旧内存；若本机安装 `mlx-whisper` 则自动优先走 Apple Silicon GPU。
- **防幻觉与中英混说优化**（`overlays/desktop-whisper-stt.worker.ts`）：默认 `auto` 语言检测，内置 RMS 静音过滤、静音裁剪、峰值归一化、`condition_on_previous_text: false`、`temperature: 0`、`no_repeat_ngram_size: 4` 及重复片段清洗，根治说英文时抽搐输出重复中文的问题。

### 3. 本地 AI 工作台与全页悬浮快问
- **本地与云端统一接入**：零 CORS 自动探测本机 LM Studio / Ollama 服务及自定义云端 API 档案，支持任务级模型路由。
- **完整工作台套件**：内置独立画布（`desktop-ai-canvas.tsx`）、本地知识库 RAG、长期记忆库（`ai-memory-store.cjs`）、角色市场（`ai-persona-store.cjs`）、多模型同题竞技场（`desktop-ai-power-tools.tsx`）、MCP 工具管理（`mcp-manager.cjs`）与 Agent 工具微内核（`agent-harness.cjs`）。
- **随处悬浮快问（`⌘J`）与划词浮条**：在任意页面划词即可解释、制 CUE 卡或出变式题，支持切页/切卡自动隔离上下文，并可弹出原生置顶小窗。

### 4. 专注中心、课表灵动岛与 JackYun Companion v2.5.0
- **原生多预设悬浮窗**：提供课表灵动岛、专注守护、AI 快问、快捷指南等独立置顶小窗（`/float/*`）。
- **SEIUE 课表自动同步与变动检测**：自动同步课程与截止时间，检测调课、换教室或换老师。
- **JackYun Companion 浏览器扩展（`v2.5.0`）**：全面直连本机 `127.0.0.1:45817`，内置 5 套开源净网规则与「在此网站暂停一次」临时放行，支持专注网页拦截、网页笔记剪藏、悬浮 AI 快问互通与 SEIUE 登录态自动续期。

### 5. 本地 SQLite 存储、沙箱插件平台与安全更新
- **SQLite 主源与一体化备份**：学习状态（`learning.sqlite`）、CUE 图片（`cue-images.sqlite`）、专注数据（`focus.sqlite`）、Companion 收件箱（`companion-inbox.sqlite`）与插件隔离库均支持一键全量导出与导入前预览恢复。
- **空源沙箱插件平台（SDK v1.3.0）**：禁用 `allow-same-origin`，通过 `postMessage` 能力桥接与独立模块存储运行插件，详见 [PLUGIN_SPEC.md](./PLUGIN_SPEC.md) 与 [docs/plugin-sdk.md](./docs/plugin-sdk.md)。
- **Tauri 看门狗与验签热更新**：本地服务崩溃自动拉起与版本回退、滚动日志（`<app_data_dir>/logs/desktop.log`）、SHA-256 + Ed25519 验签更新包与网页热重启。

---

## 本地开发与构建

环境要求：Apple Silicon Mac、Xcode Command Line Tools、Rust、Node 22+，以及独立的 macOS ARM64 Node 可执行文件（用于随应用打包）。

```sh
# 1. 安装依赖并拉取固定基线 Portal
npm ci
npm run fetch:portal
npm ci --prefix website/jackyun-portal

# 2. 注入桌面端 overlays 并构建 Portal
npm run build:portal

# 3. 准备独立运行时与打包资源
JACKYUN_NODE_BINARY=/path/to/official/node/bin/node npm run prepare:portal

# 4. 启动 Tauri 开发模式
npm run dev
```

同步最新 Portal 构建到已打包的本地 `JackYun Desktop.app`（开发快速验证）：

```sh
npm run build:portal && \
JACKYUN_NODE_BINARY=/tmp/jackyun-portable-node npm run prepare:portal && \
rsync -a --delete src-tauri/resources/portal/ "src-tauri/target/release/bundle/macos/JackYun Desktop.app/Contents/Resources/resources/portal/"
```

### 常用工程命令

```sh
npm test                  # 运行自动化回归测试
npm run version:status    # 检查版本单一真源与双轨文档是否同步
npm run version:sync      # 从 releases.json 同步版本号与 CHANGELOG / RELEASE_NOTES
npm run pack:portal       # 打包独立网页热更新包到 dist-packages/
npm run pack:sample       # 打包示例沙箱模块到 dist-packages/
```

> `build:portal` 默认使用离线占位地址，不会将 `.env` 或私密密钥打包进客户端。完整版本发布流程见 [docs/version-management.md](./docs/version-management.md)，数据盘点见 [docs/data-inventory.md](./docs/data-inventory.md)。
