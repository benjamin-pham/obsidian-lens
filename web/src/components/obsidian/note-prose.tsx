"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { HoverPreview } from "@/components/obsidian/hover-preview";
import { ImageLightbox } from "@/components/obsidian/image-lightbox";
import { MermaidBlock } from "@/components/obsidian/mermaid-block";
import { useVault } from "@/components/obsidian/vault-context";
import { noteLinkSelector, parseNoteHref } from "@/lib/obsidian/url";
import { useWorkspaceStore } from "@/stores/workspace-store";
import { usePathMenuStore } from "@/stores/path-menu-store";
import { cn } from "cn";

interface MermaidHost {
  id: string;
  code: string;
  container: HTMLElement;
}

export interface NoteProseProps {
  /** Sanitized note HTML from the server pipeline. */
  html: string;
  /** Prefix for Mermaid host ids; unique per rendered document. */
  idPrefix: string;
  onInternalLinkClick?: (slug: string) => void;
  /** Called first on every click inside the prose. */
  onProseClick?: () => void;
  className?: string;
  /** Forwarded to the prose element (e.g. for quote highlighting). */
  proseRef?: React.RefObject<HTMLDivElement | null>;
}

/**
 * Interactive note prose: callouts/KaTeX/Shiki HTML with code copy buttons,
 * hydrated Mermaid diagrams, inline #tag search, image lightbox, internal link
 * navigation and hover previews. Shared by the note reader and the agent chat.
 */
export function NoteProse({
  html,
  idPrefix,
  onInternalLinkClick,
  onProseClick,
  className,
  proseRef: externalRef,
}: NoteProseProps) {
  const vault = useVault();
  const ownRef = useRef<HTMLDivElement>(null);
  const proseRef = externalRef ?? ownRef;
  const [mermaidHosts, setMermaidHosts] = useState<MermaidHost[]>([]);
  const [lightboxImage, setLightboxImage] = useState<{ src: string; alt: string } | null>(null);
  const openSearchWithQuery = useWorkspaceStore((s) => s.openSearchWithQuery);
  const openPathMenu = usePathMenuStore((s) => s.openPathMenu);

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
        id: `${idPrefix}-mermaid-${idx}`,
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
  }, [html, idPrefix, proseRef]);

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
  }, [html, idPrefix, proseRef]);

  // Event delegation for inline #tag clicks, zoomable images and internal links
  const handleProseClick = (event: React.MouseEvent<HTMLDivElement>) => {
    onProseClick?.();
    const target = event.target as HTMLElement | null;
    if (!target) return;

    const tagBtn = target.closest<HTMLButtonElement>("button.obsidian-inline-tag[data-tag]");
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
          const el = proseRef.current?.querySelector<HTMLElement>(`#${CSS.escape(rawHash)}`);
          el?.scrollIntoView({ block: "start" });
          return;
        }
      }
    }

    const internalAnchor = target.closest<HTMLAnchorElement>(noteLinkSelector(vault));
    if (internalAnchor && internalAnchor.getAttribute("data-unresolved") !== "true") {
      const parsed = parseNoteHref(vault, internalAnchor.getAttribute("href") ?? "");
      if (!parsed) return;

      if (onInternalLinkClick && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
        event.preventDefault();
        onInternalLinkClick(parsed.slug);
      }
    }
  };

  const handleProseContextMenu = (event: React.MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    const anchor = target?.closest<HTMLAnchorElement>(noteLinkSelector(vault));
    if (!anchor || anchor.getAttribute("data-unresolved") === "true") return;
    const parsed = parseNoteHref(vault, anchor.getAttribute("href") ?? "");
    if (parsed) openPathMenu(event, { kind: "slug", slug: parsed.slug });
  };

  return (
    <>
      <div
        key={`${idPrefix}:${html.length}`}
        ref={proseRef}
        onClick={handleProseClick}
        onContextMenu={handleProseContextMenu}
        className={cn("obsidian-prose vault-content", className)}
        dangerouslySetInnerHTML={{ __html: html }}
      />

      {mermaidHosts.map((host) =>
        createPortal(<MermaidBlock key={host.id} code={host.code} />, host.container)
      )}

      <HoverPreview
        key={`hover-${idPrefix}:${html.length}`}
        containerRef={proseRef}
        onInternalLinkClick={onInternalLinkClick}
      />

      <ImageLightbox
        src={lightboxImage?.src ?? null}
        alt={lightboxImage?.alt ?? ""}
        onClose={() => setLightboxImage(null)}
      />
    </>
  );
}
