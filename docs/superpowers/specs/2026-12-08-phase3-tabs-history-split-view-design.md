# Thiết kế Giai đoạn 3: Multi-tab Bar, Lịch sử Back/Forward & Split View

**Ngày:** 2026-12-08  
**Trạng thái:** Chờ người dùng rà soát spec trước khi lập implementation plan  
**Lộ trình tổng thể:** Giai đoạn 3 / 4 trong kế hoạch hoàn thiện đầy đủ chức năng view giống Obsidian (Giai đoạn 1: Reading UX & Cú pháp [Đã xong] → Giai đoạn 2: Discovery, Search & Sidebars [Đã xong] → **Giai đoạn 3: Multi-tab Bar, Back/Forward & Split View** → Giai đoạn 4: Canvas View).

---

## 1. Mục tiêu, Nguyên tắc & Phạm vi

### Mục tiêu
Bổ sung trải nghiệm làm việc đa ghi chú trên desktop giống Obsidian:
- **Tab Bar phía trên Reading Pane:** Hiển thị các note đang mở, chuyển tab, ghim tab (**Pin**), đóng tab (nút `X` hoặc chuột giữa), đóng các tab khác.
- **Lịch sử điều hướng Back / Forward:** Nút tiến/lùi nội bộ ngay trên thanh Tab Bar.
- **Split View (Chia đôi màn hình đọc song song):** Mở một pane phụ bên phải bằng nút **Split Right** hoặc **`Alt + Click`** vào wikilink / File Explorer, kéo giãn bằng `ResizablePanelGroup`, duyệt link độc lập trong pane phụ, đẩy sang pane chính (**Open in main**) hoặc đóng bất cứ lúc nào.

### Nguyên tắc bắt buộc
- **URL-backed Primary Pane:** Pane chính giữ nguyên đồng bộ 1-1 với Next.js App Router (`/notes/[...slug]`) để đảm bảo SSR, F5, và chia sẻ URL.
- **Tái sử dụng `GET /api/notes/[...slug]` + `NoteReader`:** Pane phụ tải dữ liệu qua `fetchNotePreview` (LRU cache 50 note) và render bằng chính `NoteReader` hiện có.
- **Responsive Mobile-first:** Trên Mobile (`< 768px`) giữ giao diện đọc 1 cột gọn gàng (ẩn `TabBar` và `SplitPane`).

### Ngoài phạm vi Giai đoạn 3
- Canvas View `.canvas` (Giai đoạn 4).
- Chia hơn 2 pane song song hoặc kéo thả sắp xếp tab (drag-and-drop).

---

## 2. Mở rộng API & State Model

### 2.1. Mở rộng `NoteApiResponse` (`src/lib/obsidian/types.ts`, `src/app/api/notes/[...slug]/route.ts`)
Bổ sung 4 trường nhẹ để `SplitPane` dựng đủ `ObsidianNote` cho `NoteReader`:
```ts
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
```

### 2.2. Mở rộng Zustand Store (`src/stores/workspace-store.ts`)
```ts
export interface WorkspaceTab {
  slug: string;
  title: string;
  pinned?: boolean;
}
```
- **Persist vào `localStorage`:**
  - `openTabs: WorkspaceTab[]` (mặc định `[]`; giới hạn tối đa 20 tab — khi vượt quá sẽ tự đóng tab **không pin** cũ nhất trước).
  - `splitNoteSlug: string | null` (mặc định `null`).
- **Transient (không persist):**
  - `historyStack: string[]` (mặc định `[]`, giới hạn tối đa 50 bước).
  - `historyIndex: number` (mặc định `-1`).
- **Actions mới:**
  - `syncActiveNote(slug: string, title: string)`:
    - Bỏ qua nếu `slug` rỗng.
    - Nếu `slug` đã có trong `openTabs`, cập nhật `title`; nếu chưa, thêm vào cuối (và cắt bớt tab không pin cũ nhất nếu vượt 20).
    - Nếu `historyStack[historyIndex] !== slug`: cắt bỏ nhánh forward phía sau (`slice(0, historyIndex + 1)`), push `slug` (giữ tối đa 50 phần tử cuối), cập nhật `historyIndex`.
  - `closeTab(slug: string, currentSlug: string): string | null`:
    - Không đóng nếu tab đang `pinned: true` (trả về `null`).
    - Xóa tab khỏi `openTabs`; nếu `slug === currentSlug`, trả về slug của tab kế cận (ưu tiên tab cùng vị trí phía sau, nếu hết thì tab ngay trước đó, hoặc `null` nếu không còn tab nào).
  - `togglePinTab(slug: string)`: Đảo cờ `pinned` và giữ thứ tự: tất cả tab `pinned` nằm trước các tab thường.
  - `closeOtherTabs(slug: string)`: Giữ lại tab `slug` và mọi tab có `pinned: true`.
  - `goBack(): string | null`: Nếu `historyIndex > 0`, giảm `historyIndex` đi 1 và trả về `historyStack[historyIndex - 1]`.
  - `goForward(): string | null`: Nếu `historyIndex < historyStack.length - 1`, tăng `historyIndex` lên 1 và trả về `historyStack[historyIndex + 1]`.
  - `openSplitNote(slug: string)` / `closeSplitNote()`.

---

## 3. Giao diện `TabBar`, `SplitPane` & `Alt + Click`

### 3.1. `TabBar` (`web/src/components/layout/tab-bar.tsx`)
- Hiển thị trên desktop (`hidden md:flex h-9 shrink-0 items-center gap-1 border-b border-border bg-sidebar/60 px-2`).
- **Nhóm trái:** Nút **Back** (`ArrowLeft`, disabled khi `historyIndex <= 0`) và **Forward** (`ArrowRight`, disabled khi `historyIndex >= historyStack.length - 1`). Bấm gọi `goBack()` / `goForward()` rồi `router.push(encodeNoteHref(slug))`.
- **Nhóm giữa (cuộn ngang `overflow-x-auto`):**
  - Hiển thị các `openTabs` có slug còn tồn tại trong `notes` (khi chưa mount hoặc `openTabs` rỗng thì hiển thị tab của `currentNote`).
  - Mỗi tab hiển thị:
    - Nút điều hướng `<Link href={encodeNoteHref(tab.slug)}>` với tên tab (`max-w-[170px] truncate`).
    - Nút **Pin / Unpin** (`Pin` icon, luôn hiện khi `pinned`, hiện khi hover nếu chưa pin).
    - Nút **Close** (`X` icon, chỉ hiện khi `!tab.pinned`), đồng thời hỗ trợ chuột giữa (`onAuxClick`, `event.button === 1`) để đóng nhanh tab không pin.
- **Nhóm phải:** Nút **Split Right** (`Columns2` icon + tooltip):
  - Nếu `splitNoteSlug === null`: mở `openSplitNote(currentNote.slug)`.
  - Nếu `splitNoteSlug !== null`: đóng `closeSplitNote()`.

### 3.2. `SplitPane` (`web/src/components/obsidian/split-pane.tsx`)
- Render trong cột giữa của `WorkspaceShell` (desktop) bằng `ResizablePanelGroup orientation="horizontal"` khi `splitNoteSlug !== null`:
  - Panel trái (50%, min 30%): Reading Pane chính (`<main id="workspace-main-scroll">`).
  - `ResizableHandle`
  - Panel phải (50%, min 25%): `<SplitPane slug={splitNoteSlug} notes={notes} />`.
- **Header `SplitPane` (`h-9 border-b border-border bg-sidebar/40 px-3`):**
  - Tên note đang mở bên pane phụ.
  - Nút **Open in main** (`Maximize2` / `ArrowLeftRight`): `router.push(encodeNoteHref(slug))` + `closeSplitNote()`.
  - Nút **Close split** (`X`): `closeSplitNote()`.
- **Thân `SplitPane`:**
  - Tải dữ liệu qua `fetchNotePreview(slug, controller.signal)` (hủy request cũ bằng `AbortController` khi `slug` đổi).
  - Trạng thái loading (skeleton) & lỗi / 404 (thông báo gọn + nút đóng).
  - Render `<NoteReader note={noteFromApi} notes={notes} html={data.html} backlinks={data.backlinks} onInternalLinkClick={(targetSlug) => openSplitNote(targetSlug)} />` để click wikilink bên trong `SplitPane` điều hướng ngay trong pane phụ mà không làm mất vị trí đang đọc ở pane chính.

### 3.3. Tương tác `Alt + Click`
- **`FileExplorer` (`web/src/components/layout/file-explorer.tsx`):** Khi click vào file với `event.altKey === true` (trên desktop), gọi `event.preventDefault()` và `openSplitNote(node.slug)`.
- **`NoteReader` (`web/src/components/obsidian/note-reader.tsx`):**
  - Bổ sung prop tùy chọn `onInternalLinkClick?: (slug: string) => void`.
  - Trong `handleProseClick`, khi click `a[href^="/notes/"]` (không phải unresolved):
    - Nếu `event.altKey === true` (không ở trong `SplitPane`): `event.preventDefault()` → `openSplitNote(parsedSlug)`.
    - Nếu có `onInternalLinkClick` (tức đang nằm trong `SplitPane`) và không giữ `Alt`/`Meta`/`Ctrl`: `event.preventDefault()` → `onInternalLinkClick(parsedSlug)`.

### 3.4. Đồng bộ trong `WorkspaceShell` (`web/src/components/layout/workspace-shell.tsx`)
- Gọi `syncActiveNote(currentNote.slug, currentNote.title)` trong `useEffect` mỗi khi `currentNote.slug` / `currentNote.title` thay đổi.
- Hiển thị `TabBar` phía trên khu vực đọc (desktop) và `SplitPane` khi `mounted && isDesktop && splitNoteSlug`.

---

## 4. Chiến lược kiểm thử (`web/tests/`)

1. **`web/tests/app/api/notes/[...slug]/route.test.ts`:** Kiểm tra `NoteApiResponse` trả đủ `filePath`, `frontmatter`, `wordCount`, `charCount`.
2. **`web/tests/stores/workspace-store.test.ts`:** Test `syncActiveNote` (thêm tab, cập nhật title, cắt tab không pin khi vượt 20, ghi lịch sử + cắt nhánh forward), `togglePinTab` (đưa tab pin lên đầu), `closeTab` (bảo vệ tab pin, trả về tab kế cận khi đóng tab active), `closeOtherTabs`, `goBack` / `goForward`, `openSplitNote` / `closeSplitNote` + `partialize`.
3. **`web/tests/components/layout/tab-bar.test.tsx`:** Test render tabs, disable/enable Back/Forward và điều hướng đúng slug, Pin/Unpin, đóng tab active điều hướng sang tab kế cận, nút Split Right.
4. **`web/tests/components/obsidian/split-pane.test.tsx`:** Test fetch qua `fetchNotePreview`, render `NoteReader`, click wikilink bên trong `SplitPane` gọi `openSplitNote(target)` thay vì rời trang, nút Open in main & nút Close.
5. **Xác minh cuối:** `npm test`, `npm run lint`, `npx tsc --noEmit`, `npm run build` trong `web/`.
