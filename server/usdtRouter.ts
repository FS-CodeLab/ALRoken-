import express, { type Request, type RequestHandler, type Response } from 'express';
import crypto from 'node:crypto';
import type { AdminRole } from '../src/lib/ledgerEngine.ts';
import { isValidTronAddress, validateTronXpub } from './tronCrypto.ts';
import { defaultUsdtCustodialEngine, USDT_VAULT_ENTRY_ID, type UsdtCustodialEngine } from './usdtCustodialEngine.ts';
import { checkSlidingRateLimit, sanitizePlainText, setVaultSecret } from './securityEngine.ts';
import { EXTERNAL_WITHDRAWAL_MESSAGES_AR } from './services/withdrawals/externalWithdrawalConfig.ts';
import { TRON_NETWORK_META, type TronNetworkCode } from '../src/lib/usdtUtils.ts';

interface AuthReq extends Request {
  authUser?: {
    uid: string;
    email: string;
    emailVerified: boolean;
    idToken: string;
  };
}

export function createUsdtRouter(deps: {
  requireAuth: RequestHandler;
  requireAdmin: RequestHandler;
  resolveAdminRole: (user: { uid: string; email: string; idToken: string }) => Promise<AdminRole | null>;
  engine?: UsdtCustodialEngine;
}) {
  const router = express.Router();
  const engine = deps.engine || defaultUsdtCustodialEngine;

  // ---------------------------------------------------------------------------
  // CITIZEN / AUTHENTICATED USER ROUTES (/api/usdt/*)
  // ---------------------------------------------------------------------------

  // Public metadata (contract addresses, active network, fee schedule — zero secrets)
  router.get('/usdt/meta', (_req, res) => {
    const net = engine.getActiveNetwork();
    const settings = engine.getNetworkSettings(net);
    return res.json({
      ok: true,
      assetCode: 'USDT',
      decimals: 6,
      activeNetwork: net,
      networkMeta: TRON_NETWORK_META[net],
      tokenContractAddress: settings.tokenContractAddress,
      tronscanBaseUrl: settings.tronscanBaseUrl,
      depositsEnabled: settings.depositsEnabled,
      withdrawalsEnabled: settings.withdrawalsEnabled && !settings.emergencyWithdrawalStop,
      external_withdrawals_enabled: settings.withdrawalsEnabled,
      external_withdrawals_emergency_stop: settings.emergencyWithdrawalStop,
      withdrawalStatusMessageAr: settings.emergencyWithdrawalStop
        ? EXTERNAL_WITHDRAWAL_MESSAGES_AR.EMERGENCY_STOP_ACTIVE
        : settings.withdrawalsEnabled
          ? EXTERNAL_WITHDRAWAL_MESSAGES_AR.ENABLED_READY
          : EXTERNAL_WITHDRAWAL_MESSAGES_AR.DISABLED_OR_NOT_READY,
      internalTransfersEnabled: settings.internalTransfersEnabled,
      emergencyWithdrawalStop: settings.emergencyWithdrawalStop,
      requiredConfirmations: settings.requiredConfirmations,
      minDepositMicro: settings.minDepositMicro,
      minWithdrawalMicro: settings.minWithdrawalMicro,
      maxWithdrawalMicro: settings.maxWithdrawalMicro,
      dailyWithdrawalLimitMicro: settings.dailyWithdrawalLimitMicro,
      networkFeeMicro: settings.networkFeeMicro,
      serviceFeeMicro: settings.serviceFeeMicro,
      serviceFeeBps: settings.serviceFeeBps,
      custody: engine.getPublicCustodyStatus(),
    });
  });

  // Auto-provision user's USDT account + unique immutable TRC20 deposit address
  router.get('/usdt/account', deps.requireAuth, async (req: AuthReq, res: Response) => {
    try {
      const uid = req.authUser!.uid;
      const net = engine.getActiveNetwork();
      const [ensured, settings] = [
        await engine.ensureAccountAndAddress(uid, net),
        engine.getNetworkSettings(net),
      ];
      return res.json({
        ok: true,
        account: ensured.account,
        depositAddress: ensured.depositAddress,
        custodyMode: ensured.custodyMode,
        derivationError: ensured.derivationError,
        activeNetwork: net,
        networkMeta: TRON_NETWORK_META[net],
        tokenContractAddress: settings.tokenContractAddress,
        depositsEnabled: settings.depositsEnabled,
        withdrawalsEnabled: settings.withdrawalsEnabled && !settings.emergencyWithdrawalStop,
        external_withdrawals_enabled: settings.withdrawalsEnabled,
        external_withdrawals_emergency_stop: settings.emergencyWithdrawalStop,
        withdrawalStatusMessageAr: settings.emergencyWithdrawalStop
          ? EXTERNAL_WITHDRAWAL_MESSAGES_AR.EMERGENCY_STOP_ACTIVE
          : settings.withdrawalsEnabled
            ? EXTERNAL_WITHDRAWAL_MESSAGES_AR.ENABLED_READY
            : EXTERNAL_WITHDRAWAL_MESSAGES_AR.DISABLED_OR_NOT_READY,
        internalTransfersEnabled: settings.internalTransfersEnabled,
        emergencyWithdrawalStop: settings.emergencyWithdrawalStop,
        requiredConfirmations: settings.requiredConfirmations,
        minDepositMicro: settings.minDepositMicro,
        minWithdrawalMicro: settings.minWithdrawalMicro,
        maxWithdrawalMicro: settings.maxWithdrawalMicro,
        dailyWithdrawalLimitMicro: settings.dailyWithdrawalLimitMicro,
        networkFeeMicro: settings.networkFeeMicro,
        serviceFeeMicro: settings.serviceFeeMicro,
        serviceFeeBps: settings.serviceFeeBps,
      });
    } catch (err) {
      return res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر تحميل حساب USDT',
      });
    }
  });

  // Sync caller directory metadata for internal USDT transfers
  router.post('/usdt/directory/sync', deps.requireAuth, async (req: AuthReq, res: Response) => {
    try {
      const uid = req.authUser!.uid;
      const accountNumber = sanitizePlainText(req.body?.accountNumber, 40);
      const username = sanitizePlainText(req.body?.username, 50);
      const displayName = sanitizePlainText(req.body?.displayName, 120);
      const phoneRaw = String(req.body?.phoneE164 || '').replace(/\D/g, '');
      const kycStatus = sanitizePlainText(req.body?.kycStatus, 30);
      if (!accountNumber || !displayName) {
        return res.status(400).json({ ok: false, error: 'بيانات الحساب الأساسية مطلوبة للمزامنة' });
      }
      await engine.upsertDirectoryEntry({
        userId: uid,
        accountNumber,
        username,
        displayName,
        phoneHash: phoneRaw.length >= 8 ? crypto.createHash('sha256').update(phoneRaw).digest('hex') : undefined,
        phoneMasked: phoneRaw.length >= 7 ? `${phoneRaw.slice(0, 4)}****${phoneRaw.slice(-3)}` : undefined,
        kycStatus,
      });
      return res.json({ ok: true });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر مزامنة الدليل',
      });
    }
  });

  // Real Base58Check address validation endpoint
  router.post('/usdt/validate-address', deps.requireAuth, (req: Request, res: Response) => {
    const address = String(req.body?.address || '').trim();
    const valid = isValidTronAddress(address);
    return res.json({
      ok: true,
      valid,
      address,
      network: 'TRON_TRC20',
      error: valid ? undefined : 'عنوان TRON غير صالح أو فشل فحص Base58Check',
    });
  });

  // User transaction, deposit & withdrawal history
  router.get('/usdt/transactions', deps.requireAuth, (req: AuthReq, res: Response) => {
    const uid = req.authUser!.uid;
    return res.json({
      ok: true,
      activeNetwork: engine.getActiveNetwork(),
      transactions: engine.getUserTransactions(uid),
      deposits: engine.getUserDeposits(uid),
      withdrawals: engine.getUserWithdrawals(uid),
    });
  });

  // Trigger an on-chain deposit check for the active network (rate-limited)
  router.post('/usdt/deposits/scan', deps.requireAuth, async (req: AuthReq, res: Response) => {
    const uid = req.authUser!.uid;
    const rate = checkSlidingRateLimit(`usdt_scan:${uid}`, 6, 60_000);
    if (!rate.allowed) {
      return res.status(429).json({
        ok: false,
        error: `يرجى الانتظار ${rate.retryAfterSec} ثانية قبل إعادة الفحص`,
      });
    }
    const result = await engine.scanDepositsOnChain();
    return res.json({ ok: true, ...result });
  });

  // Lookup internal RUKN recipient for fee-free internal USDT transfer
  router.post('/usdt/internal/lookup', deps.requireAuth, (req: AuthReq, res: Response) => {
    const query = sanitizePlainText(req.body?.query, 100);
    if (!query) {
      return res.status(400).json({ ok: false, error: 'أدخل رقم الحساب أو الهاتف أو اسم المستخدم' });
    }
    const recipient = engine.findInternalRecipient(query, req.authUser!.uid);
    if (!recipient) {
      return res.status(404).json({ ok: false, error: 'لم يتم العثور على مستلم مطابق في محفظة الركن' });
    }
    return res.json({ ok: true, recipient });
  });

  // Execute atomic double-entry internal USDT transfer (0 network fee)
  router.post('/usdt/internal/transfer', deps.requireAuth, async (req: AuthReq, res: Response) => {
    try {
      const uid = req.authUser!.uid;
      const rate = checkSlidingRateLimit(`usdt_int:${uid}`, 15, 60_000);
      if (!rate.allowed) {
        return res.status(429).json({ ok: false, error: 'تم تجاوز حد التحويلات المؤقت' });
      }
      const recipientUserId = sanitizePlainText(req.body?.recipientUserId, 128);
      const amountUsdt = String(req.body?.amountUsdt || '').trim();
      const idempotencyKey = sanitizePlainText(req.body?.idempotencyKey, 128);
      const note = sanitizePlainText(req.body?.note, 180);
      const senderDisplayName = sanitizePlainText(req.body?.senderDisplayName, 120);
      const recipientDisplayName = sanitizePlainText(req.body?.recipientDisplayName, 120);

      if (!recipientUserId) {
        return res.status(400).json({ ok: false, error: 'معرّف المستلم مطلوب' });
      }
      const result = await engine.executeInternalTransfer({
        senderUserId: uid,
        senderDisplayName,
        recipientUserId,
        recipientDisplayName,
        amountUsdt,
        idempotencyKey,
        note,
      });
      return res.json({ ok: true, ...result });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر تنفيذ التحويل الداخلي',
      });
    }
  });

  // Calculate withdrawal fee quote strictly in BigInt micro-USDT
  router.post('/usdt/withdrawals/quote', deps.requireAuth, (req: Request, res: Response) => {
    try {
      const amountUsdt = String(req.body?.amountUsdt || '').trim();
      const quote = engine.quoteWithdrawalFees(amountUsdt);
      return res.json({ ok: true, quote });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر حساب رسوم السحب',
      });
    }
  });

  // Submit external TRC20 withdrawal request (server locks balance atomically)
  router.post('/usdt/withdrawals', deps.requireAuth, async (req: AuthReq, res: Response) => {
    try {
      const uid = req.authUser!.uid;
      const rate = checkSlidingRateLimit(`usdt_wd:${uid}`, 8, 60_000);
      if (!rate.allowed) {
        return res.status(429).json({ ok: false, error: 'تم تجاوز حد طلبات السحب المؤقت' });
      }
      const destinationAddress = String(req.body?.destinationAddress || '').trim();
      const amountUsdt = String(req.body?.amountUsdt || '').trim();
      const idempotencyKey = sanitizePlainText(req.body?.idempotencyKey, 128);
      const userDisplayName = sanitizePlainText(req.body?.userDisplayName, 120);
      const kycVerified = req.body?.kycVerified === true;

      const result = await engine.requestWithdrawal({
        userId: uid,
        userDisplayName,
        kycVerified,
        destinationAddress,
        amountUsdt,
        idempotencyKey,
      });
      return res.status(201).json({ ok: true, ...result });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر إنشاء طلب السحب الخارجي',
      });
    }
  });

  // ---------------------------------------------------------------------------
  // ADMIN ROUTES (/api/admin/usdt/*)
  // ---------------------------------------------------------------------------

  router.get('/admin/usdt/dashboard', deps.requireAdmin, async (req: Request, res: Response) => {
    try {
      const liveHotWallet = req.query.live === 'true';
      const summary = await engine.getAdminDashboardSummary(liveHotWallet);
      return res.json({ ok: true, ...summary });
    } catch (err) {
      return res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر جلب بيانات لوحة إدارة USDT',
      });
    }
  });

  router.post('/admin/usdt/test-trongrid', deps.requireAdmin, async (req: Request, res: Response) => {
    try {
      const net =
        req.body?.networkCode === 'TRON_MAINNET' || req.body?.networkCode === 'TRON_NILE'
          ? (req.body.networkCode as TronNetworkCode)
          : undefined;
      const health = await engine.testTronGridConnection(net);
      return res.status(health.ok ? 200 : 502).json({ ...health });
    } catch (err) {
      return res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'فشل اختبار اتصال TronGrid',
      });
    }
  });

  router.put('/admin/usdt/settings', deps.requireAdmin, async (req: AuthReq, res: Response) => {
    try {
      const role = (await deps.resolveAdminRole(req.authUser!)) || 'STAFF';
      if (!['SUPER_ADMIN', 'FINANCE_MANAGER', 'OPERATIONS_MANAGER', 'INTEGRATIONS_OFFICER'].includes(role)) {
        return res.status(403).json({ ok: false, error: 'صلاحيتك لا تسمح بتعديل إعدادات USDT وTRON' });
      }
      const updated = await engine.updateNetworkSettings({
        networkCode: req.body?.networkCode,
        switchActiveNetwork: req.body?.switchActiveNetwork,
        patch: req.body?.patch || {},
        actorUid: req.authUser!.uid,
        actorRole: role,
      });
      return res.json({ ok: true, settings: updated, activeNetwork: engine.getActiveNetwork() });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر تحديث إعدادات USDT',
      });
    }
  });

  // Save TRON custody / TronGrid credentials into AES-256-GCM server-only Vault (NEVER echoed back)
  router.post('/admin/usdt/custody-secrets', deps.requireAdmin, async (req: AuthReq, res: Response) => {
    try {
      const role = (await deps.resolveAdminRole(req.authUser!)) || 'STAFF';
      if (!['SUPER_ADMIN', 'INTEGRATIONS_OFFICER'].includes(role)) {
        return res.status(403).json({ ok: false, error: 'صلاحيتك لا تسمح بحفظ مفاتيح الحفظ والاتصال' });
      }
      // Strictly block raw private keys, seed phrases, and mnemonics in production vault
      for (const rawKey of Object.keys(req.body || {})) {
        const upper = rawKey.toUpperCase();
        if (
          upper === 'TRON_HD_MNEMONIC' ||
          upper === 'TRON_HOT_WALLET_PRIVATE_KEY' ||
          /MNEMONIC|SEED|PRIVATE_KEY/i.test(upper)
        ) {
          return res.status(400).json({
            ok: false,
            code: 'PROHIBITED_SECRET_TYPE',
            error: `يُمنع منعاً باتاً تخزين ${upper} في قاعدة البيانات أو واجهة الإدارة. استخدم خدمة توقيع خارجية معزولة (HSM/MPC).`,
          });
        }
      }

      const secrets: Record<string, string> = {};
      for (const k of [
        'TRONGRID_API_KEY',
        'TRON_NILE_API_KEY',
        'TRON_MAINNET_API_KEY',
        'TRON_HD_XPUB',
        'TRON_HOT_WALLET_ADDRESS',
      ]) {
        const val = req.body?.[k];
        if (typeof val === 'string' && val.trim()) {
          const trimmedVal = val.trim();
          if (k === 'TRON_HD_XPUB') {
            const check = validateTronXpub(trimmedVal);
            if (!check.valid) {
              return res.status(400).json({
                ok: false,
                status: 'HD_WALLET_NOT_CONFIGURED',
                code: check.code,
                error: check.reasonAr || 'قيمة TRON_HD_XPUB غير صالحة (يجب أن تكون Extended Public Key بطول 78 بايت).',
              });
            }
          }
          if (/^(0x)?[0-9a-fA-F]{64}$/.test(trimmedVal) || [12, 24].includes(trimmedVal.split(/\s+/).filter(Boolean).length)) {
            return res.status(400).json({
              ok: false,
              code: 'PROHIBITED_SECRET_VALUE',
              error: 'تم رفض القيمة لأنها تطابق صيغة مفتاح خاص أو عبارة استرداد (Seed Phrase).',
            });
          }
          secrets[k] = trimmedVal;
        }
      }
      if (Object.keys(secrets).length === 0) {
        return res.status(400).json({ ok: false, error: 'لم يتم إرسال أي حقل مسموح غير فارغ' });
      }
      setVaultSecret({
        entryId: USDT_VAULT_ENTRY_ID,
        category: 'WALLET_RAIL',
        label: 'TRON TRC20 / USDT Custody Credentials',
        secrets,
      });
      return res.json({
        ok: true,
        custody: engine.getPublicCustodyStatus(),
      });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر حفظ إعدادات الخزينة',
      });
    }
  });

  router.post('/admin/usdt/deposits/scan', deps.requireAdmin, async (_req: Request, res: Response) => {
    const scan = await engine.scanDepositsOnChain();
    const recon = await engine.reconcilePendingWithdrawalsOnChain();
    return res.json({ ok: true, scan, withdrawalReconcile: recon });
  });

  router.post('/admin/usdt/withdrawals/:id/approve', deps.requireAdmin, async (req: AuthReq, res: Response) => {
    try {
      const role = (await deps.resolveAdminRole(req.authUser!)) || 'STAFF';
      if (!['SUPER_ADMIN', 'FINANCE_MANAGER'].includes(role)) {
        return res.status(403).json({ ok: false, error: 'صلاحيتك لا تسمح باعتماد طلبات السحب الخارجي (يلزم SUPER_ADMIN أو FINANCE_MANAGER)' });
      }
      const withdrawal = await engine.approveAndBroadcastWithdrawal({
        withdrawalId: req.params.id,
        actorUid: req.authUser!.uid,
        actorRole: role,
      });
      return res.json({ ok: true, withdrawal });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر اعتماد طلب السحب',
      });
    }
  });

  router.post('/admin/usdt/withdrawals/:id/reject', deps.requireAdmin, async (req: AuthReq, res: Response) => {
    try {
      const role = (await deps.resolveAdminRole(req.authUser!)) || 'STAFF';
      if (!['SUPER_ADMIN', 'FINANCE_MANAGER'].includes(role)) {
        return res.status(403).json({ ok: false, error: 'صلاحيتك لا تسمح برفض طلبات السحب الخارجي' });
      }
      const reason = sanitizePlainText(req.body?.reason, 200) || 'مرفوض من الإدارة';
      const withdrawal = await engine.rejectOrCancelWithdrawal({
        withdrawalId: req.params.id,
        actorUid: req.authUser!.uid,
        actorRole: role,
        reason,
        mode: 'REJECTED',
      });
      return res.json({ ok: true, withdrawal });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر رفض طلب السحب',
      });
    }
  });

  router.get('/admin/usdt/transactions', deps.requireAdmin, (req: Request, res: Response) => {
    const transactions = engine.queryAdminTransactions({
      search: req.query.search ? String(req.query.search) : undefined,
      status: req.query.status ? String(req.query.status) : undefined,
      fromIso: req.query.from ? String(req.query.from) : undefined,
      toIso: req.query.to ? String(req.query.to) : undefined,
    });
    return res.json({ ok: true, count: transactions.length, transactions });
  });

  router.get('/admin/usdt/transactions/export.csv', deps.requireAdmin, (req: Request, res: Response) => {
    const csv = engine.exportTransactionsCsv({
      search: req.query.search ? String(req.query.search) : undefined,
      status: req.query.status ? String(req.query.status) : undefined,
      fromIso: req.query.from ? String(req.query.from) : undefined,
      toIso: req.query.to ? String(req.query.to) : undefined,
    });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="alrukn_usdt_transactions.csv"');
    return res.send(csv);
  });

  return router;
}
