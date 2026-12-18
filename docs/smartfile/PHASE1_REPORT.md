# PHASE1_REPORT — Global metadata index (Hướng B)

Branch `smartfile-dev`, xây trên `f59e6202`. Ngày: 2026-12-18.

## Đã làm

### Backend: `apps/src-tauri/src/search/global/` (module mới, không sửa engine cũ)

| File | Vai trò |
|---|---|
| `fold.rs` | Chuẩn hoá chữ: lowercase, bỏ dấu tiếng Việt/Latin, bỏ dấu kết hợp U+0300–036F. Tên NFD (macOS) và query NFC khớp nhau mà không cần thêm crate. |
| `store.rs` | `Segment` theo từng root. Mảng `Entry` khoảng 40 byte (parent, offset tên, ext, kind, flags, size, mtime) cùng hai vùng nhớ tên (gốc và đã chuẩn hoá). Path dựng lại từ con trỏ cha. Cha luôn đứng trước con. |
| `query.rs` | Quét song song (rayon) bằng `memchr::memmem`. **Mọi từ phải khớp**; ít nhất một từ khớp tên entry, các từ còn lại được phép khớp thư mục cha. Hỗ trợ tiền tố và chuỗi con. Bộ lọc ext/kind/size/date **chính xác**. Có scope theo thư mục, query chỉ có filter, và lấy top-K. |
| `scanner.rs` | Duyệt theo chiều sâu trên **một** luồng. Chỉ `read_dir` + `lstat`, **không đọc nội dung**, nên không kích hoạt tải file iCloud. Cắt hẳn nhánh thư mục ẩn và thư mục bị exclude. Package macOS (`.app`, `.photoslibrary`…) được index nhưng không đi vào trong. Không follow symlink, không sang volume khác. Mỗi lỗi được ghi lại (`permission_denied`/`not_found`/`io`) mà scan vẫn chạy tiếp. Có cờ dataless (`SF_DATALESS`) trên macOS. Hỗ trợ pause/cancel. |
| `settings.rs` | Roots (mặc định `~`, tự bỏ root lồng nhau), exclusions (tên, wildcard `*`, hoặc path), mặc định `~/Library`, `node_modules`, `__pycache__`, `*.photoslibrary`. Lưu ra `smartfile/global_index_settings.json`. |
| `persist.rs` | Snapshot `smartfile/global_index.bin` (magic + version + bincode), ghi atomic. |
| `manager.rs` | Singleton. Nạp index lúc mở app (**không tự scan**). Một luồng scan, checkpoint sau mỗi root. Root bị tháo ra thì thành **offline và giữ dữ liệu**. Scan bị huỷ thì giữ dữ liệu cũ. Báo trạng thái coverage cho từng root. |
| `commands.rs` | `global_search`, `get/set_global_index_settings`, `start/cancel/pause/resume_global_scan`, `get_global_index_status` (đăng ký trong `main.rs`). |

Dependency mới: `memchr = "2"`, vốn đã có trong `Cargo.lock` qua `regex`.
Benchmark: `apps/src-tauri/benches/global_index.rs` (`cargo bench --bench global_index -- 100000 500000 1000000`).

### Frontend

- `lib/global-search.ts`: dựng query và chuyển đổi kết quả. `SmartSearch.tsx` gọi index toàn cục trước, truyền token `kind:`/`ext:`/`size:`/`date:` và scope thư mục thành filter chính xác. Nếu index còn rỗng thì quay về luồng cũ. Debounce 50 ms khi index sẵn sàng (300 ms nếu chưa).
- `components/GlobalIndexSettings.tsx` (Settings → Indexing): roots, exclusions, file ẩn, các nút Scan/Pause/Cancel, tiến độ trực tiếp, coverage theo root, danh sách thư mục không đọc được, gợi ý cấp Full Disk Access.
- Các key i18n `settings.globalIndex.*`. **Cả 4 file locale hiện đều là tiếng Anh, cần dịch.**

## Kiểm tra đã chạy (Linux, máy ảo 2 nhân, Rust stable 1.97)

| Lệnh | Kết quả |
|---|---|
| `cargo test --lib` | **718 pass**, trong đó có 53 test mới; 2 fail **có sẵn từ trước** (`system_ops::sanitize_command`, fail cả ở baseline) |
| `cargo clippy --lib --tests` | Không có cảnh báo nào trong `search/global` |
| `cargo check --bin xplorer` | OK |
| `npx tsc --noEmit` | OK |
| `eslint` các file mới/sửa | OK. 2 cảnh báo cũ trong `SmartSearch.tsx` đã có sẵn ở baseline. |
| `vitest` 2 file test mới | 11/11 pass |
| `vitest` `SmartSearch.test.tsx`, `pages/*` | **Treo (timeout) ngay cả trên commit gốc** f59e6202 trong môi trường này, nên không dùng được làm kiểm chứng. Cần chạy lại trên Mac. |

Toolchain: repo ghim Rust `1.91.1`, nhưng bản này không tải được trong sandbox nên mình build bằng stable 1.97. Trên Mac hãy dùng toolchain ghim.

## Benchmark (máy ảo 2 nhân, dữ liệu tổng hợp khoảng 1 thư mục / 9 file)

| | 100k file | 500k | 1M |
|---|---|---|---|
| RAM của store | 9 MB | 45 MB | 91 MB |
| Query p95 (tổng hợp 18 query) | 5,9 ms | 27,8 ms | 65,7 ms |
| Engine cũ (`SearchIndex`), p95 | 307 ms | 1994 ms | — |

Quét thật `/usr` (154k entry): 1,4 s khi cache lạnh, 0,24 s khi cache nóng. Query thật dưới 4 ms.

**Chưa đạt mốc p95 ≤ 30 ms ở 1M trên máy ảo này.** Thời gian query tỉ lệ thuận với số entry và gần như tỉ lệ nghịch với số nhân. Trên Mac Apple Silicon (8–12 nhân, nhân nhanh hơn) khả năng cao đạt, nhưng **chưa đo**. Nếu chưa đạt, có hai đòn bẩy: lọc tiếp trên tập kết quả của query trước khi người dùng gõ thêm, và prefilter trigram.

## Giới hạn đã biết (để sang Phase 2–3)

- **Chưa có watcher**: index chỉ cập nhật khi bấm Scan. UI hiện thời điểm quét cuối. Đây là việc của Phase 2.
- Scan một luồng (bounded concurrency đơn giản nhất). Nếu quét `~` trên Mac quá chậm, cân nhắc `getattrlistbulk` hoặc vài luồng.
- Lần quét đầu trên macOS sẽ bật hộp thoại quyền cho Desktop/Documents/Downloads. Thư mục bị từ chối được báo trong Coverage.
- Tên file không phải UTF-8 được lưu dạng lossy, nên path dựng lại có thể sai với những tên này. Hiếm gặp trên APFS.
- `SmartSearch.tsx` vốn đã dài hơn 1000 dòng (quy tắc repo); thay đổi chỉ thêm khoảng 47 dòng. Khi làm UI Global Search riêng ở Phase 3 thì tách ra.
- Chưa có xử lý riêng cho Windows ngoài những gì `std` lo sẵn.
- UI chưa được mở trong một cửa sổ app thật (môi trường không có màn hình).

## Kiểm tra trên Mac

```bash
git checkout smartfile-dev
pnpm install
cd apps/src-tauri && cargo test --lib search::global && cd ../..
pnpm run frontend:dev & pnpm run tauri:dev
# Settings → Indexing → "Global file index" → Scan now, rồi gõ vào ô tìm kiếm
cd apps/src-tauri && cargo bench --bench global_index -- 100000 500000 1000000
find ~ -xdev 2>/dev/null | wc -l   # số file thật, để chọn N mục tiêu
```
