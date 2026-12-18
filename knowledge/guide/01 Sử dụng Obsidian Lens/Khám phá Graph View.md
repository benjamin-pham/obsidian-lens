---
title: Khám phá Graph View
type: guide
audience: reader
tags:
  - guide/web
aliases:
  - Graph View
  - Local Graph
  - Global Graph
---

# Khám phá Graph View

**Graph View** trực quan hóa mạng lưới kết nối giữa các ghi chú, Canvas và thẻ trong vault bằng WebGL mượt mà.

## Local Graph vs Global Graph

| Chế độ | Vị trí | Mục đích |
| --- | --- | --- |
| **Local Graph** | Sidebar phải | Chỉ hiển thị các nút xung quanh ghi chú đang mở. Cho phép chỉnh độ sâu (**Depth** `1` / `2` / `3`) và bật/tắt hướng **Incoming** (trỏ vào) / **Outgoing** (trỏ ra). |
| **Global Graph** | Toàn màn hình (`Ctrl/Cmd + G`) | Hiển thị toàn bộ mạng lưới tri thức của cả vault. Phù hợp để nhìn bức tranh tổng thể và lọc cụm chủ đề. |

## Cú pháp bộ lọc (Search Query)

Ô tìm kiếm trong bảng cài đặt Graph hỗ trợ cú pháp lọc kiểu Obsidian (phân tách nhiều điều kiện bằng khoảng trắng; dùng dấu ngoặc kép `"..."` cho cụm có khoảng trắng):

- `#ten-the` hoặc `tag:ten-the` — Lọc các ghi chú có thẻ khớp (bao gồm cả thẻ con, ví dụ `#guide` khớp `#guide/web`).
- `path:thu-muc` — Lọc theo đường dẫn thư mục hoặc slug (ví dụ `path:"01 Sử dụng Obsidian Lens"`).
- `file:ten-file` — Lọc theo tên hiển thị (tiêu đề) của ghi chú hoặc thẻ.
- `từ khóa` — Lọc tự do theo tên, slug hoặc đường dẫn chứa từ khóa.
- **Show Orphans:** Bật/tắt các ghi chú cô lập không có liên kết nào.

## Nhóm màu (Color Groups) & Lực vật lý (Forces)

- **Color Groups:** Gán màu riêng cho từng truy vấn (ví dụ tô màu riêng cho từng thư mục hoặc từng `#tag`) để phân biệt các cụm chủ đề ngay trên đồ thị.
- **Forces:** Điều chỉnh lực hút về tâm, lực đẩy giữa các nút, lực liên kết và khoảng cách liên kết để đồ thị thoáng hoặc chặt theo ý muốn.

## Xem trước ghi chú bằng `Ctrl/Cmd + Hover`

Khi đang di chuột qua một nút ghi chú trên đồ thị, giữ phím `Ctrl` (Windows/Linux) hoặc `Cmd` (macOS) để bật **Graph Node Preview** — xem nhanh nội dung ghi chú ngay tại chỗ trước khi bấm mở.

## Xem tiếp

- [Bản đồ tổng quan.canvas](../Bản%20đồ%20tổng%20quan.canvas)
- [Liên kết, thẻ và nhúng nội dung](../02%20Soạn%20tài%20liệu%20Obsidian/Liên%20kết,%20thẻ%20và%20nhúng%20nội%20dung.md)
- [Phím tắt và mẹo thao tác](Phím%20tắt%20và%20mẹo%20thao%20tác.md)
