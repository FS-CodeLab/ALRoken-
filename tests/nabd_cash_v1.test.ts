import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { assertSafeProviderUrl, NabdCashEngine } from '../server/nabdCashEngine.ts';

test('Migration 011 defines all 37 tables, enables RLS, and has zero destructive SQL', () => {
  const sqlPath = path.resolve(process.cwd(), 'supabase/migrations/011_nabd_cash_v1_schema.sql');
  const sql = fs.readFileSync(sqlPath, 'utf8');
  const createTableMatches = sql.match(/CREATE TABLE IF NOT EXISTS\s+/gi) || [];
  assert.ok(createTableMatches.length >= 37, `Expected >=37 tables, found ${createTableMatches.length}`);
  const rlsMatches = sql.match(/ENABLE ROW LEVEL SECURITY/gi) || [];
  assert.ok(rlsMatches.length >= 37, `Expected RLS enabled on all 37 tables, found ${rlsMatches.length}`);
  assert.doesNotMatch(sql, /\bDROP\s+TABLE\b/i);
  assert.doesNotMatch(sql, /\bTRUNCATE\s+TABLE\b/i);
  assert.match(sql, /nabd_reserve_order_funds/i);
  assert.match(sql, /legacy_jawwal_pay/i);
  assert.match(sql, /legacy_palpay/i);
});

test('SSRF guard blocks HTTP, localhost, private RFC1918 IPs, and cloud metadata endpoints', () => {
  assert.throws(() => assertSafeProviderUrl('http://api.example.com'));
  assert.throws(() => assertSafeProviderUrl('https://localhost:8080'));
  assert.throws(() => assertSafeProviderUrl('https://127.0.0.1/health'));
  assert.throws(() => assertSafeProviderUrl('https://169.254.169.254/latest/meta-data/'));
  assert.throws(() => assertSafeProviderUrl('https://10.0.0.1/internal'));
  assert.throws(() => assertSafeProviderUrl('https://192.168.1.50/api'));
  const ok = assertSafeProviderUrl('https://api.verified-partner.example/v1/status');
  assert.equal(ok.protocol, 'https:');
});

test('Legacy Jawwal Pay and PalPay are INCOMPLETE/disabled and never purchasable', () => {
  const engine = new NabdCashEngine({ statePath: ':memory:' });
  const dash = engine.getAdminDashboard();
  const jp = dash.paymentGateways.find((g) => g.code === 'jawwal_pay');
  const pp = dash.paymentGateways.find((g) => g.code === 'palpay');
  assert.ok(jp && jp.isEnabled === false && jp.readinessStatus === 'INCOMPLETE');
  assert.ok(pp && pp.isEnabled === false && pp.readinessStatus === 'INCOMPLETE');

  const providers = engine.listProvidersForAdmin();
  for (const code of ['legacy_jawwal_pay', 'legacy_palpay']) {
    const prov = providers.find((p) => p.code === code);
    assert.ok(prov);
    assert.equal(prov.status, 'INCOMPLETE');
    assert.throws(() => engine.toggleProviderStatus(prov.id, 'ACTIVE', 'adm_1', 'SUPER_ADMIN'));
  }
});

test('Citizen catalog and orders strictly strip provider names, URLs, credentials, costs, and margins', async () => {
  const engine = new NabdCashEngine({ statePath: ':memory:' });
  const prov = engine.upsertProvider(
    {
      internalName: 'SECRET_UPSTREAM_VENDOR_99',
      code: 'secret_vendor_99',
      serviceType: 'GAMING',
      baseUrl: 'https://api.secret-upstream.example/v2',
      authType: 'API_KEY',
      mode: 'SANDBOX',
      credentials: { apiKey: 'sk_live_SUPER_SECRET_KEY_123456' },
      profitMarginBps: 450,
    },
    'adm_1',
    'SUPER_ADMIN'
  );

  // Admin view never returns raw secret
  const adminJson = JSON.stringify(engine.listProvidersForAdmin());
  assert.equal(adminJson.includes('sk_live_SUPER_SECRET_KEY_123456'), false);
  assert.equal(adminJson.includes('credentialsEncrypted'), false);

  // Cannot activate before successful connection test
  assert.throws(() => engine.toggleProviderStatus(prov.id, 'ACTIVE', 'adm_1', 'SUPER_ADMIN'));

  // Run mocked successful probe
  const probe = await engine.testProviderConnection(
    prov.id,
    'adm_1',
    'SUPER_ADMIN',
    async () => new Response(JSON.stringify({ ok: true }), { status: 200 })
  );
  assert.equal(probe.ok, true);
  assert.equal(probe.status, 'CONNECTED');

  // Link to PUBG service and activate
  const svc = engine.upsertService(
    {
      id: 'svc_pubg',
      nameAr: 'PUBG Mobile',
      categorySlug: 'gaming',
      isActive: true,
      isVisibleToCitizen: true,
      packages: [
        {
          id: 'pkg_pubg_60',
          nameAr: '60 UC',
          nameEn: '60 UC',
          descriptionAr: '',
          billingType: 'FIXED',
          priceMinor: 100,
          currency: 'USD',
          isActive: true,
          resellerRightsVerified: true,
        },
      ],
      providerLinks: [
        {
          providerId: prov.id,
          externalServiceCode: 'PUBG_60_UC',
          isPrimary: true,
          priority: 1,
          isActive: true,
          costMinor: 82,
        },
      ],
    },
    'adm_1',
    'SUPER_ADMIN'
  );
  assert.equal(svc.readinessStatus, 'READY');

  // Verify citizen catalog contains ZERO provider details
  const catalogJson = JSON.stringify(engine.getCitizenCatalog());
  for (const forbidden of [
    'SECRET_UPSTREAM_VENDOR_99',
    'secret_vendor_99',
    'secret-upstream.example',
    'sk_live_SUPER_SECRET_KEY_123456',
    'PUBG_60_UC',
    'costMinor',
    'profitMarginBps',
    'providerLinks',
    'assignedProviderId',
  ]) {
    assert.equal(catalogJson.includes(forbidden), false, `Forbidden leak found in citizen catalog: ${forbidden}`);
  }

  // Credit citizen wallet & execute atomic order
  engine.creditWalletAtomic({
    userId: 'user_1',
    amountMinor: 500,
    currency: 'USD',
    source: 'TEST_CREDIT',
    idempotencyKey: 'dep-1',
    descriptionAr: 'تغذية اختبارية',
    actorId: 'adm_1',
    actorRole: 'SUPER_ADMIN',
  });

  const orderRes = await engine.createAndExecuteOrder(
    {
      userId: 'user_1',
      serviceId: 'svc_pubg',
      packageId: 'pkg_pubg_60',
      targetIdentifier: '5123456789',
      idempotencyKey: 'ord-key-1',
    },
    async () => ({ ok: true, note: 'upstream_ref_XYZ' })
  );
  assert.equal(orderRes.duplicate, false);
  assert.equal(orderRes.order.status, 'SUCCESS');
  assert.equal(orderRes.order.publicMessageAr, 'تم تنفيذ طلبك بنجاح عبر نبض كاش.');
  assert.equal(engine.getOrCreateWallet('user_1', 'USD').availableMinor, 400);

  const orderJson = JSON.stringify(orderRes.order);
  assert.equal(orderJson.includes('SECRET_UPSTREAM_VENDOR_99'), false);
  assert.equal(orderJson.includes('assignedProviderId'), false);
  assert.equal(orderJson.includes('upstream_ref_XYZ'), false);

  // Duplicate idempotency key does NOT double-charge
  const dupRes = await engine.createAndExecuteOrder({
    userId: 'user_1',
    serviceId: 'svc_pubg',
    packageId: 'pkg_pubg_60',
    targetIdentifier: '5123456789',
    idempotencyKey: 'ord-key-1',
  });
  assert.equal(dupRes.duplicate, true);
  assert.equal(engine.getOrCreateWallet('user_1', 'USD').availableMinor, 400);

  // Failed order auto-refunds wallet completely
  const failRes = await engine.createAndExecuteOrder(
    {
      userId: 'user_1',
      serviceId: 'svc_pubg',
      packageId: 'pkg_pubg_60',
      targetIdentifier: '5123456789',
      idempotencyKey: 'ord-key-fail',
    },
    async () => ({ ok: false, note: 'provider_timeout' })
  );
  assert.equal(failRes.order.status, 'REFUNDED');
  assert.equal(engine.getOrCreateWallet('user_1', 'USD').availableMinor, 400);
  assert.equal(engine.getOrCreateWallet('user_1', 'USD').reservedMinor, 0);

  // Insufficient balance rejected
  await assert.rejects(() =>
    engine.createAndExecuteOrder({
      userId: 'poor_user',
      serviceId: 'svc_pubg',
      packageId: 'pkg_pubg_60',
      targetIdentifier: '5123456789',
      idempotencyKey: 'ord-poor',
    })
  );
});

test('Merchant API Gateway enforces once-only secret, strict HMAC-SHA256, and merchant isolation', () => {
  const engine = new NabdCashEngine({ statePath: ':memory:' });
  const m1 = engine.createMerchant({ businessName: 'Store Alpha', ownerEmail: 'a@example.com' }, 'adm_1', 'SUPER_ADMIN');
  const m2 = engine.createMerchant({ businessName: 'Store Beta', ownerEmail: 'b@example.com' }, 'adm_1', 'SUPER_ADMIN');

  const key1 = engine.issueMerchantApiKey(m1.id, 'adm_1', 'SUPER_ADMIN');
  assert.ok(key1.keyId.startsWith('nk_live_'));
  assert.ok(key1.secretOnce.startsWith('ns_'));

  // Admin list NEVER exposes secretHash or secretEncrypted
  const adminMerchantsJson = JSON.stringify(engine.listMerchantsForAdmin());
  assert.equal(adminMerchantsJson.includes(key1.secretOnce), false);
  assert.equal(adminMerchantsJson.includes('secretHash'), false);
  assert.equal(adminMerchantsJson.includes('secretEncrypted'), false);

  const ts = String(Math.floor(Date.now() / 1000));
  const rawBody = JSON.stringify({ amountMinor: 1200, currency: 'USD', customerRef: 'INV-1' });
  const validSig = crypto.createHmac('sha256', key1.secretOnce).update(`${ts}.${rawBody}`).digest('hex');

  // Valid HMAC passes
  const verified = engine.verifyMerchantRequest(key1.keyId, ts, validSig, rawBody);
  assert.equal(verified.id, m1.id);

  // Random 64-char hex MUST fail (no permissive fallback!)
  const fakeSig = 'a'.repeat(64);
  assert.throws(() => engine.verifyMerchantRequest(key1.keyId, ts, fakeSig, rawBody));

  // Expired timestamp MUST fail
  const expiredTs = String(Math.floor(Date.now() / 1000) - 600);
  const expiredSig = crypto.createHmac('sha256', key1.secretOnce).update(`${expiredTs}.${rawBody}`).digest('hex');
  assert.throws(() => engine.verifyMerchantRequest(key1.keyId, expiredTs, expiredSig, rawBody));

  // Tampered body MUST fail
  assert.throws(() => engine.verifyMerchantRequest(key1.keyId, ts, validSig, '{"amountMinor":999999}'));

  // Merchant isolation on payment lookups
  const pay = engine.createMerchantPayment(m1, 1200, 'USD', 'idem-1', 'INV-1');
  assert.ok(engine.getMerchantPaymentByRef(m1.id, pay.referenceNo));
  assert.equal(engine.getMerchantPaymentByRef(m2.id, pay.referenceNo), null);

  // Revoked key MUST fail immediately
  engine.revokeMerchantApiKey(m1.id, key1.keyId, 'adm_1', 'SUPER_ADMIN');
  assert.throws(() => engine.verifyMerchantRequest(key1.keyId, ts, validSig, rawBody));
});
