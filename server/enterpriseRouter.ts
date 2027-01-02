import express, { type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import {
  CURRENCY_METADATA,
  SUPPORTED_CURRENCIES,
  type Currency,
  toMinorUnits,
} from '../src/lib/ledgerEngine.ts';
import { validatePhoneByCountry } from '../src/lib/onboardingValidation.ts';
import {
  consumeServerFxQuote,
  createServerFxQuote,
  getFxPair,
  listFxPairs,
  listRecentFxExecutions,
  updateFxPairRate,
} from './fxEngine.ts';
import {
  listProvidersDirectory,
  listProviderVaultAudit,
  registerCustomProvider,
  upsertProviderSecretField,
  type SecretFieldKey,
} from './providersDirectory.ts';
import {
  createAuthenticationOptions,
  createRegistrationOptions,
  listUserBiometricCredentials,
  revokeUserBiometricCredential,
  verifyAndStoreRegistration,
  verifyBiometricAssertion,
} from './biometricAuth.ts';
import {
  computeServerFee,
  createDepositOrder,
  issueExperimentalDigitalCard,
  listDepositOrders,
  listExperimentalDigitalCards,
  listProviderWebhookEvents,
  listServerFeeRules,
  recordProviderWebhookEvent,
  reviewDepositOrder,
  toggleExperimentalCardStatus,
  upsertServerFeeRule,
} from './digitalCardsDeposits.ts';

export interface AuthReq extends Request {
  authUser?: {
    uid: string;
    email?: string;
    name?: string;
  };
}

export function createEnterpriseRouter(deps: {
  requireAuth: RequestHandler;
  requireAdmin: RequestHandler;
}) {
  const router = express.Router();

  // ---------------------------------------------------------------------------
  // 1. Currencies & 12-Pair Central FX Engine (/api/v1/* + /api/admin/fx/*)
  // ---------------------------------------------------------------------------
  router.get('/v1/currencies', (_req, res) => {
    return res.json({
      ok: true,
      count: SUPPORTED_CURRENCIES.length,
      currencies: SUPPORTED_CURRENCIES.map((code) => CURRENCY_METADATA[code]),
    });
  });

  router.get('/v1/fx/rates', (req, res) => {
    const fromCurrency = req.query.from ? (String(req.query.from).toUpperCase() as Currency) : undefined;
    const toCurrency = req.query.to ? (String(req.query.to).toUpperCase() as Currency) : undefined;
    const pairs = listFxPairs({ fromCurrency, toCurrency, enabledOnly: true });
    return res.json({
      ok: true,
      count: pairs.length,
      rates: pairs,
      asOfIso: new Date().toISOString(),
    });
  });

  router.post('/v1/fx/quote', (req, res) => {
    try {
      const fromCurrency = String(req.body?.fromCurrency || '').toUpperCase() as Currency;
      const toCurrency = String(req.body?.toCurrency || '').toUpperCase() as Currency;
      const rawMinor = req.body?.amountMinor;
      const amountMinor =
        typeof rawMinor === 'number' && Number.isInteger(rawMinor)
          ? rawMinor
          : toMinorUnits(req.body?.amount ?? 0, fromCurrency);
      const quote = createServerFxQuote({
        fromCurrency,
        toCurrency,
        amountMinor,
        ttlSeconds: Number(req.body?.ttlSeconds || 90),
      });
      return res.json({ ok: true, quote });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر إنشاء عرض سعر الصرف',
      });
    }
  });

  router.post('/v1/fx/convert', deps.requireAuth, (req: AuthReq, res) => {
    try {
      const uid = req.authUser!.uid;
      const quoteId = String(req.body?.quoteId || '').trim();
      let activeQuoteId = quoteId;
      if (!activeQuoteId) {
        const fromCurrency = String(req.body?.fromCurrency || '').toUpperCase() as Currency;
        const toCurrency = String(req.body?.toCurrency || '').toUpperCase() as Currency;
        const amountMinor =
          typeof req.body?.amountMinor === 'number' && Number.isInteger(req.body.amountMinor)
            ? req.body.amountMinor
            : toMinorUnits(req.body?.amount ?? 0, fromCurrency);
        const generated = createServerFxQuote({ fromCurrency, toCurrency, amountMinor });
        activeQuoteId = generated.quoteId;
      }
      const result = consumeServerFxQuote({
        quoteId: activeQuoteId,
        uid,
        referenceNumber: req.body?.referenceNumber ? String(req.body.referenceNumber) : undefined,
      });
      return res.json({ ok: true, ...result });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر تنفيذ عملية الصرف',
      });
    }
  });

  router.get('/v1/fx/history', deps.requireAuth, (req: AuthReq, res) => {
    const uid = req.authUser!.uid;
    return res.json({
      ok: true,
      executions: listRecentFxExecutions(uid, 50),
    });
  });

  router.get('/admin/fx/pairs', deps.requireAdmin, (_req, res) => {
    return res.json({
      ok: true,
      pairs: listFxPairs(),
      recentExecutions: listRecentFxExecutions(undefined, 50),
    });
  });

  router.put('/admin/fx/pairs/:pairId', deps.requireAdmin, (req: AuthReq, res) => {
    try {
      const updated = updateFxPairRate({
        pairId: req.params.pairId,
        buyRate: req.body?.buyRate !== undefined ? Number(req.body.buyRate) : undefined,
        sellRate: req.body?.sellRate !== undefined ? Number(req.body.sellRate) : undefined,
        marketRefRate: req.body?.marketRefRate !== undefined ? Number(req.body.marketRefRate) : undefined,
        spreadBps: req.body?.spreadBps !== undefined ? Number(req.body.spreadBps) : undefined,
        feeMinor: req.body?.feeMinor !== undefined ? Number(req.body.feeMinor) : undefined,
        enabled: typeof req.body?.enabled === 'boolean' ? req.body.enabled : undefined,
        source: req.body?.source,
        reason: req.body?.reason,
        updatedBy: req.authUser?.email || 'admin@alrukn.ps',
      });
      return res.json({ ok: true, pair: updated });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر تحديث زوج العملات',
      });
    }
  });

  router.get('/v1/fx/pair/:base/:quote', (req, res) => {
    const pair = getFxPair(
      String(req.params.base || '').toUpperCase() as Currency,
      String(req.params.quote || '').toUpperCase() as Currency
    );
    if (!pair) return res.status(404).json({ ok: false, error: 'زوج العملات غير موجود' });
    return res.json({ ok: true, pair });
  });

  // ---------------------------------------------------------------------------
  // 2. WebAuthn Biometric Authentication (FaceID / Fingerprint)
  // ---------------------------------------------------------------------------
  router.get('/biometric/credentials', deps.requireAuth, (req: AuthReq, res) => {
    const creds = listUserBiometricCredentials(req.authUser!.uid);
    return res.json({ ok: true, credentials: creds });
  });

  router.post('/biometric/register/options', deps.requireAuth, (req: AuthReq, res) => {
    try {
      const options = createRegistrationOptions({
        uid: req.authUser!.uid,
        email: req.authUser!.email || req.authUser!.uid,
        displayName: String(req.body?.displayName || req.authUser!.name || 'RUKN User'),
        hostHeader: req.headers.host,
      });
      return res.json({ ok: true, options });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر إنشاء تحدي تسجيل البصمة',
      });
    }
  });

  router.post('/biometric/register/verify', deps.requireAuth, (req: AuthReq, res) => {
    try {
      const record = verifyAndStoreRegistration({
        uid: req.authUser!.uid,
        email: req.authUser!.email || req.authUser!.uid,
        credentialId: String(req.body?.credentialId || ''),
        clientDataJSON: String(req.body?.clientDataJSON || ''),
        attestationObject: req.body?.attestationObject ? String(req.body.attestationObject) : undefined,
        publicKeySpkiBase64: req.body?.publicKeySpkiBase64 ? String(req.body.publicKeySpkiBase64) : undefined,
        alg: req.body?.alg ? Number(req.body.alg) : -7,
        deviceLabel: req.body?.deviceLabel ? String(req.body.deviceLabel) : undefined,
        authenticatorType: req.body?.authenticatorType,
      });
      return res.json({
        ok: true,
        credential: {
          credentialId: record.credentialId,
          deviceLabel: record.deviceLabel,
          authenticatorType: record.authenticatorType,
          createdAtIso: record.createdAtIso,
        },
      });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'فشل توثيق البصمة على الخادم',
      });
    }
  });

  router.post('/biometric/auth/options', deps.requireAuth, (req: AuthReq, res) => {
    try {
      const options = createAuthenticationOptions({
        uid: req.authUser!.uid,
        purpose: req.body?.purpose === 'LOGIN' ? 'LOGIN' : 'TX_CONFIRM',
        hostHeader: req.headers.host,
        txSummary: req.body?.txSummary ? String(req.body.txSummary) : undefined,
      });
      return res.json({ ok: true, options });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر طلب التحقق البيومتري',
      });
    }
  });

  router.post('/biometric/auth/verify', deps.requireAuth, (req: AuthReq, res) => {
    try {
      const verified = verifyBiometricAssertion({
        uid: req.authUser!.uid,
        credentialId: String(req.body?.credentialId || ''),
        clientDataJSON: String(req.body?.clientDataJSON || ''),
        authenticatorData: String(req.body?.authenticatorData || ''),
        signature: String(req.body?.signature || ''),
      });
      return res.json({ ok: true, ...verified });
    } catch (err) {
      return res.status(401).json({
        ok: false,
        error: err instanceof Error ? err.message : 'فشل التحقق من التوقيع البيومتري',
      });
    }
  });

  router.delete('/biometric/credentials/:credentialId', deps.requireAuth, (req: AuthReq, res) => {
    const removed = revokeUserBiometricCredential(req.authUser!.uid, req.params.credentialId);
    if (!removed) {
      return res.status(404).json({ ok: false, error: 'معرف البصمة غير موجود' });
    }
    return res.json({ ok: true, removed: true });
  });

  // ---------------------------------------------------------------------------
  // 3. Providers Directory & Centralized 15-Field Vault
  // ---------------------------------------------------------------------------
  router.get('/v1/providers', (req, res) => {
    const search = req.query.search ? String(req.query.search) : undefined;
    const country = req.query.country ? (String(req.query.country).toUpperCase() as 'PS' | 'EG' | 'INTL') : undefined;
    const currency = req.query.currency ? (String(req.query.currency).toUpperCase() as Currency) : undefined;
    const list = listProvidersDirectory({ search, country, currency });
    return res.json({
      ok: true,
      count: list.length,
      providers: list,
    });
  });

  router.get('/v1/providers/:providerId', (req, res) => {
    const found = listProvidersDirectory().find((p) => p.providerId === req.params.providerId);
    if (!found) return res.status(404).json({ ok: false, error: 'مزود الخدمة غير موجود' });
    return res.json({ ok: true, provider: found });
  });

  router.get('/v1/providers/:providerId/health', (req, res) => {
    const found = listProvidersDirectory().find((p) => p.providerId === req.params.providerId);
    if (!found) return res.status(404).json({ ok: false, error: 'مزود الخدمة غير موجود' });
    return res.json({
      ok: found.connectionStatus === 'ACTIVE',
      providerId: found.providerId,
      connectionStatus: found.connectionStatus,
      agreementStatus: found.agreementStatus,
      missingRequirements: found.missingRequirements,
      supportedCurrencies: found.supportedCurrencies,
      checkedAtIso: new Date().toISOString(),
    });
  });

  router.post('/admin/providers', deps.requireAdmin, (req: AuthReq, res) => {
    try {
      const created = registerCustomProvider({
        code: String(req.body?.code || ''),
        nameAr: String(req.body?.nameAr || ''),
        nameEn: String(req.body?.nameEn || ''),
        country: (req.body?.country || 'PS') as 'PS' | 'EG' | 'INTL',
        category: req.body?.category || 'CUSTOM',
        supportedCurrencies: Array.isArray(req.body?.supportedCurrencies)
          ? req.body.supportedCurrencies
          : ['ILS'],
        baseUrl: req.body?.baseUrl,
        authScheme: req.body?.authScheme,
        notesAr: req.body?.notesAr,
        actor: req.authUser?.email || 'admin@alrukn.ps',
      });
      return res.status(201).json({ ok: true, provider: created });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر إضافة مزود الخدمة',
      });
    }
  });

  router.post('/admin/providers/:providerId/secrets', deps.requireAdmin, (req: AuthReq, res) => {
    try {
      const entries = req.body?.secrets as Record<string, string> | undefined;
      const singleKey = req.body?.fieldKey as SecretFieldKey | undefined;
      const singleValue = req.body?.value as string | undefined;
      const expiresAtIso = req.body?.expiresAtIso ? String(req.body.expiresAtIso) : undefined;
      const actor = req.authUser?.email || 'admin@alrukn.ps';

      const updated: ReturnType<typeof upsertProviderSecretField>[] = [];
      if (singleKey && singleValue) {
        updated.push(
          upsertProviderSecretField({
            providerId: req.params.providerId,
            fieldKey: singleKey,
            value: singleValue,
            expiresAtIso,
            actor,
          })
        );
      } else if (entries && typeof entries === 'object') {
        for (const [k, v] of Object.entries(entries)) {
          if (String(v || '').trim()) {
            updated.push(
              upsertProviderSecretField({
                providerId: req.params.providerId,
                fieldKey: k as SecretFieldKey,
                value: String(v),
                expiresAtIso,
                actor,
              })
            );
          }
        }
      }
      if (updated.length === 0) {
        return res.status(400).json({ ok: false, error: 'لم يتم إرسال أي حقل غير فارغ لحفظه' });
      }
      return res.json({ ok: true, updated });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر حفظ المفاتيح في الخزينة',
      });
    }
  });

  router.get('/admin/providers/vault-audit', deps.requireAdmin, (_req, res) => {
    return res.json({ ok: true, audit: listProviderVaultAudit(60) });
  });

  // ---------------------------------------------------------------------------
  // 4. Phone Validation (PS +970/+972 & EG +20), Fee Engine, Deposits, Digital Cards
  // ---------------------------------------------------------------------------
  router.post('/v1/accounts/validate-phone', (req, res) => {
    const phone = String(req.body?.phone || '');
    const countryCode = (req.body?.countryCode || 'PS') as 'PS' | 'EG' | '+970' | '+972' | '+20';
    const result = validatePhoneByCountry(phone, countryCode);
    if (!result.valid) {
      return res.status(400).json({ ok: false, ...result });
    }
    return res.json({ ok: true, ...result });
  });

  router.post('/v1/fees/calculate', (req, res) => {
    try {
      const currency = String(req.body?.currency || 'ILS').toUpperCase() as Currency;
      if (!SUPPORTED_CURRENCIES.includes(currency)) {
        return res.status(400).json({ ok: false, error: 'عملة غير مدعومة' });
      }
      const operationType = (req.body?.operationType || 'P2P_TRANSFER') as
        | 'P2P_TRANSFER'
        | 'IPS_TRANSFER'
        | 'FX_CONVERSION'
        | 'DEPOSIT'
        | 'WITHDRAWAL'
        | 'MERCHANT_PAYMENT';
      const amountMinor =
        typeof req.body?.amountMinor === 'number' && Number.isInteger(req.body.amountMinor)
          ? req.body.amountMinor
          : toMinorUnits(req.body?.amount ?? 0, currency);
      const calc = computeServerFee({
        operationType,
        currency,
        amountMinor,
        over3000IlsFlatFeeMinor: Number(req.body?.over3000IlsFlatFeeMinor || 1000),
      });
      return res.json({ ok: calc.allowed, ...calc });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر احتساب الرسوم',
      });
    }
  });

  router.get('/admin/fees/rules', deps.requireAdmin, (_req, res) => {
    return res.json({ ok: true, rules: listServerFeeRules() });
  });

  router.post('/admin/fees/rules', deps.requireAdmin, (req: AuthReq, res) => {
    try {
      const rule = upsertServerFeeRule({
        ruleId: req.body?.ruleId,
        operationType: req.body?.operationType || 'P2P_TRANSFER',
        currency: (req.body?.currency || 'ILS') as Currency,
        feeType: req.body?.feeType || 'TIERED_EXTRA',
        fixedMinor: Number(req.body?.fixedMinor || 0),
        percentBps: Number(req.body?.percentBps || 0),
        minFeeMinor: Number(req.body?.minFeeMinor || 0),
        maxFeeMinor: Number(req.body?.maxFeeMinor || 0),
        enabled: req.body?.enabled !== false,
        updatedBy: req.authUser?.email || 'admin@alrukn.ps',
      });
      return res.json({ ok: true, rule });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر تحديث قاعدة الرسوم',
      });
    }
  });

  // Experimental Masked Digital Cards (explicitly non-PAN internal module)
  router.get('/v1/digital-cards', deps.requireAuth, (req: AuthReq, res) => {
    return res.json({
      ok: true,
      experimental: true,
      cards: listExperimentalDigitalCards(req.authUser!.uid),
    });
  });

  router.post('/v1/digital-cards', deps.requireAuth, (req: AuthReq, res) => {
    try {
      const card = issueExperimentalDigitalCard({
        uid: req.authUser!.uid,
        holderName: String(req.body?.holderName || req.authUser!.name || 'RUKN Citizen'),
        currency: (req.body?.currency || 'ILS') as Currency,
        monthlyLimitMinor: Number(req.body?.monthlyLimitMinor || 100000),
      });
      return res.status(201).json({ ok: true, card });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر إنشاء البطاقة الرقمية التجريبية',
      });
    }
  });

  router.post('/v1/digital-cards/:cardId/toggle', deps.requireAuth, (req: AuthReq, res) => {
    try {
      const card = toggleExperimentalCardStatus(req.params.cardId, req.authUser!.uid);
      return res.json({ ok: true, card });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر تغيير حالة البطاقة',
      });
    }
  });

  // Unified Deposit Orders
  router.get('/v1/deposits', deps.requireAuth, (req: AuthReq, res) => {
    return res.json({ ok: true, deposits: listDepositOrders(req.authUser!.uid) });
  });

  router.post('/v1/deposits', deps.requireAuth, (req: AuthReq, res) => {
    try {
      const currency = String(req.body?.currency || 'ILS').toUpperCase() as Currency;
      const amountMinor =
        typeof req.body?.amountMinor === 'number' && Number.isInteger(req.body.amountMinor)
          ? req.body.amountMinor
          : toMinorUnits(req.body?.amount ?? 0, currency);
      const order = createDepositOrder({
        uid: req.authUser!.uid,
        customerName: String(req.body?.customerName || req.authUser!.name || 'Citizen'),
        channel: req.body?.channel || 'BANK_TRANSFER',
        currency,
        amountMinor,
        proofRef: req.body?.proofRef ? String(req.body.proofRef) : undefined,
      });
      return res.status(201).json({ ok: true, deposit: order });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر إنشاء طلب الإيداع',
      });
    }
  });

  router.get('/admin/deposits', deps.requireAdmin, (_req, res) => {
    return res.json({ ok: true, deposits: listDepositOrders() });
  });

  router.post('/admin/deposits/:depositId/review', deps.requireAdmin, (req: AuthReq, res) => {
    try {
      const decision = req.body?.decision === 'REJECTED' ? 'REJECTED' : 'APPROVED';
      const order = reviewDepositOrder({
        depositId: req.params.depositId,
        decision,
        actor: req.authUser?.email || 'admin@alrukn.ps',
      });
      return res.json({ ok: true, deposit: order });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر مراجعة طلب الإيداع',
      });
    }
  });

  // Provider Webhook Events Log
  router.get('/v1/webhooks/provider-events', deps.requireAdmin, (_req, res) => {
    return res.json({ ok: true, events: listProviderWebhookEvents(80) });
  });

  router.post('/v1/webhooks/provider-events', (req, res) => {
    const evt = recordProviderWebhookEvent({
      providerId: String(req.body?.providerId || 'unknown'),
      eventType: String(req.body?.eventType || 'provider.event'),
      reference: String(req.body?.reference || ''),
      status: String(req.body?.status || 'RECEIVED'),
      payloadPreview: JSON.stringify(req.body || {}),
    });
    return res.status(202).json({ ok: true, event: evt });
  });

  return router;
}
