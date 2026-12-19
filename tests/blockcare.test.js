'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');

const { encryptJson, decryptJson, loadOrCreateMasterKey } = require('../server/crypto/encryption');
const { createApp } = require('../server/index');
const { compileContract } = require('../scripts/compile-contract');
const { EvmLedgerRelayer, toBytes32Hex } = require('../server/ledger/evm');
const { CryptographicLedger } = require('../server/ledger');
const { SqliteAdapter } = require('../server/db/sqlite');

function createTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'blockcare-test-'));
}

test('AES-256-GCM encryption round-trip and ciphertext tamper rejection', () => {
  const dir = createTempDir();
  try {
    const key = loadOrCreateMasterKey(dir);
    const payload = { resourceType: 'Patient', id: 'pat-1', name: [{ text: 'Amina Bello' }] };
    const enc = encryptJson(payload, key, 'Patient:pat-1');

    const dec = decryptJson(enc.encryptedPayload, enc.iv, enc.authTag, key, 'Patient:pat-1');
    assert.deepEqual(dec, payload);

    // Tamper with ciphertext byte
    const tamperedBuf = Buffer.from(enc.encryptedPayload, 'base64');
    tamperedBuf[0] ^= 0xff;
    assert.throws(() => {
      decryptJson(tamperedBuf.toString('base64'), enc.iv, enc.authTag, key, 'Patient:pat-1');
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('End-to-end FHIR encryption, consent lifecycle, tamper detection, offline sync, and PWA HTTP routes', async () => {
  const dir = createTempDir();
  const { server, db, ledger, service } = await createApp({
    dataDir: dir,
    dbPath: path.join(dir, 'test.sqlite'),
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. PWA shell assets + health endpoint
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.status, 'ok');
    assert.equal(health.fhirVersion, 'R4');
    assert.equal(health.ledger.valid, true);

    for (const staticPath of [
      '/index.html',
      '/manifest.webmanifest',
      '/sw.js',
      '/js/blockcare-offline.js',
      '/js/blockcare-app.js',
      '/pages/ledger/audit-consent.html',
    ]) {
      const r = await fetch(`${baseUrl}${staticPath}`);
      assert.equal(r.status, 200, `Expected 200 for ${staticPath}`);
    }

    // Ensure server source, .env secrets, scripts, and internal files are blocked from static serving
    for (const blockedPath of [
      '/server/index.js',
      '/.env',
      '/.env.example',
      '/.data/master.key',
      '/package.json',
      '/scripts/init-db.js',
      '/deploy/blockcare.service',
    ]) {
      const forbidden = await fetch(`${baseUrl}${blockedPath}`);
      assert.equal(forbidden.status, 403, `Expected 403 for ${blockedPath}`);
    }

    // 2. Register a new patient (FHIR Patient encrypted + anchored)
    const regRes = await fetch(`${baseUrl}/api/fhir/Patient`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-BlockCare-Role': 'clerk' },
      body: JSON.stringify({
        firstName: 'Sadiq',
        lastName: 'Abdullahi',
        gender: 'Male',
        birthDate: '1990-07-04',
        phone: '+2348039998877',
        address: '12 Zoo Road, Kano',
        state: 'Kano',
        pin: '4321',
      }),
    });
    assert.equal(regRes.status, 201);
    const reg = await regRes.json();
    assert.equal(reg.fhirResource.resourceType, 'Patient');
    assert.match(reg.patient.blockcare_id, /^BC-KNO-\d{6}$/);
    const patientId = reg.patient.patient_id;

    // 3. Cross-clinic physician (Dr. Chioma in Kaduna) MUST be denied before consent
    const deniedRes = await fetch(
      `${baseUrl}/api/fhir/Patient/${patientId}/$everything?role=physician&actorId=doc-chioma`
    );
    assert.equal(deniedRes.status, 403);
    const deniedBody = await deniedRes.json();
    assert.equal(deniedBody.code, 'CONSENT_REQUIRED');

    // 4. Request OTP consent -> Approve with OTP -> Access granted!
    const consentReqRes = await fetch(`${baseUrl}/api/consent/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ patientId, physicianId: 'doc-chioma' }),
    });
    assert.equal(consentReqRes.status, 201);
    const consentReq = await consentReqRes.json();
    assert.equal(consentReq.status, 'pending_otp');
    assert.match(consentReq.otpPreview, /^\d{6}$/);

    const approveRes = await fetch(`${baseUrl}/api/consent/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ consentId: consentReq.consentId, otp: consentReq.otpPreview }),
    });
    assert.equal(approveRes.status, 200);
    const approved = await approveRes.json();
    assert.equal(approved.status, 'active');

    // 5. Consented physician records Encounter + Observation + MedicationRequest
    const visitRes = await fetch(`${baseUrl}/api/fhir/clinical-visit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-BlockCare-Role': 'physician',
        'X-BlockCare-Actor': 'doc-chioma',
        'X-BlockCare-Clinic': 'clinic-kaduna-1',
      },
      body: JSON.stringify({
        patientId,
        clerkingNotes: 'Persistent dry cough for 5 days, afebrile.',
        treatmentPlan: 'Supportive care and amoxicillin course.',
        icd10Code: 'J06.9 - Acute upper respiratory infection',
        investigation: 'Sputum Microscopy',
        amount: '2500',
        drugName: 'Amoxicillin 500mg',
        route: 'Oral',
        dosage: '1 capsule',
        frequency: '8 hourly',
        duration: '5',
        period: 'Days',
      }),
    });
    assert.equal(visitRes.status, 201);
    const visit = await visitRes.json();
    assert.equal(visit.resources.length, 3);
    assert.match(visit.rxCode, /^RX-\d{6}$/);

    // 6. Fetch FHIR $everything Bundle and confirm all resources verify cleanly
    const bundleRes = await fetch(
      `${baseUrl}/api/fhir/Patient/${patientId}/$everything?role=physician&actorId=doc-chioma`
    );
    assert.equal(bundleRes.status, 200);
    const bundleData = await bundleRes.json();
    assert.equal(bundleData.bundle.resourceType, 'Bundle');
    assert.equal(bundleData.bundle.total, 4); // Patient + Encounter + Observation + MedicationRequest
    assert.equal(bundleData.allVerified, true);

    // 7. Revoke consent -> physician access immediately blocked again
    const revokeRes = await fetch(`${baseUrl}/api/consent/revoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ consentId: consentReq.consentId }),
    });
    assert.equal(revokeRes.status, 200);
    const blockedAfterRevoke = await fetch(
      `${baseUrl}/api/fhir/Patient/${patientId}/$everything?role=physician&actorId=doc-chioma`
    );
    assert.equal(blockedAfterRevoke.status, 403);

    // 8. Offline sync batch idempotency: replaying same clientMutationId twice does NOT duplicate
    const mutation = {
      clientMutationId: 'mut-offline-test-001',
      type: 'REGISTER_PATIENT',
      actor: { actorRole: 'clerk', actorId: 'clerk-kano-1', clinicId: 'clinic-kano-1' },
      payload: {
        firstName: 'Bala',
        lastName: 'Garba',
        gender: 'Male',
        phone: '+2348035554433',
        address: '7 Katsina Road, Kano',
        state: 'Kano',
      },
    };
    const sync1 = await (
      await fetch(`${baseUrl}/api/sync/batch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mutations: [mutation] }),
      })
    ).json();
    assert.equal(sync1.results[0].ok, true);
    assert.equal(sync1.results[0].deduplicated, false);

    const sync2 = await (
      await fetch(`${baseUrl}/api/sync/batch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mutations: [mutation] }),
      })
    ).json();
    assert.equal(sync2.results[0].ok, true);
    assert.equal(sync2.results[0].deduplicated, true);

    // 9. Full ledger + off-chain integrity audit passes before tampering
    const auditBefore = await service.verifyAllResources();
    assert.equal(auditBefore.chain.valid, true);
    assert.equal(auditBefore.allResourcesValid, true);

    // 10. Simulate direct database tampering on an encrypted FHIR record -> MUST be caught!
    const encounterId = visit.resources[0].resource.id;
    await db.query(
      "UPDATE fhir_resources SET content_hash = 'deadbeef' WHERE id = $1",
      [encounterId]
    );
    const tamperCheck = await service.verifyResourceIntegrity(encounterId);
    assert.equal(tamperCheck.verified, false);
    assert.equal(tamperCheck.hashMatchesDb, false);

    // 11. Simulate direct tampering on the ledger chain itself -> MUST be caught!
    await db.query(
      "UPDATE ledger_blocks SET payload_hash = '0000tampered' WHERE block_index = 1"
    );
    const chainAfterTamper = await ledger.verifyChainIntegrity();
    assert.equal(chainAfterTamper.valid, false);
    assert.ok(chainAfterTamper.errors.length > 0);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('BlockCareLedger.sol compiles cleanly and EVM relayer anchors record & consent events', async () => {
  const artifact = compileContract();
  assert.equal(artifact.contractName, 'BlockCareLedger');
  assert.ok(artifact.bytecode.startsWith('0x') && artifact.bytecode.length > 200);

  const fnNames = artifact.abi.filter((x) => x.type === 'function').map((x) => x.name);
  for (const expected of [
    'anchorRecord',
    'grantConsent',
    'revokeConsent',
    'hasActiveConsent',
    'verifyRecord',
  ]) {
    assert.ok(fnNames.includes(expected), `Missing ABI function: ${expected}`);
  }

  // Test EVM relayer invocation with an in-memory mock contract matching the compiled ABI
  const calls = [];
  const relayer = new EvmLedgerRelayer({
    rpcUrl: '',
    contractAddress: '',
    privateKey: '',
  });
  relayer.enabled = true;
  relayer.network = 'base-sepolia';
  relayer.contractAddress = '0x1111111111111111111111111111111111111111';
  relayer.contract = {
    async anchorRecord(patientPseudoId, resourceIdHash, contentHash, resourceType, clinicIdHash) {
      calls.push({ fn: 'anchorRecord', patientPseudoId, resourceIdHash, contentHash, resourceType, clinicIdHash });
      return { hash: '0x' + 'a'.repeat(64) };
    },
    async grantConsent(patientPseudoId, physicianIdHash, expiresUnix) {
      calls.push({ fn: 'grantConsent', patientPseudoId, physicianIdHash, expiresUnix });
      return { hash: '0x' + 'b'.repeat(64) };
    },
    async revokeConsent(patientPseudoId, physicianIdHash) {
      calls.push({ fn: 'revokeConsent', patientPseudoId, physicianIdHash });
      return { hash: '0x' + 'c'.repeat(64) };
    },
    async verifyRecord(resourceIdHash, contentHash) {
      return calls.some(
        (c) => c.fn === 'anchorRecord' && c.resourceIdHash === resourceIdHash && c.contentHash === contentHash
      );
    },
  };

  const dir = createTempDir();
  const db = new SqliteAdapter(':memory:');
  try {
    const ledger = new CryptographicLedger(db, { dataDir: dir, evmRelayer: relayer });
    const rec = await ledger.appendEvent({
      eventType: 'RECORD_ANCHORED',
      patientPseudoId: '1'.repeat(64),
      resourceId: 'enc-001',
      resourceType: 'Encounter',
      payloadHash: '2'.repeat(64),
      actorId: 'doc-amira',
      clinicId: 'clinic-kano-1',
    });
    assert.equal(rec.onchainTxHash, '0x' + 'a'.repeat(64));

    const grant = await ledger.appendEvent({
      eventType: 'CONSENT_GRANTED',
      patientPseudoId: '1'.repeat(64),
      resourceId: 'cns-001',
      resourceType: 'Consent',
      payloadHash: '3'.repeat(64),
      actorId: 'patient:pat-1',
      clinicId: 'clinic-kano-1',
      meta: { physicianId: 'doc-chioma', expiresAt: new Date(Date.now() + 3600 * 1000).toISOString() },
    });
    assert.equal(grant.onchainTxHash, '0x' + 'b'.repeat(64));

    const verify = await relayer.verifyRecordOnChain('enc-001', '2'.repeat(64));
    assert.equal(verify.checked, true);
    assert.equal(verify.verified, true);
    assert.equal(toBytes32Hex('2'.repeat(64)), '0x' + '2'.repeat(64));
  } finally {
    await db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

