const { connectDB, sql } = require('./config/db');
const bcrypt = require('bcryptjs');

async function seed() {
  const pool = await connectDB();
  console.log('--- BẮT ĐẦU CHUẨN HÓA DỮ LIỆU NHÓM & LỘ TRÌNH ĐÀO TẠO ---');

  // 1. Dọn dẹp dữ liệu rác từ các đợt test
  await pool.request().query(`
    DELETE FROM TestCase WHERE MaDuAn IN (SELECT MaDuAn FROM DuAnBaiTap WHERE TenDuAn LIKE N'%Kiểm Thử%');
    DELETE FROM KetQuaDiem WHERE MaBaiNop IN (SELECT MaBaiNop FROM BaiNop WHERE MaDuAn IN (SELECT MaDuAn FROM DuAnBaiTap WHERE TenDuAn LIKE N'%Kiểm Thử%'));
    DELETE FROM BaiNop WHERE MaDuAn IN (SELECT MaDuAn FROM DuAnBaiTap WHERE TenDuAn LIKE N'%Kiểm Thử%');
    DELETE FROM DuAnBaiTap WHERE TenDuAn LIKE N'%Kiểm Thử%';
    DELETE FROM NguoiDung WHERE Email LIKE '%test_student_%';
  `);
  console.log('✓ Đã dọn dẹp các dự án và tài khoản test tạm thời.');

  // 2. Chuẩn hóa tên và upsert thông tin Admin, giáo viên & 6 thành viên nhóm CNPM
  const defaultHashedPass = await bcrypt.hash('123456', 10);
  const teamAccounts = [
    { hoTen: 'Quản Trị Viên Hệ Thống', email: 'admin@stemrobotic.edu.vn', vaiTro: 'Admin', lop: null, xacThuc: 'Đã duyệt' },
    { hoTen: 'TS. Vũ Thị Trà', email: 'vuthitra@stem.edu.vn', vaiTro: 'Giáo viên', lop: null, xacThuc: 'Đã xác thực' },
    { hoTen: 'Trần Minh Nhật', email: 'hs.minhnhat@stemrobotic.edu.vn', vaiTro: 'Học sinh', lop: '10/1', xacThuc: 'Đã xác thực (GVCN duyệt)' },
    { hoTen: 'Phạm Kỳ Hải', email: 'hs.kyhai@stemrobotic.edu.vn', vaiTro: 'Học sinh', lop: '10/1', xacThuc: 'Đã xác thực (GVCN duyệt)' },
    { hoTen: 'Hồ Khánh Quỳnh', email: 'hokhanhquynh@stem.edu.vn', vaiTro: 'Học sinh', lop: '10/1', xacThuc: 'Đã xác thực (GVCN duyệt)' },
    { hoTen: 'Phạm Thị Mỹ Lệ', email: 'phamthimyle@stem.edu.vn', vaiTro: 'Học sinh', lop: '10/1', xacThuc: 'Đã xác thực (GVCN duyệt)' },
    { hoTen: 'Nguyễn Thu Huyền', email: 'nguyenthuhuyen@stem.edu.vn', vaiTro: 'Học sinh', lop: '10/1', xacThuc: 'Đã xác thực (GVCN duyệt)' },
    { hoTen: 'Nguyễn Phú Hưng', email: 'nguyenphuhung@stem.edu.vn', vaiTro: 'Học sinh', lop: '10/1', xacThuc: 'Đã xác thực (GVCN duyệt)' }
  ];

  let teacherId = null;
  for (const acc of teamAccounts) {
    const existing = await pool.request()
      .input('email', sql.VarChar(150), acc.email)
      .query('SELECT MaNguoiDung FROM NguoiDung WHERE Email = @email');

    let userId;
    if (existing.recordset.length > 0) {
      userId = existing.recordset[0].MaNguoiDung;
      await pool.request()
        .input('id', sql.Int, userId)
        .input('hoTen', sql.NVarChar(100), acc.hoTen)
        .input('matKhau', sql.VarChar(255), defaultHashedPass)
        .input('vaiTro', sql.NVarChar(20), acc.vaiTro)
        .input('lop', sql.NVarChar(50), acc.lop)
        .input('xacThuc', sql.NVarChar(50), acc.xacThuc)
        .query(`
          UPDATE NguoiDung
          SET HoTen = @hoTen,
              MatKhau = @matKhau,
              VaiTro = @vaiTro,
              Lop = @lop,
              TrangThai = N'Đang hoạt động',
              TrangThaiXacThucThe = @xacThuc
          WHERE MaNguoiDung = @id
        `);
    } else {
      const ins = await pool.request()
        .input('hoTen', sql.NVarChar(100), acc.hoTen)
        .input('email', sql.VarChar(150), acc.email)
        .input('matKhau', sql.VarChar(255), defaultHashedPass)
        .input('vaiTro', sql.NVarChar(20), acc.vaiTro)
        .input('lop', sql.NVarChar(50), acc.lop)
        .input('truongHoc', sql.NVarChar(200), 'THPT Chuyên STEM')
        .input('xacThuc', sql.NVarChar(50), acc.xacThuc)
        .query(`
          INSERT INTO NguoiDung (HoTen, Email, MatKhau, VaiTro, Lop, TruongHoc, TrangThai, TrangThaiXacThucThe)
          OUTPUT INSERTED.MaNguoiDung
          VALUES (@hoTen, @email, @matKhau, @vaiTro, @lop, @truongHoc, N'Đang hoạt động', @xacThuc)
        `);
      userId = ins.recordset[0].MaNguoiDung;
    }

    if (acc.vaiTro === 'Giáo viên') {
      teacherId = userId;
    } else if (acc.vaiTro === 'Học sinh') {
      const studentCode = `HS10-01-${String(userId).padStart(3, '0')}`;
      await pool.request()
        .input('id', sql.Int, userId)
        .input('code', sql.VarChar(50), studentCode)
        .query('UPDATE NguoiDung SET MaDinhDanhHS = @code WHERE MaNguoiDung = @id AND MaDinhDanhHS IS NULL');
    }
  }

  if (teacherId) {
    await pool.request()
      .input('teacherId', sql.Int, teacherId)
      .query(`
        IF NOT EXISTS (SELECT 1 FROM LopHoc WHERE TenLop = N'10/1')
          INSERT INTO LopHoc (TenLop, KhoiLop, NienKhoa, MaGiaoVienCN, MoTa)
          VALUES (N'10/1', 10, '2025-2026', @teacherId, N'Lớp Chuyên Kỹ Thuật Robotics & Tự Động Hóa 10/1');
        ELSE
          UPDATE LopHoc SET MaGiaoVienCN = @teacherId WHERE TenLop = N'10/1';
      `);
  }
  console.log('✓ Đã chuẩn hóa danh sách giáo viên & 6 thành viên nhóm CNPM (Lớp 10/1).');

  // 3. Chuẩn hóa 3 Lộ Trình Đào Tạo
  await pool.request().query(`
    UPDATE KhoaHocLoTrinh SET 
      TenLoTrinh = N'Lập trình Vi điều khiển Arduino & Tín hiệu I/O',
      MoTa = N'Nền tảng phần cứng Arduino, lập trình chân số GPIO, PWM và giao tiếp ngoại vi cơ bản.',
      ThuTuHoc = 1
    WHERE MaLoTrinh = 1;

    UPDATE KhoaHocLoTrinh SET 
      TenLoTrinh = N'Điều khiển Robot Tránh Vật Cản & Cầu H L298N',
      MoTa = N'Cảm biến siêu âm HC-SR04, mạch công suất cầu H L298N và giải thuật điều hướng né chướng ngại vật.',
      ThuTuHoc = 2
    WHERE MaLoTrinh = 2;

    UPDATE KhoaHocLoTrinh SET 
      TenLoTrinh = N'Hệ thống Robot IoT & Thị giác máy tính AI',
      MoTa = N'Cân bằng con quay gia tốc MPU6050, thuật toán PID và xử lý hình ảnh nhận diện vật thể.',
      ThuTuHoc = 3
    WHERE MaLoTrinh = 3;
  `);
  console.log('✓ Đã chuẩn hóa 3 lộ trình tuần tự không trùng lặp số.');

  // 4. Chuẩn hóa 5 Dự Án Thực Hành
  await pool.request().query(`
    UPDATE DuAnBaiTap SET TenDuAn = N'Dự án 1: Lập trình đèn LED nhấp nháy theo tín hiệu (Blink SOS)', MaLoTrinh = 1, CapDo = N'Cơ bản' WHERE MaDuAn = 1;
    UPDATE DuAnBaiTap SET TenDuAn = N'Dự án 2: Đo khoảng cách với Cảm biến siêu âm HC-SR04', MaLoTrinh = 1, CapDo = N'Cơ bản' WHERE MaDuAn = 11;
    UPDATE DuAnBaiTap SET TenDuAn = N'Dự án 3: Xe Robot tự hành né chướng ngại vật qua Cầu H L298N', MaLoTrinh = 2, CapDo = N'Nâng cao' WHERE MaDuAn = 13;
    UPDATE DuAnBaiTap SET TenDuAn = N'Dự án 4: Giải thuật cân bằng con quay MPU6050 PID đơn giản', MaLoTrinh = 2, CapDo = N'Nâng cao' WHERE MaDuAn = 12;
    UPDATE DuAnBaiTap SET TenDuAn = N'Dự án 5: Xe tự hành 2 bánh cân bằng quán tính & Thị giác AI', MaLoTrinh = 3, CapDo = N'Chuyên sâu' WHERE MaDuAn = 3;
  `);
  console.log('✓ Đã chuẩn hóa thứ tự 5 dự án thực hành.');

  // 5. Seed bài nộp & điểm số cho 6 thành viên nhóm CNPM
  // Lấy ID người dùng và danh sách MaDuAn hiện có
  const uRes = await pool.request().query(`
    SELECT MaNguoiDung, Email, HoTen FROM NguoiDung 
    WHERE Email IN (
      'hs.minhnhat@stemrobotic.edu.vn',
      'hs.kyhai@stemrobotic.edu.vn',
      'hokhanhquynh@stem.edu.vn',
      'phamthimyle@stem.edu.vn',
      'nguyenthuhuyen@stem.edu.vn',
      'nguyenphuhung@stem.edu.vn'
    )
  `);
  const userMap = {};
  uRes.recordset.forEach(u => { userMap[u.Email] = u.MaNguoiDung; });

  const projRes = await pool.request().query('SELECT MaDuAn FROM DuAnBaiTap ORDER BY MaDuAn ASC');
  const existingProjIds = projRes.recordset.map(r => r.MaDuAn);
  const hasDiemVideoRes = await pool.request().query(`SELECT COL_LENGTH('dbo.KetQuaDiem', 'DiemVideo') AS colLen`);
  const hasDiemVideo = hasDiemVideoRes.recordset[0] && hasDiemVideoRes.recordset[0].colLen !== null;

  const submissionsToSeed = [
    {
      email: 'hs.minhnhat@stemrobotic.edu.vn',
      maDuAn: 1,
      source: 'uploads/submissions/minhnhat_blink_sos.py',
      video: 'https://www.youtube.com/watch?v=fJWR7dBuc18',
      diemCode: 10.0,
      diemVideo: 10.0,
      ketQuaCode: 'Đạt',
      tongDiem: 10.0,
      ketQuaVideo: 'Đạt',
      nhanXet: 'Thuật toán truyền phát mã Morse SOS chuẩn miligiây, bo mạch lắp ráp rất thẩm mỹ và ổn định.'
    },
    {
      email: 'hs.kyhai@stemrobotic.edu.vn',
      maDuAn: 2,
      source: 'uploads/submissions/kyhai_hcsr04.py',
      video: 'https://www.youtube.com/watch?v=ZejQOX69K5M',
      diemCode: 10.0,
      diemVideo: 9.0,
      ketQuaCode: 'Đạt',
      tongDiem: 9.5,
      ketQuaVideo: 'Đạt',
      nhanXet: 'Chương trình sạch đẹp, video thuyết minh rõ ràng các trường hợp kiểm thử đầu vào.'
    },
    {
      email: 'hokhanhquynh@stem.edu.vn',
      maDuAn: 3,
      source: 'uploads/submissions/khanhquynh_pid.py',
      video: 'https://www.youtube.com/watch?v=acL65_nhrlo',
      diemCode: 10.0,
      diemVideo: 8.4,
      ketQuaCode: 'Đạt',
      tongDiem: 9.2,
      ketQuaVideo: 'Đạt',
      nhanXet: 'Điều chế xung PWM mượt mà, phân loại trạng thái logic chính xác.'
    },
    {
      email: 'phamthimyle@stem.edu.vn',
      maDuAn: 4,
      source: 'uploads/submissions/myle_avoid_obstacle.py',
      video: 'https://www.youtube.com/watch?v=x9hyxHADM5k',
      diemCode: 9.5,
      diemVideo: 8.5,
      ketQuaCode: 'Đạt',
      tongDiem: 9.0,
      ketQuaVideo: 'Đạt',
      nhanXet: 'Thiết kế phần cứng chuẩn mực, thời gian phản hồi máy chấm chỉ 28ms.'
    },
    {
      email: 'nguyenthuhuyen@stem.edu.vn',
      maDuAn: 1,
      source: 'uploads/submissions/thuhuyen_blink_sos.py',
      video: 'https://www.youtube.com/watch?v=kUHmYKWwuWs',
      diemCode: 9.0,
      diemVideo: 8.6,
      ketQuaCode: 'Đạt',
      tongDiem: 8.8,
      ketQuaVideo: 'Đạt',
      nhanXet: 'Hoàn thành tốt các tiêu chí kiểm thử, giao diện lắp ráp gọn gàng.'
    },
    {
      email: 'nguyenphuhung@stem.edu.vn',
      maDuAn: 2,
      source: 'uploads/submissions/phuhung_hcsr04.py',
      video: 'https://www.youtube.com/watch?v=4BoIE8YLSQE',
      diemCode: 9.0,
      diemVideo: 8.0,
      ketQuaCode: 'Đạt',
      tongDiem: 8.5,
      ketQuaVideo: 'Đạt',
      nhanXet: 'Đo khoảng cách ổn định, lọc nhiễu tốt trên cảm biến siêu âm.'
    }
  ];

  for (let idx = 0; idx < submissionsToSeed.length; idx++) {
    const item = submissionsToSeed[idx];
    const uid = userMap[item.email];
    if (!uid || existingProjIds.length === 0) continue;

    const targetMaDuAn = existingProjIds.includes(item.maDuAn)
      ? item.maDuAn
      : existingProjIds[idx % existingProjIds.length];

    // Kiểm tra xem đã có bài nộp của học sinh cho dự án này chưa
    const checkSub = await pool.request()
      .input('uid', sql.Int, uid)
      .input('daId', sql.Int, targetMaDuAn)
      .query('SELECT MaBaiNop FROM BaiNop WHERE MaNguoiDung = @uid AND MaDuAn = @daId');

    let subId;
    if (checkSub.recordset.length > 0) {
      subId = checkSub.recordset[0].MaBaiNop;
      await pool.request()
        .input('subId', sql.Int, subId)
        .input('video', sql.VarChar, item.video)
        .query("UPDATE BaiNop SET VideoVanHanh = @video, TrangThai = N'Đã chốt điểm' WHERE MaBaiNop = @subId");

      const reqUpd = pool.request()
        .input('subId', sql.Int, subId)
        .input('uid', sql.Int, uid)
        .input('dCode', sql.Decimal(5,2), item.diemCode)
        .input('dVideo', sql.Decimal(5,2), item.diemVideo)
        .input('kqCode', sql.NVarChar, item.ketQuaCode)
        .input('tongDiem', sql.Decimal(5,2), item.tongDiem)
        .input('kqVideo', sql.NVarChar, item.ketQuaVideo)
        .input('nhanXet', sql.NVarChar, item.nhanXet);

      if (hasDiemVideo) {
        await reqUpd.query(`
          UPDATE KetQuaDiem SET
            MaNguoiDung = @uid,
            DiemCode = @dCode,
            DiemVideo = @dVideo,
            KetQuaCode = @kqCode,
            TongDiem = @tongDiem,
            KetQuaVideo = @kqVideo,
            NhanXet = @nhanXet,
            ThoiGianChay_ms = 42,
            NgayChotDiem = CURRENT_TIMESTAMP
          WHERE MaBaiNop = @subId
        `);
      } else {
        await reqUpd.query(`
          UPDATE KetQuaDiem SET
            MaNguoiDung = @uid,
            DiemCode = @dCode,
            KetQuaCode = @kqCode,
            TongDiem = @tongDiem,
            KetQuaVideo = @kqVideo,
            NhanXet = @nhanXet,
            ThoiGianChay_ms = 42,
            NgayChotDiem = CURRENT_TIMESTAMP
          WHERE MaBaiNop = @subId
        `);
      }
    } else {
      const insSub = await pool.request()
        .input('uid', sql.Int, uid)
        .input('daId', sql.Int, targetMaDuAn)
        .input('source', sql.VarChar, item.source)
        .input('video', sql.VarChar, item.video)
        .query(`
          INSERT INTO BaiNop (MaNguoiDung, MaDuAn, MaNguon, VideoVanHanh, TrangThai)
          OUTPUT INSERTED.MaBaiNop
          VALUES (@uid, @daId, @source, @video, N'Đã chốt điểm')
        `);
      subId = insSub.recordset[0].MaBaiNop;

      const reqIns = pool.request()
        .input('subId', sql.Int, subId)
        .input('uid', sql.Int, uid)
        .input('dCode', sql.Decimal(5,2), item.diemCode)
        .input('dVideo', sql.Decimal(5,2), item.diemVideo)
        .input('kqCode', sql.NVarChar, item.ketQuaCode)
        .input('tongDiem', sql.Decimal(5,2), item.tongDiem)
        .input('kqVideo', sql.NVarChar, item.ketQuaVideo)
        .input('nhanXet', sql.NVarChar, item.nhanXet);

      if (hasDiemVideo) {
        await reqIns.query(`
          INSERT INTO KetQuaDiem (MaBaiNop, MaNguoiDung, DiemCode, DiemVideo, KetQuaCode, TongDiem, KetQuaVideo, NhanXet, ThoiGianChay_ms, NgayChotDiem)
          VALUES (@subId, @uid, @dCode, @dVideo, @kqCode, @tongDiem, @kqVideo, @nhanXet, 42, CURRENT_TIMESTAMP)
        `);
      } else {
        await reqIns.query(`
          INSERT INTO KetQuaDiem (MaBaiNop, MaNguoiDung, DiemCode, KetQuaCode, TongDiem, KetQuaVideo, NhanXet, ThoiGianChay_ms, NgayChotDiem)
          VALUES (@subId, @uid, @dCode, @kqCode, @tongDiem, @kqVideo, @nhanXet, 42, CURRENT_TIMESTAMP)
        `);
      }
    }
  }
  console.log('✓ Đã cập nhật kết quả điểm cho 5 thành viên nhóm.');

  console.log('--- HOÀN THÀNH CHUẨN HÓA DỮ LIỆU THÀNH CÔNG 100% ---');
  process.exit(0);
}

seed().catch(err => {
  console.error('Lỗi khi seed dữ liệu:', err);
  process.exit(1);
});
