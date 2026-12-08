# Thiết kế Giai đoạn 1: Trải nghiệm đọc & Cú pháp Obsidian đầy đủ

**Ngày:** 2026-12-08  
**Trạng thái:** Chờ người dùng rà soát spec trước khi lập implementation plan  
**Lộ trình tổng thể:** Giai đoạn 1 / 4 trong kế hoạch hoàn thiện đầy đủ chức năng view giống Obsidian (Giai đoạn 1: Reading UX & Cú pháp Obsidian → Giai đoạn 2: Discovery, Search & Sidebar nâng cao → Giai đoạn 3: Multi-tab & Split View → Giai đoạn 4: Canvas View).

---

## 1. Mục tiêu, Nguyên tắc & Phạm vi

### Mục tiêu
Hoàn thiện trải nghiệm đọc (Reading View) của ứng dụng web `web/` (Next.js App Router + TypeScript + Tailwind CSS + `shadcn/ui` + Zustand) để hiển thị các ghi chú trong `brainspace/` trung thực và tiện dụng như Obsidian Desktop.

### Nguyên tắc bắt buộc
- **100% tương thích cú pháp Obsidian thuần:** Không tạo cú pháp riêng, không yêu cầu chỉnh sửa file trong `brainspace/`. Mọi tính năng mới phải bám sát quy tắc cú pháp chuẩn của Obsidian và không làm regression các cú pháp đang hoạt động (GFM, KaTeX, Shiki, Mermaid, Callouts, `[[wikilinks]]`, `![[embeds]]`, YAML frontmatter).
- **Server-first Parsing + On-demand Note API:** Giữ toàn bộ `unified` Markdown pipeline trên server để giữ bundle client nhẹ và SSR nhanh; bổ sung API `GET /api/notes/[...slug]` phục vụ Hover Page Preview và làm nền tảng tái sử dụng cho Giai đoạn 3 (Multi-tab & Split View).

### Phạm vi Giai đoạn 1
- **Data Model & Vault Indexer:** Lưu toàn bộ YAML `frontmatter` JSON-safe, trích xuất inline `#tags`, tính sẵn `wordCount` & `charCount`.
- **Cú pháp & Media Obsidian:** `%%comment%%`, `==highlight==`, Collapsible Callouts (`+`/`-`), Image Resize (`|W`, `|WxH`), Embed theo `#Heading` & `#^block-id`, Wikilink tới `^block-id`, Inline `#tag` bấm được, Media Embed (PDF, Video, Audio).
- **On-demand Note API & Hover Page Preview:** `GET /api/notes/[...slug]` + popover HTML đầy đủ có cuộn, cache client, định vị thông minh và chống lặp.
- **Reading UX Components:** `NoteBreadcrumb`, `NoteProperties`, `ImageLightbox`, Code Copy Button, Outline Scroll-spy, `StatusBar` (backlinks, words, chars, toggle Readable Line Length), và click `#tag` mở `QuickSwitcher` đã điền sẵn tag.

### Ngoài phạm vi Giai đoạn 1 (để sang Giai đoạn 2–4)
- Full-text Search, Tag Pane, Outgoing Links, Unlinked Mentions, Bookmarks, bộ lọc Graph View (Giai đoạn 2).
- Multi-tab bar, lịch sử Back/Forward, Split View (Giai đoạn 3).
- Canvas View `.canvas` (Giai đoạn 4).
- Chỉnh sửa Markdown trực tiếp trên web, Auth, AI Chatbot.

---

## 2. Kiến trúc & Dữ liệu (`src/lib/obsidian/`)

### 2.1. Mở rộng kiểu dữ liệu (`src/lib/obsidian/types.ts`)
Bổ sung vào `ObsidianNote`:
```ts
export interface ObsidianNote {
  slug: string;
  filePath: string;
  title: string;
  tags: string[]; // Gộp từ frontmatter.tags + inline #tags (đã khử trùng lặp)
  aliases: string[];
  rawContent: string;
  excerpt: string;
  description?: string;
  frontmatter: Record<string, unknown>; // Toàn bộ YAML frontmatter đã chuẩn hóa JSON-safe
  wordCount: number;
  charCount: number;
}
```

### 2.2. Mở rộng Vault Indexer (`src/lib/obsidian/vault.ts`)
- **Chuẩn hóa `frontmatter`:** Chuyển đổi đệ quy mọi `Date` thành chuỗi ISO (`YYYY-MM-DD` nếu là ngày không có giờ, hoặc `toISOString()`) để truyền an toàn qua RSC/JSON boundary. Loại bỏ `undefined` và giữ nguyên cấu trúc primitive/array/object.
- **Trích xuất inline `#tags`:**
  - Quét `rawContent` ngoài fenced code blocks (` ``` ` / `~~~`), ngoài inline code (`` `...` ``), ngoài comments (`%%...%%`) và ngoài URL (`http://`, `https://`, link Markdown `(...)`).
  - Khớp quy tắc Obsidian: bắt đầu bằng `#` (sau khoảng trắng hoặc đầu dòng), theo sau bởi ít nhất 1 ký tự chữ/gạch dưới/gạch nối/slash (hỗ trợ Unicode và nested tag `#parent/child`, **không** nhận tag thuần số như `#123`).
  - Gộp với `frontmatter.tags` (bỏ tiền tố `#`, khử trùng lặp giữ thứ tự).
- **Tính `wordCount` & `charCount`:**
  - Tính trên nội dung Markdown đã loại bỏ comment `%%...%%` và frontmatter.
  - `wordCount`: đếm các token từ hợp lệ (hỗ trợ tiếng Việt/Unicode).
  - `charCount`: độ dài ký tự thực (không tính ký tự điều khiển thừa).

---

## 3. Mở rộng Markdown Parsing Pipeline (`src/lib/obsidian/parser.ts`)

Giữ nguyên thứ tự pipeline `unified` hiện tại và bổ sung các bước tôn trọng code blocks / inline code:

### 3.1. Comments (`%%...%%`)
- Tiền xử lý trước khi parse Markdown (sau khi tách fenced code và inline code):
  - Xóa comment inline `%%nội dung%%` trên cùng dòng.
  - Xóa comment nhiều dòng giữa `%%` mở và `%%` đóng.
  - Không chạm vào `%%` nằm bên trong fenced code block hoặc inline code.

### 3.2. Highlights (`==text==`)
- Xử lý trong AST (remark/rehype text nodes ngoài `code`/`pre`/`a` href) hoặc bước remark chuyên biệt:
  - Chuyển `==nội dung==` (không vượt ranh giới block, không rỗng) thành `<mark class="obsidian-highlight">nội dung</mark>`.
  - Không chuyển đổi nếu nằm trong inline code hoặc fenced code block.

### 3.3. Collapsible Callouts (`> [!type]+` / `> [!type]-`)
- Giữ nguyên `remark-obsidian-callout` để đảm bảo nhận diện đầy đủ mọi loại callout của Obsidian (`note`, `tip`, `info`, `warning`, `danger`, `example`, `quote`, `abstract`, `todo`, `success`, `question`, `failure`, `bug`, `important`...).
- Thêm một bước rehype hậu xử lý:
  - Nếu callout có thuộc tính `data-callout-fold="+"` hoặc `data-callout-fold="-"`, chuyển container ngoài thành `<details>` (có `open` nếu là `+`, đóng nếu là `-`) và tiêu đề `.callout-title` thành `<summary>` có icon mũi tên xoay.
  - Callout không có `+`/`-` giữ nguyên dạng `<div>` như hiện tại.

### 3.4. Image Resize (`![[img.png|300]]`, `![[img.png|300x200]]`, `![alt|300](./img.png)`)
- Mở rộng xử lý embed ảnh và ảnh Markdown chuẩn:
  - Khi alias hoặc phần sau `|` cuối cùng của `alt` khớp `^(\d+)(?:x(\d+))?$` (case-insensitive):
    - Gắn thuộc tính `width` (px) và `height` (px nếu có) lên thẻ `<img>`, kèm `style="max-width: 100%; height: auto;"` (khi chỉ có width) để không tràn màn hình mobile.
    - Loại bỏ chuỗi kích thước khỏi `alt` hiển thị (ví dụ `![biểu đồ|400](./a.png)` → `alt="biểu đồ"`, `width="400"`).
  - Gắn `data-zoomable="true"` lên mọi `<img>` trong `.obsidian-prose` để kích hoạt Image Lightbox.

### 3.5. Media Embeds (PDF, Video, Audio)
Trong `resolveEmbedReplacement` cho các `ASSET_EXTENSIONS`:
- **PDF (`.pdf`):** Hỗ trợ fragment `#page=N` (ví dụ `![[doc.pdf#page=3]]`). Render wrapper `.obsidian-media-embed.obsidian-pdf-embed` chứa `<iframe src="/api/assets/<path>#page=N" title="..." loading="lazy" />` và thanh caption nhỏ có link mở file ở tab mới.
- **Video (`.mp4`, `.webm`):** Render `<video controls preload="metadata" src="/api/assets/<path>" class="obsidian-video-embed" />`.
- **Audio (`.mp3`, `.wav`, `.ogg`):** Render `<audio controls preload="metadata" src="/api/assets/<path>" class="obsidian-audio-embed" />`.

### 3.6. Block IDs (`^block-id`), Heading/Block Embeds & Wikilinks
- **Đánh dấu Block ID trong note đích:**
  - Theo chuẩn Obsidian, một block kết thúc bằng khoảng trắng + `^([a-zA-Z0-9-]+)` ở cuối dòng (paragraph, list item, blockquote, heading) sẽ được gắn `id="block-<id>"` lên phần tử HTML của block đó, và ẩn phần text `^<id>` khỏi giao diện đọc (giữ nguyên file nguồn).
- **Wikilink tới Block ID (`[[note#^block-id]]` hoặc `[[#^block-id]]`):**
  - `remarkEnhanceWikiLinks` nhận diện phần sau `#` bắt đầu bằng `^` để tạo href `#block-<id>` (hoặc `/notes/<slug>#block-<id>`).
- **Trích xuất nội dung khi Embed section/block (`![[note#Heading]]`, `![[note#^block-id]]`):**
  - Trước khi đệ quy gọi `parseNoteMarkdown`:
    - Nếu target có `#Heading`: tìm heading có slug khớp trong `targetNote.rawContent`, trích xuất từ dòng heading đó đến ngay trước heading tiếp theo có cấp `<=` cấp của nó (bỏ qua `#` trong code fences).
    - Nếu target có `#^block-id`: tìm block kết thúc bằng `^block-id` và chỉ trích xuất block đó.
    - Nếu không tìm thấy heading/block mục tiêu, hiển thị thông báo gọn `Section not found: ...` trong khung `.obsidian-embed-missing`.
  - Bọc kết quả embed note trong container `.obsidian-embed` có header nhỏ hiển thị tên note nguồn (và tên heading nếu có) + link icon nhảy tới note gốc.
  - Vẫn giữ nguyên giới hạn lồng nhau tối đa 2 cấp (`MAX_EMBED_DEPTH = 2`) và kiểm tra vòng lặp `visited`.

### 3.7. Inline `#tag` trong nội dung bài
- Sau `remark-rehype`, duyệt các text node nằm ngoài `pre`, `code`, `a`, `script`, `style`:
  - Chuyển mỗi inline `#tag` hợp lệ thành `<button type="button" class="obsidian-inline-tag" data-tag="<tag>">#<tag></button>`.

---

## 4. On-demand Note API & Hover Page Preview

### 4.1. Route Handler `GET /api/notes/[...slug]`
- **File:** `web/src/app/api/notes/[...slug]/route.ts`
- **Hành vi:**
  - Dùng `decodeSlugSegments(params.slug)` và `getCachedVaultIndex()` (hoặc `buildVaultIndex()`).
  - Nếu slug rỗng hoặc không tồn tại (bao gồm các note `draft: true` đã bị lọc khỏi index) → trả `404 { error: "Note not found" }`.
  - Gọi `parseNoteMarkdown(note.rawContent, note.slug, index)` và `getBacklinksForSlug(index, note.slug)`.
  - Trả về `200 OK` với JSON:
    ```ts
    export interface NoteApiResponse {
      slug: string;
      title: string;
      tags: string[];
      description?: string;
      html: string;
      headings: HeadingItem[];
      backlinks: BacklinkItem[];
    }
    ```
  - Trả header `Cache-Control: no-store` trong môi trường dev (`NODE_ENV === "development"`) để cập nhật tức thì khi sửa vault; production dùng `public, max-age=60, stale-while-revalidate=300`.

### 4.2. Hover Page Preview (`web/src/components/obsidian/hover-preview.tsx`)
- **Kích hoạt:** Event delegation trong `NoteReader` trên các thẻ `a[href^="/notes/"]` bên trong `.obsidian-prose`.
  - Bỏ qua link có `data-unresolved="true"`.
  - Bỏ qua trên thiết bị cảm ứng (`event.pointerType === "touch"`).
- **Timing:** Delay mở **300ms** khi hover link; delay đóng **150ms** khi rời link (hủy timer đóng nếu con trỏ di chuyển vào bên trong popover).
- **Hiển thị:**
  - Render qua `createPortal(..., document.body)` với `position: fixed`, tự tính tọa độ dựa trên `getBoundingClientRect()` của link và kích thước viewport (ưu tiên bên dưới/bên phải, tự lật lên/sang trái nếu tràn).
  - Kích thước tối đa `w-[400px] max-w-[calc(100vw-2rem)] max-h-[340px]`, shadow + border theo theme `shadcn/ui`.
  - Header hiển thị tiêu đề note + nút mở note; phần thân cuộn độc lập, render `.obsidian-prose text-sm`.
  - Nếu href có hash (`#heading` hoặc `#block-<id>`), sau khi nội dung popover mount sẽ tự `scrollIntoView({ block: "start" })` trong container của popover.
  - **Không kích hoạt hover preview lồng nhau** bên trong nội dung popover.
- **Cache & Error handling:**
  - Cache client dạng LRU `Map<string, NoteApiResponse>` (tối đa 50 mục) trong module `web/src/lib/obsidian/note-preview-cache.ts`.
  - Dùng `AbortController` hủy request đang chạy nếu người dùng rời chuột trước khi tải xong.
  - Khi đang tải hiển thị skeleton 3 dòng; khi lỗi/404 hiển thị thông báo ngắn `"Unable to load preview"`.

---

## 5. Reading UX Components, Outline Scroll-spy & State

### 5.1. Mở rộng Zustand Store (`web/src/stores/workspace-store.ts`)
- **Persist vào `localStorage`:**
  - `readableLineLength: boolean` (mặc định `true`).
  - `propertiesCollapsed: boolean` (mặc định `false`).
- **Không persist (ephemeral):**
  - `commandInitialQuery: string` (mặc định `""`).
- **Actions mới:**
  - `openQuickSwitcherWithQuery(query: string)` → set `commandInitialQuery = query` và `commandOpen = true`.
  - `expandFolder(folderPath: string)` → thêm thư mục (và các thư mục cha của nó) vào `expandedFolders` nếu chưa có.
  - `toggleReadableLineLength()` / `togglePropertiesCollapsed()`.

### 5.2. `NoteBreadcrumb` (`web/src/components/obsidian/note-breadcrumb.tsx`)
- Tách `note.filePath` (bỏ `.md`) thành các segment thư mục + tên file hiện tại.
- Click vào một segment thư mục:
  - Gọi `expandFolder(folderPath)` và đảm bảo `leftSidebarOpen` đang mở (trên desktop).
  - Nếu thư mục đó tồn tại note đại diện (`index.md`, tức slug trùng `folderPath`), điều hướng tới `/notes/<folderPath>`.

### 5.3. `NoteProperties` (`web/src/components/obsidian/note-properties.tsx`)
- Hiển thị ngay dưới tiêu đề trong `NoteReader` nếu `frontmatter` có ít nhất 1 key hiển thị (ẩn `draft`).
- Dùng `Collapsible` của `shadcn/ui` gắn với `propertiesCollapsed`.
- Định dạng giá trị theo kiểu:
  - `tags`: danh sách `Badge` `#tag` bấm được (gọi `openQuickSwitcherWithQuery("#" + tag)`).
  - `boolean`: checkbox read-only kèm label `true`/`false`.
  - `number` / `date` (chuỗi khớp `YYYY-MM-DD` hoặc ISO date): hiển thị kèm icon tương ứng (`Hash`, `Calendar`, `List`, `Type`, `CheckSquare`).
  - `array`: danh sách chip gọn.
  - `string`: nếu là URL (`https?://...`) render thành `<a target="_blank" rel="noopener noreferrer">`; nếu là `[[wikilink]]` thì link nội bộ tới note tương ứng (nếu resolve được từ danh sách `notes`).

### 5.4. Tương tác trong `NoteReader` (`web/src/components/obsidian/note-reader.tsx`)
- **Clickable Inline `#tags`:** Event delegation bắt click vào `button.obsidian-inline-tag[data-tag]` → gọi `openQuickSwitcherWithQuery("#" + tag)`.
- **Code Copy Button:** Trong `useEffect` khi `html` đổi, gắn nút Copy (icon `Copy` → `Check` trong 2 giây, dùng `navigator.clipboard.writeText`) vào mỗi `<pre>` không phải Mermaid; dọn sạch khi cleanup.
- **Image Lightbox (`web/src/components/obsidian/image-lightbox.tsx`):**
  - Bắt click vào `img[data-zoomable="true"]` trong `.obsidian-prose`.
  - Mở `Dialog` hiển thị ảnh lớn kèm thanh điều khiển Zoom In / Zoom Out / Reset (100%–300%) và caption `alt`.
- **Readable Line Length:** Container `<article>` của `NoteReader` dùng `max-w-3xl` khi `readableLineLength === true`, và `max-w-none` khi `false`.

### 5.5. Outline Scroll-spy (`web/src/components/layout/right-sidebar.tsx`)
- Gắn `id="workspace-main-scroll"` lên thẻ `<main>` trong `WorkspaceShell`.
- Trong `RightSidebar`, dùng `IntersectionObserver` với `root: document.getElementById("workspace-main-scroll")` và `rootMargin: "0px 0px -75% 0px"` để theo dõi tất cả heading `h1..h6[id]` khớp với `headings`.
- Highlight heading đang active bằng nền `bg-sidebar-accent font-medium text-sidebar-accent-foreground` và cập nhật khi click vào mục Outline hoặc cuộn bài.

### 5.6. Status Bar (`web/src/components/layout/status-bar.tsx`)
- Hiển thị ở đáy `WorkspaceShell` trên desktop (`hidden md:flex h-6 border-t border-border bg-sidebar px-3 text-[11px] text-muted-foreground`).
- Nội dung bên phải (giống Obsidian):
  - `{backlinks.length} backlinks`
  - `{note.wordCount} words`
  - `{note.charCount} characters`
  - Nút bật/tắt `Readable line length` kèm tooltip.

### 5.7. Đồng bộ `QuickSwitcher` (`web/src/components/search/quick-switcher.tsx`)
- Bổ sung cả dạng `#<tag>` vào chuỗi `searchValue` của mỗi `CommandItem` để tìm kiếm bằng `#tag` khớp chính xác với danh sách tag.
- Khi `commandOpen` mở lên cùng `commandInitialQuery`, đồng bộ giá trị input của `CommandInput` bằng controlled state (`value` / `onValueChange`) để lọc ngay theo `#tag` vừa bấm; xóa query khi đóng dialog.

---

## 6. Chiến lược kiểm thử & Xác minh

### Unit Tests (Vitest)
1. **`web/src/lib/obsidian/__tests__/vault.test.ts`:**
   - Chuẩn hóa `frontmatter` (Date, boolean, number, array, nested object).
   - Trích xuất inline `#tag`, `#nested/tag`, bỏ qua `#123`, bỏ qua `#tag` trong code block, inline code, comment `%%...%%`, và URL.
   - Tính `wordCount` & `charCount` (kể cả tiếng Việt Unicode).
2. **`web/src/lib/obsidian/__tests__/parser.test.ts`:**
   - Xóa `%%inline%%` và `%%multiline%%` comments, giữ nguyên `%%` trong code.
   - Render `==highlight==` thành `<mark>`, giữ nguyên trong code.
   - Render collapsible callout (`> [!tip]+`, `> [!warning]-`) thành `<details>`/`<summary>` với trạng thái `open` chính xác; callout thường giữ nguyên.
   - Render image resize `![[img.png|300]]`, `![[img.png|300x200]]`, `![alt|250](./img.png)` và gắn `data-zoomable="true"`.
   - Render PDF (`#page=2`), video, audio embeds đúng thẻ HTML.
   - Trích xuất đúng section khi embed `![[note#Heading]]` và đúng block khi embed `![[note#^block-id]]`; ẩn `^block-id` và gắn `id="block-<id>"`; link `[[note#^block-id]]` trỏ đúng `#block-<id>`.
   - Render inline `#tag` thành button `data-tag` và không phá vỡ link/code.
   - Regression: toàn bộ test cũ (wikilink, alias, cycle/depth embed, KaTeX, Mermaid, Shiki) tiếp tục pass 100%.
3. **`web/src/app/api/notes/[...slug]/__tests__/route.test.ts`:**
   - Trả 200 kèm JSON đúng schema cho note tồn tại (gồm cả nested folder & Unicode).
   - Trả 404 cho note không tồn tại và note `draft: true`.
4. **`web/src/stores/__tests__/workspace-store.test.ts`:**
   - Test `openQuickSwitcherWithQuery`, `expandFolder` (kèm thư mục cha), `toggleReadableLineLength`, `togglePropertiesCollapsed`.

### Build & UI Verification
- Chạy `npm test` và `npm run build` trong `web/` đảm bảo 0 lỗi TypeScript, ESLint và build.
- Kiểm tra hiển thị thực tế trên Light/Dark mode và Desktop/Mobile với các note mẫu chứa đủ cú pháp Obsidian mới.
