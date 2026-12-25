# JackYun Platform Mesh Specification (v1.0)

`src/platform-mesh.cjs` defines the unified Continuity, Home-Server, and Plugin runtime substrate shared across macOS Desktop, Mac LAN Gateway (`:45820`), Mobile/Tablet Web, Android, Chrome Companion, Watch, and native plugins (such as JackYun Scanner 4K).

Its goal is to provide **one standard set of primitives** so new plugins and cross-device workflows (Mac operating Phone, Phone operating Mac, or Mac acting as a private LAN server) require **zero extra ports, zero extra QR codes, and zero custom auth code**.

---

## 1. Architecture Overview

```text
Mac Host (JackYun Desktop :45817 loopback + :45820 LAN Gateway)
├── Platform Mesh (src/platform-mesh.cjs)
│   ├── 1. Device Registry       (/__desktop/v1/mesh/devices)
│   ├── 2. Service Proxy         (/__svc/<serviceId>/*)
│   ├── 3. Realtime Event Bus    (/__mesh/events, Last-Event-ID replay)
│   ├── 4. Bidirectional RPC     (/__desktop/v1/mesh/commands)
│   └── 5. Shared State KV       (/__desktop/v1/mesh/state, CAS + TTL)
└── Connected Clients (Authenticated via 7-day LAN Cookie or Loopback)
    ├── iPhone / iPad / Android Browser
    ├── JackYun Android Native App
    ├── JackYun Scanner 4K (registered as serviceId: "scanner")
    ├── Chrome Companion Extension
    └── Future Plugins / Sidecars (Python, Swift, Rust, Node)
```

---

## 2. Device Presence & Capability Registry

Every participating device or helper registers its capabilities and refreshes via heartbeat (90s TTL; the Mac host is always online as `mac-host`).

### Endpoints
- `GET /__desktop/v1/mesh/devices?capability=<cap>&all=1`
- `POST /__desktop/v1/mesh/devices/register`
- `POST /__desktop/v1/mesh/devices/heartbeat`

### Standard Capability Names
| Capability | Meaning |
| --- | --- |
| `server.lan` | Hosts the unified `:45820` LAN gateway |
| `db.sqlite` | Owns the primary SQLite WAL + FTS5 database |
| `llm.local` | Can run local inference (LM Studio / Ollama / MLX) |
| `camera.rear` / `camera.front` | Hardware camera capture available |
| `ocr.coreml` | Hardware-accelerated local OCR / document detection |
| `audio.play` / `audio.remote` | Audio playback or remote transport control |
| `clipboard.read` / `clipboard.write` | Cross-device clipboard relay |
| `file.send` / `file.receive` | Streaming LAN file transfer |
| `focus.guard` | System-level focus & distraction blocking |
| `window.native` | Can open native desktop windows / floating islands |
| `plugin.host` | Can run and register local plugin services |

---

## 3. Local Service & Plugin Reverse Proxy (`/__svc/<serviceId>/*`)

Any local native app or plugin sidecar running on `127.0.0.1:<port>` can expose itself to paired LAN devices through the unified gateway without opening firewall ports or showing a second QR code.

### Registration (Mac Loopback Only)
`POST http://127.0.0.1:45817/__desktop/v1/mesh/services/register`

```json
{
  "serviceId": "scanner",
  "pluginId": "jackyun-scanner",
  "title": "JackYun Scanner 4K",
  "port": 54321,
  "token": "internal-random-secret",
  "tokenHeader": "x-jy-token",
  "healthPath": "/ping",
  "capabilities": ["ocr.coreml", "camera.companion"],
  "exposedToLan": true
}
```

### LAN Access
Once registered, any authenticated phone/tablet/Android client can call:
- `GET /__svc/<serviceId>/...`
- `POST /__svc/<serviceId>/...` (supports full streaming uploads)

The LAN gateway automatically:
1. Verifies the client's 7-day LAN session cookie.
2. Rewrites `Host` and `Origin` to `127.0.0.1:<port>` and strips cross-site headers.
3. Injects `<tokenHeader>: <token>` (never exposed to remote clients).

---

## 4. Realtime Event Bus & SSE Replay

Clients subscribe via Server-Sent Events with optional topic prefix filtering and `Last-Event-ID` replay (up to 200 recent events) so brief Wi-Fi/hotspot drops never lose Continuity triggers.

### Endpoints
- `GET /__mesh/events?topics=continuity.,plugin.scanner.&since=<eventId>` (LAN shortcut)
- `GET /__desktop/v1/mesh/events?topics=...&since=...`
- `POST /__desktop/v1/mesh/events/publish`

### Standard Topic Namespaces
| Namespace | Examples |
| --- | --- |
| `device.*` | `device.online`, `device.updated`, `device.offline` |
| `service.*` | `service.registered`, `service.stopped` |
| `continuity.*` | `continuity.camera.request`, `continuity.handoff`, `continuity.clipboard`, `continuity.file.received` |
| `control.*` | `control.media.playpause`, `control.focus.start`, `control.ack` |
| `state.*` | `state.changed` |
| `plugin.<pluginId>.*` | Scoped custom events published by any plugin |

---

## 5. Bidirectional Remote Command RPC

Supports both **Mac → Phone** (e.g. trigger rear camera, open URL, push notification) and **Phone → Mac** (e.g. media control, start focus session, invoke plugin action).

### Permission Tiers
| Tier | Scope | LAN Allowed? |
| --- | --- | --- |
| `read` | Query status, metadata, or active state | Yes |
| `control` | Whitelisted Continuity actions (media, focus, camera, handoff, clipboard) | Yes (paired devices) |
| `privileged` | System/filesystem/shell mutations | **No** (403 over LAN; Mac host approval required) |

### Endpoints
- `POST /__desktop/v1/mesh/commands` — Dispatch command (`action`, `tier`, `targetDeviceId`, `payload`, `timeoutMs`)
- `GET /__desktop/v1/mesh/commands?target=<deviceId>` — Poll queued commands (fallback if SSE reconnected)
- `POST /__desktop/v1/mesh/commands/ack` — Report `dispatched`, `completed`, or `failed` with `result` / `error`

---

## 6. Namespaced Shared State Store (CAS + TTL)

Lightweight cross-device key-value store for live session state (e.g. active exam timer, current reading page, music A-B loop, or plugin state). Every write increments `version` and broadcasts `state.changed`.

### Endpoints
- `GET /__desktop/v1/mesh/state?key=session.reading`
- `GET /__desktop/v1/mesh/state?prefix=plugin.my-plugin.`
- `POST /__desktop/v1/mesh/state`

```json
{
  "key": "plugin.pomodoro.live",
  "value": { "remainingSec": 1420, "running": true },
  "expectedVersion": 3,
  "ttlMs": 3600000
}
```

Passing `expectedVersion` enforces optimistic concurrency control (returns `409 Conflict` if stale).

---

## 7. Plugin Integration Standard

Plugins that participate in cross-device Continuity or run a local sidecar declare an optional `"mesh"` block in `plugins/<id>/manifest.json`:

```json
{
  "id": "my-plugin",
  "version": "1.0.0",
  "mesh": {
    "serviceId": "my-plugin",
    "exposedToLan": true,
    "requiredCapabilities": ["camera.rear"],
    "publishes": ["plugin.my-plugin.ready"],
    "subscribes": ["continuity.handoff"],
    "commands": [
      { "action": "plugin.my-plugin.run", "tier": "control" }
    ]
  }
}
```

See [`../PLUGIN_SPEC.md`](../PLUGIN_SPEC.md) for the complete plugin manifest schema and packaging rules.
