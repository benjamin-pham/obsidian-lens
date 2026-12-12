import rehypeParse from "rehype-parse";
import rehypeSanitize, { defaultSchema, type Options as SanitizeSchema } from "rehype-sanitize";
import rehypeStringify from "rehype-stringify";
import { unified } from "unified";

type HastNode = {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
};

/** SVG elements used by callout icons and inline diagrams (no `use`/`foreignObject`/`animate`). */
const SVG_TAGS = [
  "svg", "g", "path", "circle", "ellipse", "line", "polyline", "polygon", "rect",
  "text", "tspan", "defs", "lineargradient", "radialgradient", "stop", "title", "desc",
];

/** MathML elements emitted by KaTeX. */
const MATHML_TAGS = [
  "math", "semantics", "annotation", "mrow", "mi", "mo", "mn", "ms", "mtext", "mspace",
  "msub", "msup", "msubsup", "munder", "mover", "munderover", "mfrac", "msqrt", "mroot",
  "mtable", "mtr", "mtd", "mstyle", "mpadded", "mphantom", "menclose", "merror",
];

const SVG_ATTRIBUTES = [
  "xmlns", "viewBox", "width", "height", "fill", "fillRule", "clipRule", "fillOpacity",
  "stroke", "strokeWidth", "strokeLineCap", "strokeLineJoin", "strokeMiterLimit", "strokeOpacity",
  "strokeDasharray", "opacity", "transform", "preserveAspectRatio", "d", "cx", "cy",
  "r", "rx", "ry", "x", "y", "x1", "y1", "x2", "y2", "dx", "dy", "points",
  "offset", "stopColor", "stopOpacity", "gradientUnits", "textAnchor",
];

const MATHML_ATTRIBUTES = [
  "xmlns", "display", "encoding", "mathvariant", "stretchy", "fence", "separator",
  "lspace", "rspace", "accent", "accentunder", "columnalign", "rowalign",
  "rowspacing", "columnspacing", "columnlines", "rowlines", "width", "height",
  "depth", "voffset", "minsize", "maxsize", "movablelimits", "symmetric",
  "largeop", "scriptlevel", "displaystyle", "notation", "linethickness",
];

const baseAttributes = defaultSchema.attributes ?? {};

/**
 * Obsidian-like allow-list: formatting HTML, media, https/same-origin iframes,
 * KaTeX/Shiki/callout markup. Scripts, event handlers and dangerous URLs are removed.
 */
export const NOTE_SANITIZE_SCHEMA: SanitizeSchema = {
  ...defaultSchema,
  clobber: ["name"],
  clobberPrefix: "user-content-",
  strip: ["script", "style", "template", "noscript", "title"],
  tagNames: [
    ...(defaultSchema.tagNames ?? []),
    "details", "summary", "mark", "button", "u", "abbr", "cite", "small", "figure",
    "figcaption", "section", "caption", "col", "colgroup", "iframe", "video", "audio",
    "source", "track", "picture",
    ...SVG_TAGS,
    ...MATHML_TAGS,
  ].filter((tag) => tag !== "title"),
  attributes: {
    ...baseAttributes,
    "*": [
      ...(baseAttributes["*"] ?? []),
      "className", "style", "id", "title", "lang", "dir", "role", "hidden", "tabIndex",
      "data*",
      "ariaHidden", "ariaLabel", "ariaLabelledBy", "ariaDescribedBy", "ariaDisabled",
      "ariaExpanded", "ariaControls", "ariaCurrent", "ariaPressed",
    ],
    a: [...(baseAttributes.a ?? []), "target", "rel"],
    img: [...(baseAttributes.img ?? []), "width", "height", "loading", "decoding"],
    details: ["open"],
    button: [["type", "button"]],
    iframe: ["src", "width", "height", "loading", "allow", "allowFullScreen", "frameBorder", "referrerPolicy", "sandbox"],
    video: ["src", "controls", "preload", "poster", "width", "height", "loop", "muted", "playsInline"],
    audio: ["src", "controls", "preload", "loop", "muted"],
    source: ["src", "type", "media"],
    track: ["src", "kind", "srcLang", "label", "default"],
    ...Object.fromEntries(SVG_TAGS.map((tag) => [tag, SVG_ATTRIBUTES])),
    ...Object.fromEntries(MATHML_TAGS.map((tag) => [tag, MATHML_ATTRIBUTES])),
  },
  protocols: {
    ...defaultSchema.protocols,
    href: ["http", "https", "mailto", "tel", "obsidian"],
    // `data` is narrowed to data:image/* on <img> by rehypeRestrictUrls below.
    src: ["http", "https", "data"],
    poster: ["http", "https"],
  },
};

export function isAllowedIframeSrc(src: unknown): boolean {
  if (typeof src !== "string") return false;
  const value = src.trim();
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f || value[i] === "\\") return false;
  }
  if (value.startsWith("/")) return value[1] !== "/";
  return /^https:\/\//i.test(value);
}

const VAULT_ASSET_PREFIX = "/api/v/";

function isSafeDecodedSegment(segment: string): boolean {
  let decoded: string;
  try {
    decoded = decodeURIComponent(segment);
  } catch {
    return false;
  }
  return decoded.length > 0 && decoded !== "." && decoded !== ".." && !/[\/\\]/.test(decoded);
}

/**
 * True for a same-origin `/api/v/<vault>/assets/…pdf` iframe src
 * (case-insensitive extension, query/hash ignored). Such frames stay
 * unsandboxed because Chromium refuses to run its PDF viewer in a sandboxed
 * frame. Dot segments (raw or percent-encoded), empty segments and encoded
 * separators in the vault or asset segments are rejected so the browser
 * cannot normalize the src to a different same-origin page.
 */
export function isSameOriginPdfAssetSrc(src: unknown): boolean {
  if (!isAllowedIframeSrc(src)) return false;
  const pathname = (src as string).trim().split(/[?#]/, 1)[0];
  if (!pathname.startsWith(VAULT_ASSET_PREFIX) || !/\.pdf$/i.test(pathname)) return false;
  const [vault, assets, ...rest] = pathname.slice(VAULT_ASSET_PREFIX.length).split("/");
  if (assets !== "assets" || rest.length === 0) return false;
  return isSafeDecodedSegment(vault) && rest.every(isSafeDecodedSegment);
}

const IFRAME_SANDBOX_HTTPS = ["allow-scripts", "allow-same-origin", "allow-popups", "allow-presentation"];
const IFRAME_SANDBOX_LOCAL = ["allow-scripts", "allow-popups", "allow-presentation"];

function isDataUrl(value: unknown): boolean {
  return typeof value === "string" && /^\s*data:/i.test(value);
}

function isDataImageUrl(value: unknown): boolean {
  return typeof value === "string" && /^\s*data:image\/[a-z0-9.+-]+[;,]/i.test(value);
}

/**
 * Narrows URLs the generic schema cannot express per element:
 * iframes must be https or same-origin; data: URLs are only kept as data:image/* on <img>.
 */
function rehypeRestrictUrls() {
  const visit = (node: HastNode) => {
    if (!node.children) return;
    node.children = node.children.filter(
      (child) =>
        !(child.type === "element" && child.tagName === "iframe" && !isAllowedIframeSrc(child.properties?.src))
    );
    for (const child of node.children) {
      const props = child.properties;
      if (child.type === "element" && child.tagName === "iframe") {
        // Iframe fallback content is serialized as raw text; inside MathML it re-parses as markup (mXSS).
        child.children = [];
        const p = (child.properties ??= {});
        p.allow = "fullscreen; picture-in-picture";
        p.referrerPolicy = "no-referrer";
        if (isSameOriginPdfAssetSrc(p.src)) delete p.sandbox;
        else p.sandbox = String(p.src).trim().startsWith("/") ? IFRAME_SANDBOX_LOCAL : IFRAME_SANDBOX_HTTPS;
      }
      if (child.type === "element" && child.tagName === "a" && props && props.target != null) {
        const old = Array.isArray(props.rel) ? props.rel.map(String) : String(props.rel ?? "").split(/\s+/);
        const tokens = old.filter((t) => t && t.toLowerCase() !== "opener");
        props.rel = [...new Set([...tokens, "noopener", "noreferrer"])];
      }
      if (child.type === "element" && props && isDataUrl(props.src)) {
        const keep = child.tagName === "img" && isDataImageUrl(props.src);
        if (!keep) delete props.src;
      }
      visit(child);
    }
  };
  return (tree: HastNode) => visit(tree);
}

const processor = unified()
  .use(rehypeParse, { fragment: true })
  .use(rehypeSanitize, NOTE_SANITIZE_SCHEMA)
  .use(rehypeRestrictUrls)
  .use(rehypeStringify);

/** Sanitizes final rendered note HTML before it reaches `dangerouslySetInnerHTML`. */
export function sanitizeRenderedHtml(html: string): string {
  return String(processor.processSync(html));
}
