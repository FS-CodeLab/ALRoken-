import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Coins,
  FlaskConical,
  KeyRound,
  Layers,
  Lock,
  Plus,
  RefreshCw,
  Scale,
  Settings,
  ShieldCheck,
  ToggleLeft,
  Trash2,
  Wallet,
  Webhook,
} from 'lucide-react';
import { getAuthHeaders } from '../../lib/firebase';
import { parseApiJson } from '../../lib/httpClient';
import { LeaderSmsPaymentCard } from './LeaderSmsPaymentCard';
import {
  type AdminRole,
  type Currency,
  SUPPORTED_CURRENCIES,
  formatMinorUnits,
  getDecimals,
  toMinorUnits,
} from '../../lib/ledgerEngine';

interface ProviderServiceFlagsDto {
  beneficiaryVerification: boolean;
  transferQuote: boolean;
  outgoingTransfer: boolean;
  incomingTransfer: boolean;
  transactionStatus: boolean;
  cancellation: boolean;
  refundReversal: boolean;
  webhook: boolean;
  reconciliation: boolean;
}

interface ProviderCurrencyRuleDto {
  currency: Currency;
  enabled: boolean;
  minAmountMinor: number;
  maxAmountMinor: number;
  dailyLimitMinor: number;
  monthlyLimitMinor: number;
  fixedFeeMinor: number;
  percentageBps: number;
  exchangeRateSource: string;
  feePayer: 'CUSTOMER' | 'MERCHANT' | 'SHARED';
}

interface ProviderHubDto {
  providerId: string;
  code: string;
  nameAr: string;
  nameEn: string;
  logoUrl: string;
  descriptionAr: string;
  descriptionEn: string;
  providerType: 'wallet' | 'bank' | 'payment_gateway' | 'digital_asset_network';
  baseUrl: string;
  sandboxUrl: string;
  productionUrl: string;
  environment: 'sandbox' | 'production';
  enabled: boolean;
  maintenanceMode: boolean;
  authType: 'OAUTH2' | 'HMAC' | 'MTLS' | 'API_KEY';
  integrationStatus:
    | 'NOT_CONFIGURED'
    | 'SANDBOX'
    | 'TESTING'
    | 'ACTIVE'
    | 'SUSPENDED'
    | 'MAINTENANCE'
    | 'FAILED_CONFIGURATION';
  serviceAvailability: 'AVAILABLE' | 'DEGRADED' | 'MAINTENANCE' | 'OFFLINE';
  sandboxTestsPassed: boolean;
  sandboxMockAvailable: boolean;
  hasCredentials: boolean;
  credentialRefs: {
    clientIdRef?: string;
    clientSecretRef?: string;
    apiKeyRef?: string;
    accessTokenRef?: string;
    signingSecretRef?: string;
    certificateRef?: string;
    tokenExpiresAtIso?: string;
  };
  credentialsMask: Array<{
    key: string;
    configured: boolean;
    maskedPreview: string;
    updatedAtIso?: string;
  }>;
  services: ProviderServiceFlagsDto;
  supportedCurrencies: Currency[];
  currencyRules: Record<string, ProviderCurrencyRuleDto>;
}

interface HubTransactionDto {
  id: string;
  internalReference: string;
  providerReference: string;
  providerCode: string;
  beneficiaryIdentifier: string;
  beneficiaryDisplayName: string;
  amountMinor: number;
  feeMinor: number;
  totalDebitMinor: number;
  currency: Currency;
  status: string;
  isSandboxSimulation: boolean;
  createdAtIso: string;
}

interface HubWebhookDto {
  eventId: string;
  providerCode: string;
  providerEventId: string;
  internalReference?: string;
  signatureValid: boolean;
  payloadHash: string;
  processingStatus: string;
  rejectionReason?: string;
  receivedAtIso: string;
}

interface HubReconciliationDto {
  reconcileId: string;
  providerCode: string;
  runDate: string;
  checkedCount: number;
  matchedCount: number;
  mismatchCount: number;
  executedBy: string;
  createdAtIso: string;
}

interface HubAuditDto {
  auditId: string;
  providerCode: string;
  actorUid: string;
  actorRole: string;
  action: string;
  createdAtIso: string;
}

const SERVICE_LABELS: Array<{ key: keyof ProviderServiceFlagsDto; ar: string; en: string }> = [
  { key: 'beneficiaryVerification', ar: 'التحقق من المستفيد', en: 'Beneficiary Verification' },
  { key: 'transferQuote', ar: 'عرض السعر والرسوم', en: 'Transfer Quote' },
  { key: 'outgoingTransfer', ar: 'التحويل الصادر', en: 'Outgoing Transfer' },
  { key: 'incomingTransfer', ar: 'التحويل الوارد', en: 'Incoming Transfer' },
  { key: 'transactionStatus', ar: 'الاستعلام عن الحالة', en: 'Transaction Status' },
  { key: 'cancellation', ar: 'الإلغاء قبل التسوية', en: 'Cancellation' },
  { key: 'refundReversal', ar: 'الاسترجاع والعكس', en: 'Refund / Reversal' },
  { key: 'webhook', ar: 'استقبال Webhooks', en: 'Webhook' },
  { key: 'reconciliation', ar: 'المطابقة والتسوية', en: 'Reconciliation' },
];

const STATUS_BADGE_MAP: Record<string, string> = {
  NOT_CONFIGURED: 'bg-slate-500/15 text-slate-700 dark:text-slate-300',
  SANDBOX: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
  TESTING: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300',
  ACTIVE: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  SUSPENDED: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  MAINTENANCE: 'bg-orange-500/15 text-orange-700 dark:text-orange-300',
  FAILED_CONFIGURATION: 'bg-red-500/15 text-red-700 dark:text-red-300',
};

const MUTATION_ROLES = new Set<AdminRole>([
  'SUPER_ADMIN',
  'INTEGRATIONS_OFFICER',
  'FINANCE_MANAGER',
  'OPERATIONS_MANAGER',
]);

interface ExternalWalletProvidersPanelProps {
  adminRole: AdminRole;
  initialSelectedCode?: string;
  onNotice: (n: { ok: boolean; msg: string }) => void;
}

export const ExternalWalletProvidersPanel: React.FC<ExternalWalletProvidersPanelProps> = ({
  adminRole,
  initialSelectedCode,
  onNotice,
}) => {
  const canMutate = MUTATION_ROLES.has(adminRole);

  const [providers, setProviders] = useState<ProviderHubDto[]>([]);
  const [transactions, setTransactions] = useState<HubTransactionDto[]>([]);
  const [webhooks, setWebhooks] = useState<HubWebhookDto[]>([]);
  const [reconciliations, setReconciliations] = useState<HubReconciliationDto[]>([]);
  const [auditLogs, setAuditLogs] = useState<HubAuditDto[]>([]);
  const [selectedCode, setSelectedCode] = useState<string>(initialSelectedCode || '');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [subTab, setSubTab] = useState<'config' | 'auth' | 'services' | 'fees' | 'ops'>('config');

  useEffect(() => {
    if (initialSelectedCode) {
      setSelectedCode(initialSelectedCode);
      setSubTab('config');
    }
  }, [initialSelectedCode]);

  // Add new provider drawer
  const [showNewForm, setShowNewForm] = useState(false);
  const [newCode, setNewCode] = useState('');
  const [newNameAr, setNewNameAr] = useState('');
  const [newNameEn, setNewNameEn] = useState('');
  const [newType, setNewType] = useState<'wallet' | 'bank' | 'payment_gateway' | 'digital_asset_network'>('wallet');
  const [newCurrencies, setNewCurrencies] = useState<Currency[]>(['ILS', 'USD']);

  // Provider Config Draft
  const [cfgNameAr, setCfgNameAr] = useState('');
  const [cfgNameEn, setCfgNameEn] = useState('');
  const [cfgDescAr, setCfgDescAr] = useState('');
  const [cfgBaseUrl, setCfgBaseUrl] = useState('');
  const [cfgSandboxUrl, setCfgSandboxUrl] = useState('');
  const [cfgProdUrl, setCfgProdUrl] = useState('');
  const [cfgEnv, setCfgEnv] = useState<'sandbox' | 'production'>('sandbox');
  const [cfgAvailability, setCfgAvailability] = useState<'AVAILABLE' | 'DEGRADED' | 'MAINTENANCE' | 'OFFLINE'>('OFFLINE');
  const [cfgStatus, setCfgStatus] = useState<ProviderHubDto['integrationStatus']>('NOT_CONFIGURED');
  const [cfgEnabled, setCfgEnabled] = useState(false);
  const [cfgMaintenance, setCfgMaintenance] = useState(false);
  const [authorizedCompliance, setAuthorizedCompliance] = useState(false);

  // Auth & Secret Vault Draft
  const [authType, setAuthType] = useState<ProviderHubDto['authType']>('HMAC');
  const [clientIdRef, setClientIdRef] = useState('');
  const [clientSecretRef, setClientSecretRef] = useState('');
  const [apiKeyRef, setApiKeyRef] = useState('');
  const [accessTokenRef, setAccessTokenRef] = useState('');
  const [signingSecretRef, setSigningSecretRef] = useState('');
  const [certificateRef, setCertificateRef] = useState('');
  const [tokenExpiry, setTokenExpiry] = useState('');
  const [secretInputs, setSecretInputs] = useState<Record<string, string>>({});

  // Fees & Limits Draft
  const [feeCurrency, setFeeCurrency] = useState<Currency>('ILS');
  const [minAmount, setMinAmount] = useState('5');
  const [maxAmount, setMaxAmount] = useState('5000');
  const [dailyLimit, setDailyLimit] = useState('15000');
  const [monthlyLimit, setMonthlyLimit] = useState('50000');
  const [fixedFee, setFixedFee] = useState('1');
  const [pctFee, setPctFee] = useState('0.50');
  const [rateSource, setRateSource] = useState('RUKN_TREASURY_FX');
  const [feePayer, setFeePayer] = useState<'CUSTOMER' | 'MERCHANT' | 'SHARED'>('CUSTOMER');

  // Sandbox Test Output
  const [sandboxReport, setSandboxReport] = useState<string>('');

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/admin/external-providers', { headers });
      const json = await parseApiJson(res, 'تعذر تحميل بيانات مزودات المحافظ الخارجية');
      if (res.ok && Array.isArray(json?.providers)) {
        setProviders(json.providers);
        setTransactions(Array.isArray(json.transactions) ? json.transactions : []);
        setWebhooks(Array.isArray(json.webhooks) ? json.webhooks : []);
        setReconciliations(Array.isArray(json.reconciliations) ? json.reconciliations : []);
        setAuditLogs(Array.isArray(json.auditLogs) ? json.auditLogs : []);
      }
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'تعذر تحميل مزودات المحافظ الخارجية' });
    } finally {
      setLoading(false);
    }
  }, [onNotice]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const selectedProvider = useMemo(
    () => providers.find((p) => p.code === selectedCode) || providers[0] || null,
    [providers, selectedCode]
  );

  // Sync edit drafts when selectedProvider changes
  useEffect(() => {
    if (!selectedProvider) return;
    setCfgNameAr(selectedProvider.nameAr);
    setCfgNameEn(selectedProvider.nameEn);
    setCfgDescAr(selectedProvider.descriptionAr);
    setCfgBaseUrl(selectedProvider.baseUrl);
    setCfgSandboxUrl(selectedProvider.sandboxUrl);
    setCfgProdUrl(selectedProvider.productionUrl);
    setCfgEnv(selectedProvider.environment);
    setCfgAvailability(selectedProvider.serviceAvailability);
    setCfgStatus(selectedProvider.integrationStatus);
    setCfgEnabled(selectedProvider.enabled);
    setCfgMaintenance(selectedProvider.maintenanceMode);

    setAuthType(selectedProvider.authType);
    setClientIdRef(selectedProvider.credentialRefs.clientIdRef || '');
    setClientSecretRef(selectedProvider.credentialRefs.clientSecretRef || '');
    setApiKeyRef(selectedProvider.credentialRefs.apiKeyRef || '');
    setAccessTokenRef(selectedProvider.credentialRefs.accessTokenRef || '');
    setSigningSecretRef(selectedProvider.credentialRefs.signingSecretRef || '');
    setCertificateRef(selectedProvider.credentialRefs.certificateRef || '');
    setTokenExpiry(selectedProvider.credentialRefs.tokenExpiresAtIso || '');

    const firstCur = selectedProvider.supportedCurrencies[0] || 'ILS';
    setFeeCurrency(firstCur);
  }, [selectedProvider]);

  useEffect(() => {
    if (!selectedProvider) return;
    const rule = selectedProvider.currencyRules[feeCurrency];
    if (!rule) return;
    const scale = feeCurrency === 'JOD' ? 1000 : 100;
    const dec = getDecimals(feeCurrency);
    setMinAmount((rule.minAmountMinor / scale).toFixed(dec));
    setMaxAmount((rule.maxAmountMinor / scale).toFixed(dec));
    setDailyLimit((rule.dailyLimitMinor / scale).toFixed(dec));
    setMonthlyLimit((rule.monthlyLimitMinor / scale).toFixed(dec));
    setFixedFee((rule.fixedFeeMinor / scale).toFixed(dec));
    setPctFee((rule.percentageBps / 100).toFixed(2));
    setRateSource(rule.exchangeRateSource || 'RUKN_TREASURY_FX');
    setFeePayer(rule.feePayer || 'CUSTOMER');
  }, [selectedProvider, feeCurrency]);

  const handleCreateProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canMutate) return;
    setBusy(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/admin/external-providers', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          code: newCode.trim().toUpperCase(),
          nameAr: newNameAr.trim(),
          nameEn: newNameEn.trim(),
          providerType: newType,
          supportedCurrencies: newCurrencies,
        }),
      });
      const json = await parseApiJson(res, 'تعذر إنشاء المزود');
      if (!res.ok) throw new Error(json?.error || 'فشل إنشاء المزود');
      setShowNewForm(false);
      setNewCode('');
      setNewNameAr('');
      setNewNameEn('');
      setSelectedCode(json.provider.code);
      onNotice({ ok: true, msg: `تمت إضافة المزود ${json.provider.nameAr} في حالة NOT_CONFIGURED` });
      await loadData();
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'فشل إضافة المزود' });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveGeneralConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProvider || !canMutate) return;
    setBusy(true);
    try {
      const headers = await getAuthHeaders();
      const res1 = await fetch('/api/admin/external-providers', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          code: selectedProvider.code,
          nameAr: cfgNameAr,
          nameEn: cfgNameEn,
          descriptionAr: cfgDescAr,
          baseUrl: cfgBaseUrl,
          sandboxUrl: cfgSandboxUrl,
          productionUrl: cfgProdUrl,
          environment: cfgEnv,
          serviceAvailability: cfgAvailability,
          maintenanceMode: cfgMaintenance,
        }),
      });
      const j1 = await parseApiJson(res1, 'تعذر حفظ بيانات المزود');
      if (!res1.ok) throw new Error(j1?.error || 'فشل الحفظ');

      const res2 = await fetch(
        `/api/admin/external-providers/${encodeURIComponent(selectedProvider.code)}/status`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            environment: cfgEnv,
            integrationStatus: cfgStatus,
            enabled: cfgEnabled,
            maintenanceMode: cfgMaintenance,
            serviceAvailability: cfgAvailability,
            authorizedByCompliance: authorizedCompliance,
          }),
        }
      );
      const j2 = await parseApiJson(res2, 'تعذر تحديث حالة التكامل');
      if (!res2.ok) throw new Error(j2?.error || 'رفض التفعيل بسبب شروط الأمان والاعتماد');

      onNotice({ ok: true, msg: `تم حفظ إعدادات ${selectedProvider.nameAr} وتحديث حالة التكامل` });
      await loadData();
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'تعذر حفظ الإعدادات' });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProvider || !canMutate) return;
    setBusy(true);
    try {
      const headers = await getAuthHeaders();
      const cleanSecrets: Record<string, string> = {};
      for (const [k, v] of Object.entries(secretInputs)) {
        if (v.trim()) cleanSecrets[k] = v.trim();
      }
      const res = await fetch(
        `/api/admin/external-providers/${encodeURIComponent(selectedProvider.code)}/credentials`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            authType,
            credentialRefs: {
              clientIdRef,
              clientSecretRef,
              apiKeyRef,
              accessTokenRef,
              signingSecretRef,
              certificateRef,
              tokenExpiresAtIso: tokenExpiry,
            },
            secrets: cleanSecrets,
          }),
        }
      );
      const json = await parseApiJson(res, 'تعذر حفظ بيانات المصادقة');
      if (!res.ok) throw new Error(json?.error || 'فشل الحفظ');
      setSecretInputs({});
      onNotice({
        ok: true,
        msg: `تم تحديث مراجع الأسرار وحفظ ${json.storedKeys?.length || 0} قيم مشفرة في الخزينة`,
      });
      await loadData();
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'تعذر الحفظ' });
    } finally {
      setBusy(false);
    }
  };

  const handleToggleService = async (key: keyof ProviderServiceFlagsDto, nextVal: boolean) => {
    if (!selectedProvider || !canMutate) return;
    setBusy(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(
        `/api/admin/external-providers/${encodeURIComponent(selectedProvider.code)}/services`,
        {
          method: 'PUT',
          headers,
          body: JSON.stringify({ services: { [key]: nextVal } }),
        }
      );
      const json = await parseApiJson(res, 'تعذر تحديث حالة الخدمة');
      if (!res.ok) throw new Error(json?.error || 'فشل التحديث');
      onNotice({ ok: true, msg: `تم ${nextVal ? 'تفعيل' : 'تعطيل'} خدمة ${key} للمزود ${selectedProvider.code}` });
      await loadData();
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'فشل التحديث' });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveFeesAndLimits = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProvider || !canMutate) return;
    setBusy(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(
        `/api/admin/external-providers/${encodeURIComponent(selectedProvider.code)}/fees-limits`,
        {
          method: 'PUT',
          headers,
          body: JSON.stringify({
            currency: feeCurrency,
            rule: {
              enabled: true,
              minAmountMinor: toMinorUnits(minAmount, feeCurrency),
              maxAmountMinor: toMinorUnits(maxAmount, feeCurrency),
              dailyLimitMinor: toMinorUnits(dailyLimit, feeCurrency),
              monthlyLimitMinor: toMinorUnits(monthlyLimit, feeCurrency),
              fixedFeeMinor: toMinorUnits(fixedFee, feeCurrency),
              percentageBps: Math.round(Number(pctFee || 0) * 100),
              exchangeRateSource: rateSource,
              feePayer,
            },
          }),
        }
      );
      const json = await parseApiJson(res, 'تعذر حفظ الرسوم والحدود');
      if (!res.ok) throw new Error(json?.error || 'فشل الحفظ');
      onNotice({ ok: true, msg: `تم تحديث الرسوم والحدود الخادمية للعملة ${feeCurrency}` });
      await loadData();
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'خطأ في القيم المدخلة' });
    } finally {
      setBusy(false);
    }
  };

  const handleRunSandboxTest = async () => {
    if (!selectedProvider || !canMutate) return;
    setBusy(true);
    setSandboxReport('');
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(
        `/api/admin/external-providers/${encodeURIComponent(selectedProvider.code)}/sandbox-test`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ recipientValue: '0599123456', amount: '50.00', currency: 'ILS' }),
        }
      );
      const json = await parseApiJson(res, 'تعذر تشغيل اختبار Sandbox');
      if (!res.ok) throw new Error(json?.error || 'فشل الاختبار');
      setSandboxReport(
        `[Sandbox Simulation Only] Ref=${json.transaction?.internalReference} · Initial=${json.initialTransfer?.status} · Polled=${json.polledStatus?.status} · Beneficiary=${json.verified?.displayName}`
      );
      onNotice({ ok: true, msg: json.warningAr || 'اجتاز المزود اختبار Sandbox الداخلي بنجاح' });
      await loadData();
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'فشل اختبار Sandbox' });
    } finally {
      setBusy(false);
    }
  };

  const handleRunReconcile = async () => {
    if (!selectedProvider || !canMutate) return;
    setBusy(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(
        `/api/admin/external-providers/${encodeURIComponent(selectedProvider.code)}/reconcile`,
        { method: 'POST', headers }
      );
      const json = await parseApiJson(res, 'تعذر تنفيذ المطابقة');
      if (!res.ok) throw new Error(json?.error || 'فشل المطابقة');
      onNotice({
        ok: true,
        msg: `تمت المطابقة (${json.report.checkedCount} حركة · مطابق: ${json.report.matchedCount} · تعارض: ${json.report.mismatchCount})`,
      });
      await loadData();
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'فشل المطابقة' });
    } finally {
      setBusy(false);
    }
  };

  const handleRefundTx = async (internalReference: string) => {
    if (!canMutate) return;
    setBusy(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(
        `/api/admin/external-providers/transfers/${encodeURIComponent(internalReference)}/refund`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ reason: 'Admin reversal / refund request' }),
        }
      );
      const json = await parseApiJson(res, 'تعذر تنفيذ الاسترجاع');
      if (!res.ok) throw new Error(json?.error || 'فشل الاسترجاع');
      onNotice({ ok: true, msg: `تم عكس الحركة ${internalReference} إلى reversed` });
      await loadData();
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'فشل الاسترجاع' });
    } finally {
      setBusy(false);
    }
  };

  const handleHealthCheck = async () => {
    if (!selectedProvider || !canMutate) return;
    setBusy(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(
        `/api/admin/external-providers/${encodeURIComponent(selectedProvider.code)}/health-check`,
        { method: 'POST', headers }
      );
      const json = await parseApiJson(res, 'تعذر فحص الاتصال المباشر بالمزود');
      const detail = json?.health?.detail || json?.error || 'اكتمل فحص الاتصال';
      onNotice({ ok: Boolean(json?.ok), msg: detail });
      await loadData();
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'فشل فحص الاتصال' });
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteProvider = async (code: string, nameAr: string) => {
    if (!canMutate) return;
    setBusy(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(
        `/api/admin/external-providers/${encodeURIComponent(code)}`,
        { method: 'DELETE', headers }
      );
      const json = await parseApiJson(res, 'تعذر حذف المزود');
      if (!res.ok) throw new Error(json?.error || 'فشل حذف المزود');
      if (selectedCode === code) setSelectedCode('');
      onNotice({ ok: true, msg: `تم حذف ربط المزود ${nameAr} (${code}) بنجاح` });
      await loadData();
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'فشل حذف المزود' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6 animate-rukn-enter">
      {/* Header Bar */}
      <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-[11px] font-mono-tabular font-bold text-[#C6A66B]">
              Admin → Integrations → External Wallet Providers
            </div>
            <h2 className="text-lg font-extrabold text-[#172C46] dark:text-white flex items-center gap-2 mt-0.5">
              <Wallet className="w-5 h-5 text-[#C6A66B]" />
              الربط مع مزودات أخرى (External Wallet Providers Hub)
            </h2>
            <p className="text-xs text-[#172C46]/65 dark:text-slate-400 mt-1">
              تم تنظيف جميع تطبيقات وملفات الربط القديمة الخاصة بالمحافظ الأخرى. يمكنك الآن ربط أي مزود جديد أولاً بأول عبر زر «الربط مع مزودات أخرى» وإدارة أسراره وخدماته ورسومه من هنا.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {canMutate && (
              <button
                type="button"
                onClick={() => setShowNewForm((v) => !v)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#C6A66B] text-[#172C46] text-xs font-extrabold cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                الربط مع مزودات أخرى
              </button>
            )}
            <button
              type="button"
              onClick={() => void loadData()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 text-xs font-bold"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-[#C6A66B] ${loading ? 'animate-spin' : ''}`} />
              تحديث
            </button>
          </div>
        </div>

        {!canMutate && (
          <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/25 text-xs text-amber-800 dark:text-amber-200 flex items-center gap-2">
            <Lock className="w-4 h-4 shrink-0" />
            وضع العرض فقط: دورك ({adminRole}) لا يملك صلاحية تعديل إعدادات المزودات أو الأسرار أو الرسوم والحدود.
          </div>
        )}

        {showNewForm && canMutate && (
          <form
            onSubmit={handleCreateProvider}
            className="p-4 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#C6A66B]/40 grid grid-cols-1 md:grid-cols-5 gap-3 text-xs items-end"
          >
            <input
              value={newCode}
              onChange={(e) => setNewCode(e.target.value)}
              placeholder="Provider Code (e.g. ORANGE_MONEY) *"
              className="px-3 py-2 rounded-lg border border-[#172C46]/15 dark:border-white/15 bg-white dark:bg-[#122238] font-mono-tabular"
              dir="ltr"
              required
            />
            <input
              value={newNameAr}
              onChange={(e) => setNewNameAr(e.target.value)}
              placeholder="الاسم بالعربية *"
              className="px-3 py-2 rounded-lg border border-[#172C46]/15 dark:border-white/15 bg-white dark:bg-[#122238]"
              required
            />
            <input
              value={newNameEn}
              onChange={(e) => setNewNameEn(e.target.value)}
              placeholder="Provider Name (EN) *"
              className="px-3 py-2 rounded-lg border border-[#172C46]/15 dark:border-white/15 bg-white dark:bg-[#122238]"
              dir="ltr"
              required
            />
            <select
              value={newType}
              onChange={(e) => setNewType(e.target.value as typeof newType)}
              className="px-3 py-2 rounded-lg border border-[#172C46]/15 dark:border-white/15 bg-white dark:bg-[#122238]"
            >
              <option value="wallet">محفظة (wallet)</option>
              <option value="bank">بنك (bank)</option>
              <option value="payment_gateway">بوابة دفع (payment_gateway)</option>
              <option value="digital_asset_network">شبكة أصول رقمية</option>
            </select>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() =>
                  setNewCurrencies((prev) =>
                    prev.includes('EGP') ? ['ILS', 'USD'] : ['ILS', 'USD', 'EGP']
                  )
                }
                className="px-2.5 py-2 rounded-lg border border-[#172C46]/15 dark:border-white/15 bg-white dark:bg-[#122238] font-mono-tabular text-[11px]"
              >
                {newCurrencies.join(',')}
              </button>
              <button
                type="submit"
                disabled={busy}
                className="flex-1 py-2 px-4 rounded-lg bg-[#172C46] text-white font-bold"
              >
                إضافة
              </button>
            </div>
          </form>
        )}

        {/* Empty state when no external wallet providers are linked */}
        {!loading && providers.length === 0 && !showNewForm && (
          <div className="p-8 rounded-2xl border border-dashed border-[#C6A66B]/60 bg-[#F8F7F3] dark:bg-[#0B1523] text-center space-y-3">
            <Wallet className="w-10 h-10 text-[#C6A66B] mx-auto" />
            <h3 className="text-sm font-bold text-[#172C46] dark:text-white">
              لا توجد محافظ أو مزودات خارجية مربوطة حالياً
            </h3>
            <p className="text-xs text-[#172C46]/70 dark:text-slate-400 max-w-md mx-auto">
              المنصة جاهزة للبدء بشكل نظيف. اضغط الزر أدناه لربط أي محفظة أو مزود دفع خارجي جديد خطوة بخطوة.
            </p>
            {canMutate && (
              <button
                type="button"
                onClick={() => setShowNewForm(true)}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#172C46] text-white text-xs font-extrabold hover:opacity-95 cursor-pointer"
              >
                <Plus className="w-4 h-4 text-[#C6A66B]" />
                الربط مع مزودات أخرى
              </button>
            )}
          </div>
        )}

        {/* Provider Selector Cards */}
        {providers.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {providers.map((p) => {
              const isSel = selectedProvider?.code === p.code;
              return (
                <button
                  key={p.code}
                  type="button"
                  onClick={() => setSelectedCode(p.code)}
                  className={`p-3.5 rounded-xl border text-right transition-colors ${
                    isSel
                      ? 'border-[#C6A66B] bg-[#C6A66B]/10 dark:bg-[#C6A66B]/15'
                      : 'border-[#172C46]/10 dark:border-white/10 bg-[#F8F7F3] dark:bg-[#0B1523] hover:border-[#C6A66B]/50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono-tabular text-xs font-bold text-[#C6A66B]">{p.code}</span>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold font-mono-tabular ${
                        STATUS_BADGE_MAP[p.integrationStatus] || ''
                      }`}
                    >
                      {p.integrationStatus}
                    </span>
                  </div>
                  <div className="text-sm font-bold text-[#172C46] dark:text-white mt-1 truncate">
                    {p.nameAr}
                  </div>
                  <div className="text-[11px] text-[#172C46]/65 dark:text-slate-400 mt-1 flex items-center justify-between">
                    <span>{p.environment.toUpperCase()}</span>
                    <span>{p.enabled ? 'ظاهر للعميل' : 'مخفي عن العميل'}</span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Selected Provider Workbench */}
      {selectedProvider && (
        <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-sm font-extrabold text-[#172C46] dark:text-white">
                {selectedProvider.nameAr} ({selectedProvider.code})
              </div>
              <div className="text-[11px] text-[#172C46]/65 dark:text-slate-400">
                الحالة: {selectedProvider.integrationStatus} · البيئة: {selectedProvider.environment}
              </div>
            </div>
            {canMutate && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleDeleteProvider(selectedProvider.code, selectedProvider.nameAr)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-red-300 dark:border-red-700 text-red-700 dark:text-red-300 text-xs font-bold hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                حذف هذا المزود
              </button>
            )}
          </div>

          {/* Sub-tabs */}
          <div className="flex flex-wrap gap-2 border-b border-[#172C46]/10 dark:border-white/10 pb-3">
            {[
              { id: 'config', label: 'إعداد المزود والحالة', icon: Settings },
              { id: 'auth', label: 'المصادقة والأسرار', icon: KeyRound },
              { id: 'services', label: 'إعداد الخدمات (9)', icon: ToggleLeft },
              { id: 'fees', label: 'الرسوم والحدود', icon: Coins },
              { id: 'ops', label: 'Sandbox والعمليات والمطابقة', icon: Scale },
            ].map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSubTab(t.id as typeof subTab)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold ${
                    subTab === t.id
                      ? 'bg-[#172C46] text-white'
                      : 'bg-[#F8F7F3] dark:bg-[#0B1523] text-[#172C46]/75 dark:text-slate-300'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 text-[#C6A66B]" />
                  {t.label}
                </button>
              );
            })}
          </div>

          {subTab === 'config' && (
            <form onSubmit={handleSaveGeneralConfig} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold mb-1">الاسم بالعربية</label>
                  <input
                    value={cfgNameAr}
                    onChange={(e) => setCfgNameAr(e.target.value)}
                    disabled={!canMutate}
                    className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523]"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Provider Name (EN)</label>
                  <input
                    value={cfgNameEn}
                    onChange={(e) => setCfgNameEn(e.target.value)}
                    disabled={!canMutate}
                    className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523]"
                    dir="ltr"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">حالة التكامل (Integration Status)</label>
                  <select
                    value={cfgStatus}
                    onChange={(e) => setCfgStatus(e.target.value as ProviderHubDto['integrationStatus'])}
                    disabled={!canMutate}
                    className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular font-bold"
                  >
                    <option value="NOT_CONFIGURED">NOT_CONFIGURED</option>
                    <option value="SANDBOX">SANDBOX</option>
                    <option value="TESTING">TESTING</option>
                    <option value="ACTIVE">ACTIVE</option>
                    <option value="SUSPENDED">SUSPENDED</option>
                    <option value="MAINTENANCE">MAINTENANCE</option>
                    <option value="FAILED_CONFIGURATION">FAILED_CONFIGURATION</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Base URL (HTTPS)</label>
                  <input
                    value={cfgBaseUrl}
                    onChange={(e) => setCfgBaseUrl(e.target.value)}
                    disabled={!canMutate}
                    placeholder="https://api.provider.com"
                    className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular"
                    dir="ltr"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Sandbox URL (HTTPS)</label>
                  <input
                    value={cfgSandboxUrl}
                    onChange={(e) => setCfgSandboxUrl(e.target.value)}
                    disabled={!canMutate}
                    placeholder="https://sandbox.provider.com"
                    className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular"
                    dir="ltr"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Production URL (HTTPS)</label>
                  <input
                    value={cfgProdUrl}
                    onChange={(e) => setCfgProdUrl(e.target.value)}
                    disabled={!canMutate}
                    placeholder="https://prod.provider.com"
                    className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular"
                    dir="ltr"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold mb-1">البيئة (Environment)</label>
                  <select
                    value={cfgEnv}
                    onChange={(e) => setCfgEnv(e.target.value as 'sandbox' | 'production')}
                    disabled={!canMutate}
                    className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523]"
                  >
                    <option value="sandbox">Sandbox (اختبار معزول)</option>
                    <option value="production">Production (إنتاج حي)</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">توفر الخدمة (Service Availability)</label>
                  <select
                    value={cfgAvailability}
                    onChange={(e) => setCfgAvailability(e.target.value as ProviderHubDto['serviceAvailability'])}
                    disabled={!canMutate}
                    className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523]"
                  >
                    <option value="AVAILABLE">AVAILABLE</option>
                    <option value="DEGRADED">DEGRADED</option>
                    <option value="MAINTENANCE">MAINTENANCE</option>
                    <option value="OFFLINE">OFFLINE</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">الوصف</label>
                  <input
                    value={cfgDescAr}
                    onChange={(e) => setCfgDescAr(e.target.value)}
                    disabled={!canMutate}
                    className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523]"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-6 p-3.5 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523]">
                <label className="inline-flex items-center gap-2 font-semibold">
                  <input
                    type="checkbox"
                    checked={cfgEnabled}
                    disabled={!canMutate}
                    onChange={(e) => setCfgEnabled(e.target.checked)}
                  />
                  تفعيل المزود وظهوره في صفحة العميل (عند الحالة ACTIVE فقط)
                </label>
                <label className="inline-flex items-center gap-2 font-semibold">
                  <input
                    type="checkbox"
                    checked={cfgMaintenance}
                    disabled={!canMutate}
                    onChange={(e) => setCfgMaintenance(e.target.checked)}
                  />
                  وضع الصيانة (Maintenance Mode)
                </label>
                <label className="inline-flex items-center gap-2 font-semibold text-emerald-700 dark:text-emerald-300">
                  <input
                    type="checkbox"
                    checked={authorizedCompliance}
                    disabled={!canMutate}
                    onChange={(e) => setAuthorizedCompliance(e.target.checked)}
                  />
                  تأكيد موافقة الجهة المخولة واجتياز Sandbox ({selectedProvider.sandboxTestsPassed ? 'مجتاز' : 'لم يجتز'})
                </label>
              </div>

              {canMutate && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="submit"
                    disabled={busy}
                    className="px-6 py-2.5 rounded-xl bg-[#172C46] text-white font-bold hover:bg-[#1f3b5c] disabled:opacity-45"
                  >
                    {busy ? 'جاري الحفظ...' : 'حفظ إعدادات المزود وحالة التكامل'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleHealthCheck()}
                    disabled={busy}
                    className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl border border-[#C6A66B] text-[#172C46] dark:text-[#C6A66B] font-bold hover:bg-[#C6A66B]/10 disabled:opacity-45"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
                    فحص الاتصال المباشر
                  </button>
                </div>
              )}
            </form>
          )}

          {subTab === 'auth' && (
            <form onSubmit={handleSaveCredentials} className="space-y-4 text-xs">
              <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                الأسرار تُحفظ مشفرة في خزينة الخادم AES-256-GCM فقط؛ قاعدة البيانات وتطبيق الهاتف لا يتلقيان إلا مراجع الأسرار والأقنعة (Masked Previews).
              </div>
              {selectedProvider.code === 'MERSAL' && (
                <div className="p-3 rounded-xl bg-sky-500/10 border border-sky-500/30 text-sky-900 dark:text-sky-200 leading-relaxed">
                  <strong>بيانات ربط محفظة مِرسال (Supabase):</strong> أدخل مفتاح Publishable في حقل <span className="font-mono">API_KEY</span>، ويمكنك اختيارياً إدخال رمز جلسة JWT في <span className="font-mono">ACCESS_TOKEN</span> (أو ترك المستخدمين يسجلون دخول جلسة مِرسال من صفحة التحويل مباشرةً). لا تضع أبداً <span className="font-mono">service_role</span> أو كلمة مرور PostgreSQL هنا.
                </div>
              )}
              {selectedProvider.code === 'LEADERSMS' && (
                <div className="p-3 rounded-xl bg-sky-500/10 border border-sky-500/30 text-sky-900 dark:text-sky-200 leading-relaxed">
                  <strong>بيانات ربط بوابة LeaderSMS (api.leadersms.ps):</strong> أدخل <span className="font-mono">apiUsername</span> في <span className="font-mono">CLIENT_ID</span>، و<span className="font-mono">apiPassword</span> في <span className="font-mono">CLIENT_SECRET</span>، و<span className="font-mono">apiPrivateKey</span> في <span className="font-mono">HMAC_SECRET</span> (لتوقيع كل طلب)، واختيارياً سر الويب هوك في <span className="font-mono">WEBHOOK_SECRET</span>. اختر <span className="font-mono">HMAC</span> لوضع BASIC أو <span className="font-mono">OAUTH2</span> لوضع Bearer.
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Authentication Type</label>
                  <select
                    value={authType}
                    onChange={(e) => setAuthType(e.target.value as ProviderHubDto['authType'])}
                    disabled={!canMutate}
                    className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular"
                  >
                    <option value="HMAC">HMAC-SHA256</option>
                    <option value="OAUTH2">OAuth2 Client Credentials</option>
                    <option value="MTLS">Mutual TLS (mTLS)</option>
                    <option value="API_KEY">API Key Header</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Client ID Reference</label>
                  <input
                    value={clientIdRef}
                    onChange={(e) => setClientIdRef(e.target.value)}
                    disabled={!canMutate}
                    className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular"
                    dir="ltr"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Token Expiry (ISO)</label>
                  <input
                    value={tokenExpiry}
                    onChange={(e) => setTokenExpiry(e.target.value)}
                    disabled={!canMutate}
                    placeholder="2027-01-01T00:00:00Z"
                    className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular"
                    dir="ltr"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Client Secret Reference</label>
                  <input
                    value={clientSecretRef}
                    onChange={(e) => setClientSecretRef(e.target.value)}
                    disabled={!canMutate}
                    className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular"
                    dir="ltr"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">API Key Reference</label>
                  <input
                    value={apiKeyRef}
                    onChange={(e) => setApiKeyRef(e.target.value)}
                    disabled={!canMutate}
                    className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular"
                    dir="ltr"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Signing Secret Reference</label>
                  <input
                    value={signingSecretRef}
                    onChange={(e) => setSigningSecretRef(e.target.value)}
                    disabled={!canMutate}
                    className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular"
                    dir="ltr"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Access Token Reference</label>
                  <input
                    value={accessTokenRef}
                    onChange={(e) => setAccessTokenRef(e.target.value)}
                    disabled={!canMutate}
                    className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular"
                    dir="ltr"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Certificate Reference</label>
                  <input
                    value={certificateRef}
                    onChange={(e) => setCertificateRef(e.target.value)}
                    disabled={!canMutate}
                    className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular"
                    dir="ltr"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 pt-2 border-t border-[#172C46]/10 dark:border-white/10">
                {selectedProvider.credentialsMask.map((m) => (
                  <div key={m.key} className="space-y-1">
                    <div className="flex justify-between font-mono-tabular text-[11px]">
                      <span className="font-bold">{m.key}</span>
                      <span className={m.configured ? 'text-emerald-600 font-bold' : 'text-slate-400'}>
                        {m.configured ? m.maskedPreview : 'غير معين'}
                      </span>
                    </div>
                    <input
                      type="password"
                      disabled={!canMutate}
                      value={secretInputs[m.key] || ''}
                      onChange={(e) => setSecretInputs((prev) => ({ ...prev, [m.key]: e.target.value }))}
                      placeholder={m.configured ? 'محفوظ (أدخل لتدوير السر)' : `قيمة ${m.key}`}
                      className="w-full px-3 py-2 rounded-lg border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular"
                      dir="ltr"
                    />
                  </div>
                ))}
              </div>

              {canMutate && (
                <button
                  type="submit"
                  disabled={busy}
                  className="px-6 py-2.5 rounded-xl bg-[#172C46] text-white font-bold hover:bg-[#1f3b5c]"
                >
                  حفظ المراجع وتشفير المفاتيح في الخزينة
                </button>
              )}
            </form>
          )}

          {subTab === 'services' && (
            <div className="space-y-3 text-xs">
              <p className="text-[#172C46]/65 dark:text-slate-400">
                تبقى جميع الخدمات الـ9 معطلة افتراضياً حتى يتم توثيق مسارها في وثائق المزود الرسمية واجتياز اختبارها.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {SERVICE_LABELS.map((svc) => {
                  const active = selectedProvider.services[svc.key];
                  return (
                    <div
                      key={svc.key}
                      className="p-3.5 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#172C46]/10 dark:border-white/10 flex items-center justify-between gap-2"
                    >
                      <div>
                        <div className="font-bold">{svc.ar}</div>
                        <div className="text-[11px] font-mono-tabular text-[#172C46]/60 dark:text-slate-400">
                          {svc.en}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={!canMutate || busy}
                        onClick={() => void handleToggleService(svc.key, !active)}
                        className={`px-3 py-1.5 rounded-lg font-bold font-mono-tabular ${
                          active
                            ? 'bg-emerald-600 text-white'
                            : 'bg-slate-200 dark:bg-white/10 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {active ? 'ENABLED' : 'DISABLED'}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {subTab === 'fees' && (
            <form onSubmit={handleSaveFeesAndLimits} className="space-y-4 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                <label className="font-bold">العملة:</label>
                {SUPPORTED_CURRENCIES.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setFeeCurrency(c)}
                    className={`px-3 py-1.5 rounded-lg font-mono-tabular font-bold ${
                      feeCurrency === c
                        ? 'bg-[#C6A66B] text-[#172C46]'
                        : 'bg-[#F8F7F3] dark:bg-[#0B1523]'
                    }`}
                  >
                    {c}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Minimum Amount ({feeCurrency})</label>
                  <input
                    value={minAmount}
                    onChange={(e) => setMinAmount(e.target.value)}
                    disabled={!canMutate}
                    className="w-full px-3 py-2 rounded-lg border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular"
                    dir="ltr"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Maximum Amount ({feeCurrency})</label>
                  <input
                    value={maxAmount}
                    onChange={(e) => setMaxAmount(e.target.value)}
                    disabled={!canMutate}
                    className="w-full px-3 py-2 rounded-lg border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular"
                    dir="ltr"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Daily Limit ({feeCurrency})</label>
                  <input
                    value={dailyLimit}
                    onChange={(e) => setDailyLimit(e.target.value)}
                    disabled={!canMutate}
                    className="w-full px-3 py-2 rounded-lg border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular"
                    dir="ltr"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Monthly Limit ({feeCurrency})</label>
                  <input
                    value={monthlyLimit}
                    onChange={(e) => setMonthlyLimit(e.target.value)}
                    disabled={!canMutate}
                    className="w-full px-3 py-2 rounded-lg border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular"
                    dir="ltr"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Fixed Fee ({feeCurrency})</label>
                  <input
                    value={fixedFee}
                    onChange={(e) => setFixedFee(e.target.value)}
                    disabled={!canMutate}
                    className="w-full px-3 py-2 rounded-lg border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular"
                    dir="ltr"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Percentage Fee (%)</label>
                  <input
                    value={pctFee}
                    onChange={(e) => setPctFee(e.target.value)}
                    disabled={!canMutate}
                    className="w-full px-3 py-2 rounded-lg border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular"
                    dir="ltr"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Exchange Rate Source</label>
                  <input
                    value={rateSource}
                    onChange={(e) => setRateSource(e.target.value)}
                    disabled={!canMutate}
                    className="w-full px-3 py-2 rounded-lg border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular"
                    dir="ltr"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Fee Payer</label>
                  <select
                    value={feePayer}
                    onChange={(e) => setFeePayer(e.target.value as 'CUSTOMER' | 'MERCHANT' | 'SHARED')}
                    disabled={!canMutate}
                    className="w-full px-3 py-2 rounded-lg border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523]"
                  >
                    <option value="CUSTOMER">CUSTOMER (على العميل)</option>
                    <option value="MERCHANT">MERCHANT (على التاجر)</option>
                    <option value="SHARED">SHARED (مشترك)</option>
                  </select>
                </div>
              </div>

              {canMutate && (
                <button
                  type="submit"
                  disabled={busy}
                  className="px-6 py-2.5 rounded-xl bg-[#172C46] text-white font-bold hover:bg-[#1f3b5c]"
                >
                  حفظ قواعد الرسوم والحدود على الخادم ({feeCurrency})
                </button>
              )}
            </form>
          )}

          {subTab === 'ops' && (
            <div className="space-y-5 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                {selectedProvider.sandboxMockAvailable && canMutate && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleRunSandboxTest()}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#C6A66B] text-[#172C46] font-bold"
                  >
                    <FlaskConical className="w-4 h-4" />
                    تشغيل Mock Sandbox الداخلي (للاختبار فقط)
                  </button>
                )}
                {canMutate && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleRunReconcile()}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#172C46] text-white font-bold"
                  >
                    <Scale className="w-4 h-4 text-[#C6A66B]" />
                    تشغيل المطابقة المالية اليومية (Reconciliation)
                  </button>
                )}
              </div>

              {sandboxReport && (
                <div className="p-3.5 rounded-xl bg-sky-500/10 border border-sky-500/30 font-mono-tabular text-sky-800 dark:text-sky-200">
                  {sandboxReport}
                </div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="p-4 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] space-y-2">
                  <div className="font-bold flex items-center gap-1.5">
                    <Layers className="w-4 h-4 text-[#C6A66B]" />
                    سجل عمليات المزودات ({transactions.length})
                  </div>
                  <div className="space-y-1.5 max-h-56 overflow-y-auto">
                    {transactions.length === 0 ? (
                      <div className="text-[#172C46]/55 dark:text-slate-400">لا توجد عمليات مسجلة بعد.</div>
                    ) : (
                      transactions.slice(0, 20).map((tx) => (
                        <div
                          key={tx.id}
                          className="p-2.5 rounded-lg bg-white dark:bg-[#122238] flex items-center justify-between gap-2"
                        >
                          <div>
                            <div className="font-mono-tabular font-bold">
                              {tx.internalReference} · {tx.providerCode}
                              {tx.isSandboxSimulation ? ' [SANDBOX]' : ''}
                            </div>
                            <div className="text-[11px] font-mono-tabular text-[#172C46]/65 dark:text-slate-400">
                              {formatMinorUnits(tx.amountMinor, tx.currency)} · {tx.status}
                            </div>
                          </div>
                          {tx.status === 'succeeded' && canMutate && (
                            <button
                              type="button"
                              onClick={() => void handleRefundTx(tx.internalReference)}
                              className="px-2 py-1 rounded bg-amber-600 text-white text-[10px] font-bold"
                            >
                              Refund
                            </button>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] space-y-2">
                  <div className="font-bold flex items-center gap-1.5">
                    <Webhook className="w-4 h-4 text-[#C6A66B]" />
                    سجل Webhooks الواردة والمطابقة ({webhooks.length} / {reconciliations.length})
                  </div>
                  <div className="space-y-1.5 max-h-56 overflow-y-auto">
                    {webhooks.map((w) => (
                      <div key={w.eventId} className="p-2 rounded-lg bg-white dark:bg-[#122238] font-mono-tabular text-[11px]">
                        <div className="flex justify-between">
                          <span className="font-bold">{w.providerCode} · {w.providerEventId}</span>
                          <span className={w.signatureValid ? 'text-emerald-600 font-bold' : 'text-red-600 font-bold'}>
                            {w.processingStatus} ({w.signatureValid ? 'SIG_OK' : 'SIG_FAIL'})
                          </span>
                        </div>
                        {w.rejectionReason && <div className="text-red-500">{w.rejectionReason}</div>}
                      </div>
                    ))}
                    {reconciliations.map((r) => (
                      <div key={r.reconcileId} className="p-2 rounded-lg bg-white dark:bg-[#122238] font-mono-tabular text-[11px]">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 inline ml-1" />
                        {r.providerCode} ({r.runDate}): checked={r.checkedCount} · matched={r.matchedCount} · mismatch={r.mismatchCount}
                      </div>
                    ))}
                    {webhooks.length === 0 && reconciliations.length === 0 && (
                      <div className="text-[#172C46]/55 dark:text-slate-400">لا توجد أحداث Webhook أو تقارير مطابقة بعد.</div>
                    )}
                  </div>
                </div>
              </div>

              <div className="p-4 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] space-y-2">
                <div className="font-bold">سجل تدقيق التغييرات الإدارية ({auditLogs.length})</div>
                <div className="space-y-1 max-h-40 overflow-y-auto font-mono-tabular text-[11px]">
                  {auditLogs.slice(0, 15).map((a) => (
                    <div key={a.auditId} className="flex justify-between border-b border-[#172C46]/5 dark:border-white/5 pb-1">
                      <span>[{a.providerCode}] {a.action} by {a.actorUid} ({a.actorRole})</span>
                      <span className="text-slate-400">{a.createdAtIso.slice(0, 19)}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {selectedProvider?.code === 'LEADERSMS' && (
        <LeaderSmsPaymentCard canMutate={canMutate} onNotice={onNotice} />
      )}
    </div>
  );
};
