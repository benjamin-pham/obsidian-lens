/**
 * @vitest-environment jsdom
 */
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VaultSwitcher } from "@/components/layout/vault-switcher";
import { VaultProvider } from "@/components/obsidian/vault-context";
import { render as rtlRender } from "@testing-library/react";

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
}));

if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}
if (typeof Element.prototype.getAnimations === "undefined") {
  Element.prototype.getAnimations = () => [];
}

function renderSwitcher() {
  return rtlRender(
    <VaultProvider vault="demo" vaults={[{ name: "demo" }, { name: "Dự án" }]}>
      <VaultSwitcher />
    </VaultProvider>
  );
}

async function openMenu() {
  const trigger = screen.getByRole("button", { name: /demo/ });
  fireEvent.mouseDown(trigger, { button: 0 });
  fireEvent.mouseUp(trigger, { button: 0 });
  fireEvent.click(trigger, { button: 0, detail: 1 });
  await screen.findByRole("menu");
}

describe("VaultSwitcher", () => {
  beforeEach(() => push.mockClear());
  afterEach(() => cleanup());

  it("shows the current vault in the trigger", () => {
    renderSwitcher();
    expect(screen.getByRole("button", { name: /demo/ })).toBeTruthy();
  });

  it("lists vaults and the all-vaults link", async () => {
    renderSwitcher();
    await openMenu();
    expect(screen.getByRole("menuitem", { name: "demo" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Dự án" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Tất cả vault…" })).toBeTruthy();
  });

  it("navigates to another vault", async () => {
    renderSwitcher();
    await openMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Dự án" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/v/D%E1%BB%B1%20%C3%A1n"));
  });

  it("does nothing when selecting the current vault", async () => {
    renderSwitcher();
    await openMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "demo" }));
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(push).not.toHaveBeenCalled();
  });

  it("goes to the picker from 'Tất cả vault…'", async () => {
    renderSwitcher();
    await openMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Tất cả vault…" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/"));
  });
});
