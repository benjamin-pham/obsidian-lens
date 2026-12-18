import { unstable_rethrow } from "next/navigation";
import { NextResponse } from "next/server";
import { GitNotFoundError, GitNotRepoError } from "@/lib/git/history";
import { GitValidationError } from "@/lib/git/validate";
import {
  isVaultNotFound,
  vaultFromRouteParam,
  vaultNotFoundResponse,
  type VaultDirResolver,
} from "@/lib/obsidian/vault-api";
import { resolveVaultDir } from "@/lib/obsidian/vault-registry";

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
