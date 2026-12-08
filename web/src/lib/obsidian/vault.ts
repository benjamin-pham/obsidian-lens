import fs from "node:fs";
import path from "node:path";
import matter from "gray-matter";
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
  UnlinkedMentionItem,
  VaultIndex,
} from "./types";

const DEFAULT_VAULT_DIR = path.resolve(process.cwd(), "../brainspace");
const MAX_EXCERPT_LENGTH = 180;

function toPosixPath(filePath: string): string {
  return filePath.split(path.sep).join("/");
}

function normalizeUnicode(value: string): string {
  return value.normalize("NFC");
}

function stripMdExtension(value: string): string {
  return value.replace(/\.md$/i, "");
}

function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function parseStringList(value: unknown, stripHashPrefix = false): string[] {
  const items: string[] = [];

  if (Array.isArray(value)) {
    for (const item of value) {
      if (typeof item === "string" || typeof item === "number") {
        items.push(String(item));
      }
    }
  } else if (typeof value === "string") {
    for (const part of value.split(",")) {
      items.push(part);
    }
  }

  const seen = new Set<string>();
  const result: string[] = [];

  for (const raw of items) {
    let cleaned = normalizeUnicode(raw.trim());
    if (stripHashPrefix && cleaned.startsWith("#")) {
      cleaned = cleaned.slice(1).trim();
    }
    if (cleaned.length > 0 && !seen.has(cleaned)) {
      seen.add(cleaned);
      result.push(cleaned);
    }
  }

  return result;
}

function buildNoteExcerpt(rawContent: string): string {
  const withoutComments = stripObsidianComments(rawContent);
  const withoutCodeBlocks = withoutComments.replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, " ");
  const plain = withoutCodeBlocks
    .replace(/!\[\[[^\]]+\]\]/g, " ")
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
    .replace(/\[\[([^\]]+)\]\]/g, "$1")
    .replace(/[#>*_`~]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (plain.length <= MAX_EXCERPT_LENGTH) {
    return plain;
  }
  return `${plain.slice(0, MAX_EXCERPT_LENGTH - 1).trimEnd()}…`;
}

function normalizeFrontmatterValue(value: unknown): unknown {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      return "";
    }
    const iso = value.toISOString();
    return iso.endsWith("T00:00:00.000Z") ? iso.slice(0, 10) : iso;
  }
  if (Array.isArray(value)) {
    return value
      .map((item) => normalizeFrontmatterValue(item))
      .filter((item) => item !== undefined);
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (val !== undefined) {
        const normalized = normalizeFrontmatterValue(val);
        if (normalized !== undefined) {
          out[key] = normalized;
        }
      }
    }
    return out;
  }
  return value;
}

function normalizeFrontmatterRecord(
  data: Record<string, unknown>
): Record<string, unknown> {
  const result = normalizeFrontmatterValue(data);
  if (result && typeof result === "object" && !Array.isArray(result)) {
    return result as Record<string, unknown>;
  }
  return {};
}

/**
 * Strips Obsidian `%%...%%` comments (inline and multiline) while preserving
 * fenced code blocks and inline code spans. Unclosed `%%` stops at the next
 * fenced code block or end of input so code fences are never swallowed.
 */
export function stripObsidianComments(rawContent: string): string {
  const lines = rawContent.split(/\r?\n/);
  const output: string[] = [];
  let activeFenceChar: "`" | "~" | null = null;
  let activeFenceLen = 0;
  let inMultilineComment = false;

  for (const line of lines) {
    const trimmedStart = line.replace(/^ {0,3}/, "");

    if (activeFenceChar !== null) {
      const fenceMatch = trimmedStart.match(/^(`{3,}|~{3,})\s*$/);
      if (
        fenceMatch &&
        fenceMatch[1][0] === activeFenceChar &&
        fenceMatch[1].length >= activeFenceLen
      ) {
        activeFenceChar = null;
        activeFenceLen = 0;
      }
      output.push(line);
      continue;
    }

    const openFence = trimmedStart.match(/^(`{3,}|~{3,})(.*)$/);
    if (openFence && !(openFence[1][0] === "`" && openFence[2].includes("`"))) {
      // Unclosed %% does not swallow a fenced code block
      inMultilineComment = false;
      activeFenceChar = openFence[1][0] as "`" | "~";
      activeFenceLen = openFence[1].length;
      output.push(line);
      continue;
    }

    let cursor = 0;
    let lineResult = "";

    while (cursor < line.length) {
      if (inMultilineComment) {
        const closeIdx = line.indexOf("%%", cursor);
        if (closeIdx === -1) {
          cursor = line.length;
          break;
        }
        inMultilineComment = false;
        cursor = closeIdx + 2;
        continue;
      }

      if (line[cursor] === "`") {
        let tickCount = 0;
        while (cursor + tickCount < line.length && line[cursor + tickCount] === "`") {
          tickCount++;
        }
        const closing = "`".repeat(tickCount);
        const closeIdx = line.indexOf(closing, cursor + tickCount);
        if (closeIdx !== -1) {
          const afterClose = closeIdx + tickCount;
          if (afterClose >= line.length || line[afterClose] !== "`") {
            lineResult += line.slice(cursor, afterClose);
            cursor = afterClose;
            continue;
          }
        }
        lineResult += closing;
        cursor += tickCount;
        continue;
      }

      if (line[cursor] === "%" && line[cursor + 1] === "%") {
        const closeIdx = line.indexOf("%%", cursor + 2);
        if (closeIdx !== -1) {
          cursor = closeIdx + 2;
          continue;
        }
        inMultilineComment = true;
        cursor = line.length;
        break;
      }

      lineResult += line[cursor];
      cursor++;
    }

    if (!inMultilineComment || lineResult.length > 0) {
      output.push(lineResult);
    }
  }

  return output.join("\n");
}

/**
 * Extracts valid Obsidian inline `#tags` (including `#nested/tags` and Unicode)
 * while ignoring code blocks, inline code, comments, URLs, and purely numeric `#123`.
 */
export function extractInlineTags(rawContent: string): string[] {
  const withoutComments = stripObsidianComments(rawContent);
  const lines = withoutComments.split(/\r?\n/);
  const tags: string[] = [];
  const seen = new Set<string>();

  let activeFenceChar: "`" | "~" | null = null;
  let activeFenceLen = 0;

  for (const line of lines) {
    const trimmedStart = line.replace(/^ {0,3}/, "");
    if (activeFenceChar !== null) {
      const fenceMatch = trimmedStart.match(/^(`{3,}|~{3,})\s*$/);
      if (
        fenceMatch &&
        fenceMatch[1][0] === activeFenceChar &&
        fenceMatch[1].length >= activeFenceLen
      ) {
        activeFenceChar = null;
        activeFenceLen = 0;
      }
      continue;
    }

    const openFence = trimmedStart.match(/^(`{3,}|~{3,})(.*)$/);
    if (openFence && !(openFence[1][0] === "`" && openFence[2].includes("`"))) {
      activeFenceChar = openFence[1][0] as "`" | "~";
      activeFenceLen = openFence[1].length;
      continue;
    }

    const masked = maskInlineCode(line)
      .replace(/!\[\[[^\]]+\]\]/g, " ")
      .replace(/\[\[[^\]]+\]\]/g, " ")
      .replace(/https?:\/\/[^\s)]+/gi, " ")
      .replace(/\[[^\]]*\]\([^)]*\)/g, " ");

    const tagPattern = /(^|[\s([{\-*_=~])#([\p{L}\p{N}_/-]+)/gu;
    let match: RegExpExecArray | null;
    while ((match = tagPattern.exec(masked)) !== null) {
      const rawTag = normalizeUnicode(match[2].replace(/\/+$/, ""));
      if (!rawTag || /^\d+$/.test(rawTag)) {
        continue;
      }
      if (!/[\p{L}_]/u.test(rawTag)) {
        continue;
      }
      if (!seen.has(rawTag)) {
        seen.add(rawTag);
        tags.push(rawTag);
      }
    }
  }

  return tags;
}

/**
 * Computes word and character counts for a note after stripping Obsidian comments.
 */
export function countNoteStats(rawContent: string): {
  wordCount: number;
  charCount: number;
} {
  const clean = stripObsidianComments(rawContent).trim();
  if (!clean) {
    return { wordCount: 0, charCount: 0 };
  }
  const words = clean.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu);
  return {
    wordCount: words ? words.length : 0,
    charCount: clean.replace(/\r?\n/g, "").length,
  };
}

function parseFrontmatter(rawFile: string): {
  data: Record<string, unknown>;
  content: string;
} {
  try {
    const parsed = matter(rawFile);
    return {
      data: (parsed.data ?? {}) as Record<string, unknown>,
      content: parsed.content,
    };
  } catch {
    return { data: {}, content: rawFile };
  }
}

async function scanVaultDirectory(
  rootDir: string,
  currentDir: string,
  markdownFiles: string[],
  canvasFiles: string[],
  assetFiles: string[]
): Promise<void> {
  const entries = await fs.promises.readdir(currentDir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));

  for (const entry of entries) {
    if (entry.name.startsWith(".")) {
      continue;
    }

    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      await scanVaultDirectory(
        rootDir,
        fullPath,
        markdownFiles,
        canvasFiles,
        assetFiles
      );
    } else if (entry.isFile()) {
      const relPosix = normalizeUnicode(toPosixPath(path.relative(rootDir, fullPath)));
      const lowerName = entry.name.toLowerCase();
      if (lowerName.endsWith(".md")) {
        markdownFiles.push(relPosix);
      } else if (lowerName.endsWith(".canvas")) {
        canvasFiles.push(relPosix);
      } else {
        assetFiles.push(relPosix);
      }
    }
  }
}

function sortTreeNodes(nodes: TreeNode[]): TreeNode[] {
  nodes.sort((a, b) => {
    if (a.type !== b.type) {
      return a.type === "folder" ? -1 : 1;
    }
    return a.name.localeCompare(b.name, undefined, {
      numeric: true,
      sensitivity: "base",
    });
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

function maskInlineCode(line: string): string {
  let result = "";
  let i = 0;

  while (i < line.length) {
    if (line[i] === "`") {
      let tickCount = 0;
      while (i + tickCount < line.length && line[i + tickCount] === "`") {
        tickCount++;
      }

      const closingDelimiter = "`".repeat(tickCount);
      const closeIndex = line.indexOf(closingDelimiter, i + tickCount);
      if (closeIndex !== -1) {
        // Ensure closing delimiter is exact tickCount (not part of a longer run)
        const afterClose = closeIndex + tickCount;
        if (afterClose >= line.length || line[afterClose] !== "`") {
          result += " ".repeat(afterClose - i);
          i = afterClose;
          continue;
        }
      }

      result += closingDelimiter;
      i += tickCount;
    } else {
      result += line[i];
      i++;
    }
  }

  return result;
}

function extractWikiLinksFromMarkdown(rawContent: string): Array<{
  target: string;
  lineText: string;
}> {
  const results: Array<{ target: string; lineText: string }> = [];
  const lines = rawContent.split(/\r?\n/);

  let activeFenceChar: "`" | "~" | null = null;
  let activeFenceLen = 0;

  for (const line of lines) {
    const trimmedStart = line.replace(/^ {0,3}/, "");

    if (activeFenceChar !== null) {
      const fenceMatch = trimmedStart.match(/^(`{3,}|~{3,})\s*$/);
      if (
        fenceMatch &&
        fenceMatch[1][0] === activeFenceChar &&
        fenceMatch[1].length >= activeFenceLen
      ) {
        activeFenceChar = null;
        activeFenceLen = 0;
      }
      continue;
    }

    const openFence = trimmedStart.match(/^(`{3,}|~{3,})(.*)$/);
    if (openFence) {
      const fence = openFence[1];
      const infoString = openFence[2];
      // Backtick info strings cannot contain backticks in CommonMark
      if (!(fence[0] === "`" && infoString.includes("`"))) {
        activeFenceChar = fence[0] as "`" | "~";
        activeFenceLen = fence.length;
        continue;
      }
    }

    const maskedLine = maskInlineCode(line);
    const linkPattern = /\[\[([^\]\r\n]+)\]\]/g;
    let match: RegExpExecArray | null;

    while ((match = linkPattern.exec(maskedLine)) !== null) {
      const target = match[1].trim();
      if (target.length > 0) {
        const lineText = line.trim();
        results.push({
          target,
          lineText:
            lineText.length <= MAX_EXCERPT_LENGTH
              ? lineText
              : `${lineText.slice(0, MAX_EXCERPT_LENGTH - 1).trimEnd()}…`,
        });
      }
    }
  }

  return results;
}

function normalizeLinkTarget(rawTarget: string): {
  notePart: string;
  heading?: string;
} {
  let cleaned = rawTarget.trim();
  if (cleaned.startsWith("[[") && cleaned.endsWith("]]")) {
    cleaned = cleaned.slice(2, -2).trim();
  }

  const pipeIndex = cleaned.indexOf("|");
  const withoutAlias =
    pipeIndex >= 0 ? cleaned.slice(0, pipeIndex).trim() : cleaned;

  const hashIndex = withoutAlias.indexOf("#");
  const rawNotePart =
    hashIndex >= 0 ? withoutAlias.slice(0, hashIndex).trim() : withoutAlias;
  const rawHeading =
    hashIndex >= 0 ? withoutAlias.slice(hashIndex + 1).trim() : "";

  const heading = rawHeading.length > 0 ? normalizeUnicode(rawHeading) : undefined;

  let notePart = safeDecodeURIComponent(rawNotePart)
    .replace(/\\/g, "/")
    .replace(/^\.?\//, "")
    .trim();
  notePart = stripMdExtension(normalizeUnicode(notePart));

  return { notePart, heading };
}

export function resolveWikiLink(
  target: string,
  index: VaultIndex
): { note: ObsidianNote | null; heading?: string } {
  const { notePart, heading } = normalizeLinkTarget(target);
  if (!notePart) {
    return { note: null, heading };
  }

  const notePartLower = notePart.toLowerCase();
  const sortedNotes = Object.values(index.notesBySlug).sort((a, b) =>
    a.slug.localeCompare(b.slug)
  );

  // 1. Exact slug or exact file stem (e.g. "guides/index")
  if (Object.hasOwn(index.notesBySlug, notePart)) {
    return { note: index.notesBySlug[notePart], heading };
  }
  for (const note of sortedNotes) {
    const fileStem = normalizeUnicode(stripMdExtension(note.filePath));
    if (fileStem === notePart) {
      return { note, heading };
    }
  }

  // 2. Case-insensitive slug or file stem
  for (const note of sortedNotes) {
    const fileStem = normalizeUnicode(stripMdExtension(note.filePath));
    if (
      note.slug.toLowerCase() === notePartLower ||
      fileStem.toLowerCase() === notePartLower
    ) {
      return { note, heading };
    }
  }

  // 3. Exact basename match (deterministic by sorted slug)
  for (const note of sortedNotes) {
    const fileStem = normalizeUnicode(stripMdExtension(note.filePath));
    const fileBase = path.posix.basename(fileStem);
    const slugBase = path.posix.basename(note.slug);
    if (fileBase === notePart || slugBase === notePart) {
      return { note, heading };
    }
  }

  // 4. Case-insensitive basename match
  for (const note of sortedNotes) {
    const fileStem = normalizeUnicode(stripMdExtension(note.filePath));
    const fileBase = path.posix.basename(fileStem).toLowerCase();
    const slugBase = path.posix.basename(note.slug).toLowerCase();
    if (fileBase === notePartLower || slugBase === notePartLower) {
      return { note, heading };
    }
  }

  // 5. Partial suffix path match (exact then case-insensitive)
  for (const note of sortedNotes) {
    const fileStem = normalizeUnicode(stripMdExtension(note.filePath));
    if (
      note.slug.endsWith(`/${notePart}`) ||
      fileStem.endsWith(`/${notePart}`)
    ) {
      return { note, heading };
    }
  }
  for (const note of sortedNotes) {
    const fileStem = normalizeUnicode(stripMdExtension(note.filePath));
    if (
      note.slug.toLowerCase().endsWith(`/${notePartLower}`) ||
      fileStem.toLowerCase().endsWith(`/${notePartLower}`)
    ) {
      return { note, heading };
    }
  }

  // 6. Frontmatter aliases match (exact then case-insensitive)
  for (const note of sortedNotes) {
    if (note.aliases.some((alias) => normalizeUnicode(alias) === notePart)) {
      return { note, heading };
    }
  }
  for (const note of sortedNotes) {
    if (
      note.aliases.some(
        (alias) => normalizeUnicode(alias).toLowerCase() === notePartLower
      )
    ) {
      return { note, heading };
    }
  }

  return { note: null, heading };
}

export async function buildVaultIndex(
  vaultDir: string = DEFAULT_VAULT_DIR
): Promise<VaultIndex> {
  const resolvedRoot = path.resolve(vaultDir);
  const markdownFiles: string[] = [];
  const canvasFiles: string[] = [];
  const assetFiles: string[] = [];

  await scanVaultDirectory(
    resolvedRoot,
    resolvedRoot,
    markdownFiles,
    canvasFiles,
    assetFiles
  );

  const notesBySlug: Record<string, ObsidianNote> = {};
  const canvasesBySlug: Record<string, ObsidianCanvas> = {};

  for (const relPosixPath of markdownFiles) {
    const fullPath = path.join(resolvedRoot, ...relPosixPath.split("/"));
    const rawFile = await fs.promises.readFile(fullPath, "utf8");
    const { data, content } = parseFrontmatter(rawFile);

    if (data.draft === true) {
      continue;
    }

    const stem = normalizeUnicode(stripMdExtension(relPosixPath));
    const parts = stem.split("/");
    const fileName = parts[parts.length - 1];
    const isSubfolderIndex = parts.length > 1 && fileName.toLowerCase() === "index";

    const slug = isSubfolderIndex ? parts.slice(0, -1).join("/") : stem;
    const defaultTitle = isSubfolderIndex ? parts[parts.length - 2] : fileName;
    const title =
      typeof data.title === "string" && data.title.trim().length > 0
        ? normalizeUnicode(data.title.trim())
        : defaultTitle;

    const frontmatterTags = parseStringList(data.tags ?? data.tag, true);
    const inlineTags = extractInlineTags(content);
    const tags = [...frontmatterTags];
    for (const tag of inlineTags) {
      if (!tags.includes(tag)) {
        tags.push(tag);
      }
    }

    const aliases = parseStringList(data.aliases ?? data.alias, false);
    const description =
      typeof data.description === "string" && data.description.trim().length > 0
        ? normalizeUnicode(data.description.trim())
        : undefined;
    const frontmatter = normalizeFrontmatterRecord(data);
    const { wordCount, charCount } = countNoteStats(content);

    const note: ObsidianNote = {
      slug,
      filePath: relPosixPath,
      title,
      tags,
      aliases,
      rawContent: content,
      excerpt: buildNoteExcerpt(content),
      ...(description !== undefined ? { description } : {}),
      frontmatter,
      wordCount,
      charCount,
    };

    notesBySlug[slug] = note;
  }

  for (const relPosixPath of canvasFiles) {
    const fullPath = path.join(resolvedRoot, ...relPosixPath.split("/"));
    const rawJson = await fs.promises.readFile(fullPath, "utf8");
    const baseName = path.posix.basename(relPosixPath);
    const title = normalizeUnicode(baseName.replace(/\.canvas$/i, ""));

    canvasesBySlug[relPosixPath] = {
      slug: relPosixPath,
      filePath: relPosixPath,
      title,
      rawJson,
    };
  }

  const indexedNotes = Object.values(notesBySlug);
  const indexedCanvases = Object.values(canvasesBySlug);

  const assetsByName: Record<string, string> = {};
  for (const relPosixPath of assetFiles) {
    assetsByName[relPosixPath] = relPosixPath;
  }
  for (const relPosixPath of assetFiles) {
    const baseName = path.posix.basename(relPosixPath);
    if (!Object.hasOwn(assetsByName, baseName)) {
      assetsByName[baseName] = relPosixPath;
    }
  }

  const tree = buildFileTree(indexedNotes, indexedCanvases);
  const backlinksBySlug: Record<string, BacklinkItem[]> = {};
  const outgoingLinksBySlug: Record<string, OutgoingLinkItem[]> = {};
  const unlinkedMentionsBySlug: Record<string, UnlinkedMentionItem[]> = {};
  const graphLinks: GraphLink[] = [];

  const preliminaryIndex: VaultIndex = {
    notesBySlug,
    canvasesBySlug,
    tree,
    backlinksBySlug,
    outgoingLinksBySlug,
    unlinkedMentionsBySlug,
    tagTree: [],
    graph: { nodes: [], links: [] },
    assetsByName,
  };

  const degreeMap = new Map<string, number>();
  for (const note of indexedNotes) {
    degreeMap.set(note.slug, 0);
  }

  const sortedNotes = [...indexedNotes].sort((a, b) =>
    a.slug.localeCompare(b.slug)
  );

  for (const sourceNote of sortedNotes) {
    const outgoingTargets = new Set<string>();
    const unresolvedTargets = new Set<string>();
    const outgoingList: OutgoingLinkItem[] = [];
    const extractedLinks = extractWikiLinksFromMarkdown(sourceNote.rawContent);

    for (const { target, lineText } of extractedLinks) {
      const targetBeforeHash = target.split("#")[0].trim();
      if (!targetBeforeHash) {
        continue;
      }

      const { note: targetNote } = resolveWikiLink(target, preliminaryIndex);
      if (!targetNote) {
        const key = targetBeforeHash.toLowerCase();
        if (!unresolvedTargets.has(key)) {
          unresolvedTargets.add(key);
          outgoingList.push({
            rawTarget: targetBeforeHash,
            targetTitle: targetBeforeHash,
            resolved: false,
          });
        }
        continue;
      }

      if (targetNote.slug === sourceNote.slug) {
        continue;
      }

      if (!outgoingTargets.has(targetNote.slug)) {
        outgoingTargets.add(targetNote.slug);
        outgoingList.push({
          rawTarget: targetBeforeHash,
          targetTitle: targetNote.title,
          targetSlug: targetNote.slug,
          resolved: true,
        });

        graphLinks.push({
          source: sourceNote.slug,
          target: targetNote.slug,
        });

        degreeMap.set(
          sourceNote.slug,
          (degreeMap.get(sourceNote.slug) ?? 0) + 1
        );
        degreeMap.set(
          targetNote.slug,
          (degreeMap.get(targetNote.slug) ?? 0) + 1
        );

        if (!Object.hasOwn(backlinksBySlug, targetNote.slug)) {
          backlinksBySlug[targetNote.slug] = [];
        }
        backlinksBySlug[targetNote.slug].push({
          sourceSlug: sourceNote.slug,
          sourceTitle: sourceNote.title,
          excerpt: lineText,
        });
      }
    }

    if (outgoingList.length > 0) {
      outgoingLinksBySlug[sourceNote.slug] = outgoingList;
    }
  }

  // Compute unlinked mentions
  const cleanLinesBySlug = new Map<string, string[]>();
  for (const sourceNote of sortedNotes) {
    cleanLinesBySlug.set(
      sourceNote.slug,
      extractUnlinkedSearchLines(sourceNote.rawContent)
    );
  }

  for (const targetNote of sortedNotes) {
    const candidateTerms = Array.from(
      new Set(
        [targetNote.title, ...targetNote.aliases]
          .map((t) => t.trim())
          .filter((t) => t.length >= 3)
      )
    ).sort((a, b) => b.length - a.length);

    if (candidateTerms.length === 0) {
      continue;
    }

    const termPatterns = candidateTerms.map((term) => ({
      term,
      regex: new RegExp(
        `(^|[^\\p{L}\\p{N}_])(${escapeRegExp(term)})(?=$|[^\\p{L}\\p{N}_])`,
        "iu"
      ),
    }));

    const mentions: UnlinkedMentionItem[] = [];
    for (const sourceNote of sortedNotes) {
      if (sourceNote.slug === targetNote.slug) {
        continue;
      }

      const lines = cleanLinesBySlug.get(sourceNote.slug) ?? [];
      let countForPair = 0;
      for (const line of lines) {
        if (countForPair >= 3) break;
        for (const { regex } of termPatterns) {
          const match = regex.exec(line);
          if (match) {
            mentions.push({
              sourceSlug: sourceNote.slug,
              sourceTitle: sourceNote.title,
              matchedTerm: match[2],
              excerpt: line.trim(),
            });
            countForPair++;
            break;
          }
        }
      }
    }

    if (mentions.length > 0) {
      unlinkedMentionsBySlug[targetNote.slug] = mentions;
    }
  }

  const tagTree = buildTagTree(sortedNotes);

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

  const graph: GraphData = {
    nodes: graphNodes,
    links: graphLinks,
  };

  return {
    notesBySlug,
    canvasesBySlug,
    tree,
    backlinksBySlug,
    outgoingLinksBySlug,
    unlinkedMentionsBySlug,
    tagTree,
    graph,
    assetsByName,
  };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function extractUnlinkedSearchLines(rawContent: string): string[] {
  const withoutComments = stripObsidianComments(rawContent);
  const lines = withoutComments.split(/\r?\n/);
  const cleaned: string[] = [];
  let activeFenceChar: "`" | "~" | null = null;
  let activeFenceLen = 0;

  for (const line of lines) {
    const trimmedStart = line.replace(/^ {0,3}/, "");
    if (activeFenceChar !== null) {
      const fenceMatch = trimmedStart.match(/^(`{3,}|~{3,})\s*$/);
      if (
        fenceMatch &&
        fenceMatch[1][0] === activeFenceChar &&
        fenceMatch[1].length >= activeFenceLen
      ) {
        activeFenceChar = null;
        activeFenceLen = 0;
      }
      continue;
    }

    const openFence = trimmedStart.match(/^(`{3,}|~{3,})(.*)$/);
    if (openFence && !(openFence[1][0] === "`" && openFence[2].includes("`"))) {
      activeFenceChar = openFence[1][0] as "`" | "~";
      activeFenceLen = openFence[1].length;
      continue;
    }

    const sanitized = maskInlineCode(line)
      .replace(/!\[\[[^\]]+\]\]/g, " ")
      .replace(/\[\[[^\]]+\]\]/g, " ")
      .replace(/https?:\/\/[^\s)]+/gi, " ")
      .replace(/\[[^\]]*\]\([^)]*\)/g, " ")
      .trim();

    if (sanitized.length > 0) {
      cleaned.push(sanitized);
    }
  }

  return cleaned;
}

interface MutableTagNode {
  name: string;
  fullTag: string;
  noteSlugs: Set<string>;
  children: Map<string, MutableTagNode>;
}

function finalizeTagNodes(map: Map<string, MutableTagNode>): TagTreeNode[] {
  return Array.from(map.values())
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }))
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

/**
 * Safely looks up a note by slug without hitting Object.prototype properties
 * (e.g. `toString`, `constructor`).
 */
export function getNoteBySlug(
  index: VaultIndex,
  slug: string
): ObsidianNote | null {
  return Object.hasOwn(index.notesBySlug, slug)
    ? index.notesBySlug[slug]
    : null;
}

/**
 * Safely looks up a canvas by slug without hitting Object.prototype properties.
 */
export function getCanvasBySlug(
  index: VaultIndex,
  slug: string
): ObsidianCanvas | null {
  return Object.hasOwn(index.canvasesBySlug, slug)
    ? index.canvasesBySlug[slug]
    : null;
}

/**
 * Resolves a wikilink target ending with `.canvas` against `canvasesBySlug`.
 */
export function resolveCanvasLink(
  rawTarget: string,
  index: VaultIndex
): ObsidianCanvas | null {
  const withoutAlias = rawTarget.split("|")[0].split("#")[0].trim();
  const cleaned = normalizeUnicode(
    safeDecodeURIComponent(withoutAlias).replace(/\\/g, "/").replace(/^\.?\//, "")
  );
  if (!cleaned.toLowerCase().endsWith(".canvas")) {
    return null;
  }
  if (Object.hasOwn(index.canvasesBySlug, cleaned)) {
    return index.canvasesBySlug[cleaned];
  }
  const cleanedLower = cleaned.toLowerCase();
  const matches = Object.values(index.canvasesBySlug).filter(
    (c) =>
      c.slug.toLowerCase() === cleanedLower ||
      path.posix.basename(c.slug).toLowerCase() === cleanedLower
  );
  if (matches.length === 0) return null;
  matches.sort((a, b) => a.slug.localeCompare(b.slug));
  return matches[0];
}

/**
 * Safely looks up backlinks for a note slug without hitting Object.prototype
 * properties.
 */
export function getBacklinksForSlug(
  index: VaultIndex,
  slug: string
): BacklinkItem[] {
  return Object.hasOwn(index.backlinksBySlug, slug)
    ? index.backlinksBySlug[slug]
    : [];
}

/**
 * Safely looks up outgoing links for a note slug without hitting Object.prototype
 * properties.
 */
export function getOutgoingLinksForSlug(
  index: VaultIndex,
  slug: string
): OutgoingLinkItem[] {
  return Object.hasOwn(index.outgoingLinksBySlug, slug)
    ? index.outgoingLinksBySlug[slug]
    : [];
}

/**
 * Safely looks up unlinked mentions for a note slug without hitting
 * Object.prototype properties.
 */
export function getUnlinkedMentionsForSlug(
  index: VaultIndex,
  slug: string
): UnlinkedMentionItem[] {
  return Object.hasOwn(index.unlinkedMentionsBySlug, slug)
    ? index.unlinkedMentionsBySlug[slug]
    : [];
}
