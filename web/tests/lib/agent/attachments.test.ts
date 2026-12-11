import { describe, expect, it } from "vitest";
import { attachmentExt, validateAttachments, sanitizeAttachmentName } from "@/lib/agent/attachments";

describe("attachments", () => {
  it("accepts absent attachments", () => {
    expect(validateAttachments(undefined)).toEqual({ ok: true, attachments: [] });
    expect(validateAttachments([])).toEqual({ ok: true, attachments: [] });
  });
});

const file = (name = "note.txt", bytes = Buffer.from("hello"), mime = "text/plain") => ({ name, mime, data: bytes.toString("base64") });
function rejects(raw: unknown, detail?: string) {
  const result = validateAttachments(raw);
  expect(result.ok).toBe(false);
  if (!result.ok) {
    expect(result.detail.length).toBeGreaterThan(0);
    if (detail) expect(result.detail).toContain(detail);
  }
}
it.each([null, {}, "files", 1])("rejects non-array %j", raw => rejects(raw));
it.each([null, {}, { name: 1, mime: "", data: "" }, { name: "a.txt", mime: null, data: "" }, { name: "a.txt", mime: "", data: 1 }])("rejects malformed entry %j", raw => rejects([raw]));
it("rejects six files with the count limit", () => rejects(Array.from({ length: 6 }, () => file()), "5"));

it.each(["!", "aGVsbG8", "aGVsbG8=\n", "Zh==", "====", "a==="])("rejects malformed base64 %j", data => rejects([{ ...file(), data }]));
it.each([".md", ".txt", ".csv", ".json", ".MD", ".TXT", ".CSV", ".JSON"])("accepts uppercase extensions and text %s", ext => {
  expect(validateAttachments([file(`report${ext}`, Buffer.from("héllo"))])).toEqual({ ok: true, attachments: [{ kind: "text", name: `report${ext}`, text: "héllo", size: 6 }] });
});
it("accepts empty text", () => expect(validateAttachments([file("empty.txt", Buffer.alloc(0))])).toEqual({ ok: true, attachments: [{kind: "text", name: "empty.txt", text: "", size: 0 }] }));
it("rejects exe", () => rejects([file("run.exe")]));
it("attachmentExt is empty for a name with no dot, else the lowercased extension", () => {
  expect(attachmentExt("README")).toBe("");
  expect(attachmentExt("notes.MD")).toBe(".md");
  expect(attachmentExt("a.b.txt")).toBe(".txt");
});
it("rejects a dot-less name as an unsupported text file type", () => rejects([file("README")], "Use .md, .txt, .csv or .json"));
it("rejects invalid UTF-8", () => rejects([file("bad.txt", Buffer.from([0xc3, 0x28]))]));
it("rejects text over 100 KB decoded", () => rejects([file("big.txt", Buffer.alloc(100 * 1024 + 1))], "100"));
it("accepts exactly 100 KB text and five files", () => {
  const result = validateAttachments([file("big.txt", Buffer.alloc(100 * 1024)), ...Array.from({length: 4}, () => file())]);
  expect(result.ok).toBe(true);
  if (result.ok) expect(result.attachments).toHaveLength(5);
});

const signatures = [
  ["image/png", Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a])],
  ["image/jpeg", Buffer.from([0xff,0xd8,0xff])],
  ["image/webp", Buffer.from("RIFF1234WEBP")],
] as const;
function image(size: number) { const bytes = Buffer.alloc(size); signatures[0][1].copy(bytes); return file("photo.PNG", bytes, "image/png"); }
it.each(signatures)("detects %s by signature regardless of client mime", (mime, bytes) => {
  for (const clientMime of ["application/octet-stream", "image/png", "text/plain", ""]) {
    expect(validateAttachments([file("photo.JPG", bytes, clientMime)])).toEqual({ok: true, attachments: [{kind: "image", name: "photo.JPG", mime, data: bytes, size: bytes.length}]});
  }
});
it.each([Buffer.from("not an image"), Buffer.from("RIFF1234NOPE"), Buffer.from([0x89,0x50,0x4e])])("rejects unsupported image bytes %j", bytes => rejects([file("fake.txt", bytes, "image/png")]));
it("rejects image over 4 MB decoded", () => rejects([image(4 * 1024 * 1024 + 1)], "4"));
it("accepts exactly 12 MB total and 4 MB per image", () => {
  const result = validateAttachments(Array.from({length: 3}, () => image(4 * 1024 * 1024)));
  expect(result.ok).toBe(true);
  if (result.ok) expect(result.attachments.map(a => a.size)).toEqual([4194304,4194304,4194304]);
});
it("rejects total over 12 MB decoded", () => rejects([...Array.from({length: 3}, () => image(4 * 1024 * 1024)), file("a.txt", Buffer.from("a"))], "12"));

it("strips C0/C1 controls and truncates names to 120 characters", () => {
  const controls = String.fromCharCode(...Array.from({length: 32}, (_, i) => i), ...Array.from({length: 33}, (_, i) => i + 127));
  expect(sanitizeAttachmentName(`${controls}${"a".repeat(200)}`)).toBe("a".repeat(120));
});
it("preserves label delimiters for composition", () => {
  expect(sanitizeAttachmentName('a"<b>.txt')).toBe('a"<b>.txt');
  expect(sanitizeAttachmentName('"'.repeat(200)).length).toBeLessThanOrEqual(120);
});
it("sanitizes returned text and image names", () => {
  const result = validateAttachments([file('a\n".txt'), file('b\u0085<.png', signatures[0][1])]);
  expect(result.ok).toBe(true);
  if (result.ok) expect(result.attachments.map(a => a.name)).toEqual(['a".txt', "b<.png"]);
});
it("rejects WebP markers with high bits set", () => {
  const bytes = Buffer.from("RIFF1234WEBP");
  bytes[0] = 0xd2;
  rejects([file("fake.webp", bytes, "image/webp")]);
});
