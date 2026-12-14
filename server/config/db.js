require('dotenv').config({ path: require('path').resolve(__dirname, '../../.env') });

const isTrustedConnection = process.env.DB_TRUSTED_CONNECTION === 'true' || (!process.env.DB_USER && !process.env.DB_PASSWORD);
let sql;

if (isTrustedConnection) {
  try {
    sql = require('mssql/msnodesqlv8');
  } catch (err) {
    sql = require('mssql');
  }
} else {
  sql = require('mssql');
}

let pool = null;

async function connectDB(overrideDbName = null) {
  if (!overrideDbName && pool) return pool;

  const serverRaw = process.env.DB_SERVER || 'localhost';
  const dbName = overrideDbName || process.env.DB_NAME || 'STEM_RoboticDB';
  const trustCert = process.env.DB_TRUST_CERT === 'true';
  const port = process.env.DB_PORT;

  if (isTrustedConnection) {
    let serverTarget = serverRaw;
    if (port) {
      const hostOnly = serverRaw.split('\\')[0];
      serverTarget = `${hostOnly},${port}`;
    }

    const candidateServers = [...new Set([serverTarget, serverRaw].filter(Boolean))];
    const candidateDrivers = [...new Set([
      process.env.DB_ODBC_DRIVER,
      'ODBC Driver 17 for SQL Server',
      'ODBC Driver 18 for SQL Server',
      'SQL Server Native Client 11.0',
      'SQL Server'
    ].filter(Boolean))];

    let lastErr = null;
    for (const target of candidateServers) {
      for (const driver of candidateDrivers) {
        const trustSetting = trustCert ? 'yes' : 'no';
        const connStr = `Driver={${driver}};Server=${target};Database=${dbName};Trusted_Connection=yes;TrustServerCertificate=${trustSetting};`;

        try {
          const newPool = await new sql.ConnectionPool({
            connectionString: connStr,
            options: {
              trustServerCertificate: trustCert,
              enableArithAbort: true
            }
          }).connect();
          if (!overrideDbName) pool = newPool;
          console.log(`[SQL Server] Connected successfully to ${dbName} via Windows Authentication (${target}, ${driver})`);
          return newPool;
        } catch (err) {
          lastErr = err;
        }
      }
    }

    console.error('[SQL Server] Connection error (Windows Auth):', lastErr ? (lastErr.message || lastErr) : 'Unknown error');
    throw lastErr;
  } else {
    const config = {
      server: serverRaw,
      database: dbName,
      user: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
      port: port ? parseInt(port, 10) : undefined,
      options: {
        trustServerCertificate: trustCert,
        enableArithAbort: true
      }
    };
    try {
      const newPool = await new sql.ConnectionPool(config).connect();
      if (!overrideDbName) pool = newPool;
      console.log(`[SQL Server] Connected successfully to ${dbName} via SQL Auth (${serverRaw})`);
      return newPool;
    } catch (err) {
      console.error('[SQL Server] Connection error (SQL Auth):', err.message || err);
      throw err;
    }
  }
}

function getPool() {
  return pool;
}

module.exports = { connectDB, getPool, sql };
