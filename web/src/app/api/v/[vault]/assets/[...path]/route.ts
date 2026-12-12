import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { unstable_rethrow } from "next/navigation";
import type { VaultIndex } from "@/lib/obsidian/types";
import {
  vaultFromRouteParam,
  isVaultNotFound,
  vaultNotFoundResponse,
  type VaultDirResolver,
  type VaultIndexLoader,
} from "@/lib/obsidian/vault-api";
import { openWithinRoot } from "@/lib/obsidian/safe-open";
import { getVaultIndex, resolveVaultDir } from "@/lib/obsidian/vault-registry";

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
    return false;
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
  vaultDir: string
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

  const vaultRoot = path.resolve(/*turbopackIgnore: true*/ vaultDir);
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
/**
 * Other assets: only framable by this app (PDF embeds). The CSP comes from this
 * route alone: next.config's page-CSP rule excludes /api/v/<vault>/assets/* and
 * its asset rule (/api/v/:vault/assets/:path*) sets only the static headers.
 */
const ASSET_CSP = "frame-ancestors 'self'";

function getMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_TYPES[ext] ?? "application/octet-stream";
}

/** Every asset failure looks the same, so responses do not reveal whether a file exists. */
function notFound(): Response {
  return new Response("Not Found", {
    status: 404,
    headers: { "Cache-Control": "no-store" },
  });
}

/** True when a real path is unsafe to serve (source file, hidden segment, NTFS-style name). */
function isUnsafeRealPath(realVaultRoot: string, realTarget: string): boolean {
  if (BLOCKED_SOURCE_EXTENSIONS.has(path.extname(realTarget).toLowerCase())) return true;
  const parts = path.relative(realVaultRoot, realTarget).split(path.sep);
  if (parts.some((part) => part.length === 0 || part.startsWith(".") || part === "..")) return true;
  const name = parts[parts.length - 1];
  return name.endsWith(".") || name.endsWith(" ") || parts.some((part) => part.includes(":"));
}

/**
 * Factory for the `/api/v/[vault]/assets/[...path]` GET handler. Serves only
 * attachments a published note or canvas of THAT vault references
 * (`VaultIndex.publishedAssets`), opened without following symlinks and
 * streamed from the verified handle.
 */
export function createAssetGetHandler(
  load: VaultIndexLoader = getVaultIndex,
  resolveDir: VaultDirResolver = resolveVaultDir
) {
  return async function GET(
    _req: Request,
    context: { params: Promise<{ vault: string; path: string[] }> }
  ): Promise<Response> {
    // Next.js passes route-handler params (vault and catch-all path) already
    // percent-decoded (verified on 16.5: `/a%2525b` arrives as "a%25b"), so
    // they are not decoded again.
    const { vault: rawVault, path: segments = [] } = await context.params;
    const vault = vaultFromRouteParam(rawVault);
    if (vault === null) return vaultNotFoundResponse();
    if (
      !Array.isArray(segments) ||
      segments.length === 0 ||
      segments.some((segment) => typeof segment !== "string")
    ) {
      return notFound();
    }

    let index: VaultIndex;
    let vaultDir: string | null;
    try {
      index = await load(vault);
      vaultDir = await resolveDir(vault);
    } catch (error) {
      if (isVaultNotFound(error)) return vaultNotFoundResponse();
      unstable_rethrow(error);
      console.error("[assets] failed to load the vault index", error);
      return new Response("Internal Server Error", {
        status: 500,
        headers: { "Cache-Control": "no-store" },
      });
    }
    if (vaultDir === null) return vaultNotFoundResponse();

    // Published key is the NFC path; the value is the on-disk path to open.
    const diskRelPath = index.publishedAssets.get(
      segments.map((segment) => segment.normalize("NFC")).join("/")
    );
    if (diskRelPath === undefined) return notFound();

    // resolveSafeAssetPath expects URL-encoded segments.
    const lexicalPath = resolveSafeAssetPath(
      diskRelPath.split("/").map((segment) => encodeURIComponent(segment)),
      vaultDir
    );
    if (!lexicalPath) return notFound();

    const vaultRoot = path.resolve(/*turbopackIgnore: true*/ vaultDir);
    let realVaultRoot: string;
    let realTarget: string;
    try {
      realVaultRoot = await fs.promises.realpath(/*turbopackIgnore: true*/ vaultRoot);
      realTarget = await fs.promises.realpath(/*turbopackIgnore: true*/ lexicalPath);
    } catch {
      return notFound();
    }
    // Any symlinked component below the vault root (even one pointing back
    // inside the vault) makes the real path differ from the lexical one.
    if (realTarget !== path.join(realVaultRoot, path.relative(vaultRoot, lexicalPath))) {
      return notFound();
    }
    if (isUnsafeRealPath(realVaultRoot, realTarget)) return notFound();

    // Open relative to the real root and re-verify the opened file's real
    // location, closing the window between the realpath checks and the open.
    let handle: fs.promises.FileHandle | null;
    try {
      handle = await openWithinRoot(
        realVaultRoot,
        path.relative(vaultRoot, lexicalPath).split(path.sep).join("/")
      );
    } catch {
      return notFound();
    }
    if (!handle) return notFound();

    let stat: fs.Stats;
    try {
      stat = await handle.stat();
    } catch {
      await handle.close().catch(() => {});
      return notFound();
    }
    if (!stat.isFile()) {
      await handle.close().catch(() => {});
      return notFound();
    }

    const stream = handle.createReadStream();
    const body = Readable.toWeb(stream) as ReadableStream<Uint8Array>;

    const extension = path.extname(realTarget).toLowerCase();
    const headers: Record<string, string> = {
      "Content-Type": getMimeType(realTarget),
      "Content-Length": String(stat.size),
      "Cache-Control": "public, max-age=60",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": extension === ".svg" ? SVG_CSP : ASSET_CSP,
    };

    return new Response(body, { status: 200, headers });
  };
}

export const GET = createAssetGetHandler();
