# Hướng dẫn cấu hình Supabase, Migration SQL & Bảo mật (GĐ 2, 3 & 3.5)

Tài liệu này hướng dẫn cấu hình Supabase, áp dụng đúng thứ tự migration, kiểm tra sau khi áp dụng và phương án phục hồi (rollback) an toàn cho **学び (Manabi)**.

---

## 1. Thứ tự Migration SQL & Trạng thái xác minh

**Nguyên tắc bắt buộc:** Không sửa trực tiếp các file migration đã triển khai. Mọi thay đổi schema/quyền phải đi qua migration mới theo timestamp.

| Thứ tự | Tệp Migration | Nội dung chính | Local PGlite (PG 16) | Supabase Production |
| :---: | :--- | :--- | :---: | :---: |
| **1** | [`20261207000001_phase2_auth_and_rls.sql`](./migrations/20261207000001_phase2_auth_and_rls.sql) | Tạo 6 bảng (`user_roles`, `user_profiles`, `user_vocab_states`, `user_completed_batches`, `user_study_days`, `sync_applied_events`), `sync_revision_seq`, trigger `on_auth_user_created` / `bump_row_revision`, bật RLS theo `auth.uid()`. | **VERIFIED** | Đã báo cáo tồn tại *(chủ dự án đối chiếu lại trước khi chạy tiếp)* |
| **2** | [`20261220000001_sync_progress.sql`](./migrations/20261220000001_sync_progress.sql) | Tạo hàm RPC `public.sync_progress(uuid, jsonb, bigint)` (bản đầu dùng `SECURITY INVOKER`). | **VERIFIED** | Đã báo cáo tồn tại *(chủ dự án kiểm tra lại bằng truy vấn mục 3)* |
| **3** | [`20261226000001_phase3_5_security_integrity_and_stable_ids.sql`](./migrations/20261226000001_phase3_5_security_integrity_and_stable_ids.sql) | Tạo `study_integrity_config` & `content_batch_id_map` (190 mã chặng ổn định), chuyển đổi idempotent `user_completed_batches` (kèm bảng backup rollback), bổ sung cột xác minh ngày học trên `user_study_days`, **thu hồi toàn bộ `INSERT/UPDATE/DELETE` trực tiếp từ `authenticated`/`anon`**, nâng cấp `sync_progress` sang `SECURITY DEFINER` kiểm tra ngày học tương lai/múi giờ/48h, thêm RPC `update_user_profile` và `set_leaderboard_opt_in`. | **VERIFIED** *(chạy 2 lần idempotent, PASS 100%)* | **CHƯA CHẠY PRODUCTION** *(chờ chủ dự án duyệt)* |

---

## 2. Hướng dẫn áp dụng Migration mới lên Supabase

> **Quan trọng:** Không chạy lại migration 1 hoặc 2 chỉ vì tài liệu thay đổi. Trước khi chạy migration 3 trên production, luôn tạo bản sao lưu (Dashboard → Database → Backups) và kiểm tra bảng/hàm đang có bằng truy vấn ở Mục 3.

1. Mở **Supabase Dashboard → SQL Editor → New query**.
2. Kiểm tra xem migration 1 và 2 đã tồn tại chưa (bằng truy vấn Mục 3).
   - Nếu dự án mới tinh chưa có bảng nào: chạy lần lượt tệp **1 → 2 → 3**.
   - Nếu dự án đã có sẵn bảng GĐ 2 và hàm `sync_progress` GĐ 3: **chỉ cần chạy tệp 3** (`20261226000001_phase3_5_security_integrity_and_stable_ids.sql`).
3. Sau khi chạy xong, chạy ngay các truy vấn ở Mục 3 để xác minh quyền, RLS và dữ liệu.

---

## 3. Truy vấn kiểm tra sau Migration (Verification Queries)

Chạy trong **Supabase SQL Editor**:

```sql
-- 3.1 Kiểm tra các bảng, RLS và FORCE RLS
select schemaname, tablename, rowsecurity, forcerowsecurity
from pg_tables
join pg_class on pg_class.relname = pg_tables.tablename
where schemaname = 'public'
  and tablename in (
      'user_profiles', 'user_roles', 'user_vocab_states',
      'user_completed_batches', 'user_study_days', 'sync_applied_events',
      'study_integrity_config', 'content_batch_id_map',
      'user_completed_batches_migration_backup'
  )
order by tablename;

-- 3.2 Xác nhận authenticated KHÔNG còn quyền INSERT/UPDATE/DELETE trực tiếp trên 5 bảng tiến độ
select table_name, grantee, privilege_type
from information_schema.role_table_grants
where table_schema = 'public'
  and grantee in ('anon', 'authenticated')
  and table_name in (
      'user_profiles', 'user_vocab_states', 'user_completed_batches',
      'user_study_days', 'sync_applied_events', 'user_roles'
  )
order by table_name, grantee, privilege_type;
-- Kỳ vọng: anon = 0 dòng; authenticated chỉ có SELECT!

-- 3.3 Xác nhận các RPC đã ở chế độ SECURITY DEFINER + search_path = ''
select proname, prosecdef as is_security_definer, proconfig
from pg_proc
where pronamespace = 'public'::regnamespace
  and proname in ('sync_progress', 'update_user_profile', 'set_leaderboard_opt_in', 'is_admin')
order by proname;

-- 3.4 Kiểm tra số lượng ánh xạ mã chặng ổn định (kỳ vọng >= 190) và cấu hình tập trung
select count(*) as total_batch_mappings from public.content_batch_id_map;
select * from public.study_integrity_config;

-- 3.5 Kiểm tra còn bản ghi legacy nào chưa được chuyển đổi hay không (kỳ vọng = 0)
select count(*) as remaining_legacy_batches
from public.user_completed_batches b
join public.content_batch_id_map m on m.legacy_key = b.batch_key;
```

---

## 4. Phương án Rollback an toàn (KHÔNG reset database, KHÔNG xóa dữ liệu học viên)

Nếu sau khi áp dụng Migration 3 phát hiện sự cố cần quay về hành vi trước đó:

1. **Khôi phục `user_completed_batches` về khóa legacy (nếu cần tương thích client cũ không đọc `batch-*`):**
   ```sql
   begin;
   insert into public.user_completed_batches (user_id, batch_key, best_pct, total, last_played_at)
   select user_id, legacy_batch_key, best_pct, total, last_played_at
   from public.user_completed_batches_migration_backup
   on conflict (user_id, batch_key) do update set
       best_pct = greatest(user_completed_batches.best_pct, excluded.best_pct),
       last_played_at = greatest(user_completed_batches.last_played_at, excluded.last_played_at);
   commit;
   ```
2. **Giữ nguyên toàn bộ dữ liệu học viên** (`user_vocab_states`, `user_study_days`, `user_completed_batches`, `sync_applied_events`). Không chạy `DROP TABLE` trên bảng tiến độ.
3. Nếu chỉ lỗi ở hàm `sync_progress`, có thể tạm triển khai bản sửa nóng (migration bổ sung `20261226000002_hotfix_*.sql`) để điều chỉnh logic RPC mà vẫn giữ nguyên lớp khóa quyền bảng.

---

## 5. Cấu hình Google OAuth & Biến môi trường

> **Quy tắc bảo mật bắt buộc:** Không bao giờ đưa `Client Secret` của Google hay khóa `service_role` / `sb_secret_...` của Supabase vào `.env`, mã nguồn hoặc GitHub Actions Variables. Bộ kiểm tra trong `src/config.ts` tự chặn khởi tạo nếu phát hiện khóa bí mật trên trình duyệt.

### 5.1 Google Cloud Console (Web Application OAuth Client)
- **Authorized JavaScript origins**:
  - `https://dphuocc08.github.io` (hoặc domain riêng nếu dùng custom domain)
  - `http://localhost:5173`
  - `http://127.0.0.1:4173`
- **Authorized redirect URIs**:
  - `https://<project-ref>.supabase.co/auth/v1/callback`

### 5.2 Supabase Dashboard → Authentication → URL Configuration
- **Site URL**: trùng với địa chỉ triển khai thật trên GitHub Pages (mặc định theo repo hiện tại là `https://dphuocc08.github.io/Vocabulary-mimikra-oberuN3/`, hoặc `https://dphuocc08.github.io/Manabi-/` nếu đổi tên repo / custom domain nếu có).
- **Redirect URLs**: thêm URL production chính thức + wildcard `/**` cùng `http://localhost:5173/**`, `http://127.0.0.1:4173/**`.

### 5.3 Biến môi trường Local & GitHub Actions Variables
- Local (`.env.local` — nằm trong `.gitignore`):
  ```dotenv
  VITE_SUPABASE_URL=https://<project-ref>.supabase.co
  VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
  # Tuỳ chọn ghi đè base path (ví dụ "/" với custom domain hoặc "/Manabi-/")
  # VITE_BASE_PATH=/
  ```
- GitHub Repository → **Settings → Secrets and variables → Actions → Variables**:
  - `VITE_SUPABASE_URL`
  - `VITE_SUPABASE_PUBLISHABLE_KEY`
  - `VITE_BASE_PATH` *(tuỳ chọn: để trống sẽ tự suy ra `/${github.event.repository.name}/`, đặt `/` nếu gắn custom domain)*.

---

## 6. Cấp quyền Admin từ phía máy chủ (chuẩn bị cho Giai đoạn 5)

```sql
insert into public.user_roles (user_id, role, granted_by)
select id, 'admin', 'owner-sql-editor'
from auth.users
where email = 'email-chu-du-an@gmail.com'
on conflict (user_id) do update set role = excluded.role;
```
