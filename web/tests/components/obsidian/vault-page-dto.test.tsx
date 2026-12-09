import { isValidElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import type { ObsidianCanvas, ObsidianNote, VaultIndex } from "@/lib/obsidian/types";

const mocks = vi.hoisted(() => ({
  getVaultIndex: vi.fn(),
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
}));

vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/navigation", () => ({ notFound: mocks.notFound }));
vi.mock("@/lib/obsidian/vault-registry", async (orig) => ({
  VaultNotFoundError: (await orig<typeof import("@/lib/obsidian/vault-registry")>())
    .VaultNotFoundError,
  getVaultIndex: mocks.getVaultIndex,
}));

import { VaultNotFoundError } from "@/lib/obsidian/vault-registry";
import {
  getCachedVaultIndex,
  toClientCanvas,
  toClientNote,
  VaultNotePage,
} from "@/components/obsidian/vault-page";

const note: ObsidianNote = {
  slug: "n",
  filePath: "n.md",
  title: "N",
  tags: ["t"],
  aliases: [],
  rawContent: "# N\n\n%%LEAK-MARKER%%\n",
  excerpt: "x",
  frontmatter: { a: 1 },
  wordCount: 1,
  charCount: 2,
};
const canvas: ObsidianCanvas = {
  slug: "c.canvas",
  filePath: "c.canvas",
  title: "C",
  rawJson: JSON.stringify({ nodes: [], edges: [], leak: "CANVAS-MARKER" }),
};

function index(): VaultIndex {
  return {
    notesBySlug: { n: note },
    canvasesBySlug: { "c.canvas": canvas },
    backlinksBySlug: {},
    outgoingLinksBySlug: {},
    assetsByName: {},
    tree: [],
    tagTree: [],
    graph: { nodes: [], links: [] },
  } as unknown as VaultIndex;
}

/** Collect props of every non-host (client/server component) element. */
function componentProps(node: ReactNode, out: unknown[] = []): unknown[] {
  if (Array.isArray(node)) {
    node.forEach((n) => componentProps(n, out));
  } else if (isValidElement(node)) {
    const props = node.props as { children?: ReactNode };
    if (typeof node.type !== "string") out.push(props);
    componentProps(props.children, out);
  }
  return out;
}

describe("client DTOs", () => {
  it("toClientNote blanks rawContent only", () => {
    expect(toClientNote(note)).toEqual({ ...note, rawContent: "" });
  });
  it("toClientCanvas blanks rawJson only", () => {
    expect(toClientCanvas(canvas)).toEqual({ ...canvas, rawJson: "" });
  });

  it("note page props never carry the raw source", async () => {
    mocks.getVaultIndex.mockResolvedValue(index());
    const tree = await VaultNotePage({ vault: "demo", noteSlug: "n" });
    const json = JSON.stringify(componentProps(tree));
    expect(json).toContain('"title":"N"');
    expect(json).not.toContain("LEAK-MARKER");
  });

  it("canvas page props never carry the raw JSON", async () => {
    mocks.getVaultIndex.mockResolvedValue(index());
    const tree = await VaultNotePage({ vault: "demo", noteSlug: "c.canvas" });
    const json = JSON.stringify(componentProps(tree));
    expect(json).toContain('"title":"C"');
    expect(json).not.toContain("CANVAS-MARKER");
  });
});

describe("getCachedVaultIndex", () => {
  it("loads the index of the named vault", async () => {
    mocks.getVaultIndex.mockResolvedValue(index());
    await getCachedVaultIndex("Sổ tay");
    expect(mocks.getVaultIndex).toHaveBeenLastCalledWith("Sổ tay");
  });

  it("calls notFound for an unknown vault", async () => {
    mocks.getVaultIndex.mockRejectedValue(new VaultNotFoundError());
    await expect(getCachedVaultIndex("nope")).rejects.toThrow("NEXT_NOT_FOUND");
    expect(mocks.notFound).toHaveBeenCalled();
  });

  it("rethrows other errors", async () => {
    mocks.getVaultIndex.mockRejectedValue(new Error("disk"));
    await expect(getCachedVaultIndex("broken")).rejects.toThrow("disk");
  });
});
