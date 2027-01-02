import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowLeftRight,
  BookOpen,
  Building2,
  CheckCircle2,
  Code2,
  Download,
  FileSpreadsheet,
  Globe,
  HandHeart,
  KeyRound,
  Landmark,
  Layers,
  Lock,
  MessageSquare,
  Plug,
  Plus,
  Power,
  Printer,
  QrCode,
  RefreshCw,
  RotateCcw,
  Scale,
  Search,
  Send,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Store,
  Ticket,
  Unlock,
  Users,
  Wallet as WalletIcon,
  X,
  XCircle,
} from 'lucide-react';
import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { OperationType, db, getAuthHeaders, handleFirestoreError } from '../lib/firebase';
import { parseApiJson } from '../lib/httpClient';
import {
  AdminRole,
  Currency,
  ROLE_PERMISSIONS,
  formatMinorUnits,
  maskPhone,
  toMinorUnits,
} from '../lib/ledgerEngine';
import {
  AidAllocationDoc,
  AidProgramDoc,
  ApprovalRequestDoc,
  AuditLogDoc,
  BackupSnapshotDoc,
  CashAgentDoc,
  CashWithdrawalDoc,
  CorporateAccountDoc,
  CustomerAccountDoc,
  CustomerPrivateProfileDoc,
  DEFAULT_SYSTEM_CONFIG,
  ExternalAdapterDoc,
  ExternalTransferDoc,
  ExternalWalletAuthMode,
  ExternalWalletRailDoc,
  IntegrationProviderDoc,
  KycCaseDoc,
  LedgerEntryDoc,
  LedgerTransactionDoc,
  MerchantDoc,
  SecurityEventDoc,
  SmsOutboxDoc,
  SmsTemplateAuditLogDoc,
  SmsTemplateDoc,
  SupportTicketDoc,
  SystemConfigDoc,
  UserSessionDoc,
  WalletDoc,
  WebhookEndpointDoc,
  adminCreateCashAgent,
  adminCreateMerchant,
  adminDecideKycCase,
  adminDepositOrCorporateTransfer,
  adminReverseLedgerTransaction,
  adminSettleAgentPayable,
  adminSettleCashWithdrawalOrder,
  adminSettleMerchantPayable,
  adminToggleMerchantStatus,
  adminToggleWalletStatus,
  adminTopUpCashAgentLiquidity,
  adminUpdateCustomerAccountLimitsOrFreeze,
  decideApprovalRequest,
  dispatchOfficialSmsAndSyncOutbox,
  ensureDefaultSmsTemplatesSeeded,
  exportTransactionsCsv,
  fetchExternalVaultStatus,
  probeAcceptanceIframePath,
  probeJawwalFirebaseReference,
  probeJawwalMpayEndpoints,
  probePalPayLiveEndpoints,
  revokeAllUserDevices,
  saveAndTestExternalWalletRail,
  submitApprovalRequest,
} from '../lib/ruknService';
import { QrMatrixSvg } from './QrMatrix';
import { KycVerificationWorkbench } from './KycVerificationWorkbench';
import { AdminSmsTemplatesPanel } from './AdminSmsTemplatesPanel';
import { AdminFinancialLogPanel } from './AdminFinancialLogPanel';
import { RuknConnectCenter } from './RuknConnectCenter';
import { AdminSecurityMonitoringPanel } from './AdminSecurityMonitoringPanel';
import { AdminReportsCenter } from './AdminReportsCenter';
import { RuknPartnerApiConsole } from './RuknPartnerApiConsole';
import { MessagingProvidersPanel } from './admin/MessagingProvidersPanel';
import { AppReleasesConsole } from './admin/AppReleasesConsole';
import { CitizensManagementPanel } from './admin/CitizensManagementPanel';
import { FxAdminConsole } from './admin/FxAdminConsole';
import { ProvidersHubPanel } from './admin/ProvidersHubPanel';
import { PartnerDocsDownloadHub } from './admin/PartnerDocsDownloadHub';
import { ExternalWalletProvidersPanel } from './admin/ExternalWalletProvidersPanel';
import { UsdtTronAdminPanel } from './admin/UsdtTronAdminPanel';
import { CorporateTreasuryPanel } from './admin/CorporateTreasuryPanel';
import { CorporateUsdtDisbursementPanel } from './admin/CorporateUsdtDisbursementPanel';
import { TronTreasuryLiveCard } from './admin/TronTreasuryLiveCard';
import { InstantWithdrawalAdminPanel } from './admin/InstantWithdrawalAdminPanel';
import { TronTreasuryExternalWithdrawalsPage } from './admin/TronTreasuryExternalWithdrawalsPage';
import { FinancialApprovalsPanel } from './admin/FinancialApprovalsPanel';
import { NabdAdminSuite } from './nabd/NabdAdminSuite';
import { NabdAdminV2Suite } from './nabd/NabdAdminV2Suite';

type AdminSection =
  | 'nabd_cash_v2'
  | 'nabd_cash_v1'
  | 'overview'
  | 'dual_control_approvals'
  | 'kyc'
  | 'wallets_users'
  | 'recovery'
  | 'operations'
  | 'transactions_log'
  | 'corporate'
  | 'corporate_treasury'
  | 'usdt_disbursement'
  | 'admin_usdt_topup'
  | 'aid'
  | 'merchants_agents'
  | 'fx_engine'
  | 'usdt_tron'
  | 'tron_treasury_withdrawals'
  | 'sms_templates'
  | 'messaging_providers'
  | 'app_releases'
  | 'integrations'
  | 'providers_hub'
  | 'external_providers'
  | 'partner_api'
  | 'partner_docs'
  | 'reports'
  | 'security_monitoring'
  | 'audit_support';

interface AdminPortalProps {
  adminUid: string;
  adminEmail: string;
  adminRole: AdminRole;
  onOpenDeveloperPortal?: () => void;
}

export const AdminPortal: React.FC<AdminPortalProps> = ({
  adminUid,
  adminEmail,
  adminRole,
  onOpenDeveloperPortal,
}) => {
  const [section, setSection] = useState<AdminSection>('nabd_cash_v2');

  // Collections
  const [customers, setCustomers] = useState<CustomerAccountDoc[]>([]);
  const [wallets, setWallets] = useState<WalletDoc[]>([]);
  const [kycCases, setKycCases] = useState<KycCaseDoc[]>([]);
  const [transactions, setTransactions] = useState<LedgerTransactionDoc[]>([]);
  const [withdrawals, setWithdrawals] = useState<CashWithdrawalDoc[]>([]);
  const [aidPrograms, setAidPrograms] = useState<AidProgramDoc[]>([]);
  const [aidAllocations, setAidAllocations] = useState<AidAllocationDoc[]>([]);
  const [merchants, setMerchants] = useState<MerchantDoc[]>([]);
  const [agents, setAgents] = useState<CashAgentDoc[]>([]);
  const [integrations, setIntegrations] = useState<IntegrationProviderDoc[]>([]);
  const [palpayRail, setPalpayRail] = useState<ExternalWalletRailDoc | null>(null);
  const [jawwalRail, setJawwalRail] = useState<ExternalWalletRailDoc | null>(null);
  const [selectedExtRailId, setSelectedExtRailId] = useState<'rail_palpay' | 'rail_jawwalpay'>('rail_palpay');
  const [focusedExtProviderCode, setFocusedExtProviderCode] = useState<string>('');
  const [externalTransfers, setExternalTransfers] = useState<ExternalTransferDoc[]>([]);
  const [tickets, setTickets] = useState<SupportTicketDoc[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogDoc[]>([]);
  const [smsTemplates, setSmsTemplates] = useState<SmsTemplateDoc[]>([]);
  const [smsTemplateAuditLogs, setSmsTemplateAuditLogs] = useState<SmsTemplateAuditLogDoc[]>([]);
  const [smsOutbox, setSmsOutbox] = useState<SmsOutboxDoc[]>([]);
  const [ledgerEntries, setLedgerEntries] = useState<LedgerEntryDoc[]>([]);
  const [securityEvents, setSecurityEvents] = useState<SecurityEventDoc[]>([]);
  const [approvalRequests, setApprovalRequests] = useState<ApprovalRequestDoc[]>([]);
  const [externalAdapters, setExternalAdapters] = useState<ExternalAdapterDoc[]>([]);
  const [webhookEndpoints, setWebhookEndpoints] = useState<WebhookEndpointDoc[]>([]);
  const [backupSnapshots, setBackupSnapshots] = useState<BackupSnapshotDoc[]>([]);
  const [userSessions, setUserSessions] = useState<UserSessionDoc[]>([]);
  const [sysConfig, setSysConfig] = useState<SystemConfigDoc>(DEFAULT_SYSTEM_CONFIG);
  const [corpAccount, setCorpAccount] = useState<CorporateAccountDoc>({
    commissionRevenueIlsMinor: 0,
    subscriptionRevenueIlsMinor: 0,
    serviceRevenueIlsMinor: 0,
    operatingBalanceIlsMinor: 0,
    expensesIlsMinor: 0,
    merchantPayablesIlsMinor: 0,
    agentPayablesIlsMinor: 0,
    pendingEscrowIlsMinor: 0,
  });

  // UI Interactive States
  const [notice, setNotice] = useState<{ ok: boolean; msg: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // Overview Analytics Filters
  const [ovChartMode, setOvChartMode] = useState<'DAILY' | 'MONTHLY'>('DAILY');
  const [ovCurrency, setOvCurrency] = useState<'ALL' | Currency>('ALL');
  const [ovStatus, setOvStatus] = useState<string>('ALL');

  // KYC Inspector
  const [selectedKycCase, setSelectedKycCase] = useState<KycCaseDoc | null>(null);
  const [selectedPrivateProfile, setSelectedPrivateProfile] = useState<CustomerPrivateProfileDoc | null>(null);

  // Citizens & Wallets Directory + Limits/Freeze/Session Drawer
  const [inspectCust, setInspectCust] = useState<CustomerAccountDoc | null>(null);
  const [drawerDailyLimit, setDrawerDailyLimit] = useState('');
  const [drawerMonthlyLimit, setDrawerMonthlyLimit] = useState('');
  const [drawerFreezeReason, setDrawerFreezeReason] = useState('إجراء رقابي من الإدارة');

  // Merchant QR Modal
  const [qrMerchant, setQrMerchant] = useState<MerchantDoc | null>(null);

  // Maker-Checker Approval Queue
  const [newAppType, setNewAppType] = useState<ApprovalRequestDoc['actionType']>('CUSTOMER_LIMIT_CHANGE');
  const [newAppTitle, setNewAppTitle] = useState('');
  const [newAppTargetId, setNewAppTargetId] = useState('');
  const [newAppReason, setNewAppReason] = useState('');
  const [appDecisionNote, setAppDecisionNote] = useState('اعتماد بعد المراجعة');

  // Merchant & Cash Agent Creation / Liquidity Forms
  const [newMerchName, setNewMerchName] = useState('');
  const [newMerchCode, setNewMerchCode] = useState('');
  const [newMerchCategory, setNewMerchCategory] = useState('تجارة عامة');
  const [newMerchCity, setNewMerchCity] = useState('رام الله');
  const [newMerchCurrency, setNewMerchCurrency] = useState<Currency>('ILS');
  const [newMerchLimit, setNewMerchLimit] = useState('5000');

  const [newAgentName, setNewAgentName] = useState('');
  const [newAgentCode, setNewAgentCode] = useState('');
  const [newAgentCity, setNewAgentCity] = useState('رام الله');
  const [newAgentLocation, setNewAgentLocation] = useState('');
  const [newAgentHours, setNewAgentHours] = useState('09:00 – 18:00');
  const [newAgentIls, setNewAgentIls] = useState('25000');
  const [topUpAmounts, setTopUpAmounts] = useState<Record<string, string>>({});

  // Customer Access Recovery Search
  const [recoveryQuery, setRecoveryQuery] = useState('');
  const [recoveryReason, setRecoveryReason] = useState('التحقق من هوية المواطن عبر مركز الاتصال');
  const [recoveryFound, setRecoveryFound] = useState<
    Array<{ account: CustomerAccountDoc; priv: CustomerPrivateProfileDoc | null }>
  >([]);

  // Operations Control & Reversal
  const [opSearch, setOpSearch] = useState('');
  const [killReason, setKillReason] = useState('إجراء تشغيلي معتمد');
  const [revReason, setRevReason] = useState('تصحيح قيد مالي معتمد');

  // Corporate Disbursement & Bulk CSV
  const [disbTargetUid, setDisbTargetUid] = useState('');
  const [disbCurrency, setDisbCurrency] = useState<Currency>('ILS');
  const [disbAmount, setDisbAmount] = useState('');
  const [disbType, setDisbType] = useState<'PERSONAL_DEPOSIT' | 'CORPORATE_DISBURSEMENT' | 'AID_ALLOCATION'>('PERSONAL_DEPOSIT');
  const [disbProgramId, setDisbProgramId] = useState('');
  const [disbReason, setDisbReason] = useState('تمويل / إيداع معتمد');
  const [bulkCsv, setBulkCsv] = useState(
    'identifier,fullName,phone,amount,currency,reason\n'
  );
  const [bulkReport, setBulkReport] = useState<{
    totalRows: number;
    validRows: number;
    invalidRows: number;
    totalAmountMinor: number;
    currency: string;
    rows: Array<{ rowNumber: number; identifier: string; fullName: string; amountMinor: number; valid: boolean; error?: string }>;
  } | null>(null);

  // New Aid Program Form
  const [progName, setProgName] = useState('');
  const [progFunder, setProgFunder] = useState('');
  const [progSourceId, setProgSourceId] = useState('');
  const [progTotal, setProgTotal] = useState('50000');
  const [progCap, setProgCap] = useState('1000');
  const [progAllowTransfer, setProgAllowTransfer] = useState(true);
  const [progAllowCash, setProgAllowCash] = useState(true);
  const [progAllowMerchant, setProgAllowMerchant] = useState(true);

  // Integrations Hub Form
  const [newProvName, setNewProvName] = useState('');
  const [newProvType, setNewProvType] = useState<IntegrationProviderDoc['serviceType']>('PAYMENT');
  const [newProvBaseUrl, setNewProvBaseUrl] = useState('');
  const [newProvApiKey, setNewProvApiKey] = useState('');
  const [newProvEnv, setNewProvEnv] = useState<'SANDBOX' | 'PRODUCTION'>('PRODUCTION');

  // External Wallet API Bridges (PalPay Mahfazati v1.0 & Jawwal Pay Official API)
  const [extApiEndpoint, setExtApiEndpoint] = useState('https://mahfazatim2.palpay.ps/api/v1.0');
  const [extVerifyEndpoint, setExtVerifyEndpoint] = useState(
    'https://mahfazatim2.palpay.ps/api/v1.0/palpayaccount/checkPayToFriendAccount'
  );
  const [extAuthMode, setExtAuthMode] = useState<ExternalWalletAuthMode>('PALPAY_V1');
  const [extHeaderName, setExtHeaderName] = useState('X-PALPAY-UserToken');
  const [extFeeInput, setExtFeeInput] = useState('1.50');
  const [extApiKey, setExtApiKey] = useState('');
  const [extHmacSecret, setExtHmacSecret] = useState('');
  const [extMerchantId, setExtMerchantId] = useState('');
  const [showJawwalDocs, setShowJawwalDocs] = useState(true);
  const [palpayUserToken, setPalpayUserToken] = useState('');
  const [palpaySource, setPalpaySource] = useState('ANDROID');
  const [palpayHisabiVer, setPalpayHisabiVer] = useState('');
  const [palpayDeviceUdid, setPalpayDeviceUdid] = useState('');
  const [palpayTransferMode, setPalpayTransferMode] = useState<'PAY_TO_FRIEND' | 'DIRECT_TRANSFER'>('PAY_TO_FRIEND');
  const [palpayProbeResults, setPalpayProbeResults] = useState<
    Array<{ endpoint: string; url: string; httpStatus: number; latencyMs: number; reachable: boolean; summary: string }>
  >([]);
  const [mpayRootsToken, setMpayRootsToken] = useState('');
  const [mpayWorkflow, setMpayWorkflow] = useState<'INITIATE_CONFIRM' | 'CREATE_CONFIRM' | 'ACCEPTANCE_IFRAME'>('INITIATE_CONFIRM');
  const [acceptanceIframeId, setAcceptanceIframeId] = useState('');
  const [acceptanceIntegrationId, setAcceptanceIntegrationId] = useState('');
  const [acceptanceProbeResult, setAcceptanceProbeResult] = useState<{
    resolvedPathPattern: string;
    results: Array<{ endpoint: string; url: string; httpStatus: number; latencyMs: number; reachable: boolean; summary: string }>;
  } | null>(null);
  const [mpayProbeResults, setMpayProbeResults] = useState<
    Array<{ endpoint: string; url: string; httpStatus: number; latencyMs: number; reachable: boolean; summary: string }>
  >([]);
  const [jwpFirebaseProjectId, setJwpFirebaseProjectId] = useState('elnapay-80533');
  const [jwpFirebaseAppId, setJwpFirebaseAppId] = useState('1:640825097044:android:3f79ff28e0187a87e3a6c1');
  const [jwpFirebaseDbUrl, setJwpFirebaseDbUrl] = useState('https://elnapay-80533.firebaseio.com');
  const [jwpFirebaseBucket, setJwpFirebaseBucket] = useState('elnapay-80533.appspot.com');
  const [jwpFirebaseApiKey, setJwpFirebaseApiKey] = useState('');
  const [jwpFirebaseApiKeySaved, setJwpFirebaseApiKeySaved] = useState(false);
  const [jwpFirebaseProbeResult, setJwpFirebaseProbeResult] = useState<{
    url: string;
    httpStatus: number;
    latencyMs: number;
    reachable: boolean;
    transfersSupported: false;
    summary: string;
  } | null>(null);

  // Official TweetSMS Gateway State
  const [smsApiKeyInput, setSmsApiKeyInput] = useState('');
  const [smsBaseUrlInput, setSmsBaseUrlInput] = useState('https://tweetsms.ps/api.php');
  const [smsSenderInput, setSmsSenderInput] = useState('');
  const [smsNewSenderRequest, setSmsNewSenderRequest] = useState('');
  const [smsGatewayInfo, setSmsGatewayInfo] = useState<{
    configured: boolean;
    accountName?: string;
    balance?: number | null;
    activeSender?: string | null;
    senders?: Array<{ id: string; text: string; status: string; default: string | boolean }>;
    source?: string;
  } | null>(null);
  const [smsDirectPhone, setSmsDirectPhone] = useState('');
  const [smsDirectText, setSmsDirectText] = useState(
    'RUKN WALLET: رسالة رسمية معتمدة من منظومة الركن للدفع الإلكتروني.'
  );
  const [smsLastMessageId, setSmsLastMessageId] = useState('');
  const [smsLastDlr, setSmsLastDlr] = useState<
    Array<{ number: string; status: string; dlr_status: string; dlr_time: string | null }>
  >([]);
  const [smsArchive, setSmsArchive] = useState<
    Array<{ msg_id: string; sender: string; number: string; text: string; time: string; status: string | null; dlr_status: string | null }>
  >([]);

  // System Config Drafts
  const [over3000FeeInput, setOver3000FeeInput] = useState('10.00');
  const [monthlySmsFeeInput, setMonthlySmsFeeInput] = useState('5.00');
  const [fxUsdToIlsInput, setFxUsdToIlsInput] = useState('3.65');
  const [fxJodToIlsInput, setFxJodToIlsInput] = useState('5.15');
  const [fxSpreadBpsInput, setFxSpreadBpsInput] = useState('50');
  const [globalFxEnabledInput, setGlobalFxEnabledInput] = useState(true);
  const [latestVersionInput, setLatestVersionInput] = useState('2026.1.0');
  const [minVersionInput, setMinVersionInput] = useState('2026.1.0');

  // Support Ticket Reply
  const [ticketReplies, setTicketReplies] = useState<Record<string, string>>({});

  // Add RBAC Staff
  const [staffUid, setStaffUid] = useState('');
  const [staffEmail, setStaffEmail] = useState('');
  const [staffName, setStaffName] = useState('');
  const [staffRole, setStaffRole] = useState<AdminRole>('KYC_OFFICER');

  const perms = ROLE_PERMISSIONS[adminRole];

  useEffect(() => {
    const unsubs: Array<() => void> = [];

    unsubs.push(
      onSnapshot(
        collection(db, 'users'),
        (s) => setCustomers(s.docs.map((d) => d.data() as CustomerAccountDoc)),
        (e) => handleFirestoreError(e, OperationType.LIST, 'users')
      )
    );
    unsubs.push(
      onSnapshot(
        collection(db, 'wallets'),
        (s) => setWallets(s.docs.map((d) => d.data() as WalletDoc)),
        (e) => handleFirestoreError(e, OperationType.LIST, 'wallets')
      )
    );
    unsubs.push(
      onSnapshot(
        collection(db, 'kyc_cases'),
        (s) => setKycCases(s.docs.map((d) => d.data() as KycCaseDoc)),
        (e) => handleFirestoreError(e, OperationType.LIST, 'kyc_cases')
      )
    );
    unsubs.push(
      onSnapshot(
        collection(db, 'ledger_transactions'),
        (s) =>
          setTransactions(
            s.docs
              .map((d) => d.data() as LedgerTransactionDoc)
              .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0))
          ),
        (e) => handleFirestoreError(e, OperationType.LIST, 'ledger_transactions')
      )
    );
    unsubs.push(
      onSnapshot(
        collection(db, 'cash_withdrawals'),
        (s) => setWithdrawals(s.docs.map((d) => d.data() as CashWithdrawalDoc)),
        (e) => handleFirestoreError(e, OperationType.LIST, 'cash_withdrawals')
      )
    );
    unsubs.push(
      onSnapshot(
        collection(db, 'aid_programs'),
        (s) => setAidPrograms(s.docs.map((d) => d.data() as AidProgramDoc)),
        (e) => handleFirestoreError(e, OperationType.LIST, 'aid_programs')
      )
    );
    unsubs.push(
      onSnapshot(
        collection(db, 'aid_allocations'),
        (s) => setAidAllocations(s.docs.map((d) => d.data() as AidAllocationDoc)),
        (e) => handleFirestoreError(e, OperationType.LIST, 'aid_allocations')
      )
    );
    unsubs.push(
      onSnapshot(
        collection(db, 'merchants'),
        (s) => setMerchants(s.docs.map((d) => d.data() as MerchantDoc)),
        (e) => handleFirestoreError(e, OperationType.LIST, 'merchants')
      )
    );
    unsubs.push(
      onSnapshot(
        collection(db, 'cash_agents'),
        (s) => setAgents(s.docs.map((d) => d.data() as CashAgentDoc)),
        (e) => handleFirestoreError(e, OperationType.LIST, 'cash_agents')
      )
    );
    unsubs.push(
      onSnapshot(
        collection(db, 'integrations'),
        (s) => setIntegrations(s.docs.map((d) => d.data() as IntegrationProviderDoc)),
        (e) => handleFirestoreError(e, OperationType.LIST, 'integrations')
      )
    );
    unsubs.push(
      onSnapshot(
        doc(db, 'external_wallet_rails', 'rail_palpay'),
        (snap) => {
          if (snap.exists()) {
            const data = snap.data() as ExternalWalletRailDoc;
            setPalpayRail(data);
          } else {
            setPalpayRail(null);
          }
        },
        (e) => handleFirestoreError(e, OperationType.GET, 'external_wallet_rails/rail_palpay')
      )
    );
    unsubs.push(
      onSnapshot(
        doc(db, 'external_wallet_rails', 'rail_jawwalpay'),
        (snap) => {
          if (snap.exists()) {
            setJawwalRail(snap.data() as ExternalWalletRailDoc);
          } else {
            setJawwalRail(null);
          }
        },
        (e) => handleFirestoreError(e, OperationType.GET, 'external_wallet_rails/rail_jawwalpay')
      )
    );
    unsubs.push(
      onSnapshot(
        collection(db, 'external_transfers'),
        (s) =>
          setExternalTransfers(
            s.docs
              .map((d) => d.data() as ExternalTransferDoc)
              .filter((t) => t.railId === 'rail_palpay' || t.railId === 'rail_jawwalpay')
              .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0))
          ),
        (e) => handleFirestoreError(e, OperationType.LIST, 'external_transfers')
      )
    );
    unsubs.push(
      onSnapshot(
        collection(db, 'support_tickets'),
        (s) => setTickets(s.docs.map((d) => d.data() as SupportTicketDoc)),
        (e) => handleFirestoreError(e, OperationType.LIST, 'support_tickets')
      )
    );
    unsubs.push(
      onSnapshot(
        collection(db, 'audit_logs'),
        (s) =>
          setAuditLogs(
            s.docs
              .map((d) => d.data() as AuditLogDoc)
              .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0))
          ),
        (e) => handleFirestoreError(e, OperationType.LIST, 'audit_logs')
      )
    );
    unsubs.push(
      onSnapshot(
        doc(db, 'system_config', 'global'),
        (s) => {
          if (s.exists()) {
            const cfg = s.data() as SystemConfigDoc;
            setSysConfig(cfg);
            setOver3000FeeInput((cfg.over3000IlsFlatFeeMinor / 100).toFixed(2));
            setMonthlySmsFeeInput((cfg.monthlySmsFeeIlsMinor / 100).toFixed(2));
            setFxUsdToIlsInput(String(cfg.fxUsdToIls ?? 3.65));
            setFxJodToIlsInput(String(cfg.fxJodToIls ?? 5.15));
            setFxSpreadBpsInput(String(cfg.fxSpreadBps ?? 50));
            setGlobalFxEnabledInput(cfg.globalFxEnabled ?? true);
            setLatestVersionInput(cfg.latestAppVersion);
            setMinVersionInput(cfg.minAppVersion);
          }
        },
        (e) => handleFirestoreError(e, OperationType.GET, 'system_config/global')
      )
    );
    unsubs.push(
      onSnapshot(
        doc(db, 'corporate_account', 'summary'),
        (s) => {
          if (s.exists()) setCorpAccount(s.data() as CorporateAccountDoc);
        },
        (e) => handleFirestoreError(e, OperationType.GET, 'corporate_account/summary')
      )
    );
    unsubs.push(
      onSnapshot(
        collection(db, 'sms_templates'),
        (s) =>
          setSmsTemplates(
            s.docs
              .map((d) => d.data() as SmsTemplateDoc)
              .sort((a, b) => a.operationType.localeCompare(b.operationType) || Number(b.isDefault) - Number(a.isDefault))
          ),
        (e) => handleFirestoreError(e, OperationType.LIST, 'sms_templates')
      )
    );
    unsubs.push(
      onSnapshot(
        collection(db, 'sms_template_audit_logs'),
        (s) =>
          setSmsTemplateAuditLogs(
            s.docs
              .map((d) => d.data() as SmsTemplateAuditLogDoc)
              .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0))
          ),
        (e) => handleFirestoreError(e, OperationType.LIST, 'sms_template_audit_logs')
      )
    );
    unsubs.push(
      onSnapshot(
        collection(db, 'sms_outbox'),
        (s) =>
          setSmsOutbox(
            s.docs
              .map((d) => d.data() as SmsOutboxDoc)
              .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0))
          ),
        (e) => handleFirestoreError(e, OperationType.LIST, 'sms_outbox')
      )
    );
    unsubs.push(
      onSnapshot(
        collection(db, 'ledger_entries'),
        (s) => setLedgerEntries(s.docs.map((d) => d.data() as LedgerEntryDoc)),
        (e) => handleFirestoreError(e, OperationType.LIST, 'ledger_entries')
      )
    );
    unsubs.push(
      onSnapshot(
        collection(db, 'security_events'),
        (s) =>
          setSecurityEvents(
            s.docs
              .map((d) => d.data() as SecurityEventDoc)
              .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0))
          ),
        (e) => handleFirestoreError(e, OperationType.LIST, 'security_events')
      )
    );
    unsubs.push(
      onSnapshot(
        collection(db, 'approval_requests'),
        (s) =>
          setApprovalRequests(
            s.docs
              .map((d) => d.data() as ApprovalRequestDoc)
              .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0))
          ),
        (e) => handleFirestoreError(e, OperationType.LIST, 'approval_requests')
      )
    );
    unsubs.push(
      onSnapshot(
        collection(db, 'external_adapters'),
        (s) => setExternalAdapters(s.docs.map((d) => d.data() as ExternalAdapterDoc)),
        (e) => handleFirestoreError(e, OperationType.LIST, 'external_adapters')
      )
    );
    unsubs.push(
      onSnapshot(
        collection(db, 'webhook_endpoints'),
        (s) => setWebhookEndpoints(s.docs.map((d) => d.data() as WebhookEndpointDoc)),
        (e) => handleFirestoreError(e, OperationType.LIST, 'webhook_endpoints')
      )
    );
    unsubs.push(
      onSnapshot(
        collection(db, 'backup_snapshots'),
        (s) =>
          setBackupSnapshots(
            s.docs
              .map((d) => d.data() as BackupSnapshotDoc)
              .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0))
          ),
        (e) => handleFirestoreError(e, OperationType.LIST, 'backup_snapshots')
      )
    );
    unsubs.push(
      onSnapshot(
        collection(db, 'user_sessions'),
        (s) => setUserSessions(s.docs.map((d) => d.data() as UserSessionDoc)),
        (e) => handleFirestoreError(e, OperationType.LIST, 'user_sessions')
      )
    );

    ensureDefaultSmsTemplatesSeeded(adminUid, adminEmail).catch(() => undefined);

    return () => unsubs.forEach((u) => u());
  }, [adminUid, adminEmail]);

  useEffect(() => {
    let active = true;
    fetchExternalVaultStatus()
      .then((status) => {
        if (!active) return;
        if (status.jawwalFirebaseRef) {
          const r = status.jawwalFirebaseRef;
          if (r.projectId) setJwpFirebaseProjectId(r.projectId);
          if (r.appId) setJwpFirebaseAppId(r.appId);
          if (r.databaseUrl) setJwpFirebaseDbUrl(r.databaseUrl);
          if (r.storageBucket) setJwpFirebaseBucket(r.storageBucket);
          setJwpFirebaseApiKeySaved(Boolean(r.hasFirebaseApiKey));
        }
        if (status.acceptanceConfig) {
          if (status.acceptanceConfig.iframeId) setAcceptanceIframeId(status.acceptanceConfig.iframeId);
          if (status.acceptanceConfig.integrationId) setAcceptanceIntegrationId(status.acceptanceConfig.integrationId);
        }
        const jwpWorkflow = status.rails?.rail_jawwalpay?.mpayWorkflow;
        if (jwpWorkflow === 'CREATE_CONFIRM' || jwpWorkflow === 'ACCEPTANCE_IFRAME' || jwpWorkflow === 'INITIATE_CONFIRM') {
          setMpayWorkflow(jwpWorkflow);
        }
      })
      .catch(() => {
        // Ignore silent status read error on initial render
      });
    return () => {
      active = false;
    };
  }, []);

  const kpis = useMemo(() => {
    const verified = customers.filter((c) => c.kycStatus === 'VERIFIED').length;
    const underReview = customers.filter((c) => ['PENDING', 'PHONE_VERIFIED', 'UNDER_REVIEW'].includes(c.kycStatus)).length;
    const suspended = customers.filter((c) => ['SUSPENDED', 'RESTRICTED'].includes(c.kycStatus)).length;

    const totalsByCurrency: Record<Currency, number> = { ILS: 0, USD: 0, JOD: 0, EGP: 0 };
    for (const w of wallets) {
      totalsByCurrency[w.currency] =
        (totalsByCurrency[w.currency] || 0) +
        w.personalAvailableMinor +
        w.aidAvailableMinor +
        w.personalReservedMinor;
    }

    const scopedTxs = transactions.filter((t) => {
      if (ovCurrency !== 'ALL' && t.currency !== ovCurrency) return false;
      if (ovStatus !== 'ALL' && t.status !== ovStatus) return false;
      return true;
    });

    const aidDisbursedIls = aidPrograms.reduce((acc, p) => acc + (p.disbursedMinor || 0), 0);
    const pendingTxCount = scopedTxs.filter((t) => ['PENDING', 'RESERVED', 'CREATED'].includes(t.status)).length;
    const rejectedOrReversedCount = scopedTxs.filter((t) => ['CANCELLED', 'REVERSED', 'EXPIRED'].includes(t.status)).length;
    const totalVolumeIls = scopedTxs
      .filter((t) => t.currency === 'ILS' && t.status !== 'REVERSED')
      .reduce((acc, t) => acc + t.amountMinor, 0);
    const depositsIls = scopedTxs
      .filter((t) => t.currency === 'ILS' && (t.type === 'DEPOSIT' || t.type === 'CORPORATE_DISBURSEMENT'))
      .reduce((acc, t) => acc + t.amountMinor, 0);
    const withdrawalsIls = scopedTxs
      .filter((t) => t.currency === 'ILS' && t.type === 'CASH_WITHDRAWAL')
      .reduce((acc, t) => acc + t.amountMinor, 0);

    const securityAlertCount = securityEvents.filter((s) => s.severity === 'HIGH' || s.severity === 'CRITICAL').length;
    const activeIntegrationsCount =
      (palpayRail?.enabled ? 1 : 0) +
      (jawwalRail?.enabled ? 1 : 0) +
      externalAdapters.filter((a) => a.status === 'ACTIVE').length +
      integrations.filter((i) => i.enabled && i.connectionStatus === 'CONNECTED').length;

    return {
      totalCustomers: customers.length,
      verified,
      underReview,
      suspended,
      activeWallets: wallets.filter((w) => w.status === 'ACTIVE').length,
      totalsByCurrency,
      aidDisbursedIls,
      pendingTxCount,
      rejectedOrReversedCount,
      totalTxCount: scopedTxs.length,
      totalVolumeIls,
      depositsIls,
      withdrawalsIls,
      securityAlertCount,
      activeIntegrationsCount,
      scopedTxs,
    };
  }, [
    customers,
    wallets,
    aidPrograms,
    transactions,
    ovCurrency,
    ovStatus,
    securityEvents,
    palpayRail,
    jawwalRail,
    externalAdapters,
    integrations,
  ]);

  const logAdminAudit = async (action: string, targetType: string, targetId: string, reason: string) => {
    const logId = `aud_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    await setDoc(doc(db, 'audit_logs', logId), {
      logId,
      actorUid: adminUid,
      actorEmail: adminEmail,
      actorRole: adminRole,
      action,
      targetType,
      targetId,
      reason: reason.slice(0, 300),
      outcome: 'SUCCESS',
      createdAt: serverTimestamp(),
    });
  };

  const handleSelectKycCase = async (kc: KycCaseDoc) => {
    setSelectedKycCase(kc);
    try {
      const snap = await getDoc(doc(db, 'users', kc.uid, 'private', 'profile'));
      setSelectedPrivateProfile(snap.exists() ? (snap.data() as CustomerPrivateProfileDoc) : null);
    } catch {
      setSelectedPrivateProfile(null);
    }
  };

  const handleKycWorkbenchDecision = async (params: {
    decision: 'VERIFIED' | 'REJECTED' | 'SUSPENDED' | 'UNDER_REVIEW';
    note: string;
    rejectionReason: string;
    requestedCorrection: string;
    decisionReasonCode: string;
    checklistSummary: string;
  }) => {
    if (!selectedKycCase) return;
    setBusy(true);
    setNotice(null);
    try {
      const cust = customers.find((u) => u.uid === selectedKycCase.uid);
      if (!cust) throw new Error('حساب المواطن غير موجود');
      await adminDecideKycCase({
        caseId: selectedKycCase.caseId,
        targetUid: selectedKycCase.uid,
        accountNumber: cust.accountNumber,
        decision: params.decision,
        reviewerUid: adminUid,
        reviewerEmail: adminEmail,
        reviewerRole: adminRole,
        note: params.note || `قرار مراجعة: ${params.decision}`,
        rejectionReason: params.rejectionReason,
        requestedCorrection: params.requestedCorrection,
        decisionReasonCode: params.decisionReasonCode,
        checklistSummary: params.checklistSummary,
      });
      setSelectedKycCase({
        ...selectedKycCase,
        status: params.decision,
        reviewerNote: params.note,
        rejectionReason: params.rejectionReason,
        requestedCorrection: params.requestedCorrection,
      });
      setNotice({ ok: true, msg: `تم تنفيذ قرار التوثيق (${params.decision}) للمواطن ${selectedKycCase.fullName}` });
    } catch (err) {
      setNotice({ ok: false, msg: err instanceof Error ? err.message : 'فشل تنفيذ القرار' });
    } finally {
      setBusy(false);
    }
  };

  const handleRecoverySearch = async () => {
    setBusy(true);
    setRecoveryFound([]);
    try {
      const q = recoveryQuery.trim().toLowerCase();
      const results: Array<{ account: CustomerAccountDoc; priv: CustomerPrivateProfileDoc | null }> = [];
      for (const acc of customers) {
        const privSnap = await getDoc(doc(db, 'users', acc.uid, 'private', 'profile'));
        const priv = privSnap.exists() ? (privSnap.data() as CustomerPrivateProfileDoc) : null;
        const match =
          acc.username.toLowerCase().includes(q) ||
          acc.accountNumber.toLowerCase().includes(q) ||
          acc.walletNumber.toLowerCase().includes(q) ||
          acc.displayName.toLowerCase().includes(q) ||
          (priv?.nationalId || '').includes(q) ||
          (priv?.phoneE164 || '').includes(q);
        if (match) results.push({ account: acc, priv });
      }
      setRecoveryFound(results);
    } finally {
      setBusy(false);
    }
  };

  const handleRecoveryDispatch = async (
    target: { account: CustomerAccountDoc; priv: CustomerPrivateProfileDoc | null },
    type: 'USERNAME_SMS' | 'PASSWORD_RESET_OTP' | 'RESEND_ACTIVATION'
  ) => {
    if (!target.priv?.phoneVerified || !target.priv?.phoneE164) {
      setNotice({ ok: false, msg: 'لا يجوز إرسال بيانات الاستعادة لرقم جوال غير موثق بالحساب' });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const reqId = `rec_${Date.now()}`;
      const msgId = `sms_rec_${Date.now()}`;
      const headers = await getAuthHeaders();

      let smsMessageId = '';
      if (type === 'PASSWORD_RESET_OTP') {
        const otpRes = await fetch('/api/otp/challenge', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            phone: target.priv.phoneE164,
            countryCode: '+970',
            purpose: 'PASSWORD_RESET',
          }),
        });
        const otpData = await parseApiJson(otpRes, 'فشل إرسال رمز OTP الرسمي عبر TweetSMS');
        if (!otpRes.ok) {
          throw new Error(otpData.error || 'فشل إرسال رمز OTP الرسمي عبر TweetSMS');
        }
        smsMessageId = otpData.messageId || '';
        await setDoc(doc(db, 'sms_outbox', msgId), {
          msgId,
          uid: target.account.uid,
          purpose: 'ACCOUNT_RECOVERY',
          maskedRecipient: maskPhone(target.priv.phoneE164),
          messagePreview: 'تم إرسال رمز استعادة كلمة المرور المؤقت (صالح 5 دقائق) إلى رقمك الموثق. لا تشاركه مع أي شخص.',
          status: 'SENT',
          attempts: 1,
          providerMessageId: String(smsMessageId).slice(0, 40),
          senderName: String(otpData.senderName || '').slice(0, 32),
          deliveryStatus: 'accepted',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        const smsRes = await dispatchOfficialSmsAndSyncOutbox({
          msgId,
          uid: target.account.uid,
          purpose: type,
          toPhoneE164: target.priv.phoneE164,
          payload: {
            username: target.account.username,
            accountNumber: target.account.accountNumber,
          },
        });
        if (!smsRes.ok) {
          throw new Error(smsRes.error || 'فشل إرسال رسالة SMS الرسمية عبر TweetSMS');
        }
        smsMessageId = smsRes.messageId || '';
      }

      await setDoc(doc(db, 'recovery_requests', reqId), {
        reqId,
        targetUid: target.account.uid,
        officerUid: adminUid,
        officerEmail: adminEmail,
        recoveryType: type,
        reason: recoveryReason.slice(0, 300),
        status: 'DISPATCHED',
        createdAt: serverTimestamp(),
      });

      await logAdminAudit(`RECOVERY_${type}`, 'USER', target.account.uid, recoveryReason);
      setNotice({
        ok: true,
        msg: `تم إرسال رسالة رسمية عبر TweetSMS إلى ${maskPhone(target.priv.phoneE164)}${smsMessageId ? ` (مرجع #${smsMessageId})` : ''} مع تسجيل التدقيق.`,
      });
    } catch (err) {
      setNotice({ ok: false, msg: err instanceof Error ? err.message : 'فشل الاستعادة' });
    } finally {
      setBusy(false);
    }
  };

  const handleToggleKillSwitch = async (field: keyof SystemConfigDoc, value: boolean) => {
    if (!perms.canControlOperations) {
      setNotice({ ok: false, msg: 'ليس لديك صلاحية التحكم بمفاتيح النظام المالي' });
      return;
    }
    await updateDoc(doc(db, 'system_config', 'global'), {
      [field]: value,
      updatedBy: adminEmail,
      updatedAt: serverTimestamp(),
    });
    await logAdminAudit(`TOGGLE_${String(field)}_${value}`, 'SYSTEM_CONFIG', 'global', killReason);
    setNotice({ ok: true, msg: `تم تحديث ${String(field)} إلى ${value ? 'مفعل' : 'موقوف'} وتوثيقه في سجل التدقيق.` });
  };

  const handleExecuteDisbursement = async () => {
    const target = customers.find((c) => c.uid === disbTargetUid) || customers[0];
    if (!target) return;
    setBusy(true);
    setNotice(null);
    try {
      const amountMinor = toMinorUnits(disbAmount, disbCurrency);
      const prog = aidPrograms.find((p) => p.programId === disbProgramId) || aidPrograms[0] || null;
      const ref = await adminDepositOrCorporateTransfer({
        adminUid,
        adminEmail,
        adminRole,
        targetUid: target.uid,
        targetName: target.displayName,
        currency: disbCurrency,
        amountMinor,
        fundingType: disbType,
        aidProgram: disbType === 'AID_ALLOCATION' ? prog : null,
        reason: disbReason,
      });
      setNotice({ ok: true, msg: `تم ترحيل القيد بنجاح إلى ${target.displayName} · مرجع ${ref}` });
      setDisbAmount('');
    } catch (err) {
      setNotice({ ok: false, msg: err instanceof Error ? err.message : 'تعذر تنفيذ الصرف' });
    } finally {
      setBusy(false);
    }
  };

  const handleValidateBulk = async () => {
    setBusy(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/bulk/validate', {
        method: 'POST',
        headers,
        body: JSON.stringify({ csvText: bulkCsv, currency: 'ILS', fundingSourceId: 'CORPORATE_TREASURY' }),
      });
      const data = await parseApiJson(res, 'فشل فحص الملف');
      if (!res.ok) throw new Error(data.error || 'فشل فحص الملف');
      setBulkReport(data);
    } catch (err) {
      setNotice({ ok: false, msg: err instanceof Error ? err.message : 'خطأ في فحص التحويل الجماعي' });
    } finally {
      setBusy(false);
    }
  };

  const handleCreateAidProgram = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!progName.trim() || !progFunder.trim() || !progSourceId.trim()) return;
    setBusy(true);
    try {
      const programId = `prog_${Date.now()}`;
      await setDoc(doc(db, 'aid_programs', programId), {
        programId,
        name: progName.trim(),
        funderName: progFunder.trim(),
        fundingSourceId: progSourceId.trim(),
        currency: 'ILS',
        totalFundingMinor: toMinorUnits(progTotal, 'ILS'),
        disbursedMinor: 0,
        beneficiaryCapMinor: toMinorUnits(progCap, 'ILS'),
        allowTransfer: progAllowTransfer,
        allowCashWithdrawal: progAllowCash,
        allowMerchantPurchase: progAllowMerchant,
        allowSpecificMerchant: !progAllowTransfer,
        allowPartialSpending: true,
        allowSubscriptionFee: progAllowTransfer,
        allowRefund: true,
        classificationAfterTransfer: progAllowTransfer ? 'PERSONAL' : 'RESTRICTED',
        status: 'ACTIVE',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await logAdminAudit('CREATE_AID_PROGRAM', 'AID_PROGRAM', programId, progName);
      setProgName('');
      setProgFunder('');
      setProgSourceId('');
      setNotice({ ok: true, msg: 'تم إنشاء برنامج المساعدة وسياسات التتبع بنجاح' });
    } catch (err) {
      setNotice({ ok: false, msg: err instanceof Error ? err.message : 'فشل إنشاء البرنامج' });
    } finally {
      setBusy(false);
    }
  };

  const handleConfigureTweetSms = async (chosenSender?: string) => {
    setBusy(true);
    setNotice(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/sms/configure', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          apiKey: smsApiKeyInput.trim() || undefined,
          baseUrl: smsBaseUrlInput.trim(),
          sender: (chosenSender ?? smsSenderInput).trim() || undefined,
        }),
      });
      const data = await parseApiJson(res, 'فشل التحقق من حساب TweetSMS');
      if (!res.ok) throw new Error(data.error || 'فشل التحقق من حساب TweetSMS');

      setSmsGatewayInfo({
        configured: true,
        accountName: data.accountName,
        balance: data.balance,
        activeSender: data.activeSender,
        senders: data.senders || [],
      });
      if (data.activeSender) {
        setSmsSenderInput(data.activeSender);
      }

      // Sync non-secret operational metadata to Firestore integrations/tweetsms_official
      await setDoc(
        doc(db, 'integrations', 'tweetsms_official'),
        {
          providerId: 'tweetsms_official',
          name: 'TweetSMS Official JSON Gateway',
          serviceType: 'SMS',
          environment: 'PRODUCTION',
          baseUrl: data.baseUrl || 'https://tweetsms.ps/api.php',
          senderName: data.activeSender || '',
          hasCredentials: true,
          enabled: true,
          connectionStatus: 'CONNECTED',
          priority: 1,
          lastError: '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      ).catch(async () => {
        await updateDoc(doc(db, 'integrations', 'tweetsms_official'), {
          baseUrl: data.baseUrl || 'https://tweetsms.ps/api.php',
          senderName: data.activeSender || '',
          hasCredentials: true,
          enabled: true,
          connectionStatus: 'CONNECTED',
          lastError: '',
          updatedAt: serverTimestamp(),
        });
      });

      await logAdminAudit('CONFIGURE_TWEETSMS', 'INTEGRATION', 'tweetsms_official', `Sender: ${data.activeSender || 'auto'}`);
      setSmsApiKeyInput('');
      setNotice({
        ok: true,
        msg: `تم الربط الفعلي مع TweetSMS (${data.accountName || 'حساب معتمد'}) · الرصيد المتاح: ${data.balance ?? 0} رسالة · المرسل الفعّال: ${data.activeSender || 'غير محدد'}`,
      });
    } catch (err) {
      setNotice({ ok: false, msg: err instanceof Error ? err.message : 'فشل الاتصال ببوابة TweetSMS' });
    } finally {
      setBusy(false);
    }
  };

  const handleRequestTweetSmsSender = async () => {
    if (!smsNewSenderRequest.trim()) return;
    setBusy(true);
    setNotice(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/sms/sender/request', {
        method: 'POST',
        headers,
        body: JSON.stringify({ sendertext: smsNewSenderRequest.trim() }),
      });
      const data = await parseApiJson(res, 'فشل طلب اسم المرسل');
      if (!res.ok) throw new Error(data.error || 'فشل طلب اسم المرسل');
      setSmsNewSenderRequest('');
      setNotice({ ok: true, msg: data.msg || 'تم إرسال طلب اسم المرسل للمراجعة لدى TweetSMS' });
    } catch (err) {
      setNotice({ ok: false, msg: err instanceof Error ? err.message : 'تعذر طلب اسم المرسل' });
    } finally {
      setBusy(false);
    }
  };

  const handleSendDirectOfficialSms = async () => {
    if (!smsDirectPhone.trim() || !smsDirectText.trim()) return;
    setBusy(true);
    setNotice(null);
    setSmsLastDlr([]);
    try {
      const msgId = `sms_adm_${Date.now()}`;
      const res = await dispatchOfficialSmsAndSyncOutbox({
        msgId,
        uid: adminUid,
        purpose: 'ADMIN_DIRECT',
        toPhoneE164: smsDirectPhone.trim(),
        customMessage: smsDirectText.trim(),
      });
      if (!res.ok) {
        throw new Error(res.error || 'فشل إرسال الرسالة الرسمية');
      }
      if (res.messageId) setSmsLastMessageId(res.messageId);
      setNotice({
        ok: true,
        msg: `تم إرسال الرسالة الرسمية عبر ${res.senderName || 'TweetSMS'} بنجاح · رقم الرسالة: #${res.messageId || 'OK'}`,
      });
    } catch (err) {
      setNotice({ ok: false, msg: err instanceof Error ? err.message : 'تعذر إرسال الرسالة' });
    } finally {
      setBusy(false);
    }
  };

  const handleCheckTweetSmsDlr = async () => {
    if (!smsLastMessageId.trim()) return;
    setBusy(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/sms/details', {
        method: 'POST',
        headers,
        body: JSON.stringify({ messageId: smsLastMessageId.trim() }),
      });
      const data = await parseApiJson(res, 'فشل جلب تقرير التسليم');
      if (!res.ok) throw new Error(data.error || 'فشل جلب تقرير التسليم');
      setSmsLastDlr(data.messages || []);
    } catch (err) {
      setNotice({ ok: false, msg: err instanceof Error ? err.message : 'تعذر جلب حالة التسليم' });
    } finally {
      setBusy(false);
    }
  };

  const handleLoadTweetSmsArchive = async () => {
    setBusy(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/sms/archive', {
        method: 'POST',
        headers,
        body: JSON.stringify({ displayLength: 15, displayStart: 0 }),
      });
      const data = await parseApiJson(res, 'فشل جلب أرشيف TweetSMS');
      if (!res.ok) throw new Error(data.error || 'فشل جلب أرشيف TweetSMS');
      setSmsArchive(data.archive || []);
    } catch (err) {
      setNotice({ ok: false, msg: err instanceof Error ? err.message : 'تعذر جلب الأرشيف' });
    } finally {
      setBusy(false);
    }
  };

  const handleTestAndSaveProvider = async (prov?: IntegrationProviderDoc) => {
    setBusy(true);
    setNotice(null);
    try {
      const targetId = prov?.providerId || `prov_${Date.now()}`;
      const headers = await getAuthHeaders();
      const res = await fetch('/api/integrations/test', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          providerId: targetId,
          baseUrl: prov ? prov.baseUrl : newProvBaseUrl,
          apiKey: newProvApiKey || undefined,
          environment: prov ? prov.environment : newProvEnv,
        }),
      });
      const testRes = await parseApiJson(res, 'فشل اختبار الاتصال');
      if (!res.ok) throw new Error(testRes.error || 'فشل اختبار الاتصال');

      if (prov) {
        await updateDoc(doc(db, 'integrations', prov.providerId), {
          connectionStatus: testRes.connectionStatus,
          lastError: testRes.error || '',
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(doc(db, 'integrations', targetId), {
          providerId: targetId,
          name: newProvName.trim(),
          serviceType: newProvType,
          environment: newProvEnv,
          baseUrl: newProvBaseUrl.trim(),
          hasCredentials: Boolean(newProvApiKey),
          enabled: testRes.connectionStatus === 'CONNECTED',
          connectionStatus: testRes.connectionStatus,
          priority: integrations.length + 1,
          lastError: testRes.error || '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        setNewProvName('');
        setNewProvBaseUrl('');
        setNewProvApiKey('');
      }
      setNotice({ ok: true, msg: `نتيجة فحص الاتصال: ${testRes.connectionStatus}` });
    } catch (err) {
      setNotice({ ok: false, msg: err instanceof Error ? err.message : 'فشل اختبار التكامل' });
    } finally {
      setBusy(false);
    }
  };

  const handleProbePalPayLive = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await probePalPayLiveEndpoints(extApiEndpoint.trim() || 'https://mahfazatim2.palpay.ps/api/v1.0');
      setPalpayProbeResults(res.results);
      const reachableCount = res.results.filter((r) => r.reachable).length;
      setNotice({
        ok: reachableCount > 0,
        msg:
          reachableCount > 0
            ? `تم الوصول إلى خادم بال بي الحقيقي (${reachableCount}/${res.results.length} مسارات مستجيبة عبر HTTPS)`
            : 'تعذر الوصول إلى خادم mahfazatim2.palpay.ps — راجع نتائج الفحص أدناه',
      });
    } catch (err) {
      setNotice({ ok: false, msg: err instanceof Error ? err.message : 'تعذر فحص مسارات بال بي' });
    } finally {
      setBusy(false);
    }
  };

  const handleProbeJawwalMpayLive = async () => {
    if (!extApiEndpoint.trim()) {
      setNotice({
        ok: false,
        msg: 'يرجى إدخال رابط HTTPS الرسمي المعتمد لبوابة جوال بي MPAY أولاً (لا يُسمح بتخمين العنوان)',
      });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const res = await probeJawwalMpayEndpoints(extApiEndpoint.trim());
      setMpayProbeResults(res.results);
      const reachableCount = res.results.filter((r) => r.reachable).length;
      setNotice({
        ok: reachableCount > 0,
        msg:
          reachableCount > 0
            ? `تم فحص بوابة جوال بي MPAY (${reachableCount}/${res.results.length} مسارات مستجيبة عبر HTTPS)`
            : 'تعذر الوصول إلى رابط MPAY المدخل — تحقق من العنوان والشهادات أدناه',
      });
    } catch (err) {
      setNotice({ ok: false, msg: err instanceof Error ? err.message : 'تعذر فحص مسارات بوابة MPAY' });
    } finally {
      setBusy(false);
    }
  };

  const handleProbeJawwalFirebase = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await probeJawwalFirebaseReference({
        projectId: jwpFirebaseProjectId,
        appId: jwpFirebaseAppId,
        databaseUrl: jwpFirebaseDbUrl,
        storageBucket: jwpFirebaseBucket,
        firebaseApiKey: jwpFirebaseApiKey,
      });
      setJwpFirebaseProjectId(res.ref.projectId);
      setJwpFirebaseAppId(res.ref.appId);
      setJwpFirebaseDbUrl(res.ref.databaseUrl);
      setJwpFirebaseBucket(res.ref.storageBucket);
      setJwpFirebaseApiKeySaved(res.ref.hasFirebaseApiKey);
      setJwpFirebaseApiKey('');
      setJwpFirebaseProbeResult(res.probe);
      setNotice({
        ok: res.probe.reachable,
        msg: `تم حفظ وفحص عنوان Firebase (${res.ref.projectId}): ${res.probe.summary}`,
      });
    } catch (err) {
      setNotice({
        ok: false,
        msg: err instanceof Error ? err.message : 'تعذر حفظ وفحص عنوان Firebase المرجعي لجوال بي',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleProbeAcceptanceIframe = async () => {
    if (!extApiEndpoint.trim()) {
      setNotice({ ok: false, msg: 'يرجى إدخال رابط HTTPS الأساسي لبوابة الدفع (Base URL) أولاً' });
      return;
    }
    if (!acceptanceIframeId.trim()) {
      setNotice({ ok: false, msg: 'يرجى إدخال معرف الإطار IframeID لبناء مسار الدفع الصحيح' });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const res = await probeAcceptanceIframePath({
        baseUrl: extApiEndpoint.trim(),
        iframeId: acceptanceIframeId.trim(),
        integrationId: acceptanceIntegrationId.trim(),
      });
      setAcceptanceProbeResult({
        resolvedPathPattern: res.resolvedPathPattern,
        results: res.results,
      });
      const reachableCount = res.results.filter((r) => r.reachable).length;
      setNotice({
        ok: reachableCount > 0,
        msg:
          reachableCount > 0
            ? `تم ضبط وفحص مسار الدفع الصحيح (${res.resolvedPathPattern}) عبر HTTPS`
            : 'تم بناء المسار وحفظ المعرفات لكن تعذر الوصول إلى الخادم المدخل',
      });
    } catch (err) {
      setNotice({
        ok: false,
        msg: err instanceof Error ? err.message : 'تعذر فحص مسار الدفع Iframe',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSelectExternalRail = (railId: 'rail_palpay' | 'rail_jawwalpay') => {
    setSelectedExtRailId(railId);
    setNotice(null);
    setExtApiKey('');
    setExtHmacSecret('');
    setExtMerchantId('');
    setPalpayUserToken('');
    setMpayRootsToken('');
    setMpayProbeResults([]);
    if (railId === 'rail_palpay') {
      setExtApiEndpoint(palpayRail?.apiEndpoint || 'https://mahfazatim2.palpay.ps/api/v1.0');
      setExtVerifyEndpoint(
        palpayRail?.verifyEndpoint || 'https://mahfazatim2.palpay.ps/api/v1.0/palpayaccount/checkPayToFriendAccount'
      );
      setExtAuthMode(palpayRail?.authMode || 'PALPAY_V1');
      setExtHeaderName(palpayRail?.headerName || 'X-PALPAY-UserToken');
      setExtFeeInput((((palpayRail?.feeMinor ?? 150)) / 100).toFixed(2));
    } else {
      // Jawwal Pay MPAY: NEVER prefill guessed URL — keep empty unless explicitly saved by admin
      setExtApiEndpoint(jawwalRail?.apiEndpoint || '');
      setExtVerifyEndpoint(jawwalRail?.verifyEndpoint || '');
      setExtAuthMode(
        jawwalRail?.authMode && jawwalRail.authMode !== 'PALPAY_V1' ? jawwalRail.authMode : 'JAWWALPAY_MPAY'
      );
      setExtHeaderName(jawwalRail?.headerName || 'X-Api-Key');
      setExtFeeInput((((jawwalRail?.feeMinor ?? 150)) / 100).toFixed(2));
    }
  };

  const handleSaveAndTestExternalRail = async (e: React.FormEvent) => {
    e.preventDefault();
    const isJawwal = selectedExtRailId === 'rail_jawwalpay';
    if (!extApiEndpoint.trim()) {
      setNotice({
        ok: false,
        msg: isJawwal
          ? 'يرجى إدخال رابط Jawwal Pay MPAY API الرسمي المعتمد بصيغة HTTPS (لا يُسمح بتخمين العنوان)'
          : 'يرجى إدخال رابط PalPay API Base URL بصيغة HTTPS',
      });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const feeMinor = toMinorUnits(extFeeInput || '0', 'ILS');
      const res = await saveAndTestExternalWalletRail({
        railId: selectedExtRailId,
        walletName: isJawwal ? 'محفظة جوال بي – Jawwal Pay' : 'محفظة بال بي – PalPay',
        walletCode: isJawwal ? 'JWP' : 'PPY',
        apiEndpoint: extApiEndpoint,
        verifyEndpoint: extVerifyEndpoint,
        authMode: extAuthMode,
        headerName: extHeaderName,
        feeMinor,
        supportedCurrencies: ['ILS', 'USD', 'JOD', 'EGP'],
        apiKey: extApiKey,
        hmacSecret: extHmacSecret,
        merchantId: isJawwal ? extMerchantId : undefined,
        palpayUserToken: !isJawwal ? palpayUserToken : undefined,
        palpaySource: !isJawwal ? palpaySource : undefined,
        palpayHisabiVer: !isJawwal ? palpayHisabiVer : undefined,
        palpayDeviceUdid: !isJawwal ? palpayDeviceUdid : undefined,
        palpayTransferMode: !isJawwal ? palpayTransferMode : undefined,
        mpayRootsToken: isJawwal ? mpayRootsToken : undefined,
        mpayWorkflow: isJawwal ? mpayWorkflow : undefined,
        acceptanceIframeId: isJawwal ? acceptanceIframeId : undefined,
        acceptanceIntegrationId: isJawwal ? acceptanceIntegrationId : undefined,
        firebaseProjectId: isJawwal ? jwpFirebaseProjectId : undefined,
        firebaseAppId: isJawwal ? jwpFirebaseAppId : undefined,
        firebaseDatabaseUrl: isJawwal ? jwpFirebaseDbUrl : undefined,
        firebaseStorageBucket: isJawwal ? jwpFirebaseBucket : undefined,
        firebaseApiKey: isJawwal ? jwpFirebaseApiKey : undefined,
        adminUid,
        adminEmail,
        adminRole,
      });
      setExtApiKey('');
      setPalpayUserToken('');
      setMpayRootsToken('');
      setExtHmacSecret('');
      setExtMerchantId('');
      if (isJawwal && jwpFirebaseApiKey.trim()) {
        setJwpFirebaseApiKeySaved(true);
        setJwpFirebaseApiKey('');
      }
      const walletTitle = isJawwal ? 'محفظة جوال بي (Jawwal Pay · MPAY)' : 'محفظة بال بي (PalPay Mahfazati v1.0)';
      setNotice({
        ok: res.connectionStatus === 'CONNECTED',
        msg:
          res.connectionStatus === 'CONNECTED'
            ? `تم ربط ${walletTitle} مباشرة بنجاح (HTTP ${res.httpStatus} · ${res.latencyMs}ms)`
            : `تم حفظ إعدادات ${walletTitle} لكن فحص الاتصال أعاد خطأ: ${res.error || `HTTP ${res.httpStatus}`}`,
      });
    } catch (err) {
      setNotice({ ok: false, msg: err instanceof Error ? err.message : 'تعذر حفظ واختبار ربط المحفظة عبر API' });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSystemRules = async () => {
    setBusy(true);
    try {
      const usdRate = Number(fxUsdToIlsInput);
      const jodRate = Number(fxJodToIlsInput);
      const spread = Math.max(0, Math.min(1000, Math.trunc(Number(fxSpreadBpsInput) || 0)));
      if (!(usdRate > 0 && usdRate <= 50 && jodRate > 0 && jodRate <= 50)) {
        throw new Error('أسعار الصرف يجب أن تكون أرقاماً موجبة صالحة');
      }
      await updateDoc(doc(db, 'system_config', 'global'), {
        over3000IlsFlatFeeMinor: toMinorUnits(over3000FeeInput, 'ILS'),
        monthlySmsFeeIlsMinor: toMinorUnits(monthlySmsFeeInput, 'ILS'),
        fxUsdToIls: usdRate,
        fxJodToIls: jodRate,
        fxSpreadBps: spread,
        globalFxEnabled: globalFxEnabledInput,
        latestAppVersion: latestVersionInput.trim(),
        minAppVersion: minVersionInput.trim(),
        updatedBy: adminEmail,
        updatedAt: serverTimestamp(),
      });
      await logAdminAudit('UPDATE_SYSTEM_RULES', 'SYSTEM_CONFIG', 'global', 'تحديث التعرفة وأسعار الصرف والإصدار');
      setNotice({ ok: true, msg: 'تم اعتماد تحديث سياسة الرسوم وأسعار الصرف والإصدارات مركزياً' });
    } catch (err) {
      setNotice({ ok: false, msg: err instanceof Error ? err.message : 'فشل التحديث' });
    } finally {
      setBusy(false);
    }
  };

  const handleAddMerchant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMerchName.trim() || !newMerchCode.trim()) return;
    setBusy(true);
    setNotice(null);
    try {
      await adminCreateMerchant({
        name: newMerchName,
        merchantCode: newMerchCode,
        category: newMerchCategory,
        city: newMerchCity,
        currency: newMerchCurrency,
        dailyLimitMinor: toMinorUnits(newMerchLimit || '5000', newMerchCurrency),
        adminUid,
        adminEmail,
        adminRole,
      });
      setNewMerchName('');
      setNewMerchCode('');
      setNotice({ ok: true, msg: 'تم تسجيل التاجر المعتمد بنجاح' });
    } catch (err) {
      setNotice({ ok: false, msg: err instanceof Error ? err.message : 'تعذر إضافة التاجر' });
    } finally {
      setBusy(false);
    }
  };

  const handleAddCashAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAgentName.trim() || !newAgentCode.trim() || !newAgentLocation.trim()) return;
    setBusy(true);
    setNotice(null);
    try {
      await adminCreateCashAgent({
        name: newAgentName,
        agentCode: newAgentCode,
        city: newAgentCity,
        location: newAgentLocation,
        workingHours: newAgentHours,
        liquidityIlsMinor: toMinorUnits(newAgentIls || '0', 'ILS'),
        liquidityUsdMinor: 0,
        liquidityJodMinor: 0,
        adminUid,
        adminEmail,
        adminRole,
      });
      setNewAgentName('');
      setNewAgentCode('');
      setNewAgentLocation('');
      setNotice({ ok: true, msg: 'تم اعتماد الوكيل النقدي الجديد وتغذية السيولة بنجاح' });
    } catch (err) {
      setNotice({ ok: false, msg: err instanceof Error ? err.message : 'تعذر إضافة الوكيل' });
    } finally {
      setBusy(false);
    }
  };

  const navItems: Array<{ id: AdminSection; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'nabd_cash_v2', label: 'نبض كاش V2: المواطنين والبطاقات والـ PDF', icon: Users },
    { id: 'nabd_cash_v1', label: 'نبض كاش: الموردون والخدمات API', icon: Plug },
    { id: 'overview', label: 'المركز التنفيذي', icon: Activity },
    { id: 'dual_control_approvals', label: 'الرقابة المزدوجة والاعتمادات المالية', icon: ShieldCheck },
    { id: 'kyc', label: 'توثيق الهوية KYC', icon: ShieldCheck },
    { id: 'wallets_users', label: 'المواطنون والمحافظ', icon: WalletIcon },
    { id: 'recovery', label: 'استعادة الحسابات', icon: KeyRound },
    { id: 'operations', label: 'التحكم والرقابة المزدوجة', icon: Power },
    { id: 'transactions_log', label: 'سجل الحركات المالية', icon: FileSpreadsheet },
    { id: 'corporate_treasury', label: 'الخزينة المؤسسية والمحاسبة', icon: Landmark },
    { id: 'usdt_disbursement', label: 'صرف USDT للمستفيدين', icon: Send },
    { id: 'admin_usdt_topup', label: 'إدارة أرصدة USDT Top Up', icon: WalletIcon },
    { id: 'corporate', label: 'حساب الشركة والصرف', icon: Landmark },
    { id: 'aid', label: 'المساعدات والتمويل', icon: HandHeart },
    { id: 'merchants_agents', label: 'التجار والوكلاء', icon: Store },
    { id: 'fx_engine', label: 'محرك الصرف 12 زوجاً', icon: ArrowLeftRight },
    { id: 'usdt_tron', label: 'إدارة USDT وTRON', icon: ShieldCheck },
    { id: 'tron_treasury_withdrawals', label: 'TRON TREASURY والسحب الخارجي', icon: WalletIcon },
    { id: 'sms_templates', label: 'إدارة قوالب الرسائل', icon: MessageSquare },
    { id: 'messaging_providers', label: 'إدارة مزودي الرسائل SMS', icon: Send },
    { id: 'app_releases', label: 'إصدارات التطبيق و APK', icon: Smartphone },
    { id: 'integrations', label: 'RUKN CONNECT للتكاملات', icon: Plug },
    { id: 'providers_hub', label: 'دليل المزودين وخزنة الأسرار', icon: Globe },
    { id: 'external_providers', label: 'الربط مع مزودات أخرى', icon: Plus },
    { id: 'partner_api', label: 'إدارة API والتكاملات', icon: KeyRound },
    { id: 'partner_docs', label: 'وثائق الشركاء PDF و OpenAPI', icon: BookOpen },
    { id: 'reports', label: 'مركز التقارير والتسويات', icon: Scale },
    { id: 'security_monitoring', label: 'الأمان والنسخ والمراقبة', icon: ShieldAlert },
    { id: 'audit_support', label: 'التدقيق والدعم والصلاحيات', icon: Layers },
  ];

  return (
    <div className="max-w-[1440px] mx-auto px-4 md:px-6 py-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Sidebar */}
        <aside className="lg:col-span-3 space-y-4">
          <div className="bg-[#172C46] text-white rounded-2xl p-5 border border-[#C6A66B]/30">
            <div className="text-xs text-[#C6A66B] font-semibold mb-1">RUKN ADMIN PORTAL</div>
            <div className="text-base font-bold truncate">{adminEmail}</div>
            <div className="text-xs text-slate-300 mt-1">
              الدور: {ROLE_PERMISSIONS[adminRole].labelAr} ({adminRole})
            </div>
            <div className="mt-4 space-y-2">
              {onOpenDeveloperPortal && (
                <button
                  type="button"
                  onClick={onOpenDeveloperPortal}
                  className="w-full flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl bg-[#C6A66B] text-[#091321] text-xs font-extrabold hover:opacity-95 transition-opacity cursor-pointer"
                >
                  <Code2 className="w-4 h-4 shrink-0" />
                  <span>بوابة المطورين والـ API</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setFocusedExtProviderCode('MERSAL');
                  setSection('external_providers');
                }}
                className="w-full flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/50 text-white text-xs font-bold transition-colors cursor-pointer"
              >
                <WalletIcon className="w-4 h-4 shrink-0 text-emerald-300" />
                <span>محفظة مِرسال (MERSAL)</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setFocusedExtProviderCode('LEADERSMS');
                  setSection('external_providers');
                }}
                className="w-full flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/50 text-white text-xs font-bold transition-colors cursor-pointer"
              >
                <Plug className="w-4 h-4 shrink-0 text-sky-300" />
                <span>بوابة الدفع LeaderSMS</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setFocusedExtProviderCode('');
                  setSection('external_providers');
                }}
                className="w-full flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-[#C6A66B]/40 text-white text-xs font-bold transition-colors cursor-pointer"
              >
                <Plus className="w-4 h-4 shrink-0 text-[#C6A66B]" />
                <span>الربط مع مزودات أخرى</span>
              </button>
            </div>
          </div>

          <nav className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-2 space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setSection(item.id)}
                  className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-xs font-semibold transition-colors text-right ${
                    active
                      ? 'bg-[#172C46] text-white'
                      : 'text-[#172C46]/80 dark:text-slate-300 hover:bg-[#F8F7F3] dark:hover:bg-white/5'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0 text-[#C6A66B]" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Main Admin Viewport */}
        <main className="lg:col-span-9 space-y-6">
          {notice && (
            <div
              className={`p-4 rounded-xl text-sm flex items-center justify-between ${
                notice.ok
                  ? 'bg-emerald-500/10 border border-emerald-500/25 text-emerald-800 dark:text-emerald-200'
                  : 'bg-red-500/10 border border-red-500/25 text-red-700 dark:text-red-300'
              }`}
            >
              <span>{notice.msg}</span>
              <button onClick={() => setNotice(null)} className="text-xs underline">
                إغلاق
              </button>
            </div>
          )}

          {section === 'nabd_cash_v2' && (
            <NabdAdminV2Suite onNavigateLegacySection={(id) => setSection(id as AdminSection)} />
          )}
          {section === 'nabd_cash_v1' && <NabdAdminSuite />}

          {/* 1. OVERVIEW */}
          {section === 'overview' && (
            <div className="space-y-6 animate-rukn-enter">
              {/* Overview Filters & Mode Bar */}
              <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs font-bold text-[#0F2942] dark:text-white">
                  ملخص الأداء التنفيذي الفوري (NABD CASH – نبض كاش)
                </div>
                <div className="flex flex-wrap gap-2 text-xs">
                  <select
                    value={ovCurrency}
                    onChange={(e) => setOvCurrency(e.target.value as 'ALL' | Currency)}
                    className="px-3 py-1.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523]"
                  >
                    <option value="ALL">جميع العملات</option>
                    <option value="ILS">ILS</option>
                    <option value="USD">USD</option>
                    <option value="JOD">JOD</option>
                    <option value="EGP">EGP</option>
                  </select>
                  <select
                    value={ovStatus}
                    onChange={(e) => setOvStatus(e.target.value)}
                    className="px-3 py-1.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523]"
                  >
                    <option value="ALL">جميع الحالات</option>
                    <option value="POSTED">POSTED</option>
                    <option value="SETTLED">SETTLED</option>
                    <option value="PENDING">PENDING</option>
                    <option value="REVERSED">REVERSED</option>
                  </select>
                  <div className="inline-flex rounded-xl border border-[#172C46]/15 dark:border-white/15 overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setOvChartMode('DAILY')}
                      className={`px-3 py-1.5 font-bold ${ovChartMode === 'DAILY' ? 'bg-[#172C46] text-white' : ''}`}
                    >
                      يومي
                    </button>
                    <button
                      type="button"
                      onClick={() => setOvChartMode('MONTHLY')}
                      className={`px-3 py-1.5 font-bold ${ovChartMode === 'MONTHLY' ? 'bg-[#172C46] text-white' : ''}`}
                    >
                      شهري
                    </button>
                  </div>
                </div>
              </div>

              {/* 12-Card Executive KPI Matrix */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                {[
                  { label: 'إجمالي المواطنين', val: String(kpis.totalCustomers) },
                  { label: 'المحافظ النشطة', val: String(kpis.activeWallets) },
                  { label: 'إجمالي أرصدة ILS', val: formatMinorUnits(kpis.totalsByCurrency.ILS, 'ILS') },
                  { label: 'أرصدة USD / JOD / EGP', val: `${formatMinorUnits(kpis.totalsByCurrency.USD, 'USD')} · ${formatMinorUnits(kpis.totalsByCurrency.JOD, 'JOD')} · ${formatMinorUnits(kpis.totalsByCurrency.EGP, 'EGP')}` },
                  { label: 'حجم الحركات (ILS)', val: formatMinorUnits(kpis.totalVolumeIls, 'ILS') },
                  { label: 'عدد الحركات المفلترة', val: String(kpis.totalTxCount) },
                  { label: 'إجمالي الإيداعات (ILS)', val: formatMinorUnits(kpis.depositsIls, 'ILS') },
                  { label: 'إجمالي السحوبات (ILS)', val: formatMinorUnits(kpis.withdrawalsIls, 'ILS') },
                  { label: 'إيرادات العمولات والخدمات', val: formatMinorUnits(corpAccount.commissionRevenueIlsMinor + corpAccount.serviceRevenueIlsMinor, 'ILS') },
                  { label: 'المعلقة / المعكوسة', val: `${kpis.pendingTxCount} معلقة · ${kpis.rejectedOrReversedCount} معكوسة` },
                  { label: 'تنبيهات الأمان / التوثيق', val: `${kpis.securityAlertCount} أمان · ${kpis.underReview} KYC` },
                  { label: 'التكاملات الفعالة', val: `${kpis.activeIntegrationsCount} قناة متصلة` },
                ].map((k, idx) => (
                  <div
                    key={idx}
                    className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-4"
                  >
                    <div className="text-xs text-[#172C46]/60 dark:text-slate-400 mb-1.5">{k.label}</div>
                    <div className="text-base font-bold font-mono-tabular text-[#172C46] dark:text-white truncate">{k.val}</div>
                  </div>
                ))}
              </div>

              {/* Daily/Monthly SVG Volume Chart + Currency Distribution */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold text-[#172C46] dark:text-white">
                      حركة التداول المالي ({ovChartMode === 'DAILY' ? 'آخر 7 أيام' : 'آخر 6 أشهر'})
                    </h3>
                    <span className="text-[11px] font-mono-tabular text-[#C6A66B]">
                      {kpis.scopedTxs.length} عملية
                    </span>
                  </div>
                  {(() => {
                    const buckets: Array<{ key: string; label: string; count: number; amountMinor: number }> = [];
                    const now = new Date();
                    if (ovChartMode === 'DAILY') {
                      for (let i = 6; i >= 0; i--) {
                        const d = new Date(now.getTime() - i * 86400000);
                        const k = d.toISOString().slice(0, 10);
                        buckets.push({ key: k, label: k.slice(5), count: 0, amountMinor: 0 });
                      }
                      for (const tx of kpis.scopedTxs) {
                        const ms = tx.createdAt?.toMillis?.();
                        if (!ms) continue;
                        const k = new Date(ms).toISOString().slice(0, 10);
                        const b = buckets.find((x) => x.key === k);
                        if (b) {
                          b.count += 1;
                          b.amountMinor += tx.amountMinor;
                        }
                      }
                    } else {
                      for (let i = 5; i >= 0; i--) {
                        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
                        const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
                        buckets.push({ key: k, label: k, count: 0, amountMinor: 0 });
                      }
                      for (const tx of kpis.scopedTxs) {
                        const ms = tx.createdAt?.toMillis?.();
                        if (!ms) continue;
                        const d = new Date(ms);
                        const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
                        const b = buckets.find((x) => x.key === k);
                        if (b) {
                          b.count += 1;
                          b.amountMinor += tx.amountMinor;
                        }
                      }
                    }
                    const maxAmt = Math.max(100, ...buckets.map((b) => b.amountMinor));
                    return (
                      <div className="space-y-2.5">
                        {buckets.map((b) => (
                          <div key={b.key} className="space-y-1">
                            <div className="flex justify-between text-[11px] font-mono-tabular">
                              <span>{b.label}</span>
                              <span>
                                {b.count} عملية · {(b.amountMinor / 100).toFixed(0)}
                              </span>
                            </div>
                            <svg width="100%" height="8" className="rounded-full overflow-hidden bg-[#EEF1F5] dark:bg-white/10">
                              <rect
                                x="0"
                                y="0"
                                width={`${b.amountMinor > 0 ? Math.max(4, Math.round((b.amountMinor / maxAmt) * 100)) : 0}%`}
                                height="8"
                                rx="4"
                                fill="#172C46"
                              />
                            </svg>
                          </div>
                        ))}
                      </div>
                    );
                  })()}
                </div>

                <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold text-[#172C46] dark:text-white">
                      توزيع السيولة حسب العملة وتحليل الحركات
                    </h3>
                    <span className="text-[11px] font-mono-tabular text-[#C6A66B]">
                      {wallets.length} محفظة مسجلة
                    </span>
                  </div>
                  {(() => {
                    const usdRate = sysConfig.fxUsdToIls ?? 3.65;
                    const jodRate = sysConfig.fxJodToIls ?? 5.15;
                    const egpRate = sysConfig.fxEgpToIls ?? 0.072;
                    const equiv = {
                      ILS: kpis.totalsByCurrency.ILS / 100,
                      USD: (kpis.totalsByCurrency.USD / 100) * usdRate,
                      JOD: (kpis.totalsByCurrency.JOD / 1000) * jodRate,
                      EGP: (kpis.totalsByCurrency.EGP / 100) * egpRate,
                    };
                    const maxVal = Math.max(1, equiv.ILS, equiv.USD, equiv.JOD, equiv.EGP);
                    const bars: Array<{ cur: Currency; label: string; raw: string; pct: number; color: string }> = [
                      {
                        cur: 'ILS',
                        label: 'شيكل إسرائيلي (ILS)',
                        raw: formatMinorUnits(kpis.totalsByCurrency.ILS, 'ILS'),
                        pct: Math.round((equiv.ILS / maxVal) * 100),
                        color: '#172C46',
                      },
                      {
                        cur: 'USD',
                        label: 'دولار أمريكي (USD)',
                        raw: formatMinorUnits(kpis.totalsByCurrency.USD, 'USD'),
                        pct: Math.round((equiv.USD / maxVal) * 100),
                        color: '#C6A66B',
                      },
                      {
                        cur: 'JOD',
                        label: 'دينار أردني (JOD)',
                        raw: formatMinorUnits(kpis.totalsByCurrency.JOD, 'JOD'),
                        pct: Math.round((equiv.JOD / maxVal) * 100),
                        color: '#0F766E',
                      },
                      {
                        cur: 'EGP',
                        label: 'جنيه مصري (EGP)',
                        raw: formatMinorUnits(kpis.totalsByCurrency.EGP, 'EGP'),
                        pct: Math.round((equiv.EGP / maxVal) * 100),
                        color: '#1D4ED8',
                      },
                    ];
                    return (
                      <div className="space-y-4 pt-1">
                        {bars.map((b) => (
                          <div key={b.cur} className="space-y-1.5">
                            <div className="flex justify-between text-xs">
                              <span className="font-semibold text-[#172C46] dark:text-slate-200">{b.label}</span>
                              <span className="font-mono-tabular font-bold">{b.raw}</span>
                            </div>
                            <svg width="100%" height="10" className="rounded-full overflow-hidden bg-[#EEF1F5] dark:bg-white/10">
                              <rect
                                x="0"
                                y="0"
                                width={`${Math.max(b.pct, b.raw.startsWith('0.00') ? 0 : 4)}%`}
                                height="10"
                                rx="5"
                                fill={b.color}
                              />
                            </svg>
                          </div>
                        ))}
                        <div className="pt-2 border-t border-[#172C46]/10 dark:border-white/10 text-xs flex justify-between font-mono-tabular">
                          <span>حصة المساعدات المصروفة (ILS):</span>
                          <span className="font-bold">{formatMinorUnits(kpis.aidDisbursedIls, 'ILS')}</span>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              </div>
            </div>
          )}

          {/* 2. KYC VERIFICATION ENGINE */}
          {section === 'kyc' && (
            <div className="animate-rukn-enter">
              <KycVerificationWorkbench
                kycCases={kycCases}
                customers={customers}
                selectedKycCase={selectedKycCase}
                selectedPrivateProfile={selectedPrivateProfile}
                canApproveKyc={perms.canApproveKyc}
                adminUid={adminUid}
                adminEmail={adminEmail}
                adminRole={adminRole}
                busy={busy}
                onSelectCase={handleSelectKycCase}
                onDecideCase={handleKycWorkbenchDecision}
              />
            </div>
          )}

          {/* 2B. CITIZENS & WALLETS DIRECTORY */}
          {section === 'wallets_users' && (
            <CitizensManagementPanel
              adminUid={adminUid}
              adminEmail={adminEmail}
              adminRole={adminRole}
              canControlOperations={perms.canControlOperations}
              customers={customers}
              wallets={wallets}
              kycCases={kycCases}
              transactions={transactions}
              withdrawals={withdrawals}
              userSessions={userSessions}
              onInspectLimitsDrawer={(cust) => {
                setInspectCust(cust);
                setDrawerDailyLimit(
                  typeof cust.dailyTransferLimitMinor === 'number'
                    ? (cust.dailyTransferLimitMinor / 100).toFixed(2)
                    : ''
                );
                setDrawerMonthlyLimit(
                  typeof cust.monthlyTransferLimitMinor === 'number'
                    ? (cust.monthlyTransferLimitMinor / 100).toFixed(2)
                    : ''
                );
                setDrawerFreezeReason(cust.frozenReason || 'إجراء رقابي من الإدارة');
              }}
              onOpenKycCase={(kycCase) => {
                handleSelectKycCase(kycCase);
                setSection('kyc');
              }}
              onNotice={setNotice}
            />
          )}

          {/* 3. CUSTOMER ACCESS RECOVERY CENTER */}
          {section === 'recovery' && (
            <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-5 animate-rukn-enter">
              <div>
                <h2 className="text-lg font-bold text-[#172C46] dark:text-white">
                  CUSTOMER ACCESS RECOVERY CENTER – مركز استعادة الحسابات
                </h2>
                <p className="text-xs text-[#172C46]/65 dark:text-slate-400">
                  لا تعرض كلمات المرور أو رموز OTP للإدارة مطلقاً — يتم إرسال رمز الاستعادة للرقم الموثق فقط مع توثيق التدقيق.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <input
                  value={recoveryQuery}
                  onChange={(e) => setRecoveryQuery(e.target.value)}
                  placeholder="بحث برقم الهوية، الجوال، اسم المستخدم، رقم الحساب RKN..."
                  className="md:col-span-2 px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm"
                />
                <button
                  onClick={handleRecoverySearch}
                  disabled={busy}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#172C46] text-white text-sm font-semibold"
                >
                  <Search className="w-4 h-4" />
                  بحث عن المواطن
                </button>
              </div>

              <input
                value={recoveryReason}
                onChange={(e) => setRecoveryReason(e.target.value)}
                placeholder="سبب إجراء الاستعادة (إلزامي لسجل التدقيق)"
                className="w-full px-3.5 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs"
              />

              <div className="space-y-3">
                {recoveryFound.map(({ account, priv }) => (
                  <div
                    key={account.uid}
                    className="p-4 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#172C46]/10 dark:border-white/10 flex flex-wrap items-center justify-between gap-4"
                  >
                    <div className="text-xs space-y-1">
                      <div className="text-sm font-bold text-[#172C46] dark:text-white">{account.displayName}</div>
                      <div className="font-mono-tabular text-[#172C46]/70 dark:text-slate-400">
                        @{account.username} · {account.accountNumber} · {priv ? maskPhone(priv.phoneE164) : 'لا يوجد هاتف'} · {account.kycStatus}
                      </div>
                    </div>
                    {perms.canRecoverAccess && (
                      <div className="flex flex-wrap gap-2">
                        <button
                          onClick={() => handleRecoveryDispatch({ account, priv }, 'USERNAME_SMS')}
                          className="px-3 py-1.5 rounded-lg bg-[#172C46] text-white text-xs font-semibold"
                        >
                          إرسال اسم المستخدم SMS
                        </button>
                        <button
                          onClick={() => handleRecoveryDispatch({ account, priv }, 'PASSWORD_RESET_OTP')}
                          className="px-3 py-1.5 rounded-lg bg-[#C6A66B] text-[#172C46] text-xs font-bold"
                        >
                          إرسال رمز إعادة تعيين
                        </button>
                        <button
                          onClick={() => handleRecoveryDispatch({ account, priv }, 'RESEND_ACTIVATION')}
                          className="px-3 py-1.5 rounded-lg border border-[#172C46]/20 dark:border-white/20 text-xs font-semibold"
                        >
                          إعادة إرسال التفعيل
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 4. FINANCIAL OPERATIONS CONTROL CENTER + MAKER-CHECKER QUEUE */}
          {section === 'operations' && (
            <div className="space-y-6 animate-rukn-enter">
              {/* Maker-Checker Dual Approval Queue */}
              <div className="bg-white dark:bg-[#122238] border border-[#C6A66B]/35 rounded-2xl p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-bold text-[#172C46] dark:text-white">
                      طابور الرقابة المزدوجة (Maker-Checker Approvals)
                    </h2>
                    <p className="text-xs text-[#172C46]/65 dark:text-slate-400">
                      موافقة إدارية ثنائية مستقلة على الإجراءات الحساسة (تجميد حساب، تعديل سقف، عكس قيد، تفعيل مزود).
                    </p>
                  </div>
                  <span className="font-mono-tabular text-xs font-bold text-[#C6A66B]">
                    {approvalRequests.filter((a) => a.status === 'PENDING').length} بانتظار الاعتماد
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-4 gap-2.5 text-xs">
                  <select
                    value={newAppType}
                    onChange={(e) => setNewAppType(e.target.value as ApprovalRequestDoc['actionType'])}
                    className="px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523]"
                  >
                    <option value="CUSTOMER_LIMIT_CHANGE">تعديل سقف عميل</option>
                    <option value="CUSTOMER_FREEZE">تجميد حساب عميل</option>
                    <option value="REVERSAL_APPROVAL">اعتماد قيد عكسي</option>
                    <option value="LARGE_TRANSFER">حوالة مالية كبرى</option>
                    <option value="PROVIDER_ACTIVATION">تفعيل مزود تكامل</option>
                    <option value="CONFIG_CHANGE">تعديل إعدادات النظام</option>
                  </select>
                  <input
                    value={newAppTitle}
                    onChange={(e) => setNewAppTitle(e.target.value)}
                    placeholder="عنوان طلب الاعتماد *"
                    className="px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523]"
                  />
                  <input
                    value={newAppTargetId}
                    onChange={(e) => setNewAppTargetId(e.target.value)}
                    placeholder="معرّف الهدف (UID / TX / Rail)"
                    className="px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular"
                    dir="ltr"
                  />
                  <div className="flex gap-2">
                    <input
                      value={newAppReason}
                      onChange={(e) => setNewAppReason(e.target.value)}
                      placeholder="المبرر الرقابي *"
                      className="flex-1 px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523]"
                    />
                    <button
                      type="button"
                      disabled={busy || !newAppTitle.trim() || !newAppReason.trim()}
                      onClick={async () => {
                        setBusy(true);
                        try {
                          await submitApprovalRequest({
                            actionType: newAppType,
                            targetType: 'OPERATION',
                            targetId: newAppTargetId.trim() || 'SYSTEM',
                            title: newAppTitle.trim(),
                            reason: newAppReason.trim(),
                            requestedByUid: adminUid,
                            requestedByEmail: adminEmail,
                          });
                          setNewAppTitle('');
                          setNewAppTargetId('');
                          setNewAppReason('');
                          setNotice({ ok: true, msg: 'تم رفع طلب الاعتماد إلى طابور الرقابة المزدوجة' });
                        } catch (err) {
                          setNotice({ ok: false, msg: err instanceof Error ? err.message : 'تعذر إنشاء الطلب' });
                        } finally {
                          setBusy(false);
                        }
                      }}
                      className="px-3 py-2 rounded-xl bg-[#172C46] text-white font-bold disabled:opacity-45"
                    >
                      رفع
                    </button>
                  </div>
                </div>

                {approvalRequests.length > 0 && (
                  <div className="space-y-2 pt-2">
                    {approvalRequests.slice(0, 12).map((apr) => (
                      <div
                        key={apr.approvalId}
                        className="p-3.5 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] flex flex-wrap items-center justify-between gap-3 text-xs"
                      >
                        <div>
                          <div className="font-bold">
                            {apr.title}{' '}
                            <span className="font-mono-tabular text-[10px] text-[#C6A66B]">({apr.actionType})</span>
                          </div>
                          <div className="text-[11px] text-[#172C46]/70 dark:text-slate-400">
                            الهدف: <span className="font-mono-tabular">{apr.targetId}</span> · منشئ الطلب: {apr.requestedByEmail} · السبب: {apr.reason}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <span
                            className={`px-2 py-0.5 rounded font-mono-tabular font-bold text-[10px] ${
                              apr.status === 'APPROVED'
                                ? 'bg-emerald-500/15 text-emerald-700'
                                : apr.status === 'REJECTED'
                                ? 'bg-red-500/15 text-red-700'
                                : 'bg-amber-500/15 text-amber-700'
                            }`}
                          >
                            {apr.status}
                          </span>
                          {apr.status === 'PENDING' && (
                            <>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={async () => {
                                  setBusy(true);
                                  try {
                                    await decideApprovalRequest({
                                      approval: apr,
                                      decision: 'APPROVED',
                                      adminUid,
                                      adminEmail,
                                      adminRole,
                                      decisionNote: appDecisionNote,
                                    });
                                    setNotice({ ok: true, msg: `تم اعتماد الطلب ${apr.title}` });
                                  } catch (err) {
                                    setNotice({ ok: false, msg: err instanceof Error ? err.message : 'تعذر الاعتماد' });
                                  } finally {
                                    setBusy(false);
                                  }
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-bold"
                              >
                                <CheckCircle2 className="w-3 h-3" />
                                اعتماد
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={async () => {
                                  setBusy(true);
                                  try {
                                    await decideApprovalRequest({
                                      approval: apr,
                                      decision: 'REJECTED',
                                      adminUid,
                                      adminEmail,
                                      adminRole,
                                      decisionNote: appDecisionNote,
                                    });
                                    setNotice({ ok: true, msg: `تم رفض الطلب ${apr.title}` });
                                  } catch (err) {
                                    setNotice({ ok: false, msg: err instanceof Error ? err.message : 'تعذر الرفض' });
                                  } finally {
                                    setBusy(false);
                                  }
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-red-600 text-white font-bold"
                              >
                                <XCircle className="w-3 h-3" />
                                رفض
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-4">
                <h2 className="text-lg font-bold text-[#172C46] dark:text-white">
                  مفاتيح التحكم المركزية وإيقاف النظام المالي
                </h2>
                <input
                  value={killReason}
                  onChange={(e) => setKillReason(e.target.value)}
                  placeholder="سبب التعديل (يسجل في Audit Logs)"
                  className="w-full px-3.5 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs"
                />
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {[
                    { key: 'globalTransfersEnabled', label: 'GLOBAL_TRANSFERS_ENABLED (التحويلات)' },
                    { key: 'globalDepositsEnabled', label: 'GLOBAL_DEPOSITS_ENABLED (الإيداعات)' },
                    { key: 'globalWithdrawalsEnabled', label: 'GLOBAL_WITHDRAWALS_ENABLED (السحب النقدي)' },
                    { key: 'globalMerchantPaymentsEnabled', label: 'GLOBAL_MERCHANT_PAYMENTS_ENABLED (التجار)' },
                    { key: 'globalAidTransfersEnabled', label: 'GLOBAL_AID_TRANSFERS_ENABLED (تحويل المساعدات)' },
                    { key: 'globalCustomerRegistrationEnabled', label: 'GLOBAL_CUSTOMER_REGISTRATION_ENABLED (التسجيل)' },
                    { key: 'maintenanceMode', label: 'MAINTENANCE_MODE (وضع الصيانة)' },
                  ].map((sw) => {
                    const enabled = Boolean(sysConfig[sw.key as keyof SystemConfigDoc]);
                    return (
                      <div
                        key={sw.key}
                        className="p-3.5 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] flex items-center justify-between gap-3"
                      >
                        <span className="text-xs font-mono-tabular font-semibold">{sw.label}</span>
                        <button
                          onClick={() => handleToggleKillSwitch(sw.key as keyof SystemConfigDoc, !enabled)}
                          className={`px-3.5 py-1.5 rounded-lg text-xs font-bold ${
                            enabled ? 'bg-emerald-600 text-white' : 'bg-red-600 text-white'
                          }`}
                        >
                          {enabled ? 'مفعل' : 'موقوف'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h3 className="text-base font-bold text-[#172C46] dark:text-white">
                    مراقبة دفتر الأستاذ المزدوج والعمليات ({transactions.length})
                  </h3>
                  <input
                    value={opSearch}
                    onChange={(e) => setOpSearch(e.target.value)}
                    placeholder="بحث برقم المرجع أو الاسم..."
                    className="px-3.5 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs"
                  />
                </div>
                <input
                  value={revReason}
                  onChange={(e) => setRevReason(e.target.value)}
                  placeholder="سبب القيد العكسي عند التصحيح..."
                  className="w-full px-3.5 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs"
                />
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-right">
                    <thead>
                      <tr className="border-b border-[#172C46]/15 dark:border-white/15 text-[#172C46]/60 dark:text-slate-400">
                        <th className="py-2 px-2">المرجع</th>
                        <th className="py-2 px-2">النوع</th>
                        <th className="py-2 px-2">المرسل ← المستفيد</th>
                        <th className="py-2 px-2">المبلغ</th>
                        <th className="py-2 px-2">العمولة</th>
                        <th className="py-2 px-2">المصدر</th>
                        <th className="py-2 px-2">الحالة</th>
                        <th className="py-2 px-2">إجراء محاسبي</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#172C46]/10 dark:divide-white/10 font-mono-tabular">
                      {transactions
                        .filter(
                          (t) =>
                            !opSearch.trim() ||
                            t.referenceNumber.toLowerCase().includes(opSearch.toLowerCase()) ||
                            (t.senderName || '').toLowerCase().includes(opSearch.toLowerCase()) ||
                            (t.recipientName || '').toLowerCase().includes(opSearch.toLowerCase())
                        )
                        .slice(0, 25)
                        .map((tx) => (
                          <tr key={tx.txId}>
                            <td className="py-2.5 px-2 font-bold">{tx.referenceNumber}</td>
                            <td className="py-2.5 px-2">{tx.type}</td>
                            <td className="py-2.5 px-2 font-sans">
                              {tx.senderName || tx.senderUid.slice(0, 6)} ← {tx.recipientName || tx.recipientUid.slice(0, 6)}
                            </td>
                            <td className="py-2.5 px-2">{formatMinorUnits(tx.amountMinor, tx.currency)}</td>
                            <td className="py-2.5 px-2">{formatMinorUnits(tx.feeMinor, tx.currency)}</td>
                            <td className="py-2.5 px-2">{tx.lineageClassification}</td>
                            <td className="py-2.5 px-2">{tx.status}</td>
                            <td className="py-2.5 px-2">
                              {tx.status === 'POSTED' && tx.type !== 'REVERSAL' && perms.canControlOperations ? (
                                <button
                                  onClick={async () => {
                                    try {
                                      const revRef = await adminReverseLedgerTransaction({
                                        originalTx: tx,
                                        adminUid,
                                        adminEmail,
                                        adminRole,
                                        reason: revReason,
                                      });
                                      setNotice({ ok: true, msg: `تم ترحيل قيد عكسي معتمد برقم مرجع ${revRef}` });
                                    } catch (err) {
                                      setNotice({ ok: false, msg: err instanceof Error ? err.message : 'تعذر العكس' });
                                    }
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-600 text-white text-[11px] font-semibold"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  قيد عكسي
                                </button>
                              ) : (
                                <span className="text-[#172C46]/40 dark:text-slate-500">—</span>
                              )}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* 5. CORPORATE FINANCIAL ACCOUNT & DISBURSEMENTS */}
          {section === 'corporate' && (
            <div className="space-y-6 animate-rukn-enter">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                {[
                  { label: 'الرصيد التشغيلي للشركة', val: formatMinorUnits(corpAccount.operatingBalanceIlsMinor, 'ILS') },
                  { label: 'إيرادات العمولات', val: formatMinorUnits(corpAccount.commissionRevenueIlsMinor, 'ILS') },
                  { label: 'إيرادات الاشتراكات', val: formatMinorUnits(corpAccount.subscriptionRevenueIlsMinor, 'ILS') },
                  { label: 'مستحقات التجار والوكلاء', val: formatMinorUnits(corpAccount.merchantPayablesIlsMinor + corpAccount.agentPayablesIlsMinor, 'ILS') },
                ].map((c, idx) => (
                  <div key={idx} className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-4">
                    <div className="text-xs text-[#172C46]/60 dark:text-slate-400 mb-1">{c.label}</div>
                    <div className="text-base font-bold font-mono-tabular">{c.val}</div>
                  </div>
                ))}
              </div>

              <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-4">
                <h3 className="text-base font-bold text-[#172C46] dark:text-white">
                  الصرف المؤسسي / الإيداع / تخصيص المساعدة لمواطن
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <select
                    value={disbTargetUid || customers[0]?.uid || ''}
                    onChange={(e) => setDisbTargetUid(e.target.value)}
                    className="px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm"
                  >
                    {customers.map((c) => (
                      <option key={c.uid} value={c.uid}>
                        {c.displayName} ({c.accountNumber} · {c.kycStatus})
                      </option>
                    ))}
                  </select>
                  <select
                    value={disbType}
                    onChange={(e) => setDisbType(e.target.value as typeof disbType)}
                    className="px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm"
                  >
                    <option value="PERSONAL_DEPOSIT">إيداع رصيد شخصي موثق</option>
                    <option value="CORPORATE_DISBURSEMENT">تحويل صادر من حساب الشركة</option>
                    <option value="AID_ALLOCATION">صرف منحة / مساعدة خارجية</option>
                  </select>
                  <select
                    value={disbCurrency}
                    onChange={(e) => setDisbCurrency(e.target.value as Currency)}
                    className="px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm font-mono-tabular"
                  >
                    <option value="ILS">ILS</option>
                    <option value="USD">USD</option>
                    <option value="JOD">JOD</option>
                    <option value="EGP">EGP</option>
                  </select>
                  <input
                    value={disbAmount}
                    onChange={(e) => setDisbAmount(e.target.value)}
                    placeholder="المبلغ (مثال: 500)"
                    className="px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm font-mono-tabular"
                    dir="ltr"
                  />
                  {disbType === 'AID_ALLOCATION' && (
                    <select
                      value={disbProgramId || aidPrograms[0]?.programId || ''}
                      onChange={(e) => setDisbProgramId(e.target.value)}
                      className="md:col-span-2 px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm"
                    >
                      {aidPrograms.map((p) => (
                        <option key={p.programId} value={p.programId}>
                          {p.name} ({p.funderName})
                        </option>
                      ))}
                    </select>
                  )}
                  <input
                    value={disbReason}
                    onChange={(e) => setDisbReason(e.target.value)}
                    placeholder="سبب الترحيل المالي..."
                    className="md:col-span-2 px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm"
                  />
                </div>
                <button
                  onClick={handleExecuteDisbursement}
                  disabled={busy || !disbAmount.trim() || !perms.canManageCorporate}
                  className="px-6 py-2.5 rounded-xl bg-[#C6A66B] text-[#172C46] text-sm font-bold hover:bg-[#b59457] disabled:opacity-45"
                >
                  تنفيذ القيد المحاسبي وإيداع الرصيد
                </button>
              </div>

              <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-4">
                <div className="flex items-center gap-2">
                  <FileSpreadsheet className="w-5 h-5 text-[#C6A66B]" />
                  <h3 className="text-base font-bold text-[#172C46] dark:text-white">التحويل الجماعي (استيراد CSV / Excel)</h3>
                </div>
                <textarea
                  rows={4}
                  value={bulkCsv}
                  onChange={(e) => setBulkCsv(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs font-mono-tabular"
                  dir="ltr"
                />
                <button
                  onClick={handleValidateBulk}
                  disabled={busy}
                  className="px-5 py-2 rounded-xl bg-[#172C46] text-white text-xs font-semibold"
                >
                  فحص الملف وإصدار تقرير المراجعة
                </button>
                {bulkReport && (
                  <div className="p-4 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] text-xs space-y-2">
                    <div className="font-bold">
                      إجمالي الصفوف: {bulkReport.totalRows} · صالحة: {bulkReport.validRows} · مرفوضة: {bulkReport.invalidRows} · الإجمالي:{' '}
                      {formatMinorUnits(bulkReport.totalAmountMinor, 'ILS')}
                    </div>
                    {bulkReport.rows.map((r) => (
                      <div key={r.rowNumber} className="flex justify-between font-mono-tabular">
                        <span>
                          #{r.rowNumber} {r.identifier} ({r.fullName})
                        </span>
                        <span className={r.valid ? 'text-emerald-600' : 'text-red-600'}>
                          {r.valid ? formatMinorUnits(r.amountMinor, 'ILS') : r.error}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 6. EXTERNAL FUNDING & AID ENGINE */}
          {section === 'aid' && (
            <div className="space-y-6 animate-rukn-enter">
              <form
                onSubmit={handleCreateAidProgram}
                className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-4"
              >
                <h2 className="text-lg font-bold text-[#172C46] dark:text-white">
                  إنشاء برنامج تمويل ومساعدات جديد – RUKN AID ENGINE
                </h2>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <input
                    value={progName}
                    onChange={(e) => setProgName(e.target.value)}
                    placeholder="اسم البرنامج *"
                    className="px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm"
                  />
                  <input
                    value={progFunder}
                    onChange={(e) => setProgFunder(e.target.value)}
                    placeholder="الجهة الممولة *"
                    className="px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm"
                  />
                  <input
                    value={progSourceId}
                    onChange={(e) => setProgSourceId(e.target.value)}
                    placeholder="معرف مصدر التمويل (مثال: FND-2026) *"
                    className="px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm font-mono-tabular"
                  />
                  <input
                    value={progTotal}
                    onChange={(e) => setProgTotal(e.target.value)}
                    placeholder="إجمالي التمويل (ILS)"
                    className="px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm font-mono-tabular"
                  />
                  <input
                    value={progCap}
                    onChange={(e) => setProgCap(e.target.value)}
                    placeholder="سقف المستفيد (ILS)"
                    className="px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm font-mono-tabular"
                  />
                </div>
                <div className="flex flex-wrap gap-5 text-xs">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={progAllowTransfer} onChange={(e) => setProgAllowTransfer(e.target.checked)} />
                    <span>allow_transfer (حرة – تصنف PERSONAL بعد التحويل)</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={progAllowCash} onChange={(e) => setProgAllowCash(e.target.checked)} />
                    <span>allow_cash_withdrawal</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={progAllowMerchant} onChange={(e) => setProgAllowMerchant(e.target.checked)} />
                    <span>allow_merchant_purchase</span>
                  </label>
                </div>
                <button type="submit" disabled={busy} className="px-5 py-2.5 rounded-xl bg-[#172C46] text-white text-xs font-semibold">
                  اعتماد برنامج المساعدة
                </button>
              </form>

              <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-3">
                <h3 className="text-base font-bold">البرامج التمويلية النشطة وسلسلة التتبع ({aidPrograms.length})</h3>
                {aidPrograms.map((p) => (
                  <div key={p.programId} className="p-4 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] text-xs space-y-1">
                    <div className="flex justify-between font-bold text-sm">
                      <span>{p.name}</span>
                      <span className="font-mono-tabular text-[#C6A66B]">{p.fundingSourceId}</span>
                    </div>
                    <div className="text-[#172C46]/70 dark:text-slate-400">
                      الممول: {p.funderName} · المصروف: {formatMinorUnits(p.disbursedMinor, p.currency)} /{' '}
                      {formatMinorUnits(p.totalFundingMinor, p.currency)}
                    </div>
                    <div className="font-mono-tabular text-[#172C46]/65 dark:text-slate-400">
                      التصنيف بعد التحويل: {p.classificationAfterTransfer} · تحويل:{' '}
                      {p.allowTransfer ? 'مسموح' : 'مقيد'} · سحب نقدي: {p.allowCashWithdrawal ? 'مسموح' : 'ممنوع'}
                    </div>
                  </div>
                ))}
                {aidAllocations.length > 0 && (
                  <div className="pt-3 border-t border-[#172C46]/10 dark:border-white/10 text-xs">
                    <div className="font-bold mb-2">التخصيصات الفردية ({aidAllocations.length})</div>
                    {aidAllocations.map((al) => (
                      <div key={al.allocationId} className="flex justify-between py-1 font-mono-tabular">
                        <span>{al.beneficiaryName || al.uid} ← {al.programName}</span>
                        <span>{formatMinorUnits(al.amountMinor, al.currency)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 7. MERCHANTS & CASH AGENTS */}
          {section === 'merchants_agents' && (
            <div className="space-y-6 animate-rukn-enter">
              <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-4">
                <h2 className="text-base font-bold text-[#172C46] dark:text-white">
                  طلبات السحب النقدي قيد الصرف لدى الوكلاء ({withdrawals.length})
                </h2>
                <div className="space-y-2.5">
                  {withdrawals.map((wd) => (
                    <div
                      key={wd.withdrawalId}
                      className="p-3.5 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] flex flex-wrap items-center justify-between gap-3 text-xs"
                    >
                      <div>
                        <div className="font-bold">{wd.agentName}</div>
                        <div className="font-mono-tabular text-[#172C46]/65 dark:text-slate-400">
                          {formatMinorUnits(wd.amountMinor, wd.currency)} (رسوم 0.00) · الرمز: {wd.qrCodeDisplay} · {wd.status}
                        </div>
                      </div>
                      {['CREATED', 'PENDING', 'RESERVED'].includes(wd.status) && perms.canManageMerchantsAgents && (
                        <button
                          onClick={() =>
                            adminSettleCashWithdrawalOrder({
                              withdrawal: wd,
                              adminUid,
                              adminEmail,
                              adminRole,
                            })
                          }
                          className="px-3.5 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold"
                        >
                          تأكيد صرف النقد والتسوية
                        </button>
                      )}
                    </div>
                  ))}
                  {withdrawals.length === 0 && <p className="text-xs text-[#172C46]/60">لا توجد طلبات سحب حالياً.</p>}
                </div>
              </div>

              {perms.canManageMerchantsAgents && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <form
                    onSubmit={handleAddMerchant}
                    className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-3"
                  >
                    <h3 className="text-sm font-bold flex items-center gap-2">
                      <Plus className="w-4 h-4 text-[#C6A66B]" />
                      تسجيل تاجر جديد معتمد
                    </h3>
                    <div className="grid grid-cols-2 gap-2.5 text-xs">
                      <input
                        value={newMerchName}
                        onChange={(e) => setNewMerchName(e.target.value)}
                        placeholder="اسم المتجر *"
                        className="px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523]"
                      />
                      <input
                        value={newMerchCode}
                        onChange={(e) => setNewMerchCode(e.target.value)}
                        placeholder="الكود (MRC-...) *"
                        className="px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular"
                        dir="ltr"
                      />
                      <input
                        value={newMerchCategory}
                        onChange={(e) => setNewMerchCategory(e.target.value)}
                        placeholder="التصنيف"
                        className="px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523]"
                      />
                      <input
                        value={newMerchCity}
                        onChange={(e) => setNewMerchCity(e.target.value)}
                        placeholder="المدينة"
                        className="px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523]"
                      />
                      <select
                        value={newMerchCurrency}
                        onChange={(e) => setNewMerchCurrency(e.target.value as Currency)}
                        className="px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523]"
                      >
                        <option value="ILS">ILS</option>
                        <option value="USD">USD</option>
                        <option value="JOD">JOD</option>
                      </select>
                      <input
                        value={newMerchLimit}
                        onChange={(e) => setNewMerchLimit(e.target.value)}
                        placeholder="السقف اليومي"
                        className="px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular"
                        dir="ltr"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={busy || !newMerchName.trim() || !newMerchCode.trim()}
                      className="px-4 py-2 rounded-xl bg-[#172C46] text-white text-xs font-semibold disabled:opacity-50"
                    >
                      اعتماد التاجر الجديد
                    </button>
                  </form>

                  <form
                    onSubmit={handleAddCashAgent}
                    className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-3"
                  >
                    <h3 className="text-sm font-bold flex items-center gap-2">
                      <Plus className="w-4 h-4 text-[#C6A66B]" />
                      إضافة وكيل سحب نقدي معتمد
                    </h3>
                    <div className="grid grid-cols-2 gap-2.5 text-xs">
                      <input
                        value={newAgentName}
                        onChange={(e) => setNewAgentName(e.target.value)}
                        placeholder="اسم مركز الصرف *"
                        className="px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523]"
                      />
                      <input
                        value={newAgentCode}
                        onChange={(e) => setNewAgentCode(e.target.value)}
                        placeholder="الكود (AGN-...) *"
                        className="px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular"
                        dir="ltr"
                      />
                      <input
                        value={newAgentCity}
                        onChange={(e) => setNewAgentCity(e.target.value)}
                        placeholder="المدينة"
                        className="px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523]"
                      />
                      <input
                        value={newAgentLocation}
                        onChange={(e) => setNewAgentLocation(e.target.value)}
                        placeholder="العنوان التفصيلي *"
                        className="px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523]"
                      />
                      <input
                        value={newAgentHours}
                        onChange={(e) => setNewAgentHours(e.target.value)}
                        placeholder="ساعات العمل"
                        className="px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523]"
                      />
                      <input
                        value={newAgentIls}
                        onChange={(e) => setNewAgentIls(e.target.value)}
                        placeholder="سيولة افتتاحية (ILS)"
                        className="px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular"
                        dir="ltr"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={busy || !newAgentName.trim() || !newAgentCode.trim() || !newAgentLocation.trim()}
                      className="px-4 py-2 rounded-xl bg-[#C6A66B] text-[#172C46] text-xs font-bold disabled:opacity-50"
                    >
                      اعتماد الوكيل النقدي
                    </button>
                  </form>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-3">
                  <h3 className="text-sm font-bold flex items-center gap-2">
                    <Store className="w-4 h-4 text-[#C6A66B]" />
                    التجار المعتمدون ({merchants.length})
                  </h3>
                  {merchants.map((m) => (
                    <div key={m.merchantId} className="p-3.5 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] text-xs space-y-2">
                      <div className="font-bold flex justify-between">
                        <span>{m.name}</span>
                        <span className="font-mono-tabular text-[#C6A66B]">{m.merchantCode} · {m.status}</span>
                      </div>
                      <div className="text-[#172C46]/65 dark:text-slate-400 font-mono-tabular">
                        {m.category} · {m.city} · مستحق التسوية: {formatMinorUnits(m.settlementBalanceMinor, m.currency)}
                      </div>
                      <div className="flex flex-wrap gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => setQrMerchant(m)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#172C46] text-white font-semibold"
                        >
                          <QrCode className="w-3 h-3 text-[#C6A66B]" />
                          عرض QR التاجر
                        </button>
                        {perms.canManageMerchantsAgents && (
                          <>
                            {m.settlementBalanceMinor > 0 && (
                              <button
                                onClick={() =>
                                  adminSettleMerchantPayable({ merchant: m, adminUid, adminEmail, adminRole })
                                    .then(() => setNotice({ ok: true, msg: `تمت تسوية مستحقات ${m.name}` }))
                                    .catch((e) => setNotice({ ok: false, msg: e.message }))
                                }
                                className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-semibold"
                              >
                                تسوية الرصيد
                              </button>
                            )}
                            <button
                              onClick={() =>
                                adminToggleMerchantStatus({ merchant: m, adminUid, adminEmail, adminRole })
                                  .then(() => setNotice({ ok: true, msg: `تم تحديث حالة ${m.name}` }))
                                  .catch((e) => setNotice({ ok: false, msg: e.message }))
                              }
                              className="px-2.5 py-1 rounded-lg border border-[#172C46]/20 dark:border-white/20 font-semibold"
                            >
                              {m.status === 'APPROVED' ? 'إيقاف التاجر' : 'تفعيل التاجر'}
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-3">
                  <h3 className="text-sm font-bold flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-[#C6A66B]" />
                    الوكلاء النقديون والسيولة ({agents.length})
                  </h3>
                  {agents.map((ag) => (
                    <div key={ag.agentId} className="p-3.5 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] text-xs space-y-2">
                      <div className="font-bold flex justify-between">
                        <span>{ag.name}</span>
                        <span className="font-mono-tabular text-[#C6A66B]">{ag.agentCode} · {ag.status}</span>
                      </div>
                      <div className="text-[#172C46]/65 dark:text-slate-400 font-mono-tabular">
                        ILS: {formatMinorUnits(ag.liquidityIlsMinor, 'ILS')} · USD: {formatMinorUnits(ag.liquidityUsdMinor, 'USD')} · مستحق التسوية:{' '}
                        {formatMinorUnits(ag.settlementDueMinor, 'ILS')}
                      </div>
                      {perms.canManageMerchantsAgents && (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <input
                            value={topUpAmounts[ag.agentId] || ''}
                            onChange={(e) => setTopUpAmounts({ ...topUpAmounts, [ag.agentId]: e.target.value })}
                            placeholder="مبلغ تغذية ILS"
                            className="w-28 px-2.5 py-1 rounded-lg border border-[#172C46]/15 dark:border-white/15 bg-white dark:bg-[#122238] font-mono-tabular"
                            dir="ltr"
                          />
                          <button
                            onClick={() => {
                              const raw = topUpAmounts[ag.agentId] || '5000';
                              adminTopUpCashAgentLiquidity({
                                agent: ag,
                                currency: 'ILS',
                                amountMinor: toMinorUnits(raw, 'ILS'),
                                adminUid,
                                adminEmail,
                                adminRole,
                              })
                                .then(() => {
                                  setTopUpAmounts({ ...topUpAmounts, [ag.agentId]: '' });
                                  setNotice({ ok: true, msg: `تمت تغذية سيولة ${ag.name}` });
                                })
                                .catch((e) => setNotice({ ok: false, msg: e.message }));
                            }}
                            className="px-2.5 py-1 rounded-lg bg-[#172C46] text-white font-semibold"
                          >
                            تغذية سيولة
                          </button>
                          {ag.settlementDueMinor > 0 && (
                            <button
                              onClick={() =>
                                adminSettleAgentPayable({ agent: ag, adminUid, adminEmail, adminRole })
                                  .then(() => setNotice({ ok: true, msg: `تمت تسوية عهدة ${ag.name}` }))
                                  .catch((e) => setNotice({ ok: false, msg: e.message }))
                              }
                              className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-semibold"
                            >
                              تسوية العهدة
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* 8. RUKN CONNECT – INTEGRATIONS CONTROL CENTER */}
          {section === 'integrations' && (
            <RuknConnectCenter
              adminEmail={adminEmail}
              palpayRail={palpayRail}
              jawwalRail={jawwalRail}
              integrations={integrations}
              externalAdapters={externalAdapters}
              webhookEndpoints={webhookEndpoints}
              externalTransfers={externalTransfers}
              smsGatewayConfigured={Boolean(smsGatewayInfo?.configured)}
              smsGatewayAccountName={smsGatewayInfo?.accountName}
              onSelectLegacyRail={handleSelectExternalRail}
              onToggleRailEnabled={async (rail) => {
                await updateDoc(doc(db, 'external_wallet_rails', rail.railId), {
                  enabled: !rail.enabled,
                  updatedAt: serverTimestamp(),
                });
                setNotice({
                  ok: true,
                  msg: `تم ${!rail.enabled ? 'تفعيل' : 'إيقاف'} ${rail.walletName}`,
                });
              }}
              onTestLegacyRail={async (railId) => {
                handleSelectExternalRail(railId);
                if (railId === 'rail_palpay') {
                  await handleProbePalPayLive();
                } else {
                  await handleProbeJawwalMpayLive();
                }
              }}
              onTestSmsGateway={() => handleConfigureTweetSms()}
              onNotice={setNotice}
              legacyConnectorsSlot={
                <div className="space-y-6">
              <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-4">
                <div className="flex items-center gap-2">
                  <Settings className="w-5 h-5 text-[#C6A66B]" />
                  <h2 className="text-lg font-bold">إعدادات المدير العام – الرسوم، أسعار الصرف، والإصدارات</h2>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-xs font-semibold mb-1">عمولة أكثر من 3,000 ₪</label>
                    <input
                      value={over3000FeeInput}
                      onChange={(e) => setOver3000FeeInput(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">اشتراك SMS الشهري (₪)</label>
                    <input
                      value={monthlySmsFeeInput}
                      onChange={(e) => setMonthlySmsFeeInput(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">سعر صرف 1 USD ← ILS</label>
                    <input
                      value={fxUsdToIlsInput}
                      onChange={(e) => setFxUsdToIlsInput(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm font-mono-tabular"
                      dir="ltr"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">سعر صرف 1 JOD ← ILS</label>
                    <input
                      value={fxJodToIlsInput}
                      onChange={(e) => setFxJodToIlsInput(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm font-mono-tabular"
                      dir="ltr"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">هامش ربح الصرف (bps)</label>
                    <input
                      value={fxSpreadBpsInput}
                      onChange={(e) => setFxSpreadBpsInput(e.target.value.replace(/\D/g, ''))}
                      placeholder="50 = 0.50%"
                      className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm font-mono-tabular"
                      dir="ltr"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">أحدث إصدار (API)</label>
                    <input
                      value={latestVersionInput}
                      onChange={(e) => setLatestVersionInput(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">الحد الأدنى للإصدار</label>
                    <input
                      value={minVersionInput}
                      onChange={(e) => setMinVersionInput(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm font-mono-tabular"
                    />
                  </div>
                  <div className="flex items-end pb-2">
                    <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
                      <input
                        type="checkbox"
                        checked={globalFxEnabledInput}
                        onChange={(e) => setGlobalFxEnabledInput(e.target.checked)}
                      />
                      <span>تفعيل محرك الصرف FX للمواطنين</span>
                    </label>
                  </div>
                </div>
                <button
                  onClick={handleSaveSystemRules}
                  disabled={busy}
                  className="px-5 py-2.5 rounded-xl bg-[#172C46] text-white text-xs font-semibold"
                >
                  حفظ واعتماد الإعدادات المركزية
                </button>
              </div>

              <div className="bg-white dark:bg-[#122238] border border-[#C6A66B]/40 rounded-2xl p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-base font-bold flex items-center gap-2 text-[#172C46] dark:text-white">
                      <MessageSquare className="w-5 h-5 text-[#C6A66B]" />
                      بوابة TweetSMS الرسمية للإرسال الفعلي (JSON API)
                    </h3>
                    <p className="text-xs text-[#172C46]/65 dark:text-slate-400 mt-1">
                      ربط رسمي مباشر مع خادم TweetSMS بدون وضع تجريبي — يتم حفظ مفتاح API في الخادم فقط ولا يُخزّن في المتصفح أو قاعدة البيانات.
                    </p>
                  </div>
                  {smsGatewayInfo?.configured && (
                    <span className="text-xs font-bold text-emerald-700 dark:text-emerald-300 font-mono-tabular">
                      متصل · الرصيد: {smsGatewayInfo.balance ?? 0} رسالة · المرسل: {smsGatewayInfo.activeSender || 'غير محدد'}
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-semibold mb-1">رابط بوابة TweetSMS (Production)</label>
                    <input
                      value={smsBaseUrlInput}
                      onChange={(e) => setSmsBaseUrlInput(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs font-mono-tabular"
                      dir="ltr"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">TweetSMS API Key *</label>
                    <input
                      type="password"
                      value={smsApiKeyInput}
                      onChange={(e) => setSmsApiKeyInput(e.target.value)}
                      placeholder="أدخل API Key من لوحة TweetSMS (أو اضبطه في Secrets)"
                      className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs font-mono-tabular"
                      dir="ltr"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">اسم المرسل الفعّال (Sender Name)</label>
                    <input
                      value={smsSenderInput}
                      onChange={(e) => setSmsSenderInput(e.target.value)}
                      placeholder="اتركه فارغاً للاختيار التلقائي لاسم Active"
                      className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs font-mono-tabular"
                      dir="ltr"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap gap-2.5">
                  <button
                    onClick={() => handleConfigureTweetSms()}
                    disabled={busy}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#172C46] text-white text-xs font-bold hover:bg-[#1f3b5c] disabled:opacity-50"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    فحص الحساب وجلب أسماء المرسل والرصيد
                  </button>
                  <button
                    onClick={handleLoadTweetSmsArchive}
                    disabled={busy}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-[#172C46]/20 dark:border-white/20 text-xs font-semibold"
                  >
                    جلب أرشيف TweetSMS الفعلي
                  </button>
                </div>

                {smsGatewayInfo?.senders && smsGatewayInfo.senders.length > 0 && (
                  <div className="p-3.5 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#172C46]/10 dark:border-white/10 space-y-2">
                    <div className="text-xs font-bold">أسماء المرسل في حسابك (usersender):</div>
                    <div className="flex flex-wrap gap-2">
                      {smsGatewayInfo.senders.map((s) => {
                        const isActive = String(s.status).toLowerCase() === 'active';
                        const isSelected = smsSenderInput === s.text;
                        return (
                          <button
                            key={s.id}
                            type="button"
                            disabled={!isActive || busy}
                            onClick={() => handleConfigureTweetSms(s.text)}
                            className={`px-3 py-1.5 rounded-lg text-xs font-mono-tabular border transition-colors ${
                              isSelected
                                ? 'bg-[#C6A66B] text-[#172C46] border-[#C6A66B] font-bold'
                                : isActive
                                ? 'bg-white dark:bg-[#122238] border-emerald-600/30 text-emerald-700 dark:text-emerald-300'
                                : 'opacity-50 border-slate-400/30 cursor-not-allowed'
                            }`}
                          >
                            {s.text} ({s.status})
                          </button>
                        );
                      })}
                    </div>
                    <div className="flex gap-2 pt-2">
                      <input
                        value={smsNewSenderRequest}
                        onChange={(e) => setSmsNewSenderRequest(e.target.value)}
                        placeholder="طلب اسم مرسل جديد (3-11 حرفاً، مثال: RUKNWALLET)"
                        className="flex-1 px-3 py-1.5 rounded-lg border border-[#172C46]/15 dark:border-white/15 bg-white dark:bg-[#122238] text-xs font-mono-tabular"
                        dir="ltr"
                      />
                      <button
                        onClick={handleRequestTweetSmsSender}
                        disabled={busy || smsNewSenderRequest.trim().length < 3}
                        className="px-3.5 py-1.5 rounded-lg bg-[#172C46] text-white text-xs font-semibold disabled:opacity-50"
                      >
                        تقديم طلب اسم مرسل
                      </button>
                    </div>
                  </div>
                )}

                <div className="border-t border-[#172C46]/10 dark:border-white/10 pt-4 space-y-3">
                  <div className="text-xs font-bold">إرسال رسالة SMS رسمية مباشرة + تتبع التسليم (sendsms / messagedetails)</div>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                    <input
                      value={smsDirectPhone}
                      onChange={(e) => setSmsDirectPhone(e.target.value)}
                      placeholder="رقم المستلم (مثال: 059XXXXXXX أو 97059XXXXXXX)"
                      className="px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs font-mono-tabular"
                      dir="ltr"
                    />
                    <input
                      value={smsDirectText}
                      onChange={(e) => setSmsDirectText(e.target.value)}
                      placeholder="نص الرسالة الرسمية"
                      className="md:col-span-2 px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      onClick={handleSendDirectOfficialSms}
                      disabled={busy || !smsDirectPhone.trim() || !smsDirectText.trim()}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#C6A66B] text-[#172C46] text-xs font-bold disabled:opacity-50"
                    >
                      <Send className="w-3.5 h-3.5" />
                      إرسال رسالة رسمية الآن
                    </button>
                    {smsLastMessageId && (
                      <button
                        onClick={handleCheckTweetSmsDlr}
                        disabled={busy}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-[#172C46]/20 dark:border-white/20 text-xs font-semibold font-mono-tabular"
                      >
                        تتبع تسليم #{smsLastMessageId}
                      </button>
                    )}
                  </div>
                  {smsLastDlr.length > 0 && (
                    <div className="p-3 rounded-xl bg-emerald-500/5 border border-emerald-600/20 text-xs space-y-1 font-mono-tabular">
                      {smsLastDlr.map((d, idx) => (
                        <div key={idx} className="flex flex-wrap justify-between gap-2">
                          <span>{d.number}</span>
                          <span className="font-bold text-emerald-700 dark:text-emerald-300">
                            {d.status} ({d.dlr_status}) {d.dlr_time ? `· ${d.dlr_time}` : ''}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                  {smsArchive.length > 0 && (
                    <div className="overflow-x-auto pt-2">
                      <table className="w-full text-xs text-right">
                        <thead>
                          <tr className="border-b border-[#172C46]/15 dark:border-white/15 text-[#172C46]/60 dark:text-slate-400">
                            <th className="py-1.5 px-2">ID</th>
                            <th className="py-1.5 px-2">المرسل</th>
                            <th className="py-1.5 px-2">الرقم</th>
                            <th className="py-1.5 px-2">الرسالة</th>
                            <th className="py-1.5 px-2">الحالة</th>
                            <th className="py-1.5 px-2">الوقت</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#172C46]/10 dark:divide-white/10 font-mono-tabular">
                          {smsArchive.map((row) => (
                            <tr key={row.msg_id}>
                              <td className="py-1.5 px-2">#{row.msg_id}</td>
                              <td className="py-1.5 px-2">{row.sender}</td>
                              <td className="py-1.5 px-2">{row.number || 'جماعي'}</td>
                              <td className="py-1.5 px-2 font-sans max-w-xs truncate">{row.text}</td>
                              <td className="py-1.5 px-2">{row.status || row.dlr_status || '—'}</td>
                              <td className="py-1.5 px-2">{row.time}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>

              <div className="bg-white dark:bg-[#122238] border border-[#C6A66B]/40 rounded-2xl p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-base font-bold flex items-center gap-2 text-[#172C46] dark:text-white">
                      <Globe className="w-5 h-5 text-[#C6A66B]" />
                      بوابة الربط والتكامل المباشر مع المحافظ الشريكة (PalPay & Jawwal Pay API)
                    </h3>
                    <p className="text-xs text-[#172C46]/65 dark:text-slate-400 mt-1">
                      ربط مباشر خادم-لخادم عبر HTTPS API مع عزل تام للمفاتيح وتوقيع HMAC-SHA256 وضمان استرداد آلي عند الرفض.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {selectedExtRailId === 'rail_palpay' ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={handleProbePalPayLive}
                        className="px-3.5 py-2 rounded-xl border border-[#C6A66B]/50 text-xs font-bold text-[#172C46] dark:text-[#C6A66B] hover:bg-[#C6A66B]/10 whitespace-nowrap"
                      >
                        فحص خادم بال بي الحي (mahfazatim2)
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          disabled={busy || !extApiEndpoint.trim()}
                          onClick={handleProbeJawwalMpayLive}
                          className="px-3.5 py-2 rounded-xl border border-[#C6A66B]/50 text-xs font-bold text-[#172C46] dark:text-[#C6A66B] hover:bg-[#C6A66B]/10 disabled:opacity-45 whitespace-nowrap"
                        >
                          فحص بوابة MPAY (SYS_CONFIG_API)
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowJawwalDocs((v) => !v)}
                          className="px-3.5 py-2 rounded-xl border border-[#172C46]/20 dark:border-white/20 text-xs font-bold text-[#172C46] dark:text-slate-200 hover:bg-[#172C46]/5 whitespace-nowrap"
                        >
                          {showJawwalDocs ? 'إخفاء تقرير MPAY' : 'تقرير ووثيقة MPAY (محفوظ)'}
                        </button>
                      </>
                    )}
                    {(() => {
                      const activeRailDoc = selectedExtRailId === 'rail_jawwalpay' ? jawwalRail : palpayRail;
                      if (!activeRailDoc) return null;
                      return (
                        <button
                          type="button"
                          disabled={!activeRailDoc.hasCredentials || !activeRailDoc.apiEndpoint}
                          onClick={() =>
                            updateDoc(doc(db, 'external_wallet_rails', activeRailDoc.railId), {
                              enabled: !activeRailDoc.enabled,
                              updatedAt: serverTimestamp(),
                            })
                          }
                          className={`px-4 py-2 rounded-xl text-xs font-bold text-white disabled:opacity-40 whitespace-nowrap ${
                            activeRailDoc.enabled ? 'bg-emerald-600' : 'bg-slate-600'
                          }`}
                        >
                          {activeRailDoc.enabled
                            ? `مفعّل للمواطنين (${activeRailDoc.walletCode})`
                            : `معطّل حالياً (${activeRailDoc.walletCode})`}
                        </button>
                      );
                    })()}
                  </div>
                </div>

                {/* Dual-Rail Selector Grid */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {[
                    {
                      id: 'rail_palpay' as const,
                      title: 'محفظة بال بي – PalPay (PPY)',
                      subtitle: 'PalPay Mahfazati v1.0 Direct API',
                      doc: palpayRail,
                    },
                    {
                      id: 'rail_jawwalpay' as const,
                      title: 'محفظة جوال بي – Jawwal Pay (JWP · MPAY)',
                      subtitle: 'Jawwal Pay MPAY Gateway & 14 API Operations',
                      doc: jawwalRail,
                    },
                  ].map((item) => {
                    const isSel = selectedExtRailId === item.id;
                    const status = item.doc?.connectionStatus || 'UNCONFIGURED';
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handleSelectExternalRail(item.id)}
                        className={`text-right p-4 rounded-xl border transition-colors ${
                          isSel
                            ? 'border-[#C6A66B] bg-[#C6A66B]/10 dark:bg-[#C6A66B]/15'
                            : 'border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] hover:border-[#C6A66B]/50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-bold text-[#172C46] dark:text-white">{item.title}</span>
                          <span
                            className={`text-[11px] font-bold font-mono-tabular ${
                              status === 'CONNECTED'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : status === 'ERROR'
                                ? 'text-red-600 dark:text-red-400'
                                : 'text-amber-600 dark:text-amber-400'
                            }`}
                          >
                            {status}
                          </span>
                        </div>
                        <div className="text-[11px] text-[#172C46]/65 dark:text-slate-400 mt-1">{item.subtitle}</div>
                        <div className="text-[11px] font-mono-tabular text-[#172C46]/70 dark:text-slate-300 mt-1.5 flex items-center justify-between">
                          <span className="truncate" dir="ltr">
                            {item.doc?.apiEndpoint || 'BASE URL غير مؤكد — بانتظار الاعتماد (UNCONFIGURED)'}
                          </span>
                          <span className="shrink-0 mr-2">
                            {item.doc?.enabled ? 'متاح للمواطن' : 'موقوف'}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>

                {selectedExtRailId === 'rail_palpay' && palpayProbeResults.length > 0 && (
                  <div className="p-4 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] space-y-2">
                    <div className="text-xs font-bold text-[#172C46] dark:text-white">
                      نتيجة الفحص المباشر لمسارات بال بي (mahfazatim2.palpay.ps/api/v1.0):
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs font-mono-tabular">
                      {palpayProbeResults.map((pr) => (
                        <div
                          key={pr.endpoint}
                          className="p-3 rounded-lg bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 space-y-1"
                        >
                          <div className="font-bold text-[#172C46] dark:text-white truncate" dir="ltr">
                            {pr.endpoint}
                          </div>
                          <div className={pr.reachable ? 'text-emerald-600 dark:text-emerald-400 font-bold' : 'text-red-600 dark:text-red-400 font-bold'}>
                            {pr.httpStatus ? `HTTP ${pr.httpStatus}` : 'OFFLINE'} · {pr.latencyMs}ms
                          </div>
                          <div className="text-[11px] font-sans text-[#172C46]/70 dark:text-slate-300 truncate">{pr.summary}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {selectedExtRailId === 'rail_jawwalpay' && mpayProbeResults.length > 0 && (
                  <div className="p-4 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] space-y-2">
                    <div className="text-xs font-bold text-[#172C46] dark:text-white">
                      نتيجة فحص مسارات بوابة جوال بي (MPAY):
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs font-mono-tabular">
                      {mpayProbeResults.map((pr) => (
                        <div
                          key={pr.endpoint}
                          className="p-3 rounded-lg bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 space-y-1"
                        >
                          <div className="font-bold text-[#172C46] dark:text-white truncate" dir="ltr">
                            {pr.endpoint}
                          </div>
                          <div className={pr.reachable ? 'text-emerald-600 dark:text-emerald-400 font-bold' : 'text-red-600 dark:text-red-400 font-bold'}>
                            {pr.httpStatus ? `HTTP ${pr.httpStatus}` : 'OFFLINE'} · {pr.latencyMs}ms
                          </div>
                          <div className="text-[11px] font-sans text-[#172C46]/70 dark:text-slate-300 truncate">{pr.summary}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {selectedExtRailId === 'rail_palpay' ? (
                  <div className="p-3.5 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#172C46]/10 dark:border-white/10 text-[11px] font-mono-tabular text-[#172C46]/75 dark:text-slate-300 space-y-1">
                    <div className="font-sans font-bold text-[#172C46] dark:text-white">المسارات الرسمية المربوطة في بروتوكول PalPay v1.0:</div>
                    <div dir="ltr" className="grid grid-cols-1 md:grid-cols-2 gap-x-4 gap-y-0.5">
                      <span>• Verify: /palpayaccount/checkPayToFriendAccount</span>
                      <span>• Pre-Transfer: /palpayaccount/prePayToFriendTransfer · /preTransfer</span>
                      <span>• Confirm: /palpayaccount/confirmPayToFriendTransfer · /confirmTransfer</span>
                      <span>• Info & Accounts: /info/PreLoginServices · /info/exchangeRates · /getPalPayAccounts</span>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {/* Dedicated Jawwal Pay Firebase App Reference Box (strictly isolated from RUKN's own DB) */}
                    <div className="p-4 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#172C46]/15 dark:border-white/15 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="text-xs font-bold text-[#172C46] dark:text-white">
                            عناوين ربط Firebase المرجعية لتطبيق جوال بي (elnapay-80533)
                          </div>
                          <div className="text-[11px] text-[#172C46]/65 dark:text-slate-400">
                            موضع الربط الصحيح ومعزول تماماً عن قاعدة بيانات محفظة الركن الرئيسية
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={handleProbeJawwalFirebase}
                          className="px-3.5 py-2 rounded-xl bg-[#172C46] text-white text-xs font-bold hover:bg-[#1f3b5c] disabled:opacity-50 whitespace-nowrap"
                        >
                          حفظ وفحص اتصال Firebase (elnapay-80533)
                        </button>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
                        <div>
                          <label className="block text-[11px] font-semibold mb-1">Firebase Project ID</label>
                          <input
                            value={jwpFirebaseProjectId}
                            onChange={(e) => setJwpFirebaseProjectId(e.target.value)}
                            className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-white dark:bg-[#122238] text-xs font-mono-tabular"
                            dir="ltr"
                          />
                        </div>
                        <div className="lg:col-span-2">
                          <label className="block text-[11px] font-semibold mb-1">Firebase App ID</label>
                          <input
                            value={jwpFirebaseAppId}
                            onChange={(e) => setJwpFirebaseAppId(e.target.value)}
                            className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-white dark:bg-[#122238] text-xs font-mono-tabular"
                            dir="ltr"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold mb-1">Firebase Database URL</label>
                          <input
                            value={jwpFirebaseDbUrl}
                            onChange={(e) => setJwpFirebaseDbUrl(e.target.value)}
                            className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-white dark:bg-[#122238] text-xs font-mono-tabular"
                            dir="ltr"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold mb-1">Firebase Storage Bucket</label>
                          <input
                            value={jwpFirebaseBucket}
                            onChange={(e) => setJwpFirebaseBucket(e.target.value)}
                            className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-white dark:bg-[#122238] text-xs font-mono-tabular"
                            dir="ltr"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold mb-1">
                            Firebase API Key (خادم فقط){' '}
                            {jwpFirebaseApiKeySaved && (
                              <span className="text-emerald-600 dark:text-emerald-400">· محفوظ بالخادم</span>
                            )}
                          </label>
                          <input
                            type="password"
                            value={jwpFirebaseApiKey}
                            onChange={(e) => setJwpFirebaseApiKey(e.target.value)}
                            placeholder={
                              jwpFirebaseApiKeySaved
                                ? 'محفوظ في ذاكرة الخادم (أدخل قيمة جديدة للتحديث)'
                                : 'أدخل المفتاح لحفظه على الخادم فقط'
                            }
                            className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-white dark:bg-[#122238] text-xs font-mono-tabular"
                            dir="ltr"
                          />
                        </div>
                      </div>

                      {jwpFirebaseProbeResult && (
                        <div className="p-3 rounded-lg bg-white dark:bg-[#122238] border border-[#172C46]/15 dark:border-white/15 text-xs space-y-1">
                          <div className="flex flex-wrap items-center justify-between gap-2 font-mono-tabular">
                            <span className="font-bold text-[#172C46] dark:text-white" dir="ltr">
                              {jwpFirebaseProbeResult.url}
                            </span>
                            <span
                              className={
                                jwpFirebaseProbeResult.reachable
                                  ? 'text-emerald-600 dark:text-emerald-400 font-bold'
                                  : 'text-red-600 dark:text-red-400 font-bold'
                              }
                            >
                              {jwpFirebaseProbeResult.httpStatus
                                ? `HTTP ${jwpFirebaseProbeResult.httpStatus}`
                                : 'OFFLINE'}{' '}
                              · {jwpFirebaseProbeResult.latencyMs}ms
                            </span>
                          </div>
                          <div className="text-[11px] text-[#172C46]/80 dark:text-slate-300 leading-relaxed">
                            {jwpFirebaseProbeResult.summary}
                          </div>
                        </div>
                      )}

                      <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/25 text-[11px] text-amber-900 dark:text-amber-200 leading-relaxed">
                        <strong>ملاحظة تكاملية مهمة:</strong> عنوان <span className="font-mono-tabular">firebaseio.com</span> يخص قاعدة بيانات Firebase لتطبيق الهاتف فقط ولا يُنفّذ حوالات مالية؛ لفتح التحويل الحي للمواطنين يلزم إدخال رابط بوابة <strong>MPAY HTTPS Base URL</strong> الرسمي ومفتاح التاجر في النموذج أدناه.
                      </div>
                    </div>

                    {showJawwalDocs && (
                      <div className="p-4 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#C6A66B]/30 text-xs space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-bold text-[#172C46] dark:text-white">
                            تقرير وتوثيق بوابة جوال بي – نظام MPAY (محفوظ للمشرف)
                          </span>
                          <span className="font-mono-tabular text-[11px] text-amber-700 dark:text-amber-300 font-semibold">
                            MPAY GATEWAY · NO GUESSED BASE URL
                          </span>
                        </div>
                        <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/25 text-amber-900 dark:text-amber-200 leading-relaxed">
                          حالة الاستخراج: <strong className="font-mono-tabular">HTTPS API: غير محسوم · BASE URL: غير مؤكد</strong>. تم ربط بروتوكول <strong className="font-mono-tabular">JAWWALPAY_MPAY</strong> وجميع العمليات الـ 14 على الخادم مع عزل تام للمفاتيح، ولا يُسمح بالتخمين؛ أدخل رابط HTTPS الرسمي والشهادات عند الاعتماد.
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-[11px] leading-relaxed">
                          <div className="p-3 rounded-lg bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 space-y-1">
                            <div className="font-bold text-[#172C46] dark:text-white">بيانات المرجع والشهادات (MPAY):</div>
                            <div dir="ltr" className="font-mono-tabular text-[#172C46]/75 dark:text-slate-300 space-y-0.5">
                              <div>• Gateway: MPAY</div>
                              <div>• Certs: mpayNCEP.cer · mpaypublic.cer</div>
                              <div>• Ref Project: {jwpFirebaseProjectId}</div>
                              <div>• Extracted Keys: [REDACTED — Server Env]</div>
                            </div>
                          </div>
                          <div className="p-3 rounded-lg bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 space-y-1">
                            <div className="font-bold text-[#172C46] dark:text-white">مصادقة واستعلام (8 عمليات):</div>
                            <div dir="ltr" className="font-mono-tabular text-[#172C46]/75 dark:text-slate-300 space-y-0.5">
                              <div>• SIGN_IN_API · SIGN_IN_CHALLENGE_API</div>
                              <div>• SYS_CONFIG_API · ROOTS_TOKEN</div>
                              <div>• VERIFY_MOBILE · PAYMENT_DETAILS</div>
                              <div>• GetOpenInvoices · TransactionsReport</div>
                            </div>
                          </div>
                          <div className="p-3 rounded-lg bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 space-y-1">
                            <div className="font-bold text-[#172C46] dark:text-white">الدفع والخدمات (6 عمليات):</div>
                            <div dir="ltr" className="font-mono-tabular text-[#172C46]/75 dark:text-slate-300 space-y-0.5">
                              <div>• InitiatePayment → ConfirmPayment</div>
                              <div>• CreatePayment → ConfirmPayment</div>
                              <div>• PayBill · MobileCashout · RefillTopup</div>
                              <div className="text-[10px] pt-0.5">docs/03-JawwalPay-MPAY-Gateway-Integration-ar.md</div>
                            </div>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <form onSubmit={handleSaveAndTestExternalRail} className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2 border-t border-[#172C46]/10 dark:border-white/10">
                  <div>
                    <label className="block text-xs font-semibold mb-1">المحفظة المحددة للإعداد</label>
                    <input
                      value={selectedExtRailId === 'rail_jawwalpay' ? 'محفظة جوال بي – Jawwal Pay (JWP)' : 'محفظة بال بي – PalPay (PPY)'}
                      readOnly
                      className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3]/70 dark:bg-[#0B1523]/70 text-xs font-bold text-[#172C46]/80 dark:text-slate-200"
                    />
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-xs font-semibold mb-1">
                      {selectedExtRailId === 'rail_jawwalpay'
                        ? 'رابط Jawwal Pay MPAY Base URL الرسمي (HTTPS) *'
                        : 'رابط PalPay Base API URL (HTTPS) *'}
                    </label>
                    <input
                      value={extApiEndpoint}
                      onChange={(e) => setExtApiEndpoint(e.target.value)}
                      placeholder={
                        selectedExtRailId === 'rail_jawwalpay'
                          ? 'أدخل رابط HTTPS الرسمي لبوابة MPAY عند الاعتماد'
                          : 'https://mahfazatim2.palpay.ps/api/v1.0'
                      }
                      className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs font-mono-tabular"
                      dir="ltr"
                    />
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-xs font-semibold mb-1">مسار فحص المستلم Verify API (اختياري)</label>
                    <input
                      value={extVerifyEndpoint}
                      onChange={(e) => setExtVerifyEndpoint(e.target.value)}
                      placeholder={
                        selectedExtRailId === 'rail_jawwalpay'
                          ? 'تلقائياً: <BASE_URL>/VERIFY_MOBILE أو رابط مخصص HTTPS'
                          : 'https://mahfazatim2.palpay.ps/api/v1.0/palpayaccount/checkPayToFriendAccount'
                      }
                      className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs font-mono-tabular"
                      dir="ltr"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">عمولة التحويل المعتمدة (₪)</label>
                    <input
                      value={extFeeInput}
                      onChange={(e) => setExtFeeInput(e.target.value)}
                      placeholder="1.50"
                      className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs font-mono-tabular"
                      dir="ltr"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">بروتوكول المصادقة</label>
                    <select
                      value={extAuthMode}
                      onChange={(e) => setExtAuthMode(e.target.value as ExternalWalletAuthMode)}
                      className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs"
                    >
                      {selectedExtRailId === 'rail_palpay' && (
                        <option value="PALPAY_V1">PalPay Mahfazati v1.0 (AuthToken + X-PALPAY-*)</option>
                      )}
                      {selectedExtRailId === 'rail_jawwalpay' && (
                        <option value="JAWWALPAY_MPAY">Jawwal Pay MPAY Gateway (VERIFY_MOBILE + Initiate/Confirm)</option>
                      )}
                      <option value="HMAC_SHA256">Bearer + HMAC-SHA256 Signature</option>
                      <option value="BEARER">Bearer Token (Authorization: Bearer)</option>
                      <option value="API_KEY_HEADER">Custom API Key Header</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">
                      {selectedExtRailId === 'rail_jawwalpay'
                        ? 'مفتاح Jawwal Pay MPAY API Key (خادم فقط)'
                        : 'مفتاح AuthToken / Bearer API Key (خادم فقط)'}
                    </label>
                    <input
                      type="password"
                      value={extApiKey}
                      onChange={(e) => setExtApiKey(e.target.value)}
                      placeholder="أدخل API Key أو اتركه إذا محفوظاً على الخادم"
                      className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs font-mono-tabular"
                      dir="ltr"
                    />
                  </div>
                  {selectedExtRailId === 'rail_jawwalpay' ? (
                    <div>
                      <label className="block text-xs font-semibold mb-1">معرّف التاجر Merchant ID (خادم فقط)</label>
                      <input
                        value={extMerchantId}
                        onChange={(e) => setExtMerchantId(e.target.value)}
                        placeholder="X-Merchant-Id (اختياري حسب العقد)"
                        className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs font-mono-tabular"
                        dir="ltr"
                      />
                    </div>
                  ) : (
                    <div>
                      <label className="block text-xs font-semibold mb-1">X-PALPAY-UserToken (اختياري، خادم فقط)</label>
                      <input
                        type="password"
                        value={palpayUserToken}
                        onChange={(e) => setPalpayUserToken(e.target.value)}
                        placeholder="X-PALPAY-UserToken"
                        className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs font-mono-tabular"
                        dir="ltr"
                      />
                    </div>
                  )}

                  {selectedExtRailId === 'rail_palpay' && extAuthMode === 'PALPAY_V1' ? (
                    <>
                      <div>
                        <label className="block text-xs font-semibold mb-1">مسار تنفيذ التحويل</label>
                        <select
                          value={palpayTransferMode}
                          onChange={(e) => setPalpayTransferMode(e.target.value as 'PAY_TO_FRIEND' | 'DIRECT_TRANSFER')}
                          className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs"
                        >
                          <option value="PAY_TO_FRIEND">PayToFriend (prePayToFriend → confirmPayToFriend)</option>
                          <option value="DIRECT_TRANSFER">Direct Transfer (preTransfer → confirmTransfer)</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-semibold mb-1">X-PALPAY-Source · X-HISABI-VER</label>
                        <div className="grid grid-cols-2 gap-2">
                          <input
                            value={palpaySource}
                            onChange={(e) => setPalpaySource(e.target.value)}
                            placeholder="ANDROID"
                            className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs font-mono-tabular"
                            dir="ltr"
                          />
                          <input
                            value={palpayHisabiVer}
                            onChange={(e) => setPalpayHisabiVer(e.target.value)}
                            placeholder="X-HISABI-VER"
                            className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs font-mono-tabular"
                            dir="ltr"
                          />
                        </div>
                      </div>
                      <div>
                        <label className="block text-xs font-semibold mb-1">X-MBS-Udid (معرف الجهاز المعتمد)</label>
                        <input
                          value={palpayDeviceUdid}
                          onChange={(e) => setPalpayDeviceUdid(e.target.value)}
                          placeholder="Device UDID (اختياري)"
                          className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs font-mono-tabular"
                          dir="ltr"
                        />
                      </div>
                    </>
                  ) : selectedExtRailId === 'rail_jawwalpay' && extAuthMode === 'JAWWALPAY_MPAY' ? (
                    <>
                      <div>
                        <label className="block text-xs font-semibold mb-1">مسار الدفع في بوابة الدفع</label>
                        <select
                          value={mpayWorkflow}
                          onChange={(e) =>
                            setMpayWorkflow(
                              e.target.value as 'INITIATE_CONFIRM' | 'CREATE_CONFIRM' | 'ACCEPTANCE_IFRAME'
                            )
                          }
                          className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs"
                        >
                          <option value="INITIATE_CONFIRM">InitiatePayment → ConfirmPayment</option>
                          <option value="CREATE_CONFIRM">CreatePayment → ConfirmPayment</option>
                          <option value="ACCEPTANCE_IFRAME">
                            Acceptance Iframe (/api/acceptance/iframes/&#123;IframeID&#125;?payment_token=&#123;PaymentKey&#125;)
                          </option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-semibold mb-1">ROOTS_TOKEN (خادم فقط، اختياري)</label>
                        <input
                          type="password"
                          value={mpayRootsToken}
                          onChange={(e) => setMpayRootsToken(e.target.value)}
                          placeholder="X-ROOTS-TOKEN"
                          className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs font-mono-tabular"
                          dir="ltr"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold mb-1">سر التوقيع HMAC-SHA256 Secret (خادم فقط)</label>
                        <input
                          type="password"
                          value={extHmacSecret}
                          onChange={(e) => setExtHmacSecret(e.target.value)}
                          placeholder="HMAC-SHA256 Secret (اختياري)"
                          className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs font-mono-tabular"
                          dir="ltr"
                        />
                      </div>
                      <div className="md:col-span-3 p-3.5 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#C6A66B]/35 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="text-xs font-bold text-[#172C46] dark:text-white">
                              مسار الدفع الصحيح (Acceptance Iframe Checkout Path)
                            </div>
                            <div className="text-[11px] font-mono-tabular text-[#172C46]/75 dark:text-slate-300 mt-0.5" dir="ltr">
                              {(() => {
                                const idPart = acceptanceIframeId.trim() || '{IframeID}';
                                let originPart = '<BASE_URL>';
                                try {
                                  if (extApiEndpoint.trim().startsWith('https://')) {
                                    originPart = new URL(extApiEndpoint.trim()).origin;
                                  }
                                } catch {
                                  originPart = '<BASE_URL>';
                                }
                                return `${originPart}/api/acceptance/iframes/${idPart}?payment_token={PaymentKey}`;
                              })()}
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={busy || !extApiEndpoint.trim() || !acceptanceIframeId.trim()}
                            onClick={handleProbeAcceptanceIframe}
                            className="px-3.5 py-2 rounded-xl border border-[#C6A66B]/60 text-xs font-bold text-[#172C46] dark:text-[#C6A66B] hover:bg-[#C6A66B]/10 disabled:opacity-45 whitespace-nowrap"
                          >
                            حفظ وفحص مسار Iframe
                          </button>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                          <div>
                            <label className="block text-[11px] font-semibold mb-1">IframeID (معرف إطار الدفع)</label>
                            <input
                              value={acceptanceIframeId}
                              onChange={(e) => setAcceptanceIframeId(e.target.value)}
                              placeholder="مثال: 842105"
                              className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-white dark:bg-[#122238] text-xs font-mono-tabular"
                              dir="ltr"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold mb-1">Integration ID (معرف التكامل لإصدار PaymentKey)</label>
                            <input
                              value={acceptanceIntegrationId}
                              onChange={(e) => setAcceptanceIntegrationId(e.target.value)}
                              placeholder="مثال: 4619200"
                              className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-white dark:bg-[#122238] text-xs font-mono-tabular"
                              dir="ltr"
                            />
                          </div>
                        </div>
                        {acceptanceProbeResult && (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[11px] font-mono-tabular">
                            {acceptanceProbeResult.results.map((pr) => (
                              <div
                                key={pr.endpoint}
                                className="p-2.5 rounded-lg bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10"
                              >
                                <div className="font-bold truncate" dir="ltr">
                                  {pr.endpoint}
                                </div>
                                <div className={pr.reachable ? 'text-emerald-600 dark:text-emerald-400 font-bold' : 'text-red-600 dark:text-red-400 font-bold'}>
                                  {pr.httpStatus ? `HTTP ${pr.httpStatus}` : 'OFFLINE'} · {pr.latencyMs}ms
                                </div>
                                <div className="font-sans text-[#172C46]/70 dark:text-slate-300 truncate">{pr.summary}</div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </>
                  ) : (
                    <>
                      {extAuthMode === 'API_KEY_HEADER' && (
                        <div>
                          <label className="block text-xs font-semibold mb-1">اسم الهيدر (مثال: X-Api-Key)</label>
                          <input
                            value={extHeaderName}
                            onChange={(e) => setExtHeaderName(e.target.value)}
                            placeholder="X-Api-Key"
                            className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs font-mono-tabular"
                            dir="ltr"
                          />
                        </div>
                      )}
                      <div>
                        <label className="block text-xs font-semibold mb-1">سر التوقيع HMAC-SHA256 Secret (خادم فقط)</label>
                        <input
                          type="password"
                          value={extHmacSecret}
                          onChange={(e) => setExtHmacSecret(e.target.value)}
                          placeholder="HMAC-SHA256 Secret (اختياري)"
                          className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs font-mono-tabular"
                          dir="ltr"
                        />
                      </div>
                    </>
                  )}
                  <div className="md:col-span-3 flex justify-end pt-1">
                    <button
                      type="submit"
                      disabled={busy || !extApiEndpoint.trim()}
                      className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#172C46] text-white text-xs font-bold hover:bg-[#1f3b5c] disabled:opacity-50"
                    >
                      <RefreshCw className="w-3.5 h-3.5 text-[#C6A66B]" />
                      {selectedExtRailId === 'rail_jawwalpay'
                        ? 'حفظ واختبار الاتصال المباشر مع جوال بي MPAY (API Ping)'
                        : 'حفظ واختبار الاتصال المباشر مع بال بي (API Ping)'}
                    </button>
                  </div>
                </form>

                {externalTransfers.length > 0 && (
                  <div className="pt-4 border-t border-[#172C46]/10 dark:border-white/10 space-y-2">
                    <div className="text-xs font-bold">سجل الحوالات المباشرة إلى المحافظ الشريكة عبر API ({externalTransfers.length})</div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs text-right">
                        <thead>
                          <tr className="border-b border-[#172C46]/15 dark:border-white/15 text-[#172C46]/60 dark:text-slate-400">
                            <th className="py-1.5 px-2">المرجع</th>
                            <th className="py-1.5 px-2">الوجهة</th>
                            <th className="py-1.5 px-2">حساب المستلم</th>
                            <th className="py-1.5 px-2">المبلغ</th>
                            <th className="py-1.5 px-2">الحالة</th>
                            <th className="py-1.5 px-2">معرف API</th>
                            <th className="py-1.5 px-2">HTTP / الزمن</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#172C46]/10 dark:divide-white/10 font-mono-tabular">
                          {externalTransfers.slice(0, 15).map((et) => (
                            <tr key={et.transferId}>
                              <td className="py-1.5 px-2 font-bold">{et.referenceNumber}</td>
                              <td className="py-1.5 px-2 font-sans">{et.walletName}</td>
                              <td className="py-1.5 px-2">{et.recipientIdentifier}</td>
                              <td className="py-1.5 px-2">{formatMinorUnits(et.amountMinor, et.currency)}</td>
                              <td className={`py-1.5 px-2 font-bold ${et.status === 'SETTLED' ? 'text-emerald-600' : et.status === 'FAILED' ? 'text-red-600' : 'text-amber-600'}`}>
                                {et.status}
                              </td>
                              <td className="py-1.5 px-2">{et.externalTxId || et.apiError || '—'}</td>
                              <td className="py-1.5 px-2">
                                {et.httpStatus ? `HTTP ${et.httpStatus}` : 'ERR'} {et.latencyMs ? `· ${et.latencyMs}ms` : ''}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>

              <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-4">
                <h3 className="text-base font-bold">RUKN INTEGRATIONS HUB – إدارة مزودي الخدمات</h3>
                <p className="text-xs text-[#172C46]/65 dark:text-slate-400">
                  يتم اختبار الاتصال فعلياً عبر الخادم دون تخزين الأسرار في المتصفح أو قاعدة البيانات. تفعيل المزود يظهر الخدمة تلقائياً في تطبيق المواطن.
                </p>
                <div className="grid grid-cols-1 md:grid-cols-5 gap-2.5">
                  <input
                    value={newProvName}
                    onChange={(e) => setNewProvName(e.target.value)}
                    placeholder="اسم المزود *"
                    className="px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs"
                  />
                  <select
                    value={newProvType}
                    onChange={(e) => setNewProvType(e.target.value as IntegrationProviderDoc['serviceType'])}
                    className="px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs"
                  >
                    {['SMS', 'KYC', 'OTP', 'PAYMENT', 'DEPOSIT', 'WITHDRAWAL', 'BANK', 'CURRENCY', 'BILLING', 'NOTIFICATIONS'].map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                  <input
                    value={newProvBaseUrl}
                    onChange={(e) => setNewProvBaseUrl(e.target.value)}
                    placeholder="Base URL (https://...)"
                    className="px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs font-mono-tabular"
                    dir="ltr"
                  />
                  <input
                    type="password"
                    value={newProvApiKey}
                    onChange={(e) => setNewProvApiKey(e.target.value)}
                    placeholder="API Key (يحفظ في الخادم فقط)"
                    className="px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs"
                    dir="ltr"
                  />
                  <select
                    value={newProvEnv}
                    onChange={(e) => setNewProvEnv(e.target.value as 'SANDBOX' | 'PRODUCTION')}
                    className="px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs"
                  >
                    <option value="SANDBOX">SANDBOX</option>
                    <option value="PRODUCTION">PRODUCTION</option>
                  </select>
                </div>
                <button
                  onClick={() => handleTestAndSaveProvider()}
                  disabled={busy || !newProvName.trim()}
                  className="px-4 py-2 rounded-xl bg-[#C6A66B] text-[#172C46] text-xs font-bold"
                >
                  إضافة واختبار الاتصال بالمزود
                </button>

                <div className="divide-y divide-[#172C46]/10 dark:divide-white/10 pt-2">
                  {integrations.map((prov) => (
                    <div key={prov.providerId} className="py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                      <div>
                        <div className="font-bold text-sm">{prov.name}</div>
                        <div className="font-mono-tabular text-[#172C46]/65 dark:text-slate-400">
                          {prov.serviceType} · {prov.environment} · الحالة: {prov.connectionStatus}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => handleTestAndSaveProvider(prov)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#172C46]/15 dark:border-white/15 font-semibold"
                        >
                          <RefreshCw className="w-3 h-3" />
                          اختبار
                        </button>
                        <button
                          onClick={() =>
                            updateDoc(doc(db, 'integrations', prov.providerId), {
                              enabled: !prov.enabled,
                              updatedAt: serverTimestamp(),
                            })
                          }
                          className={`px-3 py-1.5 rounded-lg font-bold ${
                            prov.enabled ? 'bg-emerald-600 text-white' : 'bg-slate-500 text-white'
                          }`}
                        >
                          {prov.enabled ? 'مفعل' : 'معطل'}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
                </div>
              }
            />
          )}

          {/* 8B. REPORTS & RECONCILIATION CENTER */}
          {section === 'reports' && (
            <AdminReportsCenter
              customers={customers}
              wallets={wallets}
              transactions={transactions}
              corpAccount={corpAccount}
              agents={agents}
              merchants={merchants}
              smsOutbox={smsOutbox}
              smsTemplates={smsTemplates}
              externalTransfers={externalTransfers}
              webhookEndpoints={webhookEndpoints}
              externalAdapters={externalAdapters}
              securityEvents={securityEvents}
              auditLogs={auditLogs}
              ledgerEntries={ledgerEntries}
            />
          )}

          {/* 8C. SECURITY, BACKUPS & MONITORING CENTER */}
          {section === 'security_monitoring' && (
            <AdminSecurityMonitoringPanel
              adminUid={adminUid}
              adminEmail={adminEmail}
              customers={customers}
              wallets={wallets}
              transactions={transactions}
              securityEvents={securityEvents}
              userSessions={userSessions}
              backupSnapshots={backupSnapshots}
              sysConfig={sysConfig}
              onRevokeUserSessions={async (targetUid, label) => {
                setBusy(true);
                try {
                  const r = await revokeAllUserDevices(targetUid);
                  setNotice({
                    ok: true,
                    msg: `تم إنهاء ${r.revokedCount} جلسة لـ ${label} (إصدار الجلسة الجديد v${r.newSessionVersion})`,
                  });
                } catch (err) {
                  setNotice({ ok: false, msg: err instanceof Error ? err.message : 'تعذر إنهاء الجلسات' });
                } finally {
                  setBusy(false);
                }
              }}
              onNotice={setNotice}
            />
          )}

          {/* 8c. AL RUKN WALLET PARTNER API MANAGEMENT CONSOLE */}
          {section === 'partner_api' && (
            <RuknPartnerApiConsole
              adminUid={adminUid}
              adminEmail={adminEmail}
              onNotice={setNotice}
            />
          )}

          {/* 9. AUDIT LOGS, RBAC STAFF, SUPPORT TICKETS & REPORTS */}
          {section === 'audit_support' && (
            <div className="space-y-6 animate-rukn-enter">
              <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-lg font-bold">مركز التقارير الشاملة وكشوفات الحساب</h2>
                  <p className="text-xs text-[#172C46]/60 dark:text-slate-400">تصدير مباشر من قاعدة البيانات الفعلية</p>
                </div>
                <div className="flex gap-2">
                  <button
                    onClick={() => exportTransactionsCsv(transactions, 'rukn_full_ledger_report')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#172C46] text-white text-xs font-semibold"
                  >
                    <Download className="w-3.5 h-3.5" />
                    تصدير تقرير Excel / CSV
                  </button>
                  <button
                    onClick={() => window.print()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-[#C6A66B] text-xs font-semibold"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    تصدير PDF
                  </button>
                </div>
              </div>

              {perms.canManageUsers && (
                <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-3">
                  <h3 className="text-base font-bold flex items-center gap-2">
                    <Users className="w-4 h-4 text-[#C6A66B]" />
                    إضافة / ترقية موظف إداري (RBAC)
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-4 gap-2.5">
                    <input
                      value={staffUid}
                      onChange={(e) => setStaffUid(e.target.value)}
                      placeholder="Firebase UID *"
                      className="px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs font-mono-tabular"
                    />
                    <input
                      value={staffEmail}
                      onChange={(e) => setStaffEmail(e.target.value)}
                      placeholder="البريد الإلكتروني *"
                      className="px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs"
                    />
                    <input
                      value={staffName}
                      onChange={(e) => setStaffName(e.target.value)}
                      placeholder="اسم الموظف *"
                      className="px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs"
                    />
                    <select
                      value={staffRole}
                      onChange={(e) => setStaffRole(e.target.value as AdminRole)}
                      className="px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs"
                    >
                      {(Object.keys(ROLE_PERMISSIONS) as AdminRole[]).map((r) => (
                        <option key={r} value={r}>
                          {ROLE_PERMISSIONS[r].labelAr} ({r})
                        </option>
                      ))}
                    </select>
                  </div>
                  <button
                    onClick={async () => {
                      if (!staffUid.trim() || !staffEmail.trim() || !staffName.trim()) return;
                      await setDoc(doc(db, 'admins', staffUid.trim()), {
                        uid: staffUid.trim(),
                        email: staffEmail.trim(),
                        fullName: staffName.trim(),
                        role: staffRole,
                        active: true,
                        mfaRequired: true,
                        createdAt: serverTimestamp(),
                        updatedAt: serverTimestamp(),
                      });
                      await logAdminAudit('ASSIGN_RBAC_ROLE', 'ADMIN', staffUid.trim(), staffRole);
                      setStaffUid('');
                      setStaffEmail('');
                      setStaffName('');
                      setNotice({ ok: true, msg: 'تم تعيين صلاحية الموظف في RBAC بنجاح' });
                    }}
                    className="px-4 py-2 rounded-xl bg-[#172C46] text-white text-xs font-semibold"
                  >
                    حفظ صلاحية الموظف
                  </button>
                </div>
              )}

              <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-3">
                <h3 className="text-base font-bold flex items-center gap-2">
                  <Ticket className="w-4 h-4 text-[#C6A66B]" />
                  تذاكر الدعم الفني ({tickets.length})
                </h3>
                {tickets.map((t) => (
                  <div key={t.ticketId} className="p-4 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] text-xs space-y-2">
                    <div className="flex justify-between font-bold">
                      <span>
                        {t.subject} — {t.customerName}
                      </span>
                      <span className="font-mono-tabular text-[#C6A66B]">
                        {t.ticketNumber} · {t.status}
                      </span>
                    </div>
                    <p>{t.message}</p>
                    <div className="flex gap-2">
                      <input
                        value={ticketReplies[t.ticketId] || ''}
                        onChange={(e) => setTicketReplies({ ...ticketReplies, [t.ticketId]: e.target.value })}
                        placeholder="كتابة رد الدعم..."
                        className="flex-1 px-3 py-1.5 rounded-lg border border-[#172C46]/15 dark:border-white/15 bg-white dark:bg-[#122238]"
                      />
                      <button
                        onClick={async () => {
                          await updateDoc(doc(db, 'support_tickets', t.ticketId), {
                            adminReply: (ticketReplies[t.ticketId] || 'تمت المعالجة').slice(0, 1500),
                            status: 'RESOLVED',
                            assignedTo: adminEmail,
                            updatedAt: serverTimestamp(),
                          });
                          setNotice({ ok: true, msg: `تم الرد وإغلاق التذكرة ${t.ticketNumber}` });
                        }}
                        className="px-3.5 py-1.5 rounded-lg bg-[#172C46] text-white font-semibold"
                      >
                        رد وإغلاق
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-3">
                <h3 className="text-base font-bold">سجل التدقيق الأمني والمالي غير القابل للحذف ({auditLogs.length})</h3>
                <div className="max-h-72 overflow-y-auto divide-y divide-[#172C46]/10 dark:divide-white/10 text-xs font-mono-tabular">
                  {auditLogs.map((l) => (
                    <div key={l.logId} className="py-2 flex flex-wrap justify-between gap-2">
                      <span>
                        <strong>{l.action}</strong> · {l.targetType}:{l.targetId} · {l.reason}
                      </span>
                      <span className="text-[#172C46]/60 dark:text-slate-400">
                        {l.actorEmail} ({l.actorRole})
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {section === 'transactions_log' && (
            <AdminFinancialLogPanel
              adminUid={adminUid}
              adminEmail={adminEmail}
              adminRole={adminRole}
              transactions={transactions}
              customers={customers}
              templates={smsTemplates}
              smsOutbox={smsOutbox}
              onNotice={setNotice}
            />
          )}

          {section === 'sms_templates' && (
            <AdminSmsTemplatesPanel
              adminUid={adminUid}
              adminEmail={adminEmail}
              adminRole={adminRole}
              templates={smsTemplates}
              templateAuditLogs={smsTemplateAuditLogs}
              onNotice={setNotice}
            />
          )}

          {section === 'messaging_providers' && (
            <MessagingProvidersPanel
              adminUid={adminUid}
              adminEmail={adminEmail}
              onNotice={setNotice}
            />
          )}

          {section === 'app_releases' && (
            <AppReleasesConsole
              adminUid={adminUid}
              adminEmail={adminEmail}
              sysConfig={sysConfig}
              onNotice={setNotice}
            />
          )}

          {section === 'fx_engine' && (
            <FxAdminConsole
              adminEmail={adminEmail}
              sysConfig={sysConfig}
              onNotice={setNotice}
            />
          )}

          {section === 'providers_hub' && (
            <ProvidersHubPanel onNotice={setNotice} />
          )}

          {section === 'external_providers' && (
            <ExternalWalletProvidersPanel
              adminRole={adminRole}
              initialSelectedCode={focusedExtProviderCode}
              onNotice={setNotice}
            />
          )}

          {section === 'corporate_treasury' && (
            <CorporateTreasuryPanel
              onNotice={(msg, tone) => setNotice({ ok: tone !== 'err', msg })}
              onOpenUsdtCustody={() => setSection('usdt_tron')}
            />
          )}

          {section === 'usdt_disbursement' && (
            <CorporateUsdtDisbursementPanel
              defaultMode="disbursement"
              onNotice={(msg, tone) => setNotice({ ok: tone !== 'err', msg })}
              onOpenTreasury={() => setSection('corporate_treasury')}
            />
          )}

          {section === 'admin_usdt_topup' && (
            <CorporateUsdtDisbursementPanel
              defaultMode="direct_topup"
              onNotice={(msg, tone) => setNotice({ ok: tone !== 'err', msg })}
              onOpenTreasury={() => setSection('corporate_treasury')}
            />
          )}

          {section === 'usdt_tron' && (
            <div className="space-y-5">
              <TronTreasuryLiveCard />
              <InstantWithdrawalAdminPanel />
              <UsdtTronAdminPanel onNotice={setNotice} />
            </div>
          )}

          {section === 'tron_treasury_withdrawals' && (
            <TronTreasuryExternalWithdrawalsPage />
          )}

          {section === 'dual_control_approvals' && (
            <FinancialApprovalsPanel onNotice={setNotice} />
          )}

          {section === 'partner_docs' && (
            <PartnerDocsDownloadHub onOpenDeveloperPortal={onOpenDeveloperPortal} />
          )}
        </main>
      </div>

      {/* Customer Limits, Freeze & Session Drawer Modal */}
      {inspectCust && (
        <div className="fixed inset-0 z-50 bg-[#0B1523]/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#122238] border border-[#C6A66B]/40 rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-[#172C46] dark:text-white">{inspectCust.displayName}</h3>
                <div className="text-xs font-mono-tabular text-[#172C46]/65 dark:text-slate-400">
                  {inspectCust.accountNumber} · {inspectCust.walletNumber} · {inspectCust.kycStatus}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setInspectCust(null)}
                className="p-1.5 rounded-lg hover:bg-[#F8F7F3] dark:hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-semibold mb-1">سقف التحويل اليومي (ILS)</label>
                <input
                  value={drawerDailyLimit}
                  onChange={(e) => setDrawerDailyLimit(e.target.value)}
                  placeholder="مثال: 5000"
                  className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular"
                  dir="ltr"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">سقف التحويل الشهري (ILS)</label>
                <input
                  value={drawerMonthlyLimit}
                  onChange={(e) => setDrawerMonthlyLimit(e.target.value)}
                  placeholder="مثال: 35000"
                  className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular"
                  dir="ltr"
                />
              </div>
            </div>

            <div className="text-xs">
              <label className="block font-semibold mb-1">سبب التعديل / التجميد (Audit Log)</label>
              <input
                value={drawerFreezeReason}
                onChange={(e) => setDrawerFreezeReason(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523]"
              />
            </div>

            <div className="flex flex-wrap gap-2 pt-2 border-t border-[#172C46]/10 dark:border-white/10 text-xs">
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await adminUpdateCustomerAccountLimitsOrFreeze({
                      adminUid,
                      adminEmail,
                      adminRole,
                      targetUid: inspectCust.uid,
                      dailyTransferLimitMinor: drawerDailyLimit.trim()
                        ? toMinorUnits(drawerDailyLimit, 'ILS')
                        : undefined,
                      monthlyTransferLimitMinor: drawerMonthlyLimit.trim()
                        ? toMinorUnits(drawerMonthlyLimit, 'ILS')
                        : undefined,
                      reason: drawerFreezeReason,
                    });
                    setNotice({ ok: true, msg: `تم تحديث حدود التحويل للعميل ${inspectCust.displayName}` });
                    setInspectCust(null);
                  } catch (err) {
                    setNotice({ ok: false, msg: err instanceof Error ? err.message : 'فشل التحديث' });
                  } finally {
                    setBusy(false);
                  }
                }}
                className="px-4 py-2 rounded-xl bg-[#172C46] text-white font-bold"
              >
                حفظ السقوف المالية
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    const isSuspended = inspectCust.kycStatus === 'SUSPENDED';
                    await adminUpdateCustomerAccountLimitsOrFreeze({
                      adminUid,
                      adminEmail,
                      adminRole,
                      targetUid: inspectCust.uid,
                      freezeAction: isSuspended ? 'UNFREEZE' : 'FREEZE',
                      reason: drawerFreezeReason,
                    });
                    setNotice({
                      ok: true,
                      msg: isSuspended
                        ? `تم فك تجميد حساب ${inspectCust.displayName}`
                        : `تم تجميد حساب ومحافظ ${inspectCust.displayName}`,
                    });
                    setInspectCust(null);
                  } catch (err) {
                    setNotice({ ok: false, msg: err instanceof Error ? err.message : 'تعذر تنفيذ الإجراء' });
                  } finally {
                    setBusy(false);
                  }
                }}
                className={`px-4 py-2 rounded-xl font-bold text-white ${
                  inspectCust.kycStatus === 'SUSPENDED' ? 'bg-emerald-600' : 'bg-red-600'
                }`}
              >
                {inspectCust.kycStatus === 'SUSPENDED' ? 'إلغاء التجميد' : 'تجميد الحساب والمحافظ'}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await revokeAllUserDevices(inspectCust.uid);
                    setNotice({ ok: true, msg: `تم إنهاء جميع جلسات ${inspectCust.displayName}` });
                  } catch (err) {
                    setNotice({ ok: false, msg: err instanceof Error ? err.message : 'تعذر إنهاء الجلسات' });
                  } finally {
                    setBusy(false);
                  }
                }}
                className="px-3.5 py-2 rounded-xl border border-red-500/30 text-red-600 font-bold"
              >
                طرد كافة الأجهزة
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Merchant QR Code Modal */}
      {qrMerchant && (
        <div className="fixed inset-0 z-50 bg-[#0B1523]/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#122238] border border-[#C6A66B]/40 rounded-2xl max-w-sm w-full p-6 text-center space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold text-[#172C46] dark:text-white">QR الدفع الرسمي للتاجر</span>
              <button
                type="button"
                onClick={() => setQrMerchant(null)}
                className="p-1 rounded-lg hover:bg-[#F8F7F3] dark:hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex justify-center">
              <QrMatrixSvg value={`RUKN:MERCHANT:${qrMerchant.merchantCode}`} size={180} />
            </div>
            <div className="space-y-1">
              <div className="font-bold text-base text-[#172C46] dark:text-white">{qrMerchant.name}</div>
              <div className="text-xs font-mono-tabular text-[#C6A66B] font-bold">
                RUKN:MERCHANT:{qrMerchant.merchantCode}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(`RUKN:MERCHANT:${qrMerchant.merchantCode}`);
                setNotice({ ok: true, msg: `تم نسخ رمز QR للتاجر ${qrMerchant.merchantCode}` });
              }}
              className="w-full py-2.5 rounded-xl bg-[#172C46] text-white text-xs font-bold"
            >
              نسخ رمز الدفع QR
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
