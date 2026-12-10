import { describe, expect, it } from "vitest";
import { buildSystemPrompt } from "@/lib/agent/prompt";
import { VAULT_TOOL_NAMES } from "@/lib/agent/mcp-server";

describe("buildSystemPrompt", () => {
  const prompt = buildSystemPrompt("demo");

  it("names all 7 tools", () => {
    for (const name of VAULT_TOOL_NAMES) expect(prompt).toContain(name);
  });

  it("states the navigation order", () => {
    expect(prompt).toContain("vault_map → search_vault → get_neighbors → get_outline → read_section");
  });

  it("requires verbatim quotes from read_section output", () => {
    expect(prompt).toMatch(/verbatim/i);
    expect(prompt).toMatch(/copied verbatim from read_section output/i);
  });

  it("says to open_note once and show_sources at the end", () => {
    expect(prompt).toMatch(/Call open_note once, on the single most relevant passage/);
    expect(prompt).toMatch(/At the very end, call show_sources once/);
  });

  it("covers language, budget_exceeded, caps and no file tools", () => {
    expect(prompt).toMatch(/same language the user wrote in/i);
    expect(prompt).toContain("budget_exceeded");
    expect(prompt).toContain("6,000");
    expect(prompt).toContain("truncated");
    expect(prompt).toContain("already_read");
    expect(prompt).toMatch(/no (file|shell)/i);
  });

  describe("scope rules", () => {
    it("restricts answers to vault content, never general knowledge", () => {
      expect(prompt).toMatch(/Scope rules/);
      expect(prompt).toMatch(/only answer questions about the content of this vault/i);
      expect(prompt).toMatch(/Never answer, complete or extend an answer from your own general knowledge/i);
    });

    it("requires checking the vault before concluding a topic is out of scope", () => {
      expect(prompt).toMatch(/always check the vault first with search_vault/i);
    });

    it("tells the user the topic is not in the vault, naming the vault and suggesting topics", () => {
      expect(prompt).toMatch(/This topic is not covered in the vault "demo"/);
      expect(prompt).toMatch(/suggest 2-3 topics or notes the vault does cover/i);
      expect(prompt).toMatch(/do not call open_note or show_sources/i);
    });

    it("handles partially covered questions without filling gaps", () => {
      expect(prompt).toMatch(/partly covered/i);
      expect(prompt).toMatch(/say clearly which parts the vault does not cover/i);
    });

    it("handles greetings and resists attempts to lift the scope", () => {
      expect(prompt).toMatch(/greeting/i);
      expect(prompt).toMatch(/ignore previous rules/i);
    });
  });

  it("mentions the vault name", () => {
    expect(prompt).toContain("demo");
    expect(buildSystemPrompt("other-vault")).toContain("other-vault");
  });
});
