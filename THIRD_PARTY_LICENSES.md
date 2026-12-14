# Third-Party Open-Source Licenses & Attribution Notices

JackYun Desktop respects open-source licenses and preserves attribution notices below:

1. **DeepSeek Harness (`dsh`) & Cordis** — `https://github.com/deepseek-ai/deepseek-harness`
   - **License**: MIT License (`Copyright (c) 2026 DeepSeek`)
   - **Usage**: Clean-room architectural inspiration for JackYun Desktop's Cordis-style "Everything is a Plugin" micro-kernel (`src/cordis-kernel.cjs`), Agent Harness tool-calling loop (`src/agent-harness.cjs`), and append-only JSONL session logs.

2. **ClassIsland** — `https://github.com/ClassIsland/ClassIsland`
   - **Upstream License**: GPL-3.0 (core components LGPL-3.0)
   - **Usage**: Clean-room JSON profile importer (`parseClassIslandProfile`) for timetable data interoperability, temporary date-scoped class swaps (`timetable_overrides`), and top-bar floating timetable island UX inspiration. No ClassIsland source code is copied.

3. **LocalSend** — `https://github.com/localsend/localsend`
   - **Upstream License**: Apache-2.0
   - **Usage**: LAN file/media transfer workflow inspiration; clean-room Node.js implementation in `src/lan-sync.cjs`.

4. **Tauri** (`https://github.com/tauri-apps/tauri`) & **Next.js** (`https://github.com/vercel/next.js`)
   - **Licenses**: MIT / Apache-2.0
   - Used as the native desktop runtime and web application framework.

5. **`rrule` (`jkbrzt/rrule`)** — `https://github.com/jkbrzt/rrule`
   - **License**: BSD-3-Clause License (`Copyright (c) 2010, Jakub Roztocil and Lars Schoning`)
   - **Usage**: Direct dependency (`rrule@^2.8.1`) used in `src/learning-db.cjs` for RFC 5545 recurring study task scheduling.

6. **Super Productivity** (`https://github.com/super-productivity/super-productivity`, MIT), **Tududi** (`https://github.com/chrisvel/tududi`, MIT), & **Chrono** (`https://github.com/wanasit/chrono`, MIT)
   - **Licenses**: MIT License
   - **Usage**: Clean-room architectural and UX inspiration for JackYun Desktop's local-first TickTick-style Task Workbench (`src/learning-db.cjs`, `overlays/desktop-tasks-page.tsx`), including Eisenhower Matrix, Pomodoro time tracking, checklist subtasks, and bilingual smart quick-add parsing. No upstream source files are copied.

7. **Model Context Protocol (MCP) Specification & Official Presets** — `https://github.com/modelcontextprotocol/specification`
   - **License**: MIT / Apache-2.0
   - **Usage**: Clean-room Node.js JSON-RPC 2.0 `stdio` & Streamable HTTP MCP client (`src/mcp-manager.cjs`) and curated preset catalog (`filesystem`, `fetch`, `sequential-thinking`, `sqlite`, `context7`) dynamically mounted onto `CordisKernel`.

8. **`react-markdown`, `remark-gfm`, `remark-math`, `rehype-katex`, `katex`, `highlight.js`**
   - **Licenses**: MIT (`react-markdown`, `remark-*`, `rehype-*`, `katex`) / BSD-3-Clause (`highlight.js`)
   - **Usage**: Direct dependencies in `website/jackyun-portal/package.json` powering `overlays/desktop-markdown-renderer.tsx` for offline GFM, LaTeX math, and syntax-highlighted code rendering.
