import { describe, expect, it } from "vitest";
import { buildNoteMarkdown } from "@/lib/obsidian/note-markdown";
import { parseNoteMarkdown } from "@/lib/obsidian/parser";
import { searchVault } from "@/lib/obsidian/search";
import { assembleVaultIndex } from "@/lib/obsidian/vault-assemble";
import { parseVaultEntry, type VaultEntry } from "@/lib/obsidian/vault-entry";
import { stripObsidianComments } from "@/lib/obsidian/vault-text";

// Payloads from audit run-2, record
// `stripObsidianComments:code-model-diverges-from-renderer` (execution.payloads).
const DIVERGENT: Record<string, string> = {
  HIDDENA: "Intro.\n\nSee \\`%%HIDDENA%%\\` here\n", // backtick escape
  HIDDENB: "- one\n  ```\n  x\n- two %%HIDDENB%%\n", // fence inside a list item
  HIDDENC: "- a\n  ```\n  y\n     ```\n\nTail %%HIDDENC%%\n", // fence closer not at item indent
  // Review round 1: dollar amounts pair as inline math in remark-math.
  SECRETM: "I paid $5 %%SECRETM note%% and $10 more\n",
  // Review round 1: a backtick inside a wiki-link is not an inline code opener.
  SECRETW: "See [[a`b]] %%SECRETW%% then `\n",
  // Review round 2: stripping a comment re-shapes the rest (fixed point needed).
  FIXPOINTF: "> ```\n%%c%% ```\n```\nz %%FIXPOINTF%%\n", // fence closer appears after strip
  // Review round 2: parser.ts replaces embeds before parsing. A note embed
  // becomes an alphanumeric token, so `http://` after it is no longer an
  // autolink and the backtick pairs differently.
  EMBEDH: "![[n]]http://x`\n`%%EMBEDH%%`\n",
  // An image embed becomes `![alt](url)`; this alt opens a raw-HTML attribute.
  EMBEDI: '![[p.png|<a title="]]`%%EMBEDI%%`">x\n',
  // A fence's info string is rendered (language attribute, pretty-code title),
  // so only the fence BODY is code.
  FENCEJ: '```x title="%%FENCEJ%%"\ny\n```\n',
  // parser.ts replaces an embed even inside a multi-line code span (its scan
  // is per line), and the embed's name is then rendered.
  EMBEDK: "`x\n![[q%%EMBEDK%%.pdf]] y`\n",
  EMBEDL: "`x\n![[n%%EMBEDL%%]] y`\n",
};

const PIECES = [
  "![[n]]", "![[p.png]]", "![[p.png|al]]", "![[p.png|<a b=\"]]", "![[n#h|x]]", "![[n`]]", "`", "``",
  " ", "\n", "(", ")", "[", "]", "](", "<", ">", "\"", "a", "%%", "%%", "*", "_", "$", "\\",
  "- ", "> ", "    ", "```\n", "<a b=\"", "http://x", "http:/", "![[q.pdf]]", "~~~\n", "```x title=\"",
];

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The parts of rendered HTML where a `%%` would be a leak: everything outside
 * code elements and block-code bodies, every tag with its attributes (language,
 * title, alt, src) and every embed label, even when those sit inside code.
 */
function outsideCode(html: string): string {
  const visible = html
    .replace(/(<pre[^>]*>)[\s\S]*?<\/pre>/g, "$1")
    .replace(/<code[^>]*>[\s\S]*?<\/code>/g, "");
  const tags = html.match(/<[a-zA-Z][^>]*>/g) ?? [];
  const embedLabels = html.match(/(?:Unresolved embed|Embed cycle detected)[^<]*/g) ?? [];
  return [visible, ...tags, ...embedLabels].join("\n");
}

function slugFor(marker: string): string {
  return `note-${marker.slice(-1).toLowerCase()}`;
}

function buildIndex() {
  const entries: VaultEntry[] = [];
  for (const [marker, body] of Object.entries(DIVERGENT)) {
    // The file name must not contain the marker: search also matches titles.
    const entry = parseVaultEntry(`${slugFor(marker)}.md`, body);
    if (entry) entries.push(entry);
  }
  return assembleVaultIndex(entries, null, "strip");
}

describe("stripObsidianComments follows the Markdown renderer's code model", () => {
  const index = buildIndex();

  for (const [marker, body] of Object.entries(DIVERGENT)) {
    describe(marker, () => {
      const note = index.notesBySlug[slugFor(marker)];

      it("is stripped from the raw text", () => {
        expect(stripObsidianComments(body)).not.toContain(marker);
      });

      it("does not reach the rendered HTML", async () => {
        const { html } = await parseNoteMarkdown(note.rawContent, note.slug, index);
        expect(html).not.toContain(marker);
      });

      it("does not reach the excerpt", () => {
        expect(note.excerpt).not.toContain(marker);
      });

      it("is not findable by search", () => {
        const res = searchVault(index, marker);
        expect(res.results).toEqual([]);
        expect(res.totalMatches).toBe(0);
      });

      it("does not reach Copy-as-Markdown", () => {
        expect(buildNoteMarkdown(note, [])).not.toContain(marker);
      });
    });
  }

  it("keeps a %% that the renderer also shows as inline code (embed with a backtick is not replaced)", async () => {
    // parser.ts never replaces an embed that contains a backtick, so the
    // backtick opens inline code in both models (like the KEEPE control).
    for (const text of ["![[a`b]] %%S6%% `\n", "![[a#h`x|y]] %%S7%% `\n"]) {
      expect(stripObsidianComments(text)).toBe(text);
      const { html } = await parseNoteMarkdown(text, "probe", index);
      expect(outsideCode(html)).not.toContain("%%");
    }
  });

  it("every %% it keeps renders inside code (seeded random notes)", async () => {
    const corpusIndex = assembleVaultIndex(
      [
        parseVaultEntry("n.md", "# h\nbody") as VaultEntry,
        parseVaultEntry("p.png", null, "p.png") as VaultEntry,
      ],
      null,
      "corpus"
    );
    const rnd = mulberry32(2026);
    for (let i = 0; i < 600; i++) {
      let text = "";
      const n = 3 + Math.floor(rnd() * 14);
      for (let k = 0; k < n; k++) text += PIECES[Math.floor(rnd() * PIECES.length)];
      const stripped = stripObsidianComments(text);
      if (!stripped.includes("%%")) continue;
      const { html } = await parseNoteMarkdown(text, "corpus", corpusIndex);
      expect(outsideCode(html), JSON.stringify(text)).not.toContain("%%");
    }
  }, 60_000);

  it("still strips a plain comment (control)", () => {
    expect(stripObsidianComments("Shown %%HIDDEND%% end\n")).toBe("Shown  end\n");
  });

  it("keeps %% inside a fenced code block", () => {
    const text = "a\n```\nx %%keep%% y\n```\nb %%gone%% c";
    expect(stripObsidianComments(text)).toBe("a\n```\nx %%keep%% y\n```\nb  c");
  });

  it("keeps %% inside an inline code span", () => {
    expect(stripObsidianComments("Use `x %% y` here")).toBe("Use `x %% y` here");
    expect(stripObsidianComments("Use `%%KEEPE%%` literally")).toBe("Use `%%KEEPE%%` literally");
  });

  it("strips %% inside math: comment syntax wins over math", () => {
    expect(stripObsidianComments("$a %%hidden%% b$")).toBe("$a  b$");
    expect(stripObsidianComments("$$\nx %%hidden%% y\n$$\n")).toBe("$$\nx  y\n$$\n");
  });

  it("removes an unclosed %% through the end of the text", () => {
    expect(stripObsidianComments("visible\n%% secret\nmore secret")).toBe("visible\n");
  });

  it("keeps %% inside a fence nested in a blockquote (Review Focus 1)", () => {
    const text = "> ```\n> %%x%%\n> ```\n";
    expect(stripObsidianComments(text)).toBe(text);
  });
});

// Review round 3: the embed replacement output (decoded image alt, budget
// tokens, chat `[[...]]` fallback) is not modelled by the stand-ins; the
// strip of the text remark actually parses must catch it.
describe("parseNoteMarkdown strips comments from the text after embed replacement", () => {
  const index = assembleVaultIndex(
    [
      parseVaultEntry("n.md", "# h\nbody") as VaultEntry,
      parseVaultEntry("p.png", null, "p.png") as VaultEntry,
    ],
    null,
    "post"
  );

  const cases: Array<{ name: string; marker: string; text: string; maxEmbeds?: number }> = [
    {
      name: "N1: percent-decoded image name opens raw HTML",
      marker: "PCT",
      text: '![[%3Ca title=%22.png]]`%%PCT%%`">x\n',
    },
    {
      name: "N1: backslash in the image name becomes a path separator",
      marker: "BSL",
      text: '![[x\\<a title=".png]]`%%BSL%%`">x\n',
    },
    {
      name: "N2: image embed past the render budget becomes a token",
      marker: "BUDGET",
      text: "![[n]]".repeat(101) + "\n\n![[p.png]]http://x`\n`%%BUDGET%%`\n",
    },
    {
      name: "N2: embed past maxEmbeds becomes a [[...]] link",
      marker: "CHAT",
      // The escaped `!` leaves `\[[...` after the fallback, which is not a wiki-link.
      text: '![[n]] ![[n]]\n\n\\![[n|<a title="]]`%%CHAT%%`">x\n',
      maxEmbeds: 1,
    },
    {
      name: "N3: the maxEmbeds fallback re-creates ![[...]] text before an autolink",
      marker: "CF1",
      // `!![[n]]` falls back to `![[n]]`, which the renderer reads as text, so
      // `http://x` autolinks and swallows the backticks.
      text: "![[n]]".repeat(10) + "\n\n!![[n]]http://x`%%CF1%%`\n",
      maxEmbeds: 10,
    },
    {
      name: "N3: the same fallback before a www. autolink",
      marker: "CF1",
      text: "![[n]]".repeat(10) + "\n\n!![[n]]www.x.y`%%CF1%%`\n",
      maxEmbeds: 10,
    },
  ];

  for (const c of cases) {
    it(c.name, async () => {
      const options = c.maxEmbeds === undefined ? undefined : { maxEmbeds: c.maxEmbeds };
      const { html } = await parseNoteMarkdown(c.text, "post", index, options);
      expect(outsideCode(html)).not.toContain(c.marker);
      expect(outsideCode(html)).not.toContain("%%");
    });
  }

  it("excerpt, search and export keep these as inline code (they never replace embeds)", () => {
    // Without embed replacement the comment sits in a code span, like the
    // KEEPE control, so the source-level outputs keep it verbatim.
    for (const c of cases) {
      expect(stripObsidianComments(c.text)).toBe(c.text);
    }
  });
});
