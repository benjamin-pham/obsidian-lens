"use client";

import { useEffect } from "react";
import { ErrorState } from "@/components/layout/error-state";
import "./globals.css";

/** Saved next-themes choice, or the OS scheme ("system" / unset). */
function prefersDark(): boolean {
  try {
    const saved = window.localStorage.getItem("theme");
    if (saved === "dark") return true;
    if (saved === "light") return false;
  } catch {
    // storage unavailable: fall back to the OS scheme
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

/**
 * Replaces the root layout when it fails, so it brings its own document and
 * applies the theme itself (the root layout's ThemeProvider is not mounted).
 */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    document.documentElement.classList.toggle("dark", prefersDark());
  }, []);

  return (
    <html lang="en" className="h-full antialiased" suppressHydrationWarning>
      <body className="flex min-h-full flex-col">
        <title>Something went wrong</title>
        <ErrorState error={error} retry={retry} />
      </body>
    </html>
  );
}
