import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  ClipboardList,
  Eye,
  History,
  Plus,
  RefreshCw,
  Settings2,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { getAuthHeaders } from '../../lib/firebase';

type ApprovalStatus =
  | 'DRAFT'
  | 'SUBMITTED'
  | 'PENDING_REVIEW'
  | 'APPROVED'
  | 'REJECTED'
  | 'PROCESSING'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED';

type RiskLevel = 'STANDARD' | 'MEDIUM' | 'LARGE' | 'HIGH_RISK';

interface ApprovalDecisionRow {
  id: string;
  checkerId: string;
  checkerEmail: string;
  checkerRole: string;
  decision: 'APPROVED' | 'REJECTED';
  decisionReason: string;
  approvedAt: string;
  approvalStage: number;
  requestPayloadHash: string;
  invalidated: boolean;
  invalidationReason: string | null;
}

interface ApprovalRequestRow {
  id: string;
  requestType: string;
  referenceId: string;
  createdBy: string;
  createdByEmail: string;
  createdByRole: string;
  submittedAt: string | null;
  status: ApprovalStatus;
  requestPayloadHash: string;
  payloadVersion: number;
  amount: string;
  currency: string;
  beneficiaryId: string | null;
  beneficiaryName: string | null;
  sourceOfFunds: string | null;
  reason: string;
  riskLevel: RiskLevel;
  requiredApprovers: number;
  approvedCount: number;
  remainingApprovals: number;
  createdAt: string;
  updatedAt: string;
  executedAt: string | null;
  approvals: ApprovalDecisionRow[];
}

interface PolicyRow {
  id: string;
  operationType: string;
  displayNameAr: string;
  approvalLevel: RiskLevel;
  minimumAmount: string;
  maximumAmount: string | null;
  requiredApprovers: number;
  allowedCheckerRoles: string[];
  active: boolean;
}

interface AuditLogRow {
  id: string;
  requestId: string | null;
  actorEmail: string;
  actorRole: string;
  action: string;
  oldStatus: string | null;
  newStatus: string | null;
  reason: string;
  payloadHash: string | null;
  createdAt: string;
}

interface NotificationRow {
  id: string;
  requestId: string | null;
  eventType: string;
  titleAr: string;
  bodyAr: string;
  isRead: boolean;
  createdAt: string;
}

interface OverviewPayload {
  stats: {
    total: number;
    pendingReview: number;
    needsAdditionalApproval: number;
    approved: number;
    rejected: number;
    completed: number;
    unreadNotifications: number;
  };
  actorCapabilities: {
    uid: string;
    email: string;
    role: string;
    permissions?: string[];
    canCreate: boolean;
    canApprove: boolean;
    canReject?: boolean;
    canViewHistory?: boolean;
    canManagePolicies: boolean;
    isReadOnly: boolean;
  };
  requests: ApprovalRequestRow[];
  policies: PolicyRow[];
  notifications: NotificationRow[];
  auditLogs: AuditLogRow[];
}

type TabKey = 'pending' | 'additional' | 'approved' | 'rejected' | 'all' | 'policies' | 'notifications' | 'audit';

const OPERATION_LABELS: Record<string, string> = {
  USER_BALANCE_TOPUP: 'شحن أرصدة المستخدمين من خزينة الشركة',
  CORPORATE_DEPOSIT: 'إيداعات الشركة',
  USDT_EXTERNAL_WITHDRAWAL: 'طلبات السحب الخارجي USDT عبر TRON',
  CORPORATE_TRANSFER: 'التحويلات المالية المؤسسية',
  BENEFICIARY_DISBURSEMENT: 'الصرف للمستفيدين',
  ASSISTANCE_DISBURSEMENT: 'صرف المساعدات المالية',
  USER_BALANCE_ADJUSTMENT: 'تعديل أرصدة المستخدمين',
  FINANCIAL_SETTLEMENT: 'التسويات المالية',
  REFUND: 'عمليات الاسترداد',
  LEDGER_REVERSAL: 'عمليات عكس القيود المالية',
  TREASURY_WALLET_CHANGE: 'تغيير بيانات محفظة خزينة الشركة',
  USDT_ADDRESS_CHANGE: 'تغيير عنوان استقبال أو إرسال USDT',
  CONTRACT_OR_NETWORK_CHANGE: 'تغيير عقد العملة أو إعدادات الشبكة',
  LIMITS_AND_FEES_CHANGE: 'تعديل حدود السحب والرسوم',
  HIGH_RISK_OPERATION: 'عملية عالية المخاطر',
};

const STATUS_BADGE: Record<ApprovalStatus, { label: string; cls: string }> = {
  DRAFT: { label: 'مسودة', cls: 'bg-slate-100 text-slate-700 border-slate-200' },
  SUBMITTED: { label: 'مُرسل', cls: 'bg-sky-50 text-sky-800 border-sky-200' },
  PENDING_REVIEW: { label: 'بانتظار الاعتماد', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  APPROVED: { label: 'معتمد', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  REJECTED: { label: 'مرفوض', cls: 'bg-rose-50 text-rose-800 border-rose-200' },
  PROCESSING: { label: 'قيد التنفيذ', cls: 'bg-indigo-50 text-indigo-800 border-indigo-200' },
  COMPLETED: { label: 'مكتمل ومنفّذ', cls: 'bg-emerald-700 text-white border-emerald-700' },
  FAILED: { label: 'فشل التنفيذ', cls: 'bg-rose-700 text-white border-rose-700' },
  CANCELLED: { label: 'ملغي', cls: 'bg-slate-200 text-slate-600 border-slate-300' },
};

const RISK_LABEL: Record<RiskLevel, { label: string; cls: string }> = {
  STANDARD: { label: 'عادي', cls: 'bg-slate-100 text-slate-700' },
  MEDIUM: { label: 'متوسط', cls: 'bg-sky-100 text-sky-800' },
  LARGE: { label: 'كبير', cls: 'bg-amber-100 text-amber-800' },
  HIGH_RISK: { label: 'عالي المخاطر', cls: 'bg-rose-100 text-rose-800' },
};

interface FinancialApprovalsPanelProps {
  onNotice?: (notice: { ok: boolean; msg: string }) => void;
}

export const FinancialApprovalsPanel: React.FC<FinancialApprovalsPanelProps> = ({ onNotice }) => {
  const [data, setData] = useState<OverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<TabKey>('pending');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Create form state
  const [showCreate, setShowCreate] = useState(false);
  const [newType, setNewType] = useState('USER_BALANCE_TOPUP');
  const [newAmount, setNewAmount] = useState('');
  const [newCurrency, setNewCurrency] = useState('USDT');
  const [newBeneficiary, setNewBeneficiary] = useState('');
  const [newSource, setNewSource] = useState('الخزينة المؤسسية');
  const [newReason, setNewReason] = useState('');

  // Modal state for details / review / reject
  const [selected, setSelected] = useState<ApprovalRequestRow | null>(null);
  const [decisionReason, setDecisionReason] = useState('');
  const [rejectMode, setRejectMode] = useState(false);

  const notify = useCallback(
    (msg: string, ok = true) => {
      onNotice?.({ ok, msg });
    },
    [onNotice]
  );

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/admin/approvals/overview', { headers });
      const json = (await res.json()) as { ok?: boolean; error?: string } & Partial<OverviewPayload>;
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'تعذر تحميل بيانات الرقابة المزدوجة');
      }
      setData(json as OverviewPayload);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر الاتصال بالخادم');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const filteredRequests = useMemo(() => {
    const list = data?.requests || [];
    if (tab === 'pending') return list.filter((r) => r.status === 'PENDING_REVIEW');
    if (tab === 'additional') {
      return list.filter((r) => r.status === 'PENDING_REVIEW' && r.approvedCount > 0 && r.remainingApprovals > 0);
    }
    if (tab === 'approved') return list.filter((r) => r.status === 'APPROVED' || r.status === 'COMPLETED');
    if (tab === 'rejected') return list.filter((r) => r.status === 'REJECTED' || r.status === 'CANCELLED');
    return list;
  }, [data, tab]);

  const caps = data?.actorCapabilities;

  const handleCreate = async (submitImmediately: boolean) => {
    setBusy(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/admin/approvals/requests', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requestType: newType,
          amount: newAmount || '0',
          currency: newCurrency,
          beneficiaryName: newBeneficiary || null,
          sourceOfFunds: newSource || null,
          reason: newReason,
          submitImmediately,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) throw new Error(json.error || 'تعذر إنشاء الطلب');
      notify(submitImmediately ? 'تم إنشاء الطلب وإرساله للمراجعة المستقلة' : 'تم حفظ المسودة بنجاح');
      setShowCreate(false);
      setNewAmount('');
      setNewBeneficiary('');
      setNewReason('');
      await loadOverview();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر إنشاء الطلب', false);
    } finally {
      setBusy(false);
    }
  };

  const handleAction = async (
    request: ApprovalRequestRow,
    action: 'submit' | 'approve' | 'reject' | 'execute' | 'cancel',
    reasonText?: string
  ) => {
    setBusy(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/admin/approvals/requests/${encodeURIComponent(request.id)}/${action}`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reason: reasonText || undefined,
          expectedPayloadHash: action === 'approve' ? request.requestPayloadHash : undefined,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) throw new Error(json.error || 'تعذر تنفيذ الإجراء');
      const messages: Record<string, string> = {
        submit: 'تم إرسال الطلب للمراجعة المستقلة',
        approve: 'تم تسجيل الاعتماد المستقل بنجاح',
        reject: 'تم رفض الطلب وإبلاغ المنشئ',
        execute: 'تم تنفيذ العملية المعتمدة بنجاح',
        cancel: 'تم إلغاء الطلب',
      };
      notify(messages[action]);
      setSelected(null);
      setDecisionReason('');
      setRejectMode(false);
      await loadOverview();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر تنفيذ الإجراء', false);
    } finally {
      setBusy(false);
    }
  };

  const handleUpdatePolicy = async (policy: PolicyRow, requiredApprovers: number, minimumAmount: string) => {
    setBusy(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/admin/approvals/policies/${encodeURIComponent(policy.id)}`, {
        method: 'PUT',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ requiredApprovers, minimumAmount }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) throw new Error(json.error || 'تعذر تحديث السياسة');
      notify(`تم تحديث سياسة ${policy.displayNameAr}`);
      await loadOverview();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر تحديث السياسة', false);
    } finally {
      setBusy(false);
    }
  };

  const handleMarkRead = async (notifId: string) => {
    try {
      const headers = await getAuthHeaders();
      await fetch(`/api/admin/approvals/notifications/${encodeURIComponent(notifId)}/read`, {
        method: 'POST',
        headers,
      });
      await loadOverview();
    } catch {
      // Ignore transient failure
    }
  };

  return (
    <div className="space-y-5" dir="rtl">
      {/* Header */}
      <div className="bg-[#172C46] text-white rounded-2xl p-6 border border-[#C6A66B]/30 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-[#C6A66B] text-xs font-bold mb-1">
            <ShieldCheck className="w-4 h-4" />
            MAKER-CHECKER DUAL CONTROL POLICY
          </div>
          <h2 className="text-xl font-extrabold">الرقابة المزدوجة والاعتمادات المالية</h2>
          <p className="text-xs text-slate-300 mt-1">
            نظام الاعتمادات المالية بالصلاحيات المعتمدة — يُسمح لمنشئ الطلب باعتماده بنفسه عند امتلاك صلاحية APPROVE_FINANCIAL_REQUEST، مع بقاء حدود الموافقات المتعددة وسجل التدقيق غير القابل للتعديل.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {caps?.canCreate && !caps?.isReadOnly && (
            <button
              type="button"
              onClick={() => setShowCreate((v) => !v)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#C6A66B] text-[#172C46] font-bold text-xs cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              طلب اعتماد جديد
            </button>
          )}
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadOverview()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-semibold cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            تحديث
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          {errorMsg}
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        {[
          { label: 'بانتظار الاعتماد', value: data?.stats.pendingReview ?? 0, cls: 'text-amber-700' },
          { label: 'تتطلب اعتماداً إضافياً', value: data?.stats.needsAdditionalApproval ?? 0, cls: 'text-indigo-700' },
          { label: 'المعتمدة', value: data?.stats.approved ?? 0, cls: 'text-emerald-700' },
          { label: 'المرفوضة', value: data?.stats.rejected ?? 0, cls: 'text-rose-700' },
          { label: 'إشعارات غير مقروءة', value: data?.stats.unreadNotifications ?? 0, cls: 'text-[#172C46]' },
        ].map((kpi) => (
          <div
            key={kpi.label}
            className="bg-white dark:bg-[#122238] rounded-xl p-4 border border-[#172C46]/10 dark:border-white/10"
          >
            <div className="text-[11px] text-slate-500 dark:text-slate-400">{kpi.label}</div>
            <div className={`text-2xl font-extrabold font-mono mt-1 ${kpi.cls}`}>{kpi.value}</div>
          </div>
        ))}
      </div>

      {/* Create Request Drawer */}
      {showCreate && (
        <div className="bg-white dark:bg-[#122238] rounded-2xl p-5 border border-[#C6A66B]/40 space-y-4">
          <h3 className="font-bold text-sm text-[#172C46] dark:text-white flex items-center gap-2">
            <ClipboardList className="w-4 h-4 text-[#C6A66B]" />
            إنشاء طلب عملية مالية خاضعة للرقابة المزدوجة
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <div>
              <label className="block font-bold mb-1">نوع العملية</label>
              <select
                value={newType}
                onChange={(e) => setNewType(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523]"
              >
                {Object.entries(OPERATION_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-bold mb-1">المبلغ</label>
              <input
                type="text"
                value={newAmount}
                onChange={(e) => setNewAmount(e.target.value)}
                placeholder="100.00"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">العملة</label>
              <select
                value={newCurrency}
                onChange={(e) => setNewCurrency(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523]"
              >
                <option value="USDT">USDT</option>
                <option value="ILS">ILS</option>
                <option value="USD">USD</option>
                <option value="JOD">JOD</option>
                <option value="EGP">EGP</option>
              </select>
            </div>
            <div>
              <label className="block font-bold mb-1">المستفيد / الهدف</label>
              <input
                type="text"
                value={newBeneficiary}
                onChange={(e) => setNewBeneficiary(e.target.value)}
                placeholder="اسم المستفيد أو معرف الحساب"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523]"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">مصدر الأموال</label>
              <input
                type="text"
                value={newSource}
                onChange={(e) => setNewSource(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523]"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">سبب العملية</label>
              <input
                type="text"
                value={newReason}
                onChange={(e) => setNewReason(e.target.value)}
                placeholder="وصف واضح لسبب الطلب"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523]"
              />
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleCreate(true)}
              className="px-4 py-2 rounded-xl bg-[#172C46] text-white text-xs font-bold cursor-pointer"
            >
              إنشاء وإرسال للمراجعة المستقلة
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleCreate(false)}
              className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-bold cursor-pointer"
            >
              حفظ كمسودة
            </button>
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="px-3 py-2 rounded-xl text-xs text-slate-500 cursor-pointer"
            >
              إلغاء
            </button>
          </div>
        </div>
      )}

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 dark:border-white/10 pb-2">
        {[
          { id: 'pending', label: 'بانتظار الاعتماد' },
          { id: 'additional', label: 'تتطلب اعتماداً إضافياً' },
          { id: 'approved', label: 'المعتمدة والمنفذة' },
          { id: 'rejected', label: 'المرفوضة والملغاة' },
          { id: 'all', label: 'جميع الطلبات' },
          { id: 'policies', label: 'السياسات والحدود', icon: Settings2 },
          { id: 'notifications', label: `الإشعارات (${data?.stats.unreadNotifications ?? 0})`, icon: Bell },
          { id: 'audit', label: 'سجل التدقيق غير القابل للتعديل', icon: History },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id as TabKey)}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer transition-colors ${
              tab === t.id
                ? 'bg-[#172C46] text-[#C6A66B]'
                : 'bg-white dark:bg-[#122238] text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-white/10'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Request Table Tabs */}
      {['pending', 'additional', 'approved', 'rejected', 'all'].includes(tab) && (
        <div className="bg-white dark:bg-[#122238] rounded-2xl border border-slate-200 dark:border-white/10 overflow-x-auto">
          <table className="w-full text-xs text-right">
            <thead className="bg-[#F8F7F3] dark:bg-[#0B1523] text-slate-600 dark:text-slate-300">
              <tr>
                <th className="p-3">المرجع</th>
                <th className="p-3">نوع العملية</th>
                <th className="p-3">المبلغ</th>
                <th className="p-3">المستفيد</th>
                <th className="p-3">منشئ الطلب (Maker)</th>
                <th className="p-3">المخاطر / الاعتمادات</th>
                <th className="p-3">الحالة</th>
                <th className="p-3">الإجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-white/10">
              {filteredRequests.length === 0 ? (
                <tr>
                  <td colSpan={8} className="p-8 text-center text-slate-400">
                    لا توجد طلبات في هذا التصنيف حالياً.
                  </td>
                </tr>
              ) : (
                filteredRequests.map((r) => {
                  const isOwnRequest = caps?.uid === r.createdBy;
                  const canApproveThis =
                    Boolean(caps?.canApprove) &&
                    !caps?.isReadOnly &&
                    r.status === 'PENDING_REVIEW' &&
                    !r.approvals.some((a) => !a.invalidated && a.checkerId === caps?.uid);
                  const canRejectThis =
                    Boolean(caps?.canReject ?? caps?.canApprove) &&
                    !caps?.isReadOnly &&
                    r.status === 'PENDING_REVIEW';
                  const st = STATUS_BADGE[r.status] || STATUS_BADGE.DRAFT;
                  const rk = RISK_LABEL[r.riskLevel] || RISK_LABEL.STANDARD;

                  return (
                    <tr key={r.id} className="hover:bg-slate-50/70 dark:hover:bg-white/5">
                      <td className="p-3 font-mono font-bold text-[#172C46] dark:text-[#C6A66B]">
                        {r.referenceId}
                        <div className="text-[10px] text-slate-400 font-normal">v{r.payloadVersion}</div>
                      </td>
                      <td className="p-3">
                        <div className="font-bold">{OPERATION_LABELS[r.requestType] || r.requestType}</div>
                        <div className="text-[10px] text-slate-500 mt-0.5 line-clamp-1">{r.reason}</div>
                      </td>
                      <td className="p-3 font-mono font-extrabold text-emerald-700">
                        {r.amount} {r.currency}
                      </td>
                      <td className="p-3">{r.beneficiaryName || r.beneficiaryId || '—'}</td>
                      <td className="p-3">
                        <div className="font-semibold">{r.createdByEmail}</div>
                        <div className="text-[10px] text-slate-400">{r.createdByRole}</div>
                      </td>
                      <td className="p-3">
                        <span className={`px-2 py-0.5 rounded font-bold text-[10px] ${rk.cls}`}>{rk.label}</span>
                        <div className="font-mono text-[10px] text-slate-500 mt-1">
                          {r.approvedCount} / {r.requiredApprovers} معتمد
                        </div>
                      </td>
                      <td className="p-3">
                        <span className={`px-2 py-0.5 rounded-lg border font-bold text-[10px] ${st.cls}`}>
                          {st.label}
                        </span>
                      </td>
                      <td className="p-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setSelected(r);
                              setRejectMode(false);
                              setDecisionReason('');
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-100 text-slate-700 font-bold text-[10px] cursor-pointer"
                          >
                            <Eye className="w-3 h-3" />
                            التفاصيل
                          </button>

                          {r.status === 'DRAFT' && isOwnRequest && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleAction(r, 'submit')}
                              className="px-2 py-1 rounded bg-[#172C46] text-white font-bold text-[10px] cursor-pointer"
                            >
                              إرسال للمراجعة
                            </button>
                          )}

                          {(canApproveThis || canRejectThis) && (
                            <>
                              {canApproveThis && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() =>
                                    void handleAction(
                                      r,
                                      'approve',
                                      isOwnRequest ? 'اعتماد ذاتي بصلاحية معتمدة' : 'اعتماد بعد المراجعة'
                                    )
                                  }
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-emerald-700 text-white font-bold text-[10px] cursor-pointer"
                                >
                                  <CheckCircle2 className="w-3 h-3" />
                                  اعتماد
                                </button>
                              )}
                              {canRejectThis && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => {
                                    setSelected(r);
                                    setRejectMode(true);
                                    setDecisionReason('');
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-rose-100 text-rose-800 font-bold text-[10px] cursor-pointer"
                                >
                                  <XCircle className="w-3 h-3" />
                                  رفض
                                </button>
                              )}
                            </>
                          )}

                          {r.status === 'APPROVED' && !caps?.isReadOnly && caps?.canApprove && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleAction(r, 'execute')}
                              className="px-2 py-1 rounded bg-[#C6A66B] text-[#172C46] font-bold text-[10px] cursor-pointer"
                            >
                              تنفيذ العملية
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Policies Tab */}
      {tab === 'policies' && (
        <div className="bg-white dark:bg-[#122238] rounded-2xl border border-slate-200 dark:border-white/10 p-4 space-y-3 overflow-x-auto">
          <div className="text-xs text-slate-600 dark:text-slate-300">
            هذه الحدود قابلة للتعديل من قِبل المدير العام (SUPER_ADMIN) وليست قيماً نهائية مفروضة. يُحظر دائماً منح صلاحية الاعتماد لدور AUDITOR أو CUSTOMER.
          </div>
          <table className="w-full text-xs text-right">
            <thead className="bg-[#F8F7F3] dark:bg-[#0B1523]">
              <tr>
                <th className="p-2.5">نوع العملية</th>
                <th className="p-2.5">المستوى</th>
                <th className="p-2.5">الحد الأدنى</th>
                <th className="p-2.5">المعتمدون المطلوبون</th>
                <th className="p-2.5">الأدوار المخوّلة</th>
                {caps?.canManagePolicies && <th className="p-2.5">تعديل</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-white/10">
              {(data?.policies || []).map((pol) => (
                <tr key={pol.id}>
                  <td className="p-2.5 font-bold">{pol.displayNameAr}</td>
                  <td className="p-2.5">
                    <span className={`px-2 py-0.5 rounded font-bold text-[10px] ${RISK_LABEL[pol.approvalLevel].cls}`}>
                      {RISK_LABEL[pol.approvalLevel].label}
                    </span>
                  </td>
                  <td className="p-2.5 font-mono">{pol.minimumAmount}</td>
                  <td className="p-2.5 font-mono font-bold">{pol.requiredApprovers}</td>
                  <td className="p-2.5 font-mono text-[10px]">{pol.allowedCheckerRoles.join(', ')}</td>
                  {caps?.canManagePolicies && (
                    <td className="p-2.5">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void handleUpdatePolicy(
                            pol,
                            pol.requiredApprovers >= 2 ? 1 : 2,
                            pol.minimumAmount
                          )
                        }
                        className="px-2.5 py-1 rounded bg-[#172C46] text-white text-[10px] font-bold cursor-pointer"
                      >
                        تبديل ({pol.requiredApprovers >= 2 ? '→ 1' : '→ 2'})
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Notifications Tab */}
      {tab === 'notifications' && (
        <div className="space-y-2">
          {(data?.notifications || []).length === 0 ? (
            <div className="bg-white dark:bg-[#122238] rounded-xl p-6 text-center text-xs text-slate-400">
              لا توجد إشعارات رقابة مزدوجة حالياً.
            </div>
          ) : (
            (data?.notifications || []).map((n) => (
              <div
                key={n.id}
                className={`p-4 rounded-xl border flex items-center justify-between gap-3 text-xs ${
                  n.isRead
                    ? 'bg-white dark:bg-[#122238] border-slate-200 dark:border-white/10 opacity-75'
                    : 'bg-amber-50/60 dark:bg-amber-900/20 border-amber-200'
                }`}
              >
                <div>
                  <div className="font-bold">{n.titleAr}</div>
                  <div className="text-slate-600 dark:text-slate-300 mt-0.5">{n.bodyAr}</div>
                  <div className="text-[10px] text-slate-400 mt-1 font-mono">
                    {new Date(n.createdAt).toLocaleString('ar-EG')}
                  </div>
                </div>
                {!n.isRead && (
                  <button
                    type="button"
                    onClick={() => void handleMarkRead(n.id)}
                    className="px-3 py-1 rounded bg-[#172C46] text-white text-[10px] font-bold cursor-pointer shrink-0"
                  >
                    تعليم كمقروء
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* Audit Logs Tab */}
      {tab === 'audit' && (
        <div className="bg-white dark:bg-[#122238] rounded-2xl border border-slate-200 dark:border-white/10 overflow-x-auto">
          <table className="w-full text-xs text-right">
            <thead className="bg-[#F8F7F3] dark:bg-[#0B1523]">
              <tr>
                <th className="p-2.5">الوقت</th>
                <th className="p-2.5">المنفذ</th>
                <th className="p-2.5">الإجراء</th>
                <th className="p-2.5">الحالة (قبل → بعد)</th>
                <th className="p-2.5">السبب</th>
                <th className="p-2.5">بصمة البيانات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-white/10 font-mono text-[11px]">
              {(data?.auditLogs || []).length === 0 ? (
                <tr>
                  <td colSpan={6} className="p-8 text-center text-slate-400 font-sans">
                    لا توجد سجلات تدقيق بعد.
                  </td>
                </tr>
              ) : (
                (data?.auditLogs || []).map((log) => (
                  <tr key={log.id}>
                    <td className="p-2.5 whitespace-nowrap">{new Date(log.createdAt).toLocaleString('ar-EG')}</td>
                    <td className="p-2.5 font-sans">
                      {log.actorEmail} <span className="text-[10px] text-slate-400">({log.actorRole})</span>
                    </td>
                    <td className="p-2.5 font-bold text-[#172C46] dark:text-[#C6A66B]">{log.action}</td>
                    <td className="p-2.5">
                      {log.oldStatus || '—'} → {log.newStatus || '—'}
                    </td>
                    <td className="p-2.5 font-sans">{log.reason}</td>
                    <td className="p-2.5 text-[10px] text-slate-400">
                      {log.payloadHash ? `${log.payloadHash.slice(0, 12)}…` : '—'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Details & Review Modal */}
      {selected && (
        <div className="fixed inset-0 z-50 bg-[#0B1523]/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#122238] rounded-2xl max-w-2xl w-full p-6 border border-[#C6A66B]/30 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-xs font-mono text-[#C6A66B] font-bold">{selected.referenceId}</div>
                <h3 className="text-lg font-extrabold">
                  {OPERATION_LABELS[selected.requestType] || selected.requestType}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="text-slate-400 hover:text-slate-700 text-sm font-bold cursor-pointer"
              >
                إغلاق ✕
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs bg-[#F8F7F3] dark:bg-[#0B1523] p-4 rounded-xl">
              <div><span className="text-slate-500">المبلغ:</span> <strong className="font-mono">{selected.amount} {selected.currency}</strong></div>
              <div><span className="text-slate-500">المستفيد:</span> <strong>{selected.beneficiaryName || selected.beneficiaryId || '—'}</strong></div>
              <div><span className="text-slate-500">المنشئ:</span> <strong>{selected.createdByEmail}</strong></div>
              <div><span className="text-slate-500">مصدر الأموال:</span> <strong>{selected.sourceOfFunds || '—'}</strong></div>
              <div className="col-span-2"><span className="text-slate-500">السبب:</span> <strong>{selected.reason}</strong></div>
              <div className="col-span-2 font-mono text-[10px] break-all text-slate-500">
                SHA-256 (v{selected.payloadVersion}): {selected.requestPayloadHash}
              </div>
            </div>

            <div className="space-y-2">
              <h4 className="text-xs font-bold">مراحل الاعتماد ({selected.approvedCount}/{selected.requiredApprovers})</h4>
              {selected.approvals.length === 0 ? (
                <div className="text-xs text-slate-400">لم تُسجّل أي قرارات مراجعة بعد.</div>
              ) : (
                selected.approvals.map((a) => (
                  <div
                    key={a.id}
                    className={`p-3 rounded-xl border text-xs ${
                      a.invalidated
                        ? 'bg-slate-100 border-slate-300 opacity-60 line-through'
                        : a.decision === 'APPROVED'
                        ? 'bg-emerald-50 border-emerald-200'
                        : 'bg-rose-50 border-rose-200'
                    }`}
                  >
                    <div className="flex justify-between font-bold">
                      <span>مرحلة #{a.approvalStage}: {a.checkerEmail} ({a.checkerRole})</span>
                      <span>{a.invalidated ? 'ملغي لتعديل البيانات' : a.decision}</span>
                    </div>
                    <div className="text-slate-600 mt-1">{a.decisionReason}</div>
                  </div>
                ))
              )}
            </div>

            {selected.status === 'PENDING_REVIEW' &&
              (caps?.canApprove || caps?.canReject) &&
              !caps?.isReadOnly && (
                <div className="space-y-2 border-t border-slate-200 dark:border-white/10 pt-3">
                  <label className="block text-xs font-bold">
                    {rejectMode ? 'سبب الرفض (إلزامي)' : 'ملاحظة المراجع'}
                  </label>
                  <input
                    type="text"
                    value={decisionReason}
                    onChange={(e) => setDecisionReason(e.target.value)}
                    placeholder={rejectMode ? 'اكتب سبب رفض الطلب...' : 'ملاحظات المراجعة والاعتماد'}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs"
                  />
                  <div className="flex gap-2">
                    {!rejectMode ? (
                      <>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleAction(selected, 'approve', decisionReason)}
                          className="px-4 py-2 rounded-xl bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                        >
                          اعتماد الطلب
                        </button>
                        <button
                          type="button"
                          onClick={() => setRejectMode(true)}
                          className="px-4 py-2 rounded-xl bg-rose-100 text-rose-800 text-xs font-bold cursor-pointer"
                        >
                          رفض الطلب
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          disabled={busy || !decisionReason.trim()}
                          onClick={() => void handleAction(selected, 'reject', decisionReason)}
                          className="px-4 py-2 rounded-xl bg-rose-700 text-white text-xs font-bold cursor-pointer"
                        >
                          تأكيد الرفض
                        </button>
                        <button
                          type="button"
                          onClick={() => setRejectMode(false)}
                          className="px-3 py-2 rounded-xl border text-xs cursor-pointer"
                        >
                          تراجع
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )}

          </div>
        </div>
      )}
    </div>
  );
};
