import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Globe,
  Loader2,
  RefreshCw,
  Send,
  ShieldCheck,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { getAuthHeaders } from '../lib/firebase';
import { parseApiJson } from '../lib/httpClient';
import { type Currency, formatMinorUnits, toMinorUnits } from '../lib/ledgerEngine';

type FeePayer = 'CUSTOMER' | 'MERCHANT' | 'SHARED';
type BeneficiaryType = 'mobile' | 'wallet_id' | 'account' | 'alias';
type TransferStatus =
  | 'initiated'
  | 'pending_provider'
  | 'processing'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'reversed'
  | 'review_required';

interface CustomerAvailableProvider {
  providerId: string;
  code: string;
  nameAr: string;
  nameEn: string;
  logoUrl: string;
  descriptionAr: string;
  descriptionEn: string;
  providerType: 'wallet' | 'bank' | 'payment_gateway' | 'digital_asset_network';
  supportedCurrencies: Currency[];
  serviceAvailability: 'AVAILABLE' | 'DEGRADED' | 'MAINTENANCE' | 'OFFLINE';
  services: {
    beneficiaryVerification: boolean;
    transferQuote: boolean;
    outgoingTransfer: boolean;
    transactionStatus: boolean;
    cancellation: boolean;
    refundReversal: boolean;
  };
  currencyRules: Record<
    string,
    {
      currency: Currency;
      minAmountMinor: number;
      maxAmountMinor: number;
      dailyLimitMinor: number;
      monthlyLimitMinor: number;
      fixedFeeMinor: number;
      percentageBps: number;
      feePayer: FeePayer;
    }
  >;
}

interface ProviderQuoteDto {
  quoteId: string;
  providerCode: string;
  beneficiaryType: BeneficiaryType;
  beneficiaryIdentifier: string;
  beneficiaryVerified: boolean;
  beneficiaryDisplayName: string;
  amountMinor: number;
  feeMinor: number;
  totalDebitMinor: number;
  currency: Currency;
  feePayer: FeePayer;
  exchangeRateSource: string;
  expiresAtIso: string;
}

interface ExternalProviderTxDto {
  id: string;
  providerCode: string;
  internalReference: string;
  providerReference: string;
  beneficiaryIdentifier: string;
  beneficiaryDisplayName: string;
  amountMinor: number;
  feeMinor: number;
  totalDebitMinor: number;
  currency: Currency;
  status: TransferStatus;
  providerStatus: string;
  failureMessage?: string;
  isSandboxSimulation: boolean;
  createdAtIso: string;
  updatedAtIso: string;
  settledAtIso?: string;
}

interface ExternalWalletTransfersPageProps {
  uid: string;
  isVerified: boolean;
  lang: 'ar' | 'en';
}

const STATUS_META: Record<
  TransferStatus,
  { ar: string; en: string; cls: string }
> = {
  initiated: {
    ar: 'تم البدء',
    en: 'Initiated',
    cls: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200',
  },
  pending_provider: {
    ar: 'بانتظار المزود',
    en: 'Pending Provider',
    cls: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200',
  },
  processing: {
    ar: 'قيد المعالجة',
    en: 'Processing',
    cls: 'bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-200',
  },
  succeeded: {
    ar: 'مكتملة ومثبتة',
    en: 'Succeeded',
    cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200',
  },
  failed: {
    ar: 'فاشلة',
    en: 'Failed',
    cls: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200',
  },
  cancelled: {
    ar: 'ملغاة',
    en: 'Cancelled',
    cls: 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200',
  },
  reversed: {
    ar: 'مسترجعة',
    en: 'Reversed',
    cls: 'bg-purple-100 text-purple-800 dark:bg-purple-900/40 dark:text-purple-200',
  },
  review_required: {
    ar: 'تحتاج مراجعة',
    en: 'Review Required',
    cls: 'bg-orange-100 text-orange-800 dark:bg-orange-900/40 dark:text-orange-200',
  },
};

function createClientIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `ext_${crypto.randomUUID()}`;
  }
  return `ext_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
}

export const ExternalWalletTransfersPage: React.FC<ExternalWalletTransfersPageProps> = ({
  uid,
  isVerified,
  lang,
}) => {
  const isAr = lang === 'ar';
  const [providers, setProviders] = useState<CustomerAvailableProvider[]>([]);
  const [transactions, setTransactions] = useState<ExternalProviderTxDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  const [selectedCode, setSelectedCode] = useState<string>('');
  const [beneficiaryType, setBeneficiaryType] = useState<BeneficiaryType>('mobile');
  const [beneficiaryIdentifier, setBeneficiaryIdentifier] = useState('');
  const [currency, setCurrency] = useState<Currency>('ILS');
  const [amountInput, setAmountInput] = useState('');
  const [description, setDescription] = useState('');

  const [verifying, setVerifying] = useState(false);
  const [verifiedInfo, setVerifiedInfo] = useState<{
    verified: boolean;
    displayName?: string;
    providerBeneficiaryId?: string;
    reason?: string;
  } | null>(null);

  // Mersal session state (JWT stays strictly in server RAM, never in browser storage)
  const [mersalSession, setMersalSession] = useState<{
    connected: boolean;
    userSessionConnected: boolean;
    hasPublishableKey: boolean;
    hasServerAccessToken: boolean;
    userMasked?: string;
  } | null>(null);
  const [mersalLoginId, setMersalLoginId] = useState('');
  const [mersalPassword, setMersalPassword] = useState('');
  const [mersalAuthBusy, setMersalAuthBusy] = useState(false);

  const [quoting, setQuoting] = useState(false);
  const [quote, setQuote] = useState<ProviderQuoteDto | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);
  const [latestTx, setLatestTx] = useState<ExternalProviderTxDto | null>(null);
  const [busyRef, setBusyRef] = useState<string | null>(null);

  const selectedProvider = useMemo(
    () => providers.find((p) => p.code === selectedCode) || null,
    [providers, selectedCode]
  );

  const availableCurrencies = useMemo(() => {
    if (!selectedProvider) return [];
    return selectedProvider.supportedCurrencies.filter(
      (c) => Boolean(selectedProvider.currencyRules[c])
    );
  }, [selectedProvider]);

  const activeCurrencyRule = useMemo(() => {
    if (!selectedProvider) return null;
    return selectedProvider.currencyRules[currency] || null;
  }, [selectedProvider, currency]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const [provRes, txRes] = await Promise.all([
        fetch('/api/v1/external-providers/available', { headers }),
        fetch('/api/v1/external-providers/transfers', { headers }),
      ]);
      const provData = await parseApiJson<{
        ok: boolean;
        providers?: CustomerAvailableProvider[];
        error?: string;
      }>(provRes);
      const txData = await parseApiJson<{
        ok: boolean;
        transactions?: ExternalProviderTxDto[];
        error?: string;
      }>(txRes);

      if (!provRes.ok || !provData.ok) {
        throw new Error(provData.error || (isAr ? 'تعذر تحميل المزودات المتاحة' : 'Failed to load providers'));
      }
      const list = provData.providers || [];
      setProviders(list);
      setTransactions(txData.transactions || []);

      if (list.length > 0 && !list.some((p) => p.code === selectedCode)) {
        const first = list[0];
        setSelectedCode(first.code);
        if (first.supportedCurrencies.length > 0) {
          setCurrency(first.supportedCurrencies[0]);
        }
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : isAr ? 'خطأ غير متوقع' : 'Unexpected error');
    } finally {
      setLoading(false);
    }
  }, [isAr, selectedCode]);

  useEffect(() => {
    void loadData();
  }, [uid, loadData]);

  const loadMersalSession = useCallback(async () => {
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/v1/external-providers/MERSAL/session', { headers });
      const data = await parseApiJson<{
        ok: boolean;
        connected: boolean;
        userSessionConnected: boolean;
        hasPublishableKey: boolean;
        hasServerAccessToken: boolean;
        userMasked?: string;
      }>(res);
      if (res.ok && data.ok) {
        setMersalSession(data);
      }
    } catch {
      // ignore non-fatal session status fetch
    }
  }, []);

  useEffect(() => {
    if (selectedCode === 'MERSAL') {
      void loadMersalSession();
    }
  }, [selectedCode, loadMersalSession]);

  const handleMersalSignIn = async () => {
    if (!mersalLoginId.trim() || !mersalPassword) return;
    setMersalAuthBusy(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const headers = await getAuthHeaders();
      const isEmail = mersalLoginId.includes('@');
      const res = await fetch('/api/v1/external-providers/MERSAL/session', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify(
          isEmail
            ? { email: mersalLoginId.trim(), password: mersalPassword }
            : { phone: mersalLoginId.trim(), password: mersalPassword }
        ),
      });
      const data = await parseApiJson<{ ok: boolean; error?: string }>(res);
      if (!res.ok || !data.ok) {
        throw new Error(data.error || (isAr ? 'تعذر تسجيل الدخول إلى جلسة مِرسال' : 'Mersal sign-in failed'));
      }
      setMersalPassword('');
      setNoticeMsg(isAr ? 'تم ربط جلسة مِرسال مؤقتاً في ذاكرة الخادم بنجاح.' : 'Mersal session connected securely.');
      await loadMersalSession();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : isAr ? 'تعذر ربط الجلسة' : 'Session error');
    } finally {
      setMersalAuthBusy(false);
    }
  };

  const handleMersalSignOut = async () => {
    setMersalAuthBusy(true);
    try {
      const headers = await getAuthHeaders();
      await fetch('/api/v1/external-providers/MERSAL/session', { method: 'DELETE', headers });
      setNoticeMsg(isAr ? 'تم إنهاء جلسة مِرسال بنجاح.' : 'Mersal session disconnected.');
      await loadMersalSession();
    } finally {
      setMersalAuthBusy(false);
    }
  };

  const resetDraft = () => {
    setVerifiedInfo(null);
    setQuote(null);
    setIdempotencyKey('');
  };

  const handleSelectProvider = (prov: CustomerAvailableProvider) => {
    setSelectedCode(prov.code);
    if (prov.supportedCurrencies.length > 0) {
      setCurrency(prov.supportedCurrencies[0]);
    }
    resetDraft();
    setNoticeMsg(null);
    setErrorMsg(null);
  };

  const handleVerifyBeneficiary = async () => {
    if (!selectedProvider || !beneficiaryIdentifier.trim()) return;
    setVerifying(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    setVerifiedInfo(null);
    setQuote(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(
        `/api/v1/external-providers/${encodeURIComponent(selectedProvider.code)}/verify-beneficiary`,
        {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            beneficiaryType,
            beneficiaryIdentifier: beneficiaryIdentifier.trim(),
          }),
        }
      );
      const data = await parseApiJson<{
        ok: boolean;
        verified?: boolean;
        displayName?: string;
        providerBeneficiaryId?: string;
        reason?: string;
        error?: string;
      }>(res);
      if (!res.ok || !data.ok) {
        throw new Error(data.error || (isAr ? 'فشل التحقق من المستفيد' : 'Beneficiary verification failed'));
      }
      setVerifiedInfo({
        verified: Boolean(data.verified),
        displayName: data.displayName,
        providerBeneficiaryId: data.providerBeneficiaryId,
        reason: data.reason,
      });
      if (data.verified) {
        setNoticeMsg(
          isAr
            ? `تم التحقق من المستفيد: ${data.displayName || beneficiaryIdentifier.trim()}`
            : `Beneficiary verified: ${data.displayName || beneficiaryIdentifier.trim()}`
        );
      } else {
        setErrorMsg(data.reason || (isAr ? 'لم يتم العثور على المستفيد' : 'Beneficiary not found'));
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : isAr ? 'تعذر التحقق' : 'Verification failed');
    } finally {
      setVerifying(false);
    }
  };

  const handleRequestQuote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProvider) return;
    setErrorMsg(null);
    setNoticeMsg(null);
    setQuote(null);
    setIdempotencyKey('');

    const cleanId = beneficiaryIdentifier.trim();
    const numericAmount = Number(amountInput);
    if (cleanId.length < 3) {
      setErrorMsg(isAr ? 'يرجى إدخال معرف مستفيد صحيح' : 'Enter a valid beneficiary identifier');
      return;
    }
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      setErrorMsg(isAr ? 'يرجى إدخال مبلغ صحيح أكبر من صفر' : 'Enter a valid positive amount');
      return;
    }

    setQuoting(true);
    try {
      const headers = await getAuthHeaders();
      const amountMinor = toMinorUnits(numericAmount, currency);
      const res = await fetch(
        `/api/v1/external-providers/${encodeURIComponent(selectedProvider.code)}/quote`,
        {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            beneficiaryType,
            beneficiaryIdentifier: cleanId,
            beneficiaryProviderId: verifiedInfo?.providerBeneficiaryId,
            beneficiaryDisplayName: verifiedInfo?.displayName,
            beneficiaryVerified: Boolean(verifiedInfo?.verified),
            amountMinor,
            currency,
          }),
        }
      );
      const data = await parseApiJson<{
        ok: boolean;
        quote?: ProviderQuoteDto;
        error?: string;
      }>(res);
      if (!res.ok || !data.ok || !data.quote) {
        throw new Error(data.error || (isAr ? 'تعذر احتساب عرض الرسوم' : 'Unable to generate quote'));
      }
      setQuote(data.quote);
      setIdempotencyKey(createClientIdempotencyKey());
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : isAr ? 'تعذر احتساب العرض' : 'Quote error');
    } finally {
      setQuoting(false);
    }
  };

  const handleConfirmTransfer = async () => {
    if (!selectedProvider || !quote) return;
    const key = idempotencyKey || createClientIdempotencyKey();
    if (!idempotencyKey) setIdempotencyKey(key);

    setSubmitting(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(
        `/api/v1/external-providers/${encodeURIComponent(selectedProvider.code)}/transfers`,
        {
          method: 'POST',
          headers: {
            ...headers,
            'Content-Type': 'application/json',
            'Idempotency-Key': key,
          },
          body: JSON.stringify({
            quoteId: quote.quoteId,
            idempotencyKey: key,
            description: description.trim() || undefined,
          }),
        }
      );
      const data = await parseApiJson<{
        ok: boolean;
        transaction?: ExternalProviderTxDto;
        alreadyExists?: boolean;
        error?: string;
      }>(res);

      if (!data.transaction) {
        throw new Error(data.error || (isAr ? 'تعذر إرسال طلب التحويل' : 'Transfer submission failed'));
      }

      setLatestTx(data.transaction);
      setQuote(null);
      setIdempotencyKey('');
      setAmountInput('');
      setDescription('');
      setNoticeMsg(
        data.alreadyExists
          ? isAr
            ? 'تم استرجاع نفس العملية السابقة منعاً للتكرار'
            : 'Returned existing idempotent transfer'
          : isAr
          ? 'تم إرسال الطلب إلى المزود. الحالة النهائية تُثبت فقط بعد تأكيد التسوية.'
          : 'Transfer submitted to provider. Final settlement updates upon confirmation.'
      );
      await loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : isAr ? 'فشل إرسال التحويل' : 'Transfer failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRefreshStatus = async (internalReference: string) => {
    setBusyRef(internalReference);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(
        `/api/v1/external-providers/transfers/${encodeURIComponent(internalReference)}/status`,
        { headers }
      );
      const data = await parseApiJson<{
        ok: boolean;
        transaction?: ExternalProviderTxDto;
        error?: string;
      }>(res);
      if (!res.ok || !data.ok || !data.transaction) {
        throw new Error(data.error || (isAr ? 'تعذر تحديث الحالة' : 'Status refresh failed'));
      }
      if (latestTx?.internalReference === internalReference) {
        setLatestTx(data.transaction);
      }
      setTransactions((prev) =>
        prev.map((t) => (t.internalReference === internalReference ? data.transaction! : t))
      );
      setNoticeMsg(
        isAr
          ? `تم تحديث حالة العملية ${internalReference}`
          : `Status refreshed for ${internalReference}`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : isAr ? 'خطأ في الاستعلام' : 'Inquiry error');
    } finally {
      setBusyRef(null);
    }
  };

  const handleCancelTransfer = async (internalReference: string) => {
    setBusyRef(internalReference);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(
        `/api/v1/external-providers/transfers/${encodeURIComponent(internalReference)}/cancel`,
        {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ reason: isAr ? 'إلغاء بطلب العميل قبل التسوية' : 'Customer requested cancellation' }),
        }
      );
      const data = await parseApiJson<{
        ok: boolean;
        transaction?: ExternalProviderTxDto;
        error?: string;
      }>(res);
      if (!res.ok || !data.ok || !data.transaction) {
        throw new Error(data.error || (isAr ? 'تعذر إلغاء العملية' : 'Cancel failed'));
      }
      if (latestTx?.internalReference === internalReference) {
        setLatestTx(data.transaction);
      }
      setTransactions((prev) =>
        prev.map((t) => (t.internalReference === internalReference ? data.transaction! : t))
      );
      setNoticeMsg(
        isAr ? `تم إلغاء العملية ${internalReference}` : `Transfer ${internalReference} cancelled`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : isAr ? 'خطأ في الإلغاء' : 'Cancel error');
    } finally {
      setBusyRef(null);
    }
  };

  const canCancelStatus = (status: TransferStatus) =>
    status === 'initiated' || status === 'pending_provider' || status === 'processing';

  const providerByCode = useMemo(() => {
    const m = new Map<string, CustomerAvailableProvider>();
    for (const p of providers) m.set(p.code, p);
    return m;
  }, [providers]);

  return (
    <div className="space-y-6 animate-rukn-enter">
      {/* Header */}
      <div className="bg-[#172C46] text-white rounded-2xl p-6 border border-[#C6A66B]/30 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-lg font-bold flex items-center gap-2">
            <Globe className="w-5 h-5 text-[#C6A66B]" />
            {isAr ? 'التحويل إلى المحافظ الخارجية' : 'External Wallet Transfers'}
          </h2>
          <p className="text-xs text-white/80 max-w-2xl">
            {isAr
              ? 'حوّل مباشرة عبر مزودات الدفع المعتمدة والنشطة فقط دون الحاجة لربط حساب خارجي أو مشاركة كلمة مرور أو رمز تحقق.'
              : 'Transfer directly through approved active payment providers with no wallet linking, passwords, or OTP sharing.'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadData()}
          disabled={loading}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold bg-white/10 hover:bg-white/20 text-white border border-white/20 transition-colors cursor-pointer disabled:opacity-60"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          {isAr ? 'تحديث القائمة' : 'Refresh'}
        </button>
      </div>

      {/* Notices */}
      {!isVerified && (
        <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-700/50 rounded-xl p-4 flex items-start gap-3 text-xs text-amber-900 dark:text-amber-200">
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
          <div>
            {isAr
              ? 'تأكد من اكتمال توثيق الهوية (KYC) قبل تنفيذ التحويلات المالية الخارجية.'
              : 'Please complete KYC verification before sending external transfers.'}
          </div>
        </div>
      )}

      {errorMsg && (
        <div className="bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800 rounded-xl p-4 flex items-start gap-3 text-xs text-red-800 dark:text-red-200">
          <XCircle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {noticeMsg && (
        <div className="bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 rounded-xl p-4 flex items-start gap-3 text-xs text-emerald-800 dark:text-emerald-200">
          <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{noticeMsg}</span>
        </div>
      )}

      {/* Providers Loading / Empty State */}
      {loading ? (
        <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-10 flex items-center justify-center gap-3 text-sm text-[#172C46]/70 dark:text-white/70">
          <Loader2 className="w-5 h-5 animate-spin text-[#C6A66B]" />
          {isAr ? 'جاري تحميل المزودات المتاحة...' : 'Loading available providers...'}
        </div>
      ) : providers.length === 0 ? (
        <div className="bg-white dark:bg-[#122238] border border-dashed border-[#C6A66B]/60 rounded-2xl p-8 text-center space-y-3">
          <ShieldCheck className="w-10 h-10 text-[#C6A66B] mx-auto" />
          <h3 className="text-sm font-bold text-[#172C46] dark:text-white">
            {isAr
              ? 'لا توجد مزودات محافظ خارجية مفعّلة للعملاء حالياً'
              : 'No active external wallet providers are currently enabled'}
          </h3>
          <p className="text-xs text-[#172C46]/70 dark:text-white/70 max-w-xl mx-auto leading-relaxed">
            {isAr
              ? 'تظهر في هذه الصفحة المزودات الخارجية فور ربطها واعتمادها وتفعيلها من لوحة الإدارة عبر زر «الربط مع مزودات أخرى».'
              : 'External providers appear here once linked, verified, and activated from the Admin Portal.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Provider Selector */}
          <div className="lg:col-span-5 space-y-3">
            <h3 className="text-xs font-bold text-[#172C46] dark:text-white uppercase tracking-wide">
              {isAr ? '1. اختر المزود المعتمد' : '1. Select Active Provider'}
            </h3>
            {providers.map((prov) => {
              const active = prov.code === selectedCode;
              const defaultRule = prov.currencyRules[prov.supportedCurrencies[0]];
              return (
                <button
                  key={prov.code}
                  type="button"
                  onClick={() => handleSelectProvider(prov)}
                  className={`w-full text-right rounded-2xl p-4 border transition-colors cursor-pointer space-y-2 ${
                    active
                      ? 'bg-[#172C46] text-white border-[#C6A66B]'
                      : 'bg-white dark:bg-[#122238] text-[#172C46] dark:text-white border-[#172C46]/10 dark:border-white/10 hover:border-[#C6A66B]/60'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-bold text-sm">
                      {isAr ? prov.nameAr : prov.nameEn}
                    </div>
                    <span
                      className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                        prov.serviceAvailability === 'AVAILABLE'
                          ? active
                            ? 'bg-emerald-500/20 text-emerald-200'
                            : 'bg-emerald-100 text-emerald-800'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {prov.serviceAvailability}
                    </span>
                  </div>
                  <p className={`text-xs ${active ? 'text-white/75' : 'text-[#172C46]/65 dark:text-white/65'}`}>
                    {isAr ? prov.descriptionAr : prov.descriptionEn}
                  </p>
                  <div className="flex flex-wrap items-center gap-2 text-[11px] opacity-90">
                    <span>{prov.supportedCurrencies.join(' · ')}</span>
                    {defaultRule && (
                      <span>
                        | {isAr ? 'رسوم:' : 'Fee:'}{' '}
                        {formatMinorUnits(defaultRule.fixedFeeMinor, defaultRule.currency)} +{' '}
                        {(defaultRule.percentageBps / 100).toFixed(2)}%
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Transfer Form */}
          <div className="lg:col-span-7 space-y-4">
            {selectedProvider && (
              <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-5">
                <div className="flex items-center justify-between gap-2 border-b border-[#172C46]/10 dark:border-white/10 pb-3">
                  <div>
                    <h3 className="text-sm font-bold text-[#172C46] dark:text-white">
                      {isAr
                        ? `2. بيانات التحويل عبر ${selectedProvider.nameAr}`
                        : `2. Transfer Details via ${selectedProvider.nameEn}`}
                    </h3>
                    <p className="text-[11px] text-[#172C46]/60 dark:text-white/60">
                      {isAr
                        ? 'تُحتسب الرسوم والحدود والتحقق بالكامل على الخادم.'
                        : 'Fees, limits, and verification are enforced server-side.'}
                    </p>
                  </div>
                </div>

                {selectedProvider.code === 'MERSAL' && (
                  <div className="rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0D1A2B] p-4 space-y-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-[#172C46] dark:text-white flex items-center gap-1.5">
                        <ShieldCheck className="w-4 h-4 text-[#C6A66B]" />
                        {isAr ? 'جلسة مصادقة مِرسال (JWT)' : 'Mersal Session (JWT)'}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          mersalSession?.connected
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        {mersalSession?.connected
                          ? mersalSession.userSessionConnected
                            ? isAr
                              ? `متصل (${mersalSession.userMasked || 'جلسة نشطة'})`
                              : 'User Session Active'
                            : isAr
                            ? 'جاهز عبر توكن الخادم'
                            : 'Server Token Active'
                          : isAr
                          ? 'يلزم تسجيل الدخول'
                          : 'Sign-in Required'}
                      </span>
                    </div>

                    {mersalSession?.userSessionConnected ? (
                      <button
                        type="button"
                        onClick={() => void handleMersalSignOut()}
                        disabled={mersalAuthBusy}
                        className="px-3.5 py-1.5 rounded-lg border border-red-300 text-red-700 dark:text-red-300 text-[11px] font-bold hover:bg-red-50 dark:hover:bg-red-950/30"
                      >
                        {isAr ? 'إنهاء جلسة مِرسال' : 'Disconnect Mersal Session'}
                      </button>
                    ) : !mersalSession?.hasServerAccessToken ? (
                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                        <input
                          value={mersalLoginId}
                          onChange={(e) => setMersalLoginId(e.target.value)}
                          placeholder={isAr ? 'بريد أو هاتف حساب مِرسال' : 'Mersal email or phone'}
                          className="sm:col-span-5 rounded-lg border border-[#172C46]/20 dark:border-white/15 bg-white dark:bg-[#122238] px-3 py-2 text-xs"
                          dir="ltr"
                        />
                        <input
                          type="password"
                          value={mersalPassword}
                          onChange={(e) => setMersalPassword(e.target.value)}
                          placeholder={isAr ? 'كلمة مرور مِرسال' : 'Password'}
                          className="sm:col-span-4 rounded-lg border border-[#172C46]/20 dark:border-white/15 bg-white dark:bg-[#122238] px-3 py-2 text-xs"
                          dir="ltr"
                        />
                        <button
                          type="button"
                          onClick={() => void handleMersalSignIn()}
                          disabled={mersalAuthBusy || !mersalLoginId.trim() || !mersalPassword}
                          className="sm:col-span-3 rounded-lg bg-[#172C46] text-white px-3 py-2 text-xs font-bold hover:bg-[#1E395B] disabled:opacity-50"
                        >
                          {mersalAuthBusy ? (isAr ? 'جاري الربط...' : 'Connecting...') : isAr ? 'ربط الجلسة' : 'Connect'}
                        </button>
                      </div>
                    ) : null}
                  </div>
                )}

                <form onSubmit={handleRequestQuote} className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold mb-1 text-[#172C46] dark:text-white/80">
                        {isAr ? 'نوع المستفيد' : 'Beneficiary Type'}
                      </label>
                      <select
                        value={beneficiaryType}
                        onChange={(e) => {
                          setBeneficiaryType(e.target.value as BeneficiaryType);
                          resetDraft();
                        }}
                        className="w-full rounded-xl border border-[#172C46]/20 dark:border-white/15 bg-white dark:bg-[#0D1A2B] px-3 py-2.5 text-xs text-[#172C46] dark:text-white"
                      >
                        <option value="mobile">{isAr ? 'رقم هاتف' : 'Mobile Number'}</option>
                        <option value="wallet_id">{isAr ? 'معرف محفظة' : 'Wallet ID'}</option>
                        <option value="account">{isAr ? 'رقم حساب' : 'Account Number'}</option>
                        <option value="alias">{isAr ? 'اسم مستعار' : 'Alias'}</option>
                      </select>
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-semibold mb-1 text-[#172C46] dark:text-white/80">
                        {isAr ? 'معرف المستفيد' : 'Beneficiary Identifier'}
                      </label>
                      <div className="flex gap-2">
                        <input
                          value={beneficiaryIdentifier}
                          onChange={(e) => {
                            setBeneficiaryIdentifier(e.target.value);
                            resetDraft();
                          }}
                          placeholder={isAr ? 'أدخل الرقم أو معرف المحفظة' : 'Enter number or wallet ID'}
                          className="flex-1 rounded-xl border border-[#172C46]/20 dark:border-white/15 bg-white dark:bg-[#0D1A2B] px-3 py-2.5 text-xs text-[#172C46] dark:text-white"
                          required
                        />
                        {selectedProvider.services.beneficiaryVerification && (
                          <button
                            type="button"
                            onClick={() => void handleVerifyBeneficiary()}
                            disabled={verifying || beneficiaryIdentifier.trim().length < 3}
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-[#172C46] text-white hover:bg-[#1E395B] disabled:opacity-50 cursor-pointer shrink-0"
                          >
                            {verifying ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <UserCheck className="w-3.5 h-3.5 text-[#C6A66B]" />
                            )}
                            {isAr ? 'تحقق' : 'Verify'}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {verifiedInfo && (
                    <div
                      className={`rounded-xl px-3 py-2 text-xs flex items-center gap-2 ${
                        verifiedInfo.verified
                          ? 'bg-emerald-50 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/30 dark:text-emerald-200 dark:border-emerald-800'
                          : 'bg-red-50 text-red-800 border border-red-200 dark:bg-red-950/30 dark:text-red-200 dark:border-red-800'
                      }`}
                    >
                      {verifiedInfo.verified ? (
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                      ) : (
                        <XCircle className="w-4 h-4 shrink-0" />
                      )}
                      <span>
                        {verifiedInfo.verified
                          ? verifiedInfo.displayName || (isAr ? 'تم التحقق من المستفيد' : 'Verified')
                          : verifiedInfo.reason || (isAr ? 'تعذر التحقق' : 'Not verified')}
                      </span>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold mb-1 text-[#172C46] dark:text-white/80">
                        {isAr ? 'العملة' : 'Currency'}
                      </label>
                      <select
                        value={currency}
                        onChange={(e) => {
                          setCurrency(e.target.value as Currency);
                          setQuote(null);
                        }}
                        className="w-full rounded-xl border border-[#172C46]/20 dark:border-white/15 bg-white dark:bg-[#0D1A2B] px-3 py-2.5 text-xs text-[#172C46] dark:text-white"
                      >
                        {availableCurrencies.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold mb-1 text-[#172C46] dark:text-white/80">
                        {isAr ? 'المبلغ' : 'Amount'}
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={amountInput}
                        onChange={(e) => {
                          setAmountInput(e.target.value);
                          setQuote(null);
                        }}
                        placeholder="0.00"
                        className="w-full rounded-xl border border-[#172C46]/20 dark:border-white/15 bg-white dark:bg-[#0D1A2B] px-3 py-2.5 text-xs text-[#172C46] dark:text-white"
                        required
                      />
                    </div>
                  </div>

                  {activeCurrencyRule && (
                    <div className="text-[11px] text-[#172C46]/70 dark:text-white/70 bg-[#F7F5F0] dark:bg-white/5 rounded-xl px-3 py-2 flex flex-wrap gap-x-4 gap-y-1">
                      <span>
                        {isAr ? 'الحد الأدنى:' : 'Min:'}{' '}
                        {formatMinorUnits(activeCurrencyRule.minAmountMinor, currency)}
                      </span>
                      <span>
                        {isAr ? 'الحد الأعلى:' : 'Max:'}{' '}
                        {formatMinorUnits(activeCurrencyRule.maxAmountMinor, currency)}
                      </span>
                      <span>
                        {isAr ? 'اليومي:' : 'Daily:'}{' '}
                        {formatMinorUnits(activeCurrencyRule.dailyLimitMinor, currency)}
                      </span>
                    </div>
                  )}

                  <div>
                    <label className="block text-[11px] font-semibold mb-1 text-[#172C46] dark:text-white/80">
                      {isAr ? 'ملاحظة (اختياري)' : 'Description (optional)'}
                    </label>
                    <input
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      placeholder={isAr ? 'غرض التحويل' : 'Transfer purpose'}
                      className="w-full rounded-xl border border-[#172C46]/20 dark:border-white/15 bg-white dark:bg-[#0D1A2B] px-3 py-2.5 text-xs text-[#172C46] dark:text-white"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={quoting || !isVerified}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold bg-[#172C46] text-white hover:bg-[#1E395B] disabled:opacity-50 cursor-pointer transition-colors"
                  >
                    {quoting ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Clock className="w-4 h-4 text-[#C6A66B]" />
                    )}
                    {isAr ? 'احتساب عرض الرسوم (Quote)' : 'Get Server Quote'}
                  </button>
                </form>

                {/* Quote Review Box */}
                {quote && (
                  <div className="bg-[#F7F5F0] dark:bg-[#0D1A2B] border border-[#C6A66B]/60 rounded-2xl p-4 space-y-3">
                    <h4 className="text-xs font-bold text-[#172C46] dark:text-[#C6A66B]">
                      {isAr ? '3. مراجعة وتأكيد التحويل' : '3. Review & Confirm Transfer'}
                    </h4>
                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <span className="text-[#172C46]/70 dark:text-white/70">{isAr ? 'المبلغ:' : 'Amount:'}</span>
                      <span className="font-semibold text-[#172C46] dark:text-white">
                        {formatMinorUnits(quote.amountMinor, quote.currency)}
                      </span>
                      <span className="text-[#172C46]/70 dark:text-white/70">{isAr ? 'الرسوم:' : 'Fee:'}</span>
                      <span className="font-semibold text-[#172C46] dark:text-white">
                        {formatMinorUnits(quote.feeMinor, quote.currency)}
                      </span>
                      <span className="text-[#172C46]/70 dark:text-white/70">{isAr ? 'إجمالي الخصم:' : 'Total Debit:'}</span>
                      <span className="font-bold text-[#172C46] dark:text-[#C6A66B]">
                        {formatMinorUnits(quote.totalDebitMinor, quote.currency)}
                      </span>
                      <span className="text-[#172C46]/70 dark:text-white/70">{isAr ? 'يتحمل الرسوم:' : 'Fee Payer:'}</span>
                      <span className="font-semibold text-[#172C46] dark:text-white">{quote.feePayer}</span>
                      <span className="text-[#172C46]/70 dark:text-white/70">{isAr ? 'صالح حتى:' : 'Expires At:'}</span>
                      <span className="font-mono text-[11px] text-[#172C46] dark:text-white">
                        {new Date(quote.expiresAtIso).toLocaleTimeString(isAr ? 'ar-PS' : 'en-US')}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleConfirmTransfer()}
                      disabled={submitting}
                      className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold bg-[#C6A66B] text-[#172C46] hover:bg-[#D4B67B] disabled:opacity-60 cursor-pointer"
                    >
                      {submitting ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Send className="w-4 h-4" />
                      )}
                      {isAr ? 'تأكيد وإرسال التحويل' : 'Confirm & Submit Transfer'}
                    </button>
                  </div>
                )}

                {/* Latest Submitted Result */}
                {latestTx && (
                  <div className="border border-[#172C46]/15 dark:border-white/15 rounded-2xl p-4 space-y-2 bg-white dark:bg-[#0D1A2B]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-[#172C46] dark:text-white">
                        {isAr ? 'آخر طلب تحويل' : 'Latest Transfer Result'}
                      </span>
                      <span
                        className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full ${STATUS_META[latestTx.status].cls}`}
                      >
                        {isAr ? STATUS_META[latestTx.status].ar : STATUS_META[latestTx.status].en}
                      </span>
                    </div>
                    <div className="text-[11px] space-y-1 font-mono text-[#172C46]/80 dark:text-white/80">
                      <div>REF: {latestTx.internalReference}</div>
                      <div>PROVIDER REF: {latestTx.providerReference || '—'}</div>
                    </div>
                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => void handleRefreshStatus(latestTx.internalReference)}
                        disabled={busyRef === latestTx.internalReference}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-semibold bg-[#172C46] text-white cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw
                          className={`w-3 h-3 ${busyRef === latestTx.internalReference ? 'animate-spin' : ''}`}
                        />
                        {isAr ? 'تحديث الحالة' : 'Refresh Status'}
                      </button>
                      {canCancelStatus(latestTx.status) &&
                        providerByCode.get(latestTx.providerCode)?.services.cancellation && (
                          <button
                            type="button"
                            onClick={() => void handleCancelTransfer(latestTx.internalReference)}
                            disabled={busyRef === latestTx.internalReference}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-semibold border border-red-300 text-red-700 hover:bg-red-50 cursor-pointer disabled:opacity-50"
                          >
                            <XCircle className="w-3 h-3" />
                            {isAr ? 'إلغاء قبل التسوية' : 'Cancel'}
                          </button>
                        )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* History Table */}
      <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#172C46]/10 dark:border-white/10 flex items-center justify-between">
          <h3 className="text-sm font-bold text-[#172C46] dark:text-white">
            {isAr ? 'سجل التحويلات الخارجية' : 'External Transfer History'}
          </h3>
          <span className="text-[11px] text-[#172C46]/60 dark:text-white/60">
            {transactions.length} {isAr ? 'عملية' : 'records'}
          </span>
        </div>
        {transactions.length === 0 ? (
          <div className="p-6 text-center text-xs text-[#172C46]/60 dark:text-white/60">
            {isAr ? 'لا توجد تحويلات خارجية مسجلة حتى الآن.' : 'No external transfers recorded yet.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#F7F5F0] dark:bg-white/5 text-[#172C46]/70 dark:text-white/70">
                <tr>
                  <th className="text-start px-4 py-3 font-semibold">{isAr ? 'المرجع الداخلي' : 'Reference'}</th>
                  <th className="text-start px-4 py-3 font-semibold">{isAr ? 'المزود' : 'Provider'}</th>
                  <th className="text-start px-4 py-3 font-semibold">{isAr ? 'المستفيد' : 'Beneficiary'}</th>
                  <th className="text-start px-4 py-3 font-semibold">{isAr ? 'المبلغ / الرسوم' : 'Amount / Fee'}</th>
                  <th className="text-start px-4 py-3 font-semibold">{isAr ? 'الحالة' : 'Status'}</th>
                  <th className="text-start px-4 py-3 font-semibold">{isAr ? 'إجراءات' : 'Actions'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#172C46]/10 dark:divide-white/10">
                {transactions.map((tx) => {
                  const meta = STATUS_META[tx.status] || STATUS_META.review_required;
                  const canCancel =
                    canCancelStatus(tx.status) &&
                    Boolean(providerByCode.get(tx.providerCode)?.services.cancellation);
                  return (
                    <tr key={tx.id} className="text-[#172C46] dark:text-white">
                      <td className="px-4 py-3 font-mono text-[11px]">
                        <div>{tx.internalReference}</div>
                        {tx.isSandboxSimulation && (
                          <span className="inline-block mt-0.5 text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">
                            SANDBOX
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 font-semibold">{tx.providerCode}</td>
                      <td className="px-4 py-3">
                        <div className="font-medium">{tx.beneficiaryDisplayName || tx.beneficiaryIdentifier}</div>
                        <div className="text-[11px] opacity-60 font-mono">{tx.beneficiaryIdentifier}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-semibold">{formatMinorUnits(tx.amountMinor, tx.currency)}</div>
                        <div className="text-[11px] opacity-60">
                          {isAr ? 'رسوم:' : 'Fee:'} {formatMinorUnits(tx.feeMinor, tx.currency)}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <span className={`inline-block text-[11px] font-semibold px-2.5 py-0.5 rounded-full ${meta.cls}`}>
                          {isAr ? meta.ar : meta.en}
                        </span>
                        {tx.failureMessage && (
                          <div className="text-[10px] text-red-600 dark:text-red-300 mt-1 max-w-[200px]">
                            {tx.failureMessage}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void handleRefreshStatus(tx.internalReference)}
                            disabled={busyRef === tx.internalReference}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-[#172C46]/10 dark:bg-white/10 hover:bg-[#172C46]/20 cursor-pointer disabled:opacity-50"
                          >
                            <RefreshCw
                              className={`w-3 h-3 ${busyRef === tx.internalReference ? 'animate-spin' : ''}`}
                            />
                            {isAr ? 'فحص' : 'Check'}
                          </button>
                          {canCancel && (
                            <button
                              type="button"
                              onClick={() => void handleCancelTransfer(tx.internalReference)}
                              disabled={busyRef === tx.internalReference}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold border border-red-300 text-red-700 hover:bg-red-50 cursor-pointer disabled:opacity-50"
                            >
                              {isAr ? 'إلغاء' : 'Cancel'}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
