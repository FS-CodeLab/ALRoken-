import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import * as XLSX from 'xlsx';

export type V2Currency = 'ILS' | 'USD' | 'JOD' | 'EGP';
export const SUPPORTED_V2_CURRENCIES: V2Currency[] = ['ILS', 'USD', 'JOD', 'EGP'];

export type RestrictionType = 'FULL' | 'TRANSFERS' | 'WITHDRAWAL' | 'PURCHASE' | 'DEPOSIT' | 'TEMPORARY';
export type DeletionMode = 'SOFT_DISABLE' | 'PII_ERASURE';
export type CardStatus = 'REQUESTED' | 'ACTIVE' | 'FROZEN' | 'CANCELLED';
export type BeneficiaryStatus =
  | 'REGISTERED'
  | 'UNDER_REVIEW'
  | 'ELIGIBLE'
  | 'APPROVED'
  | 'DISBURSING'
  | 'DISBURSED'
  | 'REJECTED'
  | 'CANCELLED';

export type FeeOpType =
  | 'INTERNAL_TRANSFER'
  | 'EXTERNAL_TRANSFER'
  | 'DEPOSIT'
  | 'WITHDRAWAL'
  | 'SERVICE_PURCHASE'
  | 'MERCHANT_PAYMENT'
  | 'PAYMENT_GATEWAY'
  | 'CARD_TOPUP'
  | 'CARD_PURCHASE';

export interface NabdCitizen {
  id: string;
  userId?: string;
  customerCode: string;
  walletNumber: string;
  fullNameQuad: string;
  nationalIdRaw: string;
  nationalIdNormalized: string;
  phoneRaw: string;
  phoneE164: string;
  email?: string;
  dateOfBirth?: string;
  address?: string;
  governorate?: string;
  avatarUrl?: string;
  status: 'ACTIVE' | 'FROZEN' | 'TEMPORARILY_PAUSED' | 'DISABLED' | 'ANONYMIZED';
  hasActiveAid: boolean;
  internalAdminNotes?: string;
  piiAnonymizedAt?: string;
  registeredAt: string;
  updatedAt: string;
  // Multi-currency balances (minor units: agorot / cents / fils / piasters)
  balancesMinor: Record<V2Currency, number>;
  reservedMinor: Record<V2Currency, number>;
  hasOpenDispute?: boolean;
  pendingObligationsMinor?: number;
}

export interface NabdCitizenProfileEdit {
  id: string;
  citizenId: string;
  actorUid: string;
  actorRole: string;
  changedFields: Record<string, { before: unknown; after: unknown }>;
  reason: string;
  createdAt: string;
}

export interface NabdRestriction {
  id: string;
  citizenId: string;
  restrictionType: RestrictionType;
  active: boolean;
  reasonInternal: string;
  citizenSafeMessage: string;
  expiresAt?: string;
  appliedByUid: string;
  appliedByRole: string;
  liftedByUid?: string;
  liftedReason?: string;
  liftedAt?: string;
  createdAt: string;
}

export interface NabdDeletionRecord {
  id: string;
  citizenId: string;
  deletionMode: DeletionMode;
  status: 'BLOCKED' | 'EXECUTED';
  requestedByUid: string;
  approvedByUid: string;
  reauthVerified: boolean;
  reason: string;
  blockerScanReport: BlockerScanReport;
  backupSnapshotRef: string;
  deletedFields: string[];
  retainedFields: string[];
  retentionReason: string;
  executedAt: string;
}

export interface BlockerScanReport {
  citizenId: string;
  canDelete: boolean;
  blockers: Array<{ code: string; labelAr: string; detail: string }>;
  summary: {
    fullNameQuad: string;
    nationalIdMasked: string;
    phoneMasked: string;
    walletNumber: string;
    balancesMinor: Record<V2Currency, number>;
    txCount: number;
    pendingTxCount: number;
    activeWithdrawalsCount: number;
    openDispute: boolean;
    obligationsMinor: number;
  };
}

export interface NabdLedgerTx {
  id: string;
  referenceNo: string;
  citizenId: string;
  userId?: string;
  walletNumber: string;
  currency: V2Currency;
  direction: 'CREDIT' | 'DEBIT';
  opType: FeeOpType | 'AID_DISBURSEMENT' | 'REFUND' | 'OPENING_BALANCE';
  amountMinor: number;
  feeMinor: number;
  netMinor: number;
  balanceAfterMinor: number;
  status: 'COMPLETED' | 'PENDING' | 'FAILED' | 'CANCELLED';
  descriptionAr: string;
  counterpartyWallet?: string;
  linkedTxId?: string;
  createdAt: string;
}

export interface NabdVirtualCard {
  id: string;
  citizenId: string;
  userId: string;
  currency: V2Currency;
  cardHolderName: string;
  cardNumberEnc: string;
  maskedPan: string;
  last4: string;
  expiryMmYy: string;
  cvvEnc: string;
  balanceMinor: number;
  dailyLimitMinor: number;
  status: CardStatus;
  issuedByUid?: string;
  issuedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface NabdFeeRule {
  id: string;
  ruleCode: string;
  opType: FeeOpType;
  currency: V2Currency;
  serviceId?: string;
  categorySlug?: string;
  merchantId?: string;
  percentBps: number; // 100 = 1%
  fixedMinor: number;
  minMinor: number;
  maxMinor?: number;
  active: boolean;
  effectiveFrom: string;
  effectiveTo?: string;
  noteAr?: string;
  updatedAt: string;
}

export interface NabdAidProgram {
  id: string;
  programCode: string;
  nameAr: string;
  aidType: string;
  currency: V2Currency;
  defaultAmountMinor: number;
  budgetTotalMinor: number;
  budgetDisbursedMinor: number;
  fundingSource: string;
  active: boolean;
  createdByUid: string;
  createdAt: string;
}

export interface NabdBeneficiary {
  id: string;
  programId?: string;
  citizenId?: string;
  fullNameQuad: string;
  nationalIdRaw: string;
  nationalIdNormalized: string;
  phoneRaw: string;
  phoneE164: string;
  governorate?: string;
  address?: string;
  familySize: number;
  aidType: string;
  approvedAmountMinor: number;
  currency: V2Currency;
  programName?: string;
  referenceNo?: string;
  notes?: string;
  status: BeneficiaryStatus;
  importBatchId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface NabdAidDisbursement {
  id: string;
  programId: string;
  beneficiaryId: string;
  citizenId: string;
  amountMinor: number;
  currency: V2Currency;
  ledgerReference: string;
  disbursedByUid: string;
  disbursedAt: string;
}

export interface NabdStatementRow {
  date: string;
  referenceNo: string;
  descriptionAr: string;
  creditMinor: number;
  debitMinor: number;
  balanceMinor: number;
  status: string;
  opType: string;
}

export interface NabdStatement {
  id: string;
  statementNumber: string;
  verificationCode: string;
  citizenId: string;
  userId?: string;
  fullNameQuad: string;
  walletNumber: string;
  phoneMasked: string;
  currency: V2Currency;
  dateFrom: string;
  dateTo: string;
  openingMinor: number;
  totalCreditMinor: number;
  totalDebitMinor: number;
  closingMinor: number;
  txCount: number;
  mode: 'SUMMARY' | 'DETAILED';
  includeStamp: boolean;
  includeSignature: boolean;
  rows: NabdStatementRow[];
  issuedByUid: string;
  issuedAt: string;
}

export interface NabdDocument {
  id: string;
  citizenId?: string;
  docType:
    | 'ACCOUNT_STATEMENT'
    | 'DEPOSIT_RECEIPT'
    | 'WITHDRAWAL_RECEIPT'
    | 'TRANSFER_RECEIPT'
    | 'AID_RECEIPT'
    | 'KYC_DOCUMENT'
    | 'ADMIN_DOCUMENT';
  titleAr: string;
  referenceNo?: string;
  fileMime: string;
  storagePath: string;
  uploadedByUid: string;
  visibleToCitizen: boolean;
  createdAt: string;
}

export interface NabdBrandingSettings {
  companyNameAr: string;
  companyNameEn: string;
  logoUrl: string;
  officialStampPngDataUrl: string | null;
  officialSignatureLabelAr: string;
  primaryColor: string;
  secondaryColor: string;
  supportPhone: string;
  updatedByUid?: string;
  updatedAt: string;
}

export interface NabdV2Notification {
  id: string;
  userId: string;
  citizenId?: string;
  titleAr: string;
  bodyAr: string;
  kind: 'TRANSFER' | 'FREEZE' | 'AID' | 'CARD' | 'STATEMENT' | 'INFO';
  isRead: boolean;
  createdAt: string;
}

export interface NabdV2AuditLog {
  id: string;
  actorUid: string;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string;
  detail: string;
  createdAt: string;
}

export interface ExcelImportRowResult {
  rowNumber: number;
  fullNameQuad: string;
  nationalIdNormalized: string;
  phoneE164: string;
  aidType: string;
  currency: V2Currency;
  approvedAmountMinor: number;
  governorate?: string;
  address?: string;
  familySize: number;
  programName?: string;
  referenceNo?: string;
  notes?: string;
  verdict: 'VALID' | 'DUPLICATE_IN_FILE' | 'DUPLICATE_DB' | 'NEEDS_REVIEW' | 'REJECTED';
  reasonAr: string;
}

export interface ExcelImportReport {
  batchId: string;
  totalRows: number;
  validCount: number;
  duplicateInFileCount: number;
  duplicateDbCount: number;
  needsReviewCount: number;
  rejectedCount: number;
  committedCount: number;
  rows: ExcelImportRowResult[];
}

interface PersistedV2State {
  citizens: NabdCitizen[];
  profileEdits: NabdCitizenProfileEdit[];
  restrictions: NabdRestriction[];
  deletions: NabdDeletionRecord[];
  ledgerTxs: NabdLedgerTx[];
  virtualCards: NabdVirtualCard[];
  feeRules: NabdFeeRule[];
  aidPrograms: NabdAidProgram[];
  beneficiaries: NabdBeneficiary[];
  aidDisbursements: NabdAidDisbursement[];
  statements: NabdStatement[];
  documents: NabdDocument[];
  notifications: NabdV2Notification[];
  auditLogs: NabdV2AuditLog[];
  branding: NabdBrandingSettings;
  backupSnapshots: Array<{ ref: string; citizenId: string; createdAt: string; payloadEnc: string }>;
}

const DEFAULT_LOGO_PUBLIC_PATH = '/assets/aistudio/57057648-4e48-483b-a9a9-7118a9d07e13_031836c8.png';
const DEFAULT_STATE_PATH = '/tmp/nabd_cash_v2_state.enc';

// Convert Arabic-Indic / Eastern Arabic digits to ASCII digits
export function toAsciiDigits(raw: string): string {
  return String(raw || '')
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

export function normalizeNationalId(raw: string): string {
  const clean = toAsciiDigits(raw).replace(/[^0-9A-Za-z]/g, '').trim();
  if (clean.length < 6 || clean.length > 20) {
    throw new Error('رقم الهوية غير صالح (يجب أن يكون بين 6 و 20 خانة).');
  }
  return clean;
}

export function normalizePhoneE164V2(raw: string, defaultCountry = '+970'): string {
  const trimmed = toAsciiDigits(raw).replace(/[\s\-().]/g, '').trim();
  if (!trimmed) throw new Error('رقم الجوال مطلوب.');
  if (trimmed.startsWith('+')) {
    if (!/^\+\d{8,15}$/.test(trimmed)) throw new Error('صيغة رقم الجوال الدولي غير صالحة.');
    return trimmed;
  }
  if (trimmed.startsWith('00')) {
    const num = `+${trimmed.slice(2)}`;
    if (!/^\+\d{8,15}$/.test(num)) throw new Error('صيغة رقم الجوال الدولي غير صالحة.');
    return num;
  }
  if (/^05\d{8}$/.test(trimmed)) {
    return `${defaultCountry}${trimmed.slice(1)}`;
  }
  if (/^5\d{8}$/.test(trimmed)) {
    return `${defaultCountry}${trimmed}`;
  }
  if (/^(970|972|962|20)\d{8,10}$/.test(trimmed)) {
    return `+${trimmed}`;
  }
  throw new Error('تعذر توحيد رقم الجوال. يرجى إدخال رقم محلي (059XXXXXXX) أو دولي (+970...).');
}

export function maskNationalId(id: string): string {
  if (!id || id.length <= 4) return '••••';
  return `${'•'.repeat(Math.max(4, id.length - 4))}${id.slice(-4)}`;
}

export function maskPhoneV2(phone: string): string {
  if (!phone || phone.length < 6) return '••••';
  return `${phone.slice(0, 4)}••••${phone.slice(-3)}`;
}

export function luhnCheckDigit(partial15: string): string {
  let sum = 0;
  let alt = true;
  for (let i = partial15.length - 1; i >= 0; i--) {
    let n = parseInt(partial15[i], 10);
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return String((10 - (sum % 10)) % 10);
}

export function minorMultiplier(currency: V2Currency): number {
  return currency === 'JOD' ? 1000 : 100;
}

export function formatMinorV2(minor: number, currency: V2Currency): string {
  const decimals = currency === 'JOD' ? 3 : 2;
  const div = currency === 'JOD' ? 1000 : 100;
  return `${(minor / div).toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })} ${currency}`;
}

export function getCurrencyDecimals(currency: V2Currency): number {
  return currency === 'JOD' ? 3 : 2;
}

function getEncryptionKey(seed?: string): Buffer {
  const raw = seed || process.env.RUKN_HMAC_SECRET || process.env.VAULT_MASTER_KEY || 'nabd-cash-v2-default-dev-key';
  return crypto.createHash('sha256').update(raw).digest();
}

function encryptSecret(plain: string, key: Buffer): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('hex')}`;
}

function decryptSecret(payload: string, key: Buffer): string {
  const [ivHex, tagHex, dataHex] = payload.split(':');
  if (!ivHex || !tagHex || !dataHex) return '';
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  return Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]).toString('utf8');
}

function defaultZeroBalances(): Record<V2Currency, number> {
  return { ILS: 0, USD: 0, JOD: 0, EGP: 0 };
}

function seedFeeRules(): NabdFeeRule[] {
  const now = new Date().toISOString();
  return [
    ...SUPPORTED_V2_CURRENCIES.map((cur) => ({
      id: `fee_internal_${cur.toLowerCase()}`,
      ruleCode: `INTERNAL_${cur}_FREE`,
      opType: 'INTERNAL_TRANSFER' as FeeOpType,
      currency: cur,
      percentBps: 0,
      fixedMinor: 0,
      minMinor: 0,
      active: true,
      effectiveFrom: now,
      noteAr: 'التحويل الداخلي بين محافظ نبض كاش مجاني دائماً (0.00)',
      updatedAt: now,
    })),
    {
      id: 'fee_withdraw_ils',
      ruleCode: 'WITHDRAW_ILS_DEFAULT',
      opType: 'WITHDRAWAL',
      currency: 'ILS',
      percentBps: 100, // 1%
      fixedMinor: 200, // 2.00 ILS
      minMinor: 200,
      maxMinor: 2500,
      active: true,
      effectiveFrom: now,
      noteAr: 'عمولة السحب الافتراضية بالشيكل',
      updatedAt: now,
    },
    {
      id: 'fee_withdraw_usd',
      ruleCode: 'WITHDRAW_USD_DEFAULT',
      opType: 'WITHDRAWAL',
      currency: 'USD',
      percentBps: 100,
      fixedMinor: 100,
      minMinor: 100,
      maxMinor: 1500,
      active: true,
      effectiveFrom: now,
      noteAr: 'عمولة السحب الافتراضية بالدولار',
      updatedAt: now,
    },
    {
      id: 'fee_service_usd',
      ruleCode: 'SERVICE_USD_DEFAULT',
      opType: 'SERVICE_PURCHASE',
      currency: 'USD',
      percentBps: 0,
      fixedMinor: 0,
      minMinor: 0,
      active: true,
      effectiveFrom: now,
      noteAr: 'شراء الخدمات الرقمية بدون رسوم إضافية',
      updatedAt: now,
    },
    {
      id: 'fee_card_topup_default',
      ruleCode: 'CARD_TOPUP_FREE',
      opType: 'CARD_TOPUP',
      currency: 'USD',
      percentBps: 0,
      fixedMinor: 0,
      minMinor: 0,
      active: true,
      effectiveFrom: now,
      noteAr: 'شحن بطاقات نبض كاش الافتراضية من المحفظة مجاني',
      updatedAt: now,
    },
  ];
}

function emptyState(): PersistedV2State {
  return {
    citizens: [],
    profileEdits: [],
    restrictions: [],
    deletions: [],
    ledgerTxs: [],
    virtualCards: [],
    feeRules: seedFeeRules(),
    aidPrograms: [],
    beneficiaries: [],
    aidDisbursements: [],
    statements: [],
    documents: [],
    notifications: [],
    auditLogs: [],
    branding: {
      companyNameAr: 'نبض كاش',
      companyNameEn: 'NABD CASH',
      logoUrl: DEFAULT_LOGO_PUBLIC_PATH,
      officialStampPngDataUrl: null,
      officialSignatureLabelAr: 'الإدارة المالية المعتمدة – نبض كاش',
      primaryColor: '#6D28D9',
      secondaryColor: '#0EA5E9',
      supportPhone: '0594344675',
      updatedAt: new Date().toISOString(),
    },
    backupSnapshots: [],
  };
}

type SseListener = (notif: NabdV2Notification) => void;

export const BENEFICIARY_EXCEL_HEADERS_AR = [
  'الاسم الرباعي الكامل',
  'رقم الهوية',
  'رقم الجوال',
  'المحافظة',
  'العنوان / المنطقة',
  'عدد أفراد الأسرة',
  'نوع المساعدة',
  'المبلغ المعتمد',
  'العملة',
  'اسم المشروع أو الدفعة',
  'الحالة الأولية',
  'ملاحظات',
  'المرجع الخارجي',
];

export class NabdV2Engine {
  private state: PersistedV2State;
  private readonly persistPath: string;
  private readonly encKey: Buffer;
  private readonly sseListeners = new Map<string, Set<SseListener>>();

  constructor(persistPath: string = DEFAULT_STATE_PATH, encSeed?: string) {
    this.persistPath = persistPath;
    this.encKey = getEncryptionKey(encSeed);
    this.state = emptyState();
    this.loadFromDisk();
  }

  private loadFromDisk(): void {
    if (this.persistPath === ':memory:') return;
    try {
      if (!fs.existsSync(this.persistPath)) return;
      const raw = fs.readFileSync(this.persistPath, 'utf8').trim();
      if (!raw) return;
      const decrypted = decryptSecret(raw, this.encKey);
      if (!decrypted) return;
      const parsed = JSON.parse(decrypted) as Partial<PersistedV2State>;
      this.state = {
        ...emptyState(),
        ...parsed,
        feeRules: parsed.feeRules && parsed.feeRules.length > 0 ? parsed.feeRules : seedFeeRules(),
        branding: parsed.branding ? { ...emptyState().branding, ...parsed.branding } : emptyState().branding,
      };
    } catch {
      // Keep clean empty state if encryption key rotated or stale file
    }
  }

  private saveToDisk(): void {
    if (this.persistPath === ':memory:') return;
    try {
      const payload = encryptSecret(JSON.stringify(this.state), this.encKey);
      fs.writeFileSync(this.persistPath, payload, { mode: 0o600 });
    } catch {
      // Keep in-memory state active even on restricted FS
    }
  }

  private logAudit(actorUid: string, actorRole: string, action: string, entityType: string, entityId: string, detail: string): void {
    this.state.auditLogs.unshift({
      id: `aud_${crypto.randomUUID().slice(0, 12)}`,
      actorUid,
      actorRole,
      action,
      entityType,
      entityId,
      detail,
      createdAt: new Date().toISOString(),
    });
    if (this.state.auditLogs.length > 2000) this.state.auditLogs.length = 2000;
  }

  public pushNotification(params: {
    userId: string;
    citizenId?: string;
    titleAr: string;
    bodyAr: string;
    kind: NabdV2Notification['kind'];
  }): NabdV2Notification {
    const notif: NabdV2Notification = {
      id: `ntf_${crypto.randomUUID().slice(0, 12)}`,
      userId: params.userId,
      citizenId: params.citizenId,
      titleAr: params.titleAr,
      bodyAr: params.bodyAr,
      kind: params.kind,
      isRead: false,
      createdAt: new Date().toISOString(),
    };
    this.state.notifications.unshift(notif);
    if (this.state.notifications.length > 2000) this.state.notifications.length = 2000;
    this.saveToDisk();

    const listeners = this.sseListeners.get(params.userId);
    if (listeners) {
      for (const cb of listeners) {
        try {
          cb(notif);
        } catch {
          // Ignore broken client stream
        }
      }
    }
    return notif;
  }

  public subscribeNotifications(userId: string, listener: SseListener): () => void {
    let set = this.sseListeners.get(userId);
    if (!set) {
      set = new Set();
      this.sseListeners.set(userId, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
      if (set && set.size === 0) this.sseListeners.delete(userId);
    };
  }

  public getNotifications(userId: string): NabdV2Notification[] {
    return this.state.notifications.filter((n) => n.userId === userId).slice(0, 100);
  }

  public markNotificationRead(userId: string, notifId: string): boolean {
    const found = this.state.notifications.find((n) => n.id === notifId && n.userId === userId);
    if (!found) return false;
    found.isRead = true;
    this.saveToDisk();
    return true;
  }

  // ---------------------------------------------------------------------------
  // A. Citizens CRUD, Uniqueness & 360° Profile
  // ---------------------------------------------------------------------------
  private makeWalletNumber(): string {
    const num = crypto.randomInt(10000000, 99999999);
    return `NC-${num}`;
  }

  private makeCustomerCode(): string {
    return `CUS-${crypto.randomInt(100000, 999999)}`;
  }

  public ensureCitizenForAuthUser(params: {
    userId: string;
    email?: string;
    displayName?: string;
  }): NabdCitizen {
    const existing = this.state.citizens.find((c) => c.userId === params.userId);
    if (existing) return existing;
    const randDigits = String(crypto.randomInt(10000000, 99999999));
    const citizen: NabdCitizen = {
      id: `ctz_${crypto.randomUUID().slice(0, 12)}`,
      userId: params.userId,
      customerCode: this.makeCustomerCode(),
      walletNumber: this.makeWalletNumber(),
      fullNameQuad: params.displayName?.trim() || params.email?.split('@')[0] || 'مستخدم نبض كاش',
      nationalIdRaw: `UNSET${randDigits}`,
      nationalIdNormalized: `UNSET${randDigits}`,
      phoneRaw: `+97059${randDigits.slice(0, 7)}`,
      phoneE164: `+97059${randDigits.slice(0, 7)}`,
      email: params.email,
      status: 'ACTIVE',
      hasActiveAid: false,
      registeredAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      balancesMinor: defaultZeroBalances(),
      reservedMinor: defaultZeroBalances(),
    };
    this.state.citizens.unshift(citizen);
    this.saveToDisk();
    return citizen;
  }

  public createCitizen(params: {
    userId?: string;
    fullNameQuad: string;
    nationalId: string;
    phone: string;
    email?: string;
    dateOfBirth?: string;
    address?: string;
    governorate?: string;
    internalAdminNotes?: string;
    actorUid: string;
    actorRole: string;
  }): NabdCitizen {
    const fullNameQuad = String(params.fullNameQuad || '').trim();
    if (fullNameQuad.length < 4) {
      throw new Error('يرجى إدخال الاسم الرباعي الكامل للمواطن.');
    }
    const nationalIdNormalized = normalizeNationalId(params.nationalId);
    const phoneE164 = normalizePhoneE164V2(params.phone);

    if (this.state.citizens.some((c) => c.nationalIdNormalized === nationalIdNormalized)) {
      throw new Error(`رقم الهوية (${nationalIdNormalized}) مسجل مسبقاً لمواطن آخر في نبض كاش.`);
    }
    if (this.state.citizens.some((c) => c.phoneE164 === phoneE164)) {
      throw new Error(`رقم الجوال (${phoneE164}) مسجل مسبقاً لمواطن آخر في نبض كاش.`);
    }

    const now = new Date().toISOString();
    const citizen: NabdCitizen = {
      id: `ctz_${crypto.randomUUID().slice(0, 12)}`,
      userId: params.userId,
      customerCode: this.makeCustomerCode(),
      walletNumber: this.makeWalletNumber(),
      fullNameQuad,
      nationalIdRaw: String(params.nationalId).trim(),
      nationalIdNormalized,
      phoneRaw: String(params.phone).trim(),
      phoneE164,
      email: params.email?.trim() || undefined,
      dateOfBirth: params.dateOfBirth?.trim() || undefined,
      address: params.address?.trim() || undefined,
      governorate: params.governorate?.trim() || undefined,
      status: 'ACTIVE',
      hasActiveAid: false,
      internalAdminNotes: params.internalAdminNotes?.trim() || undefined,
      registeredAt: now,
      updatedAt: now,
      balancesMinor: defaultZeroBalances(),
      reservedMinor: defaultZeroBalances(),
    };
    this.state.citizens.unshift(citizen);
    this.logAudit(params.actorUid, params.actorRole, 'CITIZEN_CREATED', 'CITIZEN', citizen.id, `إنشاء ملف المواطن ${citizen.fullNameQuad} (${citizen.walletNumber})`);
    this.saveToDisk();
    return citizen;
  }

  public updateCitizen(params: {
    citizenId: string;
    patch: Partial<Pick<NabdCitizen, 'fullNameQuad' | 'email' | 'dateOfBirth' | 'address' | 'governorate' | 'internalAdminNotes' | 'avatarUrl'>> & {
      nationalId?: string;
      phone?: string;
    };
    reason: string;
    actorUid: string;
    actorRole: string;
  }): NabdCitizen {
    const citizen = this.state.citizens.find((c) => c.id === params.citizenId);
    if (!citizen) throw new Error('ملف المواطن غير موجود.');
    if (citizen.status === 'ANONYMIZED') throw new Error('لا يمكن تعديل حساب تم محو بياناته الشخصية نهائياً.');

    const changed: Record<string, { before: unknown; after: unknown }> = {};

    if (params.patch.nationalId !== undefined) {
      const nid = normalizeNationalId(params.patch.nationalId);
      if (this.state.citizens.some((c) => c.id !== citizen.id && c.nationalIdNormalized === nid)) {
        throw new Error(`رقم الهوية (${nid}) مستخدم لمواطن آخر.`);
      }
      if (nid !== citizen.nationalIdNormalized) {
        changed.nationalIdNormalized = { before: citizen.nationalIdNormalized, after: nid };
        citizen.nationalIdRaw = params.patch.nationalId.trim();
        citizen.nationalIdNormalized = nid;
      }
    }

    if (params.patch.phone !== undefined) {
      const ph = normalizePhoneE164V2(params.patch.phone);
      if (this.state.citizens.some((c) => c.id !== citizen.id && c.phoneE164 === ph)) {
        throw new Error(`رقم الجوال (${ph}) مستخدم لمواطن آخر.`);
      }
      if (ph !== citizen.phoneE164) {
        changed.phoneE164 = { before: citizen.phoneE164, after: ph };
        citizen.phoneRaw = params.patch.phone.trim();
        citizen.phoneE164 = ph;
      }
    }

    const keys: Array<keyof typeof params.patch> = [
      'fullNameQuad',
      'email',
      'dateOfBirth',
      'address',
      'governorate',
      'internalAdminNotes',
      'avatarUrl',
    ];
    for (const k of keys) {
      const val = params.patch[k];
      if (val !== undefined && val !== (citizen as unknown as Record<string, unknown>)[k]) {
        changed[k] = { before: (citizen as unknown as Record<string, unknown>)[k], after: val };
        (citizen as unknown as Record<string, unknown>)[k] = typeof val === 'string' ? val.trim() : val;
      }
    }

    citizen.updatedAt = new Date().toISOString();
    this.state.profileEdits.unshift({
      id: `edt_${crypto.randomUUID().slice(0, 12)}`,
      citizenId: citizen.id,
      actorUid: params.actorUid,
      actorRole: params.actorRole,
      changedFields: changed,
      reason: params.reason || 'تحديث إداري لبيانات المواطن',
      createdAt: citizen.updatedAt,
    });
    this.logAudit(params.actorUid, params.actorRole, 'CITIZEN_UPDATED', 'CITIZEN', citizen.id, `تعديل بيانات ${citizen.walletNumber}: ${Object.keys(changed).join(', ')}`);
    this.saveToDisk();
    return citizen;
  }

  public searchCitizens(filters: {
    query?: string;
    status?: string;
    hasAid?: string;
    frozenOnly?: boolean;
    minBalanceMinor?: number;
    dateFrom?: string;
    dateTo?: string;
  }): NabdCitizen[] {
    const q = (filters.query || '').trim().toLowerCase();
    const qDigits = toAsciiDigits(q).replace(/\D/g, '');
    return this.state.citizens.filter((c) => {
      if (filters.status && filters.status !== 'ALL' && c.status !== filters.status) return false;
      if (filters.frozenOnly && c.status !== 'FROZEN' && c.status !== 'TEMPORARILY_PAUSED') return false;
      if (filters.hasAid === 'true' && !c.hasActiveAid) return false;
      if (filters.hasAid === 'false' && c.hasActiveAid) return false;
      if (filters.dateFrom && c.registeredAt < filters.dateFrom) return false;
      if (filters.dateTo && c.registeredAt > `${filters.dateTo}T23:59:59.999Z`) return false;
      if (typeof filters.minBalanceMinor === 'number') {
        const total = Object.values(c.balancesMinor).reduce((a, b) => a + b, 0);
        if (total < filters.minBalanceMinor) return false;
      }
      if (!q) return true;
      if (
        c.fullNameQuad.toLowerCase().includes(q) ||
        c.walletNumber.toLowerCase().includes(q) ||
        c.customerCode.toLowerCase().includes(q) ||
        c.nationalIdNormalized.toLowerCase().includes(q) ||
        c.phoneE164.toLowerCase().includes(q) ||
        (c.email || '').toLowerCase().includes(q)
      ) {
        return true;
      }
      if (qDigits && (c.nationalIdNormalized.includes(qDigits) || c.phoneE164.includes(qDigits))) {
        return true;
      }
      // Match transaction reference
      return this.state.ledgerTxs.some(
        (tx) => tx.citizenId === c.id && tx.referenceNo.toLowerCase().includes(q)
      );
    });
  }

  public getCitizenById(citizenId: string): NabdCitizen | undefined {
    return this.state.citizens.find((c) => c.id === citizenId);
  }

  public getCitizenByUserId(userId: string): NabdCitizen | undefined {
    return this.state.citizens.find((c) => c.userId === userId);
  }

  public getCitizen360Profile(citizenId: string) {
    const citizen = this.getCitizenById(citizenId);
    if (!citizen) throw new Error('ملف المواطن غير موجود.');
    const txs = this.state.ledgerTxs.filter((t) => t.citizenId === citizenId);
    const restrictions = this.state.restrictions.filter((r) => r.citizenId === citizenId);
    const edits = this.state.profileEdits.filter((e) => e.citizenId === citizenId);
    const cards = this.state.virtualCards
      .filter((k) => k.citizenId === citizenId)
      .map((k) => this.serializeCard(k, false));
    const statements = this.state.statements.filter((s) => s.citizenId === citizenId);
    const docs = this.state.documents.filter((d) => d.citizenId === citizenId);
    const deletions = this.state.deletions.filter((d) => d.citizenId === citizenId);
    const aidReceived = this.state.aidDisbursements.filter((a) => a.citizenId === citizenId);
    const notifications = this.state.notifications.filter(
      (n) => n.citizenId === citizenId || (citizen.userId && n.userId === citizen.userId)
    );

    const aggregates: Record<V2Currency, {
      totalDepositsMinor: number;
      totalWithdrawalsMinor: number;
      incomingTransfersMinor: number;
      outgoingTransfersMinor: number;
      totalFeesMinor: number;
      lastTxAt: string | null;
    }> = {
      ILS: { totalDepositsMinor: 0, totalWithdrawalsMinor: 0, incomingTransfersMinor: 0, outgoingTransfersMinor: 0, totalFeesMinor: 0, lastTxAt: null },
      USD: { totalDepositsMinor: 0, totalWithdrawalsMinor: 0, incomingTransfersMinor: 0, outgoingTransfersMinor: 0, totalFeesMinor: 0, lastTxAt: null },
      JOD: { totalDepositsMinor: 0, totalWithdrawalsMinor: 0, incomingTransfersMinor: 0, outgoingTransfersMinor: 0, totalFeesMinor: 0, lastTxAt: null },
      EGP: { totalDepositsMinor: 0, totalWithdrawalsMinor: 0, incomingTransfersMinor: 0, outgoingTransfersMinor: 0, totalFeesMinor: 0, lastTxAt: null },
    };

    for (const tx of txs) {
      if (tx.status !== 'COMPLETED') continue;
      const agg = aggregates[tx.currency];
      if (!agg.lastTxAt || tx.createdAt > agg.lastTxAt) agg.lastTxAt = tx.createdAt;
      agg.totalFeesMinor += tx.feeMinor;
      if (tx.opType === 'DEPOSIT' || tx.opType === 'AID_DISBURSEMENT' || tx.opType === 'OPENING_BALANCE') {
        agg.totalDepositsMinor += tx.amountMinor;
      } else if (tx.opType === 'WITHDRAWAL') {
        agg.totalWithdrawalsMinor += tx.amountMinor;
      } else if (tx.opType === 'INTERNAL_TRANSFER' || tx.opType === 'EXTERNAL_TRANSFER') {
        if (tx.direction === 'CREDIT') agg.incomingTransfersMinor += tx.amountMinor;
        else agg.outgoingTransfersMinor += tx.amountMinor;
      }
    }

    return {
      citizen,
      aggregates,
      activeRestrictions: this.getActiveRestrictions(citizenId),
      restrictionsHistory: restrictions,
      profileEdits: edits,
      transactions: txs.slice(0, 150),
      cards,
      statements: statements.map(({ rows: _rows, ...meta }) => meta),
      documents: docs,
      aidReceived,
      deletions,
      notifications: notifications.slice(0, 50),
    };
  }

  // ---------------------------------------------------------------------------
  // B. Account Freeze & Financial Restrictions (BACKEND-ENFORCED!)
  // ---------------------------------------------------------------------------
  public getActiveRestrictions(citizenId: string): NabdRestriction[] {
    const nowIso = new Date().toISOString();
    return this.state.restrictions.filter((r) => {
      if (r.citizenId !== citizenId || !r.active) return false;
      if (r.expiresAt && r.expiresAt <= nowIso) return false;
      return true;
    });
  }

  private recomputeCitizenStatus(citizen: NabdCitizen): void {
    if (citizen.status === 'ANONYMIZED' || citizen.status === 'DISABLED') return;
    const active = this.getActiveRestrictions(citizen.id);
    if (active.some((r) => r.restrictionType === 'FULL')) {
      citizen.status = 'FROZEN';
    } else if (active.some((r) => r.restrictionType === 'TEMPORARY')) {
      citizen.status = 'TEMPORARILY_PAUSED';
    } else {
      citizen.status = 'ACTIVE';
    }
    citizen.updatedAt = new Date().toISOString();
  }

  public applyRestriction(params: {
    citizenId: string;
    restrictionType: RestrictionType;
    reasonInternal: string;
    citizenSafeMessage?: string;
    expiresAt?: string;
    actorUid: string;
    actorRole: string;
  }): NabdRestriction {
    const citizen = this.getCitizenById(params.citizenId);
    if (!citizen) throw new Error('ملف المواطن غير موجود.');
    if (citizen.status === 'ANONYMIZED') throw new Error('الحساب محذوف شخصياً بالفعل.');

    const defaultSafeMsg: Record<RestrictionType, string> = {
      FULL: 'تم تجميد حسابك مؤقتاً لأغراض المراجعة. يمكنك عرض كشف الحساب أو التواصل مع الدعم الفني.',
      TRANSFERS: 'تم إيقاف التحويلات المالية مؤقتاً على حسابك. يرجى التواصل مع الدعم الفني.',
      WITHDRAWAL: 'تم إيقاف عمليات السحب مؤقتاً على حسابك. يمكنك الاطلاع على رصيدك وكشف الحساب.',
      PURCHASE: 'تم إيقاف شراء الخدمات مؤقتاً على حسابك. يرجى مراجعة الدعم الفني.',
      DEPOSIT: 'تم إيقاف الإيداعات مؤقتاً على حسابك. يرجى مراجعة الدعم الفني.',
      TEMPORARY: 'تم تعليق العمليات المالية مؤقتاً على حسابك خلال فترة المراجعة.',
    };

    const restriction: NabdRestriction = {
      id: `rst_${crypto.randomUUID().slice(0, 12)}`,
      citizenId: citizen.id,
      restrictionType: params.restrictionType,
      active: true,
      reasonInternal: params.reasonInternal.trim() || 'قرار إداري رقابي',
      citizenSafeMessage: params.citizenSafeMessage?.trim() || defaultSafeMsg[params.restrictionType],
      expiresAt: params.expiresAt || undefined,
      appliedByUid: params.actorUid,
      appliedByRole: params.actorRole,
      createdAt: new Date().toISOString(),
    };
    this.state.restrictions.unshift(restriction);
    this.recomputeCitizenStatus(citizen);
    this.logAudit(
      params.actorUid,
      params.actorRole,
      'RESTRICTION_APPLIED',
      'CITIZEN',
      citizen.id,
      `تطبيق قيد ${params.restrictionType} على ${citizen.walletNumber}`
    );

    // Send citizen-safe notification (NEVER leaks internal admin notes!)
    this.pushNotification({
      userId: citizen.userId || citizen.id,
      citizenId: citizen.id,
      titleAr: 'تنبيه حالة الحساب – نبض كاش',
      bodyAr: restriction.citizenSafeMessage,
      kind: 'FREEZE',
    });

    this.saveToDisk();
    return restriction;
  }

  public liftRestriction(params: {
    restrictionId: string;
    reason: string;
    actorUid: string;
    actorRole: string;
  }): NabdRestriction {
    const r = this.state.restrictions.find((item) => item.id === params.restrictionId);
    if (!r) throw new Error('سجل التقييد غير موجود.');
    r.active = false;
    r.liftedByUid = params.actorUid;
    r.liftedReason = params.reason.trim() || 'رفع القيد بعد المراجعة';
    r.liftedAt = new Date().toISOString();

    const citizen = this.getCitizenById(r.citizenId);
    if (citizen) {
      this.recomputeCitizenStatus(citizen);
      this.pushNotification({
        userId: citizen.userId || citizen.id,
        citizenId: citizen.id,
        titleAr: 'تحديث حالة الحساب – نبض كاش',
        bodyAr: 'تم رفع القيد المؤقت وتفعيل حسابك من جديد في نبض كاش.',
        kind: 'FREEZE',
      });
    }
    this.logAudit(params.actorUid, params.actorRole, 'RESTRICTION_LIFTED', 'RESTRICTION', r.id, `رفع قيد ${r.restrictionType}`);
    this.saveToDisk();
    return r;
  }

  /**
   * BACKEND-ENFORCED GUARD: throws if citizen is disabled, anonymized, frozen,
   * or restricted for the requested operation. Viewing statements stays permitted
   * on partial freezes (e.g. WITHDRAWAL freeze).
   */
  public assertOperationAllowed(
    citizenId: string,
    operation: 'DEPOSIT' | 'WITHDRAWAL' | 'TRANSFER' | 'PURCHASE' | 'CARD_OP'
  ): void {
    const citizen = this.getCitizenById(citizenId);
    if (!citizen) throw new Error('ملف المواطن غير موجود.');
    if (citizen.status === 'ANONYMIZED') {
      throw new Error('تم إغلاق هذا الحساب ومحو بياناته الشخصية نهائياً.');
    }
    if (citizen.status === 'DISABLED') {
      throw new Error('هذا الحساب معطّل تشغيلياً ولا يقبل تنفيذ عمليات مالية.');
    }
    const active = this.getActiveRestrictions(citizenId);
    for (const r of active) {
      if (r.restrictionType === 'FULL' || r.restrictionType === 'TEMPORARY') {
        throw new Error(r.citizenSafeMessage || 'الحساب مجمد حالياً ولا يسمح بتنفيذ العمليات المالية.');
      }
      if (operation === 'TRANSFER' && r.restrictionType === 'TRANSFERS') {
        throw new Error(r.citizenSafeMessage || 'التحويلات المالية موقوفة على هذا الحساب.');
      }
      if (operation === 'WITHDRAWAL' && r.restrictionType === 'WITHDRAWAL') {
        throw new Error(r.citizenSafeMessage || 'عمليات السحب موقوفة على هذا الحساب.');
      }
      if ((operation === 'PURCHASE' || operation === 'CARD_OP') && r.restrictionType === 'PURCHASE') {
        throw new Error(r.citizenSafeMessage || 'عمليات الشراء موقوفة على هذا الحساب.');
      }
      if (operation === 'DEPOSIT' && r.restrictionType === 'DEPOSIT') {
        throw new Error(r.citizenSafeMessage || 'الإيداعات موقوفة على هذا الحساب.');
      }
    }
  }

  // ---------------------------------------------------------------------------
  // C. Safe 6-Stage Citizen Account Deletion (Ledger NEVER deleted!)
  // ---------------------------------------------------------------------------
  public scanDeletionBlockers(citizenId: string): BlockerScanReport {
    const citizen = this.getCitizenById(citizenId);
    if (!citizen) throw new Error('ملف المواطن غير موجود.');

    const txs = this.state.ledgerTxs.filter((t) => t.citizenId === citizenId);
    const pendingTxCount = txs.filter((t) => t.status === 'PENDING').length;
    const activeWithdrawalsCount = txs.filter((t) => t.opType === 'WITHDRAWAL' && t.status === 'PENDING').length;
    const blockers: BlockerScanReport['blockers'] = [];

    const nonZeroBalances = SUPPORTED_V2_CURRENCIES.filter((c) => citizen.balancesMinor[c] !== 0);
    if (nonZeroBalances.length > 0) {
      blockers.push({
        code: 'REMAINING_BALANCE',
        labelAr: 'رصيد متبقٍ في المحفظة',
        detail: nonZeroBalances.map((c) => formatMinorV2(citizen.balancesMinor[c], c)).join(' | '),
      });
    }
    if (pendingTxCount > 0) {
      blockers.push({
        code: 'PENDING_TRANSACTIONS',
        labelAr: 'معاملات قيد التنفيذ',
        detail: `${pendingTxCount} معاملة معلّقة يجب تسويتها أولاً`,
      });
    }
    if (activeWithdrawalsCount > 0) {
      blockers.push({
        code: 'ACTIVE_WITHDRAWAL',
        labelAr: 'طلبات سحب نشطة',
        detail: `${activeWithdrawalsCount} طلب سحب نشط`,
      });
    }
    const cardsWithBalance = this.state.virtualCards.filter(
      (k) => k.citizenId === citizenId && k.balanceMinor > 0 && k.status !== 'CANCELLED'
    );
    if (cardsWithBalance.length > 0) {
      blockers.push({
        code: 'CARD_BALANCE_REMAINING',
        labelAr: 'رصيد متبقٍ على البطاقات الافتراضية',
        detail: `${cardsWithBalance.length} بطاقة تحتوي على رصيد غير مسوّى`,
      });
    }
    if (citizen.hasOpenDispute) {
      blockers.push({
        code: 'OPEN_DISPUTE',
        labelAr: 'نزاع أو شكوى مالية مفتوحة',
        detail: 'يجب إغلاق النزاع المالي قبل الحذف',
      });
    }
    if ((citizen.pendingObligationsMinor || 0) > 0) {
      blockers.push({
        code: 'FINANCIAL_OBLIGATION',
        labelAr: 'التزامات مالية قائمة',
        detail: `${citizen.pendingObligationsMinor} وحدة فرعية`,
      });
    }

    return {
      citizenId,
      canDelete: blockers.length === 0,
      blockers,
      summary: {
        fullNameQuad: citizen.fullNameQuad,
        nationalIdMasked: maskNationalId(citizen.nationalIdNormalized),
        phoneMasked: maskPhoneV2(citizen.phoneE164),
        walletNumber: citizen.walletNumber,
        balancesMinor: { ...citizen.balancesMinor },
        txCount: txs.length,
        pendingTxCount,
        activeWithdrawalsCount,
        openDispute: Boolean(citizen.hasOpenDispute),
        obligationsMinor: citizen.pendingObligationsMinor || 0,
      },
    };
  }

  public executeSafeDeletion(params: {
    citizenId: string;
    deletionMode: DeletionMode;
    reason: string;
    reauthConfirmed: boolean;
    actorUid: string;
    actorRole: string;
  }): NabdDeletionRecord {
    const citizen = this.getCitizenById(params.citizenId);
    if (!citizen) throw new Error('ملف المواطن غير موجود.');
    if (!params.reason || params.reason.trim().length < 5) {
      throw new Error('يجب إدخال سبب واضح وموثق لطلب الحذف (5 أحرف على الأقل).');
    }
    if (!params.reauthConfirmed) {
      throw new Error('يلزم إعادة مصادقة المدير وتأكيد العملية قبل تنفيذ الحذف.');
    }

    const scan = this.scanDeletionBlockers(params.citizenId);
    if (!scan.canDelete) {
      const blockedRec: NabdDeletionRecord = {
        id: `del_${crypto.randomUUID().slice(0, 12)}`,
        citizenId: citizen.id,
        deletionMode: params.deletionMode,
        status: 'BLOCKED',
        requestedByUid: params.actorUid,
        approvedByUid: params.actorUid,
        reauthVerified: params.reauthConfirmed,
        reason: params.reason.trim(),
        blockerScanReport: scan,
        backupSnapshotRef: 'NOT_EXECUTED_BLOCKED',
        deletedFields: [],
        retainedFields: ['all'],
        retentionReason: 'محظور بسبب وجود عوائق مالية غير مسوّاة',
        executedAt: new Date().toISOString(),
      };
      this.state.deletions.unshift(blockedRec);
      this.logAudit(params.actorUid, params.actorRole, 'DELETION_BLOCKED', 'CITIZEN', citizen.id, scan.blockers.map((b) => b.code).join(', '));
      this.saveToDisk();
      throw new Error(`لا يمكن حذف الحساب لوجود موانع: ${scan.blockers.map((b) => b.labelAr).join('، ')}.`);
    }

    // Encrypted backup snapshot BEFORE executing
    const snapshotRef = `BKP-${citizen.walletNumber}-${Date.now()}`;
    const snapshotPayload = encryptSecret(
      JSON.stringify({ citizen, restrictions: this.state.restrictions.filter((r) => r.citizenId === citizen.id) }),
      this.encKey
    );
    this.state.backupSnapshots.unshift({
      ref: snapshotRef,
      citizenId: citizen.id,
      createdAt: new Date().toISOString(),
      payloadEnc: snapshotPayload,
    });

    const deletedFields: string[] = [];
    if (params.deletionMode === 'SOFT_DISABLE') {
      citizen.status = 'DISABLED';
      citizen.updatedAt = new Date().toISOString();
      deletedFields.push('login_access', 'financial_operations_access');
    } else {
      // Permanent PII anonymization — PRESERVES ledger entries, tx history, statements, audit logs!
      const anonTag = `ANONYMIZED-${citizen.id.slice(-6).toUpperCase()}`;
      citizen.fullNameQuad = 'مستخدم محذوف البيانات';
      citizen.nationalIdRaw = anonTag;
      citizen.nationalIdNormalized = anonTag;
      citizen.phoneRaw = `ANON-${citizen.id.slice(-6)}`;
      citizen.phoneE164 = `ANON-${citizen.id.slice(-6)}`;
      citizen.email = undefined;
      citizen.address = undefined;
      citizen.dateOfBirth = undefined;
      citizen.avatarUrl = undefined;
      citizen.internalAdminNotes = '[PII_ERASED_PER_POLICY]';
      citizen.status = 'ANONYMIZED';
      citizen.piiAnonymizedAt = new Date().toISOString();
      citizen.updatedAt = citizen.piiAnonymizedAt;
      deletedFields.push('fullNameQuad', 'nationalId', 'phone', 'email', 'address', 'dateOfBirth', 'avatarUrl', 'internalAdminNotes');
    }

    // Cancel active cards with zero balance
    for (const card of this.state.virtualCards) {
      if (card.citizenId === citizen.id && card.balanceMinor === 0) {
        card.status = 'CANCELLED';
        card.updatedAt = new Date().toISOString();
      }
    }

    const record: NabdDeletionRecord = {
      id: `del_${crypto.randomUUID().slice(0, 12)}`,
      citizenId: citizen.id,
      deletionMode: params.deletionMode,
      status: 'EXECUTED',
      requestedByUid: params.actorUid,
      approvedByUid: params.actorUid,
      reauthVerified: true,
      reason: params.reason.trim(),
      blockerScanReport: scan,
      backupSnapshotRef: snapshotRef,
      deletedFields,
      retainedFields: ['ledger_entries', 'transactions', 'statements', 'aid_disbursements', 'audit_logs'],
      retentionReason: 'الاحتفاظ القانوني والمحاسبي الإلزامي بالقيود المالية غير القابلة للتعديل.',
      executedAt: new Date().toISOString(),
    };
    this.state.deletions.unshift(record);
    this.logAudit(
      params.actorUid,
      params.actorRole,
      `CITIZEN_DELETION_${params.deletionMode}`,
      'CITIZEN',
      citizen.id,
      `تنفيذ ${params.deletionMode} مع حفظ نسخة ${snapshotRef} والاحتفاظ الكامل بالسجل المحاسبي`
    );
    this.saveToDisk();
    return record;
  }

  // ---------------------------------------------------------------------------
  // D. Commissions & ZERO-FEE Internal Transfers (Double-Entry)
  // ---------------------------------------------------------------------------
  public listFeeRules(): NabdFeeRule[] {
    return this.state.feeRules;
  }

  public upsertFeeRule(params: {
    id?: string;
    ruleCode: string;
    opType: FeeOpType;
    currency: V2Currency;
    serviceId?: string;
    categorySlug?: string;
    merchantId?: string;
    percentBps: number;
    fixedMinor: number;
    minMinor: number;
    maxMinor?: number;
    active: boolean;
    effectiveFrom?: string;
    effectiveTo?: string;
    noteAr?: string;
    actorUid: string;
    actorRole: string;
  }): NabdFeeRule {
    if (params.opType === 'INTERNAL_TRANSFER') {
      if (params.percentBps !== 0 || params.fixedMinor !== 0 || params.minMinor !== 0) {
        throw new Error('قاعدة إلزامية في نبض كاش: رسوم التحويل الداخلي بين المواطنين يجب أن تساوي 0.00 دائماً.');
      }
    }
    const existing = params.id
      ? this.state.feeRules.find((r) => r.id === params.id)
      : this.state.feeRules.find((r) => r.ruleCode === params.ruleCode);

    const now = new Date().toISOString();
    if (existing) {
      Object.assign(existing, {
        opType: params.opType,
        currency: params.currency,
        serviceId: params.serviceId || undefined,
        categorySlug: params.categorySlug || undefined,
        merchantId: params.merchantId || undefined,
        percentBps: params.opType === 'INTERNAL_TRANSFER' ? 0 : Math.max(0, Math.min(5000, Math.round(params.percentBps))),
        fixedMinor: params.opType === 'INTERNAL_TRANSFER' ? 0 : Math.max(0, Math.round(params.fixedMinor)),
        minMinor: params.opType === 'INTERNAL_TRANSFER' ? 0 : Math.max(0, Math.round(params.minMinor)),
        maxMinor: params.maxMinor !== undefined ? Math.max(0, Math.round(params.maxMinor)) : undefined,
        active: params.active,
        effectiveFrom: params.effectiveFrom || existing.effectiveFrom,
        effectiveTo: params.effectiveTo || undefined,
        noteAr: params.noteAr,
        updatedAt: now,
      });
      this.logAudit(params.actorUid, params.actorRole, 'FEE_RULE_UPDATED', 'FEE_RULE', existing.id, `${existing.ruleCode} (${existing.opType}/${existing.currency})`);
      this.saveToDisk();
      return existing;
    }

    const rule: NabdFeeRule = {
      id: `fee_${crypto.randomUUID().slice(0, 10)}`,
      ruleCode: params.ruleCode.trim().toUpperCase(),
      opType: params.opType,
      currency: params.currency,
      serviceId: params.serviceId || undefined,
      categorySlug: params.categorySlug || undefined,
      merchantId: params.merchantId || undefined,
      percentBps: params.opType === 'INTERNAL_TRANSFER' ? 0 : Math.max(0, Math.min(5000, Math.round(params.percentBps))),
      fixedMinor: params.opType === 'INTERNAL_TRANSFER' ? 0 : Math.max(0, Math.round(params.fixedMinor)),
      minMinor: params.opType === 'INTERNAL_TRANSFER' ? 0 : Math.max(0, Math.round(params.minMinor)),
      maxMinor: params.maxMinor !== undefined ? Math.max(0, Math.round(params.maxMinor)) : undefined,
      active: params.active,
      effectiveFrom: params.effectiveFrom || now,
      effectiveTo: params.effectiveTo || undefined,
      noteAr: params.noteAr,
      updatedAt: now,
    };
    this.state.feeRules.push(rule);
    this.logAudit(params.actorUid, params.actorRole, 'FEE_RULE_CREATED', 'FEE_RULE', rule.id, `${rule.ruleCode} (${rule.opType}/${rule.currency})`);
    this.saveToDisk();
    return rule;
  }

  public calculateFeeMinor(params: {
    opType: FeeOpType;
    currency: V2Currency;
    amountMinor: number;
    serviceId?: string;
    categorySlug?: string;
    merchantId?: string;
  }): number {
    // HARD LOCK: Internal citizen-to-citizen transfer is ALWAYS 0.00!
    if (params.opType === 'INTERNAL_TRANSFER') return 0;

    const nowIso = new Date().toISOString();
    const candidates = this.state.feeRules.filter((r) => {
      if (!r.active || r.opType !== params.opType || r.currency !== params.currency) return false;
      if (r.effectiveFrom && r.effectiveFrom > nowIso) return false;
      if (r.effectiveTo && r.effectiveTo < nowIso) return false;
      if (r.serviceId && r.serviceId !== params.serviceId) return false;
      if (r.categorySlug && r.categorySlug !== params.categorySlug) return false;
      if (r.merchantId && r.merchantId !== params.merchantId) return false;
      return true;
    });

    // Prefer most specific rule
    candidates.sort((a, b) => {
      const score = (x: NabdFeeRule) => (x.serviceId ? 4 : 0) + (x.merchantId ? 2 : 0) + (x.categorySlug ? 1 : 0);
      return score(b) - score(a);
    });

    const rule = candidates[0];
    if (!rule) return 0;
    let fee = Math.round((params.amountMinor * rule.percentBps) / 10000) + rule.fixedMinor;
    if (fee < rule.minMinor) fee = rule.minMinor;
    if (rule.maxMinor !== undefined && fee > rule.maxMinor) fee = rule.maxMinor;
    return Math.max(0, fee);
  }

  public depositToCitizen(params: {
    citizenId: string;
    currency: V2Currency;
    amountMinor: number;
    descriptionAr?: string;
    opType?: 'DEPOSIT' | 'AID_DISBURSEMENT' | 'OPENING_BALANCE';
    actorUid: string;
    actorRole: string;
  }): NabdLedgerTx {
    if (params.amountMinor <= 0) throw new Error('مبلغ الإيداع يجب أن يكون أكبر من صفر.');
    if (params.opType !== 'OPENING_BALANCE') {
      this.assertOperationAllowed(params.citizenId, 'DEPOSIT');
    }
    const citizen = this.getCitizenById(params.citizenId)!;
    const opType = params.opType || 'DEPOSIT';
    const feeMinor = opType === 'DEPOSIT'
      ? this.calculateFeeMinor({ opType: 'DEPOSIT', currency: params.currency, amountMinor: params.amountMinor })
      : 0;
    const netMinor = params.amountMinor - feeMinor;
    if (netMinor <= 0) throw new Error('صافي الإيداع بعد العمولة يجب أن يكون موجباً.');

    citizen.balancesMinor[params.currency] += netMinor;
    citizen.updatedAt = new Date().toISOString();

    const tx: NabdLedgerTx = {
      id: `tx_${crypto.randomUUID().slice(0, 12)}`,
      referenceNo: `NC-DEP-${crypto.randomInt(100000, 999999)}`,
      citizenId: citizen.id,
      userId: citizen.userId,
      walletNumber: citizen.walletNumber,
      currency: params.currency,
      direction: 'CREDIT',
      opType,
      amountMinor: params.amountMinor,
      feeMinor,
      netMinor,
      balanceAfterMinor: citizen.balancesMinor[params.currency],
      status: 'COMPLETED',
      descriptionAr: params.descriptionAr || `إيداع رصيد في المحفظة (${params.currency})`,
      createdAt: new Date().toISOString(),
    };
    this.state.ledgerTxs.unshift(tx);
    this.logAudit(params.actorUid, params.actorRole, 'WALLET_DEPOSIT', 'CITIZEN', citizen.id, `${tx.referenceNo} +${formatMinorV2(netMinor, params.currency)}`);
    this.pushNotification({
      userId: citizen.userId || citizen.id,
      citizenId: citizen.id,
      titleAr: 'تم إيداع رصيد في محفظتك',
      bodyAr: `تم إضافة ${formatMinorV2(netMinor, params.currency)} إلى حسابك (${tx.referenceNo}).`,
      kind: 'TRANSFER',
    });
    this.saveToDisk();
    return tx;
  }

  public withdrawFromCitizen(params: {
    citizenId: string;
    currency: V2Currency;
    amountMinor: number;
    descriptionAr?: string;
    actorUid: string;
    actorRole: string;
  }): NabdLedgerTx {
    if (params.amountMinor <= 0) throw new Error('مبلغ السحب يجب أن يكون أكبر من صفر.');
    this.assertOperationAllowed(params.citizenId, 'WITHDRAWAL');
    const citizen = this.getCitizenById(params.citizenId)!;
    const feeMinor = this.calculateFeeMinor({ opType: 'WITHDRAWAL', currency: params.currency, amountMinor: params.amountMinor });
    const totalDeduct = params.amountMinor + feeMinor;
    if (citizen.balancesMinor[params.currency] < totalDeduct) {
      throw new Error('الرصيد المتاح غير كافٍ لتغطية مبلغ السحب والرسوم.');
    }
    citizen.balancesMinor[params.currency] -= totalDeduct;
    citizen.updatedAt = new Date().toISOString();

    const tx: NabdLedgerTx = {
      id: `tx_${crypto.randomUUID().slice(0, 12)}`,
      referenceNo: `NC-WDR-${crypto.randomInt(100000, 999999)}`,
      citizenId: citizen.id,
      userId: citizen.userId,
      walletNumber: citizen.walletNumber,
      currency: params.currency,
      direction: 'DEBIT',
      opType: 'WITHDRAWAL',
      amountMinor: params.amountMinor,
      feeMinor,
      netMinor: totalDeduct,
      balanceAfterMinor: citizen.balancesMinor[params.currency],
      status: 'COMPLETED',
      descriptionAr: params.descriptionAr || `طلب سحب نقدي من المحفظة (${params.currency})`,
      createdAt: new Date().toISOString(),
    };
    this.state.ledgerTxs.unshift(tx);
    this.logAudit(params.actorUid, params.actorRole, 'WALLET_WITHDRAWAL', 'CITIZEN', citizen.id, `${tx.referenceNo} -${formatMinorV2(totalDeduct, params.currency)}`);
    this.pushNotification({
      userId: citizen.userId || citizen.id,
      citizenId: citizen.id,
      titleAr: 'تم تنفيذ عملية سحب',
      bodyAr: `تم خصم ${formatMinorV2(totalDeduct, params.currency)} (رسوم: ${formatMinorV2(feeMinor, params.currency)}) مرجع ${tx.referenceNo}.`,
      kind: 'TRANSFER',
    });
    this.saveToDisk();
    return tx;
  }

  public executeInternalTransfer(params: {
    senderCitizenId: string;
    recipientWalletOrPhone: string;
    currency: V2Currency;
    amountMinor: number;
    noteAr?: string;
    actorUid: string;
  }): {
    referenceNo: string;
    amountMinor: number;
    feeMinor: 0;
    totalDeductedMinor: number;
    amountReceivedMinor: number;
    senderTx: NabdLedgerTx;
    recipientTx: NabdLedgerTx;
  } {
    if (params.amountMinor <= 0) throw new Error('مبلغ التحويل يجب أن يكون أكبر من صفر.');
    this.assertOperationAllowed(params.senderCitizenId, 'TRANSFER');

    const sender = this.getCitizenById(params.senderCitizenId)!;
    const key = params.recipientWalletOrPhone.trim();
    const recipient = this.state.citizens.find(
      (c) =>
        c.walletNumber.toLowerCase() === key.toLowerCase() ||
        c.phoneRaw === key ||
        c.phoneE164 === key ||
        c.id === key
    );
    if (!recipient) throw new Error('لم يتم العثور على محفظة المستفيد داخل نبض كاش.');
    if (recipient.id === sender.id) throw new Error('لا يمكن التحويل إلى نفس المحفظة.');
    if (recipient.status === 'ANONYMIZED' || recipient.status === 'DISABLED') {
      throw new Error('حساب المستفيد غير نشط ولا يمكن استقبال الحوالات عليه.');
    }

    // Strict zero-fee internal transfer rule
    const feeMinor = this.calculateFeeMinor({
      opType: 'INTERNAL_TRANSFER',
      currency: params.currency,
      amountMinor: params.amountMinor,
    });
    if (feeMinor !== 0) {
      throw new Error('خطأ سياسة مالية: التحويل الداخلي يجب أن يكون مجانياً.');
    }

    if (sender.balancesMinor[params.currency] < params.amountMinor) {
      this.pushNotification({
        userId: sender.userId || sender.id,
        citizenId: sender.id,
        titleAr: 'فشل تنفيذ الحوالة الداخلية',
        bodyAr: `رصيدك بعملة ${params.currency} غير كافٍ لتحويل ${formatMinorV2(params.amountMinor, params.currency)}.`,
        kind: 'TRANSFER',
      });
      throw new Error('الرصيد المتاح غير كافٍ لإتمام التحويل الداخلي.');
    }

    const refBase = `NC-TRF-${crypto.randomInt(100000, 999999)}`;
    const now = new Date().toISOString();
    const senderTxId = `tx_${crypto.randomUUID().slice(0, 12)}`;
    const recipientTxId = `tx_${crypto.randomUUID().slice(0, 12)}`;

    sender.balancesMinor[params.currency] -= params.amountMinor;
    sender.updatedAt = now;
    recipient.balancesMinor[params.currency] += params.amountMinor;
    recipient.updatedAt = now;

    const senderTx: NabdLedgerTx = {
      id: senderTxId,
      referenceNo: `${refBase}-OUT`,
      citizenId: sender.id,
      userId: sender.userId,
      walletNumber: sender.walletNumber,
      currency: params.currency,
      direction: 'DEBIT',
      opType: 'INTERNAL_TRANSFER',
      amountMinor: params.amountMinor,
      feeMinor: 0,
      netMinor: params.amountMinor,
      balanceAfterMinor: sender.balancesMinor[params.currency],
      status: 'COMPLETED',
      descriptionAr: params.noteAr
        ? `تحويل داخلي إلى ${recipient.walletNumber} – ${params.noteAr} (عمولة 0.00)`
        : `تحويل داخلي مجاني إلى ${recipient.walletNumber}`,
      counterpartyWallet: recipient.walletNumber,
      linkedTxId: recipientTxId,
      createdAt: now,
    };

    const recipientTx: NabdLedgerTx = {
      id: recipientTxId,
      referenceNo: `${refBase}-IN`,
      citizenId: recipient.id,
      userId: recipient.userId,
      walletNumber: recipient.walletNumber,
      currency: params.currency,
      direction: 'CREDIT',
      opType: 'INTERNAL_TRANSFER',
      amountMinor: params.amountMinor,
      feeMinor: 0,
      netMinor: params.amountMinor,
      balanceAfterMinor: recipient.balancesMinor[params.currency],
      status: 'COMPLETED',
      descriptionAr: params.noteAr
        ? `استلام تحويل داخلي من ${sender.walletNumber} – ${params.noteAr} (عمولة 0.00)`
        : `استلام تحويل داخلي مجاني من ${sender.walletNumber}`,
      counterpartyWallet: sender.walletNumber,
      linkedTxId: senderTxId,
      createdAt: now,
    };

    this.state.ledgerTxs.unshift(senderTx, recipientTx);
    this.logAudit(
      params.actorUid,
      'CITIZEN',
      'INTERNAL_TRANSFER_ZERO_FEE',
      'TRANSFER',
      refBase,
      `${sender.walletNumber} -> ${recipient.walletNumber}: ${formatMinorV2(params.amountMinor, params.currency)} (fee 0.00)`
    );

    this.pushNotification({
      userId: sender.userId || sender.id,
      citizenId: sender.id,
      titleAr: 'تم إرسال الحوالة بنجاح (عمولة 0.00)',
      bodyAr: `تم تحويل ${formatMinorV2(params.amountMinor, params.currency)} إلى ${recipient.walletNumber} مرجع ${refBase}.`,
      kind: 'TRANSFER',
    });
    this.pushNotification({
      userId: recipient.userId || recipient.id,
      citizenId: recipient.id,
      titleAr: 'استلام حوالة فورية – نبض كاش',
      bodyAr: `وصلتك حوالة بقيمة ${formatMinorV2(params.amountMinor, params.currency)} من ${sender.walletNumber} مرجع ${refBase}.`,
      kind: 'TRANSFER',
    });

    this.saveToDisk();
    return {
      referenceNo: refBase,
      amountMinor: params.amountMinor,
      feeMinor: 0,
      totalDeductedMinor: params.amountMinor,
      amountReceivedMinor: params.amountMinor,
      senderTx,
      recipientTx,
    };
  }

  // ---------------------------------------------------------------------------
  // E. Virtual Multi-Currency Cards (ILS, USD, JOD, EGP)
  // ---------------------------------------------------------------------------
  private generateCardNumber(currency: V2Currency): string {
    const binMap: Record<V2Currency, string> = {
      ILS: '400097',
      USD: '400084',
      JOD: '400040',
      EGP: '400081',
    };
    let partial = binMap[currency];
    while (partial.length < 15) {
      partial += String(crypto.randomInt(0, 10));
    }
    return partial + luhnCheckDigit(partial);
  }

  public serializeCard(card: NabdVirtualCard, revealSecret: boolean) {
    const pan = revealSecret ? decryptSecret(card.cardNumberEnc, this.encKey) : undefined;
    const cvv = revealSecret ? decryptSecret(card.cvvEnc, this.encKey) : undefined;
    return {
      id: card.id,
      citizenId: card.citizenId,
      userId: card.userId,
      currency: card.currency,
      cardHolderName: card.cardHolderName,
      maskedPan: card.maskedPan,
      last4: card.last4,
      expiryMmYy: card.expiryMmYy,
      balanceMinor: card.balanceMinor,
      dailyLimitMinor: card.dailyLimitMinor,
      status: card.status,
      issuedAt: card.issuedAt,
      createdAt: card.createdAt,
      updatedAt: card.updatedAt,
      ...(revealSecret ? { fullPan: pan, cvv } : {}),
    };
  }

  public listCardsForCitizen(citizenId: string, revealSecret = false) {
    return this.state.virtualCards
      .filter((c) => c.citizenId === citizenId)
      .map((c) => this.serializeCard(c, revealSecret));
  }

  public listAllCards(status?: string) {
    return this.state.virtualCards
      .filter((c) => !status || status === 'ALL' || c.status === status)
      .map((c) => this.serializeCard(c, false));
  }

  public requestVirtualCard(params: {
    citizenId: string;
    userId: string;
    currency: V2Currency;
    cardHolderName?: string;
    autoIssue?: boolean;
    issuedByUid?: string;
  }) {
    const citizen = this.getCitizenById(params.citizenId);
    if (!citizen) throw new Error('ملف المواطن غير موجود.');
    this.assertOperationAllowed(citizen.id, 'CARD_OP');

    const activeOrPending = this.state.virtualCards.find(
      (c) => c.citizenId === citizen.id && c.currency === params.currency && c.status !== 'CANCELLED'
    );
    if (activeOrPending) {
      throw new Error(`لديك بالفعل بطاقة نشطة أو قيد الإصدار بعملة ${params.currency}.`);
    }

    const pan = this.generateCardNumber(params.currency);
    const cvv = String(crypto.randomInt(100, 999));
    const expiryDate = new Date();
    expiryDate.setFullYear(expiryDate.getFullYear() + 3);
    const expiryMmYy = `${String(expiryDate.getMonth() + 1).padStart(2, '0')}/${String(expiryDate.getFullYear()).slice(-2)}`;
    const now = new Date().toISOString();

    const card: NabdVirtualCard = {
      id: `crd_${crypto.randomUUID().slice(0, 12)}`,
      citizenId: citizen.id,
      userId: params.userId,
      currency: params.currency,
      cardHolderName: (params.cardHolderName || citizen.fullNameQuad).toUpperCase().slice(0, 32),
      cardNumberEnc: encryptSecret(pan, this.encKey),
      maskedPan: `${pan.slice(0, 4)} •••• •••• ${pan.slice(-4)}`,
      last4: pan.slice(-4),
      expiryMmYy,
      cvvEnc: encryptSecret(cvv, this.encKey),
      balanceMinor: 0,
      dailyLimitMinor: params.currency === 'JOD' ? 2000000 : 200000,
      status: params.autoIssue ? 'ACTIVE' : 'REQUESTED',
      issuedByUid: params.autoIssue ? params.issuedByUid || 'COMPANY' : undefined,
      issuedAt: params.autoIssue ? now : undefined,
      createdAt: now,
      updatedAt: now,
    };

    this.state.virtualCards.unshift(card);
    this.logAudit(
      params.issuedByUid || params.userId,
      params.autoIssue ? 'COMPANY_ADMIN' : 'CITIZEN',
      params.autoIssue ? 'VIRTUAL_CARD_ISSUED' : 'VIRTUAL_CARD_REQUESTED',
      'VIRTUAL_CARD',
      card.id,
      `بطاقة افتراضية ${card.currency} (${card.maskedPan})`
    );
    this.pushNotification({
      userId: citizen.userId || params.userId,
      citizenId: citizen.id,
      titleAr: params.autoIssue ? 'تم إصدار بطاقتك الافتراضية' : 'تم استلام طلب إصدار البطاقة',
      bodyAr: params.autoIssue
        ? `تم إصدار بطاقة نبض كاش بعملة ${card.currency} تنتهي بـ ${card.last4} وهي جاهزة للشحن والاستخدام.`
        : `طلب إصدار بطاقة ${card.currency} قيد المراجعة والاعتماد من شركة نبض كاش.`,
      kind: 'CARD',
    });
    this.saveToDisk();
    return this.serializeCard(card, false);
  }

  public approveIssueCard(cardId: string, actorUid: string, actorRole: string) {
    const card = this.state.virtualCards.find((c) => c.id === cardId);
    if (!card) throw new Error('البطاقة غير موجودة.');
    card.status = 'ACTIVE';
    card.issuedByUid = actorUid;
    card.issuedAt = new Date().toISOString();
    card.updatedAt = card.issuedAt;
    this.logAudit(actorUid, actorRole, 'VIRTUAL_CARD_APPROVED', 'VIRTUAL_CARD', card.id, `إصدار بطاقة ${card.currency} (${card.last4})`);
    this.pushNotification({
      userId: card.userId,
      citizenId: card.citizenId,
      titleAr: 'تم اعتماد وإصدار بطاقتك من نبض كاش',
      bodyAr: `بطاقتك بعملة ${card.currency} المنتهية بـ ${card.last4} أصبحت فعّالة الآن.`,
      kind: 'CARD',
    });
    this.saveToDisk();
    return this.serializeCard(card, false);
  }

  public toggleCardFreeze(cardId: string, nextStatus: 'ACTIVE' | 'FROZEN', actorUid: string, actorRole: string) {
    const card = this.state.virtualCards.find((c) => c.id === cardId);
    if (!card) throw new Error('البطاقة غير موجودة.');
    if (card.status === 'REQUESTED' || card.status === 'CANCELLED') {
      throw new Error('لا يمكن تجميد أو تفعيل بطاقة غير مُصدرة أو ملغاة.');
    }
    card.status = nextStatus;
    card.updatedAt = new Date().toISOString();
    this.logAudit(actorUid, actorRole, `VIRTUAL_CARD_${nextStatus}`, 'VIRTUAL_CARD', card.id, `${card.last4} -> ${nextStatus}`);
    this.pushNotification({
      userId: card.userId,
      citizenId: card.citizenId,
      titleAr: nextStatus === 'FROZEN' ? 'تم إيقاف بطاقتك مؤقتاً' : 'تم إعادة تفعيل بطاقتك',
      bodyAr: `البطاقة المنتهية بـ ${card.last4} (${card.currency}) الآن في حالة: ${nextStatus === 'FROZEN' ? 'موقوفة' : 'فعّالة'}.`,
      kind: 'CARD',
    });
    this.saveToDisk();
    return this.serializeCard(card, false);
  }

  public topUpVirtualCard(params: {
    cardId: string;
    citizenId: string;
    amountMinor: number;
    actorUid: string;
  }) {
    if (params.amountMinor <= 0) throw new Error('مبلغ شحن البطاقة يجب أن يكون أكبر من صفر.');
    this.assertOperationAllowed(params.citizenId, 'CARD_OP');
    const card = this.state.virtualCards.find((c) => c.id === params.cardId && c.citizenId === params.citizenId);
    if (!card) throw new Error('البطاقة غير موجودة.');
    if (card.status !== 'ACTIVE') throw new Error('البطاقة يجب أن تكون فعّالة لشحنها.');
    const citizen = this.getCitizenById(params.citizenId)!;
    if (citizen.balancesMinor[card.currency] < params.amountMinor) {
      throw new Error(`رصيد محفظتك بعملة ${card.currency} غير كافٍ لشحن البطاقة.`);
    }

    const now = new Date().toISOString();
    citizen.balancesMinor[card.currency] -= params.amountMinor;
    citizen.updatedAt = now;
    card.balanceMinor += params.amountMinor;
    card.updatedAt = now;

    const tx: NabdLedgerTx = {
      id: `tx_${crypto.randomUUID().slice(0, 12)}`,
      referenceNo: `NC-CRD-TOP-${crypto.randomInt(100000, 999999)}`,
      citizenId: citizen.id,
      userId: citizen.userId,
      walletNumber: citizen.walletNumber,
      currency: card.currency,
      direction: 'DEBIT',
      opType: 'CARD_TOPUP',
      amountMinor: params.amountMinor,
      feeMinor: 0,
      netMinor: params.amountMinor,
      balanceAfterMinor: citizen.balancesMinor[card.currency],
      status: 'COMPLETED',
      descriptionAr: `شحن البطاقة الافتراضية المنتهية بـ ${card.last4}`,
      createdAt: now,
    };
    this.state.ledgerTxs.unshift(tx);
    this.pushNotification({
      userId: card.userId,
      citizenId: card.citizenId,
      titleAr: 'تم شحن بطاقتك بنجاح',
      bodyAr: `تم إضافة ${formatMinorV2(params.amountMinor, card.currency)} إلى البطاقة *${card.last4}.`,
      kind: 'CARD',
    });
    this.saveToDisk();
    return { card: this.serializeCard(card, false), tx };
  }

  public purchaseWithCard(params: {
    cardId: string;
    citizenId: string;
    merchantName: string;
    amountMinor: number;
    actorUid: string;
  }) {
    if (params.amountMinor <= 0) throw new Error('مبلغ الشراء يجب أن يكون أكبر من صفر.');
    this.assertOperationAllowed(params.citizenId, 'PURCHASE');
    const card = this.state.virtualCards.find((c) => c.id === params.cardId && c.citizenId === params.citizenId);
    if (!card) throw new Error('البطاقة غير موجودة.');
    if (card.status === 'FROZEN') throw new Error('البطاقة موقوفة حالياً — يرجى تفعيلها لإتمام الشراء.');
    if (card.status !== 'ACTIVE') throw new Error('البطاقة غير فعّالة.');
    if (card.balanceMinor < params.amountMinor) {
      throw new Error('رصيد البطاقة غير كافٍ لإتمام عملية الشراء.');
    }

    const now = new Date().toISOString();
    card.balanceMinor -= params.amountMinor;
    card.updatedAt = now;
    const citizen = this.getCitizenById(params.citizenId)!;

    const tx: NabdLedgerTx = {
      id: `tx_${crypto.randomUUID().slice(0, 12)}`,
      referenceNo: `NC-CRD-PAY-${crypto.randomInt(100000, 999999)}`,
      citizenId: citizen.id,
      userId: citizen.userId,
      walletNumber: citizen.walletNumber,
      currency: card.currency,
      direction: 'DEBIT',
      opType: 'CARD_PURCHASE',
      amountMinor: params.amountMinor,
      feeMinor: 0,
      netMinor: params.amountMinor,
      balanceAfterMinor: citizen.balancesMinor[card.currency],
      status: 'COMPLETED',
      descriptionAr: `عملية شراء بالبطاقة *${card.last4} لدى ${params.merchantName.trim() || 'متجر إلكتروني'}`,
      createdAt: now,
    };
    this.state.ledgerTxs.unshift(tx);
    this.pushNotification({
      userId: card.userId,
      citizenId: card.citizenId,
      titleAr: 'تمت عملية شراء عبر بطاقتك',
      bodyAr: `تم خصم ${formatMinorV2(params.amountMinor, card.currency)} لدى ${params.merchantName || 'متجر'} من البطاقة *${card.last4}.`,
      kind: 'CARD',
    });
    this.saveToDisk();
    return { card: this.serializeCard(card, false), tx };
  }

  // ---------------------------------------------------------------------------
  // F. Aid Programs, Beneficiaries, Excel Template & Deduplicated Import
  // ---------------------------------------------------------------------------
  public listAidPrograms(): NabdAidProgram[] {
    return this.state.aidPrograms;
  }

  public createAidProgram(params: {
    nameAr: string;
    aidType: string;
    currency: V2Currency;
    defaultAmountMinor: number;
    budgetTotalMinor: number;
    fundingSource: string;
    actorUid: string;
    actorRole: string;
  }): NabdAidProgram {
    const program: NabdAidProgram = {
      id: `prg_${crypto.randomUUID().slice(0, 10)}`,
      programCode: `AID-${crypto.randomInt(1000, 9999)}`,
      nameAr: params.nameAr.trim(),
      aidType: params.aidType.trim() || 'مساعدة نقدية',
      currency: params.currency,
      defaultAmountMinor: Math.max(1, Math.round(params.defaultAmountMinor)),
      budgetTotalMinor: Math.max(0, Math.round(params.budgetTotalMinor)),
      budgetDisbursedMinor: 0,
      fundingSource: params.fundingSource.trim() || 'صندوق المساعدات – نبض كاش',
      active: true,
      createdByUid: params.actorUid,
      createdAt: new Date().toISOString(),
    };
    this.state.aidPrograms.unshift(program);
    this.logAudit(params.actorUid, params.actorRole, 'AID_PROGRAM_CREATED', 'AID_PROGRAM', program.id, program.nameAr);
    this.saveToDisk();
    return program;
  }

  public listBeneficiaries(programId?: string): NabdBeneficiary[] {
    return this.state.beneficiaries.filter((b) => !programId || b.programId === programId);
  }

  public buildBeneficiariesExcelTemplate(): Buffer {
    const wb = XLSX.utils.book_new();
    const exampleRow = [
      'أحمد محمد علي خالد',
      '401234567',
      '0591234567',
      'غزة',
      'حي الرمال - شارع الوحدة',
      5,
      'مساعدة نقدية',
      500,
      'ILS',
      'دفعة إغاثة يناير 2027',
      'مسجل',
      'مثال توضيحي — احذف هذا الصف قبل الرفع الفعلي',
      'EXT-REF-001',
    ];
    const ws = XLSX.utils.aoa_to_sheet([BENEFICIARY_EXCEL_HEADERS_AR, exampleRow]);
    // Set column widths & force text format on ID & Phone columns so leading zeros stay intact
    ws['!cols'] = [
      { wch: 28 }, { wch: 16 }, { wch: 16 }, { wch: 14 }, { wch: 26 },
      { wch: 14 }, { wch: 18 }, { wch: 14 }, { wch: 10 }, { wch: 24 },
      { wch: 14 }, { wch: 30 }, { wch: 16 },
    ];
    ws['!autofilter'] = { ref: 'A1:M1' };
    // Force text cells on example row ID and Phone
    if (ws['B2']) ws['B2'].t = 's';
    if (ws['C2']) ws['C2'].t = 's';
    XLSX.utils.book_append_sheet(wb, ws, 'المستفيدون');

    const guideRows = [
      ['العمود العربي', 'English Field', 'مطلوب؟', 'التعليمات والتحقق'],
      ['الاسم الرباعي الكامل', 'full_name_quad', 'نعم', 'الاسم الرباعي للمستفيد كاملاً'],
      ['رقم الهوية', 'national_id', 'نعم', 'نصي (Text) للحفاظ على الأصفار البادئة – فريد لا يتكرر'],
      ['رقم الجوال', 'phone', 'نعم', 'نصي (Text) مثال 0591234567 أو +970591234567 – فريد لا يتكرر'],
      ['المحافظة', 'governorate', 'لا', 'مثال: غزة، رام الله، الخليل، نابلس'],
      ['العنوان / المنطقة', 'address', 'لا', 'تفاصيل السكن'],
      ['عدد أفراد الأسرة', 'family_size', 'لا', 'رقم صحيح >= 1'],
      ['نوع المساعدة', 'aid_type', 'نعم', 'القيم المقترحة: مساعدة نقدية | سلة غذائية | دعم إيجار | رعاية صحية'],
      ['المبلغ المعتمد', 'approved_amount', 'نعم', 'مبلغ رقمي أكبر من صفر'],
      ['العملة', 'currency', 'نعم', 'ILS | USD | JOD | EGP'],
      ['اسم المشروع أو الدفعة', 'program_name', 'لا', 'اسم المشروع المخصص للمساعدة'],
      ['الحالة الأولية', 'status', 'لا', 'مسجل | قيد المراجعة | مستحق'],
      ['ملاحظات', 'notes', 'لا', 'ملاحظات إدارية داخلية'],
      ['المرجع الخارجي', 'reference_no', 'لا', 'رقم المرجع من الجهة الممولة إن وجد'],
    ];
    const wsGuide = XLSX.utils.aoa_to_sheet(guideRows);
    wsGuide['!cols'] = [{ wch: 24 }, { wch: 20 }, { wch: 10 }, { wch: 52 }];
    XLSX.utils.book_append_sheet(wb, wsGuide, 'دليل الحقول والتعليمات');

    return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  }

  public processBeneficiariesExcelImport(params: {
    fileBase64: string;
    programId?: string;
    commit: boolean;
    actorUid: string;
    actorRole: string;
  }): ExcelImportReport {
    const buffer = Buffer.from(params.fileBase64, 'base64');
    const wb = XLSX.read(buffer, { type: 'buffer', raw: false });
    const firstSheetName = wb.SheetNames[0];
    if (!firstSheetName) throw new Error('ملف Excel فارغ ولا يحتوي على أوراق عمل.');
    const sheet = wb.Sheets[firstSheetName];
    const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });

    const batchId = `IMP-${Date.now()}`;
    const seenIds = new Set<string>();
    const seenPhones = new Set<string>();

    const dbIdMap = new Map<string, { fullName: string; phone: string }>();
    const dbPhoneSet = new Set<string>();
    for (const b of this.state.beneficiaries) {
      dbIdMap.set(b.nationalIdNormalized, { fullName: b.fullNameQuad, phone: b.phoneE164 });
      dbPhoneSet.add(b.phoneE164);
    }
    for (const c of this.state.citizens) {
      if (!dbIdMap.has(c.nationalIdNormalized)) {
        dbIdMap.set(c.nationalIdNormalized, { fullName: c.fullNameQuad, phone: c.phoneE164 });
      }
      dbPhoneSet.add(c.phoneE164);
    }

    const report: ExcelImportReport = {
      batchId,
      totalRows: rawRows.length,
      validCount: 0,
      duplicateInFileCount: 0,
      duplicateDbCount: 0,
      needsReviewCount: 0,
      rejectedCount: 0,
      committedCount: 0,
      rows: [],
    };

    rawRows.forEach((raw, idx) => {
      const rowNumber = idx + 2;
      const fullNameQuad = String(raw['الاسم الرباعي الكامل'] ?? raw['full_name_quad'] ?? '').trim();
      const rawId = String(raw['رقم الهوية'] ?? raw['national_id'] ?? '').trim();
      const rawPhone = String(raw['رقم الجوال'] ?? raw['phone'] ?? '').trim();
      const governorate = String(raw['المحافظة'] ?? raw['governorate'] ?? '').trim();
      const address = String(raw['العنوان / المنطقة'] ?? raw['address'] ?? '').trim();
      const familySize = Math.max(1, parseInt(String(raw['عدد أفراد الأسرة'] ?? raw['family_size'] ?? '1'), 10) || 1);
      const aidType = String(raw['نوع المساعدة'] ?? raw['aid_type'] ?? 'مساعدة نقدية').trim();
      const amountVal = Number(toAsciiDigits(String(raw['المبلغ المعتمد'] ?? raw['approved_amount'] ?? '0')));
      const currencyRaw = String(raw['العملة'] ?? raw['currency'] ?? 'ILS').trim().toUpperCase();
      const currency: V2Currency = SUPPORTED_V2_CURRENCIES.includes(currencyRaw as V2Currency)
        ? (currencyRaw as V2Currency)
        : 'ILS';
      const approvedAmountMinor = Math.round((Number.isFinite(amountVal) ? amountVal : 0) * minorMultiplier(currency));
      const programName = String(raw['اسم المشروع أو الدفعة'] ?? raw['program_name'] ?? '').trim();
      const notes = String(raw['ملاحظات'] ?? raw['notes'] ?? '').trim();
      const referenceNo = String(raw['المرجع الخارجي'] ?? raw['reference_no'] ?? '').trim();

      // Skip obvious template example row safely? No — flag clearly if missing data
      if (!fullNameQuad || !rawId || !rawPhone || approvedAmountMinor <= 0) {
        report.rejectedCount++;
        report.rows.push({
          rowNumber, fullNameQuad, nationalIdNormalized: rawId, phoneE164: rawPhone, aidType, currency,
          approvedAmountMinor, governorate, address, familySize, programName, referenceNo, notes,
          verdict: 'REJECTED', reasonAr: 'حقول أساسية مفقودة أو مبلغ غير صالح',
        });
        return;
      }

      let nid = '';
      let phone = '';
      try {
        nid = normalizeNationalId(rawId);
        phone = normalizePhoneE164V2(rawPhone);
      } catch (err) {
        report.rejectedCount++;
        report.rows.push({
          rowNumber, fullNameQuad, nationalIdNormalized: rawId, phoneE164: rawPhone, aidType, currency,
          approvedAmountMinor, governorate, address, familySize, programName, referenceNo, notes,
          verdict: 'REJECTED', reasonAr: err instanceof Error ? err.message : 'صيغة هوية أو جوال غير صالحة',
        });
        return;
      }

      if (seenIds.has(nid) || seenPhones.has(phone)) {
        report.duplicateInFileCount++;
        report.rows.push({
          rowNumber, fullNameQuad, nationalIdNormalized: nid, phoneE164: phone, aidType, currency,
          approvedAmountMinor, governorate, address, familySize, programName, referenceNo, notes,
          verdict: 'DUPLICATE_IN_FILE', reasonAr: 'رقم الهوية أو الجوال مكرر داخل ملف Excel نفسه',
        });
        return;
      }
      seenIds.add(nid);
      seenPhones.add(phone);

      const existingById = dbIdMap.get(nid);
      if (existingById) {
        const mismatch = existingById.phone !== phone || existingById.fullName !== fullNameQuad;
        if (mismatch) {
          report.needsReviewCount++;
          report.rows.push({
            rowNumber, fullNameQuad, nationalIdNormalized: nid, phoneE164: phone, aidType, currency,
            approvedAmountMinor, governorate, address, familySize, programName, referenceNo, notes,
            verdict: 'NEEDS_REVIEW',
            reasonAr: 'رقم الهوية موجود مسبقاً لكن مع اختلاف الاسم أو رقم الجوال (لن يتم الكتابة فوق البيانات)',
          });
        } else {
          report.duplicateDbCount++;
          report.rows.push({
            rowNumber, fullNameQuad, nationalIdNormalized: nid, phoneE164: phone, aidType, currency,
            approvedAmountMinor, governorate, address, familySize, programName, referenceNo, notes,
            verdict: 'DUPLICATE_DB', reasonAr: 'المستفيد مسجل مسبقاً في قاعدة البيانات',
          });
        }
        return;
      }

      if (dbPhoneSet.has(phone)) {
        report.duplicateDbCount++;
        report.rows.push({
          rowNumber, fullNameQuad, nationalIdNormalized: nid, phoneE164: phone, aidType, currency,
          approvedAmountMinor, governorate, address, familySize, programName, referenceNo, notes,
          verdict: 'DUPLICATE_DB', reasonAr: 'رقم الجوال مسجل مسبقاً لمستفيد أو مواطن آخر',
        });
        return;
      }

      report.validCount++;
      const rowRes: ExcelImportRowResult = {
        rowNumber, fullNameQuad, nationalIdNormalized: nid, phoneE164: phone, aidType, currency,
        approvedAmountMinor, governorate, address, familySize, programName, referenceNo, notes,
        verdict: 'VALID', reasonAr: 'جاهز للاستيراد',
      };
      report.rows.push(rowRes);

      if (params.commit) {
        const now = new Date().toISOString();
        const ben: NabdBeneficiary = {
          id: `ben_${crypto.randomUUID().slice(0, 12)}`,
          programId: params.programId,
          fullNameQuad,
          nationalIdRaw: rawId,
          nationalIdNormalized: nid,
          phoneRaw: rawPhone,
          phoneE164: phone,
          governorate: governorate || undefined,
          address: address || undefined,
          familySize,
          aidType,
          approvedAmountMinor,
          currency,
          programName: programName || undefined,
          referenceNo: referenceNo || undefined,
          notes: notes || undefined,
          status: 'REGISTERED',
          importBatchId: batchId,
          createdAt: now,
          updatedAt: now,
        };
        this.state.beneficiaries.unshift(ben);
        dbIdMap.set(nid, { fullName: fullNameQuad, phone });
        dbPhoneSet.add(phone);
        report.committedCount++;
      }
    });

    if (params.commit) {
      this.logAudit(
        params.actorUid,
        params.actorRole,
        'EXCEL_BENEFICIARIES_IMPORTED',
        'IMPORT_BATCH',
        batchId,
        `استيراد ${report.committedCount}/${report.totalRows} سجل مستفيد (مكرر ملف: ${report.duplicateInFileCount}، مكرر قاعدة: ${report.duplicateDbCount})`
      );
      this.saveToDisk();
    }
    return report;
  }

  public updateBeneficiaryStatus(beneficiaryId: string, status: BeneficiaryStatus, actorUid: string, actorRole: string): NabdBeneficiary {
    const ben = this.state.beneficiaries.find((b) => b.id === beneficiaryId);
    if (!ben) throw new Error('المستفيد غير موجود.');
    if (status === 'DISBURSED') {
      throw new Error('لا يمكن تحويل الحالة إلى «تم الصرف» يدوياً — استخدم عملية الصرف الفعلي المرتبطة بالدفتر.');
    }
    ben.status = status;
    ben.updatedAt = new Date().toISOString();
    this.logAudit(actorUid, actorRole, 'BENEFICIARY_STATUS_UPDATED', 'BENEFICIARY', ben.id, `تحديث الحالة إلى ${status}`);
    this.saveToDisk();
    return ben;
  }

  public disburseAidToBeneficiary(params: {
    programId: string;
    beneficiaryId: string;
    actorUid: string;
    actorRole: string;
  }): NabdAidDisbursement {
    const program = this.state.aidPrograms.find((p) => p.id === params.programId);
    if (!program) throw new Error('برنامج المساعدة غير موجود.');
    const ben = this.state.beneficiaries.find((b) => b.id === params.beneficiaryId);
    if (!ben) throw new Error('المستفيد غير موجود.');
    // Strict double-disbursement block (checked first so already-paid beneficiaries get explicit duplicate error)
    if (this.state.aidDisbursements.some((d) => d.programId === program.id && d.beneficiaryId === ben.id)) {
      throw new Error('تم صرف هذه المساعدة لهذا المستفيد مسبقاً — يُمنع الصرف المكرر لنفس المشروع.');
    }
    if (ben.status !== 'APPROVED' && ben.status !== 'ELIGIBLE') {
      throw new Error('المستفيد يجب أن يكون معتمداً قبل الصرف الفعلي (الموافقة وحدها لا تضيف رصيداً).');
    }

    const amountMinor = ben.approvedAmountMinor || program.defaultAmountMinor;
    if (program.budgetTotalMinor > 0 && program.budgetDisbursedMinor + amountMinor > program.budgetTotalMinor) {
      throw new Error('ميزانية برنامج المساعدة المتبقية غير كافية لإتمام الصرف.');
    }

    // Resolve or link citizen wallet
    let citizen = this.state.citizens.find((c) => c.nationalIdNormalized === ben.nationalIdNormalized);
    if (!citizen) {
      citizen = this.createCitizen({
        fullNameQuad: ben.fullNameQuad,
        nationalId: ben.nationalIdNormalized,
        phone: ben.phoneE164,
        governorate: ben.governorate,
        address: ben.address,
        actorUid: params.actorUid,
        actorRole: params.actorRole,
      });
    }
    ben.citizenId = citizen.id;
    citizen.hasActiveAid = true;

    const tx = this.depositToCitizen({
      citizenId: citizen.id,
      currency: program.currency,
      amountMinor,
      opType: 'AID_DISBURSEMENT',
      descriptionAr: `صرف مساعدة: ${program.nameAr} (${ben.aidType})`,
      actorUid: params.actorUid,
      actorRole: params.actorRole,
    });

    program.budgetDisbursedMinor += amountMinor;
    ben.status = 'DISBURSED';
    ben.updatedAt = new Date().toISOString();

    const disb: NabdAidDisbursement = {
      id: `dis_${crypto.randomUUID().slice(0, 12)}`,
      programId: program.id,
      beneficiaryId: ben.id,
      citizenId: citizen.id,
      amountMinor,
      currency: program.currency,
      ledgerReference: tx.referenceNo,
      disbursedByUid: params.actorUid,
      disbursedAt: new Date().toISOString(),
    };
    this.state.aidDisbursements.unshift(disb);
    this.logAudit(params.actorUid, params.actorRole, 'AID_DISBURSED', 'AID_DISBURSEMENT', disb.id, `${ben.fullNameQuad}: ${formatMinorV2(amountMinor, program.currency)} (${tx.referenceNo})`);
    this.saveToDisk();
    return disb;
  }

  // ---------------------------------------------------------------------------
  // G. Official Account Statements + PDFKit + Transparent Stamp + QR Verify
  // ---------------------------------------------------------------------------
  public generateStatement(params: {
    citizenId: string;
    currency: V2Currency;
    dateFrom: string;
    dateTo: string;
    opTypeFilter?: string;
    statusFilter?: string;
    mode?: 'SUMMARY' | 'DETAILED';
    includeStamp?: boolean;
    includeSignature?: boolean;
    actorUid: string;
  }): NabdStatement {
    const citizen = this.getCitizenById(params.citizenId);
    if (!citizen) throw new Error('ملف المواطن غير موجود.');

    const fromIso = `${params.dateFrom}T00:00:00.000Z`;
    const toIso = `${params.dateTo}T23:59:59.999Z`;

    // Strictly single-currency chronological ledger rows
    const allForCurrency = this.state.ledgerTxs
      .filter((t) => t.citizenId === citizen.id && t.currency === params.currency)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

    let openingMinor = 0;
    const inPeriod: NabdLedgerTx[] = [];
    for (const t of allForCurrency) {
      if (t.status !== 'COMPLETED' && (!params.statusFilter || params.statusFilter === 'ALL')) {
        if (t.createdAt >= fromIso && t.createdAt <= toIso) inPeriod.push(t);
        continue;
      }
      if (t.createdAt < fromIso) {
        openingMinor += t.direction === 'CREDIT' ? t.netMinor : -t.netMinor;
      } else if (t.createdAt <= toIso) {
        inPeriod.push(t);
      }
    }

    const filtered = inPeriod.filter((t) => {
      if (params.opTypeFilter && params.opTypeFilter !== 'ALL' && t.opType !== params.opTypeFilter) return false;
      if (params.statusFilter && params.statusFilter !== 'ALL' && t.status !== params.statusFilter) return false;
      return true;
    });

    let running = openingMinor;
    let totalCreditMinor = 0;
    let totalDebitMinor = 0;
    const rows: NabdStatementRow[] = filtered.map((t) => {
      const creditMinor = t.direction === 'CREDIT' && t.status === 'COMPLETED' ? t.netMinor : 0;
      const debitMinor = t.direction === 'DEBIT' && t.status === 'COMPLETED' ? t.netMinor : 0;
      totalCreditMinor += creditMinor;
      totalDebitMinor += debitMinor;
      running += creditMinor - debitMinor;
      return {
        date: t.createdAt,
        referenceNo: t.referenceNo,
        descriptionAr: t.descriptionAr,
        creditMinor,
        debitMinor,
        balanceMinor: running,
        status: t.status,
        opType: t.opType,
      };
    });

    const closingMinor = openingMinor + totalCreditMinor - totalDebitMinor;
    const statementNumber = `STMT-${new Date().getFullYear()}-${crypto.randomInt(100000, 999999)}`;
    const verificationCode = `NCV-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

    const stmt: NabdStatement = {
      id: `stm_${crypto.randomUUID().slice(0, 12)}`,
      statementNumber,
      verificationCode,
      citizenId: citizen.id,
      userId: citizen.userId,
      fullNameQuad: citizen.fullNameQuad,
      walletNumber: citizen.walletNumber,
      phoneMasked: maskPhoneV2(citizen.phoneE164),
      currency: params.currency,
      dateFrom: params.dateFrom,
      dateTo: params.dateTo,
      openingMinor,
      totalCreditMinor,
      totalDebitMinor,
      closingMinor,
      txCount: rows.length,
      mode: params.mode || 'DETAILED',
      includeStamp: params.includeStamp !== false,
      includeSignature: params.includeSignature !== false,
      rows,
      issuedByUid: params.actorUid,
      issuedAt: new Date().toISOString(),
    };

    this.state.statements.unshift(stmt);
    this.state.documents.unshift({
      id: `doc_${crypto.randomUUID().slice(0, 10)}`,
      citizenId: citizen.id,
      docType: 'ACCOUNT_STATEMENT',
      titleAr: `كشف حساب رسمي (${params.currency}) ${params.dateFrom} - ${params.dateTo}`,
      referenceNo: statementNumber,
      fileMime: 'application/pdf',
      storagePath: `/api/nabd/v2/statements/${stmt.id}/pdf`,
      uploadedByUid: params.actorUid,
      visibleToCitizen: true,
      createdAt: stmt.issuedAt,
    });
    this.saveToDisk();
    return stmt;
  }

  public getStatementById(id: string): NabdStatement | undefined {
    return this.state.statements.find((s) => s.id === id);
  }

  public listStatementsForCitizen(citizenId: string): NabdStatement[] {
    return this.state.statements.filter((s) => s.citizenId === citizenId);
  }

  public verifyStatementByCode(code: string) {
    const stmt = this.state.statements.find((s) => s.verificationCode.toUpperCase() === code.trim().toUpperCase());
    if (!stmt) return null;
    return {
      valid: true,
      statementNumber: stmt.statementNumber,
      verificationCode: stmt.verificationCode,
      walletNumber: stmt.walletNumber,
      currency: stmt.currency,
      dateFrom: stmt.dateFrom,
      dateTo: stmt.dateTo,
      openingMinor: stmt.openingMinor,
      totalCreditMinor: stmt.totalCreditMinor,
      totalDebitMinor: stmt.totalDebitMinor,
      closingMinor: stmt.closingMinor,
      txCount: stmt.txCount,
      issuedAt: stmt.issuedAt,
      issuer: 'NABD CASH – نبض كاش',
    };
  }

  public async buildStatementPdfBuffer(statementId: string): Promise<Buffer> {
    const stmt = this.getStatementById(statementId);
    if (!stmt) throw new Error('كشف الحساب غير موجود.');

    const qrPayload = `NABD-CASH-VERIFY:${stmt.verificationCode}|STMT:${stmt.statementNumber}|WALLET:${stmt.walletNumber}|CLOSING:${formatMinorV2(stmt.closingMinor, stmt.currency)}`;
    const qrDataUrl = await QRCode.toDataURL(qrPayload, { margin: 1, width: 120 });
    const qrBuf = Buffer.from(qrDataUrl.split(',')[1], 'base64');

    const logoDiskPath = path.resolve(process.cwd(), 'public', 'assets', 'aistudio', '57057648-4e48-483b-a9a9-7118a9d07e13_031836c8.png');
    const branding = this.state.branding;

    return new Promise((resolve, reject) => {
      const doc = new PDFDocument({ size: 'A4', margin: 40, info: { Title: `Account Statement - ${stmt.statementNumber}`, Author: 'NABD CASH' } });
      const chunks: Buffer[] = [];
      doc.on('data', (c) => chunks.push(c as Buffer));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      // Royal Purple Header Bar
      doc.rect(0, 0, doc.page.width, 86).fill('#5B21B6');
      if (fs.existsSync(logoDiskPath)) {
        try {
          doc.image(logoDiskPath, 40, 14, { width: 58, height: 58, fit: [58, 58] });
        } catch {
          // Ignore image load issue
        }
      }
      doc.fillColor('#FFFFFF').fontSize(20).text('NABD CASH', 112, 22);
      doc.fillColor('#BAE6FD').fontSize(10).text('OFFICIAL ACCOUNT STATEMENT | كشف حساب عميل', 112, 46);
      doc.fillColor('#FFFFFF').fontSize(9).text(`Statement #: ${stmt.statementNumber}`, 360, 26, { align: 'right', width: 195 });
      doc.fillColor('#E0E7FF').fontSize(8.5).text(`Issued: ${stmt.issuedAt.slice(0, 19).replace('T', ' ')} UTC`, 360, 42, { align: 'right', width: 195 });
      doc.fillColor('#7DD3FC').fontSize(8.5).text(`Verify Code: ${stmt.verificationCode}`, 360, 56, { align: 'right', width: 195 });

      // Customer Information Card
      doc.roundedRect(40, 102, 515, 86, 8).fillAndStroke('#F8FAFC', '#E2E8F0');
      doc.fillColor('#1E293B').fontSize(10).text(`Account Holder: ${stmt.fullNameQuad}`, 54, 114);
      doc.text(`Wallet Number: ${stmt.walletNumber}`, 54, 132);
      doc.text(`Phone: ${stmt.phoneMasked}`, 54, 150);
      doc.text(`Currency: ${stmt.currency}`, 330, 114);
      doc.text(`Period: ${stmt.dateFrom}  to  ${stmt.dateTo}`, 330, 132);
      doc.text(`Transactions: ${stmt.txCount} (${stmt.mode})`, 330, 150);

      // Summary Boxes (Single Currency Strict Reconciliation)
      const boxY = 200;
      const boxW = 122;
      const summaryItems = [
        { label: 'Opening Balance', val: formatMinorV2(stmt.openingMinor, stmt.currency), color: '#334155' },
        { label: 'Total Credit (+)', val: formatMinorV2(stmt.totalCreditMinor, stmt.currency), color: '#059669' },
        { label: 'Total Debit (-)', val: formatMinorV2(stmt.totalDebitMinor, stmt.currency), color: '#DC2626' },
        { label: 'Closing Balance', val: formatMinorV2(stmt.closingMinor, stmt.currency), color: '#5B21B6' },
      ];
      summaryItems.forEach((item, idx) => {
        const bx = 40 + idx * (boxW + 9);
        doc.roundedRect(bx, boxY, boxW, 48, 6).fillAndStroke('#FFFFFF', '#CBD5E1');
        doc.fillColor('#64748B').fontSize(8).text(item.label, bx + 8, boxY + 9, { width: boxW - 16 });
        doc.fillColor(item.color).fontSize(10.5).text(item.val, bx + 8, boxY + 25, { width: boxW - 16 });
      });

      // Transactions Table Header
      let y = 266;
      doc.rect(40, y, 515, 22).fill('#0F172A');
      doc.fillColor('#FFFFFF').fontSize(8);
      doc.text('Date', 46, y + 7, { width: 70 });
      doc.text('Reference', 118, y + 7, { width: 92 });
      doc.text('Operation', 214, y + 7, { width: 112 });
      doc.text('Credit (+)', 330, y + 7, { width: 72, align: 'right' });
      doc.text('Debit (-)', 406, y + 7, { width: 72, align: 'right' });
      doc.text('Balance', 482, y + 7, { width: 67, align: 'right' });
      y += 24;

      if (stmt.mode === 'DETAILED') {
        if (stmt.rows.length === 0) {
          doc.fillColor('#64748B').fontSize(9).text('No transactions recorded in this period for the selected currency.', 46, y + 10);
          y += 32;
        } else {
          for (const row of stmt.rows.slice(0, 60)) {
            if (y > 670) {
              doc.addPage();
              y = 44;
            }
            doc.rect(40, y - 2, 515, 20).fill('#FFFFFF').stroke('#F1F5F9');
            doc.fillColor('#334155').fontSize(7.5);
            doc.text(row.date.slice(0, 10), 46, y + 4, { width: 70 });
            doc.text(row.referenceNo, 118, y + 4, { width: 92 });
            doc.text(row.opType, 214, y + 4, { width: 112 });
            doc.fillColor('#059669').text(row.creditMinor > 0 ? formatMinorV2(row.creditMinor, stmt.currency) : '-', 330, y + 4, { width: 72, align: 'right' });
            doc.fillColor('#DC2626').text(row.debitMinor > 0 ? formatMinorV2(row.debitMinor, stmt.currency) : '-', 406, y + 4, { width: 72, align: 'right' });
            doc.fillColor('#0F172A').text(formatMinorV2(row.balanceMinor, stmt.currency), 482, y + 4, { width: 67, align: 'right' });
            y += 20;
          }
        }
      } else {
        doc.fillColor('#475569').fontSize(9).text('Summary mode selected — detailed lines omitted.', 46, y + 10);
        y += 32;
      }

      // Stamp, Signature & QR Verification Footer
      if (y > 640) {
        doc.addPage();
        y = 50;
      }
      const footerY = Math.max(y + 28, 675);
      doc.moveTo(40, footerY - 10).lineTo(555, footerY - 10).stroke('#CBD5E1');

      try {
        doc.image(qrBuf, 40, footerY, { width: 76, height: 76 });
      } catch {
        // ignore QR image error
      }
      doc.fillColor('#334155').fontSize(8.5).text('Scan QR to verify authenticity', 124, footerY + 12);
      doc.fillColor('#5B21B6').fontSize(9.5).text(stmt.verificationCode, 124, footerY + 28);
      doc.fillColor('#64748B').fontSize(7.5).text(`Formula: Closing = Opening + Credit - Debit (${formatMinorV2(stmt.closingMinor, stmt.currency)})`, 124, footerY + 46);

      if (stmt.includeStamp && branding.officialStampPngDataUrl && branding.officialStampPngDataUrl.startsWith('data:image/png;base64,')) {
        try {
          const stampBuf = Buffer.from(branding.officialStampPngDataUrl.split(',')[1], 'base64');
          doc.image(stampBuf, 340, footerY - 4, { width: 84, height: 84, fit: [84, 84] });
        } catch {
          // ignore bad stamp png
        }
      } else if (stmt.includeStamp) {
        doc.circle(382, footerY + 38, 34).lineWidth(1.5).strokeColor('#6D28D9').stroke();
        doc.fillColor('#6D28D9').fontSize(7.5).text('NABD CASH', 350, footerY + 29, { width: 64, align: 'center' });
        doc.fillColor('#0EA5E9').fontSize(6.5).text('OFFICIAL', 350, footerY + 41, { width: 64, align: 'center' });
      }

      if (stmt.includeSignature) {
        doc.moveTo(440, footerY + 56).lineTo(550, footerY + 56).stroke('#94A3B8');
        doc.fillColor('#475569').fontSize(7.5).text('Authorized Signature', 440, footerY + 62, { width: 110, align: 'center' });
      }

      doc.end();
    });
  }

  public buildStatementXlsxBuffer(statementId: string): Buffer {
    const stmt = this.getStatementById(statementId);
    if (!stmt) throw new Error('كشف الحساب غير موجود.');
    const wb = XLSX.utils.book_new();
    const header = [
      ['NABD CASH – نبض كاش | كشف حساب عميل'],
      ['رقم الكشف', stmt.statementNumber, 'رمز التحقق', stmt.verificationCode],
      ['العميل', stmt.fullNameQuad, 'رقم المحفظة', stmt.walletNumber],
      ['العملة', stmt.currency, 'الفترة', `${stmt.dateFrom} إلى ${stmt.dateTo}`],
      ['الرصيد الافتتاحي', stmt.openingMinor / minorMultiplier(stmt.currency), 'إجمالي الدائن', stmt.totalCreditMinor / minorMultiplier(stmt.currency)],
      ['إجمالي المدين', stmt.totalDebitMinor / minorMultiplier(stmt.currency), 'الرصيد الختامي', stmt.closingMinor / minorMultiplier(stmt.currency)],
      [],
      ['التاريخ', 'رقم المرجع', 'البيان ووصف الحركة', 'دائن (له/إيداع)', 'مدين (عليه/سحب)', 'الرصيد'],
    ];
    const body = stmt.rows.map((r) => [
      r.date.slice(0, 19).replace('T', ' '),
      r.referenceNo,
      r.descriptionAr,
      r.creditMinor / minorMultiplier(stmt.currency),
      r.debitMinor / minorMultiplier(stmt.currency),
      r.balanceMinor / minorMultiplier(stmt.currency),
    ]);
    const ws = XLSX.utils.aoa_to_sheet([...header, ...body]);
    ws['!cols'] = [{ wch: 20 }, { wch: 20 }, { wch: 42 }, { wch: 16 }, { wch: 16 }, { wch: 16 }];
    XLSX.utils.book_append_sheet(wb, ws, 'كشف الحساب');
    return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  }

  // ---------------------------------------------------------------------------
  // H. Branding, Documents, Reports, Dashboard & Audit Logs
  // ---------------------------------------------------------------------------
  public getBranding(): NabdBrandingSettings {
    return this.state.branding;
  }

  public updateBranding(patch: Partial<NabdBrandingSettings>, actorUid: string, actorRole: string): NabdBrandingSettings {
    if (patch.officialStampPngDataUrl !== undefined && patch.officialStampPngDataUrl !== null) {
      if (!patch.officialStampPngDataUrl.startsWith('data:image/png;base64,')) {
        throw new Error('يجب أن يكون الختم الرسمي بصيغة PNG شفافة (image/png).');
      }
      if (patch.officialStampPngDataUrl.length > 2_000_000) {
        throw new Error('حجم صورة الختم كبير جداً (الحد الأقصى ~1.5MB).');
      }
    }
    this.state.branding = {
      ...this.state.branding,
      ...patch,
      updatedByUid: actorUid,
      updatedAt: new Date().toISOString(),
    };
    this.logAudit(actorUid, actorRole, 'BRANDING_UPDATED', 'SYSTEM', 'default', 'تحديث إعدادات الهوية والختم الرسمي لنبض كاش');
    this.saveToDisk();
    return this.state.branding;
  }

  public listDocuments(citizenId?: string): NabdDocument[] {
    return this.state.documents.filter((d) => !citizenId || d.citizenId === citizenId);
  }

  public addDocument(params: {
    citizenId?: string;
    docType: NabdDocument['docType'];
    titleAr: string;
    referenceNo?: string;
    fileMime: string;
    storagePath: string;
    visibleToCitizen: boolean;
    actorUid: string;
    actorRole: string;
  }): NabdDocument {
    const doc: NabdDocument = {
      id: `doc_${crypto.randomUUID().slice(0, 12)}`,
      citizenId: params.citizenId,
      docType: params.docType,
      titleAr: params.titleAr.trim(),
      referenceNo: params.referenceNo,
      fileMime: params.fileMime,
      storagePath: params.storagePath,
      uploadedByUid: params.actorUid,
      visibleToCitizen: params.visibleToCitizen,
      createdAt: new Date().toISOString(),
    };
    this.state.documents.unshift(doc);
    this.logAudit(params.actorUid, params.actorRole, 'DOCUMENT_ADDED', 'DOCUMENT', doc.id, doc.titleAr);
    this.saveToDisk();
    return doc;
  }

  public getAuditLogs(limit = 200): NabdV2AuditLog[] {
    return this.state.auditLogs.slice(0, limit);
  }

  public getAdminOverview() {
    const citizens = this.state.citizens;
    const totalBalances: Record<V2Currency, number> = defaultZeroBalances();
    for (const c of citizens) {
      for (const cur of SUPPORTED_V2_CURRENCIES) totalBalances[cur] += c.balancesMinor[cur];
    }
    const frozenCount = citizens.filter((c) => c.status === 'FROZEN' || c.status === 'TEMPORARILY_PAUSED').length;
    const activeRestrictionsCount = this.state.restrictions.filter((r) => r.active).length;
    const pendingCardRequests = this.state.virtualCards.filter((k) => k.status === 'REQUESTED').length;
    const totalFeesMinor = this.state.ledgerTxs.reduce((acc, t) => acc + t.feeMinor, 0);
    return {
      totalCitizens: citizens.length,
      activeCitizens: citizens.filter((c) => c.status === 'ACTIVE').length,
      frozenCount,
      disabledOrAnonCount: citizens.filter((c) => c.status === 'DISABLED' || c.status === 'ANONYMIZED').length,
      activeRestrictionsCount,
      totalTransactions: this.state.ledgerTxs.length,
      totalStatements: this.state.statements.length,
      totalVirtualCards: this.state.virtualCards.length,
      pendingCardRequests,
      totalAidPrograms: this.state.aidPrograms.length,
      totalBeneficiaries: this.state.beneficiaries.length,
      totalDisbursements: this.state.aidDisbursements.length,
      totalDocuments: this.state.documents.length,
      totalFeesMinor,
      totalBalancesMinor: totalBalances,
      branding: {
        hasCustomStamp: Boolean(this.state.branding.officialStampPngDataUrl),
        companyNameAr: this.state.branding.companyNameAr,
        supportPhone: this.state.branding.supportPhone,
      },
    };
  }

  public exportReportXlsx(reportType: 'citizens' | 'frozen' | 'beneficiaries' | 'operations' | 'commissions' | 'aid'): Buffer {
    const wb = XLSX.utils.book_new();
    let rows: unknown[][] = [];
    if (reportType === 'citizens' || reportType === 'frozen') {
      const list = reportType === 'frozen'
        ? this.state.citizens.filter((c) => c.status === 'FROZEN' || c.status === 'TEMPORARILY_PAUSED')
        : this.state.citizens;
      rows = [
        ['الرمز', 'المحفظة', 'الاسم الرباعي', 'رقم الهوية', 'الجوال', 'الحالة', 'ILS', 'USD', 'JOD', 'EGP', 'تاريخ التسجيل'],
        ...list.map((c) => [
          c.customerCode, c.walletNumber, c.fullNameQuad, c.nationalIdNormalized, c.phoneE164, c.status,
          c.balancesMinor.ILS / 100, c.balancesMinor.USD / 100, c.balancesMinor.JOD / 1000, c.balancesMinor.EGP / 100,
          c.registeredAt,
        ]),
      ];
    } else if (reportType === 'beneficiaries') {
      rows = [
        ['الاسم', 'الهوية', 'الجوال', 'المحافظة', 'نوع المساعدة', 'المبلغ', 'العملة', 'الحالة', 'المشروع'],
        ...this.state.beneficiaries.map((b) => [
          b.fullNameQuad, b.nationalIdNormalized, b.phoneE164, b.governorate || '', b.aidType,
          b.approvedAmountMinor / minorMultiplier(b.currency), b.currency, b.status, b.programName || '',
        ]),
      ];
    } else if (reportType === 'aid') {
      rows = [
        ['رمز البرنامج', 'الاسم', 'النوع', 'العملة', 'الميزانية', 'المصروف', 'المصدر'],
        ...this.state.aidPrograms.map((p) => [
          p.programCode, p.nameAr, p.aidType, p.currency,
          p.budgetTotalMinor / minorMultiplier(p.currency),
          p.budgetDisbursedMinor / minorMultiplier(p.currency),
          p.fundingSource,
        ]),
      ];
    } else if (reportType === 'commissions') {
      rows = [
        ['الرمز', 'نوع العملية', 'العملة', 'نسبة %', 'مبلغ ثابت', 'الحد الأدنى', 'الحد الأقصى', 'مفعل'],
        ...this.state.feeRules.map((r) => [
          r.ruleCode, r.opType, r.currency, r.percentBps / 100,
          r.fixedMinor / minorMultiplier(r.currency), r.minMinor / minorMultiplier(r.currency),
          r.maxMinor !== undefined ? r.maxMinor / minorMultiplier(r.currency) : '', r.active ? 'نعم' : 'لا',
        ]),
      ];
    } else {
      rows = [
        ['المرجع', 'المحفظة', 'النوع', 'الاتجاه', 'المبلغ', 'الرسوم', 'العملة', 'الحالة', 'الوصف', 'التاريخ'],
        ...this.state.ledgerTxs.map((t) => [
          t.referenceNo, t.walletNumber, t.opType, t.direction,
          t.amountMinor / minorMultiplier(t.currency), t.feeMinor / minorMultiplier(t.currency),
          t.currency, t.status, t.descriptionAr, t.createdAt,
        ]),
      ];
    }
    const ws = XLSX.utils.aoa_to_sheet(rows);
    XLSX.utils.book_append_sheet(wb, ws, reportType.toUpperCase());
    return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  }

  public getAllLedgerTransactions(limit = 300): NabdLedgerTx[] {
    return this.state.ledgerTxs.slice(0, limit);
  }
}

export const defaultNabdV2Engine = new NabdV2Engine();
