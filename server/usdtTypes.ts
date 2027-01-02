import type { CryptoTxLifecycleStatus, TronNetworkCode } from '../src/lib/usdtUtils.ts';

export type CustodyProviderType = 'HD_XPUB' | 'HD_MNEMONIC_ENV' | 'HSM' | 'MPC';

export interface UsdtAccountRecord {
  id: string;
  userId: string;
  assetCode: 'USDT';
  networkCode: TronNetworkCode;
  availableMicro: string; // BigInt serialized as decimal integer string
  lockedMicro: string;
  accountStatus: 'ACTIVE' | 'FROZEN' | 'RESTRICTED' | 'CLOSED';
  derivationIndex: number | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface DepositAddressRecord {
  id: string;
  accountId: string;
  userId: string;
  assetCode: 'USDT';
  networkCode: TronNetworkCode;
  address: string; // Base58Check T...
  addressHex: string; // 41...
  derivationReference: string; // e.g. m/44'/195'/0'/0/42 (NO private keys ever)
  derivationIndex: number;
  custodyProvider: CustodyProviderType;
  lastScannedTimestampMs: number;
  isActive: boolean;
  createdAt: string;
}

export interface CryptoNetworkSettingsRecord {
  assetCode: 'USDT';
  networkCode: TronNetworkCode;
  tokenContractAddress: string;
  trongridBaseUrl: string;
  tronscanBaseUrl: string;
  isActive: boolean;
  depositsEnabled: boolean;
  withdrawalsEnabled: boolean;
  internalTransfersEnabled: boolean;
  emergencyWithdrawalStop: boolean;
  withdrawalMode: 'MANUAL_APPROVAL' | 'AUTO';
  kycRequiredForWithdrawal: boolean;
  requiredConfirmations: number;
  minDepositMicro: string;
  minWithdrawalMicro: string;
  maxWithdrawalMicro: string;
  dailyWithdrawalLimitMicro: string;
  maxDailyWithdrawalCount: number;
  networkFeeMicro: string;
  serviceFeeMicro: string;
  serviceFeeBps: number;
  hotWalletAddress: string;
  lastScannedBlock: number;
  lastScannedTimestampMs: number;
  updatedBy?: string;
  updatedAt: string;
}

export type FinancialSourceType =
  | 'CONFIRMED_BLOCKCHAIN_DEPOSIT'
  | 'INTERNAL_TRANSFER'
  | 'CORPORATE_ALLOCATION'
  | 'CORRECTIVE_ADJUSTMENT'
  | 'UNKNOWN_LEGACY';

export interface CryptoLedgerEntryRecord {
  id: string;
  journalId: string;
  referenceId: string;
  txType:
    | 'DEPOSIT_CREDIT'
    | 'WITHDRAWAL_LOCK'
    | 'WITHDRAWAL_SETTLE'
    | 'WITHDRAWAL_REFUND'
    | 'INTERNAL_TRANSFER'
    | 'FEE_CAPTURE'
    | 'ADMIN_ADJUSTMENT'
    | 'CORRECTIVE_ADJUSTMENT';
  ledgerAccountCode: string;
  userId: string | null;
  assetCode: 'USDT';
  networkCode: TronNetworkCode;
  direction: 'DEBIT' | 'CREDIT';
  amountMicro: string;
  balanceAfterMicro: string;
  sourceType?: FinancialSourceType;
  blockchainTxid?: string | null;
  idempotencyKey: string;
  metadata?: Record<string, string | number | boolean>;
  createdAt: string;
}

export interface CryptoTransactionRecord {
  id: string;
  referenceNumber: string;
  idempotencyKey: string;
  userId: string;
  counterpartyUserId?: string;
  counterpartyLabel?: string;
  txType: 'DEPOSIT' | 'WITHDRAWAL' | 'INTERNAL_SENT' | 'INTERNAL_RECEIVED';
  sourceType?: FinancialSourceType;
  blockchainTxid?: string | null;
  onChainBacked?: boolean;
  assetCode: 'USDT';
  networkCode: TronNetworkCode;
  amountMicro: string;
  networkFeeMicro: string;
  serviceFeeMicro: string;
  totalAmountMicro: string;
  status: CryptoTxLifecycleStatus;
  fromAddress?: string;
  toAddress?: string;
  txHash?: string;
  blockNumber?: number;
  confirmations: number;
  note?: string;
  failureReason?: string;
  journalId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CryptoDepositRecord {
  id: string;
  accountId: string;
  userId: string;
  depositAddressId: string;
  assetCode: 'USDT';
  networkCode: TronNetworkCode;
  tokenContractAddress: string;
  txHash: string;
  blockchainTxid?: string;
  sourceType?: FinancialSourceType;
  fromAddress: string;
  toAddress: string;
  amountMicro: string;
  blockNumber: number;
  blockTimestampMs: number;
  confirmations: number;
  requiredConfirmations: number;
  status: 'PENDING' | 'CONFIRMING' | 'COMPLETED' | 'FAILED';
  creditedAt?: string;
  journalId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CryptoWithdrawalRecord {
  id: string;
  referenceNumber: string;
  idempotencyKey: string;
  accountId: string;
  userId: string;
  userDisplayName?: string;
  assetCode: 'USDT';
  networkCode: TronNetworkCode;
  destinationAddress: string;
  addressLocked: boolean;
  amountMicro: string;
  networkFeeMicro: string;
  serviceFeeMicro: string;
  totalDebitMicro: string;
  status: CryptoTxLifecycleStatus;
  txHash?: string;
  blockNumber?: number;
  confirmations: number;
  approvedBy?: string;
  approvedAt?: string;
  rejectedBy?: string;
  rejectedReason?: string;
  broadcastedAt?: string;
  completedAt?: string;
  failedAt?: string;
  failureReason?: string;
  lockJournalId?: string;
  settleJournalId?: string;
  refundJournalId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CryptoProviderEventRecord {
  id: string;
  providerName: string;
  networkCode: TronNetworkCode;
  externalEventId: string;
  eventType: string;
  txHash?: string;
  verifiedOnChain: boolean;
  summary: string;
  processedAt?: string;
  createdAt: string;
}

export interface CryptoAuditLogRecord {
  id: string;
  actorUserId: string;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string;
  networkCode?: TronNetworkCode;
  reason?: string;
  createdAt: string;
}

export interface UsdtUserDirectoryEntry {
  userId: string;
  accountNumber: string;
  username: string;
  displayName: string;
  phoneMasked?: string;
  phoneHash?: string;
  kycStatus?: string;
  updatedAt: string;
}
