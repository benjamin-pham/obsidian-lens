---
title: Cấu hình Vault Agent Chat và bảo mật
type: guide
audience: operator
tags:
  - guide/ops
aliases:
  - Agent Config
  - Security
  - Bảo mật
---

# Cấu hình Vault Agent Chat và bảo mật

Tính năng **Vault Agent Chat** mặc định **tắt**. Khi tắt, giao diện ẩn hoàn toàn tab `Chat` ở sidebar phải và các endpoint `/api/agent/*` trả về `404`.

> [!danger] Cảnh báo triển khai: Chỉ dùng nội bộ
> Các CLI (`claude`, `codex`) chạy bằng **chính tài khoản đăng nhập của server** (CLI login hoặc cấu hình trong `~/.codex/config.toml` của user chạy server). Mọi người truy cập web đều dùng chung quota và danh tính đó — **không bật `AGENT_ENABLED=1` trên môi trường public**.

## Bảng biến môi trường

| Biến môi trường | Mặc định | Ý nghĩa |
| --- | --- | --- |
| `AGENT_ENABLED` | *(tắt)* | Đặt `1` để bật tính năng Vault Agent Chat |
| `AGENT_CLAUDE_BIN` | `claude` | Đường dẫn/tên binary Claude Code CLI (yêu cầu phiên bản `2.1.319`) |
| `AGENT_CODEX_BIN` | `codex` | Đường dẫn/tên binary Codex CLI (phiên bản đã kiểm chứng: `0.164.0` hoặc `0.175.0`) |
| `AGENT_CLAUDE_MODELS` | `claude-opus-5-5,claude-sonnet-5-5,claude-haiku-5-5` | Danh sách model Claude (phân tách bằng dấu phẩy) |
| `AGENT_CODEX_MODELS` | `gpt-6.1-sol` | Danh sách model Codex (phân tách bằng dấu phẩy) |
| `AGENT_MCP_BASE_URL` | `http://127.0.0.1:${PORT:-3000}` | URL gốc của server (cần đặt lại nếu chạy khác cổng `3000`) |

## Kiểm tra nhanh (Smoke Test)

```bash
cd web
AGENT_ENABLED=1 npm run dev -- -p 3100
# Trong terminal khác:
AGENT_MCP_BASE_URL=http://127.0.0.1:3100 npm run agent:smoke
```

## Giới hạn an toàn & Bảo mật hệ thống

- **Giới hạn chạy Agent:** Tối đa **2 lượt chạy đồng thời** (trả `429` khi bận), timeout **180 giây/lượt**, hỗ trợ nút `Dừng` để hủy ngay tiến trình CLI.
- **Quyền MCP chỉ-đọc:** Agent chỉ được cấp 7 công cụ đọc trong phạm vi vault (`vault_map`, `search_vault`, `get_outline`, `read_section`, `get_neighbors`, `open_note`, `show_sources`), không có shell và không ghi file.
- **Lọc HTML phản hồi:** Mọi câu trả lời Markdown của agent được render qua pipeline ghi chú và đi qua `filterChatHtml` để loại bỏ các lời gọi tài nguyên từ xa.
- **CSP & Asset Sandbox:** Các trang web áp dụng Content-Security-Policy tĩnh trong `next.config.ts`, riêng `/api/v/<vault>/assets/*` đặt CSP riêng theo từng loại tệp (bao gồm sandbox cho SVG) và chặn đường dẫn ẩn (`.obsidian/`, symlink thoát khỏi vault).

## Xem tiếp

- [Sử dụng Vault Agent Chat](../01%20Sử%20dụng%20Obsidian%20Lens/Sử%20dụng%20Vault%20Agent%20Chat.md)
- [Cài đặt và chạy cục bộ](Cài%20đặt%20và%20chạy%20cục%20bộ.md)
- [MOC Cài đặt và Vận hành](MOC%20Cài%20đặt%20và%20Vận%20hành.md)
