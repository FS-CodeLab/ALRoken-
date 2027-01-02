import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CreditCard,
  PlusCircle,
  RefreshCw,
  ShieldCheck,
  Wallet,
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
import { CustomerAccountDoc } from '../lib/ruknService';

interface DepositOrderDto {
  depositId: string;
  referenceNumber: string;
  channel: 'BANK_TRANSFER' | 'CASH_AGENT' | 'PALPAY_TOPUP' | 'ADMIN_TREASURY';
  currency: Currency;
  amountMinor: number;
  feeMinor: number;
  netCreditMinor: number;
  status: 'PENDING_VERIFICATION' | 'APPROVED' | 'REJECTED';
  proofRef?: string;
  createdAtIso: string;
}

interface DigitalCardDto {
  cardId: string;
  holderName: string;
  currency: Currency;
  maskedIdentifier: string;
  monthlyLimitMinor: number;
  spentMinor: number;
  status: 'EXPERIMENTAL_ACTIVE' | 'FROZEN' | 'ADMIN_ONLY_PENDING';
  issuerDisclaimer: string;
  createdAtIso: string;
}

interface DigitalCardsDepositsPanelProps {
  uid: string;
  account: CustomerAccountDoc;
  isVerified: boolean;
}

export const DigitalCardsDepositsPanel: React.FC<DigitalCardsDepositsPanelProps> = ({
  uid,
  account,
  isVerified,
}) => {
  const [deposits, setDeposits] = useState<DepositOrderDto[]>([]);
  const [cards, setCards] = useState<DigitalCardDto[]>([]);
  const [loading, setLoading] = useState(false);

  // Deposit Form State
  const [channel, setChannel] = useState<DepositOrderDto['channel']>('BANK_TRANSFER');
  const [depCurrency, setDepCurrency] = useState<Currency>('ILS');
  const [depAmount, setDepAmount] = useState('');
  const [depProof, setDepProof] = useState('');
  const [depNotice, setDepNotice] = useState<{ ok: boolean; msg: string } | null>(null);

  // Experimental Card Form State
  const [cardCurrency, setCardCurrency] = useState<Currency>('USD');
  const [cardLimit, setCardLimit] = useState('500');
  const [cardNotice, setCardNotice] = useState<{ ok: boolean; msg: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const headers = await getAuthHeaders();
      const [depRes, cardRes] = await Promise.all([
        fetch('/api/v1/deposits', { headers }),
        fetch('/api/v1/digital-cards', { headers }),
      ]);
      const depJson = await parseApiJson(depRes, 'تعذر جلب طلبات الإيداع').catch(() => null);
      const cardJson = await parseApiJson(cardRes, 'تعذر جلب البطاقات').catch(() => null);
      if (depRes.ok && Array.isArray(depJson?.deposits)) setDeposits(depJson.deposits);
      if (cardRes.ok && Array.isArray(cardJson?.cards)) setCards(cardJson.cards);
    } finally {
      setLoading(false);
    }
  }, [uid]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleSubmitDeposit = async (e: React.FormEvent) => {
    e.preventDefault();
    setDepNotice(null);
    let amountMinor = 0;
    try {
      amountMinor = toMinorUnits(depAmount, depCurrency);
    } catch (err) {
      setDepNotice({ ok: false, msg: err instanceof Error ? err.message : 'أدخل مبلغ إيداع صحيح' });
      return;
    }

    setBusy(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/v1/deposits', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          customerName: account.displayName,
          channel,
          currency: depCurrency,
          amountMinor,
          proofRef: depProof.trim() || undefined,
        }),
      });
      const json = await parseApiJson(res, 'تعذر إرسال طلب الإيداع');
      if (!res.ok) throw new Error(json?.error || 'تعذر تسجيل طلب الإيداع');
      setDepNotice({
        ok: true,
        msg: `تم تسجيل طلب الإيداع رقم ${json.deposit.referenceNumber} للمراجعة والاعتماد المالي.`,
      });
      setDepAmount('');
      setDepProof('');
      await loadData();
    } catch (err) {
      setDepNotice({ ok: false, msg: err instanceof Error ? err.message : 'فشل إرسال الطلب' });
    } finally {
      setBusy(false);
    }
  };

  const handleCreateMaskedCard = async (e: React.FormEvent) => {
    e.preventDefault();
    setCardNotice(null);
    let monthlyLimitMinor = 100000;
    try {
      monthlyLimitMinor = toMinorUnits(cardLimit || '500', cardCurrency);
    } catch {
      setCardNotice({ ok: false, msg: 'يرجى إدخال حد شهري صحيح' });
      return;
    }

    setBusy(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/v1/digital-cards', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          holderName: account.displayName,
          currency: cardCurrency,
          monthlyLimitMinor,
        }),
      });
      const json = await parseApiJson(res, 'تعذر إنشاء البطاقة الرقمية التجريبية');
      if (!res.ok) throw new Error(json?.error || 'تعذر إنشاء البطاقة');
      setCardNotice({
        ok: true,
        msg: `تم إصدار معرف البطاقة الرقمية التجريبية المقنّع: ${json.card.maskedIdentifier}`,
      });
      await loadData();
    } catch (err) {
      setCardNotice({ ok: false, msg: err instanceof Error ? err.message : 'فشل إنشاء البطاقة' });
    } finally {
      setBusy(false);
    }
  };

  const handleToggleCard = async (cardId: string) => {
    setBusy(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/v1/digital-cards/${encodeURIComponent(cardId)}/toggle`, {
        method: 'POST',
        headers,
      });
      if (res.ok) await loadData();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6 animate-rukn-enter">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-5">
        <div>
          <h2 className="text-lg font-extrabold text-[#172C46] dark:text-white flex items-center gap-2">
            <Wallet className="w-5 h-5 text-[#C6A66B]" />
            طلبات الشحن والإيداع والبطاقات الرقمية المقنّعة
          </h2>
          <p className="text-xs text-[#172C46]/65 dark:text-slate-400 mt-1">
            تقديم طلبات الإيداع الرسمية متعددة العملات (ILS · USD · JOD · EGP) وإدارة البطاقات الرقمية التجريبية المقفلة.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadData()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 text-xs font-bold hover:border-[#C6A66B]"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-[#C6A66B] ${loading ? 'animate-spin' : ''}`} />
          تحديث السجل
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* 1. Unified Deposit Orders */}
        <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-[#172C46]/10 dark:border-white/10 pb-3">
            <h3 className="text-base font-bold text-[#172C46] dark:text-white flex items-center gap-2">
              <PlusCircle className="w-4 h-4 text-[#C6A66B]" />
              طلب إيداع / تغذية محفظة جديد
            </h3>
            <span className="text-[11px] font-bold text-emerald-600">عمولة 0.00</span>
          </div>

          {!isVerified ? (
            <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/25 text-xs text-amber-800 dark:text-amber-200">
              يتطلب إيداع الرصيد عبر القنوات الموثقة استكمال توثيق الحساب KYC أولاً.
            </div>
          ) : (
            <form onSubmit={handleSubmitDeposit} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">قناة الإيداع</label>
                  <select
                    value={channel}
                    onChange={(e) => setChannel(e.target.value as DepositOrderDto['channel'])}
                    className="w-full px-3 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs font-semibold"
                  >
                    <option value="BANK_TRANSFER">حوالة بنكية رسمية</option>
                    <option value="CASH_AGENT">إيداع عبر وكيل نقدي</option>
                    <option value="PALPAY_TOPUP">تغذية عبر PalPay</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">العملة</label>
                  <select
                    value={depCurrency}
                    onChange={(e) => setDepCurrency(e.target.value as Currency)}
                    className="w-full px-3 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs font-mono-tabular"
                  >
                    {SUPPORTED_CURRENCIES.map((c) => (
                      <option key={c} value={c}>
                        {c} ({CURRENCY_METADATA[c].symbol})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">مبلغ الإيداع</label>
                  <input
                    value={depAmount}
                    onChange={(e) => setDepAmount(e.target.value)}
                    placeholder="مثال: 500"
                    className="w-full px-3 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm font-mono-tabular"
                    dir="ltr"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">رقم المرجع / الإيصال (اختياري)</label>
                  <input
                    value={depProof}
                    onChange={(e) => setDepProof(e.target.value)}
                    placeholder="مثال: BNK-2026-881"
                    className="w-full px-3 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs font-mono-tabular"
                    dir="ltr"
                  />
                </div>
              </div>

              {depNotice && (
                <div
                  className={`p-3 rounded-xl text-xs font-semibold ${
                    depNotice.ok ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'bg-red-500/10 text-red-600'
                  }`}
                >
                  {depNotice.msg}
                </div>
              )}

              <button
                type="submit"
                disabled={busy || !depAmount.trim()}
                className="w-full py-2.5 rounded-xl bg-[#172C46] text-white text-xs font-bold hover:bg-[#1f3b5c] disabled:opacity-45"
              >
                إرسال طلب الإيداع للمراجعة المالية
              </button>
            </form>
          )}

          <div className="pt-3 border-t border-[#172C46]/10 dark:border-white/10 space-y-2 max-h-60 overflow-y-auto">
            <div className="text-xs font-bold text-[#172C46]/70 dark:text-slate-300">
              سجل طلبات الإيداع ({deposits.length})
            </div>
            {deposits.length === 0 ? (
              <p className="text-xs text-[#172C46]/55 dark:text-slate-400">لا توجد طلبات إيداع مسجلة.</p>
            ) : (
              deposits.map((d) => (
                <div
                  key={d.depositId}
                  className="p-3 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#172C46]/10 dark:border-white/10 flex items-center justify-between gap-2 text-xs"
                >
                  <div>
                    <div className="font-bold font-mono-tabular">
                      {d.referenceNumber} · {formatMinorUnits(d.amountMinor, d.currency)}
                    </div>
                    <div className="text-[11px] text-[#172C46]/60 dark:text-slate-400">
                      {d.channel} {d.proofRef ? `· مرجع: ${d.proofRef}` : ''}
                    </div>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                      d.status === 'APPROVED'
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : d.status === 'REJECTED'
                        ? 'bg-red-500/15 text-red-700 dark:text-red-300'
                        : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                    }`}
                  >
                    {d.status}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

        {/* 2. Experimental Masked Digital Cards */}
        <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-[#172C46]/10 dark:border-white/10 pb-3">
            <h3 className="text-base font-bold text-[#172C46] dark:text-white flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-[#C6A66B]" />
              RUKN DIGITAL CARDS (بطاقات رقمية مقنّعة تجريبية)
            </h3>
            <span className="text-[11px] font-bold text-amber-600 dark:text-amber-300">تجريبي داخلي</span>
          </div>

          <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/25 text-[11px] text-amber-800 dark:text-amber-200 flex items-start gap-2 leading-relaxed">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              هذا القسم للبطاقات الرقمية الداخلية المقنّعة فقط ولا يصدر أرقام بطاقات ائتمانية حقيقية (PAN / CVV) قبل توقيع اتفاقية مُصدر بطاقات معتمد (Visa / Mastercard Bin Sponsor).
            </span>
          </div>

          <form onSubmit={handleCreateMaskedCard} className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-end">
            <div>
              <label className="block text-xs font-semibold mb-1">عملة البطاقة</label>
              <select
                value={cardCurrency}
                onChange={(e) => setCardCurrency(e.target.value as Currency)}
                className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs font-mono-tabular"
              >
                {SUPPORTED_CURRENCIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">السقف الشهري</label>
              <input
                value={cardLimit}
                onChange={(e) => setCardLimit(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs font-mono-tabular"
                dir="ltr"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="py-2.5 px-3 rounded-xl bg-[#C6A66B] text-[#172C46] text-xs font-bold hover:bg-[#b59457] disabled:opacity-45"
            >
              إصدار معرف مقنّع
            </button>
          </form>

          {cardNotice && (
            <div
              className={`p-3 rounded-xl text-xs font-semibold ${
                cardNotice.ok ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'bg-red-500/10 text-red-600'
              }`}
            >
              {cardNotice.msg}
            </div>
          )}

          <div className="space-y-2.5 pt-2">
            {cards.length === 0 ? (
              <p className="text-xs text-[#172C46]/55 dark:text-slate-400">
                لا توجد بطاقات رقمية مقنّعة مصدرة حتى الآن.
              </p>
            ) : (
              cards.map((card) => (
                <div
                  key={card.cardId}
                  className="p-4 rounded-xl bg-gradient-to-l from-[#172C46] to-[#0F1E32] text-white border border-[#C6A66B]/30 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-mono-tabular font-extrabold text-[#DFC690]" dir="ltr">
                      {card.maskedIdentifier}
                    </span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleToggleCard(card.cardId)}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-bold ${
                        card.status === 'FROZEN'
                          ? 'bg-emerald-500 text-white'
                          : 'bg-white/15 text-white hover:bg-white/25'
                      }`}
                    >
                      {card.status === 'FROZEN' ? 'إلغاء التجميد' : 'تجميد البطاقة'}
                    </button>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-slate-300">
                    <span>{card.holderName}</span>
                    <span className="font-mono-tabular">
                      السقف: {formatMinorUnits(card.monthlyLimitMinor, card.currency)} · {card.status}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 text-[10px] text-[#DFC690]/90">
                    <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                    <span>{card.issuerDisclaimer}</span>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
