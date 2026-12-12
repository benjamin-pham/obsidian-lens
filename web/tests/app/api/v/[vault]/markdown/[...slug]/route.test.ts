import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createNoteMarkdownGetHandler } from "@/app/api/v/[vault]/markdown/[...slug]/route";
import { closeAllVaultServices, getVaultIndex } from "@/lib/obsidian/vault-registry";

function write(root: string, relPath: string, content: string) {
  const full = path.join(root, relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, "utf8");
}

describe("note markdown API route", () => {
  let tmpRoot: string;
  let knowledgeRoot: string;

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "knowledge-md-route-"));
    const webDir = path.join(tmpRoot, "web");
    knowledgeRoot = path.join(tmpRoot, "knowledge");
    fs.mkdirSync(webDir, { recursive: true });
    const vaultDir = path.join(knowledgeRoot, "demo");
    write(vaultDir, "Dự án/Plan.md", "---\ntitle: Plan\n_secret: s\n---\n# Goal\ng\n## Sub\ns\n# Next\nn\n");
    write(vaultDir, "Board.canvas", '{"nodes":[],"edges":[]}');
    vi.spyOn(process, "cwd").mockReturnValue(webDir);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    closeAllVaultServices();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  const call = (slug: string[], query = "", vault = "demo") =>
    createNoteMarkdownGetHandler((v) => getVaultIndex(v, knowledgeRoot))(
      new Request(`http://localhost/api/v/demo/markdown/x${query}`),
      { params: Promise.resolve({ vault, slug }) }
    );

  it("returns the whole note as text/markdown without private frontmatter", async () => {
    const res = await call(["D%E1%BB%B1%20%C3%A1n", "Plan"]);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe("no-store");
    const text = await res.text();
    expect(text).toContain("title: Plan");
    expect(text).not.toContain("_secret");
    expect(text).toContain("# Goal\ng\n## Sub\ns\n# Next\nn\n");
  });

  it("returns one section with ?section=", async () => {
    const res = await call(["Dự án", "Plan"], "?section=goal");
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("# Goal\ng\n## Sub\ns\n");
  });

  it("404 Section not found for an unknown section", async () => {
    const res = await call(["Dự án", "Plan"], "?section=nope");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Section not found" });
  });

  it.each([[["Board"]], [["Missing"]]])("404 Note not found for %j", async (slug) => {
    const res = await call(slug);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Note not found" });
  });

  it("404 for an unknown vault", async () => {
    const res = await call(["Dự án", "Plan"], "", "nope");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Vault not found" });
  });
});
