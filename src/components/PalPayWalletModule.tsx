import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileText,
  FlaskConical,
  Globe,
  Loader2,
  Lock,
  Power,
  RefreshCw,
  Search,
  Server,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  UserCheck,
  Wallet,
  XCircle,
} from 'lucide-react';
import { doc, onSnapshot, serverTimestamp, updateDoc } from 'firebase/firestore';
import { db, getAuthHeaders } from '../lib/firebase';
import { parseApiJson } from '../lib/httpClient';
import type { ExternalWalletRailDoc } from '../lib/ruknService';
import { Currency, formatMinorUnits, toMinorUnits } from '../lib/ledgerEngine';
import {
  checkPalPayTxStatusBeforeRetry,
  confirmAndPersistPalPayTransfer,
  createAndPersistPalPayPreTransfer,
  fetchPalPayEndpointsCatalog,
  PalPayAccountDoc,
  PalPayApiLogDoc,
  PalPayBeneficiaryDoc,
  PalPayEndpointCatalogItem,
  PalPayEnvironment,
  PalPayIntegrationDoc,
  PalPayIntegrationSettingsDoc,
  PalPayReconciliationDoc,
  PalPayTransactionDoc,
  PalPayTransferRequestDoc,
  PalPayTransferWorkflow,
  PalPayTxStatus,
  runPalPayConnectionTest,
  runPalPayReconciliation,
  savePalPayIntegrationConfig,
  subscribePalPayCollections,
  syncPalPayAccounts,
  validatePalPayMobileNumber,
  verifyAndSavePalPayBeneficiary,
} from '../lib/palpayService';
import type { WalletDoc } from '../lib/ruknService';

interface PalPayWalletModuleProps {
  adminUid: string;
  adminEmail: string;
  wallets: WalletDoc[];
  onNotice: (n: { ok: boolean; msg: string }) => void;
}

type ModuleTab = 'config' | 'transfer' | 'transactions' | 'accounts_recon' | 'logs';

const STATUS_BADGE_MAP: Record<PalPayTxStatus, { label: string; cls: string }> = {
  Pending: { label: 'Pending · قيد الانتظار', cls: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30' },
  Processing: { label: 'Processing · قيد المعالجة', cls: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30' },
  Successful: { label: 'Successful · مكتملة', cls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30' },
  Failed: { label: 'Failed · فاشلة', cls: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30' },
  Reversed: { label: 'Reversed · معكوسة', cls: 'bg-purple-500/15 text-purple-700 dark:text-purple-300 border-purple-500/30' },
  Unknown: { label: 'Unknown · غير مؤكدة', cls: 'bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/30' },
};

export const PalPayWalletModule: React.FC<PalPayWalletModuleProps> = ({
  adminUid,
  wallets,
  onNotice,
}) => {
  const [activeTab, setActiveTab] = useState<ModuleTab>('config');
  const [environment, setEnvironment] = useState<PalPayEnvironment>('SANDBOX');

  // Firestore collections state
  const [integrations, setIntegrations] = useState<PalPayIntegrationDoc[]>([]);
  const [settingsDoc, setSettingsDoc] = useState<PalPayIntegrationSettingsDoc | null>(null);
  const [citizenPalPayRail, setCitizenPalPayRail] = useState<ExternalWalletRailDoc | null>(null);
  const [railVaultLinked, setRailVaultLinked] = useState(false);
  const [palpayAccounts, setPalpayAccounts] = useState<PalPayAccountDoc[]>([]);
  const [beneficiaries, setBeneficiaries] = useState<PalPayBeneficiaryDoc[]>([]);
  const [transferRequests, setTransferRequests] = useState<PalPayTransferRequestDoc[]>([]);
  const [transactions, setTransactions] = useState<PalPayTransactionDoc[]>([]);
  const [apiLogs, setApiLogs] = useState<PalPayApiLogDoc[]>([]);
  const [reconciliations, setReconciliations] = useState<PalPayReconciliationDoc[]>([]);

  // Catalog & config form
  const [endpoints, setEndpoints] = useState<PalPayEndpointCatalogItem[]>([]);
  const [complianceNotice, setComplianceNotice] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [simulationMode, setSimulationMode] = useState(true);
  const [baseUrl, setBaseUrl] = useState('https://mahfazatim2.palpay.ps');
  const [apiVersion, setApiVersion] = useState('/api/v1.0');
  const [authMode, setAuthMode] = useState<'PALPAY_V1' | 'BEARER' | 'API_KEY_HEADER' | 'HMAC_SHA256'>('PALPAY_V1');
  const [sourceHeader, setSourceHeader] = useState('ANDROID');
  const [hisabiVer, setHisabiVer] = useState('2.0');
  const [deviceUdid, setDeviceUdid] = useState('');
  const [timeoutMs, setTimeoutMs] = useState('12000');
  const [maxRetries, setMaxRetries] = useState('1');
  const [strictTls, setStrictTls] = useState(true);
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [userTokenInput, setUserTokenInput] = useState('');
  const [hmacSecretInput, setHmacSecretInput] = useState('');
  const [busyConfig, setBusyConfig] = useState(false);
  const [probeSummary, setProbeSummary] = useState<
    Array<{ endpoint: string; url: string; httpStatus: number; latencyMs: number; reachable: boolean; summary: string }>
  >([]);

  // 10-Step Transfer Lifecycle state
  const [transferType, setTransferType] = useState<PalPayTransferWorkflow>('PAY_TO_FRIEND');
  const [senderAccount, setSenderAccount] = useState('RKN-WALLET-MAIN');
  const [beneficiaryIdentifier, setBeneficiaryIdentifier] = useState('0599123456');
  const [destinationCode, setDestinationCode] = useState('');
  const [bankNumber, setBankNumber] = useState('89');
  const [useSwitch, setUseSwitch] = useState(true);
  const [showSwitchAdvanced, setShowSwitchAdvanced] = useState(false);
  const [verifiedName, setVerifiedName] = useState('');
  const [beneficiaryVerified, setBeneficiaryVerified] = useState(false);
  const [beneficiaryConfirmed, setBeneficiaryConfirmed] = useState(false);
  const [verificationResult, setVerificationResult] = useState<{
    verified: boolean;
    simulated: boolean;
    nameAvailable: boolean;
    identifier: string;
    verifiedName: string;
    destinationLabel: string;
    destinationCode: string;
    bankNumber: string;
    token: string;
    httpStatus: number;
    latencyMs: number;
    source: string;
  } | null>(null);
  const [verifyErrorMsg, setVerifyErrorMsg] = useState('');
  const [verifyingBeneficiary, setVerifyingBeneficiary] = useState(false);
  const [amountInput, setAmountInput] = useState('50.00');
  const [currency, setCurrency] = useState<Currency>('ILS');
  const [description, setDescription] = useState('');
  const [busyTransfer, setBusyTransfer] = useState(false);
  const [pendingConfirmReq, setPendingConfirmReq] = useState<{
    requestId: string;
    operationRef: string;
    providerRequestToken: string;
    senderAccountNumber: string;
    beneficiaryIdentifier: string;
    beneficiaryName: string;
    amountMinor: number;
    feeMinor: number;
    totalAmountMinor: number;
    currency: Currency;
    description: string;
    idempotencyKey: string;
    source: string;
    expiresAtIso: string;
  } | null>(null);
  const [lastFinalResult, setLastFinalResult] = useState<{
    txId: string;
    palpayReference: string;
    status: PalPayTxStatus;
    responseMessage: string;
    source: string;
    totalAmountMinor: number;
    currency: Currency;
  } | null>(null);

  // Filters & History
  const [txSearch, setTxSearch] = useState('');
  const [txStatusFilter, setTxStatusFilter] = useState<'ALL' | PalPayTxStatus>('ALL');
  const [txDatePreset, setTxDatePreset] = useState<'ALL' | '7D' | '30D' | 'CUSTOM'>('ALL');
  const [txDateFrom, setTxDateFrom] = useState('');
  const [txDateTo, setTxDateTo] = useState('');
  const [providerHistory, setProviderHistory] = useState<
    Array<{
      reference: string;
      senderAccount: string;
      beneficiaryAccount: string;
      beneficiaryName: string;
      amountMinor: number;
      feeMinor: number;
      currency: Currency;
      status: PalPayTxStatus;
      timestampIso: string;
      description: string;
    }>
  >([]);
  const [historyTitle, setHistoryTitle] = useState('');
  const [busyRecon, setBusyRecon] = useState(false);

  useEffect(() => {
    const unsub = subscribePalPayCollections({
      onIntegrations: setIntegrations,
      onSettings: setSettingsDoc,
      onAccounts: setPalpayAccounts,
      onBeneficiaries: setBeneficiaries,
      onRequests: setTransferRequests,
      onTransactions: setTransactions,
      onLogs: setApiLogs,
      onReconciliations: setReconciliations,
    });
    const unsubRail = onSnapshot(
      doc(db, 'external_wallet_rails', 'rail_palpay'),
      (snap) => setCitizenPalPayRail(snap.exists() ? (snap.data() as ExternalWalletRailDoc) : null),
      () => undefined
    );
    fetchPalPayEndpointsCatalog()
      .then((res) => {
        setEndpoints(res.endpoints || []);
        setComplianceNotice(res.notice || '');
        setRailVaultLinked(Boolean(res.railPalPayLinked));
      })
      .catch(() => undefined);
    return () => {
      unsub();
      unsubRail();
    };
  }, []);

  useEffect(() => {
    if (wallets.length > 0 && senderAccount === 'RKN-WALLET-MAIN') {
      const first = wallets.find((w) => w.currency === currency) || wallets[0];
      if (first?.walletNumber) setSenderAccount(first.walletNumber);
    }
  }, [wallets, currency, senderAccount]);

  const currentIntegration = useMemo(
    () => integrations.find((i) => i.environment === environment) || null,
    [integrations, environment]
  );

  useEffect(() => {
    if (currentIntegration) {
      setEnabled(currentIntegration.enabled);
      setSimulationMode(
        environment === 'SANDBOX'
          ? Boolean(currentIntegration.simulationMode ?? settingsDoc?.sandboxSimulationEnabled ?? true)
          : false
      );
      setBaseUrl(currentIntegration.baseUrl);
      setApiVersion(currentIntegration.apiVersion || settingsDoc?.apiVersion || '/api/v1.0');
      const restoredAuth = currentIntegration.authMode;
      if (
        restoredAuth === 'PALPAY_V1' ||
        restoredAuth === 'BEARER' ||
        restoredAuth === 'API_KEY_HEADER' ||
        restoredAuth === 'HMAC_SHA256'
      ) {
        setAuthMode(restoredAuth);
      }
      setSourceHeader(currentIntegration.sourceHeader || 'ANDROID');
      setHisabiVer(currentIntegration.hisabiVer || '');
      setTimeoutMs(String(currentIntegration.timeoutMs || 12000));
      setMaxRetries(String(currentIntegration.maxRetries ?? settingsDoc?.maxRetries ?? 1));
      setStrictTls(
        environment === 'PRODUCTION'
          ? true
          : Boolean(currentIntegration.strictTls ?? settingsDoc?.strictTls ?? true)
      );
    } else {
      setEnabled(environment === 'SANDBOX');
      setSimulationMode(environment === 'SANDBOX');
      setBaseUrl('https://mahfazatim2.palpay.ps');
      setApiVersion(settingsDoc?.apiVersion || '/api/v1.0');
      setAuthMode('PALPAY_V1');
      setMaxRetries(String(settingsDoc?.maxRetries ?? 1));
      setStrictTls(environment === 'PRODUCTION' ? true : Boolean(settingsDoc?.strictTls ?? true));
    }
  }, [currentIntegration, settingsDoc, environment]);

  const estimatedMinor = useMemo(() => {
    try {
      return toMinorUnits(amountInput || '0', currency);
    } catch {
      return 0;
    }
  }, [amountInput, currency]);

  const estimatedFeeMinor = useMemo(() => {
    if (estimatedMinor <= 0) return 0;
    return environment === 'SANDBOX' && simulationMode
      ? estimatedMinor > 300000
        ? 200
        : 100
      : 0;
  }, [estimatedMinor, environment, simulationMode]);

  const transferStepNumber = useMemo(() => {
    if (lastFinalResult) return 10;
    if (pendingConfirmReq) return 7;
    if (beneficiaryConfirmed && estimatedMinor > 0) return 4;
    if (beneficiaryConfirmed) return 3;
    if (beneficiaryVerified) return 2;
    return 1;
  }, [lastFinalResult, pendingConfirmReq, beneficiaryVerified, beneficiaryConfirmed, estimatedMinor]);

  const resetBeneficiaryVerification = () => {
    setBeneficiaryVerified(false);
    setBeneficiaryConfirmed(false);
    setVerifiedName('');
    setVerificationResult(null);
    setVerifyErrorMsg('');
  };

  const envHeaderStats = useMemo(() => {
    const envTxs = transactions.filter((t) => t.environment === environment);
    const pendingCount = envTxs.filter((t) => t.status === 'Pending' || t.status === 'Processing').length;
    const successCount = currentIntegration?.successCount ?? envTxs.filter((t) => t.status === 'Successful').length;
    const failureCount = currentIntegration?.failureCount ?? envTxs.filter((t) => t.status === 'Failed').length;
    const totalOperations = successCount + failureCount + pendingCount;
    const volumeByCurrency: Record<Currency, number> = { ILS: 0, USD: 0, JOD: 0 };
    for (const tx of envTxs) {
      if (tx.status === 'Successful') {
        volumeByCurrency[tx.currency] = (volumeByCurrency[tx.currency] || 0) + Number(tx.amountMinor || 0);
      }
    }
    return {
      pendingCount,
      successCount,
      failureCount,
      totalOperations,
      volumeByCurrency,
    };
  }, [transactions, environment, currentIntegration]);

  const filteredTransactions = useMemo(() => {
    const nowMs = Date.now();
    const fromMs =
      txDatePreset === '7D'
        ? nowMs - 7 * 86400000
        : txDatePreset === '30D'
        ? nowMs - 30 * 86400000
        : txDateFrom
        ? new Date(txDateFrom).getTime()
        : null;
    const toMs =
      txDatePreset === 'CUSTOM' && txDateTo
        ? new Date(txDateTo).getTime() + 86400000 - 1
        : txDatePreset === 'ALL' && txDateTo
        ? new Date(txDateTo).getTime() + 86400000 - 1
        : null;

    return transactions.filter((t) => {
      if (txStatusFilter !== 'ALL' && t.status !== txStatusFilter) return false;
      const ms = Date.parse(t.executedAtIso || '');
      if (fromMs !== null && (!Number.isFinite(ms) || ms < fromMs)) return false;
      if (toMs !== null && (!Number.isFinite(ms) || ms > toMs)) return false;
      if (txSearch.trim()) {
        const q = txSearch.trim().toLowerCase();
        return (
          t.txId.toLowerCase().includes(q) ||
          t.palpayReference.toLowerCase().includes(q) ||
          t.beneficiaryAccount.toLowerCase().includes(q) ||
          t.beneficiaryName.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [transactions, txStatusFilter, txSearch, txDatePreset, txDateFrom, txDateTo]);

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyConfig(true);
    try {
      const saved = await savePalPayIntegrationConfig({
        adminUid,
        environment,
        enabled,
        simulationMode: environment === 'SANDBOX' ? simulationMode : false,
        baseUrl: baseUrl.trim() || 'https://mahfazatim2.palpay.ps',
        apiVersion: apiVersion.trim() || '/api/v1.0',
        authMode,
        sourceHeader,
        hisabiVer,
        deviceUdid,
        timeoutMs: Number(timeoutMs || 12000),
        maxRetries: Number(maxRetries || 1),
        strictTls: environment === 'PRODUCTION' ? true : strictTls,
        apiKey: apiKeyInput.trim() || undefined,
        userToken: userTokenInput.trim() || undefined,
        hmacSecret: hmacSecretInput.trim() || undefined,
        existingIntegration: currentIntegration,
        existingSettings: settingsDoc,
      });
      if (saved.syncedToCitizenRail) setRailVaultLinked(true);
      setApiKeyInput('');
      setUserTokenInput('');
      setHmacSecretInput('');
      onNotice({
        ok: true,
        msg: saved.syncedToCitizenRail
          ? `تم حفظ إعدادات PalPay (${environment}) وتشفير المفاتيح وربط قناة التحويل للمواطنين (rail_palpay)`
          : `تم حفظ إعدادات PalPay (${environment}) وتشفير بيانات الاعتماد في خزنة الخادم`,
      });
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'تعذر حفظ الإعدادات' });
    } finally {
      setBusyConfig(false);
    }
  };

  const handleTestConnection = async () => {
    setBusyConfig(true);
    try {
      const res = await runPalPayConnectionTest({
        adminUid,
        environment,
        existingIntegration: currentIntegration,
      });
      setProbeSummary(res.probes || []);
      onNotice({ ok: res.ok, msg: res.message });
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'فشل اختبار الاتصال' });
    } finally {
      setBusyConfig(false);
    }
  };

  const handleToggleEnabled = async () => {
    if (!currentIntegration) {
      await savePalPayIntegrationConfig({
        adminUid,
        environment,
        enabled: !enabled,
        simulationMode: environment === 'SANDBOX' ? simulationMode : false,
        baseUrl,
        apiVersion,
        authMode,
        sourceHeader,
        hisabiVer,
        deviceUdid,
        timeoutMs: Number(timeoutMs || 12000),
        maxRetries: Number(maxRetries || 1),
        strictTls: environment === 'PRODUCTION' ? true : strictTls,
        existingIntegration: null,
        existingSettings: settingsDoc,
      });
      setEnabled(!enabled);
      return;
    }
    const nextState = !currentIntegration.enabled;
    await updateDoc(doc(db, 'palpay_integrations', currentIntegration.integrationId), {
      enabled: nextState,
      updatedAt: serverTimestamp(),
    });
    await savePalPayIntegrationConfig({
      adminUid,
      environment,
      enabled: nextState,
      simulationMode: environment === 'SANDBOX' ? simulationMode : false,
      baseUrl: currentIntegration.baseUrl,
      apiVersion,
      authMode,
      sourceHeader,
      hisabiVer,
      deviceUdid,
      timeoutMs: currentIntegration.timeoutMs,
      maxRetries: Number(maxRetries || 1),
      strictTls: environment === 'PRODUCTION' ? true : strictTls,
      existingIntegration: currentIntegration,
      existingSettings: settingsDoc,
    });
    onNotice({ ok: true, msg: `تم ${nextState ? 'تفعيل' : 'تعطيل'} تكامل PalPay (${environment})` });
  };

  const handleVerifyBeneficiary = async () => {
    const rawId = beneficiaryIdentifier.trim();
    if (transferType === 'PAY_TO_FRIEND') {
      const check = validatePalPayMobileNumber(rawId);
      if (!check.valid) {
        resetBeneficiaryVerification();
        setVerifyErrorMsg(check.error || 'يرجى مراجعة رقم الهاتف');
        onNotice({ ok: false, msg: check.error || 'يرجى مراجعة رقم الهاتف' });
        return;
      }
    } else if (rawId.length < 3) {
      resetBeneficiaryVerification();
      setVerifyErrorMsg('يرجى مراجعة رقم حساب المستفيد');
      onNotice({ ok: false, msg: 'يرجى مراجعة رقم حساب المستفيد' });
      return;
    }

    setVerifyingBeneficiary(true);
    setVerifyErrorMsg('');
    setBeneficiaryVerified(false);
    setBeneficiaryConfirmed(false);
    setVerificationResult(null);
    setLastFinalResult(null);

    try {
      const res = await verifyAndSavePalPayBeneficiary({
        uid: adminUid,
        environment,
        transferType,
        identifier: rawId,
        bankNumber: bankNumber.trim() || '89',
        destinationCode: destinationCode.trim(),
        useSwitch,
        currency,
      });

      if (!res.verified) {
        setBeneficiaryVerified(false);
        setVerifiedName('');
        setVerifyErrorMsg(res.message || 'تعذر التحقق من الحساب');
        onNotice({ ok: false, msg: res.message || 'تعذر التحقق من الحساب' });
        return;
      }

      setBeneficiaryIdentifier(res.identifier || rawId);
      setBeneficiaryVerified(true);
      setVerifiedName(res.nameAvailable ? res.verifiedName : '');
      setVerificationResult({
        verified: true,
        simulated: Boolean(res.simulated),
        nameAvailable: Boolean(res.nameAvailable && res.verifiedName),
        identifier: res.identifier || rawId,
        verifiedName: res.verifiedName || '',
        destinationLabel: res.destinationLabel || '',
        destinationCode: res.destinationCode || destinationCode.trim(),
        bankNumber: res.bankNumber || bankNumber.trim() || '89',
        token: res.beneficiaryVerificationToken || '',
        httpStatus: res.httpStatus,
        latencyMs: res.latencyMs,
        source: res.source,
      });
      onNotice({ ok: true, msg: res.message });
    } catch (err) {
      resetBeneficiaryVerification();
      const msg = err instanceof Error ? err.message : 'خدمة التحقق غير متاحة حاليًا';
      setVerifyErrorMsg(msg);
      onNotice({ ok: false, msg });
    } finally {
      setVerifyingBeneficiary(false);
    }
  };

  const handleCreatePreTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!beneficiaryVerified || !beneficiaryConfirmed || !verificationResult) {
      onNotice({
        ok: false,
        msg: 'يرجى التحقق من المستفيد ثم الضغط على «تأكيد المستفيد ومتابعة التحويل» قبل إدخال المبلغ',
      });
      return;
    }
    if (estimatedMinor <= 0) {
      onNotice({ ok: false, msg: 'أدخل مبلغ تحويل صحيح أكبر من صفر' });
      return;
    }
    setBusyTransfer(true);
    setLastFinalResult(null);
    try {
      const pre = await createAndPersistPalPayPreTransfer({
        uid: adminUid,
        environment,
        transferType,
        senderAccountNumber: senderAccount.trim() || 'RKN-WALLET-MAIN',
        beneficiaryIdentifier: verificationResult.identifier,
        beneficiaryName: verificationResult.nameAvailable
          ? verificationResult.verifiedName
          : 'اسم المستفيد غير متاح في استجابة الخادم',
        beneficiaryVerificationToken: verificationResult.token,
        bankNumber: verificationResult.bankNumber,
        destinationCode: verificationResult.destinationCode,
        useSwitch,
        amountMinor: estimatedMinor,
        currency,
        description: description.trim(),
      });
      setPendingConfirmReq(pre);
      onNotice({ ok: true, msg: pre.message });
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'تعذر إنشاء الطلب المبدئي' });
    } finally {
      setBusyTransfer(false);
    }
  };

  const handleConfirmExecution = async () => {
    if (!pendingConfirmReq) return;
    setBusyTransfer(true);
    try {
      const finalRes = await confirmAndPersistPalPayTransfer({
        uid: adminUid,
        environment,
        requestId: pendingConfirmReq.requestId,
        idempotencyKey: pendingConfirmReq.idempotencyKey,
        transferType,
        operationRef: pendingConfirmReq.operationRef,
        providerRequestToken: pendingConfirmReq.providerRequestToken,
        senderAccountNumber: pendingConfirmReq.senderAccountNumber,
        beneficiaryIdentifier: pendingConfirmReq.beneficiaryIdentifier,
        beneficiaryName: pendingConfirmReq.beneficiaryName,
        amountMinor: pendingConfirmReq.amountMinor,
        feeMinor: pendingConfirmReq.feeMinor,
        currency: pendingConfirmReq.currency,
        description: pendingConfirmReq.description,
      });
      setLastFinalResult({
        txId: finalRes.txId,
        palpayReference: finalRes.palpayReference,
        status: finalRes.status,
        responseMessage: finalRes.responseMessage,
        source: finalRes.source,
        totalAmountMinor: finalRes.totalAmountMinor,
        currency: finalRes.currency,
      });
      setPendingConfirmReq(null);
      onNotice({
        ok: finalRes.status === 'Successful',
        msg: `${finalRes.responseMessage} (${finalRes.palpayReference})`,
      });
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'تعذر تنفيذ تأكيد التحويل' });
    } finally {
      setBusyTransfer(false);
    }
  };

  const handleCancelPreTransfer = async () => {
    if (!pendingConfirmReq) return;
    await updateDoc(doc(db, 'palpay_transfer_requests', pendingConfirmReq.requestId), {
      status: 'CANCELLED',
      updatedAt: serverTimestamp(),
    }).catch(() => undefined);
    setPendingConfirmReq(null);
    onNotice({ ok: true, msg: 'تم إلغاء الطلب المبدئي قبل التأكيد دون أي خصم أو إرسال' });
  };

  const handleCheckStatusAndRetryGate = async (tx: PalPayTransactionDoc) => {
    setBusyRecon(true);
    try {
      const check = await checkPalPayTxStatusBeforeRetry({ uid: adminUid, tx });
      onNotice({
        ok: check.retryAllowed,
        msg: `الحالة المؤكدة: ${check.resolvedStatus} — ${check.retryReason}`,
      });
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'تعذر الاستعلام عن الحالة' });
    } finally {
      setBusyRecon(false);
    }
  };

  const handleFetchProviderHistory = async (kind: 'HISTORY' | 'MINISTATEMENT') => {
    setBusyRecon(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/palpay/history', {
        method: 'POST',
        headers,
        body: JSON.stringify({ environment, kind, accountNumber: senderAccount }),
      });
      const json = await parseApiJson(res, 'تعذر جلب السجل');
      if (!res.ok) throw new Error(json?.error || 'تعذر جلب السجل');
      setProviderHistory(Array.isArray(json.records) ? json.records : []);
      setHistoryTitle(kind === 'MINISTATEMENT' ? 'كشف الحساب المصغر (ministatement)' : 'سجل الحوالات (transfersHistory)');
      onNotice({ ok: json.ok, msg: json.message });
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'تعذر جلب السجل' });
    } finally {
      setBusyRecon(false);
    }
  };

  const handleReconcile = async () => {
    setBusyRecon(true);
    try {
      const res = await runPalPayReconciliation({ adminUid, environment, transactions });
      onNotice({ ok: true, msg: `تم فحص ومطابقة ${res.checkedCount} معاملة مع سجل PalPay (${environment})` });
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'فشلت التسوية المالية' });
    } finally {
      setBusyRecon(false);
    }
  };

  return (
    <div className="space-y-6 animate-rukn-enter">
      {/* Premium Fintech Header Banner */}
      <div className="bg-gradient-to-bl from-[#0B1523] via-[#13294B] to-[#172C46] text-white rounded-2xl p-6 border border-[#C6A66B]/40 shadow-xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-[#C6A66B] to-[#9b7b3e] text-[#0B1523] flex items-center justify-center shrink-0 shadow-md">
              <Wallet className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <div className="text-[11px] font-mono-tabular uppercase tracking-widest text-[#C6A66B] font-bold">
                PalPay Wallet Integration · Mahfazati v1.0
              </div>
              <h2 className="text-xl font-extrabold">وحدة تكامل محفظة بال بي (PalPay) المؤسسية</h2>
              <p className="text-xs text-slate-300 max-w-2xl">
                تكامل مالي معزول بين Sandbox وProduction، تنفيذ على مرحلتين (preTransfer ثم تأكيد مستقل)،
                ربط مباشر مع محفظة المواطن عبر الخزنة المشفرة، وتسوية مالية دقيقة.
              </p>
            </div>
          </div>

          {/* Environment Isolation Switcher */}
          <div className="flex items-center gap-2 bg-white/10 p-1.5 rounded-xl border border-white/15">
            {(['SANDBOX', 'PRODUCTION'] as const).map((env) => (
              <button
                key={env}
                type="button"
                onClick={() => {
                  setEnvironment(env);
                  setPendingConfirmReq(null);
                  setLastFinalResult(null);
                  resetBeneficiaryVerification();
                }}
                className={`px-3.5 py-2 rounded-lg text-xs font-extrabold font-mono-tabular transition-colors flex items-center gap-1.5 ${
                  environment === env
                    ? env === 'SANDBOX'
                      ? 'bg-[#C6A66B] text-[#0B1523]'
                      : 'bg-emerald-500 text-white'
                    : 'text-slate-200 hover:bg-white/10'
                }`}
              >
                {env === 'SANDBOX' ? <FlaskConical className="w-3.5 h-3.5" /> : <Server className="w-3.5 h-3.5" />}
                {env}
              </button>
            ))}
          </div>
        </div>

        {/* Status Metadata Row (6 Cards) */}
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
          <div className="rounded-xl bg-white/10 border border-white/10 px-3.5 py-3">
            <div className="text-[11px] text-slate-300">حالة التفعيل ({environment})</div>
            <div className="text-xs font-extrabold mt-1 text-white">
              {enabled ? 'مفعّل' : 'معطّل'} · {environment === 'SANDBOX' && simulationMode ? 'محاكاة' : 'API رسمي'}
            </div>
          </div>
          <div className="rounded-xl bg-white/10 border border-white/10 px-3.5 py-3">
            <div className="text-[11px] text-slate-300">حالة المصادقة</div>
            <div className="text-xs font-extrabold font-mono-tabular mt-1 text-[#DFC690]">
              {currentIntegration?.hasCredentials ? 'مكتملة بالخزنة' : 'غير مكتملة'} · {authMode}
            </div>
          </div>
          <div className="rounded-xl bg-white/10 border border-white/10 px-3.5 py-3">
            <div className="text-[11px] text-slate-300">حالة الاتصال</div>
            <div className="text-xs font-extrabold font-mono-tabular mt-1 flex items-center gap-1.5">
              <span
                className={`w-2 h-2 rounded-full ${
                  currentIntegration?.connectionStatus === 'CONNECTED' ? 'bg-emerald-400' : 'bg-amber-400'
                }`}
              />
              {currentIntegration?.connectionStatus || 'UNCONFIGURED'}
            </div>
          </div>
          <div className="rounded-xl bg-white/10 border border-white/10 px-3.5 py-3">
            <div className="text-[11px] text-slate-300">آخر اختبار اتصال</div>
            <div className="text-[11px] font-bold font-mono-tabular mt-1">
              {currentIntegration?.lastTestIso
                ? new Date(currentIntegration.lastTestIso).toLocaleString('ar-PS')
                : 'لم يُختبر بعد'}
            </div>
          </div>
          <div className="rounded-xl bg-white/10 border border-white/10 px-3.5 py-3">
            <div className="text-[11px] text-slate-300">آخر مزامنة حسابات</div>
            <div className="text-[11px] font-bold font-mono-tabular mt-1">
              {currentIntegration?.lastSyncIso
                ? new Date(currentIntegration.lastSyncIso).toLocaleString('ar-PS')
                : 'لم تتم المزامنة'}
            </div>
          </div>
          <div className="rounded-xl bg-white/10 border border-white/10 px-3.5 py-3">
            <div className="text-[11px] text-slate-300">ربط محفظة المواطن</div>
            <div className="text-xs font-extrabold mt-1 flex items-center gap-1.5">
              <Globe className="w-3.5 h-3.5 text-[#C6A66B]" />
              <span>
                {citizenPalPayRail?.enabled && railVaultLinked
                  ? 'مرتبط ومفعّل'
                  : citizenPalPayRail || railVaultLinked
                  ? 'مرتبط (موقوف)'
                  : 'بانتظار Production'}
              </span>
            </div>
          </div>
        </div>

        {/* Operations KPI Strip */}
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          <div className="rounded-xl bg-emerald-500/15 border border-emerald-400/25 px-4 py-3">
            <div className="text-[11px] text-emerald-200">العمليات الناجحة</div>
            <div className="text-lg font-extrabold font-mono-tabular text-emerald-300 mt-0.5">
              {envHeaderStats.successCount}
            </div>
          </div>
          <div className="rounded-xl bg-amber-500/15 border border-amber-400/25 px-4 py-3">
            <div className="text-[11px] text-amber-200">قيد الانتظار / المعالجة</div>
            <div className="text-lg font-extrabold font-mono-tabular text-amber-300 mt-0.5">
              {envHeaderStats.pendingCount}
            </div>
          </div>
          <div className="rounded-xl bg-rose-500/15 border border-rose-400/25 px-4 py-3">
            <div className="text-[11px] text-rose-200">العمليات الفاشلة</div>
            <div className="text-lg font-extrabold font-mono-tabular text-rose-300 mt-0.5">
              {envHeaderStats.failureCount}
            </div>
          </div>
          <div className="rounded-xl bg-white/10 border border-white/15 px-4 py-3">
            <div className="text-[11px] text-slate-300">إجمالي العمليات ({environment})</div>
            <div className="text-lg font-extrabold font-mono-tabular text-white mt-0.5">
              {envHeaderStats.totalOperations}
            </div>
          </div>
          <div className="col-span-2 md:col-span-1 rounded-xl bg-[#C6A66B]/15 border border-[#C6A66B]/35 px-4 py-3">
            <div className="text-[11px] text-[#DFC690]">إجمالي الحجم الناجح</div>
            <div className="text-[11px] font-bold font-mono-tabular text-white mt-1 space-y-0.5" dir="ltr">
              <div>{formatMinorUnits(envHeaderStats.volumeByCurrency.ILS, 'ILS')}</div>
              {(envHeaderStats.volumeByCurrency.USD > 0 || envHeaderStats.volumeByCurrency.JOD > 0) && (
                <div className="text-[10px] text-slate-300">
                  {formatMinorUnits(envHeaderStats.volumeByCurrency.USD, 'USD')} · {formatMinorUnits(envHeaderStats.volumeByCurrency.JOD, 'JOD')}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Sub Navigation */}
      <div className="flex flex-wrap gap-2 bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-2">
        {[
          { id: 'config' as const, label: 'مركز التكامل والإعدادات', icon: ShieldCheck },
          { id: 'transfer' as const, label: 'تنفيذ حوالة PalPay (10 خطوات)', icon: ArrowLeftRight },
          { id: 'transactions' as const, label: `سجل المعاملات (${transactions.length})`, icon: FileText },
          { id: 'accounts_recon' as const, label: 'الحسابات وكشف الحساب والتسوية', icon: ClipboardCheck },
          { id: 'logs' as const, label: `سجل API المنقّح (${apiLogs.length})`, icon: Terminal },
        ].map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition-colors ${
                isActive
                  ? 'bg-[#172C46] text-white'
                  : 'text-[#172C46]/80 dark:text-slate-300 hover:bg-[#F8F7F3] dark:hover:bg-white/5'
              }`}
            >
              <Icon className="w-3.5 h-3.5 text-[#C6A66B]" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: INTEGRATION CENTER & ENDPOINTS CATALOG */}
      {activeTab === 'config' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleSaveConfig}
            className="lg:col-span-7 bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-4"
          >
            <div className="flex items-center justify-between gap-3 border-b border-[#172C46]/10 dark:border-white/10 pb-3">
              <div>
                <h3 className="font-bold text-base">إعدادات بيئة {environment}</h3>
                <p className="text-xs text-[#172C46]/65 dark:text-slate-400">
                  تُحفظ المفاتيح والتوكنات حصرياً داخل خزنة الخادم المشفرة AES-256-GCM ولا تصل للمتصفح.
                </p>
              </div>
              <button
                type="button"
                onClick={handleToggleEnabled}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold ${
                  enabled ? 'bg-emerald-600 text-white' : 'bg-slate-600 text-white'
                }`}
              >
                <Power className="w-3.5 h-3.5" />
                {enabled ? 'مفعّل' : 'معطّل'}
              </button>
            </div>

            {environment === 'SANDBOX' && (
              <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-3.5 flex items-center justify-between gap-3">
                <div className="text-xs text-amber-900 dark:text-amber-200">
                  <span className="font-bold block">وضع المحاكاة التجريبية (Sandbox Simulation — صفر أموال حقيقية)</span>
                  يتيح اختبار دورة الـ 10 خطوات كاملة والحسابات وكشف الحساب قبل استلام بيانات PalPay الرسمية.
                </div>
                <input
                  type="checkbox"
                  checked={simulationMode}
                  onChange={(e) => setSimulationMode(e.target.checked)}
                  className="w-4 h-4 accent-[#172C46]"
                />
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="md:col-span-2">
                <label className="block text-xs font-semibold mb-1">Base URL (HTTPS)</label>
                <input
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  dir="ltr"
                  placeholder="https://mahfazatim2.palpay.ps"
                  className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">وضع المصادقة</label>
                <select
                  value={authMode}
                  onChange={(e) => setAuthMode(e.target.value as typeof authMode)}
                  className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs font-mono-tabular"
                >
                  <option value="PALPAY_V1">PALPAY_V1 (Bearer + UserToken)</option>
                  <option value="BEARER">BEARER Token</option>
                  <option value="API_KEY_HEADER">API_KEY_HEADER</option>
                  <option value="HMAC_SHA256">HMAC_SHA256 Signed</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">مهلة الاتصال (Timeout ms)</label>
                <input
                  type="number"
                  value={timeoutMs}
                  onChange={(e) => setTimeoutMs(e.target.value)}
                  dir="ltr"
                  className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">إصدار واجهة API (API Version)</label>
                <input
                  value={apiVersion}
                  onChange={(e) => setApiVersion(e.target.value)}
                  dir="ltr"
                  placeholder="/api/v1.0"
                  className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">عدد إعادة المحاولات الآمنة (0–5)</label>
                <input
                  type="number"
                  min={0}
                  max={5}
                  value={maxRetries}
                  onChange={(e) => setMaxRetries(e.target.value)}
                  dir="ltr"
                  className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">X-PALPAY-Source</label>
                <input
                  value={sourceHeader}
                  onChange={(e) => setSourceHeader(e.target.value)}
                  dir="ltr"
                  className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">X-HISABI-VER</label>
                <input
                  value={hisabiVer}
                  onChange={(e) => setHisabiVer(e.target.value)}
                  dir="ltr"
                  placeholder="2.0"
                  className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs font-mono-tabular"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-xs font-semibold mb-1">X-MBS-Udid (اختياري)</label>
                <input
                  value={deviceUdid}
                  onChange={(e) => setDeviceUdid(e.target.value)}
                  dir="ltr"
                  className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs font-mono-tabular"
                />
              </div>
              <div className="md:col-span-2 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#172C46]/10 dark:border-white/10 p-3 flex items-center justify-between gap-3">
                <div className="text-xs">
                  <span className="font-bold text-[#172C46] dark:text-white block">
                    التحقق الصارم من شهادات SSL / TLS
                  </span>
                  <span className="text-[11px] text-[#172C46]/65 dark:text-slate-400">
                    {environment === 'PRODUCTION'
                      ? 'مُفرض تلقائياً في بيئة Production لمنع الاتصال بأي خادم غير موثوق.'
                      : 'تفعيل التحقق الصارم لشهادات HTTPS أثناء اختبارات Sandbox.'}
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={environment === 'PRODUCTION' ? true : strictTls}
                  disabled={environment === 'PRODUCTION'}
                  onChange={(e) => setStrictTls(e.target.checked)}
                  className="w-4 h-4 accent-[#172C46]"
                />
              </div>
              <div className="md:col-span-2 rounded-xl bg-[#172C46]/5 dark:bg-white/5 border border-[#C6A66B]/30 p-3 text-xs flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-bold text-[#172C46] dark:text-[#DFC690]">
                    ربط قناة تحويل المواطنين (rail_palpay):
                  </span>{' '}
                  <span className="text-[#172C46]/70 dark:text-slate-300">
                    {environment === 'PRODUCTION'
                      ? 'عند حفظ بيانات الإنتاج، تتم مزامنة قناة PalPay للمواطنين تلقائياً.'
                      : 'بيئة Sandbox معزولة تماماً ولا تؤثر على تحويلات المواطنين الفعلية.'}
                  </span>
                </div>
                <span className="font-mono-tabular text-[11px] font-bold text-[#C6A66B]">
                  {citizenPalPayRail?.enabled ? 'ACTIVE · LINKED' : 'ISOLATED'}
                </span>
              </div>
            </div>

            <div className="rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#172C46]/10 dark:border-white/10 p-4 space-y-3">
              <div className="flex items-center gap-2 text-xs font-bold text-[#172C46] dark:text-[#C6A66B]">
                <Lock className="w-3.5 h-3.5" />
                بيانات الاعتماد الرسمية ({environment}) — للكتابة فقط في خزنة الخادم
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <input
                  type="password"
                  value={apiKeyInput}
                  onChange={(e) => setApiKeyInput(e.target.value)}
                  placeholder="API Key / AuthToken"
                  dir="ltr"
                  className="px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-white dark:bg-[#122238] text-xs font-mono-tabular"
                />
                <input
                  type="password"
                  value={userTokenInput}
                  onChange={(e) => setUserTokenInput(e.target.value)}
                  placeholder="X-PALPAY-UserToken"
                  dir="ltr"
                  className="px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-white dark:bg-[#122238] text-xs font-mono-tabular"
                />
                <input
                  type="password"
                  value={hmacSecretInput}
                  onChange={(e) => setHmacSecretInput(e.target.value)}
                  placeholder="HMAC Secret (اختياري)"
                  dir="ltr"
                  className="px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-white dark:bg-[#122238] text-xs font-mono-tabular"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-3 pt-2">
              <button
                type="submit"
                disabled={busyConfig}
                className="px-5 py-2.5 rounded-xl bg-[#172C46] text-white text-xs font-bold hover:bg-[#1d395c] disabled:opacity-50"
              >
                {busyConfig ? 'جاري الحفظ...' : `حفظ إعدادات ${environment}`}
              </button>
              <button
                type="button"
                disabled={busyConfig}
                onClick={handleTestConnection}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#C6A66B] text-[#172C46] text-xs font-extrabold hover:bg-[#d4b67d] disabled:opacity-50"
              >
                <Activity className="w-4 h-4" />
                اختبار الاتصال الفعلي
              </button>
            </div>

            {probeSummary.length > 0 && (
              <div className="rounded-xl border border-[#172C46]/15 dark:border-white/15 p-3 space-y-2 text-xs">
                <div className="font-bold">نتائج اختبار المسارات:</div>
                {probeSummary.map((p, idx) => (
                  <div key={idx} className="flex flex-wrap items-center justify-between gap-2 bg-[#F8F7F3] dark:bg-[#0B1523] rounded-lg px-3 py-2">
                    <span className="font-mono-tabular font-semibold" dir="ltr">{p.endpoint}</span>
                    <span className={p.reachable ? 'text-emerald-600 font-bold' : 'text-rose-600 font-bold'}>
                      HTTP {p.httpStatus} · {p.latencyMs}ms — {p.summary}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </form>

          {/* 8 APK Endpoints Catalog */}
          <div className="lg:col-span-5 bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="font-bold text-base">مركز إدارة مسارات API (8 نقاط اتصال)</h3>
                <p className="text-xs text-[#172C46]/70 dark:text-slate-300 mt-1">
                  Base URL: <span className="font-mono-tabular font-bold" dir="ltr">{baseUrl || 'https://mahfazatim2.palpay.ps'}</span>
                </p>
              </div>
              <button
                type="button"
                disabled={busyConfig}
                onClick={handleTestConnection}
                className="px-3 py-1.5 rounded-lg border border-[#C6A66B]/50 text-[11px] font-bold text-[#172C46] dark:text-[#DFC690] hover:bg-[#C6A66B]/15 shrink-0"
              >
                فحص المسارات
              </button>
            </div>

            {complianceNotice && (
              <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-3 text-[11px] text-amber-800 dark:text-amber-200 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-500" />
                <span>{complianceNotice}</span>
              </div>
            )}

            <div className="space-y-2">
              {endpoints.map((ep) => {
                const probeMatch = probeSummary.find(
                  (p) => p.endpoint === ep.fullRelativePath || p.endpoint.endsWith(ep.path)
                );
                return (
                  <div
                    key={ep.id}
                    className="rounded-xl border border-[#172C46]/10 dark:border-white/10 bg-[#F8F7F3] dark:bg-[#0B1523] p-3 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold">{ep.arabicTitle}</span>
                      <div className="flex items-center gap-1.5">
                        {probeMatch && (
                          <span
                            className={`text-[10px] font-mono-tabular font-bold ${
                              probeMatch.reachable ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            HTTP {probeMatch.httpStatus} · {probeMatch.latencyMs}ms
                          </span>
                        )}
                        <span className="px-2 py-0.5 rounded bg-[#172C46] text-[#C6A66B] text-[10px] font-mono-tabular font-bold">
                          {ep.method}
                        </span>
                      </div>
                    </div>
                    <div className="text-[11px] font-mono-tabular text-[#172C46]/80 dark:text-slate-300" dir="ltr">
                      {ep.fullRelativePath}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: 10-STEP TWO-PHASE TRANSFER LIFECYCLE */}
      {activeTab === 'transfer' && (
        <div className="space-y-6">
          {/* 10-Step Progress Bar */}
          <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-5">
            <div className="flex items-center justify-between text-xs font-bold mb-3">
              <span>دورة حياة التحويل القياسية (10 خطوات موثقة)</span>
              <span className="font-mono-tabular text-[#C6A66B]">المرحلة الحالية: {transferStepNumber} / 10</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-5 lg:grid-cols-10 gap-2 text-[10px]">
              {[
                '1. بيانات المستفيد',
                '2. التحقق الرسمي',
                '3. مبلغ التحويل',
                '4. ملخص الرسوم',
                '5. طلب preTransfer',
                '6. مرجع العملية',
                '7. شاشة التأكيد',
                '8. التنفيذ الفعلي',
                '9. انتظار النتيجة',
                '10. السجل والتسوية',
              ].map((lbl, i) => {
                const stepIdx = i + 1;
                const done = transferStepNumber >= stepIdx;
                return (
                  <div
                    key={lbl}
                    className={`rounded-lg px-2 py-1.5 text-center font-semibold border ${
                      done
                        ? 'bg-[#172C46] text-[#C6A66B] border-[#C6A66B]/40'
                        : 'bg-[#F8F7F3] dark:bg-[#0B1523] text-[#172C46]/55 dark:text-slate-400 border-transparent'
                    }`}
                  >
                    {lbl}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <form
              onSubmit={handleCreatePreTransfer}
              className="lg:col-span-7 bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-4"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-bold text-base">إنشاء تحويل إلى محفظة PalPay</h3>
                <span
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold font-mono-tabular ${
                    environment === 'SANDBOX'
                      ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                      : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  }`}
                >
                  {environment} {environment === 'SANDBOX' && simulationMode ? '(محاكاة آمنة)' : ''}
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">حساب المحفظة المرسلة</label>
                  <input
                    list="rukn_wallet_accounts"
                    value={senderAccount}
                    onChange={(e) => setSenderAccount(e.target.value)}
                    dir="ltr"
                    className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs font-mono-tabular"
                  />
                  <datalist id="rukn_wallet_accounts">
                    <option value="RKN-WALLET-MAIN" />
                    {wallets.map((w) => (
                      <option key={w.walletId} value={w.walletNumber}>
                        {w.walletNumber} ({w.currency})
                      </option>
                    ))}
                  </datalist>
                </div>

                <div>
                  <label className="block text-xs font-semibold mb-1">نوع التحويل المعتمد</label>
                  <select
                    value={transferType}
                    onChange={(e) => {
                      setTransferType(e.target.value as PalPayTransferWorkflow);
                      resetBeneficiaryVerification();
                    }}
                    className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs font-bold"
                  >
                    <option value="PAY_TO_FRIEND">تحويل لصديق (checkPayToFriendAccount / prePayToFriend)</option>
                    <option value="DIRECT_TRANSFER">تحويل حساب مباشر (preTransfer / confirmTransfer)</option>
                  </select>
                </div>

                {/* SECTION: بيانات المستفيد (BENEFICIARY VERIFICATION WORKFLOW) */}
                <div className="md:col-span-2 rounded-2xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] p-4 space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#172C46]/10 dark:border-white/10 pb-2.5">
                    <div>
                      <h4 className="text-sm font-extrabold text-[#172C46] dark:text-white flex items-center gap-2">
                        <UserCheck className="w-4 h-4 text-[#C6A66B]" />
                        بيانات المستفيد
                      </h4>
                      <p className="text-[11px] text-[#172C46]/65 dark:text-slate-400">
                        أدخل رقم هاتف المستفيد وتحقق من الحساب لدى PalPay لعرض اسم صاحب المحفظة قبل المتابعة.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowSwitchAdvanced((s) => !s)}
                      className="text-[11px] font-bold text-[#172C46] dark:text-[#C6A66B] underline underline-offset-4"
                    >
                      {showSwitchAdvanced ? 'إخفاء إعدادات Switch' : 'إعدادات Switch والوجهة'}
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                    <div className="sm:col-span-8">
                      <label className="block text-xs font-semibold mb-1">
                        {transferType === 'PAY_TO_FRIEND' ? 'رقم هاتف المستفيد (mobileNumber)' : 'رقم حساب PalPay للمستفيد'}
                      </label>
                      <input
                        value={beneficiaryIdentifier}
                        onChange={(e) => {
                          setBeneficiaryIdentifier(e.target.value);
                          resetBeneficiaryVerification();
                        }}
                        dir="ltr"
                        placeholder={transferType === 'PAY_TO_FRIEND' ? '059XXXXXXX' : 'PPY-SBX-1001'}
                        className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-white dark:bg-[#122238] text-xs font-mono-tabular"
                      />
                    </div>
                    <div className="sm:col-span-4">
                      <label className="block text-xs font-semibold mb-1">رمز جهة التحويل (اختياري)</label>
                      <input
                        value={destinationCode}
                        onChange={(e) => {
                          setDestinationCode(e.target.value);
                          resetBeneficiaryVerification();
                        }}
                        dir="ltr"
                        placeholder="DESTINATION_CODE"
                        className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-white dark:bg-[#122238] text-xs font-mono-tabular"
                      />
                    </div>
                  </div>

                  {showSwitchAdvanced && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-xl bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 p-3 text-xs">
                      <div>
                        <label className="block text-[11px] font-semibold mb-1">bankNumber (افتراضي 89)</label>
                        <input
                          value={bankNumber}
                          onChange={(e) => {
                            setBankNumber(e.target.value);
                            resetBeneficiaryVerification();
                          }}
                          dir="ltr"
                          className="w-full px-3 py-1.5 rounded-lg border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs font-mono-tabular"
                        />
                      </div>
                      <div className="flex items-center justify-between pt-4 sm:pt-5">
                        <label className="text-[11px] font-semibold">useSwitch (التحقق عبر Switch)</label>
                        <input
                          type="checkbox"
                          checked={useSwitch}
                          onChange={(e) => {
                            setUseSwitch(e.target.checked);
                            resetBeneficiaryVerification();
                          }}
                          className="w-4 h-4 accent-[#172C46]"
                        />
                      </div>
                      <div className="sm:col-span-2 text-[10px] text-amber-700 dark:text-amber-300">
                        ملاحظة فنية: القيمتان bankNumber=&quot;89&quot; وuseSwitch=true مستخرجتان من تحليل APK كقيم أولية وتُراجعان وفق التوثيق الرسمي لـ PalPay.
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      disabled={verifyingBeneficiary || busyTransfer}
                      onClick={handleVerifyBeneficiary}
                      className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#172C46] text-white text-xs font-extrabold hover:bg-[#1d395c] disabled:opacity-50"
                    >
                      {verifyingBeneficiary ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin text-[#C6A66B]" />
                          جاري التحقق من الحساب...
                        </>
                      ) : (
                        <>
                          <UserCheck className="w-4 h-4 text-[#C6A66B]" />
                          التحقق من الحساب
                        </>
                      )}
                    </button>

                    {environment === 'SANDBOX' && (
                      <div className="text-[10px] text-[#172C46]/65 dark:text-slate-400">
                        اختبار Sandbox: <span className="font-mono-tabular" dir="ltr">0599123456</span> (اسم متاح) ·{' '}
                        <span className="font-mono-tabular" dir="ltr">0599000888</span> (بدون اسم) ·{' '}
                        <span className="font-mono-tabular" dir="ltr">0599000404</span> (غير موجود) ·{' '}
                        <span className="font-mono-tabular" dir="ltr">0599000503</span> (خدمة غير متاحة)
                      </div>
                    )}
                  </div>

                  {verifyErrorMsg && (
                    <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-3 flex items-center gap-2 text-xs text-rose-700 dark:text-rose-300 font-semibold">
                      <XCircle className="w-4 h-4 shrink-0" />
                      <span>{verifyErrorMsg}</span>
                    </div>
                  )}

                  {/* VERIFICATION RESULT CARD */}
                  {verificationResult && (
                    <div className="rounded-2xl bg-white dark:bg-[#122238] border-2 border-emerald-500/45 p-4 space-y-3 shadow-sm">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#172C46]/10 dark:border-white/10 pb-2.5">
                        <div className="flex items-center gap-2">
                          <CheckCircle2 className="w-5 h-5 text-emerald-500 shrink-0" />
                          <span className="text-xs font-extrabold text-emerald-700 dark:text-emerald-300">
                            حالة الحساب: تم التحقق
                          </span>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded-lg text-[10px] font-bold font-mono-tabular ${
                            verificationResult.simulated
                              ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                              : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          }`}
                        >
                          {verificationResult.simulated ? 'محاكاة Sandbox (غير حقيقي)' : `PalPay API · HTTP ${verificationResult.httpStatus}`}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                        <div className="rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] p-3">
                          <div className="text-[11px] text-[#172C46]/60 dark:text-slate-400">اسم المستفيد</div>
                          {verificationResult.nameAvailable ? (
                            <div className="text-sm font-extrabold text-[#172C46] dark:text-white mt-0.5">
                              {verificationResult.verifiedName}
                            </div>
                          ) : (
                            <div className="text-xs font-bold text-amber-700 dark:text-amber-300 mt-0.5">
                              اسم المستفيد غير متاح في استجابة الخادم
                            </div>
                          )}
                        </div>
                        <div className="rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] p-3">
                          <div className="text-[11px] text-[#172C46]/60 dark:text-slate-400">رقم الهاتف / الحساب</div>
                          <div className="text-sm font-mono-tabular font-bold text-[#172C46] dark:text-white mt-0.5" dir="ltr">
                            {verificationResult.identifier}
                          </div>
                        </div>
                        {(verificationResult.destinationLabel || verificationResult.destinationCode) && (
                          <div className="sm:col-span-2 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] p-2.5 flex items-center justify-between text-[11px]">
                            <span className="text-[#172C46]/65 dark:text-slate-400">جهة التحويل</span>
                            <span className="font-bold text-[#172C46] dark:text-white">
                              {verificationResult.destinationLabel || verificationResult.destinationCode}
                              {verificationResult.bankNumber ? ` · Bank #${verificationResult.bankNumber}` : ''}
                            </span>
                          </div>
                        )}
                      </div>

                      {!beneficiaryConfirmed ? (
                        <button
                          type="button"
                          onClick={() => setBeneficiaryConfirmed(true)}
                          className="w-full py-2.5 rounded-xl bg-[#C6A66B] text-[#172C46] text-xs font-extrabold hover:bg-[#d5b97f] inline-flex items-center justify-center gap-2"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          تأكيد المستفيد ومتابعة التحويل
                        </button>
                      ) : (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-emerald-500/10 border border-emerald-500/25 px-3 py-2 text-xs">
                          <span className="font-bold text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
                            <CheckCircle2 className="w-4 h-4" />
                            تم تأكيد المستفيد — يمكنك الآن إدخال مبلغ التحويل
                          </span>
                          <button
                            type="button"
                            onClick={resetBeneficiaryVerification}
                            className="text-[11px] font-bold text-[#172C46] dark:text-[#C6A66B] underline"
                          >
                            تغيير المستفيد
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {!beneficiaryConfirmed && (
                  <div className="md:col-span-2 rounded-xl bg-amber-500/10 border border-amber-500/25 p-3 text-xs text-amber-800 dark:text-amber-200 flex items-center gap-2">
                    <Lock className="w-4 h-4 shrink-0 text-amber-500" />
                    <span>
                      إدخال مبلغ التحويل وإنشاء طلب preTransfer مقفلان أمنياً حتى إتمام التحقق من الحساب وتأكيد المستفيد.
                    </span>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-semibold mb-1">مبلغ التحويل</label>
                  <input
                    value={amountInput}
                    disabled={!beneficiaryConfirmed}
                    onChange={(e) => setAmountInput(e.target.value)}
                    dir="ltr"
                    className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs font-mono-tabular disabled:opacity-50"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">العملة</label>
                  <select
                    value={currency}
                    disabled={!beneficiaryConfirmed}
                    onChange={(e) => setCurrency(e.target.value as Currency)}
                    className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs font-mono-tabular font-bold disabled:opacity-50"
                  >
                    <option value="ILS">ILS (شيكل)</option>
                    <option value="USD">USD (دولار)</option>
                    <option value="JOD">JOD (دينار)</option>
                  </select>
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs font-semibold mb-1">وصف العملية</label>
                  <input
                    value={description}
                    disabled={!beneficiaryConfirmed}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="سداد مستحقات / حوالة شخصية..."
                    className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs disabled:opacity-50"
                  />
                </div>
              </div>

              {/* Fee & Total Summary (Step 4) */}
              <div className="rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#172C46]/10 dark:border-white/10 p-4 space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-[#172C46]/65 dark:text-slate-400">مبلغ الحوالة</span>
                  <span className="font-mono-tabular font-bold">{formatMinorUnits(estimatedMinor, currency)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#172C46]/65 dark:text-slate-400">رسوم التحويل التقديرية (تُعتمد من preTransfer)</span>
                  <span className="font-mono-tabular font-bold">{formatMinorUnits(estimatedFeeMinor, currency)}</span>
                </div>
                <div className="flex justify-between border-t border-[#172C46]/10 dark:border-white/10 pt-2 text-sm">
                  <span className="font-extrabold">الإجمالي المتوقع</span>
                  <span className="font-mono-tabular font-extrabold text-[#C6A66B]">
                    {formatMinorUnits(estimatedMinor + estimatedFeeMinor, currency)}
                  </span>
                </div>
              </div>

              <button
                type="submit"
                disabled={busyTransfer || !beneficiaryVerified || !beneficiaryConfirmed}
                className="w-full py-3 rounded-xl bg-[#172C46] text-white text-xs font-extrabold hover:bg-[#1e3a5f] disabled:opacity-50"
              >
                {busyTransfer ? 'جاري التنفيذ...' : 'الخطوة 5: إنشاء طلب التحويل المبدئي (preTransfer)'}
              </button>
            </form>

            {/* Right column: Recent verified beneficiaries & active pre-requests */}
            <div className="lg:col-span-5 space-y-4">
              {lastFinalResult && (
                <div
                  className={`rounded-2xl p-5 border space-y-2 ${
                    lastFinalResult.status === 'Successful'
                      ? 'bg-emerald-500/10 border-emerald-500/35'
                      : lastFinalResult.status === 'Pending' || lastFinalResult.status === 'Processing'
                      ? 'bg-amber-500/10 border-amber-500/35'
                      : 'bg-rose-500/10 border-rose-500/35'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-extrabold text-sm">نتيجة التأكيد النهائي (الخطوة 9–10)</span>
                    <span className={`px-2 py-0.5 rounded-lg text-[10px] font-bold border ${STATUS_BADGE_MAP[lastFinalResult.status].cls}`}>
                      {STATUS_BADGE_MAP[lastFinalResult.status].label}
                    </span>
                  </div>
                  <div className="text-xs">{lastFinalResult.responseMessage}</div>
                  <div className="grid grid-cols-2 gap-2 text-[11px] font-mono-tabular pt-1">
                    <div>المرجع: {lastFinalResult.palpayReference}</div>
                    <div>المصدر: {lastFinalResult.source}</div>
                    <div>TX ID: {lastFinalResult.txId}</div>
                    <div>الإجمالي: {formatMinorUnits(lastFinalResult.totalAmountMinor, lastFinalResult.currency)}</div>
                  </div>
                </div>
              )}

              <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-5 space-y-3">
                <h4 className="font-bold text-sm">المستفيدون الموثّقون أخيراً ({beneficiaries.length})</h4>
                <div className="space-y-2 max-h-48 overflow-y-auto">
                  {beneficiaries.slice(0, 6).map((b) => (
                    <button
                      key={b.beneficiaryId}
                      type="button"
                      onClick={() => {
                        setTransferType(b.transferType);
                        setBeneficiaryIdentifier(b.identifier);
                        if (b.destinationCode !== undefined) setDestinationCode(b.destinationCode);
                        if (b.bankNumber) setBankNumber(b.bankNumber);
                        resetBeneficiaryVerification();
                        onNotice({
                          ok: true,
                          msg: 'تمت تعبئة الرقم — اضغط «التحقق من الحساب» لتجديد التحقق الفوري من الخادم',
                        });
                      }}
                      className="w-full text-right rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] p-2.5 text-xs flex items-center justify-between hover:border-[#C6A66B] border border-transparent"
                    >
                      <div>
                        <div className="font-bold">
                          {b.verifiedName || 'اسم المستفيد غير متاح في استجابة الخادم'}
                        </div>
                        <div className="text-[11px] font-mono-tabular text-[#172C46]/65 dark:text-slate-400" dir="ltr">
                          {b.identifier} · {b.environment}
                        </div>
                      </div>
                      <span className="text-[10px] font-bold text-[#C6A66B]">اختيار وإعادة تحقق</span>
                    </button>
                  ))}
                  {beneficiaries.length === 0 && (
                    <div className="text-xs text-[#172C46]/60 dark:text-slate-400">لا يوجد مستفيدون موثقون بعد.</div>
                  )}
                </div>
              </div>

              <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-5 space-y-3">
                <h4 className="font-bold text-sm">طلبات preTransfer المبدئية ({transferRequests.length})</h4>
                <div className="space-y-2 max-h-48 overflow-y-auto">
                  {transferRequests.slice(0, 6).map((req) => (
                    <div key={req.requestId} className="rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] p-2.5 text-xs flex items-center justify-between">
                      <div>
                        <div className="font-mono-tabular font-bold">{req.operationRef}</div>
                        <div className="text-[11px] text-[#172C46]/70 dark:text-slate-400">
                          {req.beneficiaryName} · {formatMinorUnits(req.totalAmountMinor, req.currency)}
                        </div>
                      </div>
                      <span className="px-2 py-0.5 rounded bg-[#172C46]/10 dark:bg-white/10 text-[10px] font-mono-tabular font-bold">
                        {req.status}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: TRANSACTIONS LOG (ALL 12 COLUMNS + 6 STATUSES + SAFE RETRY CHECK) */}
      {activeTab === 'transactions' && (
        <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="font-bold text-base">جدول سجل معاملات PalPay</h3>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 p-1 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#172C46]/10 dark:border-white/10">
                {(
                  [
                    { id: 'ALL', label: 'الكل' },
                    { id: '7D', label: 'آخر 7 أيام' },
                    { id: '30D', label: 'آخر 30 يوماً' },
                  ] as const
                ).map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      setTxDatePreset(preset.id);
                      if (preset.id !== 'ALL') {
                        setTxDateFrom('');
                        setTxDateTo('');
                      }
                    }}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors ${
                      txDatePreset === preset.id
                        ? 'bg-[#172C46] text-[#C6A66B]'
                        : 'text-[#172C46]/70 dark:text-slate-300'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              <input
                type="date"
                value={txDateFrom}
                onChange={(e) => {
                  setTxDateFrom(e.target.value);
                  setTxDatePreset(e.target.value || txDateTo ? 'CUSTOM' : 'ALL');
                }}
                aria-label="من تاريخ"
                className="px-2.5 py-1.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-[11px] font-mono-tabular"
              />
              <input
                type="date"
                value={txDateTo}
                onChange={(e) => {
                  setTxDateTo(e.target.value);
                  setTxDatePreset(txDateFrom || e.target.value ? 'CUSTOM' : 'ALL');
                }}
                aria-label="إلى تاريخ"
                className="px-2.5 py-1.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-[11px] font-mono-tabular"
              />
              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute right-3 top-2.5 text-[#172C46]/50" />
                <input
                  value={txSearch}
                  onChange={(e) => setTxSearch(e.target.value)}
                  placeholder="بحث برقم TX أو مرجع PalPay..."
                  className="pr-8 pl-3 py-1.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs"
                />
              </div>
              <select
                value={txStatusFilter}
                onChange={(e) => setTxStatusFilter(e.target.value as 'ALL' | PalPayTxStatus)}
                className="px-3 py-1.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs font-bold"
              >
                <option value="ALL">كل الحالات (6)</option>
                <option value="Pending">Pending</option>
                <option value="Processing">Processing</option>
                <option value="Successful">Successful</option>
                <option value="Failed">Failed</option>
                <option value="Reversed">Reversed</option>
                <option value="Unknown">Unknown</option>
              </select>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs border-collapse">
              <thead>
                <tr className="border-b border-[#172C46]/15 dark:border-white/10 text-[11px] text-[#172C46]/70 dark:text-slate-300">
                  <th className="py-2.5 px-2">رقم العملية الداخلي</th>
                  <th className="py-2.5 px-2">مرجع PalPay</th>
                  <th className="py-2.5 px-2">الحساب المرسل</th>
                  <th className="py-2.5 px-2">حساب المستفيد</th>
                  <th className="py-2.5 px-2">اسم المستفيد</th>
                  <th className="py-2.5 px-2">المبلغ</th>
                  <th className="py-2.5 px-2">العملة</th>
                  <th className="py-2.5 px-2">الرسوم</th>
                  <th className="py-2.5 px-2">التاريخ والوقت</th>
                  <th className="py-2.5 px-2">الحالة</th>
                  <th className="py-2.5 px-2">رسالة الرد</th>
                  <th className="py-2.5 px-2">المصدر</th>
                  <th className="py-2.5 px-2">إجراء التحقق</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#172C46]/10 dark:divide-white/10">
                {filteredTransactions.map((tx) => {
                  const badge = STATUS_BADGE_MAP[tx.status] || STATUS_BADGE_MAP.Unknown;
                  return (
                    <tr key={tx.txId} className="hover:bg-[#F8F7F3]/60 dark:hover:bg-white/5">
                      <td className="py-2.5 px-2 font-mono-tabular text-[11px]" dir="ltr">{tx.txId}</td>
                      <td className="py-2.5 px-2 font-mono-tabular font-bold text-[11px]" dir="ltr">{tx.palpayReference}</td>
                      <td className="py-2.5 px-2 font-mono-tabular text-[11px]" dir="ltr">{tx.senderAccount}</td>
                      <td className="py-2.5 px-2 font-mono-tabular text-[11px]" dir="ltr">{tx.beneficiaryAccount}</td>
                      <td className="py-2.5 px-2 font-semibold">{tx.beneficiaryName}</td>
                      <td className="py-2.5 px-2 font-mono-tabular font-bold">{formatMinorUnits(tx.amountMinor, tx.currency)}</td>
                      <td className="py-2.5 px-2 font-mono-tabular">{tx.currency}</td>
                      <td className="py-2.5 px-2 font-mono-tabular">{formatMinorUnits(tx.feeMinor, tx.currency)}</td>
                      <td className="py-2.5 px-2 font-mono-tabular text-[11px]">
                        {new Date(tx.executedAtIso).toLocaleString('ar-PS')}
                      </td>
                      <td className="py-2.5 px-2">
                        <span className={`px-2 py-0.5 rounded-lg text-[10px] font-bold border whitespace-nowrap ${badge.cls}`}>
                          {badge.label}
                        </span>
                      </td>
                      <td className="py-2.5 px-2 max-w-[200px] truncate" title={tx.responseMessage}>
                        {tx.responseMessage}
                      </td>
                      <td className="py-2.5 px-2 font-mono-tabular text-[10px]">{tx.source}</td>
                      <td className="py-2.5 px-2">
                        <button
                          type="button"
                          disabled={busyRecon}
                          onClick={() => handleCheckStatusAndRetryGate(tx)}
                          className="px-2.5 py-1 rounded-lg bg-[#172C46] text-white text-[10px] font-bold whitespace-nowrap"
                        >
                          فحص الحالة
                        </button>
                      </td>
                    </tr>
                  );
                })}
                {filteredTransactions.length === 0 && (
                  <tr>
                    <td colSpan={13} className="py-8 text-center text-[#172C46]/55 dark:text-slate-400">
                      لا توجد معاملات PalPay مسجلة بعد — جرّب تنفيذ حوالة في بيئة Sandbox من تبويب التنفيذ.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: ACCOUNTS, MINISTATEMENT & RECONCILIATION */}
      {activeTab === 'accounts_recon' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* PalPay Accounts */}
            <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-base">حسابات PalPay المرتبطة (getPalPayAccounts)</h3>
                <button
                  type="button"
                  disabled={busyRecon}
                  onClick={async () => {
                    setBusyRecon(true);
                    try {
                      const res = await syncPalPayAccounts({ adminUid, environment });
                      onNotice({ ok: res.ok, msg: res.message });
                    } catch (err) {
                      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'فشلت المزامنة' });
                    } finally {
                      setBusyRecon(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#172C46] text-white text-xs font-bold"
                >
                  <RefreshCw className="w-3.5 h-3.5 text-[#C6A66B]" />
                  مزامنة الحسابات
                </button>
              </div>
              <div className="space-y-2">
                {palpayAccounts.map((acc) => (
                  <div key={acc.accountId} className="rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] p-3 text-xs flex items-center justify-between">
                    <div>
                      <div className="font-bold">{acc.accountTitle}</div>
                      <div className="font-mono-tabular text-[11px] text-[#172C46]/65 dark:text-slate-400" dir="ltr">
                        {acc.palpayAccountNo} · {acc.currency} · {acc.environment}
                      </div>
                    </div>
                    <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold">
                      {acc.status}
                    </span>
                  </div>
                ))}
                {palpayAccounts.length === 0 && (
                  <div className="text-xs text-[#172C46]/60 dark:text-slate-400">اضغط «مزامنة الحسابات» لجلب حسابات البيئة المختارة.</div>
                )}
              </div>
            </div>

            {/* History & Ministatement */}
            <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-bold text-base">سجل المزود وكشف الحساب المصغر</h3>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={busyRecon}
                    onClick={() => handleFetchProviderHistory('HISTORY')}
                    className="px-3 py-1.5 rounded-xl bg-[#172C46] text-white text-xs font-bold"
                  >
                    transfersHistory
                  </button>
                  <button
                    type="button"
                    disabled={busyRecon}
                    onClick={() => handleFetchProviderHistory('MINISTATEMENT')}
                    className="px-3 py-1.5 rounded-xl bg-[#C6A66B] text-[#172C46] text-xs font-extrabold"
                  >
                    ministatement
                  </button>
                </div>
              </div>
              {historyTitle && <div className="text-xs font-bold text-[#C6A66B]">{historyTitle}</div>}
              <div className="space-y-2 max-h-56 overflow-y-auto">
                {providerHistory.map((h, i) => (
                  <div key={i} className="rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] p-3 text-xs flex items-center justify-between">
                    <div>
                      <div className="font-mono-tabular font-bold">{h.reference}</div>
                      <div className="text-[11px] text-[#172C46]/70 dark:text-slate-400">
                        {h.beneficiaryName} · {h.beneficiaryAccount}
                      </div>
                    </div>
                    <div className="text-left font-mono-tabular">
                      <div className="font-bold">{formatMinorUnits(h.amountMinor, h.currency)}</div>
                      <div className="text-[10px]">{h.status}</div>
                    </div>
                  </div>
                ))}
                {providerHistory.length === 0 && (
                  <div className="text-xs text-[#172C46]/60 dark:text-slate-400">لم يُجلب كشف المزود بعد.</div>
                )}
              </div>
            </div>
          </div>

          {/* Reconciliation Table */}
          <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-bold text-base">التسوية المالية والمطابقة (palpay_reconciliation)</h3>
                <p className="text-xs text-[#172C46]/65 dark:text-slate-400">
                  مطابقة المعاملات الداخلية في RUKN مقابل سجل PalPay الفعلي لاكتشاف أي تباين أو حالات معلّقة.
                </p>
              </div>
              <button
                type="button"
                disabled={busyRecon}
                onClick={handleReconcile}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#172C46] text-white text-xs font-bold"
              >
                <ClipboardCheck className="w-4 h-4 text-[#C6A66B]" />
                تشغيل المطابقة الآن
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-right text-xs">
                <thead>
                  <tr className="border-b border-[#172C46]/15 dark:border-white/10 text-[11px]">
                    <th className="py-2 px-2">TX ID</th>
                    <th className="py-2 px-2">مرجع PalPay</th>
                    <th className="py-2 px-2">الحالة الداخلية</th>
                    <th className="py-2 px-2">حالة المزود</th>
                    <th className="py-2 px-2">نتيجة المطابقة</th>
                    <th className="py-2 px-2">الملاحظة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#172C46]/10 dark:divide-white/10">
                  {reconciliations.map((rec) => (
                    <tr key={rec.reconId}>
                      <td className="py-2 px-2 font-mono-tabular">{rec.txId}</td>
                      <td className="py-2 px-2 font-mono-tabular font-bold">{rec.palpayReference}</td>
                      <td className="py-2 px-2">{rec.internalStatus}</td>
                      <td className="py-2 px-2">{rec.providerStatus}</td>
                      <td className="py-2 px-2 font-bold">{rec.matchStatus}</td>
                      <td className="py-2 px-2">{rec.discrepancyNote}</td>
                    </tr>
                  ))}
                  {reconciliations.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-[#172C46]/55 dark:text-slate-400">
                        لم يتم تشغيل المطابقة بعد.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: REDACTED API LOGS */}
      {activeTab === 'logs' && (
        <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="font-bold text-base">سجل استدعاءات PalPay API (palpay_api_logs)</h3>
              <p className="text-xs text-emerald-700 dark:text-emerald-300 font-semibold">
                محمي أمنياً: يتم تنقيح أي حقول حساسة (PIN / OTP / API Key / Token) تلقائياً قبل الحفظ.
              </p>
            </div>
          </div>
          <div className="space-y-2 max-h-[460px] overflow-y-auto">
            {apiLogs.map((log) => (
              <div
                key={log.logId}
                className="rounded-xl border border-[#172C46]/10 dark:border-white/10 bg-[#F8F7F3] dark:bg-[#0B1523] p-3 text-xs space-y-1.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-mono-tabular">
                    <span className="px-2 py-0.5 rounded bg-[#172C46] text-[#C6A66B] text-[10px] font-bold">
                      {log.httpMethod}
                    </span>
                    <span className="font-bold">{log.operationName}</span>
                    <span className="text-[#172C46]/65 dark:text-slate-400" dir="ltr">{log.endpointPath}</span>
                  </div>
                  <div className="flex items-center gap-2 font-mono-tabular text-[11px]">
                    <span className={log.outcome === 'SUCCESS' ? 'text-emerald-600 font-bold' : 'text-rose-600 font-bold'}>
                      HTTP {log.httpStatus} · {log.latencyMs}ms
                    </span>
                    <span className="px-2 py-0.5 rounded bg-white/60 dark:bg-white/10 text-[10px]">{log.source}</span>
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2 font-mono-tabular text-[10px]" dir="ltr">
                  <div className="bg-white dark:bg-[#122238] rounded-lg p-2 break-all">REQ: {log.requestSummary}</div>
                  <div className="bg-white dark:bg-[#122238] rounded-lg p-2 break-all">RES: {log.responseSummary}</div>
                </div>
              </div>
            ))}
            {apiLogs.length === 0 && (
              <div className="py-8 text-center text-xs text-[#172C46]/55 dark:text-slate-400">
                لا توجد استدعاءات مسجلة بعد.
              </div>
            )}
          </div>
        </div>
      )}

      {/* INDEPENDENT CONFIRMATION SCREEN MODAL (STEP 7) */}
      {pendingConfirmReq && (
        <div className="fixed inset-0 z-50 bg-[#07111E]/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl bg-[#172C46] text-white border border-[#C6A66B]/45 shadow-2xl p-6 space-y-5">
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-5 h-5 text-[#C6A66B]" />
                <h3 className="font-extrabold text-base">شاشة التأكيد المستقلة (الخطوة 7 من 10)</h3>
              </div>
              <span className="px-2.5 py-0.5 rounded-lg bg-[#C6A66B]/20 text-[#C6A66B] text-[10px] font-mono-tabular font-bold">
                {pendingConfirmReq.source}
              </span>
            </div>

            {environment === 'SANDBOX' && (
              <div className="rounded-xl bg-amber-400/15 border border-amber-400/35 p-3 text-xs text-amber-100 flex items-center gap-2">
                <Clock className="w-4 h-4 text-amber-300 shrink-0" />
                بيئة Sandbox التجريبية: لن يتم تحريك أي أموال حقيقية عند التأكيد.
              </div>
            )}

            <div className="rounded-xl bg-white/5 border border-white/10 p-4 space-y-2.5 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-300">مرجع الطلب (preTransfer)</span>
                <span className="font-mono-tabular font-bold text-[#C6A66B]">{pendingConfirmReq.operationRef}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-300">الحساب المرسل</span>
                <span className="font-mono-tabular">{pendingConfirmReq.senderAccountNumber}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-300">المستفيد الموثّق</span>
                <span className="font-bold">
                  {pendingConfirmReq.beneficiaryName} ({pendingConfirmReq.beneficiaryIdentifier})
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-300">مبلغ الحوالة</span>
                <span className="font-mono-tabular font-bold">
                  {formatMinorUnits(pendingConfirmReq.amountMinor, pendingConfirmReq.currency)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-300">رسوم PalPay</span>
                <span className="font-mono-tabular">
                  {formatMinorUnits(pendingConfirmReq.feeMinor, pendingConfirmReq.currency)}
                </span>
              </div>
              <div className="flex justify-between border-t border-white/15 pt-2 text-sm">
                <span className="font-extrabold">الإجمالي النهائي</span>
                <span className="font-mono-tabular font-extrabold text-[#C6A66B]">
                  {formatMinorUnits(pendingConfirmReq.totalAmountMinor, pendingConfirmReq.currency)}
                </span>
              </div>
              <div className="text-[10px] font-mono-tabular text-slate-400 pt-1" dir="ltr">
                Idempotency-Key: {pendingConfirmReq.idempotencyKey}
              </div>
            </div>

            <div className="flex gap-3">
              <button
                type="button"
                disabled={busyTransfer}
                onClick={handleCancelPreTransfer}
                className="flex-1 py-2.5 rounded-xl border border-white/20 text-xs font-bold hover:bg-white/10 inline-flex items-center justify-center gap-1.5"
              >
                <XCircle className="w-4 h-4" />
                إلغاء الطلب
              </button>
              <button
                type="button"
                disabled={busyTransfer}
                onClick={handleConfirmExecution}
                className="flex-1 py-2.5 rounded-xl bg-[#C6A66B] text-[#172C46] text-xs font-extrabold hover:bg-[#d5b97f] inline-flex items-center justify-center gap-1.5"
              >
                <CheckCircle2 className="w-4 h-4" />
                {busyTransfer ? 'جاري التأكيد...' : 'تأكيد وتنفيذ الحوالة الآن'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
