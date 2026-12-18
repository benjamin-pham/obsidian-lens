// @vitest-environment jsdom
import { act, cleanup, fireEvent, render as rtlRender, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "@/../tests/helpers/render-in-vault";

const pushMock = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock }),
}));

vi.mock("@/components/obsidian/graph-view", () => ({
  GraphView: () => <div data-testid="mock-graph" />,
}));

vi.mock("@/lib/obsidian/note-preview-cache", () => ({
  fetchNotePreview: vi.fn(async () => null),
}));

import { resetAgentAvailabilityForTests } from "@/components/agent/use-agent-availability";
import { resetGitHistoryStatusForTests } from "@/components/history/use-git-history-status";
import { MobileHeader } from "@/components/layout/mobile-header";
import { Ribbon } from "@/components/layout/ribbon";
import { RightSidebar } from "@/components/layout/right-sidebar";
import { TabBar } from "@/components/layout/tab-bar";
import { WorkspaceShell } from "@/components/layout/workspace-shell";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { GitCommitDetail, GitCommitSummary, GitRepoStatus } from "@/lib/git/types";
import type { NoteSummary } from "@/lib/obsidian/types";
import {
  EMPTY_ACTIVE_NOTE_CONTEXT,
  HISTORY_TAB_SLUG,
  useWorkspaceStore,
} from "@/stores/workspace-store";

if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}
if (typeof Element.prototype.getAnimations === "undefined") {
  Element.prototype.getAnimations = () => [];
}
if (typeof Element.prototype.scrollIntoView === "undefined") {
  Element.prototype.scrollIntoView = () => {};
}

const NOTES: NoteSummary[] = [
  { slug: "alpha", title: "Alpha", tags: [], aliases: [], excerpt: "Alpha excerpt" },
  { slug: "beta", title: "Beta", tags: [], aliases: [], excerpt: "Beta excerpt" },
];

const COMMIT_1: GitCommitSummary = {
  sha: "1111111111111111111111111111111111111111",
  shortSha: "1111111",
  parentShas: ["2222222222222222222222222222222222222222"],
  subject: "Update alpha note",
  authorName: "Alice",
  authorDate: "2026-04-02T10:00:00Z",
};

const COMMIT_2: GitCommitSummary = {
  sha: "2222222222222222222222222222222222222222",
  shortSha: "2222222",
  parentShas: [],
  subject: "Initial commit",
  authorName: "Bob",
  authorDate: "2026-04-01T09:00:00Z",
};

const COMMIT_DETAIL: { commit: GitCommitDetail; files: [] } = {
  commit: { ...COMMIT_1, body: "" },
  files: [],
};

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function installFetchMock(repoStatus: GitRepoStatus) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const rawUrl = typeof input === "string" ? input : input.toString();
    const url = new URL(rawUrl, "http://localhost");
    const path = url.pathname;

    if (path === "/api/agent/engines") {
      return jsonResponse({ error: "Not found" }, 404);
    }

    if (path === "/api/v/demo/history/status") {
      return jsonResponse(repoStatus);
    }

    if (path === "/api/v/demo/history/commits") {
      return jsonResponse({
        commits: repoStatus.hasCommits ? [COMMIT_1, COMMIT_2] : [],
        hasMore: false,
      });
    }

    if (path.startsWith("/api/v/demo/history/commits/")) {
      return jsonResponse(COMMIT_DETAIL);
    }

    return jsonResponse({ error: "Not found" }, 404);
  });

  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function stubDesktopMatchMedia(matches = true) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn().mockImplementation((query: string) => ({
      matches,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
}

describe("Workspace Git history integration", () => {
  beforeEach(() => {
    localStorage.clear();
    pushMock.mockReset();
    resetGitHistoryStatusForTests();
    resetAgentAvailabilityForTests();
    stubDesktopMatchMedia(true);
    useWorkspaceStore.setState({
      leftSidebarOpen: true,
      rightSidebarOpen: true,
      leftPanelTab: "files",
      rightPanelTab: "outline",
      openTabs: [{ slug: "alpha", title: "Alpha" }],
      historyStack: ["alpha"],
      historyIndex: 0,
      globalGraphActive: false,
      historyViewActive: false,
      historyTarget: null,
      isEmptyWorkspace: false,
      commandOpen: false,
      activeNoteContext: {
        ...EMPTY_ACTIVE_NOTE_CONTEXT,
        currentNote: {
          slug: "alpha",
          filePath: "notes/alpha.md",
          title: "Alpha",
          tags: [],
          aliases: [],
          rawContent: "# Alpha",
          excerpt: "",
          frontmatter: {},
          wordCount: 1,
          charCount: 7,
        },
        headings: [{ id: "alpha", text: "Alpha", level: 1 }],
      },
    });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  describe("Non-Git vault (isGitRepo: false)", () => {
    it("hides Git history buttons in Ribbon and MobileHeader", async () => {
      const fetchMock = installFetchMock({ isGitRepo: false, hasCommits: false });

      render(
        <TooltipProvider>
          <Ribbon />
          <MobileHeader
            currentTitle="Alpha"
            onOpenLeft={vi.fn()}
            onOpenRight={vi.fn()}
          />
        </TooltipProvider>,
      );

      await waitFor(() =>
        expect(fetchMock).toHaveBeenCalledWith(
          "/api/v/demo/history/status",
          expect.anything(),
        ),
      );
      await act(async () => {});

      expect(screen.queryByRole("button", { name: "Git history" })).toBeNull();
    });

    it("hides File history tab in RightSidebar and falls back persisted rightPanelTab 'history' to 'outline'", async () => {
      const fetchMock = installFetchMock({ isGitRepo: false, hasCommits: false });
      useWorkspaceStore.setState({ rightPanelTab: "history" });

      render(
        <TooltipProvider>
          <RightSidebar
            headings={[{ id: "alpha", text: "Alpha", level: 1 }]}
            backlinks={[]}
            unlinkedMentions={[]}
            outgoingLinks={[]}
            tagTree={[]}
            graph={{ nodes: [], links: [] }}
            currentSlug="alpha"
          />
        </TooltipProvider>,
      );

      await waitFor(() =>
        expect(fetchMock).toHaveBeenCalledWith(
          "/api/v/demo/history/status",
          expect.anything(),
        ),
      );
      await act(async () => {});

      expect(screen.queryByRole("tab", { name: "File history" })).toBeNull();
      expect(screen.getByRole("navigation", { name: "Note outline" })).toBeTruthy();
    });

    it("hides __history__ tab in TabBar even if present in openTabs", async () => {
      const fetchMock = installFetchMock({ isGitRepo: false, hasCommits: false });
      useWorkspaceStore.setState({
        openTabs: [
          { slug: "alpha", title: "Alpha" },
          { slug: HISTORY_TAB_SLUG, title: "History", kind: "history" },
        ],
        historyViewActive: true,
      });

      render(
        <TooltipProvider>
          <TabBar currentSlug="alpha" currentTitle="Alpha" notes={NOTES} />
        </TooltipProvider>,
      );

      await waitFor(() =>
        expect(fetchMock).toHaveBeenCalledWith(
          "/api/v/demo/history/status",
          expect.anything(),
        ),
      );
      await act(async () => {});

      expect(screen.queryByText("History")).toBeNull();
      expect(screen.getByRole("link", { name: "Alpha" })).toBeTruthy();
    });

    it("ignores Ctrl/Cmd+Shift+H and does not render HistoryView even if historyViewActive was true", async () => {
      const fetchMock = installFetchMock({ isGitRepo: false, hasCommits: false });
      useWorkspaceStore.setState({ historyViewActive: true });

      rtlRender(
        <TooltipProvider>
          <WorkspaceShell
            vault="demo"
            vaults={[{ name: "demo" }]}
            tree={[]}
            notes={NOTES}
            tagTree={[]}
            graph={{ nodes: [], links: [] }}
          >
            <div data-testid="note-child">Note Body</div>
          </WorkspaceShell>
        </TooltipProvider>,
      );

      await waitFor(() =>
        expect(fetchMock).toHaveBeenCalledWith(
          "/api/v/demo/history/status",
          expect.anything(),
        ),
      );
      await act(async () => {});

      expect(screen.queryByText("Git history unavailable")).toBeNull();
      expect(screen.queryByText("Search commits…")).toBeNull();
      expect(useWorkspaceStore.getState().historyViewActive).toBe(false);
      expect(screen.getByTestId("note-child").closest(".hidden")).toBeNull();

      fireEvent.keyDown(window, { key: "H", ctrlKey: true, shiftKey: true });
      expect(useWorkspaceStore.getState().historyViewActive).toBe(false);
      expect(screen.queryByText("Git history unavailable")).toBeNull();

      fireEvent.keyDown(window, { key: "H", metaKey: true, shiftKey: true });
      expect(useWorkspaceStore.getState().historyViewActive).toBe(false);
    });
  });

  describe("Git vault (isGitRepo: true, hasCommits: true)", () => {
    it("renders Git history button in Ribbon and opens __history__ tab on click", async () => {
      installFetchMock({
        isGitRepo: true,
        hasCommits: true,
        headSha: COMMIT_1.sha,
        branch: "main",
      });

      render(
        <TooltipProvider>
          <Ribbon />
        </TooltipProvider>,
      );

      const btn = await screen.findByRole("button", { name: "Git history" });
      fireEvent.click(btn);

      const state = useWorkspaceStore.getState();
      expect(state.historyViewActive).toBe(true);
      expect(state.openTabs.some((t) => t.slug === HISTORY_TAB_SLUG)).toBe(true);
      expect(state.historyTarget).toEqual({ scope: "vault" });
    });

    it("renders Git history button in MobileHeader and opens __history__ tab on click", async () => {
      installFetchMock({
        isGitRepo: true,
        hasCommits: true,
        headSha: COMMIT_1.sha,
        branch: "main",
      });

      render(
        <TooltipProvider>
          <MobileHeader
            currentTitle="Alpha"
            onOpenLeft={vi.fn()}
            onOpenRight={vi.fn()}
          />
        </TooltipProvider>,
      );

      const btn = await screen.findByRole("button", { name: "Git history" });
      fireEvent.click(btn);

      const state = useWorkspaceStore.getState();
      expect(state.historyViewActive).toBe(true);
      expect(state.openTabs.some((t) => t.slug === HISTORY_TAB_SLUG)).toBe(true);
    });

    it("renders File history tab in RightSidebar with FileHistorySidebar and opens commit in __history__ tab", async () => {
      const fetchMock = installFetchMock({
        isGitRepo: true,
        hasCommits: true,
        headSha: COMMIT_1.sha,
        branch: "main",
      });
      const onNavigate = vi.fn();
      useWorkspaceStore.setState({ rightPanelTab: "history" });

      render(
        <TooltipProvider>
          <RightSidebar
            headings={[]}
            backlinks={[]}
            unlinkedMentions={[]}
            outgoingLinks={[]}
            tagTree={[]}
            graph={{ nodes: [], links: [] }}
            currentSlug="alpha"
            onNavigate={onNavigate}
          />
        </TooltipProvider>,
      );

      expect(await screen.findByRole("tab", { name: "File history" })).toBeTruthy();

      const commitButton = await screen.findByRole("button", {
        name: /Update alpha note/i,
      });
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringMatching(
          /\/api\/v\/demo\/history\/commits\?.*file=notes%2Falpha\.md.*limit=20/,
        ),
        expect.anything(),
      );

      fireEvent.click(commitButton);

      const state = useWorkspaceStore.getState();
      expect(state.historyViewActive).toBe(true);
      expect(state.openTabs.some((t) => t.slug === HISTORY_TAB_SLUG)).toBe(true);
      expect(state.historyTarget).toEqual({
        scope: "file",
        filePath: "notes/alpha.md",
        commitSha: COMMIT_1.sha,
      });
      expect(onNavigate).toHaveBeenCalledTimes(1);
    });

    it("shows empty prompt with vault history action in FileHistorySidebar when no note is active", async () => {
      installFetchMock({
        isGitRepo: true,
        hasCommits: true,
        headSha: COMMIT_1.sha,
        branch: "main",
      });
      useWorkspaceStore.setState({
        rightPanelTab: "history",
        activeNoteContext: EMPTY_ACTIVE_NOTE_CONTEXT,
      });

      render(
        <TooltipProvider>
          <RightSidebar
            headings={[]}
            backlinks={[]}
            unlinkedMentions={[]}
            outgoingLinks={[]}
            tagTree={[]}
            graph={{ nodes: [], links: [] }}
          />
        </TooltipProvider>,
      );

      expect(await screen.findByRole("tab", { name: "File history" })).toBeTruthy();
      const openVaultBtn = await screen.findByRole("button", {
        name: /Open vault history/i,
      });
      fireEvent.click(openVaultBtn);

      const state = useWorkspaceStore.getState();
      expect(state.historyViewActive).toBe(true);
      expect(state.historyTarget).toEqual({ scope: "vault" });
    });

    it("shows __history__ tab in TabBar, switches active view, and closes via closeHistoryTab", async () => {
      installFetchMock({
        isGitRepo: true,
        hasCommits: true,
        headSha: COMMIT_1.sha,
        branch: "main",
      });
      useWorkspaceStore.setState({
        openTabs: [
          { slug: "alpha", title: "Alpha" },
          { slug: HISTORY_TAB_SLUG, title: "History", kind: "history" },
        ],
        historyViewActive: false,
      });

      render(
        <TooltipProvider>
          <TabBar currentSlug="alpha" currentTitle="Alpha" notes={NOTES} />
        </TooltipProvider>,
      );

      const historyTabBtn = await screen.findByRole("button", { name: "History" });
      fireEvent.click(historyTabBtn);
      expect(useWorkspaceStore.getState().historyViewActive).toBe(true);

      const alphaLink = screen.getByRole("link", { name: "Alpha" });
      fireEvent.click(alphaLink);
      expect(useWorkspaceStore.getState().historyViewActive).toBe(false);

      fireEvent.click(historyTabBtn);
      expect(useWorkspaceStore.getState().historyViewActive).toBe(true);

      const closeHistoryBtn = screen.getByRole("button", { name: "Close History" });
      fireEvent.click(closeHistoryBtn);

      const state = useWorkspaceStore.getState();
      expect(state.historyViewActive).toBe(false);
      expect(state.openTabs.some((t) => t.slug === HISTORY_TAB_SLUG)).toBe(false);
    });

    it("toggles HistoryView in WorkspaceShell on Ctrl/Cmd+Shift+H and ignores when input is focused", async () => {
      installFetchMock({
        isGitRepo: true,
        hasCommits: true,
        headSha: COMMIT_1.sha,
        branch: "main",
      });

      rtlRender(
        <TooltipProvider>
          <WorkspaceShell
            vault="demo"
            vaults={[{ name: "demo" }]}
            tree={[]}
            notes={NOTES}
            tagTree={[]}
            graph={{ nodes: [], links: [] }}
          >
            <div data-testid="note-child">
              <input data-testid="note-input" />
            </div>
          </WorkspaceShell>
        </TooltipProvider>,
      );

      // Wait for Ribbon & MobileHeader Git history buttons to confirm isGitRepo resolved to true
      const gitButtons = await screen.findAllByRole("button", { name: "Git history" });
      expect(gitButtons).toHaveLength(2);

      // When focus is inside an INPUT, Ctrl+Shift+H is ignored
      const input = screen.getByTestId("note-input");
      fireEvent.keyDown(input, { key: "H", ctrlKey: true, shiftKey: true });
      expect(useWorkspaceStore.getState().historyViewActive).toBe(false);

      // Toggle ON with Ctrl+Shift+H
      fireEvent.keyDown(window, { key: "H", ctrlKey: true, shiftKey: true });
      expect(useWorkspaceStore.getState().historyViewActive).toBe(true);
      expect(await screen.findByLabelText("Search commits")).toBeTruthy();
      expect(screen.getByTestId("note-child").closest(".hidden")).not.toBeNull();

      // Toggle OFF with Cmd+Shift+H
      fireEvent.keyDown(window, { key: "H", metaKey: true, shiftKey: true });
      expect(useWorkspaceStore.getState().historyViewActive).toBe(false);
      expect(screen.queryByLabelText("Search commits")).toBeNull();
      expect(screen.getByTestId("note-child").closest(".hidden")).toBeNull();
    });
  });
});
