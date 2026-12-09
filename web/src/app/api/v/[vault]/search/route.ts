import { unstable_rethrow } from "next/navigation";
import { NextResponse } from "next/server";
import { MAX_QUERY_LENGTH, searchVault } from "@/lib/obsidian/search";
import {
  vaultFromRouteParam,
  isVaultNotFound,
  vaultNotFoundResponse,
  type VaultIndexLoader,
} from "@/lib/obsidian/vault-api";
import { getVaultIndex } from "@/lib/obsidian/vault-registry";

type SearchContext = { params: Promise<{ vault: string }> };

/**
 * Factory for the `/api/v/[vault]/search?q=...` GET handler (accepts a custom
 * index loader for testing).
 */
export function createSearchGetHandler(load: VaultIndexLoader = getVaultIndex) {
  return async function GET(request: Request, context: SearchContext): Promise<Response> {
    try {
      return await handleGet(request, context);
    } catch (error) {
      unstable_rethrow(error);
      console.error("[search] request failed", error);
      return NextResponse.json(
        { error: "Internal Server Error" },
        { status: 500, headers: { "Cache-Control": "no-store" } }
      );
    }
  };

  async function handleGet(request: Request, context: SearchContext): Promise<Response> {
    const vault = vaultFromRouteParam((await context.params)?.vault);
    if (vault === null) return vaultNotFoundResponse();
    const url = new URL(request.url);
    const query = (url.searchParams.get("q") ?? "").slice(0, MAX_QUERY_LENGTH);

    const cacheControl =
      process.env.NODE_ENV === "development" ? "no-store" : "public, max-age=15";

    let index;
    try {
      index = await load(vault);
    } catch (error) {
      if (isVaultNotFound(error)) return vaultNotFoundResponse();
      throw error;
    }

    if (!query.trim()) {
      return NextResponse.json(
        {
          query,
          totalNotes: 0,
          totalMatches: 0,
          results: [],
        },
        { status: 200, headers: { "Cache-Control": cacheControl } }
      );
    }

    const payload = searchVault(index, query);

    return NextResponse.json(payload, {
      status: 200,
      headers: {
        "Cache-Control": cacheControl,
      },
    });
  }
}

export const GET = createSearchGetHandler();
