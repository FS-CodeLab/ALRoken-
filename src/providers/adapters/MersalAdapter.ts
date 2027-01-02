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
} from '../types.ts';

export const MERSAL_DEFAULT_SUPABASE_URL = 'https://bihcnvhqqtpymhfshdzr.supabase.co';
export const MERSAL_DEFAULT_API_ENDPOINT = `${MERSAL_DEFAULT_SUPABASE_URL}/functions/v1/mersal-api`;

export interface MersalAdapterConfig {
  baseUrl?: string;
  apiEndpoint?: string;
  publishableKey?: string;
  accessToken?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

function normalizeMersalPhone(raw: string): string {
  const digits = String(raw || '').trim().replace(/[\s\-()]/g, '');
  if (digits.startsWith('+970')) return `0${digits.slice(4)}`;
  if (digits.startsWith('00970')) return `0${digits.slice(5)}`;
  if (digits.startsWith('+972')) return `0${digits.slice(4)}`;
  if (digits.startsWith('00972')) return `0${digits.slice(5)}`;
  return digits;
}

function assertSafeHttpsUrl(raw: string): URL {
  const parsed = new URL(raw.trim());
  if (parsed.protocol !== 'https:') {
    throw new Error('يجب أن يستخدم اتصال مِرسال بروتوكول HTTPS الآمن فقط');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  ) {
    throw new Error('غير مسموح بالاتصال بعنوان شبكة داخلية أو محلية');
  }
  return parsed;
}

function pickString(obj: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim()) return val.trim();
    if (typeof val === 'number' && Number.isFinite(val)) return String(val);
  }
  return undefined;
}

function extractRecipientRecord(payload: unknown): {
  id?: string;
  displayName?: string;
} {
  if (!payload || typeof payload !== 'object') return {};
  const root = payload as Record<string, unknown>;
  const nested =
    (root.recipient && typeof root.recipient === 'object'
      ? (root.recipient as Record<string, unknown>)
      : null) ||
    (root.data && typeof root.data === 'object'
      ? (root.data as Record<string, unknown>)
      : null) ||
    (root.user && typeof root.user === 'object'
      ? (root.user as Record<string, unknown>)
      : null) ||
    root;

  const deep =
    nested.recipient && typeof nested.recipient === 'object'
      ? (nested.recipient as Record<string, unknown>)
      : nested;

  const id = pickString(deep, [
    'id',
    'user_id',
    'recipient_id',
    'expected_recipient_id',
    'wallet_user_id',
    'profile_id',
  ]);
  const displayName = pickString(deep, [
    'full_name',
    'display_name',
    'name',
    'recipient_name',
    'username',
  ]);

  return { id, displayName };
}

function extractErrorMessage(payload: unknown, httpStatus: number): string {
  if (httpStatus === 401) {
    return 'فشلت المصادقة لدى مِرسال (HTTP 401): تحقق من صلاحية مفتاح Publishable وجلسة المستخدم JWT.';
  }
  if (httpStatus === 403) {
    return 'تم رفض الصلاحية لدى مِرسال (HTTP 403): الحساب أو الرمز غير مخوّل لتنفيذ العملية.';
  }
  if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    const msg = pickString(obj, ['error_description', 'message', 'error', 'msg', 'reason']);
    if (msg) return msg.slice(0, 220);
  }
  return `رفض خادم مِرسال الطلب (HTTP ${httpStatus})`;
}

export class MersalAdapter implements ProviderAdapter {
  readonly code = 'MERSAL';
  readonly isMockSandbox = false;

  private readonly baseUrl: string;
  private readonly apiEndpoint: string;
  private readonly publishableKey: string;
  private readonly accessToken: string;
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;

  constructor(config: MersalAdapterConfig = {}) {
    const rawBase = (config.baseUrl || MERSAL_DEFAULT_SUPABASE_URL).trim().replace(/\/+$/, '');
    const rawEndpoint = (config.apiEndpoint || `${rawBase}/functions/v1/mersal-api`).trim();
    assertSafeHttpsUrl(rawBase);
    assertSafeHttpsUrl(rawEndpoint);

    this.baseUrl = rawBase;
    this.apiEndpoint = rawEndpoint;
    this.publishableKey = String(config.publishableKey || '').trim();
    this.accessToken = String(config.accessToken || '').trim();
    this.timeoutMs = config.timeoutMs ?? 15_000;
    this.fetchFn = config.fetchImpl ?? fetch;
  }

  async getCapabilities(): Promise<ProviderCapabilities> {
    return {
      currencies: ['ILS', 'USD', 'JOD'],
      operations: ['resolve', 'quote', 'transfer'],
      supportsIdempotency: false,
      supportsBeneficiaryResolution: true,
      supportsWebhooks: false,
    };
  }

  private async requestWithTimeout(url: string, init: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      return await this.fetchFn(url, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  private async postMersalAction(body: Record<string, unknown>): Promise<{
    ok: boolean;
    status: number;
    data: unknown;
    error?: string;
  }> {
    if (!this.publishableKey) {
      return {
        ok: false,
        status: 400,
        data: null,
        error: 'مفتاح Publishable Key غير مهيأ بعد (أضفه في خزينة الأسرار API_KEY أو MERSAL_PUBLISHABLE_KEY).',
      };
    }
    if (!this.accessToken) {
      return {
        ok: false,
        status: 401,
        data: null,
        error: 'رمز جلسة مِرسال (Bearer JWT) مطلوب. سجّل الدخول إلى جلسة مِرسال أو أضف ACCESS_TOKEN في خزينة الأسرار.',
      };
    }

    const res = await this.requestWithTimeout(this.apiEndpoint, {
      method: 'POST',
      headers: {
        apikey: this.publishableKey,
        Authorization: `Bearer ${this.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });

    const text = await res.text();
    let data: unknown = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = { rawText: text.slice(0, 200) };
      }
    }

    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        data,
        error: extractErrorMessage(data, res.status),
      };
    }

    if (data && typeof data === 'object') {
      const obj = data as Record<string, unknown>;
      if (obj.ok === false || obj.success === false) {
        return {
          ok: false,
          status: res.status,
          data,
          error: extractErrorMessage(data, res.status),
        };
      }
    }

    return { ok: true, status: res.status, data };
  }

  async healthCheck(): Promise<{ ok: boolean; checkedAt: string; detail?: string }> {
    const checkedAt = new Date().toISOString();
    if (!this.publishableKey) {
      return {
        ok: false,
        checkedAt,
        detail: 'الخادم لم يُضف مفتاح Publishable Key لمِرسال بعد (API_KEY في خزينة الأسرار).',
      };
    }

    try {
      const healthUrl = `${this.baseUrl}/auth/v1/health`;
      const res = await this.requestWithTimeout(healthUrl, {
        method: 'GET',
        headers: {
          apikey: this.publishableKey,
        },
      });
      const projectRef = res.headers.get('sb-project-ref') || '';
      if (res.ok) {
        const jwtNote = this.accessToken
          ? 'ومصادقة جلسة JWT جاهزة'
          : 'وبانتظار رمز جلسة JWT (ACCESS_TOKEN أو تسجيل دخول المستخدم)';
        return {
          ok: true,
          checkedAt,
          detail: `اتصال Supabase فعّال (${projectRef || 'HTTP ' + res.status}) ${jwtNote}.`,
        };
      }
      return {
        ok: false,
        checkedAt,
        detail: `استجاب خادم مِرسال بحالة HTTP ${res.status} — تحقق من صحة مفتاح Publishable Key.`,
      };
    } catch (err) {
      return {
        ok: false,
        checkedAt,
        detail: err instanceof Error ? err.message : 'تعذر الوصول إلى خادم مِرسال',
      };
    }
  }

  async resolveBeneficiary(input: BeneficiaryInput): Promise<BeneficiaryResult> {
    const phone = normalizeMersalPhone(input.value);
    if (phone.length < 7) {
      return { verified: false, reason: 'رقم هاتف المستفيد في مِرسال غير صالح' };
    }

    const res = await this.postMersalAction({
      action: 'wallet.lookup_recipient',
      phone,
    });

    if (!res.ok) {
      return { verified: false, reason: res.error || 'تعذر التحقق من المستفيد في مِرسال' };
    }

    const rec = extractRecipientRecord(res.data);
    if (!rec.id) {
      return {
        verified: false,
        reason: 'استجابة مِرسال لم تتضمن معرف المستلم (recipient id). تأكد من وجود الحساب.',
      };
    }

    return {
      verified: true,
      displayName: rec.displayName || phone,
      providerBeneficiaryId: rec.id,
      verificationReference: `MRS_VER_${rec.id.slice(0, 12)}`,
    };
  }

  async quoteTransfer(input: QuoteInput): Promise<QuoteResult> {
    const amt = Number(input.amount);
    if (!Number.isFinite(amt) || amt <= 0) {
      throw new Error('مبلغ التحويل عبر مِرسال يجب أن يكون أكبر من صفر');
    }
    const beneficiary = await this.resolveBeneficiary(input.beneficiary);
    if (!beneficiary.verified) {
      throw new Error(beneficiary.reason || 'تعذر التحقق من حساب المستفيد في مِرسال');
    }
    return {
      quoteId: `mrsq_${Date.now()}`,
      amount: amt.toFixed(input.currency === 'JOD' ? 3 : 2),
      fee: '0.00',
      totalDebit: amt.toFixed(input.currency === 'JOD' ? 3 : 2),
      currency: input.currency,
      expiresAt: new Date(Date.now() + 90_000).toISOString(),
      beneficiary,
    };
  }

  async createTransfer(input: CreateTransferInput): Promise<ProviderTransferResult> {
    const phone = normalizeMersalPhone(input.beneficiary?.value || '');
    const expectedRecipientId = String(input.expectedRecipientId || '').trim();
    const numericAmount = Number(input.amount);

    if (phone.length < 7) {
      return {
        providerReference: '',
        status: 'failed',
        rawStatus: 'INVALID_PHONE',
        message: 'رقم هاتف المستلم غير صالح للتحويل عبر مِرسال',
      };
    }
    if (!expectedRecipientId) {
      return {
        providerReference: '',
        status: 'failed',
        rawStatus: 'MISSING_EXPECTED_RECIPIENT_ID',
        message: 'يجب التحقق من المستلم أولاً للحصول على expected_recipient_id قبل تنفيذ التحويل.',
      };
    }
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      return {
        providerReference: '',
        status: 'failed',
        rawStatus: 'INVALID_AMOUNT',
        message: 'مبلغ التحويل غير صالح',
      };
    }

    const res = await this.postMersalAction({
      action: 'wallet.transfer',
      phone,
      amount: numericAmount,
      note: (input.description || 'تحويل مالي').trim().slice(0, 160),
      expected_recipient_id: expectedRecipientId,
    });

    if (!res.ok) {
      return {
        providerReference: '',
        status: 'failed',
        rawStatus: `HTTP_${res.status}`,
        message: res.error || 'فشل تنفيذ التحويل لدى مِرسال',
      };
    }

    const root = res.data && typeof res.data === 'object' ? (res.data as Record<string, unknown>) : {};
    const nested =
      root.transfer && typeof root.transfer === 'object'
        ? (root.transfer as Record<string, unknown>)
        : root.data && typeof root.data === 'object'
        ? (root.data as Record<string, unknown>)
        : root;

    const providerReference =
      pickString(nested, [
        'transaction_id',
        'transfer_id',
        'reference',
        'ref',
        'id',
      ]) ||
      pickString(root, ['transaction_id', 'transfer_id', 'reference', 'id']) ||
      `MRS_${Date.now()}`;

    const reportedRaw = (
      pickString(nested, ['status', 'state']) ||
      pickString(root, ['status', 'state']) ||
      'ACCEPTED'
    ).toUpperCase();

    const mappedStatus: TransferStatus =
      reportedRaw === 'FAILED' || reportedRaw === 'REJECTED'
        ? 'failed'
        : reportedRaw === 'CANCELLED' || reportedRaw === 'CANCELED'
        ? 'cancelled'
        : reportedRaw === 'PROCESSING'
        ? 'processing'
        : 'pending_provider';

    return {
      providerReference,
      status: mappedStatus,
      rawStatus: reportedRaw,
      message:
        reportedRaw === 'COMPLETED' || reportedRaw === 'SUCCEEDED' || reportedRaw === 'SUCCESS'
          ? 'تم استلام تأكيد تنفيذ التحويل من خادم مِرسال.'
          : 'تم إرسال طلب التحويل إلى خادم مِرسال وبانتظار تأكيد التسوية.',
    };
  }

  async getTransferStatus(providerReference: string): Promise<ProviderStatusResult> {
    return {
      providerReference,
      status: 'review_required',
      rawStatus: 'STATUS_ENDPOINT_NOT_DOCUMENTED',
      message:
        'لم يتم توثيق إجراء استعلام حالة الحوالة (status action) في واجهة mersal-api بعد — يرجى التحقق من سجل مِرسال.',
    };
  }

  async verifyWebhook(): Promise<boolean> {
    return false;
  }
}
