import { afterEach, describe, expect, it, vi } from "vitest";
import { notFound } from "next/navigation";

// The routes' catch blocks must hand Next.js control-flow errors back to Next
// (unstable_rethrow) instead of turning them into a 500.
const loader = vi.hoisted(() => ({ error: undefined as unknown }));
vi.mock("@/lib/obsidian/vault-registry", () => ({
  VaultNotFoundError: class VaultNotFoundError extends Error {},
  getVaultIndex: async () => {
    throw loader.error;
  },
  resolveVaultDir: async () => "/unused",
}));

import { GET as searchGET } from "@/app/api/v/[vault]/search/route";
import { GET as assetsGET } from "@/app/api/v/[vault]/assets/[...path]/route";
import { GET as notesGET } from "@/app/api/v/[vault]/notes/[...slug]/route";

function controlFlowError(): unknown {
  try {
    notFound();
  } catch (error) {
    return error;
  }
  throw new Error("notFound() did not throw");
}

describe("API routes rethrow Next.js control-flow errors", () => {
  afterEach(() => vi.restoreAllMocks());

  it("search route", async () => {
    loader.error = controlFlowError();
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(searchGET(new Request("http://localhost/api/v/demo/search?q=x"), {
        params: Promise.resolve({ vault: "demo" }),
      })).rejects.toBe(loader.error);
    expect(errSpy).not.toHaveBeenCalled();
  });

  it("notes route", async () => {
    loader.error = controlFlowError();
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(
      notesGET(new Request("http://localhost/api/v/demo/notes/a"), {
        params: Promise.resolve({ vault: "demo", slug: ["a"] }),
      })
    ).rejects.toBe(loader.error);
    expect(errSpy).not.toHaveBeenCalled();
  });

  it("assets route", async () => {
    loader.error = controlFlowError();
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(
      assetsGET(new Request("http://localhost/api/v/demo/assets/a.png"), {
        params: Promise.resolve({ vault: "demo", path: ["a.png"] }),
      })
    ).rejects.toBe(loader.error);
    expect(errSpy).not.toHaveBeenCalled();
  });

  it("ordinary errors still become a 500 no-store", async () => {
    loader.error = new Error("boom");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await searchGET(new Request("http://localhost/api/v/demo/search?q=x"), {
        params: Promise.resolve({ vault: "demo" }),
      });
    expect(res.status).toBe(500);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const res2 = await notesGET(new Request("http://localhost/api/v/demo/notes/a"), {
      params: Promise.resolve({ vault: "demo", slug: ["a"] }),
    });
    expect(res2.status).toBe(500);
    expect(res2.headers.get("cache-control")).toBe("no-store");
  });
});
