const express = require('express');
const router = express.Router();
const { getPool, sql } = require('../config/db');
const { isLoggedIn } = require('../middleware/authMiddleware');
const realtimeBus = require('../services/realtimeBus');

let binhChonTableReady = false;
async function ensureBinhChonTable(pool) {
  if (binhChonTableReady) return;
  await pool.request().query(`
    IF OBJECT_ID('dbo.BinhChon', 'U') IS NULL
    BEGIN
      CREATE TABLE BinhChon (
        MaBinhChon INT IDENTITY(1,1) PRIMARY KEY,
        MaNoiDung INT NOT NULL FOREIGN KEY REFERENCES NoiDungCongDong(MaNoiDung) ON DELETE CASCADE,
        MaNguoiDung INT NOT NULL FOREIGN KEY REFERENCES NguoiDung(MaNguoiDung),
        ThoiDiemVote DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT UQ_BinhChon_NoiDung_User UNIQUE (MaNoiDung, MaNguoiDung)
      );
    END
  `);
  binhChonTableReady = true;
}

// Danh sách từ khóa cấm / vi phạm quy chuẩn cộng đồng STEM Robotic Edu (TTCĐ.02)
const PROHIBITED_KEYWORDS = [
  'cheat', 'hack điểm', 'lộ đề', 'mua điểm', 'bán điểm',
  'đm', 'đcm', 'vcl', 'clgt', 'đụ', 'đéo', 'địt', 'chó chết',
  'lừa đảo', 'đồi trụy', 'phản động'
];

function containsProhibitedKeywords(text) {
  if (!text) return false;
  const lower = text.toLowerCase();
  return PROHIBITED_KEYWORDS.some(kw => lower.includes(kw));
}

// Helper lấy MaNguoiDung từ activeUser (theo tab), session hoặc header (dev)
function getUserId(req) {
  if (req.activeUser && req.activeUser.MaNguoiDung) {
    return parseInt(req.activeUser.MaNguoiDung, 10);
  }
  if (req.session && req.session.user) {
    return parseInt(req.session.user.MaNguoiDung, 10);
  }
  if (process.env.NODE_ENV !== 'production' && req.headers['x-user-id']) {
    return parseInt(req.headers['x-user-id'], 10);
  }
  return null;
}

// 1. GET /api/community/posts hoặc /api/thaoluan - Danh sách bài viết & Thảo luận (Sắp xếp giảm dần theo lượt thích)
const getPostsHandler = async (req, res) => {
  try {
    const pool = getPool();
    const userId = getUserId(req);
    let votedSet = new Set();
    if (userId) {
      await ensureBinhChonTable(pool);
      const voteRes = await pool.request()
        .input('uid', sql.Int, userId)
        .query('SELECT MaNoiDung FROM BinhChon WHERE MaNguoiDung = @uid');
      votedSet = new Set(voteRes.recordset.map(r => r.MaNoiDung));
    }

    const result = await pool.request().query(`
      SELECT 
        ndc.MaNoiDung, ndc.MaNoiDung AS MaThaoLuan, ndc.MaNguoiDung, ndc.MaDuAn, ndc.MaBaiNop,
        ndc.TieuDe, ndc.NoiDung, ndc.LoaiNoiDung, 
        (CASE WHEN ISNULL(ndc.LuotThich, 0) >= ISNULL(ndc.SoLuotBinhChon, 0) THEN ISNULL(ndc.LuotThich, 0) ELSE ISNULL(ndc.SoLuotBinhChon, 0) END) AS LuotThich,
        (CASE WHEN ISNULL(ndc.LuotThich, 0) >= ISNULL(ndc.SoLuotBinhChon, 0) THEN ISNULL(ndc.LuotThich, 0) ELSE ISNULL(ndc.SoLuotBinhChon, 0) END) AS SoLuotBinhChon,
        ndc.TrangThai, 
        ndc.NgayDang, ndc.NgayDang AS NgayTao,
        nd.HoTen AS TenTacGia, nd.VaiTro AS VaiTroTacGia, nd.Email AS EmailTacGia,
        da.TenDuAn,
        bn.VideoVanHanh,
        (SELECT COUNT(*) FROM BinhLuanThaoLuan bl WHERE bl.MaThaoLuan = ndc.MaNoiDung) AS SoBinhLuan
      FROM NoiDungCongDong ndc
      JOIN NguoiDung nd ON ndc.MaNguoiDung = nd.MaNguoiDung
      LEFT JOIN DuAnBaiTap da ON ndc.MaDuAn = da.MaDuAn
      LEFT JOIN BaiNop bn ON ndc.MaBaiNop = bn.MaBaiNop
      WHERE ndc.TrangThai IN (N'Đã duyệt', N'Đã giải quyết')
      ORDER BY (CASE WHEN ISNULL(ndc.LuotThich, 0) >= ISNULL(ndc.SoLuotBinhChon, 0) THEN ISNULL(ndc.LuotThich, 0) ELSE ISNULL(ndc.SoLuotBinhChon, 0) END) DESC, ndc.NgayDang DESC, ndc.MaNoiDung DESC
    `);

    // Thực thi luồng DF-03: Tự động gắn cờ Top Trending cho các chủ đề có lượt thích/bình chọn cao
    const posts = result.recordset.map((p) => {
      const likes = Math.max(parseInt(p.LuotThich, 10) || 0, parseInt(p.SoLuotBinhChon, 10) || 0);
      const isTopTrending = (likes >= 20);
      return {
        ...p,
        VaiTro: p.VaiTroTacGia || 'Học sinh',
        NgayTao: p.NgayDang || p.NgayTao,
        LuotThich: likes,
        SoLuotBinhChon: likes,
        DaBinhChon: votedSet.has(p.MaNoiDung),
        LaTacGia: userId ? (parseInt(p.MaNguoiDung, 10) === userId) : false,
        isTopTrending
      };
    });

    return res.json({
      success: true,
      posts
    });
  } catch (err) {
    console.error('Lỗi lấy bài viết cộng đồng:', err.message);
    return res.status(500).json({ success: false, message: 'Lỗi server khi lấy bài viết cộng đồng' });
  }
};
router.get('/posts', getPostsHandler);
router.get('/', getPostsHandler);

// 2. POST /api/community/posts hoặc /api/thaoluan - Đăng bài viết / Thảo luận mới (TTCĐ.01)
const createPostHandler = async (req, res) => {
  const { tieuDe, noiDung, loaiNoiDung, maDuAn } = req.body;
  const userId = getUserId(req);

  if (!tieuDe || !noiDung) {
    return res.status(400).json({ success: false, message: 'Vui lòng nhập đầy đủ tiêu đề và nội dung' });
  }

  // Lọc từ khóa vi phạm quy chuẩn cộng đồng (TTCĐ.02)
  if (containsProhibitedKeywords(tieuDe) || containsProhibitedKeywords(noiDung)) {
    return res.status(400).json({
      success: false,
      message: 'Nội dung chứa từ khóa vi phạm quy chuẩn cộng đồng STEM Robotic Edu (TTCĐ.02). Vui lòng điều chỉnh lại.'
    });
  }

  const loai = loaiNoiDung || 'Thảo luận';
  const duAnId = maDuAn ? parseInt(maDuAn, 10) : null;

  try {
    const pool = getPool();
    const result = await pool.request()
      .input('uid', sql.Int, userId)
      .input('daId', sql.Int, duAnId)
      .input('tieuDe', sql.NVarChar, tieuDe)
      .input('noiDung', sql.NVarChar, noiDung)
      .input('loai', sql.NVarChar, loai)
      .query(`
        INSERT INTO NoiDungCongDong (MaNguoiDung, MaDuAn, TieuDe, NoiDung, LoaiNoiDung, SoLuotBinhChon, LuotThich, TrangThai)
        OUTPUT INSERTED.MaNoiDung, INSERTED.NgayDang
        VALUES (@uid, @daId, @tieuDe, @noiDung, @loai, 1, 1, N'Đã duyệt')
      `);

    realtimeBus.broadcast('community_updated', { postId: result.recordset[0].MaNoiDung, action: 'create' });

    return res.json({
      success: true,
      message: 'Đăng chủ đề thảo luận thành công!',
      postId: result.recordset[0].MaNoiDung,
      MaThaoLuan: result.recordset[0].MaNoiDung,
      post: result.recordset[0]
    });
  } catch (err) {
    console.error('Lỗi đăng bài cộng đồng:', err.message);
    return res.status(500).json({ success: false, message: 'Lỗi server khi đăng bài' });
  }
};
router.post('/posts', isLoggedIn, createPostHandler);
router.post('/', isLoggedIn, createPostHandler);

// 3. POST /api/thaoluan/:id/like hoặc /api/community/posts/:id/vote - Bình chọn/Thích bài viết (chống trùng lặp TTCD.02)
const likePostHandler = async (req, res) => {
  const postId = parseInt(req.params.id, 10);
  const userId = getUserId(req);

  if (isNaN(postId)) {
    return res.status(400).json({ success: false, message: 'Mã bài viết không hợp lệ' });
  }
  if (!userId) {
    return res.status(401).json({ success: false, message: 'Vui lòng đăng nhập để bình chọn' });
  }

  try {
    const pool = getPool();
    await ensureBinhChonTable(pool);

    const checkPost = await pool.request()
      .input('id', sql.Int, postId)
      .query('SELECT MaNoiDung, MaNguoiDung FROM NoiDungCongDong WHERE MaNoiDung = @id');
    if (checkPost.recordset.length === 0) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy bài viết' });
    }

    // Chống tự bình chọn bài viết/dự án của chính mình (TTCĐ.02)
    if (parseInt(checkPost.recordset[0].MaNguoiDung, 10) === parseInt(userId, 10)) {
      return res.status(403).json({
        success: false,
        selfVoteBlocked: true,
        message: 'Bạn không thể tự bình chọn cho chính bài viết/dự án của mình (TTCĐ.02).'
      });
    }

    const dupCheck = await pool.request()
      .input('maNoiDung', sql.Int, postId)
      .input('maNguoiDung', sql.Int, userId)
      .query('SELECT MaBinhChon FROM BinhChon WHERE MaNoiDung = @maNoiDung AND MaNguoiDung = @maNguoiDung');

    if (dupCheck.recordset.length > 0) {
      // Đã bình chọn trước đó -> Bấm lại để Bỏ bình chọn (Toggle Unvote)
      await pool.request()
        .input('maNoiDung', sql.Int, postId)
        .input('maNguoiDung', sql.Int, userId)
        .query('DELETE FROM BinhChon WHERE MaNoiDung = @maNoiDung AND MaNguoiDung = @maNguoiDung');

      const unvoteRes = await pool.request()
        .input('id', sql.Int, postId)
        .query(`
          UPDATE NoiDungCongDong
          SET LuotThich = CASE WHEN ISNULL(LuotThich, 0) > 0 THEN ISNULL(LuotThich, 0) - 1 ELSE (CASE WHEN ISNULL(SoLuotBinhChon, 0) > 0 THEN ISNULL(SoLuotBinhChon, 0) - 1 ELSE 0 END) END,
              SoLuotBinhChon = CASE WHEN ISNULL(SoLuotBinhChon, 0) > 0 THEN ISNULL(SoLuotBinhChon, 0) - 1 ELSE (CASE WHEN ISNULL(LuotThich, 0) > 0 THEN ISNULL(LuotThich, 0) - 1 ELSE 0 END) END
          OUTPUT INSERTED.LuotThich, INSERTED.SoLuotBinhChon
          WHERE MaNoiDung = @id
        `);

      const updatedLikes = unvoteRes.recordset[0].LuotThich;
      realtimeBus.broadcast('community_updated', { postId, likes: updatedLikes, action: 'unvote' });
      return res.json({
        success: true,
        voted: false,
        unvoted: true,
        message: 'Đã bỏ bình chọn bài viết!',
        likes: updatedLikes,
        votes: updatedLikes,
        isTopTrending: updatedLikes >= 20
      });
    }

    await pool.request()
      .input('maNoiDung', sql.Int, postId)
      .input('maNguoiDung', sql.Int, userId)
      .query('INSERT INTO BinhChon (MaNoiDung, MaNguoiDung) VALUES (@maNoiDung, @maNguoiDung)');

    const result = await pool.request()
      .input('id', sql.Int, postId)
      .query(`
        UPDATE NoiDungCongDong
        SET LuotThich = (CASE WHEN ISNULL(LuotThich, 0) >= ISNULL(SoLuotBinhChon, 0) THEN ISNULL(LuotThich, 0) ELSE ISNULL(SoLuotBinhChon, 0) END) + 1,
            SoLuotBinhChon = (CASE WHEN ISNULL(LuotThich, 0) >= ISNULL(SoLuotBinhChon, 0) THEN ISNULL(LuotThich, 0) ELSE ISNULL(SoLuotBinhChon, 0) END) + 1
        OUTPUT INSERTED.LuotThich, INSERTED.SoLuotBinhChon
        WHERE MaNoiDung = @id
      `);

    const newLikes = result.recordset[0].LuotThich;
    realtimeBus.broadcast('community_updated', { postId, likes: newLikes, action: 'vote' });
    return res.json({
      success: true,
      voted: true,
      unvoted: false,
      message: 'Bình chọn thành công! Cảm ơn đóng góp của bạn.',
      likes: newLikes,
      votes: newLikes,
      isTopTrending: newLikes >= 20
    });
  } catch (err) {
    if (err.number === 2627 || err.number === 2601) {
      return res.status(409).json({
        success: false,
        alreadyVoted: true,
        message: 'Bạn đã bình chọn cho nội dung này rồi! Mỗi tài khoản chỉ được bình chọn 1 lần (TTCD.02).'
      });
    }
    console.error('Lỗi like/vote bài viết:', err.message);
    return res.status(500).json({ success: false, message: 'Lỗi server khi bình chọn bài viết' });
  }
};
router.post('/posts/:id/like', isLoggedIn, likePostHandler);
router.post('/:id/like', isLoggedIn, likePostHandler);
router.post('/posts/:id/vote', isLoggedIn, likePostHandler);
router.post('/:id/vote', isLoggedIn, likePostHandler);

// 3.1. POST /api/thaoluan/:id/comment hoặc /api/community/posts/:id/comment - Thêm bình luận
const commentPostHandler = async (req, res) => {
  const postId = parseInt(req.params.id, 10);
  const { noiDung } = req.body;
  const userId = getUserId(req);

  if (isNaN(postId)) {
    return res.status(400).json({ success: false, message: 'Mã bài viết không hợp lệ' });
  }
  if (!noiDung || !noiDung.trim()) {
    return res.status(400).json({ success: false, message: 'Vui lòng nhập nội dung bình luận' });
  }

  // Lọc từ khóa vi phạm quy chuẩn cộng đồng (TTCĐ.02)
  if (containsProhibitedKeywords(noiDung)) {
    return res.status(400).json({
      success: false,
      message: 'Nội dung bình luận chứa từ khóa vi phạm quy chuẩn cộng đồng STEM Robotic Edu (TTCĐ.02). Vui lòng điều chỉnh lại.'
    });
  }

  try {
    const pool = getPool();
    const result = await pool.request()
      .input('maThaoLuan', sql.Int, postId)
      .input('uid', sql.Int, userId)
      .input('noiDung', sql.NVarChar, noiDung.trim())
      .query(`
        INSERT INTO BinhLuanThaoLuan (MaThaoLuan, MaNguoiDung, NoiDung, NgayTao)
        OUTPUT INSERTED.MaBinhLuan, INSERTED.NgayTao
        VALUES (@maThaoLuan, @uid, @noiDung, CURRENT_TIMESTAMP)
      `);

    const newId = result.recordset[0].MaBinhLuan;
    const userRes = await pool.request()
      .input('uid', sql.Int, userId)
      .query(`SELECT HoTen, VaiTro, Lop, Email FROM NguoiDung WHERE MaNguoiDung = @uid`);

    const author = userRes.recordset[0] || { HoTen: 'Học sinh', VaiTro: 'Học sinh', Lop: '10/1' };
    realtimeBus.broadcast('community_updated', { postId, commentId: newId, action: 'comment' });

    return res.json({
      success: true,
      message: 'Gửi bình luận thành công!',
      comment: {
        MaBinhLuan: newId,
        MaThaoLuan: postId,
        MaNguoiDung: userId,
        NoiDung: noiDung.trim(),
        NgayTao: result.recordset[0].NgayTao,
        TenNguoiBinhLuan: author.HoTen,
        VaiTro: author.VaiTro,
        Lop: author.Lop || '10/1'
      }
    });
  } catch (err) {
    console.error('Lỗi bình luận:', err.message);
    return res.status(500).json({ success: false, message: 'Lỗi server khi đăng bình luận' });
  }
};
router.post('/posts/:id/comment', isLoggedIn, commentPostHandler);
router.post('/:id/comment', isLoggedIn, commentPostHandler);

// 3.3. POST /api/thaoluan/:id/resolve hoặc /api/community/posts/:id/resolve - Gắn nhãn "Đã giải quyết" (TTCĐ.02)
const resolvePostHandler = async (req, res) => {
  const postId = parseInt(req.params.id, 10);
  const userId = getUserId(req);

  if (isNaN(postId)) {
    return res.status(400).json({ success: false, message: 'Mã bài viết không hợp lệ' });
  }

  try {
    const pool = getPool();
    const postRes = await pool.request()
      .input('id', sql.Int, postId)
      .query(`SELECT MaNoiDung, MaNguoiDung, TrangThai FROM NoiDungCongDong WHERE MaNoiDung = @id`);

    if (postRes.recordset.length === 0) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy bài viết' });
    }

    const post = postRes.recordset[0];
    const userRes = await pool.request()
      .input('uid', sql.Int, userId)
      .query(`SELECT VaiTro FROM NguoiDung WHERE MaNguoiDung = @uid`);

    const user = userRes.recordset[0];
    const isOwner = (parseInt(post.MaNguoiDung, 10) === parseInt(userId, 10));
    const isStaff = user && (user.VaiTro === 'Giáo viên' || user.VaiTro === 'Admin');

    if (!isOwner && !isStaff) {
      return res.status(403).json({ success: false, message: 'Chỉ tác giả hoặc giáo viên/admin mới có quyền gắn nhãn Đã giải quyết.' });
    }

    await pool.request()
      .input('id', sql.Int, postId)
      .query(`UPDATE NoiDungCongDong SET TrangThai = N'Đã giải quyết' WHERE MaNoiDung = @id`);

    realtimeBus.broadcast('community_updated', { postId, action: 'resolve' });

    return res.json({
      success: true,
      message: '✅ Đã gắn nhãn Đã giải quyết cho chủ đề thảo luận (TTCĐ.02)!',
      postId,
      trangThai: 'Đã giải quyết'
    });
  } catch (err) {
    console.error('Lỗi resolve bài viết:', err.message);
    return res.status(500).json({ success: false, message: 'Lỗi server khi gắn nhãn giải quyết' });
  }
};
router.post('/posts/:id/resolve', isLoggedIn, resolvePostHandler);
router.post('/:id/resolve', isLoggedIn, resolvePostHandler);

// 3.2. GET /api/thaoluan/:id/comments hoặc /api/community/posts/:id/comments - Lấy danh sách bình luận
const getCommentsHandler = async (req, res) => {
  const postId = parseInt(req.params.id, 10);
  if (isNaN(postId)) {
    return res.status(400).json({ success: false, message: 'Mã bài viết không hợp lệ' });
  }
  try {
    const pool = getPool();
    const result = await pool.request()
      .input('id', sql.Int, postId)
      .query(`
        SELECT 
          bl.MaBinhLuan, bl.MaThaoLuan, bl.MaNguoiDung, bl.NoiDung, bl.NgayTao,
          nd.HoTen AS TenNguoiBinhLuan, nd.VaiTro, nd.Lop, nd.Email
        FROM BinhLuanThaoLuan bl
        JOIN NguoiDung nd ON bl.MaNguoiDung = nd.MaNguoiDung
        WHERE bl.MaThaoLuan = @id
        ORDER BY bl.NgayTao ASC, bl.MaBinhLuan ASC
      `);

    return res.json({
      success: true,
      comments: result.recordset
    });
  } catch (err) {
    console.error('Lỗi lấy danh sách bình luận:', err.message);
    return res.status(500).json({ success: false, message: 'Lỗi server khi lấy bình luận' });
  }
};
router.get('/posts/:id/comments', getCommentsHandler);
router.get('/:id/comments', getCommentsHandler);

// Helper chuẩn hóa YouTube Video ID
function extractYoutubeId(url) {
  if (!url) return '';
  const match = url.match(/(?:youtu\.be\/|(?:youtube\.com|youtube-nocookie\.com)\/(?:watch\?.*v=|embed\/|v\/|shorts\/))([a-zA-Z0-9_-]{11})/i);
  return (match && match[1]) ? match[1] : '';
}

// 4. GET /api/community/wall-of-fame - Bảng vinh danh dự án xuất sắc (TTCĐ.02 - sắp xếp giảm dần theo lượt thích)
router.get('/wall-of-fame', async (req, res) => {
  try {
    const pool = getPool();
    const userId = getUserId(req);
    let votedSet = new Set();
    if (userId) {
      await ensureBinhChonTable(pool);
      const voteRes = await pool.request()
        .input('uid', sql.Int, userId)
        .query('SELECT MaNoiDung FROM BinhChon WHERE MaNguoiDung = @uid');
      votedSet = new Set(voteRes.recordset.map(r => r.MaNoiDung));
    }

    const result = await pool.request().query(`
      WITH RankedFame AS (
        SELECT 
          bn.MaBaiNop, bn.VideoVanHanh, bn.ThoiGianNop,
          nd.MaNguoiDung, nd.HoTen AS TenHocSinh, nd.Email, nd.Lop, nd.TruongHoc, nd.MaDinhDanhHS,
          da.TenDuAn, da.CapDo,
          kq.TongDiem, kq.DiemCode, kq.KetQuaVideo, kq.NhanXet,
          (
            SELECT TOP 1 ndc.MaNoiDung 
            FROM NoiDungCongDong ndc 
            WHERE ndc.MaBaiNop = bn.MaBaiNop 
            ORDER BY ndc.SoLuotBinhChon DESC
          ) AS MaNoiDung,
          (
            SELECT TOP 1 (CASE WHEN ISNULL(ndc.LuotThich, 0) >= ISNULL(ndc.SoLuotBinhChon, 0) THEN ISNULL(ndc.LuotThich, 0) ELSE ISNULL(ndc.SoLuotBinhChon, 0) END)
            FROM NoiDungCongDong ndc 
            WHERE ndc.MaBaiNop = bn.MaBaiNop 
            ORDER BY ndc.SoLuotBinhChon DESC
          ) AS SoLuotBinhChon,
          (
            SELECT TOP 1 ndc.NoiDung 
            FROM NoiDungCongDong ndc 
            WHERE ndc.MaBaiNop = bn.MaBaiNop 
            ORDER BY ndc.SoLuotBinhChon DESC
          ) AS LoiGioiThieu,
          (
            SELECT COUNT(DISTINCT b2.MaDuAn)
            FROM BaiNop b2
            JOIN KetQuaDiem k2 ON b2.MaBaiNop = k2.MaBaiNop
            WHERE b2.MaNguoiDung = nd.MaNguoiDung
              AND (b2.TrangThai IN (N'Đã duyệt', N'Đã chốt điểm') OR k2.TongDiem >= 10.0 OR k2.KetQuaVideo = N'Đạt')
          ) AS SoDuAnHoanThanh,
          (
            SELECT COUNT(*) FROM DuAnBaiTap WHERE TrangThai != N'Đã đóng'
          ) AS TongSoDuAn,
          ROW_NUMBER() OVER (PARTITION BY bn.MaNguoiDung ORDER BY kq.TongDiem DESC, bn.MaBaiNop DESC) AS rn
        FROM BaiNop bn
        JOIN NguoiDung nd ON bn.MaNguoiDung = nd.MaNguoiDung
        JOIN DuAnBaiTap da ON bn.MaDuAn = da.MaDuAn
        JOIN KetQuaDiem kq ON bn.MaBaiNop = kq.MaBaiNop
        WHERE nd.VaiTro = N'Học sinh' 
          AND nd.TrangThai = N'Đang hoạt động'
          AND kq.TongDiem IS NOT NULL 
          AND (kq.KetQuaVideo = N'Đạt' OR kq.TongDiem >= ISNULL(da.DiemDatToiThieu, 8.0))
      )
      SELECT TOP 6 * FROM RankedFame WHERE rn = 1
      ORDER BY ISNULL(SoLuotBinhChon, 0) DESC, TongDiem DESC, DiemCode DESC, MaBaiNop DESC
    `);

    const wallOfFame = result.recordset.map((item) => {
      const soDuAnHoanThanh = item.SoDuAnHoanThanh || 1;
      const tongSoDuAn = item.TongSoDuAn || 5;
      const tienTrinhPhanTram = Math.min(100, Math.round((soDuAnHoanThanh / Math.max(1, tongSoDuAn)) * 100));
      const soDuAnDat = `${soDuAnHoanThanh}/${tongSoDuAn} Dự án`;

      const diem = parseFloat(item.TongDiem) || 0;
      let danhHieu = 'Thành Viên Tích Cực';
      if (diem >= 10.0 && soDuAnHoanThanh >= 2) {
        danhHieu = 'Bậc Thầy Robotics';
      } else if (diem >= 9.0) {
        danhHieu = 'Kỹ Sư Trẻ Tài Năng';
      } else if (diem >= 8.0) {
        danhHieu = 'Lập Trình Viên Khởi Sắc';
      }

      const likes = parseInt(item.SoLuotBinhChon, 10) || 0;
      const ytId = extractYoutubeId(item.VideoVanHanh) || 'fJWR7dBuc18';
      return {
        ...item,
        LuotThich: likes,
        SoLuotBinhChon: likes,
        DaBinhChon: item.MaNoiDung ? votedSet.has(item.MaNoiDung) : false,
        LaTacGia: userId ? (parseInt(item.MaNguoiDung, 10) === userId) : false,
        Lop: item.Lop || '10/1',
        TruongHoc: item.TruongHoc || 'THPT Chuyên STEM',
        DanhHieu: danhHieu,
        TienTrinhPhanTram: tienTrinhPhanTram,
        SoDuAnDat: soDuAnDat,
        VideoId: ytId,
        EmbedUrl: `https://www.youtube.com/embed/${ytId}?rel=0`,
        DirectUrl: `https://www.youtube.com/watch?v=${ytId}`
      };
    });

    return res.json({
      success: true,
      wallOfFame
    });
  } catch (err) {
    console.error('Lỗi lấy Wall of Fame:', err.message);
    return res.status(500).json({ success: false, message: 'Lỗi server khi tải Bảng vinh danh' });
  }
});

module.exports = router;
