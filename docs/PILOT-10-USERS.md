# Kế hoạch & Checklist Nghiệm thu Nhóm 10 Người (PILOT-10-USERS)

Tài liệu phục vụ nghiệm thu thực tế trên môi trường **GitHub Pages + Supabase Production** cho nhóm 10 người học (điện thoại + máy tính) trước khi chốt trạng thái `PILOT 10 USERS ACCEPTED`.

---

## 1. Điều kiện tiên quyết trước khi mở Pilot

- [ ] Đã áp dụng đủ 3 migration theo đúng thứ tự trong [`supabase/README.md`](../supabase/README.md) (bao gồm `20261226000001_phase3_5_security_integrity_and_stable_ids.sql`) và chạy các truy vấn kiểm tra mục 3.
- [ ] Đã cấu hình GitHub Actions Variables (`VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, và `VITE_BASE_PATH` nếu dùng custom domain).
- [ ] Đã khai báo Google OAuth Authorized Origins & Redirect URLs khớp URL GitHub Pages thật.
- [ ] Workflow `CI & Deploy GitHub Pages` trên nhánh `main` hoàn tất xanh (PASS cả build + `npm test`).

---

## 2. Kịch bản kiểm thử thực tế (Điện thoại & Máy tính)

### Kịch bản 1 — Nâng cấp & Đăng nhập (10/10 tài khoản)
1. Mở link web chính thức trên **điện thoại** (Safari iOS hoặc Chrome Android) và **máy tính**.
2. Học thử 1 vài từ ở chế độ Khách (lưu 1 từ, làm sai 1 từ) rồi bấm **Đăng nhập** (Google hoặc Email/Mật khẩu).
3. Xác nhận hộp thoại **Nhập tiến độ học Khách?** hiển thị đúng số từ/chặng/ngày học → chọn **Nhập vào tài khoản này**.
4. Kiểm tra nút trạng thái chuyển sang `✓ Đã đồng bộ`.

### Kịch bản 2 — Đồng bộ 2 thiết bị & Học Offline
1. Trên **điện thoại**: đợi tải xong bài học → bật **Chế độ máy bay** (tắt mạng).
2. Lưu 2 từ vựng, làm xong 1 chặng N3/N4/N5 → xác nhận giao diện hiện `⚡ Đang offline` và **không chặn học / không hiện popup liên tục**.
3. Trong lúc điện thoại vẫn tắt mạng, mở **máy tính** (cùng tài khoản) → làm 1 chặng khác và đổi mục tiêu ngày (ví dụ 30 từ) → đợi `✓ Đã đồng bộ`.
4. Bật mạng lại trên **điện thoại** → đợi tối đa 10 giây → xác nhận trạng thái chuyển `Đang đồng bộ…` → `✓ Đã đồng bộ`.
5. Tải lại trang trên cả điện thoại và máy tính: kiểm tra **cả 2 thiết bị đều có đủ** 2 từ đã lưu, cả 2 chặng hoàn tất, chuỗi ngày học không bị cộng đôi và mục tiêu ngày khớp nhau.

### Kịch bản 3 — Đổi tài khoản trên cùng máy & Hết phiên
1. Tài khoản A đăng xuất → đăng nhập Tài khoản B trên cùng trình duyệt.
2. Xác nhận B **không** thấy từ đã lưu/tiến độ của A và **không** bị hỏi nhập lại dữ liệu Khách mà A đã nhận.
3. Thử đăng nhập đồng thời 10 tài khoản trong khoảng 2–5 phút, mỗi người hoàn thành ít nhất 1 chặng và mở lại trên thiết bị thứ hai.

---

## 3. Bảng theo dõi 10 tài khoản Pilot

| # | Tài khoản / Thiết bị | Đăng nhập | Nhập Khách | Học Offline + Sync lại | Khớp 2 thiết bị | Thời gian sync (giây) | Ghi chú / Lỗi |
| :-: | :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| 1 | HV-01 (iOS / Desktop) | [ ] | [ ] | [ ] | [ ] | | |
| 2 | HV-02 (Android / Desktop) | [ ] | [ ] | [ ] | [ ] | | |
| 3 | HV-03 | [ ] | [ ] | [ ] | [ ] | | |
| 4 | HV-04 | [ ] | [ ] | [ ] | [ ] | | |
| 5 | HV-05 | [ ] | [ ] | [ ] | [ ] | | |
| 6 | HV-06 | [ ] | [ ] | [ ] | [ ] | | |
| 7 | HV-07 | [ ] | [ ] | [ ] | [ ] | | |
| 8 | HV-08 | [ ] | [ ] | [ ] | [ ] | | |
| 9 | HV-09 | [ ] | [ ] | [ ] | [ ] | | |
| 10 | HV-10 | [ ] | [ ] | [ ] | [ ] | | |

---

## 4. Mẫu ghi nhận lỗi (Bug Report Template)

```text
- Thời gian xảy ra: YYYY-MM-DD HH:mm
- Tài khoản (ẩn email/chỉ ghi HV-xx) & Thiết bị/Trình duyệt:
- Trạng thái mạng (Online / Offline / Chuyển mạng):
- Các bước tái hiện:
  1. ...
  2. ...
- Kết quả thực tế (kèm trạng thái ở góc trên #auth-sync-pill):
- Kết quả mong đợi:
- Dữ liệu cục bộ có bị mất không? (Có / Không):
- Mức độ: Blocker / High / Medium / Low
```

---

## 5. Điều kiện đạt nghiệm thu (`PILOT 10 USERS ACCEPTED`)

1. **10/10 tài khoản** đăng nhập thành công và đồng bộ được tiến độ sang thiết bị thứ 2.
2. **0 sự cố mất dữ liệu** hoặc rò rỉ dữ liệu giữa 2 tài khoản.
3. **0 lỗi Blocker/High** chưa xử lý về xác thực, đồng bộ, offline hoặc bảo mật.
4. Thời gian đồng bộ trung bình trên mạng bình thường ≤ 5 giây; khi tắt mạng vẫn mở lại web và làm bài bình thường.
