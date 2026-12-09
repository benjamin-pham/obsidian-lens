import { afterEach, describe, expect, it, vi } from "vitest";
import * as parser from "@/lib/obsidian/parser";
import * as canvasLib from "@/lib/obsidian/canvas";
import {
  MAX_CACHED_ENTRY_CHARS,
  MAX_CACHE_CHARS,
  renderCanvas,
  renderNote,
} from "@/lib/obsidian/render-cache";
import type { ObsidianCanvas, ObsidianNote, VaultIndex } from "@/lib/obsidian/types";

const fakeIndex = () => ({}) as VaultIndex;
const fakeNote = (slug: string) => ({ slug, rawContent: `# ${slug}` }) as ObsidianNote;
const fakeCanvas = (slug: string) => ({ slug, rawJson: "{}" }) as ObsidianCanvas;

describe("render-cache", () => {
  it("renders each vault's own html with its own URL prefix", async () => {
    const mk = (vault: string, body: string) => {
      const note = {
        slug: "x",
        filePath: "x.md",
        title: "x",
        tags: [],
        aliases: [],
        rawContent: body,
        excerpt: "",
        frontmatter: {},
        wordCount: 1,
        charCount: 1,
      } as ObsidianNote;
      const index = {
        notesBySlug: { x: note },
        canvasesBySlug: {},
        tree: [],
        backlinksBySlug: {},
        outgoingLinksBySlug: {},
        tagTree: [],
        graph: { nodes: [], links: [] },
        assetsByName: {},
        publishedAssets: new Map<string, string>(),
        vault,
      } as VaultIndex;
      return { index, note };
    };
    const a = mk("a", "A body [[x]]");
    const b = mk("b", "B body [[x]]");
    const ra = await renderNote(a.index, a.note);
    const rb = await renderNote(b.index, b.note);
    expect(ra.html).toContain("A body");
    expect(ra.html).toContain('href="/v/a/notes/x"');
    expect(rb.html).toContain("B body");
    expect(rb.html).toContain('href="/v/b/notes/x"');
  });

  afterEach(() => vi.restoreAllMocks());

  it("renders a note once per index and again for a new index", async () => {
    const spy = vi
      .spyOn(parser, "parseNoteMarkdown")
      .mockResolvedValue({ html: "<p>x</p>", headings: [] } as never);
    const a = fakeIndex();
    const n = fakeNote("n");
    const r1 = await renderNote(a, n);
    const r2 = await renderNote(a, n);
    expect(r2).toBe(r1);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]).toHaveLength(3);
    await renderNote(fakeIndex(), n);
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("caches canvases separately from notes", async () => {
    const spy = vi
      .spyOn(canvasLib, "parseCanvasFile")
      .mockResolvedValue({ nodes: [], edges: [], bounds: null } as never);
    const a = fakeIndex();
    await renderCanvas(a, fakeCanvas("c"));
    await renderCanvas(a, fakeCanvas("c"));
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("evicts least recently used beyond 200 entries", async () => {
    const spy = vi
      .spyOn(parser, "parseNoteMarkdown")
      .mockResolvedValue({ html: "", headings: [] } as never);
    const idx = fakeIndex();
    for (let i = 0; i < 201; i++) await renderNote(idx, fakeNote(`s${i}`));
    expect(spy).toHaveBeenCalledTimes(201);
    await renderNote(idx, fakeNote("s0"));
    expect(spy).toHaveBeenCalledTimes(202);
    await renderNote(idx, fakeNote("s200"));
    expect(spy).toHaveBeenCalledTimes(202);
  });

  it("evicts a rejected render so it can be retried", async () => {
    const spy = vi
      .spyOn(parser, "parseNoteMarkdown")
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValue({ html: "ok", headings: [] } as never);
    const idx = fakeIndex();
    await expect(renderNote(idx, fakeNote("x"))).rejects.toThrow("boom");
    await expect(renderNote(idx, fakeNote("x"))).resolves.toMatchObject({ html: "ok" });
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("caps total cached html at 64 MB of chars and an entry at 8 MB", () => {
    expect(MAX_CACHE_CHARS).toBe(64 * 1024 * 1024);
    expect(MAX_CACHED_ENTRY_CHARS).toBe(8 * 1024 * 1024);
  });

  it("evicts least recently used entries by total html size", async () => {
    // Exactly the per-entry cap (still cached); 8 fill the 64 MB budget, a 9th evicts.
    const big = "x".repeat(8 * 1024 * 1024);
    const spy = vi
      .spyOn(parser, "parseNoteMarkdown")
      .mockImplementation(async () => ({ html: big, headings: [] }) as never);
    const idx = fakeIndex();
    for (let i = 0; i < 9; i++) await renderNote(idx, fakeNote(`b${i}`));
    expect(spy).toHaveBeenCalledTimes(9);
    // b0 (oldest) was evicted to fit b8; b1..b8 are still cached.
    await renderNote(idx, fakeNote("b8"));
    await renderNote(idx, fakeNote("b1"));
    expect(spy).toHaveBeenCalledTimes(9);
    await renderNote(idx, fakeNote("b0"));
    expect(spy).toHaveBeenCalledTimes(10);
  });

  it("keeps recently used entries when evicting by size (LRU order)", async () => {
    const big = "x".repeat(8 * 1024 * 1024);
    const spy = vi
      .spyOn(parser, "parseNoteMarkdown")
      .mockImplementation(async () => ({ html: big, headings: [] }) as never);
    const idx = fakeIndex();
    for (let i = 0; i < 8; i++) await renderNote(idx, fakeNote(`r${i}`));
    await renderNote(idx, fakeNote("r0")); // touch: r1 becomes the oldest
    await renderNote(idx, fakeNote("r8")); // over budget: evicts r1, keeps r0
    expect(spy).toHaveBeenCalledTimes(9);
    await renderNote(idx, fakeNote("r0"));
    expect(spy).toHaveBeenCalledTimes(9);
    await renderNote(idx, fakeNote("r1"));
    expect(spy).toHaveBeenCalledTimes(10);
  });

  it("does not cache a render larger than 8 MB but still returns it", async () => {
    const huge = "y".repeat(8 * 1024 * 1024 + 1);
    const spy = vi
      .spyOn(parser, "parseNoteMarkdown")
      .mockImplementation(async () => ({ html: huge, headings: [] }) as never);
    const idx = fakeIndex();
    const [a, b] = await Promise.all([renderNote(idx, fakeNote("h")), renderNote(idx, fakeNote("h"))]);
    expect(a.html).toHaveLength(huge.length);
    expect(b).toBe(a); // concurrent callers share the in-flight render
    expect(spy).toHaveBeenCalledTimes(1);
    await renderNote(idx, fakeNote("h"));
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("weights canvases by their node html", async () => {
    const nodeHtml = "z".repeat(5 * 1024 * 1024);
    const spy = vi.spyOn(canvasLib, "parseCanvasFile").mockImplementation(
      async () =>
        ({
          nodes: [
            { id: "1", type: "text", x: 0, y: 0, width: 1, height: 1, html: nodeHtml },
            { id: "2", type: "text", x: 0, y: 0, width: 1, height: 1, html: nodeHtml },
          ],
          edges: [],
          bounds: null,
        }) as never
    );
    const idx = fakeIndex();
    await renderCanvas(idx, fakeCanvas("c")); // 10 MB > 8 MB entry cap
    await renderCanvas(idx, fakeCanvas("c"));
    expect(spy).toHaveBeenCalledTimes(2);
  });
});
