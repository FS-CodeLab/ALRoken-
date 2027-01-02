import crypto from 'node:crypto';
import fs from 'node:fs';
import express, { NextFunction, Request, RequestHandler, Response, Router } from 'express';
import { assertValidExternalHttpsUrl } from './urlSecurity.ts';
import {
  checkSlidingRateLimit,
  clearAuthFailures,
  decryptAesGcmJson,
  dispatchSignedWebhook,
  encryptAesGcmJson,
  isAuthSubjectLocked,
  maskIpAddress,
  recordAuthFailure,
  sanitizePlainText,
  verifyWebhookSignature,
} from './securityEngine.ts';

export const RUKN_PROVIDER_ID = 'RUKN_WALLET' as const;

export const PARTNER_API_SCOPES = [
  'wallet:read',
  'balance:read',
  'beneficiary:verify',
  'transfer:create',
  'transfer:read',
  'transactions:read',
  'payment_requests:create',
] as const;

export type PartnerApiScope = (typeof PARTNER_API_SCOPES)[number];
export type PartnerAppStatus = 'ACTIVE' | 'DISABLED' | 'REVOKED';
export type PartnerCurrency = 'ILS' | 'USD' | 'JOD' | 'EGP';

export interface PartnerAppRecord {
  appId: string;
  name: string;
  providerId: typeof RUKN_PROVIDER_ID;
  merchantId: string;
  clientId: string;
  clientSecretHash: string;
  clientSecretSalt: string;
  clientSecretPrefix: string;
  secretVersion: number;
  scopes: PartnerApiScope[];
  status: PartnerAppStatus;
  accountNumber: string;
  balancesMinor: Record<PartnerCurrency, number>;
  createdAtIso: string;
  updatedAtIso: string;
  lastUsedAtIso?: string;
}

export interface PartnerAppPublicSummary {
  appId: string;
  name: string;
  providerId: typeof RUKN_PROVIDER_ID;
  merchantId: string;
  clientId: string;
  clientSecretPrefix: string;
  secretVersion: number;
  scopes: PartnerApiScope[];
  status: PartnerAppStatus;
  accountNumber: string;
  balancesMinor: Record<PartnerCurrency, number>;
  createdAtIso: string;
  updatedAtIso: string;
  lastUsedAtIso?: string;
}

export interface PartnerTransferRecord {
  reference: string;
  idempotencyKey: string;
  appId: string;
  merchantId: string;
  senderAccountNumber: string;
  recipientIdentifier: string;
  recipientName?: string;
  amountMinor: number;
  currency: PartnerCurrency;
  description: string;
  status: 'PENDING' | 'POSTED' | 'SETTLED' | 'FAILED';
  createdAtIso: string;
}

export interface PartnerPaymentRequestRecord {
  reference: string;
  appId: string;
  merchantId: string;
  amountMinor: number;
  currency: PartnerCurrency;
  description: string;
  customerMobile?: string;
  status: 'OPEN' | 'PAID' | 'CANCELLED' | 'EXPIRED';
  createdAtIso: string;
  expiresAtIso: string;
}

export interface PartnerWebhookRecord {
  webhookId: string;
  appId: string;
  targetUrl: string;
  events: string[];
  secret: string;
  secretPrefix: string;
  active: boolean;
  createdAtIso: string;
}

export interface PartnerWebhookDelivery {
  deliveryId: string;
  webhookId: string;
  appId: string;
  event: string;
  targetUrl: string;
  payload: Record<string, unknown>;
  status: 'DELIVERED' | 'RETRY_PENDING' | 'FAILED';
  attemptCount: number;
  maxAttempts: number;
  lastHttpStatus: number;
  lastError?: string;
  nextRetryAtMs: number;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface PartnerApiRequestLog {
  logId: string;
  appId?: string;
  clientIdMasked?: string;
  method: string;
  path: string;
  statusCode: number;
  latencyMs: number;
  ipMasked: string;
  atIso: string;
  note?: string;
}

export interface PartnerBeneficiaryLookupResult {
  verified: boolean;
  nameAvailable: boolean;
  accountNumber?: string;
  holderName?: string;
  status?: string;
}

export type PartnerBeneficiaryLookupFn = (
  identifier: string
) => Promise<PartnerBeneficiaryLookupResult | null> | PartnerBeneficiaryLookupResult | null;

interface PersistedPartnerStore {
  apps: PartnerAppRecord[];
  transfers: PartnerTransferRecord[];
  paymentRequests: PartnerPaymentRequestRecord[];
  webhooks: PartnerWebhookRecord[];
  deliveries: PartnerWebhookDelivery[];
  logs: PartnerApiRequestLog[];
}

export interface PartnerApiEngineOptions {
  vaultFilePath?: string;
  tokenSigningKey?: string;
  beneficiaryLookup?: PartnerBeneficiaryLookupFn;
  webhookSender?: (params: {
    webhookId: string;
    targetUrl: string;
    secret: string;
    event: string;
    payload: Record<string, unknown>;
  }) => Promise<{ ok: boolean; httpStatus: number; latencyMs: number; error?: string }>;
}

const DEFAULT_PARTNER_VAULT_PATH = '/tmp/rukn_partner_api_v1.enc';

function maskClientId(clientId: string | undefined): string | undefined {
  if (!clientId) return undefined;
  return clientId.length <= 10 ? clientId : `${clientId.slice(0, 10)}...${clientId.slice(-4)}`;
}

function hashClientSecret(secret: string, saltHex: string): string {
  return crypto.scryptSync(secret, saltHex, 64).toString('hex');
}

function verifyClientSecret(candidate: string, saltHex: string, expectedHashHex: string): boolean {
  if (!candidate || !saltHex || !expectedHashHex) return false;
  const candidateBuf = crypto.scryptSync(candidate, saltHex, 64);
  const expectedBuf = Buffer.from(expectedHashHex, 'hex');
  if (candidateBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(candidateBuf, expectedBuf);
}

function toBase64Url(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function fromBase64Url(input: string): string {
  const padLen = (4 - (input.length % 4)) % 4;
  const padded = `${input.replace(/-/g, '+').replace(/_/g, '/')}${'='.repeat(padLen)}`;
  return Buffer.from(padded, 'base64').toString('utf8');
}

function formatMinor(amountMinor: number, currency: PartnerCurrency): string {
  const decimals = currency === 'JOD' ? 3 : 2;
  const divisor = 10 ** decimals;
  return (amountMinor / divisor).toFixed(decimals);
}

export class RuknPartnerApiEngine {
  private readonly vaultFilePath: string;
  private readonly tokenSigningKey: Buffer;
  private readonly beneficiaryLookup?: PartnerBeneficiaryLookupFn;
  private readonly webhookSender: NonNullable<PartnerApiEngineOptions['webhookSender']>;

  private readonly apps = new Map<string, PartnerAppRecord>();
  private readonly appsByClientId = new Map<string, PartnerAppRecord>();
  private readonly transfers: PartnerTransferRecord[] = [];
  private readonly transfersByIdem = new Map<string, PartnerTransferRecord>();
  private readonly paymentRequests: PartnerPaymentRequestRecord[] = [];
  private readonly webhooks = new Map<string, PartnerWebhookRecord>();
  private readonly deliveries: PartnerWebhookDelivery[] = [];
  private readonly logs: PartnerApiRequestLog[] = [];

  constructor(options?: PartnerApiEngineOptions) {
    this.vaultFilePath = options?.vaultFilePath || DEFAULT_PARTNER_VAULT_PATH;
    const rawKey =
      options?.tokenSigningKey ||
      process.env.RUKN_PARTNER_HMAC_SECRET ||
      process.env.RUKN_HMAC_SECRET ||
      `ephemeral_partner_jwt_${crypto.randomBytes(24).toString('hex')}`;
    this.tokenSigningKey = crypto.createHash('sha256').update(`RUKN_PARTNER:${rawKey}`).digest();
    this.beneficiaryLookup = options?.beneficiaryLookup;
    this.webhookSender =
      options?.webhookSender ||
      (async (p) => dispatchSignedWebhook(p));

    this.loadFromVault();
  }

  private persistToVault(): void {
    try {
      const payload: PersistedPartnerStore = {
        apps: Array.from(this.apps.values()),
        transfers: this.transfers.slice(0, 500),
        paymentRequests: this.paymentRequests.slice(0, 500),
        webhooks: Array.from(this.webhooks.values()),
        deliveries: this.deliveries.slice(0, 300),
        logs: this.logs.slice(0, 400),
      };
      const sealed = encryptAesGcmJson(payload);
      fs.writeFileSync(this.vaultFilePath, sealed, { mode: 0o600 });
    } catch {
      // Ignore if disk path is read-only
    }
  }

  private loadFromVault(): void {
    try {
      if (!fs.existsSync(this.vaultFilePath)) return;
      const raw = fs.readFileSync(this.vaultFilePath, 'utf8').trim();
      if (!raw) return;
      const parsed = decryptAesGcmJson<Partial<PersistedPartnerStore>>(raw);
      for (const app of parsed.apps || []) {
        if (app?.appId && app?.clientId) {
          this.apps.set(app.appId, app);
          this.appsByClientId.set(app.clientId, app);
        }
      }
      for (const tx of parsed.transfers || []) {
        if (tx?.reference) {
          this.transfers.push(tx);
          this.transfersByIdem.set(`${tx.appId}:${tx.idempotencyKey}`, tx);
        }
      }
      for (const pr of parsed.paymentRequests || []) {
        if (pr?.reference) this.paymentRequests.push(pr);
      }
      for (const wh of parsed.webhooks || []) {
        if (wh?.webhookId) this.webhooks.set(wh.webhookId, wh);
      }
      for (const del of parsed.deliveries || []) {
        if (del?.deliveryId) this.deliveries.push(del);
      }
      for (const log of parsed.logs || []) {
        if (log?.logId) this.logs.push(log);
      }
    } catch {
      // Ignore corrupt/stale file cleanly
    }
  }

  private toPublicApp(app: PartnerAppRecord): PartnerAppPublicSummary {
    return {
      appId: app.appId,
      name: app.name,
      providerId: app.providerId,
      merchantId: app.merchantId,
      clientId: app.clientId,
      clientSecretPrefix: app.clientSecretPrefix,
      secretVersion: app.secretVersion,
      scopes: [...app.scopes],
      status: app.status,
      accountNumber: app.accountNumber,
      balancesMinor: { ...app.balancesMinor },
      createdAtIso: app.createdAtIso,
      updatedAtIso: app.updatedAtIso,
      lastUsedAtIso: app.lastUsedAtIso,
    };
  }

  private recordLog(entry: Omit<PartnerApiRequestLog, 'logId' | 'atIso'>): void {
    this.logs.unshift({
      logId: `plog_${crypto.randomBytes(6).toString('hex')}`,
      atIso: new Date().toISOString(),
      ...entry,
    });
    if (this.logs.length > 400) this.logs.length = 400;
    this.persistToVault();
  }

  createPartnerApp(params: {
    name: string;
    merchantId?: string;
    scopes?: string[];
    initialBalancesMinor?: Partial<Record<PartnerCurrency, number>>;
  }): { app: PartnerAppPublicSummary; clientSecret: string } {
    const cleanName = sanitizePlainText(params.name, 100);
    if (cleanName.length < 2) {
      throw new Error('اسم تطبيق الشريك يجب أن يتكون من حرفين على الأقل');
    }

    const requestedScopes = Array.isArray(params.scopes) ? params.scopes : ['wallet:read', 'balance:read'];
    const validScopes = requestedScopes.filter((s): s is PartnerApiScope =>
      (PARTNER_API_SCOPES as readonly string[]).includes(s)
    );
    if (validScopes.length === 0) {
      throw new Error('يجب اختيار صلاحية Scope واحدة صالحة على الأقل للتطبيق');
    }

    const appId = `app_${crypto.randomBytes(6).toString('hex')}`;
    const merchantId = sanitizePlainText(params.merchantId || '', 48) || `RKN-MCH-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const clientId = `rk_live_${crypto.randomBytes(10).toString('hex')}`;
    const clientSecret = `rk_sec_${crypto.randomBytes(24).toString('hex')}`;
    const salt = crypto.randomBytes(16).toString('hex');
    const nowIso = new Date().toISOString();

    const record: PartnerAppRecord = {
      appId,
      name: cleanName,
      providerId: RUKN_PROVIDER_ID,
      merchantId,
      clientId,
      clientSecretHash: hashClientSecret(clientSecret, salt),
      clientSecretSalt: salt,
      clientSecretPrefix: `${clientSecret.slice(0, 12)}••••`,
      secretVersion: 1,
      scopes: Array.from(new Set(validScopes)),
      status: 'ACTIVE',
      accountNumber: `RKN-PRT-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
      balancesMinor: {
        ILS: Math.max(0, Math.trunc(Number(params.initialBalancesMinor?.ILS || 0))),
        USD: Math.max(0, Math.trunc(Number(params.initialBalancesMinor?.USD || 0))),
        JOD: Math.max(0, Math.trunc(Number(params.initialBalancesMinor?.JOD || 0))),
        EGP: Math.max(0, Math.trunc(Number(params.initialBalancesMinor?.EGP || 0))),
      },
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    };

    this.apps.set(record.appId, record);
    this.appsByClientId.set(record.clientId, record);
    this.persistToVault();

    return {
      app: this.toPublicApp(record),
      clientSecret,
    };
  }

  rotateAppSecret(appId: string): { app: PartnerAppPublicSummary; clientSecret: string } {
    const app = this.apps.get(appId);
    if (!app) {
      throw new Error('تطبيق الشريك غير موجود');
    }
    if (app.status === 'REVOKED') {
      throw new Error('لا يمكن تدوير سر تطبيق ملغى نهائياً (REVOKED)');
    }
    const clientSecret = `rk_sec_${crypto.randomBytes(24).toString('hex')}`;
    const salt = crypto.randomBytes(16).toString('hex');
    app.clientSecretHash = hashClientSecret(clientSecret, salt);
    app.clientSecretSalt = salt;
    app.clientSecretPrefix = `${clientSecret.slice(0, 12)}••••`;
    app.secretVersion += 1;
    app.updatedAtIso = new Date().toISOString();
    this.persistToVault();

    return {
      app: this.toPublicApp(app),
      clientSecret,
    };
  }

  setAppStatus(appId: string, status: PartnerAppStatus): PartnerAppPublicSummary {
    const app = this.apps.get(appId);
    if (!app) throw new Error('تطبيق الشريك غير موجود');
    app.status = status;
    app.updatedAtIso = new Date().toISOString();
    this.persistToVault();
    return this.toPublicApp(app);
  }

  updateAppScopes(appId: string, scopes: string[]): PartnerAppPublicSummary {
    const app = this.apps.get(appId);
    if (!app) throw new Error('تطبيق الشريك غير موجود');
    const valid = scopes.filter((s): s is PartnerApiScope =>
      (PARTNER_API_SCOPES as readonly string[]).includes(s)
    );
    if (valid.length === 0) throw new Error('يجب تحديد صلاحية صالحة واحدة على الأقل');
    app.scopes = Array.from(new Set(valid));
    app.updatedAtIso = new Date().toISOString();
    this.persistToVault();
    return this.toPublicApp(app);
  }

  creditSettlementBalance(
    appId: string,
    currency: PartnerCurrency,
    amountMinor: number
  ): PartnerAppPublicSummary {
    const app = this.apps.get(appId);
    if (!app) throw new Error('تطبيق الشريك غير موجود');
    const cleanMinor = Math.trunc(Number(amountMinor));
    if (!Number.isSafeInteger(cleanMinor) || cleanMinor <= 0) {
      throw new Error('قيمة الرصيد المضاف يجب أن تكون موجبة');
    }
    app.balancesMinor[currency] = (app.balancesMinor[currency] || 0) + cleanMinor;
    app.updatedAtIso = new Date().toISOString();
    this.persistToVault();
    return this.toPublicApp(app);
  }

  registerWebhook(params: {
    appId: string;
    targetUrl: string;
    events?: string[];
  }): { webhook: Omit<PartnerWebhookRecord, 'secret'>; webhookSecret: string } {
    const app = this.apps.get(params.appId);
    if (!app) throw new Error('تطبيق الشريك غير موجود');
    const parsedUrl = assertValidExternalHttpsUrl(params.targetUrl);
    const events =
      Array.isArray(params.events) && params.events.length > 0
        ? params.events.map((e) => sanitizePlainText(e, 64)).filter(Boolean)
        : ['transfer.posted', 'transfer.failed', 'payment_request.created'];
    const secret = `whsec_${crypto.randomBytes(24).toString('hex')}`;
    const webhook: PartnerWebhookRecord = {
      webhookId: `wh_${crypto.randomBytes(6).toString('hex')}`,
      appId: app.appId,
      targetUrl: parsedUrl.toString(),
      events,
      secret,
      secretPrefix: `${secret.slice(0, 10)}••••`,
      active: true,
      createdAtIso: new Date().toISOString(),
    };
    this.webhooks.set(webhook.webhookId, webhook);
    this.persistToVault();
    const { secret: _hidden, ...publicWebhook } = webhook;
    return { webhook: publicWebhook, webhookSecret: secret };
  }

  async enqueueAndDispatchEvent(
    appId: string,
    event: string,
    payload: Record<string, unknown>
  ): Promise<PartnerWebhookDelivery[]> {
    const matching = Array.from(this.webhooks.values()).filter(
      (w) => w.appId === appId && w.active && (w.events.includes(event) || w.events.includes('*'))
    );
    const created: PartnerWebhookDelivery[] = [];
    for (const wh of matching) {
      const nowIso = new Date().toISOString();
      const res = await this.webhookSender({
        webhookId: wh.webhookId,
        targetUrl: wh.targetUrl,
        secret: wh.secret,
        event,
        payload,
      });
      const delivery: PartnerWebhookDelivery = {
        deliveryId: `whd_${crypto.randomBytes(6).toString('hex')}`,
        webhookId: wh.webhookId,
        appId,
        event,
        targetUrl: wh.targetUrl,
        payload,
        status: res.ok ? 'DELIVERED' : 'RETRY_PENDING',
        attemptCount: 1,
        maxAttempts: 3,
        lastHttpStatus: res.httpStatus,
        lastError: res.error,
        nextRetryAtMs: res.ok ? 0 : Date.now() + 30_000,
        createdAtIso: nowIso,
        updatedAtIso: nowIso,
      };
      this.deliveries.unshift(delivery);
      created.push(delivery);
    }
    if (this.deliveries.length > 300) this.deliveries.length = 300;
    if (created.length > 0) this.persistToVault();
    return created;
  }

  async retryPendingWebhooks(forceImmediate = false): Promise<{
    processed: number;
    delivered: number;
    failed: number;
  }> {
    let processed = 0;
    let delivered = 0;
    let failed = 0;
    const now = Date.now();
    for (const del of this.deliveries) {
      if (del.status !== 'RETRY_PENDING') continue;
      if (!forceImmediate && del.nextRetryAtMs > now) continue;
      const wh = this.webhooks.get(del.webhookId);
      if (!wh || !wh.active) {
        del.status = 'FAILED';
        del.lastError = 'نقطة Webhook معطلة أو محذوفة';
        del.updatedAtIso = new Date().toISOString();
        failed += 1;
        processed += 1;
        continue;
      }
      processed += 1;
      const res = await this.webhookSender({
        webhookId: wh.webhookId,
        targetUrl: wh.targetUrl,
        secret: wh.secret,
        event: del.event,
        payload: del.payload,
      });
      del.attemptCount += 1;
      del.lastHttpStatus = res.httpStatus;
      del.lastError = res.error;
      del.updatedAtIso = new Date().toISOString();
      if (res.ok) {
        del.status = 'DELIVERED';
        del.nextRetryAtMs = 0;
        delivered += 1;
      } else if (del.attemptCount >= del.maxAttempts) {
        del.status = 'FAILED';
        failed += 1;
      } else {
        del.status = 'RETRY_PENDING';
        del.nextRetryAtMs = now + del.attemptCount * 60_000;
      }
    }
    if (processed > 0) this.persistToVault();
    return { processed, delivered, failed };
  }

  verifyPartnerWebhookSignature(params: {
    secret: string;
    signatureHeader: string;
    rawBody: string;
    toleranceSec?: number;
  }): { valid: boolean; reason?: string } {
    return verifyWebhookSignature(params);
  }

  getOverviewSnapshot() {
    return {
      providerId: RUKN_PROVIDER_ID,
      availableScopes: [...PARTNER_API_SCOPES],
      apps: Array.from(this.apps.values()).map((a) => this.toPublicApp(a)),
      webhooks: Array.from(this.webhooks.values()).map(({ secret: _s, ...pub }) => pub),
      deliveries: this.deliveries.slice(0, 60),
      logs: this.logs.slice(0, 100),
      totals: {
        appsCount: this.apps.size,
        activeAppsCount: Array.from(this.apps.values()).filter((a) => a.status === 'ACTIVE').length,
        transfersCount: this.transfers.length,
        paymentRequestsCount: this.paymentRequests.length,
        pendingWebhookRetries: this.deliveries.filter((d) => d.status === 'RETRY_PENDING').length,
      },
    };
  }

  issueOAuthToken(params: {
    clientId: string;
    clientSecret: string;
    requestedScope?: string;
    ipMasked: string;
  }):
    | { ok: true; accessToken: string; expiresIn: number; scope: string; app: PartnerAppRecord }
    | { ok: false; status: number; errorCode: string; error: string } {
    const lockKey = `partner_oauth:${params.clientId || params.ipMasked}`;
    const lock = isAuthSubjectLocked(lockKey);
    if (lock.locked) {
      return {
        ok: false,
        status: 429,
        errorCode: 'PARTNER_AUTH_LOCKED',
        error: `تم إيقاف المصادقة مؤقتاً بعد تكرار المحاولات الفاشلة (${lock.retryAfterSec}s)`,
      };
    }

    const app = this.appsByClientId.get(params.clientId);
    if (!app) {
      recordAuthFailure(lockKey, 6, 10 * 60 * 1000);
      return {
        ok: false,
        status: 401,
        errorCode: 'INVALID_CLIENT',
        error: 'بيانات Client ID أو Client Secret غير صالحة',
      };
    }

    if (app.status !== 'ACTIVE') {
      return {
        ok: false,
        status: 403,
        errorCode: app.status === 'REVOKED' ? 'CLIENT_REVOKED' : 'CLIENT_DISABLED',
        error: `التطبيق غير نشط حالياً (${app.status})`,
      };
    }

    if (!verifyClientSecret(params.clientSecret, app.clientSecretSalt, app.clientSecretHash)) {
      recordAuthFailure(lockKey, 6, 10 * 60 * 1000);
      return {
        ok: false,
        status: 401,
        errorCode: 'INVALID_CLIENT_SECRET',
        error: 'بيانات Client ID أو Client Secret غير صالحة',
      };
    }

    clearAuthFailures(lockKey);

    let grantedScopes = [...app.scopes];
    if (params.requestedScope && params.requestedScope.trim()) {
      const requested = params.requestedScope
        .trim()
        .split(/\s+/)
        .filter(Boolean);
      const unauthorized = requested.filter((s) => !app.scopes.includes(s as PartnerApiScope));
      if (unauthorized.length > 0) {
        return {
          ok: false,
          status: 403,
          errorCode: 'INVALID_SCOPE',
          error: `صلاحيات غير مصرح بها لهذا التطبيق: ${unauthorized.join(', ')}`,
        };
      }
      grantedScopes = requested as PartnerApiScope[];
    }

    const iat = Math.floor(Date.now() / 1000);
    const expiresIn = 3600;
    const exp = iat + expiresIn;
    const header = toBase64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
    const payload = toBase64Url(
      JSON.stringify({
        iss: RUKN_PROVIDER_ID,
        sub: app.appId,
        merchantId: app.merchantId,
        clientId: app.clientId,
        sv: app.secretVersion,
        scopes: grantedScopes,
        jti: crypto.randomBytes(8).toString('hex'),
        iat,
        exp,
      })
    );
    const sig = toBase64Url(
      crypto.createHmac('sha256', this.tokenSigningKey).update(`${header}.${payload}`).digest()
    );

    app.lastUsedAtIso = new Date().toISOString();
    this.persistToVault();

    return {
      ok: true,
      accessToken: `${header}.${payload}.${sig}`,
      expiresIn,
      scope: grantedScopes.join(' '),
      app,
    };
  }

  verifyAccessToken(token: string): {
    valid: boolean;
    app?: PartnerAppRecord;
    scopes?: PartnerApiScope[];
    status?: number;
    errorCode?: string;
    error?: string;
  } {
    const parts = String(token || '').trim().split('.');
    if (parts.length !== 3) {
      return { valid: false, status: 401, errorCode: 'INVALID_TOKEN', error: 'صيغة رمز الوصول غير صالحة' };
    }
    const [header, payload, sig] = parts;
    const expectedSig = toBase64Url(
      crypto.createHmac('sha256', this.tokenSigningKey).update(`${header}.${payload}`).digest()
    );
    const bufA = Buffer.from(sig);
    const bufB = Buffer.from(expectedSig);
    if (bufA.length !== bufB.length || !crypto.timingSafeEqual(bufA, bufB)) {
      return { valid: false, status: 401, errorCode: 'INVALID_SIGNATURE', error: 'توقيع رمز الوصول غير صحيح' };
    }
    try {
      const claims = JSON.parse(fromBase64Url(payload)) as {
        sub?: string;
        sv?: number;
        exp?: number;
        scopes?: PartnerApiScope[];
      };
      if (!claims.exp || Math.floor(Date.now() / 1000) >= claims.exp) {
        return { valid: false, status: 401, errorCode: 'TOKEN_EXPIRED', error: 'انتهت صلاحية رمز الوصول' };
      }
      const app = claims.sub ? this.apps.get(claims.sub) : undefined;
      if (!app) {
        return { valid: false, status: 401, errorCode: 'UNKNOWN_CLIENT', error: 'تطبيق الشريك غير موجود' };
      }
      if (app.status !== 'ACTIVE') {
        return {
          valid: false,
          status: 403,
          errorCode: app.status === 'REVOKED' ? 'CLIENT_REVOKED' : 'CLIENT_DISABLED',
          error: `تطبيق الشريك ${app.status === 'REVOKED' ? 'ملغى' : 'معطل'}`,
        };
      }
      if (claims.sv !== app.secretVersion) {
        return {
          valid: false,
          status: 401,
          errorCode: 'SECRET_ROTATED',
          error: 'تم تدوير مفتاح التطبيق وإبطال الرموز السابقة',
        };
      }
      return {
        valid: true,
        app,
        scopes: Array.isArray(claims.scopes) ? claims.scopes : app.scopes,
      };
    } catch {
      return { valid: false, status: 401, errorCode: 'INVALID_TOKEN', error: 'تعذر قراءة رمز الوصول' };
    }
  }

  createPartnerPublicRouter(): Router {
    const router = express.Router();
    router.use(express.json({ limit: '512kb' }));

    router.get('/health', (_req, res) => {
      res.json({
        ok: true,
        status: 'OK',
        providerId: RUKN_PROVIDER_ID,
        version: 'v1',
        supportedCurrencies: ['ILS', 'USD', 'JOD', 'EGP'],
        timestamp: new Date().toISOString(),
      });
    });

    router.post('/oauth/token', (req, res) => {
      const ipMasked = maskIpAddress(req.ip || req.socket?.remoteAddress);
      const rate = checkSlidingRateLimit(`partner_token:${ipMasked}`, 30, 60_000);
      if (!rate.allowed) {
        return res.status(429).json({
          ok: false,
          error: 'client_rate_limit_exceeded',
          error_description: `تم تجاوز حد طلبات المصادقة (${rate.retryAfterSec}s)`,
        });
      }

      let clientId = typeof req.body?.client_id === 'string' ? req.body.client_id.trim() : '';
      let clientSecret =
        typeof req.body?.client_secret === 'string' ? req.body.client_secret.trim() : '';

      const basicAuth = req.headers.authorization || '';
      if ((!clientId || !clientSecret) && basicAuth.startsWith('Basic ')) {
        try {
          const decoded = Buffer.from(basicAuth.slice(6).trim(), 'base64').toString('utf8');
          const idx = decoded.indexOf(':');
          if (idx > 0) {
            clientId = decoded.slice(0, idx).trim();
            clientSecret = decoded.slice(idx + 1).trim();
          }
        } catch {
          // ignore malformed Basic header
        }
      }

      const grantType = String(req.body?.grant_type || 'client_credentials');
      if (grantType !== 'client_credentials') {
        return res.status(400).json({
          ok: false,
          error: 'unsupported_grant_type',
          error_description: 'يُسمح فقط بنمط client_credentials',
        });
      }

      if (!clientId || !clientSecret) {
        return res.status(401).json({
          ok: false,
          error: 'invalid_request',
          error_description: 'client_id و client_secret مطلوبان',
        });
      }

      const issued = this.issueOAuthToken({
        clientId,
        clientSecret,
        requestedScope: typeof req.body?.scope === 'string' ? req.body.scope : undefined,
        ipMasked,
      });

      if (!issued.ok) {
        this.recordLog({
          clientIdMasked: maskClientId(clientId),
          method: 'POST',
          path: '/api/v1/oauth/token',
          statusCode: issued.status,
          latencyMs: 1,
          ipMasked,
          note: issued.errorCode,
        });
        return res.status(issued.status).json({
          ok: false,
          error: issued.errorCode,
          error_description: issued.error,
        });
      }

      this.recordLog({
        appId: issued.app.appId,
        clientIdMasked: maskClientId(clientId),
        method: 'POST',
        path: '/api/v1/oauth/token',
        statusCode: 200,
        latencyMs: 1,
        ipMasked,
        note: 'TOKEN_ISSUED',
      });

      return res.json({
        ok: true,
        access_token: issued.accessToken,
        token_type: 'Bearer',
        expires_in: issued.expiresIn,
        scope: issued.scope,
        provider_id: RUKN_PROVIDER_ID,
      });
    });

    interface PartnerReq extends Request {
      partnerApp?: PartnerAppRecord;
      partnerScopes?: PartnerApiScope[];
      reqStartedMs?: number;
    }

    const requirePartner = (requiredScope: PartnerApiScope): RequestHandler => {
      return (req: PartnerReq, res: Response, next: NextFunction) => {
        const started = Date.now();
        req.reqStartedMs = started;
        const ipMasked = maskIpAddress(req.ip || req.socket?.remoteAddress);

        const authHeader = String(req.headers.authorization || '');
        const headerClientId = String(req.headers['x-client-id'] || '').trim();
        const headerClientSecret = String(req.headers['x-client-secret'] || '').trim();

        let app: PartnerAppRecord | undefined;
        let scopes: PartnerApiScope[] = [];

        if (authHeader.startsWith('Bearer ')) {
          const verified = this.verifyAccessToken(authHeader.slice(7).trim());
          if (!verified.valid || !verified.app) {
            this.recordLog({
              method: req.method,
              path: req.originalUrl.split('?')[0],
              statusCode: verified.status || 401,
              latencyMs: Date.now() - started,
              ipMasked,
              note: verified.errorCode,
            });
            return res.status(verified.status || 401).json({
              ok: false,
              errorCode: verified.errorCode || 'UNAUTHORIZED',
              error: verified.error || 'رمز الوصول غير صالح',
            });
          }
          app = verified.app;
          scopes = verified.scopes || app.scopes;
        } else if (headerClientId && headerClientSecret) {
          const candidate = this.appsByClientId.get(headerClientId);
          if (
            !candidate ||
            !verifyClientSecret(
              headerClientSecret,
              candidate.clientSecretSalt,
              candidate.clientSecretHash
            )
          ) {
            return res.status(401).json({
              ok: false,
              errorCode: 'UNAUTHORIZED',
              error: 'بيانات مصادقة API Key غير صالحة',
            });
          }
          if (candidate.status !== 'ACTIVE') {
            return res.status(403).json({
              ok: false,
              errorCode: `CLIENT_${candidate.status}`,
              error: 'التطبيق غير نشط',
            });
          }
          app = candidate;
          scopes = candidate.scopes;
        } else {
          this.recordLog({
            method: req.method,
            path: req.originalUrl.split('?')[0],
            statusCode: 401,
            latencyMs: Date.now() - started,
            ipMasked,
            note: 'MISSING_AUTH',
          });
          return res.status(401).json({
            ok: false,
            errorCode: 'MISSING_AUTHENTICATION',
            error: 'يرجى إرسال Authorization: Bearer <token> أو ترويسات العميل المعتمدة',
          });
        }

        const rate = checkSlidingRateLimit(`partner_api:${app.appId}`, 120, 60_000);
        if (!rate.allowed) {
          return res.status(429).json({
            ok: false,
            errorCode: 'RATE_LIMIT_EXCEEDED',
            error: `تم تجاوز حد الطلبات المسموح (${rate.retryAfterSec}s)`,
          });
        }

        if (!scopes.includes(requiredScope)) {
          this.recordLog({
            appId: app.appId,
            clientIdMasked: maskClientId(app.clientId),
            method: req.method,
            path: req.originalUrl.split('?')[0],
            statusCode: 403,
            latencyMs: Date.now() - started,
            ipMasked,
            note: `MISSING_SCOPE:${requiredScope}`,
          });
          return res.status(403).json({
            ok: false,
            errorCode: 'INSUFFICIENT_SCOPE',
            error: `الصلاحية المطلوبة (${requiredScope}) غير ممنوحة لهذا التطبيق`,
          });
        }

        app.lastUsedAtIso = new Date().toISOString();
        req.partnerApp = app;
        req.partnerScopes = scopes;
        res.on('finish', () => {
          this.recordLog({
            appId: app!.appId,
            clientIdMasked: maskClientId(app!.clientId),
            method: req.method,
            path: req.originalUrl.split('?')[0],
            statusCode: res.statusCode,
            latencyMs: Math.max(1, Date.now() - started),
            ipMasked,
          });
        });
        return next();
      };
    };

    router.get('/wallet/info', requirePartner('wallet:read'), (req: PartnerReq, res) => {
      const app = req.partnerApp!;
      return res.json({
        ok: true,
        providerId: RUKN_PROVIDER_ID,
        appId: app.appId,
        merchantId: app.merchantId,
        accountNumber: app.accountNumber,
        status: app.status,
        supportedCurrencies: ['ILS', 'USD', 'JOD', 'EGP'],
        scopes: req.partnerScopes,
      });
    });

    router.get('/wallet/balance', requirePartner('balance:read'), (req: PartnerReq, res) => {
      const app = req.partnerApp!;
      return res.json({
        ok: true,
        providerId: RUKN_PROVIDER_ID,
        accountNumber: app.accountNumber,
        merchantId: app.merchantId,
        balances: {
          ILS: {
            minor: app.balancesMinor.ILS || 0,
            formatted: formatMinor(app.balancesMinor.ILS || 0, 'ILS'),
          },
          USD: {
            minor: app.balancesMinor.USD || 0,
            formatted: formatMinor(app.balancesMinor.USD || 0, 'USD'),
          },
          JOD: {
            minor: app.balancesMinor.JOD || 0,
            formatted: formatMinor(app.balancesMinor.JOD || 0, 'JOD'),
          },
          EGP: {
            minor: app.balancesMinor.EGP || 0,
            formatted: formatMinor(app.balancesMinor.EGP || 0, 'EGP'),
          },
        },
        asOfIso: new Date().toISOString(),
      });
    });

    router.post('/beneficiaries/verify', requirePartner('beneficiary:verify'), async (req: PartnerReq, res) => {
      const identifier = sanitizePlainText(
        req.body?.mobileNumber || req.body?.accountNumber || req.body?.recipientIdentifier || '',
        80
      );
      if (!identifier) {
        return res.status(400).json({
          ok: false,
          errorCode: 'INVALID_IDENTIFIER',
          error: 'رقم حساب أو هاتف المستفيد مطلوب',
        });
      }

      if (this.beneficiaryLookup) {
        try {
          const found = await this.beneficiaryLookup(identifier);
          if (!found || !found.verified) {
            return res.status(404).json({
              ok: false,
              verified: false,
              errorCode: 'BENEFICIARY_NOT_FOUND',
              error: 'لم يتم العثور على حساب محفظة الركن مطابق للمستفيد',
            });
          }
          return res.json({
            ok: true,
            providerId: RUKN_PROVIDER_ID,
            ...found,
          });
        } catch {
          return res.status(503).json({
            ok: false,
            errorCode: 'LOOKUP_UNAVAILABLE',
            error: 'تعذر إتمام التحقق من المستفيد حالياً',
          });
        }
      }

      // Check registered partner settlement account directory cleanly without fabricating unknown identities
      const matchedPartner = Array.from(this.apps.values()).find(
        (a) => a.accountNumber === identifier || a.merchantId === identifier
      );
      if (!matchedPartner) {
        return res.status(404).json({
          ok: false,
          verified: false,
          errorCode: 'BENEFICIARY_NOT_FOUND',
          error: 'الحساب غير مسجل أو غير متاح للتحقق المباشر',
        });
      }
      return res.json({
        ok: true,
        providerId: RUKN_PROVIDER_ID,
        verified: true,
        nameAvailable: true,
        accountNumber: matchedPartner.accountNumber,
        holderName: matchedPartner.name,
        status: matchedPartner.status,
      });
    });

    router.post('/transfers', requirePartner('transfer:create'), async (req: PartnerReq, res) => {
      const app = req.partnerApp!;
      const headerIdem = String(req.headers['idempotency-key'] || '').trim();
      const bodyIdem = typeof req.body?.idempotencyKey === 'string' ? req.body.idempotencyKey.trim() : '';
      const idempotencyKey = (headerIdem || bodyIdem).slice(0, 128);
      if (!idempotencyKey) {
        return res.status(400).json({
          ok: false,
          errorCode: 'MISSING_IDEMPOTENCY_KEY',
          error: 'ترويسة Idempotency-Key مطلوبة لمنع تكرار العمليات المالية',
        });
      }

      const existing = this.transfersByIdem.get(`${app.appId}:${idempotencyKey}`);
      if (existing) {
        return res.json({
          ok: true,
          idempotentReplay: true,
          transfer: existing,
        });
      }

      const currency = String(req.body?.currency || 'ILS').toUpperCase() as PartnerCurrency;
      if (!['ILS', 'USD', 'JOD', 'EGP'].includes(currency)) {
        return res.status(400).json({
          ok: false,
          errorCode: 'UNSUPPORTED_CURRENCY',
          error: 'العملة غير مدعومة (المتاح: ILS, USD, JOD, EGP)',
        });
      }

      const amountMinor = Math.trunc(Number(req.body?.amountMinor));
      if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
        return res.status(400).json({
          ok: false,
          errorCode: 'INVALID_AMOUNT',
          error: 'مبلغ التحويل amountMinor يجب أن يكون عدداً صحيحاً موجباً',
        });
      }

      const recipientIdentifier = sanitizePlainText(
        req.body?.recipientIdentifier || req.body?.recipientAccount || req.body?.mobileNumber || '',
        80
      );
      if (!recipientIdentifier) {
        return res.status(400).json({
          ok: false,
          errorCode: 'MISSING_RECIPIENT',
          error: 'معرف المستفيد مطلوب',
        });
      }

      const currentBalance = app.balancesMinor[currency] || 0;
      if (currentBalance < amountMinor) {
        return res.status(422).json({
          ok: false,
          errorCode: 'INSUFFICIENT_FUNDS',
          error: 'رصيد حساب التسوية للشريك غير كافٍ لإتمام التحويل',
        });
      }

      app.balancesMinor[currency] = currentBalance - amountMinor;
      const transfer: PartnerTransferRecord = {
        reference: `RKN-API-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
        idempotencyKey,
        appId: app.appId,
        merchantId: app.merchantId,
        senderAccountNumber: app.accountNumber,
        recipientIdentifier,
        recipientName: sanitizePlainText(req.body?.recipientName || '', 120) || undefined,
        amountMinor,
        currency,
        description: sanitizePlainText(req.body?.description || '', 220),
        status: 'POSTED',
        createdAtIso: new Date().toISOString(),
      };

      this.transfers.unshift(transfer);
      if (this.transfers.length > 500) this.transfers.length = 500;
      this.transfersByIdem.set(`${app.appId}:${idempotencyKey}`, transfer);
      this.persistToVault();

      void this.enqueueAndDispatchEvent(app.appId, 'transfer.posted', {
        reference: transfer.reference,
        merchantId: transfer.merchantId,
        amountMinor: transfer.amountMinor,
        currency: transfer.currency,
        recipientIdentifier: transfer.recipientIdentifier,
        status: transfer.status,
      });

      return res.status(201).json({
        ok: true,
        idempotentReplay: false,
        transfer,
      });
    });

    router.get('/transfers/:reference', requirePartner('transfer:read'), (req: PartnerReq, res) => {
      const app = req.partnerApp!;
      const ref = String(req.params.reference || '').trim();
      const transfer = this.transfers.find((t) => t.reference === ref && t.appId === app.appId);
      if (!transfer) {
        return res.status(404).json({
          ok: false,
          errorCode: 'TRANSFER_NOT_FOUND',
          error: 'لم يتم العثور على العملية المرجعية ضمن نطاق هذا الشريك',
        });
      }
      return res.json({ ok: true, transfer });
    });

    router.get('/transactions', requirePartner('transactions:read'), (req: PartnerReq, res) => {
      const app = req.partnerApp!;
      const limit = Math.min(100, Math.max(1, Number(req.query.limit || 25)));
      const currencyFilter = String(req.query.currency || '').toUpperCase();
      const items = this.transfers
        .filter(
          (t) =>
            t.appId === app.appId &&
            (!currencyFilter || t.currency === currencyFilter)
        )
        .slice(0, limit);
      return res.json({
        ok: true,
        count: items.length,
        transactions: items,
      });
    });

    router.post('/payment-requests', requirePartner('payment_requests:create'), (req: PartnerReq, res) => {
      const app = req.partnerApp!;
      const currency = String(req.body?.currency || 'ILS').toUpperCase() as PartnerCurrency;
      if (!['ILS', 'USD', 'JOD', 'EGP'].includes(currency)) {
        return res.status(400).json({ ok: false, errorCode: 'UNSUPPORTED_CURRENCY', error: 'عملة غير صالحة' });
      }
      const amountMinor = Math.trunc(Number(req.body?.amountMinor));
      if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
        return res.status(400).json({ ok: false, errorCode: 'INVALID_AMOUNT', error: 'مبلغ طلب الدفع غير صالح' });
      }
      const now = Date.now();
      const pr: PartnerPaymentRequestRecord = {
        reference: `RKN-PR-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
        appId: app.appId,
        merchantId: app.merchantId,
        amountMinor,
        currency,
        description: sanitizePlainText(req.body?.description || 'طلب دفع إلكتروني', 220),
        customerMobile: sanitizePlainText(req.body?.customerMobile || '', 32) || undefined,
        status: 'OPEN',
        createdAtIso: new Date(now).toISOString(),
        expiresAtIso: new Date(now + 24 * 60 * 60 * 1000).toISOString(),
      };
      this.paymentRequests.unshift(pr);
      if (this.paymentRequests.length > 500) this.paymentRequests.length = 500;
      this.persistToVault();

      void this.enqueueAndDispatchEvent(app.appId, 'payment_request.created', {
        reference: pr.reference,
        amountMinor: pr.amountMinor,
        currency: pr.currency,
        status: pr.status,
      });

      return res.status(201).json({ ok: true, paymentRequest: pr });
    });

    router.get('/payment-requests/:reference', requirePartner('wallet:read'), (req: PartnerReq, res) => {
      const app = req.partnerApp!;
      const ref = String(req.params.reference || '').trim();
      const pr = this.paymentRequests.find((p) => p.reference === ref && p.appId === app.appId);
      if (!pr) {
        return res.status(404).json({ ok: false, errorCode: 'NOT_FOUND', error: 'طلب الدفع غير موجود' });
      }
      return res.json({ ok: true, paymentRequest: pr });
    });

    router.post('/webhooks/registration', requirePartner('wallet:read'), (req: PartnerReq, res) => {
      try {
        const app = req.partnerApp!;
        const reg = this.registerWebhook({
          appId: app.appId,
          targetUrl: String(req.body?.targetUrl || ''),
          events: Array.isArray(req.body?.events) ? req.body.events : undefined,
        });
        return res.status(201).json({
          ok: true,
          webhook: reg.webhook,
          webhookSecret: reg.webhookSecret,
          notice: 'يُعرض مفتاح التوقيع webhookSecret مرة واحدة فقط — يرجى حفظه بأمان للتحقق من ترويسة X-Rukn-Signature',
        });
      } catch (err) {
        return res.status(400).json({
          ok: false,
          errorCode: 'INVALID_WEBHOOK',
          error: err instanceof Error ? err.message : 'تعذر تسجيل Webhook',
        });
      }
    });

    router.use((req, res) => {
      return res.status(404).json({
        ok: false,
        errorCode: 'ENDPOINT_NOT_FOUND',
        error: `نقطة النهاية غير موجودة: ${req.method} ${req.originalUrl.split('?')[0]}`,
      });
    });

    return router;
  }

  createAdminManagementRouter(requireAdmin: RequestHandler): Router {
    const router = express.Router();
    router.use(express.json({ limit: '512kb' }));
    router.use(requireAdmin);

    router.get('/overview', (_req, res) => {
      return res.json({
        ok: true,
        ...this.getOverviewSnapshot(),
      });
    });

    router.post('/apps', (req, res) => {
      try {
        const created = this.createPartnerApp({
          name: String(req.body?.name || ''),
          merchantId: typeof req.body?.merchantId === 'string' ? req.body.merchantId : undefined,
          scopes: Array.isArray(req.body?.scopes) ? req.body.scopes : undefined,
          initialBalancesMinor:
            req.body?.initialBalancesMinor && typeof req.body.initialBalancesMinor === 'object'
              ? req.body.initialBalancesMinor
              : undefined,
        });
        return res.status(201).json({
          ok: true,
          ...created,
        });
      } catch (err) {
        return res.status(400).json({
          ok: false,
          error: err instanceof Error ? err.message : 'تعذر إنشاء تطبيق الشريك',
        });
      }
    });

    router.post('/apps/:appId/toggle', (req, res) => {
      try {
        const rawStatus = String(req.body?.status || '').toUpperCase() as PartnerAppStatus;
        if (!['ACTIVE', 'DISABLED', 'REVOKED'].includes(rawStatus)) {
          return res.status(400).json({ ok: false, error: 'الحالة المطلوبة غير صالحة' });
        }
        const app = this.setAppStatus(req.params.appId, rawStatus);
        return res.json({ ok: true, app });
      } catch (err) {
        return res.status(400).json({
          ok: false,
          error: err instanceof Error ? err.message : 'تعذر تحديث حالة التطبيق',
        });
      }
    });

    router.post('/apps/:appId/rotate-secret', (req, res) => {
      try {
        const rotated = this.rotateAppSecret(req.params.appId);
        return res.json({ ok: true, ...rotated });
      } catch (err) {
        return res.status(400).json({
          ok: false,
          error: err instanceof Error ? err.message : 'تعذر تدوير مفتاح التطبيق',
        });
      }
    });

    router.patch('/apps/:appId/scopes', (req, res) => {
      try {
        const scopes = Array.isArray(req.body?.scopes) ? req.body.scopes : [];
        const app = this.updateAppScopes(req.params.appId, scopes);
        return res.json({ ok: true, app });
      } catch (err) {
        return res.status(400).json({
          ok: false,
          error: err instanceof Error ? err.message : 'تعذر تحديث صلاحيات التطبيق',
        });
      }
    });

    router.post('/apps/:appId/settlement-credit', (req, res) => {
      try {
        const currency = String(req.body?.currency || 'ILS').toUpperCase() as PartnerCurrency;
        if (!['ILS', 'USD', 'JOD', 'EGP'].includes(currency)) {
          return res.status(400).json({ ok: false, error: 'العملة غير صالحة' });
        }
        const app = this.creditSettlementBalance(req.params.appId, currency, Number(req.body?.amountMinor));
        return res.json({ ok: true, app });
      } catch (err) {
        return res.status(400).json({
          ok: false,
          error: err instanceof Error ? err.message : 'تعذر شحن حساب التسوية للشريك',
        });
      }
    });

    router.post('/webhooks/register', (req, res) => {
      try {
        const reg = this.registerWebhook({
          appId: String(req.body?.appId || ''),
          targetUrl: String(req.body?.targetUrl || ''),
          events: Array.isArray(req.body?.events) ? req.body.events : undefined,
        });
        return res.status(201).json({ ok: true, ...reg });
      } catch (err) {
        return res.status(400).json({
          ok: false,
          error: err instanceof Error ? err.message : 'تعذر تسجيل Webhook للشريك',
        });
      }
    });

    router.post('/webhooks/retry', async (_req, res) => {
      const summary = await this.retryPendingWebhooks(true);
      return res.json({ ok: true, ...summary });
    });

    router.post('/test-health', (_req, res) => {
      return res.json({
        ok: true,
        providerId: RUKN_PROVIDER_ID,
        endpoint: '/api/v1/health',
        authEndpoint: '/api/v1/oauth/token',
        activeAppsCount: Array.from(this.apps.values()).filter((a) => a.status === 'ACTIVE').length,
        checkedAtIso: new Date().toISOString(),
        message: 'خدمة AL RUKN WALLET Partner API جاهزة وتعمل بنجاح (اختبار غير مالي)',
      });
    });

    return router;
  }
}

export function createRuknPartnerApiEngine(options?: PartnerApiEngineOptions): RuknPartnerApiEngine {
  return new RuknPartnerApiEngine(options);
}
