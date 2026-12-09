export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") {
    return;
  }
  // register() also runs in the `next build` workers, where a warm vault index
  // serves nothing (pages read it per request behind connection()).
  if (process.env.NEXT_PHASE === "phase-production-build") {
    return;
  }

  try {
    const { getVaultIndex } = await import("@/lib/obsidian/vault-service");
    // Warm up in the background; register() must not block server startup.
    getVaultIndex().catch((error: unknown) => {
      console.error("[vault-index] warm-up failed", error);
    });
  } catch (error) {
    console.error("[vault-index] warm-up failed", error);
  }
}
