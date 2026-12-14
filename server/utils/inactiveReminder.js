/**
 * inactiveReminder.js
 * Luồng tự động phát hiện và gửi nhắc nhở tới học sinh quá hạn (>= 7 ngày) chưa nộp bài mới.
 * Liên kết đồng bộ bảng NguoiDung, DuAnBaiTap, BaiNop, KetQuaDiem, HoTroThongBao và Gmail SMTP.
 */

'use strict';

const nodemailer = require('nodemailer');
const { sql } = require('../config/db');

async function sendReminderEmailIfConfigured(student, title, bodyText) {
  const smtpUser = String(process.env.SMTP_USER || '').trim();
  const smtpPass = String(process.env.SMTP_PASS || '').replace(/\s+/g, '').trim();
  if (!smtpUser || !smtpPass || !student.Email) {
    return false;
  }

  try {
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST || 'smtp.gmail.com',
      port: parseInt(process.env.SMTP_PORT, 10) || 587,
      secure: parseInt(process.env.SMTP_PORT, 10) === 465,
      auth: { user: smtpUser, pass: smtpPass }
    });

    await transporter.sendMail({
      from: `"STEM Robotic Edu" <${smtpUser}>`,
      to: student.Email,
      subject: `[STEM Robotic Edu] ${title}`,
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 560px; padding: 20px; border: 2px solid #0B0F19; border-radius: 16px;">
          <h2 style="color: #DC2626; margin-top: 0;">${title}</h2>
          <p>Xin chào <strong>${student.HoTen}</strong> (${student.MaDinhDanhHS || ('#' + student.MaNguoiDung)} — Lớp ${student.Lop || '10/1'}),</p>
          <p style="line-height: 1.6; color: #1E293B;">${bodyText}</p>
          <p style="font-size: 13px; color: #505F79; margin-top: 16px;">
            Hãy đăng nhập hệ thống STEM Robotic Edu, mở lộ trình thực hành và nộp mã nguồn kèm video vận hành để hệ thống chấm tự động và mở khóa thử thách tiếp theo.
          </p>
        </div>
      `
    });
    return true;
  } catch (err) {
    console.warn(`⚠️ Không thể gửi email nhắc nhở tới ${student.Email}:`, err.message);
    return false;
  }
}

async function findInactiveStudents(pool, { thresholdDays = 7, lop = 'all', studentId = null } = {}) {
  const daysThreshold = Math.max(1, parseInt(thresholdDays, 10) || 7);
  const req = pool.request();

  const openProjRes = await pool.request().query(`
    SELECT da.MaDuAn, da.TenDuAn, da.CapDo, da.MaDuAnTienQuyet
    FROM DuAnBaiTap da
    WHERE da.TrangThai != N'Đã đóng'
    ORDER BY
      CASE da.CapDo
        WHEN N'Cơ bản' THEN 1
        WHEN N'Trung bình' THEN 2
        WHEN N'Nâng cao' THEN 3
        WHEN N'Chuyên sâu' THEN 4
        ELSE 5
      END,
      da.MaDuAn ASC
  `);
  const openProjects = openProjRes.recordset;
  const totalOpenProjects = Math.max(1, openProjects.length);

  let filterSql = `nd.VaiTro = N'Học sinh' AND nd.TrangThai = N'Đang hoạt động'`;
  if (studentId) {
    req.input('studentId', sql.Int, parseInt(studentId, 10));
    filterSql += ' AND nd.MaNguoiDung = @studentId';
  } else if (lop && lop !== 'all') {
    req.input('lop', sql.NVarChar(50), String(lop).trim());
    filterSql += ' AND nd.Lop = @lop';
  }

  const stuRes = await req.query(`
    SELECT
      nd.MaNguoiDung, nd.HoTen, nd.Email, nd.Lop, nd.MaDinhDanhHS, nd.NgayTao,
      (
        SELECT COUNT(DISTINCT bn.MaDuAn)
        FROM BaiNop bn
        JOIN KetQuaDiem kq ON bn.MaBaiNop = kq.MaBaiNop
        WHERE bn.MaNguoiDung = nd.MaNguoiDung
          AND bn.MaDuAn IS NOT NULL
          AND (kq.KetQuaVideo = N'Đạt' OR kq.TongDiem >= 5.0 OR (bn.TrangThai = N'Chờ duyệt Video' AND (kq.KetQuaCode = N'Đạt' OR kq.DiemCode >= 5.0)))
      ) AS SoDuAnHoanThanh,
      (
        SELECT MAX(COALESCE(kq.NgayChotDiem, bn.ThoiGianNop))
        FROM BaiNop bn
        LEFT JOIN KetQuaDiem kq ON bn.MaBaiNop = kq.MaBaiNop
        WHERE bn.MaNguoiDung = nd.MaNguoiDung
      ) AS LanHoatDongCuoi
    FROM NguoiDung nd
    WHERE ${filterSql}
    ORDER BY nd.HoTen ASC
  `);

  const nowMs = Date.now();
  const inactiveStudents = [];

  for (const s of stuRes.recordset) {
    const completed = s.SoDuAnHoanThanh || 0;
    const lastActivity = s.LanHoatDongCuoi ? new Date(s.LanHoatDongCuoi) : new Date(s.NgayTao || nowMs);
    const inactiveDays = Math.max(0, Math.floor((nowMs - lastActivity.getTime()) / (1000 * 60 * 60 * 24)));

    if (completed < totalOpenProjects && inactiveDays >= daysThreshold) {
      // Tìm thử thách tiếp theo học sinh cần làm
      const passedRes = await pool.request()
        .input('uid', sql.Int, s.MaNguoiDung)
        .query(`
          SELECT DISTINCT bn.MaDuAn
          FROM BaiNop bn
          JOIN KetQuaDiem kq ON bn.MaBaiNop = kq.MaBaiNop
          WHERE bn.MaNguoiDung = @uid AND bn.MaDuAn IS NOT NULL
            AND ((bn.TrangThai = N'Đã chốt điểm' AND (kq.TongDiem >= 5.0 OR kq.KetQuaVideo = N'Đạt'))
              OR (bn.TrangThai = N'Chờ duyệt Video' AND (kq.KetQuaCode = N'Đạt' OR kq.DiemCode >= 5.0)))
        `);
      const passedIds = new Set(passedRes.recordset.map(r => r.MaDuAn));
      const nextProj = openProjects.find(p => !passedIds.has(p.MaDuAn) && (!p.MaDuAnTienQuyet || passedIds.has(p.MaDuAnTienQuyet)))
        || openProjects.find(p => !passedIds.has(p.MaDuAn))
        || null;

      inactiveStudents.push({
        ...s,
        SoDuAnDat: completed,
        TongSoDuAn: totalOpenProjects,
        SoNgayKhongTienTrien: inactiveDays,
        DuAnTiepTheo: nextProj ? nextProj.TenDuAn : null
      });
    }
  }

  return inactiveStudents;
}

async function runInactiveStudentReminderSweep(pool, { thresholdDays = 7, lop = 'all', studentId = null, force = false, triggerSource = 'auto' } = {}) {
  const daysThreshold = Math.max(1, parseInt(thresholdDays, 10) || 7);
  const candidates = await findInactiveStudents(pool, { thresholdDays: daysThreshold, lop, studentId });

  const remindedStudents = [];
  const skippedStudents = [];
  let emailSentCount = 0;

  for (const stu of candidates) {
    if (!force) {
      // Chống gửi lặp lại trong vòng 24 giờ cho cùng học sinh
      const recentCheck = await pool.request()
        .input('uid', sql.Int, stu.MaNguoiDung)
        .query(`
          SELECT TOP 1 MaHoTro
          FROM HoTroThongBao
          WHERE MaNguoiDung = @uid
            AND LoaiThongTin = N'Nhắc nhở tự động'
            AND DATEDIFF(HOUR, NgayTao, GETDATE()) < 24
          ORDER BY MaHoTro DESC
        `);

      if (recentCheck.recordset.length > 0) {
        skippedStudents.push({
          MaNguoiDung: stu.MaNguoiDung,
          HoTen: stu.HoTen,
          MaDinhDanhHS: stu.MaDinhDanhHS,
          SoNgayKhongTienTrien: stu.SoNgayKhongTienTrien,
          reason: 'Đã nhắc nhở trong 24 giờ gần đây'
        });
        continue;
      }
    }

    const nextProjectText = stu.DuAnTiepTheo ? ` Bài tập tiếp theo cần hoàn thành: "${stu.DuAnTiepTheo}".` : '';
    const title = `Nhắc nhở tiến độ học tập (${stu.SoNgayKhongTienTrien} ngày chưa nộp bài)`.slice(0, 200);
    const bodyText = `Hệ thống ghi nhận bạn (${stu.MaDinhDanhHS || ('#' + stu.MaNguoiDung)}) đã ${stu.SoNgayKhongTienTrien} ngày chưa phát sinh bài nộp hoặc tiến triển mới (hiện đạt ${stu.SoDuAnDat}/${stu.TongSoDuAn} dự án).${nextProjectText} Vui lòng hoàn thành và nộp bài sớm để mở khóa thử thách nâng cao (DF-02).`;
    const priority = stu.SoNgayKhongTienTrien >= 14 ? 'Khẩn cấp' : 'Cao';

    const insRes = await pool.request()
      .input('uid', sql.Int, stu.MaNguoiDung)
      .input('loai', sql.NVarChar(50), 'Nhắc nhở tự động')
      .input('tieuDe', sql.NVarChar(200), title)
      .input('noiDung', sql.NVarChar(sql.MAX), bodyText)
      .input('uuTien', sql.NVarChar(30), priority)
      .input('trangThai', sql.NVarChar(30), 'Đang hoạt động')
      .query(`
        INSERT INTO HoTroThongBao (MaNguoiDung, LoaiThongTin, TieuDe, NoiDung, MucDoUuTien, TrangThai)
        OUTPUT INSERTED.MaHoTro, INSERTED.NgayTao
        VALUES (@uid, @loai, @tieuDe, @noiDung, @uuTien, @trangThai)
      `);

    const emailSent = await sendReminderEmailIfConfigured(stu, title, bodyText);
    if (emailSent) emailSentCount++;

    remindedStudents.push({
      MaHoTro: insRes.recordset[0]?.MaHoTro,
      MaNguoiDung: stu.MaNguoiDung,
      HoTen: stu.HoTen,
      MaDinhDanhHS: stu.MaDinhDanhHS,
      Email: stu.Email,
      Lop: stu.Lop || '10/1',
      SoNgayKhongTienTrien: stu.SoNgayKhongTienTrien,
      MucDoUuTien: priority,
      emailSent,
      triggerSource
    });
  }

  return {
    thresholdDays: daysThreshold,
    totalMatched: candidates.length,
    sentCount: remindedStudents.length,
    skippedCount: skippedStudents.length,
    emailSentCount,
    remindedStudents,
    skippedStudents
  };
}

async function resolveStudentRemindersOnSubmission(pool, studentId) {
  if (!studentId) return 0;
  const updRes = await pool.request()
    .input('uid', sql.Int, parseInt(studentId, 10))
    .query(`
      UPDATE HoTroThongBao
      SET TrangThai = N'Đã hoàn thành'
      WHERE MaNguoiDung = @uid
        AND LoaiThongTin = N'Nhắc nhở tự động'
        AND TrangThai = N'Đang hoạt động'
    `);
  return updRes.rowsAffected ? updRes.rowsAffected[0] : 0;
}

module.exports = {
  findInactiveStudents,
  runInactiveStudentReminderSweep,
  resolveStudentRemindersOnSubmission
};
