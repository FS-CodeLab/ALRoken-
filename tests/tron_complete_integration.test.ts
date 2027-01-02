import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  DEFAULT_TREASURY_WALLET_ADDRESS,
  getTreasuryWalletConfig,
  getTronNetworkConfig,
  OFFICIAL_MAINNET_USDT_CONTRACT,
} from '../server/tron/tronNetworkConfig.ts';
import {
  tronAccountService,
  tronAddressValidator,
  tronWebhookHandler,
} from '../server/tron/tronCore.ts';

test('Corporate treasury address TCtv91EAqUUL2X7ktJmL6DygUaXudz7GYV is valid TRON Base58Check', () => {
  assert.equal(tronAddressValidator.isValid(DEFAULT_TREASURY_WALLET_ADDRESS), true);
  assert.equal(tronAddressValidator.isValid('TCtv91EAqUUL2X7ktJmL6DygUaXudz7GYX'), false);
  const hex = tronAddressValidator.toHex(DEFAULT_TREASURY_WALLET_ADDRESS);
  assert.equal(tronAddressValidator.toBase58(hex), DEFAULT_TREASURY_WALLET_ADDRESS);
});

test('Nile never accepts Mainnet USDT contract & signer stays SIGNER_DISABLED without external signer', () => {
  const prevNile = process.env.TRON_USDT_NILE_CONTRACT;
  const prevProv = process.env.TRON_SIGNER_PROVIDER;
  try {
    process.env.TRON_USDT_NILE_CONTRACT = OFFICIAL_MAINNET_USDT_CONTRACT;
    delete process.env.TRON_SIGNER_PROVIDER;

    const nile = getTronNetworkConfig('nile');
    assert.equal(nile.usdtContractAddress, '');
    assert.equal(nile.usdtContractConfigured, false);
    assert.equal(nile.isTestnet, true);

    const mainnet = getTronNetworkConfig('mainnet');
    assert.equal(mainnet.usdtContractAddress, OFFICIAL_MAINNET_USDT_CONTRACT);
    assert.equal(mainnet.usdtDecimals, 6);
    assert.equal(mainnet.isTestnet, false);

    const snap = getTreasuryWalletConfig('mainnet');
    assert.equal(snap.signerStatus, 'SIGNER_DISABLED');
    assert.equal(snap.mainnetReady, false);
    assert.equal(snap.ownershipVerificationStatus, 'UNVERIFIED_PUBLIC_ADDRESS_ONLY');
  } finally {
    if (prevNile === undefined) delete process.env.TRON_USDT_NILE_CONTRACT;
    else process.env.TRON_USDT_NILE_CONTRACT = prevNile;
    if (prevProv === undefined) delete process.env.TRON_SIGNER_PROVIDER;
    else process.env.TRON_SIGNER_PROVIDER = prevProv;
  }
});

test('Ownership challenge is non-financial and webhook HMAC rejects forged signatures', () => {
  const ch = tronAccountService.createOwnershipChallenge(DEFAULT_TREASURY_WALLET_ADDRESS, 'nile');
  assert.equal(ch.status, 'AWAITING_SIGNATURE');
  assert.ok(ch.message.includes('Non-financial proof only'));

  const secret = 'test_webhook_secret_123';
  const body = JSON.stringify({ txId: 'a'.repeat(64), network: 'nile' });
  const goodSig = crypto.createHmac('sha256', secret).update(body).digest('hex');
  assert.equal(tronWebhookHandler.verifyHmacSignature(body, goodSig, secret), true);
  assert.equal(tronWebhookHandler.verifyHmacSignature(body, '0'.repeat(64), secret), false);
});
