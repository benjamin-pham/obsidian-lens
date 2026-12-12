# Security fixes (audit run-2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Đóng cả 16 record của security audit run-2 (9 confirmed + 7 needs_validation) trong `web/`, mỗi record có test hồi quy.

**Architecture:** Mỗi bản sửa đặt ở điểm quyết định tin cậy cuối cùng. Có 4 module nhỏ mới: `safe-open.ts`, `math-budget.ts`, `process-tracker.ts`, `mcp-ownership.ts`. Phần còn lại là sửa tại chỗ. Không thêm dependency.

**Tech Stack:** Next.js 16.5.1, TypeScript, unified/remark/rehype, rehype-katex 7.0.1, gray-matter 4.0.3, mermaid 12.4.1, vitest (+ jsdom có sẵn).

**Spec:** `docs/superpowers/specs/2026-12-11-security-fixes-run2-design.md`

## Global Constraints

- Không dùng git và AI Factory. Mọi bước "Commit" thay bằng "Ghi nhận": liệt kê file đã đổi trong báo cáo task.
- Không cài hoặc nâng dependency; chỉ dùng thư viện đã có trong `web/node_modules`.
- Không đọc/ghi `../knowledge`. Không chạy claude/codex CLI thật; test dùng adapter giả và stub executable.
- Mọi lệnh chạy trong `web/`: `cd /home/coder/workspace/projects/obsidiandemo/obsidian-web/web`.
- Hằng số từ spec:
  - `maxBlockChars = 2000`
  - `maxMathNodes = 300`
  - `maxExpand = 200`
  - `maxConcurrentRenders = 2`
  - `maxChatEmbeds = 10`
  - kill grace `1500` ms
  - trần release `5000` ms
  - cache probe thất bại `60_000` ms
  - timeout probe `2000` ms
  - LRU comment cache `2000` mục
  - ngưỡng bench `≤ 25%`
- Biến môi trường mới: `AGENT_ALLOWED_HOSTS`, `AGENT_TRUST_PROXY`; thêm cách dùng `HOSTNAME` cho MCP. Mặc định allowlist: `localhost`, `127.0.0.1`, `[::1]` (mọi cổng).

## Review Focus

1. **`%%` nằm trong code fence bên trong blockquote/callout** (`> ```\n> %%x%%\n> ````): người dùng mong text đó được giữ nguyên như code. → test ở Task 7.
2. **Host header viết hoa, có dấu chấm cuối hoặc IPv6** (`LOCALHOST:3000`, `localhost.:3000`, `[::1]:3000`): đều được chấp nhận như localhost; `[::1].evil` bị từ chối. → test ở Task 11.
3. **Bản thân thư mục gốc vault là symlink** (deploy hay trỏ vault qua symlink): ghi chú và asset vẫn đọc bình thường vì phép so dùng `realpath(root)`. → test ở Task 2.
4. **Ghi chú hợp lệ có đúng 300 khối math**: tất cả vẫn được typeset; khối thứ 301 thành code. → test ở Task 5.
5. **Client hủy trước khi CLI kịp spawn** (signal đã abort lúc vào adapter): không spawn tiến trình nào và slot được trả. → test ở Task 14.

---

### Task 1: Chặn `matter.stringify` thực thi JS (HIGH)

**Files:**
- Modify: `src/lib/obsidian/note-markdown.ts:78`
- Test: `tests/lib/obsidian/note-markdown.test.ts` (thêm case)

**Interfaces:** không đổi (`buildNoteMarkdown` giữ chữ ký).

- [ ] **Step 1: Viết test thất bại** — `it("does not evaluate a ---js block in the note body")`:
  - note có `frontmatter: { title: "T" }` và `rawContent` = `"---js\nglobalThis.__vstr = 1\n---\nbody"`;
  - gọi `buildNoteMarkdown(note, [], undefined)`;
  - assert `globalThis.__vstr` là `undefined`;
  - assert kết quả chứa nguyên chuỗi `"---js\nglobalThis.__vstr = 1\n---\nbody"`;
  - assert kết quả bắt đầu bằng `"---\ntitle: T\n---\n"`.
- [ ] **Step 2: Chạy** `npx vitest run tests/lib/obsidian/note-markdown.test.ts`. Kỳ vọng: FAIL. Hoặc `__vstr === 1`, hoặc throw "stringifying JavaScript is not supported".
- [ ] **Step 3: Sửa** dòng 78 thành `matter.stringify({ content: body }, fm)`. Grep `matter(` và `matter.stringify(` trong `src/`: chỉ còn `parseFrontmatter` (có `FRONTMATTER_ENGINES`) và lời gọi dạng object này.
- [ ] **Step 4: Chạy lại test**. Kỳ vọng: PASS, các test cũ của file vẫn PASS.
- [ ] **Step 5: Ghi nhận.**

### Task 2: Helper `openWithinRoot`

**Files:**
- Create: `src/lib/obsidian/safe-open.ts`
- Test: `tests/lib/obsidian/safe-open.test.ts`

**Interfaces:**
- Produces:
  - `export async function openWithinRoot(realRoot: string, relPath: string): Promise<import("node:fs/promises").FileHandle | null>`
  - `export function __setBeforeVerifyHookForTest(fn: (() => Promise<void> | void) | null): void`

- [ ] **Step 1: Viết test** (fixture trong `os.tmpdir()` tạo bằng `mkdtemp`):
  - `opens a regular file inside root`: trả handle, đọc được nội dung.
  - `rejects a leaf symlink`: `null`.
  - `rejects .. / absolute / NUL`: `null` cho `"../x"`, `"/etc/passwd"`, `"a\0b"`.
  - `rejects a parent directory that is a symlink to outside root`: `sub -> <outside>` đã tồn tại trước khi gọi, có `<outside>/f.md`. `openWithinRoot(root, "sub/f.md")` trả `null`, vì `O_NOFOLLOW` chỉ chặn leaf, còn bước verify vị trí thật mới bắt được thư mục cha.
  - `binds the check to the opened file when the parent is swapped after open`: hook (chạy giữa open và verify) đổi `sub` thành symlink ra ngoài. File đã mở là `root/sub/f.md` thật, nên kết quả là handle đọc ra nội dung **trong root**, không bao giờ là nội dung ngoài.
  - `works when the vault root itself is reached through a symlink` (Review Focus 3): `realRoot = await realpath(linkToRoot)`, mở `"a.md"` thành công.
  - `rejects a directory`: `null`.
- [ ] **Step 2: Chạy** `npx vitest run tests/lib/obsidian/safe-open.test.ts`. Kỳ vọng: FAIL (module chưa có).
- [ ] **Step 3: Cài đặt** theo spec §3.3:
  1. Kiểm `relPath`.
  2. `open(join(realRoot, relPath), O_RDONLY | O_NOFOLLOW | O_NONBLOCK)`.
  3. Gọi hook (nếu có).
  4. Linux: `readlink("/proc/self/fd/" + fd)` phải bằng `realRoot` hoặc bắt đầu bằng `realRoot + path.sep`. Không có `/proc`: `realpath(join(...))` phải nằm trong root, và `dev`/`ino` phải khớp `handle.stat()`.
  5. Phải `isFile()`.
  6. Lỗi ENOENT/ELOOP/ENOTDIR/EACCES ⇒ `null`; lỗi khác rethrow.
  7. Mọi nhánh `null` sau khi open đều đóng handle.
- [ ] **Step 4: Chạy test**. Kỳ vọng: PASS.
- [ ] **Step 5: Ghi nhận.**

### Task 3: Route assets và đọc ghi chú dùng `openWithinRoot`

**Files:**
- Modify: `src/app/api/v/[vault]/assets/[...path]/route.ts:~260-290`
- Modify: `src/lib/obsidian/vault-scan.ts:readVaultEntryReusing` (~dòng 186-197)
- Test: `tests/app/api/...` assets route test hiện có (thêm case), `tests/lib/obsidian/vault-scan.test.ts` (thêm case)

**Interfaces:** Consumes `openWithinRoot` (Task 2).

- [ ] **Step 1: Viết test.**
  - Route assets: dùng `__setBeforeVerifyHookForTest`. Trước khi gọi handler, đặt thư mục cha của asset thành symlink ra ngoài vault. Assert status 404 và body không chứa nội dung file ngoài.
  - vault-scan: ghi chú `sub/n.md` với `sub` là symlink ra ngoài root được tạo sau `scanVaultFiles` và trước `readVaultEntryReusing`. Assert `entry === null`.
- [ ] **Step 2: Chạy** 2 file test. Kỳ vọng: FAIL (route trả 200, scan đọc được nội dung ngoài).
- [ ] **Step 3: Sửa.**
  - Route: thay `fs.promises.open(lexicalPath, O_RDONLY|O_NOFOLLOW)` bằng `openWithinRoot(realVaultRoot, relativePathFromRoot)`. `null` ⇒ 404. Giữ nguyên các kiểm tra đuôi file, dot-path và header.
  - vault-scan: thay `fs.promises.open(fullPath, "r")` bằng `openWithinRoot(await realRootOnce(root), file.diskPath)`. `realRootOnce` cache `realpath(root)` trong lần gọi; nếu dễ hơn thì truyền vào qua tham số. `null` ⇒ `warnOnce(file, new Error("not within vault root"))` và trả `{ entry: null }`.
- [ ] **Step 4: Chạy** `npx vitest run tests/lib/obsidian tests/app`. Kỳ vọng: PASS toàn bộ, kể cả `vault-golden`.
- [ ] **Step 5: Ghi nhận.**

### Task 4: Lỗi thư mục con không làm đứng index

**Files:**
- Modify: `src/lib/obsidian/vault-scan.ts:84-130` (catch của `readdir` và `stat`)
- Modify: `src/lib/obsidian/vault-service.ts:probe` (~347-380)
- Test: `tests/lib/obsidian/vault-incremental.test.ts` hoặc `vault-service.test.ts` (thêm case)

**Interfaces:**
- Produces: `warnUnreadableDirOnce(segments: string, code?: string): void` (đổi chữ ký nội bộ, thêm `code`).

- [ ] **Step 1: Viết test** `a non-ENOENT error on a subtree does not freeze refresh`:
  - tạo vault có `a.md` (published) và thư mục tên dài 300 ký tự lặp lồng nhau sao cho đường dẫn vượt PATH_MAX. Nếu FS tạo không được, `vi.spyOn(fs.promises, "readdir")` ném `Object.assign(new Error(), { code: "ENAMETOOLONG" })` cho đúng thư mục đó;
  - cold start thành công;
  - sửa `a.md` thành `draft: true` rồi refresh: `getVaultIndex()` không còn slug `a`.
  - Thêm case lỗi `stat` từng file với `EIO`: file đó bị bỏ qua, file khác vẫn có mặt.
- [ ] **Step 2: Chạy**. Kỳ vọng: FAIL (cold start throw hoặc `a` vẫn còn).
- [ ] **Step 3: Sửa.**
  - `readdir` lỗi: ENOENT ⇒ như cũ; mã khác và `!first` ⇒ `warnUnreadableDirOnce(path, code)` rồi `continue`; `first` ⇒ throw.
  - `stat` từng file: ENOENT ⇒ `null`; mã khác ⇒ cảnh báo một lần (`warnOversizedOnce`-style key) rồi `null`.
  - `probe()`: lỗi không phải ENOENT trên `p` mà `p !== ""` (không phải gốc) ⇒ trả `"gone"`.
- [ ] **Step 4: Chạy** `npx vitest run tests/lib/obsidian`. Kỳ vọng: PASS.
- [ ] **Step 5: Ghi nhận.**

### Task 5: Ngân sách math (`remarkMathBudget` + `maxExpand`)

**Files:**
- Create: `src/lib/obsidian/math-budget.ts`
- Modify: `src/lib/obsidian/parser.ts:1424` (`.use(rehypeKatex)`) và chuỗi `unified()` ở ~1404
- Test: `tests/lib/obsidian/math-budget.test.ts`

**Interfaces:**
- Produces:
  - `export interface MathBudgetOptions { maxBlockChars?: number; maxMathNodes?: number }` (mặc định 2000 / 300)
  - `export const MATH_MACRO_RE: RegExp` = `/\\(def|gdef|edef|xdef|let|futurelet|newcommand|renewcommand|providecommand|global)\b/`
  - `export function remarkMathBudget(opts?: MathBudgetOptions): (tree: import("mdast").Root) => void`
  - `export const KATEX_OPTIONS = { maxExpand: 200 } as const`

- [ ] **Step 1: Viết test** (gọi `parseNoteMarkdown(md, "", emptyIndex)`, dùng helper index rỗng có sẵn trong `parser.test.ts`):
  - `macro bomb (100,500) finishes under 300 ms and is not typeset`. Payload sinh bằng vòng lặp như `v-katex-macro` (100 macro lồng `\def`, mỗi cái gọi lại 500 lần). Assert `elapsed < 300` và `!html.includes('class="katex"')`.
  - `\newcommand inside a ```math fence is not typeset`.
  - `plain math is unchanged`: `$a^2$` cho HTML chứa `katex` giống snapshot trước khi sửa.
  - `exactly 300 math nodes are all typeset; the 301st is code` (Review Focus 4). Đếm số `class="katex"` = 300 với 300 node; với 301 node thì 300 node typeset và 1 node nằm trong `<code>`.
  - `a block longer than 2000 chars is shown as code`.
- [ ] **Step 2: Chạy** `npx vitest run tests/lib/obsidian/math-budget.test.ts`. Kỳ vọng: FAIL.
- [ ] **Step 3: Cài đặt `remarkMathBudget`.** Duyệt `math`, `inlineMath`, và `code` có `lang === "math"` theo thứ tự tài liệu, giữ một bộ đếm. Node vi phạm: `math` và `code` thành `{ type: "code", lang: null, value }`, `inlineMath` thành `{ type: "inlineCode", value }`. Trong `parser.ts`: `.use(remarkMathBudget)` ngay sau `.use(remarkMath)`, và `.use(rehypeKatex, KATEX_OPTIONS)`.
- [ ] **Step 4: Chạy** `npx vitest run tests/lib/obsidian`. Kỳ vọng: PASS, gồm `vault-golden`/`parser.test.ts`. Golden thay đổi thì phải đúng chỉ vì nội dung vi phạm ngân sách; nếu không thì dừng lại và điều tra.
- [ ] **Step 5: Ghi nhận.**

### Task 6: Giới hạn `/agent/render` (semaphore + embed chat)

**Files:**
- Modify: `src/lib/agent/config.ts` (`LIMITS`)
- Modify: `src/app/api/v/[vault]/agent/render/route.ts`
- Modify: `src/lib/obsidian/parser.ts` (`parseNoteMarkdown` options, `preprocessEmbeds`)
- Test: `tests/app/api/v/.../agent-render.test.ts` (hoặc file test render route hiện có)

**Interfaces:**
- Produces:
  - `LIMITS.maxConcurrentRenders = 2`, `LIMITS.maxChatEmbeds = 10`
  - `parseNoteMarkdown(raw, slug, index, options?: { depth?; visited?; ctx?; maxEmbeds?: number })`: nếu có `maxEmbeds`, embed thứ `maxEmbeds + 1` trở đi được render thành link `[[target]]` thường, không mở rộng.
  - `createRenderPostHandler(deps?: { load?: VaultIndexLoader; maxConcurrent?: number })`

- [ ] **Step 1: Viết test.**
  - `third concurrent render gets 429`: `load` trả index có hook chặn bằng promise. Khởi 2 request treo, request thứ 3 nhận `429` với `{ error: "busy" }`. Giải phóng 2 request đầu ⇒ cả hai trả 200.
  - `chat render expands at most 10 embeds`: markdown có 20 `![[n]]` tới một ghi chú có text `MARK`. Đếm `MARK` trong HTML = 10.
  - Ngoài route: `parseNoteMarkdown` không truyền `maxEmbeds` thì vẫn mở rộng cả 20 (hành vi ghi chú giữ nguyên).
- [ ] **Step 2: Chạy**. Kỳ vọng: FAIL.
- [ ] **Step 3: Cài đặt.**
  - Semaphore là bộ đếm trong closure của `createRenderPostHandler`. Tăng ngay sau khi qua các guard (Content-Type, origin, body); đầy thì trả `json(429, { error: "busy" })`; giảm trong `finally`.
  - Route gọi `parseNoteMarkdown(markdown, "", index, { maxEmbeds: LIMITS.maxChatEmbeds })`.
  - `maxEmbeds` được đếm qua `ctx` (`EmbedRenderContext` thêm trường `embedsLeft?: number`), nên nested embed cũng tính vào tổng.
- [ ] **Step 4: Chạy** `npx vitest run tests/app tests/lib/obsidian`. Kỳ vọng: PASS.
- [ ] **Step 5: Ghi nhận.**

### Task 7: `stripObsidianComments` theo AST

**Files:**
- Modify: `src/lib/obsidian/vault-text.ts:156` (thân hàm); thêm `markdownSyntaxPlugins`
- Modify: `src/lib/obsidian/parser.ts` (thay `.use(remarkGfm).use(remarkMath)` bằng `.use(markdownSyntaxPlugins)`; giữ `.use(remarkParse)` và `remarkMathBudget` ngay sau)
- Test: `tests/lib/obsidian/strip-comments.test.ts`

**Interfaces:**
- Produces:
  - `export const markdownSyntaxPlugins = [remarkGfm, remarkMath] as const` (danh sách plugin dùng chung; processor đã đóng băng không `.use()` thêm được nên không chia sẻ processor). Bên trong `vault-text.ts` dùng một processor riêng, tạo một lần và đóng băng: `unified().use(remarkParse).use(markdownSyntaxPlugins).freeze()`.
  - `export function stripObsidianComments(rawContent: string): string` (chữ ký giữ nguyên)

- [ ] **Step 0: Đo bench gốc** `npm run bench:vault`. Lưu kết quả (copy output) vào báo cáo task.
- [ ] **Step 1: Viết test.** Payload lấy từ `findings.json` record `stripObsidianComments:code-model-diverges-from-renderer`, `execution.payloads`. Với mỗi dạng (backtick escape, fence trong list item, inline code mở không đóng), assert `HIDDENA`/`HIDDENB`/`HIDDENC` không xuất hiện trong:
  - `parseNoteMarkdown(...).html`;
  - excerpt (`vault-text` hàm excerpt ở ~dòng 382);
  - kết quả `searchVault`;
  - `buildNoteMarkdown`.

  Thêm các case:
  - `%%` trong ` ``` ` fence được giữ;
  - `%%` trong `` `x %% y` `` được giữ;
  - `%%` chưa đóng thì xóa đến hết;
  - Review Focus 1: `> ```\n> %%x%%\n> ```` giữ `%%x%%`;
  - các test `vault-text-fastpath.test.ts` hiện có vẫn PASS.
- [ ] **Step 2: Chạy**. Kỳ vọng: FAIL ở 3 dạng lệch.
- [ ] **Step 3: Cài đặt.**
  - Fast path: `!raw.includes("%%")` ⇒ trả `raw`.
  - Ngược lại parse bằng processor nội bộ đó (`.parse(raw)`), thu offset `[position.start.offset, position.end.offset)` của các node `code`, `inlineCode`, `math`, `inlineMath`.
  - Quét `%%` ngoài các vùng đó, ghép cặp; `%%` lẻ cuối cùng thì xóa đến hết.
  - Cache LRU (Map, 2000 mục) với khóa SHA-1 của `raw`.
- [ ] **Step 4: Chạy** `npx vitest run tests/lib/obsidian` rồi `npm run bench:vault`. Kỳ vọng: test PASS; bench tăng ≤ 25% so với Step 0. Nếu vượt, xử lý theo spec §7 trước khi đi tiếp.
- [ ] **Step 5: Ghi nhận** (kèm 2 số bench).

### Task 8: `publishedBody` cho tool agent

**Files:**
- Modify: `src/lib/obsidian/note-markdown.ts` (export `publishedBody`)
- Modify: `src/lib/agent/vault-tools.ts:87, 129-150` (`searchTool` body, `outline`, `readSection`, `neighbors`)
- Test: `tests/lib/agent/vault-tools.test.ts` (thêm case)

**Interfaces:**
- Produces: `export function publishedBody(note: ObsidianNote): string`, cache bằng `WeakMap<ObsidianNote, string>`. Dùng nó cho `buildNoteMarkdown` luôn (thay biểu thức ở dòng 74).

- [ ] **Step 1: Viết test.** Ghi chú có `CMT_A` (inline `%%`), `CMT_B` (multiline `%%`), `CMT_C` (`<!-- -->`), heading `## onlyincomment` nằm trong `%%`, và link `[[Other]]` chỉ có trong comment. Assert:
  - output của `readSection` không chứa `CMT_` nào;
  - `outline` không có key `onlyincomment`;
  - `neighbors(index, "Other")` không liệt kê ghi chú này qua link trong comment;
  - `searchTool` snippet không chứa `CMT_`.
- [ ] **Step 2: Chạy**. Kỳ vọng: FAIL.
- [ ] **Step 3: Sửa.** Mọi chỗ đọc `note.rawContent` trong `vault-tools.ts` đổi thành `publishedBody(note)`. `splitSections` chạy trên `publishedBody`; offset section là offset trong chuỗi published, nhất quán giữa `outline` và `readSection`. Với `neighbors`, cạnh lấy từ `note.links` đã được tính trên nội dung đã strip (`vault-entry.ts:218`). Nếu test vẫn thấy cạnh qua comment, truy tới nguồn cạnh và lọc ở đó.
- [ ] **Step 4: Chạy** `npx vitest run tests/lib/agent tests/lib/obsidian`. Kỳ vọng: PASS.
- [ ] **Step 5: Ghi nhận.**

### Task 9: Sanitize — `rel` và bộ lọc `style`

**Files:**
- Modify: `src/lib/obsidian/sanitize.ts:146-172` (`rehypeRestrictUrls`)
- Modify: `src/lib/agent/note-html.ts:58-65` (`stripUnsafeAttrs`); export helper
- Test: `tests/lib/obsidian/sanitize.test.ts`, `tests/lib/agent/note-html.test.ts` (thêm case)

**Interfaces:**
- Produces: `export function sanitizeInlineStyle(style: string): string | null` trong `src/lib/agent/note-html.ts`. Trả style còn lại, hoặc `null` nếu không còn khai báo nào. Task 10 dùng hàm này.

- [ ] **Step 1: Viết test.**
  - `sanitizeRenderedHtml('<a href="https://x" target="_blank" rel="opener">x</a>')`: `rel` chứa `noopener` và `noreferrer`, không chứa token `opener` đứng riêng.
  - `filterChatHtml` với `style="background:image-set('https://x/a.png' 1x)"`, `style="background:\75 rl(https://x)"`, `style="background:u/**/rl(https://x)"`, `style="color:red;background:url(x)"`: ba case đầu mất hẳn `style`, case cuối còn `color:red`.
- [ ] **Step 2: Chạy**. Kỳ vọng: FAIL.
- [ ] **Step 3: Sửa** theo spec §3.1:
  - `rel`: tách token, bỏ `opener`, thêm `noopener` và `noreferrer`, khử trùng.
  - `sanitizeInlineStyle`: tách theo `;`; với mỗi khai báo, chuẩn hóa (bỏ `/*…*/`, giải `\\[0-9a-f]{1,6}\s?` và `\\.`, chuyển chữ thường); bỏ nếu khớp `/url\(|image-set\(|image\(|element\(|@import|expression\(|\\/`.
  - `stripUnsafeAttrs` gọi `sanitizeInlineStyle`.
- [ ] **Step 4: Chạy** `npx vitest run tests/lib`. Kỳ vọng: PASS.
- [ ] **Step 5: Ghi nhận.**

### Task 10: Mermaid trong chat qua bộ lọc

**Files:**
- Create: `src/lib/agent/chat-svg.ts`
- Modify: `src/components/obsidian/mermaid-block.tsx`, `src/components/obsidian/note-prose.tsx`, và chỗ chat render `NoteProse` (grep `<NoteProse` trong `src/components/agent`)
- Test: `tests/lib/agent/chat-svg.test.ts` (`// @vitest-environment jsdom`)

**Interfaces:**
- Consumes: `sanitizeInlineStyle` (Task 9).
- Produces:
  - `export function filterChatSvg(svg: string): string`: parse bằng `DOMParser` (`image/svg+xml`), xóa `foreignObject`, `image`, `script`; xóa `href`/`xlink:href`/`src` không bắt đầu bằng `#`; lọc `style` attr bằng `sanitizeInlineStyle`; serialize lại.
  - `MermaidBlockProps.variant?: "note" | "chat"`
  - `NoteProseProps.variant?: "note" | "chat"` (mặc định `"note"`)

- [ ] **Step 1: Viết test.**
  - `filterChatSvg` với SVG chứa `<foreignObject><img src="https://x"/></foreignObject>`, `<image href="https://x"/>`, `<a href="https://x">`, `<use href="#ok"/>`, `style="fill:url(https://x)"`: kết quả không chứa `https://x` và vẫn có `href="#ok"`.
  - Test render (`@testing-library/react` nếu đã có trong devDependencies, nếu không thì bỏ và chỉ test helper): `MermaidBlock variant="chat"` gọi `mermaid.initialize` với `htmlLabels: false` và `flowchart.htmlLabels: false`. `vi.mock("mermaid")` để bắt tham số.
- [ ] **Step 2: Chạy**. Kỳ vọng: FAIL.
- [ ] **Step 3: Cài đặt.** Với `variant === "chat"`, `MermaidBlock` initialize với `{ securityLevel: "strict", htmlLabels: false, flowchart: { htmlLabels: false } }` và `setSvg(filterChatSvg(renderedSvg))`. `NoteProse` truyền `variant` xuống `MermaidBlock`; component chat truyền `variant="chat"`.
- [ ] **Step 4: Chạy** `npx vitest run tests/lib/agent tests/stores tests/app`. Kỳ vọng: PASS.
- [ ] **Step 5: Ghi nhận.**

### Task 11: Host allowlist chống DNS rebinding

**Files:**
- Modify: `src/lib/agent/request-guards.ts:17-38`
- Modify: `src/app/api/agent/mcp/route.ts` (POST áp dụng guard)
- Test: `tests/lib/agent/request-guards.test.ts` (tạo nếu chưa có)

**Interfaces:**
- Produces:
  - `export function allowedHosts(env?: NodeJS.ProcessEnv): { host: string; port: string | null }[]`
  - `export function hostAllowed(req: Request, env?: NodeJS.ProcessEnv): boolean`
  - `export function originAllowed(req: Request, env?: NodeJS.ProcessEnv): boolean` (chữ ký thêm `env`, mặc định `process.env`)

- [ ] **Step 1: Viết test** dạng bảng `it.each`, env rỗng trừ khi ghi:
  - Host `localhost:3000`, không Origin ⇒ true.
  - Host `localhost:3000`, Origin `http://localhost:3000` ⇒ true.
  - Host `evil.example:3000`, Origin `http://evil.example:3000` (rebind) ⇒ false.
  - Host `localhost:3000`, Origin `http://evil.example` ⇒ false.
  - Review Focus 2: Host `LOCALHOST:3000` ⇒ true; `localhost.:3000` ⇒ true; `[::1]:3000` ⇒ true; `[::1].evil:3000` ⇒ false.
  - `AGENT_ALLOWED_HOSTS="vault.example.com"`: Host `vault.example.com` ⇒ true; Host `localhost` ⇒ false.
  - `AGENT_ALLOWED_HOSTS="vault.example.com:8443"`: cổng `443` ⇒ false.
  - `X-Forwarded-Host: vault.example.com` + Host `10.0.0.5:3000` + allowlist `vault.example.com`: không có `AGENT_TRUST_PROXY` ⇒ false; có `AGENT_TRUST_PROXY=1` ⇒ true.
  - Origin `null` ⇒ false.
- [ ] **Step 2: Chạy**. Kỳ vọng: FAIL.
- [ ] **Step 3: Cài đặt** theo spec §3.2.
  - Chuẩn hóa host: chữ thường, bỏ một dấu `.` cuối, giữ ngoặc vuông IPv6; tách cổng bằng `new URL("http://" + value)`.
  - `originAllowed` = `hostAllowed(req)` và (Origin vắng hoặc host Origin nằm trong allowlist).
  - MCP POST gọi `hostAllowed` trước khi kiểm bearer; sai thì JSON-RPC 403.
  - Run/render route đã gọi `originAllowed`, không cần sửa thêm.
- [ ] **Step 4: Chạy** `npx vitest run tests/lib/agent tests/app`. Kỳ vọng: PASS. Test route cũ nào dùng Host lạ thì sửa fixture sang `localhost`, không nới guard.
- [ ] **Step 5: Ghi nhận.**

### Task 12: URL callback MCP và tự kiểm quyền sở hữu

**Files:**
- Modify: `src/lib/agent/config.ts:24-28` (`mcpBaseUrl`)
- Create: `src/lib/agent/mcp-ownership.ts`
- Modify: `src/app/api/agent/mcp/route.ts` (GET: nhánh `?probe=`)
- Modify: `src/lib/agent/runner.ts` (gọi `ensureMcpOwnership` trước adapter)
- Test: `tests/lib/agent/mcp-ownership.test.ts`, `tests/lib/agent/runner.test.ts` (thêm case)

**Interfaces:**
- Produces:
  - `export function mcpBaseUrl(env?: NodeJS.ProcessEnv): string`
  - `export function mcpProbeProof(nonce: string): string` (HMAC-SHA256 hex, khóa module-level 32 byte, tạo bằng `randomBytes` lúc load, lưu trên `globalThis.__vaultAgentMcpKey` để sống qua HMR)
  - `export async function ensureMcpOwnership(deps?: { baseUrl?: string; fetch?: typeof fetch; now?: () => number }): Promise<{ ok: true } | { ok: false; reason: string }>`
  - `export function __resetMcpOwnershipForTest(): void`
  - `RunDeps.ensureMcp?: () => Promise<{ ok: true } | { ok: false; reason: string }>` (mặc định `ensureMcpOwnership`)

- [ ] **Step 1: Viết test.**
  - `mcpBaseUrl`:
    - `{}` ⇒ `http://127.0.0.1:3000`;
    - `{HOSTNAME:"0.0.0.0", PORT:"4000"}` ⇒ `http://127.0.0.1:4000`;
    - `{HOSTNAME:"::1"}` ⇒ `http://[::1]:3000`;
    - `{HOSTNAME:"10.1.2.3"}` ⇒ `http://10.1.2.3:3000`;
    - `{AGENT_MCP_BASE_URL:"http://x:1"}` ⇒ `http://x:1`.
  - `ensureMcpOwnership`:
    - `fetch` giả gọi thẳng GET handler thật ⇒ `ok: true` và lần sau không gọi `fetch` nữa;
    - `fetch` giả trả `{proof:"00"}` ⇒ `ok: false`; gọi lại trong 60 s không gọi `fetch`; sau 60 s (`now` giả) thì gọi lại;
    - `fetch` reject ⇒ `ok: false`.
  - runner: `ensureMcp` trả `{ok:false}` ⇒ adapter giả không được gọi, event cuối là `RUN_ERROR` có message chứa `"MCP callback"`, và `registry.create` sau đó thành công (slot đã trả).
- [ ] **Step 2: Chạy**. Kỳ vọng: FAIL.
- [ ] **Step 3: Cài đặt** theo spec §3.2.
  - GET `?probe=<32 hex>` ⇒ `200 {proof}`; nonce sai định dạng ⇒ 400; GET không có probe giữ 405 như cũ.
  - Timeout probe 2000 ms (`AbortSignal.timeout`); so proof bằng `timingSafeEqual`.
  - Runner gọi `deps.ensureMcp` ngay đầu generator, trước khi xây input adapter có `run.token`. Thất bại ⇒ yield lỗi rồi `release()`.
- [ ] **Step 4: Chạy** `npx vitest run tests/lib/agent tests/app`. Kỳ vọng: PASS. Test runner cũ truyền `ensureMcp: async () => ({ ok: true })` qua helper deps chung.
- [ ] **Step 5: Ghi nhận.**

### Task 13: Thư mục trạng thái agent không nằm trong `/tmp`

**Files:**
- Modify: `src/lib/agent/adapters/safe-dir.ts` (`privateDirPlan`, `ensurePrivateDir`)
- Modify: `src/lib/agent/adapters/claude.ts:49`, `src/lib/agent/adapters/codex.ts:103` (truyền env)
- Test: `tests/lib/agent/safe-dir.test.ts` (tạo), `tests/lib/agent/adapters.test.ts` (thêm case)

**Interfaces:**
- Produces: `privateDirPlan(override: string | undefined, defaults: string[], env?: NodeJS.ProcessEnv): PrivateDirPlan`. Mặc định `base` = `env.XDG_STATE_HOME` nếu là đường dẫn tuyệt đối, ngược lại `path.join(os.homedir(), ".local", "state")`; `segments` = `["obsidian-web", ...defaults]`.

- [ ] **Step 1: Viết test.**
  - `privateDirPlan(undefined, ["vault-agent","claude-cwd"], {XDG_STATE_HOME:"/s"})` ⇒ `{base:"/s", segments:["obsidian-web","vault-agent","claude-cwd"]}`.
  - `XDG_STATE_HOME` tương đối ⇒ dùng `homedir`.
  - Adapter: đặt `HOME`/`XDG_STATE_HOME` vào tmpdir của test; tạo sẵn `<os.tmpdir()>/vault-agent` mode 0777. Cả adapter Claude (query giả) và Codex (Codex giả) đều được gọi đúng 1 lần, không có sự kiện `error`.
  - `ensurePrivateDir` tạo được base chưa tồn tại (`<tmp>/state` chưa có).
- [ ] **Step 2: Chạy**. Kỳ vọng: FAIL.
- [ ] **Step 3: Sửa.** `ensurePrivateDir` gọi `mkdir(plan.base, { recursive: true, mode: 0o700 })` trước vòng kiểm segment. Base không bị kiểm quyền (đó là thư mục của người dùng server).
- [ ] **Step 4: Chạy** `npx vitest run tests/lib/agent`. Kỳ vọng: PASS.
- [ ] **Step 5: Ghi nhận.**

### Task 14: Vòng đời slot gắn với tiến trình con

**Files:**
- Create: `src/lib/agent/process-tracker.ts`
- Modify: `src/lib/agent/adapters/types.ts` (`EngineRunInput.processes?`)
- Modify: `src/lib/agent/adapters/claude.ts` (`buildClaudeOptions` + `spawnClaudeCodeProcess`; kiểm abort sau `await`)
- Modify: `src/lib/agent/adapters/codex.ts` (kiểm abort sau `await`; `trackCleanup`)
- Modify: `src/lib/agent/runner.ts:200-235, 330-355` (`release` async, timer)
- Modify: `src/app/api/v/[vault]/agent/run/route.ts:52-75` (`sseStream` đóng khi released)
- Test: `tests/lib/agent/process-tracker.test.ts`, `tests/lib/agent/runner.test.ts` (thêm case)

**Interfaces:**
- Produces:
  - `export interface ProcessTracker { track(child: import("node:child_process").ChildProcess): void; trackCleanup(p: Promise<unknown>): void; killAndWait(graceMs?: number): Promise<void> }`
  - `export function createProcessTracker(): ProcessTracker` (`graceMs` mặc định 1500)
  - `EngineRunInput.processes?: ProcessTracker`
  - `runAgent` trả `AsyncIterable<AgUiEvent> & { released: Promise<void> }`; `released` resolve khi slot đã trả.
  - `sseStream(events, onCancel, released?: Promise<void>)`

- [ ] **Step 1: Viết test.**
  - process-tracker: spawn `process.execPath` với script stub bỏ qua SIGTERM (`process.on("SIGTERM",()=>{}); setInterval(()=>{},1e3)`). `killAndWait(200)` resolve sau khi con thoát (`child.exitCode !== null || child.signalCode === "SIGKILL"`), trong < 1500 ms.
  - runner `cancel loops never exceed maxConcurrent live children`:
    - adapter giả spawn stub bỏ qua SIGTERM 1 s và `processes.track(child)`;
    - `RunRegistry({maxConcurrent:2})`;
    - 6 vòng: tạo run, abort `signal`, `await iterable.released`, tạo run mới;
    - đếm con còn sống bằng `process.kill(pid, 0)` ngay khi tạo run mới;
    - assert max ≤ 2 và không có `BusyError`.
  - runner `timeout frees the slot while the consumer is paused`: `timeoutMs: 100`, adapter giả yield 1 event rồi treo; consumer đọc 1 event rồi ngừng. Sau 200 ms, `registry.create` thành công.
  - Review Focus 5: `signal` đã abort trước khi gọi `runAgent` ⇒ adapter giả không spawn (bộ đếm spawn = 0) và `released` resolve.
  - route: `sseStream` với `released` resolve ⇒ reader nhận `done: true` mà không cần `it.next()` hoàn tất.
- [ ] **Step 2: Chạy**. Kỳ vọng: FAIL.
- [ ] **Step 3: Cài đặt.**
  - Claude: `spawnClaudeCodeProcess: (o) => { const c = spawn(o.command, o.args, { cwd: o.cwd, env: o.env, stdio: ["pipe","pipe","inherit"] }); input.processes?.track(c); return c; }`. Giữ đúng các trường `SpawnOptions` còn lại (đọc `sdk.d.ts:10081`), gồm `signal` nếu có.
  - Codex: SDK 0.175 không cho tiêm spawn. Dùng `input.processes?.trackCleanup(iteratorReturnPromise)` và ghi comment nêu giới hạn.
  - Cả hai adapter kiểm `input.signal.aborted` sau `ensurePrivateDir` và trước khi gọi `query`/`Codex`.
  - Runner: tạo tracker cho mỗi run. `release` lưu promise để idempotent, theo thứ tự spec: abort; `Promise.race([tracker.killAndWait(1500), sleep(5000)])` (hết 5 s thì `console.warn`); `registry.finish`; `removeCwd`. Timer gọi `release()` vô điều kiện.
  - Route: `released.then(() => controller.close())`, bọc try/catch vì controller có thể đã đóng.
- [ ] **Step 4: Chạy** `npx vitest run tests/lib/agent tests/app`. Kỳ vọng: PASS (test runner và adapters cũ vẫn xanh).
- [ ] **Step 5: Ghi nhận.**

### Task 15: README và nghiệm thu toàn bộ

**Files:**
- Modify: `web/README.md` (mục biến môi trường agent)

- [ ] **Step 1: Cập nhật README** theo spec §6:
  - `AGENT_ALLOWED_HOSTS` (ví dụ `vault.example.com,localhost`), `AGENT_TRUST_PROXY=1`;
  - `HOSTNAME` hoặc `AGENT_MCP_BASE_URL` khi bind IP cụ thể;
  - thư mục trạng thái `~/.local/state/obsidian-web` hoặc `$XDG_STATE_HOME/obsidian-web`, cùng `AGENT_CLAUDE_CWD` và `AGENT_CODEX_HOME`;
  - `/agent/render` có thể trả 429.
- [ ] **Step 2:** `npx vitest run`. Kỳ vọng: toàn bộ PASS. Ghi số test.
- [ ] **Step 3:** `npm run lint`. Kỳ vọng: 0 error.
- [ ] **Step 4:** `npx tsc --noEmit -p .`. Kỳ vọng: 0 error.
- [ ] **Step 5:** `npm run bench:vault`. So với số đo ở Task 7 Step 0: tăng ≤ 25%.
- [ ] **Step 6: Chạy lại các fixture run-2 trong sandbox audit.** Với mỗi agent `v-*` của `~/security-audit-skill/obsidian-web/run-2/agents/`, chạy lại test trong `scratch/` của nó bằng `bin/sbx-run` (đúng lệnh đã ghi trong `verdicts/<vid>.json`). Kỳ vọng: không còn tái hiện kết quả trong báo cáo. Ghi bảng kết quả 16 dòng vào báo cáo cuối.
- [ ] **Step 7: Ghi nhận** danh sách mọi file đã tạo/sửa.
