"use client";

import { useVault } from "@/components/obsidian/vault-context";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { FileText, LayoutDashboard } from "lucide-react";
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
import { noteHref } from "@/lib/obsidian/url";
import { useWorkspaceStore } from "@/stores/workspace-store";

export interface QuickSwitcherProps {
  notes: NoteSummary[];
}

/**
 * Ctrl/Cmd + K command palette for fuzzy jumping to any note in the vault.
 */
export function QuickSwitcher({ notes }: QuickSwitcherProps) {
  const vault = useVault();
  const router = useRouter();
  const commandOpen = useWorkspaceStore((s) => s.commandOpen);
  const commandInitialQuery = useWorkspaceStore((s) => s.commandInitialQuery);
  const setCommandOpen = useWorkspaceStore((s) => s.setCommandOpen);
  const [draft, setDraft] = useState<{ open: boolean; seed: string; text: string } | null>(
    null
  );

  const search =
    draft && draft.open === commandOpen && draft.seed === commandInitialQuery
      ? draft.text
      : commandOpen
        ? commandInitialQuery
        : "";

  const setSearch = (text: string) => {
    setDraft({ open: commandOpen, seed: commandInitialQuery, text });
  };

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        const nextOpen = !useWorkspaceStore.getState().commandOpen;
        if (!nextOpen) {
          setDraft(null);
        }
        setCommandOpen(nextOpen);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [setCommandOpen]);

  const handleOpenChange = (open: boolean) => {
    if (!open) {
      setDraft(null);
    }
    setCommandOpen(open);
  };

  const handleSelect = (slug: string) => {
    setDraft(null);
    setCommandOpen(false);
    router.push(noteHref(vault, slug));
  };

  return (
    <CommandDialog
      open={commandOpen}
      onOpenChange={handleOpenChange}
      title="Quick Switcher"
      description="Search notes by title, alias, or tag"
      className="sm:max-w-2xl"
    >
      <Command>
        <CommandInput
          placeholder="Jump to note..."
          value={search}
          onValueChange={setSearch}
        />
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
                ...note.tags.map((tag) => `#${tag}`),
              ]
                .filter(Boolean)
                .join(" ");

              return (
                <CommandItem
                  key={note.slug}
                  value={searchValue}
                  onSelect={() => handleSelect(note.slug)}
                >
                  {note.kind === "canvas" ? (
                    <LayoutDashboard className="size-4 shrink-0 text-muted-foreground" />
                  ) : (
                    <FileText className="size-4 shrink-0 text-muted-foreground" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate font-medium">{note.title}</span>
                      {note.kind === "canvas" && (
                        <span className="rounded bg-muted px-1 py-0.5 text-[10px] text-muted-foreground">
                          Canvas
                        </span>
                      )}
                    </div>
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
