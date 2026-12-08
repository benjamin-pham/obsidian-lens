import type { Metadata } from "next";
import { Suspense } from "react";
import {
  VaultNotePage,
  resolveHomeNote,
} from "@/components/obsidian/vault-page";
import { buildVaultIndex } from "@/lib/obsidian/vault";

export async function generateMetadata(): Promise<Metadata> {
  const index = await buildVaultIndex();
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
