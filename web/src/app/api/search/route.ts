import { unstable_rethrow } from "next/navigation";
import { NextResponse } from "next/server";
import { MAX_QUERY_LENGTH, searchVault } from "@/lib/obsidian/search";
import { buildVaultIndex } from "@/lib/obsidian/vault";
import { getVaultIndex } from "@/lib/obsidian/vault-service";

/**
 * Factory for the `/api/search?q=...` GET handler (accepts custom vaultDir for testing).
 */
export function createSearchGetHandler(vaultDir?: string) {
  return async function GET(request: Request): Promise<Response> {
    try {
      return await handleGet(request);
    } catch (error) {
      unstable_rethrow(error);
      console.error("[search] request failed", error);
      return NextResponse.json(
        { error: "Internal Server Error" },
        { status: 500, headers: { "Cache-Control": "no-store" } }
      );
    }
  };

  async function handleGet(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const query = (url.searchParams.get("q") ?? "").slice(0, MAX_QUERY_LENGTH);

    const cacheControl =
      process.env.NODE_ENV === "development" ? "no-store" : "public, max-age=15";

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

    const index = vaultDir ? await buildVaultIndex(vaultDir) : await getVaultIndex();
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
