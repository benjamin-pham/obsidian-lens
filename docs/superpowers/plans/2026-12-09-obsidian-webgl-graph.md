# Obsidian WebGL Graph View Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace `react-force-graph-2d` with a WebGL (`pixi.js` v8 + `d3-force` + `d3-zoom`) Obsidian-style Graph View featuring smooth hover focus, elastic dragging, `Ctrl`/`Cmd`+hover page preview, a full 4-section Graph Settings panel persisted separately for Global and Local graphs, and a first-class Global Graph tab in the main workspace.

**Architecture:** Pure domain logic lives in `web/src/lib/obsidian/` (`graph-settings.ts`, `graph-filter.ts`, `graph-forces.ts`) with zero DOM/WebGL dependencies. A standalone client-only `GraphEngine` class (`web/src/components/obsidian/graph-engine.ts`) owns the PixiJS 3-layer scene (`linksLayer`, `nodesLayer`, `labelsLayer`), `d3-force` simulation, `d3-zoom` transform, hit-testing, hover opacity lerp, elastic drag, and timelapse animation without triggering React re-renders per frame. React components (`GraphView`, `GraphSettingsPanel`, `GraphNodePreview`) and `useWorkspaceStore` handle UI controls, persistence, and Global Graph tab routing.

**Tech Stack:** Next.js 16 (App Router), React 19, TypeScript 5, Tailwind CSS 4, Zustand 5 (persist), `pixi.js` v8, `d3-force`, `d3-zoom`, `d3-selection`, Vitest 4 + Testing Library.

**Spec:** [2026-12-09-obsidian-webgl-graph-design.md](file:///mnt/01DD69ADA01592D0/Programing/obsidiandemo/docs/superpowers/specs/2026-12-09-obsidian-webgl-graph-design.md)

## Global Constraints

- Engine stack: `pixi.js` (v8, client-only, `preference: "webgl"` with automatic Canvas fallback), `d3-force`, `d3-zoom`, `d3-selection`; remove `react-force-graph-2d` from `web/package.json`.
- Zero React re-renders inside the 60fps simulation/hover-lerp/zoom-pan loop.
- StrictMode-safe async `app.init(...)` with `destroyed` guard; clean up `simulation.stop()`, `ResizeObserver`, listeners, and `app.destroy()` on unmount; handle `webglcontextlost` with a reload UI.
- Reserved Global Graph tab slug: `GLOBAL_GRAPH_TAB_SLUG = "__graph__"` with `kind: "graph"` and title `"Graph view"`.
- Separate `localStorage` persistence for `globalGraphSettings` and `localGraphSettings` inside `useWorkspaceStore`.
- All Vitest tests live under `web/tests/**/*.test.{ts,tsx}` (component tests declare `// @vitest-environment jsdom`).
- Run commands from `/mnt/01DD69ADA01592D0/Programing/obsidiandemo/web`.

## Review Focus

- Negation-only or quoted Obsidian filter queries (`-path:archive`, `path:"Daily Notes" -#draft`) must filter accurately without returning empty on negation-only queries or throwing on unclosed quotes (pinned in Task 2).
- Corrupted/partial persisted `GraphSettings` (`NaN`, out-of-range numbers, invalid `depth`, missing arrays) must normalize safely to clamped defaults without crashing `GraphEngine` (pinned in Task 1).
- Empty or single-node graphs in `computeFitTransform` must never produce `NaN`/`Infinity` and must clamp scale to `maxFitZoom = 2.0` (pinned in Task 3).
- Closing `__graph__` while active must clear `globalGraphActive` and return `null` (never navigate to `/notes/__graph__`); opening a note via `syncActiveNote` must clear `globalGraphActive` while keeping `__graph__` in `openTabs` (pinned in Task 4).
- `Ctrl`/`Cmd`+Click and `Ctrl`/`Cmd`+Hover on `.canvas` or virtual `#tag` nodes must never call `openSplitNote` or `fetchNotePreview` (pinned in Task 6).

---

### Task 1: Graph Settings Schema, Defaults & Normalization

**Files:**
- Create: `web/src/lib/obsidian/graph-settings.ts`
- Test: `web/tests/lib/obsidian/graph-settings.test.ts`

**Interfaces:**
- Consumes: none.
- Produces:
  - `GraphMode = "global" | "local"`
  - `GraphColorGroup = { id: string; query: string; color: string }`
  - `GraphSettings` (with `filters`, `groups`, `display`, `forces` matching Spec Section 3.1)
  - `GRAPH_GROUP_PRESET_COLORS: readonly string[]`
  - `createDefaultGraphSettings(mode: GraphMode): GraphSettings`
  - `normalizeGraphSettings(raw: unknown, mode: GraphMode): GraphSettings`

- [ ] **Step 1: Write the failing tests in `web/tests/lib/obsidian/graph-settings.test.ts`**

```ts
import { describe, expect, it } from "vitest";
import {
  createDefaultGraphSettings,
  GRAPH_GROUP_PRESET_COLORS,
  normalizeGraphSettings,
} from "@/lib/obsidian/graph-settings";

describe("graph-settings", () => {
  it("returns distinct defaults for global and local modes", () => {
    const globalDefaults = createDefaultGraphSettings("global");
    const localDefaults = createDefaultGraphSettings("local");

    expect(globalDefaults.forces.linkDistance).toBe(120);
    expect(globalDefaults.forces.repelForce).toBe(10);
    expect(globalDefaults.display.textFadeThreshold).toBe(0);
    expect(globalDefaults.filters.showOrphans).toBe(true);
    expect(globalDefaults.filters.showTags).toBe(false);

    expect(localDefaults.forces.linkDistance).toBe(90);
    expect(localDefaults.forces.repelForce).toBe(8);
    expect(localDefaults.display.nodeSize).toBe(1.1);
    expect(localDefaults.display.textFadeThreshold).toBe(-1);
    expect(localDefaults.filters.depth).toBe(1);
    expect(localDefaults.filters.showIncoming).toBe(true);
    expect(localDefaults.filters.showOutgoing).toBe(true);
    expect(GRAPH_GROUP_PRESET_COLORS.length).toBeGreaterThanOrEqual(6);
  });

  it("normalizes corrupted, partial, and out-of-range settings safely", () => {
    const normalized = normalizeGraphSettings(
      {
        filters: { searchQuery: " #dev ", depth: 99, showTags: "yes" },
        groups: [
          { id: "g1", query: "#dev", color: "#ff0000" },
          { id: "", query: "#bad", color: 123 },
          null,
        ],
        display: {
          showArrows: true,
          textFadeThreshold: 99,
          nodeSize: Number.NaN,
          linkThickness: 0,
        },
        forces: {
          centerForce: -5,
          repelForce: 999,
          linkForce: 2,
          linkDistance: 10,
        },
      },
      "local"
    );

    expect(normalized.filters.searchQuery).toBe(" #dev ");
    expect(normalized.filters.depth).toBe(1);
    expect(normalized.filters.showTags).toBe(false);
    expect(normalized.filters.showIncoming).toBe(true);
    expect(normalized.groups).toEqual([{ id: "g1", query: "#dev", color: "#ff0000" }]);
    expect(normalized.display.showArrows).toBe(true);
    expect(normalized.display.textFadeThreshold).toBe(3);
    expect(normalized.display.nodeSize).toBe(1.1);
    expect(normalized.display.linkThickness).toBe(0.5);
    expect(normalized.forces.centerForce).toBe(0);
    expect(normalized.forces.repelForce).toBe(20);
    expect(normalized.forces.linkForce).toBe(1);
    expect(normalized.forces.linkDistance).toBe(30);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/lib/obsidian/graph-settings.test.ts`
Expected: FAIL with module not found `@/lib/obsidian/graph-settings`.

- [ ] **Step 3: Implement `web/src/lib/obsidian/graph-settings.ts`**

Implement `GraphMode`, `GraphColorGroup`, `GraphSettings`, `GRAPH_GROUP_PRESET_COLORS` (8 Obsidian-friendly hex colors), `createDefaultGraphSettings(mode)`, and `normalizeGraphSettings(raw, mode)` with clamping ranges from Spec Section 3.1:
- `depth`: only `1 | 2 | 3`, fallback to mode default
- `textFadeThreshold`: `[-3, 3]`
- `nodeSize`: `[0.5, 3]`
- `linkThickness`: `[0.5, 4]`
- `centerForce`: `[0, 1]`
- `repelForce`: `[0, 20]`
- `linkForce`: `[0, 1]`
- `linkDistance`: `[30, 500]`
- `groups`: keep only items where `id`, `query`, and `color` are strings and `id.length > 0` and `color.length > 0`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/lib/obsidian/graph-settings.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add web/src/lib/obsidian/graph-settings.ts web/tests/lib/obsidian/graph-settings.test.ts
git -c user.name="Antigravity" -c user.email="agent@local" commit -m "feat(graph): add graph settings schema, defaults, and normalization"
```

---

### Task 2: Obsidian Query Parser, Tag Nodes, Local Direction Filters & Color Groups

**Files:**
- Modify: `web/src/lib/obsidian/graph-filter.ts:1-109`
- Modify: `web/tests/lib/obsidian/graph-filter.test.ts:1-71`

**Interfaces:**
- Consumes: `GraphData`, `GraphNode`, `GraphLink` from `@/lib/obsidian/types`; `GraphColorGroup`, `GraphMode`, `GraphSettings` from `@/lib/obsidian/graph-settings`.
- Produces:
  - Keep existing `getLocalGraphWithDepth(graph, currentSlug, depth, options?: { showIncoming?: boolean; showOutgoing?: boolean }): GraphData` and `filterGraphData(graph, options, currentSlug?): GraphData` backwards-compatible.
  - `PreparedGraphNode extends GraphNode { kind: "note" | "canvas" | "tag"; degree: number; groupColor?: string }`
  - `PreparedGraphData = { nodes: PreparedGraphNode[]; links: GraphLink[] }`
  - `matchesGraphQuery(node: GraphNode, query: string): boolean`
  - `prepareGraphData(graph: GraphData, settings: GraphSettings, mode: GraphMode, currentSlug?: string): PreparedGraphData`

- [ ] **Step 1: Add failing tests to `web/tests/lib/obsidian/graph-filter.test.ts`**

Add tests covering:
1. `matchesGraphQuery`: `#tag`, `tag:dev`, `path:projects`, `path:"Daily Notes"`, `file:alpha`, `-` negation (`-path:archive`, `-#draft`), negation-only queries matching non-excluded nodes, and unclosed quotes not throwing.
2. `getLocalGraphWithDepth` with `{ showIncoming: false, showOutgoing: true }` vs `{ showIncoming: true, showOutgoing: false }` vs both `false` (returns only `currentSlug`).
3. `prepareGraphData`:
   - Classifies `.canvas` slugs as `kind: "canvas"`, regular notes as `kind: "note"`.
   - When `showTags: true`, synthesizes virtual `tag:<name>` nodes (`kind: "tag"`, `title: "#<name>"`) linked to matching notes.
   - Computes accurate `degree` per node after filtering and tag synthesis.
   - Applies `groups` in order so first matching non-empty group sets `groupColor`.

- [ ] **Step 2: Run test to verify new tests fail**

Run: `npx vitest run tests/lib/obsidian/graph-filter.test.ts`
Expected: FAIL because `matchesGraphQuery` and `prepareGraphData` are not exported yet.

- [ ] **Step 3: Implement query parser, directional BFS, tag synthesis, degree calculation, and group coloring in `web/src/lib/obsidian/graph-filter.ts`**

- Tokenize queries supporting double-quoted values (`path:"Daily Notes"`) and optional leading `-` negation, tolerating unclosed quotes gracefully.
- Update `getLocalGraphWithDepth` to optionally filter traversal direction (`showIncoming` / `showOutgoing`, both defaulting to `true`).
- Implement `prepareGraphData(graph, settings, mode, currentSlug)`:
  1. If `mode === "local"`, extract local subgraph via `getLocalGraphWithDepth(graph, currentSlug, settings.filters.depth, { showIncoming, showOutgoing })`.
  2. Filter note/canvas nodes using `matchesGraphQuery` + `showOrphans` (always preserving `currentSlug` in local mode).
  3. If `settings.filters.showTags`, synthesize virtual tag nodes (`id: "tag:" + tag`, `slug: ""`, `title: "#" + tag`, `name: "#" + tag`, `tags: [tag]`, `folder: ""`, `kind: "tag"`) and links `{ source: node.id, target: "tag:" + tag }` for all surviving nodes.
  4. Compute `degree` for every node from the final links list.
  5. Assign `groupColor` from the first group in `settings.groups` with non-empty `query.trim()` where `matchesGraphQuery(node, group.query)` is `true`.

- [ ] **Step 4: Run test to verify all tests pass**

Run: `npx vitest run tests/lib/obsidian/graph-filter.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web/src/lib/obsidian/graph-filter.ts web/tests/lib/obsidian/graph-filter.test.ts
git -c user.name="Antigravity" -c user.email="agent@local" commit -m "feat(graph): add Obsidian query parser, tag nodes, direction filters, and color groups"
```

---

### Task 3: Force Mapping, Node Radius, Label Fade & Fit-Transform Math

**Files:**
- Create: `web/src/lib/obsidian/graph-forces.ts`
- Test: `web/tests/lib/obsidian/graph-forces.test.ts`

**Interfaces:**
- Consumes: `GraphSettings` from `@/lib/obsidian/graph-settings`.
- Produces:
  - `ForceParams = { centerStrength: number; chargeStrength: number; linkStrength: number; linkDistance: number }`
  - `computeForceParams(forces: GraphSettings["forces"]): ForceParams`
  - `computeNodeRadius(degree: number, nodeSize: number, isCurrent: boolean): number`
  - `computeLabelAlpha(globalScale: number, textFadeThreshold: number): number`
  - `computeFitTransform(points: Array<{ x: number; y: number }>, width: number, height: number, padding?: number, maxFitZoom?: number): { x: number; y: number; k: number }`

- [ ] **Step 1: Write the failing tests in `web/tests/lib/obsidian/graph-forces.test.ts`**

```ts
import { describe, expect, it } from "vitest";
import {
  computeFitTransform,
  computeForceParams,
  computeLabelAlpha,
  computeNodeRadius,
} from "@/lib/obsidian/graph-forces";

describe("graph-forces", () => {
  it("maps UI force sliders to d3-force parameters", () => {
    const params = computeForceParams({
      centerForce: 0.5,
      repelForce: 10,
      linkForce: 0.5,
      linkDistance: 120,
    });
    expect(params.centerStrength).toBeCloseTo(0.075);
    expect(params.chargeStrength).toBe(-270);
    expect(params.linkStrength).toBeCloseTo(0.4);
    expect(params.linkDistance).toBe(120);
  });

  it("scales node radius by degree, nodeSize, and current state", () => {
    const r0 = computeNodeRadius(0, 1, false);
    const r9 = computeNodeRadius(9, 1, false);
    const rCurrent = computeNodeRadius(0, 1, true);
    expect(r0).toBe(4);
    expect(r9).toBeGreaterThan(r0);
    expect(rCurrent).toBe(5.5);
    expect(computeNodeRadius(0, 2, false)).toBe(8);
  });

  it("interpolates label alpha between 0 and 1 based on scale and textFadeThreshold", () => {
    expect(computeLabelAlpha(0.1, 0)).toBe(0);
    expect(computeLabelAlpha(3.0, 0)).toBe(1);
    expect(computeLabelAlpha(0.7, -2)).toBeGreaterThan(computeLabelAlpha(0.7, 2));
  });

  it("computes safe fit transform for empty, single-node, and multi-node graphs", () => {
    expect(computeFitTransform([], 800, 600)).toEqual({ x: 400, y: 300, k: 1 });

    const single = computeFitTransform([{ x: 50, y: -20 }], 800, 600);
    expect(Number.isFinite(single.k)).toBe(true);
    expect(single.k).toBeLessThanOrEqual(2.0);
    expect(single.x + 50 * single.k).toBeCloseTo(400);
    expect(single.y - 20 * single.k).toBeCloseTo(300);

    const multi = computeFitTransform(
      [
        { x: -200, y: -100 },
        { x: 200, y: 100 },
      ],
      800,
      600,
      40
    );
    expect(multi.k).toBeGreaterThan(0);
    expect(multi.k).toBeLessThanOrEqual(2.0);
    expect(multi.x).toBeCloseTo(400);
    expect(multi.y).toBeCloseTo(300);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/lib/obsidian/graph-forces.test.ts`
Expected: FAIL with module not found.

- [ ] **Step 3: Implement `web/src/lib/obsidian/graph-forces.ts`**

Use the exact formulas from Spec Section 3.3 and Section 6 (`maxFitZoom = 2.0`, default `padding = 48`).

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/lib/obsidian/graph-forces.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add web/src/lib/obsidian/graph-forces.ts web/tests/lib/obsidian/graph-forces.test.ts
git -c user.name="Antigravity" -c user.email="agent@local" commit -m "feat(graph): add pure force mapping, node radius, label fade, and fit transform helpers"
```

---

### Task 4: Workspace Store — Global Graph Tab & Persisted Global/Local Graph Settings

**Files:**
- Modify: `web/src/stores/workspace-store.ts:1-263`
- Modify: `web/tests/stores/workspace-store.test.ts`

**Interfaces:**
- Consumes: `createDefaultGraphSettings`, `normalizeGraphSettings`, `GraphMode`, `GraphSettings` from `@/lib/obsidian/graph-settings`.
- Produces:
  - `GLOBAL_GRAPH_TAB_SLUG = "__graph__"`
  - `WorkspaceTab` extended with `kind?: "note" | "graph"`
  - State fields: `globalGraphActive: boolean`, `globalGraphSettings: GraphSettings`, `localGraphSettings: GraphSettings` (replacing `globalGraphOpen` / `setGlobalGraphOpen`)
  - Actions:
    - `openGlobalGraphTab(): void`
    - `setGlobalGraphActive(active: boolean): void`
    - `updateGraphSettings(mode: GraphMode, updater: (prev: GraphSettings) => GraphSettings): void`
    - `resetGraphSettings(mode: GraphMode): void`

- [ ] **Step 1: Inspect `web/tests/stores/workspace-store.test.ts` and add failing tests**

Add tests verifying:
1. `openGlobalGraphTab()` adds `{ slug: "__graph__", title: "Graph view", kind: "graph" }` to `openTabs` (idempotently) and sets `globalGraphActive: true`.
2. `syncActiveNote("a", "Alpha")` sets `globalGraphActive: false` while keeping `__graph__` in `openTabs`.
3. `goBack()` / `goForward()` set `globalGraphActive: false`.
4. `closeTab("__graph__", "a")` removes `__graph__`, sets `globalGraphActive: false`, and returns `null`.
5. `updateGraphSettings("global", ...)` and `updateGraphSettings("local", ...)` update independently, and `resetGraphSettings(mode)` restores only that mode's defaults.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/stores/workspace-store.test.ts`
Expected: FAIL because `GLOBAL_GRAPH_TAB_SLUG`, `openGlobalGraphTab`, and graph settings actions do not exist yet.

- [ ] **Step 3: Update `web/src/stores/workspace-store.ts`**

- Export `GLOBAL_GRAPH_TAB_SLUG = "__graph__"`.
- Replace `globalGraphOpen`/`setGlobalGraphOpen` with `globalGraphActive`, `openGlobalGraphTab`, `setGlobalGraphActive`.
- Add `globalGraphSettings` and `localGraphSettings` initialized with `createDefaultGraphSettings(...)`, persisted in `partialize`, and normalized on hydrate via `merge` option of Zustand `persist` using `normalizeGraphSettings`.
- Ensure `closeTab` handles `slug === GLOBAL_GRAPH_TAB_SLUG` by removing it, setting `globalGraphActive: false`, and returning `null`.
- Ensure `syncActiveNote`, `goBack`, `goForward` set `globalGraphActive: false`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/stores/workspace-store.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web/src/stores/workspace-store.ts web/tests/stores/workspace-store.test.ts
git -c user.name="Antigravity" -c user.email="agent@local" commit -m "feat(store): add Global Graph tab state and persisted global/local graph settings"
```

---

### Task 5: Dependencies & WebGL `GraphEngine` (`pixi.js` + `d3-force` + `d3-zoom`)

**Files:**
- Modify: `web/package.json` (and `web/package-lock.json`)
- Create: `web/src/components/obsidian/graph-engine.ts`
- Test: `web/tests/components/obsidian/graph-engine.test.ts`

**Interfaces:**
- Consumes: `PreparedGraphData`, `PreparedGraphNode` from `@/lib/obsidian/graph-filter`; `GraphSettings` from `@/lib/obsidian/graph-settings`; `computeForceParams`, `computeNodeRadius`, `computeLabelAlpha`, `computeFitTransform` from `@/lib/obsidian/graph-forces`.
- Produces:
  - `GraphThemePalette` (`node`, `tagNode`, `activeNode`, `hoverNode`, `link`, `hoverLink`, `label`, `background`)
  - `GraphClickModifiers = { ctrlOrMeta: boolean; middleButton: boolean }`
  - `GraphEngineCallbacks = { onHoverNode?: (node: PreparedGraphNode | null, screenPos: { x: number; y: number } | null) => void; onClickNode?: (node: PreparedGraphNode, mods: GraphClickModifiers) => void; onAnimateStateChange?: (animating: boolean) => void; onContextLost?: () => void }`
  - `class GraphEngine` with methods:
    - `init(): Promise<void>`
    - `resize(width: number, height: number): void`
    - `setData(data: PreparedGraphData, currentSlug?: string): void`
    - `setDisplay(display: GraphSettings["display"]): void`
    - `setForces(forces: GraphSettings["forces"]): void`
    - `setTheme(isDark: boolean): void`
    - `zoomToFit(durationMs?: number): void`
    - `zoomBy(factor: number, durationMs?: number): void`
    - `toggleAnimate(): void`
    - `stopAnimate(): void`
    - `destroy(): void`
  - Pure exported helper `computeAnimationOrder(nodes: PreparedGraphNode[], links: GraphLink[]): string[]` (for deterministic timelapse ordering & unit testing).

- [ ] **Step 1: Swap packages in `web/`**

Run:
```bash
npm uninstall react-force-graph-2d && npm install pixi.js d3-force d3-zoom d3-selection && npm install -D @types/d3-force @types/d3-zoom @types/d3-selection
```
Expected: installs cleanly with exit code 0.

- [ ] **Step 2: Write failing unit tests in `web/tests/components/obsidian/graph-engine.test.ts`**

Test `computeAnimationOrder` (starts from highest-degree hub, expands along neighbors, includes disconnected orphans at end without duplicates) and test `GraphEngine` StrictMode safety (`destroy()` called before `init()` resolves does not throw or leak canvas).

- [ ] **Step 3: Run test to verify it fails**

Run: `npx vitest run tests/components/obsidian/graph-engine.test.ts`
Expected: FAIL with module not found.

- [ ] **Step 4: Implement `web/src/components/obsidian/graph-engine.ts`**

Key implementation details:
- Dynamically `await import("pixi.js")` inside `init()` so SSR never evaluates WebGL APIs; check `if (this.destroyed)` immediately after `await app.init(...)` and destroy cleanly if already unmounted.
- Scene graph: `viewportContainer` containing `linksGraphics` (layer 0), `nodesContainer` (layer 1), `labelsContainer` (layer 2).
- `d3.forceSimulation` with `forceX(0)`, `forceY(0)`, `forceManyBody()`, and `forceLink().id((d) => d.id)`. Preserve existing `(x, y)` positions when `setData` updates filtered subsets so nodes don't jump randomly.
- `d3.zoom()` attached to `app.canvas`, with `.filter(...)` returning `false` on `pointerdown`/`mousedown` that hits a node (so node drag doesn't pan the canvas). Double-click on empty background triggers `zoomToFit(300)`.
- Node pointer handling: hit-test in graph coordinates using `radius + 4 / k`; track `startScreenPos` and `5px` threshold to distinguish click vs elastic drag (`fx`/`fy` + `alphaTarget(0.3).restart()`, release on `pointerup`). Support middle-click (`event.button === 1`) as `middleButton: true`.
- Ticker loop (60fps): lerp `currentAlpha` toward `targetAlpha` (`1` vs `0.15` when hovering), redraw `linksGraphics` (including crisp directional arrowheads at target node circumference when `showArrows === true`), update node circle graphics/scale/alpha, and update label visibility/alpha/screen-stable scale via `computeLabelAlpha`.
- `toggleAnimate()` / `stopAnimate()`: reveals nodes in `computeAnimationOrder` over ~4.5s, updating `onAnimateStateChange`.
- Listen for `webglcontextlost` on `app.canvas`, call `event.preventDefault()`, and invoke `onContextLost?.()`.

- [ ] **Step 5: Run test to verify it passes**

Run: `npx vitest run tests/components/obsidian/graph-engine.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add web/package.json web/package-lock.json web/src/components/obsidian/graph-engine.ts web/tests/components/obsidian/graph-engine.test.ts
git -c user.name="Antigravity" -c user.email="agent@local" commit -m "feat(graph): implement PixiJS WebGL + d3-force + d3-zoom GraphEngine"
```

---

### Task 6: `GraphSettingsPanel`, `GraphNodePreview`, and `GraphView` UI

**Files:**
- Create: `web/src/components/obsidian/graph-settings-panel.tsx`
- Create: `web/src/components/obsidian/graph-node-preview.tsx`
- Modify: `web/src/components/obsidian/graph-view.tsx:1-247`
- Test: `web/tests/components/obsidian/graph-settings-panel.test.tsx`
- Test: `web/tests/components/obsidian/graph-view.test.tsx`

**Interfaces:**
- Consumes: `GraphEngine`, `GraphSettings`, `GRAPH_GROUP_PRESET_COLORS`, `prepareGraphData`, `fetchNotePreview`, `useWorkspaceStore`.
- Produces:
  - `GraphSettingsPanelProps = { mode: GraphMode; settings: GraphSettings; animating: boolean; onChange: (updater: (prev: GraphSettings) => GraphSettings) => void; onReset: () => void; onToggleAnimate: () => void; onClose: () => void }`
  - `GraphNodePreviewProps = { slug: string; anchor: { x: number; y: number }; onClose: () => void; onNavigate: (slug: string) => void }`
  - `GraphViewProps = { graph: GraphData; mode?: GraphMode; currentSlug?: string; onNodeClick?: () => void }`

- [ ] **Step 1: Write failing component tests**

- `web/tests/components/obsidian/graph-settings-panel.test.tsx` (`// @vitest-environment jsdom`):
  - Renders 4 collapsible sections (`Filters`, `Groups`, `Display`, `Forces`).
  - Typing in filter input updates `settings.filters.searchQuery`; toggling `Show tags` / `Show orphans` updates booleans.
  - Local mode shows `Depth (1/2/3)`, `Incoming links`, `Outgoing links`; Global mode hides them.
  - Clicking `New group` adds a color group; editing query and deleting group invoke `onChange`.
  - Clicking `Reset` invokes `onReset`; clicking `Animate` invokes `onToggleAnimate`.
- `web/tests/components/obsidian/graph-view.test.tsx` (`// @vitest-environment jsdom`):
  - Mocks `GraphEngine` and captures callbacks.
  - Clicking a regular note node navigates via `router.push` and clears `globalGraphActive`.
  - `Ctrl`/`Cmd`+Click on a note node calls `openSplitNote(slug)` without closing Global Graph.
  - `Ctrl`/`Cmd`+Click on a `.canvas` node navigates normally and does NOT call `openSplitNote`.
  - Clicking a virtual `tag` node calls `openSearchWithQuery("#dev")` and does NOT call `router.push` or `openSplitNote`.
  - When filters yield 0 nodes, displays `"No graph nodes match your filters"` and `"Reset filters"` button.
  - Clicking `Zoom to fit` calls `engine.zoomToFit()`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/components/obsidian/graph-settings-panel.test.tsx tests/components/obsidian/graph-view.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement `graph-settings-panel.tsx`, `graph-node-preview.tsx`, and rewrite `graph-view.tsx`**

- `graph-settings-panel.tsx`: Floating Obsidian-style panel (`w-72 max-h-[calc(100%-3rem)] overflow-y-auto`) with 4 `Collapsible` sections (`Filters`, `Groups`, `Display`, `Forces`), preset color swatches + `<input type="color">` per group, range sliders with numeric readouts, `Animate` / `Stop` button, and header `Reset` button.
- `graph-node-preview.tsx`: Portal popover positioned relative to `anchor` (clamped inside viewport), fetches via `fetchNotePreview(slug)` after `250ms` delay, renders title + rendered HTML snippet, keeps open while pointer is inside popover, closes on `Esc`.
- `graph-view.tsx`:
  - Reads `globalGraphSettings` / `localGraphSettings` + `updateGraphSettings` / `resetGraphSettings` from `useWorkspaceStore`.
  - Computes `preparedData = useMemo(() => prepareGraphData(graph, settings, mode, currentSlug), ...)`.
  - Mounts `GraphEngine` in a `div` container with `ResizeObserver`, syncs `setData`, `setDisplay`, `setForces`, `setTheme`.
  - Tracks `Control`/`Meta` modifier state via `keydown`/`keyup`/`blur` to show `GraphNodePreview` only when `hoveredNode?.kind === "note"` and `ctrlOrMetaPressed`.
  - Top-right controls: `Zoom to fit`, `Zoom in`, `Zoom out`, `Graph settings` toggle.
  - Handles empty filter state (`"No graph nodes match your filters"` + `"Reset filters"`) and WebGL context lost state (`"Reload graph"`).

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/components/obsidian/graph-settings-panel.test.tsx tests/components/obsidian/graph-view.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web/src/components/obsidian/graph-settings-panel.tsx web/src/components/obsidian/graph-node-preview.tsx web/src/components/obsidian/graph-view.tsx web/tests/components/obsidian/graph-settings-panel.test.tsx web/tests/components/obsidian/graph-view.test.tsx
git -c user.name="Antigravity" -c user.email="agent@local" commit -m "feat(ui): build WebGL GraphView, GraphSettingsPanel, and Ctrl+Hover GraphNodePreview"
```

---

### Task 7: Integrate Global Graph Tab into `TabBar`, `Ribbon`, `MobileHeader`, and `WorkspaceShell`

**Files:**
- Modify: `web/src/components/layout/tab-bar.tsx:1-223`
- Modify: `web/src/components/layout/ribbon.tsx:1-142`
- Modify: `web/src/components/layout/mobile-header.tsx:1-74`
- Modify: `web/src/components/layout/workspace-shell.tsx:1-312`
- Modify: `web/tests/components/layout/tab-bar.test.tsx`
- Modify: `web/tests/components/layout/workspace-shell-mobile.test.tsx`

**Interfaces:**
- Consumes: `GLOBAL_GRAPH_TAB_SLUG`, `globalGraphActive`, `openGlobalGraphTab`, `setGlobalGraphActive` from `@/stores/workspace-store`; `GraphView` from `@/components/obsidian/graph-view`.
- Produces: Global Graph rendered as a first-class tab in `TabBar` & main pane of `WorkspaceShell`, accessible via Ribbon button, `Ctrl`/`Cmd + G`, and MobileHeader button.

- [ ] **Step 1: Add failing layout tests**

- In `web/tests/components/layout/tab-bar.test.tsx`:
  - Renders the `__graph__` tab (`"Graph view"`) even though `"__graph__"` is not in `notes` (`validSlugs`).
  - Clicking the `__graph__` tab sets `globalGraphActive: true` without pushing `/notes/__graph__`.
  - Clicking a regular note tab sets `globalGraphActive: false`.
  - Closing the `__graph__` tab removes it and sets `globalGraphActive: false`.
- In `web/tests/components/layout/workspace-shell-mobile.test.tsx`:
  - MobileHeader includes an `"Open graph view"` button that activates Global Graph with a `"Back to note"` button.

- [ ] **Step 2: Run tests to verify new tests fail**

Run: `npx vitest run tests/components/layout/tab-bar.test.tsx tests/components/layout/workspace-shell-mobile.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Wire Global Graph Tab across `tab-bar.tsx`, `ribbon.tsx`, `mobile-header.tsx`, and `workspace-shell.tsx`**

- `tab-bar.tsx`:
  - Allow `t.slug === GLOBAL_GRAPH_TAB_SLUG` through the `validSlugs` filter.
  - Render `t.slug === GLOBAL_GRAPH_TAB_SLUG` as a button (not a `<Link href="/notes/__graph__">`) with `GitFork` icon, active state when `globalGraphActive === true`, and click handler `setGlobalGraphActive(true)`.
  - For regular note tabs, mark active only when `!globalGraphActive && tab.slug === currentSlug`, and on click call `setGlobalGraphActive(false)`.
- `ribbon.tsx`:
  - Wire `GitFork` button to `openGlobalGraphTab()`, show active highlight when `mounted && globalGraphActive`, tooltip `"Open global graph (Ctrl/Cmd + G)"`.
- `mobile-header.tsx`:
  - Add compact `GitFork` icon button (`aria-label="Open graph view"`) calling `openGlobalGraphTab()`.
- `workspace-shell.tsx`:
  - Remove the old `<Dialog open={globalGraphOpen} ...>` Global Graph modal.
  - Add global `Ctrl`/`Cmd + G` keyboard shortcut (ignored when focus is inside `input`/`textarea`/`contentEditable`) calling `openGlobalGraphTab()`.
  - In the primary workspace pane: when `mounted && globalGraphActive`, render `<GraphView mode="global" currentSlug={currentNote.slug} />` filling the pane (plus a mobile-only top bar with `"Graph view"` and `"Back to note"` button calling `setGlobalGraphActive(false)`). Keep `SplitPane` rendering alongside it when `splitNoteSlug` is open!

- [ ] **Step 4: Run full test suite and production build**

Run:
```bash
npm test && npm run build
```
Expected: All Vitest tests PASS and Next.js production build succeeds with 0 TypeScript/ESLint errors.

- [ ] **Step 5: Commit**

```bash
git add web/src/components/layout/tab-bar.tsx web/src/components/layout/ribbon.tsx web/src/components/layout/mobile-header.tsx web/src/components/layout/workspace-shell.tsx web/tests/components/layout/tab-bar.test.tsx web/tests/components/layout/workspace-shell-mobile.test.tsx
git -c user.name="Antigravity" -c user.email="agent@local" commit -m "feat(workspace): integrate Global Graph as a first-class workspace tab"
```
