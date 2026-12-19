'use strict';

const { loadEnvFile } = require('./config/env');
loadEnvFile();

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { URL } = require('node:url');

const { loadOrCreateMasterKey } = require('./crypto/encryption');
const { createDatabase } = require('./db');
const { CryptographicLedger } = require('./ledger');
const { BlockCareService } = require('./services/blockcare');

const ROOT_DIR = path.resolve(__dirname, '..');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.eot': 'application/vnd.ms-fontobject',
  '.map': 'application/json',
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};

const PUBLIC_ROOT_FILES = new Set([
  '/index.html',
  '/manifest.webmanifest',
  '/sw.js',
]);

const PUBLIC_DIR_PREFIXES = [
  '/css/',
  '/fonts/',
  '/images/',
  '/js/',
  '/pages/',
  '/partials/',
  '/vendors/',
];

function sendJson(res, statusCode, data) {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 2 * 1024 * 1024) {
        reject(new Error('Request payload too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function getActorFromHeaders(req, body = {}) {
  return {
    actorRole: req.headers['x-blockcare-role'] || body.actorRole || 'clerk',
    actorId: req.headers['x-blockcare-actor'] || body.actorId || 'clerk-kano-1',
    clinicId: req.headers['x-blockcare-clinic'] || body.clinicId || 'clinic-kano-1',
  };
}

function isPublicStaticPath(normalizedPath) {
  if (
    !normalizedPath.startsWith('/') ||
    normalizedPath.includes('..') ||
    normalizedPath.includes('\\') ||
    normalizedPath.includes('\0') ||
    normalizedPath.split('/').some((segment) => segment.startsWith('.'))
  ) {
    return false;
  }
  if (PUBLIC_ROOT_FILES.has(normalizedPath)) return true;
  return PUBLIC_DIR_PREFIXES.some((prefix) => normalizedPath.startsWith(prefix));
}

function serveStaticFile(req, res, pathname) {
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    res.writeHead(400, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain' });
    res.end('Bad Request');
    return;
  }

  // Strictly allowlist public PWA frontend files/directories (blocks .env, .data, server/, scripts/, etc.)
  const normalized = path.posix.normalize(decodedPath === '/' ? '/index.html' : decodedPath);
  if (!isPublicStaticPath(normalized)) {
    res.writeHead(403, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain' });
    res.end('Forbidden');
    return;
  }

  const filePath = path.resolve(ROOT_DIR, `.${normalized}`);
  if (!filePath.startsWith(ROOT_DIR + path.sep)) {
    res.writeHead(403, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain' });
    res.end('Forbidden');
    return;
  }

  fs.stat(filePath, (err, stats) => {
    if (err || !stats.isFile()) {
      res.writeHead(404, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain' });
      res.end('Not Found');
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const headers = { ...SECURITY_HEADERS, 'Content-Type': contentType };

    // Service worker must never be stale-cached by browsers or CDN proxies (e.g. Cloudflare)
    if (normalized === '/sw.js') {
      headers['Cache-Control'] = 'no-cache, no-store, must-revalidate';
      headers['Service-Worker-Allowed'] = '/';
    } else if (ext === '.html') {
      headers['Cache-Control'] = 'no-cache';
    } else {
      headers['Cache-Control'] = 'public, max-age=3600';
    }

    res.writeHead(200, headers);
    fs.createReadStream(filePath).pipe(res);
  });
}

async function createApp(options = {}) {
  const dataDir = options.dataDir || path.join(ROOT_DIR, '.data');
  const masterKey = loadOrCreateMasterKey(dataDir);
  const db = await createDatabase({ ...options, dataDir });
  const ledger = new CryptographicLedger(db, { dataDir });
  const service = new BlockCareService(db, ledger, masterKey);
  await service.init();

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      const pathname = url.pathname;
      const method = req.method.toUpperCase();

      if (pathname.startsWith('/api/')) {
        // GET /api/health
        if (method === 'GET' && pathname === '/api/health') {
          const chain = await ledger.verifyChainIntegrity();
          return sendJson(res, 200, {
            status: 'ok',
            region: 'Northwest Nigeria',
            storageEngine: db.engine,
            fhirVersion: 'R4',
            ledger: chain,
            timestamp: new Date().toISOString(),
          });
        }

        // GET /api/dashboard
        if (method === 'GET' && pathname === '/api/dashboard') {
          const physicianId = url.searchParams.get('physicianId') || 'doc-amira';
          const summary = await service.getDashboardSummary(physicianId);
          return sendJson(res, 200, summary);
        }

        // GET /api/physicians
        if (method === 'GET' && pathname === '/api/physicians') {
          const physicians = await service.listPhysicians();
          return sendJson(res, 200, { physicians });
        }

        // GET /api/clinics
        if (method === 'GET' && pathname === '/api/clinics') {
          const clinics = await service.listClinics();
          return sendJson(res, 200, { clinics });
        }

        // GET /api/fhir/Patient
        if (method === 'GET' && pathname === '/api/fhir/Patient') {
          const physicianId = url.searchParams.get('physicianId') || null;
          const patients = await service.listPatients(physicianId);
          return sendJson(res, 200, { patients });
        }

        // POST /api/fhir/Patient
        if (method === 'POST' && pathname === '/api/fhir/Patient') {
          const body = await readJsonBody(req);
          const actor = getActorFromHeaders(req, body);
          const result = await service.registerPatient(body, actor);
          return sendJson(res, 201, result);
        }

        // POST /api/patients/:id/assign
        const assignMatch = pathname.match(/^\/api\/patients\/([^/]+)\/assign$/);
        if (method === 'POST' && assignMatch) {
          const body = await readJsonBody(req);
          const actor = getActorFromHeaders(req, body);
          const result = await service.assignPhysician(assignMatch[1], body.physicianId, actor);
          return sendJson(res, 200, result);
        }

        // GET /api/fhir/Patient/:id/$everything
        const everythingMatch = pathname.match(/^\/api\/fhir\/Patient\/([^/]+)\/\$everything$/);
        if (method === 'GET' && everythingMatch) {
          const actor = getActorFromHeaders(req);
          const actorRole = url.searchParams.get('role') || actor.actorRole;
          const actorId = url.searchParams.get('actorId') || actor.actorId;
          const data = await service.getPatientEverything(everythingMatch[1], {
            actorRole,
            actorId,
          });
          return sendJson(res, 200, data);
        }

        // POST /api/fhir/clinical-visit
        if (method === 'POST' && pathname === '/api/fhir/clinical-visit') {
          const body = await readJsonBody(req);
          const actor = getActorFromHeaders(req, body);
          const result = await service.createClinicalVisit(body, actor);
          return sendJson(res, 201, result);
        }

        // GET /api/fhir/Resource/:id/verify
        const verifyResMatch = pathname.match(/^\/api\/fhir\/Resource\/([^/]+)\/verify$/);
        if (method === 'GET' && verifyResMatch) {
          const result = await service.verifyResourceIntegrity(verifyResMatch[1]);
          return sendJson(res, 200, result);
        }

        // GET /api/consent
        if (method === 'GET' && pathname === '/api/consent') {
          const patientId = url.searchParams.get('patientId') || null;
          const consents = await service.listConsents(patientId);
          return sendJson(res, 200, { consents });
        }

        // POST /api/consent/request
        if (method === 'POST' && pathname === '/api/consent/request') {
          const body = await readJsonBody(req);
          const result = await service.requestConsent(body);
          return sendJson(res, 201, result);
        }

        // POST /api/consent/approve
        if (method === 'POST' && pathname === '/api/consent/approve') {
          const body = await readJsonBody(req);
          const result = await service.approveConsent(body);
          return sendJson(res, 200, result);
        }

        // POST /api/consent/revoke
        if (method === 'POST' && pathname === '/api/consent/revoke') {
          const body = await readJsonBody(req);
          const actor = getActorFromHeaders(req, body);
          const result = await service.revokeConsent({
            consentId: body.consentId,
            actorId: actor.actorId,
          });
          return sendJson(res, 200, result);
        }

        // GET /api/sms-outbox
        if (method === 'GET' && pathname === '/api/sms-outbox') {
          const messages = await service.listSmsOutbox(40);
          return sendJson(res, 200, { messages });
        }

        // GET /api/ledger
        if (method === 'GET' && pathname === '/api/ledger') {
          const limit = Math.min(Number(url.searchParams.get('limit') || 60), 200);
          const [blocks, integrity] = await Promise.all([
            ledger.getBlocks(limit),
            ledger.verifyChainIntegrity(),
          ]);
          return sendJson(res, 200, { integrity, blocks });
        }

        // POST /api/ledger/verify
        if (method === 'POST' && pathname === '/api/ledger/verify') {
          const audit = await service.verifyAllResources();
          return sendJson(res, 200, audit);
        }

        // POST /api/sync/batch
        if (method === 'POST' && pathname === '/api/sync/batch') {
          const body = await readJsonBody(req);
          const result = await service.processSyncBatch(body.mutations || []);
          return sendJson(res, 200, result);
        }

        return sendJson(res, 404, { error: 'API route not found' });
      }

      serveStaticFile(req, res, pathname);
    } catch (err) {
      const status = err.statusCode || 400;
      sendJson(res, status, {
        error: err.message || 'Internal server error',
        code: err.code || null,
      });
    }
  });

  return { server, db, ledger, service };
}

if (require.main === module) {
  const PORT = Number(process.env.PORT || 3000);
  const HOST = process.env.HOST || '0.0.0.0';
  createApp()
    .then(({ server, db, ledger }) => {
      server.listen(PORT, HOST, () => {
        const evm = ledger.evmRelayer.getStatus();
        console.log(`BlockCare NW Nigeria PWA Server running at http://${HOST}:${PORT}`);
        console.log(`  Off-chain DB : ${db.engine} (HL7 FHIR R4, AES-256-GCM encrypted)`);
        console.log(`  Ledger       : ${ledger.networkLabel} (pubkey ${ledger.publicKeyFingerprint})`);
        if (evm.enabled) {
          console.log(`  On-chain EVM : ${evm.network} · Contract ${evm.contractAddress}`);
        } else {
          console.log('  On-chain EVM : disabled (set LEDGER_CONTRACT_ADDRESS + LEDGER_PRIVATE_KEY to anchor on Base Sepolia)');
        }
      });
    })
    .catch((err) => {
      console.error('Failed to start BlockCare server:', err);
      process.exit(1);
    });
}

module.exports = { createApp };
