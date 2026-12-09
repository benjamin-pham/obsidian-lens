# Obsidian Demo (Knowledge Web Viewer)

Ứng dụng web (read-only) mô phỏng giao diện và trải nghiệm đọc của Obsidian để duyệt, tìm kiếm và khám phá trực tiếp vault `knowledge/` trên trình duyệt.

## Tính năng chính

- **Đọc ghi chú kiểu Obsidian**: hỗ trợ wiki-links (`[[...]]`), callouts, frontmatter properties, công thức toán học (KaTeX), syntax highlighting (Shiki), biểu đồ Mermaid, lightbox xem ảnh và hover preview.
- **Không gian làm việc (Workspace)**: thanh tab, chia đôi màn hình (split view), lịch sử điều hướng, lưu bố cục giữa các lần tải trang và trạng thái tab trống / trang chủ.
- **Tìm kiếm & điều hướng**: File Explorer dạng cây, Quick Switcher, tìm kiếm toàn văn (full-text search), Bookmarks, Tag Pane, Backlinks và Outgoing Links.
- **Canvas Viewer**: xem trực tiếp các file `.canvas` với thao tác kéo/thu phóng và hiển thị liên kết giữa các node.
- **WebGL Graph View**: hỗ trợ Local Graph (sidebar phải) và Global Graph (modal toàn màn hình) dựng bằng PixiJS + d3-force/d3-zoom, kèm bộ lọc query kiểu Obsidian, nhóm màu, tùy chỉnh lực và xem trước ghi chú bằng `Ctrl + Hover`.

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
