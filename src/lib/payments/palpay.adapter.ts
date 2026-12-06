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

const PALPAY_PATHS = {
  accounts: '/palpayaccount/getPalPayAccounts',
  checkFriend: '/palpayaccount/checkPayToFriendAccount',
  preFriend: '/palpayaccount/prePayToFriendTransfer',
  confirmFriend: '/palpayaccount/confirmPayToFriendTransfer',
  preDirect: '/palpayaccount/preTransfer',
  confirmDirect: '/palpayaccount/confirmTransfer',
  history: '/palpayaccount/transfersHistory',
} as const;

function buildPalPayUrl(baseUrl: string, relPath: string): string {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  if (cleanBase.endsWith('/api/v1.0')) return `${cleanBase}${relPath}`;
  if (cleanBase.endsWith(relPath)) return cleanBase;
  return `${cleanBase}/api/v1.0${relPath}`;
}

function buildHeaders(cfg: ProviderRuntimeConfig, idempotencyKey?: string): Record<string, string> {
  const token = cfg.userToken || cfg.apiKey || '';
  const headers: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    Accept: 'application/json',
    'Accept-Language': 'ar',
    Authorization: `Bearer ${token}`,
    AuthToken: token,
    'X-PALPAY-UserToken': token,
    'X-PALPAY-Source': cfg.palpaySource || 'ANDROID',
  };
  if (cfg.palpayDeviceUdid) headers['X-MBS-Udid'] = cfg.palpayDeviceUdid;
  if (cfg.palpayHisabiVer) headers['X-HISABI-VER'] = cfg.palpayHisabiVer;
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  return headers;
}

async function fetchJsonSafe(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<{ status: number; json: Record<string, unknown>; text: string }> {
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
    return { status: res.status, json, text };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new PaymentTimeoutError({
        provider: 'PALPAY',
        message: 'انتهت مهلة الاتصال بخادم PalPay دون استجابة نهائية',
      });
    }
    throw new PaymentNetworkError({
      provider: 'PALPAY',
      message: err instanceof Error ? err.message : 'تعذر الاتصال بخادم PalPay',
    });
  } finally {
    clearTimeout(timer);
  }
}

function mapPalPayHttpError(status: number, body: Record<string, unknown>): never {
  const msg = String(body.message || body.errorDescription || body.error || `HTTP ${status}`).slice(0, 220);
  if (status === 401 || status === 403) {
    throw new PaymentAuthError({
      provider: 'PALPAY',
      httpStatus: status,
      message: `فشل مصادقة بوابة PalPay (رمز ${status}): يرجى التحقق من صلاحية AuthToken`,
    });
  }
  throw new PaymentNetworkError({
    provider: 'PALPAY',
    httpStatus: status,
    message: msg,
  });
}

export class PalPayAdapter implements PaymentProviderAdapter {
  readonly providerId = 'PALPAY' as const;

  async checkHealth(config?: ProviderRuntimeConfig | null): Promise<ProviderHealthResult> {
    const started = Date.now();
    const cfg = assertProviderReady('PALPAY', config);
    const url = buildPalPayUrl(cfg.baseUrl, PALPAY_PATHS.accounts);
    const { status } = await fetchJsonSafe(
      url,
      { method: 'POST', headers: buildHeaders(cfg), body: '{}' },
      cfg.timeoutMs ?? 9000
    );
    const latencyMs = Date.now() - started;
    if (status === 401 || status === 403) {
      return {
        provider: 'PALPAY',
        state: 'AUTHENTICATION_FAILED',
        connected: false,
        httpStatus: status,
        latencyMs,
        checkedAtIso: new Date().toISOString(),
        message: `رفض خادم PalPay بيانات الاعتماد (HTTP ${status})`,
      };
    }
    const ok = status >= 200 && status < 500;
    return {
      provider: 'PALPAY',
      state: ok ? 'READY' : 'SERVICE_UNAVAILABLE',
      connected: ok,
      httpStatus: status,
      latencyMs,
      checkedAtIso: new Date().toISOString(),
      message: ok ? 'الاتصال بخادم PalPay نشط وسليم' : `استجابة غير متوقعة من PalPay (HTTP ${status})`,
    };
  }

  async verifyBeneficiary(input: BeneficiaryVerificationInput): Promise<BeneficiaryVerificationOutput> {
    const started = Date.now();
    const cfg = assertProviderReady('PALPAY', input.config);
    const cleanId = String(input.recipientIdentifier || '').trim();
    if (!cleanId) {
      throw new PaymentValidationError({
        provider: 'PALPAY',
        message: 'رقم هاتف أو حساب المستفيد مطلوب للتحقق',
      });
    }
    const url = cfg.verifyUrl || buildPalPayUrl(cfg.baseUrl, PALPAY_PATHS.checkFriend);
    const { status, json } = await fetchJsonSafe(
      url,
      {
        method: 'POST',
        headers: buildHeaders(cfg),
        body: JSON.stringify({
          bankNumber: input.bankNumber || '89',
          mobileNumber: cleanId,
          destinationCode: input.destinationCode || '',
          useSwitch: input.useSwitch ?? true,
        }),
      },
      cfg.timeoutMs ?? 9000
    );
    const latencyMs = Date.now() - started;
    if (status === 401 || status === 403) {
      mapPalPayHttpError(status, json);
    }
    const ok = status >= 200 && status < 300 && json.success !== false;
    const result = (json.result && typeof json.result === 'object'
      ? (json.result as Record<string, unknown>)
      : json) as Record<string, unknown>;
    const beneficiaryName = String(
      result.beneficiaryName ||
        result.customerName ||
        result.holderName ||
        result.fullName ||
        result.name ||
        ''
    ).trim();

    if (!ok) {
      return {
        provider: 'PALPAY',
        verified: false,
        nameAvailable: false,
        recipientIdentifier: cleanId,
        httpStatus: status,
        latencyMs,
        error: String(json.message || json.error || `تعذر التحقق من المستفيد (${status})`).slice(0, 220),
      };
    }

    return {
      provider: 'PALPAY',
      verified: true,
      nameAvailable: Boolean(beneficiaryName),
      recipientIdentifier: cleanId,
      beneficiaryName: beneficiaryName || undefined,
      httpStatus: status,
      latencyMs,
    };
  }

  async preTransfer(input: ExternalTransferInput) {
    const started = Date.now();
    const cfg = assertProviderReady('PALPAY', input.config);
    const useDirect = input.transferMode === 'DIRECT_TRANSFER';
    const url = buildPalPayUrl(cfg.baseUrl, useDirect ? PALPAY_PATHS.preDirect : PALPAY_PATHS.preFriend);
    const { status, json } = await fetchJsonSafe(
      url,
      {
        method: 'POST',
        headers: buildHeaders(cfg, `${input.idempotencyKey}_pre`),
        body: JSON.stringify({
          referenceNumber: input.referenceNumber,
          idempotencyKey: input.idempotencyKey,
          senderAccountNumber: input.senderAccountNumber,
          mobileNumber: input.recipientIdentifier,
          receiverAccount: input.recipientIdentifier,
          bankNumber: input.bankNumber || '89',
          destinationCode: input.destinationCode || '',
          useSwitch: input.useSwitch ?? true,
          amountMinor: input.amountMinor,
          currency: input.currency,
          note: input.note || '',
        }),
      },
      cfg.timeoutMs ?? 10000
    );
    const latencyMs = Date.now() - started;
    if (status === 401 || status === 403) {
      mapPalPayHttpError(status, json);
    }
    const ok = status >= 200 && status < 300 && json.success !== false;
    const result = (json.result && typeof json.result === 'object'
      ? (json.result as Record<string, unknown>)
      : json) as Record<string, unknown>;
    const token = String(result.transferToken || result.token || '').trim();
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
    const cfg = assertProviderReady('PALPAY', input.config);
    const useDirect = input.transferMode === 'DIRECT_TRANSFER';
    const url = buildPalPayUrl(cfg.baseUrl, useDirect ? PALPAY_PATHS.confirmDirect : PALPAY_PATHS.confirmFriend);
    const { status, json } = await fetchJsonSafe(
      url,
      {
        method: 'POST',
        headers: buildHeaders(cfg, input.idempotencyKey),
        body: JSON.stringify({
          referenceNumber: input.referenceNumber,
          idempotencyKey: input.idempotencyKey,
          senderAccountNumber: input.senderAccountNumber,
          mobileNumber: input.recipientIdentifier,
          receiverAccount: input.recipientIdentifier,
          bankNumber: input.bankNumber || '89',
          destinationCode: input.destinationCode || '',
          useSwitch: input.useSwitch ?? true,
          transferToken: input.providerRequestToken || '',
          amountMinor: input.amountMinor,
          currency: input.currency,
          note: input.note || '',
        }),
      },
      cfg.timeoutMs ?? 12000
    );
    const latencyMs = Date.now() - started;
    if (status === 401 || status === 403) {
      mapPalPayHttpError(status, json);
    }
    const ok = status >= 200 && status < 300 && json.success !== false;
    const result = (json.result && typeof json.result === 'object'
      ? (json.result as Record<string, unknown>)
      : json) as Record<string, unknown>;
    const externalTxId = String(
      result.transactionId || result.transId || result.reference || input.referenceNumber
    ).slice(0, 128);

    return {
      provider: 'PALPAY',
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
    const cfg = assertProviderReady('PALPAY', input.config);
    const url = buildPalPayUrl(cfg.baseUrl, PALPAY_PATHS.history);
    const { status, json } = await fetchJsonSafe(
      url,
      {
        method: 'POST',
        headers: buildHeaders(cfg),
        body: JSON.stringify({ referenceNumber: input.referenceNumber }),
      },
      cfg.timeoutMs ?? 9000
    );
    const latencyMs = Date.now() - started;
    if (status === 401 || status === 403) {
      mapPalPayHttpError(status, json);
    }
    const records = Array.isArray(json.records)
      ? (json.records as Array<Record<string, unknown>>)
      : Array.isArray(json.result)
      ? (json.result as Array<Record<string, unknown>>)
      : [];
    const matched = records.find(
      (r) => String(r.reference || r.referenceNumber || '') === input.referenceNumber
    );
    const rawStatus = String(matched?.status || '').toUpperCase();
    const mappedStatus: TransferLifecycleStatus =
      rawStatus === 'SUCCESSFUL' || rawStatus === 'SETTLED' || rawStatus === 'POSTED'
        ? 'SETTLED'
        : rawStatus === 'FAILED' || rawStatus === 'CANCELLED' || rawStatus === 'REVERSED'
        ? 'FAILED'
        : matched
        ? 'PROCESSING'
        : 'UNKNOWN';

    return {
      provider: 'PALPAY',
      referenceNumber: input.referenceNumber,
      externalTxId: input.externalTxId,
      status: mappedStatus,
      retryAllowed: mappedStatus === 'FAILED',
      httpStatus: status,
      latencyMs,
      reasonAr:
        mappedStatus === 'FAILED'
          ? 'تأكد فشل العملية لدى PalPay، يمكن إعادة المحاولة بأمان'
          : 'حالة العملية ليست فاشلة نهائياً — يُمنع التكرار قبل التسوية',
    };
  }

  async executeTransfer(input: ExternalTransferInput): Promise<ExternalTransferResult> {
    if (!Number.isSafeInteger(input.amountMinor) || input.amountMinor <= 0) {
      throw new PaymentValidationError({
        provider: 'PALPAY',
        message: 'مبلغ التحويل غير صالح ويجب أن يكون أكبر من صفر',
      });
    }
    const pre = await this.preTransfer(input);
    if (!pre.ok) {
      return {
        provider: 'PALPAY',
        accepted: false,
        status: 'FAILED',
        referenceNumber: input.referenceNumber,
        idempotencyKey: input.idempotencyKey,
        externalTxId: '',
        httpStatus: pre.httpStatus,
        latencyMs: pre.latencyMs,
        error: pre.error || 'فشلت مرحلة تجهيز التحويل في PalPay',
      };
    }
    return this.confirmTransfer({
      ...input,
      providerRequestToken: pre.providerRequestToken || input.providerRequestToken,
    });
  }
}
