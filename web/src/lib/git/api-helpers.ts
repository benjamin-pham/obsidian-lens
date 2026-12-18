import { unstable_rethrow } from "next/navigation";
import { NextResponse } from "next/server";
import {
  GitNotFoundError,
  GitNotRepoError,
  getCommitDetail,
  getFileAtCommit,
  getFileDiff,
  getRepoStatus,
  listCommits,
} from "@/lib/git/history";
import type { GitSnapshotApiResponse } from "@/lib/git/types";
import { GitValidationError } from "@/lib/git/validate";
import { parseNoteMarkdown } from "@/lib/obsidian/parser";
import {
  isVaultNotFound,
  vaultFromRouteParam,
  vaultNotFoundResponse,
  type VaultDirResolver,
  type VaultIndexLoader,
} from "@/lib/obsidian/vault-api";
import { getVaultIndex, resolveVaultDir } from "@/lib/obsidian/vault-registry";
import { normalizeFrontmatterRecord, parseFrontmatter } from "@/lib/obsidian/vault-text";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

export interface ResolvedGitVault {
  vaultName: string;
  vaultDir: string;
}

/** Return a JSON response with `Cache-Control: no-store`. */
export function noStoreJson(body: unknown, status = 200): Response {
  return NextResponse.json(body, {
    status,
    headers: NO_STORE_HEADERS,
  });
}

/** Resolve and validate a `[vault]` route param to its canonical name and on-disk folder. */
export async function resolveGitVault(
  rawVault: unknown,
  resolveDir: VaultDirResolver = resolveVaultDir
): Promise<ResolvedGitVault | null> {
  const vaultName = vaultFromRouteParam(rawVault);
  if (vaultName === null) {
    return null;
  }
  const vaultDir = await resolveDir(vaultName);
  if (vaultDir === null) {
    return null;
  }
  return { vaultName, vaultDir };
}

/** Map Git and vault errors to safe, no-store JSON error responses without leaking paths. */
export function gitErrorResponse(error: unknown): Response {
  unstable_rethrow(error);

  if (error instanceof GitValidationError) {
    return noStoreJson({ error: error.message }, 400);
  }
  if (error instanceof GitNotRepoError) {
    return noStoreJson({ error: "Vault is not a Git repository" }, 404);
  }
  if (error instanceof GitNotFoundError) {
    return noStoreJson({ error: "Commit or file not found" }, 404);
  }
  if (isVaultNotFound(error)) {
    return vaultNotFoundResponse();
  }

  console.error("[git-history] request failed", error);
  return noStoreJson({ error: "Failed to read Git history" }, 500);
}

/** Shared wrapper for `[vault]` Git history GET handlers. */
export async function handleGitVaultRequest<TParams extends { vault: string }>(
  context: { params: Promise<TParams> },
  handler: (vault: ResolvedGitVault, params: TParams) => Promise<Response>,
  resolveDir: VaultDirResolver = resolveVaultDir
): Promise<Response> {
  try {
    const resolvedParams = await context.params;
    const vault = await resolveGitVault(resolvedParams?.vault, resolveDir);
    if (!vault) {
      return vaultNotFoundResponse();
    }
    return await handler(vault, resolvedParams);
  } catch (error) {
    return gitErrorResponse(error);
  }
}

function parseOptionalIntParam(raw: string | null, name: string): number | undefined {
  if (raw === null) {
    return undefined;
  }
  if (!/^\d+$/.test(raw)) {
    throw new GitValidationError(`Invalid '${name}' query parameter`);
  }
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed)) {
    throw new GitValidationError(`Invalid '${name}' query parameter`);
  }
  return parsed;
}

/** Factory for `GET /api/v/[vault]/history/status`. */
export function createStatusGetHandler(deps?: { resolveVaultDir?: VaultDirResolver }) {
  return async function GET(
    _request: Request,
    context: { params: Promise<{ vault: string }> }
  ): Promise<Response> {
    return handleGitVaultRequest(
      context,
      async ({ vaultDir }) => {
        const status = await getRepoStatus(vaultDir);
        return noStoreJson(status, 200);
      },
      deps?.resolveVaultDir
    );
  };
}

/** Factory for `GET /api/v/[vault]/history/commits`. */
export function createCommitsGetHandler(deps?: { resolveVaultDir?: VaultDirResolver }) {
  return async function GET(
    request: Request,
    context: { params: Promise<{ vault: string }> }
  ): Promise<Response> {
    return handleGitVaultRequest(
      context,
      async ({ vaultDir }) => {
        const url = new URL(request.url);
        const rawFile = url.searchParams.get("file");
        const filePath = rawFile !== null && rawFile !== "" ? rawFile : undefined;
        const limit = parseOptionalIntParam(url.searchParams.get("limit"), "limit");
        const skip = parseOptionalIntParam(url.searchParams.get("skip"), "skip");
        const query = url.searchParams.get("q") ?? undefined;

        const result = await listCommits(vaultDir, {
          filePath,
          limit,
          skip,
          query,
        });
        return noStoreJson(result, 200);
      },
      deps?.resolveVaultDir
    );
  };
}

/** Factory for `GET /api/v/[vault]/history/commits/[sha]`. */
export function createCommitDetailGetHandler(deps?: { resolveVaultDir?: VaultDirResolver }) {
  return async function GET(
    request: Request,
    context: { params: Promise<{ vault: string; sha: string }> }
  ): Promise<Response> {
    return handleGitVaultRequest(
      context,
      async ({ vaultDir }, params) => {
        const sha = params?.sha;
        if (typeof sha !== "string" || sha.length === 0) {
          throw new GitValidationError("Invalid Git ref");
        }
        const url = new URL(request.url);
        const rawFrom = url.searchParams.get("from");
        const fromSha = rawFrom !== null && rawFrom !== "" ? rawFrom : undefined;

        const detail = await getCommitDetail(vaultDir, sha, fromSha);
        return noStoreJson(detail, 200);
      },
      deps?.resolveVaultDir
    );
  };
}

/** Factory for `GET /api/v/[vault]/history/diff`. */
export function createDiffGetHandler(deps?: { resolveVaultDir?: VaultDirResolver }) {
  return async function GET(
    request: Request,
    context: { params: Promise<{ vault: string }> }
  ): Promise<Response> {
    return handleGitVaultRequest(
      context,
      async ({ vaultDir }) => {
        const url = new URL(request.url);
        const filePath = url.searchParams.get("file");
        const toSha = url.searchParams.get("to");
        if (!filePath) {
          throw new GitValidationError("Missing required 'file' query parameter");
        }
        if (!toSha) {
          throw new GitValidationError("Missing required 'to' query parameter");
        }

        const rawFrom = url.searchParams.get("from");
        const rawOldFile = url.searchParams.get("oldFile");
        const fromSha = rawFrom !== null && rawFrom !== "" ? rawFrom : undefined;
        const oldFilePath = rawOldFile !== null && rawOldFile !== "" ? rawOldFile : undefined;

        const diff = await getFileDiff(vaultDir, {
          filePath,
          toSha,
          fromSha,
          oldFilePath,
        });
        return noStoreJson(diff, 200);
      },
      deps?.resolveVaultDir
    );
  };
}

/** Factory for `GET /api/v/[vault]/history/snapshot`. */
export function createSnapshotGetHandler(deps?: {
  resolveVaultDir?: VaultDirResolver;
  loadVaultIndex?: VaultIndexLoader;
}) {
  const loadVaultIndex = deps?.loadVaultIndex ?? getVaultIndex;

  return async function GET(
    request: Request,
    context: { params: Promise<{ vault: string }> }
  ): Promise<Response> {
    return handleGitVaultRequest(
      context,
      async ({ vaultName, vaultDir }) => {
        const url = new URL(request.url);
        const filePath = url.searchParams.get("file");
        const sha = url.searchParams.get("sha");
        if (!filePath) {
          throw new GitValidationError("Missing required 'file' query parameter");
        }
        if (!sha) {
          throw new GitValidationError("Missing required 'sha' query parameter");
        }

        const snapshot = await getFileAtCommit(vaultDir, sha, filePath);
        if (snapshot.kind !== "text" || !/\.md$/i.test(snapshot.filePath)) {
          return noStoreJson(snapshot, 200);
        }

        const parsed = parseFrontmatter(snapshot.content);
        const frontmatter = normalizeFrontmatterRecord(parsed.data);
        const vaultIndex = await loadVaultIndex(vaultName);
        const currentSlug = snapshot.filePath.replace(/\.md$/i, "");
        const rendered = await parseNoteMarkdown(parsed.content, currentSlug, vaultIndex);

        const payload: GitSnapshotApiResponse = {
          kind: "markdown",
          sha: snapshot.sha,
          filePath: snapshot.filePath,
          frontmatter,
          html: rendered.html,
          sizeBytes: snapshot.sizeBytes,
        };
        return noStoreJson(payload, 200);
      },
      deps?.resolveVaultDir
    );
  };
}
