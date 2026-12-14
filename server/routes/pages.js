const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const { getPool, sql } = require('../config/db');
const { isLoggedIn, requireRole } = require('../middleware/authMiddleware');
const { recordLogin, recordLogout } = require('../services/authActivityLogger');
const { buildStudentProgressData } = require('./submissions');

function redirectByRole(res, role) {
  if (!role) return res.redirect('/');
  const r = role.toString().trim();
  if (r === 'Admin' || r.toLowerCase() === 'admin') return res.redirect('/admin');
  if (r === 'Giáo viên' || r === 'Teacher' || r.toLowerCase().includes('giáo') || r.toLowerCase().includes('teacher')) return res.redirect('/teacher');
  if (r === 'Học sinh' || r === 'Student' || r.toLowerCase().includes('sinh') || r.toLowerCase().includes('student')) return res.redirect('/student');
  return res.redirect('/');
}

async function syncSessionUser(req, roleHint) {
  if (!req.session) return null;
  if (!req.session.roleUsers) req.session.roleUsers = {};

  let target = null;
  if (roleHint && req.session.roleUsers[roleHint]) {
    target = req.session.roleUsers[roleHint];
  } else if (roleHint && req.session.user && req.session.user.VaiTro === roleHint) {
    target = req.session.user;
  } else if (!roleHint) {
    target = req.activeUser || req.session.user;
  }

  if (!target || !target.MaNguoiDung) return target;

  try {
    const pool = getPool();
    const res = await pool.request()
      .input('id', sql.Int, target.MaNguoiDung)
      .query('SELECT MaNguoiDung, HoTen, Email, VaiTro, AnhDaiDien, SoDienThoai, MaDinhDanhHS, AnhTheHocSinh, TrangThaiXacThucThe FROM NguoiDung WHERE MaNguoiDung = @id');
    if (res.recordset.length > 0) {
      const fresh = res.recordset[0];
      target.HoTen = fresh.HoTen;
      target.VaiTro = fresh.VaiTro;
      target.AnhDaiDien = fresh.AnhDaiDien || null;
      target.SoDienThoai = fresh.SoDienThoai || null;
      target.MaDinhDanhHS = fresh.MaDinhDanhHS || target.MaDinhDanhHS || null;
      target.AnhTheHocSinh = fresh.AnhTheHocSinh || null;
      target.TrangThaiXacThucThe = fresh.TrangThaiXacThucThe || null;
      req.session.roleUsers[fresh.VaiTro] = target;
      if (req.session.user && req.session.user.MaNguoiDung === fresh.MaNguoiDung) {
        req.session.user = target;
      }
    }
  } catch (e) {}
  return target;
}

// GET / → Trang Chủ chính thức từ giaodien8.html
router.get('/', async (req, res) => {
  try {
    await syncSessionUser(req);
    const pool = getPool();
    const result = await pool.request().query(`
      WITH BestProjectScore AS (
        SELECT 
          bn.MaNguoiDung,
          bn.MaDuAn,
          MAX(kq.TongDiem) AS DiemCaoNhatDuAn,
          MAX(CASE 
            WHEN bn.TrangThai IN (N'Đã duyệt', N'Đã chốt điểm') OR kq.TongDiem >= 10.0 OR kq.KetQuaVideo = N'Đạt' 
            THEN 1 ELSE 0 
          END) AS DaHoanThanh
        FROM BaiNop bn
        JOIN KetQuaDiem kq ON bn.MaBaiNop = kq.MaBaiNop
        WHERE bn.MaDuAn IS NOT NULL AND kq.TongDiem IS NOT NULL
        GROUP BY bn.MaNguoiDung, bn.MaDuAn
      ),
      StudentRank AS (
        SELECT 
          nd.MaNguoiDung,
          nd.HoTen,
          nd.Email,
          nd.Lop,
          ISNULL(SUM(bps.DiemCaoNhatDuAn), 0) AS TongDiemXepHang,
          ISNULL(MAX(bps.DiemCaoNhatDuAn), 0) AS DiemCaoNhat,
          ISNULL(COUNT(DISTINCT CASE WHEN bps.DaHoanThanh = 1 THEN bps.MaDuAn END), 0) AS SoBaiNop,
          ISNULL(COUNT(DISTINCT CASE WHEN bps.DaHoanThanh = 1 THEN bps.MaDuAn END), 0) AS SoDuAnHoanThanh,
          ISNULL(AVG(bps.DiemCaoNhatDuAn), 0) AS DiemTrungBinh
        FROM NguoiDung nd
        JOIN BestProjectScore bps ON nd.MaNguoiDung = bps.MaNguoiDung
        WHERE nd.VaiTro = N'Học sinh' AND nd.TrangThai = N'Đang hoạt động'
        GROUP BY nd.MaNguoiDung, nd.HoTen, nd.Email, nd.Lop
      )
      SELECT TOP 5 
        MaNguoiDung, HoTen, Email, Lop,
        TongDiemXepHang,
        DiemCaoNhat,
        SoBaiNop,
        SoDuAnHoanThanh,
        DiemTrungBinh
      FROM StudentRank
      ORDER BY TongDiemXepHang DESC, DiemCaoNhat DESC, SoDuAnHoanThanh DESC, DiemTrungBinh DESC
    `);

    const statsRes = await pool.request().query(`
      SELECT 
        COUNT(MaBaiNop) as TongBaiNop,
        AVG(ISNULL(ThoiGianChay_ms, 25)) as ThoiGianTrungBinh_ms
      FROM KetQuaDiem
    `);

    res.render('index', {
      user: req.session ? req.session.user : null,
      leaderboard: result.recordset,
      stats: statsRes.recordset[0] || { TongBaiNop: 0, ThoiGianTrungBinh_ms: 25 }
    });
  } catch (err) {
    console.error('Lỗi tải dữ liệu trang chủ:', err);
    res.render('index', {
      user: req.session ? req.session.user : null,
      leaderboard: [],
      stats: { TongBaiNop: 0, ThoiGianTrungBinh_ms: 25 }
    });
  }
});

// GET /api/leaderboard - API dữ liệu thật Bảng Xếp Hạng Đỉnh Cao
router.get('/api/leaderboard', async (req, res) => {
  try {
    const pool = getPool();
    const result = await pool.request().query(`
      WITH BestProjectScore AS (
        SELECT 
          bn.MaNguoiDung,
          bn.MaDuAn,
          MAX(kq.TongDiem) AS DiemCaoNhatDuAn,
          MAX(CASE 
            WHEN bn.TrangThai IN (N'Đã duyệt', N'Đã chốt điểm') OR kq.TongDiem >= 10.0 OR kq.KetQuaVideo = N'Đạt' 
            THEN 1 ELSE 0 
          END) AS DaHoanThanh
        FROM BaiNop bn
        JOIN KetQuaDiem kq ON bn.MaBaiNop = kq.MaBaiNop
        WHERE bn.MaDuAn IS NOT NULL AND kq.TongDiem IS NOT NULL
        GROUP BY bn.MaNguoiDung, bn.MaDuAn
      ),
      StudentRank AS (
        SELECT 
          nd.MaNguoiDung,
          nd.HoTen,
          nd.Email,
          nd.Lop,
          ISNULL(SUM(bps.DiemCaoNhatDuAn), 0) AS TongDiemXepHang,
          ISNULL(MAX(bps.DiemCaoNhatDuAn), 0) AS DiemCaoNhat,
          ISNULL(COUNT(DISTINCT CASE WHEN bps.DaHoanThanh = 1 THEN bps.MaDuAn END), 0) AS SoBaiNop,
          ISNULL(COUNT(DISTINCT CASE WHEN bps.DaHoanThanh = 1 THEN bps.MaDuAn END), 0) AS SoDuAnHoanThanh,
          ISNULL(AVG(bps.DiemCaoNhatDuAn), 0) AS DiemTrungBinh
        FROM NguoiDung nd
        JOIN BestProjectScore bps ON nd.MaNguoiDung = bps.MaNguoiDung
        WHERE nd.VaiTro = N'Học sinh' AND nd.TrangThai = N'Đang hoạt động'
        GROUP BY nd.MaNguoiDung, nd.HoTen, nd.Email, nd.Lop
      )
      SELECT TOP 5 
        MaNguoiDung, HoTen, Email, Lop,
        TongDiemXepHang,
        DiemCaoNhat,
        SoBaiNop,
        SoDuAnHoanThanh,
        DiemTrungBinh
      FROM StudentRank
      ORDER BY TongDiemXepHang DESC, DiemCaoNhat DESC, SoDuAnHoanThanh DESC, DiemTrungBinh DESC
    `);
    return res.json({ success: true, leaderboard: result.recordset });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

// GET /login (nếu có ?switch=1 thì vẫn hiển thị form để đăng nhập thêm vai trò khác trên tab mới)
router.get('/login', (req, res) => {
  const allowSwitch = req.query.switch === '1' || req.query.mode === 'switch';
  if (!allowSwitch && req.session && req.session.user) {
    const role = req.session.user.VaiTro;
    if (role === 'Admin' || (typeof role === 'string' && role.toLowerCase() === 'admin')) return res.redirect('/admin');
    if (role === 'Giáo viên' || role === 'Teacher' || (typeof role === 'string' && role.includes('viên'))) return res.redirect('/teacher');
    if (role === 'Học sinh' || role === 'Student' || (typeof role === 'string' && role.includes('sinh'))) return res.redirect('/student');
    delete req.session.user;
  }
  res.render('login', { error: null });
});

// POST /login (Form fallback nếu không dùng fetch)
router.post('/login', async (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.render('login', { error: 'Vui lòng nhập đầy đủ email và mật khẩu' });
  }

  try {
    const pool = getPool();
    const result = await pool.request()
      .input('email', sql.NVarChar, email)
      .query(`
        SELECT MaNguoiDung, HoTen, Email, MatKhau, VaiTro, TrangThai, AnhDaiDien, SoDienThoai, MaDinhDanhHS
        FROM NguoiDung
        WHERE Email = @email
      `);

    if (result.recordset.length === 0) {
      return res.render('login', { error: 'Email hoặc mật khẩu không đúng' });
    }

    const user = result.recordset[0];
    const isBcrypt = typeof user.MatKhau === 'string' && (user.MatKhau.startsWith('$2a$') || user.MatKhau.startsWith('$2b$'));
    const isPasswordValid = isBcrypt
      ? await bcrypt.compare(password, user.MatKhau)
      : (password === user.MatKhau);

    if (!isPasswordValid) {
      return res.render('login', { error: 'Email hoặc mật khẩu không đúng' });
    }

    if (user.TrangThai && user.TrangThai !== 'Đang hoạt động') {
      return res.render('login', { error: `Tài khoản đã bị khóa bởi Quản trị viên (DF-07 - ${user.TrangThai}). Vui lòng liên hệ Admin.` });
    }

    const sessionUserObj = {
      MaNguoiDung: user.MaNguoiDung,
      HoTen: user.HoTen,
      Email: user.Email,
      VaiTro: user.VaiTro,
      AnhDaiDien: user.AnhDaiDien || null,
      SoDienThoai: user.SoDienThoai || null,
      MaDinhDanhHS: user.MaDinhDanhHS || null
    };
    if (!req.session.roleUsers) req.session.roleUsers = {};
    req.session.roleUsers[user.VaiTro] = sessionUserObj;
    req.session.user = sessionUserObj;

    await recordLogin(pool, user.MaNguoiDung, req);

    return redirectByRole(res, user.VaiTro);
  } catch (err) {
    console.error('Lỗi đăng nhập trang:', err.message);
    return res.render('login', { error: 'Lỗi server, vui lòng thử lại' });
  }
});

// GET /admin
router.get('/admin', requireRole('Admin'), async (req, res) => {
  const adminUser = (await syncSessionUser(req, 'Admin')) || req.activeUser || req.session.user;
  res.render('dashboard/admin', { user: adminUser });
});

// GET /teacher
router.get('/teacher', requireRole('Giáo viên'), async (req, res) => {
  const teacherUser = (await syncSessionUser(req, 'Giáo viên')) || req.activeUser || req.session.user;
  res.render('dashboard/teacher', { user: teacherUser });
});

// GET /student
router.get('/student', requireRole('Học sinh'), async (req, res) => {
  const studentUser = (await syncSessionUser(req, 'Học sinh')) || req.activeUser || req.session.user;
  res.render('dashboard/student', { user: studentUser, activeProjectId: req.query.project || null });
});

// GET /student/project/:id - Trang không gian bài tập & nộp bài chi tiết
router.get('/student/project/:id', requireRole('Học sinh'), async (req, res) => {
  const studentUser = (await syncSessionUser(req, 'Học sinh')) || req.activeUser || req.session.user;
  res.render('dashboard/student', { user: studentUser, activeProjectId: req.params.id });
});

// GET /community - Phân hệ Cộng đồng & Wall of Fame (TTCĐ.01, TTCĐ.02, DF-03)
router.get('/community', isLoggedIn, async (req, res) => {
  const commUser = (await syncSessionUser(req, req.query.role)) || req.activeUser || req.session.user;
  if (commUser && commUser.VaiTro === 'Học sinh') {
    return res.redirect('/student?view=community-fame');
  }
  res.render('community', { user: commUser });
});

// GET /exam - Phòng thi trực tuyến chống gian lận (KTĐG.02 & DF-06)
router.get('/exam', requireRole('Học sinh'), async (req, res) => {
  const studentUser = (await syncSessionUser(req, 'Học sinh')) || req.activeUser || req.session.user;
  res.render('exam', { user: studentUser });
});

// ==============================================================================
// MÔ ĐUN QTHT.02: TRA CỨU & CẬP NHẬT HỒ SƠ CÁ NHÂN (/profile & /profile/:id)
// ==============================================================================
async function renderProfilePage(req, res, targetUserId, viewerUser) {
  const isViewingOther = targetUserId !== viewerUser.MaNguoiDung;
  try {
    const pool = getPool();

    const userRes = await pool.request()
      .input('id', sql.Int, targetUserId)
      .query(`
        SELECT MaNguoiDung, HoTen, Email, VaiTro, Lop, TruongHoc, AnhTheHocSinh, TrangThaiXacThucThe, MaDinhDanhHS, SoDienThoai, AnhDaiDien, TrangThai, NgayTao
        FROM NguoiDung
        WHERE MaNguoiDung = @id
      `);

    if (userRes.recordset.length === 0) {
      return res.status(404).send('Không tìm thấy hồ sơ người dùng này.');
    }

    const profileData = userRes.recordset[0];

    const statsRes = await pool.request()
      .input('id', sql.Int, targetUserId)
      .query(`
        SELECT 
          COUNT(bn.MaBaiNop) as TongBaiNop,
          ISNULL(MAX(ISNULL(kq.TongDiem, kq.DiemCode)), 0) as DiemCaoNhat,
          ISNULL(AVG(CAST(ISNULL(kq.TongDiem, kq.DiemCode) AS FLOAT)), 0) as DiemTrungBinh,
          COUNT(CASE WHEN ISNULL(kq.TongDiem, kq.DiemCode) >= 5 THEN 1 END) as SoBaiDat
        FROM BaiNop bn
        LEFT JOIN KetQuaDiem kq ON bn.MaBaiNop = kq.MaBaiNop
        WHERE bn.MaNguoiDung = @id
      `);

    let studentProgress = null;
    if (profileData.VaiTro === 'Học sinh' && typeof buildStudentProgressData === 'function') {
      try {
        studentProgress = await buildStudentProgressData(pool, targetUserId);
      } catch (_) {}
    }

    return res.render('profile', {
      user: viewerUser,
      profile: profileData,
      isViewingOther,
      stats: statsRes.recordset[0] || { TongBaiNop: 0, DiemCaoNhat: 0, DiemTrungBinh: 0, SoBaiDat: 0 },
      studentProgress
    });
  } catch (err) {
    console.error('Lỗi tải trang hồ sơ cá nhân:', err.message);
    return res.render('profile', {
      user: viewerUser,
      profile: viewerUser,
      isViewingOther: false,
      stats: { TongBaiNop: 0, DiemCaoNhat: 0, DiemTrungBinh: 0, SoBaiDat: 0 },
      studentProgress: null
    });
  }
}

router.get('/profile', isLoggedIn, async (req, res) => {
  const viewerUser = (await syncSessionUser(req, req.query.role)) || req.activeUser || req.session.user;
  return renderProfilePage(req, res, viewerUser.MaNguoiDung, viewerUser);
});

router.get('/profile/:id', isLoggedIn, async (req, res) => {
  const viewerUser = (await syncSessionUser(req, req.query.role || (req.session?.roleUsers?.['Giáo viên'] ? 'Giáo viên' : undefined))) || req.activeUser || req.session.user;
  const targetId = parseInt(req.params.id, 10);
  if (isNaN(targetId)) {
    return res.redirect('/profile');
  }
  if (targetId !== viewerUser.MaNguoiDung && viewerUser.VaiTro !== 'Giáo viên' && viewerUser.VaiTro !== 'Admin') {
    return res.redirect('/profile');
  }
  return renderProfilePage(req, res, targetId, viewerUser);
});

// ==============================================================================
// MÔ ĐUN XBC.02: TRANG XEM TRƯỚC BẢN IN BẢNG ĐIỂM (PRINT PREVIEW / PDF)
// ==============================================================================
router.get('/print-report', isLoggedIn, async (req, res) => {
  if (req.session.user.VaiTro !== 'Giáo viên' && req.session.user.VaiTro !== 'Admin') {
    return res.redirect('/');
  }

  const { maDuAn, trangThai } = req.query;

  try {
    const pool = getPool();
    let queryStr = `
      SELECT 
        bn.MaBaiNop,
        nd.HoTen AS TenHocSinh,
        nd.Email,
        ISNULL(da.TenDuAn, bt.TenBaiThi) AS TenBaiTap,
        da.MaDuAn,
        kq.DiemCode,
        kq.DiemVideo,
        ISNULL(kq.KetQuaCode, N'Chưa chấm') AS KetQuaCode,
        ISNULL(kq.KetQuaVideo, N'Chưa duyệt') AS KetQuaVideo,
        kq.TongDiem,
        bn.TrangThai,
        FORMAT(bn.ThoiGianNop, 'dd/MM/yyyy HH:mm') AS ThoiGianNop,
        ISNULL(kq.NhanXet, N'') AS NhanXet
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
        queryStr += ` AND (kq.KetQuaVideo = N'Đạt' OR kq.TongDiem >= ISNULL(da.DiemDatToiThieu, 8.0))`;
      } else if (trangThai === 'fail') {
        queryStr += ` AND (kq.TongDiem < ISNULL(da.DiemDatToiThieu, 8.0) OR kq.TongDiem IS NULL)`;
      } else if (trangThai === 'excellent') {
        queryStr += ` AND kq.TongDiem >= 9`;
      } else if (trangThai === 'pending') {
        queryStr += ` AND bn.TrangThai LIKE N'%Chờ duyệt%'`;
      }
    }

    queryStr += ` ORDER BY bn.MaBaiNop DESC`;

    const result = await request.query(queryStr);

    try {
      const logReq = pool.request();
      logReq.input('userId', sql.Int, req.session.user.MaNguoiDung);
      logReq.input('tenBaoCao', sql.NVarChar, `Bản in Bảng điểm Đào tạo STEM Robotic (Tổng số: ${result.recordset.length} bản ghi)`);
      logReq.input('loaiBaoCao', sql.NVarChar, 'Điểm');
      logReq.input('duLieuThongKe', sql.NVarChar, JSON.stringify({
        soLuong: result.recordset.length,
        filterDuAn: maDuAn || 'all',
        filterTrangThai: trangThai || 'all',
        thoiDiemIn: new Date().toISOString()
      }));
      logReq.input('dinhDangTep', sql.VarChar, 'PDF');
      await logReq.query(`
        INSERT INTO BaoCaoThongKe (MaNguoiDung, TenBaoCao, LoaiBaoCao, DuLieuThongKe, DinhDangTep, TrangThai)
        VALUES (@userId, @tenBaoCao, @loaiBaoCao, @duLieuThongKe, @dinhDangTep, N'Hoàn thành')
      `);
    } catch (logErr) {
      console.warn('Lỗi ghi log BaoCaoThongKe:', logErr.message);
    }

    res.render('print_report', {
      user: req.session.user,
      grades: result.recordset,
      filters: { maDuAn: maDuAn || 'all', trangThai: trangThai || 'all' }
    });

  } catch (err) {
    console.error('Lỗi mở bản in bảng điểm:', err.message);
    res.status(500).send('Lỗi khi tải bảng in báo cáo: ' + err.message);
  }
});

// GET /logout (hỗ trợ đăng xuất riêng theo ?role=... và ghi nhật ký đăng xuất)
router.get('/logout', async (req, res) => {
  const roleParam = req.query.role ? String(req.query.role).trim() : '';
  const targetUser = (roleParam && req.session && req.session.roleUsers && req.session.roleUsers[roleParam])
    ? req.session.roleUsers[roleParam]
    : (req.session ? req.session.user : null);

  if (targetUser && targetUser.MaNguoiDung) {
    await recordLogout(getPool(), targetUser.MaNguoiDung, req);
  }

  if (roleParam && req.session && req.session.roleUsers && req.session.roleUsers[roleParam]) {
    delete req.session.roleUsers[roleParam];
    if (req.session.user && req.session.user.VaiTro === roleParam) {
      const remainingKeys = Object.keys(req.session.roleUsers);
      req.session.user = remainingKeys.length > 0 ? req.session.roleUsers[remainingKeys[0]] : null;
    }
    if (Object.keys(req.session.roleUsers).length > 0) {
      return res.redirect('/login?switch=1');
    }
  }

  req.session.destroy((err) => {
    if (err) console.error('Lỗi hủy session:', err.message);
    res.clearCookie('connect.sid');
    res.redirect('/login');
  });
});

module.exports = router;
