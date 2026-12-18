# Gemini Engine via Antigravity CLI (`agy`) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a third Vault Agent Chat engine (`gemini`, label `Gemini`) backed by Antigravity CLI (`agy`) with strict vault-only MCP isolation, NDJSON streaming, session resume, cross-platform binary resolution, and image-attachment rejection.

**Architecture:** `engines.ts` adds `"gemini"` to `EngineId`, pins `AGY_CLI_VERSIONS = ["1.6.0"]`, exposes `supportsImages`, and makes `defaultWhich` cross-platform (Windows `PATHEXT` + POSIX `X_OK`). A new `adapters/gemini.ts` spawns `agy` directly with `--input-format stream-json --output-format stream-json --no-server --disable-slash-commands --settings <temp-file>`, writes ephemeral `0o600` `.agents/mcp_config.json` and `agy-settings.json` inside `input.cwd`, maps NDJSON events to `AdapterEvent`, and enforces a forbidden-tool tripwire. Backend (`runner.ts`, `run/route.ts`) and UI (`attachment-client.ts`, `chat-input.tsx`, `chat-panel.tsx`, `use-agent-availability.ts`, `chat-history.ts`) wire `gemini` and enforce `supportsImages === false`.

**Tech Stack:** TypeScript, Node.js `child_process`/`fs`, Next.js 16.5, React 19, Vitest (`npm test` from `web/`).

**Spec:** [docs/superpowers/specs/2026-12-18-gemini-agy-engine-design.md](../../docs/superpowers/specs/2026-12-18-gemini-agy-engine-design.md)

## Global Constraints

- Run all commands (`npm test`, `npx vitest run ...`, `npm run lint`, `npm run build`) from `web/`, never the repo root.
- Unit tests never spawn a real CLI binary; mock `spawn` / `which` / `version`.
- React/DOM tests must include `// @vitest-environment jsdom` at line 1.
- No new npm dependencies.
- `AGY_CLI_VERSIONS` is pinned to `["1.6.0"]`; unknown or unverified `agy` versions mark `gemini` unavailable.
- Never pass `--dangerously-skip-permissions`; never place prompt or MCP bearer token on `argv`.
- Ephemeral `.agents/mcp_config.json` and `agy-settings.json` are written with mode `0o600` and removed in `finally`.
- Default Gemini models: `gemini-4-neon-medium` (`neon`), `gemini-4-carbon-medium` (`carbon`), `gemini-4-hydrogen-medium` (`hydrogen`); overridable via `AGENT_GEMINI_MODELS`; binary overridable via `AGENT_GEMINI_BIN` (default `"agy"`).

## Review Focus

- **Chunked NDJSON & Windows CRLF on `stdout`:** JSON lines split mid-object across `data` chunks or terminated with `\r\n` must parse cleanly without losing events — tested in Task 3.
- **Non-JSON / blank lines on `stdout`:** CLI warnings or blank lines on `stdout` must be ignored rather than crashing the stream — tested in Task 3.
- **Switching to Gemini with queued images in `ChatInput`:** Queued images must not be silently dropped or sent; submit shows an inline error and blocks sending — tested in Task 5.
- **Windows `PATHEXT` & explicit `.exe` in `defaultWhich`:** Resolving `"agy"` finds `agy.exe`, while `"agy.exe"` or `"C:\bin\agy.exe"` must not double-append `.exe` — tested in Task 1.
- **Spawn failure (`ENOENT`) or non-zero exit after `stdin` write:** Ephemeral `.agents/mcp_config.json` and `agy-settings.json` must still be deleted in `finally`, and a classified error event must be emitted without unhandled rejection — tested in Task 3.

---

## File Structure

- `web/src/lib/agent/engines.ts` — Add `"gemini"` to `EngineId`, export `ENGINE_IDS`, `isEngineId`, `AGY_CLI_VERSIONS`, `supportsImages` on `EngineInfo`, `gemini` discovery in `listEngines`, and cross-platform `defaultWhich`.
- `web/src/lib/agent/adapters/gemini.ts` — New adapter: pure config/arg/prompt/env/event-mapper helpers + `createGeminiAdapter` / `geminiAdapter`.
- `web/src/lib/agent/runner.ts` — Reject `images` in `parseRunRequest` when `engine.supportsImages === false`.
- `web/src/app/api/v/[vault]/agent/run/route.ts` — Register `gemini: geminiAdapter` in default `adapters`.
- `web/src/lib/agent/chat-history.ts` — Use `isEngineId(v.engine)`.
- `web/src/components/agent/use-agent-availability.ts` — Use `isEngineId(e.id)` and preserve `supportsImages`.
- `web/src/lib/agent/attachment-client.ts` — Add optional `{ allowImages?: boolean }` parameter to `checkFiles`.
- `web/src/components/agent/chat-input.tsx` — Add `supportsImages?: boolean` prop; restrict file input `accept`, `addFiles`, and submit when `false`.
- `web/src/components/agent/chat-panel.tsx` — Pass active engine's `supportsImages` to `ChatInput`.
- `web/scripts/agent-smoke.ts` — Prefer `hydrogen` model when smoke-testing `gemini`.

---

### Task 1: Engine Discovery, `isEngineId`, `supportsImages`, and Cross-Platform `defaultWhich`

**Files:**
- Modify: `web/src/lib/agent/engines.ts`
- Test: `web/tests/lib/agent/engines.test.ts`

**Interfaces:**
- Consumes: existing `listEngines`, `defaultWhich`, `EngineInfo`, `EngineDeps` in `web/src/lib/agent/engines.ts`
- Produces:
  - `export type EngineId = "claude" | "codex" | "gemini";`
  - `export const ENGINE_IDS: readonly EngineId[] = ["claude", "codex", "gemini"];`
  - `export function isEngineId(value: unknown): value is EngineId;`
  - `export const AGY_CLI_VERSIONS: readonly string[] = ["1.6.0"];`
  - `EngineInfo.supportsImages?: boolean` (`true` for `claude`/`codex`, `false` for `gemini`)
  - `defaultWhich(bin: string, env?: Record<string, string | undefined>, opts?: { skipNodeModulesBin?: boolean; platform?: NodeJS.Platform }): string | null`

- [ ] **Step 1: Write failing tests in `web/tests/lib/agent/engines.test.ts`**

Add tests asserting:
1. `isEngineId` returns `true` for `"claude"`, `"codex"`, `"gemini"` and `false` for `""`, `"other"`, `null`, `123`.
2. `listEngines` returns `[claude, codex, gemini]` where:
   - `claude.supportsImages === true`, `codex.supportsImages === true`, `gemini.supportsImages === false`.
   - `gemini` has `id: "gemini"`, `label: "Gemini"`, default model IDs `["gemini-4-neon-medium", "gemini-4-carbon-medium", "gemini-4-hydrogen-medium"]` and labels `["neon", "carbon", "hydrogen"]`.
   - `AGENT_GEMINI_MODELS: "m1, m2"` overrides `gemini.models`.
   - `AGENT_GEMINI_BIN: "/opt/agy"` overrides lookup binary and missing reason.
   - `AGY_CLI_VERSIONS` includes `"1.6.0"`; version `"1.6.0"` → `available: true`; version `"1.9.0"` → `available: false` with `"has not been verified"`; version `null` → `available: false` with `"could not determine the"`.
3. `defaultWhich` on `platform: "win32"`:
   - Resolves `"agy"` to `<dir>\agy.exe` via `PATHEXT: ".COM;.EXE;.BAT;.CMD"`.
   - Resolves `"agy.exe"` directly without appending `.exe` again.
   - Resolves an explicit backslash path `<dir>\agy.exe` directly.
   - Update existing `ok` version helper and `seen` array expectation in `engines.test.ts` to account for the 3rd engine (`"agy"`).

- [ ] **Step 2: Run test to verify it fails**

Run (from `web/`): `npx vitest run tests/lib/agent/engines.test.ts`
Expected: FAIL (`isEngineId` / `AGY_CLI_VERSIONS` not exported, `gemini` missing).

- [ ] **Step 3: Implement updates in `web/src/lib/agent/engines.ts`**

- Export `ENGINE_IDS`, `isEngineId`, `AGY_CLI_VERSIONS = ["1.6.0"]`, and add `supportsImages?: boolean` to `EngineInfo`.
- Add `DEFAULT_GEMINI_MODELS` (`gemini-4-neon-medium`/`neon`, `gemini-4-carbon-medium`/`carbon`, `gemini-4-hydrogen-medium`/`hydrogen`).
- Update `defaultWhich(bin, env, opts)` to support `opts.platform ?? process.platform`:
  - Explicit path check: `path.isAbsolute(bin) || bin.includes("/") || bin.includes("\\")`.
  - On `"win32"`: expand candidates using `PATHEXT` (default `".EXE;.CMD;.BAT;.COM"`) when `path.extname(bin) === ""` (checking bare `bin` plus each extension), and verify with `statSync(c).isFile()` (no `X_OK` check).
  - On POSIX: keep `accessSync(c, constants.X_OK)` + `statSync(c).isFile()`.
- In `listEngines`: set `supportsImages: true` on `claude` and `codex`; add `gemini` (`AGENT_GEMINI_BIN || "agy"`, `AGENT_GEMINI_MODELS`, `supportsImages: false`, strict `AGY_CLI_VERSIONS` check matching Codex's pattern) and return `[claude, codex, gemini]`.

- [ ] **Step 4: Run test to verify it passes**

Run (from `web/`): `npx vitest run tests/lib/agent/engines.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web/src/lib/agent/engines.ts web/tests/lib/agent/engines.test.ts
git commit -m "feat(agent): add gemini engine discovery and cross-platform defaultWhich"
```

---

### Task 2: Gemini Adapter Pure Helpers & NDJSON Event Mapping

**Files:**
- Create: `web/src/lib/agent/adapters/gemini.ts`
- Create: `web/tests/lib/agent/adapters/gemini.test.ts`

**Interfaces:**
- Consumes: `MCP_SERVER_NAME`, `VAULT_TOOL_NAMES`, `classifyError`, `forbiddenToolError`, `isRecord`, `num`, `sessionIdError`, `thrownError`, `trimErrorMessage`, `AdapterEvent`, `EngineAdapter`, `EngineRunInput` from `@/lib/agent/adapters/types`
- Produces (in `web/src/lib/agent/adapters/gemini.ts`):
  - `export const GEMINI_DENIED_PERMISSIONS: readonly string[]` (`["command(*)", "write_file(*)", "read_file(*)", "read_url(*)", "execute_url(*)"]`)
  - `export function buildGeminiMcpConfig(mcp: EngineRunInput["mcp"]): { mcpServers: Record<string, { serverUrl: string; headers: Record<string, string> }> }`
  - `export function buildGeminiSettings(cwd: string): Record<string, unknown>`
  - `export function buildGeminiArgs(input: Pick<EngineRunInput, "model" | "sessionId">, settingsPath: string): string[]`
  - `export function buildGeminiPrompt(input: Pick<EngineRunInput, "prompt" | "systemPrompt" | "sessionId">): string`
  - `export function geminiEnv(base: Record<string, string | undefined>): Record<string, string | undefined>`
  - `export function isAllowedVaultTool(toolName: string): boolean`
  - `export interface GeminiMapState { sawSession: boolean; sawDelta: boolean; inText: boolean; errored: boolean }`
  - `export function createGeminiMapState(): GeminiMapState`
  - `export function mapAgyEvent(evt: unknown, state?: GeminiMapState): AdapterEvent[]`

- [ ] **Step 1: Write failing unit tests for pure helpers in `web/tests/lib/agent/adapters/gemini.test.ts`**

Test assertions:
1. `buildGeminiMcpConfig({ url: "http://127.0.0.1:3000/api/agent/mcp", token: "tok" })` produces `{ mcpServers: { vault: { serverUrl: "http://127.0.0.1:3000/api/agent/mcp", headers: { Authorization: "Bearer tok" } } } }`.
2. `buildGeminiSettings("/tmp/run-1")` produces `agentMode: ""`, `toolPermission: "request-review"`, `disableSlashCommands: true`, `trustedWorkspaces: ["/tmp/run-1"]`, `permissions.allow` containing exactly the 7 `mcp(vault/<tool>)` entries, and `permissions.deny` equal to `GEMINI_DENIED_PERMISSIONS`.
3. `buildGeminiArgs` includes `--input-format stream-json`, `--output-format stream-json`, `--model <model>`, `--no-server`, `--disable-slash-commands`, `--settings <path>`, omits `--conversation` when `sessionId` is absent, and appends `--conversation <uuid>` when `sessionId` is present; throws if `sessionId` is invalid.
4. `buildGeminiPrompt` prepends `systemPrompt + "\n\n---\n\n"` on first turn (`!sessionId`) and returns raw `prompt` on resumed turn (`sessionId` set).
5. `geminiEnv` strips `AGENT_CODEX_PROVIDER_AUTHORIZATION`, `VAULT_AGENT_PROVIDER_AUTHZ`, `VAULT_MCP_TOKEN`, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` while preserving `PATH` and `HOME`/`USERPROFILE`.
6. `isAllowedVaultTool` returns `true` for `"vault_map"`, `"vault/vault_map"`, `"vault__vault_map"`, `"mcp__vault__vault_map"` and `false` for `"run_command"`, `"read_file"`, `"other/vault_map"`, `""`.
7. `mapAgyEvent`:
   - `init` with `conversation_id` → `[{ type: "session", sessionId }]`.
   - `step_update` `agent_response` `ACTIVE` with `text_delta: "Hi "` → `[{ type: "text", delta: "Hi " }]`; followed by `DONE` with `text_delta: "there"` → `[{ type: "text", delta: "there" }, { type: "text_end" }]`.
   - `step_update` `tool` with allowed vault tool → `[]`.
   - `step_update` `tool` with `"run_command"` → `[forbiddenToolError("run_command")]`.
   - `step_update` with `subagent_info` → `[forbiddenToolError("subagent")]`.
   - `result` `SUCCESS` after deltas → emits only `usage` (does not re-emit `response`).
   - `result` `SUCCESS` with no prior deltas → emits `text` (`result.response`), `text_end`, and `usage`.
   - `result` `ERROR` with `"authentication required"` → emits `{ type: "error", message: "authentication required", code: "auth" }`.

- [ ] **Step 2: Run test to verify it fails**

Run (from `web/`): `npx vitest run tests/lib/agent/adapters/gemini.test.ts`
Expected: FAIL (module `@/lib/agent/adapters/gemini` not found).

- [ ] **Step 3: Implement the pure helpers in `web/src/lib/agent/adapters/gemini.ts`**

Implement the exact exported functions and types listed in **Interfaces** above. Keep all functions pure and side-effect-free.

- [ ] **Step 4: Run test to verify it passes**

Run (from `web/`): `npx vitest run tests/lib/agent/adapters/gemini.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web/src/lib/agent/adapters/gemini.ts web/tests/lib/agent/adapters/gemini.test.ts
git commit -m "feat(agent): add gemini adapter config builders and stream-json mapper"
```

---

### Task 3: Gemini Adapter Runtime (`createGeminiAdapter`)

**Files:**
- Modify: `web/src/lib/agent/adapters/gemini.ts`
- Modify: `web/tests/lib/agent/adapters/gemini.test.ts`

**Interfaces:**
- Consumes: pure helpers from Task 2, `ProcessTracker` from `@/lib/agent/process-tracker`
- Produces:
  - `export interface GeminiAdapterDeps { spawn?: typeof spawn; env?: Record<string, string | undefined> }`
  - `export function createGeminiAdapter(deps?: GeminiAdapterDeps): EngineAdapter`
  - `export const geminiAdapter: EngineAdapter`

- [ ] **Step 1: Write failing runtime tests in `web/tests/lib/agent/adapters/gemini.test.ts`**

Using a fake `ChildProcess` (`EventEmitter` + `PassThrough` streams for `stdin`/`stdout`/`stderr`, `kill: vi.fn()`), add tests asserting:
1. **Happy path + chunked CRLF NDJSON + non-JSON noise + cleanup:**
   - Writes `<cwd>/.agents/mcp_config.json` and `<cwd>/agy-settings.json` before spawning.
   - Writes `{"event":"user","message":{"content":"<prompt>"}}\n` to `stdin` and ends `stdin`.
   - Tracks the child via `input.processes.track(child)`.
   - Handles a `stdout` `step_update` JSON line split across two `data` chunks, a `\r\n`-terminated `result` line, and a stray non-JSON line `"warning: something\n"` without failing.
   - Yields `session`, `text`, `text_end`, `usage` in order.
   - Deletes `<cwd>/.agents/mcp_config.json` and `<cwd>/agy-settings.json` after completion.
2. **Tripwire:** receiving a `step_update` for `run_command` yields `code: "forbidden_tool"`, calls `child.kill()`, stops reading further events, and cleans up temp files.
3. **Abort:** aborting `input.signal` calls `child.kill()`, exits cleanly without emitting `error`, and cleans up temp files.
4. **Non-zero exit with `stderr`:** exiting with code `1` and `stderr` containing `"authentication required"` (no `result` event) yields `{ type: "error", code: "auth", message: "authentication required" }` and cleans up temp files.
5. **Spawn error (`ENOENT`):** emitting `"error"` on the child yields `{ type: "error", code: "exit", ... }` without unhandled rejection and cleans up temp files.
6. **Pre-flight guards:** invalid `sessionId` yields `sessionIdError` without spawning; non-empty `images` yields an `error` event without spawning.

- [ ] **Step 2: Run test to verify it fails**

Run (from `web/`): `npx vitest run tests/lib/agent/adapters/gemini.test.ts`
Expected: FAIL (`createGeminiAdapter` not exported).

- [ ] **Step 3: Implement `createGeminiAdapter` and `geminiAdapter` in `web/src/lib/agent/adapters/gemini.ts`**

Key details:
- Create `<cwd>/.agents` (`mode: 0o700`), write `<cwd>/.agents/mcp_config.json` (`mode: 0o600`), write `<cwd>/agy-settings.json` (`mode: 0o600`).
- Spawn `input.binary` with `buildGeminiArgs(...)`, `cwd: input.cwd`, `env: geminiEnv(...)`, `stdio: ["pipe", "pipe", "pipe"]`, `windowsHide: true`, and register with `input.processes?.track(child)`.
- Attach an `error` listener on `child.stdin` (no-op) to prevent EPIPE crashes if the CLI exits early; write the single NDJSON user message and call `child.stdin.end()`.
- Buffer `stderr` up to 4096 bytes (keeping the tail).
- Read `stdout` with a line buffer splitting on `/\r?\n/`, flushing any trailing fragment on EOF, skipping empty or non-JSON lines (`try { JSON.parse(line) } catch { continue }`).
- On `forbidden_tool` or `input.signal` abort: call `child.kill()` and break out of the read loop.
- Await child close/error; if not aborted, not tripped, not `state.errored`, and exit code !== 0, yield `{ type: "error", message, code }` using `stderr` (or `CLI exited with code <code>`).
- In `finally`: remove `input.signal` listener, kill child if still running, and `fs.rm` both `<cwd>/.agents/mcp_config.json` and `<cwd>/agy-settings.json` (best-effort `.catch(() => {})`).

- [ ] **Step 4: Run test to verify it passes**

Run (from `web/`): `npx vitest run tests/lib/agent/adapters/gemini.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web/src/lib/agent/adapters/gemini.ts web/tests/lib/agent/adapters/gemini.test.ts
git commit -m "feat(agent): implement geminiAdapter runtime with stream-json and tripwire"
```

---

### Task 4: Runner, Run Route, Chat History & Availability Hook Wiring

**Files:**
- Modify: `web/src/lib/agent/runner.ts:93-123`
- Modify: `web/src/app/api/v/[vault]/agent/run/route.ts:1-5,100-105`
- Modify: `web/src/lib/agent/chat-history.ts:1-5,75-85`
- Modify: `web/src/components/agent/use-agent-availability.ts:1-35`
- Test: `web/tests/lib/agent/runner.test.ts`, `web/tests/lib/agent/chat-history.test.ts`

**Interfaces:**
- Consumes: `isEngineId`, `EngineInfo.supportsImages` (Task 1), `geminiAdapter` (Task 3)
- Produces:
  - `parseRunRequest` returns `{ ok: false, error: "images_not_supported", detail: "${engine.label} does not support image attachments." }` when `engine.supportsImages === false` and any attachment has `kind === "image"`.
  - `createRunPostHandler` default `adapters` includes `gemini: geminiAdapter`.
  - `chat-history` and `use-agent-availability` accept `"gemini"` via `isEngineId`.

- [ ] **Step 1: Write failing tests in `web/tests/lib/agent/runner.test.ts` and `web/tests/lib/agent/chat-history.test.ts`**

1. In `runner.test.ts`:
   - `parseRunRequest` with a `gemini` engine (`supportsImages: false`) and a PNG image attachment returns `{ ok: false, error: "images_not_supported", detail: "Gemini does not support image attachments." }`.
   - `parseRunRequest` with the same `gemini` engine and a `.md` text attachment returns `{ ok: true, ... }`.
2. In `chat-history.test.ts`:
   - Saving and reading back a session with `engine: "gemini"` preserves `engine: "gemini"`.

- [ ] **Step 2: Run tests to verify they fail**

Run (from `web/`): `npx vitest run tests/lib/agent/runner.test.ts tests/lib/agent/chat-history.test.ts`
Expected: FAIL (`images_not_supported` not returned; `chat-history` resets `engine` to `null`).

- [ ] **Step 3: Wire `runner.ts`, `run/route.ts`, `chat-history.ts`, and `use-agent-availability.ts`**

- `runner.ts`: in `parseRunRequest`, after `validateAttachments`, check `if (engine.supportsImages === false && validated.attachments.some((a) => a.kind === "image")) return { ok: false, error: "images_not_supported", detail: `${engine.label} does not support image attachments.` };`.
- `run/route.ts`: import `geminiAdapter` from `@/lib/agent/adapters/gemini` and add `gemini: geminiAdapter` to default `adapters`.
- `chat-history.ts`: import `isEngineId` from `@/lib/agent/engines` and replace `v.engine === "claude" || v.engine === "codex" ? v.engine : null` with `isEngineId(v.engine) ? v.engine : null`.
- `use-agent-availability.ts`: import `isEngineId` from `@/lib/agent/engines` and replace `(e.id === "claude" || e.id === "codex")` with `isEngineId(e.id)` (and accept optional boolean `e.supportsImages`).

- [ ] **Step 4: Run tests to verify they pass**

Run (from `web/`): `npx vitest run tests/lib/agent/runner.test.ts tests/lib/agent/chat-history.test.ts tests/app/api/v/vault/agent/run/route.test.ts` (adjust route test path if named differently; run `npx vitest run tests/lib/agent/` + route tests).
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web/src/lib/agent/runner.ts web/src/app/api/v/[vault]/agent/run/route.ts web/src/lib/agent/chat-history.ts web/src/components/agent/use-agent-availability.ts web/tests/lib/agent/runner.test.ts web/tests/lib/agent/chat-history.test.ts
git commit -m "feat(agent): wire gemini adapter into runner, route, history, and availability"
```

---

### Task 5: UI Image Attachment Guard & Smoke Script

**Files:**
- Modify: `web/src/lib/agent/attachment-client.ts:40-82`
- Modify: `web/src/components/agent/chat-input.tsx:20-115`
- Modify: `web/src/components/agent/chat-panel.tsx` (pass `supportsImages` to `ChatInput`)
- Modify: `web/scripts/agent-smoke.ts:55-63`
- Test: `web/tests/lib/agent/attachment-client.test.ts`, `web/tests/components/agent/chat-input.test.tsx`

**Interfaces:**
- Consumes: `EngineInfo.supportsImages` from `useAgentAvailability` (Task 1 & 4)
- Produces:
  - `checkFiles(current: PendingAttachment[], incoming: File[], opts?: { allowImages?: boolean }): { accepted: PendingAttachment[]; errors: string[] }`
  - `ChatInputProps.supportsImages?: boolean` (default `true`)

- [ ] **Step 1: Write failing tests in `attachment-client.test.ts` and `chat-input.test.tsx`**

1. In `attachment-client.test.ts`:
   - `checkFiles([], [pngFile], { allowImages: false })` returns `accepted: []` and `errors: ["photo.png: this engine does not support image attachments."]`.
   - `checkFiles([], [mdFile], { allowImages: false })` accepts the `.md` file.
2. In `chat-input.test.tsx` (`// @vitest-environment jsdom`):
   - When `supportsImages={false}`, `<input type="file">` has `accept=".md,.txt,.csv,.json"` (no `image/*`).
   - Dropping/selecting an image while `supportsImages={false}` shows the inline error and does not add the chip.
   - Switching `supportsImages` from `true` to `false` while an image chip is already queued keeps the chip visible, and submitting shows `"Remove image attachments or switch engine to send."` without calling `onSend`.

- [ ] **Step 2: Run tests to verify they fail**

Run (from `web/`): `npx vitest run tests/lib/agent/attachment-client.test.ts tests/components/agent/chat-input.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement UI guard and smoke-script model preference**

- `attachment-client.ts`: add `opts: { allowImages?: boolean } = {}` to `checkFiles`; when `opts.allowImages === false && kind === "image"`, push `${file.name}: this engine does not support image attachments.` and `continue`.
- `chat-input.tsx`:
  - Split `ACCEPT_TEXT = ".md,.txt,.csv,.json"` and `ACCEPT_ALL = ".md,.txt,.csv,.json,image/png,image/jpeg,image/webp"`.
  - Add `supportsImages = true` to `ChatInputProps`.
  - Use `accept={supportsImages ? ACCEPT_ALL : ACCEPT_TEXT}` on `<input type="file">`.
  - Pass `{ allowImages: supportsImages }` to `checkFiles` in `addFiles`.
  - In `submit()`, if `!supportsImages && attachments.some((a) => a.kind === "image")`, call `setError("Remove image attachments or switch engine to send.")` and return without calling `onSend`.
- `chat-panel.tsx`: compute `const supportsImages = engines.find((e) => e.id === engine)?.supportsImages ?? true;` and pass `supportsImages={supportsImages}` to `<ChatInput />`.
- `scripts/agent-smoke.ts`: in `pickModel`, prefer `hydrogen` (`m.label === "hydrogen" || m.id.includes("hydrogen")`) when `engine.id === "gemini"`.

- [ ] **Step 4: Run full verification suite**

Run (from `web/`):
- `npm test` (all Vitest tests pass)
- `npm run lint` (0 errors)
- `npm run build` (production build succeeds)

- [ ] **Step 5: Commit**

```bash
git add web/src/lib/agent/attachment-client.ts web/src/components/agent/chat-input.tsx web/src/components/agent/chat-panel.tsx web/scripts/agent-smoke.ts web/tests/lib/agent/attachment-client.test.ts web/tests/components/agent/chat-input.test.tsx
git commit -m "feat(agent): guard image attachments by engine capability and update smoke script"
```
