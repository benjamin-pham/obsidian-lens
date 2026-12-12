// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "@/../tests/helpers/render-in-vault";
import { NoteReader } from "@/components/obsidian/note-reader";
import { copyNoteMarkdown } from "@/lib/obsidian/note-markdown-client";
import type { ObsidianNote } from "@/lib/obsidian/types";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/obsidian/note-preview-cache", () => ({ fetchNotePreview: vi.fn(async () => null) }));
vi.mock("@/lib/obsidian/note-markdown-client", () => ({ copyNoteMarkdown: vi.fn() }));

const note: ObsidianNote = {
  slug: "Dự án/Plan",
  filePath: "Dự án/Plan.md",
  title: "Plan",
  tags: [],
  aliases: [],
  rawContent: "",
  excerpt: "",
  frontmatter: {},
  wordCount: 1,
  charCount: 1,
};

beforeEach(() => {
  vi.mocked(copyNoteMarkdown).mockReset().mockResolvedValue(true);
  render(<NoteReader note={note} notes={[]} html={'<h2 id="goal">Goal</h2><p>g</p>'} backlinks={[]} />);
});
afterEach(cleanup);

it("header button copies the whole note and announces success", async () => {
  fireEvent.click(screen.getByRole("button", { name: "Copy as Markdown" }));
  expect(copyNoteMarkdown).toHaveBeenCalledWith("demo", "Dự án/Plan", undefined);
  await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Copied Markdown"));
});

it("heading button copies that section", async () => {
  fireEvent.click(screen.getByRole("button", { name: "Copy section “Goal” as Markdown" }));
  expect(copyNoteMarkdown).toHaveBeenCalledWith("demo", "Dự án/Plan", "goal");
  await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Copied Markdown"));
});

it("announces Copy failed", async () => {
  vi.mocked(copyNoteMarkdown).mockResolvedValue(false);
  fireEvent.click(screen.getByRole("button", { name: "Copy as Markdown" }));
  await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Copy failed"));
});
