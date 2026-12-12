import { unstable_rethrow } from "next/navigation";
import { NextResponse } from "next/server";
import { buildNoteMarkdown } from "@/lib/obsidian/note-markdown";
import { renderNote } from "@/lib/obsidian/render-cache";
import { getNoteBySlug } from "@/lib/obsidian/vault";
import {
  decodeSlugSegments,
  isVaultNotFound,
  vaultFromRouteParam,
  vaultNotFoundResponse,
  type VaultIndexLoader,
} from "@/lib/obsidian/vault-api";
import { getVaultIndex } from "@/lib/obsidian/vault-registry";

type NoteParams = { vault: string; slug?: string[] };

const NO_STORE = { "Cache-Control": "no-store" } as const;

const notFound = (error: string) =>
  NextResponse.json({ error }, { status: 404, headers: NO_STORE });

/**
 * Factory for `GET /api/v/[vault]/markdown/[...slug]?section=<heading-id>`:
 * the note (or one heading section) as Markdown for "Copy as Markdown".
 * Accepts a custom index loader for testing.
 */
export function createNoteMarkdownGetHandler(load: VaultIndexLoader = getVaultIndex) {
  return async function GET(
    request: Request,
    context: { params: Promise<NoteParams> }
  ): Promise<Response> {
    try {
      return await handleGet(request, context);
    } catch (error) {
      unstable_rethrow(error);
      console.error("[markdown] request failed", error);
      return NextResponse.json(
        { error: "Internal Server Error" },
        { status: 500, headers: NO_STORE }
      );
    }
  };

  async function handleGet(
    request: Request,
    context: { params: Promise<NoteParams> }
  ): Promise<Response> {
    const params = await context.params;
    const vault = vaultFromRouteParam(params?.vault);
    if (vault === null) return vaultNotFoundResponse();
    let index;
    try {
      index = await load(vault);
    } catch (error) {
      if (isVaultNotFound(error)) return vaultNotFoundResponse();
      throw error;
    }

    const slug = decodeSlugSegments(params?.slug);
    const note = slug ? getNoteBySlug(index, slug) : undefined;
    if (!note) return notFound("Note not found");

    const section = new URL(request.url).searchParams.get("section") || undefined;
    const headings = section ? (await renderNote(index, note)).headings : [];
    const markdown = buildNoteMarkdown(note, headings, section);
    if (markdown === null) return notFound("Section not found");

    return new Response(markdown, {
      status: 200,
      headers: { "Content-Type": "text/markdown; charset=utf-8", ...NO_STORE },
    });
  }
}

export const GET = createNoteMarkdownGetHandler();
