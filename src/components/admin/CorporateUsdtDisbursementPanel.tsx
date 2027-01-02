import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Coins,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  Wallet,
  XCircle,
} from 'lucide-react';
import { getAuthHeaders } from '../../lib/firebase';
import { formatMicroToUsdt } from '../../lib/usdtUtils';

type Mode = 'disbursement' | 'direct_topup';

type CategoryKey =
  | 'CITIZEN_TOPUP'
  | 'EMPLOYEE_TOPUP'
  | 'MERCHANT_TOPUP'
  | 'COMPENSATION'
  | 'FINANCIAL_ASSISTANCE'
  | 'BONUS'
  | 'APPROVED_CORRECTION';

const CATEGORY_LABELS: Record<CategoryKey, string> = {
  CITIZEN_TOPUP: 'شحن رصيد مواطن',
  EMPLOYEE_TOPUP: 'شحن رصيد موظف',
  MERCHANT_TOPUP: 'شحن رصيد تاجر',
  COMPENSATION: 'شحن تعويض',
  FINANCIAL_ASSISTANCE: 'شحن مساعدة مالية',
  BONUS: 'شحن مكافأة',
  APPROVED_CORRECTION: 'تصحيح مالي معتمد',
};

interface UserCandidate {
  userId: string;
  displayName: string;
  accountNumber: string;
  username: string;
  phoneMasked: string;
  kycStatus: string;
  accountStatus: string;
  availableMicro: string;
  lockedMicro: string;
  depositAddress: string | null;
}

interface UsdtDisbRecord {
  id: string;
  referenceNumber: string;
  flowKind: 'CORPORATE_DISBURSEMENT' | 'ADMIN_DIRECT_TOPUP';
  operationType: CategoryKey;
  recipientUserId: string;
  recipientName: string;
  recipientPhoneMasked: string;
  recipientAccountNumber: string;
  amountMicro: string;
  feeMicro: string;
  netAmountMicro: string;
  fundingAccountCode: string;
  programName?: string;
  reason: string;
  proofReference?: string;
  internalNotes?: string;
  requiresDualApproval: boolean;
  status: 'PENDING_APPROVAL' | 'EXECUTED' | 'REJECTED' | 'REVERSED';
  balanceBeforeMicro?: string;
  balanceAfterMicro?: string;
  makerEmail: string;
  checkerEmail?: string;
  rejectionReason?: string;
  createdAtIso: string;
  executedAtIso?: string;
}

interface OverviewPayload {
  actorRole: string;
  canApprove: boolean;
  isReadOnly: boolean;
  dualApprovalThresholdMicro: string;
  dualApprovalThresholdFormatted: string;
  corporateUsdt: {
    fundingAccountCode: string;
    availableMicro: string;
    lockedMicro: string;
    availableFormatted: string;
    lockedFormatted: string;
    totalDisbursedFormatted: string;
  };
  counts: { pending: number; executed: number; rejected: number; reversed: number };
  usdtPrograms: Array<{ id: string; code: string; titleAr: string; status: string }>;
  requests: UsdtDisbRecord[];
}

function makeIdemKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${rand}`;
}

export function CorporateUsdtDisbursementPanel({
  defaultMode = 'disbursement',
  onNotice,
  onOpenTreasury,
}: {
  defaultMode?: Mode;
  onNotice?: (msg: string, tone?: 'ok' | 'err' | 'warn') => void;
  onOpenTreasury?: () => void;
}) {
  const [mode, setMode] = useState<Mode>(defaultMode);
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [okMsg, setOkMsg] = useState<string | null>(null);

  const [overview, setOverview] = useState<OverviewPayload | null>(null);
  const [userQuery, setUserQuery] = useState('');
  const [users, setUsers] = useState<UserCandidate[]>([]);
  const [searching, setSearching] = useState(false);

  // Selected Beneficiary & Form
  const [selectedUser, setSelectedUser] = useState<UserCandidate | null>(null);
  const [identityConfirmed, setIdentityConfirmed] = useState(false);
  const [operationType, setOperationType] = useState<CategoryKey>(
    defaultMode === 'direct_topup' ? 'CITIZEN_TOPUP' : 'FINANCIAL_ASSISTANCE'
  );
  const [amountUsdt, setAmountUsdt] = useState('');
  const [programId, setProgramId] = useState('');
  const [reason, setReason] = useState('');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [proofReference, setProofReference] = useState('');
  const [internalNotes, setInternalNotes] = useState('');
  const [flowIdemKey, setFlowIdemKey] = useState(() => makeIdemKey('corp_usdt'));

  // Inline dialogs (NO window.alert/window.confirm)
  const [thresholdInput, setThresholdInput] = useState('');
  const [rejectState, setRejectState] = useState<{ id: string; reason: string } | null>(null);
  const [reverseState, setReverseState] = useState<{ id: string; reason: string } | null>(null);
  const [lastResult, setLastResult] = useState<UsdtDisbRecord | null>(null);

  const notify = useCallback(
    (msg: string, tone: 'ok' | 'err' | 'warn' = 'ok') => {
      if (tone === 'err') {
        setErrorMsg(msg);
        setOkMsg(null);
      } else {
        setOkMsg(msg);
        setErrorMsg(null);
      }
      onNotice?.(msg, tone);
    },
    [onNotice]
  );

  const apiFetch = useCallback(async <T,>(url: string, init?: RequestInit): Promise<T> => {
    const authHeaders = await getAuthHeaders();
    const base: Record<string, string> = init?.body ? { 'Content-Type': 'application/json' } : {};
    const res = await fetch(url, { ...init, headers: { ...base, ...authHeaders, ...(init?.headers || {}) } });
    const data = (await res.json().catch(() => ({}))) as T & { ok?: boolean; error?: string };
    if (!res.ok || data.ok === false) {
      throw new Error(data.error || `تعذر تنفيذ الطلب (HTTP ${res.status})`);
    }
    return data;
  }, []);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<OverviewPayload>('/api/admin/usdt-disbursements/overview');
      setOverview(data);
      setThresholdInput(data.dualApprovalThresholdFormatted);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر تحميل بيانات صرف USDT المؤسسي');
    } finally {
      setLoading(false);
    }
  }, [apiFetch]);

  const searchUsers = useCallback(
    async (q = '') => {
      setSearching(true);
      try {
        const res = await apiFetch<{ users: UserCandidate[] }>(
          `/api/admin/usdt-disbursements/users?q=${encodeURIComponent(q)}`
        );
        setUsers(res.users || []);
      } catch (err) {
        notify(err instanceof Error ? err.message : 'تعذر البحث عن المستخدمين', 'err');
      } finally {
        setSearching(false);
      }
    },
    [apiFetch, notify]
  );

  useEffect(() => {
    void loadOverview();
    void searchUsers('');
  }, [loadOverview, searchUsers]);

  const resetWizard = () => {
    setStep(1);
    setSelectedUser(null);
    setIdentityConfirmed(false);
    setAmountUsdt('');
    setProgramId('');
    setReason('');
    setReferenceNumber('');
    setProofReference('');
    setInternalNotes('');
    setLastResult(null);
    setFlowIdemKey(makeIdemKey('corp_usdt'));
  };

  const handleSubmitRequest = async (executeImmediately: boolean) => {
    if (!selectedUser) return;
    setBusy(true);
    try {
      const prog = overview?.usdtPrograms.find((p) => p.id === programId);
      const res = await apiFetch<{ record: UsdtDisbRecord; idempotentReplay: boolean }>(
        '/api/admin/usdt-disbursements/requests',
        {
          method: 'POST',
          body: JSON.stringify({
            flowKind: mode === 'direct_topup' ? 'ADMIN_DIRECT_TOPUP' : 'CORPORATE_DISBURSEMENT',
            operationType,
            recipientUserId: selectedUser.userId,
            recipientName: selectedUser.displayName,
            recipientPhoneMasked: selectedUser.phoneMasked,
            recipientAccountNumber: selectedUser.accountNumber,
            amountUsdt,
            reason,
            referenceNumber: referenceNumber || undefined,
            programId: prog?.id,
            programName: prog?.titleAr,
            proofReference: proofReference || undefined,
            internalNotes: internalNotes || undefined,
            idempotencyKey: flowIdemKey,
            executeImmediatelyIfPermitted: executeImmediately,
          }),
        }
      );
      setLastResult(res.record);
      setStep(4);
      setFlowIdemKey(makeIdemKey('corp_usdt'));
      if (res.idempotentReplay) {
        notify('تم تجاهل التكرار وإرجاع نتيجة العملية السابقة بأمان', 'warn');
      } else if (res.record.status === 'EXECUTED') {
        notify(`تم تنفيذ العملية وإضافة ${formatMicroToUsdt(res.record.amountMicro)} USDT لمحفظة ${res.record.recipientName}`);
      } else {
        notify('تم إنشاء الطلب وحجز المبلغ بانتظار اعتماد مدير مالي آخر (Maker-Checker)');
      }
      await loadOverview();
      await searchUsers(userQuery);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر تنفيذ عملية الصرف أو الشحن', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleApprove = async (id: string) => {
    setBusy(true);
    try {
      await apiFetch(`/api/admin/usdt-disbursements/requests/${encodeURIComponent(id)}/approve`, {
        method: 'POST',
      });
      notify('تم اعتماد العملية وتحويل USDT داخلياً إلى محفظة المستفيد بنجاح');
      await loadOverview();
      await searchUsers(userQuery);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر اعتماد العملية', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleReject = async () => {
    if (!rejectState) return;
    setBusy(true);
    try {
      await apiFetch(`/api/admin/usdt-disbursements/requests/${encodeURIComponent(rejectState.id)}/reject`, {
        method: 'POST',
        body: JSON.stringify({ reason: rejectState.reason }),
      });
      setRejectState(null);
      notify('تم رفض الطلب وإعادة الرصيد المحجوز لحساب الشركة');
      await loadOverview();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر رفض الطلب', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleReverse = async () => {
    if (!reverseState) return;
    setBusy(true);
    try {
      await apiFetch(`/api/admin/usdt-disbursements/requests/${encodeURIComponent(reverseState.id)}/reverse`, {
        method: 'POST',
        body: JSON.stringify({ reason: reverseState.reason }),
      });
      setReverseState(null);
      notify('تم تنفيذ قيد عكسي محاسبي دون حذف السجل الأصلي');
      await loadOverview();
      await searchUsers(userQuery);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر تنفيذ القيد العكسي', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveThreshold = async () => {
    setBusy(true);
    try {
      await apiFetch('/api/admin/usdt-disbursements/settings', {
        method: 'PUT',
        body: JSON.stringify({ dualApprovalThresholdUsdt: thresholdInput }),
      });
      notify('تم تحديث حد الموافقة المزدوجة بنجاح');
      await loadOverview();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر تحديث الحد المالي', 'err');
    } finally {
      setBusy(false);
    }
  };

  const readOnly = Boolean(overview?.isReadOnly);
  const availMicro = BigInt(overview?.corporateUsdt.availableMicro || '0');
  const parsedAmountNum = Number(amountUsdt);
  const hasSufficientHint =
    !amountUsdt || (Number.isFinite(parsedAmountNum) && parsedAmountNum > 0 && BigInt(Math.round(parsedAmountNum * 1_000_000)) <= availMicro);

  return (
    <div dir="rtl" className="space-y-5 text-slate-900">
      {/* Header Banner */}
      <div className="rounded-2xl bg-[#172C46] text-white p-5 border border-[#C6A66B]/40 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <div className="text-xs font-semibold text-[#C6A66B] mb-1">
            {mode === 'disbursement'
              ? 'CORPORATE USDT DISBURSEMENT · INTERNAL INSTANT TRANSFER (0 TRON FEE)'
              : 'ADMIN DIRECT USDT WALLET TOP-UP · FUNDED FROM CORPORATE TREASURY'}
          </div>
          <h2 className="text-xl font-bold flex items-center gap-2">
            <Coins className="w-5 h-5 text-[#C6A66B]" />
            {mode === 'disbursement'
              ? 'صرف USDT للمستفيدين المختارين من حساب الشركة'
              : 'إدارة أرصدة المستخدمين – شحن USDT المباشر'}
          </h2>
          <p className="text-xs text-slate-300 mt-1">
            تحويل دفتري داخلي ذري وفوري بدون رسوم شبكة TRON · مموّل حصرياً من رصيد الشركة المعتمد
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="px-3.5 py-2 rounded-xl bg-white/10 border border-[#C6A66B]/40 text-right">
            <div className="text-[10px] text-[#E8D5B0]">رصيد الشركة المتاح (USDT)</div>
            <div className="text-lg font-mono font-bold">
              {overview ? overview.corporateUsdt.availableFormatted : '—'} USDT
            </div>
          </div>
          {onOpenTreasury && (
            <button
              type="button"
              onClick={onOpenTreasury}
              className="px-3 py-2 rounded-xl bg-[#C6A66B] hover:bg-[#b5955a] text-[#0F1E33] text-xs font-bold cursor-pointer"
            >
              تمويل الخزينة
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadOverview()}
            disabled={loading || busy}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            تحديث
          </button>
        </div>
      </div>

      {/* Mode Switcher */}
      <div className="flex flex-wrap gap-2 bg-[#F8F7F3] p-2 rounded-2xl border border-[#E5DEC9]">
        <button
          type="button"
          onClick={() => {
            setMode('disbursement');
            setOperationType('FINANCIAL_ASSISTANCE');
            resetWizard();
          }}
          className={`px-4 py-2 rounded-xl text-xs font-bold cursor-pointer ${
            mode === 'disbursement' ? 'bg-[#172C46] text-[#E8D5B0]' : 'text-slate-700 hover:bg-white'
          }`}
        >
          صرف USDT للمستفيدين (4 خطوات)
        </button>
        <button
          type="button"
          onClick={() => {
            setMode('direct_topup');
            setOperationType('CITIZEN_TOPUP');
            resetWizard();
          }}
          className={`px-4 py-2 rounded-xl text-xs font-bold cursor-pointer ${
            mode === 'direct_topup' ? 'bg-[#172C46] text-[#E8D5B0]' : 'text-slate-700 hover:bg-white'
          }`}
        >
          شحن رصيد مستخدم مباشر (7 فئات)
        </button>
      </div>

      {/* Notices */}
      {errorMsg && (
        <div className="rounded-xl bg-rose-50 border border-rose-200 text-rose-800 px-4 py-3 text-sm flex items-center justify-between gap-2">
          <div className="flex items-center gap-2"><ShieldAlert className="w-4 h-4 shrink-0" /><span>{errorMsg}</span></div>
          <button type="button" onClick={() => setErrorMsg(null)} className="text-xs font-bold underline cursor-pointer">إغلاق</button>
        </div>
      )}
      {okMsg && (
        <div className="rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 px-4 py-3 text-sm flex items-center justify-between gap-2">
          <div className="flex items-center gap-2"><CheckCircle2 className="w-4 h-4 shrink-0" /><span>{okMsg}</span></div>
          <button type="button" onClick={() => setOkMsg(null)} className="text-xs font-bold underline cursor-pointer">إغلاق</button>
        </div>
      )}

      {/* Dual-Approval Policy Bar */}
      {overview && (
        <div className="rounded-2xl bg-white border border-slate-200 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs">
          <div className="flex items-center gap-2 text-slate-700">
            <ShieldCheck className="w-4 h-4 text-[#C6A66B]" />
            <span>
              حد الموافقة المزدوجة (Maker-Checker): أي عملية بقيمة <strong>{overview.dualApprovalThresholdFormatted} USDT</strong> أو أكثر (أو من موظف مالي) تتطلب اعتماد مدير ثانٍ.
            </span>
          </div>
          {!readOnly && overview.canApprove && (
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={thresholdInput}
                onChange={(e) => setThresholdInput(e.target.value)}
                className="w-28 px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono text-xs"
              />
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSaveThreshold()}
                className="px-3 py-1.5 rounded-lg bg-[#172C46] text-[#E8D5B0] font-bold cursor-pointer"
              >
                حفظ الحد
              </button>
            </div>
          )}
        </div>
      )}

      {/* 4-Step Wizard */}
      {!readOnly && (
        <div className="rounded-2xl bg-white border border-slate-200 p-5 space-y-5">
          {/* Stepper */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {[
              { n: 1, title: '1. اختيار المستفيد' },
              { n: 2, title: '2. تفاصيل العملية' },
              { n: 3, title: '3. المراجعة والتحقق' },
              { n: 4, title: '4. النتيجة والاعتماد' },
            ].map((s) => (
              <div
                key={s.n}
                className={`rounded-xl px-3 py-2 text-xs font-bold border text-center ${
                  step === s.n
                    ? 'bg-[#172C46] text-[#E8D5B0] border-[#C6A66B]'
                    : step > s.n
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : 'bg-[#F8F7F3] text-slate-500 border-slate-200'
                }`}
              >
                {s.title}
              </div>
            ))}
          </div>

          {/* STEP 1: Select Beneficiary */}
          {step === 1 && (
            <div className="space-y-4">
              <div className="flex gap-2">
                <input
                  type="text"
                  value={userQuery}
                  onChange={(e) => setUserQuery(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && void searchUsers(userQuery)}
                  placeholder="ابحث بالاسم أو رقم الهاتف أو User ID أو رقم الحساب..."
                  className="flex-1 px-3.5 py-2.5 rounded-xl border border-slate-300 bg-[#F8F7F3] text-sm"
                />
                <button
                  type="button"
                  disabled={searching}
                  onClick={() => void searchUsers(userQuery)}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#172C46] text-[#E8D5B0] text-xs font-bold cursor-pointer"
                >
                  {searching ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                  بحث
                </button>
              </div>

              <div className="max-h-72 overflow-y-auto space-y-2">
                {users.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-400 border border-dashed border-slate-300 rounded-xl">
                    لا يوجد مستخدمون مطابقون في دليل محفظة USDT حالياً. يظهر المستخدم تلقائياً بعد دخوله لشاشة USDT أو إضافته.
                  </div>
                ) : (
                  users.map((u) => {
                    const active = selectedUser?.userId === u.userId;
                    return (
                      <button
                        key={u.userId}
                        type="button"
                        onClick={() => {
                          setSelectedUser(u);
                          setIdentityConfirmed(false);
                        }}
                        className={`w-full text-right p-3.5 rounded-xl border flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 transition cursor-pointer ${
                          active
                            ? 'bg-[#172C46]/5 border-[#C6A66B] ring-1 ring-[#C6A66B]'
                            : 'bg-[#F8F7F3] border-slate-200 hover:border-[#C6A66B]'
                        }`}
                      >
                        <div>
                          <div className="font-bold text-sm text-[#172C46] flex items-center gap-2">
                            {u.displayName}
                            <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${u.accountStatus === 'ACTIVE' ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'}`}>
                              {u.accountStatus}
                            </span>
                          </div>
                          <div className="text-xs text-slate-600 font-mono mt-0.5">
                            {u.accountNumber || u.userId} {u.phoneMasked ? `· ${u.phoneMasked}` : ''}
                          </div>
                          {u.depositAddress && (
                            <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                              TRC20: {u.depositAddress}
                            </div>
                          )}
                        </div>
                        <div className="text-left">
                          <div className="text-[11px] text-slate-500">رصيد USDT الحالي</div>
                          <div className="font-mono font-bold text-[#172C46]">
                            {formatMicroToUsdt(u.availableMicro)} USDT
                          </div>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>

              {selectedUser && (
                <div className="rounded-xl bg-amber-50 border border-amber-200 p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <label className="flex items-center gap-2 text-xs font-bold text-amber-950 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={identityConfirmed}
                      onChange={(e) => setIdentityConfirmed(e.target.checked)}
                      className="w-4 h-4 accent-[#172C46]"
                    />
                    <UserCheck className="w-4 h-4 text-amber-700" />
                    أؤكد مطابقة هوية المستفيد: {selectedUser.displayName} ({selectedUser.accountNumber || selectedUser.userId})
                  </label>
                  <button
                    type="button"
                    disabled={!identityConfirmed}
                    onClick={() => setStep(2)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#172C46] text-[#E8D5B0] text-xs font-bold cursor-pointer disabled:opacity-45"
                  >
                    المتابعة للتفاصيل
                    <ArrowLeft className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          )}

          {/* STEP 2: Details */}
          {step === 2 && selectedUser && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">نوع العملية</label>
                <select
                  value={operationType}
                  onChange={(e) => setOperationType(e.target.value as CategoryKey)}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-300 bg-white"
                >
                  {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>{v}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">المبلغ بعملة USDT (متاح: {overview?.corporateUsdt.availableFormatted})</label>
                <input
                  type="text"
                  value={amountUsdt}
                  onChange={(e) => setAmountUsdt(e.target.value)}
                  placeholder="مثال: 20.00"
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-300 bg-white font-mono"
                />
                {!hasSufficientHint && (
                  <div className="text-rose-700 font-bold mt-1">رصيد الشركة المتاح غير كافٍ لهذا المبلغ!</div>
                )}
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">برنامج المساعدة (اختياري)</label>
                <select
                  value={programId}
                  onChange={(e) => setProgramId(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-300 bg-white"
                >
                  <option value="">بدون برنامج محدد</option>
                  {overview?.usdtPrograms.map((p) => (
                    <option key={p.id} value={p.id}>{p.titleAr} ({p.code})</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">رقم مرجعي مخصص (اختياري)</label>
                <input
                  type="text"
                  value={referenceNumber}
                  onChange={(e) => setReferenceNumber(e.target.value)}
                  placeholder="يُولّد تلقائياً إن تُرك فارغاً"
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-300 bg-white font-mono"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-bold text-slate-700 mb-1">سبب الصرف أو الشحن (إلزامي)</label>
                <input
                  type="text"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="اكتب سبباً مالياً واضحاً للعملية..."
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-300 bg-white"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">مرجع إثبات / مرفق (اختياري)</label>
                <input
                  type="text"
                  value={proofReference}
                  onChange={(e) => setProofReference(e.target.value)}
                  placeholder="رقم قرار أو مستند إثبات"
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-300 bg-white"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">ملاحظات داخلية (اختياري)</label>
                <input
                  type="text"
                  value={internalNotes}
                  onChange={(e) => setInternalNotes(e.target.value)}
                  placeholder="ملاحظة تظهر للإدارة فقط"
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-300 bg-white"
                />
              </div>
              <div className="sm:col-span-2 flex justify-between pt-2">
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-100 text-slate-700 font-bold cursor-pointer"
                >
                  <ArrowRight className="w-3.5 h-3.5" />
                  السابق
                </button>
                <button
                  type="button"
                  disabled={!amountUsdt.trim() || !reason.trim() || !hasSufficientHint}
                  onClick={() => setStep(3)}
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-[#172C46] text-[#E8D5B0] font-bold cursor-pointer disabled:opacity-45"
                >
                  مراجعة العملية
                  <ArrowLeft className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* STEP 3: Review */}
          {step === 3 && selectedUser && overview && (
            <div className="space-y-4">
              <div className="rounded-2xl bg-[#F8F7F3] border border-[#E5DEC9] p-4 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div><span className="text-slate-500">اسم المستفيد:</span> <strong className="text-[#172C46]">{selectedUser.displayName}</strong></div>
                <div><span className="text-slate-500">الهاتف / الحساب:</span> <strong className="font-mono">{selectedUser.phoneMasked || selectedUser.accountNumber || selectedUser.userId}</strong></div>
                <div><span className="text-slate-500">العملة والمبلغ:</span> <strong className="font-mono text-emerald-700">{amountUsdt} USDT</strong></div>
                <div><span className="text-slate-500">رسوم العملية (تحويل داخلي):</span> <strong className="font-mono">0.00 USDT</strong></div>
                <div><span className="text-slate-500">صافي المبلغ للمستفيد:</span> <strong className="font-mono text-[#172C46]">{amountUsdt} USDT</strong></div>
                <div><span className="text-slate-500">نوع العملية:</span> <strong>{CATEGORY_LABELS[operationType]}</strong></div>
                <div><span className="text-slate-500">الحساب المؤسسي الممول:</span> <strong className="font-mono">{overview.corporateUsdt.fundingAccountCode}</strong></div>
                <div><span className="text-slate-500">الرصيد المتاح للشركة:</span> <strong className="font-mono">{overview.corporateUsdt.availableFormatted} USDT</strong></div>
                <div className="sm:col-span-2"><span className="text-slate-500">السبب:</span> <strong>{reason}</strong></div>
              </div>
              <div className="flex flex-wrap justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer"
                >
                  <ArrowRight className="w-3.5 h-3.5" />
                  تعديل التفاصيل
                </button>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleSubmitRequest(false)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#C6A66B] text-[#0F1E33] text-xs font-bold cursor-pointer disabled:opacity-60"
                  >
                    إرسال للمراجعة والاعتماد المزدوج
                  </button>
                  {overview.canApprove && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleSubmitRequest(true)}
                      className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                    >
                      {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                      اعتماد وتنفيذ الآن (ضمن الحد المسموح)
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* STEP 4: Result */}
          {step === 4 && (
            <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-5 space-y-3 text-xs">
              <div className="text-sm font-bold text-emerald-900 flex items-center gap-2">
                <CheckCircle2 className="w-5 h-5" />
                {lastResult?.status === 'EXECUTED'
                  ? 'تمت العملية بنجاح وإضافة الرصيد لمحفظة المستفيد'
                  : 'تم حفظ الطلب وحجز المبلغ بانتظار الاعتماد المزدوج'}
              </div>
              {lastResult && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-emerald-950 font-mono">
                  <div>المرجع: {lastResult.referenceNumber}</div>
                  <div>المبلغ: {formatMicroToUsdt(lastResult.amountMicro)} USDT</div>
                  <div>المستفيد: {lastResult.recipientName}</div>
                  <div>الحالة: {lastResult.status}</div>
                </div>
              )}
              <button
                type="button"
                onClick={resetWizard}
                className="px-4 py-2 rounded-xl bg-[#172C46] text-[#E8D5B0] font-bold cursor-pointer"
              >
                تنفيذ عملية جديدة
              </button>
            </div>
          )}
        </div>
      )}

      {/* Inline Reject / Reverse Prompts */}
      {rejectState && (
        <div className="rounded-2xl bg-rose-50 border border-rose-300 p-4 space-y-2 text-xs">
          <div className="font-bold text-rose-900">تأكيد رفض طلب الصرف مع ذكر السبب</div>
          <input
            type="text"
            value={rejectState.reason}
            onChange={(e) => setRejectState({ ...rejectState, reason: e.target.value })}
            placeholder="سبب الرفض..."
            className="w-full px-3 py-2 rounded-xl border border-rose-200 bg-white"
          />
          <div className="flex gap-2">
            <button type="button" disabled={busy} onClick={() => void handleReject()} className="px-3 py-1.5 rounded-lg bg-rose-700 text-white font-bold cursor-pointer">تأكيد الرفض</button>
            <button type="button" onClick={() => setRejectState(null)} className="px-3 py-1.5 rounded-lg bg-white border font-bold cursor-pointer">إلغاء</button>
          </div>
        </div>
      )}
      {reverseState && (
        <div className="rounded-2xl bg-amber-50 border border-amber-300 p-4 space-y-2 text-xs">
          <div className="font-bold text-amber-900">إنشاء قيد عكسي للعملية (دون حذف السجل الأصلي)</div>
          <input
            type="text"
            value={reverseState.reason}
            onChange={(e) => setReverseState({ ...reverseState, reason: e.target.value })}
            placeholder="سبب العكس المالي..."
            className="w-full px-3 py-2 rounded-xl border border-amber-200 bg-white"
          />
          <div className="flex gap-2">
            <button type="button" disabled={busy} onClick={() => void handleReverse()} className="px-3 py-1.5 rounded-lg bg-amber-700 text-white font-bold cursor-pointer">تنفيذ العكس</button>
            <button type="button" onClick={() => setReverseState(null)} className="px-3 py-1.5 rounded-lg bg-white border font-bold cursor-pointer">إلغاء</button>
          </div>
        </div>
      )}

      {/* History Log Table */}
      <div className="rounded-2xl bg-white border border-slate-200 overflow-x-auto">
        <div className="p-3.5 bg-[#F8F7F3] border-b border-slate-200 flex items-center justify-between">
          <span className="text-sm font-bold text-[#172C46] flex items-center gap-2">
            <Wallet className="w-4 h-4 text-[#C6A66B]" />
            سجل صرف وشحن USDT المؤسسي ({overview?.requests.length ?? 0})
          </span>
          {overview && (
            <div className="text-[11px] font-bold text-slate-600 flex gap-3">
              <span>معلق: {overview.counts.pending}</span>
              <span className="text-emerald-700">منفذ: {overview.counts.executed}</span>
              <span className="text-rose-700">مرفوض: {overview.counts.rejected}</span>
              <span className="text-amber-700">معكوس: {overview.counts.reversed}</span>
            </div>
          )}
        </div>
        <table className="w-full text-xs text-right">
          <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
            <tr>
              <th className="p-2.5">رقم العملية</th>
              <th className="p-2.5">المستفيد / الهاتف</th>
              <th className="p-2.5">النوع</th>
              <th className="p-2.5">المبلغ</th>
              <th className="p-2.5">قبل ← بعد</th>
              <th className="p-2.5">السبب</th>
              <th className="p-2.5">المنفذ / المعتمد</th>
              <th className="p-2.5">الحالة</th>
              <th className="p-2.5">الإجراءات</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {!overview || overview.requests.length === 0 ? (
              <tr>
                <td colSpan={9} className="p-8 text-center text-slate-400">لا توجد عمليات صرف أو شحن USDT مسجلة بعد</td>
              </tr>
            ) : (
              overview.requests.map((r) => (
                <tr key={r.id} className="hover:bg-slate-50">
                  <td className="p-2.5 font-mono text-[11px]">
                    <div className="font-bold text-[#172C46]">{r.referenceNumber}</div>
                    <div className="text-slate-400">{r.createdAtIso.slice(0, 10)}</div>
                  </td>
                  <td className="p-2.5">
                    <div className="font-bold">{r.recipientName}</div>
                    <div className="font-mono text-[11px] text-slate-500">{r.recipientPhoneMasked || r.recipientAccountNumber || r.recipientUserId}</div>
                  </td>
                  <td className="p-2.5">{CATEGORY_LABELS[r.operationType] || r.operationType}</td>
                  <td className="p-2.5 font-mono font-bold text-[#172C46]">{formatMicroToUsdt(r.amountMicro)} USDT</td>
                  <td className="p-2.5 font-mono text-[11px] text-slate-600">
                    {r.balanceBeforeMicro ? formatMicroToUsdt(r.balanceBeforeMicro) : '—'} ← {r.balanceAfterMicro ? formatMicroToUsdt(r.balanceAfterMicro) : '—'}
                  </td>
                  <td className="p-2.5 max-w-[180px] truncate">{r.reason}</td>
                  <td className="p-2.5 text-[11px] text-slate-600">
                    <div>منشئ: {r.makerEmail}</div>
                    {r.checkerEmail && <div>معتمد: {r.checkerEmail}</div>}
                  </td>
                  <td className="p-2.5">
                    <span className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                      r.status === 'EXECUTED'
                        ? 'bg-emerald-50 text-emerald-800'
                        : r.status === 'PENDING_APPROVAL'
                        ? 'bg-amber-50 text-amber-800'
                        : r.status === 'REVERSED'
                        ? 'bg-sky-50 text-sky-800'
                        : 'bg-rose-50 text-rose-800'
                    }`}>
                      {r.status === 'EXECUTED'
                        ? 'منفذ'
                        : r.status === 'PENDING_APPROVAL'
                        ? 'بانتظار الاعتماد'
                        : r.status === 'REVERSED'
                        ? 'معكوس'
                        : 'مرفوض'}
                    </span>
                  </td>
                  <td className="p-2.5">
                    {!readOnly && overview.canApprove ? (
                      <div className="flex gap-1.5">
                        {r.status === 'PENDING_APPROVAL' && (
                          <>
                            <button type="button" disabled={busy} onClick={() => void handleApprove(r.id)} className="px-2 py-1 rounded bg-emerald-700 text-white text-[11px] font-bold cursor-pointer">اعتماد</button>
                            <button type="button" disabled={busy} onClick={() => setRejectState({ id: r.id, reason: '' })} className="px-2 py-1 rounded bg-rose-100 text-rose-800 text-[11px] font-bold cursor-pointer">رفض</button>
                          </>
                        )}
                        {r.status === 'EXECUTED' && (
                          <button type="button" disabled={busy} onClick={() => setReverseState({ id: r.id, reason: '' })} className="inline-flex items-center gap-1 px-2 py-1 rounded bg-amber-100 text-amber-900 text-[11px] font-bold cursor-pointer">
                            <RotateCcw className="w-3 h-3" />
                            عكس
                          </button>
                        )}
                      </div>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
