# UI_NEUTRAL_PLAN — Giao diện trung tính và bố cục gọn

Trạng thái (22/12/2026): **U1–U4 xong, U5 đang làm.** Còn lại: người dùng xem app thật trên Mac ở cả hai chế độ, sửa những gì phát hiện, rồi đưa `feature/ui-neutral-u5` vào `claude/ui-neutral` qua pull request.

- U1 và U2 nằm trên `claude/ui-neutral`. Nhánh này cắt từ `smartfile-phase3` sau khi merge đợt 2, vì đợt 2 đã sửa các file tìm kiếm.
- U3, U4 và phần đã làm của U5 nằm trên `feature/ui-neutral-u5`. Nhánh này tách từ `feature/ui-neutral-review`, nơi gộp U3 và U4.

## Người dùng đã chọn

- Xám trung tính, không ngả màu.
- Mặc định theo sáng/tối của macOS.
- Icon file đơn sắc, có công tắc bật màu.
- Giữ theme Xplorer Glass làm tùy chọn, không xóa.
- Sửa cả bố cục, không chỉ đổi màu.
- Làm U3–U5 trước rồi mới xem cả bộ trên Mac, thay vì dừng sau U2 (chọn ngày 22/12, vì bản build trên Windows không giống macOS).

Ngoài phạm vi: đổi tên hay icon app, xóa tính năng, theme cài từ marketplace.

## 1. Màu

| Vai trò | Sáng | Tối |
|---|---|---|
| Nền chính | `#ffffff` | `#1f1f1f` |
| Sidebar | `#f7f7f7` | `#191919` |
| Ô nhập, thẻ | `#ffffff` | `#262626` |
| Dòng đang chọn | `#e4e4e4` | `#333333` |
| Viền | `#e5e5e5` | `#303030` |
| Chữ chính | `#1a1a1a` | `#ededed` |
| Chữ phụ | `#5c5c5c` | `#b0b0b0` |
| Chữ mờ | `#636363` | `#a0a0a0` |
| Nền nút chính (chữ trắng) | `#2b2b2b` | `#5c5c5c` |

Mọi cặp chữ và nền ở trên đạt từ 4,7:1, kể cả trên dòng đang chọn. Màu khác chỉ dùng khi có nghĩa: đỏ là lỗi/xóa, xanh lá là xong, vàng cam là cảnh báo.

### Màu có nghĩa (chỉnh ở U5)

| Màu | Chữ, sáng | Chữ, tối | Nền đặc, sáng | Nền đặc, tối |
|---|---|---|---|---|
| Đỏ: lỗi, xóa, dòng bị bỏ | `#a93226` | `#ec837b` | `#a93226` | `#c34336` |
| Xanh lá: xong, dòng thêm | `#276a43` | `#6cc596` | `#276a43` | `#2f7e50` |
| Cam: cảnh báo, thay đổi | `#904c15` | `#e0a06a` | `#904c15` | `#b45f1a` |
| Vàng: cảnh báo | `#765a00` | `#d9bd62` | `#765a00` | `#8b6b01` |

Ngưỡng, đo bằng script theo công thức WCAG:

- **Chữ màu:** từ 4,5:1 trên nền trắng, sidebar, dòng đang chọn và nền nhạt 20% của chính màu đó.
- **Chữ trắng trên nền đặc:** từ 4,5:1.
- **Nền đặc:** từ 3:1 so với nền trang và nền thẻ, để chấm trạng thái vẫn thấy rõ.

Hồng, xanh ngọc và màu hàm trong code cũng được làm đậm theo cùng ngưỡng.

## 2. Bố cục

| Hiện tại | Đổi thành |
|---|---|
| 5 thanh chồng nhau: tiêu đề, điều hướng và tab, tab của khung, đường dẫn, công cụ | 1 thanh: ẩn/hiện sidebar, lùi, tới, đường dẫn, kiểu xem, sắp xếp, khung xem trước, menu "…" |
| Tab và nút chia đôi hiện hai lần (`TopBar` và `PaneTabBar`) | Chỉ còn `PaneTabBar`, hiện khi có từ 2 tab hoặc 2 khung |
| Phải bấm icon kính lúp mới thấy ô tìm kiếm | Ô tìm kiếm luôn ở đầu sidebar: gõ thì hiện kết quả, xóa hết thì về danh sách vị trí |
| Sidebar mở nhiều mục cùng lúc | Mở sẵn Vị trí và Ổ đĩa; Gần đây, Yêu thích, Bộ sưu tập, Cây thư mục thu gọn |
| Cột icon bên phải luôn hiện, khung phải hay mở sẵn | Ẩn mặc định; nút trên thanh mở khung xem trước |
| Chat AI, Agent, Hiệu năng, Extension, Marketplace nằm ở cột icon | Vào menu "…"; phím tắt giữ nguyên |
| Số mục hiện ở hai chỗ, dung lượng trống báo "0 B" (thực tế còn khoảng 19 GB) | 1 thanh trạng thái, sửa số dung lượng trống |

Không tính năng nào bị xóa. Lựa chọn đóng/mở khung của người dùng được nhớ như hiện nay.

## 3. Hiện trạng code lúc lập plan

- Gradient: 3 chỗ trong `index.css`, vẽ lại ở `MainLayout.tsx:471`, thêm 5 ô icon ở `HomePage.tsx`.
- `applyTheme()` trong `lib/utils.ts` ghi đè 4 biến màu bằng inline style, nên chỉ sửa CSS là không đủ.
- 165 file lấy màu nhấn qua biến: đổi một lần ở biến. 63 chỗ viết cứng rgba xanh/tím phải sửa tay (32 file).
- **Lỗi có sẵn:** 141 chỗ dùng class như `bg-xp-blue/20`, `hover:bg-xp-blue-dark`, `focus:border-xp-blue` không có tác dụng, vì CSS build ra không có các class này.

## 4. Quyết định kỹ thuật

- **Tách nền nhấn và chữ nhấn:** thêm `--xp-fill`, `--xp-fill-hover`, `--xp-selected`, `--xp-focus`; trỏ class `bg-xp-blue` sang `--xp-fill`. Các nút giữ nguyên class.
- **Khai báo màu `xp-*` trong `tailwind.config.ts`** (dùng `color-mix` cho độ trong) để hover, focus và nền mờ hoạt động.
- **Theme:** thêm `dark` và `system`, làm lại `light`. `glass` giữ nguyên màu cũ, gradient chỉ còn trong theme này. Vì `glass` trước đây là mặc định và được lưu tự động, lần đầu mở bản mới sẽ chuyển sang `system` đúng một lần; sau đó tự chọn lại Glass thì được giữ.
- **CSS là nguồn màu duy nhất** của theme có sẵn: bỏ inline style trong `applyTheme()`.
- **Chữ khớp khi tìm** đậm và gạch chân, thay cho màu xanh. Viền focus phải rõ, vì tìm kiếm dùng được bằng bàn phím.
- `MainLayout.tsx` (769 dòng) và `PaneTabBar.tsx` (846 dòng) gần mốc 1000 dòng: tách thanh trên thành component mới, không viết thêm vào hai file này.
- **Icon file (U3):**
  - `getFileIcon` gắn class `xp-file-icon` và `xp-file-icon-<màu>`. Class `color-icons` trên `<html>` bật màu, CSS nằm ở cuối `index.css`.
  - Theme Glass luôn có màu. Màu thư mục người dùng chọn luôn hiện, qua inline style.
  - Lựa chọn lưu ở `coloredFileIcons` trong ui-state và được áp dụng trước lần render đầu.
- **Nền đặc của màu có nghĩa (U5):**
  - Thêm `--xp-red-fill`, `--xp-green-fill`, `--xp-orange-fill`, `--xp-yellow-fill`; các class `bg-xp-red`, `bg-xp-error`, `bg-xp-green`, `bg-xp-orange`, `bg-xp-yellow` trỏ sang đó.
  - Chữ và nền nhạt vẫn dùng màu gốc. Theme nào không khai báo các token này thì dùng chính màu gốc.
- **Độ trong từ `/50` trở lên tính là nền đặc (U5)** và dùng token nền đặc. Dưới `/50` là nền nhạt của màu chữ. Lý do: `hover:bg-xp-red/90` và `bg-xp-blue/80` mang chữ trắng, mà ở chế độ tối màu chữ gốc gần như trắng.
- **Nền nhạt sau chữ màu tối đa 20% (U5).** Các nền 25% khi rê chuột đã hạ xuống 20%, để màu chữ không phải đậm tới mức thành nâu.

## 5. Các bước

| # | Việc | Người làm | Trạng thái |
|---|---|---|---|
| U1 | Nền móng màu: biến, `tailwind.config.ts`, theme `light`/`dark`/`system`/`glass`, chuyển đổi một lần, test | Claude | Xong (`e9b1d24`) |
| U2 | Bố cục và màu của khung chính: thanh trên, tab, sidebar có ô tìm kiếm, lưới file, khung phải, menu "…", thanh trạng thái | Claude | Xong (`8ca84ab`, `1856022`), chờ xem trên Mac |
| — | Dừng sau U2 để người dùng xem | Người dùng | Bỏ: người dùng xem cả bộ sau U5 |
| U3 | Settings (chọn theme, công tắc màu icon, 4 ngôn ngữ), icon file, trang Home | Antigravity | Xong (`347a178`), Claude review, sửa 1 lần |
| U4 | Hộp thoại, menu chuột phải, xem trước, so sánh file | Antigravity | Xong (`124ce95`), Claude review, sửa 1 lần |
| U5 | Mở app xem từng màn hình ở cả hai chế độ, chạy test, sửa lỗi | Claude | Đang làm: đã sửa tương phản (`2483fa1`, `33a0d2f`); còn xem trên Mac và hai chỗ màu sót (phần 6) |

U3 và U4 không đụng chung file nên làm song song được.

**Cách làm U3 và U4:**

- Antigravity được gọi qua CLI `agy -p ... --sandbox --mode accept-edits`. Mỗi bước có worktree và nhánh `feature/ui-neutral-u3` / `-u4` riêng.
- Bản giao việc ghi rõ file được sửa và quy tắc màu.
- Claude chạy `tsc`, `vitest`, `eslint`, review diff và gửi lỗi lại trong cùng cuộc hội thoại.

**Để sau:** Chat AI, Agent, Marketplace, Hiệu năng, Terminal và extension có sẵn vẫn nhận màu mới từ biến, nhưng chỉ sửa tay chỗ không đọc được. Việc làm đẹp các phần này không nằm trong plan. Ẩn chúng khỏi giao diện mặc định: xem `UI_SIMPLE_PLAN.md`.

**Thứ tự chung:** merge đợt 2 → U1 đến U5 → đợt 3 (coverage, đo tốc độ, báo cáo Phase 3). Giao diện coverage của đợt 3 nhờ đó làm luôn trên giao diện mới.

## 6. Điều kiện hoàn thành

- **Gradient chỉ còn trong theme Glass; không còn xanh/tím trang trí ở các phần thuộc U1–U4** (kiểm bằng `grep`, ghi rõ ngoại lệ). **Gần đạt** (grep ngày 22/12):
  - Gradient còn lại đều là ngoại lệ hợp lệ: theme Glass, thanh tiến trình video/audio, lớp tối dưới chữ trên ảnh ở Gallery, hiệu ứng skeleton làm bằng token.
  - **Còn sót, làm ở U5:** nhãn mức liên quan của kết quả tìm kiếm AI (`SearchResultItem.tsx`, `AIResultRow`) và chỉ báo chế độ Vim (`VimModeIndicator.tsx`).
  - Không tính: các phần "Để sau" và màu người dùng chọn (tag, bộ sưu tập, thư mục).
- **Mọi chức năng trên các thanh cũ vẫn mở được từ thanh mới, menu "…" hoặc phím tắt:** lập danh sách trước khi sửa và đối chiếu sau. **Chưa đối chiếu trên app thật.**
- **macOS đổi sáng/tối thì app đổi theo ngay; khởi động không chớp màu cũ.** **Chưa kiểm trên Mac.**
- **Chữ từ 4,5:1; dòng đang chọn, hover và focus phân biệt được với nhau.** **Đạt ở mức token** (phần 1). Từng màn hình chưa xem.
- **`tsc`, `eslint` và test liên quan đạt.** **Đạt** cho U3–U5: 771 test liên quan trên nhánh gộp, eslint không có lỗi mới. Test đã đổi:
  - **U2:** `TopBar`, `AddressBar`, `OperationBar`, `LeftSidebar`, `FileGrid`, `FileGridItem`, `navigation`, `ui-state`, theo bố cục mới (commit `8ca84ab`).
  - **U3:** `ui-state`, `utils`, `settings`, thêm test cho công tắc màu icon và phần chọn theme.
  - **U4:**
    - `CompressDialog`, `JsonPreview`, `MarkdownPreview`, `VideoPreview`: tên class và màu mới.
    - `MarkdownPreview`: selector cũ bắt nhầm nút Raw.
    - `ContextMenu`: dòng menu giờ là `<button>`.
    - `CodePreview`: bỏ mock `oneDark`.

## 7. Rủi ro

- Bản sáng trước giờ ít được dùng, dễ lộ chữ trắng trên nền trắng. U5 đi hết từng màn hình.
- Sửa bố cục đụng nhiều file của Xplorer gốc, nên gộp bản mới từ upstream sẽ khó hơn chỉ đổi màu.
- Sửa 141 class không tác dụng sẽ làm hiện ra những nền trước giờ không thấy; xem lại ở U2 và U5.

## 8. Ghi chú sau khi làm

Hành vi đổi có chủ ý:

- **Màu thư mục người dùng chọn** giờ tô cả icon thư mục ở mọi kiểu xem. Trước đây chỉ có chấm màu ở lưới.
- **Chọn theme** dạng ô bấm (System, Light, Dark, Glass, theme từ extension) thay cho danh sách thả xuống.
- **"Reset All" trong Settings** đưa cả theme về System và tắt màu icon.
- **Menu chuột phải:**
  - Mỗi dòng là `<button>`, có viền focus và đi được bằng Tab; mục xóa màu đỏ.
  - Chưa có phím mũi tên. Antigravity có thêm nhưng đã bỏ vì ngoài phạm vi; có thể làm thành việc riêng.
- **Xem trước code** dùng theme Prism mới dựa trên token (`previews/prism-theme.ts`) thay cho `oneDark`, nên đọc được ở cả hai chế độ.

Phát hiện, chưa xử lý:

- **Component không được app import ở đâu:** `FileComparisonDialog`, `FileAnnotationsDialog`, `FileNotesDialog`, `TagCategoryDialog`, `SmartSearch`. Chỉ `FileComparisonDialog` và `SmartSearch` có test dùng. Để nguyên vì plan không xóa tính năng. `ui/button`, `ui/input` và `ui/badge` chỉ được `FileComparisonDialog` dùng, nhưng vẫn đã chuyển sang token.
- **Theme Glass:** chữ trắng trên nền đỏ `#f87171` chỉ 2,8:1. Giữ nguyên vì Glass giữ màu cũ.
- **Chưa có ảnh app thật.** Bản build trên Windows có thanh tiêu đề riêng và không có nút đèn giao thông, nên không đại diện được cho macOS. Việc xem để trên Mac.
