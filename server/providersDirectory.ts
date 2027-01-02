import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Currency } from '../src/lib/ledgerEngine.js';

export type ProviderCountry = 'PS' | 'EG' | 'INTL';
export type ProviderCategory =
  | 'INTERNAL_WALLET'
  | 'PALESTINE_WALLET'
  | 'EGYPT_WALLET'
  | 'IPS_NETWORK'
  | 'BANK'
  | 'SMS_OTP'
  | 'CUSTOM';

export type ProviderConnectionStatus =
  | 'ACTIVE'
  | 'MISSING_CREDENTIALS'
  | 'PENDING_APPROVAL'
  | 'SANDBOX_READY'
  | 'UNCONFIGURED';

export type SecretFieldKey =
  | 'BASE_URL'
  | 'API_URL'
  | 'API_KEY'
  | 'ACCESS_TOKEN'
  | 'SECRET_KEY'
  | 'CLIENT_ID'
  | 'CLIENT_SECRET'
  | 'CHANNEL_SOURCE'
  | 'DEVICE_UDID'
  | 'MERCHANT_ID'
  | 'WEBHOOK_SECRET'
  | 'HMAC_SECRET'
  | 'CERTIFICATE'
  | 'PUBLIC_KEY'
  | 'PRIVATE_KEY';

export const ALL_SECRET_FIELD_KEYS: SecretFieldKey[] = [
  'BASE_URL',
  'API_URL',
  'API_KEY',
  'ACCESS_TOKEN',
  'SECRET_KEY',
  'CLIENT_ID',
  'CLIENT_SECRET',
  'CHANNEL_SOURCE',
  'DEVICE_UDID',
  'MERCHANT_ID',
  'WEBHOOK_SECRET',
  'HMAC_SECRET',
  'CERTIFICATE',
  'PUBLIC_KEY',
  'PRIVATE_KEY',
];

export interface ProviderSecretFieldMeta {
  key: SecretFieldKey;
  configured: boolean;
  maskedPreview: string;
  updatedAtIso?: string;
  expiresAtIso?: string;
  rotationCount: number;
}

export interface ProviderDirectoryEntry {
  providerId: string;
  code: string;
  nameAr: string;
  nameEn: string;
  country: ProviderCountry;
  category: ProviderCategory;
  supportedCurrencies: Currency[];
  supportedOperations: Array<
    | 'P2P_TRANSFER'
    | 'VERIFY_BENEFICIARY'
    | 'DEPOSIT'
    | 'WITHDRAWAL'
    | 'MERCHANT_PAYMENT'
    | 'BILL_PAYMENT'
    | 'IPS_INSTANT'
    | 'SMS_OTP'
    | 'WEBHOOK_SYNC'
  >;
  baseUrl: string;
  authScheme: string;
  connectionStatus: ProviderConnectionStatus;
  agreementStatus: 'APPROVED' | 'PENDING_APPROVAL' | 'SELF_HOSTED' | 'PARTNER_REQUIRED';
  missingRequirements: string[];
  requiredSecretKeys: SecretFieldKey[];
  notesAr: string;
  notesEn: string;
  enabled: boolean;
  lastCheckedAtIso?: string;
}

interface StoredVaultBlob {
  iv: string;
  tag: string;
  ciphertext: string;
}

interface ProvidersVaultStore {
  version: number;
  customProviders: ProviderDirectoryEntry[];
  secrets: Record<
    string,
    Record<
      string,
      {
        encrypted: StoredVaultBlob;
        maskedPreview: string;
        updatedAtIso: string;
        expiresAtIso?: string;
        rotationCount: number;
      }
    >
  >;
  audit: Array<{
    auditId: string;
    providerId: string;
    action: string;
    fieldKey?: string;
    actor: string;
    timestampIso: string;
  }>;
}

const PROVIDERS_STORE_PATH = '/tmp/rukn_providers_vault_v1.json';

function getVaultCipherKey(): Buffer {
  const seed =
    process.env.RUKN_HMAC_SECRET ||
    process.env.RUKN_VAULT_MASTER_KEY ||
    'rukn-enterprise-vault-dev-key-v1';
  return crypto.createHash('sha256').update(seed).digest();
}

function encryptSecret(plaintext: string): StoredVaultBlob {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getVaultCipherKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return {
    iv: iv.toString('hex'),
    tag: cipher.getAuthTag().toString('hex'),
    ciphertext: encrypted.toString('hex'),
  };
}

function decryptSecret(blob: StoredVaultBlob): string {
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    getVaultCipherKey(),
    Buffer.from(blob.iv, 'hex')
  );
  decipher.setAuthTag(Buffer.from(blob.tag, 'hex'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(blob.ciphertext, 'hex')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export function maskSecretValue(value: string): string {
  const v = String(value || '').trim();
  if (!v) return '';
  if (/^https?:\/\//i.test(v)) return v; // Non-secret endpoint URL can remain visible
  if (v.length <= 6) return '••••••';
  return `${v.slice(0, 3)}••••••${v.slice(-3)}`;
}

const BUILTIN_PROVIDERS: ProviderDirectoryEntry[] = [
  {
    providerId: 'rukn_wallet_core',
    code: 'RUKN',
    nameAr: 'محفظة الركن المالية (الشبكة الداخلية)',
    nameEn: 'RUKN WALLET Core Network',
    country: 'PS',
    category: 'INTERNAL_WALLET',
    supportedCurrencies: ['ILS', 'USD', 'JOD', 'EGP'],
    supportedOperations: [
      'P2P_TRANSFER',
      'VERIFY_BENEFICIARY',
      'DEPOSIT',
      'WITHDRAWAL',
      'MERCHANT_PAYMENT',
      'BILL_PAYMENT',
    ],
    baseUrl: process.env.APP_URL || 'https://developers.ruknwallet.com',
    authScheme: 'FIREBASE_ID_TOKEN + HMAC_SHA256',
    connectionStatus: 'ACTIVE',
    agreementStatus: 'SELF_HOSTED',
    missingRequirements: [],
    requiredSecretKeys: ['HMAC_SECRET'],
    notesAr: 'المحرك الأساسي المزدوج القيد للتحويلات الداخلية والصرف بين 4 عملات (ILS / USD / JOD / EGP).',
    notesEn: 'Core double-entry RUKN ledger supporting instant P2P and 4-currency FX (ILS, USD, JOD, EGP).',
    enabled: true,
  },
  {
    providerId: 'tweetsms_ps',
    code: 'TSMS',
    nameAr: 'بوابة الرسائل النصية TweetSMS',
    nameEn: 'TweetSMS OTP & Notification Gateway',
    country: 'PS',
    category: 'SMS_OTP',
    supportedCurrencies: ['ILS'],
    supportedOperations: ['SMS_OTP'],
    baseUrl: process.env.TWEETSMS_BASE_URL || 'https://tweetsms.ps/api.php',
    authScheme: 'QUERY_API_KEY + SENDER_ID',
    connectionStatus: process.env.TWEETSMS_API_KEY ? 'ACTIVE' : 'MISSING_CREDENTIALS',
    agreementStatus: 'PARTNER_REQUIRED',
    missingRequirements: [
      ...(process.env.TWEETSMS_API_KEY ? [] : ['TWEETSMS_API_KEY']),
      ...(process.env.TWEETSMS_SENDER ? [] : ['TWEETSMS_SENDER']),
    ],
    requiredSecretKeys: ['BASE_URL', 'API_KEY', 'CLIENT_ID'],
    notesAr: 'بوابة إرسال رموز التحقق OTP وإشعارات الحركات المالية.',
    notesEn: 'SMS gateway for citizen OTP verification and ledger transaction notifications.',
    enabled: Boolean(process.env.TWEETSMS_API_KEY),
  },
];

function loadVaultStore(): ProvidersVaultStore {
  try {
    if (fs.existsSync(PROVIDERS_STORE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(PROVIDERS_STORE_PATH, 'utf8')) as ProvidersVaultStore;
      return {
        version: parsed.version || 1,
        customProviders: Array.isArray(parsed.customProviders) ? parsed.customProviders : [],
        secrets: parsed.secrets || {},
        audit: Array.isArray(parsed.audit) ? parsed.audit : [],
      };
    }
  } catch {
    // ignore corrupted read
  }
  return { version: 1, customProviders: [], secrets: {}, audit: [] };
}

function saveVaultStore(store: ProvidersVaultStore): void {
  try {
    fs.mkdirSync(path.dirname(PROVIDERS_STORE_PATH), { recursive: true });
    store.audit = store.audit.slice(-300);
    fs.writeFileSync(PROVIDERS_STORE_PATH, JSON.stringify(store, null, 2), 'utf8');
  } catch {
    // ignore in read-only env
  }
}

export function listProvidersDirectory(filters?: {
  search?: string;
  country?: ProviderCountry;
  category?: ProviderCategory;
  currency?: Currency;
}): Array<ProviderDirectoryEntry & { secretFieldsMeta: ProviderSecretFieldMeta[] }> {
  const store = loadVaultStore();
  const combined = [...BUILTIN_PROVIDERS, ...store.customProviders].map((prov) => {
    const providerSecrets = store.secrets[prov.providerId] || {};
    const secretFieldsMeta: ProviderSecretFieldMeta[] = ALL_SECRET_FIELD_KEYS.map((key) => {
      const saved = providerSecrets[key];
      return {
        key,
        configured: Boolean(saved),
        maskedPreview: saved ? saved.maskedPreview : '',
        updatedAtIso: saved?.updatedAtIso,
        expiresAtIso: saved?.expiresAtIso,
        rotationCount: saved?.rotationCount || 0,
      };
    });

    // Dynamic status refinement if admin configured vault secrets at runtime
    let status = prov.connectionStatus;
    let enabled = prov.enabled;
    const missing = [...prov.missingRequirements];

    if (prov.agreementStatus === 'PENDING_APPROVAL') {
      status = 'PENDING_APPROVAL';
      enabled = false;
    } else if (
      prov.providerId !== 'rukn_wallet_core' &&
      prov.requiredSecretKeys.length > 0 &&
      prov.requiredSecretKeys.every((k) => Boolean(providerSecrets[k]))
    ) {
      status = 'ACTIVE';
      enabled = true;
    }

    return {
      ...prov,
      connectionStatus: status,
      enabled,
      missingRequirements: missing,
      secretFieldsMeta,
    };
  });

  const q = (filters?.search || '').trim().toLowerCase();
  return combined.filter((p) => {
    if (filters?.country && p.country !== filters.country) return false;
    if (filters?.category && p.category !== filters.category) return false;
    if (filters?.currency && !p.supportedCurrencies.includes(filters.currency)) return false;
    if (q) {
      const hay = `${p.providerId} ${p.code} ${p.nameAr} ${p.nameEn} ${p.category} ${p.country}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function upsertProviderSecretField(params: {
  providerId: string;
  fieldKey: SecretFieldKey;
  value: string;
  expiresAtIso?: string;
  actor: string;
}): ProviderSecretFieldMeta {
  if (!ALL_SECRET_FIELD_KEYS.includes(params.fieldKey)) {
    throw new Error(`مفتاح الخزينة غير مدعوم: ${params.fieldKey}`);
  }
  const cleanVal = String(params.value || '').trim();
  if (!cleanVal) {
    throw new Error('القيمة المطلوب حفظها في الخزينة فارغة');
  }
  if (
    (params.fieldKey === 'BASE_URL' || params.fieldKey === 'API_URL') &&
    !/^https:\/\/.+/.test(cleanVal)
  ) {
    throw new Error('يجب أن يبدأ رابط API ببروتوكول https:// الآمن');
  }

  const store = loadVaultStore();
  if (!store.secrets[params.providerId]) {
    store.secrets[params.providerId] = {};
  }
  const prev = store.secrets[params.providerId][params.fieldKey];
  const now = new Date().toISOString();
  const maskedPreview = maskSecretValue(cleanVal);
  const rotationCount = (prev?.rotationCount || 0) + 1;

  store.secrets[params.providerId][params.fieldKey] = {
    encrypted: encryptSecret(cleanVal),
    maskedPreview,
    updatedAtIso: now,
    expiresAtIso: params.expiresAtIso,
    rotationCount,
  };

  store.audit.push({
    auditId: `vaud_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    providerId: params.providerId,
    action: prev ? 'SECRET_ROTATED' : 'SECRET_STORED',
    fieldKey: params.fieldKey,
    actor: params.actor,
    timestampIso: now,
  });

  saveVaultStore(store);

  return {
    key: params.fieldKey,
    configured: true,
    maskedPreview,
    updatedAtIso: now,
    expiresAtIso: params.expiresAtIso,
    rotationCount,
  };
}

export function getProviderDecryptedSecret(providerId: string, fieldKey: SecretFieldKey): string | null {
  const store = loadVaultStore();
  const entry = store.secrets[providerId]?.[fieldKey];
  if (!entry) return null;
  try {
    return decryptSecret(entry.encrypted);
  } catch {
    return null;
  }
}

export function registerCustomProvider(params: {
  code: string;
  nameAr: string;
  nameEn: string;
  country: ProviderCountry;
  category: ProviderCategory;
  supportedCurrencies: Currency[];
  baseUrl?: string;
  authScheme?: string;
  notesAr?: string;
  actor: string;
}): ProviderDirectoryEntry {
  const store = loadVaultStore();
  const cleanCode = params.code.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '').slice(0, 16);
  if (!cleanCode || !params.nameAr.trim()) {
    throw new Error('كود المزود والاسم مطلوبان');
  }
  const providerId = `custom_${cleanCode.toLowerCase()}_${Date.now().toString(36)}`;
  const entry: ProviderDirectoryEntry = {
    providerId,
    code: cleanCode,
    nameAr: params.nameAr.trim().slice(0, 120),
    nameEn: (params.nameEn || params.nameAr).trim().slice(0, 120),
    country: params.country,
    category: params.category,
    supportedCurrencies: params.supportedCurrencies.length ? params.supportedCurrencies : ['ILS'],
    supportedOperations: ['P2P_TRANSFER', 'VERIFY_BENEFICIARY', 'WEBHOOK_SYNC'],
    baseUrl: params.baseUrl?.trim() || '',
    authScheme: params.authScheme?.trim() || 'API_KEY_HEADER',
    connectionStatus: params.baseUrl ? 'MISSING_CREDENTIALS' : 'UNCONFIGURED',
    agreementStatus: 'PARTNER_REQUIRED',
    missingRequirements: ['API_KEY / ACCESS_TOKEN in Centralized Secrets Vault'],
    requiredSecretKeys: ['BASE_URL', 'API_KEY', 'WEBHOOK_SECRET'],
    notesAr: params.notesAr?.trim() || 'مزود مخصص مضاف من لوحة الإدارة.',
    notesEn: 'Custom integration provider registered by administrator.',
    enabled: false,
  };
  store.customProviders.push(entry);
  store.audit.push({
    auditId: `vaud_${Date.now()}`,
    providerId,
    action: 'PROVIDER_REGISTERED',
    actor: params.actor,
    timestampIso: new Date().toISOString(),
  });
  saveVaultStore(store);
  return entry;
}

export function listProviderVaultAudit(limitCount = 50) {
  const store = loadVaultStore();
  return store.audit.slice(-limitCount).reverse();
}
