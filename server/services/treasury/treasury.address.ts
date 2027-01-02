import { isValidTronAddress, validateTronXpub } from '../../tronCrypto.ts';

export function validateTreasuryAddress(address: string) {
  const clean = String(address || '').trim();
  const valid = isValidTronAddress(clean);
  return {
    address: clean,
    valid,
    errorAr: valid ? undefined : 'عنوان خزينة TRON غير صالح أو فشل فحص Base58Check',
  };
}

export { validateTronXpub };
