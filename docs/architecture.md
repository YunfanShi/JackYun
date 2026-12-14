# JackYun Desktop 架构说明（v0.4.1）

本文档说明 JackYun Desktop 的整体运行架构、本地能力总线、SQLite 数据边界与安全隔离设计。

## 1. 整体分层架构

```text
┌──────────────────────────────────────────────────────────────────┐
│ Tauri 2 Native Shell (src-tauri/src/main.rs, macOS Apple Silicon)│
│  • 生命周期与崩溃自动拉起/回退看门狗 (60s ≤ 3 次)                 │
│  • 原生多预设置顶悬浮窗 (/float/*) 与外链浏览器移交               │
│  • 滚动日志 (<app_data_dir>/logs/desktop.log)                     │
└───────────────────────────────┬──────────────────────────────────┘
                                │ 127.0.0.1:45817 (Per-Launch Token)
┌───────────────────────────────▼──────────────────────────────────┐
│ Embedded Standalone Node Runtime + Next.js Portal (v3.86.2)      │
│  • overlays/* 经 scripts/adapt-portal.mjs 注入前端，不改上游仓库  │
│  • src/desktop-guard.cjs：会话鉴权、同源校验与 /__desktop/v1/*    │
├──────────────────────────────────────────────────────────────────┤
│ 本地能力微服务 (src/*.cjs)                                        │
│  • 数据与备份：learning-db / cue-image-store / unified-backup     │
│  • 本地 AI：local-ai-bridge / desktop-ai-local / agent-harness    │
│             kb-store / kb-rag-engine / ai-memory / ai-persona     │
│             mcp-manager / skills-store                            │
│  • 语音与朗读：stt-api (HF/ORT 代理缓存 1.5GB + mlx_whisper)      │
│               tts-api (Edge Neural TTS 直连)                      │
│  • 专注与课表：focus-db / focus-engine / seiue-api / window-api   │
│  • 扩展与协同：plugin-platform / module-runtime / sidecar-runtime │
│               lan-sync / companion-inbox / companion-web-ai       │
└──────────────────────────────────────────────────────────────────┘
```

## 2. 本地存储与数据边界

桌面端核心数据通过内置 Node 的 `node:sqlite` 持久化在 `<app_data_dir>`，与前端包版本完全物理隔离（网页热更新或回退不覆盖用户数据）：

| 数据库 / 目录 | 职责 | 说明 |
|---|---|---|
| `learning.sqlite` | CUE 卡片、复习记录（`cue_reviews`）、学科目录、学习任务 | 支持 `browser` / `sqlite-primary` 显式切换与迁移前快照保护 |
| `cue-images.sqlite` | CUE 卡片图片附件（单卡最多 50 张，单图上限 50 MB） | 支持单张粘贴与 `desktop-cue-batch-images.tsx` 编号/AI 批量入库 |
| `focus.sqlite` | 专注会话、网站拦截规则、课表展示投影 | `auto_keep_awake` 默认关闭（`PRAGMA user_version >= 2`） |
| `companion-inbox.sqlite` | JackYun Companion v2.4.1 剪藏与待处理资料 | 仅本机配对通信，纳入统一备份 |
| `ai-chats.sqlite` / `kb` / `ai-memory` | 本地 AI 对话、知识库分块索引、长期记忆与角色预设 | 全量离线存储，零云端强依赖 |
| `module-data/<id>/kv.sqlite` | 沙箱插件独立隔离键值库 | 按模块 ID 物理隔离 |
| `whisper-cache/` | 本地 Whisper ONNX 模型与 ORT WASM 磁盘缓存 | 经 `/__desktop/v1/stt/hf/*` 与 `/ort/*` 代理，绕过 WKWebView CORS |

## 3. 语音识别（Whisper STT）分级架构

- **前端路由层（`overlays/desktop-local-whisper-stt.ts`）**：默认 `auto` 模式按硬件能力（`hardwareConcurrency` / `deviceMemory`）和业务场景自动选择模型：
  - `fast`（AI 悬浮快问、AI 工作台日常对话）：高配选 `whisper-small`，标准配置选 `whisper-base`。
  - `accurate`（CUE 答题卡口述作答、CUE 费曼语音陪练）：高配选 `whisper-large-v3-turbo`，标准配置选 `whisper-small`。
- **Worker 执行层（`overlays/desktop-whisper-stt.worker.ts`）**：单线程 WASM 兼容 WKWebView，对 `large` / `medium` 使用 `{ encoder_model: 'q8', decoder_model_merged: 'q4' }`，切换模型前调用 `dispose()` 释放旧实例；推理前执行 RMS 静音拒绝、前后静音裁剪与峰值归一化，解码启用 `condition_on_previous_text: false`、`temperature: 0`、`no_repeat_ngram_size: 4`、`repetition_penalty: 1.15` 并做后处理幻觉清洗。
- **本机 GPU 加速通道（`src/stt-api.cjs`）**：若系统装有 `mlx_whisper` CLI 或本地 Whisper HTTP 服务，可通过 `/__desktop/v1/stt/transcribe` 直接调用 Apple Silicon Metal 加速（默认 `mlx-community/whisper-large-v3-turbo`）。

## 4. 安全与隔离边界

- **本地鉴权**：固定监听 `127.0.0.1:45817`，所有 `/__desktop/v1/*` 写操作受每启动随机会话密钥与同源守卫保护（防跨站网页访问，但不隔离本机同用户的恶意进程）。
- **插件空源沙箱**：扩展模块运行在禁用 `allow-same-origin` 的受控 iframe 中，仅通过 `postMessage` 白名单通道访问声明的 `capabilities`。
- **包验签与回退**：主界面包与插件包均执行 SHA-256 完整性校验、Zip-Slip 路径防护与 Ed25519 签名验证，启动失败自动回退上一健康版本。
- **版本单一真源**：所有工程版本号与双轨更新日志统一由根目录 `releases.json` 经 `npm run version:sync` 生成，避免多处硬编码漂移。
