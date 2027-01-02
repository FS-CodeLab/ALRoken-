import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  Loader2,
  Power,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Wallet,
  Zap,
} from 'lucide-react';
import { getAuthHeaders } from '../../lib/firebase';
import { formatMicroToUsdt, maskTronAddress } from '../../lib/usdtUtils';

type ToggleState = 'DISABLED' | 'BLOCKED_NOT_READY' | 'READY' | 'ENABLED' | 'EMERGENCY_STOP';

interface SettingsPayload {
  ok: boolean;
  network: 'nile' | 'mainnet';
  buttonState: ToggleState;
  isReady: boolean;
  messageAr: string;
  missing: string[];
  lastTxId: string | null;
  stats: {
    total: number;
    completed: number;
    confirming: number;
    failed: number;
    securityBlocked: number;
    totalCompletedFormatted: string;
  };
  external_withdrawals_enabled?: boolean;
  external_withdrawals_emergency_stop?: boolean;
  effectiveEnabled?: boolean;
  approvalPolicy?: string;
  approvalPolicyDescriptionAr?: string;
  health: {
    rpc_status: string;
    rpcConnected?: boolean;
    api_status: string;
    apiKeyConfigured?: boolean;
    apiRateLimited?: boolean;
    productionReadyWarningAr?: string | null;
    usdt_contract_status: string;
    contract_symbol: string | null;
    contract_decimals: number | null;
    latest_block_number: number | null;
    response_time_ms?: number;
    latency_ms: number;
    last_checked_at: string;
  } | null;
  reconciliation?: {
    status: 'BALANCED' | 'DISCREPANCY_DETECTED' | 'ONCHAIN_UNAVAILABLE';
    statusNoteAr: string;
    doubleEntryBalanced: boolean;
    ledgerBalanceFormatted: string;
    availableBalanceFormatted: string;
    reservedBalanceFormatted: string;
    onChainTreasuryUsdtFormatted: string | null;
    onChainTreasuryTrxFormatted: string | null;
    unbackedDeltaFormatted: string | null;
    confirmedDepositsFormatted: string;
    internalTransfersFormatted: string;
    corporateAllocationsFormatted: string;
    confirmedWithdrawalsFormatted: string;
    unverifiedInternalBalanceFormatted: string;
    unverifiedReferences: Array<{
      referenceNumber: string;
      userId: string;
      amountMicro: string;
      sourceType: string;
      createdAt: string;
    }>;
  } | null;
  treasury: {
    name: string;
    address: string;
    addressValid: boolean;
    signerStatus: string;
    ownershipStatus: string;
    hdWalletStatus: 'READY' | 'HD_WALLET_NOT_CONFIGURED';
    hdWalletReasonAr?: string;
    missingRequirements: string[];
  };
  signer: {
    status: 'SIGNER_READY' | 'SIGNER_DISABLED';
    SIGNER_DISABLED: boolean;
    reasonAr: string | null;
    missingVars: string[];
  };
}

interface TreasuryLiveResp {
  ok: boolean;
  liveBalance: {
    balances: { trxFormatted: string; usdtFormatted: string; activated: boolean };
    resources: { energyAvailable: number; bandwidthAvailable: number };
  } | null;
}

interface WithdrawalsResp {
  ok: boolean;
  withdrawals: Array<{
    id: string;
    referenceNumber: string;
    destinationAddress: string;
    amountMicro: string;
    status: string;
    txHash?: string;
    failureReasonAr?: string;
    createdAt: string;
  }>;
}

const BUTTON_BADGE: Record<ToggleState, { label: string; cls: string }> = {
  DISABLED: { label: 'DISABLED — متوقف', cls: 'bg-slate-200 text-slate-800 border-slate-300' },
  BLOCKED_NOT_READY: { label: 'BLOCKED_NOT_READY — غير جاهز تقنياً', cls: 'bg-amber-100 text-amber-900 border-amber-300' },
  READY: { label: 'READY — جاهز للتفعيل', cls: 'bg-sky-100 text-sky-900 border-sky-300' },
  ENABLED: { label: 'ENABLED — مفعّل تلقائياً', cls: 'bg-emerald-100 text-emerald-900 border-emerald-300' },
  EMERGENCY_STOP: { label: 'EMERGENCY_STOP — إيقاف طارئ', cls: 'bg-rose-100 text-rose-900 border-rose-400' },
};

export const TronTreasuryExternalWithdrawalsPage: React.FC = () => {
  const [network, setNetwork] = useState<'nile' | 'mainnet'>('nile');
  const [data, setData] = useState<SettingsPayload | null>(null);
  const [liveBal, setLiveBal] = useState<TreasuryLiveResp['liveBalance']>(null);
  const [rows, setRows] = useState<WithdrawalsResp['withdrawals']>([]);
  const [loading, setLoading] = useState(true);
  const [acting, setActing] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [traceRef, setTraceRef] = useState('CUS-261231-A35607AD');
  const [traceLoading, setTraceLoading] = useState(false);
  const [traceResult, setTraceResult] = useState<{
    found: boolean;
    referenceNumber: string;
    classification?: { sourceType: string; onChainBacked: boolean; blockchainTxid: string | null; summaryAr: string } | null;
    upstreamTreasuryDeposits?: Array<{ id: string; sourceType: string; amountFormatted: string; verifiedOnChain: boolean; referenceNumber: string; status: string }>;
  } | null>(null);

  const handleTraceRef = async (refOverride?: string) => {
    const clean = (refOverride ?? traceRef).trim();
    if (!clean) return;
    setTraceLoading(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/admin/tron/accounting/trace/${encodeURIComponent(clean)}`, { headers });
      if (res.ok) {
        const json = (await res.json()) as { trace: typeof traceResult };
        setTraceResult(json.trace);
      }
    } finally {
      setTraceLoading(false);
    }
  };

  const loadAll = useCallback(async (net: 'nile' | 'mainnet') => {
    setLoading(true);
    try {
      const headers = await getAuthHeaders();
      const [sRes, tRes, wRes] = await Promise.all([
        fetch(`/api/admin/tron/withdrawals/settings?network=${net}`, { headers }),
        fetch(`/api/tron/treasury?network=${net}`, { headers }),
        fetch('/api/admin/tron/withdrawals', { headers }),
      ]);
      if (sRes.ok) setData((await sRes.json()) as SettingsPayload);
      if (tRes.ok) {
        const tj = (await tRes.json()) as TreasuryLiveResp;
        setLiveBal(tj.liveBalance);
      }
      if (wRes.ok) {
        const wj = (await wRes.json()) as WithdrawalsResp;
        setRows(wj.withdrawals || []);
      }
    } catch {
      setNotice({ ok: false, text: 'تعذر تحميل بيانات RUKN Treasury المباشرة' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll(network);
  }, [loadAll, network]);

  const handleToggleEnable = async () => {
    if (!data) return;
    setActing(true);
    setNotice(null);
    try {
      const headers = await getAuthHeaders();
      const endpoint =
        data.buttonState === 'ENABLED'
          ? '/api/admin/tron/withdrawals/disable'
          : '/api/admin/tron/withdrawals/enable';
      const res = await fetch(endpoint, { method: 'POST', headers });
      const json = (await res.json()) as { ok?: boolean; messageAr?: string; error?: string };
      setNotice({ ok: Boolean(json.ok), text: json.messageAr || json.error || 'تم تحديث الحالة.' });
      await loadAll(network);
    } finally {
      setActing(false);
    }
  };

  const handleEmergencyStop = async () => {
    if (!data) return;
    const enableStop = data.buttonState !== 'EMERGENCY_STOP';
    setActing(true);
    setNotice(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/admin/tron/withdrawals/emergency-stop', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: enableStop }),
      });
      const json = (await res.json()) as { ok?: boolean; messageAr?: string; error?: string };
      setNotice({ ok: Boolean(json.ok), text: json.messageAr || json.error || 'تم تنفيذ الإجراء.' });
      await loadAll(network);
    } finally {
      setActing(false);
    }
  };

  const stBadge = data ? BUTTON_BADGE[data.buttonState] : BUTTON_BADGE.BLOCKED_NOT_READY;

  return (
    <div dir="rtl" className="space-y-5">
      {/* Header Banner */}
      <div className="rounded-2xl bg-gradient-to-l from-[#0F1E33] via-[#172C46] to-[#1D395B] text-white border border-[#C6A66B]/40 p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1">
            <div className="text-[11px] font-bold tracking-widest text-[#C6A66B]">
              RUKN TREASURY · TRON TRC20
            </div>
            <h2 className="text-xl font-black tracking-tight">
              TRON TREASURY &amp; EXTERNAL WITHDRAWALS
            </h2>
            <p className="text-xs text-slate-300 font-mono" dir="ltr">
              {data?.treasury.address || 'TCtv91EAqUUL2X7ktJmL6DygUaXudz7GYV'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setNetwork('nile')}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer ${
                network === 'nile' ? 'bg-[#C6A66B] text-[#0F1E33]' : 'bg-white/10 text-white hover:bg-white/20'
              }`}
            >
              Nile Testnet
            </button>
            <button
              type="button"
              onClick={() => setNetwork('mainnet')}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer ${
                network === 'mainnet' ? 'bg-[#C6A66B] text-[#0F1E33]' : 'bg-white/10 text-white hover:bg-white/20'
              }`}
            >
              TRON Mainnet
            </button>
            <button
              type="button"
              onClick={() => void loadAll(network)}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              تحديث الفحص
            </button>
          </div>
        </div>

        {/* Main Section Title & Fixed Copy */}
        <div className="rounded-xl bg-white/10 border border-white/15 p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1.5 max-w-2xl">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-bold text-[#E8D5B0]">سحب USDT خارجي (TRON TRC20)</h3>
              <span className={`px-2.5 py-0.5 rounded-lg border text-[11px] font-bold ${stBadge.cls}`}>
                {stBadge.label}
              </span>
            </div>
            <p className="text-xs text-slate-200 leading-relaxed">
              السحب الفوري والتلقائي إلى أي محفظة TRON TRC20 متوافقة بعد اجتياز الفحوص الأمنية والسيولة والحدود. يتم التوقيع والبث عبر خدمة التوقيع الآمنة على الخادم فقط دون انتظار موافقة يدوية للعمليات الاعتيادية.
            </p>
            {data && (
              <div className="text-xs font-bold text-amber-200 pt-1">
                {data.messageAr}
              </div>
            )}
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => void handleToggleEnable()}
              disabled={acting || !data}
              className={`inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl text-sm font-black cursor-pointer transition ${
                data?.buttonState === 'ENABLED'
                  ? 'bg-slate-200 text-[#0F1E33] hover:bg-white'
                  : 'bg-[#C6A66B] text-[#0F1E33] hover:bg-[#d4b67c]'
              }`}
            >
              {acting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Power className="w-4 h-4" />}
              {data?.buttonState === 'ENABLED' ? 'إيقاف السحب الخارجي' : 'تفعيل السحب الخارجي'}
            </button>
            <button
              type="button"
              onClick={() => void handleEmergencyStop()}
              disabled={acting || !data}
              className="inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-black cursor-pointer"
            >
              <AlertOctagon className="w-4 h-4" />
              {data?.buttonState === 'EMERGENCY_STOP' ? 'رفع الإيقاف الطارئ' : 'إيقاف طارئ فوري'}
            </button>
          </div>
        </div>

        {notice && (
          <div
            className={`text-xs rounded-xl p-3 border font-bold ${
              notice.ok ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-100' : 'bg-rose-500/20 border-rose-400/40 text-rose-100'
            }`}
          >
            {notice.text}
          </div>
        )}
      </div>

      {/* HD Wallet Warning if invalid/not configured */}
      {data?.treasury.hdWalletStatus === 'HD_WALLET_NOT_CONFIGURED' && (
        <div className="rounded-2xl bg-amber-50 border border-amber-300 p-4 text-xs text-amber-900 flex items-start gap-2.5">
          <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <div className="font-bold">حالة محفظة الاشتقاق: HD_WALLET_NOT_CONFIGURED</div>
            <div className="mt-0.5">
              {data.treasury.hdWalletReasonAr || 'لم يتم توفير مفتاح TRON_HD_XPUB صحيح بصيغة BIP-32 (78 بايت). عنوان الخزينة الحالي محفوظ كما هو دون تعديل.'}
            </div>
          </div>
        </div>
      )}

      {/* Live Monitoring Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <div className="rounded-2xl bg-white border border-slate-200 p-4 space-y-1">
          <div className="text-slate-500 flex items-center gap-1"><Wallet className="w-3.5 h-3.5 text-[#C6A66B]" />رصيد TRX الحي</div>
          <div className="text-lg font-mono font-black text-[#172C46]">{liveBal ? liveBal.balances.trxFormatted : '—'}</div>
          <div className="text-[11px] text-slate-500">{liveBal ? (liveBal.balances.activated ? 'حساب مفعّل' : 'غير مفعّل') : ''}</div>
        </div>
        <div className="rounded-2xl bg-white border border-slate-200 p-4 space-y-1">
          <div className="text-slate-500 flex items-center gap-1"><Zap className="w-3.5 h-3.5 text-[#C6A66B]" />رصيد USDT الحي</div>
          <div className="text-lg font-mono font-black text-[#172C46]">{liveBal ? liveBal.balances.usdtFormatted : '—'}</div>
          <div className="text-[11px] text-slate-500">{data?.health?.usdt_contract_status || '—'}</div>
        </div>
        <div className="rounded-2xl bg-white border border-slate-200 p-4 space-y-1">
          <div className="text-slate-500 flex items-center gap-1"><Activity className="w-3.5 h-3.5 text-[#C6A66B]" />حالة RPC وAPI Key</div>
          <div className="font-mono font-bold text-[#172C46]">{data?.health?.rpc_status || '—'}</div>
          <div className="text-[11px] text-slate-600">{data?.health?.api_status || '—'}</div>
        </div>
        <div className="rounded-2xl bg-white border border-slate-200 p-4 space-y-1">
          <div className="text-slate-500 flex items-center gap-1"><KeyRound className="w-3.5 h-3.5 text-[#C6A66B]" />خدمة التوقيع والملكية</div>
          <div className={`font-mono font-bold ${data?.signer.status === 'SIGNER_READY' ? 'text-emerald-700' : 'text-rose-700'}`}>
            {data?.signer.status || 'SIGNER_DISABLED'}
          </div>
          <div className="text-[11px] text-slate-600">{data?.treasury.ownershipStatus || '—'}</div>
        </div>
      </div>

      {/* Unified Approval Policy & TronGrid 6-Point Diagnostics */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs">
        <div className="rounded-2xl bg-white border border-slate-200 p-4 space-y-2">
          <div className="font-bold text-[#172C46]">سياسة الاعتماد الموحدة (بدون تعارض)</div>
          <div className="font-mono text-[11px] text-sky-800">{data?.approvalPolicy || 'AUTO_WITH_RISK_CONTROLS'}</div>
          <div className="text-[11px] text-slate-600 leading-relaxed">
            {data?.approvalPolicyDescriptionAr ||
              'تنفيذ تلقائي فوري للسحوبات الروتينية بعد اجتياز فحوص الأمان والسيولة والحدود، وإيقاف آلي لأي مخالفة حدود أو مخاطر.'}
          </div>
          <div className="pt-1 border-t border-slate-100 text-[11px] text-slate-600">
            <strong>الرسوم:</strong> رسوم خدمة المنصة بالـ <strong>USDT</strong> منفصلة تماماً عن رسوم شبكة TRON الفعلية بعملة <strong>TRX</strong> / Energy.
          </div>
        </div>
        <div className="rounded-2xl bg-white border border-slate-200 p-4 space-y-2">
          <div className="font-bold text-[#172C46]">فحص TronGrid API (6 مؤشرات إلزامية)</div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-[11px]">
            <div className="rounded-lg bg-slate-50 px-2.5 py-1.5 border border-slate-100">
              <div className="text-slate-500">RPC Connected</div>
              <div className={`font-bold ${data?.health?.rpcConnected ? 'text-emerald-700' : 'text-rose-700'}`}>
                {data?.health ? (data.health.rpcConnected ? 'YES' : 'NO') : '—'}
              </div>
            </div>
            <div className="rounded-lg bg-slate-50 px-2.5 py-1.5 border border-slate-100">
              <div className="text-slate-500">API Key Configured</div>
              <div className={`font-bold ${data?.health?.apiKeyConfigured ? 'text-emerald-700' : 'text-amber-700'}`}>
                {data?.health ? (data.health.apiKeyConfigured ? 'YES' : 'MISSING') : '—'}
              </div>
            </div>
            <div className="rounded-lg bg-slate-50 px-2.5 py-1.5 border border-slate-100">
              <div className="text-slate-500">Rate Limited</div>
              <div className={`font-bold ${data?.health?.apiRateLimited ? 'text-rose-700' : 'text-emerald-700'}`}>
                {data?.health ? (data.health.apiRateLimited ? 'YES (429)' : 'NO') : '—'}
              </div>
            </div>
            <div className="rounded-lg bg-slate-50 px-2.5 py-1.5 border border-slate-100">
              <div className="text-slate-500">Latest Block</div>
              <div className="font-mono font-bold text-[#172C46]">{data?.health?.latest_block_number ?? '—'}</div>
            </div>
            <div className="rounded-lg bg-slate-50 px-2.5 py-1.5 border border-slate-100">
              <div className="text-slate-500">Response Time</div>
              <div className="font-mono font-bold text-[#172C46]">{data?.health ? `${data.health.response_time_ms ?? data.health.latency_ms}ms` : '—'}</div>
            </div>
            <div className="rounded-lg bg-slate-50 px-2.5 py-1.5 border border-slate-100">
              <div className="text-slate-500">Contract Gate</div>
              <div className="font-mono font-bold text-[#172C46] text-[10px]">{data?.health?.usdt_contract_status ?? '—'}</div>
            </div>
          </div>
          {data?.health?.productionReadyWarningAr && (
            <div className="text-[11px] font-bold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
              {data.health.productionReadyWarningAr}
            </div>
          )}
        </div>
      </div>

      {/* Accounting Reconciliation Breakdown (Ledger vs On-Chain) */}
      {data?.reconciliation && (
        <div className="rounded-2xl bg-white border border-slate-200 p-5 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-sm font-bold text-[#172C46]">المطابقة المحاسبية الحية (الدفتر الداخلي مقابل السلسلة)</h4>
            <span
              className={`px-2.5 py-0.5 rounded-lg border font-mono text-[11px] font-bold ${
                data.reconciliation.status === 'BALANCED'
                  ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
                  : data.reconciliation.status === 'DISCREPANCY_DETECTED'
                    ? 'bg-rose-100 text-rose-900 border-rose-300'
                    : 'bg-amber-100 text-amber-900 border-amber-300'
              }`}
            >
              {data.reconciliation.status}
            </span>
          </div>
          <div
            className={`rounded-xl p-3 border font-bold ${
              data.reconciliation.status === 'BALANCED'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-rose-50 border-rose-200 text-rose-900'
            }`}
          >
            {data.reconciliation.statusNoteAr}
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
              <div className="text-[11px] text-slate-500">الرصيد الدفتري الإجمالي</div>
              <div className="font-mono font-black text-[#172C46]">{data.reconciliation.ledgerBalanceFormatted} USDT</div>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
              <div className="text-[11px] text-slate-500">المتاح / المحجوز</div>
              <div className="font-mono font-bold text-[#172C46]">
                {data.reconciliation.availableBalanceFormatted} / {data.reconciliation.reservedBalanceFormatted}
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
              <div className="text-[11px] text-slate-500">رصيد الخزينة على السلسلة</div>
              <div className="font-mono font-black text-[#172C46]">
                {data.reconciliation.onChainTreasuryUsdtFormatted ?? '—'} USDT
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
              <div className="text-[11px] text-slate-500">فارق التغطية (On-Chain - Ledger)</div>
              <div className="font-mono font-black text-rose-700">
                {data.reconciliation.unbackedDeltaFormatted ?? '—'} USDT
              </div>
            </div>
            <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 p-3">
              <div className="text-[11px] text-emerald-800">إيداعات مؤكدة على السلسلة</div>
              <div className="font-mono font-bold text-emerald-900">{data.reconciliation.confirmedDepositsFormatted} USDT</div>
            </div>
            <div className="rounded-xl bg-amber-50/70 border border-amber-200 p-3">
              <div className="text-[11px] text-amber-800">تخصيصات داخلية (مؤسسية)</div>
              <div className="font-mono font-bold text-amber-900">{data.reconciliation.corporateAllocationsFormatted} USDT</div>
            </div>
            <div className="rounded-xl bg-sky-50/70 border border-sky-200 p-3">
              <div className="text-[11px] text-sky-800">تحويلات داخلية بين مستخدمين</div>
              <div className="font-mono font-bold text-sky-900">{data.reconciliation.internalTransfersFormatted} USDT</div>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
              <div className="text-[11px] text-slate-500">سحوبات مؤكدة على السلسلة</div>
              <div className="font-mono font-bold text-[#172C46]">{data.reconciliation.confirmedWithdrawalsFormatted} USDT</div>
            </div>
          </div>

          {/* Interactive Reference Provenance Tracer */}
          <div className="pt-3 border-t border-slate-200 space-y-2">
            <div className="font-bold text-[#172C46]">تتبع مصدر قيد محاسبي (Provenance Tracer)</div>
            <div className="flex flex-wrap gap-2">
              <input
                value={traceRef}
                onChange={(e) => setTraceRef(e.target.value)}
                dir="ltr"
                placeholder="CUS-261231-A35607AD"
                className="flex-1 min-w-[200px] px-3 py-2 rounded-xl border border-slate-300 font-mono text-xs"
              />
              <button
                type="button"
                onClick={() => void handleTraceRef()}
                disabled={traceLoading}
                className="px-4 py-2 rounded-xl bg-[#172C46] text-white font-bold cursor-pointer"
              >
                {traceLoading ? 'جاري التتبع...' : 'تتبع المرجع'}
              </button>
            </div>
            {traceResult && (
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-1.5 text-[11px]">
                {!traceResult.found ? (
                  <div className="text-slate-600">لم يتم العثور على المرجع {traceResult.referenceNumber}.</div>
                ) : (
                  <>
                    <div className="font-bold text-[#172C46]">
                      التصنيف: <span className="font-mono">{traceResult.classification?.sourceType}</span> · مدعوم على السلسلة:{' '}
                      <span className={traceResult.classification?.onChainBacked ? 'text-emerald-700' : 'text-rose-700'}>
                        {traceResult.classification?.onChainBacked ? 'نعم' : 'لا'}
                      </span>
                    </div>
                    <div className="text-slate-700">{traceResult.classification?.summaryAr}</div>
                    <div className="font-mono text-slate-600" dir="ltr">
                      blockchain_txid: {traceResult.classification?.blockchainTxid || 'NULL (Internal Ledger Only)'}
                    </div>
                    {traceResult.upstreamTreasuryDeposits && traceResult.upstreamTreasuryDeposits.length > 0 && (
                      <div className="pt-1 text-slate-600">
                        مصادر تمويل خزينة الشركة (USDT):{' '}
                        {traceResult.upstreamTreasuryDeposits.map((d) => (
                          <span key={d.id} className="inline-block ml-2 font-mono">
                            [{d.sourceType} · {d.amountFormatted} USDT · ref={d.referenceNumber} · onChain={String(d.verifiedOnChain)}]
                          </span>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Stats Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 flex items-center justify-between">
          <span className="font-bold text-emerald-900">عمليات ناجحة</span>
          <span className="text-base font-mono font-black text-emerald-700">{data?.stats.completed ?? 0}</span>
        </div>
        <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 flex items-center justify-between">
          <span className="font-bold text-amber-900">عمليات معلقة</span>
          <span className="text-base font-mono font-black text-amber-700">{data?.stats.confirming ?? 0}</span>
        </div>
        <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 flex items-center justify-between">
          <span className="font-bold text-rose-900">عمليات فاشلة / محجوبة</span>
          <span className="text-base font-mono font-black text-rose-700">
            {(data?.stats.failed ?? 0) + (data?.stats.securityBlocked ?? 0)}
          </span>
        </div>
        <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 flex items-center justify-between">
          <span className="font-bold text-slate-700">Energy / BW</span>
          <span className="font-mono font-bold text-slate-900">
            {liveBal ? `${liveBal.resources.energyAvailable}/${liveBal.resources.bandwidthAvailable}` : '—'}
          </span>
        </div>
      </div>

      {/* Withdrawals History */}
      <div className="rounded-2xl bg-white border border-slate-200 p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-sm font-bold text-[#172C46] flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#C6A66B]" />
            سجل عمليات السحب الخارجي ({rows.length})
          </h4>
          {data?.health?.last_checked_at && (
            <span className="text-[11px] text-slate-500">
              آخر فحص: {new Date(data.health.last_checked_at).toLocaleString('ar-EG')}
            </span>
          )}
        </div>
        {data?.lastTxId && (
          <div className="text-[11px] font-mono text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5" dir="ltr">
            Last TXID: {data.lastTxId}
          </div>
        )}
        {rows.length === 0 ? (
          <div className="text-xs text-slate-500 text-center py-6 bg-slate-50 rounded-xl">
            لا توجد عمليات سحب خارجي حتى الآن.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 px-2">المرجع</th>
                  <th className="py-2 px-2">العنوان</th>
                  <th className="py-2 px-2">المبلغ</th>
                  <th className="py-2 px-2">الحالة</th>
                  <th className="py-2 px-2">TXID / ملاحظة</th>
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, 25).map((r) => (
                  <tr key={r.id} className="border-b border-slate-100">
                    <td className="py-2 px-2 font-mono text-[11px]">{r.referenceNumber}</td>
                    <td className="py-2 px-2 font-mono text-[11px]" dir="ltr">{maskTronAddress(r.destinationAddress)}</td>
                    <td className="py-2 px-2 font-mono font-bold">{formatMicroToUsdt(r.amountMicro, true)} USDT</td>
                    <td className="py-2 px-2 font-mono text-[11px] font-bold">{r.status}</td>
                    <td className="py-2 px-2 text-[11px] text-slate-600 max-w-[240px] truncate" dir="ltr">
                      {r.txHash || r.failureReasonAr || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Missing items indicator */}
      {data && data.missing.length > 0 && (
        <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 text-xs space-y-1">
          <div className="font-bold text-slate-800 flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
            العناصر المتبقية قبل التفعيل الكامل:
          </div>
          <div className="flex flex-wrap gap-1.5 pt-1">
            {data.missing.map((m) => (
              <span key={m} className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 border border-amber-300 font-mono text-[10px]">
                {m}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
