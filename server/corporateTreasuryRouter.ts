import express, { type NextFunction, type Request, type Response } from 'express';
import {
  defaultCorporateTreasuryEngine,
  type CorporateDepositSourceType,
  type CorporateTreasuryActor,
  type CorporateTreasuryEngine,
  type DisbursementRecipientType,
} from './corporateTreasuryEngine.ts';
import { checkSlidingRateLimit, sanitizePlainText } from './securityEngine.ts';

interface AuthUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  idToken: string;
}

interface AuthRequest extends Request {
  authUser?: AuthUser;
}

export interface CorporateTreasuryRouterDeps {
  requireAuth: (req: AuthRequest, res: Response, next: NextFunction) => unknown;
  requireAdmin: (req: AuthRequest, res: Response, next: NextFunction) => unknown;
  resolveAdminRole: (user: AuthUser) => Promise<string | null>;
  engine?: CorporateTreasuryEngine;
}

type Period = 'daily' | 'monthly' | 'yearly';

function parsePeriod(raw: unknown): Period {
  const v = String(raw || 'monthly').toLowerCase();
  if (v === 'daily' || v === 'yearly') return v;
  return 'monthly';
}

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

const APPROVER_ROLES = new Set(['SUPER_ADMIN', 'FINANCE_MANAGER']);
const TREASURY_WRITE_ROLES = new Set(['SUPER_ADMIN', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'STAFF']);
const ASSISTANCE_WRITE_ROLES = new Set([
  'SUPER_ADMIN',
  'FINANCE_MANAGER',
  'ASSISTANCE_MANAGER',
  'OPERATIONS_MANAGER',
  'STAFF',
]);

export function createCorporateTreasuryRouter(deps: CorporateTreasuryRouterDeps) {
  const router = express.Router();
  const engine = deps.engine || defaultCorporateTreasuryEngine;

  async function resolveActor(req: AuthRequest): Promise<CorporateTreasuryActor> {
    const user = req.authUser!;
    const role = (await deps.resolveAdminRole(user)) || 'STAFF';
    return { uid: user.uid, email: user.email, role };
  }

  function guardRole(allowed: Set<string>, denyMessage: string) {
    return async (req: AuthRequest, res: Response, next: NextFunction) => {
      const user = req.authUser;
      if (!user) return res.status(401).json({ ok: false, error: 'يلزم تسجيل الدخول' });
      const role = (await deps.resolveAdminRole(user)) || '';
      if (!allowed.has(role)) {
        return res.status(403).json({ ok: false, error: denyMessage });
      }
      return next();
    };
  }

  function blockAuditorWrites(req: AuthRequest, res: Response, next: NextFunction) {
    void (async () => {
      const user = req.authUser;
      if (!user) return res.status(401).json({ ok: false, error: 'يلزم تسجيل الدخول' });
      const role = (await deps.resolveAdminRole(user)) || '';
      if (role === 'AUDITOR') {
        return res.status(403).json({
          ok: false,
          error: 'صلاحية المدقق (AUDITOR) للقراءة والمراجعة فقط ولا تسمح بالتعديل أو الصرف',
        });
      }
      return next();
    })();
  }

  function limitMutation(bucket: string, maxPerMin = 40) {
    return (req: AuthRequest, res: Response, next: NextFunction) => {
      const uid = req.authUser?.uid || req.ip || 'anon';
      const check = checkSlidingRateLimit(`treasury:${bucket}:${uid}`, maxPerMin, 60_000);
      if (!check.allowed) {
        return res.status(429).json({
          ok: false,
          error: `تم تجاوز الحد المسموح للطلبات. حاول بعد ${check.retryAfterSec} ثانية.`,
        });
      }
      return next();
    };
  }

  // -------------------------------------------------------------------------
  // Citizen Read-Only Assistance Payouts
  // -------------------------------------------------------------------------
  router.get('/citizen/assistance', deps.requireAuth, (req: AuthRequest, res: Response) => {
    const uid = req.authUser!.uid;
    const phoneParam =
      typeof req.query.phone === 'string' && req.query.phone.trim()
        ? sanitizePlainText(req.query.phone, 30)
        : undefined;
    const payouts = engine.getCitizenAssistancePayouts({
      userId: uid,
      phoneE164: phoneParam,
    });
    return res.json({ ok: true, payouts });
  });

  // -------------------------------------------------------------------------
  // Admin Dashboard & Assets
  // -------------------------------------------------------------------------
  router.get(
    '/admin/treasury/dashboard',
    deps.requireAdmin,
    guardRole(READ_ALLOWED_ROLES, 'غير مصرح بالوصول للخزينة المؤسسية'),
    async (req: AuthRequest, res: Response) => {
      const actor = await resolveActor(req);
      return res.json({
        ok: true,
        actorUid: actor.uid,
        actorRole: actor.role,
        canApprove: APPROVER_ROLES.has(actor.role),
        isReadOnly: actor.role === 'AUDITOR',
        ...engine.getDashboardSummary(),
      });
    }
  );

  router.get(
    '/admin/treasury/assets',
    deps.requireAdmin,
    guardRole(READ_ALLOWED_ROLES, 'غير مصرح بعرض العملات'),
    (_req: Request, res: Response) => {
      return res.json({ ok: true, assets: engine.listAssets() });
    }
  );

  router.post(
    '/admin/treasury/assets',
    deps.requireAdmin,
    blockAuditorWrites,
    guardRole(APPROVER_ROLES, 'إضافة عملات جديدة متاحة للمدير العام أو المدير المالي فقط'),
    limitMutation('assets_write', 20),
    async (req: AuthRequest, res: Response) => {
      try {
        const actor = await resolveActor(req);
        const asset = await engine.addOrUpdateAsset(actor, req.body ?? {});
        return res.status(201).json({ ok: true, asset });
      } catch (err) {
        return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر إضافة العملة' });
      }
    }
  );

  router.put(
    '/admin/treasury/assets/:code',
    deps.requireAdmin,
    blockAuditorWrites,
    guardRole(APPROVER_ROLES, 'تعديل إعدادات العملات متاح للمدير العام أو المدير المالي فقط'),
    limitMutation('assets_update', 30),
    async (req: AuthRequest, res: Response) => {
      try {
        const actor = await resolveActor(req);
        const asset = await engine.addOrUpdateAsset(actor, { ...(req.body ?? {}), code: req.params.code });
        return res.json({ ok: true, asset });
      } catch (err) {
        return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر تحديث العملة' });
      }
    }
  );

  // -------------------------------------------------------------------------
  // Corporate Deposits
  // -------------------------------------------------------------------------
  router.get(
    '/admin/treasury/deposits',
    deps.requireAdmin,
    guardRole(READ_ALLOWED_ROLES, 'غير مصرح بعرض الإيداعات المؤسسية'),
    (_req: Request, res: Response) => {
      return res.json({ ok: true, deposits: engine.listDeposits() });
    }
  );

  router.post(
    '/admin/treasury/deposits',
    deps.requireAdmin,
    blockAuditorWrites,
    guardRole(TREASURY_WRITE_ROLES, 'غير مصرح بإنشاء طلب إيداع مؤسسي'),
    limitMutation('deposit_create', 30),
    async (req: AuthRequest, res: Response) => {
      try {
        const actor = await resolveActor(req);
        const body = req.body ?? {};
        const validSources = new Set<CorporateDepositSourceType>([
          'CASH',
          'BANK_OR_GATEWAY',
          'USDT_EXTERNAL',
          'INTERNAL_CORPORATE',
        ]);
        const sourceType = validSources.has(body.sourceType) ? body.sourceType : 'CASH';
        const deposit = await engine.createCorporateDeposit(actor, {
          assetCode: String(body.assetCode || 'ILS'),
          sourceType,
          amount: String(body.amount || ''),
          fee: body.fee ? String(body.fee) : undefined,
          paymentReference: String(body.paymentReference || ''),
          txHash: body.txHash ? String(body.txHash) : undefined,
          fromWalletOrAccount: body.fromWalletOrAccount ? String(body.fromWalletOrAccount) : undefined,
          verifiedOnChain: body.verifiedOnChain === true,
          notes: body.notes ? String(body.notes) : undefined,
        });
        return res.status(201).json({ ok: true, deposit });
      } catch (err) {
        return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر تسجيل الإيداع' });
      }
    }
  );

  router.post(
    '/admin/treasury/deposits/:id/review',
    deps.requireAdmin,
    blockAuditorWrites,
    guardRole(APPROVER_ROLES, 'اعتماد أو رفض الإيداعات المؤسسية متاح للمدير المالي أو المدير العام فقط'),
    limitMutation('deposit_review', 30),
    async (req: AuthRequest, res: Response) => {
      try {
        const actor = await resolveActor(req);
        const body = req.body ?? {};
        const decision = String(body.decision || '').toUpperCase() as
          | 'UNDER_REVIEW'
          | 'APPROVE'
          | 'COMPLETE'
          | 'REJECT';
        if (!['UNDER_REVIEW', 'APPROVE', 'COMPLETE', 'REJECT'].includes(decision)) {
          return res.status(400).json({ ok: false, error: 'قرار المراجعة غير صالح' });
        }
        const deposit = await engine.reviewAndTransitionDeposit(actor, req.params.id, decision, {
          rejectionReason: body.rejectionReason ? String(body.rejectionReason) : undefined,
          verifiedOnChain: body.verifiedOnChain === true,
        });
        return res.json({ ok: true, deposit });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'تعذر تحديث حالة الإيداع';
        const isPolicy = /AUDITOR/.test(msg);
        return res.status(isPolicy ? 403 : 400).json({ ok: false, error: msg });
      }
    }
  );

  // -------------------------------------------------------------------------
  // Corporate Disbursements (Maker-Checker)
  // -------------------------------------------------------------------------
  router.get(
    '/admin/treasury/disbursements',
    deps.requireAdmin,
    guardRole(READ_ALLOWED_ROLES, 'غير مصرح بعرض أوامر الصرف'),
    (_req: Request, res: Response) => {
      return res.json({ ok: true, disbursements: engine.listDisbursements() });
    }
  );

  router.post(
    '/admin/treasury/disbursements',
    deps.requireAdmin,
    blockAuditorWrites,
    guardRole(TREASURY_WRITE_ROLES, 'غير مصرح بإنشاء طلب صرف مؤسسي'),
    limitMutation('disb_create', 25),
    async (req: AuthRequest, res: Response) => {
      try {
        const actor = await resolveActor(req);
        const body = req.body ?? {};
        const validRecipients = new Set<DisbursementRecipientType>([
          'CITIZEN',
          'ASSISTANCE_BENEFICIARY',
          'EMPLOYEE',
          'MERCHANT',
          'INSTITUTION',
          'EXTERNAL_WALLET',
        ]);
        const recipientType = validRecipients.has(body.recipientType) ? body.recipientType : 'CITIZEN';
        const disbursement = await engine.createDisbursementRequest(actor, {
          assetCode: String(body.assetCode || 'ILS'),
          recipientType,
          recipientName: String(body.recipientName || ''),
          recipientRef: String(body.recipientRef || ''),
          recipientUserId: body.recipientUserId ? String(body.recipientUserId) : undefined,
          amount: String(body.amount || ''),
          fee: body.fee ? String(body.fee) : undefined,
          purpose: String(body.purpose || ''),
          idempotencyKey: body.idempotencyKey ? String(body.idempotencyKey) : undefined,
        });
        return res.status(201).json({ ok: true, disbursement });
      } catch (err) {
        return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر إنشاء طلب الصرف' });
      }
    }
  );

  router.post(
    '/admin/treasury/disbursements/:id/approve',
    deps.requireAdmin,
    blockAuditorWrites,
    guardRole(APPROVER_ROLES, 'اعتماد أوامر الصرف متاح للمدير المالي أو المدير العام فقط'),
    limitMutation('disb_approve', 20),
    async (req: AuthRequest, res: Response) => {
      try {
        const actor = await resolveActor(req);
        const disbursement = await engine.approveAndExecuteDisbursement(actor, req.params.id);
        return res.json({ ok: true, disbursement });
      } catch (err) {
        return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر اعتماد أمر الصرف' });
      }
    }
  );

  router.post(
    '/admin/treasury/disbursements/:id/reject',
    deps.requireAdmin,
    blockAuditorWrites,
    guardRole(APPROVER_ROLES, 'رفض أوامر الصرف متاح للمدير المالي أو المدير العام فقط'),
    limitMutation('disb_reject', 20),
    async (req: AuthRequest, res: Response) => {
      try {
        const actor = await resolveActor(req);
        const disbursement = await engine.rejectDisbursement(
          actor,
          req.params.id,
          typeof req.body?.reason === 'string' ? req.body.reason : undefined
        );
        return res.json({ ok: true, disbursement });
      } catch (err) {
        return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر رفض أمر الصرف' });
      }
    }
  );

  // -------------------------------------------------------------------------
  // Assistance Programs & CSV Bulk Import
  // -------------------------------------------------------------------------
  router.get(
    '/admin/treasury/assistance/programs',
    deps.requireAdmin,
    guardRole(READ_ALLOWED_ROLES, 'غير مصرح بعرض برامج المساعدات'),
    (_req: Request, res: Response) => {
      return res.json({ ok: true, programs: engine.listAssistancePrograms() });
    }
  );

  router.post(
    '/admin/treasury/assistance/programs',
    deps.requireAdmin,
    blockAuditorWrites,
    guardRole(ASSISTANCE_WRITE_ROLES, 'غير مصرح بإنشاء برنامج مساعدات'),
    limitMutation('aid_program_create', 20),
    async (req: AuthRequest, res: Response) => {
      try {
        const actor = await resolveActor(req);
        const program = await engine.createAssistanceProgram(actor, req.body ?? {});
        return res.status(201).json({ ok: true, program });
      } catch (err) {
        return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر إنشاء البرنامج' });
      }
    }
  );

  router.post(
    '/admin/treasury/assistance/programs/:id/beneficiaries',
    deps.requireAdmin,
    blockAuditorWrites,
    guardRole(ASSISTANCE_WRITE_ROLES, 'غير مصرح بإضافة مستفيدين'),
    limitMutation('aid_ben_add', 40),
    async (req: AuthRequest, res: Response) => {
      try {
        const actor = await resolveActor(req);
        const body = req.body ?? {};
        const result = await engine.addOrImportBeneficiaries(actor, req.params.id, [
          {
            fullName: String(body.fullName || ''),
            phone: String(body.phone || ''),
            accountNumber: body.accountNumber ? String(body.accountNumber) : undefined,
            userId: body.userId ? String(body.userId) : undefined,
            amount: String(body.amount || ''),
          },
        ]);
        return res.status(201).json({ ok: true, ...result });
      } catch (err) {
        return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر إضافة المستفيد' });
      }
    }
  );

  router.post(
    '/admin/treasury/assistance/programs/:id/import-csv',
    deps.requireAdmin,
    blockAuditorWrites,
    guardRole(ASSISTANCE_WRITE_ROLES, 'غير مصرح باستيراد قوائم المستفيدين'),
    limitMutation('aid_import_csv', 15),
    async (req: AuthRequest, res: Response) => {
      try {
        const actor = await resolveActor(req);
        const csvText = String(req.body?.csvText || '').trim();
        if (!csvText) {
          return res.status(400).json({ ok: false, error: 'نص قائمة المستفيدين (CSV) فارغ' });
        }
        const lines = csvText
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean)
          .slice(0, 500);
        const rows = lines
          .filter((l, idx) => !(idx === 0 && /الاسم|name|phone/i.test(l)))
          .map((line) => {
            const parts = line.split(/[,;\t]/).map((p) => p.trim().replace(/^"|"$/g, ''));
            return {
              fullName: parts[0] || '',
              phone: parts[1] || '',
              accountNumber: parts[2] || undefined,
              amount: parts[3] || parts[2] || '',
            };
          });
        const result = await engine.addOrImportBeneficiaries(actor, req.params.id, rows);
        return res.json({ ok: true, ...result });
      } catch (err) {
        return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر استيراد القائمة' });
      }
    }
  );

  router.post(
    '/admin/treasury/assistance/programs/:id/approve',
    deps.requireAdmin,
    blockAuditorWrites,
    guardRole(APPROVER_ROLES, 'اعتماد برامج المساعدات متاح للمدير المالي أو المدير العام فقط'),
    limitMutation('aid_approve', 20),
    async (req: AuthRequest, res: Response) => {
      try {
        const actor = await resolveActor(req);
        const program = await engine.approveAssistanceProgram(actor, req.params.id);
        return res.json({ ok: true, program });
      } catch (err) {
        return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر اعتماد البرنامج' });
      }
    }
  );

  router.post(
    '/admin/treasury/assistance/programs/:id/execute',
    deps.requireAdmin,
    blockAuditorWrites,
    guardRole(APPROVER_ROLES, 'تنفيذ صرف المساعدات متاح للمدير المالي أو المدير العام فقط'),
    limitMutation('aid_execute', 10),
    async (req: AuthRequest, res: Response) => {
      try {
        const actor = await resolveActor(req);
        const result = await engine.executeAssistanceProgramPayouts(actor, req.params.id);
        return res.json({ ok: true, ...result });
      } catch (err) {
        return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر تنفيذ صرف المساعدات' });
      }
    }
  );

  // -------------------------------------------------------------------------
  // Ledger, Reversals, Audit & Reports (CSV / PDF)
  // -------------------------------------------------------------------------
  router.get(
    '/admin/treasury/ledger',
    deps.requireAdmin,
    guardRole(READ_ALLOWED_ROLES, 'غير مصرح بعرض دفتر الأستاذ'),
    (_req: Request, res: Response) => {
      return res.json({
        ok: true,
        entries: engine.listLedger(250),
        reconciliation: engine.verifyReconciliation(),
      });
    }
  );

  router.post(
    '/admin/treasury/ledger/:txId/reverse',
    deps.requireAdmin,
    blockAuditorWrites,
    guardRole(APPROVER_ROLES, 'إنشاء قيود عكسية متاح للمدير العام أو المدير المالي فقط'),
    limitMutation('ledger_reverse', 15),
    async (req: AuthRequest, res: Response) => {
      try {
        const actor = await resolveActor(req);
        const reason = String(req.body?.reason || '').trim();
        const reversal = await engine.reverseJournalEntry(actor, req.params.txId, reason);
        return res.status(201).json({ ok: true, reversal });
      } catch (err) {
        return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر عكس القيد' });
      }
    }
  );

  router.get(
    '/admin/treasury/audit',
    deps.requireAdmin,
    guardRole(READ_ALLOWED_ROLES, 'غير مصرح بعرض سجل التدقيق'),
    (_req: Request, res: Response) => {
      return res.json({ ok: true, logs: engine.listAuditLogs(250) });
    }
  );

  router.get(
    '/admin/treasury/reports',
    deps.requireAdmin,
    guardRole(READ_ALLOWED_ROLES, 'غير مصرح بعرض التقارير المالية'),
    (req: Request, res: Response) => {
      const period = parsePeriod(req.query.period);
      const assetCode = typeof req.query.asset === 'string' && req.query.asset.trim() ? req.query.asset : undefined;
      return res.json({ ok: true, report: engine.buildPeriodReport(period, assetCode) });
    }
  );

  router.get(
    '/admin/treasury/reports/export.csv',
    deps.requireAdmin,
    guardRole(READ_ALLOWED_ROLES, 'غير مصرح بتصدير التقارير'),
    (req: Request, res: Response) => {
      const period = parsePeriod(req.query.period);
      const assetCode = typeof req.query.asset === 'string' && req.query.asset.trim() ? req.query.asset : undefined;
      const csv = engine.exportTreasuryCsv(period, assetCode);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="rukn-treasury-${period}.csv"`);
      return res.send(csv);
    }
  );

  router.get(
    '/admin/treasury/reports/export.pdf',
    deps.requireAdmin,
    guardRole(READ_ALLOWED_ROLES, 'غير مصرح بتصدير تقارير PDF'),
    async (req: Request, res: Response) => {
      try {
        const period = parsePeriod(req.query.period);
        const assetCode = typeof req.query.asset === 'string' && req.query.asset.trim() ? req.query.asset : undefined;
        const pdfBuffer = await engine.generateTreasuryPdfBuffer(period, assetCode);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="rukn-treasury-${period}.pdf"`);
        return res.send(pdfBuffer);
      } catch (err) {
        return res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر إنشاء تقرير PDF' });
      }
    }
  );

  return router;
}
