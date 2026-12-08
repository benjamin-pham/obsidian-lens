import type { GraphData, GraphLink } from "./types";

export interface GraphFilterOptions {
  searchQuery: string;
  showOrphans: boolean;
  showLabels: boolean;
  depth?: 1 | 2 | 3;
}

function getEndpointId(endpoint: string | { id: string }): string {
  return typeof endpoint === "string" ? endpoint : endpoint.id;
}

/**
 * Extracts a BFS neighborhood around `currentSlug` up to `depth` hops (1-3).
 */
export function getLocalGraphWithDepth(
  graph: GraphData,
  currentSlug: string | undefined,
  depth: 1 | 2 | 3 = 1
): GraphData {
  if (!currentSlug) return graph;

  const adjacency = new Map<string, Set<string>>();
  for (const link of graph.links) {
    const s = getEndpointId(link.source as string | { id: string });
    const t = getEndpointId(link.target as string | { id: string });
    if (!adjacency.has(s)) adjacency.set(s, new Set());
    if (!adjacency.has(t)) adjacency.set(t, new Set());
    adjacency.get(s)!.add(t);
    adjacency.get(t)!.add(s);
  }

  const visited = new Set<string>([currentSlug]);
  let frontier: string[] = [currentSlug];

  for (let hop = 0; hop < depth && frontier.length > 0; hop++) {
    const nextFrontier: string[] = [];
    for (const nodeId of frontier) {
      for (const neighbor of adjacency.get(nodeId) ?? []) {
        if (!visited.has(neighbor)) {
          visited.add(neighbor);
          nextFrontier.push(neighbor);
        }
      }
    }
    frontier = nextFrontier;
  }

  const nodes = graph.nodes.filter((n) => visited.has(n.id));
  const links: GraphLink[] = graph.links.filter((link) => {
    const s = getEndpointId(link.source as string | { id: string });
    const t = getEndpointId(link.target as string | { id: string });
    return visited.has(s) && visited.has(t);
  });

  return { nodes, links };
}

/**
 * Filters a GraphData object by text/`#tag` query and orphan visibility.
 */
export function filterGraphData(
  graph: GraphData,
  options: Pick<GraphFilterOptions, "searchQuery" | "showOrphans">,
  currentSlug?: string
): GraphData {
  const query = options.searchQuery.trim().toLowerCase();
  const isTagFilter = query.startsWith("#");
  const tagNeedle = isTagFilter ? query.slice(1) : "";

  const matchedNodes = graph.nodes.filter((node) => {
    if (!query) return true;
    const nodeTags = (node.tags ?? []).map((t) => t.toLowerCase());
    if (isTagFilter) {
      return nodeTags.some(
        (t) => t === tagNeedle || t.startsWith(`${tagNeedle}/`)
      );
    }
    return (
      node.title.toLowerCase().includes(query) ||
      node.slug.toLowerCase().includes(query) ||
      nodeTags.some((t) => t.includes(query))
    );
  });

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
    (node) => connectedIds.has(node.id) || (currentSlug !== undefined && node.id === currentSlug)
  );

  return { nodes: nonOrphanNodes, links: validLinks };
}
