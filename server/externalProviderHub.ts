import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  type Currency,
  SUPPORTED_CURRENCIES,
  formatMinorUnits,
  getDecimals,
  toMinorUnits,
} from '../src/lib/ledgerEngine.ts';
import type { ProviderAdapter, TransferStatus } from '../src/providers/types.ts';
import {
  MERSAL_DEFAULT_API_ENDPOINT,
  MERSAL_DEFAULT_SUPABASE_URL,
  MersalAdapter,
} from '../src/providers/adapters/MersalAdapter.ts';
import {
  LEADERSMS_DEFAULT_BASE_URL,
  LeaderSmsPaymentAdapter,
  type LeaderSmsAuthMode,
} from './leaderSmsPaymentAdapter.ts';
import { getUserMersalAccessToken } from './mersalSessionStore.ts';
import { assertValidExternalHttpsUrl } from './urlSecurity.ts';
import {
  getProviderDecryptedSecret,
  maskSecretValue,
  upsertProviderSecretField,
  type SecretFieldKey,
} from './providersDirectory.ts';

export type ProviderType = 'wallet' | 'bank' | 'payment_gateway' | 'digital_asset_network';
export type ProviderEnv = 'sandbox' | 'production';
export type ProviderAuthType = 'OAUTH2' | 'HMAC' | 'MTLS' | 'API_KEY';
export type IntegrationStatus =
  | 'NOT_CONFIGURED'
  | 'SANDBOX'
  | 'TESTING'
  | 'ACTIVE'
  | 'SUSPENDED'
  | 'MAINTENANCE'
  | 'FAILED_CONFIGURATION';
export type FeePayer = 'CUSTOMER' | 'MERCHANT' | 'SHARED';
export type ServiceAvailability = 'AVAILABLE' | 'DEGRADED' | 'MAINTENANCE' | 'OFFLINE';

export interface ProviderServiceFlags {
  beneficiaryVerification: boolean;
  transferQuote: boolean;
  outgoingTransfer: boolean;
  incomingTransfer: boolean;
  transactionStatus: boolean;
  cancellation: boolean;
  refundReversal: boolean;
  webhook: boolean;
  reconciliation: boolean;
}

export interface ProviderCurrencyRule {
  currency: Currency;
  enabled: boolean;
  minAmountMinor: number;
  maxAmountMinor: number;
  dailyLimitMinor: number;
  monthlyLimitMinor: number;
  fixedFeeMinor: number;
  percentageBps: number; // e.g., 100 = 1.00%
  exchangeRateSource: string;
  feePayer: FeePayer;
}

export interface ProviderCredentialRefs {
  clientIdRef?: string;
  clientSecretRef?: string;
  apiKeyRef?: string;
  accessTokenRef?: string;
  signingSecretRef?: string;
  certificateRef?: string;
  tokenExpiresAtIso?: string;
}

export interface CredentialMaskInfo {
  key: SecretFieldKey;
  configured: boolean;
  maskedPreview: string;
  updatedAtIso?: string;
}

export interface ExternalProviderRecord {
  providerId: string;
  code: string;
  nameAr: string;
  nameEn: string;
  logoUrl: string;
  descriptionAr: string;
  descriptionEn: string;
  providerType: ProviderType;
  baseUrl: string;
  sandboxUrl: string;
  productionUrl: string;
  environment: ProviderEnv;
  enabled: boolean;
  maintenanceMode: boolean;
  authType: ProviderAuthType;
  integrationStatus: IntegrationStatus;
  serviceAvailability: ServiceAvailability;
  sandboxTestsPassed: boolean;
  sandboxMockAvailable: boolean;
  productionApprovedBy?: string;
  productionApprovedAtIso?: string;
  credentialRefs: ProviderCredentialRefs;
  services: ProviderServiceFlags;
  supportedCurrencies: Currency[];
  currencyRules: Record<string, ProviderCurrencyRule>;
  lastHealthCheckAtIso?: string;
  lastHealthStatus?: string;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface CustomerAvailableProviderDto {
  providerId: string;
  code: string;
  nameAr: string;
  nameEn: string;
  logoUrl: string;
  descriptionAr: string;
  descriptionEn: string;
  providerType: ProviderType;
  supportedCurrencies: Currency[];
  serviceAvailability: ServiceAvailability;
  services: {
    beneficiaryVerification: boolean;
    transferQuote: boolean;
    outgoingTransfer: boolean;
    transactionStatus: boolean;
    cancellation: boolean;
    refundReversal: boolean;
  };
  currencyRules: Record<
    string,
    {
      currency: Currency;
      minAmountMinor: number;
      maxAmountMinor: number;
      dailyLimitMinor: number;
      monthlyLimitMinor: number;
      fixedFeeMinor: number;
      percentageBps: number;
      feePayer: FeePayer;
    }
  >;
}

export interface ProviderQuoteRecord {
  quoteId: string;
  userId: string;
  providerId: string;
  providerCode: string;
  beneficiaryType: 'mobile' | 'wallet_id' | 'account' | 'alias';
  beneficiaryIdentifier: string;
  beneficiaryProviderId?: string;
  beneficiaryVerified: boolean;
  beneficiaryDisplayName: string;
  amountMinor: number;
  feeMinor: number;
  totalDebitMinor: number;
  currency: Currency;
  feePayer: FeePayer;
  exchangeRateSource: string;
  expiresAtIso: string;
  consumed: boolean;
  createdAtIso: string;
}

export interface ProviderTransactionRecord {
  id: string;
  userId: string;
  providerId: string;
  providerCode: string;
  internalReference: string;
  providerReference: string;
  idempotencyKey: string;
  quoteId: string;
  beneficiaryIdentifier: string;
  beneficiaryDisplayName: string;
  amountMinor: number;
  feeMinor: number;
  totalDebitMinor: number;
  currency: Currency;
  status: TransferStatus;
  providerStatus: string;
  failureCode?: string;
  failureMessage?: string;
  isSandboxSimulation: boolean;
  ledgerTxId?: string;
  createdAtIso: string;
  updatedAtIso: string;
  lastCheckedAtIso?: string;
  settledAtIso?: string;
}

export interface ProviderWebhookEventRecord {
  eventId: string;
  providerId: string;
  providerCode: string;
  providerEventId: string;
  internalReference?: string;
  providerReference?: string;
  signatureValid: boolean;
  payloadHash: string;
  reportedStatus?: string;
  processingStatus: 'received' | 'verified' | 'processed' | 'rejected' | 'failed';
  rejectionReason?: string;
  receivedAtIso: string;
  processedAtIso?: string;
}

export interface ProviderReconciliationRunRecord {
  reconcileId: string;
  providerId: string;
  providerCode: string;
  runDate: string;
  checkedCount: number;
  matchedCount: number;
  mismatchCount: number;
  rows: Array<{
    internalReference: string;
    providerReference: string;
    ruknStatus: TransferStatus;
    providerStatus: TransferStatus | 'MISSING';
    matched: boolean;
    note: string;
  }>;
  executedBy: string;
  createdAtIso: string;
}

export interface ProviderAuditLogRecord {
  auditId: string;
  providerId: string;
  providerCode: string;
  actorUid: string;
  actorRole: string;
  action: string;
  details: Record<string, unknown>;
  createdAtIso: string;
}

interface HubStoreState {
  version: number;
  providers: ExternalProviderRecord[];
  quotes: ProviderQuoteRecord[];
  transactions: ProviderTransactionRecord[];
  webhookEvents: ProviderWebhookEventRecord[];
  reconciliations: ProviderReconciliationRunRecord[];
  auditLogs: ProviderAuditLogRecord[];
}

export const ALL_PROVIDER_SERVICE_KEYS: Array<keyof ProviderServiceFlags> = [
  'beneficiaryVerification',
  'transferQuote',
  'outgoingTransfer',
  'incomingTransfer',
  'transactionStatus',
  'cancellation',
  'refundReversal',
  'webhook',
  'reconciliation',
];

const DEFAULT_DISABLED_SERVICES: ProviderServiceFlags = {
  beneficiaryVerification: false,
  transferQuote: false,
  outgoingTransfer: false,
  incomingTransfer: false,
  transactionStatus: false,
  cancellation: false,
  refundReversal: false,
  webhook: false,
  reconciliation: false,
};

function makeDefaultCurrencyRules(currencies: Currency[]): Record<string, ProviderCurrencyRule> {
  const map: Record<string, ProviderCurrencyRule> = {};
  for (const cur of currencies) {
    const scale = cur === 'JOD' ? 1000 : 100;
    map[cur] = {
      currency: cur,
      enabled: true,
      minAmountMinor: 5 * scale,
      maxAmountMinor: 5000 * scale,
      dailyLimitMinor: 15000 * scale,
      monthlyLimitMinor: 50000 * scale,
      fixedFeeMinor: 1 * scale,
      percentageBps: 50, // 0.50%
      exchangeRateSource: 'RUKN_TREASURY_FX',
      feePayer: 'CUSTOMER',
    };
  }
  return map;
}

function defaultSeededProviders(): ExternalProviderRecord[] {
  // Start completely clean: external wallet providers are linked one by one via Admin "الربط مع مزودات أخرى"
  return [];
}

const MUTATION_ALLOWED_ROLES = new Set([
  'SUPER_ADMIN',
  'INTEGRATIONS_OFFICER',
  'FINANCE_MANAGER',
  'OPERATIONS_MANAGER',
]);

const PRODUCTION_APPROVAL_ROLES = new Set([
  'SUPER_ADMIN',
  'INTEGRATIONS_OFFICER',
  'COMPLIANCE_OFFICER',
]);

export interface HubSecretBackend {
  storeSecret(providerId: string, fieldKey: SecretFieldKey, value: string, actor: string): void;
  readSecret(providerId: string, fieldKey: SecretFieldKey): string | null;
  listMaskInfo(providerId: string): CredentialMaskInfo[];
}

function defaultVaultSecretBackend(): HubSecretBackend {
  return {
    storeSecret(providerId, fieldKey, value, actor) {
      upsertProviderSecretField({ providerId, fieldKey, value, actor });
    },
    readSecret(providerId, fieldKey) {
      return getProviderDecryptedSecret(providerId, fieldKey);
    },
    listMaskInfo(providerId) {
      const keys: SecretFieldKey[] = [
        'CLIENT_ID',
        'CLIENT_SECRET',
        'API_KEY',
        'ACCESS_TOKEN',
        'WEBHOOK_SECRET',
        'HMAC_SECRET',
        'CERTIFICATE',
      ];
      return keys.map((key) => {
        const val = getProviderDecryptedSecret(providerId, key);
        return {
          key,
          configured: Boolean(val),
          maskedPreview: val ? maskSecretValue(val) : '',
        };
      });
    },
  };
}

export function createInMemoryVaultBackend(): HubSecretBackend {
  const mem = new Map<string, Map<SecretFieldKey, { value: string; updatedAtIso: string }>>();
  return {
    storeSecret(providerId, fieldKey, value) {
      if (!mem.has(providerId)) mem.set(providerId, new Map());
      mem.get(providerId)!.set(fieldKey, { value, updatedAtIso: new Date().toISOString() });
    },
    readSecret(providerId, fieldKey) {
      return mem.get(providerId)?.get(fieldKey)?.value || null;
    },
    listMaskInfo(providerId) {
      const keys: SecretFieldKey[] = [
        'CLIENT_ID',
        'CLIENT_SECRET',
        'API_KEY',
        'ACCESS_TOKEN',
        'WEBHOOK_SECRET',
        'HMAC_SECRET',
        'CERTIFICATE',
      ];
      const map = mem.get(providerId);
      return keys.map((key) => {
        const entry = map?.get(key);
        return {
          key,
          configured: Boolean(entry?.value),
          maskedPreview: entry?.value ? maskSecretValue(entry.value) : '',
          updatedAtIso: entry?.updatedAtIso,
        };
      });
    },
  };
}

export function createExternalProviderHub(options?: {
  storePath?: string;
  secretBackend?: HubSecretBackend;
  adapters?: Map<string, ProviderAdapter>;
}) {
  const storePath = options?.storePath ?? '/tmp/rukn_external_provider_hub_v1.json';
  const secretBackend = options?.secretBackend ?? defaultVaultSecretBackend();
  const customAdapters = options?.adapters ?? new Map<string, ProviderAdapter>();

  let memoryFallbackStore: HubStoreState | null = null;

  function loadStore(): HubStoreState {
    if (storePath === ':memory:') {
      if (!memoryFallbackStore) {
        memoryFallbackStore = {
          version: 1,
          providers: defaultSeededProviders(),
          quotes: [],
          transactions: [],
          webhookEvents: [],
          reconciliations: [],
          auditLogs: [],
        };
      }
      return memoryFallbackStore;
    }

    try {
      if (fs.existsSync(storePath)) {
        const parsed = JSON.parse(fs.readFileSync(storePath, 'utf8')) as Partial<HubStoreState>;
        const seeded = defaultSeededProviders();
        const existingProviders = Array.isArray(parsed.providers) ? parsed.providers : [];
        const existingCodes = new Set(existingProviders.map((p) => p.code));
        for (const seed of seeded) {
          if (!existingCodes.has(seed.code)) existingProviders.push(seed);
        }
        return {
          version: parsed.version || 1,
          providers: existingProviders,
          quotes: Array.isArray(parsed.quotes) ? parsed.quotes : [],
          transactions: Array.isArray(parsed.transactions) ? parsed.transactions : [],
          webhookEvents: Array.isArray(parsed.webhookEvents) ? parsed.webhookEvents : [],
          reconciliations: Array.isArray(parsed.reconciliations) ? parsed.reconciliations : [],
          auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
        };
      }
    } catch {
      // fall through to fresh store
    }
    const fresh: HubStoreState = {
      version: 1,
      providers: defaultSeededProviders(),
      quotes: [],
      transactions: [],
      webhookEvents: [],
      reconciliations: [],
      auditLogs: [],
    };
    saveStore(fresh);
    return fresh;
  }

  function saveStore(store: HubStoreState): void {
    if (storePath === ':memory:') {
      memoryFallbackStore = store;
      return;
    }
    try {
      fs.mkdirSync(path.dirname(storePath), { recursive: true });
      store.quotes = store.quotes.slice(-500);
      store.transactions = store.transactions.slice(-1000);
      store.webhookEvents = store.webhookEvents.slice(-500);
      store.reconciliations = store.reconciliations.slice(-200);
      store.auditLogs = store.auditLogs.slice(-500);
      fs.writeFileSync(storePath, JSON.stringify(store, null, 2), 'utf8');
    } catch {
      // ignore write failure in restricted container
    }
  }

  function assertMutateRole(role: string): void {
    if (!MUTATION_ALLOWED_ROLES.has(role)) {
      throw new Error(`صلاحية الدور (${role}) غير مخولة لتعديل إعدادات المزودات أو الحدود أو الأسرار`);
    }
  }

  function appendAudit(
    store: HubStoreState,
    params: {
      providerId: string;
      providerCode: string;
      actorUid: string;
      actorRole: string;
      action: string;
      details: Record<string, unknown>;
    }
  ) {
    store.auditLogs.push({
      auditId: `paud_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      providerId: params.providerId,
      providerCode: params.providerCode,
      actorUid: params.actorUid,
      actorRole: params.actorRole,
      action: params.action,
      details: params.details,
      createdAtIso: new Date().toISOString(),
    });
  }

  function findProviderOrThrow(store: HubStoreState, code: string): ExternalProviderRecord {
    const clean = code.trim().toUpperCase();
    const prov = store.providers.find(
      (p) => p.code.toUpperCase() === clean || p.providerId === code.trim()
    );
    if (!prov) {
      throw new Error(`المزود غير موجود في الدليل: ${clean}`);
    }
    return prov;
  }

  function hasAnyCredentialsConfigured(provider: ExternalProviderRecord): boolean {
    const masks = secretBackend.listMaskInfo(provider.providerId);
    return masks.some((m) => m.configured);
  }

  function listProvidersForAdmin() {
    const store = loadStore();
    return store.providers.map((p) => ({
      ...p,
      credentialsMask: secretBackend.listMaskInfo(p.providerId),
      hasCredentials: hasAnyCredentialsConfigured(p),
    }));
  }

  /**
   * Customer-facing list: STRICTLY returns ONLY enabled, non-maintenance, ACTIVE providers
   * with outgoingTransfer enabled. Never exposes NOT_CONFIGURED, SANDBOX, or disabled providers,
   * and NEVER returns URLs, secret refs, or credentials.
   */
  function listAvailableProvidersForCustomer(): CustomerAvailableProviderDto[] {
    const store = loadStore();
    return store.providers
      .filter(
        (p) =>
          p.enabled === true &&
          p.maintenanceMode === false &&
          p.integrationStatus === 'ACTIVE' &&
          p.serviceAvailability !== 'OFFLINE' &&
          p.services.outgoingTransfer === true
      )
      .map((p) => {
        const safeRules: CustomerAvailableProviderDto['currencyRules'] = {};
        for (const cur of p.supportedCurrencies) {
          const rule = p.currencyRules[cur];
          if (rule && rule.enabled) {
            safeRules[cur] = {
              currency: rule.currency,
              minAmountMinor: rule.minAmountMinor,
              maxAmountMinor: rule.maxAmountMinor,
              dailyLimitMinor: rule.dailyLimitMinor,
              monthlyLimitMinor: rule.monthlyLimitMinor,
              fixedFeeMinor: rule.fixedFeeMinor,
              percentageBps: rule.percentageBps,
              feePayer: rule.feePayer,
            };
          }
        }
        return {
          providerId: p.providerId,
          code: p.code,
          nameAr: p.nameAr,
          nameEn: p.nameEn,
          logoUrl: p.logoUrl,
          descriptionAr: p.descriptionAr,
          descriptionEn: p.descriptionEn,
          providerType: p.providerType,
          supportedCurrencies: p.supportedCurrencies.filter((c) => Boolean(safeRules[c])),
          serviceAvailability: p.serviceAvailability,
          services: {
            beneficiaryVerification: p.services.beneficiaryVerification,
            transferQuote: p.services.transferQuote,
            outgoingTransfer: p.services.outgoingTransfer,
            transactionStatus: p.services.transactionStatus,
            cancellation: p.services.cancellation,
            refundReversal: p.services.refundReversal,
          },
          currencyRules: safeRules,
        };
      });
  }

  function createOrUpdateProvider(params: {
    actorUid: string;
    actorRole: string;
    code: string;
    nameAr: string;
    nameEn: string;
    logoUrl?: string;
    descriptionAr?: string;
    descriptionEn?: string;
    providerType?: ProviderType;
    baseUrl?: string;
    sandboxUrl?: string;
    productionUrl?: string;
    environment?: ProviderEnv;
    authType?: ProviderAuthType;
    supportedCurrencies?: Currency[];
    serviceAvailability?: ServiceAvailability;
    maintenanceMode?: boolean;
  }) {
    assertMutateRole(params.actorRole);
    const store = loadStore();
    const cleanCode = params.code.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '').slice(0, 24);
    if (!cleanCode || !params.nameAr.trim()) {
      throw new Error('كود المزود والاسم العربي مطلوبان');
    }

    for (const urlField of [params.baseUrl, params.sandboxUrl, params.productionUrl]) {
      if (urlField && urlField.trim()) {
        assertValidExternalHttpsUrl(urlField.trim());
      }
    }

    const existing = store.providers.find((p) => p.code === cleanCode);
    const now = new Date().toISOString();
    const currencies =
      params.supportedCurrencies && params.supportedCurrencies.length
        ? params.supportedCurrencies.filter((c): c is Currency =>
            SUPPORTED_CURRENCIES.includes(c as Currency)
          )
        : existing?.supportedCurrencies || (['ILS', 'USD', 'JOD'] as Currency[]);

    if (existing) {
      existing.nameAr = params.nameAr.trim().slice(0, 120);
      existing.nameEn = (params.nameEn || existing.nameEn || params.nameAr).trim().slice(0, 120);
      if (params.logoUrl !== undefined) existing.logoUrl = params.logoUrl.trim().slice(0, 300);
      if (params.descriptionAr !== undefined)
        existing.descriptionAr = params.descriptionAr.trim().slice(0, 400);
      if (params.descriptionEn !== undefined)
        existing.descriptionEn = params.descriptionEn.trim().slice(0, 400);
      if (params.providerType) existing.providerType = params.providerType;
      if (params.baseUrl !== undefined) existing.baseUrl = params.baseUrl.trim().slice(0, 300);
      if (params.sandboxUrl !== undefined)
        existing.sandboxUrl = params.sandboxUrl.trim().slice(0, 300);
      if (params.productionUrl !== undefined)
        existing.productionUrl = params.productionUrl.trim().slice(0, 300);
      if (params.environment) existing.environment = params.environment;
      if (params.authType) existing.authType = params.authType;
      if (params.serviceAvailability) existing.serviceAvailability = params.serviceAvailability;
      if (typeof params.maintenanceMode === 'boolean') {
        existing.maintenanceMode = params.maintenanceMode;
        if (params.maintenanceMode) {
          existing.integrationStatus = 'MAINTENANCE';
        }
      }
      existing.supportedCurrencies = currencies;
      for (const cur of currencies) {
        if (!existing.currencyRules[cur]) {
          existing.currencyRules[cur] = makeDefaultCurrencyRules([cur])[cur];
        }
      }
      existing.updatedAtIso = now;

      appendAudit(store, {
        providerId: existing.providerId,
        providerCode: existing.code,
        actorUid: params.actorUid,
        actorRole: params.actorRole,
        action: 'PROVIDER_UPDATED',
        details: { environment: existing.environment, maintenanceMode: existing.maintenanceMode },
      });
      saveStore(store);
      return existing;
    }

    const providerId = `prov_${cleanCode.toLowerCase()}`;
    const created: ExternalProviderRecord = {
      providerId,
      code: cleanCode,
      nameAr: params.nameAr.trim().slice(0, 120),
      nameEn: (params.nameEn || params.nameAr).trim().slice(0, 120),
      logoUrl: (params.logoUrl || '').trim().slice(0, 300),
      descriptionAr: (params.descriptionAr || '').trim().slice(0, 400),
      descriptionEn: (params.descriptionEn || '').trim().slice(0, 400),
      providerType: params.providerType || 'wallet',
      baseUrl: (params.baseUrl || '').trim().slice(0, 300),
      sandboxUrl: (params.sandboxUrl || '').trim().slice(0, 300),
      productionUrl: (params.productionUrl || '').trim().slice(0, 300),
      environment: params.environment || 'sandbox',
      enabled: false,
      maintenanceMode: false,
      authType: params.authType || 'HMAC',
      integrationStatus: 'NOT_CONFIGURED',
      serviceAvailability: 'OFFLINE',
      sandboxTestsPassed: false,
      sandboxMockAvailable: false,
      credentialRefs: {
        clientIdRef: `${cleanCode}_CLIENT_ID`,
        clientSecretRef: `${cleanCode}_CLIENT_SECRET`,
        apiKeyRef: `${cleanCode}_API_KEY`,
        signingSecretRef: `${cleanCode}_WEBHOOK_SECRET`,
      },
      services: { ...DEFAULT_DISABLED_SERVICES },
      supportedCurrencies: currencies,
      currencyRules: makeDefaultCurrencyRules(currencies),
      createdAtIso: now,
      updatedAtIso: now,
    };

    store.providers.push(created);
    appendAudit(store, {
      providerId: created.providerId,
      providerCode: created.code,
      actorUid: params.actorUid,
      actorRole: params.actorRole,
      action: 'PROVIDER_CREATED',
      details: { providerType: created.providerType, currencies: created.supportedCurrencies },
    });
    saveStore(store);
    return created;
  }

  function updateProviderServices(params: {
    actorUid: string;
    actorRole: string;
    code: string;
    services: Partial<ProviderServiceFlags>;
  }) {
    assertMutateRole(params.actorRole);
    const store = loadStore();
    const prov = findProviderOrThrow(store, params.code);
    for (const key of ALL_PROVIDER_SERVICE_KEYS) {
      if (typeof params.services[key] === 'boolean') {
        prov.services[key] = params.services[key]!;
      }
    }
    prov.updatedAtIso = new Date().toISOString();
    appendAudit(store, {
      providerId: prov.providerId,
      providerCode: prov.code,
      actorUid: params.actorUid,
      actorRole: params.actorRole,
      action: 'PROVIDER_SERVICES_UPDATED',
      details: { services: prov.services },
    });
    saveStore(store);
    return prov;
  }

  function updateProviderFeesAndLimits(params: {
    actorUid: string;
    actorRole: string;
    code: string;
    currency: Currency;
    rule: Partial<ProviderCurrencyRule>;
  }) {
    assertMutateRole(params.actorRole);
    if (!SUPPORTED_CURRENCIES.includes(params.currency)) {
      throw new Error('العملة غير مدعومة');
    }
    const store = loadStore();
    const prov = findProviderOrThrow(store, params.code);
    const current = prov.currencyRules[params.currency] || makeDefaultCurrencyRules([params.currency])[params.currency];

    const nextMin =
      params.rule.minAmountMinor !== undefined
        ? Math.max(1, Math.trunc(params.rule.minAmountMinor))
        : current.minAmountMinor;
    const nextMax =
      params.rule.maxAmountMinor !== undefined
        ? Math.max(nextMin, Math.trunc(params.rule.maxAmountMinor))
        : Math.max(nextMin, current.maxAmountMinor);
    const nextDaily =
      params.rule.dailyLimitMinor !== undefined
        ? Math.max(nextMax, Math.trunc(params.rule.dailyLimitMinor))
        : Math.max(nextMax, current.dailyLimitMinor);
    const nextMonthly =
      params.rule.monthlyLimitMinor !== undefined
        ? Math.max(nextDaily, Math.trunc(params.rule.monthlyLimitMinor))
        : Math.max(nextDaily, current.monthlyLimitMinor);

    prov.currencyRules[params.currency] = {
      currency: params.currency,
      enabled: params.rule.enabled !== undefined ? Boolean(params.rule.enabled) : current.enabled,
      minAmountMinor: nextMin,
      maxAmountMinor: nextMax,
      dailyLimitMinor: nextDaily,
      monthlyLimitMinor: nextMonthly,
      fixedFeeMinor:
        params.rule.fixedFeeMinor !== undefined
          ? Math.max(0, Math.trunc(params.rule.fixedFeeMinor))
          : current.fixedFeeMinor,
      percentageBps:
        params.rule.percentageBps !== undefined
          ? Math.max(0, Math.min(2500, Math.trunc(params.rule.percentageBps)))
          : current.percentageBps,
      exchangeRateSource:
        params.rule.exchangeRateSource?.trim().slice(0, 80) || current.exchangeRateSource,
      feePayer: params.rule.feePayer || current.feePayer,
    };
    if (!prov.supportedCurrencies.includes(params.currency)) {
      prov.supportedCurrencies.push(params.currency);
    }
    prov.updatedAtIso = new Date().toISOString();

    appendAudit(store, {
      providerId: prov.providerId,
      providerCode: prov.code,
      actorUid: params.actorUid,
      actorRole: params.actorRole,
      action: 'PROVIDER_FEES_LIMITS_UPDATED',
      details: { currency: params.currency, rule: prov.currencyRules[params.currency] },
    });
    saveStore(store);
    return prov;
  }

  function storeProviderCredentials(params: {
    actorUid: string;
    actorRole: string;
    code: string;
    authType?: ProviderAuthType;
    credentialRefs?: Partial<ProviderCredentialRefs>;
    secrets?: Partial<Record<SecretFieldKey, string>>;
  }) {
    assertMutateRole(params.actorRole);
    const store = loadStore();
    const prov = findProviderOrThrow(store, params.code);
    if (params.authType) prov.authType = params.authType;
    if (params.credentialRefs) {
      prov.credentialRefs = { ...prov.credentialRefs, ...params.credentialRefs };
    }
    const storedKeys: string[] = [];
    if (params.secrets) {
      for (const [k, val] of Object.entries(params.secrets)) {
        const clean = String(val || '').trim();
        if (clean) {
          secretBackend.storeSecret(prov.providerId, k as SecretFieldKey, clean, params.actorUid);
          storedKeys.push(k);
        }
      }
    }
    prov.updatedAtIso = new Date().toISOString();
    appendAudit(store, {
      providerId: prov.providerId,
      providerCode: prov.code,
      actorUid: params.actorUid,
      actorRole: params.actorRole,
      action: 'PROVIDER_CREDENTIALS_UPDATED',
      details: { storedKeys, authType: prov.authType },
    });
    saveStore(store);
    return {
      provider: prov,
      storedKeys,
      credentialsMask: secretBackend.listMaskInfo(prov.providerId),
    };
  }

  function updateProviderLifecycle(params: {
    actorUid: string;
    actorRole: string;
    code: string;
    environment?: ProviderEnv;
    integrationStatus?: IntegrationStatus;
    enabled?: boolean;
    maintenanceMode?: boolean;
    serviceAvailability?: ServiceAvailability;
    authorizedByCompliance?: boolean;
  }) {
    assertMutateRole(params.actorRole);
    const store = loadStore();
    const prov = findProviderOrThrow(store, params.code);

    const nextEnv = params.environment ?? prov.environment;
    const nextStatus = params.integrationStatus ?? prov.integrationStatus;
    const nextEnabled = params.enabled ?? prov.enabled;
    const nextMaintenance = params.maintenanceMode ?? prov.maintenanceMode;

    // Production Activation Gate: cannot mark ACTIVE & enabled in production without sandbox pass,
    // compliance authorization, valid HTTPS URL, and stored Vault credentials.
    if (nextStatus === 'ACTIVE' && nextEnabled) {
      if (!PRODUCTION_APPROVAL_ROLES.has(params.actorRole)) {
        throw new Error('تفعيل المزود للعمل الحي يتطلب صلاحية SUPER_ADMIN أو INTEGRATIONS_OFFICER أو COMPLIANCE_OFFICER');
      }
      if (nextEnv === 'production' && !params.authorizedByCompliance) {
        throw new Error('ممنوع تفعيل بيئة الإنتاج (Production) قبل توثيق موافقة الجهة المخولة');
      }
      if (!prov.sandboxTestsPassed) {
        throw new Error('ممنوع التفعيل (ACTIVE) قبل اجتياز اختبارات Sandbox بنجاح');
      }
      const targetUrl = nextEnv === 'production' ? prov.productionUrl || prov.baseUrl : prov.sandboxUrl || prov.baseUrl;
      if (!targetUrl) {
        throw new Error('ممنوع التفعيل دون تحديد رابط API الرسمي الآمن (HTTPS)');
      }
      assertValidExternalHttpsUrl(targetUrl);
      if (!hasAnyCredentialsConfigured(prov) && !customAdapters.has(prov.code)) {
        throw new Error('ممنوع التفعيل قبل إدخال بيانات المصادقة الرسمية في خزينة الأسرار');
      }
      if (nextStatus === 'ACTIVE' && !prov.services.outgoingTransfer) {
        throw new Error('يرجى تفعيل خدمة التحويل الصادر (Outgoing Transfer) بعد توثيقها أولاً');
      }
    }

    prov.environment = nextEnv;
    prov.integrationStatus = nextMaintenance ? 'MAINTENANCE' : nextStatus;
    prov.enabled = nextMaintenance ? false : nextEnabled;
    prov.maintenanceMode = nextMaintenance;
    if (params.serviceAvailability) {
      prov.serviceAvailability = params.serviceAvailability;
    } else if (nextStatus === 'ACTIVE' && prov.enabled) {
      prov.serviceAvailability = 'AVAILABLE';
    } else if (!prov.enabled) {
      prov.serviceAvailability = nextMaintenance ? 'MAINTENANCE' : 'OFFLINE';
    }

    if (nextStatus === 'ACTIVE' && prov.enabled) {
      prov.productionApprovedBy = params.actorUid;
      prov.productionApprovedAtIso = new Date().toISOString();
    }
    prov.updatedAtIso = new Date().toISOString();

    appendAudit(store, {
      providerId: prov.providerId,
      providerCode: prov.code,
      actorUid: params.actorUid,
      actorRole: params.actorRole,
      action: 'PROVIDER_STATUS_CHANGED',
      details: {
        environment: prov.environment,
        integrationStatus: prov.integrationStatus,
        enabled: prov.enabled,
        maintenanceMode: prov.maintenanceMode,
      },
    });
    saveStore(store);
    return prov;
  }

  function getMersalConnectionConfig(userId?: string) {
    const store = loadStore();
    const prov = store.providers.find((p) => p.code === 'MERSAL');
    const baseUrl = (
      prov?.productionUrl ||
      prov?.baseUrl ||
      process.env.MERSAL_SUPABASE_URL ||
      MERSAL_DEFAULT_SUPABASE_URL
    )
      .trim()
      .replace(/\/+$/, '');
    const apiEndpoint = (
      process.env.MERSAL_API_ENDPOINT || `${baseUrl}/functions/v1/mersal-api`
    ).trim();
    const publishableKey = (
      secretBackend.readSecret('prov_mersal', 'API_KEY') ||
      process.env.MERSAL_PUBLISHABLE_KEY ||
      ''
    ).trim();
    const userJwt = getUserMersalAccessToken(userId);
    const serverJwt = (
      secretBackend.readSecret('prov_mersal', 'ACCESS_TOKEN') ||
      process.env.MERSAL_ACCESS_TOKEN ||
      ''
    ).trim();
    const accessToken = userJwt || serverJwt;
    return {
      baseUrl: baseUrl || MERSAL_DEFAULT_SUPABASE_URL,
      apiEndpoint: apiEndpoint || MERSAL_DEFAULT_API_ENDPOINT,
      publishableKey,
      accessToken,
      hasPublishableKey: Boolean(publishableKey),
      hasServerAccessToken: Boolean(serverJwt),
      hasUserSessionToken: Boolean(userJwt),
    };
  }

  function getLeaderSmsConnectionConfig() {
    const store = loadStore();
    const prov = store.providers.find((p) => p.code === 'LEADERSMS');
    const baseUrl = (
      prov?.productionUrl ||
      prov?.baseUrl ||
      process.env.LEADERSMS_PAYMENT_BASE_URL ||
      LEADERSMS_DEFAULT_BASE_URL
    )
      .trim()
      .replace(/\/+$/, '');
    const apiUsername = (
      secretBackend.readSecret('prov_leadersms', 'CLIENT_ID') ||
      process.env.LEADERSMS_API_USERNAME ||
      ''
    ).trim();
    const apiPassword = (
      secretBackend.readSecret('prov_leadersms', 'CLIENT_SECRET') ||
      process.env.LEADERSMS_API_PASSWORD ||
      ''
    ).trim();
    const apiPrivateKey = (
      secretBackend.readSecret('prov_leadersms', 'HMAC_SECRET') ||
      process.env.LEADERSMS_API_PRIVATE_KEY ||
      ''
    ).trim();
    const webhookSecret = (
      secretBackend.readSecret('prov_leadersms', 'WEBHOOK_SECRET') ||
      process.env.LEADERSMS_WEBHOOK_SECRET ||
      apiPrivateKey
    ).trim();
    const authMode: LeaderSmsAuthMode =
      prov?.authType === 'OAUTH2' || process.env.LEADERSMS_PAYMENT_AUTH_MODE === 'OAUTH2'
        ? 'OAUTH2'
        : 'BASIC';
    return {
      baseUrl: baseUrl || LEADERSMS_DEFAULT_BASE_URL,
      apiUsername,
      apiPassword,
      apiPrivateKey,
      webhookSecret,
      authMode,
      configured: Boolean(apiUsername && apiPassword && apiPrivateKey),
    };
  }

  function createLeaderSmsAdapter(): LeaderSmsPaymentAdapter {
    const cfg = getLeaderSmsConnectionConfig();
    return new LeaderSmsPaymentAdapter({
      baseUrl: cfg.baseUrl,
      apiUsername: cfg.apiUsername,
      apiPassword: cfg.apiPassword,
      apiPrivateKey: cfg.apiPrivateKey,
      authMode: cfg.authMode,
    });
  }

  function resolveAdapterForProvider(
    prov: ExternalProviderRecord,
    _allowMockSandbox = false,
    userId?: string
  ): ProviderAdapter | null {
    if (customAdapters.has(prov.code)) {
      return customAdapters.get(prov.code)!;
    }
    if (prov.code === 'MERSAL') {
      const cfg = getMersalConnectionConfig(userId);
      return new MersalAdapter({
        baseUrl: cfg.baseUrl,
        apiEndpoint: cfg.apiEndpoint,
        publishableKey: cfg.publishableKey,
        accessToken: cfg.accessToken,
      });
    }
    if (prov.code === 'LEADERSMS') {
      return createLeaderSmsAdapter();
    }
    return null;
  }

  function ensureLeaderSmsProviderRegistered(): void {
    const store = loadStore();
    if (store.providers.some((p) => p.code === 'LEADERSMS')) return;
    if (store.auditLogs.some((a) => a.providerCode === 'LEADERSMS' && a.action === 'PROVIDER_REMOVED')) {
      return;
    }
    const now = new Date().toISOString();
    const rec: ExternalProviderRecord = {
      providerId: 'prov_leadersms',
      code: 'LEADERSMS',
      nameAr: 'بوابة الدفع LeaderSMS (تحصيل جوال بي OTP)',
      nameEn: 'LeaderSMS Client Payment API v1.0.0',
      logoUrl: '',
      descriptionAr:
        'تحصيل دفعات إلكترونية بالشيكل (ILS) من محفظة جوال بي عبر رمز OTP (POST /v1/payments + confirm + cancel + webhook). لا يدعم التحويل الصادر (Payout) في الإصدار v1.0.0.',
      descriptionEn:
        'Synchronous ILS OTP payment collection via api.leadersms.ps v1.0.0 (HMAC-SHA256 signed). Collection only — no outgoing payout endpoint.',
      providerType: 'payment_gateway',
      baseUrl: LEADERSMS_DEFAULT_BASE_URL,
      sandboxUrl: LEADERSMS_DEFAULT_BASE_URL,
      productionUrl: LEADERSMS_DEFAULT_BASE_URL,
      environment: 'production',
      enabled: false,
      maintenanceMode: false,
      authType: 'HMAC',
      integrationStatus: 'SANDBOX',
      serviceAvailability: 'OFFLINE',
      sandboxTestsPassed: false,
      sandboxMockAvailable: false,
      credentialRefs: {
        clientIdRef: 'LEADERSMS_API_USERNAME',
        clientSecretRef: 'LEADERSMS_API_PASSWORD',
        signingSecretRef: 'LEADERSMS_API_PRIVATE_KEY',
      },
      services: {
        beneficiaryVerification: false,
        transferQuote: false,
        outgoingTransfer: false, // Official API v1.0.0 is OTP collection only, NOT payout
        incomingTransfer: true,
        transactionStatus: true,
        cancellation: true,
        refundReversal: false,
        webhook: true,
        reconciliation: false,
      },
      supportedCurrencies: ['ILS'],
      currencyRules: makeDefaultCurrencyRules(['ILS']),
      createdAtIso: now,
      updatedAtIso: now,
    };
    store.providers.push(rec);
    appendAudit(store, {
      providerId: rec.providerId,
      providerCode: rec.code,
      actorUid: 'system',
      actorRole: 'INTEGRATIONS_OFFICER',
      action: 'PROVIDER_CREATED',
      details: {
        baseUrl: LEADERSMS_DEFAULT_BASE_URL,
        apiVersion: '1.0.0',
        direction: 'OTP_COLLECTION_ONLY',
      },
    });
    saveStore(store);
  }

  function ensureMersalProviderRegistered(): void {
    const store = loadStore();
    if (store.providers.some((p) => p.code === 'MERSAL')) return;
    if (store.auditLogs.some((a) => a.providerCode === 'MERSAL' && a.action === 'PROVIDER_REMOVED')) {
      return;
    }
    const now = new Date().toISOString();
    const mersalRecord: ExternalProviderRecord = {
      providerId: 'prov_mersal',
      code: 'MERSAL',
      nameAr: 'محفظة مِرسال للنقل والخدمات اللوجستية',
      nameEn: 'Mersal Logistics & Wallet',
      logoUrl: '',
      descriptionAr:
        'تحويلات محفظة مِرسال عبر واجهة Supabase Edge Function (mersal-api) مع تحقق إلزامي من المستلم (wallet.lookup_recipient).',
      descriptionEn:
        'Mersal wallet transfers via Supabase Edge Function (mersal-api) with mandatory recipient verification.',
      providerType: 'wallet',
      baseUrl: MERSAL_DEFAULT_SUPABASE_URL,
      sandboxUrl: MERSAL_DEFAULT_SUPABASE_URL,
      productionUrl: MERSAL_DEFAULT_SUPABASE_URL,
      environment: 'production',
      enabled: false,
      maintenanceMode: false,
      authType: 'API_KEY',
      integrationStatus: 'SANDBOX',
      serviceAvailability: 'OFFLINE',
      sandboxTestsPassed: false,
      sandboxMockAvailable: false,
      credentialRefs: {
        apiKeyRef: 'MERSAL_PUBLISHABLE_KEY',
        accessTokenRef: 'MERSAL_ACCESS_TOKEN',
      },
      services: {
        beneficiaryVerification: true,
        transferQuote: true,
        outgoingTransfer: true,
        incomingTransfer: false,
        transactionStatus: false,
        cancellation: false,
        refundReversal: false,
        webhook: false,
        reconciliation: false,
      },
      supportedCurrencies: ['ILS', 'USD', 'JOD'],
      currencyRules: makeDefaultCurrencyRules(['ILS', 'USD', 'JOD']),
      createdAtIso: now,
      updatedAtIso: now,
    };
    store.providers.push(mersalRecord);
    appendAudit(store, {
      providerId: mersalRecord.providerId,
      providerCode: mersalRecord.code,
      actorUid: 'system',
      actorRole: 'INTEGRATIONS_OFFICER',
      action: 'PROVIDER_CREATED',
      details: {
        supabaseProjectRef: 'bihcnvhqqtpymhfshdzr',
        endpoint: MERSAL_DEFAULT_API_ENDPOINT,
        region: 'eu-central-1',
      },
    });
    saveStore(store);
  }

  async function healthCheckProvider(params: {
    actorUid: string;
    actorRole: string;
    code: string;
  }) {
    assertMutateRole(params.actorRole);
    const store = loadStore();
    const prov = findProviderOrThrow(store, params.code);
    const adapter = resolveAdapterForProvider(prov, false, params.actorUid);
    if (!adapter) {
      throw new Error(`لا يوجد موصل API مسجل للمزود ${prov.code}`);
    }
    const result = await adapter.healthCheck();
    prov.lastHealthCheckAtIso = result.checkedAt;
    prov.lastHealthStatus = result.detail || (result.ok ? 'OK' : 'FAILED');
    if (result.ok && prov.integrationStatus === 'NOT_CONFIGURED') {
      prov.integrationStatus = 'TESTING';
    }
    prov.updatedAtIso = new Date().toISOString();
    appendAudit(store, {
      providerId: prov.providerId,
      providerCode: prov.code,
      actorUid: params.actorUid,
      actorRole: params.actorRole,
      action: 'PROVIDER_HEALTH_CHECK',
      details: { ok: result.ok, detail: result.detail || '' },
    });
    saveStore(store);
    return result;
  }

  function deleteProvider(params: { actorUid: string; actorRole: string; code: string }) {
    assertMutateRole(params.actorRole);
    const store = loadStore();
    const prov = findProviderOrThrow(store, params.code);
    store.providers = store.providers.filter((p) => p.code !== prov.code);
    appendAudit(store, {
      providerId: prov.providerId,
      providerCode: prov.code,
      actorUid: params.actorUid,
      actorRole: params.actorRole,
      action: 'PROVIDER_REMOVED',
      details: { nameAr: prov.nameAr, nameEn: prov.nameEn },
    });
    saveStore(store);
    return { removed: true, code: prov.code };
  }

  async function verifyBeneficiary(params: {
    userId: string;
    providerCode: string;
    beneficiaryType: 'mobile' | 'wallet_id' | 'account' | 'alias';
    beneficiaryValue: string;
  }) {
    const store = loadStore();
    const prov = findProviderOrThrow(store, params.providerCode);
    if (!prov.enabled || prov.maintenanceMode || prov.integrationStatus !== 'ACTIVE') {
      throw new Error(`المزود ${prov.nameAr} غير متاح للتحويلات حالياً (${prov.integrationStatus})`);
    }
    if (!prov.services.beneficiaryVerification) {
      throw new Error(`خدمة التحقق من المستفيد غير مفعلة للمزود ${prov.nameAr}`);
    }
    const cleanVal = params.beneficiaryValue.trim();
    if (cleanVal.length < 3) {
      throw new Error('معرف المستفيد غير صالح');
    }

    const adapter = resolveAdapterForProvider(prov, false, params.userId);
    if (!adapter) {
      throw new Error(`لم يتم ربط موصل API رسمي للمزود ${prov.nameAr} (${prov.code}) بعد`);
    }

    const result = await adapter.resolveBeneficiary({
      type: params.beneficiaryType,
      value: cleanVal,
    });
    return {
      providerCode: prov.code,
      providerName: prov.nameAr,
      beneficiaryIdentifier: cleanVal,
      ...result,
    };
  }

  async function createQuote(params: {
    userId: string;
    providerCode: string;
    beneficiaryType: 'mobile' | 'wallet_id' | 'account' | 'alias';
    beneficiaryIdentifier: string;
    beneficiaryProviderId?: string;
    beneficiaryDisplayName?: string;
    beneficiaryVerified?: boolean;
    amountMinor: number;
    currency: Currency;
  }): Promise<ProviderQuoteRecord> {
    const store = loadStore();
    const prov = findProviderOrThrow(store, params.providerCode);
    if (!prov.enabled || prov.maintenanceMode || prov.integrationStatus !== 'ACTIVE') {
      throw new Error(`المزود ${prov.nameAr} غير مفعّل أو غير جاهز للإنتاج`);
    }
    if (!prov.services.outgoingTransfer) {
      throw new Error(`خدمة التحويل الصادر غير مفعلة لدى ${prov.nameAr}`);
    }
    const rule = prov.currencyRules[params.currency];
    if (!rule || !rule.enabled || !prov.supportedCurrencies.includes(params.currency)) {
      throw new Error(`العملة ${params.currency} غير مدعومة لدى ${prov.nameAr}`);
    }
    if (!Number.isSafeInteger(params.amountMinor) || params.amountMinor <= 0) {
      throw new Error('المبلغ يجب أن يكون عدداً صحيحاً موجباً');
    }
    if (params.amountMinor < rule.minAmountMinor || params.amountMinor > rule.maxAmountMinor) {
      throw new Error(
        `المبلغ خارج الحدود المسموحة (${formatMinorUnits(rule.minAmountMinor, params.currency)} – ${formatMinorUnits(rule.maxAmountMinor, params.currency)})`
      );
    }

    // Check daily & monthly customer limits on the server
    const now = new Date();
    const todayPrefix = now.toISOString().slice(0, 10);
    const monthPrefix = now.toISOString().slice(0, 7);
    const activeStatuses = new Set<TransferStatus>([
      'initiated',
      'pending_provider',
      'processing',
      'succeeded',
      'review_required',
    ]);
    let dailyUsed = 0;
    let monthlyUsed = 0;
    for (const tx of store.transactions) {
      if (
        tx.userId === params.userId &&
        tx.providerCode === prov.code &&
        tx.currency === params.currency &&
        !tx.isSandboxSimulation &&
        activeStatuses.has(tx.status)
      ) {
        if (tx.createdAtIso.startsWith(monthPrefix)) monthlyUsed += tx.amountMinor;
        if (tx.createdAtIso.startsWith(todayPrefix)) dailyUsed += tx.amountMinor;
      }
    }
    if (dailyUsed + params.amountMinor > rule.dailyLimitMinor) {
      throw new Error('تجاوزت الحد اليومي المسموح للتحويل عبر هذا المزود');
    }
    if (monthlyUsed + params.amountMinor > rule.monthlyLimitMinor) {
      throw new Error('تجاوزت الحد الشهري المسموح للتحويل عبر هذا المزود');
    }

    // Server-side fee calculation (authoritative; never trusts client fee)
    const pctFee = Math.round((params.amountMinor * rule.percentageBps) / 10000);
    const feeMinor = rule.feePayer === 'MERCHANT' ? 0 : rule.fixedFeeMinor + pctFee;
    const totalDebitMinor = params.amountMinor + feeMinor;

    let verifiedName = (params.beneficiaryDisplayName || '').trim();
    let verifiedProviderBenId = (params.beneficiaryProviderId || '').trim() || undefined;
    let verifiedFlag = Boolean(params.beneficiaryVerified);
    const adapter = resolveAdapterForProvider(prov, false, params.userId);
    if (adapter && prov.services.transferQuote) {
      const decimals = getDecimals(params.currency);
      const scale = params.currency === 'JOD' ? 1000 : 100;
      const amtStr = (params.amountMinor / scale).toFixed(decimals);
      const q = await adapter.quoteTransfer({
        beneficiary: { type: params.beneficiaryType, value: params.beneficiaryIdentifier.trim() },
        amount: amtStr,
        currency: params.currency,
      });
      if (!q.beneficiary.verified) {
        throw new Error(q.beneficiary.reason || 'تعذر التحقق من حساب المستفيد لدى المزود');
      }
      verifiedFlag = true;
      verifiedName = q.beneficiary.displayName || verifiedName;
      verifiedProviderBenId = q.beneficiary.providerBeneficiaryId || verifiedProviderBenId;
    }

    const quote: ProviderQuoteRecord = {
      quoteId: `pq_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
      userId: params.userId,
      providerId: prov.providerId,
      providerCode: prov.code,
      beneficiaryType: params.beneficiaryType,
      beneficiaryIdentifier: params.beneficiaryIdentifier.trim().slice(0, 140),
      beneficiaryProviderId: verifiedProviderBenId,
      beneficiaryVerified: verifiedFlag,
      beneficiaryDisplayName: verifiedName.slice(0, 140),
      amountMinor: params.amountMinor,
      feeMinor,
      totalDebitMinor,
      currency: params.currency,
      feePayer: rule.feePayer,
      exchangeRateSource: rule.exchangeRateSource,
      expiresAtIso: new Date(Date.now() + 90_000).toISOString(),
      consumed: false,
      createdAtIso: now.toISOString(),
    };
    store.quotes.push(quote);
    saveStore(store);
    return quote;
  }

  async function executeTransfer(params: {
    userId: string;
    providerCode: string;
    quoteId: string;
    idempotencyKey: string;
    ledgerTxId?: string;
    description?: string;
  }): Promise<{ transaction: ProviderTransactionRecord; alreadyExists: boolean }> {
    const cleanIdem = params.idempotencyKey.trim();
    if (cleanIdem.length < 6) {
      throw new Error('مفتاح منع التكرار Idempotency-Key مطلوب');
    }

    const store = loadStore();
    const prov = findProviderOrThrow(store, params.providerCode);

    // 1. Idempotency check BEFORE executing outbound call
    const existingTx = store.transactions.find(
      (t) => t.providerCode === prov.code && t.idempotencyKey === cleanIdem && t.userId === params.userId
    );
    if (existingTx) {
      return { transaction: existingTx, alreadyExists: true };
    }

    if (!prov.enabled || prov.maintenanceMode || prov.integrationStatus !== 'ACTIVE') {
      throw new Error(`المزود ${prov.nameAr} غير مفعّل أو في وضع الصيانة`);
    }
    if (!prov.services.outgoingTransfer) {
      throw new Error(`خدمة التحويل الصادر معطلة للمزود ${prov.nameAr}`);
    }

    const quote = store.quotes.find(
      (q) => q.quoteId === params.quoteId && q.userId === params.userId && q.providerCode === prov.code
    );
    if (!quote) {
      throw new Error('عرض السعر (Quote) غير موجود');
    }
    if (quote.consumed) {
      throw new Error('تم استخدام عرض السعر هذا مسبقاً');
    }
    if (new Date(quote.expiresAtIso).getTime() < Date.now()) {
      throw new Error('انتهت صلاحية عرض السعر؛ يرجى طلب تسعيرة جديدة');
    }

    const adapter = resolveAdapterForProvider(prov, false, params.userId);
    if (!adapter) {
      throw new Error(`المزود ${prov.nameAr} (${prov.code}) لا يمتلك موصل API إنتاجي مفعّل بعد`);
    }

    const internalReference = `RKN-EXT-${Date.now().toString(36).toUpperCase()}-${crypto
      .randomBytes(2)
      .toString('hex')
      .toUpperCase()}`;
    const now = new Date().toISOString();

    const txRecord: ProviderTransactionRecord = {
      id: `ptx_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
      userId: params.userId,
      providerId: prov.providerId,
      providerCode: prov.code,
      internalReference,
      providerReference: '',
      idempotencyKey: cleanIdem,
      quoteId: quote.quoteId,
      beneficiaryIdentifier: quote.beneficiaryIdentifier,
      beneficiaryDisplayName: quote.beneficiaryDisplayName,
      amountMinor: quote.amountMinor,
      feeMinor: quote.feeMinor,
      totalDebitMinor: quote.totalDebitMinor,
      currency: quote.currency,
      status: 'initiated',
      providerStatus: 'INITIATED',
      isSandboxSimulation: Boolean(adapter.isMockSandbox),
      ledgerTxId: params.ledgerTxId,
      createdAtIso: now,
      updatedAtIso: now,
    };
    quote.consumed = true;
    store.transactions.push(txRecord);
    saveStore(store);

    try {
      const decimals = getDecimals(quote.currency);
      const scale = quote.currency === 'JOD' ? 1000 : 100;
      const dispatchRes = await adapter.createTransfer({
        quoteId: quote.quoteId,
        idempotencyKey: cleanIdem,
        internalReference,
        beneficiary: {
          type: quote.beneficiaryType,
          value: quote.beneficiaryIdentifier,
        },
        expectedRecipientId: quote.beneficiaryProviderId,
        amount: (quote.amountMinor / scale).toFixed(decimals),
        currency: quote.currency,
        description: params.description,
      });

      // Rule: NEVER accept createTransfer HTTP 200 as settled/succeeded prematurely.
      const nextStatus: TransferStatus =
        dispatchRes.status === 'failed'
          ? 'failed'
          : dispatchRes.status === 'cancelled'
          ? 'cancelled'
          : dispatchRes.status === 'processing'
          ? 'processing'
          : 'pending_provider';

      txRecord.providerReference = dispatchRes.providerReference;
      txRecord.status = nextStatus;
      txRecord.providerStatus = dispatchRes.rawStatus || dispatchRes.status.toUpperCase();
      if (nextStatus === 'failed') {
        txRecord.failureMessage = dispatchRes.message || 'Provider rejected transfer';
      }
      txRecord.updatedAtIso = new Date().toISOString();
      saveStore(store);
      return { transaction: txRecord, alreadyExists: false };
    } catch (err) {
      // Timeout or uncertain provider error: mark review_required; do NOT blindly retry!
      txRecord.status = 'review_required';
      txRecord.providerStatus = 'UNCERTAIN_TIMEOUT';
      txRecord.failureCode = 'PROVIDER_TIMEOUT_RECONCILE_REQUIRED';
      txRecord.failureMessage =
        err instanceof Error ? err.message.slice(0, 240) : 'Timeout during provider dispatch';
      txRecord.updatedAtIso = new Date().toISOString();
      saveStore(store);
      return { transaction: txRecord, alreadyExists: false };
    }
  }

  async function inquireTransferStatus(params: {
    userId?: string;
    isAdmin?: boolean;
    internalReference: string;
  }) {
    const store = loadStore();
    const tx = store.transactions.find((t) => t.internalReference === params.internalReference);
    if (!tx) {
      throw new Error('العملية غير موجودة');
    }
    if (!params.isAdmin && tx.userId !== params.userId) {
      throw new Error('غير مصرح لك بالوصول إلى هذه العملية');
    }
    const prov = findProviderOrThrow(store, tx.providerCode);
    const adapter = resolveAdapterForProvider(prov, tx.isSandboxSimulation);
    if (!adapter || !tx.providerReference) {
      return tx;
    }

    const res = await adapter.getTransferStatus(tx.providerReference);
    tx.status = res.status;
    tx.providerStatus = res.rawStatus || res.status.toUpperCase();
    tx.lastCheckedAtIso = new Date().toISOString();
    tx.updatedAtIso = tx.lastCheckedAtIso;
    if (res.status === 'succeeded' && !tx.settledAtIso) {
      tx.settledAtIso = res.settledAt || tx.lastCheckedAtIso;
    }
    if (res.status === 'failed' && res.message) {
      tx.failureMessage = res.message;
    }
    saveStore(store);
    return tx;
  }

  async function cancelTransfer(params: {
    userId?: string;
    isAdmin?: boolean;
    internalReference: string;
    reason?: string;
  }) {
    const store = loadStore();
    const tx = store.transactions.find((t) => t.internalReference === params.internalReference);
    if (!tx) throw new Error('العملية غير موجودة');
    if (!params.isAdmin && tx.userId !== params.userId) {
      throw new Error('غير مصرح لك بإلغاء هذه العملية');
    }
    const prov = findProviderOrThrow(store, tx.providerCode);
    if (!prov.services.cancellation) {
      throw new Error(`المزود ${prov.nameAr} لا يدعم إلغاء الحوالات أو الخدمة غير مفعلة`);
    }
    if (tx.status === 'succeeded' || tx.status === 'reversed') {
      throw new Error('لا يمكن إلغاء عملية تمت تسويتها نهائياً');
    }
    const adapter = resolveAdapterForProvider(prov, tx.isSandboxSimulation);
    if (adapter?.cancelTransfer && tx.providerReference) {
      const cancelRes = await adapter.cancelTransfer(tx.providerReference, params.reason);
      if (!cancelRes.cancelled) {
        throw new Error(cancelRes.message || 'رفض المزود إلغاء العملية');
      }
    }
    tx.status = 'cancelled';
    tx.providerStatus = 'CANCELLED';
    tx.failureMessage = params.reason || 'Cancelled before settlement';
    tx.updatedAtIso = new Date().toISOString();
    saveStore(store);
    return tx;
  }

  async function refundTransfer(params: {
    actorUid: string;
    actorRole: string;
    internalReference: string;
    reason?: string;
  }) {
    assertMutateRole(params.actorRole);
    const store = loadStore();
    const tx = store.transactions.find((t) => t.internalReference === params.internalReference);
    if (!tx) throw new Error('العملية غير موجودة');
    const prov = findProviderOrThrow(store, tx.providerCode);
    if (!prov.services.refundReversal) {
      throw new Error(`خدمة الاسترجاع/العكس غير مفعلة للمزود ${prov.nameAr}`);
    }
    if (tx.status !== 'succeeded') {
      throw new Error('لا يمكن إصدار استرجاع إلا للعمليات المسوّاة (succeeded)');
    }
    const adapter = resolveAdapterForProvider(prov, tx.isSandboxSimulation);
    if (adapter?.refundTransfer && tx.providerReference) {
      const refundRes = await adapter.refundTransfer(tx.providerReference, undefined, params.reason);
      if (!refundRes.refunded) {
        throw new Error(refundRes.message || 'رفض المزود طلب الاسترجاع');
      }
    }
    tx.status = 'reversed';
    tx.providerStatus = 'REVERSED';
    tx.updatedAtIso = new Date().toISOString();
    appendAudit(store, {
      providerId: prov.providerId,
      providerCode: prov.code,
      actorUid: params.actorUid,
      actorRole: params.actorRole,
      action: 'TRANSFER_REVERSED',
      details: { internalReference: tx.internalReference, reason: params.reason || '' },
    });
    saveStore(store);
    return tx;
  }

  async function processProviderWebhook(params: {
    providerCode: string;
    rawBody: string;
    signatureHeader: string;
    timestampHeader?: string;
    overrideSecret?: string;
  }) {
    const store = loadStore();
    const prov = findProviderOrThrow(store, params.providerCode);
    const payloadHash = crypto.createHash('sha256').update(params.rawBody || '').digest('hex');

    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(params.rawBody || '{}') as Record<string, unknown>;
    } catch {
      const rej: ProviderWebhookEventRecord = {
        eventId: `wh_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        providerId: prov.providerId,
        providerCode: prov.code,
        providerEventId: `invalid_${payloadHash.slice(0, 12)}`,
        signatureValid: false,
        payloadHash,
        processingStatus: 'rejected',
        rejectionReason: 'MALFORMED_JSON',
        receivedAtIso: new Date().toISOString(),
      };
      store.webhookEvents.push(rej);
      saveStore(store);
      return { accepted: false, httpStatus: 400, event: rej };
    }

    const providerEventId = String(parsed.eventId || parsed.id || payloadHash.slice(0, 20));
    const internalReference = parsed.internalReference ? String(parsed.internalReference) : undefined;
    const providerReference = parsed.providerReference ? String(parsed.providerReference) : undefined;
    const reportedStatus = parsed.status ? (String(parsed.status).toLowerCase() as TransferStatus) : undefined;

    const recordRejected = (reason: string, httpStatus: number, signatureValid = false) => {
      const evt: ProviderWebhookEventRecord = {
        eventId: `wh_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        providerId: prov.providerId,
        providerCode: prov.code,
        providerEventId,
        internalReference,
        providerReference,
        signatureValid,
        payloadHash,
        reportedStatus,
        processingStatus: 'rejected',
        rejectionReason: reason,
        receivedAtIso: new Date().toISOString(),
      };
      store.webhookEvents.push(evt);
      saveStore(store);
      return { accepted: false, httpStatus, event: evt };
    };

    if (!prov.services.webhook) {
      return recordRejected('WEBHOOK_SERVICE_DISABLED', 501, false);
    }

    // 1. Replay prevention: enforce timestamp window <= 300s if timestamp supplied or required
    if (params.timestampHeader) {
      const tsNum = Number(params.timestampHeader);
      const nowSec = Math.floor(Date.now() / 1000);
      if (!Number.isFinite(tsNum) || Math.abs(nowSec - tsNum) > 300) {
        return recordRejected('WEBHOOK_REPLAY_EXPIRED_TIMESTAMP', 401, false);
      }
    }

    // 2. Signature verification using timingSafeEqual against Vault WEBHOOK_SECRET / HMAC_SECRET
    const secret =
      params.overrideSecret ||
      secretBackend.readSecret(prov.providerId, 'WEBHOOK_SECRET') ||
      secretBackend.readSecret(prov.providerId, 'HMAC_SECRET') ||
      '';
    if (!secret) {
      return recordRejected('WEBHOOK_SECRET_NOT_CONFIGURED', 501, false);
    }
    const sigInput = params.timestampHeader
      ? `${params.timestampHeader}.${params.rawBody}`
      : params.rawBody;
    const expectedHex = crypto.createHmac('sha256', secret).update(sigInput).digest('hex');
    const cleanSig = (params.signatureHeader || '').replace(/^sha256=/i, '').trim().toLowerCase();
    const expectedBuf = Buffer.from(expectedHex, 'hex');
    const receivedBuf = Buffer.from(cleanSig, 'hex');
    const sigValid =
      Boolean(cleanSig) &&
      receivedBuf.length === expectedBuf.length &&
      crypto.timingSafeEqual(receivedBuf, expectedBuf);

    if (!sigValid) {
      return recordRejected('INVALID_WEBHOOK_SIGNATURE', 401, false);
    }

    // 3. Deduplicate previously processed event IDs
    const dup = store.webhookEvents.find(
      (e) => e.providerCode === prov.code && e.providerEventId === providerEventId && e.processingStatus === 'processed'
    );
    if (dup) {
      return { accepted: true, httpStatus: 200, duplicate: true, event: dup };
    }

    // 4. Link to transaction
    const tx = store.transactions.find(
      (t) =>
        t.providerCode === prov.code &&
        ((internalReference && t.internalReference === internalReference) ||
          (providerReference && t.providerReference === providerReference))
    );
    if (!tx) {
      return recordRejected('UNKNOWN_TRANSACTION_REFERENCE', 404, true);
    }

    // 5. Never blindly trust webhook status: cross-check via provider status adapter if active
    let finalStatus = reportedStatus || tx.status;
    const adapter = resolveAdapterForProvider(prov, tx.isSandboxSimulation);
    if (adapter && prov.services.transactionStatus && tx.providerReference) {
      try {
        const inquired = await adapter.getTransferStatus(tx.providerReference);
        if (reportedStatus && inquired.status !== reportedStatus) {
          tx.status = 'review_required';
          tx.failureCode = 'WEBHOOK_STATUS_CONFLICT';
          tx.failureMessage = `Webhook reported ${reportedStatus} but provider inquiry returned ${inquired.status}`;
          tx.updatedAtIso = new Date().toISOString();
          const conflictEvt: ProviderWebhookEventRecord = {
            eventId: `wh_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
            providerId: prov.providerId,
            providerCode: prov.code,
            providerEventId,
            internalReference: tx.internalReference,
            providerReference: tx.providerReference,
            signatureValid: true,
            payloadHash,
            reportedStatus,
            processingStatus: 'verified',
            rejectionReason: 'CONFLICT_MARKED_FOR_REVIEW',
            receivedAtIso: new Date().toISOString(),
            processedAtIso: new Date().toISOString(),
          };
          store.webhookEvents.push(conflictEvt);
          saveStore(store);
          return { accepted: true, httpStatus: 202, conflict: true, transaction: tx, event: conflictEvt };
        }
        finalStatus = inquired.status;
      } catch {
        // Hold for manual review if cross-check fails
        finalStatus = 'review_required';
      }
    }

    tx.status = finalStatus;
    tx.providerStatus = finalStatus.toUpperCase();
    tx.updatedAtIso = new Date().toISOString();
    if (finalStatus === 'succeeded' && !tx.settledAtIso) {
      tx.settledAtIso = tx.updatedAtIso;
    }

    const processedEvt: ProviderWebhookEventRecord = {
      eventId: `wh_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      providerId: prov.providerId,
      providerCode: prov.code,
      providerEventId,
      internalReference: tx.internalReference,
      providerReference: tx.providerReference,
      signatureValid: true,
      payloadHash,
      reportedStatus: finalStatus,
      processingStatus: 'processed',
      receivedAtIso: new Date().toISOString(),
      processedAtIso: new Date().toISOString(),
    };
    store.webhookEvents.push(processedEvt);
    saveStore(store);
    return { accepted: true, httpStatus: 200, duplicate: false, transaction: tx, event: processedEvt };
  }

  async function runReconciliation(params: {
    actorUid: string;
    actorRole: string;
    providerCode: string;
  }): Promise<ProviderReconciliationRunRecord> {
    assertMutateRole(params.actorRole);
    const store = loadStore();
    const prov = findProviderOrThrow(store, params.providerCode);
    const adapter = resolveAdapterForProvider(prov, prov.sandboxMockAvailable);
    const providerRecords = adapter?.reconcileTransactions
      ? (await adapter.reconcileTransactions(new Date(Date.now() - 86400000).toISOString(), new Date().toISOString())).records
      : [];
    const byRef = new Map(providerRecords.map((r) => [r.providerReference, r]));

    const txRows = store.transactions.filter((t) => t.providerCode === prov.code);
    let matchedCount = 0;
    let mismatchCount = 0;
    const rows = txRows.map((tx) => {
      const pRec = tx.providerReference ? byRef.get(tx.providerReference) : undefined;
      if (!pRec) {
        mismatchCount += 1;
        return {
          internalReference: tx.internalReference,
          providerReference: tx.providerReference || '-',
          ruknStatus: tx.status,
          providerStatus: 'MISSING' as const,
          matched: false,
          note: 'غير موجود في كشف المزود أو لم ينشأ مرجع خارجي بعد',
        };
      }
      const matched = pRec.providerStatus === tx.status;
      if (matched) matchedCount += 1;
      else mismatchCount += 1;
      return {
        internalReference: tx.internalReference,
        providerReference: tx.providerReference,
        ruknStatus: tx.status,
        providerStatus: pRec.providerStatus,
        matched,
        note: matched ? 'مطابق' : `تعارض حالة: الركن=${tx.status} / المزود=${pRec.providerStatus}`,
      };
    });

    const run: ProviderReconciliationRunRecord = {
      reconcileId: `rec_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      providerId: prov.providerId,
      providerCode: prov.code,
      runDate: new Date().toISOString().slice(0, 10),
      checkedCount: rows.length,
      matchedCount,
      mismatchCount,
      rows,
      executedBy: params.actorUid,
      createdAtIso: new Date().toISOString(),
    };
    store.reconciliations.push(run);
    appendAudit(store, {
      providerId: prov.providerId,
      providerCode: prov.code,
      actorUid: params.actorUid,
      actorRole: params.actorRole,
      action: 'RECONCILIATION_EXECUTED',
      details: { checkedCount: run.checkedCount, matchedCount, mismatchCount },
    });
    saveStore(store);
    return run;
  }

  /**
   * Internal Sandbox Test Runner for Admins/QA (e.g. HawlPay Mock Sandbox).
   * Explicitly tagged isSandboxSimulation: true; NEVER posts live money or enables customer visibility.
   */
  async function runInternalSandboxSimulation(params: {
    actorUid: string;
    actorRole: string;
    providerCode: string;
    recipientValue?: string;
    amount?: string;
    currency?: Currency;
  }) {
    assertMutateRole(params.actorRole);
    const store = loadStore();
    const prov = findProviderOrThrow(store, params.providerCode);
    const adapter = resolveAdapterForProvider(prov, true, params.actorUid);
    if (!adapter) {
      throw new Error(`لا يوجد وضع Sandbox محاكى متاح للمزود ${prov.code}`);
    }
    if (prov.environment === 'production' && !adapter.isMockSandbox) {
      throw new Error(
        `المزود ${prov.nameAr} (${prov.code}) متصل بواجهة إنتاجية مباشرة؛ استخدم زر «فحص الاتصال المباشر» بدلاً من إرسال حوالة اختبار مالية.`
      );
    }
    const targetRecipient = (params.recipientValue || '0599123456').trim();
    const cur = params.currency || prov.supportedCurrencies[0] || 'ILS';
    const amt = params.amount || '50.00';

    const health = await adapter.healthCheck();
    const verified = await adapter.resolveBeneficiary({ type: 'mobile', value: targetRecipient });
    if (!verified.verified) {
      throw new Error(verified.reason || 'فشل التحقق من مستفيد الاختبار');
    }
    const quote = await adapter.quoteTransfer({
      beneficiary: { type: 'mobile', value: targetRecipient },
      amount: amt,
      currency: cur,
    });
    const internalReference = `SBX-${Date.now().toString(36).toUpperCase()}`;
    const created = await adapter.createTransfer({
      quoteId: quote.quoteId,
      idempotencyKey: `sbx_idem_${Date.now()}`,
      internalReference,
      amount: amt,
      currency: cur,
    });
    const statusAfter = await adapter.getTransferStatus(created.providerReference);

    const amountMinor = toMinorUnits(amt, cur);
    const feeMinor = toMinorUnits(quote.fee, cur);
    const sbxTx: ProviderTransactionRecord = {
      id: `ptx_sbx_${Date.now()}`,
      userId: params.actorUid,
      providerId: prov.providerId,
      providerCode: prov.code,
      internalReference,
      providerReference: created.providerReference,
      idempotencyKey: `sbx_idem_${Date.now()}`,
      quoteId: quote.quoteId,
      beneficiaryIdentifier: targetRecipient,
      beneficiaryDisplayName: verified.displayName || 'Sandbox Test User',
      amountMinor,
      feeMinor,
      totalDebitMinor: amountMinor + feeMinor,
      currency: cur,
      status: statusAfter.status,
      providerStatus: statusAfter.rawStatus || statusAfter.status.toUpperCase(),
      isSandboxSimulation: true,
      createdAtIso: new Date().toISOString(),
      updatedAtIso: new Date().toISOString(),
      settledAtIso: statusAfter.settledAt,
    };
    store.transactions.push(sbxTx);

    prov.sandboxTestsPassed = true;
    prov.lastHealthCheckAtIso = health.checkedAt;
    prov.lastHealthStatus = health.detail || 'SANDBOX_SIMULATION_OK';
    prov.updatedAtIso = new Date().toISOString();

    appendAudit(store, {
      providerId: prov.providerId,
      providerCode: prov.code,
      actorUid: params.actorUid,
      actorRole: params.actorRole,
      action: 'INTERNAL_SANDBOX_TEST_PASSED',
      details: {
        isSandboxSimulation: true,
        internalReference,
        providerReference: created.providerReference,
        initialStatus: created.status,
        polledStatus: statusAfter.status,
      },
    });
    saveStore(store);

    return {
      isSandboxSimulation: true,
      warningAr: 'اختبار Sandbox داخلي فقط — لم تُسجل أي حركة مالية حقيقية ولم يظهر المزود للعملاء.',
      health,
      verified,
      quote,
      initialTransfer: created,
      polledStatus: statusAfter,
      transaction: sbxTx,
    };
  }

  function listUserTransactions(userId: string) {
    const store = loadStore();
    return store.transactions
      .filter((t) => t.userId === userId && !t.isSandboxSimulation)
      .slice()
      .reverse();
  }

  function listAdminTransactions(providerCode?: string) {
    const store = loadStore();
    return store.transactions
      .filter((t) => !providerCode || t.providerCode === providerCode.toUpperCase())
      .slice(-100)
      .reverse();
  }

  function listWebhookEvents(providerCode?: string) {
    const store = loadStore();
    return store.webhookEvents
      .filter((w) => !providerCode || w.providerCode === providerCode.toUpperCase())
      .slice(-100)
      .reverse();
  }

  function listAuditLogs(providerCode?: string) {
    const store = loadStore();
    return store.auditLogs
      .filter((a) => !providerCode || a.providerCode === providerCode.toUpperCase())
      .slice(-100)
      .reverse();
  }

  function listReconciliations(providerCode?: string) {
    const store = loadStore();
    return store.reconciliations
      .filter((r) => !providerCode || r.providerCode === providerCode.toUpperCase())
      .slice(-50)
      .reverse();
  }

  return {
    listProvidersForAdmin,
    listAvailableProvidersForCustomer,
    createOrUpdateProvider,
    deleteProvider,
    updateProviderServices,
    updateProviderFeesAndLimits,
    storeProviderCredentials,
    updateProviderLifecycle,
    getMersalConnectionConfig,
    ensureMersalProviderRegistered,
    getLeaderSmsConnectionConfig,
    createLeaderSmsAdapter,
    ensureLeaderSmsProviderRegistered,
    healthCheckProvider,
    verifyBeneficiary,
    createQuote,
    executeTransfer,
    inquireTransferStatus,
    cancelTransfer,
    refundTransfer,
    processProviderWebhook,
    runReconciliation,
    runInternalSandboxSimulation,
    listUserTransactions,
    listAdminTransactions,
    listWebhookEvents,
    listAuditLogs,
    listReconciliations,
  };
}

export const defaultExternalProviderHub = createExternalProviderHub();
defaultExternalProviderHub.ensureMersalProviderRegistered();
defaultExternalProviderHub.ensureLeaderSmsProviderRegistered();
