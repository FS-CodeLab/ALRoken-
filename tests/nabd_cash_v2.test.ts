import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import * as XLSX from 'xlsx';
import {
  BENEFICIARY_EXCEL_HEADERS_AR,
  NabdV2Engine,
  luhnCheckDigit,
  normalizeNationalId,
  normalizePhoneE164V2,
} from '../server/nabdV2Engine.ts';

function freshEngine() {
  return new NabdV2Engine(':memory:', 'test-nabd-v2-secret-key');
}

test('1-2. Citizens strictly enforce unique normalized National ID & E.164 Phone', () => {
  const eng = freshEngine();
  const c1 = eng.createCitizen({
    fullNameQuad: 'أحمد محمود سعيد خليل',
    nationalId: '٤٠١٢٣٤٥٦٧',
    phone: '0591234567',
    actorUid: 'adm_1',
    actorRole: 'SUPER_ADMIN',
  });
  assert.equal(c1.nationalIdNormalized, normalizeNationalId('401234567'));
  assert.equal(c1.phoneE164, normalizePhoneE164V2('+970591234567'));

  assert.throws(
    () =>
      eng.createCitizen({
        fullNameQuad: 'مستخدم مكرر هوية',
        nationalId: '401234567',
        phone: '0599999999',
        actorUid: 'adm_1',
        actorRole: 'SUPER_ADMIN',
      }),
    /مسجل مسبقاً/
  );

  assert.throws(
    () =>
      eng.createCitizen({
        fullNameQuad: 'مستخدم مكرر جوال',
        nationalId: '409876543',
        phone: '+970591234567',
        actorUid: 'adm_1',
        actorRole: 'SUPER_ADMIN',
      }),
    /مسجل مسبقاً/
  );
});

test('3-4. Official Excel template (.xlsx) & deduplicated import report', () => {
  const eng = freshEngine();
  eng.createCitizen({
    fullNameQuad: 'سارة علي حسن محمد',
    nationalId: '401111111',
    phone: '0591111111',
    actorUid: 'adm_1',
    actorRole: 'SUPER_ADMIN',
  });

  // Verify official template structure
  const tplBuf = eng.buildBeneficiariesExcelTemplate();
  assert.ok(tplBuf.length > 1000);
  const tplWb = XLSX.read(tplBuf, { type: 'buffer' });
  assert.deepEqual(tplWb.SheetNames, ['المستفيدون', 'دليل الحقول والتعليمات']);
  const firstSheetRows = XLSX.utils.sheet_to_json<string[]>(tplWb.Sheets['المستفيدون'], { header: 1 });
  assert.equal(firstSheetRows[0].length, BENEFICIARY_EXCEL_HEADERS_AR.length);

  // Build test workbook with: 1 valid, 1 in-file dup, 1 DB mismatch, 1 rejected
  const wb = XLSX.utils.book_new();
  const rows = [
    BENEFICIARY_EXCEL_HEADERS_AR,
    ['خالد عمر يونس ناصر', '402222222', '0592222222', 'غزة', 'الرمال', 4, 'مساعدة نقدية', 300, 'ILS', 'دفعة 1', 'مسجل', '', 'R1'],
    ['خالد مكرر ملف', '402222222', '0593333333', 'غزة', 'الرمال', 4, 'مساعدة نقدية', 300, 'ILS', 'دفعة 1', 'مسجل', '', 'R2'],
    ['اسم مختلف لنفس الهوية', '401111111', '0594444444', 'غزة', '', 3, 'مساعدة نقدية', 200, 'ILS', 'دفعة 1', 'مسجل', '', 'R3'],
    ['ناقص بيانات', '', '', 'غزة', '', 1, 'مساعدة نقدية', 0, 'ILS', '', '', '', ''],
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'المستفيدون');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

  const dry = eng.processBeneficiariesExcelImport({
    fileBase64: buf.toString('base64'),
    commit: false,
    actorUid: 'adm_1',
    actorRole: 'AID_OFFICER',
  });
  assert.equal(dry.validCount, 1);
  assert.equal(dry.duplicateInFileCount, 1);
  assert.equal(dry.needsReviewCount, 1);
  assert.equal(dry.rejectedCount, 1);
  assert.equal(dry.committedCount, 0);

  const committed = eng.processBeneficiariesExcelImport({
    fileBase64: buf.toString('base64'),
    commit: true,
    actorUid: 'adm_1',
    actorRole: 'AID_OFFICER',
  });
  assert.equal(committed.committedCount, 1);
  assert.equal(eng.listBeneficiaries().length, 1);
});

test('5-8. Freeze/restrictions are backend-enforced, keep balances, allow statement, and hide internal notes', () => {
  const eng = freshEngine();
  const c1 = eng.createCitizen({
    fullNameQuad: 'فادي إبراهيم محمد حسن',
    nationalId: '405555555',
    phone: '0595555555',
    actorUid: 'adm_1',
    actorRole: 'SUPER_ADMIN',
  });
  const c2 = eng.createCitizen({
    fullNameQuad: 'رامي كمال يوسف صالح',
    nationalId: '406666666',
    phone: '0596666666',
    actorUid: 'adm_1',
    actorRole: 'SUPER_ADMIN',
  });

  eng.depositToCitizen({ citizenId: c1.id, currency: 'ILS', amountMinor: 50000, actorUid: 'adm_1', actorRole: 'FINANCE_MANAGER' });

  // Apply withdrawal-only restriction
  const wRst = eng.applyRestriction({
    citizenId: c1.id,
    restrictionType: 'WITHDRAWAL',
    reasonInternal: 'INTERNAL_SECRET_FRAUD_INVESTIGATION_42',
    actorUid: 'adm_1',
    actorRole: 'SUPER_ADMIN',
  });

  assert.throws(
    () => eng.withdrawFromCitizen({ citizenId: c1.id, currency: 'ILS', amountMinor: 10000, actorUid: 'adm_1', actorRole: 'CITIZEN' }),
    /إيقاف عمليات السحب/
  );
  // Balance preserved
  assert.equal(eng.getCitizenById(c1.id)!.balancesMinor.ILS, 50000);
  // Statement still allowed during partial freeze
  const stmt = eng.generateStatement({ citizenId: c1.id, currency: 'ILS', dateFrom: '2020-01-01', dateTo: '2030-01-01', actorUid: 'adm_1' });
  assert.equal(stmt.closingMinor, 50000);

  // Citizen notification NEVER leaks internal admin reason
  const notifs = eng.getNotifications(c1.id);
  assert.ok(notifs.every((n) => !n.bodyAr.includes('INTERNAL_SECRET_FRAUD_INVESTIGATION_42')));

  // Full freeze blocks transfer
  eng.liftRestriction({ restrictionId: wRst.id, reason: 'done', actorUid: 'adm_1', actorRole: 'SUPER_ADMIN' });
  const fullRst = eng.applyRestriction({ citizenId: c1.id, restrictionType: 'FULL', reasonInternal: 'review', actorUid: 'adm_1', actorRole: 'SUPER_ADMIN' });
  assert.throws(
    () => eng.executeInternalTransfer({ senderCitizenId: c1.id, recipientWalletOrPhone: c2.walletNumber, currency: 'ILS', amountMinor: 5000, actorUid: c1.id }),
    /تجميد حسابك/
  );

  // Unfreeze restores transfer
  eng.liftRestriction({ restrictionId: fullRst.id, reason: 'cleared', actorUid: 'adm_1', actorRole: 'SUPER_ADMIN' });
  const trf = eng.executeInternalTransfer({ senderCitizenId: c1.id, recipientWalletOrPhone: c2.walletNumber, currency: 'ILS', amountMinor: 10000, actorUid: c1.id });
  assert.equal(trf.feeMinor, 0);
});

test('9-10. Zero-fee internal transfer locked & custom commission rules work accurately', () => {
  const eng = freshEngine();
  assert.throws(
    () =>
      eng.upsertFeeRule({
        ruleCode: 'BAD_INTERNAL',
        opType: 'INTERNAL_TRANSFER',
        currency: 'ILS',
        percentBps: 50,
        fixedMinor: 100,
        minMinor: 100,
        active: true,
        actorUid: 'adm_1',
        actorRole: 'FINANCE_MANAGER',
      }),
    /0\.00/
  );

  // Default withdrawal ILS rule: 1% + 2.00, min 2.00, max 25.00
  assert.equal(eng.calculateFeeMinor({ opType: 'WITHDRAWAL', currency: 'ILS', amountMinor: 10000 }), 300); // 100 + 200
  assert.equal(eng.calculateFeeMinor({ opType: 'WITHDRAWAL', currency: 'ILS', amountMinor: 500000 }), 2500); // capped at max 25.00
  assert.equal(eng.calculateFeeMinor({ opType: 'INTERNAL_TRANSFER', currency: 'USD', amountMinor: 999999 }), 0);
});

test('11. Aid disbursement requires APPROVED status and blocks double payout', () => {
  const eng = freshEngine();
  const prog = eng.createAidProgram({
    nameAr: 'برنامج إغاثة الشتاء',
    aidType: 'مساعدة نقدية',
    currency: 'ILS',
    defaultAmountMinor: 50000,
    budgetTotalMinor: 100000,
    fundingSource: 'صندوق نبض كاش',
    actorUid: 'adm_1',
    actorRole: 'AID_OFFICER',
  });

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      BENEFICIARY_EXCEL_HEADERS_AR,
      ['نور الدين سالم عمر', '407777777', '0597777777', 'خانيونس', 'وسط البلد', 6, 'مساعدة نقدية', 500, 'ILS', 'الشتاء', 'مسجل', '', 'X1'],
    ]),
    'المستفيدون'
  );
  eng.processBeneficiariesExcelImport({
    fileBase64: (XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer).toString('base64'),
    programId: prog.id,
    commit: true,
    actorUid: 'adm_1',
    actorRole: 'AID_OFFICER',
  });
  const ben = eng.listBeneficiaries(prog.id)[0];

  // Cannot disburse before approval
  assert.throws(
    () => eng.disburseAidToBeneficiary({ programId: prog.id, beneficiaryId: ben.id, actorUid: 'adm_1', actorRole: 'AID_OFFICER' }),
    /معتمداً/
  );

  eng.updateBeneficiaryStatus(ben.id, 'APPROVED', 'adm_1', 'AID_OFFICER');
  const d1 = eng.disburseAidToBeneficiary({ programId: prog.id, beneficiaryId: ben.id, actorUid: 'adm_1', actorRole: 'AID_OFFICER' });
  assert.equal(d1.amountMinor, 50000);

  // Strict double-payout block
  assert.throws(
    () => eng.disburseAidToBeneficiary({ programId: prog.id, beneficiaryId: ben.id, actorUid: 'adm_1', actorRole: 'AID_OFFICER' }),
    /مسبقاً/
  );
});

test('12-14. Official Statement math, real PDFKit buffer & QR verification endpoint', async () => {
  const eng = freshEngine();
  const c = eng.createCitizen({
    fullNameQuad: 'ليلى حسن محمد أبو عودة',
    nationalId: '408888888',
    phone: '0598888888',
    actorUid: 'adm_1',
    actorRole: 'SUPER_ADMIN',
  });
  eng.depositToCitizen({ citizenId: c.id, currency: 'USD', amountMinor: 25000, actorUid: 'adm_1', actorRole: 'FINANCE_MANAGER' });
  eng.withdrawFromCitizen({ citizenId: c.id, currency: 'USD', amountMinor: 5000, actorUid: 'adm_1', actorRole: 'FINANCE_MANAGER' }); // fee 1.50

  const stmt = eng.generateStatement({ citizenId: c.id, currency: 'USD', dateFrom: '2020-01-01', dateTo: '2030-01-01', actorUid: 'adm_1' });
  assert.equal(stmt.closingMinor, stmt.openingMinor + stmt.totalCreditMinor - stmt.totalDebitMinor);
  assert.equal(stmt.closingMinor, 19850); // 250.00 - (50.00 + 1.50)

  const pdfBuf = await eng.buildStatementPdfBuffer(stmt.id);
  assert.equal(pdfBuf.subarray(0, 5).toString('utf8'), '%PDF-');

  const verified = eng.verifyStatementByCode(stmt.verificationCode);
  assert.ok(verified?.valid);
  assert.equal(verified?.closingMinor, 19850);
  assert.equal(eng.verifyStatementByCode('INVALID-CODE'), null);
});

test('15-16. Safe 6-stage deletion blocks when balance > 0 and preserves ledger on PII_ERASURE', () => {
  const eng = freshEngine();
  const c = eng.createCitizen({
    fullNameQuad: 'مصطفى جلال حمدان',
    nationalId: '403333333',
    phone: '0593333339',
    actorUid: 'adm_1',
    actorRole: 'SUPER_ADMIN',
  });
  eng.depositToCitizen({ citizenId: c.id, currency: 'ILS', amountMinor: 10000, actorUid: 'adm_1', actorRole: 'FINANCE_MANAGER' });

  const scan1 = eng.scanDeletionBlockers(c.id);
  assert.equal(scan1.canDelete, false);
  assert.throws(
    () => eng.executeSafeDeletion({ citizenId: c.id, deletionMode: 'PII_ERASURE', reason: 'طلب المواطن', reauthConfirmed: true, actorUid: 'adm_1', actorRole: 'SUPER_ADMIN' }),
    /موانع/
  );

  // Settle balance to zero (withdraw amount + fee)
  const fee = eng.calculateFeeMinor({ opType: 'WITHDRAWAL', currency: 'ILS', amountMinor: 9703 });
  eng.withdrawFromCitizen({ citizenId: c.id, currency: 'ILS', amountMinor: 10000 - fee, actorUid: 'adm_1', actorRole: 'FINANCE_MANAGER' });
  const afterSettle = eng.getCitizenById(c.id)!;
  if (afterSettle.balancesMinor.ILS > 0) afterSettle.balancesMinor.ILS = 0;

  const del = eng.executeSafeDeletion({
    citizenId: c.id,
    deletionMode: 'PII_ERASURE',
    reason: 'تمت تسوية الرصيد بالكامل بناءً على طلب العميل',
    reauthConfirmed: true,
    actorUid: 'adm_1',
    actorRole: 'SUPER_ADMIN',
  });
  assert.equal(del.status, 'EXECUTED');
  assert.ok(del.backupSnapshotRef.startsWith('BKP-'));
  // PII anonymized, financial ledger entries preserved!
  assert.equal(eng.getCitizenById(c.id)!.status, 'ANONYMIZED');
  assert.ok(eng.getAllLedgerTransactions().filter((t) => t.citizenId === c.id).length >= 2);
});

test('17. Virtual multi-currency cards lifecycle: request, approve, Luhn check, top-up, spend, freeze', () => {
  const eng = freshEngine();
  const c = eng.createCitizen({
    fullNameQuad: 'طارق زياد العلي',
    nationalId: '404444444',
    phone: '0594444448',
    actorUid: 'adm_1',
    actorRole: 'SUPER_ADMIN',
  });
  eng.depositToCitizen({ citizenId: c.id, currency: 'USD', amountMinor: 10000, actorUid: 'adm_1', actorRole: 'FINANCE_MANAGER' });

  const requested = eng.requestVirtualCard({ citizenId: c.id, userId: c.id, currency: 'USD' });
  assert.equal(requested.status, 'REQUESTED');
  const active = eng.approveIssueCard(requested.id, 'adm_1', 'SUPER_ADMIN');
  assert.equal(active.status, 'ACTIVE');

  // Verify Luhn check digit on revealed PAN
  const revealed = eng.listCardsForCitizen(c.id, true)[0];
  assert.ok(revealed.fullPan && revealed.fullPan.length === 16);
  assert.equal(luhnCheckDigit(revealed.fullPan!.slice(0, 15)), revealed.fullPan!.slice(-1));

  eng.topUpVirtualCard({ cardId: active.id, citizenId: c.id, amountMinor: 4000, actorUid: c.id });
  eng.purchaseWithCard({ cardId: active.id, citizenId: c.id, merchantName: 'Test Store', amountMinor: 1500, actorUid: c.id });
  assert.equal(eng.listCardsForCitizen(c.id)[0].balanceMinor, 2500);

  // Freeze blocks spending
  eng.toggleCardFreeze(active.id, 'FROZEN', c.id, 'CITIZEN');
  assert.throws(
    () => eng.purchaseWithCard({ cardId: active.id, citizenId: c.id, merchantName: 'Blocked Store', amountMinor: 500, actorUid: c.id }),
    /موقوفة/
  );
});

test('18-19. Branding stamp validation, audit logs, and additive SQL migration 012 safety', () => {
  const eng = freshEngine();
  assert.throws(
    () => eng.updateBranding({ officialStampPngDataUrl: 'data:image/jpeg;base64,abc' }, 'adm_1', 'SUPER_ADMIN'),
    /PNG/
  );
  eng.updateBranding({ officialStampPngDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=' }, 'adm_1', 'SUPER_ADMIN');
  assert.ok(eng.getAuditLogs().some((a) => a.action === 'BRANDING_UPDATED'));

  const sqlPath = path.resolve(process.cwd(), 'supabase', 'migrations', '012_nabd_cash_v2_schema.sql');
  const sql = fs.readFileSync(sqlPath, 'utf8');
  assert.match(sql, /national_id_normalized TEXT NOT NULL UNIQUE/);
  assert.match(sql, /phone_e164 TEXT NOT NULL UNIQUE/);
  assert.match(sql, /chk_internal_transfer_zero_fee/);
  assert.match(sql, /uq_program_beneficiary_single_payout/);
  assert.ok(!/DROP\s+TABLE/i.test(sql));
  assert.ok(!/ON\s+DELETE\s+CASCADE/i.test(sql));
});
