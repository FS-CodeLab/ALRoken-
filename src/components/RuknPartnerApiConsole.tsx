import React, { useCallback, useEffect, useState } from 'react';
import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import {
  Activity,
  CheckCircle2,
  Copy,
  KeyRound,
  Plus,
  RefreshCw,
  RotateCw,
  Server,
  ShieldCheck,
  Webhook,
} from 'lucide-react';
import { db, getAuthHeaders } from '../lib/firebase';
import { parseApiJson } from '../lib/httpClient';
import {
  ConfirmationDialog,
  EmptyState,
  ErrorState,
  LoadingSkeleton,
  PageHeader,
  PremiumButton,
  PremiumCard,
  PremiumModal,
  StatusBadge,
} from './ui/RuknDesignSystem';

interface PartnerAppSummary {
  appId: string;
  name: string;
  providerId: 'RUKN_WALLET';
  merchantId: string;
  clientId: string;
  clientSecretPrefix: string;
  secretVersion: number;
  scopes: string[];
  status: 'ACTIVE' | 'DISABLED' | 'REVOKED';
  accountNumber: string;
  balancesMinor: { ILS: number; USD: number; JOD: number };
  createdAtIso: string;
  updatedAtIso: string;
  lastUsedAtIso?: string;
}

interface PartnerWebhookSummary {
  webhookId: string;
  appId: string;
  targetUrl: string;
  events: string[];
  secretPrefix: string;
  active: boolean;
  createdAtIso: string;
}

interface PartnerWebhookDeliveryItem {
  deliveryId: string;
  webhookId: string;
  event: string;
  status: 'DELIVERED' | 'RETRY_PENDING' | 'FAILED';
  attemptCount: number;
  lastHttpStatus: number;
  lastError?: string;
  updatedAtIso: string;
}

interface PartnerApiLogItem {
  logId: string;
  appId?: string;
  clientIdMasked?: string;
  method: string;
  path: string;
  statusCode: number;
  latencyMs: number;
  ipMasked: string;
  atIso: string;
  note?: string;
}

interface PartnerApiOverview {
  providerId: 'RUKN_WALLET';
  availableScopes: string[];
  apps: PartnerAppSummary[];
  webhooks: PartnerWebhookSummary[];
  deliveries: PartnerWebhookDeliveryItem[];
  logs: PartnerApiLogItem[];
  totals: {
    appsCount: number;
    activeAppsCount: number;
    transfersCount: number;
    paymentRequestsCount: number;
    pendingWebhookRetries: number;
  };
}

const SCOPE_LABELS: Record<string, string> = {
  'wallet:read': 'قراءة بيانات المحفظة (wallet:read)',
  'balance:read': 'الاستعلام عن الرصيد (balance:read)',
  'beneficiary:verify': 'التحقق من المستفيد (beneficiary:verify)',
  'transfer:create': 'تنفيذ التحويلات (transfer:create)',
  'transfer:read': 'استعلام حالة التحويل (transfer:read)',
  'transactions:read': 'سجل العمليات (transactions:read)',
  'payment_requests:create': 'طلبات الدفع (payment_requests:create)',
};

export const RuknPartnerApiConsole: React.FC<{
  adminUid: string;
  adminEmail: string;
  onNotice: (n: { ok: boolean; msg: string }) => void;
}> = ({ adminUid, adminEmail, onNotice }) => {
  const [overview, setOverview] = useState<PartnerApiOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Create App modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [appName, setAppName] = useState('');
  const [merchantId, setMerchantId] = useState('');
  const [selectedScopes, setSelectedScopes] = useState<string[]>([
    'wallet:read',
    'balance:read',
    'beneficiary:verify',
    'transfer:create',
    'transfer:read',
    'transactions:read',
    'payment_requests:create',
  ]);

  // One-time secret reveal modal
  const [oneTimeCredential, setOneTimeCredential] = useState<{
    title: string;
    clientId?: string;
    secret: string;
    label: string;
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);

  // Rotate confirmation
  const [rotateTarget, setRotateTarget] = useState<PartnerAppSummary | null>(null);

  // Register Webhook form
  const [whAppId, setWhAppId] = useState('');
  const [whUrl, setWhUrl] = useState('https://');
  const [healthTestRes, setHealthTestRes] = useState<string | null>(null);

  const writeAdminAudit = async (action: string, details: string) => {
    try {
      await addDoc(collection(db, 'audit_logs'), {
        actorUid: adminUid,
        actorEmail: adminEmail,
        action,
        entityType: 'PARTNER_API_APP',
        details,
        createdAt: serverTimestamp(),
      });
    } catch {
      // Non-fatal if audit write fails offline
    }
  };

  const fetchOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/partner-api/overview', { headers });
      const data = await parseApiJson<PartnerApiOverview>(res, 'تعذر جلب حالة AL RUKN WALLET API');
      setOverview(data);
      if (data.apps.length > 0 && !whAppId) {
        setWhAppId(data.apps[0].appId);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل بيانات API الشركاء');
    } finally {
      setLoading(false);
    }
  }, [whAppId]);

  useEffect(() => {
    fetchOverview();
  }, [fetchOverview]);

  const handleCreateApp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!appName.trim()) return;
    setBusy(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/partner-api/apps', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: appName.trim(),
          merchantId: merchantId.trim() || undefined,
          scopes: selectedScopes,
        }),
      });
      const json = await parseApiJson<{ app: PartnerAppSummary; clientSecret: string }>(
        res,
        'تعذر إنشاء تطبيق الشريك'
      );
      setCreateOpen(false);
      setAppName('');
      setMerchantId('');
      setOneTimeCredential({
        title: `اعتمادات الشريك الجديدة: ${json.app.name}`,
        clientId: json.app.clientId,
        secret: json.clientSecret,
        label: 'Client Secret',
      });
      await writeAdminAudit('PARTNER_API_APP_CREATED', `إنشاء تطبيق ${json.app.name} (${json.app.clientId})`);
      await fetchOverview();
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'فشل إنشاء التطبيق' });
    } finally {
      setBusy(false);
    }
  };

  const handleToggleStatus = async (app: PartnerAppSummary, status: 'ACTIVE' | 'DISABLED' | 'REVOKED') => {
    setBusy(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/partner-api/apps/${encodeURIComponent(app.appId)}/toggle`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ status }),
      });
      await parseApiJson(res, 'تعذر تحديث حالة التطبيق');
      await writeAdminAudit('PARTNER_API_STATUS_CHANGED', `تغيير حالة ${app.name} إلى ${status}`);
      onNotice({ ok: true, msg: `تم تغيير حالة التطبيق (${app.name}) إلى ${status}` });
      await fetchOverview();
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'تعذر التحديث' });
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmRotate = async () => {
    if (!rotateTarget) return;
    setBusy(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/partner-api/apps/${encodeURIComponent(rotateTarget.appId)}/rotate-secret`, {
        method: 'POST',
        headers,
        body: '{}',
      });
      const json = await parseApiJson<{ app: PartnerAppSummary; clientSecret: string }>(
        res,
        'تعذر تدوير المفتاح السري'
      );
      setRotateTarget(null);
      setOneTimeCredential({
        title: `تم تدوير Client Secret: ${json.app.name}`,
        clientId: json.app.clientId,
        secret: json.clientSecret,
        label: 'New Client Secret (الإصدار ' + json.app.secretVersion + ')',
      });
      await writeAdminAudit('PARTNER_API_SECRET_ROTATED', `تدوير مفتاح الشريك ${json.app.clientId}`);
      await fetchOverview();
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'تعذر التدوير' });
    } finally {
      setBusy(false);
    }
  };

  const handleRegisterWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!whAppId || !whUrl.trim()) return;
    setBusy(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/partner-api/webhooks/register', {
        method: 'POST',
        headers,
        body: JSON.stringify({ appId: whAppId, targetUrl: whUrl.trim() }),
      });
      const json = await parseApiJson<{
        webhook: PartnerWebhookSummary;
        webhookSecret: string;
      }>(res, 'تعذر تسجيل رابط Webhook');
      setWhUrl('https://');
      setOneTimeCredential({
        title: 'تم تسجيل Webhook الموقّع بـ HMAC-SHA256',
        secret: json.webhookSecret,
        label: 'Webhook HMAC Secret',
      });
      await writeAdminAudit('PARTNER_WEBHOOK_REGISTERED', `تسجيل Webhook ${json.webhook.targetUrl}`);
      await fetchOverview();
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'تعذر تسجيل Webhook' });
    } finally {
      setBusy(false);
    }
  };

  const handleTestHealth = async () => {
    setBusy(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/partner-api/test-health', {
        method: 'POST',
        headers,
        body: '{}',
      });
      const json = await parseApiJson<{ message: string; checkedAtIso: string }>(
        res,
        'فشل اختبار الجاهزية'
      );
      setHealthTestRes(`${json.message} · ${json.checkedAtIso.slice(11, 19)}`);
      onNotice({ ok: true, msg: json.message });
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'تعذر اختبار الجاهزية' });
    } finally {
      setBusy(false);
    }
  };

  const handleRetryWebhooks = async () => {
    setBusy(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/partner-api/webhooks/retry', {
        method: 'POST',
        headers,
        body: '{}',
      });
      const json = await parseApiJson<{ processed: number; delivered: number; failed: number }>(
        res,
        'تعذر إعادة إرسال Webhooks'
      );
      onNotice({
        ok: true,
        msg: `معالجة Webhooks: ${json.processed} · تم التسليم: ${json.delivered} · فشل: ${json.failed}`,
      });
      await fetchOverview();
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'فشلت إعادة المحاولة' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="إدارة API والتكاملات — AL RUKN WALLET API"
        subtitle="منظومة ربط الشركاء والتجار المستقلة عبر OAuth 2.0 Client Credentials + HMAC Webhooks"
        actions={
          <>
            <PremiumButton
              variant="outline"
              size="sm"
              onClick={handleTestHealth}
              loading={busy}
              icon={<Activity className="w-4 h-4 text-[#16865D]" />}
            >
              اختبار جاهزية API
            </PremiumButton>
            <PremiumButton
              variant="gold"
              size="sm"
              onClick={() => setCreateOpen(true)}
              icon={<Plus className="w-4 h-4" />}
            >
              إنشاء تطبيق شريك (API Client)
            </PremiumButton>
          </>
        }
      />

      {/* Flagship Card: AL RUKN WALLET API */}
      <PremiumCard tone="navy" padding="lg">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-[#C6A66B] text-[#091321] flex items-center justify-center shrink-0">
              <Server className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-lg font-extrabold text-white">AL RUKN WALLET API</h3>
                <StatusBadge tone="gold" label="Provider ID: RUKN_WALLET" />
                <StatusBadge tone="success" label="Active · v1.0" />
              </div>
              <p className="mt-1 text-xs text-white/75">
                واجهة ربط مستقلة للتجار والشركاء: إصدار OAuth 2.0 Bearer Tokens، التحقق من المستفيد، التحويل مع Idempotency-Key، وطلبات الدفع.
              </p>
              <div className="mt-2 flex flex-wrap gap-3 text-[11px] font-mono-tabular text-[#D8BD82]" dir="ltr">
                <span>GET /api/v1/health</span>
                <span>POST /api/v1/oauth/token</span>
                <span>POST /api/v1/transfers</span>
                <span>GET /api/v1/wallet/balance</span>
              </div>
              {healthTestRes && (
                <p className="mt-2 text-xs text-[#4ED29F] flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4" />
                  {healthTestRes}
                </p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2.5 text-center">
            <div className="px-3.5 py-2 rounded-xl bg-white/8 border border-white/10">
              <div className="text-xs text-white/65">تطبيقات نشطة</div>
              <div className="text-lg font-extrabold font-mono-tabular text-[#D8BD82]">
                {overview?.totals.activeAppsCount ?? 0}
              </div>
            </div>
            <div className="px-3.5 py-2 rounded-xl bg-white/8 border border-white/10">
              <div className="text-xs text-white/65">عمليات الشركاء</div>
              <div className="text-lg font-extrabold font-mono-tabular text-white">
                {overview?.totals.transfersCount ?? 0}
              </div>
            </div>
            <div className="px-3.5 py-2 rounded-xl bg-white/8 border border-white/10">
              <div className="text-xs text-white/65">إعادات Webhook</div>
              <div className="text-lg font-extrabold font-mono-tabular text-[#F2C36B]">
                {overview?.totals.pendingWebhookRetries ?? 0}
              </div>
            </div>
          </div>
        </div>
      </PremiumCard>

      {error ? (
        <ErrorState title="تعذر تحميل وحدة Partner API" message={error} onRetry={fetchOverview} />
      ) : loading ? (
        <PremiumCard>
          <LoadingSkeleton lines={4} height="h-5" />
        </PremiumCard>
      ) : (
        <>
          {/* Partner Apps Table / Cards */}
          <PremiumCard padding="md" className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <h4 className="text-sm sm:text-base font-extrabold flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-[#C6A66B]" />
                تطبيقات الشركاء ومفاتيح الوصول ({overview?.apps.length || 0})
              </h4>
              <PremiumButton
                variant="ghost"
                size="sm"
                onClick={fetchOverview}
                icon={<RefreshCw className="w-3.5 h-3.5" />}
              >
                تحديث
              </PremiumButton>
            </div>

            {!overview || overview.apps.length === 0 ? (
              <EmptyState
                icon={<KeyRound className="w-6 h-6" />}
                title="لا توجد تطبيقات شركاء مسجلة بعد"
                description="أنشئ أول تطبيق شريك لإصدار Client ID و Client Secret لمرة واحدة وربط متجرك أو مؤسستك."
                action={
                  <PremiumButton variant="primary" size="sm" onClick={() => setCreateOpen(true)}>
                    إنشاء تطبيق جديد
                  </PremiumButton>
                }
              />
            ) : (
              <div className="space-y-3">
                {overview.apps.map((app) => (
                  <div
                    key={app.appId}
                    className="p-4 rounded-xl border border-[#E2DFD5] dark:border-[#C6A66B]/20 bg-[#F8F7F3] dark:bg-[#091321]/70 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                  >
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-extrabold">{app.name}</span>
                        <StatusBadge
                          tone={app.status === 'ACTIVE' ? 'success' : app.status === 'DISABLED' ? 'warning' : 'danger'}
                          label={app.status}
                        />
                        <StatusBadge tone="neutral" label={`v${app.secretVersion}`} />
                      </div>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono-tabular text-[#718096] dark:text-[#CBD5E1]" dir="ltr">
                        <span>Client ID: <strong className="text-[#172C46] dark:text-[#D8BD82]">{app.clientId}</strong></span>
                        <span>Merchant: {app.merchantId}</span>
                        <span>Account: {app.accountNumber}</span>
                        <span>Secret: {app.clientSecretPrefix}</span>
                      </div>
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {app.scopes.map((sc) => (
                          <StatusBadge key={sc} tone="info" label={sc} />
                        ))}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {app.status !== 'REVOKED' && (
                        <>
                          <PremiumButton
                            variant="outline"
                            size="sm"
                            onClick={() => setRotateTarget(app)}
                            disabled={busy}
                            icon={<RotateCw className="w-3.5 h-3.5" />}
                          >
                            تدوير المفتاح
                          </PremiumButton>
                          <PremiumButton
                            variant={app.status === 'ACTIVE' ? 'secondary' : 'success'}
                            size="sm"
                            onClick={() =>
                              handleToggleStatus(app, app.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE')
                            }
                            disabled={busy}
                          >
                            {app.status === 'ACTIVE' ? 'تعطيل مؤقت' : 'تفعيل'}
                          </PremiumButton>
                          <PremiumButton
                            variant="danger"
                            size="sm"
                            onClick={() => handleToggleStatus(app, 'REVOKED')}
                            disabled={busy}
                          >
                            إلغاء نهائي
                          </PremiumButton>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </PremiumCard>

          {/* Webhooks & Request Logs */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <PremiumCard padding="md" className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-sm font-extrabold flex items-center gap-2">
                  <Webhook className="w-4 h-4 text-[#C6A66B]" />
                  إشعارات Webhooks الموقعة (HMAC-SHA256)
                </h4>
                <PremiumButton variant="outline" size="sm" onClick={handleRetryWebhooks} disabled={busy}>
                  إعادة إرسال المعلقة
                </PremiumButton>
              </div>

              <form onSubmit={handleRegisterWebhook} className="space-y-2.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <select
                    value={whAppId}
                    onChange={(e) => setWhAppId(e.target.value)}
                    className="min-h-[40px] px-3 rounded-xl border border-[#E2DFD5] dark:border-[#C6A66B]/25 bg-[#F8F7F3] dark:bg-[#091321] text-xs"
                  >
                    <option value="">اختر تطبيق الشريك</option>
                    {overview?.apps.map((a) => (
                      <option key={a.appId} value={a.appId}>
                        {a.name} ({a.clientId.slice(0, 14)})
                      </option>
                    ))}
                  </select>
                  <input
                    value={whUrl}
                    onChange={(e) => setWhUrl(e.target.value)}
                    placeholder="https://partner.example.com/webhooks/rukn"
                    dir="ltr"
                    className="min-h-[40px] px-3 rounded-xl border border-[#E2DFD5] dark:border-[#C6A66B]/25 bg-[#F8F7F3] dark:bg-[#091321] text-xs font-mono-tabular"
                  />
                </div>
                <PremiumButton type="submit" variant="primary" size="sm" loading={busy} disabled={!whAppId}>
                  تسجيل رابط Webhook
                </PremiumButton>
              </form>

              <div className="space-y-2 max-h-56 overflow-y-auto">
                {overview?.webhooks.length === 0 ? (
                  <p className="text-xs text-[#718096]">لم يتم تسجيل روابط Webhooks للشركاء بعد.</p>
                ) : (
                  overview?.webhooks.map((w) => (
                    <div
                      key={w.webhookId}
                      className="p-3 rounded-xl border border-[#E2DFD5] dark:border-[#C6A66B]/15 text-xs flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="font-mono-tabular font-bold truncate" dir="ltr">
                          {w.targetUrl}
                        </p>
                        <p className="text-[11px] text-[#718096] font-mono-tabular">
                          {w.webhookId} · {w.secretPrefix}
                        </p>
                      </div>
                      <StatusBadge tone={w.active ? 'success' : 'neutral'} label={w.active ? 'ACTIVE' : 'OFF'} />
                    </div>
                  ))
                )}
              </div>
            </PremiumCard>

            <PremiumCard padding="md" className="space-y-4">
              <h4 className="text-sm font-extrabold flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#C6A66B]" />
                سجل طلبات Partner API الأخير ({overview?.logs.length || 0})
              </h4>
              <div className="space-y-2 max-h-72 overflow-y-auto">
                {!overview || overview.logs.length === 0 ? (
                  <p className="text-xs text-[#718096]">لا توجد طلبات واردة على /api/v1 حتى الآن.</p>
                ) : (
                  overview.logs.slice(0, 20).map((log) => (
                    <div
                      key={log.logId}
                      className="p-2.5 rounded-xl bg-[#F8F7F3] dark:bg-[#091321]/70 border border-[#E2DFD5] dark:border-[#C6A66B]/15 text-xs flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="font-mono-tabular font-bold truncate" dir="ltr">
                          {log.method} {log.path}
                        </div>
                        <div className="text-[11px] text-[#718096] font-mono-tabular">
                          {log.atIso.slice(11, 19)} · {log.latencyMs}ms · {log.ipMasked}
                          {log.note ? ` · ${log.note}` : ''}
                        </div>
                      </div>
                      <StatusBadge
                        tone={log.statusCode < 400 ? 'success' : log.statusCode < 500 ? 'warning' : 'danger'}
                        label={`HTTP ${log.statusCode}`}
                      />
                    </div>
                  ))
                )}
              </div>
            </PremiumCard>
          </div>
        </>
      )}

      {/* Modal: Create Partner App */}
      <PremiumModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="إنشاء تطبيق شريك جديد — AL RUKN WALLET API"
        subtitle="يتم توليد Client Secret مشفراً على الخادم ويُعرض لمرة واحدة فقط."
        size="md"
      >
        <form onSubmit={handleCreateApp} className="space-y-4">
          <div>
            <label className="block text-xs font-bold mb-1">اسم التاجر أو الشريك</label>
            <input
              required
              value={appName}
              onChange={(e) => setAppName(e.target.value)}
              placeholder="مثال: شركة فلسطين للتجارة الإلكترونية"
              className="w-full min-h-[42px] px-3 rounded-xl border border-[#E2DFD5] dark:border-[#C6A66B]/25 bg-[#F8F7F3] dark:bg-[#091321] text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-bold mb-1">معرف التاجر Merchant ID (اختياري)</label>
            <input
              value={merchantId}
              onChange={(e) => setMerchantId(e.target.value)}
              placeholder="يتم توليده تلقائياً إذا تُرك فارغاً"
              dir="ltr"
              className="w-full min-h-[42px] px-3 rounded-xl border border-[#E2DFD5] dark:border-[#C6A66B]/25 bg-[#F8F7F3] dark:bg-[#091321] text-sm font-mono-tabular"
            />
          </div>
          <div>
            <label className="block text-xs font-bold mb-2">الصلاحيات الممنوحة (Scopes)</label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {Object.entries(SCOPE_LABELS).map(([scopeKey, label]) => {
                const checked = selectedScopes.includes(scopeKey);
                return (
                  <label
                    key={scopeKey}
                    className="flex items-center gap-2 p-2.5 rounded-xl border border-[#E2DFD5] dark:border-[#C6A66B]/20 text-xs cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        setSelectedScopes((prev) =>
                          e.target.checked ? [...prev, scopeKey] : prev.filter((s) => s !== scopeKey)
                        );
                      }}
                    />
                    <span>{label}</span>
                  </label>
                );
              })}
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <PremiumButton variant="outline" size="sm" onClick={() => setCreateOpen(false)}>
              إلغاء
            </PremiumButton>
            <PremiumButton type="submit" variant="primary" size="sm" loading={busy}>
              إنشاء وإصدار المفاتيح
            </PremiumButton>
          </div>
        </form>
      </PremiumModal>

      {/* Modal: One-time Secret Display */}
      <PremiumModal
        open={Boolean(oneTimeCredential)}
        onClose={() => {
          setOneTimeCredential(null);
          setCopiedKey(false);
        }}
        title={oneTimeCredential?.title || ''}
        subtitle="احفظ المفتاح الآن في بيئة الخادم الآمنة؛ لن يُعرض مرة أخرى مطلقاً."
        size="md"
      >
        {oneTimeCredential && (
          <div className="space-y-4">
            {oneTimeCredential.clientId && (
              <div className="p-3 rounded-xl bg-[#F8F7F3] dark:bg-[#091321] border border-[#E2DFD5] dark:border-[#C6A66B]/20">
                <p className="text-[11px] text-[#718096]">Client ID</p>
                <p className="mt-1 text-sm font-mono-tabular font-bold select-all" dir="ltr">
                  {oneTimeCredential.clientId}
                </p>
              </div>
            )}
            <div className="p-3.5 rounded-xl bg-[#172C46] text-white border border-[#C6A66B]/40">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] text-[#D8BD82] font-bold">{oneTimeCredential.label}</p>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(oneTimeCredential.secret);
                    setCopiedKey(true);
                  }}
                  className="inline-flex items-center gap-1 text-xs text-[#D8BD82] hover:text-white"
                >
                  {copiedKey ? <CheckCircle2 className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedKey ? 'تم النسخ' : 'نسخ'}
                </button>
              </div>
              <p className="mt-2 text-xs font-mono-tabular break-all select-all" dir="ltr">
                {oneTimeCredential.secret}
              </p>
            </div>
            <div className="flex justify-end">
              <PremiumButton
                variant="gold"
                size="sm"
                onClick={() => {
                  setOneTimeCredential(null);
                  setCopiedKey(false);
                }}
              >
                تم الحفظ بأمان — إغلاق
              </PremiumButton>
            </div>
          </div>
        )}
      </PremiumModal>

      {/* Confirm Rotate Secret */}
      <ConfirmationDialog
        open={Boolean(rotateTarget)}
        onClose={() => setRotateTarget(null)}
        onConfirm={handleConfirmRotate}
        danger
        loading={busy}
        title="تأكيد تدوير Client Secret"
        message={`سيتم إبطال المفتاح السري السابق وجميع رموز Bearer Tokens الصادرة لتطبيق "${rotateTarget?.name || ''}" فوراً. هل تريد المتابعة؟`}
        confirmLabel="نعم، تدوير الآن"
      />
    </div>
  );
};
