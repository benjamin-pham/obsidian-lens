import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  mapWithConcurrency,
  readAllEntries,
  readVaultEntry,
  readVaultEntryReusing,
  scanVaultFiles,
} from "@/lib/obsidian/vault-scan";
import { buildVaultIndex } from "@/lib/obsidian/vault";

describe("vault-scan", () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "vault-scan-"));
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it.skipIf(process.getuid?.() === 0)("skips an unreadable subdirectory", async () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "vault-scan-perm-"));
    const locked = path.join(d, "locked");
    try {
      fs.writeFileSync(path.join(d, "ok.md"), "# ok");
      fs.mkdirSync(locked);
      fs.writeFileSync(path.join(locked, "hidden.md"), "# h");
      fs.chmodSync(locked, 0o000);
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const files = await scanVaultFiles(d);
      expect(files.map((f) => f.relPath)).toEqual(["ok.md"]);
    } finally {
      fs.chmodSync(locked, 0o755);
      fs.rmSync(d, { recursive: true, force: true });
    }
  });

  it("returns [] for a missing root or missing under, rethrows for a file root", async () => {
    expect(await scanVaultFiles(path.join(dir, "nope"))).toEqual([]);
    expect(await scanVaultFiles(dir, "nope")).toEqual([]);
    const f = path.join(dir, "file.md");
    fs.writeFileSync(f, "x");
    await expect(scanVaultFiles(f)).rejects.toThrow();
  });

  it("omits .md/.canvas files over 5 MB and warns once per path", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    fs.writeFileSync(path.join(dir, "big.md"), Buffer.alloc(5 * 1024 * 1024 + 1, 97));
    fs.writeFileSync(path.join(dir, "big.canvas"), Buffer.alloc(5 * 1024 * 1024 + 1, 97));
    fs.writeFileSync(path.join(dir, "edge.md"), Buffer.alloc(5 * 1024 * 1024, 97));
    fs.writeFileSync(path.join(dir, "small.md"), "0123456789");
    const files = await scanVaultFiles(dir);
    expect(files.map((f) => f.relPath).sort()).toEqual(["edge.md", "small.md"]);
    await scanVaultFiles(dir);
    const msgs = warn.mock.calls.map((c) => c[0]);
    expect(msgs.filter((m) => m === "[vault] skipping oversized file: big.md")).toHaveLength(1);
    expect(msgs.filter((m) => m === "[vault] skipping oversized file: big.canvas")).toHaveLength(1);
  });

  it("readVaultEntry checks the size of the opened file, not the scanned size", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    fs.writeFileSync(path.join(dir, "grown.md"), "# small");
    const [file] = await scanVaultFiles(dir);
    expect(file.relPath).toBe("grown.md");
    fs.writeFileSync(path.join(dir, "grown.md"), Buffer.alloc(5 * 1024 * 1024 + 1, 97));
    expect(await readVaultEntry(dir, file)).toBeNull();
    expect(warn.mock.calls.map((c) => c[0])).toContain("[vault] skipping oversized file: grown.md");
    fs.writeFileSync(path.join(dir, "grown.md"), Buffer.alloc(5 * 1024 * 1024, 97));
    expect(await readVaultEntry(dir, file)).not.toBeNull();
  });

  it("readVaultEntry refuses a note whose parent dir became a symlink out of the root", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "vault-scan-out-"));
    try {
      fs.mkdirSync(path.join(dir, "sub"));
      fs.writeFileSync(path.join(dir, "sub", "n.md"), "# inside");
      fs.writeFileSync(path.join(outside, "n.md"), "# OUTSIDE");
      const files = await scanVaultFiles(dir);
      const file = files.find((f) => f.relPath === "sub/n.md")!;
      fs.rmSync(path.join(dir, "sub"), { recursive: true });
      fs.symlinkSync(outside, path.join(dir, "sub"));
      expect((await readVaultEntryReusing(dir, file)).entry).toBeNull();
      expect(warn).toHaveBeenCalled();
    } finally {
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });

  it("skips dot segments and symlinks; reports mtime and size", async () => {
    fs.mkdirSync(path.join(dir, ".obsidian"));
    fs.writeFileSync(path.join(dir, ".obsidian", "c.md"), "x");
    fs.writeFileSync(path.join(dir, ".hidden.md"), "x");
    fs.mkdirSync(path.join(dir, "sub"));
    fs.writeFileSync(path.join(dir, "sub", "a.md"), "abc");
    fs.symlinkSync(path.join(dir, "sub"), path.join(dir, "link"));
    fs.symlinkSync(path.join(dir, "sub", "a.md"), path.join(dir, "link.md"));
    const files = await scanVaultFiles(dir);
    expect(files.map((f) => f.relPath)).toEqual(["sub/a.md"]);
    expect(files[0].size).toBe(3);
    expect(files[0].mtimeMs).toBeGreaterThan(0);
    expect((await scanVaultFiles(dir, "sub")).map((f) => f.relPath)).toEqual(["sub/a.md"]);
  });

  it("keeps NFD in diskPath, NFC in relPath, and reads the content", async () => {
    const nfd = "Tiếng Việt.md".normalize("NFD");
    const nfc = nfd.normalize("NFC");
    expect(nfd).not.toBe(nfc);
    fs.writeFileSync(path.join(dir, nfd), "nội dung #thẻ");
    const [file] = await scanVaultFiles(dir);
    expect(file.diskPath).toBe(nfd);
    expect(file.relPath).toBe(nfc);
    const entry = await readVaultEntry(dir, file);
    expect(entry?.kind).toBe("note");
    if (entry?.kind === "note") expect(entry.note.rawContent).toContain("nội dung");
    const index = await buildVaultIndex(dir);
    expect(index.notesBySlug[nfc.replace(/\.md$/, "")].rawContent).toContain("nội dung");
  });

  it("readVaultEntry returns null on ENOENT without warning", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const entry = await readVaultEntry(dir, {
      diskPath: "gone.md",
      relPath: "gone.md",
      mtimeMs: 1,
      size: 1,
    });
    expect(entry).toBeNull();
    expect(warn).not.toHaveBeenCalled();
  });

  it("warns once per relPath+mtimeMs on read errors", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    fs.mkdirSync(path.join(dir, "x.md")); // reading a directory fails with EISDIR
    const file = { diskPath: "x.md", relPath: "x.md", mtimeMs: 111, size: 0 };
    expect(await readVaultEntry(dir, file)).toBeNull();
    expect(await readVaultEntry(dir, file)).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(await readVaultEntry(dir, { ...file, mtimeMs: 222 })).toBeNull();
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it("bounds the warn-dedupe set so memory cannot grow without limit", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    fs.mkdirSync(path.join(dir, "x.md"));
    const file = { diskPath: "x.md", relPath: "x.md", mtimeMs: 0, size: 0 };
    await readVaultEntry(dir, file);
    for (let i = 1; i <= 1100; i++) await readVaultEntry(dir, { ...file, mtimeMs: i });
    warn.mockClear();
    // mtime 0 was evicted when the set was cleared, so it warns again.
    await readVaultEntry(dir, file);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("readAllEntries skips a bad file and still returns the others", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    fs.writeFileSync(path.join(dir, "a.md"), "# a");
    fs.writeFileSync(path.join(dir, "pic.png"), "x");
    const entries = await readAllEntries(dir);
    expect(entries.map((e) => `${e.kind}:${e.relPath}`).sort()).toEqual([
      "asset:pic.png",
      "note:a.md",
    ]);
  });

  it("mapWithConcurrency never exceeds the limit and keeps order", async () => {
    let inFlight = 0;
    let peak = 0;
    const items = Array.from({ length: 50 }, (_, i) => i);
    const out = await mapWithConcurrency(items, 4, async (n) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 2));
      inFlight--;
      return n * 2;
    });
    expect(peak).toBeLessThanOrEqual(4);
    expect(peak).toBeGreaterThan(1);
    expect(out).toEqual(items.map((n) => n * 2));
  });

  it("mapWithConcurrency propagates a rejection and starts no new item after it", async () => {
    const called: number[] = [];
    await expect(
      mapWithConcurrency([1, 2, 3, 4, 5], 1, async (n) => {
        called.push(n);
        if (n === 2) throw new Error("boom");
        return n;
      })
    ).rejects.toThrow("boom");
    expect(called).toEqual([1, 2]);
  });

  it("mapWithConcurrency with several workers stops handing out items after a failure", async () => {
    const called: number[] = [];
    await expect(
      mapWithConcurrency([1, 2, 3, 4, 5, 6], 2, async (n) => {
        called.push(n);
        if (n === 1) throw new Error("boom");
        await new Promise((r) => setTimeout(r, 5));
        return n;
      })
    ).rejects.toThrow("boom");
    await new Promise((r) => setTimeout(r, 40));
    expect(called).toEqual([1, 2]);
  });

  it("mapWithConcurrency handles empty input and limit above length", async () => {
    expect(await mapWithConcurrency([], 8, async (n: number) => n)).toEqual([]);
    expect(await mapWithConcurrency([1, 2], 50, async (n) => n + 1)).toEqual([2, 3]);
  });

  it("scanVaultFiles never escapes the root via under", async () => {
    const outer = fs.mkdtempSync(path.join(os.tmpdir(), "vault-outer-"));
    try {
      const root = path.join(outer, "root");
      fs.mkdirSync(path.join(root, ".obsidian"), { recursive: true });
      fs.writeFileSync(path.join(root, ".obsidian", "x.md"), "x");
      fs.mkdirSync(path.join(outer, "b"));
      fs.writeFileSync(path.join(outer, "b", "leak.md"), "x");
      fs.writeFileSync(path.join(outer, "leak.md"), "x");
      for (const under of ["../", "..", ".obsidian/x", ".obsidian", "a/../../b", "./", "a//b"]) {
        expect(await scanVaultFiles(root, under)).toEqual([]);
      }
    } finally {
      fs.rmSync(outer, { recursive: true, force: true });
    }
  });
});
