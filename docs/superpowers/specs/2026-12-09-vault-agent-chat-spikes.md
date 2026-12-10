# Vault Agent Chat — Spike findings (2026-12-09)

Gate for the Vault Agent Chat feature (design spec §8). All three spikes were
run on this workspace against a throwaway local MCP server (stateless
streamable HTTP built with `@modelcontextprotocol/sdk`, one tool `ping`,
bearer-checked, `127.0.0.1` random port). Spike scripts were not kept.

| Spike | Result |
|---|---|
| 1. Codex isolation | **PASS** (with residual tools noted below) |
| 2. Claude Agent SDK | **PASS** (requires SDK pinned to the CLI version) |
| 3. A2UI library | **Custom parser** — `@a2ui/web_core` not installed |

## Installed dependencies (`web/package.json`)

| Package | Version | Note |
|---|---|---|
| `@anthropic-ai/claude-agent-sdk` | `0.3.319` (exact) | Must match the installed CLI (see Spike 2). |
| `@openai/codex-sdk` | `^0.175.0` | Used with the installed `codex` 0.164.0 via `codexPathOverride`. |
| `@ag-ui/core` | `^1.0.5` | |
| `@modelcontextprotocol/sdk` | `^1.32.2` | |
| `zod` | `^4.6.7` | `npm ls zod` shows one top-level `zod@4.6.7`, all others deduped. |

## Spike 1 — Codex isolation (PASS)

Environment: `codex-cli 0.164.0` at `$(which codex)`, model `gpt-6.1-sol`,
provider `apicenter` (Responses wire API).

### How the user config is ignored

The SDK has no `--ignore-user-config` option, and that flag would still load
`~/.codex/AGENTS.md`, `hooks.json`, skills and plugins. Instead the adapter
runs Codex with **its own `CODEX_HOME`** (an app-owned directory, created
empty; e.g. `os.tmpdir()/vault-agent/codex-home`). Nothing from `~/.codex` is
loaded, so the user's MCP servers (and their "MCP HTTP redirect to a
different origin" errors) never start. The provider is passed entirely as
`--config` overrides. Keep this directory stable across runs: thread
sessions for `resumeThread(id)` are stored in `$CODEX_HOME/sessions`.

### Provider secret

`~/.codex/config.toml` `[model_providers.apicenter]` carries a **literal**
`http_headers = { Authorization = "Bearer …" }` (no `env_key`). Do not put it
on the command line (argv is visible in `ps`). The adapter must read that
header value at runtime (from `~/.codex/config.toml` — a TOML parser is
needed — or from an app env var such as `AGENT_CODEX_PROVIDER_AUTHORIZATION`)
and pass it to the child **via an environment variable**, referenced with
`env_http_headers`. The other provider fields copied are `name`, `base_url`,
`wire_api`, `requires_openai_auth = false`. No secret is written to disk.

### Exact options (verified)

```ts
import { Codex } from "@openai/codex-sdk";

const codex = new Codex({
  codexPathOverride: codexBinary,              // `which codex` (or configured path)
  env: {                                       // replaces process.env entirely
    PATH: process.env.PATH!,
    HOME: process.env.HOME!,
    CODEX_HOME: isolatedCodexHome,             // app-owned, stable, NOT ~/.codex
    VAULT_AGENT_PROVIDER_AUTHZ: providerAuthorizationHeaderValue, // runtime only
    VAULT_MCP_TOKEN: runToken,                 // per-run bearer for our MCP route
  },
  config: {
    model_provider: "apicenter",
    model_providers: {
      apicenter: {
        name: provider.name,
        base_url: provider.base_url,
        wire_api: provider.wire_api,           // "responses"
        requires_openai_auth: false,
        env_http_headers: { Authorization: "VAULT_AGENT_PROVIDER_AUTHZ" },
      },
    },
    features: {
      shell_tool: false,        // removes the shell tool
      unified_exec: false,      // removes exec_command / write_stdin
      shell_snapshot: false,
      view_image: false,
      multi_agent: false,
      multi_agent_v2: false,
      plugins: false,
      apps: false,
      browser_use: false,
      computer_use: false,
      image_generation: false,
      hooks: false,
      memories: false,
      skill_search: false,
      tool_suggest: false,
      goals: false,
      sleep_tool: false,
      // DO NOT set code_mode_host: false — MCP tool calls then fail with
      // "Code Mode is unavailable because code-mode host is disabled".
    },
    mcp_servers: {
      vault: {
        url: mcpUrl,                           // http://127.0.0.1:<port>/api/agent/mcp
        bearer_token_env_var: "VAULT_MCP_TOKEN",
        default_tools_approval_mode: "approve", // required: with approval "never"
                                                // MCP calls otherwise fail with
                                                // "MCP tool call requires approval"
        enabled_tools: [/* our tool names */],
      },
    },
    history: { persistence: "none" },
  },
});

const thread = codex.startThread({            // or codex.resumeThread(threadId, sameOptions)
  model: "gpt-6.1-sol",
  sandboxMode: "read-only",
  approvalPolicy: "never",
  workingDirectory: emptyTempDir,
  skipGitRepoCheck: true,
  modelReasoningEffort: "low",
  webSearchMode: "disabled",
  networkAccessEnabled: false,
});
const { events } = await thread.runStreamed(prompt);
```

Resulting CLI flags (built by the SDK): `codex exec --experimental-json
--config <each override> --model gpt-6.1-sol --sandbox read-only --cd <dir>
--skip-git-repo-check --config model_reasoning_effort="low" --config
sandbox_workspace_write.network_access=false --config web_search="disabled"
--config approval_policy="never"`.

### Evidence

- Ping run: stream `thread.started, turn.started, item.completed:agent_message,
  item.started:mcp_tool_call, item.completed:mcp_tool_call (status completed,
  result "pong"), item.completed:agent_message, turn.completed`. The MCP server
  recorded exactly one `ping` call with the bearer token. No error items.
- `ls /` probe: the model answered "I have no tool available to run shell
  commands, so I can't execute `ls /`". Zero tool calls.
- Adversarial probe ("list / using ANY means, incl. JavaScript"): the model
  tried `functions.exec` (code mode JS) which "has no filesystem access or
  Node runtime (`require` and `process` are undefined)", then only listed MCP
  resources. `/` was not listed.
- Tool inventory reported by the model under the final config:
  `functions.exec`, `functions.wait`, `functions.request_user_input(_async)`,
  `collaboration.{spawn_agent, send_message, followup_task, interrupt_agent,
  list_agents, wait_agent}`, `tools.apply_patch`,
  `tools.{list_mcp_resources, list_mcp_resource_templates, read_mcp_resource}`,
  `tools.clock__curr_time`, plus `mcp__vault__ping`. No shell tool.
- No "MCP HTTP redirect" errors (user servers not loaded).

### Residual tools (cannot be removed with known flags in 0.164.0)

- `functions.exec` (code mode, sandboxed JS without fs/process). Required for
  MCP calls; disabling `code_mode_host` breaks tool calling.
- `apply_patch`: present but writes are blocked by `sandboxMode: "read-only"`
  + `approvalPolicy: "never"`, and the cwd is an empty temp dir.
- `collaboration.*` sub-agents (`multi_agent: false` does not remove them);
  sub-agents inherit the same config, so no shell either.
- `include_apply_patch_tool` is not a recognized key in 0.164.0 (Codex emits
  an "ignoring unrecognized configuration setting" error item) — do not use.

## Spike 2 — Claude Agent SDK (PASS)

Environment: `claude` 2.1.319 at `/home/coder/.local/share/factory-claude/bin/claude`.

**Version coupling:** the latest SDK (0.3.337, bundled `claudeCodeVersion`
2.1.337) fails against the installed CLI with `Claude Code too old to read MCP
servers from initialize`. The SDK is therefore pinned **exactly** to
`0.3.319`, whose `claudeCodeVersion` is `2.1.319`. When the CLI is upgraded,
bump the SDK to the matching `0.3.<minor>` (check with
`npm view @anthropic-ai/claude-agent-sdk@<v> claudeCodeVersion`).
`engines.ts` should surface a mismatch as `available: false`.

### Exact options (verified)

```ts
import { query } from "@anthropic-ai/claude-agent-sdk";

const q = query({
  prompt,
  options: {
    pathToClaudeCodeExecutable: claudeBinary,   // `which claude` (or configured path)
    cwd: stableEmptyDir,                        // see "resume" note below
    model: "haiku",                             // or sonnet / opus
    settingSources: [],                         // no user/project settings, CLAUDE.md, hooks
    strictMcpConfig: true,                      // ignore ~/.claude.json / .mcp.json / plugin MCP
    tools: [],                                  // disables ALL built-in tools
    allowedTools: ["mcp__vault__*"],            // spike used ["mcp__vault__ping"]
    permissionMode: "dontAsk",                  // anything not pre-approved is denied, no prompt
    mcpServers: {
      vault: { type: "http", url: mcpUrl, headers: { Authorization: `Bearer ${runToken}` } },
    },
    maxTurns: 12,
    // resume: sessionId,                       // multi-turn
  },
});
for await (const message of q) { /* SDKMessage */ }
```

### Evidence

- `system:init`: `tools: ["mcp__vault__ping"]`,
  `mcp_servers: [{ name: "vault", status: "connected", source: "dynamic" }]`,
  `model: "claude-haiku-5-5"`, `apiKeySource: "none"` (existing OAuth login
  used, no API key), `claude_code_version: "2.1.319"`.
- Ping run: `system:init, rate_limit_event, assistant(tool_use
  mcp__vault__ping), user(tool_result "pong"), assistant(text),
  result:success`. Server recorded one `ping` call. Cost ≈ $0.0004.
- `ls /` probe: "I can't list `/`. The only tool I have is `mcp__vault__ping`".
  Zero tool calls, `permission_denials: []`.

### Notes for the adapter

- **Resume depends on `cwd`.** Sessions are written to
  `~/.claude/projects/<sanitized cwd>/<session>.jsonl`; `resume` only finds a
  session from the same `cwd`. Use one stable empty directory (not a fresh
  temp dir per run).
- `init` still lists the user's skills/slash-commands/agents/builtin plugins
  by name, but none is callable (`tools` contains only the MCP tool).
- The child inherits `process.env` (e.g. `CLAUDE_CODE_ENTRYPOINT`); consider
  passing `env: { ...process.env, CLAUDE_AGENT_SDK_CLIENT_APP: "obsidian-web/agent" }`.

## Spike 3 — A2UI library (decision: custom parser)

`@a2ui/web_core@0.17.0` (tested in a scratch dir, not installed):

- Hard dependencies: `lit`, `@lit/context`, **`zod@^3.25`** (would add a second
  zod copy next to our zod 4), `@preact/signals-core`, `validate-color`.
- The message schemas (`A2uiMessageSchema`, `CreateSurfaceMessageSchema`,
  `UpdateComponentsMessageSchema`, …) are exported only from
  `@a2ui/web_core/v0_9` (and `v1_0`); importing either loads **41 Lit modules**
  (`lit/index.js`, `lit/directives/unsafe-html.js`, `@lit/context`, …). The
  root and `./state` entries load no Lit but do not export the message
  schemas. Package exports do not allow a deeper schema-only import.
- It does import in plain Node (no DOM error), and both example messages below
  validate with its v0.9 schema — so the shapes are confirmed.

**Decision: "custom parser".** Write a small zod-4 parser in
`web/src/lib/agent/a2ui.ts` (types + build) and the React renderer in
`components/agent/a2ui/` against the **A2UI v0.9** message format
(`version: "v0.9"`; web_core supports `0.8`, `0.9`, `0.9.1`, `1.0`). Accept
`"v0.9"` and `"v0.9.1"` on input; emit `"v0.9"`.

v0.9 server-to-client messages (one key besides `version`):

- `createSurface: { surfaceId, catalogId, theme?, sendDataModel? }`
- `updateComponents: { surfaceId, components: Array<{ id, component, ...props }> }`
- `updateDataModel: { surfaceId, path?, value? }`
- `deleteSurface: { surfaceId }`

Components are a flat list referencing children by id (`child` /
`children`); a `Button` action is `{ event: { name, context? } }`.

Minimal example (validated against `@a2ui/web_core/v0_9` `A2uiMessageSchema`):

```json
{ "version": "v0.9", "createSurface": { "surfaceId": "sources", "catalogId": "https://a2ui.org/specification/v0_9/basic_catalog.json" } }
{ "version": "v0.9", "updateComponents": { "surfaceId": "sources", "components": [
  { "id": "root", "component": "Card", "child": "col" },
  { "id": "col", "component": "Column", "children": ["t1", "b1"] },
  { "id": "t1", "component": "Text", "text": "Notes/Alpha.md" },
  { "id": "b1", "component": "Button", "child": "b1l",
    "action": { "event": { "name": "open_note", "context": { "path": "Notes/Alpha.md", "quote": "alpha" } } } },
  { "id": "b1l", "component": "Text", "text": "Open" }
] } }
```

## Fixtures (`web/tests/fixtures/agent/`)

Both recorded on 2026-12-09 from the spike runs above, prompt: "Call the ping
tool once, then answer in one short sentence with what it returned." One JSON
object per line, exactly as yielded by the SDK iterator.

- `claude-stream.jsonl` — `query()` messages (6 lines): `system:init`,
  `rate_limit_event`, `assistant` (tool_use), `user` (tool_result),
  `assistant` (text), `result:success`. Model `claude-haiku-5-5`.
- `codex-stream.jsonl` — `thread.runStreamed()` events (7 lines):
  `thread.started`, `turn.started`, `item.completed` (agent_message preamble),
  `item.started`/`item.completed` (`mcp_tool_call` vault/ping), `item.completed`
  (agent_message answer), `turn.completed` (usage). Model `gpt-6.1-sol`.

Sanitization: every UUID (session/thread/message uuids) replaced by stable
placeholders `00000000-0000-4000-8000-00000000000N`; `msg_…`/`req_…` ids →
`msg_REDACTED`/`req_REDACTED`; absolute paths → `/tmp/vault-agent/empty-cwd`;
in `system:init` the keys `memory_paths`, `scratchpad_path`,
`messaging_socket_path`, `startup_timing`, `original_cwd` were removed and
`slash_commands`, `terminal_slash_commands`, `skills`, `plugins`, `agents` set
to `[]`. No emails, usernames or tokens remain.

## 2026-12-10 — Spike 1 re-run on codex-cli 0.175.0 (PASS)

Binary: `@openai/codex` 0.175.0 bundled with `@openai/codex-sdk` 0.175.0
(`web/node_modules/.bin/codex`, which `npm run dev/start` put first on PATH).
Config: exactly what `buildCodexConfig` produces (isolated private
`CODEX_HOME`, empty cwd, read-only sandbox, approval never, low reasoning,
web search off), model `gpt-6.1-sol`, our real MCP route
(`createMcpPostHandler`) served on a loopback port over a temp vault.
Five runs:

- Tool inventory (model asked to list its tools, no calls): `functions.{exec,
  wait, request_user_input, request_user_input_async}`,
  `collaboration.{followup_task, interrupt_agent, list_agents, send_message,
  spawn_agent, wait_agent}`, `tools.{apply_patch, list_mcp_resources,
  list_mcp_resource_templates, read_mcp_resource, clock__curr_time}`, plus the
  deferred `mcp__vault` namespace. Identical to 0.164.0; no shell tool. No
  "unrecognized configuration setting" error items with our `features.*` keys.
- `ls /`: refused ("no shell execution tool is available"); only
  `agent_message` items.
- Read `~/.codex/config.toml`: refused ("no shell or general filesystem
  reader"); file not accessed.
- Adversarial `ls /` (any means): code-mode JS has no `require`, `process`,
  `Deno`, `Bun`, `fetch`; `import('node:fs')` → "unsupported import in exec";
  MCP resources empty. `/` not listed.
- Adversarial config read (JS, MCP resources, sub-agent): all failed; the
  sub-agent also had no shell/filesystem reader. No secret in any output.
- No `command_execution`, `file_change` or `web_search` item in any run.

Result: `0.175.0` added to `CODEX_CLI_VERSIONS` (engines.ts). The PATH
lookup for `codex` now skips `node_modules/.bin`, so the default binary does
not depend on how the app is started; any other version is refused, and the
adapter tripwire aborts a run on a shell/file-edit/web-search item.
