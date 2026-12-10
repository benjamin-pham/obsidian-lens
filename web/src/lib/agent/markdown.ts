// Client-safe Markdown renderer for assistant (model) output. Pure JS: does not
// import lib/obsidian/parser.ts or any node-only module.
//
// Model output is untrusted (vault content can carry prompt injection), so:
// - raw HTML in the Markdown is dropped (remark-rehype without allowDangerousHtml);
// - the HTML tree is sanitized with rehype-sanitize's default (GitHub) schema,
//   which only allows http(s)/mailto/... link protocols (no `javascript:`);
// - images are removed (a remote `<img>` would let injected content exfiltrate
//   data through its URL as soon as the answer renders);
// - external links open in a new tab with rel="noopener noreferrer".
import rehypeSanitize, { defaultSchema, type Options as SanitizeSchema } from "rehype-sanitize";
import rehypeStringify from "rehype-stringify";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";

const schema: SanitizeSchema = {
  ...defaultSchema,
  tagNames: (defaultSchema.tagNames ?? []).filter((t) => t !== "img" && t !== "picture" && t !== "source"),
};

interface HastNode {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
}

/** After sanitizing: external links get target=_blank + rel=noopener noreferrer. */
function externalLinks() {
  return (tree: HastNode) => {
    const walk = (node: HastNode) => {
      if (node.type === "element" && node.tagName === "a" && node.properties) {
        const href = node.properties.href;
        if (typeof href === "string" && /^https?:\/\//i.test(href)) {
          node.properties.target = "_blank";
          node.properties.rel = ["noopener", "noreferrer"];
        }
      }
      node.children?.forEach(walk);
    };
    walk(tree);
  };
}

const processor = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(remarkRehype)
  .use(rehypeSanitize, schema)
  .use(externalLinks)
  .use(rehypeStringify);

/** Renders assistant Markdown to sanitized HTML. */
export function renderAssistantMarkdown(text: string): string {
  if (!text) return "";
  try {
    return String(processor.processSync(text));
  } catch {
    // Never fall back to unsanitized output.
    return "";
  }
}
