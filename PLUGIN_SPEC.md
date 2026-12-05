# JackYun Desktop Plugin Specification (v1 / SDK v2.0)

JackYun Desktop uses a **Web-Frontend + Polyglot Native Backend (Sidecar)** architecture.
A plugin is a self-contained directory (or `.tar.gz` archive hosted on a GitHub Plugin Registry) whose web UI runs in an isolated sandbox while heavy logic runs in any native runtime (**Python 3, Node.js, C/C++/Rust/Go binary, Java, or .NET/C#**).

## 1. Directory Layout

```text
my-plugin-1.0.0/
├── manifest.json          # Required metadata, permissions, backend config, SHA-256 file map, optional Ed25519 signature
├── index.html             # Frontend UI entry (includes <script src="/__desktop/v1/sdk.js"></script>)
├── assets/                # Optional static CSS/JS/images declared in manifest.files
└── backend/               # Optional native backend process
    └── server.py          # Or server.js / native binary / app.jar / App.dll
```

## 2. `manifest.json` Schema (`format: 1`)

```json
{
  "format": 1,
  "id": "my-study-plugin",
  "name": "My Study Plugin",
  "description": "Concise description of what this plugin does.",
  "version": "1.0.0",
  "kind": "module",
  "entry": "index.html",
  "minDesktopVersion": "0.1.0",
  "capabilities": ["ui", "storage", "backend"],
  "permissions": ["module-storage", "native-backend"],
  "ui": {
    "title": "My Study Plugin",
    "entry": "index.html",
    "surface": "workspace",
    "icon": "terminal",
    "category": "study"
  },
  "backend": {
    "runtime": "python3",
    "entry": "backend/server.py",
    "args": [],
    "healthPath": "/health"
  },
  "files": {
    "index.html": "<sha256-hex>",
    "backend/server.py": "<sha256-hex>"
  }
}
```

### Supported `capabilities`
- `ui`: Renders a frontend view (`workspace` full canvas or `widget` floating capsule).
- `storage`: Isolated per-plugin SQLite KV database.
- `widget`: Renders as a collapsible floating pill in the desktop corner.
- `backend`: Managed by JackYun's Polyglot Sidecar Supervisor.

### Supported `permissions`
- `module-storage`: Access `JackYunDesktop.storage.*`.
- `read-cues`: Read-only access to the user's SQLite CUE review bank (`JackYunDesktop.cues.*`).
- `lan-sync`: Access LocalDrop & LAN sync hub (`JackYunDesktop.lan.*`).
- `power-control`: Access macOS native `caffeinate` Keep Awake (`JackYunDesktop.power.*`).
- `local-llm`: Access Zero-CORS Local AI Bridge (`JackYunDesktop.ai.*` → LM Studio / Ollama / llama.cpp / MLX).
- `native-backend`: Spawn and proxy requests to the plugin's declared `backend` process (`JackYunDesktop.backend.*`).

### Supported `backend.runtime` Values
- `python3`: Runs via `/usr/bin/python3 <entry>`
- `node`: Runs via JackYun's bundled portable Node.js runtime
- `binary`: Runs a compiled native macOS ARM64 executable (C, C++, Rust, Go, Swift)
- `java`: Runs via `java -jar <entry>`
- `dotnet`: Runs via `dotnet <entry>`

### Sidecar Environment Contract
JackYun Desktop injects the following environment variables into every backend process:
- `JACKYUN_PLUGIN_PORT`: Assigned free `127.0.0.1` loopback port (bind ONLY to `127.0.0.1`).
- `JACKYUN_PLUGIN_TOKEN`: Per-process random hex secret; verify incoming header `X-JackYun-Plugin-Token`.
- `JACKYUN_PLUGIN_DATA_DIR`: Persistent writable directory for the plugin's own databases/files.
- Health endpoint (`GET /health` by default): Return HTTP `200` when ready to accept traffic.

## 3. Future GitHub Plugin Registry (`registry.json`)

When publishing plugins in a dedicated GitHub repository (e.g. `JackYun-Plugins`), maintain a root `registry.json`:

```json
{
  "schema": 1,
  "updatedAt": "2026-12-06T00:00:00Z",
  "plugins": [
    {
      "id": "python-study-engine",
      "name": "Python Study Engine",
      "version": "1.0.0",
      "description": "Native Python 3 backend for spaced-repetition math & statistics.",
      "category": "study",
      "runtime": "python3",
      "downloadUrl": "https://github.com/<owner>/JackYun-Plugins/releases/download/v1.0.0/python-study-engine-1.0.0.tar.gz",
      "sha256": "<archive-sha256-hex>"
    }
  ]
}
```
