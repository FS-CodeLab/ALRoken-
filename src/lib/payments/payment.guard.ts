import { resolveProviderConfig, validateHttpsExternalUrl } from './payment.config';
import { PaymentConfigError, PaymentCredentialError } from './payment.errors';
import type {
  PaymentProviderId,
  ProviderRuntimeConfig,
  ProviderValidationResult,
} from './payment.types';

export function validateProviderConfig(
  provider: PaymentProviderId,
  rawConfig?: Partial<ProviderRuntimeConfig> | null
): ProviderValidationResult {
  const cfg = resolveProviderConfig(provider, rawConfig);

  if (!cfg.enabled) {
    const missing: string[] = [];
    if (!cfg.baseUrl) missing.push(`${provider}_BASE_URL`);
    if (!cfg.apiKey && !cfg.userToken) missing.push(`${provider}_API_KEY`);
    return {
      provider,
      ready: false,
      state: 'NOT_CONFIGURED',
      missingFields: missing,
      reasonAr:
        provider === 'PALPAY'
          ? 'بوابة محفظة بال بي (PalPay API) غير مفعلة أو غير مربوطة بعد'
          : provider === 'JAWWALPAY'
          ? 'بوابة محفظة جوال بي (Jawwal Pay API) غير مفعلة أو غير مربوطة برابط رسمي بعد'
          : 'تكامل AL RUKN WALLET API غير مفعل بعد',
    };
  }

  const missingFields: string[] = [];
  if (!cfg.baseUrl) {
    missingFields.push(`${provider}_BASE_URL`);
  }
  if (!cfg.apiKey && !cfg.userToken) {
    missingFields.push(
      provider === 'PALPAY' ? 'PALPAY_API_KEY / PALPAY_USER_TOKEN' : `${provider}_API_KEY`
    );
  }
  if (provider === 'JAWWALPAY' && !cfg.merchantId && !cfg.mpayRootsToken) {
    missingFields.push('JAWWALPAY_MERCHANT_ID');
  }

  if (missingFields.length > 0) {
    return {
      provider,
      ready: false,
      state: 'MISSING_CREDENTIALS',
      missingFields,
      reasonAr:
        provider === 'PALPAY'
          ? 'بيانات اعتماد PalPay (AuthToken / API Key أو Base URL) غير مكتملة على الخادم'
          : provider === 'JAWWALPAY'
          ? 'بيانات اعتماد Jawwal Pay الرسمية (رابط HTTPS + API Key + Merchant ID) غير مكتملة'
          : 'بيانات اعتماد شريك RUKN WALLET API غير مكتملة',
    };
  }

  const urlCheck = validateHttpsExternalUrl(cfg.baseUrl);
  if (!urlCheck.valid || !urlCheck.normalized) {
    return {
      provider,
      ready: false,
      state: 'INVALID_CONFIGURATION',
      missingFields: [`${provider}_BASE_URL`],
      reasonAr: urlCheck.errorAr || 'عنوان Base URL غير صالح أو غير آمن',
    };
  }

  if (cfg.verifyUrl) {
    const verifyCheck = validateHttpsExternalUrl(cfg.verifyUrl);
    if (!verifyCheck.valid) {
      return {
        provider,
        ready: false,
        state: 'INVALID_CONFIGURATION',
        missingFields: [`${provider}_VERIFY_URL`],
        reasonAr: verifyCheck.errorAr || 'عنوان التحقق Verify URL غير صالح',
      };
    }
  }

  return {
    provider,
    ready: true,
    state: 'READY',
    missingFields: [],
    reasonAr: 'البوابة مهيأة وجاهزة للتنفيذ الآمن',
    normalizedBaseUrl: urlCheck.normalized,
  };
}

export function assertProviderReady(
  provider: PaymentProviderId,
  rawConfig?: Partial<ProviderRuntimeConfig> | null
): ProviderRuntimeConfig {
  const cfg = resolveProviderConfig(provider, rawConfig);
  const validation = validateProviderConfig(provider, cfg);
  if (!validation.ready) {
    if (validation.state === 'NOT_CONFIGURED' || validation.state === 'INVALID_CONFIGURATION') {
      throw new PaymentConfigError({
        provider,
        readinessState: validation.state,
        errorCode: `${provider}_${validation.state}`,
        missingFields: validation.missingFields,
        message: validation.reasonAr,
      });
    }
    throw new PaymentCredentialError({
      provider,
      errorCode: `${provider}_${validation.state}`,
      missingFields: validation.missingFields,
      message: validation.reasonAr,
    });
  }

  return {
    ...cfg,
    baseUrl: validation.normalizedBaseUrl || cfg.baseUrl,
  };
}
