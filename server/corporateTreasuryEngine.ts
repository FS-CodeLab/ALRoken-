import crypto from 'node:crypto';
import fs from 'node:fs';
import PDFDocument from 'pdfkit';
import { formatAssetUnits, parseAssetAmountToUnits } from '../src/lib/assetMath.ts';
import { TRON_NETWORK_META } from '../src/lib/usdtUtils.ts';
import {
  encryptAesGcmJson,
  decryptAesGcmJson,
  sanitizePlainText,
} from './securityEngine.ts';
import {
  FONT_AR_BOLD,
  FONT_AR_REGULAR,
  FONT_MONO,
  hasArabic,
  toVisualPdfLine,
} from './pdfArabicShaper.ts';

export type TreasuryAssetType = 'FIAT' | 'CRYPTO';

export interface SupportedAssetRecord {
  code: string;
  nameAr: string;
  nameEn: string;
  symbol: string;
  assetType: TreasuryAssetType;
  decimals: number;
  network?: string;
  contractAddress?: string;
  enabled: boolean;
  depositsEnabled: boolean;
  withdrawalsEnabled: boolean;
  disbursementsEnabled: boolean;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface CorporateAccountBalance {
  assetCode: string;
  availableUnits: string;
  lockedUnits: string;
  totalDepositsUnits: string;
  totalExpensesUnits: string;
  totalAssistanceUnits: string;
  totalTransfersUnits: string;
  totalFeesUnits: string;
  updatedAtIso: string;
}

export type CorporateDepositSourceType =
  | 'CASH'
  | 'BANK_OR_GATEWAY'
  | 'USDT_EXTERNAL'
  | 'INTERNAL_CORPORATE';

export type CorporateDepositStatus =
  | 'PENDING'
  | 'UNDER_REVIEW'
  | 'APPROVED'
  | 'REJECTED'
  | 'COMPLETED';

export interface CorporateDepositRecord {
  id: string;
  accountCode: string;
  assetCode: string;
  sourceType: CorporateDepositSourceType;
  amountUnits: string;
  feeUnits: string;
  paymentReference: string;
  txHash?: string;
  fromWalletOrAccount?: string;
  verifiedOnChain: boolean;
  notes?: string;
  status: CorporateDepositStatus;
  requestedByUid: string;
  requestedByEmail: string;
  requestedByRole: string;
  reviewedByUid?: string;
  reviewedByEmail?: string;
  rejectionReason?: string;
  journalTxId?: string;
  createdAtIso: string;
  updatedAtIso: string;
  completedAtIso?: string;
}

export type DisbursementRecipientType =
  | 'CITIZEN'
  | 'ASSISTANCE_BENEFICIARY'
  | 'EMPLOYEE'
  | 'MERCHANT'
  | 'INSTITUTION'
  | 'EXTERNAL_WALLET';

export type DisbursementStatus =
  | 'PENDING_APPROVAL'
  | 'APPROVED'
  | 'EXECUTED'
  | 'REJECTED';

export interface CorporateDisbursementRecord {
  id: string;
  accountCode: string;
  assetCode: string;
  recipientType: DisbursementRecipientType;
  recipientName: string;
  recipientRef: string;
  recipientUserId?: string;
  amountUnits: string;
  feeUnits: string;
  purpose: string;
  idempotencyKey: string;
  status: DisbursementStatus;
  requireDualApproval: boolean;
  requestedByUid: string;
  requestedByEmail: string;
  requestedByRole: string;
  approvedByUid?: string;
  approvedByEmail?: string;
  rejectionReason?: string;
  lockJournalTxId: string;
  settlementJournalTxId?: string;
  createdAtIso: string;
  updatedAtIso: string;
  executedAtIso?: string;
}

export type AssistanceProgramStatus =
  | 'DRAFT'
  | 'PENDING_APPROVAL'
  | 'APPROVED'
  | 'SCHEDULED'
  | 'PROCESSING'
  | 'PAID'
  | 'FAILED'
  | 'CANCELLED';

export type BeneficiaryStatus =
  | 'DRAFT'
  | 'PENDING_APPROVAL'
  | 'APPROVED'
  | 'SCHEDULED'
  | 'PROCESSING'
  | 'PAID'
  | 'FAILED'
  | 'CANCELLED';

export interface AssistanceBeneficiaryRecord {
  id: string;
  programId: string;
  beneficiaryRef: string;
  fullName: string;
  phoneE164: string;
  accountNumber?: string;
  userId?: string;
  amountUnits: string;
  status: BeneficiaryStatus;
  paymentIdempotencyKey: string;
  journalTxId?: string;
  errorMessage?: string;
  addedAtIso: string;
  paidAtIso?: string;
}

export interface AssistanceProgramRecord {
  id: string;
  code: string;
  titleAr: string;
  descriptionAr?: string;
  assetCode: string;
  budgetUnits: string;
  allocatedUnits: string;
  disbursedUnits: string;
  scheduledDateIso?: string;
  status: AssistanceProgramStatus;
  createdByUid: string;
  createdByEmail: string;
  approvedByUid?: string;
  approvedByEmail?: string;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface LedgerEntryLine {
  accountKey: string;
  direction: 'DEBIT' | 'CREDIT';
  amountUnits: string;
}

export interface LedgerJournalTxRecord {
  txId: string;
  assetCode: string;
  category:
    | 'CORPORATE_DEPOSIT'
    | 'DISBURSEMENT_LOCK'
    | 'DISBURSEMENT_SETTLEMENT'
    | 'DISBURSEMENT_UNLOCK'
    | 'ASSISTANCE_PAYOUT'
    | 'REVERSAL';
  referenceId: string;
  description: string;
  actorUid: string;
  actorEmail: string;
  reversalOfTxId?: string;
  lines: LedgerEntryLine[];
  createdAtIso: string;
}

export interface FinancialAuditLogRecord {
  id: string;
  action: string;
  entityType: string;
  entityId: string;
  actorUid: string;
  actorEmail: string;
  actorRole: string;
  summary: string;
  createdAtIso: string;
}

export interface CorporateTreasuryState {
  version: number;
  corporateAccountCode: string;
  corporateAccountNameAr: string;
  requireDualApproval: boolean;
  supportedAssets: SupportedAssetRecord[];
  balances: Record<string, CorporateAccountBalance>;
  deposits: CorporateDepositRecord[];
  disbursements: CorporateDisbursementRecord[];
  programs: AssistanceProgramRecord[];
  beneficiaries: AssistanceBeneficiaryRecord[];
  ledger: LedgerJournalTxRecord[];
  auditLogs: FinancialAuditLogRecord[];
}

export interface CorporateTreasuryActor {
  uid: string;
  email: string;
  role: string;
}

export interface CorporateTreasuryEngineOptions {
  storagePath?: string;
  requireDualApproval?: boolean;
  onUsdtAssistanceCredit?: (params: {
    userId: string;
    amountUnits: string;
    referenceId: string;
    programTitle: string;
  }) => Promise<void>;
}

const DEFAULT_STORAGE_PATH = '/tmp/rukn_corporate_treasury_v1.enc';
const MAIN_ACCOUNT_CODE = 'ALRUKN_MAIN_TREASURY';
const MAIN_ACCOUNT_NAME_AR = 'الحساب المؤسسي الرئيسي – ALRUKN CORPORATE TREASURY';

function nowIso(): string {
  return new Date().toISOString();
}

function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

function normalizeAssetCode(raw: string): string {
  const code = String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_]/g, '');
  if (!/^[A-Z][A-Z0-9_]{1,11}$/.test(code)) {
    throw new Error('رمز العملة غير صالح (أحرف إنجليزية كبيرة 2-12 خانة)');
  }
  return code;
}

function normalizePhoneLite(raw: string): string {
  const cleaned = String(raw || '').trim().replace(/[\s\-()]/g, '');
  if (!cleaned) return '';
  if (cleaned.startsWith('+')) return cleaned;
  if (cleaned.startsWith('00')) return `+${cleaned.slice(2)}`;
  if (cleaned.startsWith('05') && cleaned.length === 10) return `+970${cleaned.slice(1)}`;
  if (cleaned.startsWith('01') && cleaned.length === 11) return `+20${cleaned.slice(1)}`;
  return cleaned;
}

function csvSafeCell(value: unknown): string {
  const raw = String(value ?? '');
  const trimmed = raw.replace(/\r?\n/g, ' ');
  // Neutralize Excel formula injection
  const guarded = /^[=+\-@\t\r]/.test(trimmed) ? `'${trimmed}` : trimmed;
  if (/[",]/.test(guarded)) {
    return `"${guarded.replace(/"/g, '""')}"`;
  }
  return guarded;
}

function createInitialState(requireDualApproval: boolean): CorporateTreasuryState {
  const ts = nowIso();
  const seededAssets: SupportedAssetRecord[] = [
    {
      code: 'ILS',
      nameAr: 'شيكل إسرائيلي',
      nameEn: 'Israeli New Shekel',
      symbol: '₪',
      assetType: 'FIAT',
      decimals: 2,
      enabled: true,
      depositsEnabled: true,
      withdrawalsEnabled: true,
      disbursementsEnabled: true,
      createdAtIso: ts,
      updatedAtIso: ts,
    },
    {
      code: 'USD',
      nameAr: 'دولار أمريكي',
      nameEn: 'US Dollar',
      symbol: '$',
      assetType: 'FIAT',
      decimals: 2,
      enabled: true,
      depositsEnabled: true,
      withdrawalsEnabled: true,
      disbursementsEnabled: true,
      createdAtIso: ts,
      updatedAtIso: ts,
    },
    {
      code: 'JOD',
      nameAr: 'دينار أردني',
      nameEn: 'Jordanian Dinar',
      symbol: 'JD',
      assetType: 'FIAT',
      decimals: 3,
      enabled: true,
      depositsEnabled: true,
      withdrawalsEnabled: true,
      disbursementsEnabled: true,
      createdAtIso: ts,
      updatedAtIso: ts,
    },
    {
      code: 'EGP',
      nameAr: 'جنيه مصري',
      nameEn: 'Egyptian Pound',
      symbol: 'E£',
      assetType: 'FIAT',
      decimals: 2,
      enabled: true,
      depositsEnabled: true,
      withdrawalsEnabled: true,
      disbursementsEnabled: true,
      createdAtIso: ts,
      updatedAtIso: ts,
    },
    {
      code: 'USDT',
      nameAr: 'تيثر (TRC20)',
      nameEn: 'Tether USD (TRC20)',
      symbol: 'USDT',
      assetType: 'CRYPTO',
      decimals: 6,
      network: 'TRON_NILE',
      contractAddress: TRON_NETWORK_META.TRON_NILE.defaultUsdtContract,
      enabled: true,
      depositsEnabled: true,
      withdrawalsEnabled: false,
      disbursementsEnabled: true,
      createdAtIso: ts,
      updatedAtIso: ts,
    },
  ];

  const balances: Record<string, CorporateAccountBalance> = {};
  for (const a of seededAssets) {
    balances[a.code] = {
      assetCode: a.code,
      availableUnits: '0',
      lockedUnits: '0',
      totalDepositsUnits: '0',
      totalExpensesUnits: '0',
      totalAssistanceUnits: '0',
      totalTransfersUnits: '0',
      totalFeesUnits: '0',
      updatedAtIso: ts,
    };
  }

  return {
    version: 1,
    corporateAccountCode: MAIN_ACCOUNT_CODE,
    corporateAccountNameAr: MAIN_ACCOUNT_NAME_AR,
    requireDualApproval,
    supportedAssets: seededAssets,
    balances,
    deposits: [],
    disbursements: [],
    programs: [],
    beneficiaries: [],
    ledger: [],
    auditLogs: [],
  };
}

function emptyBalance(assetCode: string): CorporateAccountBalance {
  return {
    assetCode,
    availableUnits: '0',
    lockedUnits: '0',
    totalDepositsUnits: '0',
    totalExpensesUnits: '0',
    totalAssistanceUnits: '0',
    totalTransfersUnits: '0',
    totalFeesUnits: '0',
    updatedAtIso: nowIso(),
  };
}

export class CorporateTreasuryEngine {
  private readonly storagePath: string;
  private readonly memoryOnly: boolean;
  private readonly defaultDualApproval: boolean;
  private readonly onUsdtAssistanceCredit?: CorporateTreasuryEngineOptions['onUsdtAssistanceCredit'];
  private state: CorporateTreasuryState;
  private mutex: Promise<void> = Promise.resolve();

  constructor(options: CorporateTreasuryEngineOptions = {}) {
    this.storagePath = options.storagePath || DEFAULT_STORAGE_PATH;
    this.memoryOnly = this.storagePath === ':memory:';
    this.defaultDualApproval = options.requireDualApproval ?? true;
    this.onUsdtAssistanceCredit = options.onUsdtAssistanceCredit;
    this.state = this.loadState();
  }

  private loadState(): CorporateTreasuryState {
    if (this.memoryOnly) {
      return createInitialState(this.defaultDualApproval);
    }
    try {
      if (fs.existsSync(this.storagePath)) {
        const raw = fs.readFileSync(this.storagePath, 'utf8').trim();
        if (raw) {
          const parsed = decryptAesGcmJson<CorporateTreasuryState>(raw);
          if (parsed && Array.isArray(parsed.supportedAssets) && parsed.balances) {
            return parsed;
          }
        }
      }
    } catch {
      // Fallback safely to clean initial state if sealed file unreadable
    }
    return createInitialState(this.defaultDualApproval);
  }

  private persistState(): void {
    if (this.memoryOnly) return;
    try {
      const sealed = encryptAesGcmJson(this.state);
      fs.writeFileSync(this.storagePath, sealed, { mode: 0o600 });
    } catch {
      // Keep running in memory if disk path is read-only
    }
  }

  private async runAtomic<T>(fn: () => Promise<T> | T): Promise<T> {
    let release!: () => void;
    const prev = this.mutex;
    this.mutex = new Promise<void>((resolve) => {
      release = resolve;
    });
    await prev;
    try {
      const result = await fn();
      this.persistState();
      return result;
    } finally {
      release();
    }
  }

  private requireAsset(assetCodeInput: string): SupportedAssetRecord {
    const code = normalizeAssetCode(assetCodeInput);
    const asset = this.state.supportedAssets.find((a) => a.code === code);
    if (!asset) {
      throw new Error(`العملة ${code} غير مسجلة في النظام المؤسسي`);
    }
    return asset;
  }

  private ensureBalance(assetCode: string): CorporateAccountBalance {
    if (!this.state.balances[assetCode]) {
      this.state.balances[assetCode] = emptyBalance(assetCode);
    }
    return this.state.balances[assetCode];
  }

  private appendAudit(
    actor: CorporateTreasuryActor,
    action: string,
    entityType: string,
    entityId: string,
    summary: string
  ): void {
    this.state.auditLogs.unshift({
      id: makeId('aud'),
      action,
      entityType,
      entityId,
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      summary: sanitizePlainText(summary, 300),
      createdAtIso: nowIso(),
    });
    if (this.state.auditLogs.length > 1000) {
      this.state.auditLogs = this.state.auditLogs.slice(0, 1000);
    }
  }

  private appendJournal(params: {
    assetCode: string;
    category: LedgerJournalTxRecord['category'];
    referenceId: string;
    description: string;
    actor: CorporateTreasuryActor;
    reversalOfTxId?: string;
    lines: LedgerEntryLine[];
  }): LedgerJournalTxRecord {
    let debitTotal = 0n;
    let creditTotal = 0n;
    for (const line of params.lines) {
      const amt = BigInt(line.amountUnits);
      if (amt <= 0n) {
        throw new Error('قيد دفتر الأستاذ يجب أن يحتوي مبالغ موجبة فقط');
      }
      if (line.direction === 'DEBIT') debitTotal += amt;
      else creditTotal += amt;
    }
    if (debitTotal !== creditTotal || debitTotal === 0n) {
      throw new Error(
        `خلل في توازن القيد المزدوج للعملة ${params.assetCode} (مدين: ${debitTotal} ≠ دائن: ${creditTotal})`
      );
    }

    const tx: LedgerJournalTxRecord = {
      txId: makeId('jrn'),
      assetCode: params.assetCode,
      category: params.category,
      referenceId: params.referenceId,
      description: sanitizePlainText(params.description, 260),
      actorUid: params.actor.uid,
      actorEmail: params.actor.email,
      reversalOfTxId: params.reversalOfTxId,
      lines: params.lines,
      createdAtIso: nowIso(),
    };
    this.state.ledger.unshift(tx);
    return tx;
  }

  // -------------------------------------------------------------------------
  // 1. Assets Management
  // -------------------------------------------------------------------------
  listAssets(): SupportedAssetRecord[] {
    return this.state.supportedAssets.map((a) => ({ ...a }));
  }

  async addOrUpdateAsset(
    actor: CorporateTreasuryActor,
    input: {
      code: string;
      nameAr: string;
      nameEn?: string;
      symbol?: string;
      assetType?: TreasuryAssetType;
      decimals?: number;
      network?: string;
      contractAddress?: string;
      enabled?: boolean;
      depositsEnabled?: boolean;
      withdrawalsEnabled?: boolean;
      disbursementsEnabled?: boolean;
    }
  ): Promise<SupportedAssetRecord> {
    return this.runAtomic(() => {
      const code = normalizeAssetCode(input.code);
      const existing = this.state.supportedAssets.find((a) => a.code === code);
      const ts = nowIso();

      if (existing) {
        const updated: SupportedAssetRecord = {
          ...existing,
          nameAr: input.nameAr ? sanitizePlainText(input.nameAr, 60) : existing.nameAr,
          nameEn: input.nameEn ? sanitizePlainText(input.nameEn, 60) : existing.nameEn,
          symbol: input.symbol ? sanitizePlainText(input.symbol, 10) : existing.symbol,
          network: input.network !== undefined ? sanitizePlainText(input.network, 40) : existing.network,
          contractAddress:
            input.contractAddress !== undefined
              ? sanitizePlainText(input.contractAddress, 64)
              : existing.contractAddress,
          enabled: input.enabled !== undefined ? Boolean(input.enabled) : existing.enabled,
          depositsEnabled:
            input.depositsEnabled !== undefined
              ? Boolean(input.depositsEnabled)
              : existing.depositsEnabled,
          withdrawalsEnabled:
            input.withdrawalsEnabled !== undefined
              ? Boolean(input.withdrawalsEnabled)
              : existing.withdrawalsEnabled,
          disbursementsEnabled:
            input.disbursementsEnabled !== undefined
              ? Boolean(input.disbursementsEnabled)
              : existing.disbursementsEnabled,
          updatedAtIso: ts,
        };
        const idx = this.state.supportedAssets.findIndex((a) => a.code === code);
        this.state.supportedAssets[idx] = updated;
        this.appendAudit(actor, 'ASSET_UPDATED', 'ASSET', code, `تحديث إعدادات العملة ${code}`);
        return { ...updated };
      }

      const decimals = Math.trunc(Number(input.decimals ?? 2));
      if (!Number.isFinite(decimals) || decimals < 0 || decimals > 8) {
        throw new Error('عدد الخانات العشرية يجب أن يكون بين 0 و 8');
      }
      const created: SupportedAssetRecord = {
        code,
        nameAr: sanitizePlainText(input.nameAr, 60) || code,
        nameEn: sanitizePlainText(input.nameEn || code, 60),
        symbol: sanitizePlainText(input.symbol || code, 10),
        assetType: input.assetType === 'CRYPTO' ? 'CRYPTO' : 'FIAT',
        decimals,
        network: input.network ? sanitizePlainText(input.network, 40) : undefined,
        contractAddress: input.contractAddress
          ? sanitizePlainText(input.contractAddress, 64)
          : undefined,
        enabled: input.enabled !== false,
        depositsEnabled: input.depositsEnabled !== false,
        withdrawalsEnabled: input.withdrawalsEnabled === true,
        disbursementsEnabled: input.disbursementsEnabled !== false,
        createdAtIso: ts,
        updatedAtIso: ts,
      };
      this.state.supportedAssets.push(created);
      this.ensureBalance(code);
      this.appendAudit(
        actor,
        'ASSET_ADDED',
        'ASSET',
        code,
        `إضافة عملة جديدة ${code} (${created.decimals} خانات عشرية)`
      );
      return { ...created };
    });
  }

  // -------------------------------------------------------------------------
  // 2. Corporate Deposits (Deduplicated + 5-State Workflow)
  // -------------------------------------------------------------------------
  listDeposits(): CorporateDepositRecord[] {
    return this.state.deposits.map((d) => ({ ...d }));
  }

  async createCorporateDeposit(
    actor: CorporateTreasuryActor,
    input: {
      assetCode: string;
      sourceType: CorporateDepositSourceType;
      amount: string;
      fee?: string;
      paymentReference: string;
      txHash?: string;
      fromWalletOrAccount?: string;
      verifiedOnChain?: boolean;
      notes?: string;
    }
  ): Promise<CorporateDepositRecord> {
    return this.runAtomic(() => {
      const asset = this.requireAsset(input.assetCode);
      if (!asset.enabled || !asset.depositsEnabled) {
        throw new Error(`الإيداعات غير مفعلة حالياً للعملة ${asset.code}`);
      }
      const amountUnits = parseAssetAmountToUnits(input.amount, asset.decimals);
      if (amountUnits <= 0n) {
        throw new Error('مبلغ الإيداع يجب أن يكون أكبر من صفر');
      }
      const feeUnits = input.fee ? parseAssetAmountToUnits(input.fee, asset.decimals) : 0n;
      if (feeUnits >= amountUnits) {
        throw new Error('الرسوم لا يمكن أن تساوي أو تتجاوز مبلغ الإيداع');
      }
      const paymentReference = sanitizePlainText(input.paymentReference, 120);
      if (!paymentReference) {
        throw new Error('المرجع المالي للإيداع مطلوب لمنع التكرار');
      }
      if (
        this.state.deposits.some(
          (d) => d.paymentReference.toLowerCase() === paymentReference.toLowerCase()
        )
      ) {
        throw new Error(`المرجع المالي "${paymentReference}" مسجل مسبقاً — تم منع التكرار`);
      }

      const txHash = input.txHash ? sanitizePlainText(input.txHash, 120) : undefined;
      if (txHash) {
        if (
          this.state.deposits.some(
            (d) => d.txHash && d.txHash.toLowerCase() === txHash.toLowerCase()
          )
        ) {
          throw new Error(`معرف المعاملة tx_hash مسجل مسبقاً — تم منع التكرار`);
        }
      }
      if (input.sourceType === 'USDT_EXTERNAL' && !txHash) {
        throw new Error('إيداع USDT الخارجي يتطلب رقم المعاملة على الشبكة (tx_hash)');
      }

      const ts = nowIso();
      const record: CorporateDepositRecord = {
        id: makeId('dep'),
        accountCode: this.state.corporateAccountCode,
        assetCode: asset.code,
        sourceType: input.sourceType,
        amountUnits: amountUnits.toString(),
        feeUnits: feeUnits.toString(),
        paymentReference,
        txHash,
        fromWalletOrAccount: input.fromWalletOrAccount
          ? sanitizePlainText(input.fromWalletOrAccount, 120)
          : undefined,
        verifiedOnChain: Boolean(input.verifiedOnChain),
        notes: input.notes ? sanitizePlainText(input.notes, 300) : undefined,
        status: 'PENDING',
        requestedByUid: actor.uid,
        requestedByEmail: actor.email,
        requestedByRole: actor.role,
        createdAtIso: ts,
        updatedAtIso: ts,
      };

      this.state.deposits.unshift(record);
      this.appendAudit(
        actor,
        'DEPOSIT_CREATED',
        'CORPORATE_DEPOSIT',
        record.id,
        `تسجيل إيداع مؤسسي ${formatAssetUnits(amountUnits, asset.decimals)} ${asset.code} (${record.sourceType})`
      );
      return { ...record };
    });
  }

  async reviewAndTransitionDeposit(
    actor: CorporateTreasuryActor,
    depositId: string,
    decision: 'UNDER_REVIEW' | 'APPROVE' | 'COMPLETE' | 'REJECT',
    options?: { rejectionReason?: string; verifiedOnChain?: boolean }
  ): Promise<CorporateDepositRecord> {
    return this.runAtomic(() => {
      const idx = this.state.deposits.findIndex((d) => d.id === depositId);
      if (idx === -1) throw new Error('طلب الإيداع غير موجود');
      const dep = this.state.deposits[idx];
      if (dep.status === 'COMPLETED' || dep.status === 'REJECTED') {
        throw new Error(`لا يمكن تعديل إيداع في الحالة النهائية (${dep.status})`);
      }

      const asset = this.requireAsset(dep.assetCode);
      if (options?.verifiedOnChain === true) {
        dep.verifiedOnChain = true;
      }

      if (actor.role === 'AUDITOR') {
        throw new Error('صلاحية المدقق (AUDITOR) للقراءة والمراجعة فقط ولا تسمح باعتماد أو رفض الإيداعات');
      }

      if (decision === 'UNDER_REVIEW') {
        dep.status = 'UNDER_REVIEW';
        dep.reviewedByUid = actor.uid;
        dep.reviewedByEmail = actor.email;
        dep.updatedAtIso = nowIso();
        this.appendAudit(actor, 'DEPOSIT_UNDER_REVIEW', 'CORPORATE_DEPOSIT', dep.id, 'تحويل الإيداع لقيد المراجعة');
        return { ...dep };
      }

      if (decision === 'REJECT') {
        dep.status = 'REJECTED';
        dep.reviewedByUid = actor.uid;
        dep.reviewedByEmail = actor.email;
        dep.rejectionReason = sanitizePlainText(options?.rejectionReason || 'مرفوض من الإدارة المالية', 240);
        dep.updatedAtIso = nowIso();
        this.appendAudit(actor, 'DEPOSIT_REJECTED', 'CORPORATE_DEPOSIT', dep.id, `رفض الإيداع: ${dep.rejectionReason}`);
        return { ...dep };
      }

      if (decision === 'APPROVE') {
        if (dep.sourceType === 'USDT_EXTERNAL' && !dep.verifiedOnChain) {
          throw new Error('لا يمكن اعتماد إيداع USDT خارجي قبل التحقق الفعلي من المعاملة على الشبكة');
        }
        dep.status = 'APPROVED';
        dep.reviewedByUid = actor.uid;
        dep.reviewedByEmail = actor.email;
        dep.updatedAtIso = nowIso();
        this.appendAudit(actor, 'DEPOSIT_APPROVED', 'CORPORATE_DEPOSIT', dep.id, 'اعتماد الإيداع المؤسسي');
        return { ...dep };
      }

      // COMPLETE: settle atomically into corporate treasury double-entry ledger
      if (dep.sourceType === 'USDT_EXTERNAL' && !dep.verifiedOnChain) {
        throw new Error('لا يمكن ترحيل إيداع USDT خارجي للخزينة قبل تأكيد التحقق على الشبكة');
      }
      const gross = BigInt(dep.amountUnits);
      const fee = BigInt(dep.feeUnits);
      const net = gross - fee;
      const lines: LedgerEntryLine[] = [
        { accountKey: `CLEARING:${dep.sourceType}`, direction: 'DEBIT', amountUnits: gross.toString() },
        { accountKey: `${this.state.corporateAccountCode}:AVAILABLE`, direction: 'CREDIT', amountUnits: net.toString() },
      ];
      if (fee > 0n) {
        lines.push({ accountKey: `${this.state.corporateAccountCode}:FEES`, direction: 'CREDIT', amountUnits: fee.toString() });
      }

      const tx = this.appendJournal({
        assetCode: asset.code,
        category: 'CORPORATE_DEPOSIT',
        referenceId: dep.id,
        description: `إيداع مؤسسي (${dep.paymentReference})`,
        actor,
        lines,
      });

      const bal = this.ensureBalance(asset.code);
      bal.availableUnits = (BigInt(bal.availableUnits) + net).toString();
      bal.totalDepositsUnits = (BigInt(bal.totalDepositsUnits) + gross).toString();
      bal.totalFeesUnits = (BigInt(bal.totalFeesUnits) + fee).toString();
      bal.updatedAtIso = nowIso();

      dep.status = 'COMPLETED';
      dep.journalTxId = tx.txId;
      dep.reviewedByUid = actor.uid;
      dep.reviewedByEmail = actor.email;
      dep.completedAtIso = nowIso();
      dep.updatedAtIso = dep.completedAtIso;

      this.appendAudit(
        actor,
        'DEPOSIT_COMPLETED',
        'CORPORATE_DEPOSIT',
        dep.id,
        `ترحيل إيداع بقيمة صافية ${formatAssetUnits(net, asset.decimals)} ${asset.code} إلى الخزينة`
      );
      return { ...dep };
    });
  }

  // -------------------------------------------------------------------------
  // 3. Corporate Disbursements (Maker-Checker Enforcement)
  // -------------------------------------------------------------------------
  listDisbursements(): CorporateDisbursementRecord[] {
    return this.state.disbursements.map((d) => ({ ...d }));
  }

  async createDisbursementRequest(
    actor: CorporateTreasuryActor,
    input: {
      assetCode: string;
      recipientType: DisbursementRecipientType;
      recipientName: string;
      recipientRef: string;
      recipientUserId?: string;
      amount: string;
      fee?: string;
      purpose: string;
      idempotencyKey?: string;
    }
  ): Promise<CorporateDisbursementRecord> {
    return this.runAtomic(() => {
      const asset = this.requireAsset(input.assetCode);
      if (!asset.enabled || !asset.disbursementsEnabled) {
        throw new Error(`الصرف المؤسسي غير مفعل حالياً للعملة ${asset.code}`);
      }
      const idempotencyKey =
        sanitizePlainText(input.idempotencyKey || '', 120) ||
        `dsb_${crypto.randomBytes(10).toString('hex')}`;
      const existingByKey = this.state.disbursements.find(
        (d) => d.idempotencyKey === idempotencyKey
      );
      if (existingByKey) {
        return { ...existingByKey };
      }

      const amountUnits = parseAssetAmountToUnits(input.amount, asset.decimals);
      if (amountUnits <= 0n) {
        throw new Error('مبلغ الصرف يجب أن يكون أكبر من صفر');
      }
      const feeUnits = input.fee ? parseAssetAmountToUnits(input.fee, asset.decimals) : 0n;
      const totalLock = amountUnits + feeUnits;

      const bal = this.ensureBalance(asset.code);
      if (BigInt(bal.availableUnits) < totalLock) {
        throw new Error(
          `رصيد الخزينة المتاح غير كافٍ للعملة ${asset.code} (المتاح: ${formatAssetUnits(
            bal.availableUnits,
            asset.decimals
          )}, المطلوب: ${formatAssetUnits(totalLock, asset.decimals)})`
        );
      }

      const recipientName = sanitizePlainText(input.recipientName, 120);
      const recipientRef = sanitizePlainText(input.recipientRef, 120);
      const purpose = sanitizePlainText(input.purpose, 240);
      if (!recipientName || !recipientRef || !purpose) {
        throw new Error('اسم المستفيد ومرجعه والغرض من الصرف حقول إلزامية');
      }

      const refId = makeId('dsb');
      const lockTx = this.appendJournal({
        assetCode: asset.code,
        category: 'DISBURSEMENT_LOCK',
        referenceId: refId,
        description: `حجز مبلغ طلب صرف مؤسسي إلى ${recipientName}`,
        actor,
        lines: [
          {
            accountKey: `${this.state.corporateAccountCode}:AVAILABLE`,
            direction: 'DEBIT',
            amountUnits: totalLock.toString(),
          },
          {
            accountKey: `${this.state.corporateAccountCode}:LOCKED`,
            direction: 'CREDIT',
            amountUnits: totalLock.toString(),
          },
        ],
      });

      bal.availableUnits = (BigInt(bal.availableUnits) - totalLock).toString();
      bal.lockedUnits = (BigInt(bal.lockedUnits) + totalLock).toString();
      bal.updatedAtIso = nowIso();

      const ts = nowIso();
      const rec: CorporateDisbursementRecord = {
        id: refId,
        accountCode: this.state.corporateAccountCode,
        assetCode: asset.code,
        recipientType: input.recipientType,
        recipientName,
        recipientRef,
        recipientUserId: input.recipientUserId
          ? sanitizePlainText(input.recipientUserId, 120)
          : undefined,
        amountUnits: amountUnits.toString(),
        feeUnits: feeUnits.toString(),
        purpose,
        idempotencyKey,
        status: 'PENDING_APPROVAL',
        requireDualApproval: this.state.requireDualApproval,
        requestedByUid: actor.uid,
        requestedByEmail: actor.email,
        requestedByRole: actor.role,
        lockJournalTxId: lockTx.txId,
        createdAtIso: ts,
        updatedAtIso: ts,
      };
      this.state.disbursements.unshift(rec);
      this.appendAudit(
        actor,
        'DISBURSEMENT_REQUESTED',
        'CORPORATE_DISBURSEMENT',
        rec.id,
        `إنشاء طلب صرف ${formatAssetUnits(amountUnits, asset.decimals)} ${asset.code} لصالح ${recipientName}`
      );
      return { ...rec };
    });
  }

  async approveAndExecuteDisbursement(
    actor: CorporateTreasuryActor,
    disbursementId: string
  ): Promise<CorporateDisbursementRecord> {
    return this.runAtomic(() => {
      const rec = this.state.disbursements.find((d) => d.id === disbursementId);
      if (!rec) throw new Error('طلب الصرف غير موجود');
      if (rec.status !== 'PENDING_APPROVAL') {
        throw new Error(`طلب الصرف تمت معالجته بالفعل (${rec.status})`);
      }

      // Authorized approval allowed (including self-approval with permission); AUDITOR strictly read-only
      if (actor.role === 'AUDITOR') {
        throw new Error('صلاحية المدقق (AUDITOR) للقراءة والمراجعة فقط ولا تسمح باعتماد الصرف');
      }

      const asset = this.requireAsset(rec.assetCode);
      const amount = BigInt(rec.amountUnits);
      const fee = BigInt(rec.feeUnits);
      const total = amount + fee;
      const bal = this.ensureBalance(asset.code);
      if (BigInt(bal.lockedUnits) < total) {
        throw new Error('رصيد الحجز غير كافٍ لتنفيذ الصرف');
      }

      const targetKey =
        rec.recipientType === 'ASSISTANCE_BENEFICIARY'
          ? `EXPENSE:ASSISTANCE:${rec.recipientRef}`
          : rec.recipientType === 'EXTERNAL_WALLET'
          ? `EXTERNAL_OUT:${rec.recipientRef}`
          : `DISBURSED:${rec.recipientType}:${rec.recipientRef}`;

      const lines: LedgerEntryLine[] = [
        {
          accountKey: `${this.state.corporateAccountCode}:LOCKED`,
          direction: 'DEBIT',
          amountUnits: total.toString(),
        },
        {
          accountKey: targetKey,
          direction: 'CREDIT',
          amountUnits: amount.toString(),
        },
      ];
      if (fee > 0n) {
        lines.push({
          accountKey: `${this.state.corporateAccountCode}:FEES`,
          direction: 'CREDIT',
          amountUnits: fee.toString(),
        });
      }

      const settleTx = this.appendJournal({
        assetCode: asset.code,
        category: 'DISBURSEMENT_SETTLEMENT',
        referenceId: rec.id,
        description: `تنفيذ صرف مؤسسي: ${rec.purpose}`,
        actor,
        lines,
      });

      bal.lockedUnits = (BigInt(bal.lockedUnits) - total).toString();
      bal.totalFeesUnits = (BigInt(bal.totalFeesUnits) + fee).toString();
      if (rec.recipientType === 'ASSISTANCE_BENEFICIARY') {
        bal.totalAssistanceUnits = (BigInt(bal.totalAssistanceUnits) + amount).toString();
      } else if (rec.recipientType === 'EXTERNAL_WALLET') {
        bal.totalTransfersUnits = (BigInt(bal.totalTransfersUnits) + amount).toString();
      } else {
        bal.totalExpensesUnits = (BigInt(bal.totalExpensesUnits) + amount).toString();
      }
      bal.updatedAtIso = nowIso();

      rec.status = 'EXECUTED';
      rec.approvedByUid = actor.uid;
      rec.approvedByEmail = actor.email;
      rec.settlementJournalTxId = settleTx.txId;
      rec.executedAtIso = nowIso();
      rec.updatedAtIso = rec.executedAtIso;

      this.appendAudit(
        actor,
        'DISBURSEMENT_EXECUTED',
        'CORPORATE_DISBURSEMENT',
        rec.id,
        `اعتماد وتنفيذ صرف ${formatAssetUnits(amount, asset.decimals)} ${asset.code} لصالح ${rec.recipientName}`
      );
      return { ...rec };
    });
  }

  async rejectDisbursement(
    actor: CorporateTreasuryActor,
    disbursementId: string,
    reason?: string
  ): Promise<CorporateDisbursementRecord> {
    return this.runAtomic(() => {
      const rec = this.state.disbursements.find((d) => d.id === disbursementId);
      if (!rec) throw new Error('طلب الصرف غير موجود');
      if (rec.status !== 'PENDING_APPROVAL') {
        throw new Error(`طلب الصرف تمت معالجته بالفعل (${rec.status})`);
      }

      const asset = this.requireAsset(rec.assetCode);
      const total = BigInt(rec.amountUnits) + BigInt(rec.feeUnits);
      const bal = this.ensureBalance(asset.code);

      this.appendJournal({
        assetCode: asset.code,
        category: 'DISBURSEMENT_UNLOCK',
        referenceId: rec.id,
        description: `إلغاء حجز طلب صرف مرفوض (${rec.id})`,
        actor,
        lines: [
          {
            accountKey: `${this.state.corporateAccountCode}:LOCKED`,
            direction: 'DEBIT',
            amountUnits: total.toString(),
          },
          {
            accountKey: `${this.state.corporateAccountCode}:AVAILABLE`,
            direction: 'CREDIT',
            amountUnits: total.toString(),
          },
        ],
      });

      bal.lockedUnits = (BigInt(bal.lockedUnits) - total).toString();
      bal.availableUnits = (BigInt(bal.availableUnits) + total).toString();
      bal.updatedAtIso = nowIso();

      rec.status = 'REJECTED';
      rec.approvedByUid = actor.uid;
      rec.approvedByEmail = actor.email;
      rec.rejectionReason = sanitizePlainText(reason || 'مرفوض من المراجع المالي', 240);
      rec.updatedAtIso = nowIso();

      this.appendAudit(
        actor,
        'DISBURSEMENT_REJECTED',
        'CORPORATE_DISBURSEMENT',
        rec.id,
        `رفض طلب الصرف وفك الحجز: ${rec.rejectionReason}`
      );
      return { ...rec };
    });
  }

  // -------------------------------------------------------------------------
  // 4. Citizen Assistance Programs & Deduplicated Bulk CSV Import
  // -------------------------------------------------------------------------
  listAssistancePrograms(): Array<
    AssistanceProgramRecord & {
      remainingBudgetUnits: string;
      beneficiaryCount: number;
      paidCount: number;
      beneficiaries: AssistanceBeneficiaryRecord[];
    }
  > {
    return this.state.programs.map((p) => {
      const list = this.state.beneficiaries.filter((b) => b.programId === p.id);
      const paidCount = list.filter((b) => b.status === 'PAID').length;
      const remaining = BigInt(p.budgetUnits) - BigInt(p.disbursedUnits);
      return {
        ...p,
        remainingBudgetUnits: (remaining < 0n ? 0n : remaining).toString(),
        beneficiaryCount: list.length,
        paidCount,
        beneficiaries: list.map((b) => ({ ...b })),
      };
    });
  }

  async createAssistanceProgram(
    actor: CorporateTreasuryActor,
    input: {
      code?: string;
      titleAr: string;
      descriptionAr?: string;
      assetCode: string;
      budget: string;
      scheduledDateIso?: string;
    }
  ): Promise<AssistanceProgramRecord> {
    return this.runAtomic(() => {
      const asset = this.requireAsset(input.assetCode);
      const titleAr = sanitizePlainText(input.titleAr, 120);
      if (!titleAr) throw new Error('اسم برنامج المساعدة مطلوب');
      const budgetUnits = parseAssetAmountToUnits(input.budget, asset.decimals);
      if (budgetUnits <= 0n) throw new Error('ميزانية البرنامج يجب أن تكون أكبر من صفر');

      const code =
        sanitizePlainText(input.code || '', 32).toUpperCase().replace(/[^A-Z0-9_-]/g, '') ||
        `AID-${new Date().getFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

      if (this.state.programs.some((p) => p.code === code)) {
        throw new Error(`رمز البرنامج "${code}" مستخدم مسبقاً`);
      }

      const ts = nowIso();
      const prog: AssistanceProgramRecord = {
        id: makeId('prg'),
        code,
        titleAr,
        descriptionAr: input.descriptionAr ? sanitizePlainText(input.descriptionAr, 300) : undefined,
        assetCode: asset.code,
        budgetUnits: budgetUnits.toString(),
        allocatedUnits: '0',
        disbursedUnits: '0',
        scheduledDateIso: input.scheduledDateIso ? sanitizePlainText(input.scheduledDateIso, 40) : undefined,
        status: 'DRAFT',
        createdByUid: actor.uid,
        createdByEmail: actor.email,
        createdAtIso: ts,
        updatedAtIso: ts,
      };
      this.state.programs.unshift(prog);
      this.appendAudit(
        actor,
        'ASSISTANCE_PROGRAM_CREATED',
        'ASSISTANCE_PROGRAM',
        prog.id,
        `إنشاء برنامج مساعدات "${titleAr}" بميزانية ${formatAssetUnits(budgetUnits, asset.decimals)} ${asset.code}`
      );
      return { ...prog };
    });
  }

  async addOrImportBeneficiaries(
    actor: CorporateTreasuryActor,
    programId: string,
    rows: Array<{
      fullName: string;
      phone: string;
      accountNumber?: string;
      userId?: string;
      amount: string;
    }>
  ): Promise<{
    added: AssistanceBeneficiaryRecord[];
    skippedDuplicates: Array<{ row: number; reason: string; phone: string }>;
    errors: Array<{ row: number; reason: string }>;
  }> {
    return this.runAtomic(() => {
      const prog = this.state.programs.find((p) => p.id === programId);
      if (!prog) throw new Error('برنامج المساعدة غير موجود');
      if (prog.status === 'PAID' || prog.status === 'CANCELLED') {
        throw new Error(`لا يمكن إضافة مستفيدين لبرنامج في الحالة ${prog.status}`);
      }
      const asset = this.requireAsset(prog.assetCode);

      const added: AssistanceBeneficiaryRecord[] = [];
      const skippedDuplicates: Array<{ row: number; reason: string; phone: string }> = [];
      const errors: Array<{ row: number; reason: string }> = [];
      let currentAllocated = BigInt(prog.allocatedUnits);
      const budget = BigInt(prog.budgetUnits);

      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        const rowNum = i + 1;
        try {
          const fullName = sanitizePlainText(r.fullName, 100);
          const phoneE164 = normalizePhoneLite(r.phone);
          const userId = r.userId ? sanitizePlainText(r.userId, 120) : undefined;
          const accountNumber = r.accountNumber ? sanitizePlainText(r.accountNumber, 40) : undefined;
          if (!fullName || !phoneE164) {
            errors.push({ row: rowNum, reason: 'الاسم ورقم الجوال حقول مطلوبة' });
            continue;
          }
          const amountUnits = parseAssetAmountToUnits(r.amount, asset.decimals);
          if (amountUnits <= 0n) {
            errors.push({ row: rowNum, reason: 'المبلغ يجب أن يكون أكبر من صفر' });
            continue;
          }

          // Strict duplicate prevention inside same program
          const dupPhone = this.state.beneficiaries.some(
            (b) => b.programId === prog.id && b.phoneE164 === phoneE164
          );
          const dupUser =
            userId &&
            this.state.beneficiaries.some((b) => b.programId === prog.id && b.userId === userId);
          if (dupPhone || dupUser) {
            skippedDuplicates.push({
              row: rowNum,
              phone: phoneE164,
              reason: 'مستفيد مكرر ضمن نفس البرنامج',
            });
            continue;
          }

          if (currentAllocated + amountUnits > budget) {
            errors.push({
              row: rowNum,
              reason: 'تجاوز إجمالي المبالغ المخصصة ميزانية البرنامج المعتمدة',
            });
            continue;
          }

          const benId = makeId('ben');
          const rec: AssistanceBeneficiaryRecord = {
            id: benId,
            programId: prog.id,
            beneficiaryRef: `REF-${prog.code}-${String(this.state.beneficiaries.filter((b) => b.programId === prog.id).length + 1).padStart(4, '0')}`,
            fullName,
            phoneE164,
            accountNumber,
            userId,
            amountUnits: amountUnits.toString(),
            status: 'PENDING_APPROVAL',
            paymentIdempotencyKey: `aidpay_${prog.id}_${phoneE164.replace(/\+/g, '')}`,
            addedAtIso: nowIso(),
          };
          this.state.beneficiaries.push(rec);
          currentAllocated += amountUnits;
          added.push({ ...rec });
        } catch (err) {
          errors.push({
            row: rowNum,
            reason: err instanceof Error ? err.message : 'بيانات صف غير صالحة',
          });
        }
      }

      prog.allocatedUnits = currentAllocated.toString();
      if (prog.status === 'DRAFT' && added.length > 0) {
        prog.status = 'PENDING_APPROVAL';
      }
      prog.updatedAtIso = nowIso();

      this.appendAudit(
        actor,
        'ASSISTANCE_BENEFICIARIES_IMPORTED',
        'ASSISTANCE_PROGRAM',
        prog.id,
        `إضافة ${added.length} مستفيد (تم تجاوز ${skippedDuplicates.length} مكرر، أخطاء ${errors.length})`
      );

      return { added, skippedDuplicates, errors };
    });
  }

  async approveAssistanceProgram(
    actor: CorporateTreasuryActor,
    programId: string
  ): Promise<AssistanceProgramRecord> {
    return this.runAtomic(() => {
      const prog = this.state.programs.find((p) => p.id === programId);
      if (!prog) throw new Error('برنامج المساعدة غير موجود');
      if (prog.status === 'PAID' || prog.status === 'CANCELLED') {
        throw new Error(`لا يمكن اعتماد برنامج في الحالة ${prog.status}`);
      }
      if (actor.role === 'AUDITOR') {
        throw new Error('صلاحية المدقق (AUDITOR) للقراءة والمراجعة فقط ولا تسمح باعتماد برامج المساعدات');
      }
      prog.status = 'APPROVED';
      prog.approvedByUid = actor.uid;
      prog.approvedByEmail = actor.email;
      prog.updatedAtIso = nowIso();
      for (const b of this.state.beneficiaries) {
        if (b.programId === prog.id && b.status === 'PENDING_APPROVAL') {
          b.status = 'APPROVED';
        }
      }
      this.appendAudit(actor, 'ASSISTANCE_PROGRAM_APPROVED', 'ASSISTANCE_PROGRAM', prog.id, 'اعتماد برنامج المساعدات والمستفيدين');
      return { ...prog };
    });
  }

  async executeAssistanceProgramPayouts(
    actor: CorporateTreasuryActor,
    programId: string
  ): Promise<{
    program: AssistanceProgramRecord;
    paidNow: number;
    skippedAlreadyPaid: number;
    failedCount: number;
  }> {
    return this.runAtomic(async () => {
      const prog = this.state.programs.find((p) => p.id === programId);
      if (!prog) throw new Error('برنامج المساعدة غير موجود');
      if (prog.status !== 'APPROVED' && prog.status !== 'SCHEDULED' && prog.status !== 'PROCESSING' && prog.status !== 'PAID') {
        throw new Error('يجب اعتماد البرنامج أولاً قبل تنفيذ الصرف');
      }

      const asset = this.requireAsset(prog.assetCode);
      const bal = this.ensureBalance(asset.code);
      const list = this.state.beneficiaries.filter((b) => b.programId === prog.id);

      prog.status = 'PROCESSING';
      let paidNow = 0;
      let skippedAlreadyPaid = 0;
      let failedCount = 0;

      for (const ben of list) {
        // Idempotent double-payout prevention
        if (ben.status === 'PAID' || ben.journalTxId) {
          skippedAlreadyPaid += 1;
          continue;
        }
        const alreadyInLedger = this.state.ledger.some(
          (tx) => tx.category === 'ASSISTANCE_PAYOUT' && tx.referenceId === ben.paymentIdempotencyKey
        );
        if (alreadyInLedger) {
          ben.status = 'PAID';
          skippedAlreadyPaid += 1;
          continue;
        }

        const amount = BigInt(ben.amountUnits);
        if (BigInt(bal.availableUnits) < amount) {
          ben.status = 'FAILED';
          ben.errorMessage = `رصيد الخزينة المتاح غير كافٍ للعملة ${asset.code}`;
          failedCount += 1;
          continue;
        }

        try {
          const tx = this.appendJournal({
            assetCode: asset.code,
            category: 'ASSISTANCE_PAYOUT',
            referenceId: ben.paymentIdempotencyKey,
            description: `صرف مساعدة (${prog.titleAr}) للمستفيد ${ben.fullName} [${ben.beneficiaryRef}]`,
            actor,
            lines: [
              {
                accountKey: `${this.state.corporateAccountCode}:AVAILABLE`,
                direction: 'DEBIT',
                amountUnits: amount.toString(),
              },
              {
                accountKey: `BENEFICIARY:${ben.beneficiaryRef}`,
                direction: 'CREDIT',
                amountUnits: amount.toString(),
              },
            ],
          });

          bal.availableUnits = (BigInt(bal.availableUnits) - amount).toString();
          bal.totalAssistanceUnits = (BigInt(bal.totalAssistanceUnits) + amount).toString();
          bal.updatedAtIso = nowIso();

          if (asset.code === 'USDT' && ben.userId && this.onUsdtAssistanceCredit) {
            await this.onUsdtAssistanceCredit({
              userId: ben.userId,
              amountUnits: amount.toString(),
              referenceId: ben.paymentIdempotencyKey,
              programTitle: prog.titleAr,
            });
          }

          ben.status = 'PAID';
          ben.journalTxId = tx.txId;
          ben.paidAtIso = nowIso();
          ben.errorMessage = undefined;
          prog.disbursedUnits = (BigInt(prog.disbursedUnits) + amount).toString();
          paidNow += 1;
        } catch (err) {
          ben.status = 'FAILED';
          ben.errorMessage = err instanceof Error ? err.message : 'فشل تنفيذ الصرف';
          failedCount += 1;
        }
      }

      const remainingUnpaid = list.filter((b) => b.status !== 'PAID').length;
      prog.status = remainingUnpaid === 0 && list.length > 0 ? 'PAID' : failedCount > 0 ? 'FAILED' : 'APPROVED';
      prog.updatedAtIso = nowIso();

      this.appendAudit(
        actor,
        'ASSISTANCE_PAYOUT_EXECUTED',
        'ASSISTANCE_PROGRAM',
        prog.id,
        `تنفيذ دفعة مساعدات: تم الدفع (${paidNow})، متجاوز (${skippedAlreadyPaid})، فشل (${failedCount})`
      );

      return { program: { ...prog }, paidNow, skippedAlreadyPaid, failedCount };
    });
  }

  getCitizenAssistancePayouts(params: { userId: string; phoneE164?: string }): Array<{
    id: string;
    programTitleAr: string;
    beneficiaryRef: string;
    assetCode: string;
    amountFormatted: string;
    status: BeneficiaryStatus;
    paidAtIso?: string;
    addedAtIso: string;
  }> {
    const out: Array<{
      id: string;
      programTitleAr: string;
      beneficiaryRef: string;
      assetCode: string;
      amountFormatted: string;
      status: BeneficiaryStatus;
      paidAtIso?: string;
      addedAtIso: string;
    }> = [];
    for (const ben of this.state.beneficiaries) {
      const matchUid = params.userId && ben.userId === params.userId;
      const matchPhone = params.phoneE164 && ben.phoneE164 === params.phoneE164;
      if (!matchUid && !matchPhone) continue;
      const prog = this.state.programs.find((p) => p.id === ben.programId);
      if (!prog) continue;
      const asset = this.state.supportedAssets.find((a) => a.code === prog.assetCode);
      out.push({
        id: ben.id,
        programTitleAr: prog.titleAr,
        beneficiaryRef: ben.beneficiaryRef,
        assetCode: prog.assetCode,
        amountFormatted: formatAssetUnits(ben.amountUnits, asset?.decimals ?? 2, { commas: true, trimZeros: true }),
        status: ben.status,
        paidAtIso: ben.paidAtIso,
        addedAtIso: ben.addedAtIso,
      });
    }
    return out.sort((a, b) => (b.paidAtIso || b.addedAtIso).localeCompare(a.paidAtIso || a.addedAtIso));
  }

  // -------------------------------------------------------------------------
  // 5. Immutable Double-Entry Ledger, Reversals & Reconciliation
  // -------------------------------------------------------------------------
  listLedger(limit = 200): LedgerJournalTxRecord[] {
    return this.state.ledger.slice(0, limit).map((t) => ({ ...t, lines: t.lines.map((l) => ({ ...l })) }));
  }

  listAuditLogs(limit = 200): FinancialAuditLogRecord[] {
    return this.state.auditLogs.slice(0, limit).map((l) => ({ ...l }));
  }

  async reverseJournalEntry(
    actor: CorporateTreasuryActor,
    txId: string,
    reason: string
  ): Promise<LedgerJournalTxRecord> {
    return this.runAtomic(() => {
      const original = this.state.ledger.find((t) => t.txId === txId);
      if (!original) throw new Error('القيد المحاسبي غير موجود');
      if (this.state.ledger.some((t) => t.reversalOfTxId === txId)) {
        throw new Error('تم عكس هذا القيد مسبقاً — يمنع العكس المزدوج');
      }
      const reversedLines: LedgerEntryLine[] = original.lines.map((l) => ({
        accountKey: l.accountKey,
        direction: l.direction === 'DEBIT' ? 'CREDIT' : 'DEBIT',
        amountUnits: l.amountUnits,
      }));
      const rev = this.appendJournal({
        assetCode: original.assetCode,
        category: 'REVERSAL',
        referenceId: original.txId,
        reversalOfTxId: original.txId,
        description: `قيد عكسي لـ ${original.txId}: ${sanitizePlainText(reason || 'تصحيح إداري', 180)}`,
        actor,
        lines: reversedLines,
      });
      this.appendAudit(actor, 'LEDGER_REVERSED', 'LEDGER_TX', original.txId, `إنشاء قيد عكسي ${rev.txId}`);
      return { ...rev };
    });
  }

  verifyReconciliation(): {
    balanced: boolean;
    assets: Array<{ assetCode: string; debitTotalUnits: string; creditTotalUnits: string; balanced: boolean }>;
  } {
    const map = new Map<string, { d: bigint; c: bigint }>();
    for (const a of this.state.supportedAssets) {
      map.set(a.code, { d: 0n, c: 0n });
    }
    for (const tx of this.state.ledger) {
      const cur = map.get(tx.assetCode) || { d: 0n, c: 0n };
      for (const l of tx.lines) {
        const amt = BigInt(l.amountUnits);
        if (l.direction === 'DEBIT') cur.d += amt;
        else cur.c += amt;
      }
      map.set(tx.assetCode, cur);
    }
    const assets = Array.from(map.entries()).map(([assetCode, v]) => ({
      assetCode,
      debitTotalUnits: v.d.toString(),
      creditTotalUnits: v.c.toString(),
      balanced: v.d === v.c,
    }));
    return {
      balanced: assets.every((x) => x.balanced),
      assets,
    };
  }

  // -------------------------------------------------------------------------
  // 6. Dashboard Summary & Period Reports (CSV + Real Arabic PDF)
  // -------------------------------------------------------------------------
  getDashboardSummary() {
    const balancesFormatted = this.state.supportedAssets.map((asset) => {
      const b = this.ensureBalance(asset.code);
      const total = BigInt(b.availableUnits) + BigInt(b.lockedUnits);
      return {
        assetCode: asset.code,
        nameAr: asset.nameAr,
        symbol: asset.symbol,
        decimals: asset.decimals,
        assetType: asset.assetType,
        enabled: asset.enabled,
        totalUnits: total.toString(),
        availableUnits: b.availableUnits,
        lockedUnits: b.lockedUnits,
        totalDepositsUnits: b.totalDepositsUnits,
        totalExpensesUnits: b.totalExpensesUnits,
        totalAssistanceUnits: b.totalAssistanceUnits,
        totalTransfersUnits: b.totalTransfersUnits,
        totalFeesUnits: b.totalFeesUnits,
        totalFormatted: formatAssetUnits(total, asset.decimals, { commas: true, trimZeros: true }),
        availableFormatted: formatAssetUnits(b.availableUnits, asset.decimals, { commas: true, trimZeros: true }),
        lockedFormatted: formatAssetUnits(b.lockedUnits, asset.decimals, { commas: true, trimZeros: true }),
        depositsFormatted: formatAssetUnits(b.totalDepositsUnits, asset.decimals, { commas: true, trimZeros: true }),
        expensesFormatted: formatAssetUnits(b.totalExpensesUnits, asset.decimals, { commas: true, trimZeros: true }),
        assistanceFormatted: formatAssetUnits(b.totalAssistanceUnits, asset.decimals, { commas: true, trimZeros: true }),
        transfersFormatted: formatAssetUnits(b.totalTransfersUnits, asset.decimals, { commas: true, trimZeros: true }),
        feesFormatted: formatAssetUnits(b.totalFeesUnits, asset.decimals, { commas: true, trimZeros: true }),
      };
    });

    return {
      corporateAccountCode: this.state.corporateAccountCode,
      corporateAccountNameAr: this.state.corporateAccountNameAr,
      requireDualApproval: this.state.requireDualApproval,
      balances: balancesFormatted,
      counts: {
        pendingDeposits: this.state.deposits.filter((d) => d.status === 'PENDING' || d.status === 'UNDER_REVIEW').length,
        pendingDisbursements: this.state.disbursements.filter((d) => d.status === 'PENDING_APPROVAL').length,
        activePrograms: this.state.programs.filter((p) => p.status !== 'CANCELLED').length,
        totalBeneficiaries: this.state.beneficiaries.length,
        paidBeneficiaries: this.state.beneficiaries.filter((b) => b.status === 'PAID').length,
        ledgerEntries: this.state.ledger.length,
      },
      reconciliation: this.verifyReconciliation(),
    };
  }

  buildPeriodReport(period: 'daily' | 'monthly' | 'yearly', assetCode?: string) {
    const now = Date.now();
    const windowMs =
      period === 'daily'
        ? 24 * 60 * 60 * 1000
        : period === 'monthly'
        ? 30 * 24 * 60 * 60 * 1000
        : 365 * 24 * 60 * 60 * 1000;
    const cutoff = now - windowMs;
    const filterCode = assetCode ? normalizeAssetCode(assetCode) : undefined;

    const deposits = this.state.deposits.filter(
      (d) =>
        new Date(d.createdAtIso).getTime() >= cutoff &&
        (!filterCode || d.assetCode === filterCode)
    );
    const disbursements = this.state.disbursements.filter(
      (d) =>
        new Date(d.createdAtIso).getTime() >= cutoff &&
        (!filterCode || d.assetCode === filterCode)
    );
    const assistancePaid = this.state.beneficiaries.filter(
      (b) => b.status === 'PAID' && b.paidAtIso && new Date(b.paidAtIso).getTime() >= cutoff
    );

    const rows: Array<{
      assetCode: string;
      depositsFormatted: string;
      disbursementsFormatted: string;
      assistanceFormatted: string;
      depositCount: number;
      disbursementCount: number;
      assistanceCount: number;
    }> = [];

    const targets = filterCode
      ? this.state.supportedAssets.filter((a) => a.code === filterCode)
      : this.state.supportedAssets;

    for (const a of targets) {
      let depSum = 0n;
      let depCnt = 0;
      for (const d of deposits) {
        if (d.assetCode === a.code && d.status === 'COMPLETED') {
          depSum += BigInt(d.amountUnits);
          depCnt += 1;
        }
      }
      let dsbSum = 0n;
      let dsbCnt = 0;
      for (const d of disbursements) {
        if (d.assetCode === a.code && d.status === 'EXECUTED') {
          dsbSum += BigInt(d.amountUnits);
          dsbCnt += 1;
        }
      }
      let aidSum = 0n;
      let aidCnt = 0;
      for (const b of assistancePaid) {
        const prog = this.state.programs.find((p) => p.id === b.programId);
        if (prog && prog.assetCode === a.code) {
          aidSum += BigInt(b.amountUnits);
          aidCnt += 1;
        }
      }
      rows.push({
        assetCode: a.code,
        depositsFormatted: formatAssetUnits(depSum, a.decimals, { commas: true, trimZeros: true }),
        disbursementsFormatted: formatAssetUnits(dsbSum, a.decimals, { commas: true, trimZeros: true }),
        assistanceFormatted: formatAssetUnits(aidSum, a.decimals, { commas: true, trimZeros: true }),
        depositCount: depCnt,
        disbursementCount: dsbCnt,
        assistanceCount: aidCnt,
      });
    }

    return {
      period,
      generatedAtIso: nowIso(),
      assetFilter: filterCode || 'ALL',
      rows,
    };
  }

  exportTreasuryCsv(period: 'daily' | 'monthly' | 'yearly', assetCode?: string): string {
    const report = this.buildPeriodReport(period, assetCode);
    const lines: string[] = [
      ['العملة', 'الإيداعات المكتملة', 'عدد الإيداعات', 'الصرف المؤسسي المنفذ', 'عدد أوامر الصرف', 'المساعدات المدفوعة', 'عدد المستفيدين'].map(csvSafeCell).join(','),
    ];
    for (const r of report.rows) {
      lines.push(
        [
          r.assetCode,
          r.depositsFormatted,
          r.depositCount,
          r.disbursementsFormatted,
          r.disbursementCount,
          r.assistanceFormatted,
          r.assistanceCount,
        ]
          .map(csvSafeCell)
          .join(',')
      );
    }
    return `\uFEFF${lines.join('\r\n')}`;
  }

  async generateTreasuryPdfBuffer(period: 'daily' | 'monthly' | 'yearly', assetCode?: string): Promise<Buffer> {
    const summary = this.getDashboardSummary();
    const report = this.buildPeriodReport(period, assetCode);
    const periodLabel = period === 'daily' ? 'يومي' : period === 'monthly' ? 'شهري' : 'سنوي';

    const doc = new PDFDocument({
      size: 'A4',
      margins: { top: 48, bottom: 48, left: 42, right: 42 },
      info: {
        Title: `ALRUKN WALLET Corporate Treasury Report (${period})`,
        Author: 'ALRUKN WALLET Institutional Treasury',
      },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));

    const w = doc.page.width - 84;
    doc.rect(0, 0, doc.page.width, 108).fill('#172C46');
    doc.rect(0, 108, doc.page.width, 4).fill('#C6A66B');
    doc.font(FONT_MONO).fontSize(9).fillColor('#C6A66B').text('ALRUKN WALLET · CORPORATE TREASURY REPORT', 42, 26);
    doc
      .font(FONT_AR_BOLD)
      .fontSize(16)
      .fillColor('#FFFFFF')
      .text(toVisualPdfLine(`تقرير الخزينة المؤسسية (${periodLabel})`), 42, 48, { width: w, align: 'right' });
    doc
      .font(FONT_MONO)
      .fontSize(8.5)
      .fillColor('#CBD5E1')
      .text(`Generated: ${report.generatedAtIso}  |  Reconciliation: ${summary.reconciliation.balanced ? 'BALANCED' : 'CHECK_REQUIRED'}`, 42, 80);

    let y = 132;
    doc.font(FONT_AR_BOLD).fontSize(12).fillColor('#172C46').text(toVisualPdfLine('أرصدة الخزينة حسب العملة'), 42, y, { width: w, align: 'right' });
    y += 22;

    const headers = ['Asset', 'Available', 'Locked', 'Deposits', 'Assistance', 'Expenses'];
    const colW = w / headers.length;
    doc.rect(42, y, w, 20).fill('#E8E2D2');
    headers.forEach((h, i) => {
      doc.font(FONT_AR_BOLD).fontSize(8.5).fillColor('#172C46').text(h, 42 + i * colW + 4, y + 5, { width: colW - 8 });
    });
    y += 20;

    for (const b of summary.balances) {
      doc.rect(42, y, w, 19).strokeColor('#E2E8F0').lineWidth(0.5).stroke();
      const cells = [b.assetCode, b.availableFormatted, b.lockedFormatted, b.depositsFormatted, b.assistanceFormatted, b.expensesFormatted];
      cells.forEach((cell, i) => {
        doc.font(FONT_MONO).fontSize(8).fillColor('#1E293B').text(cell, 42 + i * colW + 4, y + 5, { width: colW - 8 });
      });
      y += 19;
    }

    y += 22;
    doc.font(FONT_AR_BOLD).fontSize(12).fillColor('#172C46').text(toVisualPdfLine(`ملخص حركة الفترة (${periodLabel})`), 42, y, { width: w, align: 'right' });
    y += 22;

    const pHeaders = ['Asset', 'Deposits', 'Dep#', 'Disbursed', 'Dsb#', 'Assistance'];
    doc.rect(42, y, w, 20).fill('#E8E2D2');
    pHeaders.forEach((h, i) => {
      doc.font(FONT_AR_BOLD).fontSize(8.5).fillColor('#172C46').text(h, 42 + i * colW + 4, y + 5, { width: colW - 8 });
    });
    y += 20;

    for (const r of report.rows) {
      doc.rect(42, y, w, 19).strokeColor('#E2E8F0').lineWidth(0.5).stroke();
      const cells = [r.assetCode, r.depositsFormatted, String(r.depositCount), r.disbursementsFormatted, String(r.disbursementCount), r.assistanceFormatted];
      cells.forEach((cell, i) => {
        const text = hasArabic(cell) ? toVisualPdfLine(cell) : cell;
        doc.font(hasArabic(cell) ? FONT_AR_REGULAR : FONT_MONO).fontSize(8).fillColor('#1E293B').text(text, 42 + i * colW + 4, y + 5, { width: colW - 8 });
      });
      y += 19;
    }

    doc.font(FONT_AR_REGULAR).fontSize(8.5).fillColor('#64748B').text(
      toVisualPdfLine('وثيقة محاسبية داخلية صادرة من محفظة الركن — نظام القيد المزدوج'),
      42,
      doc.page.height - 62,
      { width: w, align: 'center' }
    );

    const done = new Promise<void>((resolve, reject) => {
      doc.on('end', () => resolve());
      doc.on('error', reject);
    });
    doc.end();
    await done;
    return Buffer.concat(chunks);
  }
}

export const defaultCorporateTreasuryEngine = new CorporateTreasuryEngine();
