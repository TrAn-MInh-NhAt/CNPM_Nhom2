const express = require('express');
const path = require('path');
const fs = require('fs');
const dns = require('dns').promises;
const multer = require('multer');
const nodemailer = require('nodemailer');
const router = express.Router();
const bcrypt = require('bcryptjs');
const { getPool, sql } = require('../config/db');
const { generateAccountCode } = require('../utils/accountCode');
const { getReqUser } = require('../middleware/authMiddleware');
const realtimeBus = require('../services/realtimeBus');
const { recordLogin } = require('../services/authActivityLogger');

const avatarUploadDir = path.join(__dirname, '../../public/uploads/avatars');
if (!fs.existsSync(avatarUploadDir)) {
  fs.mkdirSync(avatarUploadDir, { recursive: true });
}

const cardUploadDir = path.join(__dirname, '../../public/uploads/cards');
if (!fs.existsSync(cardUploadDir)) {
  fs.mkdirSync(cardUploadDir, { recursive: true });
}

const imageFileFilter = (req, file, cb) => {
  const ext = path.extname(file.originalname || '').toLowerCase();
  if (['.jpg', '.jpeg', '.png', '.webp', '.gif'].includes(ext)) {
    return cb(null, true);
  }
  return cb(new Error('Chỉ hỗ trợ tệp ảnh (.jpg, .jpeg, .png, .webp, .gif)'));
};

const avatarStorage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, avatarUploadDir),
  filename: (req, file, cb) => {
    const ext = (path.extname(file.originalname) || '.jpg').toLowerCase();
    const u = getReqUser(req);
    const uid = (u && u.MaNguoiDung) || 'user';
    cb(null, `avatar-${uid}-${Date.now()}${ext}`);
  }
});

const cardStorage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, cardUploadDir),
  filename: (req, file, cb) => {
    const ext = (path.extname(file.originalname) || '.jpg').toLowerCase();
    cb(null, `card-${Date.now()}-${Math.round(Math.random() * 1e6)}${ext}`);
  }
});

const uploadAvatar = multer({ storage: avatarStorage, limits: { fileSize: 3 * 1024 * 1024 }, fileFilter: imageFileFilter });
const uploadCard = multer({ storage: cardStorage, limits: { fileSize: 3 * 1024 * 1024 }, fileFilter: imageFileFilter });

// Lưu trữ tạm hồ sơ đăng ký chờ xác thực OTP 6 số (hiệu lực 10 phút)
const pendingRegistrations = new Map();

async function verifyEmailDeliverable(rawEmail) {
  const email = String(rawEmail || '').trim().toLowerCase();
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(email)) {
    return { valid: false, reason: 'Địa chỉ email không đúng định dạng.' };
  }

  const [localRaw, domain] = email.split('@');
  const localBase = localRaw.split('+')[0];

  if (domain === 'gmail.com' || domain === 'googlemail.com') {
    if (localBase.length < 6 || localBase.length > 30 || localBase.includes('..') || !/^[a-z0-9](?:[a-z0-9.]*[a-z0-9])?$/.test(localBase)) {
      return { valid: false, reason: 'Địa chỉ Gmail không hợp lệ hoặc không tồn tại. Vui lòng nhập Gmail thật có tồn tại.' };
    }
  }

  try {
    const mxRecords = await Promise.race([
      dns.resolveMx(domain),
      new Promise((_, reject) => setTimeout(() => reject(new Error('DNS_TIMEOUT')), 2500))
    ]);
    if (!Array.isArray(mxRecords) || mxRecords.length === 0) {
      return { valid: false, reason: `Tên miền email "${domain}" không tồn tại hộp thư. Vui lòng nhập Gmail khác có tồn tại.` };
    }
  } catch (err) {
    const definitiveMissing = err && (err.code === 'ENOTFOUND' || err.code === 'ENODATA' || err.code === 'NXDOMAIN');
    const knownOfflineProviders = new Set(['gmail.com', 'googlemail.com', 'stemrobotic.edu.vn', 'stem.edu.vn', 'yahoo.com', 'outlook.com', 'hotmail.com', 'icloud.com']);
    if (definitiveMissing || !knownOfflineProviders.has(domain)) {
      return { valid: false, reason: `Email "${email}" không tồn tại hoặc tên miền không hợp lệ. Vui lòng nhập Gmail khác có tồn tại.` };
    }
  }

  return { valid: true, email };
}

async function sendOtpEmailIfConfigured(toEmail, hoTen, otpCode, purpose = 'register') {
  const smtpUser = String(process.env.SMTP_USER || '').trim();
  const smtpPass = String(process.env.SMTP_PASS || '').replace(/\s+/g, '').trim();
  if (!smtpUser || !smtpPass) {
    return { sent: false, devMode: true };
  }

  const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST || 'smtp.gmail.com',
    port: parseInt(process.env.SMTP_PORT, 10) || 587,
    secure: (parseInt(process.env.SMTP_PORT, 10) === 465),
    auth: { user: smtpUser, pass: smtpPass }
  });

  const isReset = purpose === 'reset';
  const subjectText = isReset
    ? `[STEM Robotic Edu] Mã OTP khôi phục mật khẩu: ${otpCode}`
    : `[STEM Robotic Edu] Mã OTP xác nhận đăng ký tài khoản: ${otpCode}`;
  const headingText = isReset ? 'Khôi Phục Mật Khẩu Tài Khoản' : 'Xác Thực Đăng Ký Tài Khoản';
  const actionText = isReset
    ? 'Mã xác nhận OTP 6 số để đặt lại mật khẩu STEM Robotic Edu của bạn là:'
    : 'Mã xác nhận OTP 6 số để hoàn tất tạo tài khoản STEM Robotic Edu của bạn là:';

  await transporter.sendMail({
    from: `"STEM Robotic Edu" <${smtpUser}>`,
    to: toEmail,
    subject: subjectText,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 520px; padding: 20px; border: 2px solid #0B0F19; border-radius: 16px;">
        <h2 style="color: #5A52FF; margin-top: 0;">${headingText}</h2>
        <p>Xin chào <strong>${hoTen || 'bạn'}</strong>,</p>
        <p>${actionText}</p>
        <div style="font-size: 28px; font-weight: 800; letter-spacing: 6px; color: #0B0F19; background: #F4F6F8; padding: 14px 20px; text-align: center; border-radius: 10px; margin: 16px 0;">
          ${otpCode}
        </div>
        <p style="font-size: 13px; color: #505F79;">Mã có hiệu lực trong vòng 10 phút. Không chia sẻ mã này cho người khác.</p>
      </div>
    `
  });

  return { sent: true, devMode: false };
}

// POST /api/auth/register/upload-card - Tải ảnh thẻ học sinh trực tiếp từ máy tính (QLTK.01)
router.post('/register/upload-card', (req, res) => {
  uploadCard.single('cardFile')(req, res, (uploadErr) => {
    if (uploadErr) {
      return res.status(400).json({ success: false, message: uploadErr.message || 'Lỗi tải tệp ảnh thẻ học sinh' });
    }
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'Vui lòng chọn tệp ảnh thẻ học sinh từ máy tính' });
    }
    const cardUrl = `/public/uploads/cards/${req.file.filename}`;
    return res.json({
      success: true,
      cardUrl,
      message: 'Đã tải lên ảnh thẻ học sinh từ máy tính thành công!'
    });
  });
});

// POST /api/auth/register/send-otp - Kiểm tra Gmail & Gửi mã OTP 6 số trước khi xác thực tạo tài khoản (QLTK.01)
router.post('/register/send-otp', async (req, res) => {
  const { hoTen, email, matKhau, vaiTro, lop, truongHoc, anhTheHocSinh, autoVerifyCard } = req.body;

  if (!hoTen || !hoTen.trim() || !email || !email.trim() || !matKhau) {
    return res.status(400).json({ success: false, message: 'Vui lòng điền đầy đủ họ tên, email và mật khẩu' });
  }

  if (typeof matKhau !== 'string' || matKhau.length < 6) {
    return res.status(400).json({ success: false, message: 'Mật khẩu phải có tối thiểu 6 ký tự' });
  }

  if (vaiTro && vaiTro !== 'Học sinh' && vaiTro !== 'Student') {
    return res.status(403).json({
      success: false,
      message: 'Không thể tự đăng ký vai trò Admin hoặc Giáo viên. Chỉ Admin mới có quyền cấp vai trò này.'
    });
  }

  const emailCheck = await verifyEmailDeliverable(email);
  if (!emailCheck.valid) {
    return res.status(400).json({ success: false, invalidEmail: true, message: emailCheck.reason });
  }
  const cleanEmail = emailCheck.email;

  try {
    const pool = getPool();
    const check = await pool.request()
      .input('email', sql.NVarChar, cleanEmail)
      .query('SELECT MaNguoiDung FROM NguoiDung WHERE LOWER(Email) = @email');

    if (check.recordset.length > 0) {
      return res.status(400).json({ success: false, message: 'Email này đã được đăng ký trong hệ thống. Vui lòng dùng Gmail khác.' });
    }

    const otpCode = String(Math.floor(100000 + Math.random() * 900000));
    let mailResult = { sent: false, devMode: true };
    try {
      mailResult = await sendOtpEmailIfConfigured(cleanEmail, hoTen.trim(), otpCode, 'register');
    } catch (smtpErr) {
      const msgLower = String(smtpErr.message || '').toLowerCase();
      if (smtpErr.code === 'EAUTH' || msgLower.includes('username and password') || msgLower.includes('invalid login')) {
        return res.status(500).json({
          success: false,
          message: 'Lỗi xác thực Gmail SMTP (SMTP_USER / SMTP_PASS). Vui lòng kiểm tra lại Mật khẩu ứng dụng 16 ký tự trong tệp .env.'
        });
      }
      return res.status(400).json({
        success: false,
        invalidEmail: true,
        message: `Không thể gửi mã OTP tới Gmail "${cleanEmail}" (${smtpErr.message}). Vui lòng kiểm tra và nhập Gmail khác có tồn tại.`
      });
    }

    const pendingRecord = {
      hoTen: hoTen.trim(),
      email: cleanEmail,
      matKhau,
      lop: lop || '10/1',
      truongHoc: truongHoc || 'THPT Chuyên STEM',
      anhTheHocSinh: anhTheHocSinh || '/images/cards/default_student_card.png',
      autoVerifyCard: (autoVerifyCard !== false && autoVerifyCard !== 'false'),
      otpCode,
      expiresAt: Date.now() + 10 * 60 * 1000
    };
    pendingRegistrations.set(cleanEmail, pendingRecord);
    if (req.session) req.session.pendingRegister = pendingRecord;

    return res.json({
      success: true,
      email: cleanEmail,
      emailSent: mailResult.sent,
      devMode: mailResult.devMode,
      demoOtp: mailResult.devMode ? otpCode : undefined,
      message: mailResult.sent
        ? `Mã xác nhận OTP 6 số đã được gửi tới Gmail ${cleanEmail}. Vui lòng kiểm tra hộp thư để nhập mã xác thực!`
        : `Hệ thống đã khởi tạo mã OTP 6 số gửi tới ${cleanEmail} (Chế độ SMTP cục bộ — mã OTP hiển thị trên màn hình xác thực).`
    });
  } catch (err) {
    console.error('Lỗi gửi OTP đăng ký QLTK.01:', err.message);
    return res.status(500).json({ success: false, message: 'Lỗi server khi kiểm tra Gmail & gửi mã OTP: ' + err.message });
  }
});

// POST /api/auth/register/verify-otp - Xác thực OTP 6 số và tạo tài khoản Học sinh (QLTK.01)
router.post('/register/verify-otp', async (req, res) => {
  const { email, otpCode } = req.body;
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanOtp = String(otpCode || '').trim();

  if (!cleanEmail || !cleanOtp) {
    return res.status(400).json({ success: false, message: 'Vui lòng nhập đầy đủ Email và mã OTP 6 số' });
  }

  const pending = pendingRegistrations.get(cleanEmail) || (req.session && req.session.pendingRegister && req.session.pendingRegister.email === cleanEmail ? req.session.pendingRegister : null);
  if (!pending) {
    return res.status(400).json({ success: false, message: 'Không tìm thấy yêu cầu đăng ký cho email này. Vui lòng thực hiện đăng ký lại.' });
  }

  if (Date.now() > pending.expiresAt) {
    pendingRegistrations.delete(cleanEmail);
    return res.status(400).json({ success: false, message: 'Mã OTP đã hết hạn (quá 10 phút). Vui lòng gửi lại mã mới.' });
  }

  if (cleanOtp !== pending.otpCode) {
    return res.status(400).json({ success: false, message: 'Mã OTP 6 số không chính xác. Vui lòng kiểm tra lại.' });
  }

  try {
    const pool = getPool();
    const check = await pool.request()
      .input('email', sql.NVarChar, cleanEmail)
      .query('SELECT MaNguoiDung FROM NguoiDung WHERE LOWER(Email) = @email');

    if (check.recordset.length > 0) {
      pendingRegistrations.delete(cleanEmail);
      return res.status(400).json({ success: false, message: 'Email này đã được đăng ký trong hệ thống.' });
    }

    const userStatus = pending.autoVerifyCard ? 'Đang hoạt động' : 'Chờ duyệt';
    const cardStatus = pending.autoVerifyCard ? 'Đã xác thực' : 'Chờ duyệt thẻ';
    const hashedPassword = await bcrypt.hash(pending.matKhau, 10);
    const studentCode = await generateAccountCode(pool, 'Học sinh');

    const ins = await pool.request()
      .input('hoTen', sql.NVarChar, pending.hoTen)
      .input('email', sql.NVarChar, cleanEmail)
      .input('matKhau', sql.VarChar(255), hashedPassword)
      .input('vaiTro', sql.NVarChar, 'Học sinh')
      .input('lop', sql.NVarChar, pending.lop)
      .input('truongHoc', sql.NVarChar, pending.truongHoc)
      .input('anhThe', sql.VarChar, pending.anhTheHocSinh)
      .input('xacThuc', sql.NVarChar, cardStatus)
      .input('trangThai', sql.NVarChar, userStatus)
      .input('maDinhDanh', sql.VarChar(50), studentCode)
      .query(`
        INSERT INTO NguoiDung (HoTen, Email, MatKhau, VaiTro, Lop, TruongHoc, AnhTheHocSinh, TrangThaiXacThucThe, TrangThai, MaDinhDanhHS)
        OUTPUT INSERTED.MaNguoiDung, INSERTED.HoTen, INSERTED.Email, INSERTED.VaiTro, INSERTED.Lop, INSERTED.MaDinhDanhHS, INSERTED.TrangThai
        VALUES (@hoTen, @email, @matKhau, @vaiTro, @lop, @truongHoc, @anhThe, @xacThuc, @trangThai, @maDinhDanh)
      `);

    const newUserId = ins.recordset[0].MaNguoiDung;
    realtimeBus.broadcast('users_updated', { userId: newUserId, action: 'register' });

    pendingRegistrations.delete(cleanEmail);
    if (req.session) delete req.session.pendingRegister;

    return res.status(201).json({
      success: true,
      autoApproved: pending.autoVerifyCard,
      message: pending.autoVerifyCard
        ? `Xác thực OTP thành công! Tài khoản Lớp ${pending.lop} (${studentCode}) đã được tạo và kích hoạt.`
        : `Xác thực OTP thành công! Hồ sơ (${studentCode}) đã được gửi tới Cô TS. Vũ Thị Trà (GVCN ${pending.lop}) xét duyệt thẻ.`,
      user: ins.recordset[0]
    });
  } catch (err) {
    console.error('Lỗi xác thực OTP đăng ký:', err.message);
    return res.status(500).json({ success: false, message: 'Lỗi server khi tạo tài khoản: ' + err.message });
  }
});

// POST /api/auth/register - Đăng ký & Kích hoạt tài khoản Học sinh kèm xác thực Thẻ học sinh
router.post('/register', async (req, res) => {
  const { hoTen, email, matKhau, vaiTro, lop, truongHoc, anhTheHocSinh, autoVerifyCard } = req.body;

  if (!hoTen || !hoTen.trim() || !email || !email.trim() || !matKhau) {
    return res.status(400).json({ success: false, message: 'Vui lòng điền đầy đủ họ tên, email và mật khẩu' });
  }

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(email.trim())) {
    return res.status(400).json({ success: false, message: 'Địa chỉ email không đúng định dạng' });
  }

  if (typeof matKhau !== 'string' || matKhau.length < 6) {
    return res.status(400).json({ success: false, message: 'Mật khẩu phải có tối thiểu 6 ký tự' });
  }

  // Chặn tự chọn vai trò Admin hoặc Giáo viên khi đăng ký công khai (QLTK.01)
  if (vaiTro && vaiTro !== 'Học sinh' && vaiTro !== 'Student') {
    return res.status(403).json({
      success: false,
      message: 'Không thể tự đăng ký vai trò Admin hoặc Giáo viên. Chỉ Admin mới có quyền cấp vai trò này.'
    });
  }

  try {
    const pool = getPool();
    const check = await pool.request()
      .input('email', sql.NVarChar, email.trim())
      .query('SELECT MaNguoiDung FROM NguoiDung WHERE Email = @email');

    if (check.recordset.length > 0) {
      return res.status(400).json({ success: false, message: 'Email này đã được đăng ký trong hệ thống' });
    }

    const role = 'Học sinh';
    const studentClass = lop || '10/1';
    const schoolName = truongHoc || 'THPT Chuyên STEM';
    const cardImg = anhTheHocSinh || '/images/cards/default_student_card.png';

    const isAutoApproved = (autoVerifyCard !== false && autoVerifyCard !== 'false');
    const userStatus = isAutoApproved ? 'Đang hoạt động' : 'Chờ duyệt';
    const cardStatus = isAutoApproved ? 'Đã xác thực' : 'Chờ duyệt thẻ';

    const hashedPassword = await bcrypt.hash(matKhau, 10);

    const ins = await pool.request()
      .input('hoTen', sql.NVarChar, hoTen.trim())
      .input('email', sql.NVarChar, email.trim())
      .input('matKhau', sql.VarChar(255), hashedPassword)
      .input('vaiTro', sql.NVarChar, role)
      .input('lop', sql.NVarChar, studentClass)
      .input('truongHoc', sql.NVarChar, schoolName)
      .input('anhThe', sql.VarChar, cardImg)
      .input('xacThuc', sql.NVarChar, cardStatus)
      .input('trangThai', sql.NVarChar, userStatus)
      .query(`
        INSERT INTO NguoiDung (HoTen, Email, MatKhau, VaiTro, Lop, TruongHoc, AnhTheHocSinh, TrangThaiXacThucThe, TrangThai)
        OUTPUT INSERTED.MaNguoiDung, INSERTED.HoTen, INSERTED.Email, INSERTED.VaiTro, INSERTED.Lop, INSERTED.TrangThai
        VALUES (@hoTen, @email, @matKhau, @vaiTro, @lop, @truongHoc, @anhThe, @xacThuc, @trangThai)
      `);

    const newUserId = ins.recordset[0].MaNguoiDung;
    const studentCode = await generateAccountCode(pool, 'Học sinh');
    await pool.request()
      .input('id', sql.Int, newUserId)
      .input('code', sql.VarChar, studentCode)
      .query('UPDATE NguoiDung SET MaDinhDanhHS = @code WHERE MaNguoiDung = @id');

    realtimeBus.broadcast('users_updated', { userId: newUserId, action: 'register' });

    if (isAutoApproved) {
      return res.status(201).json({
        success: true,
        autoApproved: true,
        message: 'Đăng ký & Nhận diện Thẻ học sinh thành công! Tài khoản Lớp 10/1 đã được kích hoạt tự động.',
        user: { ...ins.recordset[0], MaDinhDanhHS: studentCode }
      });
    } else {
      return res.status(201).json({
        success: true,
        autoApproved: false,
        message: 'Đăng ký thành công! Thẻ học sinh đã được gửi tới Cô TS. Vũ Thị Trà (GVCN 10/1) và Quản trị viên để xét duyệt.',
        user: { ...ins.recordset[0], MaDinhDanhHS: studentCode }
      });
    }
  } catch (err) {
    console.error('Lỗi đăng ký QLTK.01:', err.message);
    return res.status(500).json({ success: false, message: 'Lỗi server khi đăng ký: ' + err.message });
  }
});

// POST /api/auth/login
router.post('/login', async (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).json({ success: false, message: 'Vui lòng nhập đầy đủ email và mật khẩu' });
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
      return res.status(401).json({ success: false, message: 'Email hoặc mật khẩu không đúng' });
    }

    const user = result.recordset[0];

    // Xác thực mật khẩu: Hỗ trợ bcrypt hash và tự động nâng cấp mật khẩu legacy plaintext
    const isBcrypt = typeof user.MatKhau === 'string' && (user.MatKhau.startsWith('$2a$') || user.MatKhau.startsWith('$2b$'));
    let isPasswordValid = false;

    if (isBcrypt) {
      isPasswordValid = await bcrypt.compare(password, user.MatKhau);
    } else {
      isPasswordValid = (password === user.MatKhau);
      if (isPasswordValid) {
        try {
          const upgradedHash = await bcrypt.hash(password, 10);
          await pool.request()
            .input('id', sql.Int, user.MaNguoiDung)
            .input('newHash', sql.VarChar(255), upgradedHash)
            .query('UPDATE NguoiDung SET MatKhau = @newHash WHERE MaNguoiDung = @id');
        } catch (upgradeErr) {
          console.warn('[Auth] Không thể tự động nâng cấp hash mật khẩu:', upgradeErr.message);
        }
      }
    }

    if (!isPasswordValid) {
      return res.status(401).json({ success: false, message: 'Email hoặc mật khẩu không đúng' });
    }

    // Kiểm tra Khóa mềm (Luồng DF-07: Từ chối đăng nhập HTTP 403 nếu bị khóa hoặc chờ duyệt)
    if (user.TrangThai && user.TrangThai !== 'Đang hoạt động') {
      let msg = `Tài khoản của bạn đã bị khóa bởi Quản trị viên (Trạng thái: ${user.TrangThai}). Vui lòng liên hệ Admin.`;
      if (user.TrangThai === 'Chờ duyệt') {
        msg = `Tài khoản đang chờ duyệt thẻ học sinh từ Giáo viên chủ nhiệm TS. Vũ Thị Trà (Lớp 10/1) hoặc Quản trị viên. Vui lòng quay lại sau!`;
      }
      return res.status(403).json({
        success: false,
        isLocked: true,
        message: msg
      });
    }

    // Lưu session tách biệt theo từng vai trò (hỗ trợ mở đa tab Admin / GV / HS cùng lúc)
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

    return res.json({
      success: true,
      user: {
        MaNguoiDung: user.MaNguoiDung,
        HoTen: user.HoTen,
        VaiTro: user.VaiTro,
        AnhDaiDien: user.AnhDaiDien || null,
        MaDinhDanhHS: user.MaDinhDanhHS || null
      }
    });
  } catch (err) {
    console.error('Lỗi đăng nhập API:', err.message);
    return res.status(500).json({ success: false, message: 'Lỗi server nội bộ' });
  }
});

// ==============================================================================
// 1. MÔ ĐUN QLTK.03: KHÔI PHỤC MẬT KHẨU (FORGOT / RESET PASSWORD)
// ==============================================================================

router.post('/forgot-password', async (req, res) => {
  const { email } = req.body;

  if (!email || !email.trim()) {
    return res.status(400).json({ success: false, message: 'Vui lòng nhập địa chỉ email của bạn' });
  }

  try {
    const pool = getPool();
    const result = await pool.request()
      .input('email', sql.NVarChar, email.trim())
      .query(`
        SELECT MaNguoiDung, HoTen, Email, TrangThai
        FROM NguoiDung
        WHERE Email = @email
      `);

    if (result.recordset.length === 0) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy tài khoản với email này trong hệ thống' });
    }

    const user = result.recordset[0];

    if (user.TrangThai && user.TrangThai !== 'Đang hoạt động') {
      return res.status(403).json({
        success: false,
        message: 'Tài khoản này đang bị khóa bởi Quản trị viên (DF-07). Không thể đặt lại mật khẩu.'
      });
    }

    const otp = Math.floor(100000 + Math.random() * 900000).toString();

    let mailResult = { sent: false, devMode: true };
    try {
      mailResult = await sendOtpEmailIfConfigured(user.Email, user.HoTen, otp, 'reset');
    } catch (smtpErr) {
      const msgLower = String(smtpErr.message || '').toLowerCase();
      if (smtpErr.code === 'EAUTH' || msgLower.includes('username and password') || msgLower.includes('invalid login')) {
        return res.status(500).json({
          success: false,
          message: 'Lỗi xác thực Gmail SMTP (SMTP_USER / SMTP_PASS). Vui lòng kiểm tra lại Mật khẩu ứng dụng 16 ký tự trong tệp .env.'
        });
      }
      return res.status(400).json({
        success: false,
        message: `Không thể gửi mã OTP tới email "${user.Email}" (${smtpErr.message}).`
      });
    }

    req.session.resetOtp = {
      email: user.Email,
      otp: otp,
      expiresAt: Date.now() + 10 * 60 * 1000
    };

    return res.json({
      success: true,
      emailSent: mailResult.sent,
      devMode: mailResult.devMode,
      message: mailResult.sent
        ? `Mã xác nhận OTP 6 số đã được gửi tới Gmail ${user.Email}. Vui lòng kiểm tra hộp thư để nhập mã!`
        : 'Mã xác thực OTP 6 số đã được khởi tạo (Chế độ SMTP cục bộ)!',
      email: user.Email,
      otp: mailResult.devMode ? otp : undefined
    });

  } catch (err) {
    console.error('Lỗi yêu cầu OTP quên mật khẩu:', err.message);
    return res.status(500).json({ success: false, message: 'Lỗi server khi gửi mã OTP' });
  }
});

router.post('/reset-password', async (req, res) => {
  const { email, otp, newPassword } = req.body;

  if (!email || !otp || !newPassword) {
    return res.status(400).json({ success: false, message: 'Vui lòng nhập đầy đủ Email, mã OTP và mật khẩu mới' });
  }

  if (newPassword.length < 6) {
    return res.status(400).json({ success: false, message: 'Mật khẩu mới phải có tối thiểu 6 ký tự' });
  }

  const savedOtp = req.session.resetOtp;

  if (!savedOtp || savedOtp.email.toLowerCase() !== email.trim().toLowerCase() || savedOtp.otp !== otp.trim()) {
    return res.status(400).json({ success: false, message: 'Mã xác thực OTP không chính xác hoặc không khớp với email này' });
  }

  if (Date.now() > savedOtp.expiresAt) {
    delete req.session.resetOtp;
    return res.status(400).json({ success: false, message: 'Mã OTP đã hết thời hạn 10 phút. Vui lòng bấm gửi lại mã mới' });
  }

  try {
    const pool = getPool();
    const hashedNewPassword = await bcrypt.hash(newPassword, 10);
    await pool.request()
      .input('email', sql.NVarChar, email.trim())
      .input('newPassword', sql.VarChar(255), hashedNewPassword)
      .query(`
        UPDATE NguoiDung
        SET MatKhau = @newPassword
        WHERE Email = @email
      `);

    delete req.session.resetOtp;

    return res.json({
      success: true,
      message: 'Đặt lại mật khẩu thành công! Bạn có thể đăng nhập ngay bằng mật khẩu mới.'
    });

  } catch (err) {
    console.error('Lỗi đặt lại mật khẩu:', err.message);
    return res.status(500).json({ success: false, message: 'Lỗi server khi cập nhật mật khẩu mới' });
  }
});

// ==============================================================================
// 2. MÔ ĐUN QTHT.02: CẬP NHẬT HỒ SƠ CÁ NHÂN, TẢI ẢNH ĐẠI DIỆN & ĐỔI MẬT KHẨU
// ==============================================================================

router.post('/profile/avatar', (req, res) => {
  const user = getReqUser(req);

  if (!user) {
    return res.status(401).json({ success: false, message: 'Vui lòng đăng nhập để tải ảnh đại diện' });
  }

  uploadAvatar.single('avatarFile')(req, res, async (uploadErr) => {
    if (uploadErr) {
      return res.status(400).json({ success: false, message: uploadErr.message || 'Lỗi tải tệp ảnh đại diện' });
    }
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'Vui lòng chọn tệp ảnh hợp lệ từ máy tính' });
    }

    const avatarUrl = `/public/uploads/avatars/${req.file.filename}`;
    try {
      const pool = getPool();
      await pool.request()
        .input('id', sql.Int, user.MaNguoiDung)
        .input('anhDaiDien', sql.VarChar(255), avatarUrl)
        .query('UPDATE NguoiDung SET AnhDaiDien = @anhDaiDien WHERE MaNguoiDung = @id');

      if (req.session) {
        if (req.session.user && req.session.user.MaNguoiDung === user.MaNguoiDung) {
          req.session.user.AnhDaiDien = avatarUrl;
        }
        if (req.session.roleUsers && user.VaiTro && req.session.roleUsers[user.VaiTro]) {
          req.session.roleUsers[user.VaiTro].AnhDaiDien = avatarUrl;
        }
      }

      realtimeBus.broadcast('users_updated', { userId: user.MaNguoiDung, action: 'avatar' });

      return res.json({
        success: true,
        avatarUrl,
        message: 'Tải lên và cập nhật ảnh đại diện thành công!'
      });
    } catch (err) {
      console.error('Lỗi lưu ảnh đại diện:', err.message);
      return res.status(500).json({ success: false, message: 'Lỗi server khi lưu ảnh đại diện' });
    }
  });
});

router.post('/profile/student-card', (req, res) => {
  const user = getReqUser(req);

  if (!user) {
    return res.status(401).json({ success: false, message: 'Vui lòng đăng nhập để tải ảnh thẻ học sinh' });
  }

  uploadCard.single('cardFile')(req, res, async (uploadErr) => {
    if (uploadErr) {
      return res.status(400).json({ success: false, message: uploadErr.message || 'Lỗi tải tệp ảnh thẻ học sinh' });
    }
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'Vui lòng chọn tệp ảnh thẻ hợp lệ từ máy tính' });
    }

    const cardUrl = `/public/uploads/cards/${req.file.filename}`;
    const nextCardStatus = 'Chờ duyệt thẻ';
    try {
      const pool = getPool();
      await pool.request()
        .input('id', sql.Int, user.MaNguoiDung)
        .input('anhThe', sql.VarChar(255), cardUrl)
        .input('xacThuc', sql.NVarChar(50), nextCardStatus)
        .query(`
          UPDATE NguoiDung
          SET AnhTheHocSinh = @anhThe,
              TrangThaiXacThucThe = @xacThuc
          WHERE MaNguoiDung = @id
        `);

      if (req.session) {
        if (req.session.user && req.session.user.MaNguoiDung === user.MaNguoiDung) {
          req.session.user.AnhTheHocSinh = cardUrl;
          req.session.user.TrangThaiXacThucThe = nextCardStatus;
        }
        if (req.session.roleUsers && user.VaiTro && req.session.roleUsers[user.VaiTro]) {
          req.session.roleUsers[user.VaiTro].AnhTheHocSinh = cardUrl;
          req.session.roleUsers[user.VaiTro].TrangThaiXacThucThe = nextCardStatus;
        }
      }

      realtimeBus.broadcast('users_updated', { userId: user.MaNguoiDung, action: 'student-card' });

      return res.json({
        success: true,
        cardUrl,
        trangThaiXacThucThe: nextCardStatus,
        message: 'Đã tải lên ảnh thẻ học sinh! Hồ sơ đã được gửi tới Giáo viên chủ nhiệm để xem và xác thực vào lớp.'
      });
    } catch (err) {
      console.error('Lỗi lưu ảnh thẻ học sinh:', err.message);
      return res.status(500).json({ success: false, message: 'Lỗi server khi lưu ảnh thẻ học sinh' });
    }
  });
});

router.post('/profile', async (req, res) => {
  const user = getReqUser(req);

  if (!user) {
    return res.status(401).json({ success: false, message: 'Vui lòng đăng nhập để thực hiện thao tác này' });
  }

  const { hoTen, email, soDienThoai, anhDaiDien, anhTheHocSinh, matKhauHienTai, matKhauMoi } = req.body;
  const userId = user.MaNguoiDung;

  if (email && user.Email && email.trim().toLowerCase() !== user.Email.trim().toLowerCase()) {
    return res.status(403).json({ success: false, message: 'Không được phép tự thay đổi Email tài khoản.' });
  }

  if (!hoTen || !hoTen.trim()) {
    return res.status(400).json({ success: false, message: 'Họ tên không được để trống' });
  }

  try {
    const pool = getPool();

    if (matKhauMoi && matKhauMoi.trim().length > 0) {
      if (!matKhauHienTai) {
        return res.status(400).json({ success: false, message: 'Vui lòng nhập mật khẩu hiện tại để xác thực đổi mật khẩu' });
      }
      if (matKhauMoi.length < 6) {
        return res.status(400).json({ success: false, message: 'Mật khẩu mới phải có tối thiểu 6 ký tự' });
      }

      const checkPass = await pool.request()
        .input('id', sql.Int, userId)
        .query('SELECT MatKhau FROM NguoiDung WHERE MaNguoiDung = @id');

      if (checkPass.recordset.length === 0) {
        return res.status(404).json({ success: false, message: 'Không tìm thấy người dùng' });
      }

      const currentStoredPass = checkPass.recordset[0].MatKhau;
      const isCurrentBcrypt = typeof currentStoredPass === 'string' && (currentStoredPass.startsWith('$2a$') || currentStoredPass.startsWith('$2b$'));
      const isCurrentValid = isCurrentBcrypt
        ? await bcrypt.compare(matKhauHienTai, currentStoredPass)
        : (matKhauHienTai === currentStoredPass);

      if (!isCurrentValid) {
        return res.status(400).json({ success: false, message: 'Mật khẩu hiện tại không chính xác' });
      }

      const hashedNewPassword = await bcrypt.hash(matKhauMoi, 10);

      await pool.request()
        .input('id', sql.Int, userId)
        .input('hoTen', sql.NVarChar, hoTen.trim())
        .input('soDienThoai', sql.VarChar, soDienThoai ? soDienThoai.trim() : null)
        .input('anhDaiDien', sql.VarChar, anhDaiDien ? anhDaiDien.trim() : null)
        .input('matKhauMoi', sql.VarChar(255), hashedNewPassword)
        .query(`
          UPDATE NguoiDung
          SET HoTen = @hoTen,
              SoDienThoai = @soDienThoai,
              AnhDaiDien = @anhDaiDien,
              MatKhau = @matKhauMoi
          WHERE MaNguoiDung = @id
        `);
    } else {
      await pool.request()
        .input('id', sql.Int, userId)
        .input('hoTen', sql.NVarChar, hoTen.trim())
        .input('soDienThoai', sql.VarChar, soDienThoai ? soDienThoai.trim() : null)
        .input('anhDaiDien', sql.VarChar, anhDaiDien ? anhDaiDien.trim() : null)
        .query(`
          UPDATE NguoiDung
          SET HoTen = @hoTen,
              SoDienThoai = @soDienThoai,
              AnhDaiDien = @anhDaiDien
          WHERE MaNguoiDung = @id
        `);
    }

    let updatedCardUrl = undefined;
    let updatedCardStatus = undefined;
    if (user.VaiTro === 'Học sinh' && typeof anhTheHocSinh === 'string' && anhTheHocSinh.trim().length > 0) {
      const cleanCardUrl = anhTheHocSinh.trim();
      const curCardRes = await pool.request()
        .input('id', sql.Int, userId)
        .query('SELECT AnhTheHocSinh, TrangThaiXacThucThe FROM NguoiDung WHERE MaNguoiDung = @id');
      const curRow = curCardRes.recordset[0];
      if (!curRow || (curRow.AnhTheHocSinh || '').trim() !== cleanCardUrl) {
        updatedCardUrl = cleanCardUrl;
        updatedCardStatus = 'Chờ duyệt thẻ';
        await pool.request()
          .input('id', sql.Int, userId)
          .input('anhThe', sql.VarChar(255), cleanCardUrl)
          .input('xacThuc', sql.NVarChar(50), updatedCardStatus)
          .query(`
            UPDATE NguoiDung
            SET AnhTheHocSinh = @anhThe,
                TrangThaiXacThucThe = @xacThuc
            WHERE MaNguoiDung = @id
          `);
      }
    }

    if (req.session) {
      if (req.session.user && req.session.user.MaNguoiDung === userId) {
        req.session.user.HoTen = hoTen.trim();
        req.session.user.SoDienThoai = soDienThoai ? soDienThoai.trim() : null;
        req.session.user.AnhDaiDien = anhDaiDien ? anhDaiDien.trim() : null;
        if (updatedCardUrl !== undefined) {
          req.session.user.AnhTheHocSinh = updatedCardUrl;
          req.session.user.TrangThaiXacThucThe = updatedCardStatus;
        }
      }
      if (req.session.roleUsers && user.VaiTro && req.session.roleUsers[user.VaiTro]) {
        req.session.roleUsers[user.VaiTro].HoTen = hoTen.trim();
        req.session.roleUsers[user.VaiTro].SoDienThoai = soDienThoai ? soDienThoai.trim() : null;
        req.session.roleUsers[user.VaiTro].AnhDaiDien = anhDaiDien ? anhDaiDien.trim() : null;
        if (updatedCardUrl !== undefined) {
          req.session.roleUsers[user.VaiTro].AnhTheHocSinh = updatedCardUrl;
          req.session.roleUsers[user.VaiTro].TrangThaiXacThucThe = updatedCardStatus;
        }
      }
    }

    return res.json({
      success: true,
      message: 'Cập nhật hồ sơ cá nhân thành công!',
      user: {
        MaNguoiDung: userId,
        HoTen: hoTen.trim(),
        VaiTro: user.VaiTro,
        SoDienThoai: soDienThoai ? soDienThoai.trim() : null,
        AnhDaiDien: anhDaiDien ? anhDaiDien.trim() : null,
        AnhTheHocSinh: updatedCardUrl,
        TrangThaiXacThucThe: updatedCardStatus
      }
    });

  } catch (err) {
    console.error('Lỗi cập nhật hồ sơ cá nhân:', err.message);
    return res.status(500).json({ success: false, message: 'Lỗi server khi cập nhật hồ sơ: ' + err.message });
  }
});

module.exports = router;
