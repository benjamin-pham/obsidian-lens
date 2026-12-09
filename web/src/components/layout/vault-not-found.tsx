import Link from "next/link";

/**
 * 404 UI for an unknown vault or note: links back to the vault picker.
 * Used by the root boundary (an unknown vault 404s from the `/v/[vault]`
 * layout, above that segment's own boundary) and by `/v/[vault]`.
 */
export function VaultNotFoundState() {
  return (
    <div className="flex h-full min-h-[280px] flex-1 flex-col items-center justify-center bg-background px-6 py-24 text-center">
      <h1 className="text-2xl font-bold tracking-tight text-foreground">
        Không tìm thấy
      </h1>
      <p className="mt-3 max-w-md text-sm text-muted-foreground">
        Vault hoặc ghi chú này không tồn tại trong{" "}
        <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">
          knowledge/
        </code>
        .
      </p>
      <Link
        href="/"
        className="mt-6 text-sm font-medium text-primary underline-offset-4 hover:underline"
      >
        Chọn vault khác
      </Link>
    </div>
  );
}
