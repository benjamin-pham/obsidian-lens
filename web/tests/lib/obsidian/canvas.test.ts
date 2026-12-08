import { describe, expect, it } from "vitest";
import { parseCanvasFile } from "@/lib/obsidian/canvas";
import type { ObsidianCanvas, ObsidianNote, VaultIndex } from "@/lib/obsidian/types";

function makeNote(slug: string, rawContent: string): ObsidianNote {
  return {
    slug,
    filePath: `${slug}.md`,
    title: slug,
    tags: [],
    aliases: [],
    rawContent,
    excerpt: "",
    frontmatter: {},
    wordCount: 5,
    charCount: 20,
  };
}

function makeIndex(
  notes: ObsidianNote[],
  assetsByName: Record<string, string> = {}
): VaultIndex {
  const notesBySlug: Record<string, ObsidianNote> = {};
  for (const n of notes) notesBySlug[n.slug] = n;
  return {
    notesBySlug,
    canvasesBySlug: {},
    tree: [],
    backlinksBySlug: {},
    outgoingLinksBySlug: {},
    unlinkedMentionsBySlug: {},
    tagTree: [],
    graph: { nodes: [], links: [] },
    assetsByName,
  };
}

describe("parseCanvasFile", () => {
  it("parses text, file (note+subpath & assets), link (blocking javascript:), and group nodes sorted first", async () => {
    const index = makeIndex(
      [
        makeNote(
          "guide",
          "# Intro\nIntro body\n\n## Details\nDetail ==highlight== here.\n\n## End\nEnd"
        ),
      ],
      { "pic.png": "assets/pic.png", "doc.pdf": "docs/doc.pdf" }
    );

    const canvas: ObsidianCanvas = {
      slug: "Board.canvas",
      filePath: "Board.canvas",
      title: "Board",
      rawJson: JSON.stringify({
        nodes: [
          {
            id: "n-text",
            type: "text",
            x: 100,
            y: 100,
            width: 240,
            height: 120,
            text: "Hello **Canvas**",
            color: "4",
          },
          {
            id: "n-note",
            type: "file",
            x: 400,
            y: 100,
            width: 300,
            height: 200,
            file: "guide.md",
            subpath: "#Details",
          },
          {
            id: "n-img",
            type: "file",
            x: 400,
            y: 350,
            width: 200,
            height: 150,
            file: "pic.png",
          },
          {
            id: "n-pdf",
            type: "file",
            x: 700,
            y: 350,
            width: 200,
            height: 150,
            file: "doc.pdf",
            subpath: "#page=2",
          },
          {
            id: "n-link-ok",
            type: "link",
            x: 750,
            y: 100,
            width: 220,
            height: 80,
            url: "https://obsidian.md",
          },
          {
            id: "n-link-xss",
            type: "link",
            x: 750,
            y: 200,
            width: 220,
            height: 80,
            url: "javascript:alert(1)",
          },
          {
            id: "n-group",
            type: "group",
            x: 50,
            y: 50,
            width: 1000,
            height: 500,
            label: "Architecture",
          },
        ],
        edges: [
          {
            id: "e1",
            fromNode: "n-text",
            toNode: "n-note",
            label: "flows to",
          },
          {
            id: "e-orphan",
            fromNode: "n-text",
            toNode: "missing-node",
          },
        ],
      }),
    };

    const parsed = await parseCanvasFile(canvas, index);

    expect(parsed.invalidJson).toBeUndefined();
    // group node sorted first
    expect(parsed.nodes[0].id).toBe("n-group");
    expect(parsed.nodes.find((n) => n.id === "n-text")?.html).toContain(
      "<strong>Canvas</strong>"
    );

    const noteNode = parsed.nodes.find((n) => n.id === "n-note");
    expect(noteNode?.fileKind).toBe("note");
    expect(noteNode?.noteSlug).toBe("guide");
    expect(noteNode?.html).toContain('<mark class="obsidian-highlight">highlight</mark>');
    expect(noteNode?.html).not.toContain("Intro body");

    const imgNode = parsed.nodes.find((n) => n.id === "n-img");
    expect(imgNode?.fileKind).toBe("image");
    expect(imgNode?.assetUrl).toBe("/api/assets/assets/pic.png");

    const pdfNode = parsed.nodes.find((n) => n.id === "n-pdf");
    expect(pdfNode?.fileKind).toBe("pdf");
    expect(pdfNode?.assetUrl).toBe("/api/assets/docs/doc.pdf#page=2");

    expect(parsed.nodes.find((n) => n.id === "n-link-ok")?.url).toBe(
      "https://obsidian.md"
    );
    expect(
      parsed.nodes.find((n) => n.id === "n-link-xss")?.url
    ).toBeUndefined();

    expect(parsed.edges).toEqual([
      {
        id: "e1",
        fromNode: "n-text",
        fromEnd: "none",
        toNode: "n-note",
        toEnd: "arrow",
        label: "flows to",
      },
    ]);

    expect(parsed.bounds).toEqual({
      minX: 50,
      minY: 50,
      maxX: 1050,
      maxY: 550,
      width: 1000,
      height: 500,
    });
  });

  it("handles malformed JSON safely and does not expose missing/draft notes", async () => {
    const index = makeIndex([]);
    const broken: ObsidianCanvas = {
      slug: "Broken.canvas",
      filePath: "Broken.canvas",
      title: "Broken",
      rawJson: "{ invalid json",
    };

    const brokenParsed = await parseCanvasFile(broken, index);
    expect(brokenParsed).toEqual({
      nodes: [],
      edges: [],
      bounds: null,
      invalidJson: true,
    });

    const withDraft: ObsidianCanvas = {
      slug: "DraftRef.canvas",
      filePath: "DraftRef.canvas",
      title: "DraftRef",
      rawJson: JSON.stringify({
        nodes: [
          {
            id: "f1",
            type: "file",
            x: 0,
            y: 0,
            width: 200,
            height: 100,
            file: "draft-note.md",
          },
        ],
        edges: [],
      }),
    };
    const draftParsed = await parseCanvasFile(withDraft, index);
    expect(draftParsed.nodes[0].noteSlug).toBeUndefined();
    expect(draftParsed.nodes[0].html).toBeUndefined();
  });

  it("deduplicates duplicate node/edge IDs and leaves missing assetUrl undefined", async () => {
    const index = makeIndex([]);
    const canvas: ObsidianCanvas = {
      slug: "Dup.canvas",
      filePath: "Dup.canvas",
      title: "Dup",
      rawJson: JSON.stringify({
        nodes: [
          { id: "n1", type: "text", x: 0, y: 0, width: 100, height: 100, text: "First" },
          { id: "n1", type: "text", x: 10, y: 10, width: 100, height: 100, text: "Dup" },
          { id: "n2", type: "file", x: 200, y: 0, width: 100, height: 100, file: "missing.png" },
        ],
        edges: [
          { id: "e1", fromNode: "n1", toNode: "n2" },
          { id: "e1", fromNode: "n1", toNode: "n2" },
        ],
      }),
    };

    const parsed = await parseCanvasFile(canvas, index);
    expect(parsed.nodes).toHaveLength(2);
    expect(parsed.nodes[0].html).toContain("First");
    expect(parsed.nodes[1].assetUrl).toBeUndefined();
    expect(parsed.edges).toHaveLength(1);
  });
});
