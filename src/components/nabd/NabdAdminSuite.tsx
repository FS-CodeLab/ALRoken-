import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Code2,
  Copy,
  KeyRound,
  Layers,
  Loader2,
  MessageSquare,
  Plug,
  Plus,
  RefreshCw,
  ShieldAlert,
  Store,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import { getAuthHeaders } from '../../lib/firebase';
import { parseApiJson } from '../../lib/httpClient';
import { NabdLogo } from './NabdLogo';

type AdminSubTab = 'overview' | 'providers' | 'services' | 'merchants' | 'docs' | 'orders_tickets';

interface DashboardData {
  kpis: {
    totalWallets: number;
    totalOrders: number;
    ordersToday: number;
    totalVolumeMinor: number;
    totalCommissionsMinor: number;
    successfulOrders: number;
    failedOrders: number;
    activeProviders: number;
    disabledProviders: number;
    totalMerchants: number;
    openTickets: number;
    enabledGateways: number;
  };
  paymentGateways: Array<{
    id: string;
    code: string;
    nameAr: string;
    currency: string;
    isEnabled: boolean;
    readinessStatus: string;
    noteAr: string;
  }>;
  tickets: Array<{
    id: string;
    ticketNo: string;
    userEmail: string;
    subject: string;
    message: string;
    status: string;
    adminReply: string | null;
    createdAt: string;
  }>;
  auditLogs: Array<{
    id: string;
    actorRole: string;
    action: string;
    entityType: string;
    detail: string;
    createdAt: string;
  }>;
}

interface AdminProvider {
  id: string;
  internalName: string;
  code: string;
  serviceType: string;
  baseUrl: string;
  authType: 'API_KEY' | 'BASIC' | 'BEARER' | 'OAUTH2' | 'HMAC' | 'NONE';
  httpMethod: 'GET' | 'POST' | 'PUT' | 'PATCH';
  contentFormat: 'JSON' | 'XML' | 'FORM';
  customHeaders: Record<string, string>;
  requestTemplate: string;
  responseMapping: string;
  timeoutMs: number;
  retryMax: number;
  mode: 'SANDBOX' | 'PRODUCTION';
  status: 'ACTIVE' | 'DISABLED' | 'INCOMPLETE' | 'TESTING' | 'FAILED';
  currency: string;
  lastTestStatus: string;
  lastTestLatencyMs: number | null;
  lastTestError: string | null;
  credentialStatus: Record<string, { configured: boolean; maskedHint: string }>;
}

interface AdminService {
  id: string;
  categorySlug: string;
  nameAr: string;
  nameEn: string;
  descriptionAr: string;
  isActive: boolean;
  isVisibleToCitizen: boolean;
  readinessStatus: string;
  commissionBps: number;
  packages: Array<{ id: string; nameAr: string; priceMinor: number; currency: string; isActive: boolean }>;
  providerLinks: Array<{ providerId: string; externalServiceCode: string; isPrimary: boolean; priority: number; isActive: boolean; costMinor: number }>;
}

interface AdminMerchant {
  id: string;
  businessName: string;
  merchantCode: string;
  ownerEmail: string;
  status: string;
  commissionBps: number;
  totalVolumeMinor: number;
  totalRequests: number;
  apiKeys: Array<{ keyId: string; maskedKey: string; status: string; createdAt: string; lastUsedAt: string | null }>;
}

interface AdminOrder {
  id: string;
  referenceNo: string;
  serviceNameAr: string;
  packageNameAr: string | null;
  assignedProviderId: string | null;
  targetIdentifier: string;
  totalMinor: number;
  currency: string;
  status: string;
  createdAt: string;
}

function fmtUsd(minor: number, cur = 'USD'): string {
  return `${(minor / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${cur}`;
}

export const NabdAdminSuite: React.FC = () => {
  const [tab, setTab] = useState<AdminSubTab>('overview');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [providers, setProviders] = useState<AdminProvider[]>([]);
  const [categories, setCategories] = useState<Array<{ slug: string; nameAr: string }>>([]);
  const [services, setServices] = useState<AdminService[]>([]);
  const [merchants, setMerchants] = useState<AdminMerchant[]>([]);
  const [orders, setOrders] = useState<AdminOrder[]>([]);

  // Provider builder form state
  const [provForm, setProvForm] = useState({
    id: '',
    internalName: '',
    code: '',
    serviceType: 'DIGITAL_TOPUP',
    baseUrl: '',
    authType: 'API_KEY' as AdminProvider['authType'],
    httpMethod: 'POST' as AdminProvider['httpMethod'],
    contentFormat: 'JSON' as AdminProvider['contentFormat'],
    customHeadersText: '{}',
    requestTemplate: '{"sku":"{{externalServiceCode}}","target":"{{targetIdentifier}}"}',
    responseMapping: '{"status":"data.status","ref":"data.transaction_id"}',
    timeoutMs: 10000,
    retryMax: 2,
    mode: 'SANDBOX' as 'SANDBOX' | 'PRODUCTION',
    apiKey: '',
    accessToken: '',
    apiUsername: '',
    apiPassword: '',
  });

  // Service form state
  const [svcForm, setSvcForm] = useState({
    id: '',
    nameAr: '',
    nameEn: '',
    categorySlug: 'gaming',
    descriptionAr: '',
    commissionBps: 250,
    isActive: false,
    isVisibleToCitizen: true,
    linkedProviderId: '',
    externalServiceCode: '',
    pkgNameAr: 'باقة قياسية',
    pkgPriceUsd: '5.00',
  });

  // Merchant form & once-only key modal
  const [merchantForm, setMerchantForm] = useState({ businessName: '', ownerEmail: '', webhookUrl: '' });
  const [issuedKeyOnce, setIssuedKeyOnce] = useState<{ keyId: string; secretOnce: string } | null>(null);

  // Ticket reply state
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const headers = await getAuthHeaders();
      const [dRes, pRes, sRes, mRes, oRes] = await Promise.all([
        fetch('/api/admin/nabd/dashboard', { headers }),
        fetch('/api/admin/nabd/providers', { headers }),
        fetch('/api/admin/nabd/services', { headers }),
        fetch('/api/admin/nabd/merchants', { headers }),
        fetch('/api/admin/nabd/orders', { headers }),
      ]);
      const d = await parseApiJson<DashboardData>(dRes);
      const p = await parseApiJson<{ providers: AdminProvider[] }>(pRes);
      const s = await parseApiJson<{ categories: Array<{ slug: string; nameAr: string }>; services: AdminService[] }>(sRes);
      const m = await parseApiJson<{ merchants: AdminMerchant[] }>(mRes);
      const o = await parseApiJson<{ orders: AdminOrder[] }>(oRes);
      setDashboard(d);
      setProviders(p.providers || []);
      setCategories(s.categories || []);
      setServices(s.services || []);
      setMerchants(m.merchants || []);
      setOrders(o.orders || []);
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'تعذر تحميل بيانات مركز نبض كاش الإداري.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleSaveProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyId('save_provider');
    setBanner(null);
    try {
      let customHeaders: Record<string, string> = {};
      try {
        customHeaders = JSON.parse(provForm.customHeadersText || '{}');
      } catch {
        throw new Error('صيغة Custom Headers JSON غير صالحة.');
      }
      const headers = await getAuthHeaders();
      const res = await fetch('/api/admin/nabd/providers', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: provForm.id || undefined,
          internalName: provForm.internalName,
          code: provForm.code,
          serviceType: provForm.serviceType,
          baseUrl: provForm.baseUrl,
          authType: provForm.authType,
          httpMethod: provForm.httpMethod,
          contentFormat: provForm.contentFormat,
          customHeaders,
          requestTemplate: provForm.requestTemplate,
          responseMapping: provForm.responseMapping,
          timeoutMs: Number(provForm.timeoutMs),
          retryMax: Number(provForm.retryMax),
          mode: provForm.mode,
          credentials: {
            ...(provForm.apiKey ? { apiKey: provForm.apiKey } : {}),
            ...(provForm.accessToken ? { accessToken: provForm.accessToken } : {}),
            ...(provForm.apiUsername ? { apiUsername: provForm.apiUsername } : {}),
            ...(provForm.apiPassword ? { apiPassword: provForm.apiPassword } : {}),
          },
        }),
      });
      await parseApiJson(res);
      setBanner({ kind: 'success', text: 'تم حفظ إعدادات المورد مشفرة على الخادم. اضغط «اختبار اتصال المورد» قبل التفعيل.' });
      setProvForm((prev) => ({ ...prev, apiKey: '', accessToken: '', apiPassword: '' }));
      await loadAll();
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'تعذر حفظ المورد.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleTestProvider = async (providerId: string) => {
    setBusyId(`test_${providerId}`);
    setBanner(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/admin/nabd/providers/${providerId}/test`, {
        method: 'POST',
        headers,
      });
      const data = await res.json();
      setBanner({
        kind: data.ok ? 'success' : 'error',
        text: data.ok
          ? `نجح الاتصال بالمورد (${data.latencyMs}ms · HTTP ${data.httpStatus})`
          : data.error || `فشل اختبار الاتصال (${data.status})`,
      });
      await loadAll();
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'فشل اختبار الاتصال.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleProviderStatus = async (providerId: string, status: AdminProvider['status']) => {
    setBusyId(`status_${providerId}`);
    setBanner(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/admin/nabd/providers/${providerId}/status`, {
        method: 'PATCH',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      await parseApiJson(res);
      setBanner({ kind: 'success', text: `تم تحديث حالة المورد إلى ${status}.` });
      await loadAll();
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'تعذر تحديث حالة المورد.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveService = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyId('save_service');
    setBanner(null);
    try {
      const priceMinor = Math.max(1, Math.round(Number(svcForm.pkgPriceUsd || '1') * 100));
      const headers = await getAuthHeaders();
      const payload = {
        id: svcForm.id || undefined,
        nameAr: svcForm.nameAr,
        nameEn: svcForm.nameEn || svcForm.nameAr,
        categorySlug: svcForm.categorySlug,
        descriptionAr: svcForm.descriptionAr,
        commissionBps: Number(svcForm.commissionBps),
        isActive: svcForm.isActive,
        isVisibleToCitizen: svcForm.isVisibleToCitizen,
        packages: [
          {
            id: `pkg_${Date.now()}`,
            nameAr: svcForm.pkgNameAr || 'باقة قياسية',
            nameEn: svcForm.pkgNameAr || 'Standard Package',
            descriptionAr: '',
            billingType: 'FIXED',
            priceMinor,
            currency: 'USD',
            isActive: svcForm.isActive,
            resellerRightsVerified: false,
          },
        ],
        providerLinks: svcForm.linkedProviderId
          ? [
              {
                providerId: svcForm.linkedProviderId,
                externalServiceCode: svcForm.externalServiceCode || 'DEFAULT',
                isPrimary: true,
                priority: 1,
                isActive: true,
                costMinor: Math.max(0, priceMinor - 20),
              },
            ]
          : [],
      };
      const res = await fetch('/api/admin/nabd/services', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      await parseApiJson(res);
      setBanner({ kind: 'success', text: 'تم حفظ الخدمة والباقة. لن تصبح متاحة للشراء إلا عند ربطها بمورد ACTIVE + CONNECTED.' });
      setSvcForm((p) => ({ ...p, id: '', nameAr: '', nameEn: '', descriptionAr: '' }));
      await loadAll();
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'تعذر حفظ الخدمة.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteService = async (serviceId: string) => {
    setBusyId(`del_${serviceId}`);
    setBanner(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/admin/nabd/services/${serviceId}`, { method: 'DELETE', headers });
      await parseApiJson(res);
      setBanner({ kind: 'success', text: 'تم حذف الخدمة غير المستخدمة بأمان.' });
      await loadAll();
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'تعذر حذف الخدمة.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateMerchant = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyId('create_merchant');
    setBanner(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/admin/nabd/merchants', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify(merchantForm),
      });
      await parseApiJson(res);
      setMerchantForm({ businessName: '', ownerEmail: '', webhookUrl: '' });
      setBanner({ kind: 'success', text: 'تم إنشاء حساب التاجر بنجاح.' });
      await loadAll();
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'تعذر إنشاء التاجر.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleIssueKey = async (merchantId: string) => {
    setBusyId(`key_${merchantId}`);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/admin/nabd/merchants/${merchantId}/keys`, { method: 'POST', headers });
      const data = await parseApiJson<{ keyId: string; secretOnce: string }>(res);
      setIssuedKeyOnce({ keyId: data.keyId, secretOnce: data.secretOnce });
      await loadAll();
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'تعذر إصدار المفتاح.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleRevokeKey = async (merchantId: string, keyId: string) => {
    setBusyId(`rev_${keyId}`);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/admin/nabd/merchants/${merchantId}/keys/${keyId}`, { method: 'DELETE', headers });
      await parseApiJson(res);
      setBanner({ kind: 'success', text: 'تم إلغاء مفتاح التاجر فوراً.' });
      await loadAll();
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'تعذر إلغاء المفتاح.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleReplyTicket = async (ticketId: string) => {
    const reply = (replyDrafts[ticketId] || '').trim();
    if (!reply) return;
    setBusyId(`tkt_${ticketId}`);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/admin/nabd/tickets/${ticketId}/reply`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ reply, status: 'RESOLVED' }),
      });
      await parseApiJson(res);
      setReplyDrafts((p) => ({ ...p, [ticketId]: '' }));
      setBanner({ kind: 'success', text: 'تم إرسال الرد وإشعار المواطن بنجاح.' });
      await loadAll();
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'تعذر إرسال الرد.' });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="rounded-3xl bg-gradient-to-l from-[#0F2942] via-[#1D4ED8] to-[#0EA5E9] text-white p-6 flex flex-wrap items-center justify-between gap-4 shadow-md">
        <div className="flex items-center gap-3">
          <NabdLogo variant="icon" size="md" inverted />
          <div>
            <h2 className="text-xl font-extrabold">NABD CASH V1 — مركز الموردين والخدمات وبوابة التجار</h2>
            <p className="text-xs text-sky-100 mt-0.5">
              إدارة الموردين الديناميكيين · منشئ طلبات API المرئي · الخدمات والباقات · بوابة التجار HMAC-SHA256
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={loadAll}
          className="min-h-[42px] px-4 rounded-xl bg-white/15 hover:bg-white/25 text-xs font-bold inline-flex items-center gap-2"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          تحديث البيانات
        </button>
      </div>

      {banner && (
        <div
          className={`p-3.5 rounded-2xl border text-xs font-bold flex items-center justify-between gap-3 ${
            banner.kind === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-700/40 text-emerald-800 dark:text-emerald-200'
              : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-700/40 text-red-800 dark:text-red-200'
          }`}
        >
          <span>{banner.text}</span>
          <button type="button" onClick={() => setBanner(null)}><X className="w-4 h-4" /></button>
        </div>
      )}

      {/* Sub-Tabs */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {[
          { id: 'overview', label: 'نظرة عامة والبوابات', icon: Activity },
          { id: 'providers', label: 'الموردون ومنشئ API', icon: Plug },
          { id: 'services', label: 'الخدمات والباقات', icon: Layers },
          { id: 'merchants', label: 'بوابة التجار API', icon: Store },
          { id: 'docs', label: 'توثيق API للتجار', icon: Code2 },
          { id: 'orders_tickets', label: 'الطلبات والدعم والتدقيق', icon: MessageSquare },
        ].map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id as AdminSubTab)}
              className={`min-h-[42px] px-4 rounded-xl text-xs font-bold inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors ${
                active
                  ? 'bg-[#1D4ED8] text-white'
                  : 'bg-white dark:bg-[#0F2942] border border-[#E5E7EB] dark:border-sky-400/20 text-[#0F2942] dark:text-slate-200 hover:border-[#0EA5E9]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {/* OVERVIEW */}
      {tab === 'overview' && dashboard && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              { label: 'محافظ نبض كاش', val: dashboard.kpis.totalWallets, icon: Wallet },
              { label: 'إجمالي الطلبات', val: dashboard.kpis.totalOrders, icon: Layers },
              { label: 'حجم المبيعات الناجحة', val: fmtUsd(dashboard.kpis.totalVolumeMinor), icon: Activity },
              { label: 'الموردون النشطون / المعطلون', val: `${dashboard.kpis.activeProviders} / ${dashboard.kpis.disabledProviders}`, icon: Plug },
              { label: 'الطلبات الناجحة / الفاشلة', val: `${dashboard.kpis.successfulOrders} / ${dashboard.kpis.failedOrders}`, icon: CheckCircle2 },
              { label: 'حسابات التجار API', val: dashboard.kpis.totalMerchants, icon: Store },
              { label: 'تذاكر الدعم المفتوحة', val: dashboard.kpis.openTickets, icon: MessageSquare },
              { label: 'إجمالي العمولات', val: fmtUsd(dashboard.kpis.totalCommissionsMinor), icon: KeyRound },
            ].map((k) => {
              const Icon = k.icon;
              return (
                <div key={k.label} className="rounded-2xl bg-white dark:bg-[#0F2942] border border-[#E5E7EB] dark:border-sky-400/20 p-4">
                  <div className="flex items-center justify-between text-xs text-[#64748B] dark:text-slate-300">
                    <span>{k.label}</span>
                    <Icon className="w-4 h-4 text-[#0EA5E9]" />
                  </div>
                  <div className="text-xl font-extrabold font-mono-tabular text-[#0F2942] dark:text-white mt-2">
                    {k.val}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="rounded-2xl bg-white dark:bg-[#0F2942] border border-[#E5E7EB] dark:border-sky-400/20 p-5 space-y-3">
            <h3 className="text-sm font-extrabold text-[#0F2942] dark:text-white">
              سجل بوابات الدفع (تم تعطيل البوابات غير المكتملة وإخفاؤها عن المواطن)
            </h3>
            <div className="divide-y divide-[#E5E7EB] dark:divide-white/10">
              {dashboard.paymentGateways.map((g) => (
                <div key={g.id} className="py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div>
                    <div className="font-extrabold text-[#0F2942] dark:text-white">{g.nameAr}</div>
                    <div className="text-[#64748B] dark:text-slate-300 mt-0.5">{g.noteAr}</div>
                  </div>
                  <div className="font-mono-tabular font-bold">
                    <span className={g.isEnabled ? 'text-amber-600' : 'text-red-600'}>
                      {g.readinessStatus} · {g.isEnabled ? 'مفعل (Sandbox)' : 'معطل'}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* PROVIDERS & VISUAL API BUILDER */}
      {tab === 'providers' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form onSubmit={handleSaveProvider} className="lg:col-span-5 rounded-2xl bg-white dark:bg-[#0F2942] border border-[#E5E7EB] dark:border-sky-400/20 p-5 space-y-3 text-xs">
            <h3 className="text-sm font-extrabold text-[#0F2942] dark:text-white flex items-center gap-2">
              <Plus className="w-4 h-4 text-[#0EA5E9]" />
              منشئ ربط الموردين الديناميكي (Visual API Builder)
            </h3>
            <div className="grid grid-cols-2 gap-2.5">
              <input
                required
                placeholder="الاسم الداخلي للمورد"
                value={provForm.internalName}
                onChange={(e) => setProvForm((p) => ({ ...p, internalName: e.target.value }))}
                className="min-h-[40px] px-3 rounded-xl border border-[#E5E7EB] dark:border-white/15 bg-[#F7FAFC] dark:bg-[#071525]"
              />
              <input
                required
                placeholder="كود المورد (مثل global_topup)"
                value={provForm.code}
                onChange={(e) => setProvForm((p) => ({ ...p, code: e.target.value }))}
                className="min-h-[40px] px-3 rounded-xl border border-[#E5E7EB] dark:border-white/15 bg-[#F7FAFC] dark:bg-[#071525] font-mono-tabular"
              />
            </div>
            <input
              placeholder="Base URL (HTTPS فقط)"
              value={provForm.baseUrl}
              onChange={(e) => setProvForm((p) => ({ ...p, baseUrl: e.target.value }))}
              className="w-full min-h-[40px] px-3 rounded-xl border border-[#E5E7EB] dark:border-white/15 bg-[#F7FAFC] dark:bg-[#071525] font-mono-tabular"
              dir="ltr"
            />
            <div className="grid grid-cols-3 gap-2">
              <select
                value={provForm.authType}
                onChange={(e) => setProvForm((p) => ({ ...p, authType: e.target.value as AdminProvider['authType'] }))}
                className="min-h-[40px] px-2 rounded-xl border border-[#E5E7EB] dark:border-white/15 bg-[#F7FAFC] dark:bg-[#071525]"
              >
                {['API_KEY', 'BEARER', 'BASIC', 'OAUTH2', 'HMAC', 'NONE'].map((a) => <option key={a} value={a}>{a}</option>)}
              </select>
              <select
                value={provForm.httpMethod}
                onChange={(e) => setProvForm((p) => ({ ...p, httpMethod: e.target.value as AdminProvider['httpMethod'] }))}
                className="min-h-[40px] px-2 rounded-xl border border-[#E5E7EB] dark:border-white/15 bg-[#F7FAFC] dark:bg-[#071525]"
              >
                {['GET', 'POST', 'PUT', 'PATCH'].map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
              <select
                value={provForm.mode}
                onChange={(e) => setProvForm((p) => ({ ...p, mode: e.target.value as 'SANDBOX' | 'PRODUCTION' }))}
                className="min-h-[40px] px-2 rounded-xl border border-[#E5E7EB] dark:border-white/15 bg-[#F7FAFC] dark:bg-[#071525]"
              >
                <option value="SANDBOX">SANDBOX</option>
                <option value="PRODUCTION">PRODUCTION</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="password"
                placeholder="API Key (تُشفّر ولا تُعرض لاحقاً)"
                value={provForm.apiKey}
                onChange={(e) => setProvForm((p) => ({ ...p, apiKey: e.target.value }))}
                className="min-h-[40px] px-3 rounded-xl border border-[#E5E7EB] dark:border-white/15 bg-[#F7FAFC] dark:bg-[#071525]"
              />
              <input
                type="password"
                placeholder="Bearer Access Token (اختياري)"
                value={provForm.accessToken}
                onChange={(e) => setProvForm((p) => ({ ...p, accessToken: e.target.value }))}
                className="min-h-[40px] px-3 rounded-xl border border-[#E5E7EB] dark:border-white/15 bg-[#F7FAFC] dark:bg-[#071525]"
              />
            </div>
            <textarea
              rows={2}
              value={provForm.customHeadersText}
              onChange={(e) => setProvForm((p) => ({ ...p, customHeadersText: e.target.value }))}
              placeholder='Custom Headers JSON e.g. {"X-Tenant":"1"}'
              className="w-full p-2.5 rounded-xl border border-[#E5E7EB] dark:border-white/15 bg-[#F7FAFC] dark:bg-[#071525] font-mono-tabular"
              dir="ltr"
            />
            <textarea
              rows={2}
              value={provForm.requestTemplate}
              onChange={(e) => setProvForm((p) => ({ ...p, requestTemplate: e.target.value }))}
              placeholder="Request Body Template"
              className="w-full p-2.5 rounded-xl border border-[#E5E7EB] dark:border-white/15 bg-[#F7FAFC] dark:bg-[#071525] font-mono-tabular"
              dir="ltr"
            />
            <textarea
              rows={2}
              value={provForm.responseMapping}
              onChange={(e) => setProvForm((p) => ({ ...p, responseMapping: e.target.value }))}
              placeholder="Response Mapping JSON"
              className="w-full p-2.5 rounded-xl border border-[#E5E7EB] dark:border-white/15 bg-[#F7FAFC] dark:bg-[#071525] font-mono-tabular"
              dir="ltr"
            />
            <button
              type="submit"
              disabled={busyId === 'save_provider'}
              className="w-full min-h-[42px] rounded-xl bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-bold inline-flex items-center justify-center gap-2"
            >
              {busyId === 'save_provider' && <Loader2 className="w-4 h-4 animate-spin" />}
              حفظ المورد في الخزنة المشفرة
            </button>
          </form>

          <div className="lg:col-span-7 space-y-3">
            {providers.map((p) => (
              <div key={p.id} className="rounded-2xl bg-white dark:bg-[#0F2942] border border-[#E5E7EB] dark:border-sky-400/20 p-4 text-xs space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-extrabold text-sm text-[#0F2942] dark:text-white">{p.internalName}</div>
                    <div className="font-mono-tabular text-[#64748B] dark:text-slate-300">
                      {p.code} · {p.authType} · {p.mode} · {p.baseUrl || 'بدون Base URL'}
                    </div>
                  </div>
                  <div className="font-mono-tabular font-bold">
                    <span className={p.status === 'ACTIVE' ? 'text-emerald-600' : p.status === 'INCOMPLETE' ? 'text-amber-600' : 'text-red-600'}>
                      {p.status} · {p.lastTestStatus}
                    </span>
                  </div>
                </div>
                {p.lastTestError && (
                  <p className="text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 p-2 rounded-lg">
                    {p.lastTestError}
                  </p>
                )}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E5E7EB] dark:border-white/10">
                  <div className="text-[#64748B] font-mono-tabular">
                    {Object.entries(p.credentialStatus || {}).map(([k, v]) => `${k}: ${v.maskedHint}`).join(' · ') || 'لا توجد مفاتيح محفوظة'}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleTestProvider(p.id)}
                      disabled={busyId === `test_${p.id}`}
                      className="min-h-[36px] px-3 rounded-lg bg-[#0EA5E9] text-white font-bold inline-flex items-center gap-1.5"
                    >
                      {busyId === `test_${p.id}` && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      اختبار اتصال المورد
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggleProviderStatus(p.id, p.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE')}
                      className="min-h-[36px] px-3 rounded-lg border border-[#E5E7EB] dark:border-white/20 font-bold"
                    >
                      {p.status === 'ACTIVE' ? 'تعطيل' : 'تفعيل'}
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* SERVICES & PACKAGES */}
      {tab === 'services' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form onSubmit={handleSaveService} className="lg:col-span-4 rounded-2xl bg-white dark:bg-[#0F2942] border border-[#E5E7EB] dark:border-sky-400/20 p-5 space-y-3 text-xs">
            <h3 className="text-sm font-extrabold text-[#0F2942] dark:text-white">إضافة / تحديث خدمة رقمية</h3>
            <input required placeholder="اسم الخدمة بالعربية" value={svcForm.nameAr} onChange={(e) => setSvcForm((p) => ({ ...p, nameAr: e.target.value }))} className="w-full min-h-[40px] px-3 rounded-xl border border-[#E5E7EB] dark:border-white/15 bg-[#F7FAFC] dark:bg-[#071525]" />
            <select value={svcForm.categorySlug} onChange={(e) => setSvcForm((p) => ({ ...p, categorySlug: e.target.value }))} className="w-full min-h-[40px] px-3 rounded-xl border border-[#E5E7EB] dark:border-white/15 bg-[#F7FAFC] dark:bg-[#071525]">
              {categories.map((c) => <option key={c.slug} value={c.slug}>{c.nameAr}</option>)}
            </select>
            <textarea rows={2} placeholder="وصف الخدمة للمواطن (بدون أسماء موردين)" value={svcForm.descriptionAr} onChange={(e) => setSvcForm((p) => ({ ...p, descriptionAr: e.target.value }))} className="w-full p-2.5 rounded-xl border border-[#E5E7EB] dark:border-white/15 bg-[#F7FAFC] dark:bg-[#071525]" />
            <div className="grid grid-cols-2 gap-2">
              <input placeholder="اسم الباقة" value={svcForm.pkgNameAr} onChange={(e) => setSvcForm((p) => ({ ...p, pkgNameAr: e.target.value }))} className="min-h-[40px] px-3 rounded-xl border border-[#E5E7EB] dark:border-white/15 bg-[#F7FAFC] dark:bg-[#071525]" />
              <input type="number" step="0.01" placeholder="السعر USD" value={svcForm.pkgPriceUsd} onChange={(e) => setSvcForm((p) => ({ ...p, pkgPriceUsd: e.target.value }))} className="min-h-[40px] px-3 rounded-xl border border-[#E5E7EB] dark:border-white/15 bg-[#F7FAFC] dark:bg-[#071525] font-mono-tabular" />
            </div>
            <select value={svcForm.linkedProviderId} onChange={(e) => setSvcForm((p) => ({ ...p, linkedProviderId: e.target.value }))} className="w-full min-h-[40px] px-3 rounded-xl border border-[#E5E7EB] dark:border-white/15 bg-[#F7FAFC] dark:bg-[#071525]">
              <option value="">بدون مورد مربوط (تبقى قريباً)</option>
              {providers.map((p) => <option key={p.id} value={p.id}>{p.internalName} ({p.status})</option>)}
            </select>
            <label className="flex items-center gap-2 font-bold">
              <input type="checkbox" checked={svcForm.isActive} onChange={(e) => setSvcForm((p) => ({ ...p, isActive: e.target.checked }))} />
              تفعيل الخدمة عند تحقق ربط المورد
            </label>
            <button type="submit" disabled={busyId === 'save_service'} className="w-full min-h-[42px] rounded-xl bg-[#1D4ED8] text-white font-bold">
              حفظ الخدمة والباقة
            </button>
          </form>

          <div className="lg:col-span-8 rounded-2xl bg-white dark:bg-[#0F2942] border border-[#E5E7EB] dark:border-sky-400/20 divide-y divide-[#E5E7EB] dark:divide-white/10">
            {services.map((s) => (
              <div key={s.id} className="p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div>
                  <div className="font-extrabold text-[#0F2942] dark:text-white">{s.nameAr}</div>
                  <div className="text-[#64748B] mt-0.5">
                    {s.categorySlug} · {s.packages.length} باقات · {s.providerLinks.length} مورد مربوط
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <span className={`font-bold ${s.readinessStatus === 'READY' ? 'text-emerald-600' : 'text-amber-600'}`}>
                    {s.readinessStatus}
                  </span>
                  <button type="button" onClick={() => handleDeleteService(s.id)} className="p-2 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30" title="حذف خدمة غير مستخدمة">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* MERCHANT API GATEWAY */}
      {tab === 'merchants' && (
        <div className="space-y-4">
          {issuedKeyOnce && (
            <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 text-xs space-y-2">
              <div className="font-extrabold text-amber-900 dark:text-amber-200 flex items-center gap-2">
                <ShieldAlert className="w-4 h-4" />
                احفظ المفتاح السري الآن — لن يظهر مرة أخرى أبداً!
              </div>
              <div className="font-mono-tabular flex flex-wrap items-center gap-3">
                <span>Key ID: <strong>{issuedKeyOnce.keyId}</strong></span>
                <span>Secret: <strong>{issuedKeyOnce.secretOnce}</strong></span>
                <button
                  type="button"
                  onClick={() => navigator.clipboard?.writeText(`${issuedKeyOnce.keyId}:${issuedKeyOnce.secretOnce}`)}
                  className="px-2.5 py-1 rounded-lg bg-amber-200 dark:bg-amber-800 font-bold inline-flex items-center gap-1"
                >
                  <Copy className="w-3 h-3" /> نسخ
                </button>
                <button type="button" onClick={() => setIssuedKeyOnce(null)} className="underline">إغلاق</button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <form onSubmit={handleCreateMerchant} className="lg:col-span-4 rounded-2xl bg-white dark:bg-[#0F2942] border border-[#E5E7EB] dark:border-sky-400/20 p-5 space-y-3 text-xs">
              <h3 className="text-sm font-extrabold">تسجيل تاجر API جديد</h3>
              <input required placeholder="اسم المتجر / الشركة" value={merchantForm.businessName} onChange={(e) => setMerchantForm((p) => ({ ...p, businessName: e.target.value }))} className="w-full min-h-[40px] px-3 rounded-xl border border-[#E5E7EB] dark:border-white/15 bg-[#F7FAFC] dark:bg-[#071525]" />
              <input required type="email" placeholder="البريد الإلكتروني للتاجر" value={merchantForm.ownerEmail} onChange={(e) => setMerchantForm((p) => ({ ...p, ownerEmail: e.target.value }))} className="w-full min-h-[40px] px-3 rounded-xl border border-[#E5E7EB] dark:border-white/15 bg-[#F7FAFC] dark:bg-[#071525]" />
              <input placeholder="Webhook URL (اختياري HTTPS)" value={merchantForm.webhookUrl} onChange={(e) => setMerchantForm((p) => ({ ...p, webhookUrl: e.target.value }))} className="w-full min-h-[40px] px-3 rounded-xl border border-[#E5E7EB] dark:border-white/15 bg-[#F7FAFC] dark:bg-[#071525]" dir="ltr" />
              <button type="submit" disabled={busyId === 'create_merchant'} className="w-full min-h-[42px] rounded-xl bg-[#1D4ED8] text-white font-bold">
                إنشاء حساب تاجر
              </button>
            </form>

            <div className="lg:col-span-8 space-y-3">
              {merchants.length === 0 ? (
                <div className="rounded-2xl bg-white dark:bg-[#0F2942] border border-[#E5E7EB] dark:border-sky-400/20 p-8 text-center text-xs text-[#64748B]">
                  لا يوجد تجار مسجلون بعد.
                </div>
              ) : (
                merchants.map((m) => (
                  <div key={m.id} className="rounded-2xl bg-white dark:bg-[#0F2942] border border-[#E5E7EB] dark:border-sky-400/20 p-4 text-xs space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-extrabold text-sm">{m.businessName} · <span className="font-mono-tabular text-[#0EA5E9]">{m.merchantCode}</span></div>
                        <div className="text-[#64748B]">{m.ownerEmail} · {m.totalRequests} طلب · {fmtUsd(m.totalVolumeMinor)}</div>
                      </div>
                      <button type="button" onClick={() => handleIssueKey(m.id)} className="min-h-[36px] px-3 rounded-lg bg-[#0EA5E9] text-white font-bold">
                        إصدار مفتاح API
                      </button>
                    </div>
                    {m.apiKeys.length > 0 && (
                      <div className="border-t border-[#E5E7EB] dark:border-white/10 pt-2 space-y-1.5">
                        {m.apiKeys.map((k) => (
                          <div key={k.keyId} className="flex items-center justify-between font-mono-tabular">
                            <span>{k.maskedKey} · {k.status}</span>
                            {k.status === 'ACTIVE' && (
                              <button type="button" onClick={() => handleRevokeKey(m.id, k.keyId)} className="text-red-600 font-bold">
                                إلغاء
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* ARABIC MERCHANT API DOCS */}
      {tab === 'docs' && (
        <div className="rounded-2xl bg-white dark:bg-[#0F2942] border border-[#E5E7EB] dark:border-sky-400/20 p-6 space-y-4 text-xs leading-relaxed">
          <h3 className="text-base font-extrabold text-[#0F2942] dark:text-white">
            توثيق بوابة التجار الرسمية — NABD CASH Merchant API v1
          </h3>
          <p className="text-[#64748B] dark:text-slate-300">
            تستخدم البوابة توقيع <strong>HMAC-SHA256</strong> لحماية كل طلب ومنع التلاعب أو إعادة الإرسال (Replay Protection). صلاحية الطابع الزمني 5 دقائق.
          </p>
          <div className="rounded-xl bg-[#0F2942] text-sky-100 p-4 font-mono-tabular overflow-x-auto" dir="ltr">
            <pre>{`POST /api/merchant/v1/payments
Headers:
  X-Nabd-Key: nk_live_xxxxx
  X-Nabd-Timestamp: <unix_epoch_seconds>
  X-Nabd-Signature: HMAC_SHA256(secret, timestamp + "." + rawBody)
  Idempotency-Key: <unique-order-id>
  Content-Type: application/json

Body:
{
  "amountMinor": 1500,
  "currency": "USD",
  "customerRef": "INV-2027-001"
}

GET /api/merchant/v1/payments/:referenceNo`}</pre>
          </div>
        </div>
      )}

      {/* ORDERS, TICKETS & AUDIT LOG */}
      {tab === 'orders_tickets' && dashboard && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 text-xs">
          <div className="rounded-2xl bg-white dark:bg-[#0F2942] border border-[#E5E7EB] dark:border-sky-400/20 p-4 space-y-3">
            <h3 className="text-sm font-extrabold">أحدث طلبات الخدمات ({orders.length})</h3>
            <div className="divide-y divide-[#E5E7EB] dark:divide-white/10 max-h-96 overflow-y-auto">
              {orders.length === 0 ? <p className="py-6 text-center text-[#64748B]">لا توجد طلبات بعد.</p> : orders.map((o) => (
                <div key={o.id} className="py-2.5 flex justify-between gap-2">
                  <div>
                    <div className="font-bold">{o.serviceNameAr} · {o.referenceNo}</div>
                    <div className="text-[#64748B] font-mono-tabular">provider: {o.assignedProviderId || '—'} · {o.targetIdentifier}</div>
                  </div>
                  <div className="text-end font-mono-tabular font-bold">
                    <div>{fmtUsd(o.totalMinor, o.currency)}</div>
                    <div className="text-[#0EA5E9]">{o.status}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-2xl bg-white dark:bg-[#0F2942] border border-[#E5E7EB] dark:border-sky-400/20 p-4 space-y-3">
            <h3 className="text-sm font-extrabold">تذاكر الدعم الفني ({dashboard.tickets.length})</h3>
            <div className="divide-y divide-[#E5E7EB] dark:divide-white/10 max-h-96 overflow-y-auto">
              {dashboard.tickets.length === 0 ? <p className="py-6 text-center text-[#64748B]">لا توجد تذاكر دعم.</p> : dashboard.tickets.map((t) => (
                <div key={t.id} className="py-3 space-y-2">
                  <div className="font-bold">{t.ticketNo} · {t.subject} ({t.status})</div>
                  <p className="text-[#64748B]">{t.message}</p>
                  <div className="flex gap-2">
                    <input
                      placeholder="اكتب رد الإدارة..."
                      value={replyDrafts[t.id] || ''}
                      onChange={(e) => setReplyDrafts((p) => ({ ...p, [t.id]: e.target.value }))}
                      className="flex-1 min-h-[36px] px-3 rounded-lg border border-[#E5E7EB] dark:border-white/15 bg-[#F7FAFC] dark:bg-[#071525]"
                    />
                    <button type="button" onClick={() => handleReplyTicket(t.id)} className="px-3 rounded-lg bg-[#1D4ED8] text-white font-bold">
                      رد وإغلاق
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
