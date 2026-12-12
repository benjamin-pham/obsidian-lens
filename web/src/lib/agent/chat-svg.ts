import { sanitizeInlineStyle } from "@/lib/agent/inline-style";

const SVG_NS = "http://www.w3.org/2000/svg";
const XLINK_NS = "http://www.w3.org/1999/xlink";
/** Resource-loading attributes of HTML elements; never needed by a Mermaid SVG. */
const REMOVE_ATTRS = ["srcset", "poster", "data", "action", "formaction", "ping"];
const REMOVE_TAGS = [
  "foreignobject",
  "image",
  "script",
  "animate",
  "set",
  "animatemotion",
  "animatetransform",
];
const UNSAFE_CSS = /@import|expression\(|image-set\(|image\(|element\(|src\(/;

/** Comments stripped, escapes decoded, lowercased; null when unterminated comment. */
function normalizeCss(css: string): string | null {
  const noComments = css.replace(/\/\*[\s\S]*?\*\//g, "");
  if (noComments.includes("/*")) return null;
  const decoded = noComments
    .replace(/\\([0-9a-f]{1,6})\s?/gi, (_m, hex: string) => {
      const cp = parseInt(hex, 16);
      return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
    })
    .replace(/\\([\s\S])/g, "$1")
    .toLowerCase();
  return decoded.includes("/*") ? null : decoded;
}

function hasRemoteUrl(text: string): boolean {
  // No dependence on a closing paren: browsers accept an unterminated url( at EOF.
  for (const m of text.matchAll(/url\(\s*(["']?)\s*(.?)/g)) {
    if (m[2] !== "#") return true;
  }
  return false;
}

function isUnsafeStyleElement(text: string): boolean {
  const norm = normalizeCss(text);
  return norm === null || UNSAFE_CSS.test(norm) || hasRemoteUrl(norm);
}

function isLocalRef(value: string | null): boolean {
  return value !== null && value.trim().startsWith("#");
}

/**
 * Filters a Mermaid-rendered SVG that originated from chat content so it cannot load
 * remote resources. Fails closed (empty string) when the SVG does not parse.
 */
export function filterChatSvg(svg: string): string {
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  if (doc.getElementsByTagName("parsererror").length > 0) return "";
  const root = doc.documentElement;
  if (!root || root.namespaceURI !== SVG_NS) return "";

  for (const el of Array.from(root.querySelectorAll("*"))) {
    const name = el.localName.toLowerCase();
    // Non-SVG elements (XHTML img/video, MathML...) become live HTML after innerHTML.
    if (el.namespaceURI !== SVG_NS || REMOVE_TAGS.includes(name)) el.remove();
    else if (name === "style" && isUnsafeStyleElement(el.textContent ?? "")) el.remove();
  }
  if (REMOVE_TAGS.includes(root.localName.toLowerCase())) return "";

  for (const el of [root, ...Array.from(root.querySelectorAll("*"))]) {
    for (const attr of Array.from(el.attributes)) {
      const norm = normalizeCss(attr.value);
      if (
        /^on/i.test(attr.name) ||
        REMOVE_ATTRS.includes(attr.localName.toLowerCase()) ||
        norm === null ||
        hasRemoteUrl(norm)
      ) {
        el.removeAttributeNode(attr);
      }
    }
    if (el.hasAttribute("href") && !isLocalRef(el.getAttribute("href"))) el.removeAttribute("href");
    if (el.hasAttribute("src") && !isLocalRef(el.getAttribute("src"))) el.removeAttribute("src");
    if (el.hasAttribute("xlink:href") && !isLocalRef(el.getAttribute("xlink:href")))
      el.removeAttribute("xlink:href");
    if (el.hasAttributeNS(XLINK_NS, "href") && !isLocalRef(el.getAttributeNS(XLINK_NS, "href")))
      el.removeAttributeNS(XLINK_NS, "href");

    const style = el.getAttribute("style");
    if (style !== null) {
      const safe = sanitizeInlineStyle(style);
      if (safe) el.setAttribute("style", safe);
      else el.removeAttribute("style");
    }
  }
  return new XMLSerializer().serializeToString(root);
}
