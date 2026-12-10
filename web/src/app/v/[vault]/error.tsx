"use client";

import { ErrorState } from "@/components/layout/error-state";

/** Errors in a note page render inside the workspace shell (the vault layout stays). */
export default function VaultError({ error, retry }: { error: unknown; retry: () => void }) {
  return <ErrorState error={error} retry={retry} />;
}
