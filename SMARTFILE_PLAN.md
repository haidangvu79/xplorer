# SmartFile --- Hướng dẫn fork Xplorer và phát triển với Claude Code

> Mục tiêu: xây dựng file manager cá nhân cho macOS trước, Windows sau;
> ưu tiên tìm kiếm tức thời trên toàn bộ ổ đĩa.
>
> Chiến lược: fork Xplorer, giữ tối đa chức năng sẵn có, đánh giá Search
> Engine hiện tại trước khi viết lại. Không xây dựng lại từ đầu.

## 1. Mục tiêu sản phẩm

SmartFile là ứng dụng desktop tập trung vào:

1.  Global search nhanh trên các thư mục/volume được người dùng cấp
    quyền.
2.  Tìm theo tên, đường dẫn, phần mở rộng, kích thước, ngày sửa đổi.
3.  Index metadata nền và cập nhật incremental.
4.  Quản lý file trực quan: duyệt thư mục, tabs, preview,
    copy/move/rename.
5.  Giai đoạn sau: full-text search trong tài liệu và tìm kiếm ngữ nghĩa
    bằng AI local.

Ưu tiên macOS. Thiết kế backend có khả năng mở rộng sang Windows mà
không làm hỏng kiến trúc hiện tại.

## 2. Repository nền tảng

-   Upstream: https://github.com/kimlimjustin/xplorer
-   Branch cần đánh giá: `next`
-   Tên fork/local project: `SmartFile`
-   Branch phát triển: `smartfile-dev`

**Quan trọng:** Trước khi bắt đầu, xác minh branch `next`, commit, trạng
thái build, cấu trúc source và giấy phép thực tế tại commit được
checkout. Không giả định tài liệu hoặc tính năng của upstream vẫn đúng
với commit hiện tại.

### Giấy phép

Xplorer được ghi nhận sử dụng AGPL-3.0. Hãy xác minh file `LICENSE` tại
commit đang dùng và lưu lại commit baseline.

Dự án hiện chỉ dùng cá nhân. Không cần đổi giấy phép. Nếu sau này phân
phối binary hoặc cung cấp dịch vụ qua mạng, phải rà soát nghĩa vụ
AGPL-3.0. Khi lấy code hoặc dependency từ dự án khác, kiểm tra giấy phép
và tương thích trước khi tích hợp.

## 3. Nguyên tắc phát triển

1.  **Audit trước, code sau.** Không sửa source trong giai đoạn audit.
2.  **Không viết lại search engine trước khi benchmark.** Tìm hiểu khả
    năng tái sử dụng search/index hiện có.
3.  **Giữ nguyên file-manager features** đang hoạt động: navigation,
    file operations, tabs, preview, shortcuts, UI components.
4.  **Thay đổi nhỏ, có kiểm soát.** Mỗi phase chỉ sửa các module cần
    thiết.
5.  **Không thêm dependency nếu chưa có lý do rõ ràng.**
6.  **Không quét lại toàn bộ ổ đĩa mỗi lần mở app hoặc mỗi lần tìm
    kiếm.**
7.  **Không yêu cầu root/admin privileges.** Chỉ index các vùng người
    dùng cấp quyền.
8.  **Không vượt qua macOS TCC, Full Disk Access hoặc quyền
    filesystem.** Hiển thị rõ vùng không truy cập được.
9.  **Không tải nội dung cloud placeholder tự động.**
10. Mọi thao tác file phải giữ hành vi an toàn, có xử lý lỗi và test phù
    hợp.

## 4. Kiến trúc mục tiêu

``` text
SmartFile Desktop
├── Existing Xplorer UI (Tauri + React + TypeScript)
│   ├── File browser
│   ├── Tabs / navigation
│   ├── Preview
│   └── Global Search UI (new or improved)
│
├── Rust Core
│   ├── Existing file operations
│   ├── Existing search engine (audit before changes)
│   └── Global Index Management
│       ├── scanner
│       ├── scheduler
│       ├── incremental updates
│       ├── persistence / recovery
│       ├── volume management
│       ├── exclusions
│       ├── permissions / access errors
│       └── health / progress reporting
│
└── Local storage
    ├── Search index
    ├── Index state / checkpoints
    └── Optional extracted document content (later phase)
```

### Search pipeline dự kiến

``` text
Selected roots / mounted volumes
        |
        v
Initial metadata scanner
        |
        v
Metadata collector
(path, name, extension, size, modified time, stable file identity if available)
        |
        v
Existing Xplorer search index
(FST / inverted index / BM25F / bitmap filters — verify in source)
        |
        v
Persistent index + filesystem watcher
        |
        v
Global Search UI
```

Đây là kiến trúc mục tiêu, không phải khẳng định rằng tất cả module hoặc
thuật toán trên chắc chắn tồn tại/đang hoạt động trong commit được
checkout. Claude phải xác minh bằng source code và ghi rõ bằng chứng.

## 5. Đánh giá module: giữ, cải tiến, bổ sung

### Giữ nguyên nếu đang hoạt động tốt

-   File operations: copy, move, rename, delete.
-   Directory navigation và folder tree.
-   Tabs, split panes nếu có.
-   Preview và file properties.
-   Keyboard shortcuts.
-   UI component library.
-   Tauri bridge / SDK.
-   Extension system nếu không gây ảnh hưởng đến MVP.

Không refactor các phần này trong các phase search trừ khi có phụ thuộc
trực tiếp.

### Search components cần audit

Tìm và lập bản đồ các module tương ứng (tên file thực tế có thể khác):

-   Index construction / indexing lifecycle.
-   Query parser.
-   Ranking / BM25F.
-   FST hoặc prefix/fuzzy lookup.
-   Bitmap filters.
-   Segment management.
-   Filesystem watcher.
-   Hybrid / semantic search.
-   Tauri commands.
-   Frontend search components và hooks.

Với mỗi module, ghi: file path, public API, caller, dữ liệu đầu vào/ra,
persistence, test hiện có, giới hạn và quyết định
`KEEP / MODIFY / REPLACE / DEFER`.

### Bổ sung Global Index Management

Chỉ tạo module mới khi audit chứng minh thiếu chức năng. Các trách nhiệm
dự kiến:

  Thành phần    Trách nhiệm
  ------------- ----------------------------------------------------
  scanner       Quét đệ quy các root đã chọn
  scheduler     Điều phối scan, giới hạn concurrency, pause/resume
  incremental   Áp dụng create/modify/rename/move/delete
  persistence   Lưu trạng thái, checkpoint, phục hồi
  exclusions    Quy tắc loại trừ
  volumes       Theo dõi volume mount/unmount
  permissions   Phân loại lỗi truy cập, không crash
  health        Tiến độ, số file, lỗi, thời điểm đồng bộ

Không bắt buộc phải tạo đúng các file này; ưu tiên convention và cấu
trúc hiện tại của Xplorer.

## 6. Phạm vi index

### MVP: metadata indexing

Index các trường phù hợp:

-   File name.
-   Full path.
-   Extension / file type.
-   File size.
-   Modified time.
-   Stable file identity nếu nền tảng hỗ trợ đáng tin cậy.
-   Root/volume identifier.
-   Trạng thái truy cập hoặc lỗi, nếu cần.

### Root mặc định đề xuất

-   Home directory.
-   Desktop.
-   Documents.
-   Downloads.
-   Pictures.

Cho phép người dùng thêm/bỏ root. External volumes là tùy chọn. System
folders, caches, temporary directories và thư mục build lớn nên có
exclusion rules có thể cấu hình.

Không mặc định tuyên bố đã index "toàn bộ ổ cứng": chỉ báo cáo chính xác
các root đã index, vùng bị từ chối quyền, volume offline và vùng bị loại
trừ.

### Content indexing --- để phase sau

Định dạng mục tiêu: PDF, DOCX, XLSX, PPTX, TXT, Markdown và source code.

Content extraction phải chạy tách biệt khỏi metadata scan, có giới hạn
kích thước, xử lý file hỏng/mã hóa, không block UI và không tự tải cloud
placeholders.

## 7. macOS: watcher, permissions và độ tin cậy

-   Khảo sát watcher hiện có trước. Nếu cần, đánh giá `notify` và
    backend FSEvents.
-   FSEvents cung cấp thông báo thay đổi ở cấp cây thư mục; cần xử lý
    event trùng, event coalescing, mất đồng bộ và watcher restart.
-   Khi watcher có thể đã bỏ lỡ event, chạy reconciliation scan cho root
    bị ảnh hưởng.
-   Không dựa vào watcher như nguồn dữ liệu duy nhất; phải có cơ chế
    kiểm tra đồng bộ.
-   Xử lý symlink có chủ đích, tránh vòng lặp và tránh đi ra ngoài root
    ngoài ý muốn.
-   Xử lý file rename/move và file identity theo khả năng filesystem;
    không giả định path là định danh ổn định.
-   macOS TCC / Full Disk Access có thể chặn một số thư mục. Cung cấp
    hướng dẫn quyền rõ ràng, không tìm cách vượt cơ chế bảo vệ.
-   Volume tháo ra phải được đánh dấu offline; không xóa index ngay lập
    tức nếu chưa có chính sách rõ ràng.

## 8. Hiệu năng và trải nghiệm

-   Bounded concurrency; không tạo số lượng worker không giới hạn.
-   Ưu tiên metadata scan trước content extraction.
-   Có pause/resume/cancel.
-   Có progress và thống kê lỗi.
-   Không block UI thread.
-   Debounce query ở frontend (mục tiêu ban đầu khoảng 100--150 ms,
    benchmark để điều chỉnh).
-   Hủy query cũ khi người dùng gõ tiếp.
-   Virtualize danh sách kết quả nếu số lượng lớn.
-   Benchmark thời gian initial scan, incremental update, query latency,
    RAM và dung lượng index.
-   Không tuyên bố tốc độ hoặc số lượng file hỗ trợ nếu chưa benchmark.

## 9. Roadmap

### Phase 0 --- Repository audit (bắt buộc)

Deliverables: - `ARCHITECTURE_AUDIT.md` - `SEARCH_FLOW.md` -
`SEARCH_GAPS.md` - `PROPOSED_IMPLEMENTATION.md` - `BASELINE.md` ghi
commit, branch, build/test commands và kết quả.

Không sửa source.

### Phase 1 --- Global metadata index MVP

-   Scan user-selected roots.
-   Index metadata.
-   Persist index/state.
-   Progress, pause/cancel và error handling.
-   Global search UI sử dụng index hiện có.
-   Unit/integration tests.

### Phase 2 --- Incremental indexing

-   Filesystem watcher.
-   Create/modify/delete/rename/move.
-   Debounce và batching.
-   Reconciliation/recovery.
-   Restart không cần full scan.

### Phase 3 --- Multi-volume và coverage

-   External volumes.
-   Mount/unmount.
-   Exclusions.
-   Permission diagnostics.
-   Index status dashboard.
-   Báo cáo coverage chính xác.

### Phase 4 --- Full-text content search

-   Document extraction pipeline.
-   PDF, Office, text, Markdown, source code.
-   Incremental content updates.
-   Size limits và error handling.

### Phase 5 --- UX và AI (tùy chọn)

-   Search history và saved filters.
-   Natural-language query.
-   Local embeddings / semantic search.
-   Local LLM integration.
-   Không gửi dữ liệu ra cloud mặc định.

## 10. Quy trình làm việc với Claude Code để tiết kiệm tokens

### Trước khi bắt đầu

1.  Clone đúng repository và branch.
2.  Cài dependencies, chạy app nguyên bản.
3.  Ghi commit baseline.
4.  Tạo branch `smartfile-dev`.
5.  Chạy Prompt 1 (audit).
6.  Đọc và duyệt báo cáo trước khi cho phép sửa code.

### Quy tắc cho mỗi task

-   Chỉ cung cấp `CLAUDE.md` và tài liệu liên quan đến task hiện tại.
-   Yêu cầu Claude nêu file dự kiến sửa trước khi code.
-   Không yêu cầu đọc lại toàn bộ repo nếu báo cáo audit đã có.
-   Mỗi task chỉ xử lý một phase hoặc một chức năng nhỏ.
-   Không refactor unrelated modules.
-   Chạy formatter, lint, typecheck và test phù hợp.
-   Báo cáo file đã sửa, lý do, test đã chạy và vấn đề còn lại.
-   Cập nhật tài liệu kiến trúc khi API hoặc luồng dữ liệu thay đổi.
-   Không tự động merge upstream hoặc nâng dependency trong lúc đang
    triển khai MVP.

## 11. Prompt 1 --- Audit repository (copy vào Claude Code)

``` text
You are auditing a personal fork of Xplorer to improve macOS global file search.

Repository: https://github.com/kimlimjustin/xplorer
Target branch: next
Project name: SmartFile

TASK: AUDIT ONLY. DO NOT MODIFY SOURCE CODE.

1. Inspect the repository structure and verify the actual checked-out branch, commit and license.
2. Identify the Rust search/indexing implementation.
3. Trace the full lifecycle:
   - Initial indexing
   - Incremental indexing
   - Persistence
   - Filesystem watching
   - Query parsing and execution
   - Ranking and filtering
4. Identify all Tauri commands and frontend components related to search.
5. Verify which algorithms and components actually exist. Do not infer implementation from documentation alone.
6. Evaluate macOS support:
   - Filesystem traversal
   - FSEvents / watcher backend
   - Full Disk Access and TCC limitations
   - External volumes
   - Symlinks
   - Permission errors
7. Determine whether the existing search engine can support global metadata indexing without replacement.
8. Identify performance risks and missing tests.
9. Recommend the smallest safe implementation plan.

Deliver:
- ARCHITECTURE_AUDIT.md
- SEARCH_FLOW.md
- SEARCH_GAPS.md
- PROPOSED_IMPLEMENTATION.md
- BASELINE.md

For every important finding, cite exact source paths and relevant symbols.
Separate verified facts from assumptions.
Do not install dependencies, reformat files or change source code.
Keep reports concise and actionable.
```

## 12. Prompt 2 --- Phase 1: Global Metadata Index

Chỉ chạy sau khi đã duyệt audit và thống nhất các module cần sửa.

``` text
Implement Phase 1: Global Metadata Indexing based on the approved audit.

Requirements:
1. Reuse the existing Xplorer search engine wherever practical.
2. Support recursive scanning of user-selected roots.
3. Index filename, full path, extension, size and modification time.
4. Use bounded concurrency.
5. Persist index and scan state; support restart.
6. Support progress reporting, pause/cancel where compatible with the existing architecture.
7. Add configurable exclusions.
8. Handle permission errors without terminating the scan.
9. Do not require root privileges.
10. Do not automatically traverse cloud placeholders or unrelated system directories.

Do not implement content indexing, semantic search or AI.
Do not replace the search engine without evidence and approval.
Do not refactor unrelated file-manager modules.

Before coding:
- List the exact files to change.
- Explain the data flow.
- Identify new dependencies and justify each one.

Then implement the smallest complete change and add tests.
Run relevant formatter, lint, typecheck and tests.
Report changed files, commands run, results and known limitations.
```

## 13. Prompt 3 --- Phase 2: Incremental Indexing

``` text
Implement Phase 2: Incremental Filesystem Indexing.

First inspect the approved architecture and existing watcher implementation.

Requirements:
1. Reuse the existing index and persistence design.
2. Use the existing watcher if suitable; otherwise evaluate the Rust notify crate and its native macOS backend.
3. Handle create, modify, rename, move and delete.
4. Debounce and batch duplicate events.
5. Update only affected index entries.
6. Recover from watcher interruption or missed events through reconciliation scans.
7. Handle volume unmount/remount.
8. Avoid a full-disk rescan on every application startup.
9. Keep watcher logic independent from the UI.

Add tests for event processing, duplicate events, rename/move, deletion and recovery.
Do not refactor unrelated modules.
Report platform-specific limitations explicitly.
```

## 14. Prompt 4 --- Phase 3: Global Search UI

``` text
Implement a dedicated Global Search experience using existing Xplorer UI components and Tauri commands wherever possible.

Requirements:
- Search across all indexed roots.
- Instant search; start with approximately 100–150 ms debounce and benchmark.
- Cancel obsolete queries.
- Virtualized results list for large result sets.
- Highlight matching filename/path segments.
- Filters for extension, size and modification date.
- Open file, reveal in Finder and preview actions.
- Display index progress, last update and inaccessible roots.
- Support native macOS keyboard shortcuts.

Do not redesign the entire application.
Do not modify existing directory navigation unless strictly necessary.
Add UI tests or component tests where the existing test setup supports them.
```

## 15. Prompt 5 --- Phase 4: Full-text content indexing

``` text
Implement a separate asynchronous full-text extraction pipeline.

Initial formats:
- PDF
- DOCX
- XLSX
- PPTX
- TXT
- Markdown
- Source code

Requirements:
- Keep metadata indexing independent and responsive.
- Incrementally extract/update content.
- Apply configurable file-size limits.
- Handle encrypted, corrupted and unsupported documents.
- Do not automatically download cloud placeholders.
- Respect filesystem permissions.
- Avoid blocking UI and search query execution.
- Reuse existing search infrastructure where practical.

Before adding a parser dependency, inspect existing dependencies and license compatibility.
Add representative integration tests for each supported format.
Do not implement AI or semantic search in this phase.
```

## 16. Definition of Done cho MVP

MVP chỉ được coi là hoàn thành khi:

-   [ ] App build và chạy được trên macOS.
-   [ ] Người dùng chọn được các root cần index.
-   [ ] Initial metadata scan hoạt động và có progress.
-   [ ] Index được lưu và dùng lại sau khi restart.
-   [ ] Global search tìm được file trong tất cả root đã index.
-   [ ] Kết quả hiển thị đúng path và metadata.
-   [ ] Permission errors không làm app crash.
-   [ ] Có exclusions.
-   [ ] Có test cho scanner, index và query.
-   [ ] Có benchmark initial scan, incremental update, query latency và
    RAM.
-   [ ] App không tuyên bố đã index vùng mà nó không truy cập được.

## 17. Việc cần làm ngay

1.  Clone `next` và xác minh giấy phép/commit.
2.  Build và chạy Xplorer nguyên bản.
3.  Tạo branch `smartfile-dev`.
4.  Đưa file này vào root repository với tên `CLAUDE.md` (hoặc
    `SMARTFILE_PLAN.md`, rồi tạo `CLAUDE.md` ngắn trỏ tới tài liệu này).
5.  Chạy Prompt 1.
6.  Chưa cho Claude sửa code cho đến khi audit được duyệt.

**Nguyên tắc quan trọng nhất:** Tái sử dụng tối đa code Xplorer. Chỉ bổ
sung những gì thực sự thiếu để đạt global search nhanh, chính xác, bền
vững và minh bạch về quyền truy cập.
