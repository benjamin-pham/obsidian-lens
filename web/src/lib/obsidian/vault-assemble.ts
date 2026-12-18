import path from "node:path";
import type {
  BacklinkItem,
  GraphData,
  GraphLink,
  GraphNode,
  ObsidianCanvas,
  ObsidianNote,
  OutgoingLinkItem,
  TagTreeNode,
  TreeNode,
  VaultIndex,
} from "./types";
import { getAssemblyLinkResolver, type AssemblyLinkResolver } from "./link-resolver";
import { resolveMarkdownTarget } from "./markdown-link-resolver";
import { processGlobal } from "./process-global";
import { collectPublishedAssets } from "./published-assets";
import { compareSegments, type ExtractedLink, type VaultEntry } from "./vault-entry";
import { normalizeUnicode, stripMdExtension } from "./vault-text";

/**
 * Cached collators. `a.localeCompare(b, locales, options)` is specified as
 * `new Intl.Collator(locales, options).compare(a, b)`, so these give the same
 * order; localeCompare with options builds a collator per comparison, which
 * dominated assembly time on large vaults. (Plain `localeCompare()` without
 * arguments has a V8 fast path and stays as is.)
 */
const treeCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const tagCollator = new Intl.Collator(undefined, { sensitivity: "base" });

function sortTreeNodes(nodes: TreeNode[]): TreeNode[] {
  nodes.sort((a, b) => {
    if (a.type !== b.type) {
      return a.type === "folder" ? -1 : 1;
    }
    return treeCollator.compare(a.name, b.name);
  });

  for (const node of nodes) {
    if (node.children) {
      sortTreeNodes(node.children);
    }
  }

  return nodes;
}

function buildFileTree(
  notes: ObsidianNote[],
  canvases: ObsidianCanvas[] = []
): TreeNode[] {
  const rootNodes: TreeNode[] = [];
  const folderNodesByPath = new Map<string, TreeNode>();

  const ensureFolder = (folderSegments: string[]): TreeNode | null => {
    if (folderSegments.length === 0) {
      return null;
    }

    let parentChildren = rootNodes;
    let currentPath = "";
    let currentFolder: TreeNode | null = null;

    for (const segment of folderSegments) {
      currentPath = currentPath ? `${currentPath}/${segment}` : segment;
      let folder = folderNodesByPath.get(currentPath);
      if (!folder) {
        folder = {
          name: segment,
          slug: currentPath,
          path: currentPath,
          type: "folder",
          children: [],
        };
        folderNodesByPath.set(currentPath, folder);
        parentChildren.push(folder);
      }
      currentFolder = folder;
      parentChildren = folder.children!;
    }

    return currentFolder;
  };

  for (const note of notes) {
    const stem = normalizeUnicode(stripMdExtension(note.filePath));
    const parts = stem.split("/");
    const fileName = parts[parts.length - 1];
    const folderSegments = parts.slice(0, -1);

    const parentFolder = ensureFolder(folderSegments);

    // A subfolder's index.md represents the folder itself rather than a child file node.
    if (folderSegments.length > 0 && fileName.toLowerCase() === "index") {
      continue;
    }

    const fileNode: TreeNode = {
      name: note.title,
      slug: note.slug,
      path: normalizeUnicode(note.filePath),
      type: "file",
    };

    if (parentFolder && parentFolder.children) {
      parentFolder.children.push(fileNode);
    } else {
      rootNodes.push(fileNode);
    }
  }

  for (const canvas of canvases) {
    const parts = normalizeUnicode(canvas.filePath).split("/");
    const folderSegments = parts.slice(0, -1);
    const parentFolder = ensureFolder(folderSegments);

    const canvasNode: TreeNode = {
      name: canvas.title,
      slug: canvas.slug,
      path: normalizeUnicode(canvas.filePath),
      type: "file",
      kind: "canvas",
    };

    if (parentFolder && parentFolder.children) {
      parentFolder.children.push(canvasNode);
    } else {
      rootNodes.push(canvasNode);
    }
  }

  return sortTreeNodes(rootNodes);
}


interface MutableTagNode {
  name: string;
  fullTag: string;
  noteSlugs: Set<string>;
  children: Map<string, MutableTagNode>;
}

function finalizeTagNodes(map: Map<string, MutableTagNode>): TagTreeNode[] {
  return Array.from(map.values())
    .sort((a, b) => tagCollator.compare(a.name, b.name))
    .map((node) => ({
      name: node.name,
      fullTag: node.fullTag,
      count: node.noteSlugs.size,
      children: finalizeTagNodes(node.children),
    }));
}

function buildTagTree(notes: ObsidianNote[]): TagTreeNode[] {
  const root = new Map<string, MutableTagNode>();

  for (const note of notes) {
    for (const rawTag of note.tags) {
      const segments = rawTag.split("/").filter(Boolean);
      if (segments.length === 0) continue;

      let currentLevel = root;
      let currentPath = "";
      for (const seg of segments) {
        currentPath = currentPath ? `${currentPath}/${seg}` : seg;
        let node = currentLevel.get(seg);
        if (!node) {
          node = {
            name: seg,
            fullTag: currentPath,
            noteSlugs: new Set<string>(),
            children: new Map<string, MutableTagNode>(),
          };
          currentLevel.set(seg, node);
        }
        node.noteSlugs.add(note.slug);
        currentLevel = node.children;
      }
    }
  }

  return finalizeTagNodes(root);
}


function isFolderIndex(relPath: string): boolean {
  const i = relPath.lastIndexOf("/");
  return i >= 0 && /^index\./i.test(relPath.slice(i + 1));
}

/**
 * One source note's links after resolution and de-duplication, plus the
 * objects they produce. Cached per resolver tables and `links` array (one per
 * parsed NoteEntry), so assemblies with other tables (an unrelated
 * buildVaultIndex) never evict the service's plans. `items` stay valid while
 * the resolver tables are the same, the produced
 * objects while every resolved target is still the same note object (titles
 * and slugs are read from it). Snapshots share these immutable objects.
 */
interface SourcePlan {
  note: ObsidianNote;
  filePath: string;
  tables: object;
  hasMarkdownLinks: boolean;
  assetsToken: object;
  /** Unresolved targets (key null) and resolved non-self targets, deduplicated, in link order. */
  items: {
    rawTarget: string;
    key: string | null;
    lineText: string;
    matchedText?: string;
  }[];
  /** Note object per item at materialization (null for unresolved items). */
  targets: (ObsidianNote | null)[];
  outgoing: OutgoingLinkItem[];
  /** Resolved items only, in order; backlinks[i] belongs to graphLinks[i]. */
  graphLinks: GraphLink[];
  backlinks: BacklinkItem[];
}

/** Resolver tables -> links array -> plan. */
const sourcePlans = processGlobal(
  "assemblySourcePlans",
  () => new WeakMap<object, WeakMap<ExtractedLink[], SourcePlan>>()
);

interface AssetsTokenEntry {
  assetsByName: Record<string, string>;
  token: object;
}

const assetsTokens = processGlobal(
  "assemblyAssetsTokens",
  () => new WeakMap<VaultIndex, AssetsTokenEntry>()
);

function sameAssetsMap(a: Record<string, string>, b: Record<string, string>): boolean {
  if (a === b) return true;
  let countA = 0;
  for (const key in a) {
    if (!Object.hasOwn(a, key)) continue;
    countA++;
    if (!Object.hasOwn(b, key) || a[key] !== b[key]) return false;
  }
  let countB = 0;
  for (const key in b) {
    if (Object.hasOwn(b, key)) countB++;
  }
  return countA === countB;
}

function isUnresolvedNoteHint(targetHint: string): boolean {
  if (!targetHint || targetHint.endsWith("/")) return false;
  if (targetHint.toLowerCase().endsWith(".md")) return true;
  const base = path.posix.basename(targetHint);
  return base.length > 0 && !base.includes(".");
}

function planItems(
  sourceNote: ObsidianNote,
  links: ExtractedLink[],
  resolver: AssemblyLinkResolver,
  index: VaultIndex
): SourcePlan["items"] {
  const outgoingTargets = new Set<string>();
  const unresolvedTargets = new Set<string>();
  const items: SourcePlan["items"] = [];

  const recordNote = (
    rawTarget: string,
    targetNote: ObsidianNote,
    lineText: string,
    matchedText?: string
  ) => {
    if (targetNote.slug === sourceNote.slug || outgoingTargets.has(targetNote.slug)) {
      return;
    }
    outgoingTargets.add(targetNote.slug);
    items.push({ rawTarget, key: targetNote.slug, lineText, matchedText });
  };

  const recordUnresolved = (
    rawTarget: string,
    dedupeKey: string,
    lineText: string,
    matchedText?: string
  ) => {
    const key = dedupeKey.toLowerCase();
    if (unresolvedTargets.has(key)) return;
    unresolvedTargets.add(key);
    items.push({ rawTarget, key: null, lineText, matchedText });
  };

  for (const { target, lineText, matchedText, kind } of links) {
    if (kind === "markdown") {
      const resolved = resolveMarkdownTarget(target, sourceNote.filePath, index);
      if (resolved.kind === "note") {
        recordNote(target, resolved.note, lineText, matchedText);
      } else if (resolved.kind === "unresolved" && isUnresolvedNoteHint(resolved.targetHint)) {
        recordUnresolved(target, resolved.targetHint, lineText, matchedText);
      }
      continue;
    }

    const targetBeforeHash = target.split("#")[0].trim();
    if (!targetBeforeHash) {
      continue;
    }
    const targetNote = resolver.resolveNote(target);
    if (!targetNote) {
      recordUnresolved(targetBeforeHash, targetBeforeHash, lineText, matchedText);
      continue;
    }
    recordNote(targetBeforeHash, targetNote, lineText, matchedText);
  }
  return items;
}

function getSourcePlan(
  sourceNote: ObsidianNote,
  links: ExtractedLink[],
  resolver: AssemblyLinkResolver,
  index: VaultIndex,
  assetsToken: object
): SourcePlan {
  const { notesBySlug } = index;
  const hasMarkdownLinks = links.some((link) => link.kind === "markdown");
  let plans = sourcePlans.get(resolver.tables);
  if (!plans) {
    plans = new WeakMap();
    sourcePlans.set(resolver.tables, plans);
  }
  let plan = plans.get(links);
  if (
    !plan ||
    plan.note !== sourceNote ||
    plan.filePath !== sourceNote.filePath ||
    plan.tables !== resolver.tables ||
    (plan.hasMarkdownLinks && plan.assetsToken !== assetsToken)
  ) {
    plan = {
      note: sourceNote,
      filePath: sourceNote.filePath,
      tables: resolver.tables,
      hasMarkdownLinks,
      assetsToken,
      items: planItems(sourceNote, links, resolver, index),
      targets: [],
      outgoing: [],
      graphLinks: [],
      backlinks: [],
    };
    plans.set(links, plan);
  } else {
    let stale = false;
    for (let i = 0; i < plan.items.length; i++) {
      const key = plan.items[i].key;
      if (key !== null && notesBySlug[key] !== plan.targets[i]) {
        stale = true;
        break;
      }
    }
    if (!stale) return plan;
  }

  const targets: SourcePlan["targets"] = [];
  const outgoing: OutgoingLinkItem[] = [];
  const graphLinks: GraphLink[] = [];
  const backlinks: BacklinkItem[] = [];
  for (const { rawTarget, key, lineText, matchedText } of plan.items) {
    if (key === null) {
      targets.push(null);
      outgoing.push({ rawTarget, targetTitle: rawTarget, resolved: false });
      continue;
    }
    const targetNote = notesBySlug[key];
    targets.push(targetNote);
    outgoing.push({
      rawTarget,
      targetTitle: targetNote.title,
      targetSlug: targetNote.slug,
      resolved: true,
    });
    graphLinks.push({ source: sourceNote.slug, target: targetNote.slug });
    backlinks.push({
      sourceSlug: sourceNote.slug,
      sourceTitle: sourceNote.title,
      excerpt: lineText,
      ...(matchedText ? { matchedText } : {}),
    });
  }
  plan.targets = targets;
  plan.outgoing = outgoing;
  plan.graphLinks = graphLinks;
  plan.backlinks = backlinks;
  return plan;
}

/** Inputs of the previous assembly's file tree and tag tree, for reuse. */
interface TreeInputs {
  notes: ObsidianNote[];
  canvases: ObsidianCanvas[];
  tree: TreeNode[];
  sortedNotes: ObsidianNote[];
  tagTree: TagTreeNode[];
}

const treeInputs = processGlobal(
  "assemblyTreeInputs",
  () => new WeakMap<VaultIndex, TreeInputs>()
);

function sameStrings(a: string[], b: string[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Same length and, position by position, the same object or equal `same`. */
function sameList<T>(a: T[], b: T[], same: (x: T, y: T) => boolean): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i] && !same(a[i], b[i])) return false;
  return true;
}

/** buildFileTree reads filePath, title and slug of notes and canvases, in order. */
const sameTreeItem = (
  x: { filePath: string; title: string; slug: string },
  y: { filePath: string; title: string; slug: string }
) => x.filePath === y.filePath && x.title === y.title && x.slug === y.slug;

/** buildTagTree reads slug and tags, in order. */
const sameTagItem = (x: ObsidianNote, y: ObsidianNote) =>
  x.slug === y.slug && sameStrings(x.tags, y.tags);

/**
 * Pure assembly of a VaultIndex from parsed entries. Note objects come from
 * the entries themselves (`NoteEntry.note`), so the same NoteEntry always
 * yields the same ObsidianNote object across calls; this keeps per-note caches
 * (unlinked mentions) valid between snapshots.
 *
 * `previous` (passed by the vault service only: its current snapshot) enables
 * reuse between snapshots: unchanged parts (tree, tagTree, per-source outgoing
 * arrays, link and backlink items, resolver tables and their resolution memo)
 * are shared by reference with it. This is only correct because snapshots are
 * immutable (see VaultIndex); nothing here freezes them. Without `previous`
 * the assembly is built from scratch and shares nothing with other calls.
 */
export function assembleVaultIndex(
  entries: Iterable<VaultEntry>,
  previous: VaultIndex | null = null,
  vault = ""
): VaultIndex {
  // compareVaultPaths order, with each path split once instead of per comparison.
  const keyed = Array.from(entries, (entry) => ({ entry, segs: entry.relPath.split("/") }));
  keyed.sort((a, b) => compareSegments(a.segs, b.segs));
  const sorted = keyed.map((k) => k.entry);

  const notesBySlug: Record<string, ObsidianNote> = Object.create(null);
  const canvasesBySlug: Record<string, ObsidianCanvas> = Object.create(null);
  const assetPaths: string[] = [];
  const seenAssets = new Set<string>();
  const assetDiskPaths = new Map<string, string>();
  const winners = new Map<string, { note: ObsidianNote; relPath: string; links: ExtractedLink[] }>();

  for (const entry of sorted) {
    if (entry.kind === "note") {
      const { slug } = entry.note;
      const current = winners.get(slug);
      if (current) {
        // A real file beats a folder index; otherwise the first path wins
        // (entries are already in compareVaultPaths order).
        const replace = isFolderIndex(current.relPath) && !isFolderIndex(entry.relPath);
        const loser = replace ? current.relPath : entry.relPath;
        const winner = replace ? entry.relPath : current.relPath;
        console.warn(
          `[vault] slug collision on "${slug}": keeping ${winner}, ignoring ${loser}`
        );
        if (!replace) continue;
      }
      notesBySlug[slug] = entry.note;
      winners.set(slug, { note: entry.note, relPath: entry.relPath, links: entry.links });
    } else if (entry.kind === "canvas") {
      if (Object.hasOwn(canvasesBySlug, entry.canvas.slug)) {
        console.warn(`[vault] duplicate canvas "${entry.canvas.slug}": ignoring ${entry.relPath}`);
        continue;
      }
      canvasesBySlug[entry.canvas.slug] = entry.canvas;
    } else if (!seenAssets.has(entry.relPath)) {
      seenAssets.add(entry.relPath);
      assetPaths.push(entry.relPath);
      if (entry.diskPath !== undefined) assetDiskPaths.set(entry.relPath, entry.diskPath);
    }
  }

  const noteEntries = [...winners.values()];
  const indexedNotes = noteEntries.map((e) => e.note);
  const indexedCanvases = Object.values(canvasesBySlug);

  const assetsByName: Record<string, string> = Object.create(null);
  for (const relPath of assetPaths) {
    assetsByName[relPath] = relPath;
  }
  for (const relPath of assetPaths) {
    const baseName = path.posix.basename(relPath);
    if (!Object.hasOwn(assetsByName, baseName)) {
      assetsByName[baseName] = relPath;
    }
  }

  const backlinksBySlug: Record<string, BacklinkItem[]> = Object.create(null);
  const outgoingLinksBySlug: Record<string, OutgoingLinkItem[]> = Object.create(null);
  const graphLinks: GraphLink[] = [];

  // Trees are pure functions of these inputs: reuse the previous ones (shared,
  // immutable) when the inputs are unchanged, e.g. after a body-only edit.
  const prevTrees = previous ? treeInputs.get(previous) : undefined;
  const tree =
    prevTrees &&
    sameList(prevTrees.notes, indexedNotes, sameTreeItem) &&
    sameList(prevTrees.canvases, indexedCanvases, sameTreeItem)
      ? prevTrees.tree
      : buildFileTree(indexedNotes, indexedCanvases);

  // The returned index doubles as the resolution context. All maps the
  // resolver reads are complete before its first (lazy) use below.
  const index: VaultIndex = {
    notesBySlug,
    canvasesBySlug,
    tree,
    backlinksBySlug,
    outgoingLinksBySlug,
    tagTree: [],
    graph: { nodes: [], links: [] },
    assetsByName,
    publishedAssets: new Map(),
    vault,
  };
  // Resolution is memoized per raw target (many links share one).
  const resolver = getAssemblyLinkResolver(index, previous);

  const prevAssets = previous ? assetsTokens.get(previous) : undefined;
  const assetsToken =
    prevAssets && sameAssetsMap(prevAssets.assetsByName, assetsByName)
      ? prevAssets.token
      : {};
  assetsTokens.set(index, { assetsByName, token: assetsToken });

  const degreeMap = new Map<string, number>();
  for (const note of indexedNotes) {
    degreeMap.set(note.slug, 0);
  }
  // Insertion order (first link to each target) becomes the key order.
  const backlinkLists = new Map<string, BacklinkItem[]>();

  const sortedSources = [...noteEntries].sort((a, b) =>
    a.note.slug.localeCompare(b.note.slug)
  );

  for (const { note: sourceNote, links } of sortedSources) {
    const plan = getSourcePlan(sourceNote, links, resolver, index, assetsToken);
    if (plan.outgoing.length > 0) {
      outgoingLinksBySlug[sourceNote.slug] = plan.outgoing;
    }
    const resolvedCount = plan.graphLinks.length;
    if (resolvedCount > 0) {
      degreeMap.set(sourceNote.slug, (degreeMap.get(sourceNote.slug) ?? 0) + resolvedCount);
    }
    for (let i = 0; i < resolvedCount; i++) {
      const targetSlug = plan.graphLinks[i].target as string;
      graphLinks.push(plan.graphLinks[i]);
      degreeMap.set(targetSlug, (degreeMap.get(targetSlug) ?? 0) + 1);
      let list = backlinkLists.get(targetSlug);
      if (!list) {
        list = [];
        backlinkLists.set(targetSlug, list);
      }
      list.push(plan.backlinks[i]);
    }
  }
  for (const [slug, list] of backlinkLists) {
    backlinksBySlug[slug] = list;
  }

  const sortedNotes = sortedSources.map((e) => e.note);

  const graphNodes: GraphNode[] = sortedNotes.map((note) => {
    const dir = path.posix.dirname(note.slug);
    return {
      id: note.slug,
      name: note.title,
      title: note.title,
      slug: note.slug,
      tags: note.tags,
      folder: dir === "." ? "" : dir,
      val: (degreeMap.get(note.slug) ?? 0) + 1,
    };
  });

  const graph: GraphData = { nodes: graphNodes, links: graphLinks };

  // Filled in place (same key order as before) so the resolver cached for
  // `index` is the one callers of the returned snapshot get.
  index.tagTree =
    prevTrees && sameList(prevTrees.sortedNotes, sortedNotes, sameTagItem)
      ? prevTrees.tagTree
      : buildTagTree(sortedNotes);
  treeInputs.set(index, {
    notes: indexedNotes,
    canvases: indexedCanvases,
    tree,
    sortedNotes,
    tagTree: index.tagTree,
  });
  index.graph = graph;
  index.publishedAssets = collectPublishedAssets(index, assetDiskPaths);
  return index;
}
