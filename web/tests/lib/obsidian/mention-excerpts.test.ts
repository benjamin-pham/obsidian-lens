import { describe, expect, it } from "vitest";
import {
  extractLinksFromMarkdown,
  stripMarkdownForExcerpt,
} from "@/lib/obsidian/vault-text";
import { computeUnlinkedMentions } from "@/lib/obsidian/unlinked-mentions";
import { assembleVaultIndex } from "@/lib/obsidian/vault-assemble";
import { parseVaultEntry, type VaultEntry } from "@/lib/obsidian/vault-entry";

function makeNoteEntry(slug: string, rawContent: string): VaultEntry {
  const entry = parseVaultEntry(`${slug}.md`, rawContent);
  if (!entry) {
    throw new Error(`Expected non-null VaultEntry for ${slug}.md`);
  }
  return entry;
}

describe("stripMarkdownForExcerpt", () => {
  it("replaces markdown links with their display text", () => {
    expect(
      stripMarkdownForExcerpt(
        "- Bạn muốn tự viết ghi chú chuẩn? Xem [MOC Soạn tài liệu Obsidian](../02%20Soạn%20tài%20liệu%20Obsidian/MOC%20Soạn%20tài%20liệu%20Obsidian.md)"
      )
    ).toBe("Bạn muốn tự viết ghi chú chuẩn? Xem MOC Soạn tài liệu Obsidian");
  });

  it("replaces reference-style links and wiki-links with display text", () => {
    expect(
      stripMarkdownForExcerpt(
        "3. Quay lại [MOC Soạn tài liệu][moc] hoặc [[Target Note|Biệt danh]] và [[Simple Note#Section]]."
      )
    ).toBe("Quay lại MOC Soạn tài liệu hoặc Biệt danh và Simple Note.");
  });

  it("strips list markers, blockquotes, headings, table pipes, and inline formatting", () => {
    expect(
      stripMarkdownForExcerpt(
        "| **Người soạn tài liệu** | Viết `Markdown`, *Wiki-links*, ==Highlight== | [MOC](a.md) |"
      )
    ).toBe("Người soạn tài liệu · Viết Markdown, Wiki-links, Highlight · MOC");

    expect(stripMarkdownForExcerpt("> ## Heading with ~~old~~ text")).toBe(
      "Heading with old text"
    );
    expect(stripMarkdownForExcerpt("- [x] Task with __bold__")).toBe(
      "Task with bold"
    );
  });

  it("removes obsidian embeds and keeps markdown image alt text if present", () => {
    expect(
      stripMarkdownForExcerpt("See ![[diagram.png]] and ![Chart](chart.png) here.")
    ).toBe("See and Chart here.");
  });
});

describe("extractLinksFromMarkdown matchedText and clean lineText", () => {
  it("captures display text for markdown links and wikilinks with clean excerpt", () => {
    const md = [
      "- Xem [MOC Soạn tài liệu Obsidian](../02%20Soạn/MOC.md)",
      "3. Hoặc [[Note A|Tên hiển thị]] và [[Note B#Mục 1]].",
    ].join("\n");

    const links = extractLinksFromMarkdown(md);
    expect(links).toEqual([
      {
        target: "../02%20Soạn/MOC.md",
        kind: "markdown",
        lineText: "Xem MOC Soạn tài liệu Obsidian",
        matchedText: "MOC Soạn tài liệu Obsidian",
      },
      {
        target: "Note A|Tên hiển thị",
        kind: "wikilink",
        lineText: "Hoặc Tên hiển thị và Note B.",
        matchedText: "Tên hiển thị",
      },
      {
        target: "Note B#Mục 1",
        kind: "wikilink",
        lineText: "Hoặc Tên hiển thị và Note B.",
        matchedText: "Note B",
      },
    ]);
  });
});

describe("computeUnlinkedMentions excerpt cleanup", () => {
  it("strips markdown syntax from unlinked mention excerpts", () => {
    const target = makeNoteEntry("Target Note", "Target body");
    const source = makeNoteEntry(
      "source",
      "# Source Note\n- Xem **Target Note** trong *ghi chú*"
    );
    const index = assembleVaultIndex([target, source]);
    const mentions = computeUnlinkedMentions(index, "Target Note");

    expect(mentions).toHaveLength(1);
    expect(mentions[0]?.matchedTerm).toBe("Target Note");
    expect(mentions[0]?.excerpt).toBe("Xem Target Note trong ghi chú");
  });
});
