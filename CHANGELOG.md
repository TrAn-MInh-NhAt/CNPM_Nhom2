# NHẬT KÝ PHÁT TRIỂN & LỊCH SỬ NÂNG CẤP HỆ THỐNG (CHANGELOG)

- **Dự án:** Hệ thống Học tập STEM Robotic cấp Trung học (Phiên bản Nhóm 2 — 25 mô-đun)
- **Học phần:** Công nghệ phần mềm (`cnpm 23-0101 t2-1234`)
- **Đơn vị:** Đại học Đà Nẵng — Trường Đại học Sư phạm — Khoa Toán - Tin
- **Giảng viên hướng dẫn (GVHD):** **TS. Vũ Thị Trà**
- **Nhóm sinh viên thực hiện:** **Nhóm 2 (`23SPT`) — 06 thành viên:**
  - Phạm Kỳ Hải (`23SPT` — 17%)
  - Trần Minh Nhật (`23SPT` — 17%)
  - Hồ Khánh Quỳnh (`23SPT` — 17%)
  - Phạm Thị Mỹ Lệ (`23SPT` — 17%)
  - Nguyễn Thu Huyền (`23SPT` — 16%)
  - Nguyễn Phú Hưng (`23SPT` — 16%)

---

## [v3.0.0] — Chuẩn hóa Luồng Chấm điểm, Hoàn thiện Quản lý Dự án/Kỳ thi & Đóng gói Nộp cuối kỳ

### 1. Tái cấu trúc & Minh bạch hóa Luồng Chấm điểm Chính (`XLBN.01` → `XLBN.03`, `KQBN.01` → `KQBN.02`, `DF-01`)
- **Chuẩn hóa `src/services/codeSubmissionEvaluator.js`:**
  - Bổ sung bảng quy tắc tính điểm tiếng Việt ngay đầu tệp giải thích rõ ý nghĩa cột `TrongSoDiem` (điểm thành phần, tổng = `10.0`), công thức cộng điểm trực tiếp (`TrangThai === 'Pass' && ThoiGianChay_ms <= 3000ms`), và quy tắc chuyển bước `DF-01` (`!coQuaThoiGian && !coLoiThucThi && DiemTong >= 8.0`).
  - Tách riêng hàm làm tròn `lamTronHaiChuSo(diem)` chống sai số dấu phẩy động JavaScript (`0.1 + 0.2`) và khớp cột `DECIMAL(5,2)` trong SQL Server.
  - Giữ nguyên 100% tương thích bộ kiểm thử `tests/codeSubmissionEvaluator.test.js` (**10/10 PASS**).
- **Thống nhất & tách hàm gọn gàng trong `server/routes/submissions.js` và `judge_engine/services/runner.py`:**
  - Thống nhất giới hạn thời gian `time_limit_ms = 3000ms` ở cả Node.js, Judge Engine Python và Unit Test.
  - Xóa bỏ điều kiện ép `Boolean(judgeResult.passed_all)` tại `POST /api/submissions`, lấy quyết định duy nhất từ `evalSummary.DatDieuKienCode` (`>= 8.0đ`, không Error, không TLE > 3000ms) khớp 100% với `UT-02`.
  - Tách luồng `POST /api/submissions` thành 4 hàm con rõ ràng: `docMaNguonNop`, `kiemTraDieuKienDuAn`, `goiMayChamVaTinhDiem`, `luuKetQuaBaiNop`.
  - Bổ sung chú thích công thức chốt điểm dự án (`POST /api/teacher/grade`) và công thức điểm thi (`POST /api/exam/submit`: Trắc nghiệm tối đa `4.0` + Lập trình tối đa `6.0` = tối đa `10.0`).

### 2. Tính năng Giới hạn Thời gian Nộp Video Tùy chỉnh, Bảo mật Sandbox & Đồng bộ Đầy đủ Nghiệp vụ
- **Giới hạn thời gian nộp Video tùy chỉnh hoàn toàn (KHÔNG đặt giá trị mặc định):**
  - Bổ sung `DuAnBaiTap.ThoiGianNopVideoPhut INT NULL` (không `DEFAULT`) và `BaiNop.HanNopVideo DATETIME NULL` trong `database_schema.sql` cùng auto-migration an toàn trong `server/server.js`.
  - Ô nhập tự do `#thoiGianNopVideoPhut` trên `teacher.ejs` để trống mặc định; Backend trả `400` nếu nhập số âm, lưu `NULL` nếu để trống/`0`.
  - Khi dự án cấu hình `> 0` phút: Học sinh có thể nộp Code trước, đạt `≥ 8.0đ` chuyển `Chờ bổ sung Video` kèm đồng hồ đếm ngược `mm:ss` trên `student.ejs`; bổ sung `PATCH/POST /api/submissions/:id/video` kiểm tra cứng hạn nộp theo `GETDATE()` của SQL Server (quá hạn chặn **`403 Forbidden`**, còn hạn chuyển `Chờ duyệt Video`).
- **Bảo mật Sandbox 2 lớp trên Judge Engine (`sandbox.py`, `runner.py`, `error_analyzer.py`):** Phân tích tĩnh AST + lớp bảo vệ runtime chặn `os`, `subprocess`, `shutil`, `socket`, `eval`, `exec`, `open`... và giữ giới hạn TLE `> 3000ms`.
- **Đóng/Mở Dự án (`QLDA.01`):** Bổ sung `PATCH /api/projects/:id/status` (và `POST`), bổ sung bảng quản lý đóng/mở nhận bài trên `teacher.ejs`, khóa (`disabled`) dự án `Đã đóng` hoặc chưa mở khóa `DF-02` trong `#selectProject` của `student.ejs`.
- **Tổ chức, Xem danh sách & Đóng/Mở Kỳ thi trực tuyến (`KTĐG.02`):** Bổ sung `GET /api/exam/list`, `GET/POST /api/exam/teacher/exams`, `PATCH/POST /api/exam/teacher/exams/:id/status`, `GET /api/exam/teacher/submissions`, `POST /api/exam/teacher/submissions/:id/reopen` và mount thêm `/api/exams` trong `server/server.js`. Đồng bộ giao diện tổ chức/giám sát kỳ thi trên `teacher.ejs` và danh sách kỳ thi + nút `Xem điểm thi` trên `student.ejs`.
- **Đổi vai trò tài khoản Admin (`QTHT.01`):** Thêm dropdown `.user-role-select` gọi `POST /api/admin/users/:id/role` trên `admin.ejs` (bảo vệ tài khoản gốc `#1`).
- **Đồng bộ ngưỡng cảnh báo `DF-05`:** Cập nhật `GET /api/exam/analytics/df05-check` sử dụng ngưỡng lỗi `DiemCode < 8.0` khớp tuyệt đối ngưỡng đạt `DF-01`.

### 3. Đóng gói 1-Click & Hoàn thiện 4 Gói Nộp Cuối Kỳ
- Tạo bộ cài đặt tự động 1-Click `Cai_Dat_He_Thong.bat` chuẩn Web 2 (`PORT=3005`, `DB_NAME=STEM_RoboticDB`, `DB_SERVER=localhost\SQLEXPRESS`).
- Hoàn thiện tài liệu tổng hợp 4 gói nộp cuối kỳ tại [`RELEASE_NOTES.md`](./RELEASE_NOTES.md) và đồng bộ học vị **TS. Vũ Thị Trà** + **06 thành viên Nhóm 2 (`23SPT`)** trên toàn bộ mã nguồn, SQL và tài liệu `docs/`.

---

## [v2.4.0] — Chuẩn hóa Mở khóa `DF-02`, Bảo mật Bcrypt & Bộ Kiểm thử Đơn vị (Unit Test)
- Chuẩn hóa điều kiện mở khóa lộ trình `DF-02` đồng bộ trên `GET /api/projects`, `GET /api/projects/:id`, `GET /api/lotrinh` và `POST /api/submissions`.
- Áp dụng mã hóa mật khẩu Bcrypt (`bcryptjs`) kết hợp cơ chế tự nâng cấp hash khi đăng nhập và siết chặt RBAC middleware (`authMiddleware.js`).
- Xây dựng module đánh giá `src/services/codeSubmissionEvaluator.js` cùng bộ 10 ca kiểm thử `tests/codeSubmissionEvaluator.test.js` (`UT-01` → `UT-10`) đạt **10/10 PASS**.

---

## [v2.0.0] — Hoàn thiện 25/25 Mô-đun IPO, 7 Luồng Tự động & Bộ Khởi động 1-Click
- Hoàn thiện trọn vẹn **6 phân hệ — 11 nhóm chức năng — 25 mô-đun nghiệp vụ** và **7 luồng dữ liệu tự động (`DF-01` → `DF-07`)** trên CSDL `STEM_RoboticDB` (12 bảng chuẩn BCNF).
- Xây dựng hệ thống khởi động 1-Click `Start_STEM_Robotic.bat` & `STEM_Robotic_App.ps1` kèm Watchdog tự động giải phóng cổng `3005` và `5000`.
- Hoàn thiện Design System Neo-Brutalist & Bento Grid thống nhất (`/css/theme.css`, loại bỏ emoji và AI Slop).

---

## [v1.0.0] — Khởi tạo Kiến trúc 3 Tầng Phân tán
- Khởi tạo Web Server Node.js + Express + EJS (cổng `3005`), Judge Engine Python FastAPI (cổng `5000`) và CSDL Microsoft SQL Server (`STEM_RoboticDB`).
- Xây dựng nền tảng xác thực Session, phân quyền 3 vai trò (`Admin`, `Giáo viên`, `Học sinh`), học liệu STEM, bài tập và phòng thi chống gian lận chuyển tab (`DF-06`).
