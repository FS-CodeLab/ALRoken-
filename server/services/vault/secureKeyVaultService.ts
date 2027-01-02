import crypto from 'node:crypto';
import fs from 'node:fs';
import {
  decryptAesGcmJson,
  encryptAesGcmJson,
  getVaultSecretValues,
  setVaultSecret,
} from '../../securityEngine.ts';
import { validateTronXpub } from '../../tronCrypto.ts';
import { assertSafeSignerEndpoint } from '../../tron/externalSignerClient.ts';
import {
  getTreasuryWalletConfig,
  OFFICIAL_MAINNET_USDT_CONTRACT,
  type TronEnvNetwork,
} from '../../config/tron.config.ts';
import { tronNileVerificationService } from '../../tron/tronNileVerificationService.ts';
import { checkTronConnection } from '../tron/tron.connection.ts';

export const ALLOWED_VAULT_KEYS = [
  'TRONGRID_API_KEY',
  'TRON_NILE_API_KEY',
  'TRON_MAINNET_API_KEY',
  'TRON_HD_XPUB',
  'TRON_SIGNER_PROVIDER',
  'TRON_SIGNER_ENDPOINT',
  'TRON_SIGNER_SECRET',
] as const;

export type AllowedVaultKey = (typeof ALLOWED_VAULT_KEYS)[number];

export const PROHIBITED_VAULT_KEYS = new Set<string>([
  'TRON_HD_MNEMONIC',
  'TRON_HOT_WALLET_PRIVATE_KEY',
  'PRIVATE_KEY',
  'TRON_PRIVATE_KEY',
  'HOT_WALLET_PRIVATE_KEY',
  'SEED_PHRASE',
  'MNEMONIC',
  'RECOVERY_PHRASE',
]);

export type VaultKeyBadgeStatus =
  | 'CONFIGURED' // محفوظ
  | 'MISSING' // مفقود
  | 'INVALID' // غير صالح
  | 'CONNECTED' // متصل
  | 'DISCONNECTED'; // غير متصل

export type ReadinessCheckState =
  | 'COMPLETED' // مكتمل
  | 'INCOMPLETE' // غير مكتمل
  | 'TESTING' // قيد الفحص
  | 'FAILED'; // فشل الفحص

export interface VaultKeyMetadata {
  key: AllowedVaultKey;
  status: VaultKeyBadgeStatus;
  statusLabelAr: string;
  source: 'VAULT' | 'ENV' | 'NONE';
  scope: 'SHARED' | 'NILE' | 'MAINNET' | 'HD_WALLET' | 'SIGNER';
  errorCode?: string;
  noteAr?: string;
  updatedAt?: string;
  updatedBy?: string;
}

export interface SignerProbeResult {
  checkedAtIso: string;
  SIGNER_PROVIDER_CONFIGURED: boolean;
  SIGNER_ENDPOINT_CONFIGURED: boolean;
  SIGNER_SECRET_CONFIGURED: boolean;
  SIGNER_CONNECTION_STATUS: 'CONNECTED' | 'DISCONNECTED' | 'NOT_CONFIGURED';
  SIGNER_PUBLIC_KEY_VERIFIED: boolean;
  SIGNER_NETWORK_MATCH: boolean;
  SIGNER_DISABLED: boolean;
  challengeNonce?: string;
  httpStatus?: number | null;
  detailAr: string;
}

export interface ReadinessCheckRecord {
  key:
    | 'nile_tests_passed'
    | 'signer_ready'
    | 'ownership_verified'
    | 'mainnet_contract_verified'
    | 'controlled_prod_test'
    | 'security_review';
  labelAr: string;
  state: ReadinessCheckState;
  stateLabelAr: string;
  evidence: string | null;
  checkedAt: string | null;
  checkedBy: string | null;
}

export interface SecurityAuditEntry {
  id: string;
  actorUid: string;
  actorRole: string;
  action: string;
  target: string;
  detail: string;
  createdAt: string;
}

interface PersistedVaultMetaState {
  version: number;
  secretsUpdated: Record<string, { updatedAt: string; updatedBy: string; invalidCode?: string; noteAr?: string }>;
  lastSignerProbe: SignerProbeResult | null;
  readinessChecks: ReadinessCheckRecord[];
  ownershipProofEvidence: {
    verified: boolean;
    address: string;
    network: TronEnvNetwork;
    verifiedAt: string | null;
    nonce: string | null;
  };
  auditLogs: SecurityAuditEntry[];
}

const VAULT_ENTRY_ID = 'rukn_advanced_tron_security_vault';
const DEFAULT_META_PATH = '/tmp/rukn_secure_key_vault_meta_v1.enc';

const BADGE_LABELS_AR: Record<VaultKeyBadgeStatus, string> = {
  CONFIGURED: 'محفوظ',
  MISSING: 'مفقود',
  INVALID: 'غير صالح',
  CONNECTED: 'متصل',
  DISCONNECTED: 'غير متصل',
};

const READINESS_LABELS_AR: Record<ReadinessCheckState, string> = {
  COMPLETED: 'مكتمل',
  INCOMPLETE: 'غير مكتمل',
  TESTING: 'قيد الفحص',
  FAILED: 'فشل الفحص',
};

function defaultReadinessChecks(): ReadinessCheckRecord[] {
  return [
    {
      key: 'nile_tests_passed',
      labelAr: 'نجاح اختبارات شبكة Nile Testnet',
      state: 'INCOMPLETE',
      stateLabelAr: READINESS_LABELS_AR.INCOMPLETE,
      evidence: null,
      checkedAt: null,
      checkedBy: null,
    },
    {
      key: 'signer_ready',
      labelAr: 'ربط خدمة التوقيع الخارجي الحقيقية (TRON_SIGNER_*)',
      state: 'INCOMPLETE',
      stateLabelAr: READINESS_LABELS_AR.INCOMPLETE,
      evidence: null,
      checkedAt: null,
      checkedBy: null,
    },
    {
      key: 'ownership_verified',
      labelAr: 'إثبات ملكية محفظة RUKN Treasury',
      state: 'INCOMPLETE',
      stateLabelAr: READINESS_LABELS_AR.INCOMPLETE,
      evidence: null,
      checkedAt: null,
      checkedBy: null,
    },
    {
      key: 'mainnet_contract_verified',
      labelAr: 'التحقق من عقد USDT الرسمي على Mainnet',
      state: 'INCOMPLETE',
      stateLabelAr: READINESS_LABELS_AR.INCOMPLETE,
      evidence: null,
      checkedAt: null,
      checkedBy: null,
    },
    {
      key: 'controlled_prod_test',
      labelAr: 'نجاح اختبار تحويل إنتاجي مضبوط',
      state: 'INCOMPLETE',
      stateLabelAr: READINESS_LABELS_AR.INCOMPLETE,
      evidence: null,
      checkedAt: null,
      checkedBy: null,
    },
    {
      key: 'security_review',
      labelAr: 'مراجعة الصلاحيات وحماية المفاتيح والسيولة',
      state: 'INCOMPLETE',
      stateLabelAr: READINESS_LABELS_AR.INCOMPLETE,
      evidence: null,
      checkedAt: null,
      checkedBy: null,
    },
  ];
}

function initialMeta(): PersistedVaultMetaState {
  return {
    version: 1,
    secretsUpdated: {},
    lastSignerProbe: null,
    readinessChecks: defaultReadinessChecks(),
    ownershipProofEvidence: {
      verified: false,
      address: getTreasuryWalletConfig('nile').treasuryWalletAddress,
      network: 'nile',
      verifiedAt: null,
      nonce: null,
    },
    auditLogs: [],
  };
}

export class SecureKeyVaultService {
  private readonly metaPath: string;
  private readonly memoryOnly: boolean;
  private readonly memorySecrets = new Map<string, string>();
  private meta: PersistedVaultMetaState;

  constructor(options?: { metaPath?: string }) {
    this.metaPath = options?.metaPath ?? DEFAULT_META_PATH;
    this.memoryOnly = this.metaPath === ':memory:';
    this.meta = this.loadMeta();
  }

  private loadMeta(): PersistedVaultMetaState {
    if (this.memoryOnly) return initialMeta();
    try {
      if (!fs.existsSync(this.metaPath)) return initialMeta();
      const raw = fs.readFileSync(this.metaPath, 'utf8').trim();
      if (!raw) return initialMeta();
      const parsed = decryptAesGcmJson<PersistedVaultMetaState>(raw);
      if (!parsed || typeof parsed !== 'object') return initialMeta();
      return {
        version: 1,
        secretsUpdated: parsed.secretsUpdated || {},
        lastSignerProbe: parsed.lastSignerProbe || null,
        readinessChecks:
          Array.isArray(parsed.readinessChecks) && parsed.readinessChecks.length === 6
            ? parsed.readinessChecks
            : defaultReadinessChecks(),
        ownershipProofEvidence: parsed.ownershipProofEvidence || initialMeta().ownershipProofEvidence,
        auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
      };
    } catch {
      return initialMeta();
    }
  }

  private saveMeta(): void {
    if (this.memoryOnly) return;
    try {
      const sealed = encryptAesGcmJson(this.meta);
      const tmp = `${this.metaPath}.tmp`;
      fs.writeFileSync(tmp, sealed, { mode: 0o600 });
      fs.renameSync(tmp, this.metaPath);
    } catch {
      // Keep memory consistent
    }
  }

  private addAudit(actorUid: string, actorRole: string, action: string, target: string, detail: string): void {
    this.meta.auditLogs.unshift({
      id: crypto.randomUUID(),
      actorUid,
      actorRole,
      action,
      target,
      detail,
      createdAt: new Date().toISOString(),
    });
    if (this.meta.auditLogs.length > 500) this.meta.auditLogs.length = 500;
    this.saveMeta();
  }

  private readRawVaultMap(): Record<string, string> {
    if (this.memoryOnly) {
      return Object.fromEntries(this.memorySecrets.entries());
    }
    const stored = getVaultSecretValues(VAULT_ENTRY_ID) || {};
    const legacy = getVaultSecretValues('usdt_tron_custody') || {};
    // Only allow approved keys (never return prohibited legacy secrets)
    const merged: Record<string, string> = {};
    for (const k of ALLOWED_VAULT_KEYS) {
      if (stored[k]?.trim()) merged[k] = stored[k].trim();
      else if (legacy[k]?.trim()) merged[k] = legacy[k].trim();
    }
    return merged;
  }

  private getEffectiveSecret(key: AllowedVaultKey): { value: string; source: 'VAULT' | 'ENV' | 'NONE' } {
    const vaultMap = this.readRawVaultMap();
    if (vaultMap[key]?.trim()) {
      return { value: vaultMap[key].trim(), source: 'VAULT' };
    }
    const envVal = String(process.env[key] || '').trim();
    if (envVal) {
      return { value: envVal, source: 'ENV' };
    }
    return { value: '', source: 'NONE' };
  }

  /**
   * Saves one or more ALLOWED keys into AES-256-GCM server vault.
   * Strictly rejects TRON_HD_MNEMONIC, TRON_HOT_WALLET_PRIVATE_KEY, seed phrases, and raw private keys.
   * NEVER logs or echoes back secret values.
   */
  saveSecrets(
    input: Record<string, unknown>,
    actorUid: string,
    actorRole: string
  ): { savedKeys: AllowedVaultKey[]; statuses: VaultKeyMetadata[] } {
    // 1. Strictly reject prohibited keys anywhere in payload
    for (const rawKey of Object.keys(input || {})) {
      const upper = rawKey.toUpperCase();
      if (PROHIBITED_VAULT_KEYS.has(upper) || /MNEMONIC|SEED|PRIVATE_KEY/i.test(upper)) {
        this.addAudit(
          actorUid,
          actorRole,
          'VAULT_PROHIBITED_KEY_REJECTED',
          upper,
          'تم رفض محاولة تخزين مفتاح خاص أو عبارة استرداد في خزنة النظام.'
        );
        throw new Error(
          `يُمنع منعاً باتاً تخزين ${upper} في قاعدة البيانات أو واجهة الإدارة. استخدم خدمة توقيع خارجية معزولة (HSM/MPC).`
        );
      }
    }

    const existing = this.readRawVaultMap();
    const toPersist: Record<string, string> = { ...existing };
    const savedKeys: AllowedVaultKey[] = [];
    const now = new Date().toISOString();

    for (const key of ALLOWED_VAULT_KEYS) {
      const raw = input[key];
      if (typeof raw !== 'string') continue;
      const val = raw.trim();
      if (!val) continue;

      if (key === 'TRON_HD_XPUB') {
        const check = validateTronXpub(val);
        if (!check.valid) {
          this.meta.secretsUpdated[key] = {
            updatedAt: now,
            updatedBy: actorUid,
            invalidCode: check.code === 'XPUB_MISSING' ? 'HD_WALLET_NOT_CONFIGURED' : 'HD_XPUB_INVALID_FORMAT',
            noteAr: check.reasonAr,
          };
          this.addAudit(
            actorUid,
            actorRole,
            'VAULT_XPUB_REJECTED',
            'TRON_HD_XPUB',
            `HD_XPUB_INVALID_FORMAT (${check.code})`
          );
          throw new Error(
            `HD_XPUB_INVALID_FORMAT: ${check.reasonAr || 'المفتاح الممتد TRON_HD_XPUB غير صالح (يجب أن يكون 78 بايت BIP-32).'}`
          );
        }
      }

      if (key === 'TRON_SIGNER_ENDPOINT') {
        try {
          assertSafeSignerEndpoint(val);
        } catch (err) {
          this.addAudit(actorUid, actorRole, 'VAULT_ENDPOINT_REJECTED', key, 'عنوان خدمة التوقيع غير آمن');
          throw new Error(err instanceof Error ? err.message : 'عنوان خدمة التوقيع غير صالح');
        }
      }

      // Guard against accidentally pasting a 64-hex private key into API key or provider fields
      if (
        (key === 'TRONGRID_API_KEY' || key === 'TRON_NILE_API_KEY' || key === 'TRON_MAINNET_API_KEY' || key === 'TRON_SIGNER_PROVIDER') &&
        /^(0x)?[0-9a-fA-F]{64}$/.test(val)
      ) {
        this.addAudit(actorUid, actorRole, 'VAULT_SECRET_SUSPECT_PRIVATE_KEY', key, 'تم رفض قيمة تشبه مفتاحاً خاصاً');
        throw new Error('تم رفض القيمة لأنها تطابق صيغة مفتاح خاص (64 حرفاً سداسياً عشرياً).');
      }

      // Reject mnemonic-like multi-word seed phrases in any field
      const words = val.split(/\s+/).filter(Boolean);
      if (words.length === 12 || words.length === 24) {
        this.addAudit(actorUid, actorRole, 'VAULT_SECRET_SUSPECT_MNEMONIC', key, 'تم رفض قيمة تشبه عبارة استرداد');
        throw new Error('تم رفض القيمة لأنها تطابق صيغة عبارة استرداد (Seed Phrase).');
      }

      toPersist[key] = val;
      if (this.memoryOnly) this.memorySecrets.set(key, val);
      savedKeys.push(key);
      this.meta.secretsUpdated[key] = { updatedAt: now, updatedBy: actorUid };
    }

    if (savedKeys.length === 0) {
      throw new Error('لم يتم إرسال أي إعداد غير فارغ من المتغيرات المسموح بها.');
    }

    if (!this.memoryOnly) {
      setVaultSecret({
        entryId: VAULT_ENTRY_ID,
        category: 'WALLET_RAIL',
        label: 'RUKN Secure Key Vault (TRON & External Signer)',
        secrets: toPersist,
      });
    }

    // Reset signer probe if signer config changed so stale verification cannot remain
    if (savedKeys.some((k) => k.startsWith('TRON_SIGNER_'))) {
      this.meta.lastSignerProbe = null;
      this.updateReadinessCheck('signer_ready', 'INCOMPLETE', null, actorUid);
    }

    this.addAudit(
      actorUid,
      actorRole,
      'VAULT_SECRETS_UPDATED',
      savedKeys.join(','),
      `تم تحديث ${savedKeys.length} إعداد(ات) مشفرة على الخادم دون كشف القيم.`
    );

    return { savedKeys, statuses: this.getPublicVaultStatuses() };
  }

  deleteSecret(key: AllowedVaultKey, actorUid: string, actorRole: string): VaultKeyMetadata[] {
    if (!ALLOWED_VAULT_KEYS.includes(key)) {
      throw new Error('اسم الإعداد غير مسموح');
    }
    if (this.memoryOnly) {
      this.memorySecrets.delete(key);
    } else {
      const existing = this.readRawVaultMap();
      delete existing[key];
      setVaultSecret({
        entryId: VAULT_ENTRY_ID,
        category: 'WALLET_RAIL',
        label: 'RUKN Secure Key Vault (TRON & External Signer)',
        secrets: existing,
      });
    }
    delete this.meta.secretsUpdated[key];
    if (key.startsWith('TRON_SIGNER_')) {
      this.meta.lastSignerProbe = null;
      this.updateReadinessCheck('signer_ready', 'INCOMPLETE', null, actorUid);
    }
    this.addAudit(actorUid, actorRole, 'VAULT_SECRET_REMOVED', key, 'تمت إزالة الإعداد من خزنة الخادم');
    return this.getPublicVaultStatuses();
  }

  /**
   * Returns metadata/status badges ONLY — NEVER returns any secret value!
   */
  getPublicVaultStatuses(): VaultKeyMetadata[] {
    const scopeMap: Record<AllowedVaultKey, VaultKeyMetadata['scope']> = {
      TRONGRID_API_KEY: 'SHARED',
      TRON_NILE_API_KEY: 'NILE',
      TRON_MAINNET_API_KEY: 'MAINNET',
      TRON_HD_XPUB: 'HD_WALLET',
      TRON_SIGNER_PROVIDER: 'SIGNER',
      TRON_SIGNER_ENDPOINT: 'SIGNER',
      TRON_SIGNER_SECRET: 'SIGNER',
    };

    const probe = this.meta.lastSignerProbe;
    return ALLOWED_VAULT_KEYS.map((key) => {
      const { value, source } = this.getEffectiveSecret(key);
      const metaRec = this.meta.secretsUpdated[key];

      let status: VaultKeyBadgeStatus = value ? 'CONFIGURED' : 'MISSING';
      let errorCode: string | undefined;
      let noteAr: string | undefined;

      if (key === 'TRON_HD_XPUB') {
        if (!value) {
          status = 'MISSING';
          errorCode = 'HD_WALLET_NOT_CONFIGURED';
          noteAr = 'اختياري: غير مضبوط لاشتقاق عناوين المستخدمين. لا يمنع مراقبة عنوان الخزينة الثابت.';
        } else {
          const xcheck = validateTronXpub(value);
          if (!xcheck.valid) {
            status = 'INVALID';
            errorCode = 'HD_XPUB_INVALID_FORMAT';
            noteAr = xcheck.reasonAr;
          } else {
            status = 'CONFIGURED';
            noteAr = 'مفتاح BIP-32 ممتد صالح (78 بايت Base58Check).';
          }
        }
      }

      if (key === 'TRON_SIGNER_ENDPOINT' && value) {
        try {
          assertSafeSignerEndpoint(value);
          if (probe?.SIGNER_CONNECTION_STATUS === 'CONNECTED') {
            status = 'CONNECTED';
          } else if (probe?.SIGNER_CONNECTION_STATUS === 'DISCONNECTED') {
            status = 'DISCONNECTED';
          }
        } catch (err) {
          status = 'INVALID';
          errorCode = 'SIGNER_INVALID_ENDPOINT';
          noteAr = err instanceof Error ? err.message : 'عنوان خدمة التوقيع غير آمن';
        }
      }

      return {
        key,
        status,
        statusLabelAr: BADGE_LABELS_AR[status],
        source,
        scope: scopeMap[key],
        ...(errorCode ? { errorCode } : {}),
        ...(noteAr ? { noteAr } : {}),
        updatedAt: metaRec?.updatedAt,
        updatedBy: metaRec?.updatedBy,
      };
    });
  }

  /**
   * Real external signer connectivity + non-financial message signing challenge test.
   * ZERO fake signer, ZERO private keys stored here, keeps SIGNER_DISABLED=true on any failure.
   */
  async testSignerConnection(
    network: TronEnvNetwork,
    actorUid: string,
    actorRole: string,
    fetchImpl: typeof fetch = fetch
  ): Promise<SignerProbeResult> {
    const provider = this.getEffectiveSecret('TRON_SIGNER_PROVIDER').value;
    const endpoint = this.getEffectiveSecret('TRON_SIGNER_ENDPOINT').value;
    const secret = this.getEffectiveSecret('TRON_SIGNER_SECRET').value;
    const treasury = getTreasuryWalletConfig(network);
    const checkedAtIso = new Date().toISOString();

    const providerOk = Boolean(provider);
    const endpointPresent = Boolean(endpoint);
    const secretOk = Boolean(secret);

    if (!providerOk || !endpointPresent || !secretOk) {
      const result: SignerProbeResult = {
        checkedAtIso,
        SIGNER_PROVIDER_CONFIGURED: providerOk,
        SIGNER_ENDPOINT_CONFIGURED: endpointPresent,
        SIGNER_SECRET_CONFIGURED: secretOk,
        SIGNER_CONNECTION_STATUS: 'NOT_CONFIGURED',
        SIGNER_PUBLIC_KEY_VERIFIED: false,
        SIGNER_NETWORK_MATCH: false,
        SIGNER_DISABLED: true,
        httpStatus: null,
        detailAr: 'خدمة التوقيع غير مكتملة الإعداد (SIGNER_DISABLED=true). أضف TRON_SIGNER_PROVIDER وTRON_SIGNER_ENDPOINT وTRON_SIGNER_SECRET.',
      };
      this.meta.lastSignerProbe = result;
      this.updateReadinessCheck('signer_ready', 'INCOMPLETE', 'متغيرات خدمة التوقيع ناقصة', actorUid);
      this.addAudit(actorUid, actorRole, 'SIGNER_PROBE_INCOMPLETE', network, result.detailAr);
      return result;
    }

    let safeUrl: URL;
    try {
      safeUrl = assertSafeSignerEndpoint(endpoint);
    } catch (err) {
      const result: SignerProbeResult = {
        checkedAtIso,
        SIGNER_PROVIDER_CONFIGURED: true,
        SIGNER_ENDPOINT_CONFIGURED: false,
        SIGNER_SECRET_CONFIGURED: true,
        SIGNER_CONNECTION_STATUS: 'DISCONNECTED',
        SIGNER_PUBLIC_KEY_VERIFIED: false,
        SIGNER_NETWORK_MATCH: false,
        SIGNER_DISABLED: true,
        httpStatus: null,
        detailAr: err instanceof Error ? err.message : 'عنوان خدمة التوقيع غير آمن',
      };
      this.meta.lastSignerProbe = result;
      this.updateReadinessCheck('signer_ready', 'FAILED', result.detailAr, actorUid);
      this.addAudit(actorUid, actorRole, 'SIGNER_PROBE_INVALID_ENDPOINT', network, result.detailAr);
      return result;
    }

    const nonce = crypto.randomBytes(16).toString('hex');
    const ts = String(Math.floor(Date.now() / 1000));
    const challengePayload = JSON.stringify({
      type: 'NON_FINANCIAL_HEALTH_CHALLENGE',
      network,
      treasuryAddress: treasury.treasuryWalletAddress,
      nonce,
      timestamp: ts,
    });
    const hmac = crypto.createHmac('sha256', secret).update(`${ts}.${challengePayload}`).digest('hex');

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const base = safeUrl.toString().replace(/\/+$/, '');
      const res = await fetchImpl(`${base}/health`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'X-Signer-Provider': provider,
          'X-Signer-Timestamp': ts,
          'X-Signer-Signature': hmac,
        },
        body: challengePayload,
        signal: controller.signal,
      });

      if (!res.ok) {
        const result: SignerProbeResult = {
          checkedAtIso,
          SIGNER_PROVIDER_CONFIGURED: true,
          SIGNER_ENDPOINT_CONFIGURED: true,
          SIGNER_SECRET_CONFIGURED: true,
          SIGNER_CONNECTION_STATUS: 'DISCONNECTED',
          SIGNER_PUBLIC_KEY_VERIFIED: false,
          SIGNER_NETWORK_MATCH: false,
          SIGNER_DISABLED: true,
          challengeNonce: nonce,
          httpStatus: res.status,
          detailAr: `فشل الاتصال بخدمة التوقيع (${provider}) برمز HTTP ${res.status}.`,
        };
        this.meta.lastSignerProbe = result;
        this.updateReadinessCheck('signer_ready', 'FAILED', result.detailAr, actorUid);
        this.addAudit(actorUid, actorRole, 'SIGNER_PROBE_FAILED', network, `HTTP ${res.status}`);
        return result;
      }

      const body = (await res.json()) as {
        ok?: boolean;
        network?: string;
        treasuryAddress?: string;
        signatureHex?: string;
        publicKeyVerified?: boolean;
      };
      const networkMatch = String(body.network || '').toLowerCase() === network;
      const pubKeyVerified = Boolean(
        body.publicKeyVerified === true &&
          body.treasuryAddress === treasury.treasuryWalletAddress &&
          typeof body.signatureHex === 'string' &&
          /^[0-9a-fA-F]{128,132}$/.test(body.signatureHex)
      );
      const ready = Boolean(body.ok && networkMatch && pubKeyVerified);

      const result: SignerProbeResult = {
        checkedAtIso,
        SIGNER_PROVIDER_CONFIGURED: true,
        SIGNER_ENDPOINT_CONFIGURED: true,
        SIGNER_SECRET_CONFIGURED: true,
        SIGNER_CONNECTION_STATUS: 'CONNECTED',
        SIGNER_PUBLIC_KEY_VERIFIED: pubKeyVerified,
        SIGNER_NETWORK_MATCH: networkMatch,
        SIGNER_DISABLED: !ready,
        challengeNonce: nonce,
        httpStatus: res.status,
        detailAr: ready
          ? 'تم التحقق من اتصال خدمة التوقيع والمفتاح العام ومطابقة الشبكة عبر رسالة غير مالية.'
          : 'تم الاتصال بخدمة التوقيع لكن لم يكتمل إثبات المفتاح العام أو تطابق الشبكة — يظل SIGNER_DISABLED=true.',
      };
      this.meta.lastSignerProbe = result;
      this.updateReadinessCheck(
        'signer_ready',
        ready ? 'COMPLETED' : 'FAILED',
        `nonce=${nonce};netMatch=${networkMatch};pubKey=${pubKeyVerified}`,
        actorUid
      );
      this.addAudit(actorUid, actorRole, ready ? 'SIGNER_PROBE_VERIFIED' : 'SIGNER_PROBE_MISMATCH', network, result.detailAr);
      return result;
    } catch {
      const result: SignerProbeResult = {
        checkedAtIso,
        SIGNER_PROVIDER_CONFIGURED: true,
        SIGNER_ENDPOINT_CONFIGURED: true,
        SIGNER_SECRET_CONFIGURED: true,
        SIGNER_CONNECTION_STATUS: 'DISCONNECTED',
        SIGNER_PUBLIC_KEY_VERIFIED: false,
        SIGNER_NETWORK_MATCH: false,
        SIGNER_DISABLED: true,
        challengeNonce: nonce,
        httpStatus: null,
        detailAr: 'تعذر الوصول إلى نقطة اتصال خدمة التوقيع الخارجي (SIGNER_DISABLED=true).',
      };
      this.meta.lastSignerProbe = result;
      this.updateReadinessCheck('signer_ready', 'FAILED', result.detailAr, actorUid);
      this.addAudit(actorUid, actorRole, 'SIGNER_PROBE_UNREACHABLE', network, result.detailAr);
      return result;
    } finally {
      clearTimeout(timer);
    }
  }

  updateReadinessCheck(
    key: ReadinessCheckRecord['key'],
    state: ReadinessCheckState,
    evidence: string | null,
    actorUid: string
  ): void {
    const item = this.meta.readinessChecks.find((c) => c.key === key);
    if (!item) return;
    // Never mark COMPLETED without real recorded evidence
    const effectiveState: ReadinessCheckState = state === 'COMPLETED' && !evidence ? 'INCOMPLETE' : state;
    item.state = effectiveState;
    item.stateLabelAr = READINESS_LABELS_AR[effectiveState];
    item.evidence = evidence;
    item.checkedAt = new Date().toISOString();
    item.checkedBy = actorUid;
    this.saveMeta();
  }

  recordOwnershipVerified(address: string, network: TronEnvNetwork, nonce: string, actorUid: string): void {
    const now = new Date().toISOString();
    this.meta.ownershipProofEvidence = {
      verified: true,
      address,
      network,
      verifiedAt: now,
      nonce,
    };
    this.updateReadinessCheck(
      'ownership_verified',
      'COMPLETED',
      `TIP-191 verified for ${address} (${network}) nonce=${nonce}`,
      actorUid
    );
    this.addAudit(actorUid, 'ADMIN', 'TREASURY_OWNERSHIP_VERIFIED', address, `network=${network}, nonce=${nonce}`);
  }

  /**
   * Executes real read-only readiness checks against Nile & Mainnet RPC + USDT contract.
   * NEVER fakes completion of signer, ownership, controlled prod transfer, or security review.
   */
  async runLiveReadinessChecks(actorUid: string, actorRole: string) {
    const [nileConn, mainnetConn, mainnetContract, nileContract] = await Promise.all([
      checkTronConnection('nile'),
      checkTronConnection('mainnet'),
      tronNileVerificationService.verifyOfficialUsdtContract({
        network: 'mainnet',
        contractAddress: OFFICIAL_MAINNET_USDT_CONTRACT,
      }),
      tronNileVerificationService.verifyOfficialUsdtContract({
        network: 'nile',
        contractAddress: getTreasuryWalletConfig('nile').usdtContractAddress || undefined,
      }),
    ]);

    this.updateReadinessCheck(
      'mainnet_contract_verified',
      mainnetContract.isTrc20Verified ? 'COMPLETED' : 'FAILED',
      mainnetContract.isTrc20Verified
        ? `Mainnet USDT ${mainnetContract.onChainSymbol} decimals=${mainnetContract.onChainDecimals}`
        : `status=${mainnetContract.status}`,
      actorUid
    );

    const nileOk = nileConn.rpcConnected && nileContract.isTrc20Verified;
    this.updateReadinessCheck(
      'nile_tests_passed',
      nileOk ? 'COMPLETED' : nileConn.rpcConnected ? 'INCOMPLETE' : 'FAILED',
      `rpc=${nileConn.rpcConnected}, block=${nileConn.latestBlockNumber ?? 'null'}, contract=${nileContract.contractGateStatus}`,
      actorUid
    );

    this.addAudit(
      actorUid,
      actorRole,
      'READINESS_CHECKS_EXECUTED',
      'nile,mainnet',
      `nileRpc=${nileConn.rpcConnected}, mainnetRpc=${mainnetConn.rpcConnected}, mainnetUsdt=${mainnetContract.contractGateStatus}`
    );

    return {
      checkedAtIso: new Date().toISOString(),
      nile: {
        rpcConnected: nileConn.rpcConnected,
        apiKeyConfigured: nileConn.apiKeyConfigured,
        apiRateLimited: nileConn.apiRateLimited,
        latestBlockNumber: nileConn.latestBlockNumber,
        responseTimeMs: nileConn.responseTimeMs,
        contractGateStatus: nileContract.contractGateStatus,
        ready: nileOk && this.meta.lastSignerProbe?.SIGNER_DISABLED === false,
      },
      mainnet: {
        rpcConnected: mainnetConn.rpcConnected,
        apiKeyConfigured: mainnetConn.apiKeyConfigured,
        apiRateLimited: mainnetConn.apiRateLimited,
        latestBlockNumber: mainnetConn.latestBlockNumber,
        responseTimeMs: mainnetConn.responseTimeMs,
        contractGateStatus: mainnetContract.contractGateStatus,
        ready: this.meta.readinessChecks.every((c) => c.state === 'COMPLETED'),
      },
      readinessChecks: this.getReadinessChecks(),
    };
  }

  getReadinessChecks(): ReadinessCheckRecord[] {
    return this.meta.readinessChecks.map((c) => ({ ...c }));
  }

  getLastSignerProbe(): SignerProbeResult | null {
    return this.meta.lastSignerProbe ? { ...this.meta.lastSignerProbe } : null;
  }

  getOwnershipEvidence() {
    return { ...this.meta.ownershipProofEvidence };
  }

  getAuditLogs(limit = 100): SecurityAuditEntry[] {
    return this.meta.auditLogs.slice(0, limit).map((a) => ({ ...a }));
  }

  getOverview() {
    return {
      statuses: this.getPublicVaultStatuses(),
      lastSignerProbe: this.getLastSignerProbe(),
      readinessChecks: this.getReadinessChecks(),
      ownershipEvidence: this.getOwnershipEvidence(),
      prohibitedKeysPolicy: ['TRON_HD_MNEMONIC', 'TRON_HOT_WALLET_PRIVATE_KEY', 'Private Keys', 'Seed Phrases'],
      auditLogs: this.getAuditLogs(60),
    };
  }
}

export const defaultSecureKeyVaultService = new SecureKeyVaultService();
