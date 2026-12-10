// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { MAX_QUOTE_CHARS, findQuoteRange, normalizeQuoteText } from "@/lib/agent/quote-match";

function root(html: string): HTMLElement {
  const el = document.createElement("div");
  el.innerHTML = html;
  document.body.appendChild(el);
  return el;
}

function rangeText(r: Range): string {
  return r.toString();
}

describe("normalizeQuoteText", () => {
  it("strips markdown markers, wiki-link brackets and collapses whitespace", () => {
    expect(normalizeQuoteText("  **Bold**   [[Note|alias]] and [[Plain]] `code` ")).toBe(
      "bold alias and plain code"
    );
    expect(normalizeQuoteText("[label](https://x.y/z) ~~gone~~")).toBe("label gone");
  });
});

describe("findQuoteRange", () => {
  it("exact match across <strong> and <a> boundaries returns a Range covering the text", () => {
    const el = root(
      '<p>Intro text. The <strong>quick brown</strong> fox jumps over <a href="/v/demo/notes/dog">the lazy dog</a> today.</p>'
    );
    const res = findQuoteRange(el, "quick brown fox jumps over the lazy");
    expect(res).not.toBeNull();
    expect(res && "range" in res).toBe(true);
    if (!res || !("range" in res)) return;
    expect(res.mode).toBe("exact");
    expect(rangeText(res.range)).toBe("quick brown fox jumps over the lazy");
    expect(res.range.startContainer.parentElement?.tagName).toBe("STRONG");
    expect(res.range.endContainer.parentElement?.tagName).toBe("A");
  });

  it("NFD quote matches NFC DOM text (Vietnamese diacritics)", () => {
    const nfc = "Tiếng Việt có dấu thanh rất đẹp".normalize("NFC");
    const el = root(`<p>Mở đầu. ${nfc} và kết thúc.</p>`);
    const quote = "tiếng việt có dấu".normalize("NFD");
    expect(quote).not.toBe("tiếng việt có dấu".normalize("NFC"));
    const res = findQuoteRange(el, quote);
    expect(res?.mode).toBe("exact");
    if (!res || !("range" in res)) throw new Error("expected range");
    expect(res.range.toString().normalize("NFC")).toBe("Tiếng Việt có dấu");
  });

  it("NFC quote matches NFD DOM text", () => {
    const el = root(`<p>${"Xin chào thế giới".normalize("NFD")}</p>`);
    const res = findQuoteRange(el, "chào thế".normalize("NFC"));
    expect(res?.mode).toBe("exact");
    if (!res || !("range" in res)) throw new Error("expected range");
    expect(res.range.toString().normalize("NFC")).toBe("chào thế");
  });

  it("quote with markdown markers '**x** [[Note|y]]' matches rendered 'x y'", () => {
    const el = root('<p>Before <strong>x</strong> <a href="/v/demo/notes/note">y</a> after</p>');
    const res = findQuoteRange(el, "**x** [[Note|y]]");
    expect(res?.mode).toBe("exact");
    if (!res || !("range" in res)) throw new Error("expected range");
    expect(res.range.toString()).toBe("x y");
  });

  it("matches across block boundaries without whitespace between blocks", () => {
    const el = root("<p>first para</p><p>second para</p>");
    const res = findQuoteRange(el, "para second");
    expect(res?.mode).toBe("exact");
  });

  it("falls back to prefix when the tail differs, requires >= 5 words", () => {
    const el = root("<p>one two three four five six seven eight</p>");
    const res = findQuoteRange(el, "one two three four five six DIFFERENT tail");
    expect(res?.mode).toBe("prefix");
    if (!res || !("range" in res)) throw new Error("expected range");
    expect(res.range.toString()).toBe("one two three four five six");

    // only 4 leading words match → no prefix
    expect(findQuoteRange(el, "one two three four XX six seven")).toBeNull();
    // short quote (< 5 words) never falls back to prefix
    expect(findQuoteRange(el, "one two zzz")).toBeNull();
  });

  it("falls back to heading when no prefix match; null when nothing matches", () => {
    const el = root(
      '<h2 id="cài-đặt">Cài đặt</h2><p>body</p><h2 id="other">Other</h2>'
    );
    const res = findQuoteRange(el, "not present anywhere in this note", "Cài đặt");
    expect(res?.mode).toBe("heading");
    if (!res || !("headingEl" in res)) throw new Error("expected heading");
    expect(res.headingEl.id).toBe("cài-đặt");

    expect(findQuoteRange(el, "not present anywhere", "Missing heading")).toBeNull();
    expect(findQuoteRange(el, "not present anywhere")).toBeNull();
  });

  it("heading fallback accepts a section key as given and a key with inline markup", () => {
    const el = root(
      '<h2 id="bold-title">Bold title</h2><h2 id="other">Other</h2>'
    );
    expect(findQuoteRange(el, "", "other")?.mode).toBe("heading");
    const res = findQuoteRange(el, "zzz", "**Bold** title");
    expect(res && "headingEl" in res ? res.headingEl.id : null).toBe("bold-title");
    const wiki = root('<h2 id="alias-text">alias text</h2>');
    const r2 = findQuoteRange(wiki, "zzz", "[[Some Note|alias text]]");
    expect(r2 && "headingEl" in r2 ? r2.headingEl.id : null).toBe("alias-text");
  });

  it("maps outline duplicate keys (notes-2) to the second rendered duplicate (notes-1)", () => {
    const el = root(
      '<h2 id="notes">Notes</h2><p>a</p><h2 id="notes-1">Notes</h2><p>b</p>'
    );
    const res = findQuoteRange(el, "zzz", "notes-2");
    expect(res && "headingEl" in res ? res.headingEl.id : null).toBe("notes-1");
  });

  it("with 3 duplicates, key notes-2 maps to the 2nd heading (id notes-1), not literal id notes-2", () => {
    const el = root(
      '<h2 id="notes">Notes</h2><h2 id="notes-1">Notes</h2><h2 id="notes-2">Notes</h2>'
    );
    const res = findQuoteRange(el, "zzz", "notes-2");
    expect(res && "headingEl" in res ? res.headingEl.id : null).toBe("notes-1");
    const r3 = findQuoteRange(el, "zzz", "notes-3");
    expect(r3 && "headingEl" in r3 ? r3.headingEl.id : null).toBe("notes-2");
  });

  it("Step/Step/'Step 2': key step-2 means the 2nd Step; text 'Step 2' still resolves literally", () => {
    const el = root(
      '<h2 id="step">Step</h2><h2 id="step-1">Step</h2><h2 id="step-2">Step 2</h2>'
    );
    const res = findQuoteRange(el, "zzz", "step-2");
    expect(res && "headingEl" in res ? res.headingEl.id : null).toBe("step-1");
    const lone = root('<h2 id="step">Step</h2><h2 id="step-2">Step 2</h2>');
    const r2 = findQuoteRange(lone, "zzz", "step-2");
    expect(r2 && "headingEl" in r2 ? r2.headingEl.id : null).toBe("step-2");
  });

  it("does not index Mermaid hosts, SVG or KaTeX MathML text", () => {
    const el = root(
      '<p>before</p><div data-mermaid-host="0"><div>graph node label</div></div>' +
        '<svg><text>svg words</text></svg>' +
        '<p>math <span class="katex"><span class="katex-mathml">mathml x</span><span class="katex-html">x</span></span> after</p>'
    );
    expect(findQuoteRange(el, "graph node label")).toBeNull();
    expect(findQuoteRange(el, "svg words")).toBeNull();
    expect(findQuoteRange(el, "mathml x")).toBeNull();
    expect(findQuoteRange(el, "math x after")?.mode).toBe("exact");
    expect(findQuoteRange(el, "before math")?.mode).toBe("exact");
  });

  it("ignores injected code copy buttons", () => {
    const el = root('<pre><code>let a = 1</code><button class="obsidian-code-copy">Copy</button></pre><p>tail</p>');
    const res = findQuoteRange(el, "let a = 1 tail");
    expect(res?.mode).toBe("exact");
  });
});

describe("findQuoteRange quote cap", () => {
  it("cuts quotes past MAX_QUOTE_CHARS before matching: only the first 2000 chars must match", () => {
    expect(MAX_QUOTE_CHARS).toBe(2000);
    const words = Array.from({ length: 600 }, (_, i) => `w${i}`).join(" ");
    const el = root(`<p>${words}</p>`);
    expect(words.length).toBeGreaterThan(MAX_QUOTE_CHARS);
    // Without the cap the unmatched tail would force the slow prefix fallback.
    const quote = `${words} ${"tail ".repeat(1000)}`;
    const t0 = Date.now();
    const m = findQuoteRange(el, quote);
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(m?.mode).toBe("exact");
  });
});
