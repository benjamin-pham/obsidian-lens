"use client";

import Link from "next/link";
import {
  Calendar,
  CheckSquare,
  ChevronRight,
  Hash,
  List,
  Tag,
  Type,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import type { NoteSummary } from "@/lib/obsidian/types";
import { encodeNoteHref } from "@/lib/obsidian/url";
import { useMounted } from "@/lib/use-mounted";
import { useWorkspaceStore } from "@/stores/workspace-store";
import { cn } from "cn";

export interface NotePropertiesProps {
  frontmatter: Record<string, unknown>;
  notes: NoteSummary[];
  onInternalLinkClick?: (slug: string) => void;
}

function isDateString(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(value.trim());
}

function renderPropertyIcon(key: string, value: unknown) {
  if (key.toLowerCase() === "tags" || key.toLowerCase() === "tag") {
    return <Tag className="size-3.5 shrink-0 text-muted-foreground" />;
  }
  if (typeof value === "boolean") {
    return <CheckSquare className="size-3.5 shrink-0 text-muted-foreground" />;
  }
  if (typeof value === "number") {
    return <Hash className="size-3.5 shrink-0 text-muted-foreground" />;
  }
  if (Array.isArray(value)) {
    return <List className="size-3.5 shrink-0 text-muted-foreground" />;
  }
  if (typeof value === "string" && isDateString(value)) {
    return <Calendar className="size-3.5 shrink-0 text-muted-foreground" />;
  }
  return <Type className="size-3.5 shrink-0 text-muted-foreground" />;
}

function resolveWikilinkInProperty(
  raw: string,
  notes: NoteSummary[]
): { slug: string; label: string } | null {
  const match = raw.trim().match(/^\[\[([^\]|]+)(?:\|([^\]]+))?\]\]$/);
  if (!match) return null;
  const target = match[1].split("#")[0].trim().toLowerCase();
  const label = (match[2] ?? match[1]).trim();
  const found = notes.find(
    (n) =>
      n.slug.toLowerCase() === target ||
      n.title.toLowerCase() === target ||
      n.slug.split("/").pop()?.toLowerCase() === target
  );
  return found ? { slug: found.slug, label } : null;
}

/**
 * Collapsible Obsidian-style YAML frontmatter Properties panel.
 */
export function NoteProperties({
  frontmatter,
  notes,
  onInternalLinkClick,
}: NotePropertiesProps) {
  const mounted = useMounted();
  const propertiesCollapsed = useWorkspaceStore((s) => s.propertiesCollapsed);
  const togglePropertiesCollapsed = useWorkspaceStore(
    (s) => s.togglePropertiesCollapsed
  );
  const openSearchWithQuery = useWorkspaceStore(
    (s) => s.openSearchWithQuery
  );
  const openSplitNote = useWorkspaceStore((s) => s.openSplitNote);

  const visibleEntries = Object.entries(frontmatter).filter(
    ([key, value]) => key !== "draft" && value !== undefined && value !== null
  );

  if (visibleEntries.length === 0) {
    return null;
  }

  const isOpen = mounted ? !propertiesCollapsed : true;

  const renderScalarValue = (val: unknown) => {
    if (typeof val === "boolean") {
      return (
        <label className="inline-flex items-center gap-1.5 text-xs text-foreground">
          <input
            type="checkbox"
            checked={val}
            readOnly
            className="size-3.5 rounded border-border accent-primary"
          />
          <span>{val ? "true" : "false"}</span>
        </label>
      );
    }

    const str = String(val);
    if (/^https?:\/\/\S+$/i.test(str.trim())) {
      return (
        <a
          href={str.trim()}
          target="_blank"
          rel="noopener noreferrer"
          className="break-all text-xs text-primary underline underline-offset-2"
        >
          {str.trim()}
        </a>
      );
    }

    const wiki = resolveWikilinkInProperty(str, notes);
    if (wiki) {
      return (
        <Link
          href={encodeNoteHref(wiki.slug)}
          onClick={(e) => {
            if (e.altKey && !wiki.slug.toLowerCase().endsWith(".canvas")) {
              e.preventDefault();
              openSplitNote(wiki.slug);
              return;
            }
            if (onInternalLinkClick && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
              e.preventDefault();
              onInternalLinkClick(wiki.slug);
            }
          }}
          className="text-xs text-primary underline underline-offset-2"
        >
          {wiki.label}
        </Link>
      );
    }

    return <span className="break-words text-xs text-foreground">{str}</span>;
  };

  return (
    <Collapsible
      open={isOpen}
      onOpenChange={togglePropertiesCollapsed}
      className="mt-4 rounded-lg border border-border bg-muted/20"
    >
      <CollapsibleTrigger
        render={
          <button
            type="button"
            className="flex w-full items-center gap-1.5 px-3 py-2 text-left text-xs font-semibold uppercase tracking-wider text-muted-foreground hover:text-foreground"
          />
        }
      >
        <ChevronRight
          className={cn(
            "size-3.5 transition-transform duration-150",
            isOpen && "rotate-90"
          )}
        />
        <span>Properties</span>
      </CollapsibleTrigger>
      <CollapsibleContent className="border-t border-border/60 px-3 py-2">
        <dl className="divide-y divide-border/40">
          {visibleEntries.map(([key, value]) => {
            const isTagField =
              key.toLowerCase() === "tags" || key.toLowerCase() === "tag";

            return (
              <div
                key={key}
                className="grid grid-cols-[120px_1fr] items-start gap-3 py-1.5 sm:grid-cols-[150px_1fr]"
              >
                <dt className="flex items-center gap-1.5 truncate text-xs font-medium text-muted-foreground">
                  {renderPropertyIcon(key, value)}
                  <span className="truncate">{key}</span>
                </dt>
                <dd className="min-w-0">
                  {isTagField ? (
                    <div className="flex flex-wrap gap-1">
                      {(Array.isArray(value)
                        ? value
                        : String(value).split(",")
                      )
                        .map((item) => String(item).trim().replace(/^#/, ""))
                        .filter(Boolean)
                        .map((tag) => (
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
                  ) : Array.isArray(value) ? (
                    <div className="flex flex-wrap gap-1">
                      {value.map((item, idx) => (
                        <span
                          key={idx}
                          className="inline-flex items-center rounded-md bg-muted px-2 py-0.5 text-xs text-foreground"
                        >
                          {renderScalarValue(item)}
                        </span>
                      ))}
                    </div>
                  ) : typeof value === "object" && value !== null ? (
                    <code className="text-xs text-muted-foreground">
                      {JSON.stringify(value)}
                    </code>
                  ) : (
                    renderScalarValue(value)
                  )}
                </dd>
              </div>
            );
          })}
        </dl>
      </CollapsibleContent>
    </Collapsible>
  );
}
