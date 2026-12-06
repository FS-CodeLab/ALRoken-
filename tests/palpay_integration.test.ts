import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PALPAY_APK_DISCOVERED_ENDPOINTS,
  PALPAY_DEFAULT_BASE_URL,
  assertValidExternalHttpsUrl,
  resolvePalPayEndpointUrl,
} from '../server/externalWalletBridge.ts';
import {
  buildCheckPayToFriendPayload,
  canRetryPalPayTransfer,
  configurePalPayEnvironment,
  confirmPalPayTransfer,
  createPalPayPreTransfer,
  extractPalPayBeneficiaryDetails,
  fetchPalPayHistoryOrStatement,
  getPalPayAccountsList,
  getPalPayEnvConfig,
  normalizePalPayTxStatus,
  reconcilePalPayTransaction,
  sanitizePalPayPayload,
  testPalPayConnection,
  validatePalPayMobileNumber,
  verifyPalPayBeneficiary,
} from '../server/palpayIntegration.ts';
import { build30DayCashflowSeries } from '../src/lib/cashflowAnalytics.ts';

test('All 8 APK-discovered PalPay endpoints resolve accurately and reject SSRF hosts', () => {
  assert.equal(PALPAY_APK_DISCOVERED_ENDPOINTS.length, 8);
  const expectedPaths = [
    '/palpayaccount/getPalPayAccounts',
    '/palpayaccount/preTransfer',
    '/palpayaccount/confirmTransfer',
    '/palpayaccount/checkPayToFriendAccount',
    '/palpayaccount/prePayToFriendTransfer',
    '/palpayaccount/confirmPayToFriendTransfer',
    '/palpayaccount/transfersHistory',
    '/palpayaccount/ministatement',
  ];
  for (const p of expectedPaths) {
    const spec = PALPAY_APK_DISCOVERED_ENDPOINTS.find((e) => e.path === p);
    assert.ok(spec, `Missing endpoint spec for ${p}`);
    assert.equal(spec.method, 'POST');
    assert.equal(spec.requiresOfficialVerification, true);
    const resolved = resolvePalPayEndpointUrl('https://mahfazatim2.palpay.ps', p);
    assert.equal(resolved.toString(), `https://mahfazatim2.palpay.ps/api/v1.0${p}`);
  }

  assert.throws(() => assertValidExternalHttpsUrl('http://mahfazatim2.palpay.ps'));
  assert.throws(() => assertValidExternalHttpsUrl('https://127.0.0.1/api'));
  assert.throws(() => assertValidExternalHttpsUrl('https://10.0.0.5/api'));
});

test('Sandbox vs Production config isolation and sensitive field redaction (zero PIN/OTP/keys)', () => {
  const sbx = configurePalPayEnvironment({
    environment: 'SANDBOX',
    enabled: true,
    simulationMode: true,
    baseUrl: PALPAY_DEFAULT_BASE_URL,
    apiKey: 'sbx_test_key_12345',
  });
  assert.equal(sbx.environment, 'SANDBOX');
  assert.equal(sbx.simulationMode, true);
  assert.equal(sbx.hasCredentials, true);

  // Production remains isolated and disabled
  const prod = getPalPayEnvConfig('PRODUCTION');
  assert.equal(prod.environment, 'PRODUCTION');
  assert.equal(prod.simulationMode, false);

  const redacted = sanitizePalPayPayload({
    senderAccount: 'RKN-101',
    pin: '1234',
    otp: '998877',
    apiKey: 'secret_key_abc',
    userToken: 'tok_xyz',
    nested: { hmacSecret: 'h_99', amountMinor: 5000 },
  }) as Record<string, unknown>;

  assert.equal(redacted.senderAccount, 'RKN-101');
  assert.equal(redacted.pin, '[REDACTED]');
  assert.equal(redacted.otp, '[REDACTED]');
  assert.equal(redacted.apiKey, '[REDACTED]');
  assert.equal(redacted.userToken, '[REDACTED]');
  assert.equal((redacted.nested as Record<string, unknown>).hmacSecret, '[REDACTED]');
  assert.equal((redacted.nested as Record<string, unknown>).amountMinor, 5000);
});

test('10-step Two-Phase PalPay Sandbox transfer lifecycle with idempotency protection', async () => {
  configurePalPayEnvironment({
    environment: 'SANDBOX',
    enabled: true,
    simulationMode: true,
    baseUrl: 'https://mahfazatim2.palpay.ps',
  });

  const conn = await testPalPayConnection('SANDBOX');
  assert.equal(conn.ok, true);
  assert.equal(conn.source, 'SANDBOX_SIMULATION');

  const accts = await getPalPayAccountsList('SANDBOX');
  assert.equal(accts.ok, true);
  assert.ok(accts.accounts.length >= 1);

  const ben = await verifyPalPayBeneficiary({
    env: 'SANDBOX',
    ownerUid: 'admin_test_uid',
    transferType: 'PAY_TO_FRIEND',
    identifier: '0599123456',
    currency: 'ILS',
  });
  assert.equal(ben.verified, true);
  assert.equal(ben.simulated, true);
  assert.equal(ben.nameAvailable, true);
  assert.ok(ben.verifiedName.length >= 2);
  assert.ok(ben.beneficiaryVerificationToken.startsWith('ppy_bvt_'));

  const idemKey = `test_idem_${Date.now()}`;
  const pre = await createPalPayPreTransfer({
    env: 'SANDBOX',
    ownerUid: 'admin_test_uid',
    transferType: 'PAY_TO_FRIEND',
    senderAccountNumber: 'RKN-WALLET-MAIN',
    beneficiaryIdentifier: '0599123456',
    beneficiaryName: ben.verifiedName,
    beneficiaryVerificationToken: ben.beneficiaryVerificationToken,
    amountMinor: 12500,
    currency: 'ILS',
    description: 'حوالة اختبار Sandbox',
    idempotencyKey: idemKey,
  });
  assert.equal(pre.ok, true);
  assert.equal(pre.amountMinor, 12500);
  assert.equal(pre.feeMinor, 100);
  assert.equal(pre.totalAmountMinor, 12600);
  assert.ok(pre.providerRequestToken.startsWith('sbx_tok_'));

  const cfm = await confirmPalPayTransfer({
    env: 'SANDBOX',
    ownerUid: 'admin_test_uid',
    requestId: pre.requestId,
    idempotencyKey: idemKey,
    transferType: 'PAY_TO_FRIEND',
    operationRef: pre.operationRef,
    providerRequestToken: pre.providerRequestToken,
    senderAccountNumber: pre.senderAccountNumber,
    beneficiaryIdentifier: pre.beneficiaryIdentifier,
    beneficiaryName: pre.beneficiaryName,
    amountMinor: pre.amountMinor,
    feeMinor: pre.feeMinor,
    currency: 'ILS',
    description: pre.description,
  });
  assert.equal(cfm.ok, true);
  assert.equal(cfm.status, 'Successful');
  assert.equal(cfm.source, 'SANDBOX_SIMULATION');

  // Re-submitting same idempotencyKey returns replay guard instead of duplicate execution
  const replay = await confirmPalPayTransfer({
    env: 'SANDBOX',
    ownerUid: 'admin_test_uid',
    requestId: pre.requestId,
    idempotencyKey: idemKey,
    transferType: 'PAY_TO_FRIEND',
    operationRef: pre.operationRef,
    providerRequestToken: pre.providerRequestToken,
    senderAccountNumber: pre.senderAccountNumber,
    beneficiaryIdentifier: pre.beneficiaryIdentifier,
    beneficiaryName: pre.beneficiaryName,
    amountMinor: pre.amountMinor,
    feeMinor: pre.feeMinor,
    currency: 'ILS',
  });
  assert.equal(replay.idempotentReplay, true);
  assert.equal(replay.txId, cfm.txId);

  const hist = await fetchPalPayHistoryOrStatement({ env: 'SANDBOX', kind: 'MINISTATEMENT' });
  assert.equal(hist.ok, true);
  assert.ok(hist.records.some((r) => r.reference === cfm.palpayReference));

  const recon = reconcilePalPayTransaction({
    txId: cfm.txId,
    palpayReference: cfm.palpayReference,
    internalAmountMinor: 12500,
    internalStatus: 'Successful',
    currency: 'ILS',
    providerRecords: hist.records,
  });
  assert.equal(recon.matchStatus, 'MATCHED');
});

test('Status normalization & retry gate block unsafe duplicate retries', () => {
  assert.equal(normalizePalPayTxStatus('COMPLETED'), 'Successful');
  assert.equal(normalizePalPayTxStatus('PROCESSING'), 'Processing');
  assert.equal(normalizePalPayTxStatus('PENDING'), 'Pending');
  assert.equal(normalizePalPayTxStatus('DECLINED'), 'Failed');
  assert.equal(normalizePalPayTxStatus('REVERSED'), 'Reversed');
  assert.equal(normalizePalPayTxStatus('WEIRD_CODE'), 'Unknown');

  assert.equal(canRetryPalPayTransfer('Successful').allowed, false);
  assert.equal(canRetryPalPayTransfer('Processing').allowed, false);
  assert.equal(canRetryPalPayTransfer('Pending').allowed, false);
  assert.equal(canRetryPalPayTransfer('Reversed').allowed, false);
  assert.equal(canRetryPalPayTransfer('Unknown').allowed, false);
  assert.equal(canRetryPalPayTransfer('Failed').allowed, true);
});

test('Mobile validation, exact checkPayToFriendAccount payload, and strict zero-fallback name extraction', () => {
  assert.equal(validatePalPayMobileNumber('0599123456').valid, true);
  assert.equal(validatePalPayMobileNumber('+970599123456').normalized, '0599123456');
  assert.equal(validatePalPayMobileNumber('٠٥٦٨١٢٣٤٥٦').normalized, '0568123456');
  assert.equal(validatePalPayMobileNumber('05912').valid, false);
  assert.equal(validatePalPayMobileNumber('abc-123').valid, false);

  const reqPayload = buildCheckPayToFriendPayload({
    mobileNumber: '0599123456',
    destinationCode: 'DEST_01',
  });
  assert.deepEqual(reqPayload, {
    bankNumber: '89',
    mobileNumber: '0599123456',
    useSwitch: true,
    destinationCode: 'DEST_01',
  });

  // Nested genuine name extraction
  const nestedDetails = extractPalPayBeneficiaryDetails(
    {
      data: {
        account: {
          holderName: 'أحمد محمود السالم',
          bankName: 'بنك فلسطين',
          status: 'ACTIVE',
        },
      },
    },
    '0599123456'
  );
  assert.equal(nestedDetails.nameAvailable, true);
  assert.equal(nestedDetails.verifiedName, 'أحمد محمود السالم');
  assert.equal(nestedDetails.destinationLabel, 'بنك فلسطين');

  // Strict honesty: when server omits name or echoes mobileNumber as name, nameAvailable MUST be false
  const noNameDetails = extractPalPayBeneficiaryDetails(
    { status: 'VERIFIED', mobileNumber: '0599123456', name: '0599123456' },
    '0599123456'
  );
  assert.equal(noNameDetails.nameAvailable, false);
  assert.equal(noNameDetails.verifiedName, '');
});

test('Beneficiary verification handles missing name, errors, and blocks preTransfer if unverified or mutated', async () => {
  configurePalPayEnvironment({
    environment: 'SANDBOX',
    enabled: true,
    simulationMode: true,
    baseUrl: 'https://mahfazatim2.palpay.ps',
  });

  const noNameRes = await verifyPalPayBeneficiary({
    env: 'SANDBOX',
    ownerUid: 'citizen_uid_1',
    transferType: 'PAY_TO_FRIEND',
    identifier: '0599000888',
    currency: 'ILS',
  });
  assert.equal(noNameRes.verified, true);
  assert.equal(noNameRes.nameAvailable, false);
  assert.equal(noNameRes.verifiedName, '');

  const notFoundRes = await verifyPalPayBeneficiary({
    env: 'SANDBOX',
    ownerUid: 'citizen_uid_1',
    transferType: 'PAY_TO_FRIEND',
    identifier: '0599000404',
    currency: 'ILS',
  });
  assert.equal(notFoundRes.verified, false);
  assert.equal(notFoundRes.errorCategory, 'NOT_FOUND');

  const validBen = await verifyPalPayBeneficiary({
    env: 'SANDBOX',
    ownerUid: 'citizen_uid_1',
    transferType: 'PAY_TO_FRIEND',
    identifier: '0599123456',
    destinationCode: 'PALPAY_WALLET',
    currency: 'ILS',
  });
  assert.equal(validBen.verified, true);

  // Bypassing token must be rejected
  await assert.rejects(() =>
    createPalPayPreTransfer({
      env: 'SANDBOX',
      ownerUid: 'citizen_uid_1',
      transferType: 'PAY_TO_FRIEND',
      senderAccountNumber: 'RKN-WALLET-MAIN',
      beneficiaryIdentifier: '0599123456',
      beneficiaryName: 'محمد خليل البرغوثي',
      amountMinor: 5000,
      currency: 'ILS',
    })
  );

  // Modifying phone number after verification must be rejected
  await assert.rejects(() =>
    createPalPayPreTransfer({
      env: 'SANDBOX',
      ownerUid: 'citizen_uid_1',
      transferType: 'PAY_TO_FRIEND',
      senderAccountNumber: 'RKN-WALLET-MAIN',
      beneficiaryIdentifier: '0568123456',
      beneficiaryName: 'سارة يوسف العتيبي',
      beneficiaryVerificationToken: validBen.beneficiaryVerificationToken,
      destinationCode: 'PALPAY_WALLET',
      amountMinor: 5000,
      currency: 'ILS',
    })
  );

  // Valid bound token succeeds
  const preOk = await createPalPayPreTransfer({
    env: 'SANDBOX',
    ownerUid: 'citizen_uid_1',
    transferType: 'PAY_TO_FRIEND',
    senderAccountNumber: 'RKN-WALLET-MAIN',
    beneficiaryIdentifier: '0599123456',
    beneficiaryName: validBen.verifiedName,
    beneficiaryVerificationToken: validBen.beneficiaryVerificationToken,
    destinationCode: 'PALPAY_WALLET',
    amountMinor: 5000,
    currency: 'ILS',
  });
  assert.equal(preOk.ok, true);
});

test('PalPay env configuration persists apiVersion, clamps maxRetries, and enforces strictTls in Production', () => {
  const sbx = configurePalPayEnvironment({
    environment: 'SANDBOX',
    enabled: true,
    simulationMode: true,
    baseUrl: 'https://mahfazatim2.palpay.ps',
    apiVersion: 'api/v2.0/',
    maxRetries: 12,
    strictTls: false,
  });
  assert.equal(sbx.apiVersion, '/api/v2.0');
  assert.equal(sbx.maxRetries, 5);
  assert.equal(sbx.strictTls, false);

  const prod = configurePalPayEnvironment({
    environment: 'PRODUCTION',
    enabled: false,
    simulationMode: true,
    baseUrl: 'https://mahfazatim2.palpay.ps',
    apiVersion: '/api/v1.0',
    maxRetries: -3,
    strictTls: false,
  });
  assert.equal(prod.simulationMode, false);
  assert.equal(prod.maxRetries, 0);
  assert.equal(prod.strictTls, true);
});

test('30-day cashflow analytics aggregates deposits vs withdrawals with strict currency and status isolation', () => {
  const uid = 'citizen_u1';
  const now = new Date(2026, 11, 6, 12, 0, 0).getTime();
  const dayMs = 24 * 60 * 60 * 1000;

  const txs = [
    // Settled inbound ILS deposit today (+250.00 ILS)
    {
      txId: 't1',
      currency: 'ILS' as const,
      type: 'DEPOSIT',
      status: 'SETTLED',
      senderUid: 'SYSTEM_DEPOSIT',
      recipientUid: uid,
      amountMinor: 25000,
      totalDebitMinor: 25000,
      createdAt: now - 2 * 60 * 60 * 1000,
    },
    // Settled outbound P2P ILS transfer 5 days ago (-105.00 ILS including fee)
    {
      txId: 't2',
      currency: 'ILS' as const,
      type: 'P2P_TRANSFER',
      status: 'POSTED',
      senderUid: uid,
      recipientUid: 'citizen_u2',
      amountMinor: 10000,
      totalDebitMinor: 10500,
      createdAt: now - 5 * dayMs,
    },
    // Cancelled transfer must be excluded
    {
      txId: 't3',
      currency: 'ILS' as const,
      type: 'CASH_WITHDRAWAL',
      status: 'CANCELLED',
      senderUid: uid,
      recipientUid: 'AGENT',
      amountMinor: 50000,
      totalDebitMinor: 50000,
      createdAt: now - 1 * dayMs,
    },
    // USD transaction must NOT leak into ILS cashflow
    {
      txId: 't4',
      currency: 'USD' as const,
      type: 'P2P_TRANSFER',
      status: 'POSTED',
      senderUid: 'citizen_u3',
      recipientUid: uid,
      amountMinor: 40000,
      totalDebitMinor: 40000,
      createdAt: now - 2 * dayMs,
    },
    // Transaction 45 days ago must be outside the 30-day window
    {
      txId: 't5',
      currency: 'ILS' as const,
      type: 'DEPOSIT',
      status: 'POSTED',
      senderUid: 'SYSTEM_DEPOSIT',
      recipientUid: uid,
      amountMinor: 99900,
      totalDebitMinor: 99900,
      createdAt: now - 45 * dayMs,
    },
  ];

  const ilsSummary = build30DayCashflowSeries(txs, uid, 'ILS', now);
  assert.equal(ilsSummary.points.length, 30);
  assert.equal(ilsSummary.totalDepositsMinor, 25000);
  assert.equal(ilsSummary.totalWithdrawalsMinor, 10500);
  assert.equal(ilsSummary.netFlowMinor, 14500);
  assert.equal(ilsSummary.activeTxCount, 2);

  const usdSummary = build30DayCashflowSeries(txs, uid, 'USD', now);
  assert.equal(usdSummary.totalDepositsMinor, 40000);
  assert.equal(usdSummary.totalWithdrawalsMinor, 0);
  assert.equal(usdSummary.activeTxCount, 1);
});


