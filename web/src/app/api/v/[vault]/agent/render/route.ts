import { unstable_rethrow } from "next/navigation";
import { agentEnabled, LIMITS } from "@/lib/agent/config";
import { filterChatHtml } from "@/lib/agent/note-html";
import {
  BodyTooLargeError,
  isJsonContentType,
  jsonResponse as json,
  originAllowed,
  readCappedText,
} from "@/lib/agent/request-guards";
import { parseNoteMarkdown } from "@/lib/obsidian/parser";
import {
  isVaultNotFound,
  vaultFromRouteParam,
  vaultNotFoundResponse,
  type VaultIndexLoader,
} from "@/lib/obsidian/vault-api";
import { getVaultIndex } from "@/lib/obsidian/vault-registry";

// Renders a finished agent answer through the note pipeline so the chat can show
// it like a note. Model output is untrusted: the HTML goes through the note
// sanitizer and then `filterChatHtml`, which strips remote resource loads.
// No route segment config (cacheComponents rejects it); POST is never cached.

/** Upper bound on the raw body in bytes. */
export const MAX_RENDER_BYTES = 65_536;

type RenderContext = { params: Promise<{ vault: string }> };

export function createRenderPostHandler(
  deps: { load?: VaultIndexLoader; maxConcurrent?: number } = {}
): (req: Request, ctx: RenderContext) => Promise<Response> {
  const load = deps.load ?? getVaultIndex;
  const maxConcurrent = deps.maxConcurrent ?? LIMITS.maxConcurrentRenders;
  let active = 0;

  return async function POST(req: Request, ctx: RenderContext): Promise<Response> {
    try {
      const raw = (await ctx.params)?.vault;
      const contentType = req.headers.get("content-type");
      if (!agentEnabled()) return json(404, { error: "Not found" });
      if (!isJsonContentType(contentType)) return json(415, { error: "unsupported_media_type" });
      if (!originAllowed(req)) return json(403, { error: "forbidden_origin" });

      let text: string;
      try {
        text = await readCappedText(req, MAX_RENDER_BYTES);
      } catch (error) {
        if (error instanceof BodyTooLargeError) return json(413, { error: "body_too_large" });
        throw error;
      }

      if (active >= maxConcurrent) return json(429, { error: "busy" });
      active += 1;
      try {
        const vault = vaultFromRouteParam(raw);
        if (vault === null) return vaultNotFoundResponse();
        let index;
        try {
          index = await load(vault);
        } catch (error) {
          if (isVaultNotFound(error)) return vaultNotFoundResponse();
          throw error;
        }

        let body: unknown;
        try {
          body = JSON.parse(text);
        } catch {
          return json(400, { error: "invalid_json" });
        }
        const markdown = (body as { markdown?: unknown } | null)?.markdown;
        if (typeof markdown !== "string") return json(400, { error: "invalid_markdown" });

        const parsed = await parseNoteMarkdown(markdown, "", index, {
          maxEmbeds: LIMITS.maxChatEmbeds,
        });
        return json(200, { html: filterChatHtml(parsed.html, vault) });
      } finally {
        active -= 1;
      }
    } catch (error) {
      unstable_rethrow(error);
      console.error("[agent/render] failed", error);
      return json(500, { error: "Render failed" });
    }
  };
}

export const POST = createRenderPostHandler();
