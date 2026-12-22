# UI_SIMPLE_PLAN — Giao diện đơn giản mặc định

Trạng thái (22/12/2026): **S1–S4 xong, đã gộp vào `claude/ui-neutral`** (S2 và S3 do Antigravity làm trên `feature/ui-simple-s2` và `-s3`, đã gộp vào). S5 đang làm: đã xem một phần trên Mac (phần 10), còn chờ người dùng xem.

Mục tiêu: người mới mở app chỉ thấy những gì cần để tìm, mở và sắp xếp file, gần với Finder và File Explorer của Windows. Các tính năng khác vẫn còn và hiện lại khi bật một công tắc.

Làm sau U5 của `UI_NEUTRAL_PLAN.md`. Ảnh app thật trên Mac sẽ cho biết chỗ nào rối nhất để làm trước.

## Nguyên tắc

- **Không xóa tính năng.** AI, công cụ lập trình và extension nằm sau công tắc **"Tính năng nâng cao"** (Advanced features) trong Settings → Chung. Công tắc **tắt mặc định**.
- **Bật công tắc thì mọi thứ hiện lại như hiện nay.** Phần nâng cao giữ nguyên giao diện, không làm lại.
- **Mỗi việc chỉ có một chỗ.** Bỏ các phần trùng ý, ví dụ Gần đây vừa ở Home vừa ở sidebar.
- **Lần mở đầu không có popup.**

Ngoài phạm vi: menu chuột phải và thanh trên cùng (đã gọn), đổi tên hay icon app, xóa code.

## 1. Hiện trạng

Đọc code ngày 22/12 trên `feature/ui-neutral-u5`.

| Chỗ | Hiện tại | File |
|---|---|---|
| Trang Home (màn hình đầu tiên) | Lời chào; 6 ô thư mục, Thùng rác, ổ đĩa; thư mục gần đây; file gần đây; khung chat AI với 3 gợi ý và nút duyệt lệnh | `pages/HomePage.tsx` (892 dòng) |
| Menu "…" | 16 mục cố định, thêm panel của extension nếu có: Lên thư mục cha, Làm mới, Chat mới, Tab mới, Chia phải, Chia dưới, Bộ lọc nhanh, 7 panel (Xem trước, Tìm trong nội dung, Chat, Agents, Hiệu năng, Extension, Marketplace), Khung dưới, Settings | `components/explorer/top-bar/MoreMenu.tsx` |
| Sidebar | 6 phần: Quick Access, Gần đây, Yêu thích, Bộ sưu tập, Ổ đĩa, Cây thư mục. Quick Access và Yêu thích cùng là "chỗ hay vào" | `components/explorer/LeftSidebar.tsx`; mặc định mở/đóng ở `hooks/use-sidebar-resize.ts:22` |
| Settings | 14 tab: Chung, Trình duyệt file, Mở bằng, Menu chuột phải, AI Agent, Quyền (của agent), Lập chỉ mục, Phím tắt, Marketplace, Trợ năng, Sao lưu, Lịch sử thao tác, Phiên bản file, Giới thiệu | `pages/settings.tsx` |
| Thanh trạng thái | Số mục, mục đã chọn và dung lượng, dung lượng trống; thêm nhánh git và số file đổi, vị trí con trỏ, mã hóa và kiểu xuống dòng khi mở editor | `components/StatusBar.tsx` |
| Khung dưới | Terminal, Activity log, Changes, Clipboard, Notifications, Properties, Agents | `components/panels/BottomPanel.tsx` |
| Lần mở đầu | Cảnh báo Beta, rồi tour tự chạy sau 0,8 giây. Mở khung chat lần đầu thì có thêm thẻ giới thiệu AI | `components/dialogs/BetaWarningDialog.tsx`, `hooks/use-xplorer-effects.ts:609`, `components/panels/ChatOnboarding.tsx` |
| Nút AI ở chỗ khác | Hành động AI khi xem code | `components/previews/CodeAIActions.tsx` |

Đường dẫn tính từ `apps/client/src/`.

Đã gọn, giữ nguyên:

- Thanh trên cùng sau U2.
- Menu chuột phải: khoảng 10 mục chính, phần còn lại nằm trong "More".
- Extension không cài sẵn: app chỉ nạp những gì người dùng đã cài.

## 2. Mặc định mới

| Chỗ | Công tắc tắt (mặc định) | Công tắc bật thêm |
|---|---|---|
| Home | **Vị trí:** 6 ô thư mục, Thùng rác, ổ đĩa. **Gần đây:** thư mục và file. Không lời chào, không chat AI | Khung chat AI như hiện nay |
| Menu "…" | 9 mục: Lên thư mục cha, Làm mới, Tab mới, Chia khung ▸ (phải, dưới), Bộ lọc nhanh, Khung xem trước, Tìm trong nội dung, Khung dưới, Settings | Chat mới, Agents, Hiệu năng, Extension, Marketplace, panel của extension |
| Sidebar | 2 phần: **Vị trí** (Quick Access và Yêu thích gộp lại) và **Ổ đĩa**. Gần đây, Bộ sưu tập, Cây thư mục bật riêng trong Settings | Không đổi: sidebar không theo công tắc, chọn riêng từng phần |
| Settings | 5 tab: **Chung** (gồm Trợ năng, Sao lưu), **Trình duyệt file** (gồm Mở bằng, Hiện trong sidebar), **Tìm kiếm**, **Phím tắt**, **Giới thiệu** | AI Agent, Quyền, Menu chuột phải, Marketplace, Lịch sử thao tác, Phiên bản file |
| Thanh trạng thái | Số mục, mục đã chọn và dung lượng, dung lượng trống | Git và thông tin editor |
| Khung dưới | Activity log, Changes, Clipboard, Notifications, Properties | Terminal, Agents |
| Xem code | Không có nút AI | Nút AI |
| Lần mở đầu | Không popup. Tour vẫn mở được từ Settings → Chung | Như cột bên trái |
| Phím tắt của phần bị ẩn | Không chạy | Chạy |

Chỉ báo Vim đã là tùy chọn riêng: chỉ hiện khi người dùng bật chế độ Vim, nên giữ nguyên.

## 3. Quyết định kỹ thuật

- **Một cờ duy nhất:**
  - Thêm `advancedFeatures` vào `lib/ui-state.ts`, theo mẫu của `coloredFileIcons`: các hàm load/save và một sự kiện khi đổi.
  - Thêm hook `useAdvancedFeatures()`. Mọi chỗ ẩn/hiện đọc cùng cờ này, không tự đọc `localStorage`.
- **Ẩn nghĩa là không render và không đăng ký phím tắt.**
  - Code, dữ liệu và cấu hình AI giữ nguyên.
  - Việc chạy nền (lập chỉ mục, phiên bản file) không đổi.
- **Tắt công tắc khi khung AI, Agents hay Terminal đang mở:** đóng khung đó ngay, không cần khởi động lại.
- **Nơi khác yêu cầu mở chat** (sự kiện `xplorer-ai-chat-request`) bị bỏ qua khi công tắc tắt.
- **Sidebar lưu riêng** trong `sidebarSections`, không gắn với công tắc. Gộp Quick Access và Yêu thích chỉ ở phần hiển thị:
  - Quick Access là thư mục hệ thống cố định.
  - Yêu thích là bookmark lưu ở Rust (`TauriAPI.getBookmarks`).
  - Hai nguồn dữ liệu này giữ nguyên.
- **Gom tab Settings:**
  - Tab mới render lại component của tab cũ, không viết lại nội dung.
  - Mã tab cũ (ví dụ `accessibility`, `file-associations`) được chuyển sang tab mới, để chỗ nào đang mở thẳng tab cũ vẫn chạy.
  - Tab nâng cao mở khi công tắc tắt thì về tab Chung.
- **File gần 1000 dòng:**
  - `HomePage.tsx` có 892 dòng. Tách khối chat AI ra `HomeAgentChat.tsx` thay vì sửa tại chỗ.
  - `MainLayout.tsx` có 760 dòng. Không viết thêm vào file này.
- **i18n:** key mới có ở cả 4 ngôn ngữ.

## 4. Các bước

| # | Việc | Người làm | Cần xong trước |
|---|---|---|---|
| S1 | **Công tắc và phần nâng cao.**<br>• Cờ, hook, công tắc trong Settings → Chung.<br>• Ẩn theo cờ ở menu "…" (gom Chia khung thành một mục), khung phải, khung dưới, xem code, thanh trạng thái, phím tắt.<br>• Bỏ cảnh báo Beta và tour tự chạy.<br>• Kiểm `AIResultRow` trong `SearchResultItem.tsx` có hiện khi chưa cấu hình AI không; nếu có thì ẩn theo cờ. | Claude | — (**xong**, xem phần 9) |
| S2 | **Home gọn:** tách khối chat AI ra component, chỉ hiện khi bật công tắc; bỏ lời chào | Antigravity | S1 (**xong**, `7e3f249`) |
| S3 | **Sidebar:** gộp Vị trí; Gần đây, Bộ sưu tập, Cây thư mục thành tùy chọn, mặc định ẩn; thêm mục "Hiện trong sidebar" ở Settings → Trình duyệt file | Antigravity | S1 (**xong**, `4cb05a2`) |
| S4 | **Settings:** gom còn 5 tab; ẩn 6 tab nâng cao khi công tắc tắt | Claude | S1, S3 (**xong**, xem phần 10) |
| S5 | **Kiểm:** xem trên Mac ở cả hai trạng thái công tắc, đối chiếu danh sách chức năng, chạy test | Claude và người dùng | S1–S4 |

S2 và S3 không sửa chung file nên chạy song song được, cách làm giống U3/U4. Mục "Hiện trong sidebar" chuyển từ S4 sang S3, để S3 làm trọn và kiểm được ngay:

- Mỗi bước có worktree và nhánh riêng (`feature/ui-simple-s2`, `-s3`).
- Bản giao việc ghi rõ file được sửa.
- Claude chạy `tsc`, `vitest`, `eslint` và review.

Nhánh chính của plan này: `feature/ui-simple`, tách từ `feature/ui-neutral-u5`, hoặc từ `claude/ui-neutral` nếu U5 đã được merge.

## 5. Điều kiện hoàn thành

- **Lập danh sách đối chiếu trước khi sửa:**
  - Liệt kê mọi mục menu "…", tab Settings, tab khung dưới và phím tắt.
  - Mỗi mục ghi "mặc định" hoặc "nâng cao".
  - Sau khi sửa, kiểm từng mục ở cả hai trạng thái công tắc.
- **Mở lần đầu với dữ liệu trống:**
  - Không có popup.
  - Home chỉ có Vị trí và Gần đây.
  - Sidebar có 2 phần.
  - Menu "…" có 9 mục.
  - Settings có 5 tab.
- **Bật công tắc:**
  - Mọi mục "nâng cao" mở được như trước.
  - Tắt lại thì ẩn ngay, không cần khởi động lại.
- **Không còn dấu vết AI khi công tắc tắt:** không còn nút, gợi ý hay khung tự mở. Kiểm bằng cách bấm qua từng màn hình, rồi grep chỗ render `AgentService` và `xplorer-ai-chat-request`.
- **`tsc`, `eslint` và test liên quan đạt.**
  - Có test mới cho cờ và cho từng chỗ ẩn/hiện.
  - Test cũ cho rằng các mục này luôn hiện thì bật cờ trong test.

## 6. Người dùng đã chọn (22/12/2026)

1. **Người đang dùng app, gồm cả người dùng, cũng về mặc định tắt.** Muốn dùng AI thì bật lại một lần.
2. **Phím tắt của phần bị ẩn không chạy khi công tắc tắt,** để không có khung nào bất ngờ bật lên.
3. **Giữ trang Home bản gọn,** không mở thẳng vào thư mục người dùng như Finder. Lý do: Home là nơi thấy file gần đây sau khi bỏ phần Gần đây khỏi sidebar.

## 7. Rủi ro

- Nhiều chỗ đọc cùng một cờ. Sót một chỗ thì tính năng lộ ra khi tắt hoặc mất khi bật. Danh sách đối chiếu ở phần 5 để bắt lỗi này.
- Thêm nhiều file của Xplorer gốc bị sửa, nên gộp bản mới từ upstream sẽ khó hơn.
- Người đã quen chỗ cũ (Quick Access tách khỏi Yêu thích, 14 tab) phải tìm lại.

## 8. Thứ tự đề xuất

U5 (xem trên Mac, pull request) → S1–S5 → đợt 3 của Phase 3.

- **3.4b** (API coverage, Rust) không đụng giao diện nên làm song song được.
- **3.8** (giao diện coverage) nên làm sau S4, để đặt đúng chỗ trong giao diện mới.

## 9. Ghi chú sau khi làm S1

**Đã làm:**

- Cờ `advancedFeatures` trong `lib/ui-state.ts` và hook `useAdvancedFeatures()` trong `hooks/use-advanced-features.ts`. Công tắc nằm ở Settings → Chung → Nâng cao.
- `useAdvancedPanelGuard` (gọi trong `pages/xplorer.tsx`) đóng khung phải hoặc khung dưới đang ở tab nâng cao: tab lưu từ lần trước, tab đang mở lúc tắt công tắc, hay tab mở từ chỗ bị sót.
- **Ẩn khi công tắc tắt:**
  - **Menu "…":** Chat mới, Agents, Hiệu năng, Extension, Marketplace, panel của extension. Xem trước và Tìm trong nội dung hiện thẳng, không nằm trong nhóm. Chia phải và Chia dưới gom vào mục "Chia khung".
  - **Khung dưới:** tab Terminal, Agents, tab của extension.
  - **Sidebar:** tab của extension.
  - **Thanh trạng thái:** git, vị trí con trỏ, mã hóa, kiểu xuống dòng. App cũng không tra git và không đọc file để đoán mã hóa.
  - **Xem code:** nút AI.
  - **Tìm kiếm:** nút chuyển Local/AI và nút "Try AI search". Kết quả AI (`AIResultRow`) chỉ hiện ở chế độ AI, nên cũng không còn hiện.
  - **Menu chuột phải:** Mở trong Terminal (thư mục, file, chỗ trống) và Mới ▸ Chat.
  - **Menu file trong "…":** Mở trong Terminal.
  - **Command palette:** lệnh Bật/tắt Terminal.
- **Phím tắt không chạy khi tắt:** Cmd+K (Agent Launcher), Cmd+Shift+A (Agent Workspace), phím mở Terminal, và sự kiện `xplorer-ai-chat-request` (mở chat từ chỗ khác).
- **Lần mở đầu:**
  - Cảnh báo Beta chỉ mở khi người dùng bấm "Hiện lại" trong Settings.
  - Tour không tự chạy; vẫn mở được bằng nút trong Settings.
- "Reset All" trong Settings tắt cả công tắc này.
- **Bỏ Sao chép, Cắt, Dán, Xóa khỏi menu "…"** (người dùng chọn ngày 22/12). Các thao tác này vẫn có ở menu chuột phải, phím tắt và command palette. Bỏ luôn hàm xóa riêng của menu này trong `use-xplorer-actions.ts` và các props chỉ dùng để truyền nó.
- **Kiểm:**
  - `tsc` đạt.
  - `eslint .` không có lỗi. 44 cảnh báo đều ở file không sửa.
  - 527 test trong 22 file liên quan đạt.
  - Test mới: `use-advanced-features`, `BetaWarningDialog`, `context-menu-factory-advanced`, thêm vào `ui-state`, `settings`, `TopBar`, `BottomPanel`, `StatusBar`, `OperationBar`, `SearchResultsPanel`, `use-command-palette-commands`.

**Phát hiện thêm, chưa xử lý:**

- **Menu "…" dài hơn đã đếm ở phần 1.** Khi đang ở một thư mục, khung đang chọn thêm thao tác file vào đầu menu (từ `OperationBar.tsx`). Sau khi bỏ 4 mục ở trên, còn 7: Thư mục mới, File mới, Nén, Giải nén, Sao chép đường dẫn, Bản đồ dung lượng, Thuộc tính. Menu vì vậy có khoảng 16 mục khi đang ở thư mục, không phải 9.
- **Mở file `.chat` đã có** vẫn vào màn hình chat. Để nguyên, vì người dùng chủ động mở file đó.

## 10. Ghi chú sau khi làm S4

**Tab cũ nằm ở đâu:**

| Tab cũ | Chỗ mới | Khi nào thấy |
|---|---|---|
| Chung | Chung | Luôn |
| Trình duyệt file | Trình duyệt file | Luôn |
| Mở bằng | Cuối tab Trình duyệt file | Luôn |
| Lập chỉ mục | Tìm kiếm (đổi tên) | Luôn |
| Phím tắt | Phím tắt | Luôn |
| Trợ năng | Mục "Trợ năng" trong Chung | Luôn |
| Sao lưu | Mục "Sao lưu và khôi phục" trong Chung | Luôn |
| Giới thiệu | Giới thiệu | Luôn |
| Menu chuột phải, AI Agent, Quyền, Marketplace, Lịch sử thao tác, Phiên bản file | Nhóm "Nâng cao" dưới 5 tab chính | Khi bật công tắc |

**Đã làm thêm:**

- Danh sách phím tắt (Settings và hộp thoại phím tắt) không ghi "Mở Terminal" và "Tìm bằng AI" khi công tắc tắt. Phím "Tìm bằng AI" cũng không chạy.
- Bỏ tiêu đề "Tích hợp hệ thống" trống trên macOS, vì phần này chỉ có trên Windows.
- Trợ năng dùng bản dịch có sẵn thay cho chữ tiếng Anh viết cứng.
- Mỗi tab mở từ đầu trang, không giữ vị trí cuộn của tab trước.

**Khác với plan:** không chuyển mã tab cũ sang tab mới, vì không chỗ nào trong app mở thẳng tới một tab.

**Sửa trước S4, tìm thấy khi xem trên Mac:**

- Mở Settings bằng phím tắt, command palette hay thanh đường dẫn từng ra thư mục trống (`674f05c`).
- Ô Ngôn ngữ trống khi máy dùng `en-US` (`674f05c`).
- Cỡ chữ và ba tùy chọn trợ năng chỉ được áp dụng khi vào Settings. Medium giờ là 16px (`0e40045`).

**Còn lại cho S5:** người dùng xem menu "…" và các mục nâng cao trong app thật.
