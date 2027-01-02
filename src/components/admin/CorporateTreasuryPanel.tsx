import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  BookOpen,
  CheckCircle2,
  Coins,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  HandHeart,
  Landmark,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Upload,
  XCircle,
} from 'lucide-react';
import { getAuthHeaders } from '../../lib/firebase';
import { formatAssetUnits } from '../../lib/assetMath';

type TabKey =
  | 'overview'
  | 'assets'
  | 'deposits'
  | 'disbursements'
  | 'assistance'
  | 'usdt'
  | 'ledger';

type NoticeFn = (msg: string, tone?: 'ok' | 'err' | 'warn') => void;

interface Props {
  onNotice?: NoticeFn;
  onOpenUsdtCustody?: () => void;
}

interface TreasuryBalanceItem {
  assetCode: string;
  nameAr: string;
  symbol: string;
  decimals: number;
  assetType: 'FIAT' | 'CRYPTO';
  enabled: boolean;
  totalFormatted: string;
  availableFormatted: string;
  lockedFormatted: string;
  depositsFormatted: string;
  expensesFormatted: string;
  assistanceFormatted: string;
  transfersFormatted: string;
  feesFormatted: string;
}

interface DashboardData {
  actorUid?: string;
  actorRole: string;
  canApprove: boolean;
  isReadOnly: boolean;
  corporateAccountCode: string;
  corporateAccountNameAr: string;
  requireDualApproval: boolean;
  balances: TreasuryBalanceItem[];
  counts: {
    pendingDeposits: number;
    pendingDisbursements: number;
    activePrograms: number;
    totalBeneficiaries: number;
    paidBeneficiaries: number;
    ledgerEntries: number;
  };
  reconciliation: {
    balanced: boolean;
    assets: Array<{ assetCode: string; debitTotalUnits: string; creditTotalUnits: string; balanced: boolean }>;
  };
}

interface AssetRecord {
  code: string;
  nameAr: string;
  nameEn: string;
  symbol: string;
  assetType: 'FIAT' | 'CRYPTO';
  decimals: number;
  network?: string;
  contractAddress?: string;
  enabled: boolean;
  depositsEnabled: boolean;
  withdrawalsEnabled: boolean;
  disbursementsEnabled: boolean;
}

interface DepositRecord {
  id: string;
  assetCode: string;
  sourceType: 'CASH' | 'BANK_OR_GATEWAY' | 'USDT_EXTERNAL' | 'INTERNAL_CORPORATE';
  amountUnits: string;
  feeUnits: string;
  paymentReference: string;
  txHash?: string;
  verifiedOnChain: boolean;
  status: 'PENDING' | 'UNDER_REVIEW' | 'APPROVED' | 'REJECTED' | 'COMPLETED';
  requestedByUid?: string;
  requestedByEmail: string;
  rejectionReason?: string;
  createdAtIso: string;
}

interface DisbursementRecord {
  id: string;
  assetCode: string;
  recipientType: string;
  recipientName: string;
  recipientRef: string;
  amountUnits: string;
  feeUnits: string;
  purpose: string;
  status: 'PENDING_APPROVAL' | 'APPROVED' | 'EXECUTED' | 'REJECTED';
  requestedByUid?: string;
  requestedByEmail: string;
  approvedByEmail?: string;
  rejectionReason?: string;
  createdAtIso: string;
}

interface AssistanceBeneficiary {
  id: string;
  beneficiaryRef: string;
  fullName: string;
  phoneE164: string;
  accountNumber?: string;
  amountUnits: string;
  status: string;
  paidAtIso?: string;
  errorMessage?: string;
}

interface AssistanceProgram {
  id: string;
  code: string;
  titleAr: string;
  descriptionAr?: string;
  assetCode: string;
  budgetUnits: string;
  allocatedUnits: string;
  disbursedUnits: string;
  remainingBudgetUnits: string;
  status: string;
  beneficiaryCount: number;
  paidCount: number;
  createdByEmail: string;
  beneficiaries: AssistanceBeneficiary[];
}

interface LedgerEntry {
  txId: string;
  assetCode: string;
  category: string;
  referenceId: string;
  description: string;
  actorEmail: string;
  reversalOfTxId?: string;
  lines: Array<{ accountKey: string; direction: 'DEBIT' | 'CREDIT'; amountUnits: string }>;
  createdAtIso: string;
}

interface AuditLog {
  id: string;
  action: string;
  entityType: string;
  entityId: string;
  actorEmail: string;
  actorRole: string;
  summary: string;
  createdAtIso: string;
}

interface PeriodReportRow {
  assetCode: string;
  depositsFormatted: string;
  disbursementsFormatted: string;
  assistanceFormatted: string;
  depositCount: number;
  disbursementCount: number;
  assistanceCount: number;
}

interface UsdtQuickStatus {
  activeNetwork?: string;
  settings?: Record<
    string,
    {
      tokenContractAddress: string;
      requiredConfirmations: number;
      depositsEnabled: boolean;
      withdrawalsEnabled: boolean;
      emergencyWithdrawalStop: boolean;
    }
  >;
  custody?: {
    hasDepositDerivation: boolean;
    hasWithdrawalSigner: boolean;
    hotWalletAddress: string | null;
  };
}

const DEPOSIT_STATUS_AR: Record<string, { label: string; cls: string }> = {
  PENDING: { label: 'قيد الانتظار', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  UNDER_REVIEW: { label: 'قيد المراجعة', cls: 'bg-sky-50 text-sky-800 border-sky-200' },
  APPROVED: { label: 'معتمد', cls: 'bg-indigo-50 text-indigo-800 border-indigo-200' },
  COMPLETED: { label: 'مكتمل ومرحل', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  REJECTED: { label: 'مرفوض', cls: 'bg-rose-50 text-rose-800 border-rose-200' },
};

const DISB_STATUS_AR: Record<string, { label: string; cls: string }> = {
  PENDING_APPROVAL: { label: 'بانتظار الاعتماد', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  APPROVED: { label: 'معتمد', cls: 'bg-sky-50 text-sky-800 border-sky-200' },
  EXECUTED: { label: 'تم الصرف', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  REJECTED: { label: 'مرفوض ومسترجع', cls: 'bg-rose-50 text-rose-800 border-rose-200' },
};

const AID_STATUS_AR: Record<string, string> = {
  DRAFT: 'مسودة',
  PENDING_APPROVAL: 'بانتظار الاعتماد',
  APPROVED: 'معتمد',
  SCHEDULED: 'مجدول',
  PROCESSING: 'قيد التنفيذ',
  PAID: 'مدفوع',
  FAILED: 'فشل',
  CANCELLED: 'ملغي',
};

const SOURCE_TYPE_AR: Record<string, string> = {
  CASH: 'إيداع نقدي',
  BANK_OR_GATEWAY: 'وسيلة دفع / بنك',
  USDT_EXTERNAL: 'USDT خارجي (TRC20)',
  INTERNAL_CORPORATE: 'تحويل مؤسسي داخلي',
};

const RECIPIENT_TYPE_AR: Record<string, string> = {
  CITIZEN: 'مواطن',
  ASSISTANCE_BENEFICIARY: 'مستفيد مساعدات',
  EMPLOYEE: 'موظف',
  MERCHANT: 'تاجر',
  INSTITUTION: 'مؤسسة',
  EXTERNAL_WALLET: 'محفظة خارجية',
};

export function CorporateTreasuryPanel({ onNotice, onOpenUsdtCustody }: Props) {
  const [tab, setTab] = useState<TabKey>('overview');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [successBanner, setSuccessBanner] = useState<string | null>(null);

  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [assets, setAssets] = useState<AssetRecord[]>([]);
  const [deposits, setDeposits] = useState<DepositRecord[]>([]);
  const [disbursements, setDisbursements] = useState<DisbursementRecord[]>([]);
  const [programs, setPrograms] = useState<AssistanceProgram[]>([]);
  const [ledger, setLedger] = useState<LedgerEntry[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [reportPeriod, setReportPeriod] = useState<'daily' | 'monthly' | 'yearly'>('monthly');
  const [reportRows, setReportRows] = useState<PeriodReportRow[]>([]);
  const [usdtQuick, setUsdtQuick] = useState<UsdtQuickStatus | null>(null);

  // Forms state
  const [newAsset, setNewAsset] = useState({
    code: '',
    nameAr: '',
    nameEn: '',
    symbol: '',
    assetType: 'FIAT' as 'FIAT' | 'CRYPTO',
    decimals: '2',
    network: '',
  });
  const [depositForm, setDepositForm] = useState({
    assetCode: 'ILS',
    sourceType: 'CASH' as DepositRecord['sourceType'],
    amount: '',
    fee: '',
    paymentReference: '',
    txHash: '',
    fromWalletOrAccount: '',
    notes: '',
  });
  const [disbForm, setDisbForm] = useState({
    assetCode: 'ILS',
    recipientType: 'CITIZEN',
    recipientName: '',
    recipientRef: '',
    amount: '',
    fee: '',
    purpose: '',
  });
  const [programForm, setProgramForm] = useState({
    titleAr: '',
    descriptionAr: '',
    assetCode: 'ILS',
    budget: '',
  });
  const [selectedProgramId, setSelectedProgramId] = useState<string>('');
  const [benForm, setBenForm] = useState({
    fullName: '',
    phone: '',
    accountNumber: '',
    amount: '',
  });
  const [csvBulkText, setCsvBulkText] = useState('');
  const [confirmExecuteProgId, setConfirmExecuteProgId] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<{ kind: 'deposit' | 'disb'; id: string; reason: string } | null>(null);
  const [reverseTarget, setReverseTarget] = useState<{ txId: string; reason: string } | null>(null);

  const notify = useCallback(
    (msg: string, tone: 'ok' | 'err' | 'warn' = 'ok') => {
      if (tone === 'err') {
        setErrorBanner(msg);
        setSuccessBanner(null);
      } else {
        setSuccessBanner(msg);
        setErrorBanner(null);
      }
      onNotice?.(msg, tone);
    },
    [onNotice]
  );

  const apiFetch = useCallback(async <T,>(url: string, init?: RequestInit): Promise<T> => {
    const authHeaders = await getAuthHeaders();
    const baseHeaders: Record<string, string> = init?.body ? { 'Content-Type': 'application/json' } : {};
    const res = await fetch(url, {
      ...init,
      headers: { ...baseHeaders, ...authHeaders, ...(init?.headers || {}) },
    });
    const data = (await res.json().catch(() => ({}))) as T & { ok?: boolean; error?: string };
    if (!res.ok || data.ok === false) {
      throw new Error(data.error || `تعذر إتمام الطلب (HTTP ${res.status})`);
    }
    return data;
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setErrorBanner(null);
    try {
      const [dashRes, assetsRes, depRes, disbRes, aidRes, ledRes, audRes, repRes] = await Promise.all([
        apiFetch<DashboardData>('/api/admin/treasury/dashboard'),
        apiFetch<{ assets: AssetRecord[] }>('/api/admin/treasury/assets'),
        apiFetch<{ deposits: DepositRecord[] }>('/api/admin/treasury/deposits'),
        apiFetch<{ disbursements: DisbursementRecord[] }>('/api/admin/treasury/disbursements'),
        apiFetch<{ programs: AssistanceProgram[] }>('/api/admin/treasury/assistance/programs'),
        apiFetch<{ entries: LedgerEntry[] }>('/api/admin/treasury/ledger'),
        apiFetch<{ logs: AuditLog[] }>('/api/admin/treasury/audit'),
        apiFetch<{ report: { rows: PeriodReportRow[] } }>(`/api/admin/treasury/reports?period=${reportPeriod}`),
      ]);
      setDashboard(dashRes);
      setAssets(assetsRes.assets || []);
      setDeposits(depRes.deposits || []);
      setDisbursements(disbRes.disbursements || []);
      setPrograms(aidRes.programs || []);
      if (!selectedProgramId && aidRes.programs?.length) {
        setSelectedProgramId(aidRes.programs[0].id);
      }
      setLedger(ledRes.entries || []);
      setAuditLogs(audRes.logs || []);
      setReportRows(repRes.report?.rows || []);

      // Best-effort read of USDT custody settings
      try {
        const usdtRes = await apiFetch<UsdtQuickStatus>('/api/admin/usdt/dashboard');
        setUsdtQuick(usdtRes);
      } catch {
        setUsdtQuick(null);
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'تعذر تحميل بيانات الخزينة المؤسسية');
    } finally {
      setLoading(false);
    }
  }, [apiFetch, reportPeriod, selectedProgramId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const assetDecimals = (code: string) => assets.find((a) => a.code === code)?.decimals ?? 2;

  const downloadExport = async (kind: 'csv' | 'pdf') => {
    setBusy(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/admin/treasury/reports/export.${kind}?period=${reportPeriod}`, { headers });
      if (!res.ok) {
        throw new Error(`فشل تصدير ملف ${kind.toUpperCase()} (HTTP ${res.status})`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `rukn-treasury-${reportPeriod}.${kind}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      notify(`تم تنزيل تقرير الخزينة (${kind.toUpperCase()}) بنجاح`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر تصدير التقرير', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleAddAsset = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await apiFetch('/api/admin/treasury/assets', {
        method: 'POST',
        body: JSON.stringify({
          code: newAsset.code,
          nameAr: newAsset.nameAr,
          nameEn: newAsset.nameEn,
          symbol: newAsset.symbol || newAsset.code,
          assetType: newAsset.assetType,
          decimals: Number(newAsset.decimals),
          network: newAsset.network || undefined,
        }),
      });
      setNewAsset({ code: '', nameAr: '', nameEn: '', symbol: '', assetType: 'FIAT', decimals: '2', network: '' });
      notify('تمت إضافة العملة الجديدة إلى النظام المؤسسي');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر إضافة العملة', 'err');
    } finally {
      setBusy(false);
    }
  };

  const toggleAssetFlag = async (asset: AssetRecord, key: 'enabled' | 'depositsEnabled' | 'withdrawalsEnabled' | 'disbursementsEnabled') => {
    setBusy(true);
    try {
      await apiFetch(`/api/admin/treasury/assets/${encodeURIComponent(asset.code)}`, {
        method: 'PUT',
        body: JSON.stringify({ [key]: !asset[key] }),
      });
      notify(`تم تحديث إعداد العملة ${asset.code}`);
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر تحديث الإعداد', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateDeposit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await apiFetch('/api/admin/treasury/deposits', {
        method: 'POST',
        body: JSON.stringify({
          ...depositForm,
          fee: depositForm.fee || undefined,
          txHash: depositForm.txHash || undefined,
          fromWalletOrAccount: depositForm.fromWalletOrAccount || undefined,
          notes: depositForm.notes || undefined,
        }),
      });
      setDepositForm({
        assetCode: depositForm.assetCode,
        sourceType: 'CASH',
        amount: '',
        fee: '',
        paymentReference: '',
        txHash: '',
        fromWalletOrAccount: '',
        notes: '',
      });
      notify('تم تسجيل طلب الإيداع المؤسسي بنجاح');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر تسجيل الإيداع', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleDepositAction = async (id: string, decision: 'UNDER_REVIEW' | 'APPROVE' | 'COMPLETE' | 'REJECT', rejectionReason?: string, verifiedOnChain?: boolean) => {
    setBusy(true);
    try {
      await apiFetch(`/api/admin/treasury/deposits/${encodeURIComponent(id)}/review`, {
        method: 'POST',
        body: JSON.stringify({ decision, rejectionReason, verifiedOnChain }),
      });
      setRejectTarget(null);
      notify('تم تحديث حالة الإيداع المؤسسي');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر تحديث حالة الإيداع', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateDisbursement = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await apiFetch('/api/admin/treasury/disbursements', {
        method: 'POST',
        body: JSON.stringify({
          ...disbForm,
          fee: disbForm.fee || undefined,
        }),
      });
      setDisbForm({
        assetCode: disbForm.assetCode,
        recipientType: 'CITIZEN',
        recipientName: '',
        recipientRef: '',
        amount: '',
        fee: '',
        purpose: '',
      });
      notify('تم إنشاء طلب الصرف المؤسسي وحجز المبلغ بانتظار الاعتماد');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر إنشاء طلب الصرف', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleDisbApprove = async (id: string) => {
    setBusy(true);
    try {
      await apiFetch(`/api/admin/treasury/disbursements/${encodeURIComponent(id)}/approve`, { method: 'POST' });
      notify('تم اعتماد وتنفيذ أمر الصرف المؤسسي');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر اعتماد أمر الصرف', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleDisbReject = async (id: string, reason: string) => {
    setBusy(true);
    try {
      await apiFetch(`/api/admin/treasury/disbursements/${encodeURIComponent(id)}/reject`, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      });
      setRejectTarget(null);
      notify('تم رفض أمر الصرف وإعادة المبلغ المحجوز للخزينة');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر رفض أمر الصرف', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateProgram = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await apiFetch<{ program: AssistanceProgram }>('/api/admin/treasury/assistance/programs', {
        method: 'POST',
        body: JSON.stringify(programForm),
      });
      setProgramForm({ titleAr: '', descriptionAr: '', assetCode: 'ILS', budget: '' });
      setSelectedProgramId(res.program.id);
      notify('تم إنشاء برنامج المساعدات المالية');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر إنشاء البرنامج', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleAddBeneficiary = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProgramId) return;
    setBusy(true);
    try {
      const res = await apiFetch<{ added: unknown[]; skippedDuplicates: unknown[]; errors: Array<{ reason: string }> }>(
        `/api/admin/treasury/assistance/programs/${encodeURIComponent(selectedProgramId)}/beneficiaries`,
        { method: 'POST', body: JSON.stringify(benForm) }
      );
      if (res.skippedDuplicates.length > 0) {
        notify('تم تجاهل المستفيد لأنه مكرر ضمن نفس البرنامج', 'warn');
      } else if (res.errors.length > 0) {
        notify(res.errors[0].reason, 'err');
      } else {
        setBenForm({ fullName: '', phone: '', accountNumber: '', amount: '' });
        notify('تمت إضافة المستفيد إلى البرنامج بنجاح');
      }
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر إضافة المستفيد', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleImportCsv = async () => {
    if (!selectedProgramId || !csvBulkText.trim()) return;
    setBusy(true);
    try {
      const res = await apiFetch<{ added: unknown[]; skippedDuplicates: unknown[]; errors: unknown[] }>(
        `/api/admin/treasury/assistance/programs/${encodeURIComponent(selectedProgramId)}/import-csv`,
        { method: 'POST', body: JSON.stringify({ csvText: csvBulkText }) }
      );
      setCsvBulkText('');
      notify(`تم الاستيراد: أُضيف (${res.added.length})، تم تخطي مكرر (${res.skippedDuplicates.length})، أخطاء (${res.errors.length})`);
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر استيراد القائمة', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleApproveProgram = async (id: string) => {
    setBusy(true);
    try {
      await apiFetch(`/api/admin/treasury/assistance/programs/${encodeURIComponent(id)}/approve`, { method: 'POST' });
      notify('تم اعتماد برنامج المساعدات والمستفيدين');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر اعتماد البرنامج', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleExecuteProgram = async (id: string) => {
    setBusy(true);
    try {
      const res = await apiFetch<{ paidNow: number; skippedAlreadyPaid: number; failedCount: number }>(
        `/api/admin/treasury/assistance/programs/${encodeURIComponent(id)}/execute`,
        { method: 'POST' }
      );
      setConfirmExecuteProgId(null);
      notify(`تم تنفيذ الصرف: مدفوع الآن (${res.paidNow})، متجاوز (${res.skippedAlreadyPaid})، فشل (${res.failedCount})`);
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر تنفيذ صرف البرنامج', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleReverseLedger = async (txId: string, reason: string) => {
    setBusy(true);
    try {
      await apiFetch(`/api/admin/treasury/ledger/${encodeURIComponent(txId)}/reverse`, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      });
      setReverseTarget(null);
      notify('تم إنشاء قيد عكسي محاسبي دون حذف القيد الأصلي');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر إنشاء القيد العكسي', 'err');
    } finally {
      setBusy(false);
    }
  };

  const activeProgram = programs.find((p) => p.id === selectedProgramId) || null;
  const readOnly = Boolean(dashboard?.isReadOnly);

  const tabs: Array<{ key: TabKey; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { key: 'overview', label: 'نظرة عامة والخزينة', icon: Landmark },
    { key: 'assets', label: 'العملات والأرصدة', icon: Coins },
    { key: 'deposits', label: 'الإيداعات المؤسسية', icon: ArrowDownLeft },
    { key: 'disbursements', label: 'الصرف المؤسسي', icon: ArrowUpRight },
    { key: 'assistance', label: 'برامج المساعدات', icon: HandHeart },
    { key: 'usdt', label: 'شحن وإعدادات USDT', icon: ShieldCheck },
    { key: 'ledger', label: 'دفتر الأستاذ والتدقيق', icon: BookOpen },
  ];

  return (
    <div dir="rtl" className="space-y-5 text-slate-900">
      {/* Header Banner */}
      <div className="rounded-2xl bg-[#172C46] text-white p-5 border border-[#C6A66B]/40 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <div className="text-xs font-semibold text-[#C6A66B] tracking-wide mb-1">
            ALRUKN CORPORATE TREASURY · ISOLATED INSTITUTIONAL LEDGER
          </div>
          <h2 className="text-xl font-bold flex items-center gap-2">
            <Landmark className="w-5 h-5 text-[#C6A66B]" />
            الحساب المؤسسي والخزينة وصرف المساعدات
          </h2>
          <p className="text-xs text-slate-300 mt-1">
            حساب معزول بالكامل عن محافظ المواطنين والتجار · قيد مزدوج غير قابل للتعديل · رقابة مزدوجة (Maker-Checker)
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {dashboard && (
            <span
              className={`px-3 py-1.5 rounded-lg text-xs font-bold border ${
                dashboard.reconciliation.balanced
                  ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/40'
                  : 'bg-rose-500/20 text-rose-200 border-rose-400/40'
              }`}
            >
              {dashboard.reconciliation.balanced ? 'القيد المزدوج متوازن ✓' : 'يتطلب مراجعة توازن'}
            </span>
          )}
          {dashboard && (
            <span className="px-3 py-1.5 rounded-lg text-xs font-bold bg-white/10 text-[#E8D5B0] border border-white/15">
              الدور: {dashboard.actorRole}
              {readOnly ? ' (قراءة فقط)' : ''}
            </span>
          )}
          <button
            type="button"
            onClick={() => void loadAll()}
            disabled={loading || busy}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#C6A66B] hover:bg-[#b5955a] text-[#0F1E33] text-xs font-bold cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            تحديث
          </button>
        </div>
      </div>

      {/* Notices */}
      {errorBanner && (
        <div className="rounded-xl bg-rose-50 border border-rose-200 text-rose-800 px-4 py-3 text-sm flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <span>{errorBanner}</span>
          </div>
          <button type="button" onClick={() => setErrorBanner(null)} className="text-xs font-bold underline cursor-pointer">
            إغلاق
          </button>
        </div>
      )}
      {successBanner && (
        <div className="rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 px-4 py-3 text-sm flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{successBanner}</span>
          </div>
          <button type="button" onClick={() => setSuccessBanner(null)} className="text-xs font-bold underline cursor-pointer">
            إغلاق
          </button>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-2 bg-[#F8F7F3] p-2 rounded-2xl border border-[#E5DEC9]">
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = tab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                active
                  ? 'bg-[#172C46] text-[#F8F7F3] shadow-sm'
                  : 'text-slate-700 hover:bg-white hover:text-[#172C46]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {loading && !dashboard ? (
        <div className="py-16 flex flex-col items-center justify-center text-slate-500 gap-2">
          <Loader2 className="w-6 h-6 animate-spin text-[#172C46]" />
          <span className="text-sm">جاري تحميل بيانات الخزينة المؤسسية...</span>
        </div>
      ) : null}

      {/* Inline Rejection Modal */}
      {rejectTarget && (
        <div className="rounded-2xl bg-rose-50 border border-rose-300 p-4 space-y-3">
          <div className="text-sm font-bold text-rose-900">تأكيد الرفض مع ذكر السبب</div>
          <input
            type="text"
            value={rejectTarget.reason}
            onChange={(e) => setRejectTarget({ ...rejectTarget, reason: e.target.value })}
            placeholder="سبب الرفض الإداري أو المالي..."
            className="w-full px-3 py-2 rounded-xl border border-rose-200 bg-white text-sm"
          />
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                rejectTarget.kind === 'deposit'
                  ? void handleDepositAction(rejectTarget.id, 'REJECT', rejectTarget.reason)
                  : void handleDisbReject(rejectTarget.id, rejectTarget.reason)
              }
              className="px-4 py-2 rounded-xl bg-rose-700 text-white text-xs font-bold cursor-pointer"
            >
              تأكيد الرفض
            </button>
            <button
              type="button"
              onClick={() => setRejectTarget(null)}
              className="px-4 py-2 rounded-xl bg-white border border-slate-300 text-xs font-bold cursor-pointer"
            >
              إلغاء
            </button>
          </div>
        </div>
      )}

      {/* TAB 1: OVERVIEW */}
      {tab === 'overview' && dashboard && (
        <div className="space-y-5">
          {/* Quick KPIs */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-2xl bg-white border border-slate-200 p-4">
              <div className="text-xs text-slate-500">إيداعات بانتظار المراجعة</div>
              <div className="text-2xl font-bold text-[#172C46] mt-1">{dashboard.counts.pendingDeposits}</div>
            </div>
            <div className="rounded-2xl bg-white border border-slate-200 p-4">
              <div className="text-xs text-slate-500">أوامر صرف بانتظار الاعتماد</div>
              <div className="text-2xl font-bold text-amber-700 mt-1">{dashboard.counts.pendingDisbursements}</div>
            </div>
            <div className="rounded-2xl bg-white border border-slate-200 p-4">
              <div className="text-xs text-slate-500">برامج المساعدات النشطة</div>
              <div className="text-2xl font-bold text-emerald-700 mt-1">{dashboard.counts.activePrograms}</div>
            </div>
            <div className="rounded-2xl bg-white border border-slate-200 p-4">
              <div className="text-xs text-slate-500">المستفيدون المدفوعون / الكل</div>
              <div className="text-2xl font-bold text-[#172C46] mt-1">
                {dashboard.counts.paidBeneficiaries} / {dashboard.counts.totalBeneficiaries}
              </div>
            </div>
          </div>

          {/* Multi-currency Balance Sheet */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {dashboard.balances.map((b) => (
              <div key={b.assetCode} className="rounded-2xl bg-[#F8F7F3] border border-[#E5DEC9] p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-sm font-bold text-[#172C46]">{b.nameAr}</div>
                    <div className="text-xs text-slate-500 font-mono">{b.assetCode} · {b.assetType}</div>
                  </div>
                  <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-[#172C46] text-[#E8D5B0]">
                    {b.symbol}
                  </span>
                </div>
                <div className="pt-1 border-t border-[#E5DEC9]">
                  <div className="text-xs text-slate-500">الرصيد المتاح للصرف</div>
                  <div className="text-2xl font-bold font-mono text-[#172C46]">{b.availableFormatted}</div>
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs pt-1">
                  <div className="bg-white rounded-lg p-2 border border-slate-200/80">
                    <div className="text-slate-500">المحجوز</div>
                    <div className="font-mono font-bold text-amber-700">{b.lockedFormatted}</div>
                  </div>
                  <div className="bg-white rounded-lg p-2 border border-slate-200/80">
                    <div className="text-slate-500">الإيداعات</div>
                    <div className="font-mono font-bold text-emerald-700">{b.depositsFormatted}</div>
                  </div>
                  <div className="bg-white rounded-lg p-2 border border-slate-200/80">
                    <div className="text-slate-500">المساعدات</div>
                    <div className="font-mono font-bold text-sky-700">{b.assistanceFormatted}</div>
                  </div>
                  <div className="bg-white rounded-lg p-2 border border-slate-200/80">
                    <div className="text-slate-500">المصروفات / الرسوم</div>
                    <div className="font-mono font-bold text-slate-700">{b.expensesFormatted} / {b.feesFormatted}</div>
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* Period Report & Exports */}
          <div className="rounded-2xl bg-white border border-slate-200 p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="flex items-center gap-2">
                <span className="text-sm font-bold text-[#172C46]">تقرير الفترة المالية:</span>
                {(['daily', 'monthly', 'yearly'] as const).map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setReportPeriod(p)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                      reportPeriod === p ? 'bg-[#172C46] text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    {p === 'daily' ? 'يومي' : p === 'monthly' ? 'شهري' : 'سنوي'}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void downloadExport('csv')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  تصدير Excel (CSV)
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void downloadExport('pdf')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#172C46] hover:bg-[#0F1E33] text-[#E8D5B0] text-xs font-bold cursor-pointer disabled:opacity-60"
                >
                  <FileText className="w-3.5 h-3.5" />
                  تصدير PDF
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="bg-[#F8F7F3] text-[#172C46] border-b border-slate-200">
                  <tr>
                    <th className="p-2.5">العملة</th>
                    <th className="p-2.5">الإيداعات المكتملة</th>
                    <th className="p-2.5">العدد</th>
                    <th className="p-2.5">الصرف المؤسسي المنفذ</th>
                    <th className="p-2.5">العدد</th>
                    <th className="p-2.5">المساعدات المدفوعة</th>
                    <th className="p-2.5">عدد المستفيدين</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {reportRows.map((r) => (
                    <tr key={r.assetCode} className="hover:bg-slate-50">
                      <td className="p-2.5 font-mono font-bold">{r.assetCode}</td>
                      <td className="p-2.5 font-mono text-emerald-700">{r.depositsFormatted}</td>
                      <td className="p-2.5">{r.depositCount}</td>
                      <td className="p-2.5 font-mono text-slate-800">{r.disbursementsFormatted}</td>
                      <td className="p-2.5">{r.disbursementCount}</td>
                      <td className="p-2.5 font-mono text-sky-700">{r.assistanceFormatted}</td>
                      <td className="p-2.5">{r.assistanceCount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: ASSETS */}
      {tab === 'assets' && (
        <div className="space-y-4">
          {!readOnly && dashboard?.canApprove && (
            <form onSubmit={handleAddAsset} className="rounded-2xl bg-[#F8F7F3] border border-[#E5DEC9] p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
              <div className="lg:col-span-6 text-sm font-bold text-[#172C46] flex items-center gap-1.5">
                <Plus className="w-4 h-4 text-[#C6A66B]" />
                إضافة عملة جديدة (دعم مستقبلي للعملات النقدية والرقمية)
              </div>
              <input
                required
                value={newAsset.code}
                onChange={(e) => setNewAsset({ ...newAsset, code: e.target.value.toUpperCase() })}
                placeholder="رمز العملة (مثل SAR)"
                className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono"
              />
              <input
                required
                value={newAsset.nameAr}
                onChange={(e) => setNewAsset({ ...newAsset, nameAr: e.target.value })}
                placeholder="الاسم بالعربية"
                className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs"
              />
              <input
                value={newAsset.symbol}
                onChange={(e) => setNewAsset({ ...newAsset, symbol: e.target.value })}
                placeholder="الرمز (مثل ر.س)"
                className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs"
              />
              <select
                value={newAsset.assetType}
                onChange={(e) => setNewAsset({ ...newAsset, assetType: e.target.value as 'FIAT' | 'CRYPTO' })}
                className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs"
              >
                <option value="FIAT">عملة نقدية (FIAT)</option>
                <option value="CRYPTO">عملة رقمية (CRYPTO)</option>
              </select>
              <input
                type="number"
                min={0}
                max={8}
                value={newAsset.decimals}
                onChange={(e) => setNewAsset({ ...newAsset, decimals: e.target.value })}
                placeholder="الخانات العشرية"
                className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono"
              />
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 rounded-xl bg-[#172C46] text-[#E8D5B0] text-xs font-bold cursor-pointer disabled:opacity-60"
              >
                إضافة العملة
              </button>
            </form>
          )}

          <div className="rounded-2xl bg-white border border-slate-200 overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead className="bg-[#F8F7F3] text-[#172C46] border-b border-slate-200">
                <tr>
                  <th className="p-3">الرمز</th>
                  <th className="p-3">العملة</th>
                  <th className="p-3">النوع / الشبكة</th>
                  <th className="p-3">الخانات</th>
                  <th className="p-3">التفعيل</th>
                  <th className="p-3">الإيداعات</th>
                  <th className="p-3">الصرف</th>
                  <th className="p-3">السحب</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {assets.map((a) => (
                  <tr key={a.code} className="hover:bg-slate-50">
                    <td className="p-3 font-mono font-bold text-[#172C46]">{a.code}</td>
                    <td className="p-3">{a.nameAr} ({a.symbol})</td>
                    <td className="p-3 font-mono">{a.assetType}{a.network ? ` · ${a.network}` : ''}</td>
                    <td className="p-3 font-mono">{a.decimals}</td>
                    {(['enabled', 'depositsEnabled', 'disbursementsEnabled', 'withdrawalsEnabled'] as const).map((flag) => (
                      <td key={flag} className="p-3">
                        <button
                          type="button"
                          disabled={busy || readOnly || !dashboard?.canApprove}
                          onClick={() => void toggleAssetFlag(a, flag)}
                          className={`px-2.5 py-1 rounded-lg font-bold text-[11px] border cursor-pointer disabled:cursor-not-allowed ${
                            a[flag]
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : 'bg-slate-100 text-slate-600 border-slate-200'
                          }`}
                        >
                          {a[flag] ? 'مفعل' : 'متوقف'}
                        </button>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: CORPORATE DEPOSITS */}
      {tab === 'deposits' && (
        <div className="space-y-4">
          {!readOnly && (
            <form onSubmit={handleCreateDeposit} className="rounded-2xl bg-[#F8F7F3] border border-[#E5DEC9] p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="lg:col-span-4 text-sm font-bold text-[#172C46]">تسجيل إيداع مؤسسي جديد (منع تكرار المرجع وtx_hash)</div>
              <select
                value={depositForm.assetCode}
                onChange={(e) => setDepositForm({ ...depositForm, assetCode: e.target.value })}
                className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono"
              >
                {assets.map((a) => (
                  <option key={a.code} value={a.code}>{a.code} - {a.nameAr}</option>
                ))}
              </select>
              <select
                value={depositForm.sourceType}
                onChange={(e) => setDepositForm({ ...depositForm, sourceType: e.target.value as DepositRecord['sourceType'] })}
                className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs"
              >
                <option value="CASH">إيداع نقدي</option>
                <option value="BANK_OR_GATEWAY">وسيلة دفع / تحويل بنكي</option>
                <option value="USDT_EXTERNAL">إيداع USDT خارجي (TRC20)</option>
                <option value="INTERNAL_CORPORATE">تحويل داخلي لحساب الشركة</option>
              </select>
              <input
                required
                value={depositForm.amount}
                onChange={(e) => setDepositForm({ ...depositForm, amount: e.target.value })}
                placeholder="المبلغ"
                className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono"
              />
              <input
                required
                value={depositForm.paymentReference}
                onChange={(e) => setDepositForm({ ...depositForm, paymentReference: e.target.value })}
                placeholder="رقم المرجع الفريد"
                className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono"
              />
              {depositForm.sourceType === 'USDT_EXTERNAL' && (
                <input
                  required
                  value={depositForm.txHash}
                  onChange={(e) => setDepositForm({ ...depositForm, txHash: e.target.value })}
                  placeholder="معرف المعاملة على الشبكة tx_hash"
                  className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono lg:col-span-2"
                />
              )}
              <input
                value={depositForm.notes}
                onChange={(e) => setDepositForm({ ...depositForm, notes: e.target.value })}
                placeholder="ملاحظات الإيداع (اختياري)"
                className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs"
              />
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 rounded-xl bg-[#172C46] text-[#E8D5B0] text-xs font-bold cursor-pointer disabled:opacity-60"
              >
                تسجيل الإيداع
              </button>
            </form>
          )}

          <div className="rounded-2xl bg-white border border-slate-200 overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead className="bg-[#F8F7F3] text-[#172C46] border-b border-slate-200">
                <tr>
                  <th className="p-3">المرجع</th>
                  <th className="p-3">المصدر</th>
                  <th className="p-3">المبلغ</th>
                  <th className="p-3">الحالة</th>
                  <th className="p-3">بواسطة</th>
                  <th className="p-3">الإجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {deposits.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="p-8 text-center text-slate-400">لا توجد إيداعات مؤسسية مسجلة بعد</td>
                  </tr>
                ) : (
                  deposits.map((d) => {
                    const st = DEPOSIT_STATUS_AR[d.status] || DEPOSIT_STATUS_AR.PENDING;
                    return (
                      <tr key={d.id} className="hover:bg-slate-50">
                        <td className="p-3 font-mono">
                          <div className="font-bold text-[#172C46]">{d.paymentReference}</div>
                          {d.txHash && <div className="text-[11px] text-slate-500">tx: {d.txHash.slice(0, 14)}…</div>}
                        </td>
                        <td className="p-3">{SOURCE_TYPE_AR[d.sourceType] || d.sourceType}</td>
                        <td className="p-3 font-mono font-bold text-emerald-700">
                          {formatAssetUnits(d.amountUnits, assetDecimals(d.assetCode), { commas: true, trimZeros: true })} {d.assetCode}
                        </td>
                        <td className="p-3">
                          <span className={`px-2 py-0.5 rounded-lg border font-bold text-[11px] ${st.cls}`}>{st.label}</span>
                        </td>
                        <td className="p-3 text-slate-600">{d.requestedByEmail}</td>
                        <td className="p-3">
                          {!readOnly && dashboard?.canApprove && d.status !== 'COMPLETED' && d.status !== 'REJECTED' ? (
                            <div className="flex flex-wrap gap-1.5">
                              {d.status === 'PENDING' && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleDepositAction(d.id, 'UNDER_REVIEW')}
                                  className="px-2 py-1 rounded bg-sky-100 text-sky-800 font-bold text-[11px] cursor-pointer"
                                >
                                  مراجعة
                                </button>
                              )}
                              {d.sourceType === 'USDT_EXTERNAL' && !d.verifiedOnChain ? (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleDepositAction(d.id, 'COMPLETE', undefined, true)}
                                  className="px-2 py-1 rounded bg-emerald-700 text-white font-bold text-[11px] cursor-pointer"
                                >
                                  تأكيد الشبكة وترحيل
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleDepositAction(d.id, 'COMPLETE')}
                                  className="px-2 py-1 rounded bg-emerald-700 text-white font-bold text-[11px] cursor-pointer"
                                >
                                  اعتماد وترحيل
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => setRejectTarget({ kind: 'deposit', id: d.id, reason: '' })}
                                className="px-2 py-1 rounded bg-rose-100 text-rose-800 font-bold text-[11px] cursor-pointer"
                              >
                                رفض
                              </button>
                            </div>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: DISBURSEMENTS (MAKER-CHECKER) */}
      {tab === 'disbursements' && (
        <div className="space-y-4">
          {!readOnly && (
            <form onSubmit={handleCreateDisbursement} className="rounded-2xl bg-[#F8F7F3] border border-[#E5DEC9] p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="lg:col-span-4 text-sm font-bold text-[#172C46]">
                إنشاء أمر صرف مؤسسي (رقابة مزدوجة Maker-Checker: يمنع منشئ الطلب من اعتماده بنفسه)
              </div>
              <select
                value={disbForm.assetCode}
                onChange={(e) => setDisbForm({ ...disbForm, assetCode: e.target.value })}
                className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono"
              >
                {assets.map((a) => (
                  <option key={a.code} value={a.code}>{a.code} - {a.nameAr}</option>
                ))}
              </select>
              <select
                value={disbForm.recipientType}
                onChange={(e) => setDisbForm({ ...disbForm, recipientType: e.target.value })}
                className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs"
              >
                {Object.entries(RECIPIENT_TYPE_AR).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
              <input
                required
                value={disbForm.recipientName}
                onChange={(e) => setDisbForm({ ...disbForm, recipientName: e.target.value })}
                placeholder="اسم المستفيد"
                className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs"
              />
              <input
                required
                value={disbForm.recipientRef}
                onChange={(e) => setDisbForm({ ...disbForm, recipientRef: e.target.value })}
                placeholder="رقم الجوال / الحساب / عنوان TRC20"
                className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono"
              />
              <input
                required
                value={disbForm.amount}
                onChange={(e) => setDisbForm({ ...disbForm, amount: e.target.value })}
                placeholder="المبلغ"
                className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono"
              />
              <input
                required
                value={disbForm.purpose}
                onChange={(e) => setDisbForm({ ...disbForm, purpose: e.target.value })}
                placeholder="الغرض من الصرف"
                className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs lg:col-span-2"
              />
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 rounded-xl bg-[#172C46] text-[#E8D5B0] text-xs font-bold cursor-pointer disabled:opacity-60"
              >
                إرسال الطلب للاعتماد
              </button>
            </form>
          )}

          <div className="rounded-2xl bg-white border border-slate-200 overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead className="bg-[#F8F7F3] text-[#172C46] border-b border-slate-200">
                <tr>
                  <th className="p-3">المستفيد</th>
                  <th className="p-3">النوع</th>
                  <th className="p-3">المبلغ</th>
                  <th className="p-3">الغرض</th>
                  <th className="p-3">الحالة</th>
                  <th className="p-3">المنشئ</th>
                  <th className="p-3">الإجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {disbursements.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="p-8 text-center text-slate-400">لا توجد أوامر صرف مؤسسية مسجلة بعد</td>
                  </tr>
                ) : (
                  disbursements.map((d) => {
                    const st = DISB_STATUS_AR[d.status] || DISB_STATUS_AR.PENDING_APPROVAL;
                    return (
                      <tr key={d.id} className="hover:bg-slate-50">
                        <td className="p-3">
                          <div className="font-bold text-[#172C46]">{d.recipientName}</div>
                          <div className="font-mono text-[11px] text-slate-500">{d.recipientRef}</div>
                        </td>
                        <td className="p-3">{RECIPIENT_TYPE_AR[d.recipientType] || d.recipientType}</td>
                        <td className="p-3 font-mono font-bold text-[#172C46]">
                          {formatAssetUnits(d.amountUnits, assetDecimals(d.assetCode), { commas: true, trimZeros: true })} {d.assetCode}
                        </td>
                        <td className="p-3">{d.purpose}</td>
                        <td className="p-3">
                          <span className={`px-2 py-0.5 rounded-lg border font-bold text-[11px] ${st.cls}`}>{st.label}</span>
                        </td>
                        <td className="p-3 text-slate-600">{d.requestedByEmail}</td>
                        <td className="p-3">
                          {!readOnly && dashboard?.canApprove && d.status === 'PENDING_APPROVAL' ? (
                            <div className="flex gap-1.5">
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleDisbApprove(d.id)}
                                className="px-2.5 py-1 rounded bg-emerald-700 text-white font-bold text-[11px] cursor-pointer"
                              >
                                اعتماد وتنفيذ
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => setRejectTarget({ kind: 'disb', id: d.id, reason: '' })}
                                className="px-2.5 py-1 rounded bg-rose-100 text-rose-800 font-bold text-[11px] cursor-pointer"
                              >
                                رفض
                              </button>
                            </div>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 5: CITIZEN ASSISTANCE PROGRAMS */}
      {tab === 'assistance' && (
        <div className="space-y-4">
          {!readOnly && (
            <form onSubmit={handleCreateProgram} className="rounded-2xl bg-[#F8F7F3] border border-[#E5DEC9] p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <div className="lg:col-span-5 text-sm font-bold text-[#172C46]">إنشاء برنامج مساعدات مالية جديد</div>
              <input
                required
                value={programForm.titleAr}
                onChange={(e) => setProgramForm({ ...programForm, titleAr: e.target.value })}
                placeholder="اسم البرنامج (مثل: مساعدات رمضان 2027)"
                className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs lg:col-span-2"
              />
              <select
                value={programForm.assetCode}
                onChange={(e) => setProgramForm({ ...programForm, assetCode: e.target.value })}
                className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono"
              >
                {assets.map((a) => (
                  <option key={a.code} value={a.code}>{a.code}</option>
                ))}
              </select>
              <input
                required
                value={programForm.budget}
                onChange={(e) => setProgramForm({ ...programForm, budget: e.target.value })}
                placeholder="الميزانية المعتمدة"
                className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono"
              />
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 rounded-xl bg-[#172C46] text-[#E8D5B0] text-xs font-bold cursor-pointer disabled:opacity-60"
              >
                إنشاء البرنامج
              </button>
            </form>
          )}

          {/* Program Selector Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {programs.map((p) => {
              const dec = assetDecimals(p.assetCode);
              const budgetBig = BigInt(p.budgetUnits || '1');
              const pct = Number((BigInt(p.disbursedUnits || '0') * 100n) / (budgetBig > 0n ? budgetBig : 1n));
              const selected = p.id === selectedProgramId;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setSelectedProgramId(p.id)}
                  className={`text-right rounded-2xl p-4 border transition cursor-pointer ${
                    selected
                      ? 'bg-[#172C46] text-white border-[#C6A66B]'
                      : 'bg-white text-slate-900 border-slate-200 hover:border-[#C6A66B]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-mono opacity-80">{p.code}</span>
                    <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-[#C6A66B]/20 text-[#C6A66B]">
                      {AID_STATUS_AR[p.status] || p.status}
                    </span>
                  </div>
                  <div className="text-sm font-bold mt-1">{p.titleAr}</div>
                  <div className="text-xs mt-2 font-mono opacity-90">
                    الميزانية: {formatAssetUnits(p.budgetUnits, dec, { commas: true, trimZeros: true })} {p.assetCode}
                  </div>
                  <div className="text-[11px] opacity-80">
                    المصروف: {formatAssetUnits(p.disbursedUnits, dec, { commas: true, trimZeros: true })} · المتبقي: {formatAssetUnits(p.remainingBudgetUnits, dec, { commas: true, trimZeros: true })}
                  </div>
                  <div className="h-1.5 w-full bg-slate-200/30 rounded-full mt-2 overflow-hidden">
                    <div className="h-full bg-[#C6A66B]" style={{ width: `${Math.min(100, pct)}%` }} />
                  </div>
                  <div className="text-[11px] mt-1.5 opacity-80">
                    المستفيدون: {p.paidCount} مدفوع / {p.beneficiaryCount} إجمالي
                  </div>
                </button>
              );
            })}
          </div>

          {activeProgram && (
            <div className="rounded-2xl bg-white border border-slate-200 p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-base font-bold text-[#172C46]">{activeProgram.titleAr}</h3>
                  <div className="text-xs text-slate-500 font-mono">
                    {activeProgram.code} · {activeProgram.assetCode} · {AID_STATUS_AR[activeProgram.status] || activeProgram.status}
                  </div>
                </div>
                {!readOnly && dashboard?.canApprove && (
                  <div className="flex gap-2">
                    {(activeProgram.status === 'DRAFT' || activeProgram.status === 'PENDING_APPROVAL') && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleApproveProgram(activeProgram.id)}
                        className="px-3.5 py-2 rounded-xl bg-sky-700 text-white text-xs font-bold cursor-pointer"
                      >
                        اعتماد البرنامج
                      </button>
                    )}
                    {(activeProgram.status === 'APPROVED' || activeProgram.status === 'FAILED') && (
                      confirmExecuteProgId === activeProgram.id ? (
                        <div className="flex items-center gap-2 bg-amber-50 border border-amber-300 px-3 py-1.5 rounded-xl">
                          <span className="text-xs font-bold text-amber-900">تأكيد الصرف الجماعي؟</span>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleExecuteProgram(activeProgram.id)}
                            className="px-2.5 py-1 rounded-lg bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                          >
                            نعم، تنفيذ الصرف
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmExecuteProgId(null)}
                            className="px-2.5 py-1 rounded-lg bg-white border text-xs font-bold cursor-pointer"
                          >
                            إلغاء
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setConfirmExecuteProgId(activeProgram.id)}
                          className="px-3.5 py-2 rounded-xl bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                        >
                          تنفيذ صرف الدفعة
                        </button>
                      )
                    )}
                  </div>
                )}
              </div>

              {!readOnly && activeProgram.status !== 'PAID' && activeProgram.status !== 'CANCELLED' && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <form onSubmit={handleAddBeneficiary} className="rounded-xl bg-[#F8F7F3] border border-[#E5DEC9] p-3 grid grid-cols-2 gap-2.5">
                    <div className="col-span-2 text-xs font-bold text-[#172C46]">إضافة مستفيد واحد</div>
                    <input
                      required
                      value={benForm.fullName}
                      onChange={(e) => setBenForm({ ...benForm, fullName: e.target.value })}
                      placeholder="الاسم الكامل"
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                    />
                    <input
                      required
                      value={benForm.phone}
                      onChange={(e) => setBenForm({ ...benForm, phone: e.target.value })}
                      placeholder="رقم الجوال (059...)"
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-mono"
                    />
                    <input
                      value={benForm.accountNumber}
                      onChange={(e) => setBenForm({ ...benForm, accountNumber: e.target.value })}
                      placeholder="رقم المحفظة (اختياري)"
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-mono"
                    />
                    <input
                      required
                      value={benForm.amount}
                      onChange={(e) => setBenForm({ ...benForm, amount: e.target.value })}
                      placeholder={`المبلغ (${activeProgram.assetCode})`}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-mono"
                    />
                    <button type="submit" disabled={busy} className="col-span-2 py-1.5 rounded-lg bg-[#172C46] text-[#E8D5B0] text-xs font-bold cursor-pointer">
                      إضافة المستفيد
                    </button>
                  </form>

                  <div className="rounded-xl bg-[#F8F7F3] border border-[#E5DEC9] p-3 space-y-2">
                    <div className="text-xs font-bold text-[#172C46] flex items-center gap-1.5">
                      <Upload className="w-3.5 h-3.5" />
                      استيراد جماعي من Excel / CSV (الاسم,الجوال,رقم الحساب,المبلغ)
                    </div>
                    <textarea
                      rows={3}
                      value={csvBulkText}
                      onChange={(e) => setCsvBulkText(e.target.value)}
                      placeholder={'محمد أحمد,0599001122,RUKN-1001,250\nفاطمة علي,0599003344,RUKN-1002,250'}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-mono"
                    />
                    <button
                      type="button"
                      disabled={busy || !csvBulkText.trim()}
                      onClick={() => void handleImportCsv()}
                      className="w-full py-1.5 rounded-lg bg-[#C6A66B] text-[#0F1E33] text-xs font-bold cursor-pointer disabled:opacity-60"
                    >
                      فحص التكرار واستيراد القائمة
                    </button>
                  </div>
                </div>
              )}

              <div className="overflow-x-auto">
                <table className="w-full text-xs text-right">
                  <thead className="bg-[#F8F7F3] text-[#172C46] border-b border-slate-200">
                    <tr>
                      <th className="p-2.5">المرجع</th>
                      <th className="p-2.5">الاسم</th>
                      <th className="p-2.5">الجوال</th>
                      <th className="p-2.5">المبلغ</th>
                      <th className="p-2.5">الحالة</th>
                      <th className="p-2.5">ملاحظة</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {activeProgram.beneficiaries.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="p-6 text-center text-slate-400">لا يوجد مستفيدون مضافون في هذا البرنامج</td>
                      </tr>
                    ) : (
                      activeProgram.beneficiaries.map((b) => (
                        <tr key={b.id} className="hover:bg-slate-50">
                          <td className="p-2.5 font-mono text-[11px]">{b.beneficiaryRef}</td>
                          <td className="p-2.5 font-bold">{b.fullName}</td>
                          <td className="p-2.5 font-mono">{b.phoneE164}</td>
                          <td className="p-2.5 font-mono font-bold text-[#172C46]">
                            {formatAssetUnits(b.amountUnits, assetDecimals(activeProgram.assetCode), { commas: true, trimZeros: true })} {activeProgram.assetCode}
                          </td>
                          <td className="p-2.5">
                            <span className={`px-2 py-0.5 rounded text-[11px] font-bold ${b.status === 'PAID' ? 'bg-emerald-50 text-emerald-800' : b.status === 'FAILED' ? 'bg-rose-50 text-rose-800' : 'bg-amber-50 text-amber-800'}`}>
                              {AID_STATUS_AR[b.status] || b.status}
                            </span>
                          </td>
                          <td className="p-2.5 text-rose-700">{b.errorMessage || (b.paidAtIso ? `دُفع في ${b.paidAtIso.slice(0, 10)}` : '—')}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 6: USDT TOP-UP & SETTINGS */}
      {tab === 'usdt' && (
        <div className="rounded-2xl bg-white border border-slate-200 p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-[#172C46]">إعدادات شحن واستقبال وصرف USDT (TRON TRC20)</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                مربوط مباشرة بوحدة الحفظ المؤسسي (Custodial Engine) الموجودة في المنصة دون أي تكرار أو مفاتيح مكشوفة
              </p>
            </div>
            {onOpenUsdtCustody && (
              <button
                type="button"
                onClick={onOpenUsdtCustody}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#172C46] text-[#E8D5B0] text-xs font-bold cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                فتح إدارة USDT / TRON الكاملة
              </button>
            )}
          </div>

          {usdtQuick ? (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              <div className="rounded-xl bg-[#F8F7F3] border border-[#E5DEC9] p-4">
                <div className="text-slate-500">الشبكة النشطة حالياً</div>
                <div className="text-lg font-mono font-bold text-[#172C46] mt-1">{usdtQuick.activeNetwork || 'TRON_NILE'}</div>
                <div className="text-[11px] text-slate-500 mt-1">عقد USDT فقط · 6 خانات عشرية</div>
              </div>
              <div className="rounded-xl bg-[#F8F7F3] border border-[#E5DEC9] p-4">
                <div className="text-slate-500">التأكيدات المطلوبة</div>
                <div className="text-lg font-mono font-bold text-[#172C46] mt-1">
                  {usdtQuick.settings?.[usdtQuick.activeNetwork || 'TRON_NILE']?.requiredConfirmations ?? 19} Block
                </div>
                <div className="text-[11px] text-slate-500 mt-1">
                  الإيداع: {usdtQuick.settings?.[usdtQuick.activeNetwork || 'TRON_NILE']?.depositsEnabled ? 'مفعل' : 'متوقف'} · السحب: {usdtQuick.settings?.[usdtQuick.activeNetwork || 'TRON_NILE']?.withdrawalsEnabled ? 'مفعل' : 'مقفل افتراضياً'}
                </div>
              </div>
              <div className="rounded-xl bg-[#F8F7F3] border border-[#E5DEC9] p-4">
                <div className="text-slate-500">جاهزية التوقيع والحفظ</div>
                <div className="text-sm font-bold text-[#172C46] mt-1">
                  الاشتقاق: {usdtQuick.custody?.hasDepositDerivation ? 'مفعل ✓' : 'غير مضبوط بعد'}
                </div>
                <div className="text-sm font-bold text-[#172C46]">
                  موقّع السحب: {usdtQuick.custody?.hasWithdrawalSigner ? 'مفعل ✓' : 'غير مضبوط بعد'}
                </div>
              </div>
            </div>
          ) : (
            <div className="rounded-xl bg-amber-50 border border-amber-200 p-4 text-xs text-amber-900">
              يمكنك ضبط مفاتيح الخادم وشبكة Nile/Mainnet ومتابعة العناوين والتحويلات من شاشة "إدارة USDT / TRON الكاملة".
            </div>
          )}
        </div>
      )}

      {/* TAB 7: LEDGER & AUDIT */}
      {tab === 'ledger' && (
        <div className="space-y-4">
          {reverseTarget && (
            <div className="rounded-2xl bg-amber-50 border border-amber-300 p-4 space-y-2">
              <div className="text-xs font-bold text-amber-900">إنشاء قيد عكسي للقيد: {reverseTarget.txId} (دون حذف السجل الأصلي)</div>
              <input
                type="text"
                value={reverseTarget.reason}
                onChange={(e) => setReverseTarget({ ...reverseTarget, reason: e.target.value })}
                placeholder="سبب القيد العكسي..."
                className="w-full px-3 py-2 rounded-xl border border-amber-200 bg-white text-xs"
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleReverseLedger(reverseTarget.txId, reverseTarget.reason)}
                  className="px-3 py-1.5 rounded-lg bg-amber-700 text-white text-xs font-bold cursor-pointer"
                >
                  تنفيذ القيد العكسي
                </button>
                <button
                  type="button"
                  onClick={() => setReverseTarget(null)}
                  className="px-3 py-1.5 rounded-lg bg-white border text-xs font-bold cursor-pointer"
                >
                  إلغاء
                </button>
              </div>
            </div>
          )}

          <div className="rounded-2xl bg-white border border-slate-200 overflow-x-auto">
            <div className="p-3 border-b border-slate-200 bg-[#F8F7F3] text-sm font-bold text-[#172C46]">
              دفتر الأستاذ المزدوج غير القابل للتعديل ({ledger.length})
            </div>
            <table className="w-full text-xs text-right">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="p-2.5">رقم القيد</th>
                  <th className="p-2.5">الفئة</th>
                  <th className="p-2.5">العملة</th>
                  <th className="p-2.5">الوصف</th>
                  <th className="p-2.5">الطرفين (مدين / دائن)</th>
                  <th className="p-2.5">إجراء</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {ledger.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="p-6 text-center text-slate-400">لا توجد قيود مسجلة بعد</td>
                  </tr>
                ) : (
                  ledger.map((tx) => (
                    <tr key={tx.txId} className="hover:bg-slate-50">
                      <td className="p-2.5 font-mono text-[11px]">{tx.txId}</td>
                      <td className="p-2.5 font-mono text-[11px]">{tx.category}</td>
                      <td className="p-2.5 font-mono font-bold">{tx.assetCode}</td>
                      <td className="p-2.5">{tx.description}</td>
                      <td className="p-2.5 font-mono text-[10px]">
                        {tx.lines.map((l, i) => (
                          <div key={i} className={l.direction === 'DEBIT' ? 'text-rose-700' : 'text-emerald-700'}>
                            {l.direction === 'DEBIT' ? 'مدين' : 'دائن'}: {l.accountKey} ({formatAssetUnits(l.amountUnits, assetDecimals(tx.assetCode), { trimZeros: true })})
                          </div>
                        ))}
                      </td>
                      <td className="p-2.5">
                        {!readOnly && dashboard?.canApprove && tx.category !== 'REVERSAL' ? (
                          <button
                            type="button"
                            onClick={() => setReverseTarget({ txId: tx.txId, reason: '' })}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-amber-100 text-amber-900 text-[11px] font-bold cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" />
                            عكس القيد
                          </button>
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

          <div className="rounded-2xl bg-white border border-slate-200 overflow-x-auto">
            <div className="p-3 border-b border-slate-200 bg-[#F8F7F3] text-sm font-bold text-[#172C46]">
              سجل التدقيق المالي ({auditLogs.length})
            </div>
            <table className="w-full text-xs text-right">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="p-2.5">الوقت</th>
                  <th className="p-2.5">الإجراء</th>
                  <th className="p-2.5">المنفذ</th>
                  <th className="p-2.5">التفاصيل</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {auditLogs.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="p-6 text-center text-slate-400">لا توجد أحداث تدقيق بعد</td>
                  </tr>
                ) : (
                  auditLogs.slice(0, 60).map((l) => (
                    <tr key={l.id} className="hover:bg-slate-50">
                      <td className="p-2.5 font-mono text-[11px] text-slate-500">{l.createdAtIso.slice(0, 19).replace('T', ' ')}</td>
                      <td className="p-2.5 font-mono text-[11px] font-bold text-[#172C46]">{l.action}</td>
                      <td className="p-2.5 text-slate-600">{l.actorEmail} ({l.actorRole})</td>
                      <td className="p-2.5">{l.summary}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
