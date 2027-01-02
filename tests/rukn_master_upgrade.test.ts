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
