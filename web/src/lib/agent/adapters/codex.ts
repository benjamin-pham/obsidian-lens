import { readFileSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Codex, type CodexOptions, type ThreadOptions } from "@openai/codex-sdk";
import { UnsafeDirError, ensurePrivateDir, planPath, privateDirPlan, type PrivateDirPlan } from "@/lib/agent/adapters/safe-dir";
import { parseTomlLite, type TomlTable } from "@/lib/agent/adapters/toml-lite";
import {
  MCP_SERVER_NAME,
  VAULT_TOOL_NAMES,
  classifyError,
  forbiddenToolError,
  isRecord,
  num,
  sessionIdError,
  thrownError,
  trimErrorMessage,
  type AdapterEvent,
  type EngineAdapter,
  type EngineRunInput,
} from "@/lib/agent/adapters/types";

/** Env var names the isolated Codex process reads its secrets from (never argv, never disk). */
export const PROVIDER_AUTHZ_ENV = "VAULT_AGENT_PROVIDER_AUTHZ";
export const MCP_TOKEN_ENV = "VAULT_MCP_TOKEN";

/** Provider settings copied from the user's Codex config. `authorization` is a secret. */
export interface CodexUserConfig {
  providerId: string;
  name: string;
  baseUrl: string;
  wireApi?: string;
  /** Full `Authorization` header value, e.g. "Bearer …". Passed only via env. */
  authorization: string;
}

export type CodexUserConfigResult = { ok: true; config: CodexUserConfig } | { ok: false; reason: string };

function userCodexHome(env: Record<string, string | undefined>): string {
  return env.CODEX_HOME || path.join(env.HOME || os.homedir(), ".codex");
}

/**
 * Extracts the active provider from the text of a Codex `config.toml`.
 * `AGENT_CODEX_PROVIDER_AUTHORIZATION` (env) overrides the header value found
 * in the file. Never logs or returns the secret in `reason`.
 */
export function parseCodexUserConfig(
  tomlText: string,
  env: Record<string, string | undefined> = {},
): CodexUserConfigResult {
  let doc: TomlTable;
  try {
    doc = parseTomlLite(tomlText);
  } catch {
    return { ok: false, reason: "Codex config.toml could not be parsed" };
  }
  const providerId = typeof doc.model_provider === "string" ? doc.model_provider : "";
  if (!providerId) return { ok: false, reason: "Codex config.toml is missing model_provider" };
  const providers = isRecord(doc.model_providers) ? doc.model_providers : {};
  const p = providers[providerId];
  if (!isRecord(p)) return { ok: false, reason: `Codex config.toml is missing [model_providers.${providerId}]` };
  const baseUrl = typeof p.base_url === "string" ? p.base_url : "";
  if (!baseUrl) return { ok: false, reason: `Provider ${providerId} is missing base_url` };
  const headers = isRecord(p.http_headers) ? p.http_headers : {};
  const headerKey = Object.keys(headers).find((k) => k.toLowerCase() === "authorization");
  const fromFile = headerKey && typeof headers[headerKey] === "string" ? (headers[headerKey] as string) : "";
  const authorization = env.AGENT_CODEX_PROVIDER_AUTHORIZATION || fromFile;
  if (!authorization) return { ok: false, reason: `Provider ${providerId} is missing the Authorization header` };
  return {
    ok: true,
    config: {
      providerId,
      name: typeof p.name === "string" ? p.name : providerId,
      baseUrl,
      wireApi: typeof p.wire_api === "string" ? p.wire_api : undefined,
      authorization,
    },
  };
}

/** Reads the user's Codex provider at run time (`$CODEX_HOME/config.toml` or `~/.codex/config.toml`). */
export function readCodexUserConfig(
  env: Record<string, string | undefined> = process.env,
  readFile: (file: string) => string = (f) => readFileSync(f, "utf8"),
): CodexUserConfigResult {
  const file = env.AGENT_CODEX_CONFIG || path.join(userCodexHome(env), "config.toml");
  let text: string;
  try {
    text = readFile(file);
  } catch {
    return { ok: false, reason: "Could not read Codex config.toml" };
  }
  return parseCodexUserConfig(text, env);
}

/**
 * App-owned CODEX_HOME. Nothing from `~/.codex` (MCP servers, AGENTS.md,
 * hooks, skills, plugins) is loaded. Must stay stable across runs: thread
 * sessions for `resumeThread(id)` live in `$CODEX_HOME/sessions`.
 */
export function isolatedCodexHomePlan(env: Record<string, string | undefined> = process.env): PrivateDirPlan {
  return privateDirPlan(env.AGENT_CODEX_HOME, ["vault-agent", "codex-home"], env);
}

export function isolatedCodexHome(env: Record<string, string | undefined> = process.env): string {
  return planPath(isolatedCodexHomePlan(env));
}

/** Files Codex would load from CODEX_HOME; their presence means someone planted config. */
export const CODEX_HOME_FORBIDDEN = ["config.toml", "AGENTS.md", "AGENTS.override.md", "hooks.json"];

/**
 * Builds the isolated Codex options verified in spike 1.
 *
 * Secrets (provider Authorization, MCP bearer) go only into `env` and are
 * referenced by name from the config; they never reach argv or disk.
 *
 * NOTE: the tool inventory was verified against codex-cli 0.164.0 and
 * re-verified on 0.175.0 (see CODEX_CLI_VERSIONS in engines.ts) (no shell
 * tool; residual `functions.exec` code mode, `apply_patch` blocked by the
 * read-only sandbox, `collaboration.*`). Re-check the inventory (ask the model
 * to list its tools, probe `ls /`) whenever the codex binary or
 * `@openai/codex-sdk` is upgraded: new built-in tools may need new
 * `features.*` switches.
 */
export function buildCodexConfig(
  input: EngineRunInput,
  user: CodexUserConfig,
  opts: { codexHome: string; env?: Record<string, string | undefined> },
): { codexOptions: CodexOptions; threadOptions: ThreadOptions } {
  const base = opts.env ?? process.env;
  const env: Record<string, string> = {
    // Replaces process.env entirely.
    PATH: base.PATH ?? "",
    HOME: base.HOME ?? os.homedir(),
    CODEX_HOME: opts.codexHome,
    [PROVIDER_AUTHZ_ENV]: user.authorization,
    [MCP_TOKEN_ENV]: input.mcp.token,
  };
  const provider: Record<string, string | boolean | Record<string, string>> = {
    name: user.name,
    base_url: user.baseUrl,
    requires_openai_auth: false,
    env_http_headers: { Authorization: PROVIDER_AUTHZ_ENV },
  };
  if (user.wireApi) provider.wire_api = user.wireApi;

  return {
    codexOptions: {
      codexPathOverride: input.binary,
      env,
      config: {
        model_provider: user.providerId,
        model_providers: { [user.providerId]: provider },
        features: {
          shell_tool: false, // removes the shell tool
          unified_exec: false, // removes exec_command / write_stdin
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
          [MCP_SERVER_NAME]: {
            url: input.mcp.url,
            bearer_token_env_var: MCP_TOKEN_ENV,
            // Required with approval "never": MCP calls otherwise fail with
            // "MCP tool call requires approval".
            default_tools_approval_mode: "approve",
            enabled_tools: [...VAULT_TOOL_NAMES],
          },
        },
        history: { persistence: "none" },
      },
    },
    threadOptions: {
      model: input.model,
      sandboxMode: "read-only",
      approvalPolicy: "never",
      workingDirectory: input.cwd,
      skipGitRepoCheck: true,
      modelReasoningEffort: "low",
      webSearchMode: "disabled",
      networkAccessEnabled: false,
    },
  };
}

/** Codex has no per-turn system prompt option: prepend it to the first turn only. */
export function buildCodexPrompt(input: Pick<EngineRunInput, "prompt" | "systemPrompt" | "sessionId">): string {
  if (input.sessionId || !input.systemPrompt) return input.prompt;
  return `${input.systemPrompt}\n\n---\n\n${input.prompt}`;
}

/**
 * Maps one `ThreadEvent` to adapter events. Pure. MCP tool call items map to
 * nothing: the MCP route owns tool events. Non-fatal `error` items (e.g.
 * "ignoring unrecognized configuration setting") and "Reconnecting…" `error`
 * events are ignored; fatal errors arrive as `error` + `turn.failed` (the
 * adapter reports only the first).
 */
/**
 * Thread item types that mean Codex ran a built-in tool it must not have
 * (shell, file edit, web search). The isolated config disables them; seeing
 * one means a CLI upgrade or config drift re-enabled it.
 */
export const CODEX_FORBIDDEN_ITEM_TYPES = new Set(["command_execution", "file_change", "web_search"]);

export function mapCodexEvent(evt: unknown): AdapterEvent[] {
  if (!isRecord(evt)) return [];
  if (typeof evt.type === "string" && evt.type.startsWith("item.") && isRecord(evt.item)) {
    const itemType = evt.item.type;
    if (typeof itemType === "string" && CODEX_FORBIDDEN_ITEM_TYPES.has(itemType)) return [forbiddenToolError(itemType)];
  }
  switch (evt.type) {
    case "thread.started":
      return typeof evt.thread_id === "string" ? [{ type: "session", sessionId: evt.thread_id }] : [];
    case "item.completed": {
      const item = evt.item;
      if (isRecord(item) && item.type === "agent_message" && typeof item.text === "string" && item.text) {
        return [{ type: "text", delta: item.text }, { type: "text_end" }];
      }
      return [];
    }
    case "turn.completed": {
      const u = isRecord(evt.usage) ? evt.usage : {};
      return [{ type: "usage", inputTokens: num(u.input_tokens), outputTokens: num(u.output_tokens) }];
    }
    case "turn.failed": {
      const raw = isRecord(evt.error) && typeof evt.error.message === "string" ? evt.error.message : "Codex turn failed";
      const message = trimErrorMessage(raw);
      return [{ type: "error", message, code: classifyError(message) }];
    }
    case "error": {
      // Retry notices ("Reconnecting... 2/5 (…)") are not fatal (seen with codex-cli 0.164.0).
      if (typeof evt.message === "string" && /^Reconnecting\b/i.test(evt.message)) return [];
      const message = trimErrorMessage(typeof evt.message === "string" ? evt.message : "Codex error");
      return [{ type: "error", message, code: classifyError(message) }];
    }
    default:
      return [];
  }
}

const IMAGE_EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };

/** Writes user images to a private temp dir for Codex `local_image` input. Caller must remove `dir`. */
export async function writeCodexImages(
  images: EngineRunInput["images"],
): Promise<{ dir: string; paths: string[] } | null> {
  if (images.length === 0) return null;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "vault-agent-img-"));
  try {
    await fs.chmod(dir, 0o700);
    const paths: string[] = [];
    for (const [n, img] of images.entries()) {
      const file = path.join(dir, `img-${n}.${IMAGE_EXT[img.mime] ?? "png"}`);
      await fs.writeFile(file, img.data, { mode: 0o600 });
      paths.push(file);
    }
    return { dir, paths };
  } catch (err) {
    await fs.rm(dir, { recursive: true, force: true });
    throw err;
  }
}

type CodexUserInput = { type: "text"; text: string } | { type: "local_image"; path: string };

interface CodexLike {
  startThread(options?: ThreadOptions): ThreadLike;
  resumeThread(id: string, options?: ThreadOptions): ThreadLike;
}
interface ThreadLike {
  readonly id: string | null;
  runStreamed(input: string | CodexUserInput[], turnOptions?: { signal?: AbortSignal }): Promise<{ events: AsyncIterable<unknown> }>;
}

export interface CodexAdapterDeps {
  createCodex?: (options: CodexOptions) => CodexLike;
  readUserConfig?: () => CodexUserConfigResult;
  env?: Record<string, string | undefined>;
  writeImages?: (images: EngineRunInput["images"]) => Promise<{ dir: string; paths: string[] } | null>;
}

export function createCodexAdapter(deps: CodexAdapterDeps = {}): EngineAdapter {
  const createCodex = deps.createCodex ?? ((o: CodexOptions) => new Codex(o));
  const writeImages = deps.writeImages ?? writeCodexImages;
  return {
    async *run(input) {
      if (input.signal.aborted) return;
      // Checked before anything else: the SDK appends the id to argv (`codex exec resume <id>`).
      const badSession = sessionIdError(input.sessionId);
      if (badSession) {
        yield badSession;
        return;
      }
      const env = deps.env ?? process.env;
      const user = (deps.readUserConfig ?? (() => readCodexUserConfig(env)))();
      if (!user.ok) {
        yield { type: "error", message: user.reason, code: "auth" };
        return;
      }
      let sawSession = false;
      let failed = false;
      let tripped = false;
      let codexHome: string;
      try {
        codexHome = await ensurePrivateDir(isolatedCodexHomePlan(env), { forbid: CODEX_HOME_FORBIDDEN });
      } catch (err) {
        const message = err instanceof UnsafeDirError ? err.message : `Could not create CODEX_HOME: ${(err as Error).message}`;
        yield { type: "error", message, code: "exit" };
        return;
      }
      if (input.signal.aborted) return;
      let imageDir: string | undefined;
      let turnInput: string | CodexUserInput[] = buildCodexPrompt(input);
      try {
        const written = await writeImages(input.images);
        if (written) {
          imageDir = written.dir;
          turnInput = [
            { type: "text", text: turnInput },
            ...written.paths.map((p): CodexUserInput => ({ type: "local_image", path: p })),
          ];
        }
      } catch (err) {
        yield { type: "error", message: `Could not write image attachments: ${(err as Error).message}`, code: "exit" };
        return;
      }
      let thread: ThreadLike | undefined;
      // The Codex SDK (0.175) spawns its child internally and exposes neither a spawn hook nor a PID,
      // so the tracker cannot signal it. The best available bound: the run waits until this generator
      // has unwound the SDK event stream (whose `finally` kills the child; abort also kills it via the
      // spawn signal). It does not wait for the child's actual exit; the runner caps the wait at 5 s.
      let streamDone!: () => void;
      const streamUnwound = new Promise<void>((resolve) => (streamDone = resolve));
      input.processes?.trackCleanup(streamUnwound);
      try {
        if (input.signal.aborted) return;
        const { codexOptions, threadOptions } = buildCodexConfig(input, user.config, { codexHome, env });
        const codex = createCodex(codexOptions);
        thread = input.sessionId
          ? codex.resumeThread(input.sessionId, threadOptions)
          : codex.startThread(threadOptions);
        // The SDK kills the child when the signal aborts or the consumer stops iterating.
        const { events } = await thread.runStreamed(turnInput, { signal: input.signal });
        outer: for await (const evt of events) {
          for (const e of mapCodexEvent(evt)) {
            if (e.type === "error" && e.code === "forbidden_tool") {
              // Tripwire: stop consuming; leaving the loop makes the SDK kill the child.
              failed = true;
              tripped = true;
              yield e;
              break outer;
            }
            if (e.type === "session") sawSession = true;
            if (e.type === "error") {
              // A fatal `error` event is followed by `turn.failed` with the same text: report once.
              if (failed) continue;
              failed = true;
            }
            yield e;
          }
        }
        if (!sawSession && !tripped && thread.id) yield { type: "session", sessionId: thread.id };
      } catch (err) {
        if (!input.signal.aborted && !failed) yield thrownError(err);
      } finally {
        streamDone();
        if (imageDir) await fs.rm(imageDir, { recursive: true, force: true }).catch(() => {});
      }
    },
  };
}

export const codexAdapter: EngineAdapter = createCodexAdapter();
