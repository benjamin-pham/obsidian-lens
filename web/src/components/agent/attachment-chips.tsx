"use client";

import { FileText, X } from "lucide-react";

export interface AttachmentChip {
  name: string;
  kind: "text" | "image";
  size: number;
  /** Object URL of an image thumbnail (composer only). */
  previewUrl?: string;
}

/** `512 B`, `1.5 KB`, `3.2 MB`. */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1).replace(/\.0$/, "")} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, "")} MB`;
}

/** Row of attachment chips: name, size, image thumbnail and (if `onRemove`) a × button. */
export function AttachmentChips({
  items,
  onRemove,
}: {
  items: AttachmentChip[];
  onRemove?: (index: number) => void;
}) {
  if (items.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-1">
      {items.map((item, i) => (
        <li
          key={`${i}-${item.name}`}
          className="flex max-w-48 min-w-0 items-center gap-1 rounded-md border border-input bg-muted/40 py-0.5 pr-0.5 pl-1 text-[11px]"
        >
          {item.previewUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- local object URL thumbnail
            <img src={item.previewUrl} alt={item.name} className="size-5 shrink-0 rounded-sm object-cover" />
          ) : (
            <FileText className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          )}
          <span className="min-w-0 truncate" title={item.name}>
            {item.name}
          </span>
          <span className="shrink-0 text-muted-foreground">{formatSize(item.size)}</span>
          {onRemove && (
            <button
              type="button"
              aria-label={`Remove ${item.name}`}
              className="shrink-0 rounded-sm p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
              onClick={() => onRemove(i)}
            >
              <X className="size-3" />
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}
