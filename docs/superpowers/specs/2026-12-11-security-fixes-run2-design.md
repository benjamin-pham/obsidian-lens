# Khắc phục lỗi bảo mật — security audit run-2 (deep, `web/`)

- **Ngày:** 2026-12-11
- **Nguồn:** `~/security-audit-skill/obsidian-web/run-2/` (`REPORT.md`, `FINDINGS-DETAIL.md`, `NEEDS-VALIDATION.md`, `findings.json`)
- **Phạm vi:** toàn bộ 16 record: 9 confirmed + 7 needs_validation.
- **Phương án đã chọn:** A1 (ngân sách render trong tiến trình) + B1 (lọc comment `%%` theo AST). Host allowlist mặc định = chỉ localhost.

## 1. Mục tiêu và tiêu chí thành công

Đóng từng root cause trong báo cáo run-2 bằng thay đổi nhỏ nhất ở điểm quyết định tin cậy cuối cùng, mỗi bản sửa có test hồi quy tái hiện payload của báo cáo.

Thành công khi:

1. `npm test` xanh, gồm toàn bộ test hồi quy mới liệt kê ở mục 5.
2. `npm run lint` sạch.
3. `npm run bench:vault`: thời gian quét tăng ≤ 25% so với trước khi sửa.
4. Chạy lại các fixture run-2 trong sandbox của audit: không còn tái hiện.

## 2. Ràng buộc

- Không dùng git và AI Factory (CLAUDE.md dự án).
- Không cài thêm hoặc nâng dependency; chỉ dùng thư viện đã có trong `web/node_modules`.
- Không đọc/ghi `../knowledge`, không chạy claude/codex CLI thật; test dùng adapter giả và stub executable.
- Giữ nguyên hành vi người dùng thấy, trừ các thay đổi nêu ở mục 6.

## 3. Thiết kế

### 3.1 Render và nội dung chưa xuất bản

**F-HIGH — `matter.stringify` thực thi JS** (`lib/obsidian/note-markdown.ts:78`)
- Đổi `matter.stringify(body, fm)` thành `matter.stringify({ content: body }, fm)`. Dạng object không parse lại thân bài.
- Không còn lời gọi gray-matter nào nhận chuỗi từ vault ngoài `parseFrontmatter` (đã giới hạn engine). Kiểm bằng grep `matter(` / `matter.stringify(`.

**KaTeX macro amplification** (`lib/obsidian/parser.ts`)
- Module mới `lib/obsidian/math-budget.ts` export plugin remark `remarkMathBudget(opts)`, chạy sau remark-math và trước rehype:
  - Duyệt node `math`, `inlineMath` và `code` có `lang === "math"`.
  - Đổi node thành `code` thường (không typeset) khi: nguồn khớp `/\\(def|gdef|edef|xdef|let|futurelet|newcommand|renewcommand|providecommand|global)\b/`, hoặc dài hơn `maxBlockChars` (2 000), hoặc đã vượt `maxMathNodes` (300) trong lần render.
- `rehypeKatex` nhận `{ maxExpand: 200 }` làm lớp chặn dự phòng; lỗi KaTeX vẫn hiện dạng lỗi như hiện tại (`throwOnError: false`, giữ nguyên nếu đang có).
- Mục tiêu: bomb (100, 500) của báo cáo render < 300 ms; ghi chú math hợp lệ không đổi đầu ra.

**`/agent/render` không giới hạn** (route render)
- Semaphore toàn tiến trình (`maxConcurrentRenders = 2`, đặt trong `LIMITS`). Đầy thì trả 429 `{error:"busy"}` ngay, không xếp hàng.
- `parseNoteMarkdown` nhận option `{ maxEmbeds }`. Render chat dùng 10; embed vượt ngưỡng hiện dạng liên kết, không mở rộng. Render ghi chú giữ giới hạn hiện có.
- Ngân sách math ở trên áp dụng chung.

**Comment `%%` lệch renderer — lọc theo AST** (`lib/obsidian/vault-text.ts:156`)
- `stripObsidianComments(raw)` giữ nguyên chữ ký đồng bộ. Cài đặt mới:
  1. Parse `raw` bằng `unified().use(remarkParse).use(remarkGfm).use(remarkMath)`, cùng cấu hình mà renderer dùng; tách hàm `markdownSyntaxProcessor()` dùng chung để khỏi lệch.
  2. Thu thập offset `[start,end)` của các node `code`, `inlineCode`, `math`, `inlineMath`, gọi là vùng code.
  3. Quét `%%` trên chuỗi gốc, bỏ qua vị trí nằm trong vùng code. Ghép cặp mở/đóng; `%%` chưa đóng thì xóa đến hết chuỗi (fail closed).
  4. Xóa các đoạn comment và giữ nguyên phần còn lại.
- Cache LRU theo nội dung (khóa = hash SHA-1 của `raw`, 2 000 mục) để khoảng 10 nơi gọi không parse lặp cho cùng ghi chú.
- Đo `bench:vault` trước và sau.

**Tool agent lộ comment** (`lib/agent/vault-tools.ts`)
- `note-markdown.ts` export `publishedBody(note)` = `stripHtmlComments(stripObsidianComments(note.rawContent))`, cache theo `note` (WeakMap).
- `readSection`, outline (`get_outline`) và describe/neighbors (`get_neighbors`) chỉ dùng `publishedBody`; không còn đọc `rawContent` trực tiếp.

**`rel=opener`** (`lib/obsidian/sanitize.ts`)
- Trong post-pass `rehypeRestrictUrls`: với mọi `<a>` có `target`, đặt `rel` = các token cũ trừ `opener`, cộng thêm `noopener noreferrer`.

**Bộ lọc `style` bị lách** (`lib/agent/note-html.ts:63`)
- Thay regex `/url\s*\(/i` bằng lọc theo từng khai báo:
  - Tách `style` theo `;`.
  - Chuẩn hóa: giải escape CSS (`\XX…` hex và `\c`), bỏ comment `/*…*/`, chuyển chữ thường.
  - Bỏ khai báo nếu chứa `url(`, `image-set(`, `image(`, `element(`, `@import`, `expression(` hoặc còn dấu `\` sau khi chuẩn hóa.
  - Nếu không còn khai báo nào thì bỏ hẳn thuộc tính.

**Mermaid trong chat bỏ qua bộ lọc** (`components/obsidian/note-prose.tsx`)
- `NoteProse` có prop `variant: "note" | "chat"` (chat đã truyền sẵn hoặc thêm vào).
- Khi `chat`: `mermaid.initialize({ securityLevel: "strict", htmlLabels: false, flowchart: { htmlLabels: false } })`.
- SVG kết quả đi qua `filterChatSvg(svg)` (helper mới cạnh `note-html.ts`, dùng chung quy tắc style ở trên) trước khi gắn vào DOM. Helper này:
  - bỏ `<foreignObject>`, `<image>`, `<use>` có href ngoài;
  - bỏ mọi `href`/`xlink:href`/`src` không bắt đầu bằng `#`;
  - lọc `style` bằng quy tắc mục trên.
- Ghi chú (variant `note`) giữ nguyên hành vi.

### 3.2 Agent runner và hạ tầng agent

**Slot giải phóng trước khi CLI thoát** (`runner.ts`, `adapters/claude.ts`, `adapters/codex.ts`)
- Adapter nhận một `ProcessTracker` (interface mới trong `adapters/types.ts`): `track(child)` và `async killAndWait(graceMs = 1500)` (gửi SIGTERM, sau `graceMs` gửi SIGKILL, rồi resolve khi `exit`).
- Claude: dùng `spawnClaudeCodeProcess` (hoặc `onProcessSpawned` nếu SDK 0.3.319 chỉ có hook này; xác minh bằng type definitions trong node_modules) để `track` child.
- Codex: nếu SDK 0.175 cho phép tiêm hàm spawn hoặc lấy PID thì làm như Claude. Nếu không, `killAndWait` chờ iterator `return()` resolve, và ghi rõ giới hạn này trong code.
- Kiểm `input.signal.aborted` sau mỗi `await` trong adapter, trước khi spawn.
- `release()` trong runner thành `async` và idempotent (lưu promise). Thứ tự:
  1. `run.abort.abort()`;
  2. `await Promise.race([tracker.killAndWait(), sleep(5000)])`;
  3. `registry.finish(run.id)`;
  4. `removeCwd()`.
  Nếu hết 5 s thì `console.warn` kèm run id.

**Hết 180 s vẫn giữ slot** (`runner.ts`, route run)
- Timer gọi `release()` vô điều kiện.
- `sseStream` đăng ký callback `onReleased`; khi được gọi thì `controller.close()` (hoặc `error`) ngay, không chờ client đọc tiếp.

**`/tmp/vault-agent` bị chiếm trước** (`adapters/safe-dir.ts`)
- `privateDirPlan` mặc định:
  - `base` = `$XDG_STATE_HOME` nếu là đường dẫn tuyệt đối, ngược lại `~/.local/state`;
  - `segments` = `["obsidian-web", ...defaults]`.
- `ensurePrivateDir` chạy `mkdir(base, { recursive: true })` trước, rồi kiểm từng segment như hiện tại: đúng chủ sở hữu, không quyền group/other, không phải symlink.
- `AGENT_CLAUDE_CWD` và `AGENT_CODEX_HOME` vẫn ghi đè như cũ. Cập nhật README.

**URL callback MCP** (`config.ts`, route `api/agent/mcp`, `runner.ts`)
- `mcpBaseUrl()`:
  - `AGENT_MCP_BASE_URL` nếu đặt;
  - nếu không, host = `HOSTNAME` khi đặt và không thuộc `{"", "0.0.0.0", "::", "[::]"}` (IPv6 có ngoặc vuông), ngược lại `127.0.0.1`;
  - cổng = `PORT ?? 3000`.
- Tự kiểm quyền sở hữu callback (`lib/agent/mcp-ownership.ts`):
  - Lúc khởi động sinh khóa ngẫu nhiên 32 byte, chỉ giữ trong bộ nhớ.
  - `GET /api/agent/mcp?probe=<nonce 16 byte hex>` trả `{ proof: HMAC-SHA256(key, nonce) }` và không cần bearer.
  - `ensureMcpOwnership()` gọi URL đó (timeout 2 s) và so proof bằng `timingSafeEqual`. Kết quả đúng được cache vĩnh viễn; sai được cache 60 s rồi thử lại.
  - `runAgent` gọi `ensureMcpOwnership()` **trước khi** tạo token hoặc gọi adapter. Thất bại thì phát sự kiện lỗi "MCP callback không trỏ về chính server; đặt HOSTNAME hoặc AGENT_MCP_BASE_URL", giải phóng slot, không gửi bearer.

**DNS rebinding** (`request-guards.ts`)
- `allowedHosts()` đọc `AGENT_ALLOWED_HOSTS` (phân cách bằng dấu phẩy, chuẩn hóa chữ thường, có thể kèm cổng). Mặc định: `localhost`, `127.0.0.1`, `[::1]`, mỗi host chấp nhận với cổng bất kỳ.
- `hostAllowed(req)`:
  - host hiệu lực = `X-Forwarded-Host` (giá trị đầu tiên) khi `AGENT_TRUST_PROXY=1`, ngược lại là `Host`;
  - so khớp với allowlist; một mục không có cổng thì khớp mọi cổng.
- `originAllowed(req)`: `hostAllowed(req)` phải đúng, và nếu có `Origin` thì host của Origin cũng phải nằm trong allowlist. Thiếu `Origin` thì chỉ cần `hostAllowed`.
- Áp dụng cho các route agent POST (run, render) và `/api/agent/mcp` (trừ GET probe, vì probe đi tới host của chính callback). Không đạt thì trả 403.

### 3.3 Đọc file trong vault

**Một thư mục hỏng làm đứng index** (`vault-scan.ts`, `vault-service.ts`)
- `readdir` lỗi trên thư mục không phải gốc: ENOENT thì `continue`; mọi mã lỗi khác thì `warnUnreadableDirOnce(path, code)` rồi `continue`. Riêng thư mục gốc vẫn `throw`.
- `stat` từng file: ENOENT thì bỏ qua lặng lẽ; lỗi khác thì cảnh báo một lần rồi bỏ qua (`null`).
- `probe()` trong `vault-service.ts`: lỗi trong nhánh của `p` (không phải gốc) được map thành `"gone"`.

**Race symlink — helper `openWithinRoot`** (`lib/obsidian/safe-open.ts`, mới)
- Signature: `async function openWithinRoot(realRoot: string, relPath: string): Promise<FileHandle | null>`.
- Các bước:
  1. Từ chối `relPath` tuyệt đối, có `..` hoặc có byte NUL.
  2. `open(join(realRoot, relPath), O_RDONLY | O_NOFOLLOW | O_NONBLOCK)`.
  3. Xác minh vị trí thật của file vừa mở:
     - Linux: `readlink('/proc/self/fd/' + handle.fd)` phải bằng `realRoot` hoặc bắt đầu bằng `realRoot + sep`.
     - Không có `/proc`: `realpath(path)` lại, phải nằm trong root; và `dev/ino` của `handle.stat()` phải trùng `stat(realpath)`.
  4. Phải là regular file. Sai bất kỳ điều kiện nào thì đóng handle và trả `null`.
- Có hook test `__setBeforeVerifyHookForTest` để chèn thay đổi filesystem ngay giữa bước mở và bước xác minh.
- Route assets dùng helper này, thay `open(lexicalPath, …)` sau bước realpath. Giữ các kiểm tra sẵn có (đuôi file, dot-path, header). Helper trả `null` thì route trả 404.
- `readVaultEntryReusing` dùng helper này thay `open(fullPath, "r")`. Helper trả `null` thì `{ entry: null }` kèm `warnOnce`.

## 4. Thứ tự triển khai đề xuất

1. HIGH `matter.stringify` (độc lập, rủi ro cao nhất).
2. `safe-open.ts` + assets route + vault-scan (TOCTOU, lỗi thư mục con).
3. Math budget + render semaphore + giới hạn embed chat.
4. `stripObsidianComments` theo AST + `publishedBody` + vault tools (đo benchmark).
5. Sanitize: `rel`, style filter, mermaid chat.
6. Agent: host allowlist, `mcpBaseUrl` + ownership probe, safe-dir.
7. Agent: vòng đời slot (`ProcessTracker`, `release` async, timeout, đóng SSE).
8. README, chạy lại toàn bộ test/lint/bench, chạy lại fixture run-2.

## 5. Test hồi quy (vitest, `web/tests/`)

| Test | Khẳng định |
|---|---|
| `note-markdown.test.ts` | Thân bài `---js\nglobalThis.__x=1\n---` có frontmatter `title`: `globalThis.__x` undefined, đầu ra chứa nguyên thân bài |
| `math-budget.test.ts` | Bomb (100,500) `\def` < 300 ms, đầu ra không chứa `katex`. Fence ` ```math ` có `\def` cũng bị chặn. Ghi chú math thường không đổi; trên 300 node thì phần dư thành code |
| `agent-render.test.ts` | Đã có 2 render đang chạy thì request thứ 3 nhận 429. Chat có 20 embed thì chỉ mở rộng 10 |
| `strip-comments.test.ts` | Ba dạng lệch của báo cáo (backtick escape, fence trong list, inline code) không để lộ `HIDDEN*` trong HTML, excerpt, search hay Markdown. `%%` trong code được giữ. `%%` chưa đóng thì xóa đến hết |
| `vault-tools.test.ts` (bổ sung) | `read_section`, `get_outline`, `get_neighbors` không trả text trong `%%`/`<!-- -->`, cũng không trả heading hay link chỉ có trong comment |
| `sanitize.test.ts` | `<a target=_blank rel=opener>` ra `rel` chứa `noopener noreferrer` và không chứa `opener` |
| `note-html.test.ts` (bổ sung) | `background:image-set("https://x")`, `\75 rl(https://x)` và `/**/url(` đều bị bỏ; `color:red` được giữ |
| `chat-mermaid.test.ts` (jsdom) | SVG chat chứa `<img src=https://…>` hoặc `foreignObject` thì sau `filterChatSvg` không còn tham chiếu ngoài |
| `runner.test.ts` (bổ sung) | Stub CLI bỏ qua SIGTERM 1 s, maxConcurrent=2, 6 vòng hủy/tạo: số con sống tối đa ≤ 2. Consumer SSE ngừng đọc: `registry.create` thành công trong `timeoutMs + 100 ms` |
| `safe-dir.test.ts` | Có sẵn `<tmpdir>/vault-agent` của người khác hoặc quyền rộng: cả hai adapter (giả) vẫn chạy. `XDG_STATE_HOME` được dùng khi đặt |
| `mcp-ownership.test.ts` | Probe tới chính handler thì đạt. Listener giả trên cổng callback thì không đạt và adapter không nhận token. `HOSTNAME=::1` cho URL `http://[::1]:P` |
| `request-guards.test.ts` | Bảng: localhost hợp lệ; Host `evil.example` (rebind) bị 403; Origin khác allowlist bị 403; thiếu Origin nhưng Host hợp lệ thì đạt; `X-Forwarded-Host` chỉ được tính khi `AGENT_TRUST_PROXY=1` |
| `vault-scan.test.ts` | Thư mục con tên dài hơn PATH_MAX (hoặc mock ENAMETOOLONG): sửa ghi chú khác thành draft thì nó được gỡ; khởi động lạnh thành công |
| `safe-open.test.ts` | Qua hook test, thay thư mục cha bằng symlink ra ngoài root giữa bước mở và xác minh: trả `null`. Leaf là symlink: `null`. File thường trong root: mở được |

## 6. Thay đổi vận hành (ghi vào README)

- `AGENT_ALLOWED_HOSTS`: bắt buộc khi agent chạy sau domain thật. Mặc định chỉ localhost.
- `AGENT_TRUST_PROXY=1`: để tin `X-Forwarded-Host` khi chạy sau reverse proxy.
- `HOSTNAME` hoặc `AGENT_MCP_BASE_URL`: cần khi bind vào IP cụ thể; nếu thiếu, agent báo lỗi rõ ràng thay vì gửi bearer sai chỗ.
- Thư mục trạng thái agent mặc định chuyển từ `/tmp/vault-agent` sang `~/.local/state/obsidian-web` (hoặc `$XDG_STATE_HOME/obsidian-web`).
- `/agent/render` có thể trả 429 khi quá tải.

## 7. Rủi ro và giới hạn

- Lọc comment theo AST tăng chi phí quét. Nếu `bench:vault` tăng quá 25%, tối ưu bằng cách bỏ parse cho ghi chú không chứa `%%` (kiểm nhanh bằng `includes`) trước khi xem xét lại phương án.
- Codex SDK có thể không cho lấy PID. Khi đó bảo đảm "slot chỉ trả khi con thoát" phụ thuộc vào `return()` của SDK, kèm trần 5 s.
- Fallback không có `/proc` của `openWithinRoot` hẹp cửa sổ race nhưng không loại bỏ hoàn toàn; Linux là môi trường triển khai chính.
- Các mục needs_validation (DNS rebinding, mermaid, style, opener) được sửa phòng ngừa; xác nhận trong trình duyệt thật vẫn là việc của chủ hệ thống.
