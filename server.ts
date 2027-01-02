import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  calculateTransferFee,
  formatMinorUnits,
  maskPhone,
  normalizePhoneE164,
  toMinorUnits,
  type Currency,
} from './src/lib/ledgerEngine.ts';
import {
  DEFAULT_SMS_TEMPLATES,
  formatArabicSmsDate,
  renderSmsTemplate,
  type SmsTemplateOperationType,
  type SmsTemplateVariables,
} from './src/lib/smsTemplateEngine.ts';
import {
  checkTweetSmsAccount,
  DEFAULT_TWEETSMS_BASE_URL,
  getTweetSmsArchive,
  getTweetSmsMessageDetails,
  listTweetSmsSenders,
  normalizeTweetSmsBaseUrl,
  requestTweetSmsSender,
  sendTweetSmsMessage,
} from './server/tweetSms.ts';
import { assertValidExternalHttpsUrl } from './server/urlSecurity.ts';
import {
  checkSlidingRateLimit,
  clearAuthFailures,
  dispatchSignedWebhook,
  getAdminTotpStatus,
  getBruteForceSummary,
  getVaultSecretValues,
  inspectCertificatePemExpiry,
  isAuthSubjectLocked,
  isSameOriginOrAllowedApiRequest,
  listUserDeviceSessions,
  listVaultInventoryMetadata,
  maskIpAddress,
  recordAuthFailure,
  registerOrRefreshSession,
  revokeAllDevicesForUser,
  sanitizePlainText,
  setVaultSecret,
  setupAdminTotp,
  verifyAndEnableAdminTotp,
  verifyWebhookSignature,
  type CertExpiryReport,
} from './server/securityEngine.ts';
import {
  createEncryptedBackupSnapshot,
  ensurePreUpgradeBaselineBackup,
  getSealedBackupDownload,
  listEncryptedBackups,
  verifyBackupSnapshotIntegrity,
} from './server/backupEngine.ts';
import { getServerMonitoringMetrics, recordApiTelemetry } from './server/monitoringEngine.ts';
import type { AdminRole } from './src/lib/ledgerEngine.ts';
import { createRuknPartnerApiEngine } from './server/ruknPartnerApi.ts';
import {
  CURRENT_APP_VERSION,
  CURRENT_VERSION_CODE,
  DEFAULT_APP_RELEASE_POLICY,
  DEFAULT_GITHUB_REPO_URL,
  normalizeHttpsReleaseUrl,
  type AppReleasePolicy,
} from './src/lib/appVersion.ts';
import { maskSecretTail } from './src/lib/providers/smsProviderAdapter.ts';
import { createEnterpriseRouter } from './server/enterpriseRouter.ts';
import { createExternalHubRouter } from './server/externalHubRouter.ts';
import { createUsdtRouter } from './server/usdtRouter.ts';
import { createCorporateTreasuryRouter } from './server/corporateTreasuryRouter.ts';
import { createUsdtDisbursementRouter } from './server/usdtDisbursementRouter.ts';
import { createTronCompleteRouter } from './server/tronCompleteRouter.ts';
import { createInstantWithdrawalRouter } from './server/tron/instantWithdrawalRouter.ts';
import { createTronTreasuryMasterRouter } from './server/tronTreasuryMasterRouter.ts';
import { createFinancialApprovalRouter } from './server/financialApprovalRouter.ts';
import { createAdvancedTreasurySecurityRouter } from './server/advancedTreasurySecurityRouter.ts';
import { createNabdCashRouter } from './server/nabdCashRouter.ts';
import { createNabdV2Router } from './server/nabdV2Router.ts';
import { defaultUsdtCustodialEngine } from './server/usdtCustodialEngine.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;
const RUKN_ENV = process.env.RUKN_ENV || 'PRODUCTION';
const HMAC_SECRET = process.env.RUKN_HMAC_SECRET || crypto.randomBytes(32).toString('hex');
const ROOT_ADMIN_EMAIL = 'fras57112@gmail.com';

interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId: string;
}

const firebaseAppletConfig: FirebaseAppletConfig = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, 'firebase-applet-config.json'), 'utf8')
);

interface AuthenticatedUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  idToken: string;
}

interface AuthenticatedRequest extends Request {
  authUser?: AuthenticatedUser;
}

interface OtpChallengeRecord {
  challengeId: string;
  uid: string;
  phoneE164: string;
  purpose: string;
  otpHmac: string;
  expiresAtMs: number;
  lastSentAtMs: number;
  attempts: number;
  consumed: boolean;
}

interface IntegrationSecretBundle {
  apiKeyHash: string;
  hasApiKey: boolean;
  hasWebhookSecret: boolean;
  updatedAt: string;
}

interface SmsGatewayRuntimeState {
  apiKey: string;
  sender: string;
  baseUrl: string;
  source: 'ENV' | 'ADMIN_SESSION' | 'UNCONFIGURED';
  accountName?: string;
  lastVerifiedBalance?: number;
  updatedAt?: string;
}

const smsGatewayState: SmsGatewayRuntimeState = {
  apiKey: (process.env.TWEETSMS_API_KEY || '').trim(),
  sender: (process.env.TWEETSMS_SENDER || '').trim(),
  baseUrl: process.env.TWEETSMS_BASE_URL
    ? normalizeTweetSmsBaseUrl(process.env.TWEETSMS_BASE_URL)
    : DEFAULT_TWEETSMS_BASE_URL,
  source: process.env.TWEETSMS_API_KEY ? 'ENV' : 'UNCONFIGURED',
};

const APP_RELEASE_POLICY_PATH = path.join('/tmp', 'rukn_app_release_v1.json');

function readAppReleasePolicy(): AppReleasePolicy {
  try {
    if (fs.existsSync(APP_RELEASE_POLICY_PATH)) {
      const raw = fs.readFileSync(APP_RELEASE_POLICY_PATH, 'utf8').trim();
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<AppReleasePolicy>;
        if (parsed && parsed.latestAppVersion) {
          return {
            latestAppVersion: String(parsed.latestAppVersion || CURRENT_APP_VERSION),
            minAppVersion: String(parsed.minAppVersion || CURRENT_APP_VERSION),
            latestVersionCode: Number.isFinite(Number(parsed.latestVersionCode))
              ? Number(parsed.latestVersionCode)
              : CURRENT_VERSION_CODE,
            minVersionCode: Number.isFinite(Number(parsed.minVersionCode))
              ? Number(parsed.minVersionCode)
              : CURRENT_VERSION_CODE,
            forceUpdateEnabled: parsed.forceUpdateEnabled !== false,
            githubRepoUrl: String(parsed.githubRepoUrl || DEFAULT_GITHUB_REPO_URL),
            githubReleaseTag: String(parsed.githubReleaseTag || `v${CURRENT_APP_VERSION}`),
            apkDownloadUrl: String(parsed.apkDownloadUrl || DEFAULT_APP_RELEASE_POLICY.apkDownloadUrl),
            apkSha256: parsed.apkSha256 ? String(parsed.apkSha256) : undefined,
            releaseNotesAr: parsed.releaseNotesAr
              ? String(parsed.releaseNotesAr)
              : DEFAULT_APP_RELEASE_POLICY.releaseNotesAr,
            releaseNotesEn: parsed.releaseNotesEn
              ? String(parsed.releaseNotesEn)
              : DEFAULT_APP_RELEASE_POLICY.releaseNotesEn,
            updatedAtIso: parsed.updatedAtIso,
          };
        }
      }
    }
  } catch {
    // Fallback to build-time default release policy
  }
  return { ...DEFAULT_APP_RELEASE_POLICY, updatedAtIso: new Date().toISOString() };
}

function saveAppReleasePolicy(nextPolicy: AppReleasePolicy): AppReleasePolicy {
  const sealed: AppReleasePolicy = {
    ...nextPolicy,
    updatedAtIso: new Date().toISOString(),
  };
  try {
    fs.writeFileSync(APP_RELEASE_POLICY_PATH, JSON.stringify(sealed, null, 2), { mode: 0o600 });
  } catch {
    // Keep returning sealed object cleanly even if /tmp is read-only
  }
  return sealed;
}

const MESSAGING_PROVIDERS_META_PATH = path.join('/tmp', 'rukn_messaging_providers_meta_v1.json');

interface MessagingProviderRuntimeMeta {
  providerId: string;
  providerName?: string;
  baseUrl?: string;
  apiEndpoint?: string;
  httpMethod?: string;
  authType?: string;
  contentType?: string;
  senderName?: string;
  accountName?: string;
  maskedKeyTail?: string;
  updatedAt: string;
}

function readMessagingProvidersMeta(): Record<string, MessagingProviderRuntimeMeta> {
  try {
    if (!fs.existsSync(MESSAGING_PROVIDERS_META_PATH)) return {};
    const raw = fs.readFileSync(MESSAGING_PROVIDERS_META_PATH, 'utf8').trim();
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, MessagingProviderRuntimeMeta>)
      : {};
  } catch {
    return {};
  }
}

function saveMessagingProviderMeta(entry: MessagingProviderRuntimeMeta): void {
  try {
    const all = readMessagingProvidersMeta();
    all[entry.providerId] = entry;
    fs.writeFileSync(MESSAGING_PROVIDERS_META_PATH, JSON.stringify(all, null, 2), { mode: 0o600 });
  } catch {
    // Keep memory/vault intact if /tmp is read-only
  }
}

const otpChallenges = new Map<string, OtpChallengeRecord>();
const rateLimiterBuckets = new Map<string, { count: number; resetAt: number }>();
const integrationVault = new Map<string, IntegrationSecretBundle>();

let googleCertsCache: { certs: Record<string, string>; expiresAtMs: number } | null = null;

async function getGooglePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (googleCertsCache && now < googleCertsCache.expiresAtMs) {
    return googleCertsCache.certs;
  }
  const res = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
  );
  if (!res.ok) {
    throw new Error('تعذر جلب شهادات التحقق من Google Firebase Auth');
  }
  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const ttlMs = maxAgeMatch ? Number(maxAgeMatch[1]) * 1000 : 3600 * 1000;
  const certs = (await res.json()) as Record<string, string>;
  googleCertsCache = { certs, expiresAtMs: now + ttlMs };
  return certs;
}

function decodeJwtPart<T>(part: string): T {
  try {
    const normalized = part.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
    return JSON.parse(Buffer.from(padded, 'base64').toString('utf8')) as T;
  } catch {
    throw new Error('صيغة رمز المصادقة غير صالحة');
  }
}

async function verifyFirebaseIdToken(idToken: string): Promise<AuthenticatedUser> {
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('رمز المصادقة غير صالح');
  }
  const [headerB64, payloadB64, sigB64] = parts;
  const header = decodeJwtPart<{ alg?: string; kid?: string }>(headerB64);
  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('خوارزمية التوقيع غير معتمدة');
  }

  const certs = await getGooglePublicCerts();
  const certPem = certs[header.kid];
  if (!certPem) {
    throw new Error('شهادة التحقق للرمز غير صالحة أو منتهية');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const sigNormalized = sigB64.replace(/-/g, '+').replace(/_/g, '/');
  const sigBuffer = Buffer.from(sigNormalized, 'base64');
  if (!verifier.verify(certPem, sigBuffer)) {
    throw new Error('فشل التحقق من توقيع رمز الدخول');
  }

  const payload = decodeJwtPart<{
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    email?: string;
    email_verified?: boolean;
  }>(payloadB64);

  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.aud !== firebaseAppletConfig.projectId) {
    throw new Error('الرمز لا يخص هذا المشروع');
  }
  if (payload.iss !== `https://securetoken.google.com/${firebaseAppletConfig.projectId}`) {
    throw new Error('مصدر رمز الدخول غير مطابق');
  }
  if (!payload.sub || typeof payload.sub !== 'string') {
    throw new Error('معرّف المستخدم مفقود');
  }
  if (!payload.exp || payload.exp <= nowSec) {
    throw new Error('انتهت صلاحية جلسة تسجيل الدخول، يرجى إعادة المحاولة');
  }
  if (payload.iat && payload.iat > nowSec + 120) {
    throw new Error('توقيت إصدار الرمز غير صالح');
  }
  if (!payload.email_verified || !payload.email) {
    throw new Error('يجب توثيق البريد الإلكتروني لحساب Google');
  }

  return {
    uid: payload.sub,
    email: payload.email,
    emailVerified: true,
    idToken,
  };
}

async function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const rawCustomHeader = req.headers['x-firebase-auth'];
    const customHeader = Array.isArray(rawCustomHeader) ? rawCustomHeader[0] : rawCustomHeader;
    const authHeader = (customHeader || req.headers.authorization || '').trim();
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (!match) {
      return res.status(401).json({ error: 'يلزم تسجيل الدخول بحساب Google الموثق لتنفيذ هذا الإجراء' });
    }
    req.authUser = await verifyFirebaseIdToken(match[1].trim());
    return next();
  } catch (err) {
    return res.status(401).json({ error: err instanceof Error ? err.message : 'فشل التحقق من الجلسة' });
  }
}

async function resolveCallerAdminRole(user: { uid: string; email: string; idToken: string }): Promise<AdminRole | null> {
  if (user.email.toLowerCase() === ROOT_ADMIN_EMAIL.toLowerCase()) {
    return 'SUPER_ADMIN';
  }
  try {
    const docUrl = `https://firestore.googleapis.com/v1/projects/${firebaseAppletConfig.projectId}/databases/${firebaseAppletConfig.firestoreDatabaseId}/documents/admins/${encodeURIComponent(user.uid)}`;
    const res = await fetch(docUrl, {
      headers: { Authorization: `Bearer ${user.idToken}` },
    });
    if (!res.ok) return null;
    const docData = (await res.json()) as {
      fields?: {
        active?: { booleanValue?: boolean };
        role?: { stringValue?: string };
      };
    };
    if (docData.fields?.active?.booleanValue !== true) return null;
    return (docData.fields?.role?.stringValue as AdminRole) || 'STAFF';
  } catch {
    return null;
  }
}

async function isCallerAdmin(user: AuthenticatedUser): Promise<boolean> {
  return (await resolveCallerAdminRole(user)) !== null;
}

async function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  return requireAuth(req, res, async () => {
    try {
      const user = req.authUser;
      if (!user || !(await isCallerAdmin(user))) {
        return res.status(403).json({ error: 'هذا الإجراء متاح فقط لمشرفي الإدارة العليا المعتمدين' });
      }
      return next();
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'تعذر التحقق من صلاحيات المشرف',
      });
    }
  });
}

interface VerifiedContactEntry {
  uid: string;
  phoneE164: string;
  phoneVerified: boolean;
  fullName?: string;
  nationalId?: string;
  familyNumber?: string;
  updatedAt: string;
}

const VERIFIED_CONTACTS_FILE = '/tmp/rukn_verified_contacts_v1.enc';
const SEAL_KEY_FILE = '/tmp/rukn_verified_seal.key';
const verifiedContactsMemory = new Map<string, VerifiedContactEntry>();

function getSealKeyBuffer(): Buffer {
  const envSecret = (process.env.RUKN_HMAC_SECRET || '').trim();
  if (envSecret) {
    return crypto.createHash('sha256').update(envSecret).digest();
  }
  try {
    if (fs.existsSync(SEAL_KEY_FILE)) {
      const hex = fs.readFileSync(SEAL_KEY_FILE, 'utf8').trim();
      if (/^[a-f0-9]{64}$/i.test(hex)) {
        return Buffer.from(hex, 'hex');
      }
    }
    const generated = crypto.randomBytes(32);
    fs.writeFileSync(SEAL_KEY_FILE, generated.toString('hex'), { mode: 0o600 });
    return generated;
  } catch {
    return crypto.createHash('sha256').update(HMAC_SECRET).digest();
  }
}

function loadVerifiedContactsFromDisk(): void {
  try {
    if (!fs.existsSync(VERIFIED_CONTACTS_FILE)) return;
    const raw = fs.readFileSync(VERIFIED_CONTACTS_FILE, 'utf8').trim();
    if (!raw) return;
    const [ivHex, tagHex, dataHex] = raw.split(':');
    if (!ivHex || !tagHex || !dataHex) return;
    const key = getSealKeyBuffer();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataHex, 'hex')),
      decipher.final(),
    ]).toString('utf8');
    const parsed = JSON.parse(decrypted) as Record<string, VerifiedContactEntry>;
    for (const [k, v] of Object.entries(parsed)) {
      if (v && v.uid && v.phoneE164) verifiedContactsMemory.set(k, v);
    }
  } catch {
    // Ignore stale encrypted cache on key rotation
  }
}

function persistVerifiedContactsToDisk(): void {
  try {
    const obj: Record<string, VerifiedContactEntry> = {};
    for (const [k, v] of verifiedContactsMemory.entries()) {
      obj[k] = v;
    }
    const key = getSealKeyBuffer();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const enc = Buffer.concat([cipher.update(JSON.stringify(obj), 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    fs.writeFileSync(
      VERIFIED_CONTACTS_FILE,
      `${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('hex')}`,
      { mode: 0o600 }
    );
  } catch {
    // Keep memory cache active even if /tmp write is restricted
  }
}

loadVerifiedContactsFromDisk();

function saveVerifiedContact(entry: VerifiedContactEntry): void {
  if (!entry.uid || !entry.phoneE164) return;
  verifiedContactsMemory.set(entry.uid, entry);
  persistVerifiedContactsToDisk();
}

interface FirestorePrivateProfileInfo {
  phoneE164: string;
  phoneVerified: boolean;
  fullName?: string;
  nationalId?: string;
  familyNumber?: string;
}

async function fetchUserPrivateProfileFromFirestore(
  uid: string,
  idToken: string
): Promise<FirestorePrivateProfileInfo | null> {
  try {
    const docUrl = `https://firestore.googleapis.com/v1/projects/${firebaseAppletConfig.projectId}/databases/${firebaseAppletConfig.firestoreDatabaseId}/documents/users/${encodeURIComponent(uid)}/private/profile`;
    const res = await fetch(docUrl, {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      fields?: {
        phoneE164?: { stringValue?: string };
        phoneVerified?: { booleanValue?: boolean };
        fullName?: { stringValue?: string };
        nationalId?: { stringValue?: string };
        familyName?: { stringValue?: string };
      };
    };
    const phoneE164 = data.fields?.phoneE164?.stringValue || '';
    const phoneVerified = data.fields?.phoneVerified?.booleanValue === true;
    if (!phoneE164) return null;
    const info: FirestorePrivateProfileInfo = {
      phoneE164,
      phoneVerified,
      fullName: data.fields?.fullName?.stringValue || undefined,
      nationalId: data.fields?.nationalId?.stringValue || undefined,
      familyNumber: undefined,
    };
    if (phoneVerified) {
      saveVerifiedContact({
        uid,
        phoneE164,
        phoneVerified,
        fullName: info.fullName,
        nationalId: info.nationalId,
        updatedAt: new Date().toISOString(),
      });
    }
    return info;
  } catch {
    return null;
  }
}

async function fetchUserVerifiedPhoneFromFirestore(uid: string, idToken: string): Promise<string | null> {
  const info = await fetchUserPrivateProfileFromFirestore(uid, idToken);
  if (!info || !info.phoneVerified) return null;
  return info.phoneE164;
}

async function fetchUserAccountMetaFromFirestore(
  uid: string,
  idToken: string
): Promise<{ accountNumber?: string; displayName?: string; smsSubscriptionConsent?: boolean; balanceInSmsConsent?: boolean } | null> {
  try {
    const docUrl = `https://firestore.googleapis.com/v1/projects/${firebaseAppletConfig.projectId}/databases/${firebaseAppletConfig.firestoreDatabaseId}/documents/users/${encodeURIComponent(uid)}`;
    const res = await fetch(docUrl, {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      fields?: {
        accountNumber?: { stringValue?: string };
        displayName?: { stringValue?: string };
        smsSubscriptionConsent?: { booleanValue?: boolean };
        balanceInSmsConsent?: { booleanValue?: boolean };
      };
    };
    return {
      accountNumber: data.fields?.accountNumber?.stringValue,
      displayName: data.fields?.displayName?.stringValue,
      smsSubscriptionConsent: data.fields?.smsSubscriptionConsent?.booleanValue,
      balanceInSmsConsent: data.fields?.balanceInSmsConsent?.booleanValue,
    };
  } catch {
    return null;
  }
}

async function verifyP2PLedgerTransactionAccess(
  txId: string,
  expectedSenderUid: string,
  expectedRecipientUid: string,
  idToken: string
): Promise<boolean> {
  try {
    const docUrl = `https://firestore.googleapis.com/v1/projects/${firebaseAppletConfig.projectId}/databases/${firebaseAppletConfig.firestoreDatabaseId}/documents/ledger_transactions/${encodeURIComponent(txId)}`;
    const res = await fetch(docUrl, {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (!res.ok) return false;
    const data = (await res.json()) as {
      fields?: {
        senderUid?: { stringValue?: string };
        recipientUid?: { stringValue?: string };
      };
    };
    return (
      data.fields?.senderUid?.stringValue === expectedSenderUid &&
      data.fields?.recipientUid?.stringValue === expectedRecipientUid
    );
  } catch {
    return false;
  }
}

interface ResolvedDbSmsTemplate {
  templateId: string;
  name: string;
  operationType: SmsTemplateOperationType;
  body: string;
  disabledByAdmin?: boolean;
}

async function resolveActiveSmsTemplateFromFirestore(
  operationType: SmsTemplateOperationType,
  idToken: string,
  overrideTemplateId?: string
): Promise<ResolvedDbSmsTemplate> {
  try {
    if (overrideTemplateId && /^[a-zA-Z0-9_-]+$/.test(overrideTemplateId)) {
      const docUrl = `https://firestore.googleapis.com/v1/projects/${firebaseAppletConfig.projectId}/databases/${firebaseAppletConfig.firestoreDatabaseId}/documents/sms_templates/${encodeURIComponent(overrideTemplateId)}`;
      const res = await fetch(docUrl, {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      if (res.ok) {
        const docData = (await res.json()) as {
          fields?: {
            templateId?: { stringValue?: string };
            name?: { stringValue?: string };
            body?: { stringValue?: string };
            enabled?: { booleanValue?: boolean };
            operationType?: { stringValue?: string };
          };
        };
        const enabled = docData.fields?.enabled?.booleanValue === true;
        if (!enabled) {
          return {
            templateId: overrideTemplateId,
            name: docData.fields?.name?.stringValue || operationType,
            operationType,
            body: '',
            disabledByAdmin: true,
          };
        }
        const body = docData.fields?.body?.stringValue || '';
        if (body) {
          return {
            templateId: docData.fields?.templateId?.stringValue || overrideTemplateId,
            name: docData.fields?.name?.stringValue || operationType,
            operationType,
            body,
          };
        }
      }
    }

    const queryUrl = `https://firestore.googleapis.com/v1/projects/${firebaseAppletConfig.projectId}/databases/${firebaseAppletConfig.firestoreDatabaseId}/documents:runQuery`;
    const qRes = await fetch(queryUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'sms_templates' }],
          where: {
            compositeFilter: {
              op: 'AND',
              filters: [
                {
                  fieldFilter: {
                    field: { fieldPath: 'operationType' },
                    op: 'EQUAL',
                    value: { stringValue: operationType },
                  },
                },
                {
                  fieldFilter: {
                    field: { fieldPath: 'enabled' },
                    op: 'EQUAL',
                    value: { booleanValue: true },
                  },
                },
              ],
            },
          },
          limit: 10,
        },
      }),
    });
    if (qRes.ok) {
      const rows = (await qRes.json()) as Array<{
        document?: {
          fields?: {
            templateId?: { stringValue?: string };
            name?: { stringValue?: string };
            body?: { stringValue?: string };
            isDefault?: { booleanValue?: boolean };
            enabled?: { booleanValue?: boolean };
          };
        };
      }>;
      const validDocs = rows
        .map((r) => r.document?.fields)
        .filter((f): f is NonNullable<typeof f> => Boolean(f && f.body?.stringValue && f.enabled?.booleanValue));
      if (validDocs.length > 0) {
        const preferred = validDocs.find((f) => f.isDefault?.booleanValue === true) || validDocs[0];
        return {
          templateId: preferred.templateId?.stringValue || `tpl_${operationType.toLowerCase()}`,
          name: preferred.name?.stringValue || operationType,
          operationType,
          body: preferred.body!.stringValue!,
        };
      }
      // Check if canonical default doc exists but is explicitly disabled by admin
      const defaultDocUrl = `https://firestore.googleapis.com/v1/projects/${firebaseAppletConfig.projectId}/databases/${firebaseAppletConfig.firestoreDatabaseId}/documents/sms_templates/tpl_${operationType.toLowerCase()}`;
      const defRes = await fetch(defaultDocUrl, {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      if (defRes.ok) {
        const defJson = (await defRes.json()) as {
          fields?: { enabled?: { booleanValue?: boolean }; name?: { stringValue?: string } };
        };
        if (defJson.fields?.enabled?.booleanValue === false) {
          return {
            templateId: `tpl_${operationType.toLowerCase()}`,
            name: defJson.fields?.name?.stringValue || operationType,
            operationType,
            body: '',
            disabledByAdmin: true,
          };
        }
      }
    }
  } catch {
    // Fall back to default template seed only if DB lookup fails
  }

  const seed = DEFAULT_SMS_TEMPLATES.find((d) => d.operationType === operationType) || DEFAULT_SMS_TEMPLATES[0];
  return {
    templateId: seed.templateId,
    name: seed.name,
    operationType,
    body: seed.body,
  };
}

function checkRateLimit(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  const bucket = rateLimiterBuckets.get(key);
  if (!bucket || now > bucket.resetAt) {
    rateLimiterBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (bucket.count >= maxRequests) {
    return false;
  }
  bucket.count += 1;
  return true;
}

function hmacOtp(otp: string, challengeId: string, purpose: string): string {
  return crypto.createHmac('sha256', HMAC_SECRET).update(`${challengeId}:${purpose}:${otp}`).digest('hex');
}

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '::1' ||
    lower === '0.0.0.0' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  if (net.isIPv4(lower)) {
    const parts = lower.split('.').map(Number);
    if (parts[0] === 10) return true;
    if (parts[0] === 127) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 0) return true;
  }
  if (net.isIPv6(lower)) {
    if (lower === '::1' || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80')) {
      return true;
    }
  }
  return false;
}

function getPurposeArabicLabel(purpose: string): string {
  switch (purpose) {
    case 'PHONE_VERIFICATION':
      return 'توثيق رقم الجوال';
    case 'LOGIN_VERIFICATION':
      return 'تأكيد تسجيل الدخول';
    case 'PASSWORD_RESET':
      return 'استعادة كلمة المرور';
    case 'ACCOUNT_RECOVERY':
      return 'استعادة الحساب';
    case 'PHONE_CHANGE':
      return 'تغيير رقم الجوال';
    case 'SENSITIVE_TRANSACTION':
      return 'تأكيد عملية مالية حساسة';
    default:
      return 'التحقق الأمني';
  }
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '8mb' }));

  // Ensure pre-upgrade baseline encrypted snapshot & hydrate Vault inventory on boot
  ensurePreUpgradeBaselineBackup();
  if (smsGatewayState.apiKey) {
    setVaultSecret({
      entryId: 'sms_tweetsms',
      category: 'SMS_GATEWAY',
      label: 'TweetSMS Official Gateway',
      secrets: {
        apiKey: smsGatewayState.apiKey,
        sender: smsGatewayState.sender || 'RUKN',
      },
    });
  }

  // Enterprise Security Headers (XSS / Clickjacking / MIME Sniffing Protection)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-XSS-Protection', '1; mode=block');
    res.setHeader('Permissions-Policy', 'geolocation=(), microphone=()');
    return next();
  });

  // API CSRF Origin Guard (browser routes) + Sliding Rate Limiter + Real-Time Telemetry
  app.use('/api', (req, res, next) => {
    const startedAt = Date.now();
    const clientIp = maskIpAddress(req.ip || req.socket?.remoteAddress);
    const isServerPartnerV1 = req.path === '/v1' || req.path.startsWith('/v1/');
    const isIpsWebhook = req.path.startsWith('/ips/webhooks/');

    if (!isServerPartnerV1 && !isIpsWebhook && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase())) {
      if (
        !isSameOriginOrAllowedApiRequest(
          req.headers.origin,
          req.headers.host,
          req.headers['x-forwarded-host']
        )
      ) {
        recordApiTelemetry(
          {
            path: req.originalUrl,
            method: req.method,
            statusCode: 403,
            latencyMs: Date.now() - startedAt,
            atIso: new Date().toISOString(),
          },
          'CSRF Origin Mismatch'
        );
        return res.status(403).json({ error: 'تم حظر الطلب لمخالفة سياسة CSRF للمصدر المعتمد' });
      }
    }

    const rate = checkSlidingRateLimit(`global_api:${clientIp}`, 200, 60_000);
    res.setHeader('X-RateLimit-Remaining', String(rate.remaining));
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      recordApiTelemetry(
        {
          path: req.originalUrl,
          method: req.method,
          statusCode: 429,
          latencyMs: Date.now() - startedAt,
          atIso: new Date().toISOString(),
        },
        'Global Rate Limit Exceeded'
      );
      return res.status(429).json({
        error: `تم تجاوز حد الطلبات المسموح مؤقتاً. يرجى المحاولة بعد ${rate.retryAfterSec} ثانية.`,
      });
    }

    res.on('finish', () => {
      recordApiTelemetry({
        path: req.originalUrl.split('?')[0],
        method: req.method,
        statusCode: res.statusCode,
        latencyMs: Date.now() - startedAt,
        atIso: new Date().toISOString(),
      });
    });

    return next();
  });

  // ---------------------------------------------------------------------------
  // 1. System Health & Live SMS Gateway Status
  // ---------------------------------------------------------------------------
  app.get('/api/health', (_req, res) => {
    const releasePolicy = readAppReleasePolicy();
    res.json({
      status: 'OK',
      service: 'RUKN WALLET 2026 Core API',
      environment: RUKN_ENV,
      ledgerEngine: 'DOUBLE_ENTRY_V1',
      latestAppVersion: releasePolicy.latestAppVersion,
      minAppVersion: releasePolicy.minAppVersion,
      latestVersionCode: releasePolicy.latestVersionCode,
      minVersionCode: releasePolicy.minVersionCode,
      forceUpdateEnabled: releasePolicy.forceUpdateEnabled,
      supportWhatsapp: '0594344675',
      smsGatewayConfigured: Boolean(smsGatewayState.apiKey),
      smsGatewayMode: smsGatewayState.apiKey ? 'LIVE_TWEETSMS' : 'UNCONFIGURED',
      serverTime: new Date().toISOString(),
    });
  });

  // ---------------------------------------------------------------------------
  // 1B. Citizen App Version & Mandatory Release Policy (/api/app/version)
  // ---------------------------------------------------------------------------
  app.get('/api/app/version', (_req, res) => {
    const policy = readAppReleasePolicy();
    return res.json({
      ok: true,
      currentServerVersion: CURRENT_APP_VERSION,
      ...policy,
    });
  });

  app.post('/api/admin/app/version', requireAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const body = req.body ?? {};
      const current = readAppReleasePolicy();
      const latestAppVersion = String(body.latestAppVersion || current.latestAppVersion).trim();
      const minAppVersion = String(body.minAppVersion || current.minAppVersion).trim();
      const latestVersionCode = Math.trunc(Number(body.latestVersionCode ?? current.latestVersionCode));
      const minVersionCode = Math.trunc(Number(body.minVersionCode ?? current.minVersionCode));

      if (!/^[0-9]+(\.[0-9]+){1,3}$/.test(latestAppVersion) || !/^[0-9]+(\.[0-9]+){1,3}$/.test(minAppVersion)) {
        return res.status(400).json({
          ok: false,
          error: 'صيغة رقم الإصدار يجب أن تكون رقمية مثل 2026.2.0',
        });
      }
      if (!Number.isFinite(latestVersionCode) || latestVersionCode < 1 || !Number.isFinite(minVersionCode) || minVersionCode < 1) {
        return res.status(400).json({
          ok: false,
          error: 'رقم البناء (versionCode) يجب أن يكون عدداً صحيحاً موجباً',
        });
      }
      if (minVersionCode > latestVersionCode) {
        return res.status(400).json({
          ok: false,
          error: 'الحد الأدنى لرقم البناء لا يمكن أن يتجاوز أحدث رقم بناء منشور',
        });
      }

      const rawApkUrl = typeof body.apkDownloadUrl === 'string' ? body.apkDownloadUrl.trim() : current.apkDownloadUrl;
      const rawRepoUrl = typeof body.githubRepoUrl === 'string' ? body.githubRepoUrl.trim() : current.githubRepoUrl;
      const apkDownloadUrl = rawApkUrl ? normalizeHttpsReleaseUrl(rawApkUrl) : '';
      const githubRepoUrl = rawRepoUrl ? normalizeHttpsReleaseUrl(rawRepoUrl) : DEFAULT_GITHUB_REPO_URL;

      if (rawApkUrl && !apkDownloadUrl) {
        return res.status(400).json({ ok: false, error: 'رابط تحميل APK يجب أن يبدأ بـ https://' });
      }
      if (rawRepoUrl && !githubRepoUrl) {
        return res.status(400).json({ ok: false, error: 'رابط مستودع GitHub يجب أن يبدأ بـ https://' });
      }

      const updated = saveAppReleasePolicy({
        latestAppVersion,
        minAppVersion,
        latestVersionCode,
        minVersionCode,
        forceUpdateEnabled: body.forceUpdateEnabled !== undefined ? Boolean(body.forceUpdateEnabled) : current.forceUpdateEnabled,
        githubRepoUrl: githubRepoUrl || DEFAULT_GITHUB_REPO_URL,
        githubReleaseTag:
          typeof body.githubReleaseTag === 'string' && body.githubReleaseTag.trim()
            ? body.githubReleaseTag.trim().slice(0, 40)
            : `v${latestAppVersion}`,
        apkDownloadUrl: apkDownloadUrl || current.apkDownloadUrl,
        apkSha256:
          typeof body.apkSha256 === 'string' && body.apkSha256.trim()
            ? body.apkSha256.trim().slice(0, 128)
            : undefined,
        releaseNotesAr:
          typeof body.releaseNotesAr === 'string'
            ? sanitizePlainText(body.releaseNotesAr, 600)
            : current.releaseNotesAr,
        releaseNotesEn:
          typeof body.releaseNotesEn === 'string'
            ? sanitizePlainText(body.releaseNotesEn, 600)
            : current.releaseNotesEn,
      });

      return res.json({ ok: true, ...updated });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر حفظ سياسة إصدار التطبيق',
      });
    }
  });

  // ---------------------------------------------------------------------------
  // 2. TweetSMS Official Gateway Management & Live Dispatch
  // ---------------------------------------------------------------------------
  app.get('/api/sms/status', requireAuth, async (req: AuthenticatedRequest, res) => {
    const admin = req.authUser ? await isCallerAdmin(req.authUser) : false;
    res.json({
      configured: Boolean(smsGatewayState.apiKey),
      hasSender: Boolean(smsGatewayState.sender),
      sender: smsGatewayState.sender || null,
      baseUrl: smsGatewayState.baseUrl,
      source: smsGatewayState.source,
      accountName: admin ? smsGatewayState.accountName || null : undefined,
      lastVerifiedBalance: admin ? smsGatewayState.lastVerifiedBalance ?? null : undefined,
      updatedAt: smsGatewayState.updatedAt || null,
    });
  });

  app.post('/api/sms/configure', requireAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const { apiKey, sender, baseUrl } = req.body ?? {};
      const effectiveKey =
        typeof apiKey === 'string' && apiKey.trim() ? apiKey.trim() : smsGatewayState.apiKey;
      if (!effectiveKey) {
        return res.status(400).json({ error: 'يرجى إدخال مفتاح TweetSMS API Key الصالح' });
      }
      const effectiveBaseUrl = normalizeTweetSmsBaseUrl(
        typeof baseUrl === 'string' && baseUrl.trim() ? baseUrl : smsGatewayState.baseUrl
      );

      // Verify credentials live against TweetSMS (/office/chk_user + /office/usersender)
      const userCheck = await checkTweetSmsAccount({
        apiKey: effectiveKey,
        baseUrl: effectiveBaseUrl,
      });
      const senders = await listTweetSmsSenders({
        apiKey: effectiveKey,
        baseUrl: effectiveBaseUrl,
      });
      const activeSenders = senders.filter((s) => String(s.status).toLowerCase() === 'active');

      let chosenSender = typeof sender === 'string' ? sender.trim() : smsGatewayState.sender;
      if (chosenSender) {
        const matched = activeSenders.find((s) => s.text === chosenSender);
        if (!matched && activeSenders.length > 0) {
          return res.status(400).json({
            error: `اسم المرسل "${chosenSender}" غير مفعّل (Active) على حسابك. الأسماء المتاحة: ${activeSenders.map((s) => s.text).join(', ')}`,
          });
        }
      } else {
        const def =
          activeSenders.find((s) => String(s.default).toLowerCase() === 'true') || activeSenders[0];
        chosenSender = def?.text || '';
      }

      smsGatewayState.apiKey = effectiveKey;
      smsGatewayState.baseUrl = effectiveBaseUrl;
      smsGatewayState.sender = chosenSender;
      smsGatewayState.source = process.env.TWEETSMS_API_KEY === effectiveKey ? 'ENV' : 'ADMIN_SESSION';
      smsGatewayState.accountName = userCheck.name || '';
      smsGatewayState.lastVerifiedBalance =
        typeof userCheck.balance === 'number' ? userCheck.balance : undefined;
      smsGatewayState.updatedAt = new Date().toISOString();

      setVaultSecret({
        entryId: 'sms_tweetsms',
        category: 'SMS_GATEWAY',
        label: 'TweetSMS Official Gateway',
        secrets: {
          apiKey: effectiveKey,
          sender: chosenSender || 'RUKN',
        },
      });

      return res.json({
        configured: true,
        connectionStatus: 'CONNECTED',
        accountName: userCheck.name || '',
        accountEmail: userCheck.email || '',
        accountMobile: userCheck.mobile || '',
        balance: userCheck.balance ?? 0,
        activeSender: chosenSender || null,
        senders,
        baseUrl: effectiveBaseUrl,
        checkedAt: smsGatewayState.updatedAt,
      });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'تعذر التحقق من حساب TweetSMS',
      });
    }
  });

  app.post('/api/sms/sender/request', requireAdmin, async (req, res) => {
    try {
      const { sendertext } = req.body ?? {};
      if (!smsGatewayState.apiKey) {
        return res.status(400).json({ error: 'يرجى ربط مفتاح TweetSMS API Key أولاً' });
      }
      const result = await requestTweetSmsSender(
        { apiKey: smsGatewayState.apiKey, baseUrl: smsGatewayState.baseUrl },
        String(sendertext || '')
      );
      return res.json(result);
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'فشل طلب اسم المرسل الجديد',
      });
    }
  });

  app.post('/api/sms/sync-contact', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const authUser = req.authUser!;
      const info = await fetchUserPrivateProfileFromFirestore(authUser.uid, authUser.idToken);
      if (!info) {
        return res.json({ ok: true, synced: false });
      }
      return res.json({
        ok: true,
        synced: true,
        phoneVerified: info.phoneVerified,
        maskedPhone: maskPhone(info.phoneE164),
      });
    } catch {
      return res.status(400).json({ ok: false, error: 'تعذر مزامنة بيانات الاتصال الموثقة' });
    }
  });

  app.post('/api/sms/send', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const authUser = req.authUser!;
      const callerIsAdmin = await isCallerAdmin(authUser);
      const {
        purpose,
        targetUid,
        relatedTxId,
        templateId,
        toPhoneE164,
        payload,
        variables,
        customMessage,
        senderOverride,
      } = req.body ?? {};

      const templateOperations = new Set<SmsTemplateOperationType>([
        'BENEFICIARY_APPROVED',
        'AID_ALLOCATION_ADDED',
        'AID_ENTITLEMENT_NOTICE',
        'TRANSFER_SENT',
        'TRANSFER_RECEIVED',
        'PROFILE_UPDATED',
        'TRANSACTION_CANCELLED',
        'REQUEST_STATUS_CHANGED',
        'ADMIN_CUSTOM_NOTICE',
      ]);

      const legacyPurposes = new Set([
        'KYC_DECISION',
        'USERNAME_SMS',
        'RESEND_ACTIVATION',
        'TRANSFER_RECEIPT',
        'WITHDRAWAL_RECEIPT',
        'SUBSCRIPTION_RECEIPT',
        'ADMIN_DIRECT',
      ]);

      if (!templateOperations.has(purpose) && !legacyPurposes.has(purpose)) {
        return res.status(400).json({ error: 'غرض رسالة SMS غير مدعوم' });
      }

      if (!smsGatewayState.apiKey) {
        return res.status(503).json({
          error:
            'بوابة TweetSMS الرسمية غير مفعّلة بعد بمفتاح API Key. يرجى ضبط المفتاح من الإدارة أو متغير TWEETSMS_API_KEY.',
        });
      }

      let targetPhone = '';
      let officialMessage = '';
      let resolvedTemplateId = '';
      let resolvedTemplateName = '';
      let resolvedOperation: string = purpose;

      if (templateOperations.has(purpose)) {
        const opType = purpose as SmsTemplateOperationType;
        const adminOnlyOps = new Set<SmsTemplateOperationType>([
          'BENEFICIARY_APPROVED',
          'AID_ALLOCATION_ADDED',
          'AID_ENTITLEMENT_NOTICE',
          'ADMIN_CUSTOM_NOTICE',
        ]);
        if (adminOnlyOps.has(opType) && !callerIsAdmin) {
          return res.status(403).json({ error: 'غير مصرح بإرسال هذا النوع من الإشعارات من هذا الحساب' });
        }

        const resolvedUid = typeof targetUid === 'string' && targetUid.trim() ? targetUid.trim() : authUser.uid;
        let profileInfo: FirestorePrivateProfileInfo | null = null;

        if (callerIsAdmin) {
          if (typeof toPhoneE164 === 'string' && toPhoneE164.trim()) {
            targetPhone = normalizePhoneE164(toPhoneE164.trim(), '+970');
          }
          if (resolvedUid) {
            profileInfo = await fetchUserPrivateProfileFromFirestore(resolvedUid, authUser.idToken);
            if (!targetPhone && profileInfo?.phoneE164) {
              targetPhone = profileInfo.phoneE164;
            }
          }
          if (!targetPhone && resolvedUid && verifiedContactsMemory.has(resolvedUid)) {
            targetPhone = verifiedContactsMemory.get(resolvedUid)!.phoneE164;
          }
        } else if (opType === 'TRANSFER_RECEIVED') {
          if (typeof relatedTxId !== 'string' || !relatedTxId.trim() || !targetUid) {
            return res.status(400).json({ error: 'معرف الحركة والمستفيد مطلوبان لإرسال إشعار المستفيد' });
          }
          const verifiedTx = await verifyP2PLedgerTransactionAccess(
            relatedTxId.trim(),
            authUser.uid,
            String(targetUid),
            authUser.idToken
          );
          if (!verifiedTx) {
            return res.status(403).json({ error: 'تعذر التحقق من ارتباط المعاملة بهذا المرسل والمستفيد' });
          }
          const cachedBeneficiary = verifiedContactsMemory.get(String(targetUid));
          if (!cachedBeneficiary?.phoneVerified || !cachedBeneficiary.phoneE164) {
            return res.status(422).json({
              code: 'BENEFICIARY_PHONE_UNAVAILABLE',
              error:
                'تعذر الوصول التلقائي لرقم جوال المستفيد الموثق (يتطلب دخول المستفيد أو إعادة الإرسال من الإدارة)',
            });
          }
          targetPhone = cachedBeneficiary.phoneE164;
          profileInfo = {
            phoneE164: cachedBeneficiary.phoneE164,
            phoneVerified: cachedBeneficiary.phoneVerified,
            fullName: cachedBeneficiary.fullName,
            nationalId: cachedBeneficiary.nationalId,
            familyNumber: cachedBeneficiary.familyNumber,
          };
        } else {
          // Citizen sending to self (TRANSFER_SENT / PROFILE_UPDATED / TRANSACTION_CANCELLED / REQUEST_STATUS_CHANGED)
          profileInfo = await fetchUserPrivateProfileFromFirestore(authUser.uid, authUser.idToken);
          if (!profileInfo || !profileInfo.phoneVerified) {
            return res.status(400).json({
              error: 'لا يوجد رقم جوال موثق مسجل في ملفك الشخصي لإرسال إشعار SMS رسمي إليه',
            });
          }
          targetPhone = profileInfo.phoneE164;
        }

        if (!targetPhone) {
          return res.status(400).json({
            error: 'لا يتوفر رقم جوال موثق صالح لإرسال الرسالة النصية إليه',
          });
        }

        const tpl = await resolveActiveSmsTemplateFromFirestore(
          opType,
          authUser.idToken,
          typeof templateId === 'string' ? templateId.trim() : undefined
        );

        if (tpl.disabledByAdmin) {
          return res.status(409).json({
            code: 'TEMPLATE_DISABLED',
            error: `تم تعطيل قالب "${tpl.name}" من لوحة الإدارة`,
          });
        }

        const acctMeta =
          resolvedUid && (callerIsAdmin || resolvedUid === authUser.uid)
            ? await fetchUserAccountMetaFromFirestore(resolvedUid, authUser.idToken)
            : null;

        const rawVars =
          variables && typeof variables === 'object' && !Array.isArray(variables)
            ? (variables as SmsTemplateVariables)
            : {};

        const mergedVars: SmsTemplateVariables = {
          beneficiaryName:
            (typeof rawVars.beneficiaryName === 'string' && rawVars.beneficiaryName.trim()) ||
            profileInfo?.fullName ||
            acctMeta?.displayName ||
            'العميل الكريم',
          familyNumber:
            (typeof rawVars.familyNumber === 'string' && rawVars.familyNumber.trim()) ||
            profileInfo?.familyNumber ||
            acctMeta?.accountNumber ||
            '—',
          nationalId:
            (typeof rawVars.nationalId === 'string' && rawVars.nationalId.trim()) ||
            profileInfo?.nationalId ||
            '—',
          amount: (typeof rawVars.amount === 'string' && rawVars.amount.trim()) || '—',
          currentBalance: (typeof rawVars.currentBalance === 'string' && rawVars.currentBalance.trim()) || '—',
          senderName: (typeof rawVars.senderName === 'string' && rawVars.senderName.trim()) || 'محفظة الركن',
          date: (typeof rawVars.date === 'string' && rawVars.date.trim()) || formatArabicSmsDate(new Date()),
          movementNumber: (typeof rawVars.movementNumber === 'string' && rawVars.movementNumber.trim()) || '—',
          transactionNumber:
            (typeof rawVars.transactionNumber === 'string' && rawVars.transactionNumber.trim()) ||
            (typeof rawVars.movementNumber === 'string' && rawVars.movementNumber.trim()) ||
            '—',
        };

        if (opType === 'ADMIN_CUSTOM_NOTICE' && typeof customMessage === 'string' && customMessage.trim()) {
          officialMessage = renderSmsTemplate(customMessage.trim().slice(0, 480), mergedVars);
        } else {
          officialMessage = renderSmsTemplate(tpl.body, mergedVars).slice(0, 480);
        }
        resolvedTemplateId = tpl.templateId;
        resolvedTemplateName = tpl.name;
        resolvedOperation = tpl.operationType;
      } else if (['ADMIN_DIRECT', 'KYC_DECISION', 'USERNAME_SMS', 'RESEND_ACTIVATION'].includes(purpose)) {
        if (!callerIsAdmin) {
          return res.status(403).json({ error: 'غير مصرح بإرسال رسائل إدارية من هذا الحساب' });
        }
        targetPhone = normalizePhoneE164(String(toPhoneE164 || ''), '+970');
        if (purpose === 'ADMIN_DIRECT') {
          officialMessage = String(customMessage || '').trim();
          if (officialMessage.length < 4 || officialMessage.length > 480) {
            return res.status(400).json({ error: 'نص الرسالة يجب أن يكون بين 4 و480 حرفاً' });
          }
        } else if (purpose === 'KYC_DECISION') {
          const decision = String(payload?.decision || '');
          const rejectionReason = String(payload?.rejectionReason || 'مستندات غير مكتملة').slice(0, 120);
          if (decision === 'VERIFIED') {
            const tpl = await resolveActiveSmsTemplateFromFirestore('BENEFICIARY_APPROVED', authUser.idToken);
            if (!tpl.disabledByAdmin) {
              resolvedTemplateId = tpl.templateId;
              resolvedTemplateName = tpl.name;
              resolvedOperation = 'BENEFICIARY_APPROVED';
              officialMessage = renderSmsTemplate(tpl.body, {
                beneficiaryName: String(payload?.beneficiaryName || 'عميلنا العزيز'),
                nationalId: String(payload?.nationalId || '—'),
                familyNumber: String(payload?.familyNumber || '—'),
                date: formatArabicSmsDate(new Date()),
                transactionNumber: String(payload?.caseId || 'KYC'),
              });
            }
          }
          if (!officialMessage) {
            officialMessage =
              decision === 'VERIFIED'
                ? 'RUKN WALLET: عميلنا العزيز، تم اعتماد وتوثيق حسابك بنجاح وأصبحت محفظتك جاهزة للاستخدام الكامل. شكراً لثقتك بالركن.'
                : decision === 'REJECTED'
                ? `RUKN WALLET: عميلنا العزيز، تعذر اعتماد توثيق حسابك. السبب: ${rejectionReason}. للاستفسار: 0594344675.`
                : `RUKN WALLET: تم تحديث حالة توثيق حسابك إلى ${decision}. للاستفسار: 0594344675.`;
          }
        } else if (purpose === 'USERNAME_SMS') {
          const username = String(payload?.username || '').trim();
          if (!username) return res.status(400).json({ error: 'اسم المستخدم مطلوب' });
          officialMessage = `RUKN WALLET: عميلنا العزيز، اسم المستخدم المسجل لحسابك هو: ${username}. لا تشارك بيانات دخولك مع أي طرف.`;
        } else {
          const accountNumber = String(payload?.accountNumber || '').trim();
          officialMessage = `RUKN WALLET: تم إعادة تفعيل إشعارات حسابك الرسمي${accountNumber ? ` (${accountNumber})` : ''}. الدعم الرسمي: 0594344675.`;
        }
      } else {
        // Citizen transactional legacy purposes (TRANSFER_RECEIPT, WITHDRAWAL_RECEIPT, SUBSCRIPTION_RECEIPT)
        const verifiedPhone = await fetchUserVerifiedPhoneFromFirestore(authUser.uid, authUser.idToken);
        if (!verifiedPhone) {
          return res.status(400).json({
            error: 'لا يوجد رقم جوال موثق مسجل في ملفك الشخصي لإرسال إشعار SMS رسمي إليه',
          });
        }
        targetPhone = verifiedPhone;

        if (purpose === 'TRANSFER_RECEIPT') {
          const currency = (['ILS', 'USD', 'JOD'].includes(payload?.currency) ? payload.currency : 'ILS') as Currency;
          const amountMinor = Number(payload?.amountMinor || 0);
          const feeMinor = Number(payload?.feeMinor || 0);
          const totalDebitMinor = Number(payload?.totalDebitMinor || 0);
          const ref = String(payload?.referenceNumber || '').slice(0, 40);
          const recipientName = String(payload?.recipientName || '').slice(0, 60);
          const includeBal = Boolean(payload?.includeBalance) && typeof payload?.balanceAfterMinor === 'number';
          const tpl = await resolveActiveSmsTemplateFromFirestore('TRANSFER_SENT', authUser.idToken);
          if (!tpl.disabledByAdmin) {
            resolvedTemplateId = tpl.templateId;
            resolvedTemplateName = tpl.name;
            resolvedOperation = 'TRANSFER_SENT';
            officialMessage = renderSmsTemplate(tpl.body, {
              beneficiaryName: recipientName || 'المستفيد',
              amount: formatMinorUnits(amountMinor, currency),
              currentBalance: includeBal
                ? formatMinorUnits(Number(payload.balanceAfterMinor), currency)
                : 'مخفي حسب تفضيلك',
              senderName: String(payload?.senderName || 'محفظتك'),
              date: formatArabicSmsDate(new Date()),
              movementNumber: ref,
              transactionNumber: ref,
            });
          } else {
            const balPart = includeBal
              ? ` الرصيد المتاح: ${formatMinorUnits(Number(payload.balanceAfterMinor), currency)}.`
              : '';
            officialMessage = `RUKN WALLET: تم تحويل ${formatMinorUnits(amountMinor, currency)}${recipientName ? ` إلى ${recipientName}` : ''}. العمولة: ${formatMinorUnits(feeMinor, currency)}. الإجمالي: ${formatMinorUnits(totalDebitMinor, currency)}.${balPart} مرجع: ${ref}`;
          }
        } else if (purpose === 'WITHDRAWAL_RECEIPT') {
          const currency = (['ILS', 'USD', 'JOD'].includes(payload?.currency) ? payload.currency : 'ILS') as Currency;
          const amountMinor = Number(payload?.amountMinor || 0);
          const agentName = String(payload?.agentName || '').slice(0, 60);
          const pickupCode = String(payload?.pickupCode || '').slice(0, 24);
          const ref = String(payload?.referenceNumber || '').slice(0, 40);
          officialMessage = `RUKN WALLET: طلب سحب نقدي مجاني (0.00 ₪ عمولة) بمبلغ ${formatMinorUnits(amountMinor, currency)} لدى الوكيل ${agentName}. رمز الصرف السري: ${pickupCode}. مرجع: ${ref}`;
        } else {
          const feeMinor = Number(payload?.feeMinor || 500);
          const ref = String(payload?.referenceNumber || '').slice(0, 40);
          officialMessage = `RUKN WALLET: تم تفعيل وتجديد اشتراك خدمة رسائل SMS الشهري بقيمة ${formatMinorUnits(feeMinor, 'ILS')} بنجاح. مرجع: ${ref}`;
        }
      }

      const sendResult = await sendTweetSmsMessage(
        {
          apiKey: smsGatewayState.apiKey,
          sender: smsGatewayState.sender,
          baseUrl: smsGatewayState.baseUrl,
        },
        {
          toPhoneE164: targetPhone,
          message: officialMessage,
          senderOverride: callerIsAdmin && typeof senderOverride === 'string' ? senderOverride : undefined,
        }
      );

      if (typeof sendResult.remained_balance === 'number') {
        smsGatewayState.lastVerifiedBalance = sendResult.remained_balance;
      }

      return res.json({
        ok: true,
        code: sendResult.code,
        msg: sendResult.msg,
        messageId: sendResult.message_id ? String(sendResult.message_id) : '',
        senderName: sendResult.resolvedSender || smsGatewayState.sender,
        cost: sendResult.cost ?? 1,
        remainedBalance: sendResult.remained_balance ?? null,
        maskedRecipient: maskPhone(targetPhone),
        preview: officialMessage.slice(0, 480),
        templateId: resolvedTemplateId || undefined,
        templateName: resolvedTemplateName || undefined,
        templateOperation: resolvedOperation,
      });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'فشل إرسال رسالة SMS الرسمية عبر TweetSMS',
      });
    }
  });

  app.post('/api/sms/details', requireAuth, async (req, res) => {
    try {
      if (!smsGatewayState.apiKey) {
        return res.status(503).json({ error: 'بوابة TweetSMS غير مفعّلة' });
      }
      const { messageId } = req.body ?? {};
      const messages = await getTweetSmsMessageDetails(
        { apiKey: smsGatewayState.apiKey, baseUrl: smsGatewayState.baseUrl },
        messageId
      );
      return res.json({ ok: true, messages });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'تعذر جلب حالة تسليم الرسالة',
      });
    }
  });

  app.post('/api/sms/archive', requireAdmin, async (req, res) => {
    try {
      if (!smsGatewayState.apiKey) {
        return res.status(503).json({ error: 'بوابة TweetSMS غير مفعّلة' });
      }
      const { displayLength = 20, displayStart = 0 } = req.body ?? {};
      const data = await getTweetSmsArchive(
        { apiKey: smsGatewayState.apiKey, baseUrl: smsGatewayState.baseUrl },
        { displayLength: Number(displayLength), displayStart: Number(displayStart) }
      );
      return res.json({ ok: true, ...data });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'تعذر جلب أرشيف TweetSMS',
      });
    }
  });

  // ---------------------------------------------------------------------------
  // 3. Official OTP Challenge Engine (Real TweetSMS Dispatch — Zero Simulation)
  // ---------------------------------------------------------------------------
  app.post('/api/otp/challenge', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const authUser = req.authUser!;
      const { phone, countryCode, purpose } = req.body ?? {};
      const allowedPurposes = [
        'PHONE_VERIFICATION',
        'LOGIN_VERIFICATION',
        'PASSWORD_RESET',
        'ACCOUNT_RECOVERY',
        'PHONE_CHANGE',
        'SENSITIVE_TRANSACTION',
      ];
      if (!allowedPurposes.includes(purpose)) {
        return res.status(400).json({ error: 'غرض رمز التحقق غير صالح' });
      }
      if (!smsGatewayState.apiKey) {
        return res.status(503).json({
          error:
            'بوابة SMS الرسمية (TweetSMS) غير مفعّلة بعد بمفتاح API. يرجى تفعيل البوابة من الإدارة العليا أو إعداد TWEETSMS_API_KEY لإرسال رمز التحقق الفعلي.',
        });
      }

      const phoneE164 = normalizePhoneE164(String(phone || ''), String(countryCode || '+970'));
      const rateKey = `otp:${phoneE164}:${purpose}`;
      if (!checkRateLimit(rateKey, 5, 10 * 60 * 1000)) {
        return res.status(429).json({ error: 'تم تجاوز حد طلبات OTP. يرجى الانتظار.' });
      }

      const now = Date.now();
      for (const [existingId, existing] of otpChallenges.entries()) {
        if (existing.phoneE164 === phoneE164 && existing.purpose === purpose && !existing.consumed) {
          if (now - existing.lastSentAtMs < 60 * 1000) {
            const waitSec = Math.ceil((60 * 1000 - (now - existing.lastSentAtMs)) / 1000);
            return res.status(429).json({ error: `يرجى الانتظار ${waitSec} ثانية قبل إعادة الإرسال` });
          }
          otpChallenges.delete(existingId);
        }
      }

      const otpCode = String(crypto.randomInt(100000, 999999));
      const challengeId = `otp_${crypto.randomUUID()}`;
      const expiresAtMs = now + 5 * 60 * 1000;

      // Send official Arabic OTP message directly through TweetSMS JSON API
      const purposeLabel = getPurposeArabicLabel(purpose);
      const officialOtpSms = `RUKN WALLET: رمز التحقق الرسمي (${purposeLabel}) هو ${otpCode}. صالح لمدة 5 دقائق، لا تشاركه مع أي شخص.`;

      const smsRes = await sendTweetSmsMessage(
        {
          apiKey: smsGatewayState.apiKey,
          sender: smsGatewayState.sender,
          baseUrl: smsGatewayState.baseUrl,
        },
        {
          toPhoneE164: phoneE164,
          message: officialOtpSms,
        }
      );

      if (typeof smsRes.remained_balance === 'number') {
        smsGatewayState.lastVerifiedBalance = smsRes.remained_balance;
      }

      // Persist HMAC challenge ONLY after official TweetSMS API confirms acceptance (code 999)
      otpChallenges.set(challengeId, {
        challengeId,
        uid: authUser.uid,
        phoneE164,
        purpose,
        otpHmac: hmacOtp(otpCode, challengeId, purpose),
        expiresAtMs,
        lastSentAtMs: now,
        attempts: 0,
        consumed: false,
      });

      // NEVER log or return the OTP plaintext
      return res.json({
        challengeId,
        purpose,
        maskedPhone: maskPhone(phoneE164),
        expiresAt: new Date(expiresAtMs).toISOString(),
        cooldownSeconds: 60,
        maxAttempts: 5,
        deliveryProvider: 'TweetSMS',
        senderName: smsRes.resolvedSender || smsGatewayState.sender,
        messageId: smsRes.message_id ? String(smsRes.message_id) : '',
      });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'تعذر إرسال رمز التحقق الرسمي عبر SMS',
      });
    }
  });

  app.post('/api/otp/verify', requireAuth, (req: AuthenticatedRequest, res) => {
    const { challengeId, code, purpose } = req.body ?? {};
    if (typeof challengeId !== 'string' || typeof code !== 'string' || typeof purpose !== 'string') {
      return res.status(400).json({ error: 'بيانات التحقق غير مكتملة' });
    }
    const record = otpChallenges.get(challengeId);
    if (!record || record.purpose !== purpose) {
      return res.status(400).json({ error: 'رمز التحقق غير موجود أو غير مطابق للغرض' });
    }
    if (record.uid !== req.authUser?.uid) {
      return res.status(403).json({ error: 'رمز التحقق غير مرتبط بجلسة هذا الحساب' });
    }
    if (record.consumed) {
      return res.status(400).json({ error: 'تم استخدام رمز التحقق مسبقاً' });
    }
    if (Date.now() > record.expiresAtMs) {
      otpChallenges.delete(challengeId);
      return res.status(400).json({ error: 'انتهت صلاحية رمز التحقق (5 دقائق)' });
    }
    if (record.attempts >= 5) {
      otpChallenges.delete(challengeId);
      return res.status(429).json({ error: 'تم استنفاد الحد الأقصى لمحاولات الإدخال (5 محاولات)' });
    }

    record.attempts += 1;
    const expected = Buffer.from(record.otpHmac, 'hex');
    const actual = Buffer.from(hmacOtp(code.trim(), challengeId, purpose), 'hex');
    const valid = expected.length === actual.length && crypto.timingSafeEqual(expected, actual);

    if (!valid) {
      return res.status(400).json({
        error: 'رمز التحقق غير صحيح',
        remainingAttempts: Math.max(0, 5 - record.attempts),
      });
    }

    record.consumed = true;
    if (req.authUser?.uid && record.phoneE164) {
      saveVerifiedContact({
        uid: req.authUser.uid,
        phoneE164: record.phoneE164,
        phoneVerified: true,
        updatedAt: new Date().toISOString(),
      });
    }
    return res.json({
      verified: true,
      phoneE164: record.phoneE164,
      purpose: record.purpose,
    });
  });

  // ---------------------------------------------------------------------------
  // 4. Fee Preview Quote Endpoint (Authoritative Backend Calculation)
  // ---------------------------------------------------------------------------
  app.post('/api/transfers/quote', (req, res) => {
    try {
      const { amount, currency, over3000IlsFlatFeeMinor } = req.body ?? {};
      if (!['ILS', 'USD', 'JOD', 'EGP'].includes(currency)) {
        return res.status(400).json({ error: 'عملة غير مدعومة' });
      }
      const amountMinor = toMinorUnits(amount, currency);
      const quote = calculateTransferFee(amountMinor, currency, Number(over3000IlsFlatFeeMinor || 0));
      return res.json(quote);
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر احتساب العمولة' });
    }
  });

  // ---------------------------------------------------------------------------
  // 5. RUKN INTEGRATIONS HUB — Server-Side Secret Vault & Safe Connection Tester
  // ---------------------------------------------------------------------------
  app.post('/api/integrations/test', requireAdmin, async (req, res) => {
    try {
      const { providerId, baseUrl, apiKey, webhookSecret, environment } = req.body ?? {};
      if (typeof providerId !== 'string' || !providerId.trim()) {
        return res.status(400).json({ error: 'معرف المزود مطلوب' });
      }

      if (apiKey && typeof apiKey === 'string') {
        integrationVault.set(providerId, {
          apiKeyHash: crypto.createHash('sha256').update(apiKey).digest('hex').slice(0, 16),
          hasApiKey: true,
          hasWebhookSecret: Boolean(webhookSecret),
          updatedAt: new Date().toISOString(),
        });
      }

      if (!baseUrl || typeof baseUrl !== 'string') {
        return res.status(400).json({ error: 'يرجى إدخال Base URL صالح للمزود.' });
      }

      let parsedUrl: URL;
      try {
        parsedUrl = new URL(baseUrl);
      } catch {
        return res.status(400).json({ error: 'رابط Base URL غير صالح' });
      }
      if (!['https:', 'http:'].includes(parsedUrl.protocol)) {
        return res.status(400).json({ error: 'يُسمح فقط ببروتوكول HTTPS أو HTTP' });
      }
      if (isPrivateOrLoopbackHost(parsedUrl.hostname)) {
        return res.status(400).json({ error: 'غير مسموح بالاتصال بعناوين داخلية أو محلية' });
      }

      // Live TweetSMS JSON API verification if host is tweetsms.ps
      if (parsedUrl.hostname.toLowerCase().includes('tweetsms.ps')) {
        const effectiveKey =
          (typeof apiKey === 'string' && apiKey.trim()) || smsGatewayState.apiKey;
        if (!effectiveKey) {
          return res.status(400).json({ error: 'مفتاح TweetSMS API Key مطلوب للتحقق الفعلي' });
        }
        const userCheck = await checkTweetSmsAccount({ apiKey: effectiveKey, baseUrl });
        return res.json({
          providerId,
          connectionStatus: 'CONNECTED',
          accountName: userCheck.name,
          balance: userCheck.balance,
          environment: environment || 'PRODUCTION',
          checkedAt: new Date().toISOString(),
        });
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 4500);
      try {
        const probe = await fetch(parsedUrl.toString(), {
          method: 'HEAD',
          signal: controller.signal,
        });
        clearTimeout(timeout);
        return res.json({
          providerId,
          connectionStatus: probe.ok || probe.status < 500 ? 'CONNECTED' : 'ERROR',
          httpStatus: probe.status,
          checkedAt: new Date().toISOString(),
        });
      } catch (probeErr) {
        clearTimeout(timeout);
        return res.json({
          providerId,
          connectionStatus: 'ERROR',
          error: probeErr instanceof Error ? probeErr.message : 'فشل الاتصال بالمزود',
          checkedAt: new Date().toISOString(),
        });
      }
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'خطأ في فحص التكامل' });
    }
  });

  // External wallet integrations are managed dynamically via /api/admin/external-providers (createExternalHubRouter)
  // ---------------------------------------------------------------------------
  // 6. Bulk Disbursement CSV/Sheet Validation Engine
  // ---------------------------------------------------------------------------
  app.post('/api/bulk/validate', requireAdmin, (req, res) => {
    const { csvText, currency = 'ILS', fundingSourceId } = req.body ?? {};
    if (typeof csvText !== 'string' || !csvText.trim()) {
      return res.status(400).json({ error: 'محتوى ملف الصرف الجماعي فارغ' });
    }
    const lines = csvText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length < 2) {
      return res.status(400).json({ error: 'يجب أن يحتوي الملف على سطر العناوين وصف واحد على الأقل' });
    }
    const seenIds = new Set<string>();
    const rows: Array<{
      rowNumber: number;
      identifier: string;
      fullName: string;
      phone: string;
      amountMinor: number;
      currency: string;
      reason: string;
      valid: boolean;
      error?: string;
    }> = [];
    let totalMinor = 0;

    for (let i = 1; i < lines.length; i++) {
      const cols = lines[i].split(',').map((c) => c.trim());
      const [identifier = '', fullName = '', phone = '', amountRaw = '', rowCurrency = currency, reason = ''] = cols;
      let valid = true;
      let error: string | undefined;
      let amountMinor = 0;

      if (!identifier || !fullName) {
        valid = false;
        error = 'معرف المستفيد أو الاسم مفقود';
      } else if (seenIds.has(identifier)) {
        valid = false;
        error = 'مستفيد مكرر في الملف';
      } else if (rowCurrency !== currency) {
        valid = false;
        error = `العملة (${rowCurrency}) لا تطابق عملة الدفعة (${currency})`;
      } else {
        try {
          amountMinor = toMinorUnits(amountRaw, currency);
          if (amountMinor <= 0) {
            valid = false;
            error = 'المبلغ يجب أن يكون أكبر من صفر';
          }
        } catch {
          valid = false;
          error = 'مبلغ غير صالح';
        }
      }

      if (identifier) seenIds.add(identifier);
      if (valid) totalMinor += amountMinor;

      rows.push({
        rowNumber: i,
        identifier,
        fullName,
        phone,
        amountMinor,
        currency,
        reason: reason || String(fundingSourceId || 'صرف مؤسسي'),
        valid,
        error,
      });
    }

    return res.json({
      totalRows: rows.length,
      validRows: rows.filter((r) => r.valid).length,
      invalidRows: rows.filter((r) => !r.valid).length,
      totalAmountMinor: totalMinor,
      currency,
      rows,
    });
  });

  // ---------------------------------------------------------------------------
  // 7. Enterprise Security Vault, Admin 2FA TOTP, Brute Force & Device Sessions
  // ---------------------------------------------------------------------------
  function buildCertificateHealthList(): CertExpiryReport[] {
    const reports: CertExpiryReport[] = [];

    for (const meta of listVaultInventoryMetadata()) {
      if (meta.category === 'CUSTOM_ADAPTER' || meta.category === 'CERTIFICATE') {
        const vals = getVaultSecretValues(meta.entryId);
        if (vals?.certPem) {
          reports.push(inspectCertificatePemExpiry(meta.entryId, `${meta.label} X.509`, vals.certPem));
        }
      }
    }
    return reports;
  }

  app.get('/api/security/vault-inventory', requireAdmin, (_req, res) => {
    return res.json({
      ok: true,
      encryptionAlg: 'AES-256-GCM',
      inventory: listVaultInventoryMetadata(),
      checkedAt: new Date().toISOString(),
    });
  });

  app.get('/api/security/overview', requireAdmin, (req: AuthenticatedRequest, res) => {
    const adminUid = req.authUser!.uid;
    return res.json({
      ok: true,
      vaultInventory: listVaultInventoryMetadata(),
      certReports: buildCertificateHealthList(),
      bruteForce: getBruteForceSummary(),
      totpStatus: getAdminTotpStatus(adminUid),
      monitoring: getServerMonitoringMetrics(),
      checkedAt: new Date().toISOString(),
    });
  });

  app.post('/api/security/2fa/setup', requireAdmin, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const setup = setupAdminTotp(user.uid, user.email);
    return res.json({
      ok: true,
      ...setup,
    });
  });

  app.post('/api/security/2fa/verify', requireAdmin, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const { code } = req.body ?? {};
    const lockKey = `totp:${user.uid}`;
    const lockCheck = isAuthSubjectLocked(lockKey);
    if (lockCheck.locked) {
      return res.status(429).json({
        error: `تم قفل التحقق من 2FA مؤقتاً بسبب تكرار المحاولات الخاطئة (${lockCheck.retryAfterSec} ثانية)`,
      });
    }
    const result = verifyAndEnableAdminTotp(user.uid, String(code || ''));
    if (!result.ok) {
      const failState = recordAuthFailure(lockKey, 5, 15 * 60 * 1000);
      return res.status(400).json({
        ok: false,
        enabled: result.enabled,
        error: failState.locked
          ? 'تم تجاوز 5 محاولات خاطئة لرمز 2FA وتم القفل مؤقتاً لمدة 15 دقيقة'
          : 'رمز المصادقة الثنائية TOTP غير صحيح',
      });
    }
    clearAuthFailures(lockKey);
    return res.json({
      ok: true,
      enabled: result.enabled,
      verifiedAtIso: new Date().toISOString(),
    });
  });

  app.post('/api/security/auth-failure-check', (req, res) => {
    const rawKey = sanitizePlainText(req.body?.subjectKey || '', 120).toLowerCase();
    const clientIp = maskIpAddress(req.ip || req.socket?.remoteAddress);
    const key = rawKey ? `auth:${rawKey}` : `auth_ip:${clientIp}`;
    return res.json(isAuthSubjectLocked(key));
  });

  app.post('/api/security/auth-failure-record', (req, res) => {
    const rawKey = sanitizePlainText(req.body?.subjectKey || '', 120).toLowerCase();
    const clientIp = maskIpAddress(req.ip || req.socket?.remoteAddress);
    const key = rawKey ? `auth:${rawKey}` : `auth_ip:${clientIp}`;
    const state = recordAuthFailure(key, 5, 15 * 60 * 1000);
    return res.json(state);
  });

  app.post('/api/security/auth-failure-clear', requireAuth, (req: AuthenticatedRequest, res) => {
    const emailKey = `auth:${req.authUser!.email.toLowerCase()}`;
    clearAuthFailures(emailKey);
    return res.json({ ok: true });
  });

  app.post('/api/sessions/register', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const rawSessionId = sanitizePlainText(req.body?.sessionId || '', 96);
    const sessionId = rawSessionId || `sess_${user.uid.slice(0, 8)}_${crypto.randomBytes(6).toString('hex')}`;
    const session = registerOrRefreshSession({
      sessionId,
      uid: user.uid,
      email: user.email,
      userAgent: String(req.headers['user-agent'] || 'Browser'),
      ipMasked: maskIpAddress(req.ip || req.socket?.remoteAddress),
    });
    return res.json({
      ok: true,
      session,
      sessions: listUserDeviceSessions(user.uid),
    });
  });

  app.get('/api/sessions', requireAuth, async (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const queryUid = typeof req.query.targetUid === 'string' ? req.query.targetUid.trim() : '';
    if (queryUid && queryUid !== user.uid) {
      if (!(await isCallerAdmin(user))) {
        return res.status(403).json({ error: 'غير مصرح بالاطلاع على جلسات مستخدم آخر' });
      }
      return res.json({ ok: true, sessions: listUserDeviceSessions(queryUid) });
    }
    return res.json({ ok: true, sessions: listUserDeviceSessions(user.uid) });
  });

  app.post('/api/sessions/revoke-all', requireAuth, async (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const requestedTarget = typeof req.body?.targetUid === 'string' ? req.body.targetUid.trim() : '';
    let targetUid = user.uid;
    if (requestedTarget && requestedTarget !== user.uid) {
      if (!(await isCallerAdmin(user))) {
        return res.status(403).json({ error: 'غير مصرح بإنهاء جلسات مستخدم آخر' });
      }
      targetUid = requestedTarget;
    }
    const result = revokeAllDevicesForUser(targetUid);
    return res.json({
      ok: true,
      targetUid,
      ...result,
      sessions: listUserDeviceSessions(targetUid),
    });
  });

  // ---------------------------------------------------------------------------
  // 8. RUKN CONNECT — 12-Step Custom Adapters, Certificates & Webhooks HMAC
  // ---------------------------------------------------------------------------
  app.get('/api/connect/certificates', requireAdmin, (_req, res) => {
    return res.json({
      ok: true,
      certificates: buildCertificateHealthList(),
      checkedAt: new Date().toISOString(),
    });
  });

  app.post('/api/connect/adapters/configure', requireAdmin, (req, res) => {
    try {
      const {
        adapterId,
        providerName,
        baseUrl,
        authType,
        apiKey,
        hmacSecret,
        certPem,
        environment,
      } = req.body ?? {};
      const cleanId = sanitizePlainText(adapterId, 64).replace(/[^a-zA-Z0-9_-]/g, '');
      const cleanName = sanitizePlainText(providerName, 100);
      if (!cleanId || !cleanName) {
        return res.status(400).json({ error: 'معرف المزود واسم المزود مطلوبان' });
      }
      const parsedUrl = assertValidExternalHttpsUrl(String(baseUrl || ''));
      const secretsToStore: Record<string, string> = {
        baseUrl: parsedUrl.toString(),
        authType: sanitizePlainText(authType || 'BEARER', 40),
        environment: environment === 'SANDBOX' ? 'SANDBOX' : 'PRODUCTION',
      };
      if (typeof apiKey === 'string' && apiKey.trim()) {
        secretsToStore.apiKey = apiKey.trim();
      }
      if (typeof hmacSecret === 'string' && hmacSecret.trim()) {
        secretsToStore.hmacSecret = hmacSecret.trim();
      }
      let certReport: CertExpiryReport | undefined;
      if (typeof certPem === 'string' && certPem.trim()) {
        secretsToStore.certPem = certPem.trim();
        certReport = inspectCertificatePemExpiry(`adapter_${cleanId}`, cleanName, certPem.trim());
      }
      const vaultMeta = setVaultSecret({
        entryId: `adapter_${cleanId}`,
        category: 'CUSTOM_ADAPTER',
        label: cleanName,
        secrets: secretsToStore,
        expiresAtIso: certReport?.validToIso,
      });
      return res.json({
        ok: true,
        adapterId: cleanId,
        endpointOrigin: parsedUrl.origin,
        vaultMeta,
        certReport: certReport || null,
      });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'تعذر حفظ إعدادات المزود في الخزنة المشفرة',
      });
    }
  });

  app.post('/api/connect/adapters/test-step', requireAdmin, async (req, res) => {
    try {
      const { adapterId, step, baseUrl, testPath, apiKey, authType } = req.body ?? {};
      const validSteps = ['REACHABILITY', 'AUTH', 'INQUIRY'];
      if (!validSteps.includes(step)) {
        return res.status(400).json({ error: 'خطوة الفحص غير صالحة (REACHABILITY | AUTH | INQUIRY)' });
      }

      const vaulted = adapterId ? getVaultSecretValues(`adapter_${sanitizePlainText(adapterId, 64)}`) : null;
      const effectiveBase = String(baseUrl || vaulted?.baseUrl || '').trim();
      const parsedBase = assertValidExternalHttpsUrl(effectiveBase);
      const cleanPath = typeof testPath === 'string' && testPath.trim() ? testPath.trim() : '';
      const targetUrl = cleanPath
        ? new URL(cleanPath.replace(/^\/+/, ''), parsedBase.toString().endsWith('/') ? parsedBase.toString() : `${parsedBase.toString()}/`)
        : parsedBase;
      assertValidExternalHttpsUrl(targetUrl.toString());

      const effectiveKey =
        (typeof apiKey === 'string' && apiKey.trim()) || vaulted?.apiKey || '';
      const effectiveAuthType = String(authType || vaulted?.authType || 'BEARER');

      const headers: Record<string, string> = { Accept: 'application/json' };
      if (step !== 'REACHABILITY' && effectiveKey) {
        if (effectiveAuthType === 'API_KEY_HEADER') {
          headers['X-Api-Key'] = effectiveKey;
        } else if (effectiveAuthType === 'HMAC_SHA256') {
          const ts = String(Math.floor(Date.now() / 1000));
          headers.Authorization = `Bearer ${effectiveKey}`;
          headers['X-Rukn-Timestamp'] = ts;
          headers['X-Rukn-Signature'] = crypto
            .createHmac('sha256', vaulted?.hmacSecret || effectiveKey)
            .update(`${ts}.PING`)
            .digest('hex');
        } else {
          headers.Authorization = `Bearer ${effectiveKey}`;
        }
      }

      const started = Date.now();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        const probe = await fetch(targetUrl.toString(), {
          method: step === 'REACHABILITY' ? 'HEAD' : 'GET',
          headers,
          signal: controller.signal,
        });
        clearTimeout(timer);
        const latencyMs = Date.now() - started;
        const ok =
          step === 'REACHABILITY'
            ? probe.status > 0 && probe.status < 500
            : probe.ok || (probe.status !== 401 && probe.status !== 403 && probe.status < 500);
        return res.json({
          ok,
          step,
          targetUrl: targetUrl.toString(),
          httpStatus: probe.status,
          latencyMs,
          summary: ok
            ? `نجح الفحص (${step}) — HTTP ${probe.status} خلال ${latencyMs}ms`
            : `استجاب الخادم برمز HTTP ${probe.status} خلال ${latencyMs}ms — تحقق من بيانات الاعتماد والمسار`,
          checkedAt: new Date().toISOString(),
        });
      } catch (fetchErr) {
        clearTimeout(timer);
        return res.json({
          ok: false,
          step,
          targetUrl: targetUrl.toString(),
          httpStatus: 0,
          latencyMs: Date.now() - started,
          summary: fetchErr instanceof Error ? fetchErr.message : 'تعذر الوصول إلى الخادم الخارجي',
          checkedAt: new Date().toISOString(),
        });
      }
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'فشل تنفيذ خطوة الفحص',
      });
    }
  });

  app.post('/api/webhooks/configure', requireAdmin, (req, res) => {
    try {
      const { webhookId, label, targetUrl, signingSecret } = req.body ?? {};
      const cleanId = sanitizePlainText(webhookId || `whk_${Date.now()}`, 64).replace(/[^a-zA-Z0-9_-]/g, '');
      const parsedUrl = assertValidExternalHttpsUrl(String(targetUrl || ''));
      const existing = getVaultSecretValues(`webhook_${cleanId}`);
      const generatedSecretOnce =
        typeof signingSecret === 'string' && signingSecret.trim()
          ? signingSecret.trim()
          : existing?.signingSecret || crypto.randomBytes(24).toString('hex');

      const vaultMeta = setVaultSecret({
        entryId: `webhook_${cleanId}`,
        category: 'WEBHOOK',
        label: sanitizePlainText(label || parsedUrl.hostname, 100),
        secrets: {
          targetUrl: parsedUrl.toString(),
          signingSecret: generatedSecretOnce,
        },
      });
      return res.json({
        ok: true,
        webhookId: cleanId,
        targetUrl: parsedUrl.toString(),
        vaultMeta,
        signingSecretFingerprint: crypto
          .createHash('sha256')
          .update(generatedSecretOnce)
          .digest('hex')
          .slice(0, 12),
      });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'تعذر حفظ نقطة Webhook في الخزنة',
      });
    }
  });

  app.post('/api/webhooks/test', requireAdmin, async (req, res) => {
    try {
      const { webhookId, targetUrl, event = 'RUKN_CONNECT_TEST' } = req.body ?? {};
      const cleanId = sanitizePlainText(webhookId || '', 64);
      const vaulted = cleanId ? getVaultSecretValues(`webhook_${cleanId}`) : null;
      const effectiveUrl = String(targetUrl || vaulted?.targetUrl || '').trim();
      const secret = vaulted?.signingSecret || crypto.randomBytes(24).toString('hex');
      const result = await dispatchSignedWebhook({
        webhookId: cleanId || 'whk_probe',
        targetUrl: effectiveUrl,
        secret,
        event: sanitizePlainText(event, 60),
        payload: {
          source: 'RUKN CONNECT',
          mode: 'LIVE_SIGNED_TEST',
          testedAt: new Date().toISOString(),
        },
      });
      return res.json(result);
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'فشل اختبار إرسال Webhook',
      });
    }
  });

  app.post('/api/webhooks/verify-signature', requireAdmin, (req, res) => {
    const { webhookId, signatureHeader, rawBody } = req.body ?? {};
    const vaulted = webhookId ? getVaultSecretValues(`webhook_${sanitizePlainText(webhookId, 64)}`) : null;
    if (!vaulted?.signingSecret) {
      return res.status(404).json({ valid: false, reason: 'لا يوجد مفتاح توقيع محفوظ لهذا الـ Webhook' });
    }
    return res.json(
      verifyWebhookSignature({
        secret: vaulted.signingSecret,
        signatureHeader: String(signatureHeader || ''),
        rawBody: String(rawBody || ''),
      })
    );
  });

  // ---------------------------------------------------------------------------
  // 9. Encrypted Backup & Restore Verification + System Monitoring Telemetry
  // ---------------------------------------------------------------------------
  app.get('/api/backups', requireAdmin, (_req, res) => {
    ensurePreUpgradeBaselineBackup();
    return res.json({
      ok: true,
      backups: listEncryptedBackups(),
      checkedAt: new Date().toISOString(),
    });
  });

  app.post('/api/backups/create', requireAdmin, (req: AuthenticatedRequest, res) => {
    const { label, triggerType, retentionDays, systemConfigSummary, collectionCounts, recordsPreview } =
      req.body ?? {};
    const backup = createEncryptedBackupSnapshot({
      label: sanitizePlainText(label || `نسخة احتياطية مشفرة ${new Date().toISOString().slice(0, 10)}`, 140),
      triggerType:
        triggerType === 'PRE_UPGRADE' || triggerType === 'SCHEDULED' ? triggerType : 'MANUAL',
      actorEmail: req.authUser!.email,
      retentionDays: Number(retentionDays || 90),
      systemConfigSummary:
        systemConfigSummary && typeof systemConfigSummary === 'object' ? systemConfigSummary : {},
      collectionCounts:
        collectionCounts && typeof collectionCounts === 'object' ? collectionCounts : {},
      recordsPreview: Array.isArray(recordsPreview) ? recordsPreview : [],
    });
    return res.json({ ok: true, backup });
  });

  app.post('/api/backups/verify', requireAdmin, (req, res) => {
    const backupId = sanitizePlainText(req.body?.backupId || '', 80);
    if (!backupId) {
      return res.status(400).json({ ok: false, error: 'معرف النسخة الاحتياطية مطلوب للتحقق' });
    }
    return res.json(verifyBackupSnapshotIntegrity(backupId));
  });

  app.get('/api/backups/:backupId/download', requireAdmin, (req, res) => {
    const backupId = sanitizePlainText(req.params.backupId || '', 80);
    const sealed = getSealedBackupDownload(backupId);
    if (!sealed) {
      return res.status(404).json({ error: 'ملف النسخة الاحتياطية المشفر غير موجود' });
    }
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${sealed.fileName}"`);
    return res.send(sealed.sealedContent);
  });

  app.get('/api/monitoring/metrics', requireAdmin, (_req, res) => {
    const certs = buildCertificateHealthList();
    return res.json({
      ok: true,
      ...getServerMonitoringMetrics(),
      vaultEntriesCount: listVaultInventoryMetadata().length,
      certAlerts: certs.filter((c) => c.status === 'EXPIRED' || c.status === 'EXPIRING_SOON' || c.status === 'MISSING'),
      certificates: certs,
      bruteForce: getBruteForceSummary(),
      backupsCount: listEncryptedBackups().length,
    });
  });

  // ---------------------------------------------------------------------------
  // 8. Unified External Wallet Provider Hub & AL RUKN WALLET Partner API (/api/v1)
  // ---------------------------------------------------------------------------
  const partnerApiEngine = createRuknPartnerApiEngine();
  app.use('/api', createEnterpriseRouter({ requireAuth, requireAdmin }));
  app.use(
    '/api',
    createExternalHubRouter({
      requireAuth,
      requireAdmin,
      resolveAdminRole: resolveCallerAdminRole,
    })
  );
  app.use(
    '/api',
    createUsdtRouter({
      requireAuth,
      requireAdmin,
      resolveAdminRole: resolveCallerAdminRole,
    })
  );
  app.use(
    '/api',
    createCorporateTreasuryRouter({
      requireAuth,
      requireAdmin,
      resolveAdminRole: resolveCallerAdminRole,
    })
  );
  app.use(
    '/api',
    createUsdtDisbursementRouter({
      requireAuth,
      requireAdmin,
      resolveAdminRole: resolveCallerAdminRole,
    })
  );
  app.use(
    '/api',
    createTronCompleteRouter({
      requireAuth,
      requireAdmin,
    })
  );
  app.use(
    '/api',
    createInstantWithdrawalRouter({
      requireAuth,
      requireAdmin,
      resolveAdminRole: resolveCallerAdminRole,
    })
  );
  app.use(
    '/api',
    createTronTreasuryMasterRouter({
      requireAuth,
      requireAdmin,
      resolveAdminRole: resolveCallerAdminRole,
    })
  );
  app.use(
    '/api',
    createFinancialApprovalRouter({
      requireAuth,
      requireAdmin,
      resolveAdminRole: resolveCallerAdminRole,
    })
  );
  app.use(
    '/api',
    createAdvancedTreasurySecurityRouter({
      requireAuth,
      requireAdmin,
      resolveAdminRole: resolveCallerAdminRole,
    })
  );
  app.use(
    '/api',
    createNabdCashRouter({
      requireAuth,
      requireAdmin,
      resolveAdminRole: resolveCallerAdminRole,
    })
  );
  app.use(
    '/api',
    createNabdV2Router({
      requireAuth,
      requireAdmin,
      resolveAdminRole: resolveCallerAdminRole,
    })
  );
  defaultUsdtCustodialEngine.startBackgroundMonitor(45_000);
  app.use('/api/v1', partnerApiEngine.createPartnerPublicRouter());
  app.use('/api/partner-api', partnerApiEngine.createAdminManagementRouter(requireAdmin));
  app.use('/downloads', express.static(path.resolve(__dirname, 'public/downloads')));

  // ---------------------------------------------------------------------------
  // 9. Multi-Provider SMS Gateway Vault & Live Connectivity (/api/messaging/providers)
  // ---------------------------------------------------------------------------
  app.get('/api/messaging/providers/vault-status', requireAdmin, (_req, res) => {
    const inventory = listVaultInventoryMetadata();
    const metaMap = readMessagingProvidersMeta();
    const providers: Array<{
      providerId: string;
      hasCredentials: boolean;
      maskedKeyTail: string;
      rotatedCount: number;
      updatedAt: string;
    }> = [];

    for (const item of inventory) {
      if (item.category !== 'SMS_GATEWAY') continue;
      const providerId = item.entryId === 'sms_tweetsms' ? 'sms_tweetsms' : item.entryId.replace(/^msg_/, '');
      const vaultVals = getVaultSecretValues(item.entryId) || {};
      const tailSource = vaultVals.apiKey || vaultVals.bearerToken || vaultVals.password || '';
      providers.push({
        providerId,
        hasCredentials: item.hasSecrets,
        maskedKeyTail: metaMap[providerId]?.maskedKeyTail || maskSecretTail(tailSource),
        rotatedCount: item.rotatedCount,
        updatedAt: item.updatedAt,
      });
    }

    if (!providers.some((p) => p.providerId === 'sms_tweetsms') && smsGatewayState.apiKey) {
      providers.push({
        providerId: 'sms_tweetsms',
        hasCredentials: true,
        maskedKeyTail: maskSecretTail(smsGatewayState.apiKey),
        rotatedCount: 1,
        updatedAt: smsGatewayState.updatedAt || new Date().toISOString(),
      });
    }

    return res.json({ ok: true, providers });
  });

  app.post('/api/messaging/providers/:providerId/configure', requireAdmin, async (req, res) => {
    try {
      const providerId = String(req.params.providerId || '').trim();
      if (!/^[a-zA-Z0-9_-]{2,80}$/.test(providerId)) {
        return res.status(400).json({ ok: false, error: 'معرّف مزود الرسائل غير صالح' });
      }
      const body = req.body ?? {};
      const baseUrl = String(body.baseUrl || '').trim();
      assertValidExternalHttpsUrl(baseUrl);

      const secretsObj = (body.secrets && typeof body.secrets === 'object' ? body.secrets : {}) as Record<string, unknown>;
      const vaultEntryId = providerId === 'sms_tweetsms' ? 'sms_tweetsms' : `msg_${providerId}`;
      const existingVault = getVaultSecretValues(vaultEntryId) || {};

      const cleanSecrets: Record<string, string> = {};
      for (const field of ['apiKey', 'apiSecret', 'password', 'bearerToken', 'hmacSecret']) {
        const val = typeof secretsObj[field] === 'string' ? secretsObj[field].trim() : '';
        if (val) cleanSecrets[field] = val;
      }

      const mergedCheck = { ...existingVault, ...cleanSecrets };
      const tailSource =
        cleanSecrets.apiKey ||
        cleanSecrets.bearerToken ||
        cleanSecrets.password ||
        mergedCheck.apiKey ||
        mergedCheck.bearerToken ||
        mergedCheck.password ||
        '';
      if (!tailSource) {
        return res.status(400).json({
          ok: false,
          error: 'يرجى إدخال مفتاح API أو رمز المصادقة على الأقل لحفظه داخل خزنة الخادم',
        });
      }

      const vaultMeta = setVaultSecret({
        entryId: vaultEntryId,
        category: 'SMS_GATEWAY',
        label: String(body.providerName || providerId).slice(0, 120),
        secrets: {
          ...cleanSecrets,
          ...(typeof body.senderName === 'string' && body.senderName.trim()
            ? { sender: body.senderName.trim().slice(0, 32) }
            : {}),
        },
      });

      const maskedKeyTail = maskSecretTail(tailSource);
      let connectionStatus: 'CONNECTED' | 'DISCONNECTED' | 'ERROR' | 'UNCONFIGURED' = 'DISCONNECTED';
      let accountName = typeof body.accountName === 'string' ? body.accountName.trim() : '';

      if (providerId === 'sms_tweetsms' || body.authType === 'TWEETSMS_V1') {
        const effectiveBase = normalizeTweetSmsBaseUrl(baseUrl);
        const userCheck = await checkTweetSmsAccount({
          apiKey: mergedCheck.apiKey || tailSource,
          baseUrl: effectiveBase,
        });
        connectionStatus = 'CONNECTED';
        accountName = userCheck.name || accountName;
        if (providerId === 'sms_tweetsms') {
          smsGatewayState.apiKey = mergedCheck.apiKey || tailSource;
          smsGatewayState.baseUrl = effectiveBase;
          if (typeof body.senderName === 'string' && body.senderName.trim()) {
            smsGatewayState.sender = body.senderName.trim();
          }
          smsGatewayState.source = 'ADMIN_SESSION';
          smsGatewayState.accountName = accountName;
          smsGatewayState.lastVerifiedBalance =
            typeof userCheck.balance === 'number' ? userCheck.balance : smsGatewayState.lastVerifiedBalance;
          smsGatewayState.updatedAt = vaultMeta.updatedAt;
        }
      }

      saveMessagingProviderMeta({
        providerId,
        providerName: String(body.providerName || providerId),
        baseUrl,
        apiEndpoint: typeof body.apiEndpoint === 'string' ? body.apiEndpoint.trim() : '',
        httpMethod: body.httpMethod === 'GET' ? 'GET' : 'POST',
        authType: String(body.authType || 'API_KEY_HEADER'),
        contentType:
          body.contentType === 'application/x-www-form-urlencoded'
            ? 'application/x-www-form-urlencoded'
            : 'application/json',
        senderName: typeof body.senderName === 'string' ? body.senderName.trim() : '',
        accountName,
        maskedKeyTail,
        updatedAt: vaultMeta.updatedAt,
      });

      return res.json({
        ok: true,
        providerId,
        hasCredentials: true,
        maskedKeyTail,
        connectionStatus,
        accountName: accountName || undefined,
        rotatedCount: vaultMeta.rotatedCount,
        updatedAt: vaultMeta.updatedAt,
      });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر حفظ إعدادات المزود في خزنة الأسرار',
      });
    }
  });

  app.post('/api/messaging/providers/:providerId/test-connection', requireAdmin, async (req, res) => {
    const startedAt = Date.now();
    try {
      const providerId = String(req.params.providerId || '').trim();
      if (!/^[a-zA-Z0-9_-]{2,80}$/.test(providerId)) {
        return res.status(400).json({ ok: false, error: 'معرّف المزود غير صالح' });
      }
      const body = req.body ?? {};
      const meta = readMessagingProvidersMeta()[providerId];
      const baseUrl = String(body.baseUrl || meta?.baseUrl || '').trim();
      const authType = String(body.authType || meta?.authType || 'API_KEY_HEADER');
      const vaultEntryId = providerId === 'sms_tweetsms' ? 'sms_tweetsms' : `msg_${providerId}`;
      const vaulted = getVaultSecretValues(vaultEntryId) || {};

      if (providerId === 'sms_tweetsms' && !vaulted.apiKey && smsGatewayState.apiKey) {
        vaulted.apiKey = smsGatewayState.apiKey;
      }

      if (!vaulted.apiKey && !vaulted.bearerToken && !vaulted.password) {
        return res.status(400).json({
          ok: false,
          connectionStatus: 'UNCONFIGURED',
          error: 'بيانات اعتماد المزود غير مهيأة في خزنة الخادم بعد. يرجى إدخال المفتاح وحفظه أولاً.',
        });
      }

      if (authType === 'TWEETSMS_V1' || providerId === 'sms_tweetsms') {
        const effectiveBase = normalizeTweetSmsBaseUrl(baseUrl || smsGatewayState.baseUrl);
        const check = await checkTweetSmsAccount({ apiKey: vaulted.apiKey, baseUrl: effectiveBase });
        return res.json({
          ok: true,
          connectionStatus: 'CONNECTED',
          httpStatus: 200,
          latencyMs: Date.now() - startedAt,
          balance: check.balance ?? 0,
          message: `تم التحقق بنجاح من حساب ${check.name || 'TweetSMS'} (الرصيد: ${check.balance ?? 0})`,
        });
      }

      assertValidExternalHttpsUrl(baseUrl);
      const relEndpoint = String(body.apiEndpoint || meta?.apiEndpoint || '').trim();
      const targetUrl = relEndpoint
        ? `${baseUrl.replace(/\/+$/, '')}/${relEndpoint.replace(/^\/+/, '')}`
        : baseUrl;
      assertValidExternalHttpsUrl(targetUrl);

      const headers: Record<string, string> = { Accept: 'application/json' };
      if (authType === 'BEARER' && (vaulted.bearerToken || vaulted.apiKey)) {
        headers.Authorization = `Bearer ${vaulted.bearerToken || vaulted.apiKey}`;
      } else if (authType === 'BASIC') {
        const user = String(body.accountName || meta?.accountName || '').trim();
        const pass = vaulted.password || vaulted.apiKey || '';
        headers.Authorization = `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`;
      } else if (vaulted.apiKey) {
        headers['X-Api-Key'] = vaulted.apiKey;
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10000);
      try {
        const probeMethod = body.httpMethod === 'POST' ? 'POST' : 'GET';
        const probeRes = await fetch(targetUrl, {
          method: probeMethod,
          headers:
            probeMethod === 'POST'
              ? { ...headers, 'Content-Type': String(body.contentType || 'application/json') }
              : headers,
          ...(probeMethod === 'POST' ? { body: '{}' } : {}),
          signal: controller.signal,
        });
        const latencyMs = Date.now() - startedAt;
        if (probeRes.status === 401 || probeRes.status === 403) {
          return res.status(400).json({
            ok: false,
            connectionStatus: 'ERROR',
            httpStatus: probeRes.status,
            latencyMs,
            error: `فشل مصادقة مزود الرسائل (HTTP ${probeRes.status}) — راجع مفتاح API`,
          });
        }
        const ok = probeRes.status >= 200 && probeRes.status < 500;
        return res.status(ok ? 200 : 400).json({
          ok,
          connectionStatus: ok ? 'CONNECTED' : 'ERROR',
          httpStatus: probeRes.status,
          latencyMs,
          message: ok
            ? `الاتصال بالبوابة الخارجية سليم (HTTP ${probeRes.status})`
            : `أعادت البوابة خطأ خادم (HTTP ${probeRes.status})`,
        });
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      return res.status(400).json({
        ok: false,
        connectionStatus: 'ERROR',
        latencyMs: Date.now() - startedAt,
        error: err instanceof Error ? err.message : 'تعذر اختبار الاتصال بمزود الرسائل',
      });
    }
  });

  app.post('/api/messaging/providers/:providerId/test-send', requireAdmin, async (req, res) => {
    try {
      const providerId = String(req.params.providerId || '').trim();
      if (!/^[a-zA-Z0-9_-]{2,80}$/.test(providerId)) {
        return res.status(400).json({ ok: false, error: 'معرّف المزود غير صالح' });
      }
      const body = req.body ?? {};
      const toPhoneRaw = String(body.toPhoneRaw || '').trim();
      const message = sanitizePlainText(String(body.message || ''), 480);
      if (!toPhoneRaw || !message) {
        return res.status(400).json({ ok: false, error: 'رقم الجوال ونص الرسالة مطلوبان' });
      }
      const phoneE164 = normalizePhoneE164(toPhoneRaw, '+970');
      const meta = readMessagingProvidersMeta()[providerId];
      const baseUrl = String(body.baseUrl || meta?.baseUrl || '').trim();
      const authType = String(body.authType || meta?.authType || 'API_KEY_HEADER');
      const vaultEntryId = providerId === 'sms_tweetsms' ? 'sms_tweetsms' : `msg_${providerId}`;
      const vaulted = getVaultSecretValues(vaultEntryId) || {};
      if (providerId === 'sms_tweetsms' && !vaulted.apiKey && smsGatewayState.apiKey) {
        vaulted.apiKey = smsGatewayState.apiKey;
      }

      if (!vaulted.apiKey && !vaulted.bearerToken && !vaulted.password) {
        return res.status(400).json({
          ok: false,
          error: 'بيانات اعتماد المزود غير محفوظة في خزنة الأسرار بعد',
        });
      }

      if (authType === 'TWEETSMS_V1' || providerId === 'sms_tweetsms') {
        const sent = await sendTweetSmsMessage(
          {
            apiKey: vaulted.apiKey,
            sender: String(body.senderName || vaulted.sender || smsGatewayState.sender || '').trim() || undefined,
            baseUrl: normalizeTweetSmsBaseUrl(baseUrl || smsGatewayState.baseUrl),
          },
          { toPhoneE164: phoneE164, message }
        );
        return res.json({
          ok: true,
          providerMessageId: sent.message_id ? String(sent.message_id) : undefined,
          message: `تم إرسال الرسالة بنجاح عبر TweetSMS إلى ${maskPhone(phoneE164)}`,
        });
      }

      assertValidExternalHttpsUrl(baseUrl);
      const relEndpoint = String(body.apiEndpoint || meta?.apiEndpoint || '').trim();
      const targetUrl = relEndpoint
        ? `${baseUrl.replace(/\/+$/, '')}/${relEndpoint.replace(/^\/+/, '')}`
        : baseUrl;
      assertValidExternalHttpsUrl(targetUrl);

      const headers: Record<string, string> = {
        Accept: 'application/json',
        'Content-Type': String(body.contentType || 'application/json'),
      };
      if (authType === 'BEARER' && (vaulted.bearerToken || vaulted.apiKey)) {
        headers.Authorization = `Bearer ${vaulted.bearerToken || vaulted.apiKey}`;
      } else if (authType === 'BASIC') {
        const user = String(body.accountName || meta?.accountName || '').trim();
        const pass = vaulted.password || vaulted.apiKey || '';
        headers.Authorization = `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`;
      } else if (vaulted.apiKey) {
        headers['X-Api-Key'] = vaulted.apiKey;
      }

      const payloadObj: Record<string, string> = {
        to: phoneE164.replace(/^\+/, ''),
        sender: String(body.senderName || vaulted.sender || 'RUKN').trim(),
        message,
      };
      if (authType === 'API_KEY_QUERY' && vaulted.apiKey) {
        payloadObj.api_key = vaulted.apiKey;
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12000);
      try {
        const finalUrl =
          body.httpMethod === 'GET'
            ? `${targetUrl}?${new URLSearchParams(payloadObj).toString()}`
            : targetUrl;
        const dispatchRes = await fetch(finalUrl, {
          method: body.httpMethod === 'GET' ? 'GET' : 'POST',
          headers,
          ...(body.httpMethod === 'GET'
            ? {}
            : {
                body:
                  headers['Content-Type'] === 'application/x-www-form-urlencoded'
                    ? new URLSearchParams(payloadObj).toString()
                    : JSON.stringify(payloadObj),
              }),
          signal: controller.signal,
        });
        if (!dispatchRes.ok) {
          return res.status(400).json({
            ok: false,
            error: `رفض مزود الرسائل طلب الإرسال (HTTP ${dispatchRes.status})`,
          });
        }
        return res.json({
          ok: true,
          message: `تم إرسال الرسالة التجريبية عبر ${providerId} إلى ${maskPhone(phoneE164)}`,
        });
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'فشل إرسال الرسالة التجريبية',
      });
    }
  });

  // ---------------------------------------------------------------------------
  // API 404 Fallback & JSON Error Handler (Never fall through /api to SPA HTML)
  // ---------------------------------------------------------------------------
  app.use('/api', (req, res) => {
    return res.status(404).json({
      ok: false,
      error: `مسار API غير موجود أو غير معتمد (${req.method} ${req.originalUrl.split('?')[0]})`,
    });
  });

  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      return next(err);
    }
    const errStatus =
      typeof err === 'object' &&
      err !== null &&
      'status' in err &&
      typeof (err as { status?: unknown }).status === 'number'
        ? (err as { status: number }).status
        : undefined;
    const isBodyParseSyntaxError = err instanceof SyntaxError && errStatus === 400;
    if (req.originalUrl.startsWith('/api') || isBodyParseSyntaxError) {
      const status =
        typeof errStatus === 'number' && errStatus >= 400 && errStatus < 600 ? errStatus : 500;
      return res.status(status).json({
        ok: false,
        error: isBodyParseSyntaxError
          ? 'صيغة بيانات JSON المرسلة غير صالحة'
          : err instanceof Error
          ? err.message
          : 'حدث خطأ داخلي في الخادم',
      });
    }
    return next(err);
  });

  // ---------------------------------------------------------------------------
  // Vite Middleware (Dev) or Static Dist (Prod)
  // ---------------------------------------------------------------------------
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, allowedHosts: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`NABD CASH V1 server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start NABD CASH server:', err);
  process.exit(1);
});
