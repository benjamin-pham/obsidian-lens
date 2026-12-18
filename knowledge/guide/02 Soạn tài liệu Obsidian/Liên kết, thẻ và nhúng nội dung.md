---
title: Liên kết, thẻ và nhúng nội dung
type: guide
audience: author
tags:
  - guide/obsidian
aliases:
  - Wiki-links
  - Embeds
  - Tags
---

# Liên kết, thẻ và nhúng nội dung

Sức mạnh cốt lõi của Obsidian nằm ở mạng lưới liên kết hai chiều và khả năng nhúng lại một phần ghi chú khác mà không cần sao chép thủ công.

## 1. Wiki-link (`[[...]]`)

| Cú pháp | Ý nghĩa |
| --- | --- |
| `[[Tên ghi chú]]` | Liên kết tới ghi chú theo tên file hoặc alias |
| `[[Thư mục/Tên ghi chú]]` | Chỉ định đường dẫn đầy đủ khi có hai file trùng tên |
| `[[Tên ghi chú\|Nhãn hiển thị]]` | Hiển thị chữ tùy chỉnh thay cho tên file |
| `[[Tên ghi chú#Tiêu đề]]` | Nhảy thẳng tới một tiêu đề cụ thể trong ghi chú |
| `[[Tên ghi chú#^ma-khoi]]` | Liên kết tới một đoạn văn có gắn block ID `^ma-khoi` |

> [!note] Quy tắc liên kết sạch
> Mọi `[[...]]` viết ngoài khối code đều được lập chỉ mục vào **Backlinks** và **Graph View**. Nếu gõ sai tên file, liên kết sẽ bị đánh dấu chưa phân giải (`unresolved`).

## 2. Nhúng nội dung (`![[...]]` — Embed)

Thêm dấu `!` trước cặp ngoặc vuông để hiển thị trực tiếp nội dung của đối tượng được nhúng ngay trong bài đang đọc:

```markdown
![[Đoạn trích mẫu để nhúng]]
![[Đoạn trích mẫu để nhúng#Phần nhúng theo tiêu đề]]
![[Đoạn trích mẫu để nhúng#^doan-mau]]
![[kien-truc-obsidian-lens.svg]]
```

- **Nhúng ghi chú / tiêu đề / block:** Tái sử dụng định nghĩa hoặc đoạn trích từ ghi chú nguồn (xem [Đoạn trích mẫu để nhúng](../04%20Mẫu%20&%20Trưng%20bày/Đoạn%20trích%20mẫu%20để%20nhúng.md)).
- **Nhúng tệp đính kèm:** Hỗ trợ ảnh (`.png`, `.jpg`, `.webp`, `.svg`), PDF (`.pdf`), âm thanh (`.mp3`, `.wav`, `.ogg`) và video (`.mp4`, `.webm`).

## 3. Thẻ (`#tag`) và thẻ phân cấp

- Gắn thẻ trực tiếp trong nội dung bằng `#ten-the` hoặc khai báo trong Frontmatter (`tags:`).
- Hỗ trợ thẻ lồng nhau dạng `#cha/con` (ví dụ `#guide/web`, `#guide/obsidian`), giúp lọc theo nhóm cha hoặc nhánh con trong **Tag Pane** và **Graph View**.

## Xem tiếp

- [Frontmatter và Properties](Frontmatter%20và%20Properties.md)
- [Phòng trưng bày cú pháp](../04%20Mẫu%20&%20Trưng%20bày/Phòng%20trưng%20bày%20cú%20pháp.md)
- [Tìm kiếm và điều hướng nhanh](../01%20Sử%20dụng%20Obsidian%20Lens/Tìm%20kiếm%20và%20điều%20hướng%20nhanh.md)
- [Khám phá Graph View](../01%20Sử%20dụng%20Obsidian%20Lens/Khám%20phá%20Graph%20View.md)
