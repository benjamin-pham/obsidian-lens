---
title: Tổ chức vault và tương thích web
type: guide
audience: author
tags:
  - guide/obsidian
aliases:
  - Vault Organization
  - Web Compatibility
---

# Tổ chức vault và tương thích web

Để một vault vừa gọn gàng khi soạn trong Obsidian Desktop, vừa hiển thị ổn định và an toàn trên **Obsidian Lens**, hãy lưu ý các quy tắc và giới hạn dưới đây.

## 1. Quy ước tổ chức thư mục

- **Đánh số thư mục chính (`01 ...`, `02 ...`):** Giúp cây thư mục (File Explorer) sắp xếp đúng trình tự đọc.
- **Gom tệp đính kèm vào `Attachments/`:** Đặt ảnh, PDF, audio, video vào thư mục riêng (như `04 Mẫu & Trưng bày/Attachments/`) để không làm rối danh sách ghi chú.
- **Dùng MOC (Map of Content) chống ghi chú mồ côi:** Mỗi thư mục nên có một ghi chú `MOC ...` dẫn tới toàn bộ bài con, và cuối mỗi bài có mục `## Xem tiếp`.

## 2. Những điểm cần biết về tương thích Web

| Khía cạnh | Hành vi trên Obsidian Lens | Khuyến nghị cho tác giả |
| --- | --- | --- |
| **Quyền chỉnh sửa** | Chỉ-đọc (read-only) | Soạn và sửa file trên Obsidian hoặc editor; web tự cập nhật qua file watcher |
| **Thư mục `.obsidian/`** | Bị bộ lập chỉ mục web bỏ qua | Bookmarks và cài đặt Graph trên web lưu trong `localStorage` của trình duyệt |
| **Độ sâu nhúng (Embed)** | Tối đa **2 cấp** lồng nhau | Tránh nhúng dây chuyền quá 2 tầng `A -> B -> C` |
| **Số lượng & dung lượng Embed** | Tối đa **100 embed** / lần render và **5 MB** HTML | Tách bài quá dài thành nhiều ghi chú nhỏ liên kết bằng `[[...]]` |
| **Plugin cộng đồng** | Không thực thi trên web (ví dụ Dataview, Templater động) | Viết nội dung Markdown tĩnh chuẩn; dùng placeholder văn bản trong Templates |
| **Tệp ẩn / ngoài vault** | Các đường dẫn bắt đầu bằng dấu `.` hoặc ra ngoài vault đều bị chặn | Luôn đặt mọi tệp đính kèm bên trong thư mục của vault đó |

## Xem tiếp

- [Quản lý đa vault](../03%20Cài%20đặt%20&%20Vận%20hành/Quản%20lý%20đa%20vault.md)
- [Giao diện và không gian làm việc](../01%20Sử%20dụng%20Obsidian%20Lens/Giao%20diện%20và%20không%20gian%20làm%20việc.md)
- [MOC Soạn tài liệu Obsidian](MOC%20Soạn%20tài%20liệu%20Obsidian.md)
