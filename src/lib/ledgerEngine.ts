export type Currency = 'ILS' | 'USD' | 'JOD' | 'EGP';
export const SUPPORTED_CURRENCIES: Currency[] = ['ILS', 'USD', 'JOD', 'EGP'];

export const CURRENCY_METADATA: Record<
  Currency,
  {
    code: Currency;
    nameAr: string;
    nameEn: string;
    symbol: string;
    decimals: number;
    minorScale: number;
    minorUnitAr: string;
    minorUnitEn: string;
  }
> = {
  ILS: {
    code: 'ILS',
    nameAr: 'شيكل إسرائيلي',
    nameEn: 'Israeli New Shekel',
    symbol: '₪',
    decimals: 2,
    minorScale: 100,
    minorUnitAr: 'أغورة',
    minorUnitEn: 'Agorot',
  },
  USD: {
    code: 'USD',
    nameAr: 'دولار أمريكي',
    nameEn: 'US Dollar',
    symbol: '$',
    decimals: 2,
    minorScale: 100,
    minorUnitAr: 'سنت',
    minorUnitEn: 'Cent',
  },
  JOD: {
    code: 'JOD',
    nameAr: 'دينار أردني',
    nameEn: 'Jordanian Dinar',
    symbol: 'د.أ',
    decimals: 3,
    minorScale: 1000,
    minorUnitAr: 'فلس',
    minorUnitEn: 'Fils',
  },
  EGP: {
    code: 'EGP',
    nameAr: 'جنيه مصري',
    nameEn: 'Egyptian Pound',
    symbol: 'ج.م',
    decimals: 2,
    minorScale: 100,
    minorUnitAr: 'قرش',
    minorUnitEn: 'Piastre',
  },
};

export type KycStatus =
  | 'PENDING'
  | 'PHONE_VERIFIED'
  | 'UNDER_REVIEW'
  | 'VERIFIED'
  | 'REJECTED'
  | 'SUSPENDED'
  | 'RESTRICTED';

export type AdminRole =
  | 'SUPER_ADMIN'
  | 'FINANCE_MANAGER'
  | 'KYC_OFFICER'
  | 'COMPLIANCE_OFFICER'
  | 'RISK_MANAGER'
  | 'OPERATIONS_MANAGER'
  | 'CUSTOMER_SUPPORT'
  | 'MERCHANT_MANAGER'
  | 'AGENT_MANAGER'
  | 'AUDITOR'
  | 'DATA_ANALYST'
  | 'INTEGRATIONS_OFFICER'
  | 'STAFF';

export type WithdrawalStatus =
  | 'CREATED'
  | 'PENDING'
  | 'RESERVED'
  | 'APPROVED'
  | 'CASH_PAID'
  | 'SETTLED'
  | 'CANCELLED'
  | 'EXPIRED'
  | 'REVERSED'
  | 'DISPUTED';

export interface FeeCalculationResult {
  allowed: boolean;
  reason?: string;
  amountMinor: number;
  feeMinor: number;
  totalDebitMinor: number;
  recipientCreditMinor: number;
  feeRuleSnapshot: string;
}

export interface LedgerEntryDraft {
  accountCode: string;
  uid: string;
  direction: 'DEBIT' | 'CREDIT';
  currency: Currency;
  amountMinor: number;
  balanceAfterMinor: number;
  fundingSourceId?: string;
}

export interface AidPolicy {
  programId: string;
  name: string;
  fundingSourceId: string;
  currency: Currency;
  allowTransfer: boolean;
  allowCashWithdrawal: boolean;
  allowMerchantPurchase: boolean;
  allowSpecificMerchant?: boolean;
  allowPartialSpending?: boolean;
  allowSubscriptionFee?: boolean;
  allowRefund?: boolean;
  classificationAfterTransfer: 'PERSONAL' | 'RESTRICTED';
  status: 'ACTIVE' | 'PAUSED' | 'EXPIRED';
  beneficiaryCapMinor: number;
}

export function getMinorScale(currency: Currency): number {
  return currency === 'JOD' ? 1000 : 100;
}

export function getDecimals(currency: Currency): number {
  return currency === 'JOD' ? 3 : 2;
}

export function getCurrencySymbol(currency: Currency): string {
  switch (currency) {
    case 'ILS':
      return '₪';
    case 'USD':
      return '$';
    case 'JOD':
      return 'د.أ';
    case 'EGP':
      return 'ج.م';
  }
}

export function toMinorUnits(amountInput: string | number, currency: Currency): number {
  const scale = getMinorScale(currency);
  const str = typeof amountInput === 'number' ? amountInput.toFixed(getDecimals(currency)) : String(amountInput).trim();
  if (!/^\d+(\.\d+)?$/.test(str)) {
    throw new Error('صيغة المبلغ غير صالحة');
  }
  const [wholePart, fracPart = ''] = str.split('.');
  const decimals = getDecimals(currency);
  const paddedFrac = (fracPart + '000').slice(0, decimals);
  const minor = parseInt(wholePart, 10) * scale + parseInt(paddedFrac || '0', 10);
  if (!Number.isSafeInteger(minor) || minor < 0) {
    throw new Error('المبلغ خارج النطاق المسموح');
  }
  return minor;
}

export function formatMinorUnits(minor: number, currency: Currency, includeSymbol = true): string {
  const scale = getMinorScale(currency);
  const decimals = getDecimals(currency);
  const safeMinor = Number.isFinite(minor) ? Math.trunc(minor) : 0;
  const sign = safeMinor < 0 ? '-' : '';
  const abs = Math.abs(safeMinor);
  const whole = Math.floor(abs / scale);
  const frac = String(abs % scale).padStart(decimals, '0');
  const formatted = `${sign}${whole.toLocaleString('en-US')}.${frac}`;
  return includeSymbol ? `${formatted} ${getCurrencySymbol(currency)}` : formatted;
}

/**
 * RUKN TRANSFER ENGINE — EXTRA Fee Model
 * Fee is added on top of transfer amount; recipient receives 100% of amount.
 */
export function calculateTransferFee(
  amountMinor: number,
  currency: Currency,
  over3000IlsFlatFeeMinor: number = 0
): FeeCalculationResult {
  if (!Number.isInteger(amountMinor) || amountMinor <= 0) {
    return {
      allowed: false,
      reason: 'يجب أن يكون مبلغ التحويل أكبر من صفر',
      amountMinor: 0,
      feeMinor: 0,
      totalDebitMinor: 0,
      recipientCreditMinor: 0,
      feeRuleSnapshot: 'INVALID_AMOUNT',
    };
  }

  if (currency === 'ILS') {
    if (amountMinor < 100) {
      return {
        allowed: false,
        reason: 'المبالغ الأقل من 1.00 ₪ لا تنفذ حتى اعتماد تعرفة مناسبة',
        amountMinor,
        feeMinor: 0,
        totalDebitMinor: 0,
        recipientCreditMinor: 0,
        feeRuleSnapshot: 'ILS_BELOW_1_BLOCKED',
      };
    }
    let feeMinor = 0;
    let tierLabel = '';
    if (amountMinor <= 5000) {
      feeMinor = 50;
      tierLabel = 'ILS_TIER_1_50:0.50';
    } else if (amountMinor <= 10000) {
      feeMinor = 100;
      tierLabel = 'ILS_TIER_50_100:1.00';
    } else if (amountMinor <= 25000) {
      feeMinor = 150;
      tierLabel = 'ILS_TIER_100_250:1.50';
    } else if (amountMinor <= 50000) {
      feeMinor = 200;
      tierLabel = 'ILS_TIER_250_500:2.00';
    } else if (amountMinor <= 100000) {
      feeMinor = 300;
      tierLabel = 'ILS_TIER_500_1000:3.00';
    } else if (amountMinor <= 300000) {
      feeMinor = 500;
      tierLabel = 'ILS_TIER_1000_3000:5.00';
    } else {
      if (!Number.isInteger(over3000IlsFlatFeeMinor) || over3000IlsFlatFeeMinor <= 0) {
        return {
          allowed: false,
          reason: 'لا تنفذ تحويلات أكثر من 3,000 ₪ دون وجود تعرفة ثابتة فعالة ومعتمدة من المدير',
          amountMinor,
          feeMinor: 0,
          totalDebitMinor: 0,
          recipientCreditMinor: 0,
          feeRuleSnapshot: 'ILS_OVER_3000_UNAPPROVED',
        };
      }
      feeMinor = over3000IlsFlatFeeMinor;
      tierLabel = `ILS_TIER_OVER_3000_APPROVED:${(over3000IlsFlatFeeMinor / 100).toFixed(2)}`;
    }

    return {
      allowed: true,
      amountMinor,
      feeMinor,
      totalDebitMinor: amountMinor + feeMinor,
      recipientCreditMinor: amountMinor,
      feeRuleSnapshot: `EXTRA|${tierLabel}`,
    };
  }

  if (currency === 'USD') {
    if (amountMinor < 100) {
      return {
        allowed: false,
        reason: 'الحد الأدنى للتحويل بالدولار هو 1.00 $',
        amountMinor,
        feeMinor: 0,
        totalDebitMinor: 0,
        recipientCreditMinor: 0,
        feeRuleSnapshot: 'USD_BELOW_1_BLOCKED',
      };
    }
    const feeMinor = amountMinor <= 10000 ? 50 : amountMinor <= 50000 ? 100 : 200;
    return {
      allowed: true,
      amountMinor,
      feeMinor,
      totalDebitMinor: amountMinor + feeMinor,
      recipientCreditMinor: amountMinor,
      feeRuleSnapshot: `EXTRA|USD_TIER:${(feeMinor / 100).toFixed(2)}`,
    };
  }

  if (currency === 'EGP') {
    if (amountMinor < 100) {
      return {
        allowed: false,
        reason: 'الحد الأدنى للتحويل بالجنيه المصري هو 1.00 ج.م',
        amountMinor,
        feeMinor: 0,
        totalDebitMinor: 0,
        recipientCreditMinor: 0,
        feeRuleSnapshot: 'EGP_BELOW_1_BLOCKED',
      };
    }
    // 1.00 EGP (<= 1,000 EGP), 3.00 EGP (<= 5,000 EGP), 5.00 EGP (<= 20,000 EGP), 10.00 EGP (> 20,000 EGP)
    const feeMinor =
      amountMinor <= 100000
        ? 100
        : amountMinor <= 500000
          ? 300
          : amountMinor <= 2000000
            ? 500
            : 1000;
    return {
      allowed: true,
      amountMinor,
      feeMinor,
      totalDebitMinor: amountMinor + feeMinor,
      recipientCreditMinor: amountMinor,
      feeRuleSnapshot: `EXTRA|EGP_TIER:${(feeMinor / 100).toFixed(2)}`,
    };
  }

  // JOD (1000 fils = 1 JOD)
  if (amountMinor < 1000) {
    return {
      allowed: false,
      reason: 'الحد الأدنى للتحويل بالدينار هو 1.000 د.أ',
      amountMinor,
      feeMinor: 0,
      totalDebitMinor: 0,
      recipientCreditMinor: 0,
      feeRuleSnapshot: 'JOD_BELOW_1_BLOCKED',
    };
  }
  const feeMinor = amountMinor <= 100000 ? 350 : amountMinor <= 500000 ? 750 : 1500;
  return {
    allowed: true,
    amountMinor,
    feeMinor,
    totalDebitMinor: amountMinor + feeMinor,
    recipientCreditMinor: amountMinor,
    feeRuleSnapshot: `EXTRA|JOD_TIER:${(feeMinor / 1000).toFixed(3)}`,
  };
}

export interface FxQuoteResult {
  allowed: boolean;
  reason?: string;
  sourceCurrency: Currency;
  targetCurrency: Currency;
  sourceDebitMinor: number;
  targetCreditMinor: number;
  midRate: number;
  effectiveRate: number;
  spreadBps: number;
  spreadRevenueIlsMinor: number;
  rateSnapshot: string;
}

/**
 * RUKN MULTI-CURRENCY FX ENGINE
 * Converts between ILS (100), USD (100), JOD (1000), EGP (100) deterministically with configurable spread bps or explicit pair rate.
 */
export function calculateFxQuote(params: {
  amountMinor: number;
  fromCurrency: Currency;
  toCurrency: Currency;
  usdToIls: number;
  jodToIls: number;
  egpToIls?: number;
  pairRateOverride?: number;
  spreadBps?: number;
}): FxQuoteResult {
  const spreadBps = Math.max(0, Math.min(1000, Math.trunc(params.spreadBps ?? 50)));
  if (params.fromCurrency === params.toCurrency) {
    return {
      allowed: false,
      reason: 'يرجى اختيار عملتين مختلفتين للصرف',
      sourceCurrency: params.fromCurrency,
      targetCurrency: params.toCurrency,
      sourceDebitMinor: 0,
      targetCreditMinor: 0,
      midRate: 1,
      effectiveRate: 1,
      spreadBps,
      spreadRevenueIlsMinor: 0,
      rateSnapshot: 'SAME_CURRENCY_INVALID',
    };
  }
  if (!Number.isInteger(params.amountMinor) || params.amountMinor <= 0) {
    return {
      allowed: false,
      reason: 'يجب أن يكون مبلغ الصرف أكبر من صفر',
      sourceCurrency: params.fromCurrency,
      targetCurrency: params.toCurrency,
      sourceDebitMinor: 0,
      targetCreditMinor: 0,
      midRate: 0,
      effectiveRate: 0,
      spreadBps,
      spreadRevenueIlsMinor: 0,
      rateSnapshot: 'INVALID_AMOUNT',
    };
  }
  const egpToIls = params.egpToIls && params.egpToIls > 0 ? params.egpToIls : 0.072;
  if (!(params.usdToIls > 0 && params.jodToIls > 0 && egpToIls > 0)) {
    return {
      allowed: false,
      reason: 'أسعار الصرف غير مضبوطة حالياً',
      sourceCurrency: params.fromCurrency,
      targetCurrency: params.toCurrency,
      sourceDebitMinor: 0,
      targetCreditMinor: 0,
      midRate: 0,
      effectiveRate: 0,
      spreadBps,
      spreadRevenueIlsMinor: 0,
      rateSnapshot: 'INVALID_RATES',
    };
  }

  const ilsPerUnit: Record<Currency, number> = {
    ILS: 1,
    USD: params.usdToIls,
    JOD: params.jodToIls,
    EGP: egpToIls,
  };

  const midRate =
    params.pairRateOverride && params.pairRateOverride > 0
      ? params.pairRateOverride
      : ilsPerUnit[params.fromCurrency] / ilsPerUnit[params.toCurrency];
  const effectiveRate = midRate * ((10000 - spreadBps) / 10000);

  const sourceMajor = params.amountMinor / getMinorScale(params.fromCurrency);
  const targetCreditMinor = Math.floor(sourceMajor * effectiveRate * getMinorScale(params.toCurrency) + 1e-6);

  if (targetCreditMinor <= 0) {
    return {
      allowed: false,
      reason: 'المبلغ أقل من الحد الأدنى القابل للتحويل',
      sourceCurrency: params.fromCurrency,
      targetCurrency: params.toCurrency,
      sourceDebitMinor: 0,
      targetCreditMinor: 0,
      midRate,
      effectiveRate,
      spreadBps,
      spreadRevenueIlsMinor: 0,
      rateSnapshot: 'FX_BELOW_MINIMUM',
    };
  }

  const midIlsMinor = Math.round(sourceMajor * ilsPerUnit[params.fromCurrency] * 100);
  const spreadRevenueIlsMinor = Math.max(0, Math.round((midIlsMinor * spreadBps) / 10000));

  return {
    allowed: true,
    sourceCurrency: params.fromCurrency,
    targetCurrency: params.toCurrency,
    sourceDebitMinor: params.amountMinor,
    targetCreditMinor,
    midRate: Number(midRate.toFixed(6)),
    effectiveRate: Number(effectiveRate.toFixed(6)),
    spreadBps,
    spreadRevenueIlsMinor,
    rateSnapshot: `FX|${params.fromCurrency}->${params.toCurrency}|EFF=${effectiveRate.toFixed(4)}|SPREAD=${spreadBps}bps`,
  };
}

/**
 * Verifies Double-Entry Accounting Invariant: Sum(DEBIT) === Sum(CREDIT)
 */
export function verifyDoubleEntryBalance(entries: LedgerEntryDraft[]): {
  balanced: boolean;
  totalDebitsMinor: number;
  totalCreditsMinor: number;
} {
  let totalDebitsMinor = 0;
  let totalCreditsMinor = 0;
  for (const e of entries) {
    if (!Number.isInteger(e.amountMinor) || e.amountMinor <= 0) {
      return { balanced: false, totalDebitsMinor, totalCreditsMinor };
    }
    if (e.direction === 'DEBIT') {
      totalDebitsMinor += e.amountMinor;
    } else {
      totalCreditsMinor += e.amountMinor;
    }
  }
  return {
    balanced: totalDebitsMinor > 0 && totalDebitsMinor === totalCreditsMinor,
    totalDebitsMinor,
    totalCreditsMinor,
  };
}

/**
 * Validates whether an Aid Program permits a specific operation
 */
export function validateAidOperation(
  policy: AidPolicy,
  operation: 'TRANSFER' | 'CASH_WITHDRAWAL' | 'MERCHANT_PURCHASE' | 'SUBSCRIPTION_FEE',
  amountMinor: number
): { allowed: boolean; reason?: string; recipientClassification: 'PERSONAL' | 'RESTRICTED' } {
  if (policy.status !== 'ACTIVE') {
    return { allowed: false, reason: 'برنامج المساعدة غير فعال حالياً', recipientClassification: 'RESTRICTED' };
  }
  if (amountMinor <= 0) {
    return { allowed: false, reason: 'المبلغ غير صالح', recipientClassification: 'RESTRICTED' };
  }
  if (policy.beneficiaryCapMinor > 0 && amountMinor > policy.beneficiaryCapMinor) {
    return { allowed: false, reason: 'المبلغ يتجاوز سقف المستفيد المسموح به', recipientClassification: 'RESTRICTED' };
  }
  if (operation === 'TRANSFER' && !policy.allowTransfer) {
    return {
      allowed: false,
      reason: 'سياسة برنامج المساعدة المقيدة لا تسمح بالتحويل أو إعادة التصنيف',
      recipientClassification: 'RESTRICTED',
    };
  }
  if (operation === 'CASH_WITHDRAWAL' && !policy.allowCashWithdrawal) {
    return { allowed: false, reason: 'سياسة المساعدة لا تسمح بالسحب النقدي', recipientClassification: 'RESTRICTED' };
  }
  if (operation === 'MERCHANT_PURCHASE' && !policy.allowMerchantPurchase) {
    return { allowed: false, reason: 'سياسة المساعدة لا تسمح بالشراء لدى التجار', recipientClassification: 'RESTRICTED' };
  }
  if (operation === 'SUBSCRIPTION_FEE' && !policy.allowSubscriptionFee) {
    return { allowed: false, reason: 'سياسة المساعدة لا تسمح بخصم رسوم الاشتراك من هذا الرصيد', recipientClassification: 'RESTRICTED' };
  }
  return {
    allowed: true,
    recipientClassification: policy.classificationAfterTransfer,
  };
}

/**
 * Normalizes Palestinian / regional phone numbers to strict E.164
 */
export function normalizePhoneE164(rawPhone: string, countryCode: string = '+970'): string {
  const digits = rawPhone.replace(/[^\d+]/g, '');
  if (digits.startsWith('+')) {
    const cleaned = '+' + digits.slice(1).replace(/\D/g, '');
    if (!/^\+[1-9]\d{7,14}$/.test(cleaned)) {
      throw new Error('رقم الجوال بصيغة دولية غير صالحة');
    }
    return cleaned;
  }
  const cleanCode = countryCode.startsWith('+') ? countryCode : `+${countryCode.replace(/\D/g, '')}`;
  const national = digits.replace(/^0+/, '');
  const full = `${cleanCode}${national}`;
  if (!/^\+[1-9]\d{7,14}$/.test(full)) {
    throw new Error('يرجى إدخال رقم جوال صحيح');
  }
  return full;
}

export function maskPhone(phoneE164: string): string {
  if (phoneE164.length < 7) return '***';
  return `${phoneE164.slice(0, 5)}****${phoneE164.slice(-3)}`;
}

export async function sha256Hex(input: string): Promise<string> {
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.subtle) {
    const data = new TextEncoder().encode(input);
    const hashBuffer = await globalThis.crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(hashBuffer))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  const { createHash } = await import('node:crypto');
  return createHash('sha256').update(input).digest('hex');
}

export function generateReferenceNumber(prefix: string = 'RKN'): string {
  const datePart = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  const randPart = Math.random().toString(36).substring(2, 8).toUpperCase();
  return `${prefix}-${datePart}-${randPart}`;
}

export const ROLE_PERMISSIONS: Record<
  AdminRole,
  {
    labelAr: string;
    labelEn: string;
    canApproveKyc: boolean;
    canControlOperations: boolean;
    canManageIntegrations: boolean;
    canManageUsers: boolean;
    canRecoverAccess: boolean;
    canManageAid: boolean;
    canManageCorporate: boolean;
    canManageMerchantsAgents: boolean;
    canExportReports: boolean;
  }
> = {
  SUPER_ADMIN: {
    labelAr: 'المدير العام',
    labelEn: 'Super Admin',
    canApproveKyc: true,
    canControlOperations: true,
    canManageIntegrations: true,
    canManageUsers: true,
    canRecoverAccess: true,
    canManageAid: true,
    canManageCorporate: true,
    canManageMerchantsAgents: true,
    canExportReports: true,
  },
  FINANCE_MANAGER: {
    labelAr: 'المدير المالي',
    labelEn: 'Finance Manager',
    canApproveKyc: false,
    canControlOperations: true,
    canManageIntegrations: false,
    canManageUsers: false,
    canRecoverAccess: false,
    canManageAid: true,
    canManageCorporate: true,
    canManageMerchantsAgents: true,
    canExportReports: true,
  },
  KYC_OFFICER: {
    labelAr: 'موظف التوثيق KYC',
    labelEn: 'KYC Officer',
    canApproveKyc: true,
    canControlOperations: false,
    canManageIntegrations: false,
    canManageUsers: false,
    canRecoverAccess: true,
    canManageAid: false,
    canManageCorporate: false,
    canManageMerchantsAgents: false,
    canExportReports: false,
  },
  COMPLIANCE_OFFICER: {
    labelAr: 'مسؤول الامتثال',
    labelEn: 'Compliance Officer',
    canApproveKyc: true,
    canControlOperations: true,
    canManageIntegrations: false,
    canManageUsers: false,
    canRecoverAccess: false,
    canManageAid: true,
    canManageCorporate: false,
    canManageMerchantsAgents: false,
    canExportReports: true,
  },
  RISK_MANAGER: {
    labelAr: 'مدير المخاطر',
    labelEn: 'Risk Manager',
    canApproveKyc: false,
    canControlOperations: true,
    canManageIntegrations: false,
    canManageUsers: false,
    canRecoverAccess: false,
    canManageAid: false,
    canManageCorporate: false,
    canManageMerchantsAgents: false,
    canExportReports: true,
  },
  OPERATIONS_MANAGER: {
    labelAr: 'مدير العمليات',
    labelEn: 'Operations Manager',
    canApproveKyc: true,
    canControlOperations: true,
    canManageIntegrations: false,
    canManageUsers: false,
    canRecoverAccess: true,
    canManageAid: true,
    canManageCorporate: false,
    canManageMerchantsAgents: true,
    canExportReports: true,
  },
  CUSTOMER_SUPPORT: {
    labelAr: 'الدعم الفني',
    labelEn: 'Customer Support',
    canApproveKyc: false,
    canControlOperations: false,
    canManageIntegrations: false,
    canManageUsers: false,
    canRecoverAccess: true,
    canManageAid: false,
    canManageCorporate: false,
    canManageMerchantsAgents: false,
    canExportReports: false,
  },
  MERCHANT_MANAGER: {
    labelAr: 'مدير التجار',
    labelEn: 'Merchant Manager',
    canApproveKyc: false,
    canControlOperations: false,
    canManageIntegrations: false,
    canManageUsers: false,
    canRecoverAccess: false,
    canManageAid: false,
    canManageCorporate: false,
    canManageMerchantsAgents: true,
    canExportReports: true,
  },
  AGENT_MANAGER: {
    labelAr: 'مدير الوكلاء',
    labelEn: 'Agent Manager',
    canApproveKyc: false,
    canControlOperations: false,
    canManageIntegrations: false,
    canManageUsers: false,
    canRecoverAccess: false,
    canManageAid: false,
    canManageCorporate: false,
    canManageMerchantsAgents: true,
    canExportReports: true,
  },
  AUDITOR: {
    labelAr: 'المدقق الداخلي',
    labelEn: 'Auditor',
    canApproveKyc: false,
    canControlOperations: false,
    canManageIntegrations: false,
    canManageUsers: false,
    canRecoverAccess: false,
    canManageAid: false,
    canManageCorporate: false,
    canManageMerchantsAgents: false,
    canExportReports: true,
  },
  DATA_ANALYST: {
    labelAr: 'محلل البيانات',
    labelEn: 'Data Analyst',
    canApproveKyc: false,
    canControlOperations: false,
    canManageIntegrations: false,
    canManageUsers: false,
    canRecoverAccess: false,
    canManageAid: false,
    canManageCorporate: false,
    canManageMerchantsAgents: false,
    canExportReports: true,
  },
  INTEGRATIONS_OFFICER: {
    labelAr: 'مسؤول الربط والتكامل',
    labelEn: 'Integrations Officer',
    canApproveKyc: false,
    canControlOperations: false,
    canManageIntegrations: true,
    canManageUsers: false,
    canRecoverAccess: false,
    canManageAid: false,
    canManageCorporate: false,
    canManageMerchantsAgents: false,
    canExportReports: true,
  },
  STAFF: {
    labelAr: 'موظف عمليات',
    labelEn: 'Operations Staff',
    canApproveKyc: false,
    canControlOperations: false,
    canManageIntegrations: false,
    canManageUsers: false,
    canRecoverAccess: true,
    canManageAid: false,
    canManageCorporate: false,
    canManageMerchantsAgents: false,
    canExportReports: false,
  },
};

export type TransactionDisplayState =
  | 'Pending'
  | 'Processing'
  | 'Completed'
  | 'Failed'
  | 'Reversed'
  | 'Under Review';

export function mapTxStatusToDisplay(status: string): {
  code: TransactionDisplayState;
  labelAr: string;
  tone: 'amber' | 'sky' | 'emerald' | 'red' | 'slate' | 'gold';
} {
  const s = String(status || '').toUpperCase();
  if (s === 'POSTED' || s === 'SETTLED' || s === 'CASH_PAID') {
    return { code: 'Completed', labelAr: 'مكتملة ومؤكدة', tone: 'emerald' };
  }
  if (s === 'RESERVED' || s === 'APPROVED' || s === 'DISPATCHING') {
    return { code: 'Processing', labelAr: 'قيد التنفيذ', tone: 'sky' };
  }
  if (s === 'REVERSED') {
    return { code: 'Reversed', labelAr: 'تم عكسها', tone: 'slate' };
  }
  if (s === 'DISPUTED' || s === 'UNDER_REVIEW') {
    return { code: 'Under Review', labelAr: 'قيد المراجعة', tone: 'gold' };
  }
  if (s === 'CANCELLED' || s === 'EXPIRED' || s === 'FAILED') {
    return { code: 'Failed', labelAr: 'فشل', tone: 'red' };
  }
  return { code: 'Pending', labelAr: 'قيد الانتظار', tone: 'amber' };
}

export function verifyLedgerReconciliation(
  entries: Array<{ direction: 'DEBIT' | 'CREDIT'; currency: Currency; amountMinor: number }>
): {
  balanced: boolean;
  totalDebitsByCurrency: Record<Currency, number>;
  totalCreditsByCurrency: Record<Currency, number>;
  discrepancyByCurrency: Record<Currency, number>;
  entryCount: number;
} {
  const debits: Record<Currency, number> = { ILS: 0, USD: 0, JOD: 0, EGP: 0 };
  const credits: Record<Currency, number> = { ILS: 0, USD: 0, JOD: 0, EGP: 0 };
  for (const e of entries) {
    const cur: Currency =
      e.currency === 'USD' || e.currency === 'JOD' || e.currency === 'EGP' ? e.currency : 'ILS';
    const amt = Number.isInteger(e.amountMinor) && e.amountMinor > 0 ? e.amountMinor : 0;
    if (e.direction === 'DEBIT') debits[cur] += amt;
    else credits[cur] += amt;
  }
  const discrepancyByCurrency: Record<Currency, number> = {
    ILS: debits.ILS - credits.ILS,
    USD: debits.USD - credits.USD,
    JOD: debits.JOD - credits.JOD,
    EGP: debits.EGP - credits.EGP,
  };
  return {
    balanced:
      discrepancyByCurrency.ILS === 0 &&
      discrepancyByCurrency.USD === 0 &&
      discrepancyByCurrency.JOD === 0 &&
      discrepancyByCurrency.EGP === 0,
    totalDebitsByCurrency: debits,
    totalCreditsByCurrency: credits,
    discrepancyByCurrency,
    entryCount: entries.length,
  };
}
