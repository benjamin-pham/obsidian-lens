---
title: Phòng trưng bày cú pháp
type: showcase
audience: all
tags:
  - guide/showcase
aliases:
  - Syntax Showcase
  - Showcase
---

# Phòng trưng bày cú pháp

Trang này trình diễn **trực tiếp** toàn bộ các định dạng Markdown, Callout, toán học, mã nguồn, biểu đồ, nhúng nội dung (`Embed`) và ảnh SVG mà **Obsidian Lens** hỗ trợ.

## 1. Định dạng văn bản, Highlight & Comment ẩn

- **Chữ đậm**, *chữ nghiêng*, ~~gạch ngang~~, `mã nội dòng`, và ==đoạn được tô sáng==.
- Dòng dưới đây có chứa một ghi chú ẩn `%%...%%` (sẽ bị ẩn hoàn toàn khi đọc trên web):

%%Ghi chú ẩn này sẽ không hiển thị trên Obsidian Lens%%

## 2. Danh sách, Task list, Bảng & Footnote

- [x] Đọc [[Bắt đầu ở đây]]
- [x] Khám phá [[Bản đồ tổng quan.canvas]]
- [ ] Thử bấm `Ctrl/Cmd + K` để mở Quick Switcher

| Thành phần | Công nghệ / Thư viện | Trạng thái trên Web |
| --- | --- | --- |
| Markdown & GFM | `unified` / `remark-gfm` | Hỗ trợ đầy đủ[^1] |
| Công thức toán | `remark-math` + `rehype-katex` | Hỗ trợ inline & block |
| Tô sáng code | `rehype-pretty-code` (Shiki) | Tự động theo theme |
| Biểu đồ | Mermaid | Render trực tiếp trên trình duyệt |

[^1]: Tham khảo chi tiết cách viết tại [[Cú pháp Markdown cơ bản]].

## 3. Hộp Callout

> [!note] Ghi chú thông thường
> Callout giúp làm nổi bật thông tin quan trọng trong tài liệu.

> [!tip] Mẹo hay
> Bạn có thể kết hợp wiki-link như [[Khám phá Graph View]] ngay bên trong Callout.

> [!warning] Cảnh báo tương thích
> Không dùng plugin động như Dataview vì Obsidian Lens là ứng dụng chỉ-đọc.

> [!info]- Callout thu gọn mặc định (bấm để mở)
> Nội dung chi tiết được giấu gọn để trang tài liệu luôn thoáng mắt.

## 4. Khối mã nguồn (Shiki)

```typescript
export function greetVault(vaultName: string): string {
  return `Đang mở vault: /v/${vaultName}`;
}
```

```bash
cd web
npm run dev
```

## 5. Công thức toán học (KaTeX)

Công thức nội dòng: $E = mc^2$ và định lý Pythagoras $a^2 + b^2 = c^2$.

Công thức khối:

$$
\sum_{i=1}^{n} i = \frac{n(n+1)}{2}
$$

## 6. Biểu đồ Mermaid

```mermaid
flowchart LR
  A["Soạn trong Obsidian"] --> B["Lưu vào knowledge/guide/"]
  B --> C["Obsidian Lens Indexer"]
  C --> D["Đọc trên Web / Graph / Canvas"]
```

```mermaid
sequenceDiagram
  participant U as Người đọc
  participant W as Obsidian Lens
  participant A as Vault Agent
  U->>W: Đặt câu hỏi trong tab Chat
  W->>A: Gọi MCP chỉ-đọc trong vault
  A-->>W: Trả lời + danh sách Sources
  W-->>U: Mở ghi chú & highlight trích dẫn
```

## 7. Liên kết & Nhúng nội dung trực tiếp (`Embed`)

- Liên kết có nhãn tùy chỉnh: [[Tìm kiếm và điều hướng nhanh|Hướng dẫn tìm kiếm nhanh]]
- Liên kết tới tiêu đề cụ thể: [[Đoạn trích mẫu để nhúng#Phần nhúng theo tiêu đề]]

**Nhúng theo tiêu đề (`![[Đoạn trích mẫu để nhúng#Phần nhúng theo tiêu đề]]`):**

![[Đoạn trích mẫu để nhúng#Phần nhúng theo tiêu đề]]

**Nhúng theo Block ID (`![[Đoạn trích mẫu để nhúng#^doan-mau]]`):**

![[Đoạn trích mẫu để nhúng#^doan-mau]]

## 8. Ảnh SVG & Thử nghiệm Lightbox

Bấm trực tiếp vào sơ đồ bên dưới để mở chế độ phóng to **Lightbox** (nhấn `Esc` để đóng):

![[kien-truc-obsidian-lens.svg]]

## 9. Bộ mẫu (Templates) sẵn dùng

- [[Template Ghi chú chuẩn]]
- [[Template MOC]]
- [[Template Hướng dẫn từng bước]]

## Xem tiếp

- [[Bắt đầu ở đây]]
- [[MOC Soạn tài liệu Obsidian]]
- [[Xem Canvas và tệp đính kèm]]
