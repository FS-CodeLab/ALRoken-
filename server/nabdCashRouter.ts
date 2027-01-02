import express, { type Request, type RequestHandler, type Response } from 'express';
import type { AdminRole } from '../src/lib/ledgerEngine.ts';
import { checkSlidingRateLimit, sanitizePlainText } from './securityEngine.ts';
import {
  defaultNabdCashEngine,
  type NabdCashEngine,
  type NabdSupportTicket,
  type ProviderStatus,
} from './nabdCashEngine.ts';

interface AuthReq extends Request {
  authUser?: {
    uid: string;
    email: string;
    emailVerified: boolean;
    idToken: string;
  };
}

export interface NabdCashRouterDeps {
  requireAuth: RequestHandler;
  requireAdmin: RequestHandler;
  resolveAdminRole: (user: { uid: string; email: string; idToken: string }) => Promise<AdminRole | null>;
  engine?: NabdCashEngine;
}

const FINANCE_CREDIT_ROLES = new Set<AdminRole>(['SUPER_ADMIN', 'FINANCE_MANAGER']);
const PROVIDER_WRITE_ROLES = new Set<AdminRole>(['SUPER_ADMIN', 'INTEGRATIONS_OFFICER']);
const MERCHANT_WRITE_ROLES = new Set<AdminRole>(['SUPER_ADMIN', 'INTEGRATIONS_OFFICER', 'FINANCE_MANAGER']);

const VALID_PROVIDER_STATUSES = new Set<ProviderStatus>(['ACTIVE', 'DISABLED', 'INCOMPLETE', 'TESTING', 'FAILED']);
const VALID_TICKET_STATUSES = new Set<NabdSupportTicket['status']>(['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED']);

export function createNabdCashRouter(deps: NabdCashRouterDeps) {
  const router = express.Router();
  const engine = deps.engine ?? defaultNabdCashEngine;

  const resolveRole = async (req: AuthReq): Promise<AdminRole> => {
    if (!req.authUser) return 'SUPER_ADMIN';
    const resolved = await deps.resolveAdminRole({
      uid: req.authUser.uid,
      email: req.authUser.email,
      idToken: req.authUser.idToken,
    });
    return resolved ?? 'AUDITOR';
  };

  // ---------------------------------------------------------------------------
  // A. Public & Citizen Routes (STRICT zero-provider-leakage!)
  // ---------------------------------------------------------------------------

  // Public preview catalog — NEVER returns provider names, URLs, credentials, costs, or margins
  router.get('/nabd/catalog', (_req: Request, res: Response) => {
    return res.json({
      ok: true,
      ...engine.getCitizenCatalog(),
    });
  });

  router.get('/nabd/wallet', deps.requireAuth, (req: AuthReq, res: Response) => {
    const uid = req.authUser!.uid;
    const currency = String(req.query.currency || 'USD').toUpperCase();
    const wallet = engine.getOrCreateWallet(uid, currency);
    return res.json({ ok: true, wallet });
  });

  router.get('/nabd/orders', deps.requireAuth, (req: AuthReq, res: Response) => {
    const uid = req.authUser!.uid;
    return res.json({ ok: true, orders: engine.getCitizenOrders(uid) });
  });

  router.post('/nabd/orders', deps.requireAuth, async (req: AuthReq, res: Response) => {
    try {
      const uid = req.authUser!.uid;
      const body = req.body ?? {};
      const serviceId = String(body.serviceId || '').trim();
      const packageId = typeof body.packageId === 'string' && body.packageId.trim() ? body.packageId.trim() : undefined;
      const targetIdentifier = sanitizePlainText(String(body.targetIdentifier || ''), 80);
      const idempotencyKey =
        String(req.header('Idempotency-Key') || body.idempotencyKey || '').trim();

      if (!serviceId) {
        return res.status(400).json({ ok: false, error: 'معرّف الخدمة مطلوب.' });
      }
      if (!targetIdentifier) {
        return res.status(400).json({ ok: false, error: 'يرجى إدخال رقم الهاتف أو معرف الحساب/اللاعب.' });
      }
      if (!idempotencyKey) {
        return res.status(400).json({ ok: false, error: 'مفتاح منع التكرار Idempotency-Key مطلوب.' });
      }

      const result = await engine.createAndExecuteOrder({
        userId: uid,
        serviceId,
        packageId,
        targetIdentifier,
        idempotencyKey,
      });

      return res.status(result.duplicate ? 200 : 201).json({
        ok: true,
        duplicate: result.duplicate,
        order: result.order,
      });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر تنفيذ الطلب حالياً عبر نبض كاش.',
      });
    }
  });

  router.get('/nabd/notifications', deps.requireAuth, (req: AuthReq, res: Response) => {
    const uid = req.authUser!.uid;
    return res.json({ ok: true, notifications: engine.getCitizenNotifications(uid) });
  });

  router.post('/nabd/notifications/:id/read', deps.requireAuth, (req: AuthReq, res: Response) => {
    const uid = req.authUser!.uid;
    engine.markNotificationRead(uid, String(req.params.id || ''));
    return res.json({ ok: true });
  });

  router.get('/nabd/tickets', deps.requireAuth, (req: AuthReq, res: Response) => {
    const uid = req.authUser!.uid;
    return res.json({ ok: true, tickets: engine.listTicketsForUser(uid) });
  });

  router.post('/nabd/tickets', deps.requireAuth, (req: AuthReq, res: Response) => {
    const uid = req.authUser!.uid;
    const email = req.authUser!.email || '';
    const subject = sanitizePlainText(String(req.body?.subject || ''), 120);
    const message = sanitizePlainText(String(req.body?.message || ''), 1000);
    if (!subject || !message) {
      return res.status(400).json({ ok: false, error: 'عنوان التذكرة وتفاصيل الطلب مطلوبان.' });
    }
    const ticket = engine.createSupportTicket(uid, email, subject, message);
    return res.status(201).json({ ok: true, ticket });
  });

  // ---------------------------------------------------------------------------
  // B. Admin Suite Routes (RBAC-Protected)
  // ---------------------------------------------------------------------------

  router.get('/admin/nabd/dashboard', deps.requireAdmin, (_req: Request, res: Response) => {
    return res.json({ ok: true, ...engine.getAdminDashboard() });
  });

  router.get('/admin/nabd/providers', deps.requireAdmin, (_req: Request, res: Response) => {
    return res.json({ ok: true, providers: engine.listProvidersForAdmin() });
  });

  router.post('/admin/nabd/providers', deps.requireAdmin, async (req: AuthReq, res: Response) => {
    try {
      const role = await resolveRole(req);
      if (!PROVIDER_WRITE_ROLES.has(role)) {
        return res.status(403).json({ ok: false, error: 'يتطلب صلاحية مدير عام أو مسؤول تكاملات لإدارة الموردين.' });
      }
      const saved = engine.upsertProvider(req.body ?? {}, req.authUser!.uid, role);
      return res.status(201).json({ ok: true, provider: saved });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر حفظ بيانات المورد.',
      });
    }
  });

  router.post('/admin/nabd/providers/:id/test', deps.requireAdmin, async (req: AuthReq, res: Response) => {
    try {
      const role = await resolveRole(req);
      if (!PROVIDER_WRITE_ROLES.has(role)) {
        return res.status(403).json({ ok: false, error: 'يتطلب صلاحية مسؤول تكاملات أو مدير عام لاختبار المورد.' });
      }
      const testResult = await engine.testProviderConnection(
        String(req.params.id || ''),
        req.authUser!.uid,
        role
      );
      return res.json(testResult);
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'فشل اختبار اتصال المورد.',
      });
    }
  });

  router.patch('/admin/nabd/providers/:id/status', deps.requireAdmin, async (req: AuthReq, res: Response) => {
    try {
      const role = await resolveRole(req);
      if (!PROVIDER_WRITE_ROLES.has(role)) {
        return res.status(403).json({ ok: false, error: 'يتطلب صلاحية مدير عام أو مسؤول تكاملات لتغيير حالة المورد.' });
      }
      const status = String(req.body?.status || '').toUpperCase() as ProviderStatus;
      if (!VALID_PROVIDER_STATUSES.has(status)) {
        return res.status(400).json({ ok: false, error: 'حالة مورد غير صالحة.' });
      }
      const provider = engine.toggleProviderStatus(String(req.params.id || ''), status, req.authUser!.uid, role);
      return res.json({ ok: true, provider });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر تحديث حالة المورد.',
      });
    }
  });

  router.get('/admin/nabd/services', deps.requireAdmin, (_req: Request, res: Response) => {
    return res.json({
      ok: true,
      categories: engine.listCategories(),
      services: engine.listServicesForAdmin(),
    });
  });

  router.post('/admin/nabd/services', deps.requireAdmin, async (req: AuthReq, res: Response) => {
    try {
      const role = await resolveRole(req);
      if (!PROVIDER_WRITE_ROLES.has(role) && role !== 'FINANCE_MANAGER') {
        return res.status(403).json({ ok: false, error: 'صلاحية غير كافية لإدارة الخدمات والباقات.' });
      }
      const service = engine.upsertService(req.body ?? {}, req.authUser!.uid, role);
      return res.status(201).json({ ok: true, service });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر حفظ الخدمة.',
      });
    }
  });

  router.delete('/admin/nabd/services/:id', deps.requireAdmin, async (req: AuthReq, res: Response) => {
    try {
      const role = await resolveRole(req);
      if (role !== 'SUPER_ADMIN') {
        return res.status(403).json({ ok: false, error: 'حذف الخدمات مقصور على المدير العام فقط.' });
      }
      const result = engine.deleteUnusedService(String(req.params.id || ''), req.authUser!.uid, role);
      return res.json({ ok: true, ...result });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر حذف الخدمة.',
      });
    }
  });

  router.get('/admin/nabd/orders', deps.requireAdmin, (_req: Request, res: Response) => {
    return res.json({ ok: true, orders: engine.listAllOrdersForAdmin() });
  });

  router.get('/admin/nabd/merchants', deps.requireAdmin, (_req: Request, res: Response) => {
    return res.json({ ok: true, merchants: engine.listMerchantsForAdmin() });
  });

  router.post('/admin/nabd/merchants', deps.requireAdmin, async (req: AuthReq, res: Response) => {
    try {
      const role = await resolveRole(req);
      if (!MERCHANT_WRITE_ROLES.has(role)) {
        return res.status(403).json({ ok: false, error: 'صلاحية غير كافية لإنشاء حساب تاجر.' });
      }
      const merchant = engine.createMerchant(req.body ?? {}, req.authUser!.uid, role);
      return res.status(201).json({ ok: true, merchant });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر إنشاء حساب التاجر.',
      });
    }
  });

  router.post('/admin/nabd/merchants/:id/keys', deps.requireAdmin, async (req: AuthReq, res: Response) => {
    try {
      const role = await resolveRole(req);
      if (!MERCHANT_WRITE_ROLES.has(role)) {
        return res.status(403).json({ ok: false, error: 'صلاحية غير كافية لإصدار مفاتيح API للتاجر.' });
      }
      const issued = engine.issueMerchantApiKey(String(req.params.id || ''), req.authUser!.uid, role);
      return res.status(201).json({ ok: true, ...issued });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر إصدار مفتاح API للتاجر.',
      });
    }
  });

  router.delete('/admin/nabd/merchants/:id/keys/:keyId', deps.requireAdmin, async (req: AuthReq, res: Response) => {
    try {
      const role = await resolveRole(req);
      if (!MERCHANT_WRITE_ROLES.has(role)) {
        return res.status(403).json({ ok: false, error: 'صلاحية غير كافية لإلغاء مفتاح API.' });
      }
      const result = engine.revokeMerchantApiKey(
        String(req.params.id || ''),
        String(req.params.keyId || ''),
        req.authUser!.uid,
        role
      );
      return res.json(result);
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر إلغاء مفتاح API.',
      });
    }
  });

  router.post('/admin/nabd/tickets/:id/reply', deps.requireAdmin, async (req: AuthReq, res: Response) => {
    try {
      const role = await resolveRole(req);
      const reply = sanitizePlainText(String(req.body?.reply || ''), 1000);
      const rawStatus = String(req.body?.status || 'IN_PROGRESS').toUpperCase() as NabdSupportTicket['status'];
      const status = VALID_TICKET_STATUSES.has(rawStatus) ? rawStatus : 'IN_PROGRESS';
      if (!reply) return res.status(400).json({ ok: false, error: 'نص الرد مطلوب.' });
      const ticket = engine.replySupportTicket(String(req.params.id || ''), reply, status, req.authUser!.uid, role);
      return res.json({ ok: true, ticket });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر تحديث التذكرة.',
      });
    }
  });

  router.post('/admin/nabd/wallets/credit', deps.requireAdmin, async (req: AuthReq, res: Response) => {
    try {
      const role = await resolveRole(req);
      if (!FINANCE_CREDIT_ROLES.has(role)) {
        return res.status(403).json({ ok: false, error: 'تغذية الأرصدة مقصورة على المدير العام أو المدير المالي فقط.' });
      }
      const body = req.body ?? {};
      const userId = String(body.userId || '').trim();
      const amountMinor = Number(body.amountMinor);
      const currency = String(body.currency || 'USD').toUpperCase();
      const idempotencyKey = String(body.idempotencyKey || '').trim();
      const descriptionAr = sanitizePlainText(String(body.descriptionAr || 'شحن رصيد معتمد عبر الإدارة'), 200);
      if (!userId || !idempotencyKey) {
        return res.status(400).json({ ok: false, error: 'userId و idempotencyKey مطلوبان.' });
      }
      const result = engine.creditWalletAtomic({
        userId,
        amountMinor,
        currency,
        source: 'ADMIN_APPROVED_TOPUP',
        idempotencyKey,
        descriptionAr,
        actorId: req.authUser!.uid,
        actorRole: role,
      });
      return res.status(201).json({ ok: true, ...result });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر تغذية المحفظة.',
      });
    }
  });

  // ---------------------------------------------------------------------------
  // C. Public Merchant API Gateway (/api/merchant/v1/*) — HMAC-SHA256 Verified
  // ---------------------------------------------------------------------------

  const authenticateMerchant = (req: Request, rawBody: string) => {
    const keyId = String(req.header('X-Nabd-Key') || '').trim();
    const timestamp = String(req.header('X-Nabd-Timestamp') || '').trim();
    const signature = String(req.header('X-Nabd-Signature') || '').trim();
    const merchant = engine.verifyMerchantRequest(keyId, timestamp, signature, rawBody);
    const rl = checkSlidingRateLimit(`merchant:${merchant.id}`, merchant.rateLimitPerMin, 60_000);
    if (!rl.allowed) {
      throw new Error('MERCHANT_RATE_LIMITED');
    }
    return merchant;
  };

  router.post('/merchant/v1/payments', (req: Request, res: Response) => {
    try {
      const rawBody = JSON.stringify(req.body ?? {});
      const merchant = authenticateMerchant(req, rawBody);
      const idempotencyKey = String(req.header('Idempotency-Key') || req.body?.idempotencyKey || '').trim();
      if (!idempotencyKey) {
        return res.status(400).json({ ok: false, error: 'Idempotency-Key header is required' });
      }
      const amountMinor = Number(req.body?.amountMinor);
      const currency = String(req.body?.currency || 'USD').toUpperCase();
      const customerRef = String(req.body?.customerRef || '');
      const payment = engine.createMerchantPayment(merchant, amountMinor, currency, idempotencyKey, customerRef);
      return res.status(201).json({
        ok: true,
        payment: {
          referenceNo: payment.referenceNo,
          amountMinor: payment.amountMinor,
          currency: payment.currency,
          status: payment.status,
          customerRef: payment.customerRef,
          createdAt: payment.createdAt,
        },
      });
    } catch (err) {
      const code = err instanceof Error ? err.message : 'MERCHANT_ERROR';
      const status = code === 'MERCHANT_RATE_LIMITED' ? 429 : code.startsWith('MERCHANT_') ? 401 : 400;
      return res.status(status).json({ ok: false, error: code });
    }
  });

  router.get('/merchant/v1/payments/:ref', (req: Request, res: Response) => {
    try {
      const merchant = authenticateMerchant(req, '');
      const ref = String(req.params.ref || '').trim();
      const payment = engine.getMerchantPaymentByRef(merchant.id, ref);
      if (!payment) {
        return res.status(404).json({ ok: false, error: 'PAYMENT_NOT_FOUND' });
      }
      return res.json({
        ok: true,
        payment: {
          referenceNo: payment.referenceNo,
          amountMinor: payment.amountMinor,
          currency: payment.currency,
          status: payment.status,
          customerRef: payment.customerRef,
          createdAt: payment.createdAt,
          updatedAt: payment.updatedAt,
        },
      });
    } catch (err) {
      const code = err instanceof Error ? err.message : 'MERCHANT_ERROR';
      const status = code === 'MERCHANT_RATE_LIMITED' ? 429 : 401;
      return res.status(status).json({ ok: false, error: code });
    }
  });

  return router;
}
