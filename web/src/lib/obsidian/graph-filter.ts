import type { GraphMode, GraphSettings } from "./graph-settings";
import type { GraphData, GraphLink, GraphNode } from "./types";

export interface GraphFilterOptions {
  searchQuery: string;
  showOrphans: boolean;
  showLabels?: boolean;
  depth?: 1 | 2 | 3;
}

export interface LocalGraphDirectionOptions {
  showIncoming?: boolean;
  showOutgoing?: boolean;
}

export interface PreparedGraphNode extends GraphNode {
  kind: "note" | "canvas" | "tag";
  degree: number;
  groupColor?: string;
}

export interface PreparedGraphData {
  nodes: PreparedGraphNode[];
  links: GraphLink[];
}

function getEndpointId(endpoint: string | { id: string }): string {
  return typeof endpoint === "string" ? endpoint : endpoint.id;
}

/**
 * Tokenizes an Obsidian-style graph query into space-separated terms, preserving double-quoted segments.
 */
function tokenizeQuery(query: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < query.length; i++) {
    const ch = query[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (!inQuotes && /\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = "";
      }
      continue;
    }
    current += ch;
  }

  if (current.length > 0) {
    tokens.push(current);
  }
  return tokens;
}

function matchesSingleToken(node: GraphNode, rawToken: string): boolean {
  const token = rawToken.toLowerCase();
  const nodeTags = (node.tags ?? []).map((t) => t.toLowerCase());

  if (token.startsWith("#") || token.startsWith("tag:")) {
    const needle = token.startsWith("#") ? token.slice(1) : token.slice(4);
    if (!needle) return true;
    return nodeTags.some((t) => t === needle || t.startsWith(`${needle}/`));
  }

  if (token.startsWith("path:")) {
    const needle = token.slice(5);
    if (!needle) return true;
    return (
      node.folder.toLowerCase().includes(needle) ||
      node.slug.toLowerCase().includes(needle)
    );
  }

  if (token.startsWith("file:")) {
    const needle = token.slice(5);
    if (!needle) return true;
    return (
      node.title.toLowerCase().includes(needle) ||
      node.name.toLowerCase().includes(needle)
    );
  }

  return (
    node.title.toLowerCase().includes(token) ||
    node.slug.toLowerCase().includes(token) ||
    node.folder.toLowerCase().includes(token) ||
    nodeTags.some((t) => t.includes(token))
  );
}

/**
 * Evaluates whether a GraphNode matches an Obsidian-style query (`#tag`, `tag:`, `path:`, `file:`, `-` negation, quotes).
 */
export function matchesGraphQuery(node: GraphNode, query: string): boolean {
  const tokens = tokenizeQuery(query.trim());
  if (tokens.length === 0) return true;

  for (const rawToken of tokens) {
    const negated = rawToken.startsWith("-") && rawToken.length > 1;
    const token = negated ? rawToken.slice(1) : rawToken;
    const matched = matchesSingleToken(node, token);
    if (negated ? matched : !matched) {
      return false;
    }
  }
  return true;
}

/**
 * Extracts a BFS neighborhood around `currentSlug` up to `depth` hops (1-3) with optional direction filtering.
 */
export function getLocalGraphWithDepth(
  graph: GraphData,
  currentSlug: string | undefined,
  depth: 1 | 2 | 3 = 1,
  direction: LocalGraphDirectionOptions = {}
): GraphData {
  if (!currentSlug) return graph;

  const showIncoming = direction.showIncoming ?? true;
  const showOutgoing = direction.showOutgoing ?? true;

  const outgoingAdj = new Map<string, Set<string>>();
  const incomingAdj = new Map<string, Set<string>>();

  for (const link of graph.links) {
    const s = getEndpointId(link.source as string | { id: string });
    const t = getEndpointId(link.target as string | { id: string });
    if (!outgoingAdj.has(s)) outgoingAdj.set(s, new Set());
    if (!incomingAdj.has(t)) incomingAdj.set(t, new Set());
    outgoingAdj.get(s)!.add(t);
    incomingAdj.get(t)!.add(s);
  }

  const visited = new Set<string>([currentSlug]);
  let frontier: string[] = [currentSlug];

  for (let hop = 0; hop < depth && frontier.length > 0; hop++) {
    const nextFrontier: string[] = [];
    for (const nodeId of frontier) {
      if (showOutgoing) {
        for (const neighbor of outgoingAdj.get(nodeId) ?? []) {
          if (!visited.has(neighbor)) {
            visited.add(neighbor);
            nextFrontier.push(neighbor);
          }
        }
      }
      if (showIncoming) {
        for (const neighbor of incomingAdj.get(nodeId) ?? []) {
          if (!visited.has(neighbor)) {
            visited.add(neighbor);
            nextFrontier.push(neighbor);
          }
        }
      }
    }
    frontier = nextFrontier;
  }

  const nodes = graph.nodes.filter((n) => visited.has(n.id));
  const links: GraphLink[] = graph.links.filter((link) => {
    const s = getEndpointId(link.source as string | { id: string });
    const t = getEndpointId(link.target as string | { id: string });
    if (!visited.has(s) || !visited.has(t)) return false;
    if (!showIncoming && !showOutgoing) return false;
    return true;
  });

  return { nodes, links };
}

/**
 * Filters a GraphData object by Obsidian query syntax and orphan visibility.
 */
export function filterGraphData(
  graph: GraphData,
  options: Pick<GraphFilterOptions, "searchQuery" | "showOrphans">,
  currentSlug?: string
): GraphData {
  const matchedNodes = graph.nodes.filter((node) =>
    matchesGraphQuery(node, options.searchQuery)
  );

  const allowedIds = new Set(matchedNodes.map((n) => n.id));
  const validLinks = graph.links.filter((link) => {
    const s = getEndpointId(link.source as string | { id: string });
    const t = getEndpointId(link.target as string | { id: string });
    return allowedIds.has(s) && allowedIds.has(t);
  });

  if (options.showOrphans) {
    return { nodes: matchedNodes, links: validLinks };
  }

  const connectedIds = new Set<string>();
  for (const link of validLinks) {
    connectedIds.add(getEndpointId(link.source as string | { id: string }));
    connectedIds.add(getEndpointId(link.target as string | { id: string }));
  }

  const nonOrphanNodes = matchedNodes.filter(
    (node) =>
      connectedIds.has(node.id) ||
      (currentSlug !== undefined && node.id === currentSlug)
  );

  return { nodes: nonOrphanNodes, links: validLinks };
}

/**
 * Prepares final GraphEngine data: applies local BFS/direction, query & orphan filters,
 * optional virtual tag nodes, node degrees, and first-match color groups.
 */
export function prepareGraphData(
  graph: GraphData,
  settings: GraphSettings,
  mode: GraphMode,
  currentSlug?: string
): PreparedGraphData {
  const base =
    mode === "local"
      ? getLocalGraphWithDepth(graph, currentSlug, settings.filters.depth, {
          showIncoming: settings.filters.showIncoming,
          showOutgoing: settings.filters.showOutgoing,
        })
      : graph;

  const filtered = filterGraphData(
    base,
    {
      searchQuery: settings.filters.searchQuery,
      showOrphans: settings.filters.showOrphans,
    },
    mode === "local" ? currentSlug : undefined
  );

  const nodes: PreparedGraphNode[] = filtered.nodes.map((node) => ({
    ...node,
    kind: node.slug.toLowerCase().endsWith(".canvas") ? "canvas" : "note",
    degree: 0,
  }));

  const links: GraphLink[] = filtered.links.map((link) => ({
    source: getEndpointId(link.source as string | { id: string }),
    target: getEndpointId(link.target as string | { id: string }),
  }));

  if (settings.filters.showTags) {
    const tagNodes = new Map<string, PreparedGraphNode>();
    for (const node of nodes) {
      for (const rawTag of node.tags ?? []) {
        const tag = rawTag.trim();
        if (!tag) continue;
        const tagId = `tag:${tag}`;
        if (!tagNodes.has(tagId)) {
          tagNodes.set(tagId, {
            id: tagId,
            name: `#${tag}`,
            title: `#${tag}`,
            slug: "",
            tags: [tag],
            folder: "",
            kind: "tag",
            degree: 0,
          });
        }
        links.push({ source: node.id, target: tagId });
      }
    }
    nodes.push(...tagNodes.values());
  }

  const degreeMap = new Map<string, number>();
  for (const link of links) {
    const s = getEndpointId(link.source as string | { id: string });
    const t = getEndpointId(link.target as string | { id: string });
    degreeMap.set(s, (degreeMap.get(s) ?? 0) + 1);
    degreeMap.set(t, (degreeMap.get(t) ?? 0) + 1);
  }

  const activeGroups = settings.groups.filter((g) => g.query.trim().length > 0);
  for (const node of nodes) {
    node.degree = degreeMap.get(node.id) ?? 0;
    for (const group of activeGroups) {
      if (matchesGraphQuery(node, group.query)) {
        node.groupColor = group.color;
        break;
      }
    }
  }

  return { nodes, links };
}
