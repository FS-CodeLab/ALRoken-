/**
 * Multi-Asset Strict Integer Arithmetic Helper (ZERO floating-point math).
 * Supports ILS (2), USD (2), JOD (3), EGP (2), USDT (6), and future admin-added currencies (0..8).
 */

export function parseAssetAmountToUnits(input: string, decimals: number): bigint {
  const safeDec = Math.max(0, Math.min(8, Math.trunc(decimals)));
  const raw = String(input ?? '').trim().replace(/,/g, '');
  const pattern =
    safeDec === 0 ? /^\d+$/ : new RegExp(`^\\d+(\\.\\d{1,${safeDec}})?$`);
  if (!pattern.test(raw)) {
    throw new Error(`صيغة المبلغ غير صالحة (الحد الأقصى للخانات العشرية: ${safeDec})`);
  }
  const [whole, frac = ''] = raw.split('.');
  const scale = 10n ** BigInt(safeDec);
  const padded = safeDec > 0 ? frac.padEnd(safeDec, '0') : '0';
  const units = BigInt(whole) * scale + BigInt(padded || '0');
  if (units < 0n) {
    throw new Error('المبلغ لا يمكن أن يكون سالباً');
  }
  return units;
}

export function formatAssetUnits(
  unitsInput: bigint | string,
  decimals: number,
  options?: { trimZeros?: boolean; commas?: boolean }
): string {
  const safeDec = Math.max(0, Math.min(8, Math.trunc(decimals)));
  const units = typeof unitsInput === 'bigint' ? unitsInput : BigInt(String(unitsInput || '0'));
  const neg = units < 0n;
  const abs = neg ? -units : units;
  const scale = 10n ** BigInt(safeDec);
  const whole = abs / scale;
  const wholeStr = options?.commas
    ? whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')
    : whole.toString();
  if (safeDec === 0) return `${neg ? '-' : ''}${wholeStr}`;
  const fracFull = (abs % scale).toString().padStart(safeDec, '0');
  const minDec = Math.min(2, safeDec);
  const frac = options?.trimZeros
    ? fracFull.replace(/0+$/, '').padEnd(minDec, '0')
    : fracFull;
  return `${neg ? '-' : ''}${wholeStr}.${frac}`;
}
