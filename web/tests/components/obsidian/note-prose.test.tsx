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
import { usePathMenuStore } from "@/stores/path-menu-store";

const LINK = '<a href="/v/demo/notes/Ghi%20ch%C3%BA%20m%E1%BB%9Bi">x</a>';

beforeEach(() => {
  useWorkspaceStore.setState({ searchQuery: "", leftPanelTab: "files" });
  usePathMenuStore.setState({ open: false, target: null, x: 0, y: 0 });
  usePathMenuStore.getState().setTree([
    { type: "file", name: "Plan", slug: "Plan", path: "Plan.md" },
  ]);
});
afterEach(cleanup);

describe("NoteProse", () => {
  it.each([
    ["unresolved", '<a href="/v/demo/notes/Plan" data-unresolved="true">Plan</a>'],
    ["external", '<a class="internal-link" href="https://example.com/Plan">Plan</a>'],
    ["another vault", '<a href="/v/other/notes/Plan">Plan</a>'],
    ["unknown slug", '<a href="/v/demo/notes/missing">Missing</a>'],
    ["empty slug", '<a href="/v/demo/notes/">Empty</a>'],
    ["plain prose", '<span>Plain</span>'],
  ])("keeps the native context menu for %s", (_name, html) => {
    const { container } = render(<NoteProse html={html} idPrefix="p" />);
    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    fireEvent(container.querySelector("a, span")!, event);
    expect(usePathMenuStore.getState().open).toBe(false);
    expect(event.defaultPrevented).toBe(false);
  });

  it("opens the path menu from a nested element of a vault note link without navigating", () => {
    const onLink = vi.fn();
    const onProseClick = vi.fn();
    const { container } = render(
      <NoteProse html={'<a href="/v/demo/notes/Plan"><span>Plan</span></a>'} idPrefix="p"
        onInternalLinkClick={onLink} onProseClick={onProseClick} />,
    );
    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 42, clientY: 73 });
    fireEvent(container.querySelector("span")!, event);
    expect(usePathMenuStore.getState()).toMatchObject({
      open: true, x: 42, y: 73,
      target: { kind: "file", slug: "Plan", path: "Plan.md" },
    });
    expect(event.defaultPrevented).toBe(true);
    expect(onLink).not.toHaveBeenCalled();
    expect(onProseClick).not.toHaveBeenCalled();
  });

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

  describe("section copy buttons", () => {
    const HEADINGS =
      '<h2 id="a">A</h2><p>x</p><div class="obsidian-embed"><h2 id="e">E</h2></div><h3>no id</h3>';
    const sectionButtons = (root: HTMLElement) =>
      Array.from(root.querySelectorAll<HTMLButtonElement>("button.obsidian-heading-copy"));

    it("adds one button per heading with an id, outside embeds, reporting the id", () => {
      const onCopySection = vi.fn();
      const { container } = render(<NoteProse html={HEADINGS} idPrefix="p" onCopySection={onCopySection} />);
      const buttons = sectionButtons(container);
      expect(buttons).toHaveLength(1);
      expect(buttons[0].closest("h2")?.id).toBe("a");
      fireEvent.click(buttons[0]);
      expect(onCopySection).toHaveBeenCalledWith("a");
    });

    it("adds no section button to the generated footnotes heading", () => {
      const { container } = render(
        <NoteProse
          html={'<h2 id="a">A</h2><section data-footnotes="" class="footnotes"><h2 class="sr-only" id="footnote-label">Footnotes</h2></section>'}
          idPrefix="p"
          onCopySection={vi.fn()}
        />
      );
      expect(sectionButtons(container).map((b) => b.closest("h2")?.id)).toEqual(["a"]);
    });

    it("labels each button with its own heading text", () => {
      const { container } = render(
        <NoteProse html={'<h2 id="a">Alpha</h2><h3 id="b">Beta <em>x</em></h3>'} idPrefix="p" onCopySection={vi.fn()} />
      );
      expect(sectionButtons(container).map((b) => b.getAttribute("aria-label"))).toEqual([
        "Copy section “Alpha” as Markdown",
        "Copy section “Beta x” as Markdown",
      ]);
    });

    it("adds no section buttons without onCopySection", () => {
      const { container } = render(<NoteProse html={HEADINGS} idPrefix="p" />);
      expect(sectionButtons(container)).toHaveLength(0);
    });

    it("a section button click does not reach prose click or link handling", () => {
      const onProseClick = vi.fn();
      const onInternalLinkClick = vi.fn();
      const { container } = render(
        <NoteProse
          html={`<h2 id="a">${LINK}</h2>`}
          idPrefix="p"
          onCopySection={vi.fn()}
          onProseClick={onProseClick}
          onInternalLinkClick={onInternalLinkClick}
        />
      );
      fireEvent.click(sectionButtons(container)[0]);
      expect(onProseClick).not.toHaveBeenCalled();
      expect(onInternalLinkClick).not.toHaveBeenCalled();
    });

    it("replaces the buttons when html changes", () => {
      const onCopySection = vi.fn();
      const { container, rerender } = render(<NoteProse html={HEADINGS} idPrefix="p" onCopySection={onCopySection} />);
      rerender(<NoteProse html={'<h1 id="b">B</h1><h2 id="c">C</h2>'} idPrefix="p" onCopySection={onCopySection} />);
      const buttons = sectionButtons(container);
      expect(buttons.map((b) => b.closest("h1, h2")?.id)).toEqual(["b", "c"]);
    });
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
