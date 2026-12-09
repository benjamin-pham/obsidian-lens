import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VaultIndex } from "@/lib/obsidian/types";
import { buildVaultIndex } from "@/lib/obsidian/vault";
import { snapshotForGolden } from "./fixtures/golden-snapshot";
import {
  createVaultIndexService,
  type VaultIndexService,
  type VaultIndexServiceOptions,
} from "@/lib/obsidian/vault-service";

const WAIT = { timeout: 3000, interval: 10 };

type WatchListener = (event: string, filename: string | Buffer | null) => void;

function json(index: VaultIndex): unknown {
  return JSON.parse(JSON.stringify(index));
}

/** Awaits in-flight service work, capped so a test-held gate cannot hang the hook. */
async function settle(svcs: VaultIndexService[]): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([
    Promise.all(svcs.map((s) => s.whenIdle())),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, 2000);
    }),
  ]);
  clearTimeout(timer);
}

function write(root: string, rel: string, content: string): void {
  const full = path.join(root, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
}

function isRecursive(opts: unknown): boolean {
  return typeof opts === "object" && opts !== null && (opts as { recursive?: boolean }).recursive === true;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Minimal stand-in for fs.FSWatcher, driven by the test. */
class FakeWatcher extends EventEmitter {
  closed = false;
  close = vi.fn(() => {
    if (this.closed) return;
    this.closed = true;
    this.emit("close");
  });
  unref = vi.fn(() => this);
  ref = vi.fn(() => this);
}

describe("VaultIndexService watcher", () => {
  let dir: string;
  let root: string;
  const services: VaultIndexService[] = [];

  function make(opts: Partial<VaultIndexServiceOptions> = {}): VaultIndexService {
    const svc = createVaultIndexService({
      root,
      watch: true,
      reconcileIntervalMs: 60_000,
      ...opts,
    });
    services.push(svc);
    return svc;
  }

  /** Replaces fs.watch with fake watchers; `listeners[i]` belongs to `watchers[i]`. */
  function fakeWatch() {
    const watchers: FakeWatcher[] = [];
    const listeners: WatchListener[] = [];
    const spy = vi.spyOn(fs, "watch").mockImplementation(((
      _root: string,
      _opts: unknown,
      listener: WatchListener
    ) => {
      const w = new FakeWatcher();
      watchers.push(w);
      listeners.push(listener);
      return w;
    }) as unknown as typeof fs.watch);
    return { spy, watchers, listeners };
  }

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "vault-watch-"));
    root = path.join(dir, "vault");
    fs.mkdirSync(root);
  });

  afterEach(async () => {
    // Stop and drain every service before the next test can install spies or
    // reuse paths, so work from a failed/timed-out test cannot leak into it.
    const closing = services.splice(0);
    for (const svc of closing) svc.close();
    vi.useRealTimers();
    await settle(closing);
    vi.restoreAllMocks();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("edit visible after save", async () => {
    write(root, "a.md", "---\ntitle: First\n---\nbody");
    const svc = make();
    expect((await svc.getVaultIndex()).notesBySlug.a.title).toBe("First");

    write(root, "a.md", "---\ntitle: Second title\n---\nbody");
    await vi.waitFor(async () => {
      expect((await svc.getVaultIndex()).notesBySlug.a.title).toBe("Second title");
    }, { timeout: 2000, interval: 10 });
  });

  it("a frontmatter-only edit (same body) publishes the new title", async () => {
    write(root, "a.md", "---\ntitle: First\n---\nbody");
    const svc = make({ watch: false });
    await svc.getVaultIndex();
    const before = svc.version;
    write(root, "a.md", "---\ntitle: Second title\ntags: [x]\n---\nbody");
    svc.markDirty(["a.md"]);
    const note = (await svc.getVaultIndex()).notesBySlug.a;
    expect(note.title).toBe("Second title");
    expect(note.tags).toEqual(["x"]);
    expect(svc.version).toBe(before + 1);
  });

  it("a frontmatter edit between values JSON cannot tell apart (.inf -> .nan) is published", async () => {
    write(root, "a.md", "---\nscore: .inf\n---\nbody");
    const svc = make({ watch: false });
    expect((await svc.getVaultIndex()).notesBySlug.a.frontmatter.score).toBe(Infinity);
    const before = svc.version;
    write(root, "a.md", "---\nscore: .nan\n---\nbody");
    svc.markDirty(["a.md"]);
    expect((await svc.getVaultIndex()).notesBySlug.a.frontmatter.score).toBeNaN();
    expect(svc.version).toBe(before + 1);
  });

  it("whenIdle() flushes a pending watcher debounce and waits for that refresh", async () => {
    write(root, "a.md", "a1");
    const { listeners } = fakeWatch();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const svc = make();
    await svc.getVaultIndex();
    const before = svc.version;

    write(root, "a.md", "a2 longer");
    listeners[0]("change", "a.md");
    // Fake timers are never advanced: the debounce only fires if whenIdle flushes it.
    await svc.whenIdle();
    expect(vi.getTimerCount()).toBe(0);
    expect(svc.version).toBe(before + 1);
  });

  it("same-size same-mtime edit via watcher", async () => {
    write(root, "s.md", "AAAA content");
    const file = path.join(root, "s.md");
    // Whole-second timestamp so utimesSync can restore it exactly.
    const stamp = new Date("2024-01-01T00:00:00Z");
    fs.utimesSync(file, stamp, stamp);
    const old = fs.statSync(file);
    const svc = make();
    expect((await svc.getVaultIndex()).notesBySlug.s.rawContent).toBe("AAAA content");

    fs.writeFileSync(file, "BBBB content");
    fs.utimesSync(file, stamp, stamp);
    const now = fs.statSync(file);
    expect(now.size).toBe(old.size);
    expect(now.mtimeMs).toBe(old.mtimeMs);

    await vi.waitFor(async () => {
      expect((await svc.getVaultIndex()).notesBySlug.s.rawContent).toBe("BBBB content");
    }, WAIT);
  });

  it("dot paths ignored", async () => {
    write(root, "a.md", "# A");
    const svc = make();
    await svc.getVaultIndex();
    const before = svc.version;

    write(root, ".obsidian/workspace.json", '{"x":1}');
    write(root, ".obsidian/plugin-note.md", "# hidden");
    write(root, ".hidden.md", "# hidden too");
    await sleep(300);
    const index = await svc.getVaultIndex();
    expect(svc.version).toBe(before);
    expect(Object.keys(index.notesBySlug)).toEqual(["a"]);

    // Positive control: the watcher is alive.
    write(root, "b.md", "# B");
    await vi.waitFor(async () => {
      expect(Object.keys((await svc.getVaultIndex()).notesBySlug).sort()).toEqual(["a", "b"]);
    }, WAIT);
  });

  it("watch failure falls back to reconciliation and warns once", async () => {
    write(root, "a.md", "old");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const watchSpy = vi.spyOn(fs, "watch").mockImplementation(() => {
      throw new Error("inotify limit reached");
    });
    const svc = make({ reconcileIntervalMs: 0 });
    expect((await svc.getVaultIndex()).notesBySlug.a.rawContent).toBe("old");

    write(root, "a.md", "new and longer");
    await vi.waitFor(async () => {
      expect((await svc.getVaultIndex()).notesBySlug.a.rawContent).toBe("new and longer");
    }, WAIT);

    // At least one retry (after 1 s) happened, still exactly one warning.
    await vi.waitFor(() => expect(watchSpy.mock.calls.length).toBeGreaterThanOrEqual(2), WAIT);
    const watchWarnings = warn.mock.calls.filter((c) => String(c[0]).includes("watch"));
    expect(watchWarnings).toHaveLength(1);
  }, 15_000);

  it("directory rename seen by the watcher converges to a fresh build", async () => {
    for (let i = 0; i < 10; i++) write(root, `docs/note${i}.md`, `# Note ${i}\n[[top]]`);
    write(root, "top.md", "# Top\n[[docs/note1]]");
    const svc = make();
    expect(Object.keys((await svc.getVaultIndex()).notesBySlug)).toHaveLength(11);

    fs.renameSync(path.join(root, "docs"), path.join(root, "guides"));
    await vi.waitFor(async () => {
      const index = await svc.getVaultIndex();
      expect(json(index)).toEqual(json(await buildVaultIndex(root)));
    }, WAIT);
    const slugs = Object.keys((await svc.getVaultIndex()).notesBySlug);
    expect(slugs.filter((s) => s.startsWith("docs/"))).toEqual([]);
    for (let i = 0; i < 10; i++) expect(slugs).toContain(`guides/note${i}`);
  });

  it("invariant with the real watcher: add, edit, delete, rename and folder steps converge to a fresh build", async () => {
    write(root, "a.md", "---\ntitle: Alpha\naliases: [First]\n---\n# A\n[[b]] mentions Beta");
    write(root, "b.md", "# B\n[[a]] and First");
    // Reconciliation is off (60 s interval): only the watcher sees the steps.
    const svc = make();
    const golden = (index: VaultIndex) => JSON.stringify(snapshotForGolden(index));
    expect(golden(await svc.getVaultIndex())).toBe(golden(await buildVaultIndex(root)));

    const steps: Array<[string, () => void]> = [
      ["add", () => write(root, "c.md", "---\ntitle: Gamma\ntags: [x/y]\n---\nlinks [[a]] and [[b]], Alpha")],
      ["edit", () => write(root, "a.md", "---\ntitle: Alpha\n---\n# A edited\n[[c]] Gamma and more text")],
      ["delete", () => fs.rmSync(path.join(root, "b.md"))],
      ["rename", () => fs.renameSync(path.join(root, "c.md"), path.join(root, "renamed.md"))],
      [
        "folder create",
        () => {
          write(root, "folder/x.md", "# X\n[[renamed]]");
          write(root, "folder/sub/y.md", "# Y\n[[x]] Alpha");
          write(root, "folder/img.png", "png");
        },
      ],
      ["folder rename", () => fs.renameSync(path.join(root, "folder"), path.join(root, "moved"))],
      ["edit in renamed folder", () => write(root, "moved/sub/y.md", "# Y2\n[[renamed]]")],
      ["folder delete", () => fs.rmSync(path.join(root, "moved"), { recursive: true })],
    ];
    for (const [name, step] of steps) {
      const before = golden(await svc.getVaultIndex());
      step();
      const expected = golden(await buildVaultIndex(root));
      expect(expected, name).not.toBe(before); // the step really changes the vault
      await vi.waitFor(async () => {
        await svc.whenIdle();
        expect(golden(await svc.getVaultIndex()), name).toBe(expected);
      }, WAIT);
    }
  });

  it("the real FSWatcher is unref'd so it cannot keep the process alive", async () => {
    const realWatch = fs.watch;
    const created: fs.FSWatcher[] = [];
    vi.spyOn(fs, "watch").mockImplementation(((...args: Parameters<typeof fs.watch>) => {
      const w = realWatch(...args);
      // Node's Linux recursive watcher calls fs.watch per directory internally;
      // only the service's own recursive watcher is of interest here.
      if (isRecursive(args[1])) {
        vi.spyOn(w, "unref");
        created.push(w);
      }
      return w;
    }) as typeof fs.watch);
    make();
    expect(created).toHaveLength(1);
    expect(created[0].unref).toHaveBeenCalled();
  });

  it("every timer (debounce, restart) is unref'd", async () => {
    write(root, "a.md", "x");
    const { listeners, watchers } = fakeWatch();
    const realSetTimeout = globalThis.setTimeout;
    const timers: { delay: number; timer: NodeJS.Timeout }[] = [];
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((
      fn: () => void,
      delay?: number
    ) => {
      const timer = realSetTimeout(fn, delay);
      vi.spyOn(timer, "unref");
      timers.push({ delay: delay ?? 0, timer });
      return timer;
    }) as unknown as typeof setTimeout);
    const svc = make();
    await svc.getVaultIndex();

    listeners[0]("change", "a.md"); // debounce timer
    watchers[0].emit("error", new Error("EMFILE")); // restart timer
    const own = timers.filter((t) => t.delay === 100 || t.delay >= 1000);
    expect(own.map((t) => t.delay).sort((a, b) => a - b)).toEqual([100, 1000]);
    for (const t of own) expect(t.timer.unref).toHaveBeenCalled();
  });

  it("getVaultIndex() flushes a pending debounce instead of waiting it out", async () => {
    write(root, "a.md", "v1");
    const { listeners } = fakeWatch();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const svc = make();
    expect((await svc.getVaultIndex()).notesBySlug.a.rawContent).toBe("v1");

    write(root, "a.md", "v2");
    listeners[0]("change", "a.md");
    // Fake timers are never advanced: if this waited for the 100 ms debounce it would hang.
    expect((await svc.getVaultIndex()).notesBySlug.a.rawContent).toBe("v2");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("debounce batches events into one refresh after 100 ms", async () => {
    write(root, "a.md", "a1");
    write(root, "b.md", "b1");
    const { listeners } = fakeWatch();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const svc = make();
    await svc.getVaultIndex();
    const before = svc.version;

    write(root, "a.md", "a2");
    write(root, "b.md", "b2");
    listeners[0]("change", "a.md");
    vi.advanceTimersByTime(50);
    listeners[0]("change", "b.md");
    vi.advanceTimersByTime(49);
    expect(svc.version).toBe(before);
    vi.advanceTimersByTime(1);
    vi.useRealTimers();
    await vi.waitFor(() => expect(svc.version).toBe(before + 1), WAIT);
    const index = await svc.getVaultIndex();
    expect(index.notesBySlug.a.rawContent).toBe("a2");
    expect(index.notesBySlug.b.rawContent).toBe("b2");
    expect(svc.version).toBe(before + 1);
  });

  it("maps Buffer, NFD, trailing-slash and null filenames", async () => {
    const nfc = "Tiếng Việt";
    const nfdName = `${nfc}.md`.normalize("NFD");
    fs.writeFileSync(path.join(root, nfdName), "first");
    write(root, "docs/x.md", "x1");
    write(root, "top.md", "t1");
    const { listeners } = fakeWatch();
    const svc = make();
    expect((await svc.getVaultIndex()).notesBySlug[nfc]?.rawContent).toBe("first");

    fs.writeFileSync(path.join(root, nfdName), "second");
    listeners[0]("change", Buffer.from(nfdName));
    let index = await svc.getVaultIndex();
    expect(index.notesBySlug[nfc]?.rawContent).toBe("second");
    expect(Object.values(index.notesBySlug).filter((n) => n.slug === nfc)).toHaveLength(1);

    fs.rmSync(path.join(root, "docs"), { recursive: true });
    write(root, "guides/y.md", "y1");
    listeners[0]("rename", "docs/");
    listeners[0]("rename", "guides/");
    index = await svc.getVaultIndex();
    expect(Object.keys(index.notesBySlug).sort()).toEqual(["guides/y", nfc, "top"].sort());

    write(root, "top.md", "t2 longer");
    listeners[0]("rename", null);
    // A null name is a full rescan: requests do not wait for it (spec 4.3).
    await svc.whenIdle();
    index = await svc.getVaultIndex();
    expect(index.notesBySlug.top.rawContent).toBe("t2 longer");
    expect(json(index)).toEqual(json(await buildVaultIndex(root)));
  });

  it("an empty or dot-segment filename never touches the index unexpectedly", async () => {
    write(root, "a.md", "a1");
    const { listeners } = fakeWatch();
    const svc = make();
    await svc.getVaultIndex();

    // Different size: a full diff (unlike a named path) relies on stat equality.
    write(root, "a.md", "a2 longer");
    listeners[0]("change", ".obsidian/workspace.json");
    listeners[0]("change", "docs/.trash/a.md");
    listeners[0]("change", "../a.md");
    expect((await svc.getVaultIndex()).notesBySlug.a.rawContent).toBe("a1");

    listeners[0]("change", ""); // empty => full diff, not awaited by requests (spec 4.3)
    await svc.whenIdle();
    expect((await svc.getVaultIndex()).notesBySlug.a.rawContent).toBe("a2 longer");
  });

  it("watcher error: full diff, old watcher closed, re-created after 1 s", async () => {
    write(root, "a.md", "a1");
    const { spy, watchers } = fakeWatch();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const svc = make();
    await svc.getVaultIndex();

    write(root, "a.md", "a2 changed while the watcher was down");
    watchers[0].emit("error", new Error("EMFILE"));
    expect(watchers[0].close).toHaveBeenCalled();
    // markDirty("all") already started a full rescan; requests do not wait
    // for it (spec 4.3), once it is done the next read sees the change.
    await svc.whenIdle();
    expect((await svc.getVaultIndex()).notesBySlug.a.rawContent).toBe(
      "a2 changed while the watcher was down"
    );

    expect(spy).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(999);
    expect(spy).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(spy).toHaveBeenCalledTimes(2);
    expect(watchers[1].unref).toHaveBeenCalled();

    // A "close" event (not caused by us) is handled the same way. The watcher
    // died right after starting, so the backoff was not reset: 2 s now.
    watchers[1].emit("close");
    vi.advanceTimersByTime(1999);
    expect(spy).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(1);
    expect(spy).toHaveBeenCalledTimes(3);
  });

  /** Fake timers plus a matching injectable clock for the service. */
  function fakeClock() {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let t = 1_000_000;
    return {
      now: () => t,
      tick(ms: number) {
        t += ms;
        vi.advanceTimersByTime(ms);
      },
    };
  }

  it("a watcher that errors right after every start backs off 1 s, 2 s, 4 s (no 1 s loop)", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { spy, watchers } = fakeWatch();
    const clock = fakeClock();
    make({ now: clock.now });
    expect(spy).toHaveBeenCalledTimes(1);

    let calls = 1;
    for (const delay of [1000, 2000, 4000, 8000]) {
      watchers[calls - 1].emit("error", new Error("EMFILE")); // dies at once
      clock.tick(delay - 1);
      expect(spy).toHaveBeenCalledTimes(calls);
      clock.tick(1);
      expect(spy).toHaveBeenCalledTimes(++calls);
    }
  });

  it("a watcher healthy for more than 10 s that then errors restarts after 1 s", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { spy, watchers } = fakeWatch();
    const clock = fakeClock();
    make({ now: clock.now });

    // Build the backoff up: two immediate failures (1 s, 2 s).
    watchers[0].emit("error", new Error("EMFILE"));
    clock.tick(1000);
    watchers[1].emit("error", new Error("EMFILE"));
    clock.tick(2000);
    expect(spy).toHaveBeenCalledTimes(3);

    // Healthy for just under 10 s: not reset, the next delay is 4 s.
    clock.tick(9999);
    watchers[2].emit("error", new Error("EMFILE"));
    clock.tick(3999);
    expect(spy).toHaveBeenCalledTimes(3);
    clock.tick(1);
    expect(spy).toHaveBeenCalledTimes(4);

    // Healthy for more than 10 s: reset, the next delay is 1 s.
    clock.tick(10_001);
    watchers[3].emit("close");
    clock.tick(999);
    expect(spy).toHaveBeenCalledTimes(4);
    clock.tick(1);
    expect(spy).toHaveBeenCalledTimes(5);
  });

  it("watcher errors warn once per service lifetime, however often it restarts", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { spy, watchers } = fakeWatch();
    const clock = fakeClock();
    make({ now: clock.now });

    let calls = 1;
    for (const delay of [1000, 2000, 4000]) {
      watchers[calls - 1].emit("error", new Error(`EMFILE ${calls}`));
      clock.tick(delay);
      expect(spy).toHaveBeenCalledTimes(++calls);
    }
    // A later synchronous failure of fs.watch is covered by the same warning.
    spy.mockImplementation(() => {
      throw new Error("ENOSPC");
    });
    watchers[calls - 1].emit("close");
    clock.tick(8000);
    expect(spy).toHaveBeenCalledTimes(++calls);
    const watchWarnings = warn.mock.calls.filter((c) => String(c[0]).includes("watch"));
    expect(watchWarnings).toHaveLength(1);
    expect(String(watchWarnings[0][0])).toContain("EMFILE 1");
  });

  it("restart backoff: 1 s, 2 s, 4 s ... capped at 30 s; reset after 10 s healthy", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const watchers: FakeWatcher[] = [];
    let fail = true;
    const spy = vi.spyOn(fs, "watch").mockImplementation((() => {
      if (fail) throw new Error("ENOSPC");
      const w = new FakeWatcher();
      watchers.push(w);
      return w;
    }) as unknown as typeof fs.watch);
    const clock = fakeClock();
    const svc = make({ now: clock.now });
    expect(spy).toHaveBeenCalledTimes(1);

    let calls = 1;
    for (const delay of [1000, 2000, 4000, 8000, 16_000, 30_000, 30_000]) {
      clock.tick(delay - 1);
      expect(spy).toHaveBeenCalledTimes(calls);
      clock.tick(1);
      expect(spy).toHaveBeenCalledTimes(++calls);
    }
    expect(warn).toHaveBeenCalledTimes(1);

    fail = false;
    clock.tick(30_000);
    expect(spy).toHaveBeenCalledTimes(++calls);
    expect(watchers).toHaveLength(1);

    // Healthy for 10 s => reset: the next failure retries after 1 s again.
    clock.tick(10_000);
    watchers[0].emit("error", new Error("boom"));
    clock.tick(999);
    expect(spy).toHaveBeenCalledTimes(calls);
    clock.tick(1);
    expect(spy).toHaveBeenCalledTimes(++calls);
    expect(watchers).toHaveLength(2);

    svc.close();
    expect(watchers[1].close).toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("close() clears the debounce and restart timers and ignores late callbacks", async () => {
    write(root, "a.md", "a1");
    const { spy, watchers, listeners } = fakeWatch();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const svc = make();
    const index = await svc.getVaultIndex();
    const before = svc.version;

    write(root, "a.md", "a2");
    listeners[0]("change", "a.md");
    expect(vi.getTimerCount()).toBe(1);
    svc.close();
    expect(watchers[0].close).toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);

    // Late events from the (closed) watcher do nothing.
    listeners[0]("change", "a.md");
    watchers[0].emit("error", new Error("late"));
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(60_000);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(await svc.getVaultIndex()).toBe(index);
    expect(svc.version).toBe(before);
  });

  it("close() during a pending restart cancels it", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { spy, watchers } = fakeWatch();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const svc = make();
    watchers[0].emit("error", new Error("EMFILE"));
    expect(vi.getTimerCount()).toBe(1);
    svc.close();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(60_000);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("whenIdle() waits for a refresh round still running after close()", async () => {
    write(root, "a.md", "a1");
    const svc = make({ watch: false });
    await svc.getVaultIndex();

    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const realReadFile = fs.promises.readFile;
    const readFile = vi
      .spyOn(fs.promises, "readFile")
      .mockImplementation((async (...args: Parameters<typeof realReadFile>) => {
        await gate;
        return realReadFile(...args);
      }) as typeof realReadFile);
    write(root, "a.md", "a2 longer");
    svc.markDirty(["a.md"]);
    await vi.waitFor(() => expect(readFile).toHaveBeenCalled(), WAIT);
    svc.close();

    let idle = false;
    const done = svc.whenIdle().then(() => {
      idle = true;
    });
    await sleep(30);
    expect(idle).toBe(false);
    release();
    await done;
    expect(idle).toBe(true);
    await svc.whenIdle(); // already idle: resolves at once
  });

  it("watch: false never calls fs.watch", () => {
    const { spy } = fakeWatch();
    make({ watch: false });
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("default VaultIndexService singleton", () => {
  type Mod = typeof import("@/lib/obsidian/vault-service");

  afterEach(async () => {
    const svc = globalThis.__obsidianVaultIndexService;
    svc?.close();
    delete globalThis.__obsidianVaultIndexService;
    if (svc) await settle([svc]);
    vi.restoreAllMocks();
  });

  it("singleton stable across module reloads", async () => {
    const watchSpy = vi.spyOn(fs, "watch");
    const mod1: Mod = await import("@/lib/obsidian/vault-service");
    const svc = mod1.getVaultIndexService();
    expect(mod1.getVaultIndexService()).toBe(svc);
    expect(globalThis.__obsidianVaultIndexService).toBe(svc);
    // Node's Linux recursive watcher also calls fs.watch per subdirectory.
    const recursiveCalls = () =>
      watchSpy.mock.calls.filter((c) => isRecursive(c[1]));
    expect(recursiveCalls()).toHaveLength(1);
    expect(recursiveCalls()[0][0]).toBe(path.resolve(process.cwd(), "../knowledge"));

    vi.resetModules();
    const mod2: Mod = await import("@/lib/obsidian/vault-service");
    expect(mod2).not.toBe(mod1);
    expect(mod2.getVaultIndexService()).toBe(svc);
    expect(recursiveCalls()).toHaveLength(1);

    // getVaultIndex() delegates to the singleton (stubbed: no vault read).
    const fake = { notesBySlug: {} } as unknown as VaultIndex;
    vi.spyOn(svc, "getVaultIndex").mockResolvedValue(fake);
    expect(await mod2.getVaultIndex()).toBe(fake);
  });

  it("starts no watcher during `next build` (NEXT_PHASE=phase-production-build)", async () => {
    // Prerender must not start long-lived watchers/timers: cacheComponents
    // rejects the Date.now() reads they trigger, and the build must exit.
    vi.stubEnv("NEXT_PHASE", "phase-production-build");
    const watchSpy = vi.spyOn(fs, "watch");
    try {
      const mod: Mod = await import("@/lib/obsidian/vault-service");
      mod.getVaultIndexService();
      expect(watchSpy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
