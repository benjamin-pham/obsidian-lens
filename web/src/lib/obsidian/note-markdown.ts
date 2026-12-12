import matter from "gray-matter";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkParse from "remark-parse";
import { unified } from "unified";
import type { HeadingItem, ObsidianNote } from "./types";
import { publicFrontmatter, stripObsidianComments } from "./vault-text";

/** Id remark-rehype gives the heading it generates above GFM footnotes. */
const FOOTNOTES_HEADING_ID = "footnote-label";

interface MdNode {
  type: string;
  value?: string;
  depth?: number;
  position?: { start: { offset?: number }; end?: { offset?: number } };
  children?: MdNode[];
}

function parseMarkdown(body: string): MdNode {
  return unified().use(remarkParse).use(remarkGfm).use(remarkMath).parse(body) as MdNode;
}

function walk(node: MdNode, visit: (node: MdNode) => void) {
  visit(node);
  node.children?.forEach((child) => walk(child, visit));
}

/**
 * Removes `<!-- … -->` from raw-HTML nodes (block and inline), which the
 * reader's sanitizer drops; comments inside code stay, as they are shown.
 */
export function stripHtmlComments(body: string): string {
  if (!body.includes("<!--")) return body;
  const cuts: Array<{ start: number; end: number; value: string }> = [];
  walk(parseMarkdown(body), (node) => {
    if (node.type !== "html" || !node.value?.includes("<!--")) return;
    const start = node.position?.start.offset;
    const end = node.position?.end?.offset;
    if (start === undefined || end === undefined) return;
    cuts.push({ start, end, value: node.value.replace(/<!--[\s\S]*?(?:-->|$)/g, "") });
  });
  let out = body;
  for (const cut of cuts.reverse()) out = out.slice(0, cut.start) + cut.value + out.slice(cut.end);
  return out;
}

/** Every heading in document order (callouts/blockquotes included), with its start offset. */
function collectHeadings(body: string): Array<{ depth: number; offset: number }> {
  const out: Array<{ depth: number; offset: number }> = [];
  walk(parseMarkdown(body), (node) => {
    if (node.type === "heading") {
      out.push({ depth: node.depth ?? 1, offset: node.position?.start.offset ?? 0 });
    }
  });
  return out;
}

/** Offset of the start of the line holding `offset` (keeps `> ` / `- ` prefixes whole). */
function lineStart(body: string, offset: number): number {
  return body.lastIndexOf("\n", offset - 1) + 1;
}

const publishedBodyCache = new WeakMap<object, string>();

/** Note body with `%%` and HTML comments removed; cached per note object. */
export function publishedBody(note: Pick<ObsidianNote, "rawContent">): string {
  let body = publishedBodyCache.get(note);
  if (body === undefined) {
    body = stripHtmlComments(stripObsidianComments(note.rawContent));
    publishedBodyCache.set(note, body);
  }
  return body;
}

/**
 * Markdown for "Copy as Markdown": the whole note (public frontmatter + body
 * without `%%` comments) or, with `sectionId`, one heading section (body only).
 * Sections are matched to the parser's `headings` by ORDER, guarded by equal
 * heading-level sequences; `null` when the section cannot be located safely.
 */
export function buildNoteMarkdown(
  note: Pick<ObsidianNote, "rawContent" | "frontmatter">,
  headings: HeadingItem[],
  sectionId?: string
): string | null {
  const body = publishedBody(note);

  if (!sectionId) {
    const fm = publicFrontmatter(note.frontmatter);
    // Object form: a bare string body would be parsed as front matter, so a
    // `---js` block in the note would be evaluated by gray-matter.
    return Object.keys(fm).length === 0 ? body : matter.stringify({ content: body }, fm);
  }

  const found = collectHeadings(body);
  // remark-rehype appends a generated `<h2 id="footnote-label">` after GFM
  // footnotes; it has no source line. Drop it only when it is that extra last
  // heading, so a real heading with the same id still matches.
  const sourceHeadings =
    headings.at(-1)?.id === FOOTNOTES_HEADING_ID && found.length === headings.length - 1
      ? headings.slice(0, -1)
      : headings;
  const k = sourceHeadings.findIndex((heading) => heading.id === sectionId);
  if (k === -1) return null;
  if (found.map((x) => x.depth).join() !== sourceHeadings.map((x) => x.level).join()) return null;

  const { depth, offset } = found[k];
  const next = found.slice(k + 1).find((x) => x.depth <= depth);
  const end = next ? lineStart(body, next.offset) : body.length;
  return body.slice(lineStart(body, offset), end).trim() + "\n";
}
