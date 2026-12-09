import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Next compiles instrumentation.ts in its own module layer, so the service
 * (created by the warm-up) and the pages run different copies of the vault
 * modules. vi.resetModules() reproduces that: per-note and per-snapshot caches
 * filled by one module instance must be visible to a fresh one.
 */
describe("vault caches are process-global (shared across module instances)", () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "vault-caches-"));
    fs.writeFileSync(path.join(dir, "t.md"), "---\ntitle: Quasar Nebula\n---\nTarget [[o]]");
    fs.writeFileSync(path.join(dir, "hit.md"), "A Quasar nebula appears here. #tag");
    fs.writeFileSync(path.join(dir, "o.md"), "# Other\n[[t]]");
  });
  afterEach(() => {
    vi.doUnmock("@/lib/obsidian/vault-entry");
    vi.resetModules();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("a fresh module instance finds parse-time mention info, resolver tables and assembly caches", async () => {
    const scan1 = await import("@/lib/obsidian/vault-scan");
    const assemble1 = await import("@/lib/obsidian/vault-assemble");
    const link1 = await import("@/lib/obsidian/link-resolver");
    const mentions1 = await import("@/lib/obsidian/unlinked-mentions");
    const entries = await scan1.readAllEntries(dir);
    const index = assemble1.assembleVaultIndex(entries);
    const tables = link1.linkResolverTablesOf(index);
    expect(tables).toBeDefined();
    const mentionsBefore = mentions1.computeUnlinkedMentions(index, "o");

    vi.resetModules();
    // Fresh instances; the tokenizer of the fresh instance is observed.
    vi.doMock("@/lib/obsidian/vault-entry", async (orig) => {
      const actual = await orig<typeof import("@/lib/obsidian/vault-entry")>();
      return { ...actual, tokenizeForMentions: vi.fn(actual.tokenizeForMentions) };
    });
    const entry2 = await import("@/lib/obsidian/vault-entry");
    const link2 = await import("@/lib/obsidian/link-resolver");
    const mentions2 = await import("@/lib/obsidian/unlinked-mentions");
    const assemble2 = await import("@/lib/obsidian/vault-assemble");
    expect(link2).not.toBe(link1);
    expect(mentions2).not.toBe(mentions1);

    // Parse-time mention info written by the first instance.
    for (const note of Object.values(index.notesBySlug)) {
      expect(entry2.getParsedMentionInfo(note), note.slug).toBeDefined();
    }
    // Resolver tables built by the first instance's assembly.
    expect(link2.linkResolverTablesOf(index)).toBe(tables);

    // Mentions through the fresh instance: only the term is tokenized, never
    // a source note (no fallback tokenization of the whole vault).
    const tok = vi.mocked(entry2.tokenizeForMentions);
    tok.mockClear();
    const res = mentions2.computeUnlinkedMentions(index, "t");
    expect(res.map((m) => m.sourceSlug)).toEqual(["hit"]);
    expect(tok.mock.calls.map((c) => c[0])).toEqual(["Quasar Nebula"]);
    // Per-snapshot result cache is shared too.
    expect(mentions2.computeUnlinkedMentions(index, "o")).toBe(mentionsBefore);

    // Assembly in the fresh instance reuses the first instance's caches.
    const next = assemble2.assembleVaultIndex(entries, index);
    expect(next.tree).toBe(index.tree);
    expect(next.tagTree).toBe(index.tagTree);
    expect(next.outgoingLinksBySlug["o"]).toBe(index.outgoingLinksBySlug["o"]);
    expect(link2.linkResolverTablesOf(next)).toBe(tables);
  });
});
