# Thiết kế: Giao diện Web đọc Obsidian Vault `brainspace` (Next.js + Tailwind + shadcn/ui)

**Ngày:** 2026-12-08  
**Trạng thái:** Đã duyệt thiết kế hội thoại, chờ rà soát tài liệu spec  

## 1. Mục tiêu & Phạm vi

### Mục tiêu
Xây dựng ứng dụng web đọc nội dung từ Obsidian vault `brainspace/` với:
- **Trải nghiệm Obsidian thuần túy:** Bố cục workspace giống Obsidian (Ribbon, File Explorer, Reading Pane, Right Sidebar với Outline / Local Graph / Backlinks, Quick Switcher `Ctrl/Cmd + K`), hỗ trợ đầy đủ cú pháp Obsidian (`[[wikilinks]]`, `![[embeds]]`, Callouts, Frontmatter/Tags, Code Highlighting, KaTeX/Math, Mermaid).
- **Custom giao diện thoải mái:** Dùng **Next.js (App Router + TypeScript) + Tailwind CSS + `shadcn/ui`**, quản lý state bằng **Zustand**, hỗ trợ **Dark/Light mode**, và thiết kế **Responsive Mobile-first**.
- **Sẵn sàng mở rộng:** Dữ liệu vault `brainspace/` tách biệt hoàn toàn khỏi code web `web/`, dễ dàng bổ sung Đăng nhập/Đăng xuất, AI Chatbot (RAG), hoặc triển khai lên GitLab Private & server riêng ở các giai đoạn sau.

### Ngoài phạm vi giai đoạn này
- Triển khai lên server riêng & cấu hình GitLab CI/CD.
- Hệ thống Đăng nhập/Đăng xuất, phân quyền người dùng.
- Chatbot AI / RAG.
- Thực thi trực tiếp các Obsidian desktop plugin động như DataviewJS hay Templater.

---

## 2. Kiến trúc & Cấu trúc thư mục

Tách biệt hoàn toàn giữa dữ liệu Obsidian (`brainspace/`) và ứng dụng Next.js (`web/`) trong cùng repository:

```text
obsidiandemo/
├── brainspace/                     # Obsidian vault thuần (Single Source of Truth)
│   ├── .obsidian/                  # Cấu hình Obsidian (bỏ qua khi đọc/build web)
│   ├── index.md                    # Trang chủ mặc định của Knowledge Base
│   └── ...                         # Ghi chú .md và tệp đính kèm (ảnh, pdf...)
├── web/                            # Ứng dụng Next.js (App Router + TypeScript)
│   ├── src/
│   │   ├── app/
│   │   │   ├── layout.tsx          # ThemeProvider, Font, App Shell
│   │   │   ├── page.tsx            # Trang chủ (hiển thị index.md hoặc Dashboard vault)
│   │   │   ├── notes/[[...slug]]/  # Trang đọc ghi chú Obsidian
│   │   │   └── api/assets/[...path]/ # Phục vụ ảnh/tệp đính kèm từ brainspace/
│   │   ├── components/
│   │   │   ├── ui/                 # Các component shadcn/ui (Resizable, Tabs, Sheet, Command...)
│   │   │   ├── layout/             # Ribbon, MobileHeader, FileExplorer, RightSidebar, WorkspaceShell
│   │   │   ├── obsidian/           # NoteRenderer, Callout, MermaidBlock, GraphView, BacklinksList
│   │   │   └── search/             # QuickSwitcher (Ctrl/Cmd + K)
│   │   ├── lib/
│   │   │   └── obsidian/           # Vault loader, slug/tree builder, link & backlink indexer, parser
│   │   └── stores/
│   │       └── workspace-store.ts  # Zustand store (kèm persist vào localStorage)
│   ├── package.json
│   └── vitest.config.ts
└── docs/
    └── superpowers/specs/
```

---

## 3. Luồng xử lý dữ liệu Obsidian (`src/lib/obsidian/`)

### 3.1. Vault Indexer
Đọc đệ quy thư mục `../brainspace` (bỏ qua `.obsidian/`, `.trash/`, và các thư mục/tệp bắt đầu bằng `.`):
- **Slug & Cây thư mục:** Chuẩn hóa đường dẫn tệp `.md` thành URL `/notes/<duong-dan>`. Tệp `index.md` trong một thư mục đại diện cho chính thư mục đó.
- **Frontmatter (`gray-matter`):** Đọc `title`, `tags`, `aliases`, `description`, `draft`. Nếu `draft: true`, ghi chú bị loại khỏi cây thư mục, tìm kiếm và route công khai.
- **Link & Backlink Graph:**
  - Phân giải `[[note]]`, `[[folder/note]]`, `[[note|alias]]`, `[[note#heading]]` theo quy tắc khớp của Obsidian (ưu tiên đường dẫn đầy đủ, sau đó khớp theo tên tệp duy nhất hoặc alias).
  - Tạo bản đồ **Backlinks** (`targetSlug -> danh sách sourceSlug + đoạn trích ngữ cảnh`) và dữ liệu **Graph** (`nodes`, `links`) cho cả Local Graph và Global Graph.

### 3.2. Markdown Parsing Pipeline (`unified`)
Sử dụng `unified` (`remark` + `rehype`) thay cho MDX thuần để tránh lỗi cú pháp khi ghi chú Obsidian chứa `{ }`, `< >`, hoặc LaTeX:
1. `remark-parse` + `remark-gfm` (bảng, task list `- [ ]`, strikethrough).
2. `remark-math` + `rehype-katex` (công thức LaTeX inline và block).
3. `remark-wiki-link` (với resolver trỏ tới Vault Indexer).
4. `remark-obsidian-callout` (chuyển `> [!note]`, `> [!tip]`, `> [!warning]`... thành block Callout có icon và màu theo loại).
5. `remark-rehype` + `rehype-pretty-code` (Shiki dual-theme cho Light/Dark mode).
6. **Mermaid (` ```mermaid `):** Render qua Client Component `MermaidBlock` đồng bộ theme hiện tại.
7. **Embeds (`![[ten-note]]`):** Chèn nội dung ghi chú được nhúng; giới hạn độ sâu lồng nhau tối đa **2 cấp**.

### 3.3. Phục vụ tệp đính kèm (`/api/assets/[...path]`)
- Giải quyết tham chiếu ảnh/tệp `![[anh.png]]` hoặc `![alt](./anh.png)` trong `brainspace/`.
- Kiểm tra đường dẫn đã chuẩn hóa (`path.resolve`) phải nằm bên trong `brainspace/` và không thuộc `.obsidian/` để chặn path traversal.

---

## 4. Giao diện, State & Responsive Mobile-First

### 4.1. Bố cục Obsidian với Tailwind CSS + `shadcn/ui`
- **Mobile-first (`< 768px` - mặc định):**
  - Top bar gọn: nút mở **File Explorer** (`Sheet` trượt từ trái), tiêu đề ghi chú hiện tại, nút **Tìm kiếm (`Ctrl/Cmd + K`)**, nút mở **Right Panel** (`Sheet` trượt từ phải).
  - Nội dung đọc chiếm 100% chiều rộng, padding tối ưu cho thao tác chạm.
- **Desktop (`>= 768px`):**
  - **Left Ribbon:** Thanh icon dọc ngoài cùng bên trái (Search, Global Graph, Đổi Dark/Light mode, Toggle Sidebars).
  - **Resizable 3 cột (`ResizablePanelGroup`):**
    1. **Left Sidebar:** Cây thư mục đóng/mở (`Collapsible`), lọc nhanh tệp.
    2. **Reading Pane:** Breadcrumb, Tiêu đề, Properties/Tags (`Badge`), Nội dung bài viết, và khối **Backlinks** cuối bài.
    3. **Right Sidebar (`Tabs`):**
       - `Outline`: Mục lục heading H1–H6.
       - `Local Graph`: Đồ thị liên kết xung quanh ghi chú đang mở.
       - `Backlinks`: Danh sách liên kết đến kèm ngữ cảnh.
- **Quick Switcher (`Command` dialog):** Phím tắt `Ctrl/Cmd + K` tìm theo tên ghi chú, alias, tag hoặc nội dung.

### 4.2. Quản lý State với Zustand (`useWorkspaceStore`)
Lưu trữ qua `zustand/middleware` (`persist` vào `localStorage`):
- `leftSidebarOpen: boolean`, `rightSidebarOpen: boolean`
- `rightPanelTab: 'outline' | 'graph' | 'backlinks'`
- `expandedFolders: string[]`
- `commandOpen: boolean`, `globalGraphOpen: boolean` (không persist trạng thái modal)

### 4.3. Dark Mode (`next-themes`)
- `ThemeProvider` (`attribute="class"`, mặc định `system`, hỗ trợ chuyển `light` / `dark` / `system`).
- Đồng bộ theme giữa biến CSS của `shadcn/ui`, Shiki code highlight, Mermaid và Graph View.

---

## 5. Xử lý ngoại lệ & Chiến lược kiểm thử

### Xử lý ngoại lệ
- **Wikilink chưa tồn tại (`[[note-chua-tao]]`):** Render dạng *unresolved link* (mờ, gạch chân đứt nét, không điều hướng tới 404).
- **Embed vòng lặp (`A ↔ B`):** Dừng ở độ sâu cấp 2 và hiển thị thông báo ngắn thay vì vòng lặp vô hạn.
- **Asset thiếu hoặc sai đường dẫn:** Trả về 404 an toàn; ảnh lỗi hiển thị fallback gọn.

### Kiểm thử
- **Unit tests (Vitest) cho `src/lib/obsidian/`:**
  - Parse frontmatter, lọc `draft: true`, tạo cây thư mục và slug.
  - Resolve wikilink (tên ngắn, đường dẫn, alias, heading, unresolved link).
  - Tính chính xác Backlinks và Graph edges.
  - Chặn vòng lặp embed quá 2 cấp và chặn path traversal ở asset resolver.
- **Build & UI verification:**
  - Chạy `npm run build` trong `web/` không lỗi TypeScript hay build.
  - Kiểm tra hiển thị thực tế trên viewport Mobile (`375px`) và Desktop (`1440px`) ở cả Light mode và Dark mode.
