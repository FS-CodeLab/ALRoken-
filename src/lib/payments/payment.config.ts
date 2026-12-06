import type {
  PaymentProviderId,
  ProviderEnvironment,
  ProviderRuntimeConfig,
} from './payment.types';

function readEnv(key: string): string {
  if (typeof process === 'undefined' || !process.env) return '';
  return String(process.env[key] || '').trim();
}

export function isReservedOrPrivateHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().trim();
  if (
    !lower ||
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '::1' ||
    lower === '0.0.0.0' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal') ||
    lower.endsWith('.localhost')
  ) {
    return true;
  }
  if (/^\d+\.\d+\.\d+\.\d+$/.test(lower)) {
    const parts = lower.split('.').map(Number);
    if (parts[0] === 10 || parts[0] === 127 || parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
  }
  if (lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80')) {
    return true;
  }
  return false;
}

export function validateHttpsExternalUrl(rawUrl: string): {
  valid: boolean;
  normalized?: string;
  errorAr?: string;
} {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    return { valid: false, errorAr: 'عنوان HTTPS الأساسي للخدمة غير مُعد' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, errorAr: 'صيغة عنوان URL لبوابة الدفع غير صالحة' };
  }
  if (parsed.protocol !== 'https:') {
    return { valid: false, errorAr: 'يجب استخدام بروتوكول HTTPS الآمن فقط للتكامل المالي' };
  }
  if (isReservedOrPrivateHost(parsed.hostname)) {
    return { valid: false, errorAr: 'غير مسموح بعناوين الشبكة الداخلية أو المحلية في التكامل الخارجي' };
  }
  return { valid: true, normalized: parsed.toString().replace(/\/+$/, '') };
}

export function resolveProviderConfig(
  provider: PaymentProviderId,
  override?: Partial<ProviderRuntimeConfig> | null
): ProviderRuntimeConfig {
  const envFromProcess: ProviderEnvironment =
    readEnv('RUKN_ENV').toUpperCase() === 'SANDBOX' ? 'SANDBOX' : 'PRODUCTION';

  if (provider === 'PALPAY') {
    const environment = override?.environment || envFromProcess;
    const baseUrl =
      override?.baseUrl?.trim() ||
      (environment === 'SANDBOX'
        ? readEnv('PALPAY_SANDBOX_BASE_URL') || readEnv('PALPAY_BASE_URL')
        : readEnv('PALPAY_BASE_URL') || readEnv('PALPAY_API_URL'));
    const apiKey =
      override?.apiKey?.trim() ||
      (environment === 'SANDBOX'
        ? readEnv('PALPAY_SANDBOX_API_KEY') || readEnv('PALPAY_API_KEY')
        : readEnv('PALPAY_API_KEY'));
    const userToken = override?.userToken?.trim() || readEnv('PALPAY_USER_TOKEN');

    return {
      provider: 'PALPAY',
      enabled: override?.enabled ?? Boolean(baseUrl && (apiKey || userToken)),
      environment,
      baseUrl,
      verifyUrl: override?.verifyUrl?.trim() || '',
      apiKey: apiKey || userToken,
      userToken: userToken || apiKey,
      merchantId: override?.merchantId?.trim() || readEnv('PALPAY_MERCHANT_ID'),
      hmacSecret: override?.hmacSecret?.trim() || readEnv('PALPAY_HMAC_SECRET'),
      timeoutMs: override?.timeoutMs ?? 12000,
      authMode: 'PALPAY_V1',
      palpaySource: override?.palpaySource || readEnv('PALPAY_SOURCE') || 'ANDROID',
      palpayDeviceUdid: override?.palpayDeviceUdid || readEnv('PALPAY_DEVICE_UDID'),
      palpayHisabiVer: override?.palpayHisabiVer || readEnv('PALPAY_HISABI_VER'),
    };
  }

  if (provider === 'JAWWALPAY') {
    const baseUrl = override?.baseUrl?.trim() || readEnv('JAWWALPAY_API_URL');
    const apiKey = override?.apiKey?.trim() || readEnv('JAWWALPAY_API_KEY');
    return {
      provider: 'JAWWALPAY',
      enabled: override?.enabled ?? Boolean(baseUrl && apiKey),
      environment: override?.environment || envFromProcess,
      baseUrl,
      verifyUrl: override?.verifyUrl?.trim() || readEnv('JAWWALPAY_VERIFY_URL'),
      apiKey,
      merchantId: override?.merchantId?.trim() || readEnv('JAWWALPAY_MERCHANT_ID'),
      hmacSecret: override?.hmacSecret?.trim() || readEnv('JAWWALPAY_HMAC_SECRET'),
      mpayRootsToken: override?.mpayRootsToken?.trim() || readEnv('JAWWALPAY_MPAY_ROOTS_TOKEN'),
      timeoutMs: override?.timeoutMs ?? 12000,
      authMode: 'JAWWALPAY_MPAY',
      headerName: override?.headerName || readEnv('JAWWALPAY_HEADER_NAME') || 'X-Api-Key',
    };
  }

  const baseUrl = override?.baseUrl?.trim() || readEnv('RUKN_API_BASE_URL');
  const apiKey = override?.apiKey?.trim() || readEnv('RUKN_PARTNER_CLIENT_ID');
  return {
    provider: 'RUKN_WALLET',
    enabled: override?.enabled ?? Boolean(baseUrl && apiKey),
    environment: override?.environment || envFromProcess,
    baseUrl,
    apiKey,
    merchantId: override?.merchantId?.trim() || '',
    hmacSecret: override?.hmacSecret?.trim() || readEnv('RUKN_PARTNER_HMAC_SECRET'),
    timeoutMs: override?.timeoutMs ?? 10000,
    authMode: 'BEARER',
  };
}
