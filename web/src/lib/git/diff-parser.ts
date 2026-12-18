import type { DiffHunk } from "@/lib/git/types";

const HUNK_HEADER_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/;

export interface ParsedUnifiedDiff {
  hunks: DiffHunk[];
  additions: number;
  deletions: number;
  isBinary: boolean;
}

/**
 * Parses `git diff --no-color --unified=3` output for a single file into
 * structured hunks, addition/deletion counts, and binary detection.
 */
export function parseUnifiedDiff(rawDiff: string): ParsedUnifiedDiff {
  if (!rawDiff) {
    return { hunks: [], additions: 0, deletions: 0, isBinary: false };
  }

  const hunks: DiffHunk[] = [];
  let additions = 0;
  let deletions = 0;
  let currentHunk: DiffHunk | null = null;
  let oldLine = 0;
  let newLine = 0;

  for (const line of rawDiff.split(/\r?\n/)) {
    const hunkMatch = HUNK_HEADER_RE.exec(line);
    if (hunkMatch) {
      const oldStart = Number(hunkMatch[1]);
      const oldLines = hunkMatch[2] !== undefined ? Number(hunkMatch[2]) : 1;
      const newStart = Number(hunkMatch[3]);
      const newLines = hunkMatch[4] !== undefined ? Number(hunkMatch[4]) : 1;

      currentHunk = {
        header: line,
        oldStart,
        oldLines,
        newStart,
        newLines,
        lines: [],
      };
      hunks.push(currentHunk);
      oldLine = oldStart;
      newLine = newStart;
      continue;
    }

    if (!currentHunk) {
      if (line.startsWith("Binary files ") || line.startsWith("GIT binary patch")) {
        return { hunks: [], additions: 0, deletions: 0, isBinary: true };
      }
      continue;
    }

    if (line.startsWith("\\")) {
      // Skip markers such as "\ No newline at end of file" without shifting line counters.
      continue;
    }

    if (line.startsWith("+")) {
      currentHunk.lines.push({
        type: "add",
        oldLineNumber: null,
        newLineNumber: newLine,
        content: line.slice(1),
      });
      newLine += 1;
      additions += 1;
    } else if (line.startsWith("-")) {
      currentHunk.lines.push({
        type: "del",
        oldLineNumber: oldLine,
        newLineNumber: null,
        content: line.slice(1),
      });
      oldLine += 1;
      deletions += 1;
    } else if (line.startsWith(" ")) {
      currentHunk.lines.push({
        type: "context",
        oldLineNumber: oldLine,
        newLineNumber: newLine,
        content: line.slice(1),
      });
      oldLine += 1;
      newLine += 1;
    }
  }

  return { hunks, additions, deletions, isBinary: false };
}
