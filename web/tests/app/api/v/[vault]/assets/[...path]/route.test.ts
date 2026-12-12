import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { __setBeforeVerifyHookForTest } from "@/lib/obsidian/safe-open";
import { createAssetGetHandler, resolveSafeAssetPath } from "@/app/api/v/[vault]/assets/[...path]/route";
import type { VaultIndex } from "@/lib/obsidian/types";
import {
  closeAllVaultServices,
  getVaultIndex,
  resolveVaultDir,
} from "@/lib/obsidian/vault-registry";

function writeBinaryFixture(root: string, relPath: string, data: Buffer | string) {
  const fullPath = path.join(root, relPath);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, data);
  return fullPath;
}

describe("secure vault asset API route", () => {
  let tmpRoot: string;
  let fakeWebDir: string;
  let knowledgeRoot: string;
  let fakeVaultDir: string;
  let outsideDir: string;

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "knowledge-asset-route-"));
    fakeWebDir = path.join(tmpRoot, "web");
    knowledgeRoot = path.join(tmpRoot, "knowledge");
    fakeVaultDir = path.join(knowledgeRoot, "demo");
    outsideDir = path.join(tmpRoot, "outside");

    fs.mkdirSync(fakeWebDir, { recursive: true });
    fs.mkdirSync(fakeVaultDir, { recursive: true });
    fs.mkdirSync(outsideDir, { recursive: true });

    writeBinaryFixture(fakeWebDir, "package.json", '{"name":"web"}');
    writeBinaryFixture(outsideDir, "secret.txt", "top-secret");
    writeBinaryFixture(fakeVaultDir, ".obsidian/app.json", '{"theme":"obsidian"}');
    writeBinaryFixture(fakeVaultDir, ".trash/deleted.png", "trash-png");
    writeBinaryFixture(fakeVaultDir, "assets/.secret.png", "dot-file");

    vi.spyOn(process, "cwd").mockReturnValue(fakeWebDir);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    closeAllVaultServices();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  describe("resolveSafeAssetPath", () => {
    it("resolves valid relative paths inside the vault", () => {
      const target = writeBinaryFixture(
        fakeVaultDir,
        "assets/diagram.png",
        "png-bytes"
      );

      expect(resolveSafeAssetPath(["assets", "diagram.png"], fakeVaultDir)).toBe(
        target
      );
    });

    it("decodes URL-encoded segments cleanly", () => {
      const target = writeBinaryFixture(
        fakeVaultDir,
        "my folder/my image.png",
        "png-bytes"
      );

      expect(
        resolveSafeAssetPath(["my%20folder", "my%20image.png"], fakeVaultDir)
      ).toBe(target);
    });

    it("rejects path traversal attempts with null", () => {
      expect(
        resolveSafeAssetPath(["..", "web", "package.json"], fakeVaultDir)
      ).toBeNull();
      expect(
        resolveSafeAssetPath(
          ["assets", "..", "..", "web", "package.json"],
          fakeVaultDir
        )
      ).toBeNull();
      expect(
        resolveSafeAssetPath(["%2e%2e", "web", "package.json"], fakeVaultDir)
      ).toBeNull();
      expect(
        resolveSafeAssetPath(["..%2fweb", "package.json"], fakeVaultDir)
      ).toBeNull();
      expect(
        resolveSafeAssetPath(["..%5cweb", "package.json"], fakeVaultDir)
      ).toBeNull();
    });

    it("rejects .obsidian, .trash, and any hidden dot-segments with null", () => {
      expect(
        resolveSafeAssetPath([".obsidian", "app.json"], fakeVaultDir)
      ).toBeNull();
      expect(
        resolveSafeAssetPath(["%2eobsidian", "app.json"], fakeVaultDir)
      ).toBeNull();
      expect(
        resolveSafeAssetPath([".trash", "deleted.png"], fakeVaultDir)
      ).toBeNull();
      expect(
        resolveSafeAssetPath(["assets", ".secret.png"], fakeVaultDir)
      ).toBeNull();
      expect(resolveSafeAssetPath([".env"], fakeVaultDir)).toBeNull();
    });

    it("rejects empty segments, null bytes, and malformed URI encoding", () => {
      expect(resolveSafeAssetPath([], fakeVaultDir)).toBeNull();
      expect(resolveSafeAssetPath(["", "photo.png"], fakeVaultDir)).toBeNull();
      expect(resolveSafeAssetPath(["photo\0.png"], fakeVaultDir)).toBeNull();
      expect(resolveSafeAssetPath(["%E0%A4%A"], fakeVaultDir)).toBeNull();
    });

    it("rejects symlinks that escape the vault or point into hidden directories", () => {
      const outsideFile = path.join(outsideDir, "secret.txt");
      const escapeLink = path.join(fakeVaultDir, "escape.txt");
      fs.symlinkSync(outsideFile, escapeLink);

      const hiddenTarget = path.join(fakeVaultDir, ".obsidian", "app.json");
      const hiddenLink = path.join(fakeVaultDir, "obsidian-config.json");
      fs.symlinkSync(hiddenTarget, hiddenLink);

      expect(resolveSafeAssetPath(["escape.txt"], fakeVaultDir)).toBeNull();
      expect(
        resolveSafeAssetPath(["obsidian-config.json"], fakeVaultDir)
      ).toBeNull();
    });

    it("returns resolved path for a missing non-hidden file inside the vault", () => {
      expect(resolveSafeAssetPath(["assets", "missing.png"], fakeVaultDir)).toBe(
        path.join(fakeVaultDir, "assets", "missing.png")
      );
    });
  });

  describe("GET", () => {
    // Paths the fake index publishes; tests set it before calling GET.
    let published: string[] = [];
    beforeEach(() => {
      published = [];
    });
    const fakeIndex = async () =>
      ({ publishedAssets: new Map(published.map((p) => [p, p])) }) as unknown as VaultIndex;
    const GET = (req: Request, ctx: { params: Promise<{ vault: string; path: string[] }> }) =>
      createAssetGetHandler(fakeIndex, async () => fakeVaultDir)(req, ctx);
    const get = (segments: string[]) =>
      GET(new Request(`http://localhost/api/v/demo/assets/${segments.join("/")}`), {
        params: Promise.resolve({ vault: "demo", path: segments }),
      });
    const expect404 = (res: Response) => {
      expect(res.status).toBe(404);
      expect(res.headers.get("cache-control")).toBe("no-store");
    };

    it("returns 200 with matching Content-Type and streamed bytes for valid vault assets", async () => {
      const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      writeBinaryFixture(fakeVaultDir, "assets/diagram.png", pngBytes);
      writeBinaryFixture(
        fakeVaultDir,
        "vector/logo.svg",
        '<svg xmlns="http://www.w3.org/2000/svg"></svg>'
      );
      writeBinaryFixture(fakeVaultDir, "docs/spec.pdf", "%PDF-1.4");
      writeBinaryFixture(fakeVaultDir, "raw/archive.bin", Buffer.from([1, 2, 3]));
      published = ["assets/diagram.png", "vector/logo.svg", "docs/spec.pdf", "raw/archive.bin"];

      const pngRes = await GET(new Request("http://localhost/api/assets/assets/diagram.png"), {
        params: Promise.resolve({ vault: "demo", path: ["assets", "diagram.png"] }),
      });
      expect(pngRes.status).toBe(200);
      expect(pngRes.headers.get("content-type")).toBe("image/png");
      expect(pngRes.headers.get("content-length")).toBe(String(pngBytes.length));
      expect(pngRes.headers.get("cache-control")).toBe("public, max-age=60");
      expect(pngRes.headers.get("x-content-type-options")).toBe("nosniff");
      expect(Buffer.from(await pngRes.arrayBuffer())).toEqual(pngBytes);

      const svgRes = await GET(new Request("http://localhost/api/assets/vector/logo.svg"), {
        params: Promise.resolve({ vault: "demo", path: ["vector", "logo.svg"] }),
      });
      expect(svgRes.status).toBe(200);
      expect(svgRes.headers.get("content-type")).toBe("image/svg+xml");

      const pdfRes = await GET(new Request("http://localhost/api/assets/docs/spec.pdf"), {
        params: Promise.resolve({ vault: "demo", path: ["docs", "spec.pdf"] }),
      });
      expect(pdfRes.status).toBe(200);
      expect(pdfRes.headers.get("content-type")).toBe("application/pdf");

      const binRes = await GET(new Request("http://localhost/api/assets/raw/archive.bin"), {
        params: Promise.resolve({ vault: "demo", path: ["raw", "archive.bin"] }),
      });
      expect(binRes.status).toBe(200);
      expect(binRes.headers.get("content-type")).toBe("application/octet-stream");
    });

    it("serves URL-encoded asset paths cleanly", async () => {
      const jpgBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
      writeBinaryFixture(fakeVaultDir, "my folder/cover image.jpg", jpgBytes);
      published = ["my folder/cover image.jpg"];

      const res = await GET(
        new Request("http://localhost/api/assets/my%20folder/cover%20image.jpg"),
        {
          // Next.js hands route handlers params already percent-decoded.
          params: Promise.resolve({
            vault: "demo",
            path: ["my folder", "cover image.jpg"],
          }),
        }
      );

      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("image/jpeg");
      expect(Buffer.from(await res.arrayBuffer())).toEqual(jpgBytes);
    });

    it("returns 404 no-store (formerly 403) for traversal, .obsidian, .trash, hidden files, and symlink escapes", async () => {
      const outsideFile = path.join(outsideDir, "secret.txt");
      fs.symlinkSync(outsideFile, path.join(fakeVaultDir, "escape.txt"));
      published = ["../web/package.json", ".obsidian/app.json", ".trash/deleted.png", "assets/.secret.png", "escape.txt"];

      const traversalRes = await GET(
        new Request("http://localhost/api/assets/../web/package.json"),
        { params: Promise.resolve({ vault: "demo", path: ["..", "web", "package.json"] }) }
      );
      expect404(traversalRes);

      const obsidianRes = await GET(
        new Request("http://localhost/api/assets/.obsidian/app.json"),
        { params: Promise.resolve({ vault: "demo", path: [".obsidian", "app.json"] }) }
      );
      expect404(obsidianRes);

      const trashRes = await GET(
        new Request("http://localhost/api/assets/.trash/deleted.png"),
        { params: Promise.resolve({ vault: "demo", path: [".trash", "deleted.png"] }) }
      );
      expect404(trashRes);

      const hiddenRes = await GET(
        new Request("http://localhost/api/assets/assets/.secret.png"),
        { params: Promise.resolve({ vault: "demo", path: ["assets", ".secret.png"] }) }
      );
      expect404(hiddenRes);

      const symlinkRes = await GET(
        new Request("http://localhost/api/assets/escape.txt"),
        { params: Promise.resolve({ vault: "demo", path: ["escape.txt"] }) }
      );
      expect404(symlinkRes);
    });

    it("returns 404 for missing files and directories", async () => {
      fs.mkdirSync(path.join(fakeVaultDir, "assets"), { recursive: true });
      published = ["missing.png", "assets"];

      const missingRes = await GET(
        new Request("http://localhost/api/assets/missing.png"),
        { params: Promise.resolve({ vault: "demo", path: ["missing.png"] }) }
      );
      expect404(missingRes);

      const dirRes = await GET(
        new Request("http://localhost/api/assets/assets"),
        { params: Promise.resolve({ vault: "demo", path: ["assets"] }) }
      );
      expect404(dirRes);
    });
    it("returns 404 for note and canvas sources so drafts and comments never leak", async () => {
      writeBinaryFixture(fakeVaultDir, "private/draft.md", "---\ndraft: true\n---\nsecret %%hidden%%");
      writeBinaryFixture(fakeVaultDir, "Board.CANVAS", '{"nodes":[],"edges":[]}');
      writeBinaryFixture(fakeVaultDir, "Notes/Upper.MD", "secret");
      published = ["private/draft.md", "Board.CANVAS", "Notes/Upper.MD"];

      for (const segments of [["private", "draft.md"], ["Board.CANVAS"], ["Notes", "Upper.MD"]]) {
        const res = await GET(new Request(`http://localhost/api/assets/${segments.join("/")}`), {
          params: Promise.resolve({ vault: "demo", path: segments }),
        });
        expect404(res);
      }
    });

    it("serves SVG with a sandboxing Content-Security-Policy", async () => {
      writeBinaryFixture(fakeVaultDir, "vector/evil.svg", '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
      published = ["vector/evil.svg"];
      const res = await GET(new Request("http://localhost/api/assets/vector/evil.svg"), {
        params: Promise.resolve({ vault: "demo", path: ["vector", "evil.svg"] }),
      });
      expect(res.status).toBe(200);
      const csp = res.headers.get("Content-Security-Policy") ?? "";
      expect(csp).toContain("sandbox");
      expect(csp).toContain("default-src 'none'");
    });

    it("sets frame-ancestors 'self' (no sandbox) on non-SVG assets", async () => {
      writeBinaryFixture(fakeVaultDir, "docs/spec.pdf", "%PDF-1.4");
      writeBinaryFixture(fakeVaultDir, "a.png", "png");
      published = ["docs/spec.pdf", "a.png"];
      for (const segments of [["docs", "spec.pdf"], ["a.png"]]) {
        const res = await get(segments);
        expect(res.status).toBe(200);
        expect(res.headers.get("Content-Security-Policy")).toBe("frame-ancestors 'self'");
      }
      writeBinaryFixture(fakeVaultDir, "v.svg", "<svg/>");
      published = ["v.svg"];
      expect((await get(["v.svg"])).headers.get("Content-Security-Policy")).toBe(
        "default-src 'none'; style-src 'unsafe-inline'; sandbox"
      );
    });

    it("never serves text/html: HTML-like and unknown types are octet-stream + nosniff", async () => {
      const files = ["page.html", "page.htm", "page.xhtml", "x.xml", "noext", "evil.HTML"];
      for (const f of files) writeBinaryFixture(fakeVaultDir, f, "<script>alert(1)</script>");
      published = files;
      for (const f of files) {
        const res = await get([f]);
        expect(res.status, f).toBe(200);
        expect(res.headers.get("content-type"), f).toBe("application/octet-stream");
        expect(res.headers.get("x-content-type-options"), f).toBe("nosniff");
      }
    });

    it("rethrows Next.js control-flow errors from the index loader", async () => {
      const { notFound } = await import("next/navigation");
      let controlFlow: unknown;
      try {
        notFound();
      } catch (error) {
        controlFlow = error;
      }
      const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      await expect(
        createAssetGetHandler(async () => {
          throw controlFlow;
        }, async () => fakeVaultDir)(new Request("http://localhost/api/v/demo/assets/x.png"), {
          params: Promise.resolve({ vault: "demo", path: ["x.png"] }),
        })
      ).rejects.toBe(controlFlow);
      expect(errSpy).not.toHaveBeenCalled();
    });

    it("returns 404 no-store for an existing asset no published note references", async () => {
      writeBinaryFixture(fakeVaultDir, "private.pdf", "%PDF");
      writeBinaryFixture(fakeVaultDir, "public.pdf", "%PDF");
      published = ["public.pdf"];
      expect((await get(["public.pdf"])).status).toBe(200);
      expect404(await get(["private.pdf"]));
    });

    it("matches published paths after NFC normalization", async () => {
      writeBinaryFixture(fakeVaultDir, "sub/" + "ảnh.png".normalize("NFC"), "png");
      published = ["sub/ảnh.png".normalize("NFC")];
      const res = await get(["sub", "ảnh.png".normalize("NFD")]);
      expect(res.status).toBe(200);
    });

    it("returns 404 for an in-vault symlink to a published file", async () => {
      writeBinaryFixture(fakeVaultDir, "real.png", "png");
      fs.symlinkSync(path.join(fakeVaultDir, "real.png"), path.join(fakeVaultDir, "alias.png"));
      fs.mkdirSync(path.join(fakeVaultDir, "dir"));
      fs.symlinkSync(path.join(fakeVaultDir, "dir"), path.join(fakeVaultDir, "linkdir"));
      writeBinaryFixture(fakeVaultDir, "dir/inner.png", "png");
      published = ["real.png", "alias.png", "linkdir/inner.png"];
      expect((await get(["real.png"])).status).toBe(200);
      expect404(await get(["alias.png"]));
      expect404(await get(["linkdir", "inner.png"]));
    });

    it("returns 404 when the parent dir is an outside symlink that slipped past the realpath checks", async () => {
      // Simulates the race: by open time `sub` points outside, while the
      // earlier lexical/realpath checks (stubbed to the pre-swap answer) passed.
      writeBinaryFixture(outsideDir, "pic.png", "OUTSIDE-SECRET");
      fs.symlinkSync(outsideDir, path.join(fakeVaultDir, "sub"));
      published = ["sub/pic.png"];
      const lexical = path.join(fakeVaultDir, "sub", "pic.png");
      const realRealpath = fs.promises.realpath.bind(fs.promises);
      vi.spyOn(fs.promises, "realpath").mockImplementation((async (p: string) =>
        p === lexical ? lexical : realRealpath(p)) as typeof fs.promises.realpath);
      const realSync = fs.realpathSync;
      vi.spyOn(fs, "realpathSync").mockImplementation(((p: string) =>
        p === lexical ? lexical : realSync(p)) as typeof fs.realpathSync);
      const hook = vi.fn();
      __setBeforeVerifyHookForTest(hook);
      try {
        const res = await get(["sub", "pic.png"]);
        expect404(res);
        expect(await res.text()).not.toContain("OUTSIDE-SECRET");
        expect(hook).toHaveBeenCalled();
      } finally {
        __setBeforeVerifyHookForTest(null);
      }
    });

    it("returns 404 for NTFS-style trailing dot/space names and colons", async () => {
      writeBinaryFixture(fakeVaultDir, "a.png.", "png");
      writeBinaryFixture(fakeVaultDir, "b.png ", "png");
      writeBinaryFixture(fakeVaultDir, "a:b.png", "png");
      published = ["a.png.", "b.png ", "a:b.png"];
      expect404(await get(["a.png."]));
      expect404(await get(["b.png "]));
      expect404(await get(["a:b.png"]));
    });

    it("returns 404 when the vault root cannot be resolved (fail closed)", async () => {
      published = ["x.png"];
      const res = await createAssetGetHandler(fakeIndex, async () => path.join(tmpRoot, "no-such-vault"))(new Request("http://localhost/api/v/demo/assets/x.png"), {
        params: Promise.resolve({ vault: "demo", path: ["x.png"] }),
      });
      expect404(res);
      expect(resolveSafeAssetPath(["x.png"], path.join(tmpRoot, "no-such-vault"))).toBeNull();
    });

    it("does not decode params twice: a name containing % is served", async () => {
      writeBinaryFixture(fakeVaultDir, "100%.png", "png");
      writeBinaryFixture(fakeVaultDir, "a%20b.png", "png");
      published = ["100%.png", "a%20b.png"];
      expect((await get(["100%.png"])).status).toBe(200);
      expect((await get(["a%20b.png"])).status).toBe(200);
    });

    it("returns 500 no-store when the index cannot be loaded", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const res = await createAssetGetHandler(async () => {
        throw new Error("scan failed");
      }, async () => fakeVaultDir)(new Request("http://localhost/api/v/demo/assets/x.png"), {
        params: Promise.resolve({ vault: "demo", path: ["x.png"] }),
      });
      expect(res.status).toBe(500);
      expect(res.headers.get("cache-control")).toBe("no-store");
    });

    const realHandler = () =>
      createAssetGetHandler(
        (vault) => getVaultIndex(vault, knowledgeRoot),
        (vault) => resolveVaultDir(vault, knowledgeRoot)
      );
    const realGet = (vault: string, segments: string[]) =>
      realHandler()(new Request("http://localhost/x"), {
        params: Promise.resolve({ vault, path: segments }),
      });

    it("serves an asset stored NFD on disk via its NFC URL (real index)", async () => {
      const nfd = "ảnh.png".normalize("NFD");
      const bytes = Buffer.from([1, 2, 3, 4]);
      writeBinaryFixture(fakeVaultDir, "sub/" + nfd, bytes);
      writeBinaryFixture(fakeVaultDir, "note.md", "![](sub/ảnh.png)");
      const nfc = "ảnh.png".normalize("NFC");
      const res = await realGet("demo", ["sub", nfc]);
      expect(res.status).toBe(200);
      expect(Buffer.from(await res.arrayBuffer())).toEqual(bytes);
    });

    it("isolates vaults: an asset embedded by vault a is 404 via vault b", async () => {
      const bytes = Buffer.from([9, 8, 7]);
      writeBinaryFixture(knowledgeRoot, "a/pic.png", bytes);
      writeBinaryFixture(knowledgeRoot, "a/n.md", "![](pic.png)");
      writeBinaryFixture(knowledgeRoot, "b/n.md", "no image");
      const ok = await realGet("a", ["pic.png"]);
      expect(ok.status).toBe(200);
      expect(Buffer.from(await ok.arrayBuffer())).toEqual(bytes);
      expect404(await realGet("b", ["pic.png"]));
    });

    it("resolves a vault whose name contains % (params arrive decoded)", async () => {
      const bytes = Buffer.from([5, 6, 7]);
      writeBinaryFixture(knowledgeRoot, "100% notes/pic.png", bytes);
      writeBinaryFixture(knowledgeRoot, "100% notes/n.md", "![](pic.png)");
      writeBinaryFixture(knowledgeRoot, "a%41/pic.png", bytes);
      writeBinaryFixture(knowledgeRoot, "a%41/n.md", "![](pic.png)");
      const ok = await realGet("100% notes", ["pic.png"]);
      expect(ok.status).toBe(200);
      expect(Buffer.from(await ok.arrayBuffer())).toEqual(bytes);
      expect((await realGet("a%41", ["pic.png"])).status).toBe(200);
      // The encoded spelling is a different (non-existent) vault name.
      expect404(await realGet("100%25%20notes", ["pic.png"]));
      expect404(await realGet("aA", ["pic.png"]));
    });

    it("returns 404 with no path in the body for unknown or unsafe vaults", async () => {
      writeBinaryFixture(knowledgeRoot, "a/pic.png", "x");
      writeBinaryFixture(knowledgeRoot, "a/n.md", "![](pic.png)");
      for (const vault of ["nope", "%2E%2E", "..", "a%2Fb", "%E0%A4%A", ".obsidian"]) {
        const res = await realGet(vault, ["pic.png"]);
        expect404(res);
        expect(await res.text()).not.toContain(tmpRoot);
      }
    });
  });
});
