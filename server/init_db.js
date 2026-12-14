const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const { connectDB, sql } = require('./config/db');

function stripLeadingComments(batch) {
  return batch
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n')
    .trim();
}

async function initDatabase() {
  const dbName = (process.env.DB_NAME || 'STEM_RoboticDB').trim();
  if (!/^[A-Za-z0-9_]+$/.test(dbName)) {
    throw new Error(`Ten CSDL khong hop le trong DB_NAME: "${dbName}". Chi chap nhan chu cai, so va dau gach duoi.`);
  }

  // 1. Ket noi master de dam bao Database da duoc tao
  const masterPool = await connectDB('master');
  try {
    await masterPool.request()
      .input('dbName', sql.NVarChar(128), dbName)
      .query(`IF NOT EXISTS (SELECT 1 FROM sys.databases WHERE name = @dbName) EXEC('CREATE DATABASE [' + @dbName + ']')`);
  } finally {
    await masterPool.close().catch(() => {});
  }

  // 2. Ket noi vao Database muc tieu va kiem tra bang NguoiDung
  const dbPool = await connectDB();
  try {
    const check = await dbPool.request().query(`SELECT OBJECT_ID('dbo.NguoiDung', 'U') AS tbl`);
    if (check.recordset[0] && check.recordset[0].tbl !== null) {
      console.log(`[OK] CSDL ${dbName} da co du lieu bang, bo qua khoi tao schema.`);
      return;
    }

    const schemaPath = path.resolve(__dirname, '../database_schema.sql');
    if (!fs.existsSync(schemaPath)) {
      throw new Error(`Khong tim thay tep database_schema.sql tai: ${schemaPath}`);
    }

    const rawSql = fs.readFileSync(schemaPath, 'utf8').replace(/^\uFEFF/, '');
    const batches = rawSql.split(/^\s*GO\s*$/gim);

    for (const rawBatch of batches) {
      const cleaned = stripLeadingComments(rawBatch);
      if (!cleaned) continue;

      const upper = cleaned.toUpperCase();
      if (upper.startsWith('IF NOT EXISTS (SELECT * FROM SYS.DATABASES') || upper.startsWith('USE ')) {
        continue;
      }

      await dbPool.request().batch(rawBatch);
    }

    console.log(`[OK] Da khoi tao thanh cong CSDL ${dbName} tu database_schema.sql!`);
  } finally {
    await dbPool.close().catch(() => {});
  }
}

initDatabase()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('[LOI INIT DB]', err.message || err);
    process.exit(1);
  });
