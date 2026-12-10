# Obsidian Lens (Knowledge Viewer)

Ứng dụng web chỉ-đọc (read-only) mang trải nghiệm đọc, tìm kiếm và khám phá ghi chú của Obsidian lên trình duyệt. Chỉ cần đặt các vault Obsidian vào thư mục `knowledge/`, bạn có thể duyệt trực tiếp toàn bộ ghi chú, biểu đồ, Canvas và đồ thị liên kết mà không cần cài đặt ứng dụng Obsidian.

## Tính năng chính

- **Hỗ trợ đa vault**: mỗi thư mục con trong `knowledge/` (ví dụ `knowledge/demo/`) là một vault độc lập. Ứng dụng có trang chọn vault tại `/` và bộ chuyển nhanh giữa các vault ngay trong thanh điều hướng; tự động cập nhật khi nội dung vault thay đổi.
- **Trải nghiệm đọc chuẩn Obsidian**: hỗ trợ đầy đủ wiki-links (`[[...]]`), callouts, frontmatter properties, công thức toán học, tô sáng cú pháp mã nguồn, biểu đồ Mermaid, phóng to ảnh (lightbox) và xem trước ghi chú khi di chuột.
- **Không gian làm việc linh hoạt**: thanh tab kiểu Obsidian (ghim tab, danh sách tab đang mở), lịch sử quay lại/đi tới và tự động ghi nhớ bố cục giữa các lần truy cập.
- **Tìm kiếm & điều hướng nhanh**: cây thư mục (File Explorer), mở nhanh (Quick Switcher), tìm kiếm toàn văn, Bookmarks, danh sách thẻ (Tags), Backlinks, Unlinked Mentions và Outgoing Links.
- **Xem trực tiếp Canvas**: mở file `.canvas` với thao tác kéo/thu phóng mượt mà và hiển thị rõ các liên kết giữa các thẻ.
- **Đồ thị liên kết (Graph View)**: hỗ trợ cả Local Graph (ở sidebar phải) và Global Graph (toàn màn hình), kèm bộ lọc theo cú pháp query của Obsidian, nhóm màu, tùy chỉnh lực hiển thị và xem trước ghi chú bằng `Ctrl + Hover`.
- **Vault Agent Chat** *(tùy chọn, bật bằng `AGENT_ENABLED=1`)*: trợ lý hỏi đáp ngay trong sidebar phải để tra cứu nội dung của vault hiện tại qua **Claude Code CLI** hoặc **Codex CLI** cài trên server. Trợ lý chỉ đọc và trả lời trong phạm vi vault, hiển thị câu trả lời theo định dạng ghi chú Obsidian, tự động mở ghi chú liên quan và đánh dấu đoạn trích, đính kèm danh sách nguồn tham khảo, minh họa đường đi tra cứu trên đồ thị, có mục lục câu hỏi và lưu lịch sử hội thoại trên trình duyệt để mở lại hoặc tiếp tục hỏi đáp sau đó.

## Cấu trúc thư mục

```text
.
├── knowledge/          # Chứa các Obsidian vault (mỗi thư mục con là 1 vault, vd: knowledge/demo/)
├── web/                # Ứng dụng web Next.js (giao diện, API và bộ test)
└── docs/superpowers/   # Tài liệu thiết kế và kế hoạch triển khai
```

## Bắt đầu nhanh

Yêu cầu **Node.js >= 20** (dự án dùng Next.js, React và TypeScript).

> **Lưu ý**: Ứng dụng đọc các vault tại `../knowledge` tính từ thư mục `web/`, nên hãy chạy mọi lệnh bên trong thư mục `web/`.

```bash
cd web
npm ci
npm run dev
```

Mở [http://localhost:3000](http://localhost:3000) trên trình duyệt để chọn vault và bắt đầu duyệt ghi chú.

## Các lệnh thường dùng (trong `web/`)

| Lệnh | Mô tả |
| --- | --- |
| `npm run dev` | Chạy server phát triển |
| `npm run build` | Build bản production |
| `npm run start` | Chạy bản production sau khi build |
| `npm run lint` | Kiểm tra lint |
| `npm test` | Chạy toàn bộ bộ test |
| `npm run audit:deps` | Kiểm tra bảo mật các thư viện production |
| `npm run bench:vault` | Chạy benchmark cho bộ lập chỉ mục vault |
| `npm run agent:smoke` | Kiểm tra nhanh Vault Agent Chat với server đang bật `AGENT_ENABLED=1` |

## Cấu hình Vault Agent Chat

Tính năng tắt mặc định (khi tắt, UI ẩn tab `Chat` và các endpoint trả 404).

> **Chỉ dùng nội bộ.** Các CLI (`claude`, `codex`) chạy bằng **chính tài khoản đăng nhập của server** (login CLI hoặc cấu hình trong `~/.codex/config.toml` của user chạy server). Mọi người truy cập web đều dùng chung quota và danh tính đó — không bật `AGENT_ENABLED` trên môi trường public.

| Biến môi trường | Mặc định | Ý nghĩa |
| --- | --- | --- |
| `AGENT_ENABLED` | *(tắt)* | Đặt `1` để bật tính năng |
| `AGENT_CLAUDE_BIN` | `claude` | Đường dẫn/tên binary Claude Code CLI (yêu cầu phiên bản `2.1.319`) |
| `AGENT_CODEX_BIN` | `codex` | Đường dẫn/tên binary Codex CLI (phiên bản đã kiểm chứng: `0.164.0` hoặc `0.175.0`) |
| `AGENT_CLAUDE_MODELS` | `claude-opus-5-5,claude-sonnet-5-5,claude-haiku-5-5` | Danh sách model Claude (phân tách bằng dấu phẩy) |
| `AGENT_CODEX_MODELS` | `gpt-6.1-sol` | Danh sách model Codex (phân tách bằng dấu phẩy) |
| `AGENT_MCP_BASE_URL` | `http://127.0.0.1:${PORT:-3000}` | URL gốc của server (cần đặt lại nếu chạy khác cổng 3000) |

Giới hạn an toàn: tối đa 2 lượt chạy đồng thời, timeout 180 giây/lượt, có nút `Dừng` để hủy ngay tiến trình. Agent chỉ có quyền đọc trong phạm vi vault, không có shell và không ghi file.

```bash
cd web
AGENT_ENABLED=1 npm run dev -- -p 3100 &
AGENT_MCP_BASE_URL=http://127.0.0.1:3100 npm run agent:smoke
```
