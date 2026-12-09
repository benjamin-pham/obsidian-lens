import { unstable_rethrow } from "next/navigation";
import { NextResponse } from "next/server";
import { renderNote } from "@/lib/obsidian/render-cache";
import type { NoteApiResponse } from "@/lib/obsidian/types";
import {
  buildVaultIndex,
  getBacklinksForSlug,
  getNoteBySlug,
} from "@/lib/obsidian/vault";
import { getVaultIndex } from "@/lib/obsidian/vault-service";

const NO_STORE = { "Cache-Control": "no-store" } as const;

function decodeSlugSegments(segments?: string[]): string {
  if (!segments || segments.length === 0) {
    return "";
  }
  return segments
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    })
    .join("/")
    .normalize("NFC");
}

/**
 * Factory for the `/api/notes/[...slug]` GET handler (accepts custom vaultDir for testing).
 */
export function createNoteGetHandler(vaultDir?: string) {
  return async function GET(
    _request: Request,
    context: { params: Promise<{ slug?: string[] }> }
  ): Promise<Response> {
    try {
      return await handleGet(context);
    } catch (error) {
      unstable_rethrow(error);
      console.error("[notes] request failed", error);
      return NextResponse.json(
        { error: "Internal Server Error" },
        { status: 500, headers: NO_STORE }
      );
    }
  };

  async function handleGet(context: {
    params: Promise<{ slug?: string[] }>;
  }): Promise<Response> {
    const resolvedParams = await context.params;
    const slug = decodeSlugSegments(resolvedParams?.slug);

    if (!slug) {
      return NextResponse.json(
        { error: "Note not found" },
        { status: 404, headers: NO_STORE }
      );
    }

    const index = vaultDir ? await buildVaultIndex(vaultDir) : await getVaultIndex();
    const note = getNoteBySlug(index, slug);

    if (!note) {
      return NextResponse.json(
        { error: "Note not found" },
        { status: 404, headers: NO_STORE }
      );
    }

    const { html, headings } = await renderNote(index, note);
    const backlinks = getBacklinksForSlug(index, note.slug);

    const payload: NoteApiResponse = {
      slug: note.slug,
      filePath: note.filePath,
      title: note.title,
      tags: note.tags,
      ...(note.description !== undefined ? { description: note.description } : {}),
      frontmatter: note.frontmatter,
      wordCount: note.wordCount,
      charCount: note.charCount,
      html,
      headings,
      backlinks,
    };

    const cacheControl =
      process.env.NODE_ENV === "development"
        ? "no-store"
        : "public, max-age=30, stale-while-revalidate=30";

    return NextResponse.json(payload, {
      status: 200,
      headers: {
        "Cache-Control": cacheControl,
      },
    });
  }
}

export const GET = createNoteGetHandler();
