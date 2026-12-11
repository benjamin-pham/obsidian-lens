"use client";

import { create } from "zustand";
import { indexTreeFiles, targetFromNode, type PathMenuTarget, type TreeFileIndex } from "@/lib/obsidian/path-menu";
import type { TreeNode } from "@/lib/obsidian/types";

export type PathMenuRequest = { kind: "node"; node: TreeNode } | { kind: "slug"; slug: string };
interface PathMenuState {
  index: TreeFileIndex;
  open: boolean;
  x: number;
  y: number;
  target: PathMenuTarget | null;
  setTree(tree: TreeNode[]): void;
  openPathMenu(e: { preventDefault(): void; clientX: number; clientY: number }, req: PathMenuRequest): boolean;
  close(): void;
}

export const usePathMenuStore = create<PathMenuState>((set, get) => ({
  index: indexTreeFiles([]),
  open: false, x: 0, y: 0, target: null,
  setTree: (tree) => set({ index: indexTreeFiles(tree) }),
  openPathMenu: (e, req) => {
    const target = req.kind === "node" ? targetFromNode(req.node) : get().index.bySlug.get(req.slug);
    if (!target) return false;
    e.preventDefault();
    set({ open: true, x: e.clientX, y: e.clientY, target });
    return true;
  },
  close: () => set({ open: false }),
}));
