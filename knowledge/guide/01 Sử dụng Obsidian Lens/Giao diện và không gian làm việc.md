---
title: Giao diện và không gian làm việc
type: guide
audience: reader
tags:
  - guide/web
aliases:
  - Workspace
  - Giao diện web
---

# Giao diện và không gian làm việc

**Obsidian Lens** tái hiện bố cục quen thuộc của ứng dụng Obsidian ngay trên trình duyệt, ở chế độ **chỉ-đọc (read-only)** để bạn yên tâm tra cứu mà không làm thay đổi nội dung gốc.

## Các vùng chính trên màn hình Desktop

1. **Ribbon (Thanh công cụ dọc ngoài cùng bên trái):** Chứa nút mở nhanh **Quick Switcher** (`Ctrl/Cmd + K`), mở **Global Graph** (`Ctrl/Cmd + G`) và nút chuyển đổi giao diện Sáng/Tối.
2. **Left Sidebar (Thanh bên trái):** Gồm 3 tab:
   - **File Explorer:** Cây thư mục và danh sách toàn bộ ghi chú, tệp `.canvas` trong vault hiện tại.
   - **Search:** Tìm kiếm toàn văn (`Ctrl/Cmd + Shift + F`).
   - **Bookmarks:** Danh sách các ghi chú đã đánh dấu sao để mở lại nhanh.
3. **Khu vực đọc trung tâm (Main Workspace):**
   - **Tab Bar:** Mở nhiều ghi chú cùng lúc dạng thẻ tab, hỗ trợ **ghim tab (Pin)**, mở danh sách các tab đang mở và nút **Quay lại / Đi tới** theo lịch sử duyệt.
   - **Empty Tab State:** Khi chưa mở ghi chú nào, màn hình hiển thị gợi ý phím tắt nhanh (`Ctrl+K`, `Ctrl+G`).
   - **Breadcrumb & Properties:** Đầu mỗi ghi chú hiển thị đường dẫn thư mục và bảng thuộc tính YAML (Frontmatter) có thể thu gọn.
4. **Right Sidebar (Thanh bên phải):** Gồm các tab thông tin ngữ cảnh cho ghi chú đang mở:
   - **Outline:** Mục lục các tiêu đề (`H1`–`H6`) của ghi chú đang đọc (mở mặc định).
   - **Local Graph:** Đồ thị liên kết xung quanh ghi chú hiện tại.
   - **Backlinks & Outgoing:** Hai tab tách biệt liệt kê liên kết trỏ tới (`Backlinks`) và liên kết đi ra (`Outgoing`), kèm danh sách **Unlinked Mentions**.
   - **Tags:** Danh sách thẻ trong vault, hỗ trợ lọc theo nhánh phân cấp.
   - **Chat (tùy chọn):** Trợ lý **Vault Agent Chat** (hiển thị khi server bật `AGENT_ENABLED=1`).
5. **Status Bar & Vault Switcher:** Hiển thị bộ chuyển nhanh giữa các vault (`/v/<vault>`) và thông tin trạng thái đọc.

## Giao diện Mobile

Trên màn hình nhỏ, hai thanh bên trái/phải tự động thu gọn thành ngăn kéo trượt (**Mobile Header** có nút mở menu trái và bảng thông tin phải) để tối ưu diện tích đọc.

> [!note] Lưu trữ trạng thái trên trình duyệt
> Trạng thái đóng/mở sidebar, tab đang mở, tab đang chọn, **Bookmarks** và cấu hình **Graph View** trên web được lưu trực tiếp trong `localStorage` của trình duyệt — độc lập với thư mục `.obsidian/` của vault.

## Xem tiếp

- [Tìm kiếm và điều hướng nhanh](Tìm%20kiếm%20và%20điều%20hướng%20nhanh.md)
- [Phím tắt và mẹo thao tác](Phím%20tắt%20và%20mẹo%20thao%20tác.md)
- [Tổ chức vault và tương thích web](../02%20Soạn%20tài%20liệu%20Obsidian/Tổ%20chức%20vault%20và%20tương%20thích%20web.md)
