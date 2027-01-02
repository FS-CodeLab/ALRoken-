import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MERSAL_DEFAULT_API_ENDPOINT,
  MERSAL_DEFAULT_SUPABASE_URL,
  MersalAdapter,
} from '../src/providers/adapters/MersalAdapter.ts';
import {
  clearUserMersalSession,
  getUserMersalAccessToken,
  getUserMersalSessionStatus,
  setUserMersalSession,
  signInMersalWithPassword,
} from '../server/mersalSessionStore.ts';
import {
  createExternalProviderHub,
  createInMemoryVaultBackend,
} from '../server/externalProviderHub.ts';

test('MersalAdapter refuses non-HTTPS or private URLs and missing credentials', async () => {
  assert.throws(
    () => new MersalAdapter({ baseUrl: 'http://bihcnvhqqtpymhfshdzr.supabase.co' }),
    /HTTPS/
  );
  assert.throws(
    () => new MersalAdapter({ baseUrl: 'https://127.0.0.1:5432' }),
    /داخلية|محلية/
  );

  const noKey = new MersalAdapter({ fetchImpl: fetch });
  const h = await noKey.healthCheck();
  assert.equal(h.ok, false);
  assert.match(h.detail || '', /Publishable/);

  const noJwt = new MersalAdapter({ publishableKey: 'sb_publishable_test_key' });
  const lookup = await noJwt.resolveBeneficiary({ type: 'mobile', value: '0599123456' });
  assert.equal(lookup.verified, false);
  assert.match(lookup.reason || '', /JWT/);
});

test('MersalAdapter executes exact lookup_recipient and wallet.transfer payloads', async () => {
  const calls: Array<{ url: string; headers: Record<string, string>; body?: Record<string, unknown> }> = [];
  const mockFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    const headers = (init?.headers || {}) as Record<string, string>;
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
    calls.push({ url, headers, body });

    if (url.endsWith('/auth/v1/health')) {
      return new Response(JSON.stringify({ version: 'v2' }), {
        status: 200,
        headers: { 'sb-project-ref': 'bihcnvhqqtpymhfshdzr', 'content-type': 'application/json' },
      });
    }
    if (body?.action === 'wallet.lookup_recipient') {
      return new Response(
        JSON.stringify({
          ok: true,
          recipient: {
            user_id: 'usr_mersal_99',
            full_name: 'أحمد خليل',
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    if (body?.action === 'wallet.transfer') {
      return new Response(
        JSON.stringify({
          ok: true,
          transfer_id: 'trs_mrs_555',
          status: 'completed',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    return new Response('{}', { status: 404 });
  };

  const adapter = new MersalAdapter({
    publishableKey: 'sb_publishable_demo',
    accessToken: 'eyJ_demo_jwt',
    fetchImpl: mockFetch,
  });

  const health = await adapter.healthCheck();
  assert.equal(health.ok, true);
  assert.match(health.detail || '', /bihcnvhqqtpymhfshdzr/);

  const verified = await adapter.resolveBeneficiary({ type: 'mobile', value: '+970599112233' });
  assert.equal(verified.verified, true);
  assert.equal(verified.displayName, 'أحمد خليل');
  assert.equal(verified.providerBeneficiaryId, 'usr_mersal_99');

  // Transfer without expected_recipient_id MUST be rejected before HTTP call
  const blocked = await adapter.createTransfer({
    quoteId: 'q1',
    idempotencyKey: 'idem_blocked',
    internalReference: 'INT_B',
    beneficiary: { type: 'mobile', value: '0599112233' },
    amount: '10.00',
    currency: 'ILS',
  });
  assert.equal(blocked.status, 'failed');
  assert.equal(blocked.rawStatus, 'MISSING_EXPECTED_RECIPIENT_ID');

  // Transfer WITH expected_recipient_id sends exact payload
  const sent = await adapter.createTransfer({
    quoteId: 'q2',
    idempotencyKey: 'idem_ok',
    internalReference: 'INT_OK',
    beneficiary: { type: 'mobile', value: '0599112233' },
    expectedRecipientId: 'usr_mersal_99',
    amount: '10',
    currency: 'ILS',
    description: 'تحويل مالي',
  });
  assert.equal(sent.providerReference, 'trs_mrs_555');
  assert.equal(sent.rawStatus, 'COMPLETED');

  const transferCall = calls.find((c) => c.body?.action === 'wallet.transfer');
  assert.ok(transferCall);
  assert.equal(transferCall.url, MERSAL_DEFAULT_API_ENDPOINT);
  assert.equal(transferCall.headers.apikey, 'sb_publishable_demo');
  assert.equal(transferCall.headers.Authorization, 'Bearer eyJ_demo_jwt');
  assert.deepEqual(transferCall.body, {
    action: 'wallet.transfer',
    phone: '0599112233',
    amount: 10,
    note: 'تحويل مالي',
    expected_recipient_id: 'usr_mersal_99',
  });

  // Undocumented status endpoint returns review_required honestly
  const status = await adapter.getTransferStatus('trs_mrs_555');
  assert.equal(status.status, 'review_required');
  assert.equal(status.rawStatus, 'STATUS_ENDPOINT_NOT_DOCUMENTED');
});

test('mersalSessionStore keeps JWT strictly in memory and signs in via HTTPS proxy', async () => {
  const uid = 'rukn_user_test_mrs';
  const signed = await signInMersalWithPassword({
    baseUrl: MERSAL_DEFAULT_SUPABASE_URL,
    publishableKey: 'sb_publishable_demo',
    email: 'driver@mersal.ps',
    password: 'secret-password',
    fetchImpl: async (url, init) => {
      assert.equal(String(url), `${MERSAL_DEFAULT_SUPABASE_URL}/auth/v1/token?grant_type=password`);
      assert.equal(((init?.headers || {}) as Record<string, string>).apikey, 'sb_publishable_demo');
      return new Response(
        JSON.stringify({
          access_token: 'jwt_only_in_ram',
          expires_in: 3600,
          user: { email: 'driver@mersal.ps' },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    },
  });

  setUserMersalSession({
    ruknUserId: uid,
    accessToken: signed.accessToken,
    expiresInSeconds: signed.expiresIn,
    userLabel: signed.userLabel,
  });
  assert.equal(getUserMersalAccessToken(uid), 'jwt_only_in_ram');
  const status = getUserMersalSessionStatus(uid);
  assert.equal(status.connected, true);
  assert.ok(!JSON.stringify(status).includes('jwt_only_in_ram'));

  clearUserMersalSession(uid);
  assert.equal(getUserMersalAccessToken(uid), null);
});

test('ExternalProviderHub registers Mersal cleanly, respects deletion, and blocks mock sandbox transfers on live Mersal', async () => {
  const hub = createExternalProviderHub({
    storePath: ':memory:',
    secretBackend: createInMemoryVaultBackend(),
  });
  assert.equal(hub.listProvidersForAdmin().length, 0);

  hub.ensureMersalProviderRegistered();
  const list = hub.listProvidersForAdmin();
  assert.equal(list.length, 1);
  assert.equal(list[0].code, 'MERSAL');
  assert.equal(list[0].enabled, false);
  assert.equal(list[0].productionUrl, MERSAL_DEFAULT_SUPABASE_URL);
  assert.equal(hub.listAvailableProvidersForCustomer().length, 0);

  await assert.rejects(
    () =>
      hub.runInternalSandboxSimulation({
        actorUid: 'admin_1',
        actorRole: 'INTEGRATIONS_OFFICER',
        providerCode: 'MERSAL',
      }),
    /فحص الاتصال المباشر/
  );

  hub.deleteProvider({ actorUid: 'admin_1', actorRole: 'SUPER_ADMIN', code: 'MERSAL' });
  hub.ensureMersalProviderRegistered();
  assert.equal(hub.listProvidersForAdmin().length, 0);
});
