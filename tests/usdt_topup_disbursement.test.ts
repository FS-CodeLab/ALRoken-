import test from 'node:test';
import assert from 'node:assert/strict';
import { CorporateTreasuryEngine, type CorporateTreasuryActor } from '../server/corporateTreasuryEngine.ts';
import { UsdtCustodialEngine } from '../server/usdtCustodialEngine.ts';
import { CorporateUsdtDisbursementService } from '../server/usdtTreasuryBridge.ts';
import { formatMicroToUsdt } from '../src/lib/usdtUtils.ts';

const SUPER_ADMIN: CorporateTreasuryActor = {
  uid: 'admin_super_1',
  email: 'super@rukn.local',
  role: 'SUPER_ADMIN',
};

const FINANCE_MANAGER: CorporateTreasuryActor = {
  uid: 'admin_mgr_1',
  email: 'manager@rukn.local',
  role: 'FINANCE_MANAGER',
};

const FINANCE_OFFICER: CorporateTreasuryActor = {
  uid: 'admin_off_1',
  email: 'officer@rukn.local',
  role: 'FINANCE_OFFICER',
};

const AUDITOR: CorporateTreasuryActor = {
  uid: 'admin_aud_1',
  email: 'auditor@rukn.local',
  role: 'AUDITOR',
};

async function createIsolatedStack() {
  const treasury = new CorporateTreasuryEngine({ storagePath: ':memory:', requireDualApproval: true });
  const usdt = new UsdtCustodialEngine({ filePath: ':memory:' });
  const bridge = new CorporateUsdtDisbursementService({
    storagePath: ':memory:',
    treasury,
    usdt,
    dualApprovalThresholdMicro: '50000000', // 50 USDT threshold
  });

  // Register a test citizen in directory
  await usdt.upsertDirectoryEntry({
    userId: 'citizen_test_1',
    accountNumber: 'RUKN-880011',
    username: 'tarek_test',
    displayName: 'طارق التجريبي',
    phoneMasked: '+97059***445',
    kycStatus: 'VERIFIED',
  });

  // Fund Corporate Treasury with 100 verified USDT
  const dep = await treasury.createCorporateDeposit(FINANCE_OFFICER, {
    assetCode: 'USDT',
    sourceType: 'USDT_EXTERNAL',
    amount: '100',
    paymentReference: 'ACCEPT-FUND-100',
    txHash: '0x_test_nile_fund_100',
    verifiedOnChain: true,
  });
  await treasury.reviewAndTransitionDeposit(FINANCE_MANAGER, dep.id, 'COMPLETE');

  return { treasury, usdt, bridge };
}

test('Acceptance Test: Fund 100 USDT -> Top up 20 USDT -> Corp 80 / User 20 / Balanced / Idempotent', async () => {
  const { treasury, usdt, bridge } = await createIsolatedStack();

  assert.equal(bridge.getCorporateUsdtBalance().availableMicro, '100000000');

  // Search beneficiary
  const matches = bridge.searchUsers('طارق');
  assert.equal(matches.length, 1);
  assert.equal(matches[0].userId, 'citizen_test_1');
  assert.equal(matches[0].availableMicro, '0');

  // Authorized approver creates & self-approves 20 USDT top-up below 50 USDT threshold
  const first = await bridge.createOrExecuteRequest(SUPER_ADMIN, {
    flowKind: 'ADMIN_DIRECT_TOPUP',
    operationType: 'CITIZEN_TOPUP',
    recipientUserId: 'citizen_test_1',
    recipientName: 'طارق التجريبي',
    recipientPhoneMasked: '+97059***445',
    recipientAccountNumber: 'RUKN-880011',
    amountUsdt: '20',
    reason: 'اختبار قبول شحن 20 USDT',
    idempotencyKey: 'accept-idem-20',
    executeImmediatelyIfPermitted: true,
  });
  assert.equal(first.idempotentReplay, false);
  assert.equal(first.record.status, 'EXECUTED');
  assert.equal(first.record.feeMicro, '0');
  assert.equal(first.record.balanceBeforeMicro, '0');
  assert.equal(first.record.balanceAfterMicro, '20000000');

  // Corporate balance drops strictly to 80 USDT
  assert.equal(formatMicroToUsdt(bridge.getCorporateUsdtBalance().availableMicro), '80.000000');
  // Citizen balance rises strictly to 20 USDT
  assert.equal(formatMicroToUsdt(usdt.getUserUsdtBalanceSnapshot('citizen_test_1').availableMicro), '20.000000');

  // Citizen notification emitted
  const notifs = bridge.getCitizenNotifications('citizen_test_1');
  assert.equal(notifs.length, 1);
  assert.equal(notifs[0].amountMicro, '20000000');

  // Idempotent retry MUST NOT double-credit
  const replay = await bridge.createOrExecuteRequest(SUPER_ADMIN, {
    flowKind: 'ADMIN_DIRECT_TOPUP',
    operationType: 'CITIZEN_TOPUP',
    recipientUserId: 'citizen_test_1',
    recipientName: 'طارق التجريبي',
    amountUsdt: '20',
    reason: 'إعادة إرسال مكررة',
    idempotencyKey: 'accept-idem-20',
    executeImmediatelyIfPermitted: true,
  });
  assert.equal(replay.idempotentReplay, true);
  assert.equal(bridge.getCorporateUsdtBalance().availableMicro, '80000000');
  assert.equal(usdt.getUserUsdtBalanceSnapshot('citizen_test_1').availableMicro, '20000000');

  // Double-entry reconciliation balanced
  assert.equal(treasury.verifyReconciliation().balanced, true);
});

test('Insufficient corporate balance, Maker-Checker above threshold, AUDITOR read-only, and immutable reversal', async () => {
  const { treasury, usdt, bridge } = await createIsolatedStack();

  // AUDITOR strictly blocked
  await assert.rejects(
    () =>
      bridge.createOrExecuteRequest(AUDITOR, {
        flowKind: 'ADMIN_DIRECT_TOPUP',
        operationType: 'CITIZEN_TOPUP',
        recipientUserId: 'citizen_test_1',
        recipientName: 'طارق التجريبي',
        amountUsdt: '5',
        reason: 'محاولة غير مصرح بها',
        idempotencyKey: 'aud-block-1',
      }),
    /AUDITOR|للقراءة/
  );

  // Cannot mint USDT out of thin air (requesting 150 when corp has 100)
  await assert.rejects(
    () =>
      bridge.createOrExecuteRequest(SUPER_ADMIN, {
        flowKind: 'CORPORATE_DISBURSEMENT',
        operationType: 'FINANCIAL_ASSISTANCE',
        recipientUserId: 'citizen_test_1',
        recipientName: 'طارق التجريبي',
        amountUsdt: '150',
        reason: 'يتجاوز الرصيد المتاح',
        idempotencyKey: 'over-bal-1',
      }),
    /غير كافٍ/
  );

  // Above threshold (60 >= 50) requires dual approval — creator cannot self-approve
  const big = await bridge.createOrExecuteRequest(FINANCE_OFFICER, {
    flowKind: 'CORPORATE_DISBURSEMENT',
    operationType: 'FINANCIAL_ASSISTANCE',
    recipientUserId: 'citizen_test_1',
    recipientName: 'طارق التجريبي',
    amountUsdt: '60',
    reason: 'مساعدة مالية كبيرة',
    idempotencyKey: 'dual-60',
  });
  assert.equal(big.record.status, 'PENDING_APPROVAL');
  assert.equal(big.record.requiresDualApproval, true);

  await assert.rejects(
    () => bridge.approveRequest(FINANCE_OFFICER, big.record.id),
    /صلاحية|المزدوجة|المدير/
  );

  const executed = await bridge.approveRequest(FINANCE_MANAGER, big.record.id);
  assert.equal(executed.status, 'EXECUTED');
  assert.equal(bridge.getCorporateUsdtBalance().availableMicro, '40000000');
  assert.equal(usdt.getUserUsdtBalanceSnapshot('citizen_test_1').availableMicro, '60000000');

  // Re-approving executed request is idempotent (no double payout)
  const reapprove = await bridge.approveRequest(SUPER_ADMIN, big.record.id);
  assert.equal(reapprove.status, 'EXECUTED');
  assert.equal(usdt.getUserUsdtBalanceSnapshot('citizen_test_1').availableMicro, '60000000');

  // Immutable reversal restores Corp 100 / User 0
  const reversed = await bridge.reverseExecutedRequest(SUPER_ADMIN, big.record.id, 'تصحيح اختبار');
  assert.equal(reversed.status, 'REVERSED');
  assert.equal(bridge.getCorporateUsdtBalance().availableMicro, '100000000');
  assert.equal(usdt.getUserUsdtBalanceSnapshot('citizen_test_1').availableMicro, '0');
  assert.equal(treasury.verifyReconciliation().balanced, true);
});
