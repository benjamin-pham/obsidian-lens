"use client";

import { RotateCw } from "lucide-react";
import Link from "next/link";
import { useEffect } from "react";
import { StatusPage } from "@/components/layout/status-page";
import { Button, buttonVariants } from "@/components/ui/button";

export interface ErrorStateProps {
  /** The thrown value as Next.js forwards it to an error boundary (may not be an `Error`). */
  error: unknown;
  /** Re-fetches and re-renders the boundary's children. */
  retry: () => void;
}

function errorDigest(error: unknown): string | undefined {
  if (error instanceof Error && "digest" in error && typeof error.digest === "string") {
    return error.digest;
  }
  return undefined;
}

/** Error boundary UI: a retry button, a way back to the vault picker and the server digest. */
export function ErrorState({ error, retry }: ErrorStateProps) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  const digest = errorDigest(error);

  return (
    <StatusPage
      code="Error"
      title="Something went wrong"
      actions={
        <>
          <Button type="button" variant="outline" onClick={() => retry()}>
            <RotateCw />
            Try again
          </Button>
          <Link href="/" className={buttonVariants()}>
            All vaults
          </Link>
        </>
      }
    >
      <p>An unexpected error occurred while loading this page. Try again, or go back to the vault list.</p>
      {digest ? (
        <p className="mt-3 text-xs">
          Error ID:{" "}
          <code className="rounded bg-muted px-1.5 py-0.5 font-mono">{digest}</code>
        </p>
      ) : null}
    </StatusPage>
  );
}
