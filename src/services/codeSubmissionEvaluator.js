/**
 * =============================================================================
 * HỆ THỐNG HỌC TẬP STEM ROBOTIC CẤP TRUNG HỌC — NHÓM 2 (23SPT)
 * GVHD: TS. Vũ Thị Trà
 * Tệp dịch vụ: src/services/codeSubmissionEvaluator.js
 * =============================================================================
 *
 * THUẬT TOÁN TÍNH ĐIỂM ĐƠN GIẢN GỒM 2 THANG ĐIỂM (TỐI ĐA 10.0 ĐIỂM MỖI THANG):
 * -----------------------------------------------------------------------------
 * 1. Thang điểm Code (0 -> 10.0đ) — hàm `evaluateCodeSubmission`:
 *    - Cộng dồn trực tiếp điểm từng Test Case khi thỏa ĐỒNG THỜI 2 điều kiện:
 *        (a) TrangThai === 'Pass'
 *        (b) ThoiGianChay_ms <= 3000ms (DEFAULT_TIME_LIMIT_MS)
 *    - Giới hạn trần tối đa 10.0đ.
 *    - So sánh với `nguongDiemDat` do Giáo viên cấu hình (mặc định 8.0đ):
 *        DatDieuKienCode = (!coQuaThoiGian && !coLoiThucThi && DiemCode >= nguongDiemDat)
 *
 * 2. Thang điểm Video (0 -> 10.0đ) & Tổng điểm dự án — hàm `calculateProjectFinalScore`:
 *    - Giáo viên chấm Video vận hành robot thực tế theo thang 0 -> 10.0đ (`DiemVideo`).
 *    - Công thức tính Tổng điểm cuối cùng của 1 dự án:
 *        TongDiem = (DiemCode + DiemVideo) / 2
 *    - Điều kiện đạt dự án:
 *        DatDuAn = (TongDiem >= nguongDiemDat)
 * =============================================================================
 */

const MAX_SCORE = 10.0;              // Điểm tối đa cho mỗi thang điểm (Code: 10, Video: 10)
const DEFAULT_TIME_LIMIT_MS = 3000;  // Giới hạn thời gian chạy tối đa 1 Test Case (3000 ms)
const DEFAULT_PASS_THRESHOLD = 8.0;  // Mốc điểm đạt mặc định nếu Giáo viên không tùy chỉnh

function lamTron2ChuSo(soDiem) {
  return Number(Number(soDiem).toFixed(2));
}

/**
 * Hàm 1: Chấm điểm bài nộp mã nguồn (Thang điểm Code: 0 -> 10.0).
 *
 * @param {Object} baiNop - { MaBaiNop, MaHocSinh, MaBaiTap }
 * @param {Array} danhSachKetQuaTest - Kết quả từng Test Case
 * @param {Object} cauHinh - { gioiHanThoiGian_ms, nguongDiemDat }
 */
function evaluateCodeSubmission(baiNop, danhSachKetQuaTest, cauHinh = {}) {
  // Bước 1: Kiểm tra dữ liệu đầu vào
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

  const gioiHanThoiGian_ms =
    typeof cauHinh.gioiHanThoiGian_ms === 'number'
      ? cauHinh.gioiHanThoiGian_ms
      : DEFAULT_TIME_LIMIT_MS;

  const nguongDiemDat =
    typeof cauHinh.nguongDiemDat === 'number'
      ? cauHinh.nguongDiemDat
      : DEFAULT_PASS_THRESHOLD;

  if (Number.isNaN(nguongDiemDat) || nguongDiemDat < 0 || nguongDiemDat > MAX_SCORE) {
    throw new Error('Moc diem dat phai nam trong khoang tu 0 den 10');
  }

  // Bước 2: Duyệt từng Test Case và cộng điểm khi Pass & <= 3000ms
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

  // Bước 3: Giới hạn trần 10.0đ, so sánh mốc điểm đạt & kết luận trạng thái DF-01
  const DiemCode = lamTron2ChuSo(Math.min(MAX_SCORE, tongDiemDat));
  const DatDieuKienCode = !coQuaThoiGian && !coLoiThucThi && DiemCode >= nguongDiemDat;
  const TrangThaiBaiNop = DatDieuKienCode ? 'CHO_DUYET_VIDEO' : 'CAN_SUA_CODE';
  const BuocTiepTheo = DatDieuKienCode
    ? 'KQBN.01_KIEM_DUYET_VIDEO'
    : 'XLBN.03_SUA_VA_NOP_LAI';

  return {
    MaBaiNop: baiNop.MaBaiNop,
    MaHocSinh: baiNop.MaHocSinh,
    MaBaiTap: baiNop.MaBaiTap,
    DiemCode,
    DiemTong: DiemCode,
    NguongDiemDat: lamTron2ChuSo(nguongDiemDat),
    DatDieuKienCode,
    TrangThaiBaiNop,
    BuocTiepTheo,
    DanhSachLogLoi,
    ChiTietKetQua
  };
}

/**
 * Hàm 2: Tính Tổng điểm cuối cùng của Dự án = Trung bình cộng (Code + Video) / 2.
 *
 * @param {number} diemCode - Điểm Code (0 -> 10.0)
 * @param {number} diemVideo - Điểm Video thực hành (0 -> 10.0)
 * @param {number} nguongDiemDat - Mốc điểm đạt do Giáo viên cấu hình (mặc định 8.0)
 */
function calculateProjectFinalScore(diemCode, diemVideo, nguongDiemDat = DEFAULT_PASS_THRESHOLD) {
  // Bước 1: Kiểm tra hợp lệ trong khoảng [0, 10]
  if (typeof diemCode !== 'number' || Number.isNaN(diemCode) || diemCode < 0 || diemCode > MAX_SCORE) {
    throw new Error('DiemCode phai la so trong khoang tu 0 den 10');
  }
  if (typeof diemVideo !== 'number' || Number.isNaN(diemVideo) || diemVideo < 0 || diemVideo > MAX_SCORE) {
    throw new Error('DiemVideo phai la so trong khoang tu 0 den 10');
  }
  if (typeof nguongDiemDat !== 'number' || Number.isNaN(nguongDiemDat) || nguongDiemDat < 0 || nguongDiemDat > MAX_SCORE) {
    throw new Error('Moc diem dat phai nam trong khoang tu 0 den 10');
  }

  // Bước 2: Tính trung bình cộng 2 thang điểm (Code tối đa 10 + Video tối đa 10) / 2
  const DiemCode = lamTron2ChuSo(diemCode);
  const DiemVideo = lamTron2ChuSo(diemVideo);
  const TongDiem = lamTron2ChuSo((DiemCode + DiemVideo) / 2);

  // Bước 3: Đối chiếu mốc điểm đạt
  const mocDat = lamTron2ChuSo(nguongDiemDat);
  const DatDuAn = TongDiem >= mocDat;
  const KetQuaDuAn = DatDuAn ? 'Đạt' : 'Không đạt';

  return {
    DiemCode,
    DiemVideo,
    NguongDiemDat: mocDat,
    TongDiem,
    DatDuAn,
    KetQuaDuAn
  };
}

module.exports = {
  evaluateCodeSubmission,
  calculateProjectFinalScore,
  lamTron2ChuSo,
  lamTronHaiChuSo: lamTron2ChuSo,
  MAX_SCORE,
  DEFAULT_TIME_LIMIT_MS,
  DEFAULT_PASS_THRESHOLD
};
