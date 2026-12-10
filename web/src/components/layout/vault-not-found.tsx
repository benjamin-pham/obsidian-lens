import Link from "next/link";
import { BackButton } from "@/components/layout/back-button";
import { StatusPage } from "@/components/layout/status-page";
import { buttonVariants } from "@/components/ui/button";

/**
 * 404 UI for an unknown vault, note or route: links back to the vault picker.
 * Used by the root boundary (an unknown vault 404s from the `/v/[vault]`
 * layout, above that segment's own boundary) and by `/v/[vault]`.
 */
export function VaultNotFoundState() {
  return (
    <StatusPage
      code="404"
      title="Page not found"
      actions={
        <>
          <BackButton />
          <Link href="/" className={buttonVariants()}>
            All vaults
          </Link>
        </>
      }
    >
      <p>
        This vault or note does not exist in{" "}
        <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">knowledge/</code>.
      </p>
    </StatusPage>
  );
}
