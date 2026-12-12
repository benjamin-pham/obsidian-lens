import type { Root } from "mdast";

export interface MathBudgetOptions {
  maxBlockChars?: number;
  maxMathNodes?: number;
}

export const MATH_MACRO_RE =
  /\\(def|gdef|edef|xdef|let|futurelet|newcommand|renewcommand|providecommand|global)\b/;

export const KATEX_OPTIONS = { maxExpand: 200 } as const;

interface MutableNode {
  type: string;
  lang?: string | null;
  value?: string;
  children?: MutableNode[];
  [key: string]: unknown;
}

/**
 * Caps the work KaTeX can be asked to do: at most `maxMathNodes` typeset nodes
 * per document, none longer than `maxBlockChars`, none defining macros.
 * Offending nodes are downgraded to plain code so the source stays visible.
 */
export function remarkMathBudget(opts: MathBudgetOptions = {}) {
  const maxBlockChars = opts.maxBlockChars ?? 2000;
  const maxMathNodes = opts.maxMathNodes ?? 300;

  return (tree: Root): void => {
    let seen = 0;
    const walk = (node: MutableNode): void => {
      const isMath =
        node.type === "math" ||
        node.type === "inlineMath" ||
        (node.type === "code" && node.lang === "math");
      if (isMath) {
        const value = node.value ?? "";
        seen += 1;
        if (seen > maxMathNodes || value.length > maxBlockChars || MATH_MACRO_RE.test(value)) {
          const inline = node.type === "inlineMath";
          for (const key of Object.keys(node)) {
            if (key !== "position") delete node[key];
          }
          node.type = inline ? "inlineCode" : "code";
          if (!inline) node.lang = null;
          node.value = value;
        }
        return;
      }
      if (node.children) for (const child of node.children) walk(child);
    };
    walk(tree as unknown as MutableNode);
  };
}
