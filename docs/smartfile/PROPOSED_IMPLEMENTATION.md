# PROPOSED_IMPLEMENTATION — Kế hoạch nhỏ nhất và an toàn

## Quyết định đã chốt (2026-12-18)

1. Mặc định **chỉ index metadata**. Index nội dung là tuỳ chọn bật thêm.
2. Chấp nhận dependency chỉ dùng khi dev cho benchmark. Thực tế **không cần `criterion`**: bench tự viết đo được p95.
3. Ngưỡng: từ phím gõ tới khi kết quả hiện **p95 ≤ 100 ms**; query backend **p95 ≤ 30 ms ở 1M mục** trên Mac; debounce 50 ms. Chi tiết trong `BENCHMARK_STEP1.md`.
4. Giữ nguyên `segment.rs` và `fst_index.rs`.

## Kết quả Bước 1 → Hướng B (đã duyệt 2026-12-18; Phase 1 xong, xem PHASE1_REPORT.md)

`SearchIndex` ở chế độ metadata-only cho p95 khoảng 307 ms ở 100k và khoảng 2 s ở 500k (máy ảo 2 nhân), nên không đạt ngưỡng. Nguyên mẫu quét tuần tự cho p95 khoảng 51 ms ở 1M, chạy một luồng, và chỉ dùng khoảng 53 MB RAM. Xem `BENCHMARK_STEP1.md`.

**Hướng B, phác thảo `MetadataStore`** (module mới `search/metadata_store/`, không đụng `SearchIndex`):
- Lưu trữ: mảng entry `{parent: u32, name_span, ext_id, size, mtime, kind, root_id, flags}`. Path được dựng lại qua `parent` như cây, nên không lưu chuỗi path đầy đủ. Cộng thêm một bộ đệm tên đã lowercase và bỏ dấu.
- Query: quét song song (`rayon`) bằng `memchr::memmem`. Tất cả token phải khớp (AND). Hỗ trợ prefix và substring; khớp trên tên trước, rồi tới path. Lọc ext, size, date **chính xác** trên mảng metadata. Thu hẹp dần trên kết quả trước khi người dùng gõ thêm ký tự. Có thể thêm prefilter trigram nếu cần.
- Cập nhật: thêm, sửa, xoá theo id với chi phí O(1). Đánh dấu xoá kiểu tombstone, gom lại khi rảnh. Không cần dựng lại FST.
- Lưu ra đĩa: snapshot nhị phân phẳng (bincode của các mảng), cộng journal thay đổi. Mỗi root có trạng thái sync riêng.
- Các phần ở Bước 2 và Bước 4 bên dưới (scanner, exclusions, lỗi quyền, cloud, watcher, volume) **vẫn giữ nguyên**. Chỉ đổi chỗ chúng ghi dữ liệu: vào `MetadataStore` thay vì `SearchIndex::index_document`.
- Frontend: command mới `global_search(query, filters, scope, limit)` trả về kết quả **kèm size/mtime**, nên UI hiển thị và lọc được.
- Dependency mới: **không cần**. `memchr` đã có gián tiếp; nếu dùng trực tiếp thì phải khai báo trong Cargo.toml, nhưng crate này đã nằm sẵn trong lockfile.

Nguyên tắc: giữ `SearchIndex`, BM25F, FST, bitmap và query parser. Sửa phần scanner, lifecycle, watcher và persistence xung quanh chúng. Chỉ thay core index khi benchmark ở bước 1 cho thấy cần.

Ký hiệu số G tham chiếu `SEARCH_GAPS.md`.

## Bước 0: Chuẩn bị (không sửa logic)

1. Build và chạy app gốc trên Mac, điền bảng trong `BASELINE.md`.
2. Tạo branch `smartfile-dev`. Đặt guide thành `SMARTFILE_PLAN.md` và thêm 3–5 dòng vào cuối `CLAUDE.md` có sẵn để trỏ tới nó. Không ghi đè `CLAUDE.md` của upstream.
3. Đổi bundle identifier trong `apps/src-tauri/tauri.conf.json` (ví dụ `com.<tên-bạn>.smartfile`) để quyền TCC tách khỏi Xplorer gốc nếu máy có cài cả hai.
4. Tuỳ chọn: bỏ `marketplace:dev` khỏi script `dev`, hoặc dùng `pnpm frontend:dev` cùng `pnpm tauri:dev`.

## Bước 1: Benchmark engine hiện tại (bắt buộc trước khi chọn hướng)

**Mục tiêu:** trả lời câu hỏi "`SearchIndex` có chịu được metadata-only ở quy mô home directory không?"

- **File mới:** `apps/src-tauri/benches/search_metadata.rs`, cùng mục `[[bench]]` và `criterion` trong `[dev-dependencies]`. Đây là dependency **chỉ dùng khi dev**, cần để đo. Các file bench có sẵn cũng đã giả định có criterion.
- **Dữ liệu tổng hợp:** 100k / 500k / 1M path giả lập cây thư mục thật (độ sâu 6–12, tên trộn tiếng Anh, tiếng Việt có dấu, camelCase), content rỗng (`"filename_only"`).
- **Đo:**
  - Thời gian `index_document` cho N tài liệu.
  - `rebuild_fst` và `update_scorer_stats`.
  - RAM: dùng `estimated_memory_bytes` và RSS thật.
  - Latency query p50/p95 cho: tên chính xác, một token, hai token, token đường dẫn phổ biến, fuzzy.
  - `remove_document` cho 1k tài liệu (G19).
  - `save_to_disk`/`load_from_disk`: kích thước file và thời gian.
- **Không sửa source search.** Bench chỉ gọi API public.
- Song song, trên Mac thật: đo thời gian `jwalk` thuần (chỉ walk + `metadata`) trên `~` để biết giới hạn dưới của initial scan.

**Quy tắc quyết định (đề xuất, chỉnh sau khi có số):**
- Nếu ở 1M tài liệu: RAM ≤ khoảng 1 GB, query p95 ≤ khoảng 50 ms, rebuild FST ≤ khoảng 1 s → **giữ `SearchIndex`** cho metadata (Hướng A).
- Nếu không đạt → **Hướng B**: một `MetadataStore` gọn riêng (vector record + trigram/prefix index cho tên, có thể dùng `fst` và `roaring` sẵn có). `SearchIndex` khi đó chỉ dùng cho nội dung ở Phase 4. Đây là thay một phần, cần bạn duyệt.

## Bước 2 (Phase 1a): Sửa độ đúng, không phụ thuộc hướng A hay B

Các file dự kiến sửa:

| File | Thay đổi | Giải quyết |
|---|---|---|
| `search/compat_types.rs` | Thêm `index_mode` (`metadata` / `metadata_and_content`, mặc định là `metadata` cho SmartFile), `exclude_globs: Vec<String>`, tách `content_blacklisted_extensions` khỏi lọc tên. Mọi trường mới có `#[serde(default)]` để file settings cũ vẫn đọc được. | G2, G4 |
| `search/compat_watcher.rs` | Viết lại phần walk thành **một** hàm dùng chung cho rebuild và incremental. Dùng `jwalk` `process_read_dir` để **cắt nhánh** thư mục ẩn và các path bị exclude (dùng crate `glob` sẵn có). Ghi lỗi (`EACCES`/`EPERM`/…) vào `ScanReport`. Index **mọi** file và thư mục theo tên và metadata trước (`content=""`). Chỉ đọc nội dung nếu `index_mode` cho phép, và **không bao giờ** đọc file placeholder hay nằm trong `~/Library/Mobile Documents` hoặc `~/Library/CloudStorage`. Không gọi `SearchIndex::new()` trước khi build xong: build vào index mới rồi swap. Dùng `metadata` của entry jwalk thay vì `stat` lại. | G1, G3, G4, G5, G10, G23, G31, G32 |
| `search/compat_persistence.rs` | `read_file_content`: đọc byte rồi `String::from_utf8_lossy`, thay cho `read_to_string`. Thêm `is_cloud_placeholder(path, &Metadata)` (macOS: cờ `st_flags & SF_DATALESS` qua `std::os::macos::fs::MetadataExt::st_flags`, không cần dependency mới). | G6, G32 |
| `search/compat_engine.rs` | Gọi `get_search_engine()` ngay lúc app khởi động. Mỗi lần `set_settings`/`add_path`: dừng và khởi động lại watcher với danh sách root mới. Thêm `ScanStatus { phase, scanned, indexed, errors, denied_roots, offline_roots, excluded, budget_exhausted, last_sync }` cùng cờ cancel `AtomicBool` được kiểm tra giữa các batch. | G7, G9 |
| `main.rs` | Khởi tạo engine trong `setup`. Đăng ký command mới. | G9 |
| `search/compat_commands.rs` | Command mới: `get_index_status`, `cancel_indexing`, `pause_indexing`/`resume_indexing` (cờ kiểm tra giữa các batch), `list_index_roots`. Gửi event Tauri `index://progress` (throttle khoảng 4 lần/giây). | progress, pause, cancel |
| `packages/sdk/src/services/search.ts`, `apps/client/src/lib/tauri-api/search.ts` | Wrapper cho command mới, theo quy tắc facade của repo. | |
| `components/TokenizerSettings.tsx` | Hiện trạng thái và danh sách vùng bị từ chối quyền. Nút mở System Settings > Privacy > Full Disk Access (`x-apple.systempreferences:` URL). Không tự xin quyền vượt TCC. | G31, G33 |

**Volume (tối thiểu trong Phase 1):** nếu root không tồn tại hoặc không mount thì đánh dấu `offline` và **giữ nguyên** tài liệu của root đó, không xoá như hiện tại (G34). Việc theo dõi mount/unmount để sang Phase 3.

**Dependency mới:** không cần (trừ `criterion` ở bước 1, chỉ dùng khi dev).

**Test thêm** (`apps/src-tauri/src/search/` hoặc `tests/`, dùng `tempfile` sẵn có):
- Scanner: file nhị phân, ảnh và thư mục vẫn tìm được theo tên; thư mục ẩn và path exclude bị cắt nhánh (không có file con); file tiếng Việt lớn hơn 32 KB được index.
- Lỗi quyền: thư mục `chmod 000` không làm dừng scan và xuất hiện trong `ScanReport`.
- Persistence: round-trip `save_to_disk`/`load_from_disk`; settings cũ (thiếu trường mới) vẫn load được.
- Cancel: scan dừng giữa chừng, index cũ vẫn dùng được.
- Root offline: tài liệu được giữ lại.

## Bước 3 (Phase 1b): Query cho kiểu tìm tên file

| File | Thay đổi | Giải quyết |
|---|---|---|
| `search/search_pipeline.rs` | Với term **cuối cùng** của query (đang gõ): thêm `fst_index.prefix_search` (đã có sẵn), giới hạn số term mở rộng. Query chỉ có filter thì seed tập ứng viên từ bitmap. Thêm filter theo root hoặc tiền tố path (scope). | G25, G26, G28 |
| `search/bitmap_filters.rs` hoặc pipeline | Size/date: dùng bitmap bucket để lọc thô rồi kiểm tra chính xác trên `DocumentInfo.file_size`/`modified`. Gọi `needs_refresh()` để build lại bucket ngày. | G27 |
| `components/SmartSearch.tsx`, `hooks/use-search-tokens.ts` | Đưa `size:`/`date:` vào query gửi xuống backend thay vì bỏ đi. Gửi scope. Debounce 150 ms. | G28, G30 |

Substring giữa từ (ví dụ "port" khớp "report") chỉ làm nếu benchmark ở bước 1 cho thấy chi phí chấp nhận được (trigram), hoặc làm ở Hướng B.

## Bước 4 (Phase 2): Watcher và incremental

| File | Thay đổi | Giải quyết |
|---|---|---|
| `search/watcher.rs` | Chuyển tiếp event thư mục, không loại bỏ. Gom các rename một path trong cùng batch. Phát `RescanNeeded(root)` khi gặp `Flag::Rescan`, lỗi notify hoặc channel đứt. Thử dùng `notify-debouncer-full` (đã là dependency, đang dùng trong `file_watcher.rs`) vì nó đã ghép rename và theo dõi file ID. | G13, G14, G15 |
| `search/compat_watcher.rs` (callback) | Event cho path không còn tồn tại thì remove. Thư mục bị xoá hoặc move thì remove theo **tiền tố path** (cần `path → children`, hoặc quét `path_to_id` theo prefix; đo chi phí). Thư mục mới thì scan subtree. `RescanNeeded` thì chạy reconciliation scan cho root đó. | G14, G15, G13 |
| `search/index.rs` | Gom nhiều batch rồi mới `rebuild_fst`/`update_scorer_stats` (ví dụ tối đa 1 lần mỗi 2–5 s, hoặc khi idle). Trong lúc chờ, tài liệu mới vẫn tìm được bằng exact term vì postings đã cập nhật. | G18 |
| `search/index_io.rs` + engine | Lưu ra đĩa theo debounce (ví dụ 30–60 s sau thay đổi cuối, và khi thoát app). Lưu `last_event_id`/thời điểm sync theo từng root để lần khởi động sau **không cần walk toàn bộ** nếu FSEvents replay được từ `sinceWhen`. Nếu notify 7 không lộ API này thì giữ walk + stat nhưng chạy nền với độ ưu tiên thấp. | G11, G12 |
| watcher/engine | Canonicalize root **một lần** khi thêm, rồi dùng path đã canonicalize cho cả index lẫn watcher. | G16 |

Test: dùng event tổng hợp cho rename, move thư mục, event trùng lặp, xoá; thêm một test tích hợp `#[cfg(target_os = "macos")]` với FSEvents thật trên thư mục tạm.

## Phase 3 trở đi

Làm theo guide (UI global search với danh sách virtualize, theo dõi volume, dashboard coverage, content search, AI). Riêng content search ở Phase 4: luồng đọc nội dung hiện có (`read_file_content` + `document_extractor`) đã là nền tảng. Chỉ cần tách nó thành hàng đợi nền riêng, sau metadata.

## Thứ tự đề xuất và ước lượng độ lớn

1. Bước 0 + Bước 1 (benchmark): nhỏ, không đụng logic. **Duyệt kết quả trước khi đi tiếp.**
2. Bước 2: thay đổi lớn nhất, tập trung vào khoảng 3 file Rust cùng settings/UI.
3. Bước 3: nhỏ.
4. Bước 4: trung bình. Rủi ro nằm ở hành vi FSEvents thật, cần test trên Mac.

## Câu hỏi đã được trả lời (xem đầu file)

1. Mặc định SmartFile chỉ index metadata, và content là tuỳ chọn bật thêm? (Đề xuất: có.)
2. Có chấp nhận thêm `criterion` (chỉ dùng khi dev) để benchmark không?
3. Ngưỡng "tức thời" bạn muốn: p95 bao nhiêu ms, và số file mục tiêu trên máy bạn khoảng bao nhiêu?
4. Có xoá `segment.rs`/`fst_index.rs` (dead code) ngay không, hay để nguyên để giảm khác biệt với upstream? (Đề xuất: để nguyên.)
