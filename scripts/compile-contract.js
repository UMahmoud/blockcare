'use strict';

const fs = require('node:fs');
const path = require('node:path');
const solc = require('solc');

const CONTRACT_PATH = path.resolve(__dirname, '..', 'contracts', 'BlockCareLedger.sol');
const ARTIFACT_PATH = path.resolve(__dirname, '..', 'contracts', 'BlockCareLedger.artifact.json');

function compileContract() {
  const source = fs.readFileSync(CONTRACT_PATH, 'utf8');
  const input = {
    language: 'Solidity',
    sources: {
      'BlockCareLedger.sol': { content: source },
    },
    settings: {
      optimizer: { enabled: true, runs: 200 },
      outputSelection: {
        '*': {
          '*': ['abi', 'evm.bytecode.object'],
        },
      },
    },
  };

  const output = JSON.parse(solc.compile(JSON.stringify(input)));

  if (output.errors && output.errors.length) {
    const fatal = output.errors.filter((e) => e.severity === 'error');
    for (const err of output.errors) {
      console.error(err.formattedMessage);
    }
    if (fatal.length) {
      throw new Error(`Solidity compilation failed with ${fatal.length} error(s).`);
    }
  }

  const compiled = output.contracts['BlockCareLedger.sol'].BlockCareLedger;
  const artifact = {
    contractName: 'BlockCareLedger',
    compilerVersion: solc.version(),
    compiledAt: new Date().toISOString(),
    abi: compiled.abi,
    bytecode: '0x' + compiled.evm.bytecode.object,
  };

  fs.writeFileSync(ARTIFACT_PATH, JSON.stringify(artifact, null, 2));
  return artifact;
}

if (require.main === module) {
  const artifact = compileContract();
  console.log(`Compiled ${artifact.contractName} with solc ${artifact.compilerVersion}`);
  console.log(`Artifact saved to: ${ARTIFACT_PATH}`);
  console.log(`ABI entries: ${artifact.abi.length}, Bytecode size: ${(artifact.bytecode.length - 2) / 2} bytes`);
}

module.exports = { compileContract, ARTIFACT_PATH };
