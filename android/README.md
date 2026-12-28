# JackYun Android

Native Kotlin shell for Android (API 24+) supporting both cloud mode (`jackyun.top`) and direct Mac LAN mode.

## Capabilities

- **Dual-Mode Routing** — Connects to `jackyun.top` by default or pairs with a Mac running JackYun Desktop LAN Host (`:45820`).
- **Auto-Discovery & Reconnect** — Combines Bonjour/mDNS with concurrent hotspot/Wi-Fi IP probing (`probeHotspotLanHosts`) so discovery works on campus networks that block multicast. Automatically re-probes on Wi-Fi ↔ Personal Hotspot handoffs.
- **Responsive Shell** — Phones route to the `/m` mobile interface; tablets/foldables open the full multi-pane workspace.
- **Native Bridges** — Persistent WebView cookies, offline cache & auto-reconnect guard page, `DownloadManager` integration, camera/file uploads, focus `FLAG_KEEP_SCREEN_ON`, and system notifications.
- **Security** — Enforces HTTPS for public hosts (`jackyun.top`, `github.com`, `supabase.co`, `googleapis.com`), restricts cleartext HTTP to private LAN subnets, and disables `allowBackup`.

## Build

Requires JDK 17 and Android SDK 35.

```bash
cd android
./build-local.sh :app:assembleDebug
# Or build a signed production APK:
./build-local.sh :app:assembleRelease
```

Debug output: `android/app/build/outputs/apk/debug/app-debug.apk`. Release output: `android/app/build/outputs/apk/release/app-release.apk`.

The local build helper selects Java 17 on macOS even when the shell defaults to a newer JDK. The Gradle daemon is also pinned to 17; on other platforms set JAVA_HOME to an installed JDK 17.

For release signing, set `ANDROID_KEYSTORE_PATH`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`, and `ANDROID_REQUIRE_RELEASE_SIGNING=true`.
