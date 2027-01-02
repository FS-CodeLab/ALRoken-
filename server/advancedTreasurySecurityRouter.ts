import express, { type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import type { AdminRole } from '../src/lib/ledgerEngine.ts';
import { sanitizePlainText } from './securityEngine.ts';
import {
  ALLOWED_VAULT_KEYS,
  defaultSecureKeyVaultService,
  type AllowedVaultKey,
  type SecureKeyVaultService,
} from './services/vault/secureKeyVaultService.ts';
import {
  defaultTronIntegrationFilesService,
  INTEGRATION_FILE_CATEGORY_LABELS_AR,
  type IntegrationFileCategory,
  type TronIntegrationFilesService,
} from './services/vault/tronIntegrationFilesService.ts';
import type { TronEnvNetwork } from './config/tron.config.ts';

interface AuthReq extends Request {
  authUser?: {
    uid: string;
    email: string;
    emailVerified: boolean;
    idToken: string;
  };
  resolvedRole?: AdminRole;
}

export interface AdvancedTreasurySecurityRouterDeps {
  requireAuth: RequestHandler;
  requireAdmin: RequestHandler;
  resolveAdminRole: (user: { uid: string; email: string; idToken: string }) => Promise<AdminRole | null>;
  vaultService?: SecureKeyVaultService;
  filesService?: TronIntegrationFilesService;
}

const VAULT_WRITE_ROLES = new Set<AdminRole>(['SUPER_ADMIN', 'INTEGRATIONS_OFFICER']);
const VAULT_DELETE_ROLES = new Set<AdminRole>(['SUPER_ADMIN']);
const FILE_APPROVE_ROLES = new Set<AdminRole>(['SUPER_ADMIN', 'INTEGRATIONS_OFFICER', 'COMPLIANCE_OFFICER']);
const VALID_CATEGORIES = new Set<IntegrationFileCategory>(
  Object.keys(INTEGRATION_FILE_CATEGORY_LABELS_AR) as IntegrationFileCategory[]
);

function parseNetwork(raw: unknown): TronEnvNetwork {
  return raw === 'mainnet' ? 'mainnet' : 'nile';
}

export function createAdvancedTreasurySecurityRouter(deps: AdvancedTreasurySecurityRouterDeps) {
  const router = express.Router();
  const vault = deps.vaultService ?? defaultSecureKeyVaultService;
  const files = deps.filesService ?? defaultTronIntegrationFilesService;

  const requireRole =
    (allowed: Set<AdminRole>) => async (req: AuthReq, res: Response, next: NextFunction) => {
      const role = await deps.resolveAdminRole(req.authUser!);
      if (!role || !allowed.has(role)) {
        return res.status(403).json({
          ok: false,
          error: 'صلاحيتك لا تسمح بتنفيذ هذا الإجراء الأمني الحساس.',
        });
      }
      req.resolvedRole = role;
      return next();
    };

  // ---------------------------------------------------------------------------
  // 1. RUKN SECURE KEY VAULT (Server-side AES-256-GCM — zero secrets echoed)
  // ---------------------------------------------------------------------------

  router.get('/admin/treasury-security/overview', deps.requireAdmin, (_req: Request, res: Response) => {
    return res.json({
      ok: true,
      vault: vault.getOverview(),
      filesSummary: {
        totalFiles: files.getOverview().files.length,
        maxFileSizeBytes: files.getOverview().maxFileSizeBytes,
      },
      securityFlags: {
        SIGNER_DISABLED: vault.getLastSignerProbe()?.SIGNER_DISABLED ?? true,
        PRIVATE_KEYS_PROHIBITED: true,
        MNEMONICS_PROHIBITED: true,
      },
    });
  });

  router.get('/admin/treasury-security/vault/statuses', deps.requireAdmin, (_req: Request, res: Response) => {
    return res.json({
      ok: true,
      statuses: vault.getPublicVaultStatuses(),
      lastSignerProbe: vault.getLastSignerProbe(),
      prohibitedKeysPolicy: ['TRON_HD_MNEMONIC', 'TRON_HOT_WALLET_PRIVATE_KEY', 'Private Keys', 'Seed Phrases'],
      auditLogs: vault.getAuditLogs(50),
    });
  });

  router.post(
    '/admin/treasury-security/vault/secrets',
    deps.requireAdmin,
    requireRole(VAULT_WRITE_ROLES),
    (req: AuthReq, res: Response) => {
      try {
        const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
        const role = req.resolvedRole || 'INTEGRATIONS_OFFICER';
        const result = vault.saveSecrets(body, req.authUser!.uid, role);
        return res.json({
          ok: true,
          savedKeys: result.savedKeys,
          statuses: result.statuses,
          messageAr: `تم حفظ وتشفير ${result.savedKeys.length} إعداد(ات) على الخادم فقط دون إعادة القيم للواجهة.`,
        });
      } catch (err) {
        return res.status(400).json({
          ok: false,
          error: err instanceof Error ? err.message : 'تعذر حفظ المفاتيح في الخزنة الآمنة',
        });
      }
    }
  );

  router.delete(
    '/admin/treasury-security/vault/secrets/:key',
    deps.requireAdmin,
    requireRole(VAULT_DELETE_ROLES),
    (req: AuthReq, res: Response) => {
      try {
        const rawKey = String(req.params.key || '').trim() as AllowedVaultKey;
        if (!ALLOWED_VAULT_KEYS.includes(rawKey)) {
          return res.status(400).json({ ok: false, error: 'اسم المتغير غير مسموح به' });
        }
        const statuses = vault.deleteSecret(rawKey, req.authUser!.uid, req.resolvedRole || 'SUPER_ADMIN');
        return res.json({
          ok: true,
          removedKey: rawKey,
          statuses,
        });
      } catch (err) {
        return res.status(400).json({
          ok: false,
          error: err instanceof Error ? err.message : 'تعذر حذف الإعداد',
        });
      }
    }
  );

  // Live non-financial HMAC challenge probe against real external signer (zero fake signer)
  router.post(
    '/admin/treasury-security/signer/test',
    deps.requireAdmin,
    requireRole(VAULT_WRITE_ROLES),
    async (req: AuthReq, res: Response) => {
      try {
        const network = parseNetwork(req.body?.network);
        const probe = await vault.testSignerConnection(network, req.authUser!.uid, req.resolvedRole || 'INTEGRATIONS_OFFICER');
        return res.json({
          ok: true,
          network,
          probe,
          statuses: vault.getPublicVaultStatuses(),
        });
      } catch (err) {
        return res.status(500).json({
          ok: false,
          error: err instanceof Error ? err.message : 'فشل فحص الاتصال بخدمة التوقيع الخارجي',
        });
      }
    }
  );

  // Live read-only Nile + Mainnet readiness checks (never fabricates completion)
  router.post(
    '/admin/treasury-security/readiness/run',
    deps.requireAdmin,
    async (req: AuthReq, res: Response) => {
      try {
        const role = (await deps.resolveAdminRole(req.authUser!)) || 'STAFF';
        const result = await vault.runLiveReadinessChecks(req.authUser!.uid, role);
        return res.json({ ok: true, ...result });
      } catch (err) {
        return res.status(500).json({
          ok: false,
          error: err instanceof Error ? err.message : 'تعذر تنفيذ فحوصات الجاهزية الحية',
        });
      }
    }
  );

  router.get('/admin/treasury-security/readiness', deps.requireAdmin, (_req: Request, res: Response) => {
    return res.json({
      ok: true,
      readinessChecks: vault.getReadinessChecks(),
      lastSignerProbe: vault.getLastSignerProbe(),
      ownershipEvidence: vault.getOwnershipEvidence(),
      auditLogs: vault.getAuditLogs(60),
    });
  });

  // ---------------------------------------------------------------------------
  // 2. TRON INTEGRATION FILES (Quarantined, Scanned, Never Auto-Executed)
  // ---------------------------------------------------------------------------

  router.get('/admin/treasury-security/files', deps.requireAdmin, (_req: Request, res: Response) => {
    return res.json({
      ok: true,
      ...files.getOverview(),
    });
  });

  // Route-scoped 8MB JSON limit to support up to 5MB base64-encoded file uploads safely
  router.post(
    '/admin/treasury-security/files/upload',
    deps.requireAdmin,
    requireRole(VAULT_WRITE_ROLES),
    express.json({ limit: '8mb' }),
    (req: AuthReq, res: Response) => {
      try {
        const fileName = String(req.body?.fileName || '').trim();
        const mimeType = sanitizePlainText(req.body?.mimeType || 'application/octet-stream', 100);
        const contentBase64 = String(req.body?.contentBase64 || '').trim();
        const category = String(req.body?.category || 'BACKEND_API').trim() as IntegrationFileCategory;

        if (!fileName || !contentBase64) {
          return res.status(400).json({ ok: false, error: 'اسم الملف ومحتواه مطلوبان' });
        }
        if (!VALID_CATEGORIES.has(category)) {
          return res.status(400).json({ ok: false, error: 'تصنيف ملف الربط غير صالح' });
        }

        const record = files.uploadFile({
          fileName,
          mimeType,
          contentBase64,
          category,
          actorUid: req.authUser!.uid,
          actorEmail: req.authUser!.email || req.authUser!.uid,
        });
        return res.status(201).json({
          ok: true,
          file: record,
          messageAr: 'تم رفع الملف إلى منطقة الحجر الأمني بنجاح (بانتظار الفحص).',
        });
      } catch (err) {
        return res.status(400).json({
          ok: false,
          error: err instanceof Error ? err.message : 'فشل رفع ملف الربط',
        });
      }
    }
  );

  router.post(
    '/admin/treasury-security/files/:id/scan',
    deps.requireAdmin,
    requireRole(VAULT_WRITE_ROLES),
    (req: AuthReq, res: Response) => {
      try {
        const updated = files.scanFile(
          sanitizePlainText(req.params.id, 80),
          req.authUser!.uid,
          req.authUser!.email || req.authUser!.uid
        );
        return res.json({ ok: true, file: updated });
      } catch (err) {
        return res.status(400).json({
          ok: false,
          error: err instanceof Error ? err.message : 'تعذر فحص الملف',
        });
      }
    }
  );

  router.post(
    '/admin/treasury-security/files/:id/approve',
    deps.requireAdmin,
    requireRole(FILE_APPROVE_ROLES),
    (req: AuthReq, res: Response) => {
      try {
        const updated = files.approveFile(
          sanitizePlainText(req.params.id, 80),
          req.authUser!.uid,
          req.authUser!.email || req.authUser!.uid
        );
        return res.json({
          ok: true,
          file: updated,
          messageAr:
            'تم اعتماد الملف كمرجع تكامل فقط — لن تُنفذ أي أكواد أو SQL تلقائياً ويبقى SIGNER_DISABLED=true وTRON_WITHDRAWALS_ENABLED=false.',
        });
      } catch (err) {
        return res.status(400).json({
          ok: false,
          error: err instanceof Error ? err.message : 'تعذر اعتماد الملف',
        });
      }
    }
  );

  router.post(
    '/admin/treasury-security/files/:id/reject',
    deps.requireAdmin,
    requireRole(FILE_APPROVE_ROLES),
    (req: AuthReq, res: Response) => {
      try {
        const reason = sanitizePlainText(req.body?.reason || 'مرفوض أمنياً من الإدارة', 240);
        const updated = files.rejectFile(
          sanitizePlainText(req.params.id, 80),
          reason,
          req.authUser!.uid,
          req.authUser!.email || req.authUser!.uid
        );
        return res.json({ ok: true, file: updated });
      } catch (err) {
        return res.status(400).json({
          ok: false,
          error: err instanceof Error ? err.message : 'تعذر رفض الملف',
        });
      }
    }
  );

  router.post(
    '/admin/treasury-security/files/:id/archive',
    deps.requireAdmin,
    requireRole(FILE_APPROVE_ROLES),
    (req: AuthReq, res: Response) => {
      try {
        const updated = files.archiveFile(
          sanitizePlainText(req.params.id, 80),
          req.authUser!.uid,
          req.authUser!.email || req.authUser!.uid
        );
        return res.json({ ok: true, file: updated });
      } catch (err) {
        return res.status(400).json({
          ok: false,
          error: err instanceof Error ? err.message : 'تعذرت أرشفة الملف',
        });
      }
    }
  );

  router.get('/admin/treasury-security/files/:id/compare', deps.requireAdmin, (req: Request, res: Response) => {
    try {
      const comparison = files.compareLatestWithPrevious(sanitizePlainText(req.params.id, 80));
      return res.json({ ok: true, comparison });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذرت مقارنة الإصدارات',
      });
    }
  });

  router.post(
    '/admin/treasury-security/files/:id/rollback',
    deps.requireAdmin,
    requireRole(VAULT_WRITE_ROLES),
    (req: AuthReq, res: Response) => {
      try {
        const targetVersion = Number(req.body?.targetVersion);
        if (!Number.isInteger(targetVersion) || targetVersion < 1) {
          return res.status(400).json({ ok: false, error: 'رقم الإصدار غير صالح' });
        }
        const updated = files.rollbackToVersion(
          sanitizePlainText(req.params.id, 80),
          targetVersion,
          req.authUser!.uid,
          req.authUser!.email || req.authUser!.uid
        );
        return res.json({ ok: true, file: updated });
      } catch (err) {
        return res.status(400).json({
          ok: false,
          error: err instanceof Error ? err.message : 'تعذر الرجوع إلى الإصدار المطلوب',
        });
      }
    }
  );

  router.post(
    '/admin/treasury-security/files/:id/download-token',
    deps.requireAdmin,
    requireRole(VAULT_WRITE_ROLES),
    (req: AuthReq, res: Response) => {
      try {
        const issued = files.issueDownloadToken(
          sanitizePlainText(req.params.id, 80),
          req.authUser!.uid,
          req.authUser!.email || req.authUser!.uid
        );
        return res.json({
          ok: true,
          token: issued.token,
          expiresAtIso: issued.expiresAtIso,
          downloadPath: `/api/admin/treasury-security/files/download?token=${encodeURIComponent(issued.token)}`,
        });
      } catch (err) {
        return res.status(400).json({
          ok: false,
          error: err instanceof Error ? err.message : 'تعذر إصدار رابط التنزيل المؤقت',
        });
      }
    }
  );

  router.get('/admin/treasury-security/files/download', deps.requireAdmin, (req: Request, res: Response) => {
    try {
      const token = String(req.query.token || '').trim();
      if (!token) {
        return res.status(400).json({ ok: false, error: 'رمز التنزيل مطلوب' });
      }
      const item = files.resolveDownloadToken(token);
      const safeName = item.fileName.replace(/["\r\n\\]/g, '_');
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');
      return res.send(item.buffer);
    } catch (err) {
      return res.status(403).json({
        ok: false,
        error: err instanceof Error ? err.message : 'رابط التنزيل غير صالح أو منتهي الصلاحية',
      });
    }
  });

  return router;
}
