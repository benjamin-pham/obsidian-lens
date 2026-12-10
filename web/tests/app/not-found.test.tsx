// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import RootNotFound from "@/app/not-found";
import VaultNotFound from "@/app/v/[vault]/not-found";

const router = vi.hoisted(() => ({ back: vi.fn(), push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

// An unknown vault calls notFound() in the vault layout, which only the root
// boundary can catch; a missing note is caught by the vault segment.
describe.each([
  ["root", RootNotFound],
  ["vault segment", VaultNotFound],
])("%s not-found page", (_name, NotFound) => {
  it("shows the 404 heading in English", () => {
    render(<NotFound />);
    expect(screen.getByText("404")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1, name: "Page not found" })).toBeTruthy();
  });

  it("links back to the vault picker", () => {
    render(<NotFound />);
    const link = screen.getByRole("link", { name: "All vaults" });
    expect(link.getAttribute("href")).toBe("/");
  });

  it("Go back navigates back in history", () => {
    render(<NotFound />);
    fireEvent.click(screen.getByRole("button", { name: "Go back" }));
    if (window.history.length > 1) expect(router.back).toHaveBeenCalledTimes(1);
    else expect(router.push).toHaveBeenCalledWith("/");
  });
});
