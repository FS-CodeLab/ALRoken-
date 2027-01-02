import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ROLE_PERMISSIONS,
  calculateFxQuote,
  calculateTransferFee,
  formatMinorUnits,
  maskPhone,
  normalizePhoneE164,
  sha256Hex,
  toMinorUnits,
  validateAidOperation,
  verifyDoubleEntryBalance,
} from '../src/lib/ledgerEngine.ts';
import {
  formatTweetSmsPhone,
  normalizeTweetSmsBaseUrl,
  translateTweetSmsError,
} from '../server/tweetSms.ts';
import {
  assertValidExternalHttpsUrl,
  isPrivateOrReservedHostname,
} from '../server/urlSecurity.ts';
import {
  buildSingleImagePdf,
  isReceiptEligibleForSuccessModal,
  maskSensitiveIdentifier,
} from '../src/lib/receiptPdf.ts';
import {
  DEFAULT_SMS_TEMPLATES,
  SMS_OPERATION_META,
  SMS_TEMPLATE_VARIABLES,
  canDeleteSmsTemplate,
  countSmsSegments,
  extractTemplateVariables,
  getFinancialStatusMeta,
  getSmsDeliveryStatusMeta,
  renderSmsTemplate,
  resolveTemplateForOperation,
} from '../src/lib/smsTemplateEngine.ts';

test('Transfer Fee Engine: ILS EXTRA tiers and boundary guards', () => {
  // < 1 ILS blocked
  const below1 = calculateTransferFee(99, 'ILS');
  assert.equal(below1.allowed, false);

  // 1-50 ILS -> 0.50 ILS
  const t50 = calculateTransferFee(5000, 'ILS');
  assert.equal(t50.allowed, true);
  assert.equal(t50.feeMinor, 50);
  assert.equal(t50.totalDebitMinor, 5050);

  // 200 ILS -> 1.50 ILS fee, 201.50 ILS total debit, 200 ILS recipient credit
  const t200 = calculateTransferFee(20000, 'ILS');
  assert.equal(t200.allowed, true);
  assert.equal(t200.feeMinor, 150);
  assert.equal(t200.totalDebitMinor, 20150);
  assert.equal(t200.recipientCreditMinor, 20000);

  // 500 ILS -> 2.00 ILS
  assert.equal(calculateTransferFee(50000, 'ILS').feeMinor, 200);
  // 1000 ILS -> 3.00 ILS
  assert.equal(calculateTransferFee(100000, 'ILS').feeMinor, 300);
  // 3000 ILS -> 5.00 ILS
  assert.equal(calculateTransferFee(300000, 'ILS').feeMinor, 500);

  // > 3000 ILS blocked when no admin-approved flat fee
  const over3000Unapproved = calculateTransferFee(350000, 'ILS', 0);
  assert.equal(over3000Unapproved.allowed, false);

  // > 3000 ILS allowed when admin flat fee is configured (e.g., 10.00 ILS = 1000 agorot)
  const over3000Approved = calculateTransferFee(350000, 'ILS', 1000);
  assert.equal(over3000Approved.allowed, true);
  assert.equal(over3000Approved.feeMinor, 1000);
  assert.equal(over3000Approved.totalDebitMinor, 351000);
});

test('Double-Entry Accounting: balanced vs unbalanced entries', () => {
  const balanced = verifyDoubleEntryBalance([
    { accountCode: 'USER_PERSONAL_WALLET', uid: 'u1', direction: 'DEBIT', currency: 'ILS', amountMinor: 20150, balanceAfterMinor: 10000 },
    { accountCode: 'USER_PERSONAL_WALLET', uid: 'u2', direction: 'CREDIT', currency: 'ILS', amountMinor: 20000, balanceAfterMinor: 20000 },
    { accountCode: 'COMPANY_FEE_REVENUE', uid: 'RUKN_CORP', direction: 'CREDIT', currency: 'ILS', amountMinor: 150, balanceAfterMinor: 150 },
  ]);
  assert.equal(balanced.balanced, true);
  assert.equal(balanced.totalDebitsMinor, 20150);
  assert.equal(balanced.totalCreditsMinor, 20150);

  const unbalanced = verifyDoubleEntryBalance([
    { accountCode: 'USER_PERSONAL_WALLET', uid: 'u1', direction: 'DEBIT', currency: 'ILS', amountMinor: 20000, balanceAfterMinor: 0 },
    { accountCode: 'USER_PERSONAL_WALLET', uid: 'u2', direction: 'CREDIT', currency: 'ILS', amountMinor: 20150, balanceAfterMinor: 20150 },
  ]);
  assert.equal(unbalanced.balanced, false);
});

test('Aid Engine: Free aid (PERSONAL) vs Restricted aid policies', () => {
  const freePolicy = {
    programId: 'prog_free',
    name: 'Free Relief',
    fundingSourceId: 'FND-1',
    currency: 'ILS' as const,
    allowTransfer: true,
    allowCashWithdrawal: true,
    allowMerchantPurchase: true,
    classificationAfterTransfer: 'PERSONAL' as const,
    status: 'ACTIVE' as const,
    beneficiaryCapMinor: 100000,
  };
  const checkFree = validateAidOperation(freePolicy, 'TRANSFER', 20000);
  assert.equal(checkFree.allowed, true);
  assert.equal(checkFree.recipientClassification, 'PERSONAL');

  const restrictedPolicy = {
    ...freePolicy,
    programId: 'prog_rest',
    allowTransfer: false,
    allowCashWithdrawal: false,
    classificationAfterTransfer: 'RESTRICTED' as const,
  };
  assert.equal(validateAidOperation(restrictedPolicy, 'TRANSFER', 10000).allowed, false);
  assert.equal(validateAidOperation(restrictedPolicy, 'CASH_WITHDRAWAL', 10000).allowed, false);
  assert.equal(validateAidOperation(restrictedPolicy, 'MERCHANT_PURCHASE', 10000).allowed, true);
});

test('Phone E.164 normalization, masking, minor unit integer math & RBAC invariants', async () => {
  assert.equal(normalizePhoneE164('0594344675', '+970'), '+970594344675');
  assert.equal(maskPhone('+970594344675'), '+9705****675');
  assert.equal(toMinorUnits('200.50', 'ILS'), 20050);
  assert.equal(toMinorUnits('12.345', 'JOD'), 12345);
  assert.equal(formatMinorUnits(20150, 'ILS'), '201.50 ₪');

  // RBAC: Customer Support cannot execute financial operations or manage integrations
  assert.equal(ROLE_PERMISSIONS.CUSTOMER_SUPPORT.canControlOperations, false);
  assert.equal(ROLE_PERMISSIONS.CUSTOMER_SUPPORT.canManageCorporate, false);
  assert.equal(ROLE_PERMISSIONS.CUSTOMER_SUPPORT.canManageIntegrations, false);
  assert.equal(ROLE_PERMISSIONS.SUPER_ADMIN.canManageIntegrations, true);

  const hash1 = await sha256Hex('u1:PIN:4829');
  const hash2 = await sha256Hex('u1:PIN:4829');
  assert.equal(hash1, hash2);
  assert.equal(hash1.length, 64);
});

test('TweetSMS official JSON API formatting, SSRF allowlist & error codes', () => {
  assert.equal(formatTweetSmsPhone('+970599123456'), '970599123456');
  assert.equal(formatTweetSmsPhone('0594344675'), '970594344675');
  assert.throws(() => formatTweetSmsPhone('123'));

  assert.equal(normalizeTweetSmsBaseUrl('https://tweetsms.ps/api.php/'), 'https://tweetsms.ps/api.php');
  assert.equal(normalizeTweetSmsBaseUrl('https://dev.tweetsms.ps'), 'https://dev.tweetsms.ps/api.php');
  assert.throws(() => normalizeTweetSmsBaseUrl('http://tweetsms.ps/api.php'));
  assert.throws(() => normalizeTweetSmsBaseUrl('https://evil.example.com/api.php'));

  assert.match(translateTweetSmsError(-110), /15 دقيقة/);
  assert.match(translateTweetSmsError(-124), /رصيد الرسائل/);
  assert.equal(translateTweetSmsError(999, 'OK'), 'OK');
});

test('Multi-Currency FX Engine: ILS <-> USD <-> JOD conversions and guards', () => {
  const same = calculateFxQuote({
    amountMinor: 10000,
    fromCurrency: 'ILS',
    toCurrency: 'ILS',
    usdToIls: 3.65,
    jodToIls: 5.15,
    spreadBps: 50,
  });
  assert.equal(same.allowed, false);

  // 100.00 USD -> ILS at 3.65 with 50 bps (0.5%) spread => 365 * 0.995 = 363.175 -> 36317 minor
  const usdToIls = calculateFxQuote({
    amountMinor: 10000,
    fromCurrency: 'USD',
    toCurrency: 'ILS',
    usdToIls: 3.65,
    jodToIls: 5.15,
    spreadBps: 50,
  });
  assert.equal(usdToIls.allowed, true);
  assert.equal(usdToIls.sourceDebitMinor, 10000);
  assert.equal(usdToIls.targetCreditMinor, 36317);
  assert.equal(usdToIls.spreadRevenueIlsMinor, 183);

  // 515.00 ILS -> JOD at 5.15 with 0 bps spread => 100.000 JOD (100000 fils)
  const ilsToJod = calculateFxQuote({
    amountMinor: 51500,
    fromCurrency: 'ILS',
    toCurrency: 'JOD',
    usdToIls: 3.65,
    jodToIls: 5.15,
    spreadBps: 0,
  });
  assert.equal(ilsToJod.allowed, true);
  assert.equal(ilsToJod.targetCreditMinor, 100000);
  assert.equal(ilsToJod.spreadRevenueIlsMinor, 0);
});

test('External Provider HTTPS SSRF guard blocks HTTP, localhost, and private IPs', () => {
  assert.equal(isPrivateOrReservedHostname('127.0.0.1'), true);
  assert.equal(isPrivateOrReservedHostname('10.20.0.5'), true);
  assert.equal(isPrivateOrReservedHostname('192.168.1.10'), true);
  assert.equal(isPrivateOrReservedHostname('169.254.169.254'), true);
  assert.equal(isPrivateOrReservedHostname('api.partner.example'), false);

  assert.throws(() => assertValidExternalHttpsUrl('http://api.partner.example/v1/transfers'));
  assert.throws(() => assertValidExternalHttpsUrl('https://127.0.0.1/transfer'));
  assert.throws(() => assertValidExternalHttpsUrl('https://localhost:3000/transfer'));
  const okUrl = assertValidExternalHttpsUrl('https://api.partner.example/v1/transfers');
  assert.equal(okUrl.hostname, 'api.partner.example');
});

test('Transaction Success Modal Guard & Sensitive Identifier Masking', () => {
  assert.equal(maskSensitiveIdentifier('RKN-9910-4821'), 'RKN-****-4821');
  assert.equal(maskSensitiveIdentifier('WLT-4810-9921'), 'WLT-****-9921');
  assert.equal(maskSensitiveIdentifier('+970594344675'), '+9705****675');
  assert.equal(maskSensitiveIdentifier('0594344675'), '059****675');
  assert.equal(maskSensitiveIdentifier(''), '****');

  // Strict server confirmation check — never allow unconfirmed/pending/failed statuses
  assert.equal(isReceiptEligibleForSuccessModal(null), false);
  assert.equal(isReceiptEligibleForSuccessModal({ status: 'PENDING', type: 'P2P_TRANSFER' }), false);
  assert.equal(isReceiptEligibleForSuccessModal({ status: 'RESERVED', type: 'P2P_TRANSFER' }), false);
  assert.equal(isReceiptEligibleForSuccessModal({ status: 'CANCELLED', type: 'P2P_TRANSFER' }), false);
  assert.equal(isReceiptEligibleForSuccessModal({ status: 'REVERSED', type: 'P2P_TRANSFER' }), false);
  assert.equal(isReceiptEligibleForSuccessModal({ status: 'DISPUTED', type: 'P2P_TRANSFER' }), false);

  // External API transfer requires BOTH ledger POSTED/SETTLED AND external transfer SETTLED
  assert.equal(
    isReceiptEligibleForSuccessModal({ status: 'POSTED', type: 'EXTERNAL_API_TRANSFER' }, null),
    false
  );
  assert.equal(
    isReceiptEligibleForSuccessModal(
      { status: 'POSTED', type: 'EXTERNAL_API_TRANSFER' },
      { status: 'FAILED' }
    ),
    false
  );
  assert.equal(
    isReceiptEligibleForSuccessModal(
      { status: 'POSTED', type: 'EXTERNAL_API_TRANSFER' },
      { status: 'DISPATCHING' }
    ),
    false
  );
  assert.equal(
    isReceiptEligibleForSuccessModal(
      { status: 'POSTED', type: 'EXTERNAL_API_TRANSFER' },
      { status: 'SETTLED' }
    ),
    true
  );

  // Internal P2P / AID / FX / Merchant settled transfers
  assert.equal(isReceiptEligibleForSuccessModal({ status: 'POSTED', type: 'P2P_TRANSFER' }), true);
  assert.equal(isReceiptEligibleForSuccessModal({ status: 'SETTLED', type: 'AID_TRANSFER' }), true);
});

test('Official Receipt Binary PDF Generator: valid PDF-1.4 A4 structure', () => {
  const dummyJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9]);
  const pdf = buildSingleImagePdf(dummyJpeg, 1240, 1754);
  const text = new TextDecoder('latin1').decode(pdf);

  assert.ok(text.startsWith('%PDF-1.4\n'));
  assert.ok(text.includes('/MediaBox [0 0 595.28 841.89]'));
  assert.ok(text.includes('/Subtype /Image'));
  assert.ok(text.includes('/Filter /DCTDecode'));
  assert.ok(text.includes('xref\n'));
  assert.ok(text.endsWith('%%EOF'));
  assert.throws(() => buildSingleImagePdf(new Uint8Array(0), 100, 100));
});

test('SMS Template Engine: 9 default templates, 9 dynamic variables, and single-pass safety', () => {
  assert.equal(DEFAULT_SMS_TEMPLATES.length, 9);
  assert.equal(SMS_TEMPLATE_VARIABLES.length, 9);
  assert.equal(Object.keys(SMS_OPERATION_META).length, 9);

  const allVarsBody = SMS_TEMPLATE_VARIABLES.map((v) => v.token).join(' | ');
  assert.equal(extractTemplateVariables(allVarsBody).length, 9);

  // Single-pass safety: if beneficiaryName literally contains "{المبلغ}", it must NOT be re-replaced
  const rendered = renderSmsTemplate(
    'مرحباً {اسم_المستفيد} ({رقم_الأسرة} - {رقم_الهوية})، تم تحويل {المبلغ} من {اسم_المرسل}. الرصيد: {الرصيد_الحالي}. {التاريخ} | {رقم_الحركة} | {رقم_المعاملة}',
    {
      beneficiaryName: 'أحمد {المبلغ}',
      familyNumber: 'FAM-101',
      nationalId: '402198475',
      amount: '150.00 ₪',
      senderName: 'خالد',
      currentBalance: '850.00 ₪',
      date: '2026-12-04 15:00',
      movementNumber: 'RKN-991',
      transactionNumber: 'TX-552',
    }
  );
  assert.ok(rendered.includes('أحمد {المبلغ}'));
  assert.ok(rendered.includes('تم تحويل 150.00 ₪ من خالد'));
  assert.ok(rendered.includes('الرصيد: 850.00 ₪'));
  assert.ok(!rendered.includes('{رقم_الحركة}'));
});

test('SMS Template Engine: UCS-2 vs GSM-7 segments, delete guards, and decoupled statuses', () => {
  const emptySeg = countSmsSegments('');
  assert.equal(emptySeg.charCount, 0);
  assert.equal(emptySeg.segments, 0);

  const asciiSingle = countSmsSegments('A'.repeat(160));
  assert.equal(asciiSingle.isUnicode, false);
  assert.equal(asciiSingle.segments, 1);

  const asciiMulti = countSmsSegments('A'.repeat(161));
  assert.equal(asciiMulti.segments, 2);

  const arabicSingle = countSmsSegments('مرحبا بكم في محفظة الركن');
  assert.equal(arabicSingle.isUnicode, true);
  assert.equal(arabicSingle.segments, 1);

  const arabicMulti = countSmsSegments('أ'.repeat(71));
  assert.equal(arabicMulti.isUnicode, true);
  assert.equal(arabicMulti.segments, 2);

  // Delete guards
  assert.equal(canDeleteSmsTemplate({ isSystem: true, isDefault: false, usageCount: 0 }).allowed, false);
  assert.equal(canDeleteSmsTemplate({ isSystem: false, isDefault: true, usageCount: 0 }).allowed, false);
  assert.equal(canDeleteSmsTemplate({ isSystem: false, isDefault: false, usageCount: 4 }).allowed, false);
  assert.equal(canDeleteSmsTemplate({ isSystem: false, isDefault: false, usageCount: 0 }).allowed, true);

  // Resolve operation respects enabled & isDefault
  const picked = resolveTemplateForOperation(
    [
      { templateId: 't1', operationType: 'TRANSFER_SENT', name: 'Old', body: 'old', enabled: false, isDefault: true },
      { templateId: 't2', operationType: 'TRANSFER_SENT', name: 'Custom', body: 'custom {المبلغ}', enabled: true, isDefault: false },
    ],
    'TRANSFER_SENT'
  );
  assert.equal(picked.templateId, 't2');

  // Financial status & SMS delivery status remain strictly decoupled
  const finOk = getFinancialStatusMeta('POSTED');
  const smsFail = getSmsDeliveryStatusMeta('FAILED');
  assert.equal(finOk.labelAr, 'العملية المالية ناجحة');
  assert.equal(smsFail.labelAr, 'فشل إرسال الرسالة');
  assert.equal(getSmsDeliveryStatusMeta('SENT').labelAr, 'تم إرسال الرسالة');
  assert.equal(getSmsDeliveryStatusMeta('RETRYING').labelAr, 'إعادة محاولة الإرسال');
});
