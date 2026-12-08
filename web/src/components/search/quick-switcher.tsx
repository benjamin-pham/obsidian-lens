"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { FileText } from "lucide-react";
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import type { NoteSummary } from "@/lib/obsidian/types";
import { encodeNoteHref } from "@/lib/obsidian/url";
import { useWorkspaceStore } from "@/stores/workspace-store";

export interface QuickSwitcherProps {
  notes: NoteSummary[];
}

/**
 * Ctrl/Cmd + K command palette for fuzzy jumping to any note in the vault.
 */
export function QuickSwitcher({ notes }: QuickSwitcherProps) {
  const router = useRouter();
  const commandOpen = useWorkspaceStore((s) => s.commandOpen);
  const setCommandOpen = useWorkspaceStore((s) => s.setCommandOpen);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setCommandOpen(!useWorkspaceStore.getState().commandOpen);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [setCommandOpen]);

  const handleSelect = (slug: string) => {
    setCommandOpen(false);
    router.push(encodeNoteHref(slug));
  };

  return (
    <CommandDialog
      open={commandOpen}
      onOpenChange={setCommandOpen}
      title="Quick Switcher"
      description="Search notes by title, alias, or tag"
    >
      <Command>
        <CommandInput placeholder="Jump to note..." />
        <CommandList>
          <CommandEmpty>No matching notes found.</CommandEmpty>
          <CommandGroup heading="Notes">
            {notes.map((note) => {
              const searchValue = [
                note.title,
                note.slug,
                note.excerpt,
                ...note.aliases,
                ...note.tags,
              ]
                .filter(Boolean)
                .join(" ");

              return (
                <CommandItem
                  key={note.slug}
                  value={searchValue}
                  onSelect={() => handleSelect(note.slug)}
                >
                  <FileText className="size-4 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{note.title}</div>
                    {note.excerpt && (
                      <div className="truncate text-xs text-muted-foreground">
                        {note.excerpt}
                      </div>
                    )}
                  </div>
                </CommandItem>
              );
            })}
          </CommandGroup>
        </CommandList>
      </Command>
    </CommandDialog>
  );
}
