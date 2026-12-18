// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DiffViewer, pairSplitRows } from "@/components/history/diff-viewer";
import type { DiffLine, GitFileDiff } from "@/lib/git/types";

afterEach(cleanup);

function makeDiff(overrides: Partial<GitFileDiff> = {}): GitFileDiff {
  return {
    fromSha: "aaaa1111bbbb2222",
    toSha: "cccc3333dddd4444",
    filePath: "notes/plan.md",
    isBinary: false,
    tooLarge: false,
    additions: 1,
    deletions: 1,
    hunks: [
      {
        header: "@@ -1,3 +1,3 @@",
        oldStart: 1,
        oldLines: 3,
        newStart: 1,
        newLines: 3,
        lines: [
          { type: "context", oldLineNumber: 1, newLineNumber: 1, content: "# Plan" },
          { type: "del", oldLineNumber: 2, newLineNumber: null, content: "old line" },
          { type: "add", oldLineNumber: null, newLineNumber: 2, content: "new line" },
          { type: "context", oldLineNumber: 3, newLineNumber: 3, content: "tail" },
        ],
      },
    ],
    ...overrides,
  };
}

describe("pairSplitRows", () => {
  it("pairs adjacent deletions and additions side-by-side and pads uneven runs", () => {
    const lines: DiffLine[] = [
      { type: "context", oldLineNumber: 1, newLineNumber: 1, content: "ctx-1" },
      { type: "del", oldLineNumber: 2, newLineNumber: null, content: "del-1" },
      { type: "del", oldLineNumber: 3, newLineNumber: null, content: "del-2" },
      { type: "add", oldLineNumber: null, newLineNumber: 2, content: "add-1" },
      { type: "context", oldLineNumber: 4, newLineNumber: 3, content: "ctx-2" },
    ];

    expect(pairSplitRows(lines)).toEqual([
      { left: lines[0], right: lines[0] },
      { left: lines[1], right: lines[3] },
      { left: lines[2], right: null },
      { left: lines[4], right: lines[4] },
    ]);
  });
});

describe("DiffViewer", () => {
  it("renders unified diff lines with old/new line numbers and +/- indicators", () => {
    const { container } = render(<DiffViewer diff={makeDiff()} layout="unified" />);

    expect(screen.getByText("@@ -1,3 +1,3 @@")).toBeTruthy();

    const rows = Array.from(container.querySelectorAll("tbody tr[data-line-type]"));
    expect(rows).toHaveLength(4);

    // Context row: old=1, new=1
    expect(rows[0].getAttribute("data-line-type")).toBe("context");
    expect(within(rows[0] as HTMLElement).getAllByText("1")).toHaveLength(2);
    expect(rows[0].textContent).toContain("# Plan");

    // Deletion row: old=2, indicator="-", content="old line"
    expect(rows[1].getAttribute("data-line-type")).toBe("del");
    expect(rows[1].textContent).toContain("2");
    expect(rows[1].textContent).toContain("-");
    expect(rows[1].textContent).toContain("old line");

    // Addition row: new=2, indicator="+", content="new line"
    expect(rows[2].getAttribute("data-line-type")).toBe("add");
    expect(rows[2].textContent).toContain("2");
    expect(rows[2].textContent).toContain("+");
    expect(rows[2].textContent).toContain("new line");

    // Context row: old=3, new=3
    expect(rows[3].getAttribute("data-line-type")).toBe("context");
    expect(within(rows[3] as HTMLElement).getAllByText("3")).toHaveLength(2);
  });

  it("renders split diff pairing deletions on the left and additions on the right", () => {
    const diff = makeDiff({
      additions: 1,
      deletions: 2,
      hunks: [
        {
          header: "@@ -1,4 +1,3 @@",
          oldStart: 1,
          oldLines: 4,
          newStart: 1,
          newLines: 3,
          lines: [
            { type: "context", oldLineNumber: 1, newLineNumber: 1, content: "header" },
            { type: "del", oldLineNumber: 2, newLineNumber: null, content: "removed A" },
            { type: "del", oldLineNumber: 3, newLineNumber: null, content: "removed B" },
            { type: "add", oldLineNumber: null, newLineNumber: 2, content: "added A" },
            { type: "context", oldLineNumber: 4, newLineNumber: 3, content: "footer" },
          ],
        },
      ],
    });

    const { container } = render(<DiffViewer diff={diff} layout="split" />);
    const rows = Array.from(container.querySelectorAll("tbody tr[data-split-row]"));
    expect(rows).toHaveLength(4);

    // Row 0: context on both sides
    const r0Cells = rows[0].querySelectorAll("td");
    expect(r0Cells[2].textContent).toBe("header");
    expect(r0Cells[5].textContent).toBe("header");

    // Row 1: removed A paired with added A
    const r1Cells = rows[1].querySelectorAll("td");
    expect(r1Cells[0].textContent).toBe("2");
    expect(r1Cells[1].textContent).toBe("-");
    expect(r1Cells[2].textContent).toBe("removed A");
    expect(r1Cells[3].textContent).toBe("2");
    expect(r1Cells[4].textContent).toBe("+");
    expect(r1Cells[5].textContent).toBe("added A");

    // Row 2: removed B on left, empty filler on right
    const r2Cells = rows[2].querySelectorAll("td");
    expect(r2Cells[0].textContent).toBe("3");
    expect(r2Cells[1].textContent).toBe("-");
    expect(r2Cells[2].textContent).toBe("removed B");
    expect(r2Cells[3].textContent).toBe("");
    expect(r2Cells[4].textContent).toBe("");
    expect(r2Cells[5].textContent).toBe("");
  });

  it("renders informative state for binary files", () => {
    render(<DiffViewer diff={makeDiff({ isBinary: true, hunks: [] })} layout="unified" />);
    expect(screen.getByText(/binary file/i)).toBeTruthy();
  });

  it("renders informative state for too-large diffs", () => {
    render(<DiffViewer diff={makeDiff({ tooLarge: true, hunks: [] })} layout="unified" />);
    expect(screen.getByText(/too large/i)).toBeTruthy();
  });

  it('renders "No text changes" when hunks is empty', () => {
    render(
      <DiffViewer
        diff={makeDiff({ additions: 0, deletions: 0, hunks: [] })}
        layout="unified"
      />,
    );
    expect(screen.getByText("No text changes")).toBeTruthy();
  });

  it("renders loading and error states", () => {
    const { rerender } = render(<DiffViewer diff={null} layout="unified" loading />);
    expect(screen.getByRole("status")).toBeTruthy();

    rerender(<DiffViewer diff={null} layout="unified" error="Failed to load diff" />);
    expect(screen.getByRole("alert").textContent).toContain("Failed to load diff");
  });
});
