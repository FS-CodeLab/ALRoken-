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
import {
  ACCEPTANCE_PAYMENT_PATHS,
  JAWWALPAY_FIREBASE_REF,
  JAWWALPAY_MPAY_ADMIN_ONLY_OPS,
  JAWWALPAY_MPAY_ENDPOINTS,
  JAWWALPAY_MPAY_OPERATION_MAP,
  PALPAY_DEFAULT_BASE_URL,
  PALPAY_V1_ENDPOINTS,
  assertValidExternalHttpsUrl,
  buildAcceptanceIframePaymentUrl,
  createAcceptancePaymentSession,
  dispatchExternalWalletTransfer,
  executeJawwalMpayOperation,
  inspectMpayCertStatus,
  probeAcceptanceIframeGateway,
  probeExternalWalletApi,
  probeJawwalFirebaseEndpoint,
  probeJawwalMpayEndpoints,
  probePalPayLiveEndpoints,
  validatePalPayMobileNumber,
  verifyExternalRecipientViaApi,
  type ExternalWalletAuthMode,
  type ExternalWalletSecretConfig,
  type JawwalMpayWorkflow,
  type PalPayTransferWorkflow,
} from './server/externalWalletBridge.ts';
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
import {
  canRetryPalPayTransfer,
  configurePalPayEnvironment,
  confirmPalPayTransfer,
  createPalPayPreTransfer,
  fetchPalPayHistoryOrStatement,
  getPalPayAccountsList,
  getPalPayEndpointCatalog,
  getPalPayEnvConfig,
  reconcilePalPayTransaction,
  testPalPayConnection,
  verifyPalPayBeneficiary,
  type PalPayEnvironment,
  type PalPayTxStatus,
} from './server/palpayIntegration.ts';
import { createRuknPartnerApiEngine } from './server/ruknPartnerApi.ts';
import { validateProviderConfig } from './src/lib/payments/payment.guard.ts';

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

const otpChallenges = new Map<string, OtpChallengeRecord>();
const rateLimiterBuckets = new Map<string, { count: number; resetAt: number }>();
const integrationVault = new Map<string, IntegrationSecretBundle>();
const externalWalletVault = new Map<string, ExternalWalletSecretConfig>();

const PALPAY_RAIL_ID = 'rail_palpay';
const JAWWALPAY_RAIL_ID = 'rail_jawwalpay';
const SUPPORTED_EXTERNAL_RAIL_IDS = new Set([PALPAY_RAIL_ID, JAWWALPAY_RAIL_ID]);

const jawwalFirebaseRuntimeRef: {
  projectId: string;
  appId: string;
  databaseUrl: string;
  storageBucket: string;
  apiKey: string;
  updatedAt: string;
} = {
  projectId: (process.env.JAWWALPAY_FIREBASE_PROJECT_ID || JAWWALPAY_FIREBASE_REF.projectId).trim(),
  appId: (process.env.JAWWALPAY_FIREBASE_APP_ID || JAWWALPAY_FIREBASE_REF.appId).trim(),
  databaseUrl: (process.env.JAWWALPAY_FIREBASE_DATABASE_URL || JAWWALPAY_FIREBASE_REF.databaseUrl).trim(),
  storageBucket: (process.env.JAWWALPAY_FIREBASE_STORAGE_BUCKET || JAWWALPAY_FIREBASE_REF.storageBucket).trim(),
  apiKey: (process.env.JAWWALPAY_FIREBASE_API_KEY || '').trim(),
  updatedAt: new Date().toISOString(),
};

const acceptanceIframeRuntimeRef: {
  baseUrl: string;
  iframeId: string;
  integrationId: string;
  updatedAt: string;
} = {
  baseUrl: (process.env.JAWWALPAY_ACCEPTANCE_BASE_URL || process.env.JAWWALPAY_API_URL || '').trim(),
  iframeId: (process.env.JAWWALPAY_IFRAME_ID || '').trim(),
  integrationId: (process.env.JAWWALPAY_INTEGRATION_ID || '').trim(),
  updatedAt: new Date().toISOString(),
};

const EXTERNAL_RAILS_META_PATH = path.join('/tmp', 'rukn_external_rails_meta_v1.json');

interface PersistedRailNonSecretMeta {
  apiEndpoint?: string;
  verifyEndpoint?: string;
  authMode?: ExternalWalletAuthMode;
  headerName?: string;
  merchantId?: string;
  palpaySource?: string;
  palpayHisabiVer?: string;
  palpayDeviceUdid?: string;
  palpayTransferMode?: PalPayTransferWorkflow;
  mpayWorkflow?: JawwalMpayWorkflow;
  acceptanceIframeId?: string;
  acceptanceIntegrationId?: string;
  firebaseProjectId?: string;
  firebaseAppId?: string;
  firebaseDatabaseUrl?: string;
  firebaseStorageBucket?: string;
  updatedAt?: string;
}

function readAllRailNonSecretMeta(): Record<string, PersistedRailNonSecretMeta> {
  try {
    if (!fs.existsSync(EXTERNAL_RAILS_META_PATH)) return {};
    const raw = fs.readFileSync(EXTERNAL_RAILS_META_PATH, 'utf8').trim();
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, PersistedRailNonSecretMeta>)
      : {};
  } catch {
    return {};
  }
}

function saveRailNonSecretMeta(cfg: ExternalWalletSecretConfig): void {
  try {
    const all = readAllRailNonSecretMeta();
    all[cfg.railId] = {
      apiEndpoint: cfg.apiEndpoint,
      verifyEndpoint: cfg.verifyEndpoint,
      authMode: cfg.authMode,
      headerName: cfg.headerName,
      merchantId: cfg.merchantId,
      palpaySource: cfg.palpaySource,
      palpayHisabiVer: cfg.palpayHisabiVer,
      palpayDeviceUdid: cfg.palpayDeviceUdid,
      palpayTransferMode: cfg.palpayTransferMode,
      mpayWorkflow: cfg.mpayWorkflow,
      acceptanceIframeId: cfg.acceptanceIframeId,
      acceptanceIntegrationId: cfg.acceptanceIntegrationId,
      firebaseProjectId: cfg.firebaseProjectId,
      firebaseAppId: cfg.firebaseAppId,
      firebaseDatabaseUrl: cfg.firebaseDatabaseUrl,
      firebaseStorageBucket: cfg.firebaseStorageBucket,
      updatedAt: cfg.updatedAt,
    };
    fs.writeFileSync(EXTERNAL_RAILS_META_PATH, JSON.stringify(all, null, 2), { mode: 0o600 });
  } catch {
    // Keep runtime vault active even if /tmp is read-only
  }
}

function hydrateExternalRailFromEnvOrRequest(railId: string): ExternalWalletSecretConfig | null {
  if (!SUPPORTED_EXTERNAL_RAIL_IDS.has(railId)) return null;
  const existing = externalWalletVault.get(railId);
  if (existing) return existing;

  const persistedMeta = readAllRailNonSecretMeta()[railId];
  const vaultedSecrets =
    getVaultSecretValues(railId) ||
    (railId === PALPAY_RAIL_ID ? getVaultSecretValues('palpay_production') : null);

  if (railId === PALPAY_RAIL_ID) {
    const envApiKey = (process.env.PALPAY_API_KEY || process.env.EXTERNAL_WALLET_API_KEY || '').trim();
    const envUserToken = (process.env.PALPAY_USER_TOKEN || '').trim();
    const envHmac = (process.env.PALPAY_HMAC_SECRET || process.env.EXTERNAL_WALLET_HMAC_SECRET || '').trim();
    const envApiUrl = (process.env.PALPAY_BASE_URL || process.env.PALPAY_API_URL || PALPAY_DEFAULT_BASE_URL).trim();

    const resolvedKey = (vaultedSecrets?.apiKey || vaultedSecrets?.userToken || envApiKey || envUserToken).trim();
    const resolvedUserToken = (vaultedSecrets?.userToken || envUserToken || resolvedKey).trim();
    if (!resolvedKey) return null;

    const hydrated: ExternalWalletSecretConfig = {
      railId: PALPAY_RAIL_ID,
      apiEndpoint: persistedMeta?.apiEndpoint || envApiUrl,
      verifyEndpoint: persistedMeta?.verifyEndpoint || undefined,
      authMode: persistedMeta?.authMode || 'PALPAY_V1',
      headerName: persistedMeta?.headerName || undefined,
      apiKey: resolvedKey,
      palpayUserToken: resolvedUserToken || resolvedKey,
      palpaySource: persistedMeta?.palpaySource || (process.env.PALPAY_SOURCE || 'ANDROID').trim(),
      palpayHisabiVer: persistedMeta?.palpayHisabiVer || (process.env.PALPAY_HISABI_VER || '').trim() || undefined,
      palpayDeviceUdid: persistedMeta?.palpayDeviceUdid || (process.env.PALPAY_DEVICE_UDID || '').trim() || undefined,
      palpayTransferMode: persistedMeta?.palpayTransferMode || 'PAY_TO_FRIEND',
      hmacSecret: (vaultedSecrets?.hmacSecret || envHmac).trim() || undefined,
      updatedAt: persistedMeta?.updatedAt || new Date().toISOString(),
    };
    externalWalletVault.set(PALPAY_RAIL_ID, hydrated);
    return hydrated;
  }

  // Jawwal Pay (MPAY): strictly require explicit verified JAWWALPAY_API_URL and JAWWALPAY_API_KEY (never guess hostnames)
  const jwpApiUrl = (persistedMeta?.apiEndpoint || process.env.JAWWALPAY_API_URL || '').trim();
  const jwpVerifyUrl = (persistedMeta?.verifyEndpoint || process.env.JAWWALPAY_VERIFY_URL || '').trim();
  const jwpApiKey = (vaultedSecrets?.apiKey || process.env.JAWWALPAY_API_KEY || '').trim();
  const jwpMerchantId = (persistedMeta?.merchantId || process.env.JAWWALPAY_MERCHANT_ID || '').trim();
  const jwpHmac = (vaultedSecrets?.hmacSecret || process.env.JAWWALPAY_HMAC_SECRET || '').trim();
  const jwpRootsToken = (vaultedSecrets?.rootsToken || process.env.JAWWALPAY_MPAY_ROOTS_TOKEN || '').trim();
  const jwpMpayWorkflow: JawwalMpayWorkflow =
    persistedMeta?.mpayWorkflow ||
    (process.env.JAWWALPAY_MPAY_WORKFLOW === 'CREATE_CONFIRM'
      ? 'CREATE_CONFIRM'
      : process.env.JAWWALPAY_MPAY_WORKFLOW === 'ACCEPTANCE_IFRAME'
      ? 'ACCEPTANCE_IFRAME'
      : 'INITIATE_CONFIRM');
  const jwpAuthEnv = (persistedMeta?.authMode || process.env.JAWWALPAY_AUTH_MODE || 'JAWWALPAY_MPAY').trim();
  const jwpAuthMode: ExternalWalletAuthMode =
    jwpAuthEnv === 'BEARER' || jwpAuthEnv === 'API_KEY_HEADER' || jwpAuthEnv === 'HMAC_SHA256'
      ? jwpAuthEnv
      : 'JAWWALPAY_MPAY';
  if (!jwpApiUrl || !jwpApiKey) return null;

  const hydrated: ExternalWalletSecretConfig = {
    railId: JAWWALPAY_RAIL_ID,
    apiEndpoint: jwpApiUrl,
    verifyEndpoint: jwpVerifyUrl || undefined,
    authMode: jwpAuthMode,
    headerName: persistedMeta?.headerName || (process.env.JAWWALPAY_HEADER_NAME || '').trim() || undefined,
    merchantId: jwpMerchantId || undefined,
    apiKey: jwpApiKey,
    hmacSecret: jwpHmac || undefined,
    mpayRootsToken: jwpRootsToken || undefined,
    mpayWorkflow: jwpMpayWorkflow,
    acceptanceIframeId: persistedMeta?.acceptanceIframeId || acceptanceIframeRuntimeRef.iframeId || undefined,
    acceptanceIntegrationId:
      persistedMeta?.acceptanceIntegrationId || acceptanceIframeRuntimeRef.integrationId || undefined,
    firebaseProjectId: persistedMeta?.firebaseProjectId || jawwalFirebaseRuntimeRef.projectId,
    firebaseAppId: persistedMeta?.firebaseAppId || jawwalFirebaseRuntimeRef.appId,
    firebaseDatabaseUrl: persistedMeta?.firebaseDatabaseUrl || jawwalFirebaseRuntimeRef.databaseUrl,
    firebaseStorageBucket: persistedMeta?.firebaseStorageBucket || jawwalFirebaseRuntimeRef.storageBucket,
    firebaseApiKey: (vaultedSecrets?.firebaseApiKey || jawwalFirebaseRuntimeRef.apiKey || '').trim() || undefined,
    updatedAt: persistedMeta?.updatedAt || new Date().toISOString(),
  };
  externalWalletVault.set(JAWWALPAY_RAIL_ID, hydrated);
  return hydrated;
}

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

async function isCallerAdmin(user: AuthenticatedUser): Promise<boolean> {
  if (user.email.toLowerCase() === ROOT_ADMIN_EMAIL.toLowerCase()) {
    return true;
  }
  try {
    const docUrl = `https://firestore.googleapis.com/v1/projects/${firebaseAppletConfig.projectId}/databases/${firebaseAppletConfig.firestoreDatabaseId}/documents/admins/${encodeURIComponent(user.uid)}`;
    const res = await fetch(docUrl, {
      headers: { Authorization: `Bearer ${user.idToken}` },
    });
    if (!res.ok) return false;
    const docData = (await res.json()) as {
      fields?: { active?: { booleanValue?: boolean } };
    };
    return docData.fields?.active?.booleanValue === true;
  } catch {
    return false;
  }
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
  app.use(express.json({ limit: '1mb' }));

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
  const bootPalpay = hydrateExternalRailFromEnvOrRequest(PALPAY_RAIL_ID);
  if (bootPalpay?.apiKey) {
    setVaultSecret({
      entryId: PALPAY_RAIL_ID,
      category: 'WALLET_RAIL',
      label: 'PalPay Mahfazati v1.0',
      secrets: {
        apiKey: bootPalpay.apiKey,
        ...(bootPalpay.palpayUserToken ? { userToken: bootPalpay.palpayUserToken } : {}),
        ...(bootPalpay.hmacSecret ? { hmacSecret: bootPalpay.hmacSecret } : {}),
      },
    });
  }
  const bootJawwal = hydrateExternalRailFromEnvOrRequest(JAWWALPAY_RAIL_ID);
  if (bootJawwal?.apiKey) {
    setVaultSecret({
      entryId: JAWWALPAY_RAIL_ID,
      category: 'WALLET_RAIL',
      label: 'Jawwal Pay MPAY Gateway',
      secrets: {
        apiKey: bootJawwal.apiKey,
        ...(bootJawwal.hmacSecret ? { hmacSecret: bootJawwal.hmacSecret } : {}),
        ...(bootJawwal.mpayRootsToken ? { rootsToken: bootJawwal.mpayRootsToken } : {}),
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

    if (!isServerPartnerV1 && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase())) {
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
    res.json({
      status: 'OK',
      service: 'RUKN WALLET 2026 Core API',
      environment: RUKN_ENV,
      ledgerEngine: 'DOUBLE_ENTRY_V1',
      latestAppVersion: '2026.1.0',
      minAppVersion: '2026.1.0',
      supportWhatsapp: '0594344675',
      smsGatewayConfigured: Boolean(smsGatewayState.apiKey),
      smsGatewayMode: smsGatewayState.apiKey ? 'LIVE_TWEETSMS' : 'UNCONFIGURED',
      palpayConfigured: Boolean(
        externalWalletVault.get(PALPAY_RAIL_ID)?.apiKey ||
          (process.env.PALPAY_API_KEY || process.env.PALPAY_USER_TOKEN || process.env.EXTERNAL_WALLET_API_KEY || '').trim()
      ),
      jawwalpayConfigured: Boolean(
        (externalWalletVault.get(JAWWALPAY_RAIL_ID)?.apiKey &&
          externalWalletVault.get(JAWWALPAY_RAIL_ID)?.apiEndpoint) ||
          ((process.env.JAWWALPAY_API_URL || '').trim() && (process.env.JAWWALPAY_API_KEY || '').trim())
      ),
      serverTime: new Date().toISOString(),
    });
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
      if (!['ILS', 'USD', 'JOD'].includes(currency)) {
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

  // ---------------------------------------------------------------------------
  // 5B. EXTERNAL WALLETS API BRIDGE (PalPay Mahfazati v1.0 & Jawwal Pay Official API)
  // ---------------------------------------------------------------------------
  app.get('/api/external-wallets/vault-status', requireAuth, (_req, res) => {
    const palpay = externalWalletVault.get(PALPAY_RAIL_ID) || hydrateExternalRailFromEnvOrRequest(PALPAY_RAIL_ID);
    const jawwalpay =
      externalWalletVault.get(JAWWALPAY_RAIL_ID) || hydrateExternalRailFromEnvOrRequest(JAWWALPAY_RAIL_ID);
    const hasPalPayEnvKey = Boolean(
      (process.env.PALPAY_API_KEY || process.env.PALPAY_USER_TOKEN || process.env.EXTERNAL_WALLET_API_KEY || '').trim()
    );
    const hasJawwalEnvConfig = Boolean(
      (process.env.JAWWALPAY_API_URL || '').trim() && (process.env.JAWWALPAY_API_KEY || '').trim()
    );
    const rails: Record<string, unknown> = {};
    if (palpay) {
      rails[PALPAY_RAIL_ID] = {
        hasCredentials: Boolean(palpay.apiKey),
        authMode: palpay.authMode,
        transferMode: palpay.palpayTransferMode || 'PAY_TO_FRIEND',
        updatedAt: palpay.updatedAt,
      };
    }
    if (jawwalpay) {
      rails[JAWWALPAY_RAIL_ID] = {
        hasCredentials: Boolean(jawwalpay.apiKey),
        hasMerchantId: Boolean(jawwalpay.merchantId),
        hasRootsToken: Boolean(jawwalpay.mpayRootsToken),
        mpayWorkflow: jawwalpay.mpayWorkflow || 'INITIATE_CONFIRM',
        authMode: jawwalpay.authMode,
        updatedAt: jawwalpay.updatedAt,
      };
    }
    return res.json({
      supportedProviders: ['PALPAY', 'JAWWALPAY'],
      defaultBaseUrl: PALPAY_DEFAULT_BASE_URL,
      endpoints: PALPAY_V1_ENDPOINTS,
      mpayEndpoints: JAWWALPAY_MPAY_ENDPOINTS,
      mpayCertStatus: inspectMpayCertStatus(),
      jawwalFirebaseRef: {
        projectId: jawwalFirebaseRuntimeRef.projectId,
        appId: jawwalFirebaseRuntimeRef.appId,
        databaseUrl: jawwalFirebaseRuntimeRef.databaseUrl,
        storageBucket: jawwalFirebaseRuntimeRef.storageBucket,
        hasFirebaseApiKey: Boolean(jawwalFirebaseRuntimeRef.apiKey),
        updatedAt: jawwalFirebaseRuntimeRef.updatedAt,
      },
      acceptancePaths: ACCEPTANCE_PAYMENT_PATHS,
      acceptanceConfig: {
        baseUrl: jawwalpay?.apiEndpoint || acceptanceIframeRuntimeRef.baseUrl,
        iframeId: jawwalpay?.acceptanceIframeId || acceptanceIframeRuntimeRef.iframeId,
        integrationId: jawwalpay?.acceptanceIntegrationId || acceptanceIframeRuntimeRef.integrationId,
        iframePathTemplate: ACCEPTANCE_PAYMENT_PATHS.iframePathTemplate,
        configured: Boolean(
          (jawwalpay?.apiEndpoint || acceptanceIframeRuntimeRef.baseUrl) &&
            (jawwalpay?.acceptanceIframeId || acceptanceIframeRuntimeRef.iframeId) &&
            (jawwalpay?.acceptanceIntegrationId || acceptanceIframeRuntimeRef.integrationId) &&
            jawwalpay?.apiKey
        ),
      },
      palpayConfigured: Boolean(palpay?.apiKey),
      jawwalpayConfigured: Boolean(jawwalpay?.apiKey && jawwalpay?.apiEndpoint),
      hasDefaultEnvKey: hasPalPayEnvKey,
      hasJawwalEnvConfig,
      rails,
    });
  });

  app.post('/api/palpay/probe-endpoints', requireAdmin, async (req, res) => {
    try {
      const { baseUrl } = req.body ?? {};
      const vaulted = externalWalletVault.get(PALPAY_RAIL_ID) || hydrateExternalRailFromEnvOrRequest(PALPAY_RAIL_ID);
      const targetBase =
        typeof baseUrl === 'string' && baseUrl.trim()
          ? baseUrl.trim()
          : vaulted?.apiEndpoint || PALPAY_DEFAULT_BASE_URL;
      const results = await probePalPayLiveEndpoints({
        baseUrl: targetBase,
        config: vaulted,
      });
      return res.json({
        ok: true,
        baseUrl: targetBase,
        results,
        checkedAt: new Date().toISOString(),
      });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'تعذر فحص مسارات خادم بال بي (mahfazatim2.palpay.ps)',
      });
    }
  });

  app.post('/api/jawwalpay/mpay-probe', requireAdmin, async (req, res) => {
    try {
      const { baseUrl } = req.body ?? {};
      const vaulted =
        externalWalletVault.get(JAWWALPAY_RAIL_ID) || hydrateExternalRailFromEnvOrRequest(JAWWALPAY_RAIL_ID);
      const targetBase =
        typeof baseUrl === 'string' && baseUrl.trim() ? baseUrl.trim() : vaulted?.apiEndpoint || '';
      if (!targetBase) {
        return res.status(400).json({
          error: 'يرجى إدخال رابط HTTPS المعتمد لبوابة جوال بي MPAY أولاً (لا يُسمح بتخمين عنوان الخادم)',
        });
      }
      const results = await probeJawwalMpayEndpoints({
        baseUrl: targetBase,
        config: vaulted,
      });
      return res.json({
        ok: true,
        gateway: 'MPAY',
        baseUrl: targetBase,
        certStatus: inspectMpayCertStatus(),
        results,
        checkedAt: new Date().toISOString(),
      });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'تعذر فحص مسارات بوابة جوال بي MPAY',
      });
    }
  });

  app.post('/api/jawwalpay/firebase-probe', requireAdmin, async (req, res) => {
    try {
      const { projectId, appId, databaseUrl, storageBucket, firebaseApiKey } = req.body ?? {};
      const nextDbUrl =
        typeof databaseUrl === 'string' && databaseUrl.trim()
          ? databaseUrl.trim()
          : jawwalFirebaseRuntimeRef.databaseUrl;
      const cleanProjectId =
        typeof projectId === 'string' && projectId.trim()
          ? projectId.trim().slice(0, 120)
          : jawwalFirebaseRuntimeRef.projectId;
      const cleanAppId =
        typeof appId === 'string' && appId.trim()
          ? appId.trim().slice(0, 160)
          : jawwalFirebaseRuntimeRef.appId;
      const cleanBucket =
        typeof storageBucket === 'string' && storageBucket.trim()
          ? storageBucket.trim().slice(0, 160)
          : jawwalFirebaseRuntimeRef.storageBucket;
      const nextApiKey =
        typeof firebaseApiKey === 'string' && firebaseApiKey.trim()
          ? firebaseApiKey.trim().slice(0, 256)
          : jawwalFirebaseRuntimeRef.apiKey;

      const probe = await probeJawwalFirebaseEndpoint({
        databaseUrl: nextDbUrl,
        firebaseApiKey: nextApiKey,
      });

      jawwalFirebaseRuntimeRef.projectId = cleanProjectId;
      jawwalFirebaseRuntimeRef.appId = cleanAppId;
      jawwalFirebaseRuntimeRef.databaseUrl = nextDbUrl;
      jawwalFirebaseRuntimeRef.storageBucket = cleanBucket;
      jawwalFirebaseRuntimeRef.apiKey = nextApiKey;
      jawwalFirebaseRuntimeRef.updatedAt = new Date().toISOString();

      const existingVault = externalWalletVault.get(JAWWALPAY_RAIL_ID);
      if (existingVault) {
        externalWalletVault.set(JAWWALPAY_RAIL_ID, {
          ...existingVault,
          firebaseProjectId: cleanProjectId,
          firebaseAppId: cleanAppId,
          firebaseDatabaseUrl: nextDbUrl,
          firebaseStorageBucket: cleanBucket,
          firebaseApiKey: nextApiKey || undefined,
          updatedAt: jawwalFirebaseRuntimeRef.updatedAt,
        });
      }

      return res.json({
        ok: true,
        ref: {
          projectId: jawwalFirebaseRuntimeRef.projectId,
          appId: jawwalFirebaseRuntimeRef.appId,
          databaseUrl: jawwalFirebaseRuntimeRef.databaseUrl,
          storageBucket: jawwalFirebaseRuntimeRef.storageBucket,
          hasFirebaseApiKey: Boolean(jawwalFirebaseRuntimeRef.apiKey),
          updatedAt: jawwalFirebaseRuntimeRef.updatedAt,
        },
        probe,
        checkedAt: jawwalFirebaseRuntimeRef.updatedAt,
      });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'تعذر فحص عنوان Firebase المرجعي لجوال بي',
      });
    }
  });

  app.post('/api/jawwalpay/acceptance-probe', requireAdmin, async (req, res) => {
    try {
      const { baseUrl, iframeId, integrationId, samplePaymentKey } = req.body ?? {};
      const vaulted =
        externalWalletVault.get(JAWWALPAY_RAIL_ID) || hydrateExternalRailFromEnvOrRequest(JAWWALPAY_RAIL_ID);
      const targetBase =
        (typeof baseUrl === 'string' && baseUrl.trim()) ||
        vaulted?.apiEndpoint ||
        acceptanceIframeRuntimeRef.baseUrl;
      if (!targetBase) {
        return res.status(400).json({
          error: 'يرجى إدخال رابط HTTPS الأساسي لبوابة الدفع (Base URL) أولاً',
        });
      }
      const cleanIframeId =
        (typeof iframeId === 'string' && iframeId.trim()) ||
        vaulted?.acceptanceIframeId ||
        acceptanceIframeRuntimeRef.iframeId;
      if (!cleanIframeId) {
        return res.status(400).json({
          error: 'يرجى إدخال معرف الإطار (IframeID) لبناء مسار الدفع الصحيح /api/acceptance/iframes/{IframeID}?payment_token={PaymentKey}',
        });
      }
      const cleanIntegrationId =
        (typeof integrationId === 'string' && integrationId.trim()) ||
        vaulted?.acceptanceIntegrationId ||
        acceptanceIframeRuntimeRef.integrationId;

      const probe = await probeAcceptanceIframeGateway({
        baseUrl: targetBase,
        iframeId: cleanIframeId,
      });

      let exactSampleUrl: string | undefined;
      if (typeof samplePaymentKey === 'string' && samplePaymentKey.trim()) {
        exactSampleUrl = buildAcceptanceIframePaymentUrl({
          baseUrl: targetBase,
          iframeId: cleanIframeId,
          paymentKey: samplePaymentKey.trim(),
        }).toString();
      }

      acceptanceIframeRuntimeRef.baseUrl = assertValidExternalHttpsUrl(targetBase).origin;
      acceptanceIframeRuntimeRef.iframeId = cleanIframeId.slice(0, 64);
      acceptanceIframeRuntimeRef.integrationId = cleanIntegrationId.slice(0, 64);
      acceptanceIframeRuntimeRef.updatedAt = new Date().toISOString();

      const existingVault = externalWalletVault.get(JAWWALPAY_RAIL_ID);
      if (existingVault) {
        externalWalletVault.set(JAWWALPAY_RAIL_ID, {
          ...existingVault,
          acceptanceIframeId: acceptanceIframeRuntimeRef.iframeId,
          acceptanceIntegrationId: acceptanceIframeRuntimeRef.integrationId || undefined,
          updatedAt: acceptanceIframeRuntimeRef.updatedAt,
        });
      }

      return res.json({
        ok: true,
        ...probe,
        exactSampleUrl,
        iframeId: acceptanceIframeRuntimeRef.iframeId,
        integrationId: acceptanceIframeRuntimeRef.integrationId,
        checkedAt: acceptanceIframeRuntimeRef.updatedAt,
      });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'تعذر بناء وفحص مسار الدفع Iframe',
      });
    }
  });

  app.post('/api/jawwalpay/acceptance-session', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const authUser = req.authUser!;
      const rateKey = `acc_iframe:${authUser.uid}`;
      if (!checkRateLimit(rateKey, 15, 10 * 60 * 1000)) {
        return res.status(429).json({ error: 'تم تجاوز حد إنشاء جلسات الدفع المؤقت، يرجى الانتظار' });
      }

      const { amountMinor, currency, iframeId, integrationId, customerPhone, customerName } = req.body ?? {};
      if (!['ILS', 'USD', 'JOD'].includes(currency)) {
        return res.status(400).json({ error: 'العملة المطلوبة غير مدعومة' });
      }
      const validAmountMinor = Math.trunc(Number(amountMinor));
      if (!Number.isSafeInteger(validAmountMinor) || validAmountMinor <= 0) {
        return res.status(400).json({ error: 'مبلغ الدفع غير صالح' });
      }

      const vaulted =
        externalWalletVault.get(JAWWALPAY_RAIL_ID) || hydrateExternalRailFromEnvOrRequest(JAWWALPAY_RAIL_ID);
      const effectiveIframeId =
        (typeof iframeId === 'string' && iframeId.trim()) ||
        vaulted?.acceptanceIframeId ||
        acceptanceIframeRuntimeRef.iframeId;
      const effectiveIntegrationId =
        (typeof integrationId === 'string' && integrationId.trim()) ||
        vaulted?.acceptanceIntegrationId ||
        acceptanceIframeRuntimeRef.integrationId;

      if (!vaulted?.apiEndpoint || !vaulted?.apiKey) {
        const missingFields: string[] = [];
        if (!vaulted?.apiEndpoint) missingFields.push('JAWWALPAY_API_URL (رابط HTTPS الرسمي)');
        if (!vaulted?.apiKey) missingFields.push('JAWWALPAY_API_KEY (مفتاح API الرسمي)');
        return res.status(503).json({
          ok: false,
          errorCode: 'JAWWALPAY_MISSING_CONFIG',
          missingFields,
          error:
            'بوابة الدفع جوال بي غير مهيأة برابط HTTPS ومفتاح API على الخادم بعد. يرجى إدخالهما من مركز التكاملات في لوحة الإدارة أو متغيرات الخادم.',
        });
      }
      if (!effectiveIframeId || !effectiveIntegrationId) {
        const missingFields: string[] = [];
        if (!effectiveIframeId) missingFields.push('IframeID');
        if (!effectiveIntegrationId) missingFields.push('Integration ID');
        return res.status(400).json({
          ok: false,
          errorCode: 'JAWWALPAY_IFRAME_IDS_MISSING',
          missingFields,
          error: 'يلزم إعداد IframeID و Integration ID في لوحة المشرف قبل إنشاء جلسة الدفع',
        });
      }

      const nameParts = String(customerName || authUser.email || 'RUKN User').trim().split(/\s+/);
      const session = await createAcceptancePaymentSession({
        config: vaulted,
        iframeId: effectiveIframeId,
        integrationId: effectiveIntegrationId,
        amountMinor: validAmountMinor,
        currency,
        merchantOrderId: `RKN_${authUser.uid.slice(0, 8)}_${Date.now()}`,
        customerEmail: authUser.email,
        customerPhone: typeof customerPhone === 'string' ? customerPhone : undefined,
        customerFirstName: nameParts[0] || 'RUKN',
        customerLastName: nameParts.slice(1).join(' ') || 'Wallet',
      });

      return res.status(session.ok ? 200 : 400).json(session);
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر إنشاء جلسة الدفع عبر Iframe',
      });
    }
  });

  app.post('/api/jawwalpay/mpay-operation', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const authUser = req.authUser!;
      const { operation, payload, idempotencyKey } = req.body ?? {};
      if (typeof operation !== 'string' || !JAWWALPAY_MPAY_OPERATION_MAP[operation]) {
        return res.status(400).json({ error: 'عملية MPAY المطلوبة غير معروفة أو غير معتمدة' });
      }
      if (JAWWALPAY_MPAY_ADMIN_ONLY_OPS.has(operation) && !(await isCallerAdmin(authUser))) {
        return res.status(403).json({ error: 'هذه العملية في بوابة MPAY مخصصة للمشرفين المعتمدين فقط' });
      }

      const vaulted =
        externalWalletVault.get(JAWWALPAY_RAIL_ID) || hydrateExternalRailFromEnvOrRequest(JAWWALPAY_RAIL_ID);
      if (!vaulted?.apiEndpoint || !vaulted?.apiKey) {
        const missingFields: string[] = [];
        if (!vaulted?.apiEndpoint) missingFields.push('JAWWALPAY_API_URL');
        if (!vaulted?.apiKey) missingFields.push('JAWWALPAY_API_KEY');
        return res.status(503).json({
          ok: false,
          errorCode: 'JAWWALPAY_MISSING_CONFIG',
          missingFields,
          error: 'بوابة جوال بي MPAY غير مهيأة برابط HTTPS معتمد ومفتاح API على الخادم بعد',
        });
      }

      const safePayload =
        payload && typeof payload === 'object' && !Array.isArray(payload)
          ? (payload as Record<string, unknown>)
          : {};

      const opResult = await executeJawwalMpayOperation({
        config: vaulted,
        operationSymbol: operation,
        payload: safePayload,
        idempotencyKey: typeof idempotencyKey === 'string' ? idempotencyKey.slice(0, 128) : undefined,
      });

      return res.status(opResult.ok ? 200 : 400).json(opResult);
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'تعذر تنفيذ عملية MPAY عبر الخادم',
      });
    }
  });

  app.post('/api/external-wallets/configure', requireAdmin, async (req, res) => {
    try {
      const {
        railId,
        apiEndpoint,
        verifyEndpoint,
        authMode,
        headerName,
        apiKey,
        hmacSecret,
        merchantId,
        palpayUserToken,
        palpaySource,
        palpayHisabiVer,
        palpayDeviceUdid,
        palpayTransferMode,
        mpayRootsToken,
        mpayWorkflow,
        acceptanceIframeId,
        acceptanceIntegrationId,
        firebaseProjectId,
        firebaseAppId,
        firebaseDatabaseUrl,
        firebaseStorageBucket,
        firebaseApiKey,
      } = req.body ?? {};

      if (typeof railId !== 'string' || !SUPPORTED_EXTERNAL_RAIL_IDS.has(railId)) {
        return res.status(400).json({ error: 'الربط الخارجي متاح فقط لمحفظة بال بي (PalPay) وجوال بي (Jawwal Pay)' });
      }

      const isJawwal = railId === JAWWALPAY_RAIL_ID;
      const rawUrl = typeof apiEndpoint === 'string' ? apiEndpoint.trim() : '';
      if (isJawwal && !rawUrl) {
        return res.status(400).json({
          error: 'يرجى إدخال رابط Jawwal Pay MPAY API الرسمي المعتمد (HTTPS) — لا يُسمح بتخمين عنوان الخادم',
        });
      }
      const chosenUrl = rawUrl || PALPAY_DEFAULT_BASE_URL;
      const parsedEndpoint = assertValidExternalHttpsUrl(chosenUrl);
      let parsedVerify = '';
      if (typeof verifyEndpoint === 'string' && verifyEndpoint.trim()) {
        parsedVerify = assertValidExternalHttpsUrl(verifyEndpoint).toString();
      }

      const validAuthMode: ExternalWalletAuthMode =
        !isJawwal && authMode === 'PALPAY_V1'
          ? 'PALPAY_V1'
          : isJawwal && authMode === 'JAWWALPAY_MPAY'
          ? 'JAWWALPAY_MPAY'
          : authMode === 'API_KEY_HEADER' || authMode === 'HMAC_SHA256'
          ? authMode
          : 'BEARER';

      const existing = externalWalletVault.get(railId) || hydrateExternalRailFromEnvOrRequest(railId);
      const effectiveKey = isJawwal
        ? (typeof apiKey === 'string' && apiKey.trim()) ||
          existing?.apiKey ||
          (process.env.JAWWALPAY_API_KEY || '').trim()
        : (typeof apiKey === 'string' && apiKey.trim()) ||
          existing?.apiKey ||
          (process.env.PALPAY_API_KEY || process.env.PALPAY_USER_TOKEN || process.env.EXTERNAL_WALLET_API_KEY || '').trim();

      const effectiveHmac = isJawwal
        ? (typeof hmacSecret === 'string' && hmacSecret.trim()) ||
          existing?.hmacSecret ||
          (process.env.JAWWALPAY_HMAC_SECRET || '').trim()
        : (typeof hmacSecret === 'string' && hmacSecret.trim()) ||
          existing?.hmacSecret ||
          (process.env.PALPAY_HMAC_SECRET || process.env.EXTERNAL_WALLET_HMAC_SECRET || '').trim();

      if (!effectiveKey) {
        return res.status(400).json({
          error: isJawwal
            ? 'يلزم إدخال مفتاح API Key الرسمي الخاص ببوابة جوال بي MPAY لحفظه على الخادم'
            : 'يلزم إدخال مفتاح API Key أو AuthToken الخاص بمحفظة بال بي (PalPay) لحفظه على الخادم',
        });
      }

      const effectiveMerchantId = isJawwal
        ? (typeof merchantId === 'string' && merchantId.trim()) ||
          existing?.merchantId ||
          (process.env.JAWWALPAY_MERCHANT_ID || '').trim()
        : undefined;

      const effectiveMpayRootsToken = isJawwal
        ? (typeof mpayRootsToken === 'string' && mpayRootsToken.trim()) ||
          existing?.mpayRootsToken ||
          (process.env.JAWWALPAY_MPAY_ROOTS_TOKEN || '').trim() ||
          undefined
        : undefined;

      const validMpayWorkflow: JawwalMpayWorkflow =
        mpayWorkflow === 'CREATE_CONFIRM'
          ? 'CREATE_CONFIRM'
          : mpayWorkflow === 'ACCEPTANCE_IFRAME'
          ? 'ACCEPTANCE_IFRAME'
          : 'INITIATE_CONFIRM';

      const effectiveAcceptanceIframeId = isJawwal
        ? (typeof acceptanceIframeId === 'string' && acceptanceIframeId.trim()) ||
          existing?.acceptanceIframeId ||
          acceptanceIframeRuntimeRef.iframeId ||
          undefined
        : undefined;
      const effectiveAcceptanceIntegrationId = isJawwal
        ? (typeof acceptanceIntegrationId === 'string' && acceptanceIntegrationId.trim()) ||
          existing?.acceptanceIntegrationId ||
          acceptanceIframeRuntimeRef.integrationId ||
          undefined
        : undefined;

      const effectiveUserToken = !isJawwal
        ? (typeof palpayUserToken === 'string' && palpayUserToken.trim()) ||
          existing?.palpayUserToken ||
          (process.env.PALPAY_USER_TOKEN || '').trim() ||
          effectiveKey
        : undefined;

      const validTransferMode: PalPayTransferWorkflow =
        palpayTransferMode === 'DIRECT_TRANSFER' ? 'DIRECT_TRANSFER' : 'PAY_TO_FRIEND';

      const secretCfg: ExternalWalletSecretConfig = {
        railId,
        apiEndpoint: parsedEndpoint.toString(),
        verifyEndpoint: parsedVerify || undefined,
        authMode: validAuthMode,
        headerName: typeof headerName === 'string' && headerName.trim() ? headerName.trim().slice(0, 60) : undefined,
        apiKey: effectiveKey,
        hmacSecret: effectiveHmac || undefined,
        merchantId: effectiveMerchantId ? effectiveMerchantId.slice(0, 80) : undefined,
        palpayUserToken: effectiveUserToken,
        palpaySource: !isJawwal
          ? typeof palpaySource === 'string' && palpaySource.trim()
            ? palpaySource.trim().slice(0, 40)
            : existing?.palpaySource || 'ANDROID'
          : undefined,
        palpayHisabiVer: !isJawwal
          ? typeof palpayHisabiVer === 'string' && palpayHisabiVer.trim()
            ? palpayHisabiVer.trim().slice(0, 40)
            : existing?.palpayHisabiVer
          : undefined,
        palpayDeviceUdid: !isJawwal
          ? typeof palpayDeviceUdid === 'string' && palpayDeviceUdid.trim()
            ? palpayDeviceUdid.trim().slice(0, 128)
            : existing?.palpayDeviceUdid
          : undefined,
        palpayTransferMode: !isJawwal ? validTransferMode : undefined,
        mpayRootsToken: effectiveMpayRootsToken ? effectiveMpayRootsToken.slice(0, 512) : undefined,
        mpayWorkflow: isJawwal ? validMpayWorkflow : undefined,
        acceptanceIframeId: effectiveAcceptanceIframeId ? effectiveAcceptanceIframeId.slice(0, 64) : undefined,
        acceptanceIntegrationId: effectiveAcceptanceIntegrationId
          ? effectiveAcceptanceIntegrationId.slice(0, 64)
          : undefined,
        firebaseProjectId: isJawwal
          ? (typeof firebaseProjectId === 'string' && firebaseProjectId.trim()
              ? firebaseProjectId.trim().slice(0, 120)
              : jawwalFirebaseRuntimeRef.projectId)
          : undefined,
        firebaseAppId: isJawwal
          ? (typeof firebaseAppId === 'string' && firebaseAppId.trim()
              ? firebaseAppId.trim().slice(0, 160)
              : jawwalFirebaseRuntimeRef.appId)
          : undefined,
        firebaseDatabaseUrl: isJawwal
          ? (typeof firebaseDatabaseUrl === 'string' && firebaseDatabaseUrl.trim()
              ? firebaseDatabaseUrl.trim().slice(0, 240)
              : jawwalFirebaseRuntimeRef.databaseUrl)
          : undefined,
        firebaseStorageBucket: isJawwal
          ? (typeof firebaseStorageBucket === 'string' && firebaseStorageBucket.trim()
              ? firebaseStorageBucket.trim().slice(0, 160)
              : jawwalFirebaseRuntimeRef.storageBucket)
          : undefined,
        firebaseApiKey: isJawwal
          ? (typeof firebaseApiKey === 'string' && firebaseApiKey.trim()
              ? firebaseApiKey.trim().slice(0, 256)
              : jawwalFirebaseRuntimeRef.apiKey || undefined)
          : undefined,
        updatedAt: new Date().toISOString(),
      };
      if (isJawwal) {
        if (secretCfg.acceptanceIframeId) acceptanceIframeRuntimeRef.iframeId = secretCfg.acceptanceIframeId;
        if (secretCfg.acceptanceIntegrationId) {
          acceptanceIframeRuntimeRef.integrationId = secretCfg.acceptanceIntegrationId;
        }
        acceptanceIframeRuntimeRef.baseUrl = parsedEndpoint.origin;
        acceptanceIframeRuntimeRef.updatedAt = secretCfg.updatedAt;
        if (secretCfg.firebaseProjectId) jawwalFirebaseRuntimeRef.projectId = secretCfg.firebaseProjectId;
        if (secretCfg.firebaseAppId) jawwalFirebaseRuntimeRef.appId = secretCfg.firebaseAppId;
        if (secretCfg.firebaseDatabaseUrl) jawwalFirebaseRuntimeRef.databaseUrl = secretCfg.firebaseDatabaseUrl;
        if (secretCfg.firebaseStorageBucket) jawwalFirebaseRuntimeRef.storageBucket = secretCfg.firebaseStorageBucket;
        if (secretCfg.firebaseApiKey) jawwalFirebaseRuntimeRef.apiKey = secretCfg.firebaseApiKey;
        jawwalFirebaseRuntimeRef.updatedAt = secretCfg.updatedAt;
      }
      externalWalletVault.set(railId, secretCfg);
      saveRailNonSecretMeta(secretCfg);
      setVaultSecret({
        entryId: railId,
        category: 'WALLET_RAIL',
        label: isJawwal ? 'Jawwal Pay MPAY Gateway' : 'PalPay Mahfazati v1.0',
        secrets: {
          apiKey: secretCfg.apiKey,
          ...(secretCfg.hmacSecret ? { hmacSecret: secretCfg.hmacSecret } : {}),
          ...(secretCfg.palpayUserToken ? { userToken: secretCfg.palpayUserToken } : {}),
          ...(secretCfg.mpayRootsToken ? { rootsToken: secretCfg.mpayRootsToken } : {}),
          ...(secretCfg.firebaseApiKey ? { firebaseApiKey: secretCfg.firebaseApiKey } : {}),
        },
      });

      const probe = await probeExternalWalletApi(secretCfg);
      return res.json({
        ok: true,
        railId,
        hasCredentials: true,
        connectionStatus: probe.connected ? 'CONNECTED' : 'ERROR',
        httpStatus: probe.httpStatus,
        latencyMs: probe.latencyMs,
        error: probe.error || '',
        checkedAt: secretCfg.updatedAt,
      });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'تعذر ضبط واختبار بوابة المحفظة الخارجية عبر API',
      });
    }
  });

  const externalBeneficiaryBindings = new Map<
    string,
    {
      uid: string;
      railId: string;
      normalizedIdentifier: string;
      bankNumber: string;
      destinationCode: string;
      useSwitch: boolean;
      expiresAtMs: number;
    }
  >();

  app.post('/api/external-wallets/verify-recipient', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const authUser = req.authUser!;
      const rateKey = `ext_verify:${authUser.uid}`;
      if (!checkRateLimit(rateKey, 30, 10 * 60 * 1000)) {
        return res.status(429).json({ ok: false, error: 'تم تجاوز حد طلبات التحقق المؤقت، يرجى الانتظار قليلاً' });
      }
      const {
        railId,
        apiEndpoint,
        verifyEndpoint,
        authMode,
        headerName,
        recipientIdentifier,
        currency,
        bankNumber,
        destinationCode,
        useSwitch,
      } = req.body ?? {};
      if (typeof railId !== 'string' || !SUPPORTED_EXTERNAL_RAIL_IDS.has(railId)) {
        return res.status(400).json({ error: 'الربط الخارجي متاح فقط لمحفظة بال بي وجوال بي عبر API' });
      }
      if (typeof recipientIdentifier !== 'string' || recipientIdentifier.trim().length < 3) {
        return res.status(400).json({ error: 'يرجى مراجعة رقم الهاتف' });
      }
      const isJawwal = railId === JAWWALPAY_RAIL_ID;
      const vaulted = externalWalletVault.get(railId) || hydrateExternalRailFromEnvOrRequest(railId);
      const effectiveEndpoint =
        vaulted?.apiEndpoint ||
        (typeof apiEndpoint === 'string' && apiEndpoint.trim()
          ? apiEndpoint.trim()
          : isJawwal
          ? ''
          : PALPAY_DEFAULT_BASE_URL);
      if (!effectiveEndpoint || !vaulted?.apiKey) {
        const missingFields: string[] = isJawwal
          ? [
              ...(!effectiveEndpoint ? ['JAWWALPAY_API_URL (رابط HTTPS الرسمي لبوابة MPAY)'] : []),
              ...(!vaulted?.apiKey ? ['JAWWALPAY_API_KEY (مفتاح API الرسمي)'] : []),
            ]
          : ['PALPAY_API_KEY / AuthToken (أو X-PALPAY-UserToken)'];
        return res.status(503).json({
          ok: false,
          verified: false,
          errorCode: isJawwal ? 'JAWWALPAY_MISSING_CONFIG' : 'PALPAY_MISSING_CREDENTIALS',
          missingFields,
          error: isJawwal
            ? 'بوابة محفظة جوال بي (Jawwal Pay API) غير مهيأة برابط رسمي ومفتاح API على الخادم بعد. الملفات المتوفرة تحتوي على إحداثيات Firebase وقوالب MPAY فقط دون رابط أو مفتاح API حي؛ يلزم إدخالهما في مركز التكاملات بلوحة الإدارة.'
            : 'بوابة محفظة بال بي (PalPay API) غير مهيأة بمفتاح AuthToken / API Key على الخادم بعد. الملفات المتوفرة تحتوي على رابط mahfazatim2.palpay.ps والمسارات فقط دون مفتاح AuthToken؛ يلزم إدخاله في مركز التكاملات أو تكامل PalPay بلوحة الإدارة.',
        });
      }

      const configToUse: ExternalWalletSecretConfig = {
        ...vaulted,
        railId,
        apiEndpoint: assertValidExternalHttpsUrl(effectiveEndpoint).toString(),
        verifyEndpoint:
          vaulted.verifyEndpoint ||
          (typeof verifyEndpoint === 'string' && verifyEndpoint.trim()
            ? assertValidExternalHttpsUrl(verifyEndpoint).toString()
            : undefined),
        authMode:
          vaulted.authMode ||
          (!isJawwal && authMode === 'PALPAY_V1'
            ? 'PALPAY_V1'
            : isJawwal && authMode === 'JAWWALPAY_MPAY'
            ? 'JAWWALPAY_MPAY'
            : authMode === 'API_KEY_HEADER' || authMode === 'HMAC_SHA256'
            ? authMode
            : 'BEARER'),
        headerName: vaulted.headerName || (typeof headerName === 'string' ? headerName : undefined),
      };

      const cleanBank = typeof bankNumber === 'string' && bankNumber.trim() ? bankNumber.trim().slice(0, 16) : '89';
      const cleanDest = typeof destinationCode === 'string' ? destinationCode.trim().slice(0, 64) : '';
      const cleanSwitch = typeof useSwitch === 'boolean' ? useSwitch : true;

      const check = await verifyExternalRecipientViaApi({
        config: configToUse,
        recipientIdentifier: recipientIdentifier.trim(),
        currency: ['ILS', 'USD', 'JOD'].includes(currency) ? currency : 'ILS',
        bankNumber: cleanBank,
        destinationCode: cleanDest,
        useSwitch: cleanSwitch,
      });

      if (!check.verified) {
        return res.status(400).json({
          ok: false,
          verified: false,
          nameAvailable: false,
          errorCategory: check.errorCategory || 'VERIFICATION_FAILED',
          httpStatus: check.httpStatus,
          latencyMs: check.latencyMs,
          error: check.error || 'تعذر التحقق من الحساب',
        });
      }

      let verificationToken = '';
      if (!isJawwal) {
        const now = Date.now();
        for (const [k, v] of externalBeneficiaryBindings.entries()) {
          if (v.expiresAtMs <= now) externalBeneficiaryBindings.delete(k);
        }
        const normalizedId = /^PPY-/i.test(recipientIdentifier.trim())
          ? recipientIdentifier.trim()
          : validatePalPayMobileNumber(recipientIdentifier).normalized || recipientIdentifier.trim();
        verificationToken = `ext_bvt_${crypto.randomBytes(16).toString('hex')}`;
        externalBeneficiaryBindings.set(verificationToken, {
          uid: authUser.uid,
          railId,
          normalizedIdentifier: normalizedId,
          bankNumber: cleanBank,
          destinationCode: cleanDest,
          useSwitch: cleanSwitch,
          expiresAtMs: now + 15 * 60 * 1000,
        });
      }

      return res.json({
        ok: true,
        ...check,
        verificationToken,
      });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'فشل التحقق عبر API المحفظة الشريكة',
      });
    }
  });

  app.post('/api/external-wallets/dispatch', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const authUser = req.authUser!;
      const {
        railId,
        apiEndpoint,
        authMode,
        headerName,
        referenceNumber,
        idempotencyKey,
        senderAccountNumber,
        senderName,
        recipientIdentifier,
        amountMinor,
        currency,
        note,
        verificationToken,
        bankNumber,
        destinationCode,
        useSwitch,
      } = req.body ?? {};

      if (typeof railId !== 'string' || !SUPPORTED_EXTERNAL_RAIL_IDS.has(railId)) {
        return res.status(400).json({
          accepted: false,
          httpStatus: 0,
          latencyMs: 0,
          externalTxId: '',
          error: 'الربط الخارجي متاح فقط لمحفظة بال بي وجوال بي عبر API',
        });
      }

      if (
        typeof referenceNumber !== 'string' ||
        typeof recipientIdentifier !== 'string' ||
        !['ILS', 'USD', 'JOD'].includes(currency)
      ) {
        return res.status(400).json({ error: 'بيانات طلب التحويل الخارجي غير مكتملة' });
      }

      const rateKey = `ext_tx:${authUser.uid}`;
      if (!checkRateLimit(rateKey, 20, 10 * 60 * 1000)) {
        return res.status(429).json({ error: 'تم تجاوز حد التحويلات الخارجية المؤقت، يرجى الانتظار' });
      }

      const isJawwal = railId === JAWWALPAY_RAIL_ID;
      let dispatchRecipient = recipientIdentifier.trim();
      let dispatchBank = typeof bankNumber === 'string' && bankNumber.trim() ? bankNumber.trim().slice(0, 16) : '89';
      let dispatchDest = typeof destinationCode === 'string' ? destinationCode.trim().slice(0, 64) : '';
      let dispatchSwitch = typeof useSwitch === 'boolean' ? useSwitch : true;

      if (!isJawwal) {
        if (typeof verificationToken !== 'string' || !verificationToken.trim()) {
          return res.status(400).json({
            accepted: false,
            httpStatus: 400,
            latencyMs: 0,
            externalTxId: '',
            error: 'يجب التحقق من حساب المستفيد في PalPay وتأكيده قبل تنفيذ الحوالة',
          });
        }
        const binding = externalBeneficiaryBindings.get(verificationToken.trim());
        if (!binding || binding.expiresAtMs <= Date.now()) {
          return res.status(400).json({
            accepted: false,
            httpStatus: 400,
            latencyMs: 0,
            externalTxId: '',
            error: 'انتهت صلاحية التحقق من المستفيد، يرجى إعادة التحقق من الحساب',
          });
        }
        const normTarget = /^PPY-/i.test(dispatchRecipient)
          ? dispatchRecipient
          : validatePalPayMobileNumber(dispatchRecipient).normalized || dispatchRecipient;
        if (binding.uid !== authUser.uid || binding.railId !== railId || binding.normalizedIdentifier !== normTarget) {
          return res.status(400).json({
            accepted: false,
            httpStatus: 400,
            latencyMs: 0,
            externalTxId: '',
            error: 'تم تعديل رقم المستفيد بعد التحقق؛ يرجى إعادة التحقق من الحساب',
          });
        }
        dispatchRecipient = binding.normalizedIdentifier;
        dispatchBank = binding.bankNumber;
        dispatchDest = binding.destinationCode;
        dispatchSwitch = binding.useSwitch;
      }

      const vaulted = externalWalletVault.get(railId) || hydrateExternalRailFromEnvOrRequest(railId);
      const effectiveEndpoint = vaulted?.apiEndpoint || (typeof apiEndpoint === 'string' ? apiEndpoint.trim() : '');
      if (!effectiveEndpoint || !vaulted?.apiKey) {
        const missingFields: string[] = isJawwal
          ? [
              ...(!effectiveEndpoint ? ['JAWWALPAY_API_URL (رابط HTTPS الرسمي لبوابة MPAY)'] : []),
              ...(!vaulted?.apiKey ? ['JAWWALPAY_API_KEY (مفتاح API الرسمي)'] : []),
            ]
          : ['PALPAY_API_KEY / AuthToken (أو X-PALPAY-UserToken)'];
        return res.status(503).json({
          accepted: false,
          httpStatus: 503,
          latencyMs: 0,
          externalTxId: '',
          errorCode: isJawwal ? 'JAWWALPAY_MISSING_CONFIG' : 'PALPAY_MISSING_CREDENTIALS',
          missingFields,
          error: isJawwal
            ? 'بوابة محفظة جوال بي (Jawwal Pay API) غير مربوطة بمفتاح API ورابط HTTPS معتمد على الخادم بعد. يرجى إدخالهما في مركز التكاملات بلوحة الإدارة.'
            : 'بوابة محفظة بال بي (PalPay API) غير مربوطة بمفتاح AuthToken / API Key على الخادم بعد. يرجى إدخال المفتاح في مركز التكاملات أو تكامل PalPay بلوحة الإدارة.',
        });
      }

      const validAmountMinor = Math.trunc(Number(amountMinor));
      if (!Number.isSafeInteger(validAmountMinor) || validAmountMinor <= 0) {
        return res.status(400).json({ error: 'مبلغ التحويل غير صالح' });
      }

      const configToUse: ExternalWalletSecretConfig = {
        ...vaulted,
        railId,
        apiEndpoint: assertValidExternalHttpsUrl(effectiveEndpoint).toString(),
        verifyEndpoint: vaulted.verifyEndpoint,
        authMode:
          vaulted.authMode ||
          (!isJawwal && authMode === 'PALPAY_V1'
            ? 'PALPAY_V1'
            : isJawwal && authMode === 'JAWWALPAY_MPAY'
            ? 'JAWWALPAY_MPAY'
            : authMode === 'API_KEY_HEADER' || authMode === 'HMAC_SHA256'
            ? authMode
            : 'BEARER'),
        headerName: vaulted.headerName || (typeof headerName === 'string' ? headerName : undefined),
      };

      const dispatchRes = await dispatchExternalWalletTransfer({
        config: configToUse,
        referenceNumber: referenceNumber.trim().slice(0, 40),
        idempotencyKey: String(idempotencyKey || referenceNumber).slice(0, 128),
        senderAccountNumber: String(senderAccountNumber || '').slice(0, 32),
        senderName: String(senderName || '').slice(0, 140),
        recipientIdentifier: dispatchRecipient.slice(0, 140),
        amountMinor: validAmountMinor,
        amountFormatted: formatMinorUnits(validAmountMinor, currency as Currency, false),
        currency,
        note: typeof note === 'string' ? note.slice(0, 240) : '',
        bankNumber: dispatchBank,
        destinationCode: dispatchDest,
        useSwitch: dispatchSwitch,
      });

      return res.json(dispatchRes);
    } catch (err) {
      return res.status(400).json({
        accepted: false,
        httpStatus: 0,
        latencyMs: 0,
        externalTxId: '',
        error: err instanceof Error ? err.message : 'تعذر تنفيذ التحويل المباشر عبر API',
      });
    }
  });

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
    const mpayCertInfo = inspectMpayCertStatus();
    const pubPem = (process.env.JAWWALPAY_MPAY_PUBLIC_CERT_PEM || '').trim();
    const ncepPem = (process.env.JAWWALPAY_MPAY_NCEP_CERT_PEM || '').trim();
    reports.push(
      pubPem
        ? inspectCertificatePemExpiry('mpay_public_cer', 'Jawwal Pay MPAY Public Cert (mpaypublic.cer)', pubPem)
        : {
            id: 'mpay_public_cer',
            label: 'Jawwal Pay MPAY Public Cert (mpaypublic.cer)',
            present: mpayCertInfo.mpayPublicCertConfigured,
            daysRemaining: null,
            status: mpayCertInfo.mpayPublicCertConfigured ? 'VALID' : 'MISSING',
          }
    );
    reports.push(
      ncepPem
        ? inspectCertificatePemExpiry('mpay_ncep_cer', 'Jawwal Pay MPAY NCEP Cert (mpayNCEP.cer)', ncepPem)
        : {
            id: 'mpay_ncep_cer',
            label: 'Jawwal Pay MPAY NCEP Cert (mpayNCEP.cer)',
            present: mpayCertInfo.mpayNcepCertConfigured,
            daysRemaining: null,
            status: mpayCertInfo.mpayNcepCertConfigured ? 'VALID' : 'MISSING',
          }
    );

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
  // 8. Dedicated PalPay Wallet Integration Module (/api/palpay/*)
  // ---------------------------------------------------------------------------
  function parsePalPayEnv(raw: unknown): PalPayEnvironment {
    return raw === 'PRODUCTION' ? 'PRODUCTION' : 'SANDBOX';
  }

  app.get('/api/palpay/endpoints', requireAuth, (_req, res) => {
    const prodVault =
      externalWalletVault.get(PALPAY_RAIL_ID) || hydrateExternalRailFromEnvOrRequest(PALPAY_RAIL_ID);
    return res.json({
      ok: true,
      sandbox: getPalPayEnvConfig('SANDBOX'),
      production: getPalPayEnvConfig('PRODUCTION'),
      railPalPayLinked: Boolean(prodVault?.apiKey),
      endpoints: getPalPayEndpointCatalog(),
      notice:
        'تنبيه امتثال: مسارات /api/v1.0/palpayaccount/* مستخرجة من تحليل APK أندرويد ويجب اعتمادها وتوثيقها رسمياً من PalPay قبل التشغيل الإنتاجي الحي.',
    });
  });

  app.post('/api/palpay/configure', requireAdmin, (req: AuthenticatedRequest, res) => {
    try {
      const {
        environment,
        enabled,
        simulationMode,
        baseUrl,
        apiVersion,
        authMode,
        sourceHeader,
        hisabiVer,
        deviceUdid,
        timeoutMs,
        maxRetries,
        strictTls,
        apiKey,
        userToken,
        hmacSecret,
      } = req.body ?? {};
      const env = parsePalPayEnv(environment);
      const updated = configurePalPayEnvironment({
        environment: env,
        enabled: Boolean(enabled),
        simulationMode: env === 'SANDBOX' ? Boolean(simulationMode) : false,
        baseUrl: typeof baseUrl === 'string' && baseUrl.trim() ? baseUrl.trim() : PALPAY_DEFAULT_BASE_URL,
        apiVersion: typeof apiVersion === 'string' ? apiVersion : undefined,
        authMode:
          authMode === 'BEARER' || authMode === 'API_KEY_HEADER' || authMode === 'HMAC_SHA256'
            ? authMode
            : 'PALPAY_V1',
        sourceHeader: typeof sourceHeader === 'string' ? sourceHeader : undefined,
        hisabiVer: typeof hisabiVer === 'string' ? hisabiVer : undefined,
        deviceUdid: typeof deviceUdid === 'string' ? deviceUdid : undefined,
        timeoutMs: Number(timeoutMs || 12000),
        maxRetries: maxRetries !== undefined ? Number(maxRetries) : undefined,
        strictTls: typeof strictTls === 'boolean' ? strictTls : undefined,
        apiKey: typeof apiKey === 'string' ? apiKey : undefined,
        userToken: typeof userToken === 'string' ? userToken : undefined,
        hmacSecret: typeof hmacSecret === 'string' ? hmacSecret : undefined,
      });

      // Strict Sandbox/Production isolation: ONLY Production credentials sync into Citizen externalWalletVault (rail_palpay)
      let syncedToCitizenRail = false;
      if (env === 'PRODUCTION') {
        const prodSecrets = getVaultSecretValues('palpay_production');
        const envKey = (process.env.PALPAY_API_KEY || process.env.PALPAY_USER_TOKEN || '').trim();
        const effectiveApiKey = prodSecrets?.apiKey || prodSecrets?.userToken || envKey;
        if (effectiveApiKey) {
          const prevRail = externalWalletVault.get(PALPAY_RAIL_ID) || hydrateExternalRailFromEnvOrRequest(PALPAY_RAIL_ID);
          const syncedCfg: ExternalWalletSecretConfig = {
            ...(prevRail || {}),
            railId: PALPAY_RAIL_ID,
            apiEndpoint: updated.baseUrl,
            authMode: updated.authMode,
            apiKey: effectiveApiKey,
            palpayUserToken: prodSecrets?.userToken || effectiveApiKey,
            hmacSecret: prodSecrets?.hmacSecret || prevRail?.hmacSecret,
            palpaySource: updated.sourceHeader,
            palpayHisabiVer: updated.hisabiVer || prevRail?.palpayHisabiVer,
            palpayDeviceUdid: updated.deviceUdid || prevRail?.palpayDeviceUdid,
            palpayTransferMode: prevRail?.palpayTransferMode || 'PAY_TO_FRIEND',
            updatedAt: updated.updatedAt,
          };
          externalWalletVault.set(PALPAY_RAIL_ID, syncedCfg);
          saveRailNonSecretMeta(syncedCfg);
          setVaultSecret({
            entryId: PALPAY_RAIL_ID,
            category: 'WALLET_RAIL',
            label: 'PalPay Mahfazati v1.0',
            secrets: {
              apiKey: syncedCfg.apiKey,
              ...(syncedCfg.hmacSecret ? { hmacSecret: syncedCfg.hmacSecret } : {}),
              ...(syncedCfg.palpayUserToken ? { userToken: syncedCfg.palpayUserToken } : {}),
            },
          });
          syncedToCitizenRail = true;
        }
      }

      return res.json({ ok: true, config: updated, syncedToCitizenRail });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر حفظ إعدادات تكامل PalPay',
      });
    }
  });

  app.post('/api/palpay/test-connection', requireAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const env = parsePalPayEnv(req.body?.environment);
      const result = await testPalPayConnection(env);
      return res.json(result);
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'فشل اختبار الاتصال مع PalPay',
      });
    }
  });

  app.post('/api/palpay/accounts', requireAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const env = parsePalPayEnv(req.body?.environment);
      const result = await getPalPayAccountsList(env);
      return res.json(result);
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر جلب حسابات PalPay',
      });
    }
  });

  app.post('/api/palpay/verify-beneficiary', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const authUser = req.authUser!;
      const rateKey = `palpay_verify:${authUser.uid}`;
      if (!checkRateLimit(rateKey, 30, 10 * 60 * 1000)) {
        return res.status(429).json({ ok: false, error: 'تم تجاوز حد طلبات التحقق من المستفيد، يرجى الانتظار' });
      }
      const { environment, transferType, identifier, bankNumber, destinationCode, useSwitch, currency } = req.body ?? {};
      if (typeof identifier !== 'string' || identifier.trim().length < 3) {
        return res.status(400).json({ ok: false, error: 'يرجى مراجعة رقم الهاتف' });
      }
      const env = parsePalPayEnv(environment);
      const wf: PalPayTransferWorkflow =
        transferType === 'DIRECT_TRANSFER' ? 'DIRECT_TRANSFER' : 'PAY_TO_FRIEND';
      const cur: Currency = currency === 'USD' || currency === 'JOD' ? currency : 'ILS';
      const result = await verifyPalPayBeneficiary({
        env,
        ownerUid: authUser.uid,
        transferType: wf,
        identifier: identifier.trim(),
        bankNumber: typeof bankNumber === 'string' ? bankNumber.trim().slice(0, 16) : undefined,
        destinationCode: typeof destinationCode === 'string' ? destinationCode.trim().slice(0, 64) : undefined,
        useSwitch: typeof useSwitch === 'boolean' ? useSwitch : undefined,
        currency: cur,
      });
      return res.json(result);
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر التحقق من مستفيد PalPay',
      });
    }
  });

  app.post('/api/palpay/pre-transfer', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const authUser = req.authUser!;
      const rateKey = `palpay_pre:${authUser.uid}`;
      if (!checkRateLimit(rateKey, 25, 10 * 60 * 1000)) {
        return res.status(429).json({ ok: false, error: 'تم تجاوز الحد المؤقت لطلبات PalPay، يرجى الانتظار' });
      }
      const {
        environment,
        transferType,
        senderAccountNumber,
        beneficiaryIdentifier,
        beneficiaryName,
        beneficiaryVerificationToken,
        bankNumber,
        destinationCode,
        useSwitch,
        amountMinor,
        currency,
        description,
        idempotencyKey,
      } = req.body ?? {};
      if (
        typeof senderAccountNumber !== 'string' ||
        senderAccountNumber.trim().length < 3 ||
        typeof beneficiaryIdentifier !== 'string' ||
        beneficiaryIdentifier.trim().length < 3
      ) {
        return res.status(400).json({ ok: false, error: 'بيانات حساب المرسل والمستفيد مطلوبة' });
      }
      const env = parsePalPayEnv(environment);
      const wf: PalPayTransferWorkflow =
        transferType === 'DIRECT_TRANSFER' ? 'DIRECT_TRANSFER' : 'PAY_TO_FRIEND';
      const cur: Currency = currency === 'USD' || currency === 'JOD' ? currency : 'ILS';

      const result = await createPalPayPreTransfer({
        env,
        ownerUid: authUser.uid,
        transferType: wf,
        senderAccountNumber: senderAccountNumber.trim().slice(0, 64),
        beneficiaryIdentifier: beneficiaryIdentifier.trim().slice(0, 120),
        beneficiaryName:
          typeof beneficiaryName === 'string' ? beneficiaryName.trim().slice(0, 140) : '',
        beneficiaryVerificationToken:
          typeof beneficiaryVerificationToken === 'string' ? beneficiaryVerificationToken.trim() : undefined,
        bankNumber: typeof bankNumber === 'string' ? bankNumber.trim().slice(0, 16) : undefined,
        destinationCode: typeof destinationCode === 'string' ? destinationCode.trim().slice(0, 64) : undefined,
        useSwitch: typeof useSwitch === 'boolean' ? useSwitch : undefined,
        amountMinor: Math.trunc(Number(amountMinor)),
        currency: cur,
        description: typeof description === 'string' ? sanitizePlainText(description, 240) : '',
        idempotencyKey: typeof idempotencyKey === 'string' ? idempotencyKey.trim().slice(0, 128) : undefined,
      });
      return res.json(result);
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر إنشاء طلب التحويل المبدئي عبر PalPay',
      });
    }
  });

  app.post('/api/palpay/confirm-transfer', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const authUser = req.authUser!;
      const rateKey = `palpay_cfm:${authUser.uid}`;
      if (!checkRateLimit(rateKey, 20, 10 * 60 * 1000)) {
        return res.status(429).json({ ok: false, error: 'تم تجاوز الحد المؤقت لتأكيد التحويلات، يرجى الانتظار' });
      }
      const {
        environment,
        requestId,
        idempotencyKey,
        transferType,
        operationRef,
        providerRequestToken,
        senderAccountNumber,
        beneficiaryIdentifier,
        beneficiaryName,
        amountMinor,
        feeMinor,
        currency,
        description,
      } = req.body ?? {};
      if (
        typeof requestId !== 'string' ||
        typeof idempotencyKey !== 'string' ||
        typeof operationRef !== 'string' ||
        typeof providerRequestToken !== 'string'
      ) {
        return res.status(400).json({
          ok: false,
          error: 'يلزم إنشاء طلب مبدئي (preTransfer) والحصول على رمز العملية قبل التأكيد النهائي',
        });
      }
      const env = parsePalPayEnv(environment);
      const wf: PalPayTransferWorkflow =
        transferType === 'DIRECT_TRANSFER' ? 'DIRECT_TRANSFER' : 'PAY_TO_FRIEND';
      const cur: Currency = currency === 'USD' || currency === 'JOD' ? currency : 'ILS';

      const result = await confirmPalPayTransfer({
        env,
        ownerUid: authUser.uid,
        requestId: requestId.trim(),
        idempotencyKey: idempotencyKey.trim(),
        transferType: wf,
        operationRef: operationRef.trim(),
        providerRequestToken: providerRequestToken.trim(),
        senderAccountNumber: String(senderAccountNumber || '').trim().slice(0, 64),
        beneficiaryIdentifier: String(beneficiaryIdentifier || '').trim().slice(0, 120),
        beneficiaryName: String(beneficiaryName || '').trim().slice(0, 140),
        amountMinor: Math.trunc(Number(amountMinor)),
        feeMinor: Math.max(0, Math.trunc(Number(feeMinor || 0))),
        currency: cur,
        description: typeof description === 'string' ? sanitizePlainText(description, 240) : '',
      });
      return res.json(result);
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر تأكيد الحوالة لدى PalPay',
      });
    }
  });

  app.post('/api/palpay/check-status', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const { environment, palpayReference, currentStatus } = req.body ?? {};
      const env = parsePalPayEnv(environment);
      const validStatus: PalPayTxStatus = [
        'Pending',
        'Processing',
        'Successful',
        'Failed',
        'Reversed',
        'Unknown',
      ].includes(currentStatus)
        ? currentStatus
        : 'Unknown';

      const historyRes = await fetchPalPayHistoryOrStatement({ env, kind: 'HISTORY' });
      const match = historyRes.records.find((r) => r.reference === String(palpayReference || '').trim());
      const resolvedStatus: PalPayTxStatus = match ? match.status : validStatus;
      const retryGate = canRetryPalPayTransfer(resolvedStatus);

      return res.json({
        ok: true,
        environment: env,
        palpayReference: String(palpayReference || ''),
        resolvedStatus,
        foundInProviderHistory: Boolean(match),
        retryAllowed: retryGate.allowed,
        retryReason: retryGate.reason,
        sanitizedLog: historyRes.sanitizedLog,
      });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر التحقق من حالة المعاملة لدى PalPay',
      });
    }
  });

  app.post('/api/palpay/history', requireAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const env = parsePalPayEnv(req.body?.environment);
      const kind = req.body?.kind === 'MINISTATEMENT' ? 'MINISTATEMENT' : 'HISTORY';
      const accountNumber =
        typeof req.body?.accountNumber === 'string' ? req.body.accountNumber.trim().slice(0, 64) : undefined;
      const result = await fetchPalPayHistoryOrStatement({ env, kind, accountNumber });
      return res.json(result);
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر جلب سجل PalPay',
      });
    }
  });

  app.post('/api/palpay/reconcile', requireAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const env = parsePalPayEnv(req.body?.environment);
      const txs = Array.isArray(req.body?.transactions) ? req.body.transactions : [];
      const historyRes = await fetchPalPayHistoryOrStatement({ env, kind: 'HISTORY' });

      const rows = txs.slice(0, 50).map((t: Record<string, unknown>) => {
        const txId = String(t.txId || '');
        const palpayReference = String(t.palpayReference || '');
        const internalAmountMinor = Math.max(0, Math.trunc(Number(t.amountMinor || 0)));
        const cur: Currency = t.currency === 'USD' || t.currency === 'JOD' ? t.currency : 'ILS';
        const internalStatus: PalPayTxStatus = [
          'Pending',
          'Processing',
          'Successful',
          'Failed',
          'Reversed',
          'Unknown',
        ].includes(String(t.status))
          ? (String(t.status) as PalPayTxStatus)
          : 'Unknown';

        const recon = reconcilePalPayTransaction({
          txId,
          palpayReference,
          internalAmountMinor,
          internalStatus,
          currency: cur,
          providerRecords: historyRes.records,
        });
        return {
          txId,
          palpayReference,
          environment: env,
          internalAmountMinor,
          currency: cur,
          internalStatus,
          ...recon,
        };
      });

      return res.json({
        ok: true,
        environment: env,
        source: historyRes.source,
        checkedCount: rows.length,
        rows,
        sanitizedLog: historyRes.sanitizedLog,
      });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر تنفيذ التسوية المالية مع PalPay',
      });
    }
  });

  // ---------------------------------------------------------------------------
  // 8. Unified Provider Readiness Guard & AL RUKN WALLET Partner API (/api/v1)
  // ---------------------------------------------------------------------------
  const partnerApiEngine = createRuknPartnerApiEngine();
  app.use('/api/v1', partnerApiEngine.createPartnerPublicRouter());
  app.use('/api/partner-api', partnerApiEngine.createAdminManagementRouter(requireAdmin));

  app.get('/api/external-wallets/readiness', requireAuth, (_req, res) => {
    const palpayVault = externalWalletVault.get(PALPAY_RAIL_ID) || hydrateExternalRailFromEnvOrRequest(PALPAY_RAIL_ID);
    const jawwalVault = externalWalletVault.get(JAWWALPAY_RAIL_ID) || hydrateExternalRailFromEnvOrRequest(JAWWALPAY_RAIL_ID);

    const palpay = validateProviderConfig('PALPAY', {
      enabled: Boolean(palpayVault?.apiEndpoint || palpayVault?.apiKey),
      baseUrl: palpayVault?.apiEndpoint || '',
      apiKey: palpayVault?.apiKey || '',
      userToken: palpayVault?.palpayUserToken || palpayVault?.apiKey || '',
    });
    const jawwalpay = validateProviderConfig('JAWWALPAY', {
      enabled: Boolean(jawwalVault?.apiEndpoint || jawwalVault?.apiKey),
      baseUrl: jawwalVault?.apiEndpoint || '',
      apiKey: jawwalVault?.apiKey || '',
      merchantId: jawwalVault?.merchantId || '',
      mpayRootsToken: jawwalVault?.mpayRootsToken || '',
    });
    const ruknApi = {
      provider: 'RUKN_WALLET',
      ready: true,
      state: 'READY',
      missingFields: [] as string[],
      reasonAr: 'واجهة شركاء AL RUKN WALLET API (/api/v1/*) مفعلة وجاهزة',
    };
    return res.json({
      ok: true,
      providers: {
        PALPAY: palpay,
        JAWWALPAY: jawwalpay,
        RUKN_WALLET: ruknApi,
      },
      checkedAtIso: new Date().toISOString(),
    });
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
    console.log(`RUKN WALLET 2026 server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start RUKN server:', err);
  process.exit(1);
});
