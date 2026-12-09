import { afterEach, describe, expect, it, vi } from "vitest";
import type { VaultIndex } from "@/lib/obsidian/types";

const mocks = vi.hoisted(() => ({
  getVaultIndex: vi.fn(),
  buildVaultIndex: vi.fn(),
}));

vi.mock("@/components/obsidian/vault-page", () => ({
  VaultNotePage: () => null,
  decodeSlugSegments: (slug?: string[]) => (slug ?? []).join("/"),
  getCachedVaultIndex: vi.fn(),
  resolveHomeNote: vi.fn(),
}));
vi.mock("@/lib/obsidian/vault-service", () => ({ getVaultIndex: mocks.getVaultIndex }));
vi.mock("@/lib/obsidian/vault", async (orig) => ({
  ...(await orig<typeof import("@/lib/obsidian/vault")>()),
  buildVaultIndex: mocks.buildVaultIndex,
}));

import { generateStaticParams } from "@/app/(workspace)/notes/[[...slug]]/page";

describe("notes page generateStaticParams", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("lists slugs from the shared service snapshot, not a full rebuild", async () => {
    // `next dev` calls generateStaticParams on every navigation.
    const index = {
      notesBySlug: { a: {}, "f/b": {} },
      canvasesBySlug: { "board.canvas": {} },
    } as unknown as VaultIndex;
    mocks.getVaultIndex.mockResolvedValue(index);
    expect(await generateStaticParams()).toEqual([
      { slug: [] },
      { slug: ["a"] },
      { slug: ["f", "b"] },
      { slug: ["board.canvas"] },
    ]);
    expect(mocks.getVaultIndex).toHaveBeenCalledTimes(1);
    expect(mocks.buildVaultIndex).not.toHaveBeenCalled();
  });
});
