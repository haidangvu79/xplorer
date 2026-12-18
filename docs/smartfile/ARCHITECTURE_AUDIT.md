# ARCHITECTURE_AUDIT — SmartFile / Xplorer `next` @ f59e6202

Chi tiết luồng nằm trong `SEARCH_FLOW.md`, danh sách lỗ hổng trong `SEARCH_GAPS.md`, kế hoạch trong `PROPOSED_IMPLEMENTATION.md`.

## 1. Kết luận chính

1. **Search engine có thật và khá đầy đủ**: inverted index, BM25F nhiều field, stemming, synonym, FST/Levenshtein, roaring bitmap filter, phrase search, reranker. Engine có test đơn vị. Mô tả trong guide (FST / inverted index / BM25F / bitmap) **khớp với code**. Riêng "segment management" có code (`segment.rs`) nhưng **không được dùng**.
2. **Engine được thiết kế cho content search trên một vài thư mục**, không phải cho metadata search toàn ổ đĩa. Cụ thể: file không đọc được nội dung thì không có trong index, extension media bị loại, thư mục không được index, không có prefix/substring, mỗi lần khởi động phải walk lại toàn bộ root, giới hạn RAM 256 MB dừng index im lặng.
3. **Lifecycle và watcher có lỗi ảnh hưởng tới độ đúng**, chưa nói tới hiệu năng: watcher không khởi động nếu whitelist rỗng lúc đầu; đổi tên/di chuyển thư mục để lại entry cũ; event Rescan bị bỏ qua; lỗi quyền bị nuốt; đọc nội dung có thể kích hoạt tải file iCloud/Dropbox.
4. **Có thể giữ engine, không cần thay ngay.** Cách nhỏ nhất: thêm một chế độ **metadata-only** dùng lại `SearchIndex::index_document` với content rỗng (luồng `index_directory_inner` đã làm đúng việc này bằng `"filename_only"`), sửa scanner, watcher và persistence. Tuy nhiên G18–G22 cho thấy ở quy mô vài trăm nghìn tới vài triệu file, cấu trúc hiện tại có thể không đạt yêu cầu "tức thời". **Bắt buộc benchmark trước** (bước 1 trong PROPOSED_IMPLEMENTATION) rồi mới quyết định giữ nguyên hay tách một metadata store riêng.

## 2. Bản đồ module search

| Module | File | Public API chính | Caller | Persistence | Test | Quyết định |
|---|---|---|---|---|---|---|
| Facade / singleton | `search/compat.rs`, `compat_engine.rs` | `get_search_engine`, `SearchEngine::{start, search, enhanced_search, add_path, set_settings, index_directory}` | `compat_commands.rs`, `agent/tool_executor.rs` | — | 8 (PRF) | **MODIFY**: khởi động lúc mở app, quản lý watcher đúng cách, trạng thái coverage |
| Tauri commands | `search/compat_commands.rs` | `search_tokens`, `enhanced_search`, … (`main.rs:332–357`) | SDK `packages/sdk/src/services/search.ts` | — | 0 | **KEEP** các command hiện có; **thêm** command cho status/progress/cancel/roots |
| Settings | `compat_types.rs`, `compat_persistence.rs` | `TokenizerSettings`, `load_settings`/`save_settings` | engine | `tokenizer_settings.json` (ghi atomic) | 0 | **MODIFY**: thêm chế độ metadata, exclusion dạng glob, tách blacklist cho content và cho tên |
| Scanner / indexing lifecycle | `compat_watcher.rs` (`rebuild_full_index_inner`, `incremental_update_inner`, `index_directory_inner`) | crate-internal | engine | — | **0** | **MODIFY lớn**: pruning, exclusions, lỗi quyền, metadata trước, progress/cancel, không xoá index khi rebuild |
| Core index | `search/index.rs`, `index_types.rs` | `SearchIndex::{index_document, remove_document, search, rebuild_fst, update_scorer_stats}` | engine, pipeline | — | 29 | **KEEP**, có thể MODIFY nhỏ (đường metadata-only, prefix) sau benchmark |
| Persistence index | `search/index_io.rs` | `save_to_disk`, `load_from_disk` | engine | `search_index.bin` (bincode v2) | **0** | **MODIFY**: lưu định kỳ hoặc debounce, checkpoint, test round-trip |
| Query parser | `search/query_parser.rs` | `parse` → `ParsedQuery` | pipeline, engine | — | 25 | **KEEP** |
| Pipeline | `search/search_pipeline.rs` | các hàm `apply_*` | `SearchIndex::search` | — | gián tiếp | **MODIFY nhỏ**: prefix khi đang gõ, query chỉ có filter, lọc theo root/scope |
| BM25F | `search/bm25f.rs` | `Bm25fScorer`, `SearchField` | index, pipeline | — | 10 | **KEEP** |
| FST fuzzy | `search/fuzzy.rs` | `FstIndex::{build, fuzzy_search, prefix_search}` | index, pipeline | build lại khi load | 19 | **KEEP**; xem lại tần suất rebuild |
| Bitmap filters | `search/bitmap_filters.rs` | `BitmapFilterIndex::apply_filters` | index, pipeline, index_io | build lại khi load | 20 | **KEEP** cho filter type/ext; **MODIFY** size/date thành khoảng chính xác (hoặc lọc trên `DocumentInfo`) |
| Stemmer / synonyms | `stemmer.rs`, `synonyms.rs` | | pipeline | — | 19/10 | **KEEP**; cân nhắc tắt cho field tên file |
| Reranker | `search/reranker.rs` | `Reranker`, `RankingSignals` | pipeline, hybrid | — | 14 | **KEEP** |
| Search watcher | `search/watcher.rs` | `FileWatcher` | engine | — | 17 (unit) | **MODIFY**: event thư mục, rename trên macOS, Rescan → reconciliation, restart |
| Segment | `search/segment.rs` | `SegmentManager` | **không có** | — | 19 | **DEFER** (dead code; xem lại nếu cần index phân đoạn) |
| FST (bản thứ hai) | `search/fst_index.rs` | | **không có** | — | 24 | **DEFER** (dead code, trùng với `fuzzy.rs`) |
| Hybrid / semantic / AI | `hybrid.rs`, `ai_pipeline/`, `ollama_client.rs`, `context_ranker.rs` | `hybrid_search`, `semantic_search`, `smart_search`, `ai_search` | commands, UI | AI index riêng | có | **DEFER** (Phase 5) |
| UI watcher | `file_watcher.rs` | `start_watching`, … | UI duyệt file | — | ? | **KEEP**, không động tới |
| Fallback tìm theo tên | `operations/system_ops.rs::find_files` | `find_files` | `SmartSearch.tsx` | — | ? | **KEEP** làm fallback |
| Frontend search | `components/SmartSearch.tsx`, `hooks/use-search-tokens.ts`, `components/TokenizerSettings.tsx`, `lib/constants.ts` | | | localStorage cho saved searches | có (`__tests__/components/SmartSearch.test.tsx`, `__tests__/integration/search.test.tsx`) | **MODIFY** ở Phase 3 (Global Search UI) |

## 3. Đánh giá macOS

| Hạng mục | Hiện trạng | Đánh giá |
|---|---|---|
| Duyệt filesystem | `jwalk` (song song), `follow_links(false)` | Ổn về hướng đi, nhưng thiếu pruning, exclusions và ghi nhận lỗi |
| Watcher backend | `notify` 7.0.0 → FSEvents (`fsevent-sys` 4.1.0 trong `Cargo.lock`) | Dùng được, nhưng phải xử lý event thư mục, rename hai event và Rescan |
| Full Disk Access / TCC | Không có xử lý; lỗi bị nuốt | Thiếu chẩn đoán và hướng dẫn cấp quyền |
| Volume ngoài | Không theo dõi mount; root offline thì bị xoá khỏi index | Sai so với yêu cầu "đánh dấu offline, không xoá" |
| Symlink | Không follow khi duyệt | An toàn ở mức cơ bản; cần chính sách cho symlink trỏ tới file |
| Cloud placeholder | Không phát hiện; đọc nội dung có thể kích hoạt tải về | **Rủi ro cao**, vi phạm nguyên tắc 9 của guide |
| Root privileges | Không yêu cầu | Đạt |

Bundle macOS: `tauri.conf.json` dùng identifier `com.xplorer.app`, không có file entitlements riêng. Fork nên đổi identifier, vì quyền TCC được gắn theo identifier và chữ ký.

## 4. Những gì đã xác minh và những gì là giả định

**Đã xác minh bằng đọc code:** toàn bộ luồng trong `SEARCH_FLOW.md`; các mục đánh dấu [V] trong `SEARCH_GAPS.md`; module dead code; cấu trúc dữ liệu index; command và caller.

**Chưa xác minh (cần chạy trên Mac):**
- Build/test có pass ở commit baseline không (xem `BASELINE.md`).
- Hành vi thực tế của FSEvents với rename file/thư mục qua `notify` 7 (G14, G15).
- Query chỉ có filter có thật sự trả rỗng không (G26).
- Lỗi UTF-8 ở ranh giới 32 KB (G6).
- Mọi con số về hiệu năng và RAM (G18–G24): **chưa có số liệu, không được tuyên bố**.
