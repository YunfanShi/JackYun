# Mobile Continuity development update

This document describes the source implementation after Android 0.5.11. It is
not a release announcement.

## Entry points

- Android bundled offline workbench: Today, CUE, timetable, focus, notes.
  The top-right sync button opens the Mac connection panel.
- Android Notes → Document Studio: local multi-page scans, photo/PDF import,
  crop/deskew, handwritten markup, PDF export and Android sharing.
- Android home screen: add the JackYun study widget to launch CUE, tasks or
  Document Studio.
- Connected Mac: the mobile `/m` workspace has an AI conversation view with Mac
  model discovery. On wider windows, AI and Markdown notes can be edited side by
  side. The full desktop AI workspace can open the same conversation.
- Mac dashboard: receive a mobile learning handoff; continue an exact note or
  CUE rather than searching by its title. Mac Notes can send a note back to
  Android. A CUE can be sent from the responsive review workspace.

## Data and conflict rules

The Mac is authoritative; the Android cache and its operation outbox do not
replace the Mac database. The private Android cache is available only in a
dedicated WebView with the bundled app-assets origin and no network or iframe
access. Online pages cannot read or write that native cache; compatible web
clients retain their separate origin-scoped browser outbox. The pack includes up to 250 recent Markdown notes
with a 96 KiB per-note and 4 MiB aggregate raw-content limit. The UI reports
omitted notes rather than pretending every file is available offline. The
mobile note editor persists drafts locally and explicitly saves operations to
the queue. Sync uses a content revision (SHA-256), not merely time. A changed
or deleted original on Mac generates a distinct mobile conflict copy in the
Mac notes directory; retries are acknowledged idempotently. The sync screen
retains conflict metadata. The online note editor also supports conditional
writes, and a conflict draft can be saved as a separate file.

Handoff is an explicit checkpoint for a specific CUE or note, not remote
control or migration of all editor state. It retains the latest requested
checkpoint. CUE history and note edits are synced before the checkpoint.
Disconnected AI does not run a Mac model on Android; it needs a reachable Mac.

## Connection and trust

See [LAN security](lan-connection-security.md) for paired identities,
reconnection, revocation, trusted TLS certificates, and launch routing.
Default LAN transport is HTTP, **not encrypted**. Configure TLS and client
certificate trust before using it on an untrusted network. Automatic local CA
provisioning is not included.

## Document limitations

Local scanner drafts persist on Android. Automatic edge detection requires
visual confirmation and allows manual four-corner adjustment. Exported PDF
annotations are flattened into a new document; the original PDF is not
overwritten and its searchable text layer is not preserved in the exported
copy. The online Scanner handoff can select multiple images and tracks Mac
receipt page-by-page. Local draft batches are not automatically attached to
a live Mac scanner session.

## Verification

Run `node --test tests/offline-notes-handoff.test.mjs tests/offline-pack.test.mjs tests/android-offline-workbench.test.mjs tests/mobile-ai-workspace.test.mjs tests/lan-host-gateway.test.mjs`.
The Android document geometry regression is in
`tests/android-document-geometry.kt`. Run the production portal build and the
complete Android Gradle build before release. A successful standalone Kotlin
and resource compilation does not establish a successful APK install;
physical Wi-Fi migration, certificate trust, camera, stylus and widget
behavior require device testing.

## Reliability and learning workspace iteration

- The offline workbench exposes the native connection state and privacy-safe
  diagnostic history, with retry and share actions. A corrupt outbox blocks
  new writes rather than discarding pending data. Acknowledged operations are
  removed individually; failed/blocked operations remain available.
- Graded reviews use the existing desktop FSRS scheduler on Mac. The CJS
  runtime is generated from the same TypeScript source during portal build
  (`node scripts/build-cue-fsrs-runtime.mjs --check` checks source parity).
  The phone's daily review cap defaults to 25, can be adjusted or disabled,
  and does not modify FSRS due dates, suspend cards, or create new CUEs.
- Cached CUE, tasks and notes are searchable. The offline runner remembers the
  card position and hides its answer after restart. Tasks support date,
  subject, planned duration and priority; cached exam tracks include actual
  paper counts and exam times. This remains a bounded cache, not the full
  desktop database.
- Mobile AI uses native file selection, rear-camera photos, shared Mac
  conversations/models and document extraction. A model must explicitly
  declare image support before it is offered picture input; Android system
  dictation is separate from Mac AI and may use a network service.
- The original PDF remains intact when exporting a flattened annotated copy.
  The local document workspace has page navigation, zoom and pan.

Current deployment limitations: HTTPS configuration and device certificate
trust are manual; cloud fallback is not an internet tunnel to a private Mac.
The canonical PQ bank currently belongs to the portal workspace storage, not
the LAN SQLite cache. A new mobile PQ session uses the existing bank when
available; syncing that bank across Mac and Android is not guaranteed by the
offline pack. Neither the source changes nor standalone compilation alone
prove behavior on physical devices; do not advertise a tested release before
building both clients and running device tests.

### Sync recovery center

The offline Mac tab now distinguishes connection success from successful
delivery. The gateway returns per-operation rejection codes without exposing
internal exceptions or note bodies. A partially acknowledged push updates the
cache but reports a sync error; unconfirmed records stay queued. The recovery
center displays pending records, supports explicit per-record removal, and
offers a new status operation for a lost-response/new-task state conflict.
Task updates compare the original cached revision when available, rather than
relying solely on phone clock time.

The user can share a JSON backup of the pending queue (up to 4 MiB) or restore
it through Android's system file picker. Recovery requires the original Mac
host ID, a valid backup and an empty current outbox; it never replaces a
nonempty or damaged queue. Backups contain personal learning data, not
connection credentials, and should be stored privately. Unsaved drafts are
not included. An explicit verified-pair navigation action can open the Mac
workspace while preserving unconfirmed local operations.

Automatic sync is paused while viewing CUE or notes, and failed attempts back
off. Permanent failures require manual review. Editing still pauses during
an actual in-flight sync to protect the outbox. Real device recovery and
Android system share/picker behavior require device acceptance testing.

For local Android builds, use `android/build-local.sh` (Java 17 is selected
on macOS and the Gradle daemon is pinned to Java 17).

The offline focus timer now schedules an Android system alarm without an
exact-alarm permission. Pausing/resetting cancels it; the receiver and the
WebView share a completion receipt to prevent duplicate notifications. Android
may delay the inexact reminder during power-saving mode, and notification
permission is required. A device reboot/force stop can remove the alarm; the
local timer restores and reschedules when the app reopens.
