# AGENTS.md

Guidance for coding agents working in this repository.

## Project Overview

This repository contains Obsidian vaults (`knowledge/`, one direct subfolder per vault) and **Obsidian Lens**, a read-only Next.js web viewer (`web/`) that recreates the Obsidian reading, navigation, Canvas, and WebGL Graph experience.

## Repository Layout

- `knowledge/` — Holds vault folders: each direct subfolder is one Obsidian vault (currently `knowledge/demo/`) with Markdown notes, `.canvas` files, attachments and `.obsidian/` config. Treat as user content.
- `web/` — Next.js 16.5 + React 19 + TypeScript application and its Vitest test suite.
- `docs/superpowers/` — Design specs (`specs/`) and implementation plans (`plans/`) documenting past feature phases.

## Commands

Run all commands from `web/` (not the repo root):

```bash
cd web
npm run dev                        # Start Next.js dev server (http://localhost:3000)
npm run build                      # Production build
npm run lint                       # Run ESLint
npm test                           # Run all Vitest tests once
npx vitest run tests/path/to.test.ts  # Run a single test file
npm run audit:deps                 # Audit production dependencies (package-lock only)
npm run bench:vault                # Run vault indexing benchmarks
npm run agent:smoke                # Real-CLI smoke test against a running AGENT_ENABLED=1 dev server (set AGENT_MCP_BASE_URL to its URL)
```

## Architecture Map (`web/src/`)

- `instrumentation.ts` — Node.js server startup hook that warms up vault indexes in the background (skipped during `next build`).
- `lib/obsidian/` — Pure domain logic and server-side vault utilities:
  - `vault-registry.ts` — Discovers vaults under `knowledge/` (direct real subfolders, not dot-named, re-read per call), resolves a vault name to its directory, and caches per-vault index services/watchers.
  - `vault.ts`, `vault-service.ts`, `vault-scan.ts`, `vault-entry.ts`, `vault-assemble.ts`, `vault-text.ts`, `vault-api.ts` — Modular vault indexing with incremental updates, file watching, link/unlinked-mention resolution (`link-resolver.ts`, `unlinked-mentions.ts`, `heading-slug.ts`), and route helpers.
  - `parser.ts`, `sanitize.ts`, `render-cache.ts`, `published-assets.ts` — `unified`/`remark`/`rehype` Markdown rendering pipeline (GFM, wiki-links, callouts, KaTeX, Shiki), HTML sanitization, render cache, and sandboxed asset resolution.
  - `search.ts` — Full-text note search.
  - `canvas.ts`, `canvas-geometry.ts` — `.canvas` parsing and geometry helpers.
  - `graph-filter.ts`, `graph-forces.ts`, `graph-settings.ts` — Obsidian-style graph query parser, color groups, force mapping, and settings schema.
  - `note-preview-cache.ts`, `process-global.ts`, `url.ts`, `types.ts` — Shared types, URL helpers, process-global cache helper, and client preview cache.
- `lib/agent/` — Vault Agent Chat (behind `AGENT_ENABLED=1`):
  - `config.ts` (flag, budgets/limits, MCP base URL), `engines.ts` (Claude/Codex CLI discovery, CLI version verification, model lists, env overrides).
  - `vault-tools.ts`, `sections.ts`, `mcp-server.ts` — Read-only vault MCP tools (`vault_map`, `search_vault`, `get_outline`, `read_section`, `get_neighbors`, `open_note`, `show_sources`) with per-run budgets.
  - `runner.ts`, `run-bus.ts`, `request-guards.ts` — Request/origin/size validation, run registry (≤ 2 concurrent, 180 s timeout, abort kills the CLI), merging adapter + bus events into AG-UI.
  - `adapters/` — `claude.ts` (Claude Agent SDK), `codex.ts` (Codex SDK with an isolated config; provider auth read from `~/.codex/config.toml`), `safe-dir.ts`, `toml-lite.ts`.
  - `ag-ui.ts` (client-safe event types/SSE encoding, trail + stats types), `a2ui.ts` (Sources block), `prompt.ts` (vault-only scope system prompt), `markdown.ts`, `note-html.ts` (strips remote resource loads from rendered chat HTML), `quote-match.ts` (quote highlight matching), `chat-history.ts`, `client.ts` (browser SSE client).
- `stores/workspace-store.ts` — Zustand store managing tabs, navigation history, sidebars, and persisted local/global graph settings.
- `stores/agent-store.ts` — Zustand store for the agent chat: messages, run state, trail; `{ engine, model }` persists in localStorage `vault-agent-prefs`. Finished runs also save the whole conversation (with its CLI `sessionId` and engine, so it can be resumed) via `lib/agent/chat-history.ts` under localStorage `vault-agent-sessions` (≤ 30 per vault); `components/agent/session-history.tsx` is the `Chat history` popover to open, rename and delete them.
- `app/` — `page.tsx` (vault picker at `/`), root error/not-found boundaries (`error.tsx`, `global-error.tsx`, `not-found.tsx`), and `v/[vault]/` per-vault workspace shell (`layout.tsx`, `page.tsx`, `notes/[[...slug]]/page.tsx`, `error.tsx`, `not-found.tsx`); URLs are `/v/<vault>` and `/v/<vault>/notes/<slug>`. Unknown vault → `notFound()`.
- `app/api/v/[vault]/` — Route handlers for notes (`notes/[...slug]`), search (`search`), and vault assets (`assets/[...path]`). Unknown vault → 404 JSON `{ "error": "Vault not found" }`.
- Agent routes (404 unless `AGENT_ENABLED=1`, never cached):
  - `app/api/agent/engines/route.ts` — `GET /api/agent/engines` → `{ engines: EngineInfo[] }`.
  - `app/api/agent/mcp/route.ts` — `/api/agent/mcp`, the read-only vault MCP endpoint the CLIs call (via `AGENT_MCP_BASE_URL`).
  - `app/api/v/[vault]/agent/run/route.ts` — `POST /api/v/<vault>/agent/run` → AG-UI events over SSE (429 when busy).
  - `app/api/v/[vault]/agent/render/route.ts` — `POST /api/v/<vault>/agent/render` → renders finished agent Markdown through the Obsidian note pipeline + `filterChatHtml`.
- `components/` — Organized by responsibility:
  - `layout/` — Workspace shell, ribbon, left/right sidebars, file explorer, bookmarks, tab bar, vault switcher, empty tab state, status bar, mobile header, loading/error/not-found states.
  - `obsidian/` — Note reader, note prose, properties, breadcrumb, backlinks/outgoing links, tag pane, hover preview, lightbox, Mermaid block, vault context/sync, Canvas viewer, WebGL `graph-engine.ts` (PixiJS + d3-force/d3-zoom), `graph-view.tsx`, `graph-settings-panel.tsx`, `graph-node-preview.tsx`.
  - `search/` — Quick switcher (`cmdk`) and full-text search panel.
  - `agent/` — Chat panel, input, messages, chat outline, session history popover, engine/model picker, trail mini-graph, `a2ui/` Sources renderer, availability hook.
  - `ui/` — shadcn/ui primitives built on `@base-ui/react` and Tailwind CSS v4.
- `tests/` — Mirrors `src/` (`app/`, `components/`, `lib/`, `stores/`).

## Conventions & Gotchas

- **Next.js 16.5 & security headers**: Always check `web/AGENTS.md` and `web/node_modules/next/dist/docs/` before modifying Next.js APIs, caching, or routing. Do not remove the auto-generated `<!-- BEGIN:nextjs-agent-* -->` blocks in `web/AGENTS.md`. Note that `web/next.config.ts` enables `cacheComponents: true` and `partialPrefetching: true`, and sets a static CSP for pages (excluding `/api/v/<vault>/assets/*`, which sets per-content-type CSP).
- **Working directory matters**: `web/src/lib/obsidian/vault-registry.ts` resolves the vaults root via `path.resolve(process.cwd(), "../knowledge")` (`KNOWLEDGE_ROOT`). Running dev/build/test outside `web/` will break vault path resolution.
- **Vitest environment**: `web/vitest.config.ts` defaults to `environment: "node"`. Any React/DOM test must include `// @vitest-environment jsdom` at the top of the file. Keep pure logic in `web/src/lib/obsidian/` so it stays fast and testable in Node.
- **Path alias**: `@/*` maps to `web/src/*`.
- **Vault safety**: Do not modify, delete, or commit unrelated draft files in `knowledge/` (tests use temp dirs, not real vaults) when working on `web/` unless explicitly asked.
- **UI primitives**: `web/src/components/ui/` uses `@base-ui/react` (not Radix UI) with Tailwind CSS v4. Follow existing component patterns when adding UI elements.
- **Agent chat**: Unit tests never spawn a real CLI; use `npm run agent:smoke` for end-to-end checks. Route handlers must not export segment config (`runtime`, `dynamic`) — `cacheComponents` rejects it. The CLIs run with the server's own login, so the feature is internal-only.
