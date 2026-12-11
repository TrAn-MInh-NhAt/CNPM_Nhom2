/**
 * =============================================================================
 * HỆ THỐNG HỌC TẬP STEM ROBOTIC CẤP TRUNG HỌC — NHÓM 2 (23SPT)
 * GVHD: TS. Vũ Thị Trà
 * Dịch vụ nghiệp vụ: Chấm điểm & Điều hướng bài nộp mã nguồn (XLBN.02 - XLBN.03 - KQBN.01)
 * =============================================================================
 *
 * QUY TẮC CHẤM ĐIỂM CỘNG DỒN TRỰC TIẾP & ĐIỀU HƯỚNG TỰ ĐỘNG (DF-01)
 * -----------------------------------------------------------------------------
 * 1. Điểm thành phần từng Test Case (`TrongSoDiem`):
 *    - Mỗi Test Case có một mức điểm thành phần cố định; tổng điểm cả bộ = 10.0đ
 *      (Ví dụ: TC_01 (3đ) + TC_02 (3đ) + TC_03 (4đ) = 10đ).
 *
 * 2. Điều kiện cộng điểm từng Test Case:
 *    - Test Case CHỈ được cộng `TrongSoDiem` khi thỏa ĐỒNG THỜI 2 điều kiện:
 *        (a) TrangThai === 'Pass'
 *        (b) ThoiGianChay_ms <= 3000ms (DEFAULT_TIME_LIMIT_MS)
 *    - Nếu chạy quá 3000ms (Time Limit Exceeded) -> hủy điểm ca đó và bật `coQuaThoiGian = true`.
 *    - Nếu lỗi cú pháp / thực thi (`TrangThai === 'Error'`) -> 0 điểm và bật `coLoiThucThi = true`.
 *
 * 3. Điều kiện qua vòng Code để duyệt Video phần cứng (DF-01):
 *    - Công thức: `DatDieuKienCode = (!coQuaThoiGian && !coLoiThucThi && DiemTong >= 8.0)`
 *    - Đạt  -> `TrangThaiBaiNop = 'CHO_DUYET_VIDEO'` (`KQBN.01_KIEM_DUYET_VIDEO`)
 *    - Trượt -> `TrangThaiBaiNop = 'CAN_SUA_CODE'`    (`XLBN.03_SUA_VA_NOP_LAI`)
 * =============================================================================
 */

const DEFAULT_TIME_LIMIT_MS = 3000; // Giới hạn thời gian chạy tối đa cho mỗi Test Case (3000 ms)
const DEFAULT_PASS_THRESHOLD = 8.0; // Ngưỡng điểm Code tối thiểu để qua vòng duyệt Video (DF-01)

function lamTron2ChuSo(soDiem) {
  // Làm tròn 2 chữ số thập phân (vd: 3.333 -> 3.33) để tránh sai số số thực thập phân trong JS và khớp kiểu DECIMAL(5,2) của SQL Server
  return Number(soDiem.toFixed(2));
}

/**
 * Đánh giá kết quả kiểm thử bài nộp mã nguồn theo cơ chế cộng dồn điểm trực tiếp.
 *
 * @param {Object} baiNop - Thông tin định danh bài nộp ({ MaBaiNop, MaHocSinh, MaBaiTap })
 * @param {Array} danhSachKetQuaTest - Danh sách kết quả chạy từng Test Case
 * @param {Object} cauHinh - Cấu hình tùy chọn ({ gioiHanThoiGian_ms, nguongDiemDat })
 * @returns {Object} Tổng điểm, cờ đạt vòng Code và trạng thái điều hướng DF-01
 */
function evaluateCodeSubmission(baiNop, danhSachKetQuaTest, cauHinh = {}) {
  // -------------------------------------------------------------------------
  // Bước 1: Kiểm tra tính hợp lệ dữ liệu đầu vào (Validation UT-07 → UT-10)
  // -------------------------------------------------------------------------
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

  // -------------------------------------------------------------------------
  // Bước 2: Lấy ngưỡng thời gian 3000ms và ngưỡng điểm đạt 8.0
  // -------------------------------------------------------------------------
  const gioiHanThoiGian_ms =
    typeof cauHinh.gioiHanThoiGian_ms === 'number'
      ? cauHinh.gioiHanThoiGian_ms
      : DEFAULT_TIME_LIMIT_MS;

  const nguongDiemDat =
    typeof cauHinh.nguongDiemDat === 'number'
      ? cauHinh.nguongDiemDat
      : DEFAULT_PASS_THRESHOLD;

  // -------------------------------------------------------------------------
  // Bước 3: Duyệt từng Test Case cộng điểm trực tiếp (chỉ cộng khi Pass & <= 3000ms)
  // -------------------------------------------------------------------------
  let tongDiemDat = 0;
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
      datTestCase = true;
      tongDiemDat += tc.TrongSoDiem;
    }

    ChiTietKetQua.push({
      MaTestCase: maTC,
      TrangThai: tc.TrangThai,
      ThoiGianChay_ms: tc.ThoiGianChay_ms,
      TrongSoDiem: tc.TrongSoDiem,
      Dat: datTestCase
    });
  }

  // -------------------------------------------------------------------------
  // Bước 4: Làm tròn điểm & Kết luận trạng thái CHO_DUYET_VIDEO hoặc CAN_SUA_CODE
  // -------------------------------------------------------------------------
  const DiemTong = lamTron2ChuSo(tongDiemDat);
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
  lamTron2ChuSo,
  lamTronHaiChuSo: lamTron2ChuSo,
  DEFAULT_TIME_LIMIT_MS,
  DEFAULT_PASS_THRESHOLD
};
