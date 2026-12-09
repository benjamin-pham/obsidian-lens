// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import RootNotFound from "@/app/not-found";
import VaultNotFound from "@/app/v/[vault]/not-found";

afterEach(cleanup);

// An unknown vault calls notFound() in the vault layout, which only the root
// boundary can catch; a missing note is caught by the vault segment.
describe.each([
  ["root", RootNotFound],
  ["vault segment", VaultNotFound],
])("%s not-found page", (_name, NotFound) => {
  it("links back to the vault picker", () => {
    render(<NotFound />);
    const link = screen.getByRole("link", { name: "Chọn vault khác" });
    expect(link.getAttribute("href")).toBe("/");
  });
});
