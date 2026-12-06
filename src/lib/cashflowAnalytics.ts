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
