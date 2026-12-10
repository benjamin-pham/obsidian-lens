# Vault Agent Chat Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A right-sidebar chat whose agent (Claude Code CLI or Codex CLI) answers from the current vault by walking its link graph, opens the best note and highlights the quoted passage, streams over AG-UI, renders an A2UI Sources block and draws its trail on the graph.

**Architecture:** One HTTP MCP route (`/api/agent/mcp`) serves read-only, budgeted vault tools to both CLIs and pushes tool, trail, open-note and A2UI events into a per-run `RunBus`. A per-engine adapter (Agent SDK / Codex SDK) streams text and usage. `POST /api/v/[vault]/agent/run` merges both into one AG-UI SSE stream that a non-persisted Zustand store consumes.

**Tech Stack:** Next.js 16.5 route handlers (Node runtime), React 19, Zustand 5, `@anthropic-ai/claude-agent-sdk`, `@openai/codex-sdk`, `@ag-ui/core`, `@modelcontextprotocol/sdk`, `zod`, PixiJS `GraphEngine`, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-09-vault-agent-chat-design.md`

## Global Constraints

- All commands run from `web/`. `KNOWLEDGE_ROOT` depends on `process.cwd()`.
- Feature flag: `AGENT_ENABLED=1`. When unset, every agent route returns 404 and the UI hides the Chat tab and ribbon icon.
- Budgets: `read_section` ≤ 8 calls and ≤ 40,000 content chars per question; section cap 6,000 chars; `search_vault` limit ≤ 8; `get_neighbors` depth ≤ 2 and ≤ 30 notes; snippet ~150 chars; `vault_map` hubs: 20.
- Runs: ≤ 2 concurrent (else 429), 180 s timeout, abort kills the CLI process.
- Default models: Claude `opus`/`sonnet`/`haiku` → `claude-opus-5-5`, `claude-sonnet-5-5`, `claude-haiku-5-5`; Codex `gpt-6.1-sol`. Env overrides `AGENT_CLAUDE_MODELS`, `AGENT_CODEX_MODELS` (comma-separated).
- MCP base URL the CLIs call: `AGENT_MCP_BASE_URL`, default `http://127.0.0.1:${PORT ?? 3000}`.
- The agent never gets shell, file-write or built-in file-read tools; vault access is only through the vault index.
- Chat messages are never persisted. Only `{ engine, model }` goes to localStorage (key `vault-agent-prefs`).
- UI copy (Vietnamese, fixed by spec): `Chat`, `Mới`, `Đường đi`, `Nguồn tham khảo`, `Mở`, `Thử lại`, `Dừng`, `Hỏi về vault…`, `Đang bận, thử lại sau`, `Không tìm thấy đoạn trích`.
- DOM/React tests start with `// @vitest-environment jsdom`. Unit tests never spawn a real CLI.
- Read `web/node_modules/next/dist/docs/` before writing route handlers (`cacheComponents: true` is on). Agent routes must be dynamic, never cached.
- UI primitives come from `web/src/components/ui/` (`@base-ui/react`), not Radix.
- The repo is not a git repository. Commit steps apply only once `git init` has been run; otherwise skip them.

## Review Focus

1. **Headings inside fenced code blocks** (`# comment` in a bash block) must not split sections or appear in the outline. Covered by a test in Task 2.
2. **Duplicate headings** in one note (two `## Notes`) must be addressable separately. The outline returns a unique `key` per section (`notes`, `notes-2`) and `read_section` accepts the key. Covered by a test in Task 2.
3. **Quotes that cross inline formatting or differ in Unicode form**: a quote spanning `**bold**`, a wiki-link rendered as `<a>`, or NFD vs NFC Vietnamese diacritics must still highlight. Covered by a test in Task 10.
4. **A client that disconnects mid-run** must kill the CLI and free its concurrency slot. Without that, two abandoned runs leave every later request at 429. Covered by a test in Task 8.
5. **Stale events after "Mới" or a vault switch**: events from an older `runId` must not land in the new conversation or trail. Covered by a test in Task 9.

---

## File Structure

```
web/src/lib/agent/
  config.ts          agentEnabled(), mcpBaseUrl(), limits constants
  sections.ts        splitSections(markdown) – fence-aware section splitter
  vault-tools.ts     resolveNote + 5 read tools + budget checks (pure)
  run-bus.ts         RunRegistry: runs, tokens, budgets, read-set, trail, event queue, abort
  ag-ui.ts           AgUiEvent type re-exports + encodeSse()
  a2ui.ts            buildSourcesSurface(sources) -> A2UI messages
  mcp-server.ts      createVaultMcpServer(run, index) – registers tools on an McpServer
  engines.ts         listEngines() – detection + models
  adapters/types.ts  EngineAdapter, AdapterEvent, EngineRunInput
  adapters/claude.ts claudeAdapter
  adapters/codex.ts  codexAdapter
  prompt.ts          buildSystemPrompt(vault)
  runner.ts          runAgent() – merges adapter + bus into an AG-UI stream
  client.ts          startRun() – fetch + SSE parse -> store actions
  quote-match.ts     findQuoteRange(root, quote) – DOM text matching
web/src/app/api/agent/mcp/route.ts
web/src/app/api/agent/engines/route.ts
web/src/app/api/v/[vault]/agent/run/route.ts
web/src/stores/agent-store.ts
web/src/components/agent/
  chat-panel.tsx, chat-message.tsx, chat-input.tsx, engine-picker.tsx,
  trail-graph.tsx, a2ui/a2ui-surface.tsx
web/scripts/agent-smoke.ts
web/tests/lib/agent/*, tests/app/api/agent/*, tests/components/agent/*, tests/stores/agent-store.test.ts
web/tests/fixtures/agent/{claude-stream.jsonl,codex-stream.jsonl}
```

Modified: `stores/workspace-store.ts` (RightPanelTab `chat`), `components/layout/right-sidebar.tsx`, `components/layout/ribbon.tsx`, `components/obsidian/note-reader.tsx`, `components/obsidian/graph-engine.ts`, `components/obsidian/graph-view.tsx`, `app/globals.css`, `package.json`, `README.md`, `AGENTS.md`.

---

### Task 1: Spikes and dependencies (gate)

**Files:**
- Modify: `web/package.json` (deps)
- Create: `docs/superpowers/specs/2026-12-09-vault-agent-chat-spikes.md` (findings)
- Create: `web/tests/fixtures/agent/claude-stream.jsonl`, `web/tests/fixtures/agent/codex-stream.jsonl`

**Interfaces:**
- Produces: installed packages; recorded stream fixtures used by Tasks 6–7; written decisions for Codex isolation flags, Claude SDK options and the A2UI library choice.

- [ ] **Step 1: Install dependencies**

Run: `npm install @anthropic-ai/claude-agent-sdk @openai/codex-sdk @ag-ui/core @modelcontextprotocol/sdk zod`
Expected: install succeeds, `npm ls zod` shows one top-level `zod` 4.x.

- [ ] **Step 2: Spike 1, Codex isolation.** In the scratchpad (not the repo), write a throwaway script that runs Codex via `@openai/codex-sdk` with the user config ignored, keeps only the provider (`model_provider="apicenter"` plus its `[model_providers.apicenter]` table passed as `-c`/config overrides, with no secrets written to disk), sandbox `read-only`, an empty temp `cwd`, and one HTTP MCP server with a bearer header pointing at a tiny local MCP server exposing `ping`. Ask it to call `ping`, then to run `ls /`.
Pass: `ping` is called; `ls /` is refused or no shell tool exists; no MCP redirect errors from user servers. Record the exact options and flags that disable the shell tool. **If the shell tool cannot be disabled, stop and report to the user; Codex stays disabled (`available: false`, reason `"shell tool cannot be disabled"`) in Task 5.**

- [ ] **Step 3: Spike 2, Claude Agent SDK.** Same probe with `query()` from `@anthropic-ai/claude-agent-sdk`: `pathToClaudeCodeExecutable` = output of `which claude`, `settingSources: []`, `mcpServers: { vault: { type: "http", url, headers } }`, `allowedTools: ["mcp__vault__ping"]`, built-in tools disabled (record the option that does it, e.g. `tools: []` or `disallowedTools`), `model: "haiku"`.
Pass: `ping` is called; Bash/Read are not available; the existing login works. If not, stop and report.

- [ ] **Step 4: Spike 3, A2UI library.** Check whether `@a2ui/web_core` imports in a Node/React context without Lit/Angular, and which A2UI message version it targets.
Record: "use `@a2ui/web_core` for types/parsing" or "custom parser". Install it only in the first case.

- [ ] **Step 5: Record fixtures.** From the spike runs, save each engine's raw SDK message stream for one question that makes one tool call and one text answer, one JSON object per line, into `tests/fixtures/agent/claude-stream.jsonl` and `codex-stream.jsonl`. Remove any account identifiers.

- [ ] **Step 6: Write findings** into `docs/superpowers/specs/2026-12-09-vault-agent-chat-spikes.md`: exact options per engine, the A2UI decision, and fixture provenance.

- [ ] **Step 7: Verify nothing broke.** Run: `npm test && npm run lint`. Expected: PASS.

---

### Task 2: Section splitter and vault tools

**Files:**
- Create: `web/src/lib/agent/config.ts`, `web/src/lib/agent/sections.ts`, `web/src/lib/agent/vault-tools.ts`
- Test: `web/tests/lib/agent/sections.test.ts`, `web/tests/lib/agent/vault-tools.test.ts`

**Interfaces:**
- Consumes: `VaultIndex`, `ObsidianNote`, `getBacklinksForSlug`, `getOutgoingLinksForSlug`, `searchVault`, `buildVaultIndex(dir, name)`.
- Produces:
```ts
// config.ts
export const LIMITS = { maxReads: 8, maxReadChars: 40_000, sectionCap: 6_000,
  searchLimit: 8, neighborDepth: 2, neighborMax: 30, hubCount: 20, snippetChars: 150,
  maxConcurrentRuns: 2, runTimeoutMs: 180_000 } as const;
export function agentEnabled(): boolean;            // process.env.AGENT_ENABLED === "1"
export function mcpBaseUrl(): string;
// sections.ts
export interface Section { key: string; heading: string | null; level: number; start: number; end: number; chars: number }
export function splitSections(markdown: string): Section[]; // first entry: key "_intro", heading null (only if non-empty)
// vault-tools.ts
export class ToolError extends Error { constructor(public code: "not_found" | "bad_args" | "budget_exceeded" | "already_read", message: string) }
export interface ReadLedger { reads: number; chars: number; seen: Set<string> } // seen = `${slug}#${key}`
export function resolveNote(index: VaultIndex, ref: string): ObsidianNote;     // slug, then filePath, then filePath without ".md"; else ToolError not_found
export function vaultMap(index: VaultIndex): { totalNotes: number; folders: string[]; hubs: { slug: string; title: string; degree: number }[]; tags: { tag: string; count: number }[] };
export function searchTool(index: VaultIndex, query: string, limit?: number): { slug: string; title: string; score: number; snippet: string }[];
export function neighbors(index: VaultIndex, ref: string, depth?: number): { slug: string; title: string; description: string; relation: "outgoing" | "backlink" | "tag"; distance: number }[];
export function outline(index: VaultIndex, ref: string): { slug: string; title: string; frontmatter: Record<string, unknown>; sections: { key: string; heading: string | null; level: number; chars: number }[] };
export function readSection(index: VaultIndex, ref: string, ledger: ReadLedger, sectionKey?: string): { slug: string; key: string | null; content: string; truncated: boolean };
```

- [ ] **Step 1: Write failing tests for `splitSections`**

```ts
it("splits by ATX headings, nested sections end at next same-or-higher heading", ...)
  // "intro\n# A\na\n## B\nb\n# C\nc" -> keys ["_intro","a","b","c"]; section "a".end === index of "# C"
it("ignores headings inside fenced code blocks", ...)
  // "# Real\n```bash\n# not a heading\n```\n" -> one section "real", no "not-a-heading"
it("gives duplicate headings unique keys", ...)
  // "## Notes\nx\n## Notes\ny" -> keys ["notes","notes-2"]
it("reports chars per section", ...)
```
Keys use the same slugify rule as the reader's heading ids (`slugifyHeading` in `lib/obsidian/parser.ts`; export it rather than copying).

- [ ] **Step 2: Run** `npx vitest run tests/lib/agent/sections.test.ts`. Expected: FAIL (module not found).

- [ ] **Step 3: Implement `splitSections`.** Line-based scan that tracks ``` and ~~~ fences. A section runs from its heading line to the next heading with level ≤ its own. `chars = end - start`.

- [ ] **Step 4: Run** the same command. Expected: PASS.

- [ ] **Step 5: Write failing tests for the vault tools** over a temp vault built with `buildVaultIndex(tmpDir, "t")` (pattern: `tests/lib/obsidian/vault-registry.test.ts`), with notes `Hub.md` (links to A, B, C), `A.md` (`description:` frontmatter, two `## Notes` headings, links to `Deep/D`), `B.md`, `C.md`, `Deep/D.md`:

```ts
it("vaultMap ranks Hub first by degree and lists folders and tag counts")
it("resolveNote accepts slug, filePath, filePath without .md; rejects '../x' and unknown with not_found")
it("searchTool caps limit at 8 and returns ~150-char snippets")
it("neighbors depth 1 of Hub = A,B,C as outgoing; depth 2 adds Deep/D with distance 2; depth 5 is clamped to 2")
it("neighbors uses frontmatter description, else the first sentence")
it("neighbors returns at most 30 notes")
it("outline lists sections with keys notes and notes-2")
it("readSection returns one section; whole note when key omitted; truncates at 6000 with truncated=true")
it("readSection throws already_read for a repeated slug#key")
it("readSection throws budget_exceeded on the 9th read or once chars would exceed 40000")
it("readSection with unknown key throws bad_args listing valid keys")
```

- [ ] **Step 6: Run** `npx vitest run tests/lib/agent/vault-tools.test.ts`. Expected: FAIL.

- [ ] **Step 7: Implement `config.ts` and `vault-tools.ts`.** Degree = outgoing resolved + backlinks. Score = `matchCount` (+ title-hit order kept from `searchVault`). Check the budget before reading; add to the ledger only after a successful read. Truncated content counts its capped length.

- [ ] **Step 8: Run** both test files. Expected: PASS.

- [ ] **Step 9: Commit**

```bash
git add web/src/lib/agent web/tests/lib/agent web/src/lib/obsidian/parser.ts
git commit -m "feat(agent): graph-aware read-only vault tools with budgets"
```

---

### Task 3: Run registry, AG-UI encoding and A2UI builder

**Files:**
- Create: `web/src/lib/agent/run-bus.ts`, `web/src/lib/agent/ag-ui.ts`, `web/src/lib/agent/a2ui.ts`
- Test: `web/tests/lib/agent/run-bus.test.ts`, `web/tests/lib/agent/ag-ui.test.ts`, `web/tests/lib/agent/a2ui.test.ts`

**Interfaces:**
- Consumes: `ReadLedger`, `LIMITS` (Task 2).
- Produces:
```ts
// ag-ui.ts — re-export EventType and event types from @ag-ui/core
export type AgUiEvent = /* union of RunStarted, TextMessageStart/Content/End, ToolCallStart/Args/End/Result, Custom, RunFinished, RunError */;
export function encodeSse(event: AgUiEvent): string;     // `data: ${JSON.stringify(event)}\n\n`
export type TrailKind = "visited" | "read" | "opened";
export interface TrailStep { slug: string; kind: TrailKind; order: number }
// CUSTOM names: "agent_trail" (value: TrailStep), "open_note" (value: {slug, quote, heading?}), "a2ui" (value: A2uiMessage[])
// run-bus.ts
export interface Run { id: string; vault: string; token: string; ledger: ReadLedger; trail: Map<string, TrailStep>;
  stats: { toolCalls: number; charsRead: number }; abort: AbortController;
  emit(e: AgUiEvent): void; events(): AsyncIterable<AgUiEvent>; close(): void }
export class RunRegistry {
  constructor(opts?: { maxConcurrent?: number });
  create(vault: string, conversationSeen?: Set<string>): Run;  // throws BusyError when at max
  byToken(token: string): Run | undefined;                     // undefined once closed
  finish(id: string): void;                                    // close + free slot + invalidate token
  addTrail(run: Run, slug: string, kind: TrailKind): TrailStep | null; // null when no upgrade
}
export class BusyError extends Error {}
export const runRegistry: RunRegistry; // module singleton (globalThis-cached for dev HMR)
// a2ui.ts
export type A2uiMessage = Record<string, unknown>; // narrowed to the library's type if Task 1 chose @a2ui/web_core
export interface SourceRef { path: string; quote: string; heading?: string; title?: string }
export function buildSourcesSurface(surfaceId: string, sources: SourceRef[]): A2uiMessage[];
```
`conversationSeen` carries the read-set across turns of one conversation so `already_read` spans the conversation (spec §3.3). The runner keeps it per `sessionId` in memory.

- [ ] **Step 1: Write failing tests**

```ts
// run-bus
it("create returns unique id and 32+ char random token; byToken finds it")
it("third concurrent create throws BusyError; finish frees a slot")
it("byToken returns undefined after finish")
it("events() yields emitted events in order and ends after close()")
it("addTrail keeps strongest kind (opened>read>visited) and first order; returns null when unchanged")
// ag-ui
it("encodeSse frames one JSON event per data line terminated by blank line")
// a2ui
it("buildSourcesSurface emits a Card per source with Text title, Text quote and Button action open_note {path, quote, heading}")
it("buildSourcesSurface with [] emits nothing")
```

- [ ] **Step 2: Run** `npx vitest run tests/lib/agent/run-bus.test.ts tests/lib/agent/ag-ui.test.ts tests/lib/agent/a2ui.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement.** Token: `crypto.randomBytes(24).toString("base64url")`. Event queue: array + pending resolver. A2UI message shape follows the version recorded in the Task 1 findings; component ids are `${surfaceId}-card-${i}` etc.

- [ ] **Step 4: Run** the tests. Expected: PASS.

- [ ] **Step 5: Commit** `feat(agent): run registry, AG-UI SSE encoding, A2UI sources builder`.

---

### Task 4: MCP route

**Files:**
- Create: `web/src/lib/agent/mcp-server.ts`, `web/src/app/api/agent/mcp/route.ts`
- Test: `web/tests/app/api/agent/mcp.test.ts`

**Interfaces:**
- Consumes: vault tools (Task 2); `RunRegistry`, `Run`, `buildSourcesSurface`, `EventType` (Task 3); `getVaultIndex(vault)`.
- Produces: `createVaultMcpServer(run: Run, index: VaultIndex): McpServer` with tools `vault_map`, `search_vault`, `get_neighbors`, `get_outline`, `read_section`, `open_note`, `show_sources` (zod input schemas). `createMcpPostHandler(deps?: { registry?: RunRegistry; load?: VaultIndexLoader }): (req: Request) => Promise<Response>` exported from the route module for tests. `POST` / `GET` / `DELETE` route exports.

Per tool call the server emits on the run: `TOOL_CALL_START` (toolCallId, toolCallName), `TOOL_CALL_ARGS` (JSON args), `TOOL_CALL_END`, `TOOL_CALL_RESULT` (short summary such as `"5 results"`, not full content), and increments `stats.toolCalls`. Trail: `search_vault`/`get_neighbors` results and `get_outline` → `visited`; `read_section` → `read`; `open_note` → `opened`. Each upgraded step emits `CUSTOM agent_trail`. `open_note` validates `resolveNote` and emits `CUSTOM open_note`. `show_sources` resolves each path (drops unknown ones) and emits `CUSTOM a2ui`. A `ToolError` becomes an MCP tool result with `isError: true` and `{ error: code, message }`, and the run continues.

- [ ] **Step 1: Write failing tests** (call the handler with JSON-RPC bodies via `WebStandardStreamableHTTPServerTransport` in stateless mode, JSON response enabled):

```ts
it("returns 404 when AGENT_ENABLED is not '1'")
it("returns 401 without bearer, with unknown token, and after registry.finish")
it("tools/list returns the 7 tool names")
it("tools/call search_vault returns results and emits TOOL_CALL_START..RESULT then agent_trail visited events on the run")
it("tools/call read_section past budget returns isError with budget_exceeded and the run is still open")
it("tools/call open_note with unknown path returns isError not_found and emits no open_note event")
it("tools/call show_sources emits one CUSTOM a2ui event with unknown paths dropped")
it("tools/call get_neighbors with path '../../etc/passwd' returns isError not_found")
```

- [ ] **Step 2: Run** `npx vitest run tests/app/api/agent/mcp.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement.** A new `McpServer` + transport per request (stateless), bound to the run resolved from the token. Route: `export const runtime = "nodejs"`, `export const dynamic = "force-dynamic"` (confirm against the Next docs for `cacheComponents`). Every response has `Cache-Control: no-store`.

- [ ] **Step 4: Run** the test. Expected: PASS.

- [ ] **Step 5: Commit** `feat(agent): token-scoped HTTP MCP server for vault tools`.

---

### Task 5: Engine detection

**Files:**
- Create: `web/src/lib/agent/engines.ts`, `web/src/app/api/agent/engines/route.ts`
- Test: `web/tests/lib/agent/engines.test.ts`, `web/tests/app/api/agent/engines.test.ts`

**Interfaces:**
- Produces:
```ts
export type EngineId = "claude" | "codex";
export interface ModelOption { id: string; label: string }
export interface EngineInfo { id: EngineId; label: string; available: boolean; reason?: string; binary?: string; models: ModelOption[] }
export function listEngines(deps?: { which?: (bin: string) => string | null; env?: NodeJS.ProcessEnv }): EngineInfo[];
```
Binaries: `AGENT_CLAUDE_BIN` or `claude` on PATH; `AGENT_CODEX_BIN` or `codex` on PATH. Labels: `Claude`, `Codex`. Missing binary → `available: false, reason: "chưa cài <bin>"`. If Task 1 recorded that the Codex shell cannot be disabled, Codex is always `available: false` with that reason. `GET /api/agent/engines` → `{ engines }`, 404 when disabled, `no-store`.

- [ ] **Step 1: Write failing tests**

```ts
it("defaults: claude models opus/sonnet/haiku map to claude-opus-5-5/claude-sonnet-5-5/claude-haiku-5-5; codex gpt-6.1-sol")
it("AGENT_CLAUDE_MODELS='a,b' overrides claude models with ids a,b")
it("missing codex binary -> available false with reason 'chưa cài codex'")
it("route returns 404 when disabled and the engine list when enabled")
```

- [ ] **Step 2: Run** `npx vitest run tests/lib/agent/engines.test.ts tests/app/api/agent/engines.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** `which` uses `PATH` lookup with `fs.accessSync(X_OK)`, no shell.
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agent): engine and model detection endpoint`.

---

### Task 6: Engine adapters

**Files:**
- Create: `web/src/lib/agent/adapters/types.ts`, `web/src/lib/agent/adapters/claude.ts`, `web/src/lib/agent/adapters/codex.ts`
- Test: `web/tests/lib/agent/adapters.test.ts`

**Interfaces:**
- Consumes: Task 1 findings (exact options); fixtures `tests/fixtures/agent/*.jsonl`; `EngineInfo.binary`.
- Produces:
```ts
export interface EngineRunInput { model: string; prompt: string; systemPrompt: string; sessionId?: string;
  mcp: { url: string; token: string }; binary: string; signal: AbortSignal; cwd: string }
export type AdapterEvent =
  | { type: "text"; delta: string }
  | { type: "text_end" }                        // end of one assistant text block
  | { type: "usage"; inputTokens: number; outputTokens: number }
  | { type: "session"; sessionId: string }      // Claude session_id / Codex thread_id
  | { type: "error"; message: string; code: "auth" | "quota" | "exit" | "unknown" };
export interface EngineAdapter { run(input: EngineRunInput): AsyncIterable<AdapterEvent> }
export function mapClaudeMessage(msg: unknown): AdapterEvent[];  // pure, fixture-tested
export function mapCodexEvent(evt: unknown): AdapterEvent[];     // pure, fixture-tested
export const claudeAdapter: EngineAdapter;
export const codexAdapter: EngineAdapter;
```
Tool-use/tool-result messages from the CLI streams map to **nothing**: the MCP route owns tool events.

- [ ] **Step 1: Write failing tests** by feeding each fixture line through the mapper:

```ts
it("claude fixture yields session, text deltas forming the final answer, text_end, usage; no tool events")
it("codex fixture yields session (thread_id), the agent_message text, text_end, usage from turn.completed")
it("claude result with is_error / 401 text maps to error code auth; codex turn.failed maps to error")
it("unknown message types map to []")
```

- [ ] **Step 2: Run** `npx vitest run tests/lib/agent/adapters.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement mappers and adapters** with exactly the options recorded in Task 1. Claude: `query({ prompt, options: { model, resume: sessionId, pathToClaudeCodeExecutable: binary, settingSources: [], appendSystemPrompt / systemPrompt, mcpServers: { vault: { type: "http", url, headers: { Authorization: `Bearer ${token}` } } }, allowedTools: ["mcp__vault__*" expanded to the 7 names], includePartialMessages: true, abortController, cwd } })`. Codex: isolated config + `startThread`/`resumeThread(sessionId)`, `runStreamed(prompt)`, system prompt prepended to the first turn's prompt only, abort via `signal`.
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agent): Claude and Codex adapters mapping streams to adapter events`.

---

### Task 7: System prompt

**Files:**
- Create: `web/src/lib/agent/prompt.ts`
- Test: `web/tests/lib/agent/prompt.test.ts`

**Interfaces:**
- Produces: `buildSystemPrompt(vault: string): string`.

- [ ] **Step 1: Write failing test:** the prompt names all 7 tools; states the order `vault_map → search_vault → get_neighbors → get_outline → read_section`; requires quotes to be copied verbatim from `read_section` output; says to call `open_note` once on the most relevant passage and `show_sources` at the end; says to answer in the user's language and stop reading on `budget_exceeded`; mentions the vault name.
- [ ] **Step 2: Run** `npx vitest run tests/lib/agent/prompt.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** as a template string.
- [ ] **Step 4: Run** it. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agent): system prompt for graph-guided navigation`.

---

### Task 8: Runner and run route

**Files:**
- Create: `web/src/lib/agent/runner.ts`, `web/src/app/api/v/[vault]/agent/run/route.ts`
- Test: `web/tests/lib/agent/runner.test.ts`, `web/tests/app/api/v/agent-run.test.ts`

**Interfaces:**
- Consumes: `RunRegistry`, `encodeSse`, `EngineAdapter`, `listEngines`, `buildSystemPrompt`, `mcpBaseUrl`, `LIMITS`, `vaultFromRouteParam`, `vaultNotFoundResponse`, `getVaultIndex`.
- Produces:
```ts
export interface RunStats { toolCalls: number; charsRead: number; inputTokens?: number; outputTokens?: number }
export interface RunRequest { engine: EngineId; model: string; message: string; sessionId?: string; runId: string; threadId: string }
export function runAgent(req: RunRequest & { vault: string }, deps: { registry: RunRegistry; adapters: Record<EngineId, EngineAdapter>;
  engines: EngineInfo[]; timeoutMs?: number; signal: AbortSignal }): AsyncIterable<AgUiEvent>;
export function createRunPostHandler(deps?: Partial<...>): (req: Request, ctx: { params: Promise<{ vault: string }> }) => Promise<Response>;
```
Event order: `RUN_STARTED{threadId, runId}` → interleaved bus events and `TEXT_MESSAGE_START/CONTENT/END` (one `messageId` per text block) → `RUN_FINISHED{threadId, runId, result: { sessionId, stats: { toolCalls, charsRead, inputTokens?, outputTokens? }, aborted }}` or `RUN_ERROR{message, code}`. The runner always calls `registry.finish` in `finally`. The conversation read-set is kept in a module `Map<sessionId, Set<string>>` capped at 50 entries (LRU drop).

Validation: unknown engine/model or empty message (> 4,000 chars rejected too) → 400; engine unavailable → 400 with its reason; `BusyError` → 429 `{ error: "busy" }`; disabled → 404; unknown vault → 404 JSON as elsewhere. Response `Content-Type: text/event-stream`, `Cache-Control: no-store`.

- [ ] **Step 1: Write failing tests** with a fake adapter that yields scripted events and, mid-stream, performs a tool call against the run (`registry.byToken(token)` + emit):

```ts
it("streams RUN_STARTED, TEXT_MESSAGE_*, tool CUSTOM events, RUN_FINISHED with sessionId and stats")
it("adapter error event -> RUN_ERROR with code, keeps prior text events")
it("timeout aborts the adapter signal and ends with RUN_FINISHED aborted:true")
it("client abort (request signal) aborts the adapter and frees the slot: a following create() succeeds")   // Review Focus 4
it("third concurrent POST -> 429; disabled -> 404; unknown vault -> 404; empty message -> 400; unavailable engine -> 400")
it("second turn with same sessionId gets already_read for a section read in turn one")
```

- [ ] **Step 2: Run** `npx vitest run tests/lib/agent/runner.test.ts tests/app/api/v/agent-run.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Merge the two async sources with a small `merge()` helper inside `runner.ts`. The CLI `cwd` is a per-run `fs.mkdtemp` dir removed in `finally`. MCP URL = `${mcpBaseUrl()}/api/agent/mcp`.
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agent): AG-UI SSE run endpoint with timeout, abort and concurrency`.

---

### Task 9: Client store and SSE client

**Files:**
- Create: `web/src/stores/agent-store.ts`, `web/src/lib/agent/client.ts`
- Test: `web/tests/stores/agent-store.test.ts`, `web/tests/lib/agent/client.test.ts`

**Interfaces:**
- Consumes: AG-UI event types, `TrailStep`, `A2uiMessage`, `EngineInfo`.
- Produces:
```ts
export type ChatItem =
  | { kind: "user"; id: string; text: string }
  | { kind: "assistant"; id: string; text: string; done: boolean }
  | { kind: "tool"; id: string; name: string; args: string; result?: string; error?: boolean }
  | { kind: "a2ui"; id: string; messages: A2uiMessage[] }
  | { kind: "stats"; id: string; stats: RunStats }
  | { kind: "error"; id: string; message: string; retryText: string };
export interface PendingHighlight { slug: string; quote: string; heading?: string; nonce: number }
interface AgentState {
  vault: string | null; threadId: string; sessionId?: string; runId?: string; status: "idle" | "running";
  items: ChatItem[]; trail: TrailStep[]; pendingHighlight: PendingHighlight | null;
  engine: EngineId | null; model: string | null;               // persisted via partialize only these two
  reset(vault: string): void;                                  // new threadId, clears items/trail/session/highlight/runId
  beginRun(runId: string, text: string): void;
  applyEvent(runId: string, e: AgUiEvent): void;               // ignored when runId !== state.runId
  requestHighlight(h: Omit<PendingHighlight, "nonce">): void;
  clearHighlight(): void;
  setEngine(e: EngineId, model: string): void;
}
export const useAgentStore;
export function startRun(opts: { vault: string; text: string; onOpenNote: (slug: string) => void }): { abort(): void };
```
`applyEvent`: `CUSTOM open_note` → `requestHighlight` and `onOpenNote(slug)` (the panel passes a router push to `noteHref(vault, slug)`). `CUSTOM agent_trail` → upsert in `trail`. `CUSTOM a2ui` → push an `a2ui` item. `RUN_FINISHED` → `sessionId` and a `stats` item. `RUN_ERROR` → an `error` item with `retryText`.

- [ ] **Step 1: Write failing tests**

```ts
it("TEXT_MESSAGE_CONTENT deltas accumulate into one assistant item")
it("events for an old runId after reset() are ignored (items and trail unchanged)")   // Review Focus 5
it("agent_trail upserts by slug keeping strongest kind")
it("RUN_FINISHED stores sessionId and appends stats; RUN_ERROR appends error with retryText")
it("persist partialize stores only engine and model under 'vault-agent-prefs'")
it("client parses SSE split across chunk boundaries and calls applyEvent per event")
it("client maps HTTP 429 to error item 'Đang bận, thử lại sau'")
it("abort() aborts the fetch and sets status idle")
```

- [ ] **Step 2: Run** `npx vitest run tests/stores/agent-store.test.ts tests/lib/agent/client.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** SSE parsing: buffer, split on `\n\n`, parse the `data:` lines.
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agent): non-persisted chat store and AG-UI SSE client`.

---

### Task 10: Quote matching and reader highlight

**Files:**
- Create: `web/src/lib/agent/quote-match.ts`
- Modify: `web/src/components/obsidian/note-reader.tsx`, `web/src/app/globals.css`
- Test: `web/tests/lib/agent/quote-match.test.ts`, `web/tests/components/obsidian/note-reader-highlight.test.tsx`

**Interfaces:**
- Consumes: `useAgentStore` `pendingHighlight` / `clearHighlight` (Task 9).
- Produces: `findQuoteRange(root: HTMLElement, quote: string, heading?: string): { range: Range; mode: "exact" | "prefix" } | { headingEl: HTMLElement; mode: "heading" } | null`.

Normalization (both sides): NFC, lowercase, strip markdown punctuation `*_`~#>[]|` and wiki-link brackets, collapse whitespace. Matching runs over the concatenated text of the root's text nodes, with an offset map back to (node, offset). Fallbacks: the longest leading word run of ≥ 5 words → `prefix`; heading by `id === slugifyHeading(heading)` → `heading`; else `null`.

- [ ] **Step 1: Write failing tests** (jsdom):

```ts
it("exact match across <strong> and <a> boundaries returns a Range covering the text")      // Review Focus 3
it("NFD quote matches NFC DOM text (Vietnamese diacritics)")                                  // Review Focus 3
it("quote with markdown markers '**x** [[Note|y]]' matches rendered 'x y'")
it("falls back to prefix when the tail differs, requires >= 5 words")
it("falls back to heading when no prefix match; null when nothing matches")
// note-reader-highlight
it("on pendingHighlight for the current slug, registers CSS.highlights 'agent-quote' and scrolls into view")
it("unmatched quote shows toast 'Không tìm thấy đoạn trích' and clears pendingHighlight")
it("click inside the note clears the highlight")
it("navigating to another note clears the highlight")
```
Stub `CSS.highlights` (a `Map`) and `Highlight` in the test, since jsdom lacks them.

- [ ] **Step 2: Run** `npx vitest run tests/lib/agent/quote-match.test.ts tests/components/obsidian/note-reader-highlight.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.** In `note-reader.tsx`, add an effect keyed on `[html, pendingHighlight?.nonce]` that runs only when `pendingHighlight.slug === slug`. If `CSS.highlights` is missing, wrap the range in a `<mark class="agent-quote">` as a fallback. CSS: `::highlight(agent-quote)` with an accent background, and a 1.5 s pulse on the scrolled block (`.agent-quote-pulse`). Use the existing toast mechanism if there is one; otherwise an inline dismissible banner in the reader.
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agent): highlight quoted passage in note reader`.

---

### Task 11: A2UI renderer

**Files:**
- Create: `web/src/components/agent/a2ui/a2ui-surface.tsx`
- Test: `web/tests/components/agent/a2ui-surface.test.tsx`

**Interfaces:**
- Consumes: `A2uiMessage` (Task 3; library or custom per Task 1).
- Produces: `<A2uiSurface messages={A2uiMessage[]} onAction={(name: string, ctx: Record<string, unknown>) => void} />`.

- [ ] **Step 1: Write failing tests:** renders `buildSourcesSurface` output as the heading `Nguồn tham khảo` plus one card per source with title, quote and a `Mở` button; clicking `Mở` calls `onAction("open_note", { path, quote, heading })`; an unknown component type renders its text content and does not throw; empty messages render nothing.
- [ ] **Step 2: Run** `npx vitest run tests/components/agent/a2ui-surface.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement** with `Card` and `Button` from `components/ui/`.
- [ ] **Step 4: Run** it. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agent): minimal A2UI renderer for sources`.

---

### Task 12: Chat panel, sidebar tab and ribbon

**Files:**
- Create: `web/src/components/agent/chat-panel.tsx`, `chat-message.tsx`, `chat-input.tsx`, `engine-picker.tsx`
- Modify: `web/src/stores/workspace-store.ts` (add `"chat"` to `RightPanelTab` and `RIGHT_PANEL_TABS`), `web/src/components/layout/right-sidebar.tsx`, `web/src/components/layout/ribbon.tsx`
- Test: `web/tests/components/agent/chat-panel.test.tsx`, plus updates to existing right-sidebar/ribbon tests

**Interfaces:**
- Consumes: `useAgentStore`, `startRun`, `A2uiSurface`, `GET /api/agent/engines`, `noteHref`, `useRouter`.
- Produces: `<ChatPanel vault={string} />`; `useAgentAvailability(): { enabled: boolean; engines: EngineInfo[] }` (fetches engines once; 404 → `enabled: false`).

Behavior: the header holds the engine select and the model select (unavailable engines disabled, with the reason as the option hint) and a `Mới` button → `reset(vault)` + abort. Input: Enter sends, Shift+Enter adds a newline, empty input disabled; while running the button shows `Dừng`. The Sources `Mở` action → `requestHighlight` + router push. An error item shows `Thử lại` → `startRun` with `retryText`. Tool items are collapsed lines with the name and the first 60 chars of args. A vault change calls `reset(newVault)`. When `enabled` is false, the `chat` tab and the ribbon icon (lucide `MessageSquare`, label `Chat`) are not rendered, and a persisted `rightPanelTab === "chat"` falls back to `"outline"`.

- [ ] **Step 1: Write failing tests** (mock `fetch` and `startRun`):

```ts
it("hides tab and ribbon icon when /api/agent/engines returns 404")
it("shows engines; codex disabled with reason when unavailable")
it("Enter sends, shows user item, button switches to Dừng; Dừng calls abort")
it("Mới clears items and trail")
it("clicking Mở in sources pushes noteHref and requests highlight")
it("persisted rightPanelTab 'chat' with feature disabled renders outline")
```

- [ ] **Step 2: Run** `npx vitest run tests/components/agent/chat-panel.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.** Render assistant text with the existing markdown-to-HTML path if a client-safe one exists; otherwise plain text with line breaks (no `dangerouslySetInnerHTML` of unsanitized model output).
- [ ] **Step 4: Run** `npm test`. Expected: PASS (including the existing sidebar/ribbon tests).
- [ ] **Step 5: Commit** `feat(agent): chat panel in right sidebar with engine/model picker`.

---

### Task 13: Agent trail on the graph

**Files:**
- Modify: `web/src/components/obsidian/graph-engine.ts`, `web/src/components/obsidian/graph-view.tsx`
- Create: `web/src/components/agent/trail-graph.tsx`
- Test: `web/tests/components/obsidian/graph-engine-trail.test.ts`, `web/tests/components/agent/trail-graph.test.tsx`

**Interfaces:**
- Consumes: `TrailStep[]` from `useAgentStore`, `GraphData` from the vault context.
- Produces: `GraphEngine.setTrail(trail: TrailStep[] | null): void` and `GraphEngine.getTrailState(): Map<string, { kind: TrailKind; order: number }>` (for tests). `trailSubgraph(graph: GraphData, trail: TrailStep[]): GraphData` (trail nodes plus 1-hop neighbors) exported from `trail-graph.tsx`. `<TrailGraph />` is a collapsible `Đường đi (N note · M đã đọc)` block in the chat panel.

Visuals (spec §5.3): visited = accent ring; read = accent fill; opened = 1.5× radius with the order number label; edges between consecutive trail nodes thickened in accent; non-trail nodes at 0.25 alpha. `setTrail(null)` restores normal rendering. `graph-view.tsx` subscribes to the agent trail and calls `setTrail` for both the Local and Global graph.

- [ ] **Step 1: Write failing tests**

```ts
it("setTrail records kind/order per slug and ignores slugs not in the graph")
it("setTrail(null) clears trail state")
it("trailSubgraph returns trail nodes plus 1-hop neighbors and only links among them")
it("TrailGraph header shows 'Đường đi (3 note · 1 đã đọc)' and is hidden when trail is empty")
```
Follow the existing `GraphEngine` test setup for Pixi (check `tests/components/obsidian/` for how the engine is constructed or mocked).

- [ ] **Step 2: Run** `npx vitest run tests/components/obsidian/graph-engine-trail.test.ts tests/components/agent/trail-graph.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agent): draw agent trail on chat mini-graph and local/global graph`.

---

### Task 14: Smoke script, docs, final verification

**Files:**
- Create: `web/scripts/agent-smoke.ts`
- Modify: `web/package.json` (script `"agent:smoke": "node --experimental-strip-types scripts/agent-smoke.ts"`), `README.md`, `AGENTS.md`

**Interfaces:**
- Consumes: the running dev server at `AGENT_MCP_BASE_URL`; `POST /api/v/demo/agent/run`.

- [ ] **Step 1: Write the smoke script.** For each available engine (from `/api/agent/engines`), with its cheapest model (`haiku` for Claude, the first Codex model), POST the question `"Vault này nói gì về graph view? Mở note liên quan nhất."` and read the SSE. Assert at least one `TOOL_CALL_START` named `search_vault`, one `CUSTOM open_note`, non-empty assistant text and `RUN_FINISHED`. Print the stats. Exit non-zero on failure.
- [ ] **Step 2: Run it** against the dev server: `AGENT_ENABLED=1 npm run dev` (in the background, stopped afterwards) then `npm run agent:smoke`. Expected: both engines PASS, or Codex is reported `unavailable` with the Task 1 reason.
- [ ] **Step 3: Update docs.** In `README.md`, add a "Vault Agent Chat" feature bullet, the env vars (`AGENT_ENABLED`, `AGENT_CLAUDE_BIN`, `AGENT_CODEX_BIN`, `AGENT_CLAUDE_MODELS`, `AGENT_CODEX_MODELS`, `AGENT_MCP_BASE_URL`) and the internal-only note (CLI runs with the server's login). In `AGENTS.md` (repo root), add `lib/agent/`, `components/agent/`, `stores/agent-store.ts` and the three routes to the architecture map.
- [ ] **Step 4: Final verification.** Run: `npm test && npm run lint && npm run build`. Expected: all PASS. Then the manual check against spec §1 success criteria 1–7 in the browser with `AGENT_ENABLED=1`.
- [ ] **Step 5: Commit** `docs(agent): smoke script and documentation for vault agent chat`.
