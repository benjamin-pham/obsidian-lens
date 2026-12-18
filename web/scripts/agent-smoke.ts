/**
 * Vault Agent Chat smoke test: sends one real question through every available
 * CLI engine of a running dev server and checks the AG-UI event stream.
 *
 *   AGENT_ENABLED=1 npm run dev          # in another shell
 *   npm run agent:smoke                  # node --experimental-strip-types
 *
 * Base URL: AGENT_SMOKE_BASE_URL, else AGENT_MCP_BASE_URL, else
 * http://127.0.0.1:${PORT ?? 3000}. Vault: AGENT_SMOKE_VAULT (default "demo").
 * Self-contained on purpose: plain Node runs it, so no `@/` alias, no imports.
 * Exit code 1 when any available engine fails (unavailable engines are reported
 * but do not fail the run).
 */

interface ModelOption {
  id: string;
  label: string;
}
interface EngineInfo {
  id: string;
  label: string;
  available: boolean;
  reason?: string;
  models: ModelOption[];
}
interface SmokeEvent {
  type: string;
  toolCallName?: string;
  name?: string;
  value?: unknown;
  delta?: string;
  message?: string;
  result?: { stats?: Record<string, unknown> };
}
interface EngineResult {
  engine: string;
  model: string;
  status: "PASS" | "FAIL" | "unavailable";
  detail: string;
  stats?: Record<string, unknown>;
  seconds?: number;
}

const QUESTION = "Vault này nói gì về graph view? Mở note liên quan nhất.";
const RUN_TIMEOUT_MS = 200_000;

const env = process.env;
const BASE_URL = (
  env.AGENT_SMOKE_BASE_URL ||
  env.AGENT_MCP_BASE_URL ||
  `http://127.0.0.1:${env.PORT ?? 3000}`
).replace(/\/+$/, "");
const VAULT = env.AGENT_SMOKE_VAULT || "demo";

/** Cheapest model: Claude's "haiku", Gemini's "hydrogen", otherwise the engine's first model. */
function pickModel(engine: EngineInfo): ModelOption | undefined {
  if (engine.id === "claude") {
    const haiku = engine.models.find((m) => m.label === "haiku" || m.id.includes("haiku"));
    if (haiku) return haiku;
  }
  if (engine.id === "gemini") {
    const hydrogen = engine.models.find((m) => m.label === "hydrogen" || m.id.includes("hydrogen"));
    if (hydrogen) return hydrogen;
  }
  return engine.models[0];
}

/** Yields parsed `data: <json>` SSE payloads from a fetch body. */
async function* readSse(body: ReadableStream<Uint8Array>): AsyncGenerator<SmokeEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (value) buffer += decoder.decode(value, { stream: true });
    let sep = buffer.indexOf("\n\n");
    while (sep !== -1) {
      const frame = buffer.slice(0, sep);
      buffer = buffer.slice(sep + 2);
      const data = frame
        .split("\n")
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).trimStart())
        .join("\n");
      if (data) yield JSON.parse(data) as SmokeEvent;
      sep = buffer.indexOf("\n\n");
    }
    if (done) return;
  }
}

async function runEngine(engine: EngineInfo): Promise<EngineResult> {
  const model = pickModel(engine);
  if (!engine.available || !model) {
    return {
      engine: engine.id,
      model: model?.id ?? "-",
      status: "unavailable",
      detail: engine.reason ?? "no model",
    };
  }
  const started = Date.now();
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  const timeout = AbortSignal.timeout(RUN_TIMEOUT_MS);
  const fail = (detail: string, stats?: Record<string, unknown>): EngineResult => ({
    engine: engine.id,
    model: model.id,
    status: "FAIL",
    detail,
    stats,
    seconds: (Date.now() - started) / 1000,
  });

  let res: Response;
  try {
    res = await fetch(`${BASE_URL}/api/v/${encodeURIComponent(VAULT)}/agent/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
      body: JSON.stringify({
        engine: engine.id,
        model: model.id,
        message: QUESTION,
        runId: `smoke-run-${engine.id}-${id}`,
        threadId: `smoke-thread-${engine.id}-${id}`,
      }),
      signal: timeout,
    });
  } catch (error) {
    return fail(`request failed: ${(error as Error).message}`);
  }
  if (!res.ok || !res.body) {
    return fail(`HTTP ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`);
  }

  const tools: string[] = [];
  let searchVault = 0;
  let openNote: unknown;
  let text = "";
  let finished = false;
  let stats: Record<string, unknown> | undefined;
  let runError: string | undefined;
  try {
    for await (const ev of readSse(res.body)) {
      if (ev.type === "TOOL_CALL_START" && ev.toolCallName) {
        tools.push(ev.toolCallName);
        if (ev.toolCallName === "search_vault" || ev.toolCallName.endsWith("__search_vault")) searchVault++;
      } else if (ev.type === "CUSTOM" && ev.name === "open_note") {
        openNote ??= ev.value;
      } else if (ev.type === "TEXT_MESSAGE_CONTENT" && typeof ev.delta === "string") {
        text += ev.delta;
      } else if (ev.type === "RUN_FINISHED") {
        finished = true;
        stats = ev.result?.stats;
      } else if (ev.type === "RUN_ERROR") {
        runError = ev.message ?? "unknown error";
      }
    }
  } catch (error) {
    return fail(`stream failed: ${(error as Error).message}`, stats);
  }

  const problems: string[] = [];
  if (runError) problems.push(`RUN_ERROR: ${runError}`);
  if (searchVault === 0) problems.push(`no search_vault call (tools: ${tools.join(", ") || "none"})`);
  if (openNote === undefined) problems.push("no CUSTOM open_note");
  if (!text.trim()) problems.push("empty assistant text");
  if (!finished) problems.push("no RUN_FINISHED");
  if (problems.length) return fail(problems.join("; "), stats);

  const opened = (openNote as { slug?: string } | null)?.slug ?? "?";
  return {
    engine: engine.id,
    model: model.id,
    status: "PASS",
    detail: `tools=[${tools.join(", ")}] opened=${opened} answerChars=${text.length}`,
    stats,
    seconds: (Date.now() - started) / 1000,
  };
}

async function main(): Promise<number> {
  console.log(`agent:smoke → ${BASE_URL} (vault "${VAULT}")`);
  let engines: EngineInfo[];
  try {
    const res = await fetch(`${BASE_URL}/api/agent/engines`, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) {
      console.error(`GET /api/agent/engines → HTTP ${res.status} (is AGENT_ENABLED=1 set on the server?)`);
      return 1;
    }
    engines = ((await res.json()) as { engines: EngineInfo[] }).engines;
  } catch (error) {
    console.error(`cannot reach ${BASE_URL}: ${(error as Error).message}`);
    return 1;
  }

  const results: EngineResult[] = [];
  for (const engine of engines) {
    console.log(`\n[${engine.id}] running…`);
    const r = await runEngine(engine);
    results.push(r);
    const secs = r.seconds !== undefined ? ` ${r.seconds.toFixed(1)}s` : "";
    console.log(`[${r.engine}] ${r.status} model=${r.model}${secs} — ${r.detail}`);
    if (r.stats) console.log(`[${r.engine}] stats ${JSON.stringify(r.stats)}`);
  }

  const ran = results.filter((r) => r.status !== "unavailable");
  const failed = results.filter((r) => r.status === "FAIL");
  console.log(`\nsummary: ${results.map((r) => `${r.engine}=${r.status}`).join(" ")}`);
  if (ran.length === 0) {
    console.error("no engine available");
    return 1;
  }
  return failed.length ? 1 : 0;
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(error);
    process.exit(1);
  }
);
