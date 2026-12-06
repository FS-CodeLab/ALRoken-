import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Banknote,
  Bell,
  BookmarkCheck,
  Building2,
  CheckCircle2,
  Copy,
  CreditCard,
  Download,
  Droplets,
  Eye,
  EyeOff,
  FileText,
  Globe,
  GraduationCap,
  HelpCircle,
  Loader2,
  Lock,
  LogOut,
  MessageCircle,
  PlusCircle,
  Printer,
  QrCode,
  Receipt,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Store,
  Unlock,
  UploadCloud,
  UserCheck,
  Wallet as WalletIcon,
  Wifi,
  X,
  Zap,
} from 'lucide-react';
import { MobileBottomNav } from './ui/RuknDesignSystem';
import { TransferAnalytics30DayPanel } from './TransferAnalytics30DayPanel';
import { useOnlineStatus } from '../lib/useOnlineStatus';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { OperationType, db, getAuthHeaders, handleFirestoreError } from '../lib/firebase';
import { parseOptionalApiJson } from '../lib/httpClient';
import {
  Currency,
  calculateFxQuote,
  calculateTransferFee,
  formatMinorUnits,
  mapTxStatusToDisplay,
  sha256Hex,
  toMinorUnits,
} from '../lib/ledgerEngine';
import { compressIdentityImage, isSafeDataImageUrl } from '../lib/imageUtils';
import {
  ConfirmedTransactionReceipt,
  downloadOfficialReceiptPdf,
  formatReceiptTimestampAr,
} from '../lib/receiptPdf';
import { QrMatrixSvg, RuknDigitalCard } from './QrMatrix';
import { TransactionSuccessModal } from './TransactionSuccessModal';
import { validatePalPayMobileNumber, type PalPayBeneficiaryDoc } from '../lib/palpayService';
import {
  AidAllocationDoc,
  AidProgramDoc,
  CashAgentDoc,
  CashWithdrawalDoc,
  CustomerAccountDoc,
  DEFAULT_SYSTEM_CONFIG,
  ExternalTransferDoc,
  ExternalWalletRailDoc,
  InAppNotificationDoc,
  IntegrationProviderDoc,
  KycCaseDoc,
  KycMediaBundleDoc,
  LedgerTransactionDoc,
  MerchantDoc,
  PaymentRequestDoc,
  SavedReceiptDoc,
  SmsOutboxDoc,
  SupportTicketDoc,
  SystemConfigDoc,
  WalletDoc,
  cancelCashWithdrawalOrder,
  createAcceptanceIframeCheckoutSession,
  createFreeCashWithdrawalOrder,
  createInAppNotification,
  createPaymentRequest,
  declineOrCancelPaymentRequest,
  dispatchOfficialSmsAndSyncOutbox,
  executeAtomicP2PTransfer,
  executeCitizenBillPayment,
  executeDirectExternalApiTransfer,
  executeFxConversion,
  exportTransactionsCsv,
  fetchCitizenKycMedia,
  fetchConfirmedTransactionForReceipt,
  fetchExternalVaultStatus,
  lookupPaymentRequestByCode,
  lookupTransferRecipient,
  markNotificationRead,
  notifyCitizenProfileUpdatedSms,
  payApprovedMerchant,
  payMonthlySmsSubscription,
  refreshSmsDeliveryStatus,
  registerAndSyncUserSession,
  resubmitCitizenKycMedia,
  revokeAllUserDevices,
  savedReceiptDocToConfirmedReceipt,
  settlePaymentRequest,
  verifyExternalWalletRecipientViaApi,
} from '../lib/ruknService';
import { extractExternalApiErrorDetails } from '../lib/httpClient';

interface ExternalApiErrorLogEntry {
  id: string;
  timestampIso: string;
  operation: 'VERIFY_RECIPIENT' | 'DISPATCH_TRANSFER' | 'ACCEPTANCE_IFRAME' | 'VAULT_STATUS';
  operationLabel: string;
  railId: string;
  railName: string;
  endpoint: string;
  httpStatus: number;
  errorCode?: string;
  errorCategory?: string;
  receivedMessage: string;
  rawSnippet?: string;
  missingFields?: string[];
  latencyMs?: number;
}

type CitizenTab =
  | 'overview'
  | 'transfer'
  | 'billpay'
  | 'fx'
  | 'requests'
  | 'withdraw'
  | 'merchants'
  | 'statements'
  | 'notifications'
  | 'support'
  | 'security';

interface CitizenAppProps {
  uid: string;
  email: string;
  account: CustomerAccountDoc;
  lang: 'ar' | 'en';
}

export const CitizenApp: React.FC<CitizenAppProps> = ({ uid, email, account, lang }) => {
  const isOnline = useOnlineStatus();
  const [activeTab, setActiveTab] = useState<CitizenTab>('overview');
  const [selectedCurrency, setSelectedCurrency] = useState<Currency>(account.preferredCurrency || 'ILS');
  const [hideBalances, setHideBalances] = useState(false);

  // Live Firestore collections
  const [wallets, setWallets] = useState<WalletDoc[]>([]);
  const [sentTxs, setSentTxs] = useState<LedgerTransactionDoc[]>([]);
  const [receivedTxs, setReceivedTxs] = useState<LedgerTransactionDoc[]>([]);
  const [withdrawals, setWithdrawals] = useState<CashWithdrawalDoc[]>([]);
  const [aidAllocations, setAidAllocations] = useState<AidAllocationDoc[]>([]);
  const [aidPrograms, setAidPrograms] = useState<AidProgramDoc[]>([]);
  const [merchants, setMerchants] = useState<MerchantDoc[]>([]);
  const [agents, setAgents] = useState<CashAgentDoc[]>([]);
  const [smsOutbox, setSmsOutbox] = useState<SmsOutboxDoc[]>([]);
  const [tickets, setTickets] = useState<SupportTicketDoc[]>([]);
  const [sysConfig, setSysConfig] = useState<SystemConfigDoc>(DEFAULT_SYSTEM_CONFIG);
  const [integrations, setIntegrations] = useState<IntegrationProviderDoc[]>([]);
  const [liveSmsReady, setLiveSmsReady] = useState(false);
  const [kycCase, setKycCase] = useState<KycCaseDoc | null>(null);
  const [kycMedia, setKycMedia] = useState<KycMediaBundleDoc | null>(null);
  const [issuedRequests, setIssuedRequests] = useState<PaymentRequestDoc[]>([]);
  const [incomingRequests, setIncomingRequests] = useState<PaymentRequestDoc[]>([]);
  const [palpayRail, setPalpayRail] = useState<ExternalWalletRailDoc | null>(null);
  const [jawwalRail, setJawwalRail] = useState<ExternalWalletRailDoc | null>(null);
  const [palpaySavedBeneficiaries, setPalpaySavedBeneficiaries] = useState<PalPayBeneficiaryDoc[]>([]);
  const [selectedExtRailId, setSelectedExtRailId] = useState<'rail_palpay' | 'rail_jawwalpay'>('rail_palpay');
  const [externalTransfers, setExternalTransfers] = useState<ExternalTransferDoc[]>([]);
  const [savedReceipts, setSavedReceipts] = useState<SavedReceiptDoc[]>([]);
  const [successReceiptModal, setSuccessReceiptModal] = useState<ConfirmedTransactionReceipt | null>(null);
  const txSubmitLockRef = useRef(false);
  const transferAttemptIdemRef = useRef<{ signature: string; key: string } | null>(null);
  const [copyToast, setCopyToast] = useState('');

  // PIN Lock state
  const [pinLocked, setPinLocked] = useState(false);
  const [pinAttemptInput, setPinAttemptInput] = useState('');
  const [pinError, setPinError] = useState('');
  const [pinCooldownUntil, setPinCooldownUntil] = useState<number>(0);

  // Transfer Wizard state (Internal + Direct External API)
  const [transferMode, setTransferMode] = useState<'INTERNAL' | 'EXTERNAL_API'>('INTERNAL');
  const [recipientQuery, setRecipientQuery] = useState('');
  const [recipientResult, setRecipientResult] = useState<{
    uid: string;
    accountNumber: string;
    walletNumber: string;
    username: string;
    displayName: string;
    kycStatus: string;
  } | null>(null);
  const [transferPocket, setTransferPocket] = useState<'PERSONAL' | 'AID'>('PERSONAL');
  const [selectedAidProgramId, setSelectedAidProgramId] = useState('');
  const [transferAmount, setTransferAmount] = useState('');
  const [transferNote, setTransferNote] = useState('');
  const [transferStatus, setTransferStatus] = useState<{ ok: boolean; msg: string; ref?: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // PalPay Direct API Transfer state
  const [extRecipientId, setExtRecipientId] = useState('');
  const [extDestCode, setExtDestCode] = useState('');
  const [extBeneficiaryConfirmed, setExtBeneficiaryConfirmed] = useState(false);
  const [extVerifying, setExtVerifying] = useState(false);
  const [extRecipientVerified, setExtRecipientVerified] = useState<{
    label: string;
    nameAvailable: boolean;
    destinationLabel?: string;
    verificationToken?: string;
    bankNumber?: string;
    destinationCode?: string;
    useSwitch?: boolean;
    httpStatus: number;
    latencyMs: number;
  } | null>(null);
  const [extAmount, setExtAmount] = useState('');
  const [extNote, setExtNote] = useState('');
  const [acceptanceReady, setAcceptanceReady] = useState(false);
  const [acceptanceCheckoutUrl, setAcceptanceCheckoutUrl] = useState<string | null>(null);
  const [acceptanceOrderId, setAcceptanceOrderId] = useState<string | null>(null);
  const [extErrorLogs, setExtErrorLogs] = useState<ExternalApiErrorLogEntry[]>([]);
  const [showExtErrorLogs, setShowExtErrorLogs] = useState(false);
  const [extStatus, setExtStatus] = useState<{
    ok: boolean;
    msg: string;
    ref?: string;
    externalTxId?: string;
    meta?: string;
    httpStatus?: number;
    endpoint?: string;
    errorCode?: string;
    errorCategory?: string;
    missingFields?: string[];
    rawSnippet?: string;
    latencyMs?: number;
    timestampIso?: string;
  } | null>(null);

  // Multi-Currency FX state
  const [fxFrom, setFxFrom] = useState<Currency>('USD');
  const [fxTo, setFxTo] = useState<Currency>('ILS');
  const [fxAmount, setFxAmount] = useState('');
  const [fxNotice, setFxNotice] = useState<{ ok: boolean; msg: string } | null>(null);

  // Electronic Payment Requests state
  const [reqTitle, setReqTitle] = useState('');
  const [reqCurrency, setReqCurrency] = useState<Currency>('ILS');
  const [reqAmount, setReqAmount] = useState('');
  const [reqPayerQuery, setReqPayerQuery] = useState('');
  const [reqNote, setReqNote] = useState('');
  const [reqLookupCode, setReqLookupCode] = useState('');
  const [reqFound, setReqFound] = useState<PaymentRequestDoc | null>(null);
  const [reqNotice, setReqNotice] = useState<{ ok: boolean; msg: string } | null>(null);

  // KYC Resubmission Media Drafts
  const [reuploadFront, setReuploadFront] = useState<{ dataUrl: string; meta: string } | null>(null);
  const [reuploadBack, setReuploadBack] = useState<{ dataUrl: string; meta: string } | null>(null);
  const [reuploadSelfie, setReuploadSelfie] = useState<{ dataUrl: string; meta: string } | null>(null);
  const [kycResubmitNotice, setKycResubmitNotice] = useState<{ ok: boolean; msg: string } | null>(null);

  // Cash Withdrawal state
  const [selectedAgentId, setSelectedAgentId] = useState('');
  const [withdrawAmount, setWithdrawAmount] = useState('');
  const [withdrawNotice, setWithdrawNotice] = useState<{ ok: boolean; msg: string; code?: string } | null>(null);

  // Merchant Payment state
  const [selectedMerchantId, setSelectedMerchantId] = useState('');
  const [merchantAmount, setMerchantAmount] = useState('');
  const [merchantPocket, setMerchantPocket] = useState<'PERSONAL' | 'AID'>('PERSONAL');
  const [merchantNotice, setMerchantNotice] = useState<{ ok: boolean; msg: string } | null>(null);

  // Statement Filters & 30-Day Cashflow Currency
  const [stmtCurrency, setStmtCurrency] = useState<'ALL' | Currency>('ALL');
  const [chartCurrency, setChartCurrency] = useState<Currency>(account.preferredCurrency || 'ILS');
  const [stmtType, setStmtType] = useState<string>('ALL');
  const [stmtFrom, setStmtFrom] = useState('');
  const [stmtTo, setStmtTo] = useState('');

  // Support Ticket state
  const [ticketCategory, setTicketCategory] = useState<'INQUIRY' | 'COMPLAINT' | 'TRANSACTION_DISPUTE' | 'GENERAL'>('INQUIRY');
  const [ticketSubject, setTicketSubject] = useState('');
  const [ticketMessage, setTicketMessage] = useState('');
  const [ticketTxRef, setTicketTxRef] = useState('');
  const [ticketNotice, setTicketNotice] = useState('');

  // Security & PIN Change
  const [newPin, setNewPin] = useState('');
  const [confirmNewPin, setConfirmNewPin] = useState('');
  const [secNotice, setSecNotice] = useState('');

  // 2026 Enterprise Citizen Features: Notifications, Sessions, Modals & Bill Payments
  const [notifications, setNotifications] = useState<InAppNotificationDoc[]>([]);
  const [deviceSessions, setDeviceSessions] = useState<
    Array<{
      sessionId: string;
      deviceLabel: string;
      browserFamily: string;
      osFamily: string;
      ipMasked: string;
      sessionVersion: number;
      status: string;
      lastActiveAtIso: string;
    }>
  >([]);
  const [showReceiveModal, setShowReceiveModal] = useState(false);
  const [showDepositDrawer, setShowDepositDrawer] = useState(false);
  const [billPreset, setBillPreset] = useState('BILL-ELEC');
  const [billerName, setBillerName] = useState('شركة توزيع الكهرباء');
  const [billerCode, setBillerCode] = useState('BILL-ELEC');
  const [billSubscriber, setBillSubscriber] = useState('');
  const [billAmount, setBillAmount] = useState('');
  const [billNotice, setBillNotice] = useState<{ ok: boolean; msg: string } | null>(null);
  const [revokingDevices, setRevokingDevices] = useState(false);

  // Subscriptions to Firestore
  useEffect(() => {
    const unsubs: Array<() => void> = [];

    unsubs.push(
      onSnapshot(
        query(collection(db, 'wallets'), where('uid', '==', uid)),
        (snap) => setWallets(snap.docs.map((d) => d.data() as WalletDoc)),
        (err) => handleFirestoreError(err, OperationType.LIST, 'wallets')
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'ledger_transactions'), where('senderUid', '==', uid)),
        (snap) => setSentTxs(snap.docs.map((d) => d.data() as LedgerTransactionDoc)),
        (err) => handleFirestoreError(err, OperationType.LIST, 'ledger_transactions')
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'ledger_transactions'), where('recipientUid', '==', uid)),
        (snap) => setReceivedTxs(snap.docs.map((d) => d.data() as LedgerTransactionDoc)),
        (err) => handleFirestoreError(err, OperationType.LIST, 'ledger_transactions')
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'cash_withdrawals'), where('uid', '==', uid)),
        (snap) => setWithdrawals(snap.docs.map((d) => d.data() as CashWithdrawalDoc)),
        (err) => handleFirestoreError(err, OperationType.LIST, 'cash_withdrawals')
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'aid_allocations'), where('uid', '==', uid)),
        (snap) => setAidAllocations(snap.docs.map((d) => d.data() as AidAllocationDoc)),
        (err) => handleFirestoreError(err, OperationType.LIST, 'aid_allocations')
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'aid_programs'), where('status', '==', 'ACTIVE')),
        (snap) => setAidPrograms(snap.docs.map((d) => d.data() as AidProgramDoc)),
        (err) => handleFirestoreError(err, OperationType.LIST, 'aid_programs')
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'merchants'), where('status', '==', 'APPROVED')),
        (snap) => setMerchants(snap.docs.map((d) => d.data() as MerchantDoc)),
        (err) => handleFirestoreError(err, OperationType.LIST, 'merchants')
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'cash_agents'), where('status', '==', 'ACTIVE')),
        (snap) => setAgents(snap.docs.map((d) => d.data() as CashAgentDoc)),
        (err) => handleFirestoreError(err, OperationType.LIST, 'cash_agents')
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'sms_outbox'), where('uid', '==', uid)),
        (snap) => setSmsOutbox(snap.docs.map((d) => d.data() as SmsOutboxDoc)),
        (err) => handleFirestoreError(err, OperationType.LIST, 'sms_outbox')
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'support_tickets'), where('uid', '==', uid)),
        (snap) => setTickets(snap.docs.map((d) => d.data() as SupportTicketDoc)),
        (err) => handleFirestoreError(err, OperationType.LIST, 'support_tickets')
      )
    );

    unsubs.push(
      onSnapshot(
        doc(db, 'system_config', 'global'),
        (snap) => {
          if (snap.exists()) setSysConfig(snap.data() as SystemConfigDoc);
        },
        (err) => handleFirestoreError(err, OperationType.GET, 'system_config/global')
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'integrations'), where('enabled', '==', true)),
        (snap) => setIntegrations(snap.docs.map((d) => d.data() as IntegrationProviderDoc)),
        (err) => handleFirestoreError(err, OperationType.LIST, 'integrations')
      )
    );

    unsubs.push(
      onSnapshot(
        doc(db, 'kyc_cases', `kyc_${uid}`),
        (snap) => setKycCase(snap.exists() ? (snap.data() as KycCaseDoc) : null),
        (err) => handleFirestoreError(err, OperationType.GET, `kyc_cases/kyc_${uid}`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'payment_requests'), where('requesterUid', '==', uid)),
        (snap) => setIssuedRequests(snap.docs.map((d) => d.data() as PaymentRequestDoc)),
        (err) => handleFirestoreError(err, OperationType.LIST, 'payment_requests')
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'payment_requests'), where('payerUid', '==', uid)),
        (snap) => setIncomingRequests(snap.docs.map((d) => d.data() as PaymentRequestDoc)),
        (err) => handleFirestoreError(err, OperationType.LIST, 'payment_requests')
      )
    );

    unsubs.push(
      onSnapshot(
        doc(db, 'external_wallet_rails', 'rail_palpay'),
        (snap) => {
          if (snap.exists()) {
            const data = snap.data() as ExternalWalletRailDoc;
            setPalpayRail(data.enabled ? data : null);
          } else {
            setPalpayRail(null);
          }
        },
        (err) => handleFirestoreError(err, OperationType.GET, 'external_wallet_rails/rail_palpay')
      )
    );

    unsubs.push(
      onSnapshot(
        doc(db, 'external_wallet_rails', 'rail_jawwalpay'),
        (snap) => {
          if (snap.exists()) {
            const data = snap.data() as ExternalWalletRailDoc;
            setJawwalRail(data.enabled ? data : null);
          } else {
            setJawwalRail(null);
          }
        },
        (err) => handleFirestoreError(err, OperationType.GET, 'external_wallet_rails/rail_jawwalpay')
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'external_transfers'), where('uid', '==', uid)),
        (snap) =>
          setExternalTransfers(
            snap.docs
              .map((d) => d.data() as ExternalTransferDoc)
              .filter((t) => t.railId === 'rail_palpay' || t.railId === 'rail_jawwalpay')
              .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0))
          ),
        (err) => handleFirestoreError(err, OperationType.LIST, 'external_transfers')
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'palpay_beneficiaries'), where('ownerUid', '==', uid), limit(15)),
        (snap) =>
          setPalpaySavedBeneficiaries(
            snap.docs
              .map((d) => d.data() as PalPayBeneficiaryDoc)
              .sort((a, b) => (b.updatedAt?.toMillis?.() || 0) - (a.updatedAt?.toMillis?.() || 0))
          ),
        () => {}
      )
    );

    unsubs.push(
      onSnapshot(
        collection(db, 'users', uid, 'saved_receipts'),
        (snap) =>
          setSavedReceipts(
            snap.docs
              .map((d) => d.data() as SavedReceiptDoc)
              .sort((a, b) => (b.savedAt?.toMillis?.() || 0) - (a.savedAt?.toMillis?.() || 0))
          ),
        (err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/saved_receipts`)
      )
    );

    fetchCitizenKycMedia(uid)
      .then((bundle) => setKycMedia(bundle))
      .catch(() => {});

    getAuthHeaders()
      .then((headers) => fetch('/api/sms/status', { headers }))
      .then((r) => parseOptionalApiJson<{ configured?: boolean }>(r))
      .then((data) => {
        if (data && typeof data.configured === 'boolean') {
          setLiveSmsReady(Boolean(data.configured));
        }
      })
      .catch(() => {});

    getAuthHeaders()
      .then((headers) => fetch('/api/sms/sync-contact', { method: 'POST', headers }))
      .catch(() => {});

    unsubs.push(
      onSnapshot(
        query(collection(db, 'notifications'), where('uid', '==', uid)),
        (snap) =>
          setNotifications(
            snap.docs
              .map((d) => d.data() as InAppNotificationDoc)
              .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0))
          ),
        () => {}
      )
    );

    registerAndSyncUserSession({ uid, email })
      .then((r) => setDeviceSessions(r.sessions))
      .catch(() => {});

    fetchExternalVaultStatus()
      .then((vs) => {
        if (vs.acceptanceConfig?.configured) {
          setAcceptanceReady(true);
        }
      })
      .catch((err) => {
        const details = extractExternalApiErrorDetails(err, '/api/external-wallets/vault-status');
        console.warn('[RUKN External API Vault Status Warning]', details);
      });

    return () => unsubs.forEach((u) => u());
  }, [uid, email]);

  const activeWallet = useMemo(() => {
    return wallets.find((w) => w.currency === selectedCurrency);
  }, [wallets, selectedCurrency]);

  const allTransactions = useMemo(() => {
    const map = new Map<string, LedgerTransactionDoc>();
    [...sentTxs, ...receivedTxs].forEach((t) => map.set(t.txId, t));
    return Array.from(map.values()).sort((a, b) => {
      const ta = a.createdAt?.toMillis?.() || 0;
      const tb = b.createdAt?.toMillis?.() || 0;
      return tb - ta;
    });
  }, [sentTxs, receivedTxs]);

  const unreadNotificationCount = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications]
  );

  const homeStats = useMemo(() => {
    const w = activeWallet;
    const available = (w?.personalAvailableMinor || 0) + (w?.aidAvailableMinor || 0);
    const pending = w?.personalPendingMinor || 0;
    const reserved = (w?.personalReservedMinor || 0) + (w?.aidReservedMinor || 0) + (w?.aidRestrictedMinor || 0);
    const totalBalance = available + pending + reserved;

    let totalDepositsMinor = 0;
    let totalWithdrawalsMinor = 0;
    for (const tx of allTransactions) {
      if (tx.currency !== selectedCurrency) continue;
      const ok = tx.status === 'POSTED' || tx.status === 'SETTLED' || tx.status === 'CASH_PAID';
      if (!ok) continue;
      if (tx.recipientUid === uid && tx.senderUid !== uid) {
        totalDepositsMinor += tx.amountMinor;
      } else if (tx.senderUid === uid && tx.type !== 'REVERSAL') {
        totalWithdrawalsMinor += tx.totalDebitMinor;
      }
    }
    return {
      totalBalance,
      available,
      pending,
      reserved,
      totalDepositsMinor,
      totalWithdrawalsMinor,
    };
  }, [activeWallet, allTransactions, selectedCurrency, uid]);

  const transferDailyMonthlyUsage = useMemo(() => {
    const now = new Date();
    const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    let dailyUsedMinor = 0;
    let monthlyUsedMinor = 0;
    for (const tx of sentTxs) {
      if (tx.currency !== selectedCurrency) continue;
      if (!['POSTED', 'SETTLED', 'RESERVED'].includes(tx.status)) continue;
      if (!['P2P_TRANSFER', 'AID_TRANSFER', 'EXTERNAL_API_TRANSFER', 'BILL_PAYMENT'].includes(tx.type)) continue;
      const ms = tx.createdAt?.toMillis?.() || 0;
      if (ms >= startOfDay) dailyUsedMinor += tx.amountMinor;
      if (ms >= startOfMonth) monthlyUsedMinor += tx.amountMinor;
    }
    return {
      dailyUsedMinor,
      monthlyUsedMinor,
      dailyLimitMinor: account.dailyTransferLimitMinor || 0,
      monthlyLimitMinor: account.monthlyTransferLimitMinor || 0,
    };
  }, [sentTxs, selectedCurrency, account.dailyTransferLimitMinor, account.monthlyTransferLimitMinor]);

  const filteredStatements = useMemo(() => {
    return allTransactions.filter((t) => {
      if (stmtCurrency !== 'ALL' && t.currency !== stmtCurrency) return false;
      if (stmtType !== 'ALL' && t.type !== stmtType) return false;
      const ms = t.createdAt?.toMillis?.() || 0;
      if (stmtFrom && ms < new Date(stmtFrom).getTime()) return false;
      if (stmtTo && ms > new Date(stmtTo).getTime() + 86400000) return false;
      return true;
    });
  }, [allTransactions, stmtCurrency, stmtType, stmtFrom, stmtTo]);

  const activeChartCurrency: Currency = stmtCurrency === 'ALL' ? chartCurrency : stmtCurrency;

  const transferQuote = useMemo(() => {
    if (!transferAmount.trim()) return null;
    try {
      const minor = toMinorUnits(transferAmount, selectedCurrency);
      return calculateTransferFee(minor, selectedCurrency, sysConfig.over3000IlsFlatFeeMinor);
    } catch {
      return null;
    }
  }, [transferAmount, selectedCurrency, sysConfig.over3000IlsFlatFeeMinor]);

  const enabledExternalRails = useMemo(() => {
    return [palpayRail, jawwalRail].filter((r): r is ExternalWalletRailDoc => Boolean(r && r.enabled));
  }, [palpayRail, jawwalRail]);

  const activeExtRail = useMemo(() => {
    return (
      enabledExternalRails.find((r) => r.railId === selectedExtRailId) ||
      enabledExternalRails[0] ||
      null
    );
  }, [enabledExternalRails, selectedExtRailId]);

  const extAmountMinor = useMemo(() => {
    if (!extAmount.trim()) return 0;
    try {
      return toMinorUnits(extAmount, selectedCurrency);
    } catch {
      return 0;
    }
  }, [extAmount, selectedCurrency]);

  const fxQuote = useMemo(() => {
    if (!fxAmount.trim()) return null;
    try {
      const minor = toMinorUnits(fxAmount, fxFrom);
      return calculateFxQuote({
        amountMinor: minor,
        fromCurrency: fxFrom,
        toCurrency: fxTo,
        usdToIls: sysConfig.fxUsdToIls ?? 3.65,
        jodToIls: sysConfig.fxJodToIls ?? 5.15,
        spreadBps: sysConfig.fxSpreadBps ?? 50,
      });
    } catch {
      return null;
    }
  }, [fxAmount, fxFrom, fxTo, sysConfig.fxUsdToIls, sysConfig.fxJodToIls, sysConfig.fxSpreadBps]);

  const allPaymentRequests = useMemo(() => {
    const map = new Map<string, PaymentRequestDoc>();
    [...issuedRequests, ...incomingRequests].forEach((r) => map.set(r.reqId, r));
    return Array.from(map.values()).sort(
      (a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0)
    );
  }, [issuedRequests, incomingRequests]);

  const isVerified = account.kycStatus === 'VERIFIED';
  const smsProviderConnected =
    liveSmsReady ||
    integrations.some((p) => p.serviceType === 'SMS' && p.enabled && p.connectionStatus === 'CONNECTED');
  const withdrawalProviderConnected = integrations.some(
    (p) => p.serviceType === 'WITHDRAWAL' && p.enabled && p.connectionStatus === 'CONNECTED'
  );

  const handleCopyWithToast = (val: string, label: string) => {
    navigator.clipboard?.writeText(val);
    setCopyToast(`تم نسخ ${label}: ${val}`);
    setTimeout(() => setCopyToast(''), 2500);
  };

  const handleUnlockPin = async () => {
    if (Date.now() < pinCooldownUntil) {
      setPinError('الحساب مقفل مؤقتاً بعد محاولات فاشلة متكررة. انتظر 30 ثانية.');
      return;
    }
    if (!/^\d{4}$/.test(pinAttemptInput)) {
      setPinError('أدخل 4 أرقام');
      return;
    }
    const candidateHash = await sha256Hex(`${uid}:PIN:${pinAttemptInput}`);
    if (account.pinHash && candidateHash === account.pinHash) {
      setPinLocked(false);
      setPinAttemptInput('');
      setPinError('');
      await updateDoc(doc(db, 'users', uid), { pinAttempts: 0, updatedAt: serverTimestamp() });
    } else {
      const nextAttempts = (account.pinAttempts || 0) + 1;
      await updateDoc(doc(db, 'users', uid), { pinAttempts: Math.min(10, nextAttempts), updatedAt: serverTimestamp() });
      if (nextAttempts >= 5) {
        setPinCooldownUntil(Date.now() + 30000);
        setPinError('تم إيقاف رمز PIN مؤقتاً لمدة 30 ثانية بعد 5 محاولات خاطئة');
      } else {
        setPinError(`رمز PIN غير صحيح (${5 - nextAttempts} محاولات متبقية)`);
      }
    }
  };

  const handleLookupRecipient = async () => {
    setTransferStatus(null);
    setRecipientResult(null);
    setBusy(true);
    try {
      const res = await lookupTransferRecipient(recipientQuery);
      if (!res) {
        setTransferStatus({ ok: false, msg: 'لم يتم العثور على مستفيد موثق بهذه البيانات' });
      } else if (res.uid === uid) {
        setTransferStatus({ ok: false, msg: 'لا يمكنك التحويل إلى حسابك الشخصي' });
      } else {
        setRecipientResult(res);
      }
    } catch (err) {
      setTransferStatus({ ok: false, msg: err instanceof Error ? err.message : 'خطأ في البحث' });
    } finally {
      setBusy(false);
    }
  };

  const openConfirmedSuccessModal = async (params: {
    txId: string;
    beneficiaryAccountRaw?: string;
    beneficiaryNameFallback?: string;
    channelLabel?: string;
    sourceCurrency?: Currency;
  }) => {
    try {
      const confirmed = await fetchConfirmedTransactionForReceipt({
        txId: params.txId,
        uid,
        beneficiaryAccountRaw: params.beneficiaryAccountRaw,
        beneficiaryNameFallback: params.beneficiaryNameFallback,
        channelLabel: params.channelLabel,
        sourceCurrency: params.sourceCurrency,
      });
      if (confirmed) {
        setSuccessReceiptModal(confirmed);
      }
    } catch {
      // Never display an unconfirmed modal when server verification fails
    }
  };

  const handleExecuteTransfer = async () => {
    if (txSubmitLockRef.current || busy || !recipientResult || !transferQuote?.allowed) return;
    txSubmitLockRef.current = true;
    setBusy(true);
    setTransferStatus(null);
    const targetRecipient = recipientResult;
    const pocketSnapshot = transferPocket;
    const currencySnapshot = selectedCurrency;
    try {
      const aidProg =
        pocketSnapshot === 'AID'
          ? aidPrograms.find((p) => p.programId === selectedAidProgramId) || aidPrograms[0] || null
          : null;
      const attemptSig = `${uid}:${targetRecipient.uid}:${currencySnapshot}:${pocketSnapshot}:${transferQuote.amountMinor}:${transferNote.trim()}:${aidProg?.programId || ''}`;
      if (!transferAttemptIdemRef.current || transferAttemptIdemRef.current.signature !== attemptSig) {
        transferAttemptIdemRef.current = {
          signature: attemptSig,
          key: `idem_${uid}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        };
      }
      const result = await executeAtomicP2PTransfer({
        senderUid: uid,
        senderName: account.displayName,
        recipientUid: targetRecipient.uid,
        recipientName: targetRecipient.displayName,
        recipientAccountNumber: targetRecipient.accountNumber,
        currency: currencySnapshot,
        amountMinor: transferQuote.amountMinor,
        sourcePocket: pocketSnapshot,
        aidProgram: aidProg,
        idempotencyKey: transferAttemptIdemRef.current.key,
        over3000IlsFlatFeeMinor: sysConfig.over3000IlsFlatFeeMinor,
        note: transferNote,
      });
      transferAttemptIdemRef.current = null;
      setTransferStatus({
        ok: true,
        msg: `تم تنفيذ التحويل بنجاح إلى ${targetRecipient.displayName} (إجمالي الخصم: ${formatMinorUnits(result.totalDebitMinor, currencySnapshot)})`,
        ref: result.referenceNumber,
      });
      setTransferAmount('');
      setTransferNote('');

      await openConfirmedSuccessModal({
        txId: result.txId,
        beneficiaryAccountRaw: targetRecipient.accountNumber || targetRecipient.walletNumber,
        beneficiaryNameFallback: targetRecipient.displayName,
        channelLabel:
          pocketSnapshot === 'AID'
            ? 'حوالة رصيد مساعدات (محفظة الركن)'
            : 'تحويل مالي فوري داخل محفظة الركن',
      });
    } catch (err) {
      setTransferStatus({ ok: false, msg: err instanceof Error ? err.message : 'فشل التحويل' });
    } finally {
      txSubmitLockRef.current = false;
      setBusy(false);
    }
  };

  const recordExternalApiError = (params: {
    operation: ExternalApiErrorLogEntry['operation'];
    operationLabel: string;
    railId: string;
    railName: string;
    defaultEndpoint: string;
    error?: unknown;
    responseFailure?: {
      httpStatus?: number;
      endpoint?: string;
      receivedMessage?: string;
      errorCode?: string;
      errorCategory?: string;
      missingFields?: string[];
      rawSnippet?: string;
      latencyMs?: number;
    };
  }): ExternalApiErrorLogEntry => {
    const extracted =
      params.error !== undefined
        ? extractExternalApiErrorDetails(params.error, params.defaultEndpoint)
        : null;
    const rf = params.responseFailure;
    const entry: ExternalApiErrorLogEntry = {
      id: `extlog_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      timestampIso: extracted?.timestampIso || new Date().toISOString(),
      operation: params.operation,
      operationLabel: params.operationLabel,
      railId: params.railId,
      railName: params.railName,
      endpoint: rf?.endpoint || extracted?.endpoint || params.defaultEndpoint,
      httpStatus:
        typeof rf?.httpStatus === 'number' && rf.httpStatus > 0
          ? rf.httpStatus
          : extracted?.httpStatus ?? 0,
      errorCode: rf?.errorCode || extracted?.errorCode,
      errorCategory: rf?.errorCategory || extracted?.errorCategory,
      receivedMessage:
        (rf?.receivedMessage || extracted?.receivedMessage || 'تعذر تنفيذ الطلب عبر API').trim(),
      rawSnippet: rf?.rawSnippet || extracted?.rawSnippet,
      missingFields:
        rf?.missingFields && rf.missingFields.length > 0
          ? rf.missingFields
          : extracted?.missingFields,
      latencyMs: rf?.latencyMs ?? extracted?.latencyMs,
    };

    console.error('[RUKN External API Error]', {
      operation: entry.operation,
      railId: entry.railId,
      endpoint: entry.endpoint,
      httpStatus: entry.httpStatus,
      errorCode: entry.errorCode,
      errorCategory: entry.errorCategory,
      receivedMessage: entry.receivedMessage,
      missingFields: entry.missingFields,
      latencyMs: entry.latencyMs,
      rawSnippet: entry.rawSnippet,
      timestampIso: entry.timestampIso,
    });

    setExtErrorLogs((prev) => [entry, ...prev].slice(0, 10));
    return entry;
  };

  const resetExtRecipientVerification = () => {
    setExtRecipientVerified(null);
    setExtBeneficiaryConfirmed(false);
  };

  const handleVerifyExternalRecipient = async () => {
    if (!activeExtRail) return;
    const rawId = extRecipientId.trim();
    if (activeExtRail.railId === 'rail_palpay' && !/^PPY-/i.test(rawId)) {
      const check = validatePalPayMobileNumber(rawId);
      if (!check.valid) {
        resetExtRecipientVerification();
        setExtStatus({ ok: false, msg: check.error || 'يرجى مراجعة رقم الهاتف' });
        return;
      }
    } else if (!rawId) {
      resetExtRecipientVerification();
      setExtStatus({ ok: false, msg: 'يرجى مراجعة رقم الهاتف' });
      return;
    }

    setExtVerifying(true);
    setBusy(true);
    setExtStatus(null);
    resetExtRecipientVerification();
    try {
      const res = await verifyExternalWalletRecipientViaApi({
        rail: activeExtRail,
        recipientIdentifier: rawId,
        currency: selectedCurrency,
        ...(activeExtRail.railId === 'rail_palpay'
          ? { bankNumber: '89', destinationCode: extDestCode.trim(), useSwitch: true }
          : {}),
      });
      setExtRecipientVerified({
        label: res.recipientLabel || '',
        nameAvailable: Boolean(res.nameAvailable && res.recipientLabel),
        destinationLabel: res.destinationLabel || '',
        verificationToken: res.verificationToken || '',
        bankNumber: res.bankNumber || '89',
        destinationCode: res.destinationCode ?? extDestCode.trim(),
        useSwitch: res.useSwitch ?? true,
        httpStatus: res.httpStatus,
        latencyMs: res.latencyMs,
      });
    } catch (err) {
      const logEntry = recordExternalApiError({
        operation: 'VERIFY_RECIPIENT',
        operationLabel: `التحقق من حساب المستفيد (${activeExtRail.walletCode})`,
        railId: activeExtRail.railId,
        railName: activeExtRail.walletName,
        defaultEndpoint: '/api/external-wallets/verify-recipient',
        error: err,
      });
      setExtStatus({
        ok: false,
        msg: logEntry.receivedMessage,
        httpStatus: logEntry.httpStatus,
        endpoint: logEntry.endpoint,
        errorCode: logEntry.errorCode,
        errorCategory: logEntry.errorCategory,
        missingFields: logEntry.missingFields,
        rawSnippet: logEntry.rawSnippet,
        latencyMs: logEntry.latencyMs,
        timestampIso: logEntry.timestampIso,
        meta: `${logEntry.httpStatus > 0 ? `HTTP ${logEntry.httpStatus}` : 'NETWORK ERROR'} · ${logEntry.endpoint}${logEntry.latencyMs !== undefined ? ` · ${logEntry.latencyMs}ms` : ''}`,
      });
    } finally {
      setExtVerifying(false);
      setBusy(false);
    }
  };

  const handleExecuteExternalApiTransfer = async () => {
    if (txSubmitLockRef.current || busy || !activeExtRail || extAmountMinor <= 0) return;
    if (
      activeExtRail.railId === 'rail_palpay' &&
      (!extRecipientVerified || !extBeneficiaryConfirmed || !extRecipientVerified.verificationToken)
    ) {
      setExtStatus({
        ok: false,
        msg: 'يرجى التحقق من حساب المستفيد والضغط على «تأكيد المستفيد ومتابعة التحويل» أولاً',
      });
      return;
    }
    txSubmitLockRef.current = true;
    setBusy(true);
    setExtStatus(null);
    const railSnapshot = activeExtRail;
    const recipientIdSnapshot = extRecipientId.trim();
    const recipientLabelSnapshot =
      extRecipientVerified?.nameAvailable && extRecipientVerified.label
        ? extRecipientVerified.label
        : 'غير متاح في استجابة الخادم';
    const currencySnapshot = selectedCurrency;
    try {
      const res = await executeDirectExternalApiTransfer({
        uid,
        senderName: account.displayName,
        senderAccountNumber: account.accountNumber,
        rail: railSnapshot,
        recipientIdentifier: recipientIdSnapshot,
        recipientLabel: extRecipientVerified?.nameAvailable ? extRecipientVerified.label : '',
        verificationToken: extRecipientVerified?.verificationToken,
        bankNumber: extRecipientVerified?.bankNumber,
        destinationCode: extRecipientVerified?.destinationCode,
        useSwitch: extRecipientVerified?.useSwitch,
        currency: currencySnapshot,
        amountMinor: extAmountMinor,
        note: extNote,
      });
      if (res.ok) {
        setExtStatus({
          ok: true,
          msg: `تم إرسال وتحويل المبلغ مباشرة إلى ${railSnapshot.walletName} عبر API`,
          ref: res.referenceNumber,
          externalTxId: res.externalTxId,
          meta: `HTTP ${res.httpStatus} · ${res.latencyMs}ms · إجمالي الخصم: ${formatMinorUnits(res.totalDebitMinor, currencySnapshot)}`,
        });
        setExtAmount('');
        setExtNote('');
        resetExtRecipientVerification();

        await openConfirmedSuccessModal({
          txId: res.txId,
          beneficiaryAccountRaw: recipientIdSnapshot,
          beneficiaryNameFallback: recipientLabelSnapshot,
          channelLabel: `تحويل مباشر عبر API — ${railSnapshot.walletName}`,
        });
      } else {
        const logEntry = recordExternalApiError({
          operation: 'DISPATCH_TRANSFER',
          operationLabel: `إرسال تحويل خارجي (${railSnapshot.walletCode})`,
          railId: railSnapshot.railId,
          railName: railSnapshot.walletName,
          defaultEndpoint: res.endpoint || '/api/external-wallets/dispatch',
          responseFailure: {
            httpStatus: res.httpStatus,
            endpoint: res.endpoint,
            receivedMessage: res.error || 'خطأ API غير محدد',
            errorCode: res.errorCode,
            errorCategory: res.errorCategory,
            missingFields: res.missingFields,
            rawSnippet: res.rawSnippet,
            latencyMs: res.latencyMs,
          },
        });
        setExtStatus({
          ok: false,
          msg: `رفض خادم ${railSnapshot.walletName} التحويل وتم رد المبلغ المحجوز تلقائياً إلى رصيدك المتاح: ${logEntry.receivedMessage}`,
          ref: res.referenceNumber,
          httpStatus: logEntry.httpStatus,
          endpoint: logEntry.endpoint,
          errorCode: logEntry.errorCode,
          errorCategory: logEntry.errorCategory,
          missingFields: logEntry.missingFields,
          rawSnippet: logEntry.rawSnippet,
          latencyMs: logEntry.latencyMs,
          timestampIso: logEntry.timestampIso,
          meta: `${logEntry.httpStatus > 0 ? `HTTP ${logEntry.httpStatus}` : 'NETWORK ERROR'} · ${logEntry.endpoint} · ${res.latencyMs}ms`,
        });
      }
    } catch (err) {
      const logEntry = recordExternalApiError({
        operation: 'DISPATCH_TRANSFER',
        operationLabel: `إرسال تحويل خارجي (${railSnapshot.walletCode})`,
        railId: railSnapshot.railId,
        railName: railSnapshot.walletName,
        defaultEndpoint: '/api/external-wallets/dispatch',
        error: err,
      });
      setExtStatus({
        ok: false,
        msg: logEntry.receivedMessage,
        httpStatus: logEntry.httpStatus,
        endpoint: logEntry.endpoint,
        errorCode: logEntry.errorCode,
        errorCategory: logEntry.errorCategory,
        missingFields: logEntry.missingFields,
        rawSnippet: logEntry.rawSnippet,
        latencyMs: logEntry.latencyMs,
        timestampIso: logEntry.timestampIso,
        meta: `${logEntry.httpStatus > 0 ? `HTTP ${logEntry.httpStatus}` : 'NETWORK ERROR'} · ${logEntry.endpoint}`,
      });
    } finally {
      txSubmitLockRef.current = false;
      setBusy(false);
    }
  };

  const handleLaunchAcceptanceIframe = async () => {
    if (busy || extAmountMinor <= 0) return;
    setBusy(true);
    setExtStatus(null);
    try {
      const session = await createAcceptanceIframeCheckoutSession({
        amountMinor: extAmountMinor,
        currency: selectedCurrency,
        customerName: account.displayName,
      });
      if (!session.ok || !session.iframeUrl || !session.iframeUrl.startsWith('https://')) {
        const logEntry = recordExternalApiError({
          operation: 'ACCEPTANCE_IFRAME',
          operationLabel: 'بدء جلسة الدفع Acceptance Iframe',
          railId: 'rail_jawwalpay',
          railName: 'Jawwal Pay',
          defaultEndpoint: session.endpoint || '/api/jawwalpay/acceptance-session',
          responseFailure: {
            httpStatus: session.httpStatus,
            endpoint: session.endpoint,
            receivedMessage: session.error || 'تعذر إنشاء جلسة الدفع عبر مسار /api/acceptance/iframes',
            errorCode: session.errorCode,
            missingFields: session.missingFields,
            latencyMs: session.latencyMs,
          },
        });
        setExtStatus({
          ok: false,
          msg: logEntry.receivedMessage,
          httpStatus: logEntry.httpStatus,
          endpoint: logEntry.endpoint,
          errorCode: logEntry.errorCode,
          missingFields: logEntry.missingFields,
          latencyMs: logEntry.latencyMs,
          timestampIso: logEntry.timestampIso,
          meta: `${logEntry.httpStatus > 0 ? `HTTP ${logEntry.httpStatus}` : 'NETWORK ERROR'} · ${logEntry.endpoint} · ${session.latencyMs}ms`,
        });
        return;
      }
      setAcceptanceCheckoutUrl(session.iframeUrl);
      setAcceptanceOrderId(session.orderId || null);
      setExtStatus({
        ok: true,
        msg: 'تم إصدار رمز الدفع PaymentKey وفتح إطار الدفع الرسمي الآمن',
        meta: session.orderId ? `Order #${session.orderId} · HTTP ${session.httpStatus}` : undefined,
      });
    } catch (err) {
      const logEntry = recordExternalApiError({
        operation: 'ACCEPTANCE_IFRAME',
        operationLabel: 'بدء جلسة الدفع Acceptance Iframe',
        railId: 'rail_jawwalpay',
        railName: 'Jawwal Pay',
        defaultEndpoint: '/api/jawwalpay/acceptance-session',
        error: err,
      });
      setExtStatus({
        ok: false,
        msg: logEntry.receivedMessage,
        httpStatus: logEntry.httpStatus,
        endpoint: logEntry.endpoint,
        errorCode: logEntry.errorCode,
        missingFields: logEntry.missingFields,
        rawSnippet: logEntry.rawSnippet,
        latencyMs: logEntry.latencyMs,
        timestampIso: logEntry.timestampIso,
        meta: `${logEntry.httpStatus > 0 ? `HTTP ${logEntry.httpStatus}` : 'NETWORK ERROR'} · ${logEntry.endpoint}`,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleExecuteFx = async () => {
    if (txSubmitLockRef.current || busy || !fxQuote?.allowed) return;
    txSubmitLockRef.current = true;
    setBusy(true);
    setFxNotice(null);
    const fromSnapshot = fxFrom;
    const toSnapshot = fxTo;
    try {
      const minor = toMinorUnits(fxAmount, fromSnapshot);
      const res = await executeFxConversion({
        uid,
        customerName: account.displayName,
        fromCurrency: fromSnapshot,
        toCurrency: toSnapshot,
        amountMinor: minor,
        usdToIls: sysConfig.fxUsdToIls ?? 3.65,
        jodToIls: sysConfig.fxJodToIls ?? 5.15,
        spreadBps: sysConfig.fxSpreadBps ?? 50,
      });
      setFxNotice({
        ok: true,
        msg: `تم تحويل العملة بنجاح وإضافة ${formatMinorUnits(res.creditMinor, toSnapshot)} · مرجع ${res.referenceNumber}`,
      });
      setFxAmount('');

      await openConfirmedSuccessModal({
        txId: res.txId,
        beneficiaryAccountRaw: account.walletNumber,
        beneficiaryNameFallback: `${account.displayName} (${toSnapshot})`,
        channelLabel: `صرف عملات فوري (${fromSnapshot} ← ${toSnapshot})`,
        sourceCurrency: fromSnapshot,
      });
    } catch (err) {
      setFxNotice({ ok: false, msg: err instanceof Error ? err.message : 'فشل صرف العملة' });
    } finally {
      txSubmitLockRef.current = false;
      setBusy(false);
    }
  };

  const handleCreatePaymentRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reqTitle.trim() || !reqAmount.trim()) return;
    setBusy(true);
    setReqNotice(null);
    try {
      const amountMinor = toMinorUnits(reqAmount, reqCurrency);
      let payerUid = '';
      let payerAccountNumber = '';
      if (reqPayerQuery.trim()) {
        const found = await lookupTransferRecipient(reqPayerQuery.trim());
        if (!found) {
          throw new Error('لم يتم العثور على الدافع المستهدف بهذه البيانات');
        }
        payerUid = found.uid;
        payerAccountNumber = found.accountNumber;
      }
      const created = await createPaymentRequest({
        requesterUid: uid,
        requesterName: account.displayName,
        requesterAccountNumber: account.accountNumber,
        payerUid,
        payerAccountNumber,
        currency: reqCurrency,
        amountMinor,
        title: reqTitle,
        note: reqNote,
      });
      setReqNotice({
        ok: true,
        msg: `تم إصدار طلب الدفع برمز ${created.referenceCode} بمبلغ ${formatMinorUnits(created.amountMinor, created.currency)}`,
      });
      setReqTitle('');
      setReqAmount('');
      setReqPayerQuery('');
      setReqNote('');
    } catch (err) {
      setReqNotice({ ok: false, msg: err instanceof Error ? err.message : 'تعذر إصدار طلب الدفع' });
    } finally {
      setBusy(false);
    }
  };

  const handleLookupPaymentRequest = async () => {
    setReqNotice(null);
    setReqFound(null);
    if (!reqLookupCode.trim()) return;
    setBusy(true);
    try {
      const found = await lookupPaymentRequestByCode(reqLookupCode);
      if (!found) {
        setReqNotice({ ok: false, msg: 'لم يتم العثور على طلب دفع بهذا الرمز' });
      } else {
        setReqFound(found);
      }
    } catch (err) {
      setReqNotice({ ok: false, msg: err instanceof Error ? err.message : 'خطأ في البحث عن الفاتورة' });
    } finally {
      setBusy(false);
    }
  };

  const handleSettlePaymentRequest = async (reqDoc: PaymentRequestDoc) => {
    if (txSubmitLockRef.current || busy) return;
    txSubmitLockRef.current = true;
    setBusy(true);
    setReqNotice(null);
    try {
      const res = await settlePaymentRequest({
        request: reqDoc,
        payerUid: uid,
        payerName: account.displayName,
        payerAccountNumber: account.accountNumber,
        over3000IlsFlatFeeMinor: sysConfig.over3000IlsFlatFeeMinor,
      });
      setReqNotice({
        ok: true,
        msg: `تم سداد طلب الدفع ${reqDoc.referenceCode} بنجاح · مرجع التحويل ${res.referenceNumber}`,
      });
      setReqFound(null);

      await openConfirmedSuccessModal({
        txId: res.txId,
        beneficiaryAccountRaw: reqDoc.requesterAccountNumber,
        beneficiaryNameFallback: reqDoc.requesterName,
        channelLabel: `سداد فاتورة طلب دفع (${reqDoc.referenceCode})`,
      });
    } catch (err) {
      setReqNotice({ ok: false, msg: err instanceof Error ? err.message : 'تعذر سداد طلب الدفع' });
    } finally {
      txSubmitLockRef.current = false;
      setBusy(false);
    }
  };

  const handleSelectReuploadFile = async (
    file: File | undefined,
    slot: 'front' | 'back' | 'selfie'
  ) => {
    if (!file) return;
    setKycResubmitNotice(null);
    try {
      const compressed = await compressIdentityImage(file);
      const item = { dataUrl: compressed.dataUrl, meta: compressed.meta };
      if (slot === 'front') setReuploadFront(item);
      if (slot === 'back') setReuploadBack(item);
      if (slot === 'selfie') setReuploadSelfie(item);
    } catch (err) {
      setKycResubmitNotice({
        ok: false,
        msg: err instanceof Error ? err.message : 'تعذر قراءة أو ضغط الصورة',
      });
    }
  };

  const handleResubmitKycMedia = async () => {
    const front = reuploadFront?.dataUrl || kycMedia?.idFrontDataUrl || '';
    const back = reuploadBack?.dataUrl || kycMedia?.idBackDataUrl || '';
    const selfie = reuploadSelfie?.dataUrl || kycMedia?.selfieDataUrl || '';
    if (!front || !back || !selfie) {
      setKycResubmitNotice({ ok: false, msg: 'يرجى التأكد من توفر صور الهوية (أمامي وخلفي) والسيلفي قبل الإرسال' });
      return;
    }
    setBusy(true);
    setKycResubmitNotice(null);
    try {
      await resubmitCitizenKycMedia({
        uid,
        kycMedia: {
          idFrontDataUrl: front,
          idBackDataUrl: back,
          selfieDataUrl: selfie,
          idFrontMeta: reuploadFront?.meta || kycMedia?.idFrontMeta || 'reupload_front',
          idBackMeta: reuploadBack?.meta || kycMedia?.idBackMeta || 'reupload_back',
          selfieMeta: reuploadSelfie?.meta || kycMedia?.selfieMeta || 'reupload_selfie',
        },
      });
      const updated = await fetchCitizenKycMedia(uid);
      setKycMedia(updated);
      setReuploadFront(null);
      setReuploadBack(null);
      setReuploadSelfie(null);
      setKycResubmitNotice({ ok: true, msg: 'تم رفع الوثائق المحدثة وإعادة إرسال الملف للمراجعة (UNDER_REVIEW)' });
    } catch (err) {
      setKycResubmitNotice({ ok: false, msg: err instanceof Error ? err.message : 'فشل إعادة رفع الوثائق' });
    } finally {
      setBusy(false);
    }
  };

  const handleCreateWithdrawal = async () => {
    setWithdrawNotice(null);
    const agent = agents.find((a) => a.agentId === selectedAgentId) || agents[0];
    if (!agent) {
      setWithdrawNotice({ ok: false, msg: 'لا يوجد وكيل نقدي متاح حالياً' });
      return;
    }
    setBusy(true);
    try {
      const amountMinor = toMinorUnits(withdrawAmount, selectedCurrency);
      const res = await createFreeCashWithdrawalOrder({
        uid,
        customerName: account.displayName,
        agent,
        currency: selectedCurrency,
        amountMinor,
      });
      setWithdrawNotice({
        ok: true,
        msg: `تم حجز مبلغ ${formatMinorUnits(amountMinor, selectedCurrency)} برسوم 0.00 ₪. قدّم الرمز للوكيل لصرف النقد.`,
        code: res.pickupCode,
      });
      setWithdrawAmount('');
    } catch (err) {
      setWithdrawNotice({ ok: false, msg: err instanceof Error ? err.message : 'تعذر إنشاء طلب السحب' });
    } finally {
      setBusy(false);
    }
  };

  const handlePayMerchant = async () => {
    if (txSubmitLockRef.current || busy) return;
    setMerchantNotice(null);
    const merchant = merchants.find((m) => m.merchantId === selectedMerchantId) || merchants[0];
    if (!merchant) return;
    txSubmitLockRef.current = true;
    setBusy(true);
    try {
      const minor = toMinorUnits(merchantAmount, merchant.currency);
      const res = await payApprovedMerchant({
        uid,
        customerName: account.displayName,
        merchant,
        amountMinor: minor,
        sourcePocket: merchantPocket,
      });
      setMerchantNotice({ ok: true, msg: `تم الدفع للتاجر ${merchant.name} بنجاح · مرجع ${res.referenceNumber}` });
      setMerchantAmount('');

      await openConfirmedSuccessModal({
        txId: res.txId,
        beneficiaryAccountRaw: merchant.merchantCode,
        beneficiaryNameFallback: merchant.name,
        channelLabel: 'سداد فاتورة تاجر معتمد',
      });
    } catch (err) {
      setMerchantNotice({ ok: false, msg: err instanceof Error ? err.message : 'فشل الدفع للتاجر' });
    } finally {
      txSubmitLockRef.current = false;
      setBusy(false);
    }
  };

  const handleMonthlySmsFee = async () => {
    setSecNotice('');
    setBusy(true);
    try {
      const ref = await payMonthlySmsSubscription({
        uid,
        customerName: account.displayName,
        feeMinor: sysConfig.monthlySmsFeeIlsMinor,
      });
      await dispatchOfficialSmsAndSyncOutbox({
        msgId: `sms_sub_${Date.now()}`,
        uid,
        purpose: 'SUBSCRIPTION_RECEIPT',
        relatedTxRef: ref,
        payload: {
          feeMinor: sysConfig.monthlySmsFeeIlsMinor,
          referenceNumber: ref,
        },
      });
      setSecNotice(`تم تحصيل اشتراك SMS الشهري (${formatMinorUnits(sysConfig.monthlySmsFeeIlsMinor, 'ILS')}) بنجاح · مرجع ${ref}`);
    } catch (err) {
      setSecNotice(err instanceof Error ? err.message : 'تعذر تحصيل الاشتراك');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ticketSubject.trim() || !ticketMessage.trim()) return;
    setBusy(true);
    try {
      const ticketId = `tkt_${Date.now()}`;
      const ticketNumber = `TKT-${String(Date.now()).slice(-6)}`;
      await setDoc(doc(db, 'support_tickets', ticketId), {
        ticketId,
        ticketNumber,
        uid,
        customerName: account.displayName.slice(0, 140),
        category: ticketCategory,
        subject: ticketSubject.trim().slice(0, 160),
        message: ticketMessage.trim().slice(0, 1500),
        relatedTxRef: ticketTxRef.trim().slice(0, 50),
        status: 'OPEN',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setTicketSubject('');
      setTicketMessage('');
      setTicketTxRef('');
      setTicketNotice(`تم فتح التذكرة بنجاح رقم ${ticketNumber}`);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'support_tickets');
    } finally {
      setBusy(false);
    }
  };

  const handleUpdatePin = async () => {
    if (!/^\d{4}$/.test(newPin) || newPin !== confirmNewPin) {
      setSecNotice('يرجى إدخال رمز PIN جديد من 4 أرقام وتأكيده');
      return;
    }
    const pinHash = await sha256Hex(`${uid}:PIN:${newPin}`);
    await updateDoc(doc(db, 'users', uid), {
      pinHash,
      pinAttempts: 0,
      updatedAt: serverTimestamp(),
    });
    notifyCitizenProfileUpdatedSms({
      uid,
      displayName: account.displayName,
      accountNumber: account.accountNumber,
      updateSummary: 'PIN_UPDATE',
    }).catch(() => undefined);
    setNewPin('');
    setConfirmNewPin('');
    setSecNotice('تم تحديث رمز الدخول السريع PIN بنجاح');
  };

  const handleExecuteBillPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (txSubmitLockRef.current || busy) return;
    setBillNotice(null);
    if (!billerName.trim() || !billSubscriber.trim() || !billAmount.trim()) {
      setBillNotice({ ok: false, msg: 'يرجى تعبئة اسم المفوتر ورقم الاشتراك والمبلغ المطلوب' });
      return;
    }
    txSubmitLockRef.current = true;
    setBusy(true);
    const currencySnap = selectedCurrency;
    try {
      const amountMinor = toMinorUnits(billAmount, currencySnap);
      const res = await executeCitizenBillPayment({
        uid,
        senderName: account.displayName,
        billerName: billerName.trim(),
        billerCode: billerCode.trim() || 'BILL-CUSTOM',
        subscriberNumber: billSubscriber.trim(),
        amountMinor,
        currency: currencySnap,
        feeMinor: 0,
      });
      setBillNotice({
        ok: true,
        msg: `تم سداد فاتورة ${billerName.trim()} بنجاح (${formatMinorUnits(amountMinor, currencySnap)}) · مرجع ${res.referenceNumber}`,
      });
      createInAppNotification({
        uid,
        title: `تم سداد فاتورة ${billerName.trim()}`,
        body: `تم خصم ${formatMinorUnits(res.totalDebitMinor, currencySnap)} لرقم الاشتراك ${billSubscriber.trim()} (مرجع ${res.referenceNumber}).`,
        category: 'TRANSACTION',
        relatedRef: res.referenceNumber,
      });
      const subSnapshot = billSubscriber.trim();
      const billerSnap = billerName.trim();
      setBillSubscriber('');
      setBillAmount('');

      await openConfirmedSuccessModal({
        txId: res.txId,
        beneficiaryAccountRaw: subSnapshot,
        beneficiaryNameFallback: `${billerSnap} (${subSnapshot})`,
        channelLabel: 'سداد فاتورة رسمية – RUKN BILL PAY',
      });
    } catch (err) {
      setBillNotice({ ok: false, msg: err instanceof Error ? err.message : 'فشل سداد الفاتورة' });
    } finally {
      txSubmitLockRef.current = false;
      setBusy(false);
    }
  };

  const handleRevokeAllDevices = async () => {
    setRevokingDevices(true);
    setSecNotice('');
    try {
      const res = await revokeAllUserDevices(uid);
      const refreshed = await registerAndSyncUserSession({ uid, email }).catch(() => ({ sessions: [] }));
      setDeviceSessions(refreshed.sessions);
      setSecNotice(`تم إنهاء الجلسات على جميع الأجهزة (${res.revokedCount} جلسة) وترقية إصدار الجلسة إلى #${res.newSessionVersion}`);
    } catch (err) {
      setSecNotice(err instanceof Error ? err.message : 'تعذر تسجيل الخروج من جميع الأجهزة');
    } finally {
      setRevokingDevices(false);
    }
  };

  const maskVal = (val: string) => (hideBalances ? '••••••' : val);

  const kycBadgeMap: Record<string, { label: string; cls: string }> = {
    VERIFIED: { label: 'حساب موثق ومعتمد', cls: 'text-emerald-700 dark:text-emerald-300' },
    UNDER_REVIEW: { label: 'قيد المراجعة من الإدارة', cls: 'text-amber-700 dark:text-amber-300' },
    PENDING: { label: 'بانتظار إكمال التوثيق', cls: 'text-amber-700 dark:text-amber-300' },
    REJECTED: { label: 'مرفوض – يرجى المراجعة', cls: 'text-red-700 dark:text-red-300' },
    SUSPENDED: { label: 'الحساب موقوف مؤقتاً', cls: 'text-red-700 dark:text-red-300' },
    RESTRICTED: { label: 'الحساب مقيد', cls: 'text-red-700 dark:text-red-300' },
  };

  if (pinLocked) {
    return (
      <div className="max-w-md mx-auto my-12 bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-8 text-center shadow-sm">
        <div className="w-14 h-14 mx-auto mb-4 rounded-2xl bg-[#172C46] text-[#C6A66B] flex items-center justify-center">
          <Lock className="w-6 h-6" />
        </div>
        <h2 className="text-lg font-bold text-[#172C46] dark:text-white mb-1">محفظة الركن مقفلة</h2>
        <p className="text-xs text-[#172C46]/65 dark:text-slate-400 mb-6">
          أدخل رمز الدخول السريع PIN المكون من 4 أرقام للمتابعة
        </p>
        <input
          type="password"
          inputMode="numeric"
          maxLength={4}
          value={pinAttemptInput}
          onChange={(e) => setPinAttemptInput(e.target.value.replace(/\D/g, '').slice(0, 4))}
          className="w-48 mx-auto block px-4 py-3 rounded-xl border border-[#172C46]/20 dark:border-white/20 bg-[#F8F7F3] dark:bg-[#0B1523] text-center text-2xl tracking-[0.5em] font-mono-tabular mb-3"
          dir="ltr"
          placeholder="••••"
        />
        {pinError && <p className="text-xs text-red-600 dark:text-red-400 mb-3">{pinError}</p>}
        <button
          onClick={handleUnlockPin}
          className="w-full py-2.5 rounded-xl bg-[#172C46] text-white text-sm font-semibold hover:bg-[#1f3b5c]"
        >
          فتح المحفظة
        </button>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 md:px-6 pt-6 pb-24 lg:pb-8 space-y-6">
      {/* Offline Safety Guard */}
      {!isOnline && (
        <div className="p-4 rounded-xl bg-[#D64C55]/12 border border-[#D64C55]/35 text-[#A62B34] dark:text-[#F58B92] text-sm font-semibold flex items-center gap-3">
          <ShieldAlert className="w-5 h-5 shrink-0" />
          <span>
            أنت غير متصل بالإنترنت حالياً — تم إيقاف التحويلات والسحوبات المالية مؤقتاً لحماية رصيدك حتى عودة الاتصال.
          </span>
        </div>
      )}

      {/* Maintenance Banner */}
      {sysConfig.maintenanceMode && (
        <div className="p-4 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-800 dark:text-amber-200 text-sm flex items-center gap-3">
          <ShieldAlert className="w-5 h-5 shrink-0" />
          <span>النظام في وضع الصيانة المجدولة حالياً — بعض العمليات قد تتوقف مؤقتاً.</span>
        </div>
      )}

      {/* Citizen Wallet Sub-Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#172C46]/10 dark:border-white/10 pb-4">
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          {[
            { id: 'overview', label: lang === 'ar' ? 'الرئيسية' : 'Overview', icon: WalletIcon },
            { id: 'transfer', label: lang === 'ar' ? 'التحويل والمحافظ' : 'Transfer & Wallets', icon: Send },
            { id: 'billpay', label: lang === 'ar' ? 'دفع الفواتير' : 'Bill Pay', icon: Zap },
            { id: 'fx', label: lang === 'ar' ? 'صرف العملات FX' : 'FX Exchange', icon: ArrowLeftRight },
            { id: 'requests', label: lang === 'ar' ? 'طلبات الدفع QR' : 'Requests', icon: Receipt },
            { id: 'withdraw', label: lang === 'ar' ? 'السحب النقدي' : 'Cash Out', icon: Banknote },
            { id: 'merchants', label: lang === 'ar' ? 'التجار والمدفوعات' : 'Merchants', icon: Store },
            { id: 'statements', label: lang === 'ar' ? 'كشف الحساب' : 'Statements', icon: FileText },
            {
              id: 'notifications',
              label: lang === 'ar' ? `الإشعارات (${unreadNotificationCount})` : `Alerts (${unreadNotificationCount})`,
              icon: Bell,
            },
            { id: 'support', label: lang === 'ar' ? 'الدعم والرسائل' : 'Support', icon: HelpCircle },
            { id: 'security', label: lang === 'ar' ? 'الأمان والـ KYC' : 'Security & KYC', icon: Lock },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id as CitizenTab)}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-[#172C46] text-white'
                    : 'bg-white dark:bg-[#122238] text-[#172C46]/75 dark:text-slate-300 border border-[#172C46]/10 dark:border-white/10 hover:border-[#C6A66B]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-3 text-xs">
          <span className={`font-semibold ${kycBadgeMap[account.kycStatus]?.cls || ''}`}>
            {kycBadgeMap[account.kycStatus]?.label || account.kycStatus}
          </span>
          <span aria-hidden="true" className="text-[#172C46]/30 dark:text-white/20">·</span>
          <button
            onClick={() => setPinLocked(true)}
            className="inline-flex items-center gap-1.5 text-[#172C46]/75 dark:text-slate-300 hover:text-[#172C46] dark:hover:text-white whitespace-nowrap"
          >
            <Lock className="w-3.5 h-3.5" />
            قفل سريع
          </button>
        </div>
      </div>

      {/* OVERVIEW TAB */}
      {activeTab === 'overview' && (
        <div className="space-y-6 animate-rukn-enter">
          {/* Top Royal Navy Balance Hero Card + Currency Switcher */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-stretch">
            <div className="lg:col-span-2 rounded-2xl bg-gradient-to-br from-[#172C46] via-[#13253c] to-[#0F1E32] text-white p-6 md:p-7 border border-[#C6A66B]/30 shadow-sm flex flex-col justify-between">
              <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
                <div>
                  <div className="text-xs text-[#C6A66B] font-medium mb-1">
                    {account.displayName} · <span className="font-mono-tabular">{account.accountNumber}</span>
                  </div>
                  <div className="text-sm text-slate-300">إجمالي الرصيد المتاح ({selectedCurrency})</div>
                </div>

                <div className="flex items-center gap-2">
                  <div className="flex items-center gap-1 p-1 rounded-xl bg-white/10">
                    {(['ILS', 'USD', 'JOD'] as Currency[]).map((cur) => (
                      <button
                        key={cur}
                        onClick={() => setSelectedCurrency(cur)}
                        className={`px-3 py-1 rounded-lg text-xs font-bold font-mono-tabular transition-colors ${
                          selectedCurrency === cur ? 'bg-[#C6A66B] text-[#172C46]' : 'text-white/80 hover:text-white'
                        }`}
                      >
                        {cur}
                      </button>
                    ))}
                  </div>
                  <button
                    onClick={() => setHideBalances(!hideBalances)}
                    aria-label="إظهار أو إخفاء الرصيد"
                    className="p-2 rounded-xl bg-white/10 hover:bg-white/15 transition-colors"
                  >
                    {hideBalances ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="mb-6">
                <div className="text-3xl md:text-4xl font-bold font-mono-tabular tracking-tight text-white">
                  {maskVal(
                    formatMinorUnits(
                      (activeWallet?.personalAvailableMinor || 0) + (activeWallet?.aidAvailableMinor || 0),
                      selectedCurrency
                    )
                  )}
                </div>
                <div className="text-xs text-slate-300 mt-1 font-mono-tabular">
                  رقم المحفظة: {account.walletNumber} · حالة المحفظة: {activeWallet?.status || 'ACTIVE'}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 pt-5 border-t border-white/10 text-xs">
                <div>
                  <div className="text-slate-400 mb-0.5">إجمالي الرصيد</div>
                  <div className="font-bold font-mono-tabular text-sm text-white">
                    {maskVal(formatMinorUnits(homeStats.totalBalance, selectedCurrency))}
                  </div>
                </div>
                <div>
                  <div className="text-slate-400 mb-0.5">الرصيد المتاح</div>
                  <div className="font-bold font-mono-tabular text-sm text-emerald-300">
                    {maskVal(formatMinorUnits(homeStats.available, selectedCurrency))}
                  </div>
                </div>
                <div>
                  <div className="text-slate-400 mb-0.5">المعلق</div>
                  <div className="font-bold font-mono-tabular text-sm text-amber-300">
                    {maskVal(formatMinorUnits(homeStats.pending, selectedCurrency))}
                  </div>
                </div>
                <div>
                  <div className="text-slate-400 mb-0.5">المحجوز والمقيد</div>
                  <div className="font-bold font-mono-tabular text-sm text-[#C6A66B]">
                    {maskVal(formatMinorUnits(homeStats.reserved, selectedCurrency))}
                  </div>
                </div>
                <div>
                  <div className="text-slate-400 mb-0.5">إجمالي الإيداعات</div>
                  <div className="font-bold font-mono-tabular text-sm text-sky-300">
                    {maskVal(formatMinorUnits(homeStats.totalDepositsMinor, selectedCurrency))}
                  </div>
                </div>
                <div>
                  <div className="text-slate-400 mb-0.5">إجمالي السحوبات</div>
                  <div className="font-bold font-mono-tabular text-sm text-rose-300">
                    {maskVal(formatMinorUnits(homeStats.totalWithdrawalsMinor, selectedCurrency))}
                  </div>
                </div>
              </div>
            </div>

            {/* Receive Money & Quick QR Card */}
            <div className="rounded-2xl bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 p-6 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-sm font-bold text-[#172C46] dark:text-white">استقبال الأموال</h3>
                  <QrCode className="w-5 h-5 text-[#C6A66B]" />
                </div>
                <p className="text-xs text-[#172C46]/65 dark:text-slate-400 mb-4">
                  شارك رقم الحساب أو رمز QR لاستلام الحوالات الفورية بعد اعتماد التوثيق.
                </p>
                <div className="space-y-2.5 text-xs font-mono-tabular">
                  <div className="flex items-center justify-between p-2.5 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523]">
                    <span className="text-[#172C46]/60 dark:text-slate-400">الحساب:</span>
                    <button
                      onClick={() => handleCopyWithToast(account.accountNumber, 'رقم الحساب')}
                      className="inline-flex items-center gap-1.5 font-bold text-[#172C46] dark:text-white"
                    >
                      {account.accountNumber}
                      <Copy className="w-3.5 h-3.5 text-[#C6A66B]" />
                    </button>
                  </div>
                  <div className="flex items-center justify-between p-2.5 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523]">
                    <span className="text-[#172C46]/60 dark:text-slate-400">المحفظة:</span>
                    <button
                      onClick={() => handleCopyWithToast(account.walletNumber, 'رقم المحفظة')}
                      className="inline-flex items-center gap-1.5 font-bold text-[#172C46] dark:text-white"
                    >
                      {account.walletNumber}
                      <Copy className="w-3.5 h-3.5 text-[#C6A66B]" />
                    </button>
                  </div>
                </div>
              </div>

              <div className="mt-5 pt-4 border-t border-[#172C46]/10 dark:border-white/10 grid grid-cols-2 gap-2">
                <button
                  onClick={() => {
                    setTransferMode('INTERNAL');
                    setActiveTab('transfer');
                  }}
                  disabled={!isOnline || !isVerified || !sysConfig.globalTransfersEnabled}
                  className="py-2 px-3 rounded-xl bg-[#172C46] text-white text-xs font-semibold hover:bg-[#1f3b5c] disabled:opacity-45 whitespace-nowrap"
                >
                  إرسال الأموال
                </button>
                <button
                  onClick={() => setShowReceiveModal(true)}
                  className="py-2 px-3 rounded-xl border border-[#C6A66B] text-[#172C46] dark:text-[#C6A66B] text-xs font-semibold hover:bg-[#C6A66B]/10 whitespace-nowrap"
                >
                  عرض رمز QR
                </button>
              </div>
            </div>
          </div>

          {/* 8 Primary Ecosystem Quick Actions */}
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
            {[
              {
                label: 'إرسال الأموال',
                sub: 'تحويل فوري',
                icon: Send,
                onClick: () => {
                  setTransferMode('INTERNAL');
                  setActiveTab('transfer');
                },
                disabled: !isVerified || !sysConfig.globalTransfersEnabled,
              },
              {
                label: 'استقبال الأموال',
                sub: 'رمز QR والحساب',
                icon: ArrowDownLeft,
                onClick: () => setShowReceiveModal(true),
                disabled: false,
              },
              {
                label: 'شحن المحفظة',
                sub: 'نقاط الإيداع',
                icon: PlusCircle,
                onClick: () => setShowDepositDrawer(true),
                disabled: false,
              },
              {
                label: 'سحب الأموال',
                sub: 'نقداً 0 ₪',
                icon: Banknote,
                onClick: () => setActiveTab('withdraw'),
                disabled: !isVerified || !sysConfig.globalWithdrawalsEnabled || !withdrawalProviderConnected,
              },
              {
                label: 'دفع الفواتير',
                sub: 'كهرباء ومياه واتصال',
                icon: Zap,
                onClick: () => setActiveTab('billpay'),
                disabled: !isVerified,
              },
              {
                label: 'دفع للتجار',
                sub: 'نقاط البيع QR',
                icon: Store,
                onClick: () => setActiveTab('merchants'),
                disabled: !isVerified || !sysConfig.globalMerchantPaymentsEnabled,
              },
              {
                label: 'التحويل بين المحافظ',
                sub: 'صرف عملات / API',
                icon: ArrowLeftRight,
                onClick: () => setActiveTab('fx'),
                disabled: !isVerified,
              },
              {
                label: 'كشف الحساب',
                sub: 'PDF & CSV',
                icon: FileText,
                onClick: () => setActiveTab('statements'),
                disabled: false,
              },
            ].map((act) => {
              const Icon = act.icon;
              return (
                <button
                  key={act.label}
                  type="button"
                  onClick={act.onClick}
                  disabled={act.disabled}
                  className="p-3.5 rounded-2xl bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 hover:border-[#C6A66B] text-right flex flex-col justify-between gap-2.5 transition-all disabled:opacity-45"
                >
                  <div className="w-9 h-9 rounded-xl bg-[#172C46] text-[#C6A66B] flex items-center justify-center">
                    <Icon className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-xs font-bold text-[#172C46] dark:text-white">{act.label}</div>
                    <div className="text-[10px] text-[#172C46]/60 dark:text-slate-400">{act.sub}</div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Sovereign Digital Card & QR Matrix */}
          <RuknDigitalCard
            displayName={account.displayName}
            accountNumber={account.accountNumber}
            walletNumber={account.walletNumber}
            kycStatus={account.kycStatus}
            onCopy={handleCopyWithToast}
          />
          {copyToast && (
            <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
              {copyToast}
            </div>
          )}

          {/* Non-Verified Compliance Banner */}
          {!isVerified && (
            <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/25 text-sm text-amber-800 dark:text-amber-200 flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <ShieldAlert className="w-5 h-5 shrink-0" />
                <div>
                  <div>
                    حسابك حالياً في حالة <strong>{account.kycStatus}</strong>. لا يسمح بالتحويل أو السحب النقدي قبل اعتماد التوثيق من الإدارة.
                  </div>
                  {kycCase?.rejectionReason && (
                    <div className="text-xs mt-1 text-red-700 dark:text-red-300 font-semibold">
                      سبب الرفض: {kycCase.rejectionReason}
                    </div>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-3">
                <button
                  onClick={() => setActiveTab('security')}
                  className="px-3.5 py-1.5 rounded-xl bg-[#172C46] text-white text-xs font-bold whitespace-nowrap"
                >
                  عرض وثائق KYC / إعادة الرفع
                </button>
                <a
                  href="https://wa.me/970594344675"
                  target="_blank"
                  rel="noreferrer"
                  className="text-xs font-bold underline whitespace-nowrap"
                >
                  واتساب الدعم 0594344675
                </a>
              </div>
            </div>
          )}

          {/* Service Availability & All Currency Wallets */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {(['ILS', 'USD', 'JOD'] as Currency[]).map((cur) => {
              const w = wallets.find((x) => x.currency === cur);
              return (
                <div
                  key={cur}
                  className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-5"
                >
                  <div className="flex items-center justify-between mb-3">
                    <span className="text-xs font-bold text-[#C6A66B] font-mono-tabular">محفظة {cur}</span>
                    <span className="text-xs text-[#172C46]/55 dark:text-slate-400">
                      {w?.status || 'ACTIVE'}
                    </span>
                  </div>
                  <div className="text-xl font-bold font-mono-tabular text-[#172C46] dark:text-white mb-2">
                    {maskVal(formatMinorUnits((w?.personalAvailableMinor || 0) + (w?.aidAvailableMinor || 0), cur))}
                  </div>
                  <div className="text-xs text-[#172C46]/60 dark:text-slate-400 flex justify-between font-mono-tabular">
                    <span>شخصي: {maskVal(formatMinorUnits(w?.personalAvailableMinor || 0, cur))}</span>
                    <span>مساعدات: {maskVal(formatMinorUnits(w?.aidAvailableMinor || 0, cur))}</span>
                  </div>
                </div>
              );
            })}
          </div>

          {/* 30-DAY TRANSFER ANALYTICS ON OVERVIEW */}
          <TransferAnalytics30DayPanel
            transactions={allTransactions}
            uid={uid}
            currency={selectedCurrency}
            onCurrencyChange={(cur) => setSelectedCurrency(cur)}
            lang={lang}
          />

          {/* Aid Allocations & Recent Ledger Transactions */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6">
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-base font-bold text-[#172C46] dark:text-white">آخر الحركات المالية (Ledger)</h3>
                <button
                  onClick={() => setActiveTab('statements')}
                  className="text-xs font-semibold text-[#C6A66B] hover:underline"
                >
                  كشف الحساب الكامل
                </button>
              </div>
              {allTransactions.length === 0 ? (
                <div className="py-10 text-center text-sm text-[#172C46]/55 dark:text-slate-400">
                  لا توجد عمليات مالية مسجلة حتى الآن.
                </div>
              ) : (
                <div className="divide-y divide-[#172C46]/10 dark:divide-white/10">
                  {allTransactions.slice(0, 6).map((tx) => {
                    const isOutgoing = tx.senderUid === uid && tx.type !== 'REVERSAL';
                    const disp = mapTxStatusToDisplay(tx.status);
                    const badgeCls =
                      disp.tone === 'emerald'
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : disp.tone === 'sky'
                        ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                        : disp.tone === 'red'
                        ? 'bg-red-500/15 text-red-700 dark:text-red-300'
                        : disp.tone === 'gold'
                        ? 'bg-[#C6A66B]/20 text-[#9c7b38] dark:text-[#DFC690]'
                        : disp.tone === 'slate'
                        ? 'bg-slate-500/15 text-slate-600 dark:text-slate-300'
                        : 'bg-amber-500/15 text-amber-700 dark:text-amber-300';
                    return (
                      <div key={tx.txId} className="py-3 flex items-center justify-between gap-4">
                        <div className="flex items-center gap-3 min-w-0">
                          <div
                            className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                              isOutgoing
                                ? 'bg-red-500/10 text-red-600 dark:text-red-400'
                                : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                            }`}
                          >
                            {isOutgoing ? <ArrowUpRight className="w-4 h-4" /> : <ArrowDownLeft className="w-4 h-4" />}
                          </div>
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-[#172C46] dark:text-white truncate">
                              {isOutgoing ? `إلى: ${tx.recipientName || tx.recipientUid}` : `من: ${tx.senderName || tx.senderUid}`}
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 text-xs text-[#172C46]/55 dark:text-slate-400 font-mono-tabular mt-0.5">
                              <span>{tx.referenceNumber} · {tx.type}</span>
                              <span className={`px-2 py-0.5 rounded-md font-sans text-[10px] font-bold ${badgeCls}`}>
                                {disp.labelAr}
                              </span>
                            </div>
                          </div>
                        </div>
                        <div className="text-left shrink-0 font-mono-tabular">
                          <div
                            className={`text-sm font-bold ${
                              isOutgoing ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'
                            }`}
                          >
                            {isOutgoing ? '-' : '+'}
                            {formatMinorUnits(isOutgoing ? tx.totalDebitMinor : tx.amountMinor, tx.currency)}
                          </div>
                          {tx.feeMinor > 0 && isOutgoing && (
                            <div className="text-[11px] text-[#172C46]/55 dark:text-slate-400">
                              شامل عمولة {formatMinorUnits(tx.feeMinor, tx.currency)}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Active Aid Allocations & Service Readiness */}
            <div className="space-y-4">
              <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-5">
                <h3 className="text-sm font-bold text-[#172C46] dark:text-white mb-3">
                  مخصصات المساعدات والتمويل الخارجي
                </h3>
                {aidAllocations.length === 0 ? (
                  <p className="text-xs text-[#172C46]/60 dark:text-slate-400">
                    لا توجد مخصصات مساعدات نشطة لحسابك حالياً.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {aidAllocations.map((al) => (
                      <div
                        key={al.allocationId}
                        className="p-3 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] text-xs space-y-1"
                      >
                        <div className="font-bold text-[#172C46] dark:text-white">{al.programName}</div>
                        <div className="text-[#172C46]/65 dark:text-slate-400">
                          الممول: {al.funderName || al.fundingSourceId}
                        </div>
                        <div className="font-mono-tabular font-bold text-[#C6A66B]">
                          المبلغ: {formatMinorUnits(al.amountMinor, al.currency)} · {al.status}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-5">
                <h3 className="text-sm font-bold text-[#172C46] dark:text-white mb-3">
                  حالة الخدمات المركزية
                </h3>
                <div className="space-y-2 text-xs">
                  <div className="flex justify-between">
                    <span>التحويلات المالية</span>
                    <span className={sysConfig.globalTransfersEnabled ? 'text-emerald-600 font-semibold' : 'text-red-600 font-semibold'}>
                      {sysConfig.globalTransfersEnabled ? 'مفعلة' : 'موقوفة'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>السحب النقدي المجاني (0 ₪)</span>
                    <span className={sysConfig.globalWithdrawalsEnabled && withdrawalProviderConnected ? 'text-emerald-600 font-semibold' : 'text-amber-600 font-semibold'}>
                      {sysConfig.globalWithdrawalsEnabled && withdrawalProviderConnected ? 'متصل وجاهز' : 'غير متصل'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>مدفوعات التجار</span>
                    <span className={sysConfig.globalMerchantPaymentsEnabled ? 'text-emerald-600 font-semibold' : 'text-red-600 font-semibold'}>
                      {sysConfig.globalMerchantPaymentsEnabled ? 'مفعلة' : 'موقوفة'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>بوابة SMS</span>
                    <span className={smsProviderConnected ? 'text-emerald-600 font-semibold' : 'text-amber-600 font-semibold'}>
                      {smsProviderConnected ? 'متصلة' : 'غير متصلة'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>الربط المباشر مع محفظة بال بي (PalPay API)</span>
                    <span className={activeExtRail ? 'text-emerald-600 font-semibold font-mono-tabular' : 'text-[#172C46]/55 dark:text-slate-400 font-semibold'}>
                      {activeExtRail ? 'متصل ومفعّل' : 'بانتظار التفعيل'}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TRANSFER TAB (INTERNAL P2P + DIRECT EXTERNAL WALLET API) */}
      {activeTab === 'transfer' && (
        <div className="max-w-3xl mx-auto bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 md:p-8 space-y-6 animate-rukn-enter">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#172C46]/10 dark:border-white/10 pb-4">
            <div>
              <h2 className="text-lg font-bold text-[#172C46] dark:text-white">محرك التحويل المالي – RUKN TRANSFER ENGINE</h2>
              <p className="text-xs text-[#172C46]/65 dark:text-slate-400">
                تحويل داخلي فوري بين حسابات الركن أو تحويل مباشر عبر API حصرياً إلى محفظة بال بي (PalPay).
              </p>
            </div>
            <div className="flex items-center gap-1 p-1 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#172C46]/10 dark:border-white/10">
              <button
                type="button"
                onClick={() => setTransferMode('INTERNAL')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                  transferMode === 'INTERNAL'
                    ? 'bg-[#172C46] text-white'
                    : 'text-[#172C46]/70 dark:text-slate-300'
                }`}
              >
                داخل محفظة الركن
              </button>
              <button
                type="button"
                onClick={() => setTransferMode('EXTERNAL_API')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors whitespace-nowrap ${
                  transferMode === 'EXTERNAL_API'
                    ? 'bg-[#C6A66B] text-[#172C46]'
                    : 'text-[#172C46]/70 dark:text-slate-300'
                }`}
              >
                <Globe className="w-3.5 h-3.5" />
                بال بي / جوال بي (API)
              </button>
            </div>
          </div>

          {/* Unified Inter-Wallet Linked Ecosystem Strip */}
          <div className="rounded-xl border border-[#172C46]/10 dark:border-white/10 bg-[#F8F7F3] dark:bg-[#0B1523] p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold text-[#172C46] dark:text-white flex items-center gap-1.5">
                <WalletIcon className="w-3.5 h-3.5 text-[#C6A66B]" />
                شبكة المحافظ المرتبطة (داخلي متعدد العملات + بوابات API الشريكة)
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('fx')}
                className="text-[11px] font-bold text-[#C6A66B] hover:underline flex items-center gap-1"
              >
                <ArrowLeftRight className="w-3 h-3" />
                تحويل بين محافظ العملات (FX)
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              {(['ILS', 'USD', 'JOD'] as Currency[]).map((cur) => {
                const w = wallets.find((x) => x.currency === cur);
                const avail = (w?.personalAvailableMinor || 0) + (w?.aidAvailableMinor || 0);
                const isSel = selectedCurrency === cur && transferMode === 'INTERNAL';
                return (
                  <button
                    key={cur}
                    type="button"
                    onClick={() => {
                      setSelectedCurrency(cur);
                      setTransferMode('INTERNAL');
                    }}
                    className={`rounded-lg border p-2 text-right transition-colors ${
                      isSel
                        ? 'border-[#C6A66B] bg-white dark:bg-[#122238]'
                        : 'border-[#172C46]/10 dark:border-white/10 bg-white/60 dark:bg-[#122238]/60 hover:border-[#C6A66B]/60'
                    }`}
                  >
                    <div className="text-[10px] font-mono-tabular font-bold text-[#C6A66B]">محفظة {cur}</div>
                    <div className="text-xs font-mono-tabular font-extrabold text-[#172C46] dark:text-white mt-0.5 truncate">
                      {maskVal(formatMinorUnits(avail, cur))}
                    </div>
                  </button>
                );
              })}
              {[
                { railId: 'rail_palpay' as const, name: 'PalPay', rail: palpayRail },
                { railId: 'rail_jawwalpay' as const, name: 'Jawwal Pay', rail: jawwalRail },
              ].map((ext) => {
                const isReady = Boolean(ext.rail?.enabled);
                const isSel = transferMode === 'EXTERNAL_API' && activeExtRail?.railId === ext.railId;
                return (
                  <button
                    key={ext.railId}
                    type="button"
                    disabled={!isReady}
                    onClick={() => {
                      setSelectedExtRailId(ext.railId);
                      setTransferMode('EXTERNAL_API');
                      resetExtRecipientVerification();
                      setExtStatus(null);
                    }}
                    className={`rounded-lg border p-2 text-right transition-colors disabled:opacity-50 ${
                      isSel
                        ? 'border-[#C6A66B] bg-white dark:bg-[#122238]'
                        : 'border-[#172C46]/10 dark:border-white/10 bg-white/60 dark:bg-[#122238]/60 hover:border-[#C6A66B]/60'
                    }`}
                  >
                    <div className="text-[10px] font-mono-tabular font-bold text-[#172C46] dark:text-white flex items-center justify-between">
                      <span>{ext.name}</span>
                      <span className={`w-1.5 h-1.5 rounded-full ${isReady ? 'bg-emerald-500' : 'bg-slate-400'}`} />
                    </div>
                    <div className="text-[11px] font-semibold text-[#172C46]/65 dark:text-slate-400 mt-0.5">
                      {isReady ? 'مرتبط · API' : 'غير مفعّل'}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {!isVerified || !sysConfig.globalTransfersEnabled ? (
            <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/25 text-sm text-amber-800 dark:text-amber-200">
              {!sysConfig.globalTransfersEnabled
                ? 'تم إيقاف خدمة التحويلات المالية مؤقتاً من مركز التحكم المالي.'
                : 'لا يمكن إجراء التحويلات قبل اعتماد توثيق حسابك (VERIFIED) من فريق KYC.'}
            </div>
          ) : transferMode === 'INTERNAL' ? (
            <>
              {(transferDailyMonthlyUsage.dailyLimitMinor > 0 || transferDailyMonthlyUsage.monthlyLimitMinor > 0) && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#172C46]/10 dark:border-white/10 text-xs">
                  {transferDailyMonthlyUsage.dailyLimitMinor > 0 && (
                    <div>
                      <div className="flex justify-between mb-1">
                        <span className="text-[#172C46]/70 dark:text-slate-300">الحد اليومي للتحويلات</span>
                        <span className="font-mono-tabular font-bold">
                          {formatMinorUnits(transferDailyMonthlyUsage.dailyUsedMinor, selectedCurrency)} /{' '}
                          {formatMinorUnits(transferDailyMonthlyUsage.dailyLimitMinor, selectedCurrency)}
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-[#172C46]/10 dark:bg-white/10 overflow-hidden">
                        <div
                          className="h-full bg-[#C6A66B]"
                          style={{
                            width: `${Math.min(
                              100,
                              Math.round(
                                (transferDailyMonthlyUsage.dailyUsedMinor /
                                  Math.max(1, transferDailyMonthlyUsage.dailyLimitMinor)) *
                                  100
                              )
                            )}%`,
                          }}
                        />
                      </div>
                    </div>
                  )}
                  {transferDailyMonthlyUsage.monthlyLimitMinor > 0 && (
                    <div>
                      <div className="flex justify-between mb-1">
                        <span className="text-[#172C46]/70 dark:text-slate-300">الحد الشهري للتحويلات</span>
                        <span className="font-mono-tabular font-bold">
                          {formatMinorUnits(transferDailyMonthlyUsage.monthlyUsedMinor, selectedCurrency)} /{' '}
                          {formatMinorUnits(transferDailyMonthlyUsage.monthlyLimitMinor, selectedCurrency)}
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-[#172C46]/10 dark:bg-white/10 overflow-hidden">
                        <div
                          className="h-full bg-[#172C46] dark:bg-[#C6A66B]"
                          style={{
                            width: `${Math.min(
                              100,
                              Math.round(
                                (transferDailyMonthlyUsage.monthlyUsedMinor /
                                  Math.max(1, transferDailyMonthlyUsage.monthlyLimitMinor)) *
                                  100
                              )
                            )}%`,
                          }}
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Step 1: Lookup Recipient */}
              <div className="space-y-2">
                <label className="block text-xs font-semibold">
                  البحث عن المستفيد (رقم الجوال، رقم الحساب RKN-...، رقم المحفظة WLT-...، اسم المستخدم، أو نص رمز QR: RUKN:RKN-...)
                </label>
                <div className="flex gap-2">
                  <input
                    value={recipientQuery}
                    onChange={(e) => setRecipientQuery(e.target.value)}
                    placeholder="مثال: 059XXXXXXX أو RKN-... أو WLT-... أو RUKN:RKN-...:WLT-..."
                    className="flex-1 px-4 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm"
                  />
                  <button
                    onClick={handleLookupRecipient}
                    disabled={busy || !recipientQuery.trim()}
                    className="px-5 py-2.5 rounded-xl bg-[#172C46] text-white text-sm font-semibold hover:bg-[#1f3b5c] disabled:opacity-50 whitespace-nowrap"
                  >
                    فحص المستفيد
                  </button>
                </div>
              </div>

              {recipientResult && (
                <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/25 flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                    <div>
                      <div className="text-sm font-bold text-[#172C46] dark:text-white">{recipientResult.displayName}</div>
                      <div className="text-xs text-[#172C46]/65 dark:text-slate-300 font-mono-tabular">
                        {recipientResult.accountNumber} · {recipientResult.walletNumber} · @{recipientResult.username}
                      </div>
                    </div>
                  </div>
                  <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">مستفيد موثق</span>
                </div>
              )}

              {/* Step 2: Source Pocket & Amount */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold mb-1.5">مصدر الرصيد</label>
                  <select
                    value={transferPocket}
                    onChange={(e) => setTransferPocket(e.target.value as 'PERSONAL' | 'AID')}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm"
                  >
                    <option value="PERSONAL">
                      الرصيد الشخصي ({formatMinorUnits(activeWallet?.personalAvailableMinor || 0, selectedCurrency)})
                    </option>
                    <option value="AID" disabled={!sysConfig.globalAidTransfersEnabled}>
                      رصيد المساعدات الحرة ({formatMinorUnits(activeWallet?.aidAvailableMinor || 0, selectedCurrency)})
                    </option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1.5">العملة</label>
                  <select
                    value={selectedCurrency}
                    onChange={(e) => setSelectedCurrency(e.target.value as Currency)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm font-mono-tabular"
                  >
                    <option value="ILS">ILS (₪ شيكل)</option>
                    <option value="USD">USD ($ دولار)</option>
                    <option value="JOD">JOD (د.أ دينار)</option>
                  </select>
                </div>
              </div>

              {transferPocket === 'AID' && (
                <div>
                  <label className="block text-xs font-semibold mb-1.5">برنامج المساعدة المصدر</label>
                  <select
                    value={selectedAidProgramId || aidPrograms[0]?.programId || ''}
                    onChange={(e) => setSelectedAidProgramId(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm"
                  >
                    {aidPrograms.map((p) => (
                      <option key={p.programId} value={p.programId}>
                        {p.name} ({p.allowTransfer ? 'حرة قابلة للتحويل -> تصنف PERSONAL' : 'مقيدة – ممنوعة التحويل'})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold mb-1.5">المبلغ الصافي الذي سيصل للمستفيد</label>
                  <input
                    value={transferAmount}
                    onChange={(e) => setTransferAmount(e.target.value)}
                    placeholder="مثال: 200"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm font-mono-tabular"
                    dir="ltr"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1.5">ملاحظة التحويل (اختياري)</label>
                  <input
                    value={transferNote}
                    onChange={(e) => setTransferNote(e.target.value)}
                    placeholder="غرض التحويل..."
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm"
                  />
                </div>
              </div>

              {/* Fee Quote Preview */}
              {transferQuote && (
                <div className="p-4 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#172C46]/10 dark:border-white/10 text-sm space-y-2">
                  {!transferQuote.allowed ? (
                    <div className="text-red-600 dark:text-red-400 font-semibold">{transferQuote.reason}</div>
                  ) : (
                    <>
                      <div className="flex justify-between">
                        <span>المبلغ المستلم للمستفيد:</span>
                        <strong className="font-mono-tabular">
                          {formatMinorUnits(transferQuote.recipientCreditMinor, selectedCurrency)}
                        </strong>
                      </div>
                      <div className="flex justify-between text-[#172C46]/70 dark:text-slate-300">
                        <span>عمولة الركن (EXTRA):</span>
                        <span className="font-mono-tabular">{formatMinorUnits(transferQuote.feeMinor, selectedCurrency)}</span>
                      </div>
                      <div className="flex justify-between pt-2 border-t border-[#172C46]/10 dark:border-white/10 text-base font-bold text-[#172C46] dark:text-[#C6A66B]">
                        <span>إجمالي الخصم من رصيدك:</span>
                        <span className="font-mono-tabular">
                          {formatMinorUnits(transferQuote.totalDebitMinor, selectedCurrency)}
                        </span>
                      </div>
                    </>
                  )}
                </div>
              )}

              {transferStatus && (
                <div
                  className={`p-4 rounded-xl text-sm ${
                    transferStatus.ok
                      ? 'bg-emerald-500/10 border border-emerald-500/25 text-emerald-800 dark:text-emerald-200'
                      : 'bg-red-500/10 border border-red-500/25 text-red-700 dark:text-red-300'
                  }`}
                >
                  <div>{transferStatus.msg}</div>
                  {transferStatus.ref && (
                    <div className="font-mono-tabular text-xs mt-1 font-bold">رقم المرجع: {transferStatus.ref}</div>
                  )}
                </div>
              )}

              <button
                onClick={handleExecuteTransfer}
                disabled={busy || !recipientResult || !transferQuote?.allowed}
                className="w-full py-3 rounded-xl bg-[#C6A66B] text-[#172C46] text-sm font-bold hover:bg-[#b59457] disabled:opacity-45"
              >
                {busy ? 'جاري ترحيل القيد المالي...' : 'تأكيد وتنفيذ التحويل الآن'}
              </button>
            </>
          ) : (
            <div className="space-y-5">
              {!activeExtRail ? (
                <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/25 text-xs leading-relaxed text-amber-800 dark:text-amber-200">
                  بوابات الربط البرمجي (API) مع المحافظ الشريكة (بال بي / جوال بي) غير مفعلة حالياً. يمكن للمدير العام ربط وتفعيل المحفظة المعتمدة عبر HTTPS API من لوحة التكاملات لتظهر الخدمة هنا فوراً.
                </div>
              ) : (
                <>
                  {enabledExternalRails.length > 1 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {enabledExternalRails.map((r) => {
                        const isSel = r.railId === activeExtRail.railId;
                        return (
                          <button
                            key={r.railId}
                            type="button"
                            onClick={() => {
                              setSelectedExtRailId(r.railId as 'rail_palpay' | 'rail_jawwalpay');
                              resetExtRecipientVerification();
                              setExtStatus(null);
                            }}
                            className={`p-3.5 rounded-xl border text-right transition-colors flex items-center justify-between gap-3 ${
                              isSel
                                ? 'border-[#C6A66B] bg-[#C6A66B]/10 dark:bg-[#C6A66B]/15'
                                : 'border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523]'
                            }`}
                          >
                            <div>
                              <div className="text-sm font-bold text-[#172C46] dark:text-white">{r.walletName}</div>
                              <div className="text-[11px] font-mono-tabular text-[#172C46]/60 dark:text-slate-400">
                                {r.walletCode} ·{' '}
                                {r.authMode === 'PALPAY_V1'
                                  ? 'Mahfazati v1.0 API'
                                  : r.authMode === 'JAWWALPAY_MPAY'
                                  ? 'MPAY Gateway API'
                                  : r.authMode}
                              </div>
                            </div>
                            <span className="text-xs font-mono-tabular font-bold text-[#C6A66B]">
                              {formatMinorUnits(r.feeMinor, selectedCurrency)}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="p-3.5 rounded-xl border border-[#C6A66B]/35 bg-[#F8F7F3] dark:bg-[#0B1523] flex items-center justify-between gap-3">
                      <div>
                        <div className="text-[11px] text-[#172C46]/60 dark:text-slate-400">الوجهة الشريكة عبر API</div>
                        <div className="text-sm font-bold text-[#172C46] dark:text-white">
                          {activeExtRail.walletName} ({activeExtRail.walletCode})
                        </div>
                        <div className="text-[10px] font-mono-tabular text-[#172C46]/60 dark:text-slate-400 mt-0.5" dir="ltr">
                          {activeExtRail.authMode === 'PALPAY_V1'
                            ? 'Mahfazati v1.0 API'
                            : activeExtRail.authMode === 'JAWWALPAY_MPAY'
                            ? 'MPAY Gateway (VERIFY_MOBILE + ConfirmPayment)'
                            : activeExtRail.authMode}
                        </div>
                      </div>
                      <span className="text-xs font-mono-tabular font-bold text-[#C6A66B]">
                        رسوم {formatMinorUnits(activeExtRail.feeMinor, selectedCurrency)}
                      </span>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1.5">العملة</label>
                      <select
                        value={selectedCurrency}
                        onChange={(e) => setSelectedCurrency(e.target.value as Currency)}
                        className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm font-mono-tabular"
                      >
                        {activeExtRail.supportedCurrencies.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {activeExtRail.railId === 'rail_palpay' ? (
                    <div className="rounded-2xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] p-4 space-y-3.5">
                      <div className="border-b border-[#172C46]/10 dark:border-white/10 pb-2.5">
                        <h3 className="text-sm font-extrabold text-[#172C46] dark:text-white flex items-center gap-2">
                          <UserCheck className="w-4 h-4 text-[#C6A66B]" />
                          بيانات المستفيد
                        </h3>
                        <p className="text-[11px] text-[#172C46]/65 dark:text-slate-400 mt-0.5">
                          أدخل رقم هاتف المستفيد للتحقق من حسابه في PalPay وعرض اسم صاحب المحفظة قبل متابعة التحويل.
                        </p>
                      </div>

                      {palpaySavedBeneficiaries.length > 0 && (
                        <div className="space-y-1.5">
                          <div className="text-[11px] font-semibold text-[#172C46]/70 dark:text-slate-300">
                            جهات PalPay الموثقة أخيراً (اضغط للتعبئة وإعادة التحقق الفوري):
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {palpaySavedBeneficiaries.slice(0, 5).map((ben) => (
                              <button
                                key={ben.beneficiaryId}
                                type="button"
                                onClick={() => {
                                  setExtRecipientId(ben.identifier);
                                  setExtDestCode(ben.destinationCode || '');
                                  resetExtRecipientVerification();
                                  setExtStatus(null);
                                }}
                                className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#122238] border border-[#172C46]/15 dark:border-white/15 hover:border-[#C6A66B] text-[11px] font-semibold text-[#172C46] dark:text-white transition-colors"
                              >
                                {ben.verifiedName || 'مستفيد PalPay'}{' '}
                                <span className="font-mono-tabular text-[#C6A66B]" dir="ltr">
                                  ({ben.identifier})
                                </span>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                        <div className="sm:col-span-8">
                          <label className="block text-xs font-semibold mb-1">رقم هاتف المستفيد في PalPay</label>
                          <input
                            value={extRecipientId}
                            onChange={(e) => {
                              setExtRecipientId(e.target.value);
                              resetExtRecipientVerification();
                              setExtStatus(null);
                            }}
                            placeholder="059XXXXXXX"
                            className="w-full px-4 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-white dark:bg-[#122238] text-sm font-mono-tabular"
                            dir="ltr"
                          />
                        </div>
                        <div className="sm:col-span-4">
                          <label className="block text-xs font-semibold mb-1">رمز جهة التحويل (اختياري)</label>
                          <input
                            value={extDestCode}
                            onChange={(e) => {
                              setExtDestCode(e.target.value);
                              resetExtRecipientVerification();
                              setExtStatus(null);
                            }}
                            placeholder="DESTINATION_CODE"
                            className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-white dark:bg-[#122238] text-xs font-mono-tabular"
                            dir="ltr"
                          />
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={handleVerifyExternalRecipient}
                        disabled={extVerifying || busy || extRecipientId.trim().length < 3}
                        className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#172C46] text-white text-xs font-extrabold hover:bg-[#1f3b5c] disabled:opacity-50"
                      >
                        {extVerifying ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin text-[#C6A66B]" />
                            جاري التحقق من الحساب لدى PalPay...
                          </>
                        ) : (
                          <>
                            <UserCheck className="w-4 h-4 text-[#C6A66B]" />
                            التحقق من الحساب
                          </>
                        )}
                      </button>

                      {extRecipientVerified && (
                        <div className="rounded-2xl bg-white dark:bg-[#122238] border-2 border-emerald-500/45 p-4 space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#172C46]/10 dark:border-white/10 pb-2">
                            <div className="flex items-center gap-2 text-xs font-extrabold text-emerald-700 dark:text-emerald-300">
                              <CheckCircle2 className="w-4 h-4 shrink-0" />
                              <span>حالة الحساب: تم التحقق</span>
                            </div>
                            <span className="font-mono-tabular text-[11px] text-emerald-700 dark:text-emerald-300">
                              HTTP {extRecipientVerified.httpStatus} · {extRecipientVerified.latencyMs}ms
                            </span>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                            <div className="rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] p-3">
                              <div className="text-[11px] text-[#172C46]/60 dark:text-slate-400">اسم المستفيد</div>
                              {extRecipientVerified.nameAvailable ? (
                                <div className="text-sm font-extrabold text-[#172C46] dark:text-white mt-0.5">
                                  {extRecipientVerified.label}
                                </div>
                              ) : (
                                <div className="text-xs font-bold text-amber-700 dark:text-amber-300 mt-0.5">
                                  اسم المستفيد غير متاح في استجابة الخادم
                                </div>
                              )}
                            </div>
                            <div className="rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] p-3">
                              <div className="text-[11px] text-[#172C46]/60 dark:text-slate-400">رقم الهاتف</div>
                              <div className="text-sm font-mono-tabular font-bold text-[#172C46] dark:text-white mt-0.5" dir="ltr">
                                {extRecipientId.trim()}
                              </div>
                            </div>
                            {(extRecipientVerified.destinationLabel || extRecipientVerified.destinationCode) && (
                              <div className="sm:col-span-2 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] p-2.5 flex items-center justify-between text-[11px]">
                                <span className="text-[#172C46]/65 dark:text-slate-400">جهة التحويل</span>
                                <span className="font-bold text-[#172C46] dark:text-white">
                                  {extRecipientVerified.destinationLabel || extRecipientVerified.destinationCode}
                                </span>
                              </div>
                            )}
                          </div>

                          {!extBeneficiaryConfirmed ? (
                            <button
                              type="button"
                              onClick={() => setExtBeneficiaryConfirmed(true)}
                              className="w-full py-2.5 rounded-xl bg-[#C6A66B] text-[#172C46] text-xs font-extrabold hover:bg-[#d5b97f] inline-flex items-center justify-center gap-2"
                            >
                              <CheckCircle2 className="w-4 h-4" />
                              تأكيد المستفيد ومتابعة التحويل
                            </button>
                          ) : (
                            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-emerald-500/10 border border-emerald-500/25 px-3 py-2 text-xs">
                              <span className="font-bold text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
                                <CheckCircle2 className="w-4 h-4" />
                                تم تأكيد المستفيد — يمكنك الآن إدخال المبلغ وإرسال الحوالة
                              </span>
                              <button
                                type="button"
                                onClick={resetExtRecipientVerification}
                                className="text-[11px] font-bold text-[#172C46] dark:text-[#C6A66B] underline"
                              >
                                تعديل المستفيد
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  ) : (
                    <>
                      <div className="space-y-2">
                        <label className="block text-xs font-semibold">
                          رقم جوال أو معرف المستلم في {activeExtRail.walletName}
                        </label>
                        <div className="flex gap-2">
                          <input
                            value={extRecipientId}
                            onChange={(e) => {
                              setExtRecipientId(e.target.value);
                              resetExtRecipientVerification();
                            }}
                            placeholder={`مثال: 059XXXXXXX أو معرف حساب ${activeExtRail.walletCode}`}
                            className="flex-1 px-4 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm font-mono-tabular"
                            dir="ltr"
                          />
                          <button
                            type="button"
                            onClick={handleVerifyExternalRecipient}
                            disabled={busy || extRecipientId.trim().length < 3}
                            className="px-4 py-2.5 rounded-xl bg-[#172C46] text-white text-xs font-bold hover:bg-[#1f3b5c] disabled:opacity-50 whitespace-nowrap"
                          >
                            {activeExtRail.authMode === 'JAWWALPAY_MPAY'
                              ? 'فحص الجوال MPAY (VERIFY_MOBILE)'
                              : `فحص في ${activeExtRail.walletCode} (API)`}
                          </button>
                        </div>
                      </div>

                      {extRecipientVerified && (
                        <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 flex items-center justify-between gap-3 text-xs">
                          <div className="flex items-center gap-2 font-bold text-emerald-700 dark:text-emerald-300">
                            <CheckCircle2 className="w-4 h-4 shrink-0" />
                            <span>
                              {extRecipientVerified.nameAvailable
                                ? extRecipientVerified.label
                                : 'تم التحقق — اسم المستفيد غير متاح في استجابة الخادم'}
                            </span>
                          </div>
                          <span className="font-mono-tabular text-emerald-700 dark:text-emerald-300">
                            HTTP {extRecipientVerified.httpStatus} · {extRecipientVerified.latencyMs}ms
                          </span>
                        </div>
                      )}
                    </>
                  )}

                  {activeExtRail.railId === 'rail_palpay' && !extBeneficiaryConfirmed && (
                    <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 p-3 text-xs text-amber-800 dark:text-amber-200 flex items-center gap-2">
                      <Lock className="w-4 h-4 shrink-0 text-amber-500" />
                      <span>
                        إدخال مبلغ التحويل وتنفيذ الحوالة مقفلان حتى التحقق من الحساب والضغط على «تأكيد المستفيد ومتابعة التحويل».
                      </span>
                    </div>
                  )}

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold mb-1.5">المبلغ الصافي المرسل ({selectedCurrency})</label>
                      <input
                        value={extAmount}
                        disabled={activeExtRail.railId === 'rail_palpay' && !extBeneficiaryConfirmed}
                        onChange={(e) => setExtAmount(e.target.value)}
                        placeholder="مثال: 100"
                        className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm font-mono-tabular disabled:opacity-50"
                        dir="ltr"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1.5">بيان التحويل (اختياري)</label>
                      <input
                        value={extNote}
                        disabled={activeExtRail.railId === 'rail_palpay' && !extBeneficiaryConfirmed}
                        onChange={(e) => setExtNote(e.target.value)}
                        placeholder={`ملاحظة لعملية ${activeExtRail.walletCode}...`}
                        className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm disabled:opacity-50"
                      />
                    </div>
                  </div>

                  {extAmountMinor > 0 && (
                    <div className="p-4 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#172C46]/10 dark:border-white/10 text-xs space-y-1.5 font-mono-tabular">
                      <div className="flex justify-between">
                        <span className="font-sans">صافي الحوالة الصادرة إلى {activeExtRail.walletName}:</span>
                        <strong>{formatMinorUnits(extAmountMinor, selectedCurrency)}</strong>
                      </div>
                      <div className="flex justify-between text-[#172C46]/70 dark:text-slate-300">
                        <span className="font-sans">عمولة ربط {activeExtRail.walletCode} (API):</span>
                        <span>{formatMinorUnits(activeExtRail.feeMinor, selectedCurrency)}</span>
                      </div>
                      <div className="flex justify-between pt-2 border-t border-[#172C46]/10 dark:border-white/10 text-sm font-bold text-[#172C46] dark:text-[#C6A66B]">
                        <span className="font-sans">الإجمالي (يُرد تلقائياً إذا رفض الخادم الشريك):</span>
                        <span>{formatMinorUnits(extAmountMinor + activeExtRail.feeMinor, selectedCurrency)}</span>
                      </div>
                    </div>
                  )}

                  {extStatus && (
                    <div
                      className={`p-4 rounded-xl text-xs space-y-2 ${
                        extStatus.ok
                          ? 'bg-emerald-500/10 border border-emerald-500/25 text-emerald-800 dark:text-emerald-200'
                          : 'bg-red-500/10 border border-red-500/25 text-red-700 dark:text-red-300'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="font-bold text-sm">{extStatus.msg}</div>
                        {!extStatus.ok && (extStatus.httpStatus !== undefined || extStatus.errorCode) && (
                          <div className="flex flex-wrap items-center gap-1.5 font-mono-tabular text-[11px]" dir="ltr">
                            <span className="px-2 py-0.5 rounded bg-red-600/15 border border-red-500/30 font-bold">
                              {extStatus.httpStatus && extStatus.httpStatus > 0 ? `HTTP ${extStatus.httpStatus}` : 'NETWORK / 0'}
                            </span>
                            {extStatus.errorCode && (
                              <span className="px-2 py-0.5 rounded bg-red-600/10 border border-red-500/20">
                                {extStatus.errorCode}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                      {extStatus.ref && (
                        <div className="font-mono-tabular">
                          مرجع الركن: {extStatus.ref} {extStatus.externalTxId ? `· مرجع API: ${extStatus.externalTxId}` : ''}
                        </div>
                      )}
                      {extStatus.meta && <div className="font-mono-tabular opacity-85" dir="ltr">{extStatus.meta}</div>}
                      {!extStatus.ok && extStatus.missingFields && extStatus.missingFields.length > 0 && (
                        <div className="p-2.5 rounded-lg bg-white/70 dark:bg-[#0B1523]/70 border border-red-500/20 space-y-1">
                          <div className="font-bold">إعدادات مطلوبة على الخادم لإتمام الاتصال:</div>
                          <ul className="list-disc list-inside space-y-0.5 font-mono-tabular" dir="ltr">
                            {extStatus.missingFields.map((mf) => (
                              <li key={mf}>{mf}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                      {!extStatus.ok && extStatus.rawSnippet && (
                        <div className="p-2.5 rounded-lg bg-white/70 dark:bg-[#0B1523]/70 border border-red-500/20 space-y-1">
                          <div className="font-bold">مقتطف الاستجابة الخام المستلمة من الخادم:</div>
                          <div className="font-mono-tabular text-[11px] break-all opacity-90" dir="ltr">
                            {extStatus.rawSnippet}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {extErrorLogs.length > 0 && (
                    <div className="rounded-xl border border-red-500/25 bg-red-500/5 p-3 space-y-2 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => setShowExtErrorLogs((prev) => !prev)}
                          className="font-bold text-red-700 dark:text-red-300 hover:underline flex items-center gap-1.5"
                        >
                          <span>
                            {showExtErrorLogs ? 'إخفاء' : 'عرض'} سجل أخطاء استدعاءات API الخارجية ({extErrorLogs.length})
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setExtErrorLogs([]);
                            setShowExtErrorLogs(false);
                          }}
                          className="text-[11px] font-semibold text-[#172C46]/70 dark:text-slate-300 hover:underline"
                        >
                          مسح السجل
                        </button>
                      </div>
                      {showExtErrorLogs && (
                        <div className="space-y-2 max-h-64 overflow-y-auto pt-1">
                          {extErrorLogs.map((logItem) => (
                            <div
                              key={logItem.id}
                              className="p-2.5 rounded-lg bg-white dark:bg-[#122238] border border-red-500/20 space-y-1"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-bold text-[#172C46] dark:text-white">
                                  {logItem.operationLabel}
                                </span>
                                <span className="font-mono-tabular text-[11px] text-red-600 dark:text-red-400 font-bold" dir="ltr">
                                  {logItem.httpStatus > 0 ? `HTTP ${logItem.httpStatus}` : 'NETWORK / 0'} ·{' '}
                                  {new Date(logItem.timestampIso).toLocaleTimeString('ar-EG')}
                                </span>
                              </div>
                              <div className="font-mono-tabular text-[11px] text-[#172C46]/70 dark:text-slate-300" dir="ltr">
                                {logItem.endpoint}
                                {logItem.errorCode ? ` · ${logItem.errorCode}` : ''}
                                {logItem.latencyMs !== undefined ? ` · ${logItem.latencyMs}ms` : ''}
                              </div>
                              <div className="text-red-700 dark:text-red-300">{logItem.receivedMessage}</div>
                              {logItem.rawSnippet && (
                                <div className="font-mono-tabular text-[10px] text-[#172C46]/75 dark:text-slate-400 break-all" dir="ltr">
                                  Raw: {logItem.rawSnippet}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="flex flex-col sm:flex-row gap-2.5">
                    <button
                      type="button"
                      onClick={handleExecuteExternalApiTransfer}
                      disabled={
                        busy ||
                        extRecipientId.trim().length < 3 ||
                        extAmountMinor <= 0 ||
                        (activeExtRail.railId === 'rail_palpay' && !extBeneficiaryConfirmed)
                      }
                      className="flex-1 py-3 rounded-xl bg-[#172C46] text-white text-sm font-bold hover:bg-[#1f3b5c] disabled:opacity-45"
                    >
                      {busy
                        ? `جاري الاتصال المباشر بخادم ${activeExtRail.walletCode} عبر API...`
                        : `إرسال مباشر إلى ${activeExtRail.walletName} (API)`}
                    </button>
                    {activeExtRail.railId === 'rail_jawwalpay' && acceptanceReady && (
                      <button
                        type="button"
                        onClick={handleLaunchAcceptanceIframe}
                        disabled={busy || extAmountMinor <= 0}
                        className="px-4 py-3 rounded-xl border border-[#C6A66B] bg-[#C6A66B]/15 text-[#172C46] dark:text-[#C6A66B] text-xs font-bold hover:bg-[#C6A66B]/25 disabled:opacity-45 whitespace-nowrap"
                      >
                        الدفع عبر إطار Acceptance Iframe
                      </button>
                    )}
                  </div>

                  {acceptanceCheckoutUrl && acceptanceCheckoutUrl.startsWith('https://') && (
                    <div className="p-4 rounded-2xl border border-[#C6A66B]/50 bg-[#F8F7F3] dark:bg-[#0B1523] space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <div className="text-xs font-bold text-[#172C46] dark:text-white">
                            بوابة الدفع الرسمية الآمنة (/api/acceptance/iframes)
                          </div>
                          {acceptanceOrderId && (
                            <div className="text-[11px] font-mono-tabular text-[#172C46]/65 dark:text-slate-400">
                              Order #{acceptanceOrderId}
                            </div>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setAcceptanceCheckoutUrl(null);
                            setAcceptanceOrderId(null);
                          }}
                          className="px-3 py-1.5 rounded-lg border border-[#172C46]/20 dark:border-white/20 text-xs font-bold"
                        >
                          إغلاق الإطار
                        </button>
                      </div>
                      <iframe
                        src={acceptanceCheckoutUrl}
                        title="Acceptance Checkout Iframe"
                        sandbox="allow-scripts allow-forms allow-same-origin allow-popups"
                        referrerPolicy="no-referrer"
                        className="w-full h-[540px] rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-white"
                      />
                    </div>
                  )}
                </>
              )}

              {externalTransfers.length > 0 && (
                <div className="pt-4 border-t border-[#172C46]/10 dark:border-white/10 space-y-2.5">
                  <div className="text-xs font-bold text-[#172C46] dark:text-white">سجل حوالاتك المباشرة إلى المحافظ الشريكة (API)</div>
                  <div className="space-y-2">
                    {externalTransfers.slice(0, 6).map((et) => (
                      <div
                        key={et.transferId}
                        className="p-3 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#172C46]/10 dark:border-white/10 flex flex-wrap items-center justify-between gap-2 text-xs"
                      >
                        <div>
                          <div className="font-bold">
                            {et.walletName} ← <span className="font-mono-tabular">{et.recipientIdentifier}</span>
                          </div>
                          <div className="text-[11px] font-mono-tabular text-[#172C46]/60 dark:text-slate-400">
                            {et.referenceNumber} {et.externalTxId ? `· API: ${et.externalTxId}` : ''} {et.httpStatus ? `· HTTP ${et.httpStatus}` : ''}
                          </div>
                        </div>
                        <div className="text-left font-mono-tabular">
                          <div className="font-bold">{formatMinorUnits(et.amountMinor, et.currency)}</div>
                          <div className={`text-[11px] font-bold ${et.status === 'SETTLED' ? 'text-emerald-600' : et.status === 'FAILED' ? 'text-red-600' : 'text-amber-600'}`}>
                            {et.status === 'FAILED' ? 'FAILED (تم رد الرصيد)' : et.status}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* MULTI-CURRENCY FX CONVERTER TAB */}
      {activeTab === 'fx' && (
        <div className="max-w-3xl mx-auto bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 md:p-8 space-y-5 animate-rukn-enter">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#172C46]/10 dark:border-white/10 pb-4">
            <div>
              <h2 className="text-lg font-bold text-[#172C46] dark:text-white">محول العملات الفوري – RUKN FX ENGINE</h2>
              <p className="text-xs text-[#172C46]/65 dark:text-slate-400">
                صرف فوري بين محافظك الشخصية (ILS ↔ USD ↔ JOD) بقيد مزدوج وسعر صرف معتمد مركزياً.
              </p>
            </div>
            <div className="flex items-center gap-3">
              <div className="text-xs font-mono-tabular text-[#C6A66B] font-bold">
                USD={sysConfig.fxUsdToIls ?? 3.65} · JOD={sysConfig.fxJodToIls ?? 5.15}
              </div>
              {enabledExternalRails.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setTransferMode('EXTERNAL_API');
                    setActiveTab('transfer');
                  }}
                  className="px-3 py-1.5 rounded-lg border border-[#C6A66B]/50 text-[11px] font-bold text-[#172C46] dark:text-[#DFC690] hover:bg-[#C6A66B]/15"
                >
                  تحويل لمحفظة خارجية (API)
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            {(['ILS', 'USD', 'JOD'] as Currency[]).map((c) => {
              const bal = wallets.find((w) => w.currency === c)?.personalAvailableMinor || 0;
              return (
                <div
                  key={c}
                  className="rounded-xl border border-[#172C46]/10 dark:border-white/10 bg-[#F8F7F3] dark:bg-[#0B1523] p-3"
                >
                  <div className="text-[11px] font-mono-tabular font-bold text-[#C6A66B]">محفظة {c} الشخصية</div>
                  <div className="text-sm font-mono-tabular font-extrabold text-[#172C46] dark:text-white mt-0.5">
                    {maskVal(formatMinorUnits(bal, c))}
                  </div>
                </div>
              );
            })}
          </div>

          {!isVerified || sysConfig.globalFxEnabled === false ? (
            <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/25 text-sm text-amber-800 dark:text-amber-200">
              {sysConfig.globalFxEnabled === false
                ? 'تم إيقاف خدمة صرف العملات مؤقتاً من الإدارة.'
                : 'خدمة صرف العملات متاحة للحسابات الموثقة (VERIFIED) فقط.'}
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-semibold mb-1.5">من عملة</label>
                  <select
                    value={fxFrom}
                    onChange={(e) => setFxFrom(e.target.value as Currency)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm font-mono-tabular"
                  >
                    {(['ILS', 'USD', 'JOD'] as Currency[]).map((c) => {
                      const bal = wallets.find((w) => w.currency === c)?.personalAvailableMinor || 0;
                      return (
                        <option key={c} value={c}>
                          {c} ({formatMinorUnits(bal, c)})
                        </option>
                      );
                    })}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1.5">إلى عملة</label>
                  <select
                    value={fxTo}
                    onChange={(e) => setFxTo(e.target.value as Currency)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm font-mono-tabular"
                  >
                    {(['ILS', 'USD', 'JOD'] as Currency[]).map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1.5">المبلغ المراد تحويله ({fxFrom})</label>
                  <input
                    value={fxAmount}
                    onChange={(e) => setFxAmount(e.target.value)}
                    placeholder="100"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm font-mono-tabular"
                    dir="ltr"
                  />
                </div>
              </div>

              {fxQuote && (
                <div className="p-4 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#172C46]/10 dark:border-white/10 text-sm space-y-1.5">
                  {!fxQuote.allowed ? (
                    <div className="text-red-600 font-semibold">{fxQuote.reason}</div>
                  ) : (
                    <>
                      <div className="flex justify-between font-mono-tabular">
                        <span className="font-sans">السعر المطبق:</span>
                        <span>{fxQuote.rateSnapshot}</span>
                      </div>
                      <div className="flex justify-between font-mono-tabular text-[#172C46]/70 dark:text-slate-300">
                        <span className="font-sans">هامش الخدمة:</span>
                        <span>{formatMinorUnits(fxQuote.spreadRevenueIlsMinor, 'ILS')}</span>
                      </div>
                      <div className="flex justify-between pt-2 border-t border-[#172C46]/10 dark:border-white/10 font-bold text-[#172C46] dark:text-[#C6A66B] font-mono-tabular">
                        <span className="font-sans">الصافي المُضاف لمحفظتك ({fxTo}):</span>
                        <span>{formatMinorUnits(fxQuote.targetCreditMinor, fxTo)}</span>
                      </div>
                    </>
                  )}
                </div>
              )}

              {fxNotice && (
                <div className={`p-3.5 rounded-xl text-xs font-semibold ${fxNotice.ok ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'bg-red-500/10 text-red-600'}`}>
                  {fxNotice.msg}
                </div>
              )}

              <button
                type="button"
                onClick={handleExecuteFx}
                disabled={busy || !fxQuote?.allowed}
                className="w-full py-3 rounded-xl bg-[#172C46] text-white text-sm font-bold hover:bg-[#1f3b5c] disabled:opacity-45"
              >
                {busy ? 'جاري تنفيذ عملية الصرف...' : 'اعتماد تحويل العملة الآن'}
              </button>
            </>
          )}
        </div>
      )}

      {/* ELECTRONIC PAYMENT REQUESTS & QR INVOICES TAB */}
      {activeTab === 'requests' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 animate-rukn-enter">
          <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-4">
            <h2 className="text-base font-bold text-[#172C46] dark:text-white flex items-center gap-2">
              <Receipt className="w-5 h-5 text-[#C6A66B]" />
              إصدار طلب دفع إلكتروني (فاتورة QR)
            </h2>
            <form onSubmit={handleCreatePaymentRequest} className="space-y-3">
              <input
                value={reqTitle}
                onChange={(e) => setReqTitle(e.target.value)}
                placeholder="عنوان الطلب أو الفاتورة *"
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm"
              />
              <div className="grid grid-cols-2 gap-3">
                <select
                  value={reqCurrency}
                  onChange={(e) => setReqCurrency(e.target.value as Currency)}
                  className="px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm font-mono-tabular"
                >
                  <option value="ILS">ILS (₪)</option>
                  <option value="USD">USD ($)</option>
                  <option value="JOD">JOD (د.أ)</option>
                </select>
                <input
                  value={reqAmount}
                  onChange={(e) => setReqAmount(e.target.value)}
                  placeholder="المبلغ المطلوب *"
                  className="px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm font-mono-tabular"
                  dir="ltr"
                />
              </div>
              <input
                value={reqPayerQuery}
                onChange={(e) => setReqPayerQuery(e.target.value)}
                placeholder="توجيه لحساب محدد (اختياري: جوال / RKN-... / username)"
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm"
              />
              <input
                value={reqNote}
                onChange={(e) => setReqNote(e.target.value)}
                placeholder="تفاصيل إضافية (اختياري)"
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm"
              />
              <button
                type="submit"
                disabled={busy || !reqTitle.trim() || !reqAmount.trim() || !isVerified}
                className="w-full py-2.5 rounded-xl bg-[#C6A66B] text-[#172C46] text-sm font-bold disabled:opacity-45"
              >
                إصدار فاتورة ورمز QR
              </button>
            </form>

            {issuedRequests.find((r) => r.status === 'PENDING') && (
              <div className="pt-4 border-t border-[#172C46]/10 dark:border-white/10 flex flex-col items-center gap-2 text-center">
                {(() => {
                  const latest = issuedRequests.find((r) => r.status === 'PENDING')!;
                  return (
                    <>
                      <QrMatrixSvg value={latest.referenceCode} size={132} />
                      <div className="text-xs font-bold">{latest.title} · {formatMinorUnits(latest.amountMinor, latest.currency)}</div>
                      <button
                        type="button"
                        onClick={() => handleCopyWithToast(latest.referenceCode, 'رمز الفاتورة')}
                        className="inline-flex items-center gap-1.5 text-xs font-mono-tabular font-bold text-[#C6A66B]"
                      >
                        {latest.referenceCode}
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                    </>
                  );
                })()}
              </div>
            )}
          </div>

          <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-4">
            <h3 className="text-base font-bold text-[#172C46] dark:text-white">البحث برمز الفاتورة وسداد الطلبات</h3>
            <div className="flex gap-2">
              <input
                value={reqLookupCode}
                onChange={(e) => setReqLookupCode(e.target.value)}
                placeholder="أدخل رمز الطلب REQ-..."
                className="flex-1 px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm font-mono-tabular"
                dir="ltr"
              />
              <button
                type="button"
                onClick={handleLookupPaymentRequest}
                disabled={busy || !reqLookupCode.trim()}
                className="px-4 py-2.5 rounded-xl bg-[#172C46] text-white text-xs font-bold"
              >
                جلب الطلب
              </button>
            </div>

            {reqNotice && (
              <div className={`p-3.5 rounded-xl text-xs font-semibold ${reqNotice.ok ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'bg-red-500/10 text-red-600'}`}>
                {reqNotice.msg}
              </div>
            )}

            {reqFound && (
              <div className="p-4 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#C6A66B]/40 space-y-2 text-xs">
                <div className="flex justify-between font-bold text-sm">
                  <span>{reqFound.title}</span>
                  <span className="font-mono-tabular">{formatMinorUnits(reqFound.amountMinor, reqFound.currency)}</span>
                </div>
                <div className="text-[#172C46]/65 dark:text-slate-400">
                  المُصدِر: {reqFound.requesterName} ({reqFound.requesterAccountNumber}) · الحالة: {reqFound.status}
                </div>
                {reqFound.status === 'PENDING' && reqFound.requesterUid !== uid && (
                  <div className="flex gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => handleSettlePaymentRequest(reqFound)}
                      disabled={busy || !isVerified}
                      className="flex-1 py-2 rounded-xl bg-[#172C46] text-white font-bold"
                    >
                      سداد الفاتورة الآن
                    </button>
                    <button
                      type="button"
                      onClick={() => declineOrCancelPaymentRequest({ request: reqFound, action: 'DECLINED' })}
                      className="px-4 py-2 rounded-xl border border-red-500/30 text-red-600 font-bold"
                    >
                      رفض
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="space-y-2.5 max-h-[340px] overflow-y-auto pt-2 border-t border-[#172C46]/10 dark:border-white/10">
              {allPaymentRequests.length === 0 ? (
                <p className="text-xs text-[#172C46]/60 dark:text-slate-400">لا توجد فواتير أو طلبات دفع مسجلة.</p>
              ) : (
                allPaymentRequests.map((r) => (
                  <div key={r.reqId} className="p-3.5 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] text-xs flex items-center justify-between gap-3">
                    <div>
                      <div className="font-bold">{r.title}</div>
                      <div className="font-mono-tabular text-[#172C46]/60 dark:text-slate-400">
                        {r.referenceCode} · {formatMinorUnits(r.amountMinor, r.currency)} · {r.status}
                      </div>
                    </div>
                    {r.status === 'PENDING' && r.requesterUid === uid && (
                      <button
                        type="button"
                        onClick={() => declineOrCancelPaymentRequest({ request: r, action: 'CANCELLED' })}
                        className="px-3 py-1.5 rounded-lg border border-red-500/30 text-red-600 font-semibold"
                      >
                        إلغاء
                      </button>
                    )}
                    {r.status === 'PENDING' && r.requesterUid !== uid && (
                      <button
                        type="button"
                        onClick={() => handleSettlePaymentRequest(r)}
                        disabled={busy || !isVerified}
                        className="px-3 py-1.5 rounded-lg bg-[#172C46] text-white font-semibold"
                      >
                        دفع
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* CASH WITHDRAWAL TAB */}
      {activeTab === 'withdraw' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 animate-rukn-enter">
          <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-[#172C46]/10 dark:border-white/10 pb-3">
              <h2 className="text-lg font-bold text-[#172C46] dark:text-white">السحب النقدي المجاني (0.00 ₪)</h2>
              <span className="text-xs font-bold text-emerald-600">سياسة FREE</span>
            </div>

            {!isVerified || !sysConfig.globalWithdrawalsEnabled || !withdrawalProviderConnected ? (
              <div className="p-4 rounded-xl bg-amber-500/10 text-amber-800 dark:text-amber-200 text-sm">
                خدمة السحب النقدي تتطلب توثيق الحساب وتفعيل مزود شبكة الوكلاء.
              </div>
            ) : (
              <>
                <div>
                  <label className="block text-xs font-semibold mb-1.5">اختر الوكيل النقدي المعتمد</label>
                  <select
                    value={selectedAgentId || agents[0]?.agentId || ''}
                    onChange={(e) => setSelectedAgentId(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm"
                  >
                    {agents.map((ag) => (
                      <option key={ag.agentId} value={ag.agentId}>
                        {ag.name} ({ag.city}) — سيولة: {formatMinorUnits(ag.liquidityIlsMinor, 'ILS')}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold mb-1.5">مبلغ السحب ({selectedCurrency})</label>
                  <input
                    value={withdrawAmount}
                    onChange={(e) => setWithdrawAmount(e.target.value)}
                    placeholder="مثال: 300"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm font-mono-tabular"
                    dir="ltr"
                  />
                </div>

                <div className="p-3 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] text-xs flex justify-between font-mono-tabular">
                  <span>رسوم السحب على المواطن:</span>
                  <strong className="text-emerald-600">0.00 {selectedCurrency}</strong>
                </div>

                {withdrawNotice && (
                  <div
                    className={`p-4 rounded-xl text-sm ${
                      withdrawNotice.ok
                        ? 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
                        : 'bg-red-500/10 text-red-700 dark:text-red-300'
                    }`}
                  >
                    <div>{withdrawNotice.msg}</div>
                    {withdrawNotice.code && (
                      <div className="mt-2 p-2.5 rounded-lg bg-white dark:bg-[#0B1523] text-center font-mono-tabular text-lg font-bold tracking-widest">
                        {withdrawNotice.code}
                      </div>
                    )}
                  </div>
                )}

                <button
                  onClick={handleCreateWithdrawal}
                  disabled={busy || !withdrawAmount.trim()}
                  className="w-full py-2.5 rounded-xl bg-[#172C46] text-white text-sm font-semibold hover:bg-[#1f3b5c] disabled:opacity-45"
                >
                  إنشاء رمز سحب نقدي مؤقت
                </button>
              </>
            )}
          </div>

          <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6">
            <h3 className="text-base font-bold text-[#172C46] dark:text-white mb-4">طلبات السحب النقدي الخاصة بك</h3>
            {withdrawals.length === 0 ? (
              <p className="text-sm text-[#172C46]/60 dark:text-slate-400">لا توجد طلبات سحب مسجلة.</p>
            ) : (
              <div className="space-y-3">
                {withdrawals.map((wd) => (
                  <div
                    key={wd.withdrawalId}
                    className="p-4 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#172C46]/10 dark:border-white/10 flex items-center justify-between gap-4"
                  >
                    <div>
                      <div className="text-sm font-bold text-[#172C46] dark:text-white">{wd.agentName}</div>
                      <div className="text-xs font-mono-tabular text-[#172C46]/70 dark:text-slate-400">
                        {formatMinorUnits(wd.amountMinor, wd.currency)} · الرمز: {wd.qrCodeDisplay || '***'} · {wd.status}
                      </div>
                    </div>
                    {['CREATED', 'PENDING', 'RESERVED'].includes(wd.status) && (
                      <button
                        onClick={() => cancelCashWithdrawalOrder(wd)}
                        className="px-3 py-1.5 rounded-lg border border-red-500/30 text-red-600 dark:text-red-400 text-xs font-semibold hover:bg-red-500/10"
                      >
                        إلغاء وإرجاع الرصيد
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* MERCHANTS TAB */}
      {activeTab === 'merchants' && (
        <div className="max-w-3xl mx-auto bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-5 animate-rukn-enter">
          <h2 className="text-lg font-bold text-[#172C46] dark:text-white">الدفع لدى التجار المعتمدين</h2>
          {!isVerified || !sysConfig.globalMerchantPaymentsEnabled ? (
            <div className="p-4 rounded-xl bg-amber-500/10 text-sm text-amber-800 dark:text-amber-200">
              الدفع للتجار متاح فقط للحسابات الموثقة وعند تفعيل الخدمة مركزياً.
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold mb-1.5">التاجر المعتمد</label>
                  <select
                    value={selectedMerchantId || merchants[0]?.merchantId || ''}
                    onChange={(e) => setSelectedMerchantId(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm"
                  >
                    {merchants.map((m) => (
                      <option key={m.merchantId} value={m.merchantId}>
                        {m.name} ({m.category} · {m.city})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1.5">مصدر الدفع</label>
                  <select
                    value={merchantPocket}
                    onChange={(e) => setMerchantPocket(e.target.value as 'PERSONAL' | 'AID')}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm"
                  >
                    <option value="PERSONAL">الرصيد الشخصي</option>
                    <option value="AID">رصيد المساعدات المخصصة للشراء</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1.5">قيمة الفاتورة (ILS)</label>
                <input
                  value={merchantAmount}
                  onChange={(e) => setMerchantAmount(e.target.value)}
                  placeholder="مثال: 75.50"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm font-mono-tabular"
                  dir="ltr"
                />
              </div>
              {merchantNotice && (
                <div
                  className={`p-3.5 rounded-xl text-sm ${
                    merchantNotice.ok ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'bg-red-500/10 text-red-600'
                  }`}
                >
                  {merchantNotice.msg}
                </div>
              )}
              <button
                onClick={handlePayMerchant}
                disabled={busy || !merchantAmount.trim()}
                className="w-full py-2.5 rounded-xl bg-[#C6A66B] text-[#172C46] text-sm font-bold hover:bg-[#b59457] disabled:opacity-45"
              >
                سداد فاتورة التاجر
              </button>
            </>
          )}
        </div>
      )}

      {/* STATEMENTS TAB */}
      {activeTab === 'statements' && (
        <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-5 animate-rukn-enter">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-lg font-bold text-[#172C46] dark:text-white">كشف الحساب التفصيلي – RUKN ACCOUNT STATEMENTS</h2>
              <p className="text-xs text-[#172C46]/60 dark:text-slate-400">مستخرج مباشرة من دفتر الأستاذ المحاسبي المركزي</p>
            </div>
            <div className="flex items-center gap-2 no-print">
              <button
                onClick={() => exportTransactionsCsv(filteredStatements, `rukn_${account.accountNumber}`)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#172C46] text-white text-xs font-semibold hover:bg-[#1f3b5c]"
              >
                <Download className="w-3.5 h-3.5" />
                تصدير Excel / CSV
              </button>
              <button
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#C6A66B] text-[#172C46] dark:text-[#C6A66B] text-xs font-semibold"
              >
                <Printer className="w-3.5 h-3.5" />
                طباعة PDF
              </button>
            </div>
          </div>

          {/* 30-DAY TRANSFER ANALYTICS CHART (RECHARTS COMPOSED CHART) */}
          <div className="no-print">
            <TransferAnalytics30DayPanel
              transactions={allTransactions}
              uid={uid}
              currency={activeChartCurrency}
              onCurrencyChange={(cur) => {
                setChartCurrency(cur);
                if (stmtCurrency !== 'ALL') setStmtCurrency(cur);
              }}
              lang={lang}
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 no-print">
            <select
              value={stmtCurrency}
              onChange={(e) => setStmtCurrency(e.target.value as 'ALL' | Currency)}
              className="px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs"
            >
              <option value="ALL">جميع العملات</option>
              <option value="ILS">ILS</option>
              <option value="USD">USD</option>
              <option value="JOD">JOD</option>
            </select>
            <select
              value={stmtType}
              onChange={(e) => setStmtType(e.target.value)}
              className="px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs"
            >
              <option value="ALL">جميع أنواع العمليات</option>
              <option value="P2P_TRANSFER">تحويل شخصي</option>
              <option value="EXTERNAL_API_TRANSFER">تحويل إلى بال بي (PalPay API)</option>
              <option value="FX_EXCHANGE">تحويل عملات FX</option>
              <option value="AID_TRANSFER">تحويل مساعدات</option>
              <option value="CASH_WITHDRAWAL">سحب نقدي</option>
              <option value="MERCHANT_PAYMENT">دفع لتاجر</option>
              <option value="BILL_PAYMENT">دفع فاتورة رسمية</option>
              <option value="DEPOSIT">إيداع</option>
              <option value="CORPORATE_DISBURSEMENT">صرف مؤسسي</option>
              <option value="SUBSCRIPTION_FEE">اشتراك SMS</option>
            </select>
            <input
              type="date"
              value={stmtFrom}
              onChange={(e) => setStmtFrom(e.target.value)}
              className="px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs"
            />
            <input
              type="date"
              value={stmtTo}
              onChange={(e) => setStmtTo(e.target.value)}
              className="px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs"
            />
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right border-collapse">
              <thead>
                <tr className="border-b border-[#172C46]/15 dark:border-white/15 text-[#172C46]/65 dark:text-slate-400">
                  <th className="py-2.5 px-3">رقم المرجع</th>
                  <th className="py-2.5 px-3">التاريخ</th>
                  <th className="py-2.5 px-3">النوع</th>
                  <th className="py-2.5 px-3">الطرف المقابل</th>
                  <th className="py-2.5 px-3">المبلغ</th>
                  <th className="py-2.5 px-3">العمولة</th>
                  <th className="py-2.5 px-3">المصدر</th>
                  <th className="py-2.5 px-3">الحالة</th>
                  <th className="py-2.5 px-3 no-print">الإيصال الرسمي</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#172C46]/10 dark:divide-white/10 font-mono-tabular">
                {filteredStatements.map((tx) => {
                  const isOut = tx.senderUid === uid && tx.type !== 'REVERSAL';
                  const eligibleForReceipt =
                    ['P2P_TRANSFER', 'AID_TRANSFER', 'EXTERNAL_API_TRANSFER', 'MERCHANT_PAYMENT', 'BILL_PAYMENT', 'FX_EXCHANGE'].includes(tx.type) &&
                    ['POSTED', 'SETTLED'].includes(tx.status);
                  const savedMatch = savedReceipts.find((r) => r.txId === tx.txId);
                  const disp = mapTxStatusToDisplay(tx.status);
                  return (
                    <tr key={tx.txId} className="hover:bg-[#F8F7F3] dark:hover:bg-white/5">
                      <td className="py-2.5 px-3 font-semibold">{tx.referenceNumber}</td>
                      <td className="py-2.5 px-3">
                        {tx.createdAt?.toDate ? tx.createdAt.toDate().toLocaleString('en-GB') : '-'}
                      </td>
                      <td className="py-2.5 px-3">{tx.type}</td>
                      <td className="py-2.5 px-3 font-sans">
                        {isOut ? tx.recipientName || tx.recipientUid : tx.senderName || tx.senderUid}
                      </td>
                      <td className={`py-2.5 px-3 font-bold ${isOut ? 'text-red-600' : 'text-emerald-600'}`}>
                        {isOut ? '-' : '+'}
                        {formatMinorUnits(tx.amountMinor, tx.currency)}
                      </td>
                      <td className="py-2.5 px-3">{formatMinorUnits(tx.feeMinor, tx.currency)}</td>
                      <td className="py-2.5 px-3">{tx.lineageClassification}</td>
                      <td className="py-2.5 px-3 font-sans">
                        <span
                          className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                            disp.tone === 'emerald'
                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : disp.tone === 'sky'
                              ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                              : disp.tone === 'red'
                              ? 'bg-red-500/15 text-red-700 dark:text-red-300'
                              : disp.tone === 'gold'
                              ? 'bg-[#C6A66B]/20 text-[#9c7b38] dark:text-[#DFC690]'
                              : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                          }`}
                        >
                          {disp.labelAr}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 no-print font-sans">
                        {eligibleForReceipt ? (
                          <button
                            type="button"
                            onClick={() => {
                              if (savedMatch) {
                                setSuccessReceiptModal(savedReceiptDocToConfirmedReceipt(savedMatch));
                              } else {
                                openConfirmedSuccessModal({
                                  txId: tx.txId,
                                  beneficiaryAccountRaw: isOut ? tx.recipientUid : tx.senderUid,
                                  beneficiaryNameFallback: isOut ? tx.recipientName || tx.recipientUid : tx.senderName || tx.senderUid,
                                });
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#C6A66B]/45 text-[#172C46] dark:text-[#DFC690] hover:bg-[#C6A66B]/15 text-[11px] font-bold"
                          >
                            <Receipt className="w-3 h-3" />
                            <span>{savedMatch ? 'محفوظ' : 'إيصال'}</span>
                          </button>
                        ) : (
                          <span className="text-[#172C46]/35 dark:text-slate-600">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {filteredStatements.length === 0 && (
              <div className="py-8 text-center text-sm text-[#172C46]/55 dark:text-slate-400">
                لا توجد قيود مطابقة لمعايير التصفية.
              </div>
            )}
          </div>

          {/* Saved Official Transaction Receipts Archive */}
          <div className="pt-5 border-t border-[#172C46]/10 dark:border-white/10 space-y-3 no-print">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <BookmarkCheck className="w-4 h-4 text-[#C6A66B]" />
                <h3 className="text-sm font-bold text-[#172C46] dark:text-white">
                  الإيصالات المالية المحفوظة ({savedReceipts.length})
                </h3>
              </div>
              <span className="text-[11px] text-[#172C46]/60 dark:text-slate-400">
                نسخ رسمية موثقة محفوظة في حسابك لسهولة الرجوع والطباعة
              </span>
            </div>

            {savedReceipts.length === 0 ? (
              <div className="p-4 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] text-xs text-[#172C46]/65 dark:text-slate-400">
                لم تقم بحفظ أي إيصال بعد. يمكنك الضغط على «حفظ الإيصال» مباشرة بعد نجاح أي حوالة مالية.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {savedReceipts.map((sr) => (
                  <div
                    key={sr.receiptId}
                    className="p-4 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#C6A66B]/30 flex flex-col justify-between gap-3"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="text-sm font-bold text-[#172C46] dark:text-white">{sr.beneficiaryName}</div>
                        <div className="text-[11px] text-[#172C46]/65 dark:text-slate-400 mt-0.5">
                          {sr.channelLabel} · <span className="font-mono-tabular" dir="ltr">{sr.maskedBeneficiaryAccount}</span>
                        </div>
                      </div>
                      <div className="text-left font-mono-tabular">
                        <div className="text-sm font-extrabold text-[#172C46] dark:text-[#DFC690]" dir="ltr">
                          {formatMinorUnits(sr.amountMinor, sr.currency)}
                        </div>
                        <div className="text-[11px] text-emerald-700 dark:text-emerald-400 font-semibold">
                          {sr.statusLabel}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#172C46]/10 dark:border-white/10 text-[11px]">
                      <span className="font-mono-tabular text-[#172C46]/65 dark:text-slate-400" dir="ltr">
                        {sr.referenceNumber} · {formatReceiptTimestampAr(sr.executedAtIso)}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setSuccessReceiptModal(savedReceiptDocToConfirmedReceipt(sr))}
                          className="px-2.5 py-1 rounded-lg bg-[#172C46] text-white font-semibold hover:bg-[#1f3b5c]"
                        >
                          فتح الإيصال
                        </button>
                        <button
                          type="button"
                          onClick={() => downloadOfficialReceiptPdf(savedReceiptDocToConfirmedReceipt(sr))}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#C6A66B]/55 text-[#172C46] dark:text-[#DFC690] font-semibold hover:bg-[#C6A66B]/15"
                        >
                          <Download className="w-3 h-3" />
                          <span>PDF</span>
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUPPORT & SMS OUTBOX TAB */}
      {activeTab === 'support' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 animate-rukn-enter">
          <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-[#172C46] dark:text-white">مركز الدعم الفني والتذاكر</h2>
              <a
                href="https://wa.me/970594344675"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-400 hover:underline"
              >
                <MessageCircle className="w-4 h-4" />
                واتساب رسمي: 0594344675
              </a>
            </div>
            <form onSubmit={handleCreateTicket} className="space-y-3">
              <select
                value={ticketCategory}
                onChange={(e) => setTicketCategory(e.target.value as typeof ticketCategory)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm"
              >
                <option value="INQUIRY">استفسار عام</option>
                <option value="COMPLAINT">تقديم شكوى</option>
                <option value="TRANSACTION_DISPUTE">الإبلاغ عن عملية مالية</option>
                <option value="GENERAL">طلب مساعدة</option>
              </select>
              <input
                value={ticketSubject}
                onChange={(e) => setTicketSubject(e.target.value)}
                placeholder="عنوان التذكرة *"
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm"
              />
              <input
                value={ticketTxRef}
                onChange={(e) => setTicketTxRef(e.target.value)}
                placeholder="رقم مرجع العملية (اختياري)"
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm font-mono-tabular"
              />
              <textarea
                rows={3}
                value={ticketMessage}
                onChange={(e) => setTicketMessage(e.target.value)}
                placeholder="اشرح تفاصيل الطلب أو المشكلة..."
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm"
              />
              {ticketNotice && <p className="text-xs text-emerald-600 font-semibold">{ticketNotice}</p>}
              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 rounded-xl bg-[#172C46] text-white text-sm font-semibold hover:bg-[#1f3b5c]"
              >
                إرسال تذكرة الدعم
              </button>
            </form>

            <div className="pt-4 border-t border-[#172C46]/10 dark:border-white/10 space-y-2">
              <h4 className="text-xs font-bold text-[#172C46]/70 dark:text-slate-300">تذاكرك السابقة ({tickets.length})</h4>
              {tickets.map((t) => (
                <div key={t.ticketId} className="p-3 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] text-xs space-y-1">
                  <div className="flex justify-between font-bold">
                    <span>{t.subject}</span>
                    <span className="font-mono-tabular text-[#C6A66B]">{t.ticketNumber} · {t.status}</span>
                  </div>
                  {t.adminReply && (
                    <div className="text-emerald-700 dark:text-emerald-300 pt-1">رد الإدارة: {t.adminReply}</div>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-4">
            <div className="flex items-center gap-2">
              <Bell className="w-4 h-4 text-[#C6A66B]" />
              <h2 className="text-base font-bold text-[#172C46] dark:text-white">سجل رسائل SMS والإشعارات</h2>
            </div>
            {smsOutbox.length === 0 ? (
              <p className="text-sm text-[#172C46]/60 dark:text-slate-400">لا توجد رسائل مسجلة بعد.</p>
            ) : (
              <div className="space-y-2.5 max-h-[460px] overflow-y-auto">
                {smsOutbox.map((m) => (
                  <div key={m.msgId} className="p-3.5 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] text-xs space-y-1.5">
                    <div className="flex flex-wrap justify-between gap-2 font-mono-tabular text-[#172C46]/60 dark:text-slate-400">
                      <span>
                        {m.purpose} · {m.maskedRecipient}
                        {m.senderName ? ` · ${m.senderName}` : ''}
                      </span>
                      <span
                        className={
                          m.status === 'SENT'
                            ? 'text-emerald-600 font-bold'
                            : m.status === 'FAILED'
                            ? 'text-red-600 font-bold'
                            : ''
                        }
                      >
                        {m.status}
                        {m.deliveryStatus ? ` (${m.deliveryStatus})` : ''}
                      </span>
                    </div>
                    <p className="text-[#172C46] dark:text-slate-200 leading-relaxed">{m.messagePreview}</p>
                    {m.errorMessage && (
                      <p className="text-red-600 dark:text-red-400 text-[11px]">{m.errorMessage}</p>
                    )}
                    {m.providerMessageId && (
                      <div className="flex items-center justify-between pt-1 border-t border-[#172C46]/10 dark:border-white/10">
                        <span className="font-mono-tabular text-[11px] text-[#172C46]/55 dark:text-slate-400">
                          TweetSMS ID: #{m.providerMessageId}
                        </span>
                        <button
                          onClick={async () => {
                            try {
                              await refreshSmsDeliveryStatus(m.msgId, m.providerMessageId!);
                            } catch {
                              // silent refresh failure
                            }
                          }}
                          className="text-[11px] font-semibold text-[#C6A66B] hover:underline"
                        >
                          تحديث حالة التسليم
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SECURITY & SUBSCRIPTIONS TAB */}
      {activeTab === 'security' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 animate-rukn-enter">
          <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-4">
            <h2 className="text-base font-bold text-[#172C46] dark:text-white">إدارة رمز الدخول السريع PIN والجلسة</h2>
            <p className="text-xs text-[#172C46]/65 dark:text-slate-400">
              يتم تخزين رمز PIN كقيمة مشتقة SHA-256 غير قابلة للاسترجاع، ويقفل مؤقتاً بعد 5 محاولات خاطئة.
            </p>
            <div className="grid grid-cols-2 gap-3">
              <input
                type="password"
                maxLength={4}
                value={newPin}
                onChange={(e) => setNewPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                placeholder="PIN جديد (4 أرقام)"
                className="px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm font-mono-tabular"
                dir="ltr"
              />
              <input
                type="password"
                maxLength={4}
                value={confirmNewPin}
                onChange={(e) => setConfirmNewPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                placeholder="تأكيد PIN"
                className="px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm font-mono-tabular"
                dir="ltr"
              />
            </div>
            <button
              onClick={handleUpdatePin}
              className="px-5 py-2.5 rounded-xl bg-[#172C46] text-white text-xs font-semibold hover:bg-[#1f3b5c]"
            >
              تحديث رمز PIN
            </button>

            <div className="pt-4 border-t border-[#172C46]/10 dark:border-white/10 text-xs space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-semibold">
                  <Smartphone className="w-4 h-4 text-[#C6A66B]" />
                  الأجهزة والجلسات الموثقة ({deviceSessions.length})
                </div>
                <button
                  type="button"
                  onClick={handleRevokeAllDevices}
                  disabled={revokingDevices}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600 text-white text-[11px] font-bold hover:bg-red-700 disabled:opacity-50"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  {revokingDevices ? 'جاري الإنهاء...' : 'تسجيل الخروج من جميع الأجهزة'}
                </button>
              </div>
              <p className="text-[#172C46]/60 dark:text-slate-400">
                الهوية الحالية: <span className="font-mono-tabular">{email}</span> · إصدار الجلسة: v{account.activeSessionVersion || 1}
              </p>
              {deviceSessions.length > 0 && (
                <div className="space-y-2 max-h-48 overflow-y-auto">
                  {deviceSessions.map((s) => (
                    <div
                      key={s.sessionId}
                      className="p-2.5 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] flex items-center justify-between gap-2"
                    >
                      <div>
                        <div className="font-bold text-[#172C46] dark:text-white">{s.deviceLabel}</div>
                        <div className="text-[11px] text-[#172C46]/60 dark:text-slate-400 font-mono-tabular">
                          {s.browserFamily} · {s.osFamily} · {s.ipMasked}
                        </div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                          s.status === 'ACTIVE'
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : 'bg-red-500/15 text-red-700 dark:text-red-300'
                        }`}
                      >
                        {s.status === 'ACTIVE' ? 'نشطة' : 'منتهية'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-4">
            <h2 className="text-base font-bold text-[#172C46] dark:text-white">الاشتراك الشهري لخدمة رسائل SMS (5.00 ₪)</h2>
            <p className="text-xs text-[#172C46]/65 dark:text-slate-400 leading-relaxed">
              تطبق سياسة ANY من أي رصيد متاح يسمح مصدره بذلك، ولا يخصم أكثر من مرة في الشهر نفسه ولا يسمح برصيد سالب.
            </p>
            <div className="space-y-2.5 text-xs">
              <label className="flex items-center gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={account.smsSubscriptionConsent}
                  onChange={async (e) => {
                    const checked = e.target.checked;
                    await updateDoc(doc(db, 'users', uid), {
                      smsSubscriptionConsent: checked,
                      updatedAt: serverTimestamp(),
                    });
                    notifyCitizenProfileUpdatedSms({
                      uid,
                      displayName: account.displayName,
                      accountNumber: account.accountNumber,
                      updateSummary: checked ? 'SMS_SUB_ON' : 'SMS_SUB_OFF',
                    }).catch(() => undefined);
                  }}
                />
                <span>موافقة صريحة على اشتراك SMS الشهري (5.00 ₪)</span>
              </label>
              <label className="flex items-center gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={account.balanceInSmsConsent}
                  onChange={async (e) => {
                    const checked = e.target.checked;
                    await updateDoc(doc(db, 'users', uid), {
                      balanceInSmsConsent: checked,
                      updatedAt: serverTimestamp(),
                    });
                    notifyCitizenProfileUpdatedSms({
                      uid,
                      displayName: account.displayName,
                      accountNumber: account.accountNumber,
                      updateSummary: checked ? 'SMS_BAL_ON' : 'SMS_BAL_OFF',
                    }).catch(() => undefined);
                  }}
                />
                <span>إظهار الرصيد المتبقي داخل رسائل تأكيد التحويلات</span>
              </label>
            </div>
            {secNotice && (
              <div className="p-3 rounded-xl bg-[#C6A66B]/15 text-xs font-semibold text-[#172C46] dark:text-white">
                {secNotice}
              </div>
            )}
            <button
              onClick={handleMonthlySmsFee}
              disabled={busy || !account.smsSubscriptionConsent}
              className="px-5 py-2.5 rounded-xl bg-[#C6A66B] text-[#172C46] text-xs font-bold hover:bg-[#b59457] disabled:opacity-45"
            >
              سداد اشتراك الشهر الحالي ({formatMinorUnits(sysConfig.monthlySmsFeeIlsMinor, 'ILS')})
            </button>
          </div>

          <div className="md:col-span-2 bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-[#172C46] dark:text-white flex items-center gap-2">
                  <ShieldCheck className="w-5 h-5 text-[#C6A66B]" />
                  ملف وثائق التوثيق (KYC) وإعادة الرفع
                </h2>
                <p className="text-xs text-[#172C46]/65 dark:text-slate-400">
                  حالة التوثيق: <strong>{account.kycStatus}</strong>
                  {kycCase?.requestedCorrection ? ` · طلب التصحيح: ${kycCase.requestedCorrection}` : ''}
                </p>
              </div>
              {kycCase?.rejectionReason && (
                <div className="text-xs font-bold text-red-600 dark:text-red-400">
                  السبب: {kycCase.rejectionReason}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              {[
                { key: 'front' as const, label: 'الوجه الأمامي للهوية', src: reuploadFront?.dataUrl || kycMedia?.idFrontDataUrl },
                { key: 'back' as const, label: 'الوجه الخلفي للهوية', src: reuploadBack?.dataUrl || kycMedia?.idBackDataUrl },
                { key: 'selfie' as const, label: 'صورة السيلفي مع الهوية', src: reuploadSelfie?.dataUrl || kycMedia?.selfieDataUrl },
              ].map((docSlot) => (
                <div key={docSlot.key} className="p-3 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#172C46]/10 dark:border-white/10 space-y-2">
                  <div className="text-xs font-bold">{docSlot.label}</div>
                  {docSlot.src && isSafeDataImageUrl(docSlot.src) ? (
                    <img
                      src={docSlot.src}
                      alt={docSlot.label}
                      className="w-full h-32 object-cover rounded-lg border border-[#172C46]/10 dark:border-white/10"
                    />
                  ) : (
                    <div className="h-32 rounded-lg border border-dashed border-[#172C46]/20 dark:border-white/20 flex items-center justify-center text-[11px] text-[#172C46]/50 dark:text-slate-400">
                      لا توجد صورة مرفوعة
                    </div>
                  )}
                  {!isVerified && (
                    <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[#172C46] dark:text-[#C6A66B] cursor-pointer">
                      <UploadCloud className="w-3.5 h-3.5" />
                      <span>تحديث الصورة</span>
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => handleSelectReuploadFile(e.target.files?.[0], docSlot.key)}
                      />
                    </label>
                  )}
                </div>
              ))}
            </div>

            {kycResubmitNotice && (
              <div className={`p-3 rounded-xl text-xs font-semibold ${kycResubmitNotice.ok ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'bg-red-500/10 text-red-600'}`}>
                {kycResubmitNotice.msg}
              </div>
            )}

            {!isVerified && (
              <button
                type="button"
                onClick={handleResubmitKycMedia}
                disabled={busy}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#172C46] text-white text-xs font-bold hover:bg-[#1f3b5c] disabled:opacity-45"
              >
                <RefreshCw className="w-3.5 h-3.5 text-[#C6A66B]" />
                إعادة إرسال وثائق الهوية للمراجعة
              </button>
            )}
          </div>
        </div>
      )}

      {/* BILL PAYMENTS TAB */}
      {activeTab === 'billpay' && (
        <div className="max-w-3xl mx-auto bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 md:p-8 space-y-6 animate-rukn-enter">
          <div className="border-b border-[#172C46]/10 dark:border-white/10 pb-4">
            <h2 className="text-lg font-bold text-[#172C46] dark:text-white flex items-center gap-2">
              <Zap className="w-5 h-5 text-[#C6A66B]" />
              دفع الفواتير والخدمات الأساسية
            </h2>
            <p className="text-xs text-[#172C46]/65 dark:text-slate-400 mt-1">
              سداد فوري للكهرباء والمياه والاتصالات والبلديات والجامعات بقيد مزدوج موثق وإصدار إيصال رسمي فوري.
            </p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
            {[
              { code: 'BILL-ELEC', label: 'الكهرباء', name: 'شركة توزيع الكهرباء', icon: Zap },
              { code: 'BILL-WATER', label: 'المياه', name: 'مصلحة المياه الوطنية', icon: Droplets },
              { code: 'BILL-TELECOM', label: 'الاتصالات', name: 'الاتصالات والإنترنت', icon: Wifi },
              { code: 'BILL-MUNI', label: 'البلدية', name: 'البلدية والضرائب', icon: Building2 },
              { code: 'BILL-UNIV', label: 'الجامعات', name: 'الرسوم الجامعية', icon: GraduationCap },
            ].map((p) => {
              const Icon = p.icon;
              const active = billPreset === p.code;
              return (
                <button
                  key={p.code}
                  type="button"
                  onClick={() => {
                    setBillPreset(p.code);
                    setBillerCode(p.code);
                    setBillerName(p.name);
                  }}
                  className={`p-3 rounded-xl border text-center space-y-1.5 transition-colors ${
                    active
                      ? 'border-[#C6A66B] bg-[#C6A66B]/15 text-[#172C46] dark:text-white'
                      : 'border-[#172C46]/10 dark:border-white/10 bg-[#F8F7F3] dark:bg-[#0B1523]'
                  }`}
                >
                  <Icon className="w-4 h-4 mx-auto text-[#C6A66B]" />
                  <div className="text-xs font-bold">{p.label}</div>
                </button>
              );
            })}
          </div>

          <form onSubmit={handleExecuteBillPayment} className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold mb-1.5">جهة المفوتر</label>
                <input
                  value={billerName}
                  onChange={(e) => setBillerName(e.target.value)}
                  placeholder="اسم الشركة أو المؤسسة المفوترة"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1.5">رمز المفوتر</label>
                <input
                  value={billerCode}
                  onChange={(e) => setBillerCode(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm font-mono-tabular"
                  dir="ltr"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-semibold mb-1.5">رقم الاشتراك / الفاتورة *</label>
                <input
                  value={billSubscriber}
                  onChange={(e) => setBillSubscriber(e.target.value)}
                  placeholder="مثال: 90481203"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm font-mono-tabular"
                  dir="ltr"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1.5">المبلغ ({selectedCurrency}) *</label>
                <input
                  value={billAmount}
                  onChange={(e) => setBillAmount(e.target.value)}
                  placeholder="120.00"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm font-mono-tabular"
                  dir="ltr"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1.5">الرصيد المتاح ({selectedCurrency})</label>
                <div className="px-3.5 py-2.5 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#172C46]/10 dark:border-white/10 text-sm font-mono-tabular font-bold">
                  {formatMinorUnits(activeWallet?.personalAvailableMinor || 0, selectedCurrency)}
                </div>
              </div>
            </div>

            {billNotice && (
              <div
                className={`p-3.5 rounded-xl text-xs font-semibold ${
                  billNotice.ok
                    ? 'bg-emerald-500/10 border border-emerald-500/25 text-emerald-700 dark:text-emerald-300'
                    : 'bg-red-500/10 border border-red-500/25 text-red-700 dark:text-red-300'
                }`}
              >
                {billNotice.msg}
              </div>
            )}

            <button
              type="submit"
              disabled={busy || !isVerified}
              className="w-full py-3 rounded-xl bg-[#172C46] text-white text-sm font-bold hover:bg-[#1f3b5c] disabled:opacity-45"
            >
              {busy ? 'جاري السداد وتوثيق الإيصال...' : 'سداد الفاتورة الآن (رسوم 0.00)'}
            </button>
          </form>
        </div>
      )}

      {/* IN-APP NOTIFICATIONS CENTER TAB */}
      {activeTab === 'notifications' && (
        <div className="max-w-4xl mx-auto bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-4 animate-rukn-enter">
          <div className="flex items-center justify-between border-b border-[#172C46]/10 dark:border-white/10 pb-4">
            <div className="flex items-center gap-2">
              <Bell className="w-5 h-5 text-[#C6A66B]" />
              <h2 className="text-base font-bold text-[#172C46] dark:text-white">
                مركز الإشعارات الفورية ({unreadNotificationCount} غير مقروء)
              </h2>
            </div>
          </div>

          {notifications.length === 0 ? (
            <div className="py-12 text-center text-sm text-[#172C46]/55 dark:text-slate-400">
              لا توجد إشعارات مسجلة لحسابك حتى الآن.
            </div>
          ) : (
            <div className="space-y-3">
              {notifications.map((n) => (
                <div
                  key={n.notifId}
                  className={`p-4 rounded-xl border flex flex-wrap items-start justify-between gap-3 ${
                    n.read
                      ? 'bg-[#F8F7F3] dark:bg-[#0B1523] border-[#172C46]/10 dark:border-white/10'
                      : 'bg-[#C6A66B]/10 border-[#C6A66B]/45'
                  }`}
                >
                  <div className="space-y-1 flex-1 min-w-[220px]">
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded-md bg-[#172C46] text-[#C6A66B] text-[10px] font-bold">
                        {n.category}
                      </span>
                      <span className="text-sm font-bold text-[#172C46] dark:text-white">{n.title}</span>
                    </div>
                    <p className="text-xs text-[#172C46]/75 dark:text-slate-300 leading-relaxed">{n.body}</p>
                    {n.relatedRef && (
                      <div className="text-[11px] font-mono-tabular text-[#172C46]/55 dark:text-slate-400">
                        المرجع: {n.relatedRef}
                      </div>
                    )}
                  </div>
                  {!n.read && (
                    <button
                      type="button"
                      onClick={() => markNotificationRead(n.notifId).catch(() => {})}
                      className="px-3 py-1.5 rounded-lg bg-[#172C46] text-white text-[11px] font-bold hover:bg-[#1f3b5c]"
                    >
                      تحديد كمقروء
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Receive Money QR Modal */}
      {showReceiveModal && (
        <div className="fixed inset-0 z-50 bg-[#0A1422]/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-[#122238] border border-[#C6A66B]/40 rounded-2xl p-6 space-y-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#172C46] dark:text-white">استقبال الأموال عبر QR</h3>
              <button
                type="button"
                onClick={() => setShowReceiveModal(false)}
                className="p-1.5 rounded-lg hover:bg-[#172C46]/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex flex-col items-center gap-3 py-2">
              <QrMatrixSvg value={`RUKN:${account.accountNumber}:${account.walletNumber}`} size={184} />
              <div className="text-xs font-mono-tabular text-[#172C46] dark:text-[#DFC690] font-bold">
                RUKN:{account.accountNumber}:{account.walletNumber}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  handleCopyWithToast(account.accountNumber, 'رقم الحساب');
                }}
                className="py-2 rounded-xl bg-[#172C46] text-white text-xs font-bold"
              >
                نسخ رقم الحساب
              </button>
              <button
                type="button"
                onClick={() => {
                  handleCopyWithToast(`RUKN:${account.accountNumber}:${account.walletNumber}`, 'معرف QR');
                }}
                className="py-2 rounded-xl border border-[#C6A66B] text-[#172C46] dark:text-[#C6A66B] text-xs font-bold"
              >
                نسخ نص QR
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Cash-In / Top-Up Guide Drawer */}
      {showDepositDrawer && (
        <div className="fixed inset-0 z-50 bg-[#0A1422]/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-white dark:bg-[#122238] border border-[#C6A66B]/40 rounded-2xl p-6 space-y-4 shadow-2xl max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#172C46] dark:text-white">شحن وإيداع رصيد المحفظة</h3>
              <button
                type="button"
                onClick={() => setShowDepositDrawer(false)}
                className="p-1.5 rounded-lg hover:bg-[#172C46]/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3.5 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] text-xs space-y-1.5">
              <div className="flex items-center gap-2 font-bold text-[#172C46] dark:text-white">
                <AlertCircle className="w-4 h-4 text-[#C6A66B]" />
                بيانات الإيداع لدى الوكلاء المعتمدين:
              </div>
              <div className="font-mono-tabular">
                رقم الحساب: <strong>{account.accountNumber}</strong> · رقم المحفظة: <strong>{account.walletNumber}</strong>
              </div>
            </div>
            <div className="space-y-2">
              <div className="text-xs font-bold text-[#172C46] dark:text-white">مراكز الإيداع النقدي النشطة ({agents.length})</div>
              {agents.map((ag) => (
                <div
                  key={ag.agentId}
                  className="p-3 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#172C46]/10 dark:border-white/10 text-xs flex justify-between items-center gap-3"
                >
                  <div>
                    <div className="font-bold text-[#172C46] dark:text-white">{ag.name}</div>
                    <div className="text-[#172C46]/65 dark:text-slate-400">
                      {ag.city} · {ag.location}
                    </div>
                  </div>
                  <span className="font-mono-tabular font-bold text-[#C6A66B]">{ag.agentCode}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      <TransactionSuccessModal
        receipt={successReceiptModal}
        actorEmail={email}
        onClose={() => setSuccessReceiptModal(null)}
        onReceiptSaved={(savedTxId) =>
          setSuccessReceiptModal((prev) =>
            prev && prev.txId === savedTxId ? { ...prev, alreadySaved: true } : prev
          )
        }
      />

      <MobileBottomNav
        activeId={activeTab}
        onSelect={(id) => setActiveTab(id as CitizenTab)}
        items={[
          { id: 'overview', label: lang === 'ar' ? 'الرئيسية' : 'Home', icon: <WalletIcon className="w-5 h-5" /> },
          { id: 'transfer', label: lang === 'ar' ? 'تحويل' : 'Transfer', icon: <Send className="w-5 h-5" /> },
          { id: 'statements', label: lang === 'ar' ? 'كشف الحساب' : 'Statements', icon: <FileText className="w-5 h-5" /> },
          {
            id: 'notifications',
            label: lang === 'ar' ? 'الإشعارات' : 'Alerts',
            icon: <Bell className="w-5 h-5" />,
            badgeCount: unreadNotificationCount,
          },
          { id: 'security', label: lang === 'ar' ? 'الأمان' : 'Security', icon: <Lock className="w-5 h-5" /> },
        ]}
      />
    </div>
  );
};
