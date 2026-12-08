import type { Metadata } from "next";
import { Suspense } from "react";
import {
  VaultNotePage,
  decodeSlugSegments,
  getCachedVaultIndex,
  resolveHomeNote,
} from "@/components/obsidian/vault-page";
import { buildVaultIndex, getNoteBySlug } from "@/lib/obsidian/vault";

interface NotePageProps {
  params: Promise<{ slug?: string[] }>;
}

export async function generateStaticParams() {
  const index = await buildVaultIndex();
  const slugs = Object.keys(index.notesBySlug);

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

  return {
    title: note ? `${note.title} — Brainspace` : "Note Not Found — Brainspace",
    description:
      note?.description || note?.excerpt || "Obsidian Brainspace Vault",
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
        <div className="flex h-dvh items-center justify-center bg-background text-sm text-muted-foreground">
          Loading note…
        </div>
      }
    >
      <NoteRouteContent params={params} />
    </Suspense>
  );
}
