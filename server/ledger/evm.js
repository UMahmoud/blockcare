'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { sha256Bytes32 } = require('../crypto/encryption');

const ARTIFACT_PATH = path.resolve(__dirname, '..', '..', 'contracts', 'BlockCareLedger.artifact.json');

// Minimal ABI matching contracts/BlockCareLedger.sol so relayer works even without running compile first
const FALLBACK_ABI = [
  'function anchorRecord(bytes32 patientPseudoId, bytes32 resourceIdHash, bytes32 contentHash, string resourceType, bytes32 clinicIdHash) external',
  'function grantConsent(bytes32 patientPseudoId, bytes32 physicianIdHash, uint64 expiresAt) external',
  'function revokeConsent(bytes32 patientPseudoId, bytes32 physicianIdHash) external',
  'function hasActiveConsent(bytes32 patientPseudoId, bytes32 physicianIdHash) external view returns (bool)',
  'function verifyRecord(bytes32 resourceIdHash, bytes32 contentHash) external view returns (bool)',
];

function toBytes32Hex(hexOrString) {
  if (typeof hexOrString === 'string' && /^0x[0-9a-fA-F]{64}$/.test(hexOrString)) {
    return hexOrString;
  }
  if (typeof hexOrString === 'string' && /^[0-9a-fA-F]{64}$/.test(hexOrString)) {
    return '0x' + hexOrString;
  }
  return sha256Bytes32(String(hexOrString || ''));
}

/**
 * Live EVM relayer for Base Sepolia (or any EVM L2: Polygon PoS, Celo, Base).
 * Activated automatically when LEDGER_RPC_URL, LEDGER_CONTRACT_ADDRESS, and LEDGER_PRIVATE_KEY are set.
 */
class EvmLedgerRelayer {
  constructor(config = {}) {
    this.rpcUrl = config.rpcUrl || process.env.LEDGER_RPC_URL || '';
    this.contractAddress = config.contractAddress || process.env.LEDGER_CONTRACT_ADDRESS || '';
    this.privateKey = config.privateKey || process.env.LEDGER_PRIVATE_KEY || '';
    this.network = config.network || process.env.LEDGER_NETWORK || 'base-sepolia';
    this.explorerUrl = (
      config.explorerUrl ||
      process.env.LEDGER_EXPLORER_URL ||
      'https://sepolia.basescan.org'
    ).replace(/\/$/, '');

    this.enabled = Boolean(this.rpcUrl && this.contractAddress && this.privateKey);
    this.contract = null;
    this.wallet = null;

    if (this.enabled) {
      let ethers;
      try {
        ({ ethers } = require('ethers'));
      } catch {
        this.enabled = false;
        this.initError = 'ethers package not installed';
        return;
      }

      let abi = FALLBACK_ABI;
      if (fs.existsSync(ARTIFACT_PATH)) {
        try {
          abi = JSON.parse(fs.readFileSync(ARTIFACT_PATH, 'utf8')).abi;
        } catch {
          abi = FALLBACK_ABI;
        }
      }

      this.provider = new ethers.JsonRpcProvider(this.rpcUrl);
      this.wallet = new ethers.Wallet(this.privateKey, this.provider);
      this.signer = new ethers.NonceManager(this.wallet);
      this.contract = new ethers.Contract(this.contractAddress, abi, this.signer);
    }
  }

  getStatus() {
    return {
      enabled: this.enabled,
      network: this.enabled ? this.network : 'local-ed25519-hashchain',
      contractAddress: this.contractAddress || null,
      relayerAddress: this.wallet ? this.wallet.address : null,
      explorerUrl: this.explorerUrl,
      initError: this.initError || null,
    };
  }

  async anchorEvent({
    eventType,
    patientPseudoId,
    resourceId,
    resourceType,
    payloadHash,
    clinicId,
    meta = {},
  }) {
    if (!this.enabled || !this.contract) return null;

    try {
      const patientBytes32 = toBytes32Hex(patientPseudoId);
      let tx = null;

      if (eventType === 'RECORD_ANCHORED') {
        tx = await this.contract.anchorRecord(
          patientBytes32,
          toBytes32Hex(resourceId),
          toBytes32Hex(payloadHash),
          resourceType || 'Unknown',
          toBytes32Hex(clinicId)
        );
      } else if (eventType === 'CONSENT_GRANTED' && meta.physicianId && meta.expiresAt) {
        const expiresUnix = Math.floor(new Date(meta.expiresAt).getTime() / 1000);
        tx = await this.contract.grantConsent(
          patientBytes32,
          toBytes32Hex(meta.physicianId),
          expiresUnix
        );
      } else if (eventType === 'CONSENT_REVOKED' && meta.physicianId) {
        tx = await this.contract.revokeConsent(
          patientBytes32,
          toBytes32Hex(meta.physicianId)
        );
      }

      if (!tx) return null;
      return {
        txHash: tx.hash,
        network: this.network,
        explorerTxUrl: `${this.explorerUrl}/tx/${tx.hash}`,
      };
    } catch (err) {
      if (this.signer && typeof this.signer.reset === 'function') {
        this.signer.reset();
      }
      // Never block urgent clinical care if public RPC is temporarily unreachable;
      // local Ed25519 hash chain remains authoritative and can be reconciled later.
      console.warn(`[EVM Relayer] Failed to anchor ${eventType} on ${this.network}: ${err.message}`);
      return null;
    }
  }

  async verifyRecordOnChain(resourceId, contentHash) {
    if (!this.enabled || !this.contract) {
      return { checked: false, reason: 'EVM relayer not configured' };
    }
    try {
      const verified = await this.contract.verifyRecord(
        toBytes32Hex(resourceId),
        toBytes32Hex(contentHash)
      );
      return {
        checked: true,
        verified: Boolean(verified),
        network: this.network,
        contractAddress: this.contractAddress,
      };
    } catch (err) {
      return { checked: false, reason: err.message };
    }
  }
}

module.exports = { EvmLedgerRelayer, toBytes32Hex };
