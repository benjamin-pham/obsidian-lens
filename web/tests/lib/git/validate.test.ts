import { describe, expect, it } from "vitest";
import {
  GitValidationError,
  isHiddenGitPath,
  normalizeGitPath,
  validateRef,
} from "@/lib/git/validate";

describe("validateRef", () => {
  it("accepts HEAD and 7-40 char hex SHAs", () => {
    expect(validateRef("HEAD")).toBe("HEAD");
    expect(validateRef("a1b2c3d")).toBe("a1b2c3d");
    expect(validateRef("A1B2C3D4E5F60718293A4B5C6D7E8F9012345678")).toBe(
      "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
    );
  });

  it("rejects option injection, ranges, rev expressions, and short strings", () => {
    for (const bad of ["", "abc", "--exec=whoami", "HEAD~1", "main", "a1b2c3d..HEAD", "a1b2c3d "]) {
      expect(() => validateRef(bad)).toThrow(GitValidationError);
    }
  });

  it("rejects 41-char hex SHAs and lowercase head", () => {
    expect(() => validateRef("a".repeat(41))).toThrow(GitValidationError);
    expect(() => validateRef("head")).toThrow(GitValidationError);
  });
});

describe("normalizeGitPath & isHiddenGitPath", () => {
  it("accepts normal and Unicode vault paths in NFC", () => {
    expect(normalizeGitPath("notes/Tiếng Việt.md")).toBe("notes/Tiếng Việt.md");
    expect(normalizeGitPath("notes/Tie\u0302\u0301ng Vie\u0323\u0302t.md")).toBe(
      "notes/Tiếng Việt.md",
    );
    expect(normalizeGitPath("folder/sub/file.canvas")).toBe("folder/sub/file.canvas");
  });

  it("rejects traversal, absolute paths, backslashes, NUL, drive prefixes, and dotfiles", () => {
    for (const bad of [
      "",
      ".",
      "./notes.md",
      "notes/./a.md",
      "../secret.md",
      "notes/../secret.md",
      "/etc/passwd",
      "C:/secret.md",
      "C:secret.md",
      "notes\\a.md",
      "a\0b.md",
      "notes//a.md",
      "notes/",
      ".obsidian/workspace.json",
      "notes/.hidden.md",
      ".git/config",
    ]) {
      expect(() => normalizeGitPath(bad)).toThrow(GitValidationError);
    }
  });

  it("detects hidden segments at any depth", () => {
    expect(isHiddenGitPath(".obsidian/app.json")).toBe(true);
    expect(isHiddenGitPath("a/.trash/note.md")).toBe(true);
    expect(isHiddenGitPath("a\\.git\\config")).toBe(true);
    expect(isHiddenGitPath("a/b/note.md")).toBe(false);
  });
});
