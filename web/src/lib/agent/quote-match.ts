import { slugifyHeading } from "@/lib/obsidian/heading-slug";

/**
 * Locates a quoted passage (as cited by the vault agent) inside rendered note
 * HTML. Both sides are normalized the same way — NFC, lowercase, markdown
 * punctuation and wiki-link brackets stripped, whitespace collapsed — and the
 * match runs over the concatenated text of the root's text nodes, with an
 * offset map back to DOM positions so a `Range` can be built.
 */

export type QuoteMatch =
  | { range: Range; mode: "exact" | "prefix" }
  | { headingEl: HTMLElement; mode: "heading" }
  | null;

/**
 * Quotes longer than this are cut before matching (the MCP tool caps them at
 * 2,000 chars too). Bounds the prefix fallback, which is O(words × text).
 */
export const MAX_QUOTE_CHARS = 2_000;

/** Minimum number of leading words for the prefix fallback. */
const MIN_PREFIX_WORDS = 5;

/** Markdown punctuation removed from both sides (`*_~#>[]|` and backtick). */
const STRIP_CHARS = new Set(["*", "_", "~", "#", ">", "[", "]", "|", "`"]);

const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "BUTTON", "TEMPLATE", "NOSCRIPT"]);

/** Subtrees whose text is not prose: Mermaid portals, SVG, KaTeX MathML. */
const SKIP_SELECTOR = "[data-mermaid-host], svg, .katex-mathml";

const BLOCK_TAGS = new Set([
  "ADDRESS", "ARTICLE", "ASIDE", "BLOCKQUOTE", "DD", "DETAILS", "DIV", "DL", "DT",
  "FIGCAPTION", "FIGURE", "FOOTER", "H1", "H2", "H3", "H4", "H5", "H6", "HEADER",
  "HR", "LI", "MAIN", "NAV", "OL", "P", "PRE", "SECTION", "SUMMARY", "TABLE",
  "TBODY", "TD", "TFOOT", "TH", "THEAD", "TR", "UL", "BR",
]);

const COMBINING_MARK = /\p{M}/u;
const WHITESPACE = /\s/u;

/** Replaces markdown link syntax with its visible text (quote side only). */
function stripLinkSyntax(text: string): string {
  return text
    .replace(/!?\[\[([^\]|]*)\|([^\]]*)\]\]/g, "$2")
    .replace(/!?\[\[([^\]]*)\]\]/g, "$1")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1");
}

/**
 * Splits `text` into clusters of a base code point plus following combining
 * marks, so NFD input can be recomposed piecewise while keeping offsets.
 */
function* clusters(text: string): Generator<{ value: string; start: number; end: number }> {
  let i = 0;
  while (i < text.length) {
    const start = i;
    const first = text.codePointAt(i)!;
    i += first > 0xffff ? 2 : 1;
    while (i < text.length) {
      const cp = text.codePointAt(i)!;
      const ch = String.fromCodePoint(cp);
      if (!COMBINING_MARK.test(ch)) break;
      i += ch.length;
    }
    yield { value: text.slice(start, i), start, end: i };
  }
}

/** Normalizes one cluster: NFC, lowercase, markdown punctuation removed. */
function normalizeCluster(value: string): string {
  const lowered = value.normalize("NFC").toLowerCase().normalize("NFC");
  let out = "";
  for (const ch of lowered) {
    if (!STRIP_CHARS.has(ch)) out += ch;
  }
  return out;
}

/** Normalizes a quote (or any string) the same way DOM text is normalized. */
export function normalizeQuoteText(text: string): string {
  const source = stripLinkSyntax(text);
  let out = "";
  for (const c of clusters(source)) {
    if (WHITESPACE.test(c.value)) {
      if (out.length > 0 && !out.endsWith(" ")) out += " ";
      continue;
    }
    out += normalizeCluster(c.value);
  }
  return out.trimEnd();
}

interface DomPos {
  node: Text;
  offset: number;
}

interface TextIndex {
  text: string;
  starts: DomPos[];
  ends: DomPos[];
}

function nearestBlock(node: Node, root: HTMLElement): Element | null {
  let el: Element | null = node.parentElement;
  while (el && el !== root) {
    if (BLOCK_TAGS.has(el.tagName)) return el;
    el = el.parentElement;
  }
  return root;
}

function isSkipped(node: Node, root: HTMLElement): boolean {
  let el: Element | null = node.parentElement;
  while (el && el !== root) {
    if (SKIP_TAGS.has(el.tagName.toUpperCase()) || el.matches(SKIP_SELECTOR)) return true;
    el = el.parentElement;
  }
  return false;
}

function buildIndex(root: HTMLElement): TextIndex {
  const doc = root.ownerDocument;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let text = "";
  const starts: DomPos[] = [];
  const ends: DomPos[] = [];
  let prevBlock: Element | null = null;
  let last: DomPos | null = null;

  const pushSpace = (pos: DomPos) => {
    if (text.length === 0 || text.endsWith(" ")) return;
    text += " ";
    starts.push(pos);
    ends.push(pos);
  };

  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const node = n as Text;
    if (isSkipped(node, root)) continue;
    const block = nearestBlock(node, root);
    if (prevBlock && block !== prevBlock && last) pushSpace(last);
    prevBlock = block;

    for (const c of clusters(node.data)) {
      const startPos = { node, offset: c.start };
      const endPos = { node, offset: c.end };
      if (WHITESPACE.test(c.value)) {
        pushSpace(startPos);
        continue;
      }
      const norm = normalizeCluster(c.value);
      // One map entry per UTF-16 unit so indices line up with `text`.
      for (let u = 0; u < norm.length; u++) {
        starts.push(startPos);
        ends.push(endPos);
      }
      text += norm;
    }
    last = { node, offset: node.data.length };
  }
  return { text, starts, ends };
}

function makeRange(root: HTMLElement, index: TextIndex, at: number, length: number): Range {
  const range = root.ownerDocument.createRange();
  const start = index.starts[at];
  const end = index.ends[at + length - 1];
  range.setStart(start.node, start.offset);
  range.setEnd(end.node, end.offset);
  return range;
}

function findHeading(root: HTMLElement, heading: string): HTMLElement | null {
  const headings = Array.from(
    root.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6")
  );
  const candidates = [
    heading,
    slugifyHeading(heading),
    slugifyHeading(normalizeQuoteText(heading)),
  ].filter((c, i, arr) => c.length > 0 && arr.indexOf(c) === i);

  // Outline section keys suffix duplicates as `-2`, `-3`… while rendered ids
  // use `-1`, `-2`…: `<base>-<n>` means the n-th heading slugging to base.
  // Checked first so a literal id (`notes-2` = 3rd duplicate, or a heading
  // "Step 2") does not shadow the intended duplicate.
  const dup = /^(.+)-(\d+)$/.exec(heading);
  if (dup) {
    const base = dup[1];
    const n = Number(dup[2]);
    if (n >= 2) {
      const same = headings.filter((el) => slugifyHeading(el.textContent ?? "") === base);
      if (same.length >= n) return same[n - 1];
    }
  }

  for (const id of candidates) {
    const hit = headings.find((el) => el.id === id);
    if (hit) return hit;
  }

  return null;
}

/**
 * Finds `quote` inside `root`. Falls back to the longest leading run of at
 * least five words (`prefix`), then to the heading (`heading`), else `null`.
 */
export function findQuoteRange(
  root: HTMLElement,
  quote: string,
  heading?: string
): QuoteMatch {
  const needle = normalizeQuoteText((quote ?? "").slice(0, MAX_QUOTE_CHARS));
  if (needle.length > 0) {
    const aligned = buildIndex(root);

    const at = aligned.text.indexOf(needle);
    if (at >= 0) {
      return { range: makeRange(root, aligned, at, needle.length), mode: "exact" };
    }

    const words = needle.split(" ");
    for (let k = words.length - 1; k >= MIN_PREFIX_WORDS; k--) {
      const prefix = words.slice(0, k).join(" ");
      const p = aligned.text.indexOf(prefix);
      if (p >= 0) {
        return { range: makeRange(root, aligned, p, prefix.length), mode: "prefix" };
      }
    }
  }

  if (heading && heading.trim()) {
    const headingEl = findHeading(root, heading.trim());
    if (headingEl) return { headingEl, mode: "heading" };
  }
  return null;
}

/** Name of the CSS Custom Highlight registered for the agent quote. */
export const AGENT_HIGHLIGHT_NAME = "agent-quote";
/** Class pulsed on the scrolled block for 1.5 s. */
export const AGENT_PULSE_CLASS = "agent-quote-pulse";
const PULSE_MS = 1500;

interface HighlightRegistryLike {
  set(name: string, value: unknown): unknown;
  get(name: string): unknown;
  delete(name: string): unknown;
}

function highlightApi(): { registry: HighlightRegistryLike; Ctor: new (...r: Range[]) => unknown } | null {
  const css = (globalThis as { CSS?: { highlights?: HighlightRegistryLike } }).CSS;
  const Ctor = (globalThis as { Highlight?: new (...r: Range[]) => unknown }).Highlight;
  if (!css?.highlights || typeof Ctor !== "function") return null;
  return { registry: css.highlights, Ctor };
}

/** Wraps the text covered by `range` in `<mark class="agent-quote">` elements. */
function wrapRangeInMarks(root: HTMLElement, range: Range): () => void {
  const doc = root.ownerDocument;
  const container = range.commonAncestorContainer;
  const pieces: Array<{ node: Text; start: number; end: number }> = [];
  if (container.nodeType === Node.TEXT_NODE) {
    pieces.push({ node: container as Text, start: range.startOffset, end: range.endOffset });
  } else {
    const walker = doc.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const node = n as Text;
      if (!range.intersectsNode(node) || isSkipped(node, root)) continue;
      const start = node === range.startContainer ? range.startOffset : 0;
      const end = node === range.endContainer ? range.endOffset : node.length;
      if (start < end) pieces.push({ node, start, end });
    }
  }

  const marks: HTMLElement[] = [];
  for (const { node, start, end } of pieces) {
    let target = node;
    if (start > 0) target = target.splitText(start);
    if (end - start < target.length) target.splitText(end - start);
    const mark = doc.createElement("mark");
    mark.className = AGENT_HIGHLIGHT_NAME;
    target.parentNode?.replaceChild(mark, target);
    mark.appendChild(target);
    marks.push(mark);
  }

  return () => {
    for (const mark of marks) {
      const parent = mark.parentNode;
      if (!parent) continue;
      while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
      parent.removeChild(mark);
      parent.normalize();
    }
  };
}

/**
 * Shows a match: registers the `agent-quote` CSS highlight (or wraps the text
 * in `<mark>` when the Custom Highlight API is missing), scrolls the enclosing
 * block into view and pulses it. Returns a function that undoes all of it.
 */
export function applyQuoteHighlight(
  root: HTMLElement,
  match: NonNullable<QuoteMatch>
): () => void {
  let target: HTMLElement;
  let undoHighlight: () => void = () => {};

  if ("headingEl" in match) {
    target = match.headingEl;
  } else {
    const block = nearestBlock(match.range.startContainer, root);
    target = (block as HTMLElement | null) ?? root;
    const api = highlightApi();
    if (api) {
      const highlight = new api.Ctor(match.range);
      api.registry.set(AGENT_HIGHLIGHT_NAME, highlight);
      undoHighlight = () => {
        if (api.registry.get(AGENT_HIGHLIGHT_NAME) === highlight) {
          api.registry.delete(AGENT_HIGHLIGHT_NAME);
        }
      };
    } else {
      undoHighlight = wrapRangeInMarks(root, match.range);
    }
  }

  target.scrollIntoView?.({ block: "center", behavior: "smooth" });
  target.classList.add(AGENT_PULSE_CLASS);
  const timer = setTimeout(() => target.classList.remove(AGENT_PULSE_CLASS), PULSE_MS);

  return () => {
    clearTimeout(timer);
    target.classList.remove(AGENT_PULSE_CLASS);
    undoHighlight();
  };
}
