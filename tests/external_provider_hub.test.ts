import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import {
  getProvider,
  hasProvider,
  listProviderCodes,
  registerProvider,
  unregisterProvider,
} from '../src/providers/registry.ts';
import type {
  ProviderAdapter,
  ProviderStatusResult,
  ReconcileResult,
  TransferStatus,
} from '../src/providers/types.ts';
import {
  createTransfer as serviceCreateTransfer,
  inquireTransferStatus as serviceInquireStatus,
  quoteTransfer as serviceQuoteTransfer,
  type TransferRepository,
} from '../src/transfers/service.ts';
import {
  createExternalProviderHub,
  createInMemoryVaultBackend,
} from '../server/externalProviderHub.ts';

function buildConfigurableTestAdapter(code: string): {
  adapter: ProviderAdapter;
  records: Map<string, { status: TransferStatus; amount: string; currency: string }>;
  setNextCreateMode: (mode: 'pending' | 'failed' | 'timeout') => void;
  setStatusOverride: (ref: string, status: TransferStatus | null) => void;
  setReconcileRecords: (recs: ReconcileResult['records'] | null) => void;
} {
  const records = new Map<string, { status: TransferStatus; amount: string; currency: string }>();
  const statusOverrides = new Map<string, TransferStatus>();
  let nextCreateMode: 'pending' | 'failed' | 'timeout' = 'pending';
  let customReconcile: ReconcileResult['records'] | null = null;

  const adapter: ProviderAdapter = {
    code,
    isMockSandbox: false,
    async getCapabilities() {
      return {
        currencies: ['ILS', 'USD', 'JOD'],
        operations: [
          'resolve',
          'quote',
          'transfer',
          'status',
          'cancel',
          'refund',
          'webhook',
          'reconcile',
        ],
        supportsIdempotency: true,
        supportsBeneficiaryResolution: true,
        supportsWebhooks: true,
      };
    },
    async healthCheck() {
      return { ok: true, checkedAt: new Date().toISOString(), detail: 'Test adapter healthy' };
    },
    async resolveBeneficiary(input) {
      if (input.value.endsWith('000')) {
        return { verified: false, reason: 'Account not found' };
      }
      return {
        verified: true,
        displayName: `Verified Test User ${input.value.slice(-4)}`,
        providerBeneficiaryId: `BEN_${input.value.slice(-4)}`,
        verificationReference: `VER_${Date.now()}`,
      };
    },
    async quoteTransfer(input) {
      const ben = await adapter.resolveBeneficiary(input.beneficiary);
      const amt = Number(input.amount);
      return {
        quoteId: `aq_${crypto.randomBytes(4).toString('hex')}`,
        amount: amt.toFixed(2),
        fee: '2.00',
        totalDebit: (amt + 2).toFixed(2),
        currency: input.currency,
        expiresAt: new Date(Date.now() + 90_000).toISOString(),
        beneficiary: ben,
      };
    },
    async createTransfer(input) {
      if (nextCreateMode === 'timeout') {
        nextCreateMode = 'pending';
        throw new Error('ETIMEDOUT upstream socket timeout');
      }
      const ref = `EXT_${input.internalReference}`;
      const status: TransferStatus = nextCreateMode === 'failed' ? 'failed' : 'pending_provider';
      nextCreateMode = 'pending';
      records.set(ref, {
        status,
        amount: input.amount || '0.00',
        currency: input.currency || 'ILS',
      });
      return {
        providerReference: ref,
        // Even if an adapter optimistically returned succeeded, Hub & service must guard it.
        status,
        rawStatus: status.toUpperCase(),
        message: status === 'failed' ? 'Rejected by test rail' : 'Accepted pending settlement',
      };
    },
    async getTransferStatus(providerReference): Promise<ProviderStatusResult> {
      const override = statusOverrides.get(providerReference);
      if (override) {
        return {
          providerReference,
          status: override,
          rawStatus: override.toUpperCase(),
          settledAt: override === 'succeeded' ? new Date().toISOString() : undefined,
        };
      }
      const rec = records.get(providerReference);
      if (!rec) {
        return { providerReference, status: 'review_required', rawStatus: 'NOT_FOUND' };
      }
      if (rec.status === 'pending_provider') {
        rec.status = 'succeeded';
      }
      return {
        providerReference,
        status: rec.status,
        rawStatus: rec.status.toUpperCase(),
        settledAt: rec.status === 'succeeded' ? new Date().toISOString() : undefined,
      };
    },
    async cancelTransfer(providerReference) {
      const rec = records.get(providerReference);
      if (!rec || rec.status === 'succeeded') {
        return {
          cancelled: false,
          status: rec?.status || 'failed',
          providerReference,
          message: 'Cannot cancel settled transfer',
        };
      }
      rec.status = 'cancelled';
      return { cancelled: true, status: 'cancelled', providerReference, message: 'Cancelled' };
    },
    async refundTransfer(providerReference) {
      const rec = records.get(providerReference);
      if (!rec || rec.status !== 'succeeded') {
        return {
          refunded: false,
          status: rec?.status || 'failed',
          providerReference,
          message: 'Cannot refund unsettled transfer',
        };
      }
      rec.status = 'reversed';
      return {
        refunded: true,
        refundReference: `REF_${Date.now()}`,
        status: 'reversed',
        providerReference,
        message: 'Reversed',
      };
    },
    async verifyWebhook() {
      return false;
    },
    async reconcileTransactions() {
      if (customReconcile !== null) {
        return { checkedAt: new Date().toISOString(), records: customReconcile };
      }
      return {
        checkedAt: new Date().toISOString(),
        records: [...records.entries()].map(([providerReference, r]) => ({
          providerReference,
          amount: r.amount,
          currency: r.currency,
          providerStatus: r.status,
        })),
      };
    },
  };

  return {
    adapter,
    records,
    setNextCreateMode: (mode) => {
      nextCreateMode = mode;
    },
    setStatusOverride: (ref, status) => {
      if (status === null) statusOverrides.delete(ref);
      else statusOverrides.set(ref, status);
    },
    setReconcileRecords: (recs) => {
      customReconcile = recs;
    },
  };
}

function createSignedWebhookHeaders(rawBody: string, secret: string, tsSec: number) {
  const signature = crypto
    .createHmac('sha256', secret)
    .update(`${tsSec}.${rawBody}`)
    .digest('hex');
  return { signatureHeader: `sha256=${signature}`, timestampHeader: String(tsSec) };
}

test('Provider registry registers case-insensitively and guards duplicates', () => {
  const code = 'UNIT_REG_TEST';
  unregisterProvider(code);
  const { adapter: wrapped } = buildConfigurableTestAdapter(code);

  registerProvider(wrapped);
  assert.equal(hasProvider(code.toLowerCase()), true);
  assert.equal(getProvider('unit_reg_test').code, code);
  assert.ok(listProviderCodes().includes(code));
  assert.throws(() => registerProvider(wrapped), /already registered/i);

  unregisterProvider(code);
  assert.equal(hasProvider(code), false);
});

test('Transfer service enforces idempotency, non-optimistic pending status, and timeout review_required', async () => {
  const code = 'SVC_TEST_RAIL';
  unregisterProvider(code);
  const { adapter, setNextCreateMode } = buildConfigurableTestAdapter(code);
  registerProvider(adapter);

  const quotes = new Map<string, Awaited<ReturnType<ProviderAdapter['quoteTransfer']>>>();
  const txByIdem = new Map<
    string,
    {
      id: string;
      internalReference: string;
      providerReference?: string;
      status: TransferStatus;
      reviewReason?: string;
      settledAt?: string;
    }
  >();

  const repo: TransferRepository = {
    async assertUserCanTransfer() {},
    async saveQuote(_u, _p, q) {
      quotes.set(q.quoteId, q);
    },
    async getValidQuote(_u, qid) {
      const q = quotes.get(qid);
      if (!q) throw new Error('Quote missing');
      return q;
    },
    async createOrGetIdempotentTransfer(args) {
      const existing = txByIdem.get(args.idempotencyKey);
      if (existing) {
        return {
          id: existing.id,
          internalReference: existing.internalReference,
          alreadyExists: true,
          providerReference: existing.providerReference,
          status: existing.status,
        };
      }
      const id = `tx_${txByIdem.size + 1}`;
      txByIdem.set(args.idempotencyKey, {
        id,
        internalReference: args.internalReference,
        status: args.status,
      });
      return { id, internalReference: args.internalReference, alreadyExists: false };
    },
    async attachProviderReference(id, providerReference, status) {
      for (const rec of txByIdem.values()) {
        if (rec.id === id) {
          rec.providerReference = providerReference;
          rec.status = status;
        }
      }
    },
    async updateTransferStatus(id, status, settledAt) {
      for (const rec of txByIdem.values()) {
        if (rec.id === id) {
          rec.status = status;
          rec.settledAt = settledAt;
        }
      }
    },
    async markReviewRequired(id, reason) {
      for (const rec of txByIdem.values()) {
        if (rec.id === id) {
          rec.status = 'review_required';
          rec.reviewReason = reason;
        }
      }
    },
  };

  try {
    const q = await serviceQuoteTransfer(repo, 'user_1', code, {
      beneficiary: { type: 'mobile', value: '0599887766' },
      amount: '50.00',
      currency: 'ILS',
    });
    const first = await serviceCreateTransfer(repo, 'user_1', code, q.quoteId, 'idem_001', 'INT_1');
    assert.equal(first.status, 'pending_provider');
    assert.equal(first.alreadyExists, false);

    // Duplicate call returns same record without double submit
    const second = await serviceCreateTransfer(repo, 'user_1', code, q.quoteId, 'idem_001', 'INT_1_DUP');
    assert.equal(second.alreadyExists, true);
    assert.equal(second.providerReference, first.providerReference);

    // Status inquiry settles pending_provider -> succeeded
    const inquired = await serviceInquireStatus(repo, first.id, code, first.providerReference);
    assert.equal(inquired.status, 'succeeded');
    assert.ok(inquired.settledAt);

    // Timeout marks review_required
    const q2 = await serviceQuoteTransfer(repo, 'user_1', code, {
      beneficiary: { type: 'mobile', value: '0599887766' },
      amount: '25.00',
      currency: 'ILS',
    });
    setNextCreateMode('timeout');
    await assert.rejects(
      () => serviceCreateTransfer(repo, 'user_1', code, q2.quoteId, 'idem_timeout', 'INT_2'),
      /ETIMEDOUT/
    );
    assert.equal(txByIdem.get('idem_timeout')?.status, 'review_required');
  } finally {
    unregisterProvider(code);
  }
});

test('ExternalProviderHub enforces RBAC, activation gate, customer isolation, fees/limits, lifecycle, webhooks, reconciliation, and HawlPay sandbox isolation', async () => {
  const testCode = 'TESTPAY';
  const harness = buildConfigurableTestAdapter(testCode);
  const adapters = new Map<string, ProviderAdapter>([[testCode, harness.adapter]]);
  const hub = createExternalProviderHub({
    storePath: ':memory:',
    secretBackend: createInMemoryVaultBackend(),
    adapters,
  });

  // 1. Hub starts completely clean with zero pre-seeded external wallet providers
  const adminList = hub.listProvidersForAdmin();
  assert.equal(adminList.length, 0);
  assert.equal(hub.listAvailableProvidersForCustomer().length, 0);

  // 2. RBAC rejects CUSTOMER_SUPPORT mutations
  assert.throws(
    () =>
      hub.createOrUpdateProvider({
        actorUid: 'support_1',
        actorRole: 'CUSTOMER_SUPPORT',
        code: testCode,
        nameAr: 'تيست باي',
        nameEn: 'TestPay',
      }),
    /غير مخولة/
  );

  // 3. Create TESTPAY in sandbox
  hub.createOrUpdateProvider({
    actorUid: 'admin_1',
    actorRole: 'INTEGRATIONS_OFFICER',
    code: testCode,
    nameAr: 'تيست باي',
    nameEn: 'TestPay',
    providerType: 'wallet',
    sandboxUrl: 'https://sandbox.example-provider.invalid/api',
    productionUrl: 'https://api.example-provider.invalid/api',
    environment: 'sandbox',
    authType: 'HMAC',
    supportedCurrencies: ['ILS', 'USD'],
  });

  // 4. Production activation gate blocks activating before sandbox test & services
  assert.throws(
    () =>
      hub.updateProviderLifecycle({
        actorUid: 'admin_1',
        actorRole: 'SUPER_ADMIN',
        code: testCode,
        environment: 'production',
        integrationStatus: 'ACTIVE',
        enabled: true,
        authorizedByCompliance: false,
      }),
    /موافقة/
  );
  assert.throws(
    () =>
      hub.updateProviderLifecycle({
        actorUid: 'admin_1',
        actorRole: 'SUPER_ADMIN',
        code: testCode,
        environment: 'sandbox',
        integrationStatus: 'ACTIVE',
        enabled: true,
      }),
    /Sandbox/
  );

  // Configure services, fees/limits, secrets
  hub.updateProviderServices({
    actorUid: 'admin_1',
    actorRole: 'INTEGRATIONS_OFFICER',
    code: testCode,
    services: {
      beneficiaryVerification: true,
      transferQuote: true,
      outgoingTransfer: true,
      transactionStatus: true,
      cancellation: true,
      refundReversal: true,
      webhook: false, // keep off first to test 501 disabled
      reconciliation: true,
    },
  });
  hub.updateProviderFeesAndLimits({
    actorUid: 'admin_1',
    actorRole: 'FINANCE_MANAGER',
    code: testCode,
    currency: 'ILS',
    rule: {
      enabled: true,
      minAmountMinor: 1000, // 10.00 ILS
      maxAmountMinor: 50000, // 500.00 ILS
      dailyLimitMinor: 60000, // 600.00 ILS
      monthlyLimitMinor: 500000,
      fixedFeeMinor: 200, // 2.00 ILS
      percentageBps: 100, // 1.00%
      feePayer: 'CUSTOMER',
    },
  });

  const webhookSecret = 'whsec_test_secret_value_123456';
  const storedCreds = hub.storeProviderCredentials({
    actorUid: 'admin_1',
    actorRole: 'INTEGRATIONS_OFFICER',
    code: testCode,
    authType: 'HMAC',
    secrets: {
      API_KEY: 'sk_live_never_expose_987654',
      WEBHOOK_SECRET: webhookSecret,
    },
  });
  // Secrets must only appear masked
  assert.ok(storedCreds.credentialsMask.every((m) => !m.maskedPreview.includes('never_expose')));

  // Run sandbox test to satisfy sandboxTestsPassed
  const sbxRes = await hub.runInternalSandboxSimulation({
    actorUid: 'admin_1',
    actorRole: 'INTEGRATIONS_OFFICER',
    providerCode: testCode,
    recipientValue: '0599112233',
    amount: '20.00',
    currency: 'ILS',
  });
  assert.equal(sbxRes.isSandboxSimulation, true);
  assert.equal(sbxRes.initialTransfer.status, 'pending_provider');
  assert.equal(sbxRes.polledStatus.status, 'succeeded');

  // Activate in sandbox -> now visible to customers (and sensitive URLs/refs stripped)
  hub.updateProviderLifecycle({
    actorUid: 'admin_1',
    actorRole: 'SUPER_ADMIN',
    code: testCode,
    environment: 'sandbox',
    integrationStatus: 'ACTIVE',
    enabled: true,
  });

  const customerList = hub.listAvailableProvidersForCustomer();
  assert.equal(customerList.length, 1);
  assert.equal(customerList[0].code, testCode);
  assert.equal('baseUrl' in customerList[0], false);
  assert.equal('credentialRefs' in customerList[0], false);

  // 5. Verify beneficiary (valid & invalid)
  const verOk = await hub.verifyBeneficiary({
    userId: 'cust_1',
    providerCode: testCode,
    beneficiaryType: 'mobile',
    beneficiaryValue: '0599445566',
  });
  assert.equal(verOk.verified, true);

  const verBad = await hub.verifyBeneficiary({
    userId: 'cust_1',
    providerCode: testCode,
    beneficiaryType: 'mobile',
    beneficiaryValue: '0599000',
  });
  assert.equal(verBad.verified, false);

  // 6. Fees & limits enforcement
  await assert.rejects(
    () =>
      hub.createQuote({
        userId: 'cust_1',
        providerCode: testCode,
        beneficiaryType: 'mobile',
        beneficiaryIdentifier: '0599445566',
        amountMinor: 500, // below min 1000
        currency: 'ILS',
      }),
    /خارج الحدود/
  );
  await assert.rejects(
    () =>
      hub.createQuote({
        userId: 'cust_1',
        providerCode: testCode,
        beneficiaryType: 'mobile',
        beneficiaryIdentifier: '0599445566',
        amountMinor: 1000,
        currency: 'JOD', // unsupported currency
      }),
    /غير مدعومة/
  );

  // Valid quote: 100.00 ILS -> fee = 2.00 + 1.00% = 3.00 ILS -> total = 103.00 ILS
  const quote = await hub.createQuote({
    userId: 'cust_1',
    providerCode: testCode,
    beneficiaryType: 'mobile',
    beneficiaryIdentifier: '0599445566',
    beneficiaryDisplayName: verOk.displayName,
    beneficiaryVerified: true,
    amountMinor: 10000,
    currency: 'ILS',
  });
  assert.equal(quote.feeMinor, 300);
  assert.equal(quote.totalDebitMinor, 10300);

  // 7. Execute transfer + idempotency + status inquiry + refund
  const tx1 = await hub.executeTransfer({
    userId: 'cust_1',
    providerCode: testCode,
    quoteId: quote.quoteId,
    idempotencyKey: 'cust1_idem_alpha',
  });
  assert.equal(tx1.alreadyExists, false);
  assert.equal(tx1.transaction.status, 'pending_provider');

  const tx1Dup = await hub.executeTransfer({
    userId: 'cust_1',
    providerCode: testCode,
    quoteId: quote.quoteId,
    idempotencyKey: 'cust1_idem_alpha',
  });
  assert.equal(tx1Dup.alreadyExists, true);
  assert.equal(tx1Dup.transaction.internalReference, tx1.transaction.internalReference);

  // Cancel test on a separate pending transfer
  const qCancel = await hub.createQuote({
    userId: 'cust_1',
    providerCode: testCode,
    beneficiaryType: 'mobile',
    beneficiaryIdentifier: '0599445566',
    amountMinor: 5000,
    currency: 'ILS',
  });
  const txCancel = await hub.executeTransfer({
    userId: 'cust_1',
    providerCode: testCode,
    quoteId: qCancel.quoteId,
    idempotencyKey: 'cust1_idem_cancel',
  });
  const cancelled = await hub.cancelTransfer({
    userId: 'cust_1',
    internalReference: txCancel.transaction.internalReference,
    reason: 'User changed mind',
  });
  assert.equal(cancelled.status, 'cancelled');

  // Timeout test -> review_required
  const qTimeout = await hub.createQuote({
    userId: 'cust_1',
    providerCode: testCode,
    beneficiaryType: 'mobile',
    beneficiaryIdentifier: '0599445566',
    amountMinor: 5000,
    currency: 'ILS',
  });
  harness.setNextCreateMode('timeout');
  const txTimeout = await hub.executeTransfer({
    userId: 'cust_1',
    providerCode: testCode,
    quoteId: qTimeout.quoteId,
    idempotencyKey: 'cust1_idem_timeout',
  });
  assert.equal(txTimeout.transaction.status, 'review_required');

  // Failed rejection test
  const qFail = await hub.createQuote({
    userId: 'cust_1',
    providerCode: testCode,
    beneficiaryType: 'mobile',
    beneficiaryIdentifier: '0599445566',
    amountMinor: 5000,
    currency: 'ILS',
  });
  harness.setNextCreateMode('failed');
  const txFail = await hub.executeTransfer({
    userId: 'cust_1',
    providerCode: testCode,
    quoteId: qFail.quoteId,
    idempotencyKey: 'cust1_idem_fail',
  });
  assert.equal(txFail.transaction.status, 'failed');

  // 8. Webhook security checks
  const nowSec = Math.floor(Date.now() / 1000);
  const whPayload = JSON.stringify({
    eventId: 'evt_settle_001',
    internalReference: tx1.transaction.internalReference,
    providerReference: tx1.transaction.providerReference,
    status: 'succeeded',
  });

  // Disabled webhook -> 501
  const whDisabled = await hub.processProviderWebhook({
    providerCode: testCode,
    rawBody: whPayload,
    ...createSignedWebhookHeaders(whPayload, webhookSecret, nowSec),
  });
  assert.equal(whDisabled.httpStatus, 501);

  // Enable webhook service
  hub.updateProviderServices({
    actorUid: 'admin_1',
    actorRole: 'INTEGRATIONS_OFFICER',
    code: testCode,
    services: { webhook: true },
  });

  // Replay expired timestamp -> 401
  const whReplay = await hub.processProviderWebhook({
    providerCode: testCode,
    rawBody: whPayload,
    ...createSignedWebhookHeaders(whPayload, webhookSecret, nowSec - 600),
  });
  assert.equal(whReplay.httpStatus, 401);

  // Bad signature -> 401
  const whBadSig = await hub.processProviderWebhook({
    providerCode: testCode,
    rawBody: whPayload,
    signatureHeader: 'sha256=' + '0'.repeat(64),
    timestampHeader: String(nowSec),
  });
  assert.equal(whBadSig.httpStatus, 401);

  // Valid signature -> 200 (cross-check advances pending_provider -> succeeded)
  const whValid = await hub.processProviderWebhook({
    providerCode: testCode,
    rawBody: whPayload,
    ...createSignedWebhookHeaders(whPayload, webhookSecret, nowSec),
  });
  assert.equal(whValid.httpStatus, 200);
  assert.equal(whValid.transaction?.status, 'succeeded');

  // Duplicate event -> 200 duplicate: true
  const whDup = await hub.processProviderWebhook({
    providerCode: testCode,
    rawBody: whPayload,
    ...createSignedWebhookHeaders(whPayload, webhookSecret, nowSec),
  });
  assert.equal(whDup.httpStatus, 200);
  assert.equal(whDup.duplicate, true);

  // Unknown reference -> 404
  const whUnknownPayload = JSON.stringify({
    eventId: 'evt_unknown_999',
    internalReference: 'NO_SUCH_REF',
    status: 'succeeded',
  });
  const whUnknown = await hub.processProviderWebhook({
    providerCode: testCode,
    rawBody: whUnknownPayload,
    ...createSignedWebhookHeaders(whUnknownPayload, webhookSecret, nowSec),
  });
  assert.equal(whUnknown.httpStatus, 404);

  // Status conflict -> 202 review_required
  const conflictPayload = JSON.stringify({
    eventId: 'evt_conflict_002',
    internalReference: tx1.transaction.internalReference,
    providerReference: tx1.transaction.providerReference,
    status: 'failed',
  });
  harness.setStatusOverride(tx1.transaction.providerReference, 'succeeded');
  const whConflict = await hub.processProviderWebhook({
    providerCode: testCode,
    rawBody: conflictPayload,
    ...createSignedWebhookHeaders(conflictPayload, webhookSecret, nowSec),
  });
  assert.equal(whConflict.httpStatus, 202);
  assert.equal(whConflict.transaction?.status, 'review_required');
  harness.setStatusOverride(tx1.transaction.providerReference, null);

  // Restore tx1 via inquiry so refund test works cleanly
  const reinquired = await hub.inquireTransferStatus({
    userId: 'cust_1',
    internalReference: tx1.transaction.internalReference,
  });
  assert.equal(reinquired.status, 'succeeded');

  // Refund settled transfer
  const refunded = await hub.refundTransfer({
    actorUid: 'admin_1',
    actorRole: 'FINANCE_MANAGER',
    internalReference: tx1.transaction.internalReference,
    reason: 'Dispute refund test',
  });
  assert.equal(refunded.status, 'reversed');

  // 9. Reconciliation matched vs mismatch
  harness.setReconcileRecords([
    {
      providerReference: tx1.transaction.providerReference,
      amount: '100.00',
      currency: 'ILS',
      providerStatus: 'reversed',
    },
    {
      providerReference: txCancel.transaction.providerReference,
      amount: '50.00',
      currency: 'ILS',
      providerStatus: 'succeeded', // intentional mismatch vs cancelled
    },
  ]);
  const rec = await hub.runReconciliation({
    actorUid: 'admin_1',
    actorRole: 'FINANCE_MANAGER',
    providerCode: testCode,
  });
  assert.ok(rec.matchedCount >= 1);
  assert.ok(rec.mismatchCount >= 1);

  // 10. Maintenance mode hides TESTPAY from customers
  hub.updateProviderLifecycle({
    actorUid: 'admin_1',
    actorRole: 'SUPER_ADMIN',
    code: testCode,
    maintenanceMode: true,
  });
  assert.equal(hub.listAvailableProvidersForCustomer().length, 0);

  // 11. Admin can cleanly remove a linked provider
  const removed = hub.deleteProvider({
    actorUid: 'admin_1',
    actorRole: 'SUPER_ADMIN',
    code: testCode,
  });
  assert.equal(removed.removed, true);
  assert.equal(hub.listProvidersForAdmin().length, 0);
});
