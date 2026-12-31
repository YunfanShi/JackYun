# Developer Changelog · JackYun Desktop

> 面向开发者的技术变更日志（由 `releases.json` 自动生成，请勿手工直接编辑）。面向用户的通俗更新说明见 [`RELEASE_NOTES.md`](./RELEASE_NOTES.md)。

- **Current Desktop Version**: `v0.6.8`
- **Portal Base Version**: `v3.86.2`
- **Last Updated**: 2026-12-31

## [v0.6.8] - 2026-12-31

### Independent Quality Audit Remediation (JY-01 to JY-16), Release Gate Hardening & 18/18 Playwright E2E

Remediated all 16 source-level findings from the independent quality audit, hardened Stable release gate & GitHub Actions provenance, fixed duplicate DesktopCueTransfer rendering, and achieved 18/18 Playwright E2E pass.

#### Added
- tests/audit-jy01-jy16.test.mjs: dedicated regression suite covering JY-01 through JY-16.
- src-tauri/src/main.rs: portal-sidecar-owner.json ownership lockfile, PortalLifecycle state machine, and interactive recovery HTML.
- scripts/release-gate.mjs: mandatory L4 Playwright E2E & zero-skip enforcement with release-gate-receipt.json.

#### Changed
- src/unified-backup.cjs: strict VACUUM INTO + PRAGMA quick_check snapshot and staged 9-domain reversible rollback.
- src/remote-updater.cjs: streaming chunked download to disk with live maxBytes abort and free-space check.
- android/app/build.gradle.kts & MainActivity.kt: verified Drop download acknowledgment state machine and release signing enforcement.
- .github/workflows/release-desktop.yml & scripts/release-all.sh: immutable release-manifest.json, draft-staged Stable publishing, and immutable tag protection.

#### Fixed
- src/offline-pack.cjs & overlays/desktop-lan-mobile-dock.tsx: preserved distinct opId CUE reviews, surfaced task conflict UI, and exact omitted counts.
- overlays/desktop-ai-chatgpt-suite.tsx: per-file KB import report with retry for failed files.
- schedule-control.tsx & desktop-legacy-theme.js: removed duplicate DesktopCueTransfer render and guarded HTMLSelectElement in non-DOM contexts.
- tests/*.browser.cjs: updated selectors and hydration waits so all 18/18 Playwright E2E suites pass with 0 failures.

## [v0.6.7] - 2026-12-29

### EPQ Model Screening DB + Unified Backup VACUUM INTO + Kugou Lyrics Fix

Integrated EPQ Research Model Screening SQLite store and /epq route, added VACUUM INTO hot backup for extra AI & EPQ SQLite stores, fixed Kugou repeat stale detection, fixed MainActivity.kt offline back handler, and activated self-hosted macOS ARM64 runner.

#### Added
- src/epq-store.cjs + /__desktop/v1/epq/screening + /epq route: 20-trial EPQ Model Screening SQLite store with optimistic revision locking (409) and 422 schema validation.
- src/unified-backup.cjs: VACUUM INTO hot backup for ai-memories, ai-personas, kb, agent-goals-jobs, and epq-research SQLite stores.

#### Changed
- .github/workflows/release-desktop.yml: hybrid self-hosted macOS ARM64 runner (Denia) with local portal sync and cloud fallback.

#### Fixed
- src/lyrics-api.cjs: prevented Kugou repeat stale pause false positives.
- android MainActivity.kt: fixed offline back handler Kotlin compilation error.

## [v0.6.6] - 2026-12-29

### v0.6.6: Dashboard Learning Goals Widget, Android Kotlin Fix & Local CI DMG Publisher

Adds SQLite-backed learning goals progress widget to desktop-dashboard.tsx, fixes Kotlin return label error in Android MainActivity.kt:1697, fixes QA Studio Node binary resolution, and adds local DMG build + gh release upload endpoint.

#### Added
- desktop-dashboard.tsx: Long-Term Learning Goals progress cards synced with /__desktop/v1/agent/goals-jobs.
- JackYun-QA/server.mjs: POST /api/ci/publish-release builds Retina macOS DMG locally and uploads directly to GitHub Releases via gh CLI.

#### Changed
- JackYun-QA/macos/main.swift: prefer /opt/homebrew/bin/node so Node unit suites never break when Tauri rebuilds target/release.

#### Fixed
- android/MainActivity.kt:1697: fixed ValueCallback lambda return type mismatch causing :app:compileDebugKotlin failure.

## [v0.6.5] - 2026-12-29

### v0.6.5: DeepSeek Harness 2-Tier Full-Width AI Composer & Clean Canvas

Rebuilds AI composer into a full-width multi-line top textarea with a clean bottom DeepThink/Search/Agent/@Context toolbar, suppresses Qwen hint on empty chats, and moves sidebar model-scope toggle inside the filter popover.

#### Changed
- desktop-ai-workspace.tsx: 2-tier DeepSeek Harness composer layout with full-width textarea and bottom action pills.
- desktop-ai-workspace.tsx: moved sidebar model-scope toggle into filter drawer and suppressed Qwen warning banner on empty chats.

#### Fixed
- Eliminated cramped 1-line textarea squeezing in AI workspace composer.

## [v0.6.4] - 2026-12-29

### v0.6.4: Dynamic Island Safe-Zone Topbar & Workspace Layout Polish

Reserves a clean 64px top-center Dynamic Island docking bay in desktop Topbar, removes redundant left brand text that collided with floating islands, and compacts right-side utility icons into the far-right safe zone.

#### Changed
- topbar.tsx: set lg:h-16 Dynamic Island safe clearance, hide redundant desktop routeBrand label, and compact Plugins button to icon-only pill.
- desktop-workspace-tabs.tsx & desktop-ai-workspace.tsx: align top padding and height calc with 64px topbar.

#### Fixed
- Eliminated overlap between floating macOS Dynamic Islands and Topbar brand text / Plugins button.

## [v0.6.3] - 2026-12-29

### v0.6.3: DeepSeek Harness Minimalist AI Workspace Redesign

Consolidates 12+ scattered sidebar and topbar buttons into a unified Capabilities Hub popover and More menu, restores a clean conversation-first sidebar, removes redundant chat toolbar row, and adds composer right clearance for the LAN pill.

#### Added
- Unified Harness Capabilities Hub popover in AI Workspace top bar housing Goals & Jobs, MCP Tools, RAG Knowledge, Personas, Memory, Arena, Custom Rules, Study Context, Local Models, API Profiles, and Chat Backup.

#### Changed
- Decluttered AI chat sidebar to New Chat + search/filter + spacious conversation history.
- Moved Search, Templates, Saved, and Thread Outline into the compact More menu to eliminate the second header row.

#### Fixed
- Added right clearance on the AI composer container so the floating LAN button no longer overlaps send/voice controls.

## [v0.6.2] - 2026-12-29

### v0.6.2: Native Portal-Integrated AI Workspace & Single-Row Floating Pill Navigation

Removes fixed full-screen takeover and duplicate icon rail from DesktopAiWorkspace so it integrates natively inside the portal shell; collapses double-row workspace tabs into a single borderless floating pill strip.

#### Changed
- desktop-ai-workspace.tsx & desktop-design-system.css: render AI workspace natively inside <main data-portal-main> sharing portal sidebar, topbar, fluid backdrop, and active theme.
- desktop-workspace-tabs.tsx: merge double-row sub-tabs and tab bar into one borderless floating pill strip and hide on /ai when split pane is closed.

#### Fixed
- Eliminated visual clash between AI workspace overlay, main sidebar, topbar, and Dynamic Islands.

## [v0.6.1] - 2026-12-29

### Hotfix v0.6.1: Fix AI Workspace Transparent Backdrop Bleed-Through

Enforces opaque #09090d backdrop on [data-ai-workspace] and hides outer DesktopWorkspaceTabs on full-bleed routes (/ai, /music).

#### Fixed
- desktop-design-system.css: explicitly set opaque background-color: #09090d on [data-ai-workspace] so underlying portal sidebar and workspace tabs cannot bleed through.
- desktop-workspace-tabs.tsx: suppress outer tab/split bar on standalone full-bleed routes (/ai, /music, /music-sync).

## [v0.6.0] - 2026-12-29

### v0.6.0 Unified AI Workspace, DeepSeek Tools, Education Agent Harness, Obsidian Knowledge Graph & Three-Track Isolation

Introduces 8 unified workspaces with multi-tabs & right split pane, Obsidian backlinks & SVG knowledge graph, DeepSeek search/fetch tools, persistent agent goals & event-driven background jobs, 100MB attachment limits, anti-twitch regression guards, and Stable/Beta/Dev physical isolation with read-only Stable snapshot seeding.

#### Added
- overlays/desktop-workspace-tabs.tsx & navigation.ts: 8 unified workspaces, contextual workspace sub-navigation bar, Obsidian-style multi-tabs, and right split-pane workspace.
- src/agent-goals-jobs.cjs & overlays/desktop-ai-goals-panel.tsx: SQLite persistent learning goals, background diagnosis jobs queue, and Cordis event-driven hooks (cue:assessed, task:completed).
- overlays/notes-knowledge-graph.tsx: interactive SVG knowledge graph and backlinks/wiki-links drawer in Notes Vault.
- src/deepseek-tools.cjs: DeepSeek /v1/tools/search & /v1/tools/fetch with TTL cache, 429 retry, and shared WebSourcesBar.
- src/release-channel.cjs, scripts/build-channel.mjs & scripts/release-gate.mjs: Stable/Beta/Dev port & data isolation, read-only Stable snapshot seeder, pre-update SQLite snapshot rollback, and mandatory L1-L5 release gate.

#### Changed
- Lifted 4MB upload caps to 100MB across AI Quick Ask, AI Workspace, Mobile AI, CUE images, KB store, file-parser, and Next.js serverActions bodySizeLimit.
- Hardened CordisKernel tool argument validation, submit_cue_assessment 3-color mutual exclusion, and idempotent session checkpoint recovery.

#### Fixed
- Eliminated infinite model-scan twitch in DesktopAiEverywhere and hover hit-box displacement flicker in desktop-design-system.css.
- Fixed Android LAN ping prefix matching and modal back-button dismissal in MainActivity.kt.

## [v0.5.12] - 2026-12-28

### Fluid Motion Engine, Rotary Focus Studio, CUE Contrast, Local-First Android & Companion v2.10.7

Adds global GPU-composited fluid motion engine, Alabaster Paper light theme, rotary focus dial with N-key jots, CUE sibling contrast cards, SEIUE 7-day load strip, ES2023 Array polyfills, non-expiring expanded error notices, and Companion v2.10.7 auto-sync.

#### Added
- desktop-fluid-motion.tsx: global liquid sidebar & tablist pills, staggered card entrance, KPI count-up, progress bar growth, anchor-origin dialog pop, CUE 3D micro-flip, checkbox spark burst, and tap ripples.
- desktop-focus-dial-studio.tsx: interactive 1-180m rotary dial, mechanical rolling digits, N-key auto-saved focus jots with 1-click task conversion & undo, and 5-minute eye-rest break summary.
- cue-contrast-history.tsx: last-attempt blind-spot comparison & same-unit sibling confusion contrast cards.
- desktop-dashboard.tsx: 7-day SEIUE daily assignment load heatmap strip.
- Android native DocumentStudioActivity, StudyWidgetProvider, OfflineFocusAlarm, offline notes & Continuity session handoff.

#### Changed
- desktop-design-system.css: Alabaster Paper warm editorial light theme & tabular-nums typography.
- MainActivity.kt: default to local-first bundled offline workbench instead of remote jackyun.top.
- Companion v2.10.7: silent auto-commit on [[JY:...]], chronological multi-wave merge, and strict hint-rescued grading rubric.

#### Fixed
- desktop-guard.cjs: define missing dataDir in /__desktop/v1/offline-pack route (fixed HTTP 500).
- adapt-portal.mjs: inject ES2023 Array.prototype.toSorted/toReversed/toSpliced/with/findLast polyfill in <head> for older Android WebViews.
- error-notices.js: never auto-expire or clear on blur while an error details panel is expanded.
- lan-host-gateway.cjs: return 200 empty list for read-only GET /__desktop/v1/packages on LAN.
- schedule-control.tsx & content.js: prevent request-next-batch race condition from re-sending just-rated CUEs.

## [v0.5.11] - 2026-12-27

### Android LAN & Offline Workbench Overhaul + iOS QR Prefetch Fix

Unifies Android Mac connection on port 45820 with verified IPv4 discovery, /__lan_login cookie injection, 1.8s offline fallback, and a 5-tab offline study workbench; fixes iOS Camera QR prefetch consumption in lan-host-gateway.cjs.

#### Added
- lan-host-gateway.cjs: advertise lanIp=<primaryIp> in dns-sd TXT record; add HEAD /__lan_join handler and 25s same-IP QR token grace window for iOS prefetch.
- offline.html: rebuild into 5-tab Obsidian Glass offline study workbench (Today, CUE Flashcards, Timetable/Exams, Focus Timer, Mac Sync) with zero disruptive auto-reload loops.

#### Changed
- MainActivity.kt: unify Mac connection on port 45820 with /__lan_login cookie auth, native bidirectional offline pack sync, singleton activeHubDialog guard, and 1.8s LAN pre-flight offline fallback.
- offline-pack.cjs: accept both cueReviews/reviews, taskId/id, done/completed, and createdTasks/newTasks aliases.

#### Fixed
- MainActivity.kt: reject IPv6/virtual IPs on NSD discovery and verify /__lan_ping before listing Mac hosts; allow 172.16-31.x iPhone hotspot range in shouldStayInApp.
- MainActivity.kt: eliminate overlapping dialogs, 30s black screen on unreachable LAN IPs, and 45818/45820 PIN mismatch errors.

## [v0.5.10] - 2026-12-27

### Fix CI portal module sync for unified 3-platform Release & add newer-wins updatedAt guard in offline-pack

Synced missing portal modules (ai-progress-bar.tsx, mic-music-ducking.ts, CUE toolkit/exchange files) into YunfanShi.github.io so GitHub Actions macOS + Web + Android release builds green; added updatedAt timestamp comparison in offline-pack.cjs taskUpdates.

#### Added
- Newer-wins updatedAt timestamp guard for offline taskUpdates in src/offline-pack.cjs

#### Changed
- Synced 15 portal modules into YunfanShi/YunfanShi.github.io for green CI release builds

#### Fixed
- Fixed GitHub Actions Build macOS Desktop failure caused by missing ai-progress-bar and mic-music-ducking in portal repo

## [v0.5.9] - 2026-12-27

### True Offline Takeaway Engine: fix offline-pack DB bindings, IndexedDB + idempotent Outbox, and Android offline study shell

Extracted src/offline-pack.cjs with real learning-db bindings, idempotent opId deduplication, and tests/offline-pack.test.mjs in test:ci; migrated desktop-lan-mobile-dock.tsx to IndexedDB + Android native mirror; upgraded Android MainActivity.kt and offline.html for zero-network CUE & task study.

#### Added
- src/offline-pack.cjs and tests/offline-pack.test.mjs wired into npm run test:ci
- IndexedDB storage (jackyun_offline_takeaway_v2), idempotent opId outbox, and offline task checklist in desktop-lan-mobile-dock.tsx
- Android JackYunBridge saveOfflinePack/loadOfflinePack/saveOfflineOutbox/loadOfflineOutbox and built-in offline CUE/task runner in offline.html

#### Changed
- Replaced shadowed dataDir and broken learning-db method calls in desktop-guard.cjs offline-pack routes

#### Fixed
- Fixed offline-pack exporting empty cues/tasks and failing to persist offline cue reviews & task updates

## [v0.5.8] - 2026-12-27

### Add AI incremental CUE batch deletion (deletions[]) with warning UI and mandatory 2-step confirmation

Extended cue-exchange.ts to parse/match deletions[] (allowing cues: []) and updated aiPrompt; upgraded desktop-cue-exchange-dialog.tsx with crimson warning section, review-count badges, per-card toggle, and 2-step batch confirmation alertdialog; wired onDeleteCues in schedule-control.tsx.

#### Added
- CueExchangeDeletion / matchCueExchangeDeletions in cue-exchange.ts supporting deletions[] and deleteIds[]
- Crimson AI batch-deletion warning section and mandatory 2-step confirmation modal in desktop-cue-exchange-dialog.tsx
- onDeleteCues batch deletion callback in schedule-control.tsx

#### Changed
- Updated cueExchangePrompt to document deletions[] protocol and allowed empty cues[] for pure deletion bundles

## [v0.5.7] - 2026-12-27

### Fix explicit A/B/C/D letter-grade downgrade bug in Companion v2.10.1 and overhaul bilingual English-exam CUE prompts

Restricted raw-mark Guard 1/2 in content.js to legacy numeric ratings only so explicit letter grades (A/B/C/D) are never downgraded; updated schedule-control.tsx, companion-cue-quiz.cjs, and content.js prompts with bilingual English-exam questioning, Mark Scheme English definitions, strict user-transcript fidelity, and out-of-syllabus fairness.

#### Added
- Mandatory bilingual English-exam questioning and Mark Scheme English definitions/keywords across all CUE AI prompts
- Out-of-syllabus vs forgotten distinction and strict anti-misattribution rule in CUE AI prompts

#### Changed
- Bumped Companion extension to v2.10.1

#### Fixed
- Fixed parseBatchRatingsFromText Guard 2 forcibly downgrading explicit letter grade A to grade 2 (模糊) when missedPoints was non-empty

## [v0.5.6] - 2026-12-27

### Dynamic Island CUE Live Activity, explicit A/B/C/D rubric with user-override, and Companion v2.10.0 2-step CUE edit proposals

Added read-only /companion/cue-quiz/live and /apply-patch endpoints in companion-cue-quiz.cjs, wired CUE Live Activity pill into float-timetable-page.tsx, and upgraded Companion v2.10.0 with [[JY_EDIT:...]] parser, diff confirmation cards, and bulletproof ChatGPT DOM scanning.

#### Added
- GET /__desktop/v1/companion/cue-quiz/live read-only endpoint and POST /apply-patch SQLite update endpoint
- Dynamic Island CUE Feynman Review Live Activity pill with progress bar, live rating toast, and amber pending-patch indicator
- Companion v2.10.0 [[JY_EDIT: ...]] proposal parser and before/after Diff 2-step confirmation cards in chatgpt-study-cockpit.js

#### Changed
- Clarified A/B/C/D grading rubric with mandatory User Override Rule across Desktop and Companion prompts

#### Fixed
- Fixed ChatGPT new-UI DOM scanning so [[JY: ...]] and [[JY_EDIT: ...]] tags are reliably detected without rescan loops

## [v0.5.5] - 2026-12-27

### Mobile & Android performance, responsiveness, and feature parity overhaul

Eliminated mobile blur(110px)/backdrop-filter scroll jank, fixed tasks.length effect teardown loop in mobile-app-page.tsx, hid desktop floating pills on <1024px, added client-side canvas image compression, Android WebView camera capture chooser, and full task/CUE/AI Markdown+KaTeX/module parity.

#### Added
- Task delete, priority toggle, manual refresh, and priority/duration quick-add in /m
- CUE keyword search, TTS read-aloud, skip, image display, and 1-tap AI explanation in /m
- DesktopMarkdownRenderer (Markdown + KaTeX), model switcher, stop/clear/copy in /m AI tab
- Mac Focus sync, Edexcel Exam Board shortcut, 16-module app grid, and theme switcher in /m
- Native camera capture intent + FileProvider chooser in Android MainActivity.kt onShowFileChooser

#### Changed
- Replaced blur(110px) backdrops with zero-blur GPU radial gradients and disabled mobile scroll-card backdrop-filter
- Compressed camera/album uploads via canvas (max 1600px JPEG 0.82) with 20s timeout in /m and mobile dock
- Hid desktop AI Quick-Ask and LAN floating pills below 1024px and skipped 403 polling on remote LAN origins

#### Fixed
- Fixed infinite/double-fetch loop in mobile-app-page.tsx caused by tasks.length dependency in loadTodayData
- Fixed unresponsive quick-task, trash-restore, and music control buttons lacking timeout/error handling

## [v0.5.4] - 2026-12-27

### Remove TTS announcement and add moderate default volume slider (55%) to DesktopExamBoard

Removed speechSynthesis announcement from desktop-exam-board.tsx, softened built-in chime to sine triad at 55% default volume, and added 15-100% volume slider.

#### Added
- Ringtone volume slider (15%–100%, default 55%) in DesktopExamBoard

#### Changed
- Removed TTS voice announcement and softened built-in chime to pleasant moderate volume

## [v0.5.3] - 2026-12-27

### Add full-screen stop-writing alarm overlay, loud looping chime, TTS voice & IndexedDB custom ringtone upload

Upgraded overlays/desktop-exam-board.tsx with IndexedDB custom audio storage, unlocked AudioContext loud triple-chime loop, speechSynthesis announcement, and full-screen dismissal overlay.

#### Added
- Custom ringtone audio upload (MP3/WAV/M4A/OGG up to 15 MB stored in IndexedDB) with test preview and reset in DesktopExamBoard
- Full-screen crimson TIME IS UP overlay with continuous looping alarm and bilingual TTS voice announcement

#### Fixed
- Unlocked WebKit AudioContext on user interaction and boosted built-in exam bell volume so end-of-exam alerts are never silent

## [v0.5.2] - 2026-12-26

### v0.5.2 Companion v2.9.0 live streaming & model switcher, Mac-to-Mobile offline pack & unified-backup fixes

Upgraded Companion relay to 350ms incremental reply streaming and real ChatGPT Older-models/composer-pill switching; added /__desktop/v1/offline-pack & /push with hands-free TTS CUE runner in desktop-lan-mobile-dock.tsx; fixed offlineStudyData drop & DB handle leaks in unified-backup.cjs; wired npm run test:ci into release-desktop.yml.

#### Added
- GET /__desktop/v1/offline-pack and POST /__desktop/v1/offline-pack/push endpoints in desktop-guard.cjs
- Offline Takeaway Pack sync + hands-free TTS CUE flashcard runner with outbox auto-flush in desktop-lan-mobile-dock.tsx

#### Changed
- Upgraded Companion v2.9.0 (background.js, content.js) & AI Workspace/Quick-Ask to 350ms live streaming and real ChatGPT Older models + composer pill effort switching
- Wired npm run test:ci into .github/workflows/release-desktop.yml

#### Fixed
- Preserved offlineStudyData in unified-backup.cjs normalizeArchive() and closed SQLite handles in exportUnifiedBackup finally block

## [v0.5.1] - 2026-12-26

### Redesign products.html & desktop-products-panel.tsx into horizontal showcase layout

Replaced tall vertical cards with a horizontal product icon ribbon, pill jump bar, and wide 2-column horizontal product rows with 2x2 feature cards.

#### Changed
- Redesigned products.html and desktop-products-panel.tsx with horizontal icon ribbon and wide 2-column product rows

## [v0.5.0] - 2026-12-26

### v0.5.0 Codex Workspace Diff/Terminal/Rollback Harness, Incremental Markdown, DeepSeek Pills & Canvas ⌘K

Upgraded desktop-markdown-renderer.tsx with block-level React.memo and streaming LaTeX stabilization; redesigned ThinkingStreamBox with stopwatch and left-rail quote; added Codex edit_workspace_file, write_workspace_file, run_workspace_command & rollbackCheckpoint in agent-harness.cjs with full unit tests; added ⌘L context divider, @ mentions, /v1/models fetch, DeepSeek V3/R1 auto-switch pills, image lightbox, and Canvas ⌘K partial rewrite.

#### Added
- Codex-grade edit_workspace_file, write_workspace_file, run_workspace_command and rollbackCheckpoint in src/agent-harness.cjs with unit tests (tests/agent-harness-codex.test.mjs)
- Red/green Unified Diff cards with 1-click Rollback and Terminal output cards in desktop-ai-workspace.tsx
- ⌘L Context Clear Divider, @ Mention quick-context menu, >1500-char paste folding, click-to-zoom Image Lightbox, and Provider Hub /v1/models fetch
- DeepSeek Dual Pills (DeepThink with V3<->R1 auto-switch + Web Search) and Canvas ⌘K selection partial rewrite

#### Changed
- Upgraded desktop-markdown-renderer.tsx with block-level memoization, unclosed LaTeX tail protection, and Table Copy-Excel / Export-CSV toolbar
- Redesigned ThinkingStreamBox with live elapsed stopwatch and left-border quote style; slimmed message footer to 5 SVG icons + more popover; fixed Light/Dark theme root tokens and eliminated 300ms localStorage writes during streaming

## [v0.4.12] - 2026-12-26

### Replace white-bordered AiProgressBar in AI Quick-Ask with borderless Obsidian Glass strip

Replaced AiProgressBar in desktop-ai-everywhere.tsx with a borderless glass progress strip, fixed bg-indigo-500/25 user pill opacity, and deduplicated agentStatus streaming text.

#### Changed
- Replaced AiProgressBar with borderless Obsidian Glass progress strip in desktop-ai-everywhere.tsx

#### Fixed
- Fixed user bubble opacity (bg-indigo-500/25) and removed duplicate agentStatus text while streaming

## [v0.4.11] - 2026-12-26

### Fix cross-artist and version-tag mismatch in lyrics-api.cjs

Added extractVersionTag and lyricsConflictWithVersionTag guards, strict artist matching in fetchFromKugouApi and fetchFromLrclib, and full-title + version-tag scoring in pickBestNeteaseSong.

#### Changed
- Prioritize full title with version tag (e.g. 英文版/日文版/中文版) and raise NetEase search limit to 10 in searchNeteaseSongId

#### Fixed
- Reject unrelated-artist candidates in fetchFromKugouApi and fetchFromLrclib when artist is known
- Reject Japanese kana / Korean hangul lyrics when track explicitly specifies 英文版

## [v0.4.10] - 2026-12-26

### Strict locked Mock Exam vs Practice dual-mode in DesktopExamBoard

Upgraded overlays/desktop-exam-board.tsx with persistent lockedStartMs/lockedEndMs strict exam mode, 3-second hold-to-abort safety valve, 15m/5m pressure alerts, Web Audio finish chime, and flexible practice mode with pause-time shifting.

#### Added
- Strict Mock Exam mode in DesktopExamBoard that locks start/end epochs on start (no pause, no edit, reload-safe, 3s hold-to-abort)
- High-pressure exam cues: per-paper progress rail, exact remaining countdown, 15m amber / 5m crimson pulse warnings, and Web Audio stop-writing bell
- Practice sub-mode sharing the Edexcel board with pause/resume auto-shifting finish times

## [v0.4.9] - 2026-12-26

### AI Quick-Ask borderless Obsidian Glass redesign, Companion v2.8.0 pinned thread manager & DesktopExamBoard

Redesigned desktop-ai-everywhere.tsx and desktop-ai-workspace.tsx; added jy_cue_pinned_chat_v1 thread binding/renaming in chatgpt-study-cockpit.js and background.js; created overlays/desktop-exam-board.tsx and integrated Edexcel mode into desktop-practice-timer-frame.tsx.

#### Added
- Dedicated CUE ChatGPT thread manager in Companion v2.8.0 (jy_cue_pinned_chat_v1) with conversation ID binding, inline rename, jump-back, and auto-routing in background.js
- Edexcel-style multi-subject Exam Hall Board mode (overlays/desktop-exam-board.tsx) in /practice-timer with giant wall clock, fullscreen, and Obsidian/Whiteboard toggle

#### Changed
- Redesigned AI Quick-Ask (desktop-ai-everywhere.tsx) & AI Workspace (desktop-ai-workspace.tsx) with borderless Obsidian Glass surfaces, hover Copy/Regenerate actions, and softened tool/thinking cards

#### Fixed
- Repositioned ChatGPT Companion selection toolbar below selected text so it never covers ChatGPT's native Ask ChatGPT popup

## [v0.4.8] - 2026-12-26

### platform-mesh.cjs、/float/feynman、Companion v2.7.0 与全功能响应式移动壳层

新增 src/platform-mesh.cjs 与 docs/PLATFORM_MESH_SPEC.md；新增 overlays/float-feynman-page.tsx 与 companion-cue-quiz.cjs 一键拉起 Chrome/多题波次同步；升级 Companion 至 v2.7.0；修复 native-plugin-host.cjs 全盘发现与 CueStudyPage 半屏顶栏排版。

#### Added
- src/platform-mesh.cjs & docs/PLATFORM_MESH_SPEC.md & tests/platform-mesh.test.mjs：统一跨设备与插件底座（Device Registry、/__svc/*、SSE Replay、Bidirectional RPC、CAS KV）。
- overlays/float-feynman-page.tsx & src/companion-cue-quiz.cjs (launch-split / sync-state / send-message)：专属窄屏分屏伴读页，支持一键拉起 Chrome ChatGPT 与多题波次自动跟随。
- src/lan-host-gateway.cjs (/__lan_events & /__scan/* & /__svc/* & /__mesh/events)：统一局域网 SSE 事件总线与 Scanner 反向代理。

#### Changed
- overlays/companion-extension (v2.7.0)：改用 A/B/C/D 字母档位防串分、加入 OWTE 意译评分、1–3 轮苏格拉底追问、错题讲透刹车，以及「在浏览器打开 JackYun 分屏/LAN」快捷入口。
- overlays/desktop-lan-mobile-dock.tsx & overlays/desktop-design-system.css：手机/平板直达全功能工作台并叠加专属响应式 UI。
- overlays/desktop-products-panel.tsx：新增独立 JackYun Watch v3.4.0 卡片并统一指向在线 https://jackyun.top/products。

#### Fixed
- 修复 src/native-plugin-host.cjs 仅查找 /Applications 导致无法识别非默认目录 JackYun Scanner.app 的问题。
- 修复 src/desktop-guard.cjs 拦截 Scanner 本机回环注册接口（403）导致无法呼叫已连手机的问题。
- 修复 CueStudyPage 半屏分窗下顶栏挤压成竖排单字及 /m AI 回复 [object Object] 的问题。

## [v0.4.7] - 2026-12-25

### focus-blocklist-packs.cjs、PolishedReleaseNotes、desktop-global-feedback.tsx 与安全/歌词/AI 回归修复

新增 GitHub/VPN 规则解析器与离线包；重构更新卡片渲染与版本防重复下载逻辑；统一 Obsidian Glass 进度中心与 ConfirmDialog；加固 desktop-guard.cjs、lan-host-gateway.cjs 与 Android 网络安全配置；修复 lyrics-api.cjs 副标题/多歌手检索与 agent-harness.cjs 代码块 tool_call 解析。

#### Added
- src/focus-blocklist-packs.cjs & src/focus-api.cjs：新增 7 套社区娱乐屏蔽包与通用 Clash/Surge/v2fly/AdGuard/Hosts 解析器及远程拉取接口。
- overlays/desktop-global-feedback.tsx & overlays/desktop-topbar-lan-pill.tsx：新增全局 ProgressToast / ConfirmDialog 与右下角局域网快控胶囊。
- JackYun-Scanner：新增 CoreMLDocumentDetector.swift（DocAlignerLCNet100.mlmodelc）与 15 步快照撤销/重做栈。

#### Changed
- overlays/desktop-packages-panel.tsx：新增 PolishedReleaseNotes 排版组件替代 <pre> 原始 Markdown，并仅在存在新版本时显示热更新与 DMG 下载按钮。
- overlays/desktop-ai-everywhere.tsx & ai-progress-bar.tsx：全面清除实色黑底块，统一 Obsidian Glass 磨砂质感。
- src/lan-host-gateway.cjs & src/desktop-guard.cjs：新增 PIN 输错锁定限流、一次性 qrToken 轮换、会话持久化与严格扩展 Origin/Header 校验。

#### Fixed
- 修复 src/agent-harness.cjs 未解析本地模型输出的代码块 JSON + </tool_call> 导致悬浮窗命令不触发权限确认与不执行的问题。
- 修复 src/lyrics-api.cjs 对带括号中文副标题及多歌手拼接曲目（如 Where Life Blooms (花与生命之咏)）检索返回 none 的问题。

## [v0.4.6] - 2026-12-22

### Companion v2.6.0 分屏工作台、局域网反向代理网关、任务按科子任务引擎与全新 React 帮助中心

新增 chatgpt-study-cockpit.js 与 companion-cue-quiz.cjs 费曼闭环；新增 lan-host-gateway.cjs / qr-svg.cjs 局域网共享与扫码能力；重构 learning-db.cjs 滚动合并与按科子任务同步；新增 desktop-help-center.tsx 替换旧 HelpCenter.html iframe。

#### Added
- overlays/companion-extension/chatgpt-study-cockpit.js & src/companion-cue-quiz.cjs：构建 ChatGPT 右侧分屏工作台、AI 主导费曼复习闭环、Mark Scheme 采分点解析（|M+...|M-...）、单题改档与一键打卡保存（/__desktop/v1/companion/cue-direct-rate、finish-session）。
- src/lan-host-gateway.cjs & src/qr-svg.cjs：新增局域网全功能共享网关（0.0.0.0:45820 -> 127.0.0.1:45817）、一次性扫码鉴权与设备连接管理。
- overlays/desktop-help-center.tsx：全新原生 React Obsidian Glass 帮助中心，覆盖全模块使用指南、快捷键速查、实时搜索与工作台直达链接。

#### Changed
- src/learning-db.cjs：createManualTasks 与 mergeSimilarTasks 针对 note / cue-review 汇总任务实现按单科拆分与去重（splitSubjectTokens / syncPerSubjectSubtasks），保留 done 状态与最新待复习题量，避免误合并普通自定义任务。
- overlays/desktop-cue-practice.ts & website/jackyun-portal/src/lib/learning/cue-practice.ts：校准默认重练间隔与呼吸窗口（jackyun_cue_practice_policy_v4），默认关闭已通过卡片插队。
- overlays/companion-extension/content.js & background.js：防剧透遮罩扩展覆盖提示词参考答案区，复用已打开 ChatGPT 标签页并隐藏旧悬浮窗。
- overlays/desktop-update-showcase.tsx & scripts/adapt-portal.mjs：接入 Obsidian Glass 视觉与 /help 原生页面替换。

#### Fixed
- 修复 rateCuePractice 撤回后重新评为 stable 仍滞留待重练队列的问题，并补齐 tests/cue-retry-regression.test.mts 7 项回归测试。
- 修复 /schedule 页面重复渲染 DesktopCueBudgetPanel 与顽固错题 0 次失误文案异常。
- 修复 ChatGPT 页面 [data-app-shell-frame="true"] 在 100vw 下滑入右侧分屏面板遮挡语音和发送按钮的问题。

## [v0.4.5] - 2026-12-19

### 三端架构落地（Web Mode + Android Kotlin 工程）、plugins/ 注册表与 GitHub 插件更新引擎

扩展 desktop-guard.cjs 支持 JACKYUN_WEB_MODE 与 /__desktop/v1/platform；新增 android/ Gradle 工程与离线 WebApp；新增 scripts/pack-plugins.mjs、src/plugin-registry.cjs 及前端 GitHub 插件市场面板；升级三端并行发布工作流。

#### Added
- plugins/ 与 scripts/pack-plugins.mjs：统一管理 12 款官方插件源码、manifest.json（含 platforms 与 SHA-256）及 plugins/registry.json。
- src/plugin-registry.cjs & src/package-api.cjs：新增 GitHub 插件目录拉取、SemVer 更新检测、Release tar.gz + raw 逐文件 SHA-256 校验安装与一键全部更新接口。
- src/web-server.cjs、scripts/build-web.mjs、web/*：新增跨平台 Web 版启动器、PWA Manifest、Dockerfile 与 docker-compose.yml。
- android/*：新增完整 Android Kotlin + WebViewAssetLoader 双模式工程与离线移动工作台（CUE / 任务 / 笔记 / 专注 / AI / GitHub 插件）。
- tests/plugin-registry.test.mjs & tests/web-edition.test.mjs：补齐 GitHub 插件系统与 Web 版安全认证自动化测试。

#### Changed
- src/desktop-guard.cjs：支持 JACKYUN_WEB_MODE=1、/__web_login 可选口令保护、/manifest.webmanifest 与 /__desktop/v1/platform 能力探测。
- overlays/plugins-page.tsx & scripts/prepare-portal.mjs：新增「GitHub 插件市场」标签页与一键全部更新 UI，打包优先读取 plugins/。
- README.md & .github/workflows/release-desktop.yml：全面重写说明文档，升级为 macOS + Web + Android + Plugins 统一发版工作流。

#### Fixed
- 修正 jackyun-scanner 插件清单中的硬编码应用路径为标准 /Applications/JackYun Scanner.app。

## [v0.4.4] - 2026-12-17

### Google Drive API 增强、原生插件宿主与桌面音乐 UI

新增 native-plugin-host、desktop-music-studio 与插件规范，优化 Google Drive 同步与 Companion 扩展。

#### Added
- src/native-plugin-host.cjs、overlays/desktop-music-studio.tsx 与 PLUGIN_SPEC.md。

#### Changed
- src/google-drive-api.cjs 与 overlays/companion-extension/* 联动体验优化。

## [v0.4.3] - 2026-12-15

### CUE 答题卡组件隔离、结构化 JSON 零惩罚约束解码、原生 macOS TCC FFI 与端口三层兜底

重构 CUE 答题卡输入状态与学习页计时器隔离渲染，修复本地小模型 repeat_penalty 破坏 JSON 语法的根因，新增 Rust 原生 TCC 权限调用、三层端口冗余和 prepare-portal.mjs 产物瘦身。

#### Added
- src/task-smart-parser.cjs、src/learning-db.cjs、src/alerts-api.cjs & overlays/desktop-tasks-*.tsx：补齐 location、reminderMinutesBefore、reminderAt 全链路持久化、自然语言解析与浮窗 + macOS 原生通知。
- src-tauri/src/main.rs & Info.plist：新增 UNUserNotificationCenter / AVCaptureDevice / AXIsProcessTrustedWithOptions / System Events 原生权限 FFI，新增 45817 自动回收 + 45818–45835 + 127.0.0.1:0 三层端口冗余与 CoreGraphics Ghost Mode。
- .github/workflows/release-desktop.yml：新增 macOS arm64 自动化发布工作流。

#### Changed
- overlays/desktop-cue-answer-card.tsx & schedule-control.tsx：拆出 React.memo 隔离输入组件 AnswerDraftComposer 与独立计时徽章 CueFocusTimerBadge，消除按键与 1s 计时触发的 KaTeX 整页重渲染。
- overlays/desktop-tasks-shared.ts & scripts/prepare-portal.mjs：抽离任务工作台公共类型与工具函数，并过滤内置 node_modules 开发文件瘦身 53 MB。

#### Fixed
- src/desktop-ai-local.cjs & ai-json.ts：结构化 JSON 请求自动置零重复惩罚并透传 json_schema（400 自动降级重试），增强 <think> 剥离与多候选 JSON 修复。
- src/lyrics-api.cjs & overlays/desktop-tasks-quick-add.tsx：升级网易云三级搜索 + LRCLIB 模糊时长匹配，并修复任务快捷添加 sqlCall HTTP 200 误判报错。

## [v0.4.2] - 2026-12-14

### 全链路原子 .app 自更新、版本体系对齐、组件性能优化与 CSP 安全收紧

实现 SHA256SUMS.txt 自动校验绑定与 macOS .app 同盘原子替换/健康检查回退，将 Portal 热更新包版本号与桌面版本联动（3.86.2-desktop.0.4.2），统一 Companion v2.5.0 发布清单，拆分高危超大组件并收紧 Tauri CSP 策略。

#### Added
- src/remote-updater.cjs 与 src/package-api.cjs 新增 parseSha256Sums、SHA256SUMS.txt 自动绑定与 stageAndApplyCoreAppUpdate（action: 'core-self-update'），支持 .app.tar.gz 同盘兄弟目录原子交换、/api/health 启动健康检查与失败自动回退。
- 新增 scripts/build-dmg.mjs（npm run pack:dmg）生成 1320×880 Retina 背景、Finder 自动精排与「首次无法打开修复.command」，新增 scripts/pack-companion.mjs（npm run pack:companion）与 scripts/run-e2e.mjs（npm run test:e2e）。
- 新增 overlays/desktop-tasks-quick-add.tsx（React.memo 独立任务快速添加）、overlays/desktop-ai-workspace-utils.tsx、overlays/companion-extension/vpn-diagnostics.mjs（从 background.js 拆出 733 行 VPN 诊断引擎）、overlays/desktop-exam-timer.tsx 与 src/tts-api.cjs（Edge Neural TTS 后端代理）。
- 新增 tests/atomic-updater.test.mjs 与 tests/adblock-engine.test.mjs 单元测试。

#### Changed
- scripts/pack-portal.mjs、src/package-store.cjs 与 src/remote-updater.cjs 支持带桌面后缀的 Portal 版本号（3.86.2-desktop.0.4.2），彻底避免 overlays 改动与基线版本号冲突。
- scripts/pack-companion.mjs 将 companion-release.json 主 version 统一为 2.5.0（status: 'published'），消除 1.1.0 / 2.5.0 双版本口径混杂。
- scripts/prepare-portal.mjs 打包桌面端内置 public/downloads/ 时仅保留当前最新 Companion ZIP 与清单，内置下载目录由 12 MB 瘦身至 187 KB。
- src-tauri/tauri.conf.json 将 security.csp 从 null 收紧为显式白名单策略（锁定 127.0.0.1:45817、Tauri IPC/Asset、Whisper WASM Worker 及 object-src 'none'）。

#### Fixed
- 修复退出时 sendBeacon 未确认即标记同步（desktop-schedule-sql-bridge.ts）、HTTP sync 未带 expectedSourceHash 覆盖（learning-db.cjs / sql-api.cjs）、Companion 原图误判跳过（cue-image-store.cjs / desktop-inbox-page.tsx）及非严格考试超时总时长溢出（desktop-practice-timer.js）。
- 修复 4 项单测回归：companion-inbox.test.mjs 与 companion-seiue-bridge.test.mjs 多行 ESM import / 多监听器兼容、desktop-i18n-pack.json 补齐 72 条英文译文、desktop-legacy-theme.js 默认浅色回退。

## [v0.4.1] - 2026-12-14

### CUE 批量/AI 配图导入、智能分级 Whisper 路由与 AI 套件升级

新增桌面端批量编号与 AI 识图 CUE 图片导入器，建立按硬件与场景自动分级的本地 Whisper 路由及内存释放机制，并整合 AI 工作台套件与 Companion v2.5.0 本地互通。

#### Added
- 新增 overlays/desktop-cue-batch-images.tsx 批量/AI 识图配图导入器：支持学科/单元筛选、1-based 编号对照表一键复制、按文件名编号/CUE ID/关键词零 AI 成本自动归类，以及按需调用视觉/文本大模型批量匹配并写入 POST /__desktop/v1/cue-images。
- overlays/desktop-local-whisper-stt.ts 新增 onnx-community/whisper-large-v3-turbo 与 whisper-medium，并实现按设备核心数/内存与场景（fast / accurate）自动路由的 resolveSmartWhisperModel 与全局持久化（jackyun_whisper_model，默认 auto）。
- AI 工作台整合画布（desktop-ai-canvas.tsx）、知识库 RAG / 角色市场 / 实时语音（desktop-ai-chatgpt-suite.tsx）、长期记忆与多模型竞技场（desktop-ai-power-tools.tsx、src/ai-memory-store.cjs、src/ai-persona-store.cjs）。

#### Changed
- overlays/desktop-ai-everywhere.tsx 与 overlays/desktop-ai-workspace.tsx 接入 fast 语音档位；overlays/desktop-cue-answer-card.tsx 与 overlays/desktop-cue-ai-coach.tsx 接入 accurate 语音档位，并统一同步全局模型选择器。
- src/stt-api.cjs 将模型代理缓存上限 MAX_CACHE_FILE_BYTES 提升至 1.5 GB（支持 large-v3-turbo / medium），并将本机 mlx_whisper CLI 默认模型升级为 mlx-community/whisper-large-v3-turbo（附加 --temperature 0）。
- overlays/desktop-whisper-stt.worker.ts 对 heavy 模型（large/medium）启用 { encoder_model: 'q8', decoder_model_merged: 'q4' } 量化，并在切换模型前自动 dispose() 旧 pipeline 释放内存。
- JackYun Companion 升级至 v2.5.0，内置多源开源净网规则与会话级临时暂停，全面直连 127.0.0.1:45817 桌面端服务，强化专注网页拦截、笔记剪藏与悬浮 AI 快问联动。

#### Fixed
- 修复 overlays/desktop-cue-ai-coach.tsx 旧版默认强制 zh-CN 导致英文口述触发中文复读幻觉的问题，迁移至 jackyun_cue_stt_config_v3 并默认 auto，同时补充静音过滤、峰值归一化与防循环清洗。
- 修复 overlays/desktop-ai-power-tools.tsx 中 readAiStream 回调签名不匹配导致的 TypeScript 编译错误。
- 更新 README.md、PROGRESS.md、docs/architecture.md 与双轨版本日志以对齐 v0.4.1 现状。

## [v0.4.0] - 2026-12-12

### 统一双轨版本管理体系、Whisper 防幻觉管线与 AI 自适应重练

建立 releases.json 单一真源与用户/开发者双轨日志自动生成，重构 Whisper Worker 解码与分段进度管线，接入 CUE AI 自适应调度与 Companion 本地联动。

#### Added
- 建立单一真源版本管理体系（releases.json v2 + scripts/release-manager.mjs），一键同步 package.json、src-tauri/tauri.conf.json、src-tauri/Cargo.toml、RELEASE_NOTES.md（用户版）、CHANGELOG.md（开发者版）、docs/releases/INDEX.md 与 overlays/desktop-releases.generated.ts。
- 新增 GET /__desktop/v1/releases 本地接口，/update 页面支持“更新亮点（用户版）/ 开发者日志 / 网页端基线”三视图切换。
- CUE 间隔重练接入 LLM 自适应调度（cue-practice.ts / cue-practice-ai.ts / cue-practice-controls.tsx），并在学习页右上角渲染紧凑 AI 决策胶囊。
- 本地 Whisper Worker 新增 18 秒分段处理（1.5s overlap）与 400ms 实时进度心跳，前端接入进度条与 AbortController 取消。
- 新增 docs/version-management.md 版本管理规范文档与 tests/release-manager.test.mjs 回归测试。

#### Changed
- 重构 cue-answer-card.tsx、cue-ai-coach.tsx 与 schedule-control.tsx 语音入口视觉，移除高饱和 --brand 蓝底，统一中性黑白灰层级。
- 内置 Whisper 默认模型由 whisper-small 切换为 onnx-community/whisper-base，STT 配置升级至 jackyun_cue_stt_config_v3，默认语言改为 auto。
- src/focus-db.cjs 将 auto_keep_awake 默认值改为 0，并新增 PRAGMA user_version < 2 一次性迁移关闭历史默认开启状态；focus/page.tsx 首次引导同步关闭。
- JackYun Companion 扩展去除冗余云端强依赖，新增本地 Token 过期自动续期桥接与专注网站拦截联动。

#### Fixed
- 修复本地 Whisper 英文口语被强行按中文解码引发的自回归复读幻觉，加入 RMS 静音裁剪、anti-hallucination 解码参数（condition_on_prev_tokens: false、no_repeat_ngram_size: 4、repetition_penalty: 1.15 等）与 n-gram 复读截断器；src/stt-api.cjs 同步增加 --condition-on-previous-text False。
- 修复桌面端 Edge Neural TTS 直连回退为系统默认语音的问题。
- 修复 Agent 调用 open_floating_window 缺少 preset 参数校验与窗口唤起失效问题。
- 修复 src-tauri/Cargo.toml 与 src/desktop-guard.cjs 中残留的 0.2.0 硬编码版本号漂移。

## [v0.3.10] - 2026-12-10

### 本地 AI 工具链、SEIUE 课表同步与专注中心升级

完善本地多模型路由、Agent 工具微内核、SEIUE 课表自动同步与多预设原生悬浮窗。

#### Added
- 内置本地 AI 工作台、知识库（kb-store.cjs）、MCP 工具管理（mcp-manager.cjs）与 Skills 扩展存储。
- 新增课表与专注中心（/focus）、本地笔记库（/notes）、任务工作台（/study/tasks）及多预设原生悬浮窗（/float/*）。
- 新增 SEIUE 课表自动同步守护进程（seiue-api.cjs）与调课/换教室/换老师变动检测。

#### Changed
- 精简桌面端设置页分类，隐藏纯网页端菜单，补齐中英双语离线语言包与深邃黑曜石默认主题。
- 禁用桌面端旧版 PWA Service Worker 缓存，并对非静态路由注入 Cache-Control: no-store。

#### Fixed
- 消除离线模式下 /studio、/beta 等路由的云端登录重定向陷阱，补齐 WKWebView ChunkLoadError 自动重载恢复。

## [v0.3.0] - 2026-12-06

### SQLite 主源桥接、沙箱插件平台与局域网协同

完成 learning.sqlite 双向主源桥接、空源沙箱插件运行时（SDK v1.3.0）与零发现局域网协同主机。

#### Added
- 实现 /schedule CUE 页面与 learning.sqlite 的双向主源桥接（desktop-schedule-sql-bridge.ts）及一体化备份恢复。
- 内置开放插件平台与空源沙箱隔离运行时（禁用 allow-same-origin，postMessage 能力桥接），附带 4 个示例插件。
- 新增多语言 Sidecar 运行时（sidecar-runtime.cjs）、零 CORS 本地 AI 桥接与 LocalDrop 局域网协同。

#### Changed
- 将桌面端首页工作台升级为 Obsidian Bento 布局，并集成应用包内建插件启动同步。

#### Fixed
- 修复 SQLite 退出刷盘、tar.gz 验签解包防 Zip-Slip 校验与 Dashboard 宽屏栅格挤压问题。

## [v0.2.0] - 2026-12-05 (beta)

### JackYun Desktop 初始桌面底座

基于 Tauri 2（macOS Apple Silicon）与独立 Node 运行时封装 JackYun Portal，建立本地优先桌面架构。

#### Added
- 搭建 Tauri 2 macOS 桌面外壳、本地会话鉴权守卫（desktop-guard.cjs）与独立 Next.js Portal 打包管线。
- 实现 Ed25519 软件包验签策略、SHA-256 完整性校验与版本一键回滚机制（package-store.cjs）。
