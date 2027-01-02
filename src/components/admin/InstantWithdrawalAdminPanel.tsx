import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  Ban,
  CheckCircle2,
  Clock,
  Loader2,
  Play,
  Plus,
  Power,
  RefreshCw,
  ShieldCheck,
  Trash2,
  XCircle,
  Zap,
} from 'lucide-react';
import { getAuthHeaders } from '../../lib/firebase';
import { formatMicroToUsdt, maskTronAddress, parseUsdtToMicro } from '../../lib/usdtUtils';

type InstantStatus =
  | 'INITIATED'
  | 'VALIDATING'
  | 'RESERVED'
  | 'SIGNING'
  | 'BROADCASTING'
  | 'CONFIRMING'
  | 'COMPLETED'
  | 'FAILED'
  | 'SECURITY_BLOCKED';

type ToggleButtonState = 'DISABLED' | 'BLOCKED_NOT_READY' | 'READY' | 'ENABLED' | 'EMERGENCY_STOP';
type ReadinessState = 'COMPLETED' | 'INCOMPLETE' | 'TESTING' | 'FAILED';

interface InstantConfig {
  autoWithdrawalEnabled: boolean;
  emergencyStop: boolean;
  network: 'nile' | 'mainnet';
  minWithdrawalMicro: string;
  maxWithdrawalMicro: string;
  dailyUserLimitMicro: string;
  dailyTreasuryLimitMicro: string;
  networkFeeMicro: string;
  serviceFeeMicro: string;
  liquidityReserveRatioBps: number;
  requiredConfirmations: number;
  blockedAddresses: string[];
}

interface ReadinessCheckItem {
  key: string;
  labelAr: string;
  state: ReadinessState;
  stateLabelAr: string;
  evidence: string | null;
  checkedAt: string | null;
  checkedBy: string | null;
}

interface NetworkReadinessCard {
  rpcConnected: boolean;
  apiKeyConfigured: boolean;
  apiRateLimited: boolean;
  latestBlockNumber: number | null;
  responseTimeMs: number;
  contractGateStatus: string;
  ready: boolean;
}

interface AuditEntry {
  id: string;
  actorUid: string;
  actorRole: string;
  action: string;
  target: string;
  detail: string;
  createdAt: string;
}

interface DashboardResp {
  ok: boolean;
  config: InstantConfig;
  readiness: {
    readyForProduction: boolean;
    signerStatus: 'SIGNER_READY' | 'SIGNER_DISABLED';
    signerReasonAr: string | null;
    checks: Array<{ key: string; labelAr: string; passed: boolean }>;
  };
  stats: {
    total: number;
    completed: number;
    confirming: number;
    failed: number;
    securityBlocked: number;
    totalCompletedFormatted: string;
  };
  withdrawals: Array<{
    id: string;
    referenceNumber: string;
    userId: string;
    network: 'nile' | 'mainnet';
    destinationAddress: string;
    amountMicro: string;
    networkFeeMicro: string;
    serviceFeeMicro: string;
    totalDebitMicro: string;
    status: InstantStatus;
    txHash?: string;
    confirmations: number;
    requiredConfirmations: number;
    failureReasonAr?: string;
    createdAt: string;
  }>;
  ledgerEntriesCount: number;
}

interface CanonicalSettingsResp {
  ok: boolean;
  buttonState: ToggleButtonState;
  isReady: boolean;
  messageAr: string;
  missing: string[];
  external_withdrawals_enabled: boolean;
  external_withdrawals_emergency_stop: boolean;
  effectiveEnabled: boolean;
}

const FIXED_EXTERNAL_COPY_AR = `سحب USDT خارجي (TRON TRC20)

السحب الفوري والتلقائي إلى أي محفظة TRON TRC20 متوافقة بعد اجتياز الفحوص الأمنية والسيولة والحدود. يتم التوقيع والبث عبر خدمة التوقيع الآمنة على الخادم فقط دون انتظار موافقة يدوية للعمليات الاعتيادية.`;

const DISABLED_NOTICE_AR = 'السحب الخارجي بعملة USDT غير مفعّل حالياً من لوحة الإدارة.';

const STATUS_META: Record<InstantStatus, { label: string; cls: string }> = {
  INITIATED: { label: 'مُبادَر', cls: 'bg-slate-100 text-slate-700 border-slate-300' },
  VALIDATING: { label: 'جاري التحقق الآلي', cls: 'bg-sky-100 text-sky-800 border-sky-300' },
  RESERVED: { label: 'تم حجز الرصيد', cls: 'bg-indigo-100 text-indigo-800 border-indigo-300' },
  SIGNING: { label: 'جاري التوقيع الآمن', cls: 'bg-violet-100 text-violet-800 border-violet-300' },
  BROADCASTING: { label: 'جاري البث للشبكة', cls: 'bg-cyan-100 text-cyan-800 border-cyan-300' },
  CONFIRMING: { label: 'بانتظار التأكيدات', cls: 'bg-amber-100 text-amber-800 border-amber-300' },
  COMPLETED: { label: 'مكتمل ومؤكد', cls: 'bg-emerald-100 text-emerald-800 border-emerald-300' },
  FAILED: { label: 'فشل ومُسترد', cls: 'bg-rose-100 text-rose-800 border-rose-300' },
  SECURITY_BLOCKED: { label: 'محظور أمنياً', cls: 'bg-red-100 text-red-900 border-red-400' },
};

const READINESS_STATE_UI: Record<ReadinessState, { label: string; cls: string }> = {
  COMPLETED: { label: 'مكتمل', cls: 'bg-emerald-100 text-emerald-800 border-emerald-300' },
  INCOMPLETE: { label: 'غير مكتمل', cls: 'bg-amber-100 text-amber-800 border-amber-300' },
  TESTING: { label: 'قيد الفحص', cls: 'bg-sky-100 text-sky-800 border-sky-300' },
  FAILED: { label: 'فشل الفحص', cls: 'bg-rose-100 text-rose-800 border-rose-300' },
};

const BUTTON_STATE_BADGE: Record<ToggleButtonState, { label: string; cls: string }> = {
  DISABLED: { label: 'DISABLED — معطّل', cls: 'bg-slate-200 text-slate-800 border-slate-300' },
  BLOCKED_NOT_READY: { label: 'BLOCKED_NOT_READY — محمي وغير جاهز', cls: 'bg-amber-100 text-amber-900 border-amber-300' },
  READY: { label: 'READY — جاهز للتفعيل', cls: 'bg-teal-100 text-teal-800 border-teal-300' },
  ENABLED: { label: 'ENABLED — مفعّل تلقائياً', cls: 'bg-emerald-100 text-emerald-800 border-emerald-300' },
  EMERGENCY_STOP: { label: 'EMERGENCY_STOP — إيقاف طارئ', cls: 'bg-rose-100 text-rose-900 border-rose-400' },
};

export const InstantWithdrawalAdminPanel: React.FC = () => {
  const [data, setData] = useState<DashboardResp | null>(null);
  const [canonical, setCanonical] = useState<CanonicalSettingsResp | null>(null);
  const [evidenceChecks, setEvidenceChecks] = useState<ReadinessCheckItem[]>([]);
  const [nileLive, setNileLive] = useState<NetworkReadinessCard | null>(null);
  const [mainnetLive, setMainnetLive] = useState<NetworkReadinessCard | null>(null);
  const [lastCheckIso, setLastCheckIso] = useState<string | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [probing, setProbing] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Editable limits form
  const [network, setNetwork] = useState<'nile' | 'mainnet'>('nile');
  const [minUsdt, setMinUsdt] = useState('5');
  const [maxUsdt, setMaxUsdt] = useState('1000');
  const [dailyUserUsdt, setDailyUserUsdt] = useState('2500');
  const [dailyTreasuryUsdt, setDailyTreasuryUsdt] = useState('25000');
  const [netFeeUsdt, setNetFeeUsdt] = useState('1');
  const [svcFeeUsdt, setSvcFeeUsdt] = useState('0.5');
  const [reservePct, setReservePct] = useState('10');
  const [newBlocked, setNewBlocked] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const headers = await getAuthHeaders();
      const [dashRes, canonRes, secRes] = await Promise.all([
        fetch('/api/admin/usdt/instant-withdraw/dashboard', { headers }),
        fetch('/api/admin/tron/withdrawals/settings?live=false', { headers }),
        fetch('/api/admin/treasury-security/readiness', { headers }),
      ]);

      const json = (await dashRes.json()) as DashboardResp;
      if (json.ok) {
        setData(json);
        setNetwork(json.config.network);
        setMinUsdt(formatMicroToUsdt(json.config.minWithdrawalMicro, true));
        setMaxUsdt(formatMicroToUsdt(json.config.maxWithdrawalMicro, true));
        setDailyUserUsdt(formatMicroToUsdt(json.config.dailyUserLimitMicro, true));
        setDailyTreasuryUsdt(formatMicroToUsdt(json.config.dailyTreasuryLimitMicro, true));
        setNetFeeUsdt(formatMicroToUsdt(json.config.networkFeeMicro, true));
        setSvcFeeUsdt(formatMicroToUsdt(json.config.serviceFeeMicro, true));
        setReservePct(String(json.config.liquidityReserveRatioBps / 100));
      }

      if (canonRes.ok) {
        const canonJson = (await canonRes.json()) as CanonicalSettingsResp;
        if (canonJson.ok) setCanonical(canonJson);
      }

      if (secRes.ok) {
        const secJson = (await secRes.json()) as {
          ok?: boolean;
          readinessChecks?: ReadinessCheckItem[];
          auditLogs?: AuditEntry[];
        };
        if (secJson.ok) {
          setEvidenceChecks(secJson.readinessChecks || []);
          setAuditLogs(secJson.auditLogs || []);
        }
      }
    } catch {
      setMsg({ ok: false, text: 'تعذر تحميل إعدادات السحب التلقائي' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const runLiveReadiness = async () => {
    setProbing(true);
    setMsg(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/admin/treasury-security/readiness/run', {
        method: 'POST',
        headers,
      });
      const json = (await res.json()) as {
        ok?: boolean;
        checkedAtIso?: string;
        nile?: NetworkReadinessCard;
        mainnet?: NetworkReadinessCard;
        readinessChecks?: ReadinessCheckItem[];
        error?: string;
      };
      if (!res.ok || !json.ok) {
        setMsg({ ok: false, text: json.error || 'فشل فحص الجاهزية الحية' });
      } else {
        setNileLive(json.nile || null);
        setMainnetLive(json.mainnet || null);
        setLastCheckIso(json.checkedAtIso || new Date().toISOString());
        if (json.readinessChecks) setEvidenceChecks(json.readinessChecks);
        setMsg({ ok: true, text: 'تم تحديث فحوصات الجاهزية الحية لشبكتي Nile وMainnet بأدلة مسجلة.' });
        await load();
      }
    } catch {
      setMsg({ ok: false, text: 'تعذر الاتصال بخدمة فحص الجاهزية' });
    } finally {
      setProbing(false);
    }
  };

  const handleControlAction = async (action: 'enable' | 'disable' | 'emergency-on' | 'emergency-off') => {
    setSaving(true);
    setMsg(null);
    try {
      const headers = await getAuthHeaders();
      let url = '/api/admin/tron/withdrawals/disable';
      let body: Record<string, unknown> = {};
      if (action === 'enable') url = '/api/admin/tron/withdrawals/enable';
      if (action === 'emergency-on') {
        url = '/api/admin/tron/withdrawals/emergency-stop';
        body = { enabled: true, reason: 'إيقاف طارئ فوري من لوحة التحكم الأمنية' };
      }
      if (action === 'emergency-off') {
        url = '/api/admin/tron/withdrawals/emergency-stop';
        body = { enabled: false, reason: 'رفع الإيقاف الطارئ من لوحة الإدارة' };
      }

      const res = await fetch(url, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = (await res.json()) as { ok?: boolean; messageAr?: string; error?: string };
      if (!res.ok || !json.ok) {
        setMsg({ ok: false, text: json.error || json.messageAr || 'تم منع الإجراء لعدم استيفاء بوابات الجاهزية' });
      } else {
        setMsg({ ok: true, text: json.messageAr || 'تم تحديث حالة السحب الخارجي بنجاح.' });
      }
      await load();
    } catch {
      setMsg({ ok: false, text: 'تعذر التواصل مع الخادم' });
    } finally {
      setSaving(false);
    }
  };

  const saveLimits = async () => {
    setSaving(true);
    setMsg(null);
    try {
      const headers = await getAuthHeaders();
      const body = {
        network,
        minWithdrawalMicro: parseUsdtToMicro(minUsdt).toString(),
        maxWithdrawalMicro: parseUsdtToMicro(maxUsdt).toString(),
        dailyUserLimitMicro: parseUsdtToMicro(dailyUserUsdt).toString(),
        dailyTreasuryLimitMicro: parseUsdtToMicro(dailyTreasuryUsdt).toString(),
        networkFeeMicro: parseUsdtToMicro(netFeeUsdt).toString(),
        serviceFeeMicro: parseUsdtToMicro(svcFeeUsdt).toString(),
        liquidityReserveRatioBps: Math.round(Number(reservePct || '0') * 100),
      };
      const res = await fetch('/api/admin/tron/withdrawals/settings', {
        method: 'PATCH',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        setMsg({ ok: false, text: json.error || 'تعذر حفظ حدود السحب' });
      } else {
        setMsg({ ok: true, text: 'تم حفظ حدود ورسوم السحب التلقائي بنجاح.' });
        await load();
      }
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'صيغة رقمية غير صالحة' });
    } finally {
      setSaving(false);
    }
  };

  const addBlocked = async () => {
    if (!newBlocked.trim()) return;
    setMsg(null);
    const headers = await getAuthHeaders();
    const res = await fetch('/api/admin/usdt/instant-withdraw/blocked-addresses', {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ address: newBlocked.trim() }),
    });
    const json = (await res.json()) as { ok?: boolean; error?: string };
    if (json.ok) {
      setNewBlocked('');
      setMsg({ ok: true, text: 'تمت إضافة العنوان إلى قائمة الحظر.' });
      await load();
    } else {
      setMsg({ ok: false, text: json.error || 'عنوان TRON غير صالح' });
    }
  };

  const removeBlocked = async (addr: string) => {
    const headers = await getAuthHeaders();
    await fetch(`/api/admin/usdt/instant-withdraw/blocked-addresses/${encodeURIComponent(addr)}`, {
      method: 'DELETE',
      headers,
    });
    await load();
  };

  const emergencyActive = Boolean(canonical?.external_withdrawals_emergency_stop ?? data?.config.emergencyStop ?? true);
  const effectiveEnabled = Boolean(canonical?.effectiveEnabled);
  const toggleState: ToggleButtonState = canonical?.buttonState ?? (emergencyActive ? 'EMERGENCY_STOP' : 'BLOCKED_NOT_READY');
  const allEvidenceCompleted = evidenceChecks.length === 6 && evidenceChecks.every((c) => c.state === 'COMPLETED');

  return (
    <div dir="rtl" className="rounded-2xl bg-white dark:bg-[#122238] border border-[#172C46]/15 dark:border-white/10 shadow-sm p-5 space-y-5">
      {/* Header & Explicit Controls */}
      <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-4 border-b border-[#172C46]/10 dark:border-white/10 pb-4">
        <div>
          <div className="text-[11px] font-bold text-[#C6A66B] tracking-wide">
            INSTANT AUTOMATIC TRON USDT WITHDRAWAL
          </div>
          <h3 className="text-base font-extrabold text-[#172C46] dark:text-white flex items-center gap-2 mt-0.5">
            <Zap className="w-4 h-4 text-[#C6A66B]" />
            إدارة السحب الخارجي الفوري والتلقائي (بدون انتظار موافقة يدوية)
          </h3>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px]">
            <span className={`px-2.5 py-0.5 rounded-md border font-mono font-bold ${BUTTON_STATE_BADGE[toggleState].cls}`}>
              {BUTTON_STATE_BADGE[toggleState].label}
            </span>
            <span className="text-slate-500 font-mono">
              آخر فحص: {lastCheckIso ? new Date(lastCheckIso).toLocaleString('ar-EG') : 'لم يُجرَ فحص حي بعد'}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleControlAction('enable')}
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" />
            تفعيل السحب الخارجي
          </button>
          <button
            type="button"
            onClick={() => void handleControlAction('disable')}
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#172C46] hover:bg-[#1f3b5c] text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
          >
            <Power className="w-3.5 h-3.5 text-[#C6A66B]" />
            إيقاف السحب الخارجي
          </button>
          <button
            type="button"
            onClick={() => void handleControlAction('emergency-on')}
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
          >
            <AlertOctagon className="w-3.5 h-3.5" />
            إيقاف طارئ فوري
          </button>
          {emergencyActive && (
            <button
              type="button"
              onClick={() => void handleControlAction('emergency-off')}
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-amber-500 text-amber-800 dark:text-amber-300 text-xs font-bold hover:bg-amber-50 dark:hover:bg-amber-950/30 disabled:opacity-50 cursor-pointer"
            >
              رفع الإيقاف الطارئ
            </button>
          )}
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] text-[#172C46] dark:text-slate-200 text-xs font-bold cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            تحديث
          </button>
        </div>
      </div>

      {/* Required fixed policy copy + disabled banner */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs">
        <div className="rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#172C46]/10 dark:border-white/10 p-3.5 whitespace-pre-line leading-relaxed text-[#172C46] dark:text-slate-200">
          {FIXED_EXTERNAL_COPY_AR}
        </div>
        <div
          className={`rounded-xl border p-3.5 flex items-start gap-2.5 ${
            effectiveEnabled
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-amber-50 border-amber-300 text-amber-950'
          }`}
        >
          {effectiveEnabled ? (
            <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          )}
          <div className="space-y-1">
            <div className="font-bold">{effectiveEnabled ? canonical?.messageAr : DISABLED_NOTICE_AR}</div>
            {!effectiveEnabled && canonical?.missing?.length ? (
              <div className="text-[11px] font-mono text-amber-900/80">
                المتطلبات الناقصة: {canonical.missing.join(' · ')}
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {msg && (
        <div
          className={`text-xs rounded-xl p-3 border font-medium ${
            msg.ok ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          {msg.text}
        </div>
      )}

      {/* Production Readiness Checklist (6 evidence-backed gates) */}
      <div
        className={`rounded-xl border p-4 text-xs space-y-3 ${
          allEvidenceCompleted ? 'bg-emerald-50 border-emerald-200' : 'bg-amber-50/70 dark:bg-amber-950/20 border-amber-300/70'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 font-bold">
          <span className="flex items-center gap-1.5 text-[#172C46] dark:text-white">
            {allEvidenceCompleted ? (
              <ShieldCheck className="w-4 h-4 text-emerald-600" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-amber-600" />
            )}
            حالة جاهزية الإنتاج للسحب الحقيقي:{' '}
            <strong className={allEvidenceCompleted ? 'text-emerald-700' : 'text-amber-800 dark:text-amber-300'}>
              {allEvidenceCompleted ? 'جاهز للإطلاق' : 'محمي — غير مفعّل للإنتاج بعد'}
            </strong>
          </span>
          <div className="flex items-center gap-2">
            <span
              className={`px-2 py-0.5 rounded-md font-mono text-[11px] border ${
                data?.readiness.signerStatus === 'SIGNER_READY'
                  ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                  : 'bg-rose-100 text-rose-800 border-rose-300'
              }`}
            >
              {data?.readiness.signerStatus || 'SIGNER_DISABLED'}
            </span>
            <button
              type="button"
              onClick={() => void runLiveReadiness()}
              disabled={probing}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#172C46] text-white text-[11px] font-bold hover:bg-[#1f3b5c] disabled:opacity-50 cursor-pointer"
            >
              {probing ? <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C6A66B]" /> : <ShieldCheck className="w-3.5 h-3.5 text-[#C6A66B]" />}
              تشغيل فحص الجاهزية الحي
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
          {evidenceChecks.map((c) => {
            const ui = READINESS_STATE_UI[c.state] || READINESS_STATE_UI.INCOMPLETE;
            return (
              <div
                key={c.key}
                className="rounded-xl bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 p-3 space-y-1"
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="font-bold text-[#172C46] dark:text-white leading-snug">{c.labelAr}</span>
                  <span className={`shrink-0 px-2 py-0.5 rounded-md border text-[10px] font-bold ${ui.cls}`}>
                    {ui.label}
                  </span>
                </div>
                <div className="text-[10px] font-mono text-slate-500 break-all" dir="ltr">
                  {c.evidence ? `evidence: ${c.evidence}` : 'بدون دليل مسجل بعد'}
                </div>
              </div>
            );
          })}
        </div>

        {/* Separate Nile vs Mainnet Readiness Cards */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
          <div className="rounded-xl bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 p-3 text-[11px] space-y-1">
            <div className="font-extrabold text-[#172C46] dark:text-white flex items-center justify-between">
              <span>جاهزية شبكة TRON Nile Testnet</span>
              {nileLive?.ready ? (
                <span className="text-emerald-700 flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5" /> جاهز للاختبار</span>
              ) : (
                <span className="text-amber-700 flex items-center gap-1"><Clock className="w-3.5 h-3.5" /> غير مكتمل</span>
              )}
            </div>
            <div className="font-mono text-slate-600 dark:text-slate-300" dir="ltr">
              RPC: {nileLive ? (nileLive.rpcConnected ? `OK (#${nileLive.latestBlockNumber})` : 'FAIL') : 'لم يُفحص'} · API Key: {nileLive ? (nileLive.apiKeyConfigured ? 'CONFIGURED' : 'MISSING') : '—'} · Contract: {nileLive?.contractGateStatus || '—'}
            </div>
          </div>

          <div className="rounded-xl bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 p-3 text-[11px] space-y-1">
            <div className="font-extrabold text-[#172C46] dark:text-white flex items-center justify-between">
              <span>جاهزية شبكة TRON Mainnet (إنتاج)</span>
              {mainnetLive?.ready ? (
                <span className="text-emerald-700 flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5" /> جاهز</span>
              ) : (
                <span className="text-rose-700 flex items-center gap-1"><XCircle className="w-3.5 h-3.5" /> محمي — غير جاهز</span>
              )}
            </div>
            <div className="font-mono text-slate-600 dark:text-slate-300" dir="ltr">
              RPC: {mainnetLive ? (mainnetLive.rpcConnected ? `OK (#${mainnetLive.latestBlockNumber})` : 'FAIL') : 'لم يُفحص'} · API Key: {mainnetLive ? (mainnetLive.apiKeyConfigured ? 'CONFIGURED' : 'MISSING') : '—'} · Contract: {mainnetLive?.contractGateStatus || '—'}
            </div>
          </div>
        </div>
      </div>

      {/* Limits Configuration Form */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <div className="space-y-1">
          <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300">الشبكة النشطة</span>
          <select
            value={network}
            onChange={(e) => setNetwork(e.target.value as 'nile' | 'mainnet')}
            className="w-full rounded-xl border border-slate-300 dark:border-white/15 px-3 py-2 text-xs font-semibold bg-[#F8F7F3] dark:bg-[#0B1523]"
          >
            <option value="nile">TRON Nile Testnet</option>
            <option value="mainnet">TRON Mainnet</option>
          </select>
        </div>
        <div className="space-y-1">
          <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300">الحد الأدنى (USDT)</span>
          <input value={minUsdt} onChange={(e) => setMinUsdt(e.target.value)} className="w-full rounded-xl border border-slate-300 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] px-3 py-2 font-mono" dir="ltr" />
        </div>
        <div className="space-y-1">
          <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300">الحد الأقصى للعملية (USDT)</span>
          <input value={maxUsdt} onChange={(e) => setMaxUsdt(e.target.value)} className="w-full rounded-xl border border-slate-300 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] px-3 py-2 font-mono" dir="ltr" />
        </div>
        <div className="space-y-1">
          <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300">الحد اليومي للمستخدم (USDT)</span>
          <input value={dailyUserUsdt} onChange={(e) => setDailyUserUsdt(e.target.value)} className="w-full rounded-xl border border-slate-300 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] px-3 py-2 font-mono" dir="ltr" />
        </div>
        <div className="space-y-1">
          <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300">الحد اليومي الإجمالي للخزينة</span>
          <input value={dailyTreasuryUsdt} onChange={(e) => setDailyTreasuryUsdt(e.target.value)} className="w-full rounded-xl border border-slate-300 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] px-3 py-2 font-mono" dir="ltr" />
        </div>
        <div className="space-y-1">
          <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300">رسوم الشبكة / الخدمة (USDT)</span>
          <div className="grid grid-cols-2 gap-1.5">
            <input value={netFeeUsdt} onChange={(e) => setNetFeeUsdt(e.target.value)} placeholder="شبكة" className="w-full rounded-xl border border-slate-300 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] px-2.5 py-2 font-mono" dir="ltr" />
            <input value={svcFeeUsdt} onChange={(e) => setSvcFeeUsdt(e.target.value)} placeholder="خدمة" className="w-full rounded-xl border border-slate-300 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] px-2.5 py-2 font-mono" dir="ltr" />
          </div>
        </div>
        <div className="space-y-1">
          <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300">نسبة احتياطي السيولة (%)</span>
          <input value={reservePct} onChange={(e) => setReservePct(e.target.value)} className="w-full rounded-xl border border-slate-300 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] px-3 py-2 font-mono" dir="ltr" />
        </div>
        <div className="flex items-end">
          <button
            type="button"
            onClick={() => void saveLimits()}
            disabled={saving}
            className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-[#172C46] hover:bg-[#1f3959] text-white text-xs font-bold cursor-pointer"
          >
            {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            حفظ الحدود والرسوم
          </button>
        </div>
      </div>

      {/* Blocked Addresses */}
      <div className="border-t border-slate-200 dark:border-white/10 pt-4 space-y-2">
        <div className="text-xs font-bold text-slate-800 dark:text-white flex items-center gap-1.5">
          <Ban className="w-3.5 h-3.5 text-rose-600" />
          قائمة العناوين المحظورة ({data?.config.blockedAddresses.length ?? 0})
        </div>
        <div className="flex gap-2">
          <input
            value={newBlocked}
            onChange={(e) => setNewBlocked(e.target.value)}
            placeholder="أدخل عنوان TRON (T...)"
            dir="ltr"
            className="flex-1 rounded-xl border border-slate-300 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] px-3 py-1.5 text-xs font-mono"
          />
          <button
            type="button"
            onClick={() => void addBlocked()}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-rose-600 text-white text-xs font-bold cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            حظر
          </button>
        </div>
        {data && data.config.blockedAddresses.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {data.config.blockedAddresses.map((addr) => (
              <span
                key={addr}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 font-mono text-[11px]"
                dir="ltr"
              >
                {maskTronAddress(addr)}
                <button type="button" onClick={() => void removeBlocked(addr)} className="cursor-pointer hover:text-rose-950">
                  <Trash2 className="w-3 h-3" />
                </button>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Withdrawals + Security Audit Log */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 border-t border-slate-200 dark:border-white/10 pt-4">
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-bold text-slate-800 dark:text-white">
              سجل السحوبات التلقائية ({data?.stats.total ?? 0})
            </span>
            <span className="text-slate-500">مكتمل: {data?.stats.totalCompletedFormatted ?? '0.00'} USDT</span>
          </div>
          {!data || data.withdrawals.length === 0 ? (
            <div className="text-xs text-slate-500 bg-[#F8F7F3] dark:bg-[#0B1523] rounded-xl p-4 text-center">
              لا توجد عمليات سحب تلقائي منفذة حتى الآن.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-white/10 text-slate-500">
                    <th className="py-2 px-2">المرجع</th>
                    <th className="py-2 px-2">المبلغ</th>
                    <th className="py-2 px-2">الحالة</th>
                  </tr>
                </thead>
                <tbody>
                  {data.withdrawals.slice(0, 12).map((w) => {
                    const st = STATUS_META[w.status];
                    return (
                      <tr key={w.id} className="border-b border-slate-100 dark:border-white/5">
                        <td className="py-2 px-2 font-mono text-[11px]">{w.referenceNumber}</td>
                        <td className="py-2 px-2 font-mono font-bold">{formatMicroToUsdt(w.amountMicro, true)} USDT</td>
                        <td className="py-2 px-2">
                          <span className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${st.cls}`}>{st.label}</span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="space-y-2">
          <div className="text-xs font-bold text-slate-800 dark:text-white">
            سجل التغييرات واختبارات الجاهزية ({auditLogs.length})
          </div>
          {auditLogs.length === 0 ? (
            <div className="text-xs text-slate-500 bg-[#F8F7F3] dark:bg-[#0B1523] rounded-xl p-4 text-center">
              لا توجد أحداث أمنية مسجلة بعد.
            </div>
          ) : (
            <div className="max-h-48 overflow-y-auto space-y-1.5 text-[11px]">
              {auditLogs.slice(0, 20).map((log) => (
                <div key={log.id} className="p-2 rounded-lg bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#172C46]/10 dark:border-white/10">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-bold text-[#C6A66B]">{log.action}</span>
                    <span className="font-mono text-[10px] text-slate-500">{new Date(log.createdAt).toLocaleString('ar-EG')}</span>
                  </div>
                  <div className="text-[#172C46]/80 dark:text-slate-300 mt-0.5">{log.detail}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
