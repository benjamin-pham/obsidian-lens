"use client";

import { Select } from "@base-ui/react/select";
import { CheckIcon, ChevronDownIcon } from "lucide-react";
import type { EngineId, EngineInfo } from "@/lib/agent/engines";

const TRIGGER_CLASS =
  "flex h-6 max-w-full min-w-0 items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground whitespace-nowrap outline-none select-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 data-popup-open:bg-muted data-popup-open:text-foreground";

const POPUP_CLASS =
  "max-h-(--available-height) min-w-48 origin-(--transform-origin) overflow-y-auto rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md outline-none duration-100 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95";

const GROUP_LABEL_CLASS =
  "px-2 pt-1.5 pb-0.5 text-[11px] font-medium text-muted-foreground";

const ITEM_CLASS =
  "relative flex w-full cursor-pointer items-center rounded-sm py-1 pr-7 pl-2 text-xs outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-disabled:pointer-events-none data-disabled:opacity-50";

const SEP = "\u0000";

function encode(engine: EngineId, model: string): string {
  return `${engine}${SEP}${model}`;
}

function decode(value: string): { engine: string; model: string } | null {
  const i = value.indexOf(SEP);
  return i < 0 ? null : { engine: value.slice(0, i), model: value.slice(i + 1) };
}

export interface EnginePickerProps {
  engines: EngineInfo[];
  engine: EngineId | null;
  model: string | null;
  disabled?: boolean;
  onChange: (engine: EngineId, model: string) => void;
}

/**
 * One compact `Engine · model` dropdown (Claude Code style) whose popup opens
 * above the trigger, with models grouped by engine. Unavailable engines show
 * their reason in the group label and their models are disabled.
 */
export function EnginePicker({
  engines,
  engine,
  model,
  disabled,
  onChange,
}: EnginePickerProps) {
  const current = engines.find((e) => e.id === engine) ?? null;
  const currentModel = current?.models.find((m) => m.id === model) ?? null;
  const value = current && currentModel ? encode(current.id, currentModel.id) : null;

  const items = engines.flatMap((e) =>
    e.models.map((m) => ({ value: encode(e.id, m.id), label: `${e.label} · ${m.label}` })),
  );

  return (
    <Select.Root
      items={items}
      value={value}
      disabled={disabled || engines.length === 0}
      onValueChange={(next) => {
        if (typeof next !== "string") return;
        const parsed = decode(next);
        const eng = engines.find((e) => e.id === parsed?.engine);
        if (!parsed || !eng?.available) return;
        if (eng.models.some((m) => m.id === parsed.model)) onChange(eng.id, parsed.model);
      }}
    >
      <Select.Trigger aria-label="Model" className={TRIGGER_CLASS}>
        <Select.Value placeholder="Select model" className="truncate text-left" />
        <Select.Icon render={<ChevronDownIcon className="size-3 shrink-0" />} />
      </Select.Trigger>
      <Select.Portal>
        <Select.Positioner
          alignItemWithTrigger={false}
          side="top"
          align="start"
          sideOffset={4}
          className="isolate z-50"
        >
          <Select.Popup className={POPUP_CLASS}>
            <Select.List>
              {engines.map((e) => (
                <Select.Group key={e.id}>
                  <Select.GroupLabel className={GROUP_LABEL_CLASS} title={e.reason}>
                    {e.available || !e.reason ? e.label : `${e.label} (${e.reason})`}
                  </Select.GroupLabel>
                  {e.models.map((m) => (
                    <Select.Item
                      key={m.id}
                      value={encode(e.id, m.id)}
                      label={m.label}
                      disabled={!e.available}
                      title={e.available ? undefined : e.reason}
                      className={ITEM_CLASS}
                    >
                      <Select.ItemText>{m.label}</Select.ItemText>
                      <Select.ItemIndicator className="absolute right-2 flex size-3.5 items-center justify-center">
                        <CheckIcon className="size-3.5" />
                      </Select.ItemIndicator>
                    </Select.Item>
                  ))}
                </Select.Group>
              ))}
            </Select.List>
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  );
}
