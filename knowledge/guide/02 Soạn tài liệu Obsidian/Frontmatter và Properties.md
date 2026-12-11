---
title: Frontmatter và Properties
type: guide
audience: author
tags:
  - guide/obsidian
aliases:
  - Frontmatter
  - Properties
  - YAML
---

# Frontmatter và Properties

**Frontmatter** là khối siêu dữ liệu YAML đặt ở dòng đầu tiên của ghi chú, nằm giữa hai dấu `---`. Trên **Obsidian Lens**, khối này được hiển thị thành bảng **Properties** gọn gàng ở đầu bài viết.

## Cấu trúc chuẩn trong vault

```yaml
---
title: Tên hiển thị của ghi chú
type: guide
audience: author
tags:
  - guide/obsidian
aliases:
  - Tên ngắn
  - English Alias
date: 2026-12-11
status: published
---
```

## Ý nghĩa các thuộc tính nên dùng

- **`title`:** Tên tiêu đề rõ ràng của ghi chú.
- **`type`:** Phân loại vai trò ghi chú (`home`, `moc`, `guide`, `showcase`, `template`).
- **`audience`:** Đối tượng đọc chính (`reader`, `author`, `operator`, `all`).
- **`tags`:** Danh sách thẻ (không cần dấu `#` ở đầu khi viết trong YAML). Bộ lập chỉ mục đọc thẻ từ cả Frontmatter lẫn nội dung bài.
- **`aliases`:** Các tên gọi khác (tên ngắn, tên tiếng Anh). **Quick Switcher** (`Ctrl/Cmd + K`), bộ giải quyết `[[wiki-link]]` và **Unlinked Mentions** đều nhận diện `aliases`.

> [!warning] Lưu ý cú pháp YAML
> Khối `---` bắt buộc phải bắt đầu từ **dòng 1** của file (không có dòng trống hay ký tự phía trên) và thụt đầu dòng bằng dấu cách (Space), không dùng Tab.

## Xem tiếp

- [[Cú pháp Markdown cơ bản]]
- [[Tìm kiếm và điều hướng nhanh]]
- [[Template Ghi chú chuẩn]]
