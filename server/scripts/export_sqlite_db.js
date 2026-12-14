const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

process.env.DB_ENGINE = 'mssql';
const { connectDB } = require('../config/db');

const OUT_DB_PATH = path.resolve(__dirname, '../../data/stem_robotic.db');

function pad2(n) {
  return String(n).padStart(2, '0');
}

function formatDateLocal(d) {
  return (
    d.getFullYear() +
    '-' +
    pad2(d.getMonth() + 1) +
    '-' +
    pad2(d.getDate()) +
    ' ' +
    pad2(d.getHours()) +
    ':' +
    pad2(d.getMinutes()) +
    ':' +
    pad2(d.getSeconds())
  );
}

function mapSqlServerTypeToSqlite(dataType) {
  const t = String(dataType || '').toLowerCase();
  if (['int', 'bigint', 'smallint', 'tinyint', 'bit'].includes(t)) return 'INTEGER';
  if (['float', 'real', 'decimal', 'numeric', 'money', 'smallmoney'].includes(t)) return 'REAL';
  return 'TEXT';
}

function convertRowValue(val) {
  if (val === undefined || val === null) return null;
  if (typeof val === 'boolean') return val ? 1 : 0;
  if (val instanceof Date) {
    return Number.isNaN(val.getTime()) ? null : formatDateLocal(val);
  }
  if (Buffer.isBuffer(val)) return val.toString('utf8');
  return val;
}

async function exportAll() {
  const pool = await connectDB();
  if (pool.isSqlite) {
    throw new Error('Phai ket noi SQL Server nguon de xuat du lieu sang SQLite!');
  }

  fs.mkdirSync(path.dirname(OUT_DB_PATH), { recursive: true });
  for (const suffix of ['', '-wal', '-shm']) {
    const p = OUT_DB_PATH + suffix;
    if (fs.existsSync(p)) fs.unlinkSync(p);
  }

  const sqlite = new DatabaseSync(OUT_DB_PATH);
  sqlite.exec('PRAGMA foreign_keys = OFF; PRAGMA journal_mode = DELETE;');

  const tablesRes = await pool.request().query(`
    SELECT TABLE_NAME
    FROM INFORMATION_SCHEMA.TABLES
    WHERE TABLE_TYPE = 'BASE TABLE'
    ORDER BY TABLE_NAME
  `);

  const tables = tablesRes.recordset.map((r) => r.TABLE_NAME);
  console.log(`Found ${tables.length} tables in SQL Server.`);

  for (const tableName of tables) {
    const colsRes = await pool.request().query(`
      SELECT
        c.name AS ColumnName,
        t.name AS DataType,
        c.is_identity AS IsIdentity,
        c.is_nullable AS IsNullable,
        ISNULL(OBJECT_DEFINITION(c.default_object_id), '') AS DefaultExpr,
        CASE WHEN EXISTS (
          SELECT 1
          FROM sys.index_columns ic
          JOIN sys.indexes i ON ic.object_id = i.object_id AND ic.index_id = i.index_id
          WHERE i.is_primary_key = 1 AND ic.object_id = c.object_id AND ic.column_id = c.column_id
        ) THEN 1 ELSE 0 END AS IsPrimaryKey
      FROM sys.columns c
      JOIN sys.types t ON c.user_type_id = t.user_type_id
      WHERE c.object_id = OBJECT_ID('dbo.${tableName}')
      ORDER BY c.column_id
    `);

    const cols = colsRes.recordset;
    const identityCol = cols.find((c) => c.IsIdentity);
    const pkCols = cols.filter((c) => c.IsPrimaryKey).map((c) => `"${c.ColumnName}"`);

    const colDefs = cols.map((c) => {
      const sqType = mapSqlServerTypeToSqlite(c.DataType);
      if (c.IsIdentity && c.IsPrimaryKey) {
        return `"${c.ColumnName}" INTEGER PRIMARY KEY AUTOINCREMENT`;
      }
      const nullSql = c.IsNullable ? 'NULL' : 'NOT NULL';
      let defSql = '';
      if (/CURRENT_TIMESTAMP|GETDATE/i.test(c.DefaultExpr)) {
        defSql = ' DEFAULT CURRENT_TIMESTAMP';
      }
      return `"${c.ColumnName}" ${sqType} ${nullSql}${defSql}`;
    });

    if (!identityCol && pkCols.length > 0) {
      colDefs.push(`PRIMARY KEY (${pkCols.join(', ')})`);
    }

    const createSql = `CREATE TABLE IF NOT EXISTS "${tableName}" (\n  ${colDefs.join(',\n  ')}\n);`;
    sqlite.exec(createSql);

    const dataRes = await pool.request().query(`SELECT * FROM [${tableName}]`);
    const rows = dataRes.recordset;

    if (rows.length > 0) {
      const colNames = cols.map((c) => c.ColumnName);
      const placeholders = colNames.map((n) => `:${n}`).join(', ');
      const insertSql = `INSERT INTO "${tableName}" (${colNames.map((n) => `"${n}"`).join(', ')}) VALUES (${placeholders})`;
      const stmt = sqlite.prepare(insertSql);

      sqlite.exec('BEGIN TRANSACTION;');
      try {
        for (const r of rows) {
          const params = {};
          for (const cn of colNames) {
            params[cn] = convertRowValue(r[cn]);
          }
          stmt.run(params);
        }
        sqlite.exec('COMMIT;');
      } catch (e) {
        sqlite.exec('ROLLBACK;');
        throw e;
      }
    }

    const countRow = sqlite.prepare(`SELECT COUNT(*) AS cnt FROM "${tableName}"`).get();
    console.log(
      `[OK] ${tableName.padEnd(24)} SQL Server=${String(rows.length).padStart(4)} | SQLite=${String(countRow.cnt).padStart(4)}`
    );
    if (Number(countRow.cnt) !== rows.length) {
      throw new Error(`Row count mismatch on table ${tableName}`);
    }
  }

  sqlite.close();
  await pool.close();
  console.log(`\nExported portable SQLite database to: ${OUT_DB_PATH} (${fs.statSync(OUT_DB_PATH).size} bytes)`);
  process.exit(0);
}

exportAll().catch((err) => {
  console.error('Export failed:', err);
  process.exit(1);
});
