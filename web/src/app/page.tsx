import type { Metadata } from "next";
import { Suspense } from "react";
import {
  VaultNotePage,
  getCachedVaultIndex,
  resolveHomeNote,
} from "@/components/obsidian/vault-page";

export async function generateMetadata(): Promise<Metadata> {
  const index = await getCachedVaultIndex();
  const note = resolveHomeNote(index);

  return {
    title: note ? `${note.title} — Brainspace` : "Brainspace",
    description: note?.description || note?.excerpt || "Obsidian Brainspace Vault",
  };
}

export default function HomePage() {
  return (
    <Suspense
      fallback={
        <div className="flex h-dvh items-center justify-center bg-background text-sm text-muted-foreground">
          Loading vault…
        </div>
      }
    >
      <VaultNotePage />
    </Suspense>
  );
}
