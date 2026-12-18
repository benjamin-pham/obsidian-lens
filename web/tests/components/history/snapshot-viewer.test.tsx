// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "@/../tests/helpers/render-in-vault";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/obsidian/note-preview-cache", () => ({
  fetchNotePreview: vi.fn(async () => null),
}));

import { SnapshotViewer } from "@/components/history/snapshot-viewer";
import type { GitSnapshotApiResponse } from "@/lib/git/types";

afterEach(cleanup);

describe("SnapshotViewer", () => {
  it('renders Markdown snapshot via NoteProse + NoteProperties with "Snapshot at <shortSha>" banner', () => {
    const snapshot: GitSnapshotApiResponse = {
      kind: "markdown",
      sha: "abcdef1234567890",
      filePath: "Notes/Plan.md",
      frontmatter: {
        title: "Quarterly Plan",
        tags: ["roadmap"],
      },
      html: "<h2>Goals</h2><p>Ship file history.</p>",
      sizeBytes: 256,
    };

    const { container } = render(<SnapshotViewer snapshot={snapshot} />);

    expect(screen.getByText("Snapshot at abcdef1")).toBeTruthy();
    expect(screen.getByText("Properties")).toBeTruthy();
    expect(screen.getByText("Quarterly Plan")).toBeTruthy();
    expect(screen.getByText("#roadmap")).toBeTruthy();
    expect(container.querySelector(".obsidian-prose")?.textContent).toContain("Goals");
    expect(container.querySelector(".obsidian-prose")?.textContent).toContain(
      "Ship file history.",
    );
  });

  it("renders Text snapshot inside <pre><code>", () => {
    const snapshot: GitSnapshotApiResponse = {
      kind: "text",
      sha: "1234567890abcdef",
      filePath: "settings.json",
      content: '{\n  "theme": "dark"\n}',
      sizeBytes: 22,
    };

    const { container } = render(<SnapshotViewer snapshot={snapshot} />);

    expect(screen.getByText("Snapshot at 1234567")).toBeTruthy();
    const codeEl = container.querySelector("pre > code");
    expect(codeEl).toBeTruthy();
    expect(codeEl?.textContent).toBe('{\n  "theme": "dark"\n}');
  });

  it("renders Binary and TooLarge metadata cards with file path and formatted size", () => {
    const binarySnapshot: GitSnapshotApiResponse = {
      kind: "binary",
      sha: "deadbeef12345678",
      filePath: "assets/diagram.png",
      sizeBytes: 2048,
    };

    const { rerender } = render(<SnapshotViewer snapshot={binarySnapshot} />);
    expect(screen.getByText("Binary file")).toBeTruthy();
    expect(screen.getAllByText("assets/diagram.png").length).toBeGreaterThan(0);
    expect(screen.getAllByText("2 KB").length).toBeGreaterThan(0);

    const tooLargeSnapshot: GitSnapshotApiResponse = {
      kind: "too-large",
      sha: "deadbeef12345678",
      filePath: "data/export.csv",
      sizeBytes: 5 * 1024 * 1024,
    };

    rerender(<SnapshotViewer snapshot={tooLargeSnapshot} />);
    expect(screen.getByText("File too large to preview")).toBeTruthy();
    expect(screen.getAllByText("data/export.csv").length).toBeGreaterThan(0);
    expect(screen.getAllByText("5 MB").length).toBeGreaterThan(0);
  });

  it('renders "File deleted in this commit" before missing-file errors and triggers onViewPreviousVersion', () => {
    const onViewPreviousVersion = vi.fn();

    render(
      <SnapshotViewer
        snapshot={null}
        deletedInCommit
        fromSha="998877665544"
        error="Commit or file not found"
        onViewPreviousVersion={onViewPreviousVersion}
      />,
    );

    expect(screen.getByText("File deleted in this commit")).toBeTruthy();
    expect(screen.queryByText("Commit or file not found")).toBeNull();

    const button = screen.getByRole("button", { name: "View previous version" });
    fireEvent.click(button);
    expect(onViewPreviousVersion).toHaveBeenCalledTimes(1);
  });

  it("renders loading and error states when not deletedInCommit", () => {
    const { rerender } = render(<SnapshotViewer snapshot={null} loading />);
    expect(screen.getByRole("status")).toBeTruthy();

    rerender(<SnapshotViewer snapshot={null} error="Failed to load snapshot" />);
    expect(screen.getByRole("alert").textContent).toContain("Failed to load snapshot");
  });
});
