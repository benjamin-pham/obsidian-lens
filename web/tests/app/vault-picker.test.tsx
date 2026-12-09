// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ listVaults: vi.fn() }));

vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("@/lib/obsidian/vault-registry", () => ({ listVaults: mocks.listVaults }));

import { metadata, VaultPicker } from "@/app/page";
import { useWorkspaceStore } from "@/stores/workspace-store";

afterEach(() => {
  cleanup();
  mocks.listVaults.mockReset();
});

describe("vault picker", () => {
  it("is titled Knowledge", () => {
    expect(metadata.title).toBe("Knowledge");
  });

  it("renders one link per vault", async () => {
    mocks.listVaults.mockResolvedValue([{ name: "demo" }, { name: "Sổ tay" }]);
    render(await VaultPicker());
    const links = screen.getAllByRole("link");
    expect(links).toHaveLength(2);
    expect(links[0].getAttribute("href")).toBe("/v/demo");
    expect(links[0].textContent).toContain("demo");
    expect(links[1].getAttribute("href")).toBe(`/v/${encodeURIComponent("Sổ tay")}`);
    expect(links[1].textContent).toContain("Sổ tay");
    expect(screen.queryByText("Chưa có vault nào trong knowledge/")).toBeNull();
  });

  it("shows the empty state when there is no vault", async () => {
    mocks.listVaults.mockResolvedValue([]);
    const { container } = render(await VaultPicker());
    expect(container.textContent).toContain("Chưa có vault nào trong knowledge/");
    expect(screen.queryAllByRole("link")).toHaveLength(0);
  });

  it("prunes saved workspace state of vaults that no longer exist", async () => {
    useWorkspaceStore.setState({ currentVault: null, vaultSnapshots: {} });
    useWorkspaceStore.getState().switchVault("gone");
    useWorkspaceStore.getState().switchVault("demo");
    useWorkspaceStore.getState().switchVault("kept");
    expect(Object.keys(useWorkspaceStore.getState().vaultSnapshots).sort()).toEqual([
      "demo",
      "gone",
    ]);

    mocks.listVaults.mockResolvedValue([{ name: "demo" }, { name: "kept" }]);
    const ui = await VaultPicker();
    await act(async () => {
      render(ui);
    });
    expect(Object.keys(useWorkspaceStore.getState().vaultSnapshots)).toEqual(["demo"]);
  });
});
