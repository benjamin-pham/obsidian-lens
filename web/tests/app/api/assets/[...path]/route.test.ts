import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET, resolveSafeAssetPath } from "@/app/api/assets/[...path]/route";

function writeBinaryFixture(root: string, relPath: string, data: Buffer | string) {
  const fullPath = path.join(root, relPath);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, data);
  return fullPath;
}

describe("secure vault asset API route", () => {
  let tmpRoot: string;
  let fakeWebDir: string;
  let fakeVaultDir: string;
  let outsideDir: string;

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "knowledge-asset-route-"));
    fakeWebDir = path.join(tmpRoot, "web");
    fakeVaultDir = path.join(tmpRoot, "knowledge");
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

      const pngRes = await GET(new Request("http://localhost/api/assets/assets/diagram.png"), {
        params: Promise.resolve({ path: ["assets", "diagram.png"] }),
      });
      expect(pngRes.status).toBe(200);
      expect(pngRes.headers.get("content-type")).toBe("image/png");
      expect(pngRes.headers.get("x-content-type-options")).toBe("nosniff");
      expect(Buffer.from(await pngRes.arrayBuffer())).toEqual(pngBytes);

      const svgRes = await GET(new Request("http://localhost/api/assets/vector/logo.svg"), {
        params: Promise.resolve({ path: ["vector", "logo.svg"] }),
      });
      expect(svgRes.status).toBe(200);
      expect(svgRes.headers.get("content-type")).toBe("image/svg+xml");

      const pdfRes = await GET(new Request("http://localhost/api/assets/docs/spec.pdf"), {
        params: Promise.resolve({ path: ["docs", "spec.pdf"] }),
      });
      expect(pdfRes.status).toBe(200);
      expect(pdfRes.headers.get("content-type")).toBe("application/pdf");

      const binRes = await GET(new Request("http://localhost/api/assets/raw/archive.bin"), {
        params: Promise.resolve({ path: ["raw", "archive.bin"] }),
      });
      expect(binRes.status).toBe(200);
      expect(binRes.headers.get("content-type")).toBe("application/octet-stream");
    });

    it("serves URL-encoded asset paths cleanly", async () => {
      const jpgBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
      writeBinaryFixture(fakeVaultDir, "my folder/cover image.jpg", jpgBytes);

      const res = await GET(
        new Request("http://localhost/api/assets/my%20folder/cover%20image.jpg"),
        {
          params: Promise.resolve({
            path: ["my%20folder", "cover%20image.jpg"],
          }),
        }
      );

      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("image/jpeg");
      expect(Buffer.from(await res.arrayBuffer())).toEqual(jpgBytes);
    });

    it("returns 403 for path traversal, .obsidian, .trash, hidden files, and symlink escapes", async () => {
      const outsideFile = path.join(outsideDir, "secret.txt");
      fs.symlinkSync(outsideFile, path.join(fakeVaultDir, "escape.txt"));

      const traversalRes = await GET(
        new Request("http://localhost/api/assets/../web/package.json"),
        { params: Promise.resolve({ path: ["..", "web", "package.json"] }) }
      );
      expect(traversalRes.status).toBe(403);

      const obsidianRes = await GET(
        new Request("http://localhost/api/assets/.obsidian/app.json"),
        { params: Promise.resolve({ path: [".obsidian", "app.json"] }) }
      );
      expect(obsidianRes.status).toBe(403);

      const trashRes = await GET(
        new Request("http://localhost/api/assets/.trash/deleted.png"),
        { params: Promise.resolve({ path: [".trash", "deleted.png"] }) }
      );
      expect(trashRes.status).toBe(403);

      const hiddenRes = await GET(
        new Request("http://localhost/api/assets/assets/.secret.png"),
        { params: Promise.resolve({ path: ["assets", ".secret.png"] }) }
      );
      expect(hiddenRes.status).toBe(403);

      const symlinkRes = await GET(
        new Request("http://localhost/api/assets/escape.txt"),
        { params: Promise.resolve({ path: ["escape.txt"] }) }
      );
      expect(symlinkRes.status).toBe(403);
    });

    it("returns 404 for missing files and directories", async () => {
      fs.mkdirSync(path.join(fakeVaultDir, "assets"), { recursive: true });

      const missingRes = await GET(
        new Request("http://localhost/api/assets/missing.png"),
        { params: Promise.resolve({ path: ["missing.png"] }) }
      );
      expect(missingRes.status).toBe(404);

      const dirRes = await GET(
        new Request("http://localhost/api/assets/assets"),
        { params: Promise.resolve({ path: ["assets"] }) }
      );
      expect(dirRes.status).toBe(404);
    });
    it("returns 404 for note and canvas sources so drafts and comments never leak", async () => {
      writeBinaryFixture(fakeVaultDir, "private/draft.md", "---\ndraft: true\n---\nsecret %%hidden%%");
      writeBinaryFixture(fakeVaultDir, "Board.CANVAS", '{"nodes":[],"edges":[]}');
      writeBinaryFixture(fakeVaultDir, "Notes/Upper.MD", "secret");

      for (const segments of [["private", "draft.md"], ["Board.CANVAS"], ["Notes", "Upper.MD"]]) {
        const res = await GET(new Request(`http://localhost/api/assets/${segments.join("/")}`), {
          params: Promise.resolve({ path: segments }),
        });
        expect(res.status).toBe(404);
      }
    });

    it("serves SVG with a sandboxing Content-Security-Policy", async () => {
      writeBinaryFixture(fakeVaultDir, "vector/evil.svg", '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
      const res = await GET(new Request("http://localhost/api/assets/vector/evil.svg"), {
        params: Promise.resolve({ path: ["vector", "evil.svg"] }),
      });
      expect(res.status).toBe(200);
      const csp = res.headers.get("Content-Security-Policy") ?? "";
      expect(csp).toContain("sandbox");
      expect(csp).toContain("default-src 'none'");
    });
  });
});
