import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { mcpBaseUrl } from "@/lib/agent/config";

const FAIL_TTL_MS = 60_000;
const PROBE_TIMEOUT_MS = 2000;

// Survives HMR so a probe issued before a reload still verifies.
const g = globalThis as unknown as { __vaultAgentMcpKey?: Buffer };
const key: Buffer = (g.__vaultAgentMcpKey ??= randomBytes(32));

/** HMAC-SHA256 hex of the nonce under this process's private key. */
export function mcpProbeProof(nonce: string): string {
  return createHmac("sha256", key).update(nonce).digest("hex");
}

export type OwnershipResult = { ok: true } | { ok: false; reason: string };

export interface OwnershipDeps {
  baseUrl?: string;
  fetch?: typeof fetch;
  now?: () => number;
}

const FAIL_REASON = "MCP callback không trỏ về chính server; đặt HOSTNAME hoặc AGENT_MCP_BASE_URL";

// Only failures are cached. Success is never cached: an earlier proof says nothing about
// who owns the callback port now. Note the HTTP probe cannot stop a co-tenant that actively
// relays each probe to this server (see README); binding a specific address needs HOSTNAME
// or AGENT_MCP_BASE_URL.
let failedAt: number | null = null;

export function __resetMcpOwnershipForTest(): void {
  failedAt = null;
}

/**
 * Confirms the MCP callback URL reaches this very server before any bearer token is sent.
 * Probes on every call; a failure is cached for 60 s.
 */
export async function ensureMcpOwnership(deps: OwnershipDeps = {}): Promise<OwnershipResult> {
  const now = (deps.now ?? Date.now)();
  if (failedAt !== null && now - failedAt < FAIL_TTL_MS) return { ok: false, reason: FAIL_REASON };
  const doFetch = deps.fetch ?? fetch;
  const nonce = randomBytes(16).toString("hex");
  let ok = false;
  try {
    const res = await doFetch(`${deps.baseUrl ?? mcpBaseUrl()}/api/agent/mcp?probe=${nonce}`, {
      method: "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    if (res.status === 200) {
      const body = (await res.json()) as { proof?: unknown };
      if (typeof body.proof === "string") {
        const got = Buffer.from(body.proof);
        const want = Buffer.from(mcpProbeProof(nonce));
        ok = got.length === want.length && timingSafeEqual(got, want);
      }
    }
  } catch {
    ok = false;
  }
  if (ok) {
    failedAt = null;
    return { ok: true };
  }
  failedAt = now;
  return { ok: false, reason: FAIL_REASON };
}
