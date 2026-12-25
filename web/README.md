# JackYun Web Edition

Self-hosted Node.js / Docker build of JackYun with PWA support and LAN access for browsers, tablets, and Android clients.

## Quick Start

### Prebuilt Tarball (Node.js 22+)

```bash
tar -xzf jackyun-web-0.4.7.tar.gz -C jackyun-web
cd jackyun-web
node start.cjs
```

Open `http://127.0.0.1:45817/dashboard`, or access the printed LAN address from another device on the same network.

### Docker Compose

```bash
npm run build:web
docker compose -f web/docker-compose.yml up -d --build
```

### Build from Source

```bash
npm install
npm run prepare:portal
npm run build:web
npm run start:web
```

## Configuration

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `45817` | HTTP listen port |
| `HOSTNAME` | `0.0.0.0` | Bind address (`127.0.0.1` for local-only) |
| `JACKYUN_DESKTOP_DATA_DIR` | `~/.jackyun-web-data` | Directory for SQLite DB, notes, plugins, and backups |
| `JACKYUN_WEB_PASSCODE` | *(empty)* | When set, protects access behind `/__web_login` |

## Notes

- Uses the same local SQLite (WAL + FTS5) backend, local/cloud AI bridge, and GitHub plugin registry as the macOS build.
- Supports installing as a standalone PWA via browser "Add to Home Screen".
