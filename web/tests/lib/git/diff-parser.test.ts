import { describe, expect, it } from "vitest";
import { parseUnifiedDiff } from "@/lib/git/diff-parser";

describe("parseUnifiedDiff", () => {
  it("returns empty result for an empty string", () => {
    expect(parseUnifiedDiff("")).toEqual({
      hunks: [],
      additions: 0,
      deletions: 0,
      isBinary: false,
    });
  });

  it("detects binary diffs from both 'Binary files' and 'GIT binary patch' markers", () => {
    const binaryFilesDiff = [
      "diff --git a/img.png b/img.png",
      "new file mode 100644",
      "index 0000000..1234567",
      "Binary files /dev/null and b/img.png differ",
      "",
    ].join("\n");

    expect(parseUnifiedDiff(binaryFilesDiff)).toEqual({
      hunks: [],
      additions: 0,
      deletions: 0,
      isBinary: true,
    });

    expect(parseUnifiedDiff("Binary files a/img.png and b/img.png differ\n")).toEqual({
      hunks: [],
      additions: 0,
      deletions: 0,
      isBinary: true,
    });

    const gitBinaryPatchDiff = [
      "diff --git a/img.png b/img.png",
      "index 1234567..89abcdef 100644",
      "GIT binary patch",
      "literal 4",
      "LcmZQzU|<0R002M$",
      "",
    ].join("\n");

    expect(parseUnifiedDiff(gitBinaryPatchDiff)).toEqual({
      hunks: [],
      additions: 0,
      deletions: 0,
      isBinary: true,
    });
  });

  it("parses multi-hunk unified diffs with accurate line numbers and counts", () => {
    const rawDiff = [
      "diff --git a/notes/guide.md b/notes/guide.md",
      "index 1111111..2222222 100644",
      "--- a/notes/guide.md",
      "+++ b/notes/guide.md",
      "@@ -2,4 +2,5 @@ ## Intro",
      " line 2",
      "-line 3 old",
      "+line 3 new",
      "+line 3 extra",
      " line 4",
      " line 5",
      "@@ -20,3 +21,2 @@ ## Outro",
      " line 20",
      "-line 21 removed",
      " line 22",
      "",
    ].join("\n");

    const parsed = parseUnifiedDiff(rawDiff);

    expect(parsed.isBinary).toBe(false);
    expect(parsed.additions).toBe(2);
    expect(parsed.deletions).toBe(2);
    expect(parsed.hunks).toHaveLength(2);

    expect(parsed.hunks[0]).toEqual({
      header: "@@ -2,4 +2,5 @@ ## Intro",
      oldStart: 2,
      oldLines: 4,
      newStart: 2,
      newLines: 5,
      lines: [
        { type: "context", oldLineNumber: 2, newLineNumber: 2, content: "line 2" },
        { type: "del", oldLineNumber: 3, newLineNumber: null, content: "line 3 old" },
        { type: "add", oldLineNumber: null, newLineNumber: 3, content: "line 3 new" },
        { type: "add", oldLineNumber: null, newLineNumber: 4, content: "line 3 extra" },
        { type: "context", oldLineNumber: 4, newLineNumber: 5, content: "line 4" },
        { type: "context", oldLineNumber: 5, newLineNumber: 6, content: "line 5" },
      ],
    });

    expect(parsed.hunks[1]).toEqual({
      header: "@@ -20,3 +21,2 @@ ## Outro",
      oldStart: 20,
      oldLines: 3,
      newStart: 21,
      newLines: 2,
      lines: [
        { type: "context", oldLineNumber: 20, newLineNumber: 21, content: "line 20" },
        { type: "del", oldLineNumber: 21, newLineNumber: null, content: "line 21 removed" },
        { type: "context", oldLineNumber: 22, newLineNumber: 22, content: "line 22" },
      ],
    });
  });

  it("defaults omitted hunk line counts to 1", () => {
    const rawDiff = [
      "--- a/a.md",
      "+++ b/a.md",
      "@@ -1 +1 @@",
      "-old",
      "+new",
    ].join("\n");

    const parsed = parseUnifiedDiff(rawDiff);
    expect(parsed.hunks).toEqual([
      {
        header: "@@ -1 +1 @@",
        oldStart: 1,
        oldLines: 1,
        newStart: 1,
        newLines: 1,
        lines: [
          { type: "del", oldLineNumber: 1, newLineNumber: null, content: "old" },
          { type: "add", oldLineNumber: null, newLineNumber: 1, content: "new" },
        ],
      },
    ]);
    expect(parsed.additions).toBe(1);
    expect(parsed.deletions).toBe(1);
  });

  it("handles root-commit all-additions and full-deletion hunks", () => {
    const addDiff = [
      "diff --git a/new.md b/new.md",
      "new file mode 100644",
      "index 0000000..abcdef1",
      "--- /dev/null",
      "+++ b/new.md",
      "@@ -0,0 +1,3 @@",
      "+first",
      "+second",
      "+third",
    ].join("\n");

    expect(parseUnifiedDiff(addDiff)).toEqual({
      isBinary: false,
      additions: 3,
      deletions: 0,
      hunks: [
        {
          header: "@@ -0,0 +1,3 @@",
          oldStart: 0,
          oldLines: 0,
          newStart: 1,
          newLines: 3,
          lines: [
            { type: "add", oldLineNumber: null, newLineNumber: 1, content: "first" },
            { type: "add", oldLineNumber: null, newLineNumber: 2, content: "second" },
            { type: "add", oldLineNumber: null, newLineNumber: 3, content: "third" },
          ],
        },
      ],
    });

    const delDiff = [
      "diff --git a/old.md b/old.md",
      "deleted file mode 100644",
      "index abcdef1..0000000",
      "--- a/old.md",
      "+++ /dev/null",
      "@@ -1,2 +0,0 @@",
      "-alpha",
      "-beta",
    ].join("\n");

    expect(parseUnifiedDiff(delDiff)).toEqual({
      isBinary: false,
      additions: 0,
      deletions: 2,
      hunks: [
        {
          header: "@@ -1,2 +0,0 @@",
          oldStart: 1,
          oldLines: 2,
          newStart: 0,
          newLines: 0,
          lines: [
            { type: "del", oldLineNumber: 1, newLineNumber: null, content: "alpha" },
            { type: "del", oldLineNumber: 2, newLineNumber: null, content: "beta" },
          ],
        },
      ],
    });
  });

  it("ignores '\\ No newline at end of file' without shifting line numbers or emitting bogus lines", () => {
    const rawDiff = [
      "--- a/note.md",
      "+++ b/note.md",
      "@@ -1,2 +1,3 @@",
      " first",
      "-second",
      "\\ No newline at end of file",
      "+second updated",
      "+third",
      "\\ No newline at end of file",
      "",
    ].join("\n");

    const parsed = parseUnifiedDiff(rawDiff);

    expect(parsed).toEqual({
      isBinary: false,
      additions: 2,
      deletions: 1,
      hunks: [
        {
          header: "@@ -1,2 +1,3 @@",
          oldStart: 1,
          oldLines: 2,
          newStart: 1,
          newLines: 3,
          lines: [
            { type: "context", oldLineNumber: 1, newLineNumber: 1, content: "first" },
            { type: "del", oldLineNumber: 2, newLineNumber: null, content: "second" },
            { type: "add", oldLineNumber: null, newLineNumber: 2, content: "second updated" },
            { type: "add", oldLineNumber: null, newLineNumber: 3, content: "third" },
          ],
        },
      ],
    });
  });
});
