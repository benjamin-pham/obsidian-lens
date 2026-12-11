"use client";

import { FileText, Folder } from "lucide-react";
import type { MentionItem } from "@/lib/agent/mentions";
import { cn } from "cn";

export interface MentionPickerProps {
  items: MentionItem[];
  activeIndex: number;
  onPick: (item: MentionItem) => void;
  onHover: (index: number) => void;
}

/** Inline suggestion list; plain elements so the textarea keeps focus. */
export function MentionPicker({ items, activeIndex, onPick, onHover }: MentionPickerProps) {
  return (
    <div
      role="listbox"
      aria-label="Mention suggestions"
      className="absolute inset-x-0 bottom-full z-20 mb-1 max-h-48 overflow-y-auto rounded-lg border bg-popover p-1 text-xs text-popover-foreground shadow-md"
    >
      {items.map((item, i) => (
        <div
          key={`${item.kind}:${item.path}`}
          id={`mention-option-${i}`}
          role="option"
          aria-selected={i === activeIndex}
          className={cn(
            "flex cursor-pointer items-center gap-2 rounded-md px-2 py-1",
            i === activeIndex && "bg-accent text-accent-foreground",
          )}
          // mousedown (not click) keeps focus in the textarea.
          onMouseDown={(e) => {
            e.preventDefault();
            onPick(item);
          }}
          onMouseEnter={() => onHover(i)}
        >
          {item.kind === "directory" ? (
            <Folder className="size-3.5 shrink-0" />
          ) : (
            <FileText className="size-3.5 shrink-0" />
          )}
          <span className="shrink-0">{item.name}</span>
          <span className="min-w-0 truncate text-muted-foreground">{item.path}</span>
        </div>
      ))}
    </div>
  );
}
