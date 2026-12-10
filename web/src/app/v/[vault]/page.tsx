import type { Metadata } from "next";
import { EmptyTabState } from "@/components/layout/empty-tab-state";
import { decodeVaultParam } from "@/lib/obsidian/vault-api";

interface VaultHomePageProps {
  params: Promise<{ vault: string }>;
}

// The title names the vault (URL params), so this route cannot share one App
// Shell across links: allow navigations to it to block.
export const instant = false;

export async function generateMetadata({
  params,
}: VaultHomePageProps): Promise<Metadata> {
  const { vault } = await params;
  return {
    title: `${decodeVaultParam(vault) ?? vault} — Knowledge`,
    description: "Obsidian Knowledge Base",
  };
}

export default function VaultHomePage() {
  return <EmptyTabState />;
}
