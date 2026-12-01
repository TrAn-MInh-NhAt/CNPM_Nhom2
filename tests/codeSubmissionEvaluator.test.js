/**
 * Hệ thống Học tập STEM Robotic cấp Trung học
 * Bộ Unit Test liên kết trực tiếp với src/services/codeSubmissionEvaluator.js
 * Cơ chế: Cộng dồn điểm trực tiếp của từng Test Case đạt
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { evaluateCodeSubmission } = require('../src/services/codeSubmissionEvaluator');

describe('Hệ thống Học tập STEM Robotic cấp Trung học - Unit Test evaluateCodeSubmission (XLBN.02 - XLBN.03)', () => {
  it('UT-01: Đạt 100% Test Case theo cơ chế cộng dồn trực tiếp (3 + 3 + 4 = 10) -> DiemTong = 10, DatDieuKienCode = true', (t) => {
    // Arrange
    const baiNop = {
      MaBaiNop: 'BN_001',
      MaHocSinh: 'HS_001',
      MaBaiTap: 'BT_ROBOT_01'
    };
    const danhSachKetQuaTest = [
      { MaTestCase: 'TC_01', TrongSoDiem: 3, ThoiGianChay_ms: 250, TrangThai: 'Pass' },
      { MaTestCase: 'TC_02', TrongSoDiem: 3, ThoiGianChay_ms: 320, TrangThai: 'Pass' },
      { MaTestCase: 'TC_03', TrongSoDiem: 4, ThoiGianChay_ms: 410, TrangThai: 'Pass' }
    ];

    // Act
    const ketQua = evaluateCodeSubmission(baiNop, danhSachKetQuaTest);

    t.diagnostic(
      `[UT-01] Cong thuc cong don tra ve DiemTong = ${ketQua.DiemTong} (Ky vong = 10) | DatDieuKienCode = ${ketQua.DatDieuKienCode}`
    );

    // Assert
    assert.equal(ketQua.DiemTong, 10);
    assert.equal(ketQua.DatDieuKienCode, true);
    assert.equal(ketQua.TrangThaiBaiNop, 'CHO_DUYET_VIDEO');
    assert.equal(ketQua.BuocTiepTheo, 'KQBN.01_KIEM_DUYET_VIDEO');
    assert.equal(ketQua.DanhSachLogLoi.length, 0);
  });

  it('UT-02: Biên hợp lệ đạt đúng ngưỡng 8.0 (TC_01 Pass 8đ, TC_02 Fail 2đ) -> DiemTong = 8, DatDieuKienCode = true', () => {
    // Arrange
    const baiNop = {
      MaBaiNop: 'BN_002',
      MaHocSinh: 'HS_002',
      MaBaiTap: 'BT_ROBOT_01'
    };
    const danhSachKetQuaTest = [
      { MaTestCase: 'TC_01', TrongSoDiem: 8, ThoiGianChay_ms: 300, TrangThai: 'Pass' },
      { MaTestCase: 'TC_02', TrongSoDiem: 2, ThoiGianChay_ms: 200, TrangThai: 'Fail', LogLoi: 'Sai lech goc quay dong co' }
    ];

    // Act
    const ketQua = evaluateCodeSubmission(baiNop, danhSachKetQuaTest);

    // Assert
    assert.equal(ketQua.DiemTong, 8);
    assert.equal(ketQua.DatDieuKienCode, true);
    assert.equal(ketQua.TrangThaiBaiNop, 'CHO_DUYET_VIDEO');
    assert.equal(ketQua.BuocTiepTheo, 'KQBN.01_KIEM_DUYET_VIDEO');
  });

  it('UT-03: Biên dưới ngưỡng đạt 7.9 < 8.0 (TC_01 Pass 7.9đ, TC_02 Fail 2.1đ) -> DiemTong = 7.9, DatDieuKienCode = false', () => {
    // Arrange
    const baiNop = {
      MaBaiNop: 'BN_003',
      MaHocSinh: 'HS_003',
      MaBaiTap: 'BT_ROBOT_01'
    };
    const danhSachKetQuaTest = [
      { MaTestCase: 'TC_01', TrongSoDiem: 7.9, ThoiGianChay_ms: 400, TrangThai: 'Pass' },
      { MaTestCase: 'TC_02', TrongSoDiem: 2.1, ThoiGianChay_ms: 220, TrangThai: 'Fail', LogLoi: 'Toc do banh xe khong dong deu' }
    ];

    // Act
    const ketQua = evaluateCodeSubmission(baiNop, danhSachKetQuaTest);

    // Assert
    assert.equal(ketQua.DiemTong, 7.9);
    assert.equal(ketQua.DatDieuKienCode, false);
    assert.equal(ketQua.TrangThaiBaiNop, 'CAN_SUA_CODE');
    assert.equal(ketQua.BuocTiepTheo, 'XLBN.03_SUA_VA_NOP_LAI');
  });

  it('UT-04: Quá thời gian chạy (TC_01 Pass 5đ, TC_02 Pass 5đ nhưng ThoiGianChay_ms = 3500 > 3000) -> hủy điểm TC_02, DiemTong = 5, DatDieuKienCode = false', () => {
    // Arrange
    const baiNop = {
      MaBaiNop: 'BN_004',
      MaHocSinh: 'HS_004',
      MaBaiTap: 'BT_ROBOT_01'
    };
    const danhSachKetQuaTest = [
      { MaTestCase: 'TC_01', TrongSoDiem: 5, ThoiGianChay_ms: 500, TrangThai: 'Pass' },
      { MaTestCase: 'TC_02', TrongSoDiem: 5, ThoiGianChay_ms: 3500, TrangThai: 'Pass' }
    ];

    // Act
    const ketQua = evaluateCodeSubmission(baiNop, danhSachKetQuaTest);

    // Assert
    assert.equal(ketQua.DiemTong, 5);
    assert.equal(ketQua.DatDieuKienCode, false);
    assert.equal(ketQua.TrangThaiBaiNop, 'CAN_SUA_CODE');
    assert.equal(ketQua.BuocTiepTheo, 'XLBN.03_SUA_VA_NOP_LAI');
    assert.ok(ketQua.DanhSachLogLoi.some((log) => log.includes('Time Limit Exceeded')));
  });

  it('UT-05: Lỗi biên dịch / Runtime Error (TrangThai = Error, 10đ) -> DiemTong = 0, DatDieuKienCode = false', () => {
    // Arrange
    const baiNop = {
      MaBaiNop: 'BN_005',
      MaHocSinh: 'HS_005',
      MaBaiTap: 'BT_ROBOT_01'
    };
    const danhSachKetQuaTest = [
      {
        MaTestCase: 'TC_01',
        TrongSoDiem: 10,
        ThoiGianChay_ms: 80,
        TrangThai: 'Error',
        LogLoi: 'SyntaxError at line 12'
      }
    ];

    // Act
    const ketQua = evaluateCodeSubmission(baiNop, danhSachKetQuaTest);

    // Assert
    assert.equal(ketQua.DiemTong, 0);
    assert.equal(ketQua.DatDieuKienCode, false);
    assert.equal(ketQua.TrangThaiBaiNop, 'CAN_SUA_CODE');
    assert.equal(ketQua.BuocTiepTheo, 'XLBN.03_SUA_VA_NOP_LAI');
    assert.ok(ketQua.DanhSachLogLoi.some((log) => log.includes('SyntaxError at line 12')));
  });

  it('UT-06: Cộng dồn số thực thập phân (3.33 Pass + 3.33 Fail + 3.34 Fail, nguongDiemDat: 5.0) -> DiemTong = 3.33, DatDieuKienCode = false', () => {
    // Arrange
    const baiNop = {
      MaBaiNop: 'BN_006',
      MaHocSinh: 'HS_006',
      MaBaiTap: 'BT_ROBOT_02'
    };
    const danhSachKetQuaTest = [
      { MaTestCase: 'TC_01', TrongSoDiem: 3.33, ThoiGianChay_ms: 150, TrangThai: 'Pass' },
      { MaTestCase: 'TC_02', TrongSoDiem: 3.33, ThoiGianChay_ms: 180, TrangThai: 'Fail', LogLoi: 'Cam bien hong ngoai sai nguong' },
      { MaTestCase: 'TC_03', TrongSoDiem: 3.34, ThoiGianChay_ms: 160, TrangThai: 'Fail', LogLoi: 'Khong dung dung vat can' }
    ];
    const cauHinh = { nguongDiemDat: 5.0 };

    // Act
    const ketQua = evaluateCodeSubmission(baiNop, danhSachKetQuaTest, cauHinh);

    // Assert
    assert.equal(ketQua.DiemTong, 3.33);
    assert.equal(ketQua.DatDieuKienCode, false);
    assert.equal(ketQua.TrangThaiBaiNop, 'CAN_SUA_CODE');
    assert.equal(ketQua.BuocTiepTheo, 'XLBN.03_SUA_VA_NOP_LAI');
  });

  it('UT-07: Validation — Thiếu MaBaiNop (chuỗi rỗng) -> ném lỗi Thieu thong tin dinh danh bai nop', () => {
    // Arrange
    const baiNop = {
      MaBaiNop: '',
      MaHocSinh: 'HS_007',
      MaBaiTap: 'BT_ROBOT_01'
    };
    const danhSachKetQuaTest = [
      { MaTestCase: 'TC_01', TrongSoDiem: 10, ThoiGianChay_ms: 100, TrangThai: 'Pass' }
    ];

    // Act & Assert
    assert.throws(
      () => evaluateCodeSubmission(baiNop, danhSachKetQuaTest),
      { message: 'Thieu thong tin dinh danh bai nop' }
    );
  });

  it('UT-08: Validation — Mảng danhSachKetQuaTest rỗng [] -> ném lỗi Danh sach ket qua Test Case khong duoc rong', () => {
    // Arrange
    const baiNop = {
      MaBaiNop: 'BN_008',
      MaHocSinh: 'HS_008',
      MaBaiTap: 'BT_ROBOT_01'
    };
    const danhSachKetQuaTest = [];

    // Act & Assert
    assert.throws(
      () => evaluateCodeSubmission(baiNop, danhSachKetQuaTest),
      { message: 'Danh sach ket qua Test Case khong duoc rong' }
    );
  });

  it('UT-09: Validation — Thời gian chạy âm (ThoiGianChay_ms = -50) -> ném lỗi ThoiGianChay_ms khong duoc nho hon 0', () => {
    // Arrange
    const baiNop = {
      MaBaiNop: 'BN_009',
      MaHocSinh: 'HS_009',
      MaBaiTap: 'BT_ROBOT_01'
    };
    const danhSachKetQuaTest = [
      { MaTestCase: 'TC_01', TrongSoDiem: 10, ThoiGianChay_ms: -50, TrangThai: 'Pass' }
    ];

    // Act & Assert
    assert.throws(
      () => evaluateCodeSubmission(baiNop, danhSachKetQuaTest),
      { message: 'ThoiGianChay_ms khong duoc nho hon 0' }
    );
  });

  it('UT-10: Validation — Tổng điểm tối đa của bộ Test Case bằng 0 (TrongSoDiem = 0) -> ném lỗi Tong TrongSoDiem cua bo Test Case phai lon hon 0', () => {
    // Arrange
    const baiNop = {
      MaBaiNop: 'BN_010',
      MaHocSinh: 'HS_010',
      MaBaiTap: 'BT_ROBOT_01'
    };
    const danhSachKetQuaTest = [
      { MaTestCase: 'TC_01', TrongSoDiem: 0, ThoiGianChay_ms: 100, TrangThai: 'Pass' },
      { MaTestCase: 'TC_02', TrongSoDiem: 0, ThoiGianChay_ms: 120, TrangThai: 'Pass' }
    ];

    // Act & Assert
    assert.throws(
      () => evaluateCodeSubmission(baiNop, danhSachKetQuaTest),
      { message: 'Tong TrongSoDiem cua bo Test Case phai lon hon 0' }
    );
  });
});
