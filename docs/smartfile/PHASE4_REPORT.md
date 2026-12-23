# PHASE4_REPORT — Tìm trong nội dung tài liệu

Ngày: 23/12/2026. Máy đo: MacBook Apple M1 Pro 16 GB, macOS (Darwin 25.6). Kế hoạch và số liệu đợt 1, đợt 2: `PHASE4_PLAN.md`.

**Kết luận: xong các bước 4.0–4.9.** Tính năng tắt mặc định, bật ở Settings → Search. Chưa thử trên Windows và chưa thử với file iCloud chưa tải thật.

## Đợt 3 làm gì

| Bước | Kết quả |
|---|---|
| 4.6 Kết quả ở sidebar | Mục "In documents" nằm dưới kết quả theo tên, có đoạn trích tô sáng. Dùng được bằng phím mũi tên và Enter. Dòng trạng thái có nút nhảy tới mục này |
| 4.7 Settings → Search | Bật/tắt, tiến độ, số file không đọc được theo từng lý do kèm danh sách, tạm dừng, loại file, giới hạn, nút "Turn off and delete" có hỏi lại. "File Tokenizer" cũ chỉ hiện khi bật Advanced features |
| 4.8 Engine cũ | Mở thư mục không còn làm app đọc nội dung thư mục đó khi Advanced features tắt. Các hàm đọc nội dung cũ bỏ qua file cloud chưa tải |
| 4.9 Kiểm tra | Các phần dưới |

Cách tìm cũ (đọc cả thư mục đang mở) chỉ còn chạy khi không tìm thấy gì theo tên và trong index.

## Lỗi tìm thấy khi thử trong app thật

- **Thông báo và câu hỏi xác nhận không bao giờ hiện trong Settings.** Lỗi có sẵn: phần hiện thông báo nằm trong trang duyệt file. Vì vậy nút "Turn off and delete" bấm không thấy gì. Đã chuyển ra ngoài các trang, có test.
- Dung lượng index hiện "4 KB" lúc đang đọc, vì chưa tính phần SQLite chưa ghi vào file chính. Đã sửa.
- Gõ phím đầu tiên đã đọc cả thư mục, trước khi các cách tìm khác kịp chạy. Giờ đợi 400 ms.

## Tiêu chí nghiệm thu

| Tiêu chí | Kết quả | Kiểm bằng |
|---|---|---|
| Mỗi định dạng có file mẫu và test, gồm file hỏng, có mật khẩu, tiếng Việt | Đạt | Test |
| Gõ không dấu ra chữ có dấu; gõ có dấu thì đúng dấu đứng trước | Đạt | Test; app thật với chữ không dấu ("ban scan" ra "bản scan") |
| Tìm trong nội dung p95 ≤ 100 ms ở 65.000 file | Đạt: 23–98 ms | Benchmark FTS5 ở đợt 1, văn bản giả lập, chưa gồm đoạn trích |
| Tìm theo tên khi đang đọc nội dung chậm hơn không quá 10% | Đạt: **0–5%** | Benchmark dưới đây |
| RAM của app tăng không quá 120 MB, tiến trình phụ không quá 500 MB | Đạt: tăng 36 MB trong benchmark; tiến trình phụ cao nhất 348 MB (đợt 1) | Benchmark |
| File vừa sửa tìm được sau 10 giây khi hàng đợi trống | Đạt: file mới 4 s, sửa 2 s, xóa 3 s | App thật |
| Tắt app giữa chừng rồi mở lại thì đọc tiếp | Đạt: 4.719 file đã đọc được giữ nguyên, không PDF hay Office nào phải đọc lại | App thật |
| PDF làm bộ đọc treo hoặc sập không chặn app | Đạt | Test |
| Không file cloud nào bị tải về | Đạt trong test. **Chưa thử với file thật:** máy này không có file nào chỉ nằm trên mây | Test |
| Settings hiện đủ: đã đọc, đang chờ, không đọc được | Đạt | App thật |

Khi hàng đợi còn dài, file mới tìm được sau 8 giây và file sửa sau 17 giây.

## Trên file thật của máy này

Bật trong app (bản debug), loại file mặc định:

| | |
|---|---|
| File được đọc | 14.342 |
| Tìm được chữ | **14.088 (98%)** |
| Không có chữ để tìm | 241 bản scan, 6 quá lớn, 5 không phải văn bản, 1 có mật khẩu, 1 định dạng cũ |
| Dung lượng index | 233 MB |
| RAM của app | 210–250 MB lúc đọc, 216 MB lúc rảnh, 211 MB sau khi tắt |
| CPU khi đọc xong | dưới 1% |

Chỉ PDF và Office (bản release, `cargo bench --bench content_index -- real <thư mục trống>`): 1.105 file trong 132 giây, tìm p95 11–38 ms gồm cả đoạn trích.

**Tìm theo tên, một mình và trong lúc đang đọc PDF:**

| Từ khóa | Một mình, p50 / p95 | Đang đọc, p50 / p95 |
|---|---|---|
| report | 1,4 / 1,5 ms | 1,4 / 1,5 ms |
| in | 3,0 / 3,1 ms | 3,1 / 3,2 ms |
| hop dong | 1,9 / 2,0 ms | 2,0 / 2,1 ms |
| invoice 2024 | 1,9 / 2,0 ms | 2,0 / 2,1 ms |

Phép đo "đang đọc" lấy trong những giây đầu của lần đọc.

Sau khi thử, tính năng đã được tắt và index đã xóa bằng nút trong Settings.

## Test

| Bộ | Kết quả |
|---|---|
| Giao diện (vitest) | 2.879 pass, 3 bỏ qua, 0 lỗi |
| Rust (`--lib`) | 822 pass, 15 bỏ qua, 0 lỗi |
| Rust (`--test content_index`) | 3 pass |
| tsc, eslint, prettier, clippy | Không có lỗi; không còn cảnh báo ở phần mới |

`benches/performance_tests.rs` không build được vì thiếu thư viện `criterion`. Lỗi có sẵn, không sửa.

## Giới hạn đã biết

- 241 PDF scan không tìm được nếu không có OCR.
- Chữ Trung, Nhật không có dấu cách nên tìm kém.
- Ngày tháng trong Excel lưu dạng số nên không tìm được theo ngày.
- Ổ mạng không được đọc nội dung.
- Chưa thử: Windows, nút tạm dừng trong app thật (có test), file iCloud chưa tải thật.
