"use client";

import { Check, ChevronsUpDown } from "lucide-react";
import { useRouter } from "next/navigation";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useVault, useVaults } from "@/components/obsidian/vault-context";
import { vaultHref } from "@/lib/obsidian/url";
import { cn } from "cn";

export interface VaultSwitcherProps {
  className?: string;
}

/** Dropdown showing the current vault; lets the user jump to another vault or the picker. */
export function VaultSwitcher({ className }: VaultSwitcherProps) {
  const router = useRouter();
  const current = useVault();
  const vaults = useVaults();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(
          "flex h-8 min-w-0 items-center justify-between gap-2 rounded-md px-2 text-sm font-medium outline-none hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring",
          className
        )}
      >
        <span className="truncate">{current}</span>
        <ChevronsUpDown className="size-3.5 shrink-0 opacity-60" />
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        {vaults.map((v) => (
          <DropdownMenuItem
            key={v.name}
            onClick={() => {
              if (v.name !== current) router.push(vaultHref(v.name));
            }}
          >
            <span className="min-w-0 flex-1 truncate">{v.name}</span>
            {v.name === current ? <Check className="size-4" /> : null}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => router.push("/")}>
          Tất cả vault…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
