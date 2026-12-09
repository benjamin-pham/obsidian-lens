// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { useVault, useVaults, VaultProvider } from "@/components/obsidian/vault-context";

const vaults = [{ name: "demo" }, { name: "Sổ tay" }];
const wrapper = ({ children }: { children: ReactNode }) => (
  <VaultProvider vault="Sổ tay" vaults={vaults}>
    {children}
  </VaultProvider>
);

describe("VaultContext", () => {
  it("provides the current vault and the vault list", () => {
    expect(renderHook(() => useVault(), { wrapper }).result.current).toBe("Sổ tay");
    expect(renderHook(() => useVaults(), { wrapper }).result.current).toEqual(vaults);
  });

  it("useVault throws outside a provider", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => renderHook(() => useVault())).toThrow(/VaultProvider/);
    vi.restoreAllMocks();
  });
});
