import { afterEach, describe, expect, it, vi } from "vitest";
import { notFound } from "next/navigation";

// The routes' catch blocks must hand Next.js control-flow errors back to Next
// (unstable_rethrow) instead of turning them into a 500.
const loader = vi.hoisted(() => ({ error: undefined as unknown }));
vi.mock("@/lib/obsidian/vault-service", () => ({
  getVaultIndex: async () => {
    throw loader.error;
  },
}));

import { GET as searchGET } from "@/app/api/search/route";
import { GET as notesGET } from "@/app/api/notes/[...slug]/route";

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
    await expect(searchGET(new Request("http://localhost/api/search?q=x"))).rejects.toBe(loader.error);
    expect(errSpy).not.toHaveBeenCalled();
  });

  it("notes route", async () => {
    loader.error = controlFlowError();
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(
      notesGET(new Request("http://localhost/api/notes/a"), {
        params: Promise.resolve({ slug: ["a"] }),
      })
    ).rejects.toBe(loader.error);
    expect(errSpy).not.toHaveBeenCalled();
  });

  it("ordinary errors still become a 500 no-store", async () => {
    loader.error = new Error("boom");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await searchGET(new Request("http://localhost/api/search?q=x"));
    expect(res.status).toBe(500);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const res2 = await notesGET(new Request("http://localhost/api/notes/a"), {
      params: Promise.resolve({ slug: ["a"] }),
    });
    expect(res2.status).toBe(500);
    expect(res2.headers.get("cache-control")).toBe("no-store");
  });
});
