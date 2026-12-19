// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title BlockCareLedger
 * @notice Lightweight, zero-PII on-chain anchoring & patient consent registry for BlockCare (NW Nigeria).
 *         Clinical HL7 FHIR records remain encrypted off-chain in PostgreSQL; only SHA-256 content hashes
 *         and timestamped consent events are anchored on-chain (Base / Polygon PoS / Celo).
 */
contract BlockCareLedger {
    address public admin;
    mapping(address => bool) public authorizedRelayers;

    struct RecordAnchor {
        bytes32 patientPseudoId;
        bytes32 contentHash;
        string resourceType;
        bytes32 clinicIdHash;
        uint64 anchoredAt;
        bool exists;
    }

    struct ConsentGrant {
        uint64 grantedAt;
        uint64 expiresAt;
        bool revoked;
    }

    // resourceIdHash => RecordAnchor
    mapping(bytes32 => RecordAnchor) public records;

    // keccak256(patientPseudoId, physicianIdHash) => ConsentGrant
    mapping(bytes32 => ConsentGrant) public consents;

    event RelayerUpdated(address indexed relayer, bool authorized);

    event RecordAnchored(
        bytes32 indexed patientPseudoId,
        bytes32 indexed resourceIdHash,
        bytes32 contentHash,
        string resourceType,
        bytes32 clinicIdHash,
        uint64 anchoredAt
    );

    event ConsentGranted(
        bytes32 indexed patientPseudoId,
        bytes32 indexed physicianIdHash,
        uint64 grantedAt,
        uint64 expiresAt
    );

    event ConsentRevoked(
        bytes32 indexed patientPseudoId,
        bytes32 indexed physicianIdHash,
        uint64 revokedAt
    );

    modifier onlyAdmin() {
        require(msg.sender == admin, "BlockCare: caller is not admin");
        _;
    }

    modifier onlyRelayer() {
        require(authorizedRelayers[msg.sender] || msg.sender == admin, "BlockCare: unauthorized relayer");
        _;
    }

    constructor() {
        admin = msg.sender;
        authorizedRelayers[msg.sender] = true;
    }

    function setRelayer(address relayer, bool authorized) external onlyAdmin {
        authorizedRelayers[relayer] = authorized;
        emit RelayerUpdated(relayer, authorized);
    }

    function anchorRecord(
        bytes32 patientPseudoId,
        bytes32 resourceIdHash,
        bytes32 contentHash,
        string calldata resourceType,
        bytes32 clinicIdHash
    ) external onlyRelayer {
        require(contentHash != bytes32(0), "BlockCare: empty content hash");
        uint64 ts = uint64(block.timestamp);
        records[resourceIdHash] = RecordAnchor({
            patientPseudoId: patientPseudoId,
            contentHash: contentHash,
            resourceType: resourceType,
            clinicIdHash: clinicIdHash,
            anchoredAt: ts,
            exists: true
        });

        emit RecordAnchored(patientPseudoId, resourceIdHash, contentHash, resourceType, clinicIdHash, ts);
    }

    function grantConsent(
        bytes32 patientPseudoId,
        bytes32 physicianIdHash,
        uint64 expiresAt
    ) external onlyRelayer {
        require(expiresAt > uint64(block.timestamp), "BlockCare: expiry must be in the future");
        bytes32 key = keccak256(abi.encodePacked(patientPseudoId, physicianIdHash));
        uint64 ts = uint64(block.timestamp);
        consents[key] = ConsentGrant({grantedAt: ts, expiresAt: expiresAt, revoked: false});

        emit ConsentGranted(patientPseudoId, physicianIdHash, ts, expiresAt);
    }

    function revokeConsent(bytes32 patientPseudoId, bytes32 physicianIdHash) external onlyRelayer {
        bytes32 key = keccak256(abi.encodePacked(patientPseudoId, physicianIdHash));
        consents[key].revoked = true;

        emit ConsentRevoked(patientPseudoId, physicianIdHash, uint64(block.timestamp));
    }

    function hasActiveConsent(bytes32 patientPseudoId, bytes32 physicianIdHash) external view returns (bool) {
        bytes32 key = keccak256(abi.encodePacked(patientPseudoId, physicianIdHash));
        ConsentGrant memory grant = consents[key];
        return grant.grantedAt != 0 && !grant.revoked && grant.expiresAt > uint64(block.timestamp);
    }

    function verifyRecord(bytes32 resourceIdHash, bytes32 contentHash) external view returns (bool) {
        RecordAnchor memory anchor = records[resourceIdHash];
        return anchor.exists && anchor.contentHash == contentHash;
    }
}
