// @vitest-environment jsdom
import { render, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const initialize = vi.fn();
const renderFn = vi.fn(async () => ({
  svg: '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://x/y.png"/></svg>',
}));
vi.mock("mermaid", () => ({ default: { initialize, render: renderFn } }));
vi.mock("next-themes", () => ({ useTheme: () => ({ resolvedTheme: "light" }) }));

import { MermaidBlock } from "@/components/obsidian/mermaid-block";

describe("MermaidBlock variant=chat", () => {
  it("disables html labels and filters the svg", async () => {
    const { container } = render(<MermaidBlock code="graph TD; A-->B" variant="chat" />);
    await waitFor(() => expect(renderFn).toHaveBeenCalled());
    expect(initialize).toHaveBeenCalledWith(
      expect.objectContaining({
        securityLevel: "strict",
        htmlLabels: false,
        flowchart: { htmlLabels: false },
      }),
    );
    await waitFor(() => expect(container.querySelector("svg")).not.toBeNull());
    expect(container.innerHTML).not.toContain("https://x");
  });
});
