/**
 * @vitest-environment jsdom
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { CanvasViewer } from "@/components/obsidian/canvas-viewer";
import type { ObsidianCanvas, ParsedCanvas } from "@/lib/obsidian/types";

if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

const sampleCanvas: ObsidianCanvas = {
  slug: "Board.canvas",
  filePath: "Board.canvas",
  title: "Board",
  rawJson: "{}",
};

describe("CanvasViewer", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders group, text, file, link nodes, SVG edges with labels, and zoom controls", () => {
    const parsed: ParsedCanvas = {
      bounds: { minX: 0, minY: 0, maxX: 800, maxY: 400, width: 800, height: 400 },
      nodes: [
        {
          id: "g1",
          type: "group",
          x: 0,
          y: 0,
          width: 800,
          height: 400,
          label: "Core Group",
        },
        {
          id: "t1",
          type: "text",
          x: 20,
          y: 40,
          width: 200,
          height: 120,
          html: "<p>Hello Card</p>",
        },
        {
          id: "f1",
          type: "file",
          x: 300,
          y: 40,
          width: 240,
          height: 160,
          filePath: "guide.md",
          fileKind: "note",
          noteSlug: "guide",
          noteTitle: "Guide Note",
          html: "<p>Guide Body</p>",
        },
        {
          id: "l1",
          type: "link",
          x: 580,
          y: 40,
          width: 200,
          height: 90,
          url: "https://obsidian.md",
        },
      ],
      edges: [
        {
          id: "e1",
          fromNode: "t1",
          fromEnd: "none",
          toNode: "f1",
          toEnd: "arrow",
          label: "links to",
        },
      ],
    };

    const { container } = render(
      <CanvasViewer canvas={sampleCanvas} parsed={parsed} />
    );

    expect(screen.getByText("Core Group")).toBeTruthy();
    expect(screen.getByText("Hello Card")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Guide Note" }).getAttribute("href")).toBe(
      "/notes/guide"
    );
    expect(screen.getByText("Guide Body")).toBeTruthy();
    expect(screen.getByRole("link", { name: /obsidian\.md/i }).getAttribute("href")).toBe(
      "https://obsidian.md"
    );
    expect(screen.getByText("links to")).toBeTruthy();
    expect(container.querySelector("svg path")).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Reset zoom" }));
    expect(screen.getByRole("button", { name: "Reset zoom" }).textContent).toBe(
      "100%"
    );
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(screen.getByRole("button", { name: "Reset zoom" }).textContent).toBe(
      "120%"
    );
    fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
    expect(screen.getByRole("button", { name: "Reset zoom" }).textContent).toBe(
      "100%"
    );
  });

  it("renders invalid JSON and empty canvas states safely", () => {
    const { rerender } = render(
      <CanvasViewer
        canvas={sampleCanvas}
        parsed={{ nodes: [], edges: [], bounds: null, invalidJson: true }}
      />
    );
    expect(screen.getByText(/invalid \.canvas json/i)).toBeTruthy();

    rerender(
      <CanvasViewer
        canvas={sampleCanvas}
        parsed={{ nodes: [], edges: [], bounds: null }}
      />
    );
    expect(screen.getByText(/this canvas is empty/i)).toBeTruthy();
  });
});
