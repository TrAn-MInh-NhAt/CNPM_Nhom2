const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });

const { createSqlitePool, sqlTypeStubs } = require('./sqliteAdapter');

const dbEngine = (process.env.DB_ENGINE || 'auto').toLowerCase();
const defaultSqlitePath = path.resolve(__dirname, '../../data/stem_robotic.db');
const sqliteDbPath = process.env.SQLITE_DB_PATH
  ? path.resolve(process.env.SQLITE_DB_PATH)
  : defaultSqlitePath;

const isTrustedConnection =
  process.env.DB_TRUSTED_CONNECTION === 'true' ||
  (!process.env.DB_USER && !process.env.DB_PASSWORD);

let sql = sqlTypeStubs;
if (dbEngine !== 'sqlite') {
  if (isTrustedConnection) {
    try {
      sql = require('mssql/msnodesqlv8');
    } catch (err) {
      try {
        sql = require('mssql');
      } catch (err2) {
        sql = sqlTypeStubs;
      }
    }
  } else {
    try {
      sql = require('mssql');
    } catch (err) {
      sql = sqlTypeStubs;
    }
  }
}

let pool = null;

async function connectDB(overrideDbName = null) {
  if (!overrideDbName && pool) return pool;

  if (dbEngine === 'sqlite') {
    const sqlitePool = createSqlitePool(sqliteDbPath);
    if (!overrideDbName) pool = sqlitePool;
    console.log(`[SQLite Portable] Connected successfully to ${sqliteDbPath}`);
    return sqlitePool;
  }

  const serverRaw = process.env.DB_SERVER || 'localhost';
  const dbName = overrideDbName || process.env.DB_NAME || 'STEM_RoboticDB';
  const trustCert = process.env.DB_TRUST_CERT === 'true';
  const port = process.env.DB_PORT;

  try {
    if (!sql || typeof sql.ConnectionPool !== 'function') {
      throw new Error('SQL Server driver is unavailable in this environment');
    }

    if (isTrustedConnection) {
      let serverTarget = serverRaw;
      if (port) {
        const hostOnly = serverRaw.split('\\')[0];
        serverTarget = `${hostOnly},${port}`;
      }

      const candidateServers = [...new Set([serverTarget, serverRaw].filter(Boolean))];
      const candidateDrivers = [
        ...new Set(
          [
            process.env.DB_ODBC_DRIVER,
            'ODBC Driver 17 for SQL Server',
            'ODBC Driver 18 for SQL Server',
            'SQL Server Native Client 11.0',
            'SQL Server',
          ].filter(Boolean)
        ),
      ];

      let lastErr = null;
      for (const target of candidateServers) {
        for (const driver of candidateDrivers) {
          const trustSetting = trustCert ? 'yes' : 'no';
          const connStr = `Driver={${driver}};Server=${target};Database=${dbName};Trusted_Connection=yes;TrustServerCertificate=${trustSetting};Connection Timeout=3;`;

          try {
            const newPool = await new sql.ConnectionPool({
              connectionString: connStr,
              connectionTimeout: 3000,
              options: {
                trustServerCertificate: trustCert,
                enableArithAbort: true,
                useUTC: false,
              },
            }).connect();
            if (!overrideDbName) pool = newPool;
            console.log(
              `[SQL Server] Connected successfully to ${dbName} via Windows Authentication (${target}, ${driver})`
            );
            return newPool;
          } catch (err) {
            lastErr = err;
            const errMsg = String(err && (err.message || err) || '');
            if (dbEngine !== 'mssql' && fs.existsSync(sqliteDbPath) && /Login timeout|Named Pipes Provider|Server does not exist|could not open a connection/i.test(errMsg)) {
              break;
            }
          }
        }
      }

      throw lastErr || new Error('Failed to connect via Windows Authentication');
    } else {
      const config = {
        server: serverRaw,
        database: dbName,
        user: process.env.DB_USER,
        password: process.env.DB_PASSWORD,
        port: port ? parseInt(port, 10) : undefined,
        connectionTimeout: 3000,
        options: {
          trustServerCertificate: trustCert,
          enableArithAbort: true,
          useUTC: false,
        },
      };
      const newPool = await new sql.ConnectionPool(config).connect();
      if (!overrideDbName) pool = newPool;
      console.log(`[SQL Server] Connected successfully to ${dbName} via SQL Auth (${serverRaw})`);
      return newPool;
    }
  } catch (sqlServerErr) {
    if (dbEngine !== 'mssql' && !overrideDbName && fs.existsSync(sqliteDbPath)) {
      console.warn(
        `[DB Fallback] SQL Server không khả dụng (${sqlServerErr.message || sqlServerErr}). Đang chuyển sang SQLite Portable: ${sqliteDbPath}`
      );
      const sqlitePool = createSqlitePool(sqliteDbPath);
      pool = sqlitePool;
      return sqlitePool;
    }

    console.error('[SQL Server] Connection error:', sqlServerErr ? (sqlServerErr.message || sqlServerErr) : 'Unknown error');
    throw sqlServerErr;
  }
}

function getPool() {
  return pool;
}

module.exports = { connectDB, getPool, sql };
