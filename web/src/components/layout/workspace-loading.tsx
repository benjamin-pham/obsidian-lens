/** Full-height placeholder shown while the vault workspace loads or syncs. */
export function WorkspaceLoading() {
  return (
    <div className="flex h-dvh items-center justify-center bg-background text-sm text-muted-foreground">
      Loading workspace…
    </div>
  );
}
