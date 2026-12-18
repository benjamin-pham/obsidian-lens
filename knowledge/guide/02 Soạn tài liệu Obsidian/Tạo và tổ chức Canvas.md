---
title: Tạo và tổ chức Canvas
type: guide
audience: author
tags:
  - guide/obsidian
aliases:
  - JSON Canvas
  - Canvas Authoring
---

# Tạo và tổ chức Canvas

Tệp `.canvas` tuân theo đặc tả **JSON Canvas 1.0**, cho phép bạn sắp xếp ghi chú, văn bản, liên kết web và khung nhóm trên một mặt phẳng hai chiều.

## 4 loại thẻ (Node) được Obsidian Lens hỗ trợ

1. **`text`:** Chứa nội dung Markdown (tiêu đề, danh sách, wiki-link).
2. **`file`:** Trỏ tới một ghi chú `.md` hoặc tệp đính kèm trong vault (dùng đường dẫn tương đối tính từ gốc vault, ví dụ `"01 Sử dụng Obsidian Lens/MOC Sử dụng Obsidian Lens.md"`).
3. **`link`:** Trỏ tới một URL bên ngoài (`http://` hoặc `https://`).
4. **`group`:** Khung nhóm bao quanh các thẻ liên quan, có nhãn tiêu đề và màu sắc riêng.

## Cạnh nối (`edges`)

Mỗi cạnh kết nối từ `fromNode` (`fromSide`: `top` | `right` | `bottom` | `left`) tới `toNode` (`toSide`), có thể gắn mũi tên (`toEnd: "arrow"`) và nhãn mô tả (`label`).

## Mẹo bố cục Canvas dễ đọc trên cả Desktop và Web

- **Dùng `group` phân vùng rõ ràng:** Nhóm các thẻ theo vai trò hoặc giai đoạn, mỗi nhóm một màu nhất quán với Graph View.
- **Chừa khoảng cách hợp lý giữa các thẻ:** Đặt `width` khoảng `280–360px` cho thẻ ghi chú và cách nhau tối thiểu `40–80px` để đường nối không bị đè chữ.
- **Giữ kích thước vừa phải:** Canvas đóng vai trò bản đồ điều hướng dẫn về các ghi chú chi tiết thay vì nhồi toàn bộ văn bản dài vào thẻ `text`.

Bạn có thể mở [Bản đồ tổng quan.canvas](../Bản%20đồ%20tổng%20quan.canvas) để xem một ví dụ hoàn chỉnh ngay trong vault này.

## Xem tiếp

- [Xem Canvas và tệp đính kèm](../01%20Sử%20dụng%20Obsidian%20Lens/Xem%20Canvas%20và%20tệp%20đính%20kèm.md)
- [Bản đồ tổng quan.canvas](../Bản%20đồ%20tổng%20quan.canvas)
- [Tổ chức vault và tương thích web](Tổ%20chức%20vault%20và%20tương%20thích%20web.md)
