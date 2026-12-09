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
    const { getVaultIndex, listVaults } = await import("@/lib/obsidian/vault-registry");
    // Warm every vault up in the background; register() must not block server
    // startup, and one vault failing must not stop the others.
    listVaults().then(
      (vaults) => {
        for (const { name } of vaults) {
          getVaultIndex(name).catch((error: unknown) => {
            console.error(`[vault-index] warm-up failed for vault "${name}"`, error);
          });
        }
      },
      (error: unknown) => {
        console.error("[vault-index] warm-up failed: cannot list vaults", error);
      }
    );
  } catch (error) {
    console.error("[vault-index] warm-up failed", error);
  }
}
