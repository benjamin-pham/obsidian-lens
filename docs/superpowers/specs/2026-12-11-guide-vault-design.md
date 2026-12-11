# Thiết kế Vault Hướng dẫn Sử dụng Obsidian Lens & Soạn tài liệu Obsidian (`knowledge/guide/`)

**Ngày:** 2026-12-11  
**Phạm vi:** Tạo vault tài liệu chính thức `knowledge/guide/` (truy cập qua `/v/guide`) và cấu hình Git để chỉ track riêng vault này trong `knowledge/`.

---

## 1. Mục tiêu & Đối tượng phục vụ

Vault `knowledge/guide/` đóng vai trò bộ tài liệu hướng dẫn toàn diện kiêm môi trường trải nghiệm trực tiếp cho **Obsidian Lens** (`obsidian-web`), phục vụ đầy đủ 3 nhóm người dùng:

1. **Người đọc trên web (Readers):** Sử dụng giao diện Obsidian Lens để đọc ghi chú, tìm kiếm, duyệt Canvas, khám phá Graph View và hỏi đáp với Vault Agent Chat.
2. **Người soạn tài liệu (Authors):** Viết ghi chú Markdown, liên kết, properties, callout, công thức toán, Mermaid, Canvas trên Obsidian sao cho hiển thị chuẩn và tối ưu trên Obsidian Lens.
3. **Người cài đặt & vận hành (Operators):** Cài đặt cục bộ, tổ chức đa vault trong `knowledge/`, cấu hình Vault Agent Chat và nắm rõ các giới hạn bảo mật.

**Ngôn ngữ:** Tiếng Việt hoàn toàn. Các thuật ngữ chuẩn của Obsidian và giao diện (như *Quick Switcher*, *Backlinks*, *Unlinked Mentions*, *Frontmatter*, *Callout*, *Canvas*, *Graph View*, *Local/Global Graph*, *Bookmarks*) được giữ nguyên tiếng Anh kèm giải thích tiếng Việt.

**Tiêu chí thành công:**
- Vault hiển thị ngay trong trang chọn vault (`/`) và mở đầy đủ tại `/v/guide`.
- Mọi tính năng cốt lõi của Obsidian Lens đều có hướng dẫn chính xác theo mã nguồn hiện tại và có ví dụ trực tiếp trong `04 Mẫu & Trưng bày/`.
- Không có wiki-link hỏng, embed hỏng, JSON Canvas lỗi hay ghi chú mồ côi ngoài ý muốn.
- Chỉ riêng `knowledge/guide/` được Git theo dõi; các vault khác trong `knowledge/` (như `knowledge/demo/`) vẫn bị ignore.

---

## 2. Cấu hình Git Tracking

Hiện tại `.gitignore` ở thư mục gốc đang chứa dòng `knowledge/`, khiến toàn bộ thư mục con không thể un-ignore.

Thay đổi cần thực hiện:
1. Trong `.gitignore` ở thư mục gốc, đổi:
   ```gitignore
   knowledge/
   ```
   thành:
   ```gitignore
   knowledge/*
   !knowledge/guide/
   ```
2. Tạo `knowledge/guide/.gitignore` để loại trừ các file trạng thái cục bộ sinh ra khi người dùng mở vault bằng ứng dụng Obsidian Desktop:
   ```gitignore
   .obsidian/workspace.json
   .obsidian/workspace-mobile.json
   .obsidian/plugins/
   .obsidian/user/
   .DS_Store
   Thumbs.db
   ```

---

## 3. Kiến trúc thư mục & Danh sách tài liệu

Vault được tổ chức theo mô hình **4 trụ cột theo vai trò & hành trình** kết hợp trang chủ và Canvas tổng quan ở thư mục gốc:

```text
knowledge/guide/
├── .gitignore
├── .obsidian/
│   ├── app.json
│   ├── bookmarks.json
│   ├── core-plugins.json
│   ├── graph.json
│   └── templates.json
├── Bắt đầu ở đây.md
├── Bản đồ tổng quan.canvas
│
├── 01 Sử dụng Obsidian Lens/
│   ├── MOC Sử dụng Obsidian Lens.md
│   ├── Giao diện và không gian làm việc.md
│   ├── Tìm kiếm và điều hướng nhanh.md
│   ├── Khám phá Graph View.md
│   ├── Xem Canvas và tệp đính kèm.md
│   ├── Sử dụng Vault Agent Chat.md
│   └── Phím tắt và mẹo thao tác.md
│
├── 02 Soạn tài liệu Obsidian/
│   ├── MOC Soạn tài liệu Obsidian.md
│   ├── Cú pháp Markdown cơ bản.md
│   ├── Liên kết, thẻ và nhúng nội dung.md
│   ├── Frontmatter và Properties.md
│   ├── Callout, toán học, code và Mermaid.md
│   ├── Tạo và tổ chức Canvas.md
│   └── Tổ chức vault và tương thích web.md
│
├── 03 Cài đặt & Vận hành/
│   ├── MOC Cài đặt và Vận hành.md
│   ├── Cài đặt và chạy cục bộ.md
│   ├── Quản lý đa vault.md
│   └── Cấu hình Vault Agent Chat và bảo mật.md
│
└── 04 Mẫu & Trưng bày/
    ├── Phòng trưng bày cú pháp.md
    ├── Đoạn trích mẫu để nhúng.md
    ├── Attachments/
    │   └── kien-truc-obsidian-lens.svg
    └── Templates/
        ├── Template Ghi chú chuẩn.md
        ├── Template MOC.md
        └── Template Hướng dẫn từng bước.md
```

---

## 4. Đặc tả nội dung theo từng khu vực

### 4.1. Thư mục gốc
- **`Bắt đầu ở đây.md`**: Cổng vào của vault. Giới thiệu ngắn về Obsidian Lens, phân luồng 3 lộ trình đọc (Người đọc / Người viết / Người vận hành), dẫn tới 3 MOC, `Bản đồ tổng quan.canvas` và `Phòng trưng bày cú pháp.md`.
- **`Bản đồ tổng quan.canvas`**: Tệp JSON Canvas 1.0 gồm:
  - 1 thẻ `file` trung tâm trỏ tới `Bắt đầu ở đây.md`.
  - 4 khung `group` có màu riêng biệt tương ứng 4 thư mục (`01`, `02`, `03`, `04`).
  - Trong mỗi khung có các thẻ `file` trỏ tới MOC và bài trọng tâm, kèm 1 thẻ `text` tóm tắt mục đích khu vực.
  - Các cạnh (`edges`) có mũi tên thể hiện dòng chảy **Đọc → Viết → Vận hành → Thực hành**.

### 4.2. `01 Sử dụng Obsidian Lens/` (Người đọc trên web)
- **`MOC Sử dụng Obsidian Lens.md`**: Mục lục dẫn tới 6 bài hướng dẫn đọc/tra cứu.
- **`Giao diện và không gian làm việc.md`**: Giải thích Ribbon, Sidebar trái (File Explorer, Search, Bookmarks), khu vực đọc trung tâm với thanh Tab (mở nhiều tab, ghim tab, danh sách tab đang mở, lịch sử quay lại/đi tới), Sidebar phải (Local Graph, Backlinks/Outgoing Links, Tags, Chat), thanh trạng thái, bộ chuyển Vault (Vault Switcher) và giao diện Mobile. Ghi rõ trạng thái bố cục, Bookmarks và cài đặt Graph được lưu trong `localStorage` của trình duyệt.
- **`Tìm kiếm và điều hướng nhanh.md`**: Quick Switcher (`Ctrl/Cmd + K`), tìm kiếm toàn văn (`Ctrl/Cmd + Shift + F`), Bookmarks trên trình duyệt, Tag Pane (hỗ trợ thẻ phân cấp `#nhóm/con`), Backlinks, Unlinked Mentions, Outgoing Links, Breadcrumb và xem trước ghi chú khi di chuột (Hover Preview).
- **`Khám phá Graph View.md`**: Phân biệt Local Graph (sidebar phải, chỉnh độ sâu 1–3, hướng liên kết vào/ra) và Global Graph (`Ctrl/Cmd + G`). Hướng dẫn cú pháp lọc query chuẩn mà `graph-filter.ts` hỗ trợ (`#tag`, `tag:`, `path:`, `file:`, từ khóa tự do, dấu ngoặc kép cho cụm có khoảng trắng, ẩn/hiện node mồ côi), nhóm màu (Color Groups), điều chỉnh lực vật lý và xem trước ghi chú bằng `Ctrl/Cmd + Hover`.
- **`Xem Canvas và tệp đính kèm.md`**: Thao tác kéo (pan), thu phóng (zoom, `Ctrl/Cmd + cuộn chuột`), mở ghi chú từ thẻ Canvas; phóng to ảnh bằng Lightbox; xem PDF, nghe Audio (`.mp3`, `.wav`, `.ogg`) và xem Video (`.mp4`, `.webm`) trực tiếp.
- **`Sử dụng Vault Agent Chat.md`**: Cách mở tab `Chat` ở sidebar phải (khi server bật `AGENT_ENABLED=1`), chọn engine (`Claude Code` / `Codex`) và model, hỏi đáp trong phạm vi vault, theo dõi tiến trình tra cứu (Trail mini-graph), xem khối nguồn tham khảo (Sources) và tự động mở ghi chú kèm đánh dấu đoạn trích, mục lục câu hỏi (Chat Outline), nút dừng giữa chừng và quản lý lịch sử hội thoại (`Chat history`: mở lại, tiếp tục phiên, đổi tên, xóa — lưu tối đa 30 phiên mỗi vault trong `localStorage`).
- **`Phím tắt và mẹo thao tác.md`**: Bảng tổng hợp các phím tắt thực tế có trong mã nguồn (`Ctrl/Cmd + K`, `Ctrl/Cmd + Shift + F`, `Ctrl/Cmd + G`, `Ctrl/Cmd + Hover` trên Graph, `Ctrl/Cmd + Scroll` trên Canvas, `Esc` đóng hộp thoại/Lightbox) cùng các mẹo duyệt nhanh.

### 4.3. `02 Soạn tài liệu Obsidian/` (Người viết tài liệu)
- **`MOC Soạn tài liệu Obsidian.md`**: Mục lục dẫn tới 6 bài soạn tài liệu và liên kết tới `Templates/`.
- **`Cú pháp Markdown cơ bản.md`**: Tiêu đề `#`–`######`, in đậm/nghiêng/gạch ngang, `==highlight==`, trích dẫn (`>`), danh sách có/không thứ tự, Task list (`- [ ]` / `- [x]`), bảng GFM, chú thích cuối trang (footnote), đường kẻ ngang và ghi chú ẩn của Obsidian (`%%comment%%` — bị loại bỏ khi hiển thị trên web).
- **`Liên kết, thẻ và nhúng nội dung.md`**: Wiki-link `[[Tên ghi chú]]`, đặt tên hiển thị `[[Tên ghi chú|Nhãn]]`, liên kết tới tiêu đề `[[Ghi chú#Tiêu đề]]`, liên kết tới khối `[[Ghi chú#^block-id]]`, nhúng nội dung bằng `![[...]]` (toàn bài, theo tiêu đề, theo block, tệp ảnh/PDF/audio/video), thẻ `#tag` và thẻ lồng nhau `#cha/con`.
- **`Frontmatter và Properties.md`**: Cách viết khối YAML `---` ở đầu file, các kiểu thuộc tính thường dùng (`title`, `tags`, `aliases`, `type`, `date`, `status`, danh sách, liên kết), cách `aliases` giúp tìm nhanh trong Quick Switcher và giải quyết wiki-link.
- **`Callout, toán học, code và Mermaid.md`**: Cú pháp Callout (`> [!note]`, `tip`, `info`, `warning`, `danger`, `example`, `quote`, gấp gọn `+`/`-`), công thức toán KaTeX (`$...$` inline và `$$...$$` block), khối mã nguồn có tô sáng cú pháp Shiki (kèm chỉ định ngôn ngữ), và biểu đồ Mermaid (`flowchart`, `sequenceDiagram`, `stateDiagram-v2`, `erDiagram`, v.v.).
- **`Tạo và tổ chức Canvas.md`**: Cấu trúc JSON Canvas 1.0 (`.canvas`), 4 loại node được Obsidian Lens hỗ trợ (`text`, `file`, `link`, `group`), cạnh nối (`edges`, `fromSide`/`toSide`, mũi tên, nhãn) và mẹo bố cục Canvas dễ đọc trên cả Obsidian Desktop lẫn trình duyệt.
- **`Tổ chức vault và tương thích web.md`**: Quy ước đặt tên file/thư mục, gom tệp đính kèm vào `Attachments/`, thiết kế cấu trúc MOC để tránh ghi chú mồ côi. Nêu rõ các điểm tương thích & giới hạn thực tế của Obsidian Lens:
  - Ứng dụng là **chỉ-đọc (read-only)**; chỉnh sửa diễn ra trong Obsidian hoặc trình soạn thảo rồi web tự cập nhật.
  - Thư mục `.obsidian/` bị bộ lập chỉ mục web bỏ qua (Bookmarks và cài đặt Graph trên web lưu ở `localStorage`).
  - Giới hạn nhúng an toàn: độ sâu nhúng tối đa **2 cấp**, tối đa **100 embed/lần render**, giới hạn dung lượng HTML nhúng **5 MB**.
  - Các plugin cộng đồng (như Dataview, Templater động) không chạy trên web — nên viết nội dung Markdown tĩnh chuẩn.

### 4.4. `03 Cài đặt & Vận hành/` (Người cài đặt & quản trị)
- **`MOC Cài đặt và Vận hành.md`**: Mục lục cho phần kỹ thuật/vận hành.
- **`Cài đặt và chạy cục bộ.md`**: Yêu cầu Node.js >= 20, lý do bắt buộc chạy lệnh bên trong thư mục `web/` (vì `vault-registry.ts` phân giải `../knowledge`), các bước `npm ci` → `npm run dev` / `npm run build` & `npm run start`, bảng lệnh thường dùng (`lint`, `test`, `audit:deps`, `bench:vault`, `agent:smoke`).
- **`Quản lý đa vault.md`**: Cách thêm vault mới (tạo thư mục con trực tiếp trong `knowledge/`, không bắt đầu bằng dấu `.`), định tuyến `/v/<tên-vault>` và `/v/<tên-vault>/notes/<slug>`, cơ chế `vault-registry.ts` tự quét lại danh sách vault và file watcher tự cập nhật chỉ mục khi nội dung thay đổi.
- **`Cấu hình Vault Agent Chat và bảo mật.md`**: Cách bật `AGENT_ENABLED=1`, bảng đầy đủ các biến môi trường (`AGENT_CLAUDE_BIN`, `AGENT_CODEX_BIN`, `AGENT_CLAUDE_MODELS`, `AGENT_CODEX_MODELS`, `AGENT_MCP_BASE_URL`), kiểm tra nhanh bằng `npm run agent:smoke`, cảnh báo **chỉ dùng nội bộ** (CLI chạy bằng tài khoản của server), giới hạn an toàn (tối đa 2 lượt chạy đồng thời, timeout 180 giây, chỉ đọc qua MCP, không shell/không ghi file) và cơ chế bảo mật chung của web (CSP tĩnh cho trang, CSP riêng cho `/api/v/<vault>/assets/*`, lọc tài nguyên từ xa trong chat HTML).

### 4.5. `04 Mẫu & Trưng bày/` (Trải nghiệm trực tiếp)
- **`Phòng trưng bày cú pháp.md`**: Trang thực hành tổng hợp trưng bày trực tiếp toàn bộ cú pháp được hỗ trợ (Headings, nhấn mạnh, `==highlight==`, comment `%%...%%`, GFM table, task list, footnote, các loại Callout + callout đóng/mở, code block nhiều ngôn ngữ, KaTeX inline/block, Mermaid flowchart & sequence, wiki-link alias/heading, nhúng trực tiếp từ `Đoạn trích mẫu để nhúng.md` theo cả `#heading` và `#^doan-mau`, và nhúng ảnh `![[kien-truc-obsidian-lens.svg]]` để kiểm tra Lightbox). Cuối bài dẫn tới các mẫu trong `Templates/`.
- **`Đoạn trích mẫu để nhúng.md`**: Ghi chú ngắn chứa một tiêu đề mẫu (`## Phần nhúng theo tiêu đề`) và một đoạn có block ID (`^doan-mau`) để minh họa tính năng embed thực tế mà không gây lỗi đệ quy.
- **`Attachments/kien-truc-obsidian-lens.svg`**: Ảnh SVG vẽ gọn, rõ nét minh họa luồng `knowledge/<vault>/ → Vault Indexer & Parser → Obsidian Lens Web UI (+ Vault Agent MCP)` với nền tương thích sáng/tối.
- **`Templates/`**: 3 mẫu sẵn sàng sao chép (`Template Ghi chú chuẩn.md`, `Template MOC.md`, `Template Hướng dẫn từng bước.md`), sử dụng YAML frontmatter chuẩn và chú thích hướng dẫn ngắn gọn (dùng cú pháp placeholder văn bản rõ ràng thay vì mã plugin động).

### 4.6. Cấu hình `.obsidian/` (cho Obsidian Desktop)
- `app.json`: Cấu hình thư mục đính kèm `04 Mẫu & Trưng bày/Attachments`, dùng wiki-link.
- `core-plugins.json`: Bật các core plugin tương ứng (file-explorer, global-search, switcher, graph, backlink, outgoing-link, tag-pane, page-preview, templates, bookmarks, canvas, outline).
- `templates.json`: Trỏ thư mục mẫu tới `04 Mẫu & Trưng bày/Templates`.
- `bookmarks.json`: Ghim sẵn `Bắt đầu ở đây.md`, `Bản đồ tổng quan.canvas`, `Phòng trưng bày cú pháp.md`.
- `graph.json`: Định nghĩa 4 nhóm màu tương ứng với 4 thư mục `path:"01 Sử dụng Obsidian Lens"`, `path:"02 Soạn tài liệu Obsidian"`, `path:"03 Cài đặt & Vận hành"`, `path:"04 Mẫu & Trưng bày"`.

---

## 5. Quy ước Frontmatter, Tag & Liên kết

- **Frontmatter chuẩn trên mọi ghi chú:**
  ```yaml
  ---
  title: Tên hiển thị của ghi chú
  type: guide # home | moc | guide | showcase | template
  audience: reader # reader | author | operator | all
  tags:
    - guide/web
  aliases:
    - Tên ngắn hoặc tên tiếng Anh
  ---
  ```
- **Hệ thống thẻ phân cấp:** `#guide/web`, `#guide/obsidian`, `#guide/ops`, `#guide/showcase`, `#moc`, `#template`.
- **Liên kết chống mồ côi:**
  - `Bắt đầu ở đây.md` → 3 MOC + `Phòng trưng bày cú pháp.md` + `Bản đồ tổng quan.canvas`.
  - Mỗi MOC → toàn bộ ghi chú trong thư mục của nó (và `MOC Soạn tài liệu Obsidian.md` + `Phòng trưng bày cú pháp.md` dẫn tới 3 file trong `Templates/`).
  - Các bài tương ứng giữa `01` và `02` liên kết chéo nhau.
  - Cuối mỗi bài đều có mục `## Xem tiếp`.

---

## 6. Chiến lược kiểm chứng

Sau khi tạo xong toàn bộ vault và cập nhật `.gitignore`:

1. **Kiểm chứng nạp & parse vault bằng mã nguồn thật của `web/`:**
   - Thêm test hoặc chạy kiểm chứng thông qua `listVaults()`, `getVaultIndex("guide")`, `parseNoteMarkdown()`, `parseCanvasFile()` để xác nhận:
     - `guide` xuất hiện trong danh sách vault.
     - 100% ghi chú Markdown parse thành công; không có wiki-link nội bộ chưa phân giải (ngoài code block); không có embed lỗi hay thông báo `Embed limit reached`.
     - `Bản đồ tổng quan.canvas` parse hợp lệ, mọi node `file` phân giải được đúng ghi chú/tệp tồn tại, mọi cạnh tham chiếu đúng node ID.
     - Toàn bộ ghi chú đều có ít nhất 1 liên kết vào hoặc ra (0 orphan nodes ngoài ý muốn).
2. **Kiểm chứng bộ test dự án:**
   - Chạy `npm test` trong `web/` — tất cả test đều pass.
3. **Kiểm chứng Git:**
   - Chạy `git status --ignored` / `git status` — xác nhận chỉ `.gitignore`, file spec và các file thuộc `knowledge/guide/` (không có `workspace.json`) được nhận diện; `knowledge/demo/` vẫn nằm trong danh sách bị ignore.
