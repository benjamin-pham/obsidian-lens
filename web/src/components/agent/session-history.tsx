"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { History, Pencil, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover } from "@base-ui/react/popover";
import { ScrollArea } from "@/components/ui/scroll-area";
import { listSessions, sessionTitle, type SavedSession } from "@/lib/agent/chat-history";
import type { EngineInfo } from "@/lib/agent/engines";
import { getHistoryStorage, useAgentStore } from "@/stores/agent-store";
import { cn } from "cn";

const POPUP_CLASS =
  "z-50 w-72 origin-(--transform-origin) rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95";

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["year", 365 * 24 * 3600],
  ["month", 30 * 24 * 3600],
  ["week", 7 * 24 * 3600],
  ["day", 24 * 3600],
  ["hour", 3600],
  ["minute", 60],
];

function relativeTime(ts: number, now = Date.now()): string {
  const secs = Math.round((ts - now) / 1000);
  const fmt = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  for (const [unit, size] of UNITS) {
    if (Math.abs(secs) >= size) return fmt.format(Math.round(secs / size), unit);
  }
  return "just now";
}

export interface SessionHistoryProps {
  vault: string;
  engines: EngineInfo[];
  /** threadId of the open conversation. */
  currentId: string;
  disabled?: boolean;
  onOpen: (id: string) => void;
}

/**
 * `Chat history` header button: a popover listing this vault's saved sessions.
 * A row opens its session; hovering (or focusing) it shows rename and delete.
 */
export function SessionHistory({ vault, engines, currentId, disabled, onOpen }: SessionHistoryProps) {
  const historyRev = useAgentStore((s) => s.historyRev);
  const renameSession = useAgentStore((s) => s.renameSession);
  const deleteSession = useAgentStore((s) => s.deleteSession);
  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);

  const sessions = useMemo(
    () => (open ? listSessions(getHistoryStorage(), vault) : []),
    // historyRev: re-read after saves, renames and deletes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [open, vault, historyRev],
  );

  const engineLabel = (s: SavedSession) =>
    engines.find((e) => e.id === s.engine)?.label ?? s.engine ?? "";

  const onOpenChange = (next: boolean, details?: { reason?: string; cancel?: () => void }) => {
    // Escape while renaming only cancels the rename.
    if (!next && editingId && details?.reason === "escape-key") {
      details.cancel?.();
      return;
    }
    setOpen(next);
    if (!next) {
      setEditingId(null);
      setConfirmId(null);
    }
  };

  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      <Popover.Trigger
        render={
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label="Chat history"
            title="Chat history"
            disabled={disabled}
            className="text-muted-foreground"
          />
        }
      >
        <History />
      </Popover.Trigger>
      <Popover.Portal>
      <Popover.Positioner side="bottom" align="end" sideOffset={4} className="isolate z-50">
      <Popover.Popup aria-label="Chat history" className={POPUP_CLASS}>
        {sessions.length === 0 ? (
          <p className="px-2 py-3 text-center text-xs text-muted-foreground">No sessions yet</p>
        ) : (
          <ScrollArea className="max-h-80">
            <ul className="flex flex-col gap-0.5">
              {sessions.map((s) => {
                const title = sessionTitle(s);
                return (
                  <li key={s.id}>
                    {editingId === s.id ? (
                      <RenameInput
                        initial={title}
                        onSave={(name) => {
                          renameSession(s.id, name);
                          setEditingId(null);
                        }}
                        onCancel={() => setEditingId(null)}
                      />
                    ) : (
                      <SessionRow
                        title={title}
                        meta={`${relativeTime(s.updatedAt)} · ${engineLabel(s)}`}
                        active={s.id === currentId}
                        confirming={confirmId === s.id}
                        onOpen={() => {
                          setOpen(false);
                          setConfirmId(null);
                          onOpen(s.id);
                        }}
                        onRename={() => {
                          setConfirmId(null);
                          setEditingId(s.id);
                        }}
                        onDelete={() => {
                          if (confirmId === s.id) {
                            setConfirmId(null);
                            deleteSession(s.id);
                          } else {
                            setConfirmId(s.id);
                          }
                        }}
                      />
                    )}
                  </li>
                );
              })}
            </ul>
          </ScrollArea>
        )}
      </Popover.Popup>
      </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

interface SessionRowProps {
  title: string;
  meta: string;
  active: boolean;
  confirming: boolean;
  onOpen: () => void;
  onRename: () => void;
  onDelete: () => void;
}

function SessionRow({ title, meta, active, confirming, onOpen, onRename, onDelete }: SessionRowProps) {
  return (
    <div
      className={cn(
        "group relative flex items-center rounded-sm hover:bg-accent focus-within:bg-accent",
        active && "bg-muted",
      )}
    >
      <button
        type="button"
        aria-label={`Open session ${title}`}
        aria-current={active ? "true" : undefined}
        className="flex min-w-0 flex-1 flex-col items-start gap-0.5 rounded-sm px-2 py-1.5 pr-14 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        onClick={onOpen}
      >
        <span className="w-full truncate text-xs text-foreground">{title}</span>
        <span className="w-full truncate text-[11px] text-muted-foreground">{meta}</span>
      </button>
      <div
        className={cn(
          "absolute right-1 flex items-center gap-0.5 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100",
          confirming && "opacity-100",
        )}
      >
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          aria-label={`Rename session ${title}`}
          title="Rename"
          className="text-muted-foreground"
          onClick={onRename}
        >
          <Pencil />
        </Button>
        <Button
          type="button"
          size={confirming ? "xs" : "icon-xs"}
          variant={confirming ? "destructive" : "ghost"}
          aria-label={confirming ? `Confirm delete session ${title}` : `Delete session ${title}`}
          title={confirming ? "Click again to delete" : "Delete"}
          className={cn(!confirming && "text-muted-foreground hover:text-destructive")}
          onClick={onDelete}
        >
          {confirming ? "Delete?" : <Trash2 />}
        </Button>
      </div>
    </div>
  );
}

function RenameInput({
  initial,
  onSave,
  onCancel,
}: {
  initial: string;
  onSave: (name: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(initial);
  const done = useRef(false);
  const ref = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);

  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    if (save) onSave(value);
    else onCancel();
  };

  return (
    <input
      ref={ref}
      aria-label="Session name"
      value={value}
      maxLength={120}
      className="h-8 w-full rounded-sm border border-ring bg-background px-2 text-xs outline-none"
      onChange={(e) => setValue(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          finish(true);
        } else if (e.key === "Escape") {
          e.preventDefault();
          finish(false);
        }
      }}
      onBlur={() => finish(true)}
    />
  );
}
