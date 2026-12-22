# PHASE3_PLAN — Ổ ngoài, coverage và giao diện tìm kiếm

Trạng thái (22/12/2026): **xong 3.0–3.9**, kết quả ở `PHASE3_REPORT.md`. Đợt 1 và 2 đã gộp vào `claude/ui-neutral`; đợt 3 (3.4b, 3.8, 3.9) ở nhánh `feature/phase3-wave3`.

## Mục tiêu

`SMARTFILE_PLAN.md` gọi hai việc khác nhau là "Phase 3": mục 9 (multi-volume, coverage) và mục 14 (giao diện tìm kiếm). Bản này gộp cả hai:

1. Cắm, rút, cắm lại ổ ngoài mà không mất index và không trả kết quả sai.
2. Người dùng biết phần nào đã index, phần nào chưa và vì sao.
3. Tìm kiếm có bộ lọc đuôi file, kích thước, ngày; tô sáng cả khi gõ không dấu; dùng được bằng bàn phím.

Ngoài phạm vi: tìm theo nội dung (Phase 4), AI, thiết kế lại app, hỗ trợ ổ mạng (chỉ phát hiện và cảnh báo).

## Rủi ro và lỗi có sẵn

| # | Vấn đề | Mức chắc chắn |
|---|---|---|
| R1 | `sync.rs::apply_batch` và `replay_deferred` không kiểm tra root còn đó. Event cho path con sau khi rút ổ sẽ xóa cây con khỏi index. Riêng root (id 0) được bảo vệ. | Đúng theo code; chưa rõ FSEvents có gửi event cho path con lúc tháo ổ không (đo ở 3.0) |
| R2 | `root_dev` chỉ đặt lúc full scan, nhưng `st_dev` đổi sau khi cắm lại, nên thư mục mới bị coi là "ổ khác" và không được quét. | Đã đo: cùng một DMG đổi từ …249 thành …251; hai ổ khác nhau dùng chung …247 |
| R3 | Root chỉ nhận diện bằng path. Ổ khác cùng tên, hoặc thư mục mount rỗng, khiến scan/reconcile thay dữ liệu đúng bằng dữ liệu sai. | Đúng theo code |
| R4 | Mở app khi ổ đang rút: segment giữ trạng thái cũ (`Ready`) thay vì `Offline`. Root đi qua symlink còn bị bỏ khỏi index vì `canonicalize` thất bại. | Đúng theo code |
| R5 | `useLiveSearch` không tìm khi ô trống dù có bộ lọc. Khi index trả 0 kết quả trong một thư mục, nó quay về `findFiles` (size và ngày bằng 0, bỏ qua bộ lọc), rồi `AutoContentSearch` tự đọc nội dung tới 50.000 file. | Đúng theo code |
| R6 | Lọc `size_max` trả về mọi thư mục, vì thư mục có size 0. | Đúng theo code |
| R7 | `restart_live` dựng lại watcher của mọi root, nên cắm một ổ có thể làm `~` lỡ event. | Đúng theo code |

## Quyết định kỹ thuật

- **Nhận diện ổ:** UUID từ `getattrlist(ATTR_VOL_UUID)`; đã thử được với APFS, ExFAT và FAT16, không cần sudo. Lưu dạng `Option`. Không có UUID thì không tự gộp dữ liệu: giữ index cũ và yêu cầu người dùng scan lại.
- **Phát hiện mount:** `getfsstat(MNT_NOWAIT)` mỗi 2 s trên thread riêng, không `stat` vào ổ. Khai báo trực tiếp crate `libc`, bản đã có sẵn trong `Cargo.lock` (0.2.182), thay vì tự viết struct FFI.
- **Watcher:** mỗi root một watcher riêng, để cắm/rút một ổ không đụng tới root khác.
- **File index v3:** giữ struct `SegmentV2` để đọc bản cũ, vì bincode không bỏ qua field thiếu.
- **Ổ mạng:** nhận ra qua `MNT_LOCAL`; không watch, không reconcile tự động, hiện cảnh báo.
- **Kết quả tìm kiếm:** `GlobalResult` thêm `offline`; `GlobalSearchResponse` thêm `scopeIndexed`. UI chỉ quay về `findFiles` khi `scopeIndexed` là `false`.
- **Types:** để ở `apps/client/src/lib/tauri-api-types.ts` và `tauri-api/search.ts`, nơi API global index đang nằm. Chuyển sang `packages/sdk` là việc riêng.
- **`SearchFilterPanel.tsx`** không được mount ở đâu: chỉ tham khảo helper và key i18n, không dùng lại component.

## Các bước

| # | Việc | Người làm | Phụ thuộc |
|---|---|---|---|
| 3.0 | Test tái hiện R1–R4 bằng DMG nhỏ (`hdiutil`, không sudo), ghi lại event FSEvents thật lúc tháo ổ | Claude | – |
| 3.1 | UUID ổ, file index v3 và đọc bản v2 | Claude | 3.0 |
| 3.2 | Bảo vệ `apply_batch`, `replay_deferred`, reconcile, scan và lúc mở app (R1–R4); làm mới `root_dev` khi đúng ổ | Claude | 3.1 |
| 3.3 | Phát hiện mount/unmount, watcher riêng từng root (R7), `reconcile_root` | Claude | 3.2 |
| 3.4a | API tìm kiếm: `offline`, `scopeIndexed`, bỏ thư mục khi lọc kích thước (R6) | Claude | – |
| 3.4b | API coverage: trạng thái, lý do, lỗi watch của từng root, ổ đang gắn chưa index | Claude | 3.3 |
| 3.5 | Tô sáng không dấu, dùng chung bộ ca test NFC/NFD với `fold.rs` (gồm `đ`) | Antigravity | – |
| 3.6a | Tách component con khỏi `SearchResultsPanel.tsx` (1188 dòng, trần 1000), không đổi hành vi | Antigravity | 3.5 |
| 3.6b | Bộ lọc đuôi file, kích thước, ngày; tìm chỉ bằng bộ lọc; nút "Thư mục này / Tất cả"; sửa R5 | Antigravity | 3.4a, 3.6a |
| 3.7 | Bàn phím với `activeIndex` + `scrollToIndex`; kết quả offline hiện mờ kèm nhãn, mở thì báo ổ đang rút | Antigravity | 3.6b |
| 3.8 | Coverage trong Settings: lý do, scan lại từng root, "Thêm vào index" cho ổ mới | Antigravity | 3.4b |
| 3.9 | Kiểm tra trong app thật, bench lại, PHASE3_REPORT.md | Claude | tất cả |

3.0–3.3 và 3.5–3.6a chạy song song. Mọi chuỗi mới có đủ 4 locale.

Chi tiết thêm cho 3.6b:

- Bỏ dòng lọc cứng tên bắt đầu bằng `.` ở nhánh global index: nó làm mất tác dụng của tùy chọn `includeHidden`, trong khi Rust đã lọc theo cấu hình.
- Không chạy `AutoContentSearch` khi đang có bộ lọc metadata, khi ô tìm trống, hoặc khi đang ở màn không phải thư mục thật (Home).

## Cách phối hợp

- Antigravity làm trong worktree riêng, chỉ sửa file được giao, không có quyền shell. Claude chạy tsc, vitest, eslint và gửi lỗi lại.
- Claude review mọi diff của Antigravity; Antigravity review (chỉ đọc) diff Rust ở 3.1–3.3.
- Người dùng duyệt trước mỗi lần merge. Không push.

## Tiêu chí nghiệm thu

- Rút ổ: số mục của root không đổi, thành Offline trong 5 s, kết quả của ổ đó được đánh dấu ngoại tuyến.
- Cắm lại: Live trong 5 s; file được tạo, xóa, đổi tên trên máy khác được bắt mà không cần full scan. Giới hạn: file chỉ sửa nội dung cần scan lại, vì mtime thư mục không đổi.
- Ổ khác cùng tên, hoặc thư mục mount rỗng, không ghi đè index của ổ cũ.
- Cắm/rút ổ không làm `~` lỡ event.
- File index v2 được đọc lên không mất mục nào.
- "au lac" tô đúng "Âu Lạc" ở cả NFC và NFD.
- Bộ lọc chạy được khi ô tìm trống, và không kích hoạt `findFiles` hay `grepSearch`.
- Query p95 ở khoảng 200k mục vẫn ≤ 30 ms.
- Test, tsc, clippy và eslint sạch ở phần đã sửa.

## Cần người dùng quyết định

1. **Phím Enter:** đề xuất giữ như hiện nay (đi tới file trong app), ⌘Enter mở file, ⇧⌘Enter hiện trong Finder.
2. **Khai báo `libc`** làm dependency trực tiếp (không tải thêm gì, không nâng cấp gì).
3. **Kết quả của ổ đang rút:** đề xuất hiện mờ kèm nhãn Offline.
