"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Star } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { BacklinksList } from "@/components/obsidian/backlinks-list";
import { HoverPreview } from "@/components/obsidian/hover-preview";
import { ImageLightbox } from "@/components/obsidian/image-lightbox";
import { MermaidBlock } from "@/components/obsidian/mermaid-block";
import { NoteBreadcrumb } from "@/components/obsidian/note-breadcrumb";
import { NoteProperties } from "@/components/obsidian/note-properties";
import { useMounted } from "@/lib/use-mounted";
import type {
  BacklinkItem,
  NoteSummary,
  ObsidianNote,
} from "@/lib/obsidian/types";
import { useWorkspaceStore } from "@/stores/workspace-store";
import { cn } from "cn";

export interface NoteReaderProps {
  note: ObsidianNote;
  notes: NoteSummary[];
  html: string;
  backlinks: BacklinkItem[];
  onInternalLinkClick?: (slug: string) => void;
}

function decodeInternalHrefSlug(rawHref: string): string | null {
  if (!rawHref.startsWith("/notes/")) return null;
  const withoutPrefix = rawHref.slice("/notes/".length);
  const hashIdx = withoutPrefix.indexOf("#");
  const rawSlug = hashIdx === -1 ? withoutPrefix : withoutPrefix.slice(0, hashIdx);
  if (!rawSlug) return null;
  return rawSlug
    .split("/")
    .map((seg) => {
      try {
        return decodeURIComponent(seg);
      } catch {
        return seg;
      }
    })
    .join("/")
    .normalize("NFC");
}

interface MermaidHost {
  id: string;
  code: string;
  container: HTMLElement;
}

/**
 * Renders a parsed Obsidian note with breadcrumb, properties, tags,
 * prose/callouts/KaTeX/Shiki HTML, code copy buttons, lightbox, hover preview,
 * hydrated Mermaid diagrams, and incoming backlinks.
 */
export function NoteReader({
  note,
  notes,
  html,
  backlinks,
  onInternalLinkClick,
}: NoteReaderProps) {
  const proseRef = useRef<HTMLDivElement>(null);
  const mounted = useMounted();
  const [mermaidHosts, setMermaidHosts] = useState<MermaidHost[]>([]);
  const [lightboxImage, setLightboxImage] = useState<{
    src: string;
    alt: string;
  } | null>(null);

  const readableLineLength = useWorkspaceStore((s) => s.readableLineLength);
  const bookmarkedSlugs = useWorkspaceStore((s) => s.bookmarkedSlugs);
  const toggleBookmark = useWorkspaceStore((s) => s.toggleBookmark);
  const openSearchWithQuery = useWorkspaceStore(
    (s) => s.openSearchWithQuery
  );
  const openSplitNote = useWorkspaceStore((s) => s.openSplitNote);

  const isReadable = mounted ? readableLineLength : true;
  const isBookmarked = mounted && bookmarkedSlugs.includes(note.slug);

  // Hydrate Mermaid code blocks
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

  // Inject Copy buttons into non-Mermaid code blocks
  useEffect(() => {
    const root = proseRef.current;
    if (!root) return;

    const preElements = root.querySelectorAll("pre");
    const injected: Array<{ button: HTMLButtonElement; timerId?: number }> = [];

    preElements.forEach((preEl) => {
      const codeEl = preEl.querySelector("code");
      if (!codeEl || codeEl.classList.contains("language-mermaid")) return;

      const button = document.createElement("button");
      button.type = "button";
      button.className = "obsidian-code-copy";
      button.textContent = "Copy";
      button.setAttribute("aria-label", "Copy code");

      const entry: { button: HTMLButtonElement; timerId?: number } = { button };
      button.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(codeEl.textContent ?? "");
          button.textContent = "Copied";
          if (entry.timerId !== undefined) {
            window.clearTimeout(entry.timerId);
          }
          entry.timerId = window.setTimeout(() => {
            button.textContent = "Copy";
          }, 2000);
        } catch {
          button.textContent = "Failed";
        }
      });

      preEl.appendChild(button);
      injected.push(entry);
    });

    return () => {
      for (const entry of injected) {
        if (entry.timerId !== undefined) {
          window.clearTimeout(entry.timerId);
        }
        entry.button.remove();
      }
    };
  }, [html, note.slug]);

  // Event delegation for inline #tag clicks and zoomable images
  const handleProseClick = (event: React.MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;

    const tagBtn = target.closest<HTMLButtonElement>(
      "button.obsidian-inline-tag[data-tag]"
    );
    if (tagBtn) {
      const tag = tagBtn.getAttribute("data-tag");
      if (tag) {
        openSearchWithQuery(`tag:#${tag}`);
      }
      return;
    }

    const zoomImg = target.closest<HTMLImageElement>('img[data-zoomable="true"]');
    if (zoomImg && zoomImg.src) {
      setLightboxImage({
        src: zoomImg.src,
        alt: zoomImg.alt || "Image preview",
      });
      return;
    }

    if (onInternalLinkClick && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
      const hashAnchor = target.closest<HTMLAnchorElement>('a[href^="#"]');
      if (hashAnchor) {
        const rawHash = (hashAnchor.getAttribute("href") ?? "").slice(1);
        if (rawHash) {
          event.preventDefault();
          const el = proseRef.current?.querySelector<HTMLElement>(
            `#${CSS.escape(rawHash)}`
          );
          el?.scrollIntoView({ block: "start" });
          return;
        }
      }
    }

    const internalAnchor = target.closest<HTMLAnchorElement>('a[href^="/notes/"]');
    if (
      internalAnchor &&
      internalAnchor.getAttribute("data-unresolved") !== "true"
    ) {
      const parsedSlug = decodeInternalHrefSlug(
        internalAnchor.getAttribute("href") ?? ""
      );
      if (!parsedSlug) return;

      if (event.altKey && !parsedSlug.toLowerCase().endsWith(".canvas")) {
        event.preventDefault();
        openSplitNote(parsedSlug);
        return;
      }

      if (onInternalLinkClick && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
        event.preventDefault();
        onInternalLinkClick(parsedSlug);
      }
    }
  };

  return (
    <article
      className={cn(
        "mx-auto w-full px-4 py-8 sm:px-8",
        isReadable ? "max-w-3xl" : "max-w-none"
      )}
    >
      <header className="mb-8 border-b border-border pb-6">
        <NoteBreadcrumb
          filePath={note.filePath}
          title={note.title}
          notes={notes}
          onInternalLinkClick={onInternalLinkClick}
        />

        <div className="flex items-start justify-between gap-3">
          <h1 className="text-3xl font-bold tracking-tight text-foreground sm:text-4xl">
            {note.title}
          </h1>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={() => toggleBookmark(note.slug)}
            aria-label={isBookmarked ? "Remove bookmark" : "Bookmark note"}
            aria-pressed={isBookmarked}
            className="mt-1 shrink-0"
          >
            <Star
              className={cn(
                "size-4",
                isBookmarked
                  ? "fill-yellow-400 text-yellow-500"
                  : "text-muted-foreground"
              )}
            />
          </Button>
        </div>
        {note.description && (
          <p className="mt-2 text-base text-muted-foreground">
            {note.description}
          </p>
        )}
        {note.tags.length > 0 && (
          <div className="mt-4 flex flex-wrap gap-1.5">
            {note.tags.map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={() => openSearchWithQuery(`tag:#${tag}`)}
                className="cursor-pointer"
              >
                <Badge variant="secondary" className="hover:bg-accent">
                  #{tag}
                </Badge>
              </button>
            ))}
          </div>
        )}

        <NoteProperties
          frontmatter={note.frontmatter}
          notes={notes}
          onInternalLinkClick={onInternalLinkClick}
        />
      </header>

      <div
        key={`${note.slug}:${html.length}`}
        ref={proseRef}
        onClick={handleProseClick}
        className="obsidian-prose"
        dangerouslySetInnerHTML={{ __html: html }}
      />

      {mermaidHosts.map((host) =>
        createPortal(
          <MermaidBlock key={host.id} code={host.code} />,
          host.container
        )
      )}

      <HoverPreview
        key={`hover-${note.slug}:${html.length}`}
        containerRef={proseRef}
        onInternalLinkClick={onInternalLinkClick}
      />

      <ImageLightbox
        src={lightboxImage?.src ?? null}
        alt={lightboxImage?.alt ?? ""}
        onClose={() => setLightboxImage(null)}
      />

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
        <BacklinksList
          backlinks={backlinks}
          onInternalLinkClick={onInternalLinkClick}
        />
      </section>
    </article>
  );
}
