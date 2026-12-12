import { copyTextAsync } from "@/lib/clipboard";
import { apiNoteMarkdownHref } from "./url";

/** The note (or one heading section) as Markdown; throws on a non-OK response. */
export async function fetchNoteMarkdown(vault: string, slug: string, section?: string): Promise<string> {
  const res = await fetch(apiNoteMarkdownHref(vault, slug, section));
  if (!res.ok) throw new Error(`Markdown request failed: ${res.status}`);
  return res.text();
}

/** Copies the note (or section) as Markdown; resolves to whether it worked. */
export function copyNoteMarkdown(vault: string, slug: string, section?: string): Promise<boolean> {
  return copyTextAsync(() => fetchNoteMarkdown(vault, slug, section));
}
