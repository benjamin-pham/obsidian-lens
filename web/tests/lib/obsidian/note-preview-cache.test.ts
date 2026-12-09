import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NoteApiResponse } from "@/lib/obsidian/types";
import {
  clearNotePreviewCache,
  fetchNotePreview,
} from "@/lib/obsidian/note-preview-cache";

function makeResponsePayload(slug: string): NoteApiResponse {
  return {
    slug,
    filePath: `${slug}.md`,
    title: `Title ${slug}`,
    tags: [],
    frontmatter: {},
    wordCount: 1,
    charCount: 10,
    html: `<p>${slug}</p>`,
    headings: [],
    backlinks: [],
  };
}

describe("note-preview-cache", () => {
  beforeEach(() => {
    clearNotePreviewCache();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("caches NoteApiResponse by slug and avoids duplicate fetches", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify(makeResponsePayload("alpha")), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );
    vi.stubGlobal("fetch", fetchMock);

    const first = await fetchNotePreview("demo", "alpha");
    const second = await fetchNotePreview("demo", "alpha");

    expect(first.title).toBe("Title alpha");
    expect(second.title).toBe("Title alpha");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith("/api/v/demo/notes/alpha", {
      signal: undefined,
    });
  });

  it("refetches after the 5-minute TTL but not before", async () => {
    vi.useFakeTimers();
    try {
      const fetchMock = vi.fn(async () => new Response(JSON.stringify(makeResponsePayload("ttl")), { status: 200 }));
      vi.stubGlobal("fetch", fetchMock);
      await fetchNotePreview("demo", "ttl");
      vi.advanceTimersByTime(4 * 60 * 1000 + 59 * 1000);
      await fetchNotePreview("demo", "ttl");
      expect(fetchMock).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(1001);
      await fetchNotePreview("demo", "ttl");
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("evicts the least-recently-used entry when exceeding 50 items", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      const slug = decodeURIComponent(url.replace("/api/v/demo/notes/", ""));
      return new Response(JSON.stringify(makeResponsePayload(slug)), {
        status: 200,
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    for (let i = 0; i < 51; i++) {
      await fetchNotePreview("demo", `note-${i}`);
    }
    expect(fetchMock).toHaveBeenCalledTimes(51);

    // note-50 is still cached
    await fetchNotePreview("demo", "note-50");
    expect(fetchMock).toHaveBeenCalledTimes(51);

    // note-0 was evicted
    await fetchNotePreview("demo", "note-0");
    expect(fetchMock).toHaveBeenCalledTimes(52);
  });

  it("does not cache failed responses and forwards AbortSignal", async () => {
    const controller = new AbortController();
    const abortError = new DOMException("Aborted", "AbortError");
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(abortError)
      .mockResolvedValueOnce(
        new Response(JSON.stringify(makeResponsePayload("beta")), { status: 200 })
      );
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchNotePreview("demo", "beta", controller.signal)).rejects.toThrow();

    const recovered = await fetchNotePreview("demo", "beta");
    expect(recovered.slug).toBe("beta");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("keys the cache by vault so the same slug in two vaults fetches twice", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify(makeResponsePayload("x")), { status: 200 })
    );
    vi.stubGlobal("fetch", fetchMock);
    await fetchNotePreview("a", "x");
    await fetchNotePreview("b", "x");
    await fetchNotePreview("a", "x");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenNthCalledWith(1, "/api/v/a/notes/x", { signal: undefined });
    expect(fetchMock).toHaveBeenNthCalledWith(2, "/api/v/b/notes/x", { signal: undefined });
  });
});
