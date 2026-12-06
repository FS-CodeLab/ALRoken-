import { JawwalPayAdapter } from './jawwalpay.adapter';
import { PalPayAdapter } from './palpay.adapter';
import { PaymentValidationError } from './payment.errors';
import { assertProviderReady, validateProviderConfig } from './payment.guard';
import type {
  ExternalTransferInput,
  ExternalTransferResult,
  PaymentProviderAdapter,
  PaymentProviderId,
} from './payment.types';

const palpayAdapter = new PalPayAdapter();
const jawwalAdapter = new JawwalPayAdapter();

// In-memory idempotency cache keyed by `${provider}:${idempotencyKey}`
const idempotentTransferLedger = new Map<string, ExternalTransferResult>();

export function getPaymentAdapter(provider: PaymentProviderId): PaymentProviderAdapter {
  if (provider === 'PALPAY') return palpayAdapter;
  if (provider === 'JAWWALPAY') return jawwalAdapter;
  throw new PaymentValidationError({
    provider,
    message: 'بوابة RUKN_WALLET تُدار محلياً عبر دفتر الأستاذ الداخلي وواجهة الشركاء /api/v1/*',
  });
}

export function clearTransferIdempotencyCacheForTests(): void {
  idempotentTransferLedger.clear();
}

export async function executeExternalTransfer(
  input: ExternalTransferInput
): Promise<ExternalTransferResult> {
  const cleanKey = String(input.idempotencyKey || '').trim();
  if (!cleanKey) {
    throw new PaymentValidationError({
      provider: input.provider,
      message: 'مفتاح منع التكرار Idempotency-Key مطلوب لكل عملية تحويل خارجية',
    });
  }

  // Always enforce strict server readiness guard BEFORE executing transfer
  assertProviderReady(input.provider, input.config);

  const cacheKey = `${input.provider}:${cleanKey}`;
  const existing = idempotentTransferLedger.get(cacheKey);
  if (existing) {
    // If previous attempt ended in uncertain status, verify live status before allowing any retry
    if (
      existing.status === 'PENDING' ||
      existing.status === 'PROCESSING' ||
      existing.status === 'UNKNOWN'
    ) {
      const adapter = getPaymentAdapter(input.provider);
      const inquiry = await adapter.inquireStatus({
        provider: input.provider,
        referenceNumber: existing.referenceNumber,
        externalTxId: existing.externalTxId,
        config: input.config,
      });
      if (!inquiry.retryAllowed) {
        return {
          ...existing,
          status: inquiry.status,
          idempotentReplay: true,
        };
      }
    } else {
      return {
        ...existing,
        idempotentReplay: true,
      };
    }
  }

  const adapter = getPaymentAdapter(input.provider);
  const result = await adapter.executeTransfer(input);
  idempotentTransferLedger.set(cacheKey, result);
  return result;
}

export { assertProviderReady, validateProviderConfig };
