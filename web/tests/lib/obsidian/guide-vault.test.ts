import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { parseCanvasFile } from "@/lib/obsidian/canvas";
import { parseNoteMarkdown } from "@/lib/obsidian/parser";
import type { VaultIndex } from "@/lib/obsidian/types";
import { buildVaultIndex } from "@/lib/obsidian/vault";
import { KNOWLEDGE_ROOT, listVaults } from "@/lib/obsidian/vault-registry";

describe("knowledge/guide vault integrity", () => {
  const guideDir = path.resolve(KNOWLEDGE_ROOT, "guide");
  let index: VaultIndex;

  beforeAll(async () => {
    index = await buildVaultIndex(guideDir, "guide");
  });

  it("is discovered by listVaults as 'guide'", async () => {
    const vaults = await listVaults();
    expect(vaults.map((v) => v.name)).toContain("guide");
  });

  it("indexes all 24 markdown notes and 1 overview canvas", () => {
    expect(Object.keys(index.notesBySlug)).toHaveLength(24);
    expect(Object.keys(index.canvasesBySlug)).toEqual([
      "Bản đồ tổng quan.canvas",
    ]);
  });

  it("gives every note valid frontmatter metadata", () => {
    for (const [slug, note] of Object.entries(index.notesBySlug)) {
      expect(note.frontmatter.title, `missing title in ${slug}`).toBeTruthy();
      expect(note.frontmatter.type, `missing type in ${slug}`).toBeTruthy();
      expect(
        note.frontmatter.audience,
        `missing audience in ${slug}`
      ).toBeTruthy();
      expect(
        Array.isArray(note.frontmatter.tags) && note.frontmatter.tags.length > 0,
        `missing tags in ${slug}`
      ).toBe(true);
      expect(
        Array.isArray(note.frontmatter.aliases) &&
          note.frontmatter.aliases.length > 0,
        `missing aliases in ${slug}`
      ).toBe(true);
    }
  });

  it("parses every note with zero unresolved links, broken embeds, or embed-limit hits", async () => {
    for (const [slug, note] of Object.entries(index.notesBySlug)) {
      const parsed = await parseNoteMarkdown(note.rawContent, slug, index);
      expect(
        parsed.html.includes('data-unresolved="true"'),
        `unresolved link/embed found in ${slug}`
      ).toBe(false);
      expect(
        parsed.html.includes("obsidian-embed-missing"),
        `missing embed found in ${slug}`
      ).toBe(false);
      expect(
        parsed.html.includes("embed-limit"),
        `embed limit hit in ${slug}`
      ).toBe(false);
    }
  });

  it("renders Phòng trưng bày cú pháp with stripped comments, resolved embeds, and SVG asset", async () => {
    const slug = "04 Mẫu & Trưng bày/Phòng trưng bày cú pháp";
    const note = index.notesBySlug[slug];
    expect(note).toBeDefined();

    const parsed = await parseNoteMarkdown(note.rawContent, slug, index);
    expect(parsed.html).not.toContain(
      "Ghi chú ẩn này sẽ không hiển thị trên Obsidian Lens"
    );
    expect(parsed.html).toContain(
      "nhúng trực tiếp sang trang khác bằng cú pháp"
    );
    expect(parsed.html).toContain(
      "đoạn văn độc lập được gắn mã định danh khối"
    );
    expect(parsed.html).toContain("kien-truc-obsidian-lens.svg");
  });

  it("parses Bản đồ tổng quan.canvas with valid file targets and edges", async () => {
    const canvas = index.canvasesBySlug["Bản đồ tổng quan.canvas"];
    expect(canvas).toBeDefined();

    const parsed = await parseCanvasFile(canvas, index);
    const nodeIds = new Set(parsed.nodes.map((n) => n.id));
    expect(parsed.nodes.length).toBeGreaterThan(0);
    expect(parsed.edges.length).toBeGreaterThan(0);

    for (const node of parsed.nodes) {
      if (node.type === "file") {
        expect(
          Boolean(node.noteSlug || node.assetUrl),
          `unresolved canvas file node ${node.id}: ${node.file}`
        ).toBe(true);
      }
    }

    for (const edge of parsed.edges) {
      expect(nodeIds.has(edge.fromNode), `bad edge fromNode ${edge.fromNode}`).toBe(true);
      expect(nodeIds.has(edge.toNode), `bad edge toNode ${edge.toNode}`).toBe(true);
    }
  });

  it("has zero orphan notes in the vault graph", () => {
    const connected = new Set<string>();
    for (const link of index.graph.links) {
      const source = typeof link.source === "string" ? link.source : link.source.id;
      const target = typeof link.target === "string" ? link.target : link.target.id;
      connected.add(source);
      connected.add(target);
    }

    const orphans = Object.keys(index.notesBySlug).filter(
      (slug) => !connected.has(slug)
    );
    expect(orphans).toEqual([]);
  });
});
