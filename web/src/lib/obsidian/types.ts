export interface ObsidianNote {
  slug: string;
  filePath: string;
  title: string;
  tags: string[];
  aliases: string[];
  rawContent: string;
  excerpt: string;
  description?: string;
  frontmatter: Record<string, unknown>;
  wordCount: number;
  charCount: number;
}

export interface NoteApiResponse {
  slug: string;
  filePath: string;
  title: string;
  tags: string[];
  description?: string;
  frontmatter: Record<string, unknown>;
  wordCount: number;
  charCount: number;
  html: string;
  headings: HeadingItem[];
  backlinks: BacklinkItem[];
}

export type CanvasSide = "top" | "right" | "bottom" | "left";
export type CanvasEnd = "none" | "arrow";

export interface ObsidianCanvas {
  slug: string;
  filePath: string;
  title: string;
  rawJson: string;
}

export interface CanvasBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
}

export interface ResolvedCanvasNode {
  id: string;
  type: "text" | "file" | "link" | "group";
  x: number;
  y: number;
  width: number;
  height: number;
  color?: string;
  html?: string;
  filePath?: string;
  fileKind?: "note" | "image" | "pdf" | "video" | "audio" | "other";
  noteSlug?: string;
  noteTitle?: string;
  assetUrl?: string;
  url?: string;
  label?: string;
  background?: string;
  backgroundStyle?: "cover" | "ratio" | "repeat";
}

export interface ResolvedCanvasEdge {
  id: string;
  fromNode: string;
  fromSide?: CanvasSide;
  fromEnd: CanvasEnd;
  toNode: string;
  toSide?: CanvasSide;
  toEnd: CanvasEnd;
  color?: string;
  label?: string;
}

export interface ParsedCanvas {
  nodes: ResolvedCanvasNode[];
  edges: ResolvedCanvasEdge[];
  bounds: CanvasBounds | null;
  invalidJson?: boolean;
}

export interface NoteSummary {
  slug: string;
  title: string;
  tags: string[];
  aliases: string[];
  excerpt: string;
  kind?: "note" | "canvas";
}

export interface TreeNode {
  path: string;
  name: string;
  slug: string;
  type: "file" | "folder";
  kind?: "note" | "canvas";
  children?: TreeNode[];
}

export interface BacklinkItem {
  sourceSlug: string;
  sourceTitle: string;
  excerpt: string;
  matchedText?: string;
}

export interface OutgoingLinkItem {
  rawTarget: string;
  targetTitle: string;
  targetSlug?: string;
  resolved: boolean;
}

export interface UnlinkedMentionItem {
  sourceSlug: string;
  sourceTitle: string;
  matchedTerm: string;
  excerpt: string;
}

export interface TagTreeNode {
  name: string;
  fullTag: string;
  count: number;
  children: TagTreeNode[];
}

export interface SearchMatch {
  excerpt: string;
  matchStart: number;
  matchEnd: number;
}

export interface SearchResultItem {
  slug: string;
  title: string;
  filePath: string;
  tags: string[];
  matchCount: number;
  matches: SearchMatch[];
}

export interface SearchApiResponse {
  query: string;
  totalNotes: number;
  totalMatches: number;
  results: SearchResultItem[];
}

export interface GraphNode {
  id: string;
  name: string;
  title: string;
  slug: string;
  tags: string[];
  folder: string;
  val?: number;
}

export interface GraphLink {
  source: string;
  target: string;
}

export interface GraphData {
  nodes: GraphNode[];
  links: GraphLink[];
}

/**
 * One published vault snapshot. Snapshots are IMMUTABLE: never mutate a
 * snapshot or anything reachable from it (sort copies, not the arrays).
 * Consecutive snapshots SHARE unchanged sub-objects (note objects, `tree`,
 * `tagTree`, outgoing-link arrays, link/backlink items, graph links), so an
 * in-place change would silently alter older and newer snapshots too.
 * Nothing is frozen; this is a convention (see assembleVaultIndex).
 */
export interface VaultIndex {
  notesBySlug: Record<string, ObsidianNote>;
  canvasesBySlug: Record<string, ObsidianCanvas>;
  tree: TreeNode[];
  backlinksBySlug: Record<string, BacklinkItem[]>;
  outgoingLinksBySlug: Record<string, OutgoingLinkItem[]>;
  tagTree: TagTreeNode[];
  graph: GraphData;
  assetsByName: Record<string, string>;
  /**
   * Assets referenced by published notes/canvases, the only ones /api/v/<vault>/assets
   * serves: NFC vault-relative path -> on-disk relative path to open.
   */
  publishedAssets: Map<string, string>;
  /** Vault this index belongs to; threaded into every rendered URL. */
  vault: string;
}

export interface HeadingItem {
  id: string;
  text: string;
  level: number;
}

export interface ParsedNote {
  html: string;
  headings: HeadingItem[];
}
