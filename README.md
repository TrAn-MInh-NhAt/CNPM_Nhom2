# Hệ thống Học tập STEM Robotic cấp Trung học (Phiên bản rút gọn — Nhóm 2)

> Phiên bản rút gọn **6 phân hệ — 11 nhóm chức năng — 25 mô-đun nghiệp vụ** phục vụ học phần **Công nghệ phần mềm**.

## 1. Thông tin Học phần

- **Tên đề tài:** Hệ thống Học tập STEM Robotic cấp Trung học (Phiên bản rút gọn — Nhóm 2)
- **Học phần:** Công nghệ phần mềm (`cnpm 23-0101 t2-1234`)
- **Giảng viên hướng dẫn (GVHD):** ThS. Vũ Thị Trà
- **Lớp:** `23SPT` — Khoa Toán - Tin, Trường Đại học Sư phạm - Đại học Đà Nẵng

## 2. Danh sách Thành viên Nhóm 2 (`23SPT`)

| STT | Họ và tên | Lớp | Vai trò / Nhiệm vụ chính | Tỷ lệ đóng góp |
| :-: | :--- | :---: | :--- | :-: |
| 1 | **Phạm Kỳ Hải** | 23SPT | Phân tích kiến trúc hệ thống, Thiết kế CSDL & Kiểm thử | 17% |
| 2 | **Trần Minh Nhật** | 23SPT | Trưởng nhóm, Phát triển Backend API & Luồng nghiệp vụ | 17% |
| 3 | **Hồ Khánh Quỳnh** | 23SPT | Đặc tả yêu cầu (SRS), Quản lý Học liệu & Dự án | 17% |
| 4 | **Phạm Thị Mỹ Lệ** | 23SPT | Thiết kế giao diện UI/UX, Lộ trình học tập & Hồ sơ | 17% |
| 5 | **Nguyễn Thu Huyền** | 23SPT | Xử lý bài nộp, Phòng thi trực tuyến & Báo cáo | 16% |
| 6 | **Nguyễn Phú Hưng** | 23SPT | Tích hợp Judge Engine, Hỗ trợ kỹ thuật & Tài liệu | 16% |
| | **Tổng cộng** | | **06 thành viên** | **100%** |

## 3. Kiến trúc Rút gọn (6 Phân hệ — 11 Nhóm chức năng — 25 Mô-đun)

Phiên bản `CNPM_Nhom2` cô lập hoàn toàn phân hệ Cộng đồng (`TTCĐ.01`, `TTCĐ.02`) để tập trung trọn vẹn vào **25 mô-đun nghiệp vụ cốt lõi** và **7 luồng vận hành tự động (`DF-01` → `DF-07`)**:

| STT | Phân hệ | Nhóm chức năng (11 nhóm) | Mô-đun nghiệp vụ (25 mô-đun) |
| :-: | :--- | :--- | :--- |
| 1 | **Quản lý Hệ thống & Người dùng** | 1.1 Quản lý tài khoản<br>1.2 Quản trị hệ thống & Hồ sơ | `QLTK.01`, `QLTK.02`, `QLTK.03`, `QTHT.01`, `QTHT.02`, `QTHT.03` |
| 2 | **Quản lý Học liệu & Khóa học** | 2.1 Quản trị nội dung học liệu<br>2.2 Tra cứu & Phân phối học liệu | `QTHL.01`, `QTHL.02`, `TCPP.01`, `TCPP.02` |
| 3 | **Quản lý Dự án & Tiến độ** | 3.1 Tổ chức Dự án & Lộ trình<br>3.2 Kiểm tra & Đánh giá | `QLDA.01`, `QLDA.02`, `KTĐG.01`, `KTĐG.02` |
| 4 | **Xử lý bài nộp & Đánh giá** | 4.1 Tiếp nhận & Chấm tự động<br>4.2 Đánh giá Kết quả & Phản hồi | `XLBN.01`, `XLBN.02`, `XLBN.03`, `KQBN.01`, `KQBN.02` |
| 5 | **Báo cáo, Thống kê** | 5.1 Thống kê Hiệu suất & Lỗi<br>5.2 Xuất Báo cáo | `TKDL.01`, `TKDL.02`, `XBC.01`, `XBC.02` |
| 6 | **Hỗ trợ Kỹ thuật & Thông báo** | 6.1 Hỗ trợ Kỹ thuật & Thông báo | `HTTB.01`, `HTTB.02` |

- **Cơ sở dữ liệu:** Microsoft SQL Server — `STEM_RoboticDB` (12 bảng chuẩn hóa theo `database_schema.sql`).
- **Cổng Web mặc định:** `3005` (`http://localhost:3005`).
- **Công nghệ chính:** Node.js, Express, EJS, Microsoft SQL Server (`mssql` / `msnodesqlv8`), Python FastAPI Judge Engine (cổng `5000`).

## 4. Cài đặt & Khởi chạy trên cổng `3005`

### Bước 1: Khởi tạo Cơ sở dữ liệu SQL Server
Mở SQL Server Management Studio (SSMS) hoặc `sqlcmd`, chạy file [`database_schema.sql`](./database_schema.sql) để tạo CSDL `STEM_RoboticDB` và dữ liệu mẫu ban đầu.

### Bước 2: Cấu hình biến môi trường
Sao chép `.env.example` thành `.env` tại thư mục gốc và kiểm tra thông số:
```env
PORT=3005
DB_SERVER=ADMIN-PC\SQLEXPRESS
DB_NAME=STEM_RoboticDB
DB_USER=sa
DB_PASSWORD=your_password_here
DB_TRUST_CERT=true
JUDGE_URL=http://localhost:5000
SESSION_SECRET=cnpm_nhom2_stem_robotic_secret_2026
```

### Bước 3: Cài đặt thư viện & Khởi chạy Web Server
```bash
cd server
npm install
cd ..
npm start
```
Truy cập hệ thống tại: `http://localhost:3005`

*(Tùy chọn)* Nạp thêm dữ liệu giáo trình mẫu:
```bash
npm run seed
```

## 5. Chạy Kiểm thử Đơn vị (Unit Test)

Bộ kiểm thử chấm điểm mã nguồn (`src/services/codeSubmissionEvaluator.js`, mô-đun `XLBN.02` - `XLBN.03`) sử dụng `node:test` tích hợp sẵn của Node.js:

```bash
node --test tests/codeSubmissionEvaluator.test.js
```
Kết quả kỳ vọng: **10/10 test cases PASS** (`UT-01` → `UT-10`).
