# Chat Answers Rendered Like Notes — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Finished assistant answers in the agent chat render through the note pipeline (wiki-links, embeds, callouts, KaTeX, Shiki, Mermaid, tags) and behave like a note (click to open, hover preview), with remote resource loads stripped.

**Architecture:** A new `POST /api/v/<vault>/agent/render` route runs `parseNoteMarkdown` on the answer and passes the HTML through `filterChatHtml`. The chat keeps the lightweight client render while streaming and swaps in the server HTML once the message is done. The interactive prose layer is extracted from `NoteReader` into `NoteProse` and reused by the chat.

**Tech Stack:** Next.js 16.5 route handlers, React 19, unified/rehype (`rehype-parse`, `rehype-stringify`), Zustand, Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-10-chat-note-rendering-design.md`

## Global Constraints

- All commands run from `web/`. Vitest defaults to node; DOM tests start with `// @vitest-environment jsdom`.
- Route handlers export no segment config (`runtime`, `dynamic`) — `cacheComponents` rejects it.
- Render route: 404 `{ "error": "Not found" }` unless `agentEnabled()`; 415 `unsupported_media_type`; 403 `forbidden_origin`; 413 `body_too_large` above **65,536** bytes; 400 for bad JSON / missing string `markdown`; 500 `{ "error": "Render failed" }`; success `{ "html" }`; every response `Cache-Control: no-store`.
- `NoteReader`'s rendered DOM and all existing tests stay unchanged.
- The workspace is not a git repository: skip commit steps; record progress in the task checkboxes.
- Unit tests never spawn a CLI; tests use temp-dir vaults, never `knowledge/`.

## Review Focus

1. **Answer aborted mid-stream** (`Dừng`) leaves unclosed fences/half tables → render still returns 200 with HTML; chat swaps it in. Test in Task 2.
2. **Note titles with spaces / Vietnamese diacritics** in `[[...]]` → `href` equals `noteHref(vault, slug)` and clicking navigates to that exact slug. Tests in Task 2 and Task 4.
3. **Panel reset or unmount while a render request is pending** → request aborted, no state update after unmount, no error item. Test in Task 4.
4. **Two answers both containing Mermaid** → host ids do not collide (`idPrefix` per item). Test in Task 3.
5. **Empty assistant text** (tool-only turn) → no render request is made. Test in Task 4.

---

### Task 1: Chat HTML filter

**Files:**
- Create: `src/lib/agent/note-html.ts`
- Test: `tests/lib/agent/note-html.test.ts`

**Interfaces:**
- Produces: `filterChatHtml(html: string, vault: string): string`

- [ ] **Step 1: Write the failing tests** (`vault = "demo vault"`, asset prefix `assetHref("demo vault", "")` → `/api/v/demo%20vault/assets/`):
  - `remote img becomes an external link`: `<img src="https://evil.test/x.png?q=1" alt="pic">` → no `<img`; contains `<a href="https://evil.test/x.png?q=1" target="_blank" rel="noopener noreferrer">pic</a>`.
  - `vault asset img is kept`: `<img src="/api/v/demo%20vault/assets/a.png" alt="a">` unchanged (`<img` present with that src).
  - `asset of another vault is not kept`: `<img src="/api/v/other/assets/a.png">` → no `<img`.
  - `iframe, video, audio and source with remote src become links`: each of `<iframe src="https://x.test/e">`, `<video src="https://x.test/v.mp4"></video>`, `<audio src="https://x.test/a.mp3"></audio>`, `<video><source src="https://x.test/s.mp4"></video>` → no element of that tag; an `<a href="https://x.test/…">` exists.
  - `non-http remote src is dropped`: `<img src="data:image/png;base64,AAAA">` and `<iframe src="javascript:alert(1)">` → neither the element nor any `<a>` remains.
  - `poster, srcset and url() styles are removed`: `<video src="/api/v/demo%20vault/assets/v.mp4" poster="https://x.test/p.png"></video>` keeps `<video` without `poster`; `<img src="/api/v/demo%20vault/assets/a.png" srcset="https://x.test/b.png 2x">` has no `srcset`; `<div style="background:url(https://x.test/z)">t</div>` has no `style`; `<div style="color:red">t</div>` keeps its style.
  - `external links open in a new tab`: `<a href="https://example.com">e</a>` → `target="_blank"` and `rel="noopener noreferrer"`; `<a href="/v/demo%20vault/notes/A">A</a>` gets no `target`.

- [ ] **Step 2: Run** `npx vitest run tests/lib/agent/note-html.test.ts` — Expected: FAIL (module not found).

- [ ] **Step 3: Implement `filterChatHtml`** with `unified().use(rehypeParse, { fragment: true })`, a tree walk, then `rehype-stringify`. A src counts as allowed when it starts with `assetHref(vault, "")` from `@/lib/obsidian/url`. A replacement link's text is the element's `alt`, else `title`, else the URL. Replace `<video>` and `<audio>` together with their `<source>` children: if any of them is remote, the whole element becomes one link (first remote URL). Removal works on hast nodes only (no DOM), so it runs on the server.

- [ ] **Step 4: Run** the same command — Expected: PASS.

---

### Task 2: Render endpoint

**Files:**
- Create: `src/lib/agent/request-guards.ts` (moved from the run route)
- Modify: `src/app/api/v/[vault]/agent/run/route.ts` (import the guards; delete the local copies of `isJsonContentType`, `originAllowed`, `BodyTooLargeError`, `readCappedText`, `json`)
- Create: `src/app/api/v/[vault]/agent/render/route.ts`
- Test: `tests/app/api/v/agent-render.test.ts`; existing `tests/app/api/v/agent-run.test.ts` must still pass

**Interfaces:**
- Consumes: `filterChatHtml` (Task 1); `parseNoteMarkdown(raw, currentSlug, index)` from `@/lib/obsidian/parser`; `vaultFromRouteParam`, `isVaultNotFound`, `vaultNotFoundResponse`, `VaultIndexLoader` from `@/lib/obsidian/vault-api`; `getVaultIndex` from `@/lib/obsidian/vault-registry`.
- Produces:
  - `request-guards.ts`: `isJsonContentType(value: string | null): boolean`, `originAllowed(req: Request): boolean`, `class BodyTooLargeError extends Error`, `readCappedText(req: Request, max: number): Promise<string>`, `jsonResponse(status: number, body: unknown): Response` (`Content-Type: application/json`, `Cache-Control: no-store`).
  - `render/route.ts`: `export const MAX_RENDER_BYTES = 65_536`; `export function createRenderPostHandler(deps?: { load?: VaultIndexLoader }): (req: Request, ctx: { params: Promise<{ vault: string }> }) => Promise<Response>`; `export const POST = createRenderPostHandler()`.

- [ ] **Step 1: Write the failing tests** in `agent-render.test.ts`, using the run-route test's setup pattern (temp vault `t` built with `buildVaultIndex`, a `load` that throws `VaultNotFoundError` for other names, `AGENT_ENABLED` saved/restored). The temp vault contains `Ghi chú mới.md` (`# Ghi chú mới\nnội dung\n`) and `B.md` (`![[B]]` — a self-embed). Requests go to `http://127.0.0.1:3000/api/v/t/agent/render`.
  - `404 when the agent is disabled` (`AGENT_ENABLED` unset) → body `{ error: "Not found" }`.
  - `404 for an unknown vault` (ctx vault `nope`).
  - `415 for non-JSON`, `403 for a cross-site Origin` (`origin: https://evil.test`), `413 above 65,536 bytes` (`markdown: "x".repeat(65_537)`), `400 for invalid JSON` (`"{"`), `400 when markdown is not a string` (`{ markdown: 1 }`).
  - `renders wiki-links to noteHref`: `{ markdown: "Xem [[Ghi chú mới]]" }` → 200, `Cache-Control: no-store`, html contains `href="${noteHref("t", "Ghi chú mới")}"`.
  - `filters remote images`: `{ markdown: "![x](https://evil.test/a.png)" }` → html has no `<img`, contains `https://evil.test/a.png` inside an `<a`.
  - `renders a half-finished answer`: `{ markdown: "```ts\nconst a = 1\n| a | b |\n|---" }` → 200 with non-empty html.
  - `self-embed terminates`: `{ markdown: "![[B]]" }` → 200.

- [ ] **Step 2: Run** `npx vitest run tests/app/api/v/agent-render.test.ts` — Expected: FAIL (module not found).

- [ ] **Step 3: Move the guards** into `request-guards.ts` unchanged (rename the run route's `json` helper to `jsonResponse` there) and update the run route's imports.

- [ ] **Step 4: Run** `npx vitest run tests/app/api/v/agent-run.test.ts` — Expected: PASS (refactor kept behavior).

- [ ] **Step 5: Implement `createRenderPostHandler`.** Order mirrors the run route: read `ctx.params` and content type, then `agentEnabled()` → 404; content type → 415; origin → 403; `readCappedText(req, MAX_RENDER_BYTES)` → 413; vault → 404; JSON / `typeof body.markdown === "string"` → 400; then `filterChatHtml((await parseNoteMarkdown(markdown, "", index)).html, vault)` → 200 `{ html }`. Wrap in try/catch with `unstable_rethrow(error)` first, log `"[agent/render] failed"`, answer 500 `{ error: "Render failed" }`.

- [ ] **Step 6: Run** both route test files — Expected: PASS.

---

### Task 3: `NoteProse` extraction

**Files:**
- Create: `src/components/obsidian/note-prose.tsx`
- Modify: `src/components/obsidian/note-reader.tsx` (replace the prose `div`, Mermaid/code-copy effects, click handler, `HoverPreview`, `ImageLightbox` with `<NoteProse>`; keep quote-highlight effects in `NoteReader`, operating on the forwarded ref)
- Test: `tests/components/obsidian/note-prose.test.tsx`; existing `tests/components/obsidian/note-reader-highlight.test.tsx` and `hover-preview.test.tsx` must pass

**Interfaces:**
- Produces:
  ```ts
  export interface NoteProseProps {
    html: string;
    /** Prefix for Mermaid host ids; unique per rendered document. */
    idPrefix: string;
    onInternalLinkClick?: (slug: string) => void;
    /** Called first on every click inside the prose (NoteReader clears its quote highlight here). */
    onProseClick?: () => void;
    className?: string;
    proseRef?: React.RefObject<HTMLDivElement | null>;
  }
  export function NoteProse(props: NoteProseProps): React.JSX.Element
  ```
  The prose element keeps the classes `obsidian-prose vault-content` plus `className`. `HoverPreview` keeps its `key` of `` `hover-${idPrefix}:${html.length}` ``.

- [ ] **Step 1: Write the failing tests** (jsdom, render with `tests/helpers/render-in-vault`, mock `next/navigation` and `@/components/obsidian/mermaid-block` to `({ code }) => <div data-testid="mermaid">{code}</div>`):
  - `internal link click calls onInternalLinkClick with the slug`: html `<a href="${noteHref("demo", "Ghi chú mới")}">x</a>` (the helper's vault is `demo`) → click → called with `"Ghi chú mới"`; with `ctrlKey: true` → not called.
  - `unresolved links are not intercepted`: same anchor with `data-unresolved="true"` → not called.
  - `tag button opens search`: `<button class="obsidian-inline-tag" data-tag="x">#x</button>` → click → `useWorkspaceStore.getState().searchQuery === "tag:#x"` and `leftPanelTab === "search"`.
  - `code blocks get a copy button`: `<pre><code>a</code></pre>` → one `button.obsidian-code-copy`.
  - `mermaid host ids use idPrefix and do not collide`: render two `NoteProse` with `idPrefix` `"chat-a"` and `"chat-b"`, each `<pre><code class="language-mermaid">graph TD</code></pre>` → two `[data-testid="mermaid"]` elements, and no duplicate `id` among `[id]` elements in the container.

- [ ] **Step 2: Run** `npx vitest run tests/components/obsidian/note-prose.test.tsx` — Expected: FAIL.

- [ ] **Step 3: Implement `NoteProse`** by moving the existing logic out of `NoteReader` (Mermaid host ids become `` `${idPrefix}-mermaid-${idx}` ``; `NoteReader` passes `idPrefix={note.slug}`, `onProseClick={clearQuoteHighlight}`, its own `proseRef`, and `onInternalLinkClick`).

- [ ] **Step 4: Run** `npx vitest run tests/components/obsidian` — Expected: PASS, including the unchanged NoteReader tests.

---

### Task 4: Chat renders finished answers as notes

**Files:**
- Modify: `src/lib/agent/client.ts` (add `renderAnswer`)
- Modify: `src/components/agent/chat-message.tsx` (`AssistantText`, new `vault` prop)
- Modify: `src/components/agent/chat-panel.tsx` (pass `vault` to `ChatMessage`)
- Modify: `src/app/globals.css` (compact `.agent-note` rules)
- Test: `tests/lib/agent/client.test.ts`, `tests/components/agent/chat-message.test.tsx`

**Interfaces:**
- Consumes: `NoteProse` (Task 3); route from Task 2.
- Produces: `renderAnswer(vault: string, markdown: string, signal?: AbortSignal): Promise<string | null>` — POSTs `{ markdown }` as JSON to `` `/api/v/${encodeURIComponent(vault)}/agent/render` ``; returns `html` on 200 with a non-empty string, otherwise `null`; never throws (network/abort → `null`). `ChatMessageProps` gains `vault: string`.

- [ ] **Step 1: Write the failing tests.**
  - `client.test.ts` → `renderAnswer posts JSON and returns html`: stub `fetch` → `{ html: "<p>x</p>" }` → `"<p>x</p>"`; assert URL `/api/v/demo%20vault/agent/render`, method POST, header `content-type: application/json`, body `{"markdown":"m"}`. `renderAnswer returns null on 500 and on network error`.
  - `chat-message.test.tsx` (render inside `tests/helpers/render-in-vault`; mock `next/navigation` with a `push` spy; stub `fetch`):
    - `done answer swaps in server HTML`: fetch returns `{ html: '<p data-testid="srv">S</p>' }` → `findByTestId("srv")`; prose root has class `agent-note`.
    - `streaming answer does not request a render`: `done: false` → fetch not called; existing lightweight output shown.
    - `empty answer does not request a render`: `done: true`, text `""` → fetch not called.
    - `render failure keeps the lightweight HTML`: fetch rejects → `assistant-markdown` still shows the bold text; no error text rendered.
    - `clicking a note link navigates with router.push`: server html `<a href="${noteHref(vault, "Ghi chú mới")}">n</a>` → click → `push` called with that href; `ctrlKey` click → `push` not called.
    - `unmount while pending aborts the request`: fetch returns a never-resolving promise capturing `init.signal` → unmount → `signal.aborted === true`, no React warning about updates on unmounted components (spy `console.error` not called).
  - Update the existing sanitize test in `chat-message.test.tsx` to pass `vault` and `done: false` (it asserts the lightweight renderer).

- [ ] **Step 2: Run** `npx vitest run tests/lib/agent/client.test.ts tests/components/agent/chat-message.test.tsx` — Expected: FAIL.

- [ ] **Step 3: Implement.** `AssistantText` takes `{ vault, id, text, done }`; when `done && text.trim()` it calls `renderAnswer` in an effect keyed on `[vault, text, done]` with an `AbortController` aborted in the cleanup, and stores the HTML in state. With HTML it renders `<NoteProse html idPrefix={`chat-${id}`} className="agent-note" onInternalLinkClick={(slug) => router.push(noteHref(vault, slug))} />`; otherwise the current lightweight `div`. `ChatPanel` passes `vault={vault}`.

- [ ] **Step 4: Add compact styles** to `globals.css` under `.agent-note.obsidian-prose`: `font-size: 0.75rem; line-height: 1.6`; `h1`–`h3` at `0.95rem` / `0.875rem` / `0.8rem`; block margins `0.4rem`; `pre` and `.callout` `font-size: 0.7rem`; embeds `max-height: 16rem; overflow: auto`.

- [ ] **Step 5: Run** the Step 2 command plus `npx vitest run tests/components/agent` — Expected: PASS. The chat-panel tests' fetch mock throws on `/agent/render`, so `renderAnswer` returns `null` there and they keep passing; if a test now logs the unexpected-fetch error, make that mock return 404 for `/agent/render` instead.

---

### Task 5: Prompt asks for note links

**Files:**
- Modify: `src/lib/agent/prompt.ts` (the `Answering:` block)
- Test: `tests/lib/agent/prompt.test.ts`

- [ ] **Step 1: Write the failing test** `prompt asks for wiki-links and forbids remote media`: `buildSystemPrompt("v")` contains `"[[Note title]]"`, `"[[Note title#Heading]]"`, `"> [!note]"`, `"$...$"`, `"![[...]]"` and `"Never use remote images, iframes or raw HTML"`.

- [ ] **Step 2: Run** `npx vitest run tests/lib/agent/prompt.test.ts` — Expected: FAIL.

- [ ] **Step 3: Append** to the `Answering:` block:
  ```
  - Format the answer as an Obsidian note. Link every note you mention as [[Note title]], or [[Note title#Heading]] for a section, using titles exactly as the tools return them.
  - You may use callouts (> [!note], > [!tip], > [!warning]) and math ($...$ inline, $$...$$ block).
  - Embed a note with ![[...]] only when the user asks to see its content inline.
  - Never use remote images, iframes or raw HTML.
  ```

- [ ] **Step 4: Run** the same command — Expected: PASS.

---

### Final verification

- [ ] `npm test` — all files pass.
- [ ] `npm run lint` — no output errors.
- [ ] `npx tsc --noEmit -p .` — no errors.
- [ ] Manual check against the dev server already on `http://localhost:3000` (AGENT_ENABLED=1, hot reload): ask a question, confirm the finished answer shows note styling, a `[[link]]` opens the note in the workspace, hovering shows the preview.
