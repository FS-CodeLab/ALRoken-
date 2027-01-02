import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  History,
  Loader2,
  QrCode,
  RefreshCw,
  ScanLine,
  Search,
  Share2,
  ShieldCheck,
} from 'lucide-react';
import { getAuthHeaders } from '../lib/firebase';
import { QrMatrixSvg } from './QrMatrix';
import { QrCameraScannerModal } from './QrCameraScannerModal';
import {
  formatMicroToUsdt,
  formatMicroToUsdtDisplay,
  getTronscanAddressUrl,
  getTronscanTxUrl,
  isValidTronAddressSyntaxOnly,
  mapCryptoStatusArabic,
  maskTronAddress,
  type CryptoTxLifecycleStatus,
  type TronNetworkCode,
} from '../lib/usdtUtils';
import type { CustomerAccountDoc } from '../lib/ruknService';

interface UsdtAccountPayload {
  id: string;
  userId: string;
  networkCode: TronNetworkCode;
  availableMicro: string;
  lockedMicro: string;
  accountStatus: 'ACTIVE' | 'FROZEN' | 'RESTRICTED' | 'CLOSED';
}

interface DepositAddressPayload {
  address: string;
  networkCode: TronNetworkCode;
  derivationReference: string;
  custodyProvider: string;
}

interface UsdtAccountResponse {
  ok: boolean;
  account: UsdtAccountPayload;
  depositAddress: DepositAddressPayload | null;
  custodyMode: 'WATCH_ONLY' | 'HOT_KEY_SIGNING' | 'UNCONFIGURED' | 'HD_WALLET_NOT_CONFIGURED';
  derivationError?: string;
  activeNetwork: TronNetworkCode;
  networkMeta: {
    labelAr: string;
    labelEn: string;
    tronscanBaseUrl: string;
    isTestnet: boolean;
  };
  tokenContractAddress: string;
  depositsEnabled: boolean;
  withdrawalsEnabled: boolean;
  internalTransfersEnabled: boolean;
  emergencyWithdrawalStop: boolean;
  requiredConfirmations: number;
  minDepositMicro: string;
  minWithdrawalMicro: string;
  maxWithdrawalMicro: string;
  dailyWithdrawalLimitMicro: string;
  networkFeeMicro: string;
  serviceFeeMicro: string;
  serviceFeeBps: number;
}

interface CryptoTxItem {
  id: string;
  referenceNumber: string;
  txType: 'DEPOSIT' | 'WITHDRAWAL' | 'INTERNAL_SENT' | 'INTERNAL_RECEIVED';
  networkCode: TronNetworkCode;
  amountMicro: string;
  networkFeeMicro: string;
  serviceFeeMicro: string;
  totalAmountMicro: string;
  status: CryptoTxLifecycleStatus;
  fromAddress?: string;
  toAddress?: string;
  txHash?: string;
  counterpartyLabel?: string;
  note?: string;
  failureReason?: string;
  confirmations: number;
  createdAt: string;
}

interface WithdrawalQuote {
  amountMicro: string;
  networkFeeMicro: string;
  serviceFeeMicro: string;
  totalDebitMicro: string;
  netReceiveMicro: string;
}

type UsdtSubView = 'receive' | 'withdraw' | 'internal' | 'history';

interface UsdtWalletPanelProps {
  uid: string;
  account: CustomerAccountDoc;
  isVerified: boolean;
  hideBalances?: boolean;
  lang: 'ar' | 'en';
  initialView?: UsdtSubView;
}

function makeIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${rand}`;
}

export const UsdtWalletPanel: React.FC<UsdtWalletPanelProps> = ({
  account,
  isVerified,
  hideBalances = false,
  initialView = 'receive',
}) => {
  const [subView, setSubView] = useState<UsdtSubView>(initialView);
  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; msg: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [meta, setMeta] = useState<UsdtAccountResponse | null>(null);
  const [txs, setTxs] = useState<CryptoTxItem[]>([]);
  const [notifications, setNotifications] = useState<Array<{
    id: string;
    titleAr: string;
    bodyAr: string;
    referenceNumber: string;
    amountFormatted: string;
    createdAtIso: string;
  }>>([]);
  const [historyFilter, setHistoryFilter] = useState<'ALL' | 'DEPOSIT' | 'INTERNAL' | 'WITHDRAWAL'>('ALL');

  // Withdraw state
  const [wdAddress, setWdAddress] = useState('');
  const [wdAddrValid, setWdAddrValid] = useState<boolean | null>(null);
  const [wdAmount, setWdAmount] = useState('');
  const [wdQuote, setWdQuote] = useState<WithdrawalQuote | null>(null);
  const [wdReviewOpen, setWdReviewOpen] = useState(false);
  const [wdIdemKey, setWdIdemKey] = useState('');
  const [wdSubmitting, setWdSubmitting] = useState(false);

  // Internal transfer state
  const [intQuery, setIntQuery] = useState('');
  const [intLookingUp, setIntLookingUp] = useState(false);
  const [intRecipient, setIntRecipient] = useState<{
    userId: string;
    displayName: string;
    accountNumberMasked: string;
    username: string;
  } | null>(null);
  const [intAmount, setIntAmount] = useState('');
  const [intNote, setIntNote] = useState('');
  const [intSubmitting, setIntSubmitting] = useState(false);

  // QR Scanner
  const [qrScanTarget, setQrScanTarget] = useState<'withdraw' | 'internal' | null>(null);

  const maskVal = (text: string) => (hideBalances ? '••••••' : text);

  const loadAccountAndHistory = useCallback(async () => {
    setLoading(true);
    try {
      const headers = await getAuthHeaders();
      const [accRes, txRes] = await Promise.all([
        fetch('/api/usdt/account', { headers }),
        fetch('/api/usdt/transactions', { headers }),
      ]);
      const accJson = (await accRes.json()) as UsdtAccountResponse & { error?: string };
      if (!accRes.ok || !accJson.ok) {
        throw new Error(accJson.error || 'تعذر تحميل حساب USDT');
      }
      setMeta(accJson);

      // Sync caller's real RUKN directory entry for internal USDT transfers
      fetch('/api/usdt/directory/sync', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          accountNumber: account.accountNumber,
          username: account.username,
          displayName: account.displayName,
          kycStatus: account.kycStatus,
        }),
      }).catch(() => undefined);

      if (txRes.ok) {
        const txJson = (await txRes.json()) as { ok?: boolean; transactions?: CryptoTxItem[] };
        setTxs(Array.isArray(txJson.transactions) ? txJson.transactions : []);
      }

      fetch('/api/usdt/notifications', { headers })
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { ok?: boolean; notifications?: typeof notifications } | null) => {
          if (d?.ok && Array.isArray(d.notifications)) {
            setNotifications(d.notifications);
          }
        })
        .catch(() => undefined);
    } catch (err) {
      setNotice({
        ok: false,
        msg: err instanceof Error ? err.message : 'تعذر الاتصال بخدمة USDT',
      });
    } finally {
      setLoading(false);
    }
  }, [account.accountNumber, account.displayName, account.kycStatus, account.username]);

  useEffect(() => {
    loadAccountAndHistory();
  }, [loadAccountAndHistory]);

  const handleCopy = async (val: string, key: string, label: string) => {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedKey(key);
      setNotice({ ok: true, msg: `تم نسخ ${label}` });
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      setNotice({ ok: false, msg: 'تعذر النسخ التلقائي — يرجى النسخ يدوياً' });
    }
  };

  const handleShareAddress = async (addr: string) => {
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: 'عنوان استقبال USDT (TRC20) - محفظة الركن',
          text: `USDT TRC20 (${meta?.activeNetwork}): ${addr}`,
        });
        return;
      } catch {
        // User cancelled or share unsupported — fallback copy
      }
    }
    await handleCopy(addr, 'addr-share', 'عنوان USDT');
  };

  const handleScanDeposits = async () => {
    setScanning(true);
    setNotice(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/usdt/deposits/scan', { method: 'POST', headers });
      const json = (await res.json()) as {
        ok?: boolean;
        creditedCount?: number;
        confirmingCount?: number;
        errors?: string[];
        error?: string;
      };
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'تعذر فحص الإيداعات على الشبكة');
      }
      if ((json.creditedCount || 0) > 0) {
        setNotice({ ok: true, msg: `تم قيد ${json.creditedCount} إيداع USDT مؤكد بنجاح.` });
      } else if ((json.confirmingCount || 0) > 0) {
        setNotice({ ok: true, msg: `يوجد ${json.confirmingCount} إيداع بانتظار اكتمال تأكيدات الشبكة.` });
      } else if (json.errors && json.errors.length > 0) {
        setNotice({ ok: false, msg: json.errors[0] });
      } else {
        setNotice({ ok: true, msg: 'تم الفحص المباشر على TRON — لا توجد إيداعات جديدة حالياً.' });
      }
      await loadAccountAndHistory();
    } catch (err) {
      setNotice({ ok: false, msg: err instanceof Error ? err.message : 'فشل الفحص' });
    } finally {
      setScanning(false);
    }
  };

  // Validate TRON address via backend real Base58Check verifier
  useEffect(() => {
    const trimmed = wdAddress.trim();
    if (!trimmed) {
      setWdAddrValid(null);
      return;
    }
    if (!isValidTronAddressSyntaxOnly(trimmed)) {
      setWdAddrValid(false);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const headers = await getAuthHeaders();
        const res = await fetch('/api/usdt/validate-address', {
          method: 'POST',
          headers,
          body: JSON.stringify({ address: trimmed }),
        });
        const json = (await res.json()) as { valid?: boolean };
        setWdAddrValid(Boolean(json.valid));
      } catch {
        setWdAddrValid(null);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [wdAddress]);

  const handleOpenWithdrawReview = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    if (!wdAddrValid) {
      setNotice({ ok: false, msg: 'يرجى إدخال عنوان TRON TRC20 صحيح يجتاز فحص Base58Check.' });
      return;
    }
    if (!wdAmount.trim()) {
      setNotice({ ok: false, msg: 'يرجى إدخال مبلغ السحب.' });
      return;
    }
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/usdt/withdrawals/quote', {
        method: 'POST',
        headers,
        body: JSON.stringify({ amountUsdt: wdAmount.trim() }),
      });
      const json = (await res.json()) as { ok?: boolean; quote?: WithdrawalQuote; error?: string };
      if (!res.ok || !json.ok || !json.quote) {
        throw new Error(json.error || 'تعذر احتساب رسوم السحب');
      }
      setWdQuote(json.quote);
      setWdIdemKey(makeIdempotencyKey('wd'));
      setWdReviewOpen(true);
    } catch (err) {
      setNotice({ ok: false, msg: err instanceof Error ? err.message : 'تعذر مراجعة السحب' });
    }
  };

  const handleConfirmWithdraw = async () => {
    if (!wdIdemKey) return;
    setWdSubmitting(true);
    setNotice(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/usdt/withdrawals', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          destinationAddress: wdAddress.trim(),
          amountUsdt: wdAmount.trim(),
          idempotencyKey: wdIdemKey,
          userDisplayName: account.displayName,
          kycVerified: isVerified,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; withdrawal?: { referenceNumber: string; status: string }; error?: string };
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'فشل إنشاء طلب السحب');
      }
      setNotice({
        ok: true,
        msg: `تم حجز المبلغ وإنشاء طلب السحب (${json.withdrawal?.referenceNumber}) بحالة: ${json.withdrawal?.status}`,
      });
      setWdReviewOpen(false);
      setWdAddress('');
      setWdAmount('');
      setWdQuote(null);
      setSubView('history');
      await loadAccountAndHistory();
    } catch (err) {
      setNotice({ ok: false, msg: err instanceof Error ? err.message : 'فشل تنفيذ السحب' });
    } finally {
      setWdSubmitting(false);
    }
  };

  const handleLookupRecipient = async () => {
    setIntLookingUp(true);
    setIntRecipient(null);
    setNotice(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/usdt/internal/lookup', {
        method: 'POST',
        headers,
        body: JSON.stringify({ query: intQuery.trim() }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        recipient?: {
          userId: string;
          displayName: string;
          accountNumberMasked: string;
          username: string;
        };
        error?: string;
      };
      if (!res.ok || !json.ok || !json.recipient) {
        throw new Error(json.error || 'لم يتم العثور على المستلم');
      }
      setIntRecipient(json.recipient);
    } catch (err) {
      setNotice({ ok: false, msg: err instanceof Error ? err.message : 'تعذر البحث عن المستلم' });
    } finally {
      setIntLookingUp(false);
    }
  };

  const handleSubmitInternalTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!intRecipient) {
      setNotice({ ok: false, msg: 'يرجى التحقق من المستلم أولاً.' });
      return;
    }
    setIntSubmitting(true);
    setNotice(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/usdt/internal/transfer', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          recipientUserId: intRecipient.userId,
          recipientDisplayName: intRecipient.displayName,
          senderDisplayName: account.displayName,
          amountUsdt: intAmount.trim(),
          idempotencyKey: makeIdempotencyKey('uit'),
          note: intNote.trim(),
        }),
      });
      const json = (await res.json()) as { ok?: boolean; tx?: { referenceNumber: string }; error?: string };
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'فشل التحويل الداخلي');
      }
      setNotice({
        ok: true,
        msg: `تم إرسال ${intAmount.trim()} USDT داخلياً بنجاح (مرجع: ${json.tx?.referenceNumber}) دون رسوم شبكة.`,
      });
      setIntAmount('');
      setIntNote('');
      setIntRecipient(null);
      setIntQuery('');
      setSubView('history');
      await loadAccountAndHistory();
    } catch (err) {
      setNotice({ ok: false, msg: err instanceof Error ? err.message : 'فشل التحويل الداخلي' });
    } finally {
      setIntSubmitting(false);
    }
  };

  const availMicro = BigInt(meta?.account.availableMicro || '0');
  const lockedMicro = BigInt(meta?.account.lockedMicro || '0');
  const totalMicro = availMicro + lockedMicro;

  return (
    <div className="space-y-6 animate-rukn-enter">
      {/* USDT TRC20 Balance Hero Card */}
      <div className="rounded-2xl bg-gradient-to-br from-[#0F1E32] via-[#172C46] to-[#1D395C] text-white p-6 md:p-7 border border-[#C6A66B]/35 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs text-[#C6A66B] font-bold">
              <span>USDT · TRON TRC20</span>
              <span className="px-2 py-0.5 rounded-full bg-white/10 text-[10px] font-mono-tabular">
                {meta?.networkMeta.isTestnet ? 'NILE TESTNET' : 'MAINNET'}
              </span>
            </div>
            <div className="text-3xl md:text-4xl font-bold font-mono-tabular mt-2">
              {loading ? '...' : `${maskVal(formatMicroToUsdtDisplay(totalMicro))} USDT`}
            </div>
            <div className="text-[11px] text-slate-300 mt-1.5 font-mono-tabular break-all">
              العقد المعتمد: {meta?.tokenContractAddress || '—'}
            </div>
          </div>

          <button
            type="button"
            onClick={handleScanDeposits}
            disabled={scanning || loading}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-[#C6A66B]/40 text-xs font-semibold text-white transition-colors disabled:opacity-50"
          >
            {scanning ? <Loader2 className="w-4 h-4 animate-spin text-[#C6A66B]" /> : <RefreshCw className="w-4 h-4 text-[#C6A66B]" />}
            <span>فحص الإيداعات</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-6 pt-5 border-t border-white/10 text-xs">
          <div className="bg-white/5 rounded-xl p-3.5">
            <div className="text-slate-300 mb-1">الرصيد المتاح (Available)</div>
            <div className="font-mono-tabular text-lg font-bold text-emerald-300">
              {maskVal(formatMicroToUsdtDisplay(availMicro))} USDT
            </div>
          </div>
          <div className="bg-white/5 rounded-xl p-3.5">
            <div className="text-slate-300 mb-1">الرصيد المحجوز (Locked)</div>
            <div className="font-mono-tabular text-lg font-bold text-[#C6A66B]">
              {maskVal(formatMicroToUsdtDisplay(lockedMicro))} USDT
            </div>
          </div>
          <div className="bg-white/5 rounded-xl p-3.5">
            <div className="text-slate-300 mb-1">حالة الحساب</div>
            <div className="font-bold text-sm text-white flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              <span>{meta?.account.accountStatus || 'ACTIVE'}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Sub-navigation matching existing RUKN buttons */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        {[
          { id: 'receive' as const, label: 'استقبال وإيداع USDT', icon: ArrowDownLeft },
          { id: 'withdraw' as const, label: 'سحب خارجي TRC20', icon: ArrowUpRight },
          { id: 'internal' as const, label: 'تحويل داخلي مجاني', icon: ArrowLeftRight },
          { id: 'history' as const, label: 'سجل المعاملات', icon: History },
        ].map((item) => {
          const Icon = item.icon;
          const active = subView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setSubView(item.id)}
              className={`flex items-center justify-center gap-2 px-3 py-3 rounded-xl text-xs font-bold transition-colors border ${
                active
                  ? 'bg-[#172C46] text-white border-[#172C46]'
                  : 'bg-white dark:bg-[#122238] text-[#172C46] dark:text-slate-200 border-[#172C46]/15 dark:border-white/10 hover:border-[#C6A66B]'
              }`}
            >
              <Icon className={`w-4 h-4 ${active ? 'text-[#C6A66B]' : 'text-[#C6A66B]'}`} />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {notice && (
        <div
          className={`p-3.5 rounded-xl text-xs font-medium flex items-center justify-between gap-3 border ${
            notice.ok
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-800 dark:text-emerald-200'
              : 'bg-red-500/10 border-red-500/30 text-red-700 dark:text-red-300'
          }`}
        >
          <span>{notice.msg}</span>
          <button type="button" onClick={() => setNotice(null)} className="text-xs underline opacity-75">
            إغلاق
          </button>
        </div>
      )}

      {/* RECEIVE / DEPOSIT VIEW */}
      {subView === 'receive' && (
        <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-[#172C46] dark:text-white flex items-center gap-2">
                <QrCode className="w-5 h-5 text-[#C6A66B]" />
                عنوان إيداع USDT عبر شبكة TRON TRC20
              </h3>
              <p className="text-xs text-[#172C46]/65 dark:text-slate-400 mt-1">
                {meta?.networkMeta.labelAr} · يتطلب {meta?.requiredConfirmations ?? 19} تأكيداً على الشبكة قبل إضافة الرصيد.
              </p>
            </div>
            <span className="px-3 py-1 rounded-full bg-[#C6A66B]/15 text-[#172C46] dark:text-[#C6A66B] text-xs font-bold font-mono-tabular">
              TRC20 · 6 Decimals
            </span>
          </div>

          <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-900 dark:text-amber-200 text-xs flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-300" />
            <div>
              <strong>تحذير مهم:</strong> أرسل فقط عملة <strong>USDT</strong> على شبكة <strong>TRON (TRC20)</strong>.
              الإرسال على أي شبكة أخرى (ERC20 / BEP20 / Polygon) أو عملة مختلفة قد يؤدي إلى فقدان الأموال نهائياً.
            </div>
          </div>

          {/* 5 Top-Up Lifecycle Statuses */}
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            {[
              { en: 'Waiting for Deposit', ar: 'بانتظار الإيداع' },
              { en: 'Confirming', ar: 'جاري التأكيد' },
              { en: 'Completed', ar: 'مكتمل' },
              { en: 'Rejected', ar: 'مرفوض' },
              { en: 'Expired', ar: 'منتهي' },
            ].map((s) => (
              <span
                key={s.en}
                className="px-2.5 py-1 rounded-lg bg-[#F8F7F3] dark:bg-white/5 border border-[#172C46]/10 dark:border-white/10 text-[#172C46]/80 dark:text-slate-300 font-semibold"
              >
                {s.ar} · {s.en}
              </span>
            ))}
          </div>

          {notifications.length > 0 && (
            <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-700/40 p-3.5 space-y-2">
              <div className="text-xs font-bold text-emerald-900 dark:text-emerald-200">
                إشعارات استلام رصيد USDT من الحساب المؤسسي ({notifications.length})
              </div>
              {notifications.slice(0, 3).map((n) => (
                <div key={n.id} className="text-xs text-emerald-800 dark:text-emerald-300 border-t border-emerald-200/60 pt-1.5 first:border-t-0 first:pt-0">
                  <div className="font-bold">{n.titleAr} (+{n.amountFormatted} USDT)</div>
                  <div className="text-[11px] opacity-90">{n.bodyAr}</div>
                </div>
              ))}
            </div>
          )}

          {meta?.depositAddress ? (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 items-center">
              <div className="flex flex-col items-center justify-center gap-2">
                <QrMatrixSvg value={meta.depositAddress.address} size={172} />
                <span className="text-[11px] font-mono-tabular text-[#172C46]/65 dark:text-slate-400">
                  {maskTronAddress(meta.depositAddress.address)}
                </span>
              </div>

              <div className="md:col-span-2 space-y-4">
                <div className="p-4 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#172C46]/10 dark:border-white/10">
                  <div className="text-[11px] text-[#172C46]/65 dark:text-slate-400 mb-1">
                    عنوان محفظتك الخاص والثابت (TRC20)
                  </div>
                  <div className="font-mono-tabular text-sm font-bold text-[#172C46] dark:text-white break-all select-all">
                    {meta.depositAddress.address}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="p-3 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523]">
                    <div className="text-[#172C46]/60 dark:text-slate-400">الشبكة المعتمدة</div>
                    <div className="font-bold text-[#172C46] dark:text-white mt-0.5">
                      {meta.networkMeta.labelEn}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523]">
                    <div className="text-[#172C46]/60 dark:text-slate-400">الحد الأدنى للإيداع</div>
                    <div className="font-bold font-mono-tabular text-[#172C46] dark:text-white mt-0.5">
                      {formatMicroToUsdtDisplay(meta.minDepositMicro)} USDT
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2.5">
                  <button
                    type="button"
                    onClick={() => handleCopy(meta.depositAddress!.address, 'dep-addr', 'عنوان الإيداع')}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#172C46] text-white text-xs font-bold hover:bg-[#1f3b5c]"
                  >
                    {copiedKey === 'dep-addr' ? <Check className="w-4 h-4 text-emerald-300" /> : <Copy className="w-4 h-4 text-[#C6A66B]" />}
                    نسخ العنوان
                  </button>
                  <button
                    type="button"
                    onClick={() => handleShareAddress(meta.depositAddress!.address)}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-[#C6A66B] text-[#172C46] dark:text-[#C6A66B] text-xs font-bold hover:bg-[#C6A66B]/10"
                  >
                    <Share2 className="w-4 h-4" />
                    مشاركة العنوان
                  </button>
                  <a
                    href={getTronscanAddressUrl(meta.activeNetwork, meta.depositAddress.address)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 text-xs font-semibold text-[#172C46] dark:text-slate-200 hover:border-[#C6A66B]"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    عرض في Tronscan
                  </a>
                </div>
              </div>
            </div>
          ) : (
            <div className="p-5 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#172C46]/10 dark:border-white/10 text-xs space-y-2">
              <div className="font-bold text-[#172C46] dark:text-white">
                توليد عنوان الإيداع الخاص بك ينتظر ضبط مفتاح الاشتقاق على الخادم
              </div>
              <p className="text-[#172C46]/70 dark:text-slate-300 leading-relaxed">
                {meta?.derivationError ||
                  'بمجرد إضافة مفتاح المراقبة العام (TRON_HD_XPUB) أو عبارة الاسترداد في الخزينة الآمنة للإدارة، سيتم إصدار عنوان TRC20 مستقل وثابت لحسابك فوراً دون الحاجة لأي خطوات إضافية.'}
              </p>
            </div>
          )}
        </div>
      )}

      {/* EXTERNAL WITHDRAWAL VIEW */}
      {subView === 'withdraw' && (
        <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-5">
          <div>
            <h3 className="text-base font-bold text-[#172C46] dark:text-white flex items-center gap-2">
              <ArrowUpRight className="w-5 h-5 text-[#C6A66B]" />
              سحب USDT خارجي (TRON TRC20)
            </h3>
            <p className="text-xs text-[#172C46]/65 dark:text-slate-400 mt-1">
              السحب الفوري والتلقائي إلى أي محفظة TRON TRC20 متوافقة بعد اجتياز الفحوص الأمنية والسيولة والحدود. يتم التوقيع والبث عبر خدمة التوقيع الآمنة على الخادم فقط دون انتظار موافقة يدوية للعمليات الاعتيادية.
            </p>
          </div>

          {!meta?.withdrawalsEnabled && (
            <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-900 dark:text-amber-200 text-xs">
              {meta?.emergencyWithdrawalStop
                ? 'تم تفعيل الإيقاف الطارئ للسحوبات الخارجية. تم إيقاف قبول وإرسال الطلبات الجديدة مع استمرار مراقبة العمليات المبثوثة على الشبكة.'
                : 'السحب الخارجي بعملة USDT غير مفعّل حالياً من لوحة الإدارة.'}
            </div>
          )}

          {!wdReviewOpen ? (
            <form onSubmit={handleOpenWithdrawReview} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[#172C46] dark:text-slate-200 mb-1.5">
                  عنوان المستلم (TRON TRC20)
                </label>
                <div className="flex gap-2">
                  <input
                    value={wdAddress}
                    onChange={(e) => setWdAddress(e.target.value)}
                    placeholder="T..."
                    dir="ltr"
                    className="flex-1 px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm font-mono-tabular"
                  />
                  <button
                    type="button"
                    onClick={() => setQrScanTarget('withdraw')}
                    className="px-3.5 py-2.5 rounded-xl bg-[#172C46] text-white hover:bg-[#1f3b5c] flex items-center gap-1.5 text-xs font-semibold shrink-0"
                  >
                    <ScanLine className="w-4 h-4 text-[#C6A66B]" />
                    <span>مسح QR</span>
                  </button>
                </div>
                {wdAddrValid === true && (
                  <div className="text-[11px] text-emerald-600 dark:text-emerald-400 mt-1 flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    عنوان TRON صالح (اجتاز التحقق من Base58Check).
                  </div>
                )}
                {wdAddrValid === false && (
                  <div className="text-[11px] text-red-600 dark:text-red-400 mt-1">
                    عنوان غير صالح — تأكد من العنوان بالكامل وأنه يبدأ بـ T على شبكة TRC20.
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-[#172C46] dark:text-slate-200 mb-1.5">
                    المبلغ المراد سحبه (USDT)
                  </label>
                  <input
                    value={wdAmount}
                    onChange={(e) => setWdAmount(e.target.value)}
                    placeholder="25.00"
                    dir="ltr"
                    inputMode="decimal"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm font-mono-tabular"
                  />
                </div>
                <div className="p-3 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] text-xs space-y-1">
                  <div className="flex justify-between">
                    <span className="text-[#172C46]/60 dark:text-slate-400">رسوم الشبكة:</span>
                    <span className="font-mono-tabular font-semibold">
                      {formatMicroToUsdt(meta?.networkFeeMicro || '0', true)} USDT
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#172C46]/60 dark:text-slate-400">رسوم خدمة الركن:</span>
                    <span className="font-mono-tabular font-semibold">
                      {formatMicroToUsdt(meta?.serviceFeeMicro || '0', true)} USDT
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#172C46]/60 dark:text-slate-400">الحد الأدنى / الأعلى:</span>
                    <span className="font-mono-tabular">
                      {formatMicroToUsdt(meta?.minWithdrawalMicro || '0', true)} - {formatMicroToUsdt(meta?.maxWithdrawalMicro || '0', true)}
                    </span>
                  </div>
                </div>
              </div>

              <button
                type="submit"
                disabled={!meta?.withdrawalsEnabled || !isVerified}
                className="w-full py-3 rounded-xl bg-[#172C46] text-white text-sm font-bold hover:bg-[#1f3b5c] disabled:opacity-45"
              >
                مراجعة طلب السحب
              </button>
            </form>
          ) : (
            <div className="p-5 rounded-2xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#C6A66B]/40 space-y-4">
              <h4 className="text-sm font-bold text-[#172C46] dark:text-white">
                تأكيد تفاصيل السحب الخارجي (مراجعة نهائية)
              </h4>
              <div className="space-y-2 text-xs">
                <div className="flex justify-between gap-2">
                  <span className="text-[#172C46]/60 dark:text-slate-400">الشبكة:</span>
                  <span className="font-bold font-mono-tabular">TRON TRC20</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#172C46]/60 dark:text-slate-400">العنوان:</span>
                  <span className="font-mono-tabular font-bold break-all text-left" dir="ltr">
                    {wdAddress.trim()}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#172C46]/60 dark:text-slate-400">صافي المبلغ المستلم:</span>
                  <span className="font-mono-tabular font-bold text-emerald-700 dark:text-emerald-300">
                    {formatMicroToUsdt(wdQuote?.netReceiveMicro || '0')} USDT
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#172C46]/60 dark:text-slate-400">رسوم الشبكة:</span>
                  <span className="font-mono-tabular">
                    {formatMicroToUsdt(wdQuote?.networkFeeMicro || '0')} USDT
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#172C46]/60 dark:text-slate-400">رسوم خدمة الركن:</span>
                  <span className="font-mono-tabular">
                    {formatMicroToUsdt(wdQuote?.serviceFeeMicro || '0')} USDT
                  </span>
                </div>
                <div className="flex justify-between gap-2 pt-2 border-t border-[#172C46]/10 dark:border-white/10 text-sm">
                  <span className="font-bold">إجمالي الخصم (سيُحجز فوراً):</span>
                  <span className="font-mono-tabular font-extrabold text-[#172C46] dark:text-[#C6A66B]">
                    {formatMicroToUsdt(wdQuote?.totalDebitMicro || '0')} USDT
                  </span>
                </div>
              </div>
              <div className="flex gap-2.5">
                <button
                  type="button"
                  onClick={handleConfirmWithdraw}
                  disabled={wdSubmitting}
                  className="flex-1 py-2.5 rounded-xl bg-[#172C46] text-white text-xs font-bold hover:bg-[#1f3b5c] disabled:opacity-50"
                >
                  {wdSubmitting ? 'جاري التنفيذ...' : 'تأكيد وإرسال طلب السحب'}
                </button>
                <button
                  type="button"
                  onClick={() => setWdReviewOpen(false)}
                  disabled={wdSubmitting}
                  className="px-4 py-2.5 rounded-xl border border-[#172C46]/20 dark:border-white/20 text-xs font-semibold"
                >
                  تعديل
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* INTERNAL TRANSFER VIEW */}
      {subView === 'internal' && (
        <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-5">
          <div>
            <h3 className="text-base font-bold text-[#172C46] dark:text-white flex items-center gap-2">
              <ArrowLeftRight className="w-5 h-5 text-[#C6A66B]" />
              إرسال USDT داخلياً بين مستخدمي الركن
            </h3>
            <p className="text-xs text-[#172C46]/65 dark:text-slate-400 mt-1">
              تحويل فوري ومجاني بالكامل (رسوم شبكة: 0.00 USDT) يُقيد بقيد محاسبي مزدوج متوازن.
            </p>
          </div>

          <div className="flex gap-2">
            <input
              value={intQuery}
              onChange={(e) => setIntQuery(e.target.value)}
              placeholder="رقم الحساب، رقم الهاتف، اسم المستخدم، أو عنوان TRC20"
              className="flex-1 px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm"
            />
            <button
              type="button"
              onClick={() => setQrScanTarget('internal')}
              className="px-3 py-2.5 rounded-xl border border-[#C6A66B] text-[#172C46] dark:text-[#C6A66B] text-xs font-bold flex items-center gap-1.5"
            >
              <ScanLine className="w-4 h-4" />
              QR
            </button>
            <button
              type="button"
              onClick={handleLookupRecipient}
              disabled={intLookingUp || !intQuery.trim()}
              className="px-4 py-2.5 rounded-xl bg-[#172C46] text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
            >
              <Search className="w-4 h-4 text-[#C6A66B]" />
              بحث
            </button>
          </div>

          {intRecipient && (
            <form onSubmit={handleSubmitInternalTransfer} className="p-4 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-emerald-500/30 space-y-4">
              <div className="flex items-center justify-between text-xs">
                <div>
                  <div className="text-emerald-700 dark:text-emerald-300 font-semibold">تم التحقق من المستلم</div>
                  <div className="font-bold text-sm text-[#172C46] dark:text-white mt-0.5">
                    {intRecipient.displayName}
                  </div>
                </div>
                <div className="font-mono-tabular text-[#172C46]/70 dark:text-slate-300">
                  {intRecipient.accountNumberMasked}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  value={intAmount}
                  onChange={(e) => setIntAmount(e.target.value)}
                  placeholder="المبلغ بـ USDT"
                  dir="ltr"
                  inputMode="decimal"
                  className="px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-white dark:bg-[#122238] text-sm font-mono-tabular"
                />
                <input
                  value={intNote}
                  onChange={(e) => setIntNote(e.target.value)}
                  placeholder="ملاحظة (اختياري)"
                  className="px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-white dark:bg-[#122238] text-sm"
                />
              </div>

              <div className="flex items-center justify-between text-xs text-[#172C46]/70 dark:text-slate-300">
                <span>رسوم التحويل الداخلي:</span>
                <span className="font-mono-tabular font-bold text-emerald-600 dark:text-emerald-400">0.00 USDT</span>
              </div>

              <button
                type="submit"
                disabled={intSubmitting || !intAmount.trim()}
                className="w-full py-2.5 rounded-xl bg-[#172C46] text-white text-xs font-bold hover:bg-[#1f3b5c] disabled:opacity-50"
              >
                {intSubmitting ? 'جاري التحويل...' : 'تأكيد التحويل الداخلي الفوري'}
              </button>
            </form>
          )}
        </div>
      )}

      {/* HISTORY VIEW */}
      {subView === 'history' && (
        <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold text-[#172C46] dark:text-white flex items-center gap-2">
              <History className="w-5 h-5 text-[#C6A66B]" />
              سجل معاملات USDT (TRC20)
            </h3>
            <button
              type="button"
              onClick={loadAccountAndHistory}
              className="text-xs font-semibold text-[#172C46] dark:text-[#C6A66B] inline-flex items-center gap-1"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              تحديث
            </button>
          </div>

          {/* Separate External Deposits, Internal Transfers & External Withdrawals */}
          <div className="flex flex-wrap gap-2">
            {(
              [
                ['ALL', 'جميع العمليات'],
                ['DEPOSIT', 'شحن خارجي (USDT Top-Up)'],
                ['INTERNAL', 'صرف وشحن داخلي (الركن)'],
                ['WITHDRAWAL', 'سحب خارجي (TRC20)'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setHistoryFilter(key)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                  historyFilter === key
                    ? 'bg-[#172C46] text-[#E8D5B0]'
                    : 'bg-[#F8F7F3] dark:bg-white/5 text-[#172C46]/70 dark:text-slate-300 hover:bg-[#172C46]/10'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {(() => {
            const visibleTxs = txs.filter((tx) => {
              if (historyFilter === 'DEPOSIT') return tx.txType === 'DEPOSIT';
              if (historyFilter === 'WITHDRAWAL') return tx.txType === 'WITHDRAWAL';
              if (historyFilter === 'INTERNAL') {
                return tx.txType === 'INTERNAL_SENT' || tx.txType === 'INTERNAL_RECEIVED';
              }
              return true;
            });
            return visibleTxs.length === 0 ? (
            <div className="text-center py-10 text-xs text-[#172C46]/55 dark:text-slate-400">
              لا توجد معاملات USDT مطابقة لهذا التصنيف بعد.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="text-[#172C46]/60 dark:text-slate-400 border-b border-[#172C46]/10 dark:border-white/10">
                  <tr>
                    <th className="py-2.5 px-2">العملية</th>
                    <th className="py-2.5 px-2">المبلغ</th>
                    <th className="py-2.5 px-2">الرسوم</th>
                    <th className="py-2.5 px-2">الشبكة</th>
                    <th className="py-2.5 px-2">الحالة</th>
                    <th className="py-2.5 px-2">التاريخ</th>
                    <th className="py-2.5 px-2">TX Hash / Tronscan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#172C46]/5 dark:divide-white/5">
                  {visibleTxs.map((tx) => {
                    const st = mapCryptoStatusArabic(tx.status);
                    const totalFee = BigInt(tx.networkFeeMicro || '0') + BigInt(tx.serviceFeeMicro || '0');
                    const incoming = tx.txType === 'DEPOSIT' || tx.txType === 'INTERNAL_RECEIVED';
                    const typeLabel =
                      tx.txType === 'DEPOSIT'
                        ? 'إيداع خارجي'
                        : tx.txType === 'WITHDRAWAL'
                        ? 'سحب خارجي'
                        : tx.txType === 'INTERNAL_SENT'
                        ? `تحويل إلى ${tx.counterpartyLabel || 'مستخدم'}`
                        : `استلام من ${tx.counterpartyLabel || 'مستخدم'}`;
                    return (
                      <tr key={tx.id}>
                        <td className="py-3 px-2 font-semibold text-[#172C46] dark:text-white whitespace-nowrap">
                          {typeLabel}
                          <div className="text-[10px] font-mono-tabular text-[#172C46]/50 dark:text-slate-400">
                            {tx.referenceNumber}
                          </div>
                        </td>
                        <td className={`py-3 px-2 font-mono-tabular font-bold whitespace-nowrap ${incoming ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                          {incoming ? '+' : '-'}{formatMicroToUsdt(tx.amountMicro, true)} USDT
                        </td>
                        <td className="py-3 px-2 font-mono-tabular whitespace-nowrap">
                          {formatMicroToUsdt(totalFee, true)}
                        </td>
                        <td className="py-3 px-2 font-mono-tabular whitespace-nowrap">
                          {tx.networkCode === 'TRON_MAINNET' ? 'TRC20' : 'NILE'}
                        </td>
                        <td className="py-3 px-2 whitespace-nowrap">
                          <span className="px-2 py-0.5 rounded-full bg-[#172C46]/10 dark:bg-white/10 text-[11px] font-semibold">
                            {st.labelAr}
                          </span>
                        </td>
                        <td className="py-3 px-2 font-mono-tabular whitespace-nowrap text-[#172C46]/70 dark:text-slate-300">
                          {new Date(tx.createdAt).toLocaleString('ar-EG')}
                        </td>
                        <td className="py-3 px-2 font-mono-tabular whitespace-nowrap">
                          {tx.txHash ? (
                            <a
                              href={getTronscanTxUrl(tx.networkCode, tx.txHash)}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-[#C6A66B] hover:underline"
                            >
                              {tx.txHash.slice(0, 8)}...
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          ) : (
                            <span className="opacity-45">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          );
          })()}
        </div>
      )}

      <QrCameraScannerModal
        open={qrScanTarget !== null}
        title={qrScanTarget === 'withdraw' ? 'مسح عنوان TRON TRC20' : 'مسح رمز حساب المستلم'}
        subtitle="وجّه الكاميرا نحو رمز QR الخاص بمحفظة المستلم"
        onClose={() => setQrScanTarget(null)}
        onDetected={(parsed) => {
          const val = (parsed.raw || parsed.accountNumber || parsed.walletNumber || '').trim();
          if (qrScanTarget === 'withdraw') {
            setWdAddress(val);
          } else if (qrScanTarget === 'internal') {
            setIntQuery(parsed.accountNumber || val);
          }
          setQrScanTarget(null);
        }}
      />
    </div>
  );
};
