import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { unstable_rethrow } from "next/navigation";
import { agentEnabled } from "@/lib/agent/config";
import { mcpHostAllowed } from "@/lib/agent/request-guards";
import { mcpProbeProof } from "@/lib/agent/mcp-ownership";
import { createVaultMcpServer } from "@/lib/agent/mcp-server";
import { runRegistry, type Run, type RunRegistry } from "@/lib/agent/run-bus";
import { isVaultNotFound, type VaultIndexLoader } from "@/lib/obsidian/vault-api";
import { getVaultIndex } from "@/lib/obsidian/vault-registry";

// Runs on the default Node.js runtime (node:crypto, fs-backed vault index). With
// cacheComponents on, route segment config (`dynamic`, `runtime`) is rejected;
// POST is never cached, and GET/DELETE read request headers (request-time).

export interface McpRouteDeps {
  registry?: RunRegistry;
  load?: VaultIndexLoader;
}

const NO_STORE = "no-store";

function withNoStore(res: Response): Response {
  const headers = new Headers(res.headers);
  headers.set("Cache-Control", NO_STORE);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

function jsonRpcError(status: number, code: number, message: string, extra?: Record<string, string>): Response {
  return new Response(JSON.stringify({ jsonrpc: "2.0", error: { code, message }, id: null }), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": NO_STORE, ...extra },
  });
}

const notFound = () =>
  new Response(JSON.stringify({ error: "Not found" }), {
    status: 404,
    headers: { "Content-Type": "application/json", "Cache-Control": NO_STORE },
  });

const unauthorized = () =>
  jsonRpcError(401, -32001, "Unauthorized", { "WWW-Authenticate": 'Bearer realm="vault-agent"' });

/** The run that owns the request's bearer token, or null. */
function authenticate(req: Request, registry: RunRegistry): Run | null {
  const m = /^Bearer\s+(\S+)\s*$/i.exec(req.headers.get("authorization") ?? "");
  if (!m) return null;
  const run = registry.byToken(m[1]);
  if (!run || run.abort.signal.aborted) return null;
  return run;
}

/**
 * POST handler: a fresh stateless MCP server + transport per request, bound to
 * the run resolved from `Authorization: Bearer <run token>`.
 */
export function createMcpPostHandler(deps: McpRouteDeps = {}): (req: Request) => Promise<Response> {
  const registry = deps.registry ?? runRegistry;
  const load = deps.load ?? getVaultIndex;
  return async function POST(req: Request): Promise<Response> {
    if (!agentEnabled()) return notFound();
    if (!mcpHostAllowed(req)) return jsonRpcError(403, -32003, "Forbidden host");
    const run = authenticate(req, registry);
    if (!run) return unauthorized();
    try {
      let index;
      try {
        index = await load(run.vault);
      } catch (error) {
        if (isVaultNotFound(error)) return jsonRpcError(404, -32002, "Vault not found");
        throw error;
      }
      const server = createVaultMcpServer(run, index, registry);
      const transport = new WebStandardStreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      await server.connect(transport);
      try {
        return withNoStore(await transport.handleRequest(req));
      } finally {
        // JSON response mode: the body is fully built before handleRequest resolves.
        void server.close();
      }
    } catch (error) {
      unstable_rethrow(error);
      console.error("[agent/mcp] request failed", error);
      return jsonRpcError(500, -32603, "Internal error");
    }
  };
}

/** GET `?probe=<nonce>` proves ownership of the callback URL (no bearer); other GETs and DELETE are 405. */
export function createMcpGetHandler(deps: McpRouteDeps = {}): (req: Request) => Promise<Response> {
  const notAllowed = createMcpMethodNotAllowedHandler(deps);
  return async function GET(req: Request): Promise<Response> {
    const probe = new URL(req.url).searchParams.get("probe");
    if (probe === null) return notAllowed(req);
    if (!agentEnabled()) return notFound();
    if (!mcpHostAllowed(req)) return jsonRpcError(403, -32003, "Forbidden host");
    if (!/^[0-9a-f]{32}$/.test(probe)) return jsonRpcError(400, -32600, "Invalid probe");
    return new Response(JSON.stringify({ proof: mcpProbeProof(probe) }), {
      status: 200,
      headers: { "Content-Type": "application/json", "Cache-Control": NO_STORE },
    });
  };
}

/** GET (standalone SSE) and DELETE (session end) do not apply to a stateless server. */
export function createMcpMethodNotAllowedHandler(deps: McpRouteDeps = {}): (req: Request) => Promise<Response> {
  const registry = deps.registry ?? runRegistry;
  return async function handler(req: Request): Promise<Response> {
    if (!agentEnabled()) return notFound();
    if (!authenticate(req, registry)) return unauthorized();
    return jsonRpcError(405, -32000, "Method not allowed", { Allow: "POST" });
  };
}

export const POST = createMcpPostHandler();
export const GET = createMcpGetHandler();
export const DELETE = createMcpMethodNotAllowedHandler();
