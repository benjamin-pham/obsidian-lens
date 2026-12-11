// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { render } from "@/../tests/helpers/render-in-vault";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

import { ChatMessage } from "@/components/agent/chat-message";
import type { ChatItem } from "@/stores/agent-store";

const VAULT = "demo";
const NOTE_URL = "/v/demo/notes/Ghi%20ch%C3%BA%20m%E1%BB%9Bi";

const assistant = (text: string, done = true) => ({ kind: "assistant", id: "a1", text, done }) as unknown as ChatItem;

function renderMessage(item: ChatItem) {
  return render(
    <ChatMessage vault={VAULT} item={item} running={false} onA2uiAction={vi.fn()} onRetry={vi.fn()} />,
  );
}

function stubRender(impl: (url: string, init: RequestInit) => Promise<Response>) {
  const fetchMock = vi.fn(impl);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(() => push.mockReset());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ChatMessage assistant markdown", () => {
  it("renders markdown and neutralizes script / img onerror / javascript: links in model output", () => {
    const text = "**Alpha** is [doc](https://example.com)\n\n<script>window.__x=1</script><img src=x onerror=\"window.__y=1\">\n\n[bad](javascript:alert(1))";
    const { container } = renderMessage(assistant(text, false));
    const root = screen.getByTestId("assistant-markdown");
    expect(root.querySelector("strong")?.textContent).toBe("Alpha");
    const link = root.querySelector('a[href="https://example.com"]');
    expect(link?.getAttribute("rel")).toBe("noopener noreferrer");
    expect(link?.getAttribute("target")).toBe("_blank");
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector('a[href^="javascript:" i]')).toBeNull();
    expect(container.innerHTML).not.toMatch(/onerror/i);
  });
});

describe("ChatMessage note rendering", () => {
  it("a finished answer is replaced by the server note HTML", async () => {
    const fetchMock = stubRender(async () => Response.json({ html: '<p data-testid="srv">S</p>' }));
    renderMessage(assistant("**A**"));
    const srv = await screen.findByTestId("srv");
    expect(srv.closest(".obsidian-prose")?.classList.contains("agent-note")).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toEqual({ markdown: "**A**" });
  });

  it("a streaming answer is not sent for rendering", () => {
    const fetchMock = stubRender(async () => Response.json({ html: "<p>S</p>" }));
    renderMessage(assistant("**A**", false));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByTestId("assistant-markdown").querySelector("strong")?.textContent).toBe("A");
  });

  it("an empty answer is not sent for rendering", () => {
    const fetchMock = stubRender(async () => Response.json({ html: "<p>S</p>" }));
    renderMessage(assistant("  "));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("a failed render keeps the lightweight HTML silently", async () => {
    const fetchMock = stubRender(async () => {
      throw new TypeError("offline");
    });
    renderMessage(assistant("**A**"));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await Promise.resolve();
    expect(screen.getByTestId("assistant-markdown").querySelector("strong")?.textContent).toBe("A");
    expect(document.querySelector(".agent-note")).toBeNull();
  });

  it("clicking a note link navigates in the app; ctrl+click is left to the browser", async () => {
    stubRender(async () => Response.json({ html: `<p><a href="${NOTE_URL}">n</a></p>` }));
    const { container } = renderMessage(assistant("[[Ghi chú mới]]"));
    await waitFor(() => expect(container.querySelector(".agent-note a")).not.toBeNull());
    const a = container.querySelector(".agent-note a")!;
    fireEvent.click(a, { ctrlKey: true });
    expect(push).not.toHaveBeenCalled();
    fireEvent.click(a);
    expect(push).toHaveBeenCalledWith(NOTE_URL);
  });

  it("unmounting while the render is pending aborts it without state updates", async () => {
    let signal: AbortSignal | undefined;
    stubRender((_url, init) => {
      signal = init.signal ?? undefined;
      return new Promise<Response>(() => {});
    });
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const { unmount } = renderMessage(assistant("**A**"));
    await waitFor(() => expect(signal).toBeDefined());
    unmount();
    expect(signal!.aborted).toBe(true);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });
});

describe("ChatMessage user attachments", () => {
  const user = (attachments?: { name: string; kind: "text" | "image"; size: number }[]) =>
    ({ kind: "user", id: "u1", text: "Xem file", createdAt: 1, ...(attachments ? { attachments } : {}) }) as unknown as ChatItem;

  it("shows read-only chips with names and sizes", () => {
    renderMessage(user([{ name: "ke-hoach.md", kind: "text", size: 2048 }]));
    expect(screen.getByText("Xem file")).toBeTruthy();
    expect(screen.getByText("ke-hoach.md")).toBeTruthy();
    expect(screen.getByText("2 KB")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("renders no chip row without attachments", () => {
    const { container } = renderMessage(user());
    expect(container.querySelector("ul")).toBeNull();
    const { container: c2 } = renderMessage(user([]));
    expect(c2.querySelector("ul")).toBeNull();
  });
});

describe("ChatMessage error Retry", () => {
  const error = (retryText: string) =>
    ({ kind: "error", id: "e-1", message: "boom", retryText }) as ChatItem;

  it("Retry passes the error id and its retry text", () => {
    const onRetry = vi.fn();
    render(<ChatMessage vault={VAULT} item={error("again")} running={false} onA2uiAction={vi.fn()} onRetry={onRetry} />);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledWith("e-1", "again");
  });

  it("an attachment-only message (empty text) with a kept draft still offers Retry", () => {
    const onRetry = vi.fn();
    render(
      <ChatMessage vault={VAULT} item={error("")} running={false} onA2uiAction={vi.fn()} onRetry={onRetry} hasRetryDraft />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledWith("e-1", "");
  });

  it("offers no Retry with neither retry text nor a kept draft", () => {
    renderMessage(error(""));
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });
});
