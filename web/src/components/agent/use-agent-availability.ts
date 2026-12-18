"use client";

import { useEffect, useSyncExternalStore } from "react";
import { isEngineId, type EngineInfo } from "@/lib/agent/engine-types";

export interface AgentAvailability {
  /** False until `/api/agent/engines` answered 200 (404 or a failure keeps it false). */
  enabled: boolean;
  engines: EngineInfo[];
}

const DISABLED: AgentAvailability = { enabled: false, engines: [] };

let snapshot: AgentAvailability = DISABLED;
let started = false;
const listeners = new Set<() => void>();

function emit(next: AgentAvailability) {
  snapshot = next;
  for (const l of listeners) l();
}

function isEngineInfo(v: unknown): v is EngineInfo {
  if (typeof v !== "object" || v === null) return false;
  const e = v as Record<string, unknown>;
  return (
    isEngineId(e.id) &&
    typeof e.label === "string" &&
    typeof e.available === "boolean" &&
    (e.supportsImages === undefined || typeof e.supportsImages === "boolean") &&
    Array.isArray(e.models)
  );
}

async function load(): Promise<void> {
  try {
    const res = await fetch("/api/agent/engines", { cache: "no-store" });
    if (!res.ok) {
      emit(DISABLED);
      return;
    }
    const body: unknown = await res.json();
    const raw =
      typeof body === "object" && body !== null
        ? (body as { engines?: unknown }).engines
        : undefined;
    const engines = Array.isArray(raw) ? raw.filter(isEngineInfo) : [];
    emit({ enabled: true, engines });
  } catch {
    emit(DISABLED);
  }
}

/** Starts the one-time engines fetch (no-op after the first call). */
function ensureLoaded() {
  if (started) return;
  started = true;
  void load();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const getSnapshot = () => snapshot;
const getServerSnapshot = () => DISABLED;

/**
 * Whether the vault agent feature is on, and which engines the server offers.
 * Fetches `/api/agent/engines` once per page load; shared by every caller.
 */
export function useAgentAvailability(): AgentAvailability {
  const value = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  useEffect(() => {
    ensureLoaded();
  }, []);
  return value;
}

/** Test helper: forget the cached result so the next hook call fetches again. */
export function resetAgentAvailabilityForTests() {
  started = false;
  snapshot = DISABLED;
  for (const l of listeners) l();
}
