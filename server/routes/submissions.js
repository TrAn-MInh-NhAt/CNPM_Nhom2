const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const axios = require('axios');
const { getPool, sql } = require('../config/db');
const { isLoggedIn, requireRole, isTeacherOrAdmin } = require('../middleware/authMiddleware');
const {
  evaluateCodeSubmission,
  lamTronHaiChuSo,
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

// Helper lấy MaNguoiDung từ session hoặc request body/headers
function getStudentId(req) {
  if (req.session && req.session.user) {
    return req.session.user.MaNguoiDung;
  }
  return req.body.maNguoiDung || req.headers['x-user-id'] || null;
}

function getTeacherId(req) {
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
          da.ThoiGianNopVideoPhut, da.TrangThai, da.MaDuAnTienQuyet,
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
        // Kiểm tra xem học sinh đã có bài nộp đạt cho dự án tiên quyết chưa (DF-02)
        const checkPrereq = await pool.request()
          .input('prereqId', sql.Int, project.MaDuAnTienQuyet)
          .input('studentId', sql.Int, studentId)
          .query(`
            SELECT TOP 1 bn.MaBaiNop, bn.TrangThai, kq.KetQuaVideo, kq.KetQuaCode, kq.TongDiem, kq.DiemCode
            FROM BaiNop bn
            JOIN KetQuaDiem kq ON bn.MaBaiNop = kq.MaBaiNop
            WHERE bn.MaDuAn = @prereqId AND bn.MaNguoiDung = @studentId
              AND (
                -- 1. Đã chốt điểm: Điểm tổng >= 5 hoặc Video đạt
                (bn.TrangThai = N'Đã chốt điểm' AND (kq.TongDiem >= 5.0 OR kq.KetQuaVideo = N'Đạt'))
                -- 2. Đang chờ duyệt video nhưng máy chấm tự động chấm Code đã Đạt (DF-01, DF-02)
                OR (bn.TrangThai = N'Chờ duyệt Video' AND (kq.KetQuaCode = N'Đạt' OR kq.DiemCode >= 5.0))
              )
            ORDER BY ISNULL(kq.TongDiem, kq.DiemCode) DESC, bn.MaBaiNop DESC
          `);

        if (checkPrereq.recordset.length === 0) {
          isUnlocked = false;
          unlockReason = `Yêu cầu hoàn thành đạt bài '${project.TenDuAnTienQuyet}' (DF-02)`;
        } else {
          isUnlocked = true;
          unlockReason = `Đã mở khóa tự động nhờ hoàn thành '${project.TenDuAnTienQuyet}' (DF-02)`;
        }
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
          da.ThoiGianNopVideoPhut, da.TrangThai, da.MaDuAnTienQuyet, da.MaLoTrinh,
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

    // 2. Kiểm tra mở khóa DF-02
    let isUnlocked = true;
    let unlockReason = 'Dự án cơ bản';
    if (project.MaDuAnTienQuyet) {
      const checkPrereq = await pool.request()
        .input('prereqId', sql.Int, project.MaDuAnTienQuyet)
        .input('studentId', sql.Int, studentId)
        .query(`
          SELECT TOP 1 bn.MaBaiNop, bn.TrangThai, kq.KetQuaVideo, kq.KetQuaCode, kq.TongDiem, kq.DiemCode
          FROM BaiNop bn
          JOIN KetQuaDiem kq ON bn.MaBaiNop = kq.MaBaiNop
          WHERE bn.MaDuAn = @prereqId AND bn.MaNguoiDung = @studentId
            AND (
              -- 1. Đã chốt điểm: Điểm tổng >= 5 hoặc Video đạt
              (bn.TrangThai = N'Đã chốt điểm' AND (kq.TongDiem >= 5.0 OR kq.KetQuaVideo = N'Đạt'))
              -- 2. Hoặc đang chờ duyệt video nhưng máy chấm tự động chấm Code đã Đạt (DF-01, DF-02)
              OR (bn.TrangThai = N'Chờ duyệt Video' AND (kq.KetQuaCode = N'Đạt' OR kq.DiemCode >= 5.0))
            )
          ORDER BY ISNULL(kq.TongDiem, kq.DiemCode) DESC, bn.MaBaiNop DESC
        `);

      if (checkPrereq.recordset.length === 0) {
        isUnlocked = false;
        unlockReason = `Yêu cầu hoàn thành đạt bài '${project.TenDuAnTienQuyet}' (DF-02)`;
      } else {
        isUnlocked = true;
        unlockReason = `Đã mở khóa tự động nhờ hoàn thành '${project.TenDuAnTienQuyet}' (DF-02)`;
      }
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
          kq.TongDiem, kq.DiemCode, kq.KetQuaCode, kq.KetQuaVideo, kq.NhanXet, kq.NgayChotDiem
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
    .query(`SELECT MaDuAn, TenDuAn, MaDuAnTienQuyet, TrangThai, HanNop, ThoiGianNopVideoPhut FROM DuAnBaiTap WHERE MaDuAn = @maDuAn`);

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
    const prereqCheck = await pool.request()
      .input('prereqId', sql.Int, project.MaDuAnTienQuyet)
      .input('studentId', sql.Int, maNguoiDung)
      .query(`
        SELECT TOP 1 bn.MaBaiNop
        FROM BaiNop bn
        JOIN KetQuaDiem kq ON bn.MaBaiNop = kq.MaBaiNop
        WHERE bn.MaDuAn = @prereqId AND bn.MaNguoiDung = @studentId
          AND (
            (bn.TrangThai = N'Đã chốt điểm' AND (kq.TongDiem >= 5.0 OR kq.KetQuaVideo = N'Đạt'))
            OR (bn.TrangThai = N'Chờ duyệt Video' AND (kq.KetQuaCode = N'Đạt' OR kq.DiemCode >= 8.0))
          )
      `);

    if (prereqCheck.recordset.length === 0) {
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
async function goiMayChamVaTinhDiem(mayCham, fileContent, originalName, testCases, maDuAn, maNguoiDung) {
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

  const evalSummary = evaluateCodeSubmission(
    {
      MaBaiNop: `SUB_${maDuAn}_${maNguoiDung}_${Date.now()}`,
      MaHocSinh: String(maNguoiDung),
      MaBaiTap: String(maDuAn)
    },
    danhSachKetQuaTest,
    { gioiHanThoiGian_ms: DEFAULT_TIME_LIMIT_MS, nguongDiemDat: DEFAULT_PASS_THRESHOLD }
  );

  // Kết quả quyết định DUY NHẤT từ bộ đánh giá chuẩn (khớp UT-02: 8.0đ vẫn đạt DF-01)
  const datDieuKienCode = evalSummary.DatDieuKienCode;
  const diemCode = evalSummary.DiemTong;
  const ketQuaCode = datDieuKienCode ? 'Đạt' : 'Không đạt';
  const trangThaiBaiNop = datDieuKienCode ? 'Chờ duyệt Video' : 'Chưa đạt — Cần sửa code';
  const evalLogExtra = evalSummary.DanhSachLogLoi.length > 0
    ? `\n[BỘ ĐÁNH GIÁ CHUẨN DF-01]\n${evalSummary.DanhSachLogLoi.join('\n')}`
    : '';
  const logLoi = `${judgeResult.log || ''}${evalLogExtra}`.trim();

  return {
    judgeResult,
    evalSummary,
    datDieuKienCode,
    diemCode,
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
    .input('maMayCham', sql.Int, maMayCham)
    .input('diemCode', sql.Decimal(5, 2), diemCode)
    .input('ketQuaCode', sql.NVarChar(30), ketQuaCode)
    .input('logLoi', sql.NVarChar(sql.MAX), logLoi)
    .input('thoiGianChay', sql.Int, totalTimeMs)
    .query(`
      INSERT INTO KetQuaDiem (MaBaiNop, MaMayCham, DiemCode, KetQuaCode, LogLoi, ThoiGianChay_ms)
      VALUES (@maBaiNop, @maMayCham, @diemCode, @ketQuaCode, @logLoi, @thoiGianChay)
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

    // Lấy bộ TestCase của dự án & máy chấm đang hoạt động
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

    // Bước 3: Chạy TestCase trên Judge Engine (:5000) & tính điểm tập trung bằng evaluateCodeSubmission()
    const ketQuaCham = await goiMayChamVaTinhDiem(
      mayCham,
      nguonNop.fileContent,
      nguonNop.originalName,
      testCases,
      maDuAn,
      maNguoiDung
    );

    // Xác định trạng thái & hạn nộp bổ sung Video (HanNopVideo = ThoiGianNop + ThoiGianNopVideoPhut * 60 * 1000)
    const thoiGianNop = new Date();
    let trangThaiBaiNop = ketQuaCham.trangThaiBaiNop;
    let hanNopVideo = null;
    let soPhutHanVideo = null;

    if (ketQuaCham.datDieuKienCode && gioiHanVideoPhut && !videoUrl) {
      trangThaiBaiNop = 'Chờ bổ sung Video';
      soPhutHanVideo = gioiHanVideoPhut;
      hanNopVideo = tinhHanNopVideo(thoiGianNop, gioiHanVideoPhut);
    }

    // Bước 4: Lưu bản ghi bài nộp (BaiNop) và kết quả chấm + Log lỗi (KetQuaDiem, DF-04)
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

    let thongBaoKetQua;
    if (choBoSungVideo) {
      thongBaoKetQua = `Mã nguồn đạt ${diemCode}/10.0 điểm (≥ ${DEFAULT_PASS_THRESHOLD.toFixed(1)}đ). Vui lòng nộp bổ sung Video minh chứng trong vòng ${gioiHanVideoPhut} phút (hạn cuối: ${hanNopVideo.toLocaleTimeString('vi-VN')}).`;
    } else if (datDieuKienCode) {
      thongBaoKetQua = `Mã nguồn đạt ${diemCode}/10.0 điểm (≥ ${DEFAULT_PASS_THRESHOLD.toFixed(1)}đ, không lỗi thực thi/TLE > ${DEFAULT_TIME_LIMIT_MS}ms). Trạng thái tự động chuyển sang "Chờ duyệt Video" (DF-01).`;
    } else {
      thongBaoKetQua = `Code chưa đạt ngưỡng ${DEFAULT_PASS_THRESHOLD.toFixed(1)}đ hoặc có lỗi thực thi / quá thời gian ${DEFAULT_TIME_LIMIT_MS}ms (${diemCode}/10.0đ). Vui lòng xem Log lỗi và nộp lại (XLBN.03).`;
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
          da.MaDuAn, da.TenDuAn, da.CapDo, da.ThoiGianNopVideoPhut,
          bn.MaNguon, bn.VideoVanHanh, bn.ThoiGianNop, bn.HanNopVideo, bn.TrangThai,
          kq.DiemCode, kq.KetQuaCode, kq.LogLoi, kq.KetQuaVideo, kq.TongDiem, kq.NhanXet, kq.NgayChotDiem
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
        da.MaDuAn, da.TenDuAn, da.CapDo, da.ThoiGianNopVideoPhut,
        bn.MaNguon, bn.VideoVanHanh, bn.ThoiGianNop, bn.HanNopVideo, bn.TrangThai,
        kq.DiemCode, kq.KetQuaCode, kq.LogLoi, kq.KetQuaVideo, kq.TongDiem, kq.NhanXet, kq.NgayChotDiem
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
// CÔNG THỨC CHỐT ĐIỂM DỰ ÁN THỰC HÀNH (KQBN.02):
// - Nếu Giáo viên nhập trực tiếp `tongDiem` (0.0 → 10.0 sau khi thẩm định video
//   vận hành phần cứng + chất lượng lắp ráp) → lấy `tongDiem` và làm tròn 2 chữ
//   số thập phân qua `lamTronHaiChuSo()` để khớp `DECIMAL(5,2)`.
// - Nếu không nhập `tongDiem` → mặc định kế thừa `DiemCode` từ máy chấm tự động.
// - Điều kiện ĐẠT để kích hoạt mở khóa dự án kế tiếp (`DF-02`):
//     (ketQuaVideo === 'Đạt' hoặc 'Pass') VÀ (TongDiem >= 5.0).
// =========================================================================
router.post('/teacher/grade', isTeacherOrAdmin, async (req, res) => {
  const pool = getPool();
  try {
    const { maBaiNop, ketQuaVideo, tongDiem, nhanXet } = req.body;
    const maGiaoVien = parseInt(getTeacherId(req), 10);

    if (!maBaiNop || !ketQuaVideo) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng cung cấp đầy đủ maBaiNop và kết quả kiểm duyệt video (ketQuaVideo).'
      });
    }

    // 1. Kiểm tra bài nộp
    const bnRes = await pool.request()
      .input('maBaiNop', sql.Int, maBaiNop)
      .query(`
        SELECT bn.MaBaiNop, bn.MaNguoiDung, bn.MaDuAn, bn.TrangThai, kq.DiemCode, kq.KetQuaCode
        FROM BaiNop bn
        LEFT JOIN KetQuaDiem kq ON bn.MaBaiNop = kq.MaBaiNop
        WHERE bn.MaBaiNop = @maBaiNop
      `);

    if (bnRes.recordset.length === 0) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy bài nộp' });
    }

    const sub = bnRes.recordset[0];
    const diemTho = tongDiem !== undefined && tongDiem !== null && tongDiem !== ''
      ? parseFloat(tongDiem)
      : (sub.DiemCode !== null ? parseFloat(sub.DiemCode) : 10.0);
    const diemFinal = lamTronHaiChuSo(Math.min(10.0, Math.max(0.0, Number.isNaN(diemTho) ? 0.0 : diemTho)));

    // 2. Cập nhật KetQuaDiem
    await pool.request()
      .input('maBaiNop', sql.Int, maBaiNop)
      .input('maGiaoVien', sql.Int, maGiaoVien)
      .input('ketQuaVideo', sql.NVarChar(30), ketQuaVideo)
      .input('tongDiem', sql.Decimal(5, 2), diemFinal)
      .input('nhanXet', sql.NVarChar(sql.MAX), nhanXet || 'Đạt yêu cầu mô hình thực tế.')
      .query(`
        UPDATE KetQuaDiem
        SET MaNguoiDung = @maGiaoVien,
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
    // Khi Giáo viên chốt điểm Đạt tại KQBN.02, tự động mở khóa dự án nâng cao tiếp theo (MaDuAnTienQuyet) cho học sinh đó.
    let unlockedProjects = [];
    const isPass = (ketQuaVideo === 'Đạt' || ketQuaVideo === 'Pass') && diemFinal >= 5.0;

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

    return res.json({
      success: true,
      message: '✅ Đã chốt điểm và lưu minh chứng thành công (KQBN.02)!',
      maBaiNop,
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
          da.ThoiGianNopVideoPhut, da.TrangThai, da.MaDuAnTienQuyet,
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

    // Gán cờ isUnlocked theo DF-02
    const projectsWithLock = [];
    for (const project of daRes.recordset) {
      let isUnlocked = true;
      let unlockReason = 'Dự án cơ bản';

      if (project.MaDuAnTienQuyet) {
        const checkPrereq = await pool.request()
          .input('prereqId', sql.Int, project.MaDuAnTienQuyet)
          .input('studentId', sql.Int, studentId)
          .query(`
            SELECT TOP 1 bn.MaBaiNop, bn.TrangThai, kq.KetQuaVideo, kq.KetQuaCode, kq.TongDiem, kq.DiemCode
            FROM BaiNop bn
            JOIN KetQuaDiem kq ON bn.MaBaiNop = kq.MaBaiNop
            WHERE bn.MaDuAn = @prereqId AND bn.MaNguoiDung = @studentId
              AND (
                -- 1. Đã chốt điểm: Điểm tổng >= 5 hoặc Video đạt
                (bn.TrangThai = N'Đã chốt điểm' AND (kq.TongDiem >= 5.0 OR kq.KetQuaVideo = N'Đạt'))
                -- 2. Hoặc đang chờ duyệt video nhưng máy chấm tự động chấm Code đã Đạt (DF-01, DF-02)
                OR (bn.TrangThai = N'Chờ duyệt Video' AND (kq.KetQuaCode = N'Đạt' OR kq.DiemCode >= 5.0))
              )
            ORDER BY ISNULL(kq.TongDiem, kq.DiemCode) DESC, bn.MaBaiNop DESC
          `);

        if (checkPrereq.recordset.length === 0) {
          isUnlocked = false;
          unlockReason = `Yêu cầu hoàn thành đạt bài '${project.TenDuAnTienQuyet}' (DF-02)`;
        } else {
          isUnlocked = true;
          unlockReason = `Đã mở khóa tự động nhờ hoàn thành '${project.TenDuAnTienQuyet}' (DF-02)`;
        }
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
      .query(`
        INSERT INTO DuAnBaiTap (MaNguoiDung, MaLoTrinh, MaDuAnTienQuyet, TenDuAn, YeuCauDuAn, HanNop, CapDo, ThoiGianNopVideoPhut, TrangThai)
        OUTPUT INSERTED.MaDuAn
        VALUES (@maGiaoVien, @maLoTrinh, @maDuAnTienQuyet, @tenDuAn, @yeuCauDuAn, @hanNop, @capDo, @thoiGianNopVideoPhut, N'Đang mở')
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

    return res.json({
      success: true,
      message: '✅ Đã giao dự án thực hành và khởi tạo bộ TestCase thành công (QLDA.01)!',
      maDuAn: newMaDuAn,
      tenDuAn,
      thoiGianNopVideoPhut: thoiGianNopVideoPhutVal,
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
      .query(`SELECT MaDuAn, TenDuAn, MaLoTrinh, MaDuAnTienQuyet, YeuCauDuAn, HanNop, CapDo, ThoiGianNopVideoPhut, TrangThai FROM DuAnBaiTap WHERE MaDuAn = @id`);
    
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

    if (!tenDuAn || !yeuCauDuAn) {
      return res.status(400).json({ success: false, message: 'Vui lòng nhập đầy đủ Tên dự án và Yêu cầu dự án.' });
    }

    const videoLimitCheck = chuanHoaThoiGianNopVideo(rawVideoLimit);
    if (!videoLimitCheck.ok) {
      return res.status(400).json({ success: false, message: videoLimitCheck.message });
    }
    const thoiGianNopVideoPhutVal = videoLimitCheck.value;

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
      .query(`
        UPDATE DuAnBaiTap
        SET MaLoTrinh = @maLoTrinh,
            MaDuAnTienQuyet = @maDuAnTienQuyet,
            TenDuAn = @tenDuAn,
            YeuCauDuAn = @yeuCauDuAn,
            HanNop = ISNULL(@hanNop, HanNop),
            CapDo = @capDo,
            ThoiGianNopVideoPhut = @thoiGianNopVideoPhut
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

    return res.json({
      success: true,
      message: '✅ Đã cập nhật dự án và đồng bộ bộ TestCase mới thành công (QLDA.01)!',
      maDuAn: projectId,
      tenDuAn,
      thoiGianNopVideoPhut: thoiGianNopVideoPhutVal,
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
          da.MaDuAn, da.TenDuAn, da.CapDo, da.ThoiGianNopVideoPhut,
          bn.MaNguon, bn.VideoVanHanh, bn.ThoiGianNop, bn.HanNopVideo, bn.TrangThai,
          kq.DiemCode, kq.KetQuaCode, kq.LogLoi, kq.ThoiGianChay_ms,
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
// 8. QUẢN LÝ LỚP HỌC CHO GIÁO VIÊN CHỦ NHIỆM (TS. VŨ THỊ TRÀ - LỚP 10/1)
// =========================================================================
router.get('/teacher/class-roster', isTeacherOrAdmin, async (req, res) => {
  try {
    const pool = getPool();
    const teacherId = getTeacherId(req) || 2;

    const classRes = await pool.request()
      .input('teacherId', sql.Int, teacherId)
      .query(`
        SELECT TOP 1 MaLop, TenLop, KhoiLop, NienKhoa, MoTa
        FROM LopHoc
        WHERE MaGiaoVienCN = @teacherId OR TenLop = N'10/1'
        ORDER BY MaLop ASC
      `);

    const lopInfo = classRes.recordset[0] || { TenLop: '10/1', KhoiLop: 10, NienKhoa: '2025-2026', MoTa: 'Lớp Chuyên Kỹ Thuật Robotics 10/1' };

    const studentsRes = await pool.request()
      .input('tenLop', sql.NVarChar, lopInfo.TenLop)
      .query(`
        SELECT 
          nd.MaNguoiDung, nd.HoTen, nd.Email, nd.Lop, nd.TruongHoc, nd.MaDinhDanhHS,
          nd.TrangThaiXacThucThe, nd.TrangThai, nd.AnhTheHocSinh, nd.NgayTao,
          (
            SELECT COUNT(DISTINCT bn.MaDuAn)
            FROM BaiNop bn
            JOIN KetQuaDiem kq ON bn.MaBaiNop = kq.MaBaiNop
            WHERE bn.MaNguoiDung = nd.MaNguoiDung AND (kq.KetQuaVideo = N'Đạt' OR kq.TongDiem >= 5.0)
          ) AS SoDuAnHoanThanh,
          (
            SELECT ROUND(AVG(kq.TongDiem), 1)
            FROM BaiNop bn
            JOIN KetQuaDiem kq ON bn.MaBaiNop = kq.MaBaiNop
            WHERE bn.MaNguoiDung = nd.MaNguoiDung AND kq.TongDiem IS NOT NULL
          ) AS DiemTrungBinh
        FROM NguoiDung nd
        WHERE nd.VaiTro = N'Học sinh' AND (nd.Lop = @tenLop OR nd.Lop IS NULL)
        ORDER BY nd.TrangThai DESC, nd.HoTen ASC
      `);

    const students = studentsRes.recordset.map(s => {
      const completed = s.SoDuAnHoanThanh || 0;
      const pct = Math.min(100, Math.round((completed / 5) * 100));
      return {
        ...s,
        TienTrinhPhanTram: pct,
        SoDuAnDatText: `${completed}/5 Dự án`
      };
    });

    return res.json({
      success: true,
      lop: lopInfo,
      students
    });
  } catch (err) {
    console.error('Lỗi lấy danh sách lớp giáo viên:', err);
    return res.status(500).json({ success: false, message: 'Lỗi server khi lấy danh sách lớp học: ' + err.message });
  }
});

router.post('/teacher/approve-student/:id', isTeacherOrAdmin, async (req, res) => {
  const userId = parseInt(req.params.id);
  if (isNaN(userId)) {
    return res.status(400).json({ success: false, message: 'Mã học sinh không hợp lệ' });
  }

  try {
    const pool = getPool();
    await pool.request()
      .input('id', sql.Int, userId)
      .query(`
        UPDATE NguoiDung
        SET TrangThai = N'Đang hoạt động',
            TrangThaiXacThucThe = N'Đã xác thực (GVCN duyệt)'
        WHERE MaNguoiDung = @id
      `);

    return res.json({
      success: true,
      message: `Giáo viên chủ nhiệm đã phê duyệt thẻ học sinh #${userId} vào Lớp 10/1 thành công!`
    });
  } catch (err) {
    console.error('Lỗi GVCN duyệt học sinh:', err);
    return res.status(500).json({ success: false, message: 'Lỗi server khi duyệt học sinh' });
  }
});

module.exports = router;
