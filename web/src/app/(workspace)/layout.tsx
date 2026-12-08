import { Suspense } from "react";
import { WorkspaceShell } from "@/components/layout/workspace-shell";
import {
  getCachedVaultIndex,
  toNoteSummaries,
} from "@/components/obsidian/vault-page";

async function WorkspaceLayoutContent({
  children,
}: {
  children: React.ReactNode;
}) {
  const index = await getCachedVaultIndex();
  const notes = toNoteSummaries(index);

  return (
    <WorkspaceShell
      tree={index.tree}
      notes={notes}
      tagTree={index.tagTree}
      graph={index.graph}
    >
      {children}
    </WorkspaceShell>
  );
}

export default function WorkspaceLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <Suspense
      fallback={
        <div className="flex h-dvh items-center justify-center bg-background text-sm text-muted-foreground">
          Loading workspace…
        </div>
      }
    >
      <WorkspaceLayoutContent>{children}</WorkspaceLayoutContent>
    </Suspense>
  );
}
