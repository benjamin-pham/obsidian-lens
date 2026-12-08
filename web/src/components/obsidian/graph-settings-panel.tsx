"use client";

import { ChevronRight, Play, Plus, RotateCcw, Square, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import {
  GRAPH_GROUP_PRESET_COLORS,
  type GraphMode,
  type GraphSettings,
} from "@/lib/obsidian/graph-settings";
import { cn } from "cn";

export interface GraphSettingsPanelProps {
  mode: GraphMode;
  settings: GraphSettings;
  animating: boolean;
  onChange: (updater: (prev: GraphSettings) => GraphSettings) => void;
  onReset: () => void;
  onToggleAnimate: () => void;
  onClose: () => void;
}

function Section({
  title,
  defaultOpen = false,
  children,
}: {
  title: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Collapsible defaultOpen={defaultOpen} className="border-b border-border/60 py-2 last:border-b-0">
      <CollapsibleTrigger
        render={
          <button
            type="button"
            className="flex w-full items-center gap-1.5 text-left text-[11px] font-semibold uppercase tracking-wider text-muted-foreground hover:text-foreground"
          />
        }
      >
        <ChevronRight className="size-3 transition-transform duration-150 [[data-open]>&]:rotate-90" />
        <span>{title}</span>
      </CollapsibleTrigger>
      <CollapsibleContent className="mt-2 space-y-2.5">{children}</CollapsibleContent>
    </Collapsible>
  );
}

function SliderRow({
  label,
  value,
  min,
  max,
  step,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (next: number) => void;
}) {
  return (
    <label className="block space-y-1">
      <div className="flex items-center justify-between text-[11px]">
        <span className="text-foreground/90">{label}</span>
        <span className="tabular-nums text-muted-foreground">{value}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        aria-label={label}
        className="h-1.5 w-full cursor-pointer accent-primary"
      />
    </label>
  );
}

/**
 * Obsidian-style 4-section Graph Settings panel (Filters, Groups, Display, Forces).
 */
export function GraphSettingsPanel({
  mode,
  settings,
  animating,
  onChange,
  onReset,
  onToggleAnimate,
  onClose,
}: GraphSettingsPanelProps) {
  return (
    <div
      role="region"
      aria-label="Graph settings panel"
      className="w-72 max-h-[calc(100%-3rem)] overflow-y-auto rounded-lg border border-border bg-popover/95 p-3 text-xs text-popover-foreground shadow-lg backdrop-blur"
    >
      <div className="mb-1.5 flex items-center justify-between border-b border-border/60 pb-2">
        <span className="font-semibold">Graph Settings</span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onReset}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <RotateCcw className="size-3" />
            <span>Reset</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close graph settings"
            className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <X className="size-3.5" />
          </button>
        </div>
      </div>

      <Section title="Filters" defaultOpen>
        <Input
          type="search"
          value={settings.filters.searchQuery}
          onChange={(e) => {
            const val = e.target.value;
            onChange((prev) => ({
              ...prev,
              filters: { ...prev.filters, searchQuery: val },
            }));
          }}
          placeholder="Search, #tag, path:dir, -exclude..."
          aria-label="Filter graph nodes"
          className="h-7 text-xs"
        />

        <label className="flex cursor-pointer items-center justify-between">
          <span>Show tags</span>
          <input
            type="checkbox"
            checked={settings.filters.showTags}
            onChange={(e) => {
              const checked = e.target.checked;
              onChange((prev) => ({
                ...prev,
                filters: { ...prev.filters, showTags: checked },
              }));
            }}
            aria-label="Show tags"
            className="size-3.5 accent-primary"
          />
        </label>

        <label className="flex cursor-pointer items-center justify-between">
          <span>Show orphans</span>
          <input
            type="checkbox"
            checked={settings.filters.showOrphans}
            onChange={(e) => {
              const checked = e.target.checked;
              onChange((prev) => ({
                ...prev,
                filters: { ...prev.filters, showOrphans: checked },
              }));
            }}
            aria-label="Show orphans"
            className="size-3.5 accent-primary"
          />
        </label>

        {mode === "local" && (
          <>
            <div className="space-y-1">
              <span className="text-[11px] text-muted-foreground">
                Depth: {settings.filters.depth}
              </span>
              <div className="flex gap-1">
                {([1, 2, 3] as const).map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() =>
                      onChange((prev) => ({
                        ...prev,
                        filters: { ...prev.filters, depth: d },
                      }))
                    }
                    className={cn(
                      "flex-1 rounded border border-border py-0.5 text-xs transition-colors",
                      settings.filters.depth === d
                        ? "bg-primary text-primary-foreground"
                        : "bg-background hover:bg-accent"
                    )}
                  >
                    {d}
                  </button>
                ))}
              </div>
            </div>

            <label className="flex cursor-pointer items-center justify-between">
              <span>Incoming links</span>
              <input
                type="checkbox"
                checked={settings.filters.showIncoming}
                onChange={(e) => {
                  const checked = e.target.checked;
                  onChange((prev) => ({
                    ...prev,
                    filters: { ...prev.filters, showIncoming: checked },
                  }));
                }}
                aria-label="Incoming links"
                className="size-3.5 accent-primary"
              />
            </label>

            <label className="flex cursor-pointer items-center justify-between">
              <span>Outgoing links</span>
              <input
                type="checkbox"
                checked={settings.filters.showOutgoing}
                onChange={(e) => {
                  const checked = e.target.checked;
                  onChange((prev) => ({
                    ...prev,
                    filters: { ...prev.filters, showOutgoing: checked },
                  }));
                }}
                aria-label="Outgoing links"
                className="size-3.5 accent-primary"
              />
            </label>
          </>
        )}
      </Section>

      <Section title="Groups">
        <div className="space-y-2">
          {settings.groups.map((group, idx) => (
            <div
              key={group.id}
              className="space-y-1.5 rounded-md border border-border/70 bg-background/60 p-2"
            >
              <div className="flex items-center gap-1.5">
                <input
                  type="color"
                  value={group.color}
                  onChange={(e) => {
                    const color = e.target.value;
                    onChange((prev) => ({
                      ...prev,
                      groups: prev.groups.map((g, i) =>
                        i === idx ? { ...g, color } : g
                      ),
                    }));
                  }}
                  aria-label="Group color"
                  className="size-5 shrink-0 cursor-pointer rounded border-0 bg-transparent p-0"
                />
                <Input
                  type="text"
                  value={group.query}
                  onChange={(e) => {
                    const query = e.target.value;
                    onChange((prev) => ({
                      ...prev,
                      groups: prev.groups.map((g, i) =>
                        i === idx ? { ...g, query } : g
                      ),
                    }));
                  }}
                  placeholder="Query (e.g. #tag, path:dir)"
                  className="h-6 flex-1 text-[11px]"
                />
                <button
                  type="button"
                  onClick={() =>
                    onChange((prev) => ({
                      ...prev,
                      groups: prev.groups.filter((_, i) => i !== idx),
                    }))
                  }
                  aria-label="Remove group"
                  className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-destructive"
                >
                  <Trash2 className="size-3" />
                </button>
              </div>
              <div className="flex flex-wrap gap-1">
                {GRAPH_GROUP_PRESET_COLORS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    aria-label={`Color ${preset}`}
                    onClick={() =>
                      onChange((prev) => ({
                        ...prev,
                        groups: prev.groups.map((g, i) =>
                          i === idx ? { ...g, color: preset } : g
                        ),
                      }))
                    }
                    className={cn(
                      "size-3.5 rounded-full border transition-transform",
                      group.color === preset
                        ? "scale-110 border-foreground"
                        : "border-transparent opacity-80 hover:opacity-100"
                    )}
                    style={{ backgroundColor: preset }}
                  />
                ))}
              </div>
            </div>
          ))}

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              onChange((prev) => ({
                ...prev,
                groups: [
                  ...prev.groups,
                  {
                    id: `grp-${Date.now()}-${prev.groups.length}`,
                    query: "",
                    color:
                      GRAPH_GROUP_PRESET_COLORS[
                        prev.groups.length % GRAPH_GROUP_PRESET_COLORS.length
                      ],
                  },
                ],
              }))
            }
            className="h-7 w-full text-xs"
          >
            <Plus className="mr-1 size-3" />
            <span>New group</span>
          </Button>
        </div>
      </Section>

      <Section title="Display">
        <label className="flex cursor-pointer items-center justify-between">
          <span>Arrows</span>
          <input
            type="checkbox"
            checked={settings.display.showArrows}
            onChange={(e) => {
              const checked = e.target.checked;
              onChange((prev) => ({
                ...prev,
                display: { ...prev.display, showArrows: checked },
              }));
            }}
            aria-label="Arrows"
            className="size-3.5 accent-primary"
          />
        </label>

        <SliderRow
          label="Text fade threshold"
          value={settings.display.textFadeThreshold}
          min={-3}
          max={3}
          step={0.25}
          onChange={(val) =>
            onChange((prev) => ({
              ...prev,
              display: { ...prev.display, textFadeThreshold: val },
            }))
          }
        />

        <SliderRow
          label="Node size"
          value={settings.display.nodeSize}
          min={0.5}
          max={3}
          step={0.1}
          onChange={(val) =>
            onChange((prev) => ({
              ...prev,
              display: { ...prev.display, nodeSize: val },
            }))
          }
        />

        <SliderRow
          label="Link thickness"
          value={settings.display.linkThickness}
          min={0.5}
          max={4}
          step={0.25}
          onChange={(val) =>
            onChange((prev) => ({
              ...prev,
              display: { ...prev.display, linkThickness: val },
            }))
          }
        />

        <Button
          type="button"
          variant={animating ? "secondary" : "outline"}
          size="sm"
          onClick={onToggleAnimate}
          className="h-7 w-full text-xs"
        >
          {animating ? (
            <>
              <Square className="mr-1 size-3" />
              <span>Stop animate</span>
            </>
          ) : (
            <>
              <Play className="mr-1 size-3" />
              <span>Animate</span>
            </>
          )}
        </Button>
      </Section>

      <Section title="Forces">
        <SliderRow
          label="Center force"
          value={settings.forces.centerForce}
          min={0}
          max={1}
          step={0.05}
          onChange={(val) =>
            onChange((prev) => ({
              ...prev,
              forces: { ...prev.forces, centerForce: val },
            }))
          }
        />

        <SliderRow
          label="Repel force"
          value={settings.forces.repelForce}
          min={0}
          max={20}
          step={0.5}
          onChange={(val) =>
            onChange((prev) => ({
              ...prev,
              forces: { ...prev.forces, repelForce: val },
            }))
          }
        />

        <SliderRow
          label="Link force"
          value={settings.forces.linkForce}
          min={0}
          max={1}
          step={0.05}
          onChange={(val) =>
            onChange((prev) => ({
              ...prev,
              forces: { ...prev.forces, linkForce: val },
            }))
          }
        />

        <SliderRow
          label="Link distance"
          value={settings.forces.linkDistance}
          min={30}
          max={500}
          step={5}
          onChange={(val) =>
            onChange((prev) => ({
              ...prev,
              forces: { ...prev.forces, linkDistance: val },
            }))
          }
        />
      </Section>
    </div>
  );
}
