import { ATTACHMENT_LIMITS, TEXT_ATTACHMENT_EXTS } from "./config";

export interface RawAttachment { name: string; mime: string; data: string }
export type ValidatedAttachment =
  | { kind: "text"; name: string; text: string; size: number }
  | { kind: "image"; name: string; mime: "image/png" | "image/jpeg" | "image/webp"; data: Buffer; size: number };
export type AttachmentResult = { ok: true; attachments: ValidatedAttachment[] } | { ok: false; detail: string };
export function validateAttachments(raw: unknown): AttachmentResult {
  if (raw === undefined) return { ok: true, attachments: [] };
  if (!Array.isArray(raw)) return { ok: false, detail: "Attachments must be an array." };
  if (raw.length > ATTACHMENT_LIMITS.maxFiles) return { ok: false, detail: "At most 5 files per message." };
  const attachments: ValidatedAttachment[] = [];
  let total = 0;
  for (const item of raw) {
    if (!item || typeof item !== "object" || typeof item.name !== "string" || typeof item.mime !== "string" || typeof item.data !== "string") return { ok: false, detail: "Each file needs string name, mime and data." };
    const data = Buffer.from(item.data, "base64");
    if (data.toString("base64") !== item.data) return { ok: false, detail: "Invalid base64 data." };
    total += data.length;
    if (total > ATTACHMENT_LIMITS.maxTotalBytes) return { ok: false, detail: "Attachments must total at most 12 MB." };
    const mime = imageMime(data);
    if (mime) {
      if (data.length > ATTACHMENT_LIMITS.maxImageBytes) return { ok: false, detail: "Images must be at most 4 MB." };
      attachments.push({ kind: "image", name: sanitizeAttachmentName(item.name), mime, data, size: data.length });
      continue;
    }
    if (item.mime.toLowerCase().startsWith("image/")) return { ok: false, detail: "Use PNG, JPEG or WebP image bytes." };
    const ext = attachmentExt(item.name);
    if (!TEXT_ATTACHMENT_EXTS.some(allowed => allowed === ext)) return { ok: false, detail: "Use .md, .txt, .csv or .json text files." };
    if (data.length > ATTACHMENT_LIMITS.maxTextBytes) return { ok: false, detail: "Text files must be at most 100 KB." };
    let text: string;
    try { text = new TextDecoder("utf-8", { fatal: true }).decode(data); }
    catch { return { ok: false, detail: "Text must be valid UTF-8." }; }
    attachments.push({ kind: "text", name: sanitizeAttachmentName(item.name), text, size: data.length });
  }
  return { ok: true, attachments };
}

function imageMime(data: Buffer): "image/png" | "image/jpeg" | "image/webp" | undefined {
  if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (data.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return "image/jpeg";
  if (data.subarray(0, 4).equals(Buffer.from("RIFF")) && data.subarray(8, 12).equals(Buffer.from("WEBP"))) return "image/webp";
  return undefined;
}

/** Lowercased extension with its dot (".md"), or "" when the name has no dot. */
export function attachmentExt(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot === -1 ? "" : name.slice(dot).toLowerCase();
}

/** Display label only; never a filesystem path. */
export function sanitizeAttachmentName(name: string): string {
  let result = "";
  for (const char of name) {
    const code = char.codePointAt(0)!;
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) continue;
    if (result.length + char.length > 120) break;
    result += char;
  }
  return result;
}
