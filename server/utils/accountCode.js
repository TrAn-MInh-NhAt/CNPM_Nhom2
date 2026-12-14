/**
 * accountCode.js
 * Tiện ích sinh & chuẩn hóa mã định danh tài khoản duy nhất:
 * - Admin: luôn là AD.00
 * - Giáo viên: GV.01 .. GV.0n (tuần tự cho nhiều giáo viên)
 * - Học sinh: HS.XXXXX (5 chữ số ngẫu nhiên duy nhất cho từng học sinh)
 */

async function generateAccountCode(pool, vaiTro) {
  if (vaiTro === 'Admin') {
    return 'AD.00';
  }

  if (vaiTro === 'Giáo viên') {
    const res = await pool.request().query(`
      SELECT MaDinhDanhHS FROM NguoiDung WHERE MaDinhDanhHS LIKE 'GV.%'
    `);
    const usedNums = new Set();
    for (const row of res.recordset) {
      const m = /^GV\.(\d+)$/i.exec(String(row.MaDinhDanhHS || '').trim());
      if (m) usedNums.add(parseInt(m[1], 10));
    }
    let next = 1;
    while (usedNums.has(next)) next++;
    return 'GV.' + String(next).padStart(2, '0');
  }

  // Học sinh: HS.XXXXX (5 chữ số ngẫu nhiên không trùng)
  const existingRes = await pool.request().query(`
    SELECT MaDinhDanhHS FROM NguoiDung WHERE MaDinhDanhHS IS NOT NULL
  `);
  const existing = new Set(existingRes.recordset.map(r => String(r.MaDinhDanhHS).trim()));

  for (let attempt = 0; attempt < 50; attempt++) {
    const rand = Math.floor(10000 + Math.random() * 90000);
    const code = `HS.${rand}`;
    if (!existing.has(code)) {
      return code;
    }
  }

  // Fallback an toàn nếu hiếm khi va chạm hết 50 lần
  const fallbackNum = String(Date.now()).slice(-5);
  return `HS.${fallbackNum}`;
}

function formatFallbackCode(user) {
  if (!user) return 'HS.00000';
  if (user.MaDinhDanhHS) return user.MaDinhDanhHS;
  if (user.VaiTro === 'Admin') return 'AD.00';
  if (user.VaiTro === 'Giáo viên') return `GV.${String(user.MaNguoiDung || 1).padStart(2, '0')}`;
  return `HS.${String(10000 + ((parseInt(user.MaNguoiDung, 10) || 0) * 137) % 90000)}`;
}

module.exports = { generateAccountCode, formatFallbackCode };
