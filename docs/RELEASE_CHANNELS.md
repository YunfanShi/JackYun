# JackYun Three-Track Release & Data Isolation (`Stable` / `Beta` / `Dev`)

JackYun Desktop separates daily study data from experimental development using three physically isolated release tracks. All three apps can be installed and run **simultaneously** on the same Mac without SQLite conflicts or port collisions.

| Track | App Name | Bundle ID | Local Port | LAN Port | Isolated Data Directory | Git Branches | Update Channel |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **Stable** | `JackYun Desktop` | `top.jackyun.desktop` | `45817` | `45820` | `~/Library/Application Support/top.jackyun.desktop` | `main` | Stable releases (`vX.Y.Z`) only |
| **Beta** | `JackYun Beta` | `top.jackyun.desktop.beta` | `45822` | `45825` | `~/Library/Application Support/top.jackyun.desktop.beta` | `release/*` | Stable + `-beta.*` prereleases |
| **Dev** | `JackYun Dev` | `top.jackyun.desktop.dev` | `45827` | `45830` | `~/Library/Application Support/top.jackyun.desktop.dev` | `develop`, `feature/*` | All releases (`-dev.*`, `-beta.*`, Stable) |

## Commands

```bash
# Run isolated development instance (port 45827, separate SQLite)
npm run dev:dev

# Run isolated beta instance (port 45822, separate SQLite)
npm run dev:beta

# Build standalone .app bundles per channel
npm run build:dev
npm run build:beta
npm run build:stable
```

## Release Promotion Pipeline

1. **Dev (`develop` / `feature/*`)**: Experiment freely in `JackYun Dev` with isolated `learning.sqlite` and mock/copied study data.
2. **CI Automated Verification**: Run `npm run test` (including `deepseek-tools`, `ui-anti-twitch`, `release-channels`, SQLite migration & FSRS tests).
3. **Beta (`release/*`)**: Build `JackYun Beta` (`vX.Y.Z-beta.1`) for real-world daily verification before touching Stable.
4. **Stable (`main`)**: Snapshot SQLite, verify migration idempotency, tag `vX.Y.Z`, and publish via GitHub Releases with atomic swap + health-check rollback.
