// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { checkFiles, toRawAttachments, type PendingAttachment } from "@/lib/agent/attachment-client";

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** A File whose `size` is faked (no big allocation). */
function file(name: string, size = 10, type = ""): File {
  const f = new File(["x"], name, { type });
  Object.defineProperty(f, "size", { value: size });
  return f;
}

beforeEach(() => {
  let n = 0;
  // jsdom has no object URLs.
  URL.createObjectURL = vi.fn(() => `blob:test/${++n}`);
  URL.revokeObjectURL = vi.fn();
});

describe("checkFiles", () => {
  it("accepts text and image files with their kind and an image preview", () => {
    const { accepted, errors } = checkFiles([], [file("a.md"), file("b.png", 10, "image/png")]);
    expect(errors).toEqual([]);
    expect(accepted.map((a) => [a.file.name, a.kind])).toEqual([["a.md", "text"], ["b.png", "image"]]);
    expect(accepted[0].previewUrl).toBeUndefined();
    expect(accepted[1].previewUrl).toMatch(/^blob:/);
    expect(new Set(accepted.map((a) => a.id)).size).toBe(2);
  });

  it("rejects a 6th file with an error naming the 5-file limit", () => {
    const current = checkFiles([], [1, 2, 3, 4, 5].map((i) => file(`n${i}.txt`))).accepted;
    const { accepted, errors } = checkFiles(current, [file("six.txt")]);
    expect(accepted).toEqual([]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/5 files/);
  });

  it("rejects an oversize text file and an oversize image", () => {
    const { accepted, errors } = checkFiles([], [
      file("big.md", 100 * 1024 + 1),
      file("big.png", 4 * 1024 * 1024 + 1, "image/png"),
      file("ok.md", 100 * 1024),
    ]);
    expect(accepted.map((a) => a.file.name)).toEqual(["ok.md"]);
    expect(errors).toHaveLength(2);
    expect(errors[0]).toMatch(/big\.md.*100 KB/);
    expect(errors[1]).toMatch(/big\.png.*4 MB/);
  });

  it("rejects files that push the total above 12 MB", () => {
    const four = 4 * 1024 * 1024;
    const { accepted, errors } = checkFiles([], [
      file("1.png", four, "image/png"),
      file("2.png", four, "image/png"),
      file("3.png", four, "image/png"),
      file("4.md", 1),
    ]);
    expect(accepted.map((a) => a.file.name)).toEqual(["1.png", "2.png", "3.png"]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/4\.md.*12 MB/);
  });

  it("rejects .pdf and other unsupported types", () => {
    const { accepted, errors } = checkFiles([], [file("doc.pdf", 10, "application/pdf"), file("a.gif", 10, "image/gif")]);
    expect(accepted).toEqual([]);
    expect(errors).toHaveLength(2);
    expect(errors[0]).toMatch(/doc\.pdf/);
  });

  it("accepts uppercase extension", () => {
    const { accepted, errors } = checkFiles([], [file("photo.JPG"), file("NOTES.MD")]);
    expect(errors).toEqual([]);
    expect(accepted.map((a) => a.kind)).toEqual(["image", "text"]);
  });

  it("rejects images when allowImages is false while still accepting text files", () => {
    const imgRes = checkFiles([], [file("photo.png", 10, "image/png")], { allowImages: false });
    expect(imgRes.accepted).toEqual([]);
    expect(imgRes.errors).toEqual(["photo.png: this engine does not support image attachments."]);

    const mdRes = checkFiles([], [file("notes.md")], { allowImages: false });
    expect(mdRes.errors).toEqual([]);
    expect(mdRes.accepted.map((a) => [a.file.name, a.kind])).toEqual([["notes.md", "text"]]);
  });
});

describe("toRawAttachments", () => {
  it("reads files to base64 without the data: prefix", async () => {
    const list: PendingAttachment[] = [
      { id: "1", kind: "text", file: new File(["hé"], "a.md") },
      { id: "2", kind: "image", file: new File([new Uint8Array(PNG)], "p.PNG") },
    ];
    const raw = await toRawAttachments(list);
    expect(raw).toEqual([
      { name: "a.md", mime: "text/markdown", data: Buffer.from("hé").toString("base64") },
      { name: "p.PNG", mime: "image/png", data: Buffer.from(PNG).toString("base64") },
    ]);
  });
});
