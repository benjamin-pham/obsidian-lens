"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Badge } from "@/components/ui/badge";
import { BacklinksList } from "@/components/obsidian/backlinks-list";
import { MermaidBlock } from "@/components/obsidian/mermaid-block";
import type { BacklinkItem, ObsidianNote } from "@/lib/obsidian/types";

export interface NoteReaderProps {
  note: ObsidianNote;
  html: string;
  backlinks: BacklinkItem[];
}

interface MermaidHost {
  id: string;
  code: string;
  container: HTMLElement;
}

/**
 * Renders a parsed Obsidian note with title, tags, prose/callouts/KaTeX/Shiki HTML,
 * hydrated Mermaid diagrams, and incoming backlinks.
 */
export function NoteReader({ note, html, backlinks }: NoteReaderProps) {
  const proseRef = useRef<HTMLDivElement>(null);
  const [mermaidHosts, setMermaidHosts] = useState<MermaidHost[]>([]);

  useEffect(() => {
    const root = proseRef.current;
    if (!root) {
      setMermaidHosts([]);
      return;
    }

    const codeNodes = root.querySelectorAll("pre > code.language-mermaid");
    const hosts: MermaidHost[] = [];
    const replacements: Array<{ preEl: HTMLElement; hostEl: HTMLDivElement }> = [];

    codeNodes.forEach((codeEl, idx) => {
      const preEl = codeEl.parentElement;
      if (!preEl || !preEl.parentElement) return;

      const hostEl = document.createElement("div");
      hostEl.setAttribute("data-mermaid-host", String(idx));
      preEl.parentElement.replaceChild(hostEl, preEl);
      replacements.push({ preEl, hostEl });

      hosts.push({
        id: `${note.slug}-mermaid-${idx}`,
        code: codeEl.textContent ?? "",
        container: hostEl,
      });
    });

    setMermaidHosts(hosts);

    return () => {
      setMermaidHosts([]);
      for (const { preEl, hostEl } of replacements) {
        hostEl.parentElement?.replaceChild(preEl, hostEl);
      }
    };
  }, [html, note.slug]);

  return (
    <article className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-8">
      <header className="mb-8 border-b border-border pb-6">
        <h1 className="text-3xl font-bold tracking-tight text-foreground sm:text-4xl">
          {note.title}
        </h1>
        {note.description && (
          <p className="mt-2 text-base text-muted-foreground">
            {note.description}
          </p>
        )}
        {note.tags.length > 0 && (
          <div className="mt-4 flex flex-wrap gap-1.5">
            {note.tags.map((tag) => (
              <Badge key={tag} variant="secondary">
                #{tag}
              </Badge>
            ))}
          </div>
        )}
      </header>

      <div
        key={`${note.slug}:${html.length}`}
        ref={proseRef}
        className="obsidian-prose"
        dangerouslySetInnerHTML={{ __html: html }}
      />

      {mermaidHosts.map((host) =>
        createPortal(
          <MermaidBlock key={host.id} code={host.code} />,
          host.container,
        ),
      )}

      <section
        aria-labelledby="backlinks-heading"
        className="mt-12 border-t border-border pt-6"
      >
        <h2
          id="backlinks-heading"
          className="mb-4 text-sm font-semibold uppercase tracking-wider text-muted-foreground"
        >
          Linked Mentions ({backlinks.length})
        </h2>
        <BacklinksList backlinks={backlinks} />
      </section>
    </article>
  );
}
