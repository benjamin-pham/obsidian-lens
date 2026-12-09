import path from "node:path";
import rehypeKatex from "rehype-katex";
import rehypePrettyCode from "rehype-pretty-code";
import rehypeStringify from "rehype-stringify";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkObsidianCallout from "remark-obsidian-callout";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import remarkWikiLink from "remark-wiki-link";
import { unified } from "unified";
import type { HeadingItem, ParsedNote, VaultIndex } from "./types";
import { resolveCanvasLink, resolveWikiLink, stripObsidianComments } from "./vault";

import { sanitizeRenderedHtml } from "./sanitize";
export type { HeadingItem, ParsedNote } from "./types";

const MAX_EMBED_DEPTH = 2;

const IMAGE_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".svg",
  ".webp",
  ".avif",
  ".bmp",
  ".ico",
]);

const VIDEO_EXTENSIONS = new Set([".mp4", ".webm"]);
const AUDIO_EXTENSIONS = new Set([".mp3", ".wav", ".ogg"]);

const ASSET_EXTENSIONS = new Set([
  ...IMAGE_EXTENSIONS,
  ...VIDEO_EXTENSIONS,
  ...AUDIO_EXTENSIONS,
  ".pdf",
]);

interface GenericAstNode {
  type: string;
  value?: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  data?: Record<string, unknown>;
  children?: GenericAstNode[];
}

function walkAst(
  node: GenericAstNode,
  visitor: (node: GenericAstNode) => void
): void {
  visitor(node);
  if (Array.isArray(node.children)) {
    for (const child of node.children) {
      walkAst(child, visitor);
    }
  }
}

function extractTextFromHast(node: GenericAstNode): string {
  if (typeof node.value === "string") {
    return node.value;
  }
  if (!Array.isArray(node.children)) {
    return "";
  }
  return node.children.map(extractTextFromHast).join("");
}

function slugifyHeading(text: string): string {
  const normalized = text
    .normalize("NFC")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .trim()
    .replace(/[\s-]+/g, "-");
  return normalized;
}

function encodePathSegments(pathValue: string): string {
  return pathValue
    .split("/")
    .filter((segment) => segment.length > 0)
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function extractHeadingSection(
  rawContent: string,
  targetHeading: string
): string | null {
  const targetSlug = slugifyHeading(targetHeading);
  if (!targetSlug) return null;

  const lines = rawContent.split(/\r?\n/);
  let activeFenceChar: "`" | "~" | null = null;
  let activeFenceLen = 0;
  let startIndex = -1;
  let startLevel = 0;
  let endIndex = lines.length;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].replace(/^ {0,3}/, "");
    if (activeFenceChar !== null) {
      const fenceMatch = trimmed.match(/^(`{3,}|~{3,})\s*$/);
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

    const openFence = trimmed.match(/^(`{3,}|~{3,})(.*)$/);
    if (openFence && !(openFence[1][0] === "`" && openFence[2].includes("`"))) {
      activeFenceChar = openFence[1][0] as "`" | "~";
      activeFenceLen = openFence[1].length;
      continue;
    }

    const headingMatch = trimmed.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (!headingMatch) continue;

    const level = headingMatch[1].length;
    const headingText = headingMatch[2].replace(/\s+\^[a-zA-Z0-9-]+$/, "");

    if (startIndex === -1) {
      if (slugifyHeading(headingText) === targetSlug) {
        startIndex = i;
        startLevel = level;
      }
    } else if (level <= startLevel) {
      endIndex = i;
      break;
    }
  }

  if (startIndex === -1) return null;
  return lines.slice(startIndex, endIndex).join("\n");
}

export function extractBlockById(rawContent: string, rawBlockId: string): string | null {
  const blockId = rawBlockId.replace(/^\^/, "").trim();
  if (!/^[a-zA-Z0-9-]+$/.test(blockId)) return null;

  const lines = rawContent.split(/\r?\n/);
  const suffixRe = new RegExp(`\\s+\\^${escapeRegExp(blockId)}\\s*$`);
  let activeFenceChar: "`" | "~" | null = null;
  let activeFenceLen = 0;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].replace(/^ {0,3}/, "");
    if (activeFenceChar !== null) {
      const fenceMatch = trimmed.match(/^(`{3,}|~{3,})\s*$/);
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

    const openFence = trimmed.match(/^(`{3,}|~{3,})(.*)$/);
    if (openFence && !(openFence[1][0] === "`" && openFence[2].includes("`"))) {
      activeFenceChar = openFence[1][0] as "`" | "~";
      activeFenceLen = openFence[1].length;
      continue;
    }

    if (suffixRe.test(lines[i])) {
      if (/^\s*(?:[-*+]|\d+[.)])\s+/.test(lines[i]) || /^\s*>/.test(lines[i])) {
        return lines[i];
      }
      let start = i;
      while (start > 0 && lines[start - 1].trim() !== "") {
        start--;
      }
      return lines.slice(start, i + 1).join("\n");
    }
  }

  return null;
}

function splitEmbedInner(rawInner: string): {
  rawTarget: string;
  rawAlias?: string;
} {
  const pipeIndex = rawInner.indexOf("|");
  if (pipeIndex === -1) {
    return { rawTarget: rawInner.trim() };
  }
  return {
    rawTarget: rawInner.slice(0, pipeIndex).trim(),
    rawAlias: rawInner.slice(pipeIndex + 1).trim(),
  };
}

function getAssetExtension(rawTarget: string): string {
  const targetWithoutHash = rawTarget.split("#")[0].trim();
  return path.posix.extname(targetWithoutHash).toLowerCase();
}

export function resolveAssetPath(
  rawTarget: string,
  currentSlug: string,
  index: VaultIndex
): string {
  const targetWithoutHash = rawTarget.split("#")[0].trim();
  const cleaned = safeDecodeURIComponent(targetWithoutHash)
    .replace(/\\/g, "/")
    .replace(/^\.?\//, "")
    .normalize("NFC");

  if (Object.hasOwn(index.assetsByName, cleaned)) {
    return index.assetsByName[cleaned];
  }

  const currentFolder = path.posix.dirname(currentSlug);
  if (currentFolder && currentFolder !== ".") {
    const relativeCandidate = path.posix.normalize(
      `${currentFolder}/${cleaned}`
    );
    if (Object.hasOwn(index.assetsByName, relativeCandidate)) {
      return index.assetsByName[relativeCandidate];
    }
  }

  const baseName = path.posix.basename(cleaned);
  if (Object.hasOwn(index.assetsByName, baseName)) {
    return index.assetsByName[baseName];
  }

  const cleanedLower = cleaned.toLowerCase();
  const baseLower = baseName.toLowerCase();
  for (const key of Object.keys(index.assetsByName).sort()) {
    if (key.toLowerCase() === cleanedLower || key.toLowerCase() === baseLower) {
      return index.assetsByName[key];
    }
  }

  return cleaned;
}

function buildEmbedWrapper(
  html: string,
  attrs: Record<string, string>,
  inline: boolean
): string {
  const attrString = Object.entries(attrs)
    .map(([key, val]) => `${key}="${escapeHtml(val)}"`)
    .join(" ");
  const tag = inline ? "span" : "div";
  return `<${tag} ${attrString}>${html}</${tag}>`;
}

async function resolveEmbedReplacement(
  rawInner: string,
  currentSlug: string,
  index: VaultIndex,
  depth: number,
  visited: Set<string>,
  placeholders: Map<string, { blockHtml: string; inlineHtml: string }>,
  tokenPrefix: string
): Promise<string> {
  const { rawTarget, rawAlias } = splitEmbedInner(rawInner);
  const ext = getAssetExtension(rawTarget);

  if (ASSET_EXTENSIONS.has(ext)) {
    const hashIndex = rawTarget.indexOf("#");
    const fragment = hashIndex !== -1 ? rawTarget.slice(hashIndex) : "";
    const resolvedAsset = resolveAssetPath(rawTarget, currentSlug, index);
    const assetUrl = `/api/assets/${encodePathSegments(resolvedAsset)}${fragment}`;
    const isDimensionAlias =
      typeof rawAlias === "string" && /^\d+(x\d+)?$/i.test(rawAlias);
    const altBase =
      rawAlias && !isDimensionAlias
        ? rawAlias
        : path.posix.basename(resolvedAsset);
    const safeAlt = altBase.replace(/[\[\]]/g, "");

    if (IMAGE_EXTENSIONS.has(ext)) {
      const altWithDim = isDimensionAlias ? `${safeAlt}|${rawAlias}` : safeAlt;
      return `![${altWithDim}](${assetUrl})`;
    }

    const token = `${tokenPrefix}ITEM${placeholders.size}END`;
    const escapedUrl = escapeHtml(assetUrl);
    const escapedTitle = escapeHtml(safeAlt);
    let mediaHtml = `<a href="${escapedUrl}">${escapedTitle}</a>`;

    if (ext === ".pdf") {
      mediaHtml = `<div class="obsidian-media-embed obsidian-pdf-embed"><iframe src="${escapedUrl}" title="${escapedTitle}" loading="lazy"></iframe><div class="obsidian-media-caption"><a href="${escapedUrl}" target="_blank" rel="noopener noreferrer">${escapedTitle}</a></div></div>`;
    } else if (VIDEO_EXTENSIONS.has(ext)) {
      mediaHtml = `<div class="obsidian-media-embed"><video controls preload="metadata" src="${escapedUrl}"></video></div>`;
    } else if (AUDIO_EXTENSIONS.has(ext)) {
      mediaHtml = `<div class="obsidian-media-embed"><audio controls preload="metadata" src="${escapedUrl}"></audio></div>`;
    }

    placeholders.set(token, {
      blockHtml: mediaHtml,
      inlineHtml: mediaHtml,
    });
    return token;
  }

  const token = `${tokenPrefix}ITEM${placeholders.size}END`;
  const { note: targetNote, heading } = resolveWikiLink(rawInner, index);

  if (!targetNote) {
    const label = rawAlias || rawTarget;
    const missingText = `Unresolved embed: ${escapeHtml(label)}`;
    placeholders.set(token, {
      blockHtml: buildEmbedWrapper(
        missingText,
        {
          class: "obsidian-embed obsidian-embed-missing",
          "data-unresolved": "true",
        },
        false
      ),
      inlineHtml: buildEmbedWrapper(
        missingText,
        {
          class: "obsidian-embed obsidian-embed-missing",
          "data-unresolved": "true",
        },
        true
      ),
    });
    return token;
  }

  if (visited.has(targetNote.slug)) {
    const cycleText = `Embed cycle detected: ${escapeHtml(targetNote.title)}`;
    placeholders.set(token, {
      blockHtml: buildEmbedWrapper(
        cycleText,
        {
          class: "obsidian-embed obsidian-embed-cycle",
          "data-embed-cycle": "true",
          "data-embed-slug": targetNote.slug,
        },
        false
      ),
      inlineHtml: buildEmbedWrapper(
        cycleText,
        {
          class: "obsidian-embed obsidian-embed-cycle",
          "data-embed-cycle": "true",
          "data-embed-slug": targetNote.slug,
        },
        true
      ),
    });
    return token;
  }

  if (depth >= MAX_EMBED_DEPTH) {
    const depthText = `Embed depth limit (${MAX_EMBED_DEPTH}) reached: ${escapeHtml(targetNote.title)}`;
    placeholders.set(token, {
      blockHtml: buildEmbedWrapper(
        depthText,
        {
          class: "obsidian-embed obsidian-embed-depth-limit",
          "data-embed-depth-limit": "true",
          "data-embed-slug": targetNote.slug,
        },
        false
      ),
      inlineHtml: buildEmbedWrapper(
        depthText,
        {
          class: "obsidian-embed obsidian-embed-depth-limit",
          "data-embed-depth-limit": "true",
          "data-embed-slug": targetNote.slug,
        },
        true
      ),
    });
    return token;
  }

  const nextVisited = new Set(visited);
  nextVisited.add(targetNote.slug);

  let contentToParse = targetNote.rawContent;
  let embedHash = "";
  let headerLabel = targetNote.title;

  if (heading) {
    const isBlockRef = heading.startsWith("^");
    const cleanTargetContent = stripObsidianComments(targetNote.rawContent);
    const sliced = isBlockRef
      ? extractBlockById(cleanTargetContent, heading)
      : extractHeadingSection(cleanTargetContent, heading);

    if (sliced === null) {
      const notFoundText = `Section not found: ${escapeHtml(targetNote.title)}#${escapeHtml(heading)}`;
      placeholders.set(token, {
        blockHtml: buildEmbedWrapper(
          notFoundText,
          {
            class: "obsidian-embed obsidian-embed-missing",
            "data-unresolved": "true",
          },
          false
        ),
        inlineHtml: buildEmbedWrapper(
          notFoundText,
          {
            class: "obsidian-embed obsidian-embed-missing",
            "data-unresolved": "true",
          },
          true
        ),
      });
      return token;
    }

    contentToParse = sliced;
    embedHash = isBlockRef
      ? `#block-${heading.slice(1).trim()}`
      : `#${slugifyHeading(heading)}`;
    headerLabel = isBlockRef
      ? targetNote.title
      : `${targetNote.title} › ${heading}`;
  }

  const childParsed = await parseNoteMarkdown(
    contentToParse,
    targetNote.slug,
    index,
    {
      depth: depth + 1,
      visited: nextVisited,
    }
  );

  const sourceHref = `/notes/${encodePathSegments(targetNote.slug)}${embedHash}`;
  const headerHtml = `<div class="obsidian-embed-header"><a href="${escapeHtml(sourceHref)}">${escapeHtml(headerLabel)}</a></div>`;
  const combinedHtml = `${headerHtml}${childParsed.html}`;

  placeholders.set(token, {
    blockHtml: buildEmbedWrapper(
      combinedHtml,
      {
        class: "obsidian-embed",
        "data-embed-slug": targetNote.slug,
      },
      false
    ),
    inlineHtml: buildEmbedWrapper(
      combinedHtml,
      {
        class: "obsidian-embed",
        "data-embed-slug": targetNote.slug,
      },
      true
    ),
  });

  return token;
}

async function replaceEmbedsInSegment(
  segment: string,
  currentSlug: string,
  index: VaultIndex,
  depth: number,
  visited: Set<string>,
  placeholders: Map<string, { blockHtml: string; inlineHtml: string }>,
  tokenPrefix: string
): Promise<string> {
  const embedPattern = /!\[\[([^\]\r\n]+)\]\]/g;
  let result = "";
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = embedPattern.exec(segment)) !== null) {
    result += segment.slice(lastIndex, match.index);
    const replacement = await resolveEmbedReplacement(
      match[1],
      currentSlug,
      index,
      depth,
      visited,
      placeholders,
      tokenPrefix
    );
    result += replacement;
    lastIndex = match.index + match[0].length;
  }

  result += segment.slice(lastIndex);
  return result;
}

async function preprocessLineOutsideInlineCode(
  line: string,
  currentSlug: string,
  index: VaultIndex,
  depth: number,
  visited: Set<string>,
  placeholders: Map<string, { blockHtml: string; inlineHtml: string }>,
  tokenPrefix: string
): Promise<string> {
  let result = "";
  let cursor = 0;

  while (cursor < line.length) {
    const tickIndex = line.indexOf("`", cursor);
    if (tickIndex === -1) {
      result += await replaceEmbedsInSegment(
        line.slice(cursor),
        currentSlug,
        index,
        depth,
        visited,
        placeholders,
        tokenPrefix
      );
      break;
    }

    if (tickIndex > cursor) {
      result += await replaceEmbedsInSegment(
        line.slice(cursor, tickIndex),
        currentSlug,
        index,
        depth,
        visited,
        placeholders,
        tokenPrefix
      );
    }

    let tickCount = 0;
    while (
      tickIndex + tickCount < line.length &&
      line[tickIndex + tickCount] === "`"
    ) {
      tickCount++;
    }

    const closingDelimiter = "`".repeat(tickCount);
    const closeIndex = line.indexOf(closingDelimiter, tickIndex + tickCount);

    if (closeIndex !== -1) {
      const afterClose = closeIndex + tickCount;
      if (afterClose >= line.length || line[afterClose] !== "`") {
        result += line.slice(tickIndex, afterClose);
        cursor = afterClose;
        continue;
      }
    }

    result += closingDelimiter;
    cursor = tickIndex + tickCount;
  }

  return result;
}

async function preprocessEmbeds(
  rawContent: string,
  currentSlug: string,
  index: VaultIndex,
  depth: number,
  visited: Set<string>
): Promise<{
  markdown: string;
  placeholders: Map<string, { blockHtml: string; inlineHtml: string }>;
}> {
  let tokenPrefix = "OBSIDIANEMBEDTOKEN";
  while (rawContent.includes(tokenPrefix)) {
    tokenPrefix += "X";
  }
  const placeholders = new Map<
    string,
    { blockHtml: string; inlineHtml: string }
  >();

  const lines = rawContent.split(/\r?\n/);
  const processedLines: string[] = [];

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
      processedLines.push(line);
      continue;
    }

    const openFence = trimmedStart.match(/^(`{3,}|~{3,})(.*)$/);
    if (openFence) {
      const fence = openFence[1];
      const infoString = openFence[2];
      if (!(fence[0] === "`" && infoString.includes("`"))) {
        activeFenceChar = fence[0] as "`" | "~";
        activeFenceLen = fence.length;
        processedLines.push(line);
        continue;
      }
    }

    if (!line.includes("![[")) {
      processedLines.push(line);
      continue;
    }

    processedLines.push(
      await preprocessLineOutsideInlineCode(
        line,
        currentSlug,
        index,
        depth,
        visited,
        placeholders,
        tokenPrefix
      )
    );
  }

  return {
    markdown: processedLines.join("\n"),
    placeholders,
  };
}

function remarkEnhanceWikiLinks(index: VaultIndex) {
  return (tree: GenericAstNode) => {
    walkAst(tree, (node) => {
      if (node.type !== "wikiLink") {
        return;
      }

      const rawTarget = (node.value ?? "").trim();
      const data = (node.data ??= {});
      const rawAlias =
        typeof data.alias === "string" ? data.alias.trim() : rawTarget;

      if (rawTarget.startsWith("#")) {
        const headingText = rawTarget.slice(1).trim();
        const headingId = headingText.startsWith("^")
          ? `block-${headingText.slice(1).trim()}`
          : slugifyHeading(headingText);
        const display =
          rawAlias !== rawTarget && rawAlias.length > 0
            ? rawAlias
            : headingText || rawTarget;

        const canvas = resolveCanvasLink(rawTarget, index);
      if (canvas) {
        const href = `/notes/${encodePathSegments(canvas.slug)}`;
        data.alias = display;
        data.permalink = canvas.slug;
        data.exists = true;
        data.hName = "a";
        data.hProperties = { href };
        data.hChildren = [{ type: "text", value: display }];
        return;
      }

      data.alias = display;
        data.exists = true;
        data.hName = "a";
        data.hProperties = {
          href: `#${headingId}`,
        };
        data.hChildren = [{ type: "text", value: display }];
        return;
      }

      const { note, heading } = resolveWikiLink(rawTarget, index);
      const display = rawAlias.length > 0 ? rawAlias : rawTarget;

      if (note) {
        const hash = heading
          ? heading.startsWith("^")
            ? `#block-${heading.slice(1).trim()}`
            : `#${slugifyHeading(heading)}`
          : "";
        const href = `/notes/${encodePathSegments(note.slug)}${hash}`;
        const canvas = resolveCanvasLink(rawTarget, index);
      if (canvas) {
        const href = `/notes/${encodePathSegments(canvas.slug)}`;
        data.alias = display;
        data.permalink = canvas.slug;
        data.exists = true;
        data.hName = "a";
        data.hProperties = { href };
        data.hChildren = [{ type: "text", value: display }];
        return;
      }

      data.alias = display;
        data.permalink = note.slug;
        data.exists = true;
        data.hName = "a";
        data.hProperties = { href };
        data.hChildren = [{ type: "text", value: display }];
        return;
      }

      const canvas = resolveCanvasLink(rawTarget, index);
      if (canvas) {
        const href = `/notes/${encodePathSegments(canvas.slug)}`;
        data.alias = display;
        data.permalink = canvas.slug;
        data.exists = true;
        data.hName = "a";
        data.hProperties = { href };
        data.hChildren = [{ type: "text", value: display }];
        return;
      }

      data.alias = display;
      data.exists = false;
      data.hName = "a";
      data.hProperties = {
        "data-unresolved": "true",
        "aria-disabled": "true",
      };
      data.hChildren = [{ type: "text", value: display }];
    });
  };
}

function rehypeRewriteRelativeImages(currentSlug: string, index: VaultIndex) {
  return (tree: GenericAstNode) => {
    walkAst(tree, (node) => {
      if (
        node.type !== "element" ||
        node.tagName !== "img" ||
        !node.properties
      ) {
        return;
      }

      node.properties["data-zoomable"] = "true";

      if (typeof node.properties.alt === "string") {
        const dimMatch = node.properties.alt.match(/^(.*?)\|(\d+)(?:x(\d+))?$/i);
        if (dimMatch) {
          node.properties.alt = dimMatch[1].trim();
          node.properties.width = dimMatch[2];
          if (dimMatch[3]) {
            node.properties.height = dimMatch[3];
          } else {
            node.properties.style = "max-width: 100%; height: auto;";
          }
        }
      }

      const rawSrc = node.properties.src;
      if (typeof rawSrc !== "string") {
        return;
      }
      const trimmed = rawSrc.trim();
      if (
        trimmed.length === 0 ||
        /^(https?:\/\/|data:|\/api\/assets\/|#)/i.test(trimmed)
      ) {
        return;
      }
      const resolvedAsset = resolveAssetPath(trimmed, currentSlug, index);
      node.properties.src = `/api/assets/${encodePathSegments(resolvedAsset)}`;
    });
  };
}

function rehypeCollapsibleCallouts() {
  return (tree: GenericAstNode) => {
    walkAst(tree, (node) => {
      if (
        node.type !== "element" ||
        !node.properties ||
        node.properties["data-callout"] === undefined
      ) {
        return;
      }
      const expandable = node.properties["data-expandable"];
      if (expandable !== "true" && expandable !== true) {
        return;
      }
      node.tagName = "details";
      const expanded = node.properties["data-expanded"];
      if (expanded === "true" || expanded === true) {
        node.properties.open = true;
      }

      if (Array.isArray(node.children)) {
        for (const child of node.children) {
          if (child.type === "raw" && typeof child.value === "string") {
            const updated = child.value.replace(
              /<div class="callout-title">([\s\S]*?)<\/div>(\s*<div class="callout-content">)/,
              '<summary class="callout-title">$1</summary>$2'
            );
            if (updated !== child.value) {
              child.value = updated;
              break;
            }
          }
          const classes = child.properties?.className;
          if (
            child.type === "element" &&
            Array.isArray(classes) &&
            classes.includes("callout-title")
          ) {
            child.tagName = "summary";
            break;
          }
        }
      }
    });
  };
}

function isMermaidCodeBlock(node: GenericAstNode): boolean {
  if (
    node.type !== "element" ||
    node.tagName !== "pre" ||
    !Array.isArray(node.children) ||
    node.children.length !== 1
  ) {
    return false;
  }
  const codeNode = node.children[0];
  if (codeNode.type !== "element" || codeNode.tagName !== "code") {
    return false;
  }
  const classNames = codeNode.properties?.className;
  return Array.isArray(classNames) && classNames.includes("language-mermaid");
}

function rehypePreserveMermaidBeforePrettyCode() {
  return (tree: GenericAstNode) => {
    walkAst(tree, (node) => {
      if (isMermaidCodeBlock(node)) {
        node.tagName = "div";
        node.properties = {
          ...(node.properties ?? {}),
          "data-mermaid-preserve": "true",
        };
      }
    });
  };
}

function rehypeRestoreMermaidAfterPrettyCode() {
  return (tree: GenericAstNode) => {
    walkAst(tree, (node) => {
      if (
        node.type === "element" &&
        node.tagName === "div" &&
        node.properties?.["data-mermaid-preserve"] === "true"
      ) {
        node.tagName = "pre";
        delete node.properties["data-mermaid-preserve"];
      }
    });
  };
}

function rehypeAttachBlockIds() {
  const blockTags = new Set(["p", "li", "blockquote", "h1", "h2", "h3", "h4", "h5", "h6"]);
  const blockIdRe = /\s+\^([a-zA-Z0-9-]+)\s*$/;

  return (tree: GenericAstNode) => {
    walkAst(tree, (node) => {
      if (
        node.type !== "element" ||
        typeof node.tagName !== "string" ||
        !blockTags.has(node.tagName) ||
        !Array.isArray(node.children) ||
        node.children.length === 0
      ) {
        return;
      }

      let targetTextNode: GenericAstNode | null = null;
      const lastChild = node.children[node.children.length - 1];
      if (lastChild.type === "text" && typeof lastChild.value === "string") {
        targetTextNode = lastChild;
      } else if (
        node.tagName === "li" &&
        lastChild.type === "element" &&
        lastChild.tagName === "p" &&
        Array.isArray(lastChild.children) &&
        lastChild.children.length > 0
      ) {
        const innerLast = lastChild.children[lastChild.children.length - 1];
        if (innerLast.type === "text" && typeof innerLast.value === "string") {
          targetTextNode = innerLast;
        }
      }

      if (!targetTextNode || typeof targetTextNode.value !== "string") {
        return;
      }

      const match = targetTextNode.value.match(blockIdRe);
      if (!match) {
        return;
      }

      const blockId = match[1];
      targetTextNode.value = targetTextNode.value.replace(blockIdRe, "");
      node.properties = {
        ...(node.properties ?? {}),
        id: `block-${blockId}`,
      };
    });
  };
}

function rehypeExtractHeadings(headings: HeadingItem[]) {
  const seenIds = new Map<string, number>();

  return (tree: GenericAstNode) => {
    walkAst(tree, (node) => {
      if (
        node.type !== "element" ||
        typeof node.tagName !== "string" ||
        !/^h[1-6]$/.test(node.tagName)
      ) {
        return;
      }

      const level = Number(node.tagName[1]);
      const text = extractTextFromHast(node).trim();
      const existingId =
        typeof node.properties?.id === "string" && node.properties.id.length > 0
          ? node.properties.id
          : null;
      const baseSlug = slugifyHeading(text) || "heading";
      const seenCount = seenIds.get(baseSlug) ?? 0;
      const generatedId = seenCount === 0 ? baseSlug : `${baseSlug}-${seenCount}`;
      seenIds.set(baseSlug, seenCount + 1);

      const id = existingId ?? generatedId;

      node.properties = {
        ...(node.properties ?? {}),
        id,
      };

      headings.push({ id, text, level });
    });
  };
}

function hasSkippedClass(node: GenericAstNode): boolean {
  const classes = node.properties?.className;
  if (!Array.isArray(classes)) return false;
  return classes.some((cls) => typeof cls === "string" && cls.startsWith("katex"));
}

function transformHastTextNodes(
  node: GenericAstNode,
  skipTags: Set<string>,
  splitText: (text: string) => GenericAstNode[] | null
): void {
  if (
    node.type === "element" &&
    ((typeof node.tagName === "string" && skipTags.has(node.tagName)) ||
      hasSkippedClass(node))
  ) {
    return;
  }
  if (!Array.isArray(node.children)) {
    return;
  }

  const nextChildren: GenericAstNode[] = [];
  for (const child of node.children) {
    if (child.type === "text" && typeof child.value === "string") {
      const replaced = splitText(child.value);
      if (replaced) {
        nextChildren.push(...replaced);
        continue;
      }
    }
    transformHastTextNodes(child, skipTags, splitText);
    nextChildren.push(child);
  }
  node.children = nextChildren;
}

function rehypeObsidianHighlights() {
  const skipTags = new Set(["pre", "code", "script", "style"]);
  const highlightRe = /==([^\n=](?:[^\n]*?[^\n=])?)==/g;

  return (tree: GenericAstNode) => {
    transformHastTextNodes(tree, skipTags, (text) => {
      if (!text.includes("==")) return null;
      highlightRe.lastIndex = 0;
      const nodes: GenericAstNode[] = [];
      let lastIndex = 0;
      let match: RegExpExecArray | null;

      while ((match = highlightRe.exec(text)) !== null) {
        if (match.index > lastIndex) {
          nodes.push({ type: "text", value: text.slice(lastIndex, match.index) });
        }
        nodes.push({
          type: "element",
          tagName: "mark",
          properties: { className: ["obsidian-highlight"] },
          children: [{ type: "text", value: match[1] }],
        });
        lastIndex = match.index + match[0].length;
      }

      if (nodes.length === 0) return null;
      if (lastIndex < text.length) {
        nodes.push({ type: "text", value: text.slice(lastIndex) });
      }
      return nodes;
    });
  };
}

function rehypeObsidianInlineTags() {
  const skipTags = new Set(["pre", "code", "a", "button", "script", "style"]);
  const tagRe = /(^|[\s([{-])#([\p{L}\p{N}_/-]+)/gu;

  return (tree: GenericAstNode) => {
    transformHastTextNodes(tree, skipTags, (text) => {
      if (!text.includes("#")) return null;
      tagRe.lastIndex = 0;
      const nodes: GenericAstNode[] = [];
      let lastIndex = 0;
      let match: RegExpExecArray | null;

      while ((match = tagRe.exec(text)) !== null) {
        const prefix = match[1];
        const rawTag = match[2].replace(/\/+$/, "");
        if (!rawTag || /^\d+$/.test(rawTag) || !/[\p{L}_]/u.test(rawTag)) {
          continue;
        }
        const hashStart = match.index + prefix.length;
        if (hashStart > lastIndex) {
          nodes.push({ type: "text", value: text.slice(lastIndex, hashStart) });
        }
        const normalizedTag = rawTag.normalize("NFC");
        nodes.push({
          type: "element",
          tagName: "button",
          properties: {
            type: "button",
            className: ["obsidian-inline-tag"],
            "data-tag": normalizedTag,
          },
          children: [{ type: "text", value: `#${normalizedTag}` }],
        });
        lastIndex = hashStart + 1 + rawTag.length;
      }

      if (nodes.length === 0) return null;
      if (lastIndex < text.length) {
        nodes.push({ type: "text", value: text.slice(lastIndex) });
      }
      return nodes;
    });
  };
}

export async function parseNoteMarkdown(
  rawContent: string,
  currentSlug: string,
  index: VaultIndex,
  options?: { depth?: number; visited?: Set<string> }
): Promise<ParsedNote> {
  const depth = options?.depth ?? 0;
  const visited = new Set(options?.visited ?? []);
  if (currentSlug) {
    visited.add(currentSlug);
  }

  const contentWithoutComments = stripObsidianComments(rawContent);

  const { markdown, placeholders } = await preprocessEmbeds(
    contentWithoutComments,
    currentSlug,
    index,
    depth,
    visited
  );

  const headings: HeadingItem[] = [];
  const permalinks = [
    ...Object.keys(index.notesBySlug),
    ...Object.keys(index.canvasesBySlug ?? {}),
  ];

  const file = await unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkMath)
    .use(remarkWikiLink, {
      aliasDivider: "|",
      permalinks,
      pageResolver: (name: string) => {
        const { note } = resolveWikiLink(name, index);
        if (note) return [note.slug];
        const canvas = resolveCanvasLink(name, index);
        return canvas ? [canvas.slug] : [name.trim()];
      },
      hrefTemplate: (permalink: string) =>
        `/notes/${encodePathSegments(permalink)}`,
    })
    .use(() => remarkEnhanceWikiLinks(index))
    .use(remarkObsidianCallout)
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(rehypeCollapsibleCallouts)
    .use(() => rehypeRewriteRelativeImages(currentSlug, index))
    .use(rehypeKatex)
    .use(rehypePreserveMermaidBeforePrettyCode)
    .use(rehypePrettyCode, {
      theme: {
        light: "github-light",
        dark: "github-dark",
      },
      keepBackground: false,
    })
    .use(rehypeRestoreMermaidAfterPrettyCode)
    .use(rehypeObsidianHighlights)
    .use(rehypeObsidianInlineTags)
    .use(rehypeAttachBlockIds)
    .use(() => rehypeExtractHeadings(headings))
    .use(rehypeStringify, { allowDangerousHtml: true })
    .process(markdown);

  let html = String(file);

  for (const [token, replacement] of placeholders.entries()) {
    const escapedToken = escapeRegExp(token);
    html = html.replace(
      new RegExp(`<p>\\s*${escapedToken}\\s*</p>`, "g"),
      () => replacement.blockHtml
    );
    html = html.replace(
      new RegExp(escapedToken, "g"),
      () => replacement.inlineHtml
    );
  }

  return {
    html: sanitizeRenderedHtml(html),
    headings,
  };
}
