import crypto from 'node:crypto';
import net from 'node:net';

export type ExternalWalletAuthMode =
  | 'BEARER'
  | 'API_KEY_HEADER'
  | 'HMAC_SHA256'
  | 'PALPAY_V1'
  | 'JAWWALPAY_MPAY';
export type PalPayTransferWorkflow = 'PAY_TO_FRIEND' | 'DIRECT_TRANSFER';
export type JawwalMpayWorkflow = 'INITIATE_CONFIRM' | 'CREATE_CONFIRM' | 'ACCEPTANCE_IFRAME';

export const PALPAY_DEFAULT_BASE_URL = 'https://mahfazatim2.palpay.ps/api/v1.0';

export const PALPAY_V1_ENDPOINTS = {
  preLoginServices: '/info/PreLoginServices',
  exchangeRates: '/info/exchangeRates',
  checkPayToFriend: '/palpayaccount/checkPayToFriendAccount',
  prePayToFriend: '/palpayaccount/prePayToFriendTransfer',
  confirmPayToFriend: '/palpayaccount/confirmPayToFriendTransfer',
  preTransfer: '/palpayaccount/preTransfer',
  confirmTransfer: '/palpayaccount/confirmTransfer',
  getPalPayAccounts: '/palpayaccount/getPalPayAccounts',
  transfersHistory: '/palpayaccount/transfersHistory',
  ministatement: '/palpayaccount/ministatement',
  iburaqCheckReceiver: '/iBuraq/checkReceiverAccount',
} as const;

export interface PalPayEndpointSpec {
  id: string;
  method: 'POST';
  path: string;
  fullRelativePath: string;
  category: 'ACCOUNTS' | 'BENEFICIARY' | 'TRANSFER_DIRECT' | 'TRANSFER_FRIEND' | 'HISTORY';
  arabicTitle: string;
  extractedSource: 'ANDROID_APK_ANALYSIS';
  requiresOfficialVerification: boolean;
}

export const PALPAY_APK_DISCOVERED_ENDPOINTS: readonly PalPayEndpointSpec[] = [
  {
    id: 'getPalPayAccounts',
    method: 'POST',
    path: '/palpayaccount/getPalPayAccounts',
    fullRelativePath: '/api/v1.0/palpayaccount/getPalPayAccounts',
    category: 'ACCOUNTS',
    arabicTitle: 'جلب حسابات PalPay المرتبطة',
    extractedSource: 'ANDROID_APK_ANALYSIS',
    requiresOfficialVerification: true,
  },
  {
    id: 'preTransfer',
    method: 'POST',
    path: '/palpayaccount/preTransfer',
    fullRelativePath: '/api/v1.0/palpayaccount/preTransfer',
    category: 'TRANSFER_DIRECT',
    arabicTitle: 'طلب تحويل مباشر مبدئي (حساب إلى حساب)',
    extractedSource: 'ANDROID_APK_ANALYSIS',
    requiresOfficialVerification: true,
  },
  {
    id: 'confirmTransfer',
    method: 'POST',
    path: '/palpayaccount/confirmTransfer',
    fullRelativePath: '/api/v1.0/palpayaccount/confirmTransfer',
    category: 'TRANSFER_DIRECT',
    arabicTitle: 'تأكيد التحويل المباشر',
    extractedSource: 'ANDROID_APK_ANALYSIS',
    requiresOfficialVerification: true,
  },
  {
    id: 'checkPayToFriendAccount',
    method: 'POST',
    path: '/palpayaccount/checkPayToFriendAccount',
    fullRelativePath: '/api/v1.0/palpayaccount/checkPayToFriendAccount',
    category: 'BENEFICIARY',
    arabicTitle: 'التحقق من حساب/جوال المستفيد (الدفع لصديق)',
    extractedSource: 'ANDROID_APK_ANALYSIS',
    requiresOfficialVerification: true,
  },
  {
    id: 'prePayToFriendTransfer',
    method: 'POST',
    path: '/palpayaccount/prePayToFriendTransfer',
    fullRelativePath: '/api/v1.0/palpayaccount/prePayToFriendTransfer',
    category: 'TRANSFER_FRIEND',
    arabicTitle: 'طلب تحويل مبدئي لصديق',
    extractedSource: 'ANDROID_APK_ANALYSIS',
    requiresOfficialVerification: true,
  },
  {
    id: 'confirmPayToFriendTransfer',
    method: 'POST',
    path: '/palpayaccount/confirmPayToFriendTransfer',
    fullRelativePath: '/api/v1.0/palpayaccount/confirmPayToFriendTransfer',
    category: 'TRANSFER_FRIEND',
    arabicTitle: 'تأكيد التحويل لصديق',
    extractedSource: 'ANDROID_APK_ANALYSIS',
    requiresOfficialVerification: true,
  },
  {
    id: 'transfersHistory',
    method: 'POST',
    path: '/palpayaccount/transfersHistory',
    fullRelativePath: '/api/v1.0/palpayaccount/transfersHistory',
    category: 'HISTORY',
    arabicTitle: 'سجل الحوالات',
    extractedSource: 'ANDROID_APK_ANALYSIS',
    requiresOfficialVerification: true,
  },
  {
    id: 'ministatement',
    method: 'POST',
    path: '/palpayaccount/ministatement',
    fullRelativePath: '/api/v1.0/palpayaccount/ministatement',
    category: 'HISTORY',
    arabicTitle: 'كشف الحساب المصغر (Ministatement)',
    extractedSource: 'ANDROID_APK_ANALYSIS',
    requiresOfficialVerification: true,
  },
] as const;

export const JAWWALPAY_MPAY_ENDPOINTS = {
  signIn: '/SIGN_IN_API',
  signInChallenge: '/SIGN_IN_CHALLENGE_API',
  sysConfig: '/SYS_CONFIG_API',
  verifyMobile: '/VERIFY_MOBILE',
  rootsToken: '/ROOTS_TOKEN',
  paymentDetails: '/PAYMENT_DETAILS',
  createPayment: '/CreatePayment',
  confirmPayment: '/ConfirmPayment',
  initiatePayment: '/InitiatePayment',
  payBill: '/PayBill',
  mobileCashout: '/MobileCashout',
  getOpenInvoices: '/GetOpenInvoices',
  refillTopup: '/RefillTopup',
  transactionsReport: '/TransactionsReport',
} as const;

export const JAWWALPAY_MPAY_OPERATION_MAP: Record<string, string> = {
  SIGN_IN_API: JAWWALPAY_MPAY_ENDPOINTS.signIn,
  SIGN_IN_CHALLENGE_API: JAWWALPAY_MPAY_ENDPOINTS.signInChallenge,
  SYS_CONFIG_API: JAWWALPAY_MPAY_ENDPOINTS.sysConfig,
  VERIFY_MOBILE: JAWWALPAY_MPAY_ENDPOINTS.verifyMobile,
  ROOTS_TOKEN: JAWWALPAY_MPAY_ENDPOINTS.rootsToken,
  PAYMENT_DETAILS: JAWWALPAY_MPAY_ENDPOINTS.paymentDetails,
  CreatePayment: JAWWALPAY_MPAY_ENDPOINTS.createPayment,
  ConfirmPayment: JAWWALPAY_MPAY_ENDPOINTS.confirmPayment,
  InitiatePayment: JAWWALPAY_MPAY_ENDPOINTS.initiatePayment,
  PayBill: JAWWALPAY_MPAY_ENDPOINTS.payBill,
  MobileCashout: JAWWALPAY_MPAY_ENDPOINTS.mobileCashout,
  GetOpenInvoices: JAWWALPAY_MPAY_ENDPOINTS.getOpenInvoices,
  RefillTopup: JAWWALPAY_MPAY_ENDPOINTS.refillTopup,
  TransactionsReport: JAWWALPAY_MPAY_ENDPOINTS.transactionsReport,
};

export const JAWWALPAY_MPAY_ADMIN_ONLY_OPS = new Set([
  'SIGN_IN_API',
  'SIGN_IN_CHALLENGE_API',
  'SYS_CONFIG_API',
  'ROOTS_TOKEN',
  'TransactionsReport',
]);

export const JAWWALPAY_FIREBASE_REF = {
  projectId: 'elnapay-80533',
  appId: '1:640825097044:android:3f79ff28e0187a87e3a6c1',
  databaseUrl: 'https://elnapay-80533.firebaseio.com',
  storageBucket: 'elnapay-80533.appspot.com',
} as const;

export const ACCEPTANCE_PAYMENT_PATHS = {
  authTokens: '/api/auth/tokens',
  ecommerceOrders: '/api/ecommerce/orders',
  paymentKeys: '/api/acceptance/payment_keys',
  walletPay: '/api/acceptance/payments/pay',
  iframePathTemplate: '/api/acceptance/iframes/{IframeID}?payment_token={PaymentKey}',
} as const;

export interface ExternalWalletSecretConfig {
  railId: string;
  apiEndpoint: string;
  verifyEndpoint?: string;
  authMode: ExternalWalletAuthMode;
  headerName?: string;
  apiKey: string;
  hmacSecret?: string;
  merchantId?: string;
  palpayUserToken?: string;
  palpaySource?: string;
  palpayHisabiVer?: string;
  palpayDeviceUdid?: string;
  palpayLoginMode?: string;
  palpayTransferMode?: PalPayTransferWorkflow;
  mpayRootsToken?: string;
  mpayWorkflow?: JawwalMpayWorkflow;
  acceptanceIframeId?: string;
  acceptanceIntegrationId?: string;
  firebaseProjectId?: string;
  firebaseAppId?: string;
  firebaseDatabaseUrl?: string;
  firebaseStorageBucket?: string;
  firebaseApiKey?: string;
  updatedAt: string;
}

export function inspectMpayCertStatus(): {
  gateway: 'MPAY';
  mpayPublicCertConfigured: boolean;
  mpayNcepCertConfigured: boolean;
  mpayPublicCertFingerprint?: string;
  mpayNcepCertFingerprint?: string;
} {
  const parseCertFingerprint = (pemRaw: string | undefined): { configured: boolean; fingerprint?: string } => {
    const clean = (pemRaw || '').trim().replace(/\\n/g, '\n');
    if (!clean) return { configured: false };
    try {
      const cert = new crypto.X509Certificate(clean);
      return { configured: true, fingerprint: cert.fingerprint256 };
    } catch {
      // Non-empty placeholder/DER reference still flagged as provided without crashing runtime
      return { configured: true, fingerprint: 'PEM_FORMAT_PENDING_VERIFY' };
    }
  };
  const pub = parseCertFingerprint(process.env.JAWWALPAY_MPAY_PUBLIC_CERT_PEM);
  const ncep = parseCertFingerprint(process.env.JAWWALPAY_MPAY_NCEP_CERT_PEM);
  return {
    gateway: 'MPAY',
    mpayPublicCertConfigured: pub.configured,
    mpayNcepCertConfigured: ncep.configured,
    mpayPublicCertFingerprint: pub.fingerprint,
    mpayNcepCertFingerprint: ncep.fingerprint,
  };
}

export function isPrivateOrReservedHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase().trim();
  if (
    !lower ||
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '::1' ||
    lower === '0.0.0.0' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal') ||
    lower.endsWith('.localhost')
  ) {
    return true;
  }
  if (net.isIPv4(lower)) {
    const parts = lower.split('.').map(Number);
    if (parts[0] === 10 || parts[0] === 127 || parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
  }
  if (net.isIPv6(lower)) {
    if (lower === '::1' || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80')) {
      return true;
    }
  }
  return false;
}

export function assertValidExternalHttpsUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('صيغة رابط API للمحفظة الخارجية غير صالحة');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('يجب أن يستخدم اتصال المحفظة الخارجية بروتوكول HTTPS الآمن فقط');
  }
  if (isPrivateOrReservedHostname(parsed.hostname)) {
    throw new Error('غير مسموح بالاتصال بعناوين شبكة داخلية أو محلية');
  }
  return parsed;
}

export function resolvePalPayEndpointUrl(baseOrUrl: string, relativePath: string): URL {
  const parsed = assertValidExternalHttpsUrl(baseOrUrl);
  const cleanRel = relativePath.startsWith('/') ? relativePath : `/${relativePath}`;
  const normalizedBase = parsed.pathname.replace(/\/+$/, '');
  if (normalizedBase.endsWith(cleanRel)) {
    return parsed;
  }
  if (normalizedBase.endsWith('/api/v1.0')) {
    return new URL(`${parsed.origin}${normalizedBase}${cleanRel}`);
  }
  if (!normalizedBase || normalizedBase === '') {
    return new URL(`${parsed.origin}/api/v1.0${cleanRel}`);
  }
  // If admin pasted a full action URL directly (e.g., .../confirmTransfer or .../v1/transfers), preserve if action matches, else append relativePath
  return new URL(`${parsed.origin}${normalizedBase}${cleanRel}`);
}

export function resolveMpayEndpointUrl(baseOrUrl: string, operationOrPath: string): URL {
  const parsed = assertValidExternalHttpsUrl(baseOrUrl);
  const mapped = JAWWALPAY_MPAY_OPERATION_MAP[operationOrPath] || operationOrPath;
  const cleanRel = mapped.startsWith('/') ? mapped : `/${mapped}`;
  const normalizedBase = parsed.pathname.replace(/\/+$/, '');
  if (normalizedBase.endsWith(cleanRel)) {
    return parsed;
  }
  return new URL(`${parsed.origin}${normalizedBase}${cleanRel}`);
}

export function resolveJawwalFirebaseProbeUrl(rawDatabaseUrl?: string): URL {
  const candidate = (rawDatabaseUrl || JAWWALPAY_FIREBASE_REF.databaseUrl).trim();
  const parsed = assertValidExternalHttpsUrl(candidate);
  const host = parsed.hostname.toLowerCase();
  if (!host.endsWith('.firebaseio.com') && !host.endsWith('.firebasedatabase.app')) {
    throw new Error('رابط قاعدة بيانات Firebase يجب أن ينتهي بـ .firebaseio.com أو .firebasedatabase.app');
  }
  return new URL(`${parsed.origin}/.json?shallow=true`);
}

export function resolveAcceptanceApiUrl(baseOrUrl: string, apiPath: string): URL {
  const parsed = assertValidExternalHttpsUrl(baseOrUrl);
  const cleanPath = apiPath.startsWith('/') ? apiPath : `/${apiPath}`;
  // Preserve origin and avoid duplicating /api when the caller supplies https://host/api or https://host/api/acceptance
  return new URL(`${parsed.origin}${cleanPath}`);
}

export function buildAcceptanceIframePaymentUrl(params: {
  baseUrl: string;
  iframeId: string;
  paymentKey: string;
}): URL {
  const parsedBase = assertValidExternalHttpsUrl(params.baseUrl);
  const cleanIframeId = (params.iframeId || '').trim();
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(cleanIframeId)) {
    throw new Error('معرف الإطار IframeID غير صالح (يسمح بالأحرف والأرقام والشرطة فقط)');
  }
  const cleanPaymentKey = (params.paymentKey || '').trim();
  if (
    cleanPaymentKey.length < 8 ||
    cleanPaymentKey.length > 2048 ||
    /[\s\r\n<>]/.test(cleanPaymentKey)
  ) {
    throw new Error('رمز الدفع PaymentKey غير صالح أو فارغ');
  }
  const url = new URL(`${parsedBase.origin}/api/acceptance/iframes/${encodeURIComponent(cleanIframeId)}`);
  url.searchParams.set('payment_token', cleanPaymentKey);
  return url;
}

export function buildExternalAuthHeaders(params: {
  config: ExternalWalletSecretConfig;
  bodyJson: string;
  timestampSec: string;
  idempotencyKey?: string;
}): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    Accept: 'application/json',
    'Accept-Language': 'ar',
    'User-Agent': 'RUKN-WALLET-API-BRIDGE/2026.2',
    'X-Rukn-Timestamp': params.timestampSec,
  };
  if (params.idempotencyKey) {
    headers['Idempotency-Key'] = params.idempotencyKey;
  }
  if (params.config.merchantId) {
    const safeMerchantId = params.config.merchantId.replace(/[\r\n]/g, '').trim();
    if (safeMerchantId) {
      headers['X-Merchant-Id'] = safeMerchantId;
    }
  }

  if (params.config.authMode === 'PALPAY_V1') {
    headers.Authorization = `Bearer ${params.config.apiKey}`;
    headers.AuthToken = params.config.apiKey;
    headers['X-PALPAY-UserToken'] = params.config.palpayUserToken || params.config.apiKey;
    headers['X-PALPAY-Source'] = params.config.palpaySource || 'ANDROID';
    if (params.config.palpayDeviceUdid) {
      headers['X-MBS-Udid'] = params.config.palpayDeviceUdid;
    }
    if (params.config.palpayHisabiVer) {
      headers['X-HISABI-VER'] = params.config.palpayHisabiVer;
    }
    if (params.config.palpayLoginMode) {
      headers['X-LOGIN-MODE'] = params.config.palpayLoginMode;
    }
  } else if (params.config.authMode === 'JAWWALPAY_MPAY') {
    headers.Authorization = `Bearer ${params.config.apiKey}`;
    headers['X-Payment-Gateway'] = 'MPAY';
    headers['X-Api-Key'] = params.config.apiKey;
    if (params.config.mpayRootsToken) {
      const safeRoots = params.config.mpayRootsToken.replace(/[\r\n]/g, '').trim();
      if (safeRoots) {
        headers['X-ROOTS-TOKEN'] = safeRoots;
      }
    }
  } else if (params.config.authMode === 'BEARER') {
    headers.Authorization = `Bearer ${params.config.apiKey}`;
  } else if (params.config.authMode === 'API_KEY_HEADER') {
    const hdr = (params.config.headerName || 'X-PALPAY-UserToken').replace(/[^a-zA-Z0-9\-_]/g, '') || 'X-PALPAY-UserToken';
    headers[hdr] = params.config.apiKey;
  } else {
    headers.Authorization = `Bearer ${params.config.apiKey}`;
    const secret = params.config.hmacSecret || params.config.apiKey;
    headers['X-Rukn-Signature'] = crypto
      .createHmac('sha256', secret)
      .update(`${params.timestampSec}.${params.bodyJson}`)
      .digest('hex');
  }

  if (params.config.hmacSecret && !headers['X-Rukn-Signature']) {
    headers['X-Rukn-Signature'] = crypto
      .createHmac('sha256', params.config.hmacSecret)
      .update(`${params.timestampSec}.${params.bodyJson}`)
      .digest('hex');
  }

  return headers;
}

function safeParseJsonRecord(rawText: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(rawText);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export async function probePalPayLiveEndpoints(params: {
  baseUrl?: string;
  config?: ExternalWalletSecretConfig | null;
}): Promise<
  Array<{
    endpoint: string;
    url: string;
    httpStatus: number;
    latencyMs: number;
    reachable: boolean;
    summary: string;
  }>
> {
  const base = assertValidExternalHttpsUrl(params.baseUrl || params.config?.apiEndpoint || PALPAY_DEFAULT_BASE_URL).toString();
  const targets: Array<{ label: string; rel: string; useAuth: boolean }> = [
    { label: 'PreLoginServices', rel: PALPAY_V1_ENDPOINTS.preLoginServices, useAuth: false },
    { label: 'ExchangeRates', rel: PALPAY_V1_ENDPOINTS.exchangeRates, useAuth: false },
  ];
  if (params.config?.apiKey) {
    targets.push({ label: 'GetPalPayAccounts', rel: PALPAY_V1_ENDPOINTS.getPalPayAccounts, useAuth: true });
  }

  const results: Array<{
    endpoint: string;
    url: string;
    httpStatus: number;
    latencyMs: number;
    reachable: boolean;
    summary: string;
  }> = [];

  for (const t of targets) {
    const targetUrl = resolvePalPayEndpointUrl(base, t.rel);
    const started = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    try {
      const ts = String(Math.floor(Date.now() / 1000));
      const headers: Record<string, string> =
        t.useAuth && params.config
          ? buildExternalAuthHeaders({ config: params.config, bodyJson: '', timestampSec: ts })
          : {
              Accept: 'application/json',
              'Accept-Language': 'ar',
              'User-Agent': 'RUKN-WALLET-PALPAY-BRIDGE/2026.1',
            };
      const res = await fetch(targetUrl.toString(), {
        method: 'GET',
        headers,
        signal: controller.signal,
      });
      clearTimeout(timer);
      const latencyMs = Date.now() - started;
      const raw = await res.text();
      const parsed = safeParseJsonRecord(raw);
      const msg =
        (typeof parsed.message === 'string' && parsed.message) ||
        (typeof parsed.error === 'string' && parsed.error) ||
        (res.ok ? 'استجابة صالحة من خادم بال بي' : `HTTP ${res.status}`);
      results.push({
        endpoint: t.rel,
        url: targetUrl.toString(),
        httpStatus: res.status,
        latencyMs,
        reachable: res.status > 0 && res.status < 500,
        summary: String(msg).slice(0, 140),
      });
    } catch (err) {
      clearTimeout(timer);
      results.push({
        endpoint: t.rel,
        url: targetUrl.toString(),
        httpStatus: 0,
        latencyMs: Date.now() - started,
        reachable: false,
        summary: (err instanceof Error ? err.message : 'تعذر الوصول إلى خادم بال بي').slice(0, 140),
      });
    }
  }

  return results;
}

export async function probeJawwalMpayEndpoints(params: {
  baseUrl: string;
  config?: ExternalWalletSecretConfig | null;
}): Promise<
  Array<{
    endpoint: string;
    url: string;
    httpStatus: number;
    latencyMs: number;
    reachable: boolean;
    summary: string;
  }>
> {
  const base = assertValidExternalHttpsUrl(params.baseUrl).toString();
  const targets: Array<{ endpoint: string; useAuth: boolean }> = [
    { endpoint: JAWWALPAY_MPAY_ENDPOINTS.sysConfig, useAuth: Boolean(params.config?.apiKey) },
    { endpoint: JAWWALPAY_MPAY_ENDPOINTS.rootsToken, useAuth: Boolean(params.config?.apiKey) },
    { endpoint: JAWWALPAY_MPAY_ENDPOINTS.getOpenInvoices, useAuth: Boolean(params.config?.apiKey) },
  ];

  const results: Array<{
    endpoint: string;
    url: string;
    httpStatus: number;
    latencyMs: number;
    reachable: boolean;
    summary: string;
  }> = [];

  for (const t of targets) {
    const targetUrl = resolveMpayEndpointUrl(base, t.endpoint);
    const started = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    try {
      const ts = String(Math.floor(Date.now() / 1000));
      const headers: Record<string, string> =
        t.useAuth && params.config
          ? buildExternalAuthHeaders({ config: params.config, bodyJson: '', timestampSec: ts })
          : {
              Accept: 'application/json',
              'Accept-Language': 'ar',
              'X-Payment-Gateway': 'MPAY',
              'User-Agent': 'RUKN-WALLET-MPAY-BRIDGE/2026.2',
            };
      const res = await fetch(targetUrl.toString(), {
        method: 'GET',
        headers,
        signal: controller.signal,
      });
      clearTimeout(timer);
      const latencyMs = Date.now() - started;
      const parsed = safeParseJsonRecord(await res.text());
      const msg =
        (typeof parsed.message === 'string' && parsed.message) ||
        (typeof parsed.error === 'string' && parsed.error) ||
        (res.ok ? 'استجابة صالحة من بوابة جوال بي MPAY' : `HTTP ${res.status}`);
      results.push({
        endpoint: t.endpoint,
        url: targetUrl.toString(),
        httpStatus: res.status,
        latencyMs,
        reachable: res.status > 0 && res.status < 500,
        summary: String(msg).slice(0, 140),
      });
    } catch (err) {
      clearTimeout(timer);
      results.push({
        endpoint: t.endpoint,
        url: targetUrl.toString(),
        httpStatus: 0,
        latencyMs: Date.now() - started,
        reachable: false,
        summary: (err instanceof Error ? err.message : 'تعذر الوصول إلى خادم جوال بي MPAY').slice(0, 140),
      });
    }
  }
  return results;
}

export async function probeJawwalFirebaseEndpoint(params?: {
  databaseUrl?: string;
  firebaseApiKey?: string;
}): Promise<{
  url: string;
  httpStatus: number;
  latencyMs: number;
  reachable: boolean;
  transfersSupported: false;
  summary: string;
}> {
  const safeProbeUrl = resolveJawwalFirebaseProbeUrl(params?.databaseUrl);
  const outboundUrl = new URL(safeProbeUrl.toString());
  const cleanKey = (params?.firebaseApiKey || '').trim();
  if (cleanKey) {
    outboundUrl.searchParams.set('auth', cleanKey);
  }

  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(outboundUrl.toString(), {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'RUKN-WALLET-JAWWAL-PROBE/2026.2',
      },
      signal: controller.signal,
    });
    clearTimeout(timer);
    const latencyMs = Date.now() - started;
    let summary = `استجابة خادم Firebase برمز HTTP ${res.status}`;
    if (res.ok) {
      summary =
        'خادم Firebase RTDB متصل ويستجيب (ملاحظة: التحويلات المالية تتطلب رابط بوابة MPAY HTTPS الرسمي ومفتاح التاجر)';
    } else if (res.status === 401 || res.status === 403) {
      summary =
        'تم الوصول إلى عنوان Firebase RTDB لكنه محمي بقواعد صلاحيات المالك (HTTP ' +
        res.status +
        ') — ولا يُنفّذ هذا العنوان حوالات مالية دون رابط بوابة MPAY الرسمي';
    } else if (res.status === 404) {
      summary = 'تم الوصول إلى نطاق Firebase لكن قاعدة البيانات غير متاحة (HTTP 404)';
    }

    return {
      url: safeProbeUrl.toString(),
      httpStatus: res.status,
      latencyMs,
      reachable: res.status > 0 && res.status < 500,
      transfersSupported: false,
      summary,
    };
  } catch (err) {
    clearTimeout(timer);
    return {
      url: safeProbeUrl.toString(),
      httpStatus: 0,
      latencyMs: Date.now() - started,
      reachable: false,
      transfersSupported: false,
      summary: (err instanceof Error ? err.message : 'تعذر الوصول إلى خادم Firebase RTDB').slice(0, 180),
    };
  }
}

export async function probeExternalWalletApi(
  config: ExternalWalletSecretConfig
): Promise<{ connected: boolean; httpStatus: number; latencyMs: number; error?: string }> {
  const url =
    config.authMode === 'PALPAY_V1'
      ? resolvePalPayEndpointUrl(config.apiEndpoint, PALPAY_V1_ENDPOINTS.getPalPayAccounts)
      : config.authMode === 'JAWWALPAY_MPAY'
      ? config.verifyEndpoint
        ? assertValidExternalHttpsUrl(config.verifyEndpoint)
        : config.mpayWorkflow === 'ACCEPTANCE_IFRAME'
        ? resolveAcceptanceApiUrl(config.apiEndpoint, ACCEPTANCE_PAYMENT_PATHS.authTokens)
        : resolveMpayEndpointUrl(config.apiEndpoint, JAWWALPAY_MPAY_ENDPOINTS.sysConfig)
      : assertValidExternalHttpsUrl(config.verifyEndpoint || config.apiEndpoint);
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);

  try {
    const ts = String(Math.floor(Date.now() / 1000));
    const headers = buildExternalAuthHeaders({
      config,
      bodyJson: '',
      timestampSec: ts,
    });
    const useGet =
      config.authMode === 'PALPAY_V1' ||
      config.authMode === 'JAWWALPAY_MPAY' ||
      Boolean(config.verifyEndpoint);
    const response = await fetch(url.toString(), {
      method: useGet ? 'GET' : 'HEAD',
      headers,
      signal: controller.signal,
    });
    clearTimeout(timer);
    const latencyMs = Date.now() - started;
    const connected = response.status < 500 && response.status !== 401 && response.status !== 403;
    return {
      connected,
      httpStatus: response.status,
      latencyMs,
      error: connected ? undefined : `استجابة خادم المحفظة برمز HTTP ${response.status}`,
    };
  } catch (err) {
    clearTimeout(timer);
    return {
      connected: false,
      httpStatus: 0,
      latencyMs: Date.now() - started,
      error: err instanceof Error ? err.message : 'تعذر الوصول إلى خادم المحفظة الخارجية',
    };
  }
}

export type PalPayVerificationErrorCategory =
  | 'INVALID_PHONE'
  | 'NOT_FOUND'
  | 'SERVICE_UNAVAILABLE'
  | 'VERIFICATION_FAILED';

const ARABIC_DIGITS_MAP: Record<string, string> = {
  '٠': '0',
  '١': '1',
  '٢': '2',
  '٣': '3',
  '٤': '4',
  '٥': '5',
  '٦': '6',
  '٧': '7',
  '٨': '8',
  '٩': '9',
  '۰': '0',
  '۱': '1',
  '۲': '2',
  '۳': '3',
  '۴': '4',
  '۵': '5',
  '۶': '6',
  '۷': '7',
  '۸': '8',
  '۹': '9',
};

export function validatePalPayMobileNumber(raw: string): {
  valid: boolean;
  normalized: string;
  error?: string;
} {
  const mapped = String(raw || '')
    .trim()
    .replace(/[٠-٩۰-۹]/g, (ch) => ARABIC_DIGITS_MAP[ch] ?? ch);
  const stripped = mapped.replace(/[\s\-().]/g, '');
  if (!stripped || !/^\+?\d+$/.test(stripped)) {
    return { valid: false, normalized: '', error: 'يرجى مراجعة رقم الهاتف' };
  }

  let digits = stripped.startsWith('+') ? stripped.slice(1) : stripped;
  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }
  if ((digits.startsWith('970') || digits.startsWith('972')) && digits.length === 12) {
    digits = `0${digits.slice(3)}`;
  } else if ((digits.startsWith('970') || digits.startsWith('972')) && digits.length === 13 && digits[3] === '0') {
    digits = digits.slice(3);
  } else if (digits.length === 9 && digits.startsWith('5')) {
    digits = `0${digits}`;
  }

  // Standard Palestinian mobile numbers (056 / 059 / 05x, 10 digits)
  if (!/^05\d{8}$/.test(digits)) {
    return { valid: false, normalized: '', error: 'يرجى مراجعة رقم الهاتف' };
  }

  return { valid: true, normalized: digits };
}

function isPlaceholderOrPhoneName(candidate: string, mobileHint?: string): boolean {
  const clean = candidate.trim();
  if (clean.length < 2) return true;
  if (/^(true|false|null|undefined|n\/a|none|unknown|ok|verified)$/i.test(clean)) return true;
  const digitsOnly = clean.replace(/[\s\-().+]/g, '');
  if (/^\d+$/.test(digitsOnly)) return true;
  if (mobileHint) {
    const cleanHint = mobileHint.replace(/[\s\-().+]/g, '');
    if (cleanHint && digitsOnly === cleanHint) return true;
  }
  return false;
}

export function extractPalPayBeneficiaryDetails(
  parsed: Record<string, unknown>,
  mobileHint?: string
): {
  nameAvailable: boolean;
  verifiedName: string;
  destinationLabel: string;
  accountStatus: string;
  explicitNotFound: boolean;
} {
  const candidates: Array<Record<string, unknown>> = [parsed];
  const nestedKeys = ['result', 'data', 'account', 'beneficiary', 'customer', 'receiver', 'payload'] as const;
  for (const key of nestedKeys) {
    const v = parsed[key];
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      candidates.push(v as Record<string, unknown>);
      const inner = v as Record<string, unknown>;
      for (const subKey of nestedKeys) {
        const sv = inner[subKey];
        if (sv && typeof sv === 'object' && !Array.isArray(sv)) {
          candidates.push(sv as Record<string, unknown>);
        }
      }
    }
  }

  const nameFields = [
    'beneficiaryName',
    'customerName',
    'accountHolderName',
    'holderName',
    'receiverName',
    'recipientName',
    'ownerName',
    'accountName',
    'accountTitle',
    'fullName',
    'arabicName',
    'clientName',
    'displayName',
    'userName',
    'name',
  ] as const;

  let verifiedName = '';
  for (const obj of candidates) {
    for (const f of nameFields) {
      const val = obj[f];
      if (typeof val === 'string' && !isPlaceholderOrPhoneName(val, mobileHint)) {
        verifiedName = val.trim().slice(0, 140);
        break;
      }
    }
    if (verifiedName) break;
    // Combine firstName + lastName only if both/one genuine text fields exist on the server object
    const fn = typeof obj.firstName === 'string' ? obj.firstName.trim() : '';
    const mn = typeof obj.middleName === 'string' ? obj.middleName.trim() : '';
    const ln = typeof obj.lastName === 'string' ? obj.lastName.trim() : '';
    const combined = [fn, mn, ln].filter(Boolean).join(' ').trim();
    if (combined && !isPlaceholderOrPhoneName(combined, mobileHint)) {
      verifiedName = combined.slice(0, 140);
      break;
    }
  }

  const destFields = [
    'destinationName',
    'destinationTitle',
    'destinationLabel',
    'bankName',
    'walletName',
    'providerName',
    'destination',
  ] as const;
  let destinationLabel = '';
  for (const obj of candidates) {
    for (const df of destFields) {
      const val = obj[df];
      if (typeof val === 'string' && val.trim().length >= 2) {
        destinationLabel = val.trim().slice(0, 140);
        break;
      }
    }
    if (destinationLabel) break;
  }

  let accountStatus = '';
  let explicitNotFound = false;
  for (const obj of candidates) {
    if (obj.exists === false || obj.found === false || obj.isValid === false || obj.accountExists === false) {
      explicitNotFound = true;
    }
    if (!accountStatus && typeof obj.status === 'string' && obj.status.trim()) {
      accountStatus = obj.status.trim().slice(0, 48);
    }
  }

  return {
    nameAvailable: Boolean(verifiedName),
    verifiedName,
    destinationLabel,
    accountStatus,
    explicitNotFound,
  };
}

export function classifyPalPayVerificationError(params: {
  httpStatus: number;
  parsed?: Record<string, unknown>;
  fallbackMessage?: string;
}): { category: PalPayVerificationErrorCategory; message: string } {
  const rawErr =
    (typeof params.parsed?.message === 'string' && params.parsed.message) ||
    (typeof params.parsed?.errorDescription === 'string' && params.parsed.errorDescription) ||
    (typeof params.parsed?.error === 'string' && params.parsed.error) ||
    params.fallbackMessage ||
    '';
  const lower = rawErr.toLowerCase();

  if (params.httpStatus === 0 || params.httpStatus >= 500) {
    return {
      category: 'SERVICE_UNAVAILABLE',
      message: 'خدمة التحقق غير متاحة حاليًا',
    };
  }
  if (
    params.httpStatus === 404 ||
    lower.includes('not found') ||
    lower.includes('does not exist') ||
    lower.includes('no account') ||
    lower.includes('غير موجود') ||
    lower.includes('لم يتم العثور')
  ) {
    return {
      category: 'NOT_FOUND',
      message: 'لم يتم العثور على حساب لهذا الرقم',
    };
  }
  if (lower.includes('mobile') && (lower.includes('invalid') || lower.includes('format'))) {
    return {
      category: 'INVALID_PHONE',
      message: 'يرجى مراجعة رقم الهاتف',
    };
  }
  return {
    category: 'VERIFICATION_FAILED',
    message: rawErr ? `تعذر التحقق من الحساب: ${String(rawErr).slice(0, 180)}` : 'تعذر التحقق من الحساب',
  };
}

export async function verifyExternalRecipientViaApi(params: {
  config: ExternalWalletSecretConfig;
  recipientIdentifier: string;
  currency: string;
  bankNumber?: string;
  destinationCode?: string;
  useSwitch?: boolean;
}): Promise<{
  verified: boolean;
  nameAvailable: boolean;
  httpStatus: number;
  latencyMs: number;
  recipientLabel?: string;
  destinationLabel?: string;
  bankNumber?: string;
  destinationCode?: string;
  useSwitch?: boolean;
  rawStatus?: string;
  errorCategory?: PalPayVerificationErrorCategory;
  error?: string;
}> {
  const isPalPayV1 = params.config.authMode === 'PALPAY_V1';
  const isJawwalMpay = params.config.authMode === 'JAWWALPAY_MPAY';
  const bankNumber = (params.bankNumber || '89').trim() || '89';
  const destinationCode = (params.destinationCode || '').trim();
  const useSwitch = params.useSwitch ?? true;

  let normalizedIdentifier = params.recipientIdentifier.trim();
  if (isPalPayV1 && !/^PPY-/i.test(normalizedIdentifier)) {
    const phoneCheck = validatePalPayMobileNumber(normalizedIdentifier);
    if (!phoneCheck.valid) {
      return {
        verified: false,
        nameAvailable: false,
        httpStatus: 400,
        latencyMs: 0,
        errorCategory: 'INVALID_PHONE',
        error: phoneCheck.error || 'يرجى مراجعة رقم الهاتف',
      };
    }
    normalizedIdentifier = phoneCheck.normalized;
  }

  const targetUrl = isPalPayV1
    ? params.config.verifyEndpoint
      ? assertValidExternalHttpsUrl(params.config.verifyEndpoint)
      : resolvePalPayEndpointUrl(params.config.apiEndpoint, PALPAY_V1_ENDPOINTS.checkPayToFriend)
    : isJawwalMpay
    ? params.config.verifyEndpoint
      ? assertValidExternalHttpsUrl(params.config.verifyEndpoint)
      : resolveMpayEndpointUrl(params.config.apiEndpoint, JAWWALPAY_MPAY_ENDPOINTS.verifyMobile)
    : assertValidExternalHttpsUrl(params.config.verifyEndpoint || params.config.apiEndpoint);

  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);

  try {
    const ts = String(Math.floor(Date.now() / 1000));
    if (isPalPayV1 || isJawwalMpay || params.config.verifyEndpoint) {
      const payloadObj = isPalPayV1
        ? {
            bankNumber,
            mobileNumber: normalizedIdentifier,
            useSwitch,
            destinationCode,
          }
        : {
            recipientIdentifier: normalizedIdentifier,
            mobileNumber: normalizedIdentifier,
            mobile: normalizedIdentifier,
            accountNumber: normalizedIdentifier,
            receiverAccount: normalizedIdentifier,
            currency: params.currency,
            ...(isJawwalMpay ? { gateway: 'MPAY', operation: 'VERIFY_MOBILE' } : {}),
            sourceSystem: 'RUKN_WALLET',
          };
      const payload = JSON.stringify(payloadObj);
      const headers = buildExternalAuthHeaders({
        config: params.config,
        bodyJson: payload,
        timestampSec: ts,
      });
      const res = await fetch(targetUrl.toString(), {
        method: 'POST',
        headers,
        body: payload,
        signal: controller.signal,
      });
      clearTimeout(timer);
      const latencyMs = Date.now() - started;
      const parsedBody = safeParseJsonRecord(await res.text());
      const apiSuccess = parsedBody.success !== false;

      if (isPalPayV1) {
        const details = extractPalPayBeneficiaryDetails(parsedBody, normalizedIdentifier);
        if (!res.ok || !apiSuccess || details.explicitNotFound) {
          const classified = details.explicitNotFound
            ? { category: 'NOT_FOUND' as const, message: 'لم يتم العثور على حساب لهذا الرقم' }
            : classifyPalPayVerificationError({ httpStatus: res.status, parsed: parsedBody });
          return {
            verified: false,
            nameAvailable: false,
            httpStatus: res.status,
            latencyMs,
            bankNumber,
            destinationCode,
            useSwitch,
            errorCategory: classified.category,
            error: classified.message,
          };
        }

        // Strict honesty: NEVER fall back to normalizedIdentifier as recipientLabel
        return {
          verified: true,
          nameAvailable: details.nameAvailable,
          httpStatus: res.status,
          latencyMs,
          recipientLabel: details.verifiedName,
          destinationLabel: details.destinationLabel,
          bankNumber,
          destinationCode,
          useSwitch,
          rawStatus: details.accountStatus || 'VERIFIED',
        };
      }

      if (!res.ok || !apiSuccess) {
        return {
          verified: false,
          nameAvailable: false,
          httpStatus: res.status,
          latencyMs,
          error: String(
            parsedBody.error ||
              parsedBody.message ||
              (parsedBody.error && typeof parsedBody.error === 'object'
                ? JSON.stringify(parsedBody.error)
                : '') ||
              `رفض خادم المحفظة فحص الحساب برمز ${res.status}`
          ).slice(0, 280),
        };
      }

      const resultObj =
        parsedBody.result && typeof parsedBody.result === 'object'
          ? (parsedBody.result as Record<string, unknown>)
          : parsedBody;

      const label =
        (typeof resultObj.recipientName === 'string' && resultObj.recipientName) ||
        (typeof resultObj.fullName === 'string' && resultObj.fullName) ||
        (typeof resultObj.clientName === 'string' && resultObj.clientName) ||
        (typeof resultObj.name === 'string' && resultObj.name) ||
        (typeof resultObj.holderName === 'string' && resultObj.holderName) ||
        '';

      return {
        verified: true,
        nameAvailable: Boolean(label && !isPlaceholderOrPhoneName(label, normalizedIdentifier)),
        httpStatus: res.status,
        latencyMs,
        recipientLabel: label ? String(label).slice(0, 140) : '',
        rawStatus: String(resultObj.status || 'VERIFIED'),
      };
    }

    const headers = buildExternalAuthHeaders({
      config: params.config,
      bodyJson: '',
      timestampSec: ts,
    });
    const res = await fetch(targetUrl.toString(), {
      method: 'HEAD',
      headers,
      signal: controller.signal,
    });
    clearTimeout(timer);
    const latencyMs = Date.now() - started;
    const reachable = res.status < 500 && res.status !== 401 && res.status !== 403;
    return {
      verified: reachable,
      nameAvailable: false,
      httpStatus: res.status,
      latencyMs,
      recipientLabel: '',
      rawStatus: reachable ? 'API_BRIDGE_READY' : 'AUTH_OR_SERVER_ERROR',
      error: reachable ? undefined : `تعذر تأكيد جاهزية بوابة المحفظة الخارجية (HTTP ${res.status})`,
    };
  } catch (err) {
    clearTimeout(timer);
    return {
      verified: false,
      nameAvailable: false,
      httpStatus: 0,
      latencyMs: Date.now() - started,
      errorCategory: 'SERVICE_UNAVAILABLE',
      error: isPalPayV1
        ? 'خدمة التحقق غير متاحة حاليًا'
        : err instanceof Error
        ? err.message
        : 'فشل الاتصال بواجهة المحفظة الخارجية',
    };
  }
}

export async function dispatchExternalWalletTransfer(params: {
  config: ExternalWalletSecretConfig;
  referenceNumber: string;
  idempotencyKey: string;
  senderAccountNumber: string;
  senderName: string;
  recipientIdentifier: string;
  amountMinor: number;
  amountFormatted: string;
  currency: string;
  note?: string;
  bankNumber?: string;
  destinationCode?: string;
  useSwitch?: boolean;
}): Promise<{
  accepted: boolean;
  httpStatus: number;
  latencyMs: number;
  externalTxId: string;
  error?: string;
}> {
  const started = Date.now();
  const isPalPayV1 = params.config.authMode === 'PALPAY_V1';
  const isJawwalMpay = params.config.authMode === 'JAWWALPAY_MPAY';

  // If PALPAY_V1 is selected, execute two-phase preTransfer -> confirmTransfer (or PayToFriend flow)
  if (isPalPayV1) {
    const useDirect = params.config.palpayTransferMode === 'DIRECT_TRANSFER';
    const preUrl = resolvePalPayEndpointUrl(
      params.config.apiEndpoint,
      useDirect ? PALPAY_V1_ENDPOINTS.preTransfer : PALPAY_V1_ENDPOINTS.prePayToFriend
    );
    const confirmUrl = resolvePalPayEndpointUrl(
      params.config.apiEndpoint,
      useDirect ? PALPAY_V1_ENDPOINTS.confirmTransfer : PALPAY_V1_ENDPOINTS.confirmPayToFriend
    );

    const prePayloadObj = {
      sourceSystem: 'RUKN_WALLET',
      referenceNumber: params.referenceNumber,
      idempotencyKey: params.idempotencyKey,
      senderAccountNumber: params.senderAccountNumber,
      recipientIdentifier: params.recipientIdentifier,
      mobileNumber: params.recipientIdentifier,
      receiverAccount: params.recipientIdentifier,
      bankNumber: (params.bankNumber || '89').trim() || '89',
      destinationCode: (params.destinationCode || '').trim(),
      useSwitch: params.useSwitch ?? true,
      amount: Number(params.amountFormatted),
      amountMinor: params.amountMinor,
      currency: params.currency,
      note: params.note || '',
    };
    const prePayload = JSON.stringify(prePayloadObj);

    const controller1 = new AbortController();
    const timer1 = setTimeout(() => controller1.abort(), 10000);
    let transferToken = '';

    try {
      const ts1 = String(Math.floor(Date.now() / 1000));
      const preRes = await fetch(preUrl.toString(), {
        method: 'POST',
        headers: buildExternalAuthHeaders({
          config: params.config,
          bodyJson: prePayload,
          timestampSec: ts1,
          idempotencyKey: `${params.idempotencyKey}_pre`,
        }),
        body: prePayload,
        signal: controller1.signal,
      });
      clearTimeout(timer1);
      const preParsed = safeParseJsonRecord(await preRes.text());
      const preSuccess = preParsed.success !== false;

      if (!preRes.ok || !preSuccess) {
        return {
          accepted: false,
          httpStatus: preRes.status,
          latencyMs: Date.now() - started,
          externalTxId: '',
          error: String(
            preParsed.error ||
              preParsed.message ||
              `رفض خادم بال بي مرحلة التجهيز (${useDirect ? 'preTransfer' : 'prePayToFriendTransfer'} · HTTP ${preRes.status})`
          ).slice(0, 280),
        };
      }

      const preResult =
        preParsed.result && typeof preParsed.result === 'object'
          ? (preParsed.result as Record<string, unknown>)
          : preParsed;
      transferToken = String(
        preResult.transferToken || preResult.token || preParsed.transferToken || ''
      ).trim();
    } catch (err) {
      clearTimeout(timer1);
      return {
        accepted: false,
        httpStatus: 0,
        latencyMs: Date.now() - started,
        externalTxId: '',
        error: (err instanceof Error ? err.message : 'فشل الاتصال بمرحلة التجهيز في بال بي').slice(0, 280),
      };
    }

    const confirmPayload = JSON.stringify({
      ...prePayloadObj,
      ...(transferToken ? { transferToken } : {}),
      timestamp: new Date().toISOString(),
    });

    const controller2 = new AbortController();
    const timer2 = setTimeout(() => controller2.abort(), 12000);

    try {
      const ts2 = String(Math.floor(Date.now() / 1000));
      const confirmRes = await fetch(confirmUrl.toString(), {
        method: 'POST',
        headers: buildExternalAuthHeaders({
          config: params.config,
          bodyJson: confirmPayload,
          timestampSec: ts2,
          idempotencyKey: params.idempotencyKey,
        }),
        body: confirmPayload,
        signal: controller2.signal,
      });
      clearTimeout(timer2);
      const latencyMs = Date.now() - started;
      const parsed = safeParseJsonRecord(await confirmRes.text());
      const okFlag = parsed.success !== false;

      if (!confirmRes.ok || !okFlag) {
        return {
          accepted: false,
          httpStatus: confirmRes.status,
          latencyMs,
          externalTxId: '',
          error: String(
            parsed.error ||
              parsed.message ||
              `رفض خادم بال بي تأكيد الحوالة (${useDirect ? 'confirmTransfer' : 'confirmPayToFriendTransfer'} · HTTP ${confirmRes.status})`
          ).slice(0, 280),
        };
      }

      const resultObj =
        parsed.result && typeof parsed.result === 'object'
          ? (parsed.result as Record<string, unknown>)
          : parsed;
      const externalTxId = String(
        resultObj.transactionId ||
          resultObj.transId ||
          resultObj.referenceNumber ||
          resultObj.reference ||
          resultObj.id ||
          parsed.transactionId ||
          `PPY-${params.referenceNumber}`
      ).slice(0, 128);

      return {
        accepted: true,
        httpStatus: confirmRes.status,
        latencyMs,
        externalTxId,
      };
    } catch (err) {
      clearTimeout(timer2);
      return {
        accepted: false,
        httpStatus: 0,
        latencyMs: Date.now() - started,
        externalTxId: '',
        error: (err instanceof Error ? err.message : 'انتهت مهلة تأكيد التحويل لدى خادم بال بي').slice(0, 280),
      };
    }
  }

  // If JAWWALPAY_MPAY is selected, execute two-phase InitiatePayment / CreatePayment -> ConfirmPayment
  if (isJawwalMpay) {
    const useCreate = params.config.mpayWorkflow === 'CREATE_CONFIRM';
    const phase1Op = useCreate ? JAWWALPAY_MPAY_ENDPOINTS.createPayment : JAWWALPAY_MPAY_ENDPOINTS.initiatePayment;
    const phase1Url = resolveMpayEndpointUrl(params.config.apiEndpoint, phase1Op);
    const confirmUrl = resolveMpayEndpointUrl(params.config.apiEndpoint, JAWWALPAY_MPAY_ENDPOINTS.confirmPayment);

    const phase1Obj = {
      sourceSystem: 'RUKN_WALLET',
      gateway: 'MPAY',
      referenceNumber: params.referenceNumber,
      idempotencyKey: params.idempotencyKey,
      ...(params.config.merchantId ? { merchantId: params.config.merchantId } : {}),
      senderAccountNumber: params.senderAccountNumber,
      senderName: params.senderName,
      recipientIdentifier: params.recipientIdentifier,
      mobileNumber: params.recipientIdentifier,
      amount: Number(params.amountFormatted),
      amountMinor: params.amountMinor,
      currency: params.currency,
      note: params.note || '',
    };
    const phase1Json = JSON.stringify(phase1Obj);

    const c1 = new AbortController();
    const t1 = setTimeout(() => c1.abort(), 10000);
    let paymentToken = '';
    let remoteOrderId = '';

    try {
      const ts1 = String(Math.floor(Date.now() / 1000));
      const p1Res = await fetch(phase1Url.toString(), {
        method: 'POST',
        headers: buildExternalAuthHeaders({
          config: params.config,
          bodyJson: phase1Json,
          timestampSec: ts1,
          idempotencyKey: `${params.idempotencyKey}_init`,
        }),
        body: phase1Json,
        signal: c1.signal,
      });
      clearTimeout(t1);
      const p1Parsed = safeParseJsonRecord(await p1Res.text());
      const p1Ok = p1Parsed.success !== false;

      if (!p1Res.ok || !p1Ok) {
        return {
          accepted: false,
          httpStatus: p1Res.status,
          latencyMs: Date.now() - started,
          externalTxId: '',
          error: String(
            p1Parsed.error ||
              p1Parsed.message ||
              `رفضت بوابة جوال بي MPAY مرحلة التجهيز (${useCreate ? 'CreatePayment' : 'InitiatePayment'} · HTTP ${p1Res.status})`
          ).slice(0, 280),
        };
      }

      const p1Result =
        p1Parsed.result && typeof p1Parsed.result === 'object'
          ? (p1Parsed.result as Record<string, unknown>)
          : p1Parsed;
      paymentToken = String(
        p1Result.paymentToken || p1Result.token || p1Parsed.paymentToken || ''
      ).trim();
      remoteOrderId = String(
        p1Result.orderId || p1Result.paymentId || p1Result.transactionId || ''
      ).trim();
    } catch (err) {
      clearTimeout(t1);
      return {
        accepted: false,
        httpStatus: 0,
        latencyMs: Date.now() - started,
        externalTxId: '',
        error: (err instanceof Error ? err.message : 'فشل الاتصال بمرحلة التجهيز في بوابة جوال بي MPAY').slice(0, 280),
      };
    }

    const confirmJson = JSON.stringify({
      ...phase1Obj,
      ...(paymentToken ? { paymentToken } : {}),
      ...(remoteOrderId ? { orderId: remoteOrderId, paymentId: remoteOrderId } : {}),
      timestamp: new Date().toISOString(),
    });

    const c2 = new AbortController();
    const t2 = setTimeout(() => c2.abort(), 12000);

    try {
      const ts2 = String(Math.floor(Date.now() / 1000));
      const p2Res = await fetch(confirmUrl.toString(), {
        method: 'POST',
        headers: buildExternalAuthHeaders({
          config: params.config,
          bodyJson: confirmJson,
          timestampSec: ts2,
          idempotencyKey: params.idempotencyKey,
        }),
        body: confirmJson,
        signal: c2.signal,
      });
      clearTimeout(t2);
      const latencyMs = Date.now() - started;
      const p2Parsed = safeParseJsonRecord(await p2Res.text());
      const p2Ok = p2Parsed.success !== false;

      if (!p2Res.ok || !p2Ok) {
        return {
          accepted: false,
          httpStatus: p2Res.status,
          latencyMs,
          externalTxId: '',
          error: String(
            p2Parsed.error ||
              p2Parsed.message ||
              `رفضت بوابة جوال بي MPAY تأكيد الدفع (ConfirmPayment · HTTP ${p2Res.status})`
          ).slice(0, 280),
        };
      }

      const p2Result =
        p2Parsed.result && typeof p2Parsed.result === 'object'
          ? (p2Parsed.result as Record<string, unknown>)
          : p2Parsed;
      const externalTxId = String(
        p2Result.transactionId ||
          p2Result.paymentId ||
          p2Result.referenceNumber ||
          p2Result.id ||
          remoteOrderId ||
          `JWP-MPAY-${params.referenceNumber}`
      ).slice(0, 128);

      return {
        accepted: true,
        httpStatus: p2Res.status,
        latencyMs,
        externalTxId,
      };
    } catch (err) {
      clearTimeout(t2);
      return {
        accepted: false,
        httpStatus: 0,
        latencyMs: Date.now() - started,
        externalTxId: '',
        error: (err instanceof Error ? err.message : 'انتهت مهلة ConfirmPayment لدى بوابة جوال بي MPAY').slice(0, 280),
      };
    }
  }

  // Standard direct REST HTTPS call (BEARER / API_KEY_HEADER / HMAC_SHA256)
  const url = assertValidExternalHttpsUrl(params.config.apiEndpoint);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);

  const payload = JSON.stringify({
    sourceSystem: 'RUKN_WALLET',
    referenceNumber: params.referenceNumber,
    idempotencyKey: params.idempotencyKey,
    ...(params.config.merchantId ? { merchantId: params.config.merchantId } : {}),
    sender: {
      accountNumber: params.senderAccountNumber,
      displayName: params.senderName,
    },
    recipient: {
      walletIdentifier: params.recipientIdentifier,
    },
    amountMinor: params.amountMinor,
    amount: params.amountFormatted,
    currency: params.currency,
    note: params.note || '',
    timestamp: new Date().toISOString(),
  });

  try {
    const ts = String(Math.floor(Date.now() / 1000));
    const headers = buildExternalAuthHeaders({
      config: params.config,
      bodyJson: payload,
      timestampSec: ts,
      idempotencyKey: params.idempotencyKey,
    });

    const response = await fetch(url.toString(), {
      method: 'POST',
      headers,
      body: payload,
      signal: controller.signal,
    });
    clearTimeout(timer);
    const latencyMs = Date.now() - started;
    const parsed = safeParseJsonRecord(await response.text());
    const okFlag = parsed.success !== false;

    if (!response.ok || !okFlag) {
      const apiMsg =
        (typeof parsed.error === 'string' && parsed.error) ||
        (typeof parsed.message === 'string' && parsed.message) ||
        `رفضت بوابة المحفظة الخارجية التحويل عبر API (HTTP ${response.status})`;
      return {
        accepted: false,
        httpStatus: response.status,
        latencyMs,
        externalTxId: '',
        error: String(apiMsg).slice(0, 280),
      };
    }

    const resultObj =
      parsed.result && typeof parsed.result === 'object'
        ? (parsed.result as Record<string, unknown>)
        : parsed;
    const txPrefix = params.config.railId === 'rail_jawwalpay' ? 'JWP' : 'PPY';
    const externalTxId = String(
      resultObj.transactionId ||
        resultObj.externalTxId ||
        resultObj.reference ||
        resultObj.id ||
        parsed.transactionId ||
        parsed.externalTxId ||
        `${txPrefix}-${params.referenceNumber}`
    ).slice(0, 128);

    return {
      accepted: true,
      httpStatus: response.status,
      latencyMs,
      externalTxId,
    };
  } catch (err) {
    clearTimeout(timer);
    return {
      accepted: false,
      httpStatus: 0,
      latencyMs: Date.now() - started,
      externalTxId: '',
      error: (err instanceof Error ? err.message : 'انتهت مهلة الاتصال بخادم المحفظة الخارجية').slice(0, 280),
    };
  }
}

export async function executeJawwalMpayOperation(params: {
  config: ExternalWalletSecretConfig;
  operationSymbol: string;
  payload?: Record<string, unknown>;
  idempotencyKey?: string;
}): Promise<{
  ok: boolean;
  operation: string;
  httpStatus: number;
  latencyMs: number;
  data?: Record<string, unknown>;
  error?: string;
}> {
  const mappedPath = JAWWALPAY_MPAY_OPERATION_MAP[params.operationSymbol];
  if (!mappedPath) {
    throw new Error('عملية MPAY المطلوبة غير مدرجة ضمن القائمة المعتمدة');
  }
  const targetUrl = resolveMpayEndpointUrl(params.config.apiEndpoint, mappedPath);
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);

  const isGetOp =
    params.operationSymbol === 'SYS_CONFIG_API' ||
    params.operationSymbol === 'GetOpenInvoices' ||
    params.operationSymbol === 'PAYMENT_DETAILS';
  const bodyJson = isGetOp
    ? ''
    : JSON.stringify({
        ...(params.payload || {}),
        gateway: 'MPAY',
        operation: params.operationSymbol,
        sourceSystem: 'RUKN_WALLET',
        ...(params.config.merchantId ? { merchantId: params.config.merchantId } : {}),
      });

  try {
    const ts = String(Math.floor(Date.now() / 1000));
    const headers = buildExternalAuthHeaders({
      config: { ...params.config, authMode: 'JAWWALPAY_MPAY' },
      bodyJson,
      timestampSec: ts,
      idempotencyKey: params.idempotencyKey,
    });
    const res = await fetch(targetUrl.toString(), {
      method: isGetOp ? 'GET' : 'POST',
      headers,
      ...(isGetOp ? {} : { body: bodyJson }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    const latencyMs = Date.now() - started;
    const parsed = safeParseJsonRecord(await res.text());
    const okFlag = res.ok && parsed.success !== false;

    return {
      ok: okFlag,
      operation: params.operationSymbol,
      httpStatus: res.status,
      latencyMs,
      data: parsed,
      error: okFlag
        ? undefined
        : String(parsed.error || parsed.message || `استجابة MPAY (${params.operationSymbol}) برمز HTTP ${res.status}`).slice(0, 280),
    };
  } catch (err) {
    clearTimeout(timer);
    return {
      ok: false,
      operation: params.operationSymbol,
      httpStatus: 0,
      latencyMs: Date.now() - started,
      error: (err instanceof Error ? err.message : 'فشل الاتصال ببوابة جوال بي MPAY').slice(0, 280),
    };
  }
}

export async function probeAcceptanceIframeGateway(params: {
  baseUrl: string;
  iframeId: string;
}): Promise<{
  canonicalPathTemplate: string;
  resolvedPathPattern: string;
  authEndpointUrl: string;
  results: Array<{
    endpoint: string;
    url: string;
    httpStatus: number;
    latencyMs: number;
    reachable: boolean;
    summary: string;
  }>;
}> {
  const cleanIframeId = (params.iframeId || '').trim();
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(cleanIframeId)) {
    throw new Error('معرف الإطار IframeID غير صالح (يسمح بالأحرف والأرقام والشرطة فقط)');
  }
  const authUrl = resolveAcceptanceApiUrl(params.baseUrl, ACCEPTANCE_PAYMENT_PATHS.authTokens);
  const iframeBaseUrl = new URL(
    `${authUrl.origin}/api/acceptance/iframes/${encodeURIComponent(cleanIframeId)}`
  );
  const resolvedPathPattern = `${iframeBaseUrl.toString()}?payment_token={PaymentKey}`;

  const probes = [
    { endpoint: ACCEPTANCE_PAYMENT_PATHS.authTokens, url: authUrl.toString(), method: 'HEAD' as const },
    { endpoint: `/api/acceptance/iframes/${cleanIframeId}`, url: iframeBaseUrl.toString(), method: 'GET' as const },
  ];

  const results: Array<{
    endpoint: string;
    url: string;
    httpStatus: number;
    latencyMs: number;
    reachable: boolean;
    summary: string;
  }> = [];

  for (const p of probes) {
    const started = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    try {
      const res = await fetch(p.url, {
        method: p.method,
        headers: {
          Accept: 'application/json, text/html',
          'User-Agent': 'RUKN-WALLET-ACCEPTANCE-PROBE/2026.2',
        },
        signal: controller.signal,
      });
      clearTimeout(timer);
      results.push({
        endpoint: p.endpoint,
        url: p.url,
        httpStatus: res.status,
        latencyMs: Date.now() - started,
        reachable: res.status > 0 && res.status < 500,
        summary: res.ok
          ? 'المسار متاح ويستجيب عبر HTTPS'
          : `استجاب الخادم برمز HTTP ${res.status}`,
      });
    } catch (err) {
      clearTimeout(timer);
      results.push({
        endpoint: p.endpoint,
        url: p.url,
        httpStatus: 0,
        latencyMs: Date.now() - started,
        reachable: false,
        summary: (err instanceof Error ? err.message : 'تعذر الوصول إلى مسار الدفع').slice(0, 140),
      });
    }
  }

  return {
    canonicalPathTemplate: ACCEPTANCE_PAYMENT_PATHS.iframePathTemplate,
    resolvedPathPattern,
    authEndpointUrl: authUrl.toString(),
    results,
  };
}

export async function createAcceptancePaymentSession(params: {
  config: ExternalWalletSecretConfig;
  iframeId: string;
  integrationId: string;
  amountMinor: number;
  currency: string;
  merchantOrderId: string;
  customerEmail?: string;
  customerPhone?: string;
  customerFirstName?: string;
  customerLastName?: string;
}): Promise<{
  ok: boolean;
  orderId?: string;
  iframeUrl?: string;
  pathTemplate: string;
  httpStatus: number;
  latencyMs: number;
  error?: string;
}> {
  const started = Date.now();
  const cleanIframeId = (params.iframeId || '').trim();
  const cleanIntegrationId = (params.integrationId || '').trim();
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(cleanIframeId)) {
    throw new Error('معرف الإطار IframeID مطلوب وبصيغة صالحة');
  }
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(cleanIntegrationId)) {
    throw new Error('معرف التكامل Integration ID مطلوب وبصيغة صالحة');
  }
  if (!Number.isSafeInteger(params.amountMinor) || params.amountMinor <= 0) {
    throw new Error('قيمة الدفع يجب أن تكون موجبة');
  }

  const authUrl = resolveAcceptanceApiUrl(params.config.apiEndpoint, ACCEPTANCE_PAYMENT_PATHS.authTokens);
  const ordersUrl = resolveAcceptanceApiUrl(params.config.apiEndpoint, ACCEPTANCE_PAYMENT_PATHS.ecommerceOrders);
  const paymentKeysUrl = resolveAcceptanceApiUrl(params.config.apiEndpoint, ACCEPTANCE_PAYMENT_PATHS.paymentKeys);

  // Step 1: POST /api/auth/tokens -> { token }
  const c1 = new AbortController();
  const t1 = setTimeout(() => c1.abort(), 9000);
  let authToken = '';
  try {
    const r1 = await fetch(authUrl.toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ api_key: params.config.apiKey }),
      signal: c1.signal,
    });
    clearTimeout(t1);
    const j1 = safeParseJsonRecord(await r1.text());
    authToken = typeof j1.token === 'string' ? j1.token.trim() : '';
    if (!r1.ok || !authToken) {
      return {
        ok: false,
        pathTemplate: ACCEPTANCE_PAYMENT_PATHS.iframePathTemplate,
        httpStatus: r1.status,
        latencyMs: Date.now() - started,
        error: String(j1.detail || j1.message || j1.error || `فشل مصادقة بوابة الدفع (/api/auth/tokens · HTTP ${r1.status})`).slice(0, 260),
      };
    }
  } catch (err) {
    clearTimeout(t1);
    return {
      ok: false,
      pathTemplate: ACCEPTANCE_PAYMENT_PATHS.iframePathTemplate,
      httpStatus: 0,
      latencyMs: Date.now() - started,
      error: (err instanceof Error ? err.message : 'تعذر الاتصال بنقطة /api/auth/tokens').slice(0, 260),
    };
  }

  // Step 2: POST /api/ecommerce/orders -> { id }
  const c2 = new AbortController();
  const t2 = setTimeout(() => c2.abort(), 9000);
  let orderId = '';
  try {
    const r2 = await fetch(ordersUrl.toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        auth_token: authToken,
        delivery_needed: false,
        amount_cents: String(params.amountMinor),
        currency: params.currency,
        merchant_order_id: params.merchantOrderId,
        items: [],
      }),
      signal: c2.signal,
    });
    clearTimeout(t2);
    const j2 = safeParseJsonRecord(await r2.text());
    orderId = j2.id !== undefined && j2.id !== null ? String(j2.id).trim() : '';
    if (!r2.ok || !orderId) {
      return {
        ok: false,
        pathTemplate: ACCEPTANCE_PAYMENT_PATHS.iframePathTemplate,
        httpStatus: r2.status,
        latencyMs: Date.now() - started,
        error: String(j2.detail || j2.message || j2.error || `فشل تسجيل طلب الدفع (/api/ecommerce/orders · HTTP ${r2.status})`).slice(0, 260),
      };
    }
  } catch (err) {
    clearTimeout(t2);
    return {
      ok: false,
      pathTemplate: ACCEPTANCE_PAYMENT_PATHS.iframePathTemplate,
      httpStatus: 0,
      latencyMs: Date.now() - started,
      error: (err instanceof Error ? err.message : 'تعذر الاتصال بنقطة /api/ecommerce/orders').slice(0, 260),
    };
  }

  // Step 3: POST /api/acceptance/payment_keys -> { token: PaymentKey }
  const c3 = new AbortController();
  const t3 = setTimeout(() => c3.abort(), 10000);
  try {
    const r3 = await fetch(paymentKeysUrl.toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        auth_token: authToken,
        amount_cents: String(params.amountMinor),
        expiration: 3600,
        order_id: orderId,
        billing_data: {
          apartment: 'NA',
          email: params.customerEmail || 'citizen@rukn-wallet.ps',
          floor: 'NA',
          first_name: params.customerFirstName || 'RUKN',
          street: 'NA',
          building: 'NA',
          phone_number: params.customerPhone || '+970590000000',
          shipping_method: 'NA',
          postal_code: 'NA',
          city: 'Ramallah',
          country: 'PS',
          last_name: params.customerLastName || 'Wallet',
          state: 'NA',
        },
        currency: params.currency,
        integration_id: Number.isFinite(Number(cleanIntegrationId))
          ? Number(cleanIntegrationId)
          : cleanIntegrationId,
      }),
      signal: c3.signal,
    });
    clearTimeout(t3);
    const j3 = safeParseJsonRecord(await r3.text());
    const paymentKey = typeof j3.token === 'string' ? j3.token.trim() : '';
    const latencyMs = Date.now() - started;
    if (!r3.ok || !paymentKey) {
      return {
        ok: false,
        orderId,
        pathTemplate: ACCEPTANCE_PAYMENT_PATHS.iframePathTemplate,
        httpStatus: r3.status,
        latencyMs,
        error: String(j3.detail || j3.message || j3.error || `فشل إصدار مفتاح الدفع (/api/acceptance/payment_keys · HTTP ${r3.status})`).slice(0, 260),
      };
    }

    const iframeUrl = buildAcceptanceIframePaymentUrl({
      baseUrl: params.config.apiEndpoint,
      iframeId: cleanIframeId,
      paymentKey,
    });

    return {
      ok: true,
      orderId,
      iframeUrl: iframeUrl.toString(),
      pathTemplate: ACCEPTANCE_PAYMENT_PATHS.iframePathTemplate,
      httpStatus: r3.status,
      latencyMs,
    };
  } catch (err) {
    clearTimeout(t3);
    return {
      ok: false,
      orderId,
      pathTemplate: ACCEPTANCE_PAYMENT_PATHS.iframePathTemplate,
      httpStatus: 0,
      latencyMs: Date.now() - started,
      error: (err instanceof Error ? err.message : 'تعذر الاتصال بنقطة /api/acceptance/payment_keys').slice(0, 260),
    };
  }
}

