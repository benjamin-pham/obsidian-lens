import { handleGitVaultRequest, noStoreJson } from "@/lib/git/api-helpers";
import { getRepoStatus } from "@/lib/git/history";
import type { VaultDirResolver } from "@/lib/obsidian/vault-api";

type StatusParams = { vault: string };

/** Factory for `GET /api/v/[vault]/history/status`. */
export function createStatusGetHandler(deps?: { resolveVaultDir?: VaultDirResolver }) {
  return async function GET(
    _request: Request,
    context: { params: Promise<StatusParams> }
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

export const GET = createStatusGetHandler();
