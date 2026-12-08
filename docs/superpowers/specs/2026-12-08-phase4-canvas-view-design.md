# Thiết kế Giai đoạn 4: Obsidian Canvas View (`.canvas`)

**Ngày:** 2026-12-08  
**Trạng thái:** Chờ người dùng rà soát spec trước khi lập implementation plan  
**Lộ trình tổng thể:** Giai đoạn 4 / 4 — hoàn tất lộ trình tính năng view giống Obsidian (Giai đoạn 1: Reading UX & Cú pháp [Đã xong] → Giai đoạn 2: Discovery, Search & Sidebars [Đã xong] → Giai đoạn 3: Multi-tab Bar & Split View [Đã xong] → **Giai đoạn 4: Canvas View `.canvas`**).

---

## 1. Mục tiêu, Nguyên tắc & Phạm vi

### Mục tiêu
Hỗ trợ đọc các tệp Obsidian Canvas (`.canvas` theo chuẩn **JSON Canvas 1.0**) trong `brainspace/` với đầy đủ trải nghiệm trực quan:
- Hiển thị tất cả 4 loại node (`text`, `file`, `link`, `group`) đúng hệ tọa độ pixel `(x, y, width, height)` và màu preset Obsidian (`"1"`–`"6"`) hoặc mã hex.
- Render cạnh nối Cubic Bezier có đầu mũi tên (`fromEnd` / `toEnd`), màu sắc và nhãn (`label`).
- Hỗ trợ **Pan** (kéo), **Zoom** (lăn chuột quanh con trỏ hoặc nút `+/-`), **Fit to view**, và nền chấm dot-grid đồng bộ Light/Dark mode.
- Tích hợp liền mạch với `FileExplorer`, `QuickSwitcher`, `TabBar`, `Bookmarks`, và `[[Board.canvas]]` wikilinks.

### Nguyên tắc bắt buộc
- **Zero Heavy Dependencies (Custom HTML + SVG Engine):** Không cài thêm `@xyflow/react`; toàn bộ hình học (Bezier, anchor, bounding box, fit-to-view) là pure functions dễ unit test.
- **Server-side Parsing & Security:** Parse JSON Canvas và render Markdown HTML trên server; chặn URL nguy hiểm (`javascript:`, `data:`) trong thẻ `link`; không lộ note `draft: true` trong thẻ `file`; xử lý JSON hỏng an toàn không làm crash trang.
- **Không xung đột slug:** Giữ đuôi `.canvas` trong `slug` của file Canvas (VD: `Architecture.canvas`) để có thể tồn tại song song với `Architecture.md` trong cùng thư mục.

### Ngoài phạm vi Giai đoạn 4
- Chỉnh sửa, kéo thả thay đổi vị trí node, vẽ cạnh mới hay lưu lại file `.canvas` (ứng dụng là read-only viewer).
- Nhúng `<iframe>` trực tiếp cho trang web bên ngoài trong thẻ `link` (tránh lỗi `X-Frame-Options`/CSP).

---

## 2. Mở rộng Vault Indexer & Kiểu dữ liệu (`src/lib/obsidian/`)

### 2.1. Kiểu dữ liệu (`src/lib/obsidian/types.ts`)
```ts
export type CanvasSide = "top" | "right" | "bottom" | "left";
export type CanvasEnd = "none" | "arrow";

export interface ObsidianCanvas {
  slug: string;       // Giữ đuôi .canvas (VD: "Projects/Flow.canvas")
  filePath: string;   // Đường dẫn tương đối từ brainspace/
  title: string;      // Tên hiển thị bỏ đuôi .canvas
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
```
- `TreeNode`: bổ sung `kind?: "note" | "canvas"`.
- `NoteSummary`: bổ sung `kind?: "note" | "canvas"`.
- `VaultIndex`: bổ sung `canvasesBySlug: Record<string, ObsidianCanvas>`.

### 2.2. Quét `.canvas` & Wikilink (`src/lib/obsidian/vault.ts`)
- `scanVaultDirectory`: thu thập riêng các tệp có đuôi `.canvas` (bỏ qua tệp/thư mục bắt đầu bằng `.`).
- Xây `canvasesBySlug` với `slug = relPosixPath` (đã NFC-normalize, giữ đuôi `.canvas`) và `title = basename` bỏ `.canvas`.
- `buildFileTree`: thêm các nút file từ `canvases` với `type: "file"`, `kind: "canvas"`, `name: canvas.title`, `slug: canvas.slug` vào đúng cây thư mục.
- Export `getCanvasBySlug(index, slug)` dùng `Object.hasOwn`.
- `resolveWikiLink` & `parser.ts`: khi target kết thúc bằng `.canvas` (VD: `[[Flow.canvas]]` hoặc `[[Projects/Flow.canvas|Sơ đồ]]`), nếu khớp trong `canvasesBySlug` (theo đường dẫn đầy đủ hoặc basename duy nhất) thì trả về link hợp lệ tới `/notes/<encoded-canvas-slug>`.

---

## 3. Server-side JSON Canvas Parser & Geometry Engine

### 3.1. Geometry & Color Engine (`web/src/lib/obsidian/canvas-geometry.ts`)
- **`resolveCanvasColor(color?: string): { border: string; background: string; stroke: string } | null`:**
  - Preset Obsidian `"1"`–`"6"`:
    - `"1"` (Red), `"2"` (Orange), `"3"` (Yellow), `"4"` (Green), `"5"` (Cyan), `"6"` (Purple) — trả màu CSS hợp lệ (hỗ trợ Light/Dark tốt).
  - Hex `#rgb` hoặc `#rrggbb`: kiểm tra regex `^#([0-9a-f]{3}|[0-9a-f]{6})$` (case-insensitive), trả về viền + nền mờ (alpha ~0.12) + stroke.
  - Giá trị khác hoặc rỗng → `null` (dùng màu mặc định của theme).
- **`computeEdgeGeometry(edge, nodeMap)`:**
  - Tìm `from` và `to` trong `nodeMap`; nếu thiếu 1 trong 2 → trả `null`.
  - Xác định `fromSide` & `toSide`: nếu không khai báo sẵn, tự chọn dựa trên hiệu tâm `(dx, dy)` (nếu `|dx| >= |dy|` chọn `right`/`left`, ngược lại chọn `bottom`/`top`).
  - Tính tọa độ điểm neo `(x1, y1)` và `(x2, y2)`, độ cong `offset = Math.max(40, Math.min(200, distance * 0.35))`, chuỗi SVG path `M x1 y1 C cx1 cy1, cx2 cy2, x2 y2`, và điểm giữa đường cong Bezier tại `t = 0.5` `(midX, midY)` để đặt nhãn `label`.
- **`computeFitTransform(bounds, viewportWidth, viewportHeight, padding = 48)`:**
  - Nếu `bounds === null` hoặc viewport `<= 0` → trả `{ tx: 0, ty: 0, scale: 1 }`.
  - Tính `scale = clamp(min((vw - 2*p)/bw, (vh - 2*p)/bh), 0.15, 1.5)` và `(tx, ty)` căn giữa `bounds` vào giữa viewport.

### 3.2. JSON Canvas Parser (`web/src/lib/obsidian/canvas.ts`)
- **`parseCanvasFile(canvas: ObsidianCanvas, index: VaultIndex): Promise<ParsedCanvas>`:**
  - `JSON.parse(canvas.rawJson)` trong `try/catch`; nếu lỗi trả `{ nodes: [], edges: [], bounds: null, invalidJson: true }`.
  - Lọc và chuẩn hóa từng node (phải có `id` string, `type` thuộc 4 loại, `x/y/width/height` số hữu hạn và `width > 0, height > 0`):
    - **`text`:** gọi `parseNoteMarkdown(text, "", index)` để lấy `html`.
    - **`file`:**
      - Nếu `.md`: tìm note qua `resolveWikiLink(subpath ? file + subpath : file, index)`. Nếu có note (đã tự động loại `draft: true` khỏi index):
        - Nếu có `subpath` (`#Heading` hoặc `#^block-id`), trích xuất đúng section/block (tái sử dụng helper trích xuất từ `parser.ts`) trước khi gọi `parseNoteMarkdown`; ngược lại parse toàn bài.
        - Gắn `fileKind: "note"`, `noteSlug: note.slug`, `noteTitle: note.title`, `html`.
      - Nếu là ảnh (`.png`, `.jpg`, `.jpeg`, `.gif`, `.svg`, `.webp`, `.avif`, `.bmp`, `.ico`), `.pdf`, video (`.mp4`, `.webm`), audio (`.mp3`, `.wav`, `.ogg`): phân giải đường dẫn qua `index.assetsByName`, gắn `assetUrl = "/api/assets/" + encoded + (pdfSubpath)` và `fileKind`.
    - **`link`:** chỉ giữ `url` nếu khớp `^https?:\/\/` (case-insensitive).
    - **`group`:** giữ `label`, `background` (nếu là asset trong vault → `/api/assets/...`), `backgroundStyle`.
  - Sắp xếp: mọi node `group` đặt trước các node khác (giữ thứ tự tương đối trong từng nhóm) để `group` luôn ở lớp nền phía sau.
  - Chuẩn hóa `edges`: chỉ giữ cạnh có `fromNode` và `toNode` tồn tại trong tập node hợp lệ; mặc định `fromEnd = "none"`, `toEnd = "arrow"`.
  - Tính `bounds` bao quanh toàn bộ `nodes`.

---

## 4. `CanvasViewer` & Tích hợp Workspace

### 4.1. `CanvasViewer` (`web/src/components/obsidian/canvas-viewer.tsx`)
- **Viewport & Pan/Zoom:**
  - Container `relative h-full w-full overflow-hidden select-none` với nền dot-grid CSS đồng bộ theo `(tx, ty, scale)`.
  - Tự gọi `computeFitTransform` một lần khi mount / đổi `canvas.slug` để căn vừa toàn bộ sơ đồ.
  - **Pan:** Kéo chuột trái (`pointerdown`/`pointermove`/`pointerup` trên nền canvas, tránh bắt sự kiện khi người dùng đang tương tác với link/button/nội dung có thể bôi đen trong card).
  - **Zoom:** Lăn chuột (`wheel`, zoom quanh con trỏ, kẹp `[0.15, 2.5]`). Nếu sự kiện `wheel` xảy ra bên trong vùng cuộn `[data-canvas-scrollable="true"]` của một thẻ có nội dung cuộn (`scrollHeight > clientHeight`) và không giữ `Ctrl`/`Meta`, để trình duyệt cuộn nội dung thẻ tự nhiên thay vì zoom canvas.
  - **Toolbar góc dưới phải:** Nút `Zoom out (-)` (`-20%`), nút `%` (reset về `100%`), `Zoom in (+)` (`+20%`), và `Fit to view`.
- **Render Layers (bên trong `<div style={{ transform: translate(tx, ty) scale(scale), transformOrigin: "0 0" }}>`):**
  1. **Group nodes** (`z-0`): khung bo góc, tiêu đề `label` nổi ở góc trên trái, hỗ trợ màu preset/hex và ảnh nền `background`.
  2. **SVG Edges** (`z-10`, `pointer-events-none`, `overflow: visible`): vẽ `<path d={...} />`, `<marker>` mũi tên theo màu, và hộp nhãn `<foreignObject>` hoặc badge HTML ở `(midX, midY)` (dùng HTML overlay positioned tại `(midX, midY)` để tránh lỗi `<foreignObject>` và đồng bộ font/theme Tailwind!).
  3. **Card nodes (`text`, `file`, `link`)** (`z-20`):
     - `text`: nội dung `.obsidian-prose text-sm` bên trong vùng `data-canvas-scrollable="true" overflow-y-auto`.
     - `file`: header hiển thị tên file + `<Link href={encodeNoteHref(noteSlug)}>` (cho note) hoặc `<a target="_blank" rel="noopener noreferrer">` (cho asset); phần thân hiển thị HTML note, `<img>`, `<iframe>` PDF, `<video controls>`, `<audio controls>`, hoặc `"File not found"`.
     - `link`: thẻ hiển thị hostname + `<a href={url} target="_blank" rel="noopener noreferrer">` rõ ràng.
- **Trạng thái rỗng / lỗi:** Hiển thị thông báo gọn khi `parsed.invalidJson` hoặc `parsed.nodes.length === 0`.

### 4.2. Tích hợp Workspace (`vault-page.tsx`, `file-explorer.tsx`, `quick-switcher.tsx`)
- **`VaultNotePage` (`web/src/components/obsidian/vault-page.tsx`):**
  - Đưa cả `notes` và `canvases` vào `NoteSummary[]` (`kind: "canvas"` cho canvas) để `QuickSwitcher`, `TabBar`, `Bookmarks` nhận diện đầy đủ.
  - Khi `noteSlug` khớp `getCanvasBySlug(index, noteSlug)`: gọi `parseCanvasFile(canvas, index)` và render `<CanvasViewer canvas={canvas} parsed={parsed} />` trong `WorkspaceShell` (cùng `currentNote` đại diện cho canvas để `TabBar` / `Bookmarks` / `MobileHeader` hoạt động đồng bộ).
- **`FileExplorer` & `QuickSwitcher`:** Hiển thị icon `LayoutDashboard` cho item `kind === "canvas"`.

---

## 5. Chiến lược kiểm thử (`web/tests/`)

1. **`web/tests/lib/obsidian/canvas-geometry.test.ts`:** `resolveCanvasColor` (preset `1`–`6`, hex hợp lệ/không hợp lệ), `computeEdgeGeometry` (explicit sides, auto sides, midpoint), `computeFitTransform` (căn giữa & kẹp `[0.15, 1.5]`).
2. **`web/tests/lib/obsidian/canvas.test.ts`:** `parseCanvasFile` (4 loại node `text`/`file`/`link`/`group`, `file` với `subpath` `#Heading` & `#^block-id`, `file` ảnh/PDF, chặn `javascript:` trên `link`, lọc edge mồ côi, `group` xếp trước, JSON lỗi trả `invalidJson: true`, không lộ `draft: true`).
3. **`web/tests/lib/obsidian/vault.test.ts`:** Quét `.canvas` vào `canvasesBySlug` và `TreeNode` (`kind: "canvas"`), không xung đột slug với `.md` cùng tên, `[[Board.canvas]]` resolve đúng trong `parser.test.ts`.
4. **`web/tests/components/obsidian/canvas-viewer.test.tsx`:** Render 4 loại node + SVG edge + label, nút Zoom In / Zoom Out / Reset / Fit to view, và trạng thái `invalidJson` / empty.
5. **Xác minh cuối:** `npm test`, `npm run lint`, `npx tsc --noEmit`, `npm run build` trong `web/`.
