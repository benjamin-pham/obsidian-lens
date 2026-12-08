# Thiết kế: Tương tác Obsidian WebGL Graph View

**Ngày:** 2026-12-09  
**Trạng thái:** Chờ người dùng rà soát spec trước khi lập implementation plan  
**Ngữ cảnh:** Nâng cấp toàn diện tính năng Graph View (Global Graph + Local Graph) sang kiến trúc WebGL (`pixi.js` + `d3-force` + `d3-zoom`) với trải nghiệm tương tác, vật lý, bảng cài đặt và tích hợp tab giống Obsidian Desktop.

---

## 1. Mục tiêu, Nguyên tắc & Phạm vi

### Mục tiêu
Xây dựng lại Graph View đạt trải nghiệm tương tác sát nhất với Obsidian Desktop:
- **Engine WebGL hiệu năng cao:** Sử dụng `pixi.js` (v8, tự động fallback về Canvas nếu thiếu WebGL) kết hợp `d3-force` (vật lý lực) và `d3-zoom` (pan/zoom mượt theo vị trí con trỏ), thay thế `react-force-graph-2d`.
- **Tương tác & cảm giác vật lý chuẩn Obsidian:**
  - Hover node để highlight node + hàng xóm trực tiếp + cạnh nối và làm mờ mượt (`lerp` xuống ~15% opacity) các phần tử không liên quan.
  - Kéo thả node đàn hồi (khóa tạm `fx`/`fy` khi kéo, nâng `alphaTarget`, thả ra giải phóng về mô phỏng tự do; phân biệt click vs drag theo ngưỡng 5px).
  - Kích thước node tỷ lệ theo số liên kết (degree), vòng nhấn cho note đang mở, mũi tên hướng link (`Arrows`), và nhãn mờ dần theo mức zoom (`Text fade threshold`).
- **Điều hướng & Page Preview:**
  - Click mở note (hoặc mở Search với `#tag` nếu click vào tag node ảo).
  - `Ctrl`/`Cmd` + Click (hoặc chuột giữa) mở note ở **Split Pane** bên phải mà vẫn giữ Graph đang mở.
  - Giữ `Ctrl`/`Cmd` + Hover lên node hiển thị **Page Preview** popover (tái sử dụng `fetchNotePreview` cache).
  - Điều khiển `Zoom to fit`, `Zoom +/-`, và double-click nền trống để căn giữa đồ thị.
- **Bảng Graph Settings đầy đủ 4 mục gập:** `Filters`, `Groups`, `Display`, `Forces` + nút `Reset` về mặc định + nút `Animate` phát lại quá trình hình thành đồ thị.
- **Global Graph như một Tab thực thụ:** Mở trong vùng làm việc chính cùng hàng với các tab note trong `TabBar` (thay thế Dialog modal cũ), đồng thời giữ **Local Graph** ở `RightSidebar`; lưu cấu hình `global` và `local` độc lập vào `localStorage`.

### Nguyên tắc kiến trúc
- **Tách biệt Pure Logic / WebGL Engine / React UI:** Toàn bộ lọc, cú pháp query, color groups, chuyển đổi lực, và chuẩn hóa cấu hình là pure functions trong `web/src/lib/obsidian/` để unit test độc lập không cần WebGL.
- **Zero React Re-render trong vòng lặp 60fps:** Mọi cập nhật vị trí vật lý, lerp opacity khi hover, pan/zoom đều chạy trực tiếp trong `GraphEngine` (`pixi.js` ticker + `d3-force`), chỉ bắn callback ra React khi thay đổi node hover, click, hoặc trạng thái animate/error.
- **An toàn tài nguyên GPU & SSR:** `pixi.js` chỉ được import/khởi tạo phía client; luôn hủy `d3.forceSimulation`, `ResizeObserver`, listeners và gọi `app.destroy()` khi unmount; xử lý `webglcontextlost` an toàn.

### Ngoài phạm vi
- Chỉnh sửa, tạo mới note hoặc vẽ liên kết mới từ Graph View (ứng dụng là read-only vault viewer).
- Hiển thị tệp đính kèm (attachments) như node riêng lẻ (vì `VaultIndex.graph` chỉ lập chỉ mục note và `.canvas`; `Show tags` tạo tag node ảo từ `node.tags` có sẵn).

---

## 2. Cấu trúc Module & Dependencies

### Dependencies (`web/package.json`)
- **Thêm mới:** `pixi.js`, `d3-force`, `d3-zoom`, `d3-selection`, cùng `@types/d3-force`, `@types/d3-zoom`, `@types/d3-selection`.
- **Gỡ bỏ:** `react-force-graph-2d`.

### Bản đồ file
- `web/src/lib/obsidian/graph-settings.ts` *(mới)*: Kiểu dữ liệu cấu hình `GraphSettings`, giá trị mặc định cho `global` và `local`, bảng màu preset cho Groups, và hàm `normalizeGraphSettings`.
- `web/src/lib/obsidian/graph-filter.ts` *(nâng cấp)*: Parser cú pháp query Obsidian (`#tag`, `tag:`, `path:`, `file:`, phủ định `-`, văn bản thường), lọc Local Graph theo `depth` + `showIncoming`/`showOutgoing`, tùy chọn `showTags` (tạo tag node ảo), `showOrphans`, tính `degree` từng node, và áp dụng `ColorGroup` (quy tắc khớp đầu tiên thắng).
- `web/src/lib/obsidian/graph-forces.ts` *(mới)*: Hàm thuần chuyển đổi slider Forces (`0..1` / `0..20` / `30..500`) sang tham số `d3-force`, tính bán kính node theo degree + `nodeSize`, tính alpha nhãn theo `globalScale` + `textFadeThreshold`, và tính transform `zoomToFit`.
- `web/src/components/obsidian/graph-engine.ts` *(mới)*: Lớp `GraphEngine` (client-only) bọc `PIXI.Application`, 3 container layer (`linksLayer`, `nodesLayer`, `labelsLayer`), `d3.forceSimulation`, `d3.zoom`, hit-testing, hover lerp, elastic drag, và chế độ `Animate`.
- `web/src/components/obsidian/graph-settings-panel.tsx` *(mới)*: Panel gập 4 mục (`Filters`, `Groups`, `Display`, `Forces`) + nút `Reset`.
- `web/src/components/obsidian/graph-node-preview.tsx` *(mới)*: Popover Page Preview khi giữ `Ctrl`/`Cmd` + hover lên node note `.md`.
- `web/src/components/obsidian/graph-view.tsx` *(viết lại)*: Component React kết nối `GraphEngine`, `GraphSettingsPanel`, `GraphNodePreview`, toolbar góc (`Zoom to fit`, `Zoom +/-`, `Settings`), và trạng thái rỗng/lỗi WebGL.
- `web/src/stores/workspace-store.ts` *(nâng cấp)*: Thêm tab đặc biệt `GLOBAL_GRAPH_TAB_SLUG = "__graph__"`, state `globalGraphActive`, actions `openGlobalGraphTab` / `setGlobalGraphActive`, và lưu `globalGraphSettings` + `localGraphSettings` độc lập trong `persist`.
- `web/src/components/layout/tab-bar.tsx`, `ribbon.tsx`, `mobile-header.tsx`, `workspace-shell.tsx` *(cập nhật)*: Tích hợp Global Graph như một tab chính thức, phím tắt `Ctrl`/`Cmd + G`, gỡ Dialog modal cũ.

---

## 3. Thiết kế Dữ liệu, Bộ lọc & Cài đặt (`src/lib/obsidian/`)

### 3.1. Schema `GraphSettings` (`graph-settings.ts`)
```ts
export interface GraphColorGroup {
  id: string;
  query: string;
  color: string; // Hex, VD: "#e05252"
}

export interface GraphSettings {
  filters: {
    searchQuery: string;
    showTags: boolean;
    showOrphans: boolean;
    depth: 1 | 2 | 3;         // Chỉ dùng ở mode="local"
    showIncoming: boolean;    // Chỉ dùng ở mode="local"
    showOutgoing: boolean;    // Chỉ dùng ở mode="local"
  };
  groups: GraphColorGroup[];
  display: {
    showArrows: boolean;
    textFadeThreshold: number; // -3 đến 3 (mặc định 0)
    nodeSize: number;          // 0.5 đến 3 (mặc định 1)
    linkThickness: number;     // 0.5 đến 4 (mặc định 1)
  };
  forces: {
    centerForce: number;       // 0 đến 1 (mặc định 0.5)
    repelForce: number;        // 0 đến 20 (mặc định 10)
    linkForce: number;         // 0 đến 1 (mặc định 0.5)
    linkDistance: number;      // 30 đến 500 (mặc định 120)
  };
}
```
- **Giá trị mặc định khác nhau giữa `global` và `local`:**
  - `global`: `linkDistance: 120`, `repelForce: 10`, `nodeSize: 1`, `textFadeThreshold: 0`, `showOrphans: true`, `showTags: false`.
  - `local`: `depth: 1`, `showIncoming: true`, `showOutgoing: true`, `linkDistance: 90`, `repelForce: 8`, `nodeSize: 1.1`, `textFadeThreshold: -1` (nhãn dễ hiện hơn trong khung sidebar nhỏ).
- `normalizeGraphSettings(raw, mode)` kiểm tra và kẹp (clamp) mọi giá trị số về khoảng hợp lệ, bổ sung field thiếu từ mặc định để đảm bảo tương thích ngược với `localStorage`.

### 3.2. Cú pháp Query & Lọc Đồ thị (`graph-filter.ts`)
- Chuỗi `searchQuery` được tách thành các token (hỗ trợ ngoặc kép cho cụm có dấu cách, VD: `path:"Daily Notes"`). Mỗi token có thể có tiền tố `-` (phủ định). Tất cả token kết hợp theo phép **AND**:
  - `#tag` hoặc `tag:foo`: khớp chính xác tag `foo` hoặc tag con `foo/...` (không phân biệt hoa thường).
  - `path:dir`: khớp nếu `node.folder` hoặc `node.slug` chứa `dir` (không phân biệt hoa thường).
  - `file:name`: khớp nếu `node.title` hoặc `node.name` chứa `name`.
  - Token thường: khớp nếu `title`, `slug`, `folder` hoặc bất kỳ `tag` nào chứa chuỗi đó.
- **Mở rộng `PreparedGraphNode`:**
  - Thêm `kind: "note" | "canvas" | "tag"`, `degree: number`, và `groupColor?: string`.
  - Node `.canvas` được nhận diện từ `slug.toLowerCase().endsWith(".canvas")`.
  - Khi `showTags === true`, tạo các node ảo `id: "tag:<tagName>"`, `kind: "tag"`, `title: "#<tagName>"` nối tới mọi note còn lại có tag đó.
- **Local Graph (`mode === "local"`):**
  - Chạy BFS từ `currentSlug` theo `depth` (`1..3`).
  - Tại bước hop 1 (hoặc toàn bộ cạnh duyệt), tôn trọng `showIncoming` (cạnh có `target === current`) và `showOutgoing` (cạnh có `source === current`). Nếu cả hai đều `false`, chỉ hiển thị chính node `currentSlug`.
- **Color Groups:** Duyệt `groups` từ trên xuống; nhóm đầu tiên có `query.trim()` không rỗng và khớp với node sẽ gán `groupColor = group.color`.

### 3.3. Chuyển đổi Lực & Hiển thị (`graph-forces.ts`)
- `computeForceParams(forces)`:
  - `centerStrength = forces.centerForce * 0.15` (dùng cho `forceX(0).strength(centerStrength)` và `forceY(0).strength(centerStrength)` để kéo từng cụm rời rạc về tâm giống Obsidian, thay vì chỉ dịch trọng tâm bằng `forceCenter`).
  - `chargeStrength = -(forces.repelForce * 25 + 20)` (từ `-20` đến `-520`).
  - `linkStrength = forces.linkForce * 0.8`.
  - `linkDistance = forces.linkDistance`.
- `computeNodeRadius(degree, nodeSize, isCurrent)`:
  - `base = isCurrent ? 5.5 : 4`
  - `radius = (base + Math.min(Math.sqrt(degree) * 1.8, 10)) * nodeSize`
- `computeLabelAlpha(globalScale, textFadeThreshold)`:
  - Ngưỡng bắt đầu hiện `fadeStart = Math.pow(1.4, -textFadeThreshold) * 0.65`
  - Ngưỡng hiện rõ hoàn toàn `fadeEnd = fadeStart * 2.0`
  - Nội suy tuyến tính clamp về `[0, 1]`. (Node đang hover, hàng xóm của nó, hoặc `currentSlug` luôn có alpha mục tiêu `1`.)

---

## 4. WebGL Engine & Tương tác (`graph-engine.ts`)

### 4.1. Kiến trúc render 3 layer (`pixi.js` v8)
- `viewportContainer` nhận trực tiếp ma trận dịch chuyển & phóng to từ `d3-zoom`: `position.set(transform.x, transform.y)` và `scale.set(transform.k)`.
- Bên trong `viewportContainer` gồm 3 layer cố định theo thứ tự z-index:
  1. `linksLayer`: 1 `PIXI.Graphics` vẽ lại các cạnh (và đầu mũi tên khi `showArrows === true`) mỗi frame khi simulation còn chạy hoặc opacity đang chuyển tiếp.
  2. `nodesLayer`: các `PIXI.Graphics` (hoặc sprite/circle) cho từng node, cập nhật vị trí `(x, y)`, màu sắc, viền active/hover và `alpha`.
  3. `labelsLayer`: `PIXI.Text` cho từng node (tạo lười hoặc chỉ bật `visible = alpha > 0.02`), giữ kích thước chữ ổn định trên màn hình bằng cách chia ngược tỷ lệ zoom (`1 / Math.pow(k, 0.75)` có clamp min/max).

### 4.2. Vòng lặp Hover Highlight & Lerp mượt
- Khi con trỏ di chuyển trên canvas, chuyển tọa độ màn hình sang tọa độ graph bằng `transform.invert([sx, sy])`, tìm node gần nhất nằm trong `radius + 4 / transform.k`.
- Duy trì `targetAlpha` và `currentAlpha` cho từng node/cạnh; mỗi tick của PixiJS nội suy `currentAlpha += (targetAlpha - currentAlpha) * 0.2`.
  - Không hover: tất cả `targetAlpha = 1`.
  - Đang hover node `H`: `H` và các hàng xóm trực tiếp có `targetAlpha = 1` (node `H` dùng màu accent + vòng sáng; cạnh kề `H` dùng màu accent và độ dày tăng nhẹ); các node/cạnh khác có `targetAlpha = 0.15`.

### 4.3. Elastic Drag vs Pan vs Click
- `d3-zoom` gắn lên `<canvas>`, nhưng filter sự kiện `mousedown`/`pointerdown`:
  - Nếu điểm nhấn trúng một node → **chặn `d3-zoom`**, bắt đầu phiên drag node: ghi nhận `startScreenPos`, gắn `pointermove`/`pointerup` trên `window`.
  - Khi di chuyển vượt `5px` → đánh dấu `isDragging = true`, gán `node.fx = graphX; node.fy = graphY` và gọi `simulation.alphaTarget(0.3).restart()`.
  - Khi `pointerup`:
    - Nếu `isDragging`: giải phóng `node.fx = null; node.fy = null; simulation.alphaTarget(0)`.
    - Nếu không kéo (`<= 5px`): gọi `onClickNode(node, { ctrlOrMeta, middleButton })`.
  - Nếu điểm nhấn ở nền trống → để `d3-zoom` xử lý pan mượt; double-click nền trống gọi `zoomToFit(300)`.

### 4.4. Chế độ `Animate` (Timelapse)
- Khi bấm **Animate**: sắp xếp các node theo thứ tự khám phá (ưu tiên node có degree cao trước rồi lan dần theo cạnh nối), đặt `visibleCount` tăng dần theo thời gian (toàn bộ chu kỳ ~4–6 giây, tối thiểu 1 node/bước), chỉ cho phép các node và cạnh thuộc tập đã hiện tham gia render + reheat nhẹ simulation.
- Bấm **Stop** (hoặc khi hoàn tất) lập tức hiện đủ 100% node và cạnh.

### 4.5. `Ctrl`/`Cmd` + Hover Page Preview (`graph-node-preview.tsx`)
- `GraphView` lắng nghe trạng thái phím `Control` / `Meta` (`keydown`/`keyup`/`blur`) kết hợp callback `onHoverNode(node, screenPos)` từ `GraphEngine`.
- Chỉ kích hoạt khi: `node !== null`, `node.kind === "note"` (bỏ qua `.canvas` và `#tag`), và phím `Ctrl`/`Cmd` đang giữ.
- Sau độ trễ `250ms`, gọi `fetchNotePreview(node.slug)` (tái sử dụng cache sẵn có của `HoverPreview`) và hiển thị popover tại vị trí tránh tràn mép viewport.
- Khi người dùng di chuột vào bên trong popover, giữ popover mở để đọc/cuộn; ẩn khi rời cả node lẫn popover hoặc bấm `Esc`.

---

## 5. Tích hợp Tab Global Graph trong Workspace

### 5.1. Store (`web/src/stores/workspace-store.ts`)
- Xuất hằng `GLOBAL_GRAPH_TAB_SLUG = "__graph__"`.
- Mở rộng `WorkspaceTab`: thêm `kind?: "note" | "graph"`.
- Thêm state:
  - `globalGraphActive: boolean` (transient — không cần lưu đang active, hoặc mở khi click tab/nút Graph; bỏ `globalGraphOpen` modal cũ).
  - `globalGraphSettings: GraphSettings` (persisted).
  - `localGraphSettings: GraphSettings` (persisted).
- Thêm actions:
  - `openGlobalGraphTab()`: đảm bảo tab `{ slug: GLOBAL_GRAPH_TAB_SLUG, title: "Graph view", kind: "graph" }` có trong `openTabs` và đặt `globalGraphActive: true`.
  - `setGlobalGraphActive(active: boolean)`.
  - `updateGraphSettings(mode: "global" | "local", updater)` và `resetGraphSettings(mode: "global" | "local")`.
- Khi `syncActiveNote(slug, title)` chạy (người dùng mở một note mới) hoặc `goBack()`/`goForward()`, tự động đặt `globalGraphActive: false` nhưng **không xóa** tab `__graph__` khỏi `openTabs`.
- Khi `closeTab(GLOBAL_GRAPH_TAB_SLUG, ...)` được gọi: xóa tab `__graph__` khỏi `openTabs`, đặt `globalGraphActive: false` và trả về `null` (giữ nguyên URL note đang mở mà không cần điều hướng lại).
- Trong `TabBar`, bỏ qua `validSlugs.has(t.slug)` cho tab có `t.slug === GLOBAL_GRAPH_TAB_SLUG` để tab Graph không bị lọc mất.

### 5.2. `WorkspaceShell`, `TabBar`, `Ribbon`, `MobileHeader`
- **Ribbon**: nút `GitFork` gọi `openGlobalGraphTab()`, hiển thị trạng thái active khi `globalGraphActive` là `true`; cập nhật tooltip có phím tắt `(Ctrl/Cmd + G)`.
- **Phím tắt toàn cục** trong `WorkspaceShell`: `Ctrl`/`Cmd + G` mở (hoặc focus) Global Graph tab (trừ khi đang gõ trong input/textarea).
- **TabBar**:
  - Render tab `__graph__` với icon `GitFork`, tiêu đề `"Graph view"`, hỗ trợ Pin/Unpin, đóng bằng nút `X` hoặc chuột giữa (`auxclick`).
  - Click vào tab `__graph__` gọi `setGlobalGraphActive(true)` (không thay đổi URL note hiện tại).
  - Click vào tab note bất kỳ gọi `setGlobalGraphActive(false)` và điều hướng tới note đó.
- **WorkspaceShell main pane**:
  - Khi `globalGraphActive === true`: render `<GraphView mode="global" currentSlug={currentNote.slug} />` chiếm 100% khung đọc chính (song song với `SplitPane` nếu đang mở Split View!).
  - Trên mobile (`md:hidden`), hiển thị thêm thanh nhỏ ở đầu khung Graph có tiêu đề `"Graph view"` và nút `"Back to note"` để thoát về note đang đọc.
  - Gỡ bỏ `Dialog` Global Graph cũ.
- **Điều hướng từ `GraphView`**:
  - Click node `note` hoặc `canvas`: `setGlobalGraphActive(false)` + `router.push(encodeNoteHref(node.slug))` (riêng Local Graph trên mobile cũng gọi `onNavigate?.()` để đóng right sheet).
  - `Ctrl`/`Cmd` + Click node `note`: gọi `openSplitNote(node.slug)` (không đóng Global Graph).
  - Click node `tag` ảo: gọi `openSearchWithQuery(\`#\${tagName}\`)` (và trên mobile đóng sheet nếu cần).

---

## 6. Xử lý Lỗi & Edge Cases

- **WebGL không khả dụng / Context Lost:** Khởi tạo `PIXI.Application` với `preference: "webgl"` (tự fallback Canvas khi WebGL không hỗ trợ). Gắn listener `webglcontextlost` lên canvas; nếu xảy ra, hiển thị thông báo kèm nút "Reload graph" để khởi tạo lại engine sạch.
- **Unmount / Resize liên tục:** Mọi `init()` async của PixiJS v8 đều kiểm tra cờ `destroyed` sau `await app.init(...)` để tránh lỗi khi React StrictMode mount/unmount nhanh; `ResizeObserver` cập nhật kích thước renderer an toàn khi `width > 0 && height > 0`.
- **Bộ lọc trả về 0 node:** Hiển thị overlay giữa khung `"No graph nodes match your filters"` kèm nút `"Reset filters"`.
- **Vault nhỏ (1–2 node) hoặc đồ thị rời rạc:** `zoomToFit` kẹp mức zoom tối đa (`maxFitZoom = 2.0`) để không phóng quá to khi chỉ có 1–2 node.

---

## 7. Chiến lược Kiểm thử (Testing)

Tất cả test chạy qua `npm test` (Vitest) và kiểm tra build qua `npm run build` trong thư mục `web/`:

1. **`web/src/lib/obsidian/__tests__/graph-settings.test.ts`:**
   - Giá trị mặc định tách biệt cho `global` và `local`.
   - `normalizeGraphSettings` kẹp giá trị vượt biên, giữ nguyên group hợp lệ, bổ sung field thiếu từ dữ liệu cũ.
2. **`web/src/lib/obsidian/__tests__/graph-filter.test.ts`:**
   - Khớp query phức hợp (`#tag`, `tag:sub`, `path:`, `file:`, `-` phủ định, dấu ngoặc kép).
   - `showTags` sinh node tag ảo và cạnh đúng; `showOrphans` giữ đúng `currentSlug` ở Local mode.
   - Local Graph `depth` (1–3) kết hợp `showIncoming` / `showOutgoing`.
   - Tính `degree` chính xác và quy tắc Color Groups ưu tiên nhóm khớp đầu tiên.
3. **`web/src/lib/obsidian/__tests__/graph-forces.test.ts`:**
   - Quy đổi Forces sliders → tham số d3-force đúng khoảng.
   - Tính bán kính node theo degree, nội suy `computeLabelAlpha` quanh `textFadeThreshold`, và `computeFitTransform` với 0, 1, và nhiều node.
4. **`web/src/stores/__tests__/workspace-store.test.ts`:**
   - `openGlobalGraphTab`, chuyển qua lại giữa tab Graph và tab Note (`syncActiveNote` giữ tab Graph mở), đóng/pin tab Graph.
   - `updateGraphSettings` và `resetGraphSettings` tách biệt giữa `global` và `local`.
5. **`web/src/components/obsidian/__tests__/graph-settings-panel.test.tsx` & `graph-view.test.tsx`:**
   - Render 4 mục gập (`Filters`, `Groups`, `Display`, `Forces`), thêm/sửa/xóa Color Group, kéo slider, nút Reset.
   - Mock `GraphEngine` để test nút `Zoom to fit`, `Animate`, trạng thái rỗng kèm nút `Reset filters`, và xử lý `Ctrl`/`Cmd` + click mở Split Pane.
