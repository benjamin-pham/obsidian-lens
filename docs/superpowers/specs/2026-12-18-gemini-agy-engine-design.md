# Gemini Engine via Antigravity CLI (`agy`) — Design Spec

**Date:** 2026-12-18
**Status:** Draft for review

## Goal

Add a third Vault Agent Chat engine — **Gemini** (`id: "gemini"`, label `"Gemini"`) — backed by the Antigravity CLI (`agy`), with the same strict read-only vault-only security posture as the existing `claude` and `codex` engines.

## Scope & Non-Goals

**In scope:**
- Engine discovery, version pinning, default Gemini 4 model list, and cross-platform binary resolution (`defaultWhich`) in `web/src/lib/agent/engines.ts`.
- New `geminiAdapter` (`web/src/lib/agent/adapters/gemini.ts`) spawning `agy` directly with NDJSON `stream-json` input/output, per-run isolated MCP & settings config, session resumption (`--conversation`), process tracking, and forbidden-tool tripwires.
- Engine-level `supportsImages` capability flag (`false` for `gemini`, `true` for `claude` and `codex`), enforced both in backend request validation (`parseRunRequest`) and in the chat composer UI (`ChatInput` / `ChatPanel` / `checkFiles`).
- Shared `isEngineId` helper used across `chat-history.ts` and `use-agent-availability.ts`.
- Unit tests (Vitest, no real CLI spawned) and optional `gemini` support in `npm run agent:smoke`.

**Out of scope:**
- Image attachment support for `gemini` (Antigravity CLI headless mode currently accepts only `text` blocks).
- Exposing Claude or Orchestrator models through the `gemini` engine by default (users may still override `AGENT_GEMINI_MODELS` explicitly if desired).
- Long-lived `agy` process pooling across turns or `agy acp` protocol integration.

---

## Architecture

### 1. Engine Discovery & Cross-Platform `which` (`web/src/lib/agent/engines.ts`)

- Extend `EngineId`:
  ```ts
  export type EngineId = "claude" | "codex" | "gemini";
  export const ENGINE_IDS: readonly EngineId[] = ["claude", "codex", "gemini"];
  export function isEngineId(value: unknown): value is EngineId {
    return typeof value === "string" && (ENGINE_IDS as readonly string[]).includes(value);
  }
  ```
- Extend `EngineInfo` (and therefore `PublicEngineInfo`):
  ```ts
  supportsImages?: boolean; // true for claude & codex, false for gemini
  ```
- Gemini engine defaults:
  - Binary env var: `AGENT_GEMINI_BIN` (default `"agy"`).
  - Models env var: `AGENT_GEMINI_MODELS`.
  - Default models (`DEFAULT_GEMINI_MODELS`):
    - `{ id: "gemini-4-neon-medium", label: "neon" }`
    - `{ id: "gemini-4-carbon-medium", label: "carbon" }`
    - `{ id: "gemini-4-hydrogen-medium", label: "hydrogen" }`
  - Version pinning:
    ```ts
    export const AGY_CLI_VERSIONS: readonly string[] = ["1.6.0"];
    ```
    Just like Codex, an unverified or undetectable `agy` version sets `available: false` with an explicit `reason` so CLI upgrades cannot silently introduce new built-in tools without re-verification.
- Cross-platform `defaultWhich`:
  - Treat `bin` as an explicit path when `path.isAbsolute(bin)` or it contains `/` or `\`.
  - On `process.platform === "win32"` (injectable via an optional `platform` parameter for unit tests):
    - When `bin` has no extension, try `bin` plus each extension in `env.PATHEXT` (fallback `.EXE;.CMD;.BAT;.COM`).
    - Check `statSync(candidate).isFile()` without requiring `constants.X_OK` (POSIX execute bits do not reflect executability on Windows).
  - On POSIX: keep existing `accessSync(candidate, constants.X_OK)` + `statSync(candidate).isFile()` behavior.

### 2. Gemini Adapter (`web/src/lib/agent/adapters/gemini.ts`)

#### Per-Run Isolation & Configuration

Each run receives an ephemeral temp directory `input.cwd` from `runner.ts` (`vault-agent-run-*`, deleted on `release()`). Inside `input.cwd`, the adapter writes two `0o600` files (and removes both in `finally`):

1. **`<cwd>/.agents/mcp_config.json`** (parent `.agents` created with `0o700`):
   ```json
   {
     "mcpServers": {
       "vault": {
         "serverUrl": "<input.mcp.url>",
         "headers": {
           "Authorization": "Bearer <input.mcp.token>"
         }
       }
     }
   }
   ```
2. **`<cwd>/agy-settings.json`**, passed via `--settings <path>` (file path avoids Windows command-line quote-stripping):
   ```json
   {
     "agentMode": "",
     "toolPermission": "request-review",
     "disableSlashCommands": true,
     "trustedWorkspaces": ["<input.cwd>"],
     "permissions": {
       "allow": [
         "mcp(vault/vault_map)",
         "mcp(vault/search_vault)",
         "mcp(vault/get_outline)",
         "mcp(vault/read_section)",
         "mcp(vault/get_neighbors)",
         "mcp(vault/open_note)",
         "mcp(vault/show_sources)"
       ],
       "deny": [
         "command(*)",
         "write_file(*)",
         "read_file(*)",
         "read_url(*)",
         "execute_url(*)"
       ]
     }
   }
   ```

Why this works:
- `agentMode: ""` + `toolPermission: "request-review"` disables `auto` mode and forces any unallowed tool (including any global MCP server in `~/.gemini/config/mcp_config.json`) into **Ask** mode, which headless mode immediately soft-denies.
- `permissions.deny` blocks shell, file read/write, and web/URL tools unconditionally (`Deny > Ask > Allow`).
- `permissions.allow` pre-approves only the 7 exact read-only vault MCP tools.
- `trustedWorkspaces: [input.cwd]` allows `agy` to load the ephemeral `<cwd>/.agents/mcp_config.json` without Restricted Mode blocking it.
- `--no-server` spawns an embedded server for this run rather than attaching to the user's shared `agy` daemon.
- `--disable-slash-commands` prevents user prompts starting with `/` from expanding skills or slash commands.

#### Process Spawning & Prompt Delivery

- Pre-flight checks before writing files or spawning:
  - Reject immediately if `input.signal.aborted`.
  - Reject invalid `input.sessionId` via `sessionIdError(input.sessionId)` (UUID validation; `agy` `conversation_id` is a UUID).
  - Defensive guard: if `input.images.length > 0`, yield `{ type: "error", message: "Gemini does not support image attachments.", code: "unknown" }` and return.
- Spawn arguments (`buildGeminiArgs`):
  ```ts
  [
    "--input-format", "stream-json",
    "--output-format", "stream-json",
    "--model", input.model,
    "--no-server",
    "--disable-slash-commands",
    "--settings", settingsPath,
    ...(input.sessionId ? ["--conversation", input.sessionId] : []),
  ]
  ```
- Environment (`geminiEnv`): copy `env`, strip secrets belonging to other engines (`AGENT_CODEX_PROVIDER_AUTHORIZATION`, `VAULT_AGENT_PROVIDER_AUTHZ`, `VAULT_MCP_TOKEN`, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`), while preserving OS profile/keyring variables needed by `agy`'s cached Google login.
- Spawn with `spawn(input.binary, args, { cwd: input.cwd, env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true })` and immediately call `input.processes?.track(child)`.
- Prompt construction (`buildGeminiPrompt`): prepend `input.systemPrompt` + `\n\n---\n\n` on the first turn only (`!input.sessionId`), identical to `buildCodexPrompt`.
- Write one NDJSON line to `child.stdin`:
  ```json
  {"event":"user","message":{"content":"<prompt>"}}
  ```
  then call `child.stdin.end()` so `agy` runs one turn and exits cleanly.
- Buffer `child.stderr` up to 4 KB (tail-capped) for error reporting on non-zero exit without a `result` event.

#### NDJSON Event Mapping (`mapAgyEvent`) & Tripwire

Line-buffered UTF-8 decoding over `child.stdout` (blank or non-JSON lines are skipped safely):

| `agy` Event | Condition | Emitted `AdapterEvent`(s) |
| --- | --- | --- |
| `init` | `conversation_id` is non-empty string | `{ type: "session", sessionId }` |
| `step_update` | `step_type === "tool"` and `!isAllowedVaultTool(toolName)` | `[forbiddenToolError(toolName)]` → abort & kill child |
| `step_update` | `subagent_info` is present | `[forbiddenToolError("subagent")]` → abort & kill child |
| `step_update` | `step_type === "agent_response"` with non-empty `text_delta` | `{ type: "text", delta }` (sets `sawDelta = true`, `inText = true`) |
| `step_update` | `step_type === "agent_response"` and `state === "DONE"` and `inText` | `{ type: "text_end" }` (sets `inText = false`) |
| `result` | `conversation_id` present and session not yet emitted | `{ type: "session", sessionId }` |
| `result` | `status === "SUCCESS"` and `!sawDelta` and non-empty `response` | `{ type: "text", delta: response }`, `{ type: "text_end" }` |
| `result` | `status === "SUCCESS"` and `usage` is a record | `{ type: "usage", inputTokens: num(u.input_tokens), outputTokens: num(u.output_tokens) }` |
| `result` | `status !== "SUCCESS"` | `{ type: "error", message, code: classifyError(message) }` |

`isAllowedVaultTool(name)` allows ONLY the 7 `VAULT_TOOL_NAMES` in their exact canonical forms: `<tool>`, `vault/<tool>`, `vault__<tool>`, or `mcp__vault__<tool>`.

On `input.signal` abort or tripwire, kill the child process (`child.kill()`), stop consuming stdout, and clean up temporary config files in `finally`. If the child exits with a non-zero code (and was not aborted, tripped, or already errored via `result`), yield `{ type: "error", message, code }` using the buffered `stderr` classified by `classifyError` (falling back to `"exit"`).

### 3. Runner, Route, History & UI Integration

- **`web/src/app/api/v/[vault]/agent/run/route.ts`**: add `gemini: geminiAdapter` to default `adapters`.
- **`web/src/lib/agent/runner.ts`**: in `parseRunRequest`, if `engine.supportsImages === false` and `validated.attachments.some((a) => a.kind === "image")`, return `{ ok: false, error: "images_not_supported", detail: `${engine.label} does not support image attachments.` }`.
- **`web/src/lib/agent/chat-history.ts`**: replace hardcoded `"claude" | "codex"` check with `isEngineId(v.engine)`.
- **`web/src/components/agent/use-agent-availability.ts`**: use `isEngineId(e.id)` and preserve `supportsImages` when parsing `/api/agent/engines`.
- **`web/src/lib/agent/attachment-client.ts`**: add optional `opts?: { allowImages?: boolean }` (default `{ allowImages: true }`) to `checkFiles`; when `allowImages === false` and a file is an image, reject it with `${file.name}: this engine does not support image attachments.`.
- **`web/src/components/agent/chat-input.tsx`**:
  - Add `supportsImages?: boolean` prop (default `true`).
  - Set `<input type="file" accept={supportsImages ? ACCEPT_ALL : ACCEPT_TEXT} />`.
  - Pass `{ allowImages: supportsImages }` into `checkFiles` in `addFiles` (covers picker, drag-and-drop, and clipboard paste).
  - On submit, if `!supportsImages && attachments.some((a) => a.kind === "image")`, show an inline error (`"Remove image attachments or switch engine to send."`) and do not send (preserving the queued attachments in case the user switches back).
- **`web/src/components/agent/chat-panel.tsx`**: compute `supportsImages = engines.find((e) => e.id === engine)?.supportsImages ?? true` and pass it to `ChatInput`.

---

## Testing Strategy

### Unit Tests (Vitest — no real CLI spawned)
1. **`web/tests/lib/agent/engines.test.ts`**:
   - `gemini` engine discovery, `AGY_CLI_VERSIONS` enforcement (exact match passes; unknown or unverified version marks unavailable), `AGENT_GEMINI_BIN` and `AGENT_GEMINI_MODELS` overrides, `supportsImages: false`.
   - `isEngineId` accepts `"claude"`, `"codex"`, `"gemini"` and rejects invalid values.
   - Cross-platform `defaultWhich` on Windows (`PATHEXT` resolution, backslash/absolute paths) and POSIX.
2. **`web/tests/lib/agent/adapters/gemini.test.ts`** (new):
   - `buildGeminiArgs`, `buildGeminiPrompt` (first turn includes `systemPrompt`; resumed turn omits it), `geminiEnv` strips other engines' secrets.
   - `mapAgyEvent`: `init` session, streaming `text_delta` + `DONE` `text_end`, fallback `result.response` when no deltas arrived, `usage`, non-`SUCCESS` `result` error classification, and tripwire on forbidden tool names and `subagent_info`.
   - `createGeminiAdapter` with a mocked `spawn`: writes & cleans up `.agents/mcp_config.json` and `agy-settings.json`, writes NDJSON prompt to `stdin` and closes it, tracks process via `ProcessTracker`, handles abort, handles non-zero exit with `stderr`, and rejects images defensively.
3. **`web/tests/lib/agent/runner.test.ts`**: `parseRunRequest` rejects images with `images_not_supported` when `engine.supportsImages === false` while allowing text attachments.
4. **`web/tests/lib/agent/chat-history.test.ts`**: saves and reloads sessions with `engine: "gemini"`.
5. **`web/tests/components/agent/chat-input.test.tsx`** (and `attachment-client.test.ts`): `checkFiles` rejects images when `allowImages: false`; `ChatInput` sets text-only `accept`, rejects dropped/pasted images, and blocks submit when queued images exist under `supportsImages={false}`.

### Real-CLI Verification (`npm run agent:smoke`)
- Extend the smoke script to support `gemini` (when `agy` is available) so we can verify end-to-end against `agy` 1.6.0:
  1. Vault MCP tool call (`vault_map` / `search_vault`) succeeds via `.agents/mcp_config.json` + `--settings`.
  2. Multi-turn `--conversation <uuid>` resume preserves context.
  3. Attempted built-in tool use (e.g. shell command or reading a file outside the vault) is blocked by `permissions.deny` / tripwire.
