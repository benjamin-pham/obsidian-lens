import { connection } from "next/server";
import { agentEnabled } from "@/lib/agent/config";
import { listEngines, toPublicEngine, type EngineDeps } from "@/lib/agent/engines";

// Runs on the default Node.js runtime (fs/child_process). With cacheComponents on,
// route segment config (`dynamic`, `runtime`) is rejected, so dynamic rendering is
// requested via `await connection()`.

const HEADERS = { "Content-Type": "application/json", "Cache-Control": "no-store" };

export function createEnginesHandler(deps: EngineDeps = {}): () => Promise<Response> {
  return async function GET(): Promise<Response> {
    // Must come first: this handler reads PATH/env at runtime and reads no
    // request data, so without it Next would prerender it at build time.
    await connection();
    if (!agentEnabled()) return new Response(JSON.stringify({ error: "Not found" }), { status: 404, headers: HEADERS });
    return new Response(JSON.stringify({ engines: listEngines(deps).map(toPublicEngine) }), { status: 200, headers: HEADERS });
  };
}

export const GET = createEnginesHandler();
