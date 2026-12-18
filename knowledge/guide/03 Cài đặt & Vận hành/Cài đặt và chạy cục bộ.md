---
title: Cài đặt và chạy cục bộ
type: guide
audience: operator
tags:
  - guide/ops
aliases:
  - Local Setup
  - Cài đặt cục bộ
---

# Cài đặt và chạy cục bộ

## Yêu cầu hệ thống

- **Node.js >= 20** (dự án dùng Next.js 16.5, React 19 và TypeScript).
- Toàn bộ mã nguồn ứng dụng web nằm trong thư mục `web/`, còn các vault nằm trong `knowledge/`.

> [!important] Luôn chạy lệnh từ bên trong thư mục `web/`
> Bộ nạp vault (`vault-registry.ts`) phân giải thư mục gốc của các vault theo đường dẫn tương đối `../knowledge` tính từ `process.cwd()`. Chạy lệnh từ thư mục gốc repo sẽ khiến ứng dụng không tìm thấy vault.

## Bắt đầu nhanh

```bash
cd web
npm ci
npm run dev
```

Mở `http://localhost:3000` trên trình duyệt để chọn vault và bắt đầu duyệt ghi chú.

## Chạy bản Production

```bash
cd web
npm run build
npm run start
```

## Bảng lệnh thường dùng (trong `web/`)

| Lệnh | Mô tả |
| --- | --- |
| `npm run dev` | Chạy Next.js dev server (`http://localhost:3000`) |
| `npm run build` | Build bản production |
| `npm run start` | Chạy server production sau khi build |
| `npm run lint` | Kiểm tra ESLint |
| `npm test` | Chạy toàn bộ bộ test Vitest |
| `npx vitest run tests/path/to.test.ts` | Chạy riêng một file test |
| `npm run audit:deps` | Kiểm tra bảo mật các thư viện production |
| `npm run bench:vault` | Chạy benchmark cho bộ lập chỉ mục vault |
| `npm run agent:smoke` | Kiểm tra nhanh Vault Agent Chat với server đang bật `AGENT_ENABLED=1` |

## Xem tiếp

- [Quản lý đa vault](Quản%20lý%20đa%20vault.md)
- [Cấu hình Vault Agent Chat và bảo mật](Cấu%20hình%20Vault%20Agent%20Chat%20và%20bảo%20mật.md)
- [MOC Cài đặt và Vận hành](MOC%20Cài%20đặt%20và%20Vận%20hành.md)
