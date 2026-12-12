// @vitest-environment jsdom
// chat-svg.ts ships to the client (mermaid-block -> note-prose); it must not pull in
// note-html.ts and with it rehype-parse/rehype-stringify/unified.
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/agent/note-html", () => {
  throw new Error("chat-svg imported note-html");
});
vi.mock("unified", () => {
  throw new Error("chat-svg imported unified");
});

describe("chat-svg client import graph", () => {
  it("loads without note-html or unified and still filters", async () => {
    const { filterChatSvg } = await import("@/lib/agent/chat-svg");
    const out = filterChatSvg(
      `<svg xmlns="http://www.w3.org/2000/svg"><rect style="fill:red"/><image href="https://x/a"/></svg>`,
    );
    expect(out).toContain("fill:red");
    expect(out).not.toContain("https://x");
  });

  it("inline-style module sanitizes like the note-html re-export", async () => {
    const { sanitizeInlineStyle } = await import("@/lib/agent/inline-style");
    expect(sanitizeInlineStyle("color:red;background:u/*;*/rl(https://x)")).toBe("color:red");
  });
});
