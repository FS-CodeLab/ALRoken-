import express, { type Request, type RequestHandler, type Response } from 'express';
import type { AdminRole } from '../src/lib/ledgerEngine.ts';
import {
  defaultNabdV2Engine,
  SUPPORTED_V2_CURRENCIES,
  minorMultiplier,
  type BeneficiaryStatus,
  type DeletionMode,
  type FeeOpType,
  type NabdV2Engine,
  type RestrictionType,
  type V2Currency,
} from './nabdV2Engine.ts';

interface AuthReq extends Request {
  authUser?: {
    uid: string;
    email: string;
    emailVerified: boolean;
    idToken: string;
  };
}

export interface NabdV2RouterDeps {
  requireAuth: RequestHandler;
  requireAdmin: RequestHandler;
  resolveAdminRole: (user: { uid: string; email: string; idToken: string }) => Promise<AdminRole | null>;
  engine?: NabdV2Engine;
}

const VALID_CURRENCIES = new Set<string>(SUPPORTED_V2_CURRENCIES);
const VALID_RESTRICTIONS = new Set<string>(['FULL', 'TRANSFERS', 'WITHDRAWAL', 'PURCHASE', 'DEPOSIT', 'TEMPORARY']);
const VALID_BENEFICIARY_STATUSES = new Set<string>([
  'REGISTERED', 'UNDER_REVIEW', 'ELIGIBLE', 'APPROVED', 'DISBURSING', 'DISBURSED', 'REJECTED', 'CANCELLED',
]);

function parseCurrency(raw: unknown, fallback: V2Currency = 'USD'): V2Currency {
  const up = String(raw || fallback).trim().toUpperCase();
  return VALID_CURRENCIES.has(up) ? (up as V2Currency) : fallback;
}

function toMinorSafe(amount: unknown, currency: V2Currency): number {
  const num = Number(amount);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.round(num * minorMultiplier(currency));
}

export function createNabdV2Router(deps: NabdV2RouterDeps) {
  const router = express.Router();
  const engine = deps.engine ?? defaultNabdV2Engine;

  const getRole = async (req: AuthReq): Promise<AdminRole> => {
    if (!req.authUser) return 'AUDITOR';
    const r = await deps.resolveAdminRole({
      uid: req.authUser.uid,
      email: req.authUser.email,
      idToken: req.authUser.idToken,
    });
    return r ?? 'AUDITOR';
  };

  // ===========================================================================
  // PUBLIC ROUTES (Statement QR Verification + Public Branding)
  // ===========================================================================
  router.get('/nabd/v2/statements/verify/:code', (req: Request, res: Response) => {
    const result = engine.verifyStatementByCode(String(req.params.code || ''));
    if (!result) {
      return res.status(404).json({ ok: false, valid: false, error: 'رمز التحقق غير موجود أو غير مطابق لأي كشف رسمي.' });
    }
    return res.json({ ok: true, ...result });
  });

  router.get('/nabd/v2/branding/public', (_req: Request, res: Response) => {
    const b = engine.getBranding();
    return res.json({
      ok: true,
      companyNameAr: b.companyNameAr,
      companyNameEn: b.companyNameEn,
      logoUrl: b.logoUrl,
      primaryColor: b.primaryColor,
      secondaryColor: b.secondaryColor,
      supportPhone: b.supportPhone,
    });
  });

  // ===========================================================================
  // CITIZEN AUTHENTICATED ROUTES
  // ===========================================================================

  // Realtime Server-Sent Events stream (authenticated header via fetch ReadableStream)
  router.get('/nabd/v2/notifications/stream', deps.requireAuth, (req: AuthReq, res: Response) => {
    const uid = req.authUser!.uid;
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    res.write(`data: ${JSON.stringify({ type: 'CONNECTED', at: new Date().toISOString() })}\n\n`);

    const unsub = engine.subscribeNotifications(uid, (notif) => {
      res.write(`data: ${JSON.stringify({ type: 'NOTIFICATION', notification: notif })}\n\n`);
    });

    const heartbeat = setInterval(() => {
      res.write(`data: ${JSON.stringify({ type: 'HEARTBEAT', at: new Date().toISOString() })}\n\n`);
    }, 25000);

    req.on('close', () => {
      clearInterval(heartbeat);
      unsub();
    });
  });

  router.get('/nabd/v2/me/summary', deps.requireAuth, (req: AuthReq, res: Response) => {
    const user = req.authUser!;
    const citizen = engine.ensureCitizenForAuthUser({
      userId: user.uid,
      email: user.email,
      displayName: user.email.split('@')[0],
    });
    const cards = engine.listCardsForCitizen(citizen.id, false);
    const activeRestrictions = engine.getActiveRestrictions(citizen.id).map((r) => ({
      id: r.id,
      restrictionType: r.restrictionType,
      citizenSafeMessage: r.citizenSafeMessage,
      expiresAt: r.expiresAt,
    }));
    const notifications = engine.getNotifications(user.uid);
    const statements = engine.listStatementsForCitizen(citizen.id).map(({ rows: _rows, ...meta }) => meta);
    const recentTxs = engine.getAllLedgerTransactions(500).filter((t) => t.citizenId === citizen.id).slice(0, 30);

    return res.json({
      ok: true,
      citizen: {
        id: citizen.id,
        walletNumber: citizen.walletNumber,
        customerCode: citizen.customerCode,
        fullNameQuad: citizen.fullNameQuad,
        status: citizen.status,
        balancesMinor: citizen.balancesMinor,
        reservedMinor: citizen.reservedMinor,
      },
      cards,
      activeRestrictions,
      notifications,
      statements,
      recentTxs,
    });
  });

  router.post('/nabd/v2/me/notifications/:id/read', deps.requireAuth, (req: AuthReq, res: Response) => {
    engine.markNotificationRead(req.authUser!.uid, String(req.params.id || ''));
    return res.json({ ok: true });
  });

  // Zero-fee internal citizen-to-citizen transfer
  router.post('/nabd/v2/me/transfer', deps.requireAuth, (req: AuthReq, res: Response) => {
    try {
      const user = req.authUser!;
      const sender = engine.ensureCitizenForAuthUser({ userId: user.uid, email: user.email });
      const currency = parseCurrency(req.body?.currency, 'ILS');
      const amountMinor = req.body?.amountMinor ? Math.round(Number(req.body.amountMinor)) : toMinorSafe(req.body?.amount, currency);
      const recipientWalletOrPhone = String(req.body?.recipient || '').trim();
      const result = engine.executeInternalTransfer({
        senderCitizenId: sender.id,
        recipientWalletOrPhone,
        currency,
        amountMinor,
        noteAr: String(req.body?.note || '').trim(),
        actorUid: user.uid,
      });
      return res.status(201).json({ ok: true, ...result });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر تنفيذ التحويل.' });
    }
  });

  // Virtual multi-currency cards (citizen)
  router.get('/nabd/v2/me/cards', deps.requireAuth, (req: AuthReq, res: Response) => {
    const citizen = engine.ensureCitizenForAuthUser({ userId: req.authUser!.uid, email: req.authUser!.email });
    const reveal = req.query.reveal === 'true';
    return res.json({ ok: true, cards: engine.listCardsForCitizen(citizen.id, reveal) });
  });

  router.post('/nabd/v2/me/cards/request', deps.requireAuth, (req: AuthReq, res: Response) => {
    try {
      const user = req.authUser!;
      const citizen = engine.ensureCitizenForAuthUser({ userId: user.uid, email: user.email });
      const currency = parseCurrency(req.body?.currency, 'USD');
      const card = engine.requestVirtualCard({
        citizenId: citizen.id,
        userId: user.uid,
        currency,
        cardHolderName: req.body?.cardHolderName ? String(req.body.cardHolderName) : citizen.fullNameQuad,
        autoIssue: false,
      });
      return res.status(201).json({ ok: true, card });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر طلب البطاقة.' });
    }
  });

  router.post('/nabd/v2/me/cards/:cardId/topup', deps.requireAuth, (req: AuthReq, res: Response) => {
    try {
      const user = req.authUser!;
      const citizen = engine.ensureCitizenForAuthUser({ userId: user.uid, email: user.email });
      const card = engine.listCardsForCitizen(citizen.id, false).find((c) => c.id === req.params.cardId);
      if (!card) return res.status(404).json({ ok: false, error: 'البطاقة غير موجودة.' });
      const amountMinor = req.body?.amountMinor ? Math.round(Number(req.body.amountMinor)) : toMinorSafe(req.body?.amount, card.currency);
      const result = engine.topUpVirtualCard({ cardId: card.id, citizenId: citizen.id, amountMinor, actorUid: user.uid });
      return res.json({ ok: true, ...result });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر شحن البطاقة.' });
    }
  });

  router.post('/nabd/v2/me/cards/:cardId/purchase', deps.requireAuth, (req: AuthReq, res: Response) => {
    try {
      const user = req.authUser!;
      const citizen = engine.ensureCitizenForAuthUser({ userId: user.uid, email: user.email });
      const card = engine.listCardsForCitizen(citizen.id, false).find((c) => c.id === req.params.cardId);
      if (!card) return res.status(404).json({ ok: false, error: 'البطاقة غير موجودة.' });
      const amountMinor = req.body?.amountMinor ? Math.round(Number(req.body.amountMinor)) : toMinorSafe(req.body?.amount, card.currency);
      const result = engine.purchaseWithCard({
        cardId: card.id,
        citizenId: citizen.id,
        merchantName: String(req.body?.merchantName || 'متجر إلكتروني'),
        amountMinor,
        actorUid: user.uid,
      });
      return res.json({ ok: true, ...result });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر إتمام الشراء.' });
    }
  });

  router.post('/nabd/v2/me/cards/:cardId/toggle', deps.requireAuth, (req: AuthReq, res: Response) => {
    try {
      const user = req.authUser!;
      const citizen = engine.ensureCitizenForAuthUser({ userId: user.uid, email: user.email });
      const owns = engine.listCardsForCitizen(citizen.id, false).some((c) => c.id === req.params.cardId);
      if (!owns) return res.status(403).json({ ok: false, error: 'البطاقة لا تخص حسابك.' });
      const status = req.body?.status === 'FROZEN' ? 'FROZEN' : 'ACTIVE';
      const card = engine.toggleCardFreeze(String(req.params.cardId), status, user.uid, 'CITIZEN');
      return res.json({ ok: true, card });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر تحديث حالة البطاقة.' });
    }
  });

  // Citizen personal statement generation (permitted even on partial withdrawal freeze!)
  router.post('/nabd/v2/me/statements', deps.requireAuth, (req: AuthReq, res: Response) => {
    try {
      const user = req.authUser!;
      const citizen = engine.ensureCitizenForAuthUser({ userId: user.uid, email: user.email });
      const today = new Date().toISOString().slice(0, 10);
      const yearAgo = new Date(Date.now() - 365 * 86400 * 1000).toISOString().slice(0, 10);
      const stmt = engine.generateStatement({
        citizenId: citizen.id,
        currency: parseCurrency(req.body?.currency, 'ILS'),
        dateFrom: String(req.body?.dateFrom || yearAgo),
        dateTo: String(req.body?.dateTo || today),
        mode: req.body?.mode === 'SUMMARY' ? 'SUMMARY' : 'DETAILED',
        includeStamp: true,
        includeSignature: true,
        actorUid: user.uid,
      });
      return res.status(201).json({ ok: true, statement: stmt });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر إصدار كشف الحساب.' });
    }
  });

  // Shared PDF/XLSX download for authorized owner OR admin
  router.get('/nabd/v2/statements/:id/pdf', deps.requireAuth, async (req: AuthReq, res: Response) => {
    try {
      const stmt = engine.getStatementById(String(req.params.id));
      if (!stmt) return res.status(404).json({ ok: false, error: 'كشف الحساب غير موجود.' });
      const role = await deps.resolveAdminRole({
        uid: req.authUser!.uid,
        email: req.authUser!.email,
        idToken: req.authUser!.idToken,
      });
      if (!role && stmt.userId !== req.authUser!.uid) {
        return res.status(403).json({ ok: false, error: 'غير مصرح بتحميل هذا الكشف.' });
      }
      const pdf = await engine.buildStatementPdfBuffer(stmt.id);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="NABD-CASH-Statement-${stmt.statementNumber}.pdf"`);
      return res.send(pdf);
    } catch (err) {
      return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر توليد PDF.' });
    }
  });

  router.get('/nabd/v2/statements/:id/xlsx', deps.requireAuth, async (req: AuthReq, res: Response) => {
    try {
      const stmt = engine.getStatementById(String(req.params.id));
      if (!stmt) return res.status(404).json({ ok: false, error: 'كشف الحساب غير موجود.' });
      const role = await deps.resolveAdminRole({
        uid: req.authUser!.uid,
        email: req.authUser!.email,
        idToken: req.authUser!.idToken,
      });
      if (!role && stmt.userId !== req.authUser!.uid) {
        return res.status(403).json({ ok: false, error: 'غير مصرح بتحميل هذا الملف.' });
      }
      const buf = engine.buildStatementXlsxBuffer(stmt.id);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="NABD-CASH-Statement-${stmt.statementNumber}.xlsx"`);
      return res.send(buf);
    } catch (err) {
      return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر توليد Excel.' });
    }
  });

  // ===========================================================================
  // ADMIN ROUTES (requireAdmin)
  // ===========================================================================
  router.get('/admin/nabd/v2/overview', deps.requireAdmin, (_req: Request, res: Response) => {
    return res.json({ ok: true, overview: engine.getAdminOverview() });
  });

  // Citizens CRUD & 360° Search
  router.get('/admin/nabd/v2/citizens', deps.requireAdmin, (req: Request, res: Response) => {
    const citizens = engine.searchCitizens({
      query: typeof req.query.q === 'string' ? req.query.q : undefined,
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      hasAid: typeof req.query.hasAid === 'string' ? req.query.hasAid : undefined,
      frozenOnly: req.query.frozenOnly === 'true',
      dateFrom: typeof req.query.dateFrom === 'string' ? req.query.dateFrom : undefined,
      dateTo: typeof req.query.dateTo === 'string' ? req.query.dateTo : undefined,
    });
    return res.json({ ok: true, citizens });
  });

  router.post('/admin/nabd/v2/citizens', deps.requireAdmin, async (req: AuthReq, res: Response) => {
    try {
      const role = await getRole(req);
      const citizen = engine.createCitizen({
        fullNameQuad: String(req.body?.fullNameQuad || ''),
        nationalId: String(req.body?.nationalId || ''),
        phone: String(req.body?.phone || ''),
        email: req.body?.email ? String(req.body.email) : undefined,
        dateOfBirth: req.body?.dateOfBirth ? String(req.body.dateOfBirth) : undefined,
        address: req.body?.address ? String(req.body.address) : undefined,
        governorate: req.body?.governorate ? String(req.body.governorate) : undefined,
        internalAdminNotes: req.body?.internalAdminNotes ? String(req.body.internalAdminNotes) : undefined,
        actorUid: req.authUser!.uid,
        actorRole: role,
      });
      return res.status(201).json({ ok: true, citizen });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر إضافة المواطن.' });
    }
  });

  router.get('/admin/nabd/v2/citizens/:id/profile', deps.requireAdmin, (req: Request, res: Response) => {
    try {
      return res.json({ ok: true, profile: engine.getCitizen360Profile(String(req.params.id)) });
    } catch (err) {
      return res.status(404).json({ ok: false, error: err instanceof Error ? err.message : 'غير موجود.' });
    }
  });

  router.patch('/admin/nabd/v2/citizens/:id', deps.requireAdmin, async (req: AuthReq, res: Response) => {
    try {
      const role = await getRole(req);
      const citizen = engine.updateCitizen({
        citizenId: String(req.params.id),
        patch: req.body?.patch ?? req.body ?? {},
        reason: String(req.body?.reason || 'تعديل بيانات المواطن'),
        actorUid: req.authUser!.uid,
        actorRole: role,
      });
      return res.json({ ok: true, citizen });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر تحديث بيانات المواطن.' });
    }
  });

  // Admin Deposit / Withdrawal
  router.post('/admin/nabd/v2/citizens/:id/deposit', deps.requireAdmin, async (req: AuthReq, res: Response) => {
    try {
      const role = await getRole(req);
      const currency = parseCurrency(req.body?.currency, 'ILS');
      const amountMinor = req.body?.amountMinor ? Math.round(Number(req.body.amountMinor)) : toMinorSafe(req.body?.amount, currency);
      const tx = engine.depositToCitizen({
        citizenId: String(req.params.id),
        currency,
        amountMinor,
        descriptionAr: req.body?.descriptionAr ? String(req.body.descriptionAr) : undefined,
        actorUid: req.authUser!.uid,
        actorRole: role,
      });
      return res.status(201).json({ ok: true, tx });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر تنفيذ الإيداع.' });
    }
  });

  router.post('/admin/nabd/v2/citizens/:id/withdraw', deps.requireAdmin, async (req: AuthReq, res: Response) => {
    try {
      const role = await getRole(req);
      const currency = parseCurrency(req.body?.currency, 'ILS');
      const amountMinor = req.body?.amountMinor ? Math.round(Number(req.body.amountMinor)) : toMinorSafe(req.body?.amount, currency);
      const tx = engine.withdrawFromCitizen({
        citizenId: String(req.params.id),
        currency,
        amountMinor,
        descriptionAr: req.body?.descriptionAr ? String(req.body.descriptionAr) : undefined,
        actorUid: req.authUser!.uid,
        actorRole: role,
      });
      return res.status(201).json({ ok: true, tx });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر تنفيذ السحب.' });
    }
  });

  // Account Freeze & Financial Restrictions
  router.post('/admin/nabd/v2/citizens/:id/restrictions', deps.requireAdmin, async (req: AuthReq, res: Response) => {
    try {
      const role = await getRole(req);
      const type = String(req.body?.restrictionType || 'FULL').toUpperCase();
      if (!VALID_RESTRICTIONS.has(type)) {
        return res.status(400).json({ ok: false, error: 'نوع التقييد غير صالح.' });
      }
      const restriction = engine.applyRestriction({
        citizenId: String(req.params.id),
        restrictionType: type as RestrictionType,
        reasonInternal: String(req.body?.reasonInternal || ''),
        citizenSafeMessage: req.body?.citizenSafeMessage ? String(req.body.citizenSafeMessage) : undefined,
        expiresAt: req.body?.expiresAt ? String(req.body.expiresAt) : undefined,
        actorUid: req.authUser!.uid,
        actorRole: role,
      });
      return res.status(201).json({ ok: true, restriction });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر تطبيق التقييد.' });
    }
  });

  router.post('/admin/nabd/v2/restrictions/:restrictionId/lift', deps.requireAdmin, async (req: AuthReq, res: Response) => {
    try {
      const role = await getRole(req);
      const restriction = engine.liftRestriction({
        restrictionId: String(req.params.restrictionId),
        reason: String(req.body?.reason || ''),
        actorUid: req.authUser!.uid,
        actorRole: role,
      });
      return res.json({ ok: true, restriction });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر رفع القيد.' });
    }
  });

  // Safe 6-Stage Account Deletion
  router.get('/admin/nabd/v2/citizens/:id/deletion-scan', deps.requireAdmin, (req: Request, res: Response) => {
    try {
      return res.json({ ok: true, scan: engine.scanDeletionBlockers(String(req.params.id)) });
    } catch (err) {
      return res.status(404).json({ ok: false, error: err instanceof Error ? err.message : 'غير موجود.' });
    }
  });

  router.post('/admin/nabd/v2/citizens/:id/delete', deps.requireAdmin, async (req: AuthReq, res: Response) => {
    try {
      const role = await getRole(req);
      const mode: DeletionMode = req.body?.deletionMode === 'PII_ERASURE' ? 'PII_ERASURE' : 'SOFT_DISABLE';
      const record = engine.executeSafeDeletion({
        citizenId: String(req.params.id),
        deletionMode: mode,
        reason: String(req.body?.reason || ''),
        reauthConfirmed: Boolean(req.body?.reauthConfirmed),
        actorUid: req.authUser!.uid,
        actorRole: role,
      });
      return res.json({ ok: true, record });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تم رفض عملية الحذف.' });
    }
  });

  // Statements (Admin)
  router.post('/admin/nabd/v2/citizens/:id/statements', deps.requireAdmin, (req: AuthReq, res: Response) => {
    try {
      const today = new Date().toISOString().slice(0, 10);
      const yearAgo = new Date(Date.now() - 365 * 86400 * 1000).toISOString().slice(0, 10);
      const stmt = engine.generateStatement({
        citizenId: String(req.params.id),
        currency: parseCurrency(req.body?.currency, 'ILS'),
        dateFrom: String(req.body?.dateFrom || yearAgo),
        dateTo: String(req.body?.dateTo || today),
        opTypeFilter: req.body?.opTypeFilter ? String(req.body.opTypeFilter) : undefined,
        statusFilter: req.body?.statusFilter ? String(req.body.statusFilter) : undefined,
        mode: req.body?.mode === 'SUMMARY' ? 'SUMMARY' : 'DETAILED',
        includeStamp: req.body?.includeStamp !== false,
        includeSignature: req.body?.includeSignature !== false,
        actorUid: req.authUser!.uid,
      });
      return res.status(201).json({ ok: true, statement: stmt });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر إصدار كشف الحساب.' });
    }
  });

  // Virtual Cards (Admin Queue)
  router.get('/admin/nabd/v2/cards', deps.requireAdmin, (req: Request, res: Response) => {
    return res.json({ ok: true, cards: engine.listAllCards(typeof req.query.status === 'string' ? req.query.status : undefined) });
  });

  router.post('/admin/nabd/v2/cards/issue', deps.requireAdmin, async (req: AuthReq, res: Response) => {
    try {
      const citizenId = String(req.body?.citizenId || '');
      const citizen = engine.getCitizenById(citizenId);
      if (!citizen) return res.status(404).json({ ok: false, error: 'المواطن غير موجود.' });
      const card = engine.requestVirtualCard({
        citizenId: citizen.id,
        userId: citizen.userId || citizen.id,
        currency: parseCurrency(req.body?.currency, 'USD'),
        cardHolderName: req.body?.cardHolderName ? String(req.body.cardHolderName) : citizen.fullNameQuad,
        autoIssue: true,
        issuedByUid: req.authUser!.uid,
      });
      return res.status(201).json({ ok: true, card });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر إصدار البطاقة.' });
    }
  });

  router.post('/admin/nabd/v2/cards/:cardId/approve', deps.requireAdmin, async (req: AuthReq, res: Response) => {
    try {
      const role = await getRole(req);
      const card = engine.approveIssueCard(String(req.params.cardId), req.authUser!.uid, role);
      return res.json({ ok: true, card });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر اعتماد البطاقة.' });
    }
  });

  router.post('/admin/nabd/v2/cards/:cardId/toggle', deps.requireAdmin, async (req: AuthReq, res: Response) => {
    try {
      const role = await getRole(req);
      const status = req.body?.status === 'FROZEN' ? 'FROZEN' : 'ACTIVE';
      const card = engine.toggleCardFreeze(String(req.params.cardId), status, req.authUser!.uid, role);
      return res.json({ ok: true, card });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر تعديل حالة البطاقة.' });
    }
  });

  // Fees & Commissions Rules
  router.get('/admin/nabd/v2/fees', deps.requireAdmin, (_req: Request, res: Response) => {
    return res.json({ ok: true, rules: engine.listFeeRules() });
  });

  router.post('/admin/nabd/v2/fees', deps.requireAdmin, async (req: AuthReq, res: Response) => {
    try {
      const role = await getRole(req);
      const currency = parseCurrency(req.body?.currency, 'ILS');
      const rule = engine.upsertFeeRule({
        id: req.body?.id ? String(req.body.id) : undefined,
        ruleCode: String(req.body?.ruleCode || `FEE_${Date.now()}`),
        opType: String(req.body?.opType || 'WITHDRAWAL') as FeeOpType,
        currency,
        serviceId: req.body?.serviceId ? String(req.body.serviceId) : undefined,
        categorySlug: req.body?.categorySlug ? String(req.body.categorySlug) : undefined,
        merchantId: req.body?.merchantId ? String(req.body.merchantId) : undefined,
        percentBps: Number(req.body?.percentBps || 0),
        fixedMinor: Number(req.body?.fixedMinor || 0),
        minMinor: Number(req.body?.minMinor || 0),
        maxMinor: req.body?.maxMinor !== undefined && req.body?.maxMinor !== '' ? Number(req.body.maxMinor) : undefined,
        active: req.body?.active !== false,
        effectiveFrom: req.body?.effectiveFrom ? String(req.body.effectiveFrom) : undefined,
        effectiveTo: req.body?.effectiveTo ? String(req.body.effectiveTo) : undefined,
        noteAr: req.body?.noteAr ? String(req.body.noteAr) : undefined,
        actorUid: req.authUser!.uid,
        actorRole: role,
      });
      return res.json({ ok: true, rule });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر حفظ قاعدة العمولة.' });
    }
  });

  // Aid Programs, Beneficiaries, Excel Template & Import
  router.get('/admin/nabd/v2/aid/programs', deps.requireAdmin, (_req: Request, res: Response) => {
    return res.json({ ok: true, programs: engine.listAidPrograms() });
  });

  router.post('/admin/nabd/v2/aid/programs', deps.requireAdmin, async (req: AuthReq, res: Response) => {
    try {
      const role = await getRole(req);
      const currency = parseCurrency(req.body?.currency, 'ILS');
      const program = engine.createAidProgram({
        nameAr: String(req.body?.nameAr || ''),
        aidType: String(req.body?.aidType || 'مساعدة نقدية'),
        currency,
        defaultAmountMinor: toMinorSafe(req.body?.defaultAmount || 100, currency),
        budgetTotalMinor: Number(req.body?.budgetTotal || 0) * minorMultiplier(currency),
        fundingSource: String(req.body?.fundingSource || 'صندوق المساعدات – نبض كاش'),
        actorUid: req.authUser!.uid,
        actorRole: role,
      });
      return res.status(201).json({ ok: true, program });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر إنشاء برنامج المساعدات.' });
    }
  });

  router.get('/admin/nabd/v2/aid/beneficiaries', deps.requireAdmin, (req: Request, res: Response) => {
    return res.json({
      ok: true,
      beneficiaries: engine.listBeneficiaries(typeof req.query.programId === 'string' ? req.query.programId : undefined),
    });
  });

  router.get('/admin/nabd/v2/aid/excel-template', (_req: Request, res: Response) => {
    const buf = engine.buildBeneficiariesExcelTemplate();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="NABD-CASH-Beneficiaries-Import-Template.xlsx"');
    return res.send(buf);
  });

  router.post('/admin/nabd/v2/aid/excel-import', deps.requireAdmin, async (req: AuthReq, res: Response) => {
    try {
      const role = await getRole(req);
      const fileBase64 = String(req.body?.fileBase64 || '').trim();
      if (!fileBase64) return res.status(400).json({ ok: false, error: 'محتوى ملف Excel مطلوب.' });
      const report = engine.processBeneficiariesExcelImport({
        fileBase64,
        programId: req.body?.programId ? String(req.body.programId) : undefined,
        commit: Boolean(req.body?.commit),
        actorUid: req.authUser!.uid,
        actorRole: role,
      });
      return res.json({ ok: true, report });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر قراءة ملف Excel.' });
    }
  });

  router.post('/admin/nabd/v2/aid/beneficiaries/:id/status', deps.requireAdmin, async (req: AuthReq, res: Response) => {
    try {
      const role = await getRole(req);
      const status = String(req.body?.status || '').toUpperCase();
      if (!VALID_BENEFICIARY_STATUSES.has(status)) {
        return res.status(400).json({ ok: false, error: 'حالة المستفيد غير صالحة.' });
      }
      const ben = engine.updateBeneficiaryStatus(String(req.params.id), status as BeneficiaryStatus, req.authUser!.uid, role);
      return res.json({ ok: true, beneficiary: ben });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر تحديث الحالة.' });
    }
  });

  router.post('/admin/nabd/v2/aid/disburse', deps.requireAdmin, async (req: AuthReq, res: Response) => {
    try {
      const role = await getRole(req);
      const disbursement = engine.disburseAidToBeneficiary({
        programId: String(req.body?.programId || ''),
        beneficiaryId: String(req.body?.beneficiaryId || ''),
        actorUid: req.authUser!.uid,
        actorRole: role,
      });
      return res.status(201).json({ ok: true, disbursement });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر صرف المساعدة.' });
    }
  });

  // Documents, Ledger, Audit Logs, Reports & Branding Stamp
  router.get('/admin/nabd/v2/documents', deps.requireAdmin, (req: Request, res: Response) => {
    return res.json({
      ok: true,
      documents: engine.listDocuments(typeof req.query.citizenId === 'string' ? req.query.citizenId : undefined),
    });
  });

  router.get('/admin/nabd/v2/transactions', deps.requireAdmin, (_req: Request, res: Response) => {
    return res.json({ ok: true, transactions: engine.getAllLedgerTransactions(300) });
  });

  router.get('/admin/nabd/v2/audit-logs', deps.requireAdmin, (_req: Request, res: Response) => {
    return res.json({ ok: true, logs: engine.getAuditLogs(300) });
  });

  router.get('/admin/nabd/v2/reports/:type/xlsx', deps.requireAdmin, (req: Request, res: Response) => {
    const allowed = new Set(['citizens', 'frozen', 'beneficiaries', 'operations', 'commissions', 'aid']);
    const type = String(req.params.type || 'citizens');
    if (!allowed.has(type)) return res.status(400).json({ ok: false, error: 'نوع التقرير غير مدعوم.' });
    const buf = engine.exportReportXlsx(type as 'citizens' | 'frozen' | 'beneficiaries' | 'operations' | 'commissions' | 'aid');
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="NABD-CASH-Report-${type}.xlsx"`);
    return res.send(buf);
  });

  router.get('/admin/nabd/v2/branding', deps.requireAdmin, (_req: Request, res: Response) => {
    return res.json({ ok: true, branding: engine.getBranding() });
  });

  router.post('/admin/nabd/v2/branding', deps.requireAdmin, async (req: AuthReq, res: Response) => {
    try {
      const role = await getRole(req);
      const branding = engine.updateBranding(req.body ?? {}, req.authUser!.uid, role);
      return res.json({ ok: true, branding });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر حفظ إعدادات الهوية.' });
    }
  });

  return router;
}
