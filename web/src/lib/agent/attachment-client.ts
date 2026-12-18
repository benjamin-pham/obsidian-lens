import type { RawAttachment } from "./attachments";
import { ATTACHMENT_LIMITS, TEXT_ATTACHMENT_EXTS } from "./config";

/** A file picked in the composer, not yet sent. */
export interface PendingAttachment { id: string; file: File; kind: "text" | "image"; previewUrl?: string }
/** What chat history keeps about an attachment (never its content). */
export type AttachmentMeta = { name: string; kind: "text" | "image"; size: number };

const IMAGE_MIMES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
};
const TEXT_MIMES: Record<string, string> = {
  ".md": "text/markdown",
  ".txt": "text/plain",
  ".csv": "text/csv",
  ".json": "application/json",
};

function extOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot === -1 ? "" : name.slice(dot).toLowerCase();
}

function kindOf(file: File): PendingAttachment["kind"] | null {
  const ext = extOf(file.name);
  if (Object.values(IMAGE_MIMES).includes(file.type.toLowerCase()) || ext in IMAGE_MIMES) return "image";
  if (TEXT_ATTACHMENT_EXTS.some((allowed) => allowed === ext)) return "text";
  return null;
}

let seq = 0;

/**
 * Checks `incoming` against the attachment limits given the already accepted
 * `current` list. Accepted files get an id (and an object URL for images);
 * each rejected file yields one short error.
 */
export function checkFiles(
  current: PendingAttachment[],
  incoming: File[],
  opts: { allowImages?: boolean } = {},
): { accepted: PendingAttachment[]; errors: string[] } {
  const accepted: PendingAttachment[] = [];
  const errors: string[] = [];
  let count = current.length;
  let total = current.reduce((sum, a) => sum + a.file.size, 0);
  for (const file of incoming) {
    const kind = kindOf(file);
    if (!kind) {
      errors.push(`${file.name}: use .md, .txt, .csv, .json, PNG, JPEG or WebP.`);
      continue;
    }
    if (opts.allowImages === false && kind === "image") {
      errors.push(`${file.name}: this engine does not support image attachments.`);
      continue;
    }
    if (count >= ATTACHMENT_LIMITS.maxFiles) {
      errors.push(`${file.name}: at most ${ATTACHMENT_LIMITS.maxFiles} files per message.`);
      continue;
    }
    if (kind === "text" && file.size > ATTACHMENT_LIMITS.maxTextBytes) {
      errors.push(`${file.name}: text files must be at most 100 KB.`);
      continue;
    }
    if (kind === "image" && file.size > ATTACHMENT_LIMITS.maxImageBytes) {
      errors.push(`${file.name}: images must be at most 4 MB.`);
      continue;
    }
    if (total + file.size > ATTACHMENT_LIMITS.maxTotalBytes) {
      errors.push(`${file.name}: attachments must total at most 12 MB.`);
      continue;
    }
    count += 1;
    total += file.size;
    seq += 1;
    accepted.push({
      id: `att-${Date.now().toString(36)}-${seq}`,
      file,
      kind,
      ...(kind === "image" ? { previewUrl: URL.createObjectURL(file) } : {}),
    });
  }
  return { accepted, errors };
}

function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const url = String(reader.result ?? "");
      resolve(url.slice(url.indexOf(",") + 1));
    };
    reader.onerror = () => reject(reader.error ?? new Error(`Cannot read ${file.name}`));
    reader.readAsDataURL(file);
  });
}

function mimeOf(a: PendingAttachment): string {
  const ext = extOf(a.file.name);
  if (a.kind === "text") return TEXT_MIMES[ext] ?? "text/plain";
  const type = a.file.type.toLowerCase();
  if (Object.values(IMAGE_MIMES).includes(type)) return type;
  return IMAGE_MIMES[ext] ?? "image/png";
}

/** Reads the files to base64 for the run request (the server re-validates). */
export function toRawAttachments(list: PendingAttachment[]): Promise<RawAttachment[]> {
  return Promise.all(
    list.map(async (a) => ({ name: a.file.name, mime: mimeOf(a), data: await readBase64(a.file) })),
  );
}

/** History-safe metadata of pending attachments. */
export function toAttachmentMeta(list: PendingAttachment[]): AttachmentMeta[] {
  return list.map((a) => ({ name: a.file.name, kind: a.kind, size: a.file.size }));
}
