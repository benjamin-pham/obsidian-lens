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
  title: string;
  tags: string[];
  description?: string;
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

export interface GraphNode {
  id: string;
  name: string;
  title: string;
  slug: string;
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
