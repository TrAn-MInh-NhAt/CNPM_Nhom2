/**
 * =============================================================================
 * HỆ THỐNG HỌC TẬP STEM ROBOTIC CẤP TRUNG HỌC — NHÓM 2 (23SPT)
 * GVHD: TS. Vũ Thị Trà
 * Dịch vụ nghiệp vụ: Chấm điểm & Điều hướng bài nộp mã nguồn (XLBN.02 - XLBN.03 - KQBN.01)
 * =============================================================================
 *
 * BẢNG QUY TẮC TÍNH ĐIỂM & ĐIỀU HƯỚNG TỰ ĐỘNG (DF-01)
 * -----------------------------------------------------------------------------
 * 1. Ý nghĩa cột `TrongSoDiem` (bảng TestCase):
 *    - Là ĐIỂM THÀNH PHẦN của từng Test Case (không phải hệ số nhân).
 *    - Tổng `TrongSoDiem` của cả bộ Test Case = 10.0 điểm
 *      (Ví dụ: TC_01 = 3.0đ, TC_02 = 3.0đ, TC_03 = 4.0đ → Tổng tối đa = 10.0đ).
 *
 * 2. Công thức cộng điểm trực tiếp từng Test Case:
 *    - Mỗi Test Case CHỈ được cộng `TrongSoDiem` khi thỏa ĐỒNG THỜI 2 điều kiện:
 *        (a) TrangThai === 'Pass'
 *        (b) ThoiGianChay_ms <= 3000ms (DEFAULT_TIME_LIMIT_MS)
 *    - Nếu Test Case quá 3000ms (Time Limit Exceeded) → HỦY điểm Test Case đó
 *      và đánh dấu cờ `coQuaThoiGian = true`.
 *    - Nếu Test Case báo lỗi cú pháp/thực thi (`TrangThai === 'Error'`) → 0 điểm
 *      và đánh dấu cờ `coLoiThucThi = true`.
 *
 * 3. Quy tắc làm tròn điểm — hàm `lamTronHaiChuSo(diem)`:
 *    - Dùng `Math.round((diem + Number.EPSILON) * 100) / 100` để làm tròn chuẩn
 *      2 chữ số thập phân.
 *    - Mục đích: Tránh sai số dấu phẩy động của JavaScript
 *      (ví dụ: 0.1 + 0.2 = 0.30000000000000004 → làm tròn thành 0.3;
 *       3.33 + 3.33 + 3.34 = 10.0) và khớp tuyệt đối kiểu cột `DECIMAL(5,2)`
 *      trong SQL Server (`KetQuaDiem.DiemCode`).
 *
 * 4. Quy tắc chuyển bước nghiệp vụ (Luồng tự động DF-01):
 *    - Công thức:
 *        DatDieuKienCode = (!coQuaThoiGian && !coLoiThucThi && DiemTong >= 8.0)
 *    - Nếu `DatDieuKienCode === true`:
 *        → TrangThaiBaiNop = 'CHO_DUYET_VIDEO'
 *        → BuocTiepTheo    = 'KQBN.01_KIEM_DUYET_VIDEO' (chuyển GV duyệt Video)
 *    - Nếu `DatDieuKienCode === false`:
 *        → TrangThaiBaiNop = 'CAN_SUA_CODE'
 *        → BuocTiepTheo    = 'XLBN.03_SUA_VA_NOP_LAI' (trả Log lỗi để HS sửa)
 * =============================================================================
 */

const DEFAULT_TIME_LIMIT_MS = 3000; // Giới hạn thời gian chạy tối đa cho mỗi Test Case (3000 ms = 3 giây)
const DEFAULT_PASS_THRESHOLD = 8.0; // Ngưỡng điểm Code tối thiểu để được chuyển sang bước duyệt Video (DF-01)

/**
 * Làm tròn điểm số về tối đa 2 chữ số thập phân.
 * Tránh sai số dấu phẩy động của JavaScript (vd: 0.1 + 0.2 = 0.30000000000000004)
 * và khớp chuẩn kiểu dữ liệu DECIMAL(5,2) trong SQL Server.
 *
 * @param {number} diem - Tổng điểm thô trước khi làm tròn
 * @returns {number} Điểm đã làm tròn 2 chữ số thập phân
 */
function lamTronHaiChuSo(diem) {
  return Math.round((diem + Number.EPSILON) * 100) / 100;
}

/**
 * Kiểm tra dữ liệu đầu vào trước khi chấm điểm (Validation).
 * Giữ nguyên thông điệp lỗi chuẩn cho bộ Unit Test UT-07 → UT-10.
 */
function kiemTraDuLieuDauVao(baiNop, danhSachKetQuaTest) {
  const thieuThongTinBaiNop =
    !baiNop ||
    typeof baiNop !== 'object' ||
    !baiNop.MaBaiNop ||
    (typeof baiNop.MaBaiNop === 'string' && baiNop.MaBaiNop.trim() === '') ||
    !baiNop.MaHocSinh ||
    (typeof baiNop.MaHocSinh === 'string' && baiNop.MaHocSinh.trim() === '') ||
    !baiNop.MaBaiTap ||
    (typeof baiNop.MaBaiTap === 'string' && baiNop.MaBaiTap.trim() === '');

  if (thieuThongTinBaiNop) {
    throw new Error('Thieu thong tin dinh danh bai nop');
  }

  if (!Array.isArray(danhSachKetQuaTest) || danhSachKetQuaTest.length === 0) {
    throw new Error('Danh sach ket qua Test Case khong duoc rong');
  }

  let tongDiemToiDa = 0;
  for (const tc of danhSachKetQuaTest) {
    if (typeof tc.ThoiGianChay_ms !== 'number' || tc.ThoiGianChay_ms < 0) {
      throw new Error('ThoiGianChay_ms khong duoc nho hon 0');
    }
    if (typeof tc.TrongSoDiem !== 'number' || tc.TrongSoDiem < 0) {
      throw new Error('TrongSoDiem khong duoc nho hon 0');
    }
    tongDiemToiDa += tc.TrongSoDiem;
  }

  if (tongDiemToiDa <= 0) {
    throw new Error('Tong TrongSoDiem cua bo Test Case phai lon hon 0');
  }
}

/**
 * Đánh giá kết quả kiểm thử bài nộp mã nguồn theo cơ chế cộng dồn điểm trực tiếp.
 *
 * @param {Object} baiNop - Thông tin định danh bài nộp ({ MaBaiNop, MaHocSinh, MaBaiTap })
 * @param {Array} danhSachKetQuaTest - Danh sách kết quả chạy từng Test Case
 * @param {Object} cauHinh - Cấu hình tùy chọn ({ gioiHanThoiGian_ms, nguongDiemDat })
 * @returns {Object} Kết quả chấm điểm, trạng thái điều hướng DF-01 và chi tiết từng Test Case
 */
function evaluateCodeSubmission(baiNop, danhSachKetQuaTest, cauHinh = {}) {
  // Bước 1: Kiểm tra tính hợp lệ dữ liệu đầu vào
  kiemTraDuLieuDauVao(baiNop, danhSachKetQuaTest);

  // Bước 2: Đọc ngưỡng thời gian (mặc định 3000ms) và ngưỡng điểm đạt (mặc định 8.0đ)
  const gioiHanThoiGian_ms =
    typeof cauHinh.gioiHanThoiGian_ms === 'number'
      ? cauHinh.gioiHanThoiGian_ms
      : DEFAULT_TIME_LIMIT_MS;

  const nguongDiemDat =
    typeof cauHinh.nguongDiemDat === 'number'
      ? cauHinh.nguongDiemDat
      : DEFAULT_PASS_THRESHOLD;

  // Bước 3: Duyệt từng Test Case → kiểm soát TLE/Error và cộng dồn điểm thành phần
  let tongDiemTho = 0;
  let coQuaThoiGian = false;
  let coLoiThucThi = false;
  const DanhSachLogLoi = [];
  const ChiTietKetQua = [];

  for (const tc of danhSachKetQuaTest) {
    const maTC = tc.MaTestCase || 'UNKNOWN_TC';
    const quaThoiGian = tc.ThoiGianChay_ms > gioiHanThoiGian_ms;
    let datTestCase = false;

    if (quaThoiGian) {
      coQuaThoiGian = true;
      DanhSachLogLoi.push(
        `[${maTC}] Time Limit Exceeded: Thoi gian chay ${tc.ThoiGianChay_ms}ms vuot qua gioi han ${gioiHanThoiGian_ms}ms`
      );
    }

    if (tc.TrangThai === 'Error') {
      coLoiThucThi = true;
      DanhSachLogLoi.push(`[${maTC}] ${tc.LogLoi || 'Runtime/Syntax Error'}`);
    } else if (tc.TrangThai === 'Fail') {
      DanhSachLogLoi.push(`[${maTC}] ${tc.LogLoi || 'Ket qua khong khop'}`);
    } else if (tc.TrangThai === 'Pass' && !quaThoiGian) {
      // Chỉ cộng điểm thành phần khi ĐỒNG THỜI Pass VÀ không vượt quá 3000ms
      datTestCase = true;
      tongDiemTho += tc.TrongSoDiem;
    }

    ChiTietKetQua.push({
      MaTestCase: maTC,
      TrangThai: tc.TrangThai,
      ThoiGianChay_ms: tc.ThoiGianChay_ms,
      TrongSoDiem: tc.TrongSoDiem,
      Dat: datTestCase
    });
  }

  // Bước 4: Làm tròn tổng điểm 2 chữ số thập phân (khớp SQL Server DECIMAL(5,2))
  const DiemTong = lamTronHaiChuSo(tongDiemTho);

  // Bước 5: Áp dụng quy tắc điều hướng DF-01
  const DatDieuKienCode = !coQuaThoiGian && !coLoiThucThi && DiemTong >= nguongDiemDat;
  const TrangThaiBaiNop = DatDieuKienCode ? 'CHO_DUYET_VIDEO' : 'CAN_SUA_CODE';
  const BuocTiepTheo = DatDieuKienCode
    ? 'KQBN.01_KIEM_DUYET_VIDEO'
    : 'XLBN.03_SUA_VA_NOP_LAI';

  return {
    MaBaiNop: baiNop.MaBaiNop,
    MaHocSinh: baiNop.MaHocSinh,
    MaBaiTap: baiNop.MaBaiTap,
    DiemTong,
    DatDieuKienCode,
    TrangThaiBaiNop,
    BuocTiepTheo,
    DanhSachLogLoi,
    ChiTietKetQua
  };
}

module.exports = {
  evaluateCodeSubmission,
  lamTronHaiChuSo,
  DEFAULT_TIME_LIMIT_MS,
  DEFAULT_PASS_THRESHOLD
};
