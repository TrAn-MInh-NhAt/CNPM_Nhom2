# Hệ thống Học tập STEM Robotic cấp Trung học (Phiên bản Nhóm 2 — 23SPT)

> Phiên bản chuẩn hóa **6 phân hệ — 11 nhóm chức năng — 25 mô-đun nghiệp vụ — 7 luồng dữ liệu tự động (`DF-01` → `DF-07`)** phục vụ học phần **Công nghệ phần mềm**.

## 1. Thông tin Học phần

- **Tên đề tài:** Hệ thống Học tập STEM Robotic cấp Trung học
- **Học phần:** Công nghệ phần mềm (`cnpm 23-0101 t2-1234`)
- **Giảng viên hướng dẫn (GVHD):** **TS. Vũ Thị Trà**
- **Đơn vị:** Lớp `23SPT` — Khoa Toán - Tin, Trường Đại học Sư phạm - Đại học Đà Nẵng
- **Hồ sơ nộp cuối kỳ (4 gói):** Xem chi tiết tại [`RELEASE_NOTES.md`](./RELEASE_NOTES.md)

## 2. Danh sách Thành viên Nhóm 2 (`23SPT`)

| STT | Họ và tên | Lớp | Vai trò / Nhiệm vụ chính | Tỷ lệ đóng góp |
| :-: | :--- | :---: | :--- | :-: |
| 1 | **Phạm Kỳ Hải** | 23SPT | - **Trưởng nhóm**, phân tích kiến trúc hệ thống, thiết kế CSDL & kiểm thử.<br>- Lập trình và lắp ráp mô hình của các bài học STEM.<br>- Thiết kế hệ thống và giao diện. | **18,5%** |
| 2 | **Trần Minh Nhật** | 23SPT | - Phát triển Backend API & các luồng nghiệp vụ hệ thống.<br>- Lập trình và lắp ráp mô hình của các bài học STEM.<br>- Thiết kế hệ thống và giao diện. | **18,5%** |
| 3 | **Hồ Khánh Quỳnh** | 23SPT | - Đặc tả yêu cầu (SRS), quản lý Học liệu & Dự án.<br>- Chụp ảnh, quay video, biên soạn tài liệu hướng dẫn chi tiết các bài học STEM.<br>- Làm slide thuyết trình và viết báo cáo. | **16%** |
| 4 | **Phạm Thị Mỹ Lệ** | 23SPT | - Thiết kế giao diện UI/UX, lộ trình học tập & hồ sơ cá nhân.<br>- Chụp ảnh, quay video, biên soạn tài liệu hướng dẫn chi tiết các bài học STEM.<br>- Làm slide thuyết trình và viết báo cáo. | **16%** |
| 5 | **Nguyễn Thu Huyền** | 23SPT | - Xử lý bài nộp, phòng thi trực tuyến & báo cáo thống kê.<br>- Chụp ảnh, quay video, biên soạn tài liệu hướng dẫn chi tiết các bài học STEM.<br>- Làm slide thuyết trình và viết báo cáo. | **16%** |
| 6 | **Nguyễn Phú Hưng** | 23SPT | - Tích hợp Judge Engine (máy chấm tự động), hỗ trợ kỹ thuật & tài liệu.<br>- Lập trình và lắp ráp mô hình của các bài học STEM.<br>- Chụp ảnh, quay video, biên soạn tài liệu hướng dẫn chi tiết các bài học STEM. | **15%** |
| | **Tổng cộng** | | **06 thành viên** | **100%** |

## 3. Kiến trúc Hệ thống (6 Phân hệ — 11 Nhóm chức năng — 25 Mô-đun)

Hệ thống tập trung trọn vẹn vào **25 mô-đun nghiệp vụ cốt lõi** và **7 luồng vận hành tự động (`DF-01` → `DF-07`)**:

| STT | Phân hệ | Nhóm chức năng (11 nhóm) | Mô-đun nghiệp vụ (25 mô-đun) |
| :-: | :--- | :--- | :--- |
| 1 | **Quản lý Hệ thống & Người dùng** | 1.1 Quản lý tài khoản<br>1.2 Quản trị hệ thống & Hồ sơ | `QLTK.01`, `QLTK.02`, `QLTK.03`, `QTHT.01`, `QTHT.02`, `QTHT.03` |
| 2 | **Quản lý Học liệu & Khóa học** | 2.1 Quản trị nội dung học liệu<br>2.2 Tra cứu & Phân phối học liệu | `QTHL.01`, `QTHL.02`, `TCPP.01`, `TCPP.02` |
| 3 | **Quản lý Dự án & Tiến độ** | 3.1 Tổ chức Dự án & Lộ trình<br>3.2 Kiểm tra & Đánh giá | `QLDA.01`, `QLDA.02`, `KTĐG.01`, `KTĐG.02` |
| 4 | **Xử lý bài nộp & Đánh giá** | 4.1 Tiếp nhận & Chấm tự động<br>4.2 Đánh giá Kết quả & Phản hồi | `XLBN.01`, `XLBN.02`, `XLBN.03`, `KQBN.01`, `KQBN.02` |
| 5 | **Báo cáo, Thống kê** | 5.1 Thống kê Hiệu suất & Lỗi<br>5.2 Xuất Báo cáo | `TKDL.01`, `TKDL.02`, `XBC.01`, `XBC.02` |
| 6 | **Hỗ trợ Kỹ thuật & Thông báo** | 6.1 Hỗ trợ Kỹ thuật & Thông báo | `HTTB.01`, `HTTB.02` |

- **Cơ sở dữ liệu:** Microsoft SQL Server — `STEM_RoboticDB` (12 bảng chuẩn hóa BCNF theo [`database_schema.sql`](./database_schema.sql)).
- **Web Server (Node.js/Express + EJS):** Cổng `3005` (`http://localhost:3005`).
- **Máy chấm tự động (Python FastAPI Judge Engine):** Cổng `5000` (`http://localhost:5000`), giới hạn thực thi chuẩn `3000ms`/Test Case, điểm quyết định tập trung tại [`src/services/codeSubmissionEvaluator.js`](./src/services/codeSubmissionEvaluator.js).

## 4. Cài đặt & Khởi chạy Nhanh (1-Click trên Windows)

### Cách 1: Tải từ GitHub và mở chạy ngay dạng Ứng dụng PC (`.exe` — Không cần cài đặt trước)
1. Bấm nút **`Code` → `Download ZIP`** trên GitHub và giải nén thư mục ra máy Windows 10/11.
2. Nhấp đúp tệp [`STEM_Robotic_Edu.exe`](./STEM_Robotic_Edu.exe):
   - **Không cần cài đặt trước Node.js, Python hay SQL Server**: ở lần mở đầu tiên, ứng dụng tự động tải môi trường chạy di động (Node.js portable + thư viện Pure-JS) ngay trên màn hình chào (~15–25 giây), tự kết nối CSDL nhúng SQLite ([`data/stem_robotic.db`](./data/stem_robotic.db)) và kích hoạt Máy chấm tích hợp cổng `5000`.
   - Từ lần mở thứ 2 trở đi, ứng dụng khởi động trực tiếp ngoại tuyến toàn màn hình (`F11` bật/tắt toàn màn hình, `Alt + F4` để thoát).
3. Tài khoản mẫu có sẵn (mật khẩu chung `123456`): `admin@stemrobotic.edu.vn` (Admin), `gv.hungvi@stemrobotic.edu.vn` (Giáo viên), `hs.kyhai@stemrobotic.edu.vn` (Học sinh).
4. Để đưa biểu tượng ứng dụng `.exe` ra màn hình Desktop, nhấp đúp [`Tao_Icon_Desktop.bat`](./Tao_Icon_Desktop.bat).

### Cách 2: Cài đặt & Chạy tự động 1-Click bằng Script `.bat`
1. Nhấp đúp tệp [`Cai_Dat_He_Thong.bat`](./Cai_Dat_He_Thong.bat) để tự động:
   - Tạo tệp `.env` (`PORT=3005`, `DB_NAME=STEM_RoboticDB`, `DB_SERVER=localhost\SQLEXPRESS`).
   - Cài đặt thư viện Node.js (`server/`) và môi trường ảo Python (`judge_engine/venv`).
   - Khởi tạo CSDL `STEM_RoboticDB` từ `database_schema.sql` và nạp dữ liệu mẫu (`npm run seed`).
2. Nhấp đúp tệp [`Start_STEM_Robotic.bat`](./Start_STEM_Robotic.bat) để khởi chạy đồng thời Judge Engine (`:5000`) và Web Server (`:3005`).
3. Mở trình duyệt truy cập: `http://localhost:3005`

### Cách 3: Cài đặt thủ công qua dòng lệnh
1. Chạy [`database_schema.sql`](./database_schema.sql) trên SQL Server (`STEM_RoboticDB`).
2. Sao chép `.env.example` thành `.env` và kiểm tra thông số kết nối (`PORT=3005`, `DB_NAME=STEM_RoboticDB`).
3. Cài đặt và khởi chạy:
```bash
cd server && npm install && cd ..
npm run seed
npm start
```

## 5. Chạy Kiểm thử Đơn vị (Unit Test)

Bộ kiểm thử dịch vụ chấm điểm tự động ([`src/services/codeSubmissionEvaluator.js`](./src/services/codeSubmissionEvaluator.js), mô-đun `XLBN.02` - `XLBN.03`) sử dụng `node:test` tích hợp sẵn của Node.js:

```bash
npm test
```

Kết quả kỳ vọng: **14/14 test cases PASS** (`UT-01` → `UT-14`).
