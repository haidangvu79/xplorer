# PDF_TOOLS_PLAN — Công cụ PDF cơ bản trong Xplorer

Trạng thái (23/12/2026): **đã chốt 3 quyết định; P1 đã viết mã, chưa chạy kiểm (tsc, vitest, eslint, cargo test).** P2–P5 chưa làm. Nhánh: `feature/pdf-tools`, tách từ `claude/ui-neutral`.

## Mục tiêu

Lấy 5 việc hay làm nhất từ PDF Workbench (app riêng của người dùng, `Downloads/pdfworkbench`) đưa vào Xplorer. Người dùng chọn file, chuột phải và xong, không phải mở app khác:

1. **Ghép** nhiều PDF thành một.
2. **Tách** từng trang, hoặc **trích** một số trang ra file mới.
3. **Nén** PDF.
4. **Ảnh → PDF**: chọn nhiều ảnh, ra một PDF.
5. **Xoay** trang.

Finder làm được một phần (Quick Actions → Create PDF, Rotate) nhưng ít người biết. Preview nén làm ảnh mờ hẳn. Windows không có việc nào trong số này.

**Ngoài phạm vi:** ký, chú thích, sửa chữ, OCR, che thông tin, điền form, PDF → Word, so sánh, xử lý hàng loạt. Những việc này cần màn hình làm việc riêng, nên giữ ở PDF Workbench. Có thể làm sau lệnh "Mở bằng PDF Workbench", là việc riêng.

## Giao diện

Giữ hướng "gọn mặc định" của `UI_SIMPLE_PLAN.md`:

- **Không thêm khung hay nút mới.** Chỉ thêm một mục **"PDF ▸"** trong menu chuột phải, theo mẫu mục Archive trong `lib/context-menu-factory.ts`.
- **Mục chỉ hiện khi có việc để làm:**

| Đang chọn | Mục trong "PDF ▸" |
|---|---|
| 1 file PDF | Tách từng trang, Trích trang…, Nén…, Xoay trái, Xoay phải |
| Từ 2 file PDF trở lên | Ghép thành một PDF, Nén… |
| Ảnh (1 hoặc nhiều) | Tạo PDF |
| PDF lẫn ảnh | Ghép thành một PDF (ảnh thành trang) |
| Thư mục hoặc file khác | Không hiện "PDF ▸" |

- **Hiện cả khi công tắc Advanced features tắt**, vì đây là việc cơ bản.
- **Hộp thoại chỉ dùng khi cần:**
  - **Trích trang:** một ô nhập dạng `1-3, 5`.
  - **Nén:** chọn mức, hiện dung lượng hiện tại. Dùng `showInputToast` hoặc một hộp thoại nhỏ có sẵn, không làm trang mới.
- **Ghép theo thứ tự tên file**, như Finder sắp. Muốn đổi thứ tự thì đổi tên trước. Không làm màn hình xếp thứ tự.

## Kết quả và an toàn

- **Không bao giờ ghi đè file gốc.** Kết quả là file mới cùng thư mục:
  - ghép: `<tên file đầu> (merged).pdf`;
  - tách: thư mục `<tên>/` chứa `<tên> p1.pdf`, `<tên> p2.pdf`…;
  - trích: `<tên> p1-3,5.pdf`;
  - nén: `<tên> (compressed).pdf`;
  - xoay: `<tên> (rotated).pdf`;
  - ảnh → PDF: `<tên ảnh đầu>.pdf`.
- **Trùng tên** thì thêm ` 2`, ` 3`, như khi Finder sao chép.
- **Xong thì chọn sẵn file mới** (dùng `use-select-when-listed.ts` của Phase 3), kèm thông báo.
- **Nén mà không nhỏ hơn bản gốc** thì báo và không tạo file.
- **Lỗi** (PDF có mật khẩu, file hỏng, ảnh không đọc được) thì báo rõ tên file, không tạo file dở dang.

## Quyết định kỹ thuật

- **Thư viện:** thêm `pdf-lib` (MIT), cùng thư viện PDF Workbench đang dùng, chạy trong webview. Đọc PDF để vẽ lại khi nén thì dùng `pdfjs-dist` bản 5 mà Xplorer đã có. PDF Workbench dùng bản 4, nên phải chỉnh API cho hợp.
- **Không chép nguyên mã PDF Workbench.** Mã ở đó gắn với `store`, `kinds`, `output` của app. Viết lại gọn bằng TypeScript, lấy cách làm và ca test từ PDF Workbench:
  - ghép, tách, trích, xoay, ảnh → PDF: dùng `PDFDocument.copyPages`, `setRotation`, `embedJpg`/`embedPng`;
  - nén: chuyển `core/compress.js`, chỉ phần nén ảnh trong PDF với 3 mức `light`/`medium`/`strong`. Bỏ chế độ `raster` (vẽ lại cả trang thành ảnh) và phần dò mã QR/2D-Doc. Hai phần này để sau nếu cần.
- **Ghi file nhị phân:** Xplorer có `readBinaryFile` nhưng chưa có lệnh ghi. Thêm lệnh Rust `write_binary_file`:
  - logic trong `operations/`;
  - đăng ký trong `main.rs`;
  - service trong `packages/sdk`;
  - đi qua `TauriAPI`, không gọi `invoke()` trực tiếp.

  Lệnh từ chối ghi đè file đã có.
- **Mã nằm ở:** `lib/pdf-tools/` gồm `merge.ts`, `pages.ts` (tách, trích, xoay), `images.ts`, `compress.ts`, `output-name.ts`, mỗi file dưới 300 dòng. Menu gọi qua `actions` của context-menu-factory như các mục khác.
- **Tải chậm:** `pdf-lib` chỉ được nạp (`import()`) khi người dùng bấm, để không làm app mở chậm hơn.
- **Ảnh:** `pdf-lib` chỉ nhận JPEG và PNG. WebP, HEIC, GIF thì vẽ qua canvas rồi xuất JPEG. HEIC (ảnh iPhone) đọc được trên Mac (WebKit) nhưng không đọc được trên Windows (WebView2): báo rõ, không bỏ qua trong im lặng.
- **i18n:** key mới trong cả 4 locale (en, zh, ja, id), namespace `contextMenu.pdf.*`.

## Các bước

| # | Việc | Người làm | Cần xong trước |
|---|---|---|---|
| P1 | Lệnh `write_binary_file` (Rust, SDK, TauriAPI, mock trong test setup) và `output-name.ts` (đặt tên, tránh trùng) | Claude | – |
| P2 | `merge.ts`, `pages.ts`, `images.ts` kèm test với file PDF mẫu nhỏ (có trang ngang, trang đã xoay, PDF có mật khẩu, file hỏng) | Antigravity | P1 |
| P3 | Mục "PDF ▸" trong menu, hộp thoại trích trang, thông báo, chọn file mới, i18n | Claude | P1 |
| P4 | `compress.ts` (3 mức, không lớn hơn bản gốc), hộp thoại nén | Claude | P2, P3 |
| P5 | Kiểm trong app thật trên Windows (`tauri dev`), rồi trên Mac; ghi kết quả vào phần cuối file này | Claude và người dùng | P1–P4 |

P2 và P3 chạy song song được vì không sửa chung file. Cách phối hợp giống U3/U4 và S2/S3: Antigravity làm trong worktree riêng, chỉ sửa file được giao; Claude chạy tsc, vitest, eslint và review.

## Tiêu chí nghiệm thu

- Ghép 3 PDF (có một trang ngang) ra đúng số trang, đúng thứ tự, đúng hướng.
- Trích `1-3, 5` từ PDF 10 trang ra 4 trang. Ô nhập sai (`0`, `11`, `3-1`, chữ) thì báo lỗi, không tạo file.
- Xoay giữ nguyên chữ chọn được, không biến trang thành ảnh.
- Nén một PDF scan khoảng 10 MB ở mức `medium` nhỏ đi ít nhất 50% và chữ vẫn đọc được. PDF chỉ có chữ thì báo "không nhỏ hơn" và không tạo file.
- 5 ảnh JPEG và PNG thành một PDF 5 trang, giữ đúng hướng ảnh (EXIF).
- File gốc không đổi (so sánh hash trước và sau).
- PDF có mật khẩu và file hỏng: báo lỗi có tên file, không treo app.
- App không mở chậm hơn: `pdf-lib` không có trong bundle chính.
- tsc, vitest (test mới), eslint, clippy sạch ở phần đã sửa.

## Rủi ro

- **PDF lớn** (trên 100 MB) đọc hết vào bộ nhớ của webview. Cảnh báo trước khi làm, như PDF Workbench làm trên điện thoại.
- **Ghép làm mất mục lục (bookmark)** và có thể làm trùng tên ô form. `pdf-lib` không gộp hai thứ này. Ghi vào giới hạn đã biết.
- **Nén** cần canvas để vẽ lại ảnh, chạy trên luồng giao diện. PDF nhiều ảnh có thể làm app khựng vài giây. Hiện tiến độ, và cân nhắc `OffscreenCanvas` trong worker nếu đo thấy chậm.

## Người dùng đã quyết định (23/12/2026)

1. **Tên file kết quả:** hậu tố tiếng Anh cố định như trên (`(merged)`, `(compressed)`, `(rotated)`…), giống Finder. Không dịch theo ngôn ngữ giao diện.
2. **Hiện "PDF ▸" khi công tắc Advanced features tắt:** **có**.
3. **Nén:** 3 mức `light`/`medium`/`strong`. Chưa có "nén tới dung lượng tối đa" như PDF Workbench.
