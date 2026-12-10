// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { ChatMessage } from "@/components/agent/chat-message";
import type { ChatItem } from "@/stores/agent-store";

afterEach(cleanup);

const assistant = (text: string, done = true) => ({ kind: "assistant", id: "a1", text, done }) as unknown as ChatItem;

describe("ChatMessage assistant markdown", () => {
  it("renders markdown and neutralizes script / img onerror / javascript: links in model output", () => {
    const text = "**Alpha** is [doc](https://example.com)\n\n<script>window.__x=1</script><img src=x onerror=\"window.__y=1\">\n\n[bad](javascript:alert(1))";
    const { container } = render(<ChatMessage item={assistant(text)} running={false} onA2uiAction={vi.fn()} onRetry={vi.fn()} />);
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
