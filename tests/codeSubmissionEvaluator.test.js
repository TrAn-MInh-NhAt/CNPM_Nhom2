/**
 * =============================================================================
 * Hệ thống Học tập STEM Robotic cấp Trung học — Nhóm 2 (23SPT)
 * Bộ Unit Test cho src/services/codeSubmissionEvaluator.js
 * =============================================================================
 * 1. Điểm Code (0 -> 10đ): Cộng dồn trực tiếp Test Case đạt (Pass & <= 3000ms)
 * 2. Điểm Video (0 -> 10đ): Giáo viên chấm phần cứng thực tế
 * 3. Tổng điểm dự án = (DiemCode + DiemVideo) / 2
 * 4. Mốc điểm đạt: Giáo viên tự điền khi giao bài (mặc định 8.0đ)
 * =============================================================================
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  evaluateCodeSubmission,
  calculateProjectFinalScore
} = require('../src/services/codeSubmissionEvaluator');

describe('Unit Test Thuật toán Chấm điểm 2 Thang điểm & Mốc điểm tùy chỉnh', () => {
  // ===========================================================================
  // PHẦN A: CHẤM ĐIỂM CODE TỰ ĐỘNG (evaluateCodeSubmission) — UT-01 -> UT-10
  // ===========================================================================
  it('UT-01: Đạt 100% Test Case (3 + 3 + 4 = 10) -> DiemCode = 10, DatDieuKienCode = true', () => {
    const baiNop = { MaBaiNop: 'BN_001', MaHocSinh: 'HS_001', MaBaiTap: 'BT_ROBOT_01' };
    const dsTest = [
      { MaTestCase: 'TC_01', TrongSoDiem: 3, ThoiGianChay_ms: 250, TrangThai: 'Pass' },
      { MaTestCase: 'TC_02', TrongSoDiem: 3, ThoiGianChay_ms: 320, TrangThai: 'Pass' },
      { MaTestCase: 'TC_03', TrongSoDiem: 4, ThoiGianChay_ms: 410, TrangThai: 'Pass' }
    ];

    const ketQua = evaluateCodeSubmission(baiNop, dsTest);

    assert.equal(ketQua.DiemCode, 10);
    assert.equal(ketQua.DiemTong, 10);
    assert.equal(ketQua.NguongDiemDat, 8);
    assert.equal(ketQua.DatDieuKienCode, true);
    assert.equal(ketQua.TrangThaiBaiNop, 'CHO_DUYET_VIDEO');
    assert.equal(ketQua.DanhSachLogLoi.length, 0);
  });

  it('UT-02: Đúng mốc đạt mặc định 8.0 (TC_01 Pass 8đ, TC_02 Fail 2đ) -> DatDieuKienCode = true', () => {
    const baiNop = { MaBaiNop: 'BN_002', MaHocSinh: 'HS_002', MaBaiTap: 'BT_ROBOT_01' };
    const dsTest = [
      { MaTestCase: 'TC_01', TrongSoDiem: 8, ThoiGianChay_ms: 300, TrangThai: 'Pass' },
      { MaTestCase: 'TC_02', TrongSoDiem: 2, ThoiGianChay_ms: 200, TrangThai: 'Fail', LogLoi: 'Sai goc quay' }
    ];

    const ketQua = evaluateCodeSubmission(baiNop, dsTest);

    assert.equal(ketQua.DiemCode, 8);
    assert.equal(ketQua.DatDieuKienCode, true);
    assert.equal(ketQua.TrangThaiBaiNop, 'CHO_DUYET_VIDEO');
  });

  it('UT-03: Dưới mốc mặc định (7.9 < 8.0) -> DatDieuKienCode = false, CAN_SUA_CODE', () => {
    const baiNop = { MaBaiNop: 'BN_003', MaHocSinh: 'HS_003', MaBaiTap: 'BT_ROBOT_01' };
    const dsTest = [
      { MaTestCase: 'TC_01', TrongSoDiem: 7.9, ThoiGianChay_ms: 400, TrangThai: 'Pass' },
      { MaTestCase: 'TC_02', TrongSoDiem: 2.1, ThoiGianChay_ms: 220, TrangThai: 'Fail', LogLoi: 'Sai toc do' }
    ];

    const ketQua = evaluateCodeSubmission(baiNop, dsTest);

    assert.equal(ketQua.DiemCode, 7.9);
    assert.equal(ketQua.DatDieuKienCode, false);
    assert.equal(ketQua.TrangThaiBaiNop, 'CAN_SUA_CODE');
  });

  it('UT-04: Giáo viên đặt mốc đạt tùy chỉnh 6.5đ — Học sinh đạt 6.5đ -> qua vòng Code', () => {
    const baiNop = { MaBaiNop: 'BN_004', MaHocSinh: 'HS_004', MaBaiTap: 'BT_CUSTOM_01' };
    const dsTest = [
      { MaTestCase: 'TC_01', TrongSoDiem: 6.5, ThoiGianChay_ms: 200, TrangThai: 'Pass' },
      { MaTestCase: 'TC_02', TrongSoDiem: 3.5, ThoiGianChay_ms: 200, TrangThai: 'Fail' }
    ];

    const ketQua = evaluateCodeSubmission(baiNop, dsTest, { nguongDiemDat: 6.5 });

    assert.equal(ketQua.DiemCode, 6.5);
    assert.equal(ketQua.NguongDiemDat, 6.5);
    assert.equal(ketQua.DatDieuKienCode, true);
    assert.equal(ketQua.TrangThaiBaiNop, 'CHO_DUYET_VIDEO');
  });

  it('UT-05: Quá thời gian chạy (> 3000ms) -> hủy điểm ca TLE, DatDieuKienCode = false', () => {
    const baiNop = { MaBaiNop: 'BN_005', MaHocSinh: 'HS_005', MaBaiTap: 'BT_ROBOT_01' };
    const dsTest = [
      { MaTestCase: 'TC_01', TrongSoDiem: 5, ThoiGianChay_ms: 500, TrangThai: 'Pass' },
      { MaTestCase: 'TC_02', TrongSoDiem: 5, ThoiGianChay_ms: 3500, TrangThai: 'Pass' }
    ];

    const ketQua = evaluateCodeSubmission(baiNop, dsTest);

    assert.equal(ketQua.DiemCode, 5);
    assert.equal(ketQua.DatDieuKienCode, false);
    assert.equal(ketQua.TrangThaiBaiNop, 'CAN_SUA_CODE');
    assert.ok(ketQua.DanhSachLogLoi.some((log) => log.includes('Time Limit Exceeded')));
  });

  it('UT-06: Lỗi cú pháp / Runtime Error -> DiemCode = 0, DatDieuKienCode = false', () => {
    const baiNop = { MaBaiNop: 'BN_006', MaHocSinh: 'HS_006', MaBaiTap: 'BT_ROBOT_01' };
    const dsTest = [
      { MaTestCase: 'TC_01', TrongSoDiem: 10, ThoiGianChay_ms: 80, TrangThai: 'Error', LogLoi: 'SyntaxError at line 12' }
    ];

    const ketQua = evaluateCodeSubmission(baiNop, dsTest);

    assert.equal(ketQua.DiemCode, 0);
    assert.equal(ketQua.DatDieuKienCode, false);
    assert.equal(ketQua.TrangThaiBaiNop, 'CAN_SUA_CODE');
  });

  it('UT-07: Validation — Thiếu MaBaiNop -> ném lỗi Thieu thong tin dinh danh bai nop', () => {
    const baiNop = { MaBaiNop: '', MaHocSinh: 'HS_007', MaBaiTap: 'BT_ROBOT_01' };
    const dsTest = [{ MaTestCase: 'TC_01', TrongSoDiem: 10, ThoiGianChay_ms: 100, TrangThai: 'Pass' }];

    assert.throws(() => evaluateCodeSubmission(baiNop, dsTest), {
      message: 'Thieu thong tin dinh danh bai nop'
    });
  });

  it('UT-08: Validation — Mảng Test Case rỗng -> ném lỗi Danh sach ket qua Test Case khong duoc rong', () => {
    const baiNop = { MaBaiNop: 'BN_008', MaHocSinh: 'HS_008', MaBaiTap: 'BT_ROBOT_01' };

    assert.throws(() => evaluateCodeSubmission(baiNop, []), {
      message: 'Danh sach ket qua Test Case khong duoc rong'
    });
  });

  it('UT-09: Validation — Thời gian chạy âm -> ném lỗi ThoiGianChay_ms khong duoc nho hon 0', () => {
    const baiNop = { MaBaiNop: 'BN_009', MaHocSinh: 'HS_009', MaBaiTap: 'BT_ROBOT_01' };
    const dsTest = [{ MaTestCase: 'TC_01', TrongSoDiem: 10, ThoiGianChay_ms: -50, TrangThai: 'Pass' }];

    assert.throws(() => evaluateCodeSubmission(baiNop, dsTest), {
      message: 'ThoiGianChay_ms khong duoc nho hon 0'
    });
  });

  it('UT-10: Validation — Tổng TrongSoDiem = 0 -> ném lỗi Tong TrongSoDiem cua bo Test Case phai lon hon 0', () => {
    const baiNop = { MaBaiNop: 'BN_010', MaHocSinh: 'HS_010', MaBaiTap: 'BT_ROBOT_01' };
    const dsTest = [{ MaTestCase: 'TC_01', TrongSoDiem: 0, ThoiGianChay_ms: 100, TrangThai: 'Pass' }];

    assert.throws(() => evaluateCodeSubmission(baiNop, dsTest), {
      message: 'Tong TrongSoDiem cua bo Test Case phai lon hon 0'
    });
  });

  // ===========================================================================
  // PHẦN B: TỔNG ĐIỂM TRUNG BÌNH CỘNG CODE & VIDEO — UT-11 -> UT-14
  // ===========================================================================
  it('UT-11: Trung bình cộng 2 thang điểm (Code = 10, Video = 8) -> TongDiem = 9.0, Đạt (mốc 8.0)', () => {
    const kq = calculateProjectFinalScore(10, 8);

    assert.equal(kq.DiemCode, 10);
    assert.equal(kq.DiemVideo, 8);
    assert.equal(kq.TongDiem, 9);
    assert.equal(kq.DatDuAn, true);
    assert.equal(kq.KetQuaDuAn, 'Đạt');
  });

  it('UT-12: Mốc đạt tùy chỉnh do Giáo viên đặt (6.5đ) — Biên đạt (7 + 6)/2 = 6.5 và biên trượt (6 + 6.5)/2 = 6.25', () => {
    const kqDat = calculateProjectFinalScore(7, 6, 6.5);
    assert.equal(kqDat.TongDiem, 6.5);
    assert.equal(kqDat.DatDuAn, true);
    assert.equal(kqDat.KetQuaDuAn, 'Đạt');

    const kqTruot = calculateProjectFinalScore(6, 6.5, 6.5);
    assert.equal(kqTruot.TongDiem, 6.25);
    assert.equal(kqTruot.DatDuAn, false);
    assert.equal(kqTruot.KetQuaDuAn, 'Không đạt');
  });

  it('UT-13: Làm tròn 2 chữ số thập phân khi chia trung bình cộng (8.5 + 9.25)/2 = 8.88', () => {
    const kq = calculateProjectFinalScore(8.5, 9.25, 8.0);

    assert.equal(kq.TongDiem, 8.88);
    assert.equal(kq.DatDuAn, true);
  });

  it('UT-14: Validation — Điểm Code hoặc Video ngoài khoảng [0, 10] -> báo lỗi', () => {
    assert.throws(() => calculateProjectFinalScore(-1, 8), {
      message: 'DiemCode phai la so trong khoang tu 0 den 10'
    });
    assert.throws(() => calculateProjectFinalScore(9, 10.5), {
      message: 'DiemVideo phai la so trong khoang tu 0 den 10'
    });
  });
});
