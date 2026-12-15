const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

function makeType(name) {
  const fn = function () {
    return name;
  };
  fn.typeName = name;
  return fn;
}

const sqlTypeStubs = {
  Int: makeType('Int'),
  BigInt: makeType('BigInt'),
  SmallInt: makeType('SmallInt'),
  TinyInt: makeType('TinyInt'),
  Bit: makeType('Bit'),
  Float: makeType('Float'),
  Real: makeType('Real'),
  Decimal: makeType('Decimal'),
  Numeric: makeType('Numeric'),
  VarChar: makeType('VarChar'),
  NVarChar: makeType('NVarChar'),
  Char: makeType('Char'),
  NChar: makeType('NChar'),
  Text: makeType('Text'),
  NText: makeType('NText'),
  DateTime: makeType('DateTime'),
  DateTime2: makeType('DateTime2'),
  Date: makeType('Date'),
  Time: makeType('Time'),
  MAX: 'MAX',
};

function pad2(n) {
  return String(n).padStart(2, '0');
}

function formatLocalDateTime(d) {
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

function parseSqlDate(val) {
  if (val == null) return null;
  if (val instanceof Date) {
    return Number.isNaN(val.getTime()) ? null : val;
  }
  const str = String(val).trim();
  if (!str) return null;
  // Local SQL datetime 'YYYY-MM-DD HH:MM:SS(.fff)' -> treat as local time (matching SQL Server GETDATE())
  const m = str.match(
    /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?)?$/
  );
  if (m) {
    return new Date(
      Number(m[1]),
      Number(m[2]) - 1,
      Number(m[3]),
      Number(m[4] || 0),
      Number(m[5] || 0),
      Number(m[6] || 0)
    );
  }
  const d = new Date(str);
  return Number.isNaN(d.getTime()) ? null : d;
}

function registerScalarFunctions(db) {
  db.function('GETDATE', () => formatLocalDateTime(new Date()));
  db.function('SYSDATETIME', () => formatLocalDateTime(new Date()));

  db.function('LEN', (v) => (v == null ? null : String(v).length));
  db.function('CHAR', (code) =>
    code == null ? null : String.fromCharCode(Number(code))
  );

  db.function('FORMAT', (val, fmt) => {
    const d = parseSqlDate(val);
    if (!d) return val == null ? null : String(val);
    const pattern = fmt == null ? 'dd/MM/yyyy HH:mm:ss' : String(fmt);
    return pattern
      .replace(/yyyy/g, String(d.getFullYear()))
      .replace(/MM/g, pad2(d.getMonth() + 1))
      .replace(/dd/g, pad2(d.getDate()))
      .replace(/HH/g, pad2(d.getHours()))
      .replace(/mm/g, pad2(d.getMinutes()))
      .replace(/ss/g, pad2(d.getSeconds()));
  });

  db.function('DATEADD_SQL', (unit, amount, val) => {
    const d = parseSqlDate(val);
    if (!d || amount == null) return null;
    const n = Number(amount);
    const u = String(unit || '').toUpperCase();
    const copy = new Date(d.getTime());
    if (u === 'SECOND' || u === 'SS' || u === 'S') {
      copy.setSeconds(copy.getSeconds() + n);
    } else if (u === 'MINUTE' || u === 'MI' || u === 'N') {
      copy.setMinutes(copy.getMinutes() + n);
    } else if (u === 'HOUR' || u === 'HH') {
      copy.setHours(copy.getHours() + n);
    } else if (u === 'DAY' || u === 'DD' || u === 'D') {
      copy.setDate(copy.getDate() + n);
    } else if (u === 'MONTH' || u === 'MM' || u === 'M') {
      copy.setMonth(copy.getMonth() + n);
    } else if (u === 'YEAR' || u === 'YY' || u === 'YYYY') {
      copy.setFullYear(copy.getFullYear() + n);
    }
    return formatLocalDateTime(copy);
  });

  db.function('DATEDIFF_SQL', (unit, startVal, endVal) => {
    const d1 = parseSqlDate(startVal);
    const d2 = parseSqlDate(endVal);
    if (!d1 || !d2) return null;
    const diffMs = d2.getTime() - d1.getTime();
    const u = String(unit || '').toUpperCase();
    if (u === 'SECOND' || u === 'SS' || u === 'S') {
      return Math.trunc(diffMs / 1000);
    }
    if (u === 'MINUTE' || u === 'MI' || u === 'N') {
      return Math.trunc(diffMs / 60000);
    }
    if (u === 'HOUR' || u === 'HH') {
      return Math.trunc(diffMs / 3600000);
    }
    if (u === 'DAY' || u === 'DD' || u === 'D') {
      return Math.trunc(diffMs / 86400000);
    }
    return Math.trunc(diffMs / 1000);
  });
}

function maskStringLiterals(sqlText) {
  const literals = [];
  let out = '';
  let i = 0;
  const len = sqlText.length;

  while (i < len) {
    const ch = sqlText[i];
    // Handle T-SQL Unicode prefix N'...'
    if (
      (ch === 'N' || ch === 'n') &&
      sqlText[i + 1] === "'" &&
      (i === 0 || !/[A-Za-z0-9_]/.test(sqlText[i - 1]))
    ) {
      i += 1; // drop N prefix
    }

    if (sqlText[i] === "'") {
      let lit = "'";
      i += 1;
      while (i < len) {
        lit += sqlText[i];
        if (sqlText[i] === "'") {
          if (sqlText[i + 1] === "'") {
            lit += "'";
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        i += 1;
      }
      const token = `\uE000STR_${literals.length}\uE000`;
      literals.push(lit);
      out += token;
      continue;
    }

    out += sqlText[i];
    i += 1;
  }

  return { masked: out, literals };
}

function unmaskStringLiterals(sqlText, literals) {
  return sqlText.replace(/\uE000STR_(\d+)\uE000/g, (_, idx) => literals[Number(idx)]);
}

function rewriteTopClauses(sql) {
  // Rewrite SELECT [DISTINCT] TOP <n> ... at any paren depth into SELECT [DISTINCT] ... LIMIT <n>
  let current = sql;
  const topRegex = /\bSELECT(\s+DISTINCT)?\s+TOP\s+(\([^)]+\)|\d+|:[A-Za-z_][A-Za-z0-9_]*)\b/i;

  let guard = 0;
  while (guard++ < 30) {
    const m = topRegex.exec(current);
    if (!m) break;

    const matchStart = m.index;
    const distinctPart = m[1] || '';
    const limitExpr = m[2].replace(/^\((.*)\)$/, '$1').trim();

    // Calculate paren depth at matchStart
    let targetDepth = 0;
    for (let i = 0; i < matchStart; i++) {
      if (current[i] === '(') targetDepth += 1;
      else if (current[i] === ')') targetDepth -= 1;
    }

    // Replace "SELECT [DISTINCT] TOP <n>" -> "SELECT [DISTINCT]"
    const before = current.slice(0, matchStart);
    const replacement = 'SELECT' + distinctPart;
    const afterMatch = current.slice(matchStart + m[0].length);

    // Find end of this SELECT query at targetDepth (first ')', ';', or 'UNION' at targetDepth, or end of string)
    let depth = targetDepth;
    let insertPos = afterMatch.length;
    for (let i = 0; i < afterMatch.length; i++) {
      const c = afterMatch[i];
      if (c === '(') {
        depth += 1;
      } else if (c === ')') {
        if (depth === targetDepth) {
          insertPos = i;
          break;
        }
        depth -= 1;
      } else if (depth === targetDepth && c === ';') {
        insertPos = i;
        break;
      } else if (
        depth === targetDepth &&
        /^\sUNION\b/i.test(afterMatch.slice(i, i + 7))
      ) {
        insertPos = i;
        break;
      }
    }

    const body = afterMatch.slice(0, insertPos).replace(/\s+$/, '');
    const tail = afterMatch.slice(insertPos);
    current = `${before}${replacement}${body} LIMIT ${limitExpr}${tail}`;
  }

  return current;
}

function rewriteOutputInserted(sql) {
  // Handle INSERT ... OUTPUT INSERTED.col1, INSERTED.col2 VALUES (...)
  // and UPDATE ... SET ... OUTPUT INSERTED.* WHERE ...
  const outRegex = /\bOUTPUT\s+(INSERTED\.[^;\r\n]+?)(?=\s+(?:VALUES|WHERE|FROM|SET)\b|\s*;|\s*$)/i;
  const m = outRegex.exec(sql);
  if (!m) return sql;

  const colsRaw = m[1].trim();
  const returningCols = colsRaw
    .replace(/\bINSERTED\.\*/gi, '*')
    .replace(/\bINSERTED\./gi, '');

  const withoutOutput = (
    sql.slice(0, m.index) +
    ' ' +
    sql.slice(m.index + m[0].length)
  ).replace(/[ \t]{2,}/g, ' ');

  const trimmed = withoutOutput.replace(/\s*;?\s*$/, '');
  return `${trimmed} RETURNING ${returningCols}`;
}

function translateTSqlToSqlite(rawSql) {
  const trimmed = String(rawSql || '').trim();
  if (!trimmed) return { noop: true, sql: '', paramNames: [] };

  // Dynamic DDL guards in server.js / authActivityLogger.js / community.js
  if (/^IF\s+(?:COL_LENGTH|OBJECT_ID)\s*\(/i.test(trimmed)) {
    return { noop: true, sql: '', paramNames: [] };
  }

  const { masked, literals } = maskStringLiterals(trimmed);
  let s = masked;

  // Strip dbo. prefix
  s = s.replace(/\bdbo\./gi, '');

  // Null / string / date built-ins (đồng bộ giờ địa phương như SQL Server GETDATE())
  s = s.replace(/\bISNULL\s*\(/gi, 'IFNULL(');
  s = s.replace(/\bSYSDATETIME\s*\(\s*\)/gi, 'GETDATE()');
  s = s.replace(/(?<!\bDEFAULT\s+)\bCURRENT_TIMESTAMP\b/gi, 'GETDATE()');
  s = s.replace(
    /\bDATEADD\s*\(\s*(SECOND|MINUTE|HOUR|DAY|MONTH|YEAR)\s*,/gi,
    (_, unit) => `DATEADD_SQL('${unit.toUpperCase()}',`
  );
  s = s.replace(
    /\bDATEDIFF\s*\(\s*(SECOND|MINUTE|HOUR|DAY)\s*,/gi,
    (_, unit) => `DATEDIFF_SQL('${unit.toUpperCase()}',`
  );

  // CAST / AS types
  s = s.replace(/\bTRY_CAST\s*\(/gi, 'CAST(');
  s = s.replace(/\bAS\s+N?VARCHAR(?:\s*\(\s*(?:\d+|MAX)\s*\))?\b/gi, 'AS TEXT');
  s = s.replace(/\bAS\s+FLOAT\b/gi, 'AS REAL');
  s = s.replace(/\bAS\s+INT\b/gi, 'AS INTEGER');
  s = s.replace(/\bAS\s+BIT\b/gi, 'AS INTEGER');

  // Parameters @name -> :name (safe because string literals are masked!)
  const paramSet = new Set();
  s = s.replace(/@([A-Za-z_][A-Za-z0-9_]*)/g, (_, name) => {
    paramSet.add(name);
    return ':' + name;
  });

  // OUTPUT INSERTED.* -> RETURNING *
  s = rewriteOutputInserted(s);

  // SELECT TOP N -> SELECT ... LIMIT N
  s = rewriteTopClauses(s);

  const finalSql = unmaskStringLiterals(s, literals);
  return {
    noop: false,
    sql: finalSql,
    paramNames: Array.from(paramSet),
  };
}

function normalizeParamValue(val) {
  if (val === undefined || val === null) return null;
  if (typeof val === 'number' && Number.isNaN(val)) return null;
  if (typeof val === 'boolean') return val ? 1 : 0;
  if (val instanceof Date) {
    return Number.isNaN(val.getTime()) ? null : formatLocalDateTime(val);
  }
  return val;
}

function ensureAuxiliaryTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS NhatKyDangNhap (
      MaNhatKy INTEGER PRIMARY KEY AUTOINCREMENT,
      MaNguoiDung INTEGER NULL,
      HanhDong TEXT NOT NULL,
      ThoiGian TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      DiaChiIP TEXT NULL,
      GhiChu TEXT NULL
    );
    CREATE TABLE IF NOT EXISTS NoiDungCongDong (
      MaNoiDung INTEGER PRIMARY KEY AUTOINCREMENT,
      MaNguoiDung INTEGER NOT NULL,
      MaDuAn INTEGER NULL,
      MaBaiNop INTEGER NULL,
      TieuDe TEXT NOT NULL,
      NoiDung TEXT NOT NULL,
      LoaiNoiDung TEXT NOT NULL DEFAULT 'Thảo luận',
      SoLuotBinhChon INTEGER NOT NULL DEFAULT 0,
      LuotThich INTEGER NOT NULL DEFAULT 0,
      TrangThai TEXT NOT NULL DEFAULT 'Đã duyệt',
      NgayDang TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );
    CREATE TABLE IF NOT EXISTS BinhLuanThaoLuan (
      MaBinhLuan INTEGER PRIMARY KEY AUTOINCREMENT,
      MaThaoLuan INTEGER NOT NULL,
      MaNguoiDung INTEGER NOT NULL,
      NoiDung TEXT NOT NULL,
      NgayTao TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );
    CREATE TABLE IF NOT EXISTS BinhChon (
      MaBinhChon INTEGER PRIMARY KEY AUTOINCREMENT,
      MaNoiDung INTEGER NOT NULL,
      MaNguoiDung INTEGER NOT NULL,
      ThoiDiemVote TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      UNIQUE (MaNoiDung, MaNguoiDung)
    );
  `);

  try {
    const baiThiCols = db.prepare('PRAGMA table_info("BaiThi")').all();
    if (baiThiCols.length > 0) {
      const colSet = new Set(baiThiCols.map((c) => String(c.name || '').toLowerCase()));
      if (!colSet.has('cauhoitracnghiem')) {
        db.exec('ALTER TABLE "BaiThi" ADD COLUMN "CauHoiTracNghiem" TEXT NULL;');
      }
      if (!colSet.has('baitapcodejson')) {
        db.exec('ALTER TABLE "BaiThi" ADD COLUMN "BaiTapCodeJson" TEXT NULL;');
      }
    }
  } catch (_) {}
}

function createSqlitePool(dbFilePath) {
  const resolvedPath = path.resolve(dbFilePath);
  fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });

  const db = new DatabaseSync(resolvedPath);
  db.exec('PRAGMA foreign_keys = OFF; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  registerScalarFunctions(db);
  ensureAuxiliaryTables(db);

  const pool = {
    isSqlite: true,
    sqliteDbPath: resolvedPath,
    rawDb: db,

    request() {
      const inputs = {};

      const reqObj = {
        input(name, _typeOrVal, maybeVal) {
          const val = arguments.length === 2 ? _typeOrVal : maybeVal;
          inputs[name] = normalizeParamValue(val);
          return reqObj;
        },

        async query(sqlText) {
          const translated = translateTSqlToSqlite(sqlText);
          if (translated.noop) {
            return { recordset: [], recordsets: [[]], rowsAffected: [0] };
          }

          const bound = {};
          for (const pName of translated.paramNames) {
            bound[pName] = Object.prototype.hasOwnProperty.call(inputs, pName)
              ? inputs[pName]
              : null;
          }

          const cleanSql = translated.sql.trim();
          const hasReturning = /\bRETURNING\b/i.test(cleanSql);
          const isSelectLike = /^(?:SELECT|WITH|PRAGMA)\b/i.test(cleanSql);

          const stmt = db.prepare(cleanSql);
          if (isSelectLike || hasReturning) {
            const rawRows = stmt.all(bound);
            const rows = rawRows.map((r) => ({ ...r }));
            return {
              recordset: rows,
              recordsets: [rows],
              rowsAffected: [rows.length],
            };
          }

          const info = stmt.run(bound);
          return {
            recordset: [],
            recordsets: [[]],
            rowsAffected: [Number(info.changes || 0)],
          };
        },
      };

      return reqObj;
    },

    async close() {
      try {
        db.close();
      } catch (e) {
        // ignore close errors
      }
    },
  };

  return pool;
}

module.exports = {
  createSqlitePool,
  sqlTypeStubs,
  translateTSqlToSqlite,
};
