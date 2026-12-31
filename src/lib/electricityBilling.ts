/**
 * RUKN electricity billing domain module.
 * Validates provider-issued meter readings and creates zero-fee ledger drafts.
 * It never posts money; posting belongs to the trusted server ledger.
 */
export type ElectricityPaymentStatus = 'PENDING' | 'RESERVED' | 'PROCESSING' | 'PAID' | 'FAILED' | 'UNKNOWN' | 'REVERSED';
export interface MeterReading { previousKwh: number; currentKwh: number; readAt: string; }
export interface TariffTier { upToKwh: number | null; rateMinorPerKwh: number; }
export interface ElectricityTariff { tariffId: string; currency: 'ILS'; tiers: TariffTier[]; fixedChargeMinor: number; version: string; }
export interface ElectricityBillQuote {
  providerId: 'abu_hasira'; accountReference: string; billReference: string; currency: 'ILS';
  previousKwh: number; currentKwh: number; consumedKwh: number; energyAmountMinor: number;
  fixedChargeMinor: number; totalAmountMinor: number; tariffId: string; tariffVersion: string;
  commissionMinor: 0; quotedAt: string;
}
export interface ElectricityLedgerDraft {
  currency: 'ILS'; amountMinor: number; commissionMinor: 0;
  entries: Array<{ accountCode: 'CUSTOMER_WALLET' | 'PROVIDER_PAYABLE_ABU_HASIRA'; ownerId: string; direction: 'DEBIT' | 'CREDIT'; amountMinor: number; }>;
}
const positive = (n: number) => Number.isSafeInteger(n) && n > 0;
const nonNegative = (n: number) => Number.isSafeInteger(n) && n >= 0;

export function validateAccountReference(value: string): string {
  const normalized = value.trim();
  if (!/^[A-Za-z0-9_-]{4,64}$/.test(normalized)) throw new Error('رقم اشتراك الكهرباء غير صالح');
  return normalized;
}

export function calculateElectricityBill(input: {
  accountReference: string; billReference: string; reading: MeterReading; tariff: ElectricityTariff; quotedAt?: string;
}): ElectricityBillQuote {
  const accountReference = validateAccountReference(input.accountReference);
  const billReference = input.billReference.trim();
  if (!/^[A-Za-z0-9_-]{4,100}$/.test(billReference)) throw new Error('مرجع الفاتورة غير صالح');
  const { previousKwh, currentKwh, readAt } = input.reading;
  if (!nonNegative(previousKwh) || !nonNegative(currentKwh) || currentKwh < previousKwh) {
    throw new Error('قراءات العداد غير صالحة أو القراءة الحالية أقل من السابقة');
  }
  if (!Number.isFinite(Date.parse(readAt))) throw new Error('تاريخ قراءة العداد غير صالح');
  const tariff = input.tariff;
  if (!tariff.tariffId.trim() || !tariff.version.trim() || !tariff.tiers.length) throw new Error('تعرفة الكهرباء غير مكتملة أو غير معتمدة');
  if (!nonNegative(tariff.fixedChargeMinor)) throw new Error('الرسوم الثابتة غير صالحة');

  let previousUpper = 0;
  let remaining = currentKwh - previousKwh;
  let energyAmountMinor = 0;
  for (const tier of tariff.tiers) {
    if (!nonNegative(tier.rateMinorPerKwh)) throw new Error('سعر الكيلوواط غير صالح');
    if (tier.upToKwh !== null && (!positive(tier.upToKwh) || tier.upToKwh <= previousUpper)) throw new Error('شرائح التعرفة غير مرتبة');
    const capacity = tier.upToKwh === null ? remaining : Math.max(0, tier.upToKwh - previousUpper);
    const units = Math.min(remaining, capacity);
    energyAmountMinor += units * tier.rateMinorPerKwh;
    if (!Number.isSafeInteger(energyAmountMinor)) throw new Error('قيمة الفاتورة خارج النطاق');
    remaining -= units;
    if (tier.upToKwh !== null) previousUpper = tier.upToKwh;
    if (remaining === 0) break;
  }
  if (remaining > 0) throw new Error('شرائح التعرفة لا تغطي كامل الاستهلاك');
  const totalAmountMinor = energyAmountMinor + tariff.fixedChargeMinor;
  if (!positive(totalAmountMinor)) throw new Error('قيمة الفاتورة يجب أن تكون أكبر من صفر');
  return {
    providerId: 'abu_hasira', accountReference, billReference, currency: 'ILS',
    previousKwh, currentKwh, consumedKwh: currentKwh - previousKwh, energyAmountMinor,
    fixedChargeMinor: tariff.fixedChargeMinor, totalAmountMinor, tariffId: tariff.tariffId,
    tariffVersion: tariff.version, commissionMinor: 0, quotedAt: input.quotedAt ?? new Date().toISOString(),
  };
}

export function createAbuHasiraLedgerDraft(input: { customerUid: string; providerAccountId: string; quote: ElectricityBillQuote; }): ElectricityLedgerDraft {
  if (!input.customerUid.trim() || !input.providerAccountId.trim()) throw new Error('حساب العميل أو حساب الشركة غير محدد');
  if (!positive(input.quote.totalAmountMinor) || input.quote.commissionMinor !== 0) throw new Error('مبلغ الفاتورة أو العمولة غير صالح');
  return {
    currency: 'ILS', amountMinor: input.quote.totalAmountMinor, commissionMinor: 0,
    entries: [
      { accountCode: 'CUSTOMER_WALLET', ownerId: input.customerUid, direction: 'DEBIT', amountMinor: input.quote.totalAmountMinor },
      { accountCode: 'PROVIDER_PAYABLE_ABU_HASIRA', ownerId: input.providerAccountId, direction: 'CREDIT', amountMinor: input.quote.totalAmountMinor },
    ],
  };
}

export function assertElectricityPaymentTransition(current: ElectricityPaymentStatus, next: ElectricityPaymentStatus): void {
  const allowed: Record<ElectricityPaymentStatus, ElectricityPaymentStatus[]> = {
    PENDING: ['RESERVED', 'FAILED', 'UNKNOWN'], RESERVED: ['PROCESSING', 'FAILED', 'UNKNOWN'],
    PROCESSING: ['PAID', 'FAILED', 'UNKNOWN'], UNKNOWN: ['PAID', 'FAILED'],
    PAID: ['REVERSED'], FAILED: [], REVERSED: [],
  };
  if (!allowed[current].includes(next)) throw new Error('انتقال حالة الدفع غير مسموح: ' + current + ' -> ' + next);
}

export function electricityPaymentIdempotencyKey(providerBillReference: string): string {
  const ref = providerBillReference.trim();
  if (!/^[A-Za-z0-9_-]{4,100}$/.test(ref)) throw new Error('مرجع الفاتورة غير صالح');
  return 'electricity:abu_hasira:' + ref;
}
