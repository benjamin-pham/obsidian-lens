"use client";

import { Select } from "@base-ui/react/select";
import { CheckIcon, ChevronDownIcon } from "lucide-react";
import type { EngineId, EngineInfo } from "@/lib/agent/engines";
import { cn } from "cn";

const TRIGGER_CLASS =
  "flex h-7 min-w-0 flex-1 items-center justify-between gap-1 rounded-md border border-input bg-transparent pr-1.5 pl-2 text-xs whitespace-nowrap outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 data-placeholder:text-muted-foreground dark:bg-input/30 dark:hover:bg-input/50";

const POPUP_CLASS =
  "max-h-(--available-height) min-w-(--anchor-width) origin-(--transform-origin) overflow-y-auto rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md outline-none duration-100 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95";

const ITEM_CLASS =
  "relative flex w-full cursor-default items-center rounded-sm py-1 pr-7 pl-2 text-xs outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-disabled:pointer-events-none data-disabled:opacity-50";

interface PickerOption {
  value: string;
  label: string;
  disabled?: boolean;
  title?: string;
}

interface PickerSelectProps {
  label: string;
  value: string | null;
  options: PickerOption[];
  disabled?: boolean;
  onValueChange: (value: string) => void;
}

/** One base-ui Select; the popup opens below the trigger (not aligned to the selected item). */
function PickerSelect({
  label,
  value,
  options,
  disabled,
  onValueChange,
}: PickerSelectProps) {
  const items = options.map(({ value: v, label: l }) => ({
    value: v,
    label: l,
  }));
  return (
    <Select.Root
      items={items}
      value={value}
      disabled={disabled}
      onValueChange={(next) => {
        if (typeof next === "string") onValueChange(next);
      }}
    >
      <Select.Trigger aria-label={label} className={TRIGGER_CLASS}>
        <Select.Value placeholder="—" className="truncate text-left" />
        <Select.Icon
          render={
            <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
          }
        />
      </Select.Trigger>
      <Select.Portal>
        <Select.Positioner
          alignItemWithTrigger={false}
          side="bottom"
          align="start"
          sideOffset={4}
          className="isolate z-50"
        >
          <Select.Popup className={POPUP_CLASS}>
            <Select.List>
              {options.map((o) => (
                <Select.Item
                  key={o.value}
                  value={o.value}
                  label={o.label}
                  disabled={o.disabled}
                  title={o.title}
                  className={ITEM_CLASS}
                >
                  <Select.ItemText>{o.label}</Select.ItemText>
                  <Select.ItemIndicator className="absolute right-2 flex size-3.5 items-center justify-center">
                    <CheckIcon className="size-3.5" />
                  </Select.ItemIndicator>
                </Select.Item>
              ))}
            </Select.List>
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  );
}

export interface EnginePickerProps {
  engines: EngineInfo[];
  engine: EngineId | null;
  model: string | null;
  disabled?: boolean;
  onChange: (engine: EngineId, model: string) => void;
}

/** Engine select + model select. Unavailable engines are disabled, with the reason as hint. */
export function EnginePicker({
  engines,
  engine,
  model,
  disabled,
  onChange,
}: EnginePickerProps) {
  const current = engines.find((e) => e.id === engine) ?? null;
  const models = current?.models ?? [];
  const modelValue = models.some((m) => m.id === model) ? model : null;

  return (
    <div className={cn("flex min-w-0 flex-1 items-center gap-1")}>
      <PickerSelect
        label="Engine"
        value={current ? current.id : null}
        disabled={disabled || engines.length === 0}
        options={engines.map((e) => ({
          value: e.id,
          label:
            e.available || !e.reason ? e.label : `${e.label} (${e.reason})`,
          disabled: !e.available,
          title: e.available ? undefined : e.reason,
        }))}
        onValueChange={(id) => {
          const next = engines.find((x) => x.id === id);
          if (!next || !next.available) return;
          const firstModel = next.models[0]?.id;
          if (firstModel) onChange(next.id, firstModel);
        }}
      />
      <PickerSelect
        label="Model"
        value={modelValue}
        disabled={
          disabled || !current || !current.available || models.length === 0
        }
        options={models.map((m) => ({ value: m.id, label: m.label }))}
        onValueChange={(id) => {
          if (current && models.some((m) => m.id === id))
            onChange(current.id, id);
        }}
      />
    </div>
  );
}
