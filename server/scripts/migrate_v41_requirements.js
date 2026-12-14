const path = require('path');
require(path.resolve(__dirname, '../node_modules/dotenv')).config({ path: path.resolve(__dirname, '../../.env') });
const { connectDB, getPool, sql } = require('../config/db');
const { generateAccountCode } = require('../utils/accountCode');

async function migrate() {
  try {
    await connectDB();
    const pool = getPool();

    console.log('1. Chuẩn hóa MaDinhDanhHS cho tất cả tài khoản NguoiDung...');
    const usersRes = await pool.request().query(`
      SELECT MaNguoiDung, HoTen, Email, VaiTro, MaDinhDanhHS, TrangThaiXacThucThe
      FROM NguoiDung
      ORDER BY MaNguoiDung ASC
    `);

    for (const u of usersRes.recordset) {
      const currentCode = String(u.MaDinhDanhHS || '').trim();
      let targetCode = currentCode;

      if (u.VaiTro === 'Admin') {
        targetCode = 'AD.00';
      } else if (u.VaiTro === 'Giáo viên') {
        if (!/^GV\.\d{2,}$/i.test(currentCode)) {
          targetCode = await generateAccountCode(pool, 'Giáo viên');
        }
      } else {
        if (!/^HS\.\d{5}$/.test(currentCode)) {
          targetCode = await generateAccountCode(pool, 'Học sinh');
        }
      }

      if (targetCode !== currentCode || (u.VaiTro === 'Giáo viên' && u.TrangThaiXacThucThe !== 'Đã xác thực')) {
        await pool.request()
          .input('id', sql.Int, u.MaNguoiDung)
          .input('code', sql.VarChar(50), targetCode)
          .input('xacThuc', sql.NVarChar(50), u.VaiTro === 'Giáo viên' ? 'Đã xác thực' : (u.TrangThaiXacThucThe || 'Đã xác thực'))
          .query(`
            UPDATE NguoiDung
            SET MaDinhDanhHS = @code,
                TrangThaiXacThucThe = @xacThuc
            WHERE MaNguoiDung = @id
          `);
        console.log(`   -> #${u.MaNguoiDung} (${u.VaiTro}): ${currentCode || 'NULL'} => ${targetCode}`);
      }
    }

    console.log('2. Liên kết Dự án #1 vào Lộ trình "Lập trình Arduino cơ bản" (MaLoTrinh = 4 nếu tồn tại)...');
    const lt4Res = await pool.request().query(`
      SELECT TOP 1 MaLoTrinh FROM KhoaHocLoTrinh WHERE MaLoTrinh = 4 OR TenLoTrinh = N'Lập trình Arduino cơ bản'
    `);
    if (lt4Res.recordset.length > 0) {
      const maLoTrinhTarget = lt4Res.recordset[0].MaLoTrinh;
      await pool.request()
        .input('ltId', sql.Int, maLoTrinhTarget)
        .query(`
          UPDATE DuAnBaiTap
          SET MaLoTrinh = @ltId
          WHERE MaDuAn = 1
        `);
      console.log(`   -> Đã gắn DuAnBaiTap #1 vào MaLoTrinh=${maLoTrinhTarget}`);
    }

    console.log('3. Đồng bộ LuotThich & SoLuotBinhChon trên NoiDungCongDong...');
    await pool.request().query(`
      UPDATE NoiDungCongDong
      SET LuotThich = CASE WHEN ISNULL(LuotThich, 0) >= ISNULL(SoLuotBinhChon, 0) THEN ISNULL(LuotThich, 0) ELSE ISNULL(SoLuotBinhChon, 0) END;
      UPDATE NoiDungCongDong
      SET SoLuotBinhChon = LuotThich;
    `);

    const verifyUsers = await pool.request().query('SELECT MaNguoiDung, HoTen, VaiTro, MaDinhDanhHS, TrangThaiXacThucThe FROM NguoiDung ORDER BY MaNguoiDung');
    console.table(verifyUsers.recordset);

    const verifyProj = await pool.request().query('SELECT MaDuAn, MaLoTrinh, TenDuAn, TrangThai FROM DuAnBaiTap WHERE MaDuAn = 1');
    console.table(verifyProj.recordset);

    console.log('✅ Hoàn tất migrate_v41_requirements!');
    process.exit(0);
  } catch (err) {
    console.error('❌ Lỗi migrate_v41_requirements:', err);
    process.exit(1);
  }
}

migrate();
