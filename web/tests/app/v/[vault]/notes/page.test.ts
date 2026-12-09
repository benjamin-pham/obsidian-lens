import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  root: "",
  getVaultIndex: vi.fn(),
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
}));

vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/navigation", () => ({ notFound: mocks.notFound }));
// Real registry, pointed at a temp knowledge root holding two vaults.
vi.mock("@/lib/obsidian/vault-registry", async (orig) => {
  const real = await orig<typeof import("@/lib/obsidian/vault-registry")>();
  mocks.getVaultIndex.mockImplementation((name: string) =>
    real.getVaultIndex(name, mocks.root)
  );
  return {
    ...real,
    listVaults: () => real.listVaults(mocks.root),
    resolveVaultDir: (name: string) => real.resolveVaultDir(name, mocks.root),
    getVaultIndex: mocks.getVaultIndex,
  };
});

import { generateMetadata, generateStaticParams } from "@/app/v/[vault]/notes/[[...slug]]/page";
import { generateStaticParams as layoutStaticParams } from "@/app/v/[vault]/layout";
import { closeAllVaultServices } from "@/lib/obsidian/vault-registry";

async function write(file: string, content: string) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content);
}

beforeAll(async () => {
  mocks.root = await fs.mkdtemp(path.join(os.tmpdir(), "vault-pages-"));
  await write(path.join(mocks.root, "demo", "a.md"), "# A\n");
  await write(path.join(mocks.root, "demo", "f", "b.md"), "# B\n");
  await write(
    path.join(mocks.root, "demo", "board.canvas"),
    JSON.stringify({ nodes: [], edges: [] })
  );
  await write(path.join(mocks.root, "Sổ tay", "x.md"), "---\ntitle: Ghi chú X\n---\nX\n");
  await fs.mkdir(path.join(mocks.root, ".obsidian"));
});

afterAll(async () => {
  closeAllVaultServices();
  await fs.rm(mocks.root, { recursive: true, force: true });
});

afterEach(() => {
  mocks.notFound.mockClear();
});

const params = (vault: string, slug?: string[]) =>
  ({ params: Promise.resolve({ vault, slug }) }) as never;

describe("vault layout generateStaticParams", () => {
  it("returns one entry per vault", async () => {
    expect(await layoutStaticParams()).toEqual([{ vault: "demo" }, { vault: "Sổ tay" }]);
  });
});

describe("notes page generateStaticParams", () => {
  it("lists every note/canvas of every vault plus each vault root", async () => {
    const result = await generateStaticParams();
    expect(result).toEqual(
      expect.arrayContaining([
        { vault: "demo", slug: [] },
        { vault: "demo", slug: ["a"] },
        { vault: "demo", slug: ["f", "b"] },
        { vault: "demo", slug: ["board.canvas"] },
        { vault: "Sổ tay", slug: [] },
        { vault: "Sổ tay", slug: ["x"] },
      ])
    );
    expect(result).toHaveLength(6);
  });

  it("only lists the parent's vault when called per layout param", async () => {
    const result = await generateStaticParams({ params: { vault: "Sổ tay" } });
    expect(result).toEqual([
      { vault: "Sổ tay", slug: [] },
      { vault: "Sổ tay", slug: ["x"] },
    ]);
  });
});

describe("vault names containing %", () => {
  const percentVaults = ["100% notes", "a%41"];

  beforeAll(async () => {
    for (const v of percentVaults) await write(path.join(mocks.root, v, "n.md"), "# N\n");
  });

  afterAll(async () => {
    closeAllVaultServices();
    for (const v of percentVaults) {
      await fs.rm(path.join(mocks.root, v), { recursive: true, force: true });
    }
  });

  it("generateStaticParams uses the raw parent vault name (no decoding)", async () => {
    for (const vault of percentVaults) {
      expect(await generateStaticParams({ params: { vault } })).toEqual([
        { vault, slug: [] },
        { vault, slug: ["n"] },
      ]);
    }
  });

  it("page params arrive percent-encoded and are decoded exactly once", async () => {
    // Next 16.5 passes page segment params as encodeURIComponent(value).
    const meta = await generateMetadata(params(encodeURIComponent("100% notes"), ["n"]));
    expect(meta.title).toBe("n — 100% notes");
    const a41 = await generateMetadata(params(encodeURIComponent("a%41"), ["n"]));
    expect(a41.title).toBe("n — a%41");
  });
});

describe("notes page generateMetadata", () => {
  it("titles the note with the vault name", async () => {
    const meta = await generateMetadata(params("demo", ["a"]));
    expect(meta.title).toBe("a — demo");
  });

  it("decodes an encoded Vietnamese vault param", async () => {
    const meta = await generateMetadata(
      params(encodeURIComponent("Sổ tay".normalize("NFD")), ["x"])
    );
    expect(meta.title).toBe("Ghi chú X — Sổ tay");
  });

  it("calls notFound for an unknown vault", async () => {
    await expect(generateMetadata(params("nope", ["a"]))).rejects.toThrow("NEXT_NOT_FOUND");
    expect(mocks.notFound).toHaveBeenCalled();
  });

  it("calls notFound for a traversal vault param", async () => {
    await expect(generateMetadata(params("%2E%2E", ["a"]))).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(generateMetadata(params("%E0%A4%A", ["a"]))).rejects.toThrow("NEXT_NOT_FOUND");
  });
});
