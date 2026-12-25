<div align="center">

# JackYun

**Local-first study workspace for macOS, Web, LAN Mobile, and Android.**

[![Release](https://img.shields.io/github/v/release/YunfanShi/JackYun?style=flat-square&color=111827)](https://github.com/YunfanShi/JackYun/releases/latest)
[![Platform](https://img.shields.io/badge/platform-macOS%20arm64%20%7C%20Web%20%7C%20Android-3b82f6?style=flat-square)](https://github.com/YunfanShi/JackYun/releases)
[![Companion](https://img.shields.io/badge/companion-v2.6.0-6366f1?style=flat-square)](https://github.com/YunfanShi/JackYun/releases/latest)

**English** · [简体中文](./README.zh-CN.md)

[Download](#installation) · [Architecture](#architecture) · [LAN & Mobile](#mac-lan-server--mobile-m) · [Plugins](#plugins) · [Development](#development) · [Changelog](./CHANGELOG.md)

</div>

---

JackYun combines spaced-repetition flashcards (FSRS), task and timetable scheduling, Markdown notes, local/cloud LLM tooling, focus blocking, and a local music player in a single local-first desktop app. Data is stored locally in SQLite (WAL + FTS5) and plain Markdown files, with optional LAN serving to phones/tablets, Google Drive sync, and snapshot backups.

## Modules

- **CUE & FSRS Review** — Spaced-repetition cards with KaTeX math, image attachments, similarity deduplication, exam timer, and FTS5 trigram search.
- **Tasks & Timetable** — Natural-language task entry (time ranges, priorities, RRULE recurrence), per-subject subtask splitting, 7-day trash, merge undo, and SEIUE timetable sync.
- **AI Workbench** — Connects to local runtimes (LM Studio, Ollama, MLX) or OpenAI-compatible APIs. Supports RAG over local notes/PDFs, persistent memory, MCP tools, Whisper STT, and Edge Neural TTS.
- **Focus & Blocking** — Pomodoro timer, ambient noise, macOS app/site blocking with community rulesets (Clash / v2fly / Surge / Hosts), and floating timetable/focus windows.
- **Music Studio** — Local audio library with dual-deck crossfade, macOS media key integration, and NetEase / LRCLIB synced lyrics.
- **Companion Extension (`v2.6.0`)** — Chrome/Edge extension adding a ChatGPT Feynman review split panel (marking-point tracking, spoiler masking), web clipper, and focus block overlay.
- **JackYun Scanner 4K** — Companion macOS native app (Swift / Metal / CoreML) for A4 exam paper scanning, OCR, and direct crop-to-CUE export.

## Installation

Prebuilt binaries and `SHA256SUMS.txt` are published on [GitHub Releases](https://github.com/YunfanShi/JackYun/releases/latest).

| Target | Artifact | Requirements |
| --- | --- | --- |
| **macOS Desktop** | `JackYun-Desktop-0.4.7-macos-arm64.dmg` | Apple Silicon, macOS 14+ |
| **Web / Self-Hosted** | `jackyun-web-0.4.7.tar.gz` | Node.js 22+ or Docker |
| **Android** | `JackYun-Android-0.4.7-universal.apk` | Android 7.0+ (API 24+) |
| **Browser Extension** | `jackyun-companion-v2.6.0.zip` | Chrome / Edge (MV3) |

### macOS

1. Open `JackYun-Desktop-0.4.7-macos-arm64.dmg` and drag **JackYun Desktop** to `Applications`.
2. Because the build is ad-hoc signed, run the bundled `首次无法打开修复.command` once if Gatekeeper blocks first launch.
3. Subsequent updates can be installed in-app via **Settings → Update** (atomic `.app` swap with automatic rollback on failed health check).

### Web / Self-Hosted

```bash
tar -xzf jackyun-web-0.4.7.tar.gz -C jackyun-web
cd jackyun-web
node start.cjs
```

Open `http://127.0.0.1:45817/dashboard`. Set `JACKYUN_WEB_PASSCODE` to require login on LAN/remote access. See [`web/README.md`](./web/README.md) for Docker Compose and environment variables.

### Android

Install `JackYun-Android-0.4.7-universal.apk`. Supports both cloud mode (`jackyun.top`) and direct connection to a Mac running LAN mode via Bonjour or hotspot probing. See [`android/README.md`](./android/README.md).

## Mac LAN Server & Mobile (`/m`)

Enable **LAN Host** from the bottom-right status pill or **Settings → LAN** to expose your Mac's local instance on port `45820` over Wi-Fi or Personal Hotspot:

- Filters VM/VPN interfaces (`utun`, Parallels, Docker) and ranks real Wi-Fi / Hotspot endpoints.
- Pairs via one-time QR token or rate-limited 6-digit PIN with persistent device sessions.
- Phones open the dedicated `/m` interface (Today, CUE flashcards, AI chat, Focus, Music remote, 64 MB file transfer, clipboard relay, camera-to-CUE).
- Includes offline read cache, weak-network degradation, exponential-backoff reconnect, and an offline mutation queue.

## Plugins

Official plugins live in [`plugins/`](./plugins/) with SHA-256 manifests and a unified [`plugins/registry.json`](./plugins/registry.json). They can be installed and updated directly from GitHub inside the app.

See [`plugins/README.md`](./plugins/README.md) and [`PLUGIN_SPEC.md`](./PLUGIN_SPEC.md).

## Architecture

```text
JackYun/
├── src/                # Node.js local server (SQLite WAL/FTS5, AI bridge, LAN gateway, sync, plugins)
├── src-tauri/          # Tauri 2 macOS shell (Rust, native windows, tray, updater)
├── overlays/           # Desktop/Web React overlays, /m mobile app, Companion MV3 extension
├── android/            # Kotlin Android client (Cloud + Mac LAN auto-discovery)
├── web/                # Self-hosted Web/PWA packaging and Docker files
├── plugins/            # 12 official plugins + SHA-256 registry
├── scripts/            # Build, portal adaptation, DMG/tarball/plugin packaging
├── tests/              # Node test runner unit & integration suite
└── docs/               # Architecture notes, data inventory, plugin SDK
```

The Next.js 16 frontend portal lives in [`YunfanShi/YunfanShi.github.io`](https://github.com/YunfanShi/YunfanShi.github.io) and is checked out into `website/` during desktop builds.

## Development

Requires **Node.js 22+** and **Rust** (for Tauri builds).

```bash
# Install dependencies
npm install

# Run unit & CI regression tests
npm test

# Adapt & build Next.js portal (requires website/jackyun-portal)
npm run adapt:portal
npm run build:portal
npm run prepare:portal

# Build Web edition tarball
npm run build:web

# Pack official plugins and refresh registry.json
npm run pack:plugins

# Verify version alignment across package.json, tauri.conf.json, Android, and releases.json
npm run version:check
```

## Documentation

- [Release Notes](./RELEASE_NOTES.md) — user-facing highlights per release
- [Changelog](./CHANGELOG.md) — technical changes by version
- [Architecture](./docs/architecture.md) — runtime boundaries, storage, and IPC
- [Plugin Specification](./PLUGIN_SPEC.md) — manifest schema and host APIs
- [Third-Party Licenses](./THIRD_PARTY_LICENSES.md)
