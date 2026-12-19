'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const SQLITE_SCHEMA = `
CREATE TABLE IF NOT EXISTS clinics (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  state TEXT NOT NULL,
  lga TEXT NOT NULL,
  address TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('clerk', 'physician', 'patient')),
  full_name TEXT NOT NULL,
  specialty TEXT,
  license_no TEXT,
  clinic_id TEXT NOT NULL,
  avatar TEXT,
  available INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS patient_index (
  patient_id TEXT PRIMARY KEY,
  blockcare_id TEXT NOT NULL UNIQUE,
  phone_hash TEXT NOT NULL,
  phone_masked TEXT NOT NULL,
  display_name TEXT NOT NULL,
  address_summary TEXT NOT NULL,
  state TEXT NOT NULL,
  clinic_id TEXT NOT NULL,
  assigned_physician_id TEXT,
  assignment_status TEXT NOT NULL DEFAULT 'Not Assigned',
  pin_hash TEXT NOT NULL,
  enrolled_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_patient_index_phone_hash ON patient_index(phone_hash);

CREATE TABLE IF NOT EXISTS fhir_resources (
  id TEXT PRIMARY KEY,
  resource_type TEXT NOT NULL CHECK (resource_type IN ('Patient', 'Encounter', 'Observation', 'MedicationRequest')),
  patient_id TEXT NOT NULL,
  clinic_id TEXT NOT NULL,
  author_id TEXT NOT NULL,
  version_id INTEGER NOT NULL DEFAULT 1,
  encrypted_payload TEXT NOT NULL,
  iv TEXT NOT NULL,
  auth_tag TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  ledger_block_index INTEGER,
  client_mutation_id TEXT UNIQUE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_fhir_resources_patient ON fhir_resources(patient_id, resource_type);

CREATE TABLE IF NOT EXISTS consent_grants (
  id TEXT PRIMARY KEY,
  patient_id TEXT NOT NULL,
  grantee_physician_id TEXT NOT NULL,
  clinic_id TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT 'read_write_clinical',
  status TEXT NOT NULL CHECK (status IN ('pending_otp', 'active', 'revoked', 'expired')),
  otp_hash TEXT,
  otp_expires_at TEXT,
  granted_at TEXT,
  expires_at TEXT,
  revoked_at TEXT,
  ledger_block_index INTEGER,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_consent_patient_physician ON consent_grants(patient_id, grantee_physician_id, status);

CREATE TABLE IF NOT EXISTS ledger_blocks (
  block_index INTEGER PRIMARY KEY,
  prev_hash TEXT NOT NULL,
  block_hash TEXT NOT NULL UNIQUE,
  event_type TEXT NOT NULL,
  patient_pseudo_id TEXT NOT NULL,
  resource_id TEXT,
  resource_type TEXT,
  payload_hash TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  clinic_id TEXT NOT NULL,
  timestamp TEXT NOT NULL,
  signature TEXT NOT NULL,
  onchain_tx_hash TEXT,
  onchain_network TEXT
);

CREATE TABLE IF NOT EXISTS sms_outbox (
  id TEXT PRIMARY KEY,
  patient_id TEXT NOT NULL,
  phone_masked TEXT NOT NULL,
  channel TEXT NOT NULL,
  message TEXT NOT NULL,
  otp_preview TEXT,
  created_at TEXT NOT NULL
);
`;

class SqliteAdapter {
  constructor(dbPath) {
    this.engine = 'sqlite';
    this.dbPath = dbPath;
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec(SQLITE_SCHEMA);
  }

  /**
   * Translates Postgres-style $1, $2 placeholders to SQLite ? placeholders
   * so higher-level repository queries are 100% portable between PostgreSQL and SQLite.
   */
  _translateSql(sql) {
    return sql.replace(/\$\d+/g, '?');
  }

  async query(sql, params = []) {
    const stmt = this.db.prepare(this._translateSql(sql));
    const trimmed = sql.trim().toUpperCase();
    if (trimmed.startsWith('SELECT') || trimmed.includes('RETURNING')) {
      return { rows: stmt.all(...params) };
    }
    const result = stmt.run(...params);
    return { rows: [], changes: result.changes };
  }

  async get(sql, params = []) {
    const stmt = this.db.prepare(this._translateSql(sql));
    return stmt.get(...params) || null;
  }

  async all(sql, params = []) {
    const stmt = this.db.prepare(this._translateSql(sql));
    return stmt.all(...params);
  }

  async close() {
    this.db.close();
  }
}

module.exports = { SqliteAdapter };
