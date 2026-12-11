# Guide Vault (`knowledge/guide/`) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Create the tracked Vietnamese documentation vault `knowledge/guide/` covering Obsidian Lens usage, Obsidian document authoring, and operations/deployment, complete with an overview Canvas, live syntax showcase, SVG diagram, Templates, Obsidian Desktop config, and automated integrity tests.

**Architecture:** Organize `knowledge/guide/` into 4 role-based pillars (`01 Sử dụng Obsidian Lens/`, `02 Soạn tài liệu Obsidian/`, `03 Cài đặt & Vận hành/`, `04 Mẫu & Trưng bày/`) anchored by `Bắt đầu ở đây.md` and `Bản đồ tổng quan.canvas`. Adjust root `.gitignore` (`knowledge/*` + `!knowledge/guide/`) so only `knowledge/guide/` is tracked in Git while other vaults remain ignored. Validate the entire vault programmatically against `web/src/lib/obsidian/`'s real indexer, Markdown parser, and Canvas parser in a dedicated Vitest suite.

**Tech Stack:** Obsidian Markdown (GFM, Wiki-links, Callouts, KaTeX, Shiki, Mermaid, Embeds), JSON Canvas 1.0, SVG, Git, Vitest (`web/`).

**Spec:** `docs/superpowers/specs/2026-12-11-guide-vault-design.md`

## Global Constraints

- Vault folder path is `knowledge/guide/` (URL `/v/guide`).
- Language is 100% Vietnamese; keep standard Obsidian/UI terms in English (e.g., *Quick Switcher*, *Backlinks*, *Unlinked Mentions*, *Frontmatter*, *Callout*, *Canvas*, *Graph View*, *Bookmarks*) with Vietnamese explanation.
- Every `.md` note has YAML frontmatter with `title`, `type` (`home` | `moc` | `guide` | `showcase` | `template`), `audience` (`reader` | `author` | `operator` | `all`), `tags`, and `aliases`.
- Nested tag taxonomy is restricted to `#guide/web`, `#guide/obsidian`, `#guide/ops`, `#guide/showcase`, `#moc`, `#template`.
- Every note (except `Templates/` which are referenced from MOC/Showcase) ends with a `## Xem tiếp` section linking to related notes so Graph View has zero orphan notes.
- Only `knowledge/guide/` is tracked in Git; `knowledge/demo/` and all other vaults under `knowledge/` must remain ignored, and ephemeral Obsidian Desktop files (`workspace.json`, `workspace-mobile.json`, `plugins/`, `user/`) inside `knowledge/guide/.obsidian/` must be ignored.
- All documented keyboard shortcuts, env vars, limits, and behaviors must match the actual `web/` codebase (e.g., `Ctrl/Cmd + K`, `Ctrl/Cmd + Shift + F`, `Ctrl/Cmd + G`, `Ctrl/Cmd + Hover`, embed max depth 2 / 100 embeds / 5 MB, `.obsidian/` ignored by web indexer while Bookmarks & Graph settings live in browser `localStorage`).
- Do not modify `knowledge/demo/` or any `web/src/` production code.

## Review Focus

1. **Unresolved wiki-links outside code blocks:** Any `[[...]]` in prose that points to a renamed or misspelled note renders as an unresolved link (`is-unresolved` / broken link). Pinned in Task 6 (`guide-vault.test.ts`).
2. **Broken embeds or embed-limit hits:** Heading embed `![[Đoạn trích mẫu để nhúng#Phần nhúng theo tiêu đề]]`, block embed `![[Đoạn trích mẫu để nhúng#^doan-mau]]`, and SVG embed `![[kien-truc-obsidian-lens.svg]]` must resolve to real HTML/asset URLs without `embed-limit` or missing-embed markers. Pinned in Task 6 (`guide-vault.test.ts`).
3. **Invalid JSON Canvas 1.0 or dangling file nodes:** `Bản đồ tổng quan.canvas` must parse via `parseCanvasFile` with every `file` node resolving to an existing note and every `edge` referencing valid node IDs. Pinned in Task 6 (`guide-vault.test.ts`).
4. **Orphan notes in Graph View:** Every note in `knowledge/guide/` (including `Templates/`) must have degree >= 1 in `index.graph.links` so nothing floats disconnected. Pinned in Task 6 (`guide-vault.test.ts`).
5. **Accidental tracking of other vaults or Obsidian desktop state:** Root `.gitignore` (`knowledge/*` + `!knowledge/guide/`) and `knowledge/guide/.gitignore` must track `knowledge/guide/` while keeping `knowledge/demo/` and `.obsidian/workspace.json` ignored. Pinned in Task 1 and Task 6 verification commands.

---

### Task 1: Git Tracking, Vault Skeleton & Obsidian Desktop Config

**Files:**
- Modify: `.gitignore`
- Create: `knowledge/guide/.gitignore`
- Create: `knowledge/guide/.obsidian/app.json`
- Create: `knowledge/guide/.obsidian/bookmarks.json`
- Create: `knowledge/guide/.obsidian/core-plugins.json`
- Create: `knowledge/guide/.obsidian/graph.json`
- Create: `knowledge/guide/.obsidian/templates.json`
- Create: `knowledge/guide/Bắt đầu ở đây.md`

**Interfaces:**
- Produces: Trackable `knowledge/guide/` directory discoverable by `listVaults()` as `{ name: "guide" }`, plus root note `Bắt đầu ở đây.md`.

- [ ] **Step 1: Update root `.gitignore` to un-ignore only `knowledge/guide/`**

Replace `knowledge/` with:
```gitignore
knowledge/*
!knowledge/guide/
```

- [ ] **Step 2: Create `knowledge/guide/.gitignore`**

Add ignore rules for `.obsidian/workspace.json`, `.obsidian/workspace-mobile.json`, `.obsidian/plugins/`, `.obsidian/user/`, `.DS_Store`, `Thumbs.db`.

- [ ] **Step 3: Create Obsidian Desktop config files in `knowledge/guide/.obsidian/`**

Create valid JSON files:
- `app.json`: `"attachmentFolderPath": "04 Mẫu & Trưng bày/Attachments"`, `"newLinkFormat": "shortest"`, `"useMarkdownLinks": false`.
- `core-plugins.json`: enable `file-explorer`, `global-search`, `switcher`, `graph`, `backlink`, `outgoing-link`, `tag-pane`, `page-preview`, `templates`, `bookmarks`, `canvas`, `outline`.
- `templates.json`: `"folder": "04 Mẫu & Trưng bày/Templates"`.
- `bookmarks.json`: pin `Bắt đầu ở đây.md`, `Bản đồ tổng quan.canvas`, `04 Mẫu & Trưng bày/Phòng trưng bày cú pháp.md`.
- `graph.json`: 4 `colorGroups` matching `path:"01 Sử dụng Obsidian Lens"`, `path:"02 Soạn tài liệu Obsidian"`, `path:"03 Cài đặt & Vận hành"`, `path:"04 Mẫu & Trưng bày"`.

- [ ] **Step 4: Create `knowledge/guide/Bắt đầu ở đây.md`**

Write the home note with frontmatter (`type: home`, `audience: all`, `tags: [guide/web, moc]`, `aliases: [Home, Trang chủ, Start Here]`), intro to Obsidian Lens, 3 role-based entry paths linking to `[[MOC Sử dụng Obsidian Lens]]`, `[[MOC Soạn tài liệu Obsidian]]`, `[[MOC Cài đặt và Vận hành]]`, plus links to `[[Bản đồ tổng quan.canvas]]` and `[[Phòng trưng bày cú pháp]]`.

- [ ] **Step 5: Verify Git ignore behavior**

Run: `git check-ignore -v knowledge/demo knowledge/guide knowledge/guide/.obsidian/workspace.json`
Expected: `knowledge/demo` ignored by `.gitignore`; `knowledge/guide` NOT ignored; `knowledge/guide/.obsidian/workspace.json` ignored by `knowledge/guide/.gitignore`.

- [ ] **Step 6: Commit**

```bash
git add .gitignore knowledge/guide/.gitignore knowledge/guide/.obsidian knowledge/guide/Bắt\ đầu\ ở\ đây.md
git commit -m "chore(guide): scaffold guide vault and configure git tracking"
```

---

### Task 2: Pillar 01 — `01 Sử dụng Obsidian Lens/` (7 Notes)

**Files:**
- Create: `knowledge/guide/01 Sử dụng Obsidian Lens/MOC Sử dụng Obsidian Lens.md`
- Create: `knowledge/guide/01 Sử dụng Obsidian Lens/Giao diện và không gian làm việc.md`
- Create: `knowledge/guide/01 Sử dụng Obsidian Lens/Tìm kiếm và điều hướng nhanh.md`
- Create: `knowledge/guide/01 Sử dụng Obsidian Lens/Khám phá Graph View.md`
- Create: `knowledge/guide/01 Sử dụng Obsidian Lens/Xem Canvas và tệp đính kèm.md`
- Create: `knowledge/guide/01 Sử dụng Obsidian Lens/Sử dụng Vault Agent Chat.md`
- Create: `knowledge/guide/01 Sử dụng Obsidian Lens/Phím tắt và mẹo thao tác.md`

**Interfaces:**
- Consumes: `[[Bắt đầu ở đây]]` (Task 1); cross-links to Pillar 02/03/04 notes by their exact filenames defined in the spec.
- Produces: 7 notes under `01 Sử dụng Obsidian Lens/` tagged `#guide/web` (plus `#moc` on the MOC).

- [ ] **Step 1: Create `MOC Sử dụng Obsidian Lens.md`**

Frontmatter: `type: moc`, `audience: reader`, `tags: [guide/web, moc]`, `aliases: [Hướng dẫn Obsidian Lens, Web Guide]`. Link to all 6 child notes in reading order, plus `[[Bắt đầu ở đây]]` and `[[Phòng trưng bày cú pháp]]`.

- [ ] **Step 2: Create the 6 reader guide notes**

Write clear, practical Vietnamese documentation accurate to `web/src/`:
1. `Giao diện và không gian làm việc.md`: Ribbon, Left Sidebar (File Explorer, Search, Bookmarks), Tabs (multi-tab, pin, tab switcher, back/forward history), Right Sidebar (Local Graph, Backlinks/Outgoing Links, Tags, Chat), Status Bar, Vault Switcher, Mobile layout; note that workspace layout, Bookmarks, and Graph settings persist in browser `localStorage` (not `.obsidian/`).
2. `Tìm kiếm và điều hướng nhanh.md`: Quick Switcher (`Ctrl/Cmd + K`), Full-text Search (`Ctrl/Cmd + Shift + F`), Bookmarks, Tag Pane (nested `#cha/con`), Backlinks, Unlinked Mentions, Outgoing Links, Breadcrumb, Hover Preview. Cross-link to `[[Liên kết, thẻ và nhúng nội dung]]`.
3. `Khám phá Graph View.md`: Local Graph (depth 1–3, incoming/outgoing toggles) vs Global Graph (`Ctrl/Cmd + G`), exact `graph-filter.ts` query syntax (`#tag`, `tag:`, `path:`, `file:`, free text, double-quoted phrases, orphan toggle), Color Groups, Physics/Force settings, `Ctrl/Cmd + Hover` preview. Cross-link to `[[Liên kết, thẻ và nhúng nội dung]]` and `[[Bản đồ tổng quan.canvas]]`.
4. `Xem Canvas và tệp đính kèm.md`: Pan/zoom (`Ctrl/Cmd + Scroll`), clicking Canvas file cards, Image Lightbox (`Esc` to close), PDF/Audio (`.mp3`, `.wav`, `.ogg`)/Video (`.mp4`, `.webm`) rendering. Cross-link to `[[Tạo và tổ chức Canvas]]` and `[[Phòng trưng bày cú pháp]]`.
5. `Sử dụng Vault Agent Chat.md`: Opening `Chat` tab (when `AGENT_ENABLED=1`), picking Engine (`Claude Code` / `Codex`) & Model, vault-only scope, Trail mini-graph, Sources block & auto-opening cited notes with quote highlight, Chat Outline, Stop button, `Chat history` popover (open, resume CLI session, rename, delete; max 30 sessions per vault in `localStorage`). Cross-link to `[[Cấu hình Vault Agent Chat và bảo mật]]`.
6. `Phím tắt và mẹo thao tác.md`: Markdown table of exact shortcuts (`Ctrl/Cmd + K`, `Ctrl/Cmd + Shift + F`, `Ctrl/Cmd + G`, `Ctrl/Cmd + Hover` on Graph, `Ctrl/Cmd + Scroll` on Canvas, `Esc`) and workflow tips.

- [ ] **Step 3: Verify all 7 notes exist and have valid YAML frontmatter**

Run from `web/`: `node -e "const fs=require('fs'),p=require('path'); const d='../knowledge/guide/01 Sử dụng Obsidian Lens'; const files=fs.readdirSync(d).filter(f=>f.endsWith('.md')); console.log(files.length); for (const f of files) { const s=fs.readFileSync(p.join(d,f),'utf8'); if (!s.startsWith('---')) throw new Error(f); }"`
Expected: prints `7` and exits 0.

- [ ] **Step 4: Commit**

```bash
git add "knowledge/guide/01 Sử dụng Obsidian Lens"
git commit -m "docs(guide): add Obsidian Lens reader guide notes"
```

---

### Task 3: Pillar 02 — `02 Soạn tài liệu Obsidian/` (7 Notes)

**Files:**
- Create: `knowledge/guide/02 Soạn tài liệu Obsidian/MOC Soạn tài liệu Obsidian.md`
- Create: `knowledge/guide/02 Soạn tài liệu Obsidian/Cú pháp Markdown cơ bản.md`
- Create: `knowledge/guide/02 Soạn tài liệu Obsidian/Liên kết, thẻ và nhúng nội dung.md`
- Create: `knowledge/guide/02 Soạn tài liệu Obsidian/Frontmatter và Properties.md`
- Create: `knowledge/guide/02 Soạn tài liệu Obsidian/Callout, toán học, code và Mermaid.md`
- Create: `knowledge/guide/02 Soạn tài liệu Obsidian/Tạo và tổ chức Canvas.md`
- Create: `knowledge/guide/02 Soạn tài liệu Obsidian/Tổ chức vault và tương thích web.md`

**Interfaces:**
- Consumes: `[[Bắt đầu ở đây]]` (Task 1), Pillar 01 note titles (Task 2), and `Templates/` + `Phòng trưng bày cú pháp` filenames (Task 5).
- Produces: 7 notes under `02 Soạn tài liệu Obsidian/` tagged `#guide/obsidian` (plus `#moc` on the MOC).

- [ ] **Step 1: Create `MOC Soạn tài liệu Obsidian.md`**

Frontmatter: `type: moc`, `audience: author`, `tags: [guide/obsidian, moc]`, `aliases: [Hướng dẫn soạn Obsidian, Authoring Guide]`. Link to all 6 child notes, the 3 templates (`[[Template Ghi chú chuẩn]]`, `[[Template MOC]]`, `[[Template Hướng dẫn từng bước]]`), and `[[Phòng trưng bày cú pháp]]`.

- [ ] **Step 2: Create the 6 Obsidian authoring guide notes**

Write clear Vietnamese guides with syntax examples inside fenced code blocks (so example wiki-links don't create accidental unresolved links):
1. `Cú pháp Markdown cơ bản.md`: Headings `#`–`######`, bold/italic/strikethrough, `==highlight==`, blockquotes, lists, task lists, GFM tables, footnotes, horizontal rules, Obsidian comments `%%...%%` (stripped on web).
2. `Liên kết, thẻ và nhúng nội dung.md`: `[[Wiki-link]]`, `[[Note|Alias]]`, `[[Note#Heading]]`, `[[Note#^block-id]]`, `![[Embed]]` (note/heading/block/asset), `#tag` and `#parent/child`. Cross-link to `[[Tìm kiếm và điều hướng nhanh]]`, `[[Khám phá Graph View]]`, `[[Phòng trưng bày cú pháp]]`.
3. `Frontmatter và Properties.md`: YAML `---` header, common fields (`title`, `type`, `audience`, `tags`, `aliases`, `date`, `status`), how `aliases` power Quick Switcher & wiki-link resolution.
4. `Callout, toán học, code và Mermaid.md`: Callout types (`note`, `tip`, `info`, `warning`, `danger`, `example`, `quote`) & fold markers (`+`/`-`), KaTeX inline (`$...$`) & display (`$$...$$`), Shiki syntax-highlighted code blocks, Mermaid diagrams (`flowchart`, `sequenceDiagram`, `stateDiagram-v2`, `erDiagram`). Cross-link to `[[Phòng trưng bày cú pháp]]`.
5. `Tạo và tổ chức Canvas.md`: JSON Canvas 1.0 schema, 4 node types (`text`, `file`, `link`, `group`), `edges` (`fromNode`, `fromSide`, `toNode`, `toSide`, `toEnd`, `label`), layout best practices. Cross-link to `[[Xem Canvas và tệp đính kèm]]` and `[[Bản đồ tổng quan.canvas]]`.
6. `Tổ chức vault và tương thích web.md`: Folder/naming conventions, `Attachments/`, MOC design, and exact Obsidian Lens web constraints: read-only viewer, `.obsidian/` ignored on web (`localStorage` for Bookmarks/Graph), embed limits (max depth 2, max 100 embeds/render, 5 MB HTML cap), static Markdown recommended over dynamic community plugins (Dataview/Templater). Cross-link to `[[Quản lý đa vault]]`.

- [ ] **Step 3: Verify all 7 notes exist and have valid YAML frontmatter**

Run from `web/`: `node -e "const fs=require('fs'),p=require('path'); const d='../knowledge/guide/02 Soạn tài liệu Obsidian'; const files=fs.readdirSync(d).filter(f=>f.endsWith('.md')); console.log(files.length); for (const f of files) { const s=fs.readFileSync(p.join(d,f),'utf8'); if (!s.startsWith('---')) throw new Error(f); }"`
Expected: prints `7` and exits 0.

- [ ] **Step 4: Commit**

```bash
git add "knowledge/guide/02 Soạn tài liệu Obsidian"
git commit -m "docs(guide): add Obsidian authoring guide notes"
```

---

### Task 4: Pillar 03 — `03 Cài đặt & Vận hành/` (4 Notes)

**Files:**
- Create: `knowledge/guide/03 Cài đặt & Vận hành/MOC Cài đặt và Vận hành.md`
- Create: `knowledge/guide/03 Cài đặt & Vận hành/Cài đặt và chạy cục bộ.md`
- Create: `knowledge/guide/03 Cài đặt & Vận hành/Quản lý đa vault.md`
- Create: `knowledge/guide/03 Cài đặt & Vận hành/Cấu hình Vault Agent Chat và bảo mật.md`

**Interfaces:**
- Consumes: `[[Bắt đầu ở đây]]` (Task 1), `[[Sử dụng Vault Agent Chat]]` (Task 2), `[[Tổ chức vault và tương thích web]]` (Task 3).
- Produces: 4 notes under `03 Cài đặt & Vận hành/` tagged `#guide/ops` (plus `#moc` on the MOC).

- [ ] **Step 1: Create `MOC Cài đặt và Vận hành.md`**

Frontmatter: `type: moc`, `audience: operator`, `tags: [guide/ops, moc]`, `aliases: [Hướng dẫn vận hành, Operations Guide]`. Link to all 3 child notes and `[[Bắt đầu ở đây]]`.

- [ ] **Step 2: Create the 3 operator guide notes**

Write accurate operational docs grounded in `README.md` and `AGENTS.md`:
1. `Cài đặt và chạy cục bộ.md`: Node.js >= 20 requirement, why all commands must run inside `web/` (`KNOWLEDGE_ROOT` resolves `../knowledge`), `npm ci` → `npm run dev` / `npm run build` + `npm run start`, command reference table (`lint`, `test`, `audit:deps`, `bench:vault`, `agent:smoke`).
2. `Quản lý đa vault.md`: Adding vaults as direct non-dot subfolders in `knowledge/`, routing (`/`, `/v/<vault>`, `/v/<vault>/notes/<slug>`), fresh vault discovery on each call (`vault-registry.ts`), incremental indexing & file watcher live updates, and how `.gitignore` tracks `knowledge/guide/` while ignoring personal vaults.
3. `Cấu hình Vault Agent Chat và bảo mật.md`: Enabling `AGENT_ENABLED=1`, full env var table (`AGENT_ENABLED`, `AGENT_CLAUDE_BIN`, `AGENT_CODEX_BIN`, `AGENT_CLAUDE_MODELS`, `AGENT_CODEX_MODELS`, `AGENT_MCP_BASE_URL`), `npm run agent:smoke` verification, internal-only warning (CLIs run under server login/quota), safety limits (max 2 concurrent runs, 180 s timeout, read-only MCP, no shell/file write), and web security architecture (static page CSP, per-content-type asset CSP, `filterChatHtml` stripping remote resources).

- [ ] **Step 3: Verify all 4 notes exist and have valid YAML frontmatter**

Run from `web/`: `node -e "const fs=require('fs'),p=require('path'); const d='../knowledge/guide/03 Cài đặt & Vận hành'; const files=fs.readdirSync(d).filter(f=>f.endsWith('.md')); console.log(files.length); for (const f of files) { const s=fs.readFileSync(p.join(d,f),'utf8'); if (!s.startsWith('---')) throw new Error(f); }"`
Expected: prints `4` and exits 0.

- [ ] **Step 4: Commit**

```bash
git add "knowledge/guide/03 Cài đặt & Vận hành"
git commit -m "docs(guide): add setup, multi-vault, and operations guide notes"
```

---

### Task 5: Pillar 04 — Showcase, Embed Source, SVG, Templates & `Bản đồ tổng quan.canvas`

**Files:**
- Create: `knowledge/guide/04 Mẫu & Trưng bày/Đoạn trích mẫu để nhúng.md`
- Create: `knowledge/guide/04 Mẫu & Trưng bày/Attachments/kien-truc-obsidian-lens.svg`
- Create: `knowledge/guide/04 Mẫu & Trưng bày/Templates/Template Ghi chú chuẩn.md`
- Create: `knowledge/guide/04 Mẫu & Trưng bày/Templates/Template MOC.md`
- Create: `knowledge/guide/04 Mẫu & Trưng bày/Templates/Template Hướng dẫn từng bước.md`
- Create: `knowledge/guide/04 Mẫu & Trưng bày/Phòng trưng bày cú pháp.md`
- Create: `knowledge/guide/Bản đồ tổng quan.canvas`

**Interfaces:**
- Consumes: All note paths from Tasks 1–4.
- Produces: Live embed targets (`#Phần nhúng theo tiêu đề`, `#^doan-mau`), SVG asset `kien-truc-obsidian-lens.svg`, 3 templates, `Phòng trưng bày cú pháp.md`, and `Bản đồ tổng quan.canvas`.

- [ ] **Step 1: Create `Đoạn trích mẫu để nhúng.md` and `Attachments/kien-truc-obsidian-lens.svg`**

- `Đoạn trích mẫu để nhúng.md`: frontmatter (`type: showcase`, `audience: all`, `tags: [guide/showcase]`, `aliases: [Embed Source]`), contains `## Phần nhúng theo tiêu đề` with sample content, a standalone paragraph ending with `^doan-mau`, and `## Xem tiếp` linking back to `[[Phòng trưng bày cú pháp]]` and `[[Liên kết, thẻ và nhúng nội dung]]`.
- `Attachments/kien-truc-obsidian-lens.svg`: clean, self-contained SVG (no external fonts/URLs, high-contrast strokes/fills readable on light & dark backgrounds) illustrating `knowledge/<vault>/` → `Vault Indexer & Parser` → `Obsidian Lens Web UI` + `Vault Agent MCP`.

- [ ] **Step 2: Create the 3 template files in `04 Mẫu & Trưng bày/Templates/`**

- `Template Ghi chú chuẩn.md` (`type: template`, `audience: author`, `tags: [guide/showcase, template]`, `aliases: [Note Template]`)
- `Template MOC.md` (`type: template`, `audience: author`, `tags: [guide/showcase, template]`, `aliases: [MOC Template]`)
- `Template Hướng dẫn từng bước.md` (`type: template`, `audience: author`, `tags: [guide/showcase, template]`, `aliases: [How-to Template]`)
Each uses plain-text placeholders (no Dataview/Templater scripts) and links back to `[[MOC Soạn tài liệu Obsidian]]` in its usage note.

- [ ] **Step 3: Create `Phòng trưng bày cú pháp.md`**

Frontmatter: `type: showcase`, `audience: all`, `tags: [guide/showcase]`, `aliases: [Syntax Showcase, Showcase]`.
Include live working examples of:
- Headings, bold/italic/strikethrough, `==highlight==`, hidden Obsidian comment `%%Ghi chú ẩn này sẽ không hiển thị trên Obsidian Lens%%`
- GFM Table, Task list, Footnote (`[^1]`)
- Callouts (`note`, `tip`, `warning`, `example`, foldable `> [!info]- ...`)
- Shiki code blocks (`typescript`, `bash`, `yaml`)
- KaTeX inline (`$E = mc^2$`) and display (`$$...$$`)
- Mermaid `flowchart LR` and `sequenceDiagram`
- Wiki-links with alias & heading, live embeds `![[Đoạn trích mẫu để nhúng#Phần nhúng theo tiêu đề]]`, `![[Đoạn trích mẫu để nhúng#^doan-mau]]`, and `![[kien-truc-obsidian-lens.svg]]`
- Links to all 3 templates and `## Xem tiếp`

- [ ] **Step 4: Create `Bản đồ tổng quan.canvas`**

Valid JSON Canvas 1.0 with:
- 1 central `file` node pointing to `Bắt đầu ở đây.md`
- 4 colored `group` nodes (`01 Đọc trên Web`, `02 Soạn trên Obsidian`, `03 Cài đặt & Vận hành`, `04 Mẫu & Trưng bày`)
- Inside each group: `file` nodes pointing to the MOC + key notes (exact relative paths with `/`), plus a brief `text` node
- Directional `edges` with valid `fromNode`/`toNode` IDs and `toEnd: "arrow"` showing the learning journey.

- [ ] **Step 5: Verify `Bản đồ tổng quan.canvas` is valid JSON**

Run: `node -e "const j=JSON.parse(require('fs').readFileSync('knowledge/guide/Bản đồ tổng quan.canvas','utf8')); console.log('nodes:', j.nodes.length, 'edges:', j.edges.length);"`
Expected: prints node and edge counts (> 0) and exits 0.

- [ ] **Step 6: Commit**

```bash
git add "knowledge/guide/04 Mẫu & Trưng bày" "knowledge/guide/Bản đồ tổng quan.canvas"
git commit -m "docs(guide): add syntax showcase, templates, SVG diagram, and overview canvas"
```

---

### Task 6: Automated Integrity Test Suite & Full Verification

**Files:**
- Create: `web/tests/lib/obsidian/guide-vault.test.ts`

**Interfaces:**
- Consumes: `listVaults`, `KNOWLEDGE_ROOT` from `@/lib/obsidian/vault-registry`; `buildVaultIndex` from `@/lib/obsidian/vault`; `parseNoteMarkdown` from `@/lib/obsidian/parser`; `parseCanvasFile` from `@/lib/obsidian/canvas`.
- Produces: Permanent Vitest suite `web/tests/lib/obsidian/guide-vault.test.ts` guarding all 5 Review Focus conditions.

- [ ] **Step 1: Write `web/tests/lib/obsidian/guide-vault.test.ts`**

Add tests asserting against the real `path.resolve(KNOWLEDGE_ROOT, "guide")` vault:
1. `listVaults()` includes `{ name: "guide" }`.
2. `buildVaultIndex(guideDir, "guide")` indexes all 23 `.md` notes and 1 `.canvas` file (`Bản đồ tổng quan`).
3. Every note has non-empty frontmatter `title`, `type`, `audience`, `tags` (array), and `aliases` (array).
4. Every note parses cleanly with `parseNoteMarkdown(...)`:
   - Zero unresolved internal wiki-links or embeds (`!html.includes('data-unresolved="true"') && !html.includes("obsidian-embed-missing")`).
   - Zero `embed-limit` notices (`!html.includes("embed-limit")`).
5. `Phòng trưng bày cú pháp` renders:
   - Hidden comment `%%Ghi chú ẩn này sẽ không hiển thị trên Obsidian Lens%%` is stripped (`!html.includes("Ghi chú ẩn này sẽ không hiển thị")`).
   - Heading embed, block embed (`^doan-mau`), and SVG asset (`kien-truc-obsidian-lens.svg`) all resolve in HTML.
6. `Bản đồ tổng quan.canvas` parses via `parseCanvasFile(...)` with every `file` node resolving to a valid `noteSlug` or `assetUrl` and every edge referencing existing node IDs.
7. Graph connectivity: zero orphan notes (every note slug appears in `index.graph.links` as source or target).

- [ ] **Step 2: Run the new guide-vault test**

Run from `web/`: `npx vitest run tests/lib/obsidian/guide-vault.test.ts`
Expected: PASS (all tests green). If any link, embed, canvas path, or orphan fails, fix the vault file in `knowledge/guide/` and re-run until green.

- [ ] **Step 3: Run full test suite and lint**

Run from `web/`:
```bash
npm test
npm run lint
```
Expected: All Vitest tests pass; ESLint passes with 0 errors.

- [ ] **Step 4: Verify Git tracking status**

Run from repo root:
```bash
git status
git ls-files knowledge/ | Select-Object -First 30
```
Expected: Only `knowledge/guide/` files are tracked under `knowledge/`; `knowledge/demo/` is completely absent from `git status` and `git ls-files`.

- [ ] **Step 5: Commit test suite**

```bash
git add web/tests/lib/obsidian/guide-vault.test.ts
git commit -m "test(guide): add integrity tests for guide vault"
```
