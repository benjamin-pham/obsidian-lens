---
title: Cú pháp Markdown cơ bản
type: guide
audience: author
tags:
  - guide/obsidian
aliases:
  - Markdown Basics
  - Cú pháp Markdown
---

# Cú pháp Markdown cơ bản

**Obsidian Lens** sử dụng chuẩn Markdown mở rộng kiểu **GFM (GitHub Flavored Markdown)** kết hợp các cú pháp đặc trưng của Obsidian.

## 1. Tiêu đề & Phân cấp

Dùng từ 1 đến 6 dấu `#` ở đầu dòng:

```markdown
# Tiêu đề cấp 1
## Tiêu đề cấp 2
### Tiêu đề cấp 3
```

## 2. Định dạng chữ & Đánh dấu

- `**chữ đậm**` → **chữ đậm**
- `*chữ nghiêng*` → *chữ nghiêng*
- `~~gạch ngang~~` → ~~gạch ngang~~
- `==tô sáng==` → ==tô sáng== (Obsidian highlight)
- `` `mã nội dòng` `` → `mã nội dòng`

## 3. Danh sách, Task list & Trích dẫn

```markdown
- Mục không thứ tự
  - Mục con
1. Mục có thứ tự
2. Mục thứ hai

- [ ] Việc chưa làm
- [x] Việc đã hoàn thành

> Đoạn trích dẫn (blockquote)
```

## 4. Bảng (GFM Table) & Footnote

```markdown
| Cột 1 | Cột 2 |
| --- | --- |
| Giá trị A | Giá trị B |

Một câu có chú thích cuối trang[^1].

[^1]: Nội dung chú thích ở cuối ghi chú.
```

## 5. Đường kẻ ngang & Comment ẩn (`%%...%%`)

- Dùng `---` trên một dòng riêng để tạo đường kẻ phân cách.
- Đặt ghi chú nháp của tác giả trong cặp `%%...%%`:

```markdown
%%Ghi chú riêng cho tác giả — sẽ bị loại bỏ hoàn toàn khi hiển thị trên Obsidian Lens.%%
```

> [!tip] Xem kết quả trực tiếp
> Toàn bộ các cú pháp trên đều đang được trình diễn thực tế tại [Phòng trưng bày cú pháp](../04%20Mẫu%20&%20Trưng%20bày/Phòng%20trưng%20bày%20cú%20pháp.md).

## Xem tiếp

- [Liên kết, thẻ và nhúng nội dung](Liên%20kết,%20thẻ%20và%20nhúng%20nội%20dung.md)
- [Callout, toán học, code và Mermaid](Callout,%20toán%20học,%20code%20và%20Mermaid.md)
- [Phòng trưng bày cú pháp](../04%20Mẫu%20&%20Trưng%20bày/Phòng%20trưng%20bày%20cú%20pháp.md)
