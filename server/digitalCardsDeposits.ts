import fs from 'node:fs';
import path from 'node:path';
import { Currency, calculateTransferFee } from '../src/lib/ledgerEngine.js';

export interface ServerFeeRuleRecord {
  ruleId: string;
  operationType: 'P2P_TRANSFER' | 'IPS_TRANSFER' | 'FX_CONVERSION' | 'DEPOSIT' | 'WITHDRAWAL' | 'MERCHANT_PAYMENT';
  currency: Currency;
  feeType: 'TIERED_EXTRA' | 'FIXED' | 'PERCENTAGE_BPS' | 'ZERO';
  fixedMinor: number;
  percentBps: number;
  minFeeMinor: number;
  maxFeeMinor: number;
  enabled: boolean;
  updatedBy: string;
  updatedAtIso: string;
}

export interface ExperimentalDigitalCardRecord {
  cardId: string;
  uid: string;
  holderName: string;
  currency: Currency;
  maskedIdentifier: string; // e.g. RKN-VCARD-****-4821 (NO fake PANs!)
  monthlyLimitMinor: number;
  spentMinor: number;
  status: 'EXPERIMENTAL_ACTIVE' | 'FROZEN' | 'ADMIN_ONLY_PENDING';
  issuerDisclaimer: string;
  createdAtIso: string;
}

export interface UnifiedDepositOrderRecord {
  depositId: string;
  referenceNumber: string;
  uid: string;
  customerName: string;
  channel: 'BANK_TRANSFER' | 'CASH_AGENT' | 'PALPAY_TOPUP' | 'ADMIN_TREASURY';
  currency: Currency;
  amountMinor: number;
  feeMinor: number;
  netCreditMinor: number;
  status: 'PENDING_VERIFICATION' | 'APPROVED' | 'REJECTED';
  proofRef?: string;
  createdAtIso: string;
  reviewedAtIso?: string;
  reviewedBy?: string;
}

interface DigitalCardsAndOpsStore {
  feeRules: ServerFeeRuleRecord[];
  digitalCards: ExperimentalDigitalCardRecord[];
  deposits: UnifiedDepositOrderRecord[];
  providerWebhookEvents: Array<{
    eventId: string;
    providerId: string;
    eventType: string;
    reference: string;
    status: string;
    payloadPreview: string;
    receivedAtIso: string;
  }>;
}

const OPS_STORE_PATH = '/tmp/rukn_enterprise_ops_v1.json';

function defaultFeeRules(): ServerFeeRuleRecord[] {
  const now = new Date().toISOString();
  const base: ServerFeeRuleRecord[] = [
    {
      ruleId: 'fee_p2p_ils',
      operationType: 'P2P_TRANSFER',
      currency: 'ILS',
      feeType: 'TIERED_EXTRA',
      fixedMinor: 0,
      percentBps: 0,
      minFeeMinor: 50,
      maxFeeMinor: 1000,
      enabled: true,
      updatedBy: 'system@alrukn.ps',
      updatedAtIso: now,
    },
    {
      ruleId: 'fee_p2p_usd',
      operationType: 'P2P_TRANSFER',
      currency: 'USD',
      feeType: 'TIERED_EXTRA',
      fixedMinor: 0,
      percentBps: 0,
      minFeeMinor: 50,
      maxFeeMinor: 200,
      enabled: true,
      updatedBy: 'system@alrukn.ps',
      updatedAtIso: now,
    },
    {
      ruleId: 'fee_p2p_jod',
      operationType: 'P2P_TRANSFER',
      currency: 'JOD',
      feeType: 'TIERED_EXTRA',
      fixedMinor: 0,
      percentBps: 0,
      minFeeMinor: 350,
      maxFeeMinor: 1500,
      enabled: true,
      updatedBy: 'system@alrukn.ps',
      updatedAtIso: now,
    },
    {
      ruleId: 'fee_p2p_egp',
      operationType: 'P2P_TRANSFER',
      currency: 'EGP',
      feeType: 'TIERED_EXTRA',
      fixedMinor: 0,
      percentBps: 0,
      minFeeMinor: 100,
      maxFeeMinor: 1000,
      enabled: true,
      updatedBy: 'system@alrukn.ps',
      updatedAtIso: now,
    },
    {
      ruleId: 'fee_ips_ils',
      operationType: 'IPS_TRANSFER',
      currency: 'ILS',
      feeType: 'FIXED',
      fixedMinor: 200,
      percentBps: 0,
      minFeeMinor: 200,
      maxFeeMinor: 500,
      enabled: true,
      updatedBy: 'system@alrukn.ps',
      updatedAtIso: now,
    },
    {
      ruleId: 'fee_deposit_zero',
      operationType: 'DEPOSIT',
      currency: 'ILS',
      feeType: 'ZERO',
      fixedMinor: 0,
      percentBps: 0,
      minFeeMinor: 0,
      maxFeeMinor: 0,
      enabled: true,
      updatedBy: 'system@alrukn.ps',
      updatedAtIso: now,
    },
    {
      ruleId: 'fee_withdraw_zero',
      operationType: 'WITHDRAWAL',
      currency: 'ILS',
      feeType: 'ZERO',
      fixedMinor: 0,
      percentBps: 0,
      minFeeMinor: 0,
      maxFeeMinor: 0,
      enabled: true,
      updatedBy: 'system@alrukn.ps',
      updatedAtIso: now,
    },
  ];
  return base;
}

function loadOpsStore(): DigitalCardsAndOpsStore {
  try {
    if (fs.existsSync(OPS_STORE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(OPS_STORE_PATH, 'utf8')) as DigitalCardsAndOpsStore;
      return {
        feeRules: Array.isArray(parsed.feeRules) && parsed.feeRules.length ? parsed.feeRules : defaultFeeRules(),
        digitalCards: Array.isArray(parsed.digitalCards) ? parsed.digitalCards : [],
        deposits: Array.isArray(parsed.deposits) ? parsed.deposits : [],
        providerWebhookEvents: Array.isArray(parsed.providerWebhookEvents) ? parsed.providerWebhookEvents : [],
      };
    }
  } catch {
    // fallback
  }
  const fresh: DigitalCardsAndOpsStore = {
    feeRules: defaultFeeRules(),
    digitalCards: [],
    deposits: [],
    providerWebhookEvents: [],
  };
  saveOpsStore(fresh);
  return fresh;
}

function saveOpsStore(store: DigitalCardsAndOpsStore): void {
  try {
    fs.mkdirSync(path.dirname(OPS_STORE_PATH), { recursive: true });
    store.deposits = store.deposits.slice(-300);
    store.providerWebhookEvents = store.providerWebhookEvents.slice(-300);
    fs.writeFileSync(OPS_STORE_PATH, JSON.stringify(store, null, 2), 'utf8');
  } catch {
    // ignore read-only error
  }
}

export function listServerFeeRules(): ServerFeeRuleRecord[] {
  return loadOpsStore().feeRules;
}

export function upsertServerFeeRule(params: {
  ruleId?: string;
  operationType: ServerFeeRuleRecord['operationType'];
  currency: Currency;
  feeType: ServerFeeRuleRecord['feeType'];
  fixedMinor: number;
  percentBps: number;
  minFeeMinor: number;
  maxFeeMinor: number;
  enabled: boolean;
  updatedBy: string;
}): ServerFeeRuleRecord {
  const store = loadOpsStore();
  const id = params.ruleId || `fee_${params.operationType.toLowerCase()}_${params.currency.toLowerCase()}`;
  const record: ServerFeeRuleRecord = {
    ruleId: id,
    operationType: params.operationType,
    currency: params.currency,
    feeType: params.feeType,
    fixedMinor: Math.max(0, Math.trunc(params.fixedMinor)),
    percentBps: Math.max(0, Math.min(1000, Math.trunc(params.percentBps))),
    minFeeMinor: Math.max(0, Math.trunc(params.minFeeMinor)),
    maxFeeMinor: Math.max(0, Math.trunc(params.maxFeeMinor)),
    enabled: params.enabled,
    updatedBy: params.updatedBy,
    updatedAtIso: new Date().toISOString(),
  };
  const idx = store.feeRules.findIndex((r) => r.ruleId === id);
  if (idx >= 0) store.feeRules[idx] = record;
  else store.feeRules.push(record);
  saveOpsStore(store);
  return record;
}

export function computeServerFee(params: {
  operationType: ServerFeeRuleRecord['operationType'];
  currency: Currency;
  amountMinor: number;
  over3000IlsFlatFeeMinor?: number;
}): {
  allowed: boolean;
  feeMinor: number;
  totalDebitMinor: number;
  recipientCreditMinor: number;
  feeRuleSnapshot: string;
  reason?: string;
} {
  const store = loadOpsStore();
  const rule = store.feeRules.find(
    (r) => r.enabled && r.operationType === params.operationType && r.currency === params.currency
  );
  if (rule) {
    if (rule.feeType === 'ZERO') {
      return {
        allowed: params.amountMinor > 0,
        feeMinor: 0,
        totalDebitMinor: params.amountMinor,
        recipientCreditMinor: params.amountMinor,
        feeRuleSnapshot: `ZERO|${rule.ruleId}`,
      };
    }
    if (rule.feeType === 'FIXED') {
      return {
        allowed: params.amountMinor > 0,
        feeMinor: rule.fixedMinor,
        totalDebitMinor: params.amountMinor + rule.fixedMinor,
        recipientCreditMinor: params.amountMinor,
        feeRuleSnapshot: `FIXED|${rule.ruleId}:${rule.fixedMinor}`,
      };
    }
    if (rule.feeType === 'PERCENTAGE_BPS') {
      const raw = Math.round((params.amountMinor * rule.percentBps) / 10000);
      const bounded = Math.max(
        rule.minFeeMinor,
        rule.maxFeeMinor > 0 ? Math.min(rule.maxFeeMinor, raw) : raw
      );
      return {
        allowed: params.amountMinor > 0,
        feeMinor: bounded,
        totalDebitMinor: params.amountMinor + bounded,
        recipientCreditMinor: params.amountMinor,
        feeRuleSnapshot: `BPS|${rule.ruleId}:${rule.percentBps}bps`,
      };
    }
  }
  return calculateTransferFee(params.amountMinor, params.currency, params.over3000IlsFlatFeeMinor ?? 1000);
}

export function listExperimentalDigitalCards(uid?: string): ExperimentalDigitalCardRecord[] {
  const store = loadOpsStore();
  return uid ? store.digitalCards.filter((c) => c.uid === uid) : store.digitalCards;
}

/**
 * Creates a strictly masked administrative/experimental virtual wallet voucher record.
 * NEVER generates real Visa/Mastercard PANs, CVVs, or trackable card numbers.
 */
export function issueExperimentalDigitalCard(params: {
  uid: string;
  holderName: string;
  currency: Currency;
  monthlyLimitMinor: number;
}): ExperimentalDigitalCardRecord {
  const store = loadOpsStore();
  const suffix = String(Math.floor(1000 + Math.random() * 9000));
  const record: ExperimentalDigitalCardRecord = {
    cardId: `vc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    uid: params.uid,
    holderName: params.holderName.slice(0, 80),
    currency: params.currency,
    maskedIdentifier: `RKN-VCARD-****-${suffix}`,
    monthlyLimitMinor: Math.max(1000, Math.trunc(params.monthlyLimitMinor)),
    spentMinor: 0,
    status: 'ADMIN_ONLY_PENDING',
    issuerDisclaimer:
      'وحدة تجريبية/إدارية داخلية مقنّعة فقط — لا تصدر أرقام بطاقات حقيقية (PAN) دون ترخيص مُصدر بطاقات رسمي.',
    createdAtIso: new Date().toISOString(),
  };
  store.digitalCards.push(record);
  saveOpsStore(store);
  return record;
}

export function toggleExperimentalCardStatus(cardId: string, uid?: string): ExperimentalDigitalCardRecord {
  const store = loadOpsStore();
  const card = store.digitalCards.find((c) => c.cardId === cardId && (!uid || c.uid === uid));
  if (!card) throw new Error('البطاقة غير موجودة');
  card.status = card.status === 'FROZEN' ? 'EXPERIMENTAL_ACTIVE' : 'FROZEN';
  saveOpsStore(store);
  return card;
}

export function createDepositOrder(params: {
  uid: string;
  customerName: string;
  channel: UnifiedDepositOrderRecord['channel'];
  currency: Currency;
  amountMinor: number;
  proofRef?: string;
}): UnifiedDepositOrderRecord {
  if (!Number.isInteger(params.amountMinor) || params.amountMinor <= 0) {
    throw new Error('مبلغ الإيداع يجب أن يكون أكبر من صفر');
  }
  const store = loadOpsStore();
  const order: UnifiedDepositOrderRecord = {
    depositId: `dep_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    referenceNumber: `DEP-${Date.now().toString(36).toUpperCase()}`,
    uid: params.uid,
    customerName: params.customerName.slice(0, 120),
    channel: params.channel,
    currency: params.currency,
    amountMinor: params.amountMinor,
    feeMinor: 0,
    netCreditMinor: params.amountMinor,
    status: 'PENDING_VERIFICATION',
    proofRef: params.proofRef?.slice(0, 120),
    createdAtIso: new Date().toISOString(),
  };
  store.deposits.push(order);
  saveOpsStore(store);
  return order;
}

export function listDepositOrders(uid?: string): UnifiedDepositOrderRecord[] {
  const store = loadOpsStore();
  const rows = uid ? store.deposits.filter((d) => d.uid === uid) : store.deposits;
  return rows.slice().reverse();
}

export function reviewDepositOrder(params: {
  depositId: string;
  decision: 'APPROVED' | 'REJECTED';
  actor: string;
}): UnifiedDepositOrderRecord {
  const store = loadOpsStore();
  const order = store.deposits.find((d) => d.depositId === params.depositId);
  if (!order) throw new Error('طلب الإيداع غير موجود');
  if (order.status !== 'PENDING_VERIFICATION') {
    throw new Error('تمت معالجة طلب الإيداع هذا مسبقاً');
  }
  order.status = params.decision;
  order.reviewedAtIso = new Date().toISOString();
  order.reviewedBy = params.actor;
  saveOpsStore(store);
  return order;
}

export function recordProviderWebhookEvent(params: {
  providerId: string;
  eventType: string;
  reference: string;
  status: string;
  payloadPreview: string;
}) {
  const store = loadOpsStore();
  const evt = {
    eventId: `wh_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    providerId: params.providerId.slice(0, 60),
    eventType: params.eventType.slice(0, 60),
    reference: params.reference.slice(0, 80),
    status: params.status.slice(0, 40),
    payloadPreview: params.payloadPreview.slice(0, 300),
    receivedAtIso: new Date().toISOString(),
  };
  store.providerWebhookEvents.push(evt);
  saveOpsStore(store);
  return evt;
}

export function listProviderWebhookEvents(limitCount = 50) {
  const store = loadOpsStore();
  return store.providerWebhookEvents.slice(-limitCount).reverse();
}
