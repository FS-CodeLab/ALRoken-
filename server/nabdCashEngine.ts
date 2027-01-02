import crypto from 'node:crypto';
import fs from 'node:fs';
import { decryptAesGcmJson, encryptAesGcmJson, sanitizePlainText } from './securityEngine.ts';

// -----------------------------------------------------------------------------
// Types
// -----------------------------------------------------------------------------

export type NabdOrderStatus =
  | 'PENDING'
  | 'PROCESSING'
  | 'SUCCESS'
  | 'FAILED'
  | 'CANCELLED'
  | 'REFUNDED'
  | 'REQUIRES_REVIEW';

export type ProviderAuthType = 'API_KEY' | 'BASIC' | 'BEARER' | 'OAUTH2' | 'HMAC' | 'NONE';
export type ProviderStatus = 'ACTIVE' | 'DISABLED' | 'INCOMPLETE' | 'TESTING' | 'FAILED';
export type ProviderTestStatus = 'NOT_TESTED' | 'CONNECTED' | 'FAILED' | 'INCOMPLETE';

export interface NabdProviderCredentials {
  apiUsername?: string;
  apiPassword?: string;
  apiKey?: string;
  apiSecret?: string;
  privateKey?: string;
  accessToken?: string;
  clientId?: string;
  clientSecret?: string;
}

export interface NabdProviderRecord {
  id: string;
  internalName: string;
  code: string;
  serviceType: string;
  baseUrl: string;
  authType: ProviderAuthType;
  httpMethod: 'GET' | 'POST' | 'PUT' | 'PATCH';
  contentFormat: 'JSON' | 'XML' | 'FORM';
  customHeaders: Record<string, string>;
  requestTemplate: string;
  responseMapping: string;
  webhookUrl: string;
  timeoutMs: number;
  retryMax: number;
  mode: 'SANDBOX' | 'PRODUCTION';
  status: ProviderStatus;
  currency: string;
  providerFeeMinor: number;
  profitMarginBps: number;
  priority: number;
  enabledFields: string[];
  credentialsEncrypted: Record<string, string>; // NEVER returned directly to UI
  lastTestStatus: ProviderTestStatus;
  lastTestLatencyMs: number | null;
  lastTestError: string | null;
  lastSuccessfulAt: string | null;
  errorLogs: Array<{ timestamp: string; message: string; httpStatus?: number }>;
  createdAt: string;
  updatedAt: string;
}

export interface NabdCategoryRecord {
  id: string;
  slug: string;
  nameAr: string;
  nameEn: string;
  iconName: string;
  sortOrder: number;
  isVisible: boolean;
}

export interface NabdServicePackageRecord {
  id: string;
  nameAr: string;
  nameEn: string;
  descriptionAr: string;
  billingType: 'FIXED' | 'USAGE_CREDIT' | 'MONTHLY' | 'ANNUAL' | 'DIGITAL_CODE';
  priceMinor: number; // integer cents (100 = $1.00)
  currency: string;
  isActive: boolean;
  resellerRightsVerified: boolean;
}

export interface NabdServiceProviderLink {
  providerId: string;
  externalServiceCode: string;
  isPrimary: boolean;
  priority: number;
  isActive: boolean;
  costMinor: number;
}

export interface NabdServiceRecord {
  id: string;
  categorySlug: string;
  slug: string;
  nameAr: string;
  nameEn: string;
  descriptionAr: string;
  descriptionEn: string;
  logoUrl: string;
  isActive: boolean;
  isVisibleToCitizen: boolean;
  readinessStatus: 'DRAFT' | 'READY' | 'PAUSED' | 'INCOMPLETE';
  minAmountMinor: number;
  maxAmountMinor: number;
  estimatedDeliveryAr: string;
  commissionBps: number;
  sortOrder: number;
  packages: NabdServicePackageRecord[];
  providerLinks: NabdServiceProviderLink[];
  createdAt: string;
  updatedAt: string;
}

export interface NabdLedgerEntry {
  id: string;
  referenceNo: string;
  userId: string;
  txType:
    | 'DEPOSIT'
    | 'WITHDRAWAL'
    | 'SERVICE_RESERVE'
    | 'SERVICE_CAPTURE'
    | 'SERVICE_RELEASE'
    | 'REFUND'
    | 'FEE'
    | 'COMMISSION';
  amountMinor: number;
  currency: string;
  balanceBeforeMinor: number;
  balanceAfterMinor: number;
  status: NabdOrderStatus;
  source: string;
  relatedOrderId?: string;
  idempotencyKey: string;
  descriptionAr: string;
  createdAt: string;
}

export interface NabdOrderRecord {
  id: string;
  referenceNo: string;
  userId: string;
  serviceId: string;
  serviceNameAr: string;
  packageId: string | null;
  packageNameAr: string | null;
  assignedProviderId: string | null; // INTERNAL ONLY — stripped for citizens
  targetIdentifier: string;
  amountMinor: number;
  feeMinor: number;
  totalMinor: number;
  currency: string;
  status: NabdOrderStatus;
  idempotencyKey: string;
  publicMessageAr: string;
  internalNote: string; // INTERNAL ONLY — stripped for citizens
  history: Array<{ previousStatus: NabdOrderStatus | null; newStatus: NabdOrderStatus; noteAr: string; createdAt: string }>;
  createdAt: string;
  updatedAt: string;
}

export interface NabdWalletRecord {
  userId: string;
  currency: string;
  availableMinor: number;
  reservedMinor: number;
  updatedAt: string;
}

export interface NabdMerchantApiKey {
  keyId: string;
  secretHash: string;
  secretEncrypted: string; // AES-256-GCM encrypted server-side secret for HMAC verification — NEVER returned to UI
  maskedKey: string;
  status: 'ACTIVE' | 'REVOKED';
  createdAt: string;
  lastUsedAt: string | null;
}

export interface NabdMerchantAccount {
  id: string;
  businessName: string;
  merchantCode: string;
  ownerEmail: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUSPENDED';
  allowedServices: string[];
  commissionBps: number;
  maxTxMinor: number;
  rateLimitPerMin: number;
  webhookUrl: string;
  apiKeys: NabdMerchantApiKey[];
  totalVolumeMinor: number;
  totalRequests: number;
  createdAt: string;
  updatedAt: string;
}

export interface NabdMerchantPayment {
  id: string;
  merchantId: string;
  referenceNo: string;
  amountMinor: number;
  currency: string;
  status: 'PENDING' | 'PAID' | 'CANCELLED' | 'REFUNDED' | 'FAILED';
  idempotencyKey: string;
  customerRef: string;
  createdAt: string;
  updatedAt: string;
}

export interface NabdSupportTicket {
  id: string;
  ticketNo: string;
  userId: string;
  userEmail: string;
  subject: string;
  message: string;
  status: 'OPEN' | 'IN_PROGRESS' | 'RESOLVED' | 'CLOSED';
  priority: 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT';
  adminReply: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface NabdNotificationRecord {
  id: string;
  userId: string;
  titleAr: string;
  bodyAr: string;
  kind: 'TOPUP' | 'ORDER' | 'REFUND' | 'PAYMENT' | 'OFFER' | 'SYSTEM' | 'ADMIN';
  isRead: boolean;
  createdAt: string;
}

export interface NabdAuditLog {
  id: string;
  actorId: string;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string;
  detail: string;
  createdAt: string;
}

export interface NabdPaymentGatewayRecord {
  id: string;
  code: string;
  nameAr: string;
  purpose: 'WALLET_TOPUP' | 'SERVICE_CHECKOUT' | 'MERCHANT_COLLECTION' | 'PAYOUT';
  currency: string;
  feeBps: number;
  fixedFeeMinor: number;
  isEnabled: boolean;
  readinessStatus: 'READY' | 'SANDBOX' | 'INCOMPLETE' | 'DISABLED';
  noteAr: string;
}

interface PersistedNabdState {
  version: number;
  categories: NabdCategoryRecord[];
  providers: NabdProviderRecord[];
  services: NabdServiceRecord[];
  paymentGateways: NabdPaymentGatewayRecord[];
  wallets: NabdWalletRecord[];
  ledger: NabdLedgerEntry[];
  orders: NabdOrderRecord[];
  merchants: NabdMerchantAccount[];
  merchantPayments: NabdMerchantPayment[];
  tickets: NabdSupportTicket[];
  notifications: NabdNotificationRecord[];
  auditLogs: NabdAuditLog[];
}

const DEFAULT_STATE_PATH = '/tmp/nabd_cash_v1_state.enc';

// SSRF guard for provider URLs (blocks private networks, loopback, metadata IPs)
export function assertSafeProviderUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl.trim());
  if (parsed.protocol !== 'https:') {
    throw new Error('يُسمح فقط بروابط HTTPS الآمنة للموردين.');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host === '169.254.169.254' ||
    host.endsWith('.local') ||
    /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[0-1])\.)/.test(host)
  ) {
    throw new Error('عنوان خادم المورد محظور أمنياً (نطاق داخلي أو محلي).');
  }
  return parsed;
}

function maskHint(val: string): string {
  if (!val) return '';
  if (val.length <= 4) return '****';
  return `••••${val.slice(-4)}`;
}

function defaultCategories(): NabdCategoryRecord[] {
  return [
    { id: 'cat_telecom', slug: 'telecom', nameAr: 'شحن الاتصالات والإنترنت', nameEn: 'Telecom & Internet', iconName: 'Smartphone', sortOrder: 1, isVisible: true },
    { id: 'cat_gaming', slug: 'gaming', nameAr: 'شحن الألعاب', nameEn: 'Gaming Top-Up', iconName: 'Gamepad2', sortOrder: 2, isVisible: true },
    { id: 'cat_gift_cards', slug: 'gift_cards', nameAr: 'بطاقات التطبيقات والمتاجر', nameEn: 'App & Store Cards', iconName: 'Gift', sortOrder: 3, isVisible: true },
    { id: 'cat_subscriptions', slug: 'subscriptions', nameAr: 'الاشتراكات الرقمية', nameEn: 'Digital Subscriptions', iconName: 'Tv', sortOrder: 4, isVisible: true },
    { id: 'cat_ai', slug: 'ai_services', nameAr: 'خدمات الذكاء الاصطناعي', nameEn: 'AI Services', iconName: 'Sparkles', sortOrder: 5, isVisible: true },
    { id: 'cat_usdt', slug: 'crypto_usdt', nameAr: 'العملات الرقمية وUSDT', nameEn: 'Crypto & USDT', iconName: 'Coins', sortOrder: 6, isVisible: true },
  ];
}

function defaultProviders(): NabdProviderRecord[] {
  const now = new Date().toISOString();
  return [
    {
      id: 'prov_jawwal_legacy',
      internalName: 'Jawwal Pay (Legacy)',
      code: 'legacy_jawwal_pay',
      serviceType: 'PAYMENT',
      baseUrl: '',
      authType: 'API_KEY',
      httpMethod: 'POST',
      contentFormat: 'JSON',
      customHeaders: {},
      requestTemplate: '{}',
      responseMapping: '{}',
      webhookUrl: '',
      timeoutMs: 10000,
      retryMax: 0,
      mode: 'SANDBOX',
      status: 'INCOMPLETE',
      currency: 'ILS',
      providerFeeMinor: 0,
      profitMarginBps: 0,
      priority: 999,
      enabledFields: ['baseUrl', 'apiKey'],
      credentialsEncrypted: {},
      lastTestStatus: 'INCOMPLETE',
      lastTestLatencyMs: null,
      lastTestError: 'تكامل غير مكتمل — معطل ومخفي عن واجهة المواطن ولا يقبل طلبات حقيقية.',
      lastSuccessfulAt: null,
      errorLogs: [],
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'prov_palpay_legacy',
      internalName: 'PalPay (Legacy)',
      code: 'legacy_palpay',
      serviceType: 'PAYMENT',
      baseUrl: '',
      authType: 'BEARER',
      httpMethod: 'POST',
      contentFormat: 'JSON',
      customHeaders: {},
      requestTemplate: '{}',
      responseMapping: '{}',
      webhookUrl: '',
      timeoutMs: 10000,
      retryMax: 0,
      mode: 'SANDBOX',
      status: 'INCOMPLETE',
      currency: 'ILS',
      providerFeeMinor: 0,
      profitMarginBps: 0,
      priority: 998,
      enabledFields: ['baseUrl', 'accessToken'],
      credentialsEncrypted: {},
      lastTestStatus: 'INCOMPLETE',
      lastTestLatencyMs: null,
      lastTestError: 'تكامل غير مكتمل — معطل ومخفي عن واجهة المواطن ولا يقبل طلبات حقيقية.',
      lastSuccessfulAt: null,
      errorLogs: [],
      createdAt: now,
      updatedAt: now,
    },
  ];
}

function defaultPaymentGateways(): NabdPaymentGatewayRecord[] {
  return [
    {
      id: 'pg_usdt_trc20',
      code: 'usdt_trc20',
      nameAr: 'USDT (TRON TRC20)',
      purpose: 'WALLET_TOPUP',
      currency: 'USDT',
      feeBps: 0,
      fixedFeeMinor: 0,
      isEnabled: true,
      readinessStatus: 'SANDBOX',
      noteAr: 'يعمل عبر شبكة الاختبار ومراقبة العناوين، والسحب الإنتاجي معطّل حتى اكتمال بوابات الأمان.',
    },
    {
      id: 'pg_jawwal_pay',
      code: 'jawwal_pay',
      nameAr: 'Jawwal Pay (غير مكتمل)',
      purpose: 'WALLET_TOPUP',
      currency: 'ILS',
      feeBps: 0,
      fixedFeeMinor: 0,
      isEnabled: false,
      readinessStatus: 'INCOMPLETE',
      noteAr: 'تم تعطيله وإزالته من واجهة المواطن لعدم اكتمال التكامل الرسمي.',
    },
    {
      id: 'pg_palpay',
      code: 'palpay',
      nameAr: 'PalPay (غير مكتمل)',
      purpose: 'WALLET_TOPUP',
      currency: 'ILS',
      feeBps: 0,
      fixedFeeMinor: 0,
      isEnabled: false,
      readinessStatus: 'INCOMPLETE',
      noteAr: 'تم تعطيله وإزالته من واجهة المواطن لعدم اكتمال التكامل الرسمي.',
    },
  ];
}

// Honest catalog seed: services start INCOMPLETE/DRAFT (not purchasable) until admin links a verified provider!
function defaultServices(): NabdServiceRecord[] {
  const now = new Date().toISOString();
  const base = (
    id: string,
    categorySlug: string,
    slug: string,
    nameAr: string,
    nameEn: string,
    descriptionAr: string,
    packages: Array<{ id: string; nameAr: string; priceMinor: number; billingType?: NabdServicePackageRecord['billingType'] }>
  ): NabdServiceRecord => ({
    id,
    categorySlug,
    slug,
    nameAr,
    nameEn,
    descriptionAr,
    descriptionEn: nameEn,
    logoUrl: '',
    isActive: false,
    isVisibleToCitizen: true,
    readinessStatus: 'INCOMPLETE',
    minAmountMinor: 100,
    maxAmountMinor: 50000,
    estimatedDeliveryAr: 'فوري بعد ربط المورد',
    commissionBps: 250,
    sortOrder: 10,
    packages: packages.map((p) => ({
      id: p.id,
      nameAr: p.nameAr,
      nameEn: p.nameAr,
      descriptionAr: '',
      billingType: p.billingType ?? 'FIXED',
      priceMinor: p.priceMinor,
      currency: 'USD',
      isActive: false,
      resellerRightsVerified: false,
    })),
    providerLinks: [],
    createdAt: now,
    updatedAt: now,
  });

  return [
    base('svc_mobile_topup', 'telecom', 'mobile-topup', 'شحن جوال وباقات إنترنت', 'Mobile & Internet Top-Up', 'شحن رصيد فوري وباقات اتصال وإنترنت.', [
      { id: 'pkg_mob_5', nameAr: 'شحن رصيد 5 USD', priceMinor: 500 },
      { id: 'pkg_mob_10', nameAr: 'شحن رصيد 10 USD', priceMinor: 1000 },
    ]),
    base('svc_pubg', 'gaming', 'pubg-mobile', 'PUBG Mobile', 'PUBG Mobile', 'شحن شدات PUBG مباشرة إلى معرف اللاعب.', [
      { id: 'pkg_pubg_60', nameAr: '60 UC', priceMinor: 100 },
      { id: 'pkg_pubg_325', nameAr: '325 UC', priceMinor: 500 },
    ]),
    base('svc_freefire', 'gaming', 'free-fire', 'Free Fire', 'Free Fire', 'شحن جواهر Free Fire بشكل فوري.', [
      { id: 'pkg_ff_100', nameAr: '100 Diamonds', priceMinor: 120 },
    ]),
    base('svc_mlbb', 'gaming', 'mobile-legends', 'Mobile Legends', 'Mobile Legends', 'شحن ألماس Mobile Legends.', [
      { id: 'pkg_mlbb_86', nameAr: '86 Diamonds', priceMinor: 180 },
    ]),
    base('svc_roblox', 'gaming', 'roblox', 'Roblox', 'Roblox', 'بطاقات Robux الرقمية.', [
      { id: 'pkg_rbx_10', nameAr: 'بطاقة 10 USD', priceMinor: 1000 },
    ]),
    base('svc_psn', 'gaming', 'playstation', 'PlayStation', 'PlayStation', 'بطاقات متجر بلايستيشن.', [
      { id: 'pkg_psn_20', nameAr: 'PSN 20 USD', priceMinor: 2000 },
    ]),
    base('svc_xbox', 'gaming', 'xbox', 'Xbox', 'Xbox', 'بطاقات متجر Xbox الرقمية.', [
      { id: 'pkg_xbox_15', nameAr: 'Xbox 15 USD', priceMinor: 1500 },
    ]),
    base('svc_steam', 'gaming', 'steam', 'Steam Gift Cards', 'Steam', 'بطاقات شحن Steam.', [
      { id: 'pkg_steam_10', nameAr: 'Steam 10 USD', priceMinor: 1000 },
    ]),
    base('svc_gplay', 'gift_cards', 'google-play', 'Google Play', 'Google Play', 'بطاقات متجر Google Play.', [
      { id: 'pkg_gp_10', nameAr: 'Google Play 10 USD', priceMinor: 1000 },
    ]),
    base('svc_apple', 'gift_cards', 'apple-gift-card', 'Apple / iTunes Gift Card', 'Apple Gift Card', 'بطاقات Apple وiTunes الرقمية.', [
      { id: 'pkg_apple_15', nameAr: 'Apple 15 USD', priceMinor: 1500 },
    ]),
    base('svc_netflix', 'subscriptions', 'netflix', 'Netflix', 'Netflix', 'بطاقات اشتراك Netflix الشهرية.', [
      { id: 'pkg_nf_m', nameAr: 'اشتراك شهري', priceMinor: 1500, billingType: 'MONTHLY' },
    ]),
    base('svc_spotify', 'subscriptions', 'spotify', 'Spotify', 'Spotify', 'بطاقات اشتراك Spotify Premium.', [
      { id: 'pkg_sp_m', nameAr: 'اشتراك شهري', priceMinor: 1000, billingType: 'MONTHLY' },
    ]),
    base('svc_youtube', 'subscriptions', 'youtube-premium', 'YouTube Premium', 'YouTube Premium', 'اشتراك YouTube بدون إعلانات.', [
      { id: 'pkg_yt_m', nameAr: 'اشتراك شهري', priceMinor: 1200, billingType: 'MONTHLY' },
    ]),
    base('svc_ai_chatgpt', 'ai_services', 'chatgpt-plans', 'ChatGPT', 'ChatGPT', 'باقات وأرصدة استخدام (تُفعّل عند ربط مورد مرخص فقط).', [
      { id: 'pkg_cgpt_m', nameAr: 'باقة شهرية', priceMinor: 2000, billingType: 'MONTHLY' },
    ]),
    base('svc_ai_claude', 'ai_services', 'claude-plans', 'Claude', 'Claude', 'باقات وأرصدة استخدام (تُفعّل عند ربط مورد مرخص فقط).', [
      { id: 'pkg_claude_m', nameAr: 'باقة شهرية', priceMinor: 2000, billingType: 'MONTHLY' },
    ]),
    base('svc_ai_gemini', 'ai_services', 'gemini-plans', 'Gemini', 'Gemini', 'باقات وأرصدة استخدام (تُفعّل عند ربط مورد مرخص فقط).', [
      { id: 'pkg_gem_m', nameAr: 'باقة شهرية', priceMinor: 2000, billingType: 'MONTHLY' },
    ]),
    base('svc_ai_creative', 'ai_services', 'ai-media-tools', 'أدوات توليد الصور والفيديو والصوت والبرمجة', 'AI Creative & Coding Tools', 'أرصدة استخدام لأدوات الإنتاجية الإبداعية والبرمجة الذكية.', [
      { id: 'pkg_ai_cr', nameAr: 'رصيد استخدام', priceMinor: 1000, billingType: 'USAGE_CREDIT' },
    ]),
  ];
}

function createInitialState(): PersistedNabdState {
  return {
    version: 1,
    categories: defaultCategories(),
    providers: defaultProviders(),
    services: defaultServices(),
    paymentGateways: defaultPaymentGateways(),
    wallets: [],
    ledger: [],
    orders: [],
    merchants: [],
    merchantPayments: [],
    tickets: [],
    notifications: [],
    auditLogs: [],
  };
}

export class NabdCashEngine {
  private readonly statePath: string;
  private readonly memoryOnly: boolean;
  private state: PersistedNabdState;

  constructor(options?: { statePath?: string }) {
    this.statePath = options?.statePath ?? DEFAULT_STATE_PATH;
    this.memoryOnly = this.statePath === ':memory:';
    this.state = this.load();
  }

  private load(): PersistedNabdState {
    if (this.memoryOnly) return createInitialState();
    try {
      if (!fs.existsSync(this.statePath)) return createInitialState();
      const raw = fs.readFileSync(this.statePath, 'utf8').trim();
      if (!raw) return createInitialState();
      const parsed = decryptAesGcmJson<PersistedNabdState>(raw);
      if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.providers)) {
        return createInitialState();
      }
      return { ...createInitialState(), ...parsed };
    } catch {
      return createInitialState();
    }
  }

  private persist(): void {
    if (this.memoryOnly) return;
    try {
      const sealed = encryptAesGcmJson(this.state);
      const tmp = `${this.statePath}.tmp`;
      fs.writeFileSync(tmp, sealed, { mode: 0o600 });
      fs.renameSync(tmp, this.statePath);
    } catch {
      // Keep memory consistent
    }
  }

  private audit(actorId: string, actorRole: string, action: string, entityType: string, entityId: string, detail: string) {
    this.state.auditLogs.unshift({
      id: crypto.randomUUID(),
      actorId,
      actorRole,
      action,
      entityType,
      entityId,
      detail,
      createdAt: new Date().toISOString(),
    });
    if (this.state.auditLogs.length > 500) this.state.auditLogs.length = 500;
    this.persist();
  }

  private pushNotification(
    userId: string,
    titleAr: string,
    bodyAr: string,
    kind: NabdNotificationRecord['kind']
  ) {
    this.state.notifications.unshift({
      id: crypto.randomUUID(),
      userId,
      titleAr,
      bodyAr,
      kind,
      isRead: false,
      createdAt: new Date().toISOString(),
    });
    if (this.state.notifications.length > 1000) this.state.notifications.length = 1000;
  }

  // ---------------------------------------------------------------------------
  // 1. Dynamic Provider Management (ADMIN / BACKEND ONLY)
  // ---------------------------------------------------------------------------

  private sanitizeProviderForAdmin(p: NabdProviderRecord) {
    const credentialStatus: Record<string, { configured: boolean; maskedHint: string }> = {};
    for (const [k, enc] of Object.entries(p.credentialsEncrypted || {})) {
      if (enc) {
        try {
          const dec = decryptAesGcmJson<{ value: string }>(enc);
          credentialStatus[k] = { configured: true, maskedHint: maskHint(dec.value) };
        } catch {
          credentialStatus[k] = { configured: true, maskedHint: '••••' };
        }
      }
    }
    const { credentialsEncrypted: _hidden, ...rest } = p;
    void _hidden;
    return { ...rest, credentialStatus };
  }

  listProvidersForAdmin() {
    return this.state.providers.map((p) => this.sanitizeProviderForAdmin(p));
  }

  upsertProvider(
    input: {
      id?: string;
      internalName: string;
      code: string;
      serviceType: string;
      baseUrl?: string;
      authType?: ProviderAuthType;
      httpMethod?: 'GET' | 'POST' | 'PUT' | 'PATCH';
      contentFormat?: 'JSON' | 'XML' | 'FORM';
      customHeaders?: Record<string, string>;
      requestTemplate?: string;
      responseMapping?: string;
      webhookUrl?: string;
      timeoutMs?: number;
      retryMax?: number;
      mode?: 'SANDBOX' | 'PRODUCTION';
      status?: ProviderStatus;
      currency?: string;
      providerFeeMinor?: number;
      profitMarginBps?: number;
      priority?: number;
      enabledFields?: string[];
      credentials?: NabdProviderCredentials;
    },
    actorId: string,
    actorRole: string
  ) {
    const code = sanitizePlainText(input.code, 60).toLowerCase().replace(/[^a-z0-9_-]/g, '_');
    const internalName = sanitizePlainText(input.internalName, 120);
    if (!code || !internalName) throw new Error('اسم المورد ورمز المورد مطلوبان');

    const baseUrl = String(input.baseUrl || '').trim();
    if (baseUrl) assertSafeProviderUrl(baseUrl);

    const now = new Date().toISOString();
    const existing = input.id
      ? this.state.providers.find((p) => p.id === input.id)
      : this.state.providers.find((p) => p.code === code);

    const encCreds: Record<string, string> = existing ? { ...existing.credentialsEncrypted } : {};
    if (input.credentials && typeof input.credentials === 'object') {
      for (const [k, v] of Object.entries(input.credentials)) {
        if (typeof v === 'string' && v.trim()) {
          encCreds[k] = encryptAesGcmJson({ value: v.trim() });
        }
      }
    }

    // Saving a provider NEVER automatically marks it CONNECTED/ACTIVE without passing a live test!
    if (existing) {
      existing.internalName = internalName;
      existing.serviceType = sanitizePlainText(input.serviceType || existing.serviceType, 60);
      existing.baseUrl = baseUrl;
      existing.authType = input.authType || existing.authType;
      existing.httpMethod = input.httpMethod || existing.httpMethod;
      existing.contentFormat = input.contentFormat || existing.contentFormat;
      existing.customHeaders = input.customHeaders || existing.customHeaders;
      existing.requestTemplate = String(input.requestTemplate ?? existing.requestTemplate);
      existing.responseMapping = String(input.responseMapping ?? existing.responseMapping);
      existing.webhookUrl = String(input.webhookUrl ?? existing.webhookUrl).trim();
      existing.timeoutMs = Math.min(60000, Math.max(1000, Number(input.timeoutMs ?? existing.timeoutMs)));
      existing.retryMax = Math.min(5, Math.max(0, Number(input.retryMax ?? existing.retryMax)));
      existing.mode = input.mode || existing.mode;
      existing.currency = sanitizePlainText(input.currency || existing.currency, 10).toUpperCase();
      existing.providerFeeMinor = Math.max(0, Number(input.providerFeeMinor ?? existing.providerFeeMinor));
      existing.profitMarginBps = Math.max(0, Math.min(5000, Number(input.profitMarginBps ?? existing.profitMarginBps)));
      existing.priority = Math.max(1, Number(input.priority ?? existing.priority));
      existing.enabledFields = Array.isArray(input.enabledFields) ? input.enabledFields : existing.enabledFields;
      existing.credentialsEncrypted = encCreds;
      if (input.status === 'DISABLED' || input.status === 'INCOMPLETE') {
        existing.status = input.status;
      } else if (existing.lastTestStatus !== 'CONNECTED') {
        existing.status = baseUrl ? 'TESTING' : 'INCOMPLETE';
      }
      existing.updatedAt = now;
      this.audit(actorId, actorRole, 'PROVIDER_UPDATED', 'provider', existing.id, `Updated provider ${existing.code}`);
      return this.sanitizeProviderForAdmin(existing);
    }

    const created: NabdProviderRecord = {
      id: `prov_${crypto.randomBytes(6).toString('hex')}`,
      internalName,
      code,
      serviceType: sanitizePlainText(input.serviceType || 'DIGITAL_TOPUP', 60),
      baseUrl,
      authType: input.authType || 'API_KEY',
      httpMethod: input.httpMethod || 'POST',
      contentFormat: input.contentFormat || 'JSON',
      customHeaders: input.customHeaders || {},
      requestTemplate: String(input.requestTemplate || '{}'),
      responseMapping: String(input.responseMapping || '{}'),
      webhookUrl: String(input.webhookUrl || '').trim(),
      timeoutMs: Math.min(60000, Math.max(1000, Number(input.timeoutMs ?? 10000))),
      retryMax: Math.min(5, Math.max(0, Number(input.retryMax ?? 2))),
      mode: input.mode || 'SANDBOX',
      status: baseUrl ? 'TESTING' : 'INCOMPLETE',
      currency: sanitizePlainText(input.currency || 'USD', 10).toUpperCase(),
      providerFeeMinor: Math.max(0, Number(input.providerFeeMinor ?? 0)),
      profitMarginBps: Math.max(0, Math.min(5000, Number(input.profitMarginBps ?? 0))),
      priority: Math.max(1, Number(input.priority ?? 100)),
      enabledFields: Array.isArray(input.enabledFields) ? input.enabledFields : ['baseUrl', 'apiKey'],
      credentialsEncrypted: encCreds,
      lastTestStatus: 'NOT_TESTED',
      lastTestLatencyMs: null,
      lastTestError: null,
      lastSuccessfulAt: null,
      errorLogs: [],
      createdAt: now,
      updatedAt: now,
    };
    this.state.providers.push(created);
    this.audit(actorId, actorRole, 'PROVIDER_CREATED', 'provider', created.id, `Created provider ${created.code}`);
    return this.sanitizeProviderForAdmin(created);
  }

  toggleProviderStatus(providerId: string, status: ProviderStatus, actorId: string, actorRole: string) {
    const p = this.state.providers.find((x) => x.id === providerId);
    if (!p) throw new Error('المورد غير موجود');
    if (status === 'ACTIVE' && p.lastTestStatus !== 'CONNECTED') {
      throw new Error('لا يمكن تفعيل المورد قبل نجاح اختبار الاتصال الفعلي.');
    }
    p.status = status;
    p.updatedAt = new Date().toISOString();
    this.audit(actorId, actorRole, 'PROVIDER_STATUS_CHANGED', 'provider', p.id, `status=${status}`);
    return this.sanitizeProviderForAdmin(p);
  }

  async testProviderConnection(
    providerId: string,
    actorId: string,
    actorRole: string,
    fetchImpl: typeof fetch = fetch
  ) {
    const p = this.state.providers.find((x) => x.id === providerId);
    if (!p) throw new Error('المورد غير موجود');

    const now = new Date().toISOString();
    if (!p.baseUrl) {
      p.lastTestStatus = 'INCOMPLETE';
      p.status = 'INCOMPLETE';
      p.lastTestError = 'لم يتم إعداد Base URL لهذا المورد بعد.';
      p.updatedAt = now;
      this.audit(actorId, actorRole, 'PROVIDER_TEST_INCOMPLETE', 'provider', p.id, p.lastTestError);
      return {
        ok: false,
        status: p.lastTestStatus,
        latencyMs: 0,
        error: p.lastTestError,
        provider: this.sanitizeProviderForAdmin(p),
      };
    }

    let safeUrl: URL;
    try {
      safeUrl = assertSafeProviderUrl(p.baseUrl);
    } catch (err) {
      p.lastTestStatus = 'FAILED';
      p.status = 'FAILED';
      p.lastTestError = err instanceof Error ? err.message : 'عنوان المورد غير آمن';
      p.errorLogs.unshift({ timestamp: now, message: p.lastTestError });
      p.updatedAt = now;
      this.audit(actorId, actorRole, 'PROVIDER_TEST_BLOCKED_URL', 'provider', p.id, p.lastTestError);
      return { ok: false, status: 'FAILED', latencyMs: 0, error: p.lastTestError, provider: this.sanitizeProviderForAdmin(p) };
    }

    const headers: Record<string, string> = { Accept: 'application/json', ...p.customHeaders };
    const getCred = (k: string): string => {
      const enc = p.credentialsEncrypted[k];
      if (!enc) return '';
      try {
        return decryptAesGcmJson<{ value: string }>(enc).value;
      } catch {
        return '';
      }
    };
    if (p.authType === 'API_KEY' && getCred('apiKey')) headers['X-API-Key'] = getCred('apiKey');
    if (p.authType === 'BEARER' && getCred('accessToken')) headers['Authorization'] = `Bearer ${getCred('accessToken')}`;
    if (p.authType === 'BASIC' && getCred('apiUsername')) {
      headers['Authorization'] = `Basic ${Buffer.from(`${getCred('apiUsername')}:${getCred('apiPassword')}`).toString('base64')}`;
    }

    const start = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.min(p.timeoutMs, 10000));
    try {
      const res = await fetchImpl(safeUrl.toString(), { method: 'GET', headers, signal: controller.signal });
      const latencyMs = Date.now() - start;
      p.lastTestLatencyMs = latencyMs;
      if (!res.ok) {
        p.lastTestStatus = 'FAILED';
        p.lastTestError = `استجاب المورد برمز HTTP ${res.status}`;
        p.errorLogs.unshift({ timestamp: now, message: p.lastTestError, httpStatus: res.status });
        p.updatedAt = now;
        this.audit(actorId, actorRole, 'PROVIDER_TEST_FAILED', 'provider', p.id, p.lastTestError);
        return { ok: false, status: 'FAILED', httpStatus: res.status, latencyMs, error: p.lastTestError, provider: this.sanitizeProviderForAdmin(p) };
      }

      p.lastTestStatus = 'CONNECTED';
      p.lastTestError = null;
      p.lastSuccessfulAt = now;
      if (p.status === 'TESTING' || p.status === 'FAILED') p.status = 'ACTIVE';
      p.updatedAt = now;
      this.audit(actorId, actorRole, 'PROVIDER_TEST_CONNECTED', 'provider', p.id, `HTTP ${res.status} in ${latencyMs}ms`);
      return { ok: true, status: 'CONNECTED', httpStatus: res.status, latencyMs, provider: this.sanitizeProviderForAdmin(p) };
    } catch (err) {
      const latencyMs = Date.now() - start;
      p.lastTestLatencyMs = latencyMs;
      p.lastTestStatus = 'FAILED';
      p.lastTestError = err instanceof Error ? err.message : 'تعذر الوصول إلى خادم المورد';
      p.errorLogs.unshift({ timestamp: now, message: p.lastTestError });
      if (p.errorLogs.length > 30) p.errorLogs.length = 30;
      p.updatedAt = now;
      this.audit(actorId, actorRole, 'PROVIDER_TEST_ERROR', 'provider', p.id, p.lastTestError);
      return { ok: false, status: 'FAILED', latencyMs, error: p.lastTestError, provider: this.sanitizeProviderForAdmin(p) };
    } finally {
      clearTimeout(timer);
    }
  }

  // ---------------------------------------------------------------------------
  // 2. Services & Catalog (STRICT CITIZEN SANITIZATION — zero provider leakage!)
  // ---------------------------------------------------------------------------

  listCategories() {
    return this.state.categories.slice().sort((a, b) => a.sortOrder - b.sortOrder);
  }

  listServicesForAdmin() {
    return this.state.services.slice().sort((a, b) => a.sortOrder - b.sortOrder);
  }

  /**
   * Public/Citizen catalog — NEVER includes providerId, providerName, baseUrl, cost, headers, or credentials!
   */
  getCitizenCatalog() {
    return {
      brand: 'NABD CASH – نبض كاش',
      slogan: 'نبض كاش... عالمك المالي والخدمات الرقمية بين يديك.',
      categories: this.state.categories.filter((c) => c.isVisible).sort((a, b) => a.sortOrder - b.sortOrder),
      services: this.state.services
        .filter((s) => s.isVisibleToCitizen)
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map((s) => {
          const hasActiveVerifiedProvider = s.providerLinks.some((lnk) => {
            if (!lnk.isActive) return false;
            const prov = this.state.providers.find((p) => p.id === lnk.providerId);
            return Boolean(prov && prov.status === 'ACTIVE' && prov.lastTestStatus === 'CONNECTED');
          });
          const purchasable = s.isActive && s.readinessStatus === 'READY' && hasActiveVerifiedProvider;
          return {
            id: s.id,
            categorySlug: s.categorySlug,
            slug: s.slug,
            nameAr: s.nameAr,
            nameEn: s.nameEn,
            descriptionAr: s.descriptionAr,
            descriptionEn: s.descriptionEn,
            logoUrl: s.logoUrl,
            estimatedDeliveryAr: s.estimatedDeliveryAr,
            purchasable,
            availabilityLabelAr: purchasable ? 'متاح للشراء الفوري' : 'قريباً — قيد التجهيز',
            minAmountMinor: s.minAmountMinor,
            maxAmountMinor: s.maxAmountMinor,
            packages: s.packages
              .filter((pk) => purchasable ? pk.isActive : true)
              .map((pk) => ({
                id: pk.id,
                nameAr: pk.nameAr,
                nameEn: pk.nameEn,
                descriptionAr: pk.descriptionAr,
                billingType: pk.billingType,
                priceMinor: pk.priceMinor,
                currency: pk.currency,
                purchasable: purchasable && pk.isActive,
              })),
          };
        }),
    };
  }

  upsertService(
    input: Partial<NabdServiceRecord> & { nameAr: string; categorySlug: string },
    actorId: string,
    actorRole: string
  ) {
    const now = new Date().toISOString();
    const existing = input.id ? this.state.services.find((s) => s.id === input.id) : undefined;
    if (existing) {
      existing.nameAr = sanitizePlainText(input.nameAr, 120);
      existing.nameEn = sanitizePlainText(input.nameEn || existing.nameEn, 120);
      existing.descriptionAr = sanitizePlainText(input.descriptionAr ?? existing.descriptionAr, 360);
      existing.categorySlug = sanitizePlainText(input.categorySlug, 60);
      existing.logoUrl = sanitizePlainText(input.logoUrl ?? existing.logoUrl, 300);
      existing.isActive = Boolean(input.isActive ?? existing.isActive);
      existing.isVisibleToCitizen = Boolean(input.isVisibleToCitizen ?? existing.isVisibleToCitizen);
      existing.commissionBps = Math.max(0, Math.min(5000, Number(input.commissionBps ?? existing.commissionBps)));
      existing.estimatedDeliveryAr = sanitizePlainText(input.estimatedDeliveryAr ?? existing.estimatedDeliveryAr, 120);
      existing.minAmountMinor = Math.max(1, Number(input.minAmountMinor ?? existing.minAmountMinor));
      existing.maxAmountMinor = Math.max(existing.minAmountMinor, Number(input.maxAmountMinor ?? existing.maxAmountMinor));
      if (Array.isArray(input.packages)) existing.packages = input.packages;
      if (Array.isArray(input.providerLinks)) existing.providerLinks = input.providerLinks;
      const hasReadyProv = existing.providerLinks.some((l) => {
        const p = this.state.providers.find((x) => x.id === l.providerId);
        return l.isActive && p?.status === 'ACTIVE' && p.lastTestStatus === 'CONNECTED';
      });
      existing.readinessStatus = existing.isActive && hasReadyProv ? 'READY' : input.readinessStatus || 'INCOMPLETE';
      existing.updatedAt = now;
      this.audit(actorId, actorRole, 'SERVICE_UPDATED', 'service', existing.id, existing.nameAr);
      return existing;
    }

    const slug = sanitizePlainText(input.slug || input.nameEn || input.nameAr, 60)
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-') || `svc-${crypto.randomBytes(3).toString('hex')}`;
    const created: NabdServiceRecord = {
      id: `svc_${crypto.randomBytes(5).toString('hex')}`,
      categorySlug: sanitizePlainText(input.categorySlug, 60),
      slug,
      nameAr: sanitizePlainText(input.nameAr, 120),
      nameEn: sanitizePlainText(input.nameEn || input.nameAr, 120),
      descriptionAr: sanitizePlainText(input.descriptionAr || '', 360),
      descriptionEn: sanitizePlainText(input.descriptionEn || '', 360),
      logoUrl: sanitizePlainText(input.logoUrl || '', 300),
      isActive: false,
      isVisibleToCitizen: Boolean(input.isVisibleToCitizen ?? true),
      readinessStatus: 'DRAFT',
      minAmountMinor: Math.max(1, Number(input.minAmountMinor ?? 100)),
      maxAmountMinor: Math.max(100, Number(input.maxAmountMinor ?? 100000)),
      estimatedDeliveryAr: sanitizePlainText(input.estimatedDeliveryAr || 'فوري بعد التفعيل', 120),
      commissionBps: Math.max(0, Math.min(5000, Number(input.commissionBps ?? 200))),
      sortOrder: Number(input.sortOrder ?? this.state.services.length + 1),
      packages: Array.isArray(input.packages) ? input.packages : [],
      providerLinks: Array.isArray(input.providerLinks) ? input.providerLinks : [],
      createdAt: now,
      updatedAt: now,
    };
    this.state.services.push(created);
    this.audit(actorId, actorRole, 'SERVICE_CREATED', 'service', created.id, created.nameAr);
    return created;
  }

  deleteUnusedService(serviceId: string, actorId: string, actorRole: string) {
    const idx = this.state.services.findIndex((s) => s.id === serviceId);
    if (idx === -1) throw new Error('الخدمة غير موجودة');
    const used = this.state.orders.some((o) => o.serviceId === serviceId);
    if (used) throw new Error('لا يمكن حذف خدمة مرتبطة بطلبات مالية سابقة — عطّلها بدلاً من ذلك.');
    const [removed] = this.state.services.splice(idx, 1);
    this.audit(actorId, actorRole, 'SERVICE_DELETED', 'service', removed.id, removed.nameAr);
    return { deletedId: removed.id };
  }

  // ---------------------------------------------------------------------------
  // 3. Atomic Wallet, Immutable Ledger & Order Lifecycle
  // ---------------------------------------------------------------------------

  getOrCreateWallet(userId: string, currency = 'USD'): NabdWalletRecord {
    let w = this.state.wallets.find((x) => x.userId === userId && x.currency === currency);
    if (!w) {
      w = { userId, currency, availableMinor: 0, reservedMinor: 0, updatedAt: new Date().toISOString() };
      this.state.wallets.push(w);
      this.persist();
    }
    return { ...w };
  }

  /**
   * Internal server-only credit helper (admin/verified deposit settlement/unit tests).
   * Citizens can NEVER invoke this directly!
   */
  creditWalletAtomic(params: {
    userId: string;
    amountMinor: number;
    currency?: string;
    source: string;
    idempotencyKey: string;
    descriptionAr: string;
    actorId: string;
    actorRole: string;
  }) {
    const currency = params.currency || 'USD';
    if (!Number.isInteger(params.amountMinor) || params.amountMinor <= 0) {
      throw new Error('يجب أن يكون المبلغ عدداً صحيحاً موجباً');
    }
    if (this.state.ledger.some((l) => l.idempotencyKey === params.idempotencyKey)) {
      throw new Error('عملية مكررة (Idempotency Key مستخدم مسبقاً)');
    }
    this.getOrCreateWallet(params.userId, currency);
    const w = this.state.wallets.find((x) => x.userId === params.userId && x.currency === currency)!;
    const before = w.availableMinor;
    w.availableMinor += params.amountMinor;
    w.updatedAt = new Date().toISOString();

    const entry: NabdLedgerEntry = {
      id: crypto.randomUUID(),
      referenceNo: `LDG-${Date.now().toString(36).toUpperCase()}`,
      userId: params.userId,
      txType: 'DEPOSIT',
      amountMinor: params.amountMinor,
      currency,
      balanceBeforeMinor: before,
      balanceAfterMinor: w.availableMinor,
      status: 'SUCCESS',
      source: params.source,
      idempotencyKey: params.idempotencyKey,
      descriptionAr: params.descriptionAr,
      createdAt: new Date().toISOString(),
    };
    this.state.ledger.unshift(entry);
    this.pushNotification(params.userId, 'تم إضافة رصيد', params.descriptionAr, 'TOPUP');
    this.audit(params.actorId, params.actorRole, 'WALLET_CREDITED', 'wallet', params.userId, `${params.amountMinor} ${currency}`);
    return { wallet: { ...w }, ledgerEntry: entry };
  }

  private sanitizeOrderForCitizen(o: NabdOrderRecord) {
    return {
      id: o.id,
      referenceNo: o.referenceNo,
      serviceId: o.serviceId,
      serviceNameAr: o.serviceNameAr,
      packageId: o.packageId,
      packageNameAr: o.packageNameAr,
      targetIdentifier: o.targetIdentifier,
      amountMinor: o.amountMinor,
      feeMinor: o.feeMinor,
      totalMinor: o.totalMinor,
      currency: o.currency,
      status: o.status,
      publicMessageAr: o.publicMessageAr,
      history: o.history.map((h) => ({ status: h.newStatus, noteAr: h.noteAr, createdAt: h.createdAt })),
      createdAt: o.createdAt,
      updatedAt: o.updatedAt,
    };
  }

  async createAndExecuteOrder(
    params: {
      userId: string;
      serviceId: string;
      packageId?: string;
      targetIdentifier: string;
      idempotencyKey: string;
    },
    providerExecutor?: (provider: NabdProviderRecord, order: NabdOrderRecord) => Promise<{ ok: boolean; note?: string }>
  ) {
    if (!params.idempotencyKey?.trim()) throw new Error('مفتاح منع التكرار Idempotency-Key مطلوب');
    const dup = this.state.orders.find((o) => o.idempotencyKey === params.idempotencyKey);
    if (dup) {
      return { duplicate: true, order: this.sanitizeOrderForCitizen(dup) };
    }

    const svc = this.state.services.find((s) => s.id === params.serviceId);
    if (!svc || !svc.isActive || !svc.isVisibleToCitizen || svc.readinessStatus !== 'READY') {
      throw new Error('الخدمة غير متاحة للشراء حالياً عبر نبض كاش.');
    }

    const primaryLink = svc.providerLinks
      .filter((l) => l.isActive)
      .sort((a, b) => (a.isPrimary ? -1 : b.isPrimary ? 1 : a.priority - b.priority))
      .find((l) => {
        const p = this.state.providers.find((x) => x.id === l.providerId);
        return Boolean(p && p.status === 'ACTIVE' && p.lastTestStatus === 'CONNECTED');
      });

    if (!primaryLink) {
      throw new Error('الخدمة قيد التهيئة حالياً عبر نبض كاش.');
    }
    const provider = this.state.providers.find((x) => x.id === primaryLink.providerId)!;

    const pkg = params.packageId ? svc.packages.find((pk) => pk.id === params.packageId && pk.isActive) : svc.packages.find((pk) => pk.isActive);
    if (!pkg) throw new Error('الباقة المحددة غير متاحة حالياً.');

    const feeMinor = Math.round((pkg.priceMinor * svc.commissionBps) / 10_000);
    const totalMinor = pkg.priceMinor;

    // Atomic reservation check
    this.getOrCreateWallet(params.userId, pkg.currency);
    const wallet = this.state.wallets.find((w) => w.userId === params.userId && w.currency === pkg.currency)!;
    if (wallet.availableMinor < totalMinor) {
      throw new Error('الرصيد المتاح غير كافٍ لإتمام هذه العملية.');
    }

    const now = new Date().toISOString();
    const before = wallet.availableMinor;
    wallet.availableMinor -= totalMinor;
    wallet.reservedMinor += totalMinor;
    wallet.updatedAt = now;

    const order: NabdOrderRecord = {
      id: `ord_${crypto.randomBytes(6).toString('hex')}`,
      referenceNo: `NC-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
      userId: params.userId,
      serviceId: svc.id,
      serviceNameAr: svc.nameAr,
      packageId: pkg.id,
      packageNameAr: pkg.nameAr,
      assignedProviderId: provider.id,
      targetIdentifier: sanitizePlainText(params.targetIdentifier, 80),
      amountMinor: pkg.priceMinor,
      feeMinor,
      totalMinor,
      currency: pkg.currency,
      status: 'PROCESSING',
      idempotencyKey: params.idempotencyKey,
      publicMessageAr: 'تم حجز المبلغ وجاري تنفيذ طلبك عبر نبض كاش.',
      internalNote: '',
      history: [
        { previousStatus: null, newStatus: 'PENDING', noteAr: 'تم إنشاء الطلب عبر نبض كاش.', createdAt: now },
        { previousStatus: 'PENDING', newStatus: 'PROCESSING', noteAr: 'تم حجز الرصيد وبدء المعالجة.', createdAt: now },
      ],
      createdAt: now,
      updatedAt: now,
    };
    this.state.orders.unshift(order);

    this.state.ledger.unshift({
      id: crypto.randomUUID(),
      referenceNo: `${order.referenceNo}-RSV`,
      userId: params.userId,
      txType: 'SERVICE_RESERVE',
      amountMinor: totalMinor,
      currency: pkg.currency,
      balanceBeforeMinor: before,
      balanceAfterMinor: wallet.availableMinor,
      status: 'PROCESSING',
      source: 'NABD_ORDER',
      relatedOrderId: order.id,
      idempotencyKey: `${params.idempotencyKey}:reserve`,
      descriptionAr: `حجز رصيد لطلب ${svc.nameAr}`,
      createdAt: now,
    });

    // Execute via backend executor (or fail-safe pending review if no live dispatch adapter attached)
    let result: { ok: boolean; note?: string };
    if (providerExecutor) {
      try {
        result = await providerExecutor(provider, order);
      } catch {
        result = { ok: false, note: 'تعذر تأكيد التنفيذ' };
      }
    } else if (provider.mode === 'SANDBOX') {
      result = { ok: true, note: 'sandbox-confirmed' };
    } else {
      order.status = 'REQUIRES_REVIEW';
      order.publicMessageAr = 'طلبك قيد المراجعة والتأكيد عبر نبض كاش.';
      order.history.push({ previousStatus: 'PROCESSING', newStatus: 'REQUIRES_REVIEW', noteAr: order.publicMessageAr, createdAt: new Date().toISOString() });
      this.persist();
      return { duplicate: false, order: this.sanitizeOrderForCitizen(order) };
    }

    const doneAt = new Date().toISOString();
    if (result.ok) {
      wallet.reservedMinor = Math.max(0, wallet.reservedMinor - totalMinor);
      wallet.updatedAt = doneAt;
      order.status = 'SUCCESS';
      order.publicMessageAr = 'تم تنفيذ طلبك بنجاح عبر نبض كاش.';
      order.internalNote = result.note || 'confirmed';
      order.updatedAt = doneAt;
      order.history.push({ previousStatus: 'PROCESSING', newStatus: 'SUCCESS', noteAr: order.publicMessageAr, createdAt: doneAt });
      this.state.ledger.unshift({
        id: crypto.randomUUID(),
        referenceNo: `${order.referenceNo}-CAP`,
        userId: params.userId,
        txType: 'SERVICE_CAPTURE',
        amountMinor: totalMinor,
        currency: pkg.currency,
        balanceBeforeMinor: wallet.availableMinor,
        balanceAfterMinor: wallet.availableMinor,
        status: 'SUCCESS',
        source: 'NABD_ORDER',
        relatedOrderId: order.id,
        idempotencyKey: `${params.idempotencyKey}:capture`,
        descriptionAr: `تثبيت خصم طلب ${svc.nameAr}`,
        createdAt: doneAt,
      });
      this.pushNotification(params.userId, 'تم تنفيذ طلبك بنجاح', `العملية ${order.referenceNo} اكتملت بنجاح عبر نبض كاش.`, 'ORDER');
    } else {
      // Automatic release/refund on confirmed failure
      const availBeforeRefund = wallet.availableMinor;
      wallet.reservedMinor = Math.max(0, wallet.reservedMinor - totalMinor);
      wallet.availableMinor += totalMinor;
      wallet.updatedAt = doneAt;
      order.status = 'REFUNDED';
      order.publicMessageAr = 'تعذر إتمام الطلب وتم استرداد المبلغ إلى محفظتك عبر نبض كاش.';
      order.internalNote = result.note || 'provider_failed';
      order.updatedAt = doneAt;
      order.history.push({ previousStatus: 'PROCESSING', newStatus: 'FAILED', noteAr: 'تعذر إتمام الطلب.', createdAt: doneAt });
      order.history.push({ previousStatus: 'FAILED', newStatus: 'REFUNDED', noteAr: order.publicMessageAr, createdAt: doneAt });
      this.state.ledger.unshift({
        id: crypto.randomUUID(),
        referenceNo: `${order.referenceNo}-RFD`,
        userId: params.userId,
        txType: 'REFUND',
        amountMinor: totalMinor,
        currency: pkg.currency,
        balanceBeforeMinor: availBeforeRefund,
        balanceAfterMinor: wallet.availableMinor,
        status: 'REFUNDED',
        source: 'NABD_ORDER',
        relatedOrderId: order.id,
        idempotencyKey: `${params.idempotencyKey}:refund`,
        descriptionAr: `استرداد تلقائي للطلب ${order.referenceNo}`,
        createdAt: doneAt,
      });
      this.pushNotification(params.userId, 'تم استرداد المبلغ', `أُعيد ${totalMinor / 100} ${pkg.currency} إلى محفظتك.`, 'REFUND');
    }

    this.persist();
    return { duplicate: false, order: this.sanitizeOrderForCitizen(order) };
  }

  getCitizenOrders(userId: string) {
    return this.state.orders.filter((o) => o.userId === userId).map((o) => this.sanitizeOrderForCitizen(o));
  }

  getCitizenNotifications(userId: string) {
    return this.state.notifications.filter((n) => n.userId === userId);
  }

  markNotificationRead(userId: string, notifId: string) {
    const n = this.state.notifications.find((x) => x.id === notifId && x.userId === userId);
    if (n) {
      n.isRead = true;
      this.persist();
    }
  }

  listAllOrdersForAdmin() {
    return this.state.orders.slice(0, 200);
  }

  // ---------------------------------------------------------------------------
  // 4. Merchant API Gateway (Keys, HMAC-SHA256, Isolation)
  // ---------------------------------------------------------------------------

  createMerchant(
    input: { businessName: string; ownerEmail: string; webhookUrl?: string; commissionBps?: number; allowedServices?: string[] },
    actorId: string,
    actorRole: string
  ) {
    const now = new Date().toISOString();
    const merchant: NabdMerchantAccount = {
      id: `mrc_${crypto.randomBytes(6).toString('hex')}`,
      businessName: sanitizePlainText(input.businessName, 120),
      merchantCode: `MRC-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
      ownerEmail: sanitizePlainText(input.ownerEmail, 120),
      status: 'APPROVED',
      allowedServices: Array.isArray(input.allowedServices) ? input.allowedServices : [],
      commissionBps: Math.max(0, Math.min(2000, Number(input.commissionBps ?? 150))),
      maxTxMinor: 500_000,
      rateLimitPerMin: 60,
      webhookUrl: String(input.webhookUrl || '').trim(),
      apiKeys: [],
      totalVolumeMinor: 0,
      totalRequests: 0,
      createdAt: now,
      updatedAt: now,
    };
    this.state.merchants.unshift(merchant);
    this.audit(actorId, actorRole, 'MERCHANT_CREATED', 'merchant', merchant.id, merchant.businessName);
    return merchant;
  }

  issueMerchantApiKey(merchantId: string, actorId: string, actorRole: string) {
    const m = this.state.merchants.find((x) => x.id === merchantId);
    if (!m) throw new Error('التاجر غير موجود');
    const keyId = `nk_live_${crypto.randomBytes(8).toString('hex')}`;
    const rawSecret = `ns_${crypto.randomBytes(24).toString('hex')}`;
    const secretHash = crypto.createHash('sha256').update(rawSecret).digest('hex');
    const secretEncrypted = encryptAesGcmJson({ secret: rawSecret });

    m.apiKeys.unshift({
      keyId,
      secretHash,
      secretEncrypted,
      maskedKey: `${keyId.slice(0, 12)}••••${keyId.slice(-4)}`,
      status: 'ACTIVE',
      createdAt: new Date().toISOString(),
      lastUsedAt: null,
    });
    m.updatedAt = new Date().toISOString();
    this.audit(actorId, actorRole, 'MERCHANT_KEY_ISSUED', 'merchant', m.id, keyId);
    // Secret shown ONCE upon issuance — never returned again!
    return { keyId, secretOnce: rawSecret, maskedKey: m.apiKeys[0].maskedKey };
  }

  revokeMerchantApiKey(merchantId: string, keyId: string, actorId: string, actorRole: string) {
    const m = this.state.merchants.find((x) => x.id === merchantId);
    if (!m) throw new Error('التاجر غير موجود');
    const k = m.apiKeys.find((x) => x.keyId === keyId);
    if (!k) throw new Error('المفتاح غير موجود');
    k.status = 'REVOKED';
    this.audit(actorId, actorRole, 'MERCHANT_KEY_REVOKED', 'merchant', m.id, keyId);
    return { ok: true, keyId, status: k.status };
  }

  listMerchantsForAdmin() {
    return this.state.merchants.map((m) => ({
      ...m,
      apiKeys: m.apiKeys.map(({ secretHash: _h, secretEncrypted: _e, ...rest }) => {
        void _h;
        void _e;
        return rest;
      }),
    }));
  }

  verifyMerchantRequest(keyId: string, timestamp: string, signatureHex: string, rawBody: string, rawSecretOverride?: string): NabdMerchantAccount {
    if (!keyId || !timestamp || !signatureHex) {
      throw new Error('MERCHANT_SIGNATURE_INVALID');
    }
    const m = this.state.merchants.find((x) => x.apiKeys.some((k) => k.keyId === keyId && k.status === 'ACTIVE'));
    if (!m || m.status !== 'APPROVED') throw new Error('MERCHANT_KEY_INVALID');
    const ts = Number(timestamp);
    if (!Number.isFinite(ts) || Math.abs(Math.floor(Date.now() / 1000) - ts) > 300) {
      throw new Error('MERCHANT_TIMESTAMP_EXPIRED');
    }
    const keyRec = m.apiKeys.find((k) => k.keyId === keyId && k.status === 'ACTIVE')!;
    let signingSecret = '';
    if (rawSecretOverride) {
      const candidateHash = crypto.createHash('sha256').update(rawSecretOverride).digest('hex');
      if (candidateHash !== keyRec.secretHash) {
        throw new Error('MERCHANT_SIGNATURE_INVALID');
      }
      signingSecret = rawSecretOverride;
    } else if (keyRec.secretEncrypted) {
      try {
        signingSecret = decryptAesGcmJson<{ secret: string }>(keyRec.secretEncrypted).secret;
      } catch {
        throw new Error('MERCHANT_KEY_INVALID');
      }
      const decryptedHash = crypto.createHash('sha256').update(signingSecret).digest('hex');
      if (decryptedHash !== keyRec.secretHash) {
        throw new Error('MERCHANT_KEY_INVALID');
      }
    } else {
      throw new Error('MERCHANT_KEY_INVALID');
    }

    if (!/^[0-9a-fA-F]{64}$/.test(signatureHex)) {
      throw new Error('MERCHANT_SIGNATURE_INVALID');
    }
    const expected = crypto.createHmac('sha256', signingSecret).update(`${timestamp}.${rawBody}`).digest('hex');
    const a = Buffer.from(signatureHex.toLowerCase(), 'utf8');
    const b = Buffer.from(expected.toLowerCase(), 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      throw new Error('MERCHANT_SIGNATURE_INVALID');
    }

    keyRec.lastUsedAt = new Date().toISOString();
    m.totalRequests += 1;
    this.persist();
    return m;
  }

  createMerchantPayment(merchant: NabdMerchantAccount, amountMinor: number, currency: string, idempotencyKey: string, customerRef = '') {
    if (!Number.isInteger(amountMinor) || amountMinor <= 0) throw new Error('INVALID_AMOUNT');
    if (amountMinor > merchant.maxTxMinor) throw new Error('AMOUNT_EXCEEDS_MERCHANT_LIMIT');
    const existing = this.state.merchantPayments.find((p) => p.merchantId === merchant.id && p.idempotencyKey === idempotencyKey);
    if (existing) return existing;

    const now = new Date().toISOString();
    const pay: NabdMerchantPayment = {
      id: `mp_${crypto.randomBytes(6).toString('hex')}`,
      merchantId: merchant.id,
      referenceNo: `NCP-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
      amountMinor,
      currency: currency || 'USD',
      status: 'PENDING',
      idempotencyKey,
      customerRef: sanitizePlainText(customerRef, 80),
      createdAt: now,
      updatedAt: now,
    };
    this.state.merchantPayments.unshift(pay);
    merchant.totalVolumeMinor += amountMinor;
    this.persist();
    return pay;
  }

  getMerchantPaymentByRef(merchantId: string, referenceNo: string) {
    return this.state.merchantPayments.find(
      (p) => p.merchantId === merchantId && p.referenceNo === referenceNo
    ) || null;
  }

  // ---------------------------------------------------------------------------
  // 5. Support Tickets & Admin Dashboard KPIs
  // ---------------------------------------------------------------------------

  createSupportTicket(userId: string, userEmail: string, subject: string, message: string) {
    const now = new Date().toISOString();
    const ticket: NabdSupportTicket = {
      id: `tkt_${crypto.randomBytes(5).toString('hex')}`,
      ticketNo: `SUP-${Date.now().toString(36).toUpperCase()}`,
      userId,
      userEmail,
      subject: sanitizePlainText(subject, 120),
      message: sanitizePlainText(message, 1000),
      status: 'OPEN',
      priority: 'NORMAL',
      adminReply: null,
      createdAt: now,
      updatedAt: now,
    };
    this.state.tickets.unshift(ticket);
    this.persist();
    return ticket;
  }

  replySupportTicket(ticketId: string, reply: string, status: NabdSupportTicket['status'], actorId: string, actorRole: string) {
    const t = this.state.tickets.find((x) => x.id === ticketId);
    if (!t) throw new Error('التذكرة غير موجودة');
    t.adminReply = sanitizePlainText(reply, 1000);
    t.status = status;
    t.updatedAt = new Date().toISOString();
    this.pushNotification(t.userId, `رد الدعم الفني — ${t.ticketNo}`, t.adminReply, 'SYSTEM');
    this.audit(actorId, actorRole, 'TICKET_REPLIED', 'support_ticket', t.id, status);
    return t;
  }

  listTicketsForUser(userId: string) {
    return this.state.tickets.filter((t) => t.userId === userId);
  }

  getAdminDashboard() {
    const todayPrefix = new Date().toISOString().slice(0, 10);
    const ordersToday = this.state.orders.filter((o) => o.createdAt.startsWith(todayPrefix));
    return {
      kpis: {
        totalWallets: this.state.wallets.length,
        totalOrders: this.state.orders.length,
        ordersToday: ordersToday.length,
        totalVolumeMinor: this.state.orders.filter((o) => o.status === 'SUCCESS').reduce((s, o) => s + o.totalMinor, 0),
        totalCommissionsMinor: this.state.orders.filter((o) => o.status === 'SUCCESS').reduce((s, o) => s + o.feeMinor, 0),
        successfulOrders: this.state.orders.filter((o) => o.status === 'SUCCESS').length,
        failedOrders: this.state.orders.filter((o) => o.status === 'FAILED' || o.status === 'REFUNDED').length,
        activeProviders: this.state.providers.filter((p) => p.status === 'ACTIVE').length,
        disabledProviders: this.state.providers.filter((p) => p.status !== 'ACTIVE').length,
        totalMerchants: this.state.merchants.length,
        openTickets: this.state.tickets.filter((t) => t.status === 'OPEN').length,
        enabledGateways: this.state.paymentGateways.filter((g) => g.isEnabled).length,
      },
      paymentGateways: this.state.paymentGateways,
      tickets: this.state.tickets.slice(0, 100),
      auditLogs: this.state.auditLogs.slice(0, 100),
      ledgerCount: this.state.ledger.length,
    };
  }
}

export const defaultNabdCashEngine = new NabdCashEngine();
