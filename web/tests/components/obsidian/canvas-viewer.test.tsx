/**
 * @vitest-environment jsdom
 */
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { render } from "@/../tests/helpers/render-in-vault";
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
      "/v/demo/notes/guide"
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

  it("ignores deltaY === 0 wheel events, escapes marker IDs, and renders empty notes and other file types cleanly", () => {
    const parsed: ParsedCanvas = {
      bounds: { minX: 0, minY: 0, maxX: 600, maxY: 300, width: 600, height: 300 },
      nodes: [
        {
          id: "empty-note",
          type: "file",
          x: 0,
          y: 0,
          width: 200,
          height: 120,
          filePath: "empty.md",
          fileKind: "note",
          noteSlug: "empty",
          noteTitle: "Empty Note",
          html: "",
        },
        {
          id: "other-file",
          type: "file",
          x: 300,
          y: 0,
          width: 200,
          height: 120,
          filePath: "data.csv",
          fileKind: "other",
          assetUrl: "/api/v/demo/assets/data.csv",
        },
      ],
      edges: [
        {
          id: "edge (1)",
          fromNode: "empty-note",
          fromEnd: "none",
          toNode: "other-file",
          toEnd: "arrow",
        },
      ],
    };

    const { container } = render(
      <CanvasViewer canvas={sampleCanvas} parsed={parsed} />
    );

    expect(screen.queryByText("File not found")).toBeNull();
    expect(screen.getByRole("link", { name: "data.csv" })).toBeTruthy();

    const pathEl = container.querySelector("svg path[marker-end]");
    expect(pathEl?.getAttribute("marker-end")).toBe("url(#canvas-arrow-0)");

    const resetBtn = screen.getByRole("button", { name: "Reset zoom" });
    fireEvent.click(resetBtn);
    expect(resetBtn.textContent).toBe("100%");

    // Horizontal swipe (deltaY === 0) must not zoom out
    fireEvent.wheel(resetBtn.closest("div")!.parentElement!, {
      deltaX: 50,
      deltaY: 0,
    });
    expect(resetBtn.textContent).toBe("100%");
  });

  it("prevents browser page zoom on Ctrl+wheel and zooms the canvas instead", () => {
    const parsed: ParsedCanvas = {
      bounds: { minX: 0, minY: 0, maxX: 200, maxY: 100, width: 200, height: 100 },
      nodes: [{ id: "t", type: "text", x: 0, y: 0, width: 200, height: 100, html: "<p>hi</p>" }],
      edges: [],
    };
    render(<CanvasViewer canvas={sampleCanvas} parsed={parsed} />);
    const resetBtn = screen.getByRole("button", { name: "Reset zoom" });
    fireEvent.click(resetBtn);
    const viewport = resetBtn.closest("div")!.parentElement!;

    const event = new WheelEvent("wheel", {
      deltaY: -100,
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      viewport.dispatchEvent(event);
    });

    expect(event.defaultPrevented).toBe(true);
    expect(resetBtn.textContent).toBe("110%");
  });

  it("shows a placeholder for an unresolved file node", () => {
    const parsed: ParsedCanvas = {
      bounds: { minX: 0, minY: 0, maxX: 200, maxY: 100, width: 200, height: 100 },
      nodes: [
        { id: "u", type: "file", x: 0, y: 0, width: 200, height: 100, fileKind: "note" },
      ],
      edges: [],
    };
    render(<CanvasViewer canvas={sampleCanvas} parsed={parsed} />);
    expect(screen.getAllByText("Ghi chú không khả dụng").length).toBeGreaterThan(0);
    expect(screen.queryByText("File not found")).toBeNull();
  });
});

