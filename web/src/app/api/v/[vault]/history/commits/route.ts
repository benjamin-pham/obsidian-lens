import { handleGitVaultRequest, noStoreJson } from "@/lib/git/api-helpers";
import { listCommits } from "@/lib/git/history";
import type { VaultDirResolver } from "@/lib/obsidian/vault-api";

type CommitsParams = { vault: string };

function parseOptionalIntParam(raw: string | null): number | undefined {
  if (raw === null || raw.trim() === "") {
    return undefined;
  }
  return Number(raw);
}

/** Factory for `GET /api/v/[vault]/history/commits`. */
export function createCommitsGetHandler(deps?: { resolveVaultDir?: VaultDirResolver }) {
  return async function GET(
    request: Request,
    context: { params: Promise<CommitsParams> }
  ): Promise<Response> {
    return handleGitVaultRequest(
      context,
      async ({ vaultDir }) => {
        const url = new URL(request.url);
        const rawFile = url.searchParams.get("file");
        const filePath = rawFile !== null && rawFile !== "" ? rawFile : undefined;
        const limit = parseOptionalIntParam(url.searchParams.get("limit"));
        const skip = parseOptionalIntParam(url.searchParams.get("skip"));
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

export const GET = createCommitsGetHandler();
