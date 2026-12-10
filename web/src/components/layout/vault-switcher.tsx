"use client";

import { Check, ChevronsUpDown, Vault } from "lucide-react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useVault, useVaults } from "@/components/obsidian/vault-context";
import { vaultHref } from "@/lib/obsidian/url";
import { cn } from "cn";

export interface VaultSwitcherProps {
  className?: string;
  /**
   * `full` (default): trigger shows the vault name, menu opens below.
   * `icon`: compact ribbon button with a tooltip, menu opens to the right.
   */
  variant?: "full" | "icon";
}

/** Dropdown showing the current vault; lets the user jump to another vault or the picker. */
export function VaultSwitcher({ className, variant = "full" }: VaultSwitcherProps) {
  const router = useRouter();
  const current = useVault();
  const vaults = useVaults();
  const icon = variant === "icon";

  const trigger = icon ? (
    <Tooltip>
      <TooltipTrigger
        render={
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Switch vault (current: ${current})`}
                className={className}
              />
            }
          />
        }
      >
        <Vault className="size-4" />
      </TooltipTrigger>
      <TooltipContent side="right">Vault: {current}</TooltipContent>
    </Tooltip>
  ) : (
    <DropdownMenuTrigger
      className={cn(
        "flex h-8 min-w-0 items-center justify-between gap-2 rounded-md px-2 text-sm font-medium outline-none hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring",
        className
      )}
    >
      <span className="truncate">{current}</span>
      <ChevronsUpDown className="size-3.5 shrink-0 opacity-60" />
    </DropdownMenuTrigger>
  );

  return (
    <DropdownMenu>
      {trigger}
      <DropdownMenuContent
        side={icon ? "right" : "bottom"}
        align={icon ? "end" : "start"}
        sideOffset={icon ? 8 : 4}
      >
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
          All vaults…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
