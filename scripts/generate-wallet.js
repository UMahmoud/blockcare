'use strict';

const { loadEnvFile, upsertEnvValues } = require('../server/config/env');
loadEnvFile();

const { ethers } = require('ethers');

function main() {
  const force = process.argv.includes('--force');

  if (process.env.LEDGER_PRIVATE_KEY && !force) {
    const existing = new ethers.Wallet(process.env.LEDGER_PRIVATE_KEY);
    console.log('Existing testnet relayer wallet already configured in .env:');
    console.log(`  Address : ${existing.address}`);
    console.log('  (Run `node scripts/generate-wallet.js --force` to replace it.)');
    return;
  }

  const wallet = ethers.Wallet.createRandom();
  upsertEnvValues({
    LEDGER_NETWORK: process.env.LEDGER_NETWORK || 'base-sepolia',
    LEDGER_RPC_URL: process.env.LEDGER_RPC_URL || 'https://sepolia.base.org',
    LEDGER_CHAIN_ID: process.env.LEDGER_CHAIN_ID || '84532',
    LEDGER_EXPLORER_URL: process.env.LEDGER_EXPLORER_URL || 'https://sepolia.basescan.org',
    LEDGER_PRIVATE_KEY: wallet.privateKey,
  });

  console.log('Generated new Base Sepolia testnet deployer/relayer wallet and saved to .env (gitignored):');
  console.log(`  Address : ${wallet.address}`);
  console.log('');
  console.log('Next steps to deploy BlockCareLedger.sol to Base Sepolia:');
  console.log('  1. Fund this address with free Base Sepolia ETH (~0.005 ETH is plenty):');
  console.log('     - https://www.alchemy.com/faucets/base-sepolia');
  console.log('     - https://portal.cdp.coinbase.com/products/faucet');
  console.log('     - https://faucet.quicknode.com/base/sepolia');
  console.log('  2. Deploy the contract:');
  console.log('     npm run contract:deploy');
}

main();
