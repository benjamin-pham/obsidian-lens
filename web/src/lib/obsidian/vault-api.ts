import { NextResponse } from "next/server";
import type { VaultIndex } from "./types";
import { VaultNotFoundError } from "./vault-registry";

/** Resolves a vault name to its index; throws VaultNotFoundError for a non-vault. */
export type VaultIndexLoader = (vault: string) => Promise<VaultIndex>;
/** Resolves a vault name to its absolute folder, or null when it is not a vault. */
export type VaultDirResolver = (vault: string) => Promise<string | null>;

/**
 * The `[vault]` param of a ROUTE HANDLER (`/api/v/[vault]/...`) as a canonical
 * (NFC) vault name, or null when it is not a string. Next 16.5 hands route
 * handlers params already percent-decoded (route-matcher.js runs
 * decodeURIComponent; a malformed escape is a 400 before the handler), so it
 * is NOT decoded again: a vault named `100% notes` must resolve. The registry
 * rejects `..`, separators, dot names.
 */
export function vaultFromRouteParam(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  return raw.normalize("NFC");
}

/**
 * The `[vault]` param of a PAGE / LAYOUT / generateMetadata as a canonical
 * (NFC) vault name, or null when it has a bad percent-escape. Unlike route
 * handlers, Next 16.5 passes page segment params percent-ENCODED
 * (get-dynamic-param.js: `encodeURIComponent` of the matched value, "the value
 * that is passed to user code"), so it is decoded exactly once here.
 * Not for generateStaticParams' `params` (raw parent values, no encoding).
 */
export function decodeVaultParam(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  try {
    return vaultFromRouteParam(decodeURIComponent(raw));
  } catch {
    return null;
  }
}

export function isVaultNotFound(error: unknown): boolean {
  return error instanceof VaultNotFoundError;
}

/** 404 JSON for an unknown vault; never carries a disk path. */
export function vaultNotFoundResponse(): Response {
  return NextResponse.json(
    { error: "Vault not found" },
    { status: 404, headers: { "Cache-Control": "no-store" } }
  );
}

/** Joins and percent-decodes `[...slug]` route segments into an NFC slug. */
export function decodeSlugSegments(segments?: string[]): string {
  if (!segments || segments.length === 0) {
    return "";
  }
  return segments
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    })
    .join("/")
    .normalize("NFC");
}
