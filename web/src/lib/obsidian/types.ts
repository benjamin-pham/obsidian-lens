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

export interface NoteSummary {
  slug: string;
  title: string;
  tags: string[];
  aliases: string[];
  excerpt: string;
}

export interface TreeNode {
  name: string;
  slug: string;
  type: "file" | "folder";
  children?: TreeNode[];
}

export interface BacklinkItem {
  sourceSlug: string;
  sourceTitle: string;
  excerpt: string;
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

export interface VaultIndex {
  notesBySlug: Record<string, ObsidianNote>;
  tree: TreeNode[];
  backlinksBySlug: Record<string, BacklinkItem[]>;
  outgoingLinksBySlug: Record<string, OutgoingLinkItem[]>;
  unlinkedMentionsBySlug: Record<string, UnlinkedMentionItem[]>;
  tagTree: TagTreeNode[];
  graph: GraphData;
  assetsByName: Record<string, string>;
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
