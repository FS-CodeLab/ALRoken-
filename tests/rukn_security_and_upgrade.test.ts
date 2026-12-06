import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  checkSlidingRateLimit,
  clearAuthFailures,
  computeTotpCode,
  decryptAesGcmJson,
  encryptAesGcmJson,
  getAdminTotpStatus,
  isAuthSubjectLocked,
  isSameOriginOrAllowedApiRequest,
  listUserDeviceSessions,
  listVaultInventoryMetadata,
  recordAuthFailure,
  registerOrRefreshSession,
  revokeAllDevicesForUser,
  sanitizePlainText,
  setVaultSecret,
  setupAdminTotp,
  signWebhookPayload,
  verifyAndEnableAdminTotp,
  verifyTotpCode,
  verifyWebhookSignature,
} from '../server/securityEngine.ts';
import {
  ApiHttpError,
  createApiHttpErrorFromPayload,
  extractExternalApiErrorDetails,
  parseApiJson,
  parseOptionalApiJson,
} from '../src/lib/httpClient.ts';
import {
  createEncryptedBackupSnapshot,
  getSealedBackupDownload,
  verifyBackupSnapshotIntegrity,
} from '../server/backupEngine.ts';
import {
  ROLE_PERMISSIONS,
  mapTxStatusToDisplay,
  verifyLedgerReconciliation,
} from '../src/lib/ledgerEngine.ts';
import { isReceiptEligibleForSuccessModal } from '../src/lib/receiptPdf.ts';

test('Secret Vault AES-256-GCM encryption & zero-leakage metadata listing', () => {
  const secretValue = 'super_secret_palpay_live_token_9911';
  const entryId = `test_vault_${Date.now()}`;
  const customKey = crypto.createHash('sha256').update('UNIT_TEST_KEY').digest();

  const sealed = encryptAesGcmJson({ apiKey: secretValue }, customKey);
  assert.ok(sealed.startsWith('v1:'));
  assert.ok(!sealed.includes(secretValue));

  const unsealed = decryptAesGcmJson<{ apiKey: string }>(sealed, customKey);
  assert.equal(unsealed.apiKey, secretValue);

  setVaultSecret({
    entryId,
    category: 'CUSTOM_ADAPTER',
    label: 'Test Partner Gateway',
    secrets: { apiKey: secretValue, hmacSecret: 'hmac_test_abc' },
  });

  const inventory = listVaultInventoryMetadata();
  const match = inventory.find((x) => x.entryId === entryId);
  assert.ok(match);
  assert.equal(match.hasSecrets, true);
  assert.deepEqual(match.secretKeyNames.sort(), ['apiKey', 'hmacSecret']);
  assert.equal(JSON.stringify(match).includes(secretValue), false);
});

test('Admin RFC-6238 2FA TOTP enrollment, valid code acceptance & invalid code rejection', () => {
  const adminUid = `adm_totp_${Date.now()}`;
  const enrollment = setupAdminTotp(adminUid, 'admin-test@rukn.wallet');
  assert.ok(enrollment.secretBase32.length >= 16);
  assert.ok(enrollment.otpAuthUri.startsWith('otpauth://totp/'));

  const validCode = computeTotpCode(enrollment.secretBase32);
  assert.equal(verifyTotpCode(enrollment.secretBase32, validCode), true);
  assert.equal(verifyTotpCode(enrollment.secretBase32, '000000') && validCode !== '000000', false);

  const badAttempt = verifyAndEnableAdminTotp(adminUid, '999999');
  if (validCode !== '999999') {
    assert.equal(badAttempt.ok, false);
  }

  const goodAttempt = verifyAndEnableAdminTotp(adminUid, validCode);
  assert.equal(goodAttempt.ok, true);
  assert.equal(goodAttempt.enabled, true);

  const status = getAdminTotpStatus(adminUid);
  assert.equal(status.enrolled, true);
  assert.equal(status.enabled, true);
});

test('Webhooks HMAC-SHA256 signing, verification & replay protection', () => {
  const secret = 'whsec_test_99112233';
  const body = JSON.stringify({ event: 'TRANSACTION_SETTLED', amountMinor: 25000 });
  const nowSec = Math.floor(Date.now() / 1000);
  const header = signWebhookPayload(secret, nowSec, body);

  const validRes = verifyWebhookSignature({
    secret,
    signatureHeader: header,
    rawBody: body,
    toleranceSec: 300,
  });
  assert.equal(validRes.valid, true);

  // Tampered payload rejected
  const tamperedRes = verifyWebhookSignature({
    secret,
    signatureHeader: header,
    rawBody: body.replace('25000', '99999'),
    toleranceSec: 300,
  });
  assert.equal(tamperedRes.valid, false);

  // Expired timestamp rejected (replay protection)
  const staleHeader = signWebhookPayload(secret, nowSec - 600, body);
  const replayRes = verifyWebhookSignature({
    secret,
    signatureHeader: staleHeader,
    rawBody: body,
    toleranceSec: 300,
  });
  assert.equal(replayRes.valid, false);
});

test('Sliding-window rate limiter, 5-strike brute-force lockout, CSRF origin & XSS sanitization', () => {
  const rateKey = `rate_${Date.now()}`;
  assert.equal(checkSlidingRateLimit(rateKey, 2, 10_000).allowed, true);
  assert.equal(checkSlidingRateLimit(rateKey, 2, 10_000).allowed, true);
  assert.equal(checkSlidingRateLimit(rateKey, 2, 10_000).allowed, false);

  const subject = `login_${Date.now()}`;
  for (let i = 1; i <= 4; i++) {
    assert.equal(recordAuthFailure(subject, 5, 60_000).locked, false);
  }
  assert.equal(recordAuthFailure(subject, 5, 60_000).locked, true);
  assert.equal(isAuthSubjectLocked(subject).locked, true);
  clearAuthFailures(subject);
  assert.equal(isAuthSubjectLocked(subject).locked, false);

  assert.equal(isSameOriginOrAllowedApiRequest('https://rukn.wallet', 'rukn.wallet'), true);
  assert.equal(
    isSameOriginOrAllowedApiRequest(
      'https://ais-dev-demo.europe-west2.run.app',
      'localhost:3000',
      'ais-dev-demo.europe-west2.run.app'
    ),
    true
  );
  assert.equal(
    isSameOriginOrAllowedApiRequest(
      'https://evil.example',
      'localhost:3000',
      'ais-dev-demo.europe-west2.run.app'
    ),
    false
  );
  assert.equal(isSameOriginOrAllowedApiRequest('https://evil.example', 'rukn.wallet'), false);
  assert.equal(sanitizePlainText('<script>alert(1)</script> Hello'), 'scriptalert(1)/script Hello');
});

test('Device session tracking & sign-out-all-devices revocation', () => {
  const uid = `u_sess_${Date.now()}`;
  const s1 = registerOrRefreshSession({
    sessionId: `s1_${uid}`,
    uid,
    email: 'citizen@rukn.wallet',
    userAgent: 'Mozilla/5.0 Chrome Windows',
    ipMasked: '192.168.*.*',
  });
  assert.equal(s1.status, 'ACTIVE');
  assert.equal(s1.sessionVersion, 1);

  const revoked = revokeAllDevicesForUser(uid);
  assert.equal(revoked.revokedCount, 1);
  assert.equal(revoked.newSessionVersion, 2);

  const sessions = listUserDeviceSessions(uid);
  assert.equal(sessions[0].status, 'REVOKED');
});

test('AES-256-GCM encrypted backup snapshot & SHA-256 restore integrity check', () => {
  const bkp = createEncryptedBackupSnapshot({
    label: 'Unit Test Snapshot',
    triggerType: 'MANUAL',
    actorEmail: 'tester@rukn.wallet',
    retentionDays: 30,
    collectionCounts: { wallets: 12, ledger_transactions: 40 },
    recordsPreview: [{ id: 'w1', balanceMinor: 10000 }],
  });

  assert.equal(bkp.encryptionAlg, 'AES-256-GCM');
  assert.equal(bkp.checksumSha256.length, 64);

  const verified = verifyBackupSnapshotIntegrity(bkp.backupId);
  assert.equal(verified.ok, true);
  assert.equal(verified.checksumMatched, true);
  assert.equal(verified.decryptedRecordCount, 52);

  const dl = getSealedBackupDownload(bkp.backupId);
  assert.ok(dl && dl.sealedContent.startsWith('v1:') && dl.fileName.endsWith('.rukn.enc'));
});

test('6-state transaction mapper, multi-currency reconciliation, BILL_PAYMENT receipt & 13-role RBAC', () => {
  assert.equal(mapTxStatusToDisplay('PENDING').code, 'Pending');
  assert.equal(mapTxStatusToDisplay('RESERVED').code, 'Processing');
  assert.equal(mapTxStatusToDisplay('POSTED').code, 'Completed');
  assert.equal(mapTxStatusToDisplay('FAILED').code, 'Failed');
  assert.equal(mapTxStatusToDisplay('REVERSED').code, 'Reversed');
  assert.equal(mapTxStatusToDisplay('UNDER_REVIEW').code, 'Under Review');

  const recOk = verifyLedgerReconciliation([
    { direction: 'DEBIT', currency: 'ILS', amountMinor: 5000 },
    { direction: 'CREDIT', currency: 'ILS', amountMinor: 5000 },
    { direction: 'DEBIT', currency: 'USD', amountMinor: 1000 },
    { direction: 'CREDIT', currency: 'USD', amountMinor: 1000 },
  ]);
  assert.equal(recOk.balanced, true);
  assert.equal(recOk.discrepancyByCurrency.ILS, 0);

  const recBad = verifyLedgerReconciliation([
    { direction: 'DEBIT', currency: 'JOD', amountMinor: 2000 },
    { direction: 'CREDIT', currency: 'JOD', amountMinor: 1500 },
  ]);
  assert.equal(recBad.balanced, false);
  assert.equal(recBad.discrepancyByCurrency.JOD, 500);

  assert.equal(isReceiptEligibleForSuccessModal({ status: 'POSTED', type: 'BILL_PAYMENT' }), true);

  assert.equal(Object.keys(ROLE_PERMISSIONS).length, 13);
  assert.equal(ROLE_PERMISSIONS.INTEGRATIONS_OFFICER.canManageIntegrations, true);
  assert.equal(ROLE_PERMISSIONS.INTEGRATIONS_OFFICER.canApproveKyc, false);
  assert.equal(ROLE_PERMISSIONS.STAFF.canControlOperations, false);
});

test('Safe HTTP JSON parser rejects HTML error pages cleanly and parses valid JSON', async () => {
  const htmlRes = new Response('<html><head><title>403 Forbidden</title></head></html>', {
    status: 403,
    headers: { 'content-type': 'text/html' },
  });
  await assert.rejects(
    () => parseApiJson(htmlRes, 'فشل الطلب'),
    /صفحة HTML بدلاً من بيانات JSON \(HTTP 403\)/
  );
  assert.equal(await parseOptionalApiJson(htmlRes), null);

  const okRes = new Response(JSON.stringify({ ok: true, amount: 150 }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
  const parsed = await parseApiJson<{ ok: boolean; amount: number }>(okRes);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.amount, 150);
});

test('ApiHttpError preserves HTTP status, endpoint, missingFields, and sanitized raw snippet for logging', async () => {
  const htmlErrRes = new Response(
    '<html><body>502 Bad Gateway Bearer secret_token_12345</body></html>',
    { status: 502, headers: { 'content-type': 'text/html' } }
  );

  let caught: unknown;
  try {
    await parseApiJson(htmlErrRes, 'فشل التحويل', '/api/external-wallets/dispatch');
  } catch (err) {
    caught = err;
  }

  assert.ok(caught instanceof ApiHttpError);
  assert.equal(caught.status, 502);
  assert.equal(caught.endpoint, '/api/external-wallets/dispatch');
  assert.equal(caught.errorCode, 'NON_JSON_HTML_RESPONSE');
  assert.ok(caught.rawSnippet && caught.rawSnippet.includes('502 Bad Gateway'));
  assert.ok(!caught.rawSnippet?.includes('secret_token_12345'));

  const structuredRes = new Response('', { status: 503 });
  const payloadErr = createApiHttpErrorFromPayload(
    structuredRes,
    {
      error: 'بوابة محفظة بال بي غير مهيأة بمفتاح AuthToken بعد',
      errorCode: 'PALPAY_MISSING_CREDENTIALS',
      missingFields: ['PALPAY_API_KEY / AuthToken'],
      latencyMs: 14,
    },
    'فشل الطلب',
    '/api/external-wallets/verify-recipient'
  );

  const extracted = extractExternalApiErrorDetails(payloadErr);
  assert.equal(extracted.httpStatus, 503);
  assert.equal(extracted.endpoint, '/api/external-wallets/verify-recipient');
  assert.equal(extracted.errorCode, 'PALPAY_MISSING_CREDENTIALS');
  assert.deepEqual(extracted.missingFields, ['PALPAY_API_KEY / AuthToken']);
  assert.equal(extracted.latencyMs, 14);
  assert.match(extracted.receivedMessage, /AuthToken/);
});
