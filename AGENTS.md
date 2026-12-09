# AGENTS.md

Guidance for coding agents working in this repository.

## Project Overview

This repository contains Obsidian vaults (`knowledge/`, one direct subfolder per vault) and a read-only Next.js web viewer (`web/`) that recreates the Obsidian reading, navigation, Canvas, and WebGL Graph experience.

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
```

## Architecture Map (`web/src/`)

- `lib/obsidian/` — Pure domain logic and server-side vault utilities:
  - `vault-registry.ts` — Discovers vaults under `knowledge/` (direct real subfolders, not dot-named, re-read per call), resolves a vault name to its directory, and caches per-vault index services/watchers.
  - `vault.ts` — Indexes a single vault directory, resolves notes/assets/tags/backlinks/outgoing links/graph data.
  - `parser.ts` — `unified`/`remark`/`rehype` Markdown rendering pipeline (GFM, wiki-links, callouts, KaTeX, Shiki).
  - `search.ts` — Full-text note search.
  - `canvas.ts`, `canvas-geometry.ts` — `.canvas` parsing and geometry helpers.
  - `graph-filter.ts`, `graph-forces.ts`, `graph-settings.ts` — Obsidian-style graph query parser, color groups, force mapping, and settings schema.
  - `note-preview-cache.ts`, `url.ts`, `types.ts` — Shared types, URL helpers, and client preview cache.
- `stores/workspace-store.ts` — Zustand store managing tabs, split pane, navigation history, sidebars, and persisted local/global graph settings.
- `app/page.tsx` — Vault picker at `/`. `app/v/[vault]/` — per-vault workspace shell (`layout.tsx`, `page.tsx`, `notes/[[...slug]]/page.tsx`); URLs are `/v/<vault>` and `/v/<vault>/notes/<slug>`. Unknown vault → `notFound()`.
- `app/api/v/[vault]/` — Route handlers for notes (`notes/[...slug]`), search (`search`), and vault assets (`assets/[...path]`). Unknown vault → 404 JSON `{ "error": "Vault not found" }`.
- `components/` — Organized by responsibility:
  - `layout/` — Workspace shell, ribbon, left/right sidebars, file explorer, bookmarks, tab bar, empty tab state, status bar, mobile header.
  - `obsidian/` — Note reader, properties, breadcrumb, backlinks/outgoing links, tag pane, hover preview, lightbox, Mermaid block, split pane, Canvas viewer, WebGL `graph-engine.ts` (PixiJS + d3-force/d3-zoom), `graph-view.tsx`, `graph-settings-panel.tsx`, `graph-node-preview.tsx`.
  - `search/` — Quick switcher (`cmdk`) and full-text search panel.
  - `ui/` — shadcn/ui primitives built on `@base-ui/react` and Tailwind CSS v4.
- `tests/` — Mirrors `src/` (`app/`, `components/`, `lib/`, `stores/`).

## Conventions & Gotchas

- **Next.js 16.5 rules**: Always check `web/AGENTS.md` and `web/node_modules/next/dist/docs/` before modifying Next.js APIs, caching, or routing. Do not remove the auto-generated `<!-- BEGIN:nextjs-agent-* -->` blocks in `web/AGENTS.md`. Note that `web/next.config.ts` enables `cacheComponents: true` and `partialPrefetching: true`.
- **Working directory matters**: `web/src/lib/obsidian/vault-registry.ts` resolves the vaults root via `path.resolve(process.cwd(), "../knowledge")` (`KNOWLEDGE_ROOT`). Running dev/build/test outside `web/` will break vault path resolution.
- **Vitest environment**: `web/vitest.config.ts` defaults to `environment: "node"`. Any React/DOM test must include `// @vitest-environment jsdom` at the top of the file. Keep pure logic in `web/src/lib/obsidian/` so it stays fast and testable in Node.
- **Path alias**: `@/*` maps to `web/src/*`.
- **Vault safety**: Do not modify, delete, or commit unrelated draft files in `knowledge/` (tests use temp dirs, not real vaults) when working on `web/` unless explicitly asked.
- **UI primitives**: `web/src/components/ui/` uses `@base-ui/react` (not Radix UI) with Tailwind CSS v4. Follow existing component patterns when adding UI elements.
