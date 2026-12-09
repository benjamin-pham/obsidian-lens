import { render as rtlRender, type RenderOptions } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { VaultProvider } from "@/components/obsidian/vault-context";

export const TEST_VAULTS = [{ name: "demo" }, { name: "other" }];

/** `render` that wraps the tree in `<VaultProvider vault="demo">` (also on rerender). */
export function render(ui: ReactElement, options?: Omit<RenderOptions, "wrapper">) {
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <VaultProvider vault="demo" vaults={TEST_VAULTS}>
      {children}
    </VaultProvider>
  );
  return rtlRender(ui, { ...options, wrapper: Wrapper });
}
