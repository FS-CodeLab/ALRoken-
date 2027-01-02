import express, { type NextFunction, type Request, type Response } from 'express';
import {
  defaultCorporateUsdtDisbursementService,
  type CorporateUsdtDisbursementService,
  type UsdtDisbursementFlowKind,
  type UsdtTopUpCategory,
} from './usdtTreasuryBridge.ts';
import { checkSlidingRateLimit } from './securityEngine.ts';

interface AuthUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  idToken: string;
}

interface AuthRequest extends Request {
  authUser?: AuthUser;
}

export interface UsdtDisbursementRouterDeps {
  requireAuth: (req: AuthRequest, res: Response, next: NextFunction) => unknown;
  requireAdmin: (req: AuthRequest, res: Response, next: NextFunction) => unknown;
  resolveAdminRole: (user: AuthUser) => Promise<string | null>;
  service?: CorporateUsdtDisbursementService;
}

const READ_ROLES = new Set([
  'SUPER_ADMIN',
  'FINANCE_MANAGER',
  'FINANCE_OFFICER',
  'ASSISTANCE_MANAGER',
  'OPERATIONS_MANAGER',
  'COMPLIANCE_OFFICER',
  'AUDITOR',
  'STAFF',
]);

const WRITE_ROLES = new Set(['SUPER_ADMIN', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'STAFF']);
const APPROVER_ROLES = new Set(['SUPER_ADMIN', 'FINANCE_MANAGER']);

const VALID_CATEGORIES = new Set<UsdtTopUpCategory>([
  'CITIZEN_TOPUP',
  'EMPLOYEE_TOPUP',
  'MERCHANT_TOPUP',
  'COMPENSATION',
  'FINANCIAL_ASSISTANCE',
  'BONUS',
  'APPROVED_CORRECTION',
]);

export function createUsdtDisbursementRouter(deps: UsdtDisbursementRouterDeps) {
  const router = express.Router();
  const service = deps.service || defaultCorporateUsdtDisbursementService;

  async function resolveActor(req: AuthRequest) {
    const u = req.authUser!;
    const role = (await deps.resolveAdminRole(u)) || 'STAFF';
    return { uid: u.uid, email: u.email, role };
  }

  function guard(allowed: Set<string>, msg: string) {
    return async (req: AuthRequest, res: Response, next: NextFunction) => {
      const u = req.authUser;
      if (!u) return res.status(401).json({ ok: false, error: 'يلزم تسجيل الدخول' });
      const role = (await deps.resolveAdminRole(u)) || '';
      if (!allowed.has(role)) return res.status(403).json({ ok: false, error: msg });
      return next();
    };
  }

  function blockAuditor(req: AuthRequest, res: Response, next: NextFunction) {
    void (async () => {
      const u = req.authUser;
      if (!u) return res.status(401).json({ ok: false, error: 'يلزم تسجيل الدخول' });
      const role = (await deps.resolveAdminRole(u)) || '';
      if (role === 'AUDITOR') {
        return res.status(403).json({
          ok: false,
          error: 'صلاحية المدقق (AUDITOR) للقراءة والمراجعة فقط ولا تسمح بالشحن أو الصرف',
        });
      }
      return next();
    })();
  }

  function limit(bucket: string, maxPerMin = 30) {
    return (req: AuthRequest, res: Response, next: NextFunction) => {
      const key = `usdt_disb:${bucket}:${req.authUser?.uid || req.ip || 'anon'}`;
      const r = checkSlidingRateLimit(key, maxPerMin, 60_000);
      if (!r.allowed) {
        return res.status(429).json({
          ok: false,
          error: `تم تجاوز حد الطلبات مؤقتاً. يرجى المحاولة بعد ${r.retryAfterSec} ثانية.`,
        });
      }
      return next();
    };
  }

  // Citizen Read-Only Notifications for Incoming Corporate USDT Credits
  router.get('/usdt/notifications', deps.requireAuth, (req: AuthRequest, res: Response) => {
    const notifications = service.getCitizenNotifications(req.authUser!.uid);
    return res.json({ ok: true, notifications });
  });

  // Admin Overview & Threshold Settings
  router.get(
    '/admin/usdt-disbursements/overview',
    deps.requireAdmin,
    guard(READ_ROLES, 'غير مصرح بالوصول إلى صرف وشحن USDT المؤسسي'),
    async (req: AuthRequest, res: Response) => {
      const actor = await resolveActor(req);
      return res.json({ ok: true, actorRole: actor.role, ...service.getOverview(actor.role) });
    }
  );

  router.put(
    '/admin/usdt-disbursements/settings',
    deps.requireAdmin,
    blockAuditor,
    guard(APPROVER_ROLES, 'تعديل حد الموافقة المزدوجة متاح للمدير العام أو المدير المالي فقط'),
    limit('settings', 15),
    async (req: AuthRequest, res: Response) => {
      try {
        const actor = await resolveActor(req);
        const updated = await service.updateThreshold(actor, String(req.body?.dualApprovalThresholdUsdt ?? ''));
        return res.json({ ok: true, ...updated });
      } catch (err) {
        return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر تحديث الإعدادات' });
      }
    }
  );

  // Admin User Search
  router.get(
    '/admin/usdt-disbursements/users',
    deps.requireAdmin,
    guard(READ_ROLES, 'غير مصرح بالبحث عن المستخدمين'),
    (req: Request, res: Response) => {
      const q = typeof req.query.q === 'string' ? req.query.q : '';
      return res.json({ ok: true, users: service.searchUsers(q) });
    }
  );

  // Create / Execute Request
  router.post(
    '/admin/usdt-disbursements/requests',
    deps.requireAdmin,
    blockAuditor,
    guard(WRITE_ROLES, 'غير مصرح بإنشاء طلب شحن أو صرف USDT'),
    limit('create', 25),
    async (req: AuthRequest, res: Response) => {
      try {
        const actor = await resolveActor(req);
        const body = req.body ?? {};
        const flowKind: UsdtDisbursementFlowKind =
          body.flowKind === 'ADMIN_DIRECT_TOPUP' ? 'ADMIN_DIRECT_TOPUP' : 'CORPORATE_DISBURSEMENT';
        const opRaw = String(body.operationType || (flowKind === 'ADMIN_DIRECT_TOPUP' ? 'CITIZEN_TOPUP' : 'FINANCIAL_ASSISTANCE'));
        const operationType: UsdtTopUpCategory = VALID_CATEGORIES.has(opRaw as UsdtTopUpCategory)
          ? (opRaw as UsdtTopUpCategory)
          : 'CITIZEN_TOPUP';

        const result = await service.createOrExecuteRequest(actor, {
          flowKind,
          operationType,
          recipientUserId: String(body.recipientUserId || ''),
          recipientName: String(body.recipientName || ''),
          recipientPhoneMasked: body.recipientPhoneMasked ? String(body.recipientPhoneMasked) : undefined,
          recipientAccountNumber: body.recipientAccountNumber ? String(body.recipientAccountNumber) : undefined,
          amountUsdt: String(body.amountUsdt || ''),
          reason: String(body.reason || ''),
          referenceNumber: body.referenceNumber ? String(body.referenceNumber) : undefined,
          programId: body.programId ? String(body.programId) : undefined,
          programName: body.programName ? String(body.programName) : undefined,
          proofReference: body.proofReference ? String(body.proofReference) : undefined,
          internalNotes: body.internalNotes ? String(body.internalNotes) : undefined,
          idempotencyKey: String(body.idempotencyKey || ''),
          executeImmediatelyIfPermitted: body.executeImmediatelyIfPermitted === true,
        });
        return res.status(result.idempotentReplay ? 200 : 201).json({ ok: true, ...result });
      } catch (err) {
        return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر تنفيذ الطلب' });
      }
    }
  );

  // Approve / Reject / Reverse
  router.post(
    '/admin/usdt-disbursements/requests/:id/approve',
    deps.requireAdmin,
    blockAuditor,
    guard(APPROVER_ROLES, 'اعتماد صرف أو شحن USDT متاح للمدير العام أو المدير المالي فقط'),
    limit('approve', 25),
    async (req: AuthRequest, res: Response) => {
      try {
        const actor = await resolveActor(req);
        const record = await service.approveRequest(actor, req.params.id);
        return res.json({ ok: true, record });
      } catch (err) {
        return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر اعتماد الطلب' });
      }
    }
  );

  router.post(
    '/admin/usdt-disbursements/requests/:id/reject',
    deps.requireAdmin,
    blockAuditor,
    guard(APPROVER_ROLES, 'رفض طلب الصرف متاح للمدير العام أو المدير المالي فقط'),
    limit('reject', 25),
    async (req: AuthRequest, res: Response) => {
      try {
        const actor = await resolveActor(req);
        const record = await service.rejectRequest(
          actor,
          req.params.id,
          typeof req.body?.reason === 'string' ? req.body.reason : undefined
        );
        return res.json({ ok: true, record });
      } catch (err) {
        return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر رفض الطلب' });
      }
    }
  );

  router.post(
    '/admin/usdt-disbursements/requests/:id/reverse',
    deps.requireAdmin,
    blockAuditor,
    guard(APPROVER_ROLES, 'عكس العملية المالية متاح للمدير العام أو المدير المالي فقط'),
    limit('reverse', 15),
    async (req: AuthRequest, res: Response) => {
      try {
        const actor = await resolveActor(req);
        const record = await service.reverseExecutedRequest(
          actor,
          req.params.id,
          String(req.body?.reason || '')
        );
        return res.json({ ok: true, record });
      } catch (err) {
        return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر عكس العملية' });
      }
    }
  );

  return router;
}
