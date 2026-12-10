import type { ReactNode } from "react";

export interface StatusPageProps {
  /** Large status code or label, e.g. `404`. */
  code: string;
  title: string;
  children?: ReactNode;
  /** Action buttons / links shown under the message. */
  actions?: ReactNode;
}

/** Centered full-height layout shared by the 404 and error pages. */
export function StatusPage({ code, title, children, actions }: StatusPageProps) {
  return (
    <div className="flex h-full min-h-[280px] flex-1 flex-col items-center justify-center bg-background px-6 py-24 text-center">
      <p
        aria-hidden="true"
        className="font-mono text-6xl font-bold tracking-tight text-muted-foreground/40"
      >
        {code}
      </p>
      <h1 className="mt-4 text-2xl font-bold tracking-tight text-foreground">{title}</h1>
      {children ? (
        <div className="mt-3 max-w-md text-sm text-muted-foreground">{children}</div>
      ) : null}
      {actions ? (
        <div className="mt-6 flex flex-wrap items-center justify-center gap-2">{actions}</div>
      ) : null}
    </div>
  );
}
