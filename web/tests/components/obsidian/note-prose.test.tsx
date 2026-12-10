// @vitest-environment jsdom
import { cleanup, fireEvent } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "@/../tests/helpers/render-in-vault";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/components/obsidian/mermaid-block", () => ({
  MermaidBlock: ({ code }: { code: string }) => <div data-testid="mermaid">{code}</div>,
}));

import { NoteProse } from "@/components/obsidian/note-prose";
import { useWorkspaceStore } from "@/stores/workspace-store";

const LINK = '<a href="/v/demo/notes/Ghi%20ch%C3%BA%20m%E1%BB%9Bi">x</a>';

beforeEach(() => {
  useWorkspaceStore.setState({ searchQuery: "", leftPanelTab: "files" });
});
afterEach(cleanup);

describe("NoteProse", () => {
  it("internal link click reports the slug; modifier clicks are left to the browser", () => {
    const onLink = vi.fn();
    const { container } = render(<NoteProse html={LINK} idPrefix="p" onInternalLinkClick={onLink} />);
    const a = container.querySelector("a")!;
    fireEvent.click(a, { ctrlKey: true });
    expect(onLink).not.toHaveBeenCalled();
    fireEvent.click(a);
    expect(onLink).toHaveBeenCalledWith("Ghi chú mới");
  });

  it("does not intercept unresolved links", () => {
    const onLink = vi.fn();
    const html = LINK.replace("<a ", '<a data-unresolved="true" ');
    const { container } = render(<NoteProse html={html} idPrefix="p" onInternalLinkClick={onLink} />);
    fireEvent.click(container.querySelector("a")!);
    expect(onLink).not.toHaveBeenCalled();
  });

  it("an inline tag opens search for that tag", () => {
    const { container } = render(
      <NoteProse html={'<button class="obsidian-inline-tag" data-tag="x">#x</button>'} idPrefix="p" />,
    );
    fireEvent.click(container.querySelector("button")!);
    expect(useWorkspaceStore.getState().searchQuery).toBe("tag:#x");
    expect(useWorkspaceStore.getState().leftPanelTab).toBe("search");
  });

  it("adds a copy button to code blocks", () => {
    const { container } = render(<NoteProse html="<pre><code>a</code></pre>" idPrefix="p" />);
    expect(container.querySelectorAll("button.obsidian-code-copy")).toHaveLength(1);
  });

  it("hydrates mermaid in two documents without id collisions", () => {
    const html = '<pre><code class="language-mermaid">graph TD</code></pre>';
    const { container } = render(
      <>
        <NoteProse html={html} idPrefix="chat-a" />
        <NoteProse html={html} idPrefix="chat-b" />
      </>,
    );
    expect(container.querySelectorAll('[data-testid="mermaid"]')).toHaveLength(2);
    const ids = [...container.querySelectorAll("[id]")].map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
