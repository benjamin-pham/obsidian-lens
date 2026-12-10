import type { Metadata } from "next";
import { Suspense } from "react";
import {
  VaultNotePage,
  decodeSlugSegments,
  getCachedVaultIndex,
  resolveHomeNote,
  vaultFromParam,
} from "@/components/obsidian/vault-page";
import { getCanvasBySlug, getNoteBySlug } from "@/lib/obsidian/vault";
import {
  getVaultIndex,
  listVaults,
  VaultNotFoundError,
} from "@/lib/obsidian/vault-registry";

interface NotePageProps {
  params: Promise<{ vault: string; slug?: string[] }>;
}

type NoteStaticParams = { vault: string; slug: string[] };

/**
 * `{ vault, slug }` for every note/canvas of every vault, plus `{ vault, slug: [] }`.
 * Called once per vault from the layout's params during `next build`, and
 * on every navigation in `next dev`: it reads the shared (warm) per-vault
 * snapshot instead of rebuilding the vault. During `next build` the service
 * starts no watcher.
 */
// The title comes from the note (URL params + live vault index), so this route
// cannot share one App Shell across links: allow navigations to it to block.
export const instant = false;

export async function generateStaticParams({
  params,
}: { params?: { vault?: string } } = {}): Promise<NoteStaticParams[]> {
  const vaults =
    params?.vault !== undefined
      ? [params.vault]
      : (await listVaults()).map(({ name }) => name);

  const result: NoteStaticParams[] = [];
  for (const vault of vaults) {
    result.push({ vault, slug: [] });
    let index;
    try {
      // Parent params here are the raw names from the layout's
      // generateStaticParams (not percent-encoded): no decoding.
      index = await getVaultIndex(vault);
    } catch (error) {
      // The layout's empty-knowledge placeholder: rendered as 404 at runtime.
      if (error instanceof VaultNotFoundError) continue;
      throw error;
    }
    const slugs = [
      ...Object.keys(index.notesBySlug),
      ...Object.keys(index.canvasesBySlug ?? {}),
    ];
    for (const slug of slugs) {
      result.push({ vault, slug: slug.split("/") });
    }
  }
  return result;
}

export async function generateMetadata({
  params,
}: NotePageProps): Promise<Metadata> {
  const { vault: rawVault, slug } = await params;
  const vault = vaultFromParam(rawVault);
  const decodedSlug = decodeSlugSegments(slug);
  const index = await getCachedVaultIndex(vault);
  const note =
    decodedSlug === ""
      ? resolveHomeNote(index)
      : getNoteBySlug(index, decodedSlug);
  const canvas =
    !note && decodedSlug !== "" ? getCanvasBySlug(index, decodedSlug) : null;

  const title = note
    ? `${note.title} — ${vault}`
    : canvas
      ? `${canvas.title} — ${vault}`
      : `Note Not Found — ${vault}`;

  return {
    title,
    description:
      note?.description ||
      note?.excerpt ||
      (canvas ? `Obsidian Canvas — ${vault}` : "Obsidian Knowledge Vault"),
  };
}

async function NoteRouteContent({ params }: NotePageProps) {
  const { vault: rawVault, slug } = await params;
  const vault = vaultFromParam(rawVault);
  const decodedSlug = decodeSlugSegments(slug);
  return <VaultNotePage vault={vault} noteSlug={decodedSlug} />;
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
