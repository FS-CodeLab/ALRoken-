import express, { type NextFunction, type Request, type Response } from 'express';
import crypto from 'node:crypto';
import {
  ApprovalPolicyError,
  OPERATION_TYPE_LABELS_AR,
  ROLE_APPROVAL_PERMISSIONS,
  defaultFinancialApprovalService,
  hasApprovalPermission,
  type ApprovalActor,
  type ApprovalOperationType,
  type ApprovalRequestStatus,
  type ApprovalRiskLevel,
  type FinancialApprovalService,
} from './financialApprovalService.ts';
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

export interface FinancialApprovalRouterDeps {
  requireAuth: (req: AuthRequest, res: Response, next: NextFunction) => unknown;
  requireAdmin: (req: AuthRequest, res: Response, next: NextFunction) => unknown;
  resolveAdminRole: (user: AuthUser) => Promise<string | null>;
  service?: FinancialApprovalService;
}

const VALID_OPERATION_TYPES = new Set<ApprovalOperationType>(
  Object.keys(OPERATION_TYPE_LABELS_AR) as ApprovalOperationType[]
);

const READ_ALLOWED_ROLES = new Set([
  'SUPER_ADMIN',
  'FINANCE_MANAGER',
  'FINANCE_OFFICER',
  'ASSISTANCE_MANAGER',
  'OPERATIONS_MANAGER',
  'COMPLIANCE_OFFICER',
  'AUDITOR',
  'STAFF',
]);

function deriveSessionFingerprint(req: AuthRequest): string | undefined {
  const explicit = req.headers['x-rukn-session-id'];
  if (typeof explicit === 'string' && explicit.trim().length >= 8) {
    return crypto.createHash('sha256').update(explicit.trim()).digest('hex').slice(0, 32);
  }
  return undefined;
}

function handleError(res: Response, err: unknown, fallback: string) {
  if (err instanceof ApprovalPolicyError) {
    return res.status(err.statusCode).json({
      ok: false,
      code: err.code,
      error: err.message,
    });
  }
  return res.status(400).json({
    ok: false,
    error: err instanceof Error ? err.message : fallback,
  });
}

export function createFinancialApprovalRouter(deps: FinancialApprovalRouterDeps) {
  const router = express.Router();
  const service = deps.service || defaultFinancialApprovalService;

  async function resolveActor(req: AuthRequest): Promise<ApprovalActor> {
    const user = req.authUser!;
    const role = (await deps.resolveAdminRole(user)) || 'CUSTOMER';
    return {
      uid: user.uid,
      email: user.email,
      role,
      sessionFingerprint: deriveSessionFingerprint(req),
      permissions: [...(ROLE_APPROVAL_PERMISSIONS[role] || [])],
    };
  }

  function limit(bucket: string, maxPerMin = 40) {
    return (req: AuthRequest, res: Response, next: NextFunction) => {
      const uid = req.authUser?.uid || req.ip || 'anon';
      const check = checkSlidingRateLimit(`approvals:${bucket}:${uid}`, maxPerMin, 60_000);
      if (!check.allowed) {
        return res.status(429).json({
          ok: false,
          error: `تم تجاوز حد الطلبات. يرجى المحاولة بعد ${check.retryAfterSec} ثانية.`,
        });
      }
      return next();
    };
  }

  function guardRead(req: AuthRequest, res: Response, next: NextFunction) {
    void (async () => {
      const user = req.authUser;
      if (!user) return res.status(401).json({ ok: false, error: 'يلزم تسجيل الدخول' });
      const actor = await resolveActor(req);
      if (!READ_ALLOWED_ROLES.has(actor.role) || !hasApprovalPermission(actor, 'VIEW_APPROVAL_HISTORY')) {
        return res.status(403).json({
          ok: false,
          error: 'غير مصرح بالوصول إلى سجل الاعتمادات المالية (VIEW_APPROVAL_HISTORY)',
        });
      }
      return next();
    })();
  }

  // Overview
  router.get('/admin/approvals/overview', deps.requireAdmin, guardRead, async (req: AuthRequest, res: Response) => {
    const actor = await resolveActor(req);
    return res.json({ ok: true, ...service.getOverview(actor) });
  });

  // List requests
  router.get('/admin/approvals/requests', deps.requireAdmin, guardRead, async (req: AuthRequest, res: Response) => {
    const statusRaw = typeof req.query.status === 'string' ? req.query.status.toUpperCase() : undefined;
    const typeRaw = typeof req.query.operationType === 'string' ? req.query.operationType.toUpperCase() : undefined;
    const mine = req.query.mine === 'true';
    const actor = await resolveActor(req);
    const list = service.listRequests({
      status: statusRaw as ApprovalRequestStatus | 'NEEDS_ADDITIONAL' | undefined,
      requestType: typeRaw && VALID_OPERATION_TYPES.has(typeRaw as ApprovalOperationType)
        ? (typeRaw as ApprovalOperationType)
        : undefined,
      createdBy: mine ? actor.uid : undefined,
    });
    return res.json({ ok: true, requests: list });
  });

  // Pending requests
  router.get('/admin/approvals/pending', deps.requireAdmin, guardRead, (req: Request, res: Response) => {
    const needsAdditionalOnly = req.query.needsAdditionalOnly === 'true';
    return res.json({ ok: true, requests: service.getPendingRequests({ needsAdditionalOnly }) });
  });

  // Single request detail + approvals + audit history
  router.get('/admin/approvals/requests/:id', deps.requireAdmin, guardRead, (req: Request, res: Response) => {
    const detail = service.getRequestById(req.params.id);
    if (!detail) return res.status(404).json({ ok: false, error: 'طلب الاعتماد غير موجود' });
    return res.json({ ok: true, ...detail });
  });

  // Create request (DRAFT or submitImmediately)
  router.post(
    '/admin/approvals/requests',
    deps.requireAdmin,
    limit('create', 30),
    async (req: AuthRequest, res: Response) => {
      try {
        const actor = await resolveActor(req);
        const body = req.body ?? {};
        const opType = String(body.requestType || '').toUpperCase() as ApprovalOperationType;
        if (!VALID_OPERATION_TYPES.has(opType)) {
          return res.status(400).json({ ok: false, error: 'نوع العملية المالية غير مدعوم' });
        }
        const riskRaw = body.riskLevel ? String(body.riskLevel).toUpperCase() : undefined;
        const riskLevel =
          riskRaw && ['STANDARD', 'MEDIUM', 'LARGE', 'HIGH_RISK'].includes(riskRaw)
            ? (riskRaw as ApprovalRiskLevel)
            : undefined;
        const result = await service.createApprovalRequest(actor, {
          requestType: opType,
          referenceId: typeof body.referenceId === 'string' ? body.referenceId : undefined,
          amount: String(body.amount ?? '0'),
          currency: typeof body.currency === 'string' ? body.currency : 'USDT',
          beneficiaryId: typeof body.beneficiaryId === 'string' ? body.beneficiaryId : null,
          beneficiaryName: typeof body.beneficiaryName === 'string' ? body.beneficiaryName : null,
          sourceOfFunds: typeof body.sourceOfFunds === 'string' ? body.sourceOfFunds : null,
          reason: String(body.reason || ''),
          payload: body.payload && typeof body.payload === 'object' ? body.payload : {},
          idempotencyKey: typeof body.idempotencyKey === 'string' ? body.idempotencyKey : undefined,
          riskLevel,
          requiredApprovers: body.requiredApprovers !== undefined ? Number(body.requiredApprovers) : undefined,
          submitImmediately: body.submitImmediately === true,
        });
        return res.status(result.idempotentReplay ? 200 : 201).json({ ok: true, ...result });
      } catch (err) {
        return handleError(res, err, 'تعذر إنشاء طلب الاعتماد');
      }
    }
  );

  // Submit DRAFT for review
  router.post(
    '/admin/approvals/requests/:id/submit',
    deps.requireAdmin,
    limit('submit', 30),
    async (req: AuthRequest, res: Response) => {
      try {
        const actor = await resolveActor(req);
        const request = await service.submitForApproval(actor, req.params.id);
        return res.json({ ok: true, request });
      } catch (err) {
        return handleError(res, err, 'تعذر إرسال الطلب للمراجعة');
      }
    }
  );

  // Modify payload (automatically invalidates prior approvals & bumps version!)
  router.patch(
    '/admin/approvals/requests/:id/payload',
    deps.requireAdmin,
    limit('modify', 25),
    async (req: AuthRequest, res: Response) => {
      try {
        const actor = await resolveActor(req);
        const body = req.body ?? {};
        const result = await service.modifyRequestPayload(actor, req.params.id, {
          amount: body.amount !== undefined ? String(body.amount) : undefined,
          currency: body.currency !== undefined ? String(body.currency) : undefined,
          beneficiaryId: body.beneficiaryId !== undefined ? body.beneficiaryId : undefined,
          beneficiaryName: body.beneficiaryName !== undefined ? body.beneficiaryName : undefined,
          sourceOfFunds: body.sourceOfFunds !== undefined ? body.sourceOfFunds : undefined,
          reason: typeof body.reason === 'string' ? body.reason : undefined,
          payload: body.payload && typeof body.payload === 'object' ? body.payload : undefined,
          createdBy: typeof body.createdBy === 'string' ? body.createdBy : undefined,
        });
        return res.json({ ok: true, ...result });
      } catch (err) {
        return handleError(res, err, 'تعذر تعديل بيانات الطلب');
      }
    }
  );

  // Approve request (Strict Maker-Checker enforced server-side!)
  router.post(
    '/admin/approvals/requests/:id/approve',
    deps.requireAdmin,
    limit('approve', 25),
    async (req: AuthRequest, res: Response) => {
      try {
        const actor = await resolveActor(req);
        const result = await service.approveRequest(actor, req.params.id, {
          reason: typeof req.body?.reason === 'string' ? req.body.reason : undefined,
          expectedPayloadHash:
            typeof req.body?.expectedPayloadHash === 'string'
              ? req.body.expectedPayloadHash
              : undefined,
        });
        return res.json({ ok: true, ...result });
      } catch (err) {
        return handleError(res, err, 'تعذر اعتماد الطلب');
      }
    }
  );

  // Reject request
  router.post(
    '/admin/approvals/requests/:id/reject',
    deps.requireAdmin,
    limit('reject', 25),
    async (req: AuthRequest, res: Response) => {
      try {
        const actor = await resolveActor(req);
        const result = await service.rejectRequest(
          actor,
          req.params.id,
          typeof req.body?.reason === 'string' ? req.body.reason : ''
        );
        return res.json({ ok: true, ...result });
      } catch (err) {
        return handleError(res, err, 'تعذر رفض الطلب');
      }
    }
  );

  // Cancel request
  router.post(
    '/admin/approvals/requests/:id/cancel',
    deps.requireAdmin,
    limit('cancel', 20),
    async (req: AuthRequest, res: Response) => {
      try {
        const actor = await resolveActor(req);
        const request = await service.cancelApprovalRequest(
          actor,
          req.params.id,
          typeof req.body?.reason === 'string' ? req.body.reason : undefined
        );
        return res.json({ ok: true, request });
      } catch (err) {
        return handleError(res, err, 'تعذر إلغاء الطلب');
      }
    }
  );

  // Execute approved request (Idempotent & hash-verified)
  router.post(
    '/admin/approvals/requests/:id/execute',
    deps.requireAdmin,
    limit('execute', 15),
    async (req: AuthRequest, res: Response) => {
      try {
        const actor = await resolveActor(req);
        const result = await service.executeApprovedRequest(actor, req.params.id);
        return res.json({ ok: true, ...result });
      } catch (err) {
        return handleError(res, err, 'تعذر تنفيذ الطلب المعتمد');
      }
    }
  );

  // Request audit history
  router.get('/admin/approvals/requests/:id/history', deps.requireAdmin, guardRead, (req: Request, res: Response) => {
    return res.json({ ok: true, logs: service.getApprovalHistory(req.params.id, 200) });
  });

  // Global immutable audit logs
  router.get('/admin/approvals/audit-logs', deps.requireAdmin, guardRead, (req: Request, res: Response) => {
    const lim = Number(req.query.limit || 200);
    return res.json({ ok: true, logs: service.getApprovalHistory(undefined, lim) });
  });

  // Approval policies
  router.get('/admin/approvals/policies', deps.requireAdmin, guardRead, (_req: Request, res: Response) => {
    return res.json({ ok: true, policies: service.listPolicies() });
  });

  router.put(
    '/admin/approvals/policies/:id',
    deps.requireAdmin,
    limit('policy_update', 20),
    async (req: AuthRequest, res: Response) => {
      try {
        const actor = await resolveActor(req);
        const policy = await service.upsertPolicy(actor, req.params.id, req.body ?? {});
        return res.json({ ok: true, policy });
      } catch (err) {
        return handleError(res, err, 'تعذر تحديث سياسة الاعتماد');
      }
    }
  );

  // Notifications
  router.get('/admin/approvals/notifications', deps.requireAdmin, guardRead, async (req: AuthRequest, res: Response) => {
    const actor = await resolveActor(req);
    return res.json({ ok: true, notifications: service.listNotifications(actor, 100) });
  });

  router.post(
    '/admin/approvals/notifications/:id/read',
    deps.requireAdmin,
    guardRead,
    async (req: AuthRequest, res: Response) => {
      const actor = await resolveActor(req);
      const ok = await service.markNotificationRead(actor, req.params.id);
      return res.json({ ok });
    }
  );

  return router;
}
