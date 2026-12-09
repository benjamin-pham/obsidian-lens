"use client";

import { createContext, useContext, useMemo } from "react";
import type { VaultInfo } from "@/lib/obsidian/vault-registry";

interface VaultContextValue {
  vault: string;
  vaults: VaultInfo[];
}

const VaultContext = createContext<VaultContextValue | null>(null);

export interface VaultProviderProps {
  /** Canonical (NFC) name of the vault being browsed. */
  vault: string;
  /** Every vault in `knowledge/`, for the vault switcher. */
  vaults: VaultInfo[];
  children: React.ReactNode;
}

export function VaultProvider({ vault, vaults, children }: VaultProviderProps) {
  const value = useMemo(() => ({ vault, vaults }), [vault, vaults]);
  return <VaultContext.Provider value={value}>{children}</VaultContext.Provider>;
}

function useVaultContext(): VaultContextValue {
  const value = useContext(VaultContext);
  if (!value) {
    throw new Error("useVault/useVaults must be used inside a VaultProvider");
  }
  return value;
}

/** The current vault name (canonical NFC), from the `/v/[vault]` route. */
export function useVault(): string {
  return useVaultContext().vault;
}

/** Every vault in `knowledge/`, as listed by the server. */
export function useVaults(): VaultInfo[] {
  return useVaultContext().vaults;
}
