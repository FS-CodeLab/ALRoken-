import crypto from 'node:crypto';
import fs from 'node:fs';
import {
  defaultCorporateTreasuryEngine,
  type CorporateTreasuryActor,
  type CorporateTreasuryEngine,
} from './corporateTreasuryEngine.ts';
import {
  defaultUsdtCustodialEngine,
  type UsdtCustodialEngine,
} from './usdtCustodialEngine.ts';
import { formatMicroToUsdt, parseUsdtToMicro } from '../src/lib/usdtUtils.ts';
import {
  decryptAesGcmJson,
  encryptAesGcmJson,
  sanitizePlainText,
} from './securityEngine.ts';

export type UsdtTopUpCategory =
  | 'CITIZEN_TOPUP'
  | 'EMPLOYEE_TOPUP'
  | 'MERCHANT_TOPUP'
  | 'COMPENSATION'
  | 'FINANCIAL_ASSISTANCE'
  | 'BONUS'
  | 'APPROVED_CORRECTION';

export type UsdtDisbursementFlowKind =
  | 'CORPORATE_DISBURSEMENT'
  | 'ADMIN_DIRECT_TOPUP';

export type CorporateUsdtRequestStatus =
  | 'PENDING_APPROVAL'
  | 'EXECUTED'
  | 'REJECTED'
  | 'REVERSED';

export interface CorporateUsdtRequestRecord {
  id: string;
  referenceNumber: string;
  idempotencyKey: string;
  flowKind: UsdtDisbursementFlowKind;
  operationType: UsdtTopUpCategory;
  recipientUserId: string;
  recipientName: string;
  recipientPhoneMasked: string;
  recipientAccountNumber: string;
  recipientDepositAddress?: string;
  amountMicro: string;
  feeMicro: string; // Always '0' for internal instant transfers
  netAmountMicro: string;
  fundingAccountCode: string;
  programId?: string;
  programName?: string;
  reason: string;
  proofReference?: string;
  internalNotes?: string;
  requiresDualApproval: boolean;
  status: CorporateUsdtRequestStatus;
  balanceBeforeMicro?: string;
  balanceAfterMicro?: string;
  corporateBalanceAfterMicro?: string;
  treasuryDisbursementId?: string;
  usdtJournalId?: string;
  reversalReference?: string;
  reversalReason?: string;
  makerUid: string;
  makerEmail: string;
  makerRole: string;
  checkerUid?: string;
  checkerEmail?: string;
  rejectionReason?: string;
  createdAtIso: string;
  executedAtIso?: string;
  reversedAtIso?: string;
  updatedAtIso: string;
}

export interface CitizenUsdtNotification {
  id: string;
  userId: string;
  titleAr: string;
  bodyAr: string;
  referenceNumber: string;
  amountMicro: string;
  amountFormatted: string;
  operationType: UsdtTopUpCategory;
  read: boolean;
  createdAtIso: string;
}

interface PersistedBridgeState {
  version: number;
  dualApprovalThresholdMicro: string;
  requests: CorporateUsdtRequestRecord[];
  notifications: CitizenUsdtNotification[];
}

export const USDT_TOPUP_CATEGORY_LABELS_AR: Record<UsdtTopUpCategory, string> = {
  CITIZEN_TOPUP: 'شحن رصيد مواطن',
  EMPLOYEE_TOPUP: 'شحن رصيد موظف',
  MERCHANT_TOPUP: 'شحن رصيد تاجر',
  COMPENSATION: 'شحن تعويض',
  FINANCIAL_ASSISTANCE: 'شحن مساعدة مالية',
  BONUS: 'شحن مكافأة',
  APPROVED_CORRECTION: 'تصحيح مالي معتمد',
};

const DEFAULT_BRIDGE_PATH = '/tmp/rukn_corp_usdt_disb_v1.enc';
const APPROVER_ROLES = new Set(['SUPER_ADMIN', 'FINANCE_MANAGER']);

function nowIso(): string {
  return new Date().toISOString();
}

function makeRef(prefix: string): string {
  const d = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  const r = crypto.randomBytes(4).toString('hex').toUpperCase();
  return `${prefix}-${d}-${r}`;
}

export class CorporateUsdtDisbursementService {
  private readonly storagePath: string;
  private readonly memoryOnly: boolean;
  private readonly treasury: CorporateTreasuryEngine;
  private readonly usdt: UsdtCustodialEngine;
  private state: PersistedBridgeState;
  private mutex: Promise<void> = Promise.resolve();

  constructor(options?: {
    storagePath?: string;
    treasury?: CorporateTreasuryEngine;
    usdt?: UsdtCustodialEngine;
    dualApprovalThresholdMicro?: string;
  }) {
    this.storagePath = options?.storagePath || DEFAULT_BRIDGE_PATH;
    this.memoryOnly = this.storagePath === ':memory:';
    this.treasury = options?.treasury || defaultCorporateTreasuryEngine;
    this.usdt = options?.usdt || defaultUsdtCustodialEngine;
    this.state = this.loadState(options?.dualApprovalThresholdMicro || '100000000'); // 100 USDT default threshold
  }

  private loadState(defaultThreshold: string): PersistedBridgeState {
    if (this.memoryOnly) {
      return {
        version: 1,
        dualApprovalThresholdMicro: defaultThreshold,
        requests: [],
        notifications: [],
      };
    }
    try {
      if (fs.existsSync(this.storagePath)) {
        const raw = fs.readFileSync(this.storagePath, 'utf8').trim();
        if (raw) {
          const parsed = decryptAesGcmJson<PersistedBridgeState>(raw);
          if (parsed && Array.isArray(parsed.requests)) {
            return {
              version: parsed.version || 1,
              dualApprovalThresholdMicro: parsed.dualApprovalThresholdMicro || defaultThreshold,
              requests: parsed.requests,
              notifications: Array.isArray(parsed.notifications) ? parsed.notifications : [],
            };
          }
        }
      }
    } catch {
      // Safe fallback to clean state
    }
    return {
      version: 1,
      dualApprovalThresholdMicro: defaultThreshold,
      requests: [],
      notifications: [],
    };
  }

  private persist(): void {
    if (this.memoryOnly) return;
    try {
      const sealed = encryptAesGcmJson(this.state);
      const tmp = `${this.storagePath}.tmp`;
      fs.writeFileSync(tmp, sealed, { mode: 0o600 });
      fs.renameSync(tmp, this.storagePath);
    } catch {
      // Keep running in memory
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
      const out = await fn();
      this.persist();
      return out;
    } finally {
      release();
    }
  }

  getCorporateUsdtBalance(): {
    fundingAccountCode: string;
    availableMicro: string;
    lockedMicro: string;
    availableFormatted: string;
    lockedFormatted: string;
    totalDisbursedMicro: string;
    totalDisbursedFormatted: string;
  } {
    const summary = this.treasury.getDashboardSummary();
    const usdt = summary.balances.find((b) => b.assetCode === 'USDT');
    const availableMicro = usdt?.availableUnits || '0';
    const lockedMicro = usdt?.lockedUnits || '0';
    const totalDisbursedMicro = (
      BigInt(usdt?.totalExpensesUnits || '0') +
      BigInt(usdt?.totalAssistanceUnits || '0') +
      BigInt(usdt?.totalTransfersUnits || '0')
    ).toString();
    return {
      fundingAccountCode: summary.corporateAccountCode,
      availableMicro,
      lockedMicro,
      availableFormatted: formatMicroToUsdt(availableMicro),
      lockedFormatted: formatMicroToUsdt(lockedMicro),
      totalDisbursedMicro,
      totalDisbursedFormatted: formatMicroToUsdt(totalDisbursedMicro),
    };
  }

  getOverview(actorRole: string) {
    const corp = this.getCorporateUsdtBalance();
    const programs = this.treasury
      .listAssistancePrograms()
      .filter((p) => p.assetCode === 'USDT' && p.status !== 'CANCELLED')
      .map((p) => ({
        id: p.id,
        code: p.code,
        titleAr: p.titleAr,
        status: p.status,
      }));
    return {
      corporateUsdt: corp,
      dualApprovalThresholdMicro: this.state.dualApprovalThresholdMicro,
      dualApprovalThresholdFormatted: formatMicroToUsdt(this.state.dualApprovalThresholdMicro),
      canApprove: APPROVER_ROLES.has(actorRole),
      isReadOnly: actorRole === 'AUDITOR',
      counts: {
        pending: this.state.requests.filter((r) => r.status === 'PENDING_APPROVAL').length,
        executed: this.state.requests.filter((r) => r.status === 'EXECUTED').length,
        rejected: this.state.requests.filter((r) => r.status === 'REJECTED').length,
        reversed: this.state.requests.filter((r) => r.status === 'REVERSED').length,
      },
      usdtPrograms: programs,
      requests: this.state.requests.slice(0, 200).map((r) => ({ ...r })),
    };
  }

  async updateThreshold(
    actor: CorporateTreasuryActor,
    thresholdUsdt: string
  ): Promise<{ dualApprovalThresholdMicro: string; dualApprovalThresholdFormatted: string }> {
    if (!APPROVER_ROLES.has(actor.role)) {
      throw new Error('تعديل حد الموافقة المزدوجة متاح للمدير العام أو المدير المالي فقط');
    }
    const micro = parseUsdtToMicro(thresholdUsdt);
    if (micro < 0n) {
      throw new Error('الحد المالي لا يمكن أن يكون سالباً');
    }
    return this.runAtomic(() => {
      this.state.dualApprovalThresholdMicro = micro.toString();
      return {
        dualApprovalThresholdMicro: this.state.dualApprovalThresholdMicro,
        dualApprovalThresholdFormatted: formatMicroToUsdt(this.state.dualApprovalThresholdMicro),
      };
    });
  }

  searchUsers(query?: string) {
    return this.usdt.searchUsersForAdmin(query);
  }

  getCitizenNotifications(userId: string): CitizenUsdtNotification[] {
    return this.state.notifications
      .filter((n) => n.userId === userId)
      .slice(0, 40)
      .map((n) => ({ ...n }));
  }

  async createOrExecuteRequest(
    actor: CorporateTreasuryActor,
    input: {
      flowKind: UsdtDisbursementFlowKind;
      operationType: UsdtTopUpCategory;
      recipientUserId: string;
      recipientName: string;
      recipientPhoneMasked?: string;
      recipientAccountNumber?: string;
      amountUsdt: string;
      reason: string;
      referenceNumber?: string;
      programId?: string;
      programName?: string;
      proofReference?: string;
      internalNotes?: string;
      idempotencyKey: string;
      executeImmediatelyIfPermitted?: boolean;
    }
  ): Promise<{ record: CorporateUsdtRequestRecord; idempotentReplay: boolean }> {
    if (actor.role === 'AUDITOR') {
      throw new Error('صلاحية المدقق (AUDITOR) للقراءة فقط');
    }
    const idem = sanitizePlainText(input.idempotencyKey, 128);
    if (!idem) {
      throw new Error('مفتاح منع التكرار (idempotencyKey) مطلوب');
    }

    const amountMicro = parseUsdtToMicro(input.amountUsdt);
    if (amountMicro <= 0n) {
      throw new Error('المبلغ يجب أن يكون أكبر من صفر');
    }
    const reason = sanitizePlainText(input.reason, 240);
    if (!reason) {
      throw new Error('سبب الصرف أو الشحن إلزامي');
    }
    const recipientUserId = sanitizePlainText(input.recipientUserId, 120);
    const recipientName = sanitizePlainText(input.recipientName, 120);
    if (!recipientUserId || !recipientName) {
      throw new Error('يجب اختيار مستفيد معتمد قبل المتابعة');
    }

    return this.runAtomic(async () => {
      // Idempotency guard — prevent double credit on page reload / retry
      const existing = this.state.requests.find((r) => r.idempotencyKey === idem);
      if (existing) {
        return { record: { ...existing }, idempotentReplay: true };
      }

      // Check corporate funding balance (NEVER mint USDT out of thin air!)
      const corpBal = this.getCorporateUsdtBalance();
      if (BigInt(corpBal.availableMicro) < amountMicro) {
        throw new Error(
          `رصيد USDT المتاح في حساب الشركة غير كافٍ (المتاح: ${corpBal.availableFormatted} USDT، المطلوب: ${formatMicroToUsdt(
            amountMicro.toString()
          )} USDT). يرجى تمويل خزينة الشركة أولاً.`
        );
      }

      const recipientSnap = this.usdt.getUserUsdtBalanceSnapshot(recipientUserId);
      if (recipientSnap.accountStatus === 'FROZEN' || recipientSnap.accountStatus === 'CLOSED') {
        throw new Error(`حساب المستفيد في الحالة ${recipientSnap.accountStatus} ولا يمكن إضافة رصيد له`);
      }

      const threshold = BigInt(this.state.dualApprovalThresholdMicro);
      const isOfficerOnly = !APPROVER_ROLES.has(actor.role);
      const exceedsThreshold = amountMicro >= threshold && threshold > 0n;
      const requiresDualApproval = isOfficerOnly || exceedsThreshold;

      const ref =
        sanitizePlainText(input.referenceNumber || '', 80) ||
        makeRef(input.flowKind === 'CORPORATE_DISBURSEMENT' ? 'CUS' : 'ATU');

      // Reserve funds atomically inside CorporateTreasuryEngine
      const treasuryReq = await this.treasury.createDisbursementRequest(actor, {
        assetCode: 'USDT',
        recipientType:
          input.operationType === 'FINANCIAL_ASSISTANCE'
            ? 'ASSISTANCE_BENEFICIARY'
            : input.operationType === 'EMPLOYEE_TOPUP'
            ? 'EMPLOYEE'
            : input.operationType === 'MERCHANT_TOPUP'
            ? 'MERCHANT'
            : 'CITIZEN',
        recipientName,
        recipientRef: recipientSnap.depositAddress || input.recipientAccountNumber || recipientUserId,
        recipientUserId,
        amount: formatMicroToUsdt(amountMicro.toString()),
        purpose: `[${USDT_TOPUP_CATEGORY_LABELS_AR[input.operationType]}] ${reason}`,
        idempotencyKey: `bridge_${idem}`,
      });

      const ts = nowIso();
      const record: CorporateUsdtRequestRecord = {
        id: `cur_${crypto.randomBytes(8).toString('hex')}`,
        referenceNumber: ref,
        idempotencyKey: idem,
        flowKind: input.flowKind,
        operationType: input.operationType,
        recipientUserId,
        recipientName,
        recipientPhoneMasked: sanitizePlainText(input.recipientPhoneMasked || '', 40),
        recipientAccountNumber: sanitizePlainText(input.recipientAccountNumber || '', 40),
        recipientDepositAddress: recipientSnap.depositAddress || undefined,
        amountMicro: amountMicro.toString(),
        feeMicro: '0',
        netAmountMicro: amountMicro.toString(),
        fundingAccountCode: corpBal.fundingAccountCode,
        programId: input.programId ? sanitizePlainText(input.programId, 80) : undefined,
        programName: input.programName ? sanitizePlainText(input.programName, 120) : undefined,
        reason,
        proofReference: input.proofReference ? sanitizePlainText(input.proofReference, 140) : undefined,
        internalNotes: input.internalNotes ? sanitizePlainText(input.internalNotes, 300) : undefined,
        requiresDualApproval,
        status: 'PENDING_APPROVAL',
        balanceBeforeMicro: recipientSnap.availableMicro,
        treasuryDisbursementId: treasuryReq.id,
        makerUid: actor.uid,
        makerEmail: actor.email,
        makerRole: actor.role,
        createdAtIso: ts,
        updatedAtIso: ts,
      };
      this.state.requests.unshift(record);

      // Authorized approver may self-approve immediately when below threshold (requires 1 approval)
      if (input.executeImmediatelyIfPermitted && !exceedsThreshold && APPROVER_ROLES.has(actor.role)) {
        await this.settleLockedRecord(record, actor);
      }

      return { record: { ...record }, idempotentReplay: false };
    });
  }

  private async settleLockedRecord(
    record: CorporateUsdtRequestRecord,
    checker: CorporateTreasuryActor
  ): Promise<void> {
    if (!record.treasuryDisbursementId) {
      throw new Error('معرف حجز الخزينة غير موجود');
    }

    // 1. Settle corporate treasury side with authorized approver (self-approval allowed when permitted)
    await this.treasury.approveAndExecuteDisbursement(checker, record.treasuryDisbursementId);

    // 2. Credit citizen's internal USDT balance atomically (ZERO TRON fee)
    const creditRes = await this.usdt.applyCorporateInternalCredit({
      userId: record.recipientUserId,
      amountMicro: record.amountMicro,
      idempotencyKey: `credit_${record.idempotencyKey}`,
      referenceNumber: record.referenceNumber,
      counterpartyLabel: `الحساب المؤسسي – ${USDT_TOPUP_CATEGORY_LABELS_AR[record.operationType]}`,
      note: record.reason,
      actorUserId: checker.uid,
      actorRole: checker.role,
      operationType: record.operationType,
      recipientDisplayName: record.recipientName,
      recipientAccountNumber: record.recipientAccountNumber,
    });

    const corpAfter = this.getCorporateUsdtBalance();
    const ts = nowIso();
    record.status = 'EXECUTED';
    record.balanceBeforeMicro = creditRes.balanceBeforeMicro;
    record.balanceAfterMicro = creditRes.balanceAfterMicro;
    record.corporateBalanceAfterMicro = corpAfter.availableMicro;
    record.usdtJournalId = creditRes.journalId;
    record.checkerUid = checker.uid;
    record.checkerEmail = checker.email;
    record.executedAtIso = ts;
    record.updatedAtIso = ts;

    // 3. Emit in-app notification for beneficiary
    const amtFmt = formatMicroToUsdt(record.amountMicro);
    this.state.notifications.unshift({
      id: `ntf_${crypto.randomBytes(6).toString('hex')}`,
      userId: record.recipientUserId,
      titleAr:
        record.operationType === 'FINANCIAL_ASSISTANCE'
          ? 'تم صرف مساعدة مالية بعملة USDT'
          : 'تم شحن رصيدك بعملة USDT',
      bodyAr: `تمت إضافة ${amtFmt} USDT إلى محفظتك الداخلية من الحساب المؤسسي (${USDT_TOPUP_CATEGORY_LABELS_AR[record.operationType]}). رقم المرجع: ${record.referenceNumber}`,
      referenceNumber: record.referenceNumber,
      amountMicro: record.amountMicro,
      amountFormatted: amtFmt,
      operationType: record.operationType,
      read: false,
      createdAtIso: ts,
    });
    if (this.state.notifications.length > 500) {
      this.state.notifications = this.state.notifications.slice(0, 500);
    }
  }

  async approveRequest(
    checker: CorporateTreasuryActor,
    requestId: string
  ): Promise<CorporateUsdtRequestRecord> {
    if (!APPROVER_ROLES.has(checker.role)) {
      throw new Error('اعتماد الصرف أو الشحن متاح للمدير العام أو المدير المالي فقط');
    }
    return this.runAtomic(async () => {
      const record = this.state.requests.find((r) => r.id === requestId);
      if (!record) throw new Error('الطلب غير موجود');
      if (record.status === 'EXECUTED') {
        // Idempotent replay — never execute twice!
        return { ...record };
      }
      if (record.status !== 'PENDING_APPROVAL') {
        throw new Error(`لا يمكن اعتماد طلب في الحالة ${record.status}`);
      }
      await this.settleLockedRecord(record, checker);
      return { ...record };
    });
  }

  async rejectRequest(
    checker: CorporateTreasuryActor,
    requestId: string,
    reason?: string
  ): Promise<CorporateUsdtRequestRecord> {
    if (!APPROVER_ROLES.has(checker.role)) {
      throw new Error('رفض الطلب متاح للمدير العام أو المدير المالي فقط');
    }
    return this.runAtomic(async () => {
      const record = this.state.requests.find((r) => r.id === requestId);
      if (!record) throw new Error('الطلب غير موجود');
      if (record.status !== 'PENDING_APPROVAL') {
        throw new Error(`لا يمكن رفض طلب في الحالة ${record.status}`);
      }
      if (record.treasuryDisbursementId) {
        await this.treasury.rejectDisbursement(
          checker,
          record.treasuryDisbursementId,
          reason || 'مرفوض من الإدارة المالية'
        );
      }
      record.status = 'REJECTED';
      record.checkerUid = checker.uid;
      record.checkerEmail = checker.email;
      record.rejectionReason = sanitizePlainText(reason || 'مرفوض من الإدارة المالية', 240);
      record.updatedAtIso = nowIso();
      return { ...record };
    });
  }

  async reverseExecutedRequest(
    actor: CorporateTreasuryActor,
    requestId: string,
    reason: string
  ): Promise<CorporateUsdtRequestRecord> {
    if (!APPROVER_ROLES.has(actor.role)) {
      throw new Error('عكس العمليات المالية متاح للمدير العام أو المدير المالي فقط');
    }
    return this.runAtomic(async () => {
      const record = this.state.requests.find((r) => r.id === requestId);
      if (!record) throw new Error('العملية غير موجودة');
      if (record.status !== 'EXECUTED') {
        throw new Error('يمكن عكس العمليات المنفذة فقط');
      }
      const cleanReason = sanitizePlainText(reason || 'قيد عكسي معتمد', 200);
      const revRef = makeRef('REV');

      // 1. Reverse user USDT internal balance first (fails cleanly if user balance insufficient)
      const revUser = await this.usdt.reverseCorporateInternalCredit({
        userId: record.recipientUserId,
        amountMicro: record.amountMicro,
        idempotencyKey: `rev_${record.idempotencyKey}`,
        referenceNumber: revRef,
        reason: cleanReason,
        actorUserId: actor.uid,
        actorRole: actor.role,
      });

      // 2. Restore corporate USDT treasury via reversing deposit reference (balanced double-entry)
      const restoreDep = await this.treasury.createCorporateDeposit(actor, {
        assetCode: 'USDT',
        sourceType: 'INTERNAL_CORPORATE',
        amount: formatMicroToUsdt(record.amountMicro),
        paymentReference: `RESTORE-${revRef}`,
        notes: `استرداد عكسي للعملية ${record.referenceNumber}: ${cleanReason}`,
      });
      await this.treasury.reviewAndTransitionDeposit(
        { uid: `${actor.uid}:system_reversal`, email: 'reversal-engine@rukn.system', role: 'SUPER_ADMIN' },
        restoreDep.id,
        'COMPLETE'
      );

      const corpAfter = this.getCorporateUsdtBalance();
      const ts = nowIso();
      record.status = 'REVERSED';
      record.reversalReference = revRef;
      record.reversalReason = cleanReason;
      record.balanceAfterMicro = revUser.balanceAfterMicro;
      record.corporateBalanceAfterMicro = corpAfter.availableMicro;
      record.reversedAtIso = ts;
      record.updatedAtIso = ts;
      return { ...record };
    });
  }
}

export const defaultCorporateUsdtDisbursementService = new CorporateUsdtDisbursementService();
