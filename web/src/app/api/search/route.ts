import { NextResponse } from "next/server";
import { searchVault } from "@/lib/obsidian/search";
import { buildVaultIndex } from "@/lib/obsidian/vault";
import { getVaultIndex } from "@/lib/obsidian/vault-service";

/**
 * Factory for the `/api/search?q=...` GET handler (accepts custom vaultDir for testing).
 */
export function createSearchGetHandler(vaultDir?: string) {
  return async function GET(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const query = url.searchParams.get("q") ?? "";

    if (!query.trim()) {
      return NextResponse.json(
        {
          query,
          totalNotes: 0,
          totalMatches: 0,
          results: [],
        },
        { status: 200 }
      );
    }

    const index = vaultDir ? await buildVaultIndex(vaultDir) : await getVaultIndex();
    const payload = searchVault(index, query);

    const cacheControl =
      process.env.NODE_ENV === "development" ? "no-store" : "public, max-age=30";

    return NextResponse.json(payload, {
      status: 200,
      headers: {
        "Cache-Control": cacheControl,
      },
    });
  };
}

export const GET = createSearchGetHandler();
