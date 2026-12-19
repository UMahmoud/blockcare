'use strict';

const fs = require('node:fs');
const path = require('node:path');

/**
 * Production PostgreSQL adapter (activated automatically when DATABASE_URL is set).
 * Uses `pg` Pool and applies `server/db/schema.sql`.
 */
class PostgresAdapter {
  constructor(connectionString) {
    let Pool;
    try {
      ({ Pool } = require('pg'));
    } catch (err) {
      throw new Error(
        'DATABASE_URL points to PostgreSQL, but the `pg` package is not installed. Run `npm install pg`.'
      );
    }
    this.engine = 'postgresql';
    this.pool = new Pool({ connectionString });
  }

  async init() {
    const schemaSql = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
    await this.pool.query(schemaSql);
  }

  async query(sql, params = []) {
    return this.pool.query(sql, params);
  }

  async get(sql, params = []) {
    const res = await this.pool.query(sql, params);
    return res.rows[0] || null;
  }

  async all(sql, params = []) {
    const res = await this.pool.query(sql, params);
    return res.rows;
  }

  async close() {
    await this.pool.end();
  }
}

module.exports = { PostgresAdapter };
