import type { ChildProcess } from "node:child_process";

/** Grace between SIGTERM and SIGKILL. */
export const KILL_GRACE_MS = 1500;

/**
 * The CLI processes of one run. The runner frees the run slot only after
 * `killAndWait()`, so cancel/timeout loops cannot pile up live CLI children.
 */
export interface ProcessTracker {
  /** Registers a spawned child. Tracked after `killAndWait()` started: killed at once. */
  track(child: ChildProcess): void;
  /** Registers a teardown to wait for when the child itself is not reachable (Codex SDK). */
  trackCleanup(p: Promise<unknown>): void;
  /** SIGTERM every live child, SIGKILL after `graceMs`; resolves once all have exited and cleanups settled. */
  killAndWait(graceMs?: number): Promise<void>;
}

const hasExited = (c: ChildProcess) => c.exitCode !== null || c.signalCode !== null;

export function createProcessTracker(): ProcessTracker {
  /** Live children, each with a promise that settles on exit (or spawn failure). */
  const live = new Map<ChildProcess, Promise<void>>();
  const cleanups = new Set<Promise<void>>();
  let killing = false;
  let grace = KILL_GRACE_MS;

  const terminate = (child: ChildProcess, exited: Promise<void>) => {
    if (hasExited(child)) return;
    try {
      child.kill("SIGTERM");
    } catch {}
    const timer = setTimeout(() => {
      if (!hasExited(child)) {
        try {
          child.kill("SIGKILL");
        } catch {}
      }
    }, grace);
    void exited.then(() => clearTimeout(timer));
  };

  return {
    track(child) {
      if (live.has(child) || hasExited(child)) return;
      const exited = new Promise<void>((resolve) => {
        child.once("exit", () => resolve());
        // A spawn failure (e.g. ENOENT) emits `error` and never `exit`.
        child.once("error", () => {
          if (child.pid === undefined || hasExited(child)) resolve();
        });
      }).then(() => void live.delete(child));
      live.set(child, exited);
      if (killing) terminate(child, exited);
    },
    trackCleanup(p) {
      const settled: Promise<void> = p.then(
        () => {},
        () => {}
      );
      cleanups.add(settled);
      void settled.then(() => cleanups.delete(settled));
    },
    async killAndWait(graceMs = KILL_GRACE_MS) {
      if (!killing) {
        killing = true;
        grace = graceMs;
        for (const [child, exited] of live) terminate(child, exited);
      }
      // Loop: a child or cleanup may be registered while we wait.
      while (live.size || cleanups.size) {
        await Promise.all([...live.values(), ...cleanups]);
      }
    },
  };
}
