import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  __setBeforeVerifyHookForTest,
  __setProcAvailableForTest,
  openWithinRoot,
} from "@/lib/obsidian/safe-open";

let base: string;
let root: string;
let outside: string;

async function readAndClose(h: import("node:fs/promises").FileHandle | null) {
  expect(h).not.toBeNull();
  try {
    return await h!.readFile("utf8");
  } finally {
    await h!.close();
  }
}

beforeEach(async () => {
  base = await fs.mkdtemp(path.join(os.tmpdir(), "safe-open-"));
  root = await fs.realpath(await fs.mkdir(path.join(base, "root"), { recursive: true }).then(() => path.join(base, "root")));
  outside = path.join(base, "outside");
  await fs.mkdir(outside);
  await fs.writeFile(path.join(outside, "f.md"), "OUTSIDE");
  await fs.writeFile(path.join(root, "a.md"), "inside-a");
  await fs.mkdir(path.join(root, "sub"));
  await fs.writeFile(path.join(root, "sub", "f.md"), "INSIDE");
});

afterEach(async () => {
  __setBeforeVerifyHookForTest(null);
  __setProcAvailableForTest(null);
  await fs.rm(base, { recursive: true, force: true });
});

// Run every behavior on both the /proc path and the realpath+dev/ino fallback.
describe.each([
  ["proc", null],
  ["fallback", false],
] as const)("openWithinRoot (%s verification)", (_name, procFlag) => {
  beforeEach(() => __setProcAvailableForTest(procFlag));

  it("opens a regular file inside root", async () => {
    expect(await readAndClose(await openWithinRoot(root, "a.md"))).toBe("inside-a");
    expect(await readAndClose(await openWithinRoot(root, "sub/f.md"))).toBe("INSIDE");
  });

  it("rejects a leaf symlink", async () => {
    await fs.symlink(path.join(outside, "f.md"), path.join(root, "leaf.md"));
    expect(await openWithinRoot(root, "leaf.md")).toBeNull();
  });

  it("rejects .. / absolute / NUL", async () => {
    expect(await openWithinRoot(root, "../x")).toBeNull();
    expect(await openWithinRoot(root, "sub/../../x")).toBeNull();
    expect(await openWithinRoot(root, "/etc/passwd")).toBeNull();
    expect(await openWithinRoot(root, "a\0b")).toBeNull();
  });

  it("rejects a parent directory that is a symlink to outside root", async () => {
    await fs.symlink(outside, path.join(root, "evil"));
    expect(await openWithinRoot(root, "evil/f.md")).toBeNull();
  });

  it("works when the vault root itself is reached through a symlink", async () => {
    const link = path.join(base, "rootlink");
    await fs.symlink(root, link);
    const realRoot = await fs.realpath(link);
    expect(await readAndClose(await openWithinRoot(realRoot, "a.md"))).toBe("inside-a");
  });

  it("rejects a directory", async () => {
    expect(await openWithinRoot(root, "sub")).toBeNull();
  });

  it("returns null for a missing file or a file-as-directory path", async () => {
    expect(await openWithinRoot(root, "nope.md")).toBeNull();
    expect(await openWithinRoot(root, "a.md/x")).toBeNull();
  });
});

describe("openWithinRoot parent swapped after open", () => {
  it("proc: binds the check to the opened file, never returning outside content", async () => {
    __setBeforeVerifyHookForTest(async () => {
      await fs.rename(path.join(root, "sub"), path.join(root, "sub-real"));
      await fs.symlink(outside, path.join(root, "sub"));
    });
    const h = await openWithinRoot(root, "sub/f.md");
    expect(await readAndClose(h)).toBe("INSIDE");
  });

  it("fallback: swap is detected and yields null", async () => {
    __setProcAvailableForTest(false);
    __setBeforeVerifyHookForTest(async () => {
      await fs.rename(path.join(root, "sub"), path.join(root, "sub-real"));
      await fs.symlink(outside, path.join(root, "sub"));
    });
    expect(await openWithinRoot(root, "sub/f.md")).toBeNull();
  });
});
