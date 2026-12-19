'use strict';

const crypto = require('node:crypto');

const ALLOWED_RESOURCE_TYPES = ['Patient', 'Encounter', 'Observation', 'MedicationRequest'];

const NW_NIGERIA_STATES = [
  'Kano',
  'Kaduna',
  'Katsina',
  'Sokoto',
  'Kebbi',
  'Zamfara',
  'Jigawa',
];

function generateId(prefix) {
  return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
}

function generateBlockCareId(state = 'Kano') {
  const codeMap = {
    Kano: 'KNO',
    Kaduna: 'KAD',
    Katsina: 'KTS',
    Sokoto: 'SOK',
    Kebbi: 'KEB',
    Zamfara: 'ZAM',
    Jigawa: 'JIG',
  };
  const stateCode = codeMap[state] || 'NWN';
  const num = crypto.randomInt(100000, 999999);
  return `BC-${stateCode}-${num}`;
}

function generateRxCode() {
  return `RX-${crypto.randomInt(100000, 999999)}`;
}

/**
 * Builds an HL7 FHIR R4 Patient resource.
 */
function buildFhirPatient(input) {
  const firstName = String(input.firstName || '').trim();
  const lastName = String(input.lastName || '').trim();
  const phone = String(input.phone || '').trim();

  if (!firstName || !lastName) {
    throw new Error('Patient firstName and lastName are required');
  }
  if (!phone) {
    throw new Error('Patient phone number is required for consent and SMS/USSD lookup');
  }

  const id = input.id || generateId('pat');
  const state = input.state || 'Kano';
  const blockcareId = input.blockcareId || generateBlockCareId(state);
  const genderMap = { male: 'male', female: 'female', other: 'other', unknown: 'unknown' };
  const gender = genderMap[String(input.gender || 'unknown').toLowerCase()] || 'unknown';

  const resource = {
    resourceType: 'Patient',
    id,
    meta: {
      profile: ['http://hl7.org/fhir/StructureDefinition/Patient'],
      versionId: '1',
      lastUpdated: input.enrolledAt || new Date().toISOString(),
    },
    identifier: [
      {
        use: 'official',
        system: 'https://blockcare.ng/ids/patient',
        value: blockcareId,
      },
    ],
    active: true,
    name: [
      {
        use: 'official',
        family: lastName,
        given: [firstName],
        text: `${firstName} ${lastName}`,
      },
    ],
    telecom: [
      { system: 'phone', value: phone, use: 'mobile' },
      ...(input.email ? [{ system: 'email', value: String(input.email).trim(), use: 'home' }] : []),
    ],
    gender,
    birthDate: input.birthDate || null,
    address: [
      {
        use: 'home',
        text: String(input.address || '').trim(),
        city: input.city || state,
        state,
        country: 'NG',
      },
    ],
    maritalStatus: input.maritalStatus
      ? { text: String(input.maritalStatus).trim() }
      : undefined,
    extension: [
      {
        url: 'https://blockcare.ng/fhir/StructureDefinition/registration-type',
        valueString: input.registrationType || 'New',
      },
      {
        url: 'https://blockcare.ng/fhir/StructureDefinition/occupation',
        valueString: input.occupation || '',
      },
      {
        url: 'https://blockcare.ng/fhir/StructureDefinition/payment-mode',
        valueString: input.paymentMode || 'Cash',
      },
    ],
  };

  if (input.nin) {
    resource.identifier.push({
      use: 'secondary',
      system: 'https://nimc.gov.ng/nin',
      value: String(input.nin).trim(),
    });
  }

  validateFhirResource(resource);
  return { resource, blockcareId };
}

/**
 * Builds an HL7 FHIR R4 Encounter resource (clinical consultation).
 */
function buildFhirEncounter(input) {
  if (!input.patientId) throw new Error('Encounter requires patientId');
  const id = input.id || generateId('enc');
  const now = input.recordedAt || new Date().toISOString();

  const resource = {
    resourceType: 'Encounter',
    id,
    meta: {
      profile: ['http://hl7.org/fhir/StructureDefinition/Encounter'],
      versionId: '1',
      lastUpdated: now,
    },
    status: input.status || 'finished',
    class: {
      system: 'http://terminology.hl7.org/CodeSystem/v3-ActCode',
      code: 'AMB',
      display: 'ambulatory',
    },
    subject: {
      reference: `Patient/${input.patientId}`,
    },
    participant: [
      {
        individual: {
          reference: `Practitioner/${input.physicianId || 'prac-unknown'}`,
          display: input.physicianName || 'Attending Physician',
        },
      },
    ],
    serviceProvider: {
      reference: `Organization/${input.clinicId || 'clinic-kano-1'}`,
      display: input.clinicName || 'BlockCare Clinic',
    },
    period: {
      start: now,
      end: now,
    },
    reasonCode: input.icd10Code
      ? [
          {
            coding: [
              {
                system: 'http://hl7.org/fhir/sid/icd-10',
                code: String(input.icd10Code).split(' - ')[0].trim(),
                display: String(input.icd10Code).trim(),
              },
            ],
            text: String(input.icd10Code).trim(),
          },
        ]
      : [],
    note: [
      ...(input.clerkingNotes
        ? [{ text: `Clerking Notes: ${String(input.clerkingNotes).trim()}` }]
        : []),
      ...(input.treatmentPlan
        ? [{ text: `Treatment Plan: ${String(input.treatmentPlan).trim()}` }]
        : []),
    ],
  };

  validateFhirResource(resource);
  return resource;
}

/**
 * Builds an HL7 FHIR R4 Observation resource (lab request / result / vitals).
 */
function buildFhirObservation(input) {
  if (!input.patientId) throw new Error('Observation requires patientId');
  if (!input.investigation) throw new Error('Observation requires investigation name');
  const id = input.id || generateId('obs');
  const now = input.recordedAt || new Date().toISOString();

  const resource = {
    resourceType: 'Observation',
    id,
    meta: {
      profile: ['http://hl7.org/fhir/StructureDefinition/Observation'],
      versionId: '1',
      lastUpdated: now,
    },
    status: input.status || 'registered',
    category: [
      {
        coding: [
          {
            system: 'http://terminology.hl7.org/CodeSystem/observation-category',
            code: 'laboratory',
            display: 'Laboratory',
          },
        ],
      },
    ],
    code: {
      text: String(input.investigation).trim(),
    },
    subject: {
      reference: `Patient/${input.patientId}`,
    },
    encounter: input.encounterId ? { reference: `Encounter/${input.encounterId}` } : undefined,
    effectiveDateTime: now,
    performer: [
      {
        reference: `Practitioner/${input.physicianId || 'prac-unknown'}`,
        display: input.physicianName || 'Attending Physician',
      },
    ],
    valueString: input.result || 'Requested / Pending',
    note: input.additionalNotes ? [{ text: String(input.additionalNotes).trim() }] : [],
    extension: input.amount
      ? [
          {
            url: 'https://blockcare.ng/fhir/StructureDefinition/lab-fee-ngn',
            valueString: String(input.amount).trim(),
          },
        ]
      : [],
  };

  validateFhirResource(resource);
  return resource;
}

/**
 * Builds an HL7 FHIR R4 MedicationRequest resource (e-prescription + SMS Rx Code).
 */
function buildFhirMedicationRequest(input) {
  if (!input.patientId) throw new Error('MedicationRequest requires patientId');
  if (!input.drugName) throw new Error('MedicationRequest requires drugName');
  const id = input.id || generateId('med');
  const now = input.recordedAt || new Date().toISOString();
  const rxCode = input.rxCode || generateRxCode();

  const dosageParts = [
    input.dosage ? `${input.dosage}` : null,
    input.route ? `via ${input.route}` : null,
    input.frequency ? `${input.frequency}` : null,
    input.duration ? `for ${input.duration} ${input.period || 'Days'}` : null,
  ].filter(Boolean);

  const resource = {
    resourceType: 'MedicationRequest',
    id,
    meta: {
      profile: ['http://hl7.org/fhir/StructureDefinition/MedicationRequest'],
      versionId: '1',
      lastUpdated: now,
    },
    identifier: [
      {
        use: 'official',
        system: 'https://blockcare.ng/ids/rx-code',
        value: rxCode,
      },
    ],
    status: input.status || 'active',
    intent: 'order',
    medicationCodeableConcept: {
      text: String(input.drugName).trim(),
    },
    subject: {
      reference: `Patient/${input.patientId}`,
    },
    encounter: input.encounterId ? { reference: `Encounter/${input.encounterId}` } : undefined,
    authoredOn: now,
    requester: {
      reference: `Practitioner/${input.physicianId || 'prac-unknown'}`,
      display: input.physicianName || 'Attending Physician',
    },
    dosageInstruction: [
      {
        text: dosageParts.join(' — ') || 'As directed',
        route: input.route ? { text: String(input.route).trim() } : undefined,
        timing: {
          code: { text: input.frequency || 'Once daily' },
          repeat: input.duration
            ? {
                duration: Number(input.duration) || 1,
                durationUnit: String(input.period || 'Days').toLowerCase(),
              }
            : undefined,
        },
        doseAndRate: input.dosage
          ? [{ doseQuantity: { unit: String(input.dosage).trim() } }]
          : undefined,
      },
    ],
  };

  validateFhirResource(resource);
  return { resource, rxCode };
}

function validateFhirResource(resource) {
  if (!resource || typeof resource !== 'object') {
    throw new Error('FHIR resource must be an object');
  }
  if (!ALLOWED_RESOURCE_TYPES.includes(resource.resourceType)) {
    throw new Error(`Unsupported FHIR resourceType: ${resource.resourceType}`);
  }
  if (!resource.id || typeof resource.id !== 'string') {
    throw new Error('FHIR resource must have a string id');
  }
  if (resource.resourceType === 'Patient') {
    if (!Array.isArray(resource.name) || resource.name.length === 0) {
      throw new Error('FHIR Patient requires at least one name');
    }
    if (!Array.isArray(resource.identifier) || resource.identifier.length === 0) {
      throw new Error('FHIR Patient requires an official BlockCare identifier');
    }
  } else {
    if (!resource.subject || !resource.subject.reference) {
      throw new Error(`FHIR ${resource.resourceType} requires subject.reference`);
    }
  }
  return true;
}

function buildFhirBundle(entries, type = 'collection') {
  return {
    resourceType: 'Bundle',
    id: generateId('bnd'),
    type,
    timestamp: new Date().toISOString(),
    total: entries.length,
    entry: entries.map((item) => ({
      fullUrl: `https://blockcare.ng/fhir/${item.resource.resourceType}/${item.resource.id}`,
      resource: item.resource,
      extension: [
        {
          url: 'https://blockcare.ng/fhir/StructureDefinition/ledger-anchor',
          extension: [
            { url: 'contentHash', valueString: item.contentHash },
            { url: 'ledgerBlockIndex', valueInteger: item.ledgerBlockIndex },
            { url: 'integrityVerified', valueBoolean: item.integrityVerified },
          ],
        },
      ],
    })),
  };
}

module.exports = {
  ALLOWED_RESOURCE_TYPES,
  NW_NIGERIA_STATES,
  generateId,
  generateBlockCareId,
  generateRxCode,
  buildFhirPatient,
  buildFhirEncounter,
  buildFhirObservation,
  buildFhirMedicationRequest,
  validateFhirResource,
  buildFhirBundle,
};
