// Request guards shared by the agent POST routes (run, render).

/**
 * `application/json` only: it is not a CORS-safelisted content type, so a
 * cross-site page cannot send it without a preflight (which we never answer).
 */
export function isJsonContentType(value: string | null): boolean {
  if (!value) return false;
  return value.split(";")[0].trim().toLowerCase() === "application/json";
}

/**
 * Same-origin check: when the browser sends `Origin`, its host must match the
 * host the request was addressed to (`x-forwarded-host` behind a proxy, else
 * `Host`, else the URL). A missing Origin (non-browser client) passes.
 */
export function originAllowed(req: Request): boolean {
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
