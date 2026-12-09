import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";

const MIME_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".bmp": "image/bmp",
  ".ico": "image/x-icon",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".ogv": "video/ogg",
  ".ogg": "audio/ogg",
  ".oga": "audio/ogg",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".flac": "audio/flac",
  ".m4a": "audio/mp4",
  ".pdf": "application/pdf",
  ".json": "application/json",
  ".txt": "text/plain; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
};

function safeDecodeSegment(segment: string): string | null {
  if (typeof segment !== "string" || segment.length === 0) {
    return null;
  }

  let decoded: string;
  try {
    decoded = decodeURIComponent(segment);
  } catch {
    return null;
  }

  if (
    decoded.length === 0 ||
    decoded.includes("\0") ||
    decoded.includes("/") ||
    decoded.includes("\\") ||
    decoded.startsWith(".")
  ) {
    return null;
  }

  return decoded;
}

function isRealPathInsideVault(
  realVaultRoot: string,
  realRootPrefix: string,
  realTarget: string
): boolean {
  if (!realTarget.startsWith(realRootPrefix)) {
    return false;
  }
  const rel = path.relative(realVaultRoot, realTarget);
  const parts = rel.split(path.sep);
  return parts.length > 0 && parts.every((part) => part.length > 0 && !part.startsWith("."));
}

function passesSymlinkEscapeCheck(
  vaultRoot: string,
  decodedSegments: string[],
  resolved: string
): boolean {
  let realVaultRoot: string;
  try {
    realVaultRoot = fs.realpathSync(vaultRoot);
  } catch {
    return true;
  }

  const realRootPrefix = realVaultRoot.endsWith(path.sep)
    ? realVaultRoot
    : realVaultRoot + path.sep;

  try {
    const realTarget = fs.realpathSync(/*turbopackIgnore: true*/ resolved);
    return isRealPathInsideVault(realVaultRoot, realRootPrefix, realTarget);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOENT" && code !== "ENOTDIR") {
      return false;
    }

    // If the target does not exist, verify no existing ancestor symlink escapes the vault.
    let current = vaultRoot;
    for (const segment of decodedSegments) {
      current = path.join(current, segment);
      try {
        const realCurrent = fs.realpathSync(current);
        if (!isRealPathInsideVault(realVaultRoot, realRootPrefix, realCurrent)) {
          return false;
        }
      } catch (ancestorError) {
        const ancestorCode = (ancestorError as NodeJS.ErrnoException).code;
        if (ancestorCode === "ENOENT" || ancestorCode === "ENOTDIR") {
          break;
        }
        return false;
      }
    }
    return true;
  }
}

/**
 * Resolves URL path segments to an absolute file path strictly inside the Obsidian vault,
 * rejecting path traversal, hidden dot-files/folders (e.g. `.obsidian`, `.trash`), and symlink escapes.
 */
export function resolveSafeAssetPath(
  segments: string[],
  vaultDir?: string
): string | null {
  if (!Array.isArray(segments) || segments.length === 0) {
    return null;
  }

  const decodedSegments: string[] = [];
  for (const segment of segments) {
    const decoded = safeDecodeSegment(segment);
    if (decoded === null) {
      return null;
    }
    decodedSegments.push(decoded);
  }

  const vaultRoot = path.resolve(
    /*turbopackIgnore: true*/ vaultDir ??
      path.resolve(/*turbopackIgnore: true*/ process.cwd(), "../knowledge")
  );
  const rootPrefix = vaultRoot.endsWith(path.sep)
    ? vaultRoot
    : vaultRoot + path.sep;
  const resolved = path.resolve(vaultRoot, ...decodedSegments);

  if (!resolved.startsWith(rootPrefix)) {
    return null;
  }

  const rel = path.relative(vaultRoot, resolved);
  const relParts = rel.split(path.sep);
  if (
    relParts.length === 0 ||
    relParts.some((part) => part.length === 0 || part.startsWith("."))
  ) {
    return null;
  }

  if (!passesSymlinkEscapeCheck(vaultRoot, decodedSegments, resolved)) {
    return null;
  }

  return resolved;
}

/** Note and canvas sources are rendered by the app, never served raw (drafts, %%comments%%). */
const BLOCKED_SOURCE_EXTENSIONS = new Set([".md", ".canvas"]);

const SVG_CSP = "default-src 'none'; style-src 'unsafe-inline'; sandbox";

function getMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_TYPES[ext] ?? "application/octet-stream";
}

export async function GET(
  _req: Request,
  context: { params: Promise<{ path: string[] }> }
): Promise<Response> {
  const { path: segments = [] } = await context.params;
  const resolvedPath = resolveSafeAssetPath(segments);

  if (!resolvedPath) {
    return new Response("Forbidden", { status: 403 });
  }

  const extension = path.extname(resolvedPath).toLowerCase();
  if (BLOCKED_SOURCE_EXTENSIONS.has(extension)) {
    return new Response("Not Found", { status: 404 });
  }

  let stat: fs.Stats;
  try {
    stat = await fs.promises.stat(/*turbopackIgnore: true*/ resolvedPath);
  } catch {
    return new Response("Not Found", { status: 404 });
  }

  if (!stat.isFile()) {
    return new Response("Not Found", { status: 404 });
  }

  const stream = fs.createReadStream(/*turbopackIgnore: true*/ resolvedPath);
  const body = Readable.toWeb(stream) as ReadableStream<Uint8Array>;

  const headers: Record<string, string> = {
    "Content-Type": getMimeType(resolvedPath),
    "Content-Length": String(stat.size),
    "Cache-Control": "public, max-age=60",
    "X-Content-Type-Options": "nosniff",
  };
  if (extension === ".svg") {
    headers["Content-Security-Policy"] = SVG_CSP;
  }

  return new Response(body, { status: 200, headers });
}
