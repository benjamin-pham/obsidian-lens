# Copy as Markdown Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Copy a whole note, one heading section, or an Agent Chat answer to the clipboard as Markdown.

**Architecture:** A pure server function builds the Markdown (public frontmatter + comment-free body, or one section found by heading order via `remark-parse`). A new read-only route serves it as `text/markdown`. The client fetches it on click and writes the clipboard through `ClipboardItem` with a Promise (keeps Safari's user activation), falling back to `copyText`. Four UI surfaces call it; chat copies `item.text` directly.

**Tech Stack:** Next.js route handlers, React 19, TypeScript, `unified`/`remark-parse`/`remark-gfm`/`remark-math`, `gray-matter`, `@base-ui/react`, Tailwind v4, vitest + Testing Library (jsdom).

**Spec:** `docs/superpowers/specs/2026-12-11-copy-as-markdown-design.md`

## Global Constraints

- The project does **not** use git: there are no commit steps. Do not run `git`.
- All commands run inside `web/`. Tests: `npx vitest run <path>`; full suite `npm test`; lint `npm run lint`.
- No new dependency. `unist-util-visit` is not a direct dependency: walk the mdast by hand.
- Read-only: the new route only has `GET`.
- `NoteApiResponse` is not changed.
- Whole note = `publicFrontmatter(data)` as YAML (omitted when empty) + `stripObsidianComments(note.rawContent)`.
- Section = body only, heading line through the line before the next heading of the same or higher level; child headings included; trimmed + one trailing `\n`.
- Success/failure copy text: toast `"Copied Markdown"` / `"Copy failed"`; chat inline label `"Copied"` / `"Copy failed"` for 1500 ms.
- Labels: menu item `"Copy as Markdown"`; header button `aria-label="Copy as Markdown"`; heading button `aria-label="Copy section as Markdown"`, class `obsidian-heading-copy`.
- Route: `GET /api/v/[vault]/markdown/[...slug]?section=<heading-id>`, 200 `Content-Type: text/markdown; charset=utf-8`, `Cache-Control: no-store`; 404 `{ error: "Note not found" }` / `{ error: "Section not found" }`.

## Review Focus

1. **Heading inside a callout or blockquote** (`> ## x`) — must count as a heading so later sections still copy correctly. Test in Task 1.
2. **`#` inside fenced code or `$$` math** — must not count as a heading. Test in Task 1.
3. **Headings of embedded notes (`![[Other]]`)** — must get no copy button (their ids are not in this note's `headings`). Test in Task 5.
4. **Private frontmatter (`_secret`, `draft`)** — must never reach the clipboard. Test in Task 1 and Task 2 (route).
5. **Clicking the heading button** — must not navigate, open the path menu, or trigger the code-block/link handlers. Test in Task 5.

---

### Task 1: `buildNoteMarkdown` (pure)

**Files:**
- Create: `web/src/lib/obsidian/note-markdown.ts`
- Test: `web/tests/lib/obsidian/note-markdown.test.ts`

**Interfaces:**
- Consumes: `ObsidianNote`, `HeadingItem` (`src/lib/obsidian/types.ts`); `publicFrontmatter`, `stripObsidianComments` (`src/lib/obsidian/vault-text.ts`); `gray-matter`.
- Produces: `export function buildNoteMarkdown(note: Pick<ObsidianNote, "rawContent" | "frontmatter">, headings: HeadingItem[], sectionId?: string): string | null`

Note: `note.frontmatter` is already public (normalized through `publicFrontmatter` in `vault-entry.ts`); still pass it through `publicFrontmatter` so the function is safe on its own.

- [ ] **Step 1: Write the failing tests**

Build notes with a helper `note(rawContent, frontmatter = {})` and headings with `h(id, level, text = id)`.

```ts
describe("buildNoteMarkdown – whole note", () => {
  it("prepends public frontmatter as YAML and keeps the body", () => {
    const md = buildNoteMarkdown(note("# A\nbody\n", { title: "T", tags: ["x"] }), [])!;
    expect(md.startsWith("---\n")).toBe(true);
    expect(md).toContain("title: T");
    expect(md).toContain("# A\nbody");
  });
  it("drops draft and _private keys", () => {
    const md = buildNoteMarkdown(note("b", { title: "T", draft: true, _secret: "s" }), [])!;
    expect(md).not.toContain("draft");
    expect(md).not.toContain("_secret");
  });
  it("emits no --- block when public frontmatter is empty", () => {
    expect(buildNoteMarkdown(note("body\n", { _x: 1 }), [])).toBe("body\n");
  });
  it("removes %% comments and normalizes CRLF", () => {
    expect(buildNoteMarkdown(note("a\r\n%%hidden%%\r\nb\r\n"), [])).not.toMatch(/hidden|\r/);
  });
});

describe("buildNoteMarkdown – section", () => {
  const body = "intro\n# A\na\n## A1\na1\n# B\nb\n";
  const hs = [h("a", 1), h("a1", 2), h("b", 1)];
  it("includes child headings and stops at the same level", () => {
    expect(buildNoteMarkdown(note(body), hs, "a")).toBe("# A\na\n## A1\na1\n");
  });
  it("last section runs to the end", () => {
    expect(buildNoteMarkdown(note(body), hs, "b")).toBe("# B\nb\n");
  });
  it("has no frontmatter", () => {
    expect(buildNoteMarkdown(note(body, { title: "T" }), hs, "b")).not.toContain("title");
  });
  it("picks duplicate headings by order (x, x-1)", () => {
    const md = buildNoteMarkdown(note("# X\none\n# X\ntwo\n"), [h("x", 1), h("x-1", 1)], "x-1");
    expect(md).toBe("# X\ntwo\n");
  });
  it("ignores # inside fenced code and $$ math", () => {
    const b = "# A\n```\n# not\n```\n$$\n# no\n$$\n# B\nb\n";
    expect(buildNoteMarkdown(note(b), [h("a", 1), h("b", 1)], "b")).toBe("# B\nb\n");
  });
  it("counts a heading inside a callout so later sections stay aligned", () => {
    const b = "# A\n> [!note]\n> ## Inner\n> x\n# B\nb\n";
    expect(buildNoteMarkdown(note(b), [h("a", 1), h("inner", 2), h("b", 1)], "b")).toBe("# B\nb\n");
  });
  it("a heading inside %% comment does not shift the order", () => {
    const b = "%%\n# Hidden\n%%\n# A\na\n";
    expect(buildNoteMarkdown(note(b), [h("a", 1)], "a")).toBe("# A\na\n");
  });
  it("accepts a block-id heading id", () => {
    expect(buildNoteMarkdown(note("# A ^k\na\n"), [h("block-k", 1)], "block-k")).toBe("# A ^k\na\n");
  });
  it("returns null for an unknown id", () => {
    expect(buildNoteMarkdown(note(body), hs, "nope")).toBeNull();
  });
  it("returns null when heading levels disagree with the parser", () => {
    expect(buildNoteMarkdown(note(body), [h("a", 2), h("a1", 2), h("b", 1)], "a")).toBeNull();
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run tests/lib/obsidian/note-markdown.test.ts`
Expected: FAIL — cannot resolve `@/lib/obsidian/note-markdown`.

- [ ] **Step 3: Implement `buildNoteMarkdown` in `src/lib/obsidian/note-markdown.ts`**

- `body = stripObsidianComments(note.rawContent)`.
- Whole note: `fm = publicFrontmatter(note.frontmatter)`; if `Object.keys(fm).length === 0` return `body`, else `matter.stringify(body, fm)`.
- Section: `k = headings.findIndex(x => x.id === sectionId)`; `-1` → `null`. Parse `body` with `unified().use(remarkParse).use(remarkGfm).use(remarkMath).parse(body)`; recursively walk `children` collecting `{ depth, offset: node.position!.start.offset! }` for `type === "heading"` in document order. If `depths.join() !== headings.map(x => x.level).join()` → `null`. `end` = first later offset whose depth `<=` this depth, else `body.length`. Return `body.slice(start, end).trim() + "\n"`.

- [ ] **Step 4: Run to verify pass**

Run: `npx vitest run tests/lib/obsidian/note-markdown.test.ts`
Expected: PASS (all tests).

---

### Task 2: Markdown route + URL helper

**Files:**
- Create: `web/src/app/api/v/[vault]/markdown/[...slug]/route.ts`
- Modify: `web/src/app/api/v/[vault]/notes/[...slug]/route.ts` (move `decodeSlugSegments` out)
- Modify: `web/src/lib/obsidian/vault-api.ts` (export `decodeSlugSegments(segments?: string[]): string`, body moved verbatim)
- Modify: `web/src/lib/obsidian/url.ts` (add helper)
- Test: `web/tests/app/api/v/[vault]/markdown/[...slug]/route.test.ts`, `web/tests/lib/obsidian/url.test.ts` (add case; create the file if absent)

**Interfaces:**
- Consumes: `buildNoteMarkdown` (Task 1); `getNoteBySlug` (`@/lib/obsidian/vault`); `renderNote` (`@/lib/obsidian/render-cache`); `vaultFromRouteParam`, `isVaultNotFound`, `vaultNotFoundResponse`, `VaultIndexLoader` (`@/lib/obsidian/vault-api`).
- Produces:
  - `export function createNoteMarkdownGetHandler(load?: VaultIndexLoader): (request: Request, context: { params: Promise<{ vault: string; slug?: string[] }> }) => Promise<Response>` and `export const GET = createNoteMarkdownGetHandler()`.
  - `export function apiNoteMarkdownHref(vault: string, slug: string, section?: string): string` in `url.ts` → `/api/v/<enc vault>/markdown/<encoded segments>` plus `?section=<encodeURIComponent(section)>` when given.

- [ ] **Step 1: Write the failing tests**

Copy the fixture setup of `tests/app/api/v/[vault]/notes/[...slug]/route.test.ts` (temp `knowledge/demo`, `process.cwd` spy, `loaderFor(root)`), with fixtures:
`Plan.md` = `"---\ntitle: Plan\n_secret: s\n---\n# Goal\ng\n## Sub\ns\n# Next\nn\n"` and `Board.canvas` = `'{"nodes":[],"edges":[]}'`.

```ts
const call = (slug: string[], query = "", vault = "demo") =>
  createNoteMarkdownGetHandler(loaderFor(knowledgeRoot))(
    new Request(`http://x/api${query}`),
    { params: Promise.resolve({ vault, slug }) });

it("200 text/markdown whole note without private keys", async () => {
  const res = await call(["Plan"]);
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
  expect(res.headers.get("cache-control")).toBe("no-store");
  const text = await res.text();
  expect(text).toContain("title: Plan");
  expect(text).not.toContain("_secret");
  expect(text).toContain("# Goal\ng");
});
it("returns one section", async () => {
  expect(await (await call(["Plan"], "?section=goal")).text()).toBe("# Goal\ng\n## Sub\ns\n");
});
it("404 Section not found", async () => {
  const res = await call(["Plan"], "?section=nope");
  expect(res.status).toBe(404);
  expect(await res.json()).toEqual({ error: "Section not found" });
});
it.each([[["Board"]], [["Missing"]]])("404 Note not found for %j", async (slug) => {
  expect((await call(slug)).status).toBe(404);
});
it("404 for an unknown vault", async () => {
  expect((await call(["Plan"], "", "nope")).status).toBe(404);
});
```

`url.test.ts`:

```ts
expect(apiNoteMarkdownHref("my vault", "Dự án/Ghi chú")).toBe("/api/v/my%20vault/markdown/D%E1%BB%B1%20%C3%A1n/Ghi%20ch%C3%BA");
expect(apiNoteMarkdownHref("v", "a", "mục-1")).toBe("/api/v/v/markdown/a?section=m%E1%BB%A5c-1");
```

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run "tests/app/api/v/[vault]/markdown" tests/lib/obsidian/url.test.ts`
Expected: FAIL — module / export not found.

- [ ] **Step 3: Implement**

- Move `decodeSlugSegments` to `vault-api.ts` and import it in the notes route (no behavior change).
- Route mirrors the notes route's structure (`try` → `unstable_rethrow` → log `"[markdown] request failed"` → 500 JSON with `no-store`). Read `section` from `new URL(request.url).searchParams.get("section")`. Only call `renderNote(index, note)` when `section` is non-empty; pass `headings` (or `[]`) to `buildNoteMarkdown`.
- Add `apiNoteMarkdownHref` next to `apiNoteHref`, reusing `encodeSegments`.

- [ ] **Step 4: Run to verify pass**

Run: `npx vitest run "tests/app/api/v/[vault]/markdown" "tests/app/api/v/[vault]/notes" tests/lib/obsidian/url.test.ts`
Expected: PASS (the notes route tests still pass after the move).

---

### Task 3: Client clipboard + fetch helpers

**Files:**
- Modify: `web/src/lib/clipboard.ts`
- Create: `web/src/lib/obsidian/note-markdown-client.ts`
- Test: `web/tests/lib/clipboard.test.ts` (add `describe("copyTextAsync")`), `web/tests/lib/obsidian/note-markdown-client.test.ts`

**Interfaces:**
- Consumes: `apiNoteMarkdownHref` (Task 2); `copyText` (existing).
- Produces:
  - `export async function copyTextAsync(getText: () => Promise<string>): Promise<boolean>` — never throws.
  - `export async function fetchNoteMarkdown(vault: string, slug: string, section?: string): Promise<string>` — throws `Error` on `!res.ok`.
  - `export function copyNoteMarkdown(vault: string, slug: string, section?: string): Promise<boolean>` = `copyTextAsync(() => fetchNoteMarkdown(vault, slug, section))` (in `note-markdown-client.ts`; UI tasks mock this one function).

- [ ] **Step 1: Write the failing tests**

In `clipboard.test.ts` (jsdom already set up there), stub `globalThis.ClipboardItem` with a class recording its constructor argument.

```ts
describe("copyTextAsync", () => {
  it("writes a ClipboardItem synchronously with a Promise<Blob>", async () => {
    const write = vi.fn().mockResolvedValue(undefined);
    clipboard({ write, writeText: vi.fn() });
    const p = copyTextAsync(() => Promise.resolve("# md"));
    expect(write).toHaveBeenCalledTimes(1);           // before any await resolves
    expect(await p).toBe(true);
    const blob = await (write.mock.calls[0][0][0].items["text/plain"] as Promise<Blob>);
    expect(await blob.text()).toBe("# md");
  });
  it("falls back to copyText with the same text when write rejects", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    clipboard({ write: vi.fn().mockRejectedValue(new Error("denied")), writeText });
    const getText = vi.fn(() => Promise.resolve("x"));
    expect(await copyTextAsync(getText)).toBe(true);
    expect(writeText).toHaveBeenCalledWith("x");
    expect(getText).toHaveBeenCalledTimes(1);
  });
  it("uses copyText when ClipboardItem is missing", async () => { /* delete ClipboardItem; expect writeText("x") */ });
  it("returns false when getText rejects", async () => {
    clipboard({ write: vi.fn().mockRejectedValue(new Error("x")), writeText: vi.fn() });
    expect(await copyTextAsync(() => Promise.reject(new Error("404")))).toBe(false);
  });
});
```

`note-markdown-client.test.ts` (stub `fetch` with `vi.stubGlobal`):

```ts
it("GETs the markdown URL and returns the text", async () => {
  const fetchMock = vi.fn().mockResolvedValue(new Response("# A", { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  expect(await fetchNoteMarkdown("demo", "Plan", "a")).toBe("# A");
  expect(fetchMock).toHaveBeenCalledWith("/api/v/demo/markdown/Plan?section=a");
});
it("throws on 404", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 404 })));
  await expect(fetchNoteMarkdown("demo", "Plan")).rejects.toThrow();
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run tests/lib/clipboard.test.ts tests/lib/obsidian/note-markdown-client.test.ts`
Expected: FAIL — missing exports.

- [ ] **Step 3: Implement**

`copyTextAsync`: start `const textPromise = getText()` first and attach a no-op `.catch` so an early rejection is not unhandled. If `typeof ClipboardItem !== "undefined" && navigator.clipboard?.write`, call `navigator.clipboard.write([new ClipboardItem({ "text/plain": textPromise.then(t => new Blob([t], { type: "text/plain" })) })])` without awaiting anything before it; on success return `true`. On rejection or no `ClipboardItem`: `try { return await copyText(await textPromise) } catch { return false }`.

- [ ] **Step 4: Run to verify pass**

Run: `npx vitest run tests/lib/clipboard.test.ts tests/lib/obsidian/note-markdown-client.test.ts`
Expected: PASS (existing `copyText` tests still pass).

---

### Task 4: Context menu "Copy as Markdown"

**Files:**
- Modify: `web/src/components/layout/path-context-menu.tsx`
- Test: `web/tests/components/layout/path-context-menu.test.tsx`

**Interfaces:**
- Consumes: `copyNoteMarkdown(vault, slug)` (Task 3).

- [ ] **Step 1: Write the failing tests**

Add `vi.mock("@/lib/obsidian/note-markdown-client", () => ({ copyNoteMarkdown: vi.fn() }))`, reset it to `mockResolvedValue(true)` in `beforeEach`, and add a canvas `TreeNode` (`{ type: "file", name: "Board", slug: "Board", path: "Board.canvas", kind: "canvas" }`) to the tree.

```ts
it("offers all four copy actions for a note", () => {
  open();
  expect(screen.getAllByRole("menuitem").map((i) => i.textContent))
    .toEqual(["Copy path", "Copy URL", "Copy wiki-link", "Copy as Markdown"]);
});
it("does not offer Copy as Markdown for a canvas", () => {
  open(canvas);
  expect(screen.queryByRole("menuitem", { name: "Copy as Markdown" })).toBeNull();
});
it("copies the note as Markdown and shows the toast", async () => {
  open();
  fireEvent.click(screen.getByRole("menuitem", { name: "Copy as Markdown" }));
  expect(copyNoteMarkdown).toHaveBeenCalledWith("demo", "Projects/Plan");
  expect(await screen.findByRole("status")).toHaveTextContent("Copied Markdown");
});
it("shows Copy failed when copying fails", async () => { /* mockResolvedValue(false) → "Copy failed" */ });
```

Update the existing "offers all three copy actions for a file" test to the four-item list above (replace it).

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run tests/components/layout/path-context-menu.test.tsx`
Expected: FAIL — menu item missing.

- [ ] **Step 3: Implement**

Add the item after "Copy wiki-link", only when `target.fileKind === "note"`. Generalize the local `copy` helper to take a `() => Promise<boolean>` so it calls `close()` **before** starting the copy, keeping the copy inside the click gesture: `run(() => copyNoteMarkdown(vault, target.slug), "Copied Markdown")`. Existing items keep using `copyText`.

- [ ] **Step 4: Run to verify pass**

Run: `npx vitest run tests/components/layout/path-context-menu.test.tsx`
Expected: PASS.

---

### Task 5: Note header button + heading section buttons

**Files:**
- Modify: `web/src/components/obsidian/note-prose.tsx` (new prop + injection effect)
- Modify: `web/src/components/obsidian/note-reader.tsx` (header button, toast, pass handler)
- Modify: `web/src/app/globals.css` (next to `.obsidian-code-copy`, ~line 401)
- Test: `web/tests/components/obsidian/note-prose.test.tsx`, `web/tests/components/obsidian/note-reader-copy.test.tsx` (new)

**Interfaces:**
- Consumes: `copyNoteMarkdown` (Task 3); `useVault()` (`@/components/obsidian/vault-context`); `CopiedToast`.
- Produces: `NoteProseProps.onCopySection?: (headingId: string) => void`.

- [ ] **Step 1: Write the failing tests**

`note-prose.test.tsx`:

```ts
const html = '<h2 id="a">A</h2><p>x</p><div class="obsidian-embed"><h2 id="e">E</h2></div><h3>no id</h3>';
it("adds a section copy button to headings with an id, outside embeds", () => {
  const onCopySection = vi.fn();
  renderProse({ html, onCopySection });
  const buttons = screen.getAllByRole("button", { name: "Copy section as Markdown" });
  expect(buttons).toHaveLength(1);
  fireEvent.click(buttons[0]);
  expect(onCopySection).toHaveBeenCalledWith("a");
});
it("adds no heading buttons without onCopySection", () => {
  renderProse({ html });
  expect(screen.queryByRole("button", { name: "Copy section as Markdown" })).toBeNull();
});
it("a heading button click does not reach onProseClick or link handling", () => {
  const onProseClick = vi.fn(); const onInternalLinkClick = vi.fn();
  renderProse({ html: '<h2 id="a"><a href="/v/demo/notes/X">A</a></h2>', onCopySection: vi.fn(), onProseClick, onInternalLinkClick });
  fireEvent.click(screen.getByRole("button", { name: "Copy section as Markdown" }));
  expect(onProseClick).not.toHaveBeenCalled();
  expect(onInternalLinkClick).not.toHaveBeenCalled();
});
it("removes heading buttons when html changes", () => { /* rerender with new html → old button gone, one new */ });
```

(Use the file's existing render helper/wrappers; `renderProse` stands for it.)

`note-reader-copy.test.tsx` (mock `@/lib/obsidian/note-markdown-client`; render `NoteReader` inside `VaultProvider vault="demo"` with `note.slug = "Plan"`, `html = '<h2 id="goal">Goal</h2>'`, as `note-reader-highlight.test.tsx` does):

```ts
it("header button copies the whole note", async () => {
  fireEvent.click(screen.getByRole("button", { name: "Copy as Markdown" }));
  expect(copyNoteMarkdown).toHaveBeenCalledWith("demo", "Plan");
  expect(await screen.findByRole("status")).toHaveTextContent("Copied Markdown");
});
it("heading button copies that section", async () => {
  fireEvent.click(screen.getByRole("button", { name: "Copy section as Markdown" }));
  expect(copyNoteMarkdown).toHaveBeenCalledWith("demo", "Plan", "goal");
});
it("shows Copy failed", async () => { /* mockResolvedValue(false) */ });
```

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run tests/components/obsidian/note-prose.test.tsx tests/components/obsidian/note-reader-copy.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement**

- `note-prose.tsx`: a separate `useEffect` keyed on `[html, onCopySection]`, same inject/cleanup shape as the code-copy effect. For each `root.querySelectorAll("h1,h2,h3,h4,h5,h6")` with a non-empty `id` and `!el.closest(".obsidian-embed")`: append a `<button type="button" class="obsidian-heading-copy" aria-label="Copy section as Markdown">` containing an inline copy SVG (14 px, `aria-hidden`). Its click listener calls `e.preventDefault(); e.stopPropagation(); onCopySection(id)`. Cleanup removes the buttons. Because the prose's own click handler runs in React (delegated at the root), `stopPropagation` on the native listener prevents it.
- `note-reader.tsx`: `const vault = useVault()`; `const [toast, setToast] = useState<string | null>(null)`; `copy = (section?: string) => void copyNoteMarkdown(vault, note.slug, section).then(ok => setToast(ok ? "Copied Markdown" : "Copy failed"))`. Pass `onCopySection` wrapped in `useCallback` (deps `[vault, note.slug]`). Add a `ghost`/`icon-sm` `Button` with `ClipboardCopy` icon and `aria-label="Copy as Markdown"` immediately before the bookmark button (wrap both in a `flex shrink-0 gap-1` div). Render `<CopiedToast message={toast} onDone={...} />`.
- `globals.css`: `.obsidian-prose .obsidian-heading-copy` — inline, `margin-left: .4em`, `opacity: 0`, muted color, no border/background, `vertical-align: middle`; visible (`opacity: 1`) on `:is(h1,h2,h3,h4,h5,h6):hover > &` and on `&:focus-visible`. Hidden in print (`@media print { display: none }`).

- [ ] **Step 4: Run to verify pass**

Run: `npx vitest run tests/components/obsidian`
Expected: PASS (all existing `obsidian` component tests included).

---

### Task 6: Chat answer copy button

**Files:**
- Modify: `web/src/components/agent/chat-message.tsx`
- Test: `web/tests/components/agent/chat-message.test.tsx`

**Interfaces:**
- Consumes: `copyText` (`@/lib/clipboard`).
- Produces: an internal `CopyAnswerButton({ text }: { text: string })` in the same file.

- [ ] **Step 1: Write the failing tests**

Mock `@/lib/clipboard` (`copyText: vi.fn().mockResolvedValue(true)`); use fake timers for the reset case.

```ts
it("a finished answer has a Copy button that copies the raw Markdown", async () => {
  renderItem({ kind: "assistant", id: "1", text: "**hi** [[Note]]", done: true });
  fireEvent.click(screen.getByRole("button", { name: "Copy as Markdown" }));
  expect(copyText).toHaveBeenCalledWith("**hi** [[Note]]");
  expect(await screen.findByRole("button", { name: "Copy as Markdown" })).toHaveTextContent("Copied");
});
it("label returns to Copy after 1500 ms", async () => { /* advance 1500 → "Copy" */ });
it("shows Copy failed when copyText returns false", async () => { /* … */ });
it.each([
  [{ text: "partial", done: false }],
  [{ text: "   ", done: true }],
])("no Copy button for %j", (patch) => {
  renderItem({ kind: "assistant", id: "1", ...patch });
  expect(screen.queryByRole("button", { name: "Copy as Markdown" })).toBeNull();
});
```

(`renderItem` stands for the file's existing render helper.)

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run tests/components/agent/chat-message.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement**

In the `"assistant"` case return a fragment: `<AssistantText … />` followed, when `item.done && item.text.trim()`, by `<CopyAnswerButton text={item.text} />`. It's a `Button variant="ghost" size="xs"` (or the smallest existing size) with `aria-label="Copy as Markdown"`, label state `"Copy" | "Copied" | "Copy failed"`, reset by a 1500 ms timer that is cleared on unmount and on re-click. Keep `AssistantText`'s `memo` untouched.

- [ ] **Step 4: Run to verify pass**

Run: `npx vitest run tests/components/agent/chat-message.test.tsx`
Expected: PASS.

---

### Task 7: Whole-suite verification

- [ ] **Step 1:** Run `npm test` → all tests pass.
- [ ] **Step 2:** Run `npm run lint` → no errors.
- [ ] **Step 3:** Run `npx tsc --noEmit` → no errors.
- [ ] **Step 4: Manual check** with `npm run dev` on the `demo` vault: right-click a note → "Copy as Markdown" pastes frontmatter + body; header button does the same; hovering a heading shows the button and pastes only that section (including a heading after a callout); a finished chat answer's Copy pastes its Markdown. Stop the dev server afterwards.
