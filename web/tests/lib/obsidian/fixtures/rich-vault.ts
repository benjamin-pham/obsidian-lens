import fs from "node:fs";
import path from "node:path";

function write(root: string, relPath: string, content: string | Buffer) {
  const fullPath = path.join(root, relPath);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, content);
}

/** Writes a deterministic vault fixture. Contains NO slug collisions. */
export function writeRichVault(root: string): void {
  // Vietnamese aliases with diacritics + frontmatter nested tags
  write(
    root,
    "people/nguyen-van-a.md",
    [
      "---",
      "title: Nguyễn Văn A",
      "aliases:",
      "  - Anh Ba",
      "  - Trần Đại Nghĩa",
      "tags:",
      "  - people/team/backend",
      "  - vault",
      "---",
      "# Nguyễn Văn A",
      "",
      "Kỹ sư backend. Inline tag #work/project/alpha và #vault.",
      "",
    ].join("\n")
  );

  // Subfolder index.md
  write(
    root,
    "projects/index.md",
    "---\ntitle: Projects Hub\n---\n# Projects\n\nSee [[alpha]] and [[projects/beta]].\n"
  );

  // Two notes sharing a basename in different folders
  write(root, "projects/alpha.md", "# Alpha\n\nProject alpha in projects. Mentions Nguyễn Văn A.\n");
  write(root, "archive/alpha.md", "# Alpha Archive\n\nOld alpha.\n");
  write(root, "projects/beta.md", "# Beta\n\nBeta project body.\n");

  // NOTE: an NFD-named file is intentionally NOT written here: today's
  // buildVaultIndex normalizes the relative path to NFC before readFile and
  // throws ENOENT on Linux. A later task fixes this and adds the NFD case.

  // draft note (must be absent)
  write(
    root,
    "drafts/secret.md",
    "---\ndraft: true\n---\n# Secret Draft\n\nLinks to [[beta]].\n"
  );

  // Links hub: suffix path, .md extension, headings, unresolved
  write(
    root,
    "links/hub.md",
    [
      "---",
      "title: Link Hub",
      "tags: [hub/links]",
      "---",
      "# Link Hub",
      "",
      "## Section One",
      "",
      "Suffix path: [[projects/alpha]] and [[archive/alpha]].",
      "With extension: [[beta.md]].",
      "Heading link: [[beta#Beta]].",
      "Self heading: [[#Section One]].",
      "Alias link: [[Anh Ba]] and [[Trần Đại Nghĩa|the engineer]].",
      "Unresolved: [[does-not-exist]] and [[ghost#Heading]].",
      "Folder index: [[projects]].",
      "Canvas: [[board]].",
      "Basename ambiguity: [[alpha]].",
      "",
      "Comment %%[[hidden-link]] Nguyễn Văn A hidden%% visible.",
      "",
      "%%",
      "multi-line comment with [[beta]]",
      "%%",
      "",
      "```",
      "[[fenced-link]] and Link Hub inside fence",
      "```",
      "",
      "Inline `[[inline-code-link]]` and `Link Hub` in code. #inline/nested-tag",
      "",
    ].join("\n")
  );

  // Title mentioned unlinked more than 3 times in a single note
  write(
    root,
    "mentions/repeat.md",
    [
      "# Repeat",
      "",
      "Beta one.",
      "",
      "Beta two.",
      "",
      "Beta three.",
      "",
      "Beta four.",
      "",
      "Beta five.",
      "",
      "Also Link Hub appears once, and Anh Ba as a multi-word alias.",
      "Trần Đại Nghĩa likewise.",
      "",
    ].join("\n")
  );

  // Mention exclusion: "Quasar" appears in a fence, inline code and a comment
  // (must NOT count) plus once in plain text (must count). Source does not link it.
  write(root, "topics/quasar.md", "# Quasar\n\nA topic note.\n");
  write(
    root,
    "mentions/hidden.md",
    [
      "# Hidden Mentions",
      "",
      "```",
      "Quasar inside a fence",
      "```",
      "",
      "Inline `Quasar` in code.",
      "",
      "Comment %%Quasar hidden%% here.",
      "",
      "Plain Quasar mention outside.",
      "",
    ].join("\n")
  );

  // Term with length < 3 (title "Go" and alias "QA")
  write(
    root,
    "terms/go.md",
    "---\ntitle: Go\naliases:\n  - QA\n---\n# Go\n\nShort term note.\n"
  );
  write(
    root,
    "terms/user-of-go.md",
    "# User of Go\n\nWe write Go and run QA every day. Go go Go.\n"
  );

  // Canvas + assets (subfolder and root with same basename)
  write(
    root,
    "board.canvas",
    JSON.stringify({
      nodes: [
        { id: "n1", type: "file", file: "projects/alpha.md", x: 0, y: 0, width: 200, height: 100 },
        { id: "n2", type: "text", text: "Hello canvas", x: 300, y: 0, width: 200, height: 100 },
      ],
      edges: [{ id: "e1", fromNode: "n1", toNode: "n2" }],
    })
  );
  write(root, "assets/diagram.png", "fake-png-subfolder");
  write(root, "diagram.png", "fake-png-root");
  write(root, "assets/readme.txt", "plain text asset");

  // Ignored content
  write(root, ".obsidian/app.json", '{"theme":"obsidian"}');
  write(root, ".trash/deleted.md", "# Deleted\n");
}
