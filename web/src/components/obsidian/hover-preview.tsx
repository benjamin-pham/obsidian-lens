"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { ExternalLink } from "lucide-react";
import { fetchNotePreview } from "@/lib/obsidian/note-preview-cache";
import type { NoteApiResponse } from "@/lib/obsidian/types";
import { encodeNoteHref } from "@/lib/obsidian/url";

import { useWorkspaceStore } from "@/stores/workspace-store";

export interface HoverPreviewProps {
  containerRef: React.RefObject<HTMLElement | null>;
  onInternalLinkClick?: (slug: string) => void;
}

interface PreviewTarget {
  href: string;
  slug: string;
  hash: string;
  top: number;
  left: number;
}

const OPEN_DELAY_MS = 300;
const CLOSE_DELAY_MS = 150;
const POPOVER_WIDTH = 400;
const POPOVER_HEIGHT = 340;

function parseInternalNoteHref(
  rawHref: string
): { slug: string; hash: string } | null {
  if (!rawHref.startsWith("/notes/")) return null;
  const withoutPrefix = rawHref.slice("/notes/".length);
  const hashIdx = withoutPrefix.indexOf("#");
  const rawSlug = hashIdx === -1 ? withoutPrefix : withoutPrefix.slice(0, hashIdx);
  const hash = hashIdx === -1 ? "" : withoutPrefix.slice(hashIdx + 1);
  if (!rawSlug) return null;

  const decodedSlug = rawSlug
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

  return { slug: decodedSlug, hash };
}

function computePopoverPosition(rect: DOMRect): { top: number; left: number } {
  const margin = 12;
  const maxWidth = Math.min(POPOVER_WIDTH, window.innerWidth - 32);
  let left = rect.left;
  if (left + maxWidth > window.innerWidth - margin) {
    left = Math.max(margin, window.innerWidth - maxWidth - margin);
  }
  if (left < margin) {
    left = margin;
  }

  let top = rect.bottom + 8;
  if (top + POPOVER_HEIGHT > window.innerHeight - margin) {
    const above = rect.top - POPOVER_HEIGHT - 8;
    top = above >= margin ? above : Math.max(margin, window.innerHeight - POPOVER_HEIGHT - margin);
  }

  return { top, left };
}

/**
 * Obsidian-style Hover Page Preview popover for internal `[[wikilinks]]`.
 */
export function HoverPreview({
  containerRef,
  onInternalLinkClick,
}: HoverPreviewProps) {
  const openSplitNote = useWorkspaceStore((s) => s.openSplitNote);
  const [target, setTarget] = useState<PreviewTarget | null>(null);
  const [result, setResult] = useState<{
    slug: string;
    data?: NoteApiResponse;
    error?: boolean;
  } | null>(null);

  const openTimerRef = useRef<number | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  const data = target && result?.slug === target.slug ? (result.data ?? null) : null;
  const error = Boolean(target && result?.slug === target.slug && result.error);
  const loading = Boolean(target && result?.slug !== target.slug);

  const clearTimers = () => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const scheduleClose = () => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
    }
    closeTimerRef.current = window.setTimeout(() => {
      abortRef.current?.abort();
      setTarget(null);
      setResult(null);
    }, CLOSE_DELAY_MS);
  };

  useEffect(() => {
    const root = containerRef.current;
    if (!root) return;

    const handlePointerOver = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      const anchor = (event.target as HTMLElement | null)?.closest<HTMLAnchorElement>(
        'a[href^="/notes/"]'
      );
      if (!anchor || anchor.getAttribute("data-unresolved") === "true") {
        return;
      }

      const rawHref = anchor.getAttribute("href") ?? "";
      const parsed = parseInternalNoteHref(rawHref);
      if (!parsed || parsed.slug.toLowerCase().endsWith(".canvas")) return;

      clearTimers();
      openTimerRef.current = window.setTimeout(() => {
        const rect = anchor.getBoundingClientRect();
        const pos = computePopoverPosition(rect);
        setTarget({
          href: rawHref,
          slug: parsed.slug,
          hash: parsed.hash,
          ...pos,
        });
      }, OPEN_DELAY_MS);
    };

    const handlePointerOut = (event: PointerEvent) => {
      const anchor = (event.target as HTMLElement | null)?.closest<HTMLAnchorElement>(
        'a[href^="/notes/"]'
      );
      if (!anchor) return;
      const related = event.relatedTarget as Node | null;
      if (related && anchor.contains(related)) return;
      scheduleClose();
    };

    root.addEventListener("pointerover", handlePointerOver);
    root.addEventListener("pointerout", handlePointerOut);
    return () => {
      root.removeEventListener("pointerover", handlePointerOver);
      root.removeEventListener("pointerout", handlePointerOut);
      clearTimers();
      abortRef.current?.abort();
    };
  }, [containerRef]);

  useEffect(() => {
    if (!target) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    fetchNotePreview(target.slug, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        setResult({ slug: target.slug, data: res });
      })
      .catch((err) => {
        if (controller.signal.aborted || err?.name === "AbortError") return;
        setResult({ slug: target.slug, error: true });
      });

    return () => controller.abort();
  }, [target]);

  useEffect(() => {
    if (!data || !target?.hash || !bodyRef.current) return;
    const escapedId = CSS.escape(target.hash);
    const match = bodyRef.current.querySelector<HTMLElement>(`#${escapedId}`);
    if (match) {
      match.scrollIntoView({ block: "start" });
    }
  }, [data, target?.hash]);

  if (!target || typeof document === "undefined") {
    return null;
  }

  return createPortal(
    <div
      role="dialog"
      aria-label={data?.title ?? "Note preview"}
      onPointerEnter={clearTimers}
      onPointerLeave={scheduleClose}
      style={{ top: target.top, left: target.left }}
      className="fixed z-50 flex max-h-[340px] w-[400px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-lg border border-border bg-popover text-popover-foreground shadow-lg"
    >
      <div className="flex items-center justify-between gap-2 border-b border-border bg-muted/40 px-3 py-2">
        <span className="truncate text-xs font-semibold text-foreground">
          {data?.title ?? target.slug}
        </span>
        <Link
          href={encodeNoteHref(target.slug) + (target.hash ? `#${target.hash}` : "")}
          onClick={(e) => {
            setTarget(null);
            if (e.altKey) {
              e.preventDefault();
              openSplitNote(target.slug);
              return;
            }
            if (
              onInternalLinkClick &&
              !e.metaKey &&
              !e.ctrlKey &&
              !e.shiftKey
            ) {
              e.preventDefault();
              onInternalLinkClick(target.slug);
            }
          }}
          aria-label="Open note"
          className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <ExternalLink className="size-3" />
          <span>Open</span>
        </Link>
      </div>

      <div ref={bodyRef} className="min-h-0 flex-1 overflow-y-auto px-3 py-2.5">
        {loading && (
          <div className="space-y-2 py-1">
            <div className="h-3 w-3/4 animate-pulse rounded bg-muted" />
            <div className="h-3 w-full animate-pulse rounded bg-muted" />
            <div className="h-3 w-5/6 animate-pulse rounded bg-muted" />
          </div>
        )}
        {error && (
          <p className="py-4 text-center text-xs text-muted-foreground">
            Unable to load preview
          </p>
        )}
        {data && (
          <div
            className="obsidian-prose text-sm"
            dangerouslySetInnerHTML={{ __html: data.html }}
          />
        )}
      </div>
    </div>,
    document.body
  );
}
