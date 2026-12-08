export type GraphMode = "global" | "local";

export interface GraphColorGroup {
  id: string;
  query: string;
  color: string;
}

export interface GraphSettings {
  filters: {
    searchQuery: string;
    showTags: boolean;
    showOrphans: boolean;
    depth: 1 | 2 | 3;
    showIncoming: boolean;
    showOutgoing: boolean;
  };
  groups: GraphColorGroup[];
  display: {
    showArrows: boolean;
    textFadeThreshold: number;
    nodeSize: number;
    linkThickness: number;
  };
  forces: {
    centerForce: number;
    repelForce: number;
    linkForce: number;
    linkDistance: number;
  };
}

export const GRAPH_GROUP_PRESET_COLORS: readonly string[] = [
  "#e05252",
  "#e09152",
  "#e0c952",
  "#52b86d",
  "#4ea1e0",
  "#7c6ae6",
  "#c66ae6",
  "#e0529f",
];

/**
 * Creates a fresh default GraphSettings object for either global or local graph mode.
 */
export function createDefaultGraphSettings(mode: GraphMode): GraphSettings {
  if (mode === "local") {
    return {
      filters: {
        searchQuery: "",
        showTags: false,
        showOrphans: true,
        depth: 1,
        showIncoming: true,
        showOutgoing: true,
      },
      groups: [],
      display: {
        showArrows: false,
        textFadeThreshold: -1,
        nodeSize: 1.1,
        linkThickness: 1,
      },
      forces: {
        centerForce: 0.5,
        repelForce: 8,
        linkForce: 0.5,
        linkDistance: 90,
      },
    };
  }

  return {
    filters: {
      searchQuery: "",
      showTags: false,
      showOrphans: true,
      depth: 1,
      showIncoming: true,
      showOutgoing: true,
    },
    groups: [],
    display: {
      showArrows: false,
      textFadeThreshold: 0,
      nodeSize: 1,
      linkThickness: 1,
    },
    forces: {
      centerForce: 0.5,
      repelForce: 10,
      linkForce: 0.5,
      linkDistance: 120,
    },
  };
}

function clampNumber(
  value: unknown,
  min: number,
  max: number,
  fallback: number
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, value));
}

function asBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Safely normalizes arbitrary/persisted settings into a valid, clamped GraphSettings object.
 */
export function normalizeGraphSettings(
  raw: unknown,
  mode: GraphMode
): GraphSettings {
  const defaults = createDefaultGraphSettings(mode);
  if (!isRecord(raw)) {
    return defaults;
  }

  const rawFilters = isRecord(raw.filters) ? raw.filters : {};
  const rawDisplay = isRecord(raw.display) ? raw.display : {};
  const rawForces = isRecord(raw.forces) ? raw.forces : {};
  const rawGroups = Array.isArray(raw.groups) ? raw.groups : [];

  const depth =
    rawFilters.depth === 1 || rawFilters.depth === 2 || rawFilters.depth === 3
      ? rawFilters.depth
      : defaults.filters.depth;

  const groups: GraphColorGroup[] = [];
  for (const item of rawGroups) {
    if (!isRecord(item)) continue;
    if (
      typeof item.id === "string" &&
      item.id.length > 0 &&
      typeof item.query === "string" &&
      typeof item.color === "string" &&
      item.color.length > 0
    ) {
      groups.push({
        id: item.id,
        query: item.query,
        color: item.color,
      });
    }
  }

  return {
    filters: {
      searchQuery:
        typeof rawFilters.searchQuery === "string"
          ? rawFilters.searchQuery
          : defaults.filters.searchQuery,
      showTags: asBoolean(rawFilters.showTags, defaults.filters.showTags),
      showOrphans: asBoolean(rawFilters.showOrphans, defaults.filters.showOrphans),
      depth,
      showIncoming: asBoolean(
        rawFilters.showIncoming,
        defaults.filters.showIncoming
      ),
      showOutgoing: asBoolean(
        rawFilters.showOutgoing,
        defaults.filters.showOutgoing
      ),
    },
    groups,
    display: {
      showArrows: asBoolean(rawDisplay.showArrows, defaults.display.showArrows),
      textFadeThreshold: clampNumber(
        rawDisplay.textFadeThreshold,
        -3,
        3,
        defaults.display.textFadeThreshold
      ),
      nodeSize: clampNumber(
        rawDisplay.nodeSize,
        0.5,
        3,
        defaults.display.nodeSize
      ),
      linkThickness: clampNumber(
        rawDisplay.linkThickness,
        0.5,
        4,
        defaults.display.linkThickness
      ),
    },
    forces: {
      centerForce: clampNumber(
        rawForces.centerForce,
        0,
        1,
        defaults.forces.centerForce
      ),
      repelForce: clampNumber(
        rawForces.repelForce,
        0,
        20,
        defaults.forces.repelForce
      ),
      linkForce: clampNumber(
        rawForces.linkForce,
        0,
        1,
        defaults.forces.linkForce
      ),
      linkDistance: clampNumber(
        rawForces.linkDistance,
        30,
        500,
        defaults.forces.linkDistance
      ),
    },
  };
}
