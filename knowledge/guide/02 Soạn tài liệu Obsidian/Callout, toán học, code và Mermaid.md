---
title: Callout, toán học, code và Mermaid
type: guide
audience: author
tags:
  - guide/obsidian
aliases:
  - Callout
  - KaTeX
  - Mermaid
---

# Callout, toán học, code và Mermaid

Để tài liệu kỹ thuật và tri thức dễ đọc, **Obsidian Lens** hỗ trợ đầy đủ các khối nội dung nâng cao dưới đây.

## 1. Hộp Callout (`> [!type]`)

Các loại phổ biến: `note`, `info`, `tip`, `warning`, `danger`, `example`, `quote`. Có thể thêm `+` (mở sẵn) hoặc `-` (thu gọn mặc định) ngay sau `]`:

```markdown
> [!tip] Mẹo viết nhanh
> Nội dung nổi bật nằm trong callout.

> [!info]- Nhấn để mở rộng chi tiết
> Callout này mặc định đóng gọn trên giao diện.
```

## 2. Công thức toán học (KaTeX)

- **Nội dòng (Inline):** đặt trong `$ ... $`, ví dụ `$E = mc^2$`.
- **Khối độc lập (Block):** đặt trong `$$ ... $$` trên các dòng riêng:

```markdown
$$
\sum_{i=1}^{n} i = \frac{n(n+1)}{2}
$$
```

## 3. Khối mã nguồn (Shiki Syntax Highlighting)

Chỉ định tên ngôn ngữ ngay sau ba dấu `` ``` `` (ví dụ `typescript`, `bash`, `yaml`, `json`) để bật tô sáng cú pháp tự động theo giao diện Sáng/Tối.

## 4. Biểu đồ Mermaid

Dùng khối code với ngôn ngữ `mermaid` để vẽ trực tiếp sơ đồ luồng (`flowchart`), tuần tự (`sequenceDiagram`), trạng thái (`stateDiagram-v2`), lớp (`classDiagram`) hoặc thực thể (`erDiagram`):

````markdown
```mermaid
flowchart LR
  A[Viết trên Obsidian] --> B[Lưu vào knowledge/]
  B --> C[Xem trên Obsidian Lens]
```
````

> [!tip] Kiểm tra hiển thị thực tế
> Xem tất cả các khối Callout, KaTeX, Code và Mermaid đang chạy trực tiếp tại [Phòng trưng bày cú pháp](../04%20Mẫu%20&%20Trưng%20bày/Phòng%20trưng%20bày%20cú%20pháp.md).

## Xem tiếp

- [Phòng trưng bày cú pháp](../04%20Mẫu%20&%20Trưng%20bày/Phòng%20trưng%20bày%20cú%20pháp.md)
- [Tạo và tổ chức Canvas](Tạo%20và%20tổ%20chức%20Canvas.md)
- [Tổ chức vault và tương thích web](Tổ%20chức%20vault%20và%20tương%20thích%20web.md)
