# Desktop architecture and website dependencies

## Confirmed from the existing code

* `next.config.ts` uses `output: 'standalone'`; the portal includes server components, server actions, route handlers, and a Next.js proxy. A static WebView alone will not preserve them.
* `src/proxy.ts` permits most product pages without an account. The portal layout and dashboard still instantiate the Supabase server client, and some operations, including `src/actions/vocab.ts`, explicitly require an authenticated user and Supabase.
* Browser-local data includes `localStorage` and several separate IndexedDB databases. The offline workspace contains account-specific snapshots and pending cloud mutations; it is not a replacement for a local primary database.
* `src/actions/export.ts` exports cloud tables and requires an authenticated Supabase session. Browser-local databases and files need their own inventory and migration; the existing cloud archive must not be assumed complete.
* Question-bank editing already accepts PNG/JPEG/WebP images as data URLs. `StudyCue` currently has no image field; CUE attachments require explicit data-model, UI, storage, and backup work.
* AI, third-party media, remote resources and cloud integrations continue to need the corresponding network services.

## Boundaries

The native shell manages lifecycle and restricted OS capabilities. The portal runs as a replaceable web application, initially as a Next.js standalone server. A future package manager must install authenticated, versioned packages independently of persistent user data, stage updates and support rollback. A future data service must expose explicit, versioned capabilities rather than unrestricted shared database access.

Tauri plugins are native integrations registered by the application; they do not by themselves implement a dynamically installable application platform. Theia has a richer runtime extension model, but its APIs are primarily designed for IDEs. The sidecar approach preserves the existing website without committing to an IDE-oriented product architecture.

## Open implementation risks

The local server now uses a per-launch session and validates request origins. This does not isolate other processes running as the same user; keep sensitive data out of this prototype. The WebView's local origin must remain stable across updates. Next.js server and assets need to be switched as one consistent version. Existing standalone output can be stale; a new production build is required before making a release. Each application's license and isolation model must be reviewed before distributing it.
