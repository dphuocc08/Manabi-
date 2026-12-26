# Báo cáo Tổng hợp Triển khai Giai đoạn 3 & 3.5 (PHASE-3-3.5-REPORT)

- **Ngày báo cáo:** 2026-12-26
- **Repository:** `origin = https://github.com/dphuocc08/Vocabulary-mimikra-oberuN3.git`
- **Branch / Base commit:** `main` (từ `cc09572`)
- **Trạng thái 3 tầng theo Definition of Done:**
  1. **LOCAL IMPLEMENTATION COMPLETED:** **DONE**
  2. **PRODUCTION VERIFIED:** **NOT RUN** *(chưa đẩy code, chưa triển khai Pages, chưa chạy migration 3.5 lên Supabase production theo nguyên tắc chờ phê duyệt)*
  3. **PILOT 10 USERS ACCEPTED:** **NOT RUN** *(chờ hoàn tất bước Production Verified và chạy checklist [`docs/PILOT-10-USERS.md`](./PILOT-10-USERS.md))*

---

## 1. Tóm tắt kết quả theo 5 Checkpoint

### CHECKPOINT 1 — Audit & Baseline (`DONE`)
- **Hiện trạng baseline trước khi chỉnh sửa:**
  - `npm run typecheck`: PASS.
  - `node tests/verify-phase2.mts`: PASS (19/19).
  - `node tests/verify-phase1.mts`: **FAIL** do `dist/` cũ build theo `/Manabi-/` lệch với `/Vocabulary-mimikra-oberuN3/` hardcode ở 6 nơi.
  - `npm run test:offline` & `npm run test:phase2:browser`: **FAIL** do 2 nguyên nhân: `dist/` lệch base path và bộ test E2E kiểm tra `#header-streak-count === "2 ngày"` trên fixture cố định ngày 2026-12-06/07 (đến 2026-12-26 streak hiện tại đúng nghiệp vụ phải là `0 ngày`, còn kỷ lục `#streak-best` là `2 ngày`).
  - Lỗ hổng bảo mật DB đã xác nhận: `sync_progress` dùng `SECURITY INVOKER`; `authenticated` có quyền `INSERT/UPDATE/DELETE` trực tiếp trên 5 bảng (`user_profiles`, `user_study_days`, `user_vocab_states`, `user_completed_batches`, `sync_applied_events`), có thể sửa trực tiếp `leaderboard_opted_in_at` hoặc chèn ngày học giả; `batchKey` ghép theo tên hiển thị `<unitId>::<part>`.

### CHECKPOINT 2 — Base Path, Build & Deployment (`DONE`)
- Tạo nguồn cấu hình thống nhất [`src/base-path.ts`](../src/base-path.ts) (`normalizeBasePath`, `resolveBasePath`, `getProductionBasePath`), mặc định `/` khi dev local, tự nhận `GITHUB_REPOSITORY` trên CI, mặc định `Vocabulary-mimikra-oberuN3` ở local production build và hỗ trợ override `VITE_BASE_PATH` (`/` cho custom domain hoặc `/Manabi-/` nếu đổi tên repo).
- Cập nhật [`vite.config.ts`](../vite.config.ts), [`src/config.ts`](../src/config.ts), [`.github/workflows/deploy-pages.yml`](../.github/workflows/deploy-pages.yml) (tự dùng `vars.VITE_BASE_PATH || format('/{0}/', github.event.repository.name)` + chạy `npm test` trước deploy) và toàn bộ bộ test không còn hardcode tên repo.
- Build kiểm chứng thật thành công ở cả root `/`, subpath `/Manabi-/` và subpath repo hiện tại `/Vocabulary-mimikra-oberuN3/`.

### CHECKPOINT 3 — Đồng bộ, UI Trạng thái & Bảo vệ Offline (`DONE`)
- Nâng cấp [`src/sync/controller.ts`](../src/sync/controller.ts) & [`src/sync/progress.ts`](../src/sync/progress.ts):
  - Phân loại lỗi rõ ràng (`offline`, `auth`, `validation`, `config`, `network`).
  - Lỗi mạng dùng exponential backoff có trần (`2s → 4s → 8s → 16s → 32s`, tối đa 5 lần tự động, trần 60s).
  - Lỗi hết phiên chuyển ngay sang trạng thái `reauth` (không retry vô hạn); lỗi validation dừng retry tự động và bảo toàn dữ liệu cục bộ.
  - Chỉ đánh dấu `synced` khi `countUserOutboxEvents(uid) === 0`; đọc lại `since` mới nhất mỗi vòng lặp và đồng bộ đa tab qua `navigator.locks` + `BroadcastChannel` + `storage` event.
- Bổ sung đủ 6 trạng thái gọn trên UI ([`src/types.ts`](../src/types.ts), [`src/auth/auth-manager.ts`](../src/auth/auth-manager.ts), [`src/auth/auth-ui.ts`](../src/auth/auth-ui.ts), [`src/styles/main.css`](../src/styles/main.css)): `Đã đồng bộ`, `Đang đồng bộ`, `Đang offline`, `Chờ đồng bộ`, `Đăng nhập lại`, `Thử lại`.
- Nâng cấp bảo vệ offline: IndexedDB v2 không phá hủy dữ liệu cũ + xử lý `onversionchange`/`onabort` ([`src/sync/outbox.ts`](../src/sync/outbox.ts)), Service Worker tách riêng cache học liệu bền vững `mimi-jlpt-data-v1` không bị xóa khi cập nhật SW ([`vite.config.ts`](../vite.config.ts)), thêm `STORAGE_SCHEMA_VERSION = 2` đọc an toàn không ghi đè khóa legacy ([`src/storage.ts`](../src/storage.ts)).

### CHECKPOINT 4 — Database, Bảo vệ Dữ liệu & Stable Content IDs (`DONE`)
- Tạo migration mới [`supabase/migrations/20261226000001_phase3_5_security_integrity_and_stable_ids.sql`](../supabase/migrations/20261226000001_phase3_5_security_integrity_and_stable_ids.sql) *(không chỉnh sửa 2 migration cũ)*:
  - Tạo `public.study_integrity_config` (`Asia/Ho_Chi_Minh`, tối thiểu 5 lượt/ngày, đồng bộ bù tối đa 48h cho xếp hạng tương lai).
  - Tạo `public.content_batch_id_map` (190 ánh xạ chặng cũ → `batch-*`), chuyển đổi idempotent `user_completed_batches` kèm bảng sao lưu rollback `user_completed_batches_migration_backup`.
  - Thu hồi toàn bộ `INSERT/UPDATE/DELETE` trực tiếp từ `public, anon, authenticated` trên 5 bảng tiến độ/hồ sơ và gỡ bỏ các policy ghi trực tiếp, giữ `SELECT` theo `auth.uid()` với `FORCE RLS`.
  - Nâng cấp `public.sync_progress` sang `SECURITY DEFINER` (`SET search_path = ''`), kiểm tra `auth.uid()`, chặn ngày học tương lai theo đồng hồ server, chặn múi giờ/số lượt phi lý, giữ 100% tiến độ cá nhân kể cả offline > 48h, đồng thời ghi nhận cờ `leaderboard_eligible` / `ineligible_reason` cho GĐ 4.
  - Bổ sung RPC `public.update_user_profile` (chỉ sửa `display_name`, `nickname`, `daily_goal`) và `public.set_leaderboard_opt_in` (server tự chốt `leaderboard_opted_in_at`).
- Chuẩn hóa ID học liệu ở frontend ([`src/content-ids.ts`](../src/content-ids.ts), [`src/state.ts`](../src/state.ts), [`src/storage.ts`](../src/storage.ts), [`src/home-view.ts`](../src/home-view.ts), [`src/quiz-controller.ts`](../src/quiz-controller.ts)):
  - Giữ nguyên 2.240 ID từ vựng (số nguyên dương duy nhất) và 184 ID ngữ pháp (chuỗi duy nhất); chuẩn hóa 64 bài đọc (`reading-<unitId>`) và 190 mã chặng (`batch-*`), hỗ trợ `item.batchId`, đọc tương thích cả khóa cũ lẫn mới, có migration + rollback localStorage an toàn.

### CHECKPOINT 5 — Kiểm thử Regression & Tài liệu Nghiệm thu (`DONE`)
- Hoàn thiện bộ test tự động [`tests/verify-phase3-5.mts`](../tests/verify-phase3-5.mts) bao phủ Nhóm A, B, C, D, E và nối vào `npm test`.
- Chạy thành công toàn bộ build, typecheck, PGlite SQL/RLS/Sync và 2 bộ E2E trên trình duyệt Chrome thật (Mobile + Desktop + Offline).
- Cập nhật tài liệu: [`KE-HOACH-TRIEN-KHAI.md`](../KE-HOACH-TRIEN-KHAI.md), [`supabase/README.md`](../supabase/README.md), [`docs/SYNC-ARCHITECTURE.md`](./SYNC-ARCHITECTURE.md), [`docs/SECURITY-MODEL.md`](./SECURITY-MODEL.md), [`docs/PILOT-10-USERS.md`](./PILOT-10-USERS.md) và báo cáo này.

---

## 2. Kết quả kiểm thử Trước và Sau

| Lệnh kiểm thử | Trước triển khai (Baseline) | Sau triển khai (Local) | Ghi chú |
| :--- | :---: | :---: | :--- |
| `npm run typecheck` | PASS | **PASS** | 0 lỗi TypeScript |
| `npm run build` | *(chưa chạy lại)* | **PASS** | `dist/` sạch theo base path thống nhất |
| `node tests/verify-phase1.mts` | **FAIL** (lệch `dist/` `/Manabi-/`) | **PASS (17/17)** | Tương thích ngược GĐ 0 + SW + build |
| `node tests/verify-phase2.mts` | PASS (19/19) | **PASS (19/19)** | Auth + cô lập tài khoản + PGlite RLS + sync |
| `node tests/verify-phase3-5.mts` | *(mới bổ sung)* | **PASS (23/23)** | Nhóm A, B, C, D, E (gồm PGlite đủ 3 migration) |
| `npm run test:offline` (Chrome thật) | **FAIL** (`#header-streak-count` drift ngày) | **PASS (7/7)** | Tắt server HTTP thật, mở tab mới offline, làm hết quiz N3/N4/N5 |
| `npm run test:phase2:browser` (Chrome thật) | **FAIL** (`#header-streak-count` drift ngày) | **PASS (8/8)** | Mobile 390×844 + Desktop 1280×800, PKCE, nhập Khách, đổi tài khoản |
| Supabase Production & Pilot 10 người | NOT RUN | **NOT RUN** | Chờ chủ dự án duyệt chạy migration & mở pilot |

> **Giới hạn mô phỏng PGlite:** PGlite chạy engine PostgreSQL 16 thật (RLS, `FORCE RLS`, `GRANT/REVOKE`, `SECURITY DEFINER`, trigger, constraint), nhưng mô phỏng JWT Supabase GoTrue qua `SET LOCAL ROLE` + `set_config('request.jwt.claim.sub', ...)`. Cần chạy lại truy vấn xác minh ở [`supabase/README.md`](../supabase/README.md) sau khi áp dụng migration lên Supabase production.

---

## 3. Migration chưa chạy trên Production

- [`supabase/migrations/20261226000001_phase3_5_security_integrity_and_stable_ids.sql`](../supabase/migrations/20261226000001_phase3_5_security_integrity_and_stable_ids.sql) — **CHƯA CHẠY PRODUCTION**.
- Hướng dẫn áp dụng, truy vấn xác minh và SQL rollback đã ghi đầy đủ tại [`supabase/README.md`](../supabase/README.md).

---

## 4. Rủi ro còn tồn tại & Quyết định cần Technical Lead / Chủ dự án xác nhận

1. **Tên repository & URL GitHub Pages chính thức:** Remote hiện là `dphuocc08/Vocabulary-mimikra-oberuN3`. Nếu bạn dự định đổi tên repo thành `Manabi-`, chỉ cần đổi 1 dòng `DEFAULT_REPOSITORY_NAME` trong [`src/base-path.ts`](../src/base-path.ts) (hoặc đặt biến `VITE_BASE_PATH` trên GitHub Actions — workflow mới đã tự suy ra `/${github.event.repository.name}/`), đồng thời cập nhật Google OAuth & Supabase Redirect URLs.
2. **Thứ tự triển khai lên Production:** Khuyến nghị chạy Migration `20261226000001` trên Supabase **trước** hoặc cùng lúc với lần push code frontend mới (hàm `sync_progress` giữ nguyên chữ ký nên client đang mở vẫn hoạt động bình thường).
3. **Giới hạn chống gian lận offline:** Đã ghi nhận trung thực trong [`docs/SECURITY-MODEL.md`](./SECURITY-MODEL.md) — kiến trúc offline-first chỉ xác minh tính hợp lý phía server (ngày tương lai, múi giờ, hạn 48h, opt-in, chống lặp `eventId`), không chứng minh mật mã từng thao tác khi mất mạng.
4. **Cảnh báo kích thước bundle Vite (`502.58 kB`):** Do bundle gộp `@supabase/supabase-js` và ứng dụng trong 1 chunk (`gzip: 141 kB`), có thể tối ưu `manualChunks` ở đợt sau nếu cần, không ảnh hưởng chức năng hiện tại.
