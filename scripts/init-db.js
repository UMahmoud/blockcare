'use strict';

const { loadEnvFile } = require('../server/config/env');
loadEnvFile();

const path = require('node:path');
const { loadOrCreateMasterKey } = require('../server/crypto/encryption');
const { createDatabase } = require('../server/db');
const { CryptographicLedger } = require('../server/ledger');
const { BlockCareService } = require('../server/services/blockcare');

async function main() {
  const dataDir = path.resolve(__dirname, '..', '.data');
  const masterKey = loadOrCreateMasterKey(dataDir);
  const db = await createDatabase({ dataDir });
  const ledger = new CryptographicLedger(db, { dataDir });
  const service = new BlockCareService(db, ledger, masterKey);
  await service.init();

  const summary = await service.getDashboardSummary();
  console.log(`Database initialized (${db.engine})`);
  console.log(`  Clinics    : ${summary.clinics.length}`);
  console.log(`  Patients   : ${summary.kpis.totalPatients}`);
  console.log(`  Physicians : ${summary.kpis.availablePhysicians}`);
  console.log(`  Ledger     : ${summary.kpis.ledgerBlocks} blocks (valid=${summary.kpis.chainValid})`);
  await db.close();
}

main().catch((err) => {
  console.error('Database init failed:', err.message);
  process.exit(1);
});
