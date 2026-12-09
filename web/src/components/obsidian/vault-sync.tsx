"use client";

import { useEffect, useSyncExternalStore } from "react";
import { WorkspaceLoading } from "@/components/layout/workspace-loading";
import { useWorkspaceStore } from "@/stores/workspace-store";

function subscribeHydration(callback: () => void) {
  const unsubscribeStart = useWorkspaceStore.persist.onHydrate(callback);
  const unsubscribeFinish = useWorkspaceStore.persist.onFinishHydration(callback);
  return () => {
    unsubscribeStart();
    unsubscribeFinish();
  };
}

/**
 * True once the persisted workspace has been read from localStorage. Always false
 * on the server and during hydration, so server and first client render agree.
 */
function useWorkspaceHydrated(): boolean {
  return useSyncExternalStore(
    subscribeHydration,
    () => useWorkspaceStore.persist.hasHydrated(),
    () => false,
  );
}

/** Unit separator: cannot appear in a folder name, so the key round-trips. */
const NAME_SEPARATOR = "\u001f";

/** Drops snapshots of vaults missing from `vaults` once the store has hydrated. */
function usePruneVaultSnapshots(vaults: string[] | undefined) {
  const hydrated = useWorkspaceHydrated();
  // Server props arrive as a new array on every navigation; compare by content.
  const vaultsKey = vaults?.join(NAME_SEPARATOR);
  useEffect(() => {
    if (!hydrated || vaultsKey === undefined) return;
    useWorkspaceStore
      .getState()
      .pruneVaultSnapshots(vaultsKey ? vaultsKey.split(NAME_SEPARATOR) : []);
  }, [hydrated, vaultsKey]);
}

export interface VaultSyncProps {
  /** Canonical (NFC) vault name from the URL: the source of truth. */
  vault: string;
  /** Every vault name from the server; snapshots of other vaults are dropped. */
  vaults?: string[];
  children: React.ReactNode;
}

/**
 * Loads `vault`'s workspace state into the store (after hydration) and renders
 * `children` only once the store is on that vault, so the previous vault's tabs
 * never render under this vault's URL. Until then (and in server HTML) it shows
 * the same loading placeholder as the layout's Suspense fallback.
 */
export function VaultSync({ vault, vaults, children }: VaultSyncProps) {
  const hydrated = useWorkspaceHydrated();
  const currentVault = useWorkspaceStore((s) => s.currentVault);

  useEffect(() => {
    if (!hydrated) return;
    useWorkspaceStore.getState().switchVault(vault);
  }, [hydrated, vault]);

  usePruneVaultSnapshots(vaults);

  if (!hydrated || currentVault !== vault) return <WorkspaceLoading />;
  return <>{children}</>;
}

/** Vault picker helper: prunes snapshots of deleted vaults; renders nothing. */
export function PruneVaultSnapshots({ vaults }: { vaults: string[] }) {
  usePruneVaultSnapshots(vaults);
  return null;
}
