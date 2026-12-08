"use client";

import { useEffect } from "react";
import {
  useWorkspaceStore,
  type ActiveNoteContext,
} from "@/stores/workspace-store";

export interface ActiveNoteSyncProps extends ActiveNoteContext {
  isHome?: boolean;
}

/**
 * Syncs per-note Server Component data into the persistent WorkspaceShell store
 * and registers non-empty note slugs in the workspace tab bar.
 */
export function ActiveNoteSync({
  currentNote,
  headings,
  backlinks,
  unlinkedMentions,
  outgoingLinks,
  isHome = false,
}: ActiveNoteSyncProps) {
  const setActiveNoteContext = useWorkspaceStore((s) => s.setActiveNoteContext);
  const syncActiveNote = useWorkspaceStore((s) => s.syncActiveNote);

  useEffect(() => {
    setActiveNoteContext({
      currentNote,
      headings,
      backlinks,
      unlinkedMentions,
      outgoingLinks,
    });
    const shouldSkipHomeAutoOpen =
      isHome && useWorkspaceStore.getState().isEmptyWorkspace;
    if (currentNote?.slug && !shouldSkipHomeAutoOpen) {
      syncActiveNote(currentNote.slug, currentNote.title);
    }
  }, [
    backlinks,
    currentNote,
    headings,
    isHome,
    outgoingLinks,
    setActiveNoteContext,
    syncActiveNote,
    unlinkedMentions,
  ]);

  return null;
}
