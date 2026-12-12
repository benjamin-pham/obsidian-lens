import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchNoteMarkdown } from "@/lib/obsidian/note-markdown-client";

afterEach(() => { vi.unstubAllGlobals(); });

describe("fetchNoteMarkdown", () => {
  it("GETs the markdown URL and returns the body text", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("# A", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await fetchNoteMarkdown("demo", "Dự án/Plan", "a")).toBe("# A");
    expect(fetchMock).toHaveBeenCalledWith("/api/v/demo/markdown/D%E1%BB%B1%20%C3%A1n/Plan?section=a");
  });
  it("throws on a non-OK response", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 404 })));
    await expect(fetchNoteMarkdown("demo", "Plan")).rejects.toThrow();
  });
});
