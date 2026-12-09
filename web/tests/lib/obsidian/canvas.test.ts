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
    tagTree: [],
    graph: { nodes: [], links: [] },
    assetsByName,
    publishedAssets: new Map<string, string>(),
    vault: "demo",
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
    expect(imgNode?.assetUrl).toBe("/api/v/demo/assets/assets/pic.png");

    const pdfNode = parsed.nodes.find((n) => n.id === "n-pdf");
    expect(pdfNode?.fileKind).toBe("pdf");
    expect(pdfNode?.assetUrl).toBe("/api/v/demo/assets/docs/doc.pdf#page=2");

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

  it("shares one embed budget across all nodes of a canvas", async () => {
    const leaf = makeNote("L", "LEAFMARKERTEXT");
    const hub = makeNote(
      "N",
      Array.from({ length: 60 }, () => "![[L]]").join("\n\n")
    );
    const index = makeIndex([leaf, hub]);
    const node = (id: string, x: number) => ({
      id,
      type: "file",
      file: "N.md",
      x,
      y: 0,
      width: 100,
      height: 100,
    });
    const canvas: ObsidianCanvas = {
      slug: "Shared.canvas",
      filePath: "Shared.canvas",
      title: "Shared",
      rawJson: JSON.stringify({
        nodes: [node("n1", 0), node("n2", 200)],
        edges: [],
      }),
    };

    const parsed = await parseCanvasFile(canvas, index);
    const html = parsed.nodes.map((n) => n.html ?? "").join("");

    // Each note file node is itself an embed of the canvas render: n1 uses
    // 1 + 60, so n2 (1 + 38 leaves) exhausts the shared 100-embed budget.
    expect(html.match(/LEAFMARKERTEXT/g)?.length ?? 0).toBe(98);
    expect(parsed.nodes.find((n) => n.id === "n2")?.html).toContain(
      "Embed limit reached"
    );
  });

  it("charges canvas file nodes against the shared budget (many nodes, one large note)", async () => {
    const large = makeNote(
      "Large",
      Array.from({ length: 3000 }, (_, i) => `Paragraph ${i} with some filler words.`).join(
        "\n\n"
      )
    );
    const index = makeIndex([large]);
    const nodes = Array.from({ length: 60 }, (_, i) => ({
      id: `n${i}`,
      type: "file",
      file: "Large.md",
      x: i * 200,
      y: 0,
      width: 100,
      height: 100,
    }));
    const canvas: ObsidianCanvas = {
      slug: "Many.canvas",
      filePath: "Many.canvas",
      title: "Many",
      rawJson: JSON.stringify({ nodes, edges: [] }),
    };

    const start = performance.now();
    const parsed = await parseCanvasFile(canvas, index);
    const elapsed = performance.now() - start;
    const total = parsed.nodes.reduce((sum, n) => sum + (n.html?.length ?? 0), 0);

    expect(elapsed).toBeLessThan(3000);
    expect(total).toBeLessThan(5.5 * 1024 * 1024);
    expect(parsed.nodes[0].html).toContain("Paragraph 2999");
    expect(parsed.nodes[59].html).toContain("Embed limit reached");
  }, 30000);
  it("does not leak filePath for unresolved file nodes", async () => {
    const index = makeIndex([makeNote("pub", "hello")], { "pic.png": "assets/pic.png" });
    const canvas: ObsidianCanvas = {
      slug: "C.canvas",
      filePath: "C.canvas",
      title: "C",
      rawJson: JSON.stringify({
        nodes: [
          { id: "a", type: "file", file: "secret/draft.md", x: 0, y: 0, width: 100, height: 100 },
          { id: "b", type: "file", file: "secret/missing.png", x: 0, y: 0, width: 100, height: 100 },
          { id: "c", type: "file", file: "pub.md", x: 0, y: 0, width: 100, height: 100 },
          { id: "d", type: "file", file: "assets/pic.png", x: 0, y: 0, width: 100, height: 100 },
        ],
        edges: [],
      }),
    };
    const parsed = await parseCanvasFile(canvas, index);
    const byId = Object.fromEntries(parsed.nodes.map((n) => [n.id, n]));
    for (const id of ["a", "b"]) {
      expect(byId[id].filePath).toBeUndefined();
      expect(byId[id].html).toBeUndefined();
      expect(byId[id].noteSlug).toBeUndefined();
      expect(byId[id].assetUrl).toBeUndefined();
    }
    expect(JSON.stringify(parsed)).not.toContain("secret/");
    expect(byId.c.filePath).toBe("pub.md");
    expect(byId.d.filePath).toBe("assets/pic.png");
  });

  it("only keeps group background when it resolves to a known asset", async () => {
    const index = makeIndex([], { "bg.png": "assets/bg.png" });
    const group = (id: string, background: string) => ({
      id, type: "group", background, x: 0, y: 0, width: 100, height: 100,
    });
    const canvas: ObsidianCanvas = {
      slug: "C.canvas",
      filePath: "C.canvas",
      title: "C",
      rawJson: JSON.stringify({
        nodes: [
          group("g1", "../../etc/passwd"),
          group("g2", "missing.png"),
          group("g3", "assets/bg.png"),
        ],
        edges: [],
      }),
    };
    const parsed = await parseCanvasFile(canvas, index);
    const byId = Object.fromEntries(parsed.nodes.map((n) => [n.id, n]));
    expect(byId.g1.background).toBeUndefined();
    expect(byId.g2.background).toBeUndefined();
    expect(byId.g3.background).toBe("/api/v/demo/assets/assets/bg.png");
  });
});
