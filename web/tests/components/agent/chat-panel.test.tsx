// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
}));

vi.mock("@/components/obsidian/graph-view", () => ({
  GraphView: () => <div data-testid="mock-graph" />,
}));

const abort = vi.fn();
const startRunMock = vi.fn();
vi.mock("@/lib/agent/client", () => ({
  startRun: (opts: { vault: string; text: string }) => startRunMock(opts),
  // Saved answers render as plain text in these tests.
  renderAnswer: async () => null,
}));

import { ChatPanel, parseOpenNoteAction } from "@/components/agent/chat-panel";
import { resetAgentAvailabilityForTests } from "@/components/agent/use-agent-availability";
import { Ribbon } from "@/components/layout/ribbon";
import { RightSidebar } from "@/components/layout/right-sidebar";
import { VaultProvider } from "@/components/obsidian/vault-context";
import { TooltipProvider } from "@/components/ui/tooltip";
import { buildSourcesSurface } from "@/lib/agent/a2ui";
import { listSessions, saveSession, type SavedSession } from "@/lib/agent/chat-history";
import type { EngineInfo } from "@/lib/agent/engines";
import type { TreeNode } from "@/lib/obsidian/types";
import { noteHref } from "@/lib/obsidian/url";
import { useAgentStore } from "@/stores/agent-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}
if (typeof Element.prototype.scrollIntoView === "undefined") {
  Element.prototype.scrollIntoView = () => {};
}
if (typeof Element.prototype.getAnimations === "undefined") {
  Element.prototype.getAnimations = () => [];
}

const ENGINES: EngineInfo[] = [
  {
    id: "claude",
    label: "Claude",
    available: true,
    models: [
      { id: "claude-opus-5-5", label: "opus" },
      { id: "claude-sonnet-5-5", label: "sonnet" },
    ],
  },
  {
    id: "codex",
    label: "Codex",
    available: false,
    reason: "codex CLI not found",
    models: [{ id: "gpt-6.1-sol", label: "gpt-6.1-sol" }],
  },
];

function mockEngines(status: number, engines: EngineInfo[] = ENGINES) {
  const fetchMock = vi.fn(async (url: string) => {
    if (url === "/api/agent/engines") {
      return new Response(
        JSON.stringify(status === 200 ? { engines } : { error: "Not found" }),
        { status, headers: { "Content-Type": "application/json" } },
      );
    }
    if (url.endsWith("/history/status")) {
      return new Response(
        JSON.stringify({ isGitRepo: false, hasCommits: false }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    throw new Error(`unexpected fetch ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const VAULT = "demo";

function renderSidebarAndRibbon() {
  return render(
    <TooltipProvider>
      <VaultProvider vault={VAULT} vaults={[]}>
        <Ribbon />
        <RightSidebar
          headings={[]}
          backlinks={[]}
          unlinkedMentions={[]}
          outgoingLinks={[]}
          tagTree={[]}
          graph={{ nodes: [], links: [] } as never}
        />
      </VaultProvider>
    </TooltipProvider>,
  );
}

function renderPanel(tree: TreeNode[] = []) {
  return render(
    <TooltipProvider>
      <ChatPanel vault={VAULT} tree={tree} />
    </TooltipProvider>,
  );
}

beforeEach(() => {
  localStorage.clear();
  resetAgentAvailabilityForTests();
  push.mockReset();
  abort.mockReset();
  startRunMock.mockReset();
  startRunMock.mockImplementation(({ text }: { text: string }) => {
    useAgentStore.getState().beginRun("run-1", text);
    return {
      abort: () => {
        abort();
        useAgentStore.getState().finishRun("run-1");
      },
    };
  });
  useAgentStore.setState({
    vault: null,
    items: [],
    trail: [],
    status: "idle",
    runId: undefined,
    pendingHighlight: null,
    engine: null,
    model: null,
  });
  useWorkspaceStore.setState({
    rightSidebarOpen: true,
    rightPanelTab: "outline",
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ChatPanel / sidebar integration", () => {
  it("hides tab and ribbon icon when /api/agent/engines returns 404", async () => {
    const fetchMock = mockEngines(404);
    renderSidebarAndRibbon();
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/agent/engines",
        expect.anything(),
      ),
    );
    await act(async () => {});
    expect(screen.queryByRole("tab", { name: "Chat" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Chat" })).toBeNull();
    expect(screen.getByRole("tab", { name: "Tags" })).toBeTruthy();
  });

  it("shows the Chat tab and ribbon icon when enabled; ribbon opens the chat tab", async () => {
    mockEngines(200);
    useWorkspaceStore.setState({ rightSidebarOpen: false });
    renderSidebarAndRibbon();
    expect(await screen.findByRole("tab", { name: "Chat" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Chat" }));
    expect(useWorkspaceStore.getState().rightPanelTab).toBe("chat");
    expect(useWorkspaceStore.getState().rightSidebarOpen).toBe(true);
  });

  it("one Model dropdown under the input groups models by engine; codex disabled with reason", async () => {
    mockEngines(200);
    renderPanel();
    const trigger = await screen.findByRole("combobox", { name: "Model" });
    await waitFor(() => expect(useAgentStore.getState().engine).toBe("claude"));
    expect(useAgentStore.getState().model).toBe("claude-opus-5-5");
    expect(trigger.textContent).toContain("Claude · opus");
    // Lives in the bottom composer, not the top bar.
    expect(trigger.closest("form")).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: "Engine" })).toBeNull();

    fireEvent.click(trigger);
    await screen.findByRole("option", { name: "sonnet" });
    expect(screen.getByText("Codex (codex CLI not found)")).toBeTruthy();
    const codex = screen.getByRole("option", { name: "gpt-6.1-sol" });
    expect(codex.getAttribute("aria-disabled")).toBe("true");
    expect(
      screen.getByRole("option", { name: "opus" }).getAttribute("aria-disabled"),
    ).not.toBe("true");

    const sonnet = screen.getByRole("option", { name: "sonnet" });
    // base-ui selects on a full pointer sequence, not on a bare click.
    fireEvent.pointerDown(sonnet, { pointerType: "mouse" });
    fireEvent.mouseDown(sonnet);
    fireEvent.pointerUp(sonnet, { pointerType: "mouse" });
    fireEvent.mouseUp(sonnet);
    fireEvent.click(sonnet);
    await waitFor(() =>
      expect(useAgentStore.getState().model).toBe("claude-sonnet-5-5"),
    );
    expect(useAgentStore.getState().engine).toBe("claude");
  });

  it("the graph button opens the trail dialog inside the chat panel; Escape closes it", async () => {
    mockEngines(200);
    const { container } = renderPanel();
    await waitFor(() => expect(useAgentStore.getState().engine).toBe("claude"));
    const toggle = screen.getByRole("button", { name: "Agent trail" });
    expect(toggle.closest("form")).toBeTruthy();
    expect((toggle as HTMLButtonElement).disabled).toBe(true);

    act(() => {
      useAgentStore.setState({ trail: [{ slug: "a", kind: "read", order: 0 }] });
    });
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(toggle);
    const dialog = await screen.findByRole("dialog", { name: "Trail (1 note · 1 read)" });
    expect(container.querySelector('[data-slot="chat-panel"]')!.contains(dialog)).toBe(true);
    expect(toggle.getAttribute("aria-pressed")).toBe("true");

    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
  });

  it("replaces a persisted engine that is no longer available", async () => {
    mockEngines(200);
    useAgentStore.setState({ engine: "codex", model: "gpt-6.1-sol" });
    renderPanel();
    await waitFor(() => expect(useAgentStore.getState().engine).toBe("claude"));
    expect(useAgentStore.getState().model).toBe("claude-opus-5-5");
  });

  it("passes the vault tree to the composer for @ mentions", async () => {
    mockEngines(200);
    renderPanel([{ path: "Plan.md", name: "Plan", slug: "plan", type: "file", kind: "note" }]);
    await waitFor(() => expect(useAgentStore.getState().engine).toBe("claude"));
    const input = screen.getByPlaceholderText("Ask about this vault…") as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: "@pl" } });
    expect(await screen.findByRole("option", { name: /Plan/ })).toBeTruthy();
  });

  it("disables sending when no engine is available", async () => {
    mockEngines(200, [{ ...ENGINES[1] }]);
    renderPanel();
    await screen.findByText(/codex CLI not found/, { selector: "li" });
    const input = screen.getByPlaceholderText("Ask about this vault…");
    fireEvent.change(input, { target: { value: "hello" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(startRunMock).not.toHaveBeenCalled();
    expect(
      (screen.getByRole("button", { name: "Send" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("Enter sends, shows user item, button switches to Stop; Stop calls abort", async () => {
    mockEngines(200);
    renderPanel();
    await waitFor(() => expect(useAgentStore.getState().engine).toBe("claude"));
    const input = screen.getByPlaceholderText("Ask about this vault…");
    expect(
      (screen.getByRole("button", { name: "Send" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);

    fireEvent.change(input, { target: { value: "line one" } });
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    expect(startRunMock).not.toHaveBeenCalled();

    fireEvent.keyDown(input, { key: "Enter" });
    expect(startRunMock).toHaveBeenCalledTimes(1);
    expect(startRunMock.mock.calls[0][0]).toMatchObject({
      vault: VAULT,
      text: "line one",
    });
    expect(screen.getByText("line one")).toBeTruthy();
    expect((input as HTMLTextAreaElement).value).toBe("");

    const stop = screen.getByRole("button", { name: "Stop" });
    fireEvent.click(stop);
    expect(abort).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
  });

  it("shows animated typing dots while the agent is answering", async () => {
    mockEngines(200);
    renderPanel();
    await waitFor(() => expect(useAgentStore.getState().engine).toBe("claude"));
    expect(screen.queryByRole("status", { name: "Responding…" })).toBeNull();

    const input = screen.getByPlaceholderText("Ask about this vault…");
    fireEvent.change(input, { target: { value: "q" } });
    fireEvent.keyDown(input, { key: "Enter" });
    const dots = screen.getByRole("status", { name: "Responding…" });
    expect(dots.querySelectorAll("span").length).toBe(3);

    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(screen.queryByRole("status", { name: "Responding…" })).toBeNull();
  });

  it("outline points on the left jump to each user question", async () => {
    mockEngines(200);
    useAgentStore.setState({ vault: VAULT });
    renderPanel();
    act(() => {
      useAgentStore.setState({
        items: [
          { kind: "user", id: "u1", text: "Q1", createdAt: 1 },
          { kind: "assistant", id: "a1", text: "A1", done: false },
          { kind: "user", id: "u2", text: "Q2", createdAt: 2 },
          { kind: "user", id: "u3", text: "Q3", createdAt: 3 },
        ],
      });
    });
    const scrolled: Element[] = [];
    const spy = vi
      .spyOn(Element.prototype, "scrollIntoView")
      .mockImplementation(function (this: Element) {
        scrolled.push(this);
      });
    const nav = screen.getByRole("navigation", { name: "Questions in this conversation" });
    expect(nav.querySelectorAll("button")).toHaveLength(3);
    fireEvent.click(screen.getByRole("button", { name: "Go to question 2/3: Q2" }));
    expect(scrolled.at(-1)?.getAttribute("data-chat-anchor")).toBe("u2");
    expect(scrolled.at(-1)?.textContent).toBe("Q2");
    spy.mockRestore();
  });

  it("New clears items and trail and aborts the in-flight run", async () => {
    mockEngines(200);
    renderPanel();
    await waitFor(() => expect(useAgentStore.getState().engine).toBe("claude"));
    const input = screen.getByPlaceholderText("Ask about this vault…");
    fireEvent.change(input, { target: { value: "q" } });
    fireEvent.keyDown(input, { key: "Enter" });
    act(() => {
      useAgentStore.setState({ trail: [{ slug: "a", kind: "read" } as never] });
    });
    fireEvent.click(screen.getByRole("button", { name: "New" }));
    expect(abort).toHaveBeenCalledTimes(1);
    expect(useAgentStore.getState().items).toEqual([]);
    expect(useAgentStore.getState().trail).toEqual([]);
    expect(useAgentStore.getState().vault).toBe(VAULT);
  });

  it("Clear conversation is disabled when empty; Cancel keeps, Delete clears and aborts", async () => {
    mockEngines(200);
    renderPanel();
    await waitFor(() => expect(useAgentStore.getState().engine).toBe("claude"));
    const trash = screen.getByRole("button", { name: "Clear conversation" });
    expect((trash as HTMLButtonElement).disabled).toBe(true);

    const input = screen.getByPlaceholderText("Ask about this vault…");
    fireEvent.change(input, { target: { value: "q" } });
    fireEvent.keyDown(input, { key: "Enter" });
    act(() => {
      useAgentStore.setState({ trail: [{ slug: "a", kind: "read", order: 0 }] });
    });
    expect((trash as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(trash);
    expect(await screen.findByText("Clear conversation?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByText("Clear conversation?")).toBeNull());
    expect(abort).not.toHaveBeenCalled();
    expect(useAgentStore.getState().items.length).toBeGreaterThan(0);

    fireEvent.click(trash);
    await screen.findByText("Clear conversation?");
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(abort).toHaveBeenCalledTimes(1);
    expect(useAgentStore.getState().items).toEqual([]);
    expect(useAgentStore.getState().trail).toEqual([]);
    await waitFor(() => expect(screen.queryByText("Clear conversation?")).toBeNull());
  });

  it("aborts the run on unmount and resets on vault change", async () => {
    mockEngines(200);
    const { rerender, unmount } = renderPanel();
    await waitFor(() => expect(useAgentStore.getState().engine).toBe("claude"));
    const input = screen.getByPlaceholderText("Ask about this vault…");
    fireEvent.change(input, { target: { value: "q" } });
    fireEvent.keyDown(input, { key: "Enter" });
    rerender(
      <TooltipProvider>
        <ChatPanel vault="other" />
      </TooltipProvider>,
    );
    expect(abort).toHaveBeenCalledTimes(1);
    expect(useAgentStore.getState().vault).toBe("other");
    expect(useAgentStore.getState().items).toEqual([]);

    fireEvent.change(screen.getByPlaceholderText("Ask about this vault…"), {
      target: { value: "q2" },
    });
    fireEvent.keyDown(screen.getByPlaceholderText("Ask about this vault…"), {
      key: "Enter",
    });
    unmount();
    expect(abort).toHaveBeenCalledTimes(2);
  });

  it("clicking Open in sources pushes noteHref and requests highlight", async () => {
    mockEngines(200);
    useAgentStore.setState({ vault: VAULT });
    renderPanel();
    act(() => {
      useAgentStore.setState({
        items: [
          {
            kind: "a2ui",
            id: "ui-1",
            messages: buildSourcesSurface("s", [
              {
                path: "Folder/Note",
                quote: "the quote",
                heading: "Intro",
                title: "Note",
              },
            ]),
          },
        ],
      });
    });
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    expect(push).toHaveBeenCalledWith(noteHref(VAULT, "Folder/Note"));
    expect(useAgentStore.getState().pendingHighlight).toMatchObject({
      slug: "Folder/Note",
      quote: "the quote",
      heading: "Intro",
    });
  });

  it("an error item shows Retry, which re-runs the retry text", async () => {
    mockEngines(200);
    useAgentStore.setState({ vault: VAULT });
    renderPanel();
    await waitFor(() => expect(useAgentStore.getState().engine).toBe("claude"));
    act(() => {
      useAgentStore.setState({
        items: [
          {
            kind: "error",
            id: "e-1",
            message: "Busy, try again later",
            retryText: "again",
          },
        ],
      });
    });
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(startRunMock).toHaveBeenCalledTimes(1);
    expect(startRunMock.mock.calls[0][0]).toMatchObject({
      vault: VAULT,
      text: "again",
    });
  });

  it("Retry on an error that kept a draft puts text and files back in the composer instead of resending", async () => {
    mockEngines(200);
    useAgentStore.setState({ vault: VAULT });
    renderPanel();
    await waitFor(() => expect(useAgentStore.getState().engine).toBe("claude"));
    const draft = { text: "", attachments: [{ id: "a1", kind: "text" as const, file: new File(["x"], "kept.md") }] };
    act(() => {
      useAgentStore.setState({
        items: [{ kind: "error", id: "e-1", message: "Cannot prepare the image.", retryText: "" }],
        retryDrafts: { "e-1": draft },
      });
    });
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(startRunMock).not.toHaveBeenCalled();
    expect(await screen.findByText("kept.md")).toBeTruthy();
    expect(useAgentStore.getState().draft).toBeNull();
  });

  it("tool items are collapsed lines with the name and first 60 chars of args", async () => {
    mockEngines(200);
    useAgentStore.setState({ vault: VAULT });
    renderPanel();
    const args = JSON.stringify({ query: "x".repeat(100) });
    act(() => {
      useAgentStore.setState({
        items: [{ kind: "tool", id: "t-1", name: "search_vault", args }],
      });
    });
    const trigger = screen.getByRole("button", { name: /search_vault/ });
    expect(trigger.textContent).toBe(`search_vault${args.slice(0, 60)}`);
  });

  it("persisted rightPanelTab 'chat' with feature disabled renders outline", async () => {
    const fetchMock = mockEngines(404);
    useWorkspaceStore.setState({ rightPanelTab: "chat" });
    renderSidebarAndRibbon();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await act(async () => {});
    expect(
      screen.getByRole("navigation", { name: "Note outline" }),
    ).toBeTruthy();
    expect(screen.queryByPlaceholderText("Ask about this vault…")).toBeNull();
  });
});

const SAVED_SID = "33333333-3333-4333-8333-333333333333";

function seed(over: Partial<SavedSession> & { id: string; question: string }): void {
  const { question, ...rest } = over;
  saveSession(localStorage, {
    vault: VAULT,
    createdAt: 1000,
    updatedAt: 1000,
    engine: "claude",
    model: "claude-sonnet-5-5",
    sessionId: SAVED_SID,
    items: [
      { kind: "user", id: `u-${rest.id}`, text: question, createdAt: 1000 },
      { kind: "assistant", id: `a-${rest.id}`, text: `Trả lời ${question}`, done: true },
    ],
    trail: [],
    ...rest,
  });
}

async function openHistory() {
  fireEvent.click(screen.getByRole("button", { name: "Chat history" }));
  return screen.findByRole("dialog", { name: "Chat history" });
}

describe("ChatPanel / session history", () => {
  it("lists saved sessions of this vault, newest first; empty state when none", async () => {
    mockEngines(200);
    renderPanel();
    await waitFor(() => expect(useAgentStore.getState().engine).toBe("claude"));
    let pop = await openHistory();
    expect(pop.textContent).toContain("No sessions yet");
    fireEvent.keyDown(pop, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Chat history" })).toBeNull());

    act(() => {
      seed({ id: "old", question: "Câu cũ", updatedAt: 1 });
      seed({ id: "new", question: "Câu mới", updatedAt: 2 });
      seed({ id: "x", question: "Vault khác", vault: "other" });
    });
    pop = await openHistory();
    const rows = screen.getAllByRole("button", { name: /^Open session / });
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringContaining("Câu mới"),
      expect.stringContaining("Câu cũ"),
    ]);
    expect(pop.textContent).not.toContain("Vault khác");
  });

  it("clicking a row opens that session with its engine/model and closes the list", async () => {
    mockEngines(200);
    seed({ id: "s1", question: "Câu cũ" });
    renderPanel();
    await waitFor(() => expect(useAgentStore.getState().model).toBe("claude-opus-5-5"));
    await openHistory();
    fireEvent.click(screen.getByRole("button", { name: "Open session Câu cũ" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Chat history" })).toBeNull());
    expect(await screen.findByText("Trả lời Câu cũ")).toBeTruthy();
    const st = useAgentStore.getState();
    expect(st).toMatchObject({ threadId: "s1", sessionId: SAVED_SID, engine: "claude", model: "claude-sonnet-5-5" });

    // Continuing: the next question is appended to the same conversation.
    const input = screen.getByPlaceholderText("Ask about this vault…");
    fireEvent.change(input, { target: { value: "Hỏi tiếp" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(startRunMock).toHaveBeenCalledWith(expect.objectContaining({ text: "Hỏi tiếp" }));
    expect(useAgentStore.getState().items.filter((i) => i.kind === "user")).toHaveLength(2);
    expect(useAgentStore.getState().sessionId).toBe(SAVED_SID);
  });

  it("the pencil renames inline: Enter saves, Escape cancels", async () => {
    mockEngines(200);
    seed({ id: "s1", question: "Câu cũ" });
    renderPanel();
    await waitFor(() => expect(useAgentStore.getState().engine).toBe("claude"));
    await openHistory();

    fireEvent.click(screen.getByRole("button", { name: "Rename session Câu cũ" }));
    let box = screen.getByRole("textbox", { name: "Session name" }) as HTMLInputElement;
    expect(box.value).toBe("Câu cũ");
    fireEvent.change(box, { target: { value: "Bỏ đi" } });
    fireEvent.keyDown(box, { key: "Escape" });
    expect(screen.queryByRole("textbox", { name: "Session name" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Chat history" })).toBeTruthy();
    expect(listSessions(localStorage, VAULT)[0].customTitle).toBeUndefined();

    fireEvent.click(screen.getByRole("button", { name: "Rename session Câu cũ" }));
    box = screen.getByRole("textbox", { name: "Session name" }) as HTMLInputElement;
    fireEvent.change(box, { target: { value: "Ghi chú dự án" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(await screen.findByRole("button", { name: "Open session Ghi chú dự án" })).toBeTruthy();
    expect(listSessions(localStorage, VAULT)[0].customTitle).toBe("Ghi chú dự án");
    expect(useAgentStore.getState().threadId).not.toBe("s1");
  });

  it("the trash deletes in two clicks without opening the session", async () => {
    mockEngines(200);
    seed({ id: "s1", question: "Câu cũ" });
    renderPanel();
    await waitFor(() => expect(useAgentStore.getState().engine).toBe("claude"));
    await openHistory();
    fireEvent.click(screen.getByRole("button", { name: "Delete session Câu cũ" }));
    expect(listSessions(localStorage, VAULT)).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Confirm delete session Câu cũ" }));
    expect(listSessions(localStorage, VAULT)).toEqual([]);
    expect(await screen.findByText("No sessions yet")).toBeTruthy();
    expect(useAgentStore.getState().items).toEqual([]);
  });

  it("a session whose engine is unavailable opens read-only and keeps its engine", async () => {
    mockEngines(200);
    seed({ id: "s1", question: "Câu codex", engine: "codex", model: "gpt-6.1-sol" });
    renderPanel();
    await waitFor(() => expect(useAgentStore.getState().engine).toBe("claude"));
    await openHistory();
    fireEvent.click(screen.getByRole("button", { name: "Open session Câu codex" }));
    expect(await screen.findByText(/Codex is unavailable — read-only/)).toBeTruthy();
    await act(async () => {});
    expect(useAgentStore.getState().engine).toBe("codex");
    const input = screen.getByPlaceholderText("Ask about this vault…");
    fireEvent.change(input, { target: { value: "tiếp" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(startRunMock).not.toHaveBeenCalled();
  });

  it("Clear conversation also removes the open session from history", async () => {
    mockEngines(200);
    seed({ id: "s1", question: "Câu cũ" });
    renderPanel();
    await waitFor(() => expect(useAgentStore.getState().engine).toBe("claude"));
    await openHistory();
    fireEvent.click(screen.getByRole("button", { name: "Open session Câu cũ" }));
    await screen.findByText("Trả lời Câu cũ");
    fireEvent.click(screen.getByRole("button", { name: "Clear conversation" }));
    await screen.findByText("Clear conversation?");
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(listSessions(localStorage, VAULT)).toEqual([]);
  });

  it("the history button is disabled while a run is in progress", async () => {
    mockEngines(200);
    renderPanel();
    await waitFor(() => expect(useAgentStore.getState().engine).toBe("claude"));
    const input = screen.getByPlaceholderText("Ask about this vault…");
    fireEvent.change(input, { target: { value: "q" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect((screen.getByRole("button", { name: "Chat history" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("parseOpenNoteAction", () => {
  it("accepts open_note with string path/quote and optional heading", () => {
    expect(
      parseOpenNoteAction("open_note", { path: "a/b", quote: "q" }),
    ).toEqual({
      slug: "a/b",
      quote: "q",
    });
    expect(
      parseOpenNoteAction("open_note", { path: "a", quote: "q", heading: "H" }),
    ).toEqual({
      slug: "a",
      quote: "q",
      heading: "H",
    });
  });

  it("rejects other names and malformed context", () => {
    expect(
      parseOpenNoteAction("delete_all", { path: "a", quote: "q" }),
    ).toBeNull();
    expect(
      parseOpenNoteAction("open_note", { path: 1, quote: "q" }),
    ).toBeNull();
    expect(
      parseOpenNoteAction("open_note", { path: "a", quote: 2 }),
    ).toBeNull();
    expect(
      parseOpenNoteAction("open_note", { path: "a", quote: "q", heading: 3 }),
    ).toBeNull();
    expect(
      parseOpenNoteAction("open_note", { path: "../etc", quote: "q" }),
    ).toBeNull();
    expect(
      parseOpenNoteAction("open_note", { path: "/abs", quote: "q" }),
    ).toBeNull();
    expect(
      parseOpenNoteAction("open_note", { path: "https://x.y/z", quote: "q" }),
    ).toBeNull();
    expect(
      parseOpenNoteAction("open_note", { path: "", quote: "q" }),
    ).toBeNull();
  });
});
