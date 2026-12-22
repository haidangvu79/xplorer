# UI_NEUTRAL_PLAN — Giao diện trung tính và bố cục gọn

Trạng thái: **đã xong U1 và U2 trên nhánh `claude/ui-neutral`, chờ người dùng xem trước khi làm U3–U5.** Làm trên nhánh mới cắt từ `smartfile-phase3` sau khi merge đợt 2, vì đợt 2 đã sửa các file tìm kiếm.

## Người dùng đã chọn

- Xám trung tính, không ngả màu.
- Mặc định theo sáng/tối của macOS.
- Icon file đơn sắc, có công tắc bật màu.
- Giữ theme Xplorer Glass làm tùy chọn, không xóa.
- Sửa cả bố cục, không chỉ đổi màu.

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

## 3. Hiện trạng code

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

## 5. Các bước

| # | Việc | Người làm | Phụ thuộc |
|---|---|---|---|
| U1 | Nền móng màu: biến, `tailwind.config.ts`, theme `light`/`dark`/`system`/`glass`, chuyển đổi một lần, test | Claude | merge đợt 2 |
| U2 | Bố cục và màu của khung chính: thanh trên, tab, sidebar có ô tìm kiếm, lưới file, khung phải, menu "…", thanh trạng thái | Claude | U1 |
| — | **Dừng: gửi ảnh app thật ở cả hai chế độ, chờ người dùng xem** | Người dùng | U2 |
| U3 | Settings (chọn theme, công tắc màu icon, 4 ngôn ngữ), icon file, trang Home | Antigravity | U2 được duyệt |
| U4 | Hộp thoại, menu chuột phải, xem trước, so sánh file | Antigravity | U2 được duyệt |
| U5 | Mở app xem từng màn hình ở cả hai chế độ, chạy test, sửa lỗi | Claude | U3, U4 |

U3 và U4 không đụng chung file nên làm song song được.

**Để sau:** Chat AI, Agent, Marketplace, Hiệu năng, Terminal và extension có sẵn vẫn nhận màu mới từ biến, nhưng chỉ sửa tay chỗ không đọc được. Việc làm đẹp các phần này không nằm trong plan.

**Thứ tự chung:** merge đợt 2 → U1 đến U5 → đợt 3 (coverage, đo tốc độ, báo cáo Phase 3). Giao diện coverage của đợt 3 nhờ đó làm luôn trên giao diện mới.

## 6. Điều kiện hoàn thành

- Gradient chỉ còn trong theme Glass; không còn xanh/tím trang trí ở các phần thuộc U1–U4 (kiểm bằng `grep`, ghi rõ ngoại lệ).
- Mọi chức năng trên các thanh cũ vẫn mở được từ thanh mới, menu "…" hoặc phím tắt: lập danh sách trước khi sửa và đối chiếu sau.
- macOS đổi sáng/tối thì app đổi theo ngay; khởi động không chớp màu cũ.
- Chữ từ 4,5:1; dòng đang chọn, hover và focus phân biệt được với nhau.
- `tsc`, `eslint` và test liên quan đạt. Test của `TopBar`, `NavigationBar`, `LeftSidebar`, `RightSidebar`, `StatusBar` sẽ phải cập nhật theo bố cục mới; ghi rõ test nào đổi và vì sao.

## 7. Rủi ro

- Bản sáng trước giờ ít được dùng, dễ lộ chữ trắng trên nền trắng. U5 đi hết từng màn hình.
- Sửa bố cục đụng nhiều file của Xplorer gốc, nên gộp bản mới từ upstream sẽ khó hơn chỉ đổi màu.
- Sửa 141 class không tác dụng sẽ làm hiện ra những nền trước giờ không thấy; xem lại ở U2 và U5.
