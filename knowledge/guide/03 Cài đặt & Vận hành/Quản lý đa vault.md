---
title: Quản lý đa vault
type: guide
audience: operator
tags:
  - guide/ops
aliases:
  - Multi-vault
  - Đa vault
---

# Quản lý đa vault

**Obsidian Lens** hỗ trợ phục vụ nhiều Obsidian vault độc lập cùng lúc từ thư mục `knowledge/`.

## 1. Thêm vault mới

- Đặt thư mục vault vào trực tiếp bên trong `knowledge/`, ví dụ `knowledge/demo/` hoặc `knowledge/guide/`.
- Mỗi thư mục con trực tiếp (không phải symlink và tên không bắt đầu bằng dấu `.`) được xem là một vault độc lập.

## 2. Định tuyến URL & Chọn vault

- **`/`** — Trang chọn vault (Vault Picker), liệt kê tất cả vault hiện có.
- **`/v/<vault>`** — Không gian làm việc của vault `<vault>`.
- **`/v/<vault>/notes/<slug>`** — Đường dẫn trực tiếp tới một ghi chú cụ thể.
- Người dùng có thể đổi nhanh giữa các vault ngay từ **Vault Switcher** trên thanh điều hướng. Nếu truy cập tên vault không tồn tại, ứng dụng trả về trang `404 Not Found` (hoặc JSON `404` đối với các route `/api/v/<vault>/*`).

## 3. Tự động quét & Cập nhật trực tiếp (Live Watch)

- `vault-registry.ts` đọc lại danh sách thư mục con trong `knowledge/` ở mỗi lần gọi, nên vault mới thêm vào sẽ xuất hiện ngay mà không cần khởi động lại server.
- Mỗi vault có bộ lập chỉ mục riêng (`VaultIndexService`) kèm **file watcher** theo dõi thay đổi thêm/sửa/xóa file để cập nhật chỉ mục tăng dần (incremental).

## 4. Chính sách Git trong repo

File `.gitignore` gốc sử dụng quy tắc:

```gitignore
knowledge/*
!knowledge/guide/
```

Nhờ vậy, chỉ riêng vault hướng dẫn `knowledge/guide/` được lưu vào Git, còn các vault nội dung cá nhân khác (như `knowledge/demo/`) luôn nằm ngoài lịch sử Git.

## Xem tiếp

- [Tổ chức vault và tương thích web](../02%20Soạn%20tài%20liệu%20Obsidian/Tổ%20chức%20vault%20và%20tương%20thích%20web.md)
- [Cài đặt và chạy cục bộ](Cài%20đặt%20và%20chạy%20cục%20bộ.md)
- [Cấu hình Vault Agent Chat và bảo mật](Cấu%20hình%20Vault%20Agent%20Chat%20và%20bảo%20mật.md)
