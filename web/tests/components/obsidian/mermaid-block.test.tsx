/**
 * @vitest-environment jsdom
 */
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MermaidBlock } from "@/components/obsidian/mermaid-block";

const initialize = vi.fn();
const renderDiagram = vi.fn(async () => ({ svg: "<svg data-testid=\"diagram\"></svg>" }));

vi.mock("mermaid", () => ({
  default: { initialize, render: renderDiagram },
}));

vi.mock("next-themes", () => ({
  useTheme: () => ({ resolvedTheme: "light" }),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("MermaidBlock", () => {
  it("initializes Mermaid in strict security mode", async () => {
    render(<MermaidBlock code={"graph TD; A-->B;"} />);

    await waitFor(() => expect(screen.getByTestId("diagram")).toBeTruthy());
    expect(initialize).toHaveBeenCalledWith(
      expect.objectContaining({ securityLevel: "strict" })
    );
  });
});
