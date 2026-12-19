'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { canonicalize, sha256Hex } = require('../crypto/encryption');
const { EvmLedgerRelayer } = require('./evm');

const GENESIS_PREV_HASH = '0'.repeat(64);

function loadOrCreateSigningKeys(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const privFile = path.join(dataDir, 'ledger-ed25519-private.pem');
  const pubFile = path.join(dataDir, 'ledger-ed25519-public.pem');

  if (fs.existsSync(privFile) && fs.existsSync(pubFile)) {
    const privateKey = crypto.createPrivateKey(fs.readFileSync(privFile, 'utf8'));
    const publicKey = crypto.createPublicKey(fs.readFileSync(pubFile, 'utf8'));
    return { privateKey, publicKey, publicKeyPem: fs.readFileSync(pubFile, 'utf8') };
  }

  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const privPem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const pubPem = publicKey.export({ type: 'spki', format: 'pem' });
  fs.writeFileSync(privFile, privPem, { mode: 0o600 });
  fs.writeFileSync(pubFile, pubPem, { mode: 0o644 });

  return { privateKey, publicKey, publicKeyPem: pubPem };
}

class CryptographicLedger {
  constructor(db, options = {}) {
    this.db = db;
    this.dataDir = options.dataDir || path.join(process.cwd(), '.data');
    const keys = loadOrCreateSigningKeys(this.dataDir);
    this.privateKey = keys.privateKey;
    this.publicKey = keys.publicKey;
    this.publicKeyFingerprint = sha256Hex(keys.publicKeyPem).slice(0, 16);
    this.evmRelayer = options.evmRelayer || new EvmLedgerRelayer(options.evmConfig);
    this.networkLabel = this.evmRelayer.enabled
      ? this.evmRelayer.network
      : 'local-ed25519-hashchain';
  }

  _computeBlockHash(block) {
    return sha256Hex(
      canonicalize({
        blockIndex: block.block_index,
        prevHash: block.prev_hash,
        eventType: block.event_type,
        patientPseudoId: block.patient_pseudo_id,
        resourceId: block.resource_id || null,
        resourceType: block.resource_type || null,
        payloadHash: block.payload_hash,
        actorId: block.actor_id,
        clinicId: block.clinic_id,
        timestamp: block.timestamp,
      })
    );
  }

  _signHash(blockHash) {
    return crypto.sign(null, Buffer.from(blockHash, 'utf8'), this.privateKey).toString('base64');
  }

  _verifySignature(blockHash, signatureB64) {
    try {
      return crypto.verify(
        null,
        Buffer.from(blockHash, 'utf8'),
        this.publicKey,
        Buffer.from(signatureB64, 'base64')
      );
    } catch {
      return false;
    }
  }

  async ensureGenesis() {
    const existing = await this.db.get('SELECT block_index FROM ledger_blocks WHERE block_index = 0');
    if (existing) return;

    const timestamp = new Date().toISOString();
    const block = {
      block_index: 0,
      prev_hash: GENESIS_PREV_HASH,
      event_type: 'GENESIS',
      patient_pseudo_id: '0'.repeat(64),
      resource_id: 'genesis',
      resource_type: 'System',
      payload_hash: sha256Hex('BlockCare Northwest Nigeria Verifiable Audit Ledger v1'),
      actor_id: 'system',
      clinic_id: 'clinic-kano-1',
      timestamp,
    };
    const blockHash = this._computeBlockHash(block);
    const signature = this._signHash(blockHash);

    await this.db.query(
      `INSERT INTO ledger_blocks (
        block_index, prev_hash, block_hash, event_type, patient_pseudo_id,
        resource_id, resource_type, payload_hash, actor_id, clinic_id,
        timestamp, signature, onchain_tx_hash, onchain_network
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [
        0,
        block.prev_hash,
        blockHash,
        block.event_type,
        block.patient_pseudo_id,
        block.resource_id,
        block.resource_type,
        block.payload_hash,
        block.actor_id,
        block.clinic_id,
        block.timestamp,
        signature,
        null,
        this.networkLabel,
      ]
    );
  }

  async appendEvent({
    eventType,
    patientPseudoId,
    resourceId = null,
    resourceType = null,
    payloadHash,
    actorId,
    clinicId,
    meta = {},
  }) {
    await this.ensureGenesis();
    const latest = await this.db.get(
      'SELECT block_index, block_hash FROM ledger_blocks ORDER BY block_index DESC LIMIT 1'
    );
    const nextIndex = latest ? Number(latest.block_index) + 1 : 0;
    const prevHash = latest ? latest.block_hash : GENESIS_PREV_HASH;
    const timestamp = new Date().toISOString();

    const block = {
      block_index: nextIndex,
      prev_hash: prevHash,
      event_type: eventType,
      patient_pseudo_id: patientPseudoId,
      resource_id: resourceId,
      resource_type: resourceType,
      payload_hash: payloadHash,
      actor_id: actorId,
      clinic_id: clinicId,
      timestamp,
    };

    const blockHash = this._computeBlockHash(block);
    const signature = this._signHash(blockHash);

    // Broadcast zero-PII anchor / consent tx to Base Sepolia (or configured EVM L2) if enabled
    const evmResult = await this.evmRelayer.anchorEvent({
      eventType,
      patientPseudoId,
      resourceId,
      resourceType,
      payloadHash,
      clinicId,
      meta,
    });
    const onchainTxHash = evmResult ? evmResult.txHash : null;
    const onchainNetwork = evmResult ? evmResult.network : this.networkLabel;

    await this.db.query(
      `INSERT INTO ledger_blocks (
        block_index, prev_hash, block_hash, event_type, patient_pseudo_id,
        resource_id, resource_type, payload_hash, actor_id, clinic_id,
        timestamp, signature, onchain_tx_hash, onchain_network
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [
        nextIndex,
        prevHash,
        blockHash,
        eventType,
        patientPseudoId,
        resourceId,
        resourceType,
        payloadHash,
        actorId,
        clinicId,
        timestamp,
        signature,
        onchainTxHash,
        onchainNetwork,
      ]
    );

    return {
      blockIndex: nextIndex,
      prevHash,
      blockHash,
      signature,
      timestamp,
      network: onchainNetwork,
      onchainTxHash,
      explorerTxUrl: evmResult ? evmResult.explorerTxUrl : null,
    };
  }

  async getBlocks(limit = 50) {
    await this.ensureGenesis();
    return this.db.all(
      'SELECT * FROM ledger_blocks ORDER BY block_index DESC LIMIT $1',
      [limit]
    );
  }

  async verifyChainIntegrity() {
    await this.ensureGenesis();
    const blocks = await this.db.all('SELECT * FROM ledger_blocks ORDER BY block_index ASC');
    const errors = [];

    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];
      const expectedPrev = i === 0 ? GENESIS_PREV_HASH : blocks[i - 1].block_hash;
      if (Number(b.block_index) !== i) {
        errors.push(`Block sequence gap at index ${i} (found ${b.block_index})`);
      }
      if (b.prev_hash !== expectedPrev) {
        errors.push(`Broken hash chain at block #${b.block_index}`);
      }
      const recomputed = this._computeBlockHash(b);
      if (recomputed !== b.block_hash) {
        errors.push(`Block #${b.block_index} hash mismatch (ledger tampered)`);
      }
      if (!this._verifySignature(b.block_hash, b.signature)) {
        errors.push(`Block #${b.block_index} Ed25519 signature invalid`);
      }
    }

    return {
      valid: errors.length === 0,
      blockCount: blocks.length,
      latestBlockHash: blocks.length ? blocks[blocks.length - 1].block_hash : null,
      publicKeyFingerprint: this.publicKeyFingerprint,
      network: this.networkLabel,
      evm: this.evmRelayer.getStatus(),
      errors,
    };
  }
}

module.exports = { CryptographicLedger, GENESIS_PREV_HASH };
