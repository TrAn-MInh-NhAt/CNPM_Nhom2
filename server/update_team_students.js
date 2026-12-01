const { getPool, connectDB, sql } = require('./config/db');

const CNPM_STUDENTS = [
  { name: 'Trần Minh Nhật', email: 'hs.minhnhat@stemrobotic.edu.vn' },
  { name: 'Phạm Kỳ Hải', email: 'hs.kyhai@stemrobotic.edu.vn' },
  { name: 'Hồ Khánh Quỳnh', email: 'hokhanhquynh@stem.edu.vn' },
  { name: 'Phạm Thị Mỹ Lệ', email: 'phamthimyle@stem.edu.vn' },
  { name: 'Nguyễn Thu Huyền', email: 'nguyenthuhuyen@stem.edu.vn' },
  { name: 'Nguyễn Phú Hưng', email: 'nguyenphuhung@stem.edu.vn' }
];

async function upsertUser(pool, { name, email, role, lop, pass = '123456', preferredId = null }) {
  const existing = await pool.request()
    .input('email', sql.VarChar, email)
    .query('SELECT MaNguoiDung FROM NguoiDung WHERE Email = @email');

  if (existing.recordset.length > 0) {
    const id = existing.recordset[0].MaNguoiDung;
    await pool.request()
      .input('id', sql.Int, id)
      .input('name', sql.NVarChar, name)
      .input('role', sql.NVarChar, role)
      .input('lop', sql.NVarChar, lop)
      .input('pass', sql.VarChar, pass)
      .query(`
        UPDATE NguoiDung
        SET HoTen = @name, MatKhau = @pass, VaiTro = @role, Lop = @lop,
            TruongHoc = N'THPT Chuyên STEM',
            TrangThaiXacThucThe = N'Đã duyệt',
            TrangThai = N'Đang hoạt động'
        WHERE MaNguoiDung = @id
      `);
    return id;
  }

  if (preferredId) {
    const byId = await pool.request()
      .input('id', sql.Int, preferredId)
      .query('SELECT MaNguoiDung FROM NguoiDung WHERE MaNguoiDung = @id');
    if (byId.recordset.length > 0) {
      await pool.request()
        .input('id', sql.Int, preferredId)
        .input('name', sql.NVarChar, name)
        .input('email', sql.VarChar, email)
        .input('role', sql.NVarChar, role)
        .input('lop', sql.NVarChar, lop)
        .input('pass', sql.VarChar, pass)
        .query(`
          UPDATE NguoiDung
          SET HoTen = @name, Email = @email, MatKhau = @pass, VaiTro = @role, Lop = @lop,
              TruongHoc = N'THPT Chuyên STEM',
              TrangThaiXacThucThe = N'Đã duyệt',
              TrangThai = N'Đang hoạt động'
          WHERE MaNguoiDung = @id
        `);
      return preferredId;
    }
  }

  const ins = await pool.request()
    .input('name', sql.NVarChar, name)
    .input('email', sql.VarChar, email)
    .input('role', sql.NVarChar, role)
    .input('lop', sql.NVarChar, lop)
    .input('pass', sql.VarChar, pass)
    .query(`
      INSERT INTO NguoiDung (HoTen, Email, MatKhau, VaiTro, Lop, TruongHoc, TrangThaiXacThucThe, TrangThai)
      OUTPUT INSERTED.MaNguoiDung
      VALUES (@name, @email, @pass, @role, @lop, N'THPT Chuyên STEM', N'Đã duyệt', N'Đang hoạt động')
    `);
  return ins.recordset[0].MaNguoiDung;
}

async function reassignUserForeignKeys(pool, oldUserId, newUserId) {
  if (!oldUserId || oldUserId === newUserId) return;
  const fkUpdates = [
    ['LopHoc', 'MaGiaoVienCN'],
    ['KhoaHocLoTrinh', 'MaNguoiTao'],
    ['ChuDeHoc', 'MaNguoiDung'],
    ['ChuDeHoc', 'MaNguoiTao'],
    ['HocLieu', 'MaNguoiDung'],
    ['DuAnBaiTap', 'MaNguoiDung'],
    ['BaiThi', 'MaNguoiDung'],
    ['BaiNop', 'MaNguoiDung'],
    ['KetQuaDiem', 'MaNguoiDung'],
    ['BaoCaoThongKe', 'MaNguoiDung'],
    ['HoTroThongBao', 'MaNguoiDung']
  ];

  for (const [table, col] of fkUpdates) {
    await pool.request()
      .input('oldId', sql.Int, oldUserId)
      .input('newId', sql.Int, newUserId)
      .query(`
        IF OBJECT_ID('dbo.${table}', 'U') IS NOT NULL AND COL_LENGTH('dbo.${table}', '${col}') IS NOT NULL
        BEGIN
          UPDATE dbo.${table} SET ${col} = @newId WHERE ${col} = @oldId;
        END
      `);
  }
}

async function updateTeamStudents() {
  try {
    await connectDB();
    const pool = getPool();

    console.log('🔄 Đang chuẩn hóa danh sách 8 tài khoản (Admin, Cô Vũ Thị Trà và 6 thành viên nhóm CNPM)...');

    // 1. Admin (#1)
    await upsertUser(pool, {
      name: 'Quản Trị Viên Hệ Thống',
      email: 'admin@stemrobotic.edu.vn',
      role: 'Admin',
      lop: null,
      preferredId: 1
    });

    // 2. Giáo viên Cô Vũ Thị Trà (#2) - Chuyển giao toàn bộ bản ghi từ tài khoản giáo viên cũ (nếu có)
    const oldTeacherRes = await pool.request().query(`
      SELECT MaNguoiDung FROM NguoiDung WHERE VaiTro = N'Giáo viên' AND Email <> 'vuthitra@stem.edu.vn'
    `);
    const traId = await upsertUser(pool, {
      name: 'ThS. Vũ Thị Trà',
      email: 'vuthitra@stem.edu.vn',
      role: 'Giáo viên',
      lop: null,
      preferredId: 2
    });
    if (oldTeacherRes.recordset.length > 0 && oldTeacherRes.recordset[0].MaNguoiDung !== traId) {
      await reassignUserForeignKeys(pool, oldTeacherRes.recordset[0].MaNguoiDung, traId);
    }

    // 3. 6 thành viên nhóm CNPM (Lớp 10/1)
    for (let i = 0; i < CNPM_STUDENTS.length; i++) {
      await upsertUser(pool, {
        name: CNPM_STUDENTS[i].name,
        email: CNPM_STUDENTS[i].email,
        role: 'Học sinh',
        lop: '10/1',
        preferredId: i === 0 ? 3 : (i === 1 ? 4 : null)
      });
    }

    // 4. Dọn sạch mọi tài khoản ngoài 8 tài khoản chuẩn (bao gồm nhân sự Web 1 & tài khoản test tạm)
    const allowedEmails = [
      'admin@stemrobotic.edu.vn',
      'vuthitra@stem.edu.vn',
      ...CNPM_STUDENTS.map(s => s.email)
    ];

    const extraUsersRes = await pool.request().query(`
      SELECT MaNguoiDung, Email FROM NguoiDung
      WHERE Email NOT IN (${allowedEmails.map(e => `'${e}'`).join(', ')})
    `);

    for (const u of extraUsersRes.recordset) {
      // Nếu còn bản ghi tham chiếu từ tài khoản cũ, chuyển về tài khoản giáo viên hoặc xóa dữ liệu con của học sinh test
      await reassignUserForeignKeys(pool, u.MaNguoiDung, traId);
      await pool.request()
        .input('uid', sql.Int, u.MaNguoiDung)
        .query('DELETE FROM NguoiDung WHERE MaNguoiDung = @uid');
    }

    // Đảm bảo Lớp 10/1 gắn GVCN là Cô Vũ Thị Trà
    await pool.request()
      .input('traId', sql.Int, traId)
      .query(`
        IF EXISTS (SELECT 1 FROM LopHoc WHERE TenLop = N'10/1')
          UPDATE LopHoc SET MaGiaoVienCN = @traId WHERE TenLop = N'10/1';
        ELSE
          INSERT INTO LopHoc (TenLop, KhoiLop, NienKhoa, MaGiaoVienCN, MoTa)
          VALUES (N'10/1', 10, '2025-2026', @traId, N'Lớp Chuyên Kỹ Thuật Robotics & Tự Động Hóa 10/1');
      `);

    const res = await pool.request().query(`
      SELECT MaNguoiDung, HoTen, Email, VaiTro, Lop, TrangThai
      FROM NguoiDung
      ORDER BY MaNguoiDung ASC
    `);

    console.log('📋 Danh sách 8 tài khoản hệ thống CNPM_Nhom2:');
    console.table(res.recordset);

    process.exit(0);
  } catch (err) {
    console.error('❌ Lỗi cập nhật tài khoản nhóm:', err.message);
    process.exit(1);
  }
}

updateTeamStudents();
