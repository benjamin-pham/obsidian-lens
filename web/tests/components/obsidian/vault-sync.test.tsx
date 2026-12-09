// @vitest-environment jsdom
import { act, cleanup, render as rtlRender, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "@/../tests/helpers/render-in-vault";
import { TabBar } from "@/components/layout/tab-bar";
import {
  PruneVaultSnapshots,
  VaultSync,
} from "@/components/obsidian/vault-sync";
import { useWorkspaceStore } from "@/stores/workspace-store";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

const NOTES = [
  { slug: "x-note", title: "X Note", tags: [], aliases: [], excerpt: "" },
  { slug: "y-note", title: "Y Note", tags: [], aliases: [], excerpt: "" },
];

/** Records the tab titles every render of the gated subtree sees. */
const seenTitles: string[] = [];
function TabProbe() {
  const openTabs = useWorkspaceStore((s) => s.openTabs);
  for (const tab of openTabs) seenTitles.push(tab.title);
  return null;
}

function setUpVaultX() {
  const store = useWorkspaceStore.getState();
  useWorkspaceStore.setState({ currentVault: null, vaultSnapshots: {}, openTabs: [] });
  store.switchVault("x");
  store.syncActiveNote("x-note", "X Note");
}

describe("VaultSync", () => {
  beforeEach(() => {
    localStorage.clear();
    seenTitles.length = 0;
    setUpVaultX();
  });

  afterEach(() => {
    cleanup();
  });

  it("never renders the previous vault's tabs under the new vault", async () => {
    await act(async () => {
      render(
        <VaultSync vault="y">
          <TabProbe />
          <TabBar currentSlug="" currentTitle="" notes={NOTES} />
        </VaultSync>,
      );
    });

    expect(useWorkspaceStore.getState().currentVault).toBe("y");
    expect(seenTitles).not.toContain("X Note");
    expect(screen.queryByText("X Note")).toBeNull();
    expect(screen.getByRole("button", { name: "Go back" })).toBeTruthy();
  });

  it("restores the vault's tabs when navigating back", async () => {
    const view = render(
      <VaultSync vault="y">
        <TabBar currentSlug="" currentTitle="" notes={NOTES} />
      </VaultSync>,
    );
    await act(async () => {});
    act(() => {
      useWorkspaceStore.getState().syncActiveNote("y-note", "Y Note");
    });
    expect(screen.getByText("Y Note")).toBeTruthy();

    await act(async () => {
      view.rerender(
        <VaultSync vault="x">
          <TabProbe />
          <TabBar currentSlug="" currentTitle="" notes={NOTES} />
        </VaultSync>,
      );
    });
    expect(useWorkspaceStore.getState().currentVault).toBe("x");
    expect(screen.getByText("X Note")).toBeTruthy();
    expect(screen.queryByText("Y Note")).toBeNull();
    expect(seenTitles).not.toContain("Y Note");
  });

  it("renders children when the store is already on the vault", async () => {
    await act(async () => {
      render(
        <VaultSync vault="x">
          <span>child</span>
        </VaultSync>,
      );
    });
    expect(screen.getByText("child")).toBeTruthy();
    expect(useWorkspaceStore.getState().openTabs).toEqual([
      { slug: "x-note", title: "X Note" },
    ]);
  });

  it("shows the loading fallback, never the old vault's tabs, until hydrated and synced", async () => {
    let finishHydration: () => void = () => {};
    const hasHydrated = vi
      .spyOn(useWorkspaceStore.persist, "hasHydrated")
      .mockReturnValue(false);
    const onFinish = vi
      .spyOn(useWorkspaceStore.persist, "onFinishHydration")
      .mockImplementation((listener) => {
        finishHydration = () => listener(useWorkspaceStore.getState());
        return () => {};
      });
    try {
      await act(async () => {
        rtlRender(
          <VaultSync vault="y">
            <TabProbe />
            <span>child</span>
          </VaultSync>,
        );
      });
      expect(useWorkspaceStore.getState().currentVault).toBe("x");
      expect(screen.queryByText("child")).toBeNull();
      expect(screen.getByText("Loading workspace…")).toBeTruthy();

      hasHydrated.mockReturnValue(true);
      await act(async () => {
        finishHydration();
      });
      expect(useWorkspaceStore.getState().currentVault).toBe("y");
      expect(screen.getByText("child")).toBeTruthy();
      expect(screen.queryByText("Loading workspace…")).toBeNull();
      expect(seenTitles).not.toContain("X Note");
    } finally {
      hasHydrated.mockRestore();
      onFinish.mockRestore();
    }
  });

  it("prunes snapshots of vaults missing from the server list", async () => {
    useWorkspaceStore.getState().switchVault("gone");
    useWorkspaceStore.getState().switchVault("x");
    expect(Object.keys(useWorkspaceStore.getState().vaultSnapshots)).toContain("gone");

    await act(async () => {
      rtlRender(
        <VaultSync vault="y" vaults={["x", "y"]}>
          <span>child</span>
        </VaultSync>,
      );
    });
    expect(Object.keys(useWorkspaceStore.getState().vaultSnapshots)).toEqual(["x"]);
  });
});

describe("PruneVaultSnapshots", () => {
  beforeEach(() => {
    localStorage.clear();
    setUpVaultX();
  });

  afterEach(() => {
    cleanup();
  });

  it("drops snapshots of vaults that no longer exist and renders nothing", async () => {
    useWorkspaceStore.getState().switchVault("y");
    useWorkspaceStore.getState().switchVault("z");
    let container!: HTMLElement;
    await act(async () => {
      ({ container } = rtlRender(<PruneVaultSnapshots vaults={["y"]} />));
    });
    expect(container.innerHTML).toBe("");
    expect(Object.keys(useWorkspaceStore.getState().vaultSnapshots)).toEqual(["y"]);
  });
});

describe("VaultSync fallback", () => {
  beforeEach(() => {
    localStorage.clear();
    seenTitles.length = 0;
    setUpVaultX();
  });

  afterEach(() => {
    cleanup();
  });

  it("renders the loading fallback in server HTML (not hydrated)", async () => {
    const { renderToString } = await import("react-dom/server");
    const html = renderToString(
      <VaultSync vault="x">
        <span>child</span>
      </VaultSync>,
    );
    expect(html).toContain("Loading workspace…");
    expect(html).not.toContain("child");
  });
});

