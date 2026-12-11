# Chat @mentions and Attachments Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In the Vault Agent Chat composer, users mention vault files/folders inline (`@`, `@file:`, `@directory:`) and attach up to 5 text/image files; the agent answers from vault + attachment when the attachment's topic is in the vault, otherwise says it is not related.

**Architecture:** Mentions stay plain text in the prompt; the run route parses and resolves them against the vault index and prepends a reference block. Attachments travel as base64 in the existing JSON body, are validated server-side, text attachments are folded into the prompt, images are passed to the adapters (Claude content blocks; Codex `local_image` files in a per-run temp dir). The system prompt gains an "Attachments and references" section.

**Tech Stack:** Next.js 16.5 route handlers, React 19, Zustand 5, `@anthropic-ai/claude-agent-sdk` (`prompt: AsyncIterable<SDKUserMessage>`), `@openai/codex-sdk` (`runStreamed(UserInput[])`), Vitest 4.

**Spec:** `docs/superpowers/specs/2026-12-11-chat-attachments-mentions-design.md`

**Depends on:** `docs/superpowers/plans/2026-12-11-path-context-menu.md` Task 1 (`TreeNode.path`). Run that task first if it is not done.

## Global Constraints

- Run every command from `web/`. Component tests start with `// @vitest-environment jsdom`. Unit tests never spawn a real CLI.
- Route handlers export no segment config. Feature stays behind `AGENT_ENABLED=1`.
- Run route accepts `application/json` only and keeps `originAllowed`.
- Limits (`ATTACHMENT_LIMITS` in `lib/agent/config.ts`): `maxFiles: 5`, `maxTextBytes: 100 * 1024`, `maxImageBytes: 4 * 1024 * 1024`, `maxTotalBytes: 12 * 1024 * 1024`; text extensions `.md .txt .csv .json` (case-insensitive); images PNG, JPEG, WebP by magic bytes. `MAX_BODY_BYTES = 17 * 1024 * 1024`.
- Mentions: max 10 tokens parsed; folder listing max 50 items then `+N more`; ambiguous lists max 5 candidates; autocomplete max 20 items.
- Mention regex (start of text or after whitespace): `@(file|directory):("[^"]+"|\S+)`. Paths compared after `normalize("NFC")`.
- `MAX_MESSAGE_CHARS` (4,000) applies to the user's typed message only, not to the composed prompt.
- Error bodies: 400 `{ error: "invalid_attachment", detail: string }`, 413 `{ error: "body_too_large" }`.
- Default prompt when text is empty and files are attached: `Analyse the attached file(s).`
- Chat history stores attachment metadata only: `{ name: string; kind: "text" | "image"; size: number }`.
- The repo is not a git repository: "Checkpoint" steps mean run the listed tests; commit only if git has been initialised.

## Review Focus

- Vietnamese names typed on macOS (NFD) vs index (NFC): `@file:Kế hoạch` must resolve (Task 2 test `resolves NFD token against NFC index`).
- Uppercase extensions / types (`REPORT.MD`, `photo.JPG`) are accepted on client and server (Task 3 test `accepts uppercase extensions`; Task 9 test `accepts uppercase extension`).
- A 4,000-char message plus attachments and mentions passes validation even though the composed prompt is longer (Task 4 test `message cap ignores composed context`).
- A follow-up turn (`sessionId` set) with images: Claude still receives `resume` together with the iterable prompt (Task 5 test `keeps resume with images`).
- Abort mid-run with images on Codex: the temp image dir is removed (Task 6 test `removes temp dir on abort`).

---

### Task 1: Client mention helpers

**Files:**
- Create: `web/src/lib/agent/mentions.ts` (client-safe, no Node imports)
- Test: `web/tests/lib/agent/mentions.test.ts`

**Interfaces:**
- Consumes: `TreeNode.path`.
- Produces:
  ```ts
  export type MentionKind = "file" | "directory";
  export interface MentionItem { kind: MentionKind; path: string; name: string; fileKind?: "note" | "canvas" }
  export interface MentionQuery { start: number; end: number; kind: MentionKind | null; query: string }
  export function findMentionQuery(text: string, caret: number): MentionQuery | null;
  export function formatMentionToken(kind: MentionKind, path: string): string; // quotes when path has whitespace
  export function flattenTree(tree: TreeNode[]): MentionItem[];          // drops paths with both whitespace and `"`
  export function rankMentionItems(items: MentionItem[], q: MentionQuery, limit?: number /* 20 */): MentionItem[];
  export const MENTION_RE: RegExp; // global, shared with server parsing
  ```

- [ ] **Step 1: Write failing tests:**
  - `findMentionQuery("hi @pla", 7)` → `{ start: 3, end: 7, kind: null, query: "pla" }`; `"@file:pl"` → `kind: "file", query: "pl"`; `"@directory:Pro"` → `kind: "directory"`; `"mail a@b.com"` at end → `null`; caret before `@` → `null`; `@file:"Meet` (open quote) → `query: "Meet"`.
  - `formatMentionToken("file", "A/Plan.md")` → `"@file:A/Plan.md"`; `("file", "Meeting notes/Q4 plan.md")` → `'@file:"Meeting notes/Q4 plan.md"'`.
  - `flattenTree`: nested folder and files; canvas `fileKind: "canvas"`; a path `a "b" c.md` excluded.
  - `rankMentionItems`: kind filter; name-prefix matches before path-substring matches; case-insensitive; limit 20.
- [ ] **Step 2: Run** `npx vitest run tests/lib/agent/mentions.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** to the signatures.
- [ ] **Step 4: Run** same — Expected: PASS.
- [ ] **Step 5: Checkpoint.**

### Task 2: Server mention resolution and block

**Files:**
- Create: `web/src/lib/agent/mention-resolve.ts`
- Test: `web/tests/lib/agent/mention-resolve.test.ts`

**Interfaces:**
- Consumes: `MENTION_RE`, `MentionKind` (Task 1); `VaultIndex` (`tree`, `notesBySlug`, `canvasesBySlug`).
- Produces:
  ```ts
  export interface MentionToken { raw: string; kind: MentionKind; target: string }
  export type ResolvedMention =
    | { token: MentionToken; status: "file"; title: string; path: string }
    | { token: MentionToken; status: "folder"; path: string; items: { title: string; path: string }[]; more: number }
    | { token: MentionToken; status: "ambiguous"; candidates: string[] }
    | { token: MentionToken; status: "not_found" };
  export function parseMentions(prompt: string): MentionToken[];            // max 10, dedup by raw
  export function resolveMentions(tokens: MentionToken[], index: VaultIndex): ResolvedMention[];
  export function buildMentionBlock(resolved: ResolvedMention[]): string;   // "" when empty
  ```

- [ ] **Step 1: Write failing tests** (index from `buildVaultIndex(tmpDir, "t")` over a temp vault, as in `tests/lib/agent/vault-tools.test.ts`):
  - parse: 12 tokens → 10; quoted token target without quotes; email ignored.
  - resolve file: exact path; basename with/without `.md`, case-insensitive; `ambiguous` with ≤5 candidates; `not_found`.
  - resolve directory: exact folder path; folder name; listing recursive, 60 notes → 50 items + `more: 10`.
  - `resolves NFD token against NFC index`.
  - block exact text for one of each status:
    ```
    The user referenced these vault items; prioritise them:
    - @file:Plan → Note "Plan" (01 Projects/Plan.md)
    - @directory:01 Projects → Folder "01 Projects": Plan (01 Projects/Plan.md) (+10 more)
    - @file:Budget → ambiguous: Finance/Budget.md, Archive/Budget.md
    - @file:Foo → not found in the vault
    ```
    (items joined with `, `; ` (+N more)` only when `more > 0`; canvases labelled `Canvas` instead of `Note`).
- [ ] **Step 2: Run** `npx vitest run tests/lib/agent/mention-resolve.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** same — Expected: PASS.
- [ ] **Step 5: Checkpoint.**

### Task 3: Attachment validation

**Files:**
- Modify: `web/src/lib/agent/config.ts` (add `ATTACHMENT_LIMITS`, `TEXT_ATTACHMENT_EXTS`)
- Create: `web/src/lib/agent/attachments.ts` (server)
- Test: `web/tests/lib/agent/attachments.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface RawAttachment { name: string; mime: string; data: string } // client imports with `import type`
  export type ValidatedAttachment =
    | { kind: "text"; name: string; text: string; size: number }
    | { kind: "image"; name: string; mime: "image/png" | "image/jpeg" | "image/webp"; data: Buffer; size: number };
  export type AttachmentResult = { ok: true; attachments: ValidatedAttachment[] } | { ok: false; detail: string };
  export function validateAttachments(raw: unknown): AttachmentResult; // undefined → ok, []
  export function sanitizeAttachmentName(name: string): string;        // strip C0/C1 controls, ≤120 chars
  ```

- [ ] **Step 1: Write failing tests:** not an array → error; 6 files → `detail` mentions `5`; text 100 KB + 1 byte → error; image 4 MB + 1 → error; total > 12 MB (3 × 4 MB images + 1 text) → error; bad base64 → error; PNG/JPEG/WebP signatures detected and client `mime` overridden; `image/png` mime with JPEG bytes → kind image mime `image/jpeg`; non-image bytes with `image/*` mime → error; `.exe` → error; invalid UTF-8 text → error; `accepts uppercase extensions`; name with `\n` and 200 chars → sanitized to ≤120 with no controls.
- [ ] **Step 2: Run** `npx vitest run tests/lib/agent/attachments.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** (`Buffer.from(data, "base64")`, re-encode check to reject malformed base64; `TextDecoder("utf-8", { fatal: true })`).
- [ ] **Step 4: Run** same — Expected: PASS.
- [ ] **Step 5: Checkpoint.**

### Task 4: Request parsing, prompt composition and route

**Files:**
- Create: `web/src/lib/agent/compose-prompt.ts`
- Modify: `web/src/lib/agent/runner.ts:19-26` (`RunRequest`), `:82-108` (`parseRunRequest`), `:258-268` (adapter call)
- Modify: `web/src/lib/agent/adapters/types.ts` (`EngineRunInput.images`)
- Modify: `web/src/app/api/v/[vault]/agent/run/route.ts:41` (`MAX_BODY_BYTES`), after `parseRunRequest` (mention block from the loaded index)
- Test: `web/tests/lib/agent/compose-prompt.test.ts`, `web/tests/lib/agent/runner.test.ts`, `web/tests/app/api/v/agent-run.test.ts`

**Interfaces:**
- Consumes: Tasks 2, 3.
- Produces:
  ```ts
  // compose-prompt.ts
  export function composePrompt(p: { mentionBlock: string; texts: { name: string; text: string }[]; message: string }): string;
  // runner.ts
  interface RunRequest { …existing; attachments: ValidatedAttachment[]; mentionBlock?: string }
  // parseRunRequest error "invalid_attachment" carries detail: ParsedRunRequest = … | { ok: false; error: string; detail?: string }
  // adapters/types.ts
  interface EngineRunInput { …existing; images: { mime: string; data: Buffer }[] }
  ```
  `composePrompt` order: mention block, blank line, each `<attachment name="…">\n…\n</attachment>` (name with `"`, `<`, `>` escaped as `&quot;` `&lt;` `&gt;`), blank line, message. Empty parts omitted.

- [ ] **Step 1: Write failing tests:**
  - `composePrompt`: exact output for block + one text + message; message only → message unchanged.
  - `parseRunRequest`: `invalid_attachment` + `detail` from `validateAttachments`; `message cap ignores composed context` (4,000-char message + 1 attachment → ok); empty message with attachments → ok and `message === "Analyse the attached file(s)."`; empty message without attachments → `empty_message`.
  - `runAgent` with a fake adapter: received `prompt` equals `composePrompt(...)`; `images` contains the image attachments only; no attachments → `images: []` and `prompt === message`.
  - route: body of 17 MB + 1 byte → 413 `body_too_large`; invalid attachment → 400 `{ error: "invalid_attachment", detail }`; `@file:Plan` in message → fake adapter prompt starts with `The user referenced these vault items`.
- [ ] **Step 2: Run** `npx vitest run tests/lib/agent/compose-prompt.test.ts tests/lib/agent/runner.test.ts tests/app/api/v/agent-run.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.** Route: after parsing, `const index = await load(vault)` (reuse the existing call's result) → `mentionBlock = buildMentionBlock(resolveMentions(parseMentions(req.message), index))`; return `json(400, { error, detail })` when `detail` exists.
- [ ] **Step 4: Run** same — Expected: PASS; existing runner/route tests still pass.
- [ ] **Step 5: Checkpoint.**

### Task 5: Claude adapter — image content blocks

**Files:**
- Modify: `web/src/lib/agent/adapters/claude.ts:236` (`QueryFn` prompt type), `:264` (query call)
- Test: `web/tests/lib/agent/adapters.test.ts`

**Interfaces:**
- Produces: `export function buildClaudePrompt(input: Pick<EngineRunInput, "prompt" | "images">): string | AsyncIterable<SDKUserMessage>` — string when `images` is empty; otherwise an iterable yielding one `{ type: "user", parent_tool_use_id: null, message: { role: "user", content: [{ type: "text", text }, …{ type: "image", source: { type: "base64", media_type, data } }] } }`.

- [ ] **Step 1: Write failing tests:** no images → fake `query` receives the string; two images → receives an async iterable whose single message has 1 text + 2 image blocks with base64 of the buffers; `keeps resume with images` (sessionId set → `options.resume` equals it).
- [ ] **Step 2: Run** `npx vitest run tests/lib/agent/adapters.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** same — Expected: PASS.
- [ ] **Step 5: Checkpoint.**

### Task 6: Codex adapter — `local_image` temp files

**Files:**
- Modify: `web/src/lib/agent/adapters/codex.ts:262-264` (`ThreadLike.runStreamed` input type), `:309` (call), `run` `finally`
- Test: `web/tests/lib/agent/adapters.test.ts`

**Interfaces:**
- Produces: `export async function writeCodexImages(images: EngineRunInput["images"]): Promise<{ dir: string; paths: string[] } | null>` — `null` for no images; `fs.mkdtemp(path.join(os.tmpdir(), "vault-agent-img-"))`, `chmod 0o700`, files `img-<n>.<png|jpg|webp>`.

- [ ] **Step 1: Write failing tests** (fake `createCodex` capturing the input): no images → string input (unchanged); images → `[{ type: "text", text: buildCodexPrompt(input) }, { type: "local_image", path }…]` and each path exists during the run with mode `0700` dir; dir removed after success, after a thrown SDK error, and `removes temp dir on abort`; `mkdtemp` failure (injected) → error event code `exit`.
- [ ] **Step 2: Run** `npx vitest run tests/lib/agent/adapters.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** (`fs.rm(dir, { recursive: true, force: true })` in `finally`; add an optional `writeImages` dep to `CodexAdapterDeps` for the failure test).
- [ ] **Step 4: Run** same — Expected: PASS.
- [ ] **Step 5: Checkpoint.**

### Task 7: System prompt section

**Files:**
- Modify: `web/src/lib/agent/prompt.ts` (append before `How to navigate`)
- Test: `web/tests/lib/agent/prompt.test.ts`

- [ ] **Step 1: Write failing test:** `buildSystemPrompt("demo")` contains the exact "Attachments and references:" section from the spec §3 with `"demo"` substituted, and existing scope rules unchanged.
- [ ] **Step 2: Run** `npx vitest run tests/lib/agent/prompt.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** — copy the spec text verbatim.
- [ ] **Step 4: Run** same — Expected: PASS.
- [ ] **Step 5: Checkpoint.**

### Task 8: Composer mention picker

**Files:**
- Create: `web/src/components/agent/mention-picker.tsx`
- Modify: `web/src/components/agent/chat-input.tsx` (caret tracking, key handling, `tree` prop)
- Modify: `web/src/components/agent/chat-panel.tsx` (`ChatPanelProps.tree`), `web/src/components/layout/right-sidebar.tsx` (`RightSidebarProps.tree`), `web/src/components/layout/workspace-shell.tsx` (pass `tree` at both `<RightSidebar>` sites)
- Test: `web/tests/components/agent/chat-input.test.tsx` (new), `web/tests/components/agent/chat-panel.test.tsx`

**Interfaces:**
- Consumes: Task 1 helpers.
- Produces: `MentionPicker({ items, activeIndex, onPick, onHover }: { items: MentionItem[]; activeIndex: number; onPick(i: MentionItem): void; onHover(i: number): void })` — `role="listbox"`, options `role="option"` `aria-selected`.

- [ ] **Step 1: Write failing tests:** typing `@pl` shows a listbox with `Plan`; `@file:` shows files only; `@directory:` folders only; ArrowDown + Enter inserts `@file:01 Projects/Plan.md ` replacing `@pl`, and `onSend` is **not** called; Tab picks; Escape closes and the next Enter sends; typing `a@b` shows no list; path with spaces inserted quoted.
- [ ] **Step 2: Run** `npx vitest run tests/components/agent/chat-input.test.tsx` — Expected: FAIL.
- [ ] **Step 3: Implement.** Recompute `findMentionQuery(text, selectionStart)` on change/select; items `rankMentionItems(flattenTree(tree), q)` memoised on `tree`; after insert set caret after the token.
- [ ] **Step 4: Run** `npx vitest run tests/components/agent tests/components/layout` — Expected: PASS.
- [ ] **Step 5: Checkpoint.**

### Task 9: Composer attachments, request and draft restore

**Files:**
- Create: `web/src/components/agent/attachment-chips.tsx`
- Create: `web/src/lib/agent/attachment-client.ts` (client-side checks + `FileReader` base64)
- Modify: `web/src/components/agent/chat-input.tsx` (📎 button, drop, paste, chips, `onSend(text, files)`)
- Modify: `web/src/components/agent/chat-panel.tsx` (`send`), `web/src/lib/agent/client.ts:26-60` (`startRun` options and body), `web/src/stores/agent-store.ts` (user item metadata, `draft`)
- Test: `web/tests/lib/agent/attachment-client.test.ts`, `web/tests/components/agent/chat-input.test.tsx`, `web/tests/lib/agent/client.test.ts`

**Interfaces:**
- Consumes: `ATTACHMENT_LIMITS`, `TEXT_ATTACHMENT_EXTS` (Task 3).
- Produces:
  ```ts
  export interface PendingAttachment { id: string; file: File; kind: "text" | "image"; previewUrl?: string }
  export type AttachmentMeta = { name: string; kind: "text" | "image"; size: number };
  export function checkFiles(current: PendingAttachment[], incoming: File[]): { accepted: PendingAttachment[]; errors: string[] };
  export function toRawAttachments(list: PendingAttachment[]): Promise<RawAttachment[]>;
  // ChatInputProps.onSend: (text: string, attachments: PendingAttachment[]) => void
  // startRun opts: { …; attachments?: PendingAttachment[] }
  // ChatItem user: { …; attachments?: AttachmentMeta[] }
  // AgentState: draft: { text: string; attachments: PendingAttachment[] } | null; takeDraft(): AgentState["draft"]
  ```

- [ ] **Step 1: Write failing tests:**
  - `checkFiles`: 6th file rejected with an error naming the 5-file limit; oversize text/image; total > 12 MB; `.pdf` rejected; `accepts uppercase extension` (`photo.JPG`, `NOTES.MD`).
  - chat-input: picking files via the hidden input shows chips with name and size; × removes (object URL revoked); drop and image paste add chips; send enabled with files and empty text; after send chips clear.
  - client: body contains `attachments` with base64 data; on a 400 response the store `draft` holds the text and files and the composer restores them (chat-input reads `takeDraft()` on change of `historyRev`/`draft`).
  - store: user item stores `attachments` metadata only (no `data`/`File`).
- [ ] **Step 2: Run** `npx vitest run tests/lib/agent/attachment-client.test.ts tests/components/agent/chat-input.test.tsx tests/lib/agent/client.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.** Hidden `<input type="file" multiple accept=".md,.txt,.csv,.json,image/png,image/jpeg,image/webp">`; error text shown under the composer for 4 s; set `draft` in `failRun` only for non-429 4xx responses.
- [ ] **Step 4: Run** same plus `npx vitest run tests/components/agent tests/stores` — Expected: PASS.
- [ ] **Step 5: Checkpoint.**

### Task 10: Attachment chips in messages and history

**Files:**
- Modify: `web/src/components/agent/chat-message.tsx` (user item renders `AttachmentChips` read-only)
- Modify: `web/src/lib/agent/chat-history.ts:43-69` (keep `attachments` that match `AttachmentMeta`, drop malformed)
- Test: `web/tests/lib/agent/chat-history.test.ts`, `web/tests/components/agent/chat-message.test.tsx`

- [ ] **Step 1: Write failing tests:** saved session round-trips `attachments` metadata; malformed entries (missing size, extra `data`) are stripped; user message shows chip names; no chip row when there are none.
- [ ] **Step 2: Run** `npx vitest run tests/lib/agent/chat-history.test.ts tests/components/agent/chat-message.test.tsx` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** same — Expected: PASS.
- [ ] **Step 5: Checkpoint.**

### Task 11: Whole-feature verification

- [ ] **Step 1:** `npm run lint` — Expected: no errors.
- [ ] **Step 2:** `npm test` — Expected: all pass.
- [ ] **Step 3:** `npm run build` — Expected: success.
- [ ] **Step 4:** Start a preview dev server with `AGENT_ENABLED=1` (≤ 4 h, stop afterwards) and run `AGENT_MCP_BASE_URL=<url> npm run agent:smoke`; then manually, for Claude and Codex: (a) `@directory:01 Projects` question, (b) an in-scope `.md` attachment, (c) an out-of-scope image → agent replies that the content is not related to the vault, (d) a 6th file and a 5 MB image are rejected in the composer.
- [ ] **Step 5: Checkpoint.**
