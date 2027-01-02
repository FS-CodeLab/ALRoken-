import express, { type Request, type RequestHandler, type Response } from 'express';
import type { AdminRole, Currency } from '../src/lib/ledgerEngine.ts';
import { toMinorUnits } from '../src/lib/ledgerEngine.ts';
import {
  defaultExternalProviderHub,
  type ProviderAuthType,
  type ProviderEnv,
  type ProviderType,
  type ServiceAvailability,
} from './externalProviderHub.ts';
import type { SecretFieldKey } from './providersDirectory.ts';
import {
  clearUserMersalSession,
  getUserMersalSessionStatus,
  setUserMersalSession,
  signInMersalWithPassword,
} from './mersalSessionStore.ts';
import { verifyLeaderSmsWebhookSignature } from './leaderSmsPaymentAdapter.ts';

interface AuthReq extends Request {
  authUser?: {
    uid: string;
    email?: string;
    name?: string;
    idToken?: string;
  };
}

export function createExternalHubRouter(deps: {
  requireAuth: RequestHandler;
  requireAdmin: RequestHandler;
  resolveAdminRole: (user: { uid: string; email: string; idToken: string }) => Promise<AdminRole | null>;
}) {
  const router = express.Router();
  const hub = defaultExternalProviderHub;

  async function getCallerRole(req: AuthReq): Promise<AdminRole> {
    const u = req.authUser;
    if (!u || !u.email || !u.idToken) return 'STAFF';
    const r = await deps.resolveAdminRole({ uid: u.uid, email: u.email, idToken: u.idToken });
    return r || 'STAFF';
  }

  // ---------------------------------------------------------------------------
  // CUSTOMER ROUTES — External Wallet Transfers (Active & Enabled Providers ONLY)
  // ---------------------------------------------------------------------------
  router.get('/v1/external-providers/available', deps.requireAuth, (_req, res) => {
    const providers = hub.listAvailableProvidersForCustomer();
    return res.json({ ok: true, count: providers.length, providers });
  });

  router.post('/v1/external-providers/:code/verify-beneficiary', deps.requireAuth, async (req: AuthReq, res) => {
    try {
      const result = await hub.verifyBeneficiary({
        userId: req.authUser!.uid,
        providerCode: req.params.code,
        beneficiaryType: req.body?.beneficiaryType || 'mobile',
        beneficiaryValue: String(req.body?.beneficiaryIdentifier || req.body?.value || ''),
      });
      return res.json({ ok: true, ...result });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر التحقق من المستفيد',
      });
    }
  });

  // Mersal User Session (JWT held strictly in server memory; never returned or saved to localStorage)
  router.get('/v1/external-providers/MERSAL/session', deps.requireAuth, (req: AuthReq, res) => {
    const cfg = hub.getMersalConnectionConfig(req.authUser!.uid);
    const session = getUserMersalSessionStatus(req.authUser!.uid);
    return res.json({
      ok: true,
      hasPublishableKey: cfg.hasPublishableKey,
      hasServerAccessToken: cfg.hasServerAccessToken,
      connected: session.connected || cfg.hasServerAccessToken,
      userSessionConnected: session.connected,
      userMasked: session.userMasked,
      expiresAtIso: session.expiresAtIso,
    });
  });

  router.post('/v1/external-providers/MERSAL/session', deps.requireAuth, async (req: AuthReq, res) => {
    try {
      const cfg = hub.getMersalConnectionConfig(req.authUser!.uid);
      const signed = await signInMersalWithPassword({
        baseUrl: cfg.baseUrl,
        publishableKey: cfg.publishableKey,
        email: req.body?.email ? String(req.body.email) : undefined,
        phone: req.body?.phone ? String(req.body.phone) : undefined,
        password: String(req.body?.password || ''),
      });
      const saved = setUserMersalSession({
        ruknUserId: req.authUser!.uid,
        accessToken: signed.accessToken,
        expiresInSeconds: signed.expiresIn,
        userLabel: signed.userLabel,
      });
      return res.json({
        ok: true,
        connected: true,
        userSessionConnected: true,
        userMasked: saved.userMasked,
        expiresAtIso: saved.expiresAtIso,
      });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر تسجيل الدخول إلى جلسة مِرسال',
      });
    }
  });

  router.delete('/v1/external-providers/MERSAL/session', deps.requireAuth, (req: AuthReq, res) => {
    clearUserMersalSession(req.authUser!.uid);
    return res.json({ ok: true, connected: false, userSessionConnected: false });
  });

  router.post('/v1/external-providers/:code/quote', deps.requireAuth, async (req: AuthReq, res) => {
    try {
      const currency = String(req.body?.currency || 'ILS').toUpperCase() as Currency;
      const amountMinor =
        typeof req.body?.amountMinor === 'number' && Number.isInteger(req.body.amountMinor)
          ? req.body.amountMinor
          : toMinorUnits(req.body?.amount ?? 0, currency);
      const quote = await hub.createQuote({
        userId: req.authUser!.uid,
        providerCode: req.params.code,
        beneficiaryType: req.body?.beneficiaryType || 'mobile',
        beneficiaryIdentifier: String(req.body?.beneficiaryIdentifier || ''),
        beneficiaryProviderId: req.body?.beneficiaryProviderId
          ? String(req.body.beneficiaryProviderId)
          : undefined,
        beneficiaryDisplayName: req.body?.beneficiaryDisplayName
          ? String(req.body.beneficiaryDisplayName)
          : undefined,
        beneficiaryVerified: Boolean(req.body?.beneficiaryVerified),
        amountMinor,
        currency,
      });
      return res.json({ ok: true, quote });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر حساب عرض الرسوم والحدود',
      });
    }
  });

  router.post('/v1/external-providers/:code/transfers', deps.requireAuth, async (req: AuthReq, res) => {
    try {
      const idempotencyKey =
        String(req.headers['idempotency-key'] || req.body?.idempotencyKey || '').trim();
      const result = await hub.executeTransfer({
        userId: req.authUser!.uid,
        providerCode: req.params.code,
        quoteId: String(req.body?.quoteId || ''),
        idempotencyKey,
        ledgerTxId: req.body?.ledgerTxId ? String(req.body.ledgerTxId) : undefined,
        description: req.body?.description ? String(req.body.description) : undefined,
      });
      return res.status(result.alreadyExists ? 200 : 201).json({
        ok: result.transaction.status !== 'failed',
        ...result,
      });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر تنفيذ طلب التحويل الخارجي',
      });
    }
  });

  router.get('/v1/external-providers/transfers', deps.requireAuth, (req: AuthReq, res) => {
    return res.json({
      ok: true,
      transactions: hub.listUserTransactions(req.authUser!.uid),
    });
  });

  router.get(
    '/v1/external-providers/transfers/:internalReference/status',
    deps.requireAuth,
    async (req: AuthReq, res) => {
      try {
        const tx = await hub.inquireTransferStatus({
          userId: req.authUser!.uid,
          isAdmin: false,
          internalReference: req.params.internalReference,
        });
        return res.json({ ok: true, transaction: tx });
      } catch (err) {
        return res.status(400).json({
          ok: false,
          error: err instanceof Error ? err.message : 'تعذر الاستعلام عن حالة العملية',
        });
      }
    }
  );

  router.post(
    '/v1/external-providers/transfers/:internalReference/cancel',
    deps.requireAuth,
    async (req: AuthReq, res) => {
      try {
        const tx = await hub.cancelTransfer({
          userId: req.authUser!.uid,
          isAdmin: false,
          internalReference: req.params.internalReference,
          reason: req.body?.reason ? String(req.body.reason) : undefined,
        });
        return res.json({ ok: true, transaction: tx });
      } catch (err) {
        return res.status(400).json({
          ok: false,
          error: err instanceof Error ? err.message : 'تعذر إلغاء التحويل',
        });
      }
    }
  );

  // ---------------------------------------------------------------------------
  // LEADERSMS CLIENT PAYMENT API v1.0.0 — OTP Collection Lifecycle (ILS only)
  // ---------------------------------------------------------------------------
  async function assertLeaderSmsCallable(req: AuthReq): Promise<boolean> {
    const prov = hub.listProvidersForAdmin().find((p) => p.code === 'LEADERSMS');
    if (prov && prov.enabled && prov.integrationStatus === 'ACTIVE' && !prov.maintenanceMode) {
      return true;
    }
    const role = await getCallerRole(req);
    return role === 'SUPER_ADMIN' || role === 'INTEGRATIONS_OFFICER' || role === 'FINANCE_MANAGER';
  }

  router.get('/admin/external-providers/LEADERSMS/client-info', deps.requireAdmin, async (_req, res) => {
    try {
      const adapter = hub.createLeaderSmsAdapter();
      const [client, accounts] = await Promise.all([
        adapter.getClientInfo(),
        adapter.listGatewayAccounts().catch(() => []),
      ]);
      return res.json({ ok: true, client, accounts });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر قراءة بيانات حساب LeaderSMS',
      });
    }
  });

  router.post('/v1/external-providers/LEADERSMS/payments', deps.requireAuth, async (req: AuthReq, res) => {
    try {
      if (!(await assertLeaderSmsCallable(req))) {
        return res.status(403).json({
          ok: false,
          error: 'بوابة LeaderSMS غير مفعّلة للعملاء حالياً — يتطلب التفعيل من لوحة الإدارة.',
        });
      }
      const adapter = hub.createLeaderSmsAdapter();
      const amount = Number(req.body?.amount);
      const mobile = String(req.body?.mobile || '');
      const externalReference =
        String(req.body?.externalReference || '').trim() ||
        `RKN-LS-${Date.now().toString(36).toUpperCase()}`;
      const idempotencyKey =
        String(req.headers['idempotency-key'] || req.body?.idempotencyKey || externalReference).trim();
      const payment = await adapter.createOtpPayment({
        amount,
        mobile,
        externalReference,
        description: req.body?.description ? String(req.body.description) : undefined,
        idempotencyKey,
        paymentGatewayUsername: req.body?.paymentGatewayUsername
          ? String(req.body.paymentGatewayUsername)
          : undefined,
      });
      return res.status(payment.existing ? 200 : 201).json({ ok: true, payment });
    } catch (err) {
      const e = err as Error & { status?: number; vendorResponse?: unknown };
      return res.status(e.status && e.status >= 400 && e.status < 600 ? e.status : 400).json({
        ok: false,
        error: e.message || 'تعذر إنشاء طلب الدفع OTP لدى LeaderSMS',
        vendorResponse: e.vendorResponse,
      });
    }
  });

  router.post(
    '/v1/external-providers/LEADERSMS/payments/:ref/confirm',
    deps.requireAuth,
    async (req: AuthReq, res) => {
      try {
        const adapter = hub.createLeaderSmsAdapter();
        const payment = await adapter.confirmOtpPayment(
          req.params.ref,
          String(req.body?.otp || '')
        );
        return res.json({ ok: true, payment });
      } catch (err) {
        const e = err as Error & { status?: number; vendorResponse?: unknown };
        return res.status(e.status && e.status >= 400 && e.status < 600 ? e.status : 400).json({
          ok: false,
          error: e.message || 'تعذر تأكيد رمز OTP لدى LeaderSMS',
          vendorResponse: e.vendorResponse,
        });
      }
    }
  );

  router.post(
    '/v1/external-providers/LEADERSMS/payments/:ref/cancel',
    deps.requireAuth,
    async (req: AuthReq, res) => {
      try {
        const adapter = hub.createLeaderSmsAdapter();
        const payment = await adapter.cancelOtpPayment(req.params.ref);
        return res.json({ ok: true, payment });
      } catch (err) {
        const e = err as Error & { status?: number };
        return res.status(e.status && e.status >= 400 && e.status < 600 ? e.status : 400).json({
          ok: false,
          error: e.message || 'تعذر إلغاء طلب الدفع لدى LeaderSMS',
        });
      }
    }
  );

  router.get(
    '/v1/external-providers/LEADERSMS/payments/:ref',
    deps.requireAuth,
    async (req: AuthReq, res) => {
      try {
        const adapter = hub.createLeaderSmsAdapter();
        const payment = await adapter.getPayment(req.params.ref);
        return res.json({ ok: true, payment });
      } catch (err) {
        const e = err as Error & { status?: number };
        return res.status(e.status && e.status >= 400 && e.status < 600 ? e.status : 400).json({
          ok: false,
          error: e.message || 'تعذر الاستعلام عن حالة الدفع لدى LeaderSMS',
        });
      }
    }
  );

  // ---------------------------------------------------------------------------
  // WEBHOOK ENDPOINT (Signature-verified, replay-protected, cross-checked)
  // ---------------------------------------------------------------------------
  router.post('/v1/webhooks/providers/LEADERSMS', (req: Request, res: Response) => {
    const cfg = hub.getLeaderSmsConnectionConfig();
    if (!cfg.webhookSecret) {
      return res.status(501).json({ ok: false, error: 'WEBHOOK_SECRET_NOT_CONFIGURED' });
    }
    const rawBody =
      typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {});
    const timestampHeader = String(req.headers['x-timestamp'] || '');
    const signatureHeader = String(req.headers['x-signature'] || '');
    const routePath = '/api/v1/webhooks/providers/LEADERSMS';
    const valid = verifyLeaderSmsWebhookSignature({
      rawBody,
      timestampHeader,
      signatureHeader,
      path: routePath,
      secret: cfg.webhookSecret,
    });
    if (!valid) {
      return res.status(401).json({ ok: false, error: 'INVALID_LEADERSMS_SIGNATURE' });
    }
    return res.status(200).json({ ok: true, verified: true });
  });

  router.post('/v1/webhooks/providers/:code', async (req: Request, res: Response) => {
    try {
      const rawBody =
        typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {});
      const signatureHeader = String(
        req.headers['x-webhook-signature'] || req.headers['x-rukn-signature'] || ''
      );
      const timestampHeader = req.headers['x-webhook-timestamp']
        ? String(req.headers['x-webhook-timestamp'])
        : req.headers['x-rukn-timestamp']
        ? String(req.headers['x-rukn-timestamp'])
        : undefined;

      const out = await hub.processProviderWebhook({
        providerCode: req.params.code,
        rawBody,
        signatureHeader,
        timestampHeader,
      });
      return res.status(out.httpStatus).json({ ok: out.accepted, ...out });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر معالجة Webhook المزود',
      });
    }
  });

  // ---------------------------------------------------------------------------
  // ADMIN ROUTES — Integrations -> External Wallet Providers
  // ---------------------------------------------------------------------------
  router.get('/admin/external-providers', deps.requireAdmin, (_req, res) => {
    return res.json({
      ok: true,
      providers: hub.listProvidersForAdmin(),
      transactions: hub.listAdminTransactions(),
      webhooks: hub.listWebhookEvents(),
      reconciliations: hub.listReconciliations(),
      auditLogs: hub.listAuditLogs(),
    });
  });

  router.post('/admin/external-providers', deps.requireAdmin, async (req: AuthReq, res) => {
    try {
      const role = await getCallerRole(req);
      const prov = hub.createOrUpdateProvider({
        actorUid: req.authUser?.email || req.authUser!.uid,
        actorRole: role,
        code: String(req.body?.code || ''),
        nameAr: String(req.body?.nameAr || ''),
        nameEn: String(req.body?.nameEn || ''),
        logoUrl: req.body?.logoUrl,
        descriptionAr: req.body?.descriptionAr,
        descriptionEn: req.body?.descriptionEn,
        providerType: req.body?.providerType as ProviderType,
        baseUrl: req.body?.baseUrl,
        sandboxUrl: req.body?.sandboxUrl,
        productionUrl: req.body?.productionUrl,
        environment: req.body?.environment as ProviderEnv,
        authType: req.body?.authType as ProviderAuthType,
        supportedCurrencies: Array.isArray(req.body?.supportedCurrencies)
          ? req.body.supportedCurrencies
          : undefined,
        serviceAvailability: req.body?.serviceAvailability as ServiceAvailability,
        maintenanceMode: req.body?.maintenanceMode,
      });
      return res.status(201).json({ ok: true, provider: prov });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر حفظ المزود';
      return res.status(msg.includes('غير مخولة') ? 403 : 400).json({ ok: false, error: msg });
    }
  });

  router.delete('/admin/external-providers/:code', deps.requireAdmin, async (req: AuthReq, res) => {
    try {
      const role = await getCallerRole(req);
      const out = hub.deleteProvider({
        actorUid: req.authUser?.email || req.authUser!.uid,
        actorRole: role,
        code: req.params.code,
      });
      return res.json({ ok: true, ...out });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر حذف المزود';
      return res.status(msg.includes('غير مخولة') ? 403 : 400).json({ ok: false, error: msg });
    }
  });

  router.put('/admin/external-providers/:code/services', deps.requireAdmin, async (req: AuthReq, res) => {
    try {
      const role = await getCallerRole(req);
      const prov = hub.updateProviderServices({
        actorUid: req.authUser?.email || req.authUser!.uid,
        actorRole: role,
        code: req.params.code,
        services: req.body?.services || req.body || {},
      });
      return res.json({ ok: true, provider: prov });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر تحديث خدمات المزود';
      return res.status(msg.includes('غير مخولة') ? 403 : 400).json({ ok: false, error: msg });
    }
  });

  router.put('/admin/external-providers/:code/fees-limits', deps.requireAdmin, async (req: AuthReq, res) => {
    try {
      const role = await getCallerRole(req);
      const currency = String(req.body?.currency || 'ILS').toUpperCase() as Currency;
      const prov = hub.updateProviderFeesAndLimits({
        actorUid: req.authUser?.email || req.authUser!.uid,
        actorRole: role,
        code: req.params.code,
        currency,
        rule: req.body?.rule || req.body || {},
      });
      return res.json({ ok: true, provider: prov });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر تحديث الرسوم والحدود';
      return res.status(msg.includes('غير مخولة') ? 403 : 400).json({ ok: false, error: msg });
    }
  });

  router.post('/admin/external-providers/:code/credentials', deps.requireAdmin, async (req: AuthReq, res) => {
    try {
      const role = await getCallerRole(req);
      const out = hub.storeProviderCredentials({
        actorUid: req.authUser?.email || req.authUser!.uid,
        actorRole: role,
        code: req.params.code,
        authType: req.body?.authType as ProviderAuthType,
        credentialRefs: req.body?.credentialRefs,
        secrets: req.body?.secrets as Partial<Record<SecretFieldKey, string>>,
      });
      return res.json({ ok: true, ...out });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر حفظ بيانات المصادقة';
      return res.status(msg.includes('غير مخولة') ? 403 : 400).json({ ok: false, error: msg });
    }
  });

  router.post('/admin/external-providers/:code/status', deps.requireAdmin, async (req: AuthReq, res) => {
    try {
      const role = await getCallerRole(req);
      const prov = hub.updateProviderLifecycle({
        actorUid: req.authUser?.email || req.authUser!.uid,
        actorRole: role,
        code: req.params.code,
        environment: req.body?.environment,
        integrationStatus: req.body?.integrationStatus,
        enabled: req.body?.enabled,
        maintenanceMode: req.body?.maintenanceMode,
        serviceAvailability: req.body?.serviceAvailability,
        authorizedByCompliance: Boolean(req.body?.authorizedByCompliance),
      });
      return res.json({ ok: true, provider: prov });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر تحديث حالة التكامل';
      return res.status(msg.includes('صلاحية') || msg.includes('غير مخولة') ? 403 : 400).json({
        ok: false,
        error: msg,
      });
    }
  });

  router.post('/admin/external-providers/:code/health-check', deps.requireAdmin, async (req: AuthReq, res) => {
    try {
      const role = await getCallerRole(req);
      const result = await hub.healthCheckProvider({
        actorUid: req.authUser?.email || req.authUser!.uid,
        actorRole: role,
        code: req.params.code,
      });
      return res.json({ ok: result.ok, health: result });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر فحص الاتصال المباشر بالمزود';
      return res.status(msg.includes('غير مخولة') ? 403 : 400).json({ ok: false, error: msg });
    }
  });

  router.post('/admin/external-providers/:code/sandbox-test', deps.requireAdmin, async (req: AuthReq, res) => {
    try {
      const role = await getCallerRole(req);
      const out = await hub.runInternalSandboxSimulation({
        actorUid: req.authUser?.email || req.authUser!.uid,
        actorRole: role,
        providerCode: req.params.code,
        recipientValue: req.body?.recipientValue,
        amount: req.body?.amount,
        currency: req.body?.currency,
      });
      return res.json({ ok: true, ...out });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر تنفيذ اختبار Sandbox';
      return res.status(msg.includes('غير مخولة') ? 403 : 400).json({ ok: false, error: msg });
    }
  });

  router.post('/admin/external-providers/:code/reconcile', deps.requireAdmin, async (req: AuthReq, res) => {
    try {
      const role = await getCallerRole(req);
      const report = await hub.runReconciliation({
        actorUid: req.authUser?.email || req.authUser!.uid,
        actorRole: role,
        providerCode: req.params.code,
      });
      return res.json({ ok: true, report });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر تنفيذ المطابقة المالية';
      return res.status(msg.includes('غير مخولة') ? 403 : 400).json({ ok: false, error: msg });
    }
  });

  router.post(
    '/admin/external-providers/transfers/:internalReference/refund',
    deps.requireAdmin,
    async (req: AuthReq, res) => {
      try {
        const role = await getCallerRole(req);
        const tx = await hub.refundTransfer({
          actorUid: req.authUser?.email || req.authUser!.uid,
          actorRole: role,
          internalReference: req.params.internalReference,
          reason: req.body?.reason ? String(req.body.reason) : undefined,
        });
        return res.json({ ok: true, transaction: tx });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'تعذر تنفيذ الاسترجاع';
        return res.status(msg.includes('غير مخولة') ? 403 : 400).json({ ok: false, error: msg });
      }
    }
  );

  return router;
}
