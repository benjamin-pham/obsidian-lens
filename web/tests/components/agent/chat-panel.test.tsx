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
}));

import { ChatPanel, parseOpenNoteAction } from "@/components/agent/chat-panel";
import { resetAgentAvailabilityForTests } from "@/components/agent/use-agent-availability";
import { Ribbon } from "@/components/layout/ribbon";
import { RightSidebar } from "@/components/layout/right-sidebar";
import { VaultProvider } from "@/components/obsidian/vault-context";
import { TooltipProvider } from "@/components/ui/tooltip";
import { buildSourcesSurface } from "@/lib/agent/a2ui";
import type { EngineInfo } from "@/lib/agent/engines";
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

function renderPanel() {
  return render(
    <TooltipProvider>
      <ChatPanel vault={VAULT} />
    </TooltipProvider>,
  );
}

beforeEach(() => {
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
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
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

  it("shows engines; codex disabled with reason when unavailable", async () => {
    mockEngines(200);
    renderPanel();
    const engineTrigger = await screen.findByRole("combobox", {
      name: "Engine",
    });
    await waitFor(() => expect(useAgentStore.getState().engine).toBe("claude"));
    expect(useAgentStore.getState().model).toBe("claude-opus-5-5");
    expect(engineTrigger.textContent).toContain("Claude");

    fireEvent.click(engineTrigger);
    const codex = await screen.findByRole("option", {
      name: /codex CLI not found/,
    });
    expect(codex.getAttribute("aria-disabled")).toBe("true");
    const claude = screen.getByRole("option", { name: "Claude" });
    expect(claude.getAttribute("aria-disabled")).not.toBe("true");
    fireEvent.keyDown(engineTrigger, { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByRole("option", { name: "Claude" })).toBeNull(),
    );

    const modelTrigger = screen.getByRole("combobox", { name: "Model" });
    expect(modelTrigger.textContent).toContain("opus");
    fireEvent.click(modelTrigger);
    await screen.findByRole("option", { name: "sonnet" });
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
      "opus",
      "sonnet",
    ]);
  });

  it("replaces a persisted engine that is no longer available", async () => {
    mockEngines(200);
    useAgentStore.setState({ engine: "codex", model: "gpt-6.1-sol" });
    renderPanel();
    await waitFor(() => expect(useAgentStore.getState().engine).toBe("claude"));
    expect(useAgentStore.getState().model).toBe("claude-opus-5-5");
  });

  it("disables sending when no engine is available", async () => {
    mockEngines(200, [{ ...ENGINES[1] }]);
    renderPanel();
    await screen.findByText(/codex CLI not found/, { selector: "li" });
    const input = screen.getByPlaceholderText("Hỏi về vault…");
    fireEvent.change(input, { target: { value: "hello" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(startRunMock).not.toHaveBeenCalled();
    expect(
      (screen.getByRole("button", { name: "Gửi" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("Enter sends, shows user item, button switches to Dừng; Dừng calls abort", async () => {
    mockEngines(200);
    renderPanel();
    await waitFor(() => expect(useAgentStore.getState().engine).toBe("claude"));
    const input = screen.getByPlaceholderText("Hỏi về vault…");
    expect(
      (screen.getByRole("button", { name: "Gửi" }) as HTMLButtonElement)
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

    const stop = screen.getByRole("button", { name: "Dừng" });
    fireEvent.click(stop);
    expect(abort).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Dừng" })).toBeNull();
  });

  it("Mới clears items and trail and aborts the in-flight run", async () => {
    mockEngines(200);
    renderPanel();
    await waitFor(() => expect(useAgentStore.getState().engine).toBe("claude"));
    const input = screen.getByPlaceholderText("Hỏi về vault…");
    fireEvent.change(input, { target: { value: "q" } });
    fireEvent.keyDown(input, { key: "Enter" });
    act(() => {
      useAgentStore.setState({ trail: [{ slug: "a", kind: "read" } as never] });
    });
    fireEvent.click(screen.getByRole("button", { name: "Mới" }));
    expect(abort).toHaveBeenCalledTimes(1);
    expect(useAgentStore.getState().items).toEqual([]);
    expect(useAgentStore.getState().trail).toEqual([]);
    expect(useAgentStore.getState().vault).toBe(VAULT);
  });

  it("aborts the run on unmount and resets on vault change", async () => {
    mockEngines(200);
    const { rerender, unmount } = renderPanel();
    await waitFor(() => expect(useAgentStore.getState().engine).toBe("claude"));
    const input = screen.getByPlaceholderText("Hỏi về vault…");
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

    fireEvent.change(screen.getByPlaceholderText("Hỏi về vault…"), {
      target: { value: "q2" },
    });
    fireEvent.keyDown(screen.getByPlaceholderText("Hỏi về vault…"), {
      key: "Enter",
    });
    unmount();
    expect(abort).toHaveBeenCalledTimes(2);
  });

  it("clicking Mở in sources pushes noteHref and requests highlight", async () => {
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
    fireEvent.click(screen.getByRole("button", { name: "Mở" }));
    expect(push).toHaveBeenCalledWith(noteHref(VAULT, "Folder/Note"));
    expect(useAgentStore.getState().pendingHighlight).toMatchObject({
      slug: "Folder/Note",
      quote: "the quote",
      heading: "Intro",
    });
  });

  it("an error item shows Thử lại, which re-runs the retry text", async () => {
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
            message: "Đang bận, thử lại sau",
            retryText: "again",
          },
        ],
      });
    });
    fireEvent.click(screen.getByRole("button", { name: "Thử lại" }));
    expect(startRunMock).toHaveBeenCalledTimes(1);
    expect(startRunMock.mock.calls[0][0]).toMatchObject({
      vault: VAULT,
      text: "again",
    });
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
    expect(screen.queryByPlaceholderText("Hỏi về vault…")).toBeNull();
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
