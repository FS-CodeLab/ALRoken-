import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bell,
  CheckCircle2,
  Coins,
  Eye,
  EyeOff,
  Gamepad2,
  Gift,
  HelpCircle,
  Loader2,
  MessageSquarePlus,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Tv,
  Wallet,
  X,
} from 'lucide-react';
import { getAuthHeaders } from '../../lib/firebase';
import { parseApiJson, parseOptionalApiJson } from '../../lib/httpClient';
import { NabdLogo } from './NabdLogo';

interface CatalogCategory {
  id: string;
  slug: string;
  nameAr: string;
  nameEn: string;
  iconName: string;
  sortOrder: number;
}

interface CatalogPackage {
  id: string;
  nameAr: string;
  nameEn: string;
  descriptionAr: string;
  billingType: string;
  priceMinor: number;
  currency: string;
  purchasable: boolean;
}

interface CatalogService {
  id: string;
  categorySlug: string;
  slug: string;
  nameAr: string;
  nameEn: string;
  descriptionAr: string;
  descriptionEn: string;
  estimatedDeliveryAr: string;
  purchasable: boolean;
  availabilityLabelAr: string;
  minAmountMinor: number;
  maxAmountMinor: number;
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

interface NabdWallet {
  currency: string;
  availableMinor: number;
  reservedMinor: number;
}

const CATEGORY_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  Smartphone,
  Gamepad2,
  Gift,
  Tv,
  Sparkles,
  Coins,
};

function formatMoney(minor: number, currency = 'USD'): string {
  return `${(minor / 100).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} ${currency}`;
}

export const NabdCitizenHub: React.FC<{
  displayName: string;
  accountNumber: string;
  lang: 'ar' | 'en';
  onOpenLegacyTab?: (tab: 'usdt' | 'transfer' | 'fx' | 'statements' | 'security') => void;
}> = ({ displayName, accountNumber, lang, onOpenLegacyTab }) => {
  const isAr = lang === 'ar';
  const [subView, setSubView] = useState<'services' | 'orders' | 'notifications' | 'support'>('services');
  const [hideBalance, setHideBalance] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [loading, setLoading] = useState(true);
  const [wallet, setWallet] = useState<NabdWallet>({ currency: 'USD', availableMinor: 0, reservedMinor: 0 });
  const [categories, setCategories] = useState<CatalogCategory[]>([]);
  const [services, setServices] = useState<CatalogService[]>([]);
  const [orders, setOrders] = useState<NabdOrder[]>([]);
  const [notifications, setNotifications] = useState<NabdNotification[]>([]);
  const [tickets, setTickets] = useState<NabdTicket[]>([]);
  const [notice, setNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  // Order sheet state
  const [activeService, setActiveService] = useState<CatalogService | null>(null);
  const [selectedPackageId, setSelectedPackageId] = useState('');
  const [targetIdentifier, setTargetIdentifier] = useState('');
  const [submittingOrder, setSubmittingOrder] = useState(false);

  // Support ticket state
  const [ticketSubject, setTicketSubject] = useState('');
  const [ticketMessage, setTicketMessage] = useState('');
  const [submittingTicket, setSubmittingTicket] = useState(false);

  const loadHubData = useCallback(async () => {
    setLoading(true);
    try {
      const catRes = await fetch('/api/nabd/catalog');
      const catData = await parseOptionalApiJson<{
        categories?: CatalogCategory[];
        services?: CatalogService[];
      }>(catRes);
      if (catData) {
        setCategories(catData.categories || []);
        setServices(catData.services || []);
      }

      const headers = await getAuthHeaders();
      const [wRes, oRes, nRes, tRes] = await Promise.all([
        fetch('/api/nabd/wallet?currency=USD', { headers }),
        fetch('/api/nabd/orders', { headers }),
        fetch('/api/nabd/notifications', { headers }),
        fetch('/api/nabd/tickets', { headers }),
      ]);
      const wData = await parseOptionalApiJson<{ wallet?: NabdWallet }>(wRes);
      const oData = await parseOptionalApiJson<{ orders?: NabdOrder[] }>(oRes);
      const nData = await parseOptionalApiJson<{ notifications?: NabdNotification[] }>(nRes);
      const tData = await parseOptionalApiJson<{ tickets?: NabdTicket[] }>(tRes);

      if (wData?.wallet) setWallet(wData.wallet);
      if (oData?.orders) setOrders(oData.orders);
      if (nData?.notifications) setNotifications(nData.notifications);
      if (tData?.tickets) setTickets(tData.tickets);
    } catch {
      // Keep UI usable with empty safe defaults
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadHubData();
  }, [loadHubData]);

  const filteredServices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return services.filter((s) => {
      if (selectedCategory !== 'all' && s.categorySlug !== selectedCategory) return false;
      if (!q) return true;
      return (
        s.nameAr.toLowerCase().includes(q) ||
        s.nameEn.toLowerCase().includes(q) ||
        s.descriptionAr.toLowerCase().includes(q)
      );
    });
  }, [services, selectedCategory, searchQuery]);

  const unreadCount = useMemo(() => notifications.filter((n) => !n.isRead).length, [notifications]);

  const handleOpenService = (svc: CatalogService) => {
    setActiveService(svc);
    setSelectedPackageId(svc.packages[0]?.id || '');
    setTargetIdentifier('');
    setNotice(null);
  };

  const handleSubmitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeService) return;
    if (!activeService.purchasable) {
      setNotice({ kind: 'error', text: 'هذه الخدمة قيد التجهيز عبر نبض كاش ولا تقبل طلبات شراء بعد.' });
      return;
    }
    if (!targetIdentifier.trim()) {
      setNotice({ kind: 'error', text: 'يرجى إدخال رقم الهاتف أو معرف اللاعب أو الحساب المستفيد.' });
      return;
    }
    setSubmittingOrder(true);
    setNotice(null);
    try {
      const headers = await getAuthHeaders();
      const idempotencyKey = `nc-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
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
      const data = await parseApiJson<{ order?: NabdOrder; error?: string }>(res);
      setNotice({
        kind: 'success',
        text: data.order?.publicMessageAr || 'تم تنفيذ طلبك بنجاح عبر نبض كاش.',
      });
      setActiveService(null);
      await loadHubData();
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'تعذر تنفيذ الطلب حالياً عبر نبض كاش.',
      });
    } finally {
      setSubmittingOrder(false);
    }
  };

  const handleSubmitTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ticketSubject.trim() || !ticketMessage.trim()) return;
    setSubmittingTicket(true);
    setNotice(null);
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
      setNotice({ kind: 'success', text: 'تم إرسال تذكرة الدعم الفني بنجاح. سيتواصل معك فريق نبض كاش.' });
      await loadHubData();
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'تعذر إرسال التذكرة حالياً.',
      });
    } finally {
      setSubmittingTicket(false);
    }
  };

  const handleMarkRead = async (id: string) => {
    try {
      const headers = await getAuthHeaders();
      await fetch(`/api/nabd/notifications/${id}/read`, { method: 'POST', headers });
      setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, isRead: true } : n)));
    } catch {
      // ignore
    }
  };

  return (
    <div className="space-y-5 max-w-6xl mx-auto">
      {/* Compact Brand Header Card */}
      <div className="rounded-3xl bg-gradient-to-br from-[#0F2942] via-[#1D4ED8] to-[#0EA5E9] text-white p-5 sm:p-7 shadow-lg">
        <div className="flex flex-wrap items-center justify-between gap-4 mb-5">
          <div className="flex items-center gap-3">
            <NabdLogo variant="circular" size="md" inverted />
            <div>
              <p className="text-xs text-sky-100 font-semibold">
                {isAr ? `مرحباً، ${displayName}` : `Welcome, ${displayName}`}
              </p>
              <p className="text-xs font-mono-tabular text-sky-200/90">
                {accountNumber}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSubView('notifications')}
              className="relative min-h-[44px] min-w-[44px] rounded-2xl bg-white/15 hover:bg-white/25 flex items-center justify-center transition-colors"
              aria-label="الإشعارات"
            >
              <Bell className="w-5 h-5" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -left-1 min-w-[20px] h-5 px-1 rounded-full bg-[#F97316] text-white text-[10px] font-bold flex items-center justify-center">
                  {unreadCount}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={loadHubData}
              className="min-h-[44px] min-w-[44px] rounded-2xl bg-white/15 hover:bg-white/25 flex items-center justify-center transition-colors"
              aria-label="تحديث"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-end">
          <div className="lg:col-span-7 space-y-1">
            <div className="flex items-center gap-2 text-xs text-sky-100">
              <Wallet className="w-4 h-4" />
              <span>{isAr ? 'رصيد الخدمات الرقمية المتاح' : 'Available Digital Services Balance'}</span>
              <button
                type="button"
                onClick={() => setHideBalance((v) => !v)}
                className="p-1 rounded-lg hover:bg-white/15"
                aria-label={hideBalance ? 'إظهار الرصيد' : 'إخفاء الرصيد'}
              >
                {hideBalance ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
              </button>
            </div>
            <div className="text-3xl sm:text-4xl font-extrabold font-mono-tabular tracking-tight">
              {hideBalance ? '•••••• USD' : formatMoney(wallet.availableMinor, wallet.currency)}
            </div>
            {wallet.reservedMinor > 0 && (
              <p className="text-xs text-sky-200 font-mono-tabular">
                {isAr ? 'مبلغ محجوز لطلبات جارية:' : 'Reserved:'}{' '}
                {hideBalance ? '••••' : formatMoney(wallet.reservedMinor, wallet.currency)}
              </p>
            )}
          </div>

          <div className="lg:col-span-5 grid grid-cols-3 gap-2.5 text-xs font-bold">
            <button
              type="button"
              onClick={() => onOpenLegacyTab?.('usdt')}
              className="min-h-[44px] px-3 py-2.5 rounded-2xl bg-[#F97316] hover:bg-[#EA580C] text-white transition-colors whitespace-nowrap"
            >
              {isAr ? 'شحن USDT' : 'USDT Top-Up'}
            </button>
            <button
              type="button"
              onClick={() => onOpenLegacyTab?.('transfer')}
              className="min-h-[44px] px-3 py-2.5 rounded-2xl bg-white/15 hover:bg-white/25 text-white transition-colors whitespace-nowrap"
            >
              {isAr ? 'تحويل' : 'Transfer'}
            </button>
            <button
              type="button"
              onClick={() => setSubView('orders')}
              className="min-h-[44px] px-3 py-2.5 rounded-2xl bg-white/15 hover:bg-white/25 text-white transition-colors whitespace-nowrap"
            >
              {isAr ? 'طلباتي' : 'Orders'}
            </button>
          </div>
        </div>
      </div>

      {/* Notice Banner */}
      {notice && (
        <div
          className={`p-3.5 rounded-2xl border text-xs font-bold flex items-center justify-between gap-3 ${
            notice.kind === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-700/40 text-emerald-800 dark:text-emerald-200'
              : 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-700/40 text-red-800 dark:text-red-200'
          }`}
        >
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} aria-label="إغلاق">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Sub-navigation Tabs */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {[
          { id: 'services', label: isAr ? 'الخدمات الرقمية' : 'Services' },
          { id: 'orders', label: isAr ? `طلباتي (${orders.length})` : `Orders (${orders.length})` },
          { id: 'notifications', label: isAr ? `الإشعارات (${unreadCount})` : `Alerts (${unreadCount})` },
          { id: 'support', label: isAr ? 'الدعم الفني' : 'Support' },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSubView(t.id as typeof subView)}
            className={`min-h-[44px] px-4 rounded-xl text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
              subView === t.id
                ? 'bg-[#1D4ED8] text-white shadow-sm'
                : 'bg-white dark:bg-[#0F2942] border border-[#E5E7EB] dark:border-sky-400/20 text-[#0F2942] dark:text-slate-200 hover:border-[#0EA5E9]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* SERVICES CATALOG VIEW */}
      {subView === 'services' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-[#64748B] absolute top-1/2 -translate-y-1/2 right-3" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={isAr ? 'ابحث عن لعبة، بطاقة، اشتراك، أو خدمة AI...' : 'Search services...'}
                className="w-full min-h-[44px] pr-10 pl-3 rounded-xl bg-white dark:bg-[#0F2942] border border-[#E5E7EB] dark:border-sky-400/20 text-sm focus:outline-none focus:ring-2 focus:ring-[#0EA5E9]"
              />
            </div>

            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              <button
                type="button"
                onClick={() => setSelectedCategory('all')}
                className={`min-h-[38px] px-3 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 ${
                  selectedCategory === 'all'
                    ? 'bg-[#0F2942] text-white dark:bg-[#0EA5E9]'
                    : 'bg-white dark:bg-[#0F2942] border border-[#E5E7EB] dark:border-sky-400/20 text-[#64748B] dark:text-slate-300'
                }`}
              >
                {isAr ? 'الكل' : 'All'}
              </button>
              {categories.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setSelectedCategory(cat.slug)}
                  className={`min-h-[38px] px-3 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 ${
                    selectedCategory === cat.slug
                      ? 'bg-[#0F2942] text-white dark:bg-[#0EA5E9]'
                      : 'bg-white dark:bg-[#0F2942] border border-[#E5E7EB] dark:border-sky-400/20 text-[#64748B] dark:text-slate-300'
                  }`}
                >
                  {isAr ? cat.nameAr : cat.nameEn}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredServices.map((svc) => {
              const cat = categories.find((c) => c.slug === svc.categorySlug);
              const Icon = CATEGORY_ICONS[cat?.iconName || 'Sparkles'] || Sparkles;
              const startPrice = svc.packages[0]?.priceMinor ?? svc.minAmountMinor;
              const startCur = svc.packages[0]?.currency ?? 'USD';

              return (
                <button
                  key={svc.id}
                  type="button"
                  onClick={() => handleOpenService(svc)}
                  className="text-start rounded-2xl bg-white dark:bg-[#0F2942] border border-[#E5E7EB] dark:border-sky-400/20 p-4 hover:border-[#0EA5E9] hover:shadow-md transition-all flex flex-col justify-between gap-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="w-11 h-11 rounded-2xl bg-sky-50 dark:bg-sky-900/40 text-[#1D4ED8] dark:text-sky-300 flex items-center justify-center shrink-0">
                      <Icon className="w-5 h-5" />
                    </div>
                    <span
                      className={`text-[11px] font-bold ${
                        svc.purchasable
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-[#64748B] dark:text-slate-400'
                      }`}
                    >
                      {svc.purchasable ? (isAr ? 'متاح الآن' : 'Ready') : isAr ? 'قريباً' : 'Coming Soon'}
                    </span>
                  </div>

                  <div>
                    <h3 className="text-sm font-extrabold text-[#0F2942] dark:text-white">
                      {isAr ? svc.nameAr : svc.nameEn}
                    </h3>
                    <p className="text-xs text-[#64748B] dark:text-slate-300 mt-1 line-clamp-2">
                      {svc.descriptionAr}
                    </p>
                  </div>

                  <div className="pt-2 border-t border-[#E5E7EB] dark:border-white/10 flex items-center justify-between text-xs">
                    <span className="text-[#64748B] dark:text-slate-400">
                      {isAr ? 'تبدأ من' : 'From'}
                    </span>
                    <span className="font-mono-tabular font-extrabold text-[#1D4ED8] dark:text-sky-300">
                      {formatMoney(startPrice, startCur)}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {!loading && filteredServices.length === 0 && (
            <div className="rounded-2xl bg-white dark:bg-[#0F2942] border border-[#E5E7EB] dark:border-sky-400/20 p-10 text-center text-xs text-[#64748B]">
              {isAr ? 'لا توجد خدمات مطابقة للبحث حالياً.' : 'No matching services found.'}
            </div>
          )}

          {/* Direct Security & Brand Trust Note */}
          <div className="rounded-2xl bg-sky-50/70 dark:bg-[#0F2942]/70 border border-sky-200/70 dark:border-sky-400/20 p-4 flex items-center gap-3 text-xs text-[#0F2942] dark:text-slate-200">
            <ShieldCheck className="w-5 h-5 text-[#1D4ED8] dark:text-sky-300 shrink-0" />
            <span>
              {isAr
                ? 'جميع العمليات والأسعار تتم مباشرة عبر نبض كاش NABD CASH بمرجع موحد وحجز آمن للرصيد مع استرداد تلقائي عند تعذر التنفيذ.'
                : 'All transactions are processed directly via NABD CASH with atomic balance reservation and automatic refund on failure.'}
            </span>
          </div>
        </div>
      )}

      {/* ORDERS VIEW */}
      {subView === 'orders' && (
        <div className="rounded-2xl bg-white dark:bg-[#0F2942] border border-[#E5E7EB] dark:border-sky-400/20 overflow-hidden">
          {orders.length === 0 ? (
            <div className="p-10 text-center text-xs text-[#64748B]">
              {isAr ? 'لم تقم بأي طلبات خدمات رقمية عبر نبض كاش بعد.' : 'No orders yet.'}
            </div>
          ) : (
            <div className="divide-y divide-[#E5E7EB] dark:divide-white/10">
              {orders.map((ord) => (
                <div key={ord.id} className="p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div>
                    <div className="font-extrabold text-[#0F2942] dark:text-white">
                      {ord.serviceNameAr} {ord.packageNameAr ? `· ${ord.packageNameAr}` : ''}
                    </div>
                    <div className="text-[#64748B] dark:text-slate-300 mt-0.5 font-mono-tabular">
                      {ord.referenceNo} · {ord.targetIdentifier}
                    </div>
                    <div className="text-[#64748B] dark:text-slate-400 mt-1">{ord.publicMessageAr}</div>
                  </div>
                  <div className="text-end">
                    <div className="font-mono-tabular font-extrabold text-[#0F2942] dark:text-white">
                      {formatMoney(ord.totalMinor, ord.currency)}
                    </div>
                    <div
                      className={`font-bold mt-1 ${
                        ord.status === 'SUCCESS'
                          ? 'text-emerald-600'
                          : ord.status === 'REFUNDED' || ord.status === 'FAILED'
                          ? 'text-red-600'
                          : 'text-[#F97316]'
                      }`}
                    >
                      {ord.status}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* NOTIFICATIONS VIEW */}
      {subView === 'notifications' && (
        <div className="rounded-2xl bg-white dark:bg-[#0F2942] border border-[#E5E7EB] dark:border-sky-400/20 divide-y divide-[#E5E7EB] dark:divide-white/10">
          {notifications.length === 0 ? (
            <div className="p-10 text-center text-xs text-[#64748B]">
              {isAr ? 'لا توجد إشعارات حالياً.' : 'No notifications.'}
            </div>
          ) : (
            notifications.map((n) => (
              <div key={n.id} className="p-4 flex items-start justify-between gap-3 text-xs">
                <div>
                  <div className={`font-extrabold ${n.isRead ? 'text-[#64748B]' : 'text-[#0F2942] dark:text-white'}`}>
                    {n.titleAr}
                  </div>
                  <p className="text-[#64748B] dark:text-slate-300 mt-1">{n.bodyAr}</p>
                </div>
                {!n.isRead && (
                  <button
                    type="button"
                    onClick={() => handleMarkRead(n.id)}
                    className="text-[#1D4ED8] dark:text-sky-300 font-bold whitespace-nowrap"
                  >
                    {isAr ? 'تمت القراءة' : 'Mark Read'}
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* SUPPORT TICKETS VIEW */}
      {subView === 'support' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <form
            onSubmit={handleSubmitTicket}
            className="lg:col-span-5 rounded-2xl bg-white dark:bg-[#0F2942] border border-[#E5E7EB] dark:border-sky-400/20 p-5 space-y-3"
          >
            <div className="flex items-center gap-2 text-sm font-extrabold text-[#0F2942] dark:text-white">
              <MessageSquarePlus className="w-4 h-4 text-[#0EA5E9]" />
              {isAr ? 'فتح تذكرة دعم جديدة' : 'New Support Ticket'}
            </div>
            <input
              type="text"
              value={ticketSubject}
              onChange={(e) => setTicketSubject(e.target.value)}
              placeholder={isAr ? 'عنوان المشكلة أو الاستفسار' : 'Subject'}
              className="w-full min-h-[44px] px-3 rounded-xl border border-[#E5E7EB] dark:border-sky-400/20 bg-[#F7FAFC] dark:bg-[#071525] text-sm"
            />
            <textarea
              value={ticketMessage}
              onChange={(e) => setTicketMessage(e.target.value)}
              rows={4}
              placeholder={isAr ? 'اشرح التفاصيل أو رقم المرجع NC-...' : 'Describe your request'}
              className="w-full p-3 rounded-xl border border-[#E5E7EB] dark:border-sky-400/20 bg-[#F7FAFC] dark:bg-[#071525] text-sm"
            />
            <button
              type="submit"
              disabled={submittingTicket}
              className="w-full min-h-[44px] rounded-xl bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-bold inline-flex items-center justify-center gap-2 disabled:opacity-60"
            >
              {submittingTicket ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              {isAr ? 'إرسال التذكرة' : 'Submit Ticket'}
            </button>
          </form>

          <div className="lg:col-span-7 rounded-2xl bg-white dark:bg-[#0F2942] border border-[#E5E7EB] dark:border-sky-400/20 divide-y divide-[#E5E7EB] dark:divide-white/10">
            {tickets.length === 0 ? (
              <div className="p-10 text-center text-xs text-[#64748B] flex flex-col items-center gap-2">
                <HelpCircle className="w-6 h-6 text-[#0EA5E9]" />
                {isAr ? 'لا توجد تذاكر دعم مفتوحة حالياً.' : 'No tickets yet.'}
              </div>
            ) : (
              tickets.map((t) => (
                <div key={t.id} className="p-4 text-xs space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-extrabold text-[#0F2942] dark:text-white">{t.subject}</span>
                    <span className="font-mono-tabular text-[#0EA5E9] font-bold">{t.ticketNo} · {t.status}</span>
                  </div>
                  <p className="text-[#64748B] dark:text-slate-300">{t.message}</p>
                  {t.adminReply && (
                    <div className="mt-2 p-2.5 rounded-xl bg-sky-50 dark:bg-sky-900/30 text-[#0F2942] dark:text-sky-100">
                      <span className="font-bold">{isAr ? 'رد الدعم:' : 'Reply:'}</span> {t.adminReply}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* ORDER SHEET MODAL (ZERO provider leakage) */}
      {activeService && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <form
            onSubmit={handleSubmitOrder}
            className="w-full max-w-lg rounded-t-3xl sm:rounded-3xl bg-white dark:bg-[#0F2942] border border-[#E5E7EB] dark:border-sky-400/20 p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-extrabold text-[#0F2942] dark:text-white">
                  {isAr ? activeService.nameAr : activeService.nameEn}
                </h3>
                <p className="text-xs text-[#64748B] dark:text-slate-300 mt-0.5">
                  {activeService.descriptionAr}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveService(null)}
                className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-white/10"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {!activeService.purchasable && (
              <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-700/40 text-xs text-amber-800 dark:text-amber-200 font-semibold">
                {isAr
                  ? 'هذه الخدمة معروضة ضمن كتالوج نبض كاش وقيد التجهيز التشغيلي حالياً — لا يتم خصم أي مبلغ حتى تفعيلها رسمياً.'
                  : 'This service is coming soon and cannot be purchased yet.'}
              </div>
            )}

            <div className="space-y-2">
              <label className="text-xs font-bold text-[#0F2942] dark:text-slate-200">
                {isAr ? 'اختر الباقة' : 'Select Package'}
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {activeService.packages.map((pk) => {
                  const selected = pk.id === selectedPackageId;
                  return (
                    <button
                      key={pk.id}
                      type="button"
                      onClick={() => setSelectedPackageId(pk.id)}
                      className={`p-3 rounded-xl border text-start text-xs transition-colors ${
                        selected
                          ? 'border-[#1D4ED8] bg-sky-50 dark:bg-sky-900/30'
                          : 'border-[#E5E7EB] dark:border-white/15'
                      }`}
                    >
                      <div className="font-extrabold text-[#0F2942] dark:text-white">{pk.nameAr}</div>
                      <div className="font-mono-tabular font-bold text-[#1D4ED8] dark:text-sky-300 mt-1">
                        {formatMoney(pk.priceMinor, pk.currency)}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-[#0F2942] dark:text-slate-200">
                {isAr ? 'رقم الهاتف / معرف اللاعب / البريد الإلكتروني المستفيد' : 'Target Identifier'}
              </label>
              <input
                type="text"
                value={targetIdentifier}
                onChange={(e) => setTargetIdentifier(e.target.value)}
                disabled={!activeService.purchasable}
                placeholder={isAr ? 'مثال: 059XXXXXXX أو معرف اللاعب' : 'Phone or Player ID'}
                className="w-full min-h-[44px] px-3 rounded-xl border border-[#E5E7EB] dark:border-sky-400/20 bg-[#F7FAFC] dark:bg-[#071525] text-sm disabled:opacity-50"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setActiveService(null)}
                className="min-h-[44px] px-4 rounded-xl border border-[#E5E7EB] dark:border-white/15 text-xs font-bold"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={!activeService.purchasable || submittingOrder}
                className="min-h-[44px] px-5 rounded-xl bg-gradient-to-l from-[#1D4ED8] to-[#0EA5E9] text-white text-xs font-bold inline-flex items-center gap-2 disabled:opacity-45"
              >
                {submittingOrder ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                {isAr ? 'تأكيد الطلب عبر نبض كاش' : 'Confirm Order'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
