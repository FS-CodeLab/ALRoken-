import React, { useCallback, useEffect, useState } from 'react';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import {
  ArrowLeftRight,
  CheckCircle2,
  History,
  RefreshCw,
  Save,
  TrendingUp,
} from 'lucide-react';
import { Currency, formatMinorUnits } from '../../lib/ledgerEngine';
import { db, getAuthHeaders } from '../../lib/firebase';
import { parseApiJson } from '../../lib/httpClient';
import { SystemConfigDoc } from '../../lib/ruknService';

interface FxRateHistoryRow {
  updatedAtIso: string;
  updatedBy: string;
  buyRate: number;
  sellRate: number;
  marketRefRate: number;
  spreadBps: number;
  feeMinor: number;
  source: string;
  reason?: string;
}

interface AdminFxPairRow {
  pairId: string;
  baseCurrency: Currency;
  quoteCurrency: Currency;
  buyRate: number;
  sellRate: number;
  marketRefRate: number;
  spreadBps: number;
  feeMinor: number;
  source: 'CENTRAL_TREASURY' | 'MARKET_FEED' | 'ADMIN_OVERRIDE';
  enabled: boolean;
  updatedBy: string;
  updatedAtIso: string;
  history: FxRateHistoryRow[];
}

interface FxExecutionRow {
  conversionId: string;
  quoteId: string;
  referenceNumber: string;
  uid: string;
  fromCurrency: Currency;
  toCurrency: Currency;
  sourceDebitMinor: number;
  targetCreditMinor: number;
  appliedRate: number;
  executedAtIso: string;
}

interface FxAdminConsoleProps {
  adminEmail: string;
  sysConfig: SystemConfigDoc;
  onNotice: (n: { ok: boolean; msg: string }) => void;
}

export const FxAdminConsole: React.FC<FxAdminConsoleProps> = ({
  adminEmail,
  sysConfig,
  onNotice,
}) => {
  const [pairs, setPairs] = useState<AdminFxPairRow[]>([]);
  const [executions, setExecutions] = useState<FxExecutionRow[]>([]);
  const [loading, setLoading] = useState(false);

  const [selectedPairId, setSelectedPairId] = useState<string>('USD_EGP');
  const [buyRateInput, setBuyRateInput] = useState('');
  const [sellRateInput, setSellRateInput] = useState('');
  const [marketRefInput, setMarketRefInput] = useState('');
  const [spreadInput, setSpreadInput] = useState('50');
  const [reasonInput, setReasonInput] = useState('تحديث السعر المعتمد من الخزينة');
  const [egpToIlsInput, setEgpToIlsInput] = useState(String(sysConfig.fxEgpToIls ?? 0.072));
  const [saving, setSaving] = useState(false);

  const loadPairs = useCallback(async () => {
    setLoading(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/admin/fx/pairs', { headers });
      const data = await parseApiJson(res, 'تعذر تحميل أسعار الصرف الإدارية');
      if (res.ok && Array.isArray(data.pairs)) {
        setPairs(data.pairs);
        setExecutions(Array.isArray(data.recentExecutions) ? data.recentExecutions : []);
        const current = data.pairs.find((p: AdminFxPairRow) => p.pairId === selectedPairId) || data.pairs[0];
        if (current) {
          setSelectedPairId(current.pairId);
          setBuyRateInput(String(current.buyRate));
          setSellRateInput(String(current.sellRate));
          setMarketRefInput(String(current.marketRefRate));
          setSpreadInput(String(current.spreadBps));
        }
      }
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'فشل قراءة أزواج الصرف' });
    } finally {
      setLoading(false);
    }
  }, [onNotice, selectedPairId]);

  useEffect(() => {
    void loadPairs();
  }, []);

  useEffect(() => {
    setEgpToIlsInput(String(sysConfig.fxEgpToIls ?? 0.072));
  }, [sysConfig.fxEgpToIls]);

  const activePair = pairs.find((p) => p.pairId === selectedPairId) || null;

  const handleSelectPair = (pair: AdminFxPairRow) => {
    setSelectedPairId(pair.pairId);
    setBuyRateInput(String(pair.buyRate));
    setSellRateInput(String(pair.sellRate));
    setMarketRefInput(String(pair.marketRefRate));
    setSpreadInput(String(pair.spreadBps));
  };

  const handleSavePair = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePair) return;
    setSaving(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/admin/fx/pairs/${encodeURIComponent(activePair.pairId)}`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          buyRate: Number(buyRateInput),
          sellRate: Number(sellRateInput),
          marketRefRate: Number(marketRefInput),
          spreadBps: Number(spreadInput),
          source: 'ADMIN_OVERRIDE',
          reason: reasonInput.trim() || 'تعديل إداري',
        }),
      });
      const json = await parseApiJson(res, 'فشل تحديث زوج الصرف');
      if (!res.ok) throw new Error(json?.error || 'فشل تحديث السعر');
      onNotice({ ok: true, msg: `تم اعتماد تحديث سعر الزوج ${activePair.pairId} بنجاح` });
      await loadPairs();
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'خطأ في حفظ السعر' });
    } finally {
      setSaving(false);
    }
  };

  const handleTogglePair = async (pair: AdminFxPairRow) => {
    setSaving(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/admin/fx/pairs/${encodeURIComponent(pair.pairId)}`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          enabled: !pair.enabled,
          reason: pair.enabled ? 'تعطيل مؤقت للزوج' : 'تفعيل الزوج',
        }),
      });
      if (res.ok) {
        onNotice({ ok: true, msg: `تم ${!pair.enabled ? 'تفعيل' : 'إيقاف'} الزوج ${pair.pairId}` });
        await loadPairs();
      }
    } finally {
      setSaving(false);
    }
  };

  const handleSyncEgpBaseRate = async () => {
    const num = Number(egpToIlsInput);
    if (!(num > 0 && num <= 5)) {
      onNotice({ ok: false, msg: 'يرجى إدخال سعر صرف صالح للجنيه المصري مقابل الشيكل' });
      return;
    }
    setSaving(true);
    try {
      await updateDoc(doc(db, 'system_config', 'global'), {
        fxEgpToIls: num,
        updatedBy: adminEmail,
        updatedAt: serverTimestamp(),
      });
      onNotice({ ok: true, msg: `تم حفظ سعر الصرف المرجعي 1 EGP = ${num} ILS في القاعدة المركزية` });
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'فشل التحديث' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6 animate-rukn-enter">
      {/* Header */}
      <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-extrabold text-[#172C46] dark:text-white flex items-center gap-2">
            <ArrowLeftRight className="w-5 h-5 text-[#C6A66B]" />
            إدارة أسعار الصرف المركزية – 12 زوجاً (ILS · USD · JOD · EGP)
          </h2>
          <p className="text-xs text-[#172C46]/65 dark:text-slate-400 mt-1">
            تحكم إداري مباشر بأسعار الشراء والبيع والهامش مع سجل تغييرات مؤرخ لكل زوج.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2 bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#172C46]/15 dark:border-white/15 rounded-xl px-3 py-1.5 text-xs">
            <span className="font-semibold">مرجع 1 EGP ← ILS:</span>
            <input
              value={egpToIlsInput}
              onChange={(e) => setEgpToIlsInput(e.target.value)}
              className="w-20 px-2 py-1 rounded bg-white dark:bg-[#122238] border border-[#172C46]/15 dark:border-white/15 font-mono-tabular text-xs"
              dir="ltr"
            />
            <button
              type="button"
              disabled={saving}
              onClick={handleSyncEgpBaseRate}
              className="px-2.5 py-1 rounded-lg bg-[#172C46] text-white font-bold text-[11px]"
            >
              حفظ
            </button>
          </div>
          <button
            type="button"
            onClick={() => void loadPairs()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#C6A66B]/45 text-xs font-bold"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#C6A66B] ${loading ? 'animate-spin' : ''}`} />
            تحديث
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* 12 Pairs Matrix */}
        <div className="lg:col-span-7 bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-5 space-y-3">
          <h3 className="text-sm font-bold flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-[#C6A66B]" />
            أزواج العملات الـ 12 المعتمدة
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
            {pairs.map((pair) => {
              const sel = pair.pairId === selectedPairId;
              return (
                <div
                  key={pair.pairId}
                  onClick={() => handleSelectPair(pair)}
                  className={`cursor-pointer p-3.5 rounded-xl border transition-colors ${
                    sel
                      ? 'border-[#C6A66B] bg-[#C6A66B]/10'
                      : 'border-[#172C46]/10 dark:border-white/10 bg-[#F8F7F3] dark:bg-[#0B1523] hover:border-[#C6A66B]/50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono-tabular font-extrabold text-sm" dir="ltr">
                      {pair.baseCurrency} / {pair.quoteCurrency}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleTogglePair(pair);
                      }}
                      className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                        pair.enabled ? 'bg-emerald-600 text-white' : 'bg-slate-500 text-white'
                      }`}
                    >
                      {pair.enabled ? 'نشط' : 'معطل'}
                    </button>
                  </div>
                  <div className="grid grid-cols-3 gap-1 mt-2 font-mono-tabular text-[11px]" dir="ltr">
                    <div>Buy: {pair.buyRate}</div>
                    <div>Sell: {pair.sellRate}</div>
                    <div>Ref: {pair.marketRefRate}</div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Pair Editor + History */}
        <div className="lg:col-span-5 space-y-4">
          {activePair && (
            <form
              onSubmit={handleSavePair}
              className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-5 space-y-3.5 text-xs"
            >
              <div className="flex items-center justify-between border-b border-[#172C46]/10 dark:border-white/10 pb-2.5">
                <span className="text-sm font-extrabold font-mono-tabular">تعديل الزوج: {activePair.pairId}</span>
                <span className="text-[11px] text-[#C6A66B] font-bold">{activePair.source}</span>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">سعر التنفيذ (Buy Rate)</label>
                  <input
                    value={buyRateInput}
                    onChange={(e) => setBuyRateInput(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular"
                    dir="ltr"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">السعر المقابل (Sell Rate)</label>
                  <input
                    value={sellRateInput}
                    onChange={(e) => setSellRateInput(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular"
                    dir="ltr"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">السعر المرجعي (Market Ref)</label>
                  <input
                    value={marketRefInput}
                    onChange={(e) => setMarketRefInput(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular"
                    dir="ltr"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">الهامش (Spread bps)</label>
                  <input
                    value={spreadInput}
                    onChange={(e) => setSpreadInput(e.target.value.replace(/\D/g, ''))}
                    className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular"
                    dir="ltr"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold mb-1">سبب التعديل (Audit Trail)</label>
                <input
                  value={reasonInput}
                  onChange={(e) => setReasonInput(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523]"
                />
              </div>

              <button
                type="submit"
                disabled={saving}
                className="w-full py-2.5 rounded-xl bg-[#172C46] text-white font-bold flex items-center justify-center gap-2 hover:bg-[#1f3b5c] disabled:opacity-50"
              >
                <Save className="w-4 h-4 text-[#C6A66B]" />
                اعتماد سعر {activePair.pairId}
              </button>

              {activePair.history && activePair.history.length > 0 && (
                <div className="pt-3 border-t border-[#172C46]/10 dark:border-white/10 space-y-2 max-h-44 overflow-y-auto">
                  <div className="font-bold flex items-center gap-1.5 text-[#172C46]/70 dark:text-slate-300">
                    <History className="w-3.5 h-3.5 text-[#C6A66B]" />
                    سجل التعديلات التاريخية ({activePair.history.length})
                  </div>
                  {activePair.history.slice(0, 6).map((h, i) => (
                    <div key={i} className="p-2.5 rounded-lg bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular text-[11px]">
                      <div className="flex justify-between font-bold">
                        <span>Buy {h.buyRate} · Ref {h.marketRefRate}</span>
                        <span>{h.spreadBps} bps</span>
                      </div>
                      <div className="font-sans text-[#172C46]/65 dark:text-slate-400">
                        {h.updatedBy} · {h.reason || h.source}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </form>
          )}
        </div>
      </div>

      {/* Recent Server FX Executions */}
      {executions.length > 0 && (
        <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-5 space-y-3">
          <h3 className="text-sm font-bold flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            أحدث عمليات الصرف المنفذة عبر الخادم ({executions.length})
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead>
                <tr className="border-b border-[#172C46]/15 dark:border-white/15 text-[#172C46]/60 dark:text-slate-400">
                  <th className="py-2 px-3">المرجع</th>
                  <th className="py-2 px-3">من</th>
                  <th className="py-2 px-3">إلى</th>
                  <th className="py-2 px-3">السعر</th>
                  <th className="py-2 px-3">الوقت</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#172C46]/10 dark:divide-white/10 font-mono-tabular">
                {executions.slice(0, 12).map((ex) => (
                  <tr key={ex.conversionId}>
                    <td className="py-2 px-3 font-bold">{ex.referenceNumber}</td>
                    <td className="py-2 px-3">{formatMinorUnits(ex.sourceDebitMinor, ex.fromCurrency)}</td>
                    <td className="py-2 px-3 text-emerald-600 font-bold">
                      {formatMinorUnits(ex.targetCreditMinor, ex.toCurrency)}
                    </td>
                    <td className="py-2 px-3">{ex.appliedRate}</td>
                    <td className="py-2 px-3">{ex.executedAtIso.slice(0, 19).replace('T', ' ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
