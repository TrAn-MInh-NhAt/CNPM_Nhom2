const express = require('express');
const router = express.Router();
const { getPool, sql } = require('../config/db');
const { isTeacherOrAdmin } = require('../middleware/authMiddleware');

// GET /api/reports/grades-csv - Xuất bảng điểm chi tiết dạng file .CSV (TKDL.01 & XBC.02)
router.get('/grades-csv', isTeacherOrAdmin, async (req, res) => {
  const { maDuAn, trangThai } = req.query;

  try {
    const pool = getPool();
    let queryStr = `
      SELECT 
        bn.MaBaiNop,
        nd.HoTen AS TenHocSinh,
        nd.Email,
        ISNULL(da.TenDuAn, bt.TenBaiThi) AS TenBaiTap,
        CASE WHEN da.MaDuAn IS NOT NULL THEN N'Dự án Thực hành' ELSE N'Bài thi Trực tuyến' END AS LoaiBaiTap,
        kq.DiemCode,
        ISNULL(kq.KetQuaCode, N'Chưa chấm') AS KetQuaCode,
        ISNULL(kq.KetQuaVideo, N'Chưa duyệt') AS KetQuaVideo,
        ISNULL(CAST(kq.TongDiem AS VARCHAR), N'--') AS TongDiem,
        bn.TrangThai,
        FORMAT(bn.ThoiGianNop, 'dd/MM/yyyy HH:mm:ss') AS ThoiGianNop,
        ISNULL(REPLACE(REPLACE(kq.NhanXet, CHAR(13), ' '), CHAR(10), ' '), N'') AS NhanXet
      FROM BaiNop bn
      JOIN NguoiDung nd ON bn.MaNguoiDung = nd.MaNguoiDung
      LEFT JOIN DuAnBaiTap da ON bn.MaDuAn = da.MaDuAn
      LEFT JOIN BaiThi bt ON bn.MaBaiThi = bt.MaBaiThi
      LEFT JOIN KetQuaDiem kq ON bn.MaBaiNop = kq.MaBaiNop
      WHERE 1=1
    `;

    const request = pool.request();

    if (maDuAn && maDuAn !== 'all') {
      queryStr += ` AND bn.MaDuAn = @maDuAn`;
      request.input('maDuAn', sql.Int, parseInt(maDuAn));
    }

    if (trangThai && trangThai !== 'all') {
      if (trangThai === 'pass') {
        queryStr += ` AND kq.TongDiem >= 5`;
      } else if (trangThai === 'fail') {
        queryStr += ` AND (kq.TongDiem < 5 OR kq.TongDiem IS NULL)`;
      } else if (trangThai === 'excellent') {
        queryStr += ` AND kq.TongDiem >= 9`;
      } else if (trangThai === 'pending') {
        queryStr += ` AND bn.TrangThai LIKE N'%Chờ duyệt%'`;
      }
    }

    queryStr += ` ORDER BY bn.MaBaiNop DESC`;

    const result = await request.query(queryStr);

    // Ghi log tự động vào bảng BaoCaoThongKe (XBC.02)
    try {
      const userId = req.session && req.session.user ? req.session.user.MaNguoiDung : 1;
      const logReq = pool.request();
      logReq.input('userId', sql.Int, userId);
      logReq.input('tenBaoCao', sql.NVarChar, `Xuất file CSV Bảng điểm STEM Robotic (${result.recordset.length} bài)`);
      logReq.input('loaiBaoCao', sql.NVarChar, 'Điểm');
      logReq.input('duLieuThongKe', sql.NVarChar, JSON.stringify({
        soLuong: result.recordset.length,
        filterDuAn: maDuAn || 'all',
        filterTrangThai: trangThai || 'all',
        thoiDiemXuat: new Date().toISOString()
      }));
      logReq.input('dinhDangTep', sql.VarChar, 'CSV');
      await logReq.query(`
        INSERT INTO BaoCaoThongKe (MaNguoiDung, TenBaoCao, LoaiBaoCao, DuLieuThongKe, DinhDangTep, TrangThai)
        VALUES (@userId, @tenBaoCao, @loaiBaoCao, @duLieuThongKe, @dinhDangTep, N'Hoàn thành')
      `);
    } catch (logErr) {
      console.warn('Lỗi ghi log BaoCaoThongKe (CSV):', logErr.message);
    }

    // Helper escape CSV cell
    function escapeCSV(val) {
      if (val === null || val === undefined) return '""';
      const str = String(val);
      return `"${str.replace(/"/g, '""')}"`;
    }

    // CSV Header (Theo bảng chuẩn TKDL.01)
    const headers = [
      'Mã bài nộp',
      'Họ và tên học sinh',
      'Email',
      'Tên bài tập / Dự án',
      'Phân loại',
      'Điểm Code (Tự động)',
      'Kết quả Code',
      'Đánh giá Video (Phần cứng)',
      'Tổng điểm',
      'Trạng thái bài nộp',
      'Thời gian nộp bài',
      'Nhận xét của Giáo viên'
    ];

    let csvContent = '\uFEFF'; // UTF-8 BOM để Excel hiển thị tiếng Việt chuẩn không bị lỗi font
    csvContent += headers.map(escapeCSV).join(',') + '\r\n';

    result.recordset.forEach(row => {
      const rowData = [
        row.MaBaiNop,
        row.TenHocSinh,
        row.Email,
        row.TenBaiTap,
        row.LoaiBaiTap,
        row.DiemCode !== null ? row.DiemCode : '--',
        row.KetQuaCode,
        row.KetQuaVideo,
        row.TongDiem,
        row.TrangThai,
        row.ThoiGianNop,
        row.NhanXet
      ];
      csvContent += rowData.map(escapeCSV).join(',') + '\r\n';
    });

    const timestamp = new Date().toISOString().slice(0, 10);
    const filename = `BangDiem_STEM_Robotic_${timestamp}.csv`;

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.status(200).send(csvContent);

  } catch (err) {
    console.error('Lỗi xuất CSV bảng điểm:', err.message);
    return res.status(500).json({ success: false, message: 'Lỗi server khi xuất báo cáo CSV' });
  }
});

// POST /api/reports/log-report - Ghi log thủ công khi xuất báo cáo PDF (XBC.02)
router.post('/log-report', isTeacherOrAdmin, async (req, res) => {
  try {
    const pool = getPool();
    const userId = req.session && req.session.user ? req.session.user.MaNguoiDung : 1;
    const { tenBaoCao, loaiBaoCao, duLieuThongKe, dinhDangTep } = req.body;

    await pool.request()
      .input('userId', sql.Int, userId)
      .input('tenBaoCao', sql.NVarChar, tenBaoCao || 'Báo cáo Bảng điểm STEM Robotic')
      .input('loaiBaoCao', sql.NVarChar, loaiBaoCao || 'Điểm')
      .input('duLieuThongKe', sql.NVarChar, typeof duLieuThongKe === 'object' ? JSON.stringify(duLieuThongKe) : duLieuThongKe)
      .input('dinhDangTep', sql.VarChar, dinhDangTep || 'PDF')
      .query(`
        INSERT INTO BaoCaoThongKe (MaNguoiDung, TenBaoCao, LoaiBaoCao, DuLieuThongKe, DinhDangTep, TrangThai)
        VALUES (@userId, @tenBaoCao, @loaiBaoCao, @duLieuThongKe, @dinhDangTep, N'Hoàn thành')
      `);

    return res.json({ success: true, message: 'Đã lưu lịch sử báo cáo thành công' });
  } catch (err) {
    console.error('Lỗi ghi log báo cáo:', err.message);
    return res.status(500).json({ success: false, message: 'Lỗi server khi ghi log báo cáo: ' + err.message });
  }
});

// ==============================================================================
// TKDL.01: GET /api/reports/submission-stats - Thống kê kết quả nộp bài thực tế từ DB
// ==============================================================================
router.get('/submission-stats', isTeacherOrAdmin, async (req, res) => {
  try {
    const pool = getPool();

    const [summaryRes, byProjectRes, scoreBandRes] = await Promise.all([
      pool.request().query(`
        SELECT
          COUNT(bn.MaBaiNop) AS TongBaiNop,
          SUM(CASE WHEN bn.TrangThai = N'Đã chốt điểm' AND (kq.TongDiem >= 5.0 OR kq.KetQuaVideo = N'Đạt') THEN 1 ELSE 0 END) AS SoBaiDat,
          SUM(CASE WHEN bn.TrangThai = N'Chờ duyệt Video' THEN 1 ELSE 0 END) AS ChoDuyetVideo,
          SUM(CASE WHEN bn.TrangThai LIKE N'%Cần sửa%' OR kq.KetQuaCode = N'Không đạt' THEN 1 ELSE 0 END) AS CanSuaCode,
          ISNULL(ROUND(AVG(CAST(ISNULL(kq.TongDiem, kq.DiemCode) AS FLOAT)), 2), 0) AS DiemTrungBinhChung,
          SUM(CASE WHEN da.HanNop IS NULL OR bn.ThoiGianNop <= da.HanNop THEN 1 ELSE 0 END) AS NopDungHan
        FROM BaiNop bn
        LEFT JOIN DuAnBaiTap da ON bn.MaDuAn = da.MaDuAn
        LEFT JOIN KetQuaDiem kq ON bn.MaBaiNop = kq.MaBaiNop
      `),
      pool.request().query(`
        SELECT
          da.MaDuAn,
          da.TenDuAn,
          da.CapDo,
          COUNT(bn.MaBaiNop) AS TongBaiNop,
          SUM(CASE WHEN kq.KetQuaCode = N'Đạt' OR kq.TongDiem >= 5.0 THEN 1 ELSE 0 END) AS SoBaiDat,
          ISNULL(ROUND(AVG(CAST(ISNULL(kq.TongDiem, kq.DiemCode) AS FLOAT)), 2), 0) AS DiemTrungBinh
        FROM DuAnBaiTap da
        LEFT JOIN BaiNop bn ON da.MaDuAn = bn.MaDuAn
        LEFT JOIN KetQuaDiem kq ON bn.MaBaiNop = kq.MaBaiNop
        GROUP BY da.MaDuAn, da.TenDuAn, da.CapDo
        ORDER BY da.MaDuAn ASC
      `),
      pool.request().query(`
        SELECT
          SUM(CASE WHEN ISNULL(kq.TongDiem, kq.DiemCode) >= 9.0 THEN 1 ELSE 0 END) AS XuatSac,
          SUM(CASE WHEN ISNULL(kq.TongDiem, kq.DiemCode) >= 7.0 AND ISNULL(kq.TongDiem, kq.DiemCode) < 9.0 THEN 1 ELSE 0 END) AS Kha,
          SUM(CASE WHEN ISNULL(kq.TongDiem, kq.DiemCode) >= 5.0 AND ISNULL(kq.TongDiem, kq.DiemCode) < 7.0 THEN 1 ELSE 0 END) AS TrungBinh,
          SUM(CASE WHEN ISNULL(kq.TongDiem, kq.DiemCode) < 5.0 OR ISNULL(kq.TongDiem, kq.DiemCode) IS NULL THEN 1 ELSE 0 END) AS ChuaDat
        FROM BaiNop bn
        LEFT JOIN KetQuaDiem kq ON bn.MaBaiNop = kq.MaBaiNop
      `)
    ]);

    const summary = summaryRes.recordset[0] || {
      TongBaiNop: 0, SoBaiDat: 0, ChoDuyetVideo: 0, CanSuaCode: 0, DiemTrungBinhChung: 0, NopDungHan: 0
    };
    const tyLeDungHan = summary.TongBaiNop > 0
      ? Math.round((summary.NopDungHan / summary.TongBaiNop) * 100)
      : 100;

    return res.json({
      success: true,
      summary: { ...summary, TyLeDungHanPercent: tyLeDungHan },
      byProject: byProjectRes.recordset,
      scoreDistribution: scoreBandRes.recordset[0] || { XuatSac: 0, Kha: 0, TrungBinh: 0, ChuaDat: 0 }
    });
  } catch (err) {
    console.error('Lỗi thống kê kết quả nộp bài (TKDL.01):', err.message);
    return res.status(500).json({ success: false, message: 'Lỗi server khi thống kê nộp bài: ' + err.message });
  }
});

// ==============================================================================
// TKDL.02: GET /api/reports/error-analytics - Phân tích Log lỗi lập trình phổ biến
// ==============================================================================
router.get('/error-analytics', isTeacherOrAdmin, async (req, res) => {
  try {
    const pool = getPool();
    const logsRes = await pool.request().query(`
      SELECT
        kq.MaKetQua, kq.MaBaiNop, kq.LogLoi, kq.KetQuaCode, kq.DiemCode,
        da.MaDuAn, da.TenDuAn, lt.TenLoTrinh
      FROM KetQuaDiem kq
      JOIN BaiNop bn ON kq.MaBaiNop = bn.MaBaiNop
      LEFT JOIN DuAnBaiTap da ON bn.MaDuAn = da.MaDuAn
      LEFT JOIN KhoaHocLoTrinh lt ON da.MaLoTrinh = lt.MaLoTrinh
      WHERE kq.LogLoi IS NOT NULL AND LEN(kq.LogLoi) > 0
    `);

    const categories = {
      'Time Limit Exceeded (Quá thời gian)': 0,
      'Lỗi Cú pháp / Thụt lề (Syntax/Indentation)': 0,
      'Lỗi Biến / Kiểu dữ liệu / Thực thi (Runtime)': 0,
      'Sai Kết quả Đầu ra / Logic Điều khiển': 0,
      'Khác': 0
    };

    const projectErrorsMap = new Map();
    for (const row of logsRes.recordset) {
      const log = (row.LogLoi || '').toLowerCase();
      const isFailed = row.KetQuaCode === 'Không đạt' || (row.DiemCode !== null && row.DiemCode < 10) || log.includes('[fail]') || log.includes('lỗi');
      if (!isFailed) continue;

      if (log.includes('time limit') || log.includes('vượt giới hạn thời gian') || log.includes('timeout')) {
        categories['Time Limit Exceeded (Quá thời gian)']++;
      } else if (log.includes('syntax') || log.includes('cú pháp') || log.includes('indentation') || log.includes('thụt lề') || log.includes('expected')) {
        categories['Lỗi Cú pháp / Thụt lề (Syntax/Indentation)']++;
      } else if (log.includes('nameerror') || log.includes('typeerror') || log.includes('valueerror') || log.includes('zerodivision') || log.includes('runtime') || log.includes('biến')) {
        categories['Lỗi Biến / Kiểu dữ liệu / Thực thi (Runtime)']++;
      } else if (log.includes('sai kết quả') || log.includes('[fail]') || log.includes('không khớp') || log.includes('logic')) {
        categories['Sai Kết quả Đầu ra / Logic Điều khiển']++;
      } else {
        categories['Khác']++;
      }

      const projName = row.TenDuAn || 'Bài thi / Khác';
      projectErrorsMap.set(projName, (projectErrorsMap.get(projName) || 0) + 1);
    }

    const ranking = Object.entries(categories)
      .map(([errorType, count]) => ({ errorType, count }))
      .filter(item => item.count > 0)
      .sort((a, b) => b.count - a.count);

    const byProject = Array.from(projectErrorsMap.entries())
      .map(([tenDuAn, soLuongLoi]) => ({ tenDuAn, soLuongLoi }))
      .sort((a, b) => b.soLuongLoi - a.soLuongLoi);

    return res.json({
      success: true,
      totalAnalyzedLogs: logsRes.recordset.length,
      ranking,
      byProject
    });
  } catch (err) {
    console.error('Lỗi phân tích log lỗi (TKDL.02):', err.message);
    return res.status(500).json({ success: false, message: 'Lỗi server khi phân tích log lỗi: ' + err.message });
  }
});

// ==============================================================================
// XBC.01: GET /api/reports/trending-topics - Báo cáo & đánh giá mức độ quan tâm chủ đề (DF-03)
// ==============================================================================
router.get('/trending-topics', isTeacherOrAdmin, async (req, res) => {
  try {
    const pool = getPool();
    const resTopics = await pool.request().query(`
      SELECT
        lt.MaLoTrinh,
        lt.TenLoTrinh,
        lt.ChuDe,
        lt.CapDo,
        COUNT(DISTINCT bn.MaBaiNop) AS LuotNopBai,
        SUM(CASE WHEN kq.KetQuaCode = N'Đạt' OR kq.TongDiem >= 5.0 THEN 1 ELSE 0 END) AS LuotDat,
        0 AS TongLuotBinhChon,
        ISNULL((
          SELECT COUNT(*)
          FROM HocLieu hl
          WHERE hl.MaLoTrinh = lt.MaLoTrinh AND hl.TrangThai <> N'Đã ẩn'
        ), 0) AS SoHocLieu
      FROM KhoaHocLoTrinh lt
      LEFT JOIN DuAnBaiTap da ON lt.MaLoTrinh = da.MaLoTrinh
      LEFT JOIN BaiNop bn ON da.MaDuAn = bn.MaDuAn
      LEFT JOIN KetQuaDiem kq ON bn.MaBaiNop = kq.MaBaiNop
      GROUP BY lt.MaLoTrinh, lt.TenLoTrinh, lt.ChuDe, lt.CapDo
      ORDER BY COUNT(DISTINCT bn.MaBaiNop) DESC, LuotDat DESC
    `);

    const topics = resTopics.recordset.map((t, index) => {
      const passRate = t.LuotNopBai > 0 ? Math.round((t.LuotDat / t.LuotNopBai) * 100) : 0;
      const engagementScore = (t.LuotNopBai * 2) + t.TongLuotBinhChon;
      return {
        ...t,
        Rank: index + 1,
        TyLeDatPercent: passRate,
        ChiSoQuanTam: engagementScore,
        isTopTrending: index === 0 || engagementScore >= 10
      };
    });

    return res.json({ success: true, topics });
  } catch (err) {
    console.error('Lỗi báo cáo chủ đề (XBC.01):', err.message);
    return res.status(500).json({ success: false, message: 'Lỗi server khi đánh giá chủ đề: ' + err.message });
  }
});

module.exports = router;
