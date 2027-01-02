import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  KeyRound,
  Lock,
  MessageSquare,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Star,
  Trash2,
  Wifi,
  XCircle,
} from 'lucide-react';
import {
  configureMessagingProviderSecretsOnServer,
  deleteNonDefaultMessagingProvider,
  ensureDefaultMessagingProviderSeeded,
  fetchMessagingVaultStatus,
  sendMessagingProviderTestSms,
  setDefaultMessagingProvider,
  subscribeMessagingProviders,
  testMessagingProviderConnection,
  toggleMessagingProviderStatus,
  saveMessagingProviderMetadata,
  type MessagingAuthType,
  type MessagingContentType,
  type MessagingEnvironment,
  type MessagingHttpMethod,
  type MessagingProviderDoc,
  type MessagingServiceType,
  type ServerVaultStatusEntry,
} from '../../lib/messagingService';
import {
  SMS_AUTH_TYPE_LABELS,
  validateMessagingHttpsUrl,
} from '../../lib/providers/smsProviderAdapter';
import {
  PremiumButton,
  PremiumCard,
  PremiumModal,
  StatusBadge,
} from '../ui/RuknDesignSystem';

interface MessagingProvidersPanelProps {
  adminUid: string;
  adminEmail: string;
  onNotice: (notice: { ok: boolean; msg: string }) => void;
}

interface ProviderFormState {
  providerId?: string;
  providerName: string;
  companyName: string;
  serviceType: MessagingServiceType;
  accountName: string;
  senderId: string;
  senderName: string;
  baseUrl: string;
  apiEndpoint: string;
  httpMethod: MessagingHttpMethod;
  authType: MessagingAuthType;
  contentType: MessagingContentType;
  environment: MessagingEnvironment;
  enabled: boolean;
  isDefault: boolean;
  notes: string;
  // Vault-only ephemeral fields (NEVER written to Firestore)
  apiKey: string;
  apiSecret: string;
  password: string;
  bearerToken: string;
}

const EMPTY_FORM: ProviderFormState = {
  providerName: '',
  companyName: '',
  serviceType: 'SMS',
  accountName: '',
  senderId: '',
  senderName: 'RUKN',
  baseUrl: 'https://',
  apiEndpoint: '/api/send',
  httpMethod: 'POST',
  authType: 'BEARER',
  contentType: 'application/json',
  environment: 'PRODUCTION',
  enabled: true,
  isDefault: false,
  notes: '',
  apiKey: '',
  apiSecret: '',
  password: '',
  bearerToken: '',
};

export const MessagingProvidersPanel: React.FC<MessagingProvidersPanelProps> = ({
  adminUid,
  adminEmail,
  onNotice,
}) => {
  const [providers, setProviders] = useState<MessagingProviderDoc[]>([]);
  const [vaultMap, setVaultMap] = useState<Record<string, ServerVaultStatusEntry>>({});
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Add / Edit Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState<ProviderFormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  // Test SMS Modal
  const [testSmsTarget, setTestSmsTarget] = useState<MessagingProviderDoc | null>(null);
  const [testPhone, setTestPhone] = useState('059');
  const [testMessage, setTestMessage] = useState(
    'رسالة اختبار تقنية من منظومة محفظة الركن 2026 — بوابة الرسائل متصلة وتعمل بكفاءة.'
  );
  const [sendingTestSms, setSendingTestSms] = useState(false);

  // Delete Confirmation Modal
  const [deleteTarget, setDeleteTarget] = useState<MessagingProviderDoc | null>(null);

  const refreshVault = async () => {
    try {
      const map = await fetchMessagingVaultStatus();
      setVaultMap(map);
    } catch {
      // Non-fatal if vault status momentarily unreachable
    }
  };

  useEffect(() => {
    let active = true;
    void ensureDefaultMessagingProviderSeeded(adminUid).catch(() => {});
    void refreshVault();

    const unsub = subscribeMessagingProviders(
      (items) => {
        if (!active) return;
        setProviders(items);
        setLoading(false);
      },
      () => {
        if (active) setLoading(false);
      }
    );
    return () => {
      active = false;
      unsub();
    };
  }, [adminUid]);

  const stats = useMemo(() => {
    const enabledCount = providers.filter((p) => p.enabled).length;
    const connectedCount = providers.filter((p) => p.connectionStatus === 'CONNECTED').length;
    const defaultProv = providers.find((p) => p.isDefault);
    const totalSent = providers.reduce((sum, p) => sum + (p.sentCount || 0), 0);
    return { enabledCount, connectedCount, defaultProv, totalSent };
  }, [providers]);

  const openCreateModal = () => {
    setForm({ ...EMPTY_FORM });
    setModalOpen(true);
  };

  const openEditModal = (p: MessagingProviderDoc) => {
    setForm({
      providerId: p.providerId,
      providerName: p.providerName,
      companyName: p.companyName,
      serviceType: p.serviceType,
      accountName: p.accountName || '',
      senderId: p.senderId || '',
      senderName: p.senderName || '',
      baseUrl: p.baseUrl,
      apiEndpoint: p.apiEndpoint || '',
      httpMethod: p.httpMethod,
      authType: p.authType,
      contentType: p.contentType,
      environment: p.environment,
      enabled: p.enabled,
      isDefault: p.isDefault,
      notes: p.notes || '',
      apiKey: '',
      apiSecret: '',
      password: '',
      bearerToken: '',
    });
    setModalOpen(true);
  };

  const handleSaveProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    const urlCheck = validateMessagingHttpsUrl(form.baseUrl);
    if (!urlCheck.valid) {
      onNotice({ ok: false, msg: urlCheck.errorAr || 'رابط HTTPS غير صالح' });
      return;
    }
    if (form.providerName.trim().length < 2 || form.companyName.trim().length < 2) {
      onNotice({ ok: false, msg: 'اسم المزود واسم الشركة مطلوبان (حرفان على الأقل)' });
      return;
    }

    setSaving(true);
    try {
      const savedId = await saveMessagingProviderMetadata(
        {
          providerId: form.providerId,
          providerName: form.providerName,
          companyName: form.companyName,
          serviceType: form.serviceType,
          accountName: form.accountName,
          senderId: form.senderId,
          senderName: form.senderName,
          baseUrl: form.baseUrl,
          apiEndpoint: form.apiEndpoint,
          httpMethod: form.httpMethod,
          authType: form.authType,
          contentType: form.contentType,
          environment: form.environment,
          enabled: form.enabled,
          isDefault: form.isDefault,
          notes: form.notes,
        },
        adminUid,
        adminEmail
      );

      const hasNewSecret = Boolean(
        form.apiKey.trim() || form.apiSecret.trim() || form.password.trim() || form.bearerToken.trim()
      );
      if (hasNewSecret) {
        await configureMessagingProviderSecretsOnServer({
          providerId: savedId,
          providerName: form.providerName,
          baseUrl: form.baseUrl,
          apiEndpoint: form.apiEndpoint,
          httpMethod: form.httpMethod,
          authType: form.authType,
          contentType: form.contentType,
          senderName: form.senderName,
          accountName: form.accountName,
          secrets: {
            apiKey: form.apiKey.trim() || undefined,
            apiSecret: form.apiSecret.trim() || undefined,
            password: form.password.trim() || undefined,
            bearerToken: form.bearerToken.trim() || undefined,
          },
          actorUid: adminUid,
          actorEmail: adminEmail,
        });
        await refreshVault();
      }

      setModalOpen(false);
      onNotice({
        ok: true,
        msg: hasNewSecret
          ? `تم حفظ بيانات المزود "${form.providerName}" وتشفير أسراره داخل الخزنة بنجاح`
          : `تم تحديث إعدادات المزود "${form.providerName}" بنجاح`,
      });
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'تعذر حفظ بيانات المزود' });
    } finally {
      setSaving(false);
    }
  };

  const handleTestConnection = async (provider: MessagingProviderDoc) => {
    setBusyId(provider.providerId);
    try {
      const res = await testMessagingProviderConnection({
        provider,
        actorUid: adminUid,
        actorEmail: adminEmail,
      });
      await refreshVault();
      onNotice({ ok: res.ok, msg: res.message });
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'تعذر اختبار الاتصال' });
    } finally {
      setBusyId(null);
    }
  };

  const handleSetDefault = async (provider: MessagingProviderDoc) => {
    setBusyId(provider.providerId);
    try {
      await setDefaultMessagingProvider(provider.providerId, adminUid, adminEmail);
      onNotice({ ok: true, msg: `تم تعيين "${provider.providerName}" كمزود الرسائل الافتراضي` });
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'تعذر تعيين المزود الافتراضي' });
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleEnabled = async (provider: MessagingProviderDoc) => {
    setBusyId(provider.providerId);
    try {
      await toggleMessagingProviderStatus(
        provider.providerId,
        !provider.enabled,
        adminUid,
        adminEmail
      );
      onNotice({
        ok: true,
        msg: !provider.enabled
          ? `تم تفعيل مزود الرسائل "${provider.providerName}"`
          : `تم تعطيل مزود الرسائل "${provider.providerName}"`,
      });
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'تعذر تغيير حالة المزود' });
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setBusyId(deleteTarget.providerId);
    try {
      await deleteNonDefaultMessagingProvider(deleteTarget.providerId, adminUid, adminEmail);
      onNotice({ ok: true, msg: `تم حذف مزود الرسائل "${deleteTarget.providerName}" بنجاح` });
      setDeleteTarget(null);
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'تعذر حذف المزود' });
    } finally {
      setBusyId(null);
    }
  };

  const handleSendTestSms = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!testSmsTarget) return;
    setSendingTestSms(true);
    try {
      const res = await sendMessagingProviderTestSms({
        provider: testSmsTarget,
        toPhoneRaw: testPhone,
        message: testMessage,
        actorUid: adminUid,
        actorEmail: adminEmail,
      });
      onNotice({ ok: true, msg: res.message });
      setTestSmsTarget(null);
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'فشل إرسال رسالة الاختبار' });
    } finally {
      setSendingTestSms(false);
    }
  };

  const renderStatusBadge = (status: MessagingProviderDoc['connectionStatus']) => {
    if (status === 'CONNECTED') {
      return <StatusBadge tone="success" icon={<CheckCircle2 className="w-3 h-3" />} label="متصل فعلياً" />;
    }
    if (status === 'ERROR') {
      return <StatusBadge tone="danger" icon={<XCircle className="w-3 h-3" />} label="خطأ اتصال" />;
    }
    if (status === 'DISCONNECTED') {
      return <StatusBadge tone="warning" icon={<Wifi className="w-3 h-3" />} label="جاهز للاختبار" />;
    }
    return <StatusBadge tone="neutral" icon={<Lock className="w-3 h-3" />} label="غير مهيأ بالمفاتيح" />;
  };

  return (
    <div className="space-y-6 animate-rukn-enter">
      {/* Header Banner */}
      <PremiumCard tone="navy" padding="lg">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-2 text-xs font-bold text-[#D8BD82]">
              <MessageSquare className="w-4 h-4" />
              <span>MULTI-PROVIDER SMS & OTP GATEWAY VAULT</span>
            </div>
            <h2 className="text-xl font-extrabold text-white">
              إدارة مزودي الرسائل النصية والإشعارات (SMS Providers)
            </h2>
            <p className="text-xs text-white/75 max-w-2xl leading-relaxed">
              إضافة وإدارة بوابات الرسائل المتعددة (TweetSMS أو أي بوابة HTTPS خارجية) مع عزل كامل لمفاتيح API
              وكلمات المرور داخل خزنة الخادم المشفرة AES-256-GCM.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <PremiumButton
              variant="outline"
              size="sm"
              onClick={refreshVault}
              className="!text-white !border-white/25 hover:!bg-white/10"
              icon={<RefreshCw className="w-3.5 h-3.5" />}
            >
              تحديث الخزنة
            </PremiumButton>
            <PremiumButton
              variant="gold"
              size="md"
              onClick={openCreateModal}
              icon={<Plus className="w-4 h-4" />}
            >
              إضافة مزود رسائل جديد
            </PremiumButton>
          </div>
        </div>

        {/* KPI Bar */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mt-5 pt-5 border-t border-white/15">
          <div className="rounded-xl bg-white/8 px-3.5 py-2.5 border border-white/10">
            <div className="text-[11px] text-white/70">إجمالي المزودين</div>
            <div className="text-lg font-extrabold font-mono-tabular text-white mt-0.5">
              {providers.length} <span className="text-xs font-normal text-[#D8BD82]">({stats.enabledCount} مفعّل)</span>
            </div>
          </div>
          <div className="rounded-xl bg-white/8 px-3.5 py-2.5 border border-white/10">
            <div className="text-[11px] text-white/70">بوابات متصلة فعلياً</div>
            <div className="text-lg font-extrabold font-mono-tabular text-[#4ED29F] mt-0.5">
              {stats.connectedCount}
            </div>
          </div>
          <div className="rounded-xl bg-white/8 px-3.5 py-2.5 border border-white/10">
            <div className="text-[11px] text-white/70">المزود الافتراضي</div>
            <div className="text-sm font-bold text-[#D8BD82] truncate mt-1">
              {stats.defaultProv?.providerName || 'غير محدد'}
            </div>
          </div>
          <div className="rounded-xl bg-white/8 px-3.5 py-2.5 border border-white/10">
            <div className="text-[11px] text-white/70">الرسائل التجريبية المرسلة</div>
            <div className="text-lg font-extrabold font-mono-tabular text-white mt-0.5">
              {stats.totalSent}
            </div>
          </div>
        </div>
      </PremiumCard>

      {/* Provider Cards Grid */}
      {loading ? (
        <PremiumCard padding="lg" className="text-center text-sm text-[#172C46]/65 dark:text-slate-300">
          جارٍ تحميل مزودي الرسائل من قاعدة البيانات وخزنة الأسرار...
        </PremiumCard>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {providers.map((p) => {
            const vaultEntry = vaultMap[p.providerId];
            const hasCreds = Boolean(vaultEntry?.hasCredentials || p.hasCredentials);
            const maskedTail = vaultEntry?.maskedKeyTail || p.maskedKeyTail;
            const isBusy = busyId === p.providerId;

            return (
              <PremiumCard
                key={p.providerId}
                tone={p.isDefault ? 'elevated' : 'default'}
                padding="md"
                className="flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  {/* Card Top */}
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-extrabold text-[#172C46] dark:text-white">
                          {p.providerName}
                        </h3>
                        {p.isDefault && (
                          <StatusBadge
                            tone="gold"
                            icon={<Star className="w-3 h-3" />}
                            label="افتراضي"
                          />
                        )}
                        <StatusBadge
                          tone={p.environment === 'PRODUCTION' ? 'info' : 'warning'}
                          label={p.environment}
                        />
                        <StatusBadge
                          tone={p.enabled ? 'success' : 'neutral'}
                          label={p.enabled ? 'مفعّل' : 'معطّل'}
                        />
                      </div>
                      <p className="text-xs text-[#172C46]/65 dark:text-slate-400 mt-1">
                        {p.companyName} · نوع الخدمة: {p.serviceType} · المصادقة: {SMS_AUTH_TYPE_LABELS[p.authType]?.ar || p.authType}
                      </p>
                    </div>
                    {renderStatusBadge(p.connectionStatus)}
                  </div>

                  {/* Endpoint & Vault Row */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs bg-[#F8F7F3] dark:bg-[#091321]/70 rounded-xl p-3 border border-[#E2DFD5] dark:border-[#C6A66B]/15">
                    <div className="min-w-0">
                      <span className="text-[11px] text-[#172C46]/60 dark:text-slate-400 block">
                        نقطة الربط (HTTPS Endpoint)
                      </span>
                      <span className="font-mono-tabular font-semibold truncate block mt-0.5" dir="ltr">
                        {p.httpMethod} {p.baseUrl}
                        {p.apiEndpoint || ''}
                      </span>
                    </div>
                    <div>
                      <span className="text-[11px] text-[#172C46]/60 dark:text-slate-400 block">
                        اسم المرسل / الخزنة الآمنة
                      </span>
                      <div className="flex items-center gap-2 mt-0.5 font-mono-tabular">
                        <span className="font-bold text-[#172C46] dark:text-[#D8BD82]">
                          {p.senderName || '—'}
                        </span>
                        <span className="text-[11px] px-1.5 py-0.5 rounded bg-[#172C46]/10 dark:bg-white/10">
                          {hasCreds ? `Vault ${maskedTail || '••••'}` : 'بلا مفاتيح'}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Counters & Errors */}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#172C46]/70 dark:text-slate-300">
                    <div className="flex items-center gap-3 font-mono-tabular">
                      <span>المرسلة: <strong>{p.sentCount}</strong></span>
                      <span className="text-[#16865D] dark:text-[#4ED29F]">الناجحة: <strong>{p.successCount}</strong></span>
                      <span className="text-[#D64C55]">الفاشلة: <strong>{p.failedCount}</strong></span>
                    </div>
                    {p.lastTestIso && (
                      <span>
                        آخر فحص: {new Date(p.lastTestIso).toLocaleString('ar-PS')}
                      </span>
                    )}
                  </div>

                  {p.lastError && (
                    <div className="text-xs rounded-xl bg-[#D64C55]/10 text-[#A62B34] dark:text-[#F58B92] px-3 py-2 border border-[#D64C55]/25">
                      آخر ملاحظة اتصال: {p.lastError}
                    </div>
                  )}
                </div>

                {/* Actions Footer */}
                <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-[#E2DFD5] dark:border-white/10">
                  <PremiumButton
                    variant="primary"
                    size="sm"
                    loading={isBusy}
                    onClick={() => handleTestConnection(p)}
                    icon={<Activity className="w-3.5 h-3.5" />}
                  >
                    اختبار الاتصال
                  </PremiumButton>
                  <PremiumButton
                    variant="gold"
                    size="sm"
                    disabled={!hasCreds || !p.enabled}
                    onClick={() => setTestSmsTarget(p)}
                    icon={<Send className="w-3.5 h-3.5" />}
                  >
                    إرسال رسالة اختبار
                  </PremiumButton>
                  <PremiumButton
                    variant="outline"
                    size="sm"
                    onClick={() => openEditModal(p)}
                    icon={<KeyRound className="w-3.5 h-3.5" />}
                  >
                    تعديل / مفاتيح API
                  </PremiumButton>
                  {!p.isDefault && (
                    <PremiumButton
                      variant="secondary"
                      size="sm"
                      disabled={isBusy}
                      onClick={() => handleSetDefault(p)}
                      icon={<Star className="w-3.5 h-3.5" />}
                    >
                      تعيين كافتراضي
                    </PremiumButton>
                  )}
                  <PremiumButton
                    variant="ghost"
                    size="sm"
                    disabled={isBusy}
                    onClick={() => handleToggleEnabled(p)}
                  >
                    {p.enabled ? 'تعطيل' : 'تفعيل'}
                  </PremiumButton>
                  {!p.isDefault && (
                    <PremiumButton
                      variant="danger"
                      size="sm"
                      disabled={isBusy}
                      onClick={() => setDeleteTarget(p)}
                      icon={<Trash2 className="w-3.5 h-3.5" />}
                    >
                      حذف
                    </PremiumButton>
                  )}
                </div>
              </PremiumCard>
            );
          })}
        </div>
      )}

      {/* Add / Edit Provider Modal */}
      <PremiumModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={form.providerId ? `تعديل مزود الرسائل (${form.providerName})` : 'إضافة مزود رسائل SMS جديد'}
        size="lg"
      >
        <form onSubmit={handleSaveProvider} className="space-y-4 text-xs">
          <div className="rounded-xl bg-[#172C46]/5 dark:bg-[#C6A66B]/10 border border-[#C6A66B]/30 p-3 flex items-start gap-2.5 text-[#172C46] dark:text-[#F8F7F3]">
            <ShieldCheck className="w-4 h-4 text-[#C6A66B] shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              تُحفظ البيانات التعريفية في قاعدة البيانات، بينما تُشفَّر مفاتيح API وكلمات المرور وتُخزَّن حصرياً داخل
              خزنة الخادم (AES-256-GCM Secret Vault) ولا تظهر مجدداً بالواجهة.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block font-bold mb-1">اسم المزود *</label>
              <input
                required
                value={form.providerName}
                onChange={(e) => setForm((f) => ({ ...f, providerName: e.target.value }))}
                placeholder="مثال: Jawwal Business SMS"
                className="w-full px-3 py-2 rounded-xl border border-[#172C46]/20 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#091321]"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">الشركة المزوّدة *</label>
              <input
                required
                value={form.companyName}
                onChange={(e) => setForm((f) => ({ ...f, companyName: e.target.value }))}
                placeholder="مثال: TweetSMS Palestine"
                className="w-full px-3 py-2 rounded-xl border border-[#172C46]/20 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#091321]"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">نوع الخدمة</label>
              <select
                value={form.serviceType}
                onChange={(e) =>
                  setForm((f) => ({ ...f, serviceType: e.target.value as MessagingServiceType }))
                }
                className="w-full px-3 py-2 rounded-xl border border-[#172C46]/20 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#091321]"
              >
                <option value="SMS">SMS — رسائل نصية</option>
                <option value="OTP">OTP — رموز التحقق</option>
                <option value="WHATSAPP">WhatsApp Business</option>
                <option value="MULTI">متعدد القنوات (Multi)</option>
              </select>
            </div>
            <div>
              <label className="block font-bold mb-1">البيئة التشغيلية</label>
              <select
                value={form.environment}
                onChange={(e) =>
                  setForm((f) => ({ ...f, environment: e.target.value as MessagingEnvironment }))
                }
                className="w-full px-3 py-2 rounded-xl border border-[#172C46]/20 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#091321]"
              >
                <option value="PRODUCTION">PRODUCTION (تشغيل فعلي)</option>
                <option value="SANDBOX">SANDBOX (بيئة اختبار)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="md:col-span-2">
              <label className="block font-bold mb-1">رابط البوابة الأساسي (HTTPS Base URL) *</label>
              <input
                required
                dir="ltr"
                value={form.baseUrl}
                onChange={(e) => setForm((f) => ({ ...f, baseUrl: e.target.value }))}
                placeholder="https://tweetsms.ps/api.php"
                className="w-full px-3 py-2 rounded-xl border border-[#172C46]/20 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#091321] font-mono-tabular"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">نقطة الإرسال (Endpoint Path)</label>
              <input
                dir="ltr"
                value={form.apiEndpoint}
                onChange={(e) => setForm((f) => ({ ...f, apiEndpoint: e.target.value }))}
                placeholder="/office/chk_user"
                className="w-full px-3 py-2 rounded-xl border border-[#172C46]/20 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#091321] font-mono-tabular"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <div>
              <label className="block font-bold mb-1">اسم المرسل (Sender Name)</label>
              <input
                dir="ltr"
                value={form.senderName}
                onChange={(e) => setForm((f) => ({ ...f, senderName: e.target.value }))}
                placeholder="RUKN"
                className="w-full px-3 py-2 rounded-xl border border-[#172C46]/20 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#091321] font-mono-tabular"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">اسم الحساب (Account)</label>
              <input
                value={form.accountName}
                onChange={(e) => setForm((f) => ({ ...f, accountName: e.target.value }))}
                placeholder="alrukn_wallet"
                className="w-full px-3 py-2 rounded-xl border border-[#172C46]/20 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#091321]"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">طريقة الطلب (HTTP Method)</label>
              <select
                value={form.httpMethod}
                onChange={(e) =>
                  setForm((f) => ({ ...f, httpMethod: e.target.value as MessagingHttpMethod }))
                }
                className="w-full px-3 py-2 rounded-xl border border-[#172C46]/20 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#091321]"
              >
                <option value="POST">POST</option>
                <option value="GET">GET</option>
              </select>
            </div>
            <div>
              <label className="block font-bold mb-1">نمط المصادقة</label>
              <select
                value={form.authType}
                onChange={(e) =>
                  setForm((f) => ({ ...f, authType: e.target.value as MessagingAuthType }))
                }
                className="w-full px-3 py-2 rounded-xl border border-[#172C46]/20 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#091321]"
              >
                {Object.entries(SMS_AUTH_TYPE_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label.ar}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Vault Secrets Section */}
          <div className="rounded-xl border border-[#C6A66B]/35 bg-[#C6A66B]/6 p-4 space-y-3">
            <div className="flex items-center gap-2 font-bold text-[#172C46] dark:text-[#D8BD82]">
              <KeyRound className="w-4 h-4" />
              <span>بيانات الاعتماد السرية (تُرسل مباشرة إلى الخزنة المشفرة على الخادم)</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">
                  مفتاح API Key {form.providerId ? '(اتركه فارغاً للإبقاء على الحالي)' : ''}
                </label>
                <input
                  type="password"
                  dir="ltr"
                  autoComplete="new-password"
                  value={form.apiKey}
                  onChange={(e) => setForm((f) => ({ ...f, apiKey: e.target.value }))}
                  placeholder="••••••••••••"
                  className="w-full px-3 py-2 rounded-xl border border-[#172C46]/20 dark:border-white/15 bg-white dark:bg-[#091321] font-mono-tabular"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Bearer Token / API Secret (اختياري)</label>
                <input
                  type="password"
                  dir="ltr"
                  autoComplete="new-password"
                  value={form.bearerToken}
                  onChange={(e) => setForm((f) => ({ ...f, bearerToken: e.target.value }))}
                  placeholder="••••••••••••"
                  className="w-full px-3 py-2 rounded-xl border border-[#172C46]/20 dark:border-white/15 bg-white dark:bg-[#091321] font-mono-tabular"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">كلمة مرور الحساب (Basic Auth إن لزم)</label>
                <input
                  type="password"
                  dir="ltr"
                  autoComplete="new-password"
                  value={form.password}
                  onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))}
                  placeholder="••••••••••••"
                  className="w-full px-3 py-2 rounded-xl border border-[#172C46]/20 dark:border-white/15 bg-white dark:bg-[#091321] font-mono-tabular"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">HMAC / Signing Secret (اختياري)</label>
                <input
                  type="password"
                  dir="ltr"
                  autoComplete="new-password"
                  value={form.apiSecret}
                  onChange={(e) => setForm((f) => ({ ...f, apiSecret: e.target.value }))}
                  placeholder="••••••••••••"
                  className="w-full px-3 py-2 rounded-xl border border-[#172C46]/20 dark:border-white/15 bg-white dark:bg-[#091321] font-mono-tabular"
                />
              </div>
            </div>
          </div>

          <div>
            <label className="block font-bold mb-1">ملاحظات تشغيلية</label>
            <textarea
              rows={2}
              value={form.notes}
              onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
              placeholder="مثال: بوابة احتياطية لحسابات Ooredoo أو رسائل الطوارئ..."
              className="w-full px-3 py-2 rounded-xl border border-[#172C46]/20 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#091321]"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <label className="inline-flex items-center gap-2 font-semibold cursor-pointer">
              <input
                type="checkbox"
                checked={form.enabled}
                onChange={(e) => setForm((f) => ({ ...f, enabled: e.target.checked }))}
                className="rounded border-[#C6A66B]"
              />
              <span>تفعيل المزود فور الحفظ</span>
            </label>
            <div className="flex items-center gap-2">
              <PremiumButton variant="ghost" size="md" onClick={() => setModalOpen(false)}>
                إلغاء
              </PremiumButton>
              <PremiumButton type="submit" variant="gold" size="md" loading={saving}>
                حفظ الإعدادات والمفاتيح
              </PremiumButton>
            </div>
          </div>
        </form>
      </PremiumModal>

      {/* Send Test SMS Modal */}
      <PremiumModal
        open={Boolean(testSmsTarget)}
        onClose={() => setTestSmsTarget(null)}
        title={`إرسال رسالة اختبار عبر ${testSmsTarget?.providerName || ''}`}
        size="sm"
      >
        <form onSubmit={handleSendTestSms} className="space-y-4 text-xs">
          <div>
            <label className="block font-bold mb-1">رقم هاتف المستلم (فلسطين 059 / 056 أو دولي)</label>
            <input
              required
              dir="ltr"
              value={testPhone}
              onChange={(e) => setTestPhone(e.target.value)}
              placeholder="059XXXXXXX"
              className="w-full px-3 py-2.5 rounded-xl border border-[#172C46]/20 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#091321] font-mono-tabular"
            />
          </div>
          <div>
            <label className="block font-bold mb-1">نص الرسالة التجريبية</label>
            <textarea
              required
              rows={3}
              value={testMessage}
              onChange={(e) => setTestMessage(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-[#172C46]/20 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#091321]"
            />
          </div>
          <div className="flex justify-end gap-2">
            <PremiumButton variant="ghost" size="sm" onClick={() => setTestSmsTarget(null)}>
              إلغاء
            </PremiumButton>
            <PremiumButton
              type="submit"
              variant="gold"
              size="sm"
              loading={sendingTestSms}
              icon={<Send className="w-3.5 h-3.5" />}
            >
              إرسال فوري
            </PremiumButton>
          </div>
        </form>
      </PremiumModal>

      {/* Confirm Delete Non-Default Provider Modal */}
      <PremiumModal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="تأكيد حذف مزود الرسائل"
        size="sm"
      >
        <div className="space-y-4 text-xs">
          <p className="text-[#172C46] dark:text-slate-200 leading-relaxed">
            هل تريد بالتأكيد حذف مزود الرسائل{' '}
            <strong className="text-[#D64C55]">{deleteTarget?.providerName}</strong>؟ لا يمكن التراجع عن الحذف،
            وسيتم تسجيل العملية في سجل التدقيق الأمني.
          </p>
          <div className="flex justify-end gap-2">
            <PremiumButton variant="ghost" size="sm" onClick={() => setDeleteTarget(null)}>
              تراجع
            </PremiumButton>
            <PremiumButton
              variant="danger"
              size="sm"
              loading={busyId === deleteTarget?.providerId}
              onClick={handleConfirmDelete}
              icon={<Trash2 className="w-3.5 h-3.5" />}
            >
              نعم، احذف المزود
            </PremiumButton>
          </div>
        </div>
      </PremiumModal>
    </div>
  );
};
