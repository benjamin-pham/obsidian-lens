// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { render } from "@/../tests/helpers/render-in-vault";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NoteReader } from "@/components/obsidian/note-reader";
import { useAgentStore } from "@/stores/agent-store";
import type { NoteSummary, ObsidianNote } from "@/lib/obsidian/types";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock("@/lib/obsidian/note-preview-cache", () => ({
  fetchNotePreview: vi.fn(async () => null),
}));

function makeNote(slug: string): ObsidianNote {
  return {
    slug,
    filePath: `${slug}.md`,
    title: slug,
    tags: [],
    aliases: [],
    rawContent: "",
    excerpt: "",
    frontmatter: {},
    wordCount: 5,
    charCount: 25,
  };
}

const notes: NoteSummary[] = [
  { slug: "one", title: "one", tags: [], aliases: [], excerpt: "" },
  { slug: "two", title: "two", tags: [], aliases: [], excerpt: "" },
];

const HTML_ONE =
  '<h2 id="intro">Intro</h2><p>Alpha <strong>beta gamma</strong> delta epsilon.</p><p>Other paragraph.</p>';
const HTML_TWO = "<p>Second note body.</p>";

class FakeHighlight {
  ranges: Range[];
  constructor(...ranges: Range[]) {
    this.ranges = ranges;
  }
}

let highlights: Map<string, FakeHighlight>;
const scrollIntoView = vi.fn();

function reader(slug: "one" | "two") {
  return (
    <NoteReader
      note={makeNote(slug)}
      notes={notes}
      html={slug === "one" ? HTML_ONE : HTML_TWO}
      backlinks={[]}
    />
  );
}

describe("NoteReader agent quote highlight", () => {
  beforeEach(() => {
    highlights = new Map();
    vi.stubGlobal("Highlight", FakeHighlight);
    const css = (globalThis.CSS ?? {}) as Record<string, unknown>;
    vi.stubGlobal("CSS", { ...css, highlights, escape: (s: string) => s });
    Element.prototype.scrollIntoView = scrollIntoView;
    useAgentStore.setState({ pendingHighlight: null });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    scrollIntoView.mockReset();
    useAgentStore.setState({ pendingHighlight: null });
  });

  it("on pendingHighlight for the current slug, registers CSS.highlights 'agent-quote' and scrolls into view", () => {
    render(reader("one"));
    act(() => {
      useAgentStore.getState().requestHighlight({ slug: "one", quote: "beta gamma delta" });
    });
    const h = highlights.get("agent-quote");
    expect(h).toBeInstanceOf(FakeHighlight);
    expect(h!.ranges[0].toString()).toBe("beta gamma delta");
    expect(scrollIntoView).toHaveBeenCalled();
    expect(document.querySelector(".agent-quote-pulse")?.tagName).toBe("P");
    // the request is consumed
    expect(useAgentStore.getState().pendingHighlight).toBeNull();
  });

  it("ignores a pendingHighlight for another slug until that note is shown", () => {
    const { rerender } = render(reader("two"));
    act(() => {
      useAgentStore.getState().requestHighlight({ slug: "one", quote: "beta gamma" });
    });
    expect(highlights.has("agent-quote")).toBe(false);
    expect(useAgentStore.getState().pendingHighlight).not.toBeNull();
    rerender(reader("one"));
    expect(highlights.get("agent-quote")!.ranges[0].toString()).toBe("beta gamma");
  });

  it("unmatched quote shows toast 'Không tìm thấy đoạn trích' and clears pendingHighlight", () => {
    render(reader("one"));
    act(() => {
      useAgentStore.getState().requestHighlight({ slug: "one", quote: "nothing like this here" });
    });
    expect(screen.getByRole("status").textContent).toContain("Không tìm thấy đoạn trích");
    expect(useAgentStore.getState().pendingHighlight).toBeNull();
    expect(highlights.has("agent-quote")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("falls back to scrolling the heading", () => {
    render(reader("one"));
    act(() => {
      useAgentStore.getState().requestHighlight({ slug: "one", quote: "zzz", heading: "intro" });
    });
    expect(scrollIntoView).toHaveBeenCalled();
    expect(document.getElementById("intro")?.classList.contains("agent-quote-pulse")).toBe(true);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("click inside the note clears the highlight", () => {
    render(reader("one"));
    act(() => {
      useAgentStore.getState().requestHighlight({ slug: "one", quote: "beta gamma" });
    });
    expect(highlights.has("agent-quote")).toBe(true);
    fireEvent.click(screen.getByText("Other paragraph."));
    expect(highlights.has("agent-quote")).toBe(false);
  });

  it("navigating to another note clears the highlight", () => {
    const { rerender } = render(reader("one"));
    act(() => {
      useAgentStore.getState().requestHighlight({ slug: "one", quote: "beta gamma" });
    });
    expect(highlights.has("agent-quote")).toBe(true);
    rerender(reader("two"));
    expect(highlights.has("agent-quote")).toBe(false);
  });

  it("wraps the range in <mark class='agent-quote'> when CSS.highlights is unavailable", () => {
    vi.stubGlobal("CSS", { escape: (s: string) => s });
    const { rerender } = render(reader("one"));
    act(() => {
      useAgentStore.getState().requestHighlight({ slug: "one", quote: "alpha beta" });
    });
    const marks = Array.from(document.querySelectorAll("mark.agent-quote"));
    expect(marks.map((m) => m.textContent).join("")).toBe("Alpha beta");
    fireEvent.click(screen.getByText("Other paragraph."));
    expect(document.querySelectorAll("mark.agent-quote")).toHaveLength(0);
    expect(document.querySelector("p")?.textContent).toBe("Alpha beta gamma delta epsilon.");
    rerender(reader("two"));
  });
});
