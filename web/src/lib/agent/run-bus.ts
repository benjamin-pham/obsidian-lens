import { randomBytes, randomUUID } from "node:crypto";
import { LIMITS } from "@/lib/agent/config";
import type { AgUiEvent, RunStats, TrailKind, TrailStep } from "@/lib/agent/ag-ui";
import { createLedger, type ReadLedger } from "@/lib/agent/vault-tools";

export class BusyError extends Error {
  constructor(message = "Too many concurrent runs") {
    super(message);
    this.name = "BusyError";
  }
}

export interface Run {
  id: string;
  vault: string;
  token: string;
  ledger: ReadLedger;
  trail: Map<string, TrailStep>;
  stats: RunStats;
  abort: AbortController;
  emit(e: AgUiEvent): void;
  events(): AsyncIterable<AgUiEvent>;
  close(): void;
}

const RANK: Record<TrailKind, number> = { visited: 0, read: 1, opened: 2 };

function makeRun(vault: string, seen?: Set<string>): Run {
  const queue: AgUiEvent[] = [];
  let closed = false;
  let wake: (() => void) | null = null;
  const notify = () => {
    const w = wake;
    wake = null;
    w?.();
  };
  const run: Run = {
    id: randomUUID(),
    vault,
    token: randomBytes(24).toString("base64url"),
    ledger: createLedger(seen),
    trail: new Map(),
    stats: { toolCalls: 0, charsRead: 0 },
    abort: new AbortController(),
    emit(e) {
      if (closed) return;
      queue.push(e);
      notify();
    },
    async *events() {
      for (;;) {
        while (queue.length) yield queue.shift()!;
        if (closed) return;
        await new Promise<void>((r) => {
          wake = r;
        });
      }
    },
    close() {
      closed = true;
      notify();
    },
  };
  return run;
}

export class RunRegistry {
  private max: number;
  private runs = new Map<string, Run>();
  private tokens = new Map<string, Run>();

  constructor(opts?: { maxConcurrent?: number }) {
    this.max = opts?.maxConcurrent ?? LIMITS.maxConcurrentRuns;
  }

  create(vault: string, conversationSeen?: Set<string>): Run {
    if (this.runs.size >= this.max) throw new BusyError();
    const run = makeRun(vault, conversationSeen);
    this.runs.set(run.id, run);
    this.tokens.set(run.token, run);
    return run;
  }

  byToken(token: string): Run | undefined {
    return this.tokens.get(token);
  }

  finish(id: string): void {
    const run = this.runs.get(id);
    if (!run) return;
    this.runs.delete(id);
    this.tokens.delete(run.token);
    run.close();
  }

  addTrail(run: Run, slug: string, kind: TrailKind): TrailStep | null {
    const cur = run.trail.get(slug);
    if (!cur) {
      const step: TrailStep = { slug, kind, order: run.trail.size };
      run.trail.set(slug, step);
      return step;
    }
    if (RANK[kind] <= RANK[cur.kind]) return null;
    const step: TrailStep = { slug, kind, order: cur.order };
    run.trail.set(slug, step);
    return step;
  }
}

const g = globalThis as unknown as { __vaultAgentRunRegistry?: RunRegistry };
export const runRegistry: RunRegistry = (g.__vaultAgentRunRegistry ??= new RunRegistry());
