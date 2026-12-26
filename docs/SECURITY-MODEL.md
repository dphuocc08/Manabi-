# Mô hình Bảo mật & Phân quyền Dữ liệu (SECURITY-MODEL)

Tài liệu mô tả ma trận quyền truy cập, lớp phòng thủ RLS + RPC và các giới hạn hiện tại của **学び (Manabi)** sau Giai đoạn 3.5.

---

## 1. Nguyên tắc cốt lõi

1. **Frontend không bao giờ chứa khóa bí mật**: Chỉ dùng `VITE_SUPABASE_URL` và `VITE_SUPABASE_PUBLISHABLE_KEY` (`anon`/`sb_publishable_*`). [`src/config.ts`](../src/config.ts) chủ động từ chối khởi tạo nếu phát hiện `sb_secret_*` hoặc JWT mang vai trò `service_role` / `supabase_admin`.
2. **Default-deny với mọi bảng tiến độ**: `FORCE ROW LEVEL SECURITY` bật trên toàn bộ bảng `public.*`, mọi quyền `INSERT / UPDATE / DELETE` trực tiếp từ vai trò `anon` và `authenticated` đều bị thu hồi ở tầng `GRANT` lẫn tầng RLS policy.
3. **Ghi dữ liệu duy nhất qua RPC có phạm vi hẹp**: Client chỉ gọi 3 RPC `SECURITY DEFINER` (`sync_progress`, `update_user_profile`, `set_leaderboard_opt_in`) đều đặt `SET search_path = ''`, xác thực bắt buộc `auth.uid()` và không tin `user_id` do client truyền lên.

---

## 2. Ma trận quyền truy cập (sau Migration `20261226000001`)

| Đối tượng (Bảng / RPC) | `anon` (Khách) | `authenticated` (Học viên) | `admin` / Server (`SQL Editor` / `service_role`) |
| :--- | :--- | :--- | :--- |
| `public.user_profiles` | Không quyền | `SELECT` dòng của chính mình (`auth.uid() = user_id`). **Không** `INSERT/UPDATE/DELETE` trực tiếp. | Toàn quyền |
| `public.user_vocab_states` | Không quyền | `SELECT` dòng của chính mình. **Không** ghi trực tiếp. | Toàn quyền |
| `public.user_completed_batches` | Không quyền | `SELECT` dòng của chính mình. **Không** ghi trực tiếp. | Toàn quyền |
| `public.user_study_days` | Không quyền | `SELECT` dòng của chính mình. **Không** ghi trực tiếp. | Toàn quyền |
| `public.sync_applied_events` | Không quyền | `SELECT` dòng của chính mình. **Không** ghi trực tiếp. | Toàn quyền |
| `public.user_roles` | Không quyền | `SELECT` dòng của chính mình. **Không** tự nâng quyền. | Cấp/thu hồi vai trò `admin` |
| `public.study_integrity_config` | Không quyền | `SELECT` (chỉ đọc cấu hình quy tắc). | Cập nhật cấu hình |
| `public.content_batch_id_map` | Không quyền | `SELECT` (chỉ đọc ánh xạ mã chặng). | Bổ sung ánh xạ |
| `public.user_completed_batches_migration_backup` | Không quyền | Không quyền | Chỉ dùng cho vận hành/rollback |
| `RPC public.sync_progress` | Bị chặn | `EXECUTE` (bắt buộc `auth.uid() = p_user_id` và mọi `evt.userId = auth.uid()`) | Thực thi |
| `RPC public.update_user_profile` | Bị chặn | `EXECUTE` (chỉ sửa `display_name`, `nickname`, `daily_goal` của chính mình) | Thực thi |
| `RPC public.set_leaderboard_opt_in` | Bị chặn | `EXECUTE` (server tự gán `leaderboard_opted_in_at = now()` hoặc `null`) | Thực thi |
| `RPC public.is_admin()` | Bị chặn | `EXECUTE` (trả `true/false` cho chính `auth.uid()`) | Thực thi |

---

## 3. Phân loại trường dữ liệu trong `user_profiles`

- **Người dùng được phép sửa (qua `update_user_profile`)**: `display_name` (≤ 80 ký tự), `nickname` (2–32 ký tự hoặc rỗng), `daily_goal` (`10 | 20 | 30 | 50`).
- **Server quản lý độc quyền**: `user_id`, `created_at`, `updated_at`, `revision`, `leaderboard_opted_in_at`.
- **Trạng thái tham gia thi đua (`leaderboard_opt_in`)**: chỉ thay đổi qua `set_leaderboard_opt_in(boolean, text)` để server tự chốt thời điểm `leaderboard_opted_in_at` theo đồng hồ UTC của server (chống lùi ngày tham gia).

---

## 4. Xác minh ngày học & Giới hạn trung thực của kiến trúc Offline-First

Cấu hình tập trung trong `public.study_integrity_config`:
- Múi giờ chuẩn quy tắc xếp hạng tương lai: `Asia/Ho_Chi_Minh`.
- Ngưỡng tối thiểu mỗi ngày để tính thành tích xếp hạng: `5` lượt học hợp lệ.
- Cửa sổ đồng bộ bù tối đa cho xếp hạng: `48 giờ` sau khi kết thúc ngày học theo `Asia/Ho_Chi_Minh`.
- **Bảo toàn dữ liệu cá nhân**: Học viên offline > 48 giờ vẫn được lưu đầy đủ `study_count` cá nhân; chỉ cờ `leaderboard_eligible` được đánh dấu `false` với lý do `offline_over_48h`.

### Các giới hạn còn tồn tại (cần minh bạch khi sang GĐ 4)
1. **Không có bằng chứng mật mã cho thao tác offline**: Vì học viên làm quiz hoàn toàn trên trình duyệt khi mất mạng (không có máy chủ chấm từng câu hỏi theo thời gian thực), server chỉ có thể xác minh *tính hợp lý* (chặn ngày tương lai theo đồng hồ server, chặn múi giờ phi lý, chặn `delta <= 0` hoặc quá lớn, chống ghi trùng bằng `event_id`, giới hạn cửa sổ 48h và thời điểm opt-in). Nếu người dùng cố tình gửi các sự kiện giả trong giới hạn hợp lệ của ngày hiện tại, client-side offline architecture không thể ngăn 100% ở mức mật mã.
2. **Thiết bị dùng chung (Shared Browser)**: Khi người A đăng xuất, token phiên đăng nhập (`mimi_supabase_auth`) bị xóa ngay nên người B không thể gọi API với tư cách A; tuy nhiên bản cache tiến độ cục bộ (`mimi_u:<userId>:*`) vẫn được giữ trong `localStorage` để không mất dữ liệu chưa đồng bộ. Trên máy công cộng, người học nên dùng chế độ Ẩn danh hoặc xóa dữ liệu trình duyệt sau khi thấy trạng thái `✓ Đã đồng bộ`.
3. **Giới hạn mô phỏng của PGlite trong bộ test tự động**: PGlite kiểm thử thật PostgreSQL 16 (RLS, `FORCE RLS`, `GRANT/REVOKE`, `SECURITY DEFINER`, trigger, constraint), nhưng mô phỏng JWT của Supabase GoTrue bằng `SET LOCAL ROLE` + `set_config('request.jwt.claim.sub', ...)`. Vì vậy cần xác minh lại 1 lượt trên dự án Supabase thật sau khi áp dụng migration (Mục 3 của [`supabase/README.md`](../supabase/README.md)).
