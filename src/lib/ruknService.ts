import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  increment,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  Timestamp,
} from 'firebase/firestore';
import {
  AdminRole,
  AidPolicy,
  Currency,
  KycStatus,
  WithdrawalStatus,
  calculateFxQuote,
  calculateTransferFee,
  formatMinorUnits,
  generateReferenceNumber,
  maskPhone,
  normalizePhoneE164,
  sha256Hex,
  validateAidOperation,
  verifyDoubleEntryBalance,
} from './ledgerEngine';
import { isSafeDataImageUrl } from './imageUtils';
import {
  ConfirmedTransactionReceipt,
  ReceiptTxType,
  isReceiptEligibleForSuccessModal,
  maskSensitiveIdentifier,
} from './receiptPdf';
import {
  DEFAULT_SMS_TEMPLATES,
  SMS_OPERATION_META,
  SMS_TEMPLATE_VARIABLES,
  SmsDeliveryLifecycleStatus,
  SmsTemplateOperationType,
  SmsTemplateVariables,
  canDeleteSmsTemplate,
  extractTemplateVariables,
  formatArabicSmsDate,
  getFinancialStatusMeta,
  getSmsDeliveryStatusMeta,
  renderSmsTemplate,
  resolveTemplateForOperation,
} from './smsTemplateEngine';
import { OperationType, auth, db, getAuthHeaders, handleFirestoreError } from './firebase';
import { ApiHttpError, createApiHttpErrorFromPayload, parseApiJson } from './httpClient';
import { CURRENT_APP_VERSION, CURRENT_VERSION_CODE, DEFAULT_APP_RELEASE_POLICY, DEFAULT_GITHUB_REPO_URL } from './appVersion';

export type { SmsTemplateOperationType, SmsDeliveryLifecycleStatus, SmsTemplateVariables };
export {
  DEFAULT_SMS_TEMPLATES,
  SMS_OPERATION_META,
  SMS_TEMPLATE_VARIABLES,
  canDeleteSmsTemplate,
  extractTemplateVariables,
  formatArabicSmsDate,
  getFinancialStatusMeta,
  getSmsDeliveryStatusMeta,
  renderSmsTemplate,
  resolveTemplateForOperation,
};

export interface CustomerAccountDoc {
  uid: string;
  username: string;
  displayName: string;
  accountNumber: string;
  walletNumber: string;
  kycStatus: KycStatus;
  pinHash?: string;
  pinAttempts?: number;
  smsSubscriptionConsent: boolean;
  balanceInSmsConsent: boolean;
  preferredCurrency: Currency;
  preferredLang: 'ar' | 'en';
  dailyTransferLimitMinor?: number;
  monthlyTransferLimitMinor?: number;
  frozenReason?: string;
  activeSessionVersion?: number;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface CustomerPrivateProfileDoc {
  uid: string;
  firstName: string;
  fatherName: string;
  grandfatherName?: string;
  familyName: string;
  fullName: string;
  firstNameEn?: string;
  fatherNameEn?: string;
  grandfatherNameEn?: string;
  familyNameEn?: string;
  fullNameEn?: string;
  nationalId: string;
  birthDate: string;
  gender: 'MALE' | 'FEMALE';
  nationality?: string;
  placeOfBirth?: string;
  maritalStatus?: 'SINGLE' | 'MARRIED' | 'DIVORCED' | 'WIDOWED';
  city: string;
  district?: string;
  address?: string;
  phoneE164: string;
  phoneVerified: boolean;
  country?: 'PS' | 'EG';
  telecomOperator?: 'JAWWAL' | 'OOREDOO' | 'VODAFONE_EG' | 'ORANGE_EG' | 'ETISALAT_EG' | 'WE_EG' | 'OTHER';
  employmentStatus?: 'EMPLOYED' | 'SELF_EMPLOYED' | 'BUSINESS_OWNER' | 'STUDENT' | 'UNEMPLOYED' | 'RETIRED';
  occupation?: string;
  employerName?: string;
  sourceOfIncome?: string;
  email?: string;
  idFrontUploaded?: boolean;
  idBackUploaded?: boolean;
  selfieUploaded?: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface WalletDoc {
  walletId: string;
  uid: string;
  accountNumber: string;
  walletNumber: string;
  currency: Currency;
  personalAvailableMinor: number;
  personalReservedMinor: number;
  personalPendingMinor: number;
  aidAvailableMinor: number;
  aidRestrictedMinor: number;
  aidReservedMinor: number;
  status: 'ACTIVE' | 'FROZEN' | 'RESTRICTED';
  lastTxId?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface LedgerTransactionDoc {
  txId: string;
  referenceNumber: string;
  idempotencyKey: string;
  type:
    | 'P2P_TRANSFER'
    | 'AID_TRANSFER'
    | 'CASH_WITHDRAWAL'
    | 'DEPOSIT'
    | 'MERCHANT_PAYMENT'
    | 'BILL_PAYMENT'
    | 'SUBSCRIPTION_FEE'
    | 'CORPORATE_DISBURSEMENT'
    | 'FX_EXCHANGE'
    | 'EXTERNAL_API_TRANSFER'
    | 'REVERSAL';
  currency: Currency;
  senderUid: string;
  recipientUid: string;
  senderName?: string;
  recipientName?: string;
  amountMinor: number;
  feeMinor: number;
  totalDebitMinor: number;
  feeRuleSnapshot?: string;
  fundingSourceId?: string;
  aidProgramId?: string;
  lineageClassification: 'PERSONAL' | 'AID_RESTRICTED' | 'CORPORATE';
  status:
    | 'CREATED'
    | 'PENDING'
    | 'RESERVED'
    | 'APPROVED'
    | 'POSTED'
    | 'CASH_PAID'
    | 'SETTLED'
    | 'CANCELLED'
    | 'EXPIRED'
    | 'REVERSED'
    | 'DISPUTED';
  reversalOfTxId?: string;
  note?: string;
  senderBalanceBeforeMinor?: number;
  senderBalanceAfterMinor?: number;
  recipientBalanceBeforeMinor?: number;
  recipientBalanceAfterMinor?: number;
  senderSmsMsgId?: string;
  recipientSmsMsgId?: string;
  senderSmsStatus?: SmsDeliveryLifecycleStatus;
  recipientSmsStatus?: SmsDeliveryLifecycleStatus;
  senderSmsError?: string;
  recipientSmsError?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface LedgerEntryDoc {
  entryId: string;
  txId: string;
  referenceNumber: string;
  uid: string;
  accountCode: string;
  direction: 'DEBIT' | 'CREDIT';
  currency: Currency;
  amountMinor: number;
  balanceAfterMinor: number;
  fundingSourceId?: string;
  createdAt?: Timestamp;
}

export interface SystemConfigDoc {
  systemName: string;
  supportWhatsapp: string;
  globalTransfersEnabled: boolean;
  globalDepositsEnabled: boolean;
  globalWithdrawalsEnabled: boolean;
  globalMerchantPaymentsEnabled: boolean;
  globalAidTransfersEnabled: boolean;
  globalCustomerRegistrationEnabled: boolean;
  maintenanceMode: boolean;
  over3000IlsFlatFeeMinor: number;
  monthlySmsFeeIlsMinor: number;
  fxUsdToIls?: number;
  fxJodToIls?: number;
  fxEgpToIls?: number;
  fxSpreadBps?: number;
  globalFxEnabled?: boolean;
  latestAppVersion: string;
  minAppVersion: string;
  latestVersionCode?: number;
  minVersionCode?: number;
  forceUpdateEnabled?: boolean;
  apkDownloadUrl?: string;
  githubRepoUrl?: string;
  githubReleaseTag?: string;
  apkSha256?: string;
  releaseNotesAr?: string;
  releaseNotesEn?: string;
  updatedBy?: string;
  updatedAt?: Timestamp;
}

export interface IntegrationProviderDoc {
  providerId: string;
  name: string;
  serviceType:
    | 'SMS'
    | 'KYC'
    | 'OTP'
    | 'PAYMENT'
    | 'DEPOSIT'
    | 'WITHDRAWAL'
    | 'BANK'
    | 'CURRENCY'
    | 'BILLING'
    | 'NOTIFICATIONS';
  environment: 'SANDBOX' | 'PRODUCTION';
  baseUrl?: string;
  senderName?: string;
  hasCredentials: boolean;
  enabled: boolean;
  connectionStatus: 'CONNECTED' | 'DISCONNECTED' | 'ERROR' | 'UNCONFIGURED';
  priority: number;
  lastError?: string;
}

export interface CorporateAccountDoc {
  commissionRevenueIlsMinor: number;
  subscriptionRevenueIlsMinor: number;
  serviceRevenueIlsMinor: number;
  operatingBalanceIlsMinor: number;
  expensesIlsMinor: number;
  merchantPayablesIlsMinor: number;
  agentPayablesIlsMinor: number;
  pendingEscrowIlsMinor: number;
}

export interface KycCaseDoc {
  caseId: string;
  uid: string;
  fullName: string;
  nationalIdLast4?: string;
  city?: string;
  status: KycStatus;
  reviewerUid?: string;
  reviewerNote?: string;
  rejectionReason?: string;
  requestedCorrection?: string;
  decisionReasonCode?: string;
  checklistSummary?: string;
  hasMediaImages?: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface KycMediaBundleDoc {
  uid: string;
  idFrontDataUrl: string;
  idBackDataUrl: string;
  selfieDataUrl: string;
  idFrontMeta?: string;
  idBackMeta?: string;
  selfieMeta?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface PaymentRequestDoc {
  reqId: string;
  referenceCode: string;
  requesterUid: string;
  requesterName: string;
  requesterAccountNumber: string;
  payerUid?: string;
  payerAccountNumber?: string;
  currency: Currency;
  amountMinor: number;
  title: string;
  note?: string;
  status: 'PENDING' | 'PAID' | 'DECLINED' | 'CANCELLED';
  settledTxRef?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type ExternalWalletAuthMode =
  | 'BEARER'
  | 'API_KEY_HEADER'
  | 'HMAC_SHA256'
  | 'PALPAY_V1'
  | 'JAWWALPAY_MPAY';

export interface ExternalWalletRailDoc {
  railId: string;
  walletName: string;
  walletCode: string;
  apiEndpoint: string;
  verifyEndpoint?: string;
  authMode: ExternalWalletAuthMode;
  headerName?: string;
  supportedCurrencies: Currency[];
  feeMinor: number;
  enabled: boolean;
  connectionStatus: 'CONNECTED' | 'ERROR' | 'UNCONFIGURED';
  hasCredentials: boolean;
  lastHttpStatus?: number;
  lastLatencyMs?: number;
  lastError?: string;
  lastCheckedAt?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ExternalTransferDoc {
  transferId: string;
  referenceNumber: string;
  uid: string;
  senderName: string;
  senderAccountNumber: string;
  railId: string;
  walletName: string;
  recipientIdentifier: string;
  recipientLabel?: string;
  currency: Currency;
  amountMinor: number;
  feeMinor: number;
  totalDebitMinor: number;
  status: 'DISPATCHING' | 'SETTLED' | 'FAILED';
  note?: string;
  externalTxId?: string;
  httpStatus?: number;
  latencyMs?: number;
  apiError?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface SecurityEventDoc {
  eventId: string;
  uid?: string;
  actorEmail?: string;
  eventType:
    | 'LOGIN_SUCCESS'
    | 'LOGIN_FAILED'
    | 'OTP_LOCKED'
    | 'RATE_LIMITED'
    | 'SESSION_REVOKED'
    | 'TWO_FA_ENABLED'
    | 'TWO_FA_FAILED'
    | 'CSRF_BLOCKED'
    | 'BACKUP_VERIFIED'
    | 'SECRET_ROTATED';
  severity: 'INFO' | 'WARN' | 'HIGH' | 'CRITICAL';
  ipMasked?: string;
  summary: string;
  createdAt?: Timestamp;
}

export interface UserSessionDoc {
  sessionId: string;
  uid: string;
  email: string;
  deviceLabel: string;
  browserFamily: string;
  osFamily: string;
  ipMasked?: string;
  sessionVersion: number;
  status: 'ACTIVE' | 'REVOKED' | 'EXPIRED';
  lastActiveAt?: Timestamp;
  createdAt?: Timestamp;
}

export interface ApprovalRequestDoc {
  approvalId: string;
  actionType:
    | 'CUSTOMER_FREEZE'
    | 'CUSTOMER_LIMIT_CHANGE'
    | 'LARGE_TRANSFER'
    | 'REVERSAL_APPROVAL'
    | 'PROVIDER_ACTIVATION'
    | 'CONFIG_CHANGE';
  targetType: string;
  targetId: string;
  title: string;
  reason: string;
  requestedByUid: string;
  requestedByEmail: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXECUTED';
  approvedByUid?: string;
  approvedByEmail?: string;
  decisionNote?: string;
  payloadJson?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface WebhookEndpointDoc {
  webhookId: string;
  label: string;
  targetUrl: string;
  events: string[];
  enabled: boolean;
  signingAlgo: 'HMAC-SHA256';
  lastHttpStatus?: number;
  lastLatencyMs?: number;
  lastDeliveryStatus?: 'SUCCESS' | 'FAILED' | 'UNTESTED';
  lastTestedAt?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ExternalAdapterDoc {
  adapterId: string;
  providerName: string;
  category: 'WALLET' | 'BANK' | 'PAYMENT' | 'SMS' | 'CUSTOM';
  environment: 'SANDBOX' | 'PRODUCTION';
  baseUrl: string;
  authType: 'BEARER' | 'API_KEY_HEADER' | 'HMAC_SHA256' | 'OAUTH2_CLIENT' | 'MTLS_CERT';
  merchantId?: string;
  status: 'ACTIVE' | 'PAUSED' | 'ERROR' | 'DRAFT';
  wizardStepCompleted: number;
  lastTestStatus?: 'PASS' | 'FAIL' | 'NONE';
  lastLatencyMs?: number;
  lastTestedAt?: string;
  certExpiresAtIso?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface BackupSnapshotDoc {
  backupId: string;
  label: string;
  triggerType: 'MANUAL' | 'SCHEDULED' | 'PRE_UPGRADE';
  encryptionAlg: 'AES-256-GCM';
  checksumSha256: string;
  recordCount: number;
  sizeBytes: number;
  verified: boolean;
  retentionDays: number;
  actorEmail: string;
  status: 'COMPLETED' | 'VERIFIED' | 'FAILED';
  createdAt?: Timestamp;
}

export interface InAppNotificationDoc {
  notifId: string;
  uid: string;
  title: string;
  body: string;
  category: 'TRANSACTION' | 'SECURITY' | 'SYSTEM' | 'SUPPORT' | 'PROMO';
  read: boolean;
  relatedRef?: string;
  createdAt?: Timestamp;
}

export interface CashAgentDoc {
  agentId: string;
  name: string;
  agentCode: string;
  city: string;
  location: string;
  workingHours?: string;
  liquidityIlsMinor: number;
  liquidityUsdMinor: number;
  liquidityJodMinor: number;
  liquidityEgpMinor?: number;
  settlementDueMinor: number;
  status: 'ACTIVE' | 'SUSPENDED';
}

export interface MerchantDoc {
  merchantId: string;
  name: string;
  merchantCode: string;
  category: string;
  city: string;
  status: 'APPROVED' | 'SUSPENDED';
  dailyLimitMinor: number;
  settlementBalanceMinor: number;
  currency: Currency;
}

export interface CashWithdrawalDoc {
  withdrawalId: string;
  uid: string;
  agentId: string;
  agentName: string;
  currency: Currency;
  amountMinor: number;
  feeMinor: number;
  codeHash: string;
  qrCodeDisplay?: string;
  status: WithdrawalStatus;
  createdAt?: Timestamp;
}

export interface AidProgramDoc extends AidPolicy {
  funderName: string;
  totalFundingMinor: number;
  disbursedMinor: number;
}

export interface AidAllocationDoc {
  allocationId: string;
  programId: string;
  programName: string;
  fundingSourceId: string;
  funderName?: string;
  uid: string;
  beneficiaryName?: string;
  currency: Currency;
  amountMinor: number;
  remainingMinor: number;
  status: 'ACTIVE' | 'EXHAUSTED' | 'EXPIRED' | 'REVOKED';
}

export interface SupportTicketDoc {
  ticketId: string;
  ticketNumber: string;
  uid: string;
  customerName: string;
  category: 'INQUIRY' | 'COMPLAINT' | 'TRANSACTION_DISPUTE' | 'RECOVERY' | 'GENERAL';
  subject: string;
  message: string;
  relatedTxRef?: string;
  status: 'OPEN' | 'IN_PROGRESS' | 'RESOLVED' | 'CLOSED';
  assignedTo?: string;
  adminReply?: string;
  createdAt?: Timestamp;
}

export interface SmsOutboxDoc {
  msgId: string;
  uid: string;
  purpose: string;
  maskedRecipient: string;
  messagePreview: string;
  status: 'QUEUED' | 'SENDING' | 'SENT' | 'FAILED' | 'RETRYING';
  attempts: number;
  relatedTxId?: string;
  relatedTxRef?: string;
  recipientRole?: 'SENDER' | 'BENEFICIARY' | 'USER' | 'ADMIN';
  templateId?: string;
  templateName?: string;
  templateOperation?: SmsTemplateOperationType | string;
  createdByUid?: string;
  balanceBeforeMinor?: number;
  balanceAfterMinor?: number;
  currency?: Currency;
  providerMessageId?: string;
  deliveryStatus?: string;
  errorMessage?: string;
  senderName?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface SmsTemplateDoc {
  templateId: string;
  operationType: SmsTemplateOperationType;
  name: string;
  description?: string;
  body: string;
  variablesUsed: string[];
  enabled: boolean;
  isDefault: boolean;
  isSystem: boolean;
  usageCount: number;
  version: number;
  createdByUid: string;
  createdByName?: string;
  updatedByUid: string;
  updatedByName?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface SmsTemplateAuditLogDoc {
  logId: string;
  templateId: string;
  templateName: string;
  operationType: SmsTemplateOperationType | string;
  action: 'CREATE' | 'UPDATE' | 'ENABLE' | 'DISABLE' | 'SET_DEFAULT' | 'DELETE';
  actorUid: string;
  actorName?: string;
  actorEmail: string;
  previousBody?: string;
  newBody?: string;
  createdAt?: Timestamp;
}

export async function dispatchOfficialSmsAndSyncOutbox(params: {
  msgId: string;
  uid: string;
  purpose:
    | 'KYC_DECISION'
    | 'USERNAME_SMS'
    | 'RESEND_ACTIVATION'
    | 'TRANSFER_RECEIPT'
    | 'WITHDRAWAL_RECEIPT'
    | 'SUBSCRIPTION_RECEIPT'
    | 'ADMIN_DIRECT';
  toPhoneE164?: string;
  payload?: Record<string, unknown>;
  customMessage?: string;
  relatedTxRef?: string;
  alreadyExists?: boolean;
}): Promise<{ ok: boolean; messageId?: string; senderName?: string; error?: string }> {
  try {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/sms/send', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        purpose: params.purpose,
        toPhoneE164: params.toPhoneE164,
        payload: params.payload,
        customMessage: params.customMessage,
      }),
    });
    const data = await parseApiJson(res, 'فشل الإرسال عبر بوابة TweetSMS');
    if (!res.ok || !data.ok) {
      const errMsg = String(data?.error || 'فشل الإرسال عبر بوابة TweetSMS').slice(0, 240);
      if (params.alreadyExists) {
        await updateDoc(doc(db, 'sms_outbox', params.msgId), {
          status: 'FAILED',
          attempts: 1,
          errorMessage: errMsg,
          deliveryStatus: 'FAILED',
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(doc(db, 'sms_outbox', params.msgId), {
          msgId: params.msgId,
          uid: params.uid,
          purpose:
            params.purpose === 'ADMIN_DIRECT' ||
            params.purpose === 'USERNAME_SMS' ||
            params.purpose === 'RESEND_ACTIVATION'
              ? 'ACCOUNT_RECOVERY'
              : params.purpose,
          maskedRecipient: params.toPhoneE164 ? maskPhone(params.toPhoneE164) : '****',
          messagePreview: (params.customMessage || 'فشل الإرسال الرسمي').slice(0, 320),
          status: 'FAILED',
          attempts: 1,
          errorMessage: errMsg,
          deliveryStatus: 'FAILED',
          relatedTxRef: params.relatedTxRef || '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      return { ok: false, error: errMsg };
    }

    const updatePayload = {
      status: 'SENT' as const,
      attempts: 1,
      providerMessageId: String(data.messageId || '').slice(0, 40),
      senderName: String(data.senderName || '').slice(0, 32),
      deliveryStatus: 'accepted',
      errorMessage: '',
      updatedAt: serverTimestamp(),
    };

    if (params.alreadyExists) {
      await updateDoc(doc(db, 'sms_outbox', params.msgId), updatePayload);
    } else {
      await setDoc(doc(db, 'sms_outbox', params.msgId), {
        msgId: params.msgId,
        uid: params.uid,
        purpose:
          params.purpose === 'ADMIN_DIRECT' ||
          params.purpose === 'USERNAME_SMS' ||
          params.purpose === 'RESEND_ACTIVATION'
            ? 'ACCOUNT_RECOVERY'
            : params.purpose,
        maskedRecipient: String(data.maskedRecipient || (params.toPhoneE164 ? maskPhone(params.toPhoneE164) : '****')),
        messagePreview: String(data.preview || params.customMessage || '').slice(0, 320),
        relatedTxRef: params.relatedTxRef || '',
        ...updatePayload,
        createdAt: serverTimestamp(),
      });
    }

    return { ok: true, messageId: data.messageId, senderName: data.senderName };
  } catch (err) {
    const errMsg = (err instanceof Error ? err.message : 'تعذر الاتصال ببوابة SMS').slice(0, 240);
    if (params.alreadyExists) {
      try {
        await updateDoc(doc(db, 'sms_outbox', params.msgId), {
          status: 'FAILED',
          attempts: 1,
          errorMessage: errMsg,
          deliveryStatus: 'FAILED',
          updatedAt: serverTimestamp(),
        });
      } catch {
        // ignore secondary logging failure
      }
    }
    return { ok: false, error: errMsg };
  }
}

export async function dispatchTemplatedSmsAndSyncOutbox(params: {
  msgId: string;
  uid: string;
  purpose: SmsTemplateOperationType;
  variables: SmsTemplateVariables;
  templateId?: string;
  toPhoneE164?: string;
  customMessage?: string;
  relatedTxId?: string;
  relatedTxRef?: string;
  recipientRole?: 'SENDER' | 'BENEFICIARY' | 'USER' | 'ADMIN';
  createdByUid?: string;
  balanceBeforeMinor?: number;
  balanceAfterMinor?: number;
  currency?: Currency;
  alreadyExists?: boolean;
  isRetry?: boolean;
  ledgerSyncSide?: 'SENDER' | 'BENEFICIARY';
}): Promise<{
  ok: boolean;
  msgId: string;
  messageId?: string;
  senderName?: string;
  templateId?: string;
  templateName?: string;
  preview?: string;
  disabledByAdmin?: boolean;
  error?: string;
}> {
  const safeIdemRef = (params.relatedTxRef || '').slice(0, 50);
  const safeTxId = (params.relatedTxId || '').slice(0, 128);
  const fallbackSeed = DEFAULT_SMS_TEMPLATES.find((d) => d.operationType === params.purpose) || DEFAULT_SMS_TEMPLATES[0];
  const localPreview = renderSmsTemplate(
    params.customMessage?.trim() || fallbackSeed.body,
    params.variables
  ).slice(0, 480);

  if (params.alreadyExists && params.isRetry) {
    await updateDoc(doc(db, 'sms_outbox', params.msgId), {
      status: 'RETRYING',
      updatedAt: serverTimestamp(),
    }).catch(() => undefined);

    if (safeTxId && params.ledgerSyncSide) {
      const retryFieldPatch =
        params.ledgerSyncSide === 'SENDER'
          ? { senderSmsStatus: 'RETRYING', senderSmsMsgId: params.msgId, updatedAt: serverTimestamp() }
          : { recipientSmsStatus: 'RETRYING', recipientSmsMsgId: params.msgId, updatedAt: serverTimestamp() };
      await updateDoc(doc(db, 'ledger_transactions', safeTxId), retryFieldPatch).catch(() => undefined);
    }
  }

  try {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/sms/send', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        purpose: params.purpose,
        targetUid: params.uid,
        relatedTxId: safeTxId || undefined,
        templateId: params.templateId,
        toPhoneE164: params.toPhoneE164,
        variables: params.variables,
        customMessage: params.customMessage,
      }),
    });
    const data = await parseApiJson(res, 'فشل إرسال الرسالة النصية عبر TweetSMS');
    if (!res.ok || !data.ok) {
      const isDisabled = data?.code === 'TEMPLATE_DISABLED' || res.status === 409;
      const errMsg = String(data?.error || 'فشل إرسال الرسالة النصية عبر TweetSMS').slice(0, 240);

      if (params.alreadyExists) {
        await updateDoc(doc(db, 'sms_outbox', params.msgId), {
          status: 'FAILED',
          attempts: increment(1),
          errorMessage: errMsg,
          deliveryStatus: isDisabled ? 'TEMPLATE_DISABLED' : 'FAILED',
          updatedAt: serverTimestamp(),
        }).catch(() => undefined);
      } else {
        await setDoc(doc(db, 'sms_outbox', params.msgId), {
          msgId: params.msgId,
          uid: params.uid,
          purpose: params.purpose,
          maskedRecipient: params.toPhoneE164 ? maskPhone(params.toPhoneE164) : '****',
          messagePreview: localPreview.length >= 4 ? localPreview : 'تعذر الإرسال عبر بوابة SMS',
          status: 'FAILED',
          attempts: 1,
          ...(safeTxId ? { relatedTxId: safeTxId } : {}),
          ...(safeIdemRef ? { relatedTxRef: safeIdemRef } : {}),
          ...(params.recipientRole ? { recipientRole: params.recipientRole } : {}),
          ...(params.createdByUid ? { createdByUid: params.createdByUid } : {}),
          ...(typeof params.balanceBeforeMinor === 'number' && params.balanceBeforeMinor >= 0
            ? { balanceBeforeMinor: Math.trunc(params.balanceBeforeMinor) }
            : {}),
          ...(typeof params.balanceAfterMinor === 'number' && params.balanceAfterMinor >= 0
            ? { balanceAfterMinor: Math.trunc(params.balanceAfterMinor) }
            : {}),
          ...(params.currency ? { currency: params.currency } : {}),
          ...(params.templateId ? { templateId: params.templateId.slice(0, 128) } : {}),
          templateOperation: params.purpose,
          deliveryStatus: isDisabled ? 'TEMPLATE_DISABLED' : 'FAILED',
          errorMessage: errMsg,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }).catch(() => undefined);
      }

      if (safeTxId && params.ledgerSyncSide) {
        const failStatus: SmsDeliveryLifecycleStatus = isDisabled ? 'SKIPPED' : 'FAILED';
        const txPatch =
          params.ledgerSyncSide === 'SENDER'
            ? {
                senderSmsMsgId: params.msgId,
                senderSmsStatus: failStatus,
                senderSmsError: errMsg,
                updatedAt: serverTimestamp(),
              }
            : {
                recipientSmsMsgId: params.msgId,
                recipientSmsStatus: failStatus,
                recipientSmsError: errMsg,
                updatedAt: serverTimestamp(),
              };
        await updateDoc(doc(db, 'ledger_transactions', safeTxId), txPatch).catch(() => undefined);
      }

      return { ok: false, msgId: params.msgId, disabledByAdmin: isDisabled, error: errMsg };
    }

    const resolvedTplId = String(data.templateId || params.templateId || '').slice(0, 128);
    const resolvedTplName = String(data.templateName || '').slice(0, 140);
    const resolvedOp = String(data.templateOperation || params.purpose).slice(0, 60);
    const previewStr = String(data.preview || localPreview).slice(0, 480);
    const maskedStr = String(
      data.maskedRecipient || (params.toPhoneE164 ? maskPhone(params.toPhoneE164) : '****')
    ).slice(0, 32);

    const outboxUpdate = {
      status: 'SENT' as const,
      attempts: increment(1),
      providerMessageId: String(data.messageId || '').slice(0, 40),
      senderName: String(data.senderName || '').slice(0, 32),
      deliveryStatus: 'accepted',
      errorMessage: '',
      maskedRecipient: maskedStr.length >= 4 ? maskedStr : '****',
      messagePreview: previewStr.length >= 4 ? previewStr : localPreview,
      ...(resolvedTplId ? { templateId: resolvedTplId } : {}),
      ...(resolvedTplName ? { templateName: resolvedTplName } : {}),
      templateOperation: resolvedOp,
      updatedAt: serverTimestamp(),
    };

    if (params.alreadyExists) {
      await updateDoc(doc(db, 'sms_outbox', params.msgId), outboxUpdate).catch(() => undefined);
    } else {
      await setDoc(doc(db, 'sms_outbox', params.msgId), {
        msgId: params.msgId,
        uid: params.uid,
        purpose: params.purpose,
        ...(safeTxId ? { relatedTxId: safeTxId } : {}),
        ...(safeIdemRef ? { relatedTxRef: safeIdemRef } : {}),
        ...(params.recipientRole ? { recipientRole: params.recipientRole } : {}),
        ...(params.createdByUid ? { createdByUid: params.createdByUid } : {}),
        ...(typeof params.balanceBeforeMinor === 'number' && params.balanceBeforeMinor >= 0
          ? { balanceBeforeMinor: Math.trunc(params.balanceBeforeMinor) }
          : {}),
        ...(typeof params.balanceAfterMinor === 'number' && params.balanceAfterMinor >= 0
          ? { balanceAfterMinor: Math.trunc(params.balanceAfterMinor) }
          : {}),
        ...(params.currency ? { currency: params.currency } : {}),
        ...outboxUpdate,
        attempts: 1,
        createdAt: serverTimestamp(),
      }).catch(() => undefined);
    }

    if (safeTxId && params.ledgerSyncSide) {
      const txPatch =
        params.ledgerSyncSide === 'SENDER'
          ? {
              senderSmsMsgId: params.msgId,
              senderSmsStatus: 'SENT',
              senderSmsError: '',
              updatedAt: serverTimestamp(),
            }
          : {
              recipientSmsMsgId: params.msgId,
              recipientSmsStatus: 'SENT',
              recipientSmsError: '',
              updatedAt: serverTimestamp(),
            };
      await updateDoc(doc(db, 'ledger_transactions', safeTxId), txPatch).catch(() => undefined);
    }

    if (resolvedTplId) {
      await updateDoc(doc(db, 'sms_templates', resolvedTplId), {
        usageCount: increment(1),
        updatedAt: serverTimestamp(),
      }).catch(() => undefined);
    }

    return {
      ok: true,
      msgId: params.msgId,
      messageId: data.messageId,
      senderName: data.senderName,
      templateId: resolvedTplId,
      templateName: resolvedTplName,
      preview: previewStr,
    };
  } catch (err) {
    const errMsg = (err instanceof Error ? err.message : 'تعذر الاتصال بخدمة الإرسال النصي').slice(0, 240);
    if (params.alreadyExists) {
      await updateDoc(doc(db, 'sms_outbox', params.msgId), {
        status: 'FAILED',
        attempts: increment(1),
        errorMessage: errMsg,
        deliveryStatus: 'FAILED',
        updatedAt: serverTimestamp(),
      }).catch(() => undefined);
    }
    if (safeTxId && params.ledgerSyncSide) {
      const txPatch =
        params.ledgerSyncSide === 'SENDER'
          ? {
              senderSmsMsgId: params.msgId,
              senderSmsStatus: 'FAILED',
              senderSmsError: errMsg,
              updatedAt: serverTimestamp(),
            }
          : {
              recipientSmsMsgId: params.msgId,
              recipientSmsStatus: 'FAILED',
              recipientSmsError: errMsg,
              updatedAt: serverTimestamp(),
            };
      await updateDoc(doc(db, 'ledger_transactions', safeTxId), txPatch).catch(() => undefined);
    }
    return { ok: false, msgId: params.msgId, error: errMsg };
  }
}

export async function refreshSmsDeliveryStatus(msgId: string, providerMessageId: string): Promise<string> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/sms/details', {
    method: 'POST',
    headers,
    body: JSON.stringify({ messageId: providerMessageId }),
  });
  const data = await parseApiJson(res, 'تعذر جلب حالة التسليم');
  if (!res.ok) {
    throw new Error(data.error || 'تعذر جلب حالة التسليم');
  }
  const first = Array.isArray(data.messages) ? data.messages[0] : null;
  const label = first ? `${first.status || first.dlr_status || 'pending'}`.slice(0, 60) : 'pending';
  await updateDoc(doc(db, 'sms_outbox', msgId), {
    deliveryStatus: label,
    updatedAt: serverTimestamp(),
  });
  return label;
}

export interface AuditLogDoc {
  logId: string;
  actorUid: string;
  actorEmail: string;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string;
  reason?: string;
  outcome: 'SUCCESS' | 'DENIED' | 'FAILED';
  createdAt?: Timestamp;
}

async function logSmsTemplateAudit(params: {
  templateId: string;
  templateName: string;
  operationType: SmsTemplateOperationType | string;
  action: SmsTemplateAuditLogDoc['action'];
  actorUid: string;
  actorName?: string;
  actorEmail: string;
  previousBody?: string;
  newBody?: string;
}): Promise<void> {
  const logId = `tpl_aud_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  try {
    await setDoc(doc(db, 'sms_template_audit_logs', logId), {
      logId,
      templateId: params.templateId.slice(0, 128),
      templateName: params.templateName.slice(0, 140),
      operationType: String(params.operationType).slice(0, 60),
      action: params.action,
      actorUid: params.actorUid,
      ...(params.actorName ? { actorName: params.actorName.slice(0, 140) } : {}),
      actorEmail: params.actorEmail.slice(0, 200),
      ...(params.previousBody ? { previousBody: params.previousBody.slice(0, 480) } : {}),
      ...(params.newBody ? { newBody: params.newBody.slice(0, 480) } : {}),
      createdAt: serverTimestamp(),
    });
  } catch {
    // non-blocking secondary audit write
  }
}

export async function ensureDefaultSmsTemplatesSeeded(
  adminUid: string,
  adminEmail: string,
  adminName?: string
): Promise<number> {
  let createdCount = 0;
  const actorName = (adminName || adminEmail || 'مدير النظام').slice(0, 140);
  for (const seed of DEFAULT_SMS_TEMPLATES) {
    const tRef = doc(db, 'sms_templates', seed.templateId);
    const snap = await getDoc(tRef);
    if (!snap.exists()) {
      await setDoc(tRef, {
        templateId: seed.templateId,
        operationType: seed.operationType,
        name: seed.name,
        description: seed.description,
        body: seed.body,
        variablesUsed: extractTemplateVariables(seed.body),
        enabled: seed.enabled,
        isDefault: seed.isDefault,
        isSystem: seed.isSystem,
        usageCount: 0,
        version: 1,
        createdByUid: adminUid,
        createdByName: actorName,
        updatedByUid: adminUid,
        updatedByName: actorName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      createdCount += 1;
    }
  }
  return createdCount;
}

export async function createSmsTemplate(params: {
  operationType: SmsTemplateOperationType;
  name: string;
  description?: string;
  body: string;
  enabled: boolean;
  setAsDefault: boolean;
  adminUid: string;
  adminEmail: string;
  adminName?: string;
  adminRole: AdminRole;
}): Promise<string> {
  const cleanName = params.name.trim().slice(0, 140);
  const cleanBody = params.body.trim().slice(0, 480);
  const cleanDesc = (params.description || '').trim().slice(0, 240);
  if (cleanName.length < 2) throw new Error('اسم القالب يجب أن يكون حرفين على الأقل');
  if (cleanBody.length < 4) throw new Error('نص القالب يجب أن يكون 4 أحرف على الأقل');

  const templateId = `tpl_custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const makeDefault = Boolean(params.setAsDefault && params.enabled);
  const actorName = (params.adminName || params.adminEmail).slice(0, 140);

  try {
    const batch = writeBatch(db);
    if (makeDefault) {
      const siblingSnap = await getDocs(
        query(collection(db, 'sms_templates'), where('operationType', '==', params.operationType))
      );
      siblingSnap.forEach((d) => {
        const data = d.data() as SmsTemplateDoc;
        if (data.isDefault) {
          batch.update(d.ref, {
            isDefault: false,
            updatedByUid: params.adminUid,
            updatedByName: actorName,
            updatedAt: serverTimestamp(),
          });
        }
      });
    }

    batch.set(doc(db, 'sms_templates', templateId), {
      templateId,
      operationType: params.operationType,
      name: cleanName,
      ...(cleanDesc ? { description: cleanDesc } : {}),
      body: cleanBody,
      variablesUsed: extractTemplateVariables(cleanBody),
      enabled: params.enabled,
      isDefault: makeDefault,
      isSystem: false,
      usageCount: 0,
      version: 1,
      createdByUid: params.adminUid,
      createdByName: actorName,
      updatedByUid: params.adminUid,
      updatedByName: actorName,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await batch.commit();

    await logSmsTemplateAudit({
      templateId,
      templateName: cleanName,
      operationType: params.operationType,
      action: 'CREATE',
      actorUid: params.adminUid,
      actorName,
      actorEmail: params.adminEmail,
      newBody: cleanBody,
    });
    await logAdminAuditAction({
      actorUid: params.adminUid,
      actorEmail: params.adminEmail,
      actorRole: params.adminRole,
      action: 'CREATE_SMS_TEMPLATE',
      targetType: 'SMS_TEMPLATE',
      targetId: templateId,
      reason: `${cleanName} (${params.operationType})`,
    });

    return templateId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `sms_templates/${templateId}`);
  }
}

export async function updateSmsTemplate(params: {
  template: SmsTemplateDoc;
  operationType: SmsTemplateOperationType;
  name: string;
  description?: string;
  body: string;
  enabled: boolean;
  isDefault: boolean;
  adminUid: string;
  adminEmail: string;
  adminName?: string;
  adminRole: AdminRole;
}): Promise<void> {
  const cleanName = params.name.trim().slice(0, 140);
  const cleanBody = params.body.trim().slice(0, 480);
  const cleanDesc = (params.description || '').trim().slice(0, 240);
  if (cleanName.length < 2) throw new Error('اسم القالب يجب أن يكون حرفين على الأقل');
  if (cleanBody.length < 4) throw new Error('نص القالب يجب أن يكون 4 أحرف على الأقل');

  const actorName = (params.adminName || params.adminEmail).slice(0, 140);
  const effectiveDefault = Boolean(params.isDefault && params.enabled);

  try {
    const batch = writeBatch(db);
    if (effectiveDefault) {
      const siblingSnap = await getDocs(
        query(collection(db, 'sms_templates'), where('operationType', '==', params.operationType))
      );
      siblingSnap.forEach((d) => {
        if (d.id !== params.template.templateId && (d.data() as SmsTemplateDoc).isDefault) {
          batch.update(d.ref, {
            isDefault: false,
            updatedByUid: params.adminUid,
            updatedByName: actorName,
            updatedAt: serverTimestamp(),
          });
        }
      });
    }

    batch.update(doc(db, 'sms_templates', params.template.templateId), {
      operationType: params.operationType,
      name: cleanName,
      description: cleanDesc,
      body: cleanBody,
      variablesUsed: extractTemplateVariables(cleanBody),
      enabled: params.enabled,
      isDefault: params.isDefault,
      version: Math.max(1, (params.template.version || 1) + 1),
      updatedByUid: params.adminUid,
      updatedByName: actorName,
      updatedAt: serverTimestamp(),
    });

    await batch.commit();

    await logSmsTemplateAudit({
      templateId: params.template.templateId,
      templateName: cleanName,
      operationType: params.operationType,
      action: 'UPDATE',
      actorUid: params.adminUid,
      actorName,
      actorEmail: params.adminEmail,
      previousBody: params.template.body,
      newBody: cleanBody,
    });
    await logAdminAuditAction({
      actorUid: params.adminUid,
      actorEmail: params.adminEmail,
      actorRole: params.adminRole,
      action: 'UPDATE_SMS_TEMPLATE',
      targetType: 'SMS_TEMPLATE',
      targetId: params.template.templateId,
      reason: `تحديث قالب ${cleanName} (v${(params.template.version || 1) + 1})`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `sms_templates/${params.template.templateId}`);
  }
}

export async function toggleSmsTemplateEnabled(params: {
  template: SmsTemplateDoc;
  enabled: boolean;
  adminUid: string;
  adminEmail: string;
  adminName?: string;
  adminRole: AdminRole;
}): Promise<void> {
  const actorName = (params.adminName || params.adminEmail).slice(0, 140);
  try {
    await updateDoc(doc(db, 'sms_templates', params.template.templateId), {
      enabled: params.enabled,
      updatedByUid: params.adminUid,
      updatedByName: actorName,
      updatedAt: serverTimestamp(),
    });

    await logSmsTemplateAudit({
      templateId: params.template.templateId,
      templateName: params.template.name,
      operationType: params.template.operationType,
      action: params.enabled ? 'ENABLE' : 'DISABLE',
      actorUid: params.adminUid,
      actorName,
      actorEmail: params.adminEmail,
      newBody: params.template.body,
    });
    await logAdminAuditAction({
      actorUid: params.adminUid,
      actorEmail: params.adminEmail,
      actorRole: params.adminRole,
      action: params.enabled ? 'ENABLE_SMS_TEMPLATE' : 'DISABLE_SMS_TEMPLATE',
      targetType: 'SMS_TEMPLATE',
      targetId: params.template.templateId,
      reason: `${params.template.name}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `sms_templates/${params.template.templateId}`);
  }
}

export async function setDefaultSmsTemplateForOperation(params: {
  template: SmsTemplateDoc;
  adminUid: string;
  adminEmail: string;
  adminName?: string;
  adminRole: AdminRole;
}): Promise<void> {
  const actorName = (params.adminName || params.adminEmail).slice(0, 140);
  try {
    const batch = writeBatch(db);
    const siblingSnap = await getDocs(
      query(collection(db, 'sms_templates'), where('operationType', '==', params.template.operationType))
    );
    siblingSnap.forEach((d) => {
      if (d.id !== params.template.templateId && (d.data() as SmsTemplateDoc).isDefault) {
        batch.update(d.ref, {
          isDefault: false,
          updatedByUid: params.adminUid,
          updatedByName: actorName,
          updatedAt: serverTimestamp(),
        });
      }
    });
    batch.update(doc(db, 'sms_templates', params.template.templateId), {
      isDefault: true,
      enabled: true,
      updatedByUid: params.adminUid,
      updatedByName: actorName,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();

    await logSmsTemplateAudit({
      templateId: params.template.templateId,
      templateName: params.template.name,
      operationType: params.template.operationType,
      action: 'SET_DEFAULT',
      actorUid: params.adminUid,
      actorName,
      actorEmail: params.adminEmail,
      newBody: params.template.body,
    });
    await logAdminAuditAction({
      actorUid: params.adminUid,
      actorEmail: params.adminEmail,
      actorRole: params.adminRole,
      action: 'SET_DEFAULT_SMS_TEMPLATE',
      targetType: 'SMS_TEMPLATE',
      targetId: params.template.templateId,
      reason: `${params.template.operationType} -> ${params.template.name}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `sms_templates/${params.template.templateId}`);
  }
}

export async function deleteUnusedSmsTemplate(params: {
  template: SmsTemplateDoc;
  adminUid: string;
  adminEmail: string;
  adminName?: string;
  adminRole: AdminRole;
}): Promise<void> {
  const guard = canDeleteSmsTemplate(params.template);
  if (!guard.allowed) {
    throw new Error(guard.reason || 'لا يمكن حذف هذا القالب');
  }
  const actorName = (params.adminName || params.adminEmail).slice(0, 140);
  try {
    await deleteDoc(doc(db, 'sms_templates', params.template.templateId));

    await logSmsTemplateAudit({
      templateId: params.template.templateId,
      templateName: params.template.name,
      operationType: params.template.operationType,
      action: 'DELETE',
      actorUid: params.adminUid,
      actorName,
      actorEmail: params.adminEmail,
      previousBody: params.template.body,
    });
    await logAdminAuditAction({
      actorUid: params.adminUid,
      actorEmail: params.adminEmail,
      actorRole: params.adminRole,
      action: 'DELETE_SMS_TEMPLATE',
      targetType: 'SMS_TEMPLATE',
      targetId: params.template.templateId,
      reason: `حذف قالب غير مستخدم: ${params.template.name}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `sms_templates/${params.template.templateId}`);
  }
}

function makeAccountNumber(uid: string): string {
  const clean = uid.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 6).padEnd(6, '0');
  const suffix = String(Math.floor(1000 + (uid.charCodeAt(0) % 9000))).slice(0, 4);
  return `RKN-${clean}-${suffix}`;
}

function makeWalletNumber(uid: string): string {
  const clean = uid.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(-6).padStart(6, '0');
  return `WLT-${clean}`;
}

export const DEFAULT_SYSTEM_CONFIG: SystemConfigDoc = {
  systemName: 'RUKN WALLET 2026 – الركن',
  supportWhatsapp: '0594344675',
  globalTransfersEnabled: true,
  globalDepositsEnabled: true,
  globalWithdrawalsEnabled: true,
  globalMerchantPaymentsEnabled: true,
  globalAidTransfersEnabled: true,
  globalCustomerRegistrationEnabled: true,
  maintenanceMode: false,
  over3000IlsFlatFeeMinor: 1000, // 10.00 ILS approved flat fee for > 3,000 ILS
  monthlySmsFeeIlsMinor: 500, // 5.00 ILS monthly SMS subscription
  fxUsdToIls: 3.65,
  fxJodToIls: 5.15,
  fxEgpToIls: 0.072,
  fxSpreadBps: 50,
  globalFxEnabled: true,
  latestAppVersion: CURRENT_APP_VERSION,
  minAppVersion: CURRENT_APP_VERSION,
  latestVersionCode: CURRENT_VERSION_CODE,
  minVersionCode: CURRENT_VERSION_CODE,
  forceUpdateEnabled: true,
  githubRepoUrl: DEFAULT_GITHUB_REPO_URL,
  githubReleaseTag: DEFAULT_APP_RELEASE_POLICY.githubReleaseTag,
  apkDownloadUrl: DEFAULT_APP_RELEASE_POLICY.apkDownloadUrl,
  releaseNotesAr: DEFAULT_APP_RELEASE_POLICY.releaseNotesAr,
  releaseNotesEn: DEFAULT_APP_RELEASE_POLICY.releaseNotesEn,
};

export async function bootstrapSystemDefaults(adminUid: string, adminEmail: string): Promise<void> {
  try {
    const configRef = doc(db, 'system_config', 'global');
    const configSnap = await getDoc(configRef);
    if (!configSnap.exists()) {
      await setDoc(configRef, {
        ...DEFAULT_SYSTEM_CONFIG,
        updatedBy: adminEmail,
        updatedAt: serverTimestamp(),
      });
    }

    const corpRef = doc(db, 'corporate_account', 'summary');
    const corpSnap = await getDoc(corpRef);
    if (!corpSnap.exists()) {
      await setDoc(corpRef, {
        commissionRevenueIlsMinor: 0,
        subscriptionRevenueIlsMinor: 0,
        serviceRevenueIlsMinor: 0,
        operatingBalanceIlsMinor: 25000000, // 250,000.00 ILS initial operating treasury
        expensesIlsMinor: 0,
        merchantPayablesIlsMinor: 0,
        agentPayablesIlsMinor: 0,
        pendingEscrowIlsMinor: 0,
        updatedAt: serverTimestamp(),
      });
    }

    const adminRef = doc(db, 'admins', adminUid);
    const adminSnap = await getDoc(adminRef);
    if (!adminSnap.exists()) {
      await setDoc(adminRef, {
        uid: adminUid,
        email: adminEmail,
        fullName: 'المدير العام – الركن',
        role: 'SUPER_ADMIN',
        active: true,
        mfaRequired: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    // Seed starter Integration Providers (Sandbox mode, zero secrets)
    const defaultProviders: Array<Omit<IntegrationProviderDoc, 'createdAt' | 'updatedAt'>> = [
      {
        providerId: 'prov_sms_gateway',
        name: 'RUKN SMS Gateway (Sandbox)',
        serviceType: 'SMS',
        environment: 'SANDBOX',
        baseUrl: '',
        hasCredentials: true,
        enabled: true,
        connectionStatus: 'CONNECTED',
        priority: 1,
      },
      {
        providerId: 'prov_kyc_engine',
        name: 'RUKN National ID Verification',
        serviceType: 'KYC',
        environment: 'SANDBOX',
        baseUrl: '',
        hasCredentials: true,
        enabled: true,
        connectionStatus: 'CONNECTED',
        priority: 1,
      },
      {
        providerId: 'prov_otp_hmac',
        name: 'HMAC-SHA256 OTP Authority',
        serviceType: 'OTP',
        environment: 'SANDBOX',
        baseUrl: '',
        hasCredentials: true,
        enabled: true,
        connectionStatus: 'CONNECTED',
        priority: 1,
      },
      {
        providerId: 'prov_cash_network',
        name: 'RUKN Cash Agent Network',
        serviceType: 'WITHDRAWAL',
        environment: 'SANDBOX',
        baseUrl: '',
        hasCredentials: true,
        enabled: true,
        connectionStatus: 'CONNECTED',
        priority: 1,
      },
      {
        providerId: 'prov_bank_settlement',
        name: 'Bank Clearing & Deposit Bridge',
        serviceType: 'BANK',
        environment: 'SANDBOX',
        baseUrl: '',
        hasCredentials: false,
        enabled: false,
        connectionStatus: 'UNCONFIGURED',
        priority: 2,
      },
    ];

    for (const p of defaultProviders) {
      const pRef = doc(db, 'integrations', p.providerId);
      const pSnap = await getDoc(pRef);
      if (!pSnap.exists()) {
        await setDoc(pRef, {
          ...p,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }

    // Seed approved Cash Agents & Merchants if missing
    const agents: Array<CashAgentDoc> = [
      {
        agentId: 'agent_ramallah_01',
        name: 'مركز الركن المعتمد – رام الله المركزي',
        agentCode: 'AGN-RAM-01',
        city: 'رام الله',
        location: 'دوار المنارة – عمارة اللؤلؤة الطابق الأرضي',
        workingHours: '08:30 – 19:00',
        liquidityIlsMinor: 5000000,
        liquidityUsdMinor: 1500000,
        liquidityJodMinor: 8000000,
        settlementDueMinor: 0,
        status: 'ACTIVE',
      },
      {
        agentId: 'agent_nablus_01',
        name: 'وكيل الركن النقدي – نابلس التجاري',
        agentCode: 'AGN-NAB-01',
        city: 'نابلس',
        location: 'شارع فيصل – مجمع فلسطين التجاري',
        workingHours: '09:00 – 18:00',
        liquidityIlsMinor: 3500000,
        liquidityUsdMinor: 1000000,
        liquidityJodMinor: 5000000,
        settlementDueMinor: 0,
        status: 'ACTIVE',
      },
      {
        agentId: 'agent_hebron_01',
        name: 'نقطة صرف الركن – الخليل',
        agentCode: 'AGN-HEB-01',
        city: 'الخليل',
        location: 'عين سارة – برج الخليل المالي',
        workingHours: '08:30 – 17:30',
        liquidityIlsMinor: 4000000,
        liquidityUsdMinor: 800000,
        liquidityJodMinor: 4500000,
        settlementDueMinor: 0,
        status: 'ACTIVE',
      },
    ];

    for (const a of agents) {
      const aRef = doc(db, 'cash_agents', a.agentId);
      const aSnap = await getDoc(aRef);
      if (!aSnap.exists()) {
        await setDoc(aRef, {
          ...a,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }

    const merchants: Array<MerchantDoc> = [
      {
        merchantId: 'merch_market_01',
        name: 'أسواق الركن الغذائية الكبرى',
        merchantCode: 'MRC-FOOD-101',
        category: 'مواد غذائية وتموين',
        city: 'رام الله',
        status: 'APPROVED',
        dailyLimitMinor: 1000000,
        settlementBalanceMinor: 0,
        currency: 'ILS',
      },
      {
        merchantId: 'merch_pharma_01',
        name: 'صيدلية الشفاء المركزية',
        merchantCode: 'MRC-HLTH-204',
        category: 'صحة وأدوية',
        city: 'نابلس',
        status: 'APPROVED',
        dailyLimitMinor: 500000,
        settlementBalanceMinor: 0,
        currency: 'ILS',
      },
      {
        merchantId: 'merch_telecom_01',
        name: 'شركة النخبة للاتصالات والفواتير',
        merchantCode: 'MRC-UTIL-309',
        category: 'اتصالات وفواتير',
        city: 'الخليل',
        status: 'APPROVED',
        dailyLimitMinor: 800000,
        settlementBalanceMinor: 0,
        currency: 'ILS',
      },
    ];

    for (const m of merchants) {
      const mRef = doc(db, 'merchants', m.merchantId);
      const mSnap = await getDoc(mRef);
      if (!mSnap.exists()) {
        await setDoc(mRef, {
          ...m,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }

    const programs: Array<AidProgramDoc> = [
      {
        programId: 'prog_relief_free_2026',
        name: 'برنامج الإغاثة النقدية الحرة 2026',
        funderName: 'صندوق التكافل الإنمائي الدولي',
        fundingSourceId: 'FND-INTL-2026-A',
        currency: 'ILS',
        totalFundingMinor: 50000000,
        disbursedMinor: 0,
        beneficiaryCapMinor: 150000,
        allowTransfer: true,
        allowCashWithdrawal: true,
        allowMerchantPurchase: true,
        allowSpecificMerchant: false,
        allowPartialSpending: true,
        allowSubscriptionFee: true,
        allowRefund: true,
        classificationAfterTransfer: 'PERSONAL',
        status: 'ACTIVE',
      },
      {
        programId: 'prog_food_restricted_2026',
        name: 'برنامج سلة الغذاء والدواء المقيد',
        funderName: 'مؤسسة الرعاية الإنسانية',
        fundingSourceId: 'FND-FOOD-2026-B',
        currency: 'ILS',
        totalFundingMinor: 25000000,
        disbursedMinor: 0,
        beneficiaryCapMinor: 80000,
        allowTransfer: false,
        allowCashWithdrawal: false,
        allowMerchantPurchase: true,
        allowSpecificMerchant: true,
        allowPartialSpending: true,
        allowSubscriptionFee: false,
        allowRefund: true,
        classificationAfterTransfer: 'RESTRICTED',
        status: 'ACTIVE',
      },
    ];

    for (const pr of programs) {
      const prRef = doc(db, 'aid_programs', pr.programId);
      const prSnap = await getDoc(prRef);
      if (!prSnap.exists()) {
        await setDoc(prRef, {
          ...pr,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }

    // Seed PalPay External Wallet API rail exclusively (unconfigured until admin sets HTTPS URL + server API key)
    const palpayRailRef = doc(db, 'external_wallet_rails', 'rail_palpay');
    const palpaySnap = await getDoc(palpayRailRef);
    if (!palpaySnap.exists()) {
      const starterPalPay: Omit<ExternalWalletRailDoc, 'createdAt' | 'updatedAt'> = {
        railId: 'rail_palpay',
        walletName: 'محفظة بال بي – PalPay',
        walletCode: 'PPY',
        apiEndpoint: 'https://mahfazatim2.palpay.ps/api/v1.0',
        verifyEndpoint: 'https://mahfazatim2.palpay.ps/api/v1.0/palpayaccount/checkPayToFriendAccount',
        authMode: 'PALPAY_V1',
        headerName: 'X-PALPAY-UserToken',
        supportedCurrencies: ['ILS', 'USD', 'JOD'],
        feeMinor: 150,
        enabled: false,
        connectionStatus: 'UNCONFIGURED',
        hasCredentials: false,
      };
      await setDoc(palpayRailRef, {
        ...starterPalPay,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    // Seed Jawwal Pay External Wallet API rail strictly UNCONFIGURED (no guessed hostname/paths)
    const jawwalRailRef = doc(db, 'external_wallet_rails', 'rail_jawwalpay');
    const jawwalSnap = await getDoc(jawwalRailRef);
    if (!jawwalSnap.exists()) {
      const starterJawwal: Omit<ExternalWalletRailDoc, 'createdAt' | 'updatedAt'> = {
        railId: 'rail_jawwalpay',
        walletName: 'محفظة جوال بي – Jawwal Pay',
        walletCode: 'JWP',
        apiEndpoint: '',
        verifyEndpoint: '',
        authMode: 'JAWWALPAY_MPAY',
        headerName: 'X-Api-Key',
        supportedCurrencies: ['ILS', 'USD', 'JOD'],
        feeMinor: 150,
        enabled: false,
        connectionStatus: 'UNCONFIGURED',
        hasCredentials: false,
      };
      await setDoc(jawwalRailRef, {
        ...starterJawwal,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    // Seed all 9 editable SMS templates idempotently
    await ensureDefaultSmsTemplatesSeeded(adminUid, adminEmail, 'المدير العام – الركن');
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'bootstrap');
  }
}

export interface CitizenRegistrationInput {
  uid: string;
  email: string;
  firstName: string;
  fatherName: string;
  grandfatherName: string;
  familyName: string;
  firstNameEn?: string;
  fatherNameEn?: string;
  grandfatherNameEn?: string;
  familyNameEn?: string;
  nationalId: string;
  birthDate: string;
  gender: 'MALE' | 'FEMALE';
  nationality?: string;
  placeOfBirth?: string;
  maritalStatus?: 'SINGLE' | 'MARRIED' | 'DIVORCED' | 'WIDOWED';
  city: string;
  district: string;
  address: string;
  phoneRaw: string;
  countryCode: string;
  phoneVerified: boolean;
  country?: 'PS' | 'EG';
  telecomOperator?: 'JAWWAL' | 'OOREDOO' | 'VODAFONE_EG' | 'ORANGE_EG' | 'ETISALAT_EG' | 'WE_EG' | 'OTHER';
  employmentStatus?: 'EMPLOYED' | 'SELF_EMPLOYED' | 'BUSINESS_OWNER' | 'STUDENT' | 'UNEMPLOYED' | 'RETIRED';
  occupation?: string;
  employerName?: string;
  sourceOfIncome?: string;
  preferredLang?: 'ar' | 'en';
  username: string;
  pin4Digits: string;
  smsSubscriptionConsent: boolean;
  balanceInSmsConsent: boolean;
  idFrontUploaded: boolean;
  idBackUploaded: boolean;
  selfieUploaded: boolean;
  kycMedia?: {
    idFrontDataUrl: string;
    idBackDataUrl: string;
    selfieDataUrl: string;
    idFrontMeta: string;
    idBackMeta: string;
    selfieMeta: string;
  };
}

export async function registerCitizenOnboarding(input: CitizenRegistrationInput): Promise<{
  accountNumber: string;
  walletNumber: string;
}> {
  const phoneE164 = normalizePhoneE164(input.phoneRaw, input.countryCode);
  const fullName = [input.firstName, input.fatherName, input.grandfatherName, input.familyName]
    .map((s) => s.trim())
    .filter(Boolean)
    .join(' ')
    .slice(0, 150);

  const enParts = [
    input.firstNameEn?.trim() || '',
    input.fatherNameEn?.trim() || '',
    input.grandfatherNameEn?.trim() || '',
    input.familyNameEn?.trim() || '',
  ].filter(Boolean);
  const fullNameEn = enParts.join(' ').slice(0, 240);

  const accountNumber = makeAccountNumber(input.uid);
  const walletNumber = makeWalletNumber(input.uid);
  const pinHash = await sha256Hex(`${input.uid}:PIN:${input.pin4Digits}`);
  const phoneHash = await sha256Hex(phoneE164);

  const batch = writeBatch(db);

  const userRef = doc(db, 'users', input.uid);
  batch.set(userRef, {
    uid: input.uid,
    username: input.username.trim().slice(0, 40),
    displayName: fullName.slice(0, 120),
    accountNumber,
    walletNumber,
    kycStatus: 'PENDING',
    pinHash,
    pinAttempts: 0,
    smsSubscriptionConsent: input.smsSubscriptionConsent,
    balanceInSmsConsent: input.balanceInSmsConsent,
    preferredCurrency: 'ILS',
    preferredLang: input.preferredLang || 'ar',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  const privateProfileData: Record<string, unknown> = {
    uid: input.uid,
    firstName: input.firstName.trim().slice(0, 60),
    fatherName: input.fatherName.trim().slice(0, 60),
    grandfatherName: input.grandfatherName.trim().slice(0, 60),
    familyName: input.familyName.trim().slice(0, 60),
    fullName,
    nationalId: input.nationalId.trim().slice(0, 30),
    birthDate: input.birthDate.trim().slice(0, 20),
    gender: input.gender,
    city: input.city.trim().slice(0, 60),
    district: input.district.trim().slice(0, 60),
    address: input.address.trim().slice(0, 200),
    phoneE164,
    phoneVerified: input.phoneVerified,
    email: input.email.slice(0, 200),
    idFrontUploaded: input.idFrontUploaded,
    idBackUploaded: input.idBackUploaded,
    selfieUploaded: input.selfieUploaded,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (input.firstNameEn?.trim()) privateProfileData.firstNameEn = input.firstNameEn.trim().slice(0, 60);
  if (input.fatherNameEn?.trim()) privateProfileData.fatherNameEn = input.fatherNameEn.trim().slice(0, 60);
  if (input.grandfatherNameEn?.trim()) privateProfileData.grandfatherNameEn = input.grandfatherNameEn.trim().slice(0, 60);
  if (input.familyNameEn?.trim()) privateProfileData.familyNameEn = input.familyNameEn.trim().slice(0, 60);
  if (fullNameEn) privateProfileData.fullNameEn = fullNameEn;
  if (input.nationality?.trim()) privateProfileData.nationality = input.nationality.trim().slice(0, 60);
  if (input.placeOfBirth?.trim()) privateProfileData.placeOfBirth = input.placeOfBirth.trim().slice(0, 80);
  if (input.maritalStatus) privateProfileData.maritalStatus = input.maritalStatus;
  if (input.country) privateProfileData.country = input.country;
  if (input.telecomOperator) privateProfileData.telecomOperator = input.telecomOperator;
  if (input.employmentStatus) privateProfileData.employmentStatus = input.employmentStatus;
  if (input.occupation?.trim()) privateProfileData.occupation = input.occupation.trim().slice(0, 100);
  if (input.employerName?.trim()) privateProfileData.employerName = input.employerName.trim().slice(0, 140);
  if (input.sourceOfIncome?.trim()) privateProfileData.sourceOfIncome = input.sourceOfIncome.trim().slice(0, 120);

  const privateRef = doc(db, 'users', input.uid, 'private', 'profile');
  batch.set(privateRef, privateProfileData);

  const dirRef = doc(db, 'directory', accountNumber);
  batch.set(dirRef, {
    uid: input.uid,
    accountNumber,
    walletNumber,
    username: input.username.trim().slice(0, 40),
    displayName: fullName.slice(0, 120),
    phoneHash,
    kycStatus: 'PENDING',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  const hasMediaImages = Boolean(
    input.kycMedia &&
      isSafeDataImageUrl(input.kycMedia.idFrontDataUrl) &&
      isSafeDataImageUrl(input.kycMedia.idBackDataUrl) &&
      isSafeDataImageUrl(input.kycMedia.selfieDataUrl)
  );

  if (hasMediaImages && input.kycMedia) {
    batch.set(doc(db, 'users', input.uid, 'kyc_media', 'bundle'), {
      uid: input.uid,
      idFrontDataUrl: input.kycMedia.idFrontDataUrl,
      idBackDataUrl: input.kycMedia.idBackDataUrl,
      selfieDataUrl: input.kycMedia.selfieDataUrl,
      idFrontMeta: input.kycMedia.idFrontMeta.slice(0, 120),
      idBackMeta: input.kycMedia.idBackMeta.slice(0, 120),
      selfieMeta: input.kycMedia.selfieMeta.slice(0, 120),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  const kycRef = doc(db, 'kyc_cases', `kyc_${input.uid}`);
  batch.set(kycRef, {
    caseId: `kyc_${input.uid}`,
    uid: input.uid,
    fullName,
    nationalIdLast4: input.nationalId.trim().slice(-4),
    city: input.city.trim().slice(0, 60),
    status: 'UNDER_REVIEW',
    hasMediaImages,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  const currencies: Currency[] = ['ILS', 'USD', 'JOD', 'EGP'];
  for (const currency of currencies) {
    const walletId = `${input.uid}_${currency}`;
    batch.set(doc(db, 'wallets', walletId), {
      walletId,
      uid: input.uid,
      accountNumber,
      walletNumber,
      currency,
      personalAvailableMinor: 0,
      personalReservedMinor: 0,
      personalPendingMinor: 0,
      aidAvailableMinor: 0,
      aidRestrictedMinor: 0,
      aidReservedMinor: 0,
      status: 'ACTIVE',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  const outboxId = `sms_reg_${Date.now()}`;
  batch.set(doc(db, 'sms_outbox', outboxId), {
    msgId: outboxId,
    uid: input.uid,
    purpose: 'KYC_DECISION',
    maskedRecipient: maskPhone(phoneE164),
    messagePreview: 'تم استلام طلب إنشاء حسابك في RUKN WALLET بنجاح، وجارٍ مراجعة التوثيق من الإدارة.',
    status: 'QUEUED',
    attempts: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return { accountNumber, walletNumber };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${input.uid}`);
  }
}

export async function ensureCitizenFourCurrencyWallets(params: {
  uid: string;
  accountNumber: string;
  walletNumber: string;
}): Promise<boolean> {
  const currencies: Currency[] = ['ILS', 'USD', 'JOD', 'EGP'];
  let createdAny = false;
  for (const currency of currencies) {
    const walletId = `${params.uid}_${currency}`;
    const ref = doc(db, 'wallets', walletId);
    const snap = await getDoc(ref).catch(() => null);
    if (!snap || !snap.exists()) {
      await setDoc(ref, {
        walletId,
        uid: params.uid,
        accountNumber: params.accountNumber,
        walletNumber: params.walletNumber,
        currency,
        personalAvailableMinor: 0,
        personalReservedMinor: 0,
        personalPendingMinor: 0,
        aidAvailableMinor: 0,
        aidRestrictedMinor: 0,
        aidReservedMinor: 0,
        status: 'ACTIVE',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }).catch(() => undefined);
      createdAny = true;
    }
  }
  return createdAny;
}

export async function fetchCitizenKycMedia(uid: string): Promise<KycMediaBundleDoc | null> {
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'kyc_media', 'bundle'));
    return snap.exists() ? (snap.data() as KycMediaBundleDoc) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `users/${uid}/kyc_media/bundle`);
  }
}

export async function resubmitCitizenKycMedia(params: {
  uid: string;
  kycMedia: {
    idFrontDataUrl: string;
    idBackDataUrl: string;
    selfieDataUrl: string;
    idFrontMeta: string;
    idBackMeta: string;
    selfieMeta: string;
  };
}): Promise<void> {
  if (
    !isSafeDataImageUrl(params.kycMedia.idFrontDataUrl) ||
    !isSafeDataImageUrl(params.kycMedia.idBackDataUrl) ||
    !isSafeDataImageUrl(params.kycMedia.selfieDataUrl)
  ) {
    throw new Error('يرجى التأكد من سلامة صور الهوية والصورة الشخصية المرفوعة');
  }
  try {
    const mediaRef = doc(db, 'users', params.uid, 'kyc_media', 'bundle');
    const existingMedia = await getDoc(mediaRef);
    const batch = writeBatch(db);
    if (existingMedia.exists()) {
      batch.update(mediaRef, {
        idFrontDataUrl: params.kycMedia.idFrontDataUrl,
        idBackDataUrl: params.kycMedia.idBackDataUrl,
        selfieDataUrl: params.kycMedia.selfieDataUrl,
        idFrontMeta: params.kycMedia.idFrontMeta.slice(0, 120),
        idBackMeta: params.kycMedia.idBackMeta.slice(0, 120),
        selfieMeta: params.kycMedia.selfieMeta.slice(0, 120),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(mediaRef, {
        uid: params.uid,
        idFrontDataUrl: params.kycMedia.idFrontDataUrl,
        idBackDataUrl: params.kycMedia.idBackDataUrl,
        selfieDataUrl: params.kycMedia.selfieDataUrl,
        idFrontMeta: params.kycMedia.idFrontMeta.slice(0, 120),
        idBackMeta: params.kycMedia.idBackMeta.slice(0, 120),
        selfieMeta: params.kycMedia.selfieMeta.slice(0, 120),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    batch.update(doc(db, 'users', params.uid), {
      kycStatus: 'UNDER_REVIEW',
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'users', params.uid, 'private', 'profile'), {
      idFrontUploaded: true,
      idBackUploaded: true,
      selfieUploaded: true,
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'kyc_cases', `kyc_${params.uid}`), {
      status: 'UNDER_REVIEW',
      hasMediaImages: true,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${params.uid}/kyc_media/bundle`);
  }
}

export async function logAdminAuditAction(params: {
  actorUid: string;
  actorEmail: string;
  actorRole: AdminRole;
  action: string;
  targetType: string;
  targetId: string;
  reason?: string;
}): Promise<void> {
  try {
    const logId = `aud_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    await setDoc(doc(db, 'audit_logs', logId), {
      logId,
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
      actorRole: params.actorRole,
      action: params.action.slice(0, 80),
      targetType: params.targetType.slice(0, 40),
      targetId: params.targetId.slice(0, 128),
      reason: (params.reason || '').slice(0, 300),
      outcome: 'SUCCESS',
      createdAt: serverTimestamp(),
    });
  } catch {
    // Non-blocking audit telemetry
  }
}

export async function adminDecideKycCase(params: {
  caseId: string;
  targetUid: string;
  accountNumber: string;
  decision: 'VERIFIED' | 'REJECTED' | 'SUSPENDED' | 'UNDER_REVIEW';
  reviewerUid: string;
  reviewerEmail: string;
  reviewerRole: AdminRole;
  note?: string;
  rejectionReason?: string;
  requestedCorrection?: string;
  decisionReasonCode?: string;
  checklistSummary?: string;
}): Promise<void> {
  try {
    const kycSmsContext = await runTransaction(db, async (tx) => {
      const userRef = doc(db, 'users', params.targetUid);
      const dirRef = doc(db, 'directory', params.accountNumber);
      const kycRef = doc(db, 'kyc_cases', params.caseId);
      const privRef = doc(db, 'users', params.targetUid, 'private', 'profile');

      const [userSnap, dirSnap, kycSnap, privSnap] = await Promise.all([
        tx.get(userRef),
        tx.get(dirRef),
        tx.get(kycRef),
        tx.get(privRef),
      ]);

      if (!userSnap.exists() || !kycSnap.exists()) {
        throw new Error('ملف المواطن أو طلب التوثيق غير موجود');
      }

      tx.update(userRef, {
        kycStatus: params.decision,
        updatedAt: serverTimestamp(),
      });

      if (dirSnap.exists()) {
        tx.update(dirRef, {
          kycStatus: params.decision,
          updatedAt: serverTimestamp(),
        });
      }

      tx.update(kycRef, {
        status: params.decision,
        reviewerUid: params.reviewerUid,
        reviewerNote: (params.note || '').slice(0, 500),
        rejectionReason: (params.rejectionReason || '').slice(0, 300),
        requestedCorrection: (params.requestedCorrection || '').slice(0, 300),
        decisionReasonCode: (params.decisionReasonCode || '').slice(0, 60),
        checklistSummary: (params.checklistSummary || '').slice(0, 200),
        updatedAt: serverTimestamp(),
      });

      const phoneE164 = privSnap.exists() ? (privSnap.data().phoneE164 as string) : '';
      const privFullName = privSnap.exists() ? String(privSnap.data().fullName || '') : '';
      const privNationalId = privSnap.exists() ? String(privSnap.data().nationalId || '') : '';
      const userDisplayName = privFullName || String(userSnap.data().displayName || 'عميلنا العزيز');
      const smsMsgId = `sms_kyc_${Date.now()}`;
      const smsText =
        params.decision === 'VERIFIED'
          ? renderSmsTemplate(
              DEFAULT_SMS_TEMPLATES.find((d) => d.operationType === 'BENEFICIARY_APPROVED')!.body,
              {
                beneficiaryName: userDisplayName,
                nationalId: privNationalId || '—',
                familyNumber: params.accountNumber,
                date: formatArabicSmsDate(new Date()),
                transactionNumber: params.caseId,
              }
            )
          : params.decision === 'REJECTED'
          ? `عميلنا العزيز، تعذر اعتماد توثيق حسابك في RUKN WALLET. السبب: ${params.rejectionReason || 'مستندات غير مكتملة'}.`
          : `تم تحديث حالة طلب التوثيق الخاص بك في RUKN WALLET إلى: ${params.decision}.`;

      tx.set(doc(db, 'sms_outbox', smsMsgId), {
        msgId: smsMsgId,
        uid: params.targetUid,
        purpose: params.decision === 'VERIFIED' ? 'BENEFICIARY_APPROVED' : 'KYC_DECISION',
        maskedRecipient: phoneE164 ? maskPhone(phoneE164) : 'غير متوفر',
        messagePreview: smsText.slice(0, 480),
        status: 'QUEUED',
        attempts: 0,
        recipientRole: 'BENEFICIARY',
        templateOperation: params.decision === 'VERIFIED' ? 'BENEFICIARY_APPROVED' : 'REQUEST_STATUS_CHANGED',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const logId = `aud_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      tx.set(doc(db, 'audit_logs', logId), {
        logId,
        actorUid: params.reviewerUid,
        actorEmail: params.reviewerEmail,
        actorRole: params.reviewerRole,
        action: `KYC_${params.decision}`,
        targetType: 'USER',
        targetId: params.targetUid,
        reason: (params.rejectionReason || params.note || 'مراجعة KYC').slice(0, 300),
        outcome: 'SUCCESS',
        createdAt: serverTimestamp(),
      });

      return {
        phoneE164,
        smsMsgId,
        hasPhone: Boolean(phoneE164),
        beneficiaryName: userDisplayName,
        nationalId: privNationalId || '—',
      };
    });

    if (kycSmsContext && kycSmsContext.hasPhone) {
      if (params.decision === 'VERIFIED') {
        await dispatchTemplatedSmsAndSyncOutbox({
          msgId: kycSmsContext.smsMsgId,
          uid: params.targetUid,
          purpose: 'BENEFICIARY_APPROVED',
          toPhoneE164: kycSmsContext.phoneE164,
          variables: {
            beneficiaryName: kycSmsContext.beneficiaryName,
            nationalId: kycSmsContext.nationalId,
            familyNumber: params.accountNumber,
            date: formatArabicSmsDate(new Date()),
            transactionNumber: params.caseId,
            movementNumber: params.caseId,
          },
          alreadyExists: true,
        });
      } else {
        await dispatchOfficialSmsAndSyncOutbox({
          msgId: kycSmsContext.smsMsgId,
          uid: params.targetUid,
          purpose: 'KYC_DECISION',
          toPhoneE164: kycSmsContext.phoneE164,
          payload: {
            decision: params.decision,
            rejectionReason: params.rejectionReason,
            beneficiaryName: kycSmsContext.beneficiaryName,
            nationalId: kycSmsContext.nationalId,
            familyNumber: params.accountNumber,
            caseId: params.caseId,
          },
          alreadyExists: true,
        });
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `kyc_cases/${params.caseId}`);
  }
}

export async function lookupTransferRecipient(queryValue: string): Promise<{
  uid: string;
  accountNumber: string;
  walletNumber: string;
  username: string;
  displayName: string;
  kycStatus: KycStatus;
} | null> {
  let trimmed = queryValue.trim();
  if (!trimmed) return null;

  // Extract identifier if pasted from RUKN Digital Card QR (`RUKN:RKN-XXXX-XXXX:WLT-XXXX-XXXX`)
  if (/^RUKN:/i.test(trimmed)) {
    const parts = trimmed.split(':').map((s) => s.trim()).filter(Boolean);
    const rknPart = parts.find((p) => /^RKN-/i.test(p)) || parts.find((p) => /^WLT-/i.test(p));
    if (rknPart) trimmed = rknPart;
  } else if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed) as { accountNumber?: string; walletNumber?: string; phone?: string };
      trimmed = parsed.accountNumber || parsed.walletNumber || parsed.phone || trimmed;
    } catch {
      // keep raw value
    }
  }

  try {
    // 1. Direct accountNumber lookup
    const upper = trimmed.toUpperCase();
    if (upper.startsWith('RKN-')) {
      const snap = await getDoc(doc(db, 'directory', upper));
      if (snap.exists()) {
        const d = snap.data();
        return {
          uid: d.uid,
          accountNumber: d.accountNumber,
          walletNumber: d.walletNumber,
          username: d.username,
          displayName: d.displayName,
          kycStatus: d.kycStatus,
        };
      }
    }

    // 2. Wallet number lookup
    if (upper.startsWith('WLT-')) {
      const q = query(collection(db, 'directory'), where('walletNumber', '==', upper), where('kycStatus', '==', 'VERIFIED'), limit(1));
      const snap = await getDocs(q);
      if (!snap.empty) {
        const d = snap.docs[0].data();
        return {
          uid: d.uid,
          accountNumber: d.accountNumber,
          walletNumber: d.walletNumber,
          username: d.username,
          displayName: d.displayName,
          kycStatus: d.kycStatus,
        };
      }
    }

    // 3. Phone E.164 cryptographic hash lookup
    if (/^[\d+\s\-]+$/.test(trimmed) && trimmed.replace(/\D/g, '').length >= 7) {
      const e164 = normalizePhoneE164(trimmed, '+970');
      const phoneHash = await sha256Hex(e164);
      const q = query(collection(db, 'directory'), where('phoneHash', '==', phoneHash), where('kycStatus', '==', 'VERIFIED'), limit(1));
      const snap = await getDocs(q);
      if (!snap.empty) {
        const d = snap.docs[0].data();
        return {
          uid: d.uid,
          accountNumber: d.accountNumber,
          walletNumber: d.walletNumber,
          username: d.username,
          displayName: d.displayName,
          kycStatus: d.kycStatus,
        };
      }
    }

    // 4. Username lookup
    const qUser = query(collection(db, 'directory'), where('username', '==', trimmed), where('kycStatus', '==', 'VERIFIED'), limit(1));
    const snapUser = await getDocs(qUser);
    if (!snapUser.empty) {
      const d = snapUser.docs[0].data();
      return {
        uid: d.uid,
        accountNumber: d.accountNumber,
        walletNumber: d.walletNumber,
        username: d.username,
        displayName: d.displayName,
        kycStatus: d.kycStatus,
      };
    }

    return null;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'directory');
  }
}

export async function executeAtomicP2PTransfer(params: {
  senderUid: string;
  senderName: string;
  recipientUid: string;
  recipientName: string;
  recipientAccountNumber?: string;
  currency: Currency;
  amountMinor: number;
  sourcePocket: 'PERSONAL' | 'AID';
  aidProgram?: AidProgramDoc | null;
  idempotencyKey: string;
  over3000IlsFlatFeeMinor: number;
  note?: string;
}): Promise<{
  txId: string;
  referenceNumber: string;
  feeMinor: number;
  totalDebitMinor: number;
  alreadyProcessed?: boolean;
}> {
  if (params.senderUid === params.recipientUid) {
    throw new Error('لا يمكن التحويل إلى نفس الحساب');
  }

  const feeCalc = calculateTransferFee(params.amountMinor, params.currency, params.over3000IlsFlatFeeMinor);
  if (!feeCalc.allowed) {
    throw new Error(feeCalc.reason || 'المبلغ لا يستوفي شروط التحويل');
  }

  let lineageClassification: 'PERSONAL' | 'AID_RESTRICTED' = 'PERSONAL';
  let fundingSourceId = 'PERSONAL_WALLET';
  let aidProgramId = '';

  if (params.sourcePocket === 'AID') {
    if (!params.aidProgram) {
      throw new Error('يجب تحديد برنامج المساعدة المصدر للتحويل');
    }
    const policyCheck = validateAidOperation(params.aidProgram, 'TRANSFER', feeCalc.totalDebitMinor);
    if (!policyCheck.allowed) {
      throw new Error(policyCheck.reason || 'سياسة المساعدة تمنع التحويل');
    }
    lineageClassification = policyCheck.recipientClassification === 'PERSONAL' ? 'PERSONAL' : 'AID_RESTRICTED';
    fundingSourceId = params.aidProgram.fundingSourceId;
    aidProgramId = params.aidProgram.programId;
  }

  const cleanIdem = params.idempotencyKey.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 100);
  const txId =
    cleanIdem.length >= 6
      ? `tx_${cleanIdem}`.slice(0, 128)
      : `tx_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const generatedRef = generateReferenceNumber('RKN');
  const nowStr = formatArabicSmsDate(new Date());

  try {
    const transferSmsMeta = await runTransaction(db, async (tx) => {
      const ledgerRef = doc(db, 'ledger_transactions', txId);
      const senderUserRef = doc(db, 'users', params.senderUid);
      const senderWalletRef = doc(db, 'wallets', `${params.senderUid}_${params.currency}`);
      const recipientWalletRef = doc(db, 'wallets', `${params.recipientUid}_${params.currency}`);
      const senderPrivRef = doc(db, 'users', params.senderUid, 'private', 'profile');

      const [existingTxSnap, senderUserSnap, senderWalletSnap, recipientWalletSnap, senderPrivSnap] =
        await Promise.all([
          tx.get(ledgerRef),
          tx.get(senderUserRef),
          tx.get(senderWalletRef),
          tx.get(recipientWalletRef),
          tx.get(senderPrivRef),
        ]);

      // Atomic idempotency guard: prevent duplicate transfers on double-click or network retry
      if (existingTxSnap.exists()) {
        const ex = existingTxSnap.data() as LedgerTransactionDoc;
        return {
          alreadyProcessed: true,
          txId: ex.txId,
          referenceNumber: ex.referenceNumber,
          feeMinor: ex.feeMinor,
          totalDebitMinor: ex.totalDebitMinor,
          senderSmsMsgId: ex.senderSmsMsgId || '',
          recipientSmsMsgId: ex.recipientSmsMsgId || '',
          shouldSendSender: false,
          shouldSendBeneficiary: false,
          senderVars: {} as SmsTemplateVariables,
          beneficiaryVars: {} as SmsTemplateVariables,
        };
      }

      if (!senderUserSnap.exists() || senderUserSnap.data().kycStatus !== 'VERIFIED') {
        throw new Error('لا يسمح بالتحويل قبل اعتماد وتوثيق الحساب (VERIFIED)');
      }
      const senderDailyCap = Number(senderUserSnap.data().dailyTransferLimitMinor || 0);
      if (senderDailyCap > 0 && feeCalc.totalDebitMinor > senderDailyCap) {
        throw new Error(
          `يتجاوز مبلغ التحويل الحد اليومي المحدد لحسابك (${formatMinorUnits(senderDailyCap, params.currency)})`
        );
      }
      if (!senderWalletSnap.exists() || senderWalletSnap.data().status !== 'ACTIVE') {
        throw new Error('محفظة المرسل غير فعالة');
      }
      if (!recipientWalletSnap.exists() || recipientWalletSnap.data().status !== 'ACTIVE') {
        throw new Error('محفظة المستفيد غير فعالة');
      }

      const sw = senderWalletSnap.data() as WalletDoc;
      const rw = recipientWalletSnap.data() as WalletDoc;

      const senderBalanceBeforeMinor =
        params.sourcePocket === 'PERSONAL' ? sw.personalAvailableMinor : sw.aidAvailableMinor;
      const newSenderPersonal =
        params.sourcePocket === 'PERSONAL'
          ? sw.personalAvailableMinor - feeCalc.totalDebitMinor
          : sw.personalAvailableMinor;
      const newSenderAid =
        params.sourcePocket === 'AID' ? sw.aidAvailableMinor - feeCalc.totalDebitMinor : sw.aidAvailableMinor;

      if (newSenderPersonal < 0 || newSenderAid < 0) {
        throw new Error('الرصيد المتاح غير كافٍ لتغطية المبلغ والعمولة');
      }

      const senderBalanceAfterMinor = params.sourcePocket === 'PERSONAL' ? newSenderPersonal : newSenderAid;
      const recipientBalanceBeforeMinor = rw.personalAvailableMinor;
      const recipientBalanceAfterMinor = rw.personalAvailableMinor + feeCalc.recipientCreditMinor;

      // Verify Double-Entry Accounting Balance
      const entryDrafts = [
        {
          accountCode: params.sourcePocket === 'PERSONAL' ? 'USER_PERSONAL_WALLET' : 'USER_AID_WALLET',
          uid: params.senderUid,
          direction: 'DEBIT' as const,
          currency: params.currency,
          amountMinor: feeCalc.totalDebitMinor,
          balanceAfterMinor: senderBalanceAfterMinor,
          fundingSourceId,
        },
        {
          accountCode: 'USER_PERSONAL_WALLET',
          uid: params.recipientUid,
          direction: 'CREDIT' as const,
          currency: params.currency,
          amountMinor: feeCalc.recipientCreditMinor,
          balanceAfterMinor: recipientBalanceAfterMinor,
          fundingSourceId,
        },
        ...(feeCalc.feeMinor > 0
          ? [
              {
                accountCode: 'COMPANY_FEE_REVENUE',
                uid: 'RUKN_CORP',
                direction: 'CREDIT' as const,
                currency: params.currency,
                amountMinor: feeCalc.feeMinor,
                balanceAfterMinor: feeCalc.feeMinor,
                fundingSourceId: 'FEE_REVENUE',
              },
            ]
          : []),
      ];

      const balanceCheck = verifyDoubleEntryBalance(entryDrafts);
      if (!balanceCheck.balanced) {
        throw new Error('فشل التحقق من توازن القيد المحاسبي المزدوج');
      }

      const senderUser = senderUserSnap.data() as CustomerAccountDoc;
      const senderPhoneE164 = senderPrivSnap.exists() ? String(senderPrivSnap.data().phoneE164 || '') : '';
      const senderNationalId = senderPrivSnap.exists() ? String(senderPrivSnap.data().nationalId || '') : '';
      const senderConsentedSms = Boolean(senderPhoneE164 && senderUser.smsSubscriptionConsent);

      const senderSmsMsgId = `sms_snd_${txId}`.slice(0, 128);
      const recipientSmsMsgId = `sms_rcv_${txId}`.slice(0, 128);

      const senderVars: SmsTemplateVariables = {
        beneficiaryName: params.recipientName,
        familyNumber: params.recipientAccountNumber || senderUser.accountNumber,
        nationalId: senderNationalId || '—',
        amount: formatMinorUnits(feeCalc.amountMinor, params.currency),
        currentBalance: senderUser.balanceInSmsConsent
          ? formatMinorUnits(senderBalanceAfterMinor, params.currency)
          : 'مخفي حسب تفضيلك',
        senderName: params.senderName,
        date: nowStr,
        movementNumber: generatedRef,
        transactionNumber: txId,
      };

      const beneficiaryVars: SmsTemplateVariables = {
        beneficiaryName: params.recipientName,
        familyNumber: params.recipientAccountNumber || '—',
        nationalId: '—',
        amount: formatMinorUnits(feeCalc.recipientCreditMinor, params.currency),
        currentBalance: formatMinorUnits(recipientBalanceAfterMinor, params.currency),
        senderName: params.senderName,
        date: nowStr,
        movementNumber: generatedRef,
        transactionNumber: txId,
      };

      const senderPreview = renderSmsTemplate(
        DEFAULT_SMS_TEMPLATES.find((d) => d.operationType === 'TRANSFER_SENT')!.body,
        senderVars
      ).slice(0, 480);

      const beneficiaryPreview = renderSmsTemplate(
        DEFAULT_SMS_TEMPLATES.find((d) => d.operationType === 'TRANSFER_RECEIVED')!.body,
        beneficiaryVars
      ).slice(0, 480);

      // 1. Write Ledger Transaction Header with explicit before/after balances & dual SMS tracking
      tx.set(ledgerRef, {
        txId,
        referenceNumber: generatedRef,
        idempotencyKey: params.idempotencyKey.slice(0, 128),
        type: params.sourcePocket === 'AID' ? 'AID_TRANSFER' : 'P2P_TRANSFER',
        currency: params.currency,
        senderUid: params.senderUid,
        recipientUid: params.recipientUid,
        senderName: params.senderName.slice(0, 150),
        recipientName: params.recipientName.slice(0, 150),
        amountMinor: feeCalc.amountMinor,
        feeMinor: feeCalc.feeMinor,
        totalDebitMinor: feeCalc.totalDebitMinor,
        feeRuleSnapshot: feeCalc.feeRuleSnapshot,
        fundingSourceId,
        aidProgramId,
        lineageClassification,
        status: 'POSTED',
        note: (params.note || '').slice(0, 240),
        senderBalanceBeforeMinor,
        senderBalanceAfterMinor,
        recipientBalanceBeforeMinor,
        recipientBalanceAfterMinor,
        senderSmsMsgId,
        recipientSmsMsgId,
        senderSmsStatus: senderConsentedSms ? 'QUEUED' : 'SKIPPED',
        recipientSmsStatus: 'QUEUED',
        senderSmsError: '',
        recipientSmsError: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      // 2. Write Balanced Double-Entry Legs
      entryDrafts.forEach((leg, idx) => {
        const entryId = `${txId}_e${idx + 1}`;
        tx.set(doc(db, 'ledger_entries', entryId), {
          entryId,
          txId,
          referenceNumber: generatedRef,
          uid: leg.uid,
          accountCode: leg.accountCode,
          direction: leg.direction,
          currency: leg.currency,
          amountMinor: leg.amountMinor,
          balanceAfterMinor: leg.balanceAfterMinor,
          fundingSourceId: leg.fundingSourceId || '',
          createdAt: serverTimestamp(),
        });
      });

      // 3. Debit Sender Wallet
      tx.update(senderWalletRef, {
        personalAvailableMinor: newSenderPersonal,
        aidAvailableMinor: newSenderAid,
        lastTxId: txId,
        updatedAt: serverTimestamp(),
      });

      // 4. Credit Recipient Wallet (Free Aid classified as PERSONAL per policy, lineage kept in Ledger)
      tx.update(recipientWalletRef, {
        personalAvailableMinor: recipientBalanceAfterMinor,
        lastTxId: txId,
        updatedAt: serverTimestamp(),
      });

      // 5. Queue independent SMS Outbox records for BOTH Sender & Beneficiary
      if (senderConsentedSms) {
        tx.set(doc(db, 'sms_outbox', senderSmsMsgId), {
          msgId: senderSmsMsgId,
          uid: params.senderUid,
          purpose: 'TRANSFER_SENT',
          maskedRecipient: senderPhoneE164 ? maskPhone(senderPhoneE164) : '****',
          messagePreview: senderPreview,
          status: 'QUEUED',
          attempts: 0,
          relatedTxId: txId,
          relatedTxRef: generatedRef,
          recipientRole: 'SENDER',
          templateOperation: 'TRANSFER_SENT',
          createdByUid: params.senderUid,
          balanceBeforeMinor: senderBalanceBeforeMinor,
          balanceAfterMinor: senderBalanceAfterMinor,
          currency: params.currency,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      tx.set(doc(db, 'sms_outbox', recipientSmsMsgId), {
        msgId: recipientSmsMsgId,
        uid: params.recipientUid,
        purpose: 'TRANSFER_RECEIVED',
        maskedRecipient: '****',
        messagePreview: beneficiaryPreview,
        status: 'QUEUED',
        attempts: 0,
        relatedTxId: txId,
        relatedTxRef: generatedRef,
        recipientRole: 'BENEFICIARY',
        templateOperation: 'TRANSFER_RECEIVED',
        createdByUid: params.senderUid,
        balanceBeforeMinor: recipientBalanceBeforeMinor,
        balanceAfterMinor: recipientBalanceAfterMinor,
        currency: params.currency,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      return {
        alreadyProcessed: false,
        txId,
        referenceNumber: generatedRef,
        feeMinor: feeCalc.feeMinor,
        totalDebitMinor: feeCalc.totalDebitMinor,
        senderSmsMsgId,
        recipientSmsMsgId,
        shouldSendSender: senderConsentedSms,
        shouldSendBeneficiary: true,
        senderVars,
        beneficiaryVars,
      };
    });

    if (transferSmsMeta.alreadyProcessed) {
      return {
        txId: transferSmsMeta.txId,
        referenceNumber: transferSmsMeta.referenceNumber,
        feeMinor: transferSmsMeta.feeMinor,
        totalDebitMinor: transferSmsMeta.totalDebitMinor,
        alreadyProcessed: true,
      };
    }

    if (feeCalc.feeMinor > 0 && params.currency === 'ILS') {
      await updateDoc(doc(db, 'corporate_account', 'summary'), {
        commissionRevenueIlsMinor: increment(feeCalc.feeMinor),
        updatedAt: serverTimestamp(),
      }).catch(() => undefined);
    }

    // Decoupled Dual-Party SMS Dispatch — failures never fail or duplicate the settled transfer
    const smsTasks: Array<Promise<unknown>> = [];
    if (transferSmsMeta.shouldSendSender) {
      smsTasks.push(
        dispatchTemplatedSmsAndSyncOutbox({
          msgId: transferSmsMeta.senderSmsMsgId,
          uid: params.senderUid,
          purpose: 'TRANSFER_SENT',
          variables: transferSmsMeta.senderVars,
          relatedTxId: transferSmsMeta.txId,
          relatedTxRef: transferSmsMeta.referenceNumber,
          recipientRole: 'SENDER',
          createdByUid: params.senderUid,
          alreadyExists: true,
          ledgerSyncSide: 'SENDER',
        })
      );
    }
    if (transferSmsMeta.shouldSendBeneficiary) {
      smsTasks.push(
        dispatchTemplatedSmsAndSyncOutbox({
          msgId: transferSmsMeta.recipientSmsMsgId,
          uid: params.recipientUid,
          purpose: 'TRANSFER_RECEIVED',
          variables: transferSmsMeta.beneficiaryVars,
          relatedTxId: transferSmsMeta.txId,
          relatedTxRef: transferSmsMeta.referenceNumber,
          recipientRole: 'BENEFICIARY',
          createdByUid: params.senderUid,
          alreadyExists: true,
          ledgerSyncSide: 'BENEFICIARY',
        })
      );
    }
    await Promise.allSettled(smsTasks);

    return {
      txId: transferSmsMeta.txId,
      referenceNumber: transferSmsMeta.referenceNumber,
      feeMinor: transferSmsMeta.feeMinor,
      totalDebitMinor: transferSmsMeta.totalDebitMinor,
      alreadyProcessed: false,
    };
  } catch (error) {
    if (error instanceof Error && (error.message.includes('لا يسمح') || error.message.includes('الرصيد'))) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, 'ledger_transactions');
  }
}

export async function createFreeCashWithdrawalOrder(params: {
  uid: string;
  customerName: string;
  agent: CashAgentDoc;
  currency: Currency;
  amountMinor: number;
}): Promise<{ withdrawalId: string; pickupCode: string; referenceNumber: string }> {
  if (params.agent.status !== 'ACTIVE') {
    throw new Error('الوكيل النقدي موقوف حالياً');
  }
  const agentLiquidity =
    params.currency === 'ILS'
      ? params.agent.liquidityIlsMinor
      : params.currency === 'USD'
        ? params.agent.liquidityUsdMinor
        : params.currency === 'EGP'
          ? (params.agent.liquidityEgpMinor ?? 0)
          : params.agent.liquidityJodMinor;
  if (params.amountMinor > agentLiquidity) {
    throw new Error('سيولة الوكيل المتاحة لا تغطي مبلغ السحب المطلوب');
  }

  const pickupCode = `RKN-${Math.floor(100000 + Math.random() * 900000)}`;
  const codeHash = await sha256Hex(pickupCode);
  const withdrawalId = `wd_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const txId = `tx_wd_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const referenceNumber = generateReferenceNumber('CSH');

  const withdrawalSmsId = `sms_wd_${Date.now()}`;
  let shouldSendWithdrawalSms = false;
  let maskedWdPhone = 'غير متوفر';

  try {
    await runTransaction(db, async (tx) => {
      const userRef = doc(db, 'users', params.uid);
      const walletRef = doc(db, 'wallets', `${params.uid}_${params.currency}`);
      const privRef = doc(db, 'users', params.uid, 'private', 'profile');
      const [userSnap, walletSnap, privSnap] = await Promise.all([
        tx.get(userRef),
        tx.get(walletRef),
        tx.get(privRef),
      ]);

      if (!userSnap.exists() || userSnap.data().kycStatus !== 'VERIFIED') {
        throw new Error('يجب اعتماد توثيق الحساب قبل السحب النقدي');
      }
      if (!walletSnap.exists() || walletSnap.data().status !== 'ACTIVE') {
        throw new Error('المحفظة غير فعالة');
      }
      const w = walletSnap.data() as WalletDoc;
      if (w.personalAvailableMinor < params.amountMinor) {
        throw new Error('الرصيد المتاح غير كافٍ لطلب السحب');
      }

      const newAvail = w.personalAvailableMinor - params.amountMinor;
      const newRes = w.personalReservedMinor + params.amountMinor;

      tx.set(doc(db, 'ledger_transactions', txId), {
        txId,
        referenceNumber,
        idempotencyKey: withdrawalId,
        type: 'CASH_WITHDRAWAL',
        currency: params.currency,
        senderUid: params.uid,
        recipientUid: params.agent.agentId,
        senderName: params.customerName.slice(0, 150),
        recipientName: params.agent.name.slice(0, 150),
        amountMinor: params.amountMinor,
        feeMinor: 0,
        totalDebitMinor: params.amountMinor,
        feeRuleSnapshot: 'WITHDRAWAL_FREE_0.00',
        fundingSourceId: 'PERSONAL_WALLET',
        aidProgramId: '',
        lineageClassification: 'PERSONAL',
        status: 'RESERVED',
        note: `سحب نقدي مجاني لدى ${params.agent.name}`.slice(0, 240),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      tx.set(doc(db, 'cash_withdrawals', withdrawalId), {
        withdrawalId,
        uid: params.uid,
        agentId: params.agent.agentId,
        agentName: params.agent.name.slice(0, 120),
        currency: params.currency,
        amountMinor: params.amountMinor,
        feeMinor: 0,
        codeHash,
        qrCodeDisplay: pickupCode,
        status: 'RESERVED',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      tx.update(walletRef, {
        personalAvailableMinor: newAvail,
        personalReservedMinor: newRes,
        lastTxId: txId,
        updatedAt: serverTimestamp(),
      });

      const phoneE164 = privSnap.exists() ? (privSnap.data().phoneE164 as string) : '';
      const userDoc = userSnap.data() as CustomerAccountDoc;
      maskedWdPhone = phoneE164 ? maskPhone(phoneE164) : 'غير متوفر';
      shouldSendWithdrawalSms = Boolean(phoneE164 && userDoc.smsSubscriptionConsent);

      tx.set(doc(db, 'sms_outbox', withdrawalSmsId), {
        msgId: withdrawalSmsId,
        uid: params.uid,
        purpose: 'WITHDRAWAL_RECEIPT',
        maskedRecipient: maskedWdPhone,
        messagePreview: `طلب سحب نقدي مجاني (${formatMinorUnits(params.amountMinor, params.currency)}) لدى ${params.agent.name}. مرجع: ${referenceNumber}`.slice(0, 320),
        status: 'QUEUED',
        attempts: 0,
        relatedTxRef: referenceNumber,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });

    if (shouldSendWithdrawalSms) {
      await dispatchOfficialSmsAndSyncOutbox({
        msgId: withdrawalSmsId,
        uid: params.uid,
        purpose: 'WITHDRAWAL_RECEIPT',
        relatedTxRef: referenceNumber,
        alreadyExists: true,
        payload: {
          currency: params.currency,
          amountMinor: params.amountMinor,
          agentName: params.agent.name,
          pickupCode,
          referenceNumber,
        },
      });
    }

    return { withdrawalId, pickupCode, referenceNumber };
  } catch (error) {
    if (error instanceof Error && (error.message.includes('الرصيد') || error.message.includes('توثيق'))) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, 'cash_withdrawals');
  }
}

export async function cancelCashWithdrawalOrder(withdrawal: CashWithdrawalDoc): Promise<void> {
  try {
    await runTransaction(db, async (tx) => {
      const wdRef = doc(db, 'cash_withdrawals', withdrawal.withdrawalId);
      const walletRef = doc(db, 'wallets', `${withdrawal.uid}_${withdrawal.currency}`);
      const [wdSnap, walletSnap] = await Promise.all([tx.get(wdRef), tx.get(walletRef)]);

      if (!wdSnap.exists() || !walletSnap.exists()) {
        throw new Error('طلب السحب غير موجود');
      }
      const wd = wdSnap.data() as CashWithdrawalDoc;
      if (!['CREATED', 'PENDING', 'RESERVED'].includes(wd.status)) {
        throw new Error('لا يمكن إلغاء طلب سحب في هذه المرحلة');
      }
      const w = walletSnap.data() as WalletDoc;

      tx.update(wdRef, {
        status: 'CANCELLED',
        updatedAt: serverTimestamp(),
      });

      tx.update(walletRef, {
        personalAvailableMinor: w.personalAvailableMinor + wd.amountMinor,
        personalReservedMinor: Math.max(0, w.personalReservedMinor - wd.amountMinor),
        lastTxId: withdrawal.withdrawalId,
        updatedAt: serverTimestamp(),
      });
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `cash_withdrawals/${withdrawal.withdrawalId}`);
  }
}

export async function adminSettleCashWithdrawalOrder(params: {
  withdrawal: CashWithdrawalDoc;
  adminUid: string;
  adminEmail: string;
  adminRole: AdminRole;
}): Promise<void> {
  try {
    await runTransaction(db, async (tx) => {
      const wdRef = doc(db, 'cash_withdrawals', params.withdrawal.withdrawalId);
      const walletRef = doc(db, 'wallets', `${params.withdrawal.uid}_${params.withdrawal.currency}`);
      const agentRef = doc(db, 'cash_agents', params.withdrawal.agentId);
      const [wdSnap, walletSnap, agentSnap] = await Promise.all([
        tx.get(wdRef),
        tx.get(walletRef),
        tx.get(agentRef),
      ]);

      if (!wdSnap.exists() || !walletSnap.exists() || !agentSnap.exists()) {
        throw new Error('بيانات السحب أو الوكيل غير مكتملة');
      }
      const wd = wdSnap.data() as CashWithdrawalDoc;
      if (wd.status === 'CASH_PAID' || wd.status === 'SETTLED') {
        throw new Error('تم صرف هذا الرمز مسبقاً — يمنع الصرف المزدوج');
      }
      const w = walletSnap.data() as WalletDoc;
      const ag = agentSnap.data() as CashAgentDoc;

      tx.update(wdRef, {
        status: 'SETTLED',
        updatedAt: serverTimestamp(),
      });

      tx.update(walletRef, {
        personalReservedMinor: Math.max(0, w.personalReservedMinor - wd.amountMinor),
        lastTxId: params.withdrawal.withdrawalId,
        updatedAt: serverTimestamp(),
      });

      const liquidityField =
        wd.currency === 'ILS'
          ? { liquidityIlsMinor: Math.max(0, ag.liquidityIlsMinor - wd.amountMinor) }
          : wd.currency === 'USD'
            ? { liquidityUsdMinor: Math.max(0, ag.liquidityUsdMinor - wd.amountMinor) }
            : wd.currency === 'EGP'
              ? { liquidityEgpMinor: Math.max(0, (ag.liquidityEgpMinor ?? 0) - wd.amountMinor) }
              : { liquidityJodMinor: Math.max(0, ag.liquidityJodMinor - wd.amountMinor) };

      tx.update(agentRef, {
        ...liquidityField,
        settlementDueMinor: ag.settlementDueMinor + wd.amountMinor,
        updatedAt: serverTimestamp(),
      });

      const logId = `aud_wd_${Date.now()}`;
      tx.set(doc(db, 'audit_logs', logId), {
        logId,
        actorUid: params.adminUid,
        actorEmail: params.adminEmail,
        actorRole: params.adminRole,
        action: 'CASH_WITHDRAWAL_SETTLED',
        targetType: 'CASH_WITHDRAWAL',
        targetId: wd.withdrawalId,
        reason: `صرف نقدي مجاني بقيمة ${formatMinorUnits(wd.amountMinor, wd.currency)}`,
        outcome: 'SUCCESS',
        createdAt: serverTimestamp(),
      });
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `cash_withdrawals/${params.withdrawal.withdrawalId}`);
  }
}

export async function adminDepositOrCorporateTransfer(params: {
  adminUid: string;
  adminEmail: string;
  adminRole: AdminRole;
  targetUid: string;
  targetName: string;
  currency: Currency;
  amountMinor: number;
  fundingType: 'PERSONAL_DEPOSIT' | 'CORPORATE_DISBURSEMENT' | 'AID_ALLOCATION';
  aidProgram?: AidProgramDoc | null;
  reason: string;
}): Promise<string> {
  const txId = `tx_adm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const referenceNumber = generateReferenceNumber(params.fundingType === 'AID_ALLOCATION' ? 'AID' : 'CRP');
  const recipientSmsMsgId = `sms_dep_${txId}`.slice(0, 128);
  const nowStr = formatArabicSmsDate(new Date());

  try {
    const depMeta = await runTransaction(db, async (tx) => {
      const walletRef = doc(db, 'wallets', `${params.targetUid}_${params.currency}`);
      const corpRef = doc(db, 'corporate_account', 'summary');
      const targetUserRef = doc(db, 'users', params.targetUid);
      const targetPrivRef = doc(db, 'users', params.targetUid, 'private', 'profile');

      const [walletSnap, corpSnap, targetUserSnap, targetPrivSnap] = await Promise.all([
        tx.get(walletRef),
        tx.get(corpRef),
        tx.get(targetUserRef),
        tx.get(targetPrivRef),
      ]);

      if (!walletSnap.exists()) {
        throw new Error('محفظة المستفيد غير موجودة لهذه العملة');
      }
      const w = walletSnap.data() as WalletDoc;

      let newPersonal = w.personalAvailableMinor;
      let newAid = w.aidAvailableMinor;
      let fundingSourceId = 'CORPORATE_TREASURY';
      let aidProgramId = '';
      const recipientBalanceBeforeMinor =
        params.fundingType === 'AID_ALLOCATION' ? w.aidAvailableMinor : w.personalAvailableMinor;

      if (params.fundingType === 'AID_ALLOCATION') {
        if (!params.aidProgram) throw new Error('يرجى اختيار برنامج المساعدة');
        const progRef = doc(db, 'aid_programs', params.aidProgram.programId);
        const progSnap = await tx.get(progRef);
        if (!progSnap.exists()) throw new Error('برنامج المساعدة غير موجود');
        const prog = progSnap.data() as AidProgramDoc;
        if (prog.disbursedMinor + params.amountMinor > prog.totalFundingMinor) {
          throw new Error('المبلغ يتجاوز الرصيد المتاح في برنامج المساعدة');
        }
        newAid += params.amountMinor;
        fundingSourceId = prog.fundingSourceId;
        aidProgramId = prog.programId;

        tx.update(progRef, {
          disbursedMinor: prog.disbursedMinor + params.amountMinor,
          updatedAt: serverTimestamp(),
        });

        const allocId = `alloc_${Date.now()}`;
        tx.set(doc(db, 'aid_allocations', allocId), {
          allocationId: allocId,
          programId: prog.programId,
          programName: prog.name,
          fundingSourceId: prog.fundingSourceId,
          funderName: prog.funderName,
          uid: params.targetUid,
          beneficiaryName: params.targetName.slice(0, 150),
          currency: params.currency,
          amountMinor: params.amountMinor,
          remainingMinor: params.amountMinor,
          status: 'ACTIVE',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        newPersonal += params.amountMinor;
        if (params.fundingType === 'CORPORATE_DISBURSEMENT' && corpSnap.exists() && params.currency === 'ILS') {
          const corp = corpSnap.data() as CorporateAccountDoc;
          if (corp.operatingBalanceIlsMinor < params.amountMinor) {
            throw new Error('الرصيد التشغيلي للشركة غير كافٍ');
          }
          tx.update(corpRef, {
            operatingBalanceIlsMinor: corp.operatingBalanceIlsMinor - params.amountMinor,
            updatedAt: serverTimestamp(),
          });
        }
      }

      const recipientBalanceAfterMinor = params.fundingType === 'AID_ALLOCATION' ? newAid : newPersonal;
      const senderDisplayName =
        params.fundingType === 'AID_ALLOCATION'
          ? params.aidProgram?.funderName || 'صندوق المساعدات'
          : 'خزينة شركة الركن';

      const smsOperation: SmsTemplateOperationType =
        params.fundingType === 'AID_ALLOCATION' ? 'AID_ALLOCATION_ADDED' : 'TRANSFER_RECEIVED';
      const targetPhone = targetPrivSnap.exists() ? String(targetPrivSnap.data().phoneE164 || '') : '';
      const targetNationalId = targetPrivSnap.exists() ? String(targetPrivSnap.data().nationalId || '') : '';
      const targetAccNo = targetUserSnap.exists() ? String(targetUserSnap.data().accountNumber || '') : '';

      const smsVars: SmsTemplateVariables = {
        beneficiaryName: params.targetName,
        familyNumber: targetAccNo || '—',
        nationalId: targetNationalId || '—',
        amount: formatMinorUnits(params.amountMinor, params.currency),
        currentBalance: formatMinorUnits(recipientBalanceAfterMinor, params.currency),
        senderName: senderDisplayName,
        date: nowStr,
        movementNumber: referenceNumber,
        transactionNumber: txId,
      };
      const previewText = renderSmsTemplate(
        DEFAULT_SMS_TEMPLATES.find((d) => d.operationType === smsOperation)!.body,
        smsVars
      ).slice(0, 480);

      tx.set(doc(db, 'ledger_transactions', txId), {
        txId,
        referenceNumber,
        idempotencyKey: txId,
        type: params.fundingType === 'PERSONAL_DEPOSIT' ? 'DEPOSIT' : 'CORPORATE_DISBURSEMENT',
        currency: params.currency,
        senderUid: params.adminUid,
        recipientUid: params.targetUid,
        senderName: senderDisplayName.slice(0, 150),
        recipientName: params.targetName.slice(0, 150),
        amountMinor: params.amountMinor,
        feeMinor: 0,
        totalDebitMinor: params.amountMinor,
        feeRuleSnapshot: 'CORP_OR_AID_ZERO_FEE',
        fundingSourceId,
        aidProgramId,
        lineageClassification: params.fundingType === 'AID_ALLOCATION' ? 'AID_RESTRICTED' : 'CORPORATE',
        status: 'POSTED',
        note: params.reason.slice(0, 240),
        senderBalanceBeforeMinor: 0,
        senderBalanceAfterMinor: 0,
        recipientBalanceBeforeMinor,
        recipientBalanceAfterMinor,
        recipientSmsMsgId,
        senderSmsStatus: 'NONE',
        recipientSmsStatus: targetPhone ? 'QUEUED' : 'FAILED',
        recipientSmsError: targetPhone ? '' : 'لا يوجد رقم جوال مسجل للمستفيد',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const debitEntryId = `${txId}_d1`;
      const creditEntryId = `${txId}_c1`;
      tx.set(doc(db, 'ledger_entries', debitEntryId), {
        entryId: debitEntryId,
        txId,
        referenceNumber,
        uid: 'RUKN_CORP',
        accountCode: params.fundingType === 'AID_ALLOCATION' ? 'AID_POOL' : 'COMPANY_OPERATING',
        direction: 'DEBIT',
        currency: params.currency,
        amountMinor: params.amountMinor,
        balanceAfterMinor: 0,
        fundingSourceId,
        createdAt: serverTimestamp(),
      });
      tx.set(doc(db, 'ledger_entries', creditEntryId), {
        entryId: creditEntryId,
        txId,
        referenceNumber,
        uid: params.targetUid,
        accountCode: params.fundingType === 'AID_ALLOCATION' ? 'USER_AID_WALLET' : 'USER_PERSONAL_WALLET',
        direction: 'CREDIT',
        currency: params.currency,
        amountMinor: params.amountMinor,
        balanceAfterMinor: recipientBalanceAfterMinor,
        fundingSourceId,
        createdAt: serverTimestamp(),
      });

      tx.update(walletRef, {
        personalAvailableMinor: newPersonal,
        aidAvailableMinor: newAid,
        lastTxId: txId,
        updatedAt: serverTimestamp(),
      });

      tx.set(doc(db, 'sms_outbox', recipientSmsMsgId), {
        msgId: recipientSmsMsgId,
        uid: params.targetUid,
        purpose: smsOperation,
        maskedRecipient: targetPhone ? maskPhone(targetPhone) : '****',
        messagePreview: previewText,
        status: targetPhone ? 'QUEUED' : 'FAILED',
        attempts: 0,
        relatedTxId: txId,
        relatedTxRef: referenceNumber,
        recipientRole: 'BENEFICIARY',
        templateOperation: smsOperation,
        createdByUid: params.adminUid,
        balanceBeforeMinor: recipientBalanceBeforeMinor,
        balanceAfterMinor: recipientBalanceAfterMinor,
        currency: params.currency,
        errorMessage: targetPhone ? '' : 'لا يوجد رقم جوال مسجل للمستفيد',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const logId = `aud_dep_${Date.now()}`;
      tx.set(doc(db, 'audit_logs', logId), {
        logId,
        actorUid: params.adminUid,
        actorEmail: params.adminEmail,
        actorRole: params.adminRole,
        action: params.fundingType,
        targetType: 'WALLET',
        targetId: `${params.targetUid}_${params.currency}`,
        reason: params.reason.slice(0, 300),
        outcome: 'SUCCESS',
        createdAt: serverTimestamp(),
      });

      return {
        smsOperation,
        targetPhone,
        smsVars,
      };
    });

    if (depMeta.targetPhone) {
      await dispatchTemplatedSmsAndSyncOutbox({
        msgId: recipientSmsMsgId,
        uid: params.targetUid,
        purpose: depMeta.smsOperation,
        toPhoneE164: depMeta.targetPhone,
        variables: depMeta.smsVars,
        relatedTxId: txId,
        relatedTxRef: referenceNumber,
        recipientRole: 'BENEFICIARY',
        createdByUid: params.adminUid,
        alreadyExists: true,
        ledgerSyncSide: 'BENEFICIARY',
      });
    }

    return referenceNumber;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'ledger_transactions');
  }
}

export async function adminReverseLedgerTransaction(params: {
  originalTx: LedgerTransactionDoc;
  adminUid: string;
  adminEmail: string;
  adminRole: AdminRole;
  reason: string;
}): Promise<string> {
  if (params.originalTx.status === 'REVERSED') {
    throw new Error('تم عكس هذه العملية مسبقاً');
  }
  const revTxId = `tx_rev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const revRef = generateReferenceNumber('REV');
  const revSmsMsgId = `sms_rev_${revTxId}`.slice(0, 128);
  const nowStr = formatArabicSmsDate(new Date());

  try {
    const revMeta = await runTransaction(db, async (tx) => {
      const origDocRef = doc(db, 'ledger_transactions', params.originalTx.txId);
      const senderWalletRef = doc(db, 'wallets', `${params.originalTx.senderUid}_${params.originalTx.currency}`);
      const recipientWalletRef = doc(db, 'wallets', `${params.originalTx.recipientUid}_${params.originalTx.currency}`);
      const origSenderPrivRef = doc(db, 'users', params.originalTx.senderUid, 'private', 'profile');

      const [origSnap, senderSnap, recipientSnap, origSenderPrivSnap] = await Promise.all([
        tx.get(origDocRef),
        tx.get(senderWalletRef),
        tx.get(recipientWalletRef),
        tx.get(origSenderPrivRef),
      ]);

      if (!origSnap.exists()) throw new Error('العملية الأصلية غير موجودة');

      let origSenderBefore = 0;
      let origSenderAfter = 0;
      let origRecipientBefore = 0;
      let origRecipientAfter = 0;

      if (senderSnap.exists() && recipientSnap.exists()) {
        const sw = senderSnap.data() as WalletDoc;
        const rw = recipientSnap.data() as WalletDoc;
        if (rw.personalAvailableMinor < params.originalTx.amountMinor) {
          throw new Error('رصيد المستفيد الحالي لا يكفي لإتمام القيد العكسي الآلي — يرجى فتح نزاع امتثال');
        }
        origRecipientBefore = rw.personalAvailableMinor;
        origRecipientAfter = rw.personalAvailableMinor - params.originalTx.amountMinor;
        origSenderBefore = sw.personalAvailableMinor;
        origSenderAfter = sw.personalAvailableMinor + params.originalTx.amountMinor;

        tx.update(recipientWalletRef, {
          personalAvailableMinor: origRecipientAfter,
          lastTxId: revTxId,
          updatedAt: serverTimestamp(),
        });
        tx.update(senderWalletRef, {
          personalAvailableMinor: origSenderAfter,
          lastTxId: revTxId,
          updatedAt: serverTimestamp(),
        });
      }

      tx.update(origDocRef, {
        status: 'REVERSED',
        reversalOfTxId: revTxId,
        updatedAt: serverTimestamp(),
      });

      const origSenderPhone = origSenderPrivSnap.exists() ? String(origSenderPrivSnap.data().phoneE164 || '') : '';
      const cancelVars: SmsTemplateVariables = {
        beneficiaryName: params.originalTx.senderName || 'عميلنا العزيز',
        amount: formatMinorUnits(params.originalTx.amountMinor, params.originalTx.currency),
        currentBalance: formatMinorUnits(origSenderAfter, params.originalTx.currency),
        senderName: params.originalTx.recipientName || 'محفظة الركن',
        date: nowStr,
        movementNumber: revRef,
        transactionNumber: params.originalTx.referenceNumber,
      };
      const cancelPreview = renderSmsTemplate(
        DEFAULT_SMS_TEMPLATES.find((d) => d.operationType === 'TRANSACTION_CANCELLED')!.body,
        cancelVars
      ).slice(0, 480);

      tx.set(doc(db, 'ledger_transactions', revTxId), {
        txId: revTxId,
        referenceNumber: revRef,
        idempotencyKey: revTxId,
        type: 'REVERSAL',
        currency: params.originalTx.currency,
        senderUid: params.originalTx.recipientUid,
        recipientUid: params.originalTx.senderUid,
        senderName: params.originalTx.recipientName || 'المستفيد',
        recipientName: params.originalTx.senderName || 'المرسل',
        amountMinor: params.originalTx.amountMinor,
        feeMinor: 0,
        totalDebitMinor: params.originalTx.amountMinor,
        feeRuleSnapshot: 'ADMIN_REVERSAL',
        fundingSourceId: params.originalTx.fundingSourceId || 'REVERSAL',
        aidProgramId: params.originalTx.aidProgramId || '',
        lineageClassification: params.originalTx.lineageClassification,
        status: 'POSTED',
        reversalOfTxId: params.originalTx.txId,
        note: `عكس قيد للعملية ${params.originalTx.referenceNumber}: ${params.reason}`.slice(0, 240),
        senderBalanceBeforeMinor: origRecipientBefore,
        senderBalanceAfterMinor: origRecipientAfter,
        recipientBalanceBeforeMinor: origSenderBefore,
        recipientBalanceAfterMinor: origSenderAfter,
        recipientSmsMsgId: revSmsMsgId,
        senderSmsStatus: 'NONE',
        recipientSmsStatus: origSenderPhone ? 'QUEUED' : 'NONE',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (origSenderPhone) {
        tx.set(doc(db, 'sms_outbox', revSmsMsgId), {
          msgId: revSmsMsgId,
          uid: params.originalTx.senderUid,
          purpose: 'TRANSACTION_CANCELLED',
          maskedRecipient: maskPhone(origSenderPhone),
          messagePreview: cancelPreview,
          status: 'QUEUED',
          attempts: 0,
          relatedTxId: revTxId,
          relatedTxRef: revRef,
          recipientRole: 'BENEFICIARY',
          templateOperation: 'TRANSACTION_CANCELLED',
          createdByUid: params.adminUid,
          balanceBeforeMinor: origSenderBefore,
          balanceAfterMinor: origSenderAfter,
          currency: params.originalTx.currency,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      const logId = `aud_rev_${Date.now()}`;
      tx.set(doc(db, 'audit_logs', logId), {
        logId,
        actorUid: params.adminUid,
        actorEmail: params.adminEmail,
        actorRole: params.adminRole,
        action: 'LEDGER_REVERSAL',
        targetType: 'LEDGER_TX',
        targetId: params.originalTx.txId,
        reason: params.reason.slice(0, 300),
        outcome: 'SUCCESS',
        createdAt: serverTimestamp(),
      });

      return { origSenderPhone, cancelVars };
    });

    if (revMeta.origSenderPhone) {
      await dispatchTemplatedSmsAndSyncOutbox({
        msgId: revSmsMsgId,
        uid: params.originalTx.senderUid,
        purpose: 'TRANSACTION_CANCELLED',
        toPhoneE164: revMeta.origSenderPhone,
        variables: revMeta.cancelVars,
        relatedTxId: revTxId,
        relatedTxRef: revRef,
        recipientRole: 'BENEFICIARY',
        createdByUid: params.adminUid,
        alreadyExists: true,
        ledgerSyncSide: 'BENEFICIARY',
      });
    }

    return revRef;
  } catch (error) {
    if (error instanceof Error && error.message.includes('لا يكفي')) throw error;
    handleFirestoreError(error, OperationType.WRITE, `ledger_transactions/${params.originalTx.txId}`);
  }
}

/**
 * Decoupled Retry Engine for Sender or Beneficiary SMS notifications.
 * Strictly NEVER modifies financial balances or settlement state.
 */
export async function retryLedgerTransactionSms(params: {
  tx: LedgerTransactionDoc;
  side: 'SENDER' | 'BENEFICIARY';
  adminUid: string;
  adminEmail: string;
  adminRole: AdminRole;
  overrideTemplateId?: string;
}): Promise<{ ok: boolean; error?: string; messageId?: string }> {
  const { tx, side } = params;
  const targetUid = side === 'SENDER' ? tx.senderUid : tx.recipientUid;
  const existingMsgId =
    side === 'SENDER'
      ? tx.senderSmsMsgId || `sms_snd_${tx.txId}`.slice(0, 128)
      : tx.recipientSmsMsgId || `sms_rcv_${tx.txId}`.slice(0, 128);

  if (!targetUid || targetUid === 'RUKN_CORP' || targetUid.startsWith('rail_')) {
    return { ok: false, error: 'هذا الطرف ليس حساب عميل لاستقبال رسائل SMS' };
  }

  let operation: SmsTemplateOperationType = side === 'SENDER' ? 'TRANSFER_SENT' : 'TRANSFER_RECEIVED';
  if (side === 'BENEFICIARY' && tx.type === 'CORPORATE_DISBURSEMENT' && tx.lineageClassification === 'AID_RESTRICTED') {
    operation = 'AID_ALLOCATION_ADDED';
  } else if (tx.type === 'REVERSAL') {
    operation = 'TRANSACTION_CANCELLED';
  }

  const outboxSnap = await getDoc(doc(db, 'sms_outbox', existingMsgId)).catch(() => null);
  const alreadyExists = Boolean(outboxSnap?.exists());

  let targetPhone = '';
  let targetNationalId = '—';
  let targetAccountNumber = '—';
  let currentBalanceMinor =
    side === 'SENDER' ? tx.senderBalanceAfterMinor : tx.recipientBalanceAfterMinor;

  const [privSnap, userSnap, walletSnap] = await Promise.all([
    getDoc(doc(db, 'users', targetUid, 'private', 'profile')).catch(() => null),
    getDoc(doc(db, 'users', targetUid)).catch(() => null),
    typeof currentBalanceMinor !== 'number'
      ? getDoc(doc(db, 'wallets', `${targetUid}_${tx.currency}`)).catch(() => null)
      : Promise.resolve(null),
  ]);

  if (privSnap?.exists()) {
    targetPhone = String(privSnap.data().phoneE164 || '');
    targetNationalId = String(privSnap.data().nationalId || '—');
  }
  if (userSnap?.exists()) {
    targetAccountNumber = String(userSnap.data().accountNumber || '—');
  }
  if (typeof currentBalanceMinor !== 'number' && walletSnap?.exists()) {
    const wd = walletSnap.data() as WalletDoc;
    currentBalanceMinor =
      operation === 'AID_ALLOCATION_ADDED' ? wd.aidAvailableMinor : wd.personalAvailableMinor;
  }

  const txDateStr = tx.createdAt?.toDate
    ? formatArabicSmsDate(tx.createdAt.toDate())
    : formatArabicSmsDate(new Date());

  const vars: SmsTemplateVariables = {
    beneficiaryName:
      side === 'BENEFICIARY' ? tx.recipientName || 'المستفيد' : tx.recipientName || tx.senderName || 'المستفيد',
    familyNumber: targetAccountNumber,
    nationalId: targetNationalId,
    amount: formatMinorUnits(tx.amountMinor, tx.currency),
    currentBalance:
      typeof currentBalanceMinor === 'number'
        ? formatMinorUnits(currentBalanceMinor, tx.currency)
        : '—',
    senderName: tx.senderName || 'محفظة الركن',
    date: txDateStr,
    movementNumber: tx.referenceNumber,
    transactionNumber: tx.txId,
  };

  const result = await dispatchTemplatedSmsAndSyncOutbox({
    msgId: existingMsgId,
    uid: targetUid,
    purpose: operation,
    templateId: params.overrideTemplateId,
    toPhoneE164: targetPhone || undefined,
    variables: vars,
    relatedTxId: tx.txId,
    relatedTxRef: tx.referenceNumber,
    recipientRole: side,
    createdByUid: params.adminUid,
    balanceBeforeMinor:
      side === 'SENDER' ? tx.senderBalanceBeforeMinor : tx.recipientBalanceBeforeMinor,
    balanceAfterMinor: currentBalanceMinor,
    currency: tx.currency,
    alreadyExists,
    isRetry: true,
    ledgerSyncSide: side,
  });

  await logAdminAuditAction({
    actorUid: params.adminUid,
    actorEmail: params.adminEmail,
    actorRole: params.adminRole,
    action: side === 'SENDER' ? 'RETRY_TX_SMS_SENDER' : 'RETRY_TX_SMS_BENEFICIARY',
    targetType: 'LEDGER_TX',
    targetId: tx.txId,
    reason: result.ok
      ? `إعادة إرسال ناجحة لرسالة ${side} (#${result.messageId || 'OK'})`
      : `فشل إعادة الإرسال: ${result.error || 'خطأ'}`,
  });

  return result;
}

export async function adminSendTemplateSmsNotification(params: {
  targetUid: string;
  targetName: string;
  operationType: SmsTemplateOperationType;
  templateId?: string;
  customMessage?: string;
  variables: SmsTemplateVariables;
  adminUid: string;
  adminEmail: string;
  adminRole: AdminRole;
}): Promise<{ ok: boolean; msgId: string; messageId?: string; preview?: string; error?: string }> {
  const msgId = `sms_adm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const privSnap = await getDoc(doc(db, 'users', params.targetUid, 'private', 'profile')).catch(() => null);
  const toPhoneE164 = privSnap?.exists() ? String(privSnap.data().phoneE164 || '') : '';
  const nationalId = privSnap?.exists() ? String(privSnap.data().nationalId || '') : '';

  const result = await dispatchTemplatedSmsAndSyncOutbox({
    msgId,
    uid: params.targetUid,
    purpose: params.operationType,
    templateId: params.templateId,
    toPhoneE164: toPhoneE164 || undefined,
    customMessage: params.customMessage,
    variables: {
      ...params.variables,
      beneficiaryName: params.variables.beneficiaryName || params.targetName,
      nationalId: params.variables.nationalId || nationalId || '—',
      date: params.variables.date || formatArabicSmsDate(new Date()),
    },
    recipientRole: 'BENEFICIARY',
    createdByUid: params.adminUid,
    alreadyExists: false,
  });

  await logAdminAuditAction({
    actorUid: params.adminUid,
    actorEmail: params.adminEmail,
    actorRole: params.adminRole,
    action: `DISPATCH_TEMPLATE_SMS_${params.operationType}`,
    targetType: 'USER',
    targetId: params.targetUid,
    reason: result.ok ? `تم الإرسال (#${result.messageId || 'OK'})` : result.error || 'فشل الإرسال',
  });

  return result;
}

export async function notifyCitizenProfileUpdatedSms(params: {
  uid: string;
  displayName: string;
  accountNumber: string;
  updateSummary?: string;
}): Promise<void> {
  const msgId = `sms_prof_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  await dispatchTemplatedSmsAndSyncOutbox({
    msgId,
    uid: params.uid,
    purpose: 'PROFILE_UPDATED',
    variables: {
      beneficiaryName: params.displayName,
      familyNumber: params.accountNumber,
      date: formatArabicSmsDate(new Date()),
      transactionNumber: params.updateSummary || `SEC-${String(Date.now()).slice(-6)}`,
      movementNumber: `PROF-${String(Date.now()).slice(-6)}`,
    },
    recipientRole: 'USER',
    createdByUid: params.uid,
    alreadyExists: false,
  }).catch(() => undefined);
}

export async function payMonthlySmsSubscription(params: {
  uid: string;
  customerName: string;
  feeMinor: number;
}): Promise<string> {
  const monthKey = new Date().toISOString().slice(0, 7);
  const txId = `tx_sub_${params.uid}_${monthKey}`;
  const referenceNumber = generateReferenceNumber('SMS');

  try {
    await runTransaction(db, async (tx) => {
      const userRef = doc(db, 'users', params.uid);
      const walletRef = doc(db, 'wallets', `${params.uid}_ILS`);
      const existingSubRef = doc(db, 'ledger_transactions', txId);

      const [userSnap, walletSnap, existingSubSnap] = await Promise.all([
        tx.get(userRef),
        tx.get(walletRef),
        tx.get(existingSubRef),
      ]);

      if (existingSubSnap.exists()) {
        throw new Error(`تم تحصيل اشتراك خدمة الرسائل لشهر ${monthKey} مسبقاً`);
      }
      if (!userSnap.exists()) throw new Error('الحساب غير موجود');
      const user = userSnap.data() as CustomerAccountDoc;
      if (!user.smsSubscriptionConsent) {
        throw new Error('يرجى تفعيل الموافقة على الاشتراك الشهري (5 ₪) أولاً');
      }
      if (!walletSnap.exists()) throw new Error('محفظة الشيكل غير موجودة');
      const w = walletSnap.data() as WalletDoc;

      // ANY policy: deduct from available personal or free aid balance, never go negative
      let newPersonal = w.personalAvailableMinor;
      let newAid = w.aidAvailableMinor;
      let sourceLabel = 'PERSONAL_WALLET';

      if (w.personalAvailableMinor >= params.feeMinor) {
        newPersonal -= params.feeMinor;
      } else if (w.aidAvailableMinor >= params.feeMinor) {
        newAid -= params.feeMinor;
        sourceLabel = 'AID_WALLET_PERMITTED';
      } else {
        throw new Error('الرصيد المتاح غير كافٍ — تم تسجيل الرسوم غير محصلة دون رصيد سالب');
      }

      tx.set(existingSubRef, {
        txId,
        referenceNumber,
        idempotencyKey: txId,
        type: 'SUBSCRIPTION_FEE',
        currency: 'ILS',
        senderUid: params.uid,
        recipientUid: 'RUKN_CORP',
        senderName: params.customerName.slice(0, 150),
        recipientName: 'إيرادات اشتراكات الركن SMS',
        amountMinor: params.feeMinor,
        feeMinor: 0,
        totalDebitMinor: params.feeMinor,
        feeRuleSnapshot: `MONTHLY_SMS_${monthKey}`,
        fundingSourceId: sourceLabel,
        aidProgramId: '',
        lineageClassification: 'PERSONAL',
        status: 'POSTED',
        note: `اشتراك خدمة رسائل SMS الشهري (${monthKey})`,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      tx.update(walletRef, {
        personalAvailableMinor: newPersonal,
        aidAvailableMinor: newAid,
        lastTxId: txId,
        updatedAt: serverTimestamp(),
      });
    });

    await updateDoc(doc(db, 'corporate_account', 'summary'), {
      subscriptionRevenueIlsMinor: increment(params.feeMinor),
      updatedAt: serverTimestamp(),
    }).catch(() => undefined);

    return referenceNumber;
  } catch (error) {
    if (error instanceof Error && (error.message.includes('مسبقاً') || error.message.includes('كافٍ') || error.message.includes('الموافقة'))) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `ledger_transactions/${txId}`);
  }
}

export async function payApprovedMerchant(params: {
  uid: string;
  customerName: string;
  merchant: MerchantDoc;
  amountMinor: number;
  sourcePocket: 'PERSONAL' | 'AID';
}): Promise<{ txId: string; referenceNumber: string }> {
  if (params.merchant.status !== 'APPROVED') {
    throw new Error('التاجر غير معتمد حالياً');
  }
  const txId = `tx_mrc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const referenceNumber = generateReferenceNumber('PAY');

  try {
    await runTransaction(db, async (tx) => {
      const userRef = doc(db, 'users', params.uid);
      const walletRef = doc(db, 'wallets', `${params.uid}_${params.merchant.currency}`);
      const merchantRef = doc(db, 'merchants', params.merchant.merchantId);

      const [userSnap, walletSnap, merchantSnap] = await Promise.all([
        tx.get(userRef),
        tx.get(walletRef),
        tx.get(merchantRef),
      ]);

      if (!userSnap.exists() || userSnap.data().kycStatus !== 'VERIFIED') {
        throw new Error('يجب اعتماد توثيق الحساب قبل الدفع للتجار');
      }
      if (!walletSnap.exists() || !merchantSnap.exists()) {
        throw new Error('المحفظة أو حساب التاجر غير موجود');
      }
      const w = walletSnap.data() as WalletDoc;
      const m = merchantSnap.data() as MerchantDoc;

      const newPersonal =
        params.sourcePocket === 'PERSONAL' ? w.personalAvailableMinor - params.amountMinor : w.personalAvailableMinor;
      const newAid =
        params.sourcePocket === 'AID' ? w.aidAvailableMinor - params.amountMinor : w.aidAvailableMinor;

      if (newPersonal < 0 || newAid < 0) {
        throw new Error('الرصيد المتاح غير كافٍ لإتمام الشراء');
      }

      tx.set(doc(db, 'ledger_transactions', txId), {
        txId,
        referenceNumber,
        idempotencyKey: txId,
        type: 'MERCHANT_PAYMENT',
        currency: params.merchant.currency,
        senderUid: params.uid,
        recipientUid: params.merchant.merchantId,
        senderName: params.customerName.slice(0, 150),
        recipientName: params.merchant.name.slice(0, 140),
        amountMinor: params.amountMinor,
        feeMinor: 0,
        totalDebitMinor: params.amountMinor,
        feeRuleSnapshot: 'MERCHANT_POS_0_FEE',
        fundingSourceId: params.sourcePocket === 'AID' ? 'AID_MERCHANT_ELIGIBLE' : 'PERSONAL_WALLET',
        aidProgramId: '',
        lineageClassification: params.sourcePocket === 'AID' ? 'AID_RESTRICTED' : 'PERSONAL',
        status: 'POSTED',
        note: `شراء لدى ${params.merchant.name}`,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      tx.update(walletRef, {
        personalAvailableMinor: newPersonal,
        aidAvailableMinor: newAid,
        lastTxId: txId,
        updatedAt: serverTimestamp(),
      });

      tx.update(merchantRef, {
        settlementBalanceMinor: m.settlementBalanceMinor + params.amountMinor,
        updatedAt: serverTimestamp(),
      });
    });

    return { txId, referenceNumber };
  } catch (error) {
    if (error instanceof Error && (error.message.includes('كافٍ') || error.message.includes('توثيق'))) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `merchants/${params.merchant.merchantId}`);
  }
}

export async function executeFxConversion(params: {
  uid: string;
  customerName: string;
  fromCurrency: Currency;
  toCurrency: Currency;
  amountMinor: number;
  usdToIls: number;
  jodToIls: number;
  egpToIls?: number;
  pairRateOverride?: number;
  spreadBps: number;
}): Promise<{ txId: string; referenceNumber: string; creditMinor: number }> {
  const quote = calculateFxQuote({
    amountMinor: params.amountMinor,
    fromCurrency: params.fromCurrency,
    toCurrency: params.toCurrency,
    usdToIls: params.usdToIls,
    jodToIls: params.jodToIls,
    egpToIls: params.egpToIls,
    pairRateOverride: params.pairRateOverride,
    spreadBps: params.spreadBps,
  });
  if (!quote.allowed) {
    throw new Error(quote.reason || 'تعذر احتساب سعر الصرف');
  }

  const txId = `tx_fx_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const referenceNumber = generateReferenceNumber('FX');

  try {
    await runTransaction(db, async (tx) => {
      const userRef = doc(db, 'users', params.uid);
      const fromWalletRef = doc(db, 'wallets', `${params.uid}_${params.fromCurrency}`);
      const toWalletRef = doc(db, 'wallets', `${params.uid}_${params.toCurrency}`);

      const [userSnap, fromSnap, toSnap] = await Promise.all([
        tx.get(userRef),
        tx.get(fromWalletRef),
        tx.get(toWalletRef),
      ]);

      if (!userSnap.exists() || userSnap.data().kycStatus !== 'VERIFIED') {
        throw new Error('يجب اعتماد توثيق الحساب قبل استخدام خدمة صرف العملات');
      }
      if (!fromSnap.exists() || !toSnap.exists()) {
        throw new Error('إحدى محافظ العملات غير مهيأة');
      }
      const fw = fromSnap.data() as WalletDoc;
      const tw = toSnap.data() as WalletDoc;
      if (fw.status !== 'ACTIVE' || tw.status !== 'ACTIVE') {
        throw new Error('إحدى المحافظ مجمدة أو مقيدة حالياً');
      }
      if (fw.personalAvailableMinor < quote.sourceDebitMinor) {
        throw new Error('الرصيد الشخصي المتاح في العملة المصدر غير كافٍ');
      }

      const newFromBal = fw.personalAvailableMinor - quote.sourceDebitMinor;
      const newToBal = tw.personalAvailableMinor + quote.targetCreditMinor;

      tx.set(doc(db, 'ledger_transactions', txId), {
        txId,
        referenceNumber,
        idempotencyKey: txId,
        type: 'FX_EXCHANGE',
        currency: params.toCurrency,
        senderUid: params.uid,
        recipientUid: params.uid,
        senderName: `${params.customerName.slice(0, 100)} (${params.fromCurrency})`,
        recipientName: `${params.customerName.slice(0, 100)} (${params.toCurrency})`,
        amountMinor: quote.targetCreditMinor,
        feeMinor: quote.spreadRevenueIlsMinor,
        totalDebitMinor: quote.sourceDebitMinor,
        feeRuleSnapshot: quote.rateSnapshot,
        fundingSourceId: `FX_${params.fromCurrency}_${params.toCurrency}`,
        aidProgramId: '',
        lineageClassification: 'PERSONAL',
        status: 'POSTED',
        note: `تحويل عملة ${formatMinorUnits(quote.sourceDebitMinor, params.fromCurrency)} إلى ${formatMinorUnits(quote.targetCreditMinor, params.toCurrency)}`.slice(0, 240),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      tx.set(doc(db, 'ledger_entries', `${txId}_d1`), {
        entryId: `${txId}_d1`,
        txId,
        referenceNumber,
        uid: params.uid,
        accountCode: `USER_FX_OUT_${params.fromCurrency}`,
        direction: 'DEBIT',
        currency: params.fromCurrency,
        amountMinor: quote.sourceDebitMinor,
        balanceAfterMinor: newFromBal,
        fundingSourceId: 'FX_ENGINE',
        createdAt: serverTimestamp(),
      });

      tx.set(doc(db, 'ledger_entries', `${txId}_c1`), {
        entryId: `${txId}_c1`,
        txId,
        referenceNumber,
        uid: params.uid,
        accountCode: `USER_FX_IN_${params.toCurrency}`,
        direction: 'CREDIT',
        currency: params.toCurrency,
        amountMinor: quote.targetCreditMinor,
        balanceAfterMinor: newToBal,
        fundingSourceId: 'FX_ENGINE',
        createdAt: serverTimestamp(),
      });

      tx.update(fromWalletRef, {
        personalAvailableMinor: newFromBal,
        lastTxId: txId,
        updatedAt: serverTimestamp(),
      });

      tx.update(toWalletRef, {
        personalAvailableMinor: newToBal,
        lastTxId: txId,
        updatedAt: serverTimestamp(),
      });
    });

    if (quote.spreadRevenueIlsMinor > 0) {
      await updateDoc(doc(db, 'corporate_account', 'summary'), {
        serviceRevenueIlsMinor: increment(quote.spreadRevenueIlsMinor),
        updatedAt: serverTimestamp(),
      }).catch(() => undefined);
    }

    return { txId, referenceNumber, creditMinor: quote.targetCreditMinor };
  } catch (error) {
    if (error instanceof Error && (error.message.includes('كافٍ') || error.message.includes('توثيق') || error.message.includes('مجمدة'))) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, 'ledger_transactions');
  }
}

export async function createPaymentRequest(params: {
  requesterUid: string;
  requesterName: string;
  requesterAccountNumber: string;
  payerUid?: string;
  payerAccountNumber?: string;
  currency: Currency;
  amountMinor: number;
  title: string;
  note?: string;
}): Promise<PaymentRequestDoc> {
  if (params.amountMinor <= 0) {
    throw new Error('يجب أن يكون مبلغ طلب الدفع أكبر من صفر');
  }
  if (params.payerUid && params.payerUid === params.requesterUid) {
    throw new Error('لا يمكن إصدار طلب دفع لنفس الحساب');
  }
  const referenceCode = generateReferenceNumber('REQ');
  const reqId = referenceCode;

  try {
    const docPayload = {
      reqId,
      referenceCode,
      requesterUid: params.requesterUid,
      requesterName: params.requesterName.trim().slice(0, 140),
      requesterAccountNumber: params.requesterAccountNumber,
      payerUid: params.payerUid || '',
      payerAccountNumber: params.payerAccountNumber || '',
      currency: params.currency,
      amountMinor: params.amountMinor,
      title: params.title.trim().slice(0, 140),
      note: (params.note || '').trim().slice(0, 240),
      status: 'PENDING' as const,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(doc(db, 'payment_requests', reqId), docPayload);
    return {
      ...docPayload,
      createdAt: undefined,
      updatedAt: undefined,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `payment_requests/${reqId}`);
  }
}

export async function lookupPaymentRequestByCode(code: string): Promise<PaymentRequestDoc | null> {
  const clean = code.trim().toUpperCase();
  if (!clean || !/^[a-zA-Z0-9_-]+$/.test(clean)) return null;
  try {
    const snap = await getDoc(doc(db, 'payment_requests', clean));
    return snap.exists() ? (snap.data() as PaymentRequestDoc) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `payment_requests/${clean}`);
  }
}

export async function settlePaymentRequest(params: {
  request: PaymentRequestDoc;
  payerUid: string;
  payerName: string;
  payerAccountNumber: string;
  over3000IlsFlatFeeMinor: number;
}): Promise<{ txId: string; referenceNumber: string; feeMinor: number }> {
  if (params.request.status !== 'PENDING') {
    throw new Error('تمت تسوية أو إلغاء طلب الدفع هذا مسبقاً');
  }
  if (params.request.requesterUid === params.payerUid) {
    throw new Error('لا يمكنك سداد طلب دفع صادر منك');
  }

  const transferResult = await executeAtomicP2PTransfer({
    senderUid: params.payerUid,
    senderName: params.payerName,
    recipientUid: params.request.requesterUid,
    recipientName: params.request.requesterName,
    currency: params.request.currency,
    amountMinor: params.request.amountMinor,
    sourcePocket: 'PERSONAL',
    idempotencyKey: `pr_${params.request.reqId}`,
    over3000IlsFlatFeeMinor: params.over3000IlsFlatFeeMinor,
    note: `سداد فاتورة ${params.request.referenceCode}: ${params.request.title}`,
  });

  try {
    await updateDoc(doc(db, 'payment_requests', params.request.reqId), {
      status: 'PAID',
      payerUid: params.payerUid,
      payerAccountNumber: params.payerAccountNumber,
      settledTxRef: transferResult.referenceNumber,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `payment_requests/${params.request.reqId}`);
  }

  return {
    txId: transferResult.txId,
    referenceNumber: transferResult.referenceNumber,
    feeMinor: transferResult.feeMinor,
  };
}

export async function declineOrCancelPaymentRequest(params: {
  request: PaymentRequestDoc;
  action: 'DECLINED' | 'CANCELLED';
}): Promise<void> {
  if (params.request.status !== 'PENDING') {
    throw new Error('الطلب لم يعد معلقاً');
  }
  try {
    await updateDoc(doc(db, 'payment_requests', params.request.reqId), {
      status: params.action,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `payment_requests/${params.request.reqId}`);
  }
}

export async function adminCreateMerchant(params: {
  name: string;
  merchantCode: string;
  category: string;
  city: string;
  currency: Currency;
  dailyLimitMinor: number;
  adminUid: string;
  adminEmail: string;
  adminRole: AdminRole;
}): Promise<void> {
  const merchantId = `merch_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
  try {
    await setDoc(doc(db, 'merchants', merchantId), {
      merchantId,
      name: params.name.trim().slice(0, 140),
      merchantCode: params.merchantCode.trim().toUpperCase().slice(0, 30),
      category: params.category.trim().slice(0, 60),
      city: params.city.trim().slice(0, 60),
      status: 'APPROVED',
      dailyLimitMinor: Math.max(0, Math.trunc(params.dailyLimitMinor)),
      settlementBalanceMinor: 0,
      currency: params.currency,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await logAdminAuditAction({
      actorUid: params.adminUid,
      actorEmail: params.adminEmail,
      actorRole: params.adminRole,
      action: 'CREATE_MERCHANT',
      targetType: 'MERCHANT',
      targetId: merchantId,
      reason: `إضافة تاجر معتمد: ${params.name}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `merchants/${merchantId}`);
  }
}

export async function adminSettleMerchantPayable(params: {
  merchant: MerchantDoc;
  adminUid: string;
  adminEmail: string;
  adminRole: AdminRole;
}): Promise<void> {
  if (params.merchant.settlementBalanceMinor <= 0) {
    throw new Error('لا توجد مستحقات معلقة للتسوية لهذا التاجر');
  }
  const settledAmount = params.merchant.settlementBalanceMinor;
  try {
    await updateDoc(doc(db, 'merchants', params.merchant.merchantId), {
      settlementBalanceMinor: 0,
      updatedAt: serverTimestamp(),
    });
    await logAdminAuditAction({
      actorUid: params.adminUid,
      actorEmail: params.adminEmail,
      actorRole: params.adminRole,
      action: 'SETTLE_MERCHANT_PAYABLE',
      targetType: 'MERCHANT',
      targetId: params.merchant.merchantId,
      reason: `تسوية مستحقات التاجر ${params.merchant.name} بقيمة ${formatMinorUnits(settledAmount, params.merchant.currency)}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `merchants/${params.merchant.merchantId}`);
  }
}

export async function adminToggleMerchantStatus(params: {
  merchant: MerchantDoc;
  adminUid: string;
  adminEmail: string;
  adminRole: AdminRole;
}): Promise<void> {
  const nextStatus = params.merchant.status === 'APPROVED' ? 'SUSPENDED' : 'APPROVED';
  try {
    await updateDoc(doc(db, 'merchants', params.merchant.merchantId), {
      status: nextStatus,
      updatedAt: serverTimestamp(),
    });
    await logAdminAuditAction({
      actorUid: params.adminUid,
      actorEmail: params.adminEmail,
      actorRole: params.adminRole,
      action: `MERCHANT_STATUS_${nextStatus}`,
      targetType: 'MERCHANT',
      targetId: params.merchant.merchantId,
      reason: `تغيير حالة التاجر ${params.merchant.name} إلى ${nextStatus}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `merchants/${params.merchant.merchantId}`);
  }
}

export async function adminCreateCashAgent(params: {
  name: string;
  agentCode: string;
  city: string;
  location: string;
  workingHours: string;
  liquidityIlsMinor: number;
  liquidityUsdMinor: number;
  liquidityJodMinor: number;
  adminUid: string;
  adminEmail: string;
  adminRole: AdminRole;
}): Promise<void> {
  const agentId = `agent_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
  try {
    await setDoc(doc(db, 'cash_agents', agentId), {
      agentId,
      name: params.name.trim().slice(0, 140),
      agentCode: params.agentCode.trim().toUpperCase().slice(0, 30),
      city: params.city.trim().slice(0, 60),
      location: params.location.trim().slice(0, 180),
      workingHours: params.workingHours.trim().slice(0, 80),
      liquidityIlsMinor: Math.max(0, Math.trunc(params.liquidityIlsMinor)),
      liquidityUsdMinor: Math.max(0, Math.trunc(params.liquidityUsdMinor)),
      liquidityJodMinor: Math.max(0, Math.trunc(params.liquidityJodMinor)),
      settlementDueMinor: 0,
      status: 'ACTIVE',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await logAdminAuditAction({
      actorUid: params.adminUid,
      actorEmail: params.adminEmail,
      actorRole: params.adminRole,
      action: 'CREATE_CASH_AGENT',
      targetType: 'CASH_AGENT',
      targetId: agentId,
      reason: `إضافة وكيل نقدي: ${params.name}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `cash_agents/${agentId}`);
  }
}

export async function adminTopUpCashAgentLiquidity(params: {
  agent: CashAgentDoc;
  currency: Currency;
  amountMinor: number;
  adminUid: string;
  adminEmail: string;
  adminRole: AdminRole;
}): Promise<void> {
  if (params.amountMinor <= 0) throw new Error('مبلغ تغذية السيولة غير صالح');
  const patch =
    params.currency === 'ILS'
      ? { liquidityIlsMinor: params.agent.liquidityIlsMinor + params.amountMinor }
      : params.currency === 'USD'
        ? { liquidityUsdMinor: params.agent.liquidityUsdMinor + params.amountMinor }
        : params.currency === 'EGP'
          ? { liquidityEgpMinor: (params.agent.liquidityEgpMinor ?? 0) + params.amountMinor }
          : { liquidityJodMinor: params.agent.liquidityJodMinor + params.amountMinor };
  try {
    await updateDoc(doc(db, 'cash_agents', params.agent.agentId), {
      ...patch,
      updatedAt: serverTimestamp(),
    });
    await logAdminAuditAction({
      actorUid: params.adminUid,
      actorEmail: params.adminEmail,
      actorRole: params.adminRole,
      action: 'TOPUP_AGENT_LIQUIDITY',
      targetType: 'CASH_AGENT',
      targetId: params.agent.agentId,
      reason: `تغذية سيولة ${params.agent.name} بمبلغ ${formatMinorUnits(params.amountMinor, params.currency)}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `cash_agents/${params.agent.agentId}`);
  }
}

export async function adminSettleAgentPayable(params: {
  agent: CashAgentDoc;
  adminUid: string;
  adminEmail: string;
  adminRole: AdminRole;
}): Promise<void> {
  if (params.agent.settlementDueMinor <= 0) {
    throw new Error('لا توجد تسوية مستحقة لهذا الوكيل');
  }
  const settled = params.agent.settlementDueMinor;
  try {
    await updateDoc(doc(db, 'cash_agents', params.agent.agentId), {
      settlementDueMinor: 0,
      updatedAt: serverTimestamp(),
    });
    await logAdminAuditAction({
      actorUid: params.adminUid,
      actorEmail: params.adminEmail,
      actorRole: params.adminRole,
      action: 'SETTLE_AGENT_PAYABLE',
      targetType: 'CASH_AGENT',
      targetId: params.agent.agentId,
      reason: `تسوية عهدة الوكيل ${params.agent.name} بقيمة ${settled} وحدة فرعية`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `cash_agents/${params.agent.agentId}`);
  }
}

export async function adminToggleWalletStatus(params: {
  walletId: string;
  targetUid: string;
  newStatus: 'ACTIVE' | 'FROZEN' | 'RESTRICTED';
  adminUid: string;
  adminEmail: string;
  adminRole: AdminRole;
  reason: string;
}): Promise<void> {
  try {
    await updateDoc(doc(db, 'wallets', params.walletId), {
      status: params.newStatus,
      updatedAt: serverTimestamp(),
    });
    await logAdminAuditAction({
      actorUid: params.adminUid,
      actorEmail: params.adminEmail,
      actorRole: params.adminRole,
      action: `WALLET_STATUS_${params.newStatus}`,
      targetType: 'WALLET',
      targetId: params.walletId,
      reason: params.reason.slice(0, 300),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `wallets/${params.walletId}`);
  }
}

export async function exportTransactionsCsv(rows: LedgerTransactionDoc[], filenamePrefix: string = 'rukn_statement') {
  const header = ['Reference', 'Date', 'Type', 'Currency', 'Sender', 'Recipient', 'Amount', 'Fee', 'TotalDebit', 'Lineage', 'Status'];
  const lines = [
    header.join(','),
    ...rows.map((r) =>
      [
        r.referenceNumber,
        r.createdAt?.toDate ? r.createdAt.toDate().toISOString() : '',
        r.type,
        r.currency,
        `"${(r.senderName || r.senderUid).replace(/"/g, '""')}"`,
        `"${(r.recipientName || r.recipientUid).replace(/"/g, '""')}"`,
        formatMinorUnits(r.amountMinor, r.currency, false),
        formatMinorUnits(r.feeMinor, r.currency, false),
        formatMinorUnits(r.totalDebitMinor, r.currency, false),
        r.lineageClassification,
        r.status,
      ].join(',')
    ),
  ];
  const bom = '\uFEFF' + lines.join('\n');
  const blob = new Blob([bom], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${filenamePrefix}_${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export async function saveAndTestExternalWalletRail(params: {
  railId: 'rail_palpay' | 'rail_jawwalpay';
  walletName?: string;
  walletCode?: string;
  apiEndpoint: string;
  verifyEndpoint?: string;
  authMode: ExternalWalletAuthMode;
  headerName?: string;
  feeMinor: number;
  supportedCurrencies: Currency[];
  apiKey?: string;
  hmacSecret?: string;
  merchantId?: string;
  palpayUserToken?: string;
  palpaySource?: string;
  palpayHisabiVer?: string;
  palpayDeviceUdid?: string;
  palpayTransferMode?: 'PAY_TO_FRIEND' | 'DIRECT_TRANSFER';
  mpayRootsToken?: string;
  mpayWorkflow?: 'INITIATE_CONFIRM' | 'CREATE_CONFIRM' | 'ACCEPTANCE_IFRAME';
  acceptanceIframeId?: string;
  acceptanceIntegrationId?: string;
  firebaseProjectId?: string;
  firebaseAppId?: string;
  firebaseDatabaseUrl?: string;
  firebaseStorageBucket?: string;
  firebaseApiKey?: string;
  adminUid: string;
  adminEmail: string;
  adminRole: AdminRole;
}): Promise<{
  connectionStatus: 'CONNECTED' | 'ERROR';
  httpStatus: number;
  latencyMs: number;
  error?: string;
}> {
  if (params.railId !== 'rail_palpay' && params.railId !== 'rail_jawwalpay') {
    throw new Error('الربط الخارجي متاح فقط لمحفظة بال بي (PalPay) ومحفظة جوال بي (Jawwal Pay) عبر API');
  }

  const isJawwal = params.railId === 'rail_jawwalpay';
  const headers = await getAuthHeaders();
  const res = await fetch('/api/external-wallets/configure', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      railId: params.railId,
      apiEndpoint: params.apiEndpoint.trim(),
      verifyEndpoint: params.verifyEndpoint?.trim() || '',
      authMode: params.authMode,
      headerName: params.headerName?.trim() || '',
      apiKey: params.apiKey?.trim() || undefined,
      hmacSecret: params.hmacSecret?.trim() || undefined,
      merchantId: isJawwal ? params.merchantId?.trim() || undefined : undefined,
      palpayUserToken: !isJawwal ? params.palpayUserToken?.trim() || undefined : undefined,
      palpaySource: !isJawwal ? params.palpaySource?.trim() || undefined : undefined,
      palpayHisabiVer: !isJawwal ? params.palpayHisabiVer?.trim() || undefined : undefined,
      palpayDeviceUdid: !isJawwal ? params.palpayDeviceUdid?.trim() || undefined : undefined,
      palpayTransferMode: !isJawwal ? params.palpayTransferMode || 'PAY_TO_FRIEND' : undefined,
      mpayRootsToken: isJawwal ? params.mpayRootsToken?.trim() || undefined : undefined,
      mpayWorkflow: isJawwal ? params.mpayWorkflow || 'INITIATE_CONFIRM' : undefined,
      acceptanceIframeId: isJawwal ? params.acceptanceIframeId?.trim() || undefined : undefined,
      acceptanceIntegrationId: isJawwal ? params.acceptanceIntegrationId?.trim() || undefined : undefined,
      firebaseProjectId: isJawwal ? params.firebaseProjectId?.trim() || undefined : undefined,
      firebaseAppId: isJawwal ? params.firebaseAppId?.trim() || undefined : undefined,
      firebaseDatabaseUrl: isJawwal ? params.firebaseDatabaseUrl?.trim() || undefined : undefined,
      firebaseStorageBucket: isJawwal ? params.firebaseStorageBucket?.trim() || undefined : undefined,
      firebaseApiKey: isJawwal ? params.firebaseApiKey?.trim() || undefined : undefined,
    }),
  });

  const data = await parseApiJson(
    res,
    isJawwal
      ? 'تعذر حفظ واختبار بوابة محفظة جوال بي (Jawwal Pay API)'
      : 'تعذر حفظ واختبار بوابة محفظة بال بي (PalPay API)'
  );
  if (!res.ok) {
    throw new Error(
      data.error ||
        (isJawwal
          ? 'تعذر حفظ واختبار بوابة محفظة جوال بي (Jawwal Pay API)'
          : 'تعذر حفظ واختبار بوابة محفظة بال بي (PalPay API)')
    );
  }

  const connectionStatus: 'CONNECTED' | 'ERROR' =
    data.connectionStatus === 'CONNECTED' ? 'CONNECTED' : 'ERROR';
  const httpStatus = Number.isFinite(Number(data.httpStatus)) ? Math.max(0, Math.trunc(Number(data.httpStatus))) : 0;
  const latencyMs = Number.isFinite(Number(data.latencyMs)) ? Math.max(0, Math.trunc(Number(data.latencyMs))) : 0;
  const lastError = String(data.error || '').slice(0, 300);
  const lastCheckedAt = String(data.checkedAt || new Date().toISOString()).slice(0, 50);

  const railRef = doc(db, 'external_wallet_rails', params.railId);
  try {
    const existingSnap = await getDoc(railRef);
    const payload = {
      railId: params.railId,
      walletName: isJawwal ? 'محفظة جوال بي – Jawwal Pay' : 'محفظة بال بي – PalPay',
      walletCode: isJawwal ? 'JWP' : 'PPY',
      apiEndpoint: params.apiEndpoint.trim().slice(0, 300),
      verifyEndpoint: (params.verifyEndpoint || '').trim().slice(0, 300),
      authMode: params.authMode,
      headerName: (params.headerName || (isJawwal ? 'X-Api-Key' : 'Authorization')).trim().slice(0, 60),
      supportedCurrencies: params.supportedCurrencies.length ? params.supportedCurrencies : (['ILS'] as Currency[]),
      feeMinor: Math.max(0, Math.trunc(params.feeMinor)),
      enabled: connectionStatus === 'CONNECTED',
      connectionStatus,
      hasCredentials: true,
      lastHttpStatus: httpStatus,
      lastLatencyMs: latencyMs,
      lastError,
      lastCheckedAt,
      updatedAt: serverTimestamp(),
    };

    if (existingSnap.exists()) {
      await updateDoc(railRef, payload);
    } else {
      await setDoc(railRef, {
        ...payload,
        createdAt: serverTimestamp(),
      });
    }

    await logAdminAuditAction({
      actorUid: params.adminUid,
      actorEmail: params.adminEmail,
      actorRole: params.adminRole,
      action: isJawwal ? 'CONFIGURE_JAWWALPAY_API' : 'CONFIGURE_PALPAY_API',
      targetType: 'EXTERNAL_WALLET',
      targetId: params.railId,
      reason: `${isJawwal ? 'Jawwal Pay' : 'PalPay'} API -> ${connectionStatus} (HTTP ${httpStatus})`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `external_wallet_rails/${params.railId}`);
  }

  return {
    connectionStatus,
    httpStatus,
    latencyMs,
    error: lastError || undefined,
  };
}

export async function verifyExternalWalletRecipientViaApi(params: {
  rail: ExternalWalletRailDoc;
  recipientIdentifier: string;
  currency: Currency;
  bankNumber?: string;
  destinationCode?: string;
  useSwitch?: boolean;
}): Promise<{
  verified: boolean;
  nameAvailable: boolean;
  recipientLabel?: string;
  destinationLabel?: string;
  bankNumber?: string;
  destinationCode?: string;
  useSwitch?: boolean;
  verificationToken?: string;
  errorCategory?: 'INVALID_PHONE' | 'NOT_FOUND' | 'SERVICE_UNAVAILABLE' | 'VERIFICATION_FAILED';
  httpStatus: number;
  latencyMs: number;
  rawStatus?: string;
  error?: string;
}> {
  if (params.rail.railId !== 'rail_palpay' && params.rail.railId !== 'rail_jawwalpay') {
    throw new Error('الربط الخارجي متاح فقط لمحفظة بال بي وجوال بي عبر API');
  }
  const headers = await getAuthHeaders();
  const endpoint = '/api/external-wallets/verify-recipient';
  const res = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      railId: params.rail.railId,
      apiEndpoint: params.rail.apiEndpoint,
      verifyEndpoint: params.rail.verifyEndpoint || '',
      authMode: params.rail.authMode,
      headerName: params.rail.headerName || '',
      recipientIdentifier: params.recipientIdentifier.trim(),
      currency: params.currency,
      ...(params.bankNumber ? { bankNumber: params.bankNumber } : {}),
      ...(params.destinationCode !== undefined ? { destinationCode: params.destinationCode } : {}),
      ...(params.useSwitch !== undefined ? { useSwitch: params.useSwitch } : {}),
    }),
  });
  const data = await parseApiJson(res, `تعذر التحقق من الحساب (${params.rail.walletName})`, endpoint);
  if (!res.ok || !data.verified) {
    throw createApiHttpErrorFromPayload(
      res,
      data,
      `تعذر التحقق من الحساب (${params.rail.walletName})`,
      endpoint
    );
  }
  return data;
}

export async function probePalPayLiveEndpoints(baseUrl?: string): Promise<{
  baseUrl: string;
  checkedAt: string;
  results: Array<{
    endpoint: string;
    url: string;
    httpStatus: number;
    latencyMs: number;
    reachable: boolean;
    summary: string;
  }>;
}> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/palpay/probe-endpoints', {
    method: 'POST',
    headers,
    body: JSON.stringify({ baseUrl }),
  });
  const data = await parseApiJson(res, 'تعذر فحص نقاط نهاية بال بي');
  if (!res.ok) {
    throw new Error(data.error || 'تعذر فحص نقاط نهاية بال بي');
  }
  return data;
}

export async function probeJawwalMpayEndpoints(baseUrl: string): Promise<{
  gateway: 'MPAY';
  baseUrl: string;
  checkedAt: string;
  certStatus?: {
    gateway: 'MPAY';
    mpayPublicCertConfigured: boolean;
    mpayNcepCertConfigured: boolean;
  };
  results: Array<{
    endpoint: string;
    url: string;
    httpStatus: number;
    latencyMs: number;
    reachable: boolean;
    summary: string;
  }>;
}> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/jawwalpay/mpay-probe', {
    method: 'POST',
    headers,
    body: JSON.stringify({ baseUrl }),
  });
  const data = await parseApiJson(res, 'تعذر فحص مسارات بوابة جوال بي MPAY');
  if (!res.ok) {
    throw new Error(data.error || 'تعذر فحص مسارات بوابة جوال بي MPAY');
  }
  return data;
}

export async function fetchExternalVaultStatus(): Promise<{
  jawwalFirebaseRef?: {
    projectId: string;
    appId: string;
    databaseUrl: string;
    storageBucket: string;
    hasFirebaseApiKey: boolean;
    updatedAt?: string;
  };
  acceptanceConfig?: {
    baseUrl: string;
    iframeId: string;
    integrationId: string;
    iframePathTemplate: string;
    configured: boolean;
  };
  jawwalpayConfigured?: boolean;
  palpayConfigured?: boolean;
  rails?: Record<string, { mpayWorkflow?: string }>;
}> {
  const headers = await getAuthHeaders();
  const endpoint = '/api/external-wallets/vault-status';
  const res = await fetch(endpoint, {
    method: 'GET',
    headers,
  });
  const data = await parseApiJson(res, 'تعذر قراءة حالة خزنة الربط على الخادم', endpoint);
  if (!res.ok) {
    throw createApiHttpErrorFromPayload(res, data, 'تعذر قراءة حالة خزنة الربط على الخادم', endpoint);
  }
  return data;
}

export async function probeJawwalFirebaseReference(params?: {
  projectId?: string;
  appId?: string;
  databaseUrl?: string;
  storageBucket?: string;
  firebaseApiKey?: string;
}): Promise<{
  ok: boolean;
  ref: {
    projectId: string;
    appId: string;
    databaseUrl: string;
    storageBucket: string;
    hasFirebaseApiKey: boolean;
    updatedAt: string;
  };
  probe: {
    url: string;
    httpStatus: number;
    latencyMs: number;
    reachable: boolean;
    transfersSupported: false;
    summary: string;
  };
  checkedAt: string;
}> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/jawwalpay/firebase-probe', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      projectId: params?.projectId?.trim() || undefined,
      appId: params?.appId?.trim() || undefined,
      databaseUrl: params?.databaseUrl?.trim() || undefined,
      storageBucket: params?.storageBucket?.trim() || undefined,
      firebaseApiKey: params?.firebaseApiKey?.trim() || undefined,
    }),
  });
  const data = await parseApiJson(res, 'تعذر فحص عنوان Firebase المرجعي لجوال بي');
  if (!res.ok) {
    throw new Error(data.error || 'تعذر فحص عنوان Firebase المرجعي لجوال بي');
  }
  return data;
}

export async function probeAcceptanceIframePath(params: {
  baseUrl: string;
  iframeId: string;
  integrationId?: string;
  samplePaymentKey?: string;
}): Promise<{
  ok: boolean;
  canonicalPathTemplate: string;
  resolvedPathPattern: string;
  authEndpointUrl: string;
  exactSampleUrl?: string;
  iframeId: string;
  integrationId: string;
  checkedAt: string;
  results: Array<{
    endpoint: string;
    url: string;
    httpStatus: number;
    latencyMs: number;
    reachable: boolean;
    summary: string;
  }>;
}> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/jawwalpay/acceptance-probe', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      baseUrl: params.baseUrl.trim(),
      iframeId: params.iframeId.trim(),
      integrationId: params.integrationId?.trim() || undefined,
      samplePaymentKey: params.samplePaymentKey?.trim() || undefined,
    }),
  });
  const data = await parseApiJson(res, 'تعذر فحص مسار الدفع Iframe');
  if (!res.ok) {
    throw new Error(data.error || 'تعذر فحص مسار الدفع Iframe');
  }
  return data;
}

export async function createAcceptanceIframeCheckoutSession(params: {
  amountMinor: number;
  currency: Currency;
  iframeId?: string;
  integrationId?: string;
  customerPhone?: string;
  customerName?: string;
}): Promise<{
  ok: boolean;
  orderId?: string;
  iframeUrl?: string;
  pathTemplate: string;
  httpStatus: number;
  latencyMs: number;
  endpoint?: string;
  errorCode?: string;
  missingFields?: string[];
  error?: string;
}> {
  const headers = await getAuthHeaders();
  const endpoint = '/api/jawwalpay/acceptance-session';
  const res = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify(params),
  });
  const data = await parseApiJson(res, 'تعذر إنشاء جلسة الدفع عبر Iframe', endpoint);
  if (!res.ok && !data.pathTemplate) {
    throw createApiHttpErrorFromPayload(res, data, 'تعذر إنشاء جلسة الدفع عبر Iframe', endpoint);
  }
  return {
    ...data,
    httpStatus: Number.isFinite(Number(data?.httpStatus)) ? Number(data.httpStatus) : res.status,
    endpoint,
  };
}

export async function invokeJawwalMpayOperation(params: {
  operation:
    | 'SYS_CONFIG_API'
    | 'PAYMENT_DETAILS'
    | 'GetOpenInvoices'
    | 'TransactionsReport'
    | 'PayBill'
    | 'MobileCashout'
    | 'RefillTopup';
  payload?: Record<string, unknown>;
  idempotencyKey?: string;
}): Promise<{
  ok: boolean;
  operation: string;
  httpStatus: number;
  latencyMs: number;
  data?: Record<string, unknown>;
  error?: string;
}> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/jawwalpay/mpay-operation', {
    method: 'POST',
    headers,
    body: JSON.stringify(params),
  });
  const data = await parseApiJson(res, 'تعذر تنفيذ عملية MPAY');
  if (!res.ok && !data.operation) {
    throw new Error(data.error || 'تعذر تنفيذ عملية MPAY');
  }
  return data;
}

export async function executeDirectExternalApiTransfer(params: {
  uid: string;
  senderName: string;
  senderAccountNumber: string;
  rail: ExternalWalletRailDoc;
  recipientIdentifier: string;
  recipientLabel?: string;
  verificationToken?: string;
  bankNumber?: string;
  destinationCode?: string;
  useSwitch?: boolean;
  currency: Currency;
  amountMinor: number;
  note?: string;
}): Promise<{
  ok: boolean;
  txId: string;
  referenceNumber: string;
  externalTxId: string;
  httpStatus: number;
  latencyMs: number;
  totalDebitMinor: number;
  endpoint?: string;
  errorCode?: string;
  errorCategory?: string;
  missingFields?: string[];
  rawSnippet?: string;
  error?: string;
}> {
  if (params.rail.railId !== 'rail_palpay' && params.rail.railId !== 'rail_jawwalpay') {
    throw new Error('التحويل الخارجي عبر API متاح فقط لمحفظة بال بي ومحفظة جوال بي');
  }
  if (!params.rail.enabled || !params.rail.hasCredentials || !params.rail.apiEndpoint) {
    throw new Error(`مسار الربط البرمجي (API) مع ${params.rail.walletName} غير مفعل أو غير مكتمل الإعدادات`);
  }
  if (!params.rail.supportedCurrencies.includes(params.currency)) {
    throw new Error(`${params.rail.walletName} لا تدعم العملة ${params.currency}`);
  }
  const cleanRecipient = params.recipientIdentifier.trim();
  if (cleanRecipient.length < 3) {
    throw new Error(`يرجى إدخال رقم جوال أو معرف المستلم في ${params.rail.walletName}`);
  }
  if (!Number.isSafeInteger(params.amountMinor) || params.amountMinor <= 0) {
    throw new Error('مبلغ التحويل غير صالح');
  }

  const feeMinor = Math.max(0, Math.trunc(params.rail.feeMinor));
  const totalDebitMinor = params.amountMinor + feeMinor;
  const txId = `ext_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const referenceNumber = generateReferenceNumber('EXT');
  const idempotencyKey = `idem_${txId}`;
  const cleanNote = (params.note || `تحويل مباشر عبر API إلى ${params.rail.walletName}`).slice(0, 240);

  const txRef = doc(db, 'ledger_transactions', txId);
  const extRef = doc(db, 'external_transfers', txId);
  const walletRef = doc(db, 'wallets', `${params.uid}_${params.currency}`);
  const userRef = doc(db, 'users', params.uid);

  // PHASE 1: Atomic Ledger & Balance Reservation (Personal Available -> Personal Reserved)
  try {
    await runTransaction(db, async (tx) => {
      const [userSnap, walletSnap, railSnap] = await Promise.all([
        tx.get(userRef),
        tx.get(walletRef),
        tx.get(doc(db, 'external_wallet_rails', params.rail.railId)),
      ]);

      if (!userSnap.exists() || userSnap.data().kycStatus !== 'VERIFIED') {
        throw new Error('لا يسمح بالتحويل الخارجي قبل اعتماد توثيق الحساب (VERIFIED)');
      }
      if (!walletSnap.exists() || walletSnap.data().status !== 'ACTIVE') {
        throw new Error('المحفظة غير فعالة حالياً');
      }
      if (!railSnap.exists() || !railSnap.data().enabled) {
        throw new Error('بوابة المحفظة الخارجية معطلة حالياً');
      }

      const w = walletSnap.data() as WalletDoc;
      if (w.personalAvailableMinor < totalDebitMinor) {
        throw new Error('الرصيد الشخصي المتاح غير كافٍ لتغطية مبلغ التحويل وعمولة الربط');
      }

      tx.set(txRef, {
        txId,
        referenceNumber,
        idempotencyKey,
        type: 'EXTERNAL_API_TRANSFER',
        currency: params.currency,
        senderUid: params.uid,
        recipientUid: params.rail.railId,
        senderName: params.senderName.slice(0, 150),
        recipientName: `${params.rail.walletName} (${cleanRecipient})`.slice(0, 150),
        amountMinor: params.amountMinor,
        feeMinor,
        totalDebitMinor,
        feeRuleSnapshot: `EXT_API_${params.rail.walletCode}`,
        fundingSourceId: 'PERSONAL_WALLET',
        aidProgramId: '',
        lineageClassification: 'PERSONAL',
        status: 'RESERVED',
        note: cleanNote,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      tx.set(extRef, {
        transferId: txId,
        referenceNumber,
        uid: params.uid,
        senderName: params.senderName.slice(0, 140),
        senderAccountNumber: params.senderAccountNumber,
        railId: params.rail.railId,
        walletName: params.rail.walletName.slice(0, 100),
        recipientIdentifier: cleanRecipient.slice(0, 140),
        recipientLabel: (params.recipientLabel || 'غير متاح في استجابة الخادم').slice(0, 140),
        currency: params.currency,
        amountMinor: params.amountMinor,
        feeMinor,
        totalDebitMinor,
        status: 'DISPATCHING',
        note: cleanNote,
        externalTxId: '',
        httpStatus: 0,
        latencyMs: 0,
        apiError: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      tx.update(walletRef, {
        personalAvailableMinor: w.personalAvailableMinor - totalDebitMinor,
        personalReservedMinor: w.personalReservedMinor + totalDebitMinor,
        lastTxId: txId,
        updatedAt: serverTimestamp(),
      });
    });
  } catch (error) {
    if (error instanceof Error && (error.message.includes('كافٍ') || error.message.includes('VERIFIED') || error.message.includes('معطلة'))) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `external_transfers/${txId}`);
  }

  // PHASE 2: Direct Server-to-Server HTTPS API Dispatch
  const dispatchEndpoint = '/api/external-wallets/dispatch';
  let dispatchResult: {
    accepted: boolean;
    httpStatus: number;
    latencyMs: number;
    externalTxId: string;
    error: string;
    errorCode?: string;
    errorCategory?: string;
    missingFields?: string[];
    rawSnippet?: string;
  } = {
    accepted: false,
    httpStatus: 0,
    latencyMs: 0,
    externalTxId: '',
    error: 'فشل الاتصال المباشر بخادم المحفظة الخارجية',
  };

  try {
    const headers = await getAuthHeaders();
    const res = await fetch(dispatchEndpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        railId: params.rail.railId,
        apiEndpoint: params.rail.apiEndpoint,
        authMode: params.rail.authMode,
        headerName: params.rail.headerName || '',
        referenceNumber,
        idempotencyKey,
        senderAccountNumber: params.senderAccountNumber,
        senderName: params.senderName,
        recipientIdentifier: cleanRecipient,
        ...(params.verificationToken ? { verificationToken: params.verificationToken } : {}),
        ...(params.bankNumber ? { bankNumber: params.bankNumber } : {}),
        ...(params.destinationCode !== undefined ? { destinationCode: params.destinationCode } : {}),
        ...(params.useSwitch !== undefined ? { useSwitch: params.useSwitch } : {}),
        amountMinor: params.amountMinor,
        currency: params.currency,
        note: cleanNote,
      }),
    });
    const json = await parseApiJson(res, 'تعذر إرسال طلب التحويل الخارجي', dispatchEndpoint);
    dispatchResult = {
      accepted: Boolean(json?.accepted),
      httpStatus:
        Number.isFinite(Number(json?.httpStatus)) && Number(json?.httpStatus) > 0
          ? Math.trunc(Number(json.httpStatus))
          : res.status,
      latencyMs: Number.isFinite(Number(json?.latencyMs)) ? Math.max(0, Math.trunc(Number(json.latencyMs))) : 0,
      externalTxId: String(json?.externalTxId || '').slice(0, 128),
      error: String(json?.error || (!res.ok ? `HTTP ${res.status}` : '')).slice(0, 500),
      errorCode: typeof json?.errorCode === 'string' ? json.errorCode : undefined,
      errorCategory: typeof json?.errorCategory === 'string' ? json.errorCategory : undefined,
      missingFields: Array.isArray(json?.missingFields)
        ? json.missingFields.map((x: unknown) => String(x)).filter(Boolean)
        : undefined,
    };
  } catch (networkErr) {
    if (networkErr instanceof ApiHttpError) {
      dispatchResult = {
        accepted: false,
        httpStatus: networkErr.status,
        latencyMs: networkErr.latencyMs ?? 0,
        externalTxId: '',
        error: networkErr.message.slice(0, 500),
        errorCode: networkErr.errorCode,
        errorCategory: networkErr.errorCategory,
        missingFields: networkErr.missingFields,
        rawSnippet: networkErr.rawSnippet,
      };
    } else {
      dispatchResult.error = (
        networkErr instanceof Error ? networkErr.message : 'انقطع الاتصال أثناء إرسال طلب التحويل الخارجي'
      ).slice(0, 500);
      dispatchResult.errorCode = networkErr instanceof Error && networkErr.name === 'TypeError' ? 'NETWORK_FETCH_FAILED' : undefined;
    }
  }

  // PHASE 3: Atomic Settlement OR Atomic Auto-Refund
  try {
    await runTransaction(db, async (tx) => {
      const walletSnap = await tx.get(walletRef);
      if (!walletSnap.exists()) {
        throw new Error('تعذر تحديث المحفظة بعد استجابة API');
      }
      const w = walletSnap.data() as WalletDoc;
      const newReserved = w.personalReservedMinor - totalDebitMinor;
      if (newReserved < 0) {
        throw new Error('تعارض في الرصيد المحجوز للعملية الخارجية');
      }

      if (dispatchResult.accepted) {
        const entryDrafts = [
          {
            accountCode: 'USER_PERSONAL_WALLET',
            uid: params.uid,
            direction: 'DEBIT' as const,
            currency: params.currency,
            amountMinor: totalDebitMinor,
            balanceAfterMinor: w.personalAvailableMinor,
            fundingSourceId: params.rail.railId,
          },
          {
            accountCode: 'EXTERNAL_WALLET_CLEARING',
            uid: params.rail.railId,
            direction: 'CREDIT' as const,
            currency: params.currency,
            amountMinor: params.amountMinor,
            balanceAfterMinor: params.amountMinor,
            fundingSourceId: params.rail.railId,
          },
          ...(feeMinor > 0
            ? [
                {
                  accountCode: 'COMPANY_FEE_REVENUE',
                  uid: 'RUKN_CORP',
                  direction: 'CREDIT' as const,
                  currency: params.currency,
                  amountMinor: feeMinor,
                  balanceAfterMinor: feeMinor,
                  fundingSourceId: 'FEE_REVENUE',
                },
              ]
            : []),
        ];

        const balCheck = verifyDoubleEntryBalance(entryDrafts);
        if (!balCheck.balanced) {
          throw new Error('فشل التحقق من توازن القيد المزدوج للتحويل الخارجي');
        }

        tx.update(extRef, {
          status: 'SETTLED',
          externalTxId: dispatchResult.externalTxId || `EXT-${referenceNumber}`,
          httpStatus: dispatchResult.httpStatus,
          latencyMs: dispatchResult.latencyMs,
          apiError: '',
          updatedAt: serverTimestamp(),
        });

        tx.update(txRef, {
          status: 'POSTED',
          note: `${cleanNote} · API REF: ${dispatchResult.externalTxId || referenceNumber}`.slice(0, 240),
          updatedAt: serverTimestamp(),
        });

        entryDrafts.forEach((leg, idx) => {
          const entryId = `${txId}_e${idx + 1}`;
          tx.set(doc(db, 'ledger_entries', entryId), {
            entryId,
            txId,
            referenceNumber,
            uid: leg.uid,
            accountCode: leg.accountCode,
            direction: leg.direction,
            currency: leg.currency,
            amountMinor: leg.amountMinor,
            balanceAfterMinor: leg.balanceAfterMinor,
            fundingSourceId: leg.fundingSourceId,
            createdAt: serverTimestamp(),
          });
        });

        tx.update(walletRef, {
          personalReservedMinor: newReserved,
          lastTxId: txId,
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.update(extRef, {
          status: 'FAILED',
          externalTxId: '',
          httpStatus: dispatchResult.httpStatus,
          latencyMs: dispatchResult.latencyMs,
          apiError: dispatchResult.error || 'رفض خادم المحفظة الخارجية العملية',
          updatedAt: serverTimestamp(),
        });

        tx.update(txRef, {
          status: 'CANCELLED',
          note: `فشل التحويل الخارجي وتم رد الرصيد تلقائياً: ${dispatchResult.error || 'HTTP Error'}`.slice(0, 240),
          updatedAt: serverTimestamp(),
        });

        tx.update(walletRef, {
          personalAvailableMinor: w.personalAvailableMinor + totalDebitMinor,
          personalReservedMinor: newReserved,
          lastTxId: txId,
          updatedAt: serverTimestamp(),
        });
      }
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `external_transfers/${txId}`);
  }

  if (dispatchResult.accepted && feeMinor > 0 && params.currency === 'ILS') {
    await updateDoc(doc(db, 'corporate_account', 'summary'), {
      commissionRevenueIlsMinor: increment(feeMinor),
      updatedAt: serverTimestamp(),
    }).catch(() => undefined);
  }

  return {
    ok: dispatchResult.accepted,
    txId,
    referenceNumber,
    externalTxId: dispatchResult.externalTxId,
    httpStatus: dispatchResult.httpStatus,
    latencyMs: dispatchResult.latencyMs,
    totalDebitMinor,
    endpoint: dispatchEndpoint,
    ...(dispatchResult.accepted
      ? {}
      : {
          error: dispatchResult.error,
          errorCode: dispatchResult.errorCode,
          errorCategory: dispatchResult.errorCategory,
          missingFields: dispatchResult.missingFields,
          rawSnippet: dispatchResult.rawSnippet,
        }),
  };
}

export interface SavedReceiptDoc {
  receiptId: string;
  receiptNumber: string;
  txId: string;
  referenceNumber: string;
  externalTxId?: string;
  uid: string;
  txType: ReceiptTxType;
  channelLabel: string;
  beneficiaryName: string;
  maskedBeneficiaryAccount: string;
  currency: Currency;
  amountMinor: number;
  feeMinor: number;
  totalDebitMinor: number;
  remainingBalanceAfterMinor?: number;
  remainingBalanceCurrency?: Currency;
  sourceCurrency?: Currency;
  executedAtIso: string;
  statusLabel: string;
  txStatus: 'POSTED' | 'SETTLED';
  note?: string;
  savedAt?: Timestamp;
}

function mapTxTypeToDefaultChannel(type: string, extWalletName?: string): string {
  switch (type) {
    case 'EXTERNAL_API_TRANSFER':
      return extWalletName ? `تحويل خارجي API — ${extWalletName}` : 'تحويل خارجي عبر API';
    case 'AID_TRANSFER':
      return 'حوالة رصيد مساعدات (محفظة الركن)';
    case 'MERCHANT_PAYMENT':
      return 'سداد فاتورة تاجر معتمد';
    case 'BILL_PAYMENT':
      return 'دفع فاتورة خدمات إلكترونية';
    case 'FX_EXCHANGE':
      return 'صرف عملات فوري (FX)';
    default:
      return 'تحويل مالي فوري داخل محفظة الركن';
  }
}

async function logCitizenAuditEvent(params: {
  uid: string;
  actorEmail?: string;
  action: string;
  targetType: string;
  targetId: string;
  reason?: string;
  outcome: 'SUCCESS' | 'DENIED' | 'FAILED';
}): Promise<void> {
  const email = (params.actorEmail || auth.currentUser?.email || 'citizen@rukn.wallet').slice(0, 200);
  const logId = `aud_cit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  await setDoc(doc(db, 'audit_logs', logId), {
    logId,
    actorUid: params.uid,
    actorEmail: email.length >= 3 ? email : 'citizen@rukn.wallet',
    actorRole: 'CITIZEN',
    action: params.action.slice(0, 80),
    targetType: params.targetType.slice(0, 40),
    targetId: params.targetId.slice(0, 128),
    ...(params.reason ? { reason: params.reason.slice(0, 300) } : {}),
    outcome: params.outcome,
    createdAt: serverTimestamp(),
  }).catch(() => undefined);
}

/**
 * Fetches authoritative settled transaction directly from Firestore server before
 * allowing any Success Transaction Modal to appear.
 */
export async function fetchConfirmedTransactionForReceipt(params: {
  txId: string;
  uid: string;
  beneficiaryAccountRaw?: string;
  beneficiaryNameFallback?: string;
  channelLabel?: string;
  sourceCurrency?: Currency;
}): Promise<ConfirmedTransactionReceipt | null> {
  if (!params.txId || !params.uid) return null;

  const txSnap = await getDocFromServer(doc(db, 'ledger_transactions', params.txId));
  if (!txSnap.exists()) return null;

  const tx = txSnap.data() as LedgerTransactionDoc;
  if (tx.senderUid !== params.uid && tx.recipientUid !== params.uid) {
    return null;
  }

  let extData: ExternalTransferDoc | null = null;
  if (tx.type === 'EXTERNAL_API_TRANSFER') {
    const extSnap = await getDocFromServer(doc(db, 'external_transfers', params.txId));
    extData = extSnap.exists() ? (extSnap.data() as ExternalTransferDoc) : null;
  }

  if (!isReceiptEligibleForSuccessModal(tx, extData)) {
    return null;
  }

  const savedSnap = await getDoc(doc(db, 'users', params.uid, 'saved_receipts', tx.txId)).catch(() => null);

  const rawIdentifier =
    extData?.recipientIdentifier || params.beneficiaryAccountRaw || tx.recipientUid || '';
  const maskedBeneficiaryAccount = maskSensitiveIdentifier(rawIdentifier);

  const beneficiaryName =
    extData?.recipientLabel ||
    params.beneficiaryNameFallback ||
    tx.recipientName ||
    'مستفيد موثق';

  const executedAtIso =
    tx.createdAt?.toDate?.()?.toISOString?.() ||
    tx.updatedAt?.toDate?.()?.toISOString?.() ||
    new Date().toISOString();

  const receiptType: ReceiptTxType =
    tx.type === 'AID_TRANSFER' ||
    tx.type === 'MERCHANT_PAYMENT' ||
    tx.type === 'BILL_PAYMENT' ||
    tx.type === 'FX_EXCHANGE' ||
    tx.type === 'EXTERNAL_API_TRANSFER'
      ? tx.type
      : 'P2P_TRANSFER';

  const confirmedStatus: 'POSTED' | 'SETTLED' = tx.status === 'SETTLED' ? 'SETTLED' : 'POSTED';

  let remainingBalanceAfterMinor =
    typeof tx.senderBalanceAfterMinor === 'number' && tx.senderUid === params.uid
      ? tx.senderBalanceAfterMinor
      : typeof tx.recipientBalanceAfterMinor === 'number' && tx.recipientUid === params.uid
      ? tx.recipientBalanceAfterMinor
      : undefined;

  if (typeof remainingBalanceAfterMinor !== 'number') {
    const walletCur = params.sourceCurrency || tx.currency;
    const wSnap = await getDocFromServer(doc(db, 'wallets', `${params.uid}_${walletCur}`)).catch(() => null);
    if (wSnap?.exists()) {
      const wd = wSnap.data() as WalletDoc;
      remainingBalanceAfterMinor = wd.personalAvailableMinor + wd.aidAvailableMinor;
    }
  }

  await logCitizenAuditEvent({
    uid: params.uid,
    action: 'TRANSFER_SUCCESS_CONFIRMED',
    targetType: 'LEDGER_TX',
    targetId: tx.txId,
    reason: `تأكيد عرض إشعار نجاح العملية ${tx.referenceNumber}`,
    outcome: 'SUCCESS',
  });

  return {
    receiptId: tx.txId,
    receiptNumber: `RCP-${tx.referenceNumber}`,
    txId: tx.txId,
    referenceNumber: tx.referenceNumber,
    externalTxId: extData?.externalTxId || undefined,
    uid: params.uid,
    txType: receiptType,
    channelLabel: params.channelLabel || mapTxTypeToDefaultChannel(tx.type, extData?.walletName),
    beneficiaryName,
    maskedBeneficiaryAccount,
    currency: tx.currency,
    amountMinor: tx.amountMinor,
    feeMinor: tx.feeMinor,
    totalDebitMinor: tx.totalDebitMinor,
    ...(typeof remainingBalanceAfterMinor === 'number' ? { remainingBalanceAfterMinor } : {}),
    remainingBalanceCurrency: params.sourceCurrency || tx.currency,
    sourceCurrency: params.sourceCurrency,
    executedAtIso,
    statusLabel: 'مكتملة بنجاح',
    txStatus: confirmedStatus,
    note: tx.note || undefined,
    alreadySaved: Boolean(savedSnap?.exists()),
  };
}

export async function saveConfirmedReceiptToAccount(params: {
  receipt: ConfirmedTransactionReceipt;
  actorEmail?: string;
}): Promise<{ alreadySaved: boolean; savedReceipt: SavedReceiptDoc }> {
  const { receipt } = params;
  if (receipt.txStatus !== 'POSTED' && receipt.txStatus !== 'SETTLED') {
    throw new Error('لا يمكن حفظ إيصال لعملية غير مكتملة التسوية');
  }

  const receiptRef = doc(db, 'users', receipt.uid, 'saved_receipts', receipt.txId);
  const existing = await getDoc(receiptRef);
  if (existing.exists()) {
    return {
      alreadySaved: true,
      savedReceipt: existing.data() as SavedReceiptDoc,
    };
  }

  const payload = {
    receiptId: receipt.txId,
    receiptNumber: receipt.receiptNumber.slice(0, 50),
    txId: receipt.txId,
    referenceNumber: receipt.referenceNumber.slice(0, 40),
    ...(receipt.externalTxId ? { externalTxId: receipt.externalTxId.slice(0, 128) } : {}),
    uid: receipt.uid,
    txType: receipt.txType,
    channelLabel: receipt.channelLabel.slice(0, 100),
    beneficiaryName: receipt.beneficiaryName.slice(0, 150),
    maskedBeneficiaryAccount: receipt.maskedBeneficiaryAccount.slice(0, 80),
    currency: receipt.currency,
    amountMinor: receipt.amountMinor,
    feeMinor: receipt.feeMinor,
    totalDebitMinor: receipt.totalDebitMinor,
    ...(typeof receipt.remainingBalanceAfterMinor === 'number'
      ? { remainingBalanceAfterMinor: receipt.remainingBalanceAfterMinor }
      : {}),
    ...(receipt.remainingBalanceCurrency ? { remainingBalanceCurrency: receipt.remainingBalanceCurrency } : {}),
    ...(receipt.sourceCurrency ? { sourceCurrency: receipt.sourceCurrency } : {}),
    executedAtIso: receipt.executedAtIso.slice(0, 40),
    statusLabel: 'مكتملة بنجاح',
    txStatus: receipt.txStatus,
    ...(receipt.note ? { note: receipt.note.slice(0, 240) } : {}),
    savedAt: serverTimestamp(),
  };

  try {
    await setDoc(receiptRef, payload);
    await logCitizenAuditEvent({
      uid: receipt.uid,
      actorEmail: params.actorEmail,
      action: 'SAVE_TRANSACTION_RECEIPT',
      targetType: 'RECEIPT',
      targetId: receipt.txId,
      reason: `حفظ الإيصال الرسمي ${receipt.receiptNumber}`,
      outcome: 'SUCCESS',
    });
    return {
      alreadySaved: false,
      savedReceipt: {
        ...payload,
        savedAt: undefined,
      },
    };
  } catch (err) {
    const checkAfter = await getDoc(receiptRef).catch(() => null);
    if (checkAfter && checkAfter.exists()) {
      return {
        alreadySaved: true,
        savedReceipt: checkAfter.data() as SavedReceiptDoc,
      };
    }
    handleFirestoreError(err, OperationType.CREATE, `users/${receipt.uid}/saved_receipts/${receipt.txId}`);
  }
}

export async function logReceiptPdfDownloadAudit(params: {
  uid: string;
  actorEmail?: string;
  txId: string;
  receiptNumber: string;
}): Promise<void> {
  await logCitizenAuditEvent({
    uid: params.uid,
    actorEmail: params.actorEmail,
    action: 'DOWNLOAD_RECEIPT_PDF',
    targetType: 'RECEIPT',
    targetId: params.txId,
    reason: `تنزيل إيصال PDF الرسمي ${params.receiptNumber}`,
    outcome: 'SUCCESS',
  });
}

export function savedReceiptDocToConfirmedReceipt(docData: SavedReceiptDoc): ConfirmedTransactionReceipt {
  return {
    receiptId: docData.receiptId,
    receiptNumber: docData.receiptNumber,
    txId: docData.txId,
    referenceNumber: docData.referenceNumber,
    externalTxId: docData.externalTxId,
    uid: docData.uid,
    txType: docData.txType,
    channelLabel: docData.channelLabel,
    beneficiaryName: docData.beneficiaryName,
    maskedBeneficiaryAccount: docData.maskedBeneficiaryAccount,
    currency: docData.currency,
    amountMinor: docData.amountMinor,
    feeMinor: docData.feeMinor,
    totalDebitMinor: docData.totalDebitMinor,
    remainingBalanceAfterMinor: docData.remainingBalanceAfterMinor,
    remainingBalanceCurrency: docData.remainingBalanceCurrency,
    sourceCurrency: docData.sourceCurrency,
    executedAtIso: docData.executedAtIso,
    statusLabel: docData.statusLabel || 'مكتملة بنجاح',
    txStatus: docData.txStatus,
    note: docData.note,
    alreadySaved: true,
  };
}

// ---------------------------------------------------------------------------
// 2026 Enterprise Ecosystem Additions: Bill Payments, Limits, Dual Approval, Notifications, Sessions & Excel/CSV
// ---------------------------------------------------------------------------
export async function executeCitizenBillPayment(params: {
  uid: string;
  senderName: string;
  billerName: string;
  billerCode: string;
  subscriberNumber: string;
  amountMinor: number;
  currency: Currency;
  feeMinor?: number;
  note?: string;
}): Promise<{ txId: string; referenceNumber: string; totalDebitMinor: number }> {
  if (!Number.isInteger(params.amountMinor) || params.amountMinor <= 0) {
    throw new Error('مبلغ الفاتورة غير صالح');
  }
  const feeMinor = Math.max(0, Math.trunc(params.feeMinor ?? 0));
  const totalDebitMinor = params.amountMinor + feeMinor;
  const txId = `tx_bill_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const referenceNumber = generateReferenceNumber('BIL');

  await runTransaction(db, async (tx) => {
    const walletRef = doc(db, 'wallets', `${params.uid}_${params.currency}`);
    const userRef = doc(db, 'users', params.uid);
    const [walletSnap, userSnap] = await Promise.all([tx.get(walletRef), tx.get(userRef)]);

    if (!userSnap.exists() || userSnap.data().kycStatus !== 'VERIFIED') {
      throw new Error('دفع الفواتير متاح فقط للحسابات الموثقة (VERIFIED)');
    }
    if (!walletSnap.exists() || walletSnap.data().status !== 'ACTIVE') {
      throw new Error('المحفظة غير فعالة حالياً');
    }
    const w = walletSnap.data() as WalletDoc;
    if (w.personalAvailableMinor < totalDebitMinor) {
      throw new Error('الرصيد الشخصي المتاح غير كافٍ لسداد الفاتورة');
    }
    const newPersonal = w.personalAvailableMinor - totalDebitMinor;

    const drafts = [
      {
        accountCode: 'USER_PERSONAL_WALLET',
        uid: params.uid,
        direction: 'DEBIT' as const,
        currency: params.currency,
        amountMinor: totalDebitMinor,
        balanceAfterMinor: newPersonal,
        fundingSourceId: 'BILL_PAYMENT',
      },
      {
        accountCode: 'BILLER_SETTLEMENT_CLEARING',
        uid: params.billerCode,
        direction: 'CREDIT' as const,
        currency: params.currency,
        amountMinor: params.amountMinor,
        balanceAfterMinor: params.amountMinor,
        fundingSourceId: 'BILL_PAYMENT',
      },
      ...(feeMinor > 0
        ? [
            {
              accountCode: 'COMPANY_FEE_REVENUE',
              uid: 'RUKN_CORP',
              direction: 'CREDIT' as const,
              currency: params.currency,
              amountMinor: feeMinor,
              balanceAfterMinor: feeMinor,
              fundingSourceId: 'FEE_REVENUE',
            },
          ]
        : []),
    ];

    if (!verifyDoubleEntryBalance(drafts).balanced) {
      throw new Error('فشل التحقق من توازن القيد المزدوج للفاتورة');
    }

    tx.set(doc(db, 'ledger_transactions', txId), {
      txId,
      referenceNumber,
      idempotencyKey: txId,
      type: 'BILL_PAYMENT',
      currency: params.currency,
      senderUid: params.uid,
      recipientUid: params.billerCode.slice(0, 80),
      senderName: params.senderName.slice(0, 150),
      recipientName: `${params.billerName} (${params.subscriberNumber})`.slice(0, 150),
      amountMinor: params.amountMinor,
      feeMinor,
      totalDebitMinor,
      feeRuleSnapshot: `BILLER_${params.billerCode}`,
      fundingSourceId: 'PERSONAL_WALLET',
      aidProgramId: '',
      lineageClassification: 'PERSONAL',
      status: 'POSTED',
      senderBalanceBeforeMinor: w.personalAvailableMinor,
      senderBalanceAfterMinor: newPersonal,
      note: (params.note || `سداد فاتورة ${params.billerName} - اشتراك ${params.subscriberNumber}`).slice(0, 240),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    drafts.forEach((leg, idx) => {
      const entryId = `${txId}_e${idx + 1}`;
      tx.set(doc(db, 'ledger_entries', entryId), {
        entryId,
        txId,
        referenceNumber,
        uid: leg.uid,
        accountCode: leg.accountCode,
        direction: leg.direction,
        currency: leg.currency,
        amountMinor: leg.amountMinor,
        balanceAfterMinor: leg.balanceAfterMinor,
        fundingSourceId: leg.fundingSourceId,
        createdAt: serverTimestamp(),
      });
    });

    tx.update(walletRef, {
      personalAvailableMinor: newPersonal,
      lastTxId: txId,
      updatedAt: serverTimestamp(),
    });
  });

  if (feeMinor > 0 && params.currency === 'ILS') {
    await updateDoc(doc(db, 'corporate_account', 'summary'), {
      serviceRevenueIlsMinor: increment(feeMinor),
      updatedAt: serverTimestamp(),
    }).catch(() => undefined);
  }

  return { txId, referenceNumber, totalDebitMinor };
}

export async function adminUpdateCustomerAccountLimitsOrFreeze(params: {
  adminUid: string;
  adminEmail: string;
  adminRole: AdminRole;
  targetUid: string;
  dailyTransferLimitMinor?: number;
  monthlyTransferLimitMinor?: number;
  freezeAction?: 'FREEZE' | 'UNFREEZE' | 'RESTRICT';
  reason: string;
}): Promise<void> {
  const userRef = doc(db, 'users', params.targetUid);
  const updates: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  if (typeof params.dailyTransferLimitMinor === 'number' && params.dailyTransferLimitMinor >= 0) {
    updates.dailyTransferLimitMinor = Math.trunc(params.dailyTransferLimitMinor);
  }
  if (typeof params.monthlyTransferLimitMinor === 'number' && params.monthlyTransferLimitMinor >= 0) {
    updates.monthlyTransferLimitMinor = Math.trunc(params.monthlyTransferLimitMinor);
  }
  if (params.freezeAction === 'FREEZE') {
    updates.kycStatus = 'SUSPENDED';
    updates.frozenReason = params.reason.slice(0, 300);
  } else if (params.freezeAction === 'RESTRICT') {
    updates.kycStatus = 'RESTRICTED';
    updates.frozenReason = params.reason.slice(0, 300);
  } else if (params.freezeAction === 'UNFREEZE') {
    updates.kycStatus = 'VERIFIED';
    updates.frozenReason = '';
  }

  await updateDoc(userRef, updates);

  if (params.freezeAction) {
    const targetWalletStatus =
      params.freezeAction === 'FREEZE'
        ? 'FROZEN'
        : params.freezeAction === 'RESTRICT'
        ? 'RESTRICTED'
        : 'ACTIVE';
    const wSnap = await getDocs(query(collection(db, 'wallets'), where('uid', '==', params.targetUid)));
    const batch = writeBatch(db);
    wSnap.docs.forEach((d) => {
      batch.update(d.ref, { status: targetWalletStatus, updatedAt: serverTimestamp() });
    });
    await batch.commit();
  }

  await logAdminAuditAction({
    actorUid: params.adminUid,
    actorEmail: params.adminEmail,
    actorRole: params.adminRole,
    action: params.freezeAction ? `CUSTOMER_${params.freezeAction}` : 'CUSTOMER_LIMIT_UPDATED',
    targetType: 'CUSTOMER',
    targetId: params.targetUid,
    reason: params.reason,
  });
}

export async function submitApprovalRequest(params: {
  actionType: ApprovalRequestDoc['actionType'];
  targetType: string;
  targetId: string;
  title: string;
  reason: string;
  requestedByUid: string;
  requestedByEmail: string;
  payloadJson?: string;
}): Promise<string> {
  const approvalId = `apr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  await setDoc(doc(db, 'approval_requests', approvalId), {
    approvalId,
    actionType: params.actionType,
    targetType: params.targetType.slice(0, 40),
    targetId: params.targetId.slice(0, 128),
    title: params.title.slice(0, 140),
    reason: params.reason.slice(0, 300),
    requestedByUid: params.requestedByUid,
    requestedByEmail: params.requestedByEmail,
    status: 'PENDING',
    ...(params.payloadJson ? { payloadJson: params.payloadJson.slice(0, 2000) } : {}),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  return approvalId;
}

export async function decideApprovalRequest(params: {
  approval: ApprovalRequestDoc;
  decision: 'APPROVED' | 'REJECTED';
  adminUid: string;
  adminEmail: string;
  adminRole: AdminRole;
  decisionNote?: string;
}): Promise<void> {
  if (
    params.approval.requestedByUid === params.adminUid &&
    params.adminEmail.toLowerCase() !== 'fras57112@gmail.com'
  ) {
    throw new Error('مبدأ الرقابة المزدوجة: لا يمكن لمُنشئ الطلب اعتماده أو رفضه بنفسه');
  }
  await updateDoc(doc(db, 'approval_requests', params.approval.approvalId), {
    status: params.decision,
    approvedByUid: params.adminUid,
    approvedByEmail: params.adminEmail,
    decisionNote: (params.decisionNote || '').slice(0, 240),
    updatedAt: serverTimestamp(),
  });
  await logAdminAuditAction({
    actorUid: params.adminUid,
    actorEmail: params.adminEmail,
    actorRole: params.adminRole,
    action: `DUAL_APPROVAL_${params.decision}`,
    targetType: params.approval.targetType,
    targetId: params.approval.targetId,
    reason: `${params.approval.title} — ${params.decisionNote || params.decision}`,
  });
}

export async function createInAppNotification(params: {
  uid: string;
  title: string;
  body: string;
  category: InAppNotificationDoc['category'];
  relatedRef?: string;
}): Promise<void> {
  const notifId = `ntf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  await setDoc(doc(db, 'notifications', notifId), {
    notifId,
    uid: params.uid,
    title: params.title.slice(0, 120),
    body: params.body.slice(0, 320),
    category: params.category,
    read: false,
    ...(params.relatedRef ? { relatedRef: params.relatedRef.slice(0, 64) } : {}),
    createdAt: serverTimestamp(),
  }).catch(() => undefined);
}

export async function markNotificationRead(notifId: string): Promise<void> {
  await updateDoc(doc(db, 'notifications', notifId), {
    read: true,
  });
}

export async function registerAndSyncUserSession(params: {
  uid: string;
  email: string;
}): Promise<{
  sessions: Array<{
    sessionId: string;
    deviceLabel: string;
    browserFamily: string;
    osFamily: string;
    ipMasked: string;
    sessionVersion: number;
    status: string;
    lastActiveAtIso: string;
  }>;
}> {
  let sessionId = '';
  try {
    sessionId = localStorage.getItem('rukn_device_session_id') || '';
    if (!sessionId) {
      sessionId = `sess_${params.uid.slice(0, 6)}_${Math.random().toString(36).slice(2, 10)}`;
      localStorage.setItem('rukn_device_session_id', sessionId);
    }
  } catch {
    sessionId = `sess_${params.uid.slice(0, 6)}`;
  }
  const headers = await getAuthHeaders();
  const res = await fetch('/api/sessions/register', {
    method: 'POST',
    headers,
    body: JSON.stringify({ sessionId }),
  });
  const json = await parseApiJson(res, 'تعذر تسجيل الجلسة');
  if (!res.ok) throw new Error(json?.error || 'تعذر تسجيل الجلسة');
  return { sessions: Array.isArray(json.sessions) ? json.sessions : [] };
}

export async function revokeAllUserDevices(targetUid?: string): Promise<{
  newSessionVersion: number;
  revokedCount: number;
}> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/sessions/revoke-all', {
    method: 'POST',
    headers,
    body: JSON.stringify({ targetUid }),
  });
  const json = await parseApiJson(res, 'تعذر إنهاء الجلسات على جميع الأجهزة');
  if (!res.ok) throw new Error(json?.error || 'تعذر إنهاء الجلسات على جميع الأجهزة');
  if (json.targetUid && json.newSessionVersion) {
    await updateDoc(doc(db, 'users', json.targetUid), {
      activeSessionVersion: Number(json.newSessionVersion),
      updatedAt: serverTimestamp(),
    }).catch(() => undefined);
  }
  return {
    newSessionVersion: Number(json.newSessionVersion || 1),
    revokedCount: Number(json.revokedCount || 0),
  };
}

export function exportGenericCsv(
  headers: string[],
  rows: Array<Array<string | number>>,
  filenamePrefix: string
): void {
  const esc = (v: string | number) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [headers.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))];
  const bom = '\uFEFF' + lines.join('\n');
  const blob = new Blob([bom], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${filenamePrefix}_${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function exportSpreadsheetXls(
  sheetTitle: string,
  headers: string[],
  rows: Array<Array<string | number>>,
  filenamePrefix: string
): void {
  const escXml = (s: string | number) =>
    String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const headerCells = headers
    .map((h) => `<Cell ss:StyleID="hdr"><Data ss:Type="String">${escXml(h)}</Data></Cell>`)
    .join('');
  const bodyRows = rows
    .map(
      (r) =>
        `<Row>${r
          .map((cell) => {
            const isNum = typeof cell === 'number' && Number.isFinite(cell);
            return `<Cell><Data ss:Type="${isNum ? 'Number' : 'String'}">${escXml(cell)}</Data></Cell>`;
          })
          .join('')}</Row>`
    )
    .join('');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Styles>
  <Style ss:ID="hdr">
   <Font ss:Bold="1" ss:Color="#FFFFFF"/>
   <Interior ss:Color="#172C46" ss:Pattern="Solid"/>
  </Style>
 </Styles>
 <Worksheet ss:Name="${escXml(sheetTitle.slice(0, 30))}">
  <Table>
   <Row>${headerCells}</Row>
   ${bodyRows}
  </Table>
 </Worksheet>
</Workbook>`;

  const blob = new Blob([xml], { type: 'application/vnd.ms-excel;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${filenamePrefix}_${new Date().toISOString().slice(0, 10)}.xls`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}


