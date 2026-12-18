import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { notFound } from "next/navigation";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ knowledgeRoot: "" }));

vi.mock("@/lib/obsidian/vault-registry", async () => {
  const actual = await vi.importActual<typeof import("@/lib/obsidian/vault-registry")>(
    "@/lib/obsidian/vault-registry"
  );
  return {
    ...actual,
    resolveVaultDir: (vault: string) => actual.resolveVaultDir(vault, state.knowledgeRoot),
    getVaultIndex: (vault: string) => actual.getVaultIndex(vault, state.knowledgeRoot),
  };
});

import * as statusRoute from "@/app/api/v/[vault]/history/status/route";
import * as commitsRoute from "@/app/api/v/[vault]/history/commits/route";
import * as commitDetailRoute from "@/app/api/v/[vault]/history/commits/[sha]/route";
import * as diffRoute from "@/app/api/v/[vault]/history/diff/route";
import * as snapshotRoute from "@/app/api/v/[vault]/history/snapshot/route";
import { createStatusGetHandler } from "@/lib/git/api-helpers";
import { closeAllVaultServices } from "@/lib/obsidian/vault-registry";

const execFileAsync = promisify(execFile);

async function git(
  cwd: string,
  args: string[],
  envOverrides?: Record<string, string>
): Promise<string> {
  const { stdout } = await execFileAsync("git", ["-c", "core.quotepath=false", ...args], {
    cwd,
    env: { ...process.env, ...envOverrides },
    windowsHide: true,
  });
  return stdout.trim();
}

async function writeVaultFile(
  vaultDir: string,
  relPath: string,
  content: string | Buffer
): Promise<void> {
  const fullPath = path.join(vaultDir, ...relPath.split("/"));
  await fs.mkdir(path.dirname(fullPath), { recursive: true });
  await fs.writeFile(fullPath, content);
}

describe("Vault Git History API routes", () => {
  let tmpRoot: string;
  let gitVaultDir: string;
  let plainVaultDir: string;
  let commit1: string;
  let commit2DotfileOnly: string;
  let commit3: string;

  beforeAll(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "git-history-routes-"));
    state.knowledgeRoot = path.join(tmpRoot, "knowledge");
    gitVaultDir = path.join(state.knowledgeRoot, "git-vault");
    plainVaultDir = path.join(state.knowledgeRoot, "plain-vault");

    await fs.mkdir(gitVaultDir, { recursive: true });
    await fs.mkdir(plainVaultDir, { recursive: true });

    // Non-Git vault
    await writeVaultFile(plainVaultDir, "plain.md", "# Plain Note\n\nNo git here.\n");

    // Git vault
    await git(gitVaultDir, ["init"]);
    await git(gitVaultDir, ["config", "user.name", "Vault Author"]);
    await git(gitVaultDir, ["config", "user.email", "author@example.com"]);

    // Commit 1: note with frontmatter + wiki-link + heading + script tag, target note, .canvas, binary
    await writeVaultFile(gitVaultDir, "target.md", "# Target Note\n\nLinked target.\n");
    await writeVaultFile(
      gitVaultDir,
      "note.md",
      [
        "---",
        "title: History Note",
        "tags: [journal, history]",
        "date: 2026-01-10",
        "---",
        "",
        "## Section One",
        "",
        "See [[target]] for details.",
        "",
        "<script>alert('xss')</script>",
      ].join("\n")
    );
    await writeVaultFile(
      gitVaultDir,
      "board.canvas",
      JSON.stringify({ nodes: [], edges: [] }, null, 2)
    );
    await writeVaultFile(
      gitVaultDir,
      "image.png",
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01, 0x02])
    );
    await git(gitVaultDir, ["add", "-A"]);
    await git(gitVaultDir, ["commit", "-m", "Initial vault commit"], {
      GIT_AUTHOR_DATE: "2026-01-10T10:00:00Z",
      GIT_COMMITTER_DATE: "2026-01-10T10:00:00Z",
    });
    commit1 = await git(gitVaultDir, ["rev-parse", "HEAD"]);

    // Commit 2: dotfile-only change (.obsidian/app.json)
    await writeVaultFile(gitVaultDir, ".obsidian/app.json", '{"vimMode":true}\n');
    await git(gitVaultDir, ["add", "-A"]);
    await git(gitVaultDir, ["commit", "-m", "Update obsidian config only"], {
      GIT_AUTHOR_DATE: "2026-01-11T10:00:00Z",
      GIT_COMMITTER_DATE: "2026-01-11T10:00:00Z",
    });
    commit2DotfileOnly = await git(gitVaultDir, ["rev-parse", "HEAD"]);

    // Commit 3: modify note.md + .txt file
    await writeVaultFile(
      gitVaultDir,
      "note.md",
      [
        "---",
        "title: History Note v2",
        "tags: [journal]",
        "---",
        "",
        "## Section One",
        "",
        "Updated text linking to [[target]].",
        "",
        "## Section Two",
        "",
        "Added another line.",
      ].join("\n")
    );
    await writeVaultFile(gitVaultDir, "notes.txt", "Plain text note\nLine 2\n");
    await git(gitVaultDir, ["add", "-A"]);
    await git(gitVaultDir, ["commit", "-m", "Update note and add text file"], {
      GIT_AUTHOR_DATE: "2026-01-12T10:00:00Z",
      GIT_COMMITTER_DATE: "2026-01-12T10:00:00Z",
    });
    commit3 = await git(gitVaultDir, ["rev-parse", "HEAD"]);
  });

  afterAll(async () => {
    closeAllVaultServices();
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("only exports GET and does not export Next.js segment config (runtime or dynamic)", () => {
    for (const mod of [
      statusRoute,
      commitsRoute,
      commitDetailRoute,
      diffRoute,
      snapshotRoute,
    ]) {
      expect(Object.keys(mod)).toEqual(["GET"]);
      expect("runtime" in mod).toBe(false);
      expect("dynamic" in mod).toBe(false);
    }
  });

  describe("GET /api/v/[vault]/history/status", () => {
    it("returns repo status for git-vault, non-git status for plain-vault, and 404 for unknown vault", async () => {
      const resGit = await statusRoute.GET(
        new Request("http://localhost/api/v/git-vault/history/status"),
        { params: Promise.resolve({ vault: "git-vault" }) }
      );
      expect(resGit.status).toBe(200);
      expect(resGit.headers.get("cache-control")).toBe("no-store");
      const jsonGit = await resGit.json();
      expect(jsonGit.isGitRepo).toBe(true);
      expect(jsonGit.hasCommits).toBe(true);
      expect(jsonGit.headSha).toBe(commit3);
      expect(typeof jsonGit.branch).toBe("string");

      const resPlain = await statusRoute.GET(
        new Request("http://localhost/api/v/plain-vault/history/status"),
        { params: Promise.resolve({ vault: "plain-vault" }) }
      );
      expect(resPlain.status).toBe(200);
      expect(resPlain.headers.get("cache-control")).toBe("no-store");
      expect(await resPlain.json()).toEqual({ isGitRepo: false, hasCommits: false });

      const resUnknown = await statusRoute.GET(
        new Request("http://localhost/api/v/unknown-vault/history/status"),
        { params: Promise.resolve({ vault: "unknown-vault" }) }
      );
      expect(resUnknown.status).toBe(404);
      expect(resUnknown.headers.get("cache-control")).toBe("no-store");
      expect(await resUnknown.json()).toEqual({ error: "Vault not found" });
    });
  });

  describe("GET /api/v/[vault]/history/commits", () => {
    it("lists non-dotfile commits for git-vault and supports filtering", async () => {
      const res = await commitsRoute.GET(
        new Request("http://localhost/api/v/git-vault/history/commits"),
        { params: Promise.resolve({ vault: "git-vault" }) }
      );
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store");
      const json = await res.json();
      expect(json.hasMore).toBe(false);
      const shas = json.commits.map((c: { sha: string }) => c.sha);
      expect(shas).toEqual([commit3, commit1]);
      expect(shas).not.toContain(commit2DotfileOnly);

      const resPaged = await commitsRoute.GET(
        new Request("http://localhost/api/v/git-vault/history/commits?file=note.md&limit=1&skip=0"),
        { params: Promise.resolve({ vault: "git-vault" }) }
      );
      expect(resPaged.status).toBe(200);
      const jsonPaged = await resPaged.json();
      expect(jsonPaged.commits).toHaveLength(1);
      expect(jsonPaged.commits[0].sha).toBe(commit3);
      expect(jsonPaged.hasMore).toBe(true);
    });

    it("returns 404 for plain-vault and 400 for dotfile path or invalid limit/skip", async () => {
      const resPlain = await commitsRoute.GET(
        new Request("http://localhost/api/v/plain-vault/history/commits"),
        { params: Promise.resolve({ vault: "plain-vault" }) }
      );
      expect(resPlain.status).toBe(404);
      expect(resPlain.headers.get("cache-control")).toBe("no-store");

      const resDotfile = await commitsRoute.GET(
        new Request("http://localhost/api/v/git-vault/history/commits?file=.obsidian/app.json"),
        { params: Promise.resolve({ vault: "git-vault" }) }
      );
      expect(resDotfile.status).toBe(400);
      expect(resDotfile.headers.get("cache-control")).toBe("no-store");

      for (const query of ["limit=abc", "limit=-1", "skip=1.5"]) {
        const resBadNum = await commitsRoute.GET(
          new Request(`http://localhost/api/v/git-vault/history/commits?${query}`),
          { params: Promise.resolve({ vault: "git-vault" }) }
        );
        expect(resBadNum.status).toBe(400);
        expect(resBadNum.headers.get("cache-control")).toBe("no-store");
      }
    });
  });

  describe("GET /api/v/[vault]/history/commits/[sha]", () => {
    it("returns commit details and supports ?from= range", async () => {
      const res = await commitDetailRoute.GET(
        new Request(`http://localhost/api/v/git-vault/history/commits/${commit3}`),
        { params: Promise.resolve({ vault: "git-vault", sha: commit3 }) }
      );
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store");
      const json = await res.json();
      expect(json.commit.sha).toBe(commit3);
      expect(json.commit.subject).toBe("Update note and add text file");
      expect(json.files.map((f: { path: string }) => f.path)).toEqual(["note.md", "notes.txt"]);

      const resRange = await commitDetailRoute.GET(
        new Request(`http://localhost/api/v/git-vault/history/commits/${commit3}?from=${commit1}`),
        { params: Promise.resolve({ vault: "git-vault", sha: commit3 }) }
      );
      expect(resRange.status).toBe(200);
      const jsonRange = await resRange.json();
      expect(jsonRange.files.map((f: { path: string }) => f.path)).toEqual(["note.md", "notes.txt"]);
    });

    it("returns 400 for invalid SHA and 404 for missing SHA", async () => {
      const resInvalid = await commitDetailRoute.GET(
        new Request("http://localhost/api/v/git-vault/history/commits/--bad"),
        { params: Promise.resolve({ vault: "git-vault", sha: "--bad" }) }
      );
      expect(resInvalid.status).toBe(400);
      expect(resInvalid.headers.get("cache-control")).toBe("no-store");

      const resMissing = await commitDetailRoute.GET(
        new Request("http://localhost/api/v/git-vault/history/commits/deadbeef1234"),
        { params: Promise.resolve({ vault: "git-vault", sha: "deadbeef1234" }) }
      );
      expect(resMissing.status).toBe(404);
      expect(resMissing.headers.get("cache-control")).toBe("no-store");
    });
  });

  describe("GET /api/v/[vault]/history/diff", () => {
    it("returns structured file diff for valid file & to", async () => {
      const res = await diffRoute.GET(
        new Request(`http://localhost/api/v/git-vault/history/diff?file=note.md&to=${commit3}`),
        { params: Promise.resolve({ vault: "git-vault" }) }
      );
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store");
      const json = await res.json();
      expect(json.filePath).toBe("note.md");
      expect(json.toSha).toBe(commit3);
      expect(json.isBinary).toBe(false);
      expect(json.tooLarge).toBe(false);
      expect(json.additions).toBeGreaterThan(0);
      expect(json.hunks.length).toBeGreaterThan(0);
    });

    it("returns 400 for missing file or invalid to, and 404 for plain-vault", async () => {
      const resMissingFile = await diffRoute.GET(
        new Request(`http://localhost/api/v/git-vault/history/diff?to=${commit3}`),
        { params: Promise.resolve({ vault: "git-vault" }) }
      );
      expect(resMissingFile.status).toBe(400);
      expect(resMissingFile.headers.get("cache-control")).toBe("no-store");

      const resInvalidTo = await diffRoute.GET(
        new Request("http://localhost/api/v/git-vault/history/diff?file=note.md&to=--bad"),
        { params: Promise.resolve({ vault: "git-vault" }) }
      );
      expect(resInvalidTo.status).toBe(400);
      expect(resInvalidTo.headers.get("cache-control")).toBe("no-store");

      const resPlain = await diffRoute.GET(
        new Request(`http://localhost/api/v/plain-vault/history/diff?file=plain.md&to=HEAD`),
        { params: Promise.resolve({ vault: "plain-vault" }) }
      );
      expect(resPlain.status).toBe(404);
      expect(resPlain.headers.get("cache-control")).toBe("no-store");
    });
  });

  describe("GET /api/v/[vault]/history/snapshot", () => {
    it("renders markdown files via parseNoteMarkdown with sanitized HTML and frontmatter", async () => {
      const res = await snapshotRoute.GET(
        new Request(`http://localhost/api/v/git-vault/history/snapshot?file=note.md&sha=${commit1}`),
        { params: Promise.resolve({ vault: "git-vault" }) }
      );
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store");
      const json = await res.json();
      expect(json.kind).toBe("markdown");
      expect(json.sha).toBe(commit1);
      expect(json.filePath).toBe("note.md");
      expect(json.sizeBytes).toBeGreaterThan(0);
      expect(json.frontmatter).toEqual({
        title: "History Note",
        tags: ["journal", "history"],
        date: "2026-01-10",
      });
      expect(json.html).toContain('id="section-one"');
      expect(json.html).toContain("/v/git-vault/notes/target");
      expect(json.html).not.toContain("<script");
      expect(json.html).not.toContain("title: History Note");
    });

    it("returns text for .txt/.canvas and binary for binary files", async () => {
      const resCanvas = await snapshotRoute.GET(
        new Request(
          `http://localhost/api/v/git-vault/history/snapshot?file=board.canvas&sha=${commit1}`
        ),
        { params: Promise.resolve({ vault: "git-vault" }) }
      );
      expect(resCanvas.status).toBe(200);
      const jsonCanvas = await resCanvas.json();
      expect(jsonCanvas.kind).toBe("text");
      expect(jsonCanvas.content).toContain('"nodes"');

      const resTxt = await snapshotRoute.GET(
        new Request(
          `http://localhost/api/v/git-vault/history/snapshot?file=notes.txt&sha=${commit3}`
        ),
        { params: Promise.resolve({ vault: "git-vault" }) }
      );
      expect(resTxt.status).toBe(200);
      const jsonTxt = await resTxt.json();
      expect(jsonTxt.kind).toBe("text");
      expect(jsonTxt.content).toBe("Plain text note\nLine 2\n");

      const resBin = await snapshotRoute.GET(
        new Request(
          `http://localhost/api/v/git-vault/history/snapshot?file=image.png&sha=${commit1}`
        ),
        { params: Promise.resolve({ vault: "git-vault" }) }
      );
      expect(resBin.status).toBe(200);
      const jsonBin = await resBin.json();
      expect(jsonBin).toEqual({
        kind: "binary",
        sha: commit1,
        filePath: "image.png",
        sizeBytes: 11,
      });
    });

    it("returns 400 for dotfile paths and 404 for missing file", async () => {
      const resDotfile = await snapshotRoute.GET(
        new Request(
          `http://localhost/api/v/git-vault/history/snapshot?file=.obsidian/app.json&sha=${commit2DotfileOnly}`
        ),
        { params: Promise.resolve({ vault: "git-vault" }) }
      );
      expect(resDotfile.status).toBe(400);
      expect(resDotfile.headers.get("cache-control")).toBe("no-store");

      const resMissing = await snapshotRoute.GET(
        new Request(
          `http://localhost/api/v/git-vault/history/snapshot?file=missing.md&sha=${commit1}`
        ),
        { params: Promise.resolve({ vault: "git-vault" }) }
      );
      expect(resMissing.status).toBe(404);
      expect(resMissing.headers.get("cache-control")).toBe("no-store");

      const resMissingParams = await snapshotRoute.GET(
        new Request(`http://localhost/api/v/git-vault/history/snapshot?file=note.md`),
        { params: Promise.resolve({ vault: "git-vault" }) }
      );
      expect(resMissingParams.status).toBe(400);
      expect(resMissingParams.headers.get("cache-control")).toBe("no-store");
    });

    it("supports ?q= search in commits and ?from= in diff", async () => {
      const resSearch = await commitsRoute.GET(
        new Request("http://localhost/api/v/git-vault/history/commits?q=Initial"),
        { params: Promise.resolve({ vault: "git-vault" }) }
      );
      expect(resSearch.status).toBe(200);
      const searchJson = await resSearch.json();
      expect(searchJson.commits.map((c: { sha: string }) => c.sha)).toEqual([commit1]);

      const resDiffRange = await diffRoute.GET(
        new Request(
          `http://localhost/api/v/git-vault/history/diff?file=note.md&from=${commit1}&to=${commit3}`
        ),
        { params: Promise.resolve({ vault: "git-vault" }) }
      );
      expect(resDiffRange.status).toBe(200);
      const diffJson = await resDiffRange.json();
      expect(diffJson.fromSha).toBe(commit1);
      expect(diffJson.toSha).toBe(commit3);
    });

    it("maps unknown errors to 500 without leaking paths and rethrows Next.js control-flow errors", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const errHandler = createStatusGetHandler({
        resolveVaultDir: async () => {
          throw new Error("ENOENT: /secret/disk/path");
        },
      });
      const res500 = await errHandler(
        new Request("http://localhost/api/v/git-vault/history/status"),
        { params: Promise.resolve({ vault: "git-vault" }) }
      );
      expect(res500.status).toBe(500);
      expect(res500.headers.get("cache-control")).toBe("no-store");
      expect(await res500.json()).toEqual({ error: "Failed to read Git history" });

      let controlFlowErr: unknown;
      try {
        notFound();
      } catch (e) {
        controlFlowErr = e;
      }
      const rethrowHandler = createStatusGetHandler({
        resolveVaultDir: async () => {
          throw controlFlowErr;
        },
      });
      await expect(
        rethrowHandler(new Request("http://localhost/api/v/git-vault/history/status"), {
          params: Promise.resolve({ vault: "git-vault" }),
        })
      ).rejects.toBe(controlFlowErr);
    });
  });
});
