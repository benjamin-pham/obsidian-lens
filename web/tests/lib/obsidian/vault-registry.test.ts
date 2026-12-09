import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VaultIndexService } from "@/lib/obsidian/vault-service";

// Wrap the real factory so the registry's calls can be counted and the
// services it creates inspected.
const created = vi.hoisted(() => ({ services: [] as VaultIndexService[] }));
vi.mock("@/lib/obsidian/vault-service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/obsidian/vault-service")>();
  return {
    ...actual,
    createVaultIndexService: vi.fn((options: Parameters<typeof actual.createVaultIndexService>[0]) => {
      const svc = actual.createVaultIndexService(options);
      created.services.push(svc);
      return svc;
    }),
  };
});

import { createVaultIndexService } from "@/lib/obsidian/vault-service";
import {
  KNOWLEDGE_ROOT,
  VaultNotFoundError,
  closeAllVaultServices,
  getVaultIndex,
  getVaultIndexService,
  listVaults,
  resolveVaultDir,
} from "@/lib/obsidian/vault-registry";

const NFC_NAME = "Dự án";
const NFD_NAME = NFC_NAME.normalize("NFD");

let tmp: string;
let root: string;
let outside: string;

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vault-registry-"));
  root = path.join(tmp, "knowledge");
  outside = path.join(tmp, "outside");
  fs.mkdirSync(root);
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, "secret.md"), "# Secret\n");
  fs.mkdirSync(path.join(root, "demo"));
  fs.writeFileSync(path.join(root, "demo", "Hello.md"), "# Hello\n");
  fs.mkdirSync(path.join(root, NFD_NAME));
  fs.mkdirSync(path.join(root, ".hidden"));
  fs.writeFileSync(path.join(root, "file.md"), "# File\n");
  fs.symlinkSync(outside, path.join(root, "link"), "dir");
  vi.mocked(createVaultIndexService).mockClear();
  created.services.length = 0;
});

afterEach(async () => {
  closeAllVaultServices();
  await Promise.all(created.services.map((svc) => svc.whenIdle().catch(() => {})));
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe("KNOWLEDGE_ROOT", () => {
  it("is ../knowledge relative to the working directory", () => {
    expect(KNOWLEDGE_ROOT).toBe(path.resolve(process.cwd(), "../knowledge"));
  });
});

describe("listVaults", () => {
  it("lists real, non-dot directories by NFC name in localeCompare order", async () => {
    const vaults = await listVaults(root);
    expect(vaults).toEqual([{ name: "demo" }, { name: NFC_NAME.normalize("NFC") }]);
    expect(vaults[1].name).not.toBe(NFD_NAME);
  });

  it("returns [] for a missing root", async () => {
    expect(await listVaults(path.join(tmp, "missing"))).toEqual([]);
  });

  it("re-reads the root on every call", async () => {
    fs.mkdirSync(path.join(root, "added"));
    expect((await listVaults(root)).map((v) => v.name)).toEqual(["added", "demo", NFC_NAME.normalize("NFC")]);
  });
});

describe("resolveVaultDir", () => {
  it("resolves a vault name to root/<name>", async () => {
    expect(await resolveVaultDir("demo", root)).toBe(path.join(root, "demo"));
  });

  it("matches an NFC name against an NFD folder and returns the on-disk name", async () => {
    const dir = await resolveVaultDir(NFC_NAME, root);
    expect(dir).toBe(path.join(root, NFD_NAME));
    expect(dir).not.toBe(path.join(root, NFC_NAME));
  });

  it.each(["", ".", "..", "a/b", "a\\b", "a\0", ".hidden", "file.md", "link", "nope", "../knowledge/demo", "demo/"])(
    "rejects %j",
    async (name) => {
      expect(await resolveVaultDir(name, root)).toBeNull();
    }
  );

  it("returns null for a missing root", async () => {
    expect(await resolveVaultDir("demo", path.join(tmp, "missing"))).toBeNull();
  });
});

describe("getVaultIndex / getVaultIndexService", () => {
  it("creates one service per vault and stamps the vault name", async () => {
    const first = await getVaultIndex("demo", root);
    const second = await getVaultIndex("demo", root);
    expect(createVaultIndexService).toHaveBeenCalledTimes(1);
    expect(vi.mocked(createVaultIndexService).mock.calls[0][0]).toMatchObject({
      root: path.join(root, "demo"),
      vault: "demo",
    });
    expect(first.vault).toBe("demo");
    expect(second.vault).toBe("demo");
    expect(Object.keys(first.notesBySlug)).toContain("Hello");
    expect(await getVaultIndexService("demo", root)).toBe(created.services[0]);
  });

  it("concurrent first calls share one service", async () => {
    await Promise.all([getVaultIndex("demo", root), getVaultIndex("demo", root)]);
    expect(createVaultIndexService).toHaveBeenCalledTimes(1);
  });

  it("NFC and NFD spellings share the service of the on-disk folder", async () => {
    const a = await getVaultIndexService(NFC_NAME, root);
    const b = await getVaultIndexService(NFD_NAME, root);
    expect(a).not.toBeNull();
    expect(a).toBe(b);
    expect(createVaultIndexService).toHaveBeenCalledTimes(1);
    expect(vi.mocked(createVaultIndexService).mock.calls[0][0].root).toBe(path.join(root, NFD_NAME));
    expect(vi.mocked(createVaultIndexService).mock.calls[0][0].vault).toBe(NFC_NAME.normalize("NFC"));
  });

  it("stamps the NFC vault name on the index of an NFD folder", async () => {
    const index = await getVaultIndex(NFC_NAME, root);
    expect(index.vault).toBe(NFC_NAME.normalize("NFC"));
    expect(index.vault).not.toBe(NFD_NAME);
    expect((await getVaultIndex(NFD_NAME, root)).vault).toBe(NFC_NAME.normalize("NFC"));
  });

  it("keeps separate services per vault", async () => {
    fs.mkdirSync(path.join(root, "other"));
    const a = await getVaultIndex("demo", root);
    const b = await getVaultIndex("other", root);
    expect(createVaultIndexService).toHaveBeenCalledTimes(2);
    expect(a.vault).toBe("demo");
    expect(b.vault).toBe("other");
  });

  it("unknown vault: getVaultIndexService → null, getVaultIndex rejects VaultNotFoundError", async () => {
    expect(await getVaultIndexService("nope", root)).toBeNull();
    await expect(getVaultIndex("nope", root)).rejects.toBeInstanceOf(VaultNotFoundError);
    await expect(getVaultIndex("..", root)).rejects.toBeInstanceOf(VaultNotFoundError);
    await expect(getVaultIndex("link", root)).rejects.toBeInstanceOf(VaultNotFoundError);
    expect(createVaultIndexService).not.toHaveBeenCalled();
  });

  it("VaultNotFoundError carries no disk path", async () => {
    const error = await getVaultIndex("nope", root).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(VaultNotFoundError);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).not.toContain(root);
  });

  it("closes and drops the service of a vault deleted from disk", async () => {
    await getVaultIndex("demo", root);
    const svc = created.services[0];
    const closeSpy = vi.spyOn(svc, "close");
    await svc.whenIdle();
    fs.rmSync(path.join(root, "demo"), { recursive: true, force: true });

    await expect(getVaultIndex("demo", root)).rejects.toBeInstanceOf(VaultNotFoundError);
    expect(closeSpy).toHaveBeenCalledTimes(1);

    // Re-created later: a fresh service, the old one is not reused.
    fs.mkdirSync(path.join(root, "demo"));
    await getVaultIndex("demo", root);
    expect(createVaultIndexService).toHaveBeenCalledTimes(2);
    expect(await getVaultIndexService("demo", root)).toBe(created.services[1]);
  });

  it("closes a deleted NFD vault looked up by its NFC name", async () => {
    await getVaultIndexService(NFC_NAME, root);
    const closeSpy = vi.spyOn(created.services[0], "close");
    fs.rmSync(path.join(root, NFD_NAME), { recursive: true, force: true });
    expect(await getVaultIndexService(NFC_NAME, root)).toBeNull();
    expect(closeSpy).toHaveBeenCalledTimes(1);
  });

  it("services survive module reloads (process-global map)", async () => {
    const svc = await getVaultIndexService("demo", root);
    vi.resetModules();
    const mod2 = await import("@/lib/obsidian/vault-registry");
    expect(await mod2.getVaultIndexService("demo", root)).toBe(svc);
  });

  it("watches the vault folder outside `next build`", async () => {
    await getVaultIndexService("demo", root);
    expect(vi.mocked(createVaultIndexService).mock.calls[0][0].watch).toBe(true);
  });

  it("starts no watcher during `next build` (NEXT_PHASE=phase-production-build)", async () => {
    vi.stubEnv("NEXT_PHASE", "phase-production-build");
    const watchSpy = vi.spyOn(fs, "watch");
    await getVaultIndexService("demo", root);
    expect(vi.mocked(createVaultIndexService).mock.calls[0][0].watch).toBe(false);
    expect(watchSpy).not.toHaveBeenCalled();
  });

  it("closeAllVaultServices closes every service", async () => {
    fs.mkdirSync(path.join(root, "other"));
    await getVaultIndexService("demo", root);
    await getVaultIndexService("other", root);
    const spies = created.services.map((svc) => vi.spyOn(svc, "close"));
    closeAllVaultServices();
    for (const spy of spies) expect(spy).toHaveBeenCalledTimes(1);
    await getVaultIndexService("demo", root);
    expect(createVaultIndexService).toHaveBeenCalledTimes(3);
  });
});
