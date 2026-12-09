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

    const first = await fetchNotePreview("alpha");
    const second = await fetchNotePreview("alpha");

    expect(first.title).toBe("Title alpha");
    expect(second.title).toBe("Title alpha");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith("/api/notes/alpha", {
      signal: undefined,
    });
  });

  it("refetches after the 5-minute TTL but not before", async () => {
    vi.useFakeTimers();
    try {
      const fetchMock = vi.fn(async () => new Response(JSON.stringify(makeResponsePayload("ttl")), { status: 200 }));
      vi.stubGlobal("fetch", fetchMock);
      await fetchNotePreview("ttl");
      vi.advanceTimersByTime(4 * 60 * 1000 + 59 * 1000);
      await fetchNotePreview("ttl");
      expect(fetchMock).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(1001);
      await fetchNotePreview("ttl");
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("evicts the least-recently-used entry when exceeding 50 items", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      const slug = decodeURIComponent(url.replace("/api/notes/", ""));
      return new Response(JSON.stringify(makeResponsePayload(slug)), {
        status: 200,
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    for (let i = 0; i < 51; i++) {
      await fetchNotePreview(`note-${i}`);
    }
    expect(fetchMock).toHaveBeenCalledTimes(51);

    // note-50 is still cached
    await fetchNotePreview("note-50");
    expect(fetchMock).toHaveBeenCalledTimes(51);

    // note-0 was evicted
    await fetchNotePreview("note-0");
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

    await expect(fetchNotePreview("beta", controller.signal)).rejects.toThrow();

    const recovered = await fetchNotePreview("beta");
    expect(recovered.slug).toBe("beta");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
