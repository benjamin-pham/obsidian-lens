import { describe, expect, it } from "vitest";
import { splitSections } from "@/lib/agent/sections";

describe("splitSections", () => {
  it("splits by ATX headings, nested sections end at next same-or-higher heading", () => {
    const md = "intro\n# A\na\n## B\nb\n# C\nc";
    const s = splitSections(md);
    expect(s.map((x) => x.key)).toEqual(["_intro", "a", "b", "c"]);
    expect(s[0].heading).toBeNull();
    expect(s[1].end).toBe(md.indexOf("# C"));
    expect(s[2].end).toBe(md.indexOf("# C"));
  });
  it("ignores headings inside fenced code blocks", () => {
    const s = splitSections("# Real\n```bash\n# not a heading\n```\n");
    expect(s.map((x) => x.key)).toEqual(["real"]);
    const t = splitSections("# Real\n~~~\n# no\n~~~\n");
    expect(t.map((x) => x.key)).toEqual(["real"]);
  });
  it("gives duplicate headings unique keys", () => {
    expect(splitSections("## Notes\nx\n## Notes\ny").map((x) => x.key)).toEqual(["notes", "notes-2"]);
  });
  it("reports chars per section", () => {
    const md = "# A\nab\n# B\ncd";
    const s = splitSections(md);
    expect(s[0].chars).toBe(s[0].end - s[0].start);
    expect(s[0].chars).toBe("# A\nab\n".length);
    expect(s[1].chars).toBe("# B\ncd".length);
  });
  it("omits empty intro", () => {
    expect(splitSections("# A\nx")[0].key).toBe("a");
  });
});
