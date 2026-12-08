import { describe, expect, it } from "vitest";
import {
  createDefaultGraphSettings,
  GRAPH_GROUP_PRESET_COLORS,
  normalizeGraphSettings,
} from "@/lib/obsidian/graph-settings";

describe("graph-settings", () => {
  it("returns distinct defaults for global and local modes", () => {
    const globalDefaults = createDefaultGraphSettings("global");
    const localDefaults = createDefaultGraphSettings("local");

    expect(globalDefaults.forces.linkDistance).toBe(120);
    expect(globalDefaults.forces.repelForce).toBe(10);
    expect(globalDefaults.display.textFadeThreshold).toBe(0);
    expect(globalDefaults.filters.showOrphans).toBe(true);
    expect(globalDefaults.filters.showTags).toBe(false);

    expect(localDefaults.forces.linkDistance).toBe(90);
    expect(localDefaults.forces.repelForce).toBe(8);
    expect(localDefaults.display.nodeSize).toBe(1.1);
    expect(localDefaults.display.textFadeThreshold).toBe(-1);
    expect(localDefaults.filters.depth).toBe(1);
    expect(localDefaults.filters.showIncoming).toBe(true);
    expect(localDefaults.filters.showOutgoing).toBe(true);
    expect(GRAPH_GROUP_PRESET_COLORS.length).toBeGreaterThanOrEqual(6);
  });

  it("normalizes corrupted, partial, and out-of-range settings safely", () => {
    const normalized = normalizeGraphSettings(
      {
        filters: { searchQuery: " #dev ", depth: 99, showTags: "yes" },
        groups: [
          { id: "g1", query: "#dev", color: "#ff0000" },
          { id: "", query: "#bad", color: 123 },
          null,
        ],
        display: {
          showArrows: true,
          textFadeThreshold: 99,
          nodeSize: Number.NaN,
          linkThickness: 0,
        },
        forces: {
          centerForce: -5,
          repelForce: 999,
          linkForce: 2,
          linkDistance: 10,
        },
      },
      "local"
    );

    expect(normalized.filters.searchQuery).toBe(" #dev ");
    expect(normalized.filters.depth).toBe(1);
    expect(normalized.filters.showTags).toBe(false);
    expect(normalized.filters.showIncoming).toBe(true);
    expect(normalized.groups).toEqual([{ id: "g1", query: "#dev", color: "#ff0000" }]);
    expect(normalized.display.showArrows).toBe(true);
    expect(normalized.display.textFadeThreshold).toBe(3);
    expect(normalized.display.nodeSize).toBe(1.1);
    expect(normalized.display.linkThickness).toBe(0.5);
    expect(normalized.forces.centerForce).toBe(0);
    expect(normalized.forces.repelForce).toBe(20);
    expect(normalized.forces.linkForce).toBe(1);
    expect(normalized.forces.linkDistance).toBe(30);
  });
});
