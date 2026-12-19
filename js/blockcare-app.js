'use strict';

/**
 * BlockCare NW Nigeria — 3-Role Clinical PWA Frontend Controller
 * Roles:
 *   1. clerk     — Front Desk / Patient Registration & Physician Assignment
 *   2. physician — Clinical Consultations (FHIR Encounter, Observation, MedicationRequest)
 *   3. patient   — Patient Consent (USSD/SMS OTP) & Verifiable Audit Trail
 */
(function (global) {
  const ROLE_STORAGE_KEY = 'blockcare_active_role';

  const ROLE_PROFILES = {
    clerk: {
      role: 'clerk',
      actorId: 'clerk-kano-1',
      clinicId: 'clinic-kano-1',
      displayName: 'Salim Suleiman',
      label: 'Front Desk / Clerk (Kano Central)',
    },
    physician: {
      role: 'physician',
      actorId: 'doc-amira',
      clinicId: 'clinic-kano-1',
      displayName: 'Dr. Amira Ibrahim',
      label: 'Physician — Dr. Amira Ibrahim (Kano)',
    },
    physician_kaduna: {
      role: 'physician',
      actorId: 'doc-chioma',
      clinicId: 'clinic-kaduna-1',
      displayName: 'Dr. Chioma Adebayo',
      label: 'Physician — Dr. Chioma Adebayo (Kaduna Cross-Clinic)',
    },
    patient: {
      role: 'patient',
      actorId: 'patient-portal',
      clinicId: 'clinic-kano-1',
      displayName: 'Patient Portal (USSD / SMS)',
      label: 'Patient — Consent & Audit Portal',
    },
  };

  function getActiveProfileKey() {
    const key = localStorage.getItem(ROLE_STORAGE_KEY);
    return ROLE_PROFILES[key] ? key : 'clerk';
  }

  function getActiveProfile() {
    return ROLE_PROFILES[getActiveProfileKey()];
  }

  function setActiveProfileKey(key) {
    if (!ROLE_PROFILES[key]) return;
    localStorage.setItem(ROLE_STORAGE_KEY, key);
    window.dispatchEvent(new CustomEvent('blockcare:role-changed', { detail: ROLE_PROFILES[key] }));
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showToast(message, variant = 'info') {
    let container = document.getElementById('bc-toast-container');
    if (!container) {
      container = document.createElement('div');
      container.id = 'bc-toast-container';
      container.className = 'bc-toast-container';
      document.body.appendChild(container);
    }
    const toast = document.createElement('div');
    toast.className =
      'bc-toast' +
      (variant === 'warn' ? ' bc-toast-warn' : variant === 'error' ? ' bc-toast-error' : '');
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => toast.remove(), 4800);
  }

  async function apiFetch(url, options = {}) {
    const profile = getActiveProfile();
    const headers = Object.assign(
      {
        'Content-Type': 'application/json',
        'X-BlockCare-Role': profile.role,
        'X-BlockCare-Actor': profile.actorId,
        'X-BlockCare-Clinic': profile.clinicId,
      },
      options.headers || {}
    );

    if (!BlockCareOffline.isOnline() && options.method && options.method !== 'GET') {
      const err = new Error('Offline mode active');
      err.offline = true;
      throw err;
    }

    const res = await fetch(url, { ...options, headers });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || `HTTP ${res.status}`);
      err.status = res.status;
      err.code = data.code || null;
      throw err;
    }
    return data;
  }

  async function renderNavbarStatus() {
    const host = document.getElementById('bc-navbar-controls');
    if (!host) return;

    const online = BlockCareOffline.isOnline();
    const simulated = BlockCareOffline.isSimulatedOffline();
    const queued = await BlockCareOffline.getQueuedMutations();
    const activeKey = getActiveProfileKey();

    host.innerHTML = `
      <div class="bc-status-bar">
        <select id="bc-role-switcher" class="bc-role-select" title="Switch active BlockCare role">
          ${Object.entries(ROLE_PROFILES)
            .map(
              ([k, p]) =>
                `<option value="${k}" ${k === activeKey ? 'selected' : ''}>${escapeHtml(p.label)}</option>`
            )
            .join('')}
        </select>

        <span class="bc-pill ${online ? 'bc-pill-online' : 'bc-pill-offline'}" id="bc-conn-pill">
          <span class="bc-dot ${online ? 'bc-dot-online' : 'bc-dot-offline'}"></span>
          ${online ? 'Online' : simulated ? 'Offline (Simulated)' : 'Offline'}
        </span>

        <button type="button" class="btn btn-sm ${simulated ? 'btn-warning' : 'btn-outline-secondary'}" id="bc-toggle-offline" title="Simulate clinic internet outage to test offline drafts & auto-sync">
          ${simulated ? 'Go Online & Sync' : 'Simulate Offline'}
        </button>

        <button type="button" class="bc-pill bc-pill-queue" id="bc-sync-btn" title="Pending offline queue">
          <i class="mdi mdi-cloud-sync"></i>
          <span>Queue: ${queued.length}</span>
        </button>
      </div>
    `;

    const roleSelect = document.getElementById('bc-role-switcher');
    roleSelect.addEventListener('change', (e) => {
      setActiveProfileKey(e.target.value);
      const prof = getActiveProfile();
      showToast(`Switched active role to ${prof.label}`);
      const greet = document.getElementById('bc-welcome-name');
      if (greet) greet.textContent = prof.displayName;
    });

    const toggleOffline = document.getElementById('bc-toggle-offline');
    toggleOffline.addEventListener('click', () => {
      const next = !BlockCareOffline.isSimulatedOffline();
      BlockCareOffline.setSimulatedOffline(next);
      showToast(
        next
          ? 'Offline mode simulated: forms will save drafts & queue mutations in IndexedDB.'
          : 'Back online: syncing queued offline records...',
        next ? 'warn' : 'info'
      );
    });

    const syncBtn = document.getElementById('bc-sync-btn');
    syncBtn.addEventListener('click', async () => {
      if (!BlockCareOffline.isOnline()) {
        showToast('Still offline — records remain safely queued in IndexedDB.', 'warn');
        return;
      }
      const res = await BlockCareOffline.syncQueue();
      if (res.synced > 0) {
        showToast(`Synced ${res.synced} queued offline record(s) to FHIR DB & Ledger.`);
      } else if (res.failed > 0) {
        showToast(`${res.failed} queued item(s) could not sync (e.g. consent required).`, 'error');
      } else {
        showToast('All clinic records are up to date.');
      }
    });

    const greet = document.getElementById('bc-welcome-name');
    if (greet) greet.textContent = getActiveProfile().displayName;
  }

  // ---------------- PAGE: DASHBOARD (index.html) ----------------
  async function initDashboardPage() {
    const tableBody = document.getElementById('bc-dashboard-patients-body');
    if (!tableBody) return;

    async function loadDashboard() {
      try {
        const profile = getActiveProfile();
        const physId = profile.role === 'physician' ? profile.actorId : 'doc-amira';
        const data = await apiFetch(`/api/dashboard?physicianId=${encodeURIComponent(physId)}`);

        setText('kpi-total-patients', data.kpis.totalPatients);
        setText('kpi-total-encounters', data.kpis.totalEncounters);
        setText('kpi-available-physicians', data.kpis.availablePhysicians);
        setText('kpi-ledger-blocks', data.kpis.ledgerBlocks);
        setText('kpi-active-consents', data.kpis.activeConsents);
        setText('kpi-storage-engine', `${data.storageEngine.toUpperCase()} + AES-256-GCM`);

        const ledgerBadge = document.getElementById('bc-ledger-status-badge');
        if (ledgerBadge) {
          ledgerBadge.className = data.kpis.chainValid
            ? 'badge badge-opacity-success'
            : 'badge badge-opacity-danger';
          ledgerBadge.textContent = data.kpis.chainValid
            ? `Hash Chain Verified (${data.kpis.ledgerBlocks} blocks)`
            : 'Integrity Alert';
        }

        tableBody.innerHTML = data.patients
          .map((p) => {
            const assigned = p.assignmentStatus === 'Assigned';
            const consentBadge = p.consentActive
              ? '<span class="badge badge-opacity-success ms-1">Consent Active</span>'
              : '<span class="badge badge-opacity-warning ms-1">No Consent</span>';

            return `
              <tr>
                <td>
                  <strong>${escapeHtml(p.displayName)}</strong>
                  <div class="text-muted small">${escapeHtml(p.phoneMasked)} · ${escapeHtml(p.state)}</div>
                </td>
                <td><span class="small">${escapeHtml(p.addressSummary)}</span></td>
                <td><span class="bc-hash-code">${escapeHtml(p.blockcareId)}</span></td>
                <td>
                  <div class="badge ${assigned ? 'badge-opacity-success' : 'badge-opacity-warning'}">${escapeHtml(p.assignmentStatus)}</div>
                  ${profile.role === 'physician' ? consentBadge : ''}
                </td>
                <td>
                  <div class="d-flex gap-1 flex-wrap">
                    <a href="/pages/tables/Physician-table.html?patientId=${encodeURIComponent(p.patientId)}" class="btn btn-xs btn-outline-primary">Assign</a>
                    <a href="/pages/forms/record-form.html?patientId=${encodeURIComponent(p.patientId)}" class="btn btn-xs btn-bc-navy">Add Visit</a>
                    <a href="/pages/tables/Patients-table.html?inspect=${encodeURIComponent(p.patientId)}" class="btn btn-xs btn-bc-green">FHIR</a>
                  </div>
                </td>
              </tr>
            `;
          })
          .join('');

        const physList = document.getElementById('bc-dashboard-physicians-list');
        if (physList) {
          physList.innerHTML = data.physicians
            .map(
              (doc) => `
              <div class="wrapper d-flex align-items-center justify-content-between py-2 border-bottom">
                <div class="d-flex align-items-center">
                  <img class="img-sm rounded-10" src="/${escapeHtml(doc.avatar || 'images/faces/m1.png')}" alt="physician">
                  <div class="wrapper ms-3">
                    <p class="ms-1 mb-0 fw-bold">${escapeHtml(doc.full_name)}</p>
                    <small class="text-muted">${escapeHtml(doc.specialty)} · ${escapeHtml(doc.clinic_state || 'NW')}</small>
                  </div>
                </div>
                <span class="badge badge-opacity-success">${escapeHtml(doc.license_no || 'Active')}</span>
              </div>
            `
            )
            .join('');
        }

        await renderOfflineQueueCard();
      } catch (err) {
        showToast(`Dashboard loaded in offline/cached mode: ${err.message}`, 'warn');
      }
    }

    async function renderOfflineQueueCard() {
      const listEl = document.getElementById('bc-offline-queue-list');
      if (!listEl) return;
      const items = await BlockCareOffline.getQueuedMutations();
      if (!items.length) {
        listEl.innerHTML =
          '<p class="text-muted small mb-0">No pending offline mutations. All local drafts & records are synced.</p>';
        return;
      }
      listEl.innerHTML = items
        .map(
          (item) => `
          <div class="d-flex justify-content-between align-items-center border-bottom py-2">
            <div>
              <strong class="small">${escapeHtml(item.summary)}</strong>
              <div class="text-muted" style="font-size:0.75rem;">${escapeHtml(item.type)} · ${new Date(item.createdAt).toLocaleTimeString()}</div>
              ${item.lastError ? `<div class="text-danger small">${escapeHtml(item.lastError)}</div>` : ''}
            </div>
            <span class="badge badge-opacity-warning">Queued</span>
          </div>
        `
        )
        .join('');
    }

    await loadDashboard();
    window.addEventListener('blockcare:role-changed', loadDashboard);
    window.addEventListener('blockcare:synced', loadDashboard);
    window.addEventListener('blockcare:queue-changed', renderOfflineQueueCard);
  }

  // ---------------- PAGE: REGISTER PATIENT (Add-patient-form.html) ----------------
  async function initAddPatientPage() {
    const form = document.getElementById('bc-add-patient-form');
    if (!form) return;

    const DRAFT_ID = 'add-patient-form';
    const draftBanner = document.getElementById('bc-draft-banner');
    const resultBox = document.getElementById('bc-register-result');

    // Restore saved IndexedDB draft if any
    const saved = await BlockCareOffline.loadDraft(DRAFT_ID);
    if (saved && saved.data) {
      Object.entries(saved.data).forEach(([name, val]) => {
        const el = form.elements[name];
        if (!el) return;
        if (el.type === 'radio') {
          const match = form.querySelector(`input[name="${name}"][value="${val}"]`);
          if (match) match.checked = true;
        } else {
          el.value = val;
        }
      });
      if (draftBanner) {
        draftBanner.classList.remove('d-none');
        draftBanner.querySelector('.bc-draft-time').textContent = new Date(
          saved.updatedAt
        ).toLocaleTimeString();
      }
    }

    const clearDraftBtn = document.getElementById('bc-clear-draft');
    if (clearDraftBtn) {
      clearDraftBtn.addEventListener('click', async () => {
        await BlockCareOffline.clearDraft(DRAFT_ID);
        form.reset();
        if (draftBanner) draftBanner.classList.add('d-none');
        showToast('Local draft cleared.');
      });
    }

    function readFormData() {
      const fd = new FormData(form);
      return Object.fromEntries(fd.entries());
    }

    form.addEventListener('input', () => {
      BlockCareOffline.saveDraft(DRAFT_ID, readFormData()).catch(() => {});
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const payload = readFormData();
      const profile = getActiveProfile();

      try {
        const res = await apiFetch('/api/fhir/Patient', {
          method: 'POST',
          body: JSON.stringify(payload),
        });

        await BlockCareOffline.clearDraft(DRAFT_ID);
        if (draftBanner) draftBanner.classList.add('d-none');
        form.reset();

        showToast(`Patient ${res.patient.blockcare_id} encrypted & anchored at Block #${res.anchor.ledgerBlockIndex}`);
        if (resultBox) {
          resultBox.classList.remove('d-none');
          resultBox.innerHTML = `
            <div class="alert alert-success">
              <h6 class="mb-1">Encrypted HL7 FHIR Patient Created & Ledger-Anchored</h6>
              <div class="small">
                <strong>BlockCare ID:</strong> <span class="bc-hash-code">${escapeHtml(res.patient.blockcare_id)}</span><br>
                <strong>SHA-256 Record Hash:</strong> <span class="bc-hash-code">${escapeHtml(res.anchor.contentHash)}</span><br>
                <strong>Ledger Block:</strong> #${res.anchor.ledgerBlockIndex} · <strong>SMS Sent:</strong> ${escapeHtml(res.sms.message)}
              </div>
              <div class="mt-2">
                <a class="btn btn-sm btn-bc-navy" href="/pages/tables/Patients-table.html">View Patients Directory</a>
                <a class="btn btn-sm btn-bc-green ms-1" href="/pages/tables/Physician-table.html?patientId=${encodeURIComponent(res.patient.patient_id)}">Assign Physician</a>
              </div>
            </div>
          `;
        }
      } catch (err) {
        if (err.offline || !BlockCareOffline.isOnline()) {
          const queued = await BlockCareOffline.enqueueMutation({
            type: 'REGISTER_PATIENT',
            payload,
            actor: profile,
            summary: `Register Patient: ${payload.firstName} ${payload.lastName} (${payload.state})`,
          });
          await BlockCareOffline.clearDraft(DRAFT_ID);
          if (draftBanner) draftBanner.classList.add('d-none');
          form.reset();
          showToast('Offline: Patient registration queued in IndexedDB and will auto-sync.', 'warn');
          if (resultBox) {
            resultBox.classList.remove('d-none');
            resultBox.innerHTML = `
              <div class="alert alert-warning">
                <strong>Saved Offline in Sync Queue</strong><br>
                Mutation ID: <span class="bc-hash-code">${escapeHtml(queued.clientMutationId)}</span>.
                It will automatically encrypt, store in FHIR DB, and anchor to the ledger once connectivity returns.
              </div>
            `;
          }
        } else {
          showToast(err.message, 'error');
        }
      }
    });
  }

  // ---------------- PAGE: CLINICAL RECORD FORM (record-form.html) ----------------
  async function initRecordFormPage() {
    const form = document.getElementById('bc-record-form');
    if (!form) return;

    const DRAFT_ID = 'clinical-visit-form';
    const patientSelect = document.getElementById('bc-record-patient-select');
    const draftBanner = document.getElementById('bc-draft-banner');
    const resultBox = document.getElementById('bc-record-result');
    const params = new URLSearchParams(window.location.search);
    const preselectedPatient = params.get('patientId');

    async function populatePatients() {
      try {
        const profile = getActiveProfile();
        const physId = profile.role === 'physician' ? profile.actorId : 'doc-amira';
        const data = await apiFetch(`/api/fhir/Patient?physicianId=${encodeURIComponent(physId)}`);
        patientSelect.innerHTML =
          '<option value="">-- Select Patient --</option>' +
          data.patients
            .map(
              (p) =>
                `<option value="${escapeHtml(p.patientId)}">${escapeHtml(p.displayName)} (${escapeHtml(p.blockcareId)}) ${p.consentActive ? '✓ Consent' : '⚠ Needs Consent'}</option>`
            )
            .join('');
        if (preselectedPatient) {
          patientSelect.value = preselectedPatient;
        }
      } catch (err) {
        showToast('Could not refresh patient list (offline).', 'warn');
      }
    }

    await populatePatients();

    const saved = await BlockCareOffline.loadDraft(DRAFT_ID);
    if (saved && saved.data) {
      Object.entries(saved.data).forEach(([name, val]) => {
        const el = form.elements[name];
        if (el && val !== undefined) el.value = val;
      });
      if (preselectedPatient) patientSelect.value = preselectedPatient;
      if (draftBanner) {
        draftBanner.classList.remove('d-none');
        draftBanner.querySelector('.bc-draft-time').textContent = new Date(
          saved.updatedAt
        ).toLocaleTimeString();
      }
    }

    const clearDraftBtn = document.getElementById('bc-clear-draft');
    if (clearDraftBtn) {
      clearDraftBtn.addEventListener('click', async () => {
        await BlockCareOffline.clearDraft(DRAFT_ID);
        form.reset();
        if (draftBanner) draftBanner.classList.add('d-none');
        showToast('Local consultation draft cleared.');
      });
    }

    function readFormData() {
      return Object.fromEntries(new FormData(form).entries());
    }

    form.addEventListener('input', () => {
      BlockCareOffline.saveDraft(DRAFT_ID, readFormData()).catch(() => {});
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const payload = readFormData();
      if (!payload.patientId) {
        showToast('Please select a patient first.', 'error');
        return;
      }

      const profile = getActiveProfile();
      const actor =
        profile.role === 'physician'
          ? profile
          : { role: 'physician', actorId: 'doc-amira', clinicId: 'clinic-kano-1' };

      try {
        const res = await apiFetch('/api/fhir/clinical-visit', {
          method: 'POST',
          headers: {
            'X-BlockCare-Role': 'physician',
            'X-BlockCare-Actor': actor.actorId,
            'X-BlockCare-Clinic': actor.clinicId,
          },
          body: JSON.stringify(payload),
        });

        await BlockCareOffline.clearDraft(DRAFT_ID);
        if (draftBanner) draftBanner.classList.add('d-none');
        form.reset();

        showToast(`Anchored ${res.resources.length} encrypted FHIR resource(s) to the ledger.`);
        if (resultBox) {
          resultBox.classList.remove('d-none');
          resultBox.innerHTML = `
            <div class="alert alert-success">
              <h6 class="mb-2">Clinical Visit Stored (Encrypted HL7 FHIR R4) & Hash-Anchored</h6>
              <ul class="small mb-2">
                ${res.resources
                  .map(
                    (r) =>
                      `<li><strong>${escapeHtml(r.resource.resourceType)}</strong> (${escapeHtml(r.resource.id)}) → Block #${r.anchor.ledgerBlockIndex} · Hash <span class="bc-hash-code">${escapeHtml(r.anchor.contentHash.slice(0, 20))}…</span></li>`
                  )
                  .join('')}
              </ul>
              ${
                res.rxCode
                  ? `<div class="small"><strong>SMS Prescription Code Sent:</strong> <span class="bc-hash-code">${escapeHtml(res.rxCode)}</span></div>`
                  : ''
              }
            </div>
          `;
        }
      } catch (err) {
        if (err.code === 'CONSENT_REQUIRED') {
          showToast('Patient consent required! Request OTP consent in Consent & Audit.', 'error');
          if (resultBox) {
            resultBox.classList.remove('d-none');
            resultBox.innerHTML = `
              <div class="alert alert-danger">
                <strong>Consent Required (${escapeHtml(actor.actorId)})</strong>: This patient has not granted active consent to the current physician.
                <div class="mt-2">
                  <button type="button" class="btn btn-sm btn-bc-navy" id="bc-quick-request-consent">Send USSD/SMS Consent Request Now</button>
                </div>
              </div>
            `;
            document
              .getElementById('bc-quick-request-consent')
              .addEventListener('click', async () => {
                const req = await apiFetch('/api/consent/request', {
                  method: 'POST',
                  body: JSON.stringify({ patientId: payload.patientId, physicianId: actor.actorId }),
                });
                showToast(
                  `Consent OTP sent to patient (Demo OTP: ${req.otpPreview}). Approve in Consent & Audit!`,
                  'warn'
                );
              });
          }
          return;
        }

        if (err.offline || !BlockCareOffline.isOnline()) {
          const queued = await BlockCareOffline.enqueueMutation({
            type: 'CLINICAL_VISIT',
            payload,
            actor,
            summary: `Clinical Visit (${payload.icd10Code || 'Consultation'})`,
          });
          await BlockCareOffline.clearDraft(DRAFT_ID);
          if (draftBanner) draftBanner.classList.add('d-none');
          form.reset();
          showToast('Offline: Consultation queued in IndexedDB and will sync automatically.', 'warn');
          if (resultBox) {
            resultBox.classList.remove('d-none');
            resultBox.innerHTML = `
              <div class="alert alert-warning">
                <strong>Consultation Saved Offline</strong> (Queue ID: <span class="bc-hash-code">${escapeHtml(queued.clientMutationId)}</span>). Will auto-sync & hash-anchor on reconnect.
              </div>
            `;
          }
        } else {
          showToast(err.message, 'error');
        }
      }
    });

    window.addEventListener('blockcare:role-changed', populatePatients);
  }

  // ---------------- PAGE: PATIENTS TABLE & FHIR INSPECTOR (Patients-table.html) ----------------
  async function initPatientsTablePage() {
    const tbody = document.getElementById('bc-patients-table-body');
    if (!tbody) return;

    const inspectorBox = document.getElementById('bc-fhir-inspector');
    const params = new URLSearchParams(window.location.search);

    async function inspectPatient(patientId) {
      if (!inspectorBox) return;
      const profile = getActiveProfile();
      const role = profile.role === 'physician' ? 'physician' : 'patient';
      const actorId = profile.actorId;

      inspectorBox.classList.remove('d-none');
      inspectorBox.innerHTML = '<div class="card-body">Decrypting FHIR R4 Bundle & verifying SHA-256 hashes against ledger...</div>';

      try {
        const data = await apiFetch(
          `/api/fhir/Patient/${encodeURIComponent(patientId)}/$everything?role=${encodeURIComponent(role)}&actorId=${encodeURIComponent(actorId)}`
        );

        inspectorBox.innerHTML = `
          <div class="card-body">
            <div class="d-flex justify-content-between align-items-center mb-3 flex-wrap gap-2">
              <div>
                <h4 class="card-title mb-0">HL7 FHIR R4 Bundle — ${escapeHtml(data.patient.display_name)} (${escapeHtml(data.patient.blockcare_id)})</h4>
                <small class="text-muted">Decrypted off-chain records · Every resource hash checked against the append-only ledger</small>
              </div>
              <span class="badge ${data.allVerified ? 'badge-opacity-success' : 'badge-opacity-danger'}">
                ${data.allVerified ? '✓ All Records Cryptographically Verified' : '✗ Integrity Mismatch Detected'}
              </span>
            </div>
            <div class="row mb-3">
              ${data.bundle.entry
                .map((e) => {
                  const ext = e.extension[0].extension;
                  const hash = ext.find((x) => x.url === 'contentHash').valueString;
                  const block = ext.find((x) => x.url === 'ledgerBlockIndex').valueInteger;
                  const ok = ext.find((x) => x.url === 'integrityVerified').valueBoolean;
                  return `
                    <div class="col-md-6 mb-2">
                      <div class="border rounded p-2">
                        <div class="d-flex justify-content-between align-items-center">
                          <strong>${escapeHtml(e.resource.resourceType)}</strong>
                          <span class="badge ${ok ? 'badge-opacity-success' : 'badge-opacity-danger'}">
                            ${ok ? `Verified · Block #${block}` : 'Tampered'}
                          </span>
                        </div>
                        <div class="small text-muted mt-1">ID: ${escapeHtml(e.resource.id)}</div>
                        <div class="mt-1"><span class="bc-hash-code">${escapeHtml(hash)}</span></div>
                      </div>
                    </div>
                  `;
                })
                .join('')}
            </div>
            <details>
              <summary class="mb-2 fw-bold" style="cursor:pointer;">View Raw Interoperable HL7 FHIR R4 JSON Bundle</summary>
              <pre class="bc-fhir-pre">${escapeHtml(JSON.stringify(data.bundle, null, 2))}</pre>
            </details>
          </div>
        `;
      } catch (err) {
        if (err.code === 'CONSENT_REQUIRED') {
          inspectorBox.innerHTML = `
            <div class="card-body">
              <div class="alert alert-warning mb-0">
                <h5 class="mb-1">Cross-Clinic Access Blocked — Patient Consent Required</h5>
                <p class="small mb-2">${escapeHtml(err.message)}</p>
                <button type="button" class="btn btn-sm btn-bc-navy" id="bc-req-consent-inline">Request USSD/SMS OTP Consent from Patient</button>
              </div>
            </div>
          `;
          document.getElementById('bc-req-consent-inline').addEventListener('click', async () => {
            const req = await apiFetch('/api/consent/request', {
              method: 'POST',
              body: JSON.stringify({ patientId, physicianId: actorId }),
            });
            showToast(
              `USSD/SMS Consent requested! Demo OTP: ${req.otpPreview}. Approve it in Consent & Audit.`,
              'warn'
            );
          });
        } else {
          inspectorBox.innerHTML = `<div class="card-body"><div class="alert alert-danger mb-0">${escapeHtml(err.message)}</div></div>`;
        }
      }
    }

    async function loadPatients() {
      const profile = getActiveProfile();
      const physId = profile.role === 'physician' ? profile.actorId : 'doc-amira';
      const data = await apiFetch(`/api/fhir/Patient?physicianId=${encodeURIComponent(physId)}`);

      tbody.innerHTML = data.patients
        .map(
          (p) => `
          <tr>
            <td><span class="bc-hash-code">${escapeHtml(p.blockcareId)}</span></td>
            <td>
              <strong>${escapeHtml(p.displayName)}</strong>
              <div class="small text-muted">${escapeHtml(p.phoneMasked)}</div>
            </td>
            <td>${escapeHtml(p.addressSummary)} <span class="badge badge-opacity-info">${escapeHtml(p.state)}</span></td>
            <td>${new Date(p.enrolledAt).toLocaleDateString()}</td>
            <td>
              <span class="badge ${p.consentActive ? 'badge-opacity-success' : 'badge-opacity-warning'}">
                ${p.consentActive ? 'Consent Active' : 'Consent Needed'}
              </span>
              <div class="small text-muted">${p.fhirResourceCount} FHIR record(s)</div>
            </td>
            <td>
              <div class="d-flex gap-1 flex-wrap">
                <button type="button" class="btn btn-sm btn-bc-green bc-inspect-btn" data-id="${escapeHtml(p.patientId)}">Inspect & Verify FHIR</button>
                <a class="btn btn-sm btn-bc-navy" href="/pages/forms/record-form.html?patientId=${encodeURIComponent(p.patientId)}">Add Visit</a>
              </div>
            </td>
          </tr>
        `
        )
        .join('');

      tbody.querySelectorAll('.bc-inspect-btn').forEach((btn) => {
        btn.addEventListener('click', () => inspectPatient(btn.dataset.id));
      });
    }

    await loadPatients();
    if (params.get('inspect')) {
      await inspectPatient(params.get('inspect'));
    }
    window.addEventListener('blockcare:role-changed', loadPatients);
  }

  // ---------------- PAGE: PHYSICIANS TABLE (Physician-table.html) ----------------
  async function initPhysiciansPage() {
    const gpBody = document.getElementById('bc-gp-table-body');
    const specBody = document.getElementById('bc-spec-table-body');
    const patientSelect = document.getElementById('bc-assign-patient-select');
    if (!gpBody || !specBody) return;

    const params = new URLSearchParams(window.location.search);
    const preselected = params.get('patientId');

    const [patientsData, physData] = await Promise.all([
      apiFetch('/api/fhir/Patient'),
      apiFetch('/api/physicians'),
    ]);

    if (patientSelect) {
      patientSelect.innerHTML =
        '<option value="">-- Select Patient to Assign --</option>' +
        patientsData.patients
          .map(
            (p) =>
              `<option value="${escapeHtml(p.patientId)}">${escapeHtml(p.displayName)} (${escapeHtml(p.blockcareId)}) — ${escapeHtml(p.assignmentStatus)}</option>`
          )
          .join('');
      if (preselected) patientSelect.value = preselected;
    }

    const gps = physData.physicians.filter((d) =>
      String(d.specialty || '').toLowerCase().includes('general')
    );
    const specs = physData.physicians.filter(
      (d) => !String(d.specialty || '').toLowerCase().includes('general')
    );

    function renderRows(target, list) {
      target.innerHTML = list
        .map(
          (doc) => `
          <tr>
            <td><strong>${escapeHtml(doc.full_name)}</strong><div class="small text-muted">${escapeHtml(doc.clinic_name || '')}</div></td>
            <td><span class="bc-hash-code">${escapeHtml(doc.license_no || doc.id)}</span></td>
            <td>${escapeHtml(doc.specialty)}</td>
            <td>
              <button type="button" class="btn btn-sm btn-bc-green bc-assign-doc-btn" data-doc="${escapeHtml(doc.id)}">Assign</button>
            </td>
          </tr>
        `
        )
        .join('');

      target.querySelectorAll('.bc-assign-doc-btn').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const patientId = patientSelect ? patientSelect.value : preselected;
          if (!patientId) {
            showToast('Select a patient from the dropdown above first.', 'warn');
            return;
          }
          const physicianId = btn.dataset.doc;
          try {
            const res = await apiFetch(`/api/patients/${encodeURIComponent(patientId)}/assign`, {
              method: 'POST',
              body: JSON.stringify({ physicianId }),
            });
            btn.textContent = 'Assigned ✓';
            btn.classList.remove('btn-bc-green');
            btn.classList.add('btn-secondary');
            showToast(`Assigned to ${res.physicianName}.`);
          } catch (err) {
            if (err.offline || !BlockCareOffline.isOnline()) {
              await BlockCareOffline.enqueueMutation({
                type: 'ASSIGN_PHYSICIAN',
                payload: { patientId, physicianId },
                actor: getActiveProfile(),
                summary: `Assign physician ${physicianId}`,
              });
              showToast('Offline: Physician assignment queued for sync.', 'warn');
            } else {
              showToast(err.message, 'error');
            }
          }
        });
      });
    }

    renderRows(gpBody, gps);
    renderRows(specBody, specs);
  }

  // ---------------- PAGE: CONSENT & LEDGER EXPLORER (audit-consent.html) ----------------
  async function initAuditConsentPage() {
    const ledgerBody = document.getElementById('bc-ledger-blocks-body');
    if (!ledgerBody) return;

    const consentBody = document.getElementById('bc-consent-table-body');
    const smsBox = document.getElementById('bc-sms-outbox-list');
    const auditBanner = document.getElementById('bc-audit-result-banner');
    const reqPatientSel = document.getElementById('bc-consent-patient-select');
    const reqDocSel = document.getElementById('bc-consent-physician-select');

    async function refreshAll() {
      const [ledgerData, consentData, smsData, patientsData, physData] = await Promise.all([
        apiFetch('/api/ledger?limit=60'),
        apiFetch('/api/consent'),
        apiFetch('/api/sms-outbox'),
        apiFetch('/api/fhir/Patient'),
        apiFetch('/api/physicians'),
      ]);

      if (reqPatientSel && !reqPatientSel.options.length) {
        reqPatientSel.innerHTML = patientsData.patients
          .map(
            (p) =>
              `<option value="${escapeHtml(p.patientId)}">${escapeHtml(p.displayName)} (${escapeHtml(p.blockcareId)})</option>`
          )
          .join('');
      }
      if (reqDocSel && !reqDocSel.options.length) {
        reqDocSel.innerHTML = physData.physicians
          .map(
            (d) =>
              `<option value="${escapeHtml(d.id)}">${escapeHtml(d.full_name)} — ${escapeHtml(d.clinic_state || '')}</option>`
          )
          .join('');
      }

      const integrity = ledgerData.integrity;
      setText('ledger-block-count', integrity.blockCount);
      setText('ledger-pubkey', integrity.publicKeyFingerprint);
      setText('ledger-network', integrity.network);
      const contractWrap = document.getElementById('ledger-contract-wrap');
      const explorerBase = (integrity.evm && integrity.evm.explorerUrl) || 'https://sepolia.basescan.org';
      if (contractWrap) {
        if (integrity.evm && integrity.evm.enabled && integrity.evm.contractAddress) {
          contractWrap.innerHTML = `Contract: <a href="${escapeHtml(explorerBase)}/address/${escapeHtml(integrity.evm.contractAddress)}" target="_blank" rel="noopener" class="bc-hash-code">${escapeHtml(integrity.evm.contractAddress.slice(0, 12))}…</a>`;
        } else {
          contractWrap.innerHTML = '<span class="badge badge-opacity-warning">Local Ed25519 Mode (Deploy Base Sepolia to anchor on-chain)</span>';
        }
      }
      const validEl = document.getElementById('ledger-chain-valid');
      if (validEl) {
        validEl.className = integrity.valid ? 'badge badge-opacity-success' : 'badge badge-opacity-danger';
        validEl.textContent = integrity.valid ? '✓ Valid Ed25519 Hash Chain' : '✗ Chain Tampered';
      }

      ledgerBody.innerHTML = ledgerData.blocks
        .map(
          (b) => `
          <tr>
            <td><strong>#${b.block_index}</strong></td>
            <td><span class="badge badge-opacity-info">${escapeHtml(b.event_type)}</span></td>
            <td><span class="small">${escapeHtml(b.resource_type || '-')}</span><br><span class="bc-hash-code">${escapeHtml(b.resource_id || '-')}</span></td>
            <td><span class="bc-hash-code" title="Pseudonymous Patient ID (Zero PII)">${escapeHtml(b.patient_pseudo_id.slice(0, 14))}…</span></td>
            <td><span class="bc-hash-code" title="${escapeHtml(b.payload_hash)}">${escapeHtml(b.payload_hash.slice(0, 16))}…</span></td>
            <td><span class="bc-hash-code" title="${escapeHtml(b.block_hash)}">${escapeHtml(b.block_hash.slice(0, 16))}…</span></td>
            <td>${
              b.onchain_tx_hash
                ? `<a href="${escapeHtml(explorerBase)}/tx/${escapeHtml(b.onchain_tx_hash)}" target="_blank" rel="noopener" class="bc-hash-code">${escapeHtml(b.onchain_tx_hash.slice(0, 12))}… ↗</a>`
                : '<span class="text-muted small">Local</span>'
            }</td>
            <td class="small text-muted">${new Date(b.timestamp).toLocaleString()}</td>
          </tr>
        `
        )
        .join('');

      consentBody.innerHTML = consentData.consents
        .map((c) => {
          const badgeClass =
            c.status === 'active'
              ? 'badge-opacity-success'
              : c.status === 'pending_otp'
              ? 'badge-opacity-warning'
              : 'badge-opacity-danger';
          return `
            <tr>
              <td><strong>${escapeHtml(c.patient_name || c.patient_id)}</strong><div class="small text-muted">${escapeHtml(c.blockcare_id || '')}</div></td>
              <td>${escapeHtml(c.physician_name || c.grantee_physician_id)}<div class="small text-muted">${escapeHtml(c.clinic_name || '')}</div></td>
              <td><span class="badge ${badgeClass}">${escapeHtml(c.status)}</span></td>
              <td class="small">Block #${c.ledger_block_index ?? '-'}</td>
              <td>
                ${
                  c.status === 'pending_otp'
                    ? `<button type="button" class="btn btn-xs btn-bc-green bc-approve-consent" data-id="${escapeHtml(c.id)}">Approve (PIN/OTP)</button>`
                    : ''
                }
                ${
                  c.status === 'active'
                    ? `<button type="button" class="btn btn-xs btn-outline-danger bc-revoke-consent" data-id="${escapeHtml(c.id)}">Revoke</button>`
                    : ''
                }
              </td>
            </tr>
          `;
        })
        .join('');

      consentBody.querySelectorAll('.bc-approve-consent').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const code = window.prompt(
            'Enter the 6-digit SMS/USSD OTP (see SMS Outbox below) OR Patient USSD PIN (default demo PIN: 1234):',
            '1234'
          );
          if (!code) return;
          try {
            const payload =
              code.trim().length === 6
                ? { consentId: btn.dataset.id, otp: code.trim() }
                : { consentId: btn.dataset.id, pin: code.trim() };
            const res = await apiFetch('/api/consent/approve', {
              method: 'POST',
              body: JSON.stringify(payload),
            });
            showToast(`Consent granted & signed on Ledger Block #${res.ledgerBlockIndex}!`);
            await refreshAll();
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
      });

      consentBody.querySelectorAll('.bc-revoke-consent').forEach((btn) => {
        btn.addEventListener('click', async () => {
          try {
            const res = await apiFetch('/api/consent/revoke', {
              method: 'POST',
              body: JSON.stringify({ consentId: btn.dataset.id }),
            });
            showToast(`Consent revoked on Ledger Block #${res.ledgerBlockIndex}.`, 'warn');
            await refreshAll();
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
      });

      smsBox.innerHTML = smsData.messages
        .map(
          (m) => `
          <div class="border rounded p-2 mb-2 bg-light">
            <div class="d-flex justify-content-between small">
              <strong><span class="badge badge-opacity-primary">${escapeHtml(m.channel)}</span> To ${escapeHtml(m.phone_masked)}</strong>
              <span class="text-muted">${new Date(m.created_at).toLocaleTimeString()}</span>
            </div>
            <div class="small mt-1">${escapeHtml(m.message)}</div>
          </div>
        `
        )
        .join('');
    }

    const reqForm = document.getElementById('bc-consent-request-form');
    if (reqForm) {
      reqForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const res = await apiFetch('/api/consent/request', {
            method: 'POST',
            body: JSON.stringify({
              patientId: reqPatientSel.value,
              physicianId: reqDocSel.value,
            }),
          });
          showToast(`USSD/SMS OTP sent (Demo OTP: ${res.otpPreview}). Recorded at Block #${res.ledgerBlockIndex}.`);
          await refreshAll();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    }

    const verifyAllBtn = document.getElementById('bc-run-full-audit-btn');
    if (verifyAllBtn) {
      verifyAllBtn.addEventListener('click', async () => {
        try {
          const audit = await apiFetch('/api/ledger/verify', { method: 'POST', body: '{}' });
          const ok = audit.chain.valid && audit.allResourcesValid;
          auditBanner.classList.remove('d-none');
          auditBanner.className = `alert ${ok ? 'alert-success' : 'alert-danger'} mt-3`;
          auditBanner.innerHTML = ok
            ? `<strong>✓ Full Cryptographic Audit Passed:</strong> Verified ${audit.chain.blockCount} signed hash-chained ledger blocks and decrypted/re-hashed all ${audit.resourcesChecked} off-chain HL7 FHIR records — zero tampering detected.`
            : `<strong>✗ Tampering Detected!</strong> Errors: ${escapeHtml(JSON.stringify(audit.chain.errors))}`;
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    }

    await refreshAll();
  }

  function setText(id, val) {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  }

  // ---------------- BOOTSTRAP ----------------
  document.addEventListener('DOMContentLoaded', async () => {
    await BlockCareOffline.registerServiceWorker();
    await renderNavbarStatus();

    window.addEventListener('blockcare:connectivity-changed', renderNavbarStatus);
    window.addEventListener('blockcare:queue-changed', renderNavbarStatus);
    window.addEventListener('blockcare:synced', (e) => {
      renderNavbarStatus();
      if (e.detail && e.detail.synced > 0) {
        showToast(`Auto-synced ${e.detail.synced} offline clinic record(s).`);
      }
    });

    await Promise.all([
      initDashboardPage(),
      initAddPatientPage(),
      initRecordFormPage(),
      initPatientsTablePage(),
      initPhysiciansPage(),
      initAuditConsentPage(),
    ]);
  });

  global.BlockCareApp = {
    getActiveProfile,
    setActiveProfileKey,
    apiFetch,
    showToast,
  };
})(window);
