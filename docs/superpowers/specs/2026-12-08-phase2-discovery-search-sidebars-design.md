# Thiết kế Giai đoạn 2: Discovery, Full-text Search, Sidebar nâng cao & Graph Filters

**Ngày:** 2026-12-08  
**Trạng thái:** Chờ người dùng rà soát spec trước khi lập implementation plan  
**Lộ trình tổng thể:** Giai đoạn 2 / 4 trong kế hoạch hoàn thiện đầy đủ chức năng view giống Obsidian (Giai đoạn 1: Reading UX & Cú pháp Obsidian [Đã xong] → **Giai đoạn 2: Discovery, Search & Sidebar nâng cao** → Giai đoạn 3: Multi-tab & Split View → Giai đoạn 4: Canvas View).

---

## 1. Mục tiêu, Nguyên tắc & Phạm vi

### Mục tiêu
Bổ sung đầy đủ các công cụ khám phá tri thức (Discovery) theo đúng bố cục mặc định của **Obsidian Desktop**:
- **Left Sidebar (3 tab):** `Files` | `Search` (`Ctrl/Cmd + Shift + F`) | `Bookmarks`
- **Right Sidebar (5 tab):** `Outline` | `Local Graph` | `Backlinks` (Linked + Unlinked Mentions) | `Outgoing` | `Tags` (Tag Pane)
- **Graph View nâng cao:** Bộ lọc theo từ khóa / `#tag`, ẩn/hiện orphan notes, bật/tắt luôn hiển thị nhãn, và chỉnh độ sâu `Depth` (`1`–`3`) cho Local Graph.

### Nguyên tắc bắt buộc
- **Server-first Search + Precomputed Discovery Metadata:** Giữ toàn bộ tìm kiếm toàn văn trên server qua `GET /api/search` và tính sẵn metadata khám phá trong `VaultIndex`, không đẩy toàn bộ `rawContent` của vault xuống payload HTML ban đầu.
- **100% tương thích Obsidian thuần:** Không thay đổi format file trong `brainspace/`, không lộ note `draft: true` hay nội dung `%%comment%%` trong tìm kiếm và Unlinked Mentions.
- **Tổ chức test tập trung:** Toàn bộ unit test và component test đặt trong `web/tests/` theo cấu trúc đã tách.

### Ngoài phạm vi Giai đoạn 2
- Multi-tab bar, lịch sử Back/Forward, Split View (Giai đoạn 3).
- Canvas View `.canvas` (Giai đoạn 4).
- Chỉnh sửa Markdown / tạo link tự động cho Unlinked Mentions (vì ứng dụng là read-only viewer).

---

## 2. Vault Discovery Engine (`src/lib/obsidian/`)

### 2.1. Mở rộng kiểu dữ liệu (`src/lib/obsidian/types.ts`)
```ts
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
  name: string;       // Tên segment hiện tại (VD: "nextjs")
  fullTag: string;    // Đường dẫn đầy đủ (VD: "dev/nextjs")
  count: number;      // Tổng số note duy nhất có tag này hoặc tag con
  children: TagTreeNode[];
}

export interface SearchMatch {
  excerpt: string;
  matchStart: number; // Vị trí bắt đầu highlight trong excerpt
  matchEnd: number;   // Vị trí kết thúc highlight trong excerpt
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
```
- Bổ sung vào `GraphNode`: `tags: string[]` và `folder: string`.
- Bổ sung vào `VaultIndex`:
  - `outgoingLinksBySlug: Record<string, OutgoingLinkItem[]>`
  - `unlinkedMentionsBySlug: Record<string, UnlinkedMentionItem[]>`
  - `tagTree: TagTreeNode[]`
- Bổ sung helpers an toàn (dùng `Object.hasOwn`): `getOutgoingLinksForSlug(index, slug)` và `getUnlinkedMentionsForSlug(index, slug)`.

### 2.2. Tính toán Discovery Metadata (`src/lib/obsidian/vault.ts`)
- **Outgoing Links (`outgoingLinksBySlug`):**
  - Với mỗi note nguồn `S`, dùng `extractWikiLinksFromMarkdown(S.rawContent)` (bỏ qua link chỉ có `#heading` nội bộ của chính note đó).
  - Nếu `resolveWikiLink` tìm được note đích `T` (`T.slug !== S.slug`) → thêm `{ rawTarget, targetTitle: T.title, targetSlug: T.slug, resolved: true }` (khử trùng lặp theo `targetSlug`).
  - Nếu không resolve được → thêm `{ rawTarget, targetTitle: targetWithoutHash, resolved: false }` (khử trùng lặp theo `rawTarget.toLowerCase()`).
- **Unlinked Mentions (`unlinkedMentionsBySlug`):**
  - Với mỗi note đích `T`, thu thập tập từ khóa ứng viên gồm `T.title` và `T.aliases` có độ dài `>= 3` ký tự (để tránh nhiễu với các từ 1–2 ký tự).
  - Với mỗi note nguồn `S` (`S.slug !== T.slug`):
    - Làm sạch `S.rawContent`: bỏ `%%...%%`, bỏ fenced code, bỏ inline code, bỏ `![[...]]`, bỏ `[[...]]`, bỏ URL và Markdown link `[text](url)`.
    - Tìm từng dòng có chứa từ khóa ứng viên (không phân biệt hoa/thường, kiểm tra ranh giới từ Unicode — ký tự trước và sau không phải `[\p{L}\p{N}_]`).
    - Ghi tối đa 3 đoạn trích mỗi cặp `(S, T)` để tránh tràn danh sách khi một thuật ngữ lặp nhiều lần trong cùng bài.
- **Tag Tree (`tagTree`):**
  - Duyệt toàn bộ `note.tags` trên các note đã publish.
  - Với tag `a/b/c`, ghi nhận `note.slug` vào cả 3 nút `a`, `a/b`, `a/b/c` bằng `Set<string>` để `count` là số note duy nhất chính xác (không bị đếm đúp nếu 1 note có cả `#dev/a` và `#dev/b`).
  - Sắp xếp mặc định theo tên tăng dần (A–Z).

---

## 3. Full-text Search Engine & `GET /api/search`

### 3.1. Search Engine (`src/lib/obsidian/search.ts`)
- **Parse truy vấn (`parseSearchQuery(rawQuery)`):**
  - Tách các token hỗ trợ cụm từ trong ngoặc kép `"..."`:
    - `tag:#foo` hoặc `tag:foo` → thêm vào `tagFilters` (bỏ `#` đầu, không phân biệt hoa thường; khớp chính xác `foo` hoặc tag con `foo/...`).
    - `path:projects` → thêm vào `pathFilters` (khớp substring không phân biệt hoa thường trên `filePath` / `slug`).
    - Các token còn lại → `terms` (logic **AND**: note phải khớp tất cả `tagFilters`, `pathFilters`, và `terms`).
- **Thực thi tìm kiếm (`searchVault(index, rawQuery, limit = 50)`):**
  - Nếu không có filter và không có term nào → trả `{ query: rawQuery, totalNotes: 0, totalMatches: 0, results: [] }`.
  - Nội dung tìm kiếm của mỗi note là `stripObsidianComments(note.rawContent)` (không tìm trong comment ẩn).
  - Tìm tất cả vị trí khớp của `terms` trong `title`, `aliases`, và nội dung sạch; trích xuất tối đa 5 `SearchMatch` mỗi note (ngữ cảnh ~40 ký tự trước và ~80 ký tự sau từ khớp, kèm `matchStart`/`matchEnd` chính xác).
  - Nếu truy vấn chỉ có `tag:` / `path:` (không có `terms`), trả về mọi note thỏa mãn filter với `matches: []` (hoặc snippet đầu bài nếu có `excerpt`).
  - Xếp hạng: ưu tiên note khớp `title`/`aliases` lên đầu, sau đó giảm dần theo `matchCount`, cuối cùng theo `title` A–Z.

### 3.2. Route Handler (`web/src/app/api/search/route.ts`)
- Export `createSearchGetHandler(vaultDir?: string)` (giúp test sạch với thư mục vault tạm) và `export const GET = createSearchGetHandler()`.
- Đọc query param `q` từ URL; gọi `buildVaultIndex(vaultDir)` và `searchVault(index, q)`.
- Trả `200 OK` với `SearchApiResponse` và header `Cache-Control: no-store` (dev) hoặc `public, max-age=30` (prod).

---

## 4. State & Giao diện Sidebar chuẩn Obsidian Desktop

### 4.1. Mở rộng Zustand Store (`web/src/stores/workspace-store.ts`)
- **Persist vào `localStorage`:**
  - `leftPanelTab: "files" | "search" | "bookmarks"` (mặc định `"files"`).
  - `rightPanelTab: "outline" | "graph" | "backlinks" | "outgoing" | "tags"` (mặc định `"outline"`).
  - `bookmarkedSlugs: string[]` (mặc định `[]`).
- **Transient (không persist):**
  - `searchQuery: string` (mặc định `""`).
- **Actions mới:**
  - `setLeftPanelTab(tab)`
  - `setSearchQuery(query)`
  - `openSearchWithQuery(query)` → set `leftSidebarOpen = true`, `leftPanelTab = "search"`, `searchQuery = query`.
  - `toggleBookmark(slug)` → thêm hoặc xóa `slug` khỏi `bookmarkedSlugs`.

### 4.2. Left Sidebar (`web/src/components/layout/left-sidebar.tsx`)
- Bọc 3 tab (`Files`, `Search`, `Bookmarks`) bằng `Tabs` của `shadcn/ui` với icon (`FolderTree`, `Search`, `Bookmark`) + tooltip.
- **Tab `Files`:** [file-explorer.tsx](file:///mnt/01DD69ADA01592D0/Programing/obsidiandemo/web/src/components/layout/file-explorer.tsx).
- **Tab `Search` (`web/src/components/search/search-panel.tsx`):**
  - Input tìm kiếm điều khiển bởi `searchQuery` trong store, kèm nút xóa nhanh và dòng gợi ý nhỏ (`tag:#tag  path:folder  "phrase"`).
  - Debounce 200ms gọi `GET /api/search?q=...` với `AbortController` hủy request cũ khi người dùng tiếp tục gõ.
  - Danh sách kết quả dạng `Collapsible` theo từng note, highlight đoạn khớp bằng `<mark class="obsidian-highlight">`, bấm vào note hoặc đoạn trích để điều hướng tới `/notes/<slug>`.
  - Lắng nghe phím tắt toàn cục **`Ctrl/Cmd + Shift + F`** để mở Left Sidebar (hoặc Mobile Left Sheet), chuyển sang tab `Search` và focus ô nhập.
- **Tab `Bookmarks` (`web/src/components/layout/bookmarks-panel.tsx`):**
  - Liệt kê các note đã bookmark (chỉ hiện các slug còn tồn tại trong `notes`), bấm để mở note, có nút gỡ bookmark trên từng dòng.
- **Nút Bookmark trong `NoteReader`:** Đặt icon ngôi sao (`Star` / `Bookmark`) cạnh tiêu đề note để đánh dấu / bỏ đánh dấu nhanh.

### 4.3. Right Sidebar 5 tab (`web/src/components/layout/right-sidebar.tsx`)
- Thanh `TabsList` 5 icon có tooltip:
  1. **Outline** (`ListTree`): giữ nguyên + scroll-spy.
  2. **Local Graph** (`GitFork`): tích hợp bộ lọc & Depth (Mục 5).
  3. **Backlinks** (`Link2`): 2 khối `Collapsible`:
     - `Linked Mentions (N)` → `BacklinksList`.
     - `Unlinked Mentions (M)` → danh sách note nhắc tên/alias kèm đoạn trích highlight `matchedTerm`.
  4. **Outgoing** (`ArrowUpRight`): `OutgoingLinksList` (`web/src/components/obsidian/outgoing-links-list.tsx`) chia 2 nhóm `Links (N)` (bấm điều hướng) và `Unresolved (M)` (hiển thị mờ).
  5. **Tags** (`Tags`): `TagPane` (`web/src/components/obsidian/tag-pane.tsx`) hiển thị cây `TagTreeNode[]` có thể đóng/mở nhánh con, badge số lượng, nút đổi kiểu sắp xếp (`A–Z` / `Count`).
- **Đồng bộ click `#tag` toàn ứng dụng:**
  - Click vào tag trong `TagPane`, `NoteProperties`, header `NoteReader`, hoặc inline `#tag` trong nội dung bài sẽ gọi `openSearchWithQuery("tag:#" + tag)` (mở thẳng tab Search với bộ lọc tag giống Obsidian Desktop). Quick Switcher (`Ctrl/Cmd + K`) tiếp tục dùng để nhảy nhanh theo tên/alias/tag.

---

## 5. Graph View Filters & Depth Controls

### 5.1. Logic lọc thuần (`web/src/lib/obsidian/graph-filter.ts`)
- `getLocalGraphWithDepth(graph, currentSlug, depth: 1 | 2 | 3)`: BFS từ `currentSlug` theo số bước `depth`, giữ toàn bộ node trong vùng lân cận và mọi cạnh nối giữa các node đó.
- `filterGraphData(graph, options, currentSlug?)`:
  - `searchQuery`: nếu bắt đầu bằng `#` thì lọc theo `node.tags` (khớp tag hoặc tag con); ngược lại khớp substring không phân biệt hoa thường trên `title`, `slug`, `tags`.
  - Lọc `links` chỉ giữ cạnh có cả hai đầu nằm trong tập node hợp lệ.
  - `showOrphans === false`: ẩn các node không có cạnh nào (riêng ở Local Graph luôn giữ `currentSlug`).

### 5.2. Giao diện điều khiển (`web/src/components/obsidian/graph-view.tsx`)
- Bổ sung prop `mode?: "global" | "local"` (mặc định `"global"`).
- Nút icon `SlidersHorizontal` ở góc trên phải mở bảng filter nhỏ (overlay không đẩy layout):
  - Input lọc (`Filter by text or #tag...`)
  - Checkbox `Show orphans` (mặc định `true`)
  - Checkbox `Always show labels` (mặc định `false` — khi bật sẽ hiện tên mọi node ở mọi mức zoom)
  - Bộ chọn `Depth: 1 | 2 | 3` (chỉ hiện khi `mode === "local"`, mặc định `1`)
  - Nút `Reset`.

---

## 6. Chiến lược kiểm thử (`web/tests/`)

1. **`web/tests/lib/obsidian/vault.test.ts`:** `outgoingLinksBySlug` (resolved/unresolved/dedup), `unlinkedMentionsBySlug` (title + alias, bỏ qua wikilink/code/comment/term `< 3` ký tự), `tagTree` (nested `#dev/nextjs`, đếm unique note), `GraphNode.tags`.
2. **`web/tests/lib/obsidian/search.test.ts`:** `parseSearchQuery` (`tag:#`, `path:`, `"exact phrase"`, multi-term AND), `searchVault` (xếp hạng title > body, highlight offsets, bỏ qua `%%comment%%`, `draft: true`).
3. **`web/tests/app/api/search/route.test.ts`:** `GET /api/search?q=...` trả về đúng schema, `q` rỗng trả rỗng, chặn `draft: true`.
4. **`web/tests/lib/obsidian/graph-filter.test.ts`:** BFS `depth` 1/2/3, lọc `#tag` & text, ẩn/hiện orphans (luôn giữ `currentSlug`).
5. **`web/tests/stores/workspace-store.test.ts`:** `leftPanelTab`, `rightPanelTab` (5 tab), `bookmarkedSlugs` (`toggleBookmark`), `openSearchWithQuery`.
6. **Component tests:** `web/tests/components/search/search-panel.test.tsx`, `web/tests/components/obsidian/tag-pane.test.tsx`, `web/tests/components/layout/bookmarks-panel.test.tsx`.
7. **Xác minh cuối:** `npm test`, `npm run lint`, `npx tsc --noEmit`, `npm run build` trong `web/`.
