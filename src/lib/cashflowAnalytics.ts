import { Currency } from './ledgerEngine';

export interface CashflowTransactionLike {
  txId?: string;
  currency: Currency;
  type: string;
  status: string;
  senderUid: string;
  recipientUid: string;
  amountMinor: number;
  totalDebitMinor?: number;
  fxTargetCurrency?: string;
  fxTargetAmountMinor?: number;
  createdAt?:
    | { toMillis?: () => number }
    | Date
    | number
    | string
    | null;
}

export interface DailyCashflowPoint {
  dateKey: string;
  label: string;
  depositsMinor: number;
  withdrawalsMinor: number;
  deposits: number;
  withdrawals: number;
  net: number;
}

export interface Cashflow30DaySummary {
  currency: Currency;
  points: DailyCashflowPoint[];
  totalDepositsMinor: number;
  totalWithdrawalsMinor: number;
  netFlowMinor: number;
  activeTxCount: number;
}

const SETTLED_STATUSES = new Set(['POSTED', 'SETTLED', 'CASH_PAID']);
const DAY_MS = 24 * 60 * 60 * 1000;

function extractTimestampMs(createdAt: CashflowTransactionLike['createdAt']): number | null {
  if (!createdAt) return null;
  if (typeof createdAt === 'number') {
    return Number.isFinite(createdAt) ? createdAt : null;
  }
  if (createdAt instanceof Date) {
    const ms = createdAt.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof createdAt === 'string') {
    const ms = Date.parse(createdAt);
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof createdAt === 'object' && typeof createdAt.toMillis === 'function') {
    const ms = createdAt.toMillis();
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

function toLocalDateKey(ms: number): string {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function toShortArabicDateLabel(ms: number): string {
  const d = new Date(ms);
  return `${d.getDate()}/${d.getMonth() + 1}`;
}

function minorToMajorRounded(minor: number): number {
  return Math.round((minor / 100) * 100) / 100;
}

/**
 * Aggregates settled ledger transactions over the last 30 calendar days
 * for a single currency (never mixing ILS/USD/JOD).
 */
export function build30DayCashflowSeries(
  transactions: CashflowTransactionLike[],
  uid: string,
  currency: Currency,
  nowMs: number = Date.now()
): Cashflow30DaySummary {
  const nowDate = new Date(nowMs);
  const todayStart = new Date(
    nowDate.getFullYear(),
    nowDate.getMonth(),
    nowDate.getDate()
  ).getTime();
  const windowStart = todayStart - 29 * DAY_MS;
  const windowEnd = todayStart + DAY_MS - 1;

  const bucketMap = new Map<string, DailyCashflowPoint>();
  const orderedKeys: string[] = [];

  for (let i = 0; i < 30; i++) {
    const dayMs = windowStart + i * DAY_MS;
    const key = toLocalDateKey(dayMs);
    orderedKeys.push(key);
    bucketMap.set(key, {
      dateKey: key,
      label: toShortArabicDateLabel(dayMs),
      depositsMinor: 0,
      withdrawalsMinor: 0,
      deposits: 0,
      withdrawals: 0,
      net: 0,
    });
  }

  let totalDepositsMinor = 0;
  let totalWithdrawalsMinor = 0;
  let activeTxCount = 0;

  for (const tx of transactions) {
    if (!SETTLED_STATUSES.has(tx.status)) continue;
    const ms = extractTimestampMs(tx.createdAt);
    if (ms === null || ms < windowStart || ms > windowEnd) continue;

    const key = toLocalDateKey(ms);
    const bucket = bucketMap.get(key);
    if (!bucket) continue;

    let counted = false;

    if (tx.currency === currency) {
      const isSelfFx = tx.type === 'FX_EXCHANGE' && tx.senderUid === uid && tx.recipientUid === uid;
      const isInbound =
        !isSelfFx &&
        ((tx.recipientUid === uid && tx.senderUid !== uid) ||
          (tx.type === 'DEPOSIT' && tx.recipientUid === uid));
      const isOutbound =
        isSelfFx ||
        (tx.senderUid === uid &&
          tx.type !== 'REVERSAL' &&
          tx.type !== 'DEPOSIT' &&
          tx.recipientUid !== uid);

      if (isInbound) {
        const amt = Math.max(0, Math.trunc(Number(tx.amountMinor || 0)));
        if (amt > 0) {
          bucket.depositsMinor += amt;
          totalDepositsMinor += amt;
          counted = true;
        }
      } else if (isOutbound) {
        const debit = Math.max(0, Math.trunc(Number(tx.totalDebitMinor ?? tx.amountMinor ?? 0)));
        if (debit > 0) {
          bucket.withdrawalsMinor += debit;
          totalWithdrawalsMinor += debit;
          counted = true;
        }
      }
    }

    // If a self FX_EXCHANGE converted another currency INTO the chart's currency, credit deposits
    if (
      tx.type === 'FX_EXCHANGE' &&
      tx.senderUid === uid &&
      tx.recipientUid === uid &&
      tx.currency !== currency &&
      tx.fxTargetCurrency === currency
    ) {
      const credit = Math.max(0, Math.trunc(Number(tx.fxTargetAmountMinor || 0)));
      if (credit > 0) {
        bucket.depositsMinor += credit;
        totalDepositsMinor += credit;
        counted = true;
      }
    }

    if (counted) activeTxCount += 1;
  }

  const points: DailyCashflowPoint[] = orderedKeys.map((k) => {
    const b = bucketMap.get(k)!;
    const deposits = minorToMajorRounded(b.depositsMinor);
    const withdrawals = minorToMajorRounded(b.withdrawalsMinor);
    return {
      ...b,
      deposits,
      withdrawals,
      net: minorToMajorRounded(b.depositsMinor - b.withdrawalsMinor),
    };
  });

  return {
    currency,
    points,
    totalDepositsMinor,
    totalWithdrawalsMinor,
    netFlowMinor: totalDepositsMinor - totalWithdrawalsMinor,
    activeTxCount,
  };
}

export interface DailyTransferAnalyticsPoint {
  date: string;
  label: string;
  incomingMinor: number;
  outgoingMinor: number;
  incomingAmount: number;
  outgoingAmount: number;
  transactionCount: number;
}

export interface Transfer30DayAnalyticsSummary {
  currency: Currency;
  points: DailyTransferAnalyticsPoint[];
  totalVolumeMinor: number;
  totalVolume: number;
  incomingTotalMinor: number;
  incomingTotal: number;
  outgoingTotalMinor: number;
  outgoingTotal: number;
  totalTransactionsCount: number;
  hasData: boolean;
}

function currencyDivisor(currency: Currency): number {
  return currency === 'JOD' ? 1000 : 100;
}

function minorToCurrencyMajor(minor: number, currency: Currency): number {
  const div = currencyDivisor(currency);
  const precision = currency === 'JOD' ? 1000 : 100;
  return Math.round((minor / div) * precision) / precision;
}

/**
 * Aggregates real settled transfers/cashflows for the current user and single currency
 * over the last 30 calendar days for Recharts ("إحصائيات التحويلات — آخر 30 يوماً").
 */
export function build30DayTransferAnalytics(
  transactions: CashflowTransactionLike[],
  uid: string,
  currency: Currency,
  nowMs: number = Date.now()
): Transfer30DayAnalyticsSummary {
  const safeNow = Number.isFinite(nowMs) ? nowMs : Date.now();
  const nowDate = new Date(safeNow);
  const todayStart = new Date(
    nowDate.getFullYear(),
    nowDate.getMonth(),
    nowDate.getDate()
  ).getTime();
  const windowStart = todayStart - 29 * DAY_MS;
  const windowEnd = todayStart + DAY_MS - 1;

  const bucketMap = new Map<string, DailyTransferAnalyticsPoint>();
  const orderedKeys: string[] = [];

  for (let i = 0; i < 30; i++) {
    const dayMs = windowStart + i * DAY_MS;
    const key = toLocalDateKey(dayMs);
    orderedKeys.push(key);
    bucketMap.set(key, {
      date: key,
      label: toShortArabicDateLabel(dayMs),
      incomingMinor: 0,
      outgoingMinor: 0,
      incomingAmount: 0,
      outgoingAmount: 0,
      transactionCount: 0,
    });
  }

  let incomingTotalMinor = 0;
  let outgoingTotalMinor = 0;
  let totalTransactionsCount = 0;

  if (Array.isArray(transactions) && uid) {
    for (const tx of transactions) {
      if (!tx || typeof tx !== 'object') continue;
      if (tx.senderUid !== uid && tx.recipientUid !== uid) continue;
      if (!SETTLED_STATUSES.has(String(tx.status || '').toUpperCase())) continue;

      const ms = extractTimestampMs(tx.createdAt);
      if (ms === null || ms < windowStart || ms > windowEnd) continue;

      const key = toLocalDateKey(ms);
      const bucket = bucketMap.get(key);
      if (!bucket) continue;

      let counted = false;

      if (tx.currency === currency) {
        const isSelfFx =
          tx.type === 'FX_EXCHANGE' && tx.senderUid === uid && tx.recipientUid === uid;
        const isInbound =
          !isSelfFx &&
          ((tx.recipientUid === uid && tx.senderUid !== uid) ||
            (tx.type === 'DEPOSIT' && tx.recipientUid === uid));
        const isOutbound =
          isSelfFx ||
          (tx.senderUid === uid &&
            tx.type !== 'REVERSAL' &&
            tx.type !== 'DEPOSIT' &&
            tx.recipientUid !== uid);

        if (isInbound) {
          const rawAmt = Number(tx.amountMinor);
          const amt = Number.isFinite(rawAmt) && rawAmt > 0 ? Math.trunc(rawAmt) : 0;
          if (amt > 0) {
            bucket.incomingMinor += amt;
            incomingTotalMinor += amt;
            counted = true;
          }
        } else if (isOutbound) {
          const rawDebit = Number(tx.totalDebitMinor ?? tx.amountMinor);
          const debit = Number.isFinite(rawDebit) && rawDebit > 0 ? Math.trunc(rawDebit) : 0;
          if (debit > 0) {
            bucket.outgoingMinor += debit;
            outgoingTotalMinor += debit;
            counted = true;
          }
        }
      }

      if (
        tx.type === 'FX_EXCHANGE' &&
        tx.senderUid === uid &&
        tx.recipientUid === uid &&
        tx.currency !== currency &&
        tx.fxTargetCurrency === currency
      ) {
        const rawCredit = Number(tx.fxTargetAmountMinor);
        const credit = Number.isFinite(rawCredit) && rawCredit > 0 ? Math.trunc(rawCredit) : 0;
        if (credit > 0) {
          bucket.incomingMinor += credit;
          incomingTotalMinor += credit;
          counted = true;
        }
      }

      if (counted) {
        bucket.transactionCount += 1;
        totalTransactionsCount += 1;
      }
    }
  }

  const points: DailyTransferAnalyticsPoint[] = orderedKeys.map((k) => {
    const b = bucketMap.get(k)!;
    return {
      ...b,
      incomingAmount: minorToCurrencyMajor(b.incomingMinor, currency),
      outgoingAmount: minorToCurrencyMajor(b.outgoingMinor, currency),
    };
  });

  const totalVolumeMinor = incomingTotalMinor + outgoingTotalMinor;

  return {
    currency,
    points,
    totalVolumeMinor,
    totalVolume: minorToCurrencyMajor(totalVolumeMinor, currency),
    incomingTotalMinor,
    incomingTotal: minorToCurrencyMajor(incomingTotalMinor, currency),
    outgoingTotalMinor,
    outgoingTotal: minorToCurrencyMajor(outgoingTotalMinor, currency),
    totalTransactionsCount,
    hasData: totalTransactionsCount > 0,
  };
}

