---
title: Sử dụng Vault Agent Chat
type: guide
audience: reader
tags:
  - guide/web
aliases:
  - Vault Agent Chat
  - Agent Chat
---

# Sử dụng Vault Agent Chat

**Vault Agent Chat** là trợ lý AI tích hợp ngay trong tab **Chat** ở sidebar phải, giúp bạn hỏi đáp và tổng hợp thông tin dựa hoàn toàn trên nội dung của vault hiện tại.

> [!info] Điều kiện hiển thị
> Tab **Chat** xuất hiện khi người vận hành bật cờ `AGENT_ENABLED=1` trên server (khi tắt, tab này bị ẩn hoàn toàn). Nếu chưa cấu hình CLI hợp lệ (**Claude Code** hoặc **Codex**), tab vẫn hiển thị kèm thông báo lỗi engine và khóa nút gửi.

## Cách sử dụng từng bước

1. **Chọn Engine & Model:** Ngay phía trên ô nhập câu hỏi, chọn engine khả dụng (`Claude` hoặc `Codex`) và model mong muốn. Lựa chọn này được lưu trong trình duyệt cho những lần sau.
2. **Đặt câu hỏi trong phạm vi vault:** Agent chỉ có quyền **đọc** các ghi chú trong vault hiện tại (qua bộ công cụ MCP chỉ-đọc), không truy cập internet hay chỉnh sửa file.
3. **Theo dõi quá trình tra cứu (Trail):** Trong lúc agent đang đọc các ghi chú và tìm kiếm, một **mini-graph** trực quan hiển thị đường đi tra cứu của agent giữa các ghi chú.
4. **Đọc câu trả lời & Nguồn tham khảo (Sources):**
   - Câu trả lời hoàn chỉnh được render qua chính pipeline ghi chú Obsidian (hỗ trợ Callout, bảng, code, wiki-link).
   - Khối **Sources** liệt kê các ghi chú đã được agent tham khảo; bấm vào nguồn hoặc trích dẫn sẽ mở ghi chú tương ứng và **đánh dấu (highlight)** đoạn trích liên quan.
5. **Mục lục câu hỏi (Chat Outline) & Nút Dừng:** Với cuộc hội thoại dài, dùng Chat Outline để nhảy nhanh tới từng câu hỏi; khi cần hủy lượt chạy đang xử lý, bấm **Dừng** để ngắt ngay tiến trình.

## Quản lý lịch sử hội thoại (`Chat history`)

- Các cuộc hội thoại hoàn tất được lưu trên trình duyệt (`localStorage`, tối đa **30 phiên mỗi vault**) kèm `sessionId` và engine.
- Mở popover **Chat history** để **mở lại** cuộc trò chuyện cũ (tiếp tục hỏi nối tiếp đúng ngữ cảnh CLI trước đó), **đổi tên** hoặc **xóa** phiên không còn dùng.

## Xem tiếp

- [Cấu hình Vault Agent Chat và bảo mật](../03%20Cài%20đặt%20&%20Vận%20hành/Cấu%20hình%20Vault%20Agent%20Chat%20và%20bảo%20mật.md)
- [Giao diện và không gian làm việc](Giao%20diện%20và%20không%20gian%20làm%20việc.md)
