const express = require('express');
const router = express.Router();
const fs = require('fs');
const path = require('path');
const ExcelJS = require('exceljs');
const { getPool, sql } = require('../config/db');
const { isTeacherOrAdmin, isAdmin } = require('../middleware/authMiddleware');
const { ensureUserActivitySchema } = require('../services/authActivityLogger');

const PROJECT_ROOT = path.resolve(__dirname, '../..');
const TEACHER_GRADES_EXPORT_DIR = path.join(PROJECT_ROOT, 'exports', 'giao_vien_diem_hoc_sinh');
const ADMIN_ACTIVITY_EXPORT_DIR = path.join(PROJECT_ROOT, 'exports', 'admin_hoat_dong_tai_khoan');

function formatTimestampForFilename(date = new Date()) {
  const pad = n => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
}

function saveExportFile(dirPath, filename, buffer) {
  fs.mkdirSync(dirPath, { recursive: true });
  const fullPath = path.join(dirPath, filename);
  fs.writeFileSync(fullPath, Buffer.from(buffer));
  return path.relative(PROJECT_ROOT, fullPath).replace(/\\/g, '/');
}

async function fetchGradesData(pool, maDuAn, trangThai) {
  let queryStr = `
      SELECT 
        bn.MaBaiNop,
        nd.HoTen AS TenHocSinh,
        nd.Email,
        ISNULL(da.TenDuAn, bt.TenBaiThi) AS TenBaiTap,
        CASE WHEN da.MaDuAn IS NOT NULL THEN N'Dự án Thực hành' ELSE N'Bài thi Trực tuyến' END AS LoaiBaiTap,
        kq.DiemCode,
        ISNULL(kq.KetQuaCode, N'Chưa chấm') AS KetQuaCode,
        kq.DiemVideo,
        ISNULL(kq.KetQuaVideo, N'Chưa duyệt') AS KetQuaVideo,
        kq.TongDiem AS TongDiemRaw,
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
    request.input('maDuAn', sql.Int, parseInt(maDuAn, 10));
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
  return result.recordset;
}

async function logReportExport(pool, req, count, maDuAn, trangThai, formatName, duongDanTep = null, loaiBaoCao = 'Điểm', tenBaoCao = null) {
  try {
    const userId = req.session && req.session.user ? req.session.user.MaNguoiDung : 1;
    const logReq = pool.request();
    logReq.input('userId', sql.Int, userId);
    logReq.input('tenBaoCao', sql.NVarChar, tenBaoCao || `Xuất file ${formatName} Bảng điểm STEM Robotic (${count} bài)`);
    logReq.input('loaiBaoCao', sql.NVarChar, loaiBaoCao);
    logReq.input('duLieuThongKe', sql.NVarChar, JSON.stringify({
      soLuong: count,
      filterDuAn: maDuAn || 'all',
      filterTrangThai: trangThai || 'all',
      duongDanTep,
      thoiDiemXuat: new Date().toISOString()
    }));
    logReq.input('dinhDangTep', sql.VarChar, formatName);
    logReq.input('duongDanTep', sql.VarChar(255), duongDanTep);
    await logReq.query(`
      INSERT INTO BaoCaoThongKe (MaNguoiDung, TenBaoCao, LoaiBaoCao, DuLieuThongKe, DinhDangTep, DuongDanTep, TrangThai)
      VALUES (@userId, @tenBaoCao, @loaiBaoCao, @duLieuThongKe, @dinhDangTep, @duongDanTep, N'Hoàn thành')
    `);
  } catch (logErr) {
    console.warn(`Lỗi ghi log BaoCaoThongKe (${formatName}):`, logErr.message);
  }
}

function getStatusBadgeStyle(text) {
  const val = String(text || '');
  if (val === 'Đạt' || val === 'Đã chốt điểm' || val === 'Đã duyệt' || val === 'Đang hoạt động' || val === 'Đang trực tuyến' || val === 'Đăng nhập') {
    return { fill: 'FFDCFCE7', font: 'FF166534', bold: true };
  }
  if (val.includes('Chờ') || val === 'Đang làm bài' || val === 'Đã đăng xuất' || val === 'Đăng xuất' || val === 'Chưa từng đăng nhập') {
    return { fill: 'FFFEF3C7', font: 'FF92400E', bold: true };
  }
  if (val.includes('Không đạt') || val.includes('Chưa đạt') || val.includes('Đã khóa') || val.includes('Bị khóa') || val.includes('bị khóa') || val.includes('từ chối')) {
    return { fill: 'FFFEE2E2', font: 'FF991B1B', bold: true };
  }
  return null;
}

// GET /api/reports/grades-excel - Xuất bảng điểm định dạng đẹp (.XLSX) (TKDL.01 & XBC.02)
router.get('/grades-excel', isTeacherOrAdmin, async (req, res) => {
  const { maDuAn, trangThai } = req.query;

  try {
    const pool = getPool();
    const rows = await fetchGradesData(pool, maDuAn, trangThai);

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'STEM Robotic Edu - Nhóm 2 (23SPT)';
    workbook.created = new Date();

    const sheet = workbook.addWorksheet('Bảng Điểm STEM Robotic', {
      views: [{ state: 'frozen', ySplit: 5 }],
      pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 }
    });

    const colWidths = [6, 10, 24, 30, 38, 18, 12, 14, 12, 14, 12, 22, 20, 42];
    colWidths.forEach((w, idx) => {
      sheet.getColumn(idx + 1).width = w;
    });

    const nowStr = new Date().toLocaleString('vi-VN');
    const daChotCount = rows.filter(r => r.TrangThai === 'Đã chốt điểm').length;
    const choDuyetCount = rows.filter(r => r.TrangThai === 'Chờ duyệt Video').length;
    const validScores = rows
      .map(r => (r.TongDiemRaw !== null && r.TongDiemRaw !== undefined ? Number(r.TongDiemRaw) : (r.DiemCode !== null && r.DiemCode !== undefined ? Number(r.DiemCode) : null)))
      .filter(v => v !== null && !Number.isNaN(v));
    const avgScore = validScores.length > 0
      ? (validScores.reduce((a, b) => a + b, 0) / validScores.length).toFixed(2)
      : '--';

    // Row 1: Title Banner
    sheet.mergeCells('A1:N1');
    const titleCell = sheet.getCell('A1');
    titleCell.value = 'BẢNG TỔNG HỢP ĐIỂM THỰC HÀNH & THI TRỰC TUYẾN — STEM ROBOTIC EDU';
    titleCell.font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
    titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
    titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
    sheet.getRow(1).height = 32;

    // Row 2: Subtitle
    sheet.mergeCells('A2:N2');
    const subCell = sheet.getCell('A2');
    subCell.value = `Học phần Công nghệ phần mềm (Nhóm 2 - 23SPT)  |  Thời điểm xuất: ${nowStr}  |  Tổng số bản ghi: ${rows.length}`;
    subCell.font = { name: 'Calibri', size: 10, italic: true, color: { argb: 'FF334155' } };
    subCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
    subCell.alignment = { horizontal: 'center', vertical: 'middle' };
    sheet.getRow(2).height = 22;

    // Row 3: Summary KPI strip
    sheet.mergeCells('A3:N3');
    const kpiCell = sheet.getCell('A3');
    kpiCell.value = `Tổng bài nộp: ${rows.length}    |    Đã chốt điểm: ${daChotCount}    |    Chờ duyệt Video: ${choDuyetCount}    |    Điểm trung bình: ${avgScore}`;
    kpiCell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF1E3A8A' } };
    kpiCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEEF2FF' } };
    kpiCell.alignment = { horizontal: 'center', vertical: 'middle' };
    for (let c = 1; c <= 14; c++) {
      sheet.getRow(3).getCell(c).border = {
        top: { style: 'thin', color: { argb: 'FFC7D2FE' } },
        bottom: { style: 'thin', color: { argb: 'FFC7D2FE' } },
        left: c === 1 ? { style: 'thin', color: { argb: 'FFC7D2FE' } } : undefined,
        right: c === 14 ? { style: 'thin', color: { argb: 'FFC7D2FE' } } : undefined
      };
    }
    sheet.getRow(3).height = 24;

    // Row 4: Spacer
    sheet.getRow(4).height = 8;

    // Row 5: Table Header
    const headers = [
      'STT',
      'Mã bài',
      'Họ và tên học sinh',
      'Email',
      'Tên bài tập / Dự án',
      'Phân loại',
      'Điểm Code',
      'Kết quả Code',
      'Điểm Video',
      'Duyệt Video',
      'Tổng điểm',
      'Trạng thái',
      'Thời gian nộp',
      'Nhận xét của Giáo viên'
    ];
    const headerRow = sheet.getRow(5);
    headerRow.height = 28;
    headers.forEach((h, idx) => {
      const cell = headerRow.getCell(idx + 1);
      cell.value = h;
      cell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4F46E5' } };
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FF3730A3' } },
        left: { style: 'thin', color: { argb: 'FF3730A3' } },
        bottom: { style: 'medium', color: { argb: 'FF312E81' } },
        right: { style: 'thin', color: { argb: 'FF3730A3' } }
      };
    });
    sheet.autoFilter = 'A5:N5';

    const thinBorder = {
      top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      right: { style: 'thin', color: { argb: 'FFCBD5E1' } }
    };
    const centerCols = new Set([1, 2, 6, 7, 8, 9, 10, 11, 12, 13]);
    const wrapCols = new Set([3, 4, 5, 14]);

    rows.forEach((row, index) => {
      const excelRow = sheet.getRow(6 + index);
      const isEven = index % 2 === 1;
      const baseFill = isEven ? 'FFF8FAFC' : 'FFFFFFFF';

      const diemCodeVal = (row.DiemCode !== null && row.DiemCode !== undefined && !Number.isNaN(Number(row.DiemCode)))
        ? Number(row.DiemCode)
        : '--';
      const diemVideoVal = (row.DiemVideo !== null && row.DiemVideo !== undefined && !Number.isNaN(Number(row.DiemVideo)))
        ? Number(row.DiemVideo)
        : '--';
      const tongDiemVal = (row.TongDiemRaw !== null && row.TongDiemRaw !== undefined && !Number.isNaN(Number(row.TongDiemRaw)))
        ? Number(row.TongDiemRaw)
        : '--';

      const values = [
        index + 1,
        `#${row.MaBaiNop}`,
        row.TenHocSinh || '',
        row.Email || '',
        row.TenBaiTap || '',
        row.LoaiBaiTap || '',
        diemCodeVal,
        row.KetQuaCode || 'Chưa chấm',
        diemVideoVal,
        row.KetQuaVideo || 'Chưa duyệt',
        tongDiemVal,
        row.TrangThai || '',
        row.ThoiGianNop || '',
        row.NhanXet || ''
      ];

      values.forEach((val, cIdx) => {
        const colNum = cIdx + 1;
        const cell = excelRow.getCell(colNum);
        cell.value = val;
        cell.border = thinBorder;
        cell.font = { name: 'Calibri', size: 10.5, color: { argb: 'FF0F172A' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: baseFill } };
        cell.alignment = {
          horizontal: centerCols.has(colNum) ? 'center' : 'left',
          vertical: 'middle',
          wrapText: wrapCols.has(colNum) || colNum === 12
        };

        if ((colNum === 7 || colNum === 9 || colNum === 11) && typeof val === 'number') {
          cell.numFmt = '0.00';
          if (colNum === 11) {
            cell.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: 'FF1E293B' } };
          }
        }

        if (colNum === 8 || colNum === 10 || colNum === 12) {
          const badge = getStatusBadgeStyle(val);
          if (badge) {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: badge.fill } };
            cell.font = { name: 'Calibri', size: 10.5, bold: badge.bold, color: { argb: badge.font } };
          }
        }
      });

      const lineEstimates = [
        Math.ceil(String(row.TenHocSinh || '').length / 22),
        Math.ceil(String(row.Email || '').length / 28),
        Math.ceil(String(row.TenBaiTap || '').length / 35),
        Math.ceil(String(row.NhanXet || '').length / 38)
      ];
      const maxLines = Math.max(1, ...lineEstimates);
      excelRow.height = Math.max(22, maxLines * 16 + 8);
    });

    const buffer = await workbook.xlsx.writeBuffer();
    const filename = `BangDiem_HocSinh_${formatTimestampForFilename()}.xlsx`;
    const savedRelPath = saveExportFile(TEACHER_GRADES_EXPORT_DIR, filename, buffer);
    await logReportExport(pool, req, rows.length, maDuAn, trangThai, 'Excel', savedRelPath);

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('X-Saved-File-Path', savedRelPath);
    return res.status(200).send(Buffer.from(buffer));
  } catch (err) {
    console.error('Lỗi xuất Excel bảng điểm:', err.message);
    return res.status(500).json({ success: false, message: 'Lỗi server khi xuất báo cáo Excel' });
  }
});

// GET /api/reports/user-activity-excel - Admin xuất trạng thái hoạt động & ngày giờ đăng nhập/đăng xuất tài khoản (.XLSX)
router.get('/user-activity-excel', isAdmin, async (req, res) => {
  try {
    const pool = getPool();
    await ensureUserActivitySchema(pool);

    const [usersRes, logsRes] = await Promise.all([
      pool.request().query(`
        SELECT
          nd.MaNguoiDung,
          nd.HoTen,
          nd.Email,
          nd.VaiTro,
          ISNULL(nd.Lop, N'--') AS Lop,
          nd.TrangThai,
          nd.LanDangNhapCuoi AS LanDangNhapCuoiRaw,
          nd.LanDangXuatCuoi AS LanDangXuatCuoiRaw,
          FORMAT(nd.LanDangNhapCuoi, 'dd/MM/yyyy HH:mm:ss') AS LanDangNhapCuoiFmt,
          FORMAT(nd.LanDangXuatCuoi, 'dd/MM/yyyy HH:mm:ss') AS LanDangXuatCuoiFmt,
          (SELECT COUNT(*) FROM dbo.NhatKyDangNhap nk WHERE nk.MaNguoiDung = nd.MaNguoiDung AND nk.HanhDong = N'Đăng nhập') AS SoLanDangNhap,
          (SELECT COUNT(*) FROM dbo.NhatKyDangNhap nk WHERE nk.MaNguoiDung = nd.MaNguoiDung AND nk.HanhDong = N'Đăng xuất') AS SoLanDangXuat
        FROM dbo.NguoiDung nd
        ORDER BY nd.MaNguoiDung ASC
      `),
      pool.request().query(`
        SELECT TOP 500
          nk.MaNhatKy,
          nk.MaNguoiDung,
          nd.HoTen,
          nd.Email,
          nd.VaiTro,
          nk.HanhDong,
          FORMAT(nk.ThoiGian, 'dd/MM/yyyy HH:mm:ss') AS ThoiGianFmt,
          ISNULL(nk.DiaChiIP, '--') AS DiaChiIP,
          ISNULL(nk.GhiChu, N'') AS GhiChu
        FROM dbo.NhatKyDangNhap nk
        JOIN dbo.NguoiDung nd ON nk.MaNguoiDung = nd.MaNguoiDung
        ORDER BY nk.MaNhatKy DESC
      `)
    ]);

    const users = usersRes.recordset.map(u => {
      let phienTrangThai = 'Chưa từng đăng nhập';
      if (u.TrangThai !== 'Đang hoạt động') {
        phienTrangThai = 'Tài khoản bị khóa / Chờ duyệt';
      } else if (u.LanDangNhapCuoiRaw && (!u.LanDangXuatCuoiRaw || new Date(u.LanDangNhapCuoiRaw) > new Date(u.LanDangXuatCuoiRaw))) {
        phienTrangThai = 'Đang trực tuyến';
      } else if (u.LanDangNhapCuoiRaw) {
        phienTrangThai = 'Đã đăng xuất';
      }
      return { ...u, TrangThaiPhien: phienTrangThai };
    });
    const logs = logsRes.recordset;

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'STEM Robotic Edu - Nhóm 2 (23SPT)';
    workbook.created = new Date();

    const thinBorder = {
      top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      right: { style: 'thin', color: { argb: 'FFCBD5E1' } }
    };
    const nowStr = new Date().toLocaleString('vi-VN');

    // =========================================================================
    // SHEET 1: TỔNG QUAN TRẠNG THÁI HOẠT ĐỘNG TÀI KHOẢN
    // =========================================================================
    const sheet1 = workbook.addWorksheet('Tổng Quan Tài Khoản', {
      views: [{ state: 'frozen', ySplit: 5 }],
      pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 }
    });
    const colWidths1 = [6, 10, 24, 30, 14, 10, 20, 24, 22, 22, 16];
    colWidths1.forEach((w, idx) => { sheet1.getColumn(idx + 1).width = w; });

    const activeCount = users.filter(u => u.TrangThai === 'Đang hoạt động').length;
    const onlineCount = users.filter(u => u.TrangThaiPhien === 'Đang trực tuyến').length;
    const lockedCount = users.filter(u => u.TrangThai !== 'Đang hoạt động').length;
    const totalLogins = users.reduce((acc, u) => acc + (u.SoLanDangNhap || 0), 0);

    sheet1.mergeCells('A1:K1');
    const s1Title = sheet1.getCell('A1');
    s1Title.value = 'BÁO CÁO TRẠNG THÁI HOẠT ĐỘNG & ĐĂNG NHẬP / ĐĂNG XUẤT TÀI KHOẢN';
    s1Title.font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
    s1Title.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
    s1Title.alignment = { horizontal: 'center', vertical: 'middle' };
    sheet1.getRow(1).height = 32;

    sheet1.mergeCells('A2:K2');
    const s1Sub = sheet1.getCell('A2');
    s1Sub.value = `Hệ thống Học tập STEM Robotic (Nhóm 2 - 23SPT)  |  Thời điểm xuất: ${nowStr}  |  Tổng tài khoản: ${users.length}`;
    s1Sub.font = { name: 'Calibri', size: 10, italic: true, color: { argb: 'FF334155' } };
    s1Sub.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
    s1Sub.alignment = { horizontal: 'center', vertical: 'middle' };
    sheet1.getRow(2).height = 22;

    sheet1.mergeCells('A3:K3');
    const s1Kpi = sheet1.getCell('A3');
    s1Kpi.value = `Tổng tài khoản: ${users.length}   |   Đang hoạt động: ${activeCount}   |   Đang trực tuyến: ${onlineCount}   |   Bị khóa / Chờ duyệt: ${lockedCount}   |   Tổng lượt đăng nhập: ${totalLogins}`;
    s1Kpi.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF1E3A8A' } };
    s1Kpi.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEEF2FF' } };
    s1Kpi.alignment = { horizontal: 'center', vertical: 'middle' };
    for (let c = 1; c <= 11; c++) {
      sheet1.getRow(3).getCell(c).border = {
        top: { style: 'thin', color: { argb: 'FFC7D2FE' } },
        bottom: { style: 'thin', color: { argb: 'FFC7D2FE' } },
        left: c === 1 ? { style: 'thin', color: { argb: 'FFC7D2FE' } } : undefined,
        right: c === 11 ? { style: 'thin', color: { argb: 'FFC7D2FE' } } : undefined
      };
    }
    sheet1.getRow(3).height = 24;
    sheet1.getRow(4).height = 8;

    const headers1 = [
      'STT',
      'Mã TK',
      'Họ và tên',
      'Email',
      'Vai trò',
      'Lớp',
      'Trạng thái tài khoản',
      'Trạng thái phiên',
      'Đăng nhập gần nhất',
      'Đăng xuất gần nhất',
      'Số lần ĐN / ĐX'
    ];
    const hRow1 = sheet1.getRow(5);
    hRow1.height = 28;
    headers1.forEach((h, idx) => {
      const cell = hRow1.getCell(idx + 1);
      cell.value = h;
      cell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4F46E5' } };
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FF3730A3' } },
        left: { style: 'thin', color: { argb: 'FF3730A3' } },
        bottom: { style: 'medium', color: { argb: 'FF312E81' } },
        right: { style: 'thin', color: { argb: 'FF3730A3' } }
      };
    });
    sheet1.autoFilter = 'A5:K5';

    const centerCols1 = new Set([1, 2, 5, 6, 7, 8, 9, 10, 11]);
    users.forEach((u, idx) => {
      const r = sheet1.getRow(6 + idx);
      const baseFill = idx % 2 === 1 ? 'FFF8FAFC' : 'FFFFFFFF';
      const vals = [
        idx + 1,
        `#${u.MaNguoiDung}`,
        u.HoTen || '',
        u.Email || '',
        u.VaiTro || '',
        u.Lop || '--',
        u.TrangThai || '',
        u.TrangThaiPhien,
        u.LanDangNhapCuoiFmt || 'Chưa ghi nhận',
        u.LanDangXuatCuoiFmt || 'Chưa ghi nhận',
        `${u.SoLanDangNhap || 0} / ${u.SoLanDangXuat || 0}`
      ];
      vals.forEach((val, cIdx) => {
        const colNum = cIdx + 1;
        const cell = r.getCell(colNum);
        cell.value = val;
        cell.border = thinBorder;
        cell.font = { name: 'Calibri', size: 10.5, color: { argb: 'FF0F172A' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: baseFill } };
        cell.alignment = {
          horizontal: centerCols1.has(colNum) ? 'center' : 'left',
          vertical: 'middle',
          wrapText: true
        };
        if (colNum === 7 || colNum === 8) {
          const badge = getStatusBadgeStyle(val);
          if (badge) {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: badge.fill } };
            cell.font = { name: 'Calibri', size: 10.5, bold: badge.bold, color: { argb: badge.font } };
          }
        }
      });
      r.height = 24;
    });

    // =========================================================================
    // SHEET 2: LỊCH SỬ ĐĂNG NHẬP - ĐĂNG XUẤT CHI TIẾT
    // =========================================================================
    const sheet2 = workbook.addWorksheet('Lịch Sử Đăng Nhập - Đăng Xuất', {
      views: [{ state: 'frozen', ySplit: 4 }],
      pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 }
    });
    const colWidths2 = [6, 10, 10, 24, 30, 14, 16, 22, 18, 32];
    colWidths2.forEach((w, idx) => { sheet2.getColumn(idx + 1).width = w; });

    sheet2.mergeCells('A1:J1');
    const s2Title = sheet2.getCell('A1');
    s2Title.value = 'NHẬT KÝ CHI TIẾT ĐĂNG NHẬP & ĐĂNG XUẤT HỆ THỐNG';
    s2Title.font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
    s2Title.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
    s2Title.alignment = { horizontal: 'center', vertical: 'middle' };
    sheet2.getRow(1).height = 32;

    sheet2.mergeCells('A2:J2');
    const s2Sub = sheet2.getCell('A2');
    s2Sub.value = `Thời điểm xuất: ${nowStr}  |  Hiển thị ${logs.length} sự kiện gần nhất`;
    s2Sub.font = { name: 'Calibri', size: 10, italic: true, color: { argb: 'FF334155' } };
    s2Sub.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
    s2Sub.alignment = { horizontal: 'center', vertical: 'middle' };
    sheet2.getRow(2).height = 22;
    sheet2.getRow(3).height = 8;

    const headers2 = ['STT', 'Mã log', 'Mã TK', 'Họ và tên', 'Email', 'Vai trò', 'Hành động', 'Ngày giờ thực hiện', 'Địa chỉ IP', 'Ghi chú'];
    const hRow2 = sheet2.getRow(4);
    hRow2.height = 28;
    headers2.forEach((h, idx) => {
      const cell = hRow2.getCell(idx + 1);
      cell.value = h;
      cell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4F46E5' } };
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FF3730A3' } },
        left: { style: 'thin', color: { argb: 'FF3730A3' } },
        bottom: { style: 'medium', color: { argb: 'FF312E81' } },
        right: { style: 'thin', color: { argb: 'FF3730A3' } }
      };
    });
    sheet2.autoFilter = 'A4:J4';

    const centerCols2 = new Set([1, 2, 3, 6, 7, 8, 9]);
    logs.forEach((l, idx) => {
      const r = sheet2.getRow(5 + idx);
      const baseFill = idx % 2 === 1 ? 'FFF8FAFC' : 'FFFFFFFF';
      const vals = [
        idx + 1,
        `#${l.MaNhatKy}`,
        `#${l.MaNguoiDung}`,
        l.HoTen || '',
        l.Email || '',
        l.VaiTro || '',
        l.HanhDong || '',
        l.ThoiGianFmt || '',
        l.DiaChiIP || '--',
        l.GhiChu || ''
      ];
      vals.forEach((val, cIdx) => {
        const colNum = cIdx + 1;
        const cell = r.getCell(colNum);
        cell.value = val;
        cell.border = thinBorder;
        cell.font = { name: 'Calibri', size: 10.5, color: { argb: 'FF0F172A' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: baseFill } };
        cell.alignment = {
          horizontal: centerCols2.has(colNum) ? 'center' : 'left',
          vertical: 'middle',
          wrapText: true
        };
        if (colNum === 7) {
          const badge = getStatusBadgeStyle(val);
          if (badge) {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: badge.fill } };
            cell.font = { name: 'Calibri', size: 10.5, bold: badge.bold, color: { argb: badge.font } };
          }
        }
      });
      r.height = 22;
    });

    const buffer = await workbook.xlsx.writeBuffer();
    const filename = `NhatKy_HoatDong_TaiKhoan_${formatTimestampForFilename()}.xlsx`;
    const savedRelPath = saveExportFile(ADMIN_ACTIVITY_EXPORT_DIR, filename, buffer);

    await logReportExport(
      pool,
      req,
      users.length,
      'all',
      'all',
      'Excel',
      savedRelPath,
      'Hoạt động tài khoản',
      `Xuất file Excel Hoạt động & Đăng nhập/Đăng xuất (${users.length} tài khoản, ${logs.length} nhật ký)`
    );

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('X-Saved-File-Path', savedRelPath);
    return res.status(200).send(Buffer.from(buffer));
  } catch (err) {
    console.error('Lỗi xuất Excel hoạt động tài khoản:', err.message);
    return res.status(500).json({ success: false, message: 'Lỗi server khi xuất báo cáo hoạt động tài khoản' });
  }
});

// GET /api/reports/grades-csv - Xuất bảng điểm chi tiết dạng file .CSV (TKDL.01 & XBC.02)
router.get('/grades-csv', isTeacherOrAdmin, async (req, res) => {
  const { maDuAn, trangThai } = req.query;

  try {
    const pool = getPool();
    const rows = await fetchGradesData(pool, maDuAn, trangThai);
    await logReportExport(pool, req, rows.length, maDuAn, trangThai, 'CSV');

    function escapeCSV(val) {
      if (val === null || val === undefined) return '""';
      const str = String(val);
      return `"${str.replace(/"/g, '""')}"`;
    }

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

    let csvContent = '\uFEFF';
    csvContent += headers.map(escapeCSV).join(',') + '\r\n';

    rows.forEach(row => {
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
      const engagementScore = (t.LuotNopBai * 2) + (t.SoHocLieu || 0);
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
