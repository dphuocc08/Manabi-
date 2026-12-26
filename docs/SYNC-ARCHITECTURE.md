# Kiến trúc Đồng bộ & Lưu trữ Offline (SYNC-ARCHITECTURE)

Tài liệu mô tả luồng đồng bộ 2 chiều, cơ chế hàng chờ offline, xử lý lỗi/retry, giải quyết xung đột và phân tách dữ liệu theo tài khoản của ứng dụng **学び (Manabi)** sau Giai đoạn 3 & 3.5.

---

## 1. Mô hình lưu trữ & Phân tách dữ liệu theo tài khoản

| Phạm vi | Nơi lưu | Tiền tố / khóa | Ghi chú |
| :--- | :--- | :--- | :--- |
| **Khách (Guest)** | `localStorage` | Các khóa legacy `mimi_*` | Tương thích ngược 100% với bản trước Vite (GĐ 0). Không tự ghi đè khi chỉ đọc. |
| **Học viên đã đăng nhập** | `localStorage` | `mimi_u:<userId>:*` | Tách biệt hoàn toàn giữa tài khoản A, tài khoản B và Khách (gồm cả quiz đang làm dở và con trỏ `sync_revision`). |
| **Hàng chờ đồng bộ (Outbox)** | `IndexedDB` (`mimi_sync_db`, v2) | Store `outbox` (index `by_user`, `by_event_id`) | Mỗi thao tác mang `eventId` (UUID v4) bất biến trong suốt quá trình retry. Nâng cấp v1 → v2 giữ nguyên toàn bộ bản ghi `outbox`, bổ sung store `sync_meta` và xử lý `onversionchange`. |
| **Phiên đăng nhập Supabase** | `localStorage` | `mimi_supabase_auth` | PKCE flow, tự xóa khi đăng xuất (`signOut` + fallback `scope: "local"` khi offline). |
| **Cache học liệu & App Shell** | Cache Storage (Service Worker) | `mimi-jlpt-build-<hash>` + `mimi-jlpt-data-v1` | Tách riêng cache học liệu (`mimi-jlpt-data-v1`) để không bị xóa khi nâng cấp Service Worker; bỏ qua tuyệt đối mọi request Supabase/OAuth/Authorization. |

---

## 2. Luồng đồng bộ 2 chiều (Outbox + Delta Revision)

```text
Học viên thao tác (Storage.*)
  ├── Ghi ngay vào localStorage (mimi_u:<uid>:*) → học mượt kể cả offline
  └── emitMutation() → Outbox IndexedDB (gắn eventId cố định + localDay/localDate/tzOffsetMinutes)
                          │
                          ▼
             syncNow() trong controller.ts
             (khóa đa tab bằng navigator.locks trên revisionKey(uid))
                          │
                          ▼
             exchangeProgress() đọc lô tối đa 100 sự kiện + con trỏ `since` mới nhất
                          │
                          ▼
             RPC public.sync_progress(p_user_id, p_events, p_since) [SECURITY DEFINER]
              ├── pg_advisory_xact_lock(uid) tuần tự hóa theo tài khoản
              ├── Kiểm tra auth.uid(), ngày học, múi giờ, chặn ngày tương lai
              ├── Ghi event_id vào sync_applied_events ON CONFLICT DO NOTHING (idempotent)
              ├── Áp dụng thay đổi + ánh xạ batchKey cũ -> stable_id
              └── Trả về revision mới nhất + delta thay đổi (revision > p_since)
                          │
                          ▼
             Chỉ sau khi server xác nhận OK:
              ├── ackUserOutboxEvents() xóa đúng các eventId vừa được xác nhận
              ├── Nếu outbox vẫn còn sự kiện hoặc có thao tác mới khi đang gửi → lặp lại trước khi áp snapshot
              ├── Chỉ áp delta khi reply.revision > revision lưu cục bộ (chặn snapshot cũ ghi đè mới)
              └── Chỉ đặt trạng thái "Đã đồng bộ" khi countUserOutboxEvents(uid) === 0
```

### Đồng bộ đa tab (Multi-Tab Safety)
- `navigator.locks.request(revisionKey(uid), ...)` đảm bảo tại một thời điểm chỉ có 1 tab đọc outbox và đẩy con trỏ `sync_revision`.
- `exchangeProgress()` đọc lại `since` mới nhất ở mỗi vòng lặp và đối chiếu `reply.revision > latestStoredRevision` trước khi áp delta.
- `BroadcastChannel("mimi_sync_channel")` + sự kiện `storage` thông báo các tab khác tự làm mới giao diện và trạng thái đồng bộ mà không gửi trùng lô sự kiện.

---

## 3. Phân loại lỗi, Retry & Exponential Backoff

Triển khai tại [`src/sync/controller.ts`](../src/sync/controller.ts) (`classifySyncError`):

| Loại lỗi | Dấu hiệu nhận diện | Trạng thái UI | Hành vi Retry |
| :--- | :--- | :--- | :--- |
| **`offline`** | `!navigator.onLine` hoặc lỗi `"offline"` | `Đang offline` (+ số sự kiện chờ) | Dừng retry; tự đồng bộ ngay khi trình duyệt phát sự kiện `online`. |
| **`auth`** | HTTP 401/403, `PGRST301..303`, `42501`, thông điệp JWT/phiên hết hạn | `Đăng nhập lại` (nút mở modal đăng nhập) | **Không tự retry**. Giữ nguyên hàng chờ trong IndexedDB cho đến khi người dùng đăng nhập lại. |
| **`validation`** | HTTP 400/422, mã PG `22P02/22003/22007/22008/23514/P0001` (ngày tương lai, payload sai…) | `Thử lại` (kèm thông báo chi tiết trong hộp thoại Tài khoản) | **Không retry vô hạn** để tránh kẹt vòng lặp; giữ nguyên dữ liệu cục bộ. |
| **`config`** | Thiếu biến Supabase hoặc `PGRST202` (chưa cài hàm `sync_progress`) | `Thử lại` (báo rõ thiếu cấu hình/migration) | **Không tự retry**. |
| **`network`** | Mất kết nối tạm thời, timeout 20s, HTTP 5xx/429 | `Thử lại` (ghi số lần thử) | **Exponential backoff có giới hạn**: 2s → 4s → 8s → 16s → 32s (trần 60s, tối đa **5 lần tự động**), reset khi có mạng lại, có thao tác mới hoặc bấm thủ công. |

---

## 4. Quy tắc giải quyết xung đột (Conflict Resolution)

| Loại dữ liệu | Quy tắc hợp nhất xác định |
| :--- | :--- |
| **Từ đã lưu / từ sai / đã thuộc** | Áp dụng theo thứ tự server nhận từng `eventId` duy nhất (`ON CONFLICT DO NOTHING` tránh áp lặp). Đổi thao tác trong khi đang gửi được đẩy tiếp ở vòng lặp sau nên không bị snapshot cũ đè mất. |
| **Chặng hoàn tất (`user_completed_batches`)** | Chuẩn hóa về mã chặng ổn định (`batch-*`); luôn giữ `GREATEST(best_pct)` và `GREATEST(last_played_at)`. |
| **Lịch ôn SRS (`review_answer`)** | Tính toán bước tiếp theo trên server dựa vào `(previous_stage, previous_due)` và `dayStart` + `dueDates` địa phương; nếu đã ôn đúng trong ngày hoặc bản import có lịch cũ hơn thì không hạ bậc SRS. |
| **Ngày học (`user_study_days`)** | Mỗi tài khoản tối đa 1 bản ghi/ngày địa phương (`local_day`, `local_date`). Hoạt động mới cộng dồn vào `study_count` đúng 1 lần theo `eventId`; dữ liệu nhập từ Khách lấy `GREATEST(study_count)`. Offline > 48h vẫn lưu đầy đủ `study_count` cá nhân. |
| **Nhập dữ liệu Khách** | Có hộp thoại xác nhận cho từng tài khoản + sổ cái `mimi_guest_import_claimed` chống nhập lặp dữ liệu Khách vào tài khoản thứ hai trên máy dùng chung. |
