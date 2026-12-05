# JackYun Desktop

JackYun 的独立 Mac 桌面项目。当前是开发预览版，不应存放敏感数据，也不代表所有网站功能已经离线可用。

网站源代码单独管理，版本固定在 [website-version.json](website-version.json)。当前固定的 GitHub `main` 提交为 `6e8ed228b4d3cb782340ba13a55a86763af019ac`（3.86.2）。`website/` 和 `dist-packages/` 是被 Git 忽略的本地构建副本，不会提交到本仓库。桌面设置适配存放在 `overlays/` 和 `scripts/adapt-portal.mjs`，不会修改上游仓库。

## 构建预览版

需要 Apple 芯片 Mac、Xcode 命令行工具、Rust、Node 22+，以及可以独立运行的 macOS ARM64 Node 可执行文件。Homebrew Node 通常依赖其他动态库，不能直接随应用分发。

```sh
npm ci
npm run fetch:portal
npm ci --prefix website/jackyun-portal
npm run build:portal
JACKYUN_NODE_BINARY=/path/to/official/node/bin/node npm run prepare:portal
npm run dev
```

打包独立本地网页更新包与可交互示例模块（输出到 `dist-packages/`）：

```sh
npm run pack:portal
npm run pack:sample
```

`build:portal` 默认使用无效的云端占位地址进行预览，不会连接真实 Supabase；不能由此推断网站的云端功能或 AI 已经可用。`.env` 文件不会被准备脚本或打包脚本复制；公开的 Next.js 环境变量可能被编译进客户端，不得放入私密密钥。

## 平台底座与当前能力

* **Tauri 进程守护与诊断恢复（`src-tauri/src/main.rs`）**：启动本地 Next.js standalone 服务并保留原有服务端能力；滚动记录子进程日志到 `<app_data_dir>/logs/desktop.log`；运行期内置崩溃自动拉起/回退看门狗（60 秒内最多 3 次防死循环）；端口冲突或启动失败时展示内置诊断恢复页；外部 `https://` 链接安全移交系统默认浏览器打开。
* **统一版本化能力总线（`/__desktop/v1/*`）**：在每启动会话密钥与同源守卫下提供 `/__desktop/v1/health`、`/ __desktop/v1/diagnostics`、`/__desktop/v1/packages`、`/__desktop/v1/storage` 与 `/__desktop/v1/modules/<id>/*`（兼容保留旧 `/__desktop/cue-images`、`/ __desktop/packages`）。
* **软件安装、独立更新与模块扩展运行时**：
  * `src/package-store.cjs`、`src/package-api.cjs`、`src/portal-control.cjs` 与 `src/module-runtime.cjs` 支持网页主包与功能模块的本地安装、启停、更新、回退与卸载，严格校验 SHA-256、桌面核心版本兼容性与 `capabilities` / `permissions` 声明。
  * `jackyun-portal` 更新后可仅热重启本地网页服务并刷新窗口（桌面窗口保持运行，不覆盖用户数据），启动失败时自动回退到上一版本或内置版本。
  * 功能模块支持受控沙箱挂载（`/__desktop/v1/modules/<id>/<entry>`）与独立隔离 SQLite 存储（`<app_data_dir>/module-data/<id>/kv.sqlite`）；附带可交互示例模块 `examples/sample-notes-v1` / `v2` 用于端到端验证。
* **CUE 图片与一体化备份（含导入前预览）**：CUE 学习界面支持选择或粘贴图片（SQLite 存储，备份上限 64 MB）；设置页支持手动学习快照、一体化桌面备份导出（含 CUE 图片、最新学习快照与模块数据）以及**导入前预览与自动快照保护**，原有 AI JSON 导入导出流程完全不变。
* **安全边界与待办**：固定 `127.0.0.1:45817` 仅防其他网页跨域访问，不隔离本机同一用户的恶意进程；远程更新签名、主学习数据完全迁入 SQLite 及正式 DMG 公证留待后续阶段。

运行 `npm test` 验证会话守卫、包存储、模块运行时、CUE 图片、学习快照与一体化备份。架构边界与实测验证报告见 [docs/architecture.md](docs/architecture.md) 与 [docs/feasibility-report.md](docs/feasibility-report.md)。
