import { randomUUID } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { buildSourcesSurface, type SourceRef } from "@/lib/agent/a2ui";
import {
  CUSTOM_A2UI,
  CUSTOM_AGENT_TRAIL,
  CUSTOM_OPEN_NOTE,
  EventType,
  type CustomEvent,
  type TrailKind,
} from "@/lib/agent/ag-ui";
import { LIMITS } from "@/lib/agent/config";
import { runRegistry, type Run, type RunRegistry } from "@/lib/agent/run-bus";
import {
  ToolError,
  neighbors,
  outline,
  readSection,
  resolveNote,
  searchTool,
  vaultMap,
} from "@/lib/agent/vault-tools";
import type { VaultIndex } from "@/lib/obsidian/types";

export const VAULT_TOOL_NAMES = [
  "vault_map",
  "search_vault",
  "get_neighbors",
  "get_outline",
  "read_section",
  "open_note",
  "show_sources",
] as const;
export type VaultToolName = (typeof VAULT_TOOL_NAMES)[number];

/** What a tool body returns: the JSON payload for the model and a short summary for the UI. */
interface ToolOutcome {
  data: unknown;
  summary: string;
}

interface ToolCtx {
  emit(name: string, value: unknown): void;
  trail(slug: string, kind: TrailKind): void;
}

const fmt = (n: number) => n.toLocaleString("en-US");

function jsonResult(data: unknown, isError = false): CallToolResult {
  const result: CallToolResult = { content: [{ type: "text", text: JSON.stringify(data) }] };
  if (isError) result.isError = true;
  return result;
}

const pathArg = z
  .string()
  .min(1)
  .max(LIMITS.maxPathChars)
  .describe("Note slug (e.g. \"Folder/Note\") or vault-relative file path (e.g. \"Folder/Note.md\").");

/**
 * An MCP server bound to one run: every tool reads `index` and reports its
 * progress as AG-UI events on `run`. Create one per HTTP request (stateless).
 */
export function createVaultMcpServer(
  run: Run,
  index: VaultIndex,
  registry: RunRegistry = runRegistry
): McpServer {
  const server = new McpServer({ name: "vault", version: "1.0.0" });

  /**
   * Wraps a tool body with the TOOL_CALL_* event sequence and ToolError
   * handling. CUSTOM events a body produces (`ctx.emit`, `ctx.trail`) are held
   * and emitted after TOOL_CALL_RESULT, and dropped if the body throws.
   */
  const wrap =
    <A extends Record<string, unknown>>(name: VaultToolName, body: (args: A, ctx: ToolCtx) => ToolOutcome) =>
    async (args: A): Promise<CallToolResult> => {
      const pending: CustomEvent[] = [];
      const ctx: ToolCtx = {
        emit: (customName, value) => pending.push({ type: EventType.CUSTOM, name: customName, value }),
        trail: (slug, kind) => {
          const step = registry.addTrail(run, slug, kind);
          if (step) pending.push({ type: EventType.CUSTOM, name: CUSTOM_AGENT_TRAIL, value: step });
        },
      };
      const toolCallId = randomUUID();
      run.stats.toolCalls += 1;
      run.emit({ type: EventType.TOOL_CALL_START, toolCallId, toolCallName: name });
      run.emit({ type: EventType.TOOL_CALL_ARGS, toolCallId, delta: JSON.stringify(args ?? {}) });
      run.emit({ type: EventType.TOOL_CALL_END, toolCallId });
      const result = (summary: string) =>
        run.emit({ type: EventType.TOOL_CALL_RESULT, messageId: randomUUID(), toolCallId, content: summary, role: "tool" });
      try {
        const out = body(args, ctx);
        result(out.summary);
        for (const e of pending) run.emit(e);
        return jsonResult(out.data);
      } catch (error) {
        if (error instanceof ToolError) {
          result(`error: ${error.code}`);
          return jsonResult({ error: error.code, message: error.message }, true);
        }
        console.error(`[agent/mcp] ${name} failed`, error);
        result("error: internal");
        return jsonResult({ error: "internal", message: "Internal error" }, true);
      }
    };

  server.registerTool(
    "vault_map",
    {
      description:
        "Overview of the vault: total note count, folders, the most-linked hub notes and tag counts. Call this first to orient yourself.",
      inputSchema: {},
    },
    wrap("vault_map", () => {
      const m = vaultMap(index);
      return { data: m, summary: `${m.totalNotes} notes, ${m.hubs.length} hubs` };
    })
  );

  server.registerTool(
    "search_vault",
    {
      description: `Full-text search over all notes. Returns up to ${LIMITS.searchLimit} results with slug, title, score and a ~${LIMITS.snippetChars}-char snippet.`,
      inputSchema: {
        query: z.string().min(1).max(LIMITS.maxQueryChars).describe("Words to search for."),
        limit: z.number().int().min(1).max(LIMITS.searchLimit).optional().describe(`Max results (1-${LIMITS.searchLimit}).`),
      },
    },
    wrap<{ query: string; limit?: number }>("search_vault", ({ query, limit }, { trail }) => {
      const results = searchTool(index, query, limit);
      for (const r of results) trail(r.slug, "visited");
      return { data: { results }, summary: `${results.length} results` };
    })
  );

  server.registerTool(
    "get_neighbors",
    {
      description: `Notes linked to/from a note (outgoing links, backlinks, shared tags), up to depth ${LIMITS.neighborDepth} and ${LIMITS.neighborMax} notes, each with a short description.`,
      inputSchema: {
        path: pathArg,
        depth: z.number().int().min(1).max(LIMITS.neighborDepth).optional().describe(`Link distance (1-${LIMITS.neighborDepth}, default 1).`),
      },
    },
    wrap<{ path: string; depth?: number }>("get_neighbors", ({ path, depth }, { trail }) => {
      const notes = neighbors(index, path, depth);
      for (const n of notes) trail(n.slug, "visited");
      return { data: { notes }, summary: `${notes.length} notes` };
    })
  );

  server.registerTool(
    "get_outline",
    {
      description:
        "A note's frontmatter and its sections (unique key, heading, level, chars). Use the section keys with read_section to read only what you need.",
      inputSchema: { path: pathArg },
    },
    wrap<{ path: string }>("get_outline", ({ path }, { trail }) => {
      const o = outline(index, path);
      trail(o.slug, "visited");
      return { data: o, summary: `${o.sections.length} sections` };
    })
  );

  server.registerTool(
    "read_section",
    {
      description:
        `Read the raw markdown of one section of a note (by key from get_outline), or of the whole note when section is omitted. ` +
        `Any read is capped at ${fmt(LIMITS.sectionCap)} chars (a whole-note read past that returns truncated: true; read the rest by section key). ` +
        `Each section (and the whole note) can be read only once per conversation (error already_read). ` +
        `Budget per question: ${LIMITS.maxReads} reads and ${fmt(LIMITS.maxReadChars)} chars; past it the error is budget_exceeded — stop reading and answer.`,
      inputSchema: {
        path: pathArg,
        section: z.string().max(LIMITS.maxSectionKeyChars).optional().describe("Section key from get_outline; omit to read the whole note."),
      },
    },
    wrap<{ path: string; section?: string }>("read_section", ({ path, section }, { trail }) => {
      const r = readSection(index, path, run.ledger, section);
      run.stats.charsRead += r.content.length;
      trail(r.slug, "read");
      return {
        data: r,
        summary: `${fmt(r.content.length)} chars${r.truncated ? " (truncated)" : ""}`,
      };
    })
  );

  server.registerTool(
    "open_note",
    {
      description:
        "Open a note in the user's viewer and highlight a passage. Call once, on the most relevant passage. The quote must be copied verbatim from read_section output.",
      inputSchema: {
        path: pathArg,
        quote: z.string().min(1).max(LIMITS.maxQuoteChars).describe("Exact text copied from read_section output."),
        heading: z.string().max(LIMITS.maxHeadingChars).optional().describe("Heading of the section containing the quote."),
      },
    },
    wrap<{ path: string; quote: string; heading?: string }>("open_note", ({ path, quote, heading }, { emit, trail }) => {
      const note = resolveNote(index, path);
      const value: { slug: string; quote: string; heading?: string } = { slug: note.slug, quote };
      if (heading !== undefined) value.heading = heading;
      emit(CUSTOM_OPEN_NOTE, value);
      trail(note.slug, "opened");
      return { data: { opened: note.slug }, summary: `opened ${note.slug}` };
    })
  );

  server.registerTool(
    "show_sources",
    {
      description:
        "Show the sources of your answer to the user as cards with an Open button. Call once at the end. Quotes must be copied verbatim from read_section output. Unknown notes are dropped.",
      inputSchema: {
        sources: z
          .array(
            z.object({
              path: pathArg,
              quote: z.string().min(1).max(LIMITS.maxQuoteChars).describe("Exact text copied from read_section output."),
              heading: z.string().max(LIMITS.maxHeadingChars).optional(),
            })
          )
          .min(1)
          .max(20),
      },
    },
    wrap<{ sources: { path: string; quote: string; heading?: string }[] }>("show_sources", ({ sources }, { emit }) => {
      const refs: SourceRef[] = [];
      for (const s of sources) {
        let slug: string;
        let title: string;
        try {
          const note = resolveNote(index, s.path);
          slug = note.slug;
          title = note.title;
        } catch (error) {
          if (error instanceof ToolError) continue;
          throw error;
        }
        const ref: SourceRef = { path: slug, quote: s.quote, title };
        if (s.heading !== undefined) ref.heading = s.heading;
        refs.push(ref);
      }
      const messages = buildSourcesSurface(`sources-${randomUUID()}`, refs);
      if (messages.length) emit(CUSTOM_A2UI, messages);
      const dropped = sources.length - refs.length;
      return {
        data: { shown: refs.map((r) => r.path), dropped },
        summary: `${refs.length} sources${dropped ? `, ${dropped} dropped` : ""}`,
      };
    })
  );

  return server;
}
