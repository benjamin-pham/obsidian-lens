import { describe, expect, it } from "vitest";
import { buildSourcesSurface } from "@/lib/agent/a2ui";

type C = { id: string; component: string; text?: string; action?: unknown };

describe("buildSourcesSurface", () => {
  it("emits a Card per source with Text title, Text quote and Button action open_note", () => {
    const msgs = buildSourcesSurface("s1", [
      { path: "A.md", quote: "qa", heading: "H", title: "Alpha" },
      { path: "B.md", quote: "qb" },
    ]);
    expect(msgs[0]).toMatchObject({ version: "v0.9", createSurface: { surfaceId: "s1" } });
    const upd = msgs[1] as { updateComponents: { surfaceId: string; components: C[] } };
    expect(upd.updateComponents.surfaceId).toBe("s1");
    const cs = upd.updateComponents.components;
    expect(cs.filter((c) => c.component === "Card")).toHaveLength(2);
    expect(cs.find((c) => c.id === "s1-card-0")).toBeTruthy();
    const texts = cs.filter((c) => c.component === "Text").map((c) => c.text);
    expect(texts).toEqual(expect.arrayContaining(["Alpha", "qa", "B.md", "qb"]));
    const btns = cs.filter((c) => c.component === "Button");
    expect(btns).toHaveLength(2);
    expect(btns[0].action).toEqual({
      event: { name: "open_note", context: { path: "A.md", quote: "qa", heading: "H" } },
    });
    expect(btns[1].action).toEqual({
      event: { name: "open_note", context: { path: "B.md", quote: "qb" } },
    });
    const root = cs.find((c) => c.id === "root") as (C & { children?: string[] }) | undefined;
    expect(root?.component).toBe("Column");
    expect(root?.children).toEqual(["s1-card-0", "s1-card-1"]);
    expect(cs.filter((c) => c.id === "root")).toHaveLength(1);
  });
  it("buildSourcesSurface with [] emits nothing", () => {
    expect(buildSourcesSurface("s", [])).toEqual([]);
  });
});
