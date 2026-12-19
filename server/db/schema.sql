-- BlockCare Northwest Nigeria — Production PostgreSQL Schema
-- Off-chain encrypted HL7 FHIR R4 clinical store + verifiable hash-chained ledger

CREATE TABLE IF NOT EXISTS clinics (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  state TEXT NOT NULL,
  lga TEXT NOT NULL,
  address TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('clerk', 'physician', 'patient')),
  full_name TEXT NOT NULL,
  specialty TEXT,
  license_no TEXT,
  clinic_id TEXT NOT NULL REFERENCES clinics(id),
  avatar TEXT,
  available INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS patient_index (
  patient_id TEXT PRIMARY KEY,
  blockcare_id TEXT NOT NULL UNIQUE,
  phone_hash TEXT NOT NULL,
  phone_masked TEXT NOT NULL,
  display_name TEXT NOT NULL,
  address_summary TEXT NOT NULL,
  state TEXT NOT NULL,
  clinic_id TEXT NOT NULL REFERENCES clinics(id),
  assigned_physician_id TEXT REFERENCES users(id),
  assignment_status TEXT NOT NULL DEFAULT 'Not Assigned' CHECK (assignment_status IN ('Not Assigned', 'Assigned')),
  pin_hash TEXT NOT NULL,
  enrolled_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_patient_index_phone_hash ON patient_index(phone_hash);
CREATE INDEX IF NOT EXISTS idx_patient_index_clinic ON patient_index(clinic_id);

-- Encrypted HL7 FHIR R4 clinical resources (Patient, Encounter, Observation, MedicationRequest)
CREATE TABLE IF NOT EXISTS fhir_resources (
  id TEXT PRIMARY KEY,
  resource_type TEXT NOT NULL CHECK (resource_type IN ('Patient', 'Encounter', 'Observation', 'MedicationRequest')),
  patient_id TEXT NOT NULL,
  clinic_id TEXT NOT NULL REFERENCES clinics(id),
  author_id TEXT NOT NULL,
  version_id INTEGER NOT NULL DEFAULT 1,
  encrypted_payload TEXT NOT NULL,
  iv TEXT NOT NULL,
  auth_tag TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  ledger_block_index INTEGER,
  client_mutation_id TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_fhir_resources_patient ON fhir_resources(patient_id, resource_type);
CREATE INDEX IF NOT EXISTS idx_fhir_resources_hash ON fhir_resources(content_hash);

-- Patient-controlled consent grants (OTP / USSD PIN verified)
CREATE TABLE IF NOT EXISTS consent_grants (
  id TEXT PRIMARY KEY,
  patient_id TEXT NOT NULL REFERENCES patient_index(patient_id),
  grantee_physician_id TEXT NOT NULL REFERENCES users(id),
  clinic_id TEXT NOT NULL REFERENCES clinics(id),
  scope TEXT NOT NULL DEFAULT 'read_write_clinical',
  status TEXT NOT NULL CHECK (status IN ('pending_otp', 'active', 'revoked', 'expired')),
  otp_hash TEXT,
  otp_expires_at TIMESTAMPTZ,
  granted_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  ledger_block_index INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_consent_patient_physician ON consent_grants(patient_id, grantee_physician_id, status);

-- Lightweight verifiable append-only ledger (mirrors contracts/BlockCareLedger.sol)
-- Strictly ZERO PII: stores only pseudonymous patient hashes, SHA-256 content hashes, and consent events.
CREATE TABLE IF NOT EXISTS ledger_blocks (
  block_index INTEGER PRIMARY KEY,
  prev_hash TEXT NOT NULL,
  block_hash TEXT NOT NULL UNIQUE,
  event_type TEXT NOT NULL CHECK (event_type IN ('GENESIS', 'RECORD_ANCHORED', 'CONSENT_REQUESTED', 'CONSENT_GRANTED', 'CONSENT_REVOKED', 'RECORD_ACCESSED')),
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

-- Simulated / pluggable SMS & USSD notification outbox (Termii / Africa's Talking ready)
CREATE TABLE IF NOT EXISTS sms_outbox (
  id TEXT PRIMARY KEY,
  patient_id TEXT NOT NULL,
  phone_masked TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('SMS', 'USSD')),
  message TEXT NOT NULL,
  otp_preview TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
