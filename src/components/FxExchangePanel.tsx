import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Clock,
  RefreshCw,
  ShieldCheck,
  TrendingUp,
} from 'lucide-react';
import {
  CURRENCY_METADATA,
  Currency,
  SUPPORTED_CURRENCIES,
  formatMinorUnits,
  toMinorUnits,
} from '../lib/ledgerEngine';
import { getAuthHeaders } from '../lib/firebase';
import { parseApiJson } from '../lib/httpClient';
import {
  CustomerAccountDoc,
  SystemConfigDoc,
  WalletDoc,
  ensureCitizenFourCurrencyWallets,
  executeFxConversion,
} from '../lib/ruknService';
import { BiometricConfirmGate } from './BiometricAuthControls';

export interface ServerFxPairDto {
  pairId: string;
  baseCurrency: Currency;
  quoteCurrency: Currency;
  buyRate: number;
  sellRate: number;
  marketRefRate: number;
  spreadBps: number;
  feeMinor: number;
  source: string;
  updatedAtIso: string;
  enabled: boolean;
}

interface ServerFxQuoteDto {
  quoteId: string;
  pairId: string;
  fromCurrency: Currency;
  toCurrency: Currency;
  amountMinor: number;
  feeMinor: number;
  totalDebitMinor: number;
  targetCreditMinor: number;
  appliedRate: number;
  marketRefRate: number;
  spreadBps: number;
  spreadRevenueIlsMinor: number;
  rateSnapshot: string;
  createdAtIso: string;
  expiresAtIso: string;
}

interface FxExchangePanelProps {
  uid: string;
  account: CustomerAccountDoc;
  wallets: WalletDoc[];
  sysConfig: SystemConfigDoc;
  isVerified: boolean;
  hideBalances: boolean;
  hasEnrolledBiometric: boolean;
  hasExternalRails: boolean;
  onOpenExternalTransfer: () => void;
  onConfirmedTransaction: (params: {
    txId: string;
    beneficiaryAccountRaw?: string;
    beneficiaryNameFallback?: string;
    channelLabel?: string;
    sourceCurrency?: Currency;
  }) => Promise<void>;
}

export const FxExchangePanel: React.FC<FxExchangePanelProps> = ({
  uid,
  account,
  wallets,
  sysConfig,
  isVerified,
  hideBalances,
  hasEnrolledBiometric,
  hasExternalRails,
  onOpenExternalTransfer,
  onConfirmedTransaction,
}) => {
  const [fromCurrency, setFromCurrency] = useState<Currency>('USD');
  const [toCurrency, setToCurrency] = useState<Currency>('ILS');
  const [amountInput, setAmountInput] = useState('');

  const [pairs, setPairs] = useState<ServerFxPairDto[]>([]);
  const [loadingRates, setLoadingRates] = useState(false);

  const [lockedQuote, setLockedQuote] = useState<ServerFxQuoteDto | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState<number>(0);

  const [pinInput, setPinInput] = useState('');
  const [biometricToken, setBiometricToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; msg: string } | null>(null);

  const loadRates = useCallback(async () => {
    setLoadingRates(true);
    try {
      const res = await fetch('/api/v1/fx/rates');
      const data = await parseApiJson(res, 'تعذر تحميل أسعار الصرف');
      if (res.ok && Array.isArray(data.rates)) {
        setPairs(data.rates);
      }
    } catch {
      // Fallback handled cleanly
    } finally {
      setLoadingRates(false);
    }
  }, []);

  useEffect(() => {
    void loadRates();
  }, [loadRates]);

  useEffect(() => {
    if (!lockedQuote) {
      setSecondsLeft(0);
      return;
    }
    const updateTimer = () => {
      const ms = new Date(lockedQuote.expiresAtIso).getTime() - Date.now();
      setSecondsLeft(Math.max(0, Math.ceil(ms / 1000)));
    };
    updateTimer();
    const t = setInterval(updateTimer, 1000);
    return () => clearInterval(t);
  }, [lockedQuote]);

  useEffect(() => {
    setLockedQuote(null);
    setBiometricToken(null);
  }, [fromCurrency, toCurrency, amountInput]);

  const activePair = useMemo(
    () => pairs.find((p) => p.baseCurrency === fromCurrency && p.quoteCurrency === toCurrency) || null,
    [pairs, fromCurrency, toCurrency]
  );

  const fromWallet = useMemo(
    () => wallets.find((w) => w.currency === fromCurrency) || null,
    [wallets, fromCurrency]
  );

  const maskVal = (v: string) => (hideBalances ? '••••••' : v);

  const handleSwapCurrencies = () => {
    const prevFrom = fromCurrency;
    setFromCurrency(toCurrency);
    setToCurrency(prevFrom);
    setLockedQuote(null);
  };

  const handleSetPercent = (pct: number) => {
    const avail = fromWallet?.personalAvailableMinor || 0;
    if (avail <= 0) return;
    const scale = Math.pow(10, CURRENCY_METADATA[fromCurrency].decimals);
    const chosenMinor = Math.floor((avail * pct) / 100);
    setAmountInput((chosenMinor / scale).toFixed(CURRENCY_METADATA[fromCurrency].decimals));
  };

  const handleRequestLockedQuote = async () => {
    setNotice(null);
    setLockedQuote(null);
    if (fromCurrency === toCurrency) {
      setNotice({ ok: false, msg: 'يرجى اختيار عملتين مختلفتين للصرف.' });
      return;
    }
    let amountMinor = 0;
    try {
      amountMinor = toMinorUnits(amountInput, fromCurrency);
    } catch (err) {
      setNotice({ ok: false, msg: err instanceof Error ? err.message : 'يرجى إدخال مبلغ صحيح' });
      return;
    }

    setQuoting(true);
    try {
      const res = await fetch('/api/v1/fx/quote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fromCurrency,
          toCurrency,
          amountMinor,
          ttlSeconds: 90,
        }),
      });
      const data = await parseApiJson(res, 'تعذر تثبيت عرض سعر الصرف');
      if (!res.ok || !data.quote) {
        throw new Error(data.error || 'تعذر احتساب عرض السعر');
      }
      setLockedQuote(data.quote as ServerFxQuoteDto);
    } catch (err) {
      setNotice({ ok: false, msg: err instanceof Error ? err.message : 'فشل تثبيت سعر الصرف' });
    } finally {
      setQuoting(false);
    }
  };

  const handleExecuteFx = async () => {
    if (busy || !lockedQuote) return;
    if (secondsLeft <= 0) {
      setNotice({ ok: false, msg: 'انتهت صلاحية عرض السعر المؤقت. يرجى تحديث عرض السعر أولاً.' });
      return;
    }
    if (!biometricToken && !/^\d{4,6}$/.test(pinInput.trim())) {
      setNotice({ ok: false, msg: 'يرجى تأكيد العملية بالبصمة / FaceID أو إدخال رمز PIN.' });
      return;
    }

    setBusy(true);
    setNotice(null);
    try {
      // Ensure EGP or target currency wallet exists before running Firestore transaction
      await ensureCitizenFourCurrencyWallets({
        uid,
        accountNumber: account.accountNumber,
        walletNumber: account.walletNumber,
      });

      // Execute atomic Firestore double-entry conversion using exact locked rate
      const ledgerRes = await executeFxConversion({
        uid,
        customerName: account.displayName,
        fromCurrency: lockedQuote.fromCurrency,
        toCurrency: lockedQuote.toCurrency,
        amountMinor: lockedQuote.amountMinor,
        usdToIls: sysConfig.fxUsdToIls ?? 3.65,
        jodToIls: sysConfig.fxJodToIls ?? 5.15,
        egpToIls: sysConfig.fxEgpToIls ?? 0.072,
        pairRateOverride: lockedQuote.appliedRate,
        spreadBps: lockedQuote.spreadBps,
      });

      // Consume server quote lock and record audit execution
      const headers = await getAuthHeaders();
      await fetch('/api/v1/fx/convert', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          quoteId: lockedQuote.quoteId,
          referenceNumber: ledgerRes.referenceNumber,
        }),
      }).catch(() => undefined);

      setNotice({
        ok: true,
        msg: `تم تحويل العملة بنجاح وإضافة ${formatMinorUnits(
          ledgerRes.creditMinor,
          lockedQuote.toCurrency
        )} · مرجع ${ledgerRes.referenceNumber}`,
      });
      setAmountInput('');
      setPinInput('');
      setBiometricToken(null);
      const sourceCurrSnapshot = lockedQuote.fromCurrency;
      const toCurrSnapshot = lockedQuote.toCurrency;
      setLockedQuote(null);

      await onConfirmedTransaction({
        txId: ledgerRes.txId,
        beneficiaryAccountRaw: account.walletNumber,
        beneficiaryNameFallback: `${account.displayName} (${toCurrSnapshot})`,
        channelLabel: `صرف عملات فوري (${sourceCurrSnapshot} ← ${toCurrSnapshot})`,
        sourceCurrency: sourceCurrSnapshot,
      });
    } catch (err) {
      setNotice({ ok: false, msg: err instanceof Error ? err.message : 'فشل تنفيذ عملية الصرف' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto space-y-6 animate-rukn-enter">
      {/* Main Converter Card */}
      <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 md:p-8 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#172C46]/10 dark:border-white/10 pb-4">
          <div>
            <h2 className="text-lg font-extrabold text-[#172C46] dark:text-white flex items-center gap-2">
              <ArrowLeftRight className="w-5 h-5 text-[#C6A66B]" />
              الصرف والتحويل بين العملات – RUKN 12-PAIR FX ENGINE
            </h2>
            <p className="text-xs text-[#172C46]/65 dark:text-slate-400 mt-1">
              صرف فوري بين محافظك الأربع (ILS · USD · JOD · EGP) عبر 12 زوج صرف معتمد وتثبيت وقتي للسعر.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadRates()}
              disabled={loadingRates}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#172C46]/15 dark:border-white/15 text-xs font-semibold hover:border-[#C6A66B]"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-[#C6A66B] ${loadingRates ? 'animate-spin' : ''}`} />
              تحديث الأسعار
            </button>
            {hasExternalRails && (
              <button
                type="button"
                onClick={onOpenExternalTransfer}
                className="px-3 py-1.5 rounded-lg border border-[#C6A66B]/50 text-[11px] font-bold text-[#172C46] dark:text-[#DFC690] hover:bg-[#C6A66B]/15"
              >
                تحويل لمحفظة خارجية
              </button>
            )}
          </div>
        </div>

        {/* 4 Currency Wallets Summary Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {SUPPORTED_CURRENCIES.map((c) => {
            const meta = CURRENCY_METADATA[c];
            const bal = wallets.find((w) => w.currency === c)?.personalAvailableMinor || 0;
            const isSelected = fromCurrency === c;
            return (
              <button
                key={c}
                type="button"
                onClick={() => setFromCurrency(c)}
                className={`rounded-xl border p-3.5 text-right transition-colors ${
                  isSelected
                    ? 'border-[#C6A66B] bg-[#C6A66B]/10 dark:bg-[#C6A66B]/15'
                    : 'border-[#172C46]/10 dark:border-white/10 bg-[#F8F7F3] dark:bg-[#0B1523] hover:border-[#C6A66B]/50'
                }`}
              >
                <div className="flex items-center justify-between text-[11px] font-mono-tabular font-bold text-[#C6A66B]">
                  <span>
                    {c} · {meta.symbol}
                  </span>
                  <span className="font-sans text-[#172C46]/60 dark:text-slate-400">{meta.nameAr}</span>
                </div>
                <div className="text-base font-mono-tabular font-extrabold text-[#172C46] dark:text-white mt-1">
                  {maskVal(formatMinorUnits(bal, c))}
                </div>
              </button>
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
          <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
              <div className="md:col-span-3">
                <label className="block text-xs font-semibold mb-1.5">من عملة</label>
                <select
                  value={fromCurrency}
                  onChange={(e) => setFromCurrency(e.target.value as Currency)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm font-mono-tabular"
                >
                  {SUPPORTED_CURRENCIES.map((c) => (
                    <option key={c} value={c}>
                      {c} — {CURRENCY_METADATA[c].nameAr}
                    </option>
                  ))}
                </select>
              </div>

              <div className="md:col-span-1 flex justify-center">
                <button
                  type="button"
                  onClick={handleSwapCurrencies}
                  title="تبديل العملات"
                  className="p-2.5 rounded-xl border border-[#C6A66B]/45 bg-[#F8F7F3] dark:bg-[#0B1523] text-[#172C46] dark:text-[#DFC690] hover:bg-[#C6A66B]/15"
                >
                  <ArrowLeftRight className="w-4 h-4" />
                </button>
              </div>

              <div className="md:col-span-3">
                <label className="block text-xs font-semibold mb-1.5">إلى عملة</label>
                <select
                  value={toCurrency}
                  onChange={(e) => setToCurrency(e.target.value as Currency)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm font-mono-tabular"
                >
                  {SUPPORTED_CURRENCIES.map((c) => (
                    <option key={c} value={c}>
                      {c} — {CURRENCY_METADATA[c].nameAr}
                    </option>
                  ))}
                </select>
              </div>

              <div className="md:col-span-5">
                <div className="flex items-center justify-between mb-1.5 text-xs">
                  <label className="font-semibold">المبلغ المراد تحويله ({fromCurrency})</label>
                  <div className="flex gap-1.5">
                    {[25, 50, 100].map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => handleSetPercent(pct)}
                        className="px-2 py-0.5 rounded bg-[#172C46]/10 dark:bg-white/10 text-[10px] font-bold font-mono-tabular hover:bg-[#C6A66B]/25"
                      >
                        {pct}%
                      </button>
                    ))}
                  </div>
                </div>
                <div className="flex gap-2">
                  <input
                    value={amountInput}
                    onChange={(e) => setAmountInput(e.target.value)}
                    placeholder={fromCurrency === 'JOD' ? '100.000' : '100.00'}
                    className="flex-1 px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm font-mono-tabular"
                    dir="ltr"
                  />
                  <button
                    type="button"
                    onClick={handleRequestLockedQuote}
                    disabled={quoting || !amountInput.trim() || fromCurrency === toCurrency}
                    className="px-4 py-2.5 rounded-xl bg-[#172C46] text-white text-xs font-bold hover:bg-[#1f3b5c] disabled:opacity-45 whitespace-nowrap"
                  >
                    {quoting ? 'جاري التثبيت...' : 'معاينة وتثبيت السعر'}
                  </button>
                </div>
              </div>
            </div>

            {activePair && !lockedQuote && (
              <div className="p-3 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#172C46]/10 dark:border-white/10 text-xs flex flex-wrap justify-between gap-2 font-mono-tabular">
                <span className="font-sans text-[#172C46]/70 dark:text-slate-300">
                  سعر الزوج الإرشادي ({activePair.pairId}):
                </span>
                <span className="font-bold text-[#172C46] dark:text-[#DFC690]" dir="ltr">
                  1 {activePair.baseCurrency} = {activePair.buyRate} {activePair.quoteCurrency} (Spread: {(activePair.spreadBps / 100).toFixed(2)}%)
                </span>
              </div>
            )}

            {lockedQuote && (
              <div className="p-4 rounded-2xl bg-[#F8F7F3] dark:bg-[#0B1523] border-2 border-[#C6A66B]/45 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#172C46]/10 dark:border-white/10 pb-2.5 text-xs">
                  <span className="font-bold text-[#172C46] dark:text-[#DFC690] flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-emerald-600" />
                    عرض سعر صرف مثبت رسمياً ({lockedQuote.quoteId})
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 font-mono-tabular font-bold ${
                      secondsLeft > 15 ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-600'
                    }`}
                  >
                    <Clock className="w-3.5 h-3.5" />
                    {secondsLeft > 0 ? `صالح لمدة ${secondsLeft} ثانية` : 'انتهت صلاحية السعر'}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs font-mono-tabular">
                  <div className="p-3 rounded-xl bg-white dark:bg-[#122238]">
                    <div className="font-sans text-[#172C46]/60 dark:text-slate-400">سعر الصرف الفعلي</div>
                    <div className="font-bold text-sm mt-0.5" dir="ltr">
                      {lockedQuote.appliedRate}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-white dark:bg-[#122238]">
                    <div className="font-sans text-[#172C46]/60 dark:text-slate-400">هامش الخدمة والعمولة</div>
                    <div className="font-bold text-sm mt-0.5">
                      {formatMinorUnits(lockedQuote.spreadRevenueIlsMinor, 'ILS')}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-white dark:bg-[#122238] border border-[#C6A66B]/40">
                    <div className="font-sans text-[#172C46]/60 dark:text-slate-400">الصافي المُضاف لمحفظتك</div>
                    <div className="font-extrabold text-base text-[#172C46] dark:text-[#DFC690] mt-0.5">
                      {formatMinorUnits(lockedQuote.targetCreditMinor, lockedQuote.toCurrency)}
                    </div>
                  </div>
                </div>

                <BiometricConfirmGate
                  hasEnrolledBiometric={hasEnrolledBiometric}
                  biometricVerifiedToken={biometricToken}
                  pinValue={pinInput}
                  onPinChange={setPinInput}
                  onBiometricSuccess={setBiometricToken}
                  txSummary={`تحويل ${formatMinorUnits(lockedQuote.amountMinor, lockedQuote.fromCurrency)} إلى ${formatMinorUnits(
                    lockedQuote.targetCreditMinor,
                    lockedQuote.toCurrency
                  )}`}
                />

                <button
                  type="button"
                  onClick={handleExecuteFx}
                  disabled={busy || secondsLeft <= 0}
                  className="w-full py-3 rounded-xl bg-[#C6A66B] text-[#172C46] text-sm font-extrabold hover:bg-[#b59457] disabled:opacity-45"
                >
                  {busy ? 'جاري تنفيذ القيد المزدوج...' : 'تنفيذ عملية الصرف الآن'}
                </button>
              </div>
            )}

            {notice && (
              <div
                className={`p-3.5 rounded-xl text-xs font-semibold ${
                  notice.ok
                    ? 'bg-emerald-500/10 border border-emerald-500/25 text-emerald-700 dark:text-emerald-300'
                    : 'bg-red-500/10 border border-red-500/25 text-red-700 dark:text-red-300'
                }`}
              >
                {notice.msg}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Live 12-Pair Exchange Board */}
      <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-[#172C46] dark:text-white flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-[#C6A66B]" />
            لوحة أسعار الصرف المعتمدة (12 زوجاً فورياً)
          </h3>
          <span className="text-[11px] font-mono-tabular text-[#172C46]/60 dark:text-slate-400">
            {pairs.length} أزواج مفعلة
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
          {pairs.map((p) => (
            <button
              key={p.pairId}
              type="button"
              onClick={() => {
                setFromCurrency(p.baseCurrency);
                setToCurrency(p.quoteCurrency);
              }}
              className={`p-3 rounded-xl border text-right transition-colors flex items-center justify-between ${
                fromCurrency === p.baseCurrency && toCurrency === p.quoteCurrency
                  ? 'border-[#C6A66B] bg-[#C6A66B]/10'
                  : 'border-[#172C46]/10 dark:border-white/10 bg-[#F8F7F3] dark:bg-[#0B1523] hover:border-[#C6A66B]/45'
              }`}
            >
              <div>
                <div className="font-mono-tabular font-extrabold text-[#172C46] dark:text-white" dir="ltr">
                  {p.baseCurrency} → {p.quoteCurrency}
                </div>
                <div className="text-[10px] text-[#172C46]/60 dark:text-slate-400">{p.source}</div>
              </div>
              <div className="text-left font-mono-tabular" dir="ltr">
                <div className="font-bold text-[#172C46] dark:text-[#DFC690]">{p.buyRate}</div>
                <div className="text-[10px] text-[#172C46]/55 dark:text-slate-400">ref {p.marketRefRate}</div>
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
