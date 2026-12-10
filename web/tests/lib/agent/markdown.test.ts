import { describe, expect, it } from "vitest";
import { renderAssistantMarkdown } from "@/lib/agent/markdown";

describe("renderAssistantMarkdown", () => {
  it("renders GFM markdown", () => {
    const html = renderAssistantMarkdown("# Title\n\n**bold** and `code`\n\n- a\n- b\n\n| x | y |\n|---|---|\n| 1 | 2 |");
    expect(html).toContain("<h1>Title</h1>");
    expect(html).toContain("<strong>bold</strong>");
    expect(html).toContain("<code>code</code>");
    expect(html).toContain("<li>a</li>");
    expect(html).toContain("<table>");
  });

  it("neutralizes <script>, <img onerror> and raw HTML", () => {
    const html = renderAssistantMarkdown('hi <script>alert(1)</script>\n\n<img src=x onerror="alert(1)">\n\n<div onclick="x()">d</div>');
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/<img/i);
    expect(html).not.toMatch(/onerror|onclick/i);
    expect(html).not.toMatch(/<div/i);
  });

  it("drops javascript: links and markdown images", () => {
    const html = renderAssistantMarkdown("[click](javascript:alert(1)) [x](JaVaScRiPt:alert(2)) ![p](https://evil.example/?d=secret)");
    expect(html).not.toMatch(/javascript:/i);
    expect(html).not.toMatch(/<img/i);
    expect(html).not.toContain("evil.example");
  });

  it("external links open in a new tab with rel=noopener noreferrer", () => {
    const html = renderAssistantMarkdown("[site](https://example.com/a) and [rel](notes/a)");
    expect(html).toContain('<a href="https://example.com/a" target="_blank" rel="noopener noreferrer">site</a>');
    expect(html).toContain('<a href="notes/a">rel</a>');
  });
});
