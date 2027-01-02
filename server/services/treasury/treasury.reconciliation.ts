import { formatMicroToUsdt } from '../../../src/lib/usdtUtils.ts';
import { defaultCorporateTreasuryEngine } from '../../corporateTreasuryEngine.ts';
import { defaultUsdtCustodialEngine } from '../../usdtCustodialEngine.ts';
import { defaultCorporateUsdtDisbursementService } from '../../usdtTreasuryBridge.ts';
import type { CryptoTransactionRecord, FinancialSourceType } from '../../usdtTypes.ts';
import { getTreasuryWalletConfig, type TronEnvNetwork } from '../../config/tron.config.ts';
import { getTreasuryLiveBalance } from './treasury.balance.ts';

export function classifyTransactionSource(tx: CryptoTransactionRecord): {
  sourceType: FinancialSourceType;
  blockchainTxid: string | null;
  onChainBacked: boolean;
} {
  if (tx.sourceType && tx.sourceType !== 'UNKNOWN_LEGACY') {
    const txid = tx.blockchainTxid ?? (tx.txType === 'DEPOSIT' || tx.txType === 'WITHDRAWAL' ? tx.txHash || null : null);
    return {
      sourceType: tx.sourceType,
      blockchainTxid: txid,
      onChainBacked: tx.onChainBacked ?? (tx.sourceType === 'CONFIRMED_BLOCKCHAIN_DEPOSIT' && Boolean(txid)),
    };
  }

  if (tx.txType === 'DEPOSIT' && tx.txHash) {
    return {
      sourceType: 'CONFIRMED_BLOCKCHAIN_DEPOSIT',
      blockchainTxid: tx.txHash,
      onChainBacked: tx.status === 'COMPLETED',
    };
  }

  if (tx.txType === 'INTERNAL_RECEIVED' || tx.txType === 'INTERNAL_SENT') {
    const isCorporate =
      tx.referenceNumber.startsWith('CUS-') ||
      tx.referenceNumber.startsWith('ATU-') ||
      tx.referenceNumber.startsWith('REV-') ||
      String(tx.counterpartyLabel || '').includes('الحساب المؤسسي');
    if (isCorporate) {
      return {
        sourceType: 'CORPORATE_ALLOCATION',
        blockchainTxid: null,
        onChainBacked: false,
      };
    }
    return {
      sourceType: 'INTERNAL_TRANSFER',
      blockchainTxid: null,
      onChainBacked: false,
    };
  }

  if (tx.txType === 'WITHDRAWAL') {
    return {
      sourceType: tx.txHash ? 'CONFIRMED_BLOCKCHAIN_DEPOSIT' : 'UNKNOWN_LEGACY',
      blockchainTxid: tx.txHash || null,
      onChainBacked: Boolean(tx.txHash),
    };
  }

  return {
    sourceType: 'UNKNOWN_LEGACY',
    blockchainTxid: tx.txHash || null,
    onChainBacked: false,
  };
}

export interface LedgerReferenceTraceResult {
  found: boolean;
  referenceNumber: string;
  classification: {
    sourceType: FinancialSourceType;
    onChainBacked: boolean;
    blockchainTxid: string | null;
    summaryAr: string;
  } | null;
  custodialTransaction: Record<string, unknown> | null;
  custodialJournalEntries: Array<Record<string, unknown>>;
  corporateDisbursementRequest: Record<string, unknown> | null;
  upstreamTreasuryDisbursement: Record<string, unknown> | null;
  upstreamTreasuryDeposits: Array<Record<string, unknown>>;
}

export function traceLedgerReference(referenceNumber: string): LedgerReferenceTraceResult {
  const ref = String(referenceNumber || '').trim();
  const txList = defaultUsdtCustodialEngine.queryAdminTransactions({ search: ref });
  const tx = txList.find((t) => t.referenceNumber === ref) || null;
  const journalEntries = defaultUsdtCustodialEngine
    .getLedgerEntriesByReference(ref)
    .map((e) => ({
      journalId: e.journalId,
      referenceId: e.referenceId,
      txType: e.txType,
      ledgerAccountCode: e.ledgerAccountCode,
      direction: e.direction,
      amountMicro: e.amountMicro,
      amountFormatted: formatMicroToUsdt(e.amountMicro),
      userId: e.userId,
      sourceType: e.sourceType || (tx ? classifyTransactionSource(tx).sourceType : 'UNKNOWN_LEGACY'),
      blockchainTxid: e.blockchainTxid || null,
      createdAt: e.createdAt,
    }));

  const bridgeOverview = defaultCorporateUsdtDisbursementService.getOverview('AUDITOR');
  const bridgeReq = bridgeOverview.requests.find((r) => r.referenceNumber === ref) || null;

  const corpDisbursements = defaultCorporateTreasuryEngine.listDisbursements();
  const upstreamDisb = bridgeReq?.treasuryDisbursementId
    ? corpDisbursements.find((d) => d.id === bridgeReq.treasuryDisbursementId) || null
    : null;

  const upstreamDeposits = defaultCorporateTreasuryEngine
    .listDeposits()
    .filter((d) => d.assetCode === 'USDT')
    .map((d) => ({
      id: d.id,
      referenceNumber: d.paymentReference,
      sourceType: d.sourceType,
      amountUnits: d.amountUnits,
      amountFormatted: formatMicroToUsdt(d.amountUnits),
      status: d.status,
      verifiedOnChain: d.verifiedOnChain,
      requestedByEmail: d.requestedByEmail,
      reviewedByEmail: d.reviewedByEmail,
      journalTxId: d.journalTxId,
      createdAtIso: d.createdAtIso,
      completedAtIso: d.completedAtIso,
    }));

  if (!tx && !bridgeReq) {
    return {
      found: false,
      referenceNumber: ref,
      classification: null,
      custodialTransaction: null,
      custodialJournalEntries: [],
      corporateDisbursementRequest: null,
      upstreamTreasuryDisbursement: null,
      upstreamTreasuryDeposits: upstreamDeposits,
    };
  }

  const cls = tx
    ? classifyTransactionSource(tx)
    : { sourceType: 'CORPORATE_ALLOCATION' as FinancialSourceType, blockchainTxid: null, onChainBacked: false };

  const hasVerifiedOnChainDeposit = upstreamDeposits.some((d) => d.verifiedOnChain && d.status === 'COMPLETED');
  const summaryAr =
    cls.sourceType === 'CONFIRMED_BLOCKCHAIN_DEPOSIT' && cls.blockchainTxid
      ? 'إيداع مؤكد على سلسلة TRON بمعرف معاملة (TXID) فعلي.'
      : cls.sourceType === 'CORPORATE_ALLOCATION'
        ? hasVerifiedOnChainDeposit
          ? 'تحويل داخلي من حساب الشركة (غير مرتبط بمعاملة TXID مباشرة).'
          : 'تخصيص داخلي من حساب الشركة بدون إيداع USDT مؤكد على السلسلة — رصيد غير مغطى على السلسلة حالياً.'
        : 'تحويل داخلي بين محافظ النظام بدون معاملة على سلسلة TRON.';

  return {
    found: true,
    referenceNumber: ref,
    classification: {
      sourceType: cls.sourceType,
      onChainBacked: cls.onChainBacked,
      blockchainTxid: cls.blockchainTxid,
      summaryAr,
    },
    custodialTransaction: tx
      ? {
          id: tx.id,
          referenceNumber: tx.referenceNumber,
          txType: tx.txType,
          status: tx.status,
          userId: tx.userId,
          amountMicro: tx.amountMicro,
          amountFormatted: formatMicroToUsdt(tx.amountMicro),
          counterpartyLabel: tx.counterpartyLabel,
          note: tx.note,
          txHash: tx.txHash || null,
          journalId: tx.journalId || null,
          createdAt: tx.createdAt,
        }
      : null,
    custodialJournalEntries: journalEntries,
    corporateDisbursementRequest: bridgeReq
      ? {
          id: bridgeReq.id,
          referenceNumber: bridgeReq.referenceNumber,
          flowKind: bridgeReq.flowKind,
          operationType: bridgeReq.operationType,
          status: bridgeReq.status,
          recipientUserId: bridgeReq.recipientUserId,
          recipientName: bridgeReq.recipientName,
          fundingAccountCode: bridgeReq.fundingAccountCode,
          reason: bridgeReq.reason,
          makerEmail: bridgeReq.makerEmail,
          checkerEmail: bridgeReq.checkerEmail,
          treasuryDisbursementId: bridgeReq.treasuryDisbursementId,
          usdtJournalId: bridgeReq.usdtJournalId,
          createdAtIso: bridgeReq.createdAtIso,
        }
      : null,
    upstreamTreasuryDisbursement: upstreamDisb
      ? {
          id: upstreamDisb.id,
          assetCode: upstreamDisb.assetCode,
          recipientName: upstreamDisb.recipientName,
          amountUnits: upstreamDisb.amountUnits,
          amountFormatted: formatMicroToUsdt(upstreamDisb.amountUnits),
          purpose: upstreamDisb.purpose,
          status: upstreamDisb.status,
          lockJournalTxId: upstreamDisb.lockJournalTxId,
          settlementJournalTxId: upstreamDisb.settlementJournalTxId,
          requestedByEmail: upstreamDisb.requestedByEmail,
          approvedByEmail: upstreamDisb.approvedByEmail,
          createdAtIso: upstreamDisb.createdAtIso,
        }
      : null,
    upstreamTreasuryDeposits: upstreamDeposits,
  };
}

export async function generateTreasuryReconciliationReport(
  network: TronEnvNetwork,
  options?: { fetchLiveOnChain?: boolean }
) {
  const netCode = network === 'mainnet' ? 'TRON_MAINNET' : 'TRON_NILE';
  const cfg = getTreasuryWalletConfig(network);
  const breakdown = defaultUsdtCustodialEngine.getAccountingBreakdown(netCode);
  const ledgerCheck = defaultUsdtCustodialEngine.verifyLedgerReconciliation(netCode);

  let onChainTreasuryUsdtMicro: string | null = null;
  let onChainTreasuryTrxSun: string | null = null;
  let onChainError: string | null = null;
  let onChainCheckedAt: string | null = null;

  if (options?.fetchLiveOnChain !== false) {
    try {
      const live = await getTreasuryLiveBalance(network);
      onChainTreasuryUsdtMicro = live.balances.usdtMicro;
      onChainTreasuryTrxSun = live.balances.trxSun;
      onChainCheckedAt = live.checkedAt || new Date().toISOString();
    } catch (err) {
      onChainError = err instanceof Error ? err.message : 'تعذر قراءة رصيد الخزينة على سلسلة TRON';
    }
  }

  const totalUserLedgerMicro = BigInt(breakdown.ledgerBalanceMicro);
  let unbackedDeltaMicro: string | null = null;
  let status: 'BALANCED' | 'DISCREPANCY_DETECTED' | 'ONCHAIN_UNAVAILABLE' = 'ONCHAIN_UNAVAILABLE';
  let statusNoteAr = 'تعذر التحقق الحي من رصيد الخزينة على السلسلة.';

  if (onChainTreasuryUsdtMicro !== null) {
    const onChain = BigInt(onChainTreasuryUsdtMicro);
    const delta = onChain - totalUserLedgerMicro; // negative => deficit / unbacked internal balance
    unbackedDeltaMicro = delta.toString();
    if (delta >= 0n && ledgerCheck.balanced) {
      status = 'BALANCED';
      statusNoteAr = 'الدفتر الداخلي متوازن ومغطى بالكامل برصيد الخزينة على السلسلة.';
    } else {
      status = 'DISCREPANCY_DETECTED';
      statusNoteAr =
        delta < 0n
          ? `فارق مالي مكتشف: الأرصدة الدفترية الداخلية (${formatMicroToUsdt(totalUserLedgerMicro)} USDT) أكبر من الرصيد الفعلي في خزينة TRON (${formatMicroToUsdt(onChain)} USDT) بمقدار ${formatMicroToUsdt(-delta)} USDT.`
          : 'يوجد عدم توازن في قيود القيد المزدوج الداخلية.';
    }
  }

  return {
    checkedAtIso: new Date().toISOString(),
    network,
    networkCode: netCode,
    treasuryAddress: cfg.treasuryWalletAddress,
    status,
    statusNoteAr,
    doubleEntryBalanced: ledgerCheck.balanced,
    ledgerEntryCount: ledgerCheck.entryCount,
    totalDebitsMicro: ledgerCheck.totalDebitsMicro,
    totalCreditsMicro: ledgerCheck.totalCreditsMicro,
    ledgerBalanceMicro: breakdown.ledgerBalanceMicro,
    ledgerBalanceFormatted: formatMicroToUsdt(breakdown.ledgerBalanceMicro),
    availableBalanceMicro: breakdown.availableBalanceMicro,
    availableBalanceFormatted: formatMicroToUsdt(breakdown.availableBalanceMicro),
    reservedBalanceMicro: breakdown.reservedBalanceMicro,
    reservedBalanceFormatted: formatMicroToUsdt(breakdown.reservedBalanceMicro),
    onChainTreasuryUsdtMicro,
    onChainTreasuryUsdtFormatted:
      onChainTreasuryUsdtMicro !== null ? formatMicroToUsdt(onChainTreasuryUsdtMicro) : null,
    onChainTreasuryTrxSun,
    onChainTreasuryTrxFormatted:
      onChainTreasuryTrxSun !== null ? formatMicroToUsdt(onChainTreasuryTrxSun) : null,
    onChainCheckedAt,
    onChainError,
    unbackedDeltaMicro,
    unbackedDeltaFormatted: unbackedDeltaMicro !== null ? formatMicroToUsdt(unbackedDeltaMicro) : null,
    confirmedDepositsMicro: breakdown.confirmedDepositsMicro,
    confirmedDepositsFormatted: formatMicroToUsdt(breakdown.confirmedDepositsMicro),
    internalTransfersMicro: breakdown.internalTransfersMicro,
    internalTransfersFormatted: formatMicroToUsdt(breakdown.internalTransfersMicro),
    corporateAllocationsMicro: breakdown.corporateAllocationsMicro,
    corporateAllocationsFormatted: formatMicroToUsdt(breakdown.corporateAllocationsMicro),
    confirmedWithdrawalsMicro: breakdown.confirmedWithdrawalsMicro,
    confirmedWithdrawalsFormatted: formatMicroToUsdt(breakdown.confirmedWithdrawalsMicro),
    verifiedBackedBalanceMicro: breakdown.verifiedBackedBalanceMicro,
    unverifiedInternalBalanceMicro: breakdown.unverifiedInternalBalanceMicro,
    unverifiedInternalBalanceFormatted: formatMicroToUsdt(breakdown.unverifiedInternalBalanceMicro),
    unverifiedReferences: breakdown.unverifiedReferences,
  };
}
