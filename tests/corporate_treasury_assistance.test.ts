import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CorporateTreasuryEngine,
  type CorporateTreasuryActor,
} from '../server/corporateTreasuryEngine.ts';
import { formatAssetUnits, parseAssetAmountToUnits } from '../src/lib/assetMath.ts';

const MAKER: CorporateTreasuryActor = {
  uid: 'uid_maker_1',
  email: 'officer@rukn.local',
  role: 'FINANCE_OFFICER',
};

const CHECKER: CorporateTreasuryActor = {
  uid: 'uid_checker_1',
  email: 'manager@rukn.local',
  role: 'FINANCE_MANAGER',
};

function makeEngine() {
  return new CorporateTreasuryEngine({
    storagePath: ':memory:',
    requireDualApproval: true,
  });
}

test('BigInt multi-asset math avoids floating-point drift (0.1 + 0.2 === 0.3)', () => {
  const a = parseAssetAmountToUnits('0.1', 6);
  const b = parseAssetAmountToUnits('0.2', 6);
  assert.equal(formatAssetUnits(a + b, 6, { trimZeros: true }), '0.30');

  const jod = parseAssetAmountToUnits('12.345', 3);
  assert.equal(jod, 12345n);
  assert.equal(formatAssetUnits(jod, 3), '12.345');
  assert.throws(() => parseAssetAmountToUnits('1.2345', 3));
});

test('Seeds ILS/USD/JOD/EGP/USDT and allows adding future currency SAR', async () => {
  const engine = makeEngine();
  const codes = engine.listAssets().map((a) => a.code);
  assert.deepEqual(codes, ['ILS', 'USD', 'JOD', 'EGP', 'USDT']);

  const sar = await engine.addOrUpdateAsset(CHECKER, {
    code: 'SAR',
    nameAr: 'ريال سعودي',
    symbol: 'ر.س',
    assetType: 'FIAT',
    decimals: 2,
  });
  assert.equal(sar.code, 'SAR');
  assert.equal(sar.decimals, 2);
  assert.ok(engine.listAssets().some((a) => a.code === 'SAR'));
});

test('Corporate deposits deduplicate paymentReference/txHash and gate unverified USDT', async () => {
  const engine = makeEngine();
  const dep = await engine.createCorporateDeposit(MAKER, {
    assetCode: 'ILS',
    sourceType: 'CASH',
    amount: '1000.50',
    paymentReference: 'REF-DEP-001',
  });
  assert.equal(dep.status, 'PENDING');

  await assert.rejects(
    () =>
      engine.createCorporateDeposit(MAKER, {
        assetCode: 'ILS',
        sourceType: 'CASH',
        amount: '100',
        paymentReference: 'REF-DEP-001',
      }),
    /مسبقاً/
  );

  const completed = await engine.reviewAndTransitionDeposit(CHECKER, dep.id, 'COMPLETE');
  assert.equal(completed.status, 'COMPLETED');
  const summary = engine.getDashboardSummary();
  const ils = summary.balances.find((b) => b.assetCode === 'ILS')!;
  assert.equal(ils.availableUnits, '100050');

  // External USDT deposit requires tx_hash & on-chain verification
  await assert.rejects(
    () =>
      engine.createCorporateDeposit(MAKER, {
        assetCode: 'USDT',
        sourceType: 'USDT_EXTERNAL',
        amount: '500',
        paymentReference: 'USDT-REF-1',
      }),
    /tx_hash/
  );

  const usdtDep = await engine.createCorporateDeposit(MAKER, {
    assetCode: 'USDT',
    sourceType: 'USDT_EXTERNAL',
    amount: '500.123456',
    paymentReference: 'USDT-REF-1',
    txHash: 'abc123deadbeef',
    verifiedOnChain: false,
  });

  await assert.rejects(
    () => engine.reviewAndTransitionDeposit(CHECKER, usdtDep.id, 'COMPLETE'),
    /التحقق الفعلي|تأكيد التحقق/
  );

  await assert.rejects(
    () =>
      engine.createCorporateDeposit(MAKER, {
        assetCode: 'USDT',
        sourceType: 'USDT_EXTERNAL',
        amount: '10',
        paymentReference: 'USDT-REF-2',
        txHash: 'abc123deadbeef',
      }),
    /مسبقاً/
  );

  const usdtDone = await engine.reviewAndTransitionDeposit(CHECKER, usdtDep.id, 'COMPLETE', {
    verifiedOnChain: true,
  });
  assert.equal(usdtDone.status, 'COMPLETED');
});

test('Disbursements enforce Maker-Checker, atomic rejection unlock, and mutex concurrency', async () => {
  const engine = makeEngine();
  const dep = await engine.createCorporateDeposit(MAKER, {
    assetCode: 'USD',
    sourceType: 'BANK_OR_GATEWAY',
    amount: '100',
    paymentReference: 'USD-SEED-1',
  });
  await engine.reviewAndTransitionDeposit(CHECKER, dep.id, 'COMPLETE');

  const req = await engine.createDisbursementRequest(MAKER, {
    assetCode: 'USD',
    recipientType: 'EMPLOYEE',
    recipientName: 'أحمد خالد',
    recipientRef: 'EMP-01',
    amount: '60',
    purpose: 'دفعة تشغيلية',
  });
  assert.equal(req.status, 'PENDING_APPROVAL');

  // AUDITOR strictly blocked from approving disbursement
  const auditorActor: CorporateTreasuryActor = { uid: 'uid_aud_1', email: 'auditor@rukn.local', role: 'AUDITOR' };
  await assert.rejects(
    () => engine.approveAndExecuteDisbursement(auditorActor, req.id),
    /AUDITOR/
  );

  // Concurrent second disbursement of 60 USD must fail atomically (only 40 USD left)
  const results = await Promise.allSettled([
    engine.createDisbursementRequest(MAKER, {
      assetCode: 'USD',
      recipientType: 'MERCHANT',
      recipientName: 'متجر أ',
      recipientRef: 'MRC-1',
      amount: '40',
      purpose: 'تسوية متجر',
      idempotencyKey: 'k1',
    }),
    engine.createDisbursementRequest(MAKER, {
      assetCode: 'USD',
      recipientType: 'MERCHANT',
      recipientName: 'متجر ب',
      recipientRef: 'MRC-2',
      amount: '40',
      purpose: 'تسوية متجر',
      idempotencyKey: 'k2',
    }),
  ]);
  const fulfilled = results.filter((r) => r.status === 'fulfilled');
  const rejected = results.filter((r) => r.status === 'rejected');
  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);

  const rejectedDisb = await engine.rejectDisbursement(
    CHECKER,
    (fulfilled[0] as PromiseFulfilledResult<{ id: string }>).value.id,
    'إلغاء مؤقت'
  );
  assert.equal(rejectedDisb.status, 'REJECTED');

  const executed = await engine.approveAndExecuteDisbursement(CHECKER, req.id);
  assert.equal(executed.status, 'EXECUTED');

  const bal = engine.getDashboardSummary().balances.find((b) => b.assetCode === 'USD')!;
  assert.equal(bal.availableUnits, '4000');
  assert.equal(bal.lockedUnits, '0');
  assert.equal(bal.expensesFormatted, '60.00');
});

test('Assistance program deduplicates beneficiaries, prevents double payout, and exposes citizen read view', async () => {
  const usdtCredits: Array<{ userId: string; amountUnits: string }> = [];
  const engine = new CorporateTreasuryEngine({
    storagePath: ':memory:',
    requireDualApproval: true,
    onUsdtAssistanceCredit: async (p) => {
      usdtCredits.push({ userId: p.userId, amountUnits: p.amountUnits });
    },
  });

  const dep = await engine.createCorporateDeposit(MAKER, {
    assetCode: 'USDT',
    sourceType: 'USDT_EXTERNAL',
    amount: '100',
    paymentReference: 'USDT-AID-FUND',
    txHash: 'tx_aid_fund_001',
    verifiedOnChain: true,
  });
  await engine.reviewAndTransitionDeposit(CHECKER, dep.id, 'COMPLETE');

  const prog = await engine.createAssistanceProgram(MAKER, {
    titleAr: 'مساعدات الأسر 2027',
    assetCode: 'USDT',
    budget: '80',
  });

  const imp = await engine.addOrImportBeneficiaries(MAKER, prog.id, [
    { fullName: 'محمد سالم', phone: '0599111222', userId: 'cit_1', amount: '25' },
    { fullName: 'محمد سالم مكرر', phone: '0599111222', userId: 'cit_1', amount: '25' },
    { fullName: 'سعاد حسن', phone: '0599333444', userId: 'cit_2', amount: '20' },
  ]);
  assert.equal(imp.added.length, 2);
  assert.equal(imp.skippedDuplicates.length, 1);

  await assert.rejects(
    () => engine.approveAssistanceProgram({ uid: 'uid_aud_2', email: 'aud@rukn.local', role: 'AUDITOR' }, prog.id),
    /AUDITOR/
  );
  await engine.approveAssistanceProgram(CHECKER, prog.id);

  const run1 = await engine.executeAssistanceProgramPayouts(CHECKER, prog.id);
  assert.equal(run1.paidNow, 2);
  assert.equal(run1.skippedAlreadyPaid, 0);
  assert.equal(usdtCredits.length, 2);

  // Retry execution must NOT pay twice
  const run2 = await engine.executeAssistanceProgramPayouts(CHECKER, prog.id);
  assert.equal(run2.paidNow, 0);
  assert.equal(run2.skippedAlreadyPaid, 2);
  assert.equal(usdtCredits.length, 2);

  const citPayouts = engine.getCitizenAssistancePayouts({ userId: 'cit_1' });
  assert.equal(citPayouts.length, 1);
  assert.equal(citPayouts[0].status, 'PAID');
  assert.equal(citPayouts[0].amountFormatted, '25.00');
});

test('Double-entry ledger reversal, reconciliation, CSV neutralization, and PDF export', async () => {
  const engine = makeEngine();
  const dep = await engine.createCorporateDeposit(MAKER, {
    assetCode: 'ILS',
    sourceType: 'CASH',
    amount: '500',
    paymentReference: '=SUM(1,2)-REF',
  });
  await engine.reviewAndTransitionDeposit(CHECKER, dep.id, 'COMPLETE');

  const entries = engine.listLedger();
  assert.equal(entries.length, 1);
  const rev = await engine.reverseJournalEntry(CHECKER, entries[0].txId, 'تصحيح');
  assert.equal(rev.category, 'REVERSAL');
  await assert.rejects(
    () => engine.reverseJournalEntry(CHECKER, entries[0].txId, 'تكرار'),
    /مسبقاً/
  );

  const recon = engine.verifyReconciliation();
  assert.equal(recon.balanced, true);

  const csv = engine.exportTreasuryCsv('monthly');
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes('ILS'));

  const pdfBuf = await engine.generateTreasuryPdfBuffer('monthly');
  assert.ok(pdfBuf.length > 500);
  assert.equal(pdfBuf.subarray(0, 5).toString('utf8'), '%PDF-');
});
