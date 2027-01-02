import crypto from 'node:crypto';
import fs from 'node:fs';
import {
  decryptAesGcmJson,
  encryptAesGcmJson,
  sanitizePlainText,
} from './securityEngine.ts';

// -----------------------------------------------------------------------------
// Types & Constants
// -----------------------------------------------------------------------------

export type ApprovalRequestStatus =
  | 'DRAFT'
  | 'SUBMITTED'
  | 'PENDING_REVIEW'
  | 'APPROVED'
  | 'REJECTED'
  | 'PROCESSING'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED';

export type ApprovalDecision = 'APPROVED' | 'REJECTED';

export type ApprovalRiskLevel = 'STANDARD' | 'MEDIUM' | 'LARGE' | 'HIGH_RISK';

export type ApprovalOperationType =
  | 'USER_BALANCE_TOPUP'
  | 'CORPORATE_DEPOSIT'
  | 'USDT_EXTERNAL_WITHDRAWAL'
  | 'CORPORATE_TRANSFER'
  | 'BENEFICIARY_DISBURSEMENT'
  | 'ASSISTANCE_DISBURSEMENT'
  | 'USER_BALANCE_ADJUSTMENT'
  | 'FINANCIAL_SETTLEMENT'
  | 'REFUND'
  | 'LEDGER_REVERSAL'
  | 'TREASURY_WALLET_CHANGE'
  | 'USDT_ADDRESS_CHANGE'
  | 'CONTRACT_OR_NETWORK_CHANGE'
  | 'LIMITS_AND_FEES_CHANGE'
  | 'HIGH_RISK_OPERATION';

export type ApprovalPermission =
  | 'CREATE_FINANCIAL_REQUEST'
  | 'APPROVE_FINANCIAL_REQUEST'
  | 'REJECT_FINANCIAL_REQUEST'
  | 'VIEW_APPROVAL_HISTORY';

export const ROLE_APPROVAL_PERMISSIONS: Record<string, ApprovalPermission[]> = {
  SUPER_ADMIN: [
    'CREATE_FINANCIAL_REQUEST',
    'APPROVE_FINANCIAL_REQUEST',
    'REJECT_FINANCIAL_REQUEST',
    'VIEW_APPROVAL_HISTORY',
  ],
  FINANCE_MANAGER: [
    'CREATE_FINANCIAL_REQUEST',
    'APPROVE_FINANCIAL_REQUEST',
    'REJECT_FINANCIAL_REQUEST',
    'VIEW_APPROVAL_HISTORY',
  ],
  FINANCE_OFFICER: ['CREATE_FINANCIAL_REQUEST', 'VIEW_APPROVAL_HISTORY'],
  ASSISTANCE_MANAGER: ['CREATE_FINANCIAL_REQUEST', 'VIEW_APPROVAL_HISTORY'],
  OPERATIONS_MANAGER: ['CREATE_FINANCIAL_REQUEST', 'VIEW_APPROVAL_HISTORY'],
  COMPLIANCE_OFFICER: ['VIEW_APPROVAL_HISTORY'],
  STAFF: ['CREATE_FINANCIAL_REQUEST', 'VIEW_APPROVAL_HISTORY'],
  AUDITOR: ['VIEW_APPROVAL_HISTORY'],
  CUSTOMER: [],
};

export interface ApprovalActor {
  uid: string;
  email: string;
  role: string;
  sessionFingerprint?: string;
  /** Optional explicit permissions override (e.g., granting APPROVE_FINANCIAL_REQUEST to a specific officer) */
  permissions?: ApprovalPermission[];
  /** @deprecated Prefer permissions: ['APPROVE_FINANCIAL_REQUEST', 'REJECT_FINANCIAL_REQUEST'] */
  hasSeparateCheckerPermission?: boolean;
}

export function getActorApprovalPermissions(actor: ApprovalActor): Set<ApprovalPermission> {
  if (actor.role === 'AUDITOR') {
    return new Set<ApprovalPermission>(['VIEW_APPROVAL_HISTORY']);
  }
  if (actor.role === 'CUSTOMER') {
    return new Set<ApprovalPermission>();
  }
  const perms = new Set<ApprovalPermission>(
    Array.isArray(actor.permissions)
      ? actor.permissions
      : ROLE_APPROVAL_PERMISSIONS[actor.role] || []
  );
  if (actor.hasSeparateCheckerPermission === true && !perms.has('APPROVE_FINANCIAL_REQUEST')) {
    perms.add('APPROVE_FINANCIAL_REQUEST');
    perms.add('REJECT_FINANCIAL_REQUEST');
  }
  return perms;
}

export function hasApprovalPermission(
  actor: ApprovalActor,
  permission: ApprovalPermission
): boolean {
  return getActorApprovalPermissions(actor).has(permission);
}

export interface ApprovalPolicyRecord {
  id: string;
  operationType: ApprovalOperationType;
  displayNameAr: string;
  approvalLevel: ApprovalRiskLevel;
  minimumAmount: string;
  maximumAmount: string | null;
  requiredApprovers: number;
  allowedCheckerRoles: string[];
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface FinancialApprovalRequestRecord {
  id: string;
  requestType: ApprovalOperationType;
  referenceId: string;
  createdBy: string;
  createdByEmail: string;
  createdByRole: string;
  creatorSessionFingerprint?: string;
  submittedAt: string | null;
  status: ApprovalRequestStatus;
  requestPayload: Record<string, unknown>;
  requestPayloadHash: string;
  payloadVersion: number;
  amount: string;
  currency: string;
  beneficiaryId: string | null;
  beneficiaryName: string | null;
  sourceOfFunds: string | null;
  reason: string;
  riskLevel: ApprovalRiskLevel;
  requiredApprovers: number;
  idempotencyKey: string;
  executionResult: Record<string, unknown> | null;
  executedAt: string | null;
  failureReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface FinancialApprovalRecord {
  id: string;
  requestId: string;
  checkerId: string;
  checkerEmail: string;
  checkerRole: string;
  checkerSessionFingerprint?: string;
  decision: ApprovalDecision;
  decisionReason: string;
  approvedAt: string;
  approvalStage: number;
  requestPayloadHash: string;
  payloadVersion: number;
  invalidated: boolean;
  invalidatedAt: string | null;
  invalidationReason: string | null;
}

export interface ApprovalAuditLogRecord {
  id: string;
  requestId: string | null;
  actorId: string;
  actorEmail: string;
  actorRole: string;
  action: string;
  oldStatus: ApprovalRequestStatus | null;
  newStatus: ApprovalRequestStatus | null;
  reason: string;
  payloadHash: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface ApprovalNotificationRecord {
  id: string;
  requestId: string | null;
  recipientUserId: string | null;
  recipientRole: string | null;
  eventType:
    | 'PENDING_REVIEW'
    | 'APPROVED'
    | 'REJECTED'
    | 'ADDITIONAL_APPROVAL_REQUIRED'
    | 'APPROVALS_INVALIDATED'
    | 'COMPLETED'
    | 'FAILED'
    | 'CANCELLED';
  titleAr: string;
  bodyAr: string;
  isRead: boolean;
  createdAt: string;
}

export interface PersistedApprovalState {
  version: number;
  policies: ApprovalPolicyRecord[];
  requests: FinancialApprovalRequestRecord[];
  approvals: FinancialApprovalRecord[];
  auditLogs: ApprovalAuditLogRecord[];
  notifications: ApprovalNotificationRecord[];
}

// Self-approval is permitted when the actor holds APPROVE_FINANCIAL_REQUEST.

export const OPERATION_TYPE_LABELS_AR: Record<ApprovalOperationType, string> = {
  USER_BALANCE_TOPUP: 'شحن أرصدة المستخدمين من خزينة الشركة',
  CORPORATE_DEPOSIT: 'إيداعات الشركة',
  USDT_EXTERNAL_WITHDRAWAL: 'طلبات السحب الخارجي USDT عبر TRON',
  CORPORATE_TRANSFER: 'التحويلات المالية المؤسسية',
  BENEFICIARY_DISBURSEMENT: 'الصرف للمستفيدين',
  ASSISTANCE_DISBURSEMENT: 'صرف المساعدات المالية',
  USER_BALANCE_ADJUSTMENT: 'تعديل أرصدة المستخدمين',
  FINANCIAL_SETTLEMENT: 'التسويات المالية',
  REFUND: 'عمليات الاسترداد',
  LEDGER_REVERSAL: 'عمليات عكس القيود المالية',
  TREASURY_WALLET_CHANGE: 'تغيير بيانات محفظة خزينة الشركة',
  USDT_ADDRESS_CHANGE: 'تغيير عنوان استقبال أو إرسال USDT',
  CONTRACT_OR_NETWORK_CHANGE: 'تغيير عقد العملة أو إعدادات الشبكة',
  LIMITS_AND_FEES_CHANGE: 'تعديل حدود السحب والرسوم',
  HIGH_RISK_OPERATION: 'عملية عالية المخاطر',
};

const MAKER_ALLOWED_ROLES = new Set([
  'SUPER_ADMIN',
  'FINANCE_MANAGER',
  'FINANCE_OFFICER',
  'ASSISTANCE_MANAGER',
  'OPERATIONS_MANAGER',
  'STAFF',
]);

const ASSISTANCE_ONLY_TYPES = new Set<ApprovalOperationType>([
  'ASSISTANCE_DISBURSEMENT',
  'BENEFICIARY_DISBURSEMENT',
]);

const DEFAULT_STORAGE_PATH = '/tmp/rukn_financial_approvals_v1.enc';

function nowIso(): string {
  return new Date().toISOString();
}

function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

function makeRef(): string {
  const day = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  const rnd = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `APR-${day}-${rnd}`;
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      out[key] = canonicalize((value as Record<string, unknown>)[key]);
    }
    return out;
  }
  return value;
}

export function computeApprovalPayloadHash(input: {
  requestType: ApprovalOperationType;
  amount: string;
  currency: string;
  beneficiaryId: string | null;
  sourceOfFunds: string | null;
  payload: Record<string, unknown>;
}): string {
  const normalized = canonicalize({
    requestType: input.requestType,
    amount: normalizeDecimalString(input.amount),
    currency: String(input.currency || 'USDT').toUpperCase().trim(),
    beneficiaryId: input.beneficiaryId || '',
    sourceOfFunds: input.sourceOfFunds || '',
    payload: input.payload || {},
  });
  return crypto.createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
}

function normalizeDecimalString(raw: string): string {
  const trimmed = String(raw ?? '0').trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) {
    throw new Error('صيغة المبلغ غير صالحة (يجب أن يكون رقماً غير سالب)');
  }
  const [intPart, fracPart = ''] = trimmed.split('.');
  const cleanInt = intPart.replace(/^0+(?=\d)/, '') || '0';
  const cleanFrac = fracPart.replace(/0+$/, '');
  return cleanFrac ? `${cleanInt}.${cleanFrac}` : cleanInt;
}

function compareDecimal(a: string, b: string): number {
  const [ai, af = ''] = normalizeDecimalString(a).split('.');
  const [bi, bf = ''] = normalizeDecimalString(b).split('.');
  const maxFrac = Math.max(af.length, bf.length);
  const bigA = BigInt(ai + af.padEnd(maxFrac, '0'));
  const bigB = BigInt(bi + bf.padEnd(maxFrac, '0'));
  return bigA < bigB ? -1 : bigA > bigB ? 1 : 0;
}

function buildDefaultPolicies(): ApprovalPolicyRecord[] {
  const ts = nowIso();
  const defs: Array<{
    type: ApprovalOperationType;
    level: ApprovalRiskLevel;
    approvers: number;
    roles: string[];
  }> = [
    { type: 'USER_BALANCE_TOPUP', level: 'STANDARD', approvers: 1, roles: ['SUPER_ADMIN', 'FINANCE_MANAGER'] },
    { type: 'CORPORATE_DEPOSIT', level: 'STANDARD', approvers: 1, roles: ['SUPER_ADMIN', 'FINANCE_MANAGER'] },
    { type: 'USDT_EXTERNAL_WITHDRAWAL', level: 'HIGH_RISK', approvers: 2, roles: ['SUPER_ADMIN', 'FINANCE_MANAGER'] },
    { type: 'CORPORATE_TRANSFER', level: 'MEDIUM', approvers: 1, roles: ['SUPER_ADMIN', 'FINANCE_MANAGER'] },
    { type: 'BENEFICIARY_DISBURSEMENT', level: 'MEDIUM', approvers: 1, roles: ['SUPER_ADMIN', 'FINANCE_MANAGER'] },
    { type: 'ASSISTANCE_DISBURSEMENT', level: 'MEDIUM', approvers: 1, roles: ['SUPER_ADMIN', 'FINANCE_MANAGER'] },
    { type: 'USER_BALANCE_ADJUSTMENT', level: 'LARGE', approvers: 2, roles: ['SUPER_ADMIN', 'FINANCE_MANAGER'] },
    { type: 'FINANCIAL_SETTLEMENT', level: 'MEDIUM', approvers: 1, roles: ['SUPER_ADMIN', 'FINANCE_MANAGER'] },
    { type: 'REFUND', level: 'STANDARD', approvers: 1, roles: ['SUPER_ADMIN', 'FINANCE_MANAGER'] },
    { type: 'LEDGER_REVERSAL', level: 'LARGE', approvers: 2, roles: ['SUPER_ADMIN', 'FINANCE_MANAGER'] },
    { type: 'TREASURY_WALLET_CHANGE', level: 'HIGH_RISK', approvers: 2, roles: ['SUPER_ADMIN', 'FINANCE_MANAGER'] },
    { type: 'USDT_ADDRESS_CHANGE', level: 'HIGH_RISK', approvers: 2, roles: ['SUPER_ADMIN', 'FINANCE_MANAGER'] },
    { type: 'CONTRACT_OR_NETWORK_CHANGE', level: 'HIGH_RISK', approvers: 2, roles: ['SUPER_ADMIN', 'FINANCE_MANAGER'] },
    { type: 'LIMITS_AND_FEES_CHANGE', level: 'HIGH_RISK', approvers: 2, roles: ['SUPER_ADMIN', 'FINANCE_MANAGER'] },
    { type: 'HIGH_RISK_OPERATION', level: 'HIGH_RISK', approvers: 2, roles: ['SUPER_ADMIN', 'FINANCE_MANAGER'] },
  ];
  return defs.map((d) => ({
    id: `pol_${d.type.toLowerCase()}`,
    operationType: d.type,
    displayNameAr: OPERATION_TYPE_LABELS_AR[d.type],
    approvalLevel: d.level,
    minimumAmount: '0',
    maximumAmount: null,
    requiredApprovers: d.approvers,
    allowedCheckerRoles: [...d.roles],
    active: true,
    createdAt: ts,
    updatedAt: ts,
  }));
}

function clone<T>(obj: T): T {
  return JSON.parse(JSON.stringify(obj)) as T;
}

// -----------------------------------------------------------------------------
// Custom Error Types with HTTP status mapping
// -----------------------------------------------------------------------------
export class ApprovalPolicyError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(message: string, statusCode = 400, code = 'APPROVAL_POLICY_ERROR') {
    super(message);
    this.name = 'ApprovalPolicyError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

// -----------------------------------------------------------------------------
// Central Service: FinancialApprovalService
// -----------------------------------------------------------------------------
export class FinancialApprovalService {
  private readonly storagePath: string;
  private readonly memoryOnly: boolean;
  private state: PersistedApprovalState;
  private mutex: Promise<void> = Promise.resolve();

  constructor(options?: { storagePath?: string }) {
    this.storagePath = options?.storagePath || DEFAULT_STORAGE_PATH;
    this.memoryOnly = this.storagePath === ':memory:';
    this.state = this.loadState();
  }

  private loadState(): PersistedApprovalState {
    if (!this.memoryOnly) {
      try {
        if (fs.existsSync(this.storagePath)) {
          const raw = fs.readFileSync(this.storagePath, 'utf8').trim();
          if (raw) {
            const parsed = decryptAesGcmJson<PersistedApprovalState>(raw);
            if (parsed && Array.isArray(parsed.requests) && Array.isArray(parsed.policies)) {
              const existingTypes = new Set(parsed.policies.map((p) => p.operationType));
              const mergedPolicies = [...parsed.policies];
              for (const dp of buildDefaultPolicies()) {
                if (!existingTypes.has(dp.operationType)) mergedPolicies.push(dp);
              }
              return {
                version: parsed.version || 1,
                policies: mergedPolicies,
                requests: parsed.requests,
                approvals: Array.isArray(parsed.approvals) ? parsed.approvals : [],
                auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
                notifications: Array.isArray(parsed.notifications) ? parsed.notifications : [],
              };
            }
          }
        }
      } catch {
        // Fallback cleanly to fresh initialized state
      }
    }
    return {
      version: 1,
      policies: buildDefaultPolicies(),
      requests: [],
      approvals: [],
      auditLogs: [],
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
      // Keep operating safely in memory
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

  private appendAudit(entry: {
    requestId: string | null;
    actor: ApprovalActor;
    action: string;
    oldStatus: ApprovalRequestStatus | null;
    newStatus: ApprovalRequestStatus | null;
    reason: string;
    payloadHash?: string | null;
    metadata?: Record<string, unknown>;
  }): void {
    this.state.auditLogs.unshift({
      id: makeId('aud'),
      requestId: entry.requestId,
      actorId: entry.actor.uid,
      actorEmail: entry.actor.email,
      actorRole: entry.actor.role,
      action: entry.action,
      oldStatus: entry.oldStatus,
      newStatus: entry.newStatus,
      reason: sanitizePlainText(entry.reason || '', 300),
      payloadHash: entry.payloadHash ?? null,
      metadata: entry.metadata ? clone(entry.metadata) : {},
      createdAt: nowIso(),
    });
    if (this.state.auditLogs.length > 5000) {
      this.state.auditLogs = this.state.auditLogs.slice(0, 5000);
    }
  }

  private notify(entry: {
    requestId: string | null;
    recipientUserId?: string | null;
    recipientRole?: string | null;
    eventType: ApprovalNotificationRecord['eventType'];
    titleAr: string;
    bodyAr: string;
  }): void {
    this.state.notifications.unshift({
      id: makeId('antf'),
      requestId: entry.requestId,
      recipientUserId: entry.recipientUserId ?? null,
      recipientRole: entry.recipientRole ?? null,
      eventType: entry.eventType,
      titleAr: sanitizePlainText(entry.titleAr, 120),
      bodyAr: sanitizePlainText(entry.bodyAr, 360),
      isRead: false,
      createdAt: nowIso(),
    });
    if (this.state.notifications.length > 1000) {
      this.state.notifications = this.state.notifications.slice(0, 1000);
    }
  }

  private getMatchingPolicy(operationType: ApprovalOperationType, amount: string): ApprovalPolicyRecord {
    const candidates = this.state.policies.filter(
      (p) => p.active && p.operationType === operationType
    );
    const matched = candidates.find((p) => {
      const aboveMin = compareDecimal(amount, p.minimumAmount) >= 0;
      const belowMax = p.maximumAmount === null || compareDecimal(amount, p.maximumAmount) <= 0;
      return aboveMin && belowMax;
    });
    if (matched) return matched;
    return (
      candidates[0] || {
        id: 'pol_fallback',
        operationType,
        displayNameAr: OPERATION_TYPE_LABELS_AR[operationType],
        approvalLevel: 'HIGH_RISK',
        minimumAmount: '0',
        maximumAmount: null,
        requiredApprovers: 2,
        allowedCheckerRoles: ['SUPER_ADMIN', 'FINANCE_MANAGER'],
        active: true,
        createdAt: nowIso(),
        updatedAt: nowIso(),
      }
    );
  }

  private getActiveApprovals(req: FinancialApprovalRequestRecord): FinancialApprovalRecord[] {
    return this.state.approvals.filter(
      (a) =>
        a.requestId === req.id &&
        !a.invalidated &&
        a.payloadVersion === req.payloadVersion &&
        a.requestPayloadHash === req.requestPayloadHash
    );
  }

  private getDistinctApprovedCount(req: FinancialApprovalRequestRecord): number {
    const approvedIds = new Set(
      this.getActiveApprovals(req)
        .filter((a) => a.decision === 'APPROVED')
        .map((a) => a.checkerId)
    );
    return approvedIds.size;
  }

  // ---------------------------------------------------------------------------
  // Policy Management (SUPER_ADMIN only)
  // ---------------------------------------------------------------------------
  listPolicies(): ApprovalPolicyRecord[] {
    return clone(this.state.policies);
  }

  async upsertPolicy(
    actor: ApprovalActor,
    policyId: string,
    patch: {
      approvalLevel?: ApprovalRiskLevel;
      minimumAmount?: string;
      maximumAmount?: string | null;
      requiredApprovers?: number;
      allowedCheckerRoles?: string[];
      active?: boolean;
    }
  ): Promise<ApprovalPolicyRecord> {
    if (actor.role !== 'SUPER_ADMIN') {
      throw new ApprovalPolicyError(
        'تعديل سياسات وحدود الاعتماد متاح للمدير العام (SUPER_ADMIN) فقط',
        403,
        'POLICY_FORBIDDEN'
      );
    }
    return this.runAtomic(() => {
      const idx = this.state.policies.findIndex((p) => p.id === policyId);
      if (idx === -1) {
        throw new ApprovalPolicyError('سياسة الاعتماد غير موجودة', 404, 'POLICY_NOT_FOUND');
      }
      const pol = this.state.policies[idx];
      if (patch.approvalLevel && ['STANDARD', 'MEDIUM', 'LARGE', 'HIGH_RISK'].includes(patch.approvalLevel)) {
        pol.approvalLevel = patch.approvalLevel;
      }
      if (patch.minimumAmount !== undefined) {
        pol.minimumAmount = normalizeDecimalString(patch.minimumAmount);
      }
      if (patch.maximumAmount !== undefined) {
        pol.maximumAmount =
          patch.maximumAmount === null || patch.maximumAmount === ''
            ? null
            : normalizeDecimalString(patch.maximumAmount);
      }
      if (pol.maximumAmount !== null && compareDecimal(pol.maximumAmount, pol.minimumAmount) < 0) {
        throw new ApprovalPolicyError('الحد الأعلى يجب أن يكون أكبر من أو يساوي الحد الأدنى');
      }
      if (patch.requiredApprovers !== undefined) {
        const n = Math.floor(Number(patch.requiredApprovers));
        if (!Number.isFinite(n) || n < 1 || n > 5) {
          throw new ApprovalPolicyError('عدد المعتمدين المطلوبين يجب أن يكون بين 1 و5');
        }
        pol.requiredApprovers = n;
      }
      if (Array.isArray(patch.allowedCheckerRoles) && patch.allowedCheckerRoles.length > 0) {
        const sanitized = patch.allowedCheckerRoles
          .map((r) => String(r).toUpperCase().trim())
          .filter((r) => r !== 'AUDITOR' && r !== 'CUSTOMER');
        if (sanitized.length === 0) {
          throw new ApprovalPolicyError('لا يمكن منح صلاحية الاعتماد لدور AUDITOR أو CUSTOMER');
        }
        pol.allowedCheckerRoles = Array.from(new Set(sanitized));
      }
      if (typeof patch.active === 'boolean') {
        pol.active = patch.active;
      }
      pol.updatedAt = nowIso();

      this.appendAudit({
        requestId: null,
        actor,
        action: 'POLICY_UPDATED',
        oldStatus: null,
        newStatus: null,
        reason: `تحديث سياسة ${pol.operationType} (معتمدون: ${pol.requiredApprovers}، مستوى: ${pol.approvalLevel})`,
        metadata: { policyId: pol.id, patch },
      });
      return clone(pol);
    });
  }

  // ---------------------------------------------------------------------------
  // 1. validateCheckerPermission() — Enforces explicit APPROVE / REJECT permission
  // ---------------------------------------------------------------------------
  validateCheckerPermission(
    checker: ApprovalActor,
    request: FinancialApprovalRequestRecord,
    requiredPermission: ApprovalPermission = 'APPROVE_FINANCIAL_REQUEST'
  ): void {
    if (!checker || !checker.uid) {
      throw new ApprovalPolicyError('هوية المراجع غير صالحة', 401, 'UNAUTHENTICATED');
    }
    if (checker.role === 'AUDITOR') {
      throw new ApprovalPolicyError(
        'صلاحية المدقق (AUDITOR) للقراءة والمراجعة فقط ولا تسمح باعتماد أو رفض الطلبات',
        403,
        'AUDITOR_READ_ONLY'
      );
    }
    if (checker.role === 'CUSTOMER') {
      throw new ApprovalPolicyError(
        'حساب العميل (CUSTOMER) لا يملك صلاحية اعتماد العمليات المؤسسية',
        403,
        'CUSTOMER_FORBIDDEN'
      );
    }
    if (!hasApprovalPermission(checker, requiredPermission)) {
      throw new ApprovalPolicyError(
        `المستخدم لا يمتلك صلاحية (${requiredPermission}) المطلوبة لهذه العملية (${OPERATION_TYPE_LABELS_AR[request.requestType]})`,
        403,
        'MISSING_APPROVAL_PERMISSION'
      );
    }

    const policy = this.getMatchingPolicy(request.requestType, request.amount);
    const hasExplicitOverride =
      (Array.isArray(checker.permissions) && checker.permissions.includes(requiredPermission)) ||
      checker.hasSeparateCheckerPermission === true;

    if (!hasExplicitOverride && !policy.allowedCheckerRoles.includes(checker.role)) {
      throw new ApprovalPolicyError(
        `صلاحية الدور (${checker.role}) غير كافية لاعتماد هذه العملية (${OPERATION_TYPE_LABELS_AR[request.requestType]})`,
        403,
        'INSUFFICIENT_CHECKER_ROLE'
      );
    }
  }

  // ---------------------------------------------------------------------------
  // 3. createApprovalRequest()
  // ---------------------------------------------------------------------------
  async createApprovalRequest(
    maker: ApprovalActor,
    input: {
      requestType: ApprovalOperationType;
      referenceId?: string;
      amount: string;
      currency?: string;
      beneficiaryId?: string | null;
      beneficiaryName?: string | null;
      sourceOfFunds?: string | null;
      reason: string;
      payload?: Record<string, unknown>;
      idempotencyKey?: string;
      riskLevel?: ApprovalRiskLevel;
      requiredApprovers?: number;
      submitImmediately?: boolean;
    }
  ): Promise<{ request: FinancialApprovalRequestRecord; idempotentReplay: boolean }> {
    if (!hasApprovalPermission(maker, 'CREATE_FINANCIAL_REQUEST')) {
      throw new ApprovalPolicyError(
        'المستخدم لا يمتلك صلاحية إنشاء طلبات مالية (CREATE_FINANCIAL_REQUEST)',
        403,
        'MAKER_FORBIDDEN'
      );
    }
    if (maker.role === 'ASSISTANCE_MANAGER' && !ASSISTANCE_ONLY_TYPES.has(input.requestType)) {
      throw new ApprovalPolicyError(
        'مدير المساعدات مخوّل بإنشاء طلبات المساعدات وصرف المستفيدين فقط',
        403,
        'ASSISTANCE_SCOPE_ONLY'
      );
    }

    return this.runAtomic(() => {
      const idemKey =
        sanitizePlainText(input.idempotencyKey || '', 120) ||
        `idem_${crypto.randomBytes(10).toString('hex')}`;
      const existing = this.state.requests.find((r) => r.idempotencyKey === idemKey);
      if (existing) {
        return { request: clone(existing), idempotentReplay: true };
      }

      const amount = normalizeDecimalString(input.amount);
      const currency = sanitizePlainText(input.currency || 'USDT', 12).toUpperCase();
      const reason = sanitizePlainText(input.reason || '', 300);
      if (!reason) {
        throw new ApprovalPolicyError('يجب توضيح سبب العملية المالية');
      }

      const beneficiaryId = input.beneficiaryId ? sanitizePlainText(input.beneficiaryId, 120) : null;
      const beneficiaryName = input.beneficiaryName ? sanitizePlainText(input.beneficiaryName, 140) : null;
      const sourceOfFunds = input.sourceOfFunds ? sanitizePlainText(input.sourceOfFunds, 140) : null;
      const payload = input.payload && typeof input.payload === 'object' ? clone(input.payload) : {};

      const policy = this.getMatchingPolicy(input.requestType, amount);
      const requiredApprovers = Math.max(
        policy.requiredApprovers,
        Math.min(5, Math.floor(Number(input.requiredApprovers || policy.requiredApprovers)))
      );
      const riskLevel = input.riskLevel || policy.approvalLevel;
      const payloadHash = computeApprovalPayloadHash({
        requestType: input.requestType,
        amount,
        currency,
        beneficiaryId,
        sourceOfFunds,
        payload,
      });

      const ts = nowIso();
      const record: FinancialApprovalRequestRecord = {
        id: makeId('req'),
        requestType: input.requestType,
        referenceId: sanitizePlainText(input.referenceId || '', 80) || makeRef(),
        createdBy: maker.uid,
        createdByEmail: maker.email,
        createdByRole: maker.role,
        creatorSessionFingerprint: maker.sessionFingerprint,
        submittedAt: input.submitImmediately ? ts : null,
        status: input.submitImmediately ? 'PENDING_REVIEW' : 'DRAFT',
        requestPayload: payload,
        requestPayloadHash: payloadHash,
        payloadVersion: 1,
        amount,
        currency,
        beneficiaryId,
        beneficiaryName,
        sourceOfFunds,
        reason,
        riskLevel,
        requiredApprovers,
        idempotencyKey: idemKey,
        executionResult: null,
        executedAt: null,
        failureReason: null,
        createdAt: ts,
        updatedAt: ts,
      };
      this.state.requests.unshift(record);

      this.appendAudit({
        requestId: record.id,
        actor: maker,
        action: input.submitImmediately ? 'REQUEST_CREATED_AND_SUBMITTED' : 'REQUEST_CREATED',
        oldStatus: null,
        newStatus: record.status,
        reason,
        payloadHash,
        metadata: {
          requestType: record.requestType,
          referenceId: record.referenceId,
          amount: record.amount,
          currency: record.currency,
          requiredApprovers,
        },
      });

      if (input.submitImmediately) {
        this.notify({
          requestId: record.id,
          recipientRole: 'FINANCE_MANAGER',
          eventType: 'PENDING_REVIEW',
          titleAr: 'طلب اعتماد مالي جديد بانتظار المراجعة',
          bodyAr: `${OPERATION_TYPE_LABELS_AR[record.requestType]} بقيمة ${record.amount} ${record.currency} — مرجع ${record.referenceId}`,
        });
        this.notify({
          requestId: record.id,
          recipientRole: 'SUPER_ADMIN',
          eventType: 'PENDING_REVIEW',
          titleAr: 'طلب اعتماد مالي جديد بانتظار المراجعة',
          bodyAr: `${OPERATION_TYPE_LABELS_AR[record.requestType]} بقيمة ${record.amount} ${record.currency} — مرجع ${record.referenceId}`,
        });
      }

      return { request: clone(record), idempotentReplay: false };
    });
  }

  // ---------------------------------------------------------------------------
  // 4. submitForApproval()
  // ---------------------------------------------------------------------------
  async submitForApproval(
    actor: ApprovalActor,
    requestId: string
  ): Promise<FinancialApprovalRequestRecord> {
    if (actor.role === 'AUDITOR' || actor.role === 'CUSTOMER') {
      throw new ApprovalPolicyError('غير مصرح بإرسال طلبات الاعتماد', 403, 'SUBMIT_FORBIDDEN');
    }
    return this.runAtomic(() => {
      const req = this.state.requests.find((r) => r.id === requestId);
      if (!req) throw new ApprovalPolicyError('الطلب غير موجود', 404, 'REQUEST_NOT_FOUND');
      if (req.createdBy !== actor.uid && actor.role !== 'SUPER_ADMIN') {
        throw new ApprovalPolicyError('فقط منشئ الطلب يمكنه إرساله للمراجعة', 403, 'NOT_OWNER');
      }
      if (req.status !== 'DRAFT' && req.status !== 'SUBMITTED') {
        throw new ApprovalPolicyError(`لا يمكن إرسال طلب في الحالة ${req.status}`);
      }
      const oldStatus = req.status;
      const ts = nowIso();
      req.submittedAt = ts;
      req.status = 'PENDING_REVIEW';
      req.updatedAt = ts;

      this.appendAudit({
        requestId: req.id,
        actor,
        action: 'REQUEST_SUBMITTED_FOR_REVIEW',
        oldStatus,
        newStatus: 'PENDING_REVIEW',
        reason: 'إرسال الطلب للمراجعة المستقلة من قِبل Checker',
        payloadHash: req.requestPayloadHash,
      });

      this.notify({
        requestId: req.id,
        recipientRole: 'FINANCE_MANAGER',
        eventType: 'PENDING_REVIEW',
        titleAr: 'طلب اعتماد مالي جديد بانتظار المراجعة',
        bodyAr: `${OPERATION_TYPE_LABELS_AR[req.requestType]} بقيمة ${req.amount} ${req.currency} — مرجع ${req.referenceId}`,
      });
      this.notify({
        requestId: req.id,
        recipientRole: 'SUPER_ADMIN',
        eventType: 'PENDING_REVIEW',
        titleAr: 'طلب اعتماد مالي جديد بانتظار المراجعة',
        bodyAr: `${OPERATION_TYPE_LABELS_AR[req.requestType]} بقيمة ${req.amount} ${req.currency} — مرجع ${req.referenceId}`,
      });

      return clone(req);
    });
  }

  // ---------------------------------------------------------------------------
  // Material Modification — Always invalidates prior approvals & bumps version
  // ---------------------------------------------------------------------------
  async modifyRequestPayload(
    actor: ApprovalActor,
    requestId: string,
    patch: {
      amount?: string;
      currency?: string;
      beneficiaryId?: string | null;
      beneficiaryName?: string | null;
      sourceOfFunds?: string | null;
      reason?: string;
      payload?: Record<string, unknown>;
      /** Explicitly block any attempt to overwrite created_by */
      createdBy?: string;
    }
  ): Promise<{ request: FinancialApprovalRequestRecord; invalidatedApprovalsCount: number }> {
    if (actor.role === 'AUDITOR' || actor.role === 'CUSTOMER') {
      throw new ApprovalPolicyError('غير مصرح بتعديل الطلبات', 403, 'MODIFY_FORBIDDEN');
    }
    return this.runAtomic(() => {
      const req = this.state.requests.find((r) => r.id === requestId);
      if (!req) throw new ApprovalPolicyError('الطلب غير موجود', 404, 'REQUEST_NOT_FOUND');

      if (patch.createdBy !== undefined && patch.createdBy !== req.createdBy) {
        throw new ApprovalPolicyError(
          'يُمنع منعاً باتاً تعديل معرف منشئ الطلب (created_by)',
          403,
          'CREATED_BY_IMMUTABLE'
        );
      }
      if (['PROCESSING', 'COMPLETED', 'CANCELLED'].includes(req.status)) {
        throw new ApprovalPolicyError(`لا يمكن تعديل طلب في الحالة النهائية (${req.status})`);
      }

      const oldStatus = req.status;
      const oldHash = req.requestPayloadHash;
      const nextAmount = patch.amount !== undefined ? normalizeDecimalString(patch.amount) : req.amount;
      const nextCurrency =
        patch.currency !== undefined ? sanitizePlainText(patch.currency, 12).toUpperCase() : req.currency;
      const nextBenId =
        patch.beneficiaryId !== undefined
          ? patch.beneficiaryId
            ? sanitizePlainText(patch.beneficiaryId, 120)
            : null
          : req.beneficiaryId;
      const nextBenName =
        patch.beneficiaryName !== undefined
          ? patch.beneficiaryName
            ? sanitizePlainText(patch.beneficiaryName, 140)
            : null
          : req.beneficiaryName;
      const nextSource =
        patch.sourceOfFunds !== undefined
          ? patch.sourceOfFunds
            ? sanitizePlainText(patch.sourceOfFunds, 140)
            : null
          : req.sourceOfFunds;
      const nextPayload = patch.payload ? clone(patch.payload) : req.requestPayload;
      const nextHash = computeApprovalPayloadHash({
        requestType: req.requestType,
        amount: nextAmount,
        currency: nextCurrency,
        beneficiaryId: nextBenId,
        sourceOfFunds: nextSource,
        payload: nextPayload,
      });

      const changedMaterially = nextHash !== oldHash;
      req.amount = nextAmount;
      req.currency = nextCurrency;
      req.beneficiaryId = nextBenId;
      req.beneficiaryName = nextBenName;
      req.sourceOfFunds = nextSource;
      req.requestPayload = nextPayload;
      if (patch.reason) req.reason = sanitizePlainText(patch.reason, 300);

      let invalidatedCount = 0;
      const ts = nowIso();
      if (changedMaterially) {
        for (const a of this.state.approvals) {
          if (a.requestId === req.id && !a.invalidated) {
            a.invalidated = true;
            a.invalidatedAt = ts;
            a.invalidationReason = 'تم تعديل البيانات الجوهرية للطلب بعد المراجعة';
            invalidatedCount++;
          }
        }
        req.requestPayloadHash = nextHash;
        req.payloadVersion += 1;
        if (oldStatus !== 'DRAFT') {
          req.status = 'PENDING_REVIEW';
        }

        this.appendAudit({
          requestId: req.id,
          actor,
          action: 'PAYLOAD_MODIFIED_APPROVALS_INVALIDATED',
          oldStatus,
          newStatus: req.status,
          reason: `تعديل البيانات الجوهرية وإلغاء ${invalidatedCount} اعتماد سابق (إصدار ${req.payloadVersion})`,
          payloadHash: nextHash,
          metadata: { previousHash: oldHash, newHash: nextHash, invalidatedCount },
        });

        if (invalidatedCount > 0) {
          this.notify({
            requestId: req.id,
            recipientRole: 'FINANCE_MANAGER',
            eventType: 'APPROVALS_INVALIDATED',
            titleAr: 'إلغاء اعتماد سابق بسبب تعديل الطلب',
            bodyAr: `تم تعديل بيانات الطلب ${req.referenceId} وإعادته إلى المراجعة من جديد.`,
          });
        }
      }
      req.updatedAt = ts;
      return { request: clone(req), invalidatedApprovalsCount: invalidatedCount };
    });
  }

  // ---------------------------------------------------------------------------
  // 5. getPendingRequests() & Listing Helpers
  // ---------------------------------------------------------------------------
  getPendingRequests(filter?: {
    requestType?: ApprovalOperationType;
    needsAdditionalOnly?: boolean;
  }): Array<
    FinancialApprovalRequestRecord & {
      approvedCount: number;
      remainingApprovals: number;
      approvals: FinancialApprovalRecord[];
    }
  > {
    return this.listRequests({ status: 'PENDING_REVIEW', requestType: filter?.requestType }).filter(
      (r) => (filter?.needsAdditionalOnly ? r.approvedCount > 0 && r.remainingApprovals > 0 : true)
    );
  }

  listRequests(filter?: {
    status?: ApprovalRequestStatus | 'NEEDS_ADDITIONAL';
    requestType?: ApprovalOperationType;
    createdBy?: string;
  }): Array<
    FinancialApprovalRequestRecord & {
      approvedCount: number;
      remainingApprovals: number;
      approvals: FinancialApprovalRecord[];
    }
  > {
    return this.state.requests
      .filter((r) => {
        if (filter?.requestType && r.requestType !== filter.requestType) return false;
        if (filter?.createdBy && r.createdBy !== filter.createdBy) return false;
        if (filter?.status === 'NEEDS_ADDITIONAL') {
          const cnt = this.getDistinctApprovedCount(r);
          return r.status === 'PENDING_REVIEW' && cnt > 0 && cnt < r.requiredApprovers;
        }
        if (filter?.status && r.status !== filter.status) return false;
        return true;
      })
      .map((r) => {
        const approvedCount = this.getDistinctApprovedCount(r);
        return {
          ...clone(r),
          approvedCount,
          remainingApprovals: Math.max(0, r.requiredApprovers - approvedCount),
          approvals: clone(this.state.approvals.filter((a) => a.requestId === r.id)),
        };
      });
  }

  getRequestById(requestId: string): {
    request: FinancialApprovalRequestRecord;
    approvals: FinancialApprovalRecord[];
    history: ApprovalAuditLogRecord[];
    approvedCount: number;
    remainingApprovals: number;
  } | null {
    const req = this.state.requests.find((r) => r.id === requestId);
    if (!req) return null;
    const approvedCount = this.getDistinctApprovedCount(req);
    return {
      request: clone(req),
      approvals: clone(this.state.approvals.filter((a) => a.requestId === req.id)),
      history: clone(this.state.auditLogs.filter((l) => l.requestId === req.id)),
      approvedCount,
      remainingApprovals: Math.max(0, req.requiredApprovers - approvedCount),
    };
  }

  // ---------------------------------------------------------------------------
  // 6. requireAdditionalApproval()
  // ---------------------------------------------------------------------------
  requireAdditionalApproval(requestId: string): {
    needsAdditional: boolean;
    approvedCount: number;
    requiredApprovers: number;
    remainingApprovals: number;
  } {
    const req = this.state.requests.find((r) => r.id === requestId);
    if (!req) throw new ApprovalPolicyError('الطلب غير موجود', 404, 'REQUEST_NOT_FOUND');
    const approvedCount = this.getDistinctApprovedCount(req);
    const remainingApprovals = Math.max(0, req.requiredApprovers - approvedCount);
    return {
      needsAdditional: req.status === 'PENDING_REVIEW' && remainingApprovals > 0,
      approvedCount,
      requiredApprovers: req.requiredApprovers,
      remainingApprovals,
    };
  }

  // ---------------------------------------------------------------------------
  // 7. approveRequest() — Atomic with mutex lock, hash check & Maker-Checker
  // ---------------------------------------------------------------------------
  async approveRequest(
    checker: ApprovalActor,
    requestId: string,
    options?: {
      reason?: string;
      expectedPayloadHash?: string;
    }
  ): Promise<{
    request: FinancialApprovalRequestRecord;
    approval: FinancialApprovalRecord;
    approvedCount: number;
    remainingApprovals: number;
    needsAdditionalApproval: boolean;
  }> {
    return this.runAtomic(() => {
      const req = this.state.requests.find((r) => r.id === requestId);
      if (!req) throw new ApprovalPolicyError('طلب الاعتماد غير موجود', 404, 'REQUEST_NOT_FOUND');

      // Validate explicit APPROVE_FINANCIAL_REQUEST permission (self-approval allowed when permitted)
      this.validateCheckerPermission(checker, req, 'APPROVE_FINANCIAL_REQUEST');

      if (req.status !== 'PENDING_REVIEW') {
        throw new ApprovalPolicyError(
          `لا يمكن اعتماد طلب في الحالة الحالية (${req.status})`,
          409,
          'INVALID_REQUEST_STATUS'
        );
      }

      if (options?.expectedPayloadHash && options.expectedPayloadHash !== req.requestPayloadHash) {
        throw new ApprovalPolicyError(
          'تغيرت بيانات الطلب بعد فتح المراجعة. يرجى إعادة التحميل والمراجعة من جديد.',
          409,
          'PAYLOAD_HASH_MISMATCH'
        );
      }

      const activeApprovals = this.getActiveApprovals(req);
      if (activeApprovals.some((a) => a.checkerId === checker.uid && a.decision === 'APPROVED')) {
        throw new ApprovalPolicyError(
          'تم تسجيل موافقتك مسبقاً على هذا الطلب؛ يتطلب إكمال الموافقات المتبقية من معتمد آخر.',
          409,
          'DUPLICATE_CHECKER_APPROVAL'
        );
      }

      const oldStatus = req.status;
      const stage = activeApprovals.length + 1;
      const ts = nowIso();
      const isSelfApproval = req.createdBy === checker.uid;
      const decisionReason = sanitizePlainText(
        options?.reason || (isSelfApproval ? 'اعتماد ذاتي بصلاحية معتمدة' : 'تمت المراجعة والاعتماد'),
        300
      );

      const approval: FinancialApprovalRecord = {
        id: makeId('apr'),
        requestId: req.id,
        checkerId: checker.uid,
        checkerEmail: checker.email,
        checkerRole: checker.role,
        checkerSessionFingerprint: checker.sessionFingerprint,
        decision: 'APPROVED',
        decisionReason,
        approvedAt: ts,
        approvalStage: stage,
        requestPayloadHash: req.requestPayloadHash,
        payloadVersion: req.payloadVersion,
        invalidated: false,
        invalidatedAt: null,
        invalidationReason: null,
      };
      this.state.approvals.push(approval);

      const approvedCount = this.getDistinctApprovedCount(req);
      const remainingApprovals = Math.max(0, req.requiredApprovers - approvedCount);
      const needsAdditionalApproval = remainingApprovals > 0;

      req.status = needsAdditionalApproval ? 'PENDING_REVIEW' : 'APPROVED';
      req.updatedAt = ts;

      this.appendAudit({
        requestId: req.id,
        actor: checker,
        action: needsAdditionalApproval ? 'APPROVAL_STAGE_RECORDED' : 'REQUEST_APPROVED',
        oldStatus,
        newStatus: req.status,
        reason: decisionReason,
        payloadHash: req.requestPayloadHash,
        metadata: {
          stage,
          approvedCount,
          requiredApprovers: req.requiredApprovers,
          payloadVersion: req.payloadVersion,
          selfApproved: isSelfApproval,
        },
      });

      if (needsAdditionalApproval) {
        this.notify({
          requestId: req.id,
          recipientRole: 'SUPER_ADMIN',
          eventType: 'ADDITIONAL_APPROVAL_REQUIRED',
          titleAr: 'يتطلب اعتماداً إضافياً مستقلّاً',
          bodyAr: `الطلب ${req.referenceId} حصل على (${approvedCount}/${req.requiredApprovers}) موافقات وينتظر معتمداً مستقلاً آخر.`,
        });
      } else {
        this.notify({
          requestId: req.id,
          recipientUserId: req.createdBy,
          eventType: 'APPROVED',
          titleAr: 'تم اعتماد طلبك المالي',
          bodyAr: `تم اعتماد الطلب ${req.referenceId} (${req.amount} ${req.currency}) بواسطة ${checker.email}.`,
        });
      }

      return {
        request: clone(req),
        approval: clone(approval),
        approvedCount,
        remainingApprovals,
        needsAdditionalApproval,
      };
    });
  }

  // ---------------------------------------------------------------------------
  // 8. rejectRequest()
  // ---------------------------------------------------------------------------
  async rejectRequest(
    checker: ApprovalActor,
    requestId: string,
    reason: string
  ): Promise<{ request: FinancialApprovalRequestRecord; approval: FinancialApprovalRecord }> {
    return this.runAtomic(() => {
      const req = this.state.requests.find((r) => r.id === requestId);
      if (!req) throw new ApprovalPolicyError('طلب الاعتماد غير موجود', 404, 'REQUEST_NOT_FOUND');

      this.validateCheckerPermission(checker, req, 'REJECT_FINANCIAL_REQUEST');

      if (req.status !== 'PENDING_REVIEW') {
        throw new ApprovalPolicyError(
          `لا يمكن رفض طلب في الحالة الحالية (${req.status})`,
          409,
          'INVALID_REQUEST_STATUS'
        );
      }

      const cleanReason = sanitizePlainText(reason || '', 300);
      if (!cleanReason) {
        throw new ApprovalPolicyError('يرجى إدخال سبب رفض الطلب');
      }

      const oldStatus = req.status;
      const stage = this.getActiveApprovals(req).length + 1;
      const ts = nowIso();
      const approval: FinancialApprovalRecord = {
        id: makeId('apr'),
        requestId: req.id,
        checkerId: checker.uid,
        checkerEmail: checker.email,
        checkerRole: checker.role,
        checkerSessionFingerprint: checker.sessionFingerprint,
        decision: 'REJECTED',
        decisionReason: cleanReason,
        approvedAt: ts,
        approvalStage: stage,
        requestPayloadHash: req.requestPayloadHash,
        payloadVersion: req.payloadVersion,
        invalidated: false,
        invalidatedAt: null,
        invalidationReason: null,
      };
      this.state.approvals.push(approval);

      req.status = 'REJECTED';
      req.updatedAt = ts;

      this.appendAudit({
        requestId: req.id,
        actor: checker,
        action: 'REQUEST_REJECTED',
        oldStatus,
        newStatus: 'REJECTED',
        reason: cleanReason,
        payloadHash: req.requestPayloadHash,
        metadata: { stage, payloadVersion: req.payloadVersion },
      });

      this.notify({
        requestId: req.id,
        recipientUserId: req.createdBy,
        eventType: 'REJECTED',
        titleAr: 'تم رفض طلبك المالي',
        bodyAr: `تم رفض الطلب ${req.referenceId} بواسطة ${checker.email}. السبب: ${cleanReason}`,
      });

      return { request: clone(req), approval: clone(approval) };
    });
  }

  // ---------------------------------------------------------------------------
  // 9. executeApprovedRequest() — Row-locked + Idempotent + Hash verified
  // ---------------------------------------------------------------------------
  async executeApprovedRequest(
    executor: ApprovalActor,
    requestId: string,
    executorFn?: (req: FinancialApprovalRequestRecord) => Promise<Record<string, unknown>> | Record<string, unknown>
  ): Promise<{ request: FinancialApprovalRequestRecord; idempotentReplay: boolean }> {
    if (executor.role === 'AUDITOR' || executor.role === 'CUSTOMER') {
      throw new ApprovalPolicyError('غير مصرح بتنفيذ العمليات المالية', 403, 'EXECUTE_FORBIDDEN');
    }

    return this.runAtomic(async () => {
      const req = this.state.requests.find((r) => r.id === requestId);
      if (!req) throw new ApprovalPolicyError('طلب الاعتماد غير موجود', 404, 'REQUEST_NOT_FOUND');

      if (req.status === 'COMPLETED') {
        // Idempotent replay: NEVER execute twice!
        return { request: clone(req), idempotentReplay: true };
      }
      if (req.status === 'PROCESSING') {
        throw new ApprovalPolicyError(
          'الطلب قيد التنفيذ حالياً ولا يمكن تشغيله مرتين بالتزامن',
          409,
          'EXECUTION_IN_PROGRESS'
        );
      }
      if (req.status !== 'APPROVED') {
        throw new ApprovalPolicyError(
          `لا يمكن تنفيذ طلب غير مكتمل الاعتماد (الحالة: ${req.status})`,
          409,
          'APPROVAL_INCOMPLETE'
        );
      }

      // Double-check live hash integrity & distinct checker count right before execution
      const recomputedHash = computeApprovalPayloadHash({
        requestType: req.requestType,
        amount: req.amount,
        currency: req.currency,
        beneficiaryId: req.beneficiaryId,
        sourceOfFunds: req.sourceOfFunds,
        payload: req.requestPayload,
      });
      if (recomputedHash !== req.requestPayloadHash) {
        req.status = 'PENDING_REVIEW';
        req.updatedAt = nowIso();
        throw new ApprovalPolicyError(
          'تم اكتشاف تغيير في بيانات الطلب بعد المراجعة. أُعيد الطلب للمراجعة المستقلة.',
          409,
          'PAYLOAD_TAMPER_DETECTED'
        );
      }

      const distinctCount = this.getDistinctApprovedCount(req);
      if (distinctCount < req.requiredApprovers) {
        throw new ApprovalPolicyError(
          `لم يكتمل عدد الاعتمادات المستقلة المطلوبة (${distinctCount}/${req.requiredApprovers})`,
          409,
          'APPROVAL_INCOMPLETE'
        );
      }

      const oldStatus = req.status;
      req.status = 'PROCESSING';
      req.updatedAt = nowIso();

      this.appendAudit({
        requestId: req.id,
        actor: executor,
        action: 'EXECUTION_STARTED',
        oldStatus,
        newStatus: 'PROCESSING',
        reason: 'بدء تنفيذ الطلب المعتمد بمفتاح عدم التكرار',
        payloadHash: req.requestPayloadHash,
        metadata: { idempotencyKey: req.idempotencyKey },
      });

      try {
        const result = executorFn
          ? await executorFn(clone(req))
          : { executedBy: executor.email, referenceId: req.referenceId, mode: 'RECORDED_APPROVAL_ONLY' };
        const ts = nowIso();
        req.status = 'COMPLETED';
        req.executionResult = result;
        req.executedAt = ts;
        req.updatedAt = ts;

        this.appendAudit({
          requestId: req.id,
          actor: executor,
          action: 'EXECUTION_COMPLETED',
          oldStatus: 'PROCESSING',
          newStatus: 'COMPLETED',
          reason: 'اكتمل تنفيذ العملية المالية المعتمدة بنجاح',
          payloadHash: req.requestPayloadHash,
          metadata: { result },
        });
        this.notify({
          requestId: req.id,
          recipientUserId: req.createdBy,
          eventType: 'COMPLETED',
          titleAr: 'تم تنفيذ الطلب المعتمد',
          bodyAr: `تم تنفيذ العملية ${req.referenceId} (${req.amount} ${req.currency}) بنجاح.`,
        });
        return { request: clone(req), idempotentReplay: false };
      } catch (err) {
        req.status = 'FAILED';
        req.failureReason = err instanceof Error ? err.message : 'فشل التنفيذ';
        req.updatedAt = nowIso();
        this.appendAudit({
          requestId: req.id,
          actor: executor,
          action: 'EXECUTION_FAILED',
          oldStatus: 'PROCESSING',
          newStatus: 'FAILED',
          reason: req.failureReason,
          payloadHash: req.requestPayloadHash,
        });
        this.notify({
          requestId: req.id,
          recipientUserId: req.createdBy,
          eventType: 'FAILED',
          titleAr: 'فشل تنفيذ الطلب المعتمد',
          bodyAr: `فشل تنفيذ ${req.referenceId}: ${req.failureReason}`,
        });
        throw err;
      }
    });
  }

  // ---------------------------------------------------------------------------
  // 10. cancelApprovalRequest()
  // ---------------------------------------------------------------------------
  async cancelApprovalRequest(
    actor: ApprovalActor,
    requestId: string,
    reason?: string
  ): Promise<FinancialApprovalRequestRecord> {
    if (actor.role === 'AUDITOR' || actor.role === 'CUSTOMER') {
      throw new ApprovalPolicyError('غير مصرح بإلغاء الطلبات', 403, 'CANCEL_FORBIDDEN');
    }
    return this.runAtomic(() => {
      const req = this.state.requests.find((r) => r.id === requestId);
      if (!req) throw new ApprovalPolicyError('الطلب غير موجود', 404, 'REQUEST_NOT_FOUND');
      if (['COMPLETED', 'PROCESSING', 'CANCELLED'].includes(req.status)) {
        throw new ApprovalPolicyError(`لا يمكن إلغاء طلب في الحالة ${req.status}`);
      }
      if (req.createdBy !== actor.uid && actor.role !== 'SUPER_ADMIN') {
        throw new ApprovalPolicyError('فقط منشئ الطلب أو المدير العام يمكنه إلغاؤه', 403, 'NOT_OWNER');
      }
      const oldStatus = req.status;
      req.status = 'CANCELLED';
      req.updatedAt = nowIso();
      const cleanReason = sanitizePlainText(reason || 'إلغاء الطلب من قِبل المنشئ', 300);

      this.appendAudit({
        requestId: req.id,
        actor,
        action: 'REQUEST_CANCELLED',
        oldStatus,
        newStatus: 'CANCELLED',
        reason: cleanReason,
        payloadHash: req.requestPayloadHash,
      });
      this.notify({
        requestId: req.id,
        recipientUserId: req.createdBy,
        eventType: 'CANCELLED',
        titleAr: 'تم إلغاء طلب الاعتماد',
        bodyAr: `تم إلغاء الطلب ${req.referenceId}. السبب: ${cleanReason}`,
      });
      return clone(req);
    });
  }

  // ---------------------------------------------------------------------------
  // 11. getApprovalHistory() & Notifications & Dashboard Overview
  // ---------------------------------------------------------------------------
  getApprovalHistory(requestId?: string, limit = 250): ApprovalAuditLogRecord[] {
    const filtered = requestId
      ? this.state.auditLogs.filter((l) => l.requestId === requestId)
      : this.state.auditLogs;
    return clone(filtered.slice(0, Math.min(500, Math.max(1, limit))));
  }

  listNotifications(actor: ApprovalActor, limit = 100): ApprovalNotificationRecord[] {
    return clone(
      this.state.notifications
        .filter(
          (n) =>
            n.recipientUserId === actor.uid ||
            (n.recipientRole !== null && n.recipientRole === actor.role) ||
            actor.role === 'SUPER_ADMIN'
        )
        .slice(0, Math.min(200, Math.max(1, limit)))
    );
  }

  async markNotificationRead(actor: ApprovalActor, notifId: string): Promise<boolean> {
    return this.runAtomic(() => {
      const n = this.state.notifications.find((x) => x.id === notifId);
      if (!n) return false;
      if (
        n.recipientUserId !== actor.uid &&
        n.recipientRole !== actor.role &&
        actor.role !== 'SUPER_ADMIN'
      ) {
        return false;
      }
      n.isRead = true;
      return true;
    });
  }

  getOverview(actor: ApprovalActor) {
    const all = this.listRequests();
    const pending = all.filter((r) => r.status === 'PENDING_REVIEW');
    const needsAdditional = pending.filter((r) => r.approvedCount > 0 && r.remainingApprovals > 0);
    const approved = all.filter((r) => r.status === 'APPROVED');
    const rejected = all.filter((r) => r.status === 'REJECTED');
    const completed = all.filter((r) => r.status === 'COMPLETED');
    const notifications = this.listNotifications(actor, 60);
    return {
      stats: {
        total: all.length,
        pendingReview: pending.length,
        needsAdditionalApproval: needsAdditional.length,
        approved: approved.length,
        rejected: rejected.length,
        completed: completed.length,
        unreadNotifications: notifications.filter((n) => !n.isRead).length,
      },
      actorCapabilities: {
        uid: actor.uid,
        email: actor.email,
        role: actor.role,
        permissions: Array.from(getActorApprovalPermissions(actor)),
        canCreate: hasApprovalPermission(actor, 'CREATE_FINANCIAL_REQUEST'),
        canApprove: hasApprovalPermission(actor, 'APPROVE_FINANCIAL_REQUEST'),
        canReject: hasApprovalPermission(actor, 'REJECT_FINANCIAL_REQUEST'),
        canViewHistory: hasApprovalPermission(actor, 'VIEW_APPROVAL_HISTORY'),
        canManagePolicies: actor.role === 'SUPER_ADMIN',
        isReadOnly: actor.role === 'AUDITOR',
      },
      requests: all,
      policies: this.listPolicies(),
      notifications,
      auditLogs: this.getApprovalHistory(undefined, 150),
    };
  }
}

export const defaultFinancialApprovalService = new FinancialApprovalService();
