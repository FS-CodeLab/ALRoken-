import { isValidTronAddress } from '../../tronCrypto.ts';
import type { SignTransactionRequest } from './signer.interface.ts';

export function validateSignRequestMatchesPolicy(req: SignTransactionRequest): { ok: boolean; errorAr?: string } {
  if (!isValidTronAddress(req.fromAddress) || !isValidTronAddress(req.toAddress)) {
    return { ok: false, errorAr: 'عنوان المرسل أو المستلم غير صالح للتوقيع' };
  }
  if (!isValidTronAddress(req.contractAddress)) {
    return { ok: false, errorAr: 'عنوان عقد USDT غير صالح للتوقيع' };
  }
  if (BigInt(req.amountMicro || '0') <= 0n) {
    return { ok: false, errorAr: 'مبلغ المعاملة المطلوب توقيعها يجب أن يكون أكبر من صفر' };
  }
  if (!req.unsignedTx?.txID || !req.unsignedTx?.raw_data_hex) {
    return { ok: false, errorAr: 'بيانات المعاملة غير المكتملة مرفوضة قبل التوقيع' };
  }
  return { ok: true };
}
