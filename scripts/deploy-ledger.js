'use strict';

const { loadEnvFile, upsertEnvValues } = require('../server/config/env');
loadEnvFile();

const fs = require('node:fs');
const { ethers } = require('ethers');
const { compileContract, ARTIFACT_PATH } = require('./compile-contract');

async function main() {
  const rpcUrl = process.env.LEDGER_RPC_URL || 'https://sepolia.base.org';
  const explorerUrl = process.env.LEDGER_EXPLORER_URL || 'https://sepolia.basescan.org';
  const privateKey = process.env.LEDGER_PRIVATE_KEY;

  if (!privateKey) {
    console.error('LEDGER_PRIVATE_KEY is not set. Run `npm run wallet:new` first.');
    process.exit(1);
  }

  const artifact = fs.existsSync(ARTIFACT_PATH)
    ? JSON.parse(fs.readFileSync(ARTIFACT_PATH, 'utf8'))
    : compileContract();

  const provider = new ethers.JsonRpcProvider(rpcUrl);
  const wallet = new ethers.Wallet(privateKey, provider);
  const network = await provider.getNetwork();
  const balance = await provider.getBalance(wallet.address);

  console.log(`Deploying BlockCareLedger to chainId=${network.chainId} (${rpcUrl})`);
  console.log(`  Deployer : ${wallet.address}`);
  console.log(`  Balance  : ${ethers.formatEther(balance)} ETH`);

  if (balance === 0n) {
    console.error('\nInsufficient testnet ETH balance (0 ETH).');
    console.error(`Please send free Base Sepolia ETH to ${wallet.address} from a faucet and re-run \`npm run contract:deploy\`.`);
    process.exit(1);
  }

  const factory = new ethers.ContractFactory(artifact.abi, artifact.bytecode, wallet);
  const contract = await factory.deploy();
  console.log(`  Deploy Tx: ${contract.deploymentTransaction().hash}`);
  console.log('  Waiting for confirmation...');
  await contract.waitForDeployment();

  const address = await contract.getAddress();
  upsertEnvValues({
    LEDGER_NETWORK: process.env.LEDGER_NETWORK || 'base-sepolia',
    LEDGER_CONTRACT_ADDRESS: address,
  });

  console.log('\nBlockCareLedger deployed successfully!');
  console.log(`  Contract : ${address}`);
  console.log(`  Explorer : ${explorerUrl}/address/${address}`);
  console.log('  Saved LEDGER_CONTRACT_ADDRESS to .env');
}

main().catch((err) => {
  console.error('Contract deployment failed:', err.message);
  process.exit(1);
});
