import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VaultIndex } from "@/lib/obsidian/types";
import { buildVaultIndex } from "@/lib/obsidian/vault";
import { assembleVaultIndex } from "@/lib/obsidian/vault-assemble";
import {
  createVaultIndexService,
  type VaultIndexService,
  type VaultIndexServiceOptions,
} from "@/lib/obsidian/vault-service";

const WAIT = { timeout: 3000, interval: 5 };
const NO_RECONCILE = 1e9;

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

function expectConsistent(index: VaultIndex): void {
  const problems: string[] = [];
  const hasNote = (slug: string) => Object.hasOwn(index.notesBySlug, slug);
  for (const [slug, items] of Object.entries(index.backlinksBySlug)) {
    if (!hasNote(slug)) problems.push(`backlink key ${slug}`);
    for (const item of items) if (!hasNote(item.sourceSlug)) problems.push(`source ${item.sourceSlug}`);
  }
  const nodeIds = new Set(index.graph.nodes.map((n) => n.id));
  const id = (end: unknown) => (typeof end === "string" ? end : (end as { id: string }).id);
  for (const link of index.graph.links) {
    if (!nodeIds.has(id(link.source))) problems.push(`graph source ${id(link.source)}`);
    if (!nodeIds.has(id(link.target))) problems.push(`graph target ${id(link.target)}`);
  }
  expect(problems).toEqual([]);
}

/** Rejects if `p` has not settled within `ms` (the request was blocked). */
async function withinMs<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      p,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`still pending after ${ms} ms`)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

describe("VaultIndexService", () => {
  let dir: string;
  let root: string;
  const services: VaultIndexService[] = [];

  function make(opts: Partial<VaultIndexServiceOptions> = {}): VaultIndexService {
    const svc = createVaultIndexService({
      root,
      vault: path.basename(root),
      watch: false,
      reconcileIntervalMs: 0,
      ...opts,
    });
    services.push(svc);
    return svc;
  }

  /** Holds every readdir of the vault root (full scans) until release(). */
  function gateRootReaddir() {
    const realReaddir = fs.promises.readdir.bind(fs.promises);
    let release!: () => void;
    const opened = new Promise<void>((r) => (release = r));
    const state = { entered: false, release: () => release() };
    vi.spyOn(fs.promises, "readdir").mockImplementation((async (...args: unknown[]) => {
      if (path.resolve(String(args[0])) === path.resolve(root)) {
        state.entered = true;
        await opened;
      }
      return (realReaddir as (...a: unknown[]) => Promise<unknown>)(...args);
    }) as typeof fs.promises.readdir);
    return state;
  }

  async function expectMatchesFreshBuild(svc: VaultIndexService): Promise<VaultIndex> {
    let last!: VaultIndex;
    await vi.waitFor(async () => {
      last = await svc.getVaultIndex();
      expect(json(last)).toEqual(json(await buildVaultIndex(root)));
    }, WAIT);
    return last;
  }

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "vault-service-"));
    root = path.join(dir, "vault");
    fs.mkdirSync(root);
  });

  afterEach(async () => {
    // Stop and drain every service before the next test can install spies or
    // reuse paths, so work from a failed/timed-out test cannot leak into it.
    const closing = services.splice(0);
    for (const svc of closing) svc.close();
    await settle(closing);
    vi.restoreAllMocks();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("invariant: every step converges to a fresh build (via reconciliation)", async () => {
    write(root, "a.md", "# A\n[[b]]");
    write(root, "b.md", "# B\n[[a]]");
    const svc = make();
    await expectMatchesFreshBuild(svc);

    const steps: Array<() => void> = [
      () => write(root, "c.md", "# C\nlinks [[a]] and [[b]]"),
      () => write(root, "a.md", "# A edited\n[[c]] plus more text"),
      () => fs.rmSync(path.join(root, "b.md")),
      () => fs.renameSync(path.join(root, "c.md"), path.join(root, "renamed.md")),
      () => {
        write(root, "folder/x.md", "# X\n[[renamed]]");
        write(root, "folder/y.md", "# Y\n[[x]]");
        write(root, "folder/img.png", "png");
      },
      () => fs.rmSync(path.join(root, "folder"), { recursive: true }),
    ];
    for (const step of steps) {
      const before = svc.version;
      step();
      await expectMatchesFreshBuild(svc);
      expect(svc.version).toBeGreaterThan(before);
    }
  });

  it("atomic save via rename: new content, no leftover .tmp asset", async () => {
    write(root, "n.md", "old body");
    const svc = make({ reconcileIntervalMs: NO_RECONCILE });
    expect((await svc.getVaultIndex()).notesBySlug.n.rawContent).toBe("old body");

    write(root, "n.md.tmp", "new body after save");
    svc.markDirty(["n.md.tmp"]);
    await svc.getVaultIndex();
    fs.renameSync(path.join(root, "n.md.tmp"), path.join(root, "n.md"));
    svc.markDirty(["n.md.tmp", "n.md"]);

    const index = await svc.getVaultIndex();
    expect(index.notesBySlug.n.rawContent).toBe("new body after save");
    expect(Object.values(index.assetsByName)).not.toContain("n.md.tmp");
    expect(JSON.stringify(index)).not.toContain("n.md.tmp");
    expect(json(index)).toEqual(json(await buildVaultIndex(root)));
  });

  it("folder rename reported as directory paths", async () => {
    for (let i = 0; i < 10; i++) write(root, `docs/note${i}.md`, `# Note ${i}`);
    write(root, "top.md", "# Top");
    const svc = make({ reconcileIntervalMs: NO_RECONCILE });
    expect(Object.keys((await svc.getVaultIndex()).notesBySlug)).toHaveLength(11);

    fs.renameSync(path.join(root, "docs"), path.join(root, "guides"));
    svc.markDirty(["docs", "guides/"]);
    const index = await svc.getVaultIndex();
    const slugs = Object.keys(index.notesBySlug);
    expect(slugs.filter((s) => s.startsWith("docs/"))).toEqual([]);
    for (let i = 0; i < 10; i++) expect(slugs).toContain(`guides/note${i}`);
    expect(json(index)).toEqual(json(await buildVaultIndex(root)));
  });

  it("prefix deletion matches whole segments: deleting docs keeps docs2", async () => {
    write(root, "docs/a.md", "# A");
    write(root, "docs2/b.md", "# B");
    write(root, "docsfile.md", "# F");
    const svc = make({ reconcileIntervalMs: NO_RECONCILE });
    await svc.getVaultIndex();

    fs.rmSync(path.join(root, "docs"), { recursive: true });
    svc.markDirty(["docs"]);
    const slugs = Object.keys((await svc.getVaultIndex()).notesBySlug).sort();
    expect(slugs).toEqual(["docs2/b", "docsfile"]);
  });

  it("dirty-path reads enforce the 5 MB source cap (I2)", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    write(root, "big.md", "# Big\nsmall for now");
    write(root, "keep.md", "# Keep");
    const svc = make({ reconcileIntervalMs: NO_RECONCILE });
    expect(Object.keys((await svc.getVaultIndex()).notesBySlug).sort()).toEqual(["big", "keep"]);

    // Grows past the cap: the watcher path re-reads it and must skip it.
    fs.writeFileSync(path.join(root, "big.md"), Buffer.alloc(5 * 1024 * 1024 + 1, 97));
    // A new oversized file reported only by the watcher is skipped too.
    fs.writeFileSync(path.join(root, "new-big.md"), Buffer.alloc(5 * 1024 * 1024 + 1, 97));
    svc.markDirty(["big.md", "new-big.md"]);
    const index = await svc.getVaultIndex();
    expect(Object.keys(index.notesBySlug).sort()).toEqual(["keep"]);
    const msgs = warn.mock.calls.map((c) => c[0]);
    expect(msgs).toContain("[vault] skipping oversized file: big.md");
    expect(msgs).toContain("[vault] skipping oversized file: new-big.md");

    // Shrinks back under the cap: indexed again.
    write(root, "big.md", "# Big again");
    svc.markDirty(["big.md"]);
    expect(Object.keys((await svc.getVaultIndex()).notesBySlug).sort()).toEqual(["big", "keep"]);
  });

  it("a path that turns from a file into a directory (and back) is handled", async () => {
    write(root, "thing", "asset bytes");
    const svc = make({ reconcileIntervalMs: NO_RECONCILE });
    await svc.getVaultIndex();

    fs.rmSync(path.join(root, "thing"));
    write(root, "thing/inner.md", "# Inner");
    svc.markDirty(["thing"]);
    await expect(svc.getVaultIndex().then(json)).resolves.toEqual(json(await buildVaultIndex(root)));

    fs.rmSync(path.join(root, "thing"), { recursive: true });
    write(root, "thing", "asset again");
    svc.markDirty(["thing"]);
    await expect(svc.getVaultIndex().then(json)).resolves.toEqual(json(await buildVaultIndex(root)));
  });

  it("NFD filename edited twice yields exactly one NFC note with the latest content", async () => {
    const nfc = "Tiếng Việt";
    const nfdName = `${nfc}.md`.normalize("NFD");
    fs.writeFileSync(path.join(root, nfdName), "first");
    const svc = make();
    expect((await svc.getVaultIndex()).notesBySlug[nfc]?.rawContent).toBe("first");

    fs.writeFileSync(path.join(root, nfdName), "second edit");
    svc.markDirty([nfdName]);
    expect((await svc.getVaultIndex()).notesBySlug[nfc]?.rawContent).toBe("second edit");

    fs.writeFileSync(path.join(root, nfdName), "third edit, longer");
    await vi.waitFor(async () => {
      const index = await svc.getVaultIndex();
      expect(index.notesBySlug[nfc]?.rawContent).toBe("third edit, longer");
    }, WAIT);
    const index = await svc.getVaultIndex();
    const matching = Object.values(index.notesBySlug).filter((n) => n.slug === nfc);
    expect(matching).toHaveLength(1);
    expect(Object.keys(index.notesBySlug)).toEqual([nfc]);
  });

  it("bulk change converges and every snapshot is internally consistent", async ({ signal }) => {
    // Own root: if this (CPU-heavy) test times out, its still-running body
    // must not write into the next test's vault.
    const root = path.join(dir, "vault");
    write(root, "hub.md", "# Hub");
    const svc = make();
    await svc.getVaultIndex();

    let writing = true;
    const seen = new Set<VaultIndex>();
    const reader = (async () => {
      while (writing && !signal.aborted) {
        seen.add(await svc.getVaultIndex());
        await new Promise((r) => setTimeout(r, 1));
      }
    })();
    for (let i = 0; i < 200 && !signal.aborted; i++) {
      const prev = i === 0 ? "hub" : `bulk/n${i - 1}`;
      await fs.promises.mkdir(path.join(root, "bulk"), { recursive: true });
      await fs.promises.writeFile(path.join(root, "bulk", `n${i}.md`), `# N${i}\n[[${prev}]] [[hub]]`);
      if (i % 20 === 0) svc.markDirty(["bulk"]);
    }
    writing = false;
    await reader;
    if (signal.aborted) return; // timed out: touch nothing that belongs to the next test

    expect(seen.size).toBeGreaterThan(0); // the reader loop runs at least once
    for (const index of seen) expectConsistent(index);
    const final = await expectMatchesFreshBuild(svc);
    expectConsistent(final);
    expect(Object.keys(final.notesBySlug)).toHaveLength(201);
  }, 15_000);

  it("cold start is single flight: five parallel calls read each file once", async () => {
    for (let i = 0; i < 5; i++) write(root, `f${i}.md`, `# F${i}`);
    const openSpy = vi.spyOn(fs.promises, "open");
    const svc = make({ reconcileIntervalMs: NO_RECONCILE });
    const results = await Promise.all(Array.from({ length: 5 }, () => svc.getVaultIndex()));
    for (const r of results) expect(r).toBe(results[0]);
    const counts = new Map<string, number>();
    for (const call of openSpy.mock.calls) {
      const p = String(call[0]);
      counts.set(p, (counts.get(p) ?? 0) + 1);
    }
    expect(counts.size).toBe(5);
    for (const n of counts.values()) expect(n).toBe(1);
    expect(svc.version).toBe(1);
  });

  it("assemble failure keeps the old snapshot; the next refresh recovers", async () => {
    write(root, "a.md", "before");
    let calls = 0;
    let t = 0;
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const svc = make({
      reconcileIntervalMs: NO_RECONCILE,
      now: () => t,
      assemble: (entries) => {
        calls++;
        if (calls === 2) throw new Error("boom");
        return assembleVaultIndex(entries);
      },
    });
    const first = await svc.getVaultIndex();
    const v1 = svc.version;

    write(root, "a.md", "after the failure");
    svc.markDirty(["a.md"]);
    const second = await svc.getVaultIndex();
    expect(second).toBe(first);
    expect(svc.version).toBe(v1);

    t += 1000; // the first failure backs off for 1 s
    // The recovery round is a full rescan: not awaited (spec 4.3).
    expect(await svc.getVaultIndex()).toBe(first);
    await svc.whenIdle();
    const third = await svc.getVaultIndex();
    expect(third.notesBySlug.a.rawContent).toBe("after the failure");
    expect(svc.version).toBe(v1 + 1);
  });

  it("missing root appears later", async () => {
    fs.rmSync(root, { recursive: true });
    const svc = make();
    expect(Object.keys((await svc.getVaultIndex()).notesBySlug)).toEqual([]);

    write(root, "late.md", "# Late");
    await vi.waitFor(async () => {
      expect(Object.keys((await svc.getVaultIndex()).notesBySlug)).toEqual(["late"]);
    }, WAIT);
  });

  it("malformed YAML: the broken note is skipped, others stay", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    write(root, "bad.md", "---\ntitle: [unclosed\n  : : :\n---\nbody");
    write(root, "good.md", "---\ntitle: Good\n---\nbody");
    write(root, "plain.md", "# Plain");
    const svc = make({ reconcileIntervalMs: NO_RECONCILE });
    const index = await svc.getVaultIndex();
    expect(Object.keys(index.notesBySlug).sort()).toEqual(["good", "plain"]);
    expect(json(index)).toEqual(json(await buildVaultIndex(root)));
  });

  it("cold start failure is retried on the next call after its backoff", async () => {
    write(root, "a.md", "# A");
    let calls = 0;
    let t = 0;
    const svc = make({
      reconcileIntervalMs: NO_RECONCILE,
      now: () => t,
      assemble: (entries) => {
        calls++;
        if (calls === 1) throw new Error("cold boom");
        return assembleVaultIndex(entries);
      },
    });
    await expect(svc.getVaultIndex()).rejects.toThrow("cold boom");
    expect(svc.version).toBe(0);
    t += 1000;
    const index = await svc.getVaultIndex();
    expect(Object.keys(index.notesBySlug)).toEqual(["a"]);
    expect(svc.version).toBe(1);
  });

  it("cold start failures back off (1 s, 2 s): inside the window the last error is rethrown without a rescan", async () => {
    write(root, "a.md", "# A");
    let t = 1_000_000;
    let failing = true;
    let assembleCalls = 0;
    const readdir = vi.spyOn(fs.promises, "readdir");
    const svc = make({
      reconcileIntervalMs: NO_RECONCILE,
      now: () => t,
      assemble: (entries, previous) => {
        assembleCalls++;
        if (failing) throw new Error(`cold boom ${assembleCalls}`);
        return assembleVaultIndex(entries, previous);
      },
    });
    await expect(svc.getVaultIndex()).rejects.toThrow("cold boom 1");
    const scans = readdir.mock.calls.length;
    expect(scans).toBeGreaterThan(0);

    t += 999;
    for (let i = 0; i < 3; i++) await expect(svc.getVaultIndex()).rejects.toThrow("cold boom 1");
    expect(assembleCalls).toBe(1);
    expect(readdir.mock.calls.length).toBe(scans);

    t += 1; // backoff over: retried, fails again -> 2 s
    await expect(svc.getVaultIndex()).rejects.toThrow("cold boom 2");
    t += 1999;
    await expect(svc.getVaultIndex()).rejects.toThrow("cold boom 2");
    expect(assembleCalls).toBe(2);

    t += 1;
    failing = false;
    const index = await svc.getVaultIndex();
    expect(Object.keys(index.notesBySlug)).toEqual(["a"]);
    expect(svc.version).toBe(1);

    // Success resets the refresh backoff: a refresh failure backs off 1 s, not 4 s.
    failing = true;
    vi.spyOn(console, "warn").mockImplementation(() => {});
    write(root, "a.md", "# A edited");
    svc.markDirty(["a.md"]);
    expect(await svc.getVaultIndex()).toBe(index);
    t += 1000;
    failing = false;
    void svc.getVaultIndex(); // starts the recovery round
    await svc.whenIdle();
    expect((await svc.getVaultIndex()).notesBySlug.a.rawContent).toBe("# A edited");
  });

  it("a full rescan (markDirty(\"all\")) does not block requests while a snapshot exists", async () => {
    write(root, "a.md", "# A");
    const svc = make({ reconcileIntervalMs: NO_RECONCILE });
    const first = await svc.getVaultIndex();

    const gate = gateRootReaddir();
    write(root, "b.md", "# B");
    svc.markDirty("all");
    await vi.waitFor(() => expect(gate.entered).toBe(true), WAIT);
    // The full scan is held: the request is served from the current snapshot.
    expect(await withinMs(svc.getVaultIndex(), 500)).toBe(first);
    expect(await withinMs(svc.getVaultIndex(), 500)).toBe(first);

    gate.release();
    await svc.whenIdle();
    const next = await svc.getVaultIndex();
    expect(Object.keys(next.notesBySlug).sort()).toEqual(["a", "b"]);
    expect(json(next)).toEqual(json(await buildVaultIndex(root)));
  });

  it("changes found by background reconciliation do not block requests", async () => {
    write(root, "a.md", "# A");
    const svc = make(); // reconcileIntervalMs: 0
    const first = await svc.getVaultIndex();
    await svc.whenIdle();

    const realOpen = fs.promises.open.bind(fs.promises);
    let release!: () => void;
    const opened = new Promise<void>((r) => (release = r));
    let entered = false;
    vi.spyOn(fs.promises, "open").mockImplementation((async (...args: unknown[]) => {
      if (String(args[0]).endsWith("b.md")) {
        entered = true;
        await opened;
      }
      return (realOpen as (...a: unknown[]) => Promise<unknown>)(...args);
    }) as typeof fs.promises.open);
    write(root, "b.md", "# B");
    // Starts a reconciliation scan; it finds b.md and refreshes in the background.
    expect(await withinMs(svc.getVaultIndex(), 500)).toBe(first);
    await vi.waitFor(() => expect(entered).toBe(true), WAIT);
    expect(await withinMs(svc.getVaultIndex(), 500)).toBe(first);
    release();
    await svc.whenIdle();
    expect(Object.keys((await svc.getVaultIndex()).notesBySlug).sort()).toEqual(["a", "b"]);
  });

  it("re-hashes cached files without a watcher so same-size same-mtime edits appear", async () => {
    write(root, "a.md", "# Aaa");
    const file = path.join(root, "a.md");
    // Whole-second mtime so restoring it is exact (no sub-ms precision loss).
    fs.utimesSync(file, 1_700_000_000, 1_700_000_000);
    let t = 0;
    const svc = make({ reconcileIntervalMs: 10, now: () => t });
    await svc.getVaultIndex();
    await svc.whenIdle();
    const st = fs.statSync(file);
    fs.writeFileSync(file, "# Bbb");
    fs.utimesSync(file, 1_700_000_000, 1_700_000_000);
    expect(fs.statSync(file).size).toBe(st.size);
    expect(fs.statSync(file).mtimeMs).toBe(st.mtimeMs);
    await vi.waitFor(async () => {
      t += 100;
      await svc.getVaultIndex();
      await svc.whenIdle();
      expect(JSON.stringify((await svc.getVaultIndex()).notesBySlug["a"])).toContain("Bbb");
    }, { timeout: 2000, interval: 10 });
  });

  it.skipIf(process.getuid?.() === 0)(
    "drops notes of a subdirectory that became unreadable without failing refreshes",
    async () => {
      write(root, "locked/h.md", "# H");
      write(root, "ok.md", "# Ok");
      let t = 0;
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const svc = make({ reconcileIntervalMs: 10, now: () => t });
      await svc.getVaultIndex();
      await svc.whenIdle();
      const locked = path.join(root, "locked");
      try {
        fs.chmodSync(locked, 0o000);
        await vi.waitFor(async () => {
          t += 100;
          await svc.getVaultIndex();
          await svc.whenIdle();
          const slugs = Object.keys((await svc.getVaultIndex()).notesBySlug);
          expect(slugs).toContain("ok");
          expect(slugs).not.toContain("locked/h");
        }, { timeout: 2000, interval: 10 });
        const failed = warn.mock.calls.filter((c) => String(c[0]).includes("incremental refresh failed"));
        expect(failed).toEqual([]);
      } finally {
        fs.chmodSync(locked, 0o755);
      }
    }
  );

  it("a non-ENOENT error on a subtree does not freeze refresh", async () => {
    write(root, "a.md", "# A");
    write(root, "deep/b.md", "# B");
    const realReaddir = fs.promises.readdir.bind(fs.promises);
    vi.spyOn(fs.promises, "readdir").mockImplementation((async (...args: unknown[]) => {
      if (path.resolve(String(args[0])) === path.join(root, "deep")) {
        throw Object.assign(new Error("name too long"), { code: "ENAMETOOLONG" });
      }
      return (realReaddir as (...a: unknown[]) => Promise<unknown>)(...args);
    }) as typeof fs.promises.readdir);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const svc = make({ reconcileIntervalMs: NO_RECONCILE });
    const first = await svc.getVaultIndex();
    expect(Object.keys(first.notesBySlug)).toContain("a");
    expect(Object.keys(first.notesBySlug)).not.toContain("deep/b");

    write(root, "a.md", "---\ndraft: true\n---\n# A");
    svc.markDirty("all");
    await vi.waitFor(async () => {
      expect(Object.keys((await svc.getVaultIndex()).notesBySlug)).not.toContain("a");
    }, WAIT);
  });

  it("a dirty path under a directory failing with a non-ENOENT code is treated as gone", async () => {
    write(root, "a.md", "# A");
    write(root, "deep/b.md", "# B");
    const svc = make({ reconcileIntervalMs: NO_RECONCILE });
    await svc.getVaultIndex();
    const realLstat = fs.promises.lstat.bind(fs.promises);
    vi.spyOn(fs.promises, "lstat").mockImplementation((async (...args: unknown[]) => {
      if (path.resolve(String(args[0])) === path.join(root, "deep", "b.md")) {
        throw Object.assign(new Error("name too long"), { code: "ENAMETOOLONG" });
      }
      return (realLstat as (...a: unknown[]) => Promise<unknown>)(...args);
    }) as typeof fs.promises.lstat);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    svc.markDirty(["deep/b.md"]);
    await vi.waitFor(async () => {
      const slugs = Object.keys((await svc.getVaultIndex()).notesBySlug);
      expect(slugs).toContain("a");
      expect(slugs).not.toContain("deep/b");
    }, WAIT);
  });

  it.each(["ENAMETOOLONG", "EIO"])(
    "an ancestor directory failing lstat with %s does not reject the refresh",
    async (code) => {
      write(root, "a.md", "# A");
      write(root, "deep/b.md", "# B");
      const svc = make({ reconcileIntervalMs: NO_RECONCILE });
      await svc.getVaultIndex();
      const realLstat = fs.promises.lstat.bind(fs.promises);
      vi.spyOn(fs.promises, "lstat").mockImplementation((async (...args: unknown[]) => {
        if (path.resolve(String(args[0])) === path.join(root, "deep")) {
          throw Object.assign(new Error("bad ancestor"), { code });
        }
        return (realLstat as (...a: unknown[]) => Promise<unknown>)(...args);
      }) as typeof fs.promises.lstat);
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      write(root, "a.md", "---\ndraft: true\n---\n# A");
      svc.markDirty(["deep/b.md", "a.md"]);
      await vi.waitFor(async () => {
        expect(Object.keys((await svc.getVaultIndex()).notesBySlug)).not.toContain("a");
      }, WAIT);
      expect(warn.mock.calls.filter((c) => String(c[0]).includes("incremental refresh failed"))).toEqual([]);
    }
  );

  it("an EIO from stat skips that file only", async () => {
    write(root, "a.md", "# A");
    write(root, "bad.md", "# Bad");
    const realStat = fs.promises.stat.bind(fs.promises);
    vi.spyOn(fs.promises, "stat").mockImplementation((async (...args: unknown[]) => {
      if (path.resolve(String(args[0])) === path.join(root, "bad.md")) {
        throw Object.assign(new Error("io"), { code: "EIO" });
      }
      return (realStat as (...a: unknown[]) => Promise<unknown>)(...args);
    }) as typeof fs.promises.stat);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const svc = make({ reconcileIntervalMs: NO_RECONCILE });
    const slugs = Object.keys((await svc.getVaultIndex()).notesBySlug);
    expect(slugs).toContain("a");
    expect(slugs).not.toContain("bad");
  });

  it("a targeted dirty path marked during a full rescan is still awaited", async () => {
    write(root, "a.md", "# A");
    const svc = make({ reconcileIntervalMs: NO_RECONCILE });
    await svc.getVaultIndex();

    const gate = gateRootReaddir();
    svc.markDirty("all");
    await vi.waitFor(() => expect(gate.entered).toBe(true), WAIT);
    write(root, "b.md", "# B");
    svc.markDirty(["b.md"]);
    let done = false;
    const pending = svc.getVaultIndex().then((index) => {
      done = true;
      return index;
    });
    await new Promise((r) => setTimeout(r, 50));
    expect(done).toBe(false);
    gate.release();
    expect(Object.keys((await pending).notesBySlug).sort()).toEqual(["a", "b"]);
  });

  it("the recovery round after a refresh failure does not block requests", async () => {
    write(root, "a.md", "before");
    let t = 1_000_000;
    let broken = true;
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const svc = make({
      reconcileIntervalMs: NO_RECONCILE,
      now: () => t,
      assemble: (entries, previous) => {
        if (broken && previous) throw new Error("boom");
        return assembleVaultIndex(entries, previous);
      },
    });
    const first = await svc.getVaultIndex();
    write(root, "a.md", "after");
    svc.markDirty(["a.md"]);
    expect(await svc.getVaultIndex()).toBe(first); // failed round, backoff 1 s

    broken = false;
    t += 1000;
    const gate = gateRootReaddir();
    // The recovery round (a full scan) starts here and is held by the gate.
    expect(await withinMs(svc.getVaultIndex(), 500)).toBe(first);
    await vi.waitFor(() => expect(gate.entered).toBe(true), WAIT);
    expect(await withinMs(svc.getVaultIndex(), 500)).toBe(first);
    gate.release();
    await svc.whenIdle();
    expect((await svc.getVaultIndex()).notesBySlug.a.rawContent).toBe("after");
  });

  it("an untouched note keeps its object identity across snapshots", async () => {
    write(root, "a.md", "# A");
    write(root, "b.md", "# B\n[[a]]");
    const svc = make({ reconcileIntervalMs: NO_RECONCILE });
    const before = await svc.getVaultIndex();
    write(root, "a.md", "# A edited");
    svc.markDirty(["a.md"]);
    const after = await svc.getVaultIndex();
    expect(after).not.toBe(before);
    expect(after.notesBySlug.a).not.toBe(before.notesBySlug.a);
    expect(after.notesBySlug.b).toBe(before.notesBySlug.b);
  });

  it("dot paths and no-op refreshes do not bump the version", async () => {
    write(root, "a.md", "# A");
    write(root, ".obsidian/workspace.json", "{}");
    const svc = make({ reconcileIntervalMs: NO_RECONCILE });
    const before = await svc.getVaultIndex();
    const lstat = vi.spyOn(fs.promises, "lstat");

    write(root, ".obsidian/workspace.json", '{"changed":true}');
    svc.markDirty([".obsidian/workspace.json", ".obsidian", "x/../a.md", "sub/.hidden.md"]);
    expect(await svc.getVaultIndex()).toBe(before);
    expect(lstat).not.toHaveBeenCalled();

    svc.markDirty(["a.md"]); // unchanged file: re-read, but no effective change
    expect(await svc.getVaultIndex()).toBe(before);
    expect(lstat).toHaveBeenCalled();
    expect(svc.version).toBe(1);
  });

  it("paths marked during a refresh are kept for the next round", async () => {
    write(root, "a.md", "# A");
    const svc = make({ reconcileIntervalMs: NO_RECONCILE });
    await svc.getVaultIndex();

    const realOpen = fs.promises.open.bind(fs.promises);
    let gate!: () => void;
    const opened = new Promise<void>((r) => (gate = r));
    let marked = false;
    vi.spyOn(fs.promises, "open").mockImplementation((async (...args: unknown[]) => {
      if (!marked && String(args[0]).endsWith("a.md")) {
        marked = true;
        write(root, "b.md", "# B");
        svc.markDirty(["b.md"]);
        gate();
      }
      return (realOpen as (...a: unknown[]) => Promise<unknown>)(...args);
    }) as typeof fs.promises.open);

    write(root, "a.md", "# A2");
    svc.markDirty(["a.md"]);
    await opened;
    const index = await svc.getVaultIndex();
    expect(index.notesBySlug.a.rawContent).toBe("# A2");
    expect(Object.keys(index.notesBySlug).sort()).toEqual(["a", "b"]);
  });

  it("never runs two reconciliations at once and swallows reconcile errors", async () => {
    write(root, "a.md", "# A");
    const svc = make();
    await svc.getVaultIndex();

    const realReaddir = fs.promises.readdir.bind(fs.promises);
    let active = 0;
    let maxActive = 0;
    let rootScans = 0;
    vi.spyOn(fs.promises, "readdir").mockImplementation((async (...args: unknown[]) => {
      const isRoot = path.resolve(String(args[0])) === path.resolve(root);
      if (isRoot) {
        rootScans++;
        active++;
        maxActive = Math.max(maxActive, active);
        await new Promise((r) => setTimeout(r, 30));
        active--;
      }
      return (realReaddir as (...a: unknown[]) => Promise<unknown>)(...args);
    }) as typeof fs.promises.readdir);

    for (let i = 0; i < 10; i++) {
      await svc.getVaultIndex();
      await new Promise((r) => setTimeout(r, 3));
    }
    await vi.waitFor(() => expect(active).toBe(0), WAIT);
    expect(rootScans).toBeGreaterThan(0);
    expect(maxActive).toBe(1);

    // Root replaced by a file: scanVaultFiles rethrows ENOTDIR in the background.
    // (A reconciliation already in flight may legitimately see the files vanish
    // first, so only "errors are logged and swallowed" is asserted here.)
    vi.mocked(fs.promises.readdir).mockRestore();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    fs.rmSync(root, { recursive: true });
    fs.writeFileSync(root, "not a dir");
    await vi.waitFor(async () => {
      await svc.getVaultIndex(); // keeps triggering background reconciliation
      expect(warn.mock.calls.some((c) => String(c[0]).includes("reconciliation scan failed"))).toBe(
        true
      );
    }, WAIT);
    await expect(svc.getVaultIndex()).resolves.toBeDefined();
  });

  it("symlinked ancestors are never followed by dirty paths", async (ctx) => {
    const outside = path.join(dir, "outside");
    write(outside, "x.md", "# Outside X");
    write(outside, "sub/y.md", "# Outside Y");
    write(root, "a.md", "# A");
    try {
      fs.symlinkSync(outside, path.join(root, "link"), "dir");
    } catch {
      ctx.skip();
    }
    const svc = make({ reconcileIntervalMs: NO_RECONCILE });
    await svc.getVaultIndex();

    svc.markDirty(["link/x.md", "link", "link/sub", "link/sub/y.md"]);
    const index = await svc.getVaultIndex();
    expect(Object.keys(index.notesBySlug)).toEqual(["a"]);
    expect(JSON.stringify(index)).not.toContain("link/");
    expect(json(index)).toEqual(json(await buildVaultIndex(root)));
  });

  it("backs off exponentially after persistent refresh failures, then recovers", async () => {
    write(root, "a.md", "before");
    let t = 1_000_000;
    let broken = false;
    let assembleCalls = 0;
    const svc = make({
      reconcileIntervalMs: NO_RECONCILE,
      now: () => t,
      assemble: (entries) => {
        assembleCalls++;
        if (broken) throw new Error("persistent boom");
        return assembleVaultIndex(entries);
      },
    });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const first = await svc.getVaultIndex();

    const readdir = vi.spyOn(fs.promises, "readdir");
    const lstat = vi.spyOn(fs.promises, "lstat");
    const work = () => assembleCalls + readdir.mock.calls.length + lstat.mock.calls.length;

    broken = true;
    write(root, "a.md", "after the fix");
    svc.markDirty(["a.md"]);
    expect(await svc.getVaultIndex()).toBe(first); // failure #1 -> backoff 1 s
    expect(assembleCalls).toBe(2);

    const idle = async () => {
      const before = work();
      for (let i = 0; i < 5; i++) {
        svc.markDirty(["a.md"]);
        expect(await svc.getVaultIndex()).toBe(first);
      }
      expect(work()).toBe(before);
    };
    await idle();
    t += 999;
    await idle();

    t += 1; // backoff expired: full-scan recovery runs (and fails again -> backoff 2 s)
    const scansBefore = readdir.mock.calls.length;
    expect(await svc.getVaultIndex()).toBe(first);
    await svc.whenIdle(); // the recovery round is not awaited by requests (spec 4.3)
    expect(assembleCalls).toBe(3);
    expect(readdir.mock.calls.length).toBeGreaterThan(scansBefore);
    t += 1999;
    await idle();

    t += 1;
    broken = false;
    expect(await svc.getVaultIndex()).toBe(first); // starts the recovery round
    await svc.whenIdle();
    const recovered = await svc.getVaultIndex();
    expect(recovered.notesBySlug.a.rawContent).toBe("after the fix");
    expect(svc.version).toBe(2);

    // Success resets the backoff to 1 s.
    broken = true;
    write(root, "a.md", "third version");
    svc.markDirty(["a.md"]);
    expect(await svc.getVaultIndex()).toBe(recovered);
    t += 999;
    await idle_(recovered);
    t += 1;
    broken = false;
    expect(await svc.getVaultIndex()).toBe(recovered); // starts the recovery round
    await svc.whenIdle();
    expect((await svc.getVaultIndex()).notesBySlug.a.rawContent).toBe("third version");

    async function idle_(expected: VaultIndex) {
      const before = work();
      expect(await svc.getVaultIndex()).toBe(expected);
      expect(work()).toBe(before);
    }
  });

  it("an unreadable note is re-read by reconciliation once it becomes readable", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    write(root, "a.md", "# A");
    write(root, "b.md", "# B");
    const bPath = path.join(root, "b.md");
    let locked = true;
    if (process.getuid?.() === 0) {
      const real = fs.promises.open.bind(fs.promises);
      vi.spyOn(fs.promises, "open").mockImplementation((async (...args: unknown[]) => {
        if (locked && String(args[0]) === bPath) {
          throw Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" });
        }
        return (real as (...a: unknown[]) => Promise<unknown>)(...args);
      }) as typeof fs.promises.open);
    } else {
      fs.chmodSync(bPath, 0o000);
    }
    const svc = make();
    expect(Object.keys((await svc.getVaultIndex()).notesBySlug)).toEqual(["a"]);

    // chmod changes neither mtime nor size: only the null-entry rule re-reads it.
    locked = false;
    fs.chmodSync(bPath, 0o644);
    await vi.waitFor(async () => {
      expect(Object.keys((await svc.getVaultIndex()).notesBySlug).sort()).toEqual(["a", "b"]);
    }, WAIT);
  });

  it('markDirty([""]) (the vault root) runs a full scan diff', async () => {
    write(root, "a.md", "# A");
    write(root, "b.md", "# B");
    const svc = make({ reconcileIntervalMs: NO_RECONCILE });
    await svc.getVaultIndex();

    fs.rmSync(path.join(root, "a.md"));
    write(root, "deep/c.md", "# C\n[[b]]");
    svc.markDirty([""]);
    const index = await svc.getVaultIndex();
    expect(Object.keys(index.notesBySlug).sort()).toEqual(["b", "deep/c"]);
    expect(json(index)).toEqual(json(await buildVaultIndex(root)));
  });

  it("after close(): returns the last snapshot without further work; rejects if never built", async () => {
    write(root, "a.md", "# A");
    const svc = make();
    const before = await svc.getVaultIndex();
    svc.close();
    write(root, "a.md", "# A changed after close");
    svc.markDirty(["a.md"]);
    await new Promise((r) => setTimeout(r, 20));
    expect(await svc.getVaultIndex()).toBe(before);
    expect(svc.version).toBe(1);

    const fresh = make();
    fresh.close();
    await expect(fresh.getVaultIndex()).rejects.toThrow(/closed/);
  });
});
