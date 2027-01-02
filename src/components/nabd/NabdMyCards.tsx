import React, { useState } from 'react';
import {
  CreditCard,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Plus,
  ShoppingBag,
  Unlock,
  Wallet,
  X,
} from 'lucide-react';
import { getAuthHeaders } from '../../lib/firebase';
import { parseApiJson } from '../../lib/httpClient';
import { NABD_VIRTUAL_CARD_ART_URL } from './NabdLogo';

export interface VirtualCardItem {
  id: string;
  currency: 'ILS' | 'USD' | 'JOD' | 'EGP';
  cardHolderName: string;
  maskedPan: string;
  fullPan?: string;
  cvv?: string;
  last4: string;
  expiryMmYy: string;
  balanceMinor: number;
  dailyLimitMinor: number;
  status: 'REQUESTED' | 'ACTIVE' | 'FROZEN' | 'CANCELLED';
}

function fmtCardMoney(minor: number, currency: VirtualCardItem['currency']): string {
  const div = currency === 'JOD' ? 1000 : 100;
  const dec = currency === 'JOD' ? 3 : 2;
  return `${(minor / div).toLocaleString('en-US', {
    minimumFractionDigits: dec,
    maximumFractionDigits: dec,
  })} ${currency}`;
}

function formatPanGroups(pan: string): string {
  return pan.replace(/(.{4})/g, '$1 ').trim();
}

export const NabdMyCards: React.FC<{
  cards: VirtualCardItem[];
  lang: 'ar' | 'en';
  onRefresh: () => Promise<void>;
  onNotice: (kind: 'success' | 'error', text: string) => void;
}> = ({ cards, lang, onRefresh, onNotice }) => {
  const isAr = lang === 'ar';
  const [revealedMap, setRevealedMap] = useState<Record<string, { fullPan: string; cvv: string }>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [requestCurrency, setRequestCurrency] = useState<'ILS' | 'USD' | 'JOD' | 'EGP'>('USD');
  const [requesting, setRequesting] = useState(false);

  // Modal state for top-up or purchase
  const [modalMode, setModalMode] = useState<{ kind: 'topup' | 'purchase'; card: VirtualCardItem } | null>(null);
  const [modalAmount, setModalAmount] = useState('');
  const [merchantName, setMerchantName] = useState('');
  const [submittingModal, setSubmittingModal] = useState(false);

  const handleRequestCard = async () => {
    setRequesting(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/nabd/v2/me/cards/request', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ currency: requestCurrency }),
      });
      await parseApiJson(res);
      onNotice('success', `تم إرسال طلب إصدار بطاقة نبض كاش بعملة ${requestCurrency} للشركة للمراجعة والاعتماد.`);
      await onRefresh();
    } catch (err) {
      onNotice('error', err instanceof Error ? err.message : 'تعذر إرسال طلب البطاقة.');
    } finally {
      setRequesting(false);
    }
  };

  const handleRevealToggle = async (card: VirtualCardItem) => {
    if (revealedMap[card.id]) {
      setRevealedMap((prev) => {
        const next = { ...prev };
        delete next[card.id];
        return next;
      });
      return;
    }
    setBusyId(card.id);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/nabd/v2/me/cards?reveal=true', { headers });
      const data = await parseApiJson<{ cards?: VirtualCardItem[] }>(res);
      const found = data.cards?.find((c) => c.id === card.id);
      if (found?.fullPan && found?.cvv) {
        setRevealedMap((prev) => ({
          ...prev,
          [card.id]: { fullPan: found.fullPan!, cvv: found.cvv! },
        }));
      }
    } catch (err) {
      onNotice('error', err instanceof Error ? err.message : 'تعذر كشف بيانات البطاقة.');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleFreeze = async (card: VirtualCardItem) => {
    setBusyId(card.id);
    const nextStatus = card.status === 'FROZEN' ? 'ACTIVE' : 'FROZEN';
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/nabd/v2/me/cards/${card.id}/toggle`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus }),
      });
      await parseApiJson(res);
      onNotice('success', nextStatus === 'FROZEN' ? 'تم إيقاف البطاقة مؤقتاً بنجاح.' : 'تم إعادة تفعيل البطاقة بنجاح.');
      await onRefresh();
    } catch (err) {
      onNotice('error', err instanceof Error ? err.message : 'تعذر تحديث حالة البطاقة.');
    } finally {
      setBusyId(null);
    }
  };

  const handleModalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modalMode) return;
    const amt = Number(modalAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      onNotice('error', 'يرجى إدخال مبلغ صحيح أكبر من صفر.');
      return;
    }
    setSubmittingModal(true);
    try {
      const headers = await getAuthHeaders();
      const url =
        modalMode.kind === 'topup'
          ? `/api/nabd/v2/me/cards/${modalMode.card.id}/topup`
          : `/api/nabd/v2/me/cards/${modalMode.card.id}/purchase`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amount: amt,
          ...(modalMode.kind === 'purchase' ? { merchantName: merchantName.trim() || 'متجر إلكتروني' } : {}),
        }),
      });
      await parseApiJson(res);
      onNotice(
        'success',
        modalMode.kind === 'topup'
          ? 'تم شحن البطاقة من رصيد محفظتك بنجاح.'
          : 'تمت عملية الشراء عبر بطاقة نبض كاش بنجاح.'
      );
      setModalMode(null);
      setModalAmount('');
      setMerchantName('');
      await onRefresh();
    } catch (err) {
      onNotice('error', err instanceof Error ? err.message : 'فشلت العملية.');
    } finally {
      setSubmittingModal(false);
    }
  };

  const statusMeta: Record<VirtualCardItem['status'], { labelAr: string; cls: string }> = {
    REQUESTED: { labelAr: 'بانتظار اعتماد الشركة', cls: 'bg-amber-500/90 text-white' },
    ACTIVE: { labelAr: 'فعّالة', cls: 'bg-emerald-500/90 text-white' },
    FROZEN: { labelAr: 'موقوفة مؤقتاً', cls: 'bg-red-500/90 text-white' },
    CANCELLED: { labelAr: 'ملغاة', cls: 'bg-slate-500 text-white' },
  };

  return (
    <div className="space-y-5">
      {/* Header + Request New Card from Company */}
      <div className="rounded-3xl bg-white dark:bg-[#1E1642] border border-[#E5E7EB] dark:border-purple-400/20 p-5 flex flex-wrap items-center justify-between gap-4 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-[#6D28D9] to-[#0EA5E9] text-white flex items-center justify-center shrink-0">
            <CreditCard className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-base font-extrabold text-[#2E1065] dark:text-white">
              {isAr ? 'بطاقاتي الافتراضية متعددة العملات' : 'My Multi-Currency Virtual Cards'}
            </h3>
            <p className="text-xs text-[#64748B] dark:text-slate-300">
              {isAr
                ? 'اطلب بطاقة لكل عملة (ILS / USD / JOD / EGP)، اشحنها من المحفظة، اشترِ بها، أو جمّدها فوراً.'
                : 'Request, top up, spend, or freeze cards per currency.'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <select
            value={requestCurrency}
            onChange={(e) => setRequestCurrency(e.target.value as typeof requestCurrency)}
            className="min-h-[42px] px-3 rounded-xl border border-[#E5E7EB] dark:border-purple-400/20 bg-[#F7FAFC] dark:bg-[#0F0A29] text-xs font-bold"
          >
            <option value="ILS">بطاقة شيكل (ILS)</option>
            <option value="USD">بطاقة دولار (USD)</option>
            <option value="JOD">بطاقة دينار (JOD)</option>
            <option value="EGP">بطاقة جنيه (EGP)</option>
          </select>
          <button
            type="button"
            disabled={requesting}
            onClick={handleRequestCard}
            className="min-h-[42px] px-4 rounded-xl bg-gradient-to-l from-[#6D28D9] to-[#0EA5E9] text-white text-xs font-extrabold inline-flex items-center gap-1.5 disabled:opacity-60 shadow-sm whitespace-nowrap"
          >
            {requesting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
            <span>{isAr ? 'طلب بطاقة من الشركة' : 'Request Card'}</span>
          </button>
        </div>
      </div>

      {/* Cards Deck */}
      {cards.length === 0 ? (
        <div className="rounded-3xl bg-white dark:bg-[#1E1642] border border-dashed border-purple-300 dark:border-purple-400/30 p-10 text-center space-y-3">
          <img
            src={NABD_VIRTUAL_CARD_ART_URL}
            alt="بطاقة نبض كاش"
            className="w-64 mx-auto rounded-2xl shadow-lg opacity-90"
          />
          <p className="text-sm font-extrabold text-[#2E1065] dark:text-white">
            {isAr ? 'لا توجد بطاقات افتراضية صادرة بعد' : 'No virtual cards yet'}
          </p>
          <p className="text-xs text-[#64748B] dark:text-slate-300">
            {isAr
              ? 'اختر العملة بالأعلى واضغط «طلب بطاقة من الشركة» لإصدار بطاقتك الأولى.'
              : 'Pick a currency above and request your first card.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {cards.map((card) => {
            const revealed = revealedMap[card.id];
            const st = statusMeta[card.status];
            const isBusy = busyId === card.id;
            return (
              <div
                key={card.id}
                className="rounded-3xl bg-white dark:bg-[#1E1642] border border-[#E5E7EB] dark:border-purple-400/20 p-4 shadow-sm space-y-4"
              >
                {/* Realistic Card Visual with Official Artwork */}
                <div className="relative rounded-2xl overflow-hidden shadow-lg aspect-[1.6/1] bg-[#1E1B4B] text-white">
                  <img
                    src={NABD_VIRTUAL_CARD_ART_URL}
                    alt="NABD CASH Card"
                    className={`absolute inset-0 w-full h-full object-cover ${
                      card.status === 'FROZEN' ? 'grayscale opacity-70' : ''
                    }`}
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#0F0A29]/90 via-[#0F0A29]/30 to-transparent p-4 flex flex-col justify-between">
                    <div className="flex items-center justify-between gap-2">
                      <span className="px-2.5 py-1 rounded-lg bg-black/40 backdrop-blur-sm text-[11px] font-extrabold font-mono-tabular">
                        {card.currency}
                      </span>
                      <span className={`px-2.5 py-1 rounded-lg text-[10px] font-extrabold ${st.cls}`}>
                        {st.labelAr}
                      </span>
                    </div>

                    <div className="space-y-2">
                      <div className="font-mono-tabular text-base sm:text-lg font-bold tracking-widest drop-shadow">
                        {revealed ? formatPanGroups(revealed.fullPan) : card.maskedPan}
                      </div>
                      <div className="flex items-end justify-between text-[11px]">
                        <div>
                          <div className="text-purple-100/80 text-[10px]">{card.cardHolderName}</div>
                          <div className="font-mono-tabular font-bold">
                            EXP {card.expiryMmYy} · CVV {revealed ? revealed.cvv : '•••'}
                          </div>
                        </div>
                        <div className="text-end">
                          <div className="text-sky-200 text-[10px]">
                            {isAr ? 'رصيد البطاقة' : 'Balance'}
                          </div>
                          <div className="font-mono-tabular text-sm font-extrabold text-white">
                            {fmtCardMoney(card.balanceMinor, card.currency)}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Card Controls */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs font-bold">
                  <button
                    type="button"
                    disabled={isBusy || card.status === 'REQUESTED'}
                    onClick={() => handleRevealToggle(card)}
                    className="min-h-[40px] rounded-xl bg-purple-50 dark:bg-purple-950/50 text-[#6D28D9] dark:text-purple-200 hover:bg-purple-100 inline-flex items-center justify-center gap-1 disabled:opacity-40"
                  >
                    {revealed ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    <span>{revealed ? (isAr ? 'إخفاء' : 'Hide') : isAr ? 'الرقم' : 'Reveal'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={isBusy || card.status !== 'ACTIVE'}
                    onClick={() => {
                      setModalMode({ kind: 'topup', card });
                      setModalAmount('');
                    }}
                    className="min-h-[40px] rounded-xl bg-sky-50 dark:bg-sky-950/50 text-[#0284C7] dark:text-sky-300 hover:bg-sky-100 inline-flex items-center justify-center gap-1 disabled:opacity-40"
                  >
                    <Wallet className="w-3.5 h-3.5" />
                    <span>{isAr ? 'شحن' : 'Top Up'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={isBusy || card.status !== 'ACTIVE'}
                    onClick={() => {
                      setModalMode({ kind: 'purchase', card });
                      setModalAmount('');
                    }}
                    className="min-h-[40px] rounded-xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 inline-flex items-center justify-center gap-1 disabled:opacity-40"
                  >
                    <ShoppingBag className="w-3.5 h-3.5" />
                    <span>{isAr ? 'شراء' : 'Pay'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={isBusy || card.status === 'REQUESTED' || card.status === 'CANCELLED'}
                    onClick={() => handleToggleFreeze(card)}
                    className={`min-h-[40px] rounded-xl inline-flex items-center justify-center gap-1 disabled:opacity-40 ${
                      card.status === 'FROZEN'
                        ? 'bg-emerald-600 text-white hover:bg-emerald-500'
                        : 'bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-300 hover:bg-red-100'
                    }`}
                  >
                    {card.status === 'FROZEN' ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
                    <span>{card.status === 'FROZEN' ? (isAr ? 'تفعيل' : 'Activate') : isAr ? 'إيقاف' : 'Freeze'}</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Top-up / Purchase Modal */}
      {modalMode && (
        <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleModalSubmit}
            className="w-full max-w-md rounded-3xl bg-white dark:bg-[#1E1642] border border-[#E5E7EB] dark:border-purple-400/20 p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h4 className="text-base font-extrabold text-[#2E1065] dark:text-white">
                {modalMode.kind === 'topup'
                  ? `شحن البطاقة *${modalMode.card.last4} (${modalMode.card.currency})`
                  : `عملية شراء بالبطاقة *${modalMode.card.last4} (${modalMode.card.currency})`}
              </h4>
              <button type="button" onClick={() => setModalMode(null)} className="p-1.5 rounded-xl hover:bg-slate-100 dark:hover:bg-white/10">
                <X className="w-5 h-5" />
              </button>
            </div>

            {modalMode.kind === 'purchase' && (
              <div className="space-y-1">
                <label className="text-xs font-bold">اسم المتجر / الجهة</label>
                <input
                  type="text"
                  value={merchantName}
                  onChange={(e) => setMerchantName(e.target.value)}
                  placeholder="مثال: متجر إلكتروني / اشتراك سحابي"
                  className="w-full min-h-[42px] px-3 rounded-xl border border-[#E5E7EB] dark:border-purple-400/20 bg-[#F7FAFC] dark:bg-[#0F0A29] text-sm"
                />
              </div>
            )}

            <div className="space-y-1">
              <label className="text-xs font-bold">
                المبلغ ({modalMode.card.currency})
              </label>
              <input
                type="number"
                step="any"
                min="0.01"
                required
                value={modalAmount}
                onChange={(e) => setModalAmount(e.target.value)}
                placeholder="0.00"
                className="w-full min-h-[44px] px-3 rounded-xl border border-[#E5E7EB] dark:border-purple-400/20 bg-[#F7FAFC] dark:bg-[#0F0A29] text-base font-mono-tabular font-bold"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setModalMode(null)}
                className="px-4 py-2.5 rounded-xl border border-[#E5E7EB] dark:border-white/15 text-xs font-bold"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={submittingModal}
                className="px-5 py-2.5 rounded-xl bg-gradient-to-l from-[#6D28D9] to-[#0EA5E9] text-white text-xs font-extrabold inline-flex items-center gap-2 disabled:opacity-60"
              >
                {submittingModal && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>{modalMode.kind === 'topup' ? 'تأكيد الشحن' : 'تأكيد الشراء'}</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
