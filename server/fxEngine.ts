import fs from 'node:fs';
import path from 'node:path';
import {
  Currency,
  SUPPORTED_CURRENCIES,
  calculateFxQuote,
  getMinorScale,
} from '../src/lib/ledgerEngine.js';

export interface FxRateHistoryEntry {
  updatedAtIso: string;
  updatedBy: string;
  buyRate: number;
  sellRate: number;
  marketRefRate: number;
  spreadBps: number;
  feeMinor: number;
  source: string;
  reason?: string;
}

export interface FxPairRecord {
  pairId: string; // e.g. 'ILS_EGP'
  baseCurrency: Currency;
  quoteCurrency: Currency;
  buyRate: number; // Applied when user sells baseCurrency to get quoteCurrency
  sellRate: number; // Informational counter-rate
  marketRefRate: number;
  spreadBps: number;
  feeMinor: number; // Fee in baseCurrency minor units
  source: 'CENTRAL_TREASURY' | 'MARKET_FEED' | 'ADMIN_OVERRIDE';
  effectiveAtIso: string;
  expiresAtIso: string;
  enabled: boolean;
  updatedBy: string;
  updatedAtIso: string;
  history: FxRateHistoryEntry[];
}

export interface FxQuoteLockRecord {
  quoteId: string;
  pairId: string;
  fromCurrency: Currency;
  toCurrency: Currency;
  amountMinor: number;
  feeMinor: number;
  totalDebitMinor: number;
  targetCreditMinor: number;
  appliedRate: number;
  marketRefRate: number;
  spreadBps: number;
  spreadRevenueIlsMinor: number;
  rateSnapshot: string;
  createdAtIso: string;
  expiresAtIso: string;
  consumed: boolean;
  consumedTxRef?: string;
}

export interface FxExecutionRecord {
  conversionId: string;
  quoteId: string;
  referenceNumber: string;
  uid: string;
  fromCurrency: Currency;
  toCurrency: Currency;
  sourceDebitMinor: number;
  feeMinor: number;
  totalDebitMinor: number;
  targetCreditMinor: number;
  appliedRate: number;
  spreadBps: number;
  status: 'COMPLETED';
  executedAtIso: string;
}

interface FxEngineStore {
  version: number;
  pairs: Record<string, FxPairRecord>;
  quotes: Record<string, FxQuoteLockRecord>;
  executions: FxExecutionRecord[];
}

const FX_STORE_PATH = '/tmp/rukn_fx_engine_v1.json';

// Canonical reference value of 1 currency unit in ILS
const DEFAULT_ILS_PER_UNIT: Record<Currency, number> = {
  ILS: 1.0,
  USD: 3.65,
  JOD: 5.15,
  EGP: 0.072,
};

function roundRate(v: number): number {
  if (!Number.isFinite(v) || v <= 0) return 0;
  return Number(v.toFixed(6));
}

function buildDefaultPairs(): Record<string, FxPairRecord> {
  const now = new Date().toISOString();
  const expires = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  const pairs: Record<string, FxPairRecord> = {};

  for (const base of SUPPORTED_CURRENCIES) {
    for (const quote of SUPPORTED_CURRENCIES) {
      if (base === quote) continue;
      const pairId = `${base}_${quote}`;
      const marketRefRate = roundRate(DEFAULT_ILS_PER_UNIT[base] / DEFAULT_ILS_PER_UNIT[quote]);
      const spreadBps = 50; // 0.50% standard institutional spread
      const buyRate = roundRate(marketRefRate * (1 - spreadBps / 10000));
      const sellRate = roundRate(marketRefRate * (1 + spreadBps / 10000));
      pairs[pairId] = {
        pairId,
        baseCurrency: base,
        quoteCurrency: quote,
        buyRate,
        sellRate,
        marketRefRate,
        spreadBps,
        feeMinor: 0,
        source: 'CENTRAL_TREASURY',
        effectiveAtIso: now,
        expiresAtIso: expires,
        enabled: true,
        updatedBy: 'system@alrukn.ps',
        updatedAtIso: now,
        history: [
          {
            updatedAtIso: now,
            updatedBy: 'system@alrukn.ps',
            buyRate,
            sellRate,
            marketRefRate,
            spreadBps,
            feeMinor: 0,
            source: 'CENTRAL_TREASURY',
            reason: 'Initial RUKN 2027 12-pair central rate seed',
          },
        ],
      };
    }
  }
  return pairs;
}

function loadStore(): FxEngineStore {
  try {
    if (fs.existsSync(FX_STORE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(FX_STORE_PATH, 'utf8')) as FxEngineStore;
      if (parsed && parsed.pairs) {
        const defaults = buildDefaultPairs();
        for (const [k, v] of Object.entries(defaults)) {
          if (!parsed.pairs[k]) parsed.pairs[k] = v;
        }
        return {
          version: parsed.version || 1,
          pairs: parsed.pairs,
          quotes: parsed.quotes || {},
          executions: Array.isArray(parsed.executions) ? parsed.executions : [],
        };
      }
    }
  } catch {
    // fall through to seed
  }
  const fresh: FxEngineStore = {
    version: 1,
    pairs: buildDefaultPairs(),
    quotes: {},
    executions: [],
  };
  saveStore(fresh);
  return fresh;
}

function saveStore(store: FxEngineStore): void {
  try {
    fs.mkdirSync(path.dirname(FX_STORE_PATH), { recursive: true });
    // Prune expired quotes older than 1 hour
    const cutoff = Date.now() - 3600_000;
    for (const [id, q] of Object.entries(store.quotes)) {
      if (new Date(q.expiresAtIso).getTime() < cutoff && !q.consumed) {
        delete store.quotes[id];
      }
    }
    store.executions = store.executions.slice(-500);
    fs.writeFileSync(FX_STORE_PATH, JSON.stringify(store, null, 2), 'utf8');
  } catch {
    // ignore storage write failures in read-only edge envs
  }
}

export function listFxPairs(filters?: {
  fromCurrency?: Currency;
  toCurrency?: Currency;
  enabledOnly?: boolean;
}): FxPairRecord[] {
  const store = loadStore();
  return Object.values(store.pairs)
    .filter((p) => {
      if (filters?.enabledOnly && !p.enabled) return false;
      if (filters?.fromCurrency && p.baseCurrency !== filters.fromCurrency) return false;
      if (filters?.toCurrency && p.quoteCurrency !== filters.toCurrency) return false;
      return true;
    })
    .sort((a, b) => a.pairId.localeCompare(b.pairId));
}

export function getFxPair(base: Currency, quote: Currency): FxPairRecord | null {
  const store = loadStore();
  return store.pairs[`${base}_${quote}`] || null;
}

export function updateFxPairRate(params: {
  pairId: string;
  buyRate?: number;
  sellRate?: number;
  marketRefRate?: number;
  spreadBps?: number;
  feeMinor?: number;
  enabled?: boolean;
  source?: 'CENTRAL_TREASURY' | 'MARKET_FEED' | 'ADMIN_OVERRIDE';
  reason?: string;
  updatedBy: string;
}): FxPairRecord {
  const store = loadStore();
  const key = params.pairId.toUpperCase();
  const existing = store.pairs[key];
  if (!existing) {
    throw new Error(`زوج العملات غير موجود: ${params.pairId}`);
  }

  const nextMarketRef =
    typeof params.marketRefRate === 'number' && params.marketRefRate > 0
      ? roundRate(params.marketRefRate)
      : existing.marketRefRate;
  const nextSpread =
    typeof params.spreadBps === 'number' && params.spreadBps >= 0 && params.spreadBps <= 1000
      ? Math.trunc(params.spreadBps)
      : existing.spreadBps;
  const nextBuyRate =
    typeof params.buyRate === 'number' && params.buyRate > 0
      ? roundRate(params.buyRate)
      : roundRate(nextMarketRef * (1 - nextSpread / 10000));
  const nextSellRate =
    typeof params.sellRate === 'number' && params.sellRate > 0
      ? roundRate(params.sellRate)
      : roundRate(nextMarketRef * (1 + nextSpread / 10000));
  const nextFeeMinor =
    typeof params.feeMinor === 'number' && params.feeMinor >= 0
      ? Math.trunc(params.feeMinor)
      : existing.feeMinor;
  const now = new Date().toISOString();
  const nextExpires = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

  const updated: FxPairRecord = {
    ...existing,
    buyRate: nextBuyRate,
    sellRate: nextSellRate,
    marketRefRate: nextMarketRef,
    spreadBps: nextSpread,
    feeMinor: nextFeeMinor,
    enabled: typeof params.enabled === 'boolean' ? params.enabled : existing.enabled,
    source: params.source || 'ADMIN_OVERRIDE',
    effectiveAtIso: now,
    expiresAtIso: nextExpires,
    updatedBy: params.updatedBy,
    updatedAtIso: now,
    history: [
      {
        updatedAtIso: now,
        updatedBy: params.updatedBy,
        buyRate: nextBuyRate,
        sellRate: nextSellRate,
        marketRefRate: nextMarketRef,
        spreadBps: nextSpread,
        feeMinor: nextFeeMinor,
        source: params.source || 'ADMIN_OVERRIDE',
        reason: params.reason || 'Admin FX desk rate adjustment',
      },
      ...existing.history,
    ].slice(0, 30),
  };

  store.pairs[key] = updated;
  saveStore(store);
  return updated;
}

export function createServerFxQuote(params: {
  fromCurrency: Currency;
  toCurrency: Currency;
  amountMinor: number;
  ttlSeconds?: number;
}): FxQuoteLockRecord {
  if (!SUPPORTED_CURRENCIES.includes(params.fromCurrency) || !SUPPORTED_CURRENCIES.includes(params.toCurrency)) {
    throw new Error('العملة المطلوبة غير مدعومة في محرك الصرف');
  }
  if (params.fromCurrency === params.toCurrency) {
    throw new Error('لا يمكن إنشاء عرض سعر لصرف العملة لنفسها');
  }
  if (!Number.isInteger(params.amountMinor) || params.amountMinor <= 0) {
    throw new Error('مبلغ الصرف يجب أن يكون عدداً صحيحاً بالوحدات الصغرى وأكبر من صفر');
  }

  const store = loadStore();
  const pairId = `${params.fromCurrency}_${params.toCurrency}`;
  const pair = store.pairs[pairId];
  if (!pair || !pair.enabled) {
    throw new Error(`زوج الصرف ${params.fromCurrency}/${params.toCurrency} متوقف حالياً`);
  }

  const usdIlsPair = store.pairs['USD_ILS'];
  const jodIlsPair = store.pairs['JOD_ILS'];
  const egpIlsPair = store.pairs['EGP_ILS'];

  const usdToIls = usdIlsPair?.marketRefRate || DEFAULT_ILS_PER_UNIT.USD;
  const jodToIls = jodIlsPair?.marketRefRate || DEFAULT_ILS_PER_UNIT.JOD;
  const egpToIls = egpIlsPair?.marketRefRate || DEFAULT_ILS_PER_UNIT.EGP;

  const baseQuote = calculateFxQuote({
    amountMinor: params.amountMinor,
    fromCurrency: params.fromCurrency,
    toCurrency: params.toCurrency,
    usdToIls,
    jodToIls,
    egpToIls,
    pairRateOverride: pair.marketRefRate,
    spreadBps: pair.spreadBps,
  });

  if (!baseQuote.allowed) {
    throw new Error(baseQuote.reason || 'تعذر احتساب عرض الصرف');
  }

  // If admin explicitly customized buyRate away from midRate*(1-spread), honor buyRate safely
  const standardEffective = roundRate(pair.marketRefRate * (1 - pair.spreadBps / 10000));
  let finalAppliedRate = baseQuote.effectiveRate;
  let targetCreditMinor = baseQuote.targetCreditMinor;

  if (Math.abs(pair.buyRate - standardEffective) > 1e-6) {
    finalAppliedRate = pair.buyRate;
    const sourceMajor = params.amountMinor / getMinorScale(params.fromCurrency);
    targetCreditMinor = Math.floor(sourceMajor * finalAppliedRate * getMinorScale(params.toCurrency) + 1e-6);
  }

  if (targetCreditMinor <= 0) {
    throw new Error('المبلغ أقل من الحد الأدنى القابل للتحويل بهذا السعر');
  }

  const ttlMs = Math.max(30, Math.min(300, params.ttlSeconds ?? 90)) * 1000;
  const now = Date.now();
  const quoteId = `FXQ-${now}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;

  const record: FxQuoteLockRecord = {
    quoteId,
    pairId,
    fromCurrency: params.fromCurrency,
    toCurrency: params.toCurrency,
    amountMinor: params.amountMinor,
    feeMinor: pair.feeMinor,
    totalDebitMinor: params.amountMinor + pair.feeMinor,
    targetCreditMinor,
    appliedRate: roundRate(finalAppliedRate),
    marketRefRate: pair.marketRefRate,
    spreadBps: pair.spreadBps,
    spreadRevenueIlsMinor: baseQuote.spreadRevenueIlsMinor,
    rateSnapshot: `FX|${pairId}|RATE=${finalAppliedRate}|SPREAD=${pair.spreadBps}bps|FEE=${pair.feeMinor}`,
    createdAtIso: new Date(now).toISOString(),
    expiresAtIso: new Date(now + ttlMs).toISOString(),
    consumed: false,
  };

  store.quotes[quoteId] = record;
  saveStore(store);
  return record;
}

export function consumeServerFxQuote(params: {
  quoteId: string;
  uid: string;
  referenceNumber?: string;
}): {
  quote: FxQuoteLockRecord;
  execution: FxExecutionRecord;
} {
  const store = loadStore();
  const q = store.quotes[params.quoteId];
  if (!q) {
    throw new Error('رمز عرض السعر (quoteId) غير موجود');
  }
  if (q.consumed) {
    throw new Error('تم استخدام عرض السعر هذا مسبقاً');
  }
  if (new Date(q.expiresAtIso).getTime() < Date.now()) {
    throw new Error('انتهت صلاحية عرض السعر — يرجى تحديث السعر قبل التنفيذ');
  }

  const ref = params.referenceNumber || `FX-${Date.now().toString(36).toUpperCase()}`;
  const conversionId = `fxc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  q.consumed = true;
  q.consumedTxRef = ref;

  const execution: FxExecutionRecord = {
    conversionId,
    quoteId: q.quoteId,
    referenceNumber: ref,
    uid: params.uid,
    fromCurrency: q.fromCurrency,
    toCurrency: q.toCurrency,
    sourceDebitMinor: q.amountMinor,
    feeMinor: q.feeMinor,
    totalDebitMinor: q.totalDebitMinor,
    targetCreditMinor: q.targetCreditMinor,
    appliedRate: q.appliedRate,
    spreadBps: q.spreadBps,
    status: 'COMPLETED',
    executedAtIso: new Date().toISOString(),
  };

  store.executions.push(execution);
  saveStore(store);
  return { quote: q, execution };
}

export function listRecentFxExecutions(uid?: string, limitCount = 50): FxExecutionRecord[] {
  const store = loadStore();
  const rows = uid ? store.executions.filter((e) => e.uid === uid) : store.executions;
  return rows.slice(-limitCount).reverse();
}
