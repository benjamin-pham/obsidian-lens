import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { FolderOpen } from "lucide-react";
import { PruneVaultSnapshots } from "@/components/obsidian/vault-sync";
import { vaultHref } from "@/lib/obsidian/url";
import { listVaults } from "@/lib/obsidian/vault-registry";

export const metadata: Metadata = {
  title: "Obsidian Lens",
  description: "Read-only Obsidian vault viewer",
};

/** Vault list, read at request time so new `knowledge/` folders appear without restart. */
export async function VaultPicker() {
  await connection();
  const vaults = await listVaults();
  // Drops saved workspace state of vaults deleted from `knowledge/`.
  const pruner = <PruneVaultSnapshots vaults={vaults.map(({ name }) => name)} />;

  if (vaults.length === 0) {
    return (
      <>
        {pruner}
        <p className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
          No vaults found in{" "}
          <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">
            knowledge/
          </code>
        </p>
      </>
    );
  }

  return (
    <>
      {pruner}
      <ul className="grid gap-2">
        {vaults.map(({ name }) => (
          <li key={name}>
            <a
              href={vaultHref(name)}
              className="flex items-center gap-3 rounded-lg border border-border bg-card px-4 py-3 text-sm font-medium text-card-foreground transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <FolderOpen className="size-4 shrink-0 text-muted-foreground" />
              <span className="truncate">{name}</span>
            </a>
          </li>
        ))}
      </ul>
    </>
  );
}

export default function VaultPickerPage() {
  return (
    <main className="flex min-h-dvh flex-1 flex-col items-center justify-center bg-background px-6 py-16 text-foreground">
      <div className="w-full max-w-md">
        <h1 className="mb-6 text-2xl font-bold tracking-tight">Obsidian Lens</h1>
        <Suspense
          fallback={<p className="text-sm text-muted-foreground">Loading vaults…</p>}
        >
          <VaultPicker />
        </Suspense>
      </div>
    </main>
  );
}
