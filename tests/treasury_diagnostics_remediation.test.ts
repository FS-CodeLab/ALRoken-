import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import {
  createExternalWithdrawalConfigStore,
  EXTERNAL_WITHDRAWAL_MESSAGES_AR,
} from '../server/services/withdrawals/externalWithdrawalConfig.ts';
import { validateTronXpub } from '../server/tronCrypto.ts';
import {
  InstantWithdrawalEngine,
  type InstantWithdrawalChainAdapter,
} from '../server/tron/instantWithdrawalEngine.ts';
import type { TronExternalSigner } from '../server/tron/externalSignerClient.ts';
import { createEnvExternalSignerClient } from '../server/tron/externalSignerClient.ts';
import { tronAddressValidator } from '../server/tron/tronCore.ts';
import { treasuryOwnershipService } from '../server/services/treasury/treasury.ownership.ts';
import { tronNileVerificationService } from '../server/tron/tronNileVerificationService.ts';
import { UsdtCustodialEngine } from '../server/usdtCustodialEngine.ts';
import { classifyTransactionSource } from '../server/services/treasury/treasury.reconciliation.ts';
import { evaluateWithdrawalToggleState } from '../server/services/withdrawals/withdrawal.policy.ts';

const TREASURY_ADDR = 'TCtv91EAqUUL2X7ktJmL6DygUaXudz7GYV';
const VALID_DEST = 'TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf';
const MAINNET_USDT = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';

function makeFakeSigner(mode: 'OK' | 'DISABLED' = 'OK'): TronExternalSigner {
  if (mode === 'DISABLED') {
    return {
      getConfigStatus: () => ({
        status: 'SIGNER_DISABLED',
        provider: '',
        endpointConfigured: false,
        secretConfigured: false,
        missingVars: ['TRON_SIGNER_PROVIDER', 'TRON_SIGNER_ENDPOINT', 'TRON_SIGNER_SECRET'],
        reasonAr: 'خدمة التوقيع الخارجي معطلة (SIGNER_DISABLED).',
      }),
      signTransaction: async () => ({
        ok: false,
        code: 'SIGNER_DISABLED',
        messageAr: 'خدمة التوقيع الخارجي معطلة.',
      }),
    };
  }
  return {
    getConfigStatus: () => ({
      status: 'SIGNER_READY',
      provider: 'TEST_EXTERNAL_SIGNER',
      endpointConfigured: true,
      secretConfigured: true,
      missingVars: [],
      reasonAr: 'جاهز للتوقيع',
    }),
    signTransaction: async ({ unsignedTx }) => ({
      ok: true,
      signerProvider: 'TEST_EXTERNAL_SIGNER',
      signedTx: { ...unsignedTx, signature: ['deadbeef'.repeat(16)] },
      signedAtIso: new Date().toISOString(),
    }),
  };
}

function makeFakeChain(opts?: {
  usdtMicro?: string;
  receiptStatus?: 'SUCCESS' | 'REVERT' | 'OUT_OF_ENERGY' | 'PENDING';
}): InstantWithdrawalChainAdapter {
  return {
    async getTreasurySnapshot(_net, address) {
      return {
        address,
        activated: true,
        usdtBalanceMicro: opts?.usdtMicro ?? '5000000000',
        trxBalanceSun: '1000000000',
        energyAvailable: 100_000,
        bandwidthAvailable: 2000,
        estimatedBurnTrxSun: '15000000',
        sufficientForFees: true,
      };
    },
    async buildTrc20TransferTx() {
      return { txID: 'a'.repeat(64), raw_data: { timestamp: Date.now() }, raw_data_hex: '00' };
    },
    async broadcastSignedTx() {
      return { ok: true, txid: 'b'.repeat(64) };
    },
    async getTransactionStatus() {
      return {
        found: opts?.receiptStatus !== 'PENDING',
        blockNumber: 74032500,
        confirmations: 2,
        receiptStatus: opts?.receiptStatus ?? 'SUCCESS',
      };
    },
  };
}

// Test 1: Centralized external withdrawal config + readiness gate
test('1. Centralized external withdrawal config blocks unsafe enable and enforces literal Arabic messages', () => {
  const store = createExternalWithdrawalConfigStore(':memory:');
  const def = store.get();
  assert.equal(def.external_withdrawals_enabled, false);
  assert.equal(def.external_withdrawals_emergency_stop, true);
  assert.equal(def.approval_policy, 'AUTO_WITH_RISK_CONTROLS');

  // Cannot enable while emergency stop is active
  assert.throws(
    () =>
      store.update({
        external_withdrawals_enabled: true,
        actorId: 'admin-1',
        readinessVerified: true,
      }),
    /external_withdrawals_emergency_stop/
  );

  // Lift emergency stop, still cannot enable if readinessVerified is false
  store.update({ external_withdrawals_emergency_stop: false, actorId: 'admin-1' });
  assert.throws(
    () =>
      store.update({
        external_withdrawals_enabled: true,
        actorId: 'admin-1',
        readinessVerified: false,
      }),
    (err: unknown) => err instanceof Error && err.message === EXTERNAL_WITHDRAWAL_MESSAGES_AR.DISABLED_OR_NOT_READY
  );

  // With readinessVerified=true -> enables cleanly
  const enabled = store.update({
    external_withdrawals_enabled: true,
    actorId: 'admin-1',
    readinessVerified: true,
  });
  assert.equal(enabled.external_withdrawals_enabled, true);
  assert.equal(store.isEffectivelyEnabled(), true);

  // Emergency stop always forces enabled -> false
  const stopped = store.update({
    external_withdrawals_emergency_stop: true,
    actorId: 'admin-1',
  });
  assert.equal(stopped.external_withdrawals_enabled, false);
  assert.equal(store.isEffectivelyEnabled(), false);
});

// Test 2: Strict 78-byte TRON_HD_XPUB validator & HD_WALLET_NOT_CONFIGURED
test('2. Strict TRON_HD_XPUB validator rejects T... addresses (21 bytes) and returns HD_WALLET_NOT_CONFIGURED', () => {
  const badAddr = validateTronXpub(TREASURY_ADDR);
  assert.equal(badAddr.valid, false);
  assert.equal(badAddr.status, 'HD_WALLET_NOT_CONFIGURED');
  assert.match(badAddr.reasonAr || '', /21|T\.\.\.|عنوان/);

  const emptyCheck = validateTronXpub('');
  assert.equal(emptyCheck.valid, false);
  assert.equal(emptyCheck.status, 'HD_WALLET_NOT_CONFIGURED');
});

// Test 3: USDT contract gate refuses Mainnet contract on Nile & unset Nile contract
test('3. Contract gate returns CONTRACT_NOT_CONFIGURED and CONTRACT_INVALID accurately', async () => {
  const missing = await tronNileVerificationService.verifyOfficialUsdtContract({
    network: 'nile',
    contractAddress: '',
  });
  assert.equal(missing.contractGateStatus, 'CONTRACT_NOT_CONFIGURED');

  const mainnetOnNile = await tronNileVerificationService.verifyOfficialUsdtContract({
    network: 'nile',
    contractAddress: MAINNET_USDT,
  });
  assert.equal(mainnetOnNile.contractGateStatus, 'CONTRACT_INVALID');
  assert.equal(mainnetOnNile.status, 'MAINNET_CONTRACT_ON_NILE_FORBIDDEN');
  assert.equal(mainnetOnNile.isTrc20Verified, false);

  const invalidAddr = await tronNileVerificationService.verifyOfficialUsdtContract({
    network: 'nile',
    contractAddress: 'NOT_A_TRON_ADDRESS',
  });
  assert.equal(invalidAddr.contractGateStatus, 'CONTRACT_INVALID');
});

// Test 4: Recipient TRON address validation (Base58Check)
test('4. Recipient TRON address validation accepts valid TRC20 and rejects invalid', () => {
  assert.equal(tronAddressValidator.isValid(VALID_DEST), true);
  assert.equal(tronAddressValidator.isValid(TREASURY_ADDR), true);
  assert.equal(tronAddressValidator.isValid('TInvalid123'), false);
  assert.equal(tronAddressValidator.isValid('0x1234567890abcdef'), false);
});

// Test 5: Fee quote clearly separates TRX network fee note from USDT service fee
test('5. Withdrawal fee quote explicitly separates TRX on-chain unit from USDT service fee', () => {
  const engine = new InstantWithdrawalEngine({
    filePath: ':memory:',
    signer: makeFakeSigner('DISABLED'),
    chain: makeFakeChain(),
  });
  const q = engine.quote('100');
  assert.equal(q.onChainFeeUnit, 'TRX');
  assert.equal(q.serviceFeeMicro, '500000');
  assert.equal(q.networkFeeMicro, '1000000');
  assert.equal(q.totalDebitMicro, '101500000');
  assert.match(q.networkFeeLabelAr, /TRX/);
});

// Test 6: Signer remains SIGNER_DISABLED when env vars are unset (fail-closed)
test('6. Default external signer is fail-closed SIGNER_DISABLED', () => {
  const signer = createEnvExternalSignerClient();
  const st = signer.getConfigStatus();
  assert.equal(st.status, 'SIGNER_DISABLED');
});

// Test 7: Ownership proof challenge issues unique single-use nonce with expiry
test('7. Ownership proof challenge contains nonce, address, network, and expiry', () => {
  const c1 = treasuryOwnershipService.createChallenge(TREASURY_ADDR, 'nile');
  const c2 = treasuryOwnershipService.createChallenge(TREASURY_ADDR, 'nile');
  assert.notEqual(c1.nonce, c2.nonce);
  assert.equal(c1.address, TREASURY_ADDR);
  assert.equal(c1.network, 'nile');
  assert.ok(Date.parse(c1.expiresAt) > Date.parse(c1.issuedAt));
});

// Test 8: Atomic balance reservation, SIGNED != BROADCASTED != CONFIRMED lifecycle, and duplicate prevention
test('8. Atomic withdrawal progresses through REQUESTED -> RESERVED -> SIGNED -> BROADCASTED -> CONFIRMED and prevents duplicates', async () => {
  const prevContract = process.env.TRON_USDT_NILE_CONTRACT;
  process.env.TRON_USDT_NILE_CONTRACT = VALID_DEST;
  try {
    const engine = new InstantWithdrawalEngine({
      filePath: ':memory:',
      signer: makeFakeSigner('OK'),
      chain: makeFakeChain({ receiptStatus: 'SUCCESS' }),
      initialConfig: { autoWithdrawalEnabled: true, emergencyStop: false, network: 'nile' },
    });
    await engine.seedOrAdjustBalance({
      userId: 'u_test_1',
      availableMicro: '200000000',
      kycVerified: true,
    });
    const res1 = await engine.executeInstantWithdrawal({
      userId: 'u_test_1',
      destinationAddress: VALID_DEST,
      amountUsdt: '50',
      idempotencyKey: 'idem_remediation_001',
      confirmedByUser: true,
    });
    assert.equal(res1.idempotentReplay, false);
    assert.equal(res1.withdrawal.status, 'COMPLETED');
    assert.equal(res1.withdrawal.lifecycleStage, 'CONFIRMED');
    assert.ok(res1.withdrawal.txHash);
    assert.ok(res1.withdrawal.timeline.some((t) => /لم يتم البث بعد/.test(t.noteAr)));

    // Duplicate replay returns exact same record without double debit
    const res2 = await engine.executeInstantWithdrawal({
      userId: 'u_test_1',
      destinationAddress: VALID_DEST,
      amountUsdt: '50',
      idempotencyKey: 'idem_remediation_001',
      confirmedByUser: true,
    });
    assert.equal(res2.idempotentReplay, true);
    assert.equal(res2.withdrawal.id, res1.withdrawal.id);
    // 200 - (50 + 1 + 0.5) = 148.5 USDT
    assert.equal(engine.getUserBalance('u_test_1').availableMicro, '148500000');
  } finally {
    if (prevContract === undefined) delete process.env.TRON_USDT_NILE_CONTRACT;
    else process.env.TRON_USDT_NILE_CONTRACT = prevContract;
  }
});

// Test 9: Normal disable stops new requests with exact Arabic message
test('9. Normal disable blocks new withdrawal requests with exact Arabic message', async () => {
  const engine = new InstantWithdrawalEngine({
    filePath: ':memory:',
    signer: makeFakeSigner('OK'),
    chain: makeFakeChain(),
    initialConfig: { autoWithdrawalEnabled: false, emergencyStop: false, network: 'nile' },
  });
  await engine.seedOrAdjustBalance({ userId: 'u_dis', availableMicro: '100000000', kycVerified: true });
  const r = await engine.executeInstantWithdrawal({
    userId: 'u_dis',
    destinationAddress: VALID_DEST,
    amountUsdt: '20',
    idempotencyKey: 'idem_disable_001',
    confirmedByUser: true,
  });
  assert.equal(r.withdrawal.status, 'SECURITY_BLOCKED');
  assert.equal(r.withdrawal.failureReasonAr, EXTERNAL_WITHDRAWAL_MESSAGES_AR.DISABLED_OR_NOT_READY);
});

// Test 10: Emergency stop blocks new requests while monitoring existing broadcasted tx
test('10. Emergency stop blocks new requests and preserves confirmation tracking', async () => {
  const engine = new InstantWithdrawalEngine({
    filePath: ':memory:',
    signer: makeFakeSigner('OK'),
    chain: makeFakeChain({ receiptStatus: 'PENDING' }),
    initialConfig: { autoWithdrawalEnabled: true, emergencyStop: false, network: 'nile' },
  });
  const prevContract = process.env.TRON_USDT_NILE_CONTRACT;
  process.env.TRON_USDT_NILE_CONTRACT = VALID_DEST;
  try {
    await engine.seedOrAdjustBalance({ userId: 'u_em', availableMicro: '200000000', kycVerified: true });
    const pending = await engine.executeInstantWithdrawal({
      userId: 'u_em',
      destinationAddress: VALID_DEST,
      amountUsdt: '20',
      idempotencyKey: 'idem_em_pending_001',
      confirmedByUser: true,
    });
    assert.equal(pending.withdrawal.status, 'CONFIRMING');

    await engine.setEmergencyStop(true, 'admin-1', 'SUPER_ADMIN', 'اختبار إيقاف طارئ');
    const blocked = await engine.executeInstantWithdrawal({
      userId: 'u_em',
      destinationAddress: VALID_DEST,
      amountUsdt: '10',
      idempotencyKey: 'idem_em_blocked_002',
      confirmedByUser: true,
    });
    assert.equal(blocked.withdrawal.status, 'SECURITY_BLOCKED');
    assert.equal(blocked.withdrawal.failureCode, 'EMERGENCY_STOP');

    // Existing broadcasted tx can still be tracked (not refunded on delay!)
    const tracked = await engine.trackConfirmation(pending.withdrawal.id);
    assert.equal(tracked.status, 'CONFIRMING');
  } finally {
    if (prevContract === undefined) delete process.env.TRON_USDT_NILE_CONTRACT;
    else process.env.TRON_USDT_NILE_CONTRACT = prevContract;
  }
});

// Test 11: On-chain tx failure (REVERT) refunds reserved balance atomically
test('11. On-chain REVERT refunds full reserved balance atomically', async () => {
  const prevContract = process.env.TRON_USDT_NILE_CONTRACT;
  process.env.TRON_USDT_NILE_CONTRACT = VALID_DEST;
  try {
    const engine = new InstantWithdrawalEngine({
      filePath: ':memory:',
      signer: makeFakeSigner('OK'),
      chain: makeFakeChain({ receiptStatus: 'REVERT' }),
      initialConfig: { autoWithdrawalEnabled: true, emergencyStop: false, network: 'nile' },
    });
    await engine.seedOrAdjustBalance({ userId: 'u_rev', availableMicro: '100000000', kycVerified: true });
    const res = await engine.executeInstantWithdrawal({
      userId: 'u_rev',
      destinationAddress: VALID_DEST,
      amountUsdt: '25',
      idempotencyKey: 'idem_revert_001',
      confirmedByUser: true,
    });
    assert.equal(res.withdrawal.status, 'FAILED');
    assert.ok(res.withdrawal.refundJournalId);
    assert.equal(engine.getUserBalance('u_rev').availableMicro, '100000000');
    assert.equal(engine.getUserBalance('u_rev').reservedMicro, '0');
  } finally {
    if (prevContract === undefined) delete process.env.TRON_USDT_NILE_CONTRACT;
    else process.env.TRON_USDT_NILE_CONTRACT = prevContract;
  }
});

// Test 12: CUS- reference classified as CORPORATE_ALLOCATION (NOT blockchain deposit)
test('12. Internal corporate allocation CUS- is never classified as a blockchain deposit', async () => {
  const custody = new UsdtCustodialEngine({ filePath: ':memory:' });
  await custody.applyCorporateInternalCredit({
    userId: 'user_cus_1',
    amountMicro: '2000000000',
    idempotencyKey: 'idem_cus_credit_1',
    referenceNumber: 'CUS-261231-A35607AD',
    counterpartyLabel: 'الحساب المؤسسي – شحن رصيد مواطن',
    note: 'راتب',
    actorUserId: 'admin_1',
    actorRole: 'SUPER_ADMIN',
    networkCode: 'TRON_NILE',
  });

  const txs = custody.getUserTransactions('user_cus_1', 'TRON_NILE');
  assert.equal(txs.length, 1);
  assert.equal(txs[0].sourceType, 'CORPORATE_ALLOCATION');
  assert.equal(txs[0].blockchainTxid, null);
  assert.equal(txs[0].onChainBacked, false);

  const cls = classifyTransactionSource(txs[0]);
  assert.equal(cls.sourceType, 'CORPORATE_ALLOCATION');
  assert.equal(cls.onChainBacked, false);

  const breakdown = custody.getAccountingBreakdown('TRON_NILE');
  assert.equal(breakdown.ledgerBalanceMicro, '2000000000');
  assert.equal(breakdown.confirmedDepositsMicro, '0');
  assert.equal(breakdown.corporateAllocationsMicro, '2000000000');
  assert.equal(breakdown.unverifiedInternalBalanceMicro, '2000000000');
  assert.equal(breakdown.unverifiedReferences[0].referenceNumber, 'CUS-261231-A35607AD');

  // Append-only corrective adjustment reduces balance cleanly while preserving double-entry balance
  const adj = await custody.postCorrectiveAdjustment({
    userId: 'user_cus_1',
    direction: 'DEBIT_USER',
    amountMicro: '500000000',
    referenceNumber: 'ADJ-TEST-001',
    relatedReference: 'CUS-261231-A35607AD',
    reason: 'تصحيح تجريبي معزول في الذاكرة',
    actorUserId: 'admin_1',
    actorRole: 'SUPER_ADMIN',
    networkCode: 'TRON_NILE',
  });
  assert.equal(adj.balanceBeforeMicro, '2000000000');
  assert.equal(adj.balanceAfterMicro, '1500000000');
  assert.equal(custody.verifyLedgerReconciliation('TRON_NILE').balanced, true);
});

// Test 13: Migration 009 is purely additive (zero DROP / DELETE / TRUNCATE SQL statements)
test('13. Migration 009 is purely additive with zero destructive statements', () => {
  const sqlRaw = fs.readFileSync('supabase/migrations/009_treasury_diagnostics_remediation.sql', 'utf8');
  const sqlCodeOnly = sqlRaw.replace(/--.*$/gm, '');
  assert.doesNotMatch(sqlCodeOnly, /\bDROP\s+TABLE\b|\bDELETE\s+FROM\b|\bTRUNCATE\b/i);
  assert.match(sqlCodeOnly, /source_type/i);
  assert.match(sqlCodeOnly, /blockchain_txid/i);
  assert.match(sqlCodeOnly, /external_withdrawals_enabled/i);
  assert.match(sqlCodeOnly, /external_withdrawals_emergency_stop/i);
  assert.match(sqlCodeOnly, /treasury_reconciliation_snapshots/i);
});

// Test 14: Policy evaluation decouples fixed Treasury watching from HD Wallet derivation
test('14. Withdrawal policy does not misclassify HD_WALLET_NOT_CONFIGURED as a signer failure', () => {
  const state = evaluateWithdrawalToggleState();
  assert.equal(state.isReady, false);
  assert.ok(!state.missing.includes('HD_WALLET_NOT_CONFIGURED'));
  assert.ok(state.missing.includes('SIGNER_DISABLED'));
});

// Test 15: .env.example leaves API keys and unverified Nile contract empty
test('15. .env.example keeps API keys and unverified Nile contract empty and SIGNER_DISABLED=true', () => {
  const env = fs.readFileSync('.env.example', 'utf8');
  assert.match(env, /^TRON_NILE_API_KEY=\s*$/m);
  assert.match(env, /^TRON_MAINNET_API_KEY=\s*$/m);
  assert.match(env, /^TRON_USDT_NILE_CONTRACT=\s*$/m);
  assert.match(env, /^SIGNER_DISABLED=true\s*$/m);
  assert.match(env, /^TRON_WITHDRAWALS_ENABLED=false\s*$/m);
  assert.match(env, /^TRON_EMERGENCY_STOP=true\s*$/m);
});
