import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  Layers,
  Lock,
  Play,
  Plug,
  Power,
  RefreshCw,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Webhook,
  Wrench,
} from 'lucide-react';
import { doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { db, getAuthHeaders } from '../lib/firebase';
import { parseApiJson, parseOptionalApiJson } from '../lib/httpClient';
import {
  ExternalAdapterDoc,
  ExternalTransferDoc,
  ExternalWalletRailDoc,
  IntegrationProviderDoc,
  WebhookEndpointDoc,
} from '../lib/ruknService';

interface VaultMetadataItem {
  entryId: string;
  category: string;
  label: string;
  keysPresent?: string[];
  secretKeyNames?: string[];
  fingerprintSha256?: string;
  rotatedCount?: number;
  updatedAtIso?: string;
  updatedAt?: string;
  expiresAtIso?: string;
}

interface CertExpiryItem {
  id: string;
  label: string;
  present: boolean;
  subject?: string;
  validToIso?: string;
  daysRemaining: number | null;
  status: 'VALID' | 'EXPIRING_SOON' | 'EXPIRED' | 'MISSING' | 'PARSE_ERROR';
}

interface RuknConnectCenterProps {
  adminEmail: string;
  palpayRail: ExternalWalletRailDoc | null;
  jawwalRail: ExternalWalletRailDoc | null;
  integrations: IntegrationProviderDoc[];
  externalAdapters: ExternalAdapterDoc[];
  webhookEndpoints: WebhookEndpointDoc[];
  externalTransfers: ExternalTransferDoc[];
  smsGatewayConfigured: boolean;
  smsGatewayAccountName?: string;
  onSelectLegacyRail: (railId: 'rail_palpay' | 'rail_jawwalpay') => void;
  onToggleRailEnabled: (rail: ExternalWalletRailDoc) => Promise<void>;
  onTestLegacyRail: (railId: 'rail_palpay' | 'rail_jawwalpay') => Promise<void>;
  onTestSmsGateway: () => Promise<void>;
  onNotice: (n: { ok: boolean; msg: string }) => void;
  legacyConnectorsSlot: React.ReactNode;
}

type ConnectSubTab = 'cards' | 'wizard' | 'legacy' | 'webhooks' | 'vault';

const WIZARD_STEPS = [
  'اختيار المزود والفئة',
  'عنوان HTTPS API',
  'نوع المصادقة',
  'بيانات التاجر والبيئة',
  'مفاتيح API والأسرار',
  'شهادة X.509 (اختياري)',
  'فحص الوصول الشبكي',
  'فحص المصادقة',
  'فحص الاستعلام',
  'مراجعة الإعدادات',
  'حفظ في الخزنة والقاعدة',
  'تفعيل الخدمة رسمياً',
];

const BrandLogoSvg: React.FC<{ code: string }> = ({ code }) => {
  if (code === 'PPY') {
    return (
      <svg width="36" height="36" viewBox="0 0 36 36" aria-hidden="true">
        <rect width="36" height="36" rx="10" fill="#172C46" />
        <path d="M11 25V11h7.5a4.5 4.5 0 0 1 0 9H14.5V25H11Z" fill="#C6A66B" />
        <circle cx="24" cy="22" r="3" fill="#34D399" />
      </svg>
    );
  }
  if (code === 'JWP') {
    return (
      <svg width="36" height="36" viewBox="0 0 36 36" aria-hidden="true">
        <rect width="36" height="36" rx="10" fill="#0F1E32" />
        <path d="M22 10v11.5a4.5 4.5 0 0 1-9 0h3.2a1.5 1.5 0 0 0 2.6 0V10H22Z" fill="#C6A66B" />
        <rect x="24" y="10" width="3" height="10" rx="1.5" fill="#F59E0B" />
      </svg>
    );
  }
  if (code === 'SMS') {
    return (
      <svg width="36" height="36" viewBox="0 0 36 36" aria-hidden="true">
        <rect width="36" height="36" rx="10" fill="#172C46" />
        <rect x="8" y="10" width="20" height="14" rx="4" stroke="#C6A66B" strokeWidth="2.2" fill="none" />
        <path d="m10 12 8 6 8-6" stroke="#34D399" strokeWidth="2.2" fill="none" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg width="36" height="36" viewBox="0 0 36 36" aria-hidden="true">
      <rect width="36" height="36" rx="10" fill="#1D395C" />
      <circle cx="18" cy="18" r="7" stroke="#C6A66B" strokeWidth="2.2" fill="none" />
      <circle cx="18" cy="18" r="2.5" fill="#C6A66B" />
    </svg>
  );
};

export const RuknConnectCenter: React.FC<RuknConnectCenterProps> = ({
  palpayRail,
  jawwalRail,
  integrations,
  externalAdapters,
  webhookEndpoints,
  externalTransfers,
  smsGatewayConfigured,
  smsGatewayAccountName,
  onSelectLegacyRail,
  onToggleRailEnabled,
  onTestLegacyRail,
  onTestSmsGateway,
  onNotice,
  legacyConnectorsSlot,
}) => {
  const [subTab, setSubTab] = useState<ConnectSubTab>('cards');
  const [vaultInventory, setVaultInventory] = useState<VaultMetadataItem[]>([]);
  const [certificates, setCertificates] = useState<CertExpiryItem[]>([]);
  const [loadingVault, setLoadingVault] = useState(false);

  // 12-Step Smart Connection Wizard State
  const [wizardStep, setWizardStep] = useState(1);
  const [wizId, setWizId] = useState(() => `adp_${Date.now().toString().slice(-6)}`);
  const [wizProviderName, setWizProviderName] = useState('');
  const [wizCategory, setWizCategory] = useState<ExternalAdapterDoc['category']>('PAYMENT');
  const [wizBaseUrl, setWizBaseUrl] = useState('https://');
  const [wizTestPath, setWizTestPath] = useState('');
  const [wizAuthType, setWizAuthType] = useState<ExternalAdapterDoc['authType']>('BEARER');
  const [wizEnv, setWizEnv] = useState<'SANDBOX' | 'PRODUCTION'>('SANDBOX');
  const [wizMerchantId, setWizMerchantId] = useState('');
  const [wizApiKey, setWizApiKey] = useState('');
  const [wizHmacSecret, setWizHmacSecret] = useState('');
  const [wizCertPem, setWizCertPem] = useState('');
  const [wizResults, setWizResults] = useState<
    Record<'REACHABILITY' | 'AUTH' | 'INQUIRY', { ok: boolean; httpStatus: number; latencyMs: number; summary: string } | null>
  >({
    REACHABILITY: null,
    AUTH: null,
    INQUIRY: null,
  });
  const [wizSavedOk, setWizSavedOk] = useState(false);
  const [wizBusy, setWizBusy] = useState(false);

  // Webhooks Manager State
  const [whLabel, setWhLabel] = useState('');
  const [whUrl, setWhUrl] = useState('https://');
  const [whSecret, setWhSecret] = useState('');
  const [whEvents, setWhEvents] = useState('TRANSFER_COMPLETED,BILL_PAYMENT,SECURITY_ALERT');
  const [whBusy, setWhBusy] = useState(false);
  const [whVerifyId, setWhVerifyId] = useState('');
  const [whVerifySig, setWhVerifySig] = useState('');
  const [whVerifyBody, setWhVerifyBody] = useState('');
  const [whVerifyRes, setWhVerifyRes] = useState<{ valid: boolean; reason?: string } | null>(null);

  const fetchVaultAndCerts = async () => {
    setLoadingVault(true);
    try {
      const headers = await getAuthHeaders();
      const [vRes, cRes] = await Promise.all([
        fetch('/api/security/vault-inventory', { headers }),
        fetch('/api/connect/certificates', { headers }),
      ]);
      const [vj, cj] = await Promise.all([
        parseOptionalApiJson<{ inventory?: VaultMetadataItem[] }>(vRes),
        parseOptionalApiJson<{ certificates?: CertExpiryItem[] }>(cRes),
      ]);
      if (vj) {
        setVaultInventory(Array.isArray(vj.inventory) ? vj.inventory : []);
      }
      if (cj) {
        setCertificates(Array.isArray(cj.certificates) ? cj.certificates : []);
      }
    } catch {
      // handled gracefully
    } finally {
      setLoadingVault(false);
    }
  };

  useEffect(() => {
    fetchVaultAndCerts();
  }, []);

  const allTestsPassed = Boolean(wizResults.REACHABILITY?.ok && wizResults.AUTH?.ok && wizResults.INQUIRY?.ok);

  const certAlertCount = certificates.filter(
    (c) => c.status === 'EXPIRED' || c.status === 'EXPIRING_SOON'
  ).length;

  const activeRailsCount =
    (palpayRail?.enabled ? 1 : 0) +
    (jawwalRail?.enabled ? 1 : 0) +
    (smsGatewayConfigured ? 1 : 0) +
    externalAdapters.filter((a) => a.status === 'ACTIVE').length;

  const runWizardTestStep = async (stepKey: 'REACHABILITY' | 'AUTH' | 'INQUIRY') => {
    setWizBusy(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/connect/adapters/test-step', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          adapterId: wizId,
          step: stepKey,
          baseUrl: wizBaseUrl,
          testPath: wizTestPath,
          apiKey: wizApiKey,
          authType: wizAuthType,
        }),
      });
      const json = await parseApiJson(res, 'تعذر تنفيذ خطوة الفحص');
      setWizResults((prev) => ({
        ...prev,
        [stepKey]: {
          ok: Boolean(json.ok),
          httpStatus: Number(json.httpStatus || 0),
          latencyMs: Number(json.latencyMs || 0),
          summary: String(json.summary || json.error || 'تعذر الفحص'),
        },
      }));
    } catch (err) {
      setWizResults((prev) => ({
        ...prev,
        [stepKey]: {
          ok: false,
          httpStatus: 0,
          latencyMs: 0,
          summary: err instanceof Error ? err.message : 'فشل الاتصال بالخادم',
        },
      }));
    } finally {
      setWizBusy(false);
    }
  };

  const handleSaveWizardAdapter = async (activateNow: boolean) => {
    if (activateNow && !allTestsPassed) {
      onNotice({ ok: false, msg: 'لا يمكن تفعيل الخدمة قبل اجتياز اختبارات الوصول والمصادقة والاستعلام بنجاح' });
      return;
    }
    setWizBusy(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/connect/adapters/configure', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          adapterId: wizId,
          providerName: wizProviderName,
          baseUrl: wizBaseUrl,
          authType: wizAuthType,
          apiKey: wizApiKey,
          hmacSecret: wizHmacSecret,
          certPem: wizCertPem,
          environment: wizEnv,
        }),
      });
      const json = await parseApiJson(res, 'فشل حفظ الأسرار في الخزنة');
      if (!res.ok) throw new Error(json?.error || 'فشل حفظ الأسرار في الخزنة');

      const latestLatency =
        wizResults.INQUIRY?.latencyMs ?? wizResults.AUTH?.latencyMs ?? wizResults.REACHABILITY?.latencyMs ?? 0;

      const adapterPayload: Record<string, unknown> = {
        adapterId: wizId,
        providerName: wizProviderName.trim(),
        category: wizCategory,
        environment: wizEnv,
        baseUrl: wizBaseUrl.trim(),
        authType: wizAuthType,
        merchantId: wizMerchantId.trim(),
        status: activateNow ? 'ACTIVE' : 'DRAFT',
        wizardStepCompleted: activateNow ? 12 : 11,
        lastTestStatus: allTestsPassed ? 'PASS' : 'FAIL',
        lastLatencyMs: latestLatency,
        lastTestedAt: new Date().toISOString(),
        ...(json.certReport?.validToIso ? { certExpiresAtIso: json.certReport.validToIso } : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(doc(db, 'external_adapters', wizId), adapterPayload, { merge: true });
      setWizSavedOk(true);
      await fetchVaultAndCerts();
      onNotice({
        ok: true,
        msg: activateNow
          ? `تم حفظ وتفعيل المزود "${wizProviderName}" بنجاح في RUKN CONNECT`
          : `تم حفظ مسودة المزود "${wizProviderName}" وتشفير أسراره في الخزنة`,
      });
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'فشل حفظ الاتصال' });
    } finally {
      setWizBusy(false);
    }
  };

  const handleSaveWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!whLabel.trim() || !whUrl.trim().startsWith('https://')) {
      onNotice({ ok: false, msg: 'يرجى إدخال اسم نقطة الـ Webhook ورابط HTTPS صالح' });
      return;
    }
    setWhBusy(true);
    try {
      const webhookId = `whk_${Date.now().toString().slice(-8)}`;
      const headers = await getAuthHeaders();
      const res = await fetch('/api/webhooks/configure', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          webhookId,
          label: whLabel.trim(),
          targetUrl: whUrl.trim(),
          signingSecret: whSecret.trim() || undefined,
        }),
      });
      const json = await parseApiJson(res, 'تعذر حفظ Webhook');
      if (!res.ok) throw new Error(json?.error || 'تعذر حفظ Webhook');

      await setDoc(doc(db, 'webhook_endpoints', webhookId), {
        webhookId,
        label: whLabel.trim(),
        targetUrl: whUrl.trim(),
        events: whEvents
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 12),
        enabled: true,
        signingAlgo: 'HMAC-SHA256',
        lastDeliveryStatus: 'UNTESTED',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setWhLabel('');
      setWhUrl('https://');
      setWhSecret('');
      await fetchVaultAndCerts();
      onNotice({
        ok: true,
        msg: `تم إنشاء Webhook وتخزين سر HMAC-SHA256 في الخزنة (بصمة: ${json.signingSecretFingerprint})`,
      });
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'تعذر حفظ Webhook' });
    } finally {
      setWhBusy(false);
    }
  };

  const handleTestWebhook = async (wh: WebhookEndpointDoc) => {
    setWhBusy(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/webhooks/test', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          webhookId: wh.webhookId,
          targetUrl: wh.targetUrl,
          event: wh.events[0] || 'RUKN_CONNECT_TEST',
        }),
      });
      const json = await parseApiJson(res, 'فشل اختبار Webhook');
      await updateDoc(doc(db, 'webhook_endpoints', wh.webhookId), {
        lastHttpStatus: Number(json.httpStatus || 0),
        lastLatencyMs: Number(json.latencyMs || 0),
        lastDeliveryStatus: json.ok ? 'SUCCESS' : 'FAILED',
        lastTestedAt: new Date().toISOString(),
        updatedAt: serverTimestamp(),
      });
      onNotice({
        ok: Boolean(json.ok),
        msg: json.ok
          ? `نجح إرسال Webhook الموقّع بـ HMAC-SHA256 (HTTP ${json.httpStatus} · ${json.latencyMs}ms)`
          : `تعذر تسليم Webhook: ${json.error || `HTTP ${json.httpStatus}`}`,
      });
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'فشل اختبار Webhook' });
    } finally {
      setWhBusy(false);
    }
  };

  const handleVerifySignatureProbe = async () => {
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/webhooks/verify-signature', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          webhookId: whVerifyId,
          signatureHeader: whVerifySig,
          rawBody: whVerifyBody,
        }),
      });
      const json = await parseApiJson<{ valid: boolean; reason?: string }>(res, 'تعذر التحقق من التوقيع');
      setWhVerifyRes(json);
    } catch {
      setWhVerifyRes({ valid: false, reason: 'تعذر الاتصال بالخادم' });
    }
  };

  return (
    <div className="space-y-6 animate-rukn-enter">
      {/* Unified RUKN CONNECT Header & KPI Strip */}
      <div className="bg-gradient-to-l from-[#172C46] via-[#172C46] to-[#0F1E32] text-white rounded-2xl p-6 border border-[#C6A66B]/35 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="text-[11px] font-mono-tabular uppercase tracking-[0.2em] text-[#C6A66B] font-bold">
              RUKN CONNECT – INTEGRATIONS CONTROL CENTER
            </div>
            <h2 className="text-xl font-extrabold mt-1">
              مركز التحكم الشامل للتكاملات والشبكات الخارجية
            </h2>
            <p className="text-xs text-slate-300 mt-1">
              إدارة PalPay وJawwal Pay وTweetSMS والمزودين المخصصين عبر المعالج الذكي ذي 12 خطوة، خزنة المفاتيح AES-256-GCM، وشهادات X.509 وWebhooks.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setSubTab('wizard');
              setWizardStep(1);
              setWizSavedOk(false);
              setWizId(`adp_${Date.now().toString().slice(-6)}`);
            }}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#C6A66B] text-[#172C46] text-xs font-extrabold hover:bg-[#d3b67e]"
          >
            <Plug className="w-4 h-4" />
            ربط خدمة جديدة (12 خطوة)
          </button>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          {[
            { label: 'القنوات النشطة', val: String(activeRailsCount) },
            { label: 'المزودون المخصصون', val: String(externalAdapters.length) },
            { label: 'نقاط Webhooks', val: String(webhookEndpoints.length) },
            { label: 'أسرار في الخزنة', val: String(vaultInventory.length) },
            { label: 'تنبيهات الشهادات', val: String(certAlertCount) },
          ].map((k, idx) => (
            <div key={idx} className="rounded-xl bg-white/10 border border-white/10 px-4 py-3">
              <div className="text-[11px] text-slate-300">{k.label}</div>
              <div className="text-lg font-extrabold font-mono-tabular text-[#C6A66B] mt-0.5">{k.val}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap gap-2 bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-2">
        {[
          { id: 'cards' as const, label: 'بطاقات الخدمات والسرعة', icon: Layers },
          { id: 'wizard' as const, label: 'المعالج الذكي (12 خطوة)', icon: Wrench },
          { id: 'legacy' as const, label: 'البوابات الشريكة (PalPay · Jawwal · SMS)', icon: SlidersHorizontal },
          { id: 'webhooks' as const, label: 'Webhooks وتوقيع HMAC', icon: Webhook },
          { id: 'vault' as const, label: 'خزنة المفاتيح والشهادات', icon: KeyRound },
        ].map((t) => {
          const Icon = t.icon;
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition-colors ${
                active
                  ? 'bg-[#172C46] text-white'
                  : 'text-[#172C46]/80 dark:text-slate-300 hover:bg-[#F8F7F3] dark:hover:bg-white/5'
              }`}
            >
              <Icon className="w-3.5 h-3.5 text-[#C6A66B]" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: SERVICE CARDS */}
      {subTab === 'cards' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {/* PalPay Card */}
            <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <BrandLogoSvg code="PPY" />
                  <div>
                    <div className="font-bold text-sm text-[#172C46] dark:text-white">محفظة بال بي – PalPay</div>
                    <div className="text-[11px] font-mono-tabular text-[#172C46]/60 dark:text-slate-400">
                      Mahfazati v1.0 · PRODUCTION
                    </div>
                  </div>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-lg text-[10px] font-bold font-mono-tabular ${
                    palpayRail?.connectionStatus === 'CONNECTED'
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                  }`}
                >
                  {palpayRail?.connectionStatus || 'UNCONFIGURED'}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2 text-[11px] bg-[#F8F7F3] dark:bg-[#0B1523] rounded-xl p-3 font-mono-tabular">
                <div>
                  <span className="text-[#172C46]/55 dark:text-slate-400 block">زمن الاستجابة</span>
                  <span className="font-bold">
                    {typeof palpayRail?.lastLatencyMs === 'number' ? `${palpayRail.lastLatencyMs} ms` : '—'}
                  </span>
                </div>
                <div>
                  <span className="text-[#172C46]/55 dark:text-slate-400 block">آخر فحص</span>
                  <span className="font-bold">
                    {palpayRail?.lastCheckedAt ? new Date(palpayRail.lastCheckedAt).toLocaleTimeString('ar-PS') : 'لم يُفحص'}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    onSelectLegacyRail('rail_palpay');
                    setSubTab('legacy');
                  }}
                  className="px-3 py-1.5 rounded-lg border border-[#172C46]/15 dark:border-white/15 text-xs font-semibold hover:bg-[#F8F7F3] dark:hover:bg-white/5"
                >
                  تعديل
                </button>
                <button
                  type="button"
                  onClick={() => onTestLegacyRail('rail_palpay')}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#172C46] text-white text-xs font-semibold"
                >
                  <Activity className="w-3 h-3 text-[#C6A66B]" />
                  فحص الاتصال
                </button>
                {palpayRail && (
                  <button
                    type="button"
                    onClick={() => onToggleRailEnabled(palpayRail)}
                    className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-bold ${
                      palpayRail.enabled ? 'bg-emerald-600 text-white' : 'bg-slate-600 text-white'
                    }`}
                  >
                    <Power className="w-3 h-3" />
                    {palpayRail.enabled ? 'مفعّل' : 'متوقف'}
                  </button>
                )}
              </div>
            </div>

            {/* Jawwal Pay Card */}
            <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <BrandLogoSvg code="JWP" />
                  <div>
                    <div className="font-bold text-sm text-[#172C46] dark:text-white">محفظة جوال بي – Jawwal Pay</div>
                    <div className="text-[11px] font-mono-tabular text-[#172C46]/60 dark:text-slate-400">
                      MPAY Gateway · HTTPS
                    </div>
                  </div>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-lg text-[10px] font-bold font-mono-tabular ${
                    jawwalRail?.connectionStatus === 'CONNECTED'
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                  }`}
                >
                  {jawwalRail?.connectionStatus || 'UNCONFIGURED'}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2 text-[11px] bg-[#F8F7F3] dark:bg-[#0B1523] rounded-xl p-3 font-mono-tabular">
                <div>
                  <span className="text-[#172C46]/55 dark:text-slate-400 block">زمن الاستجابة</span>
                  <span className="font-bold">
                    {typeof jawwalRail?.lastLatencyMs === 'number' ? `${jawwalRail.lastLatencyMs} ms` : '—'}
                  </span>
                </div>
                <div>
                  <span className="text-[#172C46]/55 dark:text-slate-400 block">آخر فحص</span>
                  <span className="font-bold">
                    {jawwalRail?.lastCheckedAt ? new Date(jawwalRail.lastCheckedAt).toLocaleTimeString('ar-PS') : 'لم يُفحص'}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    onSelectLegacyRail('rail_jawwalpay');
                    setSubTab('legacy');
                  }}
                  className="px-3 py-1.5 rounded-lg border border-[#172C46]/15 dark:border-white/15 text-xs font-semibold hover:bg-[#F8F7F3] dark:hover:bg-white/5"
                >
                  تعديل
                </button>
                <button
                  type="button"
                  onClick={() => onTestLegacyRail('rail_jawwalpay')}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#172C46] text-white text-xs font-semibold"
                >
                  <Activity className="w-3 h-3 text-[#C6A66B]" />
                  فحص الاتصال
                </button>
                {jawwalRail && (
                  <button
                    type="button"
                    onClick={() => onToggleRailEnabled(jawwalRail)}
                    className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-bold ${
                      jawwalRail.enabled ? 'bg-emerald-600 text-white' : 'bg-slate-600 text-white'
                    }`}
                  >
                    <Power className="w-3 h-3" />
                    {jawwalRail.enabled ? 'مفعّل' : 'متوقف'}
                  </button>
                )}
              </div>
            </div>

            {/* TweetSMS Card */}
            <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <BrandLogoSvg code="SMS" />
                  <div>
                    <div className="font-bold text-sm text-[#172C46] dark:text-white">بوابة TweetSMS الرسمية</div>
                    <div className="text-[11px] font-mono-tabular text-[#172C46]/60 dark:text-slate-400">
                      {smsGatewayAccountName || 'OTP & Transactional Alerts'}
                    </div>
                  </div>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-lg text-[10px] font-bold font-mono-tabular ${
                    smsGatewayConfigured
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                  }`}
                >
                  {smsGatewayConfigured ? 'CONNECTED' : 'UNCONFIGURED'}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2 text-[11px] bg-[#F8F7F3] dark:bg-[#0B1523] rounded-xl p-3 font-mono-tabular">
                <div>
                  <span className="text-[#172C46]/55 dark:text-slate-400 block">البروتوكول</span>
                  <span className="font-bold">HTTPS API</span>
                </div>
                <div>
                  <span className="text-[#172C46]/55 dark:text-slate-400 block">تخزين المفتاح</span>
                  <span className="font-bold text-emerald-600">AES-256-GCM</span>
                </div>
              </div>

              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setSubTab('legacy')}
                  className="px-3 py-1.5 rounded-lg border border-[#172C46]/15 dark:border-white/15 text-xs font-semibold"
                >
                  إدارة البوابة
                </button>
                <button
                  type="button"
                  onClick={onTestSmsGateway}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#172C46] text-white text-xs font-semibold"
                >
                  <RefreshCw className="w-3 h-3 text-[#C6A66B]" />
                  فحص وتحديث
                </button>
              </div>
            </div>

            {/* Dynamic Custom Adapters */}
            {externalAdapters.map((adp) => (
              <div
                key={adp.adapterId}
                className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-5 space-y-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <BrandLogoSvg code="ADP" />
                    <div>
                      <div className="font-bold text-sm text-[#172C46] dark:text-white">{adp.providerName}</div>
                      <div className="text-[11px] font-mono-tabular text-[#172C46]/60 dark:text-slate-400">
                        {adp.category} · {adp.environment} · {adp.authType}
                      </div>
                    </div>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-lg text-[10px] font-bold font-mono-tabular ${
                      adp.status === 'ACTIVE'
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                    }`}
                  >
                    {adp.status}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2 text-[11px] bg-[#F8F7F3] dark:bg-[#0B1523] rounded-xl p-3 font-mono-tabular">
                  <div>
                    <span className="text-[#172C46]/55 dark:text-slate-400 block">الكمون</span>
                    <span className="font-bold">{typeof adp.lastLatencyMs === 'number' ? `${adp.lastLatencyMs} ms` : '—'}</span>
                  </div>
                  <div>
                    <span className="text-[#172C46]/55 dark:text-slate-400 block">آخر اختبار</span>
                    <span className="font-bold">
                      {adp.lastTestedAt ? new Date(adp.lastTestedAt).toLocaleTimeString('ar-PS') : '—'}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setWizId(adp.adapterId);
                      setWizProviderName(adp.providerName);
                      setWizCategory(adp.category);
                      setWizEnv(adp.environment);
                      setWizBaseUrl(adp.baseUrl);
                      setWizAuthType(adp.authType);
                      setWizMerchantId(adp.merchantId || '');
                      setWizardStep(1);
                      setSubTab('wizard');
                    }}
                    className="px-3 py-1.5 rounded-lg border border-[#172C46]/15 dark:border-white/15 text-xs font-semibold"
                  >
                    تعديل
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const headers = await getAuthHeaders();
                        const res = await fetch('/api/connect/adapters/test-step', {
                          method: 'POST',
                          headers,
                          body: JSON.stringify({
                            adapterId: adp.adapterId,
                            step: 'REACHABILITY',
                            baseUrl: adp.baseUrl,
                            authType: adp.authType,
                          }),
                        });
                        const json = await parseApiJson(res, 'تعذر فحص المزود');
                        await updateDoc(doc(db, 'external_adapters', adp.adapterId), {
                          lastTestStatus: json.ok ? 'PASS' : 'FAIL',
                          lastLatencyMs: Number(json.latencyMs || 0),
                          lastTestedAt: new Date().toISOString(),
                          updatedAt: serverTimestamp(),
                        });
                        onNotice({ ok: Boolean(json.ok), msg: json.summary || 'اكتمل الفحص' });
                      } catch (err) {
                        onNotice({
                          ok: false,
                          msg: err instanceof Error ? err.message : 'فشل فحص المزود',
                        });
                      }
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#172C46] text-white text-xs font-semibold"
                  >
                    <Activity className="w-3 h-3 text-[#C6A66B]" />
                    فحص
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const nextStatus = adp.status === 'ACTIVE' ? 'PAUSED' : 'ACTIVE';
                      await updateDoc(doc(db, 'external_adapters', adp.adapterId), {
                        status: nextStatus,
                        updatedAt: serverTimestamp(),
                      });
                      onNotice({
                        ok: true,
                        msg: `تم تحديث حالة "${adp.providerName}" إلى ${nextStatus}`,
                      });
                    }}
                    className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-bold ${
                      adp.status === 'ACTIVE' ? 'bg-emerald-600 text-white' : 'bg-slate-600 text-white'
                    }`}
                  >
                    <Power className="w-3 h-3" />
                    {adp.status === 'ACTIVE' ? 'مفعّل' : 'متوقف'}
                  </button>
                </div>
              </div>
            ))}
          </div>

          {/* Connection & Latency Log */}
          <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-3">
            <h3 className="text-sm font-bold text-[#172C46] dark:text-white">
              سجل اتصالات القنوات الخارجية وزمن الاستجابة ({externalTransfers.length})
            </h3>
            {externalTransfers.length === 0 ? (
              <p className="text-xs text-[#172C46]/60 dark:text-slate-400">لا توجد حوالات خارجية مسجلة حتى الآن.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-right">
                  <thead>
                    <tr className="border-b border-[#172C46]/10 dark:border-white/10 text-[#172C46]/60 dark:text-slate-400">
                      <th className="py-2 px-2">المرجع</th>
                      <th className="py-2 px-2">الشبكة</th>
                      <th className="py-2 px-2">المعرف الخارجي</th>
                      <th className="py-2 px-2">HTTP</th>
                      <th className="py-2 px-2">الزمن</th>
                      <th className="py-2 px-2">الحالة</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#172C46]/10 dark:divide-white/10 font-mono-tabular">
                    {externalTransfers.slice(0, 10).map((t) => (
                      <tr key={t.transferId}>
                        <td className="py-2 px-2 font-bold">{t.referenceNumber}</td>
                        <td className="py-2 px-2 font-sans">{t.walletName}</td>
                        <td className="py-2 px-2">{t.externalTxId || '—'}</td>
                        <td className="py-2 px-2">{t.httpStatus || '—'}</td>
                        <td className="py-2 px-2">{t.latencyMs ? `${t.latencyMs} ms` : '—'}</td>
                        <td className="py-2 px-2 font-bold">{t.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: 12-STEP SMART CONNECTION WIZARD */}
      {subTab === 'wizard' && (
        <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-lg font-bold text-[#172C46] dark:text-white">
                المعالج الذكي لربط الخدمات الخارجية (12 خطوة)
              </h3>
              <p className="text-xs text-[#172C46]/65 dark:text-slate-400">
                الخطوة {wizardStep} من 12 — {WIZARD_STEPS[wizardStep - 1]}
              </p>
            </div>
            <span className="px-3 py-1 rounded-lg bg-[#172C46] text-[#C6A66B] text-xs font-mono-tabular font-bold">
              {Math.round((wizardStep / 12) * 100)}%
            </span>
          </div>

          <div className="grid grid-cols-3 md:grid-cols-6 lg:grid-cols-12 gap-1.5">
            {WIZARD_STEPS.map((label, idx) => {
              const sNum = idx + 1;
              const isCurrent = wizardStep === sNum;
              const isDone = wizardStep > sNum;
              return (
                <button
                  key={sNum}
                  type="button"
                  onClick={() => setWizardStep(sNum)}
                  title={label}
                  className={`py-2 px-1 rounded-lg text-[10px] font-mono-tabular font-bold border transition-colors ${
                    isCurrent
                      ? 'bg-[#172C46] text-[#C6A66B] border-[#C6A66B]'
                      : isDone
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                      : 'bg-[#F8F7F3] dark:bg-[#0B1523] text-[#172C46]/60 dark:text-slate-400 border-[#172C46]/10 dark:border-white/10'
                  }`}
                >
                  {sNum}
                </button>
              );
            })}
          </div>

          {/* Step Content */}
          <div className="p-5 rounded-2xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#172C46]/10 dark:border-white/10 space-y-4">
            {wizardStep === 1 && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">معرّف المزود (Adapter ID)</label>
                  <input
                    value={wizId}
                    onChange={(e) => setWizId(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-white dark:bg-[#122238] text-xs font-mono-tabular"
                    dir="ltr"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">اسم المزود الرسمي *</label>
                  <input
                    value={wizProviderName}
                    onChange={(e) => setWizProviderName(e.target.value)}
                    placeholder="مثال: بوابة الدفع الوطنية"
                    className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-white dark:bg-[#122238] text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">تصنيف الخدمة</label>
                  <select
                    value={wizCategory}
                    onChange={(e) => setWizCategory(e.target.value as ExternalAdapterDoc['category'])}
                    className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-white dark:bg-[#122238] text-xs"
                  >
                    <option value="WALLET">WALLET — محفظة إلكترونية</option>
                    <option value="BANK">BANK — ربط بنكي</option>
                    <option value="PAYMENT">PAYMENT — بوابة دفع</option>
                    <option value="SMS">SMS — مزود رسائل</option>
                    <option value="CUSTOM">CUSTOM — مزود مخصص</option>
                  </select>
                </div>
              </div>
            )}

            {wizardStep === 2 && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">رابط الأساس HTTPS Endpoint *</label>
                  <input
                    value={wizBaseUrl}
                    onChange={(e) => setWizBaseUrl(e.target.value)}
                    placeholder="https://api.provider.ps/v1"
                    className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-white dark:bg-[#122238] text-xs font-mono-tabular"
                    dir="ltr"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">مسار الفحص/الاستعلام (اختياري)</label>
                  <input
                    value={wizTestPath}
                    onChange={(e) => setWizTestPath(e.target.value)}
                    placeholder="health أو /status"
                    className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-white dark:bg-[#122238] text-xs font-mono-tabular"
                    dir="ltr"
                  />
                </div>
              </div>
            )}

            {wizardStep === 3 && (
              <div>
                <label className="block text-xs font-semibold mb-1.5">بروتوكول المصادقة المعتمد</label>
                <select
                  value={wizAuthType}
                  onChange={(e) => setWizAuthType(e.target.value as ExternalAdapterDoc['authType'])}
                  className="w-full md:w-1/2 px-3 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-white dark:bg-[#122238] text-xs"
                >
                  <option value="BEARER">Bearer Token (Authorization: Bearer)</option>
                  <option value="API_KEY_HEADER">X-Api-Key Header</option>
                  <option value="HMAC_SHA256">Bearer + HMAC-SHA256 Request Signing</option>
                  <option value="OAUTH2_CLIENT">OAuth 2.0 Client Credentials</option>
                  <option value="MTLS_CERT">Mutual TLS Certificate (mTLS)</option>
                </select>
              </div>
            )}

            {wizardStep === 4 && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">بيئة التشغيل</label>
                  <select
                    value={wizEnv}
                    onChange={(e) => setWizEnv(e.target.value as 'SANDBOX' | 'PRODUCTION')}
                    className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-white dark:bg-[#122238] text-xs"
                  >
                    <option value="SANDBOX">SANDBOX — بيئة اختبار</option>
                    <option value="PRODUCTION">PRODUCTION — بيئة إنتاج حية</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">معرّف التاجر Merchant / Client ID</label>
                  <input
                    value={wizMerchantId}
                    onChange={(e) => setWizMerchantId(e.target.value)}
                    placeholder="MRC-..."
                    className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-white dark:bg-[#122238] text-xs font-mono-tabular"
                    dir="ltr"
                  />
                </div>
              </div>
            )}

            {wizardStep === 5 && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">مفتاح API Key (يُشفر بـ AES-256-GCM على الخادم)</label>
                  <input
                    type="password"
                    value={wizApiKey}
                    onChange={(e) => setWizApiKey(e.target.value)}
                    placeholder="••••••••••••"
                    className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-white dark:bg-[#122238] text-xs font-mono-tabular"
                    dir="ltr"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">سر التوقيع HMAC / Client Secret (اختياري)</label>
                  <input
                    type="password"
                    value={wizHmacSecret}
                    onChange={(e) => setWizHmacSecret(e.target.value)}
                    placeholder="••••••••••••"
                    className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-white dark:bg-[#122238] text-xs font-mono-tabular"
                    dir="ltr"
                  />
                </div>
              </div>
            )}

            {wizardStep === 6 && (
              <div className="space-y-2">
                <label className="block text-xs font-semibold">شهادة X.509 بصيغة PEM (اختياري لمراقبة الانتهاء أو mTLS)</label>
                <textarea
                  rows={5}
                  value={wizCertPem}
                  onChange={(e) => setWizCertPem(e.target.value)}
                  placeholder="-----BEGIN CERTIFICATE-----&#10;...&#10;-----END CERTIFICATE-----"
                  className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-white dark:bg-[#122238] text-[11px] font-mono-tabular"
                  dir="ltr"
                />
              </div>
            )}

            {(wizardStep === 7 || wizardStep === 8 || wizardStep === 9) && (() => {
              const stepKey =
                wizardStep === 7 ? 'REACHABILITY' : wizardStep === 8 ? 'AUTH' : 'INQUIRY';
              const stepOutcome = wizResults[stepKey];
              return (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="text-xs font-bold">
                      {wizardStep === 7 && 'الخطوة 7: التحقق من الوصول الشبكي HTTPS إلى الخادم الخارجي'}
                      {wizardStep === 8 && 'الخطوة 8: التحقق من صحة ترويسات المصادقة والتوقيع'}
                      {wizardStep === 9 && 'الخطوة 9: اختبار استعلام فعلي وقياس زمن الاستجابة (ms)'}
                    </div>
                    <button
                      type="button"
                      disabled={wizBusy}
                      onClick={() => runWizardTestStep(stepKey)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#172C46] text-white text-xs font-bold disabled:opacity-50"
                    >
                      <Play className="w-3.5 h-3.5 text-[#C6A66B]" />
                      تنفيذ الاختبار المباشر الآن
                    </button>
                  </div>
                  {stepOutcome && (
                    <div
                      className={`p-3.5 rounded-xl border text-xs ${
                        stepOutcome.ok
                          ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-800 dark:text-emerald-200'
                          : 'bg-red-500/10 border-red-500/25 text-red-700 dark:text-red-300'
                      }`}
                    >
                      <div className="font-bold font-mono-tabular">
                        HTTP {stepOutcome.httpStatus} · {stepOutcome.latencyMs} ms
                      </div>
                      <div className="mt-1">{stepOutcome.summary}</div>
                    </div>
                  )}
                </div>
              );
            })()}

            {wizardStep === 10 && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <div className="p-3 rounded-xl bg-white dark:bg-[#122238] space-y-1">
                  <div><strong>المزود:</strong> {wizProviderName || 'غير محدد'}</div>
                  <div><strong>التصنيف / البيئة:</strong> {wizCategory} · {wizEnv}</div>
                  <div><strong>المصادقة:</strong> {wizAuthType}</div>
                  <div className="font-mono-tabular truncate" dir="ltr">{wizBaseUrl}</div>
                </div>
                <div className="p-3 rounded-xl bg-white dark:bg-[#122238] space-y-1 font-mono-tabular">
                  <div>7. REACHABILITY: {wizResults.REACHABILITY?.ok ? 'PASS' : 'PENDING/FAIL'}</div>
                  <div>8. AUTH: {wizResults.AUTH?.ok ? 'PASS' : 'PENDING/FAIL'}</div>
                  <div>9. INQUIRY: {wizResults.INQUIRY?.ok ? 'PASS' : 'PENDING/FAIL'}</div>
                </div>
              </div>
            )}

            {wizardStep === 11 && (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs">
                  سيتم تشفير مفاتيح API والشهادة داخل خزنة الخادم AES-256-GCM وحفظ ملف التكامل في Firestore.
                </div>
                <button
                  type="button"
                  disabled={wizBusy || !wizProviderName.trim() || !wizBaseUrl.startsWith('https://')}
                  onClick={() => handleSaveWizardAdapter(false)}
                  className="px-4 py-2 rounded-xl bg-[#172C46] text-white text-xs font-bold disabled:opacity-50"
                >
                  حفظ الاتصال في الخزنة كمسودة
                </button>
              </div>
            )}

            {wizardStep === 12 && (
              <div className="space-y-3">
                {!allTestsPassed && (
                  <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/25 text-xs text-amber-800 dark:text-amber-200 flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>يشترط اجتياز اختبارات الخطوات 7 و8 و9 قبل السماح بتفعيل الخدمة للإنتاج.</span>
                  </div>
                )}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs font-semibold">
                    {wizSavedOk ? 'تم الحفظ في الخزنة وجاهز للاعتماد' : 'تفعيل الخدمة تشغيلياً بعد نجاح الاختبارات'}
                  </div>
                  <button
                    type="button"
                    disabled={wizBusy || !allTestsPassed || !wizProviderName.trim()}
                    onClick={() => handleSaveWizardAdapter(true)}
                    className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-bold disabled:opacity-45"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    اعتماد وتفعيل الخدمة رسمياً
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center justify-between">
            <button
              type="button"
              disabled={wizardStep <= 1}
              onClick={() => setWizardStep((s) => Math.max(1, s - 1))}
              className="px-4 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 text-xs font-semibold disabled:opacity-40"
            >
              الخطوة السابقة
            </button>
            <button
              type="button"
              disabled={wizardStep >= 12}
              onClick={() => setWizardStep((s) => Math.min(12, s + 1))}
              className="px-4 py-2 rounded-xl bg-[#172C46] text-white text-xs font-bold disabled:opacity-40"
            >
              الخطوة التالية
            </button>
          </div>
        </div>
      )}

      {/* TAB 3: EXISTING PARTNER CONNECTORS (PalPay, Jawwal Pay, TweetSMS, Legacy Hub) */}
      {subTab === 'legacy' && <div className="space-y-6">{legacyConnectorsSlot}</div>}

      {/* TAB 4: WEBHOOKS & HMAC */}
      {subTab === 'webhooks' && (
        <div className="space-y-6">
          <form
            onSubmit={handleSaveWebhook}
            className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-4"
          >
            <h3 className="text-base font-bold">إدارة Webhooks وتوقيع HMAC-SHA256</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <input
                value={whLabel}
                onChange={(e) => setWhLabel(e.target.value)}
                placeholder="اسم نقطة الاستقبال *"
                className="px-3.5 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs"
              />
              <input
                value={whUrl}
                onChange={(e) => setWhUrl(e.target.value)}
                placeholder="https://partner.example.com/webhooks/rukn"
                className="px-3.5 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs font-mono-tabular"
                dir="ltr"
              />
              <input
                type="password"
                value={whSecret}
                onChange={(e) => setWhSecret(e.target.value)}
                placeholder="سر التوقيع HMAC (اتركه فارغاً للتوليد التلقائي بالخادم)"
                className="px-3.5 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs font-mono-tabular"
                dir="ltr"
              />
              <input
                value={whEvents}
                onChange={(e) => setWhEvents(e.target.value)}
                placeholder="الأحداث المشتركة مفصولة بفاصلة"
                className="px-3.5 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs font-mono-tabular"
                dir="ltr"
              />
            </div>
            <button
              type="submit"
              disabled={whBusy}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#172C46] text-white text-xs font-bold disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5 text-[#C6A66B]" />
              تسجيل Webhook وتشفير السر بالخزنة
            </button>
          </form>

          <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-3">
            <h4 className="text-sm font-bold">نقاط Webhooks المسجلة ({webhookEndpoints.length})</h4>
            {webhookEndpoints.length === 0 ? (
              <p className="text-xs text-[#172C46]/60 dark:text-slate-400">لا توجد نقاط Webhooks مسجلة بعد.</p>
            ) : (
              <div className="space-y-2.5">
                {webhookEndpoints.map((wh) => (
                  <div
                    key={wh.webhookId}
                    className="p-3.5 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] flex flex-wrap items-center justify-between gap-3 text-xs"
                  >
                    <div>
                      <div className="font-bold">{wh.label}</div>
                      <div className="font-mono-tabular text-[11px] text-[#172C46]/70 dark:text-slate-400" dir="ltr">
                        {wh.targetUrl} · {wh.lastDeliveryStatus || 'UNTESTED'}{' '}
                        {wh.lastHttpStatus ? `(HTTP ${wh.lastHttpStatus} · ${wh.lastLatencyMs}ms)` : ''}
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={whBusy}
                        onClick={() => handleTestWebhook(wh)}
                        className="px-3 py-1.5 rounded-lg bg-[#172C46] text-white font-semibold"
                      >
                        اختبار إرسال موقّع
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          updateDoc(doc(db, 'webhook_endpoints', wh.webhookId), {
                            enabled: !wh.enabled,
                            updatedAt: serverTimestamp(),
                          })
                        }
                        className={`px-3 py-1.5 rounded-lg font-bold ${
                          wh.enabled ? 'bg-emerald-600 text-white' : 'bg-slate-600 text-white'
                        }`}
                      >
                        {wh.enabled ? 'مفعل' : 'متوقف'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-3">
            <h4 className="text-sm font-bold">التحقق من توقيع ترويسة X-Rukn-Signature (Replay-Safe)</h4>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <input
                value={whVerifyId}
                onChange={(e) => setWhVerifyId(e.target.value)}
                placeholder="Webhook ID (مثال: whk_12345678)"
                className="px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular"
                dir="ltr"
              />
              <input
                value={whVerifySig}
                onChange={(e) => setWhVerifySig(e.target.value)}
                placeholder="t=1700000000,v1=..."
                className="px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular"
                dir="ltr"
              />
              <textarea
                rows={2}
                value={whVerifyBody}
                onChange={(e) => setWhVerifyBody(e.target.value)}
                placeholder='{"event":"TRANSFER_COMPLETED"}'
                className="md:col-span-2 px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular"
                dir="ltr"
              />
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={handleVerifySignatureProbe}
                className="px-4 py-2 rounded-xl border border-[#C6A66B] text-xs font-bold"
              >
                فحص صحة التوقيع
              </button>
              {whVerifyRes && (
                <span className={`text-xs font-bold ${whVerifyRes.valid ? 'text-emerald-600' : 'text-red-600'}`}>
                  {whVerifyRes.valid ? 'التوقيع صحيح ومطابق زمنياً' : `توقيع غير صالح: ${whVerifyRes.reason || ''}`}
                </span>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: SECRET VAULT INVENTORY & X.509 CERTIFICATES */}
      {subTab === 'vault' && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold flex items-center gap-2">
                  <Lock className="w-4 h-4 text-[#C6A66B]" />
                  خزنة الأسرار المركزية (AES-256-GCM Secret Vault)
                </h3>
                <p className="text-xs text-[#172C46]/65 dark:text-slate-400">
                  تُخزَّن المفاتيح مشفرة على الخادم فقط — لا تظهر قيم المفاتيح في المتصفح أو قاعدة البيانات أو السجلات نهائياً.
                </p>
              </div>
              <button
                type="button"
                onClick={fetchVaultAndCerts}
                disabled={loadingVault}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 text-xs font-semibold"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                تحديث الجرد
              </button>
            </div>

            {vaultInventory.length === 0 ? (
              <p className="text-xs text-[#172C46]/60 dark:text-slate-400">لا توجد إدخالات محفوظة في الخزنة حالياً.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-right">
                  <thead>
                    <tr className="border-b border-[#172C46]/10 dark:border-white/10 text-[#172C46]/60 dark:text-slate-400">
                      <th className="py-2 px-2">المعرّف</th>
                      <th className="py-2 px-2">الفئة</th>
                      <th className="py-2 px-2">الاسم</th>
                      <th className="py-2 px-2">الحقول المحمية</th>
                      <th className="py-2 px-2">البصمة SHA-256</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#172C46]/10 dark:divide-white/10 font-mono-tabular">
                    {vaultInventory.map((v) => {
                      const keyList = Array.isArray(v.keysPresent)
                        ? v.keysPresent
                        : Array.isArray(v.secretKeyNames)
                        ? v.secretKeyNames
                        : [];
                      const sealLabel =
                        v.fingerprintSha256 ||
                        `AES-256-GCM${typeof v.rotatedCount === 'number' ? ` · v${v.rotatedCount}` : ''}`;
                      return (
                        <tr key={v.entryId}>
                          <td className="py-2 px-2 font-bold">{v.entryId}</td>
                          <td className="py-2 px-2">{v.category}</td>
                          <td className="py-2 px-2 font-sans">{v.label}</td>
                          <td className="py-2 px-2">{keyList.join(', ') || '—'}</td>
                          <td className="py-2 px-2 text-[#C6A66B]">{sealLabel}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-3">
            <h3 className="text-base font-bold flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#C6A66B]" />
              مراقبة صلاحية الشهادات الأمنية X.509 ({certificates.length})
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {certificates.map((cert) => (
                <div
                  key={cert.id}
                  className="p-4 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#172C46]/10 dark:border-white/10 text-xs flex items-center justify-between gap-3"
                >
                  <div>
                    <div className="font-bold">{cert.label}</div>
                    <div className="font-mono-tabular text-[11px] text-[#172C46]/65 dark:text-slate-400 mt-0.5">
                      {cert.validToIso ? `انتهاء: ${cert.validToIso.slice(0, 10)}` : cert.present ? 'شهادة مفعلة' : 'غير مرفقة بعد'}
                      {typeof cert.daysRemaining === 'number' ? ` · متبقي ${cert.daysRemaining} يوم` : ''}
                    </div>
                  </div>
                  <span
                    className={`px-2.5 py-1 rounded-lg font-mono-tabular font-bold text-[10px] ${
                      cert.status === 'VALID'
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : cert.status === 'EXPIRING_SOON' || cert.status === 'MISSING'
                        ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                        : 'bg-red-500/15 text-red-700 dark:text-red-300'
                    }`}
                  >
                    {cert.status}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="text-[11px] text-[#172C46]/60 dark:text-slate-400">
            إجمالي مزودي لوحة RUKN HUB الأساسية المسجلين: {integrations.length} مزود.
          </div>
        </div>
      )}
    </div>
  );
};
