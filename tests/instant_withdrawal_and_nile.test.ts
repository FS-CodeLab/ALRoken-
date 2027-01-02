import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import {
  deriveTronAddressFromPrivateKeyHex,
  publicKeyToTronAddress,
  type TronSignedTransaction,
  type TronUnsignedTransaction,
} from '../server/tronCrypto.ts';
import { tronAccountService } from '../server/tron/tronCore.ts';
import { tronNileVerificationService } from '../server/tron/tronNileVerificationService.ts';
import {
  assertSafeSignerEndpoint,
  createEnvExternalSignerClient,
  type TronExternalSigner,
} from '../server/tron/externalSignerClient.ts';
import {
  InstantWithdrawalEngine,
  type InstantWithdrawalChainAdapter,
  type OnChainTxCheckResult,
  type TreasuryOnChainSnapshot,
} from '../server/tron/instantWithdrawalEngine.ts';
import { OFFICIAL_MAINNET_USDT_CONTRACT } from '../server/tron/tronNetworkConfig.ts';

const VALID_DEST = 'TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf';
const VALID_BLOCKED = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';
const FAKE_TXID = 'a'.repeat(64);
const VALID_SIG_HEX = '1'.repeat(128) + '1b';

function makeDummyUnsignedTx(): TronUnsignedTransaction {
  return {
    txID: FAKE_TXID,
    raw_data: { test: true },
    raw_data_hex: '0a02abcd',
    visible: true,
  };
}

function makeTestSigner(mode: 'READY' | 'DISABLED' | 'FAIL_SIGN'): TronExternalSigner {
  return {
    getConfigStatus() {
      if (mode === 'DISABLED') {
        return {
          status: 'SIGNER_DISABLED',
          provider: null,
          endpointConfigured: false,
          secretConfigured: false,
          missingVars: ['TRON_SIGNER_PROVIDER', 'TRON_SIGNER_ENDPOINT', 'TRON_SIGNER_SECRET'],
          reasonAr: 'خدمة التوقيع معطلة (SIGNER_DISABLED)',
        };
      }
      return {
        status: 'SIGNER_READY',
        provider: 'TEST_HSM_ADAPTER',
        endpointConfigured: true,
        secretConfigured: true,
        missingVars: [],
        reasonAr: null,
      };
    },
    async signTransaction(req) {
      if (mode === 'DISABLED') {
        return { ok: false, code: 'SIGNER_DISABLED', messageAr: 'خدمة التوقيع معطلة' };
      }
      if (mode === 'FAIL_SIGN') {
        return { ok: false, code: 'SIGNER_HTTP_ERROR', messageAr: 'فشل التوقيع الخارجي' };
      }
      const signedTx: TronSignedTransaction = {
        ...req.unsignedTx,
        signature: [VALID_SIG_HEX],
      };
      return {
        ok: true,
        signedTx,
        signerProvider: 'TEST_HSM_ADAPTER',
        signedAtIso: new Date().toISOString(),
      };
    },
  };
}

function makeTestChain(opts?: {
  usdtMicro?: string;
  trxSun?: string;
  sufficientForFees?: boolean;
  snapshotError?: string;
  broadcastOk?: boolean;
  txStatus?: OnChainTxCheckResult;
}): InstantWithdrawalChainAdapter {
  const snapshot: TreasuryOnChainSnapshot = {
    address: 'TCtv91EAqUUL2X7ktJmL6DygUaXudz7GYV',
    activated: true,
    usdtBalanceMicro: opts?.usdtMicro ?? '10000000000', // 10,000 USDT
    trxBalanceSun: opts?.trxSun ?? '1000000000', // 1,000 TRX
    energyAvailable: 100_000,
    bandwidthAvailable: 600,
    estimatedBurnTrxSun: '0',
    sufficientForFees: opts?.sufficientForFees ?? true,
  };
  return {
    async getTreasurySnapshot() {
      if (opts?.snapshotError) throw new Error(opts.snapshotError);
      return snapshot;
    },
    async buildTrc20TransferTx() {
      return makeDummyUnsignedTx();
    },
    async broadcastSignedTx() {
      if (opts?.broadcastOk === false) {
        return { ok: false, code: 'BROADCAST_ERR', message: 'رفضت الشبكة البث' };
      }
      return { ok: true, txid: FAKE_TXID };
    },
    async getTransactionStatus() {
      return (
        opts?.txStatus ?? {
          found: true,
          blockNumber: 123456,
          confirmations: 5,
          receiptStatus: 'SUCCESS',
        }
      );
    },
  };
}

function setupEnvContract() {
  process.env.TRON_USDT_NILE_CONTRACT = VALID_DEST;
}

// 1. Successful automatic withdrawal
test('1. Instant automatic withdrawal succeeds end-to-end without manual approval', async () => {
  setupEnvContract();
  const engine = new InstantWithdrawalEngine({
    filePath: ':memory:',
    signer: makeTestSigner('READY'),
    chain: makeTestChain(),
    initialConfig: {
      autoWithdrawalEnabled: true,
      emergencyStop: false,
      network: 'nile',
      requiredConfirmations: 1,
      networkFeeMicro: '1000000',
      serviceFeeMicro: '500000',
    },
  });
  await engine.seedOrAdjustBalance({ userId: 'u1', availableMicro: '50000000', kycVerified: true });

  const res = await engine.executeInstantWithdrawal({
    userId: 'u1',
    destinationAddress: VALID_DEST,
    amountUsdt: '10',
    idempotencyKey: 'idem-success-001',
    confirmedByUser: true,
  });

  assert.equal(res.idempotentReplay, false);
  assert.equal(res.withdrawal.status, 'COMPLETED');
  assert.equal(res.withdrawal.txHash, FAKE_TXID);
  assert.ok(res.withdrawal.reserveJournalId);
  assert.ok(res.withdrawal.settleJournalId);

  // User balance: 50 - (10 + 1 + 0.5) = 38.5 USDT, reserved = 0
  const bal = engine.getUserBalance('u1');
  assert.equal(bal.availableMicro, '38500000');
  assert.equal(bal.reservedMicro, '0');
  assert.ok(engine.getUserNotifications('u1').some((n) => n.status === 'COMPLETED'));
});

// 2. Insufficient balance
test('2. Insufficient user balance blocks withdrawal with zero debit', async () => {
  setupEnvContract();
  const engine = new InstantWithdrawalEngine({
    filePath: ':memory:',
    signer: makeTestSigner('READY'),
    chain: makeTestChain(),
    initialConfig: { autoWithdrawalEnabled: true, network: 'nile' },
  });
  await engine.seedOrAdjustBalance({ userId: 'u2', availableMicro: '5000000' }); // Only 5 USDT

  const res = await engine.executeInstantWithdrawal({
    userId: 'u2',
    destinationAddress: VALID_DEST,
    amountUsdt: '10',
    idempotencyKey: 'idem-insuff-002',
    confirmedByUser: true,
  });

  assert.equal(res.withdrawal.status, 'SECURITY_BLOCKED');
  assert.equal(res.withdrawal.failureCode, 'INSUFFICIENT_BALANCE');
  assert.equal(engine.getUserBalance('u2').availableMicro, '5000000');
});

// 3. Invalid TRON address
test('3. Invalid TRON address is blocked immediately', async () => {
  setupEnvContract();
  const engine = new InstantWithdrawalEngine({
    filePath: ':memory:',
    signer: makeTestSigner('READY'),
    chain: makeTestChain(),
    initialConfig: { autoWithdrawalEnabled: true, network: 'nile' },
  });
  await engine.seedOrAdjustBalance({ userId: 'u3', availableMicro: '50000000' });

  const res = await engine.executeInstantWithdrawal({
    userId: 'u3',
    destinationAddress: 'TINVALIDADDRESS1234567890123456789',
    amountUsdt: '10',
    idempotencyKey: 'idem-badaddr-003',
    confirmedByUser: true,
  });

  assert.equal(res.withdrawal.status, 'SECURITY_BLOCKED');
  assert.equal(res.withdrawal.failureCode, 'INVALID_TRON_ADDRESS');
});

// 4. Insufficient on-chain treasury liquidity (with reserve ratio)
test('4. Insufficient on-chain treasury liquidity after reserve ratio blocks withdrawal', async () => {
  setupEnvContract();
  const engine = new InstantWithdrawalEngine({
    filePath: ':memory:',
    signer: makeTestSigner('READY'),
    // Only 100 USDT on-chain, 20% reserve -> 80 USDT spendable; request 90 USDT
    chain: makeTestChain({ usdtMicro: '100000000' }),
    initialConfig: { autoWithdrawalEnabled: true, network: 'nile', liquidityReserveRatioBps: 2000 },
  });
  await engine.seedOrAdjustBalance({ userId: 'u4', availableMicro: '200000000' });

  const res = await engine.executeInstantWithdrawal({
    userId: 'u4',
    destinationAddress: VALID_DEST,
    amountUsdt: '90',
    idempotencyKey: 'idem-liq-004',
    confirmedByUser: true,
  });

  assert.equal(res.withdrawal.status, 'SECURITY_BLOCKED');
  assert.equal(res.withdrawal.failureCode, 'INSUFFICIENT_TREASURY_LIQUIDITY');
  assert.equal(engine.getUserBalance('u4').availableMicro, '200000000');
});

// 5a & 5b. Signer disabled AND runtime signer failure
test('5. Unconfigured signer returns SIGNER_DISABLED with no fake TXID; signer failure refunds reservation', async () => {
  setupEnvContract();
  const disabledEngine = new InstantWithdrawalEngine({
    filePath: ':memory:',
    signer: makeTestSigner('DISABLED'),
    chain: makeTestChain(),
    initialConfig: { autoWithdrawalEnabled: true, network: 'nile' },
  });
  await disabledEngine.seedOrAdjustBalance({ userId: 'u5a', availableMicro: '50000000' });

  const blocked = await disabledEngine.executeInstantWithdrawal({
    userId: 'u5a',
    destinationAddress: VALID_DEST,
    amountUsdt: '10',
    idempotencyKey: 'idem-signer-off-005',
    confirmedByUser: true,
  });
  assert.equal(blocked.withdrawal.status, 'SECURITY_BLOCKED');
  assert.equal(blocked.withdrawal.failureCode, 'SIGNER_DISABLED');
  assert.equal(blocked.withdrawal.txHash, undefined);

  // Runtime signer failure after atomic reservation -> must refund cleanly
  const failEngine = new InstantWithdrawalEngine({
    filePath: ':memory:',
    signer: makeTestSigner('FAIL_SIGN'),
    chain: makeTestChain(),
    initialConfig: { autoWithdrawalEnabled: true, network: 'nile' },
  });
  await failEngine.seedOrAdjustBalance({ userId: 'u5b', availableMicro: '50000000' });

  const failed = await failEngine.executeInstantWithdrawal({
    userId: 'u5b',
    destinationAddress: VALID_DEST,
    amountUsdt: '10',
    idempotencyKey: 'idem-signer-fail-005',
    confirmedByUser: true,
  });
  assert.equal(failed.withdrawal.status, 'FAILED');
  assert.ok(failed.withdrawal.refundJournalId);
  assert.equal(failEngine.getUserBalance('u5b').availableMicro, '50000000');
  assert.equal(failEngine.getUserBalance('u5b').reservedMicro, '0');
});

// 6. Network disconnection
test('6. RPC network disconnection fails cleanly before reserving balance', async () => {
  setupEnvContract();
  const engine = new InstantWithdrawalEngine({
    filePath: ':memory:',
    signer: makeTestSigner('READY'),
    chain: makeTestChain({ snapshotError: 'TronGrid timeout' }),
    initialConfig: { autoWithdrawalEnabled: true, network: 'nile' },
  });
  await engine.seedOrAdjustBalance({ userId: 'u6', availableMicro: '50000000' });

  const res = await engine.executeInstantWithdrawal({
    userId: 'u6',
    destinationAddress: VALID_DEST,
    amountUsdt: '10',
    idempotencyKey: 'idem-rpc-006',
    confirmedByUser: true,
  });
  assert.equal(res.withdrawal.status, 'FAILED');
  assert.equal(res.withdrawal.failureCode, 'RPC_DISCONNECTED');
  assert.equal(engine.getUserBalance('u6').availableMicro, '50000000');
});

// 7. Delayed confirmations keep funds reserved (NEVER refunded on delay)
test('7. Delayed confirmations remain CONFIRMING without refunding reserved balance', async () => {
  setupEnvContract();
  const engine = new InstantWithdrawalEngine({
    filePath: ':memory:',
    signer: makeTestSigner('READY'),
    chain: makeTestChain({
      txStatus: { found: true, blockNumber: 99, confirmations: 1, receiptStatus: 'PENDING' },
    }),
    initialConfig: {
      autoWithdrawalEnabled: true,
      network: 'nile',
      requiredConfirmations: 19,
      networkFeeMicro: '1000000',
      serviceFeeMicro: '500000',
    },
  });
  await engine.seedOrAdjustBalance({ userId: 'u7', availableMicro: '50000000' });

  const res = await engine.executeInstantWithdrawal({
    userId: 'u7',
    destinationAddress: VALID_DEST,
    amountUsdt: '10',
    idempotencyKey: 'idem-delay-007',
    confirmedByUser: true,
  });
  assert.equal(res.withdrawal.status, 'CONFIRMING');
  assert.equal(res.withdrawal.refundJournalId, undefined);
  assert.equal(engine.getUserBalance('u7').reservedMicro, '11500000');
  assert.equal(engine.getUserBalance('u7').availableMicro, '38500000');
});

// 8. Duplicate request (idempotency replay)
test('8. Duplicate request returns original record without double debit', async () => {
  setupEnvContract();
  const engine = new InstantWithdrawalEngine({
    filePath: ':memory:',
    signer: makeTestSigner('READY'),
    chain: makeTestChain(),
    initialConfig: {
      autoWithdrawalEnabled: true,
      network: 'nile',
      requiredConfirmations: 1,
      networkFeeMicro: '1000000',
      serviceFeeMicro: '500000',
    },
  });
  await engine.seedOrAdjustBalance({ userId: 'u8', availableMicro: '50000000' });

  const first = await engine.executeInstantWithdrawal({
    userId: 'u8',
    destinationAddress: VALID_DEST,
    amountUsdt: '10',
    idempotencyKey: 'idem-dup-008',
    confirmedByUser: true,
  });
  const second = await engine.executeInstantWithdrawal({
    userId: 'u8',
    destinationAddress: VALID_DEST,
    amountUsdt: '10',
    idempotencyKey: 'idem-dup-008',
    confirmedByUser: true,
  });
  assert.equal(first.idempotentReplay, false);
  assert.equal(second.idempotentReplay, true);
  assert.equal(second.withdrawal.id, first.withdrawal.id);
  assert.equal(engine.getUserBalance('u8').availableMicro, '38500000');
});

// 9. Proven on-chain failure refunds reservation atomically
test('9. Confirmed on-chain REVERT refunds full reserved balance atomically', async () => {
  setupEnvContract();
  const engine = new InstantWithdrawalEngine({
    filePath: ':memory:',
    signer: makeTestSigner('READY'),
    chain: makeTestChain({
      txStatus: { found: true, blockNumber: 55, confirmations: 3, receiptStatus: 'REVERT' },
    }),
    initialConfig: {
      autoWithdrawalEnabled: true,
      network: 'nile',
      requiredConfirmations: 1,
      networkFeeMicro: '1000000',
      serviceFeeMicro: '500000',
    },
  });
  await engine.seedOrAdjustBalance({ userId: 'u9', availableMicro: '50000000' });

  const res = await engine.executeInstantWithdrawal({
    userId: 'u9',
    destinationAddress: VALID_DEST,
    amountUsdt: '10',
    idempotencyKey: 'idem-revert-009',
    confirmedByUser: true,
  });
  assert.equal(res.withdrawal.status, 'FAILED');
  assert.equal(res.withdrawal.failureCode, 'ONCHAIN_REVERT');
  assert.ok(res.withdrawal.refundJournalId);
  assert.equal(engine.getUserBalance('u9').availableMicro, '50000000');
  assert.equal(engine.getUserBalance('u9').reservedMicro, '0');
});

// 10. Emergency stop + Blocked address
test('10. Emergency stop and blocked address immediately halt withdrawals', async () => {
  setupEnvContract();
  const engine = new InstantWithdrawalEngine({
    filePath: ':memory:',
    signer: makeTestSigner('READY'),
    chain: makeTestChain(),
    initialConfig: { autoWithdrawalEnabled: true, emergencyStop: true, network: 'nile' },
  });
  await engine.seedOrAdjustBalance({ userId: 'u10', availableMicro: '50000000' });

  const stopped = await engine.executeInstantWithdrawal({
    userId: 'u10',
    destinationAddress: VALID_DEST,
    amountUsdt: '10',
    idempotencyKey: 'idem-stop-010',
    confirmedByUser: true,
  });
  assert.equal(stopped.withdrawal.status, 'SECURITY_BLOCKED');
  assert.equal(stopped.withdrawal.failureCode, 'EMERGENCY_STOP');

  // Turn off emergency stop, add blocked address
  await engine.setEmergencyStop(false, 'admin', 'SUPER_ADMIN');
  await engine.addBlockedAddress(VALID_BLOCKED, 'admin', 'SUPER_ADMIN');
  const blocked = await engine.executeInstantWithdrawal({
    userId: 'u10',
    destinationAddress: VALID_BLOCKED,
    amountUsdt: '10',
    idempotencyKey: 'idem-blk-010',
    confirmedByUser: true,
  });
  assert.equal(blocked.withdrawal.status, 'SECURITY_BLOCKED');
  assert.equal(blocked.withdrawal.failureCode, 'BLOCKED_ADDRESS');
});

// 11. External signer endpoint SSRF protection & env fail-closed check
test('External signer enforces HTTPS-only non-private endpoint and defaults to SIGNER_DISABLED', () => {
  assert.throws(() => assertSafeSignerEndpoint('http://signer.example.com'));
  assert.throws(() => assertSafeSignerEndpoint('https://127.0.0.1:8443'));
  assert.throws(() => assertSafeSignerEndpoint('https://169.254.169.254/latest'));
  assert.throws(() => assertSafeSignerEndpoint('https://10.0.0.5/sign'));
  assert.ok(assertSafeSignerEndpoint('https://hsm-signer.ruknwallet.com'));

  const prevP = process.env.TRON_SIGNER_PROVIDER;
  delete process.env.TRON_SIGNER_PROVIDER;
  const envSigner = createEnvExternalSignerClient();
  assert.equal(envSigner.getConfigStatus().status, 'SIGNER_DISABLED');
  if (prevP !== undefined) process.env.TRON_SIGNER_PROVIDER = prevP;
});

// 12. Real TRON ownership challenge + cryptographic signature verification + replay prevention
test('Ownership challenge verifies real secp256k1 TIP-191 signature and blocks replay/wrong key', () => {
  const privKey = crypto.randomBytes(32);
  const privHex = privKey.toString('hex');
  const { address } = deriveTronAddressFromPrivateKeyHex(privHex);
  const wrongPriv = crypto.randomBytes(32);

  const challenge = tronAccountService.createOwnershipChallenge(address, 'nile');
  const msgBuf = Buffer.from(challenge.message, 'utf8');
  const prefix = Buffer.from(`\x19TRON Signed Message:\n${msgBuf.length}`, 'utf8');
  const digest = keccak_256(Buffer.concat([prefix, msgBuf]));

  // Wrong key signature must fail
  const wrongRec = secp256k1.sign(digest, wrongPriv, { prehash: false, format: 'recovered' });
  const wrongSig = Buffer.concat([wrongRec.slice(1, 33), wrongRec.slice(33, 65), Buffer.from([wrongRec[0] + 27])]).toString('hex');
  const wrongCheck = tronAccountService.verifyOwnershipSignature({ nonce: challenge.nonce, signatureHex: wrongSig });
  assert.equal(wrongCheck.verified, false);

  // Correct key signature must pass
  const goodRec = secp256k1.sign(digest, privKey, { prehash: false, format: 'recovered' });
  const goodSig = Buffer.concat([goodRec.slice(1, 33), goodRec.slice(33, 65), Buffer.from([goodRec[0] + 27])]).toString('hex');
  const goodCheck = tronAccountService.verifyOwnershipSignature({ nonce: challenge.nonce, signatureHex: goodSig });
  assert.equal(goodCheck.verified, true);
  assert.equal(goodCheck.recoveredAddress, publicKeyToTronAddress(secp256k1.getPublicKey(privKey, false)).address);

  // Replay of same nonce must fail
  const replay = tronAccountService.verifyOwnershipSignature({ nonce: challenge.nonce, signatureHex: goodSig });
  assert.equal(replay.verified, false);
});

// 13. Nile strictly rejects Mainnet USDT contract
test('Nile verification strictly forbids Mainnet USDT contract', async () => {
  const res = await tronNileVerificationService.verifyOfficialUsdtContract({
    network: 'nile',
    contractAddress: OFFICIAL_MAINNET_USDT_CONTRACT,
  });
  assert.equal(res.status, 'MAINNET_CONTRACT_ON_NILE_FORBIDDEN');
  assert.equal(res.isTrc20Verified, false);
});
