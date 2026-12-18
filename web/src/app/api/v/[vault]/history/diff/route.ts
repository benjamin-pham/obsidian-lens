import { handleGitVaultRequest, noStoreJson } from "@/lib/git/api-helpers";
import { getFileDiff } from "@/lib/git/history";
import { GitValidationError } from "@/lib/git/validate";
import type { VaultDirResolver } from "@/lib/obsidian/vault-api";

type DiffParams = { vault: string };

/** Factory for `GET /api/v/[vault]/history/diff`. */
export function createDiffGetHandler(deps?: { resolveVaultDir?: VaultDirResolver }) {
  return async function GET(
    request: Request,
    context: { params: Promise<DiffParams> }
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

export const GET = createDiffGetHandler();
