import crypto from 'node:crypto';
import type {
  BeneficiaryInput,
  BeneficiaryResult,
  CreateTransferInput,
  ProviderAdapter,
  ProviderCapabilities,
  ProviderStatusResult,
  ProviderTransferResult,
  QuoteInput,
  QuoteResult,
  TransferStatus,
} from '../src/providers/types.ts';
import { assertValidExternalHttpsUrl } from './urlSecurity.ts';

export const LEADERSMS_DEFAULT_BASE_URL = 'https://api.leadersms.ps';

export type LeaderSmsAuthMode = 'BASIC' | 'OAUTH2';

export interface LeaderSmsPaymentConfig {
  baseUrl?: string;
  apiUsername?: string;
  apiPassword?: string;
  apiPrivateKey?: string;
  authMode?: LeaderSmsAuthMode;
  paymentGatewayUsername?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface LeaderSmsPaymentRecord {
  payment_reference: string;
  status: 'pending' | 'otp_sent' | 'otp_rejected' | 'paid' | 'failed' | 'cancelled' | 'unknown';
  amount: number;
  currency: string;
  external_reference?: string | null;
  notes?: string | null;
  provider_transaction_id?: string | null;
  payment_provider_reference?: string | null;
  otp_rejections_count: number;
  remaining_otp_attempts: number;
  next_action: 'confirm_otp' | 'none';
  outcome?: string;
  existing?: boolean;
  vendorResponse?: unknown;
}

export interface LeaderSmsClientInfo {
  client_id: number;
  client_name: string;
  payment_api_enabled: boolean;
  api_requests_per_minute: number;
  api_daily_transaction_count_limit?: number | null;
  api_daily_amount_limit?: number | null;
  api_user: string;
  auth_mode: LeaderSmsAuthMode;
}

export interface LeaderSmsGatewayAccount {
  username: string;
  preferred: boolean;
}

/**
 * Exact body normalization specified by LeaderSMS Client Payment API v1.0.0:
 * convert CRLF / CR line endings to LF before computing SHA-256 hex digest.
 */
export function normalizeLeaderSmsSigningBody(rawBody: string): string {
  return String(rawBody || '').replace(/\r\n?/g, '\n');
}

export function sha256HexNormalized(rawBody: string): string {
  return crypto
    .createHash('sha256')
    .update(normalizeLeaderSmsSigningBody(rawBody), 'utf8')
    .digest('hex');
}

/**
 * Official LeaderSMS HMAC-SHA256 signing formula:
 * canonical = [METHOD.toUpperCase(), path, timestamp, sha256(normalize(rawBody))].join('\n')
 */
export function signLeaderSmsRequest(params: {
  method: string;
  path: string;
  timestamp: string;
  rawBody: string;
  privateKey: string;
}): string {
  const bodyHash = sha256HexNormalized(params.rawBody);
  const canonical = [
    params.method.toUpperCase(),
    params.path,
    params.timestamp,
    bodyHash,
  ].join('\n');
  return crypto.createHmac('sha256', params.privateKey).update(canonical, 'utf8').digest('hex');
}

export function verifyLeaderSmsWebhookSignature(params: {
  rawBody: string;
  timestampHeader: string;
  signatureHeader: string;
  path: string;
  secret: string;
  nowSec?: number;
}): boolean {
  const ts = String(params.timestampHeader || '').trim();
  const sig = String(params.signatureHeader || '').trim().toLowerCase();
  if (!/^[0-9]{1,12}$/.test(ts) || !/^[0-9a-f]{64}$/.test(sig) || !params.secret) {
    return false;
  }
  const now = params.nowSec ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - Number(ts)) > 300) {
    return false;
  }
  const expectedHex = signLeaderSmsRequest({
    method: 'POST',
    path: params.path,
    timestamp: ts,
    rawBody: params.rawBody,
    privateKey: params.secret,
  });
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const receivedBuf = Buffer.from(sig, 'hex');
  if (expectedBuf.length !== receivedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, receivedBuf);
}

function normalizePsMobile(raw: string): string {
  const clean = String(raw || '').trim().replace(/[\s\-()]/g, '');
  if (clean.startsWith('+970')) return `0${clean.slice(4)}`;
  if (clean.startsWith('00970')) return `0${clean.slice(5)}`;
  if (clean.startsWith('+972')) return `0${clean.slice(4)}`;
  if (clean.startsWith('00972')) return `0${clean.slice(5)}`;
  return clean;
}

function mapLeaderSmsStatus(status?: string): TransferStatus {
  switch (String(status || '').toLowerCase()) {
    case 'paid':
      return 'succeeded';
    case 'otp_sent':
    case 'pending':
      return 'pending_provider';
    case 'otp_rejected':
      return 'processing';
    case 'failed':
      return 'failed';
    case 'cancelled':
      return 'cancelled';
    default:
      return 'review_required';
  }
}

export class LeaderSmsPaymentAdapter implements ProviderAdapter {
  readonly code = 'LEADERSMS';
  readonly isMockSandbox = false;

  private readonly baseUrl: string;
  private readonly apiUsername: string;
  private readonly apiPassword: string;
  private readonly apiPrivateKey: string;
  private readonly authMode: LeaderSmsAuthMode;
  private readonly defaultGatewayUsername?: string;
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;

  private cachedBearerToken: { token: string; expiresAtMs: number } | null = null;

  constructor(config: LeaderSmsPaymentConfig = {}) {
    const rawBase = (config.baseUrl || LEADERSMS_DEFAULT_BASE_URL).trim().replace(/\/+$/, '');
    assertValidExternalHttpsUrl(rawBase);

    this.baseUrl = rawBase;
    this.apiUsername = String(config.apiUsername || '').trim();
    this.apiPassword = String(config.apiPassword || '').trim();
    this.apiPrivateKey = String(config.apiPrivateKey || '').trim();
    this.authMode = config.authMode === 'OAUTH2' ? 'OAUTH2' : 'BASIC';
    this.defaultGatewayUsername = config.paymentGatewayUsername?.trim() || undefined;
    this.timeoutMs = config.timeoutMs ?? 15_000;
    this.fetchFn = config.fetchImpl ?? fetch;
  }

  async getCapabilities(): Promise<ProviderCapabilities> {
    return {
      currencies: ['ILS'],
      operations: ['incoming_transfer', 'status', 'cancel', 'webhook'],
      supportsIdempotency: true,
      supportsBeneficiaryResolution: false,
      supportsWebhooks: true,
    };
  }

  private assertConfigured(): void {
    if (!this.apiUsername || !this.apiPassword || !this.apiPrivateKey) {
      throw new Error(
        'بيانات اعتماد بوابة LeaderSMS ناقصة: يرجى إدخال apiUsername (CLIENT_ID) وapiPassword (CLIENT_SECRET) وapiPrivateKey (HMAC_SECRET) في خزينة الأسرار.'
      );
    }
  }

  private async fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      return await this.fetchFn(url, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  private async getAuthorizationHeader(): Promise<string> {
    if (this.authMode === 'BASIC') {
      const encoded = Buffer.from(`${this.apiUsername}:${this.apiPassword}`, 'utf8').toString('base64');
      return `Basic ${encoded}`;
    }
    if (this.cachedBearerToken && this.cachedBearerToken.expiresAtMs > Date.now() + 30_000) {
      return `Bearer ${this.cachedBearerToken.token}`;
    }
    const res = await this.fetchWithTimeout(`${this.baseUrl}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'client_credentials',
        client_id: this.apiUsername,
        client_secret: this.apiPassword,
      }),
    });
    const text = await res.text();
    let json: Record<string, unknown> = {};
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      json = {};
    }
    if (!res.ok || typeof json.access_token !== 'string' || !json.access_token) {
      const msg =
        (typeof json.message === 'string' && json.message) ||
        `فشل الحصول على رمز OAuth2 من LeaderSMS (HTTP ${res.status})`;
      throw new Error(msg);
    }
    const expiresInSec = typeof json.expires_in === 'number' ? json.expires_in : 3600;
    this.cachedBearerToken = {
      token: json.access_token,
      expiresAtMs: Date.now() + Math.max(60, expiresInSec) * 1000,
    };
    return `Bearer ${json.access_token}`;
  }

  private async signedRequest<T>(params: {
    method: 'GET' | 'POST';
    path: string;
    body?: Record<string, unknown>;
    extraHeaders?: Record<string, string>;
  }): Promise<T> {
    this.assertConfigured();
    const rawBody =
      params.method === 'GET' || !params.body ? '' : JSON.stringify(params.body);
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = signLeaderSmsRequest({
      method: params.method,
      path: params.path,
      timestamp,
      rawBody,
      privateKey: this.apiPrivateKey,
    });
    const authHeader = await this.getAuthorizationHeader();

    const headers: Record<string, string> = {
      Authorization: authHeader,
      'X-Timestamp': timestamp,
      'X-Signature': signature,
      ...(params.method === 'POST' && rawBody ? { 'Content-Type': 'application/json' } : {}),
      ...(params.extraHeaders || {}),
    };

    const res = await this.fetchWithTimeout(`${this.baseUrl}${params.path}`, {
      method: params.method,
      headers,
      body: params.method === 'POST' && rawBody ? rawBody : undefined,
    });

    const text = await res.text();
    let parsed: Record<string, unknown> = {};
    if (text) {
      try {
        parsed = JSON.parse(text) as Record<string, unknown>;
      } catch {
        parsed = { rawText: text.slice(0, 200) };
      }
    }

    if (!res.ok) {
      const msg =
        (typeof parsed.provider_message === 'string' && parsed.provider_message) ||
        (typeof parsed.message === 'string' && parsed.message) ||
        (typeof parsed.error === 'string' && parsed.error) ||
        `رفضت بوابة LeaderSMS الطلب (HTTP ${res.status})`;
      const err = new Error(msg) as Error & { status?: number; code?: string; vendorResponse?: unknown };
      err.status = res.status;
      err.code = typeof parsed.error === 'string' ? parsed.error : undefined;
      err.vendorResponse = parsed.vendorResponse;
      throw err;
    }

    return parsed as T;
  }

  async getClientInfo(): Promise<LeaderSmsClientInfo> {
    return this.signedRequest<LeaderSmsClientInfo>({
      method: 'GET',
      path: '/v1/client',
    });
  }

  async listGatewayAccounts(): Promise<LeaderSmsGatewayAccount[]> {
    const out = await this.signedRequest<{ accounts?: LeaderSmsGatewayAccount[] }>({
      method: 'GET',
      path: '/v1/payment-gateway-accounts',
    });
    return Array.isArray(out.accounts) ? out.accounts : [];
  }

  async createOtpPayment(params: {
    amount: number;
    mobile: string;
    externalReference: string;
    description?: string;
    idempotencyKey?: string;
    paymentGatewayUsername?: string;
  }): Promise<LeaderSmsPaymentRecord> {
    const phone = normalizePsMobile(params.mobile);
    if (!Number.isFinite(params.amount) || params.amount <= 0) {
      throw new Error('المبلغ يجب أن يكون أكبر من صفر (بالشيكل ILS فقط)');
    }
    if (!/^05\d{8}$/.test(phone) && phone.length < 9) {
      throw new Error('رقم هاتف جوال بي غير صالح (مثال: 0599123456)');
    }
    const gwUser = (params.paymentGatewayUsername || this.defaultGatewayUsername || '').trim();
    const payload: Record<string, unknown> = {
      amount: Number(params.amount.toFixed(2)),
      mobile: phone,
      external_reference: params.externalReference.trim().slice(0, 80),
      description: (params.description || 'RUKN Wallet OTP Collection').trim().slice(0, 160),
      currency: 'ILS',
    };
    if (gwUser) payload.payment_gateway_username = gwUser;

    return this.signedRequest<LeaderSmsPaymentRecord>({
      method: 'POST',
      path: '/v1/payments',
      body: payload,
      extraHeaders: params.idempotencyKey
        ? { 'Idempotency-Key': params.idempotencyKey.trim() }
        : undefined,
    });
  }

  async confirmOtpPayment(paymentReference: string, otp: string): Promise<LeaderSmsPaymentRecord> {
    const ref = encodeURIComponent(paymentReference.trim());
    const cleanOtp = String(otp || '').trim();
    if (!ref || !cleanOtp) {
      throw new Error('رقم مرجع الدفع ورمز التحقق (OTP) مطلوبان');
    }
    return this.signedRequest<LeaderSmsPaymentRecord>({
      method: 'POST',
      path: `/v1/payments/${ref}/confirm`,
      body: { otp: cleanOtp },
    });
  }

  async cancelOtpPayment(paymentReference: string): Promise<LeaderSmsPaymentRecord> {
    const ref = encodeURIComponent(paymentReference.trim());
    if (!ref) throw new Error('رقم مرجع الدفع مطلوب للإلغاء');
    return this.signedRequest<LeaderSmsPaymentRecord>({
      method: 'POST',
      path: `/v1/payments/${ref}/cancel`,
    });
  }

  async getPayment(paymentReference: string): Promise<LeaderSmsPaymentRecord> {
    const ref = encodeURIComponent(paymentReference.trim());
    if (!ref) throw new Error('رقم مرجع الدفع مطلوب للاستعلام');
    return this.signedRequest<LeaderSmsPaymentRecord>({
      method: 'GET',
      path: `/v1/payments/${ref}`,
    });
  }

  async healthCheck(): Promise<{ ok: boolean; checkedAt: string; detail?: string }> {
    const checkedAt = new Date().toISOString();
    if (!this.apiUsername || !this.apiPassword || !this.apiPrivateKey) {
      return {
        ok: false,
        checkedAt,
        detail:
          'بيانات LeaderSMS ناقصة في خزينة الأسرار: أضف CLIENT_ID (username) وCLIENT_SECRET (password) وHMAC_SECRET (private key).',
      };
    }
    try {
      const info = await this.getClientInfo();
      return {
        ok: Boolean(info.payment_api_enabled),
        checkedAt,
        detail: info.payment_api_enabled
          ? `اتصال فعّال: ${info.client_name} (ID=${info.client_id} · ${info.auth_mode} · ${info.api_requests_per_minute} req/min)`
          : `متصل (${info.client_name}) لكن payment_api_enabled=false لدى المزود.`,
      };
    } catch (err) {
      return {
        ok: false,
        checkedAt,
        detail: err instanceof Error ? err.message : 'تعذر الاتصال ببوابة LeaderSMS',
      };
    }
  }

  async resolveBeneficiary(_input: BeneficiaryInput): Promise<BeneficiaryResult> {
    return {
      verified: false,
      reason: 'بوابة LeaderSMS v1.0.0 مخصصة للتحصيل بـ OTP ولا توفر نقطة تحقق من اسم المستفيد.',
    };
  }

  async quoteTransfer(_input: QuoteInput): Promise<QuoteResult> {
    throw new Error(
      'بوابة LeaderSMS v1.0.0 تدعم التحصيل/الشحن من جوال بي عبر OTP فقط (POST /v1/payments) وليس التحويل الصادر من الركن.'
    );
  }

  async createTransfer(_input: CreateTransferInput): Promise<ProviderTransferResult> {
    return {
      providerReference: '',
      status: 'failed',
      rawStatus: 'OUTGOING_PAYOUT_NOT_SUPPORTED',
      message:
        'واجهة api.leadersms.ps v1.0.0 تدعم التحصيل بـ OTP (شحن رصيد من جوال بي إلى المنصة) ولا توفر نقطة صرف/تحويل صادر إلى محفظة جوال بي.',
    };
  }

  async getTransferStatus(providerReference: string): Promise<ProviderStatusResult> {
    const rec = await this.getPayment(providerReference);
    return {
      providerReference: rec.payment_reference,
      status: mapLeaderSmsStatus(rec.status),
      rawStatus: rec.status.toUpperCase(),
      message: rec.provider_transaction_id
        ? `Provider TX: ${rec.provider_transaction_id}`
        : `next_action: ${rec.next_action}`,
    };
  }

  async cancelTransfer(providerReference: string) {
    const rec = await this.cancelOtpPayment(providerReference);
    return {
      cancelled: rec.status === 'cancelled',
      status: mapLeaderSmsStatus(rec.status),
      providerReference: rec.payment_reference,
      message: rec.status === 'cancelled' ? 'تم إلغاء طلب الدفع بنجاح' : `الحالة: ${rec.status}`,
    };
  }

  async verifyWebhook(rawBody: string, headers: Headers): Promise<boolean> {
    return verifyLeaderSmsWebhookSignature({
      rawBody,
      timestampHeader: headers.get('x-timestamp') || '',
      signatureHeader: headers.get('x-signature') || '',
      path: '/api/v1/webhooks/providers/LEADERSMS',
      secret: this.apiPrivateKey,
    });
  }
}
