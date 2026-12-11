# BÁO CÁO KIỂM THỬ CHẤT LƯỢNG HỆ THỐNG (QA TEST REPORT)
## DỰ ÁN: HỆ THỐNG HỌC TẬP STEM ROBOTIC CẤP TRUNG HỌC (25 MÔ-ĐUN)
### CƠ SỞ DỮ LIỆU: `STEM_RoboticDB` (12 BẢNG CHUẨN BCNF)

> **ĐƠN VỊ:** ĐẠI HỌC ĐÀ NẴNG — TRƯỜNG ĐẠI HỌC SƯ PHẠM — KHOA TOÁN - TIN  
> **HỌC PHẦN:** CÔNG NGHỆ PHẦN MỀM (`cnpm 23-0101 t2-1234`)  
> **GIẢNG VIÊN HƯỚNG DẪN:** **TS. Vũ Thị Trà**  
> **NHÓM THỰC HIỆN:** Nhóm 2 (`23SPT`) — Phụ trách QA: **Phạm Kỳ Hải**  
> **PHIÊN BẢN HỆ THỐNG:** `v3.0.0` (Cổng Web `3005` · Máy chấm `5000` · CSDL `STEM_RoboticDB`)

---

## 1. TỔNG QUAN & PHẠM VI KIỂM THỬ

### 1.1 Mục tiêu kiểm thử
1. Kiểm chứng **10/10 ca Unit Test** (`tests/codeSubmissionEvaluator.test.js`) đối với luồng chấm điểm tự động chuẩn hóa (`XLBN.02` - `XLBN.03`, `time_limit_ms = 3000ms`, ngưỡng đạt `>= 8.0đ`, làm tròn 2 chữ số thập phân).
2. Xác nhận tính toàn vẹn của **25 mô-đun IPO** (6 phân hệ — 11 nhóm chức năng) và **7 luồng dữ liệu tự động (`DF-01` → `DF-07`)**.
3. Rà soát bảo mật phân quyền RBAC (`Admin`, `Giáo viên`, `Học sinh`, `Khách`) và chặn lỗi truy cập trái quyền (`401`/`403`).
4. Kiểm thử thực tế các luồng nâng cao: Đóng/Mở dự án (`QLDA.01`), Tổ chức & Đóng/Mở kỳ thi trực tuyến (`KTĐG.02`), chống gian lận chuyển tab (`DF-06`), khóa mềm tài khoản (`DF-07`) và cảnh báo học liệu (`DF-05` ngưỡng `< 8.0đ`).

### 1.2 Môi trường kiểm thử
- **CSDL:** Microsoft SQL Server Express (`STEM_RoboticDB`, 12 bảng chuẩn hóa BCNF, kiểu `NVARCHAR`).
- **Web Server:** Node.js + Express + EJS — cổng `3005` (`http://localhost:3005`).
- **Judge Engine Sandbox:** Python FastAPI + Uvicorn — cổng `5000` (`http://localhost:5000`), timeout chuẩn `3000ms`.

---

## 2. KẾT QUẢ UNIT TEST (`npm test`)

Chạy lệnh `node --test tests/codeSubmissionEvaluator.test.js` kiểm tra `src/services/codeSubmissionEvaluator.js`:
- **Tổng số ca:** 10 (`UT-01` → `UT-10`)
- **Đạt (PASS):** **10 / 10 (100%)**
- **Kiểm chứng trọng tâm:**
  - `UT-01` (`3 + 3 + 4 = 10.0đ` → `CHO_DUYET_VIDEO`)
  - `UT-02` (Biên đạt `8.0đ` dù có Test Case Fail → `CHO_DUYET_VIDEO`, khớp 100% với `POST /api/submissions`)
  - `UT-03` (Biên dưới `7.9đ < 8.0đ` → `CAN_SUA_CODE`)
  - `UT-04` (Quá giờ `3500ms > 3000ms` → hủy điểm Test Case, ghi log `Time Limit Exceeded`, chặn duyệt Video)
  - `UT-05` (Lỗi thực thi / cú pháp `Error` → `0đ`, `CAN_SUA_CODE`)
  - `UT-06` (Làm tròn số thực `3.33` qua `lamTronHaiChuSo`)
  - `UT-07` → `UT-10` (Validation ném ngoại lệ chính xác khi thiếu định danh, mảng rỗng, thời gian âm, tổng điểm = 0)

---

## 3. MA TRẬN KIỂM THỬ 25 MÔ-ĐUN IPO (6 PHÂN HỆ)

| Phân hệ | Mã mô-đun | Kịch bản kiểm thử trọng tâm | Kết quả |
| :--- | :--- | :--- | :---: |
| **1. Hệ thống & Người dùng** | `QLTK.01`–`03`, `QTHT.01`–`03` | Đăng ký, đăng nhập Bcrypt, OTP quên mật khẩu, phân quyền RBAC, cập nhật `/profile`, khóa mềm tài khoản (`DF-07`) bảo toàn điểm cũ | **PASS** |
| **2. Học liệu & Khóa học** | `QTHL.01`–`02`, `TCPP.01`–`02` | Thêm/sửa/ẩn học liệu, giải tỏa cờ `DF-05`, cây 3 lộ trình, tra cứu linh kiện & mẹo sửa lỗi | **PASS** |
| **3. Dự án & Kiểm tra** | `QLDA.01`–`02`, `KTĐG.01`–`02` | Giao dự án & TestCase, Đóng/Mở nhận bài (`PATCH /api/projects/:id/status`), mở khóa tuần tự `DF-02`, tạo/mở/đóng kỳ thi (`/api/exams`), chấm thi `4.0 + 6.0 = 10.0` và chống gian lận chuyển tab `DF-06` | **PASS** |
| **4. Xử lý Bài nộp & Đánh giá** | `XLBN.01`–`03`, `KQBN.01`–`02` | Ràng buộc kép Code + Video, chạy Judge `:5000` (`3000ms`), đánh giá tập trung (`8.0đ` đạt `DF-01`, `7.9đ` chặn, `> 3000ms` báo TLE), GV duyệt Video & chốt điểm | **PASS** |
| **5. Báo cáo & Thống kê** | `TKDL.01`–`02`, `XBC.01`–`02` | Thống kê tiến độ, xếp hạng log lỗi (`DF-04`), quét tỷ lệ lỗi `> 30%` với ngưỡng `< 8.0đ` (`DF-05`), Top Trending (`DF-03`), xuất CSV & bản in PDF | **PASS** |
| **6. Hỗ trợ & Thông báo** | `HTTB.01`, `HTTB.02` | Gửi phiếu sự cố kỹ thuật về Admin và phát sóng thông báo hệ thống lên Dashboard người dùng | **PASS** |

---

## 4. KIỂM THỬ 7 LUỒNG TỰ ĐỘNG HÓA DỮ LIỆU (`DF-01` → `DF-07`)

| Mã luồng | Quy tắc kiểm chứng | Trạng thái |
| :---: | :--- | :---: |
| **DF-01** | `DiemCode >= 8.0`, không Error, không TLE `> 3000ms` → tự động chuyển `Chờ duyệt Video`; dưới `8.0` hoặc lỗi/TLE → `Chưa đạt — Cần sửa code` | **PASS** |
| **DF-02** | GV chốt điểm Đạt tại `KQBN.02` → tự động mở khóa dự án có `MaDuAnTienQuyet` tương ứng | **PASS** |
| **DF-03** | Tổng hợp tỷ lệ hoàn thành lộ trình → xếp hạng Top Trending tại `XBC.01` | **PASS** |
| **DF-04** | Lưu toàn bộ log lỗi thực thi & gợi ý tiếng Việt vào `KetQuaDiem.LogLoi` | **PASS** |
| **DF-05** | Dự án có tỷ lệ bài nộp `DiemCode < 8.0` vượt `> 30%` → tự động bật `HocLieu.CoCanCapNhat = 1` | **PASS** |
| **DF-06** | Chuyển tab quá giới hạn (`SoLanChuyenTabHS > SoLanChuyenTab`) → tự động khóa `Đã khóa (DF-06)` và chặn nộp lại (`403`) | **PASS** |
| **DF-07** | Admin khóa mềm `NguoiDung.TrangThai = N'Đã khóa'` → chặn đăng nhập nhưng giữ nguyên 100% lịch sử `BaiNop` & `KetQuaDiem` | **PASS** |

---

## 5. KIỂM THỬ TỰ ĐỘNG TRÊN TRÌNH DUYỆT THẬT (PLAYWRIGHT QA — 3 PHIÊN SONG SONG)

Thực thi kiểm thử tự động song song 3 ngữ cảnh trình duyệt độc lập (**Admin ↔ Giáo viên ↔ Học sinh**) trên Chrome kết nối thực tới Express (`:3005`), FastAPI Judge Engine (`:5000`) và SQL Server (`STEM_RoboticDB`):

- **UI Button Audit (`87` thao tác nút/tab/modal/select):** Login/Public (`13`), Profile (`2`), Admin (`17`), Giáo viên (`25`), Học sinh (`26`), Exam (`4`) — **0 nút chết · 0 JS Console Error · 0 PageError · 0 HTTP 404/500**.
- **TC-01 (`QLTK.01`):** Đăng ký thẻ học sinh mờ (`Chờ duyệt`) → chặn đăng nhập `403` → Admin phê duyệt → Học sinh đăng nhập `/student` thành công — **PASS**.
- **TC-02 (Tùy chỉnh Video — Trống & Âm):** Giao đề bỏ trống thời gian nộp Video lưu `NULL` (không tự điền mặc định); gửi `-5` bị chặn `400 Bad Request` — **PASS**.
- **TC-03 (Tùy chỉnh Video — `10` phút, nộp trong hạn):** Nộp Code đúng (`t/58`) chưa kèm Video đạt `10/10`, trạng thái `Chờ bổ sung Video`, hiện đồng hồ đếm ngược `mm:ss` → nộp Video trong hạn (`200 OK`) → GV duyệt chốt `9.5/10` → tự mở khóa bài nâng cao (`DF-02`) — **PASS**.
- **TC-04 (Tùy chỉnh Video — Quá hạn):** Lùi `HanNopVideo` về quá khứ 1 phút → chặn cứng `403 Forbidden`, tự khóa nút nộp và báo hết giờ — **PASS**.
- **TC-05 (Nộp sai, TLE, Sandbox & `DF-05`):** Code sai `t/50` (`0/10`), vòng lặp vô tận (`> 3000ms` báo `TLE`), `import os` (chặn `Security Error`), `DF-05` gắn cờ `< 8.0` và GV bấm `Sửa` tự gỡ cờ — **PASS**.
- **TC-06 (`QLDA.01`, `KTĐG.02`, `DF-06`, `DF-07`, `HTTB`):** Đóng/Mở bài tập (`disabled` bên HS), Mở kỳ thi + chuyển tab 4 lần khóa `DF-06` + Xem điểm thi + Đóng kỳ thi, gửi sự cố + Admin đóng phiếu & phát Banner, đổi vai trò tài khoản, Khóa mềm `DF-07` chặn `403` nhưng bảo toàn điểm `9.5/10` — **PASS**.
- **Security RBAC (`4/4` PASS):** Phiên Học sinh gọi trực tiếp `PATCH /api/projects/:id/status`, `POST /api/exams`, `POST /api/teacher/grade`, `POST /api/admin/users/:id/toggle-lock` đều bị chặn **`403 Forbidden`**.

---

## 6. KẾT LUẬN NGHIỆM THU

Hệ thống **STEM Robotic Edu (Nhóm 2 — 23SPT)** đáp ứng đầy đủ 25/25 mô-đun nghiệp vụ, 7/7 luồng tự động, **10/10 Unit Test PASS**, **6/6 kịch bản Playwright E2E PASS**, **4/4 Security RBAC PASS**, sạch dữ liệu kiểm thử và sẵn sàng nghiệm thu cùng **TS. Vũ Thị Trà**.

---
*Báo cáo QA — Nhóm 2 (`23SPT`) — Đại học Sư phạm, Đại học Đà Nẵng*
