import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import {
  LEADERSMS_DEFAULT_BASE_URL,
  LeaderSmsPaymentAdapter,
  normalizeLeaderSmsSigningBody,
  signLeaderSmsRequest,
  verifyLeaderSmsWebhookSignature,
} from '../server/leaderSmsPaymentAdapter.ts';
import {
  createExternalProviderHub,
  createInMemoryVaultBackend,
} from '../server/externalProviderHub.ts';

test('LeaderSMS HMAC-SHA256 signing normalizes CRLF to LF and verifies webhooks with replay protection', () => {
  assert.equal(normalizeLeaderSmsSigningBody('a\r\nb\rc\n'), 'a\nb\nc\n');

  const rawBody = '{"payment_reference":"PAY-1","status":"paid","amount":25}';
  const ts = 1_700_000_000;
  const secret = 'test-private-key-secret';
  const path = '/api/v1/webhooks/providers/LEADERSMS';

  const sig = signLeaderSmsRequest({
    method: 'POST',
    path,
    timestamp: String(ts),
    rawBody,
    privateKey: secret,
  });
  const expectedHash = crypto.createHash('sha256').update(rawBody, 'utf8').digest('hex');
  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(`POST\n${path}\n${ts}\n${expectedHash}`, 'utf8')
    .digest('hex');
  assert.equal(sig, expectedSig);

  assert.equal(
    verifyLeaderSmsWebhookSignature({
      rawBody: rawBody.replace(/,/g, ',\r\n').replace(/\r\n/g, ''), // same payload
      timestampHeader: String(ts),
      signatureHeader: sig,
      path,
      secret,
      nowSec: ts + 60,
    }),
    true
  );

  // Expired timestamp rejected (> 300s)
  assert.equal(
    verifyLeaderSmsWebhookSignature({
      rawBody,
      timestampHeader: String(ts),
      signatureHeader: sig,
      path,
      secret,
      nowSec: ts + 301,
    }),
    false
  );

  // Tampered body rejected
  assert.equal(
    verifyLeaderSmsWebhookSignature({
      rawBody: rawBody.replace('25', '2500'),
      timestampHeader: String(ts),
      signatureHeader: sig,
      path,
      secret,
      nowSec: ts + 10,
    }),
    false
  );
});

test('LeaderSmsPaymentAdapter executes signed BASIC OTP lifecycle and blocks undocumented outgoing payouts', async () => {
  const noCreds = new LeaderSmsPaymentAdapter();
  const badHealth = await noCreds.healthCheck();
  assert.equal(badHealth.ok, false);

  const calls: Array<{ url: string; method: string; headers: Record<string, string>; body: string }> = [];
  const adapter = new LeaderSmsPaymentAdapter({
    apiUsername: 'api@demo.ps',
    apiPassword: 'demo-password',
    apiPrivateKey: 'demo-hmac-key',
    authMode: 'BASIC',
    fetchImpl: async (input, init) => {
      const url = String(input);
      const method = String(init?.method || 'GET');
      const headers = (init?.headers || {}) as Record<string, string>;
      const body = init?.body ? String(init.body) : '';
      calls.push({ url, method, headers, body });

      if (url.endsWith('/v1/client')) {
        return new Response(
          JSON.stringify({
            client_id: 206,
            client_name: 'RUKN Demo',
            payment_api_enabled: true,
            api_requests_per_minute: 60,
            api_user: 'api@demo.ps',
            auth_mode: 'BASIC',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.endsWith('/v1/payments') && method === 'POST') {
        return new Response(
          JSON.stringify({
            payment_reference: 'PAY-ABC123',
            status: 'otp_sent',
            amount: 25.5,
            currency: 'ILS',
            otp_rejections_count: 0,
            remaining_otp_attempts: 3,
            next_action: 'confirm_otp',
          }),
          { status: 201, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.endsWith('/v1/payments/PAY-ABC123/confirm')) {
        return new Response(
          JSON.stringify({
            payment_reference: 'PAY-ABC123',
            status: 'paid',
            amount: 25.5,
            currency: 'ILS',
            provider_transaction_id: 'JP-998877',
            otp_rejections_count: 0,
            remaining_otp_attempts: 3,
            next_action: 'none',
            outcome: 'PAID',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.endsWith('/v1/payments/PAY-ABC123/cancel')) {
        return new Response(
          JSON.stringify({
            payment_reference: 'PAY-ABC123',
            status: 'cancelled',
            amount: 25.5,
            currency: 'ILS',
            otp_rejections_count: 0,
            remaining_otp_attempts: 3,
            next_action: 'none',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 404 });
    },
  });

  const health = await adapter.healthCheck();
  assert.equal(health.ok, true);
  assert.match(health.detail || '', /RUKN Demo/);

  const created = await adapter.createOtpPayment({
    amount: 25.5,
    mobile: '+970599123456',
    externalReference: 'INV-100',
    idempotencyKey: 'idem-100',
  });
  assert.equal(created.status, 'otp_sent');
  assert.equal(created.payment_reference, 'PAY-ABC123');

  const createCall = calls.find((c) => c.url === `${LEADERSMS_DEFAULT_BASE_URL}/v1/payments`);
  assert.ok(createCall);
  assert.equal(createCall.headers.Authorization, `Basic ${Buffer.from('api@demo.ps:demo-password').toString('base64')}`);
  assert.equal(createCall.headers['Idempotency-Key'], 'idem-100');
  const expectedCreateSig = signLeaderSmsRequest({
    method: 'POST',
    path: '/v1/payments',
    timestamp: createCall.headers['X-Timestamp'],
    rawBody: createCall.body,
    privateKey: 'demo-hmac-key',
  });
  assert.equal(createCall.headers['X-Signature'], expectedCreateSig);
  assert.equal(JSON.parse(createCall.body).mobile, '0599123456');

  const confirmed = await adapter.confirmOtpPayment('PAY-ABC123', '12345');
  assert.equal(confirmed.status, 'paid');
  assert.equal(confirmed.provider_transaction_id, 'JP-998877');

  const cancelled = await adapter.cancelOtpPayment('PAY-ABC123');
  assert.equal(cancelled.status, 'cancelled');

  // Outgoing payout MUST fail honestly (not supported by LeaderSMS v1.0.0)
  const payout = await adapter.createTransfer({
    quoteId: 'q1',
    idempotencyKey: 'idem_out',
    internalReference: 'INT_1',
    amount: '10',
    currency: 'ILS',
  });
  assert.equal(payout.status, 'failed');
  assert.equal(payout.rawStatus, 'OUTGOING_PAYOUT_NOT_SUPPORTED');
});

test('LeaderSmsPaymentAdapter supports OAUTH2 client_credentials unsigned token fetch', async () => {
  let tokenCalled = false;
  const adapter = new LeaderSmsPaymentAdapter({
    apiUsername: 'api@oauth.ps',
    apiPassword: 'secret',
    apiPrivateKey: 'hmac-key',
    authMode: 'OAUTH2',
    fetchImpl: async (input, init) => {
      const url = String(input);
      const headers = (init?.headers || {}) as Record<string, string>;
      if (url.endsWith('/oauth/token')) {
        tokenCalled = true;
        assert.equal(headers['X-Signature'], undefined);
        return new Response(
          JSON.stringify({ access_token: 'bearer_tok_123', token_type: 'Bearer', expires_in: 3600 }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      assert.equal(headers.Authorization, 'Bearer bearer_tok_123');
      assert.ok(headers['X-Signature']);
      return new Response(
        JSON.stringify({
          client_id: 1,
          client_name: 'OAuth Client',
          payment_api_enabled: true,
          api_requests_per_minute: 60,
          api_user: 'api@oauth.ps',
          auth_mode: 'OAUTH2',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    },
  });

  const info = await adapter.getClientInfo();
  assert.equal(tokenCalled, true);
  assert.equal(info.auth_mode, 'OAUTH2');
});

test('ExternalProviderHub registers LEADERSMS as OTP collection only and respects admin deletion', async () => {
  const hub = createExternalProviderHub({
    storePath: ':memory:',
    secretBackend: createInMemoryVaultBackend(),
  });
  hub.ensureLeaderSmsProviderRegistered();
  const list = hub.listProvidersForAdmin();
  assert.equal(list.length, 1);
  assert.equal(list[0].code, 'LEADERSMS');
  assert.equal(list[0].enabled, false);
  assert.equal(list[0].services.outgoingTransfer, false);
  assert.equal(list[0].services.incomingTransfer, true);
  assert.deepEqual(list[0].supportedCurrencies, ['ILS']);

  hub.deleteProvider({ actorUid: 'admin_1', actorRole: 'SUPER_ADMIN', code: 'LEADERSMS' });
  hub.ensureLeaderSmsProviderRegistered();
  assert.equal(hub.listProvidersForAdmin().length, 0);
});
