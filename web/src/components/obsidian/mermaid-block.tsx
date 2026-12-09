"use client";

import { useEffect, useId, useState } from "react";
import { useTheme } from "next-themes";
import { useMounted } from "@/lib/use-mounted";

export interface MermaidBlockProps {
  code: string;
}

/**
 * Client-side Mermaid diagram renderer synced with next-themes resolvedTheme.
 */
export function MermaidBlock({ code }: MermaidBlockProps) {
  const mounted = useMounted();
  const [svg, setSvg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { resolvedTheme } = useTheme();
  const rawId = useId();
  const diagramId = `mermaid-${rawId.replace(/[^a-zA-Z0-9_-]/g, "")}`;

  useEffect(() => {
    if (!mounted) return;

    let cancelled = false;
    const theme = resolvedTheme === "dark" ? "dark" : "default";

    async function renderDiagram() {
      try {
        const mermaidModule = await import("mermaid");
        const mermaid = mermaidModule.default;
        mermaid.initialize({
          startOnLoad: false,
          theme,
          securityLevel: "strict",
        });

        const { svg: renderedSvg } = await mermaid.render(diagramId, code);
        if (!cancelled) {
          setSvg(renderedSvg);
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
  }, [code, diagramId, mounted, resolvedTheme]);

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
