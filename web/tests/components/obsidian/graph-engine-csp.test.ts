/**
 * @vitest-environment jsdom
 */
import { describe, expect, it, vi } from "vitest";

const order: string[] = [];

vi.mock("pixi.js/unsafe-eval", () => {
  order.push("polyfill");
  return {};
});
vi.mock("pixi.js", () => {
  order.push("pixi");
  class Application {
    constructor() {
      order.push("Application");
    }
    async init() {
      throw new Error("stop after init starts");
    }
  }
  return { Application };
});

import { GraphEngine } from "@/components/obsidian/graph-engine";
import { createDefaultGraphSettings } from "@/lib/obsidian/graph-settings";

describe("graph-engine CSP-safe Pixi", () => {
  it("loads pixi.js/unsafe-eval before creating the Application", async () => {
    const engine = new GraphEngine(
      document.createElement("div"),
      createDefaultGraphSettings("global"),
      false
    );
    await engine.init().catch(() => undefined);
    expect(order.indexOf("polyfill")).toBeGreaterThanOrEqual(0);
    expect(order.indexOf("polyfill")).toBeLessThan(order.indexOf("Application"));
  });
});
