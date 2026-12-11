// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import {
  computeAnimationOrder,
  GraphEngine,
} from "@/components/obsidian/graph-engine";
import type { PreparedGraphNode } from "@/lib/obsidian/graph-filter";
import { createDefaultGraphSettings } from "@/lib/obsidian/graph-settings";

function makeNode(id: string, degree: number): PreparedGraphNode {
  return {
    id,
    name: id,
    title: id,
    slug: id,
    tags: [],
    folder: "",
    kind: "note",
    degree,
  };
}

describe("graph-engine", () => {
  it("computes deterministic timelapse animation order from highest-degree hub outward", () => {
    const nodes = [
      makeNode("leaf", 1),
      makeNode("hub", 2),
      makeNode("mid", 2),
      makeNode("orphan", 0),
    ];
    const links = [
      { source: "hub", target: "mid" },
      { source: "mid", target: "leaf" },
    ];

    const order = computeAnimationOrder(nodes, links);
    expect(order[0]).toBe("hub");
    expect(order).toHaveLength(4);
    expect(new Set(order).size).toBe(4);
    expect(order[order.length - 1]).toBe("orphan");
  });

  it("handles destroy() before init() completes without throwing", async () => {
    const container = document.createElement("div");
    const engine = new GraphEngine(
      container,
      createDefaultGraphSettings("global"),
      false
    );
    const initPromise = engine.init();
    engine.destroy();
    await expect(initPromise).resolves.toBeUndefined();
  });
});

describe("graph context menu", () => {
  it.each(["note", "canvas"] as const)("opens the menu for a %s at client coordinates", (kind) => {
    const onContextMenuNode = vi.fn().mockReturnValue(true);
    const engine = new GraphEngine(document.createElement("div"), createDefaultGraphSettings("global"), false, { onContextMenuNode });
    const node = { ...makeNode("a", 1), kind };
    const hitTest = vi.spyOn(engine as unknown as { hitTest(x: number, y: number): PreparedGraphNode | null }, "hitTest").mockReturnValue(node);
    const event = new MouseEvent("contextmenu", { clientX: 110, clientY: 220, cancelable: true });

    engine.handleContextMenu(event, { left: 100, top: 200 });

    expect(hitTest).toHaveBeenCalledWith(10, 20);
    expect(onContextMenuNode).toHaveBeenCalledWith(node, 110, 220);
    expect(event.defaultPrevented).toBe(true);
    engine.destroy();
  });

  it.each(["declines", "is absent"] as const)("keeps the native menu when the callback %s", (behavior) => {
    const onContextMenuNode = behavior === "declines" ? vi.fn().mockReturnValue(false) : undefined;
    const engine = new GraphEngine(document.createElement("div"), createDefaultGraphSettings("global"), false, { onContextMenuNode });
    const node = makeNode("a", 1);
    vi.spyOn(engine as unknown as { hitTest(x: number, y: number): PreparedGraphNode | null }, "hitTest").mockReturnValue(node);
    const event = new MouseEvent("contextmenu", { clientX: 10, clientY: 20, cancelable: true });

    engine.handleContextMenu(event, { left: 0, top: 0 });

    if (onContextMenuNode) expect(onContextMenuNode).toHaveBeenCalledWith(node, 10, 20);
    expect(event.defaultPrevented).toBe(false);
    engine.destroy();
  });

  it.each(["miss", "tag"] as const)("keeps the native menu on a %s", (hit) => {
    const onContextMenuNode = vi.fn().mockReturnValue(true);
    const engine = new GraphEngine(document.createElement("div"), createDefaultGraphSettings("global"), false, { onContextMenuNode });
    vi.spyOn(engine as unknown as { hitTest(x: number, y: number): PreparedGraphNode | null }, "hitTest")
      .mockReturnValue(hit === "miss" ? null : { ...makeNode("tag:dev", 1), kind: "tag" });
    const event = new MouseEvent("contextmenu", { clientX: 10, clientY: 20, cancelable: true });

    engine.handleContextMenu(event, { left: 0, top: 0 });

    expect(onContextMenuNode).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
    engine.destroy();
  });

  it("registers the canvas listener and removes it on destroy", () => {
    const onContextMenuNode = vi.fn().mockReturnValue(true);
    const engine = new GraphEngine(document.createElement("div"), createDefaultGraphSettings("global"), false, { onContextMenuNode });
    const canvas = document.createElement("canvas");
    vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue({ left: 100, top: 200 } as DOMRect);
    const internals = engine as unknown as { app: unknown; setupPointerEvents(): void; hitTest(x: number, y: number): PreparedGraphNode | null };
    internals.app = { canvas, ticker: { remove: vi.fn() }, destroy: vi.fn() };
    const node = makeNode("a", 1);
    const hitTest = vi.spyOn(internals, "hitTest").mockReturnValue(node);
    internals.setupPointerEvents();

    const event = new MouseEvent("contextmenu", { clientX: 110, clientY: 220, cancelable: true });
    canvas.dispatchEvent(event);
    expect(onContextMenuNode).toHaveBeenCalledWith(node, 110, 220);
    expect(hitTest).toHaveBeenCalledWith(10, 20);
    expect(event.defaultPrevented).toBe(true);

    engine.destroy();
    onContextMenuNode.mockClear();
    const afterDestroy = new MouseEvent("contextmenu", { cancelable: true });
    canvas.dispatchEvent(afterDestroy);
    expect(onContextMenuNode).not.toHaveBeenCalled();
    expect(afterDestroy.defaultPrevented).toBe(false);
  });
});
