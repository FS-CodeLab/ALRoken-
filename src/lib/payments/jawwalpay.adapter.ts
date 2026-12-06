import { assertProviderReady } from './payment.guard';
import {
  PaymentAuthError,
  PaymentNetworkError,
  PaymentTimeoutError,
  PaymentValidationError,
} from './payment.errors';
import type {
  BeneficiaryVerificationInput,
  BeneficiaryVerificationOutput,
  ExternalTransferInput,
  ExternalTransferResult,
  PaymentProviderAdapter,
  ProviderHealthResult,
  ProviderRuntimeConfig,
  TransferLifecycleStatus,
  TransferStatusInquiryInput,
  TransferStatusInquiryResult,
} from './payment.types';

const JAWWAL_MPAY_PATHS = {
  sysConfig: '/SYS_CONFIG_API',
  verifyMobile: '/VERIFY_MOBILE',
  createPayment: '/CreatePayment',
  confirmPayment: '/ConfirmPayment',
  initiatePayment: '/InitiatePayment',
  paymentDetails: '/PAYMENT_DETAILS',
} as const;

function resolveMpayUrl(baseUrl: string, relPath: string): string {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  return cleanBase.endsWith(relPath) ? cleanBase : `${cleanBase}${relPath}`;
}

function buildJawwalHeaders(
  cfg: ProviderRuntimeConfig,
  idempotencyKey?: string
): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    Accept: 'application/json',
    'Accept-Language': 'ar',
    Authorization: `Bearer ${cfg.apiKey || ''}`,
    'X-Payment-Gateway': 'MPAY',
    [cfg.headerName || 'X-Api-Key']: cfg.apiKey || '',
  };
  if (cfg.merchantId) headers['X-Merchant-Id'] = cfg.merchantId;
  if (cfg.mpayRootsToken) headers['X-ROOTS-TOKEN'] = cfg.mpayRootsToken;
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  return headers;
}

async function fetchJawwalJson(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<{ status: number; json: Record<string, unknown> }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    const text = await res.text();
    let json: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === 'object') {
        json = parsed as Record<string, unknown>;
      }
    } catch {
      json = {};
    }
    return { status: res.status, json };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new PaymentTimeoutError({
        provider: 'JAWWALPAY',
        message: 'انتهت مهلة الاتصال ببوابة جوال بي MPAY',
      });
    }
    throw new PaymentNetworkError({
      provider: 'JAWWALPAY',
      message: err instanceof Error ? err.message : 'تعذر الاتصال ببوابة جوال بي MPAY',
    });
  } finally {
    clearTimeout(timer);
  }
}

export class JawwalPayAdapter implements PaymentProviderAdapter {
  readonly providerId = 'JAWWALPAY' as const;

  async checkHealth(config?: ProviderRuntimeConfig | null): Promise<ProviderHealthResult> {
    const started = Date.now();
    const cfg = assertProviderReady('JAWWALPAY', config);
    const url = cfg.verifyUrl || resolveMpayUrl(cfg.baseUrl, JAWWAL_MPAY_PATHS.sysConfig);
    const { status } = await fetchJawwalJson(
      url,
      { method: 'GET', headers: buildJawwalHeaders(cfg) },
      cfg.timeoutMs ?? 9000
    );
    const latencyMs = Date.now() - started;
    if (status === 401 || status === 403) {
      return {
        provider: 'JAWWALPAY',
        state: 'AUTHENTICATION_FAILED',
        connected: false,
        httpStatus: status,
        latencyMs,
        checkedAtIso: new Date().toISOString(),
        message: `رفضت بوابة جوال بي بيانات الاعتماد (HTTP ${status})`,
      };
    }
    const ok = status >= 200 && status < 500;
    return {
      provider: 'JAWWALPAY',
      state: ok ? 'READY' : 'SERVICE_UNAVAILABLE',
      connected: ok,
      httpStatus: status,
      latencyMs,
      checkedAtIso: new Date().toISOString(),
      message: ok ? 'الاتصال ببوابة جوال بي MPAY سليم' : `استجابة غير صالحة (HTTP ${status})`,
    };
  }

  async verifyBeneficiary(input: BeneficiaryVerificationInput): Promise<BeneficiaryVerificationOutput> {
    const started = Date.now();
    const cfg = assertProviderReady('JAWWALPAY', input.config);
    const cleanId = String(input.recipientIdentifier || '').trim();
    if (!cleanId) {
      throw new PaymentValidationError({
        provider: 'JAWWALPAY',
        message: 'رقم هاتف المستفيد مطلوب للتحقق عبر جوال بي',
      });
    }
    const url = cfg.verifyUrl || resolveMpayUrl(cfg.baseUrl, JAWWAL_MPAY_PATHS.verifyMobile);
    const { status, json } = await fetchJawwalJson(
      url,
      {
        method: 'POST',
        headers: buildJawwalHeaders(cfg),
        body: JSON.stringify({
          mobileNumber: cleanId,
          currency: input.currency,
          merchantId: cfg.merchantId || '',
        }),
      },
      cfg.timeoutMs ?? 9000
    );
    const latencyMs = Date.now() - started;
    if (status === 401 || status === 403) {
      throw new PaymentAuthError({
        provider: 'JAWWALPAY',
        httpStatus: status,
        message: `فشل مصادقة بوابة جوال بي (HTTP ${status})`,
      });
    }
    const ok = status >= 200 && status < 300 && json.success !== false;
    const beneficiaryName = String(
      json.recipientName || json.fullName || json.customerName || json.name || ''
    ).trim();
    return {
      provider: 'JAWWALPAY',
      verified: ok,
      nameAvailable: Boolean(beneficiaryName),
      recipientIdentifier: cleanId,
      beneficiaryName: beneficiaryName || undefined,
      httpStatus: status,
      latencyMs,
      error: ok ? undefined : String(json.message || json.error || `HTTP ${status}`).slice(0, 220),
    };
  }

  async preTransfer(input: ExternalTransferInput) {
    const started = Date.now();
    const cfg = assertProviderReady('JAWWALPAY', input.config);
    const url = resolveMpayUrl(cfg.baseUrl, JAWWAL_MPAY_PATHS.initiatePayment);
    const { status, json } = await fetchJawwalJson(
      url,
      {
        method: 'POST',
        headers: buildJawwalHeaders(cfg, `${input.idempotencyKey}_pre`),
        body: JSON.stringify({
          referenceNumber: input.referenceNumber,
          idempotencyKey: input.idempotencyKey,
          recipientIdentifier: input.recipientIdentifier,
          amountMinor: input.amountMinor,
          currency: input.currency,
          merchantId: cfg.merchantId || '',
        }),
      },
      cfg.timeoutMs ?? 10000
    );
    const latencyMs = Date.now() - started;
    if (status === 401 || status === 403) {
      throw new PaymentAuthError({
        provider: 'JAWWALPAY',
        httpStatus: status,
        message: `رفض بوابة جوال بي صلاحيات التهيئة (HTTP ${status})`,
      });
    }
    const ok = status >= 200 && status < 300 && json.success !== false;
    const token = String(json.paymentToken || json.token || '').trim();
    return {
      ok,
      status: (ok ? 'PENDING' : 'FAILED') as TransferLifecycleStatus,
      providerRequestToken: token || undefined,
      httpStatus: status,
      latencyMs,
      error: ok ? undefined : String(json.message || json.error || `HTTP ${status}`).slice(0, 220),
    };
  }

  async confirmTransfer(input: ExternalTransferInput): Promise<ExternalTransferResult> {
    const started = Date.now();
    const cfg = assertProviderReady('JAWWALPAY', input.config);
    const url = resolveMpayUrl(cfg.baseUrl, JAWWAL_MPAY_PATHS.confirmPayment);
    const { status, json } = await fetchJawwalJson(
      url,
      {
        method: 'POST',
        headers: buildJawwalHeaders(cfg, input.idempotencyKey),
        body: JSON.stringify({
          referenceNumber: input.referenceNumber,
          idempotencyKey: input.idempotencyKey,
          recipientIdentifier: input.recipientIdentifier,
          amountMinor: input.amountMinor,
          currency: input.currency,
          paymentToken: input.providerRequestToken || '',
          merchantId: cfg.merchantId || '',
        }),
      },
      cfg.timeoutMs ?? 12000
    );
    const latencyMs = Date.now() - started;
    if (status === 401 || status === 403) {
      throw new PaymentAuthError({
        provider: 'JAWWALPAY',
        httpStatus: status,
        message: `فشل مصادقة تنفيذ الدفع في جوال بي (HTTP ${status})`,
      });
    }
    const ok = status >= 200 && status < 300 && json.success !== false;
    const externalTxId = String(json.transactionId || json.reference || input.referenceNumber).slice(0, 128);
    return {
      provider: 'JAWWALPAY',
      accepted: ok,
      status: ok ? 'POSTED' : 'FAILED',
      referenceNumber: input.referenceNumber,
      idempotencyKey: input.idempotencyKey,
      externalTxId: ok ? externalTxId : '',
      providerRequestToken: input.providerRequestToken,
      httpStatus: status,
      latencyMs,
      error: ok ? undefined : String(json.message || json.error || `HTTP ${status}`).slice(0, 220),
    };
  }

  async inquireStatus(input: TransferStatusInquiryInput): Promise<TransferStatusInquiryResult> {
    const started = Date.now();
    const cfg = assertProviderReady('JAWWALPAY', input.config);
    const url = resolveMpayUrl(cfg.baseUrl, JAWWAL_MPAY_PATHS.paymentDetails);
    const { status, json } = await fetchJawwalJson(
      `${url}?reference=${encodeURIComponent(input.referenceNumber)}`,
      { method: 'GET', headers: buildJawwalHeaders(cfg) },
      cfg.timeoutMs ?? 9000
    );
    const latencyMs = Date.now() - started;
    const raw = String(json.status || '').toUpperCase();
    const mapped: TransferLifecycleStatus =
      raw === 'SETTLED' || raw === 'POSTED' || raw === 'SUCCESSFUL'
        ? 'SETTLED'
        : raw === 'FAILED' || raw === 'CANCELLED'
        ? 'FAILED'
        : raw
        ? 'PROCESSING'
        : 'UNKNOWN';

    return {
      provider: 'JAWWALPAY',
      referenceNumber: input.referenceNumber,
      externalTxId: input.externalTxId,
      status: mapped,
      retryAllowed: mapped === 'FAILED',
      httpStatus: status,
      latencyMs,
      reasonAr:
        mapped === 'FAILED'
          ? 'العملية فاشلة نهائياً ويمكن إعادة إرسالها'
          : 'حالة العملية قيد المعالجة أو غير مؤكدة الفشل — يمنع إعادة الإرسال',
    };
  }

  async executeTransfer(input: ExternalTransferInput): Promise<ExternalTransferResult> {
    if (!Number.isSafeInteger(input.amountMinor) || input.amountMinor <= 0) {
      throw new PaymentValidationError({
        provider: 'JAWWALPAY',
        message: 'مبلغ التحويل غير صالح ويجب أن يكون أكبر من صفر',
      });
    }
    const pre = await this.preTransfer(input);
    if (!pre.ok) {
      return {
        provider: 'JAWWALPAY',
        accepted: false,
        status: 'FAILED',
        referenceNumber: input.referenceNumber,
        idempotencyKey: input.idempotencyKey,
        externalTxId: '',
        httpStatus: pre.httpStatus,
        latencyMs: pre.latencyMs,
        error: pre.error || 'تعذر تهيئة العملية لدى بوابة جوال بي',
      };
    }
    return this.confirmTransfer({
      ...input,
      providerRequestToken: pre.providerRequestToken || input.providerRequestToken,
    });
  }
}
