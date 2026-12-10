import { slugifyHeading } from "@/lib/obsidian/heading-slug";

export interface Section {
  key: string;
  heading: string | null;
  level: number;
  start: number;
  end: number;
  chars: number;
}

/**
 * Splits markdown into sections by ATX headings (ignoring fenced code).
 * A section runs from its heading line to the next heading of the same or a
 * higher level. The first entry is "_intro" (text before the first heading),
 * present only when non-empty.
 */
export function splitSections(markdown: string): Section[] {
  const heads: { heading: string; level: number; start: number }[] = [];
  let fence: { ch: string; len: number } | null = null;
  let pos = 0;
  for (const line of markdown.split("\n")) {
    const lineStart = pos;
    pos += line.length + 1;
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (f && f[1][0] === fence.ch && f[1].length >= fence.len && /^\s*$/.test(line.slice(f[0].length))) {
        fence = null;
      }
      continue;
    }
    if (f) {
      fence = { ch: f[1][0], len: f[1].length };
      continue;
    }
    const h = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*\r?$/.exec(line);
    if (h) heads.push({ heading: h[2].trim(), level: h[1].length, start: lineStart });
  }

  const out: Section[] = [];
  const firstStart = heads.length ? heads[0].start : markdown.length;
  if (markdown.slice(0, firstStart).trim()) {
    out.push({ key: "_intro", heading: null, level: 0, start: 0, end: firstStart, chars: firstStart });
  }
  const used = new Set<string>(out.map((s) => s.key));
  heads.forEach((h, i) => {
    let end = markdown.length;
    for (let j = i + 1; j < heads.length; j++) {
      if (heads[j].level <= h.level) {
        end = heads[j].start;
        break;
      }
    }
    const base = slugifyHeading(h.heading) || "section";
    let key = base;
    for (let n = 2; used.has(key); n++) key = `${base}-${n}`;
    used.add(key);
    out.push({ key, heading: h.heading, level: h.level, start: h.start, end, chars: end - h.start });
  });
  return out;
}
