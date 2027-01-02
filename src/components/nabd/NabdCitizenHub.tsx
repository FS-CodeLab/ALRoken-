import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Bell,
  CheckCircle2,
  Coins,
  CreditCard,
  Download,
  Eye,
  EyeOff,
  FileText,
  Gamepad2,
  Gift,
  HandHeart,
  Headphones,
  History,
  Home,
  Loader2,
  Menu,
  MessageSquarePlus,
  Receipt,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Tv,
  Wallet,
  Wifi,
  X,
} from 'lucide-react';
import { getAuthHeaders } from '../../lib/firebase';
import { parseApiJson, parseOptionalApiJson } from '../../lib/httpClient';
import { subscribeToNabdNotifications } from '../../lib/nabdRealtime';
import { NabdCurrencyChart, type ChartCurrency } from './NabdCurrencyChart';
import { NabdLogo } from './NabdLogo';
import { NabdMyCards, type VirtualCardItem } from './NabdMyCards';

interface CatalogCategory {
  id: string;
  slug: string;
  nameAr: string;
  nameEn: string;
  iconName: string;
}

interface CatalogPackage {
  id: string;
  nameAr: string;
  nameEn: string;
  priceMinor: number;
  currency: string;
  purchasable: boolean;
}

interface CatalogService {
  id: string;
  categorySlug: string;
  nameAr: string;
  nameEn: string;
  descriptionAr: string;
  purchasable: boolean;
  minAmountMinor: number;
  packages: CatalogPackage[];
}

interface NabdOrder {
  id: string;
  referenceNo: string;
  serviceNameAr: string;
  packageNameAr: string | null;
  targetIdentifier: string;
  totalMinor: number;
  currency: string;
  status: string;
  publicMessageAr: string;
  createdAt: string;
}

interface NabdNotification {
  id: string;
  titleAr: string;
  bodyAr: string;
  kind: string;
  isRead: boolean;
  createdAt: string;
}

interface NabdTicket {
  id: string;
  ticketNo: string;
  subject: string;
  message: string;
  status: string;
  adminReply: string | null;
  createdAt: string;
}

interface V2Summary {
  citizen: {
    id: string;
    walletNumber: string;
    customerCode: string;
    fullNameQuad: string;
    status: string;
    balancesMinor: Record<ChartCurrency, number>;
    reservedMinor: Record<ChartCurrency, number>;
  };
  cards: VirtualCardItem[];
  activeRestrictions: Array<{
    id: string;
    restrictionType: string;
    citizenSafeMessage: string;
    expiresAt?: string;
  }>;
  notifications: NabdNotification[];
  statements: Array<{
    id: string;
    statementNumber: string;
    verificationCode: string;
    currency: ChartCurrency;
    dateFrom: string;
    dateTo: string;
    closingMinor: number;
    issuedAt: string;
  }>;
  recentTxs: Array<{
    id: string;
    referenceNo: string;
    currency: ChartCurrency;
    direction: 'CREDIT' | 'DEBIT';
    opType: string;
    amountMinor: number;
    feeMinor: number;
    status: string;
    descriptionAr: string;
    createdAt: string;
  }>;
}

const CURRENCY_META: Record<ChartCurrency, { labelAr: string; symbol: string; div: number; dec: number }> = {
  ILS: { labelAr: 'حساب الشيكل', symbol: '₪', div: 100, dec: 2 },
  USD: { labelAr: 'حساب الدولار', symbol: '$', div: 100, dec: 2 },
  JOD: { labelAr: 'حساب الدينار', symbol: 'د.أ', div: 1000, dec: 3 },
  EGP: { labelAr: 'حساب الجنيه', symbol: 'ج.م', div: 100, dec: 2 },
};

const CATEGORY_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  Smartphone, Gamepad2, Gift, Tv, Sparkles, Coins,
};

function fmtMinor(minor: number, currency: ChartCurrency | string = 'USD'): string {
  const c = (['ILS', 'USD', 'JOD', 'EGP'].includes(currency) ? currency : 'USD') as ChartCurrency;
  const meta = CURRENCY_META[c];
  return `${(minor / meta.div).toLocaleString('en-US', {
    minimumFractionDigits: meta.dec,
    maximumFractionDigits: meta.dec,
  })} ${meta.symbol}`;
}

type CitizenView =
  | 'home'
  | 'cards'
  | 'services'
  | 'transfers'
  | 'statements'
  | 'orders'
  | 'notifications'
  | 'support';

export const NabdCitizenHub: React.FC<{
  displayName: string;
  accountNumber: string;
  lang: 'ar' | 'en';
  userId?: string;
  onOpenLegacyTab?: (tab: 'usdt' | 'transfer' | 'fx' | 'statements' | 'security') => void;
}> = ({ displayName, accountNumber, lang, userId, onOpenLegacyTab }) => {
  const isAr = lang === 'ar';
  const [view, setView] = useState<CitizenView>('home');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [showAllServices, setShowAllServices] = useState(false);
  const [activeCurrency, setActiveCurrency] = useState<ChartCurrency>('ILS');
  const [hideBalance, setHideBalance] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [loading, setLoading] = useState(true);
  const [realtimeMode, setRealtimeMode] = useState<'SUPABASE_REALTIME' | 'EXPRESS_SSE' | 'RECONNECTING' | null>(null);
  const [liveToast, setLiveToast] = useState<NabdNotification | null>(null);
  const [notice, setNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const [summary, setSummary] = useState<V2Summary | null>(null);
  const [legacyWalletMinor, setLegacyWalletMinor] = useState(0);
  const [categories, setCategories] = useState<CatalogCategory[]>([]);
  const [services, setServices] = useState<CatalogService[]>([]);
  const [orders, setOrders] = useState<NabdOrder[]>([]);
  const [legacyNotifs, setLegacyNotifs] = useState<NabdNotification[]>([]);
  const [tickets, setTickets] = useState<NabdTicket[]>([]);

  // Order modal
  const [activeService, setActiveService] = useState<CatalogService | null>(null);
  const [selectedPackageId, setSelectedPackageId] = useState('');
  const [targetIdentifier, setTargetIdentifier] = useState('');
  const [submittingOrder, setSubmittingOrder] = useState(false);

  // Zero-fee internal transfer form
  const [trfRecipient, setTrfRecipient] = useState('');
  const [trfAmount, setTrfAmount] = useState('');
  const [trfCurrency, setTrfCurrency] = useState<ChartCurrency>('ILS');
  const [trfNote, setTrfNote] = useState('');
  const [submittingTrf, setSubmittingTrf] = useState(false);

  // Statement generator form
  const [stmtCurrency, setStmtCurrency] = useState<ChartCurrency>('ILS');
  const [stmtFrom, setStmtFrom] = useState(() => new Date(Date.now() - 90 * 86400 * 1000).toISOString().slice(0, 10));
  const [stmtTo, setStmtTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [generatingStmt, setGeneratingStmt] = useState(false);

  // Support ticket
  const [ticketSubject, setTicketSubject] = useState('');
  const [ticketMessage, setTicketMessage] = useState('');
  const [submittingTicket, setSubmittingTicket] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const catRes = await fetch('/api/nabd/catalog');
      const catData = await parseOptionalApiJson<{ categories?: CatalogCategory[]; services?: CatalogService[] }>(catRes);
      if (catData) {
        setCategories(catData.categories || []);
        setServices(catData.services || []);
      }

      const headers = await getAuthHeaders();
      const [sumRes, wRes, oRes, nRes, tRes] = await Promise.all([
        fetch('/api/nabd/v2/me/summary', { headers }),
        fetch('/api/nabd/wallet?currency=USD', { headers }),
        fetch('/api/nabd/orders', { headers }),
        fetch('/api/nabd/notifications', { headers }),
        fetch('/api/nabd/tickets', { headers }),
      ]);
      const sumData = await parseOptionalApiJson<V2Summary>(sumRes);
      const wData = await parseOptionalApiJson<{ wallet?: { availableMinor: number } }>(wRes);
      const oData = await parseOptionalApiJson<{ orders?: NabdOrder[] }>(oRes);
      const nData = await parseOptionalApiJson<{ notifications?: NabdNotification[] }>(nRes);
      const tData = await parseOptionalApiJson<{ tickets?: NabdTicket[] }>(tRes);

      if (sumData?.citizen) setSummary(sumData);
      if (wData?.wallet) setLegacyWalletMinor(wData.wallet.availableMinor);
      if (oData?.orders) setOrders(oData.orders);
      if (nData?.notifications) setLegacyNotifs(nData.notifications);
      if (tData?.tickets) setTickets(tData.tickets);
    } catch {
      // Safe fallback
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Realtime instant notifications (Supabase Realtime + Express SSE fallback)
  useEffect(() => {
    const subUid = userId || summary?.citizen?.id || '';
    if (!subUid) return;
    const unsub = subscribeToNabdNotifications(
      subUid,
      (ev) => {
        const next: NabdNotification = {
          id: ev.id,
          titleAr: ev.titleAr,
          bodyAr: ev.bodyAr,
          kind: ev.kind,
          isRead: false,
          createdAt: ev.createdAt,
        };
        setLiveToast(next);
        window.setTimeout(() => setLiveToast(null), 5500);
        void loadData();
      },
      (mode) => setRealtimeMode(mode)
    );
    return unsub;
  }, [userId, summary?.citizen?.id, loadData]);

  const balancesMinor: Record<ChartCurrency, number> = useMemo(
    () =>
      summary?.citizen?.balancesMinor || {
        ILS: 0,
        USD: legacyWalletMinor,
        JOD: 0,
        EGP: 0,
      },
    [summary, legacyWalletMinor]
  );

  const allNotifications = useMemo(
    () => [...(summary?.notifications || []), ...legacyNotifs].slice(0, 50),
    [summary, legacyNotifs]
  );
  const unreadCount = useMemo(() => allNotifications.filter((n) => !n.isRead).length, [allNotifications]);

  // 14 Official Square Service Buttons (hiding disabled Jawwal Pay / PalPay)
  const citizenServicesGrid = [
    { id: 'manage_trf', label: 'إدارة التحويلات', icon: ArrowLeftRight, action: () => setView('transfers') },
    { id: 'transfers', label: 'التحويلات المالية', icon: Send, action: () => setView('transfers') },
    { id: 'topup', label: 'شحن المحفظة', icon: Wallet, action: () => onOpenLegacyTab?.('usdt') },
    { id: 'bills', label: 'دفع الفواتير', icon: Receipt, action: () => { setSelectedCategory('all'); setView('services'); } },
    { id: 'cards', label: 'بطاقاتي', icon: CreditCard, action: () => setView('cards') },
    { id: 'digital', label: 'خدمات رقمية', icon: Gift, action: () => { setSelectedCategory('all'); setView('services'); } },
    { id: 'games', label: 'شحن الألعاب', icon: Gamepad2, action: () => { setSelectedCategory('gaming'); setView('services'); } },
    { id: 'telecom', label: 'إنترنت واتصالات', icon: Wifi, action: () => { setSelectedCategory('telecom'); setView('services'); } },
    { id: 'ai', label: 'الذكاء الاصطناعي', icon: Sparkles, action: () => { setSelectedCategory('ai_services'); setView('services'); } },
    { id: 'usdt', label: 'خدمات USDT', icon: Coins, action: () => onOpenLegacyTab?.('usdt') },
    { id: 'statement', label: 'كشف الحساب', icon: FileText, action: () => setView('statements') },
    { id: 'aid', label: 'المساعدات المالية', icon: HandHeart, action: () => setView('orders') },
    { id: 'withdraw', label: 'طلب سحب', icon: Download, action: () => onOpenLegacyTab?.('transfer') },
    { id: 'support', label: 'الدعم الفني', icon: Headphones, action: () => setView('support') },
  ];

  const visibleGridButtons = showAllServices ? citizenServicesGrid : citizenServicesGrid.slice(0, 4);

  const filteredCatalog = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return services.filter((s) => {
      if (selectedCategory !== 'all' && s.categorySlug !== selectedCategory) return false;
      if (!q) return true;
      return s.nameAr.toLowerCase().includes(q) || s.nameEn.toLowerCase().includes(q);
    });
  }, [services, selectedCategory, searchQuery]);

  const handleInternalTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmittingTrf(true);
    setNotice(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/nabd/v2/me/transfer', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recipient: trfRecipient.trim(),
          amount: Number(trfAmount),
          currency: trfCurrency,
          note: trfNote.trim(),
        }),
      });
      await parseApiJson(res);
      setNotice({ kind: 'success', text: 'تم تنفيذ التحويل الداخلي بنجاح برسوم 0.00!' });
      setTrfRecipient('');
      setTrfAmount('');
      setTrfNote('');
      await loadData();
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'تعذر تنفيذ التحويل.' });
    } finally {
      setSubmittingTrf(false);
    }
  };

  const handleGenerateStatement = async (e: React.FormEvent) => {
    e.preventDefault();
    setGeneratingStmt(true);
    setNotice(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/nabd/v2/me/statements', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ currency: stmtCurrency, dateFrom: stmtFrom, dateTo: stmtTo, mode: 'DETAILED' }),
      });
      await parseApiJson(res);
      setNotice({ kind: 'success', text: 'تم إصدار كشف الحساب الرسمي مع الختم ورمز QR — جاهز للتحميل PDF.' });
      await loadData();
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'تعذر إصدار كشف الحساب.' });
    } finally {
      setGeneratingStmt(false);
    }
  };

  const handleDownloadStatementFile = async (id: string, format: 'pdf' | 'xlsx') => {
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/nabd/v2/statements/${id}/${format}`, { headers });
      if (!res.ok) throw new Error('تعذر تحميل ملف كشف الحساب.');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `NABD-CASH-Statement-${id}.${format}`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'فشل التحميل.' });
    }
  };

  const handleSubmitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeService || !activeService.purchasable) return;
    setSubmittingOrder(true);
    setNotice(null);
    try {
      const headers = await getAuthHeaders();
      const idempotencyKey = `nc-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
      const res = await fetch('/api/nabd/orders', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify({
          serviceId: activeService.id,
          packageId: selectedPackageId || undefined,
          targetIdentifier: targetIdentifier.trim(),
          idempotencyKey,
        }),
      });
      await parseApiJson(res);
      setNotice({ kind: 'success', text: 'تم تنفيذ طلب الخدمة بنجاح عبر نبض كاش.' });
      setActiveService(null);
      await loadData();
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'تعذر تنفيذ الطلب.' });
    } finally {
      setSubmittingOrder(false);
    }
  };

  const handleSubmitTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ticketSubject.trim() || !ticketMessage.trim()) return;
    setSubmittingTicket(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/nabd/tickets', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ subject: ticketSubject.trim(), message: ticketMessage.trim() }),
      });
      await parseApiJson(res);
      setTicketSubject('');
      setTicketMessage('');
      setNotice({ kind: 'success', text: 'تم إرسال تذكرة الدعم بنجاح.' });
      await loadData();
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'تعذر إرسال التذكرة.' });
    } finally {
      setSubmittingTicket(false);
    }
  };

  const otherCurrencies = (['ILS', 'USD', 'JOD', 'EGP'] as ChartCurrency[]).filter((c) => c !== activeCurrency);

  return (
    <div className="max-w-5xl mx-auto space-y-5 pb-20 lg:pb-6">
      {/* Live Realtime Toast Alert */}
      {liveToast && (
        <div
          role="status"
          className="fixed top-20 left-4 right-4 sm:left-auto sm:right-6 z-50 max-w-sm rounded-2xl bg-[#2E1065] text-white border border-[#7DD3FC]/50 p-4 shadow-2xl flex items-start gap-3 animate-rukn-modal"
        >
          <Bell className="w-5 h-5 text-[#7DD3FC] shrink-0 mt-0.5" />
          <div className="text-xs space-y-1 flex-1">
            <div className="font-extrabold">{liveToast.titleAr}</div>
            <div className="text-purple-100">{liveToast.bodyAr}</div>
          </div>
          <button type="button" onClick={() => setLiveToast(null)} className="text-purple-200 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* ROYAL PURPLE MOBILE-FIRST WALLET SHELL (Inspired by Attached Mockup) */}
      <div className="rounded-[2rem] nabd-gradient-royal text-white p-5 sm:p-6 shadow-xl space-y-5">
        {/* Top Mobile Bar */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="w-10 h-10 rounded-xl bg-white/15 hover:bg-white/25 flex items-center justify-center transition-colors"
              aria-label="القائمة"
            >
              <Menu className="w-5 h-5" />
            </button>
            <NabdLogo variant="horizontal" size="sm" inverted />
          </div>

          <div className="flex items-center gap-2">
            {realtimeMode && (
              <span
                className={`hidden sm:inline-flex items-center gap-1.5 text-[10px] font-bold px-2.5 py-1 rounded-full ${
                  realtimeMode === 'RECONNECTING' ? 'bg-amber-500/30 text-amber-100' : 'bg-emerald-500/25 text-emerald-100'
                }`}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-current animate-pulse" />
                {realtimeMode === 'SUPABASE_REALTIME' ? 'Realtime Live' : realtimeMode === 'EXPRESS_SSE' ? 'إشعارات فورية' : 'إعادة اتصال...'}
              </span>
            )}
            <button
              type="button"
              onClick={() => setView('notifications')}
              className="relative w-10 h-10 rounded-xl bg-white/15 hover:bg-white/25 flex items-center justify-center transition-colors"
              aria-label="الإشعارات"
            >
              <Bell className="w-5 h-5" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -left-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#06B6D4] text-white text-[10px] font-extrabold flex items-center justify-center">
                  {unreadCount}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={loadData}
              className="w-10 h-10 rounded-xl bg-white/15 hover:bg-white/25 flex items-center justify-center transition-colors"
              aria-label="تحديث"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Citizen Restriction Banner (Safe Message Only — Zero Internal Admin Notes!) */}
        {summary && summary.activeRestrictions.length > 0 && (
          <div className="rounded-2xl bg-red-950/60 border border-red-300/40 p-3.5 flex items-start gap-2.5 text-xs">
            <ShieldAlert className="w-5 h-5 text-red-200 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <div className="font-extrabold text-white">تنبيه حالة الحساب</div>
              <div className="text-red-100">{summary.activeRestrictions[0].citizenSafeMessage}</div>
            </div>
          </div>
        )}

        {/* WHITE HERO ACCOUNT CARD (Direct visual match to attached purple phone mockup) */}
        <div className="rounded-3xl bg-white text-[#1E1B4B] p-5 shadow-lg space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-[#64748B]">
                {isAr ? `مرحباً بك سيد/ة ${summary?.citizen?.fullNameQuad || displayName}` : `Welcome, ${displayName}`}
              </p>
              <p className="text-sm font-extrabold text-[#9333EA] mt-0.5">
                {CURRENCY_META[activeCurrency].labelAr}
              </p>
            </div>
            <div className="text-end">
              <span className="text-[10px] font-mono-tabular font-bold text-[#6D28D9] bg-purple-50 px-2.5 py-1 rounded-lg">
                {summary?.citizen?.walletNumber || accountNumber}
              </span>
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 pt-1">
            <div className="text-3xl sm:text-4xl font-extrabold font-mono-tabular tracking-tight text-[#0F172A]">
              {hideBalance
                ? `•••• ${CURRENCY_META[activeCurrency].symbol}`
                : fmtMinor(balancesMinor[activeCurrency], activeCurrency)}
            </div>
            <button
              type="button"
              onClick={() => setHideBalance((v) => !v)}
              className="p-2.5 rounded-xl bg-purple-50 text-[#6D28D9] hover:bg-purple-100 transition-colors"
              aria-label={hideBalance ? 'إظهار الرصيد' : 'إخفاء الرصيد'}
            >
              {hideBalance ? <Eye className="w-5 h-5" /> : <EyeOff className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* Stacked Currency Selector Bars (ILS / USD / JOD / EGP) */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          {otherCurrencies.map((cur) => (
            <button
              key={cur}
              type="button"
              onClick={() => setActiveCurrency(cur)}
              className="w-full rounded-2xl bg-white/95 hover:bg-white text-[#1E1B4B] px-4 py-3 flex items-center justify-between shadow-sm transition-all text-xs font-extrabold"
            >
              <span className="text-[#64748B]">{CURRENCY_META[cur].labelAr}</span>
              <span className="font-mono-tabular text-[#4C1D95]">
                {hideBalance ? '••••' : fmtMinor(balancesMinor[cur], cur)}
              </span>
            </button>
          ))}
        </div>

        {/* Square White Service Buttons Grid + "عرض الكل (14)" Toggle */}
        <div className="space-y-3 pt-1">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => setShowAllServices((v) => !v)}
              className="text-xs font-extrabold text-white underline-offset-4 hover:underline"
            >
              {showAllServices
                ? isAr ? 'عرض أقل' : 'Show Less'
                : isAr ? `عرض الكل (${citizenServicesGrid.length})` : `Show All (${citizenServicesGrid.length})`}
            </button>
            <span className="text-[11px] font-bold text-purple-100">
              {isAr ? 'الخدمات السريعة' : 'Quick Services'}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {visibleGridButtons.map((btn) => {
              const Icon = btn.icon;
              return (
                <button
                  key={btn.id}
                  type="button"
                  onClick={btn.action}
                  className="rounded-2xl bg-white hover:bg-purple-50 text-[#2E1065] p-4 shadow-md flex flex-col items-center justify-center gap-2.5 transition-all active:scale-[0.98]"
                >
                  <span className="w-12 h-12 rounded-full bg-gradient-to-br from-[#6D28D9] to-[#9333EA] text-white flex items-center justify-center shadow-inner">
                    <Icon className="w-5 h-5" />
                  </span>
                  <span className="text-xs font-extrabold text-center leading-tight">{btn.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Notice Banner */}
      {notice && (
        <div
          className={`p-3.5 rounded-2xl border text-xs font-bold flex items-center justify-between gap-3 ${
            notice.kind === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-700/40 text-emerald-800 dark:text-emerald-200'
              : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-700/40 text-red-800 dark:text-red-200'
          }`}
        >
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Desktop View Switcher Pills */}
      <div className="hidden lg:flex items-center gap-2 overflow-x-auto pb-1">
        {([
          { id: 'home', label: 'الرئيسية والتحليلات' },
          { id: 'cards', label: 'بطاقاتي' },
          { id: 'transfers', label: 'التحويل الداخلي (0.00)' },
          { id: 'statements', label: 'كشف الحساب PDF' },
          { id: 'services', label: 'الخدمات الرقمية' },
          { id: 'orders', label: `سجل الطلبات (${orders.length})` },
          { id: 'notifications', label: `الإشعارات (${unreadCount})` },
          { id: 'support', label: 'الدعم الفني' },
        ] as Array<{ id: CitizenView; label: string }>).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setView(t.id)}
            className={`px-4 py-2.5 rounded-xl text-xs font-extrabold whitespace-nowrap shrink-0 transition-colors ${
              view === t.id
                ? 'bg-[#6D28D9] text-white shadow-sm'
                : 'bg-white dark:bg-[#1E1642] border border-[#E5E7EB] dark:border-purple-400/20 text-[#2E1065] dark:text-slate-200 hover:border-[#7C3AED]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* HOME VIEW: Recharts Currency Chart + Recent Transactions */}
      {view === 'home' && (
        <div className="space-y-5">
          <NabdCurrencyChart balancesMinor={balancesMinor} hideBalance={hideBalance} lang={lang} />

          <div className="rounded-3xl bg-white dark:bg-[#1E1642] border border-[#E5E7EB] dark:border-purple-400/20 overflow-hidden shadow-sm">
            <div className="px-5 py-4 border-b border-[#E5E7EB] dark:border-purple-400/15 flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-[#2E1065] dark:text-white flex items-center gap-2">
                <History className="w-4 h-4 text-[#6D28D9]" />
                {isAr ? 'آخر الحركات المالية' : 'Recent Transactions'}
              </h3>
              <button
                type="button"
                onClick={() => setView('statements')}
                className="text-xs font-bold text-[#6D28D9] dark:text-[#A78BFA] hover:underline"
              >
                {isAr ? 'إصدار كشف حساب رسمي' : 'Official Statement'}
              </button>
            </div>
            {(!summary || summary.recentTxs.length === 0) ? (
              <div className="p-8 text-center text-xs text-[#64748B]">
                {isAr ? 'لا توجد حركات مسجلة في حساب نبض كاش V2 بعد.' : 'No transactions recorded yet.'}
              </div>
            ) : (
              <div className="divide-y divide-[#E5E7EB] dark:divide-white/10">
                {summary.recentTxs.slice(0, 8).map((tx) => (
                  <div key={tx.id} className="px-5 py-3.5 flex items-center justify-between gap-3 text-xs">
                    <div>
                      <div className="font-bold text-[#1E1B4B] dark:text-white">{tx.descriptionAr}</div>
                      <div className="font-mono-tabular text-[11px] text-[#64748B] mt-0.5">{tx.referenceNo}</div>
                    </div>
                    <div className={`font-mono-tabular font-extrabold ${tx.direction === 'CREDIT' ? 'text-emerald-600' : 'text-red-600'}`}>
                      {tx.direction === 'CREDIT' ? '+' : '-'}{hideBalance ? '••••' : fmtMinor(tx.amountMinor, tx.currency)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* MY VIRTUAL CARDS VIEW */}
      {view === 'cards' && (
        <NabdMyCards
          cards={summary?.cards || []}
          lang={lang}
          onRefresh={loadData}
          onNotice={(kind, text) => setNotice({ kind, text })}
        />
      )}

      {/* ZERO-FEE INTERNAL TRANSFER VIEW */}
      {view === 'transfers' && (
        <form
          onSubmit={handleInternalTransfer}
          className="max-w-xl mx-auto rounded-3xl bg-white dark:bg-[#1E1642] border border-[#E5E7EB] dark:border-purple-400/20 p-6 shadow-sm space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-base font-extrabold text-[#2E1065] dark:text-white">
              تحويل داخلي فوري – نبض كاش
            </h3>
            <span className="text-xs font-extrabold px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300">
              الرسوم: 0.00
            </span>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-bold">رقم محفظة المستفيد أو رقم الجوال</label>
            <input
              type="text"
              required
              value={trfRecipient}
              onChange={(e) => setTrfRecipient(e.target.value)}
              placeholder="مثال: NC-12345678 أو 059XXXXXXX"
              className="w-full min-h-[44px] px-3 rounded-xl border border-[#E5E7EB] dark:border-purple-400/20 bg-[#F7FAFC] dark:bg-[#0F0A29] text-sm"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-xs font-bold">المبلغ</label>
              <input
                type="number"
                step="any"
                min="0.01"
                required
                value={trfAmount}
                onChange={(e) => setTrfAmount(e.target.value)}
                placeholder="0.00"
                className="w-full min-h-[44px] px-3 rounded-xl border border-[#E5E7EB] dark:border-purple-400/20 bg-[#F7FAFC] dark:bg-[#0F0A29] text-sm font-mono-tabular font-bold"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-bold">العملة</label>
              <select
                value={trfCurrency}
                onChange={(e) => setTrfCurrency(e.target.value as ChartCurrency)}
                className="w-full min-h-[44px] px-3 rounded-xl border border-[#E5E7EB] dark:border-purple-400/20 bg-[#F7FAFC] dark:bg-[#0F0A29] text-sm font-bold"
              >
                <option value="ILS">شيكل (ILS)</option>
                <option value="USD">دولار (USD)</option>
                <option value="JOD">دينار (JOD)</option>
                <option value="EGP">جنيه (EGP)</option>
              </select>
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-bold">ملاحظة الحوالة (اختياري)</label>
            <input
              type="text"
              value={trfNote}
              onChange={(e) => setTrfNote(e.target.value)}
              placeholder="سبب التحويل"
              className="w-full min-h-[44px] px-3 rounded-xl border border-[#E5E7EB] dark:border-purple-400/20 bg-[#F7FAFC] dark:bg-[#0F0A29] text-sm"
            />
          </div>

          <div className="rounded-2xl bg-purple-50 dark:bg-purple-950/40 p-3.5 text-xs space-y-1">
            <div className="flex justify-between"><span>المبلغ المحوّل:</span><span className="font-mono-tabular font-bold">{trfAmount || '0.00'} {trfCurrency}</span></div>
            <div className="flex justify-between text-emerald-700 dark:text-emerald-300 font-bold"><span>العمولة الداخلية:</span><span className="font-mono-tabular">0.00 {trfCurrency}</span></div>
            <div className="flex justify-between font-extrabold border-t border-purple-200 dark:border-purple-800 pt-1"><span>الإجمالي المخصوم:</span><span className="font-mono-tabular">{trfAmount || '0.00'} {trfCurrency}</span></div>
          </div>

          <button
            type="submit"
            disabled={submittingTrf}
            className="w-full min-h-[46px] rounded-xl bg-gradient-to-l from-[#6D28D9] to-[#0EA5E9] text-white text-sm font-extrabold inline-flex items-center justify-center gap-2 disabled:opacity-60 shadow"
          >
            {submittingTrf ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            <span>تنفيذ التحويل المجاني الآن</span>
          </button>
        </form>
      )}

      {/* OFFICIAL STATEMENTS VIEW */}
      {view === 'statements' && (
        <div className="space-y-5">
          <form
            onSubmit={handleGenerateStatement}
            className="rounded-3xl bg-white dark:bg-[#1E1642] border border-[#E5E7EB] dark:border-purple-400/20 p-5 space-y-4 shadow-sm"
          >
            <div className="flex items-center gap-2 text-sm font-extrabold text-[#2E1065] dark:text-white">
              <FileText className="w-5 h-5 text-[#6D28D9]" />
              <span>إصدار كشف حساب رسمي PDF مع الختم ورمز QR</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
              <div className="space-y-1">
                <label className="text-xs font-bold">العملة</label>
                <select
                  value={stmtCurrency}
                  onChange={(e) => setStmtCurrency(e.target.value as ChartCurrency)}
                  className="w-full min-h-[42px] px-3 rounded-xl border border-[#E5E7EB] dark:border-purple-400/20 bg-[#F7FAFC] dark:bg-[#0F0A29] text-xs font-bold"
                >
                  <option value="ILS">شيكل (ILS)</option>
                  <option value="USD">دولار (USD)</option>
                  <option value="JOD">دينار (JOD)</option>
                  <option value="EGP">جنيه (EGP)</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-bold">من تاريخ</label>
                <input
                  type="date"
                  value={stmtFrom}
                  onChange={(e) => setStmtFrom(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-xl border border-[#E5E7EB] dark:border-purple-400/20 bg-[#F7FAFC] dark:bg-[#0F0A29] text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-bold">إلى تاريخ</label>
                <input
                  type="date"
                  value={stmtTo}
                  onChange={(e) => setStmtTo(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-xl border border-[#E5E7EB] dark:border-purple-400/20 bg-[#F7FAFC] dark:bg-[#0F0A29] text-xs"
                />
              </div>
              <button
                type="submit"
                disabled={generatingStmt}
                className="min-h-[42px] px-4 rounded-xl bg-gradient-to-l from-[#6D28D9] to-[#0EA5E9] text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5"
              >
                {generatingStmt ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileText className="w-4 h-4" />}
                <span>إصدار الكشف</span>
              </button>
            </div>
          </form>

          <div className="rounded-3xl bg-white dark:bg-[#1E1642] border border-[#E5E7EB] dark:border-purple-400/20 divide-y divide-[#E5E7EB] dark:divide-white/10">
            {(!summary || summary.statements.length === 0) ? (
              <div className="p-8 text-center text-xs text-[#64748B]">لم يتم إصدار أي كشوف حساب بعد.</div>
            ) : (
              summary.statements.map((st) => (
                <div key={st.id} className="p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div>
                    <div className="font-extrabold text-[#2E1065] dark:text-white font-mono-tabular">
                      {st.statementNumber} · {st.currency}
                    </div>
                    <div className="text-[#64748B] mt-0.5">
                      {st.dateFrom} → {st.dateTo} · رمز التحقق: <span className="font-mono-tabular font-bold text-[#6D28D9]">{st.verificationCode}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleDownloadStatementFile(st.id, 'pdf')}
                      className="px-3 py-2 rounded-xl bg-[#6D28D9] text-white font-bold inline-flex items-center gap-1"
                    >
                      <Download className="w-3.5 h-3.5" />
                      PDF
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDownloadStatementFile(st.id, 'xlsx')}
                      className="px-3 py-2 rounded-xl bg-emerald-600 text-white font-bold inline-flex items-center gap-1"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Excel
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* DIGITAL SERVICES CATALOG VIEW */}
      {view === 'services' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-[#64748B] absolute top-1/2 -translate-y-1/2 right-3" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ابحث في خدمات نبض كاش..."
                className="w-full min-h-[42px] pr-10 pl-3 rounded-xl bg-white dark:bg-[#1E1642] border border-[#E5E7EB] dark:border-purple-400/20 text-sm"
              />
            </div>
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              <button
                type="button"
                onClick={() => setSelectedCategory('all')}
                className={`px-3 py-2 rounded-xl text-xs font-bold whitespace-nowrap ${
                  selectedCategory === 'all' ? 'bg-[#6D28D9] text-white' : 'bg-white dark:bg-[#1E1642] border border-[#E5E7EB]'
                }`}
              >
                الكل
              </button>
              {categories.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setSelectedCategory(cat.slug)}
                  className={`px-3 py-2 rounded-xl text-xs font-bold whitespace-nowrap ${
                    selectedCategory === cat.slug ? 'bg-[#6D28D9] text-white' : 'bg-white dark:bg-[#1E1642] border border-[#E5E7EB]'
                  }`}
                >
                  {isAr ? cat.nameAr : cat.nameEn}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredCatalog.map((svc) => {
              const cat = categories.find((c) => c.slug === svc.categorySlug);
              const Icon = CATEGORY_ICONS[cat?.iconName || 'Sparkles'] || Sparkles;
              return (
                <button
                  key={svc.id}
                  type="button"
                  onClick={() => {
                    setActiveService(svc);
                    setSelectedPackageId(svc.packages[0]?.id || '');
                    setTargetIdentifier('');
                  }}
                  className="text-start rounded-2xl bg-white dark:bg-[#1E1642] border border-[#E5E7EB] dark:border-purple-400/20 p-4 hover:border-[#7C3AED] hover:shadow-md transition-all space-y-2.5"
                >
                  <div className="flex items-center justify-between">
                    <span className="w-10 h-10 rounded-xl bg-purple-100 dark:bg-purple-900/40 text-[#6D28D9] dark:text-purple-200 flex items-center justify-center">
                      <Icon className="w-5 h-5" />
                    </span>
                    <span className={`text-[11px] font-bold ${svc.purchasable ? 'text-emerald-600' : 'text-[#64748B]'}`}>
                      {svc.purchasable ? 'متاح الآن' : 'قريباً'}
                    </span>
                  </div>
                  <div className="font-extrabold text-sm text-[#2E1065] dark:text-white">{svc.nameAr}</div>
                  <p className="text-xs text-[#64748B] line-clamp-2">{svc.descriptionAr}</p>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* ORDERS VIEW */}
      {view === 'orders' && (
        <div className="rounded-3xl bg-white dark:bg-[#1E1642] border border-[#E5E7EB] dark:border-purple-400/20 divide-y divide-[#E5E7EB] dark:divide-white/10">
          {orders.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#64748B]">لا توجد طلبات مسجلة بعد.</div>
          ) : (
            orders.map((ord) => (
              <div key={ord.id} className="p-4 flex items-center justify-between gap-3 text-xs">
                <div>
                  <div className="font-extrabold text-[#2E1065] dark:text-white">{ord.serviceNameAr}</div>
                  <div className="font-mono-tabular text-[#64748B]">{ord.referenceNo} · {ord.targetIdentifier}</div>
                </div>
                <div className="text-end font-mono-tabular">
                  <div className="font-extrabold">{fmtMinor(ord.totalMinor, ord.currency)}</div>
                  <div className="text-[#6D28D9] font-bold">{ord.status}</div>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* NOTIFICATIONS VIEW */}
      {view === 'notifications' && (
        <div className="rounded-3xl bg-white dark:bg-[#1E1642] border border-[#E5E7EB] dark:border-purple-400/20 divide-y divide-[#E5E7EB] dark:divide-white/10">
          {allNotifications.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#64748B]">لا توجد إشعارات حالياً.</div>
          ) : (
            allNotifications.map((n) => (
              <div key={n.id} className="p-4 text-xs space-y-1">
                <div className="font-extrabold text-[#2E1065] dark:text-white">{n.titleAr}</div>
                <div className="text-[#64748B] dark:text-slate-300">{n.bodyAr}</div>
              </div>
            ))
          )}
        </div>
      )}

      {/* SUPPORT VIEW */}
      {view === 'support' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <form onSubmit={handleSubmitTicket} className="lg:col-span-5 rounded-3xl bg-white dark:bg-[#1E1642] border border-[#E5E7EB] p-5 space-y-3">
            <div className="flex items-center gap-2 text-sm font-extrabold text-[#2E1065] dark:text-white">
              <MessageSquarePlus className="w-4 h-4 text-[#6D28D9]" />
              فتح تذكرة دعم
            </div>
            <input
              type="text"
              value={ticketSubject}
              onChange={(e) => setTicketSubject(e.target.value)}
              placeholder="عنوان الطلب"
              className="w-full min-h-[42px] px-3 rounded-xl border border-[#E5E7EB] dark:border-purple-400/20 bg-[#F7FAFC] dark:bg-[#0F0A29] text-sm"
            />
            <textarea
              rows={4}
              value={ticketMessage}
              onChange={(e) => setTicketMessage(e.target.value)}
              placeholder="اشرح تفاصيل استفسارك..."
              className="w-full p-3 rounded-xl border border-[#E5E7EB] dark:border-purple-400/20 bg-[#F7FAFC] dark:bg-[#0F0A29] text-sm"
            />
            <button
              type="submit"
              disabled={submittingTicket}
              className="w-full min-h-[42px] rounded-xl bg-[#6D28D9] text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5"
            >
              {submittingTicket ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              إرسال
            </button>
          </form>
          <div className="lg:col-span-7 rounded-3xl bg-white dark:bg-[#1E1642] border border-[#E5E7EB] divide-y divide-[#E5E7EB]">
            {tickets.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#64748B]">لا توجد تذاكر حالياً.</div>
            ) : (
              tickets.map((t) => (
                <div key={t.id} className="p-4 text-xs space-y-1">
                  <div className="flex justify-between font-extrabold">
                    <span>{t.subject}</span>
                    <span className="font-mono-tabular text-[#6D28D9]">{t.ticketNo}</span>
                  </div>
                  <p className="text-[#64748B]">{t.message}</p>
                  {t.adminReply && (
                    <div className="p-2 rounded-xl bg-purple-50 text-[#2E1065] font-semibold">رد الدعم: {t.adminReply}</div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* FIXED MOBILE BOTTOM NAVIGATION */}
      <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-[#1E1642]/95 backdrop-blur-md border-t border-[#E5E7EB] dark:border-purple-400/20 px-2 py-2 pb-safe flex items-center justify-around text-[10px] font-extrabold">
        {([
          { id: 'home', label: 'الرئيسية', icon: Home },
          { id: 'cards', label: 'بطاقاتي', icon: CreditCard },
          { id: 'transfers', label: 'تحويل', icon: ArrowLeftRight },
          { id: 'statements', label: 'كشف حساب', icon: FileText },
          { id: 'support', label: 'الدعم', icon: Headphones },
        ] as Array<{ id: CitizenView; label: string; icon: React.ComponentType<{ className?: string }> }>).map((tab) => {
          const Icon = tab.icon;
          const active = view === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setView(tab.id)}
              className={`flex flex-col items-center gap-0.5 px-3 py-1 rounded-xl ${
                active ? 'text-[#6D28D9] dark:text-[#A78BFA]' : 'text-[#64748B]'
              }`}
            >
              <Icon className="w-5 h-5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </nav>

      {/* SIDE DRAWER MENU */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex" onClick={() => setDrawerOpen(false)}>
          <div
            className="w-72 max-w-[85vw] bg-white dark:bg-[#1E1642] h-full p-5 flex flex-col gap-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#E5E7EB] dark:border-white/10 pb-3">
              <NabdLogo size="sm" />
              <button type="button" onClick={() => setDrawerOpen(false)}>
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="space-y-1 text-sm font-bold flex-1 overflow-y-auto">
              {([
                { id: 'home', label: 'الرئيسية والمحفظة', icon: Home },
                { id: 'cards', label: 'بطاقاتي الافتراضية', icon: CreditCard },
                { id: 'transfers', label: 'التحويل الداخلي (0.00)', icon: ArrowLeftRight },
                { id: 'services', label: 'الخدمات الرقمية', icon: Sparkles },
                { id: 'statements', label: 'كشوف الحساب الرسمية PDF', icon: FileText },
                { id: 'orders', label: 'سجل الطلبات والمساعدات', icon: History },
                { id: 'notifications', label: `الإشعارات (${unreadCount})`, icon: Bell },
                { id: 'support', label: 'الدعم الفني', icon: Headphones },
              ] as Array<{ id: CitizenView; label: string; icon: React.ComponentType<{ className?: string }> }>).map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setView(item.id);
                      setDrawerOpen(false);
                    }}
                    className="w-full px-3 py-3 rounded-xl hover:bg-purple-50 dark:hover:bg-purple-900/30 flex items-center gap-3 text-start"
                  >
                    <Icon className="w-4 h-4 text-[#6D28D9]" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
            <div className="text-[11px] text-[#64748B] border-t border-[#E5E7EB] pt-3 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-600" />
              <span>محمي بأنظمة نبض كاش</span>
            </div>
          </div>
        </div>
      )}

      {/* SERVICE ORDER MODAL */}
      {activeService && (
        <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleSubmitOrder}
            className="w-full max-w-md rounded-3xl bg-white dark:bg-[#1E1642] p-6 space-y-4 shadow-2xl"
          >
            <div className="flex justify-between items-start">
              <h4 className="font-extrabold text-[#2E1065] dark:text-white">{activeService.nameAr}</h4>
              <button type="button" onClick={() => setActiveService(null)}>
                <X className="w-5 h-5" />
              </button>
            </div>
            {!activeService.purchasable && (
              <div className="p-3 rounded-xl bg-amber-50 text-amber-800 text-xs font-bold">
                هذه الخدمة قيد التجهيز التشغيلي حالياً ولا تقبل خصماً بعد.
              </div>
            )}
            <div className="grid grid-cols-1 gap-2">
              {activeService.packages.map((pk) => (
                <button
                  key={pk.id}
                  type="button"
                  onClick={() => setSelectedPackageId(pk.id)}
                  className={`p-3 rounded-xl border text-start text-xs flex justify-between ${
                    selectedPackageId === pk.id ? 'border-[#6D28D9] bg-purple-50' : 'border-[#E5E7EB]'
                  }`}
                >
                  <span className="font-bold">{pk.nameAr}</span>
                  <span className="font-mono-tabular font-extrabold">{fmtMinor(pk.priceMinor, pk.currency)}</span>
                </button>
              ))}
            </div>
            <input
              type="text"
              value={targetIdentifier}
              disabled={!activeService.purchasable}
              onChange={(e) => setTargetIdentifier(e.target.value)}
              placeholder="رقم الهاتف / معرف اللاعب / الحساب"
              className="w-full min-h-[42px] px-3 rounded-xl border border-[#E5E7EB] text-sm"
            />
            <button
              type="submit"
              disabled={!activeService.purchasable || submittingOrder}
              className="w-full min-h-[42px] rounded-xl bg-[#6D28D9] text-white text-xs font-extrabold inline-flex items-center justify-center gap-2 disabled:opacity-45"
            >
              {submittingOrder ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
              تأكيد الطلب
            </button>
          </form>
        </div>
      )}
    </div>
  );
};
