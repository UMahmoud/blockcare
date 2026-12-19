# BlockCare — Project Memory & Architecture Decision Log

> **Purpose:** Permanent record of the full discovery, scoping, technical architecture, cost analysis, live deployments, and reasoning established while transforming BlockCare from a static HTML template into a live, verified Northwest Nigeria clinical EMR + Base Sepolia + Offline PWA platform.

**Date:** December 18–19, 2026  
**Repository:** `https://github.com/UMahmoud/blockcare`  
**Active Branch:** `stable`  
**Team:** Salim Suleiman (Founder/CEO) · Uthman Mahmood (CTO) · Abdurrahim Alhassan, RN, RM, RPHN (Consultant/CIO)

---

## 1. Initial Audit: Where We Started

At the beginning of this work, the repository contained three partially misaligned artifacts:

1. **Static HTML/CSS/JS Frontend (`index.html`, `pages/`)**: Built on the Bootstrap 5 **Star Admin** template with hardcoded tables, dummy `alert()` form submissions, broken `/template/...` links, unmodified demo pages (`Nurses-table.html`, `Specialists-table.html`, `Assign-patient-form.html`), no backend, no database, and no blockchain code. It hardcoded `Monib Taha` and sample patient addresses across Nigeria and Sudan.
2. **Legacy Proposal (`To edit.docx`)**: Proposed a cloud-based consortium blockchain EMR for **Nigeria and Sudan** across **6 stakeholder roles** (patients, clerks, cashiers, researchers/caregivers, pharmacists, government/regulators), smart-contract claims/billing, telemedicine, mobile app, and USSD. Its embedded interface screenshot came directly from the static `index.html`, and it claimed proof-of-concept experimental results that did not yet exist in code.
3. **Pitch Deck Draft (`Pitch-deck-template.pdf`)**: Pivoted to **Northwest Nigeria only** (49M TAM), updated the leadership team (Salim, Uthman, Abdurrahim), framed the tech as **IPFS + Blockchain**, targeted **₦5,000,000** funding, and still had unfinished milestone placeholders (`Milestone 3 / 4`) and typos.

---

## 2. Strategic & Scope Decisions (and Why)

### Decision A: Narrow Geography to Northwest Nigeria Only
- **Decision:** Focus Phase 1 strictly on **Northwest Nigeria** (starting with 1–3 private/secondary clinics in Kano & Kaduna, expanding across Kano, Kaduna, Katsina, Sokoto, Kebbi, Zamfara, and Jigawa). Drop Sudan from Phase 1.
- **Why:** Active conflict and telecom disruptions in Sudan make dual-country launch unrealistic for an early-stage team, while Northwest Nigeria aligns with the updated pitch deck, team location, and local clinic networks (AKTH, ABUTH, private clinics).

### Decision B: Narrow Phase 1 to 3 Core Roles
- **Decision:** Launch with **3 roles** only:
  1. **Front Desk / Clerk** (register patients, issue `BC-<STATE>-XXXXXX` ID + 4-digit USSD PIN, assign physicians)
  2. **Physician** (consent-gated FHIR history view, ICD-10 consultation, lab orders, e-prescriptions with SMS `RX-XXXXXX` codes)
  3. **Patient (via SMS / USSD)** (approve/revoke cross-clinic physician access via 6-digit OTP or 4-digit PIN, receive Rx codes, inspect audit trail — no smartphone required)
- **Why:** Attempting 6 stakeholder types, smart-contract insurance claims, telemedicine, and government portals simultaneously guarantees stalling before a real clinic pilot. Deferring Pharmacist portal, NHIA billing, and Researcher/Regulator dashboards to Phases 2–3 lets clinics adopt BlockCare immediately.

### Decision C: Phone Numbers as Lookup/Channel, Not Sole Identity Key
- **Decision:** Pair every patient's phone number with a unique **BlockCare ID** (`BC-KNO-XXXXXX`), a **4-digit USSD PIN** (hashed with `scrypt`), and an optional **NIN**.
- **Why:** In low-income and rural Northwest Nigeria, families often share phones, swap SIMs, and telecoms recycle inactive numbers. Using phone numbers alone as primary keys risks clinical record mix-ups.

### Decision D: Cost Discipline Inside the ₦5,000,000 Seed Budget
- **Decision:** Choose **Base L2 + PostgreSQL + SMS-first (upgrading to Shared USSD in Months 4–12)** instead of Hyperledger Fabric and a dedicated USSD short code.
- **Why:**
  - Heavy consortium stacks (Hyperledger Fabric peers/orderers/CAs/K8s) cost **$150–$300+/month** plus 2–3× engineering overhead.
  - A dedicated Nigerian USSD short code across MTN/Airtel/Glo/9mobile + NCC licensing costs **$1,500–$5,000+ upfront**, which alone would exhaust the ₦5M budget.
  - Base L2 + VPS/PostgreSQL costs **~$25–$60/month** (~₦40k–₦100k/mo) and transactional SMS (Termii / Africa's Talking) costs **~₦4–₦6/SMS** (~₦20k–₦30k/mo for 5k SMS), keeping a complete 12-month pilot at **₦2.9M–₦4.4M**—comfortably inside ₦5M with contingency.

---

## 3. Technical Architecture Decisions (and Why)

### Decision E: Hybrid Architecture (Off-Chain Encrypted HL7 FHIR R4 + On-Chain Zero-PII Hashes & Consent)
- **Decision:** Store encrypted clinical records **off-chain in PostgreSQL** using **HL7 FHIR R4** schemas (`Patient`, `Encounter`, `Observation`, `MedicationRequest`), and write **only pseudonymous patient IDs (HMAC-SHA256), canonical SHA-256 record hashes, and timestamped consent grants/revocations** on-chain.
- **Why:**
  - Storing raw medical records on a public blockchain or public IPFS violates **NDPA 2023** privacy requirements (cannot rotate keys, amend errors, or purge legally sensitive records; leaked keys expose immutable ciphertext forever).
  - **HL7 FHIR R4** (`$everything` Bundles)—not blockchain—is what delivers real hospital-to-hospital clinical interoperability.
  - Anchoring SHA-256 hashes + consent transitions on-chain delivers genuine **tamper detection** and **verifiable patient consent** at sub-cent cost (~$0.0005–$0.002/tx).
  - Every off-chain FHIR JSON resource is encrypted at rest with **AES-256-GCM** using per-resource **HKDF-SHA256** derived keys and AAD bound to `resourceType:id`.

### Decision F: Full-Stack Node.js v22 Backend + Portable PostgreSQL/SQLite Database Layer
- **Decision:** Introduce a dedicated Node.js v22 HTTP API server (`server/index.js`) between the browser PWA and the database/blockchain, with `server/db/postgres.js` (production PostgreSQL via `DATABASE_URL`) and `server/db/sqlite.js` (zero-setup local fallback).
- **Why:**
  - The browser must **never** talk directly to PostgreSQL or hold AES master keys or blockchain private keys.
  - Using JavaScript across both frontend and backend keeps the stack lean and maintainable for a small team.
  - Replaced the broken 2019 Star Admin `package.json` (`node-sass` + 65 unused template packages) with just 3 clean packages: `pg`, `ethers`, and `solc` (frontend vendor bundles are already static under `vendors/`).
  - Normalized `ledger_blocks.timestamp` to canonical ISO `TEXT` and handled `Date` objects in `canonicalize()` so SHA-256 hash verification is 100% identical across PostgreSQL and SQLite.

### Decision G: Zero Crypto UX via Backend Gas-Sponsored Relayer + Local Ed25519 Audit Chain
- **Decision:** Deploy `contracts/BlockCareLedger.sol` on **Base Sepolia** (`Chain ID 84532`) and wrap the backend relayer signer in `ethers.NonceManager`, paired with a local **Ed25519-signed SHA-256 hash chain** (`server/ledger/index.js`).
- **Why:**
  - Doctors and patients in Nigerian clinics cannot be expected to install MetaMask, manage seed phrases, or buy ETH for gas.
  - `NonceManager` prevents nonce collisions when multiple records/consents are anchored rapidly in sequence.
  - If public RPC briefly drops, urgent clinical care is never blocked—the local Ed25519 hash chain remains tamper-evident and authoritative.

### Decision H: Offline-First Progressive Web App (PWA)
- **Decision:** Convert the frontend into an installable PWA (`manifest.webmanifest`, `sw.js`, `js/blockcare-offline.js`) with IndexedDB form auto-drafts and an idempotent offline sync queue (`clientMutationId` → `POST /api/sync/batch`), plus a navbar **Simulate Offline** button for live demos.
- **Why:** Unstable power and mobile broadband in Northwest Nigeria clinics mean cloud-only EMRs fail mid-consultation. Local IndexedDB drafts and idempotent auto-sync guarantee zero lost patient notes and zero duplicate records when internet returns.

---

## 4. Live Implementation & Verification Record

| Artifact / Milestone | Details |
| :--- | :--- |
| **Git Branch `stable`** | Pushed to `https://github.com/UMahmoud/blockcare/tree/stable` (implementation commit `b732b2a`, docs commit `8de0ab3`) |
| **Compiled Smart Contract** | `contracts/BlockCareLedger.sol` compiled with `solc 0.8.39` (3,544 bytes bytecode, 15 ABI entries, zero warnings) |
| **Live Base Sepolia Contract** | `0x3Aa8E60F315595BeffE9D00C2151CED8A07c0D6b` (`https://sepolia.basescan.org/address/0x3Aa8E60F315595BeffE9D00C2151CED8A07c0D6b`) |
| **Testnet Relayer Address (Public)** | `0x26Ec9FFeCE04c04C0190257E0535F06a20C571cF` *(private key stored ONLY in local gitignored `.env`)* |
| **Live PostgreSQL 18 Verification** | `npm run db:init` initialized local PostgreSQL (`blockcare`): 3 clinics, 5 patients, 6 physicians, 8 AES-256-GCM FHIR resources, 12 Ed25519 ledger blocks (`valid=true`) |
| **Live Base Sepolia Anchoring** | 11 real on-chain transactions anchored; sample tx: `0x82398f10822ee3d73f51bd7909e898e16d83e4f40d7c6b390fc79219de8796e6`; live `verifyRecord()` confirmed `verified: true` |
| **Automated Test Suite** | `npm test` (`tests/blockcare.test.js`): **3/3 passing** — AES-256-GCM tamper rejection, full FHIR/403-consent/revocation/offline-sync/tamper-detection end-to-end flow, and Solidity compile + EVM relayer tests |
| **Updated White Paper** | `docs/BlockCare-Whitepaper.docx`, `docs/BlockCare-Whitepaper.pdf` (4 pages, visually verified), `docs/BlockCare-Whitepaper.md` |
| **Updated 10-Slide Pitch Deck** | `docs/BlockCare-Pitch-Deck.pdf` (10 slides, 16:9, visually verified), `docs/BlockCare-Pitch-Deck.pptx` (editable) |
| **VPS Deployment Kit** | `deploy/blockcare.service`, `deploy/nginx-blockcare.conf`, `deploy/README.md` |

---

## 5. Key File Map

- **Backend Server & Config:** `server/index.js`, `server/config/env.js`, `.env.example`
- **Encryption & FHIR R4:** `server/crypto/encryption.js`, `server/fhir/schemas.js`
- **Database Layer:** `server/db/schema.sql`, `server/db/postgres.js`, `server/db/sqlite.js`, `server/db/index.js`
- **Ledger & Smart Contract:** `contracts/BlockCareLedger.sol`, `server/ledger/index.js`, `server/ledger/evm.js`
- **Clinical & Consent Service:** `server/services/blockcare.js`
- **Operational Scripts:** `scripts/init-db.js`, `scripts/generate-wallet.js`, `scripts/compile-contract.js`, `scripts/deploy-ledger.js`
- **Offline-First PWA Frontend:** `manifest.webmanifest`, `sw.js`, `css/blockcare-pwa.css`, `js/blockcare-offline.js`, `js/blockcare-app.js`, `index.html`, `pages/forms/Add-patient-form.html`, `pages/forms/record-form.html`, `pages/tables/Patients-table.html`, `pages/tables/Physician-table.html`, `pages/ledger/audit-consent.html`, `pages/samples/login.html`
- **Tests & Docs:** `tests/blockcare.test.js`, `docs/*`, `deploy/*`

---

## 6. Secrets Hygiene (Never Commit)

`.gitignore` strictly excludes:
- `.env` (contains `BLOCKCARE_MASTER_KEY`, `DATABASE_URL`, and `LEDGER_PRIVATE_KEY`)
- `.data/` (local SQLite DB, local fallback master key, Ed25519 signing private key)
- `node_modules/`
- `contracts/BlockCareLedger.artifact.json`

When deploying to the VPS, copy `LEDGER_CONTRACT_ADDRESS` (`0x3Aa8E60F315595BeffE9D00C2151CED8A07c0D6b`) and `LEDGER_PRIVATE_KEY` securely into the VPS `/opt/blockcare/.env` (or deploy a fresh mainnet/testnet contract) and generate a fresh production `BLOCKCARE_MASTER_KEY` and strong PostgreSQL password.

---

## 7. Immediate Next Steps

1. **Deploy `stable` to VPS** following `deploy/README.md` (Node.js 22, PostgreSQL, `systemd` service).
2. **Connect Purchased Domain + Free Let's Encrypt HTTPS** via Nginx + Certbot (`HTTPS` is mandatory for browser PWA Service Worker registration and installability).
3. **Wire Live Nigerian SMS Provider** (Termii or Africa's Talking) into `_queueSms()` inside `server/services/blockcare.js` for real patient OTP consent prompts and `RX-XXXXXX` prescription SMS messages ahead of the Kano/Kaduna clinic pilot.
