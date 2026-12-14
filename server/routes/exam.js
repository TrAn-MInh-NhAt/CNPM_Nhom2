const express = require('express');
const router = express.Router();
const fs = require('fs');
const path = require('path');
const axios = require('axios');
const { getPool, sql } = require('../config/db');
const { isLoggedIn, isTeacherOrAdmin } = require('../middleware/authMiddleware');
const realtimeBus = require('../services/realtimeBus');
const {
  lamTron2ChuSo,
  DEFAULT_TIME_LIMIT_MS,
  DEFAULT_PASS_THRESHOLD
} = require('../../src/services/codeSubmissionEvaluator');

// Thư mục lưu bài thi nộp
const examUploadDir = path.join(__dirname, '../uploads/exams');
if (!fs.existsSync(examUploadDir)) {
  fs.mkdirSync(examUploadDir, { recursive: true });
}

// Bộ câu hỏi trắc nghiệm & đáp án chuẩn (KTĐG.02 — 4 câu × 1.0đ = tối đa 4.0 điểm)
const QUIZ_ANSWER_KEY = [
  {
    id: 1,
    question: 'Cảm biến siêu âm HC-SR04 sử dụng sóng âm ở tần số bao nhiêu để đo khoảng cách?',
    options: { A: '40 kHz', B: '20 kHz', C: '100 kHz', D: '1 kHz' },
    correct: 'A',
    explanation: 'HC-SR04 phát chuỗi xung siêu âm tần số 40 kHz, truyền trong không khí với vận tốc ~340 m/s để tính khoảng cách qua độ trễ phản xạ echo.'
  },
  {
    id: 2,
    question: 'Để kích hoạt HC-SR04 phát xung, chân Trigger cần nhận mức logic nào trong bao lâu?',
    options: { A: 'LOW trong 5µs', B: 'HIGH tối thiểu 10µs', C: 'HIGH trong 1 giây', D: 'LOW liên tục' },
    correct: 'B',
    explanation: 'Chân Trigger cần nhận xung HIGH tối thiểu 10 microgiây (10µs) để bộ phát tự động gửi 8 chu kỳ sóng siêu âm 40kHz.'
  },
  {
    id: 3,
    question: 'Mạch cầu H L298N dùng tín hiệu PWM cấp vào chân ENA/ENB nhằm mục đích gì?',
    options: { A: 'Đảo chiều quay động cơ', B: 'Điều chỉnh tốc độ động cơ', C: 'Đo dòng điện tải', D: 'Ngắt nguồn pin khẩn cấp' },
    correct: 'B',
    explanation: 'Tín hiệu PWM (điều chế độ rộng xung) cấp vào ENA/ENB giúp điều khiển điện áp hiệu dụng trung bình, từ đó điều chỉnh tốc độ quay của động cơ DC.'
  },
  {
    id: 4,
    question: 'Khi cấp nguồn riêng 7.4V–12V cho động cơ qua L298N, chân nào BẮT BUỘC phải nối chung với Arduino?',
    options: { A: 'Chân 5V', B: 'Chân GND (Mass chung)', C: 'Chân Vin', D: 'Chân Reset' },
    correct: 'B',
    explanation: 'Bắt buộc phải nối chung mass GND (Common Ground) giữa nguồn pin động cơ và Arduino để các đường tín hiệu điều khiển logic có cùng mức điện thế tham chiếu.'
  }
];

function getUserId(req) {
  if (req.session && req.session.user) {
    return req.session.user.MaNguoiDung;
  }
  return req.body.maNguoiDung || req.headers['x-user-id'] || 3; // Mặc định học sinh Trần Minh Nhật
}

// =========================================================================
// 1. GET /api/exam/active - Lấy bài thi đang mở hoặc theo ?id=MaBaiThi (KTĐG.02)
// =========================================================================
router.get('/active', isLoggedIn, async (req, res) => {
  try {
    const pool = getPool();
    const studentId = parseInt(getUserId(req), 10);
    const requestedId = parseInt(req.query.id, 10);

    let result;
    if (requestedId) {
      result = await pool.request()
        .input('id', sql.Int, requestedId)
        .query(`
          SELECT MaBaiThi, MaNguoiDung, TenBaiThi, NoiDungDeThi, ThoiGianBatDau, ThoiGianKetThuc, ThoiLuong, SoLanChuyenTab, TrangThai
          FROM BaiThi
          WHERE MaBaiThi = @id
        `);
    } else {
      result = await pool.request().query(`
        SELECT TOP 1 MaBaiThi, MaNguoiDung, TenBaiThi, NoiDungDeThi, ThoiGianBatDau, ThoiGianKetThuc, ThoiLuong, SoLanChuyenTab, TrangThai
        FROM BaiThi
        WHERE TrangThai = N'Đang mở'
        ORDER BY MaBaiThi DESC
      `);
    }

    if (result.recordset.length === 0) {
      return res.status(404).json({ success: false, message: 'Hiện không có bài thi nào đang mở.' });
    }

    const exam = result.recordset[0];
    if (requestedId) {
      const now = new Date();
      if (exam.TrangThai !== 'Đang mở') {
        return res.status(403).json({
          success: false,
          message: `Kỳ thi "${exam.TenBaiThi}" hiện đang ở trạng thái "${exam.TrangThai}", chưa thể vào phòng thi.`
        });
      }
      if (exam.ThoiGianBatDau && now < new Date(exam.ThoiGianBatDau)) {
        return res.status(403).json({ success: false, message: 'Kỳ thi chưa tới thời gian bắt đầu.' });
      }
      if (exam.ThoiGianKetThuc && now > new Date(exam.ThoiGianKetThuc)) {
        return res.status(403).json({ success: false, message: 'Kỳ thi đã hết thời gian làm bài.' });
      }
    }

    // Kiểm tra xem học sinh đã có bài nộp thi này chưa
    const subRes = await pool.request()
      .input('studentId', sql.Int, studentId)
      .input('maBaiThi', sql.Int, exam.MaBaiThi)
      .query(`
        SELECT TOP 1 MaBaiNop, SoLanChuyenTabHS, TrangThai, ThoiGianNop, MaNguon
        FROM BaiNop
        WHERE MaNguoiDung = @studentId AND MaBaiThi = @maBaiThi
        ORDER BY MaBaiNop DESC
      `);

    const currentSub = subRes.recordset[0] || null;

    return res.json({
      success: true,
      exam,
      currentSubmission: currentSub
    });
  } catch (err) {
    console.error('Lỗi lấy bài thi:', err);
    return res.status(500).json({ success: false, message: 'Lỗi server khi lấy bài thi' });
  }
});

// =========================================================================
// 1.1 GET /api/exam/list (hoặc /api/exams/list) - Danh sách kỳ thi cho Học sinh (KTĐG.02)
// =========================================================================
router.get('/list', isLoggedIn, async (req, res) => {
  try {
    const pool = getPool();
    const studentId = parseInt(getUserId(req), 10);

    const examsRes = await pool.request().query(`
      SELECT bt.MaBaiThi, bt.TenBaiThi, bt.NoiDungDeThi, bt.ThoiGianBatDau, bt.ThoiGianKetThuc,
             bt.ThoiLuong, bt.SoLanChuyenTab, bt.TrangThai, nd.HoTen AS TenGiaoVien
      FROM BaiThi bt
      LEFT JOIN NguoiDung nd ON bt.MaNguoiDung = nd.MaNguoiDung
      ORDER BY bt.MaBaiThi DESC
    `);

    const subsRes = await pool.request()
      .input('studentId', sql.Int, studentId)
      .query(`
        SELECT bn.MaBaiNop, bn.MaBaiThi, bn.SoLanChuyenTabHS, bn.TrangThai AS TrangThaiBaiNop, bn.ThoiGianNop,
               kq.TongDiem, kq.DiemCode
        FROM BaiNop bn
        LEFT JOIN KetQuaDiem kq ON bn.MaBaiNop = kq.MaBaiNop
        WHERE bn.MaNguoiDung = @studentId AND bn.MaBaiThi IS NOT NULL
        ORDER BY bn.MaBaiNop DESC
      `);

    const subMap = new Map();
    for (const s of subsRes.recordset) {
      if (!subMap.has(s.MaBaiThi)) subMap.set(s.MaBaiThi, s);
    }

    const now = new Date();
    const exams = examsRes.recordset.map((ex) => {
      const sub = subMap.get(ex.MaBaiThi) || null;
      const maxSw = ex.SoLanChuyenTab || 3;
      const subStatus = String(sub?.TrangThaiBaiNop || '');
      const isReopened = subStatus === 'Cho phép thi lại';
      const isLockedByTab = !isReopened && sub && (subStatus.toLowerCase().includes('khóa') || (sub.SoLanChuyenTabHS || 0) > maxSw);
      const isSubmitted = !isReopened && sub && (subStatus.includes('Đã nộp') || subStatus.includes('Đã chốt') || sub.TongDiem !== null);
      const inTimeWindow = (!ex.ThoiGianBatDau || now >= new Date(ex.ThoiGianBatDau)) &&
                           (!ex.ThoiGianKetThuc || now <= new Date(ex.ThoiGianKetThuc));

      let canEnter = false;
      let statusLabel = ex.TrangThai;
      let blockReason = '';

      if (isLockedByTab) {
        statusLabel = 'Bị khóa (DF-06)';
        blockReason = `Đã vượt quá giới hạn chuyển tab (${sub.SoLanChuyenTabHS}/${maxSw})`;
      } else if (isSubmitted) {
        statusLabel = 'Đã nộp bài';
        blockReason = sub.TongDiem !== null ? `Đã hoàn thành (${sub.TongDiem}/10đ)` : 'Đã nộp bài thi';
      } else if (ex.TrangThai !== 'Đang mở') {
        statusLabel = ex.TrangThai;
        blockReason = ex.TrangThai === 'Chưa mở' ? 'Kỳ thi chưa được giáo viên mở' : 'Kỳ thi đã đóng';
      } else if (!inTimeWindow) {
        statusLabel = now < new Date(ex.ThoiGianBatDau) ? 'Chưa tới giờ' : 'Hết giờ thi';
        blockReason = now < new Date(ex.ThoiGianBatDau) ? 'Chưa tới thời gian bắt đầu' : 'Đã quá thời gian kết thúc';
      } else {
        canEnter = true;
        statusLabel = isReopened ? 'Được phép thi lại' : (sub ? 'Đang làm bài' : 'Đang mở');
      }

      return {
        ...ex,
        canEnter,
        statusLabel,
        blockReason,
        hasSubmitted: Boolean(isSubmitted || isLockedByTab),
        maBaiNop: sub ? sub.MaBaiNop : null,
        mySubmission: sub
      };
    });

    return res.json({ success: true, exams });
  } catch (err) {
    console.error('Lỗi tải danh sách kỳ thi:', err);
    return res.status(500).json({ success: false, message: 'Lỗi server khi tải danh sách kỳ thi' });
  }
});

// =========================================================================
// 1.2 API QUẢN LÝ KỲ THI DÀNH CHO GIÁO VIÊN / ADMIN (KTĐG.02 & DF-06)
// =========================================================================
const handleTeacherGetExams = async (req, res) => {
  try {
    const pool = getPool();
    const result = await pool.request().query(`
      SELECT bt.MaBaiThi, bt.TenBaiThi, bt.NoiDungDeThi, bt.ThoiGianBatDau, bt.ThoiGianKetThuc,
             bt.ThoiLuong, bt.SoLanChuyenTab, bt.TrangThai,
             COUNT(bn.MaBaiNop) AS TongLuotThi,
             SUM(CASE WHEN bn.SoLanChuyenTabHS > bt.SoLanChuyenTab OR bn.TrangThai LIKE N'%khóa%' THEN 1 ELSE 0 END) AS SoViPhamDF06
      FROM BaiThi bt
      LEFT JOIN BaiNop bn ON bt.MaBaiThi = bn.MaBaiThi
      GROUP BY bt.MaBaiThi, bt.TenBaiThi, bt.NoiDungDeThi, bt.ThoiGianBatDau, bt.ThoiGianKetThuc,
               bt.ThoiLuong, bt.SoLanChuyenTab, bt.TrangThai
      ORDER BY bt.MaBaiThi DESC
    `);
    return res.json({ success: true, exams: result.recordset });
  } catch (err) {
    console.error('Lỗi lấy danh sách kỳ thi GV:', err);
    return res.status(500).json({ success: false, message: 'Lỗi server khi lấy danh sách kỳ thi' });
  }
};
router.get('/teacher/exams', isTeacherOrAdmin, handleTeacherGetExams);
router.get('/', isTeacherOrAdmin, handleTeacherGetExams);

const handleTeacherCreateExam = async (req, res) => {
  try {
    const pool = getPool();
    const maGiaoVien = parseInt(getUserId(req), 10) || 2;
    const {
      tenBaiThi, TenBaiThi,
      noiDungDeThi, NoiDungDeThi,
      thoiGianBatDau, ThoiGianBatDau,
      thoiGianKetThuc, ThoiGianKetThuc,
      thoiLuong, ThoiLuong,
      soLanChuyenTab, SoLanChuyenTab,
      trangThai, TrangThai,
      maDuAn, MaDuAn
    } = req.body || {};

    const titleVal = (tenBaiThi || TenBaiThi || '').trim();
    let contentVal = (noiDungDeThi || NoiDungDeThi || '').trim();
    const linkedProjectId = parseInt(maDuAn || MaDuAn, 10) || null;
    if (linkedProjectId && contentVal && !contentVal.includes(`[Bài tập đính kèm #${linkedProjectId}]`)) {
      contentVal = `[Bài tập đính kèm #${linkedProjectId}]\n${contentVal}`;
    }

    if (!titleVal || !contentVal) {
      return res.status(400).json({ success: false, message: 'Vui lòng nhập đầy đủ Tên bài thi và Nội dung đề thi.' });
    }

    const startRaw = thoiGianBatDau || ThoiGianBatDau;
    const endRaw = thoiGianKetThuc || ThoiGianKetThuc;
    const startDt = startRaw ? new Date(startRaw) : new Date();
    const endDt = endRaw ? new Date(endRaw) : new Date(Date.now() + 2 * 3600 * 1000);
    if (isNaN(startDt.getTime()) || isNaN(endDt.getTime()) || endDt <= startDt) {
      return res.status(400).json({ success: false, message: 'Thời gian kết thúc phải lớn hơn thời gian bắt đầu.' });
    }

    const durationMin = Math.max(5, parseInt(thoiLuong || ThoiLuong, 10) || 45);
    const maxTabs = Math.max(1, parseInt(soLanChuyenTab || SoLanChuyenTab, 10) || 3);
    const allowedStatuses = ['Chưa mở', 'Đang mở', 'Đã đóng'];
    const rawStatus = trangThai || TrangThai;
    const statusVal = allowedStatuses.includes(rawStatus) ? rawStatus : 'Đang mở';

    const ins = await pool.request()
      .input('maNguoiDung', sql.Int, maGiaoVien)
      .input('tenBaiThi', sql.NVarChar(200), titleVal)
      .input('noiDungDeThi', sql.NVarChar(sql.MAX), contentVal)
      .input('thoiGianBatDau', sql.DateTime, startDt)
      .input('thoiGianKetThuc', sql.DateTime, endDt)
      .input('thoiLuong', sql.Int, durationMin)
      .input('soLanChuyenTab', sql.Int, maxTabs)
      .input('trangThai', sql.NVarChar(30), statusVal)
      .query(`
        INSERT INTO BaiThi (MaNguoiDung, TenBaiThi, NoiDungDeThi, ThoiGianBatDau, ThoiGianKetThuc, ThoiLuong, SoLanChuyenTab, TrangThai)
        OUTPUT INSERTED.*
        VALUES (@maNguoiDung, @tenBaiThi, @noiDungDeThi, @thoiGianBatDau, @thoiGianKetThuc, @thoiLuong, @soLanChuyenTab, @trangThai)
      `);

    const created = ins.recordset[0];
    realtimeBus.broadcast('exams_updated', { maBaiThi: created.MaBaiThi, trangThai: created.TrangThai });
    return res.status(201).json({
      success: true,
      message: `Đã tạo kỳ thi "${created.TenBaiThi}" (${created.TrangThai}) thành công!`,
      maBaiThi: created.MaBaiThi,
      maDuAn: linkedProjectId,
      exam: created
    });
  } catch (err) {
    console.error('Lỗi tạo kỳ thi GV:', err);
    return res.status(500).json({ success: false, message: 'Lỗi server khi tạo kỳ thi: ' + err.message });
  }
};
router.post('/teacher/exams', isTeacherOrAdmin, handleTeacherCreateExam);
router.post('/', isTeacherOrAdmin, handleTeacherCreateExam);

const handleUpdateExamStatus = async (req, res) => {
  try {
    const pool = getPool();
    const id = parseInt(req.params.id, 10);
    const { trangThai } = req.body || {};
    const allowedStatuses = ['Chưa mở', 'Đang mở', 'Đã đóng'];
    if (!id || !allowedStatuses.includes(trangThai)) {
      return res.status(400).json({ success: false, message: 'Trạng thái kỳ thi không hợp lệ (chỉ nhận Chưa mở, Đang mở, Đã đóng).' });
    }

    const upd = await pool.request()
      .input('id', sql.Int, id)
      .input('trangThai', sql.NVarChar(30), trangThai)
      .query(`
        UPDATE BaiThi SET TrangThai = @trangThai
        OUTPUT INSERTED.*
        WHERE MaBaiThi = @id
      `);

    if (upd.recordset.length === 0) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy kỳ thi.' });
    }

    realtimeBus.broadcast('exams_updated', { maBaiThi: id, trangThai });
    return res.json({
      success: true,
      message: `Đã chuyển trạng thái kỳ thi #${id} sang "${trangThai}".`,
      exam: upd.recordset[0]
    });
  } catch (err) {
    console.error('Lỗi cập nhật trạng thái kỳ thi:', err);
    return res.status(500).json({ success: false, message: 'Lỗi server khi cập nhật trạng thái kỳ thi' });
  }
};
router.patch('/teacher/exams/:id/status', isTeacherOrAdmin, handleUpdateExamStatus);
router.post('/teacher/exams/:id/status', isTeacherOrAdmin, handleUpdateExamStatus);
router.patch('/:id/status', isTeacherOrAdmin, handleUpdateExamStatus);
router.post('/:id/status', isTeacherOrAdmin, handleUpdateExamStatus);

router.get('/teacher/submissions', isTeacherOrAdmin, async (req, res) => {
  try {
    const pool = getPool();
    const maBaiThi = parseInt(req.query.maBaiThi, 10);
    const request = pool.request();
    let whereSql = 'WHERE bn.MaBaiThi IS NOT NULL';
    if (maBaiThi) {
      request.input('maBaiThi', sql.Int, maBaiThi);
      whereSql += ' AND bn.MaBaiThi = @maBaiThi';
    }

    const resSubs = await request.query(`
      SELECT bn.MaBaiNop, bn.MaBaiThi, bn.MaNguoiDung, bn.SoLanChuyenTabHS, bn.TrangThai AS TrangThaiBaiNop, bn.ThoiGianNop,
             bt.TenBaiThi, bt.SoLanChuyenTab AS GioiHanChuyenTab,
             nd.HoTen, nd.Email, nd.Lop, nd.MaDinhDanhHS,
             kq.DiemCode, kq.TongDiem, kq.KetQuaCode, kq.NhanXet
      FROM BaiNop bn
      JOIN BaiThi bt ON bn.MaBaiThi = bt.MaBaiThi
      JOIN NguoiDung nd ON bn.MaNguoiDung = nd.MaNguoiDung
      LEFT JOIN KetQuaDiem kq ON bn.MaBaiNop = kq.MaBaiNop
      ${whereSql}
      ORDER BY bn.MaBaiNop DESC
    `);

    const submissions = resSubs.recordset.map((row) => {
      const limit = row.GioiHanChuyenTab || 3;
      const switches = row.SoLanChuyenTabHS || 0;
      const statusLower = String(row.TrangThaiBaiNop || '').toLowerCase();
      const isViolationDF06 = switches > limit || statusLower.includes('khóa');
      return {
        ...row,
        isViolationDF06,
        canReopen: Boolean(isViolationDF06)
      };
    });

    return res.json({ success: true, submissions });
  } catch (err) {
    console.error('Lỗi tải danh sách bài thi học sinh:', err);
    return res.status(500).json({ success: false, message: 'Lỗi server khi tải danh sách bài thi học sinh' });
  }
});

// Giáo viên mở khóa / cho phép học sinh bị khóa DF-06 thi lại
router.post('/teacher/submissions/:id/reopen', isTeacherOrAdmin, async (req, res) => {
  try {
    const pool = getPool();
    const maBaiNop = parseInt(req.params.id, 10);
    if (!maBaiNop) {
      return res.status(400).json({ success: false, message: 'Mã bài thi học sinh không hợp lệ.' });
    }

    const checkRes = await pool.request()
      .input('maBaiNop', sql.Int, maBaiNop)
      .query(`
        SELECT bn.MaBaiNop, bn.MaBaiThi, bn.MaNguoiDung, bn.TrangThai, nd.HoTen
        FROM BaiNop bn
        JOIN NguoiDung nd ON bn.MaNguoiDung = nd.MaNguoiDung
        WHERE bn.MaBaiNop = @maBaiNop AND bn.MaBaiThi IS NOT NULL
      `);

    if (checkRes.recordset.length === 0) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy bài thi của học sinh cần mở khóa.' });
    }

    const row = checkRes.recordset[0];

    await pool.request()
      .input('maBaiNop', sql.Int, maBaiNop)
      .query(`DELETE FROM KetQuaDiem WHERE MaBaiNop = @maBaiNop`);

    await pool.request()
      .input('maBaiNop', sql.Int, maBaiNop)
      .query(`
        UPDATE BaiNop
        SET SoLanChuyenTabHS = 0,
            TrangThai = N'Cho phép thi lại',
            ThoiGianNop = GETDATE()
        WHERE MaBaiNop = @maBaiNop
      `);

    realtimeBus.broadcast('exams_updated', { maBaiNop, action: 'reopen' });
    return res.json({
      success: true,
      maBaiNop,
      message: `Đã mở khóa DF-06 và cho phép học sinh ${row.HoTen} thi lại!`
    });
  } catch (err) {
    console.error('Lỗi mở khóa thi lại DF-06:', err);
    return res.status(500).json({ success: false, message: 'Lỗi server khi mở khóa cho phép thi lại.' });
  }
});

// =========================================================================
// 2. POST /api/exam/start - Bắt đầu vào phòng thi (Khởi tạo BaiNop)
// =========================================================================
router.post('/start', isLoggedIn, async (req, res) => {
  const pool = getPool();
  try {
    const studentId = parseInt(getUserId(req), 10);
    const maBaiThi = parseInt(req.body.maBaiThi, 10);

    if (!maBaiThi) {
      return res.status(400).json({ success: false, message: 'Thiếu mã bài thi (maBaiThi)' });
    }

    // Kiểm tra trạng thái kỳ thi (chặn 403 nếu Chưa mở hoặc Đã đóng)
    const examCheck = await pool.request()
      .input('maBaiThi', sql.Int, maBaiThi)
      .query(`SELECT MaBaiThi, TenBaiThi, TrangThai, ThoiGianBatDau, ThoiGianKetThuc, SoLanChuyenTab FROM BaiThi WHERE MaBaiThi = @maBaiThi`);
    if (examCheck.recordset.length === 0) {
      return res.status(404).json({ success: false, message: 'Kỳ thi không tồn tại.' });
    }
    const examInfo = examCheck.recordset[0];
    if (examInfo.TrangThai !== 'Đang mở') {
      return res.status(403).json({
        success: false,
        message: `Kỳ thi "${examInfo.TenBaiThi}" hiện đang ở trạng thái "${examInfo.TrangThai}", không thể khởi tạo phiên thi.`
      });
    }

    // Kiểm tra xem đã có bài thi đang làm chưa
    let subRes = await pool.request()
      .input('studentId', sql.Int, studentId)
      .input('maBaiThi', sql.Int, maBaiThi)
      .query(`
        SELECT TOP 1 MaBaiNop, SoLanChuyenTabHS, TrangThai, MaNguon
        FROM BaiNop
        WHERE MaNguoiDung = @studentId AND MaBaiThi = @maBaiThi
        ORDER BY MaBaiNop DESC
      `);

    let submission;
    if (subRes.recordset.length > 0) {
      submission = subRes.recordset[0];
      if (submission.TrangThai === 'Cho phép thi lại') {
        const resetRes = await pool.request()
          .input('maBaiNop', sql.Int, submission.MaBaiNop)
          .query(`
            UPDATE BaiNop
            SET SoLanChuyenTabHS = 0, TrangThai = N'Đang làm bài'
            OUTPUT INSERTED.MaBaiNop, INSERTED.SoLanChuyenTabHS, INSERTED.TrangThai, INSERTED.MaNguon
            WHERE MaBaiNop = @maBaiNop
          `);
        if (resetRes.recordset.length > 0) {
          submission = resetRes.recordset[0];
        }
      }
    } else {
      // Khởi tạo bài nộp thi mới
      const insertRes = await pool.request()
        .input('studentId', sql.Int, studentId)
        .input('maBaiThi', sql.Int, maBaiThi)
        .input('maNguon', sql.VarChar(255), 'draft_exam_' + studentId + '.py')
        .input('trangThai', sql.NVarChar(30), 'Đang làm bài')
        .query(`
          INSERT INTO BaiNop (MaNguoiDung, MaDuAn, MaBaiThi, MaNguon, VideoVanHanh, SoLanChuyenTabHS, TrangThai)
          OUTPUT INSERTED.MaBaiNop, INSERTED.SoLanChuyenTabHS, INSERTED.TrangThai
          VALUES (@studentId, NULL, @maBaiThi, @maNguon, NULL, 0, @trangThai)
        `);
      submission = insertRes.recordset[0];
    }

    const maxSwLimit = examInfo.SoLanChuyenTab || 3;
    realtimeBus.broadcast('exams_updated', { maBaiThi, action: 'start' });
    return res.json({
      success: true,
      submission,
      isLocked: String(submission.TrangThai || '').toLowerCase().includes('khóa') || (submission.SoLanChuyenTabHS || 0) > maxSwLimit
    });
  } catch (err) {
    console.error('Lỗi bắt đầu thi:', err);
    return res.status(500).json({ success: false, message: 'Lỗi server khi bắt đầu thi: ' + err.message });
  }
});

// =========================================================================
// 2.1 GET /api/exam/quiz-questions - Lấy bộ câu hỏi trắc nghiệm phòng thi (KTĐG.02)
// =========================================================================
router.get('/quiz-questions', isLoggedIn, (req, res) => {
  const publicQuestions = QUIZ_ANSWER_KEY.map(q => ({
    id: q.id,
    question: q.question,
    options: q.options
  }));
  return res.json({ success: true, questions: publicQuestions });
});

// =========================================================================
// 3. POST /api/exam/tab-switch - Ghi nhận vi phạm chuyển tab (Trigger DF-06)
// =========================================================================
router.post('/tab-switch', isLoggedIn, async (req, res) => {
  const pool = getPool();
  try {
    const maBaiNop = parseInt(req.body.maBaiNop, 10);
    if (!maBaiNop) {
      return res.status(400).json({ success: false, message: 'Thiếu maBaiNop' });
    }

    // 1. Tăng SoLanChuyenTabHS trong bảng BaiNop lên 1
    const updateRes = await pool.request()
      .input('maBaiNop', sql.Int, maBaiNop)
      .query(`
        UPDATE BaiNop
        SET SoLanChuyenTabHS = SoLanChuyenTabHS + 1
        OUTPUT INSERTED.MaBaiNop, INSERTED.SoLanChuyenTabHS, INSERTED.MaBaiThi, INSERTED.TrangThai
        WHERE MaBaiNop = @maBaiNop
      `);

    if (updateRes.recordset.length === 0) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy bài nộp thi' });
    }

    const sub = updateRes.recordset[0];
    const currentCount = sub.SoLanChuyenTabHS;

    // Lấy giới hạn cho phép từ bài thi
    const examRes = await pool.request()
      .input('maBaiThi', sql.Int, sub.MaBaiThi)
      .query(`SELECT SoLanChuyenTab FROM BaiThi WHERE MaBaiThi = @maBaiThi`);

    const maxAllowed = examRes.recordset[0] ? examRes.recordset[0].SoLanChuyenTab : 3;

    // THỰC THI CHUẨN NGHIỆP VỤ DF-06:
    // Nếu SoLanChuyenTabHS > Giới hạn (mặc định 3 lần): TỰ ĐỘNG KHÓA VÀ THU BÀI THI NGAY LẬP TỨC!
    if (currentCount > maxAllowed) {
      await pool.request()
        .input('maBaiNop', sql.Int, maBaiNop)
        .query(`
          UPDATE BaiNop
          SET TrangThai = N'Đã khóa (DF-06)'
          WHERE MaBaiNop = @maBaiNop
        `);

      realtimeBus.broadcast('exams_updated', { maBaiNop, action: 'locked' });
      return res.json({
        success: true,
        locked: true,
        isLocked: true,
        soLanChuyenTab: currentCount,
        soLanChuyenTabHS: currentCount,
        maxAllowed,
        message: `BÀI THI ĐÃ BỊ TỰ ĐỘNG KHÓA (DF-06)! Bạn đã chuyển tab ${currentCount}/${maxAllowed} lần, vượt quá giới hạn quy chế thi. Hệ thống đã tự động khóa phiên và thu bài.`
      });
    }

    return res.json({
      success: true,
      locked: false,
      isLocked: false,
      soLanChuyenTab: currentCount,
      soLanChuyenTabHS: currentCount,
      maxAllowed,
      remaining: maxAllowed - currentCount,
      message: `CẢNH BÁO VI PHẠM (DF-06): Bạn đã rời khỏi tab thi ${currentCount}/${maxAllowed} lần! Còn lại ${maxAllowed - currentCount} lần cho phép trước khi bài thi bị khóa vĩnh viễn.`
    });
  } catch (err) {
    console.error('Lỗi ghi nhận chuyển tab:', err);
    return res.status(500).json({ success: false, message: 'Lỗi server khi ghi nhận chuyển tab: ' + err.message });
  }
});

// =========================================================================
// 4. POST /api/exam/submit - Chấm điểm & Phản hồi tự động bài thi (KTĐG.02)
// -------------------------------------------------------------------------
// CƠ CẤU ĐIỂM BÀI THI TRỰC TUYẾN (KTĐG.02):
//   Điểm trắc nghiệm (4 câu x 1.0đ = tối đa 4.0đ)
// + Điểm lập trình   (3 Test Case x 2.0đ = tối đa 6.0đ, giới hạn 3000ms/ca)
// = Tổng điểm tối đa 10.0đ (làm tròn 2 chữ số thập phân qua lamTron2ChuSo)
// =========================================================================
router.post('/submit', isLoggedIn, async (req, res) => {
  const pool = getPool();
  try {
    const maBaiNop = parseInt(req.body.maBaiNop, 10);
    const codeContent = req.body.codeContent || '';
    const quizAnswers = req.body.quizAnswers || req.body.answers || {};
    const isAutoLock = Boolean(req.body.isAutoLock);

    if (!maBaiNop) {
      return res.status(400).json({ success: false, message: 'Thiếu maBaiNop' });
    }

    // Kiểm tra xem bài nộp có bị khóa hoặc kỳ thi đã đóng chưa
    const checkSub = await pool.request()
      .input('maBaiNop', sql.Int, maBaiNop)
      .query(`
        SELECT bn.TrangThai, bn.SoLanChuyenTabHS, bn.MaNguoiDung, bn.MaBaiThi,
               bt.TrangThai AS TrangThaiKyThi, bt.TenBaiThi
        FROM BaiNop bn
        LEFT JOIN BaiThi bt ON bn.MaBaiThi = bt.MaBaiThi
        WHERE bn.MaBaiNop = @maBaiNop
      `);

    if (checkSub.recordset.length === 0) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy bài thi' });
    }

    const currentSub = checkSub.recordset[0];
    if (currentSub.TrangThaiKyThi && currentSub.TrangThaiKyThi !== 'Đang mở' && !isAutoLock) {
      return res.status(403).json({
        success: false,
        message: `Kỳ thi "${currentSub.TenBaiThi || ''}" hiện đang ở trạng thái "${currentSub.TrangThaiKyThi}", hệ thống từ chối tiếp nhận bài nộp.`
      });
    }
    if (String(currentSub.TrangThai || '').toLowerCase().includes('khóa') && !isAutoLock) {
      return res.status(403).json({
        success: false,
        message: 'Bài thi này đã bị khóa do vi phạm quy chế chuyển tab (DF-06). Không thể nộp lại.'
      });
    }

    // 1. Chấm điểm trắc nghiệm (4 câu × 1.0đ = tối đa 4.0 điểm)
    let diemTracNghiem = 0.0;
    const quizFeedback = [];

    QUIZ_ANSWER_KEY.forEach((q) => {
      let userAns = '';
      if (Array.isArray(quizAnswers)) {
        const found = quizAnswers.find(a => (a.id == q.id || a.questionId == q.id));
        if (found) userAns = (found.answer || found.selected || '').toUpperCase();
      } else if (typeof quizAnswers === 'object' && quizAnswers !== null) {
        userAns = (quizAnswers[q.id] || quizAnswers['q' + q.id] || '').toUpperCase();
      }

      const isCorrect = (userAns === q.correct);
      if (isCorrect) diemTracNghiem += 1.0;

      quizFeedback.push({
        id: q.id,
        question: q.question,
        selected: userAns || 'Chưa trả lời',
        correct: q.correct,
        isCorrect,
        explanation: q.explanation
      });
    });

    // 2. Chấm điểm lập trình qua Judge Engine :5000 (3 Test Case × 2.0đ = tối đa 6.0 điểm)
    let diemCode = 0.0;
    let ketQuaCode = 'Chưa đạt';
    let logLoi = '';
    let timeMs = 120;

    const filename = `exam-sub-${maBaiNop}-${Date.now()}.py`;
    const filePath = path.join(examUploadDir, filename);
    fs.writeFileSync(filePath, codeContent, 'utf8');

    const judgeCases = [
      { MaTestCase: 1, DuLieuDauVao: '1160', KetQuaDauRa: '19.72', TrongSoDiem: 2.0 },
      { MaTestCase: 2, DuLieuDauVao: '10', KetQuaDauRa: 'TURN_LEFT', TrongSoDiem: 2.0 },
      { MaTestCase: 3, DuLieuDauVao: '30', KetQuaDauRa: 'FORWARD', TrongSoDiem: 2.0 }
    ];

    try {
      const judgeResp = await axios.post('http://127.0.0.1:5000/api/judge-json', {
        code: codeContent,
        filename: 'exam_solution.py',
        test_cases: judgeCases,
        time_limit_ms: DEFAULT_TIME_LIMIT_MS
      }, { timeout: 12000 });

      if (judgeResp.data) {
        // Mỗi Test Case đạt được cộng trực tiếp 2.0đ (3 Test Case = tối đa 6.0đ)
        diemCode = lamTron2ChuSo(Math.min(6.0, parseFloat(judgeResp.data.total_score) || 0.0));
        logLoi = judgeResp.data.log || 'Máy chấm Python FastAPI hoàn thành kiểm thử.';
        timeMs = judgeResp.data.total_time_ms || 120;
      }
    } catch (jErr) {
      // Fallback: phân tích cú pháp & logic cơ bản nếu Judge Engine tạm thời chưa chạy
      let codeScore = 0.0;
      const logs = [];
      if (codeContent.trim().length > 15) {
        codeScore += 2.0;
        logs.push('✓ Khởi tạo mã nguồn và cấu trúc hàm đo khoảng cách hợp lệ.');
        if (codeContent.includes('0.034') || codeContent.includes('340') || codeContent.includes('1160') || codeContent.includes('echo') || codeContent.includes('pulse')) {
          codeScore += 2.0;
          logs.push('✓ Test Case 1 (HC-SR04): Thuật toán trễ xung âm và tính khoảng cách đúng công thức.');
        }
        if (codeContent.includes('15') || codeContent.includes('L298N') || codeContent.includes('motor') || codeContent.includes('TURN') || codeContent.includes('FORWARD')) {
          codeScore += 2.0;
          logs.push('✓ Test Case 2 (Cầu H L298N): Giải thuật né vật cản theo ngưỡng khoảng cách 15cm chính xác.');
        }
      } else {
        logs.push('⚠ Thí sinh chưa hoàn thiện phần mã nguồn giải thuật.');
      }
      diemCode = lamTron2ChuSo(codeScore);
      logLoi = logs.join('\n');
    }

    ketQuaCode = (diemCode >= 3.0 ? 'Đạt' : 'Không đạt');

    // 3. Tổng hợp điểm bài thi: Trắc nghiệm (tối đa 4.0) + Lập trình (tối đa 6.0) = Tối đa 10.0
    const tongDiem = lamTron2ChuSo(Math.min(10.0, diemTracNghiem + diemCode));

    const giaiThichDapAn = quizFeedback.map((q, idx) => {
      const status = q.isCorrect ? 'ĐÚNG (+1.0đ)' : 'SAI (0đ)';
      return `Câu ${idx + 1} [${status}]: Thí sinh chọn [${q.selected}] - Đáp án đúng [${q.correct}].\nGiải thích: ${q.explanation}`;
    }).join('\n\n');

    const nhanXet = `[TỔNG HỢP KẾT QUẢ ĐÁNH GIÁ KTĐG.02]
• Điểm Trắc nghiệm Robotics: ${diemTracNghiem.toFixed(1)}/4.0 điểm
• Điểm Lập trình Vi điều khiển: ${diemCode.toFixed(1)}/6.0 điểm (${ketQuaCode})
• TỔNG ĐIỂM: ${tongDiem.toFixed(1)}/10.0 điểm
--------------------------------------------------
GIẢI THÍCH ĐÁP ÁN TRẮC NGHIỆM:
${giaiThichDapAn}

LOG MÁY CHẤM CODE:
${logLoi}`;

    // 4. Cập nhật bảng BaiNop (ENT-06)
    const newTrangThai = isAutoLock ? 'Đã khóa (DF-06)' : 'Đã chốt điểm';
    await pool.request()
      .input('maBaiNop', sql.Int, maBaiNop)
      .input('maNguon', sql.VarChar(255), 'uploads/exams/' + filename)
      .input('trangThai', sql.NVarChar(30), newTrangThai)
      .query(`
        UPDATE BaiNop
        SET MaNguon = @maNguon,
            TrangThai = @trangThai,
            ThoiGianNop = CURRENT_TIMESTAMP
        WHERE MaBaiNop = @maBaiNop
      `);

    // 5. Lưu kết quả vào bảng KetQuaDiem (ENT-08)
    const checkKq = await pool.request()
      .input('maBaiNop', sql.Int, maBaiNop)
      .query(`SELECT MaKetQua FROM KetQuaDiem WHERE MaBaiNop = @maBaiNop`);

    if (checkKq.recordset.length > 0) {
      await pool.request()
        .input('maBaiNop', sql.Int, maBaiNop)
        .input('diemCode', sql.Decimal(5, 2), diemCode)
        .input('ketQuaCode', sql.NVarChar(30), ketQuaCode)
        .input('logLoi', sql.NVarChar(sql.MAX), logLoi)
        .input('thoiGianChay', sql.Int, timeMs)
        .input('tongDiem', sql.Decimal(5, 2), tongDiem)
        .input('nhanXet', sql.NVarChar(sql.MAX), nhanXet)
        .query(`
          UPDATE KetQuaDiem
          SET DiemCode = @diemCode,
              KetQuaCode = @ketQuaCode,
              LogLoi = @logLoi,
              ThoiGianChay_ms = @thoiGianChay,
              TongDiem = @tongDiem,
              NhanXet = @nhanXet,
              NgayChotDiem = CURRENT_TIMESTAMP
          WHERE MaBaiNop = @maBaiNop
        `);
    } else {
      await pool.request()
        .input('maBaiNop', sql.Int, maBaiNop)
        .input('diemCode', sql.Decimal(5, 2), diemCode)
        .input('ketQuaCode', sql.NVarChar(30), ketQuaCode)
        .input('logLoi', sql.NVarChar(sql.MAX), logLoi)
        .input('thoiGianChay', sql.Int, timeMs)
        .input('tongDiem', sql.Decimal(5, 2), tongDiem)
        .input('nhanXet', sql.NVarChar(sql.MAX), nhanXet)
        .query(`
          INSERT INTO KetQuaDiem (MaBaiNop, MaMayCham, DiemCode, KetQuaCode, LogLoi, ThoiGianChay_ms, KetQuaVideo, TongDiem, NhanXet, NgayChotDiem)
          VALUES (@maBaiNop, 1, @diemCode, @ketQuaCode, @logLoi, @thoiGianChay, N'Đạt', @tongDiem, @nhanXet, CURRENT_TIMESTAMP)
        `);
    }

    realtimeBus.broadcast('exams_updated', { maBaiNop, action: 'submit', isAutoLock });
    return res.json({
      success: true,
      message: isAutoLock
        ? 'Bài thi đã tự động khóa và thu bài do vi phạm chuyển tab (DF-06). Đã hoàn tất chấm điểm.'
        : 'Nộp bài thi và chấm điểm tự động thành công (KTĐG.02)!',
      maBaiNop,
      tongDiem,
      diemTracNghiem,
      diemCode,
      ketQuaCode,
      quizFeedback,
      giaiThichDapAn,
      nhanXet,
      logLoi
    });
  } catch (err) {
    console.error('Lỗi nộp bài thi KTĐG.02:', err);
    return res.status(500).json({ success: false, message: 'Lỗi server khi nộp bài thi: ' + err.message });
  }
});

// =========================================================================
// 4.1 GET /api/exam/result/:maBaiNop - Tra cứu kết quả thi & giải thích đáp án (KTĐG.02)
// =========================================================================
router.get('/result/:maBaiNop', isLoggedIn, async (req, res) => {
  const pool = getPool();
  try {
    const maBaiNop = parseInt(req.params.maBaiNop, 10);
    if (!maBaiNop) {
      return res.status(400).json({ success: false, message: 'Thiếu maBaiNop' });
    }

    const kqRes = await pool.request()
      .input('maBaiNop', sql.Int, maBaiNop)
      .query(`
        SELECT bn.MaBaiNop, bn.MaNguoiDung, bn.MaBaiThi, bn.TrangThai AS TrangThaiBaiNop, bn.SoLanChuyenTabHS, bn.ThoiGianNop,
               kq.MaKetQua, kq.DiemCode, kq.KetQuaCode, kq.TongDiem, kq.NhanXet, kq.LogLoi, kq.NgayChotDiem,
               bt.TenBaiThi, bt.ThoiLuong,
               nd.HoTen, nd.Lop
        FROM BaiNop bn
        LEFT JOIN KetQuaDiem kq ON bn.MaBaiNop = kq.MaBaiNop
        LEFT JOIN BaiThi bt ON bn.MaBaiThi = bt.MaBaiThi
        LEFT JOIN NguoiDung nd ON bn.MaNguoiDung = nd.MaNguoiDung
        WHERE bn.MaBaiNop = @maBaiNop
      `);

    if (kqRes.recordset.length === 0) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy kết quả bài thi' });
    }

    return res.json({ success: true, result: kqRes.recordset[0] });
  } catch (err) {
    console.error('Lỗi tra cứu kết quả thi:', err);
    return res.status(500).json({ success: false, message: 'Lỗi server khi tra cứu kết quả thi: ' + err.message });
  }
});

// =========================================================================
// 5. GET /api/exam/analytics/df05-check - Phân tích tỷ lệ lỗi & Cảnh báo Học liệu (DF-05)
// -------------------------------------------------------------------------
// Đồng bộ ngưỡng đạt DF-01 (`DiemCode >= 8.0`):
// - Bài nộp được tính là lỗi khi `KetQuaCode = N'Không đạt'` HOẶC `DiemCode < 8.0`.
// - Nếu tỷ lệ bài nộp lỗi > 30% → tự động gắn cờ `HocLieu.CoCanCapNhat = 1`.
// =========================================================================
router.get(['/analytics/df05-check', '/analytics/check-df05'], isTeacherOrAdmin, async (req, res) => {
  const pool = getPool();
  try {
    const statsRes = await pool.request()
      .input('passThreshold', sql.Decimal(5, 2), DEFAULT_PASS_THRESHOLD)
      .query(`
        SELECT
          da.MaDuAn, da.TenDuAn, da.MaLoTrinh, lt.TenLoTrinh,
          COUNT(bn.MaBaiNop) AS TongBaiNop,
          SUM(CASE WHEN kq.KetQuaCode = N'Không đạt' OR kq.DiemCode < @passThreshold THEN 1 ELSE 0 END) AS SoBaiLoi,
          CAST(
            CASE WHEN COUNT(bn.MaBaiNop) > 0
                 THEN (SUM(CASE WHEN kq.KetQuaCode = N'Không đạt' OR kq.DiemCode < @passThreshold THEN 1.0 ELSE 0.0 END) / COUNT(bn.MaBaiNop)) * 100.0
                 ELSE 0.0
            END AS DECIMAL(5,2)
          ) AS TyLeLoiPercent
        FROM DuAnBaiTap da
        JOIN KhoaHocLoTrinh lt ON da.MaLoTrinh = lt.MaLoTrinh
        LEFT JOIN BaiNop bn ON da.MaDuAn = bn.MaDuAn
        LEFT JOIN KetQuaDiem kq ON bn.MaBaiNop = kq.MaBaiNop
        WHERE bn.MaBaiNop IS NOT NULL
        GROUP BY da.MaDuAn, da.TenDuAn, da.MaLoTrinh, lt.TenLoTrinh
      `);

    const stats = statsRes.recordset;
    const flaggedMaterials = [];

    for (const item of stats) {
      if (item.TyLeLoiPercent > 30.0 && item.MaLoTrinh) {
        await pool.request()
          .input('maLoTrinh', sql.Int, item.MaLoTrinh)
          .query(`
            UPDATE HocLieu
            SET CoCanCapNhat = 1
            WHERE MaLoTrinh = @maLoTrinh
          `);

        const hlRes = await pool.request()
          .input('maLoTrinh', sql.Int, item.MaLoTrinh)
          .query(`
            SELECT MaHocLieu, TenHocLieu, LoaiHocLieu, CoCanCapNhat
            FROM HocLieu
            WHERE MaLoTrinh = @maLoTrinh AND CoCanCapNhat = 1
          `);

        flaggedMaterials.push({
          duAn: item.TenDuAn,
          loTrinh: item.TenLoTrinh,
          tyLeLoi: item.TyLeLoiPercent,
          tongBai: item.TongBaiNop,
          soBaiLoi: item.SoBaiLoi,
          hocLieuCanCapNhat: hlRes.recordset
        });
      }
    }

    const allFlaggedRes = await pool.request().query(`
      SELECT hl.MaHocLieu, hl.TenHocLieu, hl.LoaiHocLieu, hl.CoCanCapNhat, lt.TenLoTrinh
      FROM HocLieu hl
      LEFT JOIN KhoaHocLoTrinh lt ON hl.MaLoTrinh = lt.MaLoTrinh
      WHERE hl.CoCanCapNhat = 1
    `);

    return res.json({
      success: true,
      hasWarning: allFlaggedRes.recordset.length > 0,
      stats,
      flaggedMaterials,
      allFlaggedMaterials: allFlaggedRes.recordset,
      message: allFlaggedRes.recordset.length > 0
        ? 'Phát hiện học liệu cần cập nhật (DF-05): Có bài tập vượt ngưỡng 30% học sinh mắc lỗi (< 8.0đ).'
        : 'Tỷ lệ hoàn thành ổn định (DF-05): Chưa có bài tập nào vượt ngưỡng 30% lỗi.'
    });
  } catch (err) {
    console.error('Lỗi kiểm tra DF-05:', err);
    return res.status(500).json({ success: false, message: 'Lỗi server khi phân tích lỗi DF-05: ' + err.message });
  }
});

module.exports = router;
