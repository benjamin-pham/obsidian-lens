import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Suspense } from "react";
import {
  VaultNotePage,
  getCachedVaultIndex,
  resolveHomeNote,
} from "@/components/obsidian/vault-page";
import { EMPTY_WORKSPACE_COOKIE } from "@/stores/workspace-store";

export async function generateMetadata(): Promise<Metadata> {
  const index = await getCachedVaultIndex();
  const note = resolveHomeNote(index);

  return {
    title: note ? `${note.title} — Brainspace` : "Brainspace",
    description:
      note?.description || note?.excerpt || "Obsidian Brainspace Vault",
  };
}

async function HomeRouteContent() {
  const cookieStore = await cookies();
  const emptyWorkspace =
    cookieStore.get(EMPTY_WORKSPACE_COOKIE)?.value === "1";
  return <VaultNotePage emptyWorkspace={emptyWorkspace} />;
}

export default function HomePage() {
  return (
    <Suspense
      fallback={
        <div className="flex h-full min-h-[240px] items-center justify-center text-sm text-muted-foreground">
          Loading vault…
        </div>
      }
    >
      <HomeRouteContent />
    </Suspense>
  );
}
