'use strict';

const path = require('node:path');
const { PostgresAdapter } = require('./postgres');

async function createDatabase(options = {}) {
  const databaseUrl = options.databaseUrl || process.env.DATABASE_URL;
  if (databaseUrl && (databaseUrl.startsWith('postgres://') || databaseUrl.startsWith('postgresql://'))) {
    const pg = new PostgresAdapter(databaseUrl);
    await pg.init();
    return pg;
  }

  // Lazy-load built-in node:sqlite only when running without PostgreSQL (requires Node 22+)
  const { SqliteAdapter } = require('./sqlite');
  const dbPath =
    options.dbPath ||
    process.env.BLOCKCARE_DB_PATH ||
    path.join(options.dataDir || path.join(process.cwd(), '.data'), 'blockcare.sqlite');

  return new SqliteAdapter(dbPath);
}

module.exports = { createDatabase };
