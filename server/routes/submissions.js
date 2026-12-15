const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const axios = require('axios');
const { getPool, sql } = require('../config/db');
const { isLoggedIn, requireRole, isTeacherOrAdmin } = require('../middleware/authMiddleware');
const realtimeBus = require('../services/realtimeBus');
const { runInactiveStudentReminderSweep, resolveStudentRemindersOnSubmission } = require('../utils/inactiveReminder');
const {
  evaluateCodeSubmission,
  calculateProjectFinalScore,
  lamTron2ChuSo,
  MAX_SCORE,
  DEFAULT_TIME_LIMIT_MS,
  DEFAULT_PASS_THRESHOLD
} = require('../../src/services/codeSubmissionEvaluator');

// Cấu hình thư mục lưu file nộp bài
const uploadDir = path.join(__dirname, '../uploads/submissions');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
    cb(null, 'sub-' + uniqueSuffix + ext);
  }
});

const upload = multer({
  storage: storage,
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB
  fileFilter: (req, file, cb) => {
    const allowed = ['.ino', '.cpp', '.py'];
    const ext = path.extname(file.originalname).toLowerCase();
    if (allowed.includes(ext)) {
      cb(null, true);
    } else {
      cb(new Error('Chỉ chấp nhận các tệp mã nguồn (.ino, .cpp, .py)'));
    }
  }
});

// Helper lấy MaNguoiDung từ activeUser (theo tab), session hoặc request body/headers
function getStudentId(req) {
  if (req.activeUser && req.activeUser.MaNguoiDung) {
    return req.activeUser.MaNguoiDung;
  }
  if (req.session && req.session.user) {
    return req.session.user.MaNguoiDung;
  }
  return req.body.maNguoiDung || req.headers['x-user-id'] || null;
}

function getTeacherId(req) {
  if (req.activeUser && (req.activeUser.VaiTro === 'Giáo viên' || req.activeUser.VaiTro === 'Admin')) {
    return req.activeUser.MaNguoiDung;
  }
  if (req.session && req.session.user && req.session.user.VaiTro === 'Giáo viên') {
    return req.session.user.MaNguoiDung;
  }
  return req.body.maGiaoVien || req.headers['x-teacher-id'] || 2; // TS. Vũ Thị Trà
}

/**
 * Chuẩn hóa cấu hình Giới hạn thời gian nộp Video (tính theo phút) từ form Giáo viên.
 * QUY TẮC TÙY CHỈNH HOÀN TOÀN (KHÔNG ĐẶT GIÁ TRỊ MẶC ĐỊNH):
 * - Để trống / null / undefined / 0 → trả về `null` (Không giới hạn thời gian nộp Video).
 * - Số âm (< 0) hoặc không phải số nguyên hợp lệ → báo lỗi `400 Bad Request`.
 * - Số nguyên dương (> 0) → lưu đúng số phút giáo viên đã nhập.
 */
function chuanHoaThoiGianNopVideo(rawValue) {
  if (rawValue === undefined || rawValue === null) {
    return { ok: true, value: null };
  }
  const text = String(rawValue).trim();
  if (text === '') {
    return { ok: true, value: null };
  }
  const num = Number(text);
  if (!Number.isFinite(num) || !Number.isInteger(num) || num < 0) {
    return {
      ok: false,
      message: 'Thời gian nộp Video phải là số nguyên không âm (>= 0 phút) hoặc để trống để không giới hạn.'
    };
  }
  return { ok: true, value: num === 0 ? null : num };
}

function chuanHoaDiemDatToiThieu(rawValue) {
  if (rawValue === undefined || rawValue === null) {
    return { ok: true, value: DEFAULT_PASS_THRESHOLD };
  }
  const text = String(rawValue).trim();
  if (text === '') {
    return { ok: true, value: DEFAULT_PASS_THRESHOLD };
  }
  const num = Number(text);
  if (!Number.isFinite(num) || num < 0 || num > MAX_SCORE) {
    return {
      ok: false,
      message: 'Mốc điểm đạt tối thiểu phải là số trong khoảng từ 0 đến 10.'
    };
  }
  return { ok: true, value: lamTron2ChuSo(num) };
}

/**
 * CÔNG THỨC TÍNH HẠN NỘP VIDEO BỔ SUNG:
 *   HanNopVideo = ThoiGianNop + ThoiGianNopVideoPhut * 60 * 1000 (ms)
 * Chỉ áp dụng khi Giáo viên cấu hình ThoiGianNopVideoPhut > 0 và Code đã đạt chuẩn DF-01.
 */
function tinhHanNopVideo(thoiGianNop, thoiGianNopVideoPhut) {
  const soPhut = Number(thoiGianNopVideoPhut);
  if (!Number.isFinite(soPhut) || soPhut <= 0) {
    return null;
  }
  return new Date(thoiGianNop.getTime() + soPhut * 60 * 1000);
}

/**
 * Hàm dùng chung kiểm tra điều kiện tiên quyết mở khóa bài học nâng cao (DF-02).
 * Học sinh được coi là ĐÃ QUA bài tiên quyết khi có ít nhất 1 bài nộp thỏa 1 trong 2 nhánh:
 *   1. Đã được Giáo viên chốt điểm (`Đã chốt điểm`) với `TongDiem >= DiemDatToiThieu` hoặc `KetQuaVideo = 'Đạt'`.
 *   2. Đang chờ duyệt Video (`Chờ duyệt Video`) và vòng Code đã đạt chuẩn (`KetQuaCode = 'Đạt'` hoặc `DiemCode >= DiemDatToiThieu`).
 */
async function kiemTraDaQuaBaiTienQuyet(pool, maDuAnTienQuyet, studentId) {
  if (!maDuAnTienQuyet) return true;

  const checkRes = await pool.request()
    .input('prereqId', sql.Int, maDuAnTienQuyet)
    .input('studentId', sql.Int, studentId)
    .input('passCodeThreshold', sql.Decimal(5, 2), DEFAULT_PASS_THRESHOLD)
    .query(`
      SELECT TOP 1 bn.MaBaiNop
      FROM BaiNop bn
      JOIN KetQuaDiem kq ON bn.MaBaiNop = kq.MaBaiNop
      JOIN DuAnBaiTap da ON bn.MaDuAn = da.MaDuAn
      WHERE bn.MaDuAn = @prereqId AND bn.MaNguoiDung = @studentId
        AND (
          (bn.TrangThai = N'Đã chốt điểm' AND (kq.TongDiem >= ISNULL(da.DiemDatToiThieu, @passCodeThreshold) OR kq.KetQuaVideo = N'Đạt'))
          OR (bn.TrangThai = N'Chờ duyệt Video' AND (kq.KetQuaCode = N'Đạt' OR kq.DiemCode >= ISNULL(da.DiemDatToiThieu, @passCodeThreshold)))
        )
      ORDER BY ISNULL(kq.TongDiem, kq.DiemCode) DESC, bn.MaBaiNop DESC
    `);

  return checkRes.recordset.length > 0;
}

// =========================================================================
// 1. GET /api/projects - Lấy danh sách dự án & kiểm tra khóa/mở khóa (DF-02)
// =========================================================================
router.get('/projects', isLoggedIn, async (req, res) => {
  try {
    const pool = getPool();
    const studentId = getStudentId(req) || 3; // Mặc định học sinh Trần Minh Nhật

    const result = await pool.request()
      .input('studentId', sql.Int, studentId)
      .query(`
        SELECT 
          da.MaDuAn, da.TenDuAn, da.YeuCauDuAn, da.NgayGiao, da.HanNop, da.CapDo, 
          da.ThoiGianNopVideoPhut, ISNULL(da.DiemDatToiThieu, 8.0) AS DiemDatToiThieu,
          da.TrangThai, da.MaDuAnTienQuyet,
          tq.TenDuAn AS TenDuAnTienQuyet,
          lt.TenLoTrinh,
          -- Kiểm tra bài nộp mới nhất của học sinh đối với dự án này
          (
            SELECT TOP 1 bn.MaBaiNop
            FROM BaiNop bn
            WHERE bn.MaDuAn = da.MaDuAn AND bn.MaNguoiDung = @studentId
            ORDER BY bn.MaBaiNop DESC
          ) AS MaBaiNopHienTai,
          (
            SELECT TOP 1 bn.TrangThai 
            FROM BaiNop bn 
            WHERE bn.MaDuAn = da.MaDuAn AND bn.MaNguoiDung = @studentId 
            ORDER BY bn.MaBaiNop DESC
          ) AS TrangThaiBaiNopHienTai,
          (
            SELECT TOP 1 bn.HanNopVideo
            FROM BaiNop bn
            WHERE bn.MaDuAn = da.MaDuAn AND bn.MaNguoiDung = @studentId
            ORDER BY bn.MaBaiNop DESC
          ) AS HanNopVideoHienTai,
          (
            SELECT TOP 1 ISNULL(kq.TongDiem, kq.DiemCode) 
            FROM BaiNop bn 
            JOIN KetQuaDiem kq ON bn.MaBaiNop = kq.MaBaiNop 
            WHERE bn.MaDuAn = da.MaDuAn AND bn.MaNguoiDung = @studentId 
            ORDER BY ISNULL(kq.TongDiem, kq.DiemCode) DESC, bn.MaBaiNop DESC
          ) AS DiemHienTai
        FROM DuAnBaiTap da
        LEFT JOIN DuAnBaiTap tq ON da.MaDuAnTienQuyet = tq.MaDuAn
        LEFT JOIN KhoaHocLoTrinh lt ON da.MaLoTrinh = lt.MaLoTrinh
        ORDER BY da.TenDuAn ASC
      `);

    // Tính toán trạng thái Khóa / Mở khóa cho từng dự án dựa trên MaDuAnTienQuyet (DF-02)
    const projects = [];
    for (const project of result.recordset) {
      let isUnlocked = true;
      let unlockReason = 'Dự án cơ bản';

      if (project.MaDuAnTienQuyet) {
        isUnlocked = await kiemTraDaQuaBaiTienQuyet(pool, project.MaDuAnTienQuyet, studentId);
        unlockReason = isUnlocked
          ? `Đã mở khóa tự động nhờ hoàn thành '${project.TenDuAnTienQuyet}' (DF-02)`
          : `Yêu cầu hoàn thành đạt bài '${project.TenDuAnTienQuyet}' (DF-02)`;
      }

      projects.push({
        ...project,
        isUnlocked,
        unlockReason
      });
    }

    return res.json({ success: true, projects });
  } catch (err) {
    console.error('Lỗi lấy danh sách dự án:', err);
    return res.status(500).json({ success: false, message: 'Lỗi server khi lấy dự án' });
  }
});

// =========================================================================
// 1.1. GET /api/projects/:id - Lấy chi tiết 1 dự án, TestCases và bài nộp học sinh
// =========================================================================
router.get('/projects/:id', isLoggedIn, async (req, res) => {
  try {
    const projectId = parseInt(req.params.id);
    if (!projectId || isNaN(projectId)) {
      return res.status(400).json({ success: false, message: 'Mã dự án không hợp lệ' });
    }

    const pool = getPool();
    const studentId = getStudentId(req) || 3;

    // 1. Thông tin dự án và lộ trình
    const projRes = await pool.request()
      .input('id', sql.Int, projectId)
      .query(`
        SELECT 
          da.MaDuAn, da.TenDuAn, da.YeuCauDuAn, da.NgayGiao, da.HanNop, da.CapDo, 
          da.ThoiGianNopVideoPhut, ISNULL(da.DiemDatToiThieu, 8.0) AS DiemDatToiThieu,
          da.TrangThai, da.MaDuAnTienQuyet, da.MaLoTrinh,
          tq.TenDuAn AS TenDuAnTienQuyet,
          lt.TenLoTrinh, lt.ThuTuHoc, lt.ChuDe
        FROM DuAnBaiTap da
        LEFT JOIN DuAnBaiTap tq ON da.MaDuAnTienQuyet = tq.MaDuAn
        LEFT JOIN KhoaHocLoTrinh lt ON da.MaLoTrinh = lt.MaLoTrinh
        WHERE da.MaDuAn = @id
      `);

    if (projRes.recordset.length === 0) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy dự án' });
    }

    const project = projRes.recordset[0];

    // 2. Kiểm tra mở khóa DF-02 bằng hàm dùng chung
    let isUnlocked = true;
    let unlockReason = 'Dự án cơ bản';
    if (project.MaDuAnTienQuyet) {
      isUnlocked = await kiemTraDaQuaBaiTienQuyet(pool, project.MaDuAnTienQuyet, studentId);
      unlockReason = isUnlocked
        ? `Đã mở khóa tự động nhờ hoàn thành '${project.TenDuAnTienQuyet}' (DF-02)`
        : `Yêu cầu hoàn thành đạt bài '${project.TenDuAnTienQuyet}' (DF-02)`;
    }

    // 3. Danh sách TestCases
    const tcRes = await pool.request()
      .input('id', sql.Int, projectId)
      .query(`
        SELECT MaTestCase, DuLieuDauVao, KetQuaDauRa, TrongSoDiem, GoiYSuaLoi
        FROM TestCase
        WHERE MaDuAn = @id
        ORDER BY MaTestCase ASC
      `);

    // 4. Bài nộp gần nhất của học sinh cho dự án này
    const subRes = await pool.request()
      .input('id', sql.Int, projectId)
      .input('studentId', sql.Int, studentId)
      .query(`
        SELECT TOP 1 
          bn.MaBaiNop, bn.MaNguon, bn.VideoVanHanh, bn.TrangThai, bn.ThoiGianNop, bn.HanNopVideo,
          CASE WHEN bn.HanNopVideo IS NOT NULL THEN DATEDIFF(SECOND, GETDATE(), bn.HanNopVideo) ELSE NULL END AS ConLaiGiayVideo,
          kq.TongDiem, kq.DiemCode, kq.DiemVideo, kq.KetQuaCode, kq.KetQuaVideo, kq.NhanXet, kq.NgayChotDiem
        FROM BaiNop bn
        LEFT JOIN KetQuaDiem kq ON bn.MaBaiNop = kq.MaBaiNop
        WHERE bn.MaDuAn = @id AND bn.MaNguoiDung = @studentId
        ORDER BY bn.MaBaiNop DESC
      `);

    let latestSubmission = subRes.recordset[0] || null;
    if (latestSubmission && latestSubmission.ConLaiGiayVideo !== null && latestSubmission.ConLaiGiayVideo !== undefined) {
      // Chuẩn hóa mốc HanNopVideo sang ISO UTC theo số giây còn lại từ GETDATE() của SQL Server (tránh lệch múi giờ UTC/+07)
      latestSubmission = {
        ...latestSubmission,
        HanNopVideo: new Date(Date.now() + Number(latestSubmission.ConLaiGiayVideo) * 1000).toISOString()
      };
    }

    // 5. Học liệu gợi ý liên quan TRỰC TIẾP tới dự án này (chỉ hiển thị tài liệu phục vụ đề bài)
    let materials = [];
    if (projectId) {
      const matRes = await pool.request()
        .input('maDuAn', sql.Int, projectId)
        .input('maLoTrinh', sql.Int, project.MaLoTrinh)
        .query(`
          SELECT MaHocLieu, MaDuAn, TenHocLieu, LoaiHocLieu, NoiDung, DuongDanTep, VideoUrl, CodeMau
          FROM HocLieu
          WHERE (MaDuAn = @maDuAn OR (MaDuAn IS NULL AND MaLoTrinh = @maLoTrinh))
            AND (TrangThai LIKE N'%xuất bản%' OR TrangThai = N'Xuất bản')
          ORDER BY (CASE WHEN MaDuAn = @maDuAn THEN 0 ELSE 1 END), MaHocLieu ASC
        `);
      const specificMats = matRes.recordset.filter(m => m.MaDuAn === projectId);
      materials = specificMats.length > 0 ? specificMats : matRes.recordset.slice(0, 3);
    }

    return res.json({
      success: true,
      project: {
        ...project,
        isUnlocked,
        unlockReason,
        testCases: tcRes.recordset,
        latestSubmission,
        materials
      }
    });

  } catch (err) {
    console.error('Lỗi lấy chi tiết dự án:', err);
    return res.status(500).json({ success: false, message: 'Lỗi server khi lấy chi tiết dự án' });
  }
});

// =========================================================================
// 4 HÀM CON XỬ LÝ LUỒNG NỘP BÀI & CHẤM ĐIỂM TỰ ĐỘNG (XLBN.01 → XLBN.03, DF-01, DF-04)
// =========================================================================

/**
 * Bước 1: Tiếp nhận mã nguồn nộp bài (.py / .ino / .cpp, tối đa 10MB)
 * Hỗ trợ cả 2 hình thức: tải tệp từ máy (multipart) hoặc dán code trực tiếp.
 */
function docMaNguonNop(req) {
  const maDuAn = parseInt(req.body.maDuAn, 10);
  if (req.file) {
    return {
      fileContent: fs.readFileSync(req.file.path, 'utf8'),
      originalName: req.file.originalname,
      relativeFilePath: 'uploads/submissions/' + req.file.filename,
      savedFilePath: req.file.path,
      laTepTamTuSinh: false
    };
  }

  const codeTrucTiep = (req.body.code || req.body.codeDirect || '').trim();
  if (!codeTrucTiep) {
    return { fileContent: '', originalName: 'solution.py', relativeFilePath: '', savedFilePath: '', laTepTamTuSinh: false };
  }

  const originalName = req.body.filename || req.body.fileName || `solution_${maDuAn || 1}.py`;
  const ext = path.extname(originalName).toLowerCase() || '.py';
  if (!['.py', '.ino', '.cpp'].includes(ext)) {
    throw Object.assign(new Error('Chỉ chấp nhận các tệp mã nguồn (.ino, .cpp, .py)'), { statusCode: 400 });
  }

  const generatedName = `sub-${Date.now()}-${Math.round(Math.random() * 1e9)}${ext}`;
  const savedFilePath = path.join(uploadDir, generatedName);
  fs.writeFileSync(savedFilePath, codeTrucTiep, 'utf8');

  return {
    fileContent: codeTrucTiep,
    originalName,
    relativeFilePath: 'uploads/submissions/' + generatedName,
    savedFilePath,
    laTepTamTuSinh: true
  };
}

/**
 * Bước 2: Kiểm tra dự án tồn tại, đang mở, còn hạn nộp (QLDA.01)
 * và học sinh đã hoàn thành dự án tiên quyết (DF-02).
 */
async function kiemTraDieuKienDuAn(pool, maDuAn, maNguoiDung) {
  const projectRes = await pool.request()
    .input('maDuAn', sql.Int, maDuAn)
    .query(`SELECT MaDuAn, TenDuAn, MaDuAnTienQuyet, TrangThai, HanNop, ThoiGianNopVideoPhut, ISNULL(DiemDatToiThieu, 8.0) AS DiemDatToiThieu FROM DuAnBaiTap WHERE MaDuAn = @maDuAn`);

  if (projectRes.recordset.length === 0) {
    return { ok: false, status: 404, message: 'Dự án không tồn tại' };
  }

  const project = projectRes.recordset[0];
  if (project.TrangThai === 'Đã đóng' || (project.HanNop && new Date(project.HanNop) < new Date())) {
    return {
      ok: false,
      status: 403,
      expired: true,
      message: `Dự án '${project.TenDuAn}' đã đóng hoặc hết hạn nộp bài (Deadline: ${project.HanNop ? new Date(project.HanNop).toLocaleString('vi-VN') : 'Đã đóng'}). Hệ thống đã khóa chức năng nộp bài (QLDA.01).`
    };
  }

  if (project.MaDuAnTienQuyet) {
    const daQuaTienQuyet = await kiemTraDaQuaBaiTienQuyet(pool, project.MaDuAnTienQuyet, maNguoiDung);
    if (!daQuaTienQuyet) {
      return {
        ok: false,
        status: 403,
        message: `Dự án '${project.TenDuAn}' đang bị khóa. Bạn phải hoàn thành đạt dự án tiên quyết trước (DF-02)!`
      };
    }
  }

  return { ok: true, project };
}

/**
 * Bước 3: Gửi mã nguồn sang Judge Engine (:5000, giới hạn 3000ms/Test Case),
 * sau đó tính điểm & quyết định chuyển bước DF-01 tập trung qua evaluateCodeSubmission().
 *
 * Quy tắc đồng bộ 100% với Unit Test (UT-01 → UT-10):
 *  - Mỗi Test Case đạt (Pass & <= 3000ms) được cộng trực tiếp `TrongSoDiem`.
 *  - Điểm tổng làm tròn 2 chữ số thập phân khớp `DECIMAL(5,2)`.
 *  - Quyết định duy nhất: `evalSummary.DatDieuKienCode` (`DiemCode >= 8.0`, không Error, không TLE > 3000ms).
 */
async function goiMayChamVaTinhDiem(mayCham, fileContent, originalName, testCases, maDuAn, maNguoiDung, nguongDiemDat = DEFAULT_PASS_THRESHOLD) {
  const judgeUrl = mayCham.DiaChiAPI.replace('localhost', '127.0.0.1') + '-json';

  let judgeResult;
  try {
    const resp = await axios.post(
      judgeUrl,
      {
        code: fileContent,
        filename: originalName,
        test_cases: testCases,
        time_limit_ms: DEFAULT_TIME_LIMIT_MS
      },
      { timeout: Math.max(15000, testCases.length * (DEFAULT_TIME_LIMIT_MS + 1500)) }
    );
    judgeResult = resp.data;
  } catch (jErr) {
    console.error('Lỗi kết nối máy chấm tự động:', jErr.message);
    throw Object.assign(
      new Error('Không thể kết nối tới dịch vụ Máy chấm tự động (Judge Engine cổng 5000). Vui lòng đảm bảo judge engine đang chạy.'),
      { statusCode: 502 }
    );
  }

  const judgeResults = judgeResult.results || [];
  const runtimeSyntaxRegex = /(Security Error|Lỗi Bảo mật|Syntax Error|Runtime Error|Lỗi cú pháp|Lỗi thụt lề|Lỗi tên biến|Lỗi kiểu dữ liệu|Lỗi chia cho 0|Lỗi chỉ số|Lỗi giá trị|Lỗi đệ quy|Lỗi nhập thư viện|Lỗi liên kết|Lỗi thực thi|Chương trình gặp lỗi khi chạy)/i;
  const tleRegex = /(Time Limit Exceeded|quá thời gian)/i;

  const danhSachKetQuaTest = testCases.map((tc, idx) => {
    const r = judgeResults[idx] || {};
    const errLog = r.error_log || '';
    const rawTimeMs = Number(r.time_ms) || 0;
    const isTle = !r.passed && (tleRegex.test(errLog) || rawTimeMs > DEFAULT_TIME_LIMIT_MS);
    const isRuntimeSyntaxErr = !r.passed && !isTle && runtimeSyntaxRegex.test(errLog);

    return {
      MaTestCase: String(tc.MaTestCase),
      TrongSoDiem: Number(tc.TrongSoDiem) || 0,
      ThoiGianChay_ms: isTle ? Math.max(rawTimeMs, DEFAULT_TIME_LIMIT_MS + 1) : rawTimeMs,
      TrangThai: r.passed ? 'Pass' : (isRuntimeSyntaxErr ? 'Error' : 'Fail'),
      LogLoi: errLog
    };
  });

  const mocDat = Number.isFinite(Number(nguongDiemDat)) ? Number(nguongDiemDat) : DEFAULT_PASS_THRESHOLD;
  const evalSummary = evaluateCodeSubmission(
    {
      MaBaiNop: `SUB_${maDuAn}_${maNguoiDung}_${Date.now()}`,
      MaHocSinh: String(maNguoiDung),
      MaBaiTap: String(maDuAn)
    },
    danhSachKetQuaTest,
    { gioiHanThoiGian_ms: DEFAULT_TIME_LIMIT_MS, nguongDiemDat: mocDat }
  );

  // Kết quả quyết định DUY NHẤT từ bộ đánh giá chuẩn (>= nguongDiemDat là qua duyệt Video)
  const datVongCode = evalSummary.DatDieuKienCode;
  const diemCode = evalSummary.DiemTong;
  const ketQuaCode = datVongCode ? 'Đạt' : 'Không đạt';
  const trangThaiBaiNop = datVongCode ? 'Chờ duyệt Video' : 'Chưa đạt — Cần sửa code';
  const evalLogExtra = evalSummary.DanhSachLogLoi.length > 0
    ? `\n[BỘ ĐÁNH GIÁ CHUẨN DF-01]\n${evalSummary.DanhSachLogLoi.join('\n')}`
    : '';
  const logLoi = `${judgeResult.log || ''}${evalLogExtra}`.trim();

  return {
    judgeResult,
    evalSummary,
    datDieuKienCode: datVongCode,
    diemCode,
    nguongDiemDat: mocDat,
    ketQuaCode,
    trangThaiBaiNop,
    logLoi,
    totalTimeMs: judgeResult.total_time_ms || 0
  };
}

/**
 * Bước 4: Lưu bản ghi bài nộp vào bảng BaiNop (ENT-06)
 * và lưu điểm + Log lỗi vào bảng KetQuaDiem (ENT-08, DF-04).
 */
async function luuKetQuaBaiNop(pool, payload) {
  const {
    maNguoiDung,
    maDuAn,
    relativeFilePath,
    videoUrl,
    soPhutHanVideo,
    trangThaiBaiNop,
    maMayCham,
    diemCode,
    ketQuaCode,
    logLoi,
    totalTimeMs
  } = payload;

  // Dùng GETDATE() trực tiếp trong SQL Server cho cả ThoiGianNop và HanNopVideo = DATEADD(MINUTE, @soPhut, GETDATE())
  // để đồng nhất 100% múi giờ hệ thống khi kiểm tra hạn nộp Video (tránh sai lệch UTC vs giờ địa phương +07:00).
  const insertBaiNop = await pool.request()
    .input('maNguoiDung', sql.Int, maNguoiDung)
    .input('maDuAn', sql.Int, maDuAn)
    .input('maNguon', sql.VarChar(255), relativeFilePath)
    .input('videoVanHanh', sql.VarChar(255), videoUrl || null)
    .input('soPhutHanVideo', sql.Int, soPhutHanVideo || null)
    .input('trangThai', sql.NVarChar(30), trangThaiBaiNop)
    .query(`
      INSERT INTO BaiNop (MaNguoiDung, MaDuAn, MaNguon, VideoVanHanh, ThoiGianNop, HanNopVideo, TrangThai)
      OUTPUT INSERTED.MaBaiNop
      VALUES (
        @maNguoiDung,
        @maDuAn,
        @maNguon,
        @videoVanHanh,
        GETDATE(),
        CASE WHEN @soPhutHanVideo IS NOT NULL AND @soPhutHanVideo > 0 THEN DATEADD(MINUTE, @soPhutHanVideo, GETDATE()) ELSE NULL END,
        @trangThai
      )
    `);

  const maBaiNop = insertBaiNop.recordset[0].MaBaiNop;

  await pool.request()
    .input('maBaiNop', sql.Int, maBaiNop)
    .input('maNguoiDung', sql.Int, maNguoiDung)
    .input('maMayCham', sql.Int, maMayCham)
    .input('diemCode', sql.Decimal(5, 2), diemCode)
    .input('ketQuaCode', sql.NVarChar(30), ketQuaCode)
    .input('logLoi', sql.NVarChar(sql.MAX), logLoi)
    .input('thoiGianChay', sql.Int, totalTimeMs)
    .query(`
      INSERT INTO KetQuaDiem (MaBaiNop, MaNguoiDung, MaMayCham, DiemCode, KetQuaCode, LogLoi, ThoiGianChay_ms)
      VALUES (@maBaiNop, @maNguoiDung, @maMayCham, @diemCode, @ketQuaCode, @logLoi, @thoiGianChay)
    `);

  return maBaiNop;
}

// =========================================================================
// 2. POST /api/submissions - Học sinh nộp bài đa phương tiện (XLBN.01, DF-01, DF-04)
// =========================================================================
router.post('/submissions', requireRole('Học sinh'), upload.single('codeFile'), async (req, res) => {
  const pool = getPool();
  try {
    const maDuAn = parseInt(req.body.maDuAn, 10);
    const videoUrl = (req.body.videoUrl || req.body.VideoVanHanh || req.body.videoVanHanh || '').trim();
    const maNguoiDung = parseInt(getStudentId(req), 10);

    // Bước 1: Tiếp nhận mã nguồn nộp bài (.py / .ino / .cpp)
    const nguonNop = docMaNguonNop(req);
    const donDepTepTam = () => {
      if (nguonNop.savedFilePath && nguonNop.laTepTamTuSinh && fs.existsSync(nguonNop.savedFilePath)) {
        try { fs.unlinkSync(nguonNop.savedFilePath); } catch (e) {}
      }
    };

    if (!nguonNop.fileContent) {
      donDepTepTam();
      return res.status(400).json({
        success: false,
        message: 'Lỗi nộp bài: Vui lòng tải tệp hoặc nhập Mã nguồn (.ino, .cpp, .py)!'
      });
    }

    if (!maDuAn) {
      donDepTepTam();
      return res.status(400).json({ success: false, message: 'Thiếu mã dự án (maDuAn)' });
    }
    if (!maNguoiDung) {
      donDepTepTam();
      return res.status(401).json({ success: false, message: 'Chưa xác thực danh tính học sinh' });
    }

    // Bước 2: Kiểm tra dự án đang mở, còn hạn (QLDA.01) & đã qua bài tiên quyết (DF-02)
    const dk = await kiemTraDieuKienDuAn(pool, maDuAn, maNguoiDung);
    if (!dk.ok) {
      donDepTepTam();
      return res.status(dk.status).json({ success: false, expired: Boolean(dk.expired), message: dk.message });
    }

    // Kiểm tra chế độ nộp Video theo cấu hình tùy chỉnh của Giáo viên (không đặt giá trị mặc định):
    // - ThoiGianNopVideoPhut là NULL/0 (không giới hạn) → bắt buộc nộp đủ cả Code + Video ngay lúc nộp (XLBN.01).
    // - ThoiGianNopVideoPhut > 0 → cho phép nộp Code trước; khi Code đạt chuẩn (>= 8.0đ), mở đồng hồ nộp Video trong X phút.
    const gioiHanVideoPhut = Number(dk.project.ThoiGianNopVideoPhut) > 0
      ? Number(dk.project.ThoiGianNopVideoPhut)
      : null;

    if (!gioiHanVideoPhut && !videoUrl) {
      donDepTepTam();
      return res.status(400).json({
        success: false,
        message: 'Lỗi nộp bài: Bắt buộc phải có Mã nguồn (.ino, .cpp, .py) VÀ nhập Liên kết Video vận hành robot thực tế!'
      });
    }

    // Bước 3: Lấy bộ TestCase của dự án & cấu hình Máy chấm đang hoạt động
    const tcRes = await pool.request()
      .input('maDuAn', sql.Int, maDuAn)
      .query(`SELECT MaTestCase, DuLieuDauVao, KetQuaDauRa, TrongSoDiem, GoiYSuaLoi FROM TestCase WHERE MaDuAn = @maDuAn ORDER BY MaTestCase ASC`);

    const testCases = tcRes.recordset;
    if (testCases.length === 0) {
      donDepTepTam();
      return res.status(400).json({ success: false, message: 'Dự án này chưa có bộ TestCase kiểm thử từ giáo viên.' });
    }

    const judgeRes = await pool.request().query(`
      SELECT TOP 1 MaMayCham, TenMayCham, DiaChiAPI, NgonNguHoTro
      FROM MayCham
      WHERE TrangThai = N'Đang hoạt động'
    `);
    const mayCham = judgeRes.recordset[0] || { MaMayCham: 1, DiaChiAPI: 'http://127.0.0.1:5000/api/judge' };

    // Bước 4: Chạy TestCase trên Judge Engine (:5000, giới hạn 3000ms) & chấm điểm tập trung qua evaluateCodeSubmission()
    const nguongDiemDat = Number(dk.project.DiemDatToiThieu ?? DEFAULT_PASS_THRESHOLD);
    const ketQuaCham = await goiMayChamVaTinhDiem(
      mayCham,
      nguonNop.fileContent,
      nguonNop.originalName,
      testCases,
      maDuAn,
      maNguoiDung,
      nguongDiemDat
    );

    // Bước 5: Xác định hạn nộp Video (nếu có) và lưu bảng BaiNop + KetQuaDiem (DF-04)
    const thoiGianNop = new Date();
    let trangThaiBaiNop = ketQuaCham.trangThaiBaiNop;
    let hanNopVideo = null;
    let soPhutHanVideo = null;

    if (ketQuaCham.datDieuKienCode && gioiHanVideoPhut && !videoUrl) {
      trangThaiBaiNop = 'Chờ bổ sung Video';
      soPhutHanVideo = gioiHanVideoPhut;
      hanNopVideo = tinhHanNopVideo(thoiGianNop, gioiHanVideoPhut);
    }

    const maBaiNop = await luuKetQuaBaiNop(pool, {
      maNguoiDung,
      maDuAn,
      relativeFilePath: nguonNop.relativeFilePath,
      videoUrl: videoUrl || null,
      soPhutHanVideo,
      trangThaiBaiNop,
      maMayCham: mayCham.MaMayCham,
      diemCode: ketQuaCham.diemCode,
      ketQuaCode: ketQuaCham.ketQuaCode,
      logLoi: ketQuaCham.logLoi,
      totalTimeMs: ketQuaCham.totalTimeMs
    });

    const { datDieuKienCode, diemCode, ketQuaCode, logLoi, totalTimeMs, judgeResult, evalSummary } = ketQuaCham;
    const choBoSungVideo = trangThaiBaiNop === 'Chờ bổ sung Video';

    if (datDieuKienCode) {
      try {
        await resolveStudentRemindersOnSubmission(pool, maNguoiDung);
      } catch (_) {}
    }

    realtimeBus.broadcast('submissions_updated', { maBaiNop, maDuAn, maNguoiDung, trangThai: trangThaiBaiNop });

    let thongBaoKetQua;
    if (choBoSungVideo) {
      thongBaoKetQua = `Mã nguồn đạt ${diemCode}/10.0 điểm (≥ mốc ${nguongDiemDat.toFixed(1)}đ). Vui lòng nộp bổ sung Video minh chứng trong vòng ${gioiHanVideoPhut} phút (hạn cuối: ${hanNopVideo.toLocaleTimeString('vi-VN')}).`;
    } else if (datDieuKienCode) {
      thongBaoKetQua = `Mã nguồn đạt ${diemCode}/10.0 điểm (≥ mốc ${nguongDiemDat.toFixed(1)}đ, không lỗi thực thi/TLE > ${DEFAULT_TIME_LIMIT_MS}ms). Trạng thái tự động chuyển sang "Chờ duyệt Video" (DF-01).`;
    } else {
      thongBaoKetQua = `Code chưa đạt mốc ${nguongDiemDat.toFixed(1)}đ hoặc có lỗi thực thi / quá thời gian ${DEFAULT_TIME_LIMIT_MS}ms (${diemCode}/10.0đ). Vui lòng xem Log lỗi và nộp lại (XLBN.03).`;
    }

    return res.json({
      success: true,
      maBaiNop,
      diemCode,
      ketQuaCode,
      datDieuKienCode,
      passedAll: datDieuKienCode, // Tương thích ngược giao diện: true khi đạt ngưỡng DF-01 (>= 8.0đ, không Error/TLE)
      trangThai: trangThaiBaiNop,
      choBoSungVideo,
      thoiGianNopVideoPhut: gioiHanVideoPhut,
      hanNopVideo: hanNopVideo ? hanNopVideo.toISOString() : null,
      buocTiepTheo: choBoSungVideo ? 'BO_SUNG_VIDEO' : evalSummary.BuocTiepTheo,
      logLoi,
      danhSachLogLoi: evalSummary.DanhSachLogLoi,
      thoiGianChay_ms: totalTimeMs,
      ketQuaChiTiet: (judgeResult.results || []).map((r, idx) => ({
        test_case_id: r.test_case_id,
        input: testCases[idx] ? testCases[idx].DuLieuDauVao : '',
        status: r.passed ? 'PASS' : 'FAIL',
        actual_output: r.actual_output,
        expected_output: r.expected_output,
        time_ms: r.time_ms,
        error_log: r.error_log
      })),
      message: thongBaoKetQua
    });
  } catch (err) {
    console.error('Lỗi xử lý nộp bài:', err);
    return res.status(err.statusCode || 500).json({
      success: false,
      message: err.statusCode ? err.message : 'Lỗi server khi nộp bài: ' + err.message
    });
  }
});

// =========================================================================
// 2.0 PATCH & POST /api/submissions/:id/video - Học sinh nộp bổ sung Video trong hạn (DF-01)
// -------------------------------------------------------------------------
// QUY TẮC KIỂM TRA HẠN NỘP VIDEO:
//  - Phải đúng chủ bài nộp (`sub.MaNguoiDung === maNguoiDung`) và `videoUrl` không rỗng.
//  - Code phải đạt chuẩn (`KetQuaCode === 'Đạt'`).
//  - Kiểm tra cứng thời điểm hiện tại <= HanNopVideo:
//      + Nếu quá hạn (now > HanNopVideo) → trả 403 Forbidden (chặn tuyệt đối).
//      + Nếu còn hạn → lưu `VideoVanHanh` và chuyển trạng thái sang `Chờ duyệt Video` (DF-01).
// =========================================================================
const handleSubmitVideoSupplement = async (req, res) => {
  try {
    const pool = getPool();
    const maBaiNop = parseInt(req.params.id, 10);
    const maNguoiDung = parseInt(getStudentId(req), 10);
    const videoUrl = (req.body.videoUrl || req.body.VideoVanHanh || req.body.videoVanHanh || '').trim();

    if (!maBaiNop || isNaN(maBaiNop)) {
      return res.status(400).json({ success: false, message: 'Mã bài nộp không hợp lệ.' });
    }
    if (!videoUrl) {
      return res.status(400).json({ success: false, message: 'Vui lòng nhập đường dẫn Video minh chứng vận hành robot.' });
    }

    const subRes = await pool.request()
      .input('id', sql.Int, maBaiNop)
      .query(`
        SELECT bn.MaBaiNop, bn.MaNguoiDung, bn.MaDuAn, bn.TrangThai, bn.HanNopVideo,
               CASE WHEN bn.HanNopVideo IS NOT NULL AND GETDATE() > bn.HanNopVideo THEN 1 ELSE 0 END AS DaQuaHanVideo,
               da.ThoiGianNopVideoPhut, kq.KetQuaCode, kq.DiemCode
        FROM BaiNop bn
        LEFT JOIN DuAnBaiTap da ON bn.MaDuAn = da.MaDuAn
        LEFT JOIN KetQuaDiem kq ON bn.MaBaiNop = kq.MaBaiNop
        WHERE bn.MaBaiNop = @id
      `);

    if (subRes.recordset.length === 0) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy bài nộp.' });
    }

    const sub = subRes.recordset[0];
    if (sub.MaNguoiDung !== maNguoiDung) {
      return res.status(403).json({ success: false, message: 'Bạn không có quyền bổ sung Video cho bài nộp của học sinh khác.' });
    }
    if (sub.TrangThai === 'Đã chốt điểm') {
      return res.status(400).json({ success: false, message: 'Bài nộp này đã được giáo viên chốt điểm.' });
    }
    if (sub.KetQuaCode !== 'Đạt') {
      return res.status(403).json({ success: false, message: 'Mã nguồn chưa đạt chuẩn DF-01 nên chưa đủ điều kiện nộp bổ sung Video.' });
    }

    // Kiểm tra cứng thời hạn nộp Video trực tiếp theo đồng hồ SQL Server (GETDATE() > HanNopVideo)
    if (Boolean(sub.DaQuaHanVideo)) {
      return res.status(403).json({
        success: false,
        expired: true,
        hanNopVideo: sub.HanNopVideo,
        message: 'Đã hết thời gian nộp Video quy định cho bài nộp này!'
      });
    }

    await pool.request()
      .input('id', sql.Int, maBaiNop)
      .input('videoUrl', sql.VarChar(255), videoUrl)
      .query(`
        UPDATE BaiNop
        SET VideoVanHanh = @videoUrl,
            TrangThai = N'Chờ duyệt Video'
        WHERE MaBaiNop = @id
      `);

    realtimeBus.broadcast('submissions_updated', { maBaiNop, trangThai: 'Chờ duyệt Video' });

    return res.json({
      success: true,
      maBaiNop,
      videoUrl,
      trangThai: 'Chờ duyệt Video',
      message: 'Đã nộp Video minh chứng trong hạn thành công! Bài làm đã chuyển sang trạng thái "Chờ duyệt Video" (DF-01).'
    });
  } catch (err) {
    console.error('Lỗi nộp bổ sung Video:', err);
    return res.status(500).json({ success: false, message: 'Lỗi server khi nộp bổ sung Video: ' + err.message });
  }
};
router.patch('/submissions/:id/video', requireRole('Học sinh'), handleSubmitVideoSupplement);
router.post('/submissions/:id/video', requireRole('Học sinh'), handleSubmitVideoSupplement);

// =========================================================================
// 2.1 GET /api/submissions/my-history - Học sinh xem lịch sử bài nộp của mình (XLBN.01, KQBN.02)
// =========================================================================
router.get('/submissions/my-history', isLoggedIn, async (req, res) => {
  try {
    const pool = getPool();
    const studentId = parseInt(getStudentId(req));
    if (!studentId) {
      return res.status(401).json({ success: false, message: 'Vui lòng đăng nhập để xem lịch sử nộp bài' });
    }

    const result = await pool.request()
      .input('studentId', sql.Int, studentId)
      .query(`
        SELECT 
          bn.MaBaiNop, bn.MaNguoiDung,
          da.MaDuAn, da.TenDuAn, da.CapDo, da.ThoiGianNopVideoPhut, ISNULL(da.DiemDatToiThieu, 8.0) AS DiemDatToiThieu,
          bn.MaNguon, bn.VideoVanHanh, bn.ThoiGianNop, bn.HanNopVideo, bn.TrangThai,
          kq.DiemCode, kq.DiemVideo, kq.KetQuaCode, kq.LogLoi, kq.KetQuaVideo, kq.TongDiem, kq.NhanXet, kq.NgayChotDiem
        FROM BaiNop bn
        LEFT JOIN DuAnBaiTap da ON bn.MaDuAn = da.MaDuAn
        LEFT JOIN KetQuaDiem kq ON bn.MaBaiNop = kq.MaBaiNop
        WHERE bn.MaNguoiDung = @studentId
        ORDER BY bn.MaBaiNop DESC
      `);

    return res.json({ success: true, submissions: result.recordset });
  } catch (err) {
    console.error('Lỗi lấy lịch sử bài nộp:', err);
    return res.status(500).json({ success: false, message: 'Lỗi server khi lấy lịch sử bài nộp' });
  }
});

// =========================================================================
// 3. GET /api/teacher/submissions - Giáo viên xem danh sách bài nộp (KQBN.01)
// =========================================================================
router.get('/teacher/submissions', isTeacherOrAdmin, async (req, res) => {
  try {
    const pool = getPool();
    const result = await pool.request().query(`
      SELECT 
        bn.MaBaiNop, bn.MaNguoiDung, nd.HoTen AS TenHocSinh, nd.Email,
        da.MaDuAn, da.TenDuAn, da.CapDo, da.ThoiGianNopVideoPhut, ISNULL(da.DiemDatToiThieu, 8.0) AS DiemDatToiThieu,
        bn.MaNguon, bn.VideoVanHanh, bn.ThoiGianNop, bn.HanNopVideo, bn.TrangThai,
        kq.DiemCode, kq.DiemVideo, kq.KetQuaCode, kq.LogLoi, kq.KetQuaVideo, kq.TongDiem, kq.NhanXet, kq.NgayChotDiem
      FROM BaiNop bn
      JOIN NguoiDung nd ON bn.MaNguoiDung = nd.MaNguoiDung
      LEFT JOIN DuAnBaiTap da ON bn.MaDuAn = da.MaDuAn
      LEFT JOIN KetQuaDiem kq ON bn.MaBaiNop = kq.MaBaiNop
      ORDER BY bn.MaBaiNop DESC
    `);

    return res.json({ success: true, submissions: result.recordset });
  } catch (err) {
    console.error('Lỗi lấy danh sách bài nộp:', err);
    return res.status(500).json({ success: false, message: 'Lỗi server khi lấy bài nộp' });
  }
});

// =========================================================================
// 4. POST /api/teacher/grade - Giáo viên Duyệt Video & Chốt điểm (KQBN.02, DF-02)
// -------------------------------------------------------------------------
// CÔNG THỨC CHỐT ĐIỂM 2 THANG ĐIỂM (Code tối đa 10 + Video tối đa 10):
// - TongDiem = (DiemCode + DiemVideo) / 2 (tính tập trung qua calculateProjectFinalScore).
// - Điều kiện ĐẠT để kích hoạt mở khóa dự án kế tiếp (`DF-02`):
//     (ketQuaVideo === 'Đạt' hoặc 'Pass') VÀ (TongDiem >= DiemDatToiThieu).
// =========================================================================
router.post('/teacher/grade', isTeacherOrAdmin, async (req, res) => {
  const pool = getPool();
  try {
    const { maBaiNop, ketQuaVideo, tongDiem, diemVideo, nhanXet } = req.body;
    const maGiaoVien = parseInt(getTeacherId(req), 10);

    if (!maBaiNop || !ketQuaVideo) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng cung cấp đầy đủ maBaiNop và kết quả kiểm duyệt video (ketQuaVideo).'
      });
    }

    // 1. Kiểm tra bài nộp kèm mốc điểm đạt của dự án
    const bnRes = await pool.request()
      .input('maBaiNop', sql.Int, maBaiNop)
      .query(`
        SELECT bn.MaBaiNop, bn.MaNguoiDung, bn.MaDuAn, bn.TrangThai,
               kq.DiemCode, kq.KetQuaCode,
               ISNULL(da.DiemDatToiThieu, 8.0) AS DiemDatToiThieu
        FROM BaiNop bn
        LEFT JOIN KetQuaDiem kq ON bn.MaBaiNop = kq.MaBaiNop
        LEFT JOIN DuAnBaiTap da ON bn.MaDuAn = da.MaDuAn
        WHERE bn.MaBaiNop = @maBaiNop
      `);

    if (bnRes.recordset.length === 0) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy bài nộp' });
    }

    const sub = bnRes.recordset[0];
    const diemCodeNum = sub.DiemCode !== null && sub.DiemCode !== undefined ? Number(sub.DiemCode) : 10.0;
    const nguongDat = sub.DiemDatToiThieu !== null && sub.DiemDatToiThieu !== undefined ? Number(sub.DiemDatToiThieu) : DEFAULT_PASS_THRESHOLD;

    let diemVideoNum = null;
    let diemFinal;

    if (diemVideo !== undefined && diemVideo !== null && String(diemVideo).trim() !== '') {
      const parsedVideo = Number(diemVideo);
      if (!Number.isFinite(parsedVideo) || parsedVideo < 0 || parsedVideo > MAX_SCORE) {
        return res.status(400).json({ success: false, message: 'Điểm Video phải nằm trong khoảng từ 0 đến 10.' });
      }
      const calc = calculateProjectFinalScore(diemCodeNum, parsedVideo, nguongDat);
      diemVideoNum = calc.DiemVideo;
      diemFinal = calc.TongDiem;
    } else {
      const diemTho = tongDiem !== undefined && tongDiem !== null && tongDiem !== ''
        ? parseFloat(tongDiem)
        : diemCodeNum;
      diemFinal = lamTron2ChuSo(Math.min(MAX_SCORE, Math.max(0.0, Number.isNaN(diemTho) ? 0.0 : diemTho)));
    }

    // 2. Cập nhật KetQuaDiem (giữ đúng MaNguoiDung là mã học sinh nộp bài, lưu DiemVideo và TongDiem trung bình cộng)
    await pool.request()
      .input('maBaiNop', sql.Int, maBaiNop)
      .input('maHocSinh', sql.Int, sub.MaNguoiDung)
      .input('diemVideo', sql.Decimal(5, 2), diemVideoNum)
      .input('ketQuaVideo', sql.NVarChar(30), ketQuaVideo)
      .input('tongDiem', sql.Decimal(5, 2), diemFinal)
      .input('nhanXet', sql.NVarChar(sql.MAX), nhanXet || 'Đạt yêu cầu mô hình thực tế.')
      .query(`
        UPDATE KetQuaDiem
        SET MaNguoiDung = @maHocSinh,
            DiemVideo = @diemVideo,
            KetQuaVideo = @ketQuaVideo,
            TongDiem = @tongDiem,
            NhanXet = @nhanXet,
            NgayChotDiem = CURRENT_TIMESTAMP
        WHERE MaBaiNop = @maBaiNop
      `);

    // 3. Cập nhật trạng thái BaiNop thành N'Đã chốt điểm'
    await pool.request()
      .input('maBaiNop', sql.Int, maBaiNop)
      .query(`
        UPDATE BaiNop
        SET TrangThai = N'Đã chốt điểm'
        WHERE MaBaiNop = @maBaiNop
      `);

    // 4. THỰC THI CHUẨN NGHIỆP VỤ DF-02:
    let unlockedProjects = [];
    const isPass = (ketQuaVideo === 'Đạt' || ketQuaVideo === 'Pass') && diemFinal >= nguongDat;

    if (isPass && sub.MaDuAn) {
      const nextProjectsRes = await pool.request()
        .input('maDuAnCurrent', sql.Int, sub.MaDuAn)
        .query(`
          SELECT MaDuAn, TenDuAn, CapDo 
          FROM DuAnBaiTap 
          WHERE MaDuAnTienQuyet = @maDuAnCurrent
        `);

      unlockedProjects = nextProjectsRes.recordset;
    }

    realtimeBus.broadcast('submissions_updated', { maBaiNop, maDuAn: sub.MaDuAn, maNguoiDung: sub.MaNguoiDung, trangThai: 'Đã chốt điểm' });

    return res.json({
      success: true,
      message: '✅ Đã chốt điểm và lưu minh chứng thành công (KQBN.02)!',
      maBaiNop,
      diemCode: diemCodeNum,
      diemVideo: diemVideoNum,
      nguongDiemDat: nguongDat,
      tongDiem: diemFinal,
      ketQuaVideo,
      trangThai: 'Đã chốt điểm',
      df02_unlocked: isPass && unlockedProjects.length > 0,
      unlockedProjects: unlockedProjects.map(p => ({
        maDuAn: p.MaDuAn,
        tenDuAn: p.TenDuAn,
        capDo: p.CapDo
      }))
    });

  } catch (err) {
    console.error('Lỗi chốt điểm:', err);
    return res.status(500).json({ success: false, message: 'Lỗi server khi chốt điểm: ' + err.message });
  }
});

// =========================================================================
// 5. GET /api/lotrinh - Lấy danh sách Lộ trình học kèm Dự án (MOD-02, MOD-03)
// =========================================================================
router.get('/lotrinh', isLoggedIn, async (req, res) => {
  try {
    const pool = getPool();
    const studentId = getStudentId(req) || 3;

    // Lấy tất cả lộ trình
    const ltRes = await pool.request().query(`
      SELECT MaLoTrinh, TenLoTrinh, ChuDe, CapDo, ThuTuHoc, MoTa, TrangThai
      FROM KhoaHocLoTrinh
      WHERE TrangThai = N'Đang hoạt động'
      ORDER BY ThuTuHoc ASC
    `);

    // Lấy tất cả dự án kèm tiền quyết
    const daRes = await pool.request()
      .input('studentId', sql.Int, studentId)
      .query(`
        SELECT 
          da.MaDuAn, da.MaLoTrinh, da.TenDuAn, da.YeuCauDuAn, da.NgayGiao, da.HanNop, da.CapDo, 
          da.ThoiGianNopVideoPhut, ISNULL(da.DiemDatToiThieu, 8.0) AS DiemDatToiThieu,
          da.TrangThai, da.MaDuAnTienQuyet,
          tq.TenDuAn AS TenDuAnTienQuyet,
          (
            SELECT TOP 1 bn.TrangThai 
            FROM BaiNop bn 
            WHERE bn.MaDuAn = da.MaDuAn AND bn.MaNguoiDung = @studentId 
            ORDER BY bn.MaBaiNop DESC
          ) AS TrangThaiBaiNopHienTai,
          (
            SELECT TOP 1 ISNULL(kq.TongDiem, kq.DiemCode) 
            FROM BaiNop bn 
            JOIN KetQuaDiem kq ON bn.MaBaiNop = kq.MaBaiNop 
            WHERE bn.MaDuAn = da.MaDuAn AND bn.MaNguoiDung = @studentId 
            ORDER BY ISNULL(kq.TongDiem, kq.DiemCode) DESC, bn.MaBaiNop DESC
          ) AS DiemHienTai
        FROM DuAnBaiTap da
        LEFT JOIN DuAnBaiTap tq ON da.MaDuAnTienQuyet = tq.MaDuAn
        ORDER BY da.TenDuAn ASC
      `);

    // Gán cờ isUnlocked theo DF-02 bằng hàm dùng chung
    const projectsWithLock = [];
    for (const project of daRes.recordset) {
      let isUnlocked = true;
      let unlockReason = 'Dự án cơ bản';

      if (project.MaDuAnTienQuyet) {
        isUnlocked = await kiemTraDaQuaBaiTienQuyet(pool, project.MaDuAnTienQuyet, studentId);
        unlockReason = isUnlocked
          ? `Đã mở khóa tự động nhờ hoàn thành '${project.TenDuAnTienQuyet}' (DF-02)`
          : `Yêu cầu hoàn thành đạt bài '${project.TenDuAnTienQuyet}' (DF-02)`;
      }

      projectsWithLock.push({ ...project, isUnlocked, unlockReason });
    }

    // Lấy học liệu đã xuất bản liên kết lộ trình (TCPP.01)
    const hlRes = await pool.request().query(`
      SELECT MaHocLieu, MaLoTrinh, TenHocLieu, LoaiHocLieu, NoiDung, DuongDanTep, CoCanCapNhat, TrangThai
      FROM HocLieu
      WHERE TrangThai LIKE N'%xuất bản%' OR TrangThai = N'Xuất bản'
      ORDER BY MaHocLieu ASC
    `);

    // Ghép dự án và học liệu vào từng lộ trình
    const lotrinhList = ltRes.recordset.map(lt => {
      return {
        ...lt,
        duAnList: projectsWithLock.filter(da => da.MaLoTrinh === lt.MaLoTrinh),
        hocLieuList: hlRes.recordset.filter(hl => hl.MaLoTrinh === lt.MaLoTrinh)
      };
    });

    return res.json({ success: true, lotrinhList });
  } catch (err) {
    console.error('Lỗi lấy danh sách lộ trình:', err);
    return res.status(500).json({ success: false, message: 'Lỗi server khi lấy lộ trình' });
  }
});

// =========================================================================
// 6. POST /api/teacher/projects - Giáo viên giao dự án mới + TestCase (QLDA.01)
// =========================================================================
router.post('/teacher/projects', isTeacherOrAdmin, async (req, res) => {
  const pool = getPool();
  try {
    const { tenDuAn, maLoTrinh, maDuAnTienQuyet, yeuCauDuAn, hanNop, capDo, testCases } = req.body;
    const rawVideoLimit = req.body.thoiGianNopVideoPhut !== undefined ? req.body.thoiGianNopVideoPhut : req.body.ThoiGianNopVideoPhut;
    const rawPassScore = req.body.diemDatToiThieu !== undefined ? req.body.diemDatToiThieu : req.body.DiemDatToiThieu;
    const maGiaoVien = parseInt(getTeacherId(req));

    if (!tenDuAn || !yeuCauDuAn) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng nhập đầy đủ Tên dự án và Yêu cầu dự án.'
      });
    }

    const videoLimitCheck = chuanHoaThoiGianNopVideo(rawVideoLimit);
    if (!videoLimitCheck.ok) {
      return res.status(400).json({ success: false, message: videoLimitCheck.message });
    }
    const thoiGianNopVideoPhutVal = videoLimitCheck.value;

    const passScoreCheck = chuanHoaDiemDatToiThieu(rawPassScore);
    if (!passScoreCheck.ok) {
      return res.status(400).json({ success: false, message: passScoreCheck.message });
    }
    const diemDatToiThieuVal = passScoreCheck.value;

    const hanNopVal = hanNop ? new Date(hanNop) : new Date(Date.now() + 30 * 24 * 3600 * 1000);
    const capDoVal = capDo || 'Cơ bản';
    const maLoTrinhVal = maLoTrinh ? parseInt(maLoTrinh) : null;
    const maDuAnTienQuyetVal = maDuAnTienQuyet ? parseInt(maDuAnTienQuyet) : null;

    // 1. Tạo dự án trong DuAnBaiTap
    const insertProject = await pool.request()
      .input('maGiaoVien', sql.Int, maGiaoVien)
      .input('maLoTrinh', sql.Int, maLoTrinhVal)
      .input('maDuAnTienQuyet', sql.Int, maDuAnTienQuyetVal)
      .input('tenDuAn', sql.NVarChar(200), tenDuAn)
      .input('yeuCauDuAn', sql.NVarChar(sql.MAX), yeuCauDuAn)
      .input('hanNop', sql.DateTime, hanNopVal)
      .input('capDo', sql.NVarChar(50), capDoVal)
      .input('thoiGianNopVideoPhut', sql.Int, thoiGianNopVideoPhutVal)
      .input('diemDatToiThieu', sql.Decimal(4, 2), diemDatToiThieuVal)
      .query(`
        INSERT INTO DuAnBaiTap (MaNguoiDung, MaLoTrinh, MaDuAnTienQuyet, TenDuAn, YeuCauDuAn, HanNop, CapDo, ThoiGianNopVideoPhut, DiemDatToiThieu, TrangThai)
        OUTPUT INSERTED.MaDuAn
        VALUES (@maGiaoVien, @maLoTrinh, @maDuAnTienQuyet, @tenDuAn, @yeuCauDuAn, @hanNop, @capDo, @thoiGianNopVideoPhut, @diemDatToiThieu, N'Đang mở')
      `);

    const newMaDuAn = insertProject.recordset[0].MaDuAn;
    let addedCount = 0;

    // 2. Thêm danh sách TestCase nếu có
    if (Array.isArray(testCases) && testCases.length > 0) {
      for (const tc of testCases) {
        const out = tc.expectedOutput || tc.output || tc.KetQuaDauRa;
        if (out) {
          await pool.request()
            .input('maDuAn', sql.Int, newMaDuAn)
            .input('input', sql.NVarChar(sql.MAX), tc.input || tc.DuLieuDauVao || '')
            .input('output', sql.NVarChar(sql.MAX), out)
            .input('weight', sql.Decimal(5, 2), tc.weight || tc.TrongSoDiem || 1.0)
            .input('hint', sql.NVarChar(sql.MAX), tc.hint || tc.GoiYSuaLoi || '')
            .query(`
              INSERT INTO TestCase (MaDuAn, DuLieuDauVao, KetQuaDauRa, TrongSoDiem, GoiYSuaLoi)
              VALUES (@maDuAn, @input, @output, @weight, @hint)
            `);
          addedCount++;
        }
      }
    }

    realtimeBus.broadcast('projects_updated', { maDuAn: newMaDuAn, trangThai: 'Đang mở' });

    return res.json({
      success: true,
      message: '✅ Đã giao dự án thực hành và khởi tạo bộ TestCase thành công (QLDA.01)!',
      maDuAn: newMaDuAn,
      tenDuAn,
      thoiGianNopVideoPhut: thoiGianNopVideoPhutVal,
      diemDatToiThieu: diemDatToiThieuVal,
      testCasesCount: addedCount
    });

  } catch (err) {
    console.error('Lỗi giao dự án:', err);
    return res.status(500).json({ success: false, message: 'Lỗi server khi giao dự án: ' + err.message });
  }
});

// =========================================================================
// 6.1 PATCH & POST /api/projects/:id/status - Giáo viên/Admin Đóng/Mở dự án (QLDA.01)
// =========================================================================
const handleToggleProjectStatus = async (req, res) => {
  try {
    const pool = getPool();
    const id = parseInt(req.params.id, 10);
    if (!id) {
      return res.status(400).json({ success: false, message: 'Mã dự án không hợp lệ.' });
    }

    const cur = await pool.request()
      .input('id', sql.Int, id)
      .query(`SELECT MaDuAn, TenDuAn, TrangThai FROM DuAnBaiTap WHERE MaDuAn = @id`);
    if (cur.recordset.length === 0) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy dự án/bài tập.' });
    }

    const allowed = ['Đang mở', 'Đã đóng'];
    const requested = req.body && (req.body.trangThai || req.body.TrangThai);
    const nextStatus = allowed.includes(requested)
      ? requested
      : (cur.recordset[0].TrangThai === 'Đã đóng' ? 'Đang mở' : 'Đã đóng');

    const upd = await pool.request()
      .input('id', sql.Int, id)
      .input('trangThai', sql.NVarChar(30), nextStatus)
      .query(`
        UPDATE DuAnBaiTap SET TrangThai = @trangThai
        OUTPUT INSERTED.MaDuAn, INSERTED.TenDuAn, INSERTED.TrangThai
        WHERE MaDuAn = @id
      `);

    realtimeBus.broadcast('projects_updated', { maDuAn: upd.recordset[0].MaDuAn, trangThai: nextStatus });

    return res.json({
      success: true,
      message: `Đã chuyển trạng thái bài tập "${upd.recordset[0].TenDuAn}" sang "${nextStatus}".`,
      project: upd.recordset[0]
    });
  } catch (err) {
    console.error('Lỗi cập nhật trạng thái dự án (QLDA.01):', err);
    return res.status(500).json({ success: false, message: 'Lỗi server khi cập nhật trạng thái bài tập.' });
  }
};
router.patch('/projects/:id/status', isTeacherOrAdmin, handleToggleProjectStatus);
router.post('/projects/:id/status', isTeacherOrAdmin, handleToggleProjectStatus);

// GET /api/teacher/projects/:id/testcases - Lấy chi tiết dự án & danh sách TestCase để chỉnh sửa (QLDA.01)
router.get('/teacher/projects/:id/testcases', isTeacherOrAdmin, async (req, res) => {
  const pool = getPool();
  try {
    const projectId = parseInt(req.params.id);
    const projRes = await pool.request()
      .input('id', sql.Int, projectId)
      .query(`SELECT MaDuAn, TenDuAn, MaLoTrinh, MaDuAnTienQuyet, YeuCauDuAn, HanNop, CapDo, ThoiGianNopVideoPhut, ISNULL(DiemDatToiThieu, 8.0) AS DiemDatToiThieu, TrangThai FROM DuAnBaiTap WHERE MaDuAn = @id`);
    
    if (projRes.recordset.length === 0) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy dự án' });
    }

    const tcRes = await pool.request()
      .input('id', sql.Int, projectId)
      .query(`SELECT MaTestCase, DuLieuDauVao, KetQuaDauRa, TrongSoDiem, GoiYSuaLoi FROM TestCase WHERE MaDuAn = @id ORDER BY MaTestCase ASC`);

    return res.json({
      success: true,
      project: projRes.recordset[0],
      testCases: tcRes.recordset
    });
  } catch (err) {
    console.error('Lỗi lấy TestCase của dự án:', err);
    return res.status(500).json({ success: false, message: 'Lỗi server: ' + err.message });
  }
});

// PUT /api/teacher/projects/:id - Cập nhật dự án & cập nhật bộ TestCase (QLDA.01)
router.put('/teacher/projects/:id', isTeacherOrAdmin, async (req, res) => {
  const pool = getPool();
  try {
    const projectId = parseInt(req.params.id);
    const { tenDuAn, maLoTrinh, maDuAnTienQuyet, yeuCauDuAn, hanNop, capDo, testCases } = req.body;
    const rawVideoLimit = req.body.thoiGianNopVideoPhut !== undefined ? req.body.thoiGianNopVideoPhut : req.body.ThoiGianNopVideoPhut;
    const rawPassScore = req.body.diemDatToiThieu !== undefined ? req.body.diemDatToiThieu : req.body.DiemDatToiThieu;

    if (!tenDuAn || !yeuCauDuAn) {
      return res.status(400).json({ success: false, message: 'Vui lòng nhập đầy đủ Tên dự án và Yêu cầu dự án.' });
    }

    const videoLimitCheck = chuanHoaThoiGianNopVideo(rawVideoLimit);
    if (!videoLimitCheck.ok) {
      return res.status(400).json({ success: false, message: videoLimitCheck.message });
    }
    const thoiGianNopVideoPhutVal = videoLimitCheck.value;

    const passScoreCheck = chuanHoaDiemDatToiThieu(rawPassScore);
    if (!passScoreCheck.ok) {
      return res.status(400).json({ success: false, message: passScoreCheck.message });
    }
    const diemDatToiThieuVal = passScoreCheck.value;

    const hanNopVal = hanNop ? new Date(hanNop) : null;
    const capDoVal = capDo || 'Cơ bản';
    const maLoTrinhVal = maLoTrinh ? parseInt(maLoTrinh) : null;
    const maDuAnTienQuyetVal = maDuAnTienQuyet ? parseInt(maDuAnTienQuyet) : null;

    // 1. Cập nhật thông tin dự án
    await pool.request()
      .input('id', sql.Int, projectId)
      .input('maLoTrinh', sql.Int, maLoTrinhVal)
      .input('maDuAnTienQuyet', sql.Int, maDuAnTienQuyetVal)
      .input('tenDuAn', sql.NVarChar(200), tenDuAn)
      .input('yeuCauDuAn', sql.NVarChar(sql.MAX), yeuCauDuAn)
      .input('hanNop', sql.DateTime, hanNopVal)
      .input('capDo', sql.NVarChar(50), capDoVal)
      .input('thoiGianNopVideoPhut', sql.Int, thoiGianNopVideoPhutVal)
      .input('diemDatToiThieu', sql.Decimal(4, 2), diemDatToiThieuVal)
      .query(`
        UPDATE DuAnBaiTap
        SET MaLoTrinh = @maLoTrinh,
            MaDuAnTienQuyet = @maDuAnTienQuyet,
            TenDuAn = @tenDuAn,
            YeuCauDuAn = @yeuCauDuAn,
            HanNop = ISNULL(@hanNop, HanNop),
            CapDo = @capDo,
            ThoiGianNopVideoPhut = @thoiGianNopVideoPhut,
            DiemDatToiThieu = @diemDatToiThieu
        WHERE MaDuAn = @id
      `);

    // 2. Cập nhật bộ TestCase: Xóa cũ và thêm mới
    let addedCount = 0;
    if (Array.isArray(testCases)) {
      await pool.request()
        .input('maDuAn', sql.Int, projectId)
        .query(`DELETE FROM TestCase WHERE MaDuAn = @maDuAn`);

      for (const tc of testCases) {
        const out = tc.expectedOutput || tc.output || tc.KetQuaDauRa;
        if (out) {
          await pool.request()
            .input('maDuAn', sql.Int, projectId)
            .input('input', sql.NVarChar(sql.MAX), tc.input || tc.DuLieuDauVao || '')
            .input('output', sql.NVarChar(sql.MAX), out)
            .input('weight', sql.Decimal(5, 2), tc.weight || tc.TrongSoDiem || 1.0)
            .input('hint', sql.NVarChar(sql.MAX), tc.hint || tc.GoiYSuaLoi || '')
            .query(`
              INSERT INTO TestCase (MaDuAn, DuLieuDauVao, KetQuaDauRa, TrongSoDiem, GoiYSuaLoi)
              VALUES (@maDuAn, @input, @output, @weight, @hint)
            `);
          addedCount++;
        }
      }
    }

    realtimeBus.broadcast('projects_updated', { maDuAn: projectId, action: 'update' });

    return res.json({
      success: true,
      message: '✅ Đã cập nhật dự án và đồng bộ bộ TestCase mới thành công (QLDA.01)!',
      maDuAn: projectId,
      tenDuAn,
      thoiGianNopVideoPhut: thoiGianNopVideoPhutVal,
      diemDatToiThieu: diemDatToiThieuVal,
      testCasesCount: addedCount
    });

  } catch (err) {
    console.error('Lỗi cập nhật dự án:', err);
    return res.status(500).json({ success: false, message: 'Lỗi server khi cập nhật: ' + err.message });
  }
});

// =========================================================================
// 7. GET /api/submissions/:id - Xem chi tiết bài nộp & LogLoi (DF-04)
// =========================================================================
router.get('/submissions/:id', isLoggedIn, async (req, res) => {
  try {
    const pool = getPool();
    const id = parseInt(req.params.id);

    const result = await pool.request()
      .input('id', sql.Int, id)
      .query(`
        SELECT 
          bn.MaBaiNop, bn.MaNguoiDung, nd.HoTen AS TenHocSinh, nd.Email,
          da.MaDuAn, da.TenDuAn, da.CapDo, da.ThoiGianNopVideoPhut, ISNULL(da.DiemDatToiThieu, 8.0) AS DiemDatToiThieu,
          bn.MaNguon, bn.VideoVanHanh, bn.ThoiGianNop, bn.HanNopVideo, bn.TrangThai,
          kq.DiemCode, kq.DiemVideo, kq.KetQuaCode, kq.LogLoi, kq.ThoiGianChay_ms,
          kq.KetQuaVideo, kq.TongDiem, kq.NhanXet, kq.NgayChotDiem,
          mc.TenMayCham, mc.DiaChiAPI
        FROM BaiNop bn
        JOIN NguoiDung nd ON bn.MaNguoiDung = nd.MaNguoiDung
        LEFT JOIN DuAnBaiTap da ON bn.MaDuAn = da.MaDuAn
        LEFT JOIN KetQuaDiem kq ON bn.MaBaiNop = kq.MaBaiNop
        LEFT JOIN MayCham mc ON kq.MaMayCham = mc.MaMayCham
        WHERE bn.MaBaiNop = @id
      `);

    if (result.recordset.length === 0) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy bài nộp' });
    }

    return res.json({ success: true, submission: result.recordset[0] });
  } catch (err) {
    console.error('Lỗi lấy chi tiết bài nộp:', err);
    return res.status(500).json({ success: false, message: 'Lỗi server khi lấy chi tiết bài nộp' });
  }
});

// =========================================================================
// 8. QUẢN LÝ LỚP HỌC & THEO DÕI TIẾN ĐỘ (KTĐG.01 - TS. VŨ THỊ TRÀ - LỚP 10/1)
// =========================================================================
router.get('/teacher/class-roster', isTeacherOrAdmin, async (req, res) => {
  try {
    const pool = getPool();
    const teacherId = getTeacherId(req) || 2;
    const requestedLop = (req.query.lop || '').toString().trim();
    const stuckThresholdDays = Math.max(1, parseInt(req.query.stuckDays, 10) || 7);

    const [classRes, allClassesRes, openProjRes] = await Promise.all([
      pool.request()
        .input('teacherId', sql.Int, teacherId)
        .query(`
          SELECT TOP 1 MaLop, TenLop, KhoiLop, NienKhoa, MoTa
          FROM LopHoc
          WHERE MaGiaoVienCN = @teacherId OR TenLop = N'10/1'
          ORDER BY MaLop ASC
        `),
      pool.request().query(`
        SELECT TenLop FROM LopHoc
        UNION
        SELECT DISTINCT Lop AS TenLop FROM NguoiDung WHERE VaiTro = N'Học sinh' AND Lop IS NOT NULL AND LTRIM(RTRIM(Lop)) <> ''
        ORDER BY TenLop ASC
      `),
      pool.request().query(`
        SELECT COUNT(*) AS TongSoDuAn FROM DuAnBaiTap WHERE TrangThai != N'Đã đóng'
      `)
    ]);

    const defaultLop = classRes.recordset[0] || { TenLop: '10/1', KhoiLop: 10, NienKhoa: '2025-2026', MoTa: 'Lớp Chuyên Kỹ Thuật Robotics 10/1' };
    const selectedLop = requestedLop || defaultLop.TenLop;
    const totalOpenProjects = Math.max(1, parseInt(openProjRes.recordset[0]?.TongSoDuAn, 10) || 5);
    const availableClasses = allClassesRes.recordset.map(r => r.TenLop).filter(Boolean);
    if (!availableClasses.includes(defaultLop.TenLop)) availableClasses.unshift(defaultLop.TenLop);

    const stuReq = pool.request();
    let lopFilterSql = '';
    if (selectedLop !== 'all') {
      stuReq.input('tenLop', sql.NVarChar, selectedLop);
      lopFilterSql = selectedLop === defaultLop.TenLop
        ? 'AND (nd.Lop = @tenLop OR nd.Lop IS NULL)'
        : 'AND nd.Lop = @tenLop';
    }

    const studentsRes = await stuReq.query(`
      SELECT 
        nd.MaNguoiDung, nd.HoTen, nd.Email, nd.Lop, nd.TruongHoc, nd.MaDinhDanhHS,
        nd.TrangThaiXacThucThe, nd.TrangThai, nd.AnhTheHocSinh, nd.NgayTao,
        (
          SELECT COUNT(DISTINCT bn.MaDuAn)
          FROM BaiNop bn
          JOIN DuAnBaiTap da ON bn.MaDuAn = da.MaDuAn
          JOIN KetQuaDiem kq ON bn.MaBaiNop = kq.MaBaiNop
          WHERE bn.MaNguoiDung = nd.MaNguoiDung
            AND (kq.KetQuaVideo = N'Đạt' OR kq.TongDiem >= ISNULL(da.DiemDatToiThieu, 8.0))
        ) AS SoDuAnHoanThanh,
        (
          SELECT ROUND(AVG(kq.TongDiem), 1)
          FROM BaiNop bn
          JOIN KetQuaDiem kq ON bn.MaBaiNop = kq.MaBaiNop
          WHERE bn.MaNguoiDung = nd.MaNguoiDung AND kq.TongDiem IS NOT NULL
        ) AS DiemTrungBinh,
        (
          SELECT MAX(COALESCE(kq.NgayChotDiem, bn.ThoiGianNop))
          FROM BaiNop bn
          LEFT JOIN KetQuaDiem kq ON bn.MaBaiNop = kq.MaBaiNop
          WHERE bn.MaNguoiDung = nd.MaNguoiDung
        ) AS LanHoatDongCuoi
      FROM NguoiDung nd
      WHERE nd.VaiTro = N'Học sinh' ${lopFilterSql}
      ORDER BY nd.TrangThai DESC, nd.HoTen ASC
    `);

    const nowMs = Date.now();
    let stuckCount = 0;
    const students = studentsRes.recordset.map(s => {
      const completed = s.SoDuAnHoanThanh || 0;
      const pct = Math.min(100, Math.round((completed / totalOpenProjects) * 100));
      const lastActivity = s.LanHoatDongCuoi ? new Date(s.LanHoatDongCuoi) : new Date(s.NgayTao || nowMs);
      const inactiveDays = Math.max(0, Math.floor((nowMs - lastActivity.getTime()) / (1000 * 60 * 60 * 24)));
      const isStuck = (s.TrangThai === 'Đang hoạt động') && (completed < totalOpenProjects) && (inactiveDays >= stuckThresholdDays);
      if (isStuck) stuckCount++;

      let danhHieu = 'Đang Khởi Động';
      if (pct >= 100) danhHieu = 'Bậc Thầy Robotics';
      else if (pct >= 60) danhHieu = 'Kỹ Sư Thực Hành';
      else if (completed >= 1) danhHieu = 'Học Viên Tích Cực';

      return {
        ...s,
        DanhHieu: danhHieu,
        SoDuAnDat: completed,
        TongSoDuAn: totalOpenProjects,
        TienTrinhPhanTram: pct,
        SoDuAnDatText: `${completed}/${totalOpenProjects} Dự án`,
        SoNgayKhongTienTrien: inactiveDays,
        BiKetBai: isStuck,
        LyDoCanhBao: isStuck ? `Chưa hoàn thành bài mới trong ${inactiveDays} ngày (ngưỡng ${stuckThresholdDays} ngày)` : null
      };
    });

    return res.json({
      success: true,
      lop: { ...defaultLop, TenLopHienTai: selectedLop },
      availableClasses,
      stuckThresholdDays,
      totalOpenProjects,
      stuckCount,
      students
    });
  } catch (err) {
    console.error('Lỗi lấy danh sách lớp giáo viên:', err);
    return res.status(500).json({ success: false, message: 'Lỗi server khi lấy danh sách lớp học: ' + err.message });
  }
});

router.post('/teacher/approve-student/:id', isTeacherOrAdmin, async (req, res) => {
  const userId = parseInt(req.params.id, 10);
  if (isNaN(userId)) {
    return res.status(400).json({ success: false, message: 'Mã học sinh không hợp lệ' });
  }

  try {
    const pool = getPool();
    const stuRes = await pool.request()
      .input('id', sql.Int, userId)
      .query('SELECT MaNguoiDung, HoTen, Lop, MaDinhDanhHS, AnhTheHocSinh FROM NguoiDung WHERE MaNguoiDung = @id');

    if (stuRes.recordset.length === 0) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy hồ sơ học sinh cần xác thực.' });
    }

    const stu = stuRes.recordset[0];
    if (!stu.AnhTheHocSinh || !String(stu.AnhTheHocSinh).trim()) {
      return res.status(400).json({
        success: false,
        missingCard: true,
        message: `Học sinh ${stu.HoTen} chưa cung cấp file ảnh thẻ học sinh. Vui lòng bấm yêu cầu học sinh tải lên ảnh thẻ trước khi xác thực!`
      });
    }

    const nextCardStatus = 'Đã xác thực (GVCN duyệt)';

    await pool.request()
      .input('id', sql.Int, userId)
      .input('xacThuc', sql.NVarChar(50), nextCardStatus)
      .query(`
        UPDATE NguoiDung
        SET TrangThai = N'Đang hoạt động',
            TrangThaiXacThucThe = @xacThuc
        WHERE MaNguoiDung = @id
      `);

    realtimeBus.broadcast('users_updated', { userId, action: 'approve' });

    return res.json({
      success: true,
      trangThaiXacThucThe: nextCardStatus,
      message: `Giáo viên chủ nhiệm đã xác thực thẻ của ${stu.HoTen} (${stu.MaDinhDanhHS || '#' + userId}) và chấp thuận vào Lớp ${stu.Lop || '10/1'}!`
    });
  } catch (err) {
    console.error('Lỗi GVCN duyệt học sinh:', err);
    return res.status(500).json({ success: false, message: 'Lỗi server khi duyệt học sinh' });
  }
});

router.post('/teacher/reject-student-card/:id', isTeacherOrAdmin, async (req, res) => {
  const userId = parseInt(req.params.id, 10);
  if (isNaN(userId)) {
    return res.status(400).json({ success: false, message: 'Mã học sinh không hợp lệ' });
  }

  try {
    const pool = getPool();
    const stuRes = await pool.request()
      .input('id', sql.Int, userId)
      .query('SELECT MaNguoiDung, HoTen, MaDinhDanhHS, AnhTheHocSinh FROM NguoiDung WHERE MaNguoiDung = @id');

    if (stuRes.recordset.length === 0) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy hồ sơ học sinh.' });
    }

    const stu = stuRes.recordset[0];
    const hasCard = Boolean(stu.AnhTheHocSinh && String(stu.AnhTheHocSinh).trim());
    const nextCardStatus = 'Yêu cầu cung cấp ảnh thẻ';

    await pool.request()
      .input('id', sql.Int, userId)
      .input('xacThuc', sql.NVarChar(50), nextCardStatus)
      .query(`
        UPDATE NguoiDung
        SET TrangThaiXacThucThe = @xacThuc
        WHERE MaNguoiDung = @id
      `);

    realtimeBus.broadcast('users_updated', { userId, action: 'reject-card' });

    return res.json({
      success: true,
      trangThaiXacThucThe: nextCardStatus,
      message: hasCard
        ? `Ảnh thẻ của ${stu.HoTen} (${stu.MaDinhDanhHS || '#' + userId}) chưa đạt yêu cầu — đã gửi yêu cầu cung cấp lại ảnh thẻ rõ nét.`
        : `Học sinh ${stu.HoTen} (${stu.MaDinhDanhHS || '#' + userId}) chưa có ảnh thẻ — đã gửi yêu cầu cung cấp file ảnh thẻ học sinh.`
    });
  } catch (err) {
    console.error('Lỗi từ chối ảnh thẻ học sinh:', err);
    return res.status(500).json({ success: false, message: 'Lỗi server khi cập nhật trạng thái ảnh thẻ' });
  }
});

// =========================================================================
// 9. THEO DÕI TIẾN ĐỘ HỌC TẬP CỦA TỪNG HỌC SINH (KTĐG.01 & DF-02)
// =========================================================================
async function buildStudentProgressData(pool, studentId, stuckThresholdDays = 7) {
  const [stuRes, projRes, subRes, examRes] = await Promise.all([
    pool.request()
      .input('id', sql.Int, studentId)
      .query(`
        SELECT MaNguoiDung, HoTen, Email, VaiTro, Lop, TruongHoc, MaDinhDanhHS,
               TrangThai, TrangThaiXacThucThe, AnhTheHocSinh, AnhDaiDien, NgayTao
        FROM NguoiDung
        WHERE MaNguoiDung = @id
      `),
    pool.request().query(`
      SELECT da.MaDuAn, da.TenDuAn, da.CapDo, da.HanNop, da.TrangThai, da.MaDuAnTienQuyet, da.MaLoTrinh,
             ISNULL(da.DiemDatToiThieu, 8.0) AS DiemDatToiThieu,
             tq.TenDuAn AS TenDuAnTienQuyet,
             lt.TenLoTrinh, lt.ThuTuHoc
      FROM DuAnBaiTap da
      LEFT JOIN DuAnBaiTap tq ON da.MaDuAnTienQuyet = tq.MaDuAn
      LEFT JOIN KhoaHocLoTrinh lt ON da.MaLoTrinh = lt.MaLoTrinh
      WHERE da.TrangThai != N'Đã đóng'
      ORDER BY
        CASE da.CapDo
          WHEN N'Cơ bản' THEN 1
          WHEN N'Trung bình' THEN 2
          WHEN N'Nâng cao' THEN 3
          WHEN N'Chuyên sâu' THEN 4
          ELSE 5
        END,
        da.MaDuAn ASC
    `),
    pool.request()
      .input('studentId', sql.Int, studentId)
      .query(`
        SELECT bn.MaBaiNop, bn.MaDuAn, bn.TrangThai, bn.ThoiGianNop,
               ISNULL(da.DiemDatToiThieu, 8.0) AS DiemDatToiThieu,
               kq.DiemCode, kq.DiemVideo, kq.KetQuaCode, kq.KetQuaVideo, kq.TongDiem, kq.NhanXet, kq.NgayChotDiem
        FROM BaiNop bn
        JOIN DuAnBaiTap da ON bn.MaDuAn = da.MaDuAn
        LEFT JOIN KetQuaDiem kq ON bn.MaBaiNop = kq.MaBaiNop
        WHERE bn.MaNguoiDung = @studentId AND bn.MaDuAn IS NOT NULL
        ORDER BY bn.MaBaiNop DESC
      `),
    pool.request()
      .input('studentId', sql.Int, studentId)
      .query(`
        SELECT bn.MaBaiNop, bn.MaBaiThi, bt.TenBaiThi, bn.SoLanChuyenTabHS, bt.SoLanChuyenTab AS GioiHanChuyenTab,
               bn.TrangThai AS TrangThaiBaiNop, bn.ThoiGianNop,
               kq.DiemCode, kq.TongDiem, kq.KetQuaCode
        FROM BaiNop bn
        JOIN BaiThi bt ON bn.MaBaiThi = bt.MaBaiThi
        LEFT JOIN KetQuaDiem kq ON bn.MaBaiNop = kq.MaBaiNop
        WHERE bn.MaNguoiDung = @studentId AND bn.MaBaiThi IS NOT NULL
        ORDER BY bn.MaBaiNop DESC
      `)
  ]);

  if (stuRes.recordset.length === 0) return null;
  const student = stuRes.recordset[0];
  const submissions = subRes.recordset;

  const isRowPassed = (row) => {
    if (!row) return false;
    const passMark = Number(row.DiemDatToiThieu ?? 8.0);
    if (row.TrangThai === 'Đã chốt điểm' && ((row.TongDiem !== null && Number(row.TongDiem) >= passMark) || row.KetQuaVideo === 'Đạt')) {
      return true;
    }
    if ((row.TrangThai === 'Chờ duyệt Video' || row.TrangThai === 'Chờ bổ sung Video') &&
        (row.KetQuaCode === 'Đạt' || (row.DiemCode !== null && Number(row.DiemCode) >= passMark))) {
      return true;
    }
    return false;
  };

  const passedSet = new Set();
  submissions.forEach((row) => {
    if (isRowPassed(row)) passedSet.add(row.MaDuAn);
  });

  const projectProgress = projRes.recordset.map((p) => {
    const mySubs = submissions.filter(s => s.MaDuAn === p.MaDuAn);
    const isPassed = passedSet.has(p.MaDuAn);
    const isUnlocked = !p.MaDuAnTienQuyet || passedSet.has(p.MaDuAnTienQuyet);
    const latestSub = mySubs[0] || null;
    const bestCodeScore = mySubs.reduce((max, s) => (s.DiemCode !== null && Number(s.DiemCode) > max ? Number(s.DiemCode) : max), -1);
    const bestTotalScore = mySubs.reduce((max, s) => {
      const val = s.TongDiem !== null ? Number(s.TongDiem) : (s.DiemCode !== null ? Number(s.DiemCode) : -1);
      return val > max ? val : max;
    }, -1);

    let statusLabel = 'Đang khóa (DF-02)';
    if (isPassed) {
      const gradedRow = mySubs.find(s => s.TrangThai === 'Đã chốt điểm');
      statusLabel = gradedRow ? 'Hoàn thành' : (latestSub ? latestSub.TrangThai : 'Chờ duyệt Video');
    } else if (!isUnlocked) {
      statusLabel = 'Đang khóa (DF-02)';
    } else if (mySubs.length > 0) {
      statusLabel = latestSub.TrangThai || 'Chưa đạt — Cần sửa code';
    } else {
      statusLabel = 'Đã mở khóa — Sẵn sàng';
    }

    return {
      MaDuAn: p.MaDuAn,
      TenDuAn: p.TenDuAn,
      CapDo: p.CapDo || 'Cơ bản',
      DiemDatToiThieu: Number(p.DiemDatToiThieu ?? 8.0),
      TenLoTrinh: p.TenLoTrinh || null,
      ThuTuHoc: p.ThuTuHoc || null,
      MaDuAnTienQuyet: p.MaDuAnTienQuyet || null,
      TenDuAnTienQuyet: p.TenDuAnTienQuyet || null,
      isUnlocked,
      isPassed,
      statusLabel,
      soLanNop: mySubs.length,
      diemCodeCaoNhat: bestCodeScore >= 0 ? Number(bestCodeScore.toFixed(2)) : null,
      tongDiemCaoNhat: bestTotalScore >= 0 ? Number(bestTotalScore.toFixed(2)) : null,
      lanNopCuoi: latestSub ? latestSub.ThoiGianNop : null,
      nhanXetGV: latestSub ? latestSub.NhanXet : null,
      unlockReason: !p.MaDuAnTienQuyet
        ? 'Dự án cơ bản nền tảng (Mở mặc định)'
        : (isUnlocked
            ? `Đã mở khóa tự động nhờ đạt '${p.TenDuAnTienQuyet}' (DF-02)`
            : `Cần hoàn thành đạt '${p.TenDuAnTienQuyet}' để mở khóa (DF-02)`)
    };
  });

  const tongSoDuAn = Math.max(1, projectProgress.length);
  const soDuAnDat = projectProgress.filter(p => p.isPassed).length;
  const soDuAnDaMoKhoa = projectProgress.filter(p => p.isUnlocked).length;
  const tienTrinhPhanTram = Math.min(100, Math.round((soDuAnDat / tongSoDuAn) * 100));

  const gradedTotals = submissions.filter(s => s.TongDiem !== null && s.TongDiem !== undefined).map(s => Number(s.TongDiem));
  const diemTrungBinh = gradedTotals.length > 0
    ? Number((gradedTotals.reduce((a, b) => a + b, 0) / gradedTotals.length).toFixed(1))
    : 0;

  const soLanNopLoi = submissions.filter(s => s.KetQuaCode === 'Không đạt' || (s.TrangThai && s.TrangThai.includes('Chưa đạt'))).length;
  const lastActivityDate = submissions.reduce((latest, s) => {
    const t = new Date(s.NgayChotDiem || s.ThoiGianNop || 0).getTime();
    return t > latest ? t : latest;
  }, new Date(student.NgayTao || Date.now()).getTime());
  const soNgayKhongTienTrien = Math.max(0, Math.floor((Date.now() - lastActivityDate) / (1000 * 60 * 60 * 24)));
  const biKetBai = (student.TrangThai === 'Đang hoạt động') && (soDuAnDat < tongSoDuAn) && (soNgayKhongTienTrien >= stuckThresholdDays);

  let danhHieu = 'Đang Khởi Động';
  if (tienTrinhPhanTram >= 100) danhHieu = 'Bậc Thầy Robotics';
  else if (tienTrinhPhanTram >= 60) danhHieu = 'Kỹ Sư Thực Hành';
  else if (soDuAnDat >= 1) danhHieu = 'Học Viên Tích Cực';

  const unlockedList = projectProgress.filter(p => p.isUnlocked);
  const capDoCaoNhatMoKhoa = unlockedList.length > 0 ? unlockedList[unlockedList.length - 1].CapDo : 'Cơ bản';
  const duAnTiepTheo = projectProgress.find(p => p.isUnlocked && !p.isPassed) || projectProgress.find(p => !p.isUnlocked) || null;

  return {
    student,
    summary: {
      tongSoDuAn: projectProgress.length,
      soDuAnDat,
      soDuAnDaMoKhoa,
      tienTrinhPhanTram,
      diemTrungBinh,
      tongLuotNop: submissions.length,
      soLanNopLoi,
      soNgayKhongTienTrien,
      biKetBai,
      danhHieu,
      capDoCaoNhatMoKhoa,
      duAnTiepTheo
    },
    projectProgress,
    examHistory: examRes.recordset
  };
}

router.get('/teacher/students/:id/progress', isTeacherOrAdmin, async (req, res) => {
  const studentId = parseInt(req.params.id, 10);
  if (isNaN(studentId)) {
    return res.status(400).json({ success: false, message: 'Mã học sinh không hợp lệ.' });
  }
  const stuckDays = Math.max(1, parseInt(req.query.stuckDays, 10) || 7);
  try {
    const pool = getPool();
    const data = await buildStudentProgressData(pool, studentId, stuckDays);
    if (!data) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy học sinh.' });
    }
    return res.json({ success: true, ...data });
  } catch (err) {
    console.error('Lỗi lấy tiến độ học sinh:', err);
    return res.status(500).json({ success: false, message: 'Lỗi server khi lấy tiến độ học tập của học sinh.' });
  }
});

router.get('/student/progress', isLoggedIn, async (req, res) => {
  const studentId = parseInt(getStudentId(req), 10);
  if (!studentId) {
    return res.status(401).json({ success: false, message: 'Chưa xác thực tài khoản học sinh.' });
  }
  try {
    const pool = getPool();
    const data = await buildStudentProgressData(pool, studentId);
    if (!data) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy hồ sơ học sinh.' });
    }
    return res.json({ success: true, ...data });
  } catch (err) {
    console.error('Lỗi lấy tiến độ cá nhân học sinh:', err);
    return res.status(500).json({ success: false, message: 'Lỗi server khi lấy tiến độ cá nhân.' });
  }
});

// =========================================================================
// 10. LUỒNG TỰ ĐỘNG NHẮC NHỞ HỌC SINH QUÁ 7 NGÀY CHƯA LÀM BÀI
// =========================================================================
router.post('/teacher/reminders/run', isTeacherOrAdmin, async (req, res) => {
  try {
    const pool = getPool();
    const thresholdDays = Math.max(1, parseInt(req.body?.stuckDays || req.body?.thresholdDays || 7, 10) || 7);
    const lop = req.body?.lop || 'all';
    const force = Boolean(req.body?.force);

    const summary = await runInactiveStudentReminderSweep(pool, {
      thresholdDays,
      lop,
      force,
      triggerSource: 'teacher'
    });

    realtimeBus.broadcast('support_updated', { action: 'reminder-sweep', sentCount: summary.sentCount });

    return res.json({
      success: true,
      ...summary,
      message: summary.sentCount > 0
        ? `Đã gửi nhắc nhở tự động tới ${summary.sentCount} học sinh quá ${thresholdDays} ngày chưa nộp bài (${summary.emailSentCount} email SMTP).`
        : (summary.totalMatched > 0
            ? `Có ${summary.totalMatched} học sinh quá hạn nhưng đã được nhắc nhở trong 24 giờ gần đây.`
            : `Không có học sinh nào quá ${thresholdDays} ngày chưa làm bài cần nhắc nhở.`)
    });
  } catch (err) {
    console.error('Lỗi chạy luồng nhắc nhở tự động:', err);
    return res.status(500).json({ success: false, message: 'Lỗi server khi gửi nhắc nhở tự động: ' + err.message });
  }
});

router.post('/teacher/reminders/send/:studentId', isTeacherOrAdmin, async (req, res) => {
  const studentId = parseInt(req.params.studentId, 10);
  if (isNaN(studentId)) {
    return res.status(400).json({ success: false, message: 'Mã học sinh không hợp lệ.' });
  }
  try {
    const pool = getPool();
    const summary = await runInactiveStudentReminderSweep(pool, {
      thresholdDays: 1,
      studentId,
      force: true,
      triggerSource: 'teacher-manual'
    });

    if (summary.sentCount === 0) {
      return res.status(400).json({
        success: false,
        message: 'Học sinh đã hoàn thành toàn bộ dự án hoặc mới hoạt động trong hôm nay.'
      });
    }

    const item = summary.remindedStudents[0];
    realtimeBus.broadcast('support_updated', { action: 'reminder-manual', studentId });
    return res.json({
      success: true,
      ...summary,
      message: `Đã gửi thông báo nhắc làm bài tới ${item.HoTen} (${item.MaDinhDanhHS || '#' + studentId})!`
    });
  } catch (err) {
    console.error('Lỗi gửi nhắc nhở tới học sinh:', err);
    return res.status(500).json({ success: false, message: 'Lỗi server khi gửi nhắc nhở: ' + err.message });
  }
});

router.get('/teacher/reminders/history', isTeacherOrAdmin, async (req, res) => {
  try {
    const pool = getPool();
    const resHist = await pool.request().query(`
      SELECT TOP 40
        h.MaHoTro, h.MaNguoiDung, h.TieuDe, h.NoiDung, h.MucDoUuTien, h.TrangThai,
        FORMAT(h.NgayTao, 'dd/MM/yyyy HH:mm') AS NgayTaoFmt, h.NgayTao,
        nd.HoTen, nd.Email, nd.Lop, nd.MaDinhDanhHS
      FROM HoTroThongBao h
      JOIN NguoiDung nd ON h.MaNguoiDung = nd.MaNguoiDung
      WHERE h.LoaiThongTin = N'Nhắc nhở tự động'
      ORDER BY h.MaHoTro DESC
    `);
    return res.json({ success: true, reminders: resHist.recordset });
  } catch (err) {
    console.error('Lỗi tải lịch sử nhắc nhở:', err);
    return res.status(500).json({ success: false, message: 'Lỗi server khi tải lịch sử nhắc nhở.' });
  }
});

router.buildStudentProgressData = buildStudentProgressData;
module.exports = router;
