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

  it("mentions the vault name", () => {
    expect(prompt).toContain("demo");
    expect(buildSystemPrompt("other-vault")).toContain("other-vault");
  });
});
