import express, { type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import type { AdminRole } from '../../src/lib/ledgerEngine.ts';
import { checkSlidingRateLimit, sanitizePlainText } from '../securityEngine.ts';
import {
  defaultInstantWithdrawalEngine,
  type InstantWithdrawalEngine,
} from './instantWithdrawalEngine.ts';

interface AuthReq extends Request {
  authUser?: {
    uid: string;
    email: string;
    emailVerified: boolean;
    idToken: string;
  };
}

export interface InstantWithdrawalRouterDeps {
  requireAuth: RequestHandler;
  requireAdmin: RequestHandler;
  resolveAdminRole: (user: { uid: string; email: string; idToken: string }) => Promise<AdminRole | null>;
  engine?: InstantWithdrawalEngine;
}

const ADMIN_CONFIG_ROLES = new Set<AdminRole>(['SUPER_ADMIN', 'FINANCE_MANAGER']);
const EMERGENCY_ROLES = new Set<AdminRole>(['SUPER_ADMIN', 'FINANCE_MANAGER', 'COMPLIANCE_OFFICER', 'OPERATIONS_MANAGER']);

export function createInstantWithdrawalRouter(deps: InstantWithdrawalRouterDeps) {
  const router = express.Router();
  const engine = deps.engine ?? defaultInstantWithdrawalEngine;

  // ---------------------------------------------------------------------------
  // USER ROUTES (/api/usdt/instant-withdraw/*)
  // ---------------------------------------------------------------------------

  router.get('/usdt/instant-withdraw/meta', deps.requireAuth, (req: AuthReq, res: Response) => {
    const uid = req.authUser!.uid;
    const cfg = engine.getConfig();
    const signer = engine.getSignerStatus();
    const bal = engine.getUserBalance(uid);
    return res.json({
      ok: true,
      network: cfg.network,
      autoWithdrawalEnabled: cfg.autoWithdrawalEnabled && !cfg.emergencyStop,
      external_withdrawals_enabled: cfg.autoWithdrawalEnabled,
      external_withdrawals_emergency_stop: cfg.emergencyStop,
      emergencyStop: cfg.emergencyStop,
      withdrawalStatusMessageAr: cfg.emergencyStop
        ? 'تم تفعيل الإيقاف الطارئ للسحوبات الخارجية. تم إيقاف قبول وإرسال الطلبات الجديدة مع استمرار مراقبة العمليات المبثوثة على الشبكة.'
        : cfg.autoWithdrawalEnabled
          ? 'السحب الخارجي USDT مفعّل، وتُنفذ العمليات تلقائياً بعد اجتياز فحوص الأمان والسيولة والحدود.'
          : 'السحب الخارجي بعملة USDT غير مفعّل حالياً من لوحة الإدارة.',
      signerStatus: signer.status,
      signerReasonAr: signer.reasonAr,
      minWithdrawalMicro: cfg.minWithdrawalMicro,
      maxWithdrawalMicro: cfg.maxWithdrawalMicro,
      dailyUserLimitMicro: cfg.dailyUserLimitMicro,
      networkFeeMicro: cfg.networkFeeMicro,
      serviceFeeMicro: cfg.serviceFeeMicro,
      requiredConfirmations: cfg.requiredConfirmations,
      balance: bal,
    });
  });

  router.post('/usdt/instant-withdraw/quote', deps.requireAuth, (req: Request, res: Response) => {
    try {
      const amountUsdt = String(req.body?.amountUsdt || '').trim();
      const quote = engine.quote(amountUsdt);
      return res.json({ ok: true, quote });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر حساب رسوم السحب الفوري',
      });
    }
  });

  router.post('/usdt/instant-withdraw', deps.requireAuth, async (req: AuthReq, res: Response) => {
    try {
      const uid = req.authUser!.uid;
      const rate = checkSlidingRateLimit(`iwd:${uid}`, 8, 60_000);
      if (!rate.allowed) {
        return res.status(429).json({
          ok: false,
          error: `يرجى الانتظار ${rate.retryAfterSec} ثانية قبل إرسال طلب سحب جديد`,
        });
      }

      const destinationAddress = String(req.body?.destinationAddress || '').trim();
      const amountUsdt = String(req.body?.amountUsdt || '').trim();
      const idempotencyKey = sanitizePlainText(req.body?.idempotencyKey, 128);
      const userDisplayName = sanitizePlainText(req.body?.userDisplayName, 120);
      const confirmedByUser = req.body?.confirmedByUser === true;

      const result = await engine.executeInstantWithdrawal({
        userId: uid,
        userDisplayName,
        destinationAddress,
        amountUsdt,
        network: req.body?.network === 'mainnet' || req.body?.network === 'nile' ? req.body.network : 'TRON_TRC20',
        idempotencyKey,
        confirmedByUser,
      });

      const blocked = result.withdrawal.status === 'SECURITY_BLOCKED' || result.withdrawal.status === 'FAILED';
      return res.status(blocked ? 422 : 200).json({
        ok: !blocked,
        ...result,
      });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر تنفيذ طلب السحب الفوري',
      });
    }
  });

  router.get('/usdt/instant-withdraw/history', deps.requireAuth, (req: AuthReq, res: Response) => {
    return res.json({
      ok: true,
      withdrawals: engine.getUserHistory(req.authUser!.uid),
    });
  });

  router.get('/usdt/instant-withdraw/notifications', deps.requireAuth, (req: AuthReq, res: Response) => {
    return res.json({
      ok: true,
      notifications: engine.getUserNotifications(req.authUser!.uid),
    });
  });

  // ---------------------------------------------------------------------------
  // ADMIN ROUTES (/api/admin/usdt/instant-withdraw/*)
  // ---------------------------------------------------------------------------

  const requireAdminRole = (allowed: Set<AdminRole>) =>
    async (req: AuthReq, res: Response, next: NextFunction) => {
      const role = await deps.resolveAdminRole(req.authUser!);
      if (!role || !allowed.has(role)) {
        return res.status(403).json({
          ok: false,
          error: 'صلاحيتك لا تسمح بتنفيذ هذا الإجراء على إعدادات السحب التلقائي',
        });
      }
      (req as AuthReq & { resolvedRole?: AdminRole }).resolvedRole = role;
      return next();
    };

  router.get('/admin/usdt/instant-withdraw/dashboard', deps.requireAdmin, (_req: Request, res: Response) => {
    return res.json({ ok: true, ...engine.getAdminDashboard() });
  });

  router.put(
    '/admin/usdt/instant-withdraw/config',
    deps.requireAdmin,
    requireAdminRole(ADMIN_CONFIG_ROLES),
    async (req: AuthReq, res: Response) => {
      try {
        const role = (req as AuthReq & { resolvedRole?: AdminRole }).resolvedRole || 'FINANCE_MANAGER';
        const body = req.body ?? {};
        const updated = await engine.updateConfig(
          {
            autoWithdrawalEnabled: body.autoWithdrawalEnabled,
            emergencyStop: body.emergencyStop,
            network: body.network,
            minWithdrawalMicro: body.minWithdrawalMicro,
            maxWithdrawalMicro: body.maxWithdrawalMicro,
            dailyUserLimitMicro: body.dailyUserLimitMicro,
            dailyTreasuryLimitMicro: body.dailyTreasuryLimitMicro,
            networkFeeMicro: body.networkFeeMicro,
            serviceFeeMicro: body.serviceFeeMicro,
            liquidityReserveRatioBps: body.liquidityReserveRatioBps,
            requiredConfirmations: body.requiredConfirmations,
            nileTestsPassed: body.nileTestsPassed,
            controlledProdTestPassed: body.controlledProdTestPassed,
            securityReviewCompleted: body.securityReviewCompleted,
          },
          req.authUser!.uid,
          role
        );
        return res.json({ ok: true, config: updated, readiness: engine.getProductionReadiness() });
      } catch (err) {
        return res.status(400).json({
          ok: false,
          error: err instanceof Error ? err.message : 'تعذر تحديث إعدادات السحب التلقائي',
        });
      }
    }
  );

  router.post(
    '/admin/usdt/instant-withdraw/emergency-stop',
    deps.requireAdmin,
    requireAdminRole(EMERGENCY_ROLES),
    async (req: AuthReq, res: Response) => {
      const role = (req as AuthReq & { resolvedRole?: AdminRole }).resolvedRole || 'SUPER_ADMIN';
      const enabled = Boolean(req.body?.enabled);
      const reason = sanitizePlainText(req.body?.reason, 200);
      const config = await engine.setEmergencyStop(enabled, req.authUser!.uid, role, reason);
      return res.json({ ok: true, config });
    }
  );

  router.post(
    '/admin/usdt/instant-withdraw/blocked-addresses',
    deps.requireAdmin,
    requireAdminRole(EMERGENCY_ROLES),
    async (req: AuthReq, res: Response) => {
      try {
        const role = (req as AuthReq & { resolvedRole?: AdminRole }).resolvedRole || 'SUPER_ADMIN';
        const address = String(req.body?.address || '').trim();
        const blockedAddresses = await engine.addBlockedAddress(address, req.authUser!.uid, role);
        return res.json({ ok: true, blockedAddresses });
      } catch (err) {
        return res.status(400).json({
          ok: false,
          error: err instanceof Error ? err.message : 'تعذر إضافة العنوان المحظور',
        });
      }
    }
  );

  router.delete(
    '/admin/usdt/instant-withdraw/blocked-addresses/:address',
    deps.requireAdmin,
    requireAdminRole(EMERGENCY_ROLES),
    async (req: AuthReq, res: Response) => {
      const role = (req as AuthReq & { resolvedRole?: AdminRole }).resolvedRole || 'SUPER_ADMIN';
      const blockedAddresses = await engine.removeBlockedAddress(req.params.address, req.authUser!.uid, role);
      return res.json({ ok: true, blockedAddresses });
    }
  );

  router.post(
    '/admin/usdt/instant-withdraw/:id/track',
    deps.requireAdmin,
    async (req: Request, res: Response) => {
      try {
        const withdrawal = await engine.trackConfirmation(req.params.id);
        return res.json({ ok: true, withdrawal });
      } catch (err) {
        return res.status(400).json({
          ok: false,
          error: err instanceof Error ? err.message : 'تعذر فحص حالة المعاملة',
        });
      }
    }
  );

  return router;
}
