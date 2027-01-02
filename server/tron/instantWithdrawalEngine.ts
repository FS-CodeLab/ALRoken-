import crypto from 'node:crypto';
import fs from 'node:fs';
import {
  formatMicroToUsdt,
  parseUsdtToMicro,
} from '../../src/lib/usdtUtils.ts';
import { decryptAesGcmJson, encryptAesGcmJson } from '../securityEngine.ts';
import { isValidTronAddress, type TronSignedTransaction, type TronUnsignedTransaction } from '../tronCrypto.ts';
import {
  createEnvExternalSignerClient,
  type ExternalSignerConfigSnapshot,
  type TronExternalSigner,
} from './externalSignerClient.ts';
import {
  OFFICIAL_MAINNET_USDT_CONTRACT,
  getTreasuryWalletConfig,
  getTronNetworkConfig,
  type TronEnvNetwork,
} from './tronNetworkConfig.ts';
import { tronAccountService, tronBalanceService, tronFeeEstimator, tronTransactionVerifier } from './tronCore.ts';
import {
  EXTERNAL_WITHDRAWAL_MESSAGES_AR,
  sharedExternalWithdrawalConfig,
} from '../services/withdrawals/externalWithdrawalConfig.ts';

export type CanonicalWithdrawalLifecycleStage =
  | 'REQUESTED'
  | 'VALIDATING'
  | 'VALIDATED'
  | 'FUNDS_RESERVED'
  | 'SIGNING'
  | 'SIGNED'
  | 'BROADCASTED'
  | 'CONFIRMING'
  | 'CONFIRMED'
  | 'FAILED'
  | 'RECONCILIATION_REQUIRED';

export const LIFECYCLE_STAGE_LABELS_AR: Record<CanonicalWithdrawalLifecycleStage, string> = {
  REQUESTED: 'تم استلام الطلب',
  VALIDATING: 'قيد الفحص الأمني والحدود',
  VALIDATED: 'تم اجتياز الفحوص الأمنية',
  FUNDS_RESERVED: 'تم حجز الرصيد ذرياً',
  SIGNING: 'قيد التوقيع الآمن',
  SIGNED: 'تم التوقيع (لم يُبث بعد)',
  BROADCASTED: 'تم البث للشبكة (بانتظار التأكيد)',
  CONFIRMING: 'بانتظار تأكيدات الكتل',
  CONFIRMED: 'مؤكد ومكتمل على السلسلة',
  FAILED: 'فشل السحب (أُعيد الرصيد)',
  RECONCILIATION_REQUIRED: 'يتطلب مطابقة محاسبية',
};

export type InstantWithdrawalStatus =
  | 'INITIATED'
  | 'VALIDATING'
  | 'RESERVED'
  | 'SIGNING'
  | 'BROADCASTING'
  | 'CONFIRMING'
  | 'COMPLETED'
  | 'FAILED'
  | 'SECURITY_BLOCKED';

export interface InstantWithdrawalConfig {
  autoWithdrawalEnabled: boolean;
  emergencyStop: boolean;
  network: TronEnvNetwork;
  minWithdrawalMicro: string;
  maxWithdrawalMicro: string;
  dailyUserLimitMicro: string;
  dailyTreasuryLimitMicro: string;
  networkFeeMicro: string;
  serviceFeeMicro: string;
  liquidityReserveRatioBps: number; // e.g., 1000 = 10%
  requiredConfirmations: number;
  minTreasuryTrxSun: string; // e.g., 25_000_000 = 25 TRX buffer when energy is 0
  blockedAddresses: string[];
  nileTestsPassed: boolean;
  controlledProdTestPassed: boolean;
  securityReviewCompleted: boolean;
  updatedAt: string;
  updatedBy?: string;
}

export interface InstantWithdrawalLedgerEntry {
  id: string;
  journalId: string;
  withdrawalId: string;
  referenceNumber: string;
  entryType: 'RESERVE' | 'SETTLE_PRINCIPAL' | 'SETTLE_NETWORK_FEE' | 'SETTLE_SERVICE_FEE' | 'REFUND';
  accountCode: string;
  userId: string | null;
  direction: 'DEBIT' | 'CREDIT';
  amountMicro: string;
  balanceAfterMicro: string;
  createdAt: string;
}

export interface InstantWithdrawalNotification {
  id: string;
  userId: string;
  withdrawalId: string;
  referenceNumber: string;
  status: InstantWithdrawalStatus;
  titleAr: string;
  bodyAr: string;
  txHash?: string;
  createdAt: string;
}

export interface InstantWithdrawalAuditEntry {
  id: string;
  withdrawalId?: string;
  actorId: string;
  actorRole: string;
  action: string;
  fromStatus?: InstantWithdrawalStatus;
  toStatus?: InstantWithdrawalStatus;
  detail: string;
  createdAt: string;
}

export interface InstantWithdrawalStatusStep {
  status: InstantWithdrawalStatus;
  at: string;
  noteAr: string;
}

export interface InstantWithdrawalRecord {
  id: string;
  referenceNumber: string;
  idempotencyKey: string;
  userId: string;
  userDisplayName?: string;
  network: TronEnvNetwork;
  contractAddress: string;
  fromTreasuryAddress: string;
  destinationAddress: string;
  amountMicro: string; // Principal sent to recipient
  networkFeeMicro: string;
  serviceFeeMicro: string;
  totalDebitMicro: string; // principal + networkFee + serviceFee
  status: InstantWithdrawalStatus;
  lifecycleStage?: CanonicalWithdrawalLifecycleStage;
  txHash?: string;
  blockNumber?: number;
  confirmations: number;
  requiredConfirmations: number;
  signerProvider?: string;
  failureCode?: string;
  failureReasonAr?: string;
  riskFlags: string[];
  reserveJournalId?: string;
  settleJournalId?: string;
  refundJournalId?: string;
  timeline: InstantWithdrawalStatusStep[];
  createdAt: string;
  updatedAt: string;
  broadcastedAt?: string;
  completedAt?: string;
  failedAt?: string;
}

export interface InstantWithdrawalUserBalance {
  userId: string;
  availableMicro: string;
  reservedMicro: string;
  accountStatus: 'ACTIVE' | 'FROZEN' | 'RESTRICTED';
  kycVerified: boolean;
  securityFlagged: boolean;
  updatedAt: string;
}

export interface TreasuryOnChainSnapshot {
  address: string;
  activated: boolean;
  usdtBalanceMicro: string;
  trxBalanceSun: string;
  energyAvailable: number;
  bandwidthAvailable: number;
  estimatedBurnTrxSun: string;
  sufficientForFees: boolean;
}

export interface BroadcastResult {
  ok: boolean;
  txid?: string;
  code?: string;
  message?: string;
}

export interface OnChainTxCheckResult {
  found: boolean;
  blockNumber: number | null;
  confirmations: number;
  receiptStatus: 'SUCCESS' | 'REVERT' | 'OUT_OF_ENERGY' | 'FAILED' | 'PENDING' | 'UNKNOWN';
}

export interface InstantWithdrawalChainAdapter {
  getTreasurySnapshot(network: TronEnvNetwork, treasuryAddress: string, contractAddress: string): Promise<TreasuryOnChainSnapshot>;
  buildTrc20TransferTx(params: {
    network: TronEnvNetwork;
    fromAddress: string;
    toAddress: string;
    contractAddress: string;
    amountMicro: bigint;
  }): Promise<TronUnsignedTransaction>;
  broadcastSignedTx(network: TronEnvNetwork, signedTx: TronSignedTransaction): Promise<BroadcastResult>;
  getTransactionStatus(network: TronEnvNetwork, txid: string): Promise<OnChainTxCheckResult>;
}

export interface InstantWithdrawalRequestInput {
  userId: string;
  userDisplayName?: string;
  destinationAddress: string;
  amountUsdt: string;
  network?: 'TRON_TRC20' | TronEnvNetwork;
  idempotencyKey: string;
  confirmedByUser: boolean;
  kycVerified?: boolean;
  accountActive?: boolean;
  securityRestricted?: boolean;
  currentAvailableMicroOverride?: string; // Optional bridge if balance lives in primary wallet ledger
}

interface PersistedInstantWithdrawalState {
  version: number;
  config: InstantWithdrawalConfig;
  balances: InstantWithdrawalUserBalance[];
  withdrawals: InstantWithdrawalRecord[];
  ledgerEntries: InstantWithdrawalLedgerEntry[];
  notifications: InstantWithdrawalNotification[];
  auditLogs: InstantWithdrawalAuditEntry[];
}

const DEFAULT_STATE_PATH = '/tmp/rukn_instant_wd_v1.enc';

function createDefaultConfig(): InstantWithdrawalConfig {
  const envNet = String(process.env.TRON_NETWORK || 'nile').trim().toLowerCase();
  const network: TronEnvNetwork = envNet === 'mainnet' ? 'mainnet' : 'nile';
  return {
    autoWithdrawalEnabled: false, // Production-safe default: stays OFF until checklist passes
    emergencyStop: false,
    network,
    minWithdrawalMicro: '5000000', // 5 USDT
    maxWithdrawalMicro: '1000000000', // 1,000 USDT
    dailyUserLimitMicro: '2500000000', // 2,500 USDT
    dailyTreasuryLimitMicro: '25000000000', // 25,000 USDT
    networkFeeMicro: '1000000', // 1 USDT
    serviceFeeMicro: '500000', // 0.50 USDT
    liquidityReserveRatioBps: 1000, // 10% kept in treasury reserve
    requiredConfirmations: network === 'mainnet' ? 19 : 1,
    minTreasuryTrxSun: '25000000', // 25 TRX buffer when Energy is low
    blockedAddresses: [],
    nileTestsPassed: false,
    controlledProdTestPassed: false,
    securityReviewCompleted: false,
    updatedAt: new Date().toISOString(),
  };
}

function createInitialState(): PersistedInstantWithdrawalState {
  return {
    version: 1,
    config: createDefaultConfig(),
    balances: [],
    withdrawals: [],
    ledgerEntries: [],
    notifications: [],
    auditLogs: [],
  };
}

function verifyBalanced(entries: Array<{ direction: 'DEBIT' | 'CREDIT'; amountMicro: string }>): void {
  let debit = 0n;
  let credit = 0n;
  for (const e of entries) {
    const val = BigInt(e.amountMicro);
    if (val <= 0n) throw new Error('قيمة القيد المحاسبي يجب أن تكون موجبة');
    if (e.direction === 'DEBIT') debit += val;
    else credit += val;
  }
  if (debit <= 0n || debit !== credit) {
    throw new Error(`خلل في توازن القيد المزدوج: مدين=${debit} دائن=${credit}`);
  }
}

function makeRef(): string {
  const day = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  const rand = crypto.randomBytes(4).toString('hex').toUpperCase();
  return `IWD-${day}-${rand}`;
}

function createDefaultChainAdapter(): InstantWithdrawalChainAdapter {
  return {
    async getTreasurySnapshot(network, treasuryAddress, contractAddress) {
      const [bal, res, feeEst] = await Promise.all([
        tronBalanceService.getBalances(network, treasuryAddress),
        tronAccountService.getAccountResources(network, treasuryAddress),
        tronFeeEstimator.estimateTrc20Transfer(network, treasuryAddress, true),
      ]);
      // Ensure we read exact contract balance if caller passed specific contractAddress
      let usdtMicro = bal.usdtMicro;
      if (contractAddress && bal.usdtContractAddress !== contractAddress) {
        usdtMicro = '0';
      }
      const needTrxBurn = BigInt(feeEst.estimatedBurnTrxSun);
      const hasEnergy = res.energyAvailable >= feeEst.estimatedEnergy;
      const hasTrx = BigInt(bal.trxSun) >= needTrxBurn;
      return {
        address: treasuryAddress,
        activated: bal.activated,
        usdtBalanceMicro: usdtMicro,
        trxBalanceSun: bal.trxSun,
        energyAvailable: res.energyAvailable,
        bandwidthAvailable: res.bandwidthAvailable,
        estimatedBurnTrxSun: feeEst.estimatedBurnTrxSun,
        sufficientForFees: bal.activated && (hasEnergy || hasTrx),
      };
    },

    async buildTrc20TransferTx({ network, fromAddress, toAddress, contractAddress, amountMicro }) {
      const cfg = getTronNetworkConfig(network);
      const { encodeTrc20TransferParameter } = await import('../tronCrypto.ts');
      const parameter = encodeTrc20TransferParameter(toAddress, amountMicro);
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 10_000);
      try {
        const res = await fetch(`${cfg.rpcUrl}/wallet/triggersmartcontract`, {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            ...(cfg.apiKey ? { 'TRON-PRO-API-KEY': cfg.apiKey } : {}),
          },
          body: JSON.stringify({
            owner_address: fromAddress,
            contract_address: contractAddress,
            function_selector: 'transfer(address,uint256)',
            parameter,
            fee_limit: 40_000_000,
            visible: true,
          }),
          signal: controller.signal,
        });
        if (!res.ok) {
          throw new Error(`فشل بناء معاملة TRC20 (HTTP ${res.status})`);
        }
        const json = (await res.json()) as {
          result?: { result?: boolean; message?: string };
          transaction?: TronUnsignedTransaction;
        };
        if (!json.result?.result || !json.transaction?.txID) {
          throw new Error('لم تُرجِع شبكة TRON معاملة صالحة للبث');
        }
        return json.transaction;
      } finally {
        clearTimeout(timeout);
      }
    },

    async broadcastSignedTx(network, signedTx) {
      const cfg = getTronNetworkConfig(network);
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 12_000);
      try {
        const res = await fetch(`${cfg.rpcUrl}/wallet/broadcasttransaction`, {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            ...(cfg.apiKey ? { 'TRON-PRO-API-KEY': cfg.apiKey } : {}),
          },
          body: JSON.stringify(signedTx),
          signal: controller.signal,
        });
        if (!res.ok) {
          return { ok: false, code: `HTTP_${res.status}`, message: `فشل البث برمز HTTP ${res.status}` };
        }
        const data = (await res.json()) as { result?: boolean; txid?: string; code?: string; message?: string };
        if (!data.result) {
          return {
            ok: false,
            code: data.code || 'BROADCAST_REJECTED',
            message: data.message ? Buffer.from(data.message, 'hex').toString('utf8') : 'رفضت شبكة TRON المعاملة',
          };
        }
        return { ok: true, txid: data.txid || signedTx.txID };
      } catch (err) {
        return {
          ok: false,
          code: 'NETWORK_ERROR',
          message: err instanceof Error ? err.message : 'تعذر البث إلى شبكة TRON',
        };
      } finally {
        clearTimeout(timeout);
      }
    },

    async getTransactionStatus(network, txid) {
      const info = await tronTransactionVerifier.getTransactionInfo(network, txid);
      if (!info.found) {
        return { found: false, blockNumber: null, confirmations: 0, receiptStatus: 'PENDING' };
      }
      const statusRaw = String(info.receiptStatus || '').toUpperCase();
      let receiptStatus: OnChainTxCheckResult['receiptStatus'] = 'UNKNOWN';
      if (statusRaw === 'SUCCESS') receiptStatus = 'SUCCESS';
      else if (statusRaw === 'REVERT') receiptStatus = 'REVERT';
      else if (statusRaw === 'OUT_OF_ENERGY') receiptStatus = 'OUT_OF_ENERGY';
      else if (statusRaw === 'FAILED') receiptStatus = 'FAILED';
      else if (!info.blockNumber) receiptStatus = 'PENDING';
      return {
        found: true,
        blockNumber: info.blockNumber,
        confirmations: info.confirmations,
        receiptStatus,
      };
    },
  };
}

export class InstantWithdrawalEngine {
  private readonly filePath: string;
  private readonly signer: TronExternalSigner;
  private readonly chain: InstantWithdrawalChainAdapter;
  private state: PersistedInstantWithdrawalState;
  private mutex: Promise<void> = Promise.resolve();

  constructor(options?: {
    filePath?: string;
    signer?: TronExternalSigner;
    chain?: InstantWithdrawalChainAdapter;
    initialConfig?: Partial<InstantWithdrawalConfig>;
  }) {
    this.filePath = options?.filePath ?? DEFAULT_STATE_PATH;
    this.signer = options?.signer ?? createEnvExternalSignerClient();
    this.chain = options?.chain ?? createDefaultChainAdapter();
    this.state = this.loadState();
    if (options?.initialConfig) {
      this.state.config = { ...this.state.config, ...options.initialConfig };
    }
  }

  private loadState(): PersistedInstantWithdrawalState {
    if (this.filePath === ':memory:') return createInitialState();
    try {
      if (!fs.existsSync(this.filePath)) return createInitialState();
      const raw = fs.readFileSync(this.filePath, 'utf8').trim();
      if (!raw) return createInitialState();
      const parsed = decryptAesGcmJson<PersistedInstantWithdrawalState>(raw);
      if (!parsed || typeof parsed !== 'object' || !parsed.config) return createInitialState();
      return parsed;
    } catch {
      return createInitialState();
    }
  }

  private saveState(): void {
    if (this.filePath === ':memory:') return;
    try {
      const sealed = encryptAesGcmJson(this.state);
      const tmp = `${this.filePath}.tmp`;
      fs.writeFileSync(tmp, sealed, { mode: 0o600 });
      fs.renameSync(tmp, this.filePath);
    } catch {
      // Keep memory consistent
    }
  }

  private async runAtomic<T>(fn: () => Promise<T> | T): Promise<T> {
    let release!: () => void;
    const prev = this.mutex;
    this.mutex = new Promise<void>((res) => {
      release = res;
    });
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  }

  private getOrCreateBalance(userId: string): InstantWithdrawalUserBalance {
    let bal = this.state.balances.find((b) => b.userId === userId);
    if (!bal) {
      bal = {
        userId,
        availableMicro: '0',
        reservedMicro: '0',
        accountStatus: 'ACTIVE',
        kycVerified: false,
        securityFlagged: false,
        updatedAt: new Date().toISOString(),
      };
      this.state.balances.push(bal);
    }
    return bal;
  }

  private appendAudit(entry: Omit<InstantWithdrawalAuditEntry, 'id' | 'createdAt'>): void {
    this.state.auditLogs.unshift({
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      ...entry,
    });
    if (this.state.auditLogs.length > 1000) this.state.auditLogs.length = 1000;
  }

  private appendNotification(params: {
    userId: string;
    withdrawalId: string;
    referenceNumber: string;
    status: InstantWithdrawalStatus;
    titleAr: string;
    bodyAr: string;
    txHash?: string;
  }): void {
    this.state.notifications.unshift({
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      ...params,
    });
    if (this.state.notifications.length > 500) this.state.notifications.length = 500;
  }

  private appendJournal(entries: Array<Omit<InstantWithdrawalLedgerEntry, 'id' | 'journalId' | 'createdAt'>>): string {
    verifyBalanced(entries);
    const journalId = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    for (const e of entries) {
      this.state.ledgerEntries.push({
        id: crypto.randomUUID(),
        journalId,
        createdAt,
        ...e,
      });
    }
    return journalId;
  }

  private mapStatusToStage(status: InstantWithdrawalStatus): CanonicalWithdrawalLifecycleStage {
    switch (status) {
      case 'INITIATED':
        return 'REQUESTED';
      case 'VALIDATING':
        return 'VALIDATING';
      case 'RESERVED':
        return 'FUNDS_RESERVED';
      case 'SIGNING':
        return 'SIGNING';
      case 'BROADCASTING':
        return 'BROADCASTED';
      case 'CONFIRMING':
        return 'CONFIRMING';
      case 'COMPLETED':
        return 'CONFIRMED';
      case 'FAILED':
      case 'SECURITY_BLOCKED':
        return 'FAILED';
    }
  }

  private pushStep(
    wd: InstantWithdrawalRecord,
    status: InstantWithdrawalStatus,
    noteAr: string,
    explicitStage?: CanonicalWithdrawalLifecycleStage
  ): void {
    const now = new Date().toISOString();
    wd.status = status;
    wd.lifecycleStage = explicitStage || this.mapStatusToStage(status);
    wd.updatedAt = now;
    wd.timeline.push({ status, at: now, noteAr });
  }

  // ---------------------------------------------------------------------------
  // Balance seeding helper (for internal bridge or unit tests)
  // ---------------------------------------------------------------------------
  async seedOrAdjustBalance(params: {
    userId: string;
    availableMicro: string;
    kycVerified?: boolean;
    accountStatus?: 'ACTIVE' | 'FROZEN' | 'RESTRICTED';
    securityFlagged?: boolean;
  }): Promise<InstantWithdrawalUserBalance> {
    return this.runAtomic(() => {
      const bal = this.getOrCreateBalance(params.userId);
      bal.availableMicro = BigInt(params.availableMicro).toString();
      if (params.kycVerified !== undefined) bal.kycVerified = params.kycVerified;
      if (params.accountStatus !== undefined) bal.accountStatus = params.accountStatus;
      if (params.securityFlagged !== undefined) bal.securityFlagged = params.securityFlagged;
      bal.updatedAt = new Date().toISOString();
      this.saveState();
      return { ...bal };
    });
  }

  getUserBalance(userId: string): InstantWithdrawalUserBalance {
    const found = this.state.balances.find((b) => b.userId === userId);
    if (found) return { ...found };
    return {
      userId,
      availableMicro: '0',
      reservedMicro: '0',
      accountStatus: 'ACTIVE',
      kycVerified: false,
      securityFlagged: false,
      updatedAt: new Date().toISOString(),
    };
  }

  isMemoryOnly(): boolean {
    return this.filePath === ':memory:';
  }

  getConfig(): InstantWithdrawalConfig {
    const base: InstantWithdrawalConfig = {
      ...this.state.config,
      blockedAddresses: [...this.state.config.blockedAddresses],
    };
    if (this.filePath !== ':memory:') {
      const policy = sharedExternalWithdrawalConfig.get();
      base.autoWithdrawalEnabled = policy.external_withdrawals_enabled;
      base.emergencyStop = policy.external_withdrawals_emergency_stop;
    }
    return base;
  }

  getSignerStatus(): ExternalSignerConfigSnapshot {
    return this.signer.getConfigStatus();
  }

  getProductionReadiness() {
    const cfg = this.state.config;
    const signer = this.signer.getConfigStatus();
    const treasury = getTreasuryWalletConfig(cfg.network);
    const checks = [
      { key: 'nile_tests_passed', labelAr: 'نجاح اختبارات شبكة Nile Testnet', passed: cfg.nileTestsPassed },
      { key: 'signer_ready', labelAr: 'ربط خدمة التوقيع الخارجي الحقيقية (TRON_SIGNER_*)', passed: signer.status === 'SIGNER_READY' },
      { key: 'ownership_verified', labelAr: 'إثبات ملكية محفظة RUKN Treasury', passed: treasury.ownershipVerificationStatus === 'VERIFIED' },
      {
        key: 'mainnet_contract_verified',
        labelAr: 'التحقق من عقد USDT الرسمي على Mainnet',
        passed: Boolean(OFFICIAL_MAINNET_USDT_CONTRACT && isValidTronAddress(OFFICIAL_MAINNET_USDT_CONTRACT)),
      },
      { key: 'controlled_prod_test', labelAr: 'نجاح اختبار تحويل إنتاجي مضبوط', passed: cfg.controlledProdTestPassed },
      { key: 'security_review', labelAr: 'مراجعة الصلاحيات وحماية المفاتيح والسيولة', passed: cfg.securityReviewCompleted },
    ];
    return {
      readyForProduction: checks.every((c) => c.passed),
      signerStatus: signer.status,
      signerReasonAr: signer.reasonAr,
      checks,
    };
  }

  quote(amountUsdt: string) {
    const cfg = this.getConfig();
    const amountMicro = parseUsdtToMicro(amountUsdt);
    const networkFeeMicro = BigInt(cfg.networkFeeMicro);
    const serviceFeeMicro = BigInt(cfg.serviceFeeMicro);
    const totalDebitMicro = amountMicro + networkFeeMicro + serviceFeeMicro;
    return {
      network: cfg.network,
      assetCode: 'USDT',
      decimals: 6,
      amountMicro: amountMicro.toString(),
      amountFormatted: formatMicroToUsdt(amountMicro, true),
      // USDT-denominated policy fee (distinct from actual TRX burned on TRON chain)
      networkFeeMicro: networkFeeMicro.toString(),
      networkFeeFormatted: formatMicroToUsdt(networkFeeMicro, true),
      networkFeeLabelAr: 'سياسة تقديرية لتغطية موارد الشبكة (مفصولة عن حرق TRX الفعلي)',
      // Platform service fee denominated in USDT
      serviceFeeMicro: serviceFeeMicro.toString(),
      serviceFeeFormatted: formatMicroToUsdt(serviceFeeMicro, true),
      serviceFeeLabelAr: 'رسوم خدمة المنصة (بالـ USDT)',
      // Actual blockchain fee unit is TRX (estimated, never hardcoded as guaranteed final cost)
      onChainFeeUnit: 'TRX' as const,
      onChainFeeEstimateNoteAr: 'رسوم شبكة TRON الفعلية تُدفع بعملة TRX أو تُخصم من Energy/Bandwidth وتُحسب حياً قبل البث.',
      totalDebitMicro: totalDebitMicro.toString(),
      totalDebitFormatted: formatMicroToUsdt(totalDebitMicro, true),
      netReceiveMicro: amountMicro.toString(),
      netReceiveFormatted: formatMicroToUsdt(amountMicro, true),
      minWithdrawalMicro: cfg.minWithdrawalMicro,
      maxWithdrawalMicro: cfg.maxWithdrawalMicro,
      dailyUserLimitMicro: cfg.dailyUserLimitMicro,
      signerStatus: this.signer.getConfigStatus().status,
      autoWithdrawalEnabled: cfg.autoWithdrawalEnabled && !cfg.emergencyStop,
    };
  }

  async updateConfig(patch: Partial<InstantWithdrawalConfig>, actorId: string, actorRole: string): Promise<InstantWithdrawalConfig> {
    return this.runAtomic(() => {
      const cfg = this.state.config;
      if (this.filePath === ':memory:') {
        if (patch.autoWithdrawalEnabled !== undefined) cfg.autoWithdrawalEnabled = Boolean(patch.autoWithdrawalEnabled);
        if (patch.emergencyStop !== undefined) cfg.emergencyStop = Boolean(patch.emergencyStop);
      } else if (patch.autoWithdrawalEnabled !== undefined || patch.emergencyStop !== undefined) {
        const readiness = this.getProductionReadiness();
        const treasury = getTreasuryWalletConfig(patch.network === 'mainnet' || patch.network === 'nile' ? patch.network : cfg.network);
        const targetNet = patch.network === 'mainnet' || patch.network === 'nile' ? patch.network : cfg.network;
        const canEnable =
          targetNet === 'mainnet'
            ? readiness.readyForProduction
            : treasury.usdtContractConfigured &&
              readiness.signerStatus === 'SIGNER_READY' &&
              treasury.ownershipVerificationStatus === 'VERIFIED';
        const synced = sharedExternalWithdrawalConfig.update({
          external_withdrawals_enabled: patch.autoWithdrawalEnabled,
          external_withdrawals_emergency_stop: patch.emergencyStop,
          actorId,
          reason: 'تحديث عبر محرك السحب الفوري',
          readinessVerified: canEnable,
        });
        cfg.autoWithdrawalEnabled = synced.external_withdrawals_enabled;
        cfg.emergencyStop = synced.external_withdrawals_emergency_stop;
      }
      if (patch.network === 'nile' || patch.network === 'mainnet') cfg.network = patch.network;
      if (patch.minWithdrawalMicro !== undefined) {
        const v = BigInt(patch.minWithdrawalMicro);
        if (v <= 0n) throw new Error('الحد الأدنى يجب أن يكون أكبر من صفر');
        cfg.minWithdrawalMicro = v.toString();
      }
      if (patch.maxWithdrawalMicro !== undefined) {
        const v = BigInt(patch.maxWithdrawalMicro);
        if (v < BigInt(cfg.minWithdrawalMicro)) throw new Error('الحد الأقصى يجب أن يكون أكبر أو يساوي الحد الأدنى');
        cfg.maxWithdrawalMicro = v.toString();
      }
      if (patch.dailyUserLimitMicro !== undefined) cfg.dailyUserLimitMicro = BigInt(patch.dailyUserLimitMicro).toString();
      if (patch.dailyTreasuryLimitMicro !== undefined) cfg.dailyTreasuryLimitMicro = BigInt(patch.dailyTreasuryLimitMicro).toString();
      if (patch.networkFeeMicro !== undefined) {
        const v = BigInt(patch.networkFeeMicro);
        if (v < 0n) throw new Error('رسوم الشبكة لا يمكن أن تكون سالبة');
        cfg.networkFeeMicro = v.toString();
      }
      if (patch.serviceFeeMicro !== undefined) {
        const v = BigInt(patch.serviceFeeMicro);
        if (v < 0n) throw new Error('رسوم الخدمة لا يمكن أن تكون سالبة');
        cfg.serviceFeeMicro = v.toString();
      }
      if (patch.liquidityReserveRatioBps !== undefined) {
        const bps = Math.trunc(Number(patch.liquidityReserveRatioBps));
        if (!Number.isFinite(bps) || bps < 0 || bps > 9000) {
          throw new Error('نسبة احتياطي السيولة يجب أن تكون بين 0% و90%');
        }
        cfg.liquidityReserveRatioBps = bps;
      }
      if (patch.requiredConfirmations !== undefined) {
        const c = Math.trunc(Number(patch.requiredConfirmations));
        if (c < 1 || c > 100) throw new Error('عدد التأكيدات يجب أن يكون بين 1 و100');
        cfg.requiredConfirmations = c;
      }
      if (patch.nileTestsPassed !== undefined) cfg.nileTestsPassed = Boolean(patch.nileTestsPassed);
      if (patch.controlledProdTestPassed !== undefined) cfg.controlledProdTestPassed = Boolean(patch.controlledProdTestPassed);
      if (patch.securityReviewCompleted !== undefined) cfg.securityReviewCompleted = Boolean(patch.securityReviewCompleted);
      cfg.updatedAt = new Date().toISOString();
      cfg.updatedBy = actorId;
      this.appendAudit({
        actorId,
        actorRole,
        action: 'INSTANT_WD_CONFIG_UPDATED',
        detail: `auto=${cfg.autoWithdrawalEnabled}, emergency=${cfg.emergencyStop}, network=${cfg.network}, reserveBps=${cfg.liquidityReserveRatioBps}`,
      });
      this.saveState();
      return this.getConfig();
    });
  }

  async setEmergencyStop(enabled: boolean, actorId: string, actorRole: string, reason?: string): Promise<InstantWithdrawalConfig> {
    return this.runAtomic(() => {
      if (this.filePath !== ':memory:') {
        const synced = sharedExternalWithdrawalConfig.update({
          external_withdrawals_emergency_stop: enabled,
          external_withdrawals_enabled: enabled ? false : undefined,
          actorId,
          reason: reason || (enabled ? 'تفعيل الإيقاف الطارئ' : 'رفع الإيقاف الطارئ'),
          readinessVerified: false,
        });
        this.state.config.emergencyStop = synced.external_withdrawals_emergency_stop;
        this.state.config.autoWithdrawalEnabled = synced.external_withdrawals_enabled;
      } else {
        this.state.config.emergencyStop = enabled;
      }
      this.state.config.updatedAt = new Date().toISOString();
      this.state.config.updatedBy = actorId;
      this.appendAudit({
        actorId,
        actorRole,
        action: enabled ? 'EMERGENCY_STOP_ENABLED' : 'EMERGENCY_STOP_DISABLED',
        detail: reason || (enabled ? 'تفعيل الإيقاف الطارئ لجميع السحوبات التلقائية' : 'إلغاء الإيقاف الطارئ'),
      });
      this.saveState();
      return this.getConfig();
    });
  }

  async addBlockedAddress(address: string, actorId: string, actorRole: string): Promise<string[]> {
    const clean = String(address || '').trim();
    if (!isValidTronAddress(clean)) {
      throw new Error('عنوان TRON المراد حظره غير صالح');
    }
    return this.runAtomic(() => {
      if (!this.state.config.blockedAddresses.includes(clean)) {
        this.state.config.blockedAddresses.push(clean);
        this.state.config.updatedAt = new Date().toISOString();
        this.appendAudit({
          actorId,
          actorRole,
          action: 'ADDRESS_BLOCKED',
          detail: `حظر العنوان ${clean}`,
        });
        this.saveState();
      }
      return [...this.state.config.blockedAddresses];
    });
  }

  async removeBlockedAddress(address: string, actorId: string, actorRole: string): Promise<string[]> {
    const clean = String(address || '').trim();
    return this.runAtomic(() => {
      this.state.config.blockedAddresses = this.state.config.blockedAddresses.filter((a) => a !== clean);
      this.state.config.updatedAt = new Date().toISOString();
      this.appendAudit({
        actorId,
        actorRole,
        action: 'ADDRESS_UNBLOCKED',
        detail: `إزالة حظر العنوان ${clean}`,
      });
      this.saveState();
      return [...this.state.config.blockedAddresses];
    });
  }

  // ---------------------------------------------------------------------------
  // Core Instant Automatic Execution Flow (ZERO mandatory manual approval!)
  // ---------------------------------------------------------------------------
  async executeInstantWithdrawal(input: InstantWithdrawalRequestInput): Promise<{
    withdrawal: InstantWithdrawalRecord;
    idempotentReplay: boolean;
  }> {
    if (!input.confirmedByUser) {
      throw new Error('يجب تأكيد المستخدم على تفاصيل العملية والرسوم قبل بدء السحب');
    }
    const idem = String(input.idempotencyKey || '').trim();
    if (idem.length < 8 || idem.length > 128) {
      throw new Error('مفتاح منع التكرار (idempotencyKey) مطلوب (8–128 حرفاً)');
    }

    // 1. Check duplicate/idempotency BEFORE anything else
    const existing = this.state.withdrawals.find((w) => w.idempotencyKey === idem);
    if (existing) {
      return { withdrawal: { ...existing, timeline: [...existing.timeline] }, idempotentReplay: true };
    }

    const amountMicro = parseUsdtToMicro(input.amountUsdt);
    if (amountMicro <= 0n) {
      throw new Error('يجب أن يكون مبلغ السحب أكبر من صفر');
    }

    const cfg = this.getConfig();
    const targetNetwork: TronEnvNetwork = cfg.network;
    const netCfg = getTronNetworkConfig(targetNetwork);
    const treasuryCfg = getTreasuryWalletConfig(targetNetwork);
    const cleanDest = String(input.destinationAddress || '').trim();
    const networkFeeMicro = BigInt(cfg.networkFeeMicro);
    const serviceFeeMicro = BigInt(cfg.serviceFeeMicro);
    const totalDebitMicro = amountMicro + networkFeeMicro + serviceFeeMicro;

    // 2. Create INITIATED -> VALIDATING record atomically
    const record = await this.runAtomic(() => {
      const now = new Date().toISOString();
      const wd: InstantWithdrawalRecord = {
        id: crypto.randomUUID(),
        referenceNumber: makeRef(),
        idempotencyKey: idem,
        userId: input.userId,
        userDisplayName: input.userDisplayName,
        network: targetNetwork,
        contractAddress: netCfg.usdtContractAddress,
        fromTreasuryAddress: treasuryCfg.treasuryWalletAddress,
        destinationAddress: cleanDest,
        amountMicro: amountMicro.toString(),
        networkFeeMicro: networkFeeMicro.toString(),
        serviceFeeMicro: serviceFeeMicro.toString(),
        totalDebitMicro: totalDebitMicro.toString(),
        status: 'INITIATED',
        confirmations: 0,
        requiredConfirmations: cfg.requiredConfirmations,
        riskFlags: [],
        timeline: [{ status: 'INITIATED', at: now, noteAr: 'تم استلام طلب السحب الفوري وتأكيد المستخدم' }],
        createdAt: now,
        updatedAt: now,
      };
      this.pushStep(wd, 'VALIDATING', 'بدء الفحوص الأمنية والسيولة والحدود الآلية');
      this.state.withdrawals.unshift(wd);
      this.saveState();
      return wd;
    });

    const blockSecurity = async (code: string, reasonAr: string, flag?: string) => {
      return this.runAtomic(() => {
        const wd = this.state.withdrawals.find((w) => w.id === record.id)!;
        if (flag) wd.riskFlags.push(flag);
        wd.failureCode = code;
        wd.failureReasonAr = reasonAr;
        this.pushStep(wd, 'SECURITY_BLOCKED', reasonAr);
        this.appendAudit({
          withdrawalId: wd.id,
          actorId: 'AUTO_RISK_ENGINE',
          actorRole: 'SYSTEM',
          action: 'WITHDRAWAL_SECURITY_BLOCKED',
          fromStatus: 'VALIDATING',
          toStatus: 'SECURITY_BLOCKED',
          detail: `${code}: ${reasonAr}`,
        });
        this.appendNotification({
          userId: wd.userId,
          withdrawalId: wd.id,
          referenceNumber: wd.referenceNumber,
          status: 'SECURITY_BLOCKED',
          titleAr: 'تم إيقاف طلب السحب تلقائياً',
          bodyAr: reasonAr,
        });
        this.saveState();
        return { withdrawal: { ...wd, timeline: [...wd.timeline] }, idempotentReplay: false };
      });
    };

    // 3. Automated Pre-Flight Security Checks
    if (cfg.emergencyStop) {
      return blockSecurity('EMERGENCY_STOP', EXTERNAL_WITHDRAWAL_MESSAGES_AR.EMERGENCY_STOP_ACTIVE, 'EMERGENCY_STOP');
    }
    if (!cfg.autoWithdrawalEnabled) {
      return blockSecurity('AUTO_WITHDRAWAL_DISABLED', EXTERNAL_WITHDRAWAL_MESSAGES_AR.DISABLED_OR_NOT_READY, 'AUTO_OFF');
    }
    if (input.network && input.network !== 'TRON_TRC20' && input.network !== targetNetwork) {
      return blockSecurity('INVALID_NETWORK', 'الشبكة المختارة لا تطابق شبكة TRON TRC20 المعتمدة.', 'NETWORK_MISMATCH');
    }
    if (!isValidTronAddress(cleanDest)) {
      return blockSecurity('INVALID_TRON_ADDRESS', 'عنوان TRON TRC20 غير صالح أو فشل فحص Base58Check.', 'INVALID_ADDRESS');
    }
    if (cfg.blockedAddresses.includes(cleanDest)) {
      return blockSecurity('BLOCKED_ADDRESS', 'العنوان المستلم مدرج في قائمة العناوين المحظورة أمنياً.', 'BLOCKLIST_HIT');
    }
    if (cleanDest === treasuryCfg.treasuryWalletAddress) {
      return blockSecurity('SELF_TREASURY_ADDRESS', 'لا يمكن السحب إلى عنوان محفظة الخزينة نفسها.', 'SELF_TREASURY');
    }
    if (!netCfg.usdtContractConfigured) {
      return blockSecurity('CONTRACT_NOT_CONFIGURED', 'عقد USDT لهذه الشبكة غير مضبوط أو غير متحقق منه.');
    }

    const userBal = this.getUserBalance(input.userId);
    const activeOk = input.accountActive ?? (userBal.accountStatus === 'ACTIVE');
    const securityFlagged = input.securityRestricted ?? userBal.securityFlagged;
    if (!activeOk) {
      return blockSecurity('ACCOUNT_RESTRICTED', 'حساب المستخدم غير نشط أو مجمد حالياً.', 'ACCOUNT_FROZEN');
    }
    if (securityFlagged) {
      return blockSecurity('ACCOUNT_SECURITY_FLAG', 'توجد قيود أمنية أو امتثال على الحساب تتطلب التحقق.', 'RISK_FLAG');
    }
    if (amountMicro < BigInt(cfg.minWithdrawalMicro)) {
      return blockSecurity('BELOW_MIN_LIMIT', `الحد الأدنى للسحب هو ${formatMicroToUsdt(cfg.minWithdrawalMicro, true)} USDT.`);
    }
    if (amountMicro > BigInt(cfg.maxWithdrawalMicro)) {
      return blockSecurity('ABOVE_MAX_LIMIT', `تجاوز الحد الأقصى للسحب في العملية الواحدة (${formatMicroToUsdt(cfg.maxWithdrawalMicro, true)} USDT).`, 'HIGH_AMOUNT');
    }

    // Daily limits (user + total treasury)
    const dayStartMs = Date.now() - 24 * 60 * 60 * 1000;
    const activeStatuses: InstantWithdrawalStatus[] = ['RESERVED', 'SIGNING', 'BROADCASTING', 'CONFIRMING', 'COMPLETED'];
    const last24hAll = this.state.withdrawals.filter(
      (w) => w.id !== record.id && activeStatuses.includes(w.status) && Date.parse(w.createdAt) >= dayStartMs
    );
    const user24h = last24hAll
      .filter((w) => w.userId === input.userId)
      .reduce((sum, w) => sum + BigInt(w.amountMicro), 0n);
    if (user24h + amountMicro > BigInt(cfg.dailyUserLimitMicro)) {
      return blockSecurity('DAILY_USER_LIMIT', `تجاوز الحد اليومي للمستخدم (${formatMicroToUsdt(cfg.dailyUserLimitMicro, true)} USDT).`, 'USER_DAILY_CAP');
    }
    const treasury24h = last24hAll.reduce((sum, w) => sum + BigInt(w.amountMicro), 0n);
    if (treasury24h + amountMicro > BigInt(cfg.dailyTreasuryLimitMicro)) {
      return blockSecurity('DAILY_TREASURY_LIMIT', `تجاوز الحد اليومي الإجمالي للخزينة (${formatMicroToUsdt(cfg.dailyTreasuryLimitMicro, true)} USDT).`, 'TREASURY_DAILY_CAP');
    }

    // User balance check
    const availCheck = BigInt(input.currentAvailableMicroOverride ?? userBal.availableMicro);
    if (availCheck < totalDebitMicro) {
      return blockSecurity(
        'INSUFFICIENT_BALANCE',
        `الرصيد المتاح غير كافٍ لتغطية المبلغ والرسوم (المطلوب ${formatMicroToUsdt(totalDebitMicro, true)} USDT).`
      );
    }

    // Signer readiness gate BEFORE reserving/broadcasting (fail closed, ZERO fake TXID)
    const signerStatus = this.signer.getConfigStatus();
    if (signerStatus.status !== 'SIGNER_READY') {
      return blockSecurity(
        'SIGNER_DISABLED',
        signerStatus.reasonAr || 'خدمة التوقيع الخارجي معطلة (SIGNER_DISABLED) — تم منع الإرسال الحقيقي.'
      );
    }

    // 4. Real On-Chain Treasury Liquidity & Fee Resource Check (NEVER rely on internal balance alone!)
    let snapshot: TreasuryOnChainSnapshot;
    try {
      snapshot = await this.chain.getTreasurySnapshot(
        targetNetwork,
        treasuryCfg.treasuryWalletAddress,
        netCfg.usdtContractAddress
      );
    } catch (err) {
      return this.runAtomic(() => {
        const wd = this.state.withdrawals.find((w) => w.id === record.id)!;
        wd.failureCode = 'RPC_DISCONNECTED';
        wd.failureReasonAr = err instanceof Error ? `تعذر التحقق من سيولة الخزينة على الشبكة: ${err.message}` : 'انقطع الاتصال بشبكة TRON قبل حجز الرصيد.';
        wd.failedAt = new Date().toISOString();
        this.pushStep(wd, 'FAILED', wd.failureReasonAr);
        this.appendAudit({
          withdrawalId: wd.id,
          actorId: 'AUTO_ENGINE',
          actorRole: 'SYSTEM',
          action: 'WITHDRAWAL_RPC_FAILED_PRE_RESERVE',
          fromStatus: 'VALIDATING',
          toStatus: 'FAILED',
          detail: wd.failureReasonAr,
        });
        this.saveState();
        return { withdrawal: { ...wd, timeline: [...wd.timeline] }, idempotentReplay: false };
      });
    }

    const onChainUsdt = BigInt(snapshot.usdtBalanceMicro);
    const reserveKeep = (onChainUsdt * BigInt(cfg.liquidityReserveRatioBps)) / 10_000n;
    const spendableUsdt = onChainUsdt > reserveKeep ? onChainUsdt - reserveKeep : 0n;
    if (!snapshot.activated || spendableUsdt < amountMicro) {
      return blockSecurity(
        'INSUFFICIENT_TREASURY_LIQUIDITY',
        `السيولة الفعلية المتاحة في محفظة التشغيل على السلسلة غير كافية بعد احتساب نسبة الاحتياطي (${cfg.liquidityReserveRatioBps / 100}%).`,
        'LIQUIDITY_LOW'
      );
    }
    if (!snapshot.sufficientForFees) {
      return blockSecurity(
        'INSUFFICIENT_GAS_RESOURCES',
        'موارد محفظة التشغيل (TRX / Energy / Bandwidth) غير كافية لتغطية رسوم شبكة TRON.',
        'GAS_LOW'
      );
    }

    // 5. Atomic Balance Reservation (Double-Entry)
    const reserveOutcome = await this.runAtomic(() => {
      const wd = this.state.withdrawals.find((w) => w.id === record.id)!;
      const bal = this.getOrCreateBalance(input.userId);
      const currentAvail = BigInt(bal.availableMicro);
      if (currentAvail < totalDebitMicro) {
        wd.failureCode = 'INSUFFICIENT_BALANCE';
        wd.failureReasonAr = 'الرصيد المتاح غير كافٍ لحظة الحجز الذري.';
        this.pushStep(wd, 'SECURITY_BLOCKED', wd.failureReasonAr);
        this.saveState();
        return { ok: false as const, wd: { ...wd, timeline: [...wd.timeline] } };
      }

      const nextAvail = currentAvail - totalDebitMicro;
      const nextReserved = BigInt(bal.reservedMicro) + totalDebitMicro;
      bal.availableMicro = nextAvail.toString();
      bal.reservedMicro = nextReserved.toString();
      bal.updatedAt = new Date().toISOString();

      wd.reserveJournalId = this.appendJournal([
        {
          withdrawalId: wd.id,
          referenceNumber: wd.referenceNumber,
          entryType: 'RESERVE',
          accountCode: `USER:${wd.userId}:USDT:AVAILABLE`,
          userId: wd.userId,
          direction: 'DEBIT',
          amountMicro: totalDebitMicro.toString(),
          balanceAfterMicro: nextAvail.toString(),
        },
        {
          withdrawalId: wd.id,
          referenceNumber: wd.referenceNumber,
          entryType: 'RESERVE',
          accountCode: `USER:${wd.userId}:USDT:RESERVED`,
          userId: wd.userId,
          direction: 'CREDIT',
          amountMicro: totalDebitMicro.toString(),
          balanceAfterMicro: nextReserved.toString(),
        },
      ]);

      this.pushStep(wd, 'RESERVED', `تم حجز ${formatMicroToUsdt(totalDebitMicro, true)} USDT ذرياً بنجاح`);
      this.appendAudit({
        withdrawalId: wd.id,
        actorId: 'AUTO_ENGINE',
        actorRole: 'SYSTEM',
        action: 'WITHDRAWAL_FUNDS_RESERVED',
        fromStatus: 'VALIDATING',
        toStatus: 'RESERVED',
        detail: `حجز ${formatMicroToUsdt(totalDebitMicro, true)} USDT (أصل + رسوم شبكة + رسوم خدمة)`,
      });
      this.appendNotification({
        userId: wd.userId,
        withdrawalId: wd.id,
        referenceNumber: wd.referenceNumber,
        status: 'RESERVED',
        titleAr: 'جاري تنفيذ السحب التلقائي',
        bodyAr: `تم حجز مبلغ ${formatMicroToUsdt(totalDebitMicro, true)} USDT وبدء التوقيع الآلي.`,
      });
      this.saveState();
      return { ok: true as const, wd: { ...wd } };
    });

    if (!reserveOutcome.ok) {
      return { withdrawal: reserveOutcome.wd, idempotentReplay: false };
    }

    // 6. Build TRC20 tx & call external secure signer (SIGNING)
    await this.runAtomic(() => {
      const wd = this.state.withdrawals.find((w) => w.id === record.id)!;
      this.pushStep(wd, 'SIGNING', 'بناء معاملة TRC20 وإرسالها إلى خدمة التوقيع الآمنة');
      this.saveState();
    });

    let unsignedTx: TronUnsignedTransaction;
    try {
      unsignedTx = await this.chain.buildTrc20TransferTx({
        network: targetNetwork,
        fromAddress: treasuryCfg.treasuryWalletAddress,
        toAddress: cleanDest,
        contractAddress: netCfg.usdtContractAddress,
        amountMicro,
      });
    } catch (err) {
      return {
        withdrawal: await this.refundConfirmedFailure(
          record.id,
          'TX_BUILD_FAILED',
          err instanceof Error ? `فشل بناء معاملة TRC20: ${err.message}` : 'تعذر بناء معاملة TRC20 قبل البث'
        ),
        idempotentReplay: false,
      };
    }

    const signed = await this.signer.signTransaction({
      withdrawalId: record.id,
      idempotencyKey: idem,
      network: targetNetwork,
      fromAddress: treasuryCfg.treasuryWalletAddress,
      toAddress: cleanDest,
      contractAddress: netCfg.usdtContractAddress,
      amountMicro: amountMicro.toString(),
      unsignedTx,
    });

    if (!signed.ok) {
      return {
        withdrawal: await this.refundConfirmedFailure(record.id, signed.code, signed.messageAr),
        idempotentReplay: false,
      };
    }

    // 7. Mark SIGNED separately from BROADCASTED (never treat signing as broadcast success!)
    await this.runAtomic(() => {
      const wd = this.state.withdrawals.find((w) => w.id === record.id)!;
      wd.signerProvider = signed.signerProvider;
      this.pushStep(wd, 'BROADCASTING', `تم التوقيع عبر ${signed.signerProvider} — لم يتم البث بعد`, 'SIGNED');
      this.saveState();
    });

    const broadcast = await this.chain.broadcastSignedTx(targetNetwork, signed.signedTx);
    if (!broadcast.ok || !broadcast.txid) {
      return {
        withdrawal: await this.refundConfirmedFailure(
          record.id,
          broadcast.code || 'BROADCAST_FAILED',
          broadcast.message || 'رفضت شبكة TRON بث المعاملة الموقعة'
        ),
        idempotentReplay: false,
      };
    }

    // 8. Move to CONFIRMING with real TXID (DO NOT refund on delay!)
    const confirmingWd = await this.runAtomic(() => {
      const wd = this.state.withdrawals.find((w) => w.id === record.id)!;
      wd.txHash = broadcast.txid!.toLowerCase();
      wd.broadcastedAt = new Date().toISOString();
      this.pushStep(wd, 'CONFIRMING', `تم البث بنجاح — TXID: ${wd.txHash} بانتظار التأكيدات`, 'BROADCASTED');
      this.appendAudit({
        withdrawalId: wd.id,
        actorId: 'AUTO_ENGINE',
        actorRole: 'SYSTEM',
        action: 'WITHDRAWAL_BROADCASTED',
        fromStatus: 'BROADCASTING',
        toStatus: 'CONFIRMING',
        detail: `TXID=${wd.txHash}`,
      });
      this.appendNotification({
        userId: wd.userId,
        withdrawalId: wd.id,
        referenceNumber: wd.referenceNumber,
        status: 'CONFIRMING',
        titleAr: 'تم إرسال التحويل إلى شبكة TRON',
        bodyAr: `معرف المعاملة: ${wd.txHash}. بانتظار اكتمال التأكيدات على الشبكة.`,
        txHash: wd.txHash,
      });
      this.saveState();
      return { ...wd, timeline: [...wd.timeline] };
    });

    // 9. Perform immediate first confirmation check (stays CONFIRMING if delayed)
    const tracked = await this.trackConfirmation(confirmingWd.id);
    return { withdrawal: tracked, idempotentReplay: false };
  }

  /**
   * Checks on-chain confirmation status for a CONFIRMING withdrawal.
   * - Delays keep status CONFIRMING and NEVER refund user balance.
   * - Confirmed SUCCESS settles principal & network/service fees separately.
   * - Proven on-chain failure (REVERT / OUT_OF_ENERGY / FAILED) refunds reservation atomically.
   */
  async trackConfirmation(withdrawalId: string): Promise<InstantWithdrawalRecord> {
    const existing = this.state.withdrawals.find((w) => w.id === withdrawalId);
    if (!existing) throw new Error('طلب السحب غير موجود');
    if (existing.status !== 'CONFIRMING' || !existing.txHash) {
      return { ...existing, timeline: [...existing.timeline] };
    }

    let check: OnChainTxCheckResult;
    try {
      check = await this.chain.getTransactionStatus(existing.network, existing.txHash);
    } catch {
      // Network delay / temporary unreachable -> KEEP CONFIRMING, NEVER refund!
      return { ...existing, timeline: [...existing.timeline] };
    }

    if (!check.found || check.receiptStatus === 'PENDING' || check.receiptStatus === 'UNKNOWN') {
      return this.runAtomic(() => {
        const wd = this.state.withdrawals.find((w) => w.id === withdrawalId)!;
        wd.confirmations = Math.max(wd.confirmations, check.confirmations || 0);
        wd.blockNumber = check.blockNumber ?? wd.blockNumber;
        wd.updatedAt = new Date().toISOString();
        this.saveState();
        return { ...wd, timeline: [...wd.timeline] };
      });
    }

    if (check.receiptStatus === 'REVERT' || check.receiptStatus === 'OUT_OF_ENERGY' || check.receiptStatus === 'FAILED') {
      return this.refundConfirmedFailure(
        withdrawalId,
        `ONCHAIN_${check.receiptStatus}`,
        `فشلت المعاملة على شبكة TRON (${check.receiptStatus}) — تم إرجاع الرصيد المحجوز بالكامل.`
      );
    }

    // SUCCESS — check required confirmations threshold
    if (check.confirmations < existing.requiredConfirmations) {
      return this.runAtomic(() => {
        const wd = this.state.withdrawals.find((w) => w.id === withdrawalId)!;
        wd.confirmations = check.confirmations;
        wd.blockNumber = check.blockNumber ?? wd.blockNumber;
        wd.updatedAt = new Date().toISOString();
        this.saveState();
        return { ...wd, timeline: [...wd.timeline] };
      });
    }

    // Settle atomically (principal + separate network fee + separate service fee)
    return this.runAtomic(() => {
      const wd = this.state.withdrawals.find((w) => w.id === withdrawalId)!;
      if (wd.status === 'COMPLETED' && wd.settleJournalId) {
        return { ...wd, timeline: [...wd.timeline] };
      }

      const bal = this.getOrCreateBalance(wd.userId);
      const totalDebit = BigInt(wd.totalDebitMicro);
      const principal = BigInt(wd.amountMicro);
      const netFee = BigInt(wd.networkFeeMicro);
      const svcFee = BigInt(wd.serviceFeeMicro);
      const curReserved = BigInt(bal.reservedMicro);
      const nextReserved = curReserved >= totalDebit ? curReserved - totalDebit : 0n;
      bal.reservedMicro = nextReserved.toString();
      bal.updatedAt = new Date().toISOString();

      const entries: Array<Omit<InstantWithdrawalLedgerEntry, 'id' | 'journalId' | 'createdAt'>> = [
        {
          withdrawalId: wd.id,
          referenceNumber: wd.referenceNumber,
          entryType: 'SETTLE_PRINCIPAL',
          accountCode: `USER:${wd.userId}:USDT:RESERVED`,
          userId: wd.userId,
          direction: 'DEBIT',
          amountMicro: totalDebit.toString(),
          balanceAfterMicro: nextReserved.toString(),
        },
        {
          withdrawalId: wd.id,
          referenceNumber: wd.referenceNumber,
          entryType: 'SETTLE_PRINCIPAL',
          accountCode: `SYS:TREASURY:USDT:${wd.network.toUpperCase()}`,
          userId: null,
          direction: 'CREDIT',
          amountMicro: principal.toString(),
          balanceAfterMicro: '0',
        },
      ];
      if (netFee > 0n) {
        entries.push({
          withdrawalId: wd.id,
          referenceNumber: wd.referenceNumber,
          entryType: 'SETTLE_NETWORK_FEE',
          accountCode: `SYS:FEE:TRON_NETWORK:${wd.network.toUpperCase()}`,
          userId: null,
          direction: 'CREDIT',
          amountMicro: netFee.toString(),
          balanceAfterMicro: '0',
        });
      }
      if (svcFee > 0n) {
        entries.push({
          withdrawalId: wd.id,
          referenceNumber: wd.referenceNumber,
          entryType: 'SETTLE_SERVICE_FEE',
          accountCode: `SYS:REVENUE:USDT_WITHDRAWAL_FEE`,
          userId: null,
          direction: 'CREDIT',
          amountMicro: svcFee.toString(),
          balanceAfterMicro: '0',
        });
      }

      wd.settleJournalId = this.appendJournal(entries);
      wd.confirmations = check.confirmations;
      wd.blockNumber = check.blockNumber ?? undefined;
      wd.completedAt = new Date().toISOString();
      this.pushStep(wd, 'COMPLETED', `اكتمل السحب وتأكد على الشبكة (${check.confirmations}/${wd.requiredConfirmations})`);
      this.appendAudit({
        withdrawalId: wd.id,
        actorId: 'AUTO_ENGINE',
        actorRole: 'SYSTEM',
        action: 'WITHDRAWAL_COMPLETED_ONCHAIN',
        fromStatus: 'CONFIRMING',
        toStatus: 'COMPLETED',
        detail: `TXID=${wd.txHash}, confirmations=${check.confirmations}, principal=${formatMicroToUsdt(principal, true)}, netFee=${formatMicroToUsdt(netFee, true)}`,
      });
      this.appendNotification({
        userId: wd.userId,
        withdrawalId: wd.id,
        referenceNumber: wd.referenceNumber,
        status: 'COMPLETED',
        titleAr: 'اكتمل السحب التلقائي بنجاح',
        bodyAr: `تم تحويل ${formatMicroToUsdt(principal, true)} USDT إلى محفظتك الخارجية (${wd.txHash}).`,
        txHash: wd.txHash,
      });
      this.saveState();
      return { ...wd, timeline: [...wd.timeline] };
    });
  }

  private async refundConfirmedFailure(
    withdrawalId: string,
    code: string,
    reasonAr: string
  ): Promise<InstantWithdrawalRecord> {
    return this.runAtomic(() => {
      const wd = this.state.withdrawals.find((w) => w.id === withdrawalId)!;
      if (wd.refundJournalId || wd.settleJournalId) {
        return { ...wd, timeline: [...wd.timeline] };
      }

      const bal = this.getOrCreateBalance(wd.userId);
      const totalDebit = BigInt(wd.totalDebitMicro);
      const curReserved = BigInt(bal.reservedMicro);
      const nextReserved = curReserved >= totalDebit ? curReserved - totalDebit : 0n;
      const nextAvail = BigInt(bal.availableMicro) + totalDebit;
      bal.reservedMicro = nextReserved.toString();
      bal.availableMicro = nextAvail.toString();
      bal.updatedAt = new Date().toISOString();

      wd.refundJournalId = this.appendJournal([
        {
          withdrawalId: wd.id,
          referenceNumber: wd.referenceNumber,
          entryType: 'REFUND',
          accountCode: `USER:${wd.userId}:USDT:RESERVED`,
          userId: wd.userId,
          direction: 'DEBIT',
          amountMicro: totalDebit.toString(),
          balanceAfterMicro: nextReserved.toString(),
        },
        {
          withdrawalId: wd.id,
          referenceNumber: wd.referenceNumber,
          entryType: 'REFUND',
          accountCode: `USER:${wd.userId}:USDT:AVAILABLE`,
          userId: wd.userId,
          direction: 'CREDIT',
          amountMicro: totalDebit.toString(),
          balanceAfterMicro: nextAvail.toString(),
        },
      ]);

      const prev = wd.status;
      wd.failureCode = code;
      wd.failureReasonAr = reasonAr;
      wd.failedAt = new Date().toISOString();
      this.pushStep(wd, 'FAILED', reasonAr);
      this.appendAudit({
        withdrawalId: wd.id,
        actorId: 'AUTO_ENGINE',
        actorRole: 'SYSTEM',
        action: 'WITHDRAWAL_FAILED_REFUNDED',
        fromStatus: prev,
        toStatus: 'FAILED',
        detail: `${code}: ${reasonAr}`,
      });
      this.appendNotification({
        userId: wd.userId,
        withdrawalId: wd.id,
        referenceNumber: wd.referenceNumber,
        status: 'FAILED',
        titleAr: 'فشل السحب وتم إرجاع الرصيد',
        bodyAr: `${reasonAr} أُعيد مبلغ ${formatMicroToUsdt(totalDebit, true)} USDT إلى رصيدك المتاح.`,
        txHash: wd.txHash,
      });
      this.saveState();
      return { ...wd, timeline: [...wd.timeline] };
    });
  }

  // ---------------------------------------------------------------------------
  // Read APIs
  // ---------------------------------------------------------------------------
  getUserHistory(userId: string): InstantWithdrawalRecord[] {
    return this.state.withdrawals
      .filter((w) => w.userId === userId)
      .map((w) => ({ ...w, timeline: [...w.timeline] }));
  }

  getUserNotifications(userId: string): InstantWithdrawalNotification[] {
    return this.state.notifications.filter((n) => n.userId === userId).map((n) => ({ ...n }));
  }

  getAdminDashboard() {
    const counts = {
      completed: 0,
      confirming: 0,
      failed: 0,
      securityBlocked: 0,
    };
    let totalCompletedMicro = 0n;
    for (const w of this.state.withdrawals) {
      if (w.status === 'COMPLETED') {
        counts.completed += 1;
        totalCompletedMicro += BigInt(w.amountMicro);
      } else if (w.status === 'CONFIRMING') counts.confirming += 1;
      else if (w.status === 'FAILED') counts.failed += 1;
      else if (w.status === 'SECURITY_BLOCKED') counts.securityBlocked += 1;
    }
    return {
      config: this.getConfig(),
      readiness: this.getProductionReadiness(),
      stats: {
        ...counts,
        total: this.state.withdrawals.length,
        totalCompletedMicro: totalCompletedMicro.toString(),
        totalCompletedFormatted: formatMicroToUsdt(totalCompletedMicro, true),
      },
      withdrawals: this.state.withdrawals.slice(0, 100).map((w) => ({ ...w, timeline: [...w.timeline] })),
      auditLogs: this.state.auditLogs.slice(0, 100),
      ledgerEntriesCount: this.state.ledgerEntries.length,
    };
  }
}

export const defaultInstantWithdrawalEngine = new InstantWithdrawalEngine();
