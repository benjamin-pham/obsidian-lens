// Request guards shared by the agent POST routes (run, render).
import { mcpBaseUrl } from "@/lib/agent/config";

/**
 * `application/json` only: it is not a CORS-safelisted content type, so a
 * cross-site page cannot send it without a preflight (which we never answer).
 */
export function isJsonContentType(value: string | null): boolean {
  if (!value) return false;
  return value.split(";")[0].trim().toLowerCase() === "application/json";
}

export interface HostEntry {
  host: string;
  port: string | null;
}

/** Lower-case host, one trailing dot dropped, IPv6 brackets kept; null when malformed. */
function parseHost(value: string): HostEntry | null {
  const raw = value.trim().toLowerCase();
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL("http://" + raw);
  } catch {
    return null;
  }
  if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) return null;
  const hostname = url.hostname;
  if (!raw.startsWith(hostname)) return null;
  const rest = raw.slice(hostname.length);
  if (rest !== "" && !/^:\d+$/.test(rest)) return null;
  return { host: hostname.replace(/\.$/, ""), port: rest ? rest.slice(1) : null };
}

const DEFAULT_HOSTS = "localhost,127.0.0.1,[::1]";

/** Allowed Host values: AGENT_ALLOWED_HOSTS (comma-separated, optional port) or loopback names on any port. */
export function allowedHosts(env: NodeJS.ProcessEnv = process.env): HostEntry[] {
  const configured = (env.AGENT_ALLOWED_HOSTS ?? "").trim();
  const list = configured ? configured : DEFAULT_HOSTS;
  const out: HostEntry[] = [];
  for (const part of list.split(",")) {
    if (!part.trim()) continue;
    const entry = parseHost(part);
    if (entry) out.push(entry);
  }
  return out;
}

function inAllowlist(entry: HostEntry, list: HostEntry[]): boolean {
  return list.some((a) => a.host === entry.host && (a.port === null || a.port === entry.port));
}

function trustProxy(env: NodeJS.ProcessEnv): boolean {
  const v = (env.AGENT_TRUST_PROXY ?? "").trim().toLowerCase();
  return v === "1" || v === "true";
}

/**
 * DNS-rebinding guard: the host the request was addressed to (`Host`, or the
 * first `X-Forwarded-Host` when AGENT_TRUST_PROXY is set) must be allowlisted.
 */
export function hostAllowed(req: Request, env: NodeJS.ProcessEnv = process.env): boolean {
  let value = req.headers.get("host");
  if (trustProxy(env)) {
    const fwd = req.headers.get("x-forwarded-host");
    if (fwd) value = fwd.split(",")[0];
  }
  if (!value) return false;
  const entry = parseHost(value);
  return entry !== null && inAllowlist(entry, allowedHosts(env));
}

/**
 * MCP callback host check: allowlisted (see `hostAllowed`) or the host:port of
 * `mcpBaseUrl()`, which is where the CLI calls back (the bind address).
 */
export function mcpHostAllowed(req: Request, env: NodeJS.ProcessEnv = process.env): boolean {
  if (hostAllowed(req, env)) return true;
  const value = req.headers.get("host");
  const entry = value ? parseHost(value) : null;
  if (!entry) return false;
  let base: HostEntry | null = null;
  try {
    base = parseHost(new URL(mcpBaseUrl(env)).host);
  } catch {
    return false;
  }
  if (!base) return false;
  const defaultPort = base.port ?? "80";
  return entry.host === base.host && (entry.port ?? "80") === defaultPort;
}

/** Host must be allowlisted; when the browser sends `Origin`, its host must be allowlisted too. */
export function originAllowed(req: Request, env: NodeJS.ProcessEnv = process.env): boolean {
  if (!hostAllowed(req, env)) return false;
  const origin = req.headers.get("origin");
  if (origin === null) return true;
  if (origin === "null") return false;
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  const entry = parseHost(url.host);
  return entry !== null && inAllowlist(entry, allowedHosts(env));
}

export class BodyTooLargeError extends Error {}

/** Reads the body as UTF-8, failing as soon as more than `max` bytes arrive (no full buffering). */
export async function readCappedText(req: Request, max: number): Promise<string> {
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

/** JSON response that is never cached. */
export const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
