import { afterEach, describe, expect, it, vi } from "vitest";

const { getVaultIndex } = vi.hoisted(() => ({ getVaultIndex: vi.fn(() => Promise.resolve({})) }));
vi.mock("@/lib/obsidian/vault-service", () => ({ getVaultIndex }));

import { register } from "@/instrumentation";

describe("instrumentation register()", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    getVaultIndex.mockClear();
  });

  it("warms up the vault index on the Node.js runtime", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("NEXT_PHASE", "phase-production-server");
    await register();
    expect(getVaultIndex).toHaveBeenCalledTimes(1);
  });

  it("skips the warm-up on the edge runtime", async () => {
    vi.stubEnv("NEXT_RUNTIME", "edge");
    await register();
    expect(getVaultIndex).not.toHaveBeenCalled();
  });

  it("skips the warm-up during `next build` (NEXT_PHASE=phase-production-build)", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("NEXT_PHASE", "phase-production-build");
    await register();
    expect(getVaultIndex).not.toHaveBeenCalled();
  });
});
