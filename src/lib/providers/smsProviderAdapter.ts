export type MessagingServiceType = 'SMS' | 'OTP' | 'WHATSAPP' | 'MULTI';
export type MessagingHttpMethod = 'GET' | 'POST';
export type MessagingAuthType =
  | 'TWEETSMS_V1'
  | 'API_KEY_QUERY'
  | 'API_KEY_HEADER'
  | 'BEARER'
  | 'BASIC'
  | 'HMAC_SHA256';
export type MessagingContentType = 'application/json' | 'application/x-www-form-urlencoded';
export type MessagingEnvironment = 'SANDBOX' | 'PRODUCTION';
export type MessagingConnectionStatus = 'CONNECTED' | 'DISCONNECTED' | 'ERROR' | 'UNCONFIGURED';

export interface MessagingProviderDoc {
  providerId: string;
  providerName: string;
  companyName: string;
  serviceType: MessagingServiceType;
  accountName?: string;
  senderId?: string;
  senderName?: string;
  baseUrl: string;
  apiEndpoint?: string;
  httpMethod: MessagingHttpMethod;
  authType: MessagingAuthType;
  contentType: MessagingContentType;
  environment: MessagingEnvironment;
  enabled: boolean;
  isDefault: boolean;
  connectionStatus: MessagingConnectionStatus;
  hasCredentials: boolean;
  maskedKeyTail?: string;
  notes?: string;
  lastTestIso?: string;
  lastMessageIso?: string;
  lastError?: string;
  sentCount: number;
  successCount: number;
  failedCount: number;
  createdByUid: string;
  updatedByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface MessagingSecretInput {
  apiKey?: string;
  apiSecret?: string;
  password?: string;
  bearerToken?: string;
  hmacSecret?: string;
}

export const TWEETSMS_DEFAULT_PROVIDER_META = {
  providerId: 'sms_tweetsms',
  providerName: 'TweetSMS — البوابة الرسمية',
  companyName: 'TweetSMS Palestine',
  serviceType: 'SMS' as MessagingServiceType,
  baseUrl: 'https://tweetsms.ps/api.php',
  apiEndpoint: '/office/chk_user',
  httpMethod: 'POST' as MessagingHttpMethod,
  authType: 'TWEETSMS_V1' as MessagingAuthType,
  contentType: 'application/json' as MessagingContentType,
  environment: 'PRODUCTION' as MessagingEnvironment,
  senderName: 'RUKN',
  notes: 'البوابة الرسمية المعتمدة للرسائل النصية (TweetSMS Office API). يتم حفظ API Key حصرياً داخل خزنة الخادم المشفرة.',
};

export const SMS_AUTH_TYPE_LABELS: Record<MessagingAuthType, { ar: string; en: string }> = {
  TWEETSMS_V1: { ar: 'TweetSMS Office JSON API', en: 'TweetSMS Office JSON API' },
  API_KEY_QUERY: { ar: 'مفتاح API عبر رابط الطلب (Query)', en: 'API Key in Query String' },
  API_KEY_HEADER: { ar: 'مفتاح API عبر الترويسة (Header)', en: 'API Key Header' },
  BEARER: { ar: 'Bearer Authorization Token', en: 'Bearer Token' },
  BASIC: { ar: 'مصادقة أساسية (Account / Password)', en: 'Basic Auth (Account / Password)' },
  HMAC_SHA256: { ar: 'توقيع رقمي HMAC-SHA256', en: 'HMAC-SHA256 Signed Request' },
};

const PRIVATE_HOSTNAME_PATTERNS = [
  /^localhost$/i,
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^169\.254\./,
  /^0\./,
  /^::1$/,
  /^fc/i,
  /^fd/i,
  /^fe80/i,
  /\.local$/i,
  /\.internal$/i,
];

function isPrivate172(hostname: string): boolean {
  const m = hostname.match(/^172\.(\d{1,3})\./);
  if (!m) return false;
  const second = Number(m[1]);
  return second >= 16 && second <= 31;
}

export function validateMessagingHttpsUrl(rawUrl: string): {
  valid: boolean;
  normalized?: string;
  errorAr?: string;
} {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    return { valid: false, errorAr: 'رابط البوابة (Base URL) مطلوب' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, errorAr: 'صيغة رابط البوابة غير صالحة' };
  }
  if (parsed.protocol !== 'https:') {
    return { valid: false, errorAr: 'يُشترط استخدام بروتوكول HTTPS الآمن لجميع مزودي الرسائل' };
  }
  const host = parsed.hostname.toLowerCase();
  if (PRIVATE_HOSTNAME_PATTERNS.some((rx) => rx.test(host)) || isPrivate172(host)) {
    return { valid: false, errorAr: 'ممنوع استخدام العناوين المحلية أو الخاصة داخل الشبكة (SSRF Guard)' };
  }
  return { valid: true, normalized: trimmed.replace(/\/+$/, '') };
}

export function maskSecretTail(secret?: string): string {
  const clean = String(secret || '').trim();
  if (!clean) return '';
  if (clean.length <= 4) return '••••';
  return `••••${clean.slice(-4)}`;
}

const SENSITIVE_KEY_PATTERN = /(apikey|api_key|secret|password|passwd|token|authorization|auth|otp|pin)/i;

export function redactMessagingPayload<T>(value: T): T {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) {
    return value.map((item) => redactMessagingPayload(item)) as unknown as T;
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = typeof v === 'string' && v.trim() ? '[REDACTED]' : '';
      } else {
        out[k] = redactMessagingPayload(v);
      }
    }
    return out as T;
  }
  return value;
}
