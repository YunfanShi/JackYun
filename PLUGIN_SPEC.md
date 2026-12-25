# JackYun Desktop Plugin Specification (v1 / SDK v2.3)

JackYun Desktop uses a **Universal Extension Host** architecture (inspired by VS Code): plugins are **not limited to HTML**. You can mount:
- **Native macOS `.app` software** (e.g. `JackYun Scanner.app`, Obsidian, VS Code, Blender)
- **Compiled native binaries & CLI tools** (Swift, Rust, Go, C/C++, `ffmpeg`)
- **Local scripts** (`python3`, `node`, `zsh`, `bash`, `osascript`, `swift`)
- **URL Scheme deep-link integrations** (`obsidian://`, `vscode://`, `raycast://`, `shortcuts://`)
- **Web-Frontend + Polyglot Sidecar Backends** (Python 3, Node.js, binary, Java, .NET)
- **MCP Servers & Markdown Prompt Skills**

## 1. Directory Layout

```text
my-plugin-1.0.0/
├── manifest.json          # Required metadata, permissions, nativeApp/backend/contributes config, SHA-256 file map
├── index.html             # Frontend UI entry (auto-generated in Obsidian Glass style if omitted for native apps)
├── assets/                # Optional static CSS/JS/images declared in manifest.files
└── backend/               # Optional persistent sidecar backend process
    └── server.py          # Or server.js / native binary / app.jar / App.dll
```

## 2. `manifest.json` Schema (`format: 1`)

```json
{
  "format": 1,
  "id": "jackyun-scanner",
  "name": "JackYun Scanner · 4K 试卷扫描",
  "description": "Apple Silicon 原生 Swift/Metal 文档扫描软件插件，联动 Google Drive 自动归档。",
  "version": "1.0.0",
  "kind": "module",
  "entry": "index.html",
  "minDesktopVersion": "0.4.0",
  "capabilities": ["ui", "storage", "command", "native-app", "cloud-sync"],
  "permissions": ["native-app-launch", "google-drive", "filesystem-export", "camera-device", "module-storage"],
  "ui": {
    "title": "JackYun Scanner · 4K 试卷扫描",
    "entry": "index.html",
    "surface": "workspace",
    "icon": "document_scanner",
    "accent": "#60a5fa",
    "category": "native-software"
  },
  "nativeApp": {
    "kind": "macos-app",
    "appPath": "/Applications/JackYun Scanner.app",
    "fallbackPaths": ["~/Applications/JackYun Scanner.app"],
    "bundleId": "com.jackyun.scanner",
    "processName": "JackYun Scanner"
  },
  "contributes": {
    "commands": [
      {
        "id": "jackyun-scanner.launch",
        "title": "启动原生 4K 试卷扫描仪",
        "icon": "document_scanner",
        "shortcut": "⌘⇧S",
        "action": "native-launch",
        "args": ["--auto-upload"]
      }
    ]
  },
  "files": {
    "index.html": "<sha256-hex>"
  }
}
```

### Supported `capabilities`
- `ui`: Renders a frontend view (`workspace` full canvas or `widget` floating capsule).
- `storage`: Isolated per-plugin SQLite KV database.
- `widget`: Renders as a collapsible floating pill in the desktop corner.
- `command`: Contributes commands into the `⌘K` / `⌘⇧P` Global Command Palette (`contributes.commands`).
- `native-app` / `cli-tool`: Launches and monitors native macOS apps, binaries, CLI tools, scripts, or URL schemes via `nativeApp`.
- `cloud-sync`: Integrates with JackYun Desktop's unified Google Drive dual-engine sync & `⌘1`–`⌘6` quick-save path presets.
- `backend` / `agent-tools`: Managed by JackYun's Polyglot Sidecar Supervisor and Agent Harness.

### Supported `permissions`
- `module-storage`: Access `JackYunDesktop.storage.*`.
- `native-app-launch`: Launch, inspect status, and stop the declared `nativeApp` via `JackYunDesktop.native.*`.
- `google-drive`: Read/write shared Google Drive config, switch `⌘1`–`⌘6` quick-save presets, run OAuth 2.0 PKCE, and upload files via `JackYunDesktop.drive.*`.
- `filesystem-export` / `camera-device`: Declared for native export & local UVC camera workflows.
- `read-cues`: Read-only access to the user's SQLite CUE review bank (`JackYunDesktop.cues.*`).
- `lan-sync`: Access LocalDrop & LAN sync hub (`JackYunDesktop.lan.*`).
- `power-control`: Access macOS native `caffeinate` Keep Awake (`JackYunDesktop.power.*`).
- `local-llm`: Access Zero-CORS Local AI Bridge (`JackYunDesktop.ai.*`).
- `native-backend`: Spawn and proxy requests to the plugin's declared `backend` process (`JackYunDesktop.backend.*`).
- `island-live` / `notes-vault` / `notifications`: Dynamic Island live activity, Notes Vault, and macOS native notifications.

### Supported `nativeApp.kind` Values
- `macos-app`: Native macOS `.app` bundle (launched via `/usr/bin/open -a <appPath> --args ...`, status checked via `pgrep`).
- `binary` / `cli`: Native compiled binary (Swift, Rust, Go, C/C++) or CLI executable, returning `stdout`/`stderr` or running detached.
- `script`: Local script executed via `python3`, `node`, `zsh`, `bash`, `sh`, `osascript`, or `swift`.
- `url-scheme`: Deep-link protocol integration (e.g. `obsidian://`, `vscode://`, `raycast://`, `shortcuts://`).

### Supported `backend.runtime` Values
- `python3`, `node`, `binary`, `java`, `dotnet`

### Sidecar Environment Contract
JackYun Desktop injects the following environment variables into every backend process:
- `JACKYUN_PLUGIN_PORT`: Assigned free `127.0.0.1` loopback port (bind ONLY to `127.0.0.1`).
- `JACKYUN_PLUGIN_TOKEN`: Per-process random hex secret; verify incoming header `X-JackYun-Plugin-Token`.
- `JACKYUN_PLUGIN_DATA_DIR`: Persistent writable directory for the plugin's own databases/files.
- Health endpoint (`GET /health` by default): Return HTTP `200` when ready to accept traffic.

## 3. SDK v2.3 JavaScript Bridges (`window.JackYunDesktop`)

- `JackYunDesktop.native.status()` / `launch(args)` / `stop()`
- `JackYunDesktop.drive.status()` / `saveConfig(patch)` / `selectPreset({ presetId, hotkeyIndex })` / `startOAuth(clientId, clientSecret)` / `disconnectOAuth()` / `uploadFile(filePath, presetId)` / `pickFolder()` / `pickFile()` / `revealFile(path)` / `openFile(path)`
- Shared configuration path synced live with native `JackYun Scanner.app`:
  - `~/Library/Application Support/JackYunScanner/google-drive-config.json`
  - `~/Library/Application Support/JackYunScanner/export-history.json`

---

## 7. Platform Mesh 与跨设备接力标准（v1.0）

所有需要**跨设备协同（Mac ↔ 手机 / 平板 / Android）**或提供**本地后端 Sidecar**的插件，均通过统一的 **JackYun Platform Mesh**（`src/platform-mesh.cjs`）接入，无需自建局域网端口、二次扫码或独立鉴权。

插件可在 `manifest.json` 中声明可选的 `mesh` 字段：

```json
{
  "mesh": {
    "serviceId": "my-plugin",
    "exposedToLan": true,
    "requiredCapabilities": ["camera.rear"],
    "publishes": ["plugin.my-plugin.completed"],
    "subscribes": ["continuity.handoff"],
    "commands": [
      { "action": "plugin.my-plugin.run", "tier": "control" }
    ]
  }
}
```

- **本地服务反向代理**：向 `POST http://127.0.0.1:45817/__desktop/v1/mesh/services/register` 注册后，已认证的局域网手机/平板可直接通过 `/__svc/<serviceId>/*` 访问，网关自动注入内部令牌并校验 7 天 LAN 会话。
- **实时事件总线**：通过 `/__mesh/events`（SSE + `Last-Event-ID` 断线补发）订阅或发布 `plugin.<id>.*` / `continuity.*` 事件。
- **双向远程控制**：通过 `/__desktop/v1/mesh/commands` 与 `/commands/ack` 在 Mac 与移动端之间收发带权限分级（`read` / `control` / `privileged`）的远程指令。
- **跨设备共享状态**：通过 `/__desktop/v1/mesh/state` 读写带乐观锁版本号（CAS）与 TTL 的命名空间状态。

完整接口与安全边界定义见 [`docs/PLATFORM_MESH_SPEC.md`](./docs/PLATFORM_MESH_SPEC.md)。
