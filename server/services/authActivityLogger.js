const { sql } = require('../config/db');
const realtimeBus = require('./realtimeBus');

async function ensureUserActivitySchema(pool) {
  await pool.request().query(`
    IF COL_LENGTH('dbo.NguoiDung', 'LanDangNhapCuoi') IS NULL
      ALTER TABLE dbo.NguoiDung ADD LanDangNhapCuoi DATETIME NULL;
    IF COL_LENGTH('dbo.NguoiDung', 'LanDangXuatCuoi') IS NULL
      ALTER TABLE dbo.NguoiDung ADD LanDangXuatCuoi DATETIME NULL;
    IF OBJECT_ID('dbo.NhatKyDangNhap', 'U') IS NULL
    BEGIN
      CREATE TABLE dbo.NhatKyDangNhap (
        MaNhatKy INT IDENTITY(1,1) PRIMARY KEY,
        MaNguoiDung INT NOT NULL FOREIGN KEY REFERENCES dbo.NguoiDung(MaNguoiDung),
        HanhDong NVARCHAR(30) NOT NULL,
        ThoiGian DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        DiaChiIP VARCHAR(64) NULL,
        GhiChu NVARCHAR(255) NULL
      );
    END
  `);
}

function extractClientIp(req) {
  if (!req) return null;
  const xff = req.headers && req.headers['x-forwarded-for'];
  let ip = '';
  if (typeof xff === 'string' && xff.trim()) {
    ip = xff.split(',')[0].trim();
  } else {
    ip = req.ip || (req.socket && req.socket.remoteAddress) || '';
  }
  return ip ? String(ip).slice(0, 64) : null;
}

async function recordAuthActivity(pool, userId, action, note, req) {
  if (!pool || !userId) return;
  try {
    const ip = extractClientIp(req);
    const colToUpdate = action === 'Đăng nhập' ? 'LanDangNhapCuoi' : 'LanDangXuatCuoi';
    await pool.request()
      .input('id', sql.Int, userId)
      .query(`UPDATE dbo.NguoiDung SET ${colToUpdate} = GETDATE() WHERE MaNguoiDung = @id`);

    await pool.request()
      .input('id', sql.Int, userId)
      .input('hanhDong', sql.NVarChar(30), action)
      .input('ip', sql.VarChar(64), ip)
      .input('ghiChu', sql.NVarChar(255), note)
      .query(`
        INSERT INTO dbo.NhatKyDangNhap (MaNguoiDung, HanhDong, ThoiGian, DiaChiIP, GhiChu)
        VALUES (@id, @hanhDong, GETDATE(), @ip, @ghiChu)
      `);

    realtimeBus.broadcast('users_updated', {
      userId,
      action: action === 'Đăng nhập' ? 'login' : 'logout'
    });
  } catch (err) {
    console.warn(`[AuthActivity] Không thể ghi nhật ký "${action}" cho user #${userId}:`, err.message);
  }
}

async function recordLogin(pool, userId, req) {
  return recordAuthActivity(pool, userId, 'Đăng nhập', 'Đăng nhập hệ thống', req);
}

async function recordLogout(pool, userId, req) {
  return recordAuthActivity(pool, userId, 'Đăng xuất', 'Đăng xuất khỏi phiên làm việc', req);
}

module.exports = {
  ensureUserActivitySchema,
  extractClientIp,
  recordLogin,
  recordLogout
};
