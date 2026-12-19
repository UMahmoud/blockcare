# BlockCare White Paper
### Offline-First Interoperable Clinical Records with Verifiable On-Chain Consent for Northwest Nigeria

**Tagline:** *Technology for Trust, Care for You*  
**Version:** 2.0 (Live Pilot Architecture — Base Sepolia & PostgreSQL Verified)  
**Team:** Salim Suleiman (Founder/CEO) · Uthman Mahmood (CTO) · Abdurrahim Alhassan, RN, RM, RPHN (Consultant/CIO)  
**Target Region:** Northwest Nigeria (Kano, Kaduna, Katsina, Sokoto, Kebbi, Zamfara, Jigawa)  
**Contact:** `saleemsuleiman02@gmail.com` · **Repository:** `https://github.com/UMahmoud/blockcare` (branch `stable`)

---

## 1. Executive Summary

Healthcare facilities across Northwest Nigeria—home to roughly **49 million residents**—still operate predominantly on paper folders and isolated local record systems. When a patient moves from a primary clinic in Kano to a specialist center in Kaduna or visits a neighborhood pharmacy, their diagnostic history, allergies, lab results, and prior prescriptions rarely travel with them. The consequences are tangible: repeated laboratory tests, delayed emergency care, preventable medication errors, and long clinic waiting times.

**BlockCare** solves this problem through a pragmatic, patient-centric clinical platform aligned with the WHO Alma-Ata principles of accessible, available, affordable, acceptable, and appropriate care. Rather than attempting to store raw medical records on a public blockchain—an approach that is slow, expensive, and incompatible with medical privacy law—BlockCare implements a **three-pillar hybrid architecture**:

1. **Off-Chain Encrypted HL7 FHIR R4 Clinical Store (PostgreSQL):** All clinical records (`Patient`, `Encounter`, `Observation`, `MedicationRequest`) are structured to international HL7 FHIR R4 standards and encrypted at rest using **AES-256-GCM** with per-resource **HKDF-SHA256** derived keys.
2. **Lightweight Zero-PII On-Chain Ledger (Base L2 EVM + Ed25519 Audit Chain):** Only pseudonymous patient identifiers, deterministic **SHA-256** content hashes, and timestamped patient consent events are anchored to our Solidity smart contract (`BlockCareLedger.sol`), already deployed and verified live on **Base Sepolia** (`0x3Aa8E60F315595BeffE9D00C2151CED8A07c0D6b`). Clinicians and patients never touch crypto wallets or pay gas fees.
3. **Offline-First Progressive Web App (PWA) + SMS/USSD Inclusion:** Built for real clinic conditions where power and internet drop unpredictably, the BlockCare web app auto-saves drafts and queues writes locally in **IndexedDB** via a Service Worker, syncing idempotently on reconnect. Patients without smartphones control cross-clinic access and receive prescription codes (`RX-XXXXXX`) via **SMS and USSD**.

---

## 2. The Problem in Northwest Nigeria

Field observations and public health data across Northwest Nigeria highlight four interlocking bottlenecks:

- **Paper Dependency & Data Loss:** Physical patient folders deteriorate, get misfiled, or remain locked inside a single hospital cabinet—forcing patients to retell complex histories from memory.
- **Zero Cross-Clinic Interoperability:** Private clinics, secondary hospitals, pharmacies, and tertiary referral centers (such as AKTH in Kano and ABUTH in Zaria) cannot seamlessly exchange structured diagnostic or prescription data.
- **Unreliable Infrastructure & Smartphone Exclusion:** Standard cloud-only EMRs freeze when clinic Wi-Fi drops, while smartphone-only patient apps exclude low-income and rural patients who rely on basic feature phones.
- **Privacy, Trust & Compliance Risks:** Unencrypted local spreadsheets and informal WhatsApp sharing of lab photos expose sensitive patient data in violation of the **Nigeria Data Protection Act (NDPA 2023)**, with no audit trail showing who accessed a patient's file.

---

## 3. System Architecture: Why Hybrid Beats "All-On-Chain"

Earlier blockchain healthcare proposals often failed in clinical deployment because they attempted to store clinical PDFs or patient names directly on a blockchain or public IPFS. BlockCare separates **interoperable clinical storage** from **cryptographic trust**:

```text
[Clinic Browser PWA: HTML5 + Service Worker + IndexedDB]
       │  HTTP JSON (fetch /api/...) — queues locally when offline
       ▼
[Node.js Backend API & Gasless Relayer]
       │  1. Validates HL7 FHIR R4 schema (Patient / Encounter / Observation / MedicationRequest)
       │  2. Enforces active patient consent before cross-clinic read or write
       │  3. Computes canonical SHA-256 hash & encrypts payload (AES-256-GCM + HKDF-SHA256)
       ├──────────────────────────────────────────────┐
       ▼                                              ▼
[PostgreSQL 18 Off-Chain Clinical DB]       [Base L2 EVM + Ed25519 Audit Chain]
• Encrypted FHIR R4 ciphertext              • STRICTLY ZERO PII ON-CHAIN
• Masked patient lookup index               • HMAC pseudonymous patient ID
• OTP-verified consent grants               • SHA-256 FHIR content hash
• SMS / USSD notification outbox            • Timestamped consent grant / revoke tx
```

### 3.1 Off-Chain Encrypted HL7 FHIR R4 Database
Interoperability in healthcare comes from standardized clinical data models, not blockchain alone. BlockCare stores four core **HL7 FHIR R4** resources in PostgreSQL:
- **`Patient`**: Demographics, BlockCare ID (`BC-KNO-XXXXXX`), phone hash, optional NIN, payment mode, and state/LGA address.
- **`Encounter`**: Clinical consultation clerking notes, treatment plans, attending practitioner, facility, and **ICD-10** diagnosis codes.
- **`Observation`**: Laboratory test orders, findings, and fee metadata linked to the consultation encounter.
- **`MedicationRequest`**: Structured dosage, route, frequency, duration, and a short **SMS Rx Code** (`RX-XXXXXX`) verifiable at partner pharmacies.

Any authorized clinic can export a patient's full interoperable **FHIR R4 `$everything` Bundle**, with every entry verified against its anchored ledger hash before display.

### 3.2 Lightweight On-Chain Cryptographic Layer (`BlockCareLedger.sol`)
Every clinical record creation and every patient consent event produces two cryptographic proofs:
1. A local **Ed25519-signed SHA-256 hash chain** stored in an append-only `ledger_blocks` table for instant millisecond verification even during internet outages.
2. A live **Base L2 EVM smart contract transaction** (`contracts/BlockCareLedger.sol`) broadcast by BlockCare's gas-sponsored backend relayer using `ethers` v6 + `NonceManager`.

The smart contract exposes five clean primitives—storing **zero personal identifiable information (PII)**:
- `anchorRecord(patientPseudoId, resourceIdHash, contentHash, resourceType, clinicIdHash)`
- `grantConsent(patientPseudoId, physicianIdHash, expiresAt)`
- `revokeConsent(patientPseudoId, physicianIdHash)`
- `hasActiveConsent(patientPseudoId, physicianIdHash)`
- `verifyRecord(resourceIdHash, contentHash)`

If anyone alters even a single byte of an encrypted medical record in PostgreSQL—or tampers with a ledger block—BlockCare's **Tamper-Detection Audit** detects the mismatch immediately via AES-GCM authentication tags, SHA-256 hash comparison, Ed25519 signature checks, and on-chain `verifyRecord()`.

### 3.3 Offline-First Progressive Web App (PWA)
Clinics in Northwest Nigeria cannot pause triage when mobile broadband drops. BlockCare ships as an installable **PWA**:
- **Service Worker (`sw.js`)**: Pre-caches the entire clinical UI shell and applies network-first caching on read APIs so staff can still launch the app and browse cached directories offline.
- **IndexedDB Auto-Drafts & Sync Queue (`blockcare-offline.js`)**: Every keystroke in patient registration and consultation forms is saved locally. Offline submissions are queued with a unique `clientMutationId` and replayed idempotently via `POST /api/sync/batch` once connectivity returns—preventing duplicate patient or visit records.

---

## 4. Phase 1 Operational Model: Three Focused Roles

To deliver rapid clinic adoption rather than stalling on over-scoped complexity, Phase 1 focuses on **three essential roles**:

1. **Front Desk / Records Clerk:** Registers patients (generating a unique `BC-<STATE>-XXXXXX` ID and 4-digit patient USSD PIN), assigns patients to clinic physicians, and manages check-in even during internet drops.
2. **Physician / Clinician:** Views consent-authorized patient FHIR history, records ICD-10 consultations, orders lab investigations, and issues e-prescriptions that automatically dispatch an **SMS Rx Code** to the patient.
3. **Patient (SMS / USSD Portal — No Smartphone Required):** Receives an SMS/USSD prompt whenever a physician at a new clinic requests access (e.g., *"Dr. Chioma Adebayo at Kaduna North Clinic requests 24h access to your records. Reply with OTP or approve with your 4-digit PIN"*), can revoke access at any time, and can inspect their verifiable audit trail.

---

## 5. Live Working Prototype & Verification Results

Unlike purely conceptual proposals, BlockCare's Phase 1 technical core is **implemented, live-tested, and verifiable today**:

| Verification Milestone | Status | Evidence |
| :--- | :--- | :--- |
| Full-stack Node.js v22 + PostgreSQL 18 + Offline PWA | **Completed** | Branch `stable` on `github.com/UMahmoud/blockcare` |
| Solidity `BlockCareLedger.sol` compiled (`solc 0.8.39`) | **Completed** | 3,544 bytes bytecode, 15 ABI entries, zero warnings |
| Live Base Sepolia Smart Contract Deployment | **Completed** | `0x3Aa8E60F315595BeffE9D00C2151CED8A07c0D6b` |
| Live PostgreSQL + On-Chain Record Anchoring | **Verified** | 8 encrypted FHIR resources, 12 Ed25519 blocks, 11 Base Sepolia txs |
| Live On-Chain `verifyRecord()` Check | **Verified** | Returned `{ checked: true, verified: true }` on Base Sepolia |
| Automated Security & Sync Test Suite (`npm test`) | **3/3 Passing** | Tests AES-GCM tamper rejection, 403 consent enforcement, idempotent offline sync, and DB/chain tamper detection |

**Public BaseScan Verification:**  
Contract: `https://sepolia.basescan.org/address/0x3Aa8E60F315595BeffE9D00C2151CED8A07c0D6b`  
Sample Anchored Transaction: `https://sepolia.basescan.org/tx/0x82398f10822ee3d73f51bd7909e898e16d83e4f40d7c6b390fc79219de8796e6`

---

## 6. Security, Privacy & NDPA 2023 Compliance

- **Zero PII On-Chain:** Names, addresses, diagnoses, and phone numbers never touch the blockchain. Patient IDs are transformed via keyed HMAC-SHA256 before anchoring.
- **Envelope Encryption at Rest:** Clinical JSON payloads are encrypted with AES-256-GCM using HKDF-derived per-resource keys and Additional Authenticated Data (AAD) bound to each resource type and ID.
- **Right to Amend & Purge:** Because clinical data resides off-chain in PostgreSQL, BlockCare can comply with NDPA 2023 amendment/erasure orders and key rotation without breaking the immutable on-chain integrity proof.
- **Explicit Time-Bound Consent:** Cross-clinic physician access defaults to **denied (HTTP 403)** until the patient approves via OTP or USSD PIN, and every grant/revocation/read is permanently logged.

---

## 7. Cost Structure & ₦5,000,000 Pilot Budget

Using Base L2 (sub-cent transaction fees: ~$0.0005–$0.002/tx) instead of heavy consortium infrastructure (such as Hyperledger Fabric clusters costing $150–$300+/month) keeps operating costs sustainable for Nigerian clinics:

| Budget Category (12-Month Pilot: 1–3 Clinics) | Estimated Cost (NGN) | Scope & Rationale |
| :--- | :--- | :--- |
| VPS Hosting + Managed/Local PostgreSQL + Base L2 Gas | **₦600,000 – ₦1,000,000** | ~$25–$60/mo total infra for up to 10,000 visits/mo |
| Transactional SMS Gateway (Termii / Africa's Talking) | **₦300,000 – ₦400,000** | ~5,000 SMS/mo (registration, OTP consent, Rx codes) |
| Shared USSD Short Code (Months 4–12) | **₦1,000,000 – ₦1,500,000** | Avoids $1.5k–$5k dedicated USSD setup in Phase 1 |
| NDPA Legal Review, Domain/SSL, Clinic Onboarding & Training | **₦1,000,000 – ₦1,500,000** | Hardware backup Wi-Fi/tablets, staff training, compliance |
| **Total 12-Month Pilot Requirement** | **₦2,900,000 – ₦4,400,000** | Comfortably fits inside the **₦5,000,000** seed ask with contingency |

---

## 8. Phased Implementation Roadmap

- **Phase 1 (Months 1–4) — Live 2-Clinic Pilot (Kano & Kaduna):** Deploy BlockCare PWA to VPS + custom domain with HTTPS, integrate live Termii/Africa's Talking SMS OTP & Rx codes, and onboard 1–3 private/secondary clinics + 1 partner pharmacy using the 3-role workflow.
- **Phase 2 (Months 5–8) — Pharmacy Dispensing & Shared USSD:** Add dedicated Pharmacist Rx-code verification view, launch Shared USSD menu (`*384*...#`) for non-smartphone patient record lookup and consent, and introduce NHIA-ready billing summaries.
- **Phase 3 (Months 9–12+) — Regional Scale & Tertiary Partnerships:** Expand across all 7 Northwest states, partner with tertiary teaching hospitals (AKTH, ABUTH) and State Ministries of Health, and add anonymized, consent-governed epidemiological dashboards for public health researchers.

---

## 9. References

1. World Health Organization (1978). *Declaration of Alma-Ata.* International Conference on Primary Health Care.
2. HL7 International. *Fast Healthcare Interoperability Resources (FHIR R4 Specification).* `https://hl7.org/fhir/R4/`
3. Federal Republic of Nigeria (2023). *Nigeria Data Protection Act (NDPA 2023).* Nigeria Data Protection Commission (NDPC).
4. National Bureau of Statistics (NBS), Nigeria. *Demographic & Health Statistics Reports.* `https://nigerianstat.gov.ng/`
5. Base L2 Network Documentation & BlockCare Live Testnet Contract: `https://sepolia.basescan.org/address/0x3Aa8E60F315595BeffE9D00C2151CED8A07c0D6b`
