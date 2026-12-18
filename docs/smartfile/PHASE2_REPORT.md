# PHASE2_REPORT — Incremental indexing (watcher + reconcile)

Branch `smartfile-phase2-wip`, xây trên `smartfile-dev` (`87805e33`). Ngày: 2026-12-18.
Máy đo: **Apple M1 Pro, 8 nhân**, macOS (Darwin 25.6), Rust **1.91.1** (toolchain ghim), pnpm 9.15.9.

## Thiết kế (giữ nguyên như WIP)

| File | Vai trò |
|---|---|
| `live.rs` | Watcher dùng thẳng `notify` (FSEvents trên macOS), **không** dùng `notify-debouncer-full`, vì cache file-id của nó duyệt toàn bộ cây lúc khởi động. Gom event thành batch: đóng batch sau 300 ms yên lặng, tối đa 1,5 s. Event chỉ có nghĩa là "xem lại path này". Cờ rescan (FSEvents làm rơi event) và lỗi watcher dẫn tới quét lại cả root. Bỏ qua event `Access`. |
| `update.rs` | Cập nhật một `Segment` tại chỗ. Xoá thì đánh tombstone (`flags::DELETED`), thêm thì nối vào cuối, nên bất biến "cha đứng trước con" mà query dựa vào vẫn giữ được. Rename/move = xoá path cũ + quét path mới. `ChildIndex` (hash (parent, name) → id) được dựng lười. `compact()` dọn tombstone khi có trên 10k tombstone và chúng chiếm trên 25% số entry. |
| `sync.rs` | `apply_batch`: lọc path thuộc thư mục dữ liệu của app, path bị ignore/exclude, và path nằm ngoài mọi root. Path thuộc root đang full-scan được hoãn lại rồi phát lại sau scan. Sắp path theo độ sâu (cha trước), mỗi path được stat rồi đối chiếu. Thư mục mới thì quét cây con. `reconcile_all` (lúc khởi động) stat mọi thư mục đã index và chỉ liệt kê lại thư mục có mtime thay đổi. |
| `manager.rs` | Mỗi root một `RwLock<Segment>`. Query giữ read lock ngắn. Batch chỉ giữ write lock của một root. Full scan dựng segment mới ngoài lock rồi swap vào. Khi mở app: nạp index → bật watcher → reconcile → luồng tự lưu (30 s nếu có thay đổi). **Không tự full scan.** |

## Phần đã làm trong phiên này (5 commit trên WIP)

1. `fix(search)`: WIP chỉ có **một** lỗi compile: `ChildIndex` thiếu `Clone` (`Segment` derive `Clone`). Test scanner được cập nhật theo chữ ký `search(&[&Segment])`. Test exclusion trên macOS phải quét root đã canonicalize (xem phần FSEvents/macOS bên dưới). Sửa 4 cảnh báo clippy trong `sync.rs`.
2. `feat(search)`: `main.rs` chuyển sang `.build()…run(|_, e| …)` và gọi `global().save_if_dirty()` ở `RunEvent::Exit`. Cách này bắt được cả Cmd+Q trên macOS, trường hợp không gửi `CloseRequested`. Bench dùng chữ ký `search` mới.
3. `feat(ui)`: `GlobalIndexSettings.tsx` hiện badge **Live / Not watched** cho từng root, thời điểm cập nhật incremental gần nhất của root, và một dòng tóm tắt (số thay đổi đã áp dụng, thay đổi cuối, reconcile cuối, cảnh báo "chưa lưu"). Có thêm field trong `tauri-api-types.ts` và key trong cả 4 file locale (en/id/ja/zh, **đã dịch**).
4. `test(search)`: `measure_watcher_batch_10k` (`#[ignore]`) đo chi phí batch bằng event FSEvents thật.
5. `style(search)`: rustfmt module `search/global` (code WIP chưa qua rustfmt). Chỉ đổi định dạng.

## Kết quả kiểm tra (macOS, M1 Pro)

| Lệnh | Kết quả | Thời gian |
|---|---|---|
| `cargo build --lib` (lần đầu, cache lạnh) | OK sau khi sửa 1 lỗi | 1 phút 34 giây |
| `cargo check --bin xplorer` | OK | 54 s |
| `cargo test --lib search::global` | **80 pass**, 0 fail, 1 ignored (test đo) | khoảng 27 s (gồm compile), chạy 1,2 s |
| `live_watcher_end_to_end` (FSEvents thật) chạy lặp 10 lần | **10/10 pass**, khoảng 0,7 s mỗi lần | |
| `cargo test --lib` (toàn bộ) | 745 pass, **2 fail có sẵn từ trước** (`system_ops::sanitize_*`, giống baseline) | 16 s |
| `cargo clippy --lib --tests --bench global_index` | **0 cảnh báo** trong `search/global`, `main.rs`, bench | 16 s |
| `npx tsc --noEmit` | OK | 10 s |
| `vitest` `global-search.test.ts` + `GlobalIndexSettings.test.tsx` | **12/12 pass** (thêm 1 test cho badge watcher) | 1 s |
| `eslint` / `prettier` các file frontend đã sửa | OK | |

Lỗi vitest gặp lúc đầu (4 fail) là do mock `status()` trong test vẫn ở dạng cũ, thiếu các field live mà backend giờ luôn trả về. Mock đã được cập nhật theo contract mới. Không nới lỏng assert nào.

## Benchmark query (`cargo bench --bench global_index -- 100000 500000 1000000`)

Dữ liệu tổng hợp (khoảng 1 thư mục / 9 file), 8 luồng rayon.

| | 100k file | 500k | 1M |
|---|---|---|---|
| Entry (gồm thư mục) | 111k | 556k | 1,11M |
| Dựng store / RAM | 112 ms / 9 MB | 559 ms / 45 MB | 1126 ms / 91 MB |
| **TỔNG HỢP** | p50 1,55 / **p95 3,38** / max 7,60 ms | p50 7,21 / **p95 17,70** / max 27,70 ms | p50 15,77 / **p95 35,05** / max 48,06 ms |
| Lưu / nạp snapshot | 3 / 4 ms (9 MB) | 13 / 20 ms (45 MB) | 26 / 36 ms (90 MB) |

Ở 1M, p95 tổng hợp **vượt mốc 30 ms một chút (35 ms)**. Nguyên nhân chính là các query 1–2 ký tự rất rộng: `"i"` cho p95 38 ms với 675k kết quả, `"in"` cho 28 ms. Query thực tế từ 3 ký tự trở lên đều ≤ 30 ms. Đòn bẩy như đã ghi ở Phase 1: chỉ chạy query khi có ≥ 2 ký tự (hoặc ≥ 3), hoặc lọc tiếp trên kết quả của query trước khi người dùng gõ thêm.

## Chi phí một batch watcher (release, FSEvents thật, 3 lần chạy)

Root tạm chứa 50k file (`Big/` 10k file trong 100 thư mục, `Other/` 40k file). Full scan 50,5k entry: khoảng **170 ms**.

| Thao tác | Event FSEvents giao | Path sau khi gom | `apply_batch` (giữ write lock) |
|---|---|---|---|
| Đổi tên thư mục chứa 10k file | **2** (path cũ + path mới) | 2 | **55–69 ms** (tombstone 10k + quét lại cây mới) |
| Ghi lại nội dung 10k file | khoảng **20,5k** (khoảng 2 event/file) | 10 000 | **71–82 ms** |
| Xoá thư mục 100 file | 101 | 101 | 1,5–1,9 ms |
| **End-to-end** qua `LiveWatcher` của app: rename → tìm thấy path mới | | | **386–395 ms** (300 ms là cửa sổ gom batch) |

Trong lúc batch lớn đang chạy, query trên **cùng root** phải chờ tối đa khoảng 60–80 ms. Root khác thì không bị ảnh hưởng.

Chạy lại: `cd apps/src-tauri && cargo test --release --lib measure_watcher_batch_10k -- --ignored --nocapture`.

## Hành vi FSEvents/macOS so với giả định của test

- **Không có test nào bị sai giả định về FSEvents.** Rename thư mục chỉ cho 2 event (không có event cho từng file con). Thiết kế "stat path rồi quét cây con" xử lý đúng trường hợp này.
- FSEvents gửi khoảng **2 event cho mỗi file** khi ghi file (cờ create/modify gộp). Phần gom batch theo `HashSet` khử trùng nên không tốn thêm công.
- Trong mọi lần đo **không gặp cờ rescan** (FSEvents không làm rơi event với 20k event/0,5 s). Nhánh rescan mới chỉ được kiểm bằng event giả (`rescan_flag_triggers_a_full_rescan_of_the_root`).
- Lỗi duy nhất là **giả định về đường dẫn**, không phải về FSEvents. `tempfile` trên macOS nằm dưới `/var/folders`, mà `/var` là symlink tới `/private/var`. Rule exclusion được canonicalize, nhưng test lại quét root chưa canonicalize. App không bị lỗi này vì `normalize_roots` luôn canonicalize root, và các test `sync.rs` cũng đã làm như vậy. Đã sửa phần setup của test, không nới lỏng assert.

## Giới hạn đã biết

- **Nội dung file thay đổi trong lúc app đóng chỉ được phát hiện bằng full scan.** `reconcile_all` chỉ so mtime của *thư mục*. Sửa nội dung một file (cùng tên, cùng thư mục) không làm đổi mtime thư mục, nên size/ngày của file đó vẫn cũ cho tới lần Scan tiếp theo. Tạo, xoá, đổi tên khi app đóng thì được bắt.
- mtime thư mục trong index có độ phân giải **1 giây**. Một thay đổi xảy ra trong cùng giây với lần scan/cập nhật cuối của thư mục đó có thể bị reconcile bỏ qua.
- **Volume gắn lại** (remount): root offline giữ dữ liệu, nhưng watcher chỉ được bật lại sau một lần scan hoặc khi đổi settings (`restart_live`). Chưa có cơ chế tự phát hiện volume gắn lại. Hành vi của FSEvents lúc tháo volume khi đang watch **chưa được kiểm**.
- Batch lớn giữ write lock của root khoảng 60–80 ms cho 10k path (xem trên). Muốn giảm thì chia batch hoặc dựng phần cây con ngoài lock.
- Phần nhận diện file theo identity (inode) chưa có. Move được xử lý là xoá + thêm, nên đúng về kết quả nhưng không giữ "id" của entry.
- UI mới chưa được mở trong cửa sổ app thật ở phiên này. Mới kiểm bằng vitest; chưa chạy `tauri:dev` và chưa quét `~` thật, vì việc đó cần người dùng tự trả lời hộp thoại quyền macOS.
