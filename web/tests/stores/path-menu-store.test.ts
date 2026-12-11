import { beforeEach, expect, it, vi } from "vitest";
import { usePathMenuStore } from "@/stores/path-menu-store";
import type { TreeNode } from "@/lib/obsidian/types";

const file: TreeNode = { type: "file", name: "Plan", slug: "Projects/Plan", path: "Projects/Plan.md" };
beforeEach(() => {
  usePathMenuStore.getState().close();
  usePathMenuStore.getState().setTree([file]);
});
const event = () => ({ preventDefault: vi.fn(), clientX: 42, clientY: 73 });
it("opens for a folder node with path target", () => {
  const e = event();
  expect(usePathMenuStore.getState().openPathMenu(e, { kind: "node", node: { type: "folder", name: "Projects", slug: "Projects", path: "Projects" } })).toBe(true);
  expect(e.preventDefault).toHaveBeenCalledOnce();
  expect(usePathMenuStore.getState()).toMatchObject({ open: true, x: 42, y: 73, target: { kind: "folder", path: "Projects" } });
});
it("resolves slug via index", () => {
  expect(usePathMenuStore.getState().openPathMenu(event(), { kind: "slug", slug: file.slug })).toBe(true);
  expect(usePathMenuStore.getState().target).toEqual({ kind: "file", path: "Projects/Plan.md", slug: "Projects/Plan", title: "Plan", fileKind: "note" });
});
it("does not preventDefault for unknown slug", () => {
  const e = event();
  expect(usePathMenuStore.getState().openPathMenu(e, { kind: "slug", slug: "missing" })).toBe(false);
  expect(e.preventDefault).not.toHaveBeenCalled();
  expect(usePathMenuStore.getState().open).toBe(false);
});
it("close resets open", () => {
  usePathMenuStore.getState().openPathMenu(event(), { kind: "slug", slug: file.slug });
  usePathMenuStore.getState().close();
  expect(usePathMenuStore.getState().open).toBe(false);
});
