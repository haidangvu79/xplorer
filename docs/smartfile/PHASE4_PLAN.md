# PHASE4_PLAN — Tìm trong nội dung tài liệu

Trạng thái (22/12/2026): **người dùng đã duyệt, cả bốn đề xuất ở cuối. Đợt 1 (4.0) và đợt 2 (4.1–4.5) xong; đã gộp vào `claude/ui-neutral`. Tiếp theo là đợt 3.** Người dùng đã đồng ý dùng `objc2`. Nhánh: `feature/phase4`, tách từ `claude/ui-neutral`.

## Mục tiêu

1. Gõ một cụm từ và ra các PDF, Word, Excel, PowerPoint, văn bản có chứa nó, kèm đoạn trích.
2. Tìm được khi gõ không dấu, như tìm theo tên hiện nay.
3. Tìm theo tên vẫn nhanh như cũ. Việc đọc nội dung chạy nền, tạm dừng được, và không làm nặng máy.
4. Người dùng biết file nào đã đọc, file nào chưa và vì sao.

**Ngoài phạm vi:** AI và tìm theo ngữ nghĩa (Phase 5), nhận dạng chữ trong ảnh hoặc PDF scan (OCR), nội dung email, file nén.

## Số liệu thật

Đếm từ index hiện có trên máy này (196.000 mục trong `~`, đã trừ `~/Library` và `node_modules`). Chỉ đọc tên và kích thước, không mở file.

| Nhóm | Số file | Dung lượng | > 1 MB | > 50 MB | Dung lượng nếu cắt mỗi file ở 1 MB |
|---|---|---|---|---|---|
| PDF | 1.041 | 4.512 MB | 170 | 40 | – |
| Word, Excel, PowerPoint (đuôi mới) | 58 | 38 MB | 2 | 0 | – |
| Word, Excel, RTF (đuôi cũ) | 4 | 2 MB | 1 | 0 | – |
| Văn bản (txt, md, csv, log…) | 13.228 | 3.881 MB | 619 | 2 | 787 MB |
| Mã nguồn | 46.469 | 791 MB | 45 | 0 | 762 MB |
| Dữ liệu (json, xml, html…) | 4.017 | 509 MB | 73 | 0 | 160 MB |

Rút ra:

- **PDF là phần chính** của "tài liệu", và là phần khó đọc nhất.
- **Mã nguồn chiếm 72% số file** nhưng ít khi là thứ cần tìm trong ô tìm kiếm chung. Nên để tắt mặc định.
- **Văn bản có nhiều file rất lớn** (log, csv). Giới hạn 1 MB mỗi file giảm lượng phải đọc từ 3,9 GB xuống 0,8 GB.

Thử SQLite FTS5 với 1.247 file văn bản của repo này (11,5 MB):

| Kiểu lưu | Kích thước index so với văn bản | Tìm cụm từ | Tìm đoạn giữa từ |
|---|---|---|---|
| Lưu cả nội dung | 151% | Có | Không |
| **Chỉ lưu index** | **45%** | **Có** | Không |
| Chỉ lưu index, bỏ vị trí từ | 14% | Không | Không |
| Trigram | 236% | Có | Có |

Mẫu nhỏ, bản debug. Query dưới 1 ms ở mẫu này, **không** dùng để kết luận cho 65.000 file.

## Kết quả bước 4.0

Chạy lại: `cargo bench --bench content_index -- fts 65000 12` và `cargo bench --bench extract_documents -- 2000`. Máy M1 Pro, bản release, đang dùng pin.

### SQLite FTS5 so với engine cũ (văn bản giả lập, tần suất từ như thật)

| | FTS5, 15.000 file | FTS5, 65.000 file | Engine cũ, 15.000 file |
|---|---|---|---|
| Lượng chữ | 293 MB | 762 MB | 117 MB |
| Thời gian ghi | 10 s | 32 s | 28 s |
| Dung lượng trên đĩa | 101 MB (35%) | 274 MB (36%) | – |
| RAM đỉnh khi ghi và tìm | 79 MB | 118 MB | **1.064 MB** |
| Tìm một từ rất phổ biến, p95 | 27 ms | 79 ms | 20 ms |
| Ba từ, p95 | 15 ms | 50 ms | 30 ms |
| Cụm từ, p95 | 10–24 ms | 9–66 ms | không đo |
| Các từ nằm gần nhau, p95 | 7–34 ms | 23–98 ms | không có |
| Tìm trong lúc đang ghi, p95 | 15 ms | 48 ms | bị chặn (C8) |
| Thay một file, p50 | 0,7 ms | 0,5 ms | không đo |

**Chọn FTS5.** Engine cũ tốn RAM gấp hơn 10 lần. Nó tự ước tính 260 MB trong khi thật ra dùng 1.064 MB, nên giới hạn 256 MB của nó cũng không giữ được.

**Bẫy đã gặp:** `ORDER BY rank` của FTS5 giữ mọi file khớp trong RAM, lên tới 546 MB với một từ phổ biến. Phải dùng `ORDER BY bm25(...) LIMIT n`: 118 MB và nhanh hơn.

### Bộ đọc trên file thật (chỉ ghi số tổng)

| | PDF | Word | Excel | PowerPoint | Đuôi cũ (doc, rtf…) |
|---|---|---|---|---|---|
| Số file | 1.041 | 44 | 11 | 3 | 4 |
| Đọc được chữ | **746** | 43 | 11 | 3 | 1, nhưng là rác |
| Không có chữ | 263 | 0 | 0 | 0 | 0 |
| Báo lỗi / sập / quá 20 s | 19 / **13** / 0 | 1 / 0 / 0 | 0 | 0 | 3 / 0 / 0 |
| Thời gian mỗi file, trung vị | 19 ms | 13 ms | 13 ms | 13 ms | 13 ms |

So với bộ đọc có sẵn của macOS (PDFKit và `textutil`):

- **247 PDF (24%) thật sự không có chữ**, tức là bản scan. Cần OCR mới tìm được.
- **48 PDF chỉ PDFKit đọc được**, và 31 PDF bộ đọc của app lấy được dưới 80% số từ. Cộng lại khoảng 10% số PDF có chữ.
- **Tiếng Việt đọc tốt:** 39 PDF tiếng Việt, trung vị 100% số từ, dấu đúng; 2 file dưới 80%.
- Lỗi C1 (từ bị đứt đôi) có thật nhưng nhẹ: Word lấy được trung vị 99,8% số từ.
- Toàn bộ chữ của 746 PDF chỉ có 21 MB, nén còn 5 MB. **Phần nặng là văn bản (787 MB), chủ yếu là log và csv lớn.**

**Ước tính cho máy này với lựa chọn đã duyệt** (PDF, Office, văn bản): index khoảng 290 MB, lần đọc đầu khoảng 2–3 phút với một luồng.

## Kết quả đợt 2 (4.1–4.5)

Phần lõi nằm ở `apps/src-tauri/src/search/content/`. Tính năng **tắt mặc định** và chưa có giao diện; app chưa tạo file index nào khi nó tắt.

Đo với bản release, trên file thật (index đã xóa sau khi đo):

| | PDF và Office trong `~` | Thư mục dự án này (văn bản, mã nguồn, dữ liệu) |
|---|---|---|
| Số file | 1.105 | 1.260 |
| Đọc xong trong | 122 s | 1 s |
| Tìm được chữ | 856 | 1.259 |
| Không đọc được | 241 bản scan, 6 quá lớn, 1 có mật khẩu, 1 không hỗ trợ | 1 có mật khẩu |
| Dung lượng index | 13 MB | 6 MB |
| Tìm, p95 (gồm cả đoạn trích) | 11–37 ms | 1–15 ms |
| RAM tăng thêm | 42 MB | 36 MB |

Bộ đọc mới so với bộ đọc cũ: PDF có chữ **794/794** (trước 746), không file nào làm sập, Word lấy đủ 100% số từ ở mọi file. Xem trước tài liệu và phần AI cũng dùng bộ đọc này.

**Khác với plan:**

- **macOS dùng PDFKit trước**, không phải `pdf-extract` trước. PDFKit đọc được mọi file mà `pdf-extract` đọc được, và thêm 48 file. Chậm hơn (khoảng 100 ms so với 19 ms mỗi file) nhưng chạy nền nên chấp nhận được.
- File cloud: file đã đọc rồi mới bị đẩy lên mây vẫn tìm được.
- File ghi liên tục (log lớn hơn 1 MB) chỉ được đọc lại sau mỗi 5 phút.
- Ổ mạng không được đọc nội dung, vì mất kết nối có thể làm treo.

**Giới hạn đã biết:** ngày tháng trong Excel lưu dạng số nên không tìm được theo ngày; giới hạn RAM của tiến trình phụ chỉ có trên macOS; chưa thử trên Windows.

**Dùng cho giao diện (4.6, 4.7):** `contentSearch`, `contentExcerpt`, `getContentIndexStatus`, `getContentIndexProblems`, `get/setContentIndexSettings`, `pauseContentIndex`, `clearContentIndex` trong `lib/tauri-api/search.ts`; kiểu dữ liệu ở `tauri-api-types.ts`.

## Hiện trạng và lỗi có sẵn

App đã có bộ đọc tài liệu (`document_extractor.rs`) và engine nội dung cũ (`SearchIndex`). Đọc code cho thấy:

| # | Vấn đề | Ở đâu |
|---|---|---|
| C1 | Word và PowerPoint: mỗi thẻ XML bị thay bằng dấu cách, nên một từ bị chia thành nhiều đoạn định dạng sẽ đứt đôi ("hợp" thành "h ợp") và không tìm được | `strip_xml_tags` |
| C2 | Excel: chỉ lấy chữ, bỏ hết số | `extract_xlsx_text` |
| C3 | PDF đọc lỗi trả về chuỗi rỗng như PDF scan, nên không phân biệt được "hỏng", "có mật khẩu" và "chỉ có ảnh" | `extract_pdf_text` |
| C4 | Không giới hạn kích thước sau khi giải nén: một file Office hỏng hoặc cố ý có thể chiếm hết RAM | các hàm `extract_*x_text` |
| C5 | `pdf-extract` có nhiều chỗ `unwrap`/`panic`, và không có cách dừng khi một file làm nó chạy mãi | thư viện |
| C6 | Văn bản không phải UTF-8 bị bỏ qua. Engine cũ chỉ đọc 32 KB đầu, và bỏ cả file nếu điểm cắt rơi giữa một chữ có dấu | `read_file_content` |
| C7 | Engine cũ đọc nội dung của mọi thư mục vừa mở mà không kiểm tra file cloud chưa tải, nên có thể làm iCloud tải file về | `index_directory` |
| C8 | Engine cũ giữ toàn bộ index trong RAM, chạm 256 MB thì dừng im lặng; ghi index thì chặn tìm kiếm | `SEARCH_GAPS` G7, G21, G22 |
| C9 | Tìm nội dung trong sidebar đọc lại file từ đầu mỗi lần tìm, chỉ trong thư mục đang mở | `grep_search` |

## Quyết định kỹ thuật

- **Nơi lưu: SQLite FTS5, chỉ lưu index.** `rusqlite` bản đóng gói đã có FTS5, không thêm thư viện. Index nằm trên đĩa nên RAM thấp, đọc và ghi cùng lúc được, tắt app giữa chừng không hỏng dữ liệu. Bước 4.0 đã xác nhận.
- **Không dùng các cách khác:** engine cũ (C8); `tantivy` (thư viện lớn, chưa cần); Spotlight của macOS (không có trên Windows, và không cho biết file nào chưa đọc).
- **Tách hẳn khỏi index tên file.** File riêng `content_index.db`. Hỏng hoặc xóa file này không ảnh hưởng tìm theo tên.
- **Không dấu:** dùng chung `fold.rs` khi lưu và khi tìm. Vì "hoá đơn" và "hoa đơn" sẽ giống nhau, nên khi người dùng gõ có dấu, app so lại 200 kết quả tốt nhất với chữ gốc và xếp file đúng dấu lên trước. Không lưu thêm cột có dấu: cột đó làm index to gấp đôi (69% thay vì 35%).
- **Thứ tự kết quả:** đúng cả cụm từ, rồi các từ nằm gần nhau, rồi có đủ các từ. Chỉ chạy lượt sau khi lượt trước chưa đủ 50 kết quả, để không cộng dồn thời gian. Tiếng Việt viết rời từng âm tiết, nên chỉ tìm "có đủ các từ" sẽ ra nhiều file không liên quan.
- **Đoạn trích:** văn bản và mã nguồn đọc lại từ file gốc. PDF và Office lưu thêm bản chữ đã nén, vì đọc lại quá chậm.
- **Đọc PDF và Office trong tiến trình phụ** (`xplorer --extract-text <file>`, cùng cách với `--mcp-server` sẵn có). Mỗi file một tiến trình: mở tiến trình chỉ mất khoảng 10 ms nên không cần giao thức phức tạp.
- **PDF trên macOS:** đọc bằng PDFKit trước; nếu nó không mở được file thì thử `pdf-extract`. Windows chỉ có `pdf-extract`.
- **doc và rtf:** dùng `/usr/bin/textutil` có sẵn trên macOS. xls, ppt và các đuôi cũ trên Windows: ghi "không hỗ trợ" thay vì lưu chữ rác như bộ đọc hiện nay.
- **Vì sao cần tiến trình phụ:** 13/1.041 PDF làm bộ đọc sập. File làm bộ đọc treo hoặc sập chỉ làm chết tiến trình phụ. Quá 20 giây hoặc quá nhiều RAM thì dừng và ghi lý do.
- **Biết file nào cần đọc lại:** so kích thước và ngày sửa trong index tên với lần đọc trước. Lúc rảnh, app kiểm tra lại ngày sửa của các file đã đọc. Việc này xử lý luôn giới hạn từ Phase 2: file sửa nội dung lúc app đóng.
- **File cloud chưa tải:** không bao giờ mở. Kiểm tra lại ngay trước khi đọc.
- **Riêng tư:** index nội dung chỉ nằm trên máy, chỉ tài khoản của bạn đọc được, và có nút xóa. Không đưa cho phần AI.

## Các bước

| # | Việc | Người làm | Phụ thuộc |
|---|---|---|---|
| 4.0 | **Đo trước khi làm.** So FTS5 với engine cũ ở 15.000 và 65.000 file: thời gian, RAM, dung lượng, tốc độ tìm. Chạy thử bộ đọc trên PDF thật, chỉ ghi số liệu tổng: bao nhiêu file đọc được, mất bao lâu, bao nhiêu file scan. **Dừng lại báo cáo** | Claude | – |
| 4.1 | Sửa bộ đọc (C1–C4, C6), thêm PDFKit và `textutil` trên macOS, trả về lý do rõ ràng: scan, có mật khẩu, hỏng, quá lớn, không hỗ trợ. File mẫu và test cho từng định dạng | Claude | 4.0 |
| 4.2 | Tiến trình phụ, giới hạn thời gian và RAM (C5) | Claude | 4.1 |
| 4.3 | Kho nội dung: bảng file, index FTS5, bản chữ đã nén, giới hạn dung lượng, nâng cấp phiên bản, xóa sạch | Claude | 4.0 |
| 4.4 | Hàng đợi nền: đọc lần đầu, cập nhật khi file đổi, đổi tên, xóa; ổ ngoài rút ra và cắm lại; tạm dừng, tiếp tục; ưu tiên thấp | Claude | 4.2, 4.3 |
| 4.5 | API tìm: xếp hạng, đoạn trích, dùng chung bộ lọc và phạm vi "Thư mục này / Tất cả", đánh dấu ổ ngoại tuyến | Claude | 4.3 |
| 4.6 | Kết quả "Trong nội dung" ở sidebar, dưới kết quả theo tên: đoạn trích có tô sáng, dùng được bằng bàn phím. Thay cho `grep_search` ở thư mục đã đọc | Claude | 4.5 |
| 4.7 | Settings → Search: bật/tắt, chọn loại file, giới hạn, tiến độ, danh sách file không đọc được kèm lý do, nút xóa. Chuyển khối "File Tokenizer" cũ vào phần Nâng cao | Claude | 4.4 |
| 4.8 | Engine cũ không tự đọc nội dung thư mục vừa mở khi Advanced features tắt; khi bật thì bỏ qua file cloud (C7) | Claude | 4.6 |
| 4.9 | Kiểm tra trong app thật, đo lại, `PHASE4_REPORT.md` | Claude | tất cả |

Chia ba đợt, mỗi đợt duyệt rồi mới gộp:

- **Đợt 1:** 4.0. Kết quả đo quyết định có làm tiếp theo hướng này không.
- **Đợt 2:** 4.1–4.5, phần lõi.
- **Đợt 3:** 4.6–4.9, giao diện và kiểm tra.

## Cách phối hợp

Claude làm toàn bộ. Antigravity tạm ngưng theo yêu cầu của người dùng (gần hết hạn mức tuần), nên plan này **chưa có bên thứ hai review**. Bù lại, mỗi đợt có một lượt tự rà diff trước khi xin gộp.

## Tiêu chí nghiệm thu

- Mỗi định dạng (PDF, DOCX, XLSX, PPTX, TXT, MD, mã nguồn) có file mẫu và test, gồm cả file hỏng, có mật khẩu và tiếng Việt.
- Tìm "hop dong thue" ra tài liệu có "hợp đồng thuê"; gõ có dấu thì kết quả đúng dấu đứng trước.
- Tìm trong nội dung: p95 ≤ 100 ms ở 65.000 file.
- Tìm theo tên khi đang đọc nội dung: p95 không chậm hơn quá 10% so với hiện nay (8,2 ms).
- RAM của app tăng không quá 120 MB, tiến trình phụ không quá 500 MB (cao nhất đã đo: 348 MB).
- File vừa sửa tìm được sau 10 giây khi hàng đợi trống.
- Tắt app giữa chừng rồi mở lại: đọc tiếp, không làm lại từ đầu.
- Một PDF làm bộ đọc treo hoặc sập không làm treo app và không chặn các file sau.
- Không file cloud nào bị tải về.
- Tổng số file = đã đọc + đang chờ + không đọc được. Settings hiện đủ ba số này.

## Rủi ro

| Rủi ro | Cách xử lý |
|---|---|
| 24% PDF trên máy này là bản scan, tìm không ra gì | Ghi rõ số lượng trong Settings; OCR là việc riêng |
| `pdf-extract` bỏ sót khoảng 10% PDF có chữ | Dự phòng bằng PDFKit trên macOS. Trên Windows chấp nhận và báo rõ file nào không đọc được |
| Index lớn hơn dự tính. Với tỷ lệ 36%: khoảng 290 MB, thêm khoảng 330 MB nếu bật cả mã nguồn và dữ liệu | Giới hạn 2 GB, chỉnh được; chạm giới hạn thì dừng và báo |
| Lần đọc đầu làm máy nóng, hao pin | Một luồng, ưu tiên thấp, có nút tạm dừng |
| Chữ Trung, Nhật không có dấu cách nên tìm kém | Ghi vào giới hạn; trigram tốn gấp 5 lần dung lượng |

## Người dùng đã quyết định

Duyệt cả bốn đề xuất dưới đây.

1. **Bật sẵn hay tắt sẵn?** Đề xuất: tắt sẵn, bật trong Settings. Tính năng này đọc nội dung file riêng tư và tốn thêm vài trăm MB, nên cần bạn chủ động đồng ý.
2. **Đọc loại file nào khi bật?** Đề xuất: PDF, Office, văn bản. Mã nguồn và dữ liệu có công tắc riêng, mặc định tắt.
3. **Giới hạn:** đề xuất 1 MB chữ mỗi file, bỏ qua PDF trên 100 MB, tổng index 2 GB.
4. **Cho phép bước 4.0 mở PDF và Office thật trên máy để đo?** Chỉ chạy trên máy này. Báo cáo chỉ có số tổng, không có tên hay nội dung file. macOS có thể hỏi quyền truy cập thư mục.
