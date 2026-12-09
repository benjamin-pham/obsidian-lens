"use client";

import { useVault } from "@/components/obsidian/vault-context";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ExternalLink } from "lucide-react";
import { fetchNotePreview } from "@/lib/obsidian/note-preview-cache";
import type { NoteApiResponse } from "@/lib/obsidian/types";

export interface GraphNodePreviewProps {
  slug: string;
  anchor: { x: number; y: number };
  portalContainer?: Element | null;
  onPointerEnterPopover?: () => void;
  onPointerLeavePopover?: () => void;
  onNavigate: (slug: string) => void;
  onClose: () => void;
}

const POPOVER_WIDTH = 360;
const POPOVER_HEIGHT = 280;

function clampPosition(anchor: { x: number; y: number }): {
  top: number;
  left: number;
} {
  if (typeof window === "undefined") {
    return { top: anchor.y + 12, left: anchor.x + 12 };
  }
  const margin = 12;
  const maxWidth = Math.min(POPOVER_WIDTH, window.innerWidth - 24);
  let left = anchor.x + 14;
  if (left + maxWidth > window.innerWidth - margin) {
    left = Math.max(margin, anchor.x - maxWidth - 14);
  }
  let top = anchor.y + 14;
  if (top + POPOVER_HEIGHT > window.innerHeight - margin) {
    top = Math.max(margin, window.innerHeight - POPOVER_HEIGHT - margin);
  }
  return { top, left };
}

/**
 * Ctrl/Cmd + Hover page preview popover for graph note nodes.
 */
export function GraphNodePreview({
  slug,
  anchor,
  portalContainer,
  onPointerEnterPopover,
  onPointerLeavePopover,
  onNavigate,
  onClose,
}: GraphNodePreviewProps) {
  const vault = useVault();
  const [state, setState] = useState<{
    slug: string;
    data?: NoteApiResponse;
    error?: boolean;
  } | null>(null);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    fetchNotePreview(vault, slug, controller.signal)
      .then((data) => {
        if (active) setState({ slug, data });
      })
      .catch(() => {
        if (active && !controller.signal.aborted) {
          setState({ slug, error: true });
        }
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [vault, slug]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  if (typeof document === "undefined") return null;

  const pos = clampPosition(anchor);
  const loading = state?.slug !== slug;
  const data = state?.slug === slug ? state.data : undefined;
  const error = Boolean(state?.slug === slug && state.error);

  return createPortal(
    <div
      role="dialog"
      aria-label={`Preview of ${data?.title ?? slug}`}
      onMouseEnter={onPointerEnterPopover}
      onMouseLeave={onPointerLeavePopover}
      style={{ top: pos.top, left: pos.left, width: POPOVER_WIDTH, maxHeight: POPOVER_HEIGHT }}
      className="fixed z-50 flex flex-col overflow-hidden rounded-lg border border-border bg-popover text-popover-foreground shadow-xl"
    >
      <div className="flex items-center justify-between border-b border-border bg-muted/40 px-3 py-1.5 text-xs">
        <span className="truncate font-semibold">{data?.title ?? slug}</span>
        <button
          type="button"
          onClick={() => onNavigate(slug)}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <span>Open</span>
          <ExternalLink className="size-3" />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-3 text-xs">
        {loading && (
          <div className="text-muted-foreground">Loading preview...</div>
        )}
        {error && (
          <div className="text-destructive">Unable to load note preview.</div>
        )}
        {data && (
          <div
            className="obsidian-prose vault-content prose prose-sm dark:prose-invert max-w-none text-xs"
            dangerouslySetInnerHTML={{ __html: data.html }}
          />
        )}
      </div>
    </div>,
    portalContainer ?? document.body
  );
}
