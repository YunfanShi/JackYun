# JackYun Plugins

Official plugin packages and the GitHub plugin registry (`registry.json`). Plugins declare target platforms (`macos`, `web`, `android`) and per-file SHA-256 hashes in `manifest.json`.

## Included Plugins

| ID | Description | Platforms |
| --- | --- | --- |
| `bionic-reader` | Bionic Reading text formatter | macOS, Web, Android |
| `class-island` | Floating timetable status bar | macOS, Web, Android |
| `cue-explorer` | Local SQLite CUE inspector & search | macOS, Web |
| `deep-calmness` | Ambient soundscape generator | macOS, Web, Android |
| `jackyun-scanner` | Native bridge to JackYun Scanner 4K | macOS |
| `keep-awake` | macOS `caffeinate` sleep prevention | macOS |
| `lan-file-drop` | LocalDrop LAN file transfer | macOS, Web |
| `lan-music-sync` | Synchronized LAN music playback | macOS, Web |
| `local-llm-studio` | Local LLM runtime manager (LM Studio / Ollama / MLX) | macOS, Web |
| `pomodoro-focus` | Floating Pomodoro timer | macOS, Web, Android |
| `python-study-engine` | Sandboxed Python calculation sidecar | macOS, Web |
| `sample-notes` | Scratchpad reference plugin | macOS, Web, Android |

## Packaging

After editing or adding a plugin under `plugins/<id>/`, regenerate hashes, tarballs, and `registry.json`:

```bash
npm run pack:plugins
```

Outputs are written to `plugins/registry.json` and `dist-packages/plugins-release/`. See [`../PLUGIN_SPEC.md`](../PLUGIN_SPEC.md) for the manifest format and host APIs.
