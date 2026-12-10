# Vault Agent Chat (AG-UI + A2UI over Claude/Codex CLI) — Design

Date: 2026-12-09
Status: Approved in brainstorming, awaiting written-spec review

## 1. Goal

Add an AI chat panel to the read-only web viewer. The agent answers questions
using the current vault as its knowledge base, navigates the vault through its
link graph instead of reading every file, opens the relevant note and
highlights the exact passage the user needs. The agent runs on the **Claude
Code CLI** or the **Codex CLI** installed on the server. The user picks the
engine, then a model. The frontend talks to the server over the **AG-UI**
event protocol, and the agent renders its "Sources" block as **A2UI**.

### Decisions (from the user)

- **Audience:** internal use (one person or a few) on the workspace or internal
  beta, sharing the CLI login that already exists on the server. No per-user
  auth or keys.
- **Highlight:** an exact quoted passage. The viewer opens the note, scrolls to
  the passage and highlights it.
- **Opening:** the agent opens the most relevant note itself, via a frontend
  tool, while it answers. The other sources appear as clickable cards.
- **Placement:** a new `chat` tab in the right sidebar, with a ribbon icon.
- **History:** not persisted. A conversation lives only while the page is
  open; reloading starts a new one. Multi-turn works within the page via CLI
  session/thread resume.
- **A2UI scope:** minimal. Only the "Sources" block is A2UI, with four
  components (`Card`, `Text`, `Column/List`, `Button`).
- **Core approach:** the agent queries the vault through read-only MCP tools
  (agentic retrieval). No pre-retrieval RAG.
- **Graph-guided navigation:** the agent reads metadata and the link graph
  before reading content, and reads only the sections it needs. Server-side
  budgets enforce this.
- **Agent trail visualization:** yes. The notes the agent visits, reads and
  opens are drawn on a graph.

### Assumptions (not explicitly stated, chosen by default)

- The vault is never written. The agent has no shell or file-write tools.
- Answers are in the user's language and cite their sources.
- A chat is scoped to the current vault (`/v/<vault>`). Switching vaults
  starts a new chat.
- The engine and model choice is remembered in localStorage. Messages are not.
- The feature is off unless `AGENT_ENABLED=1`.

### Feasibility (verified 2026-12-09 on this workspace)

| | Claude Code CLI 2.1.319 | Codex CLI 0.164.0 |
|---|---|---|
| Headless | `claude -p --output-format stream-json --verbose` returned `result: "OK"` on `claude-haiku-5-5` | `codex exec --json` returned `agent_message: "OK"` |
| Model selection | `--model` | `-m` (default `gpt-6.1-sol` via provider `apicenter`) |
| Resume | `--resume <session-id>` | `codex exec resume <thread_id>` |
| Custom tools | `--mcp-config`, `--allowedTools` | `-c mcp_servers.*` |
| Node SDK | `@anthropic-ai/claude-agent-sdk` 0.3.337 | `@openai/codex-sdk` 0.175.0 |

Observed issue: Codex loads the user's `~/.codex/config.toml` MCP servers
(redirect errors) and its system prompt costs about 18k input tokens per turn.
It must run with an isolated config.

### Success criteria

1. With `AGENT_ENABLED=1`, the right sidebar shows a Chat tab whose engine and
   model pickers list Claude and Codex, with unavailable ones disabled and the
   reason shown.
2. A question about the demo vault streams an answer. While answering, the
   agent opens the most relevant note in the active tab, and the quoted
   passage is highlighted and scrolled into view.
3. The answer ends with an A2UI "Sources" block. Clicking "Mở" on a card opens
   that note and highlights its quote again.
4. The trail mini-graph in the Chat panel shows visited, read and opened notes
   in order, and the same trail overlays the Local and Global Graph.
5. The agent cannot run shell commands, write files or read outside the vault.
   Per-question read budgets are enforced by the server.
6. Each answer shows run stats: tool-call count, characters read, and CLI
   tokens when available.
7. Stop cancels the run and kills the CLI process. Errors surface as readable
   messages with a Retry action.
8. `npm test`, `npm run lint` and `npm run build` pass.

## 2. Out of scope

- Persisted or server-side chat history; multiple saved conversations.
- Calling the Anthropic or OpenAI APIs directly (a later phase).
- Per-user authentication, quotas or multi-tenant deployment.
- LLM pre-summaries, embeddings or vector search (the vault has 45 notes).
- Editing the vault from the agent.
- A2UI beyond the four listed components; agent-designed forms, tables or
  timelines.

## 3. Agent navigation strategy

Principle: read cheap metadata first, then content, and only the part needed.

### 3.1 Tools (read-only, cheapest first)

| Tier | Tool | Returns |
|---|---|---|
| 0 Map | `vault_map()` | Folder tree (names only), top ~20 hub notes by link degree, tags with counts, total note count. About 1–2k tokens. Call once per conversation. |
| 1 Find | `search_vault(query, limit ≤ 8)` | `path`, `title`, `score`, a ~150-char snippet around the match. Reuses `lib/obsidian/search.ts`. |
| 2 Neighbors | `get_neighbors(path, depth = 1 \| 2)` | Outgoing links, backlinks and shared tags. Each note is a title plus a one-line description: frontmatter `description`/`summary`, else its first sentence. At most 30 notes per call. |
| 3 Outline | `get_outline(path)` | Headings with the character size of each section, plus frontmatter. |
| 4 Read | `read_section(path, heading?)` | Raw markdown of one section; the whole note when `heading` is omitted. Capped at 6,000 chars, with `truncated: true` when cut. |
| UI | `open_note(path, quote, heading?)` | Frontend tool: open the note and highlight `quote`. Returns `{ ok: true }`. |
| UI | `show_sources(sources: { path, quote, heading? }[])` | Emits the A2UI Sources block. Returns `{ ok: true }`. |

Paths are vault-relative note paths, resolved through the existing vault index.
Anything that does not resolve to an indexed note is an error.

### 3.2 Prompted flow

`vault_map` (if not yet called in this conversation) → `search_vault` →
`get_neighbors` from the best hits → `get_outline` → `read_section` on the
needed sections only → answer → `open_note` on the single most relevant
passage → `show_sources`. Quotes passed to `open_note` and `show_sources` must
be copied verbatim from text returned by `read_section`.

### 3.3 Server-enforced guards

- **Per-question budget:** at most 8 `read_section` calls and 40,000 content
  characters. After that, read tools return
  `{ error: "budget_exceeded" }` and the agent must answer with what it has.
- **No re-reads:** a section already returned in this conversation returns
  `{ error: "already_read", path, heading }`.
- `get_neighbors`: `depth ≤ 2` and at most 30 notes.
- **Run stats:** tool-call count, characters read, and CLI token usage when
  reported. Shown under each answer.

## 4. Server architecture

```
Browser (Chat panel)              Next.js server                                 CLI
POST /api/v/<vault>/agent/run ──► AgentRunner ── SDK spawn ───────────────────► claude -p / codex exec
     ◄── SSE AG-UI events ───────   │  ▲ text deltas, usage, errors                    │
                                    ▼  │                                               │ MCP tool calls
                                 RunBus (per runId) ◄── tool events ──── /api/agent/mcp (HTTP MCP)
                                                                         VaultTools + budgets
```

### 4.1 One MCP server for both engines

- The tools in §3 are served by one **HTTP MCP route handler**,
  `/api/agent/mcp`, built with `@modelcontextprotocol/sdk` (stateless
  streamable HTTP). Claude (`mcpServers` of type `http`) and Codex
  (`mcp_servers.vault.url`) both point at it. One implementation gives one set
  of budgets and one re-read check.
- Each run gets a `runId` and a random single-use bearer token, sent in the
  `Authorization` header. The handler resolves the token to the run, its
  vault and its remaining budget. The token expires when the run ends.
- **The MCP handler is the source of truth for tool events.** Every tool call
  pushes AG-UI events into the run's `RunBus`: `TOOL_CALL_START`,
  `TOOL_CALL_ARGS`, `TOOL_CALL_END`, `TOOL_CALL_RESULT`, and `CUSTOM` events
  named `agent_trail`, `open_note` and `a2ui`. CLI adapters only translate
  text and usage, so neither stream format needs parsing for tool calls.

### 4.2 Modules (`web/src/lib/agent/`)

| Module | Responsibility |
|---|---|
| `engines.ts` | Detect available engines (binary on `PATH`; the configured path overrides) and their models from config. Defaults: Claude `opus` / `sonnet` / `haiku` → `claude-opus-5-5`, `claude-sonnet-5-5`, `claude-haiku-5-5`; Codex `gpt-6.1-sol`. Overridable with `AGENT_CLAUDE_MODELS` / `AGENT_CODEX_MODELS` (comma-separated). Serves `GET /api/agent/engines`. |
| `claude-adapter.ts` | `@anthropic-ai/claude-agent-sdk` with `pathToClaudeCodeExecutable` set to the installed binary. Allow only `mcp__vault__*`, disable built-in tools, `settingSources: []` (no user CLAUDE.md or hooks), `resume` for multi-turn. Maps SDK messages to `TEXT_MESSAGE_*` and usage. |
| `codex-adapter.ts` | `@openai/codex-sdk` with an isolated config (provider settings only; none of the user's MCP servers), sandbox `read-only`, approval `never`, `cwd` set to an empty temp dir, resume by thread id. Maps thread events to `TEXT_MESSAGE_*` and usage. |
| `vault-tools.ts` | Pure logic for the tools and budgets over a `VaultIndex`. Node-testable. |
| `run-bus.ts` | In-memory run registry: tokens, budgets, read-set, event queue, abort, concurrency limit. |
| `ag-ui.ts` | AG-UI event types (`@ag-ui/core`) and SSE encoding. |
| `a2ui.ts` | Build the A2UI messages for the Sources block from `show_sources` arguments. |
| `prompt.ts` | System prompt: the §3.2 flow, the verbatim-quote rule, answer in the user's language, cite sources. |

Route handlers:

- `POST /api/v/[vault]/agent/run`: body
  `{ engine, model, message, sessionId?, runId }`. Response is an SSE stream
  of AG-UI events, ending with `RUN_FINISHED` (with `sessionId` for resume) or
  `RUN_ERROR`. Unknown vault returns 404 JSON as elsewhere.
- `GET /api/agent/engines`: `{ engines: [{ id, available, reason?, models }] }`.
- `POST /api/agent/mcp`: MCP endpoint. Requires a valid run token.

### 4.3 Operations and safety

- Feature flag: with `AGENT_ENABLED` unset, every agent route returns 404 and
  the UI hides the Chat tab and ribbon icon.
- At most 2 concurrent runs; more returns 429. Each run times out after 180 s.
  Client abort or disconnect cancels the run and kills the CLI process.
- Tools only read through the vault index. No filesystem path from the agent
  is ever joined directly.
- Route handlers run on the Node runtime, never statically cached (check
  `web/node_modules/next/dist/docs/` for `cacheComponents` rules before
  writing them).

## 5. Frontend

### 5.1 Chat panel (`components/agent/`)

- A new `RightPanelTab` value `chat` plus a ribbon icon. Both are hidden when
  the feature is disabled.
- The header has an engine select, a model select and a "Mới" button that
  resets the conversation and the trail.
- A collapsible "Đường đi" trail mini-graph (§5.3).
- A message list: user messages; assistant markdown streamed as it arrives;
  collapsed tool-call lines (`search_vault "…"`); the A2UI Sources block; a
  stats line.
- The input sends with Enter. While a run is active the button becomes Stop.
- `stores/agent-store.ts` is a non-persisted Zustand store holding messages,
  run status, `sessionId`, trail and pending highlight. Only the engine and
  model selection is persisted.
- `lib/agent/client.ts` posts the run, reads the SSE stream, applies events to
  the store, and handles `RUN_ERROR`, disconnect and abort.

### 5.2 Open and highlight

- On the `open_note` event, the client opens the note in the active tab
  through the existing workspace store and sets
  `pendingHighlight = { slug, quote, heading? }`.
- After `note-reader` renders that note, `lib/agent/quote-match.ts` locates
  the quote in the rendered DOM. It normalizes whitespace, Unicode and stripped
  markdown punctuation, and matches across text nodes into a DOM `Range`. The
  range is highlighted with the **CSS Custom Highlight API**
  (`CSS.highlights`, `::highlight(agent-quote)`), which does not mutate the
  `dangerouslySetInnerHTML` output. Then `scrollIntoView` and a ~1.5 s pulse.
- Fallbacks, in order: the longest matching leading word sequence of the
  quote (at least 5 words); scroll to `heading`; open only, with a toast
  "Không tìm thấy đoạn trích".
- The highlight clears when the user opens another note or clicks in the
  note. Clicking "Mở" on a Sources card re-runs open and highlight.

### 5.3 Agent trail on the graph

- The `agent_trail` event carries `{ slug, kind: "visited" | "read" | "opened", order }`.
  `search_vault` and `get_neighbors` results and `get_outline` produce
  `visited`; `read_section` produces `read`; `open_note` produces `opened`.
  A note keeps its strongest kind (`opened` > `read` > `visited`) and its
  first `order`.
- `GraphEngine.setTrail(trail | null)`: visited nodes get an accent ring;
  read nodes are filled with the accent; opened nodes are larger and show
  their order number. Edges between consecutive trail nodes are emphasized and
  non-trail nodes are dimmed. `null` clears it.
- The Chat panel's mini-graph reuses `GraphEngine` with the trail nodes plus
  their 1-hop neighbors. The trail also overlays the Local Graph and Global
  Graph when shown. "Mới" clears it.

### 5.4 Minimal A2UI renderer (`components/agent/a2ui/`)

- Applies A2UI surface and component updates and renders them with React
  components for `Card`, `Text`, `Column`/`List` and `Button`. A `Button`
  action `open_note` carries `{ path, quote, heading? }`.
- An unknown component renders as plain text and never throws.
- Use `@a2ui/web_core` for types and parsing if it works in React without
  Lit/Angular (spike 3); otherwise write a small parser against the A2UI spec.

## 6. Error handling

| Case | Behavior |
|---|---|
| CLI missing or not logged in | `engines` marks it `available: false` with a reason; the picker disables it. Failures at run time emit `RUN_ERROR` with a readable message. |
| CLI exits mid-run, quota, 401, rate limit | `RUN_ERROR`; keep the streamed text; show "Thử lại", which resends with the same session. |
| Timeout (180 s) or Stop | Kill the process; `RUN_FINISHED` with `aborted: true`; keep the partial text. |
| Over 2 concurrent runs | 429; the UI shows "Đang bận, thử lại sau". |
| Tool called with an unknown or out-of-vault path | Structured tool error, so the agent can correct itself. The run continues. |
| Budget exhausted | `budget_exceeded` tool error. |
| Bad or expired MCP token | 401, no details. |
| Agent skips `show_sources` | No Sources block; the answer still renders. |

## 7. Testing

- **Pure logic (node env):** `vault-tools` over a temp vault (map, search,
  neighbors depth and limit, outline, section and truncation, budgets,
  re-reads, path traversal rejection); `run-bus` (tokens, expiry, abort,
  concurrency); `ag-ui` SSE encoding; `a2ui` message builder; each adapter's
  stream-to-AG-UI mapping using recorded stream fixtures, **never the real
  CLI**; `quote-match` normalization and matching.
- **Routes:** `/api/agent/mcp` (rejects bad tokens, lists tools, calls tools);
  `/agent/run` with a fake adapter (SSE order, 429, 404 when disabled);
  `/api/agent/engines`.
- **Components (jsdom):** chat panel rendering from a fake event sequence;
  A2UI renderer (4 components plus an unknown one); reader highlight and
  fallbacks; `GraphEngine.setTrail` state (not pixels).
- **Manual smoke (not in CI):** `npm run agent:smoke` sends one real question
  through each available engine on its cheapest model and checks for at least
  one `search_vault`, one `open_note` and a non-empty answer.

## 8. Spikes before main implementation

Each must pass before the work that depends on it. A failing spike stops work
and is reported to the user.

1. **Codex isolation:** the built-in shell tool can be disabled; an isolated
   config (provider only) runs; the HTTP MCP server with a bearer header is
   reachable. If shell cannot be disabled, Codex stays disabled until the risk
   is re-assessed.
2. **Claude Agent SDK:** runs against the installed `claude` binary with
   `settingSources: []` and MCP-only tools, and still uses the existing login.
3. **A2UI library:** whether `@a2ui/web_core` is usable from React, or a
   custom parser is needed.

## 9. Documentation

Update `README.md` and `AGENTS.md` (architecture map: `lib/agent/`,
`components/agent/`, new routes, `AGENT_ENABLED` and model env vars).
