"use client";

import { useEffect, useSyncExternalStore } from "react";
import type { GitRepoStatus } from "@/lib/git/types";

interface VaultStatusEntry {
  started: boolean;
  snapshot: GitRepoStatus;
}

const DEFAULT_STATUS: GitRepoStatus = { isGitRepo: false, hasCommits: false };

const entries = new Map<string, VaultStatusEntry>();
const listeners = new Set<() => void>();
let generation = 0;

function emit() {
  for (const l of listeners) l();
}

function parseGitRepoStatus(body: unknown): GitRepoStatus | null {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return null;
  }
  const record = body as Record<string, unknown>;
  if (
    typeof record.isGitRepo !== "boolean" ||
    typeof record.hasCommits !== "boolean"
  ) {
    return null;
  }
  const status: GitRepoStatus = {
    isGitRepo: record.isGitRepo,
    hasCommits: record.hasCommits,
  };
  if (typeof record.headSha === "string") {
    status.headSha = record.headSha;
  }
  if (typeof record.branch === "string") {
    status.branch = record.branch;
  }
  return status;
}

function updateSnapshot(vault: string, next: GitRepoStatus, runGen: number) {
  if (runGen !== generation) return;
  const current = entries.get(vault);
  if (current?.snapshot === next) return;
  entries.set(vault, { started: true, snapshot: next });
  emit();
}

async function load(vault: string, runGen: number): Promise<void> {
  try {
    const res = await fetch(
      `/api/v/${encodeURIComponent(vault)}/history/status`,
      { cache: "no-store" },
    );
    if (!res.ok) {
      updateSnapshot(vault, DEFAULT_STATUS, runGen);
      return;
    }
    const body: unknown = await res.json();
    updateSnapshot(vault, parseGitRepoStatus(body) ?? DEFAULT_STATUS, runGen);
  } catch {
    updateSnapshot(vault, DEFAULT_STATUS, runGen);
  }
}

/** Starts the per-vault status fetch once (no-op if already started for `vault`). */
function ensureLoaded(vault: string) {
  if (!vault) return;
  const existing = entries.get(vault);
  if (existing?.started) return;
  entries.set(vault, {
    started: true,
    snapshot: existing?.snapshot ?? DEFAULT_STATUS,
  });
  void load(vault, generation);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(vault: string): GitRepoStatus {
  if (!vault) return DEFAULT_STATUS;
  return entries.get(vault)?.snapshot ?? DEFAULT_STATUS;
}

const getServerSnapshot = () => DEFAULT_STATUS;

/**
 * Git repository status for `vault` from `/api/v/<vault>/history/status`.
 * Fetches once per vault per page load and caches results keyed by vault name.
 */
export function useGitHistoryStatus(vault: string): GitRepoStatus {
  const value = useSyncExternalStore(
    subscribe,
    () => getSnapshot(vault),
    getServerSnapshot,
  );
  useEffect(() => {
    ensureLoaded(vault);
  }, [vault]);
  return value;
}

/** Test helper: clears cached per-vault status so the next hook call fetches again. */
export function resetGitHistoryStatusForTests(): void {
  generation += 1;
  entries.clear();
  emit();
}
