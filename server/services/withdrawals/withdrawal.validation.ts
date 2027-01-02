import { isValidTronAddress } from '../../tronCrypto.ts';
import { parseUsdtToMicro } from '../../../src/lib/usdtUtils.ts';

export function validateWithdrawalInput(input: { destinationAddress: string; amountUsdt: string; idempotencyKey: string }) {
  const dest = String(input.destinationAddress || '').trim();
  if (!isValidTronAddress(dest)) {
    return { ok: false as const, errorAr: 'عنوان TRON TRC20 غير صالح أو فشل فحص Base58Check' };
  }
  const idem = String(input.idempotencyKey || '').trim();
  if (idem.length < 8 || idem.length > 128) {
    return { ok: false as const, errorAr: 'مفتاح منع التكرار (idempotencyKey) مطلوب' };
  }
  try {
    const micro = parseUsdtToMicro(input.amountUsdt);
    if (micro <= 0n) return { ok: false as const, errorAr: 'المبلغ يجب أن يكون أكبر من صفر' };
    return { ok: true as const, destinationAddress: dest, amountMicro: micro, idempotencyKey: idem };
  } catch (err) {
    return { ok: false as const, errorAr: err instanceof Error ? err.message : 'مبلغ غير صالح' };
  }
}
