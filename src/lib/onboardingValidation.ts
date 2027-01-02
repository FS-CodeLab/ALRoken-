export const LATIN_NAME_REGEX = /^[A-Za-z][A-Za-z\s'-]*$/;
export const ARABIC_CHAR_REGEX = /[\u0600-\u06FF]/;

export type EnglishNameValidationReason = 'REQUIRED' | 'ARABIC_NOT_ALLOWED' | 'INVALID_CHARS';
export type SupportedCountryCode = 'PS' | 'EG';
export type TelecomOperator =
  | 'JAWWAL'
  | 'OOREDOO'
  | 'VODAFONE_EG'
  | 'ORANGE_EG'
  | 'ETISALAT_EG'
  | 'WE_EG'
  | 'OTHER';

export function validateEnglishNamePart(
  value: string,
  required = true
): { valid: boolean; normalized: string; reason?: EnglishNameValidationReason } {
  const normalized = String(value || '')
    .trim()
    .replace(/\s+/g, ' ');
  if (!normalized) {
    return required ? { valid: false, normalized: '', reason: 'REQUIRED' } : { valid: true, normalized: '' };
  }
  if (ARABIC_CHAR_REGEX.test(normalized)) {
    return { valid: false, normalized, reason: 'ARABIC_NOT_ALLOWED' };
  }
  if (!LATIN_NAME_REGEX.test(normalized)) {
    return { valid: false, normalized, reason: 'INVALID_CHARS' };
  }
  return { valid: true, normalized };
}

export function assembleFullNameEn(parts: {
  firstNameEn: string;
  fatherNameEn: string;
  grandfatherNameEn?: string;
  familyNameEn: string;
}): string {
  return [parts.firstNameEn, parts.fatherNameEn, parts.grandfatherNameEn || '', parts.familyNameEn]
    .map((s) => String(s || '').trim().replace(/\s+/g, ' '))
    .filter(Boolean)
    .join(' ')
    .slice(0, 240);
}

export function detectCountryFromPhone(phoneRaw: string): SupportedCountryCode {
  const digits = String(phoneRaw || '').replace(/\D/g, '');
  if (digits.startsWith('20') || /^0?1[0125]\d{8}$/.test(digits)) {
    return 'EG';
  }
  return 'PS';
}

export function detectTelecomOperatorFromPhone(phoneRaw: string): TelecomOperator {
  const digits = String(phoneRaw || '').replace(/\D/g, '');
  if (digits.startsWith('20') || /^0?1[0125]\d{7,8}$/.test(digits)) {
    const egLocal = digits.startsWith('20')
      ? digits.slice(2).replace(/^0+/, '')
      : digits.replace(/^0+/, '');
    if (egLocal.startsWith('10')) return 'VODAFONE_EG';
    if (egLocal.startsWith('11')) return 'ETISALAT_EG';
    if (egLocal.startsWith('12')) return 'ORANGE_EG';
    if (egLocal.startsWith('15')) return 'WE_EG';
    return 'OTHER';
  }
  const local = digits.startsWith('970')
    ? digits.slice(3)
    : digits.startsWith('972')
      ? digits.slice(3)
      : digits.startsWith('0')
        ? digits.slice(1)
        : digits;
  if (local.startsWith('59')) return 'JAWWAL';
  if (local.startsWith('56')) return 'OOREDOO';
  return 'OTHER';
}

export function getTelecomOperatorLabelAr(op: TelecomOperator): string {
  switch (op) {
    case 'JAWWAL':
      return 'جوال فلسطين (Jawwal)';
    case 'OOREDOO':
      return 'أوريدو فلسطين (Ooredoo)';
    case 'VODAFONE_EG':
      return 'فودافون مصر (Vodafone EG)';
    case 'ORANGE_EG':
      return 'أورانج مصر (Orange EG)';
    case 'ETISALAT_EG':
      return 'اتصالات مصر (Etisalat EG)';
    case 'WE_EG':
      return 'المصرية للاتصالات (WE)';
    default:
      return 'مشغل آخر';
  }
}

export function validatePhoneByCountry(
  rawPhone: string,
  countryCode: SupportedCountryCode | '+970' | '+972' | '+20' = 'PS'
): {
  valid: boolean;
  e164: string;
  country: SupportedCountryCode;
  operator: TelecomOperator;
  errorAr?: string;
} {
  const raw = String(rawPhone || '').trim();
  const digitsOnly = raw.replace(/[^\d+]/g, '');
  const dialDigits = digitsOnly.replace(/^\+/, '').replace(/\D/g, '');

  const isEgDial =
    countryCode === 'EG' ||
    countryCode === '+20' ||
    dialDigits.startsWith('20') ||
    (!raw.startsWith('+') && /^0?1[0125]\d{8}$/.test(dialDigits));

  if (isEgDial) {
    let national = dialDigits;
    if (national.startsWith('20')) national = national.slice(2);
    national = national.replace(/^0+/, '');
    if (!/^1[0125]\d{8}$/.test(national)) {
      return {
        valid: false,
        e164: '',
        country: 'EG',
        operator: 'OTHER',
        errorAr: 'رقم الجوال المصري غير صالح — يجب أن يبدأ بـ 010 أو 011 أو 012 أو 015 ويتكون من 11 رقماً (أو 10 أرقام بعد +20).',
      };
    }
    const e164 = `+20${national}`;
    return {
      valid: true,
      e164,
      country: 'EG',
      operator: detectTelecomOperatorFromPhone(e164),
    };
  }

  // Palestine (+970 / +972)
  const dialPrefix = countryCode === '+972' || dialDigits.startsWith('972') ? '+972' : '+970';
  let national = dialDigits;
  if (national.startsWith('970') || national.startsWith('972')) {
    national = national.slice(3);
  }
  national = national.replace(/^0+/, '');
  if (!/^5\d{8}$/.test(national)) {
    return {
      valid: false,
      e164: '',
      country: 'PS',
      operator: 'OTHER',
      errorAr: 'رقم الجوال الفلسطيني غير صالح — يجب أن يتكون من 9 أرقام تبدأ بـ 5 (مثل 059XXXXXXX أو 056XXXXXXX).',
    };
  }
  const e164 = `${dialPrefix}${national}`;
  return {
    valid: true,
    e164,
    country: 'PS',
    operator: detectTelecomOperatorFromPhone(e164),
  };
}

export function validateNationalIdByCountry(
  idNumber: string,
  country: SupportedCountryCode
): { valid: boolean; normalized: string; errorAr?: string } {
  const digits = String(idNumber || '').replace(/\D/g, '');
  if (country === 'EG') {
    if (!/^[23]\d{13}$/.test(digits)) {
      return {
        valid: false,
        normalized: digits,
        errorAr: 'الرقم القومي المصري يجب أن يتكون من 14 رقماً صحيحاً.',
      };
    }
    return { valid: true, normalized: digits };
  }
  if (!/^\d{9}$/.test(digits)) {
    return {
      valid: false,
      normalized: digits,
      errorAr: 'رقم الهوية الفلسطينية يجب أن يتكون من 9 أرقام بالضبط.',
    };
  }
  return { valid: true, normalized: digits };
}
