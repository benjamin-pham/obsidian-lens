import { unstable_rethrow } from "next/navigation";
import { codexAdapter } from "@/lib/agent/adapters/codex";
import { claudeAdapter } from "@/lib/agent/adapters/claude";
import { geminiAdapter } from "@/lib/agent/adapters/gemini";
import type { EngineAdapter } from "@/lib/agent/adapters/types";
import { encodeSse, type AgUiEvent } from "@/lib/agent/ag-ui";
import { agentEnabled } from "@/lib/agent/config";
import { listEngines, type EngineId, type EngineInfo } from "@/lib/agent/engines";
import { BusyError, runRegistry, type RunRegistry } from "@/lib/agent/run-bus";
import {
  BodyTooLargeError,
  isJsonContentType,
  jsonResponse as json,
  originAllowed,
  readCappedText,
} from "@/lib/agent/request-guards";
import { buildMentionBlock, parseMentions, resolveMentions } from "@/lib/agent/mention-resolve";
import type { VaultIndex } from "@/lib/obsidian/types";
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

/** Upper bound on JSON bytes, including base64 attachments. */
export const MAX_BODY_BYTES = 17 * 1024 * 1024;

const SSE_HEADERS = {
  "Content-Type": "text/event-stream",
  "Cache-Control": "no-store",
  "X-Accel-Buffering": "no",
};

/**
 * Streams `events` as SSE; `onCancel` runs when the client stops reading.
 * When `released` resolves (run slot freed: completion, timeout or abort) the
 * stream closes at once, without waiting for a pending `next()`.
 */
export function sseStream(
  events: AsyncIterable<AgUiEvent>,
  onCancel: () => void,
  released?: Promise<void>
): ReadableStream<Uint8Array> {
  const it = events[Symbol.asyncIterator]();
  const encoder = new TextEncoder();
  let closed = false;
  const close = (controller: ReadableStreamDefaultController<Uint8Array>) => {
    if (closed) return;
    closed = true;
    try {
      controller.close();
    } catch {
      // Already closed or cancelled.
    }
  };
  return new ReadableStream<Uint8Array>({
    start(controller) {
      void released?.then(() => close(controller));
    },
    async pull(controller) {
      try {
        const { value, done } = await it.next();
        if (closed) return;
        if (done) close(controller);
        else controller.enqueue(encoder.encode(encodeSse(value)));
      } catch (error) {
        if (closed) return;
        console.error("[agent/run] stream failed", error);
        onCancel();
        close(controller);
      }
    },
    async cancel() {
      closed = true;
      onCancel();
      await it.return?.();
    },
  });
}

export function createRunPostHandler(
  deps: Partial<RunRouteDeps> = {}
): (req: Request, ctx: RunContext) => Promise<Response> {
  const registry = deps.registry ?? runRegistry;
  const adapters = deps.adapters ?? { claude: claudeAdapter, codex: codexAdapter, gemini: geminiAdapter };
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
      let index: VaultIndex;
      try {
        index = await load(vault);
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
      if (!parsed.ok) return json(400, {
        error: parsed.error,
        ...(parsed.detail !== undefined ? { detail: parsed.detail } : {}),
      });
      const mentionBlock = buildMentionBlock(resolveMentions(parseMentions(parsed.req.message), index));

      // Aborted on client disconnect (request signal) or when the stream is cancelled.
      const disconnect = new AbortController();
      const onCancel = () => disconnect.abort();
      let events: ReturnType<typeof runAgent>;
      try {
        events = runAgent(
          { ...parsed.req, mentionBlock, vault },
          { registry, adapters, engines: engineList, timeoutMs: deps.timeoutMs, signal: disconnect.signal }
        );
      } catch (error) {
        if (error instanceof BusyError) return json(429, { error: "busy" });
        throw error;
      }
      if (req.signal.aborted) onCancel();
      else req.signal.addEventListener("abort", onCancel, { once: true });

      return new Response(sseStream(events, onCancel, events.released), { status: 200, headers: SSE_HEADERS });
    } catch (error) {
      unstable_rethrow(error);
      console.error("[agent/run] request failed", error);
      return json(500, { error: "Internal Server Error" });
    }
  };
}

export const POST = createRunPostHandler();
