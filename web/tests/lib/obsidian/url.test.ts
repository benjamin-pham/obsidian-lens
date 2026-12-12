import { describe, expect, it } from "vitest";
import {
  apiNoteHref,
  apiNoteMarkdownHref,
  assetHref,
  noteLinkSelector,
  noteHref,
  parseNoteHref,
  searchApiHref,
  vaultHref,
} from "@/lib/obsidian/url";

describe("url helpers", () => {
  it("builds note hrefs with per-segment encoding", () => {
    expect(noteHref("demo", "03 Resources/Ghi chú.md")).toBe(
      "/v/demo/notes/03%20Resources/Ghi%20ch%C3%BA.md",
    );
    expect(noteHref("Dự án", "a")).toBe("/v/D%E1%BB%B1%20%C3%A1n/notes/a");
    expect(noteHref("demo", "a", "h1")).toBe("/v/demo/notes/a#h1");
    expect(noteHref("demo", "a//b/")).toBe("/v/demo/notes/a/b");
  });

  it("builds asset, api, search and vault hrefs", () => {
    expect(assetHref("demo", "Attachments/x y.png")).toBe(
      "/api/v/demo/assets/Attachments/x%20y.png",
    );
    expect(assetHref("demo", "a.png", "#x")).toBe("/api/v/demo/assets/a.png#x");
    expect(apiNoteHref("demo", "a?b#c")).toBe("/api/v/demo/notes/a%3Fb%23c");
    expect(searchApiHref("demo", "a b&c")).toBe("/api/v/demo/search?q=a%20b%26c");
    expect(vaultHref("a/b")).toBe("/v/a%2Fb");
  });

  it("parses note hrefs", () => {
    expect(parseNoteHref("demo", "/v/demo/notes/03%20Resources/x#h")).toEqual({
      slug: "03 Resources/x",
      hash: "h",
    });
    expect(parseNoteHref("demo", "/v/demo/notes/a%E0%A4%A")).toEqual({
      slug: "a%E0%A4%A",
    });
    expect(parseNoteHref("demo", "/v/other/notes/x")).toBeNull();
    expect(parseNoteHref("demo", "/notes/x")).toBeNull();
    expect(parseNoteHref("demo", "/v/demo/notes/")).toBeNull();
  });

  it("NFC-normalises parsed slugs", () => {
    const nfd = "Ghi chú".normalize("NFD");
    const parsed = parseNoteHref("demo", `/v/demo/notes/${encodeURIComponent(nfd)}`);
    expect(parsed?.slug).toBe("Ghi chú");
  });

  it("builds a safe CSS selector for a vault's note links", () => {
    expect(noteLinkSelector("demo")).toBe('a[href^="/v/demo/notes/"]');
    expect(noteLinkSelector('we"ird \\name')).toBe(
      'a[href^="/v/we%22ird%20%5Cname/notes/"]',
    );
  });
});

describe("apiNoteMarkdownHref", () => {
  it("encodes vault and slug segments", () => {
    expect(apiNoteMarkdownHref("my vault", "Dự án/Ghi chú")).toBe(
      "/api/v/my%20vault/markdown/D%E1%BB%B1%20%C3%A1n/Ghi%20ch%C3%BA"
    );
  });
  it("adds an encoded section query", () => {
    expect(apiNoteMarkdownHref("v", "a", "mục-1")).toBe("/api/v/v/markdown/a?section=m%E1%BB%A5c-1");
  });
});
