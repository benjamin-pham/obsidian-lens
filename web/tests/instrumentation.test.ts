import { afterEach, describe, expect, it, vi } from "vitest";

const { getVaultIndex, listVaults } = vi.hoisted(() => ({
  getVaultIndex: vi.fn<(name: string) => Promise<unknown>>(() => Promise.resolve({})),
  listVaults: vi.fn(() => Promise.resolve([{ name: "demo" }, { name: "Dự án" }])),
}));
vi.mock("@/lib/obsidian/vault-registry", () => ({ getVaultIndex, listVaults }));

import { register } from "@/instrumentation";

async function flush(): Promise<void> {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}

describe("instrumentation register()", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    getVaultIndex.mockClear();
    listVaults.mockClear();
  });

  it("warms up every vault's index on the Node.js runtime", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("NEXT_PHASE", "phase-production-server");
    await register();
    await flush();
    expect(listVaults).toHaveBeenCalledTimes(1);
    expect(getVaultIndex).toHaveBeenCalledTimes(2);
    expect(getVaultIndex).toHaveBeenCalledWith("demo");
    expect(getVaultIndex).toHaveBeenCalledWith("Dự án");
  });

  it("one vault failing does not stop the others and is logged per vault", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("NEXT_PHASE", "phase-production-server");
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    getVaultIndex.mockImplementationOnce(() => Promise.reject(new Error("boom")));
    await register();
    await flush();
    expect(getVaultIndex).toHaveBeenCalledTimes(2);
    expect(getVaultIndex).toHaveBeenCalledWith("Dự án");
    expect(errSpy).toHaveBeenCalledTimes(1);
    expect(String(errSpy.mock.calls[0][0])).toContain("demo");
  });

  it("does not block startup on the warm-up", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("NEXT_PHASE", "phase-production-server");
    let release!: () => void;
    getVaultIndex.mockImplementation(() => new Promise((resolve) => { release = () => resolve({}); }));
    await register(); // resolves while the warm-up is still pending
    await flush();
    release();
    getVaultIndex.mockImplementation(() => Promise.resolve({}));
  });

  it("a failing listVaults() is logged, not thrown", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("NEXT_PHASE", "phase-production-server");
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    listVaults.mockImplementationOnce(() => Promise.reject(new Error("EACCES")));
    await expect(register()).resolves.toBeUndefined();
    await flush();
    expect(getVaultIndex).not.toHaveBeenCalled();
    expect(errSpy).toHaveBeenCalledTimes(1);
  });

  it("skips the warm-up on the edge runtime", async () => {
    vi.stubEnv("NEXT_RUNTIME", "edge");
    await register();
    await flush();
    expect(listVaults).not.toHaveBeenCalled();
    expect(getVaultIndex).not.toHaveBeenCalled();
  });

  it("skips the warm-up during `next build` (NEXT_PHASE=phase-production-build)", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("NEXT_PHASE", "phase-production-build");
    await register();
    await flush();
    expect(listVaults).not.toHaveBeenCalled();
    expect(getVaultIndex).not.toHaveBeenCalled();
  });
});
