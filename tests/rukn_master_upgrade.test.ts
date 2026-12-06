import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import express from 'express';

import { createRuknPartnerApiEngine } from '../server/ruknPartnerApi.ts';
import { signWebhookPayload } from '../server/securityEngine.ts';
import { build30DayTransferAnalytics, type CashflowTransactionLike } from '../src/lib/cashflowAnalytics.ts';
import {
  PaymentAuthError,
  PaymentConfigError,
  PaymentCredentialError,
  PaymentTimeoutError,
} from '../src/lib/payments/payment.errors.ts';
import {
  assertProviderReady,
  clearTransferIdempotencyCacheForTests,
  executeExternalTransfer,
  getPaymentAdapter,
  validateProviderConfig,
} from '../src/lib/payments/payment.factory.ts';

function startTestApp(router: express.Router): Promise<{ server: http.Server; baseUrl: string }> {
  const app = express();
  app.use('/api/v1', router);
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({ server, baseUrl: `http://127.0.0.1:${port}/api/v1` });
    });
  });
}

test('1. Payment Guard blocks unconfigured or missing-credential providers cleanly', () => {
  const palpayCheck = validateProviderConfig('PALPAY', {
    enabled: false,
    baseUrl: '',
    apiKey: '',
  });
  assert.equal(palpayCheck.ready, false);
  assert.equal(palpayCheck.state, 'NOT_CONFIGURED');

  assert.throws(
    () =>
      assertProviderReady('JAWWALPAY', {
        enabled: true,
        baseUrl: 'https://gateway.example.ps/mpay',
        apiKey: '',
        merchantId: '',
      }),
    (err: unknown) =>
      err instanceof PaymentCredentialError && err.readinessState === 'MISSING_CREDENTIALS'
  );
});

test('2. Payment Guard rejects HTTP, localhost, and private IP SSRF URLs', () => {
  for (const unsafeUrl of [
    'http://mahfazatim2.palpay.ps/api/v1.0',
    'https://localhost:8443/api',
    'https://127.0.0.1/api',
    'https://192.168.1.50/api',
  ]) {
    const v = validateProviderConfig('PALPAY', {
      enabled: true,
      baseUrl: unsafeUrl,
      apiKey: 'test-token-123',
    });
    assert.equal(v.ready, false);
    assert.equal(v.state, 'INVALID_CONFIGURATION');
    assert.throws(() =>
      assertProviderReady('PALPAY', {
        enabled: true,
        baseUrl: unsafeUrl,
        apiKey: 'test-token-123',
      }),
      PaymentConfigError
    );
  }
});

test('3. Payment Adapter maps HTTP 401/403 Auth failure and AbortError timeouts safely without leaks', async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = (async () =>
      new Response('<html><body>Unauthorized</body></html>', { status: 401 })) as typeof fetch;

    const palpay = getPaymentAdapter('PALPAY');
    await assert.rejects(
      () =>
        palpay.verifyBeneficiary({
          provider: 'PALPAY',
          recipientIdentifier: '0599112233',
          currency: 'ILS',
          config: {
            provider: 'PALPAY',
            enabled: true,
            environment: 'SANDBOX',
            baseUrl: 'https://mahfazatim2.palpay.ps/api/v1.0',
            apiKey: 'expired-secret-token',
          },
        }),
      (err: unknown) => err instanceof PaymentAuthError && err.readinessState === 'AUTHENTICATION_FAILED'
    );

    globalThis.fetch = (async () => {
      const abortErr = new Error('The operation was aborted');
      abortErr.name = 'AbortError';
      throw abortErr;
    }) as typeof fetch;

    await assert.rejects(
      () =>
        palpay.checkHealth({
          provider: 'PALPAY',
          enabled: true,
          environment: 'SANDBOX',
          baseUrl: 'https://mahfazatim2.palpay.ps/api/v1.0',
          apiKey: 'valid-token-xyz',
        }),
      PaymentTimeoutError
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('4. Idempotent external transfer deduplicates repeated Idempotency-Key calls', async () => {
  clearTransferIdempotencyCacheForTests();
  const originalFetch = globalThis.fetch;
  let networkCalls = 0;

  try {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      networkCalls += 1;
      const url = String(input);
      if (url.includes('prePayToFriendTransfer')) {
        return new Response(
          JSON.stringify({ success: true, result: { transferToken: 'tok_pre_001' } }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({ success: true, result: { transactionId: 'PPY-TX-9901' } }),
        { status: 200 }
      );
    }) as typeof fetch;

    const cfg = {
      provider: 'PALPAY' as const,
      enabled: true,
      environment: 'SANDBOX' as const,
      baseUrl: 'https://mahfazatim2.palpay.ps/api/v1.0',
      apiKey: 'live-token-test',
    };

    const first = await executeExternalTransfer({
      provider: 'PALPAY',
      idempotencyKey: 'idem_palpay_001',
      referenceNumber: 'RKN-EXT-001',
      senderAccountNumber: 'RKN-1001',
      senderName: 'Test Citizen',
      recipientIdentifier: '0599123456',
      amountMinor: 5000,
      currency: 'ILS',
      config: cfg,
    });
    assert.equal(first.accepted, true);
    assert.equal(first.status, 'POSTED');
    assert.equal(first.externalTxId, 'PPY-TX-9901');
    assert.equal(networkCalls, 2);

    const replay = await executeExternalTransfer({
      provider: 'PALPAY',
      idempotencyKey: 'idem_palpay_001',
      referenceNumber: 'RKN-EXT-001',
      senderAccountNumber: 'RKN-1001',
      senderName: 'Test Citizen',
      recipientIdentifier: '0599123456',
      amountMinor: 5000,
      currency: 'ILS',
      config: cfg,
    });
    assert.equal(replay.idempotentReplay, true);
    assert.equal(replay.externalTxId, 'PPY-TX-9901');
    assert.equal(networkCalls, 2); // Zero duplicate network calls!
  } finally {
    globalThis.fetch = originalFetch;
    clearTransferIdempotencyCacheForTests();
  }
});

test('5. AL RUKN WALLET Partner API (/api/v1/*): OAuth, Scopes, Secret Rotation, Isolation, Idempotency & Webhooks', async () => {
  const tmpVault = path.join(os.tmpdir(), `rukn_partner_test_${Date.now()}.enc`);
  let deliverShouldFail = true;
  const deliveredEvents: string[] = [];

  const engine = createRuknPartnerApiEngine({
    vaultFilePath: tmpVault,
    tokenSigningKey: 'unit-test-signing-key-2026',
    webhookSender: async (params) => {
      if (deliverShouldFail) {
        return { ok: false, httpStatus: 503, latencyMs: 12, error: 'HTTP 503' };
      }
      deliveredEvents.push(params.event);
      return { ok: true, httpStatus: 200, latencyMs: 15 };
    },
  });

  const { server, baseUrl } = await startTestApp(engine.createPartnerPublicRouter());

  try {
    // a. Public health check
    const healthRes = await fetch(`${baseUrl}/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = await healthRes.json();
    assert.equal(healthJson.providerId, 'RUKN_WALLET');

    // b. Unauthorized access rejected with 401 JSON
    const unauthBalance = await fetch(`${baseUrl}/wallet/balance`);
    assert.equal(unauthBalance.status, 401);

    // c. Create Partner A (full scopes + funded settlement balance) and Partner B (limited scopes)
    const partnerA = engine.createPartnerApp({
      name: 'Partner Alpha',
      scopes: [
        'wallet:read',
        'balance:read',
        'beneficiary:verify',
        'transfer:create',
        'transfer:read',
        'transactions:read',
        'payment_requests:create',
      ],
      initialBalancesMinor: { ILS: 25000, USD: 10000, JOD: 5000 },
    });
    const partnerB = engine.createPartnerApp({
      name: 'Partner Beta',
      scopes: ['wallet:read', 'transfer:read'],
      initialBalancesMinor: { ILS: 10000 },
    });

    // Vault file must NEVER contain plaintext clientSecret
    const diskContent = fs.readFileSync(tmpVault, 'utf8');
    assert.equal(diskContent.includes(partnerA.clientSecret), false);
    assert.equal(diskContent.startsWith('v1:'), true);

    // d. OAuth token issuance for Partner A
    const tokenRes = await fetch(`${baseUrl}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'client_credentials',
        client_id: partnerA.app.clientId,
        client_secret: partnerA.clientSecret,
      }),
    });
    assert.equal(tokenRes.status, 200);
    const tokenJson = await tokenRes.json();
    assert.equal(tokenJson.token_type, 'Bearer');
    const tokenA = tokenJson.access_token as string;

    // e. Register webhook (initially failing -> RETRY_PENDING, then retried -> DELIVERED)
    const whReg = engine.registerWebhook({
      appId: partnerA.app.appId,
      targetUrl: 'https://partner-alpha.example.com/webhooks',
    });

    // f. Read balance + verify Partner B account + execute idempotent transfer
    const balRes = await fetch(`${baseUrl}/wallet/balance`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(balRes.status, 200);
    const balJson = await balRes.json();
    assert.equal(balJson.balances.ILS.minor, 25000);

    const verifyRes = await fetch(`${baseUrl}/beneficiaries/verify`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ accountNumber: partnerB.app.accountNumber }),
    });
    assert.equal(verifyRes.status, 200);
    const verifyJson = await verifyRes.json();
    assert.equal(verifyJson.verified, true);
    assert.equal(verifyJson.holderName, 'Partner Beta');

    const txRes1 = await fetch(`${baseUrl}/transfers`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'partner-idem-9001',
      },
      body: JSON.stringify({
        recipientIdentifier: partnerB.app.accountNumber,
        amountMinor: 5000,
        currency: 'ILS',
        description: 'Merchant settlement',
      }),
    });
    assert.equal(txRes1.status, 201);
    const txJson1 = await txRes1.json();
    const txRef = txJson1.transfer.reference as string;
    assert.equal(txJson1.idempotentReplay, false);

    // Repeat with same Idempotency-Key -> zero double debit
    const txRes2 = await fetch(`${baseUrl}/transfers`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'partner-idem-9001',
      },
      body: JSON.stringify({
        recipientIdentifier: partnerB.app.accountNumber,
        amountMinor: 5000,
        currency: 'ILS',
      }),
    });
    assert.equal(txRes2.status, 200);
    const txJson2 = await txRes2.json();
    assert.equal(txJson2.idempotentReplay, true);
    assert.equal(txJson2.transfer.reference, txRef);

    // Confirm Partner A balance deducted ONCE (25000 - 5000 = 20000)
    const balAfter = await (
      await fetch(`${baseUrl}/wallet/balance`, { headers: { Authorization: `Bearer ${tokenA}` } })
    ).json();
    assert.equal(balAfter.balances.ILS.minor, 20000);

    // g. Webhook retry queue check + HMAC signature replay verification
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(engine.getOverviewSnapshot().totals.pendingWebhookRetries >= 1, true);
    deliverShouldFail = false;
    const retryRes = await engine.retryPendingWebhooks(true);
    assert.equal(retryRes.delivered >= 1, true);
    assert.equal(deliveredEvents.includes('transfer.posted'), true);

    const nowSec = Math.floor(Date.now() / 1000);
    const rawBody = JSON.stringify({ event: 'transfer.posted', reference: txRef });
    const validSig = signWebhookPayload(whReg.webhookSecret, nowSec, rawBody);
    assert.equal(
      engine.verifyPartnerWebhookSignature({
        secret: whReg.webhookSecret,
        signatureHeader: validSig,
        rawBody,
      }).valid,
      true
    );
    assert.equal(
      engine.verifyPartnerWebhookSignature({
        secret: whReg.webhookSecret,
        signatureHeader: 't=' + nowSec + ',v1=' + '0'.repeat(64),
        rawBody,
      }).valid,
      false
    );
    const staleSig = signWebhookPayload(whReg.webhookSecret, nowSec - 900, rawBody);
    assert.equal(
      engine.verifyPartnerWebhookSignature({
        secret: whReg.webhookSecret,
        signatureHeader: staleSig,
        rawBody,
        toleranceSec: 300,
      }).valid,
      false
    );

    // h. Partner B limited scope & tenant isolation check
    const tokenBRes = await fetch(`${baseUrl}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'client_credentials',
        client_id: partnerB.app.clientId,
        client_secret: partnerB.clientSecret,
      }),
    });
    const tokenB = (await tokenBRes.json()).access_token as string;
    const forbiddenBalance = await fetch(`${baseUrl}/wallet/balance`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    assert.equal(forbiddenBalance.status, 403);

    const crossTenantTx = await fetch(`${baseUrl}/transfers/${encodeURIComponent(txRef)}`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    assert.equal(crossTenantTx.status, 404);

    // i. Secret rotation immediately invalidates old secret & old Bearer JWT
    const rotated = engine.rotateAppSecret(partnerA.app.appId);
    assert.notEqual(rotated.clientSecret, partnerA.clientSecret);
    const oldTokenCheck = await fetch(`${baseUrl}/wallet/info`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(oldTokenCheck.status, 401);

    // j. Disabling app rejects new token & API calls
    engine.setAppStatus(partnerB.app.appId, 'DISABLED');
    const disabledCall = await fetch(`${baseUrl}/wallet/info`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    assert.equal(disabledCall.status, 403);
  } finally {
    server.close();
    if (fs.existsSync(tmpVault)) fs.unlinkSync(tmpVault);
  }
});

test('6. build30DayTransferAnalytics aggregates strictly per-user, per-currency with empty & malformed resilience', () => {
  const nowMs = Date.UTC(2026, 11, 6, 12, 0, 0);
  const uid = 'citizen_001';

  // Empty state check
  const emptyRes = build30DayTransferAnalytics([], uid, 'ILS', nowMs);
  assert.equal(emptyRes.points.length, 30);
  assert.equal(emptyRes.hasData, false);
  assert.equal(emptyRes.totalVolumeMinor, 0);

  const txs: CashflowTransactionLike[] = [
    // Valid incoming ILS
    {
      txId: 't1',
      currency: 'ILS',
      type: 'P2P_TRANSFER',
      status: 'SETTLED',
      senderUid: 'other_user',
      recipientUid: uid,
      amountMinor: 15000,
      createdAt: nowMs - 2 * 86400_000,
    },
    // Valid outgoing ILS
    {
      txId: 't2',
      currency: 'ILS',
      type: 'P2P_TRANSFER',
      status: 'POSTED',
      senderUid: uid,
      recipientUid: 'merchant_1',
      amountMinor: 5000,
      totalDebitMinor: 5150,
      createdAt: nowMs - 2 * 86400_000,
    },
    // USD transaction (must NOT mix into ILS!)
    {
      txId: 't3',
      currency: 'USD',
      type: 'P2P_TRANSFER',
      status: 'SETTLED',
      senderUid: 'other_user',
      recipientUid: uid,
      amountMinor: 90000,
      createdAt: nowMs - 86400_000,
    },
    // Unrelated third-party user (must be isolated/ignored!)
    {
      txId: 't4',
      currency: 'ILS',
      type: 'P2P_TRANSFER',
      status: 'SETTLED',
      senderUid: 'user_x',
      recipientUid: 'user_y',
      amountMinor: 77700,
      createdAt: nowMs - 86400_000,
    },
    // Reversed / Failed transaction (must be excluded)
    {
      txId: 't5',
      currency: 'ILS',
      type: 'P2P_TRANSFER',
      status: 'REVERSED',
      senderUid: 'other_user',
      recipientUid: uid,
      amountMinor: 99900,
      createdAt: nowMs - 86400_000,
    },
    // Malformed timestamp (must not throw)
    {
      txId: 't6',
      currency: 'ILS',
      type: 'P2P_TRANSFER',
      status: 'SETTLED',
      senderUid: uid,
      recipientUid: 'someone',
      amountMinor: 1000,
      createdAt: 'not-a-date',
    },
    // JOD transaction (1.500 JOD = 1500 fils)
    {
      txId: 't7',
      currency: 'JOD',
      type: 'P2P_TRANSFER',
      status: 'SETTLED',
      senderUid: 'other_user',
      recipientUid: uid,
      amountMinor: 1500,
      createdAt: nowMs - 86400_000,
    },
  ];

  const ilsRes = build30DayTransferAnalytics(txs, uid, 'ILS', nowMs);
  assert.equal(ilsRes.hasData, true);
  assert.equal(ilsRes.incomingTotalMinor, 15000);
  assert.equal(ilsRes.outgoingTotalMinor, 5150);
  assert.equal(ilsRes.totalVolumeMinor, 20150);
  assert.equal(ilsRes.incomingTotal, 150);
  assert.equal(ilsRes.outgoingTotal, 51.5);
  assert.equal(ilsRes.totalTransactionsCount, 2);

  const jodRes = build30DayTransferAnalytics(txs, uid, 'JOD', nowMs);
  assert.equal(jodRes.incomingTotal, 1.5);
  assert.equal(jodRes.totalTransactionsCount, 1);
});
