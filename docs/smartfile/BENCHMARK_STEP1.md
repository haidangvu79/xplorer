# BENCHMARK_STEP1 — SearchIndex của Xplorer ở chế độ metadata-only

Ngày chạy: 2026-12-18. Commit engine: `f59e6202`. Mã nguồn search được **copy nguyên văn, không sửa** vào một crate riêng, vì crate `xplorer` không build được ở đây (thiếu webkit/GTK).

## Ngưỡng mục tiêu (quyết định 3)

| Chỉ số | Mục tiêu | Lý do |
|---|---|---|
| Từ phím gõ tới khi kết quả hiện, p95 | **≤ 100 ms** | Khoảng 100 ms là ngưỡng thường dùng cho cảm giác "tức thì" (Miller 1968, Nielsen). Đây là quy ước, không phải định luật: nghiên cứu sau này cho thấy ngưỡng thay đổi theo người và theo tác vụ. Nó vẫn là mốc hợp lý để thiết kế. |
| Thời gian query ở backend, p95, với 1M mục trên Mac của bạn | **≤ 30 ms** (p99 ≤ 50 ms) | Ngân sách 100 ms = debounce 50 ms + query 30 ms + khoảng 20 ms cho IPC Tauri và render |
| Debounce frontend | **50 ms** (thay cho 300 ms hiện tại) | Tìm kiếm cục bộ, không tốn mạng, nên không cần debounce dài |

## Môi trường đo

Máy ảo Linux trong cloud, 2 nhân, 7 GB RAM, Rust 1.91 (release). **Chậm hơn đáng kể so với một Mac Apple Silicon.** Số tuyệt đối sẽ khác trên máy bạn, nhưng xu hướng tăng theo N vẫn có giá trị. Dữ liệu là đường dẫn tổng hợp (seed cố định, độ sâu 4–11, tên trộn tiếng Anh, tiếng Việt có dấu, camelCase), content rỗng.

## A. SearchIndex hiện có (`search_metadata.rs`)

| Đo | 100k | 500k |
|---|---|---|
| Index (µs/tài liệu) | 29 | 36 |
| `rebuild_fst` | 157 ms | 966 ms |
| RAM ước tính của index / RSS tăng thêm | 86 MB / 198 MB | 419 MB / 1012 MB |
| Query p95, tên hiếm "handwriting exam" | 26 ms | 203 ms |
| Query p95, "report" | 37 ms | 274 ms |
| Query p95, "invoice 2024" | 109 ms | 686 ms |
| Query p95, token có trong mọi path "haidang" | 364 ms | 2837 ms |
| Query p95, đang gõ dở "invoi" | 62 ms | 372 ms |
| **p95 tổng hợp mọi query** | **307 ms** | **1994 ms** |
| Xoá 1000 tài liệu | 425 ms | 2707 ms |
| Một batch watcher (10 file + rebuild FST + stats, giữ write lock) | 205 ms | 1109 ms |
| Lưu ra đĩa / nạp lại | 560 / 597 ms (86 MB) | 3104 / 3127 ms (419 MB) |

Không chạy 1M: xu hướng đã rõ, và riêng query "haidang" sẽ mất vài giây mỗi lần.

**Xác nhận thêm các lỗi đúng/sai (đã chạy, không còn là suy luận):**
- `"inv"` cho **0 kết quả** và `"invocie"` (gõ sai) cho **0**: không có prefix, và fuzzy distance 1 không bắt được lỗi đảo ký tự (G25).
- `"ext:pdf"` (chỉ có filter) cho **0** (G26).
- `"documents"` cho **0**, vì `query_parser.rs:466` coi "documents", "document", "docs", "doc", "pdfs", "pdf" là bộ lọc loại file rồi bỏ khỏi keyword, nên query thành chỉ-có-filter. Tương tự, gõ "pdf" sẽ không ra gì. **Lỗi mới, bổ sung vào SEARCH_GAPS là G39.**

**Kết luận A:** không đạt mục tiêu, kể cả ở 100k. Chi phí query tăng nhanh hơn tuyến tính theo N, vì mỗi query duyệt toàn bộ posting list của các token đường dẫn và token phổ biến. Với Mac nhanh gấp 2–3 lần thì ở 500k vẫn xa ngưỡng 30 ms. Watcher batch và xoá tài liệu cũng quá chậm để giữ write lock.

## B. Nguyên mẫu kho metadata, quét tuần tự kiểu Everything (`scan_prototype.rs`)

Thiết kế: tên file đã lowercase và bỏ dấu, nối thành một chuỗi liền; một mảng `(offset, len)` và một mảng metadata song song. Query quét hết, khớp substring cho mọi token, chấm điểm prefix > đầu từ > giữa từ, lấy top-50. **Một luồng, không SIMD, không có index phụ.** Chỉ tìm trên tên, chưa tìm trên path.

| Đo | 100k | 500k | 1M |
|---|---|---|---|
| RAM tên + metadata | 5 MB | 27 MB | 53 MB |
| Dựng (gồm cả sinh dữ liệu) | 73 ms | 305 ms | 576 ms |
| **p95 tổng hợp** | **3,9 ms** | **27 ms** | **51 ms** |
| "inv", "port" (prefix, substring) | có kết quả | có kết quả | có kết quả |
| "hop dong" khớp "hợp đồng" | có | có | có |

**Kết luận B:** ngay cả bản ngây thơ một luồng trên máy ảo chậm cũng chỉ cần khoảng 51 ms ở 1M, với RAM nhỏ hơn A khoảng 20 lần. Còn nhiều đòn bẩy chưa dùng: song song hoá bằng `rayon` (đã có trong deps), `memchr::memmem` (SIMD, đã có gián tiếp qua `regex`), lọc tiếp trên tập kết quả trước khi người dùng gõ thêm ký tự, prefilter trigram. Nên mục tiêu ≤ 30 ms ở 1M trên Mac là **khả thi, nhưng phải đo lại trên máy bạn mới khẳng định được**.

## Quyết định đề xuất

Chọn **Hướng B**: một `MetadataStore` riêng cho tìm tên và đường dẫn. Giữ `SearchIndex` (BM25F, FST, stemming) cho **tìm trong nội dung** ở Phase 4, đúng phần việc nó được thiết kế. Đây là thay một phần search engine, có bằng chứng benchmark như nguyên tắc 2 của guide yêu cầu. **Cần bạn duyệt.**

## Chạy lại trên Mac

```bash
# 1) SearchIndex gốc (dùng thẳng crate xplorer, không cần criterion)
cp search_metadata.rs apps/src-tauri/benches/
# thêm vào apps/src-tauri/Cargo.toml:
#   [[bench]]
#   name = "search_metadata"
#   harness = false
cd apps/src-tauri && cargo bench --bench search_metadata -- 100000 500000 1000000

# 2) Nguyên mẫu quét (độc lập, không phụ thuộc gì)
rustc -O --edition 2021 scan_prototype.rs -o /tmp/scan_prototype && /tmp/scan_prototype 100000 500000 1000000

# 3) Số file thật trên máy (để chọn N mục tiêu)
find ~ -xdev 2>/dev/null | wc -l
```

Ghi chú: bench lưu cache vào một HOME tạm, nên không đụng tới cache thật của Xplorer. **Không cần `criterion`**: harness tự viết đo được p50/p95, còn criterion không trực tiếp cho p95. Vì vậy không phải thêm dependency nào.
