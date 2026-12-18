import path from "node:path";
import rehypeKatex from "rehype-katex";
import rehypePrettyCode from "rehype-pretty-code";
import rehypeStringify from "rehype-stringify";
import remarkObsidianCallout from "remark-obsidian-callout";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import remarkWikiLink from "remark-wiki-link";
import { unified } from "unified";
import type { HeadingItem, ObsidianNote, ParsedNote, VaultIndex } from "./types";
import { resolveCanvasLink, resolveWikiLink, stripObsidianComments } from "./vault";
import { slugifyHeading } from "./heading-slug";
import { KATEX_OPTIONS, remarkMathBudget } from "./math-budget";
import {
  type ResolvedMarkdownTarget,
  resolveMarkdownTarget,
  tryResolveAssetPath,
} from "./markdown-link-resolver";
import { sanitizeRenderedHtml } from "./sanitize";
import { assetHref, noteHref } from "./url";
import {
  findEmbedSpans,
  getAssetExtension,
  IMAGE_EXTENSIONS,
  markdownSyntaxPlugins,
  splitEmbedInner,
} from "./vault-text";
export type { HeadingItem, ParsedNote } from "./types";
export { slugifyHeading };

const MAX_EMBED_DEPTH = 2;
const MAX_EMBEDS_PER_RENDER = 100;
const MAX_EMBED_BYTES_PER_RENDER = 5 * 1024 * 1024;
const EMBED_LIMIT_HTML =
  '<span class="embed-limit">Embed limit reached</span>';

/**
 * Shared by one top-level render (a note, or every node of one canvas) and
 * every embed it expands (F4).
 * - `embedsLeft` counts note embeds only; asset embeds do not use it.
 * - `bytesLeft` is charged with the HTML each embed inserts (note children
 *   and asset markup).
 * - `memoMeta` records, per memo key, the embeds and HTML bytes the child
 *   consumed when first rendered and the depth/ancestry it was rendered under,
 *   so a memo hit re-charges that cost and is reused only where it would
 *   render identically.
 * - `slices` caches `#heading` / `#^block` slices (including "not found");
 *   every cache miss consumes one embed. `stripped` caches each target's
 *   comment-stripped source by slug.
 * - `limitHits` counts emitted limit notices; once non-zero the budget is
 *   reached and every further embed renders the notice.
 */
export interface EmbedRenderContext {
  tokenPrefix: string;
  embedsLeft: number;
  bytesLeft: number;
  memo: Map<string, Promise<ParsedNote>>;
  memoMeta: Map<string, { embeds: number; bytes: number; scope: string }>;
  slices: Map<string, string | null>;
  stripped: Map<string, string>;
  limitHits: number;
  /**
   * When set (chat render), a note embed past the `embedsLeft` budget renders
   * as a plain `[[link]]` instead of the limit notice. `capLinks` counts them.
   */
  capAsLink?: boolean;
  capLinks?: number;
}

export function createEmbedRenderContext(): EmbedRenderContext {
  return {
    tokenPrefix: "OBSIDIANEMBED" + crypto.randomUUID().replaceAll("-", ""),
    embedsLeft: MAX_EMBEDS_PER_RENDER,
    bytesLeft: MAX_EMBED_BYTES_PER_RENDER,
    memo: new Map(),
    memoMeta: new Map(),
    slices: new Map(),
    stripped: new Map(),
    limitHits: 0,
  };
}

function setEmbedLimit(
  placeholders: Map<string, { blockHtml: string; inlineHtml: string }>,
  token: string,
  ctx: EmbedRenderContext
): string {
  ctx.limitHits += 1;
  placeholders.set(token, {
    blockHtml: EMBED_LIMIT_HTML,
    inlineHtml: EMBED_LIMIT_HTML,
  });
  return token;
}

/** Charges `bytes` of inserted HTML; false once the byte budget is reached. */
function chargeEmbedBytes(ctx: EmbedRenderContext, bytes: number): boolean {
  if (ctx.limitHits > 0 || ctx.bytesLeft <= 0 || bytes > ctx.bytesLeft) {
    return false;
  }
  ctx.bytesLeft -= bytes;
  return true;
}

function embedBudgetReached(ctx: EmbedRenderContext): boolean {
  return ctx.limitHits > 0 || ctx.embedsLeft < 1 || ctx.bytesLeft <= 0;
}

function embedMemoKey(slug: string, ref: string): string {
  return `${slug}\u0000${ref ? `#${ref}` : ""}`;
}

/**
 * Returns the `#heading` / `#^block` slice of a note (null when missing).
 * A cache miss consumes one embed (the caller has checked the budget), so
 * distinct refs are bounded by MAX_EMBEDS_PER_RENDER.
 */
function sliceNoteForRef(
  note: ObsidianNote,
  ref: string,
  ctx: EmbedRenderContext
): { sliced: string | null; charged: boolean } {
  const key = embedMemoKey(note.slug, ref);
  if (ctx.slices.has(key)) {
    return { sliced: ctx.slices.get(key) ?? null, charged: false };
  }
  ctx.embedsLeft -= 1;
  let clean = ctx.stripped.get(note.slug);
  if (clean === undefined) {
    clean = stripObsidianComments(note.rawContent);
    ctx.stripped.set(note.slug, clean);
  }
  const sliced = ref.startsWith("^")
    ? extractBlockById(clean, ref)
    : extractHeadingSection(clean, ref);
  ctx.slices.set(key, sliced);
  return { sliced, charged: true };
}

/**
 * Renders a note (or slice) as a budgeted, memoized child of the current
 * render. `overheadBytes` is the wrapper markup the caller adds around the
 * child HTML. Returns null when the budget cannot cover it.
 */
async function renderBudgetedChild(
  note: ObsidianNote,
  memoKey: string,
  content: string,
  index: VaultIndex,
  childDepth: number,
  childVisited: Set<string>,
  overheadBytes: number,
  alreadyCharged: boolean,
  ctx: EmbedRenderContext
): Promise<ParsedNote | null> {
  const scope = `${childDepth}\u0000${[...childVisited].sort().join("\u0000")}`;
  const cached = ctx.memo.get(memoKey);
  const meta = ctx.memoMeta.get(memoKey);

  if (
    !alreadyCharged &&
    cached &&
    meta &&
    meta.scope === scope &&
    ctx.embedsLeft >= 1 + meta.embeds &&
    meta.bytes + overheadBytes <= ctx.bytesLeft
  ) {
    // Memo hit: charge this embed plus everything the cached child expanded
    // and the full inserted HTML, exactly like a fresh render.
    ctx.embedsLeft -= 1 + meta.embeds;
    ctx.bytesLeft -= meta.bytes + overheadBytes;
    return cached;
  }

  if (!alreadyCharged) {
    ctx.embedsLeft -= 1;
  }
  const embedsBefore = ctx.embedsLeft;
  const bytesBefore = ctx.bytesLeft;
  const limitHitsBefore = ctx.limitHits;
  const capLinksBefore = ctx.capLinks ?? 0;
  const childPromise = parseNoteMarkdown(content, note.slug, index, {
    depth: childDepth,
    visited: childVisited,
    ctx,
  });
  const childParsed = await childPromise;

  // Descendant embeds were charged as they were inserted into the child;
  // charge the remainder of the HTML this child inserts.
  const descendantBytes = bytesBefore - ctx.bytesLeft;
  const ownBytes = Math.max(
    0,
    childParsed.html.length + overheadBytes - descendantBytes
  );
  if (ownBytes > ctx.bytesLeft) {
    return null;
  }
  ctx.bytesLeft -= ownBytes;

  // Only memoize complete renders: a child truncated by the budget must not
  // be replayed where a fresh render could expand further.
  if (
    !cached &&
    ctx.limitHits === limitHitsBefore &&
    (ctx.capLinks ?? 0) === capLinksBefore
  ) {
    ctx.memo.set(memoKey, childPromise);
    ctx.memoMeta.set(memoKey, {
      embeds: embedsBefore - ctx.embedsLeft,
      bytes: bytesBefore - ctx.bytesLeft - overheadBytes,
      scope,
    });
  }
  return childParsed;
}

/**
 * Renders a canvas note file node as an embed of the canvas render: it takes
 * an embed and HTML bytes from the shared budget, shares the memo and slice
 * caches, and returns the limit notice once the budget is reached. A missing
 * subpath falls back to the whole note (canvas behaviour).
 */
export async function renderCanvasNoteNode(
  note: ObsidianNote,
  subpath: string,
  index: VaultIndex,
  ctx: EmbedRenderContext
): Promise<string> {
  if (embedBudgetReached(ctx)) {
    ctx.limitHits += 1;
    return EMBED_LIMIT_HTML;
  }
  const ref = subpath.startsWith("#") ? subpath.slice(1).trim() : "";
  let content = note.rawContent;
  let charged = false;
  if (ref) {
    const slice = sliceNoteForRef(note, ref, ctx);
    charged = slice.charged;
    if (slice.sliced !== null) {
      content = slice.sliced;
    }
  }
  const parsed = await renderBudgetedChild(
    note,
    embedMemoKey(note.slug, ref),
    content,
    index,
    0,
    new Set([note.slug]),
    0,
    charged,
    ctx
  );
  if (!parsed) {
    ctx.limitHits += 1;
    return EMBED_LIMIT_HTML;
  }
  return parsed.html;
}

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
  url?: string;
  title?: string | null;
  identifier?: string;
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

const BLOCK_ID_SUFFIX = /\s\^([A-Za-z0-9-]+)$/;

export function matchTrailingBlockId(
  text: string
): { id: string; before: string } | null {
  const trimmed = text.trimEnd();
  const match = BLOCK_ID_SUFFIX.exec(trimmed);
  if (!match) return null;
  return { id: match[1], before: trimmed.slice(0, match.index).trimEnd() };
}

/**
 * Linear ATX heading parser. Mirrors the former /^(#{1,6})\s+(.+?)\s*#*\s*$/ plus
 * the trailing block-id strip: at least one whitespace must follow the hashes and
 * something must follow it; trailing whitespace and a closing `#` run are removed.
 */
export function parseAtxHeading(line: string): { level: number; text: string } | null {
  let level = 0;
  while (level < line.length && line[level] === "#") level++;
  if (level < 1 || level > 6) return null;
  if (level >= line.length || line[level].trim() !== "") return null;

  // Skip the whitespace run that follows the hashes.
  let start = level + 1;
  while (start < line.length && line[start].trim() === "") start++;

  let text: string;
  if (start >= line.length) {
    // Whitespace only after the hashes: the old regex gave one whitespace char
    // back to the text, so it matched only with 2+ whitespace chars.
    if (start - level < 2) return null;
    text = line[line.length - 1];
  } else {
    const body = line.slice(start);
    let end = body.trimEnd().length;
    while (end > 0 && body[end - 1] === "#") end--;
    while (end > 0 && body[end - 1].trim() === "") end--;
    text = end > 0 ? body.slice(0, end) : body[0];
  }

  const blockId = matchTrailingBlockId(text);
  return { level, text: blockId ? blockId.before : text };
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

    const heading = parseAtxHeading(trimmed);
    if (!heading) continue;

    const { level, text: headingText } = heading;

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

    if (matchTrailingBlockId(lines[i])?.id === blockId) {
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

function resolveCurrentRelPath(
  currentSlug: string,
  index: Pick<VaultIndex, "notesBySlug">
): string {
  return Object.hasOwn(index.notesBySlug, currentSlug)
    ? index.notesBySlug[currentSlug].filePath
    : currentSlug;
}

export function resolveAssetPath(
  rawTarget: string,
  currentSlug: string,
  index: Pick<VaultIndex, "assetsByName">
): string {
  const targetWithoutHash = rawTarget.split("#")[0].trim();
  const fallbackCleaned = safeDecodeURIComponent(targetWithoutHash)
    .replace(/\\/g, "/")
    .replace(/^\.?\//, "")
    .normalize("NFC");

  return tryResolveAssetPath(rawTarget, currentSlug, index) ?? fallbackCleaned;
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
  ctx: EmbedRenderContext
): Promise<string> {
  const { rawTarget, rawAlias } = splitEmbedInner(rawInner);
  const ext = getAssetExtension(rawTarget);

  if (ASSET_EXTENSIONS.has(ext)) {
    const hashIndex = rawTarget.indexOf("#");
    const fragment = hashIndex !== -1 ? rawTarget.slice(hashIndex) : "";
    const currentRelPath = resolveCurrentRelPath(currentSlug, index);
    const resolvedAsset = resolveAssetPath(rawTarget, currentRelPath, index);
    const assetUrl = assetHref(index.vault, resolvedAsset, fragment);
    const isDimensionAlias =
      typeof rawAlias === "string" && /^\d+(x\d+)?$/i.test(rawAlias);
    const altBase =
      rawAlias && !isDimensionAlias
        ? rawAlias
        : path.posix.basename(resolvedAsset);
    const safeAlt = altBase.replace(/[\[\]]/g, "");

    const token = `${ctx.tokenPrefix}ITEM${placeholders.size}END`;

    if (IMAGE_EXTENSIONS.has(ext)) {
      const altWithDim = isDimensionAlias ? `${safeAlt}|${rawAlias}` : safeAlt;
      // Estimate the emitted <img> markup for the byte budget.
      const imgBytes = `<img src="${escapeHtml(assetUrl)}" alt="${escapeHtml(altWithDim)}">`
        .length;
      if (!chargeEmbedBytes(ctx, imgBytes)) {
        return setEmbedLimit(placeholders, token, ctx);
      }
      return `![${altWithDim}](${assetUrl})`;
    }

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

    if (!chargeEmbedBytes(ctx, mediaHtml.length)) {
      return setEmbedLimit(placeholders, token, ctx);
    }
    placeholders.set(token, {
      blockHtml: mediaHtml,
      inlineHtml: mediaHtml,
    });
    return token;
  }

  const token = `${ctx.tokenPrefix}ITEM${placeholders.size}END`;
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

  // Chat render: past the embed cap the embed degrades to an ordinary link.
  if (ctx.capAsLink && ctx.limitHits === 0 && ctx.embedsLeft < 1) {
    ctx.capLinks = (ctx.capLinks ?? 0) + 1;
    return `[[${rawInner}]]`;
  }

  // Budget pre-check before any slicing or rendering work.
  if (embedBudgetReached(ctx)) {
    return setEmbedLimit(placeholders, token, ctx);
  }

  const nextVisited = new Set(visited);
  nextVisited.add(targetNote.slug);

  const memoKey = embedMemoKey(targetNote.slug, heading ?? "");
  let contentToParse = targetNote.rawContent;
  let embedHash = "";
  let headerLabel = targetNote.title;
  let sliceCharged = false;

  if (heading) {
    const isBlockRef = heading.startsWith("^");
    const slice = sliceNoteForRef(targetNote, heading, ctx);
    const sliced = slice.sliced;
    sliceCharged = slice.charged;

    if (sliced === null) {
      const notFoundText = `Section not found: ${escapeHtml(targetNote.title)}#${escapeHtml(heading)}`;
      const notFoundHtml = buildEmbedWrapper(
        notFoundText,
        {
          class: "obsidian-embed obsidian-embed-missing",
          "data-unresolved": "true",
        },
        false
      );
      if (!chargeEmbedBytes(ctx, notFoundHtml.length)) {
        return setEmbedLimit(placeholders, token, ctx);
      }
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

  const sourceHref = noteHref(index.vault, targetNote.slug, embedHash.slice(1));
  const headerHtml = `<div class="obsidian-embed-header"><a href="${escapeHtml(sourceHref)}">${escapeHtml(headerLabel)}</a></div>`;
  const wrapperAttrs = {
    class: "obsidian-embed",
    "data-embed-slug": targetNote.slug,
  };
  const childParsed = await renderBudgetedChild(
    targetNote,
    memoKey,
    contentToParse,
    index,
    depth + 1,
    nextVisited,
    buildEmbedWrapper(headerHtml, wrapperAttrs, false).length,
    sliceCharged,
    ctx
  );
  if (!childParsed) {
    return setEmbedLimit(placeholders, token, ctx);
  }

  const combinedHtml = `${headerHtml}${childParsed.html}`;

  placeholders.set(token, {
    blockHtml: buildEmbedWrapper(combinedHtml, wrapperAttrs, false),
    inlineHtml: buildEmbedWrapper(combinedHtml, wrapperAttrs, true),
  });

  return token;
}

/**
 * Replaces `![[...]]` embeds with placeholders/images before Markdown parsing.
 * Which embeds are replaced is decided by `findEmbedSpans`, shared with the
 * comment stripper so it can mirror this rewrite (see `stripObsidianComments`).
 */
async function preprocessEmbeds(
  rawContent: string,
  currentSlug: string,
  index: VaultIndex,
  depth: number,
  visited: Set<string>,
  ctx: EmbedRenderContext
): Promise<{
  markdown: string;
  placeholders: Map<string, { blockHtml: string; inlineHtml: string }>;
}> {
  const placeholders = new Map<
    string,
    { blockHtml: string; inlineHtml: string }
  >();

  // Same output as the former split(/\r?\n/) ... join("\n").
  const text = rawContent.replace(/\r\n/g, "\n");
  let markdown = "";
  let pos = 0;
  for (const span of findEmbedSpans(text)) {
    markdown += text.slice(pos, span.start);
    markdown += await resolveEmbedReplacement(
      span.inner,
      currentSlug,
      index,
      depth,
      visited,
      placeholders,
      ctx
    );
    pos = span.end;
  }
  markdown += text.slice(pos);

  return { markdown, placeholders };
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
        const href = noteHref(index.vault, canvas.slug);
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
        const href = noteHref(index.vault, note.slug, hash.slice(1));
        const canvas = resolveCanvasLink(rawTarget, index);
      if (canvas) {
        const href = noteHref(index.vault, canvas.slug);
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
        const href = noteHref(index.vault, canvas.slug);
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

function formatHeadingAnchor(heading: string): string {
  return heading.startsWith("^")
    ? `block-${heading.slice(1).trim()}`
    : slugifyHeading(heading);
}

function applyResolvedTargetToLinkNode(
  node: GenericAstNode,
  resolved: Exclude<ResolvedMarkdownTarget, { kind: "external" }>,
  index: VaultIndex
): void {
  if (resolved.kind === "unresolved") {
    // Use a non-link node type so mdast-util-to-hast does not emit an href attribute.
    node.type = "unresolvedMarkdownLink";
    delete node.url;
    const data = (node.data ??= {});
    data.hName = "a";
    data.hProperties = {
      ...(typeof data.hProperties === "object" && data.hProperties !== null
        ? (data.hProperties as Record<string, unknown>)
        : {}),
      "data-unresolved": "true",
      "aria-disabled": "true",
    };
    return;
  }

  switch (resolved.kind) {
    case "hash": {
      node.url = `#${formatHeadingAnchor(resolved.heading)}`;
      break;
    }
    case "note": {
      const hashId = resolved.heading
        ? formatHeadingAnchor(resolved.heading)
        : undefined;
      node.url = noteHref(index.vault, resolved.note.slug, hashId);
      break;
    }
    case "canvas": {
      node.url = noteHref(index.vault, resolved.canvas.slug);
      break;
    }
    case "asset": {
      node.url = assetHref(index.vault, resolved.assetPath, resolved.fragment);
      break;
    }
  }
}

/**
 * Remark plugin that resolves pure Markdown links (`link` and `linkReference`)
 * against the vault index into note, canvas, asset, hash, or unresolved anchors.
 */
export function remarkEnhanceMarkdownLinks(
  currentSlug: string,
  index: VaultIndex
) {
  const currentRelPath = resolveCurrentRelPath(currentSlug, index);

  return (tree: GenericAstNode) => {
    const definitions = new Map<string, GenericAstNode>();
    walkAst(tree, (node) => {
      if (node.type === "definition" && typeof node.identifier === "string") {
        const id = node.identifier.toUpperCase();
        if (!definitions.has(id)) {
          definitions.set(id, node);
        }
      }
    });

    walkAst(tree, (node) => {
      if (node.type === "link") {
        const resolved = resolveMarkdownTarget(
          typeof node.url === "string" ? node.url : "",
          currentRelPath,
          index
        );
        if (resolved.kind === "external") {
          return;
        }
        applyResolvedTargetToLinkNode(node, resolved, index);
        return;
      }

      if (node.type === "linkReference") {
        const def =
          typeof node.identifier === "string"
            ? definitions.get(node.identifier.toUpperCase())
            : undefined;
        if (!def) {
          return;
        }
        const resolved = resolveMarkdownTarget(
          typeof def.url === "string" ? def.url : "",
          currentRelPath,
          index
        );
        if (resolved.kind === "external") {
          return;
        }
        if (resolved.kind !== "unresolved") {
          // Convert resolved reference links to inline links so shared definitions
          // used by imageReference nodes remain untouched.
          node.type = "link";
          if (def.title !== null && def.title !== undefined) {
            node.title = def.title;
          }
        }
        applyResolvedTargetToLinkNode(node, resolved, index);
      }
    });
  };
}

function rehypeRewriteRelativeImages(currentSlug: string, index: VaultIndex) {
  const currentRelPath = resolveCurrentRelPath(currentSlug, index);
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
        /^(https?:\/\/|data:|\/api\/v\/[^/]+\/assets\/|#)/i.test(trimmed)
      ) {
        return;
      }
      const resolvedAsset = resolveAssetPath(trimmed, currentRelPath, index);
      node.properties.src = assetHref(index.vault, resolvedAsset);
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

      const match = matchTrailingBlockId(targetTextNode.value);
      if (!match) {
        return;
      }

      const blockId = match.id;
      targetTextNode.value = match.before;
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
  options?: {
    depth?: number;
    visited?: Set<string>;
    ctx?: EmbedRenderContext;
    /** Cap on expanded note embeds (nested included); the rest become links. */
    maxEmbeds?: number;
  }
): Promise<ParsedNote> {
  const depth = options?.depth ?? 0;
  const ctx = options?.ctx ?? createEmbedRenderContext();
  if (options?.maxEmbeds !== undefined) {
    ctx.embedsLeft = Math.min(ctx.embedsLeft, options.maxEmbeds);
    ctx.capAsLink = true;
  }
  const visited = new Set(options?.visited ?? []);
  if (currentSlug) {
    visited.add(currentSlug);
  }

  const contentWithoutComments = stripObsidianComments(rawContent);

  const { markdown: withEmbeds, placeholders } = await preprocessEmbeds(
    contentWithoutComments,
    currentSlug,
    index,
    depth,
    visited,
    ctx
  );
  // Authoritative HTML guard: strip again on the exact text remark tokenizes.
  // Embed replacement (decoded image alt, budget tokens, the maxEmbeds
  // `[[...]]` fallback) can turn a `%%` that was code into plain text; the
  // first strip only models embeds approximately. The first strip stays so
  // comments never reach embed labels and so excerpt/search/export match.
  // Placeholder tokens are `OBSIDIANEMBED<hex>ITEM<n>END`: no `%` or backtick.
  // Embed masking is OFF here: embeds are never replaced again, so any
  // `![[...]]` still in this text (the fallback turns `!![[n]]` into `![[n]]`)
  // is plain Markdown to the renderer and must be modelled that way.
  const markdown = stripObsidianComments(withEmbeds, { maskEmbeds: false });

  const headings: HeadingItem[] = [];
  const permalinks = [
    ...Object.keys(index.notesBySlug),
    ...Object.keys(index.canvasesBySlug ?? {}),
  ];

  const file = await unified()
    .use(remarkParse)
    .use([...markdownSyntaxPlugins])
    .use(remarkMathBudget)
    .use(remarkWikiLink, {
      aliasDivider: "|",
      permalinks,
      pageResolver: (name: string) => {
        const { note } = resolveWikiLink(name, index);
        if (note) return [note.slug];
        const canvas = resolveCanvasLink(name, index);
        return canvas ? [canvas.slug] : [name.trim()];
      },
      hrefTemplate: (permalink: string) => noteHref(index.vault, permalink),
    })
    .use(() => remarkEnhanceWikiLinks(index))
    .use(() => remarkEnhanceMarkdownLinks(currentSlug, index))
    .use(remarkObsidianCallout)
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(rehypeCollapsibleCallouts)
    .use(() => rehypeRewriteRelativeImages(currentSlug, index))
    .use(rehypeKatex, KATEX_OPTIONS)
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

  if (placeholders.size > 0) {
    // Single pass: inserted child HTML is never rescanned for tokens (F4).
    const tokenPattern = `${escapeRegExp(ctx.tokenPrefix)}ITEM\\d+END`;
    html = html.replace(
      new RegExp(`<p>\\s*(${tokenPattern})\\s*</p>|(${tokenPattern})`, "g"),
      (match: string, blockToken?: string, inlineToken?: string) => {
        if (blockToken) {
          return placeholders.get(blockToken)?.blockHtml ?? match;
        }
        return placeholders.get(inlineToken ?? "")?.inlineHtml ?? match;
      }
    );
  }

  return {
    html: sanitizeRenderedHtml(html),
    headings,
  };
}
