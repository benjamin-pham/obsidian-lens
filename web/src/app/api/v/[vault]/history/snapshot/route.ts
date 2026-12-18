import { handleGitVaultRequest, noStoreJson } from "@/lib/git/api-helpers";
import { getFileAtCommit } from "@/lib/git/history";
import type { GitSnapshotApiResponse } from "@/lib/git/types";
import { GitValidationError } from "@/lib/git/validate";
import { parseNoteMarkdown } from "@/lib/obsidian/parser";
import type { VaultDirResolver, VaultIndexLoader } from "@/lib/obsidian/vault-api";
import { getVaultIndex } from "@/lib/obsidian/vault-registry";
import { normalizeFrontmatterRecord, parseFrontmatter } from "@/lib/obsidian/vault-text";

type SnapshotParams = { vault: string };

/** Factory for `GET /api/v/[vault]/history/snapshot`. */
export function createSnapshotGetHandler(deps?: {
  resolveVaultDir?: VaultDirResolver;
  loadVaultIndex?: VaultIndexLoader;
}) {
  const loadVaultIndex = deps?.loadVaultIndex ?? getVaultIndex;

  return async function GET(
    request: Request,
    context: { params: Promise<SnapshotParams> }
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

export const GET = createSnapshotGetHandler();
