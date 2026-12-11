# BÁO CÁO PHÂN CÔNG NHIỆM VỤ & TIẾN ĐỘ PHÁT TRIỂN — NHÓM 2 (`23SPT`)
## DỰ ÁN: HỆ THỐNG HỌC TẬP STEM ROBOTIC CẤP TRUNG HỌC (25 MÔ-ĐUN)

> **ĐƠN VỊ:** ĐẠI HỌC ĐÀ NẴNG — TRƯỜNG ĐẠI HỌC SƯ PHẠM — KHOA TOÁN - TIN  
> **HỌC PHẦN:** CÔNG NGHỆ PHẦN MỀM (`cnpm 23-0101 t2-1234`)  
> **GIẢNG VIÊN HƯỚNG DẪN:** **TS. Vũ Thị Trà**  
> **NHÓM SINH VIÊN THỰC HIỆN:** **Nhóm 2 (Lớp `23SPT` — 06 thành viên)**  
> **KIẾN TRÚC:** 6 phân hệ — 11 nhóm chức năng — 25 mô-đun IPO — 7 luồng tự động (`DF-01` → `DF-07`)

---

## 1. BẢNG PHÂN CÔNG 06 THÀNH VIÊN NHÓM 2 (`23SPT`)

| STT | Họ và tên | Lớp | Vai trò chính | Mô-đun IPO phụ trách (25 mô-đun) | Luồng tự động | Tỷ lệ đóng góp |
| :-: | :--- | :---: | :--- | :--- | :---: | :-: |
| **1** | **Phạm Kỳ Hải** | 23SPT | Kiến trúc hệ thống, Thiết kế CSDL & Kiểm thử QA | `QLTK.01`, `QLTK.02`, `QLTK.03`, `QTHT.01`, `QTHT.03` | `DF-07` | **17%** |
| **2** | **Trần Minh Nhật** | 23SPT | Trưởng nhóm, Backend API, Luồng chấm điểm & Đóng gói 1-Click | `XLBN.01`, `XLBN.02`, `XLBN.03`, `KQBN.01`, `KQBN.02` | `DF-01`, `DF-04` | **17%** |
| **3** | **Hồ Khánh Quỳnh** | 23SPT | Đặc tả yêu cầu (SRS), Quản lý Học liệu & Dự án | `QTHL.01`, `QTHL.02`, `QLDA.01`, `QLDA.02` | `DF-02`, `DF-05` | **17%** |
| **4** | **Phạm Thị Mỹ Lệ** | 23SPT | Thiết kế giao diện UI/UX Neo-Brutalist, Lộ trình & Hồ sơ | `QTHT.02`, `TCPP.01`, `TCPP.02` | `DF-03` | **17%** |
| **5** | **Nguyễn Thu Huyền** | 23SPT | Phòng thi trực tuyến, Tiến độ & Báo cáo Thống kê | `KTĐG.01`, `KTĐG.02`, `TKDL.01`, `TKDL.02`, `XBC.01`, `XBC.02` | `DF-05`, `DF-06` | **16%** |
| **6** | **Nguyễn Phú Hưng** | 23SPT | Tích hợp Judge Engine (`:5000`), Hỗ trợ kỹ thuật & Tài liệu | `HTTB.01`, `HTTB.02` + Judge Engine Python | `DF-01`, `DF-04` | **16%** |
| | **Tổng cộng** | **23SPT** | **06 thành viên phủ kín 25/25 mô-đun & 7/7 luồng DF** | **25 mô-đun IPO** | **7/7 luồng** | **100%** |

---

## 2. TIẾN ĐỘ 5 CHẶNG PHÁT TRIỂN

| Chặng | Trọng tâm kỹ thuật | Sản phẩm bàn giao chính | Phụ trách |
| :---: | :--- | :--- | :--- |
| **Chặng 1** | Đặc tả SRS (`PRODUCT.md`), thiết kế 12 bảng CSDL `STEM_RoboticDB` (`database_schema.sql`), Design System Neo-Brutalist (`theme.css`) | `PRODUCT.md`, `database_schema.sql`, `docs/DAC_TA_CSDL.md`, `docs/THIET_KE_UI_UX.md` | Cả nhóm (Hồ Khánh Quỳnh, Phạm Kỳ Hải, Phạm Thị Mỹ Lệ) |
| **Chặng 2** | Web Server Node.js cổng `3005`, xác thực Bcrypt, phân quyền RBAC, quản lý lớp `10/1`, thư viện học liệu & tra cứu linh kiện | `server/routes/auth.js`, `admin.js`, `materials.js`, `docs/NGHIEP_VU_HOC_LIEU.md` | Trần Minh Nhật, Phạm Kỳ Hải, Hồ Khánh Quỳnh |
| **Chặng 3** | Máy chấm Sandbox Python FastAPI cổng `5000` (`3000ms`), tách 4 hàm nộp bài & tính điểm tập trung tại `codeSubmissionEvaluator.js`, duyệt video `KQBN.01`–`02` | `judge_engine/`, `src/services/codeSubmissionEvaluator.js`, `server/routes/submissions.js` | Trần Minh Nhật, Nguyễn Phú Hưng |
| **Chặng 4** | Đóng/Mở dự án (`QLDA.01`), Tổ chức & Giám sát kỳ thi (`KTĐG.02`, `DF-06`), cảnh báo học liệu `DF-05` (`< 8.0đ`), xuất báo cáo CSV/PDF, Hỗ trợ sự cố (`HTTB.01`–`02`) | `server/routes/exam.js`, `reports.js`, `support.js`, `teacher.ejs`, `student.ejs` | Nguyễn Thu Huyền, Hồ Khánh Quỳnh, Nguyễn Phú Hưng |
| **Chặng 5** | Unit Test `10/10 PASS`, kiểm thử tích hợp API thực tế, bộ cài 1-Click `Cai_Dat_He_Thong.bat` & `Start_STEM_Robotic.bat`, hoàn thiện 4 gói nộp cuối kỳ | `tests/codeSubmissionEvaluator.test.js`, `Cai_Dat_He_Thong.bat`, `RELEASE_NOTES.md`, `docs/BAO_CAO_KIEM_THU_QA.md` | Phạm Kỳ Hải, Trần Minh Nhật & Cả nhóm |

---

## 3. TỔNG KẾT NGHIỆM THU

- **Độ phủ chức năng:** Hoàn thành **25/25 mô-đun IPO (100%)** và **7/7 luồng tự động (`DF-01` → `DF-07`)** đúng phạm vi rút gọn của Nhóm 2.
- **Kiểm thử tự động:** `npm test` đạt **10/10 PASS** (`UT-01` → `UT-10`), kết hợp kiểm thử tích hợp thực tế với SQL Server `STEM_RoboticDB` và Judge Engine `:5000`.
- **Triển khai 1-Click:** Đầy đủ `Cai_Dat_He_Thong.bat` và `Start_STEM_Robotic.bat` chạy sạch trên cổng `3005` & `5000`.

---
*Báo cáo tiến độ — Nhóm 2 (`23SPT`) — GVHD: TS. Vũ Thị Trà*
