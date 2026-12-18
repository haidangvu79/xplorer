# SEARCH_GAPS — Lỗ hổng so với mục tiêu SmartFile

Mức độ: **P0** chặn MVP global search · **P1** ảnh hưởng độ tin cậy/hiệu năng · **P2** nên sửa.
Bằng chứng: **[V]** đã xác minh bằng code · **[R]** suy luận từ code và ngữ nghĩa thư viện, chưa chạy · **[A]** giả định, cần benchmark.

## A. Coverage: index thiếu file

| # | Mức | Vấn đề | Bằng chứng |
|---|---|---|---|
| G1 | P0 | Full rebuild và incremental chỉ index file **đọc được nội dung**. File nhị phân, file không phải UTF-8, file rỗng, file extract lỗi đều **không có trong index, kể cả tên**. | [V] `compat_watcher.rs` dùng `filter_map(... read_file_content(file_path)?)`; `compat_persistence.rs:105` |
| G2 | P0 | Các extension trong blacklist mặc định (ví dụ jpg, png, mp4, mp3, zip, exe, dylib…) bị loại hẳn, nên **không tìm được ảnh, video, archive theo tên**. | [V] `compat_types.rs::TokenizerSettings::default`, `is_text_indexable` |
| G3 | P0 | Bỏ qua file ẩn bằng `continue` chứ không cắt nhánh duyệt. jwalk vẫn đi vào `.git/`, `.cache/`…, và các file con có tên không bắt đầu bằng `.` vẫn được index. | [R] `compat_watcher.rs:53–61`; jwalk chỉ cắt nhánh qua `process_read_dir` |
| G4 | P0 | `blacklisted_paths` **không** được áp dụng trong full rebuild, incremental và watcher. Chỉ `index_directory_inner` và `add_whitelisted_path` dùng nó. `node_modules`, `target/`, `~/Library` đều không bị loại. | [V] grep `blacklisted_paths` |
| G5 | P0 | Không index thư mục trong full rebuild, nên không tìm được thư mục theo tên. | [V] `is_text_indexable` trả false cho thư mục |
| G6 | P1 | Đọc 32 KB đầu bằng `read_to_string`. Nếu ranh giới 32 KB cắt giữa một ký tự UTF-8 nhiều byte (rất hay gặp với tiếng Việt) thì trả lỗi, nên file bị loại hoàn toàn. | [R] `compat_persistence.rs:127`; `read_to_string` báo `InvalidData` khi chuỗi UTF-8 bị cắt dở |
| G7 | P0 | Giới hạn RAM 256 MB: khi chạm ngưỡng thì **dừng index im lặng**. Không có trạng thái coverage nào được báo cho UI. | [V] `budget_exhausted` |
| G8 | P1 | Kết quả auto-index theo điều hướng bị xoá khi rebuild và không được lưu ra đĩa. | [V] `SearchIndex::new()` dòng 84; save chỉ có trong `start()`/`rebuild_full_index()` |

## B. Lifecycle, persistence, watcher

| # | Mức | Vấn đề | Bằng chứng |
|---|---|---|---|
| G9 | P0 | Engine khởi động lazy. Nếu whitelist rỗng ở lần gọi đầu thì watcher **không bao giờ chạy** trong phiên đó. Sau `set_settings`/`add_path` cũng không khởi động lại watcher và không watch root mới. | [V] `get_search_engine`, `start()`, `rebuild_full_index()` |
| G10 | P0 | Rebuild xoá index trước khi build lại, nên search trả rỗng hoặc thiếu trong suốt quá trình rebuild. | [V] dòng 84 |
| G11 | P1 | Mỗi lần mở app đều **walk + stat toàn bộ root** (incremental_update_inner). Với home directory lớn, việc này tốn thời gian và I/O. | [V]; thời gian thực tế [A] |
| G12 | P1 | Thay đổi từ watcher không được persist. Cache chỉ được ghi một lần sau initial index, ghi toàn bộ một lúc. Nếu app bị tắt giữa initial scan thì phải làm lại từ đầu. | [V] `index_io.rs`, các chỗ gọi `save_to_disk` |
| G13 | P0 | Event có cờ FSEvents `MustScanSubDirs`/Rescan và lỗi notify bị bỏ qua, không có reconciliation scan. | [V] `classify_event` bỏ qua `Other`; `watcher.rs:272` chỉ log |
| G14 | P0 | Đổi tên hoặc di chuyển **thư mục**: watcher bỏ qua event thư mục (`should_process` loại `is_dir`), nên file con ở path cũ vẫn còn trong index (stale) và file con ở path mới không được index. | [R] `watcher.rs:57`, callback `Removed` chỉ xoá đúng một path |
| G15 | P1 | Trên macOS, rename thường đến dưới dạng hai event một path (`RenameMode::Any`). Path cũ bị coi là `Modified`; `is_text_indexable` trả true cho path không tồn tại; `read_file_content` trả None nên bị `continue`. Kết quả: **entry cũ không bị xoá**. | [R] `watcher.rs:97–110`, `compat_persistence.rs:54` |
| G16 | P1 | `watch_path` canonicalize root (ví dụ `/var` thành `/private/var`) trong khi index lưu path theo whitelist. Nếu root nằm sau symlink thì path của event và path trong index lệch nhau. | [R] `watcher.rs::watch_path` |
| G17 | P2 | Path là định danh duy nhất, không có inode/file ID, nên không phân biệt được "move" với "delete + create". | [V] `path_to_id` |

## C. Hiệu năng khi mở rộng ra toàn bộ home

| # | Mức | Vấn đề | Bằng chứng |
|---|---|---|---|
| G18 | P1 | `rebuild_fst()` và `update_scorer_stats()` chạy lại trên **toàn bộ** term và tài liệu sau **mỗi** batch watcher (200 ms), dưới write lock. Trong lúc build/sync/`git checkout`, search sẽ bị khựng. | [V] `compat_watcher.rs:599`; độ lớn ảnh hưởng [A] |
| G19 | P1 | `remove_document` dùng `retain` trên posting list của từng term. Token đường dẫn chung (`users`, `<tên user>`, `documents`) có posting list gần bằng số tài liệu, nên xoá N file tốn khoảng O(N·D). | [V] `index.rs:586`; [A] cần đo |
| G20 | P1 | `score_documents` duyệt toàn bộ posting list của term. Query trùng một thành phần đường dẫn phổ biến sẽ chạm vào gần như mọi tài liệu. | [V]; latency [A] |
| G21 | P1 | Một `RwLock` toàn cục: index batch (500 file) chặn mọi query cho tới khi batch xong. | [V] |
| G22 | P1 | Chi phí RAM mỗi tài liệu cao: String path ở 2 map, cộng postings, positions, `doc_content` 1 KB, `doc_field_lengths` dạng HashMap… Với 0,5–2 triệu file thì nguy cơ vượt RAM. | [A] cần benchmark |
| G23 | P2 | Mỗi entry bị `stat` 3–4 lần (`is_dir`, `metadata` trong `is_text_indexable`, `file_meta`…), dù jwalk đã có sẵn thông tin. | [V] |
| G24 | P2 | Snapshot bincode chứa `positions` và `doc_content`, nên file lớn và load chậm khi khởi động. | [A] |

## D. Chất lượng query cho kiểu tìm theo tên file

| # | Mức | Vấn đề | Bằng chứng |
|---|---|---|---|
| G25 | P0 | Không có prefix hoặc substring khi đang gõ: "inv" không ra "invoice.pdf". Fuzzy chỉ có distance 1 cho term không khớp chính xác. | [V] `apply_fuzzy_fallback`; `prefix_search` không được pipeline gọi |
| G26 | P1 | Query chỉ có filter (`ext:pdf`, "file lớn") có khả năng trả rỗng, vì bitmap chỉ lọc tài liệu đã được tính điểm. | [V] `search_pipeline.rs:116`; cần test để chắc chắn |
| G27 | P1 | Filter date/size là **bucket** (hôm nay/tuần/tháng/năm; <100 KB/<1 MB/…), không phải khoảng chính xác. `needs_refresh()` không được ai gọi, nên bucket ngày lệch dần khi app chạy lâu. | [V] `bitmap_filters.rs:271, 400` |
| G28 | P1 | UI bỏ token `size:`/`date:` (`SmartSearch.tsx:381`). Scope "thư mục" không lọc kết quả từ index. | [V] |
| G29 | P2 | Stemming và synonym tiếng Anh áp lên tên file (`report` thành `report`, `reports`…). Hữu ích cho nội dung nhưng có thể gây nhiễu khi tìm tên chính xác. | [V] `stemmer.rs`, `synonyms.rs` |
| G39 | P0 | Các từ "documents", "document", "docs", "doc", "pdf", "pdfs" (và có thể các nhóm loại file khác) bị `query_parser` coi là bộ lọc loại file rồi bỏ khỏi keyword. Kết hợp với G26, gõ "pdf" hay "documents" cho **0 kết quả**. | [V] `query_parser.rs:466`; **đã chạy**, xem BENCHMARK_STEP1 |
| G30 | P2 | Không virtualize danh sách kết quả; `maxResults` = 50; debounce 300 ms (guide nhắm 100–150 ms). | [V] |

## E. macOS: quyền và cloud

| # | Mức | Vấn đề | Bằng chứng |
|---|---|---|---|
| G31 | P0 | Lỗi quyền (TCC/Full Disk Access, EACCES) bị nuốt bởi `filter_map(|e| e.ok())`. Không có danh sách vùng bị từ chối và UI không biết index thiếu ở đâu. | [V] |
| G32 | P0 | **Đọc nội dung file tự động.** Trong `~/Library/Mobile Documents` (iCloud) hoặc `~/Library/CloudStorage` (Dropbox, OneDrive, Google Drive qua File Provider), đọc một file "dataless" sẽ **kích hoạt tải file về**. Code không kiểm tra cờ `SF_DATALESS`, thuộc tính placeholder hay đường dẫn cloud. | [V] không có xử lý nào; hành vi tải về là [R] theo cơ chế File Provider |
| G33 | P1 | Lần đầu duyệt `~/Desktop`, `~/Documents`, `~/Downloads` sẽ bật hộp thoại TCC cho từng thư mục. Hiện chưa có luồng hướng dẫn cấp quyền. | [R] |
| G34 | P1 | Không theo dõi volume mount/unmount. Root trên ổ ngoài bị tháo thì incremental coi mọi file là stale và **xoá khỏi index**. | [V] `incremental_update_inner` (`!root_path.exists()` → `continue`, sau đó mọi tài liệu thuộc root đó không có trong `current_files` nên bị xoá) |
| G35 | P2 | Symlink: `follow_links(false)` là an toàn. Tuy nhiên symlink trỏ tới file vẫn được `is_text_indexable` đánh giá qua `metadata()` (có follow), và nội dung được đọc qua symlink, có thể đọc ra ngoài root. | [R] |

## F. Test

| # | Mức | Vấn đề |
|---|---|---|
| G36 | P1 | Không có test cho `compat_watcher.rs` (rebuild, incremental, index_directory, callback watcher), `compat_persistence.rs` và `index_io.rs` (round-trip save/load). [V] |
| G37 | P1 | Test watcher chỉ kiểm tra `classify_event` và `should_process` trên event giả, không có test tích hợp với FSEvents. [V] |
| G38 | P1 | Không có benchmark search/index nào; `benches/` chưa được kết nối. [V] |

## G. Code không dùng hoặc nên DEFER

- `search/segment.rs` (698 dòng) và `search/fst_index.rs` (576 dòng): **không module nào import**, chỉ có test riêng. [V] Hiện chỉ là dead code.
- `search/hybrid.rs`, `ai_pipeline/`, `ollama_client.rs`, `context_ranker.rs` và các command AI: phục vụ semantic/LLM search, nên DEFER tới Phase 5.
