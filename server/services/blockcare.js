'use strict';

const crypto = require('node:crypto');
const {
  encryptJson,
  decryptJson,
  sha256Hex,
  pseudonymize,
  hashSecret,
  verifySecret,
} = require('../crypto/encryption');
const {
  generateId,
  buildFhirPatient,
  buildFhirEncounter,
  buildFhirObservation,
  buildFhirMedicationRequest,
  buildFhirBundle,
} = require('../fhir/schemas');

function maskPhone(phone) {
  const clean = String(phone || '').trim();
  if (clean.length <= 4) return '****';
  return clean.slice(0, 4) + '****' + clean.slice(-3);
}

class BlockCareService {
  constructor(db, ledger, masterKey) {
    this.db = db;
    this.ledger = ledger;
    this.masterKey = masterKey;
  }

  async init() {
    await this.ledger.ensureGenesis();
    await this.seedNorthwestNigeriaData();
  }

  async seedNorthwestNigeriaData() {
    const clinicCount = await this.db.get('SELECT COUNT(*) AS count FROM clinics');
    if (clinicCount && Number(clinicCount.count) > 0) return;

    const now = new Date().toISOString();

    const clinics = [
      {
        id: 'clinic-kano-1',
        name: 'Kano Central Primary & Specialist Clinic',
        state: 'Kano',
        lga: 'Nassarawa LGA',
        address: '225 Malam Idi Street, Nassarawa, Kano',
      },
      {
        id: 'clinic-kaduna-1',
        name: 'Kaduna North Community Clinic',
        state: 'Kaduna',
        lga: 'Kaduna North',
        address: '42 Unguwar Rimi Road, Kaduna',
      },
      {
        id: 'clinic-zaria-1',
        name: 'Zaria HealthLink Medical Center',
        state: 'Kaduna',
        lga: 'Zaria',
        address: '18 Samaru Road, Zaria, Kaduna',
      },
    ];

    for (const c of clinics) {
      await this.db.query(
        'INSERT INTO clinics (id, name, state, lga, address, created_at) VALUES ($1,$2,$3,$4,$5,$6)',
        [c.id, c.name, c.state, c.lga, c.address, now]
      );
    }

    const staff = [
      {
        id: 'clerk-kano-1',
        role: 'clerk',
        full_name: 'Front Desk Officer (Kano)',
        specialty: 'Front Desk / Records Officer',
        license_no: 'BC-CLK-001',
        clinic_id: 'clinic-kano-1',
        avatar: 'images/faces/m1.png',
      },
      {
        id: 'doc-amira',
        role: 'physician',
        full_name: 'Dr. Amira Ibrahim',
        specialty: 'General Practitioner',
        license_no: 'MDCN-53275',
        clinic_id: 'clinic-kano-1',
        avatar: 'images/faces/f1.png',
      },
      {
        id: 'doc-ismail',
        role: 'physician',
        full_name: 'Dr. Ismail Hassan',
        specialty: 'General Practitioner',
        license_no: 'MDCN-53276',
        clinic_id: 'clinic-kano-1',
        avatar: 'images/faces/m1.png',
      },
      {
        id: 'doc-chioma',
        role: 'physician',
        full_name: 'Dr. Chioma Adebayo',
        specialty: 'Internal Medicine',
        license_no: 'MDCN-57457',
        clinic_id: 'clinic-kaduna-1',
        avatar: 'images/faces/f2.png',
      },
      {
        id: 'doc-emeka',
        role: 'physician',
        full_name: 'Dr. Emeka Okafor',
        specialty: 'Pediatrics',
        license_no: 'MDCN-23553',
        clinic_id: 'clinic-kaduna-1',
        avatar: 'images/faces/m2.png',
      },
      {
        id: 'doc-jamila',
        role: 'physician',
        full_name: 'Dr. Jamila Abdullahi',
        specialty: 'Obstetrics & Gynecology',
        license_no: 'MDCN-53252',
        clinic_id: 'clinic-zaria-1',
        avatar: 'images/faces/f3.png',
      },
      {
        id: 'doc-abdurrahim',
        role: 'physician',
        full_name: 'Abdurrahim Alhassan, RN',
        specialty: 'Public Health & Field Medicine',
        license_no: 'NMCN-44109',
        clinic_id: 'clinic-zaria-1',
        avatar: 'images/faces/m2.png',
      },
    ];

    for (const u of staff) {
      await this.db.query(
        `INSERT INTO users (id, role, full_name, specialty, license_no, clinic_id, avatar, available, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [u.id, u.role, u.full_name, u.specialty, u.license_no, u.clinic_id, u.avatar, 1, now]
      );
    }

    const seedPatients = [
      {
        firstName: 'Amina',
        lastName: 'Bello',
        gender: 'Female',
        birthDate: '1992-05-14',
        maritalStatus: 'Married',
        occupation: 'Trader',
        paymentMode: 'Cash',
        phone: '+2348031112201',
        email: 'amina.bello@example.ng',
        address: '225 Malam Idi Street, Sauna, Nassarawa LGA, Kano',
        state: 'Kano',
        clinicId: 'clinic-kano-1',
        pin: '1234',
        assignTo: 'doc-amira',
      },
      {
        firstName: 'Yusuf',
        lastName: 'Danladi',
        gender: 'Male',
        birthDate: '1986-11-02',
        maritalStatus: 'Married',
        occupation: 'Civil Servant',
        paymentMode: 'Bank Transfer',
        phone: '+2348031112202',
        address: '138 Hadejia Road, Yankaba, Kano',
        state: 'Kano',
        clinicId: 'clinic-kano-1',
        pin: '1234',
        assignTo: null,
      },
      {
        firstName: 'Hauwa',
        lastName: 'Sani',
        gender: 'Female',
        birthDate: '1998-03-21',
        maritalStatus: 'Single',
        occupation: 'Student',
        paymentMode: 'POS',
        phone: '+2348031112203',
        address: '345 Unguwar Rimi, Kaduna',
        state: 'Kaduna',
        clinicId: 'clinic-kaduna-1',
        pin: '1234',
        assignTo: 'doc-chioma',
      },
      {
        firstName: 'Ibrahim',
        lastName: 'Musa',
        gender: 'Male',
        birthDate: '1979-08-09',
        maritalStatus: 'Married',
        occupation: 'Farmer',
        paymentMode: 'Cash',
        phone: '+2348031112204',
        address: '14 Sabon Gari Market Road, Zaria, Kaduna',
        state: 'Kaduna',
        clinicId: 'clinic-zaria-1',
        pin: '1234',
        assignTo: 'doc-jamila',
      },
      {
        firstName: 'Zainab',
        lastName: 'Usman',
        gender: 'Female',
        birthDate: '2001-01-17',
        maritalStatus: 'Single',
        occupation: 'Tailor',
        paymentMode: 'Cash',
        phone: '+2348031112205',
        address: '19 Kofar Kaura Layout, Katsina',
        state: 'Katsina',
        clinicId: 'clinic-kano-1',
        pin: '1234',
        assignTo: null,
      },
    ];

    const created = [];
    for (const p of seedPatients) {
      const reg = await this.registerPatient(p, {
        actorId: 'clerk-kano-1',
        clinicId: p.clinicId,
      });
      created.push({ ...reg, assignTo: p.assignTo });
      if (p.assignTo) {
        await this.assignPhysician(reg.patient.patient_id, p.assignTo, {
          actorId: 'clerk-kano-1',
          clinicId: p.clinicId,
          autoGrantConsent: true,
        });
      }
    }

    // Seed one full clinical visit (Encounter + Observation + MedicationRequest) for Amina Bello
    if (created[0]) {
      await this.createClinicalVisit(
        {
          patientId: created[0].patient.patient_id,
          clerkingNotes: '2-day history of intermittent fever, chills, and mild headache. BP 118/76, Temp 38.4C.',
          treatmentPlan: 'Start ACT antimalarial therapy, oral hydration, review in 72 hours if fever persists.',
          icd10Code: 'B50.9 - Plasmodium falciparum malaria, unspecified',
          investigation: 'Malaria Rapid Diagnostic Test (RDT) & Full Blood Count',
          amount: '3500',
          additionalNotes: 'RDT Positive (+). PCV 36%.',
          drugName: 'Artemether-Lumefantrine 80/480mg',
          route: 'Oral',
          dosage: '1 tablet',
          frequency: '12 hourly',
          duration: '3',
          period: 'Days',
        },
        {
          actorId: 'doc-amira',
          clinicId: 'clinic-kano-1',
        }
      );
    }
  }

  async _storeEncryptedFhirResource({
    resource,
    patientId,
    clinicId,
    authorId,
    clientMutationId = null,
  }) {
    if (clientMutationId) {
      const dup = await this.db.get(
        'SELECT * FROM fhir_resources WHERE client_mutation_id = $1',
        [clientMutationId]
      );
      if (dup) {
        return {
          deduplicated: true,
          resourceId: dup.id,
          resourceType: dup.resource_type,
          contentHash: dup.content_hash,
          ledgerBlockIndex: dup.ledger_block_index,
        };
      }
    }

    const context = `${resource.resourceType}:${resource.id}`;
    const { encryptedPayload, iv, authTag, contentHash } = encryptJson(
      resource,
      this.masterKey,
      context
    );

    const patientPseudoId = pseudonymize(patientId, this.masterKey, 'patient');
    const ledgerEntry = await this.ledger.appendEvent({
      eventType: 'RECORD_ANCHORED',
      patientPseudoId,
      resourceId: resource.id,
      resourceType: resource.resourceType,
      payloadHash: contentHash,
      actorId: authorId,
      clinicId,
    });

    const now = new Date().toISOString();
    await this.db.query(
      `INSERT INTO fhir_resources (
        id, resource_type, patient_id, clinic_id, author_id, version_id,
        encrypted_payload, iv, auth_tag, content_hash, ledger_block_index,
        client_mutation_id, created_at, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [
        resource.id,
        resource.resourceType,
        patientId,
        clinicId,
        authorId,
        1,
        encryptedPayload,
        iv,
        authTag,
        contentHash,
        ledgerEntry.blockIndex,
        clientMutationId,
        now,
        now,
      ]
    );

    return {
      deduplicated: false,
      resourceId: resource.id,
      resourceType: resource.resourceType,
      contentHash,
      ledgerBlockIndex: ledgerEntry.blockIndex,
      ledgerBlockHash: ledgerEntry.blockHash,
    };
  }

  async _queueSms({ patientId, phoneMasked, channel = 'SMS', message, otpPreview = null }) {
    const id = generateId('msg');
    const now = new Date().toISOString();
    await this.db.query(
      `INSERT INTO sms_outbox (id, patient_id, phone_masked, channel, message, otp_preview, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [id, patientId, phoneMasked, channel, message, otpPreview, now]
    );
    return { id, patientId, phoneMasked, channel, message, otpPreview, createdAt: now };
  }

  async registerPatient(input, actor = {}) {
    const clinicId = actor.clinicId || input.clinicId || 'clinic-kano-1';
    const actorId = actor.actorId || 'clerk-kano-1';

    if (input.clientMutationId) {
      const dup = await this.db.get(
        'SELECT patient_id FROM fhir_resources WHERE client_mutation_id = $1',
        [input.clientMutationId]
      );
      if (dup) {
        const existingPatient = await this.db.get(
          'SELECT * FROM patient_index WHERE patient_id = $1',
          [dup.patient_id]
        );
        return { deduplicated: true, patient: existingPatient };
      }
    }

    const { resource, blockcareId } = buildFhirPatient(input);
    const patientId = resource.id;
    const phone = String(input.phone).trim();
    const phoneHash = pseudonymize(phone, this.masterKey, 'phone');
    const phoneMasked = maskPhone(phone);
    const pin = String(input.pin || '1234');
    const pinHash = hashSecret(pin, patientId);
    const now = new Date().toISOString();

    await this.db.query(
      `INSERT INTO patient_index (
        patient_id, blockcare_id, phone_hash, phone_masked, display_name,
        address_summary, state, clinic_id, assigned_physician_id,
        assignment_status, pin_hash, enrolled_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [
        patientId,
        blockcareId,
        phoneHash,
        phoneMasked,
        `${input.firstName.trim()} ${input.lastName.trim()}`,
        String(input.address || `${input.state || 'Kano'}, Nigeria`).trim(),
        input.state || 'Kano',
        clinicId,
        null,
        'Not Assigned',
        pinHash,
        now,
      ]
    );

    const anchor = await this._storeEncryptedFhirResource({
      resource,
      patientId,
      clinicId,
      authorId: actorId,
      clientMutationId: input.clientMutationId || null,
    });

    const sms = await this._queueSms({
      patientId,
      phoneMasked,
      channel: 'SMS',
      message: `Welcome to BlockCare NW Nigeria! Your ID is ${blockcareId}. Use your 4-digit PIN (default demo PIN: ${pin}) to approve doctor access via USSD/SMS.`,
    });

    const patientRow = await this.db.get(
      'SELECT * FROM patient_index WHERE patient_id = $1',
      [patientId]
    );

    return {
      deduplicated: false,
      patient: patientRow,
      fhirResource: resource,
      anchor,
      sms,
    };
  }

  async assignPhysician(patientId, physicianId, options = {}) {
    const patient = await this.db.get(
      'SELECT * FROM patient_index WHERE patient_id = $1',
      [patientId]
    );
    if (!patient) throw new Error('Patient not found');

    const physician = await this.db.get(
      "SELECT * FROM users WHERE id = $1 AND role = 'physician'",
      [physicianId]
    );
    if (!physician) throw new Error('Physician not found');

    await this.db.query(
      `UPDATE patient_index
       SET assigned_physician_id = $1, assignment_status = 'Assigned'
       WHERE patient_id = $2`,
      [physicianId, patientId]
    );

    // If assigned at the patient's enrolling clinic during intake (or autoGrantConsent),
    // record an active 24h intake consent grant on the ledger.
    let consent = null;
    if (options.autoGrantConsent || patient.clinic_id === physician.clinic_id) {
      consent = await this._createActiveConsent({
        patientId,
        physicianId,
        clinicId: physician.clinic_id,
        actorId: options.actorId || 'clerk-kano-1',
        durationHours: 24,
      });
    }

    return {
      patientId,
      physicianId,
      physicianName: physician.full_name,
      assignmentStatus: 'Assigned',
      consent,
    };
  }

  async _createActiveConsent({ patientId, physicianId, clinicId, actorId, durationHours = 24 }) {
    const id = generateId('cns');
    const now = new Date();
    const expiresAt = new Date(now.getTime() + durationHours * 3600 * 1000).toISOString();
    const patientPseudoId = pseudonymize(patientId, this.masterKey, 'patient');

    const ledgerEntry = await this.ledger.appendEvent({
      eventType: 'CONSENT_GRANTED',
      patientPseudoId,
      resourceId: id,
      resourceType: 'Consent',
      payloadHash: sha256Hex({
        consentId: id,
        physicianId,
        clinicId,
        expiresAt,
      }),
      actorId,
      clinicId,
      meta: { physicianId, expiresAt },
    });

    await this.db.query(
      `INSERT INTO consent_grants (
        id, patient_id, grantee_physician_id, clinic_id, scope, status,
        granted_at, expires_at, ledger_block_index, created_at
      ) VALUES ($1,$2,$3,$4,$5,'active',$6,$7,$8,$9)`,
      [
        id,
        patientId,
        physicianId,
        clinicId,
        'read_write_clinical',
        now.toISOString(),
        expiresAt,
        ledgerEntry.blockIndex,
        now.toISOString(),
      ]
    );

    return { id, status: 'active', expiresAt, ledgerBlockIndex: ledgerEntry.blockIndex };
  }

  async requestConsent({ patientId, physicianId, durationHours = 24 }) {
    const patient = await this.db.get(
      'SELECT * FROM patient_index WHERE patient_id = $1',
      [patientId]
    );
    if (!patient) throw new Error('Patient not found');

    const physician = await this.db.get(
      "SELECT * FROM users WHERE id = $1 AND role = 'physician'",
      [physicianId]
    );
    if (!physician) throw new Error('Physician not found');

    const clinic = await this.db.get('SELECT * FROM clinics WHERE id = $1', [physician.clinic_id]);

    const id = generateId('cns');
    const otp = String(crypto.randomInt(100000, 999999));
    const otpHash = hashSecret(otp, id);
    const now = new Date();
    const otpExpiresAt = new Date(now.getTime() + 15 * 60 * 1000).toISOString();
    const patientPseudoId = pseudonymize(patientId, this.masterKey, 'patient');

    const ledgerEntry = await this.ledger.appendEvent({
      eventType: 'CONSENT_REQUESTED',
      patientPseudoId,
      resourceId: id,
      resourceType: 'Consent',
      payloadHash: sha256Hex({ consentId: id, physicianId, clinicId: physician.clinic_id }),
      actorId: physicianId,
      clinicId: physician.clinic_id,
    });

    await this.db.query(
      `INSERT INTO consent_grants (
        id, patient_id, grantee_physician_id, clinic_id, scope, status,
        otp_hash, otp_expires_at, ledger_block_index, created_at
      ) VALUES ($1,$2,$3,$4,$5,'pending_otp',$6,$7,$8,$9)`,
      [
        id,
        patientId,
        physicianId,
        physician.clinic_id,
        'read_write_clinical',
        otpHash,
        otpExpiresAt,
        ledgerEntry.blockIndex,
        now.toISOString(),
      ]
    );

    const sms = await this._queueSms({
      patientId,
      phoneMasked: patient.phone_masked,
      channel: 'USSD',
      otpPreview: otp,
      message: `${physician.full_name} (${clinic ? clinic.name : physician.clinic_id}) requests ${durationHours}h access to your BlockCare records (${patient.blockcare_id}). Reply with OTP ${otp} or approve in USSD/Patient Portal.`,
    });

    return {
      consentId: id,
      status: 'pending_otp',
      otpPreview: otp,
      otpExpiresAt,
      ledgerBlockIndex: ledgerEntry.blockIndex,
      sms,
    };
  }

  async approveConsent({ consentId, otp = null, pin = null, durationHours = 24 }) {
    const grant = await this.db.get('SELECT * FROM consent_grants WHERE id = $1', [consentId]);
    if (!grant) throw new Error('Consent request not found');
    if (grant.status !== 'pending_otp') {
      throw new Error(`Consent request cannot be approved from status: ${grant.status}`);
    }

    const patient = await this.db.get(
      'SELECT * FROM patient_index WHERE patient_id = $1',
      [grant.patient_id]
    );

    let verified = false;
    if (otp && grant.otp_hash && verifySecret(otp, grant.id, grant.otp_hash)) {
      if (new Date(grant.otp_expires_at).getTime() < Date.now()) {
        throw new Error('OTP has expired');
      }
      verified = true;
    } else if (pin && patient && verifySecret(pin, patient.patient_id, patient.pin_hash)) {
      verified = true;
    }

    if (!verified) {
      throw new Error('Invalid OTP or patient USSD PIN');
    }

    const now = new Date();
    const expiresAt = new Date(now.getTime() + durationHours * 3600 * 1000).toISOString();
    const patientPseudoId = pseudonymize(grant.patient_id, this.masterKey, 'patient');

    const ledgerEntry = await this.ledger.appendEvent({
      eventType: 'CONSENT_GRANTED',
      patientPseudoId,
      resourceId: grant.id,
      resourceType: 'Consent',
      payloadHash: sha256Hex({
        consentId: grant.id,
        physicianId: grant.grantee_physician_id,
        expiresAt,
      }),
      actorId: `patient:${grant.patient_id}`,
      clinicId: grant.clinic_id,
      meta: { physicianId: grant.grantee_physician_id, expiresAt },
    });

    await this.db.query(
      `UPDATE consent_grants
       SET status = 'active', granted_at = $1, expires_at = $2, ledger_block_index = $3
       WHERE id = $4`,
      [now.toISOString(), expiresAt, ledgerEntry.blockIndex, grant.id]
    );

    return {
      consentId: grant.id,
      status: 'active',
      expiresAt,
      ledgerBlockIndex: ledgerEntry.blockIndex,
      ledgerBlockHash: ledgerEntry.blockHash,
    };
  }

  async revokeConsent({ consentId, actorId = 'patient' }) {
    const grant = await this.db.get('SELECT * FROM consent_grants WHERE id = $1', [consentId]);
    if (!grant) throw new Error('Consent grant not found');

    const now = new Date().toISOString();
    const patientPseudoId = pseudonymize(grant.patient_id, this.masterKey, 'patient');

    const ledgerEntry = await this.ledger.appendEvent({
      eventType: 'CONSENT_REVOKED',
      patientPseudoId,
      resourceId: grant.id,
      resourceType: 'Consent',
      payloadHash: sha256Hex({
        consentId: grant.id,
        physicianId: grant.grantee_physician_id,
        revokedAt: now,
      }),
      actorId,
      clinicId: grant.clinic_id,
      meta: { physicianId: grant.grantee_physician_id },
    });

    await this.db.query(
      `UPDATE consent_grants
       SET status = 'revoked', revoked_at = $1, ledger_block_index = $2
       WHERE id = $3`,
      [now, ledgerEntry.blockIndex, grant.id]
    );

    return {
      consentId: grant.id,
      status: 'revoked',
      revokedAt: now,
      ledgerBlockIndex: ledgerEntry.blockIndex,
    };
  }

  async hasActiveConsent(patientId, physicianId) {
    const grants = await this.db.all(
      `SELECT * FROM consent_grants
       WHERE patient_id = $1 AND grantee_physician_id = $2 AND status = 'active'`,
      [patientId, physicianId]
    );
    const now = Date.now();
    return grants.some((g) => g.expires_at && new Date(g.expires_at).getTime() > now);
  }

  async createClinicalVisit(input, actor = {}) {
    const patientId = input.patientId;
    const physicianId = actor.actorId || input.physicianId || 'doc-amira';
    const patient = await this.db.get(
      'SELECT * FROM patient_index WHERE patient_id = $1',
      [patientId]
    );
    if (!patient) throw new Error('Patient not found');

    const physician = await this.db.get('SELECT * FROM users WHERE id = $1', [physicianId]);
    const clinicId = actor.clinicId || (physician ? physician.clinic_id : patient.clinic_id);
    const clinic = await this.db.get('SELECT * FROM clinics WHERE id = $1', [clinicId]);

    // Enforce patient consent if physician does not have active consent
    const consented = await this.hasActiveConsent(patientId, physicianId);
    if (!consented) {
      const err = new Error('Active patient consent is required before adding clinical records');
      err.statusCode = 403;
      err.code = 'CONSENT_REQUIRED';
      throw err;
    }

    const recordedAt = input.recordedAt || new Date().toISOString();
    const createdResources = [];

    // 1. FHIR Encounter
    const encounter = buildFhirEncounter({
      patientId,
      physicianId,
      physicianName: physician ? physician.full_name : 'Attending Physician',
      clinicId,
      clinicName: clinic ? clinic.name : 'BlockCare Clinic',
      icd10Code: input.icd10Code,
      clerkingNotes: input.clerkingNotes,
      treatmentPlan: input.treatmentPlan,
      recordedAt,
    });
    const encAnchor = await this._storeEncryptedFhirResource({
      resource: encounter,
      patientId,
      clinicId,
      authorId: physicianId,
      clientMutationId: input.clientMutationId ? `${input.clientMutationId}:enc` : null,
    });
    createdResources.push({ resource: encounter, anchor: encAnchor });

    // 2. Optional FHIR Observation (Lab Request / Result)
    if (input.investigation && String(input.investigation).trim()) {
      const observation = buildFhirObservation({
        patientId,
        encounterId: encounter.id,
        physicianId,
        physicianName: physician ? physician.full_name : 'Attending Physician',
        investigation: input.investigation,
        amount: input.amount,
        additionalNotes: input.additionalNotes,
        recordedAt,
      });
      const obsAnchor = await this._storeEncryptedFhirResource({
        resource: observation,
        patientId,
        clinicId,
        authorId: physicianId,
        clientMutationId: input.clientMutationId ? `${input.clientMutationId}:obs` : null,
      });
      createdResources.push({ resource: observation, anchor: obsAnchor });
    }

    // 3. Optional FHIR MedicationRequest (Prescription + SMS Rx Code)
    let rxCode = null;
    let sms = null;
    if (input.drugName && String(input.drugName).trim()) {
      const medResult = buildFhirMedicationRequest({
        patientId,
        encounterId: encounter.id,
        physicianId,
        physicianName: physician ? physician.full_name : 'Attending Physician',
        drugName: input.drugName,
        route: input.route,
        dosage: input.dosage,
        frequency: input.frequency,
        duration: input.duration,
        period: input.period,
        recordedAt,
      });
      rxCode = medResult.rxCode;
      const medAnchor = await this._storeEncryptedFhirResource({
        resource: medResult.resource,
        patientId,
        clinicId,
        authorId: physicianId,
        clientMutationId: input.clientMutationId ? `${input.clientMutationId}:med` : null,
      });
      createdResources.push({ resource: medResult.resource, anchor: medAnchor });

      sms = await this._queueSms({
        patientId,
        phoneMasked: patient.phone_masked,
        channel: 'SMS',
        message: `BlockCare Rx ${rxCode}: ${input.drugName} (${input.dosage || ''} ${input.frequency || ''} x ${input.duration || ''} ${input.period || 'Days'}). Show code at any partner pharmacy.`,
      });
    }

    return {
      patientId,
      rxCode,
      sms,
      resources: createdResources,
    };
  }

  async verifyResourceIntegrity(resourceId) {
    const row = await this.db.get('SELECT * FROM fhir_resources WHERE id = $1', [resourceId]);
    if (!row) throw new Error('FHIR resource not found');

    const ledgerBlock = await this.db.get(
      'SELECT * FROM ledger_blocks WHERE block_index = $1',
      [row.ledger_block_index]
    );

    let decrypted = null;
    let decryptionOk = false;
    let recomputedHash = null;
    let error = null;

    try {
      const context = `${row.resource_type}:${row.id}`;
      decrypted = decryptJson(row.encrypted_payload, row.iv, row.auth_tag, this.masterKey, context);
      recomputedHash = sha256Hex(decrypted);
      decryptionOk = true;
    } catch (e) {
      error = `Ciphertext authentication failed (tampered payload or key mismatch): ${e.message}`;
    }

    const hashMatchesDb = decryptionOk && recomputedHash === row.content_hash;
    const hashMatchesLedger =
      decryptionOk && Boolean(ledgerBlock) && recomputedHash === ledgerBlock.payload_hash;

    return {
      resourceId: row.id,
      resourceType: row.resource_type,
      ledgerBlockIndex: row.ledger_block_index,
      verified: decryptionOk && hashMatchesDb && hashMatchesLedger,
      decryptionOk,
      hashMatchesDb,
      hashMatchesLedger,
      recomputedHash,
      anchoredHash: ledgerBlock ? ledgerBlock.payload_hash : null,
      error,
      resource: decrypted,
    };
  }

  async getPatientEverything(patientId, { actorRole = 'physician', actorId = 'doc-amira' } = {}) {
    const patient = await this.db.get(
      'SELECT * FROM patient_index WHERE patient_id = $1',
      [patientId]
    );
    if (!patient) throw new Error('Patient not found');

    if (actorRole === 'physician') {
      const allowed = await this.hasActiveConsent(patientId, actorId);
      if (!allowed) {
        const err = new Error(
          'Access denied: Patient has not granted active consent to this physician.'
        );
        err.statusCode = 403;
        err.code = 'CONSENT_REQUIRED';
        throw err;
      }
    }

    const rows = await this.db.all(
      'SELECT * FROM fhir_resources WHERE patient_id = $1 ORDER BY created_at DESC',
      [patientId]
    );

    const entries = [];
    for (const row of rows) {
      const check = await this.verifyResourceIntegrity(row.id);
      if (check.resource) {
        entries.push({
          resource: check.resource,
          contentHash: row.content_hash,
          ledgerBlockIndex: row.ledger_block_index,
          integrityVerified: check.verified,
        });
      }
    }

    // Record immutable read-access audit event on the ledger
    const patientPseudoId = pseudonymize(patientId, this.masterKey, 'patient');
    await this.ledger.appendEvent({
      eventType: 'RECORD_ACCESSED',
      patientPseudoId,
      resourceId: patientId,
      resourceType: 'Bundle',
      payloadHash: sha256Hex({ patientId, resourceCount: entries.length, actorRole }),
      actorId,
      clinicId: patient.clinic_id,
    });

    return {
      patient,
      bundle: buildFhirBundle(entries),
      allVerified: entries.every((e) => e.integrityVerified),
    };
  }

  async listPatients(physicianId = null) {
    const rows = await this.db.all(
      `SELECT p.*, c.name AS clinic_name, u.full_name AS assigned_physician_name
       FROM patient_index p
       LEFT JOIN clinics c ON c.id = p.clinic_id
       LEFT JOIN users u ON u.id = p.assigned_physician_id
       ORDER BY p.enrolled_at DESC`
    );

    const results = [];
    for (const row of rows) {
      const countRow = await this.db.get(
        'SELECT COUNT(*) AS count FROM fhir_resources WHERE patient_id = $1',
        [row.patient_id]
      );
      let consentActive = false;
      if (physicianId) {
        consentActive = await this.hasActiveConsent(row.patient_id, physicianId);
      }
      results.push({
        patientId: row.patient_id,
        blockcareId: row.blockcare_id,
        displayName: row.display_name,
        phoneMasked: row.phone_masked,
        addressSummary: row.address_summary,
        state: row.state,
        clinicId: row.clinic_id,
        clinicName: row.clinic_name,
        assignedPhysicianId: row.assigned_physician_id,
        assignedPhysicianName: row.assigned_physician_name,
        assignmentStatus: row.assignment_status,
        enrolledAt: row.enrolled_at,
        fhirResourceCount: Number(countRow ? countRow.count : 0),
        consentActive,
      });
    }
    return results;
  }

  async listPhysicians() {
    return this.db.all(
      `SELECT u.*, c.name AS clinic_name, c.state AS clinic_state
       FROM users u
       LEFT JOIN clinics c ON c.id = u.clinic_id
       WHERE u.role = 'physician'
       ORDER BY u.full_name ASC`
    );
  }

  async listClinics() {
    return this.db.all('SELECT * FROM clinics ORDER BY name ASC');
  }

  async listConsents(patientId = null) {
    const sql = patientId
      ? `SELECT g.*, p.display_name AS patient_name, p.blockcare_id, u.full_name AS physician_name, c.name AS clinic_name
         FROM consent_grants g
         LEFT JOIN patient_index p ON p.patient_id = g.patient_id
         LEFT JOIN users u ON u.id = g.grantee_physician_id
         LEFT JOIN clinics c ON c.id = g.clinic_id
         WHERE g.patient_id = $1
         ORDER BY g.created_at DESC`
      : `SELECT g.*, p.display_name AS patient_name, p.blockcare_id, u.full_name AS physician_name, c.name AS clinic_name
         FROM consent_grants g
         LEFT JOIN patient_index p ON p.patient_id = g.patient_id
         LEFT JOIN users u ON u.id = g.grantee_physician_id
         LEFT JOIN clinics c ON c.id = g.clinic_id
         ORDER BY g.created_at DESC`;
    return patientId ? this.db.all(sql, [patientId]) : this.db.all(sql);
  }

  async listSmsOutbox(limit = 30) {
    return this.db.all('SELECT * FROM sms_outbox ORDER BY created_at DESC LIMIT $1', [limit]);
  }

  async getDashboardSummary(physicianId = 'doc-amira') {
    const [patients, physicians, clinics, encountersRow, activeConsentsRow, chain] =
      await Promise.all([
        this.listPatients(physicianId),
        this.listPhysicians(),
        this.listClinics(),
        this.db.get("SELECT COUNT(*) AS count FROM fhir_resources WHERE resource_type = 'Encounter'"),
        this.db.get("SELECT COUNT(*) AS count FROM consent_grants WHERE status = 'active'"),
        this.ledger.verifyChainIntegrity(),
      ]);

    const resourceCounts = await this.db.all(
      'SELECT resource_type, COUNT(*) AS count FROM fhir_resources GROUP BY resource_type'
    );

    return {
      kpis: {
        totalPatients: patients.length,
        totalEncounters: Number(encountersRow ? encountersRow.count : 0),
        availablePhysicians: physicians.length,
        activeConsents: Number(activeConsentsRow ? activeConsentsRow.count : 0),
        ledgerBlocks: chain.blockCount,
        chainValid: chain.valid,
      },
      resourceCounts,
      clinics,
      patients,
      physicians,
      ledger: chain,
      storageEngine: this.db.engine,
    };
  }

  async verifyAllResources() {
    const chain = await this.ledger.verifyChainIntegrity();
    const rows = await this.db.all('SELECT id FROM fhir_resources ORDER BY created_at ASC');
    const checks = [];
    for (const r of rows) {
      const check = await this.verifyResourceIntegrity(r.id);
      checks.push({
        resourceId: check.resourceId,
        resourceType: check.resourceType,
        ledgerBlockIndex: check.ledgerBlockIndex,
        verified: check.verified,
        error: check.error,
      });
    }
    return {
      chain,
      resourcesChecked: checks.length,
      allResourcesValid: checks.every((c) => c.verified),
      checks,
    };
  }

  /**
   * Idempotently processes queued offline mutations sent by the PWA Service Worker / IndexedDB sync engine.
   */
  async processSyncBatch(mutations = []) {
    const results = [];
    for (const item of mutations) {
      try {
        const { clientMutationId, type, payload, actor } = item;
        if (type === 'REGISTER_PATIENT') {
          const out = await this.registerPatient({ ...payload, clientMutationId }, actor);
          results.push({ clientMutationId, ok: true, deduplicated: out.deduplicated, result: out });
        } else if (type === 'CLINICAL_VISIT') {
          const out = await this.createClinicalVisit({ ...payload, clientMutationId }, actor);
          results.push({ clientMutationId, ok: true, result: out });
        } else if (type === 'ASSIGN_PHYSICIAN') {
          const out = await this.assignPhysician(payload.patientId, payload.physicianId, actor);
          results.push({ clientMutationId, ok: true, result: out });
        } else {
          results.push({
            clientMutationId,
            ok: false,
            error: `Unsupported offline mutation type: ${type}`,
          });
        }
      } catch (err) {
        results.push({
          clientMutationId: item.clientMutationId,
          ok: false,
          error: err.message,
          code: err.code || null,
        });
      }
    }
    return { processed: results.length, results };
  }
}

module.exports = { BlockCareService };
