/**
 * @vitest-environment jsdom
 */
import { fireEvent, screen, act, cleanup } from "@testing-library/react";
import { render } from "@/../tests/helpers/render-in-vault";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NoteReader } from "@/components/obsidian/note-reader";
import { fetchNotePreview } from "@/lib/obsidian/note-preview-cache";
import type { NoteSummary, ObsidianNote } from "@/lib/obsidian/types";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock("@/lib/obsidian/note-preview-cache", () => ({
  fetchNotePreview: vi.fn(async (_vault: string, slug: string) => ({
    slug,
    title: `Preview ${slug}`,
    tags: [],
    html: `<p>Preview body for ${slug}</p>`,
    headings: [],
    backlinks: [],
  })),
}));

function makeTestNote(slug: string, title: string): ObsidianNote {
  return {
    slug,
    filePath: `${slug}.md`,
    title,
    tags: [],
    aliases: [],
    rawContent: "",
    excerpt: "",
    frontmatter: {},
    wordCount: 5,
    charCount: 25,
  };
}

describe("NoteReader HoverPreview navigation rebinding", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("rebinds HoverPreview listeners after navigating to a new note", async () => {
    const notes: NoteSummary[] = [
      { slug: "one", title: "One", tags: [], aliases: [], excerpt: "" },
      { slug: "two", title: "Two", tags: [], aliases: [], excerpt: "" },
      { slug: "three", title: "Three", tags: [], aliases: [], excerpt: "" },
    ];

    const { rerender } = render(
      <NoteReader
        note={makeTestNote("one", "One")}
        notes={notes}
        html='<p><a href="/v/demo/notes/two">Two</a></p>'
        backlinks={[]}
      />
    );

    rerender(
      <NoteReader
        note={makeTestNote("two", "Two")}
        notes={notes}
        html='<p><a href="/v/demo/notes/three">Three</a></p>'
        backlinks={[]}
      />
    );

    const newLink = screen.getByRole("link", { name: "Three" });
    fireEvent.pointerOver(newLink, { pointerType: "mouse" });

    await act(async () => {
      vi.advanceTimersByTime(350);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByText("Preview body for three")).toBeTruthy();
    expect(fetchNotePreview).toHaveBeenCalledWith("demo", "three", expect.anything());
  });

  it("does not trigger HoverPreview fetch on .canvas links", async () => {
    render(
      <NoteReader
        note={makeTestNote("one", "One")}
        notes={[]}
        html='<p><a href="/v/demo/notes/Board.canvas">Board</a></p>'
        backlinks={[]}
      />
    );

    const canvasLink = screen.getByRole("link", { name: "Board" });
    fireEvent.pointerOver(canvasLink, { pointerType: "mouse" });

    await act(async () => {
      vi.advanceTimersByTime(350);
      await Promise.resolve();
    });

    expect(fetchNotePreview).not.toHaveBeenCalled();
  });

  it("renders vault HTML inside a .vault-content container", async () => {
    render(
      <NoteReader
        note={makeTestNote("one", "One")}
        notes={[]}
        html="<p>Body text</p>"
        backlinks={[]}
      />
    );
    const container = screen.getByText("Body text").closest(".obsidian-prose");
    expect(container?.classList.contains("vault-content")).toBe(true);
  });

  it("ignores links that point into another vault", async () => {
    render(
      <NoteReader
        note={makeTestNote("one", "One")}
        notes={[]}
        html='<p><a href="/v/other/notes/x">Elsewhere</a></p>'
        backlinks={[]}
      />
    );

    fireEvent.pointerOver(screen.getByRole("link", { name: "Elsewhere" }), {
      pointerType: "mouse",
    });
    await act(async () => {
      vi.advanceTimersByTime(350);
      await Promise.resolve();
    });

    expect(fetchNotePreview).not.toHaveBeenCalled();
  });
});
