# Copy as Markdown — Design

Date: 2026-12-11
Status: approved in conversation (approach A, "keep what the view shows"); awaiting written-spec review.

## Goal

Let the reader copy note content as Markdown, either the **whole note** or **one
section** (a heading plus everything under it), and copy **Agent Chat answers** as
Markdown.

| Surface | Copies | Source |
|---|---|---|
| File context menu → "Copy as Markdown" (notes only, not canvas, not folders) | whole note | server endpoint |
| Copy icon button in the note header (next to the breadcrumb/title) | whole note | server endpoint |
| Copy button on each heading in a rendered note (shown on hover/focus) | that section | server endpoint |
| Copy button under each finished assistant message in Agent Chat | the message | `item.text` in the client |

## Content rules ("keep what the view shows")

- **Whole note** = public frontmatter + body.
  - Public frontmatter = `publicFrontmatter(data)` (drops `draft` and `_`-prefixed keys),
    serialized back to YAML with `matter.stringify` (`gray-matter`, already a dependency).
    When the public frontmatter is empty, no `---` block is emitted.
  - Body = `stripObsidianComments(note.rawContent)` with HTML comments (`<!-- … -->` in raw-HTML
    nodes, not inside code) removed: neither is shown in the view, so neither is copied. CRLF is
    normalized to LF.
- **Section** = body only (no frontmatter): from the heading line up to (not including) the
  next heading of the same or a higher level, or the end of the note. Child headings are
  included. Result is trimmed with a single trailing newline.
- **Chat message** = `item.text` exactly as streamed (already Markdown). Only offered when
  `item.done` and the text is non-empty.

## Constraints

- Read-only viewer; no write endpoints.
- No new dependency. UI uses `@base-ui/react` + Tailwind v4 and the existing
  `CopiedToast`, `Button`, `Tooltip` components.
- Existing behavior of the note view, the code-block Copy buttons, heading anchors,
  hover preview, and chat rendering must not change.
- The note API payload (`NoteApiResponse`) is not enlarged.

## Architecture

### 1. `src/lib/obsidian/note-markdown.ts` (new, pure)

```ts
export function buildNoteMarkdown(
  note: ObsidianNote,
  headings: HeadingItem[],
  sectionId?: string,
): string | null;
```

- No `sectionId` → whole-note string as defined above.
- With `sectionId` → find its position `k` in `headings` (parser order, which already
  carries the parser's dedup ids `x`, `x-1`, … and `block-<id>` ids). Parse the body with
  `unified().use(remarkParse).use(remarkGfm).use(remarkMath).parse(body)` (the same
  Markdown front end as `parseNoteMarkdown`) and collect every `heading` node in document
  order — including headings inside callouts/blockquotes and setext headings — with its
  `depth` and `position.start.offset`. Take the k-th one. Matching is **by order**, not by
  id text, because ids depend on rendered text and dedup counters.
  - The section runs from the start of the heading's LINE to the start of the line of the next
    collected heading with `depth <=` this one's (else `body.length`), so `> ` / `- ` prefixes of
    headings in callouts or lists stay whole.
  - The generated GFM footnotes heading (`id="footnote-label"`, appended last by remark-rehype)
    is dropped from `headings` only when it is the one extra last entry.
  - Guard: the list of collected depths must equal the list of `headings[*].level`
    (same length, same order). If it differs, or `sectionId` is not in `headings`, return
    `null`.
  - `splitSections` (agent) is not used: it does not see headings inside blockquotes, so one
    callout heading would shift every section after it.
- Computed on `stripObsidianComments(note.rawContent)`, the same string
  `parseNoteMarkdown` renders headings from (`parser.ts`), so a heading inside a `%%`
  comment never shifts the order.

### 2. Route `GET /api/v/[vault]/markdown/[...slug]?section=<heading-id>` (new)

`src/app/api/v/[vault]/markdown/[...slug]/route.ts`, built as a factory
`createNoteMarkdownGetHandler(load = getVaultIndex)` like the notes route.

- Vault/slug decoding and the vault-not-found path are the same as the notes route
  (extract shared `decodeSlugSegments` instead of copying it).
- Look up the note with `getNoteBySlug`. Canvas or unknown slug → 404 JSON
  `{ error: "Note not found" }`.
- Section requests get headings from `renderNote(index, note)` (cached). Whole-note
  requests do not render.
- `buildNoteMarkdown` returns `null` → 404 `{ error: "Section not found" }`.
- 200 body: the Markdown, `Content-Type: text/markdown; charset=utf-8`,
  `Cache-Control: no-store`.
- Unexpected error → 500 JSON, logged with `[markdown]`, `unstable_rethrow` first.

### 3. Client helpers

`src/lib/clipboard.ts`:

```ts
export async function copyTextAsync(getText: () => Promise<string>): Promise<boolean>;
```

- If `window.ClipboardItem` and `navigator.clipboard?.write` exist: call
  `navigator.clipboard.write([new ClipboardItem({ "text/plain": getText().then(t => new Blob([t], { type: "text/plain" })) })])`
  **synchronously inside the click handler** (keeps Safari's user activation), and
  return `true` on success.
- Otherwise (no `ClipboardItem`), or if `clipboard.write` rejects while `getText()`
  resolved: fall back to `copyText(await getText())` (the same promise, not a second fetch).
- A `getText` rejection → `false`. Never throws.

`src/lib/obsidian/note-markdown-client.ts` (new, client-safe):

```ts
export async function fetchNoteMarkdown(vault: string, slug: string, section?: string): Promise<string>;
```

Builds the URL with the same per-segment encoding the app uses for note API calls, and
throws on a non-OK response.

### 4. UI

1. **Context menu** — `path-context-menu.tsx`: new item "Copy as Markdown" after
   "Copy wiki-link", rendered only when `target.kind === "file" && target.fileKind === "note"`.
   Uses `copyTextAsync(() => fetchNoteMarkdown(vault, target.slug))`; toast
   "Copied Markdown" / "Copy failed".
2. **Note header** — `note-reader.tsx` `<header>`: icon button (`ClipboardCopy` from
   lucide-react, `aria-label="Copy as Markdown"`, tooltip "Copy as Markdown") copying the
   whole note; same toast.
3. **Heading buttons** — `note-prose.tsx`: new optional prop
   `onCopySection?: (headingId: string) => void`. When set, after render inject one
   button per `h1`–`h6` with an `id` that is **not inside `.obsidian-embed`** (embedded
   notes' headings belong to another note) (same DOM-injection pattern and cleanup as the
   code-block Copy buttons), class `obsidian-heading-copy`, `aria-label="Copy section as Markdown"`,
   visible on heading `:hover`/`:focus-within` and on keyboard focus. Clicking it must not
   trigger the heading anchor/link handlers (`stopPropagation`). `note-reader.tsx` passes
   the handler; chat's `NoteProse` does not, so chat headings get no button.
4. **Chat** — `chat-message.tsx`: small "Copy" ghost button under each assistant message
   with `done && text.trim()`, calling `copyText(item.text)`. Feedback is inline: the
   button label changes to "Copied" (or "Copy failed") for 1.5 s, like the code-block
   Copy buttons.

## Error handling

Network error, non-OK response, or clipboard denial → "Copy failed" toast (inline
button label in chat). Nothing throws into React; the page state is unchanged.

## Testing (vitest, TDD)

- `note-markdown.test.ts`: public vs private frontmatter, empty frontmatter (no `---`),
  `%%` comments removed, CRLF, whole note; section includes child headings and stops at
  same/higher level; last section runs to the end; duplicate headings (`x`, `x-1`);
  `#` lines inside fenced code are not headings; unknown id → `null`; heading inside a
  `%%` comment does not shift the order.
- Route test (factory with a fake loader): 200 + `text/markdown` content type for a note,
  404 for canvas, unknown slug, unknown section, unknown vault.
- `clipboard.test.ts`: `ClipboardItem` path, fallback path, `getText` rejection → `false`.
- Component tests: the menu item is shown for notes only; heading buttons appear only
  when `onCopySection` is passed and call it with the heading id; the chat button copies
  `item.text` and is hidden while streaming.

## Out of scope

- Converting wiki-links/callouts to plain CommonMark.
- Copying a selected text range as Markdown.
- Copying canvas files or whole folders.

## Known limitations

- A raw HTML heading (`<h2 id="x">` typed in the note) gets a copy button in the reader but is
  not in the parser's `headings`, so copying it reports "Copy failed".
- The notes API is cached up to 30 s while the markdown route is `no-store`; right after a vault
  change a stale page's heading id can briefly report "Copy failed". Nothing wrong is copied.
