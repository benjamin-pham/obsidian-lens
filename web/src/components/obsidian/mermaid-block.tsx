"use client";

import { useEffect, useId, useState } from "react";
import { useTheme } from "next-themes";
import { useMounted } from "@/lib/use-mounted";
import { filterChatSvg } from "@/lib/agent/chat-svg";

export interface MermaidBlockProps {
  code: string;
  /** "chat" = untrusted agent content: no HTML labels, SVG is filtered. */
  variant?: "note" | "chat";
}

/** Mermaid 12.4.1 default `secure` keys (dist/chunks/mermaid.core/chunk-QDWOWVBQ.mjs). */
const MERMAID_DEFAULT_SECURE = [
  "secure",
  "securityLevel",
  "startOnLoad",
  "maxTextSize",
  "suppressErrorRendering",
  "maxEdges",
];

/**
 * Keys a chat diagram may not change through `%%{init}%%` or front-matter config.
 * Mermaid's sanitize applies the list to nested objects too (e.g. flowchart.htmlLabels).
 */
export const CHAT_MERMAID_SECURE = [
  ...MERMAID_DEFAULT_SECURE,
  "htmlLabels",
  "themeCSS",
  "fontFamily",
  "themeVariables",
];

/** `mermaid.initialize` options for untrusted chat diagrams. */
export function chatMermaidOptions(theme: "dark" | "default") {
  return {
    startOnLoad: false,
    theme,
    securityLevel: "strict" as const,
    secure: CHAT_MERMAID_SECURE,
    htmlLabels: false,
    flowchart: { htmlLabels: false },
  };
}

/**
 * Chat diagrams that carry their own config (`%%{...}%%` directive or a leading
 * `---` front-matter block) are not rendered; the source is shown as code.
 */
export function chatDiagramHasConfig(code: string): boolean {
  return code.includes("%%{") || /^\s*---/.test(code);
}

/**
 * Client-side Mermaid diagram renderer synced with next-themes resolvedTheme.
 */
export function MermaidBlock({ code, variant = "note" }: MermaidBlockProps) {
  const mounted = useMounted();
  const [svg, setSvg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { resolvedTheme } = useTheme();
  const rawId = useId();
  const diagramId = `mermaid-${rawId.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const showAsCode = variant === "chat" && chatDiagramHasConfig(code);

  useEffect(() => {
    if (!mounted || showAsCode) return;

    let cancelled = false;
    const theme = resolvedTheme === "dark" ? "dark" : "default";

    async function renderDiagram() {
      try {
        const mermaidModule = await import("mermaid");
        const mermaid = mermaidModule.default;
        mermaid.initialize(
          variant === "chat"
            ? chatMermaidOptions(theme)
            : { startOnLoad: false, theme, securityLevel: "strict" },
        );

        const { svg: renderedSvg } = await mermaid.render(diagramId, code);
        if (!cancelled) {
          setSvg(variant === "chat" ? filterChatSvg(renderedSvg) : renderedSvg);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : "Failed to render diagram",
          );
          setSvg(null);
        }
      }
    }

    void renderDiagram();

    return () => {
      cancelled = true;
    };
  }, [code, diagramId, mounted, resolvedTheme, showAsCode, variant]);

  if (showAsCode) {
    return (
      <pre>
        <code className="language-mermaid">{code}</code>
      </pre>
    );
  }

  if (error) {
    return (
      <div className="my-4 rounded-lg border border-destructive/40 bg-destructive/5 p-4">
        <p className="mb-2 text-xs font-medium text-destructive">
          Mermaid diagram error: {error}
        </p>
        <pre className="overflow-x-auto text-xs">
          <code>{code}</code>
        </pre>
      </div>
    );
  }

  if (!svg) {
    return (
      <div className="my-4 flex min-h-24 items-center justify-center rounded-lg border border-border bg-muted/30 p-4 text-xs text-muted-foreground">
        Rendering diagram...
      </div>
    );
  }

  return (
    <div
      className="my-4 flex justify-center overflow-x-auto rounded-lg border border-border bg-card p-4"
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
