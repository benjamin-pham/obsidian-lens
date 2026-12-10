// A2UI v0.9 builder (custom, no @a2ui/web_core). Emits version "v0.9";
// "v0.9" and "v0.9.1" are accepted on input.
export type A2uiMessage = Record<string, unknown>;

export interface SourceRef {
  path: string;
  quote: string;
  heading?: string;
  title?: string;
}

export const A2UI_VERSION = "v0.9";
export const A2UI_ACCEPTED_VERSIONS = ["v0.9", "v0.9.1"] as const;
export const A2UI_BASIC_CATALOG =
  "https://a2ui.org/specification/v0_9/basic_catalog.json";

export function isAcceptedA2uiVersion(v: unknown): boolean {
  return typeof v === "string" && (A2UI_ACCEPTED_VERSIONS as readonly string[]).includes(v);
}

export function buildSourcesSurface(surfaceId: string, sources: SourceRef[]): A2uiMessage[] {
  if (sources.length === 0) return [];
  const components: Record<string, unknown>[] = [];
  const cardIds: string[] = [];
  sources.forEach((s, i) => {
    const card = `${surfaceId}-card-${i}`;
    const col = `${surfaceId}-col-${i}`;
    const title = `${surfaceId}-title-${i}`;
    const quote = `${surfaceId}-quote-${i}`;
    const btn = `${surfaceId}-btn-${i}`;
    const label = `${surfaceId}-btnlabel-${i}`;
    cardIds.push(card);
    const context: Record<string, unknown> = { path: s.path, quote: s.quote };
    if (s.heading !== undefined) context.heading = s.heading;
    components.push(
      { id: card, component: "Card", child: col },
      { id: col, component: "Column", children: [title, quote, btn] },
      { id: title, component: "Text", text: s.title ?? s.path },
      { id: quote, component: "Text", text: s.quote },
      {
        id: btn,
        component: "Button",
        child: label,
        action: { event: { name: "open_note", context } },
      },
      { id: label, component: "Text", text: "Open" }
    );
  });
  const rootId = "root";
  components.unshift({ id: rootId, component: "Column", children: cardIds });
  return [
    { version: A2UI_VERSION, createSurface: { surfaceId, catalogId: A2UI_BASIC_CATALOG } },
    { version: A2UI_VERSION, updateComponents: { surfaceId, components } },
  ];
}
