import { handleGitVaultRequest, noStoreJson } from "@/lib/git/api-helpers";
import { getCommitDetail } from "@/lib/git/history";
import { GitValidationError } from "@/lib/git/validate";
import type { VaultDirResolver } from "@/lib/obsidian/vault-api";

type CommitDetailParams = { vault: string; sha: string };

/** Factory for `GET /api/v/[vault]/history/commits/[sha]`. */
export function createCommitDetailGetHandler(deps?: { resolveVaultDir?: VaultDirResolver }) {
  return async function GET(
    request: Request,
    context: { params: Promise<CommitDetailParams> }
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

export const GET = createCommitDetailGetHandler();
