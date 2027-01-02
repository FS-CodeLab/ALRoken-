import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  RefreshCw,
  ShieldAlert,
  Wallet,
  Zap,
} from 'lucide-react';
import { getAuthHeaders } from '../../lib/firebase';

interface TronHealthResp {
  ok: boolean;
  network?: 'nile' | 'mainnet';
  rpc_status?: string;
  api_status?: string;
  usdt_contract_status?: string;
  contract_symbol?: string | null;
  contract_decimals?: number | null;
  contract_is_trc20_verified?: boolean;
  last_checked_at?: string;
  missing_configuration?: string[];
  health: {
    status: 'CONNECTED' | 'DISCONNECTED';
    network: 'nile' | 'mainnet';
    rpcUrl: string;
    explorerUrl: string;
    latestBlockNumber: number | null;
    latencyMs: number;
    apiKeyConfigured: boolean;
    usdtContractConfigured: boolean;
    error?: string;
  };
  treasuryConfig: {
    network: 'nile' | 'mainnet';
    treasuryWalletAddress: string;
    treasuryAddressValid: boolean;
    usdtContractAddress: string;
    usdtContractConfigured: boolean;
    signerStatus: 'SIGNER_READY' | 'SIGNER_DISABLED';
    mainnetReady: boolean;
    ownershipVerificationStatus: string;
    missingRequirements: string[];
  };
}

interface BalancesResp {
  balances: {
    trxFormatted: string;
    usdtFormatted: string;
    activated: boolean;
    usdtContractConfigured: boolean;
  };
}

interface AccountResp {
  resources: {
    bandwidthAvailable: number;
    energyAvailable: number;
  };
}

interface FeeResp {
  estimate: {
    estimatedEnergy: number;
    estimatedBandwidth: number;
    estimatedBurnTrxFormatted: string;
    noteAr: string;
  };
}

export function TronTreasuryLiveCard() {
  const [network, setNetwork] = useState<'nile' | 'mainnet'>('nile');
  const [loading, setLoading] = useState(true);
  const [health, setHealth] = useState<TronHealthResp | null>(null);
  const [balances, setBalances] = useState<BalancesResp['balances'] | null>(null);
  const [resources, setResources] = useState<AccountResp['resources'] | null>(null);
  const [feeEst, setFeeEst] = useState<FeeResp['estimate'] | null>(null);
  const [challengeMsg, setChallengeMsg] = useState<string | null>(null);
  const [challengeNonce, setChallengeNonce] = useState<string | null>(null);
  const [ownershipSigInput, setOwnershipSigInput] = useState('');
  const [ownershipVerifyResult, setOwnershipVerifyResult] = useState<{ ok: boolean; msg: string } | null>(null);
  const [nileVerifyReport, setNileVerifyReport] = useState<{
    nileConnectivity: { status: string; latestBlockNumber: number | null; latencyMs: number; rpcUrl: string };
    nileUsdtContract: { status: string; contractAddress: string; noteAr: string; onChainSymbol: string | null; onChainDecimals: number | null };
    officialMainnetUsdtContract: { status: string; contractAddress: string; noteAr: string; onChainSymbol: string | null; onChainDecimals: number | null };
    nileTreasuryBalance?: { trxFormatted: string; usdtFormatted: string; activated: boolean; energyAvailable: number; bandwidthAvailable: number };
  } | null>(null);
  const [verifyingNile, setVerifyingNile] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const loadLive = useCallback(async (net: 'nile' | 'mainnet') => {
    setLoading(true);
    setErrMsg(null);
    try {
      const headers = await getAuthHeaders();
      const [hRes, bRes, aRes, fRes] = await Promise.all([
        fetch(`/api/tron/health?network=${net}`, { headers }),
        fetch(`/api/tron/balances?network=${net}`, { headers }),
        fetch(`/api/tron/account?network=${net}`, { headers }),
        fetch(`/api/tron/estimate-fees?network=${net}`, { headers }),
      ]);
      if (hRes.ok) setHealth((await hRes.json()) as TronHealthResp);
      if (bRes.ok) {
        const bj = (await bRes.json()) as { ok?: boolean; balances?: BalancesResp['balances'] };
        if (bj.ok && bj.balances) setBalances(bj.balances);
      }
      if (aRes.ok) {
        const aj = (await aRes.json()) as { ok?: boolean; resources?: AccountResp['resources'] };
        if (aj.ok && aj.resources) setResources(aj.resources);
      }
      if (fRes.ok) {
        const fj = (await fRes.json()) as { ok?: boolean; estimate?: FeeResp['estimate'] };
        if (fj.ok && fj.estimate) setFeeEst(fj.estimate);
      }
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'تعذر قراءة حالة شبكة TRON');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadLive(network);
  }, [loadLive, network]);

  const requestOwnershipChallenge = async () => {
    try {
      setOwnershipVerifyResult(null);
      const headers = await getAuthHeaders();
      const res = await fetch('/api/tron/ownership-challenge', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ network }),
      });
      const data = (await res.json()) as { ok?: boolean; challenge?: { message: string; nonce: string } };
      if (data.ok && data.challenge?.message) {
        setChallengeMsg(data.challenge.message);
        setChallengeNonce(data.challenge.nonce);
      }
    } catch {
      setErrMsg('تعذر توليد رسالة التحقق');
    }
  };

  const verifyOwnershipChallenge = async () => {
    if (!challengeNonce || !ownershipSigInput.trim()) return;
    setOwnershipVerifyResult(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/tron/ownership-verify', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nonce: challengeNonce,
          signatureHex: ownershipSigInput.trim(),
        }),
      });
      const data = (await res.json()) as { ok?: boolean; verified?: boolean; noteAr?: string; reason?: string; error?: string };
      if (data.ok && data.verified) {
        setOwnershipVerifyResult({ ok: true, msg: data.noteAr || 'تم التحقق من ملكية العنوان بنجاح.' });
      } else {
        setOwnershipVerifyResult({ ok: false, msg: data.reason || data.error || 'فشل التحقق من التوقيع.' });
      }
    } catch {
      setOwnershipVerifyResult({ ok: false, msg: 'تعذر الاتصال بخدمة التحقق من التوقيع.' });
    }
  };

  const runNileContractVerify = async () => {
    setVerifyingNile(true);
    setErrMsg(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/tron/nile/verify?nileContract=TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf', { headers });
      const data = (await res.json()) as {
        ok?: boolean;
        report?: NonNullable<typeof nileVerifyReport>;
        error?: string;
      };
      if (data.report) {
        setNileVerifyReport(data.report);
      } else {
        setErrMsg(data.error || 'تعذر تنفيذ فحص شبكة Nile وعقد USDT');
      }
    } catch {
      setErrMsg('تعذر الاتصال بخدمة فحص Nile وعقد USDT');
    } finally {
      setVerifyingNile(false);
    }
  };

  return (
    <div dir="rtl" className="rounded-2xl bg-[#172C46] text-white border border-[#C6A66B]/40 p-5 space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div>
          <div className="text-[11px] font-semibold text-[#C6A66B] tracking-wide">
            TRON TREASURY LIVE DIAGNOSTICS · READ-ONLY ON-CHAIN CHECK
          </div>
          <h3 className="text-base font-bold flex items-center gap-2 mt-0.5">
            <Wallet className="w-4 h-4 text-[#C6A66B]" />
            خزينة الشركة على TRON: <span className="font-mono text-[#E8D5B0] text-sm">{health?.treasuryConfig.treasuryWalletAddress || 'TCtv91EAqUUL2X7ktJmL6DygUaXudz7GYV'}</span>
          </h3>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {(['nile', 'mainnet'] as const).map((net) => (
            <button
              key={net}
              type="button"
              onClick={() => setNetwork(net)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                network === net ? 'bg-[#C6A66B] text-[#0F1E33]' : 'bg-white/10 text-slate-200 hover:bg-white/20'
              }`}
            >
              {net === 'nile' ? 'TESTNET (Nile)' : 'MAINNET'}
            </button>
          ))}
          <button
            type="button"
            onClick={() => void runNileContractVerify()}
            disabled={verifyingNile}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600/80 hover:bg-emerald-600 text-xs font-bold cursor-pointer"
          >
            <CheckCircle2 className={`w-3.5 h-3.5 ${verifyingNile ? 'animate-pulse' : ''}`} />
            {verifyingNile ? 'جاري التحقق...' : 'فحص Nile وعقد USDT'}
          </button>
          <button
            type="button"
            onClick={() => void loadLive(network)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-bold cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            فحص حي
          </button>
        </div>
      </div>

      {/* Status Badges */}
      {health && (
        <div className="flex flex-wrap gap-2 text-[11px] font-bold">
          <span className={`px-2.5 py-1 rounded-lg border ${health.health.status === 'CONNECTED' ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/40' : 'bg-rose-500/20 text-rose-200 border-rose-400/40'}`}>
            {health.health.status} {health.health.latestBlockNumber ? `(#${health.health.latestBlockNumber} · ${health.health.latencyMs}ms)` : ''}
          </span>
          <span className={`px-2.5 py-1 rounded-lg border ${health.health.network === 'nile' ? 'bg-amber-500/20 text-amber-200 border-amber-400/40' : 'bg-indigo-500/20 text-indigo-200 border-indigo-400/40'}`}>
            {health.health.network === 'nile' ? 'TESTNET' : 'MAINNET'}
          </span>
          <span className={`px-2.5 py-1 rounded-lg border ${health.treasuryConfig.signerStatus === 'SIGNER_READY' ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/40' : 'bg-rose-500/20 text-rose-200 border-rose-400/40'}`}>
            {health.treasuryConfig.signerStatus}
          </span>
          {!health.treasuryConfig.mainnetReady && network === 'mainnet' && (
            <span className="px-2.5 py-1 rounded-lg border bg-amber-500/20 text-amber-200 border-amber-400/40">
              RECONCILIATION_REQUIRED
            </span>
          )}
        </div>
      )}

      {errMsg && (
        <div className="text-xs text-rose-200 bg-rose-500/20 border border-rose-400/30 rounded-xl p-2.5">{errMsg}</div>
      )}

      {/* Live Metrics Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <div className="rounded-xl bg-white/10 p-3 border border-white/10">
          <div className="text-slate-300">رصيد TRX الحي</div>
          <div className="text-lg font-mono font-bold text-white mt-0.5">{balances ? balances.trxFormatted : '—'}</div>
          <div className="text-[10px] text-slate-400">{balances ? (balances.activated ? 'حساب مفعّل' : 'غير مفعّل على الشبكة') : ''}</div>
        </div>
        <div className="rounded-xl bg-white/10 p-3 border border-white/10">
          <div className="text-slate-300">رصيد USDT الحي</div>
          <div className="text-lg font-mono font-bold text-[#E8D5B0] mt-0.5">{balances ? balances.usdtFormatted : '—'}</div>
          <div className="text-[10px] text-slate-400">{balances?.usdtContractConfigured ? 'عقد TRC20 مضبوط' : 'بانتظار عقد الشبكة'}</div>
        </div>
        <div className="rounded-xl bg-white/10 p-3 border border-white/10">
          <div className="text-slate-300 flex items-center gap-1"><Zap className="w-3 h-3 text-[#C6A66B]" />Energy / Bandwidth</div>
          <div className="text-sm font-mono font-bold text-white mt-1">
            {resources ? `${resources.energyAvailable.toLocaleString()} / ${resources.bandwidthAvailable.toLocaleString()}` : '—'}
          </div>
        </div>
        <div className="rounded-xl bg-white/10 p-3 border border-white/10">
          <div className="text-slate-300 flex items-center gap-1"><Activity className="w-3 h-3 text-[#C6A66B]" />تقدير رسم TRC20</div>
          <div className="text-sm font-mono font-bold text-amber-200 mt-1">
            ~{feeEst ? `${feeEst.estimatedBurnTrxFormatted} TRX` : '—'}
          </div>
          <div className="text-[10px] text-slate-400">تقديري قبل البث</div>
        </div>
      </div>

      {/* Missing requirements + ownership check */}
      {health && health.treasuryConfig.missingRequirements.length > 0 && (
        <div className="rounded-xl bg-amber-500/15 border border-amber-400/30 p-3 text-xs space-y-1.5">
          <div className="font-bold text-amber-200 flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5" />
            متطلبات متبقية قبل تفعيل الإرسال الحقيقي:
          </div>
          <ul className="list-disc pr-5 text-amber-100 space-y-0.5">
            {health.treasuryConfig.missingRequirements.map((m, i) => (
              <li key={i}>{m}</li>
            ))}
          </ul>
          <button
            type="button"
            onClick={() => void requestOwnershipChallenge()}
            className="mt-2 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#C6A66B] text-[#0F1E33] text-[11px] font-bold cursor-pointer"
          >
            <KeyRound className="w-3.5 h-3.5" />
            توليد رسالة إثبات ملكية العنوان (غير مالية)
          </button>
        </div>
      )}

      {challengeMsg && (
        <div className="space-y-2">
          <pre className="rounded-xl bg-black/40 border border-white/15 p-3 text-[11px] font-mono text-emerald-200 whitespace-pre-wrap overflow-x-auto" dir="ltr">
            {challengeMsg}
          </pre>
          {challengeNonce && (
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                value={ownershipSigInput}
                onChange={(e) => setOwnershipSigInput(e.target.value)}
                placeholder="الصق توقيع الرسالة بصيغة Hex (65 بايت) للتحقق دون أي تحويل مالي"
                dir="ltr"
                className="flex-1 rounded-xl bg-black/30 border border-white/20 px-3 py-1.5 text-[11px] font-mono text-white placeholder:text-slate-400"
              />
              <button
                type="button"
                onClick={() => void verifyOwnershipChallenge()}
                className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer"
              >
                تحقق من التوقيع
              </button>
            </div>
          )}
          {ownershipVerifyResult && (
            <div
              className={`text-[11px] rounded-xl p-2 border ${
                ownershipVerifyResult.ok
                  ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-100'
                  : 'bg-rose-500/20 border-rose-400/40 text-rose-100'
              }`}
            >
              {ownershipVerifyResult.msg}
            </div>
          )}
        </div>
      )}

      {health?.missing_configuration && health.missing_configuration.length > 0 && (
        <div className="rounded-xl bg-white/5 border border-white/15 p-3 text-[11px] space-y-1">
          <div className="font-bold text-[#E8D5B0]">ملخص حالة /api/tron/health (بدون كشف أسرار):</div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-slate-200" dir="ltr">
            <span>rpc_status={health.rpc_status}</span>
            <span>api_status={health.api_status}</span>
            <span>usdt_contract_status={health.usdt_contract_status}</span>
            <span>symbol={health.contract_symbol ?? 'null'}</span>
            <span>decimals={health.contract_decimals ?? 'null'}</span>
          </div>
          <div className="text-amber-200">
            إعدادات ناقصة: <span className="font-mono" dir="ltr">{health.missing_configuration.join(', ')}</span>
          </div>
        </div>
      )}

      {nileVerifyReport && (
        <div className="rounded-xl bg-white/10 border border-emerald-400/30 p-3.5 text-xs space-y-2">
          <div className="font-bold text-emerald-200 flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4" />
            تقرير التحقق من Nile Testnet وعقد USDT الرسمي:
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-[11px]">
            <div className="rounded-lg bg-black/25 p-2.5 border border-white/10">
              <div className="font-bold text-[#E8D5B0]">اتصال Nile Testnet</div>
              <div className="font-mono mt-1">{nileVerifyReport.nileConnectivity.status}</div>
              <div className="text-slate-300">
                بلوك: #{nileVerifyReport.nileConnectivity.latestBlockNumber ?? '—'} · {nileVerifyReport.nileConnectivity.latencyMs}ms
              </div>
              {nileVerifyReport.nileTreasuryBalance && (
                <div className="text-emerald-200 mt-1 font-mono">
                  TRX: {nileVerifyReport.nileTreasuryBalance.trxFormatted} | USDT: {nileVerifyReport.nileTreasuryBalance.usdtFormatted}
                </div>
              )}
            </div>
            <div className="rounded-lg bg-black/25 p-2.5 border border-white/10">
              <div className="font-bold text-[#E8D5B0]">عقد USDT على Nile</div>
              <div className="font-mono mt-1 break-all text-[10px]">{nileVerifyReport.nileUsdtContract.contractAddress}</div>
              <div className="font-mono mt-0.5 text-emerald-300">{nileVerifyReport.nileUsdtContract.status} ({nileVerifyReport.nileUsdtContract.onChainSymbol ?? '—'} / {nileVerifyReport.nileUsdtContract.onChainDecimals ?? '—'})</div>
              <div className="text-slate-300 mt-0.5">{nileVerifyReport.nileUsdtContract.noteAr}</div>
            </div>
            <div className="rounded-lg bg-black/25 p-2.5 border border-white/10">
              <div className="font-bold text-[#E8D5B0]">عقد USDT الرسمي (Mainnet)</div>
              <div className="font-mono mt-1 break-all text-[10px]">{nileVerifyReport.officialMainnetUsdtContract.contractAddress}</div>
              <div className="text-slate-300 mt-0.5">{nileVerifyReport.officialMainnetUsdtContract.status} — {nileVerifyReport.officialMainnetUsdtContract.noteAr}</div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
