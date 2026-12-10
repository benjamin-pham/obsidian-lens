// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import RootError from "@/app/error";
import VaultError from "@/app/v/[vault]/error";
import { ErrorState } from "@/components/layout/error-state";

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("ErrorState", () => {
  it("shows an English heading and a link to the vault picker", () => {
    render(<ErrorState error={new Error("boom")} retry={() => {}} />);
    expect(screen.getByRole("heading", { level: 1, name: "Something went wrong" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "All vaults" }).getAttribute("href")).toBe("/");
  });

  it("Try again calls retry", () => {
    const retry = vi.fn();
    render(<ErrorState error={new Error("boom")} retry={retry} />);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("shows the server digest when present", () => {
    const error = Object.assign(new Error("hidden"), { digest: "abc123" });
    render(<ErrorState error={error} retry={() => {}} />);
    expect(screen.getByText("abc123")).toBeTruthy();
  });

  it("handles a non-Error thrown value without a digest", () => {
    render(<ErrorState error="plain string" retry={() => {}} />);
    expect(screen.queryByText(/Error ID/)).toBeNull();
    expect(console.error).toHaveBeenCalledWith("plain string");
  });

  it("does not leak the error message into the page", () => {
    render(<ErrorState error={new Error("secret details")} retry={() => {}} />);
    expect(screen.queryByText(/secret details/)).toBeNull();
  });
});

describe.each([
  ["root", RootError],
  ["vault segment", VaultError],
])("%s error boundary", (_name, Boundary) => {
  it("renders ErrorState wired to retry", () => {
    const retry = vi.fn();
    render(<Boundary error={new Error("x")} retry={retry} />);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledTimes(1);
  });
});
