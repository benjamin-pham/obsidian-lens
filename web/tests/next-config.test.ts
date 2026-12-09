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
    for (const p of [
      "/",
      "/v/demo",
      "/v/demo/notes/x",
      "/v/demo/notes/a/b",
      "/api/v/demo/search",
      "/api/v/demo/notes/x",
      "/api/v/demo/assets",
      // Old single-vault asset path: no longer an asset route, so page CSP.
      "/api/assets/x.svg",
      // A vault named "assets" is only an asset route under /api/v/<vault>/assets/.
      "/v/assets/notes/x",
      "/api/v/assets/notes/x",
    ]) {
      const h = await headersFor(p);
      expect(h["Content-Security-Policy"], p).toBe(PROD_CSP);
      for (const [k, v] of Object.entries(STATIC_HEADERS)) expect(h[k], `${p} ${k}`).toBe(v);
    }
  });

  it("leaves CSP on /api/v/<vault>/assets/* to the route (SVG sandbox must not be overridden)", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const assetPaths = [
      "/api/v/demo/assets/x.svg",
      "/api/v/demo/assets/a/b.png",
      "/api/v/demo/assets/doc.pdf",
      "/api/v/D%E1%BB%B1%20%C3%A1n/assets/a/b.svg",
      "/api/v/100%25%20notes/assets/x.svg",
      "/API/V/demo/Assets/x.svg",
    ];
    for (const p of assetPaths) {
      const h = await headersFor(p);
      expect(h["Content-Security-Policy"], p).toBeUndefined();
      for (const [k, v] of Object.entries(STATIC_HEADERS)) expect(h[k], `${p} ${k}`).toBe(v);
    }
    // Exactly one rule (the asset rule, no CSP) matches each asset path.
    for (const p of assetPaths) {
      const matching = [];
      for (const rule of await rules()) {
        const route = buildCustomRoute("header", rule as never, undefined, false) as {
          match: (p: string) => unknown;
        };
        if (route.match(p)) matching.push(rule);
      }
      expect(matching, p).toHaveLength(1);
      expect(matching[0].headers.some((h) => h.key === "Content-Security-Policy"), p).toBe(false);
    }
  });

  it("applies only the page rule to pages, APIs and the old /api/assets path", async () => {
    for (const p of ["/", "/v/demo", "/v/demo/notes/x", "/api/v/demo/search", "/api/assets/x.svg"]) {
      const matching = [];
      for (const rule of await rules()) {
        const route = buildCustomRoute("header", rule as never, undefined, false) as {
          match: (p: string) => unknown;
        };
        if (route.match(p)) matching.push(rule);
      }
      expect(matching, p).toHaveLength(1);
      expect(matching[0].headers.some((h) => h.key === "Content-Security-Policy"), p).toBe(true);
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
