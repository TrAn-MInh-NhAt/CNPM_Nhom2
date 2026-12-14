/**
 * migrate_df02_progression.js
 * Thiết lập chuỗi mở khóa thử thách tăng dần mức độ (DF-02) trên bảng DuAnBaiTap:
 *   #1 (Cơ bản: Blink SOS) -> NULL (Mở mặc định)
 *   #2 (Cơ bản: Siêu âm HC-SR04) -> Tiên quyết #1
 *   #4 (Trung bình: Robot tránh vật cản) -> Tiên quyết #2
 *   #5 (Nâng cao: Xe Robot tự hành tránh vật cản) -> Tiên quyết #4
 *   #3 (Chuyên sâu: Xe tự hành 2 bánh cân bằng & AI) -> Tiên quyết #5
 */

'use strict';

require('dotenv').config({ path: require('path').resolve(__dirname, '../../.env') });
const { connectDB, getPool, sql } = require('../config/db');

async function migrateDF02Progression() {
  await connectDB();
  const pool = getPool();

  const chain = [
    { id: 1, prereqId: null },
    { id: 2, prereqId: 1 },
    { id: 4, prereqId: 2 },
    { id: 5, prereqId: 4 },
    { id: 3, prereqId: 5 }
  ];

  for (const step of chain) {
    await pool.request()
      .input('id', sql.Int, step.id)
      .input('prereqId', sql.Int, step.prereqId)
      .query(`
        UPDATE DuAnBaiTap
        SET MaDuAnTienQuyet = @prereqId
        WHERE MaDuAn = @id
      `);
  }

  const verify = await pool.request().query(`
    SELECT da.MaDuAn, da.TenDuAn, da.CapDo, da.MaDuAnTienQuyet, tq.TenDuAn AS TenDuAnTienQuyet
    FROM DuAnBaiTap da
    LEFT JOIN DuAnBaiTap tq ON da.MaDuAnTienQuyet = tq.MaDuAn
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

  console.log('✅ Đã thiết lập chuỗi mở khóa thử thách nâng cao tự động (DF-02):');
  console.table(verify.recordset);
  process.exit(0);
}

migrateDF02Progression().catch((err) => {
  console.error('❌ Lỗi migrate_df02_progression:', err);
  process.exit(1);
});
