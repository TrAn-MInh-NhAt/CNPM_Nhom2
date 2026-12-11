# HỒ SƠ BÀN GIAO CUỐI KỲ (RELEASE NOTES) — STEM ROBOTIC EDU

- **Đề tài:** Hệ thống Học tập STEM Robotic cấp Trung học (Phiên bản 6 phân hệ — 11 nhóm chức năng — 25 mô-đun — 7 luồng tự động)
- **Học phần:** Công nghệ phần mềm (`cnpm 23-0101 t2-1234`)
- **Đơn vị:** Khoa Toán - Tin — Trường Đại học Sư phạm — Đại học Đà Nẵng
- **Giảng viên hướng dẫn (GVHD):** **TS. Vũ Thị Trà**
- **Nhóm thực hiện:** **Nhóm 2 (Lớp `23SPT` — 06 thành viên)**
- **Phiên bản bàn giao:** `v3.0.0` (Cổng Web `3005` · Máy chấm `5000` · CSDL `STEM_RoboticDB`)

---

## 1/ Requirement & Design

Toàn bộ tài liệu đặc tả yêu cầu, phân tích kiến trúc 25 mô-đun IPO, 7 luồng tự động (`DF-01` → `DF-07`), lược đồ cơ sở dữ liệu chuẩn BCNF và thiết kế giao diện được tập hợp đầy đủ trong dự án:

| Tài liệu | Đường dẫn | Nội dung chính |
| :--- | :--- | :--- |
| **Đặc tả Yêu cầu & Phân tích Hệ thống (SRS / IPO / CRUD / ERD)** | [`PRODUCT.md`](./PRODUCT.md) | Mục tiêu hệ thống, FR/NFR, 6 phân hệ — 11 nhóm chức năng — 25 mô-đun IPO, ma trận CRUD, 7 luồng dữ liệu tự động `DF-01` → `DF-07` và phân công Nhóm 2. |
| **Lược đồ CSDL SQL Server (`STEM_RoboticDB`)** | [`database_schema.sql`](./database_schema.sql) | Script khởi tạo 12 bảng chuẩn hóa BCNF (`NguoiDung`, `LopHoc`, `KhoaHocLoTrinh`, `HocLieu`, `DuAnBaiTap`, `TestCase`, `MayCham`, `BaiThi`, `BaiNop`, `KetQuaDiem`, `BaoCaoThongKe`, `HoTroThongBao`) kèm dữ liệu mẫu tiếng Việt `NVARCHAR`. |
| **Đặc tả Chi tiết CSDL** | [`docs/DAC_TA_CSDL.md`](./docs/DAC_TA_CSDL.md) | Chi tiết cột, khóa chính/ngoại, ràng buộc Cascade/Unique, phân tích chuẩn hóa BCNF và luồng Soft Delete `DF-07`. |
| **Đặc tả Nghiệp vụ Học liệu (Phân hệ 2)** | [`docs/NGHIEP_VU_HOC_LIEU.md`](./docs/NGHIEP_VU_HOC_LIEU.md) | Bảng IPO & luồng `QTHL.01`, `QTHL.02`, `TCPP.01`, `TCPP.02` và luồng cảnh báo cập nhật học liệu `DF-05`. |
| **Đặc tả Thiết kế UI/UX** | [`docs/THIET_KE_UI_UX.md`](./docs/THIET_KE_UI_UX.md) | Hệ thống thiết kế Neo-Brutalist & Bento Grid (`/css/theme.css`), bố cục App Shell, quy tắc Anti-AI-Slop và responsive. |
| **Báo cáo Kiểm thử Chất lượng (QA)** | [`docs/BAO_CAO_KIEM_THU_QA.md`](./docs/BAO_CAO_KIEM_THU_QA.md) | Ma trận kiểm thử 25 mô-đun IPO, 7 luồng tự động, phân quyền RBAC và tình huống biên (`DF-06`, TLE `3000ms`). |
| **Báo cáo Tiến độ & Phân công Nhóm 2** | [`docs/BAO_CAO_TIEN_DO_NHOM.md`](./docs/BAO_CAO_TIEN_DO_NHOM.md) | Phân công 06 thành viên lớp `23SPT` phủ kín 25/25 mô-đun IPO và 7/7 luồng tự động. |

---

## 2/ Source Code

### 2.1 Kiến trúc 3 tầng phân tán
1. **Tầng Web Application Server (`server/` — Node.js + Express + EJS — Cổng `3005`):**
   - Khởi chạy tại `server/server.js`, phục vụ cả giao diện SSR (`.ejs`) lẫn RESTful API (`/api/auth`, `/api/admin`, `/api/materials`, `/api/reports`, `/api/exam`, `/api/exams`, `/api/support`, `/api/judge`, `/api/*`).
   - Xác thực phiên Session (`express-session`), mã hóa mật khẩu `bcryptjs`, kiểm soát quyền chặt chẽ qua `server/middleware/authMiddleware.js`.
2. **Tầng Máy chấm tự động Sandbox (`judge_engine/` — Python FastAPI + Uvicorn — Cổng `5000`):**
   - Thực thi cô lập 2 lớp (kiểm tra tĩnh AST + runtime guard trong `judge_engine/services/sandbox.py`, chặn `os`, `subprocess`, `shutil`, `socket`, `eval`, `exec`, `open`...) cho từng Test Case (`.py`, `.ino`, `.cpp`) với giới hạn thời gian chuẩn `DEFAULT_TIME_LIMIT_MS = 3000ms` (`judge_engine/services/runner.py`) và dịch thông báo lỗi sang tiếng Việt sư phạm (`judge_engine/services/error_analyzer.py`).
3. **Tầng Cơ sở dữ liệu (Microsoft SQL Server — `STEM_RoboticDB`):**
   - Kết nối qua `server/config/db.js`, hỗ trợ cả Windows Authentication (`msnodesqlv8`) lẫn SQL Authentication (`mssql`).

### 2.2 Tóm tắt luồng chấm điểm chuẩn (dễ đọc, thống nhất 100% giữa Web & Unit Test)
- **Tách 4 hàm con rõ ràng trong [`server/routes/submissions.js`](./server/routes/submissions.js):**
  1. `docMaNguonNop(req)`: Tiếp nhận tệp tải lên (`.py/.ino/.cpp`, tối đa 10MB) hoặc mã nguồn dán trực tiếp.
  2. `kiemTraDieuKienDuAn(pool, maDuAn, maNguoiDung)`: Kiểm tra dự án đang mở, còn hạn nộp (`QLDA.01`) và đã đạt bài tiên quyết (`DF-02`).
  3. `goiMayChamVaTinhDiem(...)`: Gửi Test Case sang Judge Engine `:5000` (`time_limit_ms = 3000ms`), rồi gọi tập trung `evaluateCodeSubmission()`.
  4. `luuKetQuaBaiNop(pool, payload)`: Lưu bài nộp vào bảng `BaiNop` và kết quả + Log lỗi vào bảng `KetQuaDiem` (`DF-04`).
- **Quy tắc tính điểm & làm tròn tập trung tại [`src/services/codeSubmissionEvaluator.js`](./src/services/codeSubmissionEvaluator.js):**
  - `TrongSoDiem` là **điểm thành phần** từng Test Case (tổng cả bộ = `10.0`).
  - Mỗi Test Case chỉ được cộng điểm khi đồng thời `TrangThai === 'Pass'` VÀ `ThoiGianChay_ms <= 3000ms`.
  - Hàm `lamTronHaiChuSo(diem)` dùng `Math.round((diem + Number.EPSILON) * 100) / 100` để khử sai số dấu phẩy động JavaScript (`0.1 + 0.2`) và khớp kiểu cột `DECIMAL(5,2)`.
  - Điều hướng `DF-01` quyết định duy nhất bởi `DatDieuKienCode = (!coQuaThoiGian && !coLoiThucThi && DiemTong >= 8.0)`: đạt → `Chờ duyệt Video` (`KQBN.01`), chưa đạt → `Chưa đạt — Cần sửa code` (`XLBN.03`).
- **Giới hạn thời gian nộp Video tùy chỉnh hoàn toàn (không đặt giá trị mặc định):**
  - Cột `DuAnBaiTap.ThoiGianNopVideoPhut INT NULL` (không `DEFAULT`) và `BaiNop.HanNopVideo DATETIME NULL`: để trống/`0` = không giới hạn thời gian nộp Video; nhập số âm bị chặn `400 Bad Request`.
  - Nếu Giáo viên nhập số phút `> 0`: Học sinh có thể nộp Code trước; khi Code đạt chuẩn (`>= 8.0đ`, `<= 3000ms`), hệ thống tính `HanNopVideo = DATEADD(MINUTE, @soPhut, GETDATE())` và mở đồng hồ đếm ngược `mm:ss` (`Chờ bổ sung Video`). API `PATCH/POST /api/submissions/:id/video` kiểm tra cứng hạn nộp theo đồng hồ SQL Server (quá hạn chặn **`403 Forbidden`**, còn hạn chuyển `Chờ duyệt Video`).
- **Chốt điểm dự án (`KQBN.02`) & Điểm thi trực tuyến (`KTĐG.02`):**
  - `POST /api/teacher/grade`: Giáo viên duyệt video vận hành robot, chốt `TongDiem` (0.0 → 10.0, làm tròn 2 chữ số thập phân); đạt (`Đạt` & `>= 5.0đ`) tự động mở khóa dự án kế tiếp (`DF-02`).
  - `POST /api/exam/submit`: `Điểm Trắc nghiệm (4 câu × 1.0đ = tối đa 4.0đ) + Điểm Lập trình (3 Test Case × 2.0đ = tối đa 6.0đ) = Tổng điểm tối đa 10.0đ`.
- **Quản trị người dùng (`QTHT.01` / `DF-07`):** Admin có thể đổi vai trò người dùng trực tiếp trên giao diện (`POST /api/admin/users/:id/role`, bảo vệ tài khoản gốc `#1`) và khóa mềm giữ nguyên dữ liệu thống kê (`DF-07`).

---

## 3/ Unit Test

### 3.1 Cách chạy Unit Test
Tại thư mục gốc dự án (`CNPM_Nhom2`), chạy một trong hai lệnh sau (sử dụng `node:test` chuẩn tích hợp sẵn của Node.js, không cần cài thêm thư viện ngoài):

```bash
npm test
# hoặc:
node --test tests/codeSubmissionEvaluator.test.js
```

### 3.2 Bảng kết quả kiểm thử (`10/10 PASS`)
Tệp kiểm thử: [`tests/codeSubmissionEvaluator.test.js`](./tests/codeSubmissionEvaluator.test.js) kiểm chứng trực tiếp [`src/services/codeSubmissionEvaluator.js`](./src/services/codeSubmissionEvaluator.js):

| Mã UT | Kịch bản kiểm thử | Kỳ vọng | Kết quả |
| :---: | :--- | :--- | :---: |
| `UT-01` | Đạt 100% Test Case (`3 + 3 + 4 = 10`) | `DiemTong = 10`, `DatDieuKienCode = true`, `CHO_DUYET_VIDEO` | **PASS** |
| `UT-02` | Biên hợp lệ đúng ngưỡng `8.0` (`TC_01 Pass 8đ`, `TC_02 Fail 2đ`) | `DiemTong = 8`, `DatDieuKienCode = true`, `CHO_DUYET_VIDEO` | **PASS** |
| `UT-03` | Biên dưới ngưỡng `7.9 < 8.0` (`TC_01 Pass 7.9đ`, `TC_02 Fail 2.1đ`) | `DiemTong = 7.9`, `DatDieuKienCode = false`, `CAN_SUA_CODE` | **PASS** |
| `UT-04` | Quá thời gian chạy (`TC_02` chạy `3500ms > 3000ms`) | Hủy điểm `TC_02`, `DiemTong = 5`, log `Time Limit Exceeded` | **PASS** |
| `UT-05` | Lỗi biên dịch / Runtime (`TrangThai = 'Error'`) | `DiemTong = 0`, `DatDieuKienCode = false`, ghi nhận `SyntaxError` | **PASS** |
| `UT-06` | Cộng dồn số thực thập phân (`3.33 Pass + 3.33 Fail + 3.34 Fail`, ngưỡng `5.0`) | `DiemTong = 3.33`, `DatDieuKienCode = false` | **PASS** |
| `UT-07` | Validation: Thiếu `MaBaiNop` (chuỗi rỗng) | Ném lỗi `Thieu thong tin dinh danh bai nop` | **PASS** |
| `UT-08` | Validation: Mảng `danhSachKetQuaTest` rỗng `[]` | Ném lỗi `Danh sach ket qua Test Case khong duoc rong` | **PASS** |
| `UT-09` | Validation: Thời gian chạy âm (`ThoiGianChay_ms = -50`) | Ném lỗi `ThoiGianChay_ms khong duoc nho hon 0` | **PASS** |
| `UT-10` | Validation: Tổng `TrongSoDiem` của bộ Test Case bằng `0` | Ném lỗi `Tong TrongSoDiem cua bo Test Case phai lon hon 0` | **PASS** |

---

## 4/ Thông tin Nhóm 2 & Hướng dẫn chạy Source Code

### 4.1 Bảng thành viên Nhóm 2 (`23SPT`) & Tỷ lệ đóng góp (Tổng = `100%`)

| STT | Họ và tên | Lớp | Vai trò & Nhiệm vụ chính | Tỷ lệ đóng góp |
| :-: | :--- | :---: | :--- | :-: |
| 1 | **Phạm Kỳ Hải** | 23SPT | Phân tích kiến trúc hệ thống, Thiết kế CSDL & Kiểm thử QA/Unit Test | **17%** |
| 2 | **Trần Minh Nhật** | 23SPT | Trưởng nhóm, Phát triển Backend API, Luồng chấm điểm & Đóng gói 1-Click | **17%** |
| 3 | **Hồ Khánh Quỳnh** | 23SPT | Đặc tả yêu cầu (SRS), Quản lý Học liệu (`QTHL`/`TCPP`) & Dự án (`QLDA`) | **17%** |
| 4 | **Phạm Thị Mỹ Lệ** | 23SPT | Thiết kế giao diện UI/UX Neo-Brutalist, Lộ trình học tập & Hồ sơ cá nhân | **17%** |
| 5 | **Nguyễn Thu Huyền** | 23SPT | Xử lý bài nộp (`XLBN`/`KQBN`), Phòng thi trực tuyến (`KTĐG.02`) & Báo cáo (`XBC`) | **16%** |
| 6 | **Nguyễn Phú Hưng** | 23SPT | Tích hợp Judge Engine Python (`:5000`), Hỗ trợ kỹ thuật (`HTTB`) & Tài liệu | **16%** |
| | **Tổng cộng** | **23SPT** | **06 thành viên — GVHD: TS. Vũ Thị Trà** | **100%** |

### 4.2 Yêu cầu môi trường
- **Hệ điều hành:** Windows 10/11
- **Node.js:** v18 LTS trở lên (khuyến nghị v20+)
- **Python:** v3.10 trở lên (tích chọn *Add Python to PATH* khi cài)
- **CSDL:** Microsoft SQL Server Express (`localhost\SQLEXPRESS`)

### 4.3 Hướng dẫn chạy Source Code 1-Click
1. **Bước 1 — Cài đặt tự động (chạy 1 lần đầu):**
   Nhấp đúp tệp [`Cai_Dat_He_Thong.bat`](./Cai_Dat_He_Thong.bat) tại thư mục gốc `CNPM_Nhom2`. Script tự động tạo `.env` (`PORT=3005`, `DB_NAME=STEM_RoboticDB`, `DB_SERVER=localhost\SQLEXPRESS`), cài thư viện `server/` & `judge_engine/venv`, nạp `database_schema.sql` và chạy `npm run seed`.
2. **Bước 2 — Khởi động hệ thống:**
   Nhấp đúp tệp [`Start_STEM_Robotic.bat`](./Start_STEM_Robotic.bat) để bật đồng thời Judge Engine (`:5000`) và Web Server (`:3005`). *(Khi tắt cửa sổ hoặc bấm Enter, Watchdog tự động giải phóng sạch cả 2 cổng `3005` và `5000`.)*
3. **Bước 3 — Truy cập ứng dụng:**
   Mở trình duyệt tại: **`http://localhost:3005`**

### 4.4 Tài khoản dùng thử mặc định (mật khẩu chung: `123456`)

| Vai trò | Họ và tên | Email đăng nhập | Trang điều hướng |
| :--- | :--- | :--- | :--- |
| **Admin** | Quản Trị Viên Hệ Thống | `admin@stemrobotic.edu.vn` | `/admin` |
| **Giáo viên (GVCN 10/1)** | **TS. Vũ Thị Trà** | `vuthitra@stem.edu.vn` | `/teacher` |
| **Học sinh (Lớp 10/1)** | Trần Minh Nhật | `hs.minhnhat@stemrobotic.edu.vn` | `/student` |
| **Học sinh (Lớp 10/1)** | Phạm Kỳ Hải | `hs.kyhai@stemrobotic.edu.vn` | `/student` |
| **Học sinh (Lớp 10/1)** | Hồ Khánh Quỳnh | `hokhanhquynh@stemrobotic.edu.vn` | `/student` |
| **Học sinh (Lớp 10/1)** | Phạm Thị Mỹ Lệ | `phamthimyle@stemrobotic.edu.vn` | `/student` |
| **Học sinh (Lớp 10/1)** | Nguyễn Thu Huyền | `nguyenthuhuyen@stemrobotic.edu.vn` | `/student` |
| **Học sinh (Lớp 10/1)** | Nguyễn Phú Hưng | `nguyenphuhung@stemrobotic.edu.vn` | `/student` |
