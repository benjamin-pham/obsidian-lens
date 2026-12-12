"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Menu } from "@base-ui/react/menu";
import { useVault } from "@/components/obsidian/vault-context";
import { CopiedToast } from "@/components/ui/copied-toast";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { copyText } from "@/lib/clipboard";
import { copyNoteMarkdown } from "@/lib/obsidian/note-markdown-client";
import { buildCopyPath, buildCopyUrl, buildWikiLink } from "@/lib/obsidian/path-menu";
import type { TreeNode } from "@/lib/obsidian/types";
import { usePathMenuStore } from "@/stores/path-menu-store";

export function PathContextMenu({ tree }: { tree: TreeNode[] }) {
  const vault = useVault();
  const { index, open, x, y, target, setTree, close } = usePathMenuStore();
  const [message, setMessage] = useState<string | null>(null);
  const dismissToast = useCallback(() => setMessage(null), []);
  const virtualEl = useMemo(() => ({
    getBoundingClientRect: () => DOMRect.fromRect({ x, y, width: 0, height: 0 }),
  }), [x, y]);

  useEffect(() => setTree(tree), [tree, setTree]);
  useEffect(() => {
    if (!open) return;
    window.addEventListener("scroll", close, true);
    return () => window.removeEventListener("scroll", close, true);
  }, [open, close]);

  /** Closes the menu, then starts the copy inside the click gesture. */
  async function run(start: () => Promise<boolean>, success: string) {
    close();
    const copied = await start();
    setMessage(copied ? success : "Copy failed");
  }
  const copy = (text: string, success: string) => run(() => copyText(text), success);

  return (
    <>
      <Menu.Root open={open} onOpenChange={(o) => !o && close()}>
        <Menu.Portal>
          <Menu.Positioner anchor={virtualEl} side="bottom" align="start" sideOffset={2} className="isolate z-50">
            <Menu.Popup className="z-50 min-w-40 origin-(--transform-origin) overflow-hidden rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95">
              {target && <DropdownMenuItem onClick={() => void copy(buildCopyPath(target), "Copied path")}>Copy path</DropdownMenuItem>}
              {target?.kind === "file" && <>
                <DropdownMenuItem onClick={() => void copy(buildCopyUrl(location.origin, vault, target), "Copied URL")}>Copy URL</DropdownMenuItem>
                <DropdownMenuItem onClick={() => void copy(buildWikiLink(target, index.basenameCounts), "Copied wiki-link")}>Copy wiki-link</DropdownMenuItem>
                {target.fileKind === "note" && (
                  <DropdownMenuItem onClick={() => void run(() => copyNoteMarkdown(vault, target.slug), "Copied Markdown")}>Copy as Markdown</DropdownMenuItem>
                )}
              </>}
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
      <CopiedToast message={message} onDone={dismissToast} />
    </>
  );
}
