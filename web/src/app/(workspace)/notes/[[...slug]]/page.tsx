import type { Metadata } from "next";
import { Suspense } from "react";
import {
  VaultNotePage,
  decodeSlugSegments,
  getCachedVaultIndex,
  resolveHomeNote,
} from "@/components/obsidian/vault-page";
import { getCanvasBySlug, getNoteBySlug } from "@/lib/obsidian/vault";
import { getVaultIndex } from "@/lib/obsidian/vault-service";

interface NotePageProps {
  params: Promise<{ slug?: string[] }>;
}

export async function generateStaticParams() {
  // `next dev` calls this on every navigation: read the shared (warm) snapshot
  // instead of rebuilding the whole vault. During `next build` the service
  // starts no watcher.
  const index = await getVaultIndex();
  const slugs = [
    ...Object.keys(index.notesBySlug),
    ...Object.keys(index.canvasesBySlug ?? {}),
  ];

  return [
    { slug: [] },
    ...slugs.map((slug) => ({
      slug: slug.split("/"),
    })),
  ];
}

export async function generateMetadata({
  params,
}: NotePageProps): Promise<Metadata> {
  const { slug } = await params;
  const decodedSlug = decodeSlugSegments(slug);
  const index = await getCachedVaultIndex();
  const note =
    decodedSlug === ""
      ? resolveHomeNote(index)
      : getNoteBySlug(index, decodedSlug);
  const canvas =
    !note && decodedSlug !== "" ? getCanvasBySlug(index, decodedSlug) : null;

  const title = note
    ? `${note.title} — Knowledge`
    : canvas
      ? `${canvas.title} — Knowledge`
      : "Note Not Found — Knowledge";

  return {
    title,
    description:
      note?.description ||
      note?.excerpt ||
      (canvas ? "Obsidian Canvas — Knowledge" : "Obsidian Knowledge Vault"),
  };
}

async function NoteRouteContent({ params }: NotePageProps) {
  const { slug } = await params;
  const decodedSlug = decodeSlugSegments(slug);
  return <VaultNotePage noteSlug={decodedSlug} />;
}

export default function NotePage({ params }: NotePageProps) {
  return (
    <Suspense
      fallback={
        <div className="flex h-full min-h-[240px] items-center justify-center text-sm text-muted-foreground">
          Loading note…
        </div>
      }
    >
      <NoteRouteContent params={params} />
    </Suspense>
  );
}
