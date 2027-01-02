import express, { type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import type { AdminRole } from '../src/lib/ledgerEngine.ts';
import { getTreasuryWalletConfig, resolveActiveTronNetwork, type TronEnvNetwork } from './config/tron.config.ts';
import { checkSlidingRateLimit, sanitizePlainText } from './securityEngine.ts';
import { getSignerHealth } from './services/signer/signer.health.ts';
import { getTreasuryLiveBalance } from './services/treasury/treasury.balance.ts';
import { treasuryOwnershipService } from './services/treasury/treasury.ownership.ts';
import {
  generateTreasuryReconciliationReport,
  traceLedgerReference,
} from './services/treasury/treasury.reconciliation.ts';
import { getTreasuryWalletOverview } from './services/treasury/treasury.wallet.ts';
import { tronContractService } from './services/tron/tron.contract.ts';
import { getTronFullHealth } from './services/tron/tron.health.ts';
import { sharedExternalWithdrawalConfig } from './services/withdrawals/externalWithdrawalConfig.ts';
import { evaluateWithdrawalToggleState, WITHDRAWAL_LITERAL_MESSAGES } from './services/withdrawals/withdrawal.policy.ts';
import { defaultInstantWithdrawalEngine } from './tron/instantWithdrawalEngine.ts';
import { tronAddressValidator } from './tron/tronCore.ts';
import { defaultUsdtCustodialEngine } from './usdtCustodialEngine.ts';
import { parseUsdtToMicro } from '../src/lib/usdtUtils.ts';

interface AuthReq extends Request {
  authUser?: {
    uid: string;
    email: string;
    emailVerified: boolean;
    idToken: string;
  };
}

export interface TronTreasuryMasterRouterDeps {
  requireAuth: RequestHandler;
  requireAdmin: RequestHandler;
  resolveAdminRole: (user: { uid: string; email: string; idToken: string }) => Promise<AdminRole | null>;
}

const WITHDRAWAL_ADMIN_ROLES = new Set<AdminRole>(['SUPER_ADMIN', 'FINANCE_MANAGER']);
const EMERGENCY_ROLES = new Set<AdminRole>(['SUPER_ADMIN', 'FINANCE_MANAGER', 'COMPLIANCE_OFFICER', 'OPERATIONS_MANAGER']);

function parseNet(raw: unknown): TronEnvNetwork {
  if (raw === 'mainnet') return 'mainnet';
  if (raw === 'nile') return 'nile';
  return defaultInstantWithdrawalEngine.getConfig().network || resolveActiveTronNetwork();
}

export function createTronTreasuryMasterRouter(deps: TronTreasuryMasterRouterDeps) {
  const router = express.Router();

  const requireRole = (allowed: Set<AdminRole>) =>
    async (req: AuthReq, res: Response, next: NextFunction) => {
      const role = await deps.resolveAdminRole(req.authUser!);
      if (!role || !allowed.has(role)) {
        return res.status(403).json({
          ok: false,
          error: 'صلاحيتك لا تسمح بتنفيذ هذا الإجراء على خزينة TRON.',
        });
      }
      (req as AuthReq & { resolvedRole?: AdminRole }).resolvedRole = role;
      return next();
    };

  // GET /api/tron/network
  router.get('/tron/network', deps.requireAdmin, (req: Request, res: Response) => {
    const net = parseNet(req.query.network);
    const cfg = getTreasuryWalletConfig(net);
    return res.json({
      ok: true,
      network: net,
      rpcUrl: net === 'mainnet' ? 'https://api.trongrid.io' : 'https://nile.trongrid.io',
      explorerUrl: net === 'mainnet' ? 'https://tronscan.org' : 'https://nile.tronscan.org',
      isTestnet: net === 'nile',
      usdtContractConfigured: cfg.usdtContractConfigured,
      usdtContractAddress: cfg.usdtContractAddress || null,
    });
  });

  // GET /api/tron/treasury
  router.get('/tron/treasury', deps.requireAdmin, async (req: Request, res: Response) => {
    const net = parseNet(req.query.network);
    const overview = getTreasuryWalletOverview(net);
    let liveBalance = null;
    if (req.query.live !== 'false') {
      try {
        liveBalance = await getTreasuryLiveBalance(net);
      } catch {
        liveBalance = null;
      }
    }
    return res.json({ ok: true, treasury: overview, liveBalance });
  });

  // GET /api/tron/contract/verify
  router.get('/tron/contract/verify', deps.requireAdmin, async (req: Request, res: Response) => {
    const net = parseNet(req.query.network);
    const cfg = getTreasuryWalletConfig(net);
    const candidate =
      typeof req.query.contract === 'string' && req.query.contract.trim()
        ? req.query.contract.trim()
        : cfg.usdtContractAddress || undefined;
    const result = await tronContractService.verifyOfficialUsdtContract({
      network: net,
      contractAddress: candidate,
    });
    return res.json({
      ok: result.isTrc20Verified,
      statusLabel: result.contractGateStatus,
      contractGateStatus: result.contractGateStatus,
      result,
    });
  });

  // GET /api/tron/signer/health
  router.get('/tron/signer/health', deps.requireAdmin, (_req: Request, res: Response) => {
    return res.json({ ok: true, ...getSignerHealth() });
  });

  // POST /api/tron/ownership/challenge
  router.post('/tron/ownership/challenge', deps.requireAdmin, (req: Request, res: Response) => {
    const net = parseNet(req.body?.network);
    const cfg = getTreasuryWalletConfig(net);
    const address = String(req.body?.address || cfg.treasuryWalletAddress).trim();
    if (!tronAddressValidator.isValid(address)) {
      return res.status(400).json({ ok: false, error: 'عنوان TRON غير صالح' });
    }
    return res.json({ ok: true, challenge: treasuryOwnershipService.createChallenge(address, net) });
  });

  // POST /api/tron/ownership/verify
  router.post('/tron/ownership/verify', deps.requireAdmin, (req: Request, res: Response) => {
    const nonce = String(req.body?.nonce || '').trim();
    const signatureHex = String(req.body?.signatureHex || req.body?.signature || '').trim();
    const expectedAddress = typeof req.body?.address === 'string' ? req.body.address.trim() : undefined;
    if (!nonce || !signatureHex) {
      return res.status(400).json({ ok: false, error: 'nonce والتوقيع مطلوبان' });
    }
    const check = treasuryOwnershipService.verifySignature({ nonce, signatureHex, expectedAddress });
    if (!check.verified) return res.status(400).json({ ok: false, ...check });
    return res.json({ ok: true, ...check, noteAr: 'تم إثبات ملكية العنوان دون تنفيذ أي تحويل مالي.' });
  });

  // GET /api/admin/tron/withdrawals/settings
  router.get('/admin/tron/withdrawals/settings', deps.requireAdmin, async (req: Request, res: Response) => {
    const net = parseNet(req.query.network);
    const toggle = evaluateWithdrawalToggleState(defaultInstantWithdrawalEngine);
    const dash = defaultInstantWithdrawalEngine.getAdminDashboard();
    const [health, reconciliation] = await Promise.all([
      getTronFullHealth(net).catch(() => null),
      generateTreasuryReconciliationReport(net, { fetchLiveOnChain: req.query.live !== 'false' }).catch(() => null),
    ]);
    return res.json({
      ok: true,
      network: net,
      buttonState: toggle.buttonState,
      isReady: toggle.isReady,
      messageAr: toggle.messageAr,
      missing: toggle.missing,
      external_withdrawals_enabled: toggle.external_withdrawals_enabled,
      external_withdrawals_emergency_stop: toggle.external_withdrawals_emergency_stop,
      effectiveEnabled: toggle.effectiveEnabled,
      approvalPolicy: toggle.approvalPolicy,
      approvalPolicyDescriptionAr: toggle.approvalPolicyDescriptionAr,
      monitorBroadcastedWhenDisabled: toggle.monitorBroadcastedWhenDisabled,
      requireVerifiedFundingSource: toggle.requireVerifiedFundingSource,
      settings: toggle.config,
      readiness: toggle.readiness,
      stats: dash.stats,
      lastTxId: dash.withdrawals.find((w) => w.txHash)?.txHash || null,
      health,
      reconciliation,
      treasury: getTreasuryWalletOverview(net),
      signer: getSignerHealth(),
    });
  });

  // GET /api/admin/tron/reconciliation
  router.get('/admin/tron/reconciliation', deps.requireAdmin, async (req: Request, res: Response) => {
    try {
      const net = parseNet(req.query.network);
      const report = await generateTreasuryReconciliationReport(net, {
        fetchLiveOnChain: req.query.live !== 'false',
      });
      return res.json({ ok: true, report });
    } catch (err) {
      return res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر إنشاء تقرير المطابقة المحاسبية',
      });
    }
  });

  // GET /api/admin/tron/accounting/trace/:reference
  router.get('/admin/tron/accounting/trace/:reference', deps.requireAdmin, (req: Request, res: Response) => {
    const ref = sanitizePlainText(req.params.reference, 80);
    if (!ref) return res.status(400).json({ ok: false, error: 'رقم المرجع مطلوب' });
    const trace = traceLedgerReference(ref);
    return res.json({ ok: true, trace });
  });

  // POST /api/admin/tron/accounting/corrective-adjustment
  router.post(
    '/admin/tron/accounting/corrective-adjustment',
    deps.requireAdmin,
    requireRole(WITHDRAWAL_ADMIN_ROLES),
    async (req: AuthReq, res: Response) => {
      try {
        const role = (req as AuthReq & { resolvedRole?: AdminRole }).resolvedRole || 'FINANCE_MANAGER';
        const userId = sanitizePlainText(req.body?.userId, 120);
        const direction = req.body?.direction === 'CREDIT_USER' ? 'CREDIT_USER' : 'DEBIT_USER';
        const amountUsdt = String(req.body?.amountUsdt || '').trim();
        const reason = sanitizePlainText(req.body?.reason, 240);
        const relatedReference = sanitizePlainText(req.body?.relatedReference, 80) || undefined;
        const net = parseNet(req.body?.network);
        const referenceNumber = `ADJ-${new Date().toISOString().slice(2, 10).replace(/-/g, '')}-${Math.random().toString(16).slice(2, 8).toUpperCase()}`;

        const amountMicro = parseUsdtToMicro(amountUsdt).toString();
        const result = await defaultUsdtCustodialEngine.postCorrectiveAdjustment({
          userId,
          direction,
          amountMicro,
          referenceNumber,
          relatedReference,
          reason,
          actorUserId: req.authUser!.uid,
          actorRole: role,
          networkCode: net === 'mainnet' ? 'TRON_MAINNET' : 'TRON_NILE',
        });
        return res.json({ ok: true, referenceNumber, ...result });
      } catch (err) {
        return res.status(400).json({
          ok: false,
          error: err instanceof Error ? err.message : 'تعذر تسجيل القيد التصحيحي',
        });
      }
    }
  );

  // PATCH /api/admin/tron/withdrawals/settings
  router.patch(
    '/admin/tron/withdrawals/settings',
    deps.requireAdmin,
    requireRole(WITHDRAWAL_ADMIN_ROLES),
    async (req: AuthReq, res: Response) => {
      try {
        const role = (req as AuthReq & { resolvedRole?: AdminRole }).resolvedRole || 'FINANCE_MANAGER';
        const updated = await defaultInstantWithdrawalEngine.updateConfig(req.body ?? {}, req.authUser!.uid, role);
        const toggle = evaluateWithdrawalToggleState(defaultInstantWithdrawalEngine);
        return res.json({ ok: true, settings: updated, ...toggle });
      } catch (err) {
        return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر تحديث الإعدادات' });
      }
    }
  );

  // POST /api/admin/tron/withdrawals/enable
  router.post(
    '/admin/tron/withdrawals/enable',
    deps.requireAdmin,
    requireRole(WITHDRAWAL_ADMIN_ROLES),
    async (req: AuthReq, res: Response) => {
      const role = (req as AuthReq & { resolvedRole?: AdminRole }).resolvedRole || 'FINANCE_MANAGER';
      const evalState = evaluateWithdrawalToggleState(defaultInstantWithdrawalEngine);
      if (evalState.config.emergencyStop) {
        return res.status(409).json({
          ok: false,
          buttonState: 'EMERGENCY_STOP',
          error: 'يجب رفع الإيقاف الطارئ أولاً قبل إعادة التفعيل.',
        });
      }
      if (!evalState.isReady) {
        return res.status(409).json({
          ok: false,
          buttonState: 'BLOCKED_NOT_READY',
          missing: evalState.missing,
          messageAr: WITHDRAWAL_LITERAL_MESSAGES.NOT_READY,
          error: WITHDRAWAL_LITERAL_MESSAGES.NOT_READY,
        });
      }
      const updated = await defaultInstantWithdrawalEngine.updateConfig(
        { autoWithdrawalEnabled: true },
        req.authUser!.uid,
        role
      );
      return res.json({
        ok: true,
        buttonState: 'ENABLED',
        external_withdrawals_enabled: true,
        external_withdrawals_emergency_stop: false,
        messageAr: WITHDRAWAL_LITERAL_MESSAGES.ENABLED,
        settings: updated,
      });
    }
  );

  // POST /api/admin/tron/withdrawals/disable
  router.post(
    '/admin/tron/withdrawals/disable',
    deps.requireAdmin,
    requireRole(WITHDRAWAL_ADMIN_ROLES),
    async (req: AuthReq, res: Response) => {
      const role = (req as AuthReq & { resolvedRole?: AdminRole }).resolvedRole || 'FINANCE_MANAGER';
      const updated = await defaultInstantWithdrawalEngine.updateConfig(
        { autoWithdrawalEnabled: false },
        req.authUser!.uid,
        role
      );
      const policy = sharedExternalWithdrawalConfig.get();
      return res.json({
        ok: true,
        buttonState: 'DISABLED',
        external_withdrawals_enabled: policy.external_withdrawals_enabled,
        external_withdrawals_emergency_stop: policy.external_withdrawals_emergency_stop,
        messageAr: WITHDRAWAL_LITERAL_MESSAGES.DISABLED,
        settings: updated,
      });
    }
  );

  // POST /api/admin/tron/withdrawals/emergency-stop
  router.post(
    '/admin/tron/withdrawals/emergency-stop',
    deps.requireAdmin,
    requireRole(EMERGENCY_ROLES),
    async (req: AuthReq, res: Response) => {
      const role = (req as AuthReq & { resolvedRole?: AdminRole }).resolvedRole || 'SUPER_ADMIN';
      const enabled = req.body?.enabled !== false;
      const reason = sanitizePlainText(req.body?.reason, 200);
      const updated = await defaultInstantWithdrawalEngine.setEmergencyStop(enabled, req.authUser!.uid, role, reason);
      const evalAfter = evaluateWithdrawalToggleState(defaultInstantWithdrawalEngine);
      return res.json({
        ok: true,
        buttonState: evalAfter.buttonState,
        external_withdrawals_enabled: evalAfter.external_withdrawals_enabled,
        external_withdrawals_emergency_stop: evalAfter.external_withdrawals_emergency_stop,
        messageAr: enabled
          ? WITHDRAWAL_LITERAL_MESSAGES.EMERGENCY_STOP
          : WITHDRAWAL_LITERAL_MESSAGES.NOT_READY,
        settings: updated,
      });
    }
  );

  // GET /api/admin/tron/withdrawals/readiness
  router.get('/admin/tron/withdrawals/readiness', deps.requireAdmin, (_req: Request, res: Response) => {
    return res.json({ ok: true, ...evaluateWithdrawalToggleState(defaultInstantWithdrawalEngine) });
  });

  // GET /api/admin/tron/withdrawals
  router.get('/admin/tron/withdrawals', deps.requireAdmin, (_req: Request, res: Response) => {
    const dash = defaultInstantWithdrawalEngine.getAdminDashboard();
    return res.json({ ok: true, stats: dash.stats, withdrawals: dash.withdrawals, auditLogs: dash.auditLogs });
  });

  // POST /api/withdrawals/usdt/quote
  router.post('/withdrawals/usdt/quote', deps.requireAuth, (req: Request, res: Response) => {
    try {
      const quote = defaultInstantWithdrawalEngine.quote(String(req.body?.amountUsdt || '').trim());
      return res.json({ ok: true, quote });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر حساب الرسوم' });
    }
  });

  // POST /api/withdrawals/usdt/create
  router.post('/withdrawals/usdt/create', deps.requireAuth, async (req: AuthReq, res: Response) => {
    try {
      const uid = req.authUser!.uid;
      const rate = checkSlidingRateLimit(`wd_usdt:${uid}`, 8, 60_000);
      if (!rate.allowed) {
        return res.status(429).json({ ok: false, error: `يرجى الانتظار ${rate.retryAfterSec} ثانية` });
      }
      const result = await defaultInstantWithdrawalEngine.executeInstantWithdrawal({
        userId: uid,
        userDisplayName: sanitizePlainText(req.body?.userDisplayName, 120),
        destinationAddress: String(req.body?.destinationAddress || '').trim(),
        amountUsdt: String(req.body?.amountUsdt || '').trim(),
        network: req.body?.network === 'mainnet' || req.body?.network === 'nile' ? req.body.network : 'TRON_TRC20',
        idempotencyKey: sanitizePlainText(req.body?.idempotencyKey, 128),
        confirmedByUser: req.body?.confirmedByUser === true,
      });
      const blocked = result.withdrawal.status === 'SECURITY_BLOCKED' || result.withdrawal.status === 'FAILED';
      return res.status(blocked ? 422 : 200).json({ ok: !blocked, ...result });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر إنشاء طلب السحب' });
    }
  });

  // GET /api/withdrawals/usdt/:id
  router.get('/withdrawals/usdt/:id', deps.requireAuth, (req: AuthReq, res: Response) => {
    const uid = req.authUser!.uid;
    const found = defaultInstantWithdrawalEngine.getUserHistory(uid).find((w) => w.id === req.params.id);
    if (!found) return res.status(404).json({ ok: false, error: 'طلب السحب غير موجود' });
    return res.json({ ok: true, withdrawal: found });
  });

  return router;
}
