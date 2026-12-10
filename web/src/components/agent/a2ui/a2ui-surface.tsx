"use client";

import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { isAcceptedA2uiVersion, type A2uiMessage } from "@/lib/agent/a2ui";

type Comp = Record<string, unknown> & { id: string };
const MAX_COMPONENTS = 200;
const MAX_DEPTH = 12;

interface Props {
  messages: A2uiMessage[];
  onAction: (name: string, ctx: Record<string, unknown>) => void;
}

function collect(messages: A2uiMessage[]): Map<string, Comp> {
  const map = new Map<string, Comp>();
  for (const m of messages) {
    if (!m || typeof m !== "object" || !isAcceptedA2uiVersion(m.version)) continue;
    const upd = m.updateComponents as { components?: unknown } | undefined;
    if (!upd || !Array.isArray(upd.components)) continue;
    for (const c of upd.components) {
      if (map.size >= MAX_COMPONENTS) return map;
      if (c && typeof c === "object" && typeof (c as Comp).id === "string") {
        map.set((c as Comp).id, c as Comp);
      }
    }
  }
  return map;
}

function textOf(v: unknown): string {
  if (typeof v === "string") return v;
  if (typeof v === "number") return String(v);
  return "";
}

export function A2uiSurface({ messages, onAction }: Props) {
  const comps = collect(messages);
  if (!comps.has("root")) return null;
  const budget = { left: MAX_COMPONENTS };

  const render = (id: unknown, depth: number, seen: Set<string>): ReactNode => {
    if (typeof id !== "string" || depth > MAX_DEPTH || seen.has(id) || budget.left <= 0) {
      return null;
    }
    const c = comps.get(id);
    if (!c) return null;
    budget.left -= 1;
    const next = new Set(seen).add(id);
    const kids = (): ReactNode[] =>
      (Array.isArray(c.children) ? c.children : []).map((k, i) => (
        <span key={`${id}-${i}`} className="contents">
          {render(k, depth + 1, next)}
        </span>
      ));
    switch (c.component) {
      case "Card":
        return <Card>{render(c.child, depth + 1, next)}</Card>;
      case "Column":
        return <div className="flex flex-col gap-2">{kids()}</div>;
      case "Row":
        return <div className="flex flex-row items-center gap-2">{kids()}</div>;
      case "Text":
        return <p className="whitespace-pre-wrap break-words">{textOf(c.text)}</p>;
      case "Button": {
        const ev = (c.action as { event?: { name?: unknown; context?: unknown } } | undefined)
          ?.event;
        const name = typeof ev?.name === "string" ? ev.name : null;
        const ctx =
          ev?.context && typeof ev.context === "object"
            ? (ev.context as Record<string, unknown>)
            : {};
        return (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!name}
            onClick={() => name && onAction(name, ctx)}
          >
            {render(c.child, depth + 1, next)}
          </Button>
        );
      }
      default: {
        const t = textOf(c.text);
        return t ? <p className="whitespace-pre-wrap break-words">{t}</p> : null;
      }
    }
  };

  return (
    <section className="flex flex-col gap-2">
      <h4 className="text-xs font-semibold text-muted-foreground">Nguồn tham khảo</h4>
      {render("root", 0, new Set())}
    </section>
  );
}
