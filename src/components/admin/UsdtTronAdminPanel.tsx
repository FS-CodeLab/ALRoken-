import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  KeyRound,
  Loader2,
  Lock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Wifi,
  XCircle,
} from 'lucide-react';
import { getAuthHeaders } from '../../lib/firebase';
import {
  formatMicroToUsdt,
  formatMicroToUsdtDisplay,
  getTronscanTxUrl,
  mapCryptoStatusArabic,
  maskTronAddress,
  type CryptoTxLifecycleStatus,
  type TronNetworkCode,
} from '../../lib/usdtUtils';
import { TronIntegrationFilesPanel } from './TronIntegrationFilesPanel';

interface VaultKeyStatusRow {
  key:
    | 'TRONGRID_API_KEY'
    | 'TRON_NILE_API_KEY'
    | 'TRON_MAINNET_API_KEY'
    | 'TRON_HD_XPUB'
    | 'TRON_SIGNER_PROVIDER'
    | 'TRON_SIGNER_ENDPOINT'
    | 'TRON_SIGNER_SECRET';
  status: 'CONFIGURED' | 'MISSING' | 'INVALID' | 'CONNECTED' | 'DISCONNECTED';
  statusLabelAr: string;
  source: 'VAULT' | 'ENV' | 'NONE';
  scope: string;
  errorCode?: string;
  noteAr?: string;
  updatedAt?: string;
}

interface SignerProbeResult {
  checkedAtIso: string;
  SIGNER_PROVIDER_CONFIGURED: boolean;
  SIGNER_ENDPOINT_CONFIGURED: boolean;
  SIGNER_SECRET_CONFIGURED: boolean;
  SIGNER_CONNECTION_STATUS: 'CONNECTED' | 'DISCONNECTED' | 'NOT_CONFIGURED';
  SIGNER_PUBLIC_KEY_VERIFIED: boolean;
  SIGNER_NETWORK_MATCH: boolean;
  SIGNER_DISABLED: boolean;
  httpStatus?: number | null;
  detailAr: string;
}

interface NetworkSettings {
  networkCode: TronNetworkCode;
  tokenContractAddress: string;
  trongridBaseUrl: string;
  tronscanBaseUrl: string;
  isActive: boolean;
  depositsEnabled: boolean;
  withdrawalsEnabled: boolean;
  internalTransfersEnabled: boolean;
  emergencyWithdrawalStop: boolean;
  withdrawalMode: 'MANUAL_APPROVAL' | 'AUTO';
  kycRequiredForWithdrawal: boolean;
  requiredConfirmations: number;
  minDepositMicro: string;
  minWithdrawalMicro: string;
  maxWithdrawalMicro: string;
  dailyWithdrawalLimitMicro: string;
  maxDailyWithdrawalCount: number;
  networkFeeMicro: string;
  serviceFeeMicro: string;
  serviceFeeBps: number;
  hotWalletAddress: string;
  lastScannedBlock: number;
}

interface AdminSummary {
  activeNetwork: TronNetworkCode;
  settings: Record<TronNetworkCode, NetworkSettings>;
  custody: {
    custodyMode: string;
    hasDepositDerivation: boolean;
    hasWithdrawalSigner: boolean;
    derivationSource: string;
    hdWalletStatus?: 'READY' | 'HD_WALLET_NOT_CONFIGURED';
    hdWalletErrorCode?: string;
    hdWalletReasonAr?: string;
    hasTronGridApiKey: boolean;
    hotWalletAddress: string | null;
  };
  lastTronGridHealth: {
    ok: boolean;
    networkCode: TronNetworkCode;
    baseUrl: string;
    httpStatus: number;
    latencyMs: number;
    latestBlockNumber: number | null;
    apiKeyConfigured: boolean;
    checkedAtIso: string;
    error?: string;
  } | null;
  kpis: {
    usersCount: number;
    totalAvailableMicro: string;
    totalLockedMicro: string;
    totalUserBalanceMicro: string;
    totalDepositsMicro: string;
    totalWithdrawalsMicro: string;
    pendingCount: number;
    completedCount: number;
    failedCount: number;
  };
  hotWalletOnChain: {
    address: string;
    usdtMicro: string | null;
    trxSun: string | null;
    error?: string;
  } | null;
  reconciliation: {
    balanced: boolean;
    entryCount: number;
    totalDebitsMicro: string;
    totalCreditsMicro: string;
    discrepancyMicro: string;
  };
  withdrawals: Array<{
    id: string;
    referenceNumber: string;
    userId: string;
    userDisplayName?: string;
    networkCode: TronNetworkCode;
    destinationAddress: string;
    addressLocked: boolean;
    amountMicro: string;
    networkFeeMicro: string;
    serviceFeeMicro: string;
    totalDebitMicro: string;
    status: CryptoTxLifecycleStatus;
    txHash?: string;
    failureReason?: string;
    createdAt: string;
  }>;
}

interface TxRow {
  id: string;
  referenceNumber: string;
  userId: string;
  txType: string;
  networkCode: TronNetworkCode;
  amountMicro: string;
  networkFeeMicro: string;
  serviceFeeMicro: string;
  status: CryptoTxLifecycleStatus;
  fromAddress?: string;
  toAddress?: string;
  txHash?: string;
  createdAt: string;
}

interface UsdtTronAdminPanelProps {
  onNotice?: (n: { ok: boolean; msg: string }) => void;
}

const VAULT_BADGE_CLS: Record<VaultKeyStatusRow['status'], string> = {
  CONFIGURED: 'bg-emerald-100 text-emerald-800 border-emerald-300',
  CONNECTED: 'bg-emerald-100 text-emerald-800 border-emerald-300',
  MISSING: 'bg-slate-100 text-slate-600 border-slate-300',
  INVALID: 'bg-rose-100 text-rose-800 border-rose-300',
  DISCONNECTED: 'bg-amber-100 text-amber-800 border-amber-300',
};

export const UsdtTronAdminPanel: React.FC<UsdtTronAdminPanelProps> = ({ onNotice }) => {
  const [summary, setSummary] = useState<AdminSummary | null>(null);
  const [txRows, setTxRows] = useState<TxRow[]>([]);
  const [vaultStatuses, setVaultStatuses] = useState<VaultKeyStatusRow[]>([]);
  const [signerProbe, setSignerProbe] = useState<SignerProbeResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [testingGrid, setTestingGrid] = useState(false);
  const [testingSigner, setTestingSigner] = useState(false);
  const [scanningNow, setScanningNow] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [savingSecrets, setSavingSecrets] = useState(false);
  const [savingSigner, setSavingSigner] = useState(false);

  // Filters
  const [txSearch, setTxSearch] = useState('');
  const [txStatus, setTxStatus] = useState('ALL');
  const [txFrom, setTxFrom] = useState('');
  const [txTo, setTxTo] = useState('');

  // Editable settings form
  const [formNet, setFormNet] = useState<TronNetworkCode>('TRON_NILE');
  const [depositsEnabled, setDepositsEnabled] = useState(true);
  const [withdrawalsEnabled, setWithdrawalsEnabled] = useState(false);
  const [internalEnabled, setInternalEnabled] = useState(true);
  const [emergencyStop, setEmergencyStop] = useState(true);
  const [withdrawalMode, setWithdrawalMode] = useState<'MANUAL_APPROVAL' | 'AUTO'>('AUTO');
  const [networkFee, setNetworkFee] = useState('1.00');
  const [serviceFee, setServiceFee] = useState('0.50');
  const [minWd, setMinWd] = useState('5.00');
  const [maxWd, setMaxWd] = useState('10000.00');
  const [dailyWd, setDailyWd] = useState('25000.00');
  const [dailyCount, setDailyCount] = useState('10');
  const [confirmations, setConfirmations] = useState('1');
  const [hotAddr, setHotAddr] = useState('');

  // Secure Vault write-only inputs (NO private key / NO mnemonic inputs ever!)
  const [secretApiKey, setSecretApiKey] = useState('');
  const [secretNileApiKey, setSecretNileApiKey] = useState('');
  const [secretMainnetApiKey, setSecretMainnetApiKey] = useState('');
  const [secretXpub, setSecretXpub] = useState('');
  const [signerProvider, setSignerProvider] = useState('');
  const [signerEndpoint, setSignerEndpoint] = useState('');
  const [signerSecret, setSignerSecret] = useState('');
  const [signerProbeNet, setSignerProbeNet] = useState<'nile' | 'mainnet'>('nile');

  const notify = useCallback(
    (ok: boolean, msg: string) => {
      if (onNotice) onNotice({ ok, msg });
    },
    [onNotice]
  );

  const loadDashboard = useCallback(async (liveHot = false) => {
    setLoading(true);
    try {
      const headers = await getAuthHeaders();
      const [sumRes, txRes, vaultRes] = await Promise.all([
        fetch(`/api/admin/usdt/dashboard?live=${liveHot ? 'true' : 'false'}`, { headers }),
        fetch(
          `/api/admin/usdt/transactions?search=${encodeURIComponent(txSearch)}&status=${encodeURIComponent(txStatus)}&from=${encodeURIComponent(txFrom)}&to=${encodeURIComponent(txTo)}`,
          { headers }
        ),
        fetch('/api/admin/treasury-security/vault/statuses', { headers }),
      ]);
      const sumJson = (await sumRes.json()) as AdminSummary & { ok?: boolean; error?: string };
      if (!sumRes.ok || !sumJson.ok) {
        throw new Error(sumJson.error || 'تعذر تحميل لوحة USDT');
      }
      setSummary(sumJson);
      const activeSet = sumJson.settings[sumJson.activeNetwork];
      setFormNet(sumJson.activeNetwork);
      setDepositsEnabled(activeSet.depositsEnabled);
      setWithdrawalsEnabled(activeSet.withdrawalsEnabled);
      setInternalEnabled(activeSet.internalTransfersEnabled);
      setEmergencyStop(activeSet.emergencyWithdrawalStop);
      setWithdrawalMode(activeSet.withdrawalMode);
      setNetworkFee(formatMicroToUsdt(activeSet.networkFeeMicro, true));
      setServiceFee(formatMicroToUsdt(activeSet.serviceFeeMicro, true));
      setMinWd(formatMicroToUsdt(activeSet.minWithdrawalMicro, true));
      setMaxWd(formatMicroToUsdt(activeSet.maxWithdrawalMicro, true));
      setDailyWd(formatMicroToUsdt(activeSet.dailyWithdrawalLimitMicro, true));
      setDailyCount(String(activeSet.maxDailyWithdrawalCount));
      setConfirmations(String(activeSet.requiredConfirmations));
      setHotAddr(activeSet.hotWalletAddress || '');

      if (txRes.ok) {
        const txJson = (await txRes.json()) as { transactions?: TxRow[] };
        setTxRows(Array.isArray(txJson.transactions) ? txJson.transactions : []);
      }

      if (vaultRes.ok) {
        const vJson = (await vaultRes.json()) as {
          ok?: boolean;
          statuses?: VaultKeyStatusRow[];
          lastSignerProbe?: SignerProbeResult | null;
        };
        if (vJson.ok) {
          setVaultStatuses(vJson.statuses || []);
          setSignerProbe(vJson.lastSignerProbe ?? null);
        }
      }
    } catch (err) {
      notify(false, err instanceof Error ? err.message : 'تعذر تحميل بيانات USDT');
    } finally {
      setLoading(false);
    }
  }, [notify, txFrom, txSearch, txStatus, txTo]);

  useEffect(() => {
    loadDashboard(false);
  }, [loadDashboard]);

  const handleTestTronGrid = async () => {
    setTestingGrid(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/admin/usdt/test-trongrid', {
        method: 'POST',
        headers,
        body: JSON.stringify({ networkCode: formNet }),
      });
      const json = (await res.json()) as { ok?: boolean; latestBlockNumber?: number; latencyMs?: number; error?: string };
      if (!json.ok) {
        notify(false, json.error || 'فشل الاتصال بخادم TronGrid');
      } else {
        notify(true, `تم الاتصال الحقيقي بـ TronGrid (${formNet}) — الكتلة #${json.latestBlockNumber} (${json.latencyMs}ms)`);
      }
      await loadDashboard(true);
    } catch (err) {
      notify(false, err instanceof Error ? err.message : 'فشل اختبار TronGrid');
    } finally {
      setTestingGrid(false);
    }
  };

  const handleScanNow = async () => {
    setScanningNow(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/admin/usdt/deposits/scan', { method: 'POST', headers });
      const json = (await res.json()) as {
        scan?: { creditedCount: number; confirmingCount: number; scannedAddresses: number };
        withdrawalReconcile?: { checked: number; completed: number; failed: number };
      };
      notify(
        true,
        `تمت المزامنة: إيداعات مقيدة=${json.scan?.creditedCount ?? 0}، قيد التأكيد=${json.scan?.confirmingCount ?? 0}، سحوبات مؤكدة=${json.withdrawalReconcile?.completed ?? 0}`
      );
      await loadDashboard(true);
    } catch (err) {
      notify(false, err instanceof Error ? err.message : 'تعذرت المزامنة');
    } finally {
      setScanningNow(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/admin/usdt/settings', {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          networkCode: formNet,
          switchActiveNetwork: formNet,
          patch: {
            depositsEnabled,
            withdrawalsEnabled,
            internalTransfersEnabled: internalEnabled,
            emergencyWithdrawalStop: emergencyStop,
            withdrawalMode,
            networkFeeUsdt: networkFee,
            serviceFeeUsdt: serviceFee,
            minWithdrawalUsdt: minWd,
            maxWithdrawalUsdt: maxWd,
            dailyWithdrawalLimitUsdt: dailyWd,
            maxDailyWithdrawalCount: Number(dailyCount),
            requiredConfirmations: Number(confirmations),
            hotWalletAddress: hotAddr.trim(),
          },
        }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) throw new Error(json.error || 'تعذر حفظ الإعدادات');
      notify(true, 'تم حفظ إعدادات USDT وTRON بنجاح.');
      await loadDashboard(false);
    } catch (err) {
      notify(false, err instanceof Error ? err.message : 'فشل حفظ الإعدادات');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSaveSecrets = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSecrets(true);
    try {
      const headers = await getAuthHeaders();
      const payload: Record<string, string> = {};
      if (secretApiKey.trim()) payload.TRONGRID_API_KEY = secretApiKey.trim();
      if (secretNileApiKey.trim()) payload.TRON_NILE_API_KEY = secretNileApiKey.trim();
      if (secretMainnetApiKey.trim()) payload.TRON_MAINNET_API_KEY = secretMainnetApiKey.trim();
      if (secretXpub.trim()) payload.TRON_HD_XPUB = secretXpub.trim();

      const res = await fetch('/api/admin/treasury-security/vault/secrets', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string; messageAr?: string; statuses?: VaultKeyStatusRow[] };
      if (!res.ok || !json.ok) throw new Error(json.error || 'تعذر حفظ الإعدادات');
      setSecretApiKey('');
      setSecretNileApiKey('');
      setSecretMainnetApiKey('');
      setSecretXpub('');
      if (json.statuses) setVaultStatuses(json.statuses);
      notify(true, json.messageAr || 'تم تشفير وحفظ المفاتيح في الخزينة الآمنة على الخادم فقط.');
      await loadDashboard(false);
    } catch (err) {
      notify(false, err instanceof Error ? err.message : 'فشل حفظ المفاتيح');
    } finally {
      setSavingSecrets(false);
    }
  };

  const handleSaveSigner = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSigner(true);
    try {
      const headers = await getAuthHeaders();
      const payload: Record<string, string> = {};
      if (signerProvider.trim()) payload.TRON_SIGNER_PROVIDER = signerProvider.trim();
      if (signerEndpoint.trim()) payload.TRON_SIGNER_ENDPOINT = signerEndpoint.trim();
      if (signerSecret.trim()) payload.TRON_SIGNER_SECRET = signerSecret.trim();

      const res = await fetch('/api/admin/treasury-security/vault/secrets', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string; messageAr?: string; statuses?: VaultKeyStatusRow[] };
      if (!res.ok || !json.ok) throw new Error(json.error || 'تعذر حفظ إعدادات خدمة التوقيع');
      setSignerProvider('');
      setSignerEndpoint('');
      setSignerSecret('');
      if (json.statuses) setVaultStatuses(json.statuses);
      notify(true, json.messageAr || 'تم تشفير وحفظ إعدادات خدمة التوقيع الآمن.');
    } catch (err) {
      notify(false, err instanceof Error ? err.message : 'فشل حفظ إعدادات خدمة التوقيع');
    } finally {
      setSavingSigner(false);
    }
  };

  const handleTestSigner = async () => {
    setTestingSigner(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/admin/treasury-security/signer/test', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ network: signerProbeNet }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        probe?: SignerProbeResult;
        statuses?: VaultKeyStatusRow[];
        error?: string;
      };
      if (!res.ok || !json.ok || !json.probe) throw new Error(json.error || 'فشل فحص خدمة التوقيع');
      setSignerProbe(json.probe);
      if (json.statuses) setVaultStatuses(json.statuses);
      notify(json.probe.SIGNER_DISABLED ? false : true, json.probe.detailAr);
    } catch (err) {
      notify(false, err instanceof Error ? err.message : 'تعذر اختبار خدمة التوقيع الخارجي');
    } finally {
      setTestingSigner(false);
    }
  };

  const handleDeleteVaultKey = async (key: VaultKeyStatusRow['key']) => {
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/admin/treasury-security/vault/secrets/${encodeURIComponent(key)}`, {
        method: 'DELETE',
        headers,
      });
      const json = (await res.json()) as { ok?: boolean; statuses?: VaultKeyStatusRow[]; error?: string };
      if (!res.ok || !json.ok) throw new Error(json.error || 'تعذرت إزالة الإعداد');
      if (json.statuses) setVaultStatuses(json.statuses);
      notify(true, `تمت إزالة ${key} من الخزينة الآمنة.`);
    } catch (err) {
      notify(false, err instanceof Error ? err.message : 'فشلت إزالة الإعداد');
    }
  };

  const getVaultKeyMeta = (key: VaultKeyStatusRow['key']) =>
    vaultStatuses.find((v) => v.key === key);

  const handleWithdrawalAction = async (id: string, action: 'approve' | 'reject') => {
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/admin/usdt/withdrawals/${encodeURIComponent(id)}/${action}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(action === 'reject' ? { reason: 'مرفوض من مراجعة الإدارة' } : {}),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string; withdrawal?: { status: string } };
      if (!res.ok || !json.ok) throw new Error(json.error || 'تعذر تنفيذ الإجراء');
      notify(true, `تم تحديث طلب السحب إلى الحالة: ${json.withdrawal?.status}`);
      await loadDashboard(true);
    } catch (err) {
      notify(false, err instanceof Error ? err.message : 'فشل تحديث طلب السحب');
    }
  };

  const handleExportCsv = async () => {
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(
        `/api/admin/usdt/transactions/export.csv?search=${encodeURIComponent(txSearch)}&status=${encodeURIComponent(txStatus)}&from=${encodeURIComponent(txFrom)}&to=${encodeURIComponent(txTo)}`,
        { headers }
      );
      if (!res.ok) throw new Error('تعذر تصدير التقرير');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `alrukn_usdt_${summary?.activeNetwork || 'tron'}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      notify(false, err instanceof Error ? err.message : 'فشل تصدير CSV');
    }
  };

  const kpis = summary?.kpis;
  const hotTrxDisplay =
    summary?.hotWalletOnChain?.trxSun != null
      ? (Number(BigInt(summary.hotWalletOnChain.trxSun)) / 1_000_000).toFixed(2)
      : '—';

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-5">
        <div>
          <h2 className="text-lg font-extrabold text-[#172C46] dark:text-white">
            إدارة USDT وTRON (TRC20 Custodial)
          </h2>
          <p className="text-xs text-[#172C46]/65 dark:text-slate-400 mt-1">
            الشبكة النشطة: <strong className="font-mono-tabular">{summary?.activeNetwork || '...'}</strong> ·
            وضع الحفظ: <strong className="font-mono-tabular">{summary?.custody.custodyMode || '...'}</strong>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={handleTestTronGrid}
            disabled={testingGrid}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#172C46] text-white text-xs font-bold hover:bg-[#1f3b5c] disabled:opacity-50"
          >
            {testingGrid ? <Loader2 className="w-4 h-4 animate-spin text-[#C6A66B]" /> : <Wifi className="w-4 h-4 text-[#C6A66B]" />}
            اختبار اتصال TronGrid
          </button>
          <button
            type="button"
            onClick={handleScanNow}
            disabled={scanningNow}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-[#C6A66B] text-[#172C46] dark:text-[#C6A66B] text-xs font-bold hover:bg-[#C6A66B]/10 disabled:opacity-50"
          >
            {scanningNow ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
            مزامنة الإيداعات والسحوبات
          </button>
        </div>
      </div>

      {/* TronGrid live status + Double-Entry Reconciliation */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-4 text-xs space-y-1.5">
          <div className="font-bold text-[#172C46] dark:text-white flex items-center gap-2">
            {summary?.lastTronGridHealth?.ok ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-500" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-amber-500" />
            )}
            حالة اتصال TronGrid الحية
          </div>
          {summary?.lastTronGridHealth ? (
            <div className="grid grid-cols-2 gap-2 text-[#172C46]/75 dark:text-slate-300 font-mono-tabular">
              <div>الحالة: {summary.lastTronGridHealth.ok ? 'متصل (OK)' : 'فشل'}</div>
              <div>الشبكة: {summary.lastTronGridHealth.networkCode}</div>
              <div>أحدث كتلة: #{summary.lastTronGridHealth.latestBlockNumber ?? '—'}</div>
              <div>الاستجابة: {summary.lastTronGridHealth.latencyMs}ms</div>
              <div className="col-span-2">آخر فحص: {new Date(summary.lastTronGridHealth.checkedAtIso).toLocaleString('ar-EG')}</div>
              {summary.lastTronGridHealth.error && (
                <div className="col-span-2 text-red-600 dark:text-red-400">{summary.lastTronGridHealth.error}</div>
              )}
            </div>
          ) : (
            <p className="text-[#172C46]/60 dark:text-slate-400">
              لم يُجرَ اختبار حي بعد — اضغط «اختبار اتصال TronGrid» للتحقق من الاستجابة الفعلية.
            </p>
          )}
        </div>

        <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-4 text-xs space-y-1.5">
          <div className="font-bold text-[#172C46] dark:text-white flex items-center gap-2">
            {summary?.reconciliation.balanced ? (
              <ShieldCheck className="w-4 h-4 text-emerald-500" />
            ) : (
              <ShieldAlert className="w-4 h-4 text-red-500" />
            )}
            مطابقة دفتر القيد المزدوج (Double-Entry Ledger)
          </div>
          <div className="grid grid-cols-2 gap-2 font-mono-tabular text-[#172C46]/75 dark:text-slate-300">
            <div>الحالة: {summary?.reconciliation.balanced ? 'متوازن 100%' : 'غير متوازن'}</div>
            <div>عدد القيود: {summary?.reconciliation.entryCount ?? 0}</div>
            <div>المدين: {formatMicroToUsdt(summary?.reconciliation.totalDebitsMicro || '0', true)}</div>
            <div>الدائن: {formatMicroToUsdt(summary?.reconciliation.totalCreditsMicro || '0', true)}</div>
          </div>
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {[
          { label: 'إجمالي أرصدة المستخدمين', val: `${formatMicroToUsdtDisplay(kpis?.totalUserBalanceMicro || '0')} USDT` },
          { label: 'الأرصدة المحجوزة', val: `${formatMicroToUsdtDisplay(kpis?.totalLockedMicro || '0')} USDT` },
          { label: 'إجمالي الإيداعات', val: `${formatMicroToUsdtDisplay(kpis?.totalDepositsMicro || '0')} USDT` },
          { label: 'إجمالي السحوبات', val: `${formatMicroToUsdtDisplay(kpis?.totalWithdrawalsMicro || '0')} USDT` },
          { label: 'عمليات معلقة', val: String(kpis?.pendingCount ?? 0) },
          { label: 'عمليات مكتملة', val: String(kpis?.completedCount ?? 0) },
          { label: 'عمليات فاشلة', val: String(kpis?.failedCount ?? 0) },
          {
            label: 'المحفظة الساخنة (TRX / USDT)',
            val: summary?.hotWalletOnChain?.usdtMicro != null
              ? `${formatMicroToUsdt(summary.hotWalletOnChain.usdtMicro, true)} / ${hotTrxDisplay} TRX`
              : 'غير متصل / غير مضبوط',
          },
        ].map((card) => (
          <div
            key={card.label}
            className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-xl p-4"
          >
            <div className="text-[11px] text-[#172C46]/60 dark:text-slate-400">{card.label}</div>
            <div className="text-sm font-extrabold font-mono-tabular text-[#172C46] dark:text-white mt-1">
              {loading ? '...' : card.val}
            </div>
          </div>
        ))}
      </div>

      {/* Settings + Vault Secrets */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <form
          onSubmit={handleSaveSettings}
          className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-5 space-y-4"
        >
          <h3 className="text-sm font-bold text-[#172C46] dark:text-white">إعدادات الشبكة والرسوم والحدود</h3>

          <div className="grid grid-cols-2 gap-3 text-xs">
            <label className="space-y-1">
              <span>الشبكة النشطة</span>
              <select
                value={formNet}
                onChange={(e) => setFormNet(e.target.value as TronNetworkCode)}
                className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523]"
              >
                <option value="TRON_NILE">TRON Nile Testnet</option>
                <option value="TRON_MAINNET">TRON Mainnet</option>
              </select>
            </label>
            <label className="space-y-1">
              <span>سياسة اعتماد السحب الموحدة</span>
              <select
                value={withdrawalMode}
                onChange={(e) => setWithdrawalMode(e.target.value as 'MANUAL_APPROVAL' | 'AUTO')}
                className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523]"
              >
                <option value="AUTO">تنفيذ تلقائي بضوابط المخاطر (موحد)</option>
                <option value="MANUAL_APPROVAL">مراجعة إدارية للحالات الاستثنائية فقط</option>
              </select>
            </label>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
            <label className="flex items-center gap-2 p-2.5 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523]">
              <input type="checkbox" checked={depositsEnabled} onChange={(e) => setDepositsEnabled(e.target.checked)} />
              تفعيل الإيداع
            </label>
            <label className="flex items-center gap-2 p-2.5 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] opacity-70" title="يُدار من لوحة السحب الخارجي الفوري أعلى الصفحة">
              <input type="checkbox" checked={withdrawalsEnabled} readOnly />
              السحب (موحد أعلى)
            </label>
            <label className="flex items-center gap-2 p-2.5 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523]">
              <input type="checkbox" checked={internalEnabled} onChange={(e) => setInternalEnabled(e.target.checked)} />
              تحويل داخلي
            </label>
            <label className="flex items-center gap-2 p-2.5 rounded-xl bg-red-500/10 text-red-700 dark:text-red-300 font-bold" title="يُدار من لوحة الإيقاف الطارئ أعلى الصفحة">
              <input type="checkbox" checked={emergencyStop} readOnly />
              إيقاف طارئ (موحد)
            </label>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
            <label className="space-y-1">
              <span>سياسة تغطية موارد الشبكة (USDT تقديري — منفصل عن TRX)</span>
              <input value={networkFee} onChange={(e) => setNetworkFee(e.target.value)} dir="ltr" className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular" />
            </label>
            <label className="space-y-1">
              <span>رسوم خدمة الركن (USDT)</span>
              <input value={serviceFee} onChange={(e) => setServiceFee(e.target.value)} dir="ltr" className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular" />
            </label>
            <label className="space-y-1">
              <span>التأكيدات المطلوبة</span>
              <input value={confirmations} onChange={(e) => setConfirmations(e.target.value)} dir="ltr" className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular" />
            </label>
            <label className="space-y-1">
              <span>الحد الأدنى</span>
              <input value={minWd} onChange={(e) => setMinWd(e.target.value)} dir="ltr" className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular" />
            </label>
            <label className="space-y-1">
              <span>الحد الأعلى</span>
              <input value={maxWd} onChange={(e) => setMaxWd(e.target.value)} dir="ltr" className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular" />
            </label>
            <label className="space-y-1">
              <span>الحد اليومي</span>
              <input value={dailyWd} onChange={(e) => setDailyWd(e.target.value)} dir="ltr" className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular" />
            </label>
            <label className="space-y-1">
              <span>حد عدد العمليات</span>
              <input value={dailyCount} onChange={(e) => setDailyCount(e.target.value)} dir="ltr" className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular" />
            </label>
            <label className="space-y-1 col-span-2">
              <span>عنوان المحفظة الساخنة للمراقبة (Public T...)</span>
              <input value={hotAddr} onChange={(e) => setHotAddr(e.target.value)} dir="ltr" placeholder="T..." className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular" />
            </label>
          </div>

          <button
            type="submit"
            disabled={savingSettings}
            className="w-full py-2.5 rounded-xl bg-[#172C46] text-white text-xs font-bold hover:bg-[#1f3b5c] disabled:opacity-50"
          >
            {savingSettings ? 'جاري الحفظ...' : 'حفظ إعدادات USDT وTRON'}
          </button>
        </form>

        <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-5 space-y-5">
          <div className="space-y-1.5">
            <div className="text-[11px] font-bold text-[#C6A66B] tracking-wide">
              RUKN SECURE KEY VAULT
            </div>
            <h3 className="text-sm font-extrabold text-[#172C46] dark:text-white flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-[#C6A66B]" />
              خزنة مفاتيح الحفظ وTronGrid (مشفّرة على الخادم فقط)
            </h3>
            <p className="text-[11px] text-[#172C46]/65 dark:text-slate-400 leading-relaxed">
              لا تُعاد هذه القيم للواجهة أبداً (تظهر حالة «محفوظ / مفقود» فقط). تم حظر وإزالة حقول <strong>TRON_HOT_WALLET_PRIVATE_KEY</strong> و<strong>TRON_HD_MNEMONIC</strong> نهائياً من الإنتاج؛ استخدم خدمة توقيع خارجية معزولة (HSM/MPC).
            </p>
          </div>

          {/* Per-key live metadata badges */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
            {vaultStatuses.map((item) => (
              <div
                key={item.key}
                className="flex items-center justify-between gap-2 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#172C46]/10 dark:border-white/10 px-3 py-2"
              >
                <div className="min-w-0">
                  <div className="font-mono font-bold text-[#172C46] dark:text-white truncate" dir="ltr">
                    {item.key}
                  </div>
                  {item.errorCode && (
                    <div className="font-mono text-[10px] text-amber-700 dark:text-amber-300" dir="ltr">
                      {item.errorCode}
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <span className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${VAULT_BADGE_CLS[item.status]}`}>
                    {item.statusLabelAr}
                  </span>
                  {item.source === 'VAULT' && (
                    <button
                      type="button"
                      onClick={() => void handleDeleteVaultKey(item.key)}
                      title={`إزالة ${item.key}`}
                      className="p-1 rounded-md text-rose-600 hover:bg-rose-50 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* TronGrid & Optional HD XPUB Form */}
          <form onSubmit={handleSaveSecrets} className="space-y-2.5 text-xs border-t border-[#172C46]/10 dark:border-white/10 pt-4">
            <div className="font-bold text-[#172C46] dark:text-white">مفاتيح TronGrid وXPUB (اختياري)</div>
            <input
              type="password"
              value={secretApiKey}
              onChange={(e) => setSecretApiKey(e.target.value)}
              placeholder={`TRONGRID_API_KEY (${getVaultKeyMeta('TRONGRID_API_KEY')?.statusLabelAr || 'مفقود'})`}
              dir="ltr"
              className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular"
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="password"
                value={secretNileApiKey}
                onChange={(e) => setSecretNileApiKey(e.target.value)}
                placeholder={`TRON_NILE_API_KEY (${getVaultKeyMeta('TRON_NILE_API_KEY')?.statusLabelAr || 'مفقود'})`}
                dir="ltr"
                className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular"
              />
              <input
                type="password"
                value={secretMainnetApiKey}
                onChange={(e) => setSecretMainnetApiKey(e.target.value)}
                placeholder={`TRON_MAINNET_API_KEY (${getVaultKeyMeta('TRON_MAINNET_API_KEY')?.statusLabelAr || 'مفقود'})`}
                dir="ltr"
                className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular"
              />
            </div>
            <input
              type="password"
              value={secretXpub}
              onChange={(e) => setSecretXpub(e.target.value)}
              placeholder={`TRON_HD_XPUB (اختياري، 78 بايت BIP-32 — يُرفض عنوان T...)`}
              dir="ltr"
              className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular"
            />
            <p className="text-[10px] text-[#172C46]/60 dark:text-slate-400">
              عدم ضبط <span className="font-mono">TRON_HD_XPUB</span> لا يمنع مراقبة عنوان الخزينة الثابت.
            </p>
            <button
              type="submit"
              disabled={savingSecrets}
              className="w-full py-2.5 rounded-xl bg-[#C6A66B] text-[#0F1E32] text-xs font-extrabold hover:opacity-95 disabled:opacity-50 cursor-pointer"
            >
              {savingSecrets ? 'جاري التشفير والحفظ...' : 'حفظ مفاتيح TronGrid وXPUB'}
            </button>
          </form>

          {/* Dedicated Secure Signer Service Section */}
          <form onSubmit={handleSaveSigner} className="space-y-3 text-xs border-t border-[#172C46]/10 dark:border-white/10 pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-extrabold text-[#172C46] dark:text-white flex items-center gap-1.5">
                <Lock className="w-4 h-4 text-[#C6A66B]" />
                خدمة التوقيع الآمن (External Signer / HSM / MPC)
              </div>
              <span
                className={`px-2 py-0.5 rounded-md border font-mono text-[10px] font-bold ${
                  signerProbe?.SIGNER_DISABLED === false
                    ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                    : 'bg-rose-100 text-rose-800 border-rose-300'
                }`}
              >
                SIGNER_DISABLED={String(signerProbe?.SIGNER_DISABLED ?? true)}
              </span>
            </div>

            <div className="space-y-2">
              <input
                type="text"
                value={signerProvider}
                onChange={(e) => setSignerProvider(e.target.value)}
                placeholder={`TRON_SIGNER_PROVIDER (مثال: fireblocks / vault-mpc / custom-hsm)`}
                dir="ltr"
                className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular"
              />
              <input
                type="url"
                value={signerEndpoint}
                onChange={(e) => setSignerEndpoint(e.target.value)}
                placeholder="TRON_SIGNER_ENDPOINT (HTTPS فقط)"
                dir="ltr"
                className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular"
              />
              <input
                type="password"
                value={signerSecret}
                onChange={(e) => setSignerSecret(e.target.value)}
                placeholder="TRON_SIGNER_SECRET (HMAC Challenge Secret)"
                dir="ltr"
                className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular"
              />
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="submit"
                disabled={savingSigner}
                className="flex-1 py-2 rounded-xl bg-[#172C46] text-white text-xs font-bold hover:bg-[#1f3b5c] disabled:opacity-50 cursor-pointer"
              >
                {savingSigner ? 'جاري الحفظ...' : 'حفظ إعدادات خدمة التوقيع'}
              </button>
              <select
                value={signerProbeNet}
                onChange={(e) => setSignerProbeNet(e.target.value as 'nile' | 'mainnet')}
                className="px-2.5 py-2 rounded-xl border border-[#172C46]/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs font-mono"
              >
                <option value="nile">nile</option>
                <option value="mainnet">mainnet</option>
              </select>
              <button
                type="button"
                onClick={() => void handleTestSigner()}
                disabled={testingSigner}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#C6A66B] text-[#172C46] dark:text-[#C6A66B] text-xs font-bold hover:bg-[#C6A66B]/10 disabled:opacity-50 cursor-pointer"
              >
                {testingSigner ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wifi className="w-3.5 h-3.5" />}
                اختبار اتصال التوقيع
              </button>
            </div>

            {/* 7 Signer Verification Flags */}
            <div className="rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#172C46]/10 dark:border-white/10 p-3 space-y-1.5 text-[10px] font-mono" dir="ltr">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1">
                <div>SIGNER_PROVIDER_CONFIGURED: <strong>{String(signerProbe?.SIGNER_PROVIDER_CONFIGURED ?? getVaultKeyMeta('TRON_SIGNER_PROVIDER')?.status === 'CONFIGURED')}</strong></div>
                <div>SIGNER_ENDPOINT_CONFIGURED: <strong>{String(signerProbe?.SIGNER_ENDPOINT_CONFIGURED ?? (getVaultKeyMeta('TRON_SIGNER_ENDPOINT')?.status !== 'MISSING' && getVaultKeyMeta('TRON_SIGNER_ENDPOINT')?.status !== 'INVALID'))}</strong></div>
                <div>SIGNER_SECRET_CONFIGURED: <strong>{String(signerProbe?.SIGNER_SECRET_CONFIGURED ?? getVaultKeyMeta('TRON_SIGNER_SECRET')?.status === 'CONFIGURED')}</strong></div>
                <div>SIGNER_CONNECTION_STATUS: <strong>{signerProbe?.SIGNER_CONNECTION_STATUS || 'NOT_CONFIGURED'}</strong></div>
                <div>SIGNER_PUBLIC_KEY_VERIFIED: <strong>{String(signerProbe?.SIGNER_PUBLIC_KEY_VERIFIED ?? false)}</strong></div>
                <div>SIGNER_NETWORK_MATCH: <strong>{String(signerProbe?.SIGNER_NETWORK_MATCH ?? false)}</strong></div>
                <div>SIGNER_DISABLED: <strong>{String(signerProbe?.SIGNER_DISABLED ?? true)}</strong></div>
              </div>
              {signerProbe?.detailAr && (
                <div className="text-[11px] font-sans text-[#172C46]/80 dark:text-slate-300 pt-1 border-t border-[#172C46]/10" dir="rtl">
                  {signerProbe.detailAr}
                </div>
              )}
            </div>
          </form>
        </div>
      </div>

      {/* Quarantined TRON Integration Files Section — directly below Secure Key Vault */}
      <TronIntegrationFilesPanel onNotice={notify} />

      {/* Pending Withdrawals Queue */}
      <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-5 space-y-4">
        <h3 className="text-sm font-bold text-[#172C46] dark:text-white">طلبات السحب الخارجي</h3>
        {!summary?.withdrawals.length ? (
          <div className="text-xs text-[#172C46]/55 dark:text-slate-400 py-4 text-center">
            لا توجد طلبات سحب مسجلة حالياً.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead className="border-b border-[#172C46]/10 dark:border-white/10 text-[#172C46]/60 dark:text-slate-400">
                <tr>
                  <th className="py-2 px-2">المرجع</th>
                  <th className="py-2 px-2">المستخدم</th>
                  <th className="py-2 px-2">المبلغ</th>
                  <th className="py-2 px-2">عنوان المستلم</th>
                  <th className="py-2 px-2">الحالة</th>
                  <th className="py-2 px-2">إجراء</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#172C46]/5 dark:divide-white/5">
                {summary.withdrawals.map((w) => {
                  const st = mapCryptoStatusArabic(w.status);
                  const canAct = w.status === 'PENDING' || w.status === 'APPROVED';
                  return (
                    <tr key={w.id}>
                      <td className="py-2.5 px-2 font-mono-tabular">{w.referenceNumber}</td>
                      <td className="py-2.5 px-2">{w.userDisplayName || w.userId.slice(0, 8)}</td>
                      <td className="py-2.5 px-2 font-mono-tabular font-bold">{formatMicroToUsdt(w.amountMicro, true)} USDT</td>
                      <td className="py-2.5 px-2 font-mono-tabular">{maskTronAddress(w.destinationAddress)}</td>
                      <td className="py-2.5 px-2">{st.labelAr}</td>
                      <td className="py-2.5 px-2">
                        {canAct ? (
                          <div className="flex gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleWithdrawalAction(w.id, 'approve')}
                              className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-bold"
                            >
                              قبول وتنفيذ
                            </button>
                            <button
                              type="button"
                              onClick={() => handleWithdrawalAction(w.id, 'reject')}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-red-600 text-white text-[11px] font-bold"
                            >
                              <XCircle className="w-3 h-3" />
                              رفض
                            </button>
                          </div>
                        ) : w.txHash ? (
                          <a
                            href={getTronscanTxUrl(w.networkCode, w.txHash)}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-[#C6A66B] font-mono-tabular"
                          >
                            Tronscan <ExternalLink className="w-3 h-3" />
                          </a>
                        ) : (
                          '—'
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Searchable Transaction Log + Export CSV */}
      <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-bold text-[#172C46] dark:text-white">سجل معاملات USDT الكامل</h3>
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#C6A66B] text-[#172C46] dark:text-[#C6A66B] text-xs font-bold"
          >
            <Download className="w-4 h-4" />
            تصدير CSV
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 text-xs">
          <input
            value={txSearch}
            onChange={(e) => setTxSearch(e.target.value)}
            placeholder="بحث برقم المستخدم / العنوان / tx_hash"
            className="px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523]"
          />
          <select
            value={txStatus}
            onChange={(e) => setTxStatus(e.target.value)}
            className="px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523]"
          >
            <option value="ALL">جميع الحالات</option>
            <option value="PENDING">PENDING</option>
            <option value="APPROVED">APPROVED</option>
            <option value="PROCESSING">PROCESSING</option>
            <option value="BROADCASTED">BROADCASTED</option>
            <option value="CONFIRMING">CONFIRMING</option>
            <option value="COMPLETED">COMPLETED</option>
            <option value="FAILED">FAILED</option>
            <option value="REJECTED">REJECTED</option>
          </select>
          <input
            type="date"
            value={txFrom}
            onChange={(e) => setTxFrom(e.target.value)}
            className="px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523]"
          />
          <input
            type="date"
            value={txTo}
            onChange={(e) => setTxTo(e.target.value)}
            className="px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523]"
          />
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-right">
            <thead className="border-b border-[#172C46]/10 dark:border-white/10 text-[#172C46]/60 dark:text-slate-400">
              <tr>
                <th className="py-2 px-2">المرجع</th>
                <th className="py-2 px-2">المستخدم</th>
                <th className="py-2 px-2">النوع</th>
                <th className="py-2 px-2">المبلغ</th>
                <th className="py-2 px-2">الحالة</th>
                <th className="py-2 px-2">التاريخ</th>
                <th className="py-2 px-2">TX Hash</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#172C46]/5 dark:divide-white/5">
              {txRows.map((t) => (
                <tr key={t.id}>
                  <td className="py-2 px-2 font-mono-tabular">{t.referenceNumber}</td>
                  <td className="py-2 px-2 font-mono-tabular">{t.userId.slice(0, 10)}</td>
                  <td className="py-2 px-2">{t.txType}</td>
                  <td className="py-2 px-2 font-mono-tabular font-bold">{formatMicroToUsdt(t.amountMicro, true)}</td>
                  <td className="py-2 px-2">{mapCryptoStatusArabic(t.status).labelAr}</td>
                  <td className="py-2 px-2 font-mono-tabular">{new Date(t.createdAt).toLocaleString('ar-EG')}</td>
                  <td className="py-2 px-2 font-mono-tabular">
                    {t.txHash ? (
                      <a href={getTronscanTxUrl(t.networkCode, t.txHash)} target="_blank" rel="noreferrer" className="text-[#C6A66B] hover:underline">
                        {t.txHash.slice(0, 10)}...
                      </a>
                    ) : (
                      '—'
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
