import { describe, expect, it } from "vitest";
import { BusyError, RunRegistry } from "@/lib/agent/run-bus";
import { EventType, type AgUiEvent } from "@/lib/agent/ag-ui";

const ev = (n: number): AgUiEvent =>
  ({ type: EventType.CUSTOM, name: "n", value: n }) as AgUiEvent;

describe("RunRegistry", () => {
  it("create returns unique id and 32+ char random token; byToken finds it", () => {
    const r = new RunRegistry({ maxConcurrent: 5 });
    const a = r.create("demo");
    const b = r.create("demo");
    expect(a.id).not.toBe(b.id);
    expect(a.token.length).toBeGreaterThanOrEqual(32);
    expect(a.token).not.toBe(b.token);
    expect(r.byToken(a.token)).toBe(a);
  });
  it("shares conversation read-set with the ledger", () => {
    const seen = new Set(["a#b"]);
    expect(new RunRegistry().create("v", seen).ledger.seen).toBe(seen);
  });
  it("third concurrent create throws BusyError; finish frees a slot", () => {
    const r = new RunRegistry({ maxConcurrent: 2 });
    const a = r.create("v");
    r.create("v");
    expect(() => r.create("v")).toThrow(BusyError);
    r.finish(a.id);
    expect(() => r.create("v")).not.toThrow();
  });
  it("byToken returns undefined after finish", () => {
    const r = new RunRegistry();
    const a = r.create("v");
    r.finish(a.id);
    expect(r.byToken(a.token)).toBeUndefined();
  });
  it("events() yields emitted events in order and ends after close()", async () => {
    const r = new RunRegistry();
    const a = r.create("v");
    a.emit(ev(1));
    const out: AgUiEvent[] = [];
    const done = (async () => {
      for await (const e of a.events()) out.push(e);
    })();
    a.emit(ev(2));
    await new Promise((res) => setTimeout(res, 5));
    a.emit(ev(3));
    a.close();
    await done;
    expect(out.map((e) => (e as { value: number }).value)).toEqual([1, 2, 3]);
  });
  it("addTrail keeps strongest kind (opened>read>visited) and first order; returns null when unchanged", () => {
    const r = new RunRegistry();
    const a = r.create("v");
    expect(r.addTrail(a, "x", "visited")).toEqual({ slug: "x", kind: "visited", order: 0 });
    expect(r.addTrail(a, "y", "read")).toEqual({ slug: "y", kind: "read", order: 1 });
    expect(r.addTrail(a, "x", "opened")).toEqual({ slug: "x", kind: "opened", order: 0 });
    expect(r.addTrail(a, "x", "read")).toBeNull();
    expect(r.addTrail(a, "x", "opened")).toBeNull();
  });
});
