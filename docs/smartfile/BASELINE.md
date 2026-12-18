# BASELINE — SmartFile (fork của Xplorer)

Ngày audit: 2026-12-18. Phạm vi: chỉ đọc mã nguồn, không sửa code, không cài dependency.

## Repository

| Mục | Giá trị (đã xác minh) |
|---|---|
| Upstream | https://github.com/kimlimjustin/xplorer |
| Branch | `next` (cũng là `origin/HEAD`) |
| Commit baseline | `f59e6202c12e26c64c0fea06f3ee73df79aad889` |
| Ngày commit | 2026-04-25T22:06:38+08:00 |
| Mô tả commit | `fix(ai-chat): make AI agentic, fix batch card overlay, show agent output` |
| `git describe` | `v1.0.0-alpha.1-81-gf59e6202` |
| Số commit trong lịch sử | 1330 |
| Phiên bản crate Rust | `xplorer 0.99.1` (`apps/src-tauri/Cargo.toml`) |
| Giấy phép | AGPL-3.0: file `LICENSE` ("GNU AFFERO GENERAL PUBLIC LICENSE Version 3", Copyright (C) 2026 Justin Maximillian Kimlim); `Cargo.toml` cũng ghi `license = "AGPL-3.0"` |
| Toolchain Rust | `rust-toolchain.toml`: channel `1.91.1`, cùng clippy và rustfmt |
| Package manager | pnpm (repo bắt buộc: "NEVER use npm") |

Lưu ý: commit mới nhất trên `next` là từ tháng 4/2026, tức đã khoảng 8 tháng không có commit mới. Có thể coi upstream gần như đứng yên. Đó là lợi thế cho một fork cá nhân, vì gần như không phải merge thêm từ upstream.

## Cấu trúc tổng quát

- `apps/client/`: frontend React 18 + TypeScript + Vite + Tailwind
- `apps/src-tauri/`: backend Rust (Tauri 2.x), khoảng 55.700 dòng `.rs`, trong đó `src/search/` khoảng 15.000 dòng
- `apps/web/`: marketplace Next.js (Prisma, Stripe). **Không liên quan tới SmartFile.**
- `packages/sdk/`: lớp service bọc `invoke()` (`@xplorer/sdk`)
- `packages/extension-sdk/`, `packages/extensions/`: hệ thống extension
- Repo đã có sẵn `CLAUDE.md` của upstream ở root (quy tắc code, alias, lệnh). Khi đưa guide SmartFile vào, **đừng ghi đè** file này. Hãy đặt guide thành `SMARTFILE_PLAN.md`, rồi thêm vào cuối `CLAUDE.md` vài dòng trỏ tới nó.

## Lệnh build/test (lấy từ `package.json` và `CLAUDE.md` của upstream)

```bash
pnpm install
pnpm run frontend:dev & pnpm run tauri:dev   # nên chạy riêng thay cho `pnpm run dev`,
                                              # vì `dev` còn khởi động marketplace (apps/web)
pnpm run build                                # frontend:build && tauri:build
npx vitest run                                # unit test frontend
cd apps/src-tauri && cargo test               # test Rust
pnpm run lint
npx tsc --noEmit
```

## Kết quả build/test

**Chưa chạy.** Lý do:
- Môi trường audit là Linux trong cloud, không có `webkit2gtk-4.1`/GTK. Crate `xplorer` phụ thuộc Tauri nên `cargo test` không compile được nếu chưa cài system deps.
- Theo Prompt 1: không cài dependency.

Cần chạy trên Mac và điền vào bảng dưới:

| Lệnh | Kết quả | Thời gian | Ghi chú |
|---|---|---|---|
| `pnpm install` | | | |
| `pnpm run tauri:dev` (app mở được?) | | | |
| `cd apps/src-tauri && cargo test --lib search::` | | | |
| `cd apps/src-tauri && cargo test` | | | |
| `npx vitest run` | | | |
| `npx tsc --noEmit` | | | |
| `pnpm run lint` | | | |

## Benchmark có sẵn

`apps/src-tauri/benches/` có `perf_baseline.rs` và `performance_tests.rs`, nhưng **chưa được kết nối**: `criterion` không có trong `[dev-dependencies]` và `Cargo.toml` không có mục `[[bench]]` nào. Ngoài ra không có benchmark nào cho search/index.
