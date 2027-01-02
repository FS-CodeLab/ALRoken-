import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Coins,
  KeyRound,
  Lock,
  Plug,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import { Currency, SUPPORTED_CURRENCIES, formatMinorUnits } from '../../lib/ledgerEngine';
import { getAuthHeaders } from '../../lib/firebase';
import { parseApiJson } from '../../lib/httpClient';

const ALL_SECRET_FIELDS = [
  'BASE_URL',
  'API_URL',
  'API_KEY',
  'ACCESS_TOKEN',
  'SECRET_KEY',
  'CLIENT_ID',
  'CLIENT_SECRET',
  'CHANNEL_SOURCE',
  'DEVICE_UDID',
  'MERCHANT_ID',
  'WEBHOOK_SECRET',
  'HMAC_SECRET',
  'CERTIFICATE',
  'PUBLIC_KEY',
  'PRIVATE_KEY',
] as const;

interface ProviderDto {
  providerId: string;
  code: string;
  nameAr: string;
  nameEn: string;
  country: 'PS' | 'EG' | 'INTL';
  category: string;
  supportedCurrencies: Currency[];
  supportedOperations: string[];
  baseUrl: string;
  authScheme: string;
  connectionStatus: string;
  agreementStatus: string;
  missingRequirements: string[];
  requiredSecretKeys: string[];
  notesAr: string;
  notesEn: string;
  enabled: boolean;
  secretMeta?: Array<{
    key: string;
    configured: boolean;
    maskedPreview: string;
    updatedAtIso?: string;
    rotationCount: number;
  }>;
}

interface FeeRuleDto {
  ruleId: string;
  operationType: 'P2P_TRANSFER' | 'IPS_TRANSFER' | 'FX_CONVERSION' | 'DEPOSIT' | 'WITHDRAWAL' | 'MERCHANT_PAYMENT';
  currency: Currency;
  feeType: 'TIERED_EXTRA' | 'FIXED' | 'PERCENTAGE_BPS' | 'ZERO';
  fixedMinor: number;
  percentBps: number;
  enabled: boolean;
  updatedBy: string;
}

interface AdminDepositDto {
  depositId: string;
  referenceNumber: string;
  uid: string;
  customerName: string;
  channel: string;
  currency: Currency;
  amountMinor: number;
  status: 'PENDING_VERIFICATION' | 'APPROVED' | 'REJECTED';
  proofRef?: string;
  createdAtIso: string;
}

interface ProvidersHubPanelProps {
  onNotice: (n: { ok: boolean; msg: string }) => void;
}

export const ProvidersHubPanel: React.FC<ProvidersHubPanelProps> = ({ onNotice }) => {
  const [providers, setProviders] = useState<ProviderDto[]>([]);
  const [feeRules, setFeeRules] = useState<FeeRuleDto[]>([]);
  const [deposits, setDeposits] = useState<AdminDepositDto[]>([]);
  const [loading, setLoading] = useState(false);

  // Search & Selector State
  const [searchQuery, setSearchQuery] = useState('');
  const [countryFilter, setCountryFilter] = useState<'ALL' | 'PS' | 'EG' | 'INTL'>('ALL');
  const [selectedProviderId, setSelectedProviderId] = useState<string>('rukn_wallet_core');

  // Secrets Vault Editor State
  const [secretDrafts, setSecretDrafts] = useState<Record<string, string>>({});
  const [savingSecrets, setSavingSecrets] = useState(false);

  // Custom Provider Creation State
  const [showAddForm, setShowAddForm] = useState(false);
  const [customCode, setCustomCode] = useState('');
  const [customNameAr, setCustomNameAr] = useState('');
  const [customNameEn, setCustomNameEn] = useState('');
  const [customCountry, setCustomCountry] = useState<'PS' | 'EG' | 'INTL'>('EG');
  const [customBaseUrl, setCustomBaseUrl] = useState('');

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const headers = await getAuthHeaders();
      const [provRes, feeRes, depRes] = await Promise.all([
        fetch('/api/v1/providers', { headers }),
        fetch('/api/admin/fees/rules', { headers }),
        fetch('/api/admin/deposits', { headers }),
      ]);
      const provJson = await parseApiJson(provRes, 'تعذر جلب دليل المزودين').catch(() => null);
      const feeJson = await parseApiJson(feeRes, 'تعذر جلب قواعد الرسوم').catch(() => null);
      const depJson = await parseApiJson(depRes, 'تعذر جلب طلبات الإيداع').catch(() => null);

      if (provRes.ok && Array.isArray(provJson?.providers)) {
        setProviders(provJson.providers);
      }
      if (feeRes.ok && Array.isArray(feeJson?.rules)) {
        setFeeRules(feeJson.rules);
      }
      if (depRes.ok && Array.isArray(depJson?.deposits)) {
        setDeposits(depJson.deposits);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const filteredProviders = useMemo(() => {
    return providers.filter((p) => {
      if (countryFilter !== 'ALL' && p.country !== countryFilter) return false;
      if (!searchQuery.trim()) return true;
      const q = searchQuery.trim().toLowerCase();
      return (
        p.code.toLowerCase().includes(q) ||
        p.nameAr.toLowerCase().includes(q) ||
        p.nameEn.toLowerCase().includes(q) ||
        p.providerId.toLowerCase().includes(q)
      );
    });
  }, [providers, countryFilter, searchQuery]);

  const selectedProvider = useMemo(
    () => providers.find((p) => p.providerId === selectedProviderId) || filteredProviders[0] || null,
    [providers, selectedProviderId, filteredProviders]
  );

  const handleSaveSecrets = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProvider) return;
    const payload: Record<string, string> = {};
    for (const [k, v] of Object.entries(secretDrafts)) {
      if (v.trim()) payload[k] = v.trim();
    }
    if (Object.keys(payload).length === 0) {
      onNotice({ ok: false, msg: 'أدخل قيمة واحدة على الأقل لحفظها في خزينة الأسرار المشفرة AES-256-GCM.' });
      return;
    }

    setSavingSecrets(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(
        `/api/admin/providers/${encodeURIComponent(selectedProvider.providerId)}/secrets`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ secrets: payload }),
        }
      );
      const json = await parseApiJson(res, 'تعذر حفظ المفاتيح في الخزينة');
      if (!res.ok) throw new Error(json?.error || 'فشل الحفظ');
      setSecretDrafts({});
      onNotice({
        ok: true,
        msg: `تم تشفير وحفظ ${json.updated.length} حقول في الخزينة المركزية للمزود ${selectedProvider.nameAr}`,
      });
      await loadAll();
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'فشل تشفير المفاتيح' });
    } finally {
      setSavingSecrets(false);
    }
  };

  const handleCreateCustomProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customCode.trim() || !customNameAr.trim() || !customNameEn.trim()) return;
    setSavingSecrets(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/admin/providers', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          code: customCode.trim().toUpperCase(),
          nameAr: customNameAr.trim(),
          nameEn: customNameEn.trim(),
          country: customCountry,
          baseUrl: customBaseUrl.trim(),
          supportedCurrencies: customCountry === 'EG' ? ['EGP', 'USD'] : ['ILS', 'USD', 'JOD'],
        }),
      });
      const json = await parseApiJson(res, 'تعذر تسجيل المزود الجديد');
      if (!res.ok) throw new Error(json?.error || 'فشل الإضافة');
      setCustomCode('');
      setCustomNameAr('');
      setCustomNameEn('');
      setCustomBaseUrl('');
      setShowAddForm(false);
      setSelectedProviderId(json.provider.providerId);
      onNotice({ ok: true, msg: `تم إضافة المزود ${json.provider.nameAr} إلى الدليل المركزي` });
      await loadAll();
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'تعذر إضافة المزود' });
    } finally {
      setSavingSecrets(false);
    }
  };

  const handleReviewDeposit = async (depositId: string, decision: 'APPROVED' | 'REJECTED') => {
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/admin/deposits/${encodeURIComponent(depositId)}/review`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ decision }),
      });
      const json = await parseApiJson(res, 'تعذر مراجعة طلب الإيداع');
      if (!res.ok) throw new Error(json?.error || 'فشل الإجراء');
      onNotice({ ok: true, msg: `تم تحديث طلب الإيداع إلى ${decision}` });
      await loadAll();
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'فشل مراجعة الإيداع' });
    }
  };

  return (
    <div className="space-y-6 animate-rukn-enter">
      {/* Top Bar */}
      <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-extrabold text-[#172C46] dark:text-white flex items-center gap-2">
              <Plug className="w-5 h-5 text-[#C6A66B]" />
              دليل المزودين المركزي وخزينة الأسرار (AES-256-GCM Vault)
            </h2>
            <p className="text-xs text-[#172C46]/65 dark:text-slate-400 mt-1">
              بحث واختيار المزودين (فلسطين + مصر) مع إدارة موحدة لـ 15 حقلاً سرياً مشفراً وقواعد الرسوم ومراجعة الإيداعات.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowAddForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#C6A66B] text-[#172C46] text-xs font-bold"
            >
              <Plus className="w-3.5 h-3.5" />
              مزود جديد
            </button>
            <button
              type="button"
              onClick={() => void loadAll()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 text-xs font-bold"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-[#C6A66B] ${loading ? 'animate-spin' : ''}`} />
              تحديث
            </button>
          </div>
        </div>

        {/* Search & Country Filter + Quick Provider Selector Dropdown */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <div className="relative">
            <Search className="w-4 h-4 text-[#C6A66B] absolute right-3 top-2.5" />
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="ابحث بالاسم أو الرمز (RUKN / TSMS / MERSAL)..."
              className="w-full pr-9 pl-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523]"
            />
          </div>
          <select
            value={countryFilter}
            onChange={(e) => setCountryFilter(e.target.value as 'ALL' | 'PS' | 'EG' | 'INTL')}
            className="px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-semibold"
          >
            <option value="ALL">جميع الدول (فلسطين + مصر + دولي)</option>
            <option value="PS">فلسطين (PS · +970 / +972)</option>
            <option value="EG">مصر (EG · +20)</option>
            <option value="INTL">بوابات دولية (INTL)</option>
          </select>
          <select
            value={selectedProvider?.providerId || ''}
            onChange={(e) => setSelectedProviderId(e.target.value)}
            className="px-3 py-2 rounded-xl border border-[#C6A66B]/45 bg-[#F8F7F3] dark:bg-[#0B1523] font-bold"
          >
            {filteredProviders.map((p) => (
              <option key={p.providerId} value={p.providerId}>
                {p.nameAr} ({p.code}) — {p.connectionStatus}
              </option>
            ))}
          </select>
        </div>

        {showAddForm && (
          <form
            onSubmit={handleCreateCustomProvider}
            className="p-4 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#C6A66B]/35 grid grid-cols-1 md:grid-cols-5 gap-2.5 text-xs items-end"
          >
            <input
              value={customCode}
              onChange={(e) => setCustomCode(e.target.value)}
              placeholder="رمز (مثال: FAWRY_EG) *"
              className="px-3 py-2 rounded-lg border border-[#172C46]/15 dark:border-white/15 bg-white dark:bg-[#122238] font-mono-tabular"
              dir="ltr"
            />
            <input
              value={customNameAr}
              onChange={(e) => setCustomNameAr(e.target.value)}
              placeholder="الاسم بالعربية *"
              className="px-3 py-2 rounded-lg border border-[#172C46]/15 dark:border-white/15 bg-white dark:bg-[#122238]"
            />
            <input
              value={customNameEn}
              onChange={(e) => setCustomNameEn(e.target.value)}
              placeholder="Name in English *"
              className="px-3 py-2 rounded-lg border border-[#172C46]/15 dark:border-white/15 bg-white dark:bg-[#122238]"
              dir="ltr"
            />
            <select
              value={customCountry}
              onChange={(e) => setCustomCountry(e.target.value as 'PS' | 'EG' | 'INTL')}
              className="px-3 py-2 rounded-lg border border-[#172C46]/15 dark:border-white/15 bg-white dark:bg-[#122238]"
            >
              <option value="PS">فلسطين (PS)</option>
              <option value="EG">مصر (EG)</option>
              <option value="INTL">دولي</option>
            </select>
            <button
              type="submit"
              disabled={savingSecrets}
              className="py-2 px-4 rounded-lg bg-[#172C46] text-white font-bold"
            >
              إضافة للدليل
            </button>
          </form>
        )}
      </div>

      {/* Selected Provider & 15-Field Vault */}
      {selectedProvider && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-5 space-y-4 text-xs">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="font-mono-tabular text-[#C6A66B] font-bold">
                  {selectedProvider.code} · {selectedProvider.country}
                </div>
                <h3 className="text-base font-extrabold mt-0.5">{selectedProvider.nameAr}</h3>
                <div className="text-[#172C46]/65 dark:text-slate-400">{selectedProvider.nameEn}</div>
              </div>
              <span
                className={`px-2.5 py-1 rounded-lg font-bold font-mono-tabular text-[11px] ${
                  selectedProvider.connectionStatus === 'ACTIVE'
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : selectedProvider.connectionStatus === 'PENDING_APPROVAL'
                    ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                    : 'bg-red-500/15 text-red-700 dark:text-red-300'
                }`}
              >
                {selectedProvider.connectionStatus}
              </span>
            </div>

            <div className="space-y-2">
              <div className="font-bold text-[#172C46]/70 dark:text-slate-300">العملات المدعومة:</div>
              <div className="flex flex-wrap gap-1.5 font-mono-tabular">
                {selectedProvider.supportedCurrencies.map((c) => (
                  <span
                    key={c}
                    className="px-2.5 py-1 rounded-lg bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#172C46]/10 dark:border-white/10 font-bold"
                  >
                    {c}
                  </span>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="font-bold text-[#172C46]/70 dark:text-slate-300">العمليات المتاحة:</div>
              <div className="flex flex-wrap gap-1.5 font-mono-tabular text-[11px]">
                {selectedProvider.supportedOperations.map((op) => (
                  <span key={op} className="px-2 py-0.5 rounded bg-[#172C46]/8 dark:bg-white/10">
                    {op}
                  </span>
                ))}
              </div>
            </div>

            {selectedProvider.missingRequirements.length > 0 && (
              <div className="p-3 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] space-y-1">
                <div className="font-bold text-amber-700 dark:text-amber-300">المتطلبات المتبقية للتفعيل:</div>
                {selectedProvider.missingRequirements.map((req, idx) => (
                  <div key={idx} className="text-[11px]">• {req}</div>
                ))}
              </div>
            )}

            <p className="text-[#172C46]/70 dark:text-slate-300 leading-relaxed">{selectedProvider.notesAr}</p>
          </div>

          {/* 15-Field Vault Form */}
          <form
            onSubmit={handleSaveSecrets}
            className="lg:col-span-7 bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-5 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between border-b border-[#172C46]/10 dark:border-white/10 pb-3">
              <div className="flex items-center gap-2 font-bold text-sm">
                <KeyRound className="w-4 h-4 text-[#C6A66B]" />
                خزينة المفاتيح الـ 15 (AES-256-GCM Encrypted Secrets Vault)
              </div>
              <span className="inline-flex items-center gap-1 text-[11px] text-emerald-600 font-bold">
                <Lock className="w-3.5 h-3.5" />
                الخادم فقط
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-96 overflow-y-auto pr-1">
              {ALL_SECRET_FIELDS.map((field) => {
                const existingMeta = selectedProvider.secretMeta?.find((m) => m.key === field);
                const isRequired = selectedProvider.requiredSecretKeys.includes(field);
                return (
                  <div key={field} className="space-y-1">
                    <div className="flex items-center justify-between font-mono-tabular text-[10px]">
                      <span className="font-bold">
                        {field}
                        {isRequired ? ' *' : ''}
                      </span>
                      {existingMeta?.configured ? (
                        <span className="text-emerald-600 font-bold">{existingMeta.maskedPreview}</span>
                      ) : (
                        <span className="text-slate-400">غير معين</span>
                      )}
                    </div>
                    <input
                      type={field.includes('URL') ? 'text' : 'password'}
                      value={secretDrafts[field] || ''}
                      onChange={(e) => setSecretDrafts((prev) => ({ ...prev, [field]: e.target.value }))}
                      placeholder={existingMeta?.configured ? 'محفوظ (أدخل لتدوير القيمة)' : `إدخال ${field}`}
                      className="w-full px-2.5 py-2 rounded-lg border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular text-[11px]"
                      dir="ltr"
                    />
                  </div>
                );
              })}
            </div>

            <button
              type="submit"
              disabled={savingSecrets}
              className="w-full py-2.5 rounded-xl bg-[#172C46] text-white font-bold hover:bg-[#1f3b5c] disabled:opacity-45 flex items-center justify-center gap-2"
            >
              <ShieldCheck className="w-4 h-4 text-[#C6A66B]" />
              {savingSecrets ? 'جاري التشفير...' : `تشفير وحفظ حقول الخزينة لـ ${selectedProvider.code}`}
            </button>
          </form>
        </div>
      )}

      {/* Server Fee Rules + Deposit Review Queue */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-5 space-y-3 text-xs">
          <div className="flex items-center gap-2 font-bold text-sm">
            <Coins className="w-4 h-4 text-[#C6A66B]" />
            قواعد الرسوم الخادمية (Dynamic Server Fee Engine — {feeRules.length})
          </div>
          <div className="space-y-2 max-h-60 overflow-y-auto">
            {feeRules.map((r) => (
              <div
                key={r.ruleId}
                className="p-3 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] flex items-center justify-between gap-2 font-mono-tabular"
              >
                <div>
                  <div className="font-bold">
                    {r.operationType} · {r.currency}
                  </div>
                  <div className="text-[11px] text-[#172C46]/65 dark:text-slate-400">
                    {r.feeType} · fixed={r.fixedMinor} · bps={r.percentBps}
                  </div>
                </div>
                <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-bold">
                  {r.enabled ? 'ACTIVE' : 'OFF'}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-5 space-y-3 text-xs">
          <div className="flex items-center gap-2 font-bold text-sm">
            <Wallet className="w-4 h-4 text-[#C6A66B]" />
            طابور مراجعة طلبات الإيداع ({deposits.length})
          </div>
          {deposits.length === 0 ? (
            <p className="text-[#172C46]/55 dark:text-slate-400">لا توجد طلبات إيداع جديدة للمراجعة.</p>
          ) : (
            <div className="space-y-2 max-h-60 overflow-y-auto">
              {deposits.map((dep) => (
                <div
                  key={dep.depositId}
                  className="p-3 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] flex flex-wrap items-center justify-between gap-2"
                >
                  <div>
                    <div className="font-bold">{dep.customerName}</div>
                    <div className="font-mono-tabular text-[11px] text-[#172C46]/65 dark:text-slate-400">
                      {dep.referenceNumber} · {formatMinorUnits(dep.amountMinor, dep.currency)} · {dep.status}
                    </div>
                  </div>
                  {dep.status === 'PENDING_VERIFICATION' ? (
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleReviewDeposit(dep.depositId, 'APPROVED')}
                        className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-bold"
                      >
                        اعتماد
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleReviewDeposit(dep.depositId, 'REJECTED')}
                        className="px-2.5 py-1 rounded-lg bg-red-600 text-white font-bold"
                      >
                        رفض
                      </button>
                    </div>
                  ) : (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Supported Currencies Reference */}
      <div className="text-[11px] text-[#172C46]/60 dark:text-slate-400 font-mono-tabular">
        Supported Currencies Across Providers Hub: {SUPPORTED_CURRENCIES.join(' · ')}
      </div>
    </div>
  );
};
