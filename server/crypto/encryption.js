'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12; // 96-bit NIST recommended IV for GCM

/**
 * Recursively sort object keys to guarantee deterministic JSON hashing
 * across runs, databases, and smart contract verification.
 */
function canonicalize(value) {
  if (value instanceof Date) {
    return JSON.stringify(value.toISOString());
  }
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return '[' + value.map(canonicalize).join(',') + ']';
  }
  const keys = Object.keys(value).sort();
  return (
    '{' +
    keys
      .filter((k) => value[k] !== undefined)
      .map((k) => JSON.stringify(k) + ':' + canonicalize(value[k]))
      .join(',') +
    '}'
  );
}

function sha256Hex(input) {
  const data = typeof input === 'string' || Buffer.isBuffer(input) ? input : canonicalize(input);
  return crypto.createHash('sha256').update(data).digest('hex');
}

function sha256Bytes32(input) {
  return '0x' + sha256Hex(input);
}

function loadOrCreateMasterKey(dataDir) {
  if (process.env.BLOCKCARE_MASTER_KEY) {
    const raw = Buffer.from(process.env.BLOCKCARE_MASTER_KEY, 'hex');
    if (raw.length !== 32) {
      throw new Error('BLOCKCARE_MASTER_KEY must be a 64-char hex string (32 bytes)');
    }
    return raw;
  }

  fs.mkdirSync(dataDir, { recursive: true });
  const keyFile = path.join(dataDir, 'master.key');
  if (fs.existsSync(keyFile)) {
    return Buffer.from(fs.readFileSync(keyFile, 'utf8').trim(), 'hex');
  }
  const generated = crypto.randomBytes(32);
  fs.writeFileSync(keyFile, generated.toString('hex') + '\n', { mode: 0o600 });
  return generated;
}

/**
 * Derives a record-specific 256-bit key using HKDF-SHA256 so each FHIR resource
 * is isolated cryptographically under the master envelope key.
 */
function deriveRecordKey(masterKey, context) {
  return Buffer.from(
    crypto.hkdfSync('sha256', masterKey, Buffer.from('blockcare-nw-nigeria-v1'), Buffer.from(context), 32)
  );
}

function encryptJson(obj, masterKey, context = 'fhir') {
  const plaintext = canonicalize(obj);
  const contentHash = sha256Hex(plaintext);
  const key = deriveRecordKey(masterKey, context);
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  cipher.setAAD(Buffer.from(context, 'utf8'));

  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return {
    encryptedPayload: ciphertext.toString('base64'),
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
    contentHash,
  };
}

function decryptJson(encryptedPayload, ivB64, authTagB64, masterKey, context = 'fhir') {
  const key = deriveRecordKey(masterKey, context);
  const iv = Buffer.from(ivB64, 'base64');
  const authTag = Buffer.from(authTagB64, 'base64');
  const ciphertext = Buffer.from(encryptedPayload, 'base64');

  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAAD(Buffer.from(context, 'utf8'));
  decipher.setAuthTag(authTag);

  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  return JSON.parse(plaintext);
}

/**
 * Generates a non-reversible pseudonymous identifier for on-chain/ledger anchoring
 * so no PII (names, phone numbers, addresses) ever appears on the ledger.
 */
function pseudonymize(value, masterKey, domain = 'patient') {
  return crypto
    .createHmac('sha256', masterKey)
    .update(`${domain}:${String(value).trim().toLowerCase()}`)
    .digest('hex');
}

function hashSecret(secret, salt) {
  return crypto.scryptSync(String(secret), String(salt), 32).toString('hex');
}

function verifySecret(secret, salt, expectedHex) {
  const actual = Buffer.from(hashSecret(secret, salt), 'hex');
  const expected = Buffer.from(expectedHex, 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

module.exports = {
  canonicalize,
  sha256Hex,
  sha256Bytes32,
  loadOrCreateMasterKey,
  encryptJson,
  decryptJson,
  pseudonymize,
  hashSecret,
  verifySecret,
};
