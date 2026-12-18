# SEARCH_FLOW — Luồng search/index thực tế (commit f59e6202)

Mọi đường dẫn tính từ `apps/src-tauri/src/` (Rust) hoặc `apps/client/src/` (frontend). Số dòng ứng với commit baseline.

## 0. Hai hệ thống watcher độc lập

| Watcher | File | Dùng cho |
|---|---|---|
| Search watcher | `search/watcher.rs` (`FileWatcher`, `notify` v7, debounce thủ công 200 ms) | Cập nhật search index |
| UI watcher | `file_watcher.rs` (`notify-debouncer-full` 0.4) | Làm mới danh sách file trong UI (`start_watching`, `watch_directory`…) |

Hai watcher không dùng chung code. Báo cáo này chỉ xét search watcher.

## 1. Khởi tạo engine (lazy)

```
Tauri command bất kỳ trong search/compat_commands.rs
  → compat_engine.rs::get_search_engine()            (OnceLock singleton, dòng ~958)
      → SearchEngine::new()                           load_settings() ← <data_local_dir>/xplorer/tokenizer_settings.json
      → SearchEngine::start()                         (dòng ~90)
          nếu !enabled hoặc whitelisted_paths rỗng → return (KHÔNG index, KHÔNG watcher)
          thread "search-engine-init":
            SearchIndex::load_from_disk()             (index_io.rs) ← <data_local_dir>/xplorer/search_index.bin
              có cache  → incremental_update_inner()  (compat_watcher.rs:157)
              không có → rebuild_full_index_inner()   (compat_watcher.rs:23)
            idx.save_to_disk()
            start_watcher_inner()                     (compat_watcher.rs:510)
```

**Đã xác minh:**
- Engine không khởi động lúc app mở. Nó chỉ khởi động ở lần đầu frontend gọi một command search, hoặc khi agent gọi `natural_language_search` (`agent/tool_executor.rs:516`). Hệ quả: lần search đầu tiên chạy trên index rỗng trong lúc cache vẫn đang được nạp.
- `start()` chỉ chạy **một lần** (nằm trong `get_or_init`). Nếu lúc đó whitelist rỗng (mặc định khi mới cài, xem `compat_types.rs::TokenizerSettings::default`) thì watcher **không bao giờ** được khởi động trong phiên đó.

## 2. Initial / full indexing — `rebuild_full_index_inner` (compat_watcher.rs:23–150)

1. Clone `TokenizerSettings` từ settings.
2. Duyệt mỗi `whitelisted_paths` bằng `jwalk::WalkDir`: `sort(false)`, `follow_links(false)`, `.filter_map(|e| e.ok())` (dòng 53). Mọi lỗi I/O và lỗi quyền đều bị bỏ qua, không ghi lại ở đâu.
3. Với mỗi entry: bỏ qua nếu **tên** bắt đầu bằng `.` (dòng 61). Đây là `continue` trên iterator, không cắt nhánh duyệt, nên jwalk vẫn đi vào thư mục ẩn (xem SEARCH_GAPS G3).
4. Giữ entry nếu `is_text_indexable` (compat_persistence.rs:54): không ẩn, không phải thư mục, kích thước ≤ `max_file_size` (50 MB), extension không thuộc `blacklisted_extensions`.
5. `*idx = SearchIndex::new()` (dòng 84): **xoá toàn bộ index trước khi build lại**.
6. Chia thành batch 500 file. Với mỗi batch:
   - Đọc song song bằng `rayon`: `read_file_content` (compat_persistence.rs:105). Với pdf/doc/docx/xls/xlsx/ppt/pptx/rtf thì gọi `document_extractor::extract_text`; còn lại đọc 32 KB đầu bằng `read_to_string`.
   - **Nếu không đọc được nội dung (None) thì file không được index, kể cả tên.**
   - Ghi vào index dưới write lock: `idx.index_document(path, content, source, size, mtime)`.
   - Khi `estimated_memory_bytes() >= memory_limit_mb` (mặc định 256 MB) thì dừng toàn bộ việc index (dòng 126). Chỉ ghi `warn!` vào log.
7. Cuối cùng gọi `rebuild_fst()` và `update_scorer_stats()`.

Không có: progress event gửi lên UI, pause, cancel, checkpoint giữa chừng, thống kê lỗi.

## 3. Incremental lúc khởi động — `incremental_update_inner` (compat_watcher.rs:157–325)

1. **Duyệt lại toàn bộ** các root (giống bước 2.2–2.4), tạo map `path → mtime`.
2. So với `idx.documents()`: path không còn thì đánh dấu stale; mtime khác thì vừa stale vừa phải index lại; path chưa có trong index thì là file mới.
3. `remove_document` cho các path stale, sau đó đọc nội dung và index các file mới/đã sửa (cùng giới hạn RAM).
4. Gọi `rebuild_fst()` và `update_scorer_stats()`.

Hệ quả: mỗi lần mở app đều có một lượt **walk + stat** toàn bộ các root. Không đọc lại nội dung file chưa đổi, nhưng vẫn là full traversal.

## 4. Auto-index khi người dùng điều hướng — `index_directory_inner` (compat_watcher.rs:326–507)

Frontend gọi khi đổi thư mục: `hooks/use-navigation.ts:74` và `hooks/use-navigation-actions.ts:71` gọi `TauriAPI.indexDirectory(newPath)`, mặc định `max_depth = 1`.

- Đây là luồng **duy nhất** áp dụng `blacklisted_paths`, và cũng là luồng duy nhất index **thư mục** (`content_source = "directory"`) và **file chỉ theo tên** (`"filename_only"`).
- Phase 1 index tên và metadata rồi `rebuild_fst()`. Phase 2 đọc nội dung, tuần tự, không dùng rayon.
- Dùng `indexed_dirs: HashSet<String>` trong RAM để tránh index lại. Tập này không được lưu ra đĩa và không được watcher theo dõi.
- Kết quả của luồng này bị xoá ở lần `rebuild_full_index` tiếp theo (bước 2.5) và không được `save_to_disk` (chỉ có `start()` và `rebuild_full_index()` gọi save).

## 5. Theo dõi thay đổi — `search/watcher.rs` + callback trong `start_watcher_inner`

```
notify::RecommendedWatcher (FSEvents trên macOS, Config::default)
  → mpsc channel → thread "search-watcher"
      gom event trong cửa sổ 200 ms (dòng 293)
      classify_event(): Create→Created, Modify(Name) 2 path→Renamed, 1 path→Modified,
                        Modify(khác)→Modified, Remove→Removed, Access/Other→bỏ qua
      lọc should_process(): bỏ thư mục, file ẩn, extension blacklist
  → callback (compat_watcher.rs:534):
      Created/Modified → is_text_indexable → read_file_content → index_document
      Removed          → remove_document
      Renamed          → remove_document(from) + index(to)
      sau MỖI batch: rebuild_fst() + update_scorer_stats()  (dòng 599)
```

**Đã xác minh:**
- Lỗi từ notify chỉ được log (`watcher.rs:272`). Event có cờ `Rescan` (FSEvents MustScanSubDirs) thuộc nhóm `Other` nên bị bỏ qua. Không có reconciliation.
- Thay đổi do watcher đưa vào index **không được lưu ra đĩa**. Lần khởi động sau, bước 3 sẽ phát hiện lại các thay đổi đó.
- `rebuild_full_index()` (gọi từ `set_settings` / `add_path`) không khởi động lại watcher và không thêm root mới vào watcher.

## 6. Cấu trúc index — `search/index.rs::SearchIndex`

Tất cả nằm trong RAM, bọc trong `Arc<RwLock<SearchIndex>>`:

| Thành phần | Kiểu | Ghi chú |
|---|---|---|
| `documents` | `HashMap<DocId, DocumentInfo>` | path, filename, extension, size, modified, content_source |
| `path_to_id` | `HashMap<String, DocId>` | path là khoá định danh, không có inode/file ID |
| `postings` | `DashMap<String, Vec<PostingEntry>>` | term đã stem → (doc_id, tf, field) |
| `positions` | `HashMap<String, HashMap<DocId, Vec<u32>>>` | cho phrase search |
| `doc_terms`, `term_to_id`, `id_to_term` | | reverse index dùng khi xoá; bảng intern không được dọn |
| `fst_index` | `fuzzy::FstIndex` (crate `fst`, Levenshtein) | build lại toàn bộ từ các key của postings |
| `bitmap_index` | `bitmap_filters::BitmapFilterIndex` (`roaring`) | type, extension, **bucket** size và date |
| `scorer` | `bm25f::Bm25fScorer` | |
| `doc_content` | `HashMap<DocId, String>` | 1 KB đầu đã lowercase |

Các field BM25F (`index_document`, dòng ~378): `FilenameExact`, `FilenameStem`, `PathComponent` (mọi thành phần đường dẫn có độ dài ≥ 2), `ContentHead` (1000 ký tự đầu), `ContentBody`. Tokenizer dùng regex `[\p{L}\p{N}_]{2,}`, có tách camelCase và token riêng cho CJK.

**Persistence** (`index_io.rs`): bincode `IndexCache` (version 2) chứa documents, postings, positions, doc_content… Ghi toàn bộ cùng lúc bằng tmp + rename. FST, bitmap và scorer được build lại khi load.

## 7. Thực thi query — `SearchIndex::search` (index.rs:703) + `search_pipeline.rs`

```
parse_and_expand_query   query_parser::parse → stem → synonyms::expand_query
score_documents          BM25F trên posting list của từng term mở rộng (duyệt toàn bộ posting list)
apply_negations
apply_metadata_filters   bitmap AND, chỉ để LỌC doc_scores đã có
apply_phrase_filters     positional index
apply_field_filters      name:, ext:, path:, content:
apply_fuzzy_fallback     chỉ với term không có posting chính xác: Levenshtein distance 1 trên FST
rank_and_rerank          reranker.rs (đa tín hiệu)
assemble_results
```

Sau đó `SearchEngine::search` áp dụng `apply_context_boost` (×1.3/×1.15/×1.05 theo khoảng cách tới thư mục hiện tại).

**Đã xác minh:**
- Không có prefix search trong pipeline. `FstIndex::prefix_search` chỉ được dùng trong `suggest()` và làm fallback khi không dựng được automaton Levenshtein.
- Không có substring match.
- Query chỉ có filter (ví dụ `ext:pdf`, không có keyword) thì `doc_scores` rỗng, nên filter không giữ lại gì (`search_pipeline.rs:116–138`). Mình chưa chạy test để kiểm chứng đường đi của `field_filters` cho trường hợp này.

## 8. Tauri commands liên quan (đăng ký ở `main.rs:290, 332–357`)

Commands cốt lõi: `search_tokens`, `enhanced_search`, `natural_language_search`, `parse_search_query`, `get_tokenizer_settings` / `set_tokenizer_settings`, `rebuild_token_index`, `get_tokenizer_stats`, `is_tokenizer_indexing`, `add_path_to_tokenizer`, `add_whitelisted_path`, `index_directory`, `set_search_context`, `get_file_tokens`, `get_file_recommendations`.

Commands AI (để DEFER): `ai_search`, `smart_search`, `get_ai_index_status`, `trigger_ai_indexing`, `get_ai_index_entry`, `semantic_search`, `find_similar_files`, `hybrid_search`.

Commands ngoài engine: `operations::search_in_files` (grep nội dung) và `find_files` (`operations/system_ops.rs:961`, walk + `contains` trên tên file, không dùng index).

## 9. Frontend

- SDK: `packages/sdk/src/services/search.ts`, facade `apps/client/src/lib/tauri-api/search.ts`.
- UI chính: `components/SmartSearch.tsx` (1179 dòng).
  - Debounce `SEARCH_DEBOUNCE_MS = 300` (`lib/constants.ts:29`). Hàm debounce viết tay.
  - `AbortController` chỉ dùng để bỏ qua kết quả cũ. Backend không bị huỷ.
  - Thứ tự: `enhancedSearch` hoặc `searchTokens`; nếu không có kết quả và đang ở scope thư mục thì fallback sang `findFiles`.
  - Scope "thư mục" **không** lọc kết quả từ index (index không nhận path). Nó chỉ ảnh hưởng tới fallback `findFiles` và context boost.
  - `size:` và `date:` bị tách khỏi query (`hooks/use-search-tokens.ts::parseSearchTokens`) rồi bị bỏ đi bằng `void sizeMin…` (`SmartSearch.tsx:381`). Vì vậy filter size/date nhập theo cú pháp token **không được áp dụng**.
  - `results.map` render toàn bộ, không virtualize. `maxResults` mặc định là 50.
- Cài đặt: `components/TokenizerSettings.tsx` (whitelist, blacklist, rebuild, stats, polling `isTokenizerIndexing`).
