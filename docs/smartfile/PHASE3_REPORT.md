# PHASE3_REPORT — Ổ ngoài, độ phủ index và giao diện tìm kiếm

Ngày: 22/12/2026. Máy đo: MacBook Apple M1 Pro, macOS (Darwin 25.6). Kế hoạch: `PHASE3_PLAN.md`.

**Kết luận: xong các bước 3.0–3.9.** Cả ba đợt đã có trong `claude/ui-neutral`.

## Đợt 3 làm gì

| Bước | Kết quả |
|---|---|
| 3.4b API độ phủ | `get_global_index_status` trả thêm cho từng root: lý do ngoại tuyến (`offlineReason`), root nằm trên ổ mạng (`network`), lỗi theo dõi (`watchError`). Trả thêm danh sách ổ đang gắn nhưng chưa index (`unindexedVolumes`) |
| 3.8 Giao diện | Settings → Search: lý do và cách xử lý cho từng thư mục, nút **Scan** riêng từng thư mục, danh sách "Connected disks not indexed" với nút **Add to index** |
| Chọn file sau Enter | Enter ở một kết quả giờ chọn đúng file và cuộn tới file đó |
| 3.9 Kiểm tra | Xem các phần dưới |

**Ba lý do ngoại tuyến:**

| Lý do | Nghĩa | Nút Scan |
|---|---|---|
| `missing` | Thư mục hoặc ổ không có ở đó | Tắt |
| `other_volume` | Có một ổ khác ở cùng đường dẫn; kết quả cũ được giữ | Tắt |
| `unknown` | Ổ không có UUID nên không chắc có phải ổ cũ không | Bật: scan để dùng lại |

**Danh sách ổ chưa index** lấy từ bảng mount của hệ điều hành, không đọc gì trên ổ. Bỏ qua ổ khởi động và các ổ hệ thống ẩn. Ổ chỉ có vài thư mục được index vẫn hiện, kèm ghi chú.

**Nguyên nhân lỗi chọn file:** app chọn file rồi mới đổi thư mục, mà đổi thư mục thì xóa lựa chọn. Giờ app nhớ file cần chọn và đợi thư mục mới hiện danh sách (`use-select-when-listed.ts`). Command palette dùng chung cách này.

## Tiêu chí nghiệm thu

| Tiêu chí | Kết quả | Kiểm bằng |
|---|---|---|
| Rút ổ: số mục giữ nguyên, Offline trong 5 s, kết quả được đánh dấu | Đạt | Test DMG, app thật |
| Cắm lại: Live trong 5 s, bắt được file tạo, xóa, đổi tên trên máy khác | Đạt | Test DMG. App thật: file tạo sau khi cắm lại tìm thấy ngay |
| Ổ khác cùng tên hoặc thư mục mount rỗng không ghi đè index | Đạt | Test DMG |
| Cắm/rút ổ không làm `~` lỡ event | Đạt | Test DMG |
| Đọc file index v2 không mất mục nào | Đạt | Test đơn vị |
| "au lac" tô đúng "Âu Lạc" ở NFC và NFD | Đạt | Test đơn vị (đợt 1) |
| Bộ lọc chạy khi ô tìm trống, không gọi `findFiles` hay `grepSearch` | Đạt | Test đơn vị (đợt 2) |
| Query p95 ở khoảng 200k mục ≤ 30 ms | Đạt: **8,2 ms** | Benchmark |
| Test, tsc, clippy, eslint sạch ở phần đã sửa | Đạt | Xem dưới |

## Benchmark (`cargo bench --bench global_index -- 211119 1000000`)

| | 211k file | 1M file |
|---|---|---|
| p50 / p95 / max | 3,49 / **8,22** / 12,70 ms | 18,18 / **37,91** / 92,06 ms |
| Phase 2 | 3,32 / 7,39 / 27,46 ms | 15,77 / 35,05 / 48,06 ms |
| RAM | 19 MB | 91 MB |

Ở 1M file, p95 vẫn vượt mốc 30 ms như ở Phase 2. Nguyên nhân là query 1–2 ký tự.

Từ đợt 2: 10.000 file đổi cùng lúc mất 138 ms để cập nhật (Phase 2: 71–82 ms), vì app kiểm tra ổ trước mỗi lần ghi.

## Test

| Bộ | Kết quả |
|---|---|
| Giao diện (vitest) | 2850 pass, 3 bỏ qua, 0 lỗi |
| Rust `search::global` | 98 pass |
| Rust với ổ đĩa ảo thật (`volume_tests -- --ignored`) | 12 pass |
| Rust toàn bộ | 763 pass, **2 fail có từ trước** |
| tsc, eslint, clippy | Không lỗi ở phần đã sửa |

**2 test Rust fail có từ trước:** `test_sanitize_rejects_non_whitelisted_command` và `test_sanitize_env_and_find_removed_from_allowlist` trong `system_ops.rs`. Test đòi chặn lệnh terminal không có trong danh sách cho phép, còn upstream đã bỏ danh sách đó có chủ ý (`efd81755`). **Đã sửa sau đợt 3:** test theo đúng cách hoạt động hiện tại, toàn bộ 765 test Rust qua. Cùng lúc, nút Allow all trong chat AI không còn chạy lệnh terminal; mỗi lệnh phải duyệt riêng.

Test `ColumnView` thỉnh thoảng báo lỗi vì jsdom không có `scrollTo`. Đã sửa trong test.

## Kiểm tra trong app thật

Dùng một ổ đĩa ảo 20 MB tên `SFTEST`, đã gỡ khỏi index sau khi thử:

- Ổ hiện trong danh sách chưa index. "Add to index" chỉ scan ổ đó, không scan lại `~`.
- Rút ổ: ngoại tuyến kèm lý do, giữ 63 mục, nút Scan tắt. Kết quả tìm kiếm hiện mờ, nhãn Offline. Enter báo "Disk not connected".
- Cắm lại: tự hoạt động lại.
- Enter từ thư mục khác và trong cùng thư mục: file được chọn, danh sách cuộn tới file ở cuối.
- Màn hình này đọc được ở cả giao diện tối và sáng.

**Chưa thử trong app thật:** ổ mạng, hai ổ khác nhau cùng tên, ⌘Enter, ⇧⌘Enter, bộ lọc kích thước và ngày.

## Còn lại

- Phần lớn chữ cũ của khối "Global file index" vẫn là tiếng Anh ở zh, ja, id. Chữ thêm trong đợt này đã dịch đủ.
- File chỉ sửa nội dung lúc ổ nằm ở máy khác cần scan lại mới cập nhật kích thước và ngày (giới hạn đã ghi trong plan).
