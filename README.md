# Obsidian Demo (Knowledge Web Viewer)

Ứng dụng web (read-only) mô phỏng giao diện và trải nghiệm đọc của Obsidian để duyệt, tìm kiếm và khám phá trực tiếp vault `knowledge/` trên trình duyệt.

## Tính năng chính

- **Đọc ghi chú kiểu Obsidian**: hỗ trợ wiki-links (`[[...]]`), callouts, frontmatter properties, công thức toán học (KaTeX), syntax highlighting (Shiki), biểu đồ Mermaid, lightbox xem ảnh và hover preview.
- **Không gian làm việc (Workspace)**: thanh tab, chia đôi màn hình (split view), lịch sử điều hướng, lưu bố cục giữa các lần tải trang và trạng thái tab trống / trang chủ.
- **Tìm kiếm & điều hướng**: File Explorer dạng cây, Quick Switcher, tìm kiếm toàn văn (full-text search), Bookmarks, Tag Pane, Backlinks và Outgoing Links.
- **Canvas Viewer**: xem trực tiếp các file `.canvas` với thao tác kéo/thu phóng và hiển thị liên kết giữa các node.
- **WebGL Graph View**: hỗ trợ Local Graph (sidebar phải) và Global Graph (modal toàn màn hình) dựng bằng PixiJS + d3-force/d3-zoom, kèm bộ lọc query kiểu Obsidian, nhóm màu, tùy chỉnh lực và xem trước ghi chú bằng `Ctrl + Hover`.
- **Vault Agent Chat** (bật bằng `AGENT_ENABLED=1`): tab `Chat` ở sidebar phải (kèm icon ribbon) để hỏi đáp về vault hiện tại qua **Claude Code CLI** hoặc **Codex CLI** cài trên server. Agent chỉ truy cập vault qua các MCP tool chỉ-đọc (tìm kiếm, outline, đọc từng section, láng giềng trên graph) với ngân sách đọc mỗi câu hỏi, tự mở note liên quan nhất và highlight đoạn trích, trả khối "Nguồn tham khảo" (A2UI), vẽ đường đi (trail) lên mini-graph và Local/Global Graph, hiển thị thống kê lượt chạy. Giao thức frontend ↔ server là AG-UI (SSE). Lịch sử chat không được lưu.

## Cấu trúc thư mục

```text
.
├── knowledge/          # Obsidian vault (ghi chú Markdown, .canvas, tài nguyên & .obsidian)
├── web/                # Ứng dụng Next.js (frontend, API routes & unit/component tests)
└── docs/superpowers/   # Tài liệu thiết kế (specs) và kế hoạch triển khai (plans)
```

## Tech stack

- **Framework**: Next.js 16.5 (App Router, Turbopack), React 19, TypeScript
- **UI & Styling**: Tailwind CSS v4, shadcn/ui (`@base-ui/react`), Lucide Icons, `react-resizable-panels`, `cmdk`
- **State**: Zustand (lưu trạng thái workspace & cấu hình graph)
- **Markdown**: `unified`, `remark` (GFM, math, wiki-link, obsidian-callout), `rehype` (KaTeX, Shiki), `gray-matter`, `mermaid`
- **Graph**: PixiJS v8 (WebGL), `d3-force`, `d3-zoom`, `d3-selection`
- **Testing**: Vitest, Testing Library

## Bắt đầu nhanh

Yêu cầu **Node.js >= 20**.

> **Lưu ý**: Ứng dụng đọc vault tại đường dẫn `../knowledge` tính từ thư mục `web/`, nên hãy chạy mọi lệnh bên trong thư mục `web/`.

```bash
cd web
npm ci
npm run dev
```

Cài đặt tái lập dùng `npm ci`; chạy `npm run audit:deps` trước mỗi lần phát hành (xem `web/README.md`).

Mở [http://localhost:3000](http://localhost:3000) trên trình duyệt.

## Các lệnh thường dùng (trong `web/`)

| Lệnh | Mô tả |
| --- | --- |
| `npm run dev` | Chạy server phát triển (Next.js dev) |
| `npm run build` | Build bản production |
| `npm run start` | Chạy bản production sau khi build |
| `npm run lint` | Kiểm tra lint bằng ESLint |
| `npm test` | Chạy toàn bộ bộ test bằng Vitest |
| `npm run agent:smoke` | Smoke test Vault Agent Chat: gửi một câu hỏi thật qua từng engine CLI khả dụng của dev server đang chạy (`AGENT_ENABLED=1`) và kiểm tra luồng sự kiện |

## Vault Agent Chat

Tính năng tắt mặc định; mọi route agent trả 404 và UI ẩn tab `Chat` khi chưa bật.

> **Chỉ dùng nội bộ.** Các CLI (`claude`, `codex`) chạy bằng **chính tài khoản/đăng nhập của server** (login CLI hoặc cấu hình provider trong `~/.codex/config.toml` của user chạy server). Không có xác thực hay key riêng cho từng người dùng: bất kỳ ai truy cập được web đều dùng chung quota và danh tính đó. Không bật `AGENT_ENABLED` trên môi trường public.

| Biến môi trường | Mặc định | Ý nghĩa |
| --- | --- | --- |
| `AGENT_ENABLED` | (tắt) | `1` để bật tính năng |
| `AGENT_CLAUDE_BIN` | `claude` | Đường dẫn/tên binary Claude Code CLI (phiên bản phải khớp SDK, hiện `2.1.319`) |
| `AGENT_CODEX_BIN` | `codex` | Đường dẫn/tên binary Codex CLI |
| `AGENT_CLAUDE_MODELS` | `claude-opus-5-5,claude-sonnet-5-5,claude-haiku-5-5` | Danh sách model Claude (phân tách bằng dấu phẩy) |
| `AGENT_CODEX_MODELS` | `gpt-6.1-sol` | Danh sách model Codex (phân tách bằng dấu phẩy) |
| `AGENT_MCP_BASE_URL` | `http://127.0.0.1:${PORT:-3000}` | URL gốc của chính server mà CLI gọi tới MCP endpoint `/api/agent/mcp`; phải khớp cổng thật khi chạy khác 3000 |

Giới hạn: tối đa 2 lượt chạy đồng thời (quá thì 429), timeout 180 giây/lượt, nút `Dừng` hủy lượt và kill tiến trình CLI. Agent không có shell, không ghi file, không đọc file ngoài vault.

```bash
cd web
AGENT_ENABLED=1 npm run dev -- -p 3100 &      # dev server có bật agent
AGENT_MCP_BASE_URL=http://127.0.0.1:3100 npm run agent:smoke   # smoke test từng engine
```
