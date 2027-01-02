/**
 * Strict Integer / Decimal Arithmetic Helpers for USDT TRC20 (6 decimals).
 * ZERO JavaScript floating-point math is used anywhere in financial calculations.
 * 1 USDT = 1,000,000 micro-USDT (BigInt).
 */

export type TronNetworkCode = 'TRON_MAINNET' | 'TRON_NILE';

export const USDT_DECIMALS = 6;
export const USDT_MICRO_SCALE = 1_000_000n;

export const TRON_MAINNET_USDT_CONTRACT = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';
export const TRON_NILE_USDT_CONTRACT = 'TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf';

export const TRON_NETWORK_META: Record<
  TronNetworkCode,
  {
    code: TronNetworkCode;
    labelAr: string;
    labelEn: string;
    trongridBaseUrl: string;
    tronscanBaseUrl: string;
    defaultUsdtContract: string;
    defaultConfirmations: number;
    isTestnet: boolean;
  }
> = {
  TRON_NILE: {
    code: 'TRON_NILE',
    labelAr: 'TRON Nile Testnet (شبكة الاختبار)',
    labelEn: 'TRON Nile Testnet',
    trongridBaseUrl: 'https://nile.trongrid.io',
    tronscanBaseUrl: 'https://nile.tronscan.org',
    defaultUsdtContract: TRON_NILE_USDT_CONTRACT,
    defaultConfirmations: 1,
    isTestnet: true,
  },
  TRON_MAINNET: {
    code: 'TRON_MAINNET',
    labelAr: 'TRON Mainnet (الشبكة الرئيسية TRC20)',
    labelEn: 'TRON Mainnet (TRC20)',
    trongridBaseUrl: 'https://api.trongrid.io',
    tronscanBaseUrl: 'https://tronscan.org',
    defaultUsdtContract: TRON_MAINNET_USDT_CONTRACT,
    defaultConfirmations: 19,
    isTestnet: false,
  },
};

export type CryptoTxLifecycleStatus =
  | 'PENDING'
  | 'APPROVED'
  | 'PROCESSING'
  | 'BROADCASTED'
  | 'CONFIRMING'
  | 'COMPLETED'
  | 'FAILED'
  | 'REJECTED'
  | 'CANCELLED';

/**
 * Parses a positive/zero decimal string (e.g. "12.345678") strictly into BigInt micro-USDT.
 * Rejects floating-point rounding, negative numbers, scientific notation, and >6 decimals.
 */
export function parseUsdtToMicro(input: string): bigint {
  const raw = String(input ?? '').trim().replace(/,/g, '');
  if (!/^\d+(\.\d{1,6})?$/.test(raw)) {
    throw new Error('صيغة مبلغ USDT غير صالحة (يُسمح حتى 6 خانات عشرية فقط)');
  }
  const [whole, frac = ''] = raw.split('.');
  const paddedFrac = frac.padEnd(USDT_DECIMALS, '0');
  const micro = BigInt(whole) * USDT_MICRO_SCALE + BigInt(paddedFrac || '0');
  if (micro < 0n) {
    throw new Error('لا يُسمح بالمبالغ السالبة');
  }
  return micro;
}

/**
 * Formats a BigInt or numeric-string micro-USDT value into an exact 6-decimal string.
 * Trailing zeros can optionally be trimmed to at least 2 decimals for clean display.
 */
export function formatMicroToUsdt(microInput: bigint | string, trimZeros = false): string {
  const micro = typeof microInput === 'bigint' ? microInput : BigInt(String(microInput || '0'));
  const neg = micro < 0n;
  const abs = neg ? -micro : micro;
  const whole = abs / USDT_MICRO_SCALE;
  const fracFull = (abs % USDT_MICRO_SCALE).toString().padStart(USDT_DECIMALS, '0');
  const frac = trimZeros ? fracFull.replace(/0+$/, '').padEnd(2, '0') : fracFull;
  return `${neg ? '-' : ''}${whole.toString()}.${frac}`;
}

export function formatMicroToUsdtDisplay(microInput: bigint | string, trimZeros = true): string {
  const plain = formatMicroToUsdt(microInput, trimZeros);
  const [whole, frac] = plain.split('.');
  const withCommas = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${withCommas}.${frac}`;
}

/**
 * Strict integer BPS fee calculation using BigInt (ceil or floor, default floor).
 */
export function computeBpsFeeMicro(amountMicro: bigint, bps: number): bigint {
  const safeBps = BigInt(Math.max(0, Math.min(1000, Math.trunc(bps || 0))));
  if (safeBps === 0n || amountMicro <= 0n) return 0n;
  return (amountMicro * safeBps) / 10_000n;
}

export function getTronscanTxUrl(network: TronNetworkCode, txHash: string): string {
  const base = TRON_NETWORK_META[network]?.tronscanBaseUrl || 'https://tronscan.org';
  return `${base}/#/transaction/${encodeURIComponent(txHash)}`;
}

export function getTronscanAddressUrl(network: TronNetworkCode, address: string): string {
  const base = TRON_NETWORK_META[network]?.tronscanBaseUrl || 'https://tronscan.org';
  return `${base}/#/address/${encodeURIComponent(address)}`;
}

export function isValidTronAddressSyntaxOnly(addr: string): boolean {
  return /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(String(addr || '').trim());
}

export function maskTronAddress(addr: string): string {
  const s = String(addr || '').trim();
  if (s.length < 12) return s;
  return `${s.slice(0, 6)}...${s.slice(-6)}`;
}

export function mapCryptoStatusArabic(status: CryptoTxLifecycleStatus): {
  labelAr: string;
  tone: 'amber' | 'sky' | 'indigo' | 'emerald' | 'red' | 'slate';
} {
  switch (status) {
    case 'PENDING':
      return { labelAr: 'قيد الانتظار', tone: 'amber' };
    case 'APPROVED':
      return { labelAr: 'معتمد للتنفيذ', tone: 'sky' };
    case 'PROCESSING':
      return { labelAr: 'جاري التوقيع والتنفيذ', tone: 'indigo' };
    case 'BROADCASTED':
      return { labelAr: 'تم البث للشبكة', tone: 'sky' };
    case 'CONFIRMING':
      return { labelAr: 'بانتظار التأكيدات', tone: 'amber' };
    case 'COMPLETED':
      return { labelAr: 'مكتمل ومؤكد', tone: 'emerald' };
    case 'FAILED':
      return { labelAr: 'فشل التنفيذ', tone: 'red' };
    case 'REJECTED':
      return { labelAr: 'مرفوض من الإدارة', tone: 'red' };
    case 'CANCELLED':
      return { labelAr: 'ملغى', tone: 'slate' };
  }
}
