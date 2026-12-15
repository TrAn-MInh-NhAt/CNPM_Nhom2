require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });

const express = require('express');
const fs = require('fs');
const path = require('path');
const session = require('express-session');
const { connectDB, getPool } = require('./config/db');
const { isLoggedIn } = require('./middleware/authMiddleware');
const realtimeBus = require('./services/realtimeBus');
const { ensureUserActivitySchema } = require('./services/authActivityLogger');
const { runInactiveStudentReminderSweep } = require('./utils/inactiveReminder');
const { startBuiltinJudgeIfNeeded } = require('./services/builtinJudge');

const authRoutes = require('./routes/auth');
const adminRoutes = require('./routes/admin');
const communityRoutes = require('./routes/community');
const reportsRoutes = require('./routes/reports');
const submissionRoutes = require('./routes/submissions');
const examRoutes = require('./routes/exam');
const materialsRoutes = require('./routes/materials');
const supportRoutes = require('./routes/support');
const judgeProxyRoutes = require('./routes/judgeProxy');
const pageRoutes = require('./routes/pages');

const app = express();
const PORT = parseInt(process.env.PORT, 10) || 3005;

// Body parsers
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// View engine
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// Session
app.use(session({
  secret: process.env.SESSION_SECRET || 'stemrobotic_secret_2026',
  resave: false,
  saveUninitialized: false,
  cookie: {
    maxAge: 86400000,
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production'
  }
}));

// Static files
app.get('/favicon.ico', (req, res) => {
  const favPath = path.join(__dirname, '../public/favicon.ico');
  if (fs.existsSync(favPath)) {
    res.set('Cache-Control', 'no-cache');
    return res.sendFile(favPath);
  }
  return res.status(204).end();
});
app.get('/manifest.json', (req, res) => {
  const manifestPath = path.join(__dirname, '../public/manifest.json');
  if (fs.existsSync(manifestPath)) {
    res.set('Cache-Control', 'no-cache');
    return res.sendFile(manifestPath);
  }
  return res.status(404).end();
});
app.use('/public', express.static(path.join(__dirname, '../public')));
app.use('/css', express.static(path.join(__dirname, '../public/css')));
app.use('/js', express.static(path.join(__dirname, '../public/js')));

// Routes
app.get('/api/realtime/events', isLoggedIn, (req, res) => realtimeBus.attachClient(req, res));
app.use('/api/auth', authRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/community', communityRoutes);
app.use('/api/thaoluan', communityRoutes);
app.use('/api/reports', reportsRoutes);
app.use('/api/exam', examRoutes);
app.use('/api/exams', examRoutes);
app.use('/api/materials', materialsRoutes);
app.use('/api/support', supportRoutes);
app.use('/api/judge', judgeProxyRoutes);
app.use('/api', submissionRoutes);
app.use('/', pageRoutes);

// Bắt lỗi toàn cục ngăn server sập đột ngột (Unhandled Exceptions / Rejections)
process.on('uncaughtException', (err) => {
  console.error('⚠️ [Cảnh báo Hệ thống] Đã bắt ngoại lệ UncaughtException:', err.message);
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('⚠️ [Cảnh báo Hệ thống] Đã bắt UnhandledRejection:', reason);
});

// Tự động đảm bảo các cột giới hạn thời gian nộp Video & thang điểm mới tồn tại trên CSDL hiện có (an toàn, không mất dữ liệu)
async function ensureVideoDeadlineSchema(pool) {
  await pool.request().query(`
    IF COL_LENGTH('dbo.DuAnBaiTap', 'ThoiGianNopVideoPhut') IS NULL
      ALTER TABLE dbo.DuAnBaiTap ADD ThoiGianNopVideoPhut INT NULL;
    IF COL_LENGTH('dbo.DuAnBaiTap', 'DiemDatToiThieu') IS NULL
      ALTER TABLE dbo.DuAnBaiTap ADD DiemDatToiThieu DECIMAL(4,2) NULL;
    IF COL_LENGTH('dbo.BaiNop', 'HanNopVideo') IS NULL
      ALTER TABLE dbo.BaiNop ADD HanNopVideo DATETIME NULL;
    IF COL_LENGTH('dbo.KetQuaDiem', 'DiemVideo') IS NULL
      ALTER TABLE dbo.KetQuaDiem ADD DiemVideo DECIMAL(5,2) NULL;
    IF COL_LENGTH('dbo.BaiThi', 'CauHoiTracNghiem') IS NULL
      ALTER TABLE dbo.BaiThi ADD CauHoiTracNghiem NVARCHAR(MAX) NULL;
    IF COL_LENGTH('dbo.BaiThi', 'BaiTapCodeJson') IS NULL
      ALTER TABLE dbo.BaiThi ADD BaiTapCodeJson NVARCHAR(MAX) NULL;

    IF OBJECT_ID('dbo.NoiDungCongDong', 'U') IS NULL
    BEGIN
      CREATE TABLE NoiDungCongDong (
        MaNoiDung INT IDENTITY(1,1) PRIMARY KEY,
        MaNguoiDung INT NOT NULL FOREIGN KEY REFERENCES NguoiDung(MaNguoiDung),
        MaDuAn INT NULL FOREIGN KEY REFERENCES DuAnBaiTap(MaDuAn),
        MaBaiNop INT NULL FOREIGN KEY REFERENCES BaiNop(MaBaiNop),
        TieuDe NVARCHAR(200) NOT NULL,
        NoiDung NVARCHAR(MAX) NOT NULL,
        LoaiNoiDung NVARCHAR(50) NOT NULL DEFAULT N'Thảo luận',
        SoLuotBinhChon INT NOT NULL DEFAULT 0,
        LuotThich INT NOT NULL DEFAULT 0,
        TrangThai NVARCHAR(30) NOT NULL DEFAULT N'Đã duyệt',
        NgayDang DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    END;

    IF OBJECT_ID('dbo.BinhLuanThaoLuan', 'U') IS NULL
    BEGIN
      CREATE TABLE BinhLuanThaoLuan (
        MaBinhLuan INT IDENTITY(1,1) PRIMARY KEY,
        MaThaoLuan INT NOT NULL FOREIGN KEY REFERENCES NoiDungCongDong(MaNoiDung) ON DELETE CASCADE,
        MaNguoiDung INT NOT NULL FOREIGN KEY REFERENCES NguoiDung(MaNguoiDung),
        NoiDung NVARCHAR(MAX) NOT NULL,
        NgayTao DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    END;

    IF OBJECT_ID('dbo.BinhChon', 'U') IS NULL
    BEGIN
      CREATE TABLE BinhChon (
        MaBinhChon INT IDENTITY(1,1) PRIMARY KEY,
        MaNoiDung INT NOT NULL FOREIGN KEY REFERENCES NoiDungCongDong(MaNoiDung) ON DELETE CASCADE,
        MaNguoiDung INT NOT NULL FOREIGN KEY REFERENCES NguoiDung(MaNguoiDung),
        ThoiDiemVote DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT UQ_BinhChon_NoiDung_User UNIQUE (MaNoiDung, MaNguoiDung)
      );
    END;
  `);

  // Tự động cập nhật lại 2 liên kết YouTube bài giảng #3 (L298N) & #4 (PID) bị mất kết nối trên CSDL sẵn có
  try {
    const videoFixQueries = [
      `UPDATE HocLieu SET DuongDanTep = N'https://www.youtube.com/watch?v=acL65_nhrlo' WHERE DuongDanTep LIKE N'%dyjo_9KaUEc%'`,
      `UPDATE HocLieu SET DuongDanTep = N'https://www.youtube.com/watch?v=x9hyxHADM5k' WHERE DuongDanTep LIKE N'%0v7M3b0u0sM%'`,
      `UPDATE BaiNop SET VideoVanHanh = N'https://www.youtube.com/watch?v=acL65_nhrlo' WHERE VideoVanHanh LIKE N'%dyjo_9KaUEc%'`,
      `UPDATE BaiNop SET VideoVanHanh = N'https://www.youtube.com/watch?v=x9hyxHADM5k' WHERE VideoVanHanh LIKE N'%0v7M3b0u0sM%'`
    ];
    for (const q of videoFixQueries) {
      await pool.request().query(q);
    }
  } catch (vidErr) {
    console.warn('⚠️ [Auto-Fix YouTube] Không thể tự cập nhật link video cũ:', vidErr.message);
  }

  // Đồng bộ KetQuaDiem.MaNguoiDung = mã học sinh nộp bài (BaiNop.MaNguoiDung) cho toàn bộ bản ghi cũ
  try {
    await pool.request().query(`
      UPDATE KetQuaDiem
      SET MaNguoiDung = (SELECT bn.MaNguoiDung FROM BaiNop bn WHERE bn.MaBaiNop = KetQuaDiem.MaBaiNop)
      WHERE EXISTS (
        SELECT 1 FROM BaiNop bn
        WHERE bn.MaBaiNop = KetQuaDiem.MaBaiNop
          AND (KetQuaDiem.MaNguoiDung IS NULL OR KetQuaDiem.MaNguoiDung <> bn.MaNguoiDung)
      )
    `);
  } catch (syncErr) {
    console.warn('⚠️ [Auto-Sync KetQuaDiem] Không thể đồng bộ MaNguoiDung:', syncErr.message);
  }
}

// Start server after DB connection
(async () => {
  try {
    const pool = await connectDB();
    await ensureVideoDeadlineSchema(pool);
    await ensureUserActivitySchema(pool);
    startBuiltinJudgeIfNeeded(5000);
    console.log(pool.isSqlite ? '✅ Kết nối CSDL SQLite Portable thành công!' : '✅ Kết nối SQL Server thành công!');

    // Tự động quét & nhắc nhở học sinh quá 7 ngày chưa làm bài (sau 3 giây và định kỳ mỗi 6 giờ)
    const runScheduledReminderSweep = async () => {
      try {
        const res = await runInactiveStudentReminderSweep(getPool(), { thresholdDays: 7, triggerSource: 'scheduler' });
        if (res.sentCount > 0) {
          console.log(`🔔 [Auto-Reminder] Đã gửi nhắc nhở tự động tới ${res.sentCount} học sinh quá hạn (> 7 ngày).`);
        }
      } catch (remErr) {
        console.warn('⚠️ [Auto-Reminder] Lỗi quét nhắc nhở tự động:', remErr.message);
      }
    };
    setTimeout(runScheduledReminderSweep, 3000).unref();
    setInterval(runScheduledReminderSweep, 6 * 60 * 60 * 1000).unref();

    app.listen(PORT, () => {
      console.log(`🚀 Server đang chạy tại http://localhost:${PORT}`);
    });
  } catch (err) {
    console.error('❌ Lỗi kết nối SQL Server:', err.message);
    process.exit(1);
  }
})();
