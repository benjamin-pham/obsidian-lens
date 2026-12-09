import type { NextConfig } from "next";

function buildCsp(): string {
  const isDev = process.env.NODE_ENV === "development";
  return [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "media-src 'self' https:",
    "frame-src 'self' https:",
    "font-src 'self' data:",
    `connect-src 'self'${isDev ? " ws:" : ""}`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    // 'self' (not 'none'): same-origin PDF embeds frame /api/assets/*.pdf.
    "frame-ancestors 'self'",
  ].join("; ");
}

const STATIC_SECURITY_HEADERS = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  },
  {
    key: "Strict-Transport-Security",
    value: "max-age=31536000; includeSubDomains",
  },
];

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  // Static CSP (no nonce) so PPR stays enabled. headers() runs at config load.
  async headers() {
    return [
      {
        // Everything except /api/v/<vault>/assets/*: Next applies config headers
        // first and a route's own headers cannot replace them, so the page CSP
        // here would override the asset route's per-type CSP (the SVG sandbox).
        // <vault> is exactly one path segment.
        source: "/((?!api/v/[^/]+/assets/).*)",
        headers: [{ key: "Content-Security-Policy", value: buildCsp() }, ...STATIC_SECURITY_HEADERS],
      },
      {
        // Assets: no CSP here; the route sets it per content type.
        source: "/api/v/:vault/assets/:path*",
        headers: STATIC_SECURITY_HEADERS,
      },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
