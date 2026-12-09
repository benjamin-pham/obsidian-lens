import { afterEach, describe, expect, it, vi } from "vitest";
// Next's own header-rule matcher (same call the router makes for headers()).
import { buildCustomRoute } from "next/dist/server/lib/router-utils/filesystem";
import nextConfig from "../next.config";

const PROD_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "media-src 'self' https:",
  "frame-src 'self' https:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
].join("; ");

const STATIC_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
};

type Rule = { source: string; headers: { key: string; value: string }[] };

async function rules(): Promise<Rule[]> {
  return (await nextConfig.headers!()) as Rule[];
}

/** Merged headers Next applies to `pathname` (later rules override earlier ones). */
async function headersFor(pathname: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const rule of await rules()) {
    const route = buildCustomRoute("header", rule as never, undefined, false) as {
      match: (p: string) => unknown;
    };
    if (!route.match(pathname)) continue;
    for (const h of rule.headers) out[h.key] = h.value;
  }
  return out;
}

describe("next.config security headers", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("emits the exact production CSP and static security headers on pages and APIs", async () => {
    vi.stubEnv("NODE_ENV", "production");
    for (const p of ["/", "/notes/a", "/notes/a/b", "/api/search", "/api/notes/x", "/api/assets"]) {
      const h = await headersFor(p);
      expect(h["Content-Security-Policy"], p).toBe(PROD_CSP);
      for (const [k, v] of Object.entries(STATIC_HEADERS)) expect(h[k], `${p} ${k}`).toBe(v);
    }
  });

  it("leaves CSP on /api/assets/* to the route (SVG sandbox must not be overridden)", async () => {
    vi.stubEnv("NODE_ENV", "production");
    for (const p of ["/api/assets/x.svg", "/api/assets/a/b.png", "/api/assets/doc.pdf", "/API/Assets/x.svg"]) {
      const h = await headersFor(p);
      expect(h["Content-Security-Policy"], p).toBeUndefined();
      for (const [k, v] of Object.entries(STATIC_HEADERS)) expect(h[k], `${p} ${k}`).toBe(v);
    }
    for (const rule of await rules()) {
      const route = buildCustomRoute("header", rule as never, undefined, false) as {
        match: (p: string) => unknown;
      };
      if (rule.headers.some((h) => h.key === "Content-Security-Policy")) {
        expect(route.match("/api/assets/x.svg")).toBeFalsy();
      }
    }
  });

  it("adds unsafe-eval and ws: only in development", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const csp = (await headersFor("/"))["Content-Security-Policy"];
    expect(csp).toContain("script-src 'self' 'unsafe-inline' 'unsafe-eval'");
    expect(csp).toContain("connect-src 'self' ws:");
  });

  it("keeps PPR settings", () => {
    expect(nextConfig.cacheComponents).toBe(true);
    expect(nextConfig.partialPrefetching).toBe(true);
  });
});
