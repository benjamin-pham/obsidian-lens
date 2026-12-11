"use client";

import { useEffect } from "react";

export function CopiedToast({ message, onDone }: { message: string | null; onDone(): void }) {
  useEffect(() => {
    if (message === null) return;
    const timer = window.setTimeout(onDone, 1500);
    return () => window.clearTimeout(timer);
  }, [message, onDone]);

  if (message === null) return null;
  return (
    <div role="status" aria-live="polite" className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-md border border-border bg-popover px-3 py-2 text-sm text-popover-foreground shadow-md">
      {message}
    </div>
  );
}
