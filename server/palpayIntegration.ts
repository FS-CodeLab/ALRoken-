import crypto from 'node:crypto';
import {
  assertValidExternalHttpsUrl,
  buildExternalAuthHeaders,
  classifyPalPayVerificationError,
  type ExternalWalletSecretConfig,
  extractPalPayBeneficiaryDetails,
  PALPAY_APK_DISCOVERED_ENDPOINTS,
  PALPAY_DEFAULT_BASE_URL,
  PALPAY_V1_ENDPOINTS,
  type PalPayTransferWorkflow,
  type PalPayVerificationErrorCategory,
  probePalPayLiveEndpoints,
  resolvePalPayEndpointUrl,
  validatePalPayMobileNumber,
} from './externalWalletBridge.ts';
import { getVaultSecretValues, setVaultSecret } from './securityEngine.ts';

export { validatePalPayMobileNumber, extractPalPayBeneficiaryDetails };
export type { PalPayVerificationErrorCategory };

export type PalPayEnvironment = 'SANDBOX' | 'PRODUCTION';
export type PalPayOperationSource = 'SANDBOX_SIMULATION' | 'SANDBOX_API' | 'PRODUCTION_API';
export type PalPayTxStatus =
  | 'Pending'
  | 'Processing'
  | 'Successful'
  | 'Failed'
  | 'Reversed'
  | 'Unknown';

export interface PalPayEnvConfig {
  environment: PalPayEnvironment;
  enabled: boolean;
  simulationMode: boolean;
  baseUrl: string;
  apiVersion: string;
  authMode: 'PALPAY_V1' | 'BEARER' | 'API_KEY_HEADER' | 'HMAC_SHA256';
  sourceHeader: string;
  hisabiVer?: string;
  deviceUdid?: string;
  timeoutMs: number;
  maxRetries: number;
  strictTls: boolean;
  updatedAt: string;
}

export interface PalPayPreTransferResult {
  ok: boolean;
  environment: PalPayEnvironment;
  source: PalPayOperationSource;
  transferType: PalPayTransferWorkflow;
  requestId: string;
  operationRef: string;
  providerRequestToken: string;
  senderAccountNumber: string;
  beneficiaryIdentifier: string;
  beneficiaryName: string;
  amountMinor: number;
  feeMinor: number;
  totalAmountMinor: number;
  currency: 'ILS' | 'USD' | 'JOD';
  description: string;
  idempotencyKey: string;
  expiresAtIso: string;
  httpStatus: number;
  latencyMs: number;
  message: string;
  sanitizedLog: PalPaySanitizedLogEntry;
}

export interface PalPayConfirmTransferResult {
  ok: boolean;
  environment: PalPayEnvironment;
  source: PalPayOperationSource;
  txId: string;
  requestId: string;
  palpayReference: string;
  status: PalPayTxStatus;
  responseMessage: string;
  amountMinor: number;
  feeMinor: number;
  totalAmountMinor: number;
  currency: 'ILS' | 'USD' | 'JOD';
  httpStatus: number;
  latencyMs: number;
  executedAtIso: string;
  idempotentReplay?: boolean;
  sanitizedLog: PalPaySanitizedLogEntry;
}

export interface PalPaySanitizedLogEntry {
  endpointPath: string;
  httpMethod: 'POST' | 'GET';
  operationName: string;
  requestSummary: string;
  responseSummary: string;
  httpStatus: number;
  latencyMs: number;
  outcome: 'SUCCESS' | 'FAILED' | 'ERROR';
  source: PalPayOperationSource;
  correlationRef?: string;
}

export interface PalPayAccountSummary {
  accountId: string;
  palpayAccountNo: string;
  accountTitle: string;
  currency: 'ILS' | 'USD' | 'JOD';
  accountType: string;
  status: 'ACTIVE' | 'INACTIVE' | 'SUSPENDED';
  availableDisplay?: string;
}

export interface PalPayHistoryRecord {
  reference: string;
  senderAccount: string;
  beneficiaryAccount: string;
  beneficiaryName: string;
  amountMinor: number;
  feeMinor: number;
  currency: 'ILS' | 'USD' | 'JOD';
  status: PalPayTxStatus;
  timestampIso: string;
  description: string;
}

const SENSITIVE_KEY_PATTERN =
  /(pin|otp|pass|password|secret|apikey|api_key|token|usertoken|authtoken|authorization|hmac|privatekey|cvv)/i;

/**
 * Recursively strips/redacts PIN, OTP, API keys, Auth tokens, and secrets
 * before any payload is returned to frontend or persisted to palpay_api_logs.
 */
export function sanitizePalPayPayload(input: unknown, depth = 0): unknown {
  if (depth > 6) return '[MAX_DEPTH]';
  if (input === null || input === undefined) return input;
  if (typeof input === 'string') {
    if (input.length > 260) return `${input.slice(0, 220)}...[TRUNCATED]`;
    return input;
  }
  if (typeof input === 'number' || typeof input === 'boolean') return input;
  if (Array.isArray(input)) {
    return input.slice(0, 20).map((item) => sanitizePalPayPayload(item, depth + 1));
  }
  if (typeof input === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(input as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        out[key] = '[REDACTED]';
      } else {
        out[key] = sanitizePalPayPayload(val, depth + 1);
      }
    }
    return out;
  }
  return String(input);
}

export function formatSanitizedLogJson(input: unknown, maxLen = 580): string {
  try {
    const text = JSON.stringify(sanitizePalPayPayload(input));
    return text.length > maxLen ? `${text.slice(0, maxLen - 3)}...` : text;
  } catch {
    return '{}';
  }
}

export function normalizePalPayTxStatus(rawStatus: unknown, fallbackOk?: boolean): PalPayTxStatus {
  const s = String(rawStatus ?? '')
    .trim()
    .toUpperCase();
  if (
    s === 'SUCCESS' ||
    s === 'SUCCESSFUL' ||
    s === 'SUCCEEDED' ||
    s === 'COMPLETED' ||
    s === 'SETTLED' ||
    s === 'OK' ||
    s === '00' ||
    s === '0'
  ) {
    return 'Successful';
  }
  if (s === 'PROCESSING' || s === 'IN_PROGRESS' || s === 'DISPATCHING') {
    return 'Processing';
  }
  if (s === 'PENDING' || s === 'WAIT' || s === 'WAITING' || s === 'QUEUED') {
    return 'Pending';
  }
  if (s === 'REVERSED' || s === 'REFUNDED' || s === 'ROLLED_BACK') {
    return 'Reversed';
  }
  if (
    s === 'FAILED' ||
    s === 'FAIL' ||
    s === 'REJECTED' ||
    s === 'ERROR' ||
    s === 'DECLINED' ||
    s === 'CANCELLED'
  ) {
    return 'Failed';
  }
  if (s === 'UNKNOWN' || s === 'TIMEOUT') {
    return 'Unknown';
  }
  if (fallbackOk === true) return 'Successful';
  if (fallbackOk === false) return 'Failed';
  return 'Unknown';
}

export function canRetryPalPayTransfer(status: PalPayTxStatus): {
  allowed: boolean;
  reason: string;
} {
  if (status === 'Successful') {
    return {
      allowed: false,
      reason: 'الحوالة مكتملة بنجاح بالفعل ولا يُسمح بإعادة تنفيذها منعاً للازدواج المالي',
    };
  }
  if (status === 'Processing' || status === 'Pending') {
    return {
      allowed: false,
      reason: 'الحوالة قيد المعالجة/الانتظار لدى المزود؛ يجب الاستعلام عن حالتها النهائية أولاً قبل أي إجراء',
    };
  }
  if (status === 'Reversed') {
    return {
      allowed: false,
      reason: 'الحوالة معكوسة (Reversed)؛ أنشئ طلب تحويل جديداً بدلاً من إعادة الإرسال',
    };
  }
  if (status === 'Unknown') {
    return {
      allowed: false,
      reason: 'حالة الحوالة غير معروفة (Unknown)؛ يلزم التحقق عبر transfersHistory قبل السماح بأي إعادة محاولة',
    };
  }
  return {
    allowed: true,
    reason: 'الحالة Failed مؤكدة ويمكن إنشاء طلب تحويل جديد بمعرف عدم تكرار مستقل',
  };
}

const envConfigStore = new Map<PalPayEnvironment, PalPayEnvConfig>([
  [
    'SANDBOX',
    {
      environment: 'SANDBOX',
      enabled: true,
      simulationMode: true,
      baseUrl: (process.env.PALPAY_SANDBOX_BASE_URL || PALPAY_DEFAULT_BASE_URL).trim(),
      apiVersion: '/api/v1.0',
      authMode: 'PALPAY_V1',
      sourceHeader: process.env.PALPAY_SOURCE || 'ANDROID',
      hisabiVer: process.env.PALPAY_HISABI_VER || '2.0',
      deviceUdid: process.env.PALPAY_DEVICE_UDID || '',
      timeoutMs: 12000,
      maxRetries: 1,
      strictTls: true,
      updatedAt: new Date().toISOString(),
    },
  ],
  [
    'PRODUCTION',
    {
      environment: 'PRODUCTION',
      enabled: false,
      simulationMode: false,
      baseUrl: (process.env.PALPAY_BASE_URL || PALPAY_DEFAULT_BASE_URL).trim(),
      apiVersion: '/api/v1.0',
      authMode: 'PALPAY_V1',
      sourceHeader: process.env.PALPAY_SOURCE || 'ANDROID',
      hisabiVer: process.env.PALPAY_HISABI_VER || '',
      deviceUdid: process.env.PALPAY_DEVICE_UDID || '',
      timeoutMs: 15000,
      maxRetries: 1,
      strictTls: true,
      updatedAt: new Date().toISOString(),
    },
  ],
]);

// Pre-transfer requests and confirmed transactions stored per environment in memory for idempotency & simulation
interface StoredPreRequest {
  requestId: string;
  environment: PalPayEnvironment;
  source: PalPayOperationSource;
  transferType: PalPayTransferWorkflow;
  ownerUid: string;
  senderAccountNumber: string;
  beneficiaryIdentifier: string;
  beneficiaryName: string;
  amountMinor: number;
  feeMinor: number;
  totalAmountMinor: number;
  currency: 'ILS' | 'USD' | 'JOD';
  description: string;
  operationRef: string;
  providerRequestToken: string;
  idempotencyKey: string;
  status: 'AWAITING_CONFIRMATION' | 'CONFIRMED' | 'CANCELLED' | 'FAILED';
  createdAtIso: string;
}

const preRequestStore = new Map<string, StoredPreRequest>();
const idempotencyResultStore = new Map<string, PalPayConfirmTransferResult>();
const simulatedHistoryStore: PalPayHistoryRecord[] = [
  {
    reference: 'PPY-SBX-880142',
    senderAccount: 'RKN-WALLET-MAIN',
    beneficiaryAccount: '0599123456',
    beneficiaryName: 'محمد خليل البرغوثي (Sandbox)',
    amountMinor: 15000,
    feeMinor: 100,
    currency: 'ILS',
    status: 'Successful',
    timestampIso: new Date(Date.now() - 86400 * 1000).toISOString(),
    description: 'حوالة اختبارية مسبقة — محاكاة Sandbox',
  },
];

const SANDBOX_DIRECTORY: Record<
  string,
  { name: string; accountNo: string; status: 'ACTIVE' | 'SUSPENDED'; destinationLabel?: string }
> = {
  '0599123456': {
    name: 'محمد خليل البرغوثي (Sandbox)',
    accountNo: 'PPY-SBX-1001',
    status: 'ACTIVE',
    destinationLabel: 'محفظة PalPay — بنك فلسطين (89)',
  },
  '0568123456': {
    name: 'سارة يوسف العتيبي (Sandbox)',
    accountNo: 'PPY-SBX-1002',
    status: 'ACTIVE',
    destinationLabel: 'محفظة PalPay — بنك فلسطين (89)',
  },
  'PPY-SBX-1001': {
    name: 'محمد خليل البرغوثي (Sandbox)',
    accountNo: 'PPY-SBX-1001',
    status: 'ACTIVE',
    destinationLabel: 'محفظة PalPay المباشرة',
  },
  'PPY-SBX-1002': {
    name: 'سارة يوسف العتيبي (Sandbox)',
    accountNo: 'PPY-SBX-1002',
    status: 'ACTIVE',
    destinationLabel: 'محفظة PalPay المباشرة',
  },
  '0599000999': {
    name: 'حساب اختبار فشل التأكيد (Sandbox)',
    accountNo: 'PPY-SBX-FAIL',
    status: 'ACTIVE',
    destinationLabel: 'محفظة PalPay — اختبار الفشل',
  },
  '0599000777': {
    name: 'حساب اختبار قيد الانتظار (Sandbox)',
    accountNo: 'PPY-SBX-PEND',
    status: 'ACTIVE',
    destinationLabel: 'محفظة PalPay — اختبار التعليق',
  },
  '0599000888': {
    name: '',
    accountNo: 'PPY-SBX-NONAME',
    status: 'ACTIVE',
    destinationLabel: 'PalPay Switch (89)',
  },
};

interface VerifiedBeneficiaryBinding {
  token: string;
  ownerUid: string;
  env: PalPayEnvironment;
  transferType: PalPayTransferWorkflow;
  normalizedIdentifier: string;
  bankNumber: string;
  destinationCode: string;
  useSwitch: boolean;
  verifiedName: string;
  nameAvailable: boolean;
  destinationLabel: string;
  source: PalPayOperationSource;
  expiresAtMs: number;
}

const beneficiaryVerificationStore = new Map<string, VerifiedBeneficiaryBinding>();

export function buildCheckPayToFriendPayload(params: {
  mobileNumber: string;
  bankNumber?: string;
  destinationCode?: string;
  useSwitch?: boolean;
}): {
  bankNumber: string;
  mobileNumber: string;
  useSwitch: boolean;
  destinationCode: string;
} {
  return {
    bankNumber: (params.bankNumber || '89').trim() || '89',
    mobileNumber: params.mobileNumber.trim(),
    useSwitch: params.useSwitch ?? true,
    destinationCode: (params.destinationCode || '').trim(),
  };
}

function issueBeneficiaryVerificationToken(params: {
  ownerUid: string;
  env: PalPayEnvironment;
  transferType: PalPayTransferWorkflow;
  normalizedIdentifier: string;
  bankNumber: string;
  destinationCode: string;
  useSwitch: boolean;
  verifiedName: string;
  nameAvailable: boolean;
  destinationLabel: string;
  source: PalPayOperationSource;
}): string {
  // Prune expired tokens opportunistically
  const now = Date.now();
  for (const [k, v] of beneficiaryVerificationStore.entries()) {
    if (v.expiresAtMs <= now) beneficiaryVerificationStore.delete(k);
  }
  const token = `ppy_bvt_${crypto.randomBytes(16).toString('hex')}`;
  beneficiaryVerificationStore.set(token, {
    ...params,
    token,
    expiresAtMs: now + 15 * 60 * 1000,
  });
  return token;
}

export function verifyBeneficiaryBindingToken(params: {
  token: string;
  ownerUid: string;
  env: PalPayEnvironment;
  beneficiaryIdentifier: string;
  transferType: PalPayTransferWorkflow;
  destinationCode?: string;
}): VerifiedBeneficiaryBinding {
  const entry = beneficiaryVerificationStore.get(params.token.trim());
  if (!entry) {
    throw new Error('رمز التحقق من المستفيد غير صالح أو لم يتم التحقق من الحساب أولاً');
  }
  if (entry.expiresAtMs <= Date.now()) {
    beneficiaryVerificationStore.delete(entry.token);
    throw new Error('انتهت صلاحية التحقق من المستفيد، يرجى إعادة التحقق من الحساب');
  }
  if (entry.ownerUid !== params.ownerUid) {
    throw new Error('رمز التحقق من المستفيد غير مطابق للمستخدم الحالي');
  }
  if (entry.env !== params.env) {
    throw new Error('تم تغيير البيئة بعد التحقق من المستفيد، يرجى إعادة التحقق');
  }
  if (entry.transferType !== params.transferType) {
    throw new Error('تم تغيير نوع التحويل بعد التحقق من المستفيد، يرجى إعادة التحقق');
  }
  const normalizedTarget =
    params.transferType === 'PAY_TO_FRIEND'
      ? validatePalPayMobileNumber(params.beneficiaryIdentifier).normalized || params.beneficiaryIdentifier.trim()
      : params.beneficiaryIdentifier.trim();
  if (entry.normalizedIdentifier !== normalizedTarget) {
    throw new Error('تم تعديل رقم المستفيد بعد التحقق، يرجى إعادة التحقق من الحساب قبل التحويل');
  }
  const cleanDest = (params.destinationCode || '').trim();
  if (cleanDest !== entry.destinationCode) {
    throw new Error('تم تعديل رمز جهة التحويل بعد التحقق، يرجى إعادة التحقق من الحساب');
  }
  return entry;
}

function vaultEntryIdForEnv(env: PalPayEnvironment): string {
  return env === 'SANDBOX' ? 'palpay_sandbox' : 'palpay_production';
}

export function getPalPayEnvConfig(env: PalPayEnvironment): PalPayEnvConfig & { hasCredentials: boolean } {
  const cfg = envConfigStore.get(env)!;
  const secrets = getVaultSecretValues(vaultEntryIdForEnv(env));
  const envFallbackKey =
    env === 'PRODUCTION'
      ? (process.env.PALPAY_API_KEY || process.env.PALPAY_USER_TOKEN || '').trim()
      : (process.env.PALPAY_SANDBOX_API_KEY || '').trim();
  const hasCredentials = Boolean(secrets?.apiKey || secrets?.userToken || envFallbackKey);
  return { ...cfg, hasCredentials };
}

export function configurePalPayEnvironment(params: {
  environment: PalPayEnvironment;
  enabled: boolean;
  simulationMode: boolean;
  baseUrl: string;
  apiVersion?: string;
  authMode?: PalPayEnvConfig['authMode'];
  sourceHeader?: string;
  hisabiVer?: string;
  deviceUdid?: string;
  timeoutMs?: number;
  maxRetries?: number;
  strictTls?: boolean;
  apiKey?: string;
  userToken?: string;
  hmacSecret?: string;
}): PalPayEnvConfig & { hasCredentials: boolean } {
  const parsedUrl = assertValidExternalHttpsUrl(params.baseUrl || PALPAY_DEFAULT_BASE_URL);
  const existing = envConfigStore.get(params.environment)!;

  // Enforce strict isolation: Production cannot accidentally run in simulationMode if live API mode is requested,
  // and Sandbox credentials never overwrite Production vault slot.
  const safeSimulation = params.environment === 'SANDBOX' ? Boolean(params.simulationMode) : false;
  const rawApiVer = (params.apiVersion ?? existing.apiVersion ?? '/api/v1.0').trim();
  const normalizedApiVersion = rawApiVer
    ? (rawApiVer.startsWith('/') ? rawApiVer : `/${rawApiVer}`).replace(/\/+$/, '').slice(0, 30)
    : '/api/v1.0';
  const safeMaxRetries =
    params.maxRetries !== undefined
      ? Math.min(5, Math.max(0, Math.trunc(Number(params.maxRetries))))
      : existing.maxRetries;
  // Production always enforces strict SSL/TLS certificate validation
  const safeStrictTls =
    params.environment === 'PRODUCTION'
      ? true
      : params.strictTls !== undefined
      ? Boolean(params.strictTls)
      : existing.strictTls;

  const updated: PalPayEnvConfig = {
    environment: params.environment,
    enabled: Boolean(params.enabled),
    simulationMode: safeSimulation,
    baseUrl: parsedUrl.toString().replace(/\/+$/, ''),
    apiVersion: normalizedApiVersion,
    authMode: params.authMode || existing.authMode,
    sourceHeader: (params.sourceHeader || existing.sourceHeader || 'ANDROID').trim().slice(0, 40),
    hisabiVer: (params.hisabiVer ?? existing.hisabiVer ?? '').trim().slice(0, 40),
    deviceUdid: (params.deviceUdid ?? existing.deviceUdid ?? '').trim().slice(0, 128),
    timeoutMs: Math.min(60000, Math.max(3000, Math.trunc(Number(params.timeoutMs || existing.timeoutMs)))),
    maxRetries: Number.isFinite(safeMaxRetries) ? safeMaxRetries : 1,
    strictTls: safeStrictTls,
    updatedAt: new Date().toISOString(),
  };
  envConfigStore.set(params.environment, updated);

  const entryId = vaultEntryIdForEnv(params.environment);
  const prevSecrets = getVaultSecretValues(entryId) || {};
  const nextApiKey = (params.apiKey || '').trim() || prevSecrets.apiKey || '';
  const nextUserToken = (params.userToken || '').trim() || prevSecrets.userToken || nextApiKey;
  const nextHmac = (params.hmacSecret || '').trim() || prevSecrets.hmacSecret || '';

  if (nextApiKey || nextUserToken || nextHmac) {
    setVaultSecret({
      entryId,
      category: 'WALLET_RAIL',
      label: `PalPay Mahfazati (${params.environment})`,
      secrets: {
        ...(nextApiKey ? { apiKey: nextApiKey } : {}),
        ...(nextUserToken ? { userToken: nextUserToken } : {}),
        ...(nextHmac ? { hmacSecret: nextHmac } : {}),
      },
    });
  }

  return getPalPayEnvConfig(params.environment);
}

function buildSecretConfigForEnv(env: PalPayEnvironment): ExternalWalletSecretConfig | null {
  const cfg = envConfigStore.get(env)!;
  const secrets = getVaultSecretValues(vaultEntryIdForEnv(env));
  const envKey =
    env === 'PRODUCTION'
      ? (process.env.PALPAY_API_KEY || process.env.PALPAY_USER_TOKEN || '').trim()
      : (process.env.PALPAY_SANDBOX_API_KEY || '').trim();
  const apiKey = secrets?.apiKey || secrets?.userToken || envKey;
  if (!apiKey) return null;

  return {
    railId: env === 'SANDBOX' ? 'rail_palpay_sandbox' : 'rail_palpay',
    apiEndpoint: cfg.baseUrl,
    authMode: cfg.authMode,
    apiKey,
    palpayUserToken: secrets?.userToken || apiKey,
    hmacSecret: secrets?.hmacSecret,
    palpaySource: cfg.sourceHeader,
    palpayHisabiVer: cfg.hisabiVer,
    palpayDeviceUdid: cfg.deviceUdid,
    updatedAt: cfg.updatedAt,
  };
}

function resolveOperationSource(env: PalPayEnvironment, cfg: PalPayEnvConfig): PalPayOperationSource {
  if (env === 'SANDBOX' && cfg.simulationMode) return 'SANDBOX_SIMULATION';
  if (env === 'SANDBOX') return 'SANDBOX_API';
  return 'PRODUCTION_API';
}

async function postPalPayOfficialEndpoint(params: {
  env: PalPayEnvironment;
  endpointPath: string;
  operationName: string;
  body: Record<string, unknown>;
  idempotencyKey?: string;
  correlationRef?: string;
  allowSafeRetry?: boolean;
}): Promise<{
  ok: boolean;
  httpStatus: number;
  latencyMs: number;
  parsed: Record<string, unknown>;
  error?: string;
  source: PalPayOperationSource;
  sanitizedLog: PalPaySanitizedLogEntry;
}> {
  const cfg = envConfigStore.get(params.env)!;
  const secretCfg = buildSecretConfigForEnv(params.env);
  const source: PalPayOperationSource = params.env === 'SANDBOX' ? 'SANDBOX_API' : 'PRODUCTION_API';

  if (!secretCfg) {
    const errMsg = `بيانات الاعتماد الرسمية لبيئة ${params.env} غير مخزنة في خزنة الخادم بعد`;
    return {
      ok: false,
      httpStatus: 0,
      latencyMs: 0,
      parsed: {},
      error: errMsg,
      source,
      sanitizedLog: {
        endpointPath: params.endpointPath,
        httpMethod: 'POST',
        operationName: params.operationName,
        requestSummary: formatSanitizedLogJson(params.body),
        responseSummary: formatSanitizedLogJson({ error: errMsg }),
        httpStatus: 0,
        latencyMs: 0,
        outcome: 'ERROR',
        source,
        correlationRef: params.correlationRef,
      },
    };
  }

  const targetUrl = resolvePalPayEndpointUrl(cfg.baseUrl, params.endpointPath);
  const bodyJson = JSON.stringify(params.body);
  const maxAttempts = params.allowSafeRetry ? 1 + Math.min(3, Math.max(0, cfg.maxRetries)) : 1;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const ts = String(Math.floor(Date.now() / 1000));
    const headers = buildExternalAuthHeaders({
      config: secretCfg,
      bodyJson,
      timestampSec: ts,
      idempotencyKey: params.idempotencyKey,
    });

    const started = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), cfg.timeoutMs);

    try {
      const res = await fetch(targetUrl.toString(), {
        method: 'POST',
        headers,
        body: bodyJson,
        signal: controller.signal,
      });
      clearTimeout(timer);
      const latencyMs = Date.now() - started;
      const raw = await res.text();
      let parsed: Record<string, unknown> = {};
      try {
        const json = JSON.parse(raw);
        if (json && typeof json === 'object') parsed = json as Record<string, unknown>;
      } catch {
        parsed = { rawSnippet: raw.slice(0, 180) };
      }

      if (res.status >= 500 && attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 250 * attempt));
        continue;
      }

      const msg =
        (typeof parsed.message === 'string' && parsed.message) ||
        (typeof parsed.errorDescription === 'string' && parsed.errorDescription) ||
        (typeof parsed.error === 'string' && parsed.error) ||
        '';

      return {
        ok: res.ok,
        httpStatus: res.status,
        latencyMs,
        parsed,
        error: res.ok ? undefined : msg || `HTTP ${res.status}`,
        source,
        sanitizedLog: {
          endpointPath: params.endpointPath,
          httpMethod: 'POST',
          operationName: params.operationName,
          requestSummary: formatSanitizedLogJson(params.body),
          responseSummary: formatSanitizedLogJson(parsed),
          httpStatus: res.status,
          latencyMs,
          outcome: res.ok ? 'SUCCESS' : 'FAILED',
          source,
          correlationRef: params.correlationRef,
        },
      };
    } catch (err) {
      clearTimeout(timer);
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 250 * attempt));
        continue;
      }
      const latencyMs = Date.now() - started;
      const errMsg = err instanceof Error ? err.message : 'فشل الاتصال بخادم PalPay';
      return {
        ok: false,
        httpStatus: 0,
        latencyMs,
        parsed: {},
        error: errMsg,
        source,
        sanitizedLog: {
          endpointPath: params.endpointPath,
          httpMethod: 'POST',
          operationName: params.operationName,
          requestSummary: formatSanitizedLogJson(params.body),
          responseSummary: formatSanitizedLogJson({ error: errMsg }),
          httpStatus: 0,
          latencyMs,
          outcome: 'ERROR',
          source,
          correlationRef: params.correlationRef,
        },
      };
    }
  }

  throw new Error('Unexpected retry termination');
}

export async function testPalPayConnection(env: PalPayEnvironment): Promise<{
  ok: boolean;
  environment: PalPayEnvironment;
  source: PalPayOperationSource;
  connectionStatus: 'CONNECTED' | 'ERROR' | 'UNCONFIGURED';
  httpStatus: number;
  latencyMs: number;
  message: string;
  probes: Array<{ endpoint: string; url: string; httpStatus: number; latencyMs: number; reachable: boolean; summary: string }>;
  sanitizedLog: PalPaySanitizedLogEntry;
}> {
  const cfg = envConfigStore.get(env)!;
  const source = resolveOperationSource(env, cfg);

  if (source === 'SANDBOX_SIMULATION') {
    const started = Date.now();
    const probes = [
      {
        endpoint: PALPAY_V1_ENDPOINTS.getPalPayAccounts,
        url: `${cfg.baseUrl}${PALPAY_V1_ENDPOINTS.getPalPayAccounts}`,
        httpStatus: 200,
        latencyMs: 18,
        reachable: true,
        summary: 'محاكاة Sandbox المحلية جاهزة (صفر أموال حقيقية)',
      },
      {
        endpoint: PALPAY_V1_ENDPOINTS.checkPayToFriend,
        url: `${cfg.baseUrl}${PALPAY_V1_ENDPOINTS.checkPayToFriend}`,
        httpStatus: 200,
        latencyMs: 14,
        reachable: true,
        summary: 'نقطة فحص المستفيد متاحة في المحاكاة',
      },
    ];
    const latencyMs = Math.max(15, Date.now() - started);
    return {
      ok: true,
      environment: env,
      source,
      connectionStatus: 'CONNECTED',
      httpStatus: 200,
      latencyMs,
      message: 'نجح فحص بيئة Sandbox التجريبية (محاكاة معزولة بدون أي تحويل مالي حقيقي)',
      probes,
      sanitizedLog: {
        endpointPath: PALPAY_V1_ENDPOINTS.getPalPayAccounts,
        httpMethod: 'POST',
        operationName: 'TEST_CONNECTION_SANDBOX_SIM',
        requestSummary: formatSanitizedLogJson({ environment: env, mode: 'SANDBOX_SIMULATION' }),
        responseSummary: formatSanitizedLogJson({ connected: true, endpoints: 8 }),
        httpStatus: 200,
        latencyMs,
        outcome: 'SUCCESS',
        source,
      },
    };
  }

  const secretCfg = buildSecretConfigForEnv(env);
  if (!secretCfg) {
    return {
      ok: false,
      environment: env,
      source,
      connectionStatus: 'UNCONFIGURED',
      httpStatus: 0,
      latencyMs: 0,
      message: `يرجى إدخال بيانات الاعتماد الرسمية لبيئة ${env} داخل خزنة الخادم أولاً`,
      probes: [],
      sanitizedLog: {
        endpointPath: PALPAY_V1_ENDPOINTS.getPalPayAccounts,
        httpMethod: 'POST',
        operationName: 'TEST_CONNECTION',
        requestSummary: formatSanitizedLogJson({ environment: env }),
        responseSummary: formatSanitizedLogJson({ error: 'CREDENTIALS_MISSING' }),
        httpStatus: 0,
        latencyMs: 0,
        outcome: 'ERROR',
        source,
      },
    };
  }

  const probes = await probePalPayLiveEndpoints({ baseUrl: cfg.baseUrl, config: secretCfg });
  const anyReachable = probes.some((p) => p.reachable);
  const first = probes[0];
  return {
    ok: anyReachable,
    environment: env,
    source,
    connectionStatus: anyReachable ? 'CONNECTED' : 'ERROR',
    httpStatus: first?.httpStatus ?? 0,
    latencyMs: first?.latencyMs ?? 0,
    message: anyReachable
      ? `تم الوصول إلى خادم PalPay (${cfg.baseUrl}) بنجاح`
      : first?.summary || `تعذر الوصول إلى خادم PalPay (${cfg.baseUrl})`,
    probes,
    sanitizedLog: {
      endpointPath: PALPAY_V1_ENDPOINTS.getPalPayAccounts,
      httpMethod: 'POST',
      operationName: 'TEST_CONNECTION_API',
      requestSummary: formatSanitizedLogJson({ environment: env, baseUrl: cfg.baseUrl }),
      responseSummary: formatSanitizedLogJson({ reachable: anyReachable, probeCount: probes.length }),
      httpStatus: first?.httpStatus ?? 0,
      latencyMs: first?.latencyMs ?? 0,
      outcome: anyReachable ? 'SUCCESS' : 'FAILED',
      source,
    },
  };
}

export async function getPalPayAccountsList(env: PalPayEnvironment): Promise<{
  ok: boolean;
  environment: PalPayEnvironment;
  source: PalPayOperationSource;
  accounts: PalPayAccountSummary[];
  message: string;
  sanitizedLog: PalPaySanitizedLogEntry;
}> {
  const cfg = envConfigStore.get(env)!;
  const source = resolveOperationSource(env, cfg);

  if (source === 'SANDBOX_SIMULATION') {
    const accounts: PalPayAccountSummary[] = [
      {
        accountId: 'ppy_acc_sbx_main',
        palpayAccountNo: 'PPY-SBX-MAIN-01',
        accountTitle: 'حساب محفظة الركن التجريبي - شيكل',
        currency: 'ILS',
        accountType: 'WALLET_SETTLEMENT_SANDBOX',
        status: 'ACTIVE',
        availableDisplay: '25,000.00 ILS (تقدير محاكاة)',
      },
      {
        accountId: 'ppy_acc_sbx_usd',
        palpayAccountNo: 'PPY-SBX-USD-02',
        accountTitle: 'حساب محفظة الركن التجريبي - دولار',
        currency: 'USD',
        accountType: 'WALLET_SETTLEMENT_SANDBOX',
        status: 'ACTIVE',
        availableDisplay: '4,500.00 USD (تقدير محاكاة)',
      },
    ];
    return {
      ok: true,
      environment: env,
      source,
      accounts,
      message: 'تم جلب حسابات Sandbox التجريبية بنجاح',
      sanitizedLog: {
        endpointPath: PALPAY_V1_ENDPOINTS.getPalPayAccounts,
        httpMethod: 'POST',
        operationName: 'getPalPayAccounts',
        requestSummary: formatSanitizedLogJson({ environment: env }),
        responseSummary: formatSanitizedLogJson({ count: accounts.length }),
        httpStatus: 200,
        latencyMs: 22,
        outcome: 'SUCCESS',
        source,
      },
    };
  }

  const call = await postPalPayOfficialEndpoint({
    env,
    endpointPath: PALPAY_V1_ENDPOINTS.getPalPayAccounts,
    operationName: 'getPalPayAccounts',
    body: { source: cfg.sourceHeader },
    allowSafeRetry: true,
  });

  const rawList = Array.isArray(call.parsed.accounts)
    ? call.parsed.accounts
    : Array.isArray(call.parsed.data)
    ? call.parsed.data
    : [];

  const accounts: PalPayAccountSummary[] = rawList.slice(0, 20).map((item, idx) => {
    const rec = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    const acctNo = String(rec.accountNumber || rec.palpayAccountNo || rec.id || `PPY-EXT-${idx + 1}`).slice(0, 64);
    const cur = String(rec.currency || 'ILS').toUpperCase();
    return {
      accountId: `ppy_acc_${env.toLowerCase()}_${idx + 1}`,
      palpayAccountNo: acctNo,
      accountTitle: String(rec.accountName || rec.title || acctNo).slice(0, 140),
      currency: cur === 'USD' || cur === 'JOD' ? cur : 'ILS',
      accountType: String(rec.accountType || 'PALPAY_ACCOUNT').slice(0, 60),
      status: String(rec.status || 'ACTIVE').toUpperCase() === 'SUSPENDED' ? 'SUSPENDED' : 'ACTIVE',
    };
  });

  return {
    ok: call.ok,
    environment: env,
    source: call.source,
    accounts,
    message: call.ok ? `تم جلب ${accounts.length} حساب من PalPay` : call.error || 'تعذر جلب حسابات PalPay',
    sanitizedLog: call.sanitizedLog,
  };
}

export async function verifyPalPayBeneficiary(params: {
  env: PalPayEnvironment;
  ownerUid?: string;
  transferType: PalPayTransferWorkflow;
  identifier: string;
  bankNumber?: string;
  destinationCode?: string;
  useSwitch?: boolean;
  currency: 'ILS' | 'USD' | 'JOD';
}): Promise<{
  ok: boolean;
  verified: boolean;
  simulated: boolean;
  nameAvailable: boolean;
  environment: PalPayEnvironment;
  source: PalPayOperationSource;
  identifier: string;
  verifiedName: string;
  bankNumber: string;
  destinationCode: string;
  destinationLabel: string;
  useSwitch: boolean;
  beneficiaryVerificationToken: string;
  errorCategory?: PalPayVerificationErrorCategory;
  httpStatus: number;
  latencyMs: number;
  message: string;
  sanitizedLog: PalPaySanitizedLogEntry;
}> {
  const cfg = envConfigStore.get(params.env)!;
  const source = resolveOperationSource(params.env, cfg);
  const simulated = source === 'SANDBOX_SIMULATION';
  const rawId = params.identifier.trim();
  const bankNumber = (params.bankNumber || '89').trim() || '89';
  const destinationCode = (params.destinationCode || '').trim();
  const useSwitch = params.useSwitch ?? true;
  const ownerUid = (params.ownerUid || 'system').trim();

  const endpointPath =
    params.transferType === 'PAY_TO_FRIEND'
      ? PALPAY_V1_ENDPOINTS.checkPayToFriend
      : PALPAY_V1_ENDPOINTS.getPalPayAccounts;
  const opName =
    params.transferType === 'PAY_TO_FRIEND' ? 'checkPayToFriendAccount' : 'verifyDirectAccount';

  let cleanId = rawId;
  if (params.transferType === 'PAY_TO_FRIEND') {
    const phoneCheck = validatePalPayMobileNumber(rawId);
    if (!phoneCheck.valid) {
      return {
        ok: false,
        verified: false,
        simulated,
        nameAvailable: false,
        environment: params.env,
        source,
        identifier: rawId,
        verifiedName: '',
        bankNumber,
        destinationCode,
        destinationLabel: '',
        useSwitch,
        beneficiaryVerificationToken: '',
        errorCategory: 'INVALID_PHONE',
        httpStatus: 400,
        latencyMs: 0,
        message: phoneCheck.error || 'يرجى مراجعة رقم الهاتف',
        sanitizedLog: {
          endpointPath,
          httpMethod: 'POST',
          operationName: opName,
          requestSummary: formatSanitizedLogJson({ transferType: params.transferType, mobileNumber: rawId }),
          responseSummary: formatSanitizedLogJson({ errorCategory: 'INVALID_PHONE' }),
          httpStatus: 400,
          latencyMs: 0,
          outcome: 'FAILED',
          source,
        },
      };
    }
    cleanId = phoneCheck.normalized;
  }

  if (simulated) {
    if (cleanId === '0599000503') {
      return {
        ok: false,
        verified: false,
        simulated: true,
        nameAvailable: false,
        environment: params.env,
        source,
        identifier: cleanId,
        verifiedName: '',
        bankNumber,
        destinationCode,
        destinationLabel: '',
        useSwitch,
        beneficiaryVerificationToken: '',
        errorCategory: 'SERVICE_UNAVAILABLE',
        httpStatus: 503,
        latencyMs: 25,
        message: 'خدمة التحقق غير متاحة حاليًا',
        sanitizedLog: {
          endpointPath,
          httpMethod: 'POST',
          operationName: opName,
          requestSummary: formatSanitizedLogJson(
            buildCheckPayToFriendPayload({ mobileNumber: cleanId, bankNumber, destinationCode, useSwitch })
          ),
          responseSummary: formatSanitizedLogJson({ errorCategory: 'SERVICE_UNAVAILABLE' }),
          httpStatus: 503,
          latencyMs: 25,
          outcome: 'ERROR',
          source,
        },
      };
    }

    if (cleanId === '0599000404') {
      return {
        ok: false,
        verified: false,
        simulated: true,
        nameAvailable: false,
        environment: params.env,
        source,
        identifier: cleanId,
        verifiedName: '',
        bankNumber,
        destinationCode,
        destinationLabel: '',
        useSwitch,
        beneficiaryVerificationToken: '',
        errorCategory: 'NOT_FOUND',
        httpStatus: 404,
        latencyMs: 24,
        message: 'لم يتم العثور على حساب لهذا الرقم',
        sanitizedLog: {
          endpointPath,
          httpMethod: 'POST',
          operationName: opName,
          requestSummary: formatSanitizedLogJson(
            buildCheckPayToFriendPayload({ mobileNumber: cleanId, bankNumber, destinationCode, useSwitch })
          ),
          responseSummary: formatSanitizedLogJson({ errorCategory: 'NOT_FOUND' }),
          httpStatus: 404,
          latencyMs: 24,
          outcome: 'FAILED',
          source,
        },
      };
    }

    const match = SANDBOX_DIRECTORY[cleanId];
    let verified = false;
    let nameAvailable = false;
    let verifiedName = '';
    let destinationLabel = '';

    if (match) {
      verified = true;
      nameAvailable = Boolean(match.name);
      verifiedName = match.name;
      destinationLabel = match.destinationLabel || 'محفظة PalPay (Sandbox)';
    } else if (params.transferType === 'PAY_TO_FRIEND' && /^05\d{8}$/.test(cleanId)) {
      verified = true;
      nameAvailable = true;
      verifiedName = `حساب اختباري (محاكاة Sandbox · ${cleanId.slice(-4)})`;
      destinationLabel = `محفظة PalPay التجريبية (${bankNumber})`;
    }

    if (!verified) {
      return {
        ok: false,
        verified: false,
        simulated: true,
        nameAvailable: false,
        environment: params.env,
        source,
        identifier: cleanId,
        verifiedName: '',
        bankNumber,
        destinationCode,
        destinationLabel: '',
        useSwitch,
        beneficiaryVerificationToken: '',
        errorCategory: 'NOT_FOUND',
        httpStatus: 404,
        latencyMs: 24,
        message: 'لم يتم العثور على حساب لهذا الرقم',
        sanitizedLog: {
          endpointPath,
          httpMethod: 'POST',
          operationName: opName,
          requestSummary: formatSanitizedLogJson({ transferType: params.transferType, identifier: cleanId }),
          responseSummary: formatSanitizedLogJson({ verified: false }),
          httpStatus: 404,
          latencyMs: 24,
          outcome: 'FAILED',
          source,
        },
      };
    }

    const token = issueBeneficiaryVerificationToken({
      ownerUid,
      env: params.env,
      transferType: params.transferType,
      normalizedIdentifier: cleanId,
      bankNumber,
      destinationCode,
      useSwitch,
      verifiedName,
      nameAvailable,
      destinationLabel,
      source,
    });

    return {
      ok: true,
      verified: true,
      simulated: true,
      nameAvailable,
      environment: params.env,
      source,
      identifier: cleanId,
      verifiedName,
      bankNumber,
      destinationCode,
      destinationLabel,
      useSwitch,
      beneficiaryVerificationToken: token,
      httpStatus: 200,
      latencyMs: 28,
      message: nameAvailable
        ? `تم التحقق (محاكاة Sandbox): ${verifiedName}`
        : 'تم التحقق من الحساب في Sandbox — اسم المستفيد غير متاح في استجابة الخادم',
      sanitizedLog: {
        endpointPath,
        httpMethod: 'POST',
        operationName: opName,
        requestSummary: formatSanitizedLogJson(
          params.transferType === 'PAY_TO_FRIEND'
            ? buildCheckPayToFriendPayload({ mobileNumber: cleanId, bankNumber, destinationCode, useSwitch })
            : { transferType: params.transferType, identifier: cleanId }
        ),
        responseSummary: formatSanitizedLogJson({
          verified: true,
          simulated: true,
          nameAvailable,
          verifiedName: verifiedName || '[UNAVAILABLE_IN_RESPONSE]',
          destinationLabel,
        }),
        httpStatus: 200,
        latencyMs: 28,
        outcome: 'SUCCESS',
        source,
      },
    };
  }

  const requestBody =
    params.transferType === 'PAY_TO_FRIEND'
      ? buildCheckPayToFriendPayload({
          mobileNumber: cleanId,
          bankNumber,
          destinationCode,
          useSwitch,
        })
      : {
          accountNumber: cleanId,
          receiverAccount: cleanId,
          currency: params.currency,
        };

  const call = await postPalPayOfficialEndpoint({
    env: params.env,
    endpointPath,
    operationName: opName,
    body: requestBody,
    allowSafeRetry: true,
  });

  const details = extractPalPayBeneficiaryDetails(call.parsed, cleanId);
  const apiSuccess = call.parsed.success !== false;

  if (!call.ok || !apiSuccess || details.explicitNotFound) {
    const classified = details.explicitNotFound
      ? { category: 'NOT_FOUND' as const, message: 'لم يتم العثور على حساب لهذا الرقم' }
      : classifyPalPayVerificationError({
          httpStatus: call.httpStatus,
          parsed: call.parsed,
          fallbackMessage: call.error,
        });

    return {
      ok: false,
      verified: false,
      simulated: false,
      nameAvailable: false,
      environment: params.env,
      source: call.source,
      identifier: cleanId,
      verifiedName: '',
      bankNumber,
      destinationCode,
      destinationLabel: '',
      useSwitch,
      beneficiaryVerificationToken: '',
      errorCategory: classified.category,
      httpStatus: call.httpStatus,
      latencyMs: call.latencyMs,
      message: classified.message,
      sanitizedLog: call.sanitizedLog,
    };
  }

  const token = issueBeneficiaryVerificationToken({
    ownerUid,
    env: params.env,
    transferType: params.transferType,
    normalizedIdentifier: cleanId,
    bankNumber,
    destinationCode,
    useSwitch,
    verifiedName: details.verifiedName,
    nameAvailable: details.nameAvailable,
    destinationLabel: details.destinationLabel,
    source: call.source,
  });

  return {
    ok: true,
    verified: true,
    simulated: false,
    nameAvailable: details.nameAvailable,
    environment: params.env,
    source: call.source,
    identifier: cleanId,
    verifiedName: details.verifiedName,
    bankNumber,
    destinationCode,
    destinationLabel: details.destinationLabel,
    useSwitch,
    beneficiaryVerificationToken: token,
    httpStatus: call.httpStatus,
    latencyMs: call.latencyMs,
    message: details.nameAvailable
      ? `تم التحقق من الحساب بنجاح: ${details.verifiedName}`
      : 'تم التحقق من وجود الحساب بنجاح (اسم المستفيد غير متاح في استجابة الخادم)',
    sanitizedLog: call.sanitizedLog,
  };
}

export async function createPalPayPreTransfer(params: {
  env: PalPayEnvironment;
  ownerUid: string;
  transferType: PalPayTransferWorkflow;
  senderAccountNumber: string;
  beneficiaryIdentifier: string;
  beneficiaryName: string;
  beneficiaryVerificationToken?: string;
  bankNumber?: string;
  destinationCode?: string;
  useSwitch?: boolean;
  amountMinor: number;
  currency: 'ILS' | 'USD' | 'JOD';
  description?: string;
  idempotencyKey?: string;
}): Promise<PalPayPreTransferResult> {
  const cfg = envConfigStore.get(params.env)!;
  if (!cfg.enabled) {
    throw new Error(`تكامل PalPay في بيئة ${params.env} معطل حالياً من مركز التكاملات`);
  }

  let resolvedIdentifier = params.beneficiaryIdentifier.trim();
  let resolvedName = params.beneficiaryName.trim();
  let resolvedBankNumber = (params.bankNumber || '89').trim() || '89';
  let resolvedDestCode = (params.destinationCode || '').trim();
  let resolvedUseSwitch = params.useSwitch ?? true;

  if (params.transferType === 'PAY_TO_FRIEND' || params.beneficiaryVerificationToken) {
    if (!params.beneficiaryVerificationToken) {
      throw new Error('يجب التحقق من المستفيد وتأكيد بياناته قبل متابعة التحويل');
    }
    const verifiedBinding = verifyBeneficiaryBindingToken({
      token: params.beneficiaryVerificationToken,
      ownerUid: params.ownerUid,
      env: params.env,
      beneficiaryIdentifier: resolvedIdentifier,
      transferType: params.transferType,
      destinationCode: resolvedDestCode,
    });
    resolvedIdentifier = verifiedBinding.normalizedIdentifier;
    resolvedName = verifiedBinding.verifiedName || resolvedName;
    resolvedBankNumber = verifiedBinding.bankNumber;
    resolvedDestCode = verifiedBinding.destinationCode;
    resolvedUseSwitch = verifiedBinding.useSwitch;
  }

  const source = resolveOperationSource(params.env, cfg);
  const amountMinor = Math.trunc(params.amountMinor);
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
    throw new Error('مبلغ التحويل يجب أن يكون أكبر من صفر');
  }

  const idemKey =
    (params.idempotencyKey || '').trim() ||
    `idem_ppy_${params.env.toLowerCase()}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const requestId = `ppy_req_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const endpointPath =
    params.transferType === 'PAY_TO_FRIEND'
      ? PALPAY_V1_ENDPOINTS.prePayToFriend
      : PALPAY_V1_ENDPOINTS.preTransfer;
  const opName =
    params.transferType === 'PAY_TO_FRIEND' ? 'prePayToFriendTransfer' : 'preTransfer';

  if (source === 'SANDBOX_SIMULATION') {
    const feeMinor = amountMinor > 300000 ? 200 : 100; // 2.00 or 1.00 unit simulated fee
    const totalAmountMinor = amountMinor + feeMinor;
    const operationRef = `PPY-OP-${Date.now().toString().slice(-6)}`;
    const providerRequestToken = `sbx_tok_${crypto.randomBytes(8).toString('hex')}`;
    const expiresAtIso = new Date(Date.now() + 5 * 60 * 1000).toISOString();

    preRequestStore.set(requestId, {
      requestId,
      environment: params.env,
      source,
      transferType: params.transferType,
      ownerUid: params.ownerUid,
      senderAccountNumber: params.senderAccountNumber,
      beneficiaryIdentifier: resolvedIdentifier,
      beneficiaryName: resolvedName,
      amountMinor,
      feeMinor,
      totalAmountMinor,
      currency: params.currency,
      description: (params.description || '').slice(0, 240),
      operationRef,
      providerRequestToken,
      idempotencyKey: idemKey,
      status: 'AWAITING_CONFIRMATION',
      createdAtIso: new Date().toISOString(),
    });

    return {
      ok: true,
      environment: params.env,
      source,
      transferType: params.transferType,
      requestId,
      operationRef,
      providerRequestToken,
      senderAccountNumber: params.senderAccountNumber,
      beneficiaryIdentifier: resolvedIdentifier,
      beneficiaryName: resolvedName,
      amountMinor,
      feeMinor,
      totalAmountMinor,
      currency: params.currency,
      description: (params.description || '').slice(0, 240),
      idempotencyKey: idemKey,
      expiresAtIso,
      httpStatus: 200,
      latencyMs: 36,
      message: 'تم إنشاء طلب التحويل المبدئي بنجاح وبانتظار شاشة التأكيد المستقلة',
      sanitizedLog: {
        endpointPath,
        httpMethod: 'POST',
        operationName: opName,
        requestSummary: formatSanitizedLogJson({
          senderAccountNumber: params.senderAccountNumber,
          beneficiaryIdentifier: resolvedIdentifier,
          bankNumber: resolvedBankNumber,
          destinationCode: resolvedDestCode,
          useSwitch: resolvedUseSwitch,
          amountMinor,
          currency: params.currency,
          idempotencyKey: idemKey,
        }),
        responseSummary: formatSanitizedLogJson({
          operationRef,
          feeMinor,
          totalAmountMinor,
          status: 'AWAITING_CONFIRMATION',
        }),
        httpStatus: 200,
        latencyMs: 36,
        outcome: 'SUCCESS',
        source,
        correlationRef: operationRef,
      },
    };
  }

  const call = await postPalPayOfficialEndpoint({
    env: params.env,
    endpointPath,
    operationName: opName,
    idempotencyKey: idemKey,
    correlationRef: requestId,
    body: {
      senderAccountNumber: params.senderAccountNumber,
      receiverAccount: resolvedIdentifier,
      mobileNumber: resolvedIdentifier,
      bankNumber: resolvedBankNumber,
      destinationCode: resolvedDestCode,
      useSwitch: resolvedUseSwitch,
      amount: Number((amountMinor / 100).toFixed(2)),
      currency: params.currency,
      description: (params.description || '').slice(0, 240),
      transferType: params.transferType,
    },
  });

  const providerFee = Number(call.parsed.fee ?? call.parsed.fees ?? 0);
  const feeMinor = Number.isFinite(providerFee) && providerFee >= 0 ? Math.round(providerFee * 100) : 0;
  const totalAmountMinor = amountMinor + feeMinor;
  const operationRef = String(
    call.parsed.operationRef || call.parsed.transferRef || call.parsed.requestId || `PPY-REQ-${Date.now().toString().slice(-6)}`
  ).slice(0, 64);
  const providerRequestToken = String(
    call.parsed.requestToken || call.parsed.preTransferToken || call.parsed.token || `tok_${requestId}`
  ).slice(0, 128);
  const expiresAtIso = new Date(Date.now() + 5 * 60 * 1000).toISOString();

  if (call.ok) {
    preRequestStore.set(requestId, {
      requestId,
      environment: params.env,
      source: call.source,
      transferType: params.transferType,
      ownerUid: params.ownerUid,
      senderAccountNumber: params.senderAccountNumber,
      beneficiaryIdentifier: resolvedIdentifier,
      beneficiaryName: resolvedName,
      amountMinor,
      feeMinor,
      totalAmountMinor,
      currency: params.currency,
      description: (params.description || '').slice(0, 240),
      operationRef,
      providerRequestToken,
      idempotencyKey: idemKey,
      status: 'AWAITING_CONFIRMATION',
      createdAtIso: new Date().toISOString(),
    });
  }

  return {
    ok: call.ok,
    environment: params.env,
    source: call.source,
    transferType: params.transferType,
    requestId,
    operationRef,
    providerRequestToken,
    senderAccountNumber: params.senderAccountNumber,
    beneficiaryIdentifier: params.beneficiaryIdentifier,
    beneficiaryName: params.beneficiaryName,
    amountMinor,
    feeMinor,
    totalAmountMinor,
    currency: params.currency,
    description: (params.description || '').slice(0, 240),
    idempotencyKey: idemKey,
    expiresAtIso,
    httpStatus: call.httpStatus,
    latencyMs: call.latencyMs,
    message: call.ok
      ? 'تم استلام رمز التحويل المبدئي من خادم PalPay وبانتظار التأكيد'
      : call.error || 'فشل إنشاء طلب التحويل المبدئي لدى PalPay',
    sanitizedLog: call.sanitizedLog,
  };
}

export async function confirmPalPayTransfer(params: {
  env: PalPayEnvironment;
  ownerUid: string;
  requestId: string;
  idempotencyKey: string;
  transferType: PalPayTransferWorkflow;
  operationRef: string;
  providerRequestToken: string;
  senderAccountNumber: string;
  beneficiaryIdentifier: string;
  beneficiaryName: string;
  amountMinor: number;
  feeMinor: number;
  currency: 'ILS' | 'USD' | 'JOD';
  description?: string;
}): Promise<PalPayConfirmTransferResult> {
  const idemStoreKey = `${params.env}:${params.idempotencyKey}`;
  const existingReplay = idempotencyResultStore.get(idemStoreKey);
  if (existingReplay) {
    return {
      ...existingReplay,
      idempotentReplay: true,
      responseMessage: `منع الازدواج (Idempotency): ${existingReplay.responseMessage}`,
    };
  }

  const storedReq = preRequestStore.get(params.requestId);
  if (storedReq && storedReq.environment !== params.env) {
    throw new Error('لا يمكن تأكيد طلب تحويل في بيئة مختلفة عن البيئة التي أنشئ بها');
  }
  if (storedReq && storedReq.status === 'CONFIRMED') {
    throw new Error('تم تأكيد هذا الطلب مسبقاً ولا يُسمح بإعادة تنفيذه');
  }

  const cfg = envConfigStore.get(params.env)!;
  const source = resolveOperationSource(params.env, cfg);
  const endpointPath =
    params.transferType === 'PAY_TO_FRIEND'
      ? PALPAY_V1_ENDPOINTS.confirmPayToFriend
      : PALPAY_V1_ENDPOINTS.confirmTransfer;
  const opName =
    params.transferType === 'PAY_TO_FRIEND'
      ? 'confirmPayToFriendTransfer'
      : 'confirmTransfer';

  const txId = `ppy_tx_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const totalAmountMinor = Math.trunc(params.amountMinor) + Math.trunc(params.feeMinor);
  const nowIso = new Date().toISOString();

  if (source === 'SANDBOX_SIMULATION') {
    let status: PalPayTxStatus = 'Successful';
    let responseMessage = 'تمت العملية بنجاح في بيئة Sandbox التجريبية (محاكاة بدون أموال حقيقية)';
    let httpStatus = 200;

    if (params.beneficiaryIdentifier === '0599000999') {
      status = 'Failed';
      responseMessage = 'رفض اختباري مقصود من محاكي Sandbox لاختبار معالجة الأخطاء';
      httpStatus = 422;
    } else if (params.beneficiaryIdentifier === '0599000777') {
      status = 'Pending';
      responseMessage = 'العملية قيد الانتظار لدى المزود في محاكي Sandbox لاختبار فحص الحالة';
      httpStatus = 202;
    }

    const palpayReference = `PPY-SBX-${Date.now().toString().slice(-7)}`;
    if (storedReq) storedReq.status = status === 'Failed' ? 'FAILED' : 'CONFIRMED';

    if (status === 'Successful' || status === 'Pending') {
      simulatedHistoryStore.unshift({
        reference: palpayReference,
        senderAccount: params.senderAccountNumber,
        beneficiaryAccount: params.beneficiaryIdentifier,
        beneficiaryName: params.beneficiaryName,
        amountMinor: params.amountMinor,
        feeMinor: params.feeMinor,
        currency: params.currency,
        status,
        timestampIso: nowIso,
        description: params.description || 'حوالة PalPay Sandbox',
      });
    }

    const result: PalPayConfirmTransferResult = {
      ok: status === 'Successful',
      environment: params.env,
      source,
      txId,
      requestId: params.requestId,
      palpayReference,
      status,
      responseMessage,
      amountMinor: params.amountMinor,
      feeMinor: params.feeMinor,
      totalAmountMinor,
      currency: params.currency,
      httpStatus,
      latencyMs: 54,
      executedAtIso: nowIso,
      sanitizedLog: {
        endpointPath,
        httpMethod: 'POST',
        operationName: opName,
        requestSummary: formatSanitizedLogJson({
          operationRef: params.operationRef,
          senderAccountNumber: params.senderAccountNumber,
          beneficiaryIdentifier: params.beneficiaryIdentifier,
          totalAmountMinor,
          idempotencyKey: params.idempotencyKey,
        }),
        responseSummary: formatSanitizedLogJson({
          palpayReference,
          status,
          responseMessage,
        }),
        httpStatus,
        latencyMs: 54,
        outcome: status === 'Successful' ? 'SUCCESS' : 'FAILED',
        source,
        correlationRef: palpayReference,
      },
    };
    idempotencyResultStore.set(idemStoreKey, result);
    return result;
  }

  const call = await postPalPayOfficialEndpoint({
    env: params.env,
    endpointPath,
    operationName: opName,
    idempotencyKey: params.idempotencyKey,
    correlationRef: params.operationRef,
    body: {
      operationRef: params.operationRef,
      requestToken: params.providerRequestToken,
      senderAccountNumber: params.senderAccountNumber,
      receiverAccount: params.beneficiaryIdentifier,
      amount: Number((params.amountMinor / 100).toFixed(2)),
      currency: params.currency,
      idempotencyKey: params.idempotencyKey,
    },
  });

  const mappedStatus = normalizePalPayTxStatus(call.parsed.status || call.parsed.resultCode, call.ok);
  const palpayReference = String(
    call.parsed.transactionId || call.parsed.palpayReference || call.parsed.referenceNumber || params.operationRef
  ).slice(0, 128);
  const responseMessage = String(
    call.parsed.message ||
      call.parsed.responseMessage ||
      call.error ||
      (mappedStatus === 'Successful' ? 'تم تأكيد التحويل لدى PalPay بنجاح' : 'تتبع حالة الحوالة عبر transfersHistory')
  ).slice(0, 300);

  if (storedReq) storedReq.status = mappedStatus === 'Failed' ? 'FAILED' : 'CONFIRMED';

  const result: PalPayConfirmTransferResult = {
    ok: mappedStatus === 'Successful',
    environment: params.env,
    source: call.source,
    txId,
    requestId: params.requestId,
    palpayReference,
    status: mappedStatus,
    responseMessage,
    amountMinor: params.amountMinor,
    feeMinor: params.feeMinor,
    totalAmountMinor,
    currency: params.currency,
    httpStatus: call.httpStatus,
    latencyMs: call.latencyMs,
    executedAtIso: nowIso,
    sanitizedLog: call.sanitizedLog,
  };
  idempotencyResultStore.set(idemStoreKey, result);
  return result;
}

export async function fetchPalPayHistoryOrStatement(params: {
  env: PalPayEnvironment;
  kind: 'HISTORY' | 'MINISTATEMENT';
  accountNumber?: string;
}): Promise<{
  ok: boolean;
  environment: PalPayEnvironment;
  source: PalPayOperationSource;
  records: PalPayHistoryRecord[];
  message: string;
  sanitizedLog: PalPaySanitizedLogEntry;
}> {
  const cfg = envConfigStore.get(params.env)!;
  const source = resolveOperationSource(params.env, cfg);
  const endpointPath =
    params.kind === 'MINISTATEMENT'
      ? PALPAY_V1_ENDPOINTS.ministatement
      : PALPAY_V1_ENDPOINTS.transfersHistory;
  const opName = params.kind === 'MINISTATEMENT' ? 'ministatement' : 'transfersHistory';

  if (source === 'SANDBOX_SIMULATION') {
    const records = simulatedHistoryStore.slice(0, 25);
    return {
      ok: true,
      environment: params.env,
      source,
      records,
      message: `تم جلب ${records.length} حركة من محاكي Sandbox (${opName})`,
      sanitizedLog: {
        endpointPath,
        httpMethod: 'POST',
        operationName: opName,
        requestSummary: formatSanitizedLogJson({ accountNumber: params.accountNumber || 'ALL', kind: params.kind }),
        responseSummary: formatSanitizedLogJson({ count: records.length }),
        httpStatus: 200,
        latencyMs: 24,
        outcome: 'SUCCESS',
        source,
      },
    };
  }

  const call = await postPalPayOfficialEndpoint({
    env: params.env,
    endpointPath,
    operationName: opName,
    body: {
      accountNumber: params.accountNumber || '',
      limit: 25,
    },
    allowSafeRetry: true,
  });

  const rawRows = Array.isArray(call.parsed.transfers)
    ? call.parsed.transfers
    : Array.isArray(call.parsed.statements)
    ? call.parsed.statements
    : Array.isArray(call.parsed.data)
    ? call.parsed.data
    : [];

  const records: PalPayHistoryRecord[] = rawRows.slice(0, 30).map((row, idx) => {
    const r = (row && typeof row === 'object' ? row : {}) as Record<string, unknown>;
    const amt = Number(r.amount ?? 0);
    const fee = Number(r.fee ?? 0);
    const cur = String(r.currency || 'ILS').toUpperCase();
    return {
      reference: String(r.reference || r.transactionId || `PPY-HIST-${idx + 1}`).slice(0, 128),
      senderAccount: String(r.senderAccount || params.accountNumber || 'PALPAY').slice(0, 64),
      beneficiaryAccount: String(r.beneficiaryAccount || r.receiver || '-').slice(0, 120),
      beneficiaryName: String(r.beneficiaryName || 'مستفيد PalPay').slice(0, 140),
      amountMinor: Number.isFinite(amt) && amt > 0 ? Math.round(amt * 100) : 0,
      feeMinor: Number.isFinite(fee) && fee >= 0 ? Math.round(fee * 100) : 0,
      currency: cur === 'USD' || cur === 'JOD' ? cur : 'ILS',
      status: normalizePalPayTxStatus(r.status),
      timestampIso: String(r.timestamp || r.createdAt || new Date().toISOString()),
      description: String(r.description || '').slice(0, 240),
    };
  });

  return {
    ok: call.ok,
    environment: params.env,
    source: call.source,
    records,
    message: call.ok ? `تم استرداد ${records.length} سجل من PalPay` : call.error || 'تعذر جلب السجل من PalPay',
    sanitizedLog: call.sanitizedLog,
  };
}

export function reconcilePalPayTransaction(params: {
  txId: string;
  palpayReference: string;
  internalAmountMinor: number;
  internalStatus: PalPayTxStatus;
  currency: 'ILS' | 'USD' | 'JOD';
  providerRecords: PalPayHistoryRecord[];
}): {
  matchStatus: 'MATCHED' | 'MISMATCH' | 'MISSING_ON_PROVIDER' | 'PENDING_CHECK';
  providerAmountMinor: number;
  providerStatus: string;
  discrepancyNote: string;
} {
  const found = params.providerRecords.find((r) => r.reference === params.palpayReference);
  if (!found) {
    if (params.internalStatus === 'Failed') {
      return {
        matchStatus: 'MATCHED',
        providerAmountMinor: 0,
        providerStatus: 'NOT_SETTLED',
        discrepancyNote: 'عملية فاشلة داخلياً وغير منفذة لدى المزود — متطابقة',
      };
    }
    return {
      matchStatus: 'MISSING_ON_PROVIDER',
      providerAmountMinor: 0,
      providerStatus: 'NOT_FOUND',
      discrepancyNote: 'المرجع غير ظاهر في كشف المزود حتى الآن',
    };
  }

  if (found.status === 'Pending' || found.status === 'Processing') {
    return {
      matchStatus: 'PENDING_CHECK',
      providerAmountMinor: found.amountMinor,
      providerStatus: found.status,
      discrepancyNote: 'العملية ما زالت قيد المعالجة لدى PalPay',
    };
  }

  const amountOk = found.amountMinor === params.internalAmountMinor;
  const statusOk = found.status === params.internalStatus;

  if (amountOk && statusOk) {
    return {
      matchStatus: 'MATCHED',
      providerAmountMinor: found.amountMinor,
      providerStatus: found.status,
      discrepancyNote: 'تطابق تام في المبلغ والحالة والمرجع',
    };
  }

  return {
    matchStatus: 'MISMATCH',
    providerAmountMinor: found.amountMinor,
    providerStatus: found.status,
    discrepancyNote: `تباين: داخلي (${params.internalStatus} / ${params.internalAmountMinor}) مقابل مزود (${found.status} / ${found.amountMinor})`,
  };
}

export function getPalPayEndpointCatalog() {
  return PALPAY_APK_DISCOVERED_ENDPOINTS;
}
