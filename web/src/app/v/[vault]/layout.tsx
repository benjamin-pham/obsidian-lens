import { Suspense } from "react";
import { WorkspaceLoading } from "@/components/layout/workspace-loading";
import { WorkspaceShell } from "@/components/layout/workspace-shell";
import { VaultSync } from "@/components/obsidian/vault-sync";
import {
  getCachedVaultIndex,
  toNoteSummaries,
  vaultFromParam,
} from "@/components/obsidian/vault-page";
import { listVaults } from "@/lib/obsidian/vault-registry";

interface VaultLayoutProps {
  params: Promise<{ vault: string }>;
  children: React.ReactNode;
}

/**
 * Placeholder for an empty `knowledge/`: Cache Components rejects an empty
 * `generateStaticParams` at build time. It is never a vault (the registry
 * re-checks on every request), so it renders the 404 page.
 */
const NO_VAULT_PLACEHOLDER = "__no-vault__";

export async function generateStaticParams(): Promise<{ vault: string }[]> {
  const vaults = await listVaults();
  if (vaults.length === 0) {
    return [{ vault: NO_VAULT_PLACEHOLDER }];
  }
  return vaults.map(({ name }) => ({ vault: name }));
}

async function VaultLayoutContent({ params, children }: VaultLayoutProps) {
  const vault = vaultFromParam((await params).vault);
  // notFound() for an unknown vault; waits for a request (connection()).
  const index = await getCachedVaultIndex(vault);
  const vaults = await listVaults();
  const notes = toNoteSummaries(index);

  // VaultSync gates the whole shell: it reads per-vault store fields (open tabs).
  return (
    <VaultSync vault={vault} vaults={vaults.map(({ name }) => name)}>
      <WorkspaceShell
        vault={vault}
        vaults={vaults}
        tree={index.tree}
        notes={notes}
        tagTree={index.tagTree}
        graph={index.graph}
      >
        {children}
      </WorkspaceShell>
    </VaultSync>
  );
}

export default function VaultLayout({ params, children }: VaultLayoutProps) {
  return (
    <Suspense fallback={<WorkspaceLoading />}>
      <VaultLayoutContent params={params}>{children}</VaultLayoutContent>
    </Suspense>
  );
}
