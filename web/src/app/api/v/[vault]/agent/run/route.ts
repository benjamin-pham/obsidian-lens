import { unstable_rethrow } from "next/navigation";
import { codexAdapter } from "@/lib/agent/adapters/codex";
import { claudeAdapter } from "@/lib/agent/adapters/claude";
import type { EngineAdapter } from "@/lib/agent/adapters/types";
import { encodeSse, type AgUiEvent } from "@/lib/agent/ag-ui";
import { agentEnabled } from "@/lib/agent/config";
import { listEngines, type EngineId, type EngineInfo } from "@/lib/agent/engines";
import { BusyError, runRegistry, type RunRegistry } from "@/lib/agent/run-bus";
import { parseRunRequest, runAgent } from "@/lib/agent/runner";
import {
  isVaultNotFound,
  vaultFromRouteParam,
  vaultNotFoundResponse,
  type VaultIndexLoader,
} from "@/lib/obsidian/vault-api";
import { getVaultIndex } from "@/lib/obsidian/vault-registry";

// Runs on the default Node.js runtime (child_process, fs). With cacheComponents
// on, route segment config (`dynamic`, `runtime`) is rejected; POST handlers are
// never cached, and this one reads the request body before anything else.

export interface RunRouteDeps {
  registry: RunRegistry;
  adapters: Record<EngineId, EngineAdapter>;
  /** Engine list, or a function producing it per request (default: `listEngines()`). */
  engines: EngineInfo[] | (() => EngineInfo[]);
  load: VaultIndexLoader;
  timeoutMs: number;
}

type RunContext = { params: Promise<{ vault: string }> };

/** Upper bound on the raw body in bytes; a 4,000-char message fits with room for JSON escapes / UTF-8. */
export const MAX_BODY_BYTES = 32_768;

/**
 * `application/json` only: it is not a CORS-safelisted content type, so a
 * cross-site page cannot send it without a preflight (which we never answer).
 */
function isJsonContentType(value: string | null): boolean {
  if (!value) return false;
  return value.split(";")[0].trim().toLowerCase() === "application/json";
}

/**
 * Same-origin check: when the browser sends `Origin`, its host must match the
 * host the request was addressed to (`x-forwarded-host` behind a proxy, else
 * `Host`, else the URL). A missing Origin (non-browser client) passes.
 */
function originAllowed(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (origin === null) return true;
  let originHost: string;
  try {
    originHost = new URL(origin).host.toLowerCase();
  } catch {
    return false; // includes the opaque "null" origin
  }
  if (!originHost) return false;
  const hosts = new Set<string>();
  const fwd = req.headers.get("x-forwarded-host");
  if (fwd) hosts.add(fwd.split(",")[0].trim().toLowerCase());
  const host = req.headers.get("host");
  if (host) hosts.add(host.trim().toLowerCase());
  try {
    hosts.add(new URL(req.url).host.toLowerCase());
  } catch {
    /* relative/invalid URL: rely on headers */
  }
  return hosts.has(originHost);
}

class BodyTooLargeError extends Error {}

/** Reads the body as UTF-8, failing as soon as more than `max` bytes arrive (no full buffering). */
async function readCappedText(req: Request, max: number): Promise<string> {
  const declared = req.headers.get("content-length");
  if (declared !== null && Number(declared) > max) throw new BodyTooLargeError();
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => {});
      throw new BodyTooLargeError();
    }
    chunks.push(value);
  }
  const buf = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    buf.set(c, off);
    off += c.byteLength;
  }
  return new TextDecoder().decode(buf);
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

const SSE_HEADERS = {
  "Content-Type": "text/event-stream",
  "Cache-Control": "no-store",
  "X-Accel-Buffering": "no",
};

/** Streams `events` as SSE; `onCancel` runs when the client stops reading. */
function sseStream(events: AsyncIterable<AgUiEvent>, onCancel: () => void): ReadableStream<Uint8Array> {
  const it = events[Symbol.asyncIterator]();
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { value, done } = await it.next();
        if (done) controller.close();
        else controller.enqueue(encoder.encode(encodeSse(value)));
      } catch (error) {
        console.error("[agent/run] stream failed", error);
        onCancel();
        controller.close();
      }
    },
    async cancel() {
      onCancel();
      await it.return?.();
    },
  });
}

export function createRunPostHandler(
  deps: Partial<RunRouteDeps> = {}
): (req: Request, ctx: RunContext) => Promise<Response> {
  const registry = deps.registry ?? runRegistry;
  const adapters = deps.adapters ?? { claude: claudeAdapter, codex: codexAdapter };
  const load = deps.load ?? getVaultIndex;
  const engines = (): EngineInfo[] =>
    typeof deps.engines === "function" ? deps.engines() : (deps.engines ?? listEngines());

  return async function POST(req: Request, ctx: RunContext): Promise<Response> {
    try {
      // Read request data first (keeps the handler request-time), then the flag.
      const raw = (await ctx.params)?.vault;
      const contentType = req.headers.get("content-type");
      if (!agentEnabled()) return json(404, { error: "Not found" });

      // Cross-site protection: a no-cors `text/plain` POST from another site
      // would otherwise start CLI runs on the user's quota.
      if (!isJsonContentType(contentType)) return json(415, { error: "unsupported_media_type" });
      if (!originAllowed(req)) return json(403, { error: "forbidden_origin" });
      let text: string;
      try {
        text = await readCappedText(req, MAX_BODY_BYTES);
      } catch (error) {
        if (error instanceof BodyTooLargeError) return json(413, { error: "body_too_large" });
        throw error;
      }

      const vault = vaultFromRouteParam(raw);
      if (vault === null) return vaultNotFoundResponse();
      try {
        await load(vault);
      } catch (error) {
        if (isVaultNotFound(error)) return vaultNotFoundResponse();
        throw error;
      }

      let body: unknown;
      try {
        body = JSON.parse(text);
      } catch {
        return json(400, { error: "invalid_json" });
      }
      const engineList = engines();
      const parsed = parseRunRequest(body, engineList);
      if (!parsed.ok) return json(400, { error: parsed.error });

      // Aborted on client disconnect (request signal) or when the stream is cancelled.
      const disconnect = new AbortController();
      const onCancel = () => disconnect.abort();
      let events: AsyncIterable<AgUiEvent>;
      try {
        events = runAgent(
          { ...parsed.req, vault },
          { registry, adapters, engines: engineList, timeoutMs: deps.timeoutMs, signal: disconnect.signal }
        );
      } catch (error) {
        if (error instanceof BusyError) return json(429, { error: "busy" });
        throw error;
      }
      if (req.signal.aborted) onCancel();
      else req.signal.addEventListener("abort", onCancel, { once: true });

      return new Response(sseStream(events, onCancel), { status: 200, headers: SSE_HEADERS });
    } catch (error) {
      unstable_rethrow(error);
      console.error("[agent/run] request failed", error);
      return json(500, { error: "Internal Server Error" });
    }
  };
}

export const POST = createRunPostHandler();
