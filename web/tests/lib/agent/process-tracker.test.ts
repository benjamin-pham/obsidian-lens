import { spawn, type ChildProcess } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { createProcessTracker } from "@/lib/agent/process-tracker";

/** Stub CLI: ignores SIGTERM, stays alive, prints "ready" once the handler is installed. */
const IGNORE_TERM = `process.on("SIGTERM",()=>{});setInterval(()=>{},1e3);process.stdout.write("ready\\n");`;
/** Stub CLI with the default SIGTERM behaviour. */
const PLAIN = `setInterval(()=>{},1e3);process.stdout.write("ready\\n");`;

const spawned: ChildProcess[] = [];

function stub(script: string): Promise<ChildProcess> {
  const child = spawn(process.execPath, ["-e", script], { stdio: ["ignore", "pipe", "inherit"] });
  spawned.push(child);
  return new Promise((resolve, reject) => {
    child.once("error", reject);
    child.stdout!.once("data", () => resolve(child));
  });
}

const exited = (c: ChildProcess) => c.exitCode !== null || c.signalCode !== null;

afterEach(() => {
  for (const c of spawned.splice(0)) {
    if (!exited(c)) {
      try {
        c.kill("SIGKILL");
      } catch {}
    }
  }
});

describe("createProcessTracker", () => {
  it("killAndWait escalates to SIGKILL after graceMs and resolves once the child has exited", async () => {
    const child = await stub(IGNORE_TERM);
    const tracker = createProcessTracker();
    tracker.track(child);
    const t0 = Date.now();
    await tracker.killAndWait(200);
    const elapsed = Date.now() - t0;
    expect(child.exitCode !== null || child.signalCode === "SIGKILL").toBe(true);
    expect(child.signalCode).toBe("SIGKILL");
    expect(elapsed).toBeGreaterThanOrEqual(150);
    expect(elapsed).toBeLessThan(1500);
  });

  it("a child that honours SIGTERM ends without SIGKILL", async () => {
    const child = await stub(PLAIN);
    const tracker = createProcessTracker();
    tracker.track(child);
    await tracker.killAndWait(5000);
    expect(child.signalCode).toBe("SIGTERM");
  });

  it("resolves immediately for nothing tracked or an already-exited child", async () => {
    await createProcessTracker().killAndWait();
    const child = spawn(process.execPath, ["-e", ""], { stdio: "ignore" });
    spawned.push(child);
    await new Promise((r) => child.once("exit", r));
    const tracker = createProcessTracker();
    tracker.track(child);
    const t0 = Date.now();
    await tracker.killAndWait();
    expect(Date.now() - t0).toBeLessThan(500);
  });

  it("waits for tracked cleanup promises; a rejected one does not throw", async () => {
    const tracker = createProcessTracker();
    let done = false;
    tracker.trackCleanup(new Promise<void>((r) => setTimeout(() => ((done = true), r()), 100)));
    tracker.trackCleanup(Promise.reject(new Error("boom")));
    await tracker.killAndWait(50);
    expect(done).toBe(true);
  });

  it("a child tracked after killAndWait started is killed and waited for too", async () => {
    const tracker = createProcessTracker();
    let release!: () => void;
    tracker.trackCleanup(new Promise<void>((r) => (release = r)));
    const waiting = tracker.killAndWait(200);
    const child = await stub(IGNORE_TERM);
    tracker.track(child);
    release();
    await waiting;
    expect(exited(child)).toBe(true);
  });
});
