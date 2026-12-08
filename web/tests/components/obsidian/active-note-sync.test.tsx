/**
 * @vitest-environment jsdom
 */
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ActiveNoteSync } from "@/components/obsidian/active-note-sync";
import {
  EMPTY_ACTIVE_NOTE_CONTEXT,
  useWorkspaceStore,
} from "@/stores/workspace-store";

describe("ActiveNoteSync", () => {
  beforeEach(() => {
    useWorkspaceStore.setState({
      openTabs: [],
      historyStack: [],
      historyIndex: -1,
      activeNoteContext: EMPTY_ACTIVE_NOTE_CONTEXT,
    });
  });

  afterEach(() => {
    cleanup();
  });

  it("syncs activeNoteContext and opens a tab for non-empty note slugs", () => {
    render(
      <ActiveNoteSync
        currentNote={{
          slug: "alpha",
          filePath: "alpha.md",
          title: "Alpha",
          tags: [],
          aliases: [],
          rawContent: "",
          excerpt: "",
          frontmatter: {},
          wordCount: 12,
          charCount: 64,
        }}
        headings={[{ level: 1, text: "Intro", id: "intro" }]}
        backlinks={[]}
        unlinkedMentions={[]}
        outgoingLinks={[]}
      />
    );

    const state = useWorkspaceStore.getState();
    expect(state.activeNoteContext.currentNote?.slug).toBe("alpha");
    expect(state.activeNoteContext.headings).toHaveLength(1);
    expect(state.openTabs).toEqual([{ slug: "alpha", title: "Alpha" }]);
  });

  it("does not add an empty-slug tab when vault is empty", () => {
    render(
      <ActiveNoteSync
        currentNote={{
          slug: "",
          filePath: "",
          title: "Brainspace Vault",
          tags: [],
          aliases: [],
          rawContent: "",
          excerpt: "",
          frontmatter: {},
          wordCount: 0,
          charCount: 0,
        }}
        headings={[]}
        backlinks={[]}
        unlinkedMentions={[]}
        outgoingLinks={[]}
      />
    );

    expect(useWorkspaceStore.getState().openTabs).toEqual([]);
    expect(
      useWorkspaceStore.getState().activeNoteContext.currentNote?.title
    ).toBe("Brainspace Vault");
  });

  it("does not auto-open home note when isHome is true and isEmptyWorkspace is true", () => {
    useWorkspaceStore.setState({ openTabs: [], isEmptyWorkspace: true });

    render(
      <ActiveNoteSync
        isHome
        currentNote={{
          slug: "index",
          filePath: "index.md",
          title: "Home",
          tags: [],
          aliases: [],
          rawContent: "",
          excerpt: "",
          frontmatter: {},
          wordCount: 5,
          charCount: 20,
        }}
        headings={[]}
        backlinks={[]}
        unlinkedMentions={[]}
        outgoingLinks={[]}
      />
    );

    expect(useWorkspaceStore.getState().openTabs).toEqual([]);
    expect(useWorkspaceStore.getState().isEmptyWorkspace).toBe(true);
  });
});
