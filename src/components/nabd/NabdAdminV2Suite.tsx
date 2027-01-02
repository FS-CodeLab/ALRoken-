import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  ArrowLeftRight,
  Ban,
  BarChart3,
  CheckCircle2,
  Coins,
  CreditCard,
  Download,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  HandHeart,
  Home,
  KeyRound,
  Layers,
  Loader2,
  Lock,
  Percent,
  Plug,
  Plus,
  RefreshCw,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Store,
  Trash2,
  Unlock,
  Upload,
  UserCheck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { getAuthHeaders } from '../../lib/firebase';
import { parseApiJson, parseOptionalApiJson } from '../../lib/httpClient';
import { NabdAdminSuite } from './NabdAdminSuite';
import { NabdLogo } from './NabdLogo';

type V2Section =
  | 'dashboard'
  | 'citizens'
  | 'frozen'
  | 'cards'
  | 'transactions'
  | 'statements'
  | 'fees'
  | 'aid_programs'
  | 'beneficiaries'
  | 'excel_import'
  | 'reports'
  | 'documents'
  | 'legacy_suite'
  | 'rbac'
  | 'audit'
  | 'branding';

interface CitizenRow {
  id: string;
  customerCode: string;
  walletNumber: string;
  fullNameQuad: string;
  nationalIdNormalized: string;
  phoneE164: string;
  email?: string;
  governorate?: string;
  status: string;
  hasActiveAid: boolean;
  balancesMinor: Record<'ILS' | 'USD' | 'JOD' | 'EGP', number>;
  registeredAt: string;
}

interface Overview {
  totalCitizens: number;
  activeCitizens: number;
  frozenCount: number;
  disabledOrAnonCount: number;
  activeRestrictionsCount: number;
  totalTransactions: number;
  totalStatements: number;
  totalVirtualCards: number;
  pendingCardRequests: number;
  totalAidPrograms: number;
  totalBeneficiaries: number;
  totalDisbursements: number;
  totalDocuments: number;
  totalFeesMinor: number;
  totalBalancesMinor: Record<'ILS' | 'USD' | 'JOD' | 'EGP', number>;
  branding: { hasCustomStamp: boolean; companyNameAr: string; supportPhone: string };
}

interface Citizen360 {
  citizen: CitizenRow;
  activeRestrictions: Array<{ id: string; restrictionType: string; reasonInternal: string; citizenSafeMessage: string; expiresAt?: string }>;
  restrictionsHistory: Array<{ id: string; restrictionType: string; active: boolean; reasonInternal: string; createdAt: string; liftedAt?: string }>;
  transactions: Array<{ id: string; referenceNo: string; currency: string; direction: string; opType: string; amountMinor: number; feeMinor: number; status: string; descriptionAr: string; createdAt: string }>;
  cards: Array<{ id: string; currency: string; maskedPan: string; balanceMinor: number; status: string; last4: string }>;
  statements: Array<{ id: string; statementNumber: string; verificationCode: string; currency: string; dateFrom: string; dateTo: string; closingMinor: number; issuedAt: string }>;
}

interface BlockerScan {
  canDelete: boolean;
  blockers: Array<{ code: string; labelAr: string; detail: string }>;
  summary: {
    fullNameQuad: string;
    nationalIdMasked: string;
    phoneMasked: string;
    walletNumber: string;
    txCount: number;
    pendingTxCount: number;
    activeWithdrawalsCount: number;
  };
}

interface FeeRule {
  id: string;
  ruleCode: string;
  opType: string;
  currency: string;
  percentBps: number;
  fixedMinor: number;
  minMinor: number;
  maxMinor?: number;
  active: boolean;
  noteAr?: string;
}

interface AidProgram {
  id: string;
  programCode: string;
  nameAr: string;
  aidType: string;
  currency: string;
  defaultAmountMinor: number;
  budgetTotalMinor: number;
  budgetDisbursedMinor: number;
  fundingSource: string;
}

interface Beneficiary {
  id: string;
  programId?: string;
  fullNameQuad: string;
  nationalIdNormalized: string;
  phoneE164: string;
  governorate?: string;
  aidType: string;
  approvedAmountMinor: number;
  currency: string;
  status: string;
}

interface ExcelReport {
  batchId: string;
  totalRows: number;
  validCount: number;
  duplicateInFileCount: number;
  duplicateDbCount: number;
  needsReviewCount: number;
  rejectedCount: number;
  committedCount: number;
  rows: Array<{ rowNumber: number; fullNameQuad: string; nationalIdNormalized: string; phoneE164: string; verdict: string; reasonAr: string }>;
}

function fmt(minor: number, cur: string = 'USD'): string {
  const div = cur === 'JOD' ? 1000 : 100;
  const dec = cur === 'JOD' ? 3 : 2;
  return `${(minor / div).toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec })} ${cur}`;
}

export const NabdAdminV2Suite: React.FC<{
  onNavigateLegacySection?: (id: string) => void;
}> = ({ onNavigateLegacySection }) => {
  const [section, setSection] = useState<V2Section>('dashboard');
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const [overview, setOverview] = useState<Overview | null>(null);
  const [citizens, setCitizens] = useState<CitizenRow[]>([]);
  const [searchQ, setSearchQ] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [aidFilter, setAidFilter] = useState('ALL');

  // Lists
  const [allCards, setAllCards] = useState<Array<{ id: string; citizenId: string; currency: string; maskedPan: string; last4: string; cardHolderName: string; balanceMinor: number; status: string }>>([]);
  const [feeRules, setFeeRules] = useState<FeeRule[]>([]);
  const [programs, setPrograms] = useState<AidProgram[]>([]);
  const [beneficiaries, setBeneficiaries] = useState<Beneficiary[]>([]);
  const [txs, setTxs] = useState<Array<{ id: string; referenceNo: string; walletNumber: string; currency: string; direction: string; opType: string; amountMinor: number; feeMinor: number; status: string; descriptionAr: string; createdAt: string }>>([]);
  const [docs, setDocs] = useState<Array<{ id: string; titleAr: string; docType: string; referenceNo?: string; storagePath: string; createdAt: string }>>([]);
  const [auditLogs, setAuditLogs] = useState<Array<{ id: string; actorRole: string; action: string; entityType: string; detail: string; createdAt: string }>>([]);
  const [branding, setBranding] = useState<{ companyNameAr: string; supportPhone: string; officialStampPngDataUrl: string | null; officialSignatureLabelAr: string }>({
    companyNameAr: 'نبض كاش',
    supportPhone: '0594344675',
    officialStampPngDataUrl: null,
    officialSignatureLabelAr: 'الإدارة المالية المعتمدة – نبض كاش',
  });

  // Add Citizen Modal
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [newCitizen, setNewCitizen] = useState({ fullNameQuad: '', nationalId: '', phone: '', email: '', governorate: '', address: '' });

  // 360° Citizen Profile Drawer
  const [profile, setProfile] = useState<Citizen360 | null>(null);
  const [depositAmt, setDepositAmt] = useState('');
  const [depositCur, setDepositCur] = useState<'ILS' | 'USD' | 'JOD' | 'EGP'>('ILS');
  const [freezeType, setFreezeType] = useState<'FULL' | 'TRANSFERS' | 'WITHDRAWAL' | 'PURCHASE' | 'DEPOSIT' | 'TEMPORARY'>('FULL');
  const [freezeReason, setFreezeReason] = useState('مراجعة رقابية إدارية');
  const [stmtCur, setStmtCur] = useState<'ILS' | 'USD' | 'JOD' | 'EGP'>('ILS');
  const [stmtFrom, setStmtFrom] = useState(() => new Date(Date.now() - 180 * 86400 * 1000).toISOString().slice(0, 10));
  const [stmtTo, setStmtTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [stmtMode, setStmtMode] = useState<'DETAILED' | 'SUMMARY'>('DETAILED');

  // 6-Stage Deletion Wizard
  const [deleteWizard, setDeleteWizard] = useState<{ citizenId: string; scan: BlockerScan } | null>(null);
  const [deleteMode, setDeleteMode] = useState<'SOFT_DISABLE' | 'PII_ERASURE'>('SOFT_DISABLE');
  const [deleteReason, setDeleteReason] = useState('');
  const [deleteReauth, setDeleteReauth] = useState(false);

  // Fee Form
  const [feeForm, setFeeForm] = useState({ ruleCode: '', opType: 'WITHDRAWAL', currency: 'ILS', percentBps: '100', fixedMinor: '200', minMinor: '200', maxMinor: '2500' });

  // Aid Program Form
  const [progForm, setProgForm] = useState({ nameAr: '', aidType: 'مساعدة نقدية', currency: 'ILS', defaultAmount: '500', budgetTotal: '50000', fundingSource: 'صندوق الإغاثة – نبض كاش' });

  // Excel Import
  const [importBase64, setImportBase64] = useState('');
  const [importProgramId, setImportProgramId] = useState('');
  const [importReport, setImportReport] = useState<ExcelReport | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const headers = await getAuthHeaders();
      const qParams = new URLSearchParams();
      if (searchQ.trim()) qParams.set('q', searchQ.trim());
      if (statusFilter !== 'ALL') qParams.set('status', statusFilter);
      if (aidFilter !== 'ALL') qParams.set('hasAid', aidFilter);

      const [ovRes, cRes, crdRes, fRes, pRes, bRes, txRes, dRes, aRes, brRes] = await Promise.all([
        fetch('/api/admin/nabd/v2/overview', { headers }),
        fetch(`/api/admin/nabd/v2/citizens?${qParams.toString()}`, { headers }),
        fetch('/api/admin/nabd/v2/cards', { headers }),
        fetch('/api/admin/nabd/v2/fees', { headers }),
        fetch('/api/admin/nabd/v2/aid/programs', { headers }),
        fetch('/api/admin/nabd/v2/aid/beneficiaries', { headers }),
        fetch('/api/admin/nabd/v2/transactions', { headers }),
        fetch('/api/admin/nabd/v2/documents', { headers }),
        fetch('/api/admin/nabd/v2/audit-logs', { headers }),
        fetch('/api/admin/nabd/v2/branding', { headers }),
      ]);

      const ov = await parseOptionalApiJson<{ overview?: Overview }>(ovRes);
      const cz = await parseOptionalApiJson<{ citizens?: CitizenRow[] }>(cRes);
      const cr = await parseOptionalApiJson<{ cards?: typeof allCards }>(crdRes);
      const fe = await parseOptionalApiJson<{ rules?: FeeRule[] }>(fRes);
      const pr = await parseOptionalApiJson<{ programs?: AidProgram[] }>(pRes);
      const be = await parseOptionalApiJson<{ beneficiaries?: Beneficiary[] }>(bRes);
      const tr = await parseOptionalApiJson<{ transactions?: typeof txs }>(txRes);
      const dc = await parseOptionalApiJson<{ documents?: typeof docs }>(dRes);
      const au = await parseOptionalApiJson<{ logs?: typeof auditLogs }>(aRes);
      const br = await parseOptionalApiJson<{ branding?: typeof branding }>(brRes);

      if (ov?.overview) setOverview(ov.overview);
      if (cz?.citizens) setCitizens(cz.citizens);
      if (cr?.cards) setAllCards(cr.cards);
      if (fe?.rules) setFeeRules(fe.rules);
      if (pr?.programs) setPrograms(pr.programs);
      if (be?.beneficiaries) setBeneficiaries(be.beneficiaries);
      if (tr?.transactions) setTxs(tr.transactions);
      if (dc?.documents) setDocs(dc.documents);
      if (au?.logs) setAuditLogs(au.logs);
      if (br?.branding) setBranding(br.branding);
    } catch {
      // safe keep
    } finally {
      setLoading(false);
    }
  }, [searchQ, statusFilter, aidFilter]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const openProfile = async (citizenId: string) => {
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/admin/nabd/v2/citizens/${citizenId}/profile`, { headers });
      const data = await parseApiJson<{ profile: Citizen360 }>(res);
      setProfile(data.profile);
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'تعذر فتح الملف.' });
    }
  };

  const handleCreateCitizen = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/admin/nabd/v2/citizens', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify(newCitizen),
      });
      await parseApiJson(res);
      setNotice({ kind: 'success', text: 'تم إنشاء ملف المواطن بنجاح مع ضمان عدم تكرار الهوية والجوال.' });
      setAddModalOpen(false);
      setNewCitizen({ fullNameQuad: '', nationalId: '', phone: '', email: '', governorate: '', address: '' });
      await loadAll();
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'فشل إنشاء المواطن.' });
    }
  };

  const handleDepositOrWithdraw = async (kind: 'deposit' | 'withdraw') => {
    if (!profile) return;
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/admin/nabd/v2/citizens/${profile.citizen.id}/${kind}`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount: Number(depositAmt), currency: depositCur }),
      });
      await parseApiJson(res);
      setNotice({ kind: 'success', text: kind === 'deposit' ? 'تم الإيداع وإرسال إشعار فوري للمواطن.' : 'تم السحب وإرسال إشعار فوري للمواطن.' });
      setDepositAmt('');
      await openProfile(profile.citizen.id);
      await loadAll();
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'فشلت العملية.' });
    }
  };

  const handleApplyRestriction = async () => {
    if (!profile) return;
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/admin/nabd/v2/citizens/${profile.citizen.id}/restrictions`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ restrictionType: freezeType, reasonInternal: freezeReason }),
      });
      await parseApiJson(res);
      setNotice({ kind: 'success', text: `تم تطبيق التقييد (${freezeType}) مع إشعار آمن للمواطن وحفظ الرصيد.` });
      await openProfile(profile.citizen.id);
      await loadAll();
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'فشل التقييد.' });
    }
  };

  const handleLiftRestriction = async (restrictionId: string) => {
    try {
      const headers = await getAuthHeaders();
      await parseApiJson(
        await fetch(`/api/admin/nabd/v2/restrictions/${restrictionId}/lift`, {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ reason: 'رفع القيد بعد المراجعة' }),
        })
      );
      setNotice({ kind: 'success', text: 'تم رفع القيد وتفعيل الحساب.' });
      if (profile) await openProfile(profile.citizen.id);
      await loadAll();
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'تعذر رفع القيد.' });
    }
  };

  const handleGenerateStatement = async () => {
    if (!profile) return;
    try {
      const headers = await getAuthHeaders();
      const data = await parseApiJson<{ statement: { id: string; statementNumber: string } }>(
        await fetch(`/api/admin/nabd/v2/citizens/${profile.citizen.id}/statements`, {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ currency: stmtCur, dateFrom: stmtFrom, dateTo: stmtTo, mode: stmtMode, includeStamp: true, includeSignature: true }),
        })
      );
      setNotice({ kind: 'success', text: `تم إصدار كشف الحساب ${data.statement.statementNumber} بنجاح مع الختم وQR.` });
      await openProfile(profile.citizen.id);
      await loadAll();
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'تعذر إصدار الكشف.' });
    }
  };

  const handleDownloadAuthenticatedFile = async (url: string, filename: string) => {
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(url, { headers });
      if (!res.ok) throw new Error('تعذر تحميل الملف.');
      const blob = await res.blob();
      const href = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = href;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(href);
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'فشل التحميل.' });
    }
  };

  const handleOpenDeletionWizard = async (citizenId: string) => {
    try {
      const headers = await getAuthHeaders();
      const data = await parseApiJson<{ scan: BlockerScan }>(
        await fetch(`/api/admin/nabd/v2/citizens/${citizenId}/deletion-scan`, { headers })
      );
      setDeleteWizard({ citizenId, scan: data.scan });
      setDeleteReason('');
      setDeleteReauth(false);
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'تعذر فحص موانع الحذف.' });
    }
  };

  const handleExecuteDeletion = async () => {
    if (!deleteWizard) return;
    try {
      const headers = await getAuthHeaders();
      await parseApiJson(
        await fetch(`/api/admin/nabd/v2/citizens/${deleteWizard.citizenId}/delete`, {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ deletionMode: deleteMode, reason: deleteReason, reauthConfirmed: deleteReauth }),
        })
      );
      setNotice({ kind: 'success', text: `تم تنفيذ ${deleteMode} بنجاح مع أخذ نسخة احتياطية مشفرة والاحتفاظ بالقيود المالية.` });
      setDeleteWizard(null);
      setProfile(null);
      await loadAll();
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'تم منع الحذف.' });
    }
  };

  const handleIssueCardForCitizen = async (citizenId: string, currency: string) => {
    try {
      const headers = await getAuthHeaders();
      await parseApiJson(
        await fetch('/api/admin/nabd/v2/cards/issue', {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ citizenId, currency }),
        })
      );
      setNotice({ kind: 'success', text: `تم إصدار بطاقة افتراضية (${currency}) للمواطن بنجاح.` });
      if (profile) await openProfile(profile.citizen.id);
      await loadAll();
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'تعذر إصدار البطاقة.' });
    }
  };

  const handleApproveCard = async (cardId: string) => {
    try {
      const headers = await getAuthHeaders();
      await parseApiJson(await fetch(`/api/admin/nabd/v2/cards/${cardId}/approve`, { method: 'POST', headers }));
      setNotice({ kind: 'success', text: 'تم اعتماد وإصدار البطاقة بنجاح.' });
      await loadAll();
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'تعذر اعتماد البطاقة.' });
    }
  };

  const handleSaveFee = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const headers = await getAuthHeaders();
      await parseApiJson(
        await fetch('/api/admin/nabd/v2/fees', {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ruleCode: feeForm.ruleCode || `FEE_${Date.now()}`,
            opType: feeForm.opType,
            currency: feeForm.currency,
            percentBps: Number(feeForm.percentBps),
            fixedMinor: Number(feeForm.fixedMinor),
            minMinor: Number(feeForm.minMinor),
            maxMinor: feeForm.maxMinor ? Number(feeForm.maxMinor) : undefined,
            active: true,
          }),
        })
      );
      setNotice({ kind: 'success', text: 'تم حفظ قاعدة العمولة بنجاح.' });
      await loadAll();
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'تعذر حفظ القاعدة.' });
    }
  };

  const handleCreateProgram = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const headers = await getAuthHeaders();
      await parseApiJson(
        await fetch('/api/admin/nabd/v2/aid/programs', {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify(progForm),
        })
      );
      setNotice({ kind: 'success', text: 'تم إنشاء برنامج المساعدات.' });
      setProgForm({ ...progForm, nameAr: '' });
      await loadAll();
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'تعذر إنشاء البرنامج.' });
    }
  };

  const handleExcelFileSelect = (file?: File) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || '');
      setImportBase64(res.includes(',') ? res.split(',')[1] : res);
      setImportReport(null);
    };
    reader.readAsDataURL(file);
  };

  const handleRunExcelImport = async (commit: boolean) => {
    if (!importBase64) return setNotice({ kind: 'error', text: 'يرجى اختيار ملف Excel (.xlsx) أولاً.' });
    try {
      const headers = await getAuthHeaders();
      const data = await parseApiJson<{ report: ExcelReport }>(
        await fetch('/api/admin/nabd/v2/aid/excel-import', {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ fileBase64: importBase64, programId: importProgramId || undefined, commit }),
        })
      );
      setImportReport(data.report);
      setNotice({
        kind: 'success',
        text: commit
          ? `تم استيراد ${data.report.committedCount} سجل مستفيد بدون تكرار!`
          : `تقرير الفحص: ${data.report.validCount} صالح · ${data.report.duplicateDbCount + data.report.duplicateInFileCount} مكرر · ${data.report.rejectedCount} مرفوض.`,
      });
      if (commit) await loadAll();
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'فشل تحليل ملف Excel.' });
    }
  };

  const handleStampUpload = (file?: File) => {
    if (!file) return;
    if (file.type !== 'image/png') {
      return setNotice({ kind: 'error', text: 'يجب رفع الختم بصيغة PNG شفافة فقط.' });
    }
    const reader = new FileReader();
    reader.onload = () => {
      setBranding((prev) => ({ ...prev, officialStampPngDataUrl: String(reader.result || '') }));
    };
    reader.readAsDataURL(file);
  };

  const handleSaveBranding = async () => {
    try {
      const headers = await getAuthHeaders();
      await parseApiJson(
        await fetch('/api/admin/nabd/v2/branding', {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify(branding),
        })
      );
      setNotice({ kind: 'success', text: 'تم حفظ الهوية والختم الرسمي لنبض كاش بنجاح — سيظهر تلقائياً على جميع كشوف الحساب PDF.' });
      await loadAll();
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'فشل حفظ الختم.' });
    }
  };

  const navItems: Array<{ id: V2Section; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'dashboard', label: '1. الرئيسية', icon: Home },
    { id: 'citizens', label: '2. إدارة المواطنين', icon: Users },
    { id: 'frozen', label: '3. الحسابات المجمدة', icon: Ban },
    { id: 'cards', label: '4. البطاقات الافتراضية', icon: CreditCard },
    { id: 'transactions', label: '5. الحركات المالية', icon: Activity },
    { id: 'statements', label: '6. كشوف الحسابات PDF', icon: FileText },
    { id: 'fees', label: '7. إعدادات العمولات (0.00)', icon: Percent },
    { id: 'aid_programs', label: '8. برامج المساعدات', icon: HandHeart },
    { id: 'beneficiaries', label: '9. الأسر المستفيدة', icon: UserCheck },
    { id: 'excel_import', label: '10. استيراد Excel', icon: FileSpreadsheet },
    { id: 'reports', label: '11. التقارير والتصدير', icon: BarChart3 },
    { id: 'documents', label: '12. مركز المستندات', icon: FolderOpen },
    { id: 'legacy_suite', label: '13. الموردون/الخدمات/التجار', icon: Plug },
    { id: 'rbac', label: '14. الصلاحيات RBAC', icon: KeyRound },
    { id: 'audit', label: '15. سجل التدقيق', icon: ShieldCheck },
    { id: 'branding', label: '16. الهوية والختم الرسمي', icon: Settings },
  ];

  const rbacRoles = [
    { code: 'SUPER_ADMIN', label: 'المدير الأعلى', scope: 'صلاحيات كاملة بما فيها الحذف المتعدد المراحل والختم الرسمي والأسرار.' },
    { code: 'SYSTEM_ADMIN', label: 'مدير النظام', scope: 'إدارة الإعدادات، الصلاحيات، التكاملات، وسجل التدقيق.' },
    { code: 'FINANCE_MANAGER', label: 'المدير المالي', scope: 'المحافظ، القيود، كشوف الحساب، العمولات، والتقارير المالية.' },
    { code: 'CITIZENS_OFFICER', label: 'مسؤول المواطنين', scope: 'بحث المواطنين، ملف 360°، تعديل البيانات، وطلبات التجميد.' },
    { code: 'AID_OFFICER', label: 'مسؤول المساعدات', scope: 'البرامج، استيراد Excel مع منع التكرار، المراجعة والصرف.' },
    { code: 'TRANSFERS_OFFICER', label: 'مسؤول التحويلات', scope: 'مراقبة التحويلات الداخلية المجانية وإدارة القيود.' },
    { code: 'REPORTS_OFFICER', label: 'مسؤول التقارير', scope: 'تصدير تقارير Excel/PDF وكشوف الحسابات الرسمية.' },
    { code: 'SUPPORT_OFFICER', label: 'مسؤول الدعم', scope: 'الرد على التذاكر وعرض الحالة الأساسية دون تعديل الأرصدة.' },
  ];

  return (
    <div className="space-y-5" dir="rtl">
      {/* Top Luxury Brand Bar */}
      <div className="rounded-3xl nabd-gradient-royal text-white p-5 flex flex-wrap items-center justify-between gap-4 shadow-lg">
        <div className="flex items-center gap-3">
          <NabdLogo size="md" inverted />
          <div>
            <h2 className="text-lg font-extrabold">منظومة إدارة نبض كاش V2 المتقدمة</h2>
            <p className="text-xs text-purple-100">
              المواطنون 360° · البطاقات الافتراضية · كشوف PDF/QR والختم · التجميد والحذف الآمن · Excel
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {onNavigateLegacySection && (
            <button
              type="button"
              onClick={() => onNavigateLegacySection('usdt_tron')}
              className="px-3 py-2 rounded-xl bg-white/15 hover:bg-white/25 text-xs font-bold inline-flex items-center gap-1.5"
            >
              <Coins className="w-4 h-4" />
              <span>مركز USDT / TRON</span>
            </button>
          )}
          <button
            type="button"
            onClick={loadAll}
            className="px-3 py-2 rounded-xl bg-white text-[#4C1D95] text-xs font-extrabold inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            تحديث
          </button>
        </div>
      </div>

      {notice && (
        <div
          className={`p-3.5 rounded-2xl border text-xs font-bold flex items-center justify-between gap-3 ${
            notice.kind === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 text-emerald-800 dark:text-emerald-200'
              : 'bg-red-50 dark:bg-red-950/40 border-red-200 text-red-800 dark:text-red-200'
          }`}
        >
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)}><X className="w-4 h-4" /></button>
        </div>
      )}

      {/* Horizontal / Grid Section Nav */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = section === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setSection(item.id)}
              className={`p-2.5 rounded-xl border text-[11px] font-extrabold flex items-center gap-1.5 transition-all text-start ${
                active
                  ? 'bg-[#6D28D9] text-white border-[#6D28D9] shadow'
                  : 'bg-white dark:bg-[#1E1642] border-[#E5E7EB] dark:border-purple-400/20 text-[#2E1065] dark:text-slate-200 hover:border-[#7C3AED]'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </div>

      {/* 1. DASHBOARD */}
      {section === 'dashboard' && overview && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {[
              { label: 'إجمالي المواطنين', val: overview.totalCitizens, color: 'text-[#6D28D9]' },
              { label: 'حسابات نشطة', val: overview.activeCitizens, color: 'text-emerald-600' },
              { label: 'حسابات مجمدة/مقيدة', val: overview.frozenCount, color: 'text-red-600' },
              { label: 'طلبات البطاقات', val: overview.pendingCardRequests, color: 'text-amber-600' },
              { label: 'كشوف PDF صادرة', val: overview.totalStatements, color: 'text-[#0EA5E9]' },
              { label: 'إجمالي المستفيدين', val: overview.totalBeneficiaries, color: 'text-purple-700' },
            ].map((k) => (
              <div key={k.label} className="rounded-2xl bg-white dark:bg-[#1E1642] border border-[#E5E7EB] dark:border-purple-400/20 p-4 shadow-sm">
                <div className="text-[11px] text-[#64748B] font-bold">{k.label}</div>
                <div className={`text-2xl font-extrabold font-mono-tabular mt-1 ${k.color}`}>{k.val}</div>
              </div>
            ))}
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {(['ILS', 'USD', 'JOD', 'EGP'] as const).map((c) => (
              <div key={c} className="rounded-2xl bg-white dark:bg-[#1E1642] border border-[#E5E7EB] p-4">
                <div className="text-xs font-bold text-[#64748B]">إجمالي أرصدة {c}</div>
                <div className="text-lg font-extrabold font-mono-tabular text-[#2E1065] dark:text-white mt-1">
                  {fmt(overview.totalBalancesMinor[c], c)}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 2 & 3. CITIZENS + FROZEN */}
      {(section === 'citizens' || section === 'frozen') && (
        <div className="space-y-4">
          <div className="rounded-2xl bg-white dark:bg-[#1E1642] border border-[#E5E7EB] p-4 flex flex-wrap gap-3 items-center justify-between">
            <div className="flex flex-wrap gap-2 items-center flex-1">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-4 h-4 text-[#64748B] absolute top-1/2 -translate-y-1/2 right-3" />
                <input
                  value={searchQ}
                  onChange={(e) => setSearchQ(e.target.value)}
                  placeholder="بحث بالاسم، الهوية، الجوال، المحفظة NC-، أو المرجع..."
                  className="w-full min-h-[40px] pr-9 pl-3 rounded-xl border border-[#E5E7EB] bg-[#F7FAFC] dark:bg-[#0F0A29] text-xs"
                />
              </div>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="min-h-[40px] px-3 rounded-xl border border-[#E5E7EB] bg-[#F7FAFC] dark:bg-[#0F0A29] text-xs font-bold"
              >
                <option value="ALL">كل الحالات</option>
                <option value="ACTIVE">نشط</option>
                <option value="FROZEN">مجمد</option>
                <option value="TEMPORARILY_PAUSED">موقوف مؤقتاً</option>
                <option value="DISABLED">معطل تشغيلياً</option>
                <option value="ANONYMIZED">محذوف البيانات الشخصية</option>
              </select>
              <select
                value={aidFilter}
                onChange={(e) => setAidFilter(e.target.value)}
                className="min-h-[40px] px-3 rounded-xl border border-[#E5E7EB] bg-[#F7FAFC] dark:bg-[#0F0A29] text-xs font-bold"
              >
                <option value="ALL">المساعدات: الكل</option>
                <option value="true">لديه مساعدة</option>
                <option value="false">بدون مساعدة</option>
              </select>
            </div>
            <button
              type="button"
              onClick={() => setAddModalOpen(true)}
              className="min-h-[40px] px-4 rounded-xl bg-[#6D28D9] text-white text-xs font-extrabold inline-flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" />
              إضافة مواطن جديد
            </button>
          </div>

          <div className="rounded-2xl bg-white dark:bg-[#1E1642] border border-[#E5E7EB] overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead className="bg-purple-50 dark:bg-purple-950/40 text-[#4C1D95] dark:text-purple-200 font-extrabold">
                <tr>
                  <th className="p-3">المواطن</th>
                  <th className="p-3">المحفظة</th>
                  <th className="p-3">الهوية</th>
                  <th className="p-3">الجوال</th>
                  <th className="p-3">ILS</th>
                  <th className="p-3">USD</th>
                  <th className="p-3">الحالة</th>
                  <th className="p-3">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E7EB] dark:divide-white/10">
                {citizens
                  .filter((c) => section !== 'frozen' || c.status === 'FROZEN' || c.status === 'TEMPORARILY_PAUSED')
                  .map((c) => (
                    <tr key={c.id} className="hover:bg-purple-50/40 dark:hover:bg-white/5">
                      <td className="p-3 font-bold">{c.fullNameQuad}</td>
                      <td className="p-3 font-mono-tabular text-[#6D28D9] font-bold">{c.walletNumber}</td>
                      <td className="p-3 font-mono-tabular">{c.nationalIdNormalized}</td>
                      <td className="p-3 font-mono-tabular" dir="ltr">{c.phoneE164}</td>
                      <td className="p-3 font-mono-tabular">{fmt(c.balancesMinor.ILS, 'ILS')}</td>
                      <td className="p-3 font-mono-tabular">{fmt(c.balancesMinor.USD, 'USD')}</td>
                      <td className="p-3">
                        <span className={`px-2 py-0.5 rounded-lg font-bold text-[10px] ${
                          c.status === 'ACTIVE' ? 'bg-emerald-100 text-emerald-800'
                          : c.status === 'FROZEN' || c.status === 'TEMPORARILY_PAUSED' ? 'bg-red-100 text-red-800'
                          : 'bg-slate-200 text-slate-700'
                        }`}>
                          {c.status}
                        </span>
                      </td>
                      <td className="p-3 flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => openProfile(c.id)}
                          className="px-2.5 py-1.5 rounded-lg bg-[#6D28D9] text-white font-bold"
                        >
                          ملف 360°
                        </button>
                      </td>
                    </tr>
                  ))}
                {citizens.length === 0 && (
                  <tr><td colSpan={8} className="p-8 text-center text-[#64748B]">لا توجد سجلات مواطنين مطابقة.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 4. VIRTUAL CARDS QUEUE */}
      {section === 'cards' && (
        <div className="rounded-2xl bg-white dark:bg-[#1E1642] border border-[#E5E7EB] overflow-x-auto">
          <table className="w-full text-xs text-right">
            <thead className="bg-purple-50 text-[#4C1D95] font-extrabold">
              <tr>
                <th className="p-3">حامل البطاقة</th>
                <th className="p-3">العملة</th>
                <th className="p-3">رقم البطاقة</th>
                <th className="p-3">الرصيد</th>
                <th className="p-3">الحالة</th>
                <th className="p-3">إجراء</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB]">
              {allCards.map((k) => (
                <tr key={k.id}>
                  <td className="p-3 font-bold">{k.cardHolderName}</td>
                  <td className="p-3 font-mono-tabular font-bold">{k.currency}</td>
                  <td className="p-3 font-mono-tabular" dir="ltr">{k.maskedPan}</td>
                  <td className="p-3 font-mono-tabular">{fmt(k.balanceMinor, k.currency)}</td>
                  <td className="p-3 font-bold">{k.status}</td>
                  <td className="p-3">
                    {k.status === 'REQUESTED' && (
                      <button type="button" onClick={() => handleApproveCard(k.id)} className="px-3 py-1 rounded-lg bg-emerald-600 text-white font-bold">
                        اعتماد وإصدار
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {allCards.length === 0 && (
                <tr><td colSpan={6} className="p-8 text-center text-[#64748B]">لا توجد بطاقات افتراضية بعد.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* 5. TRANSACTIONS */}
      {section === 'transactions' && (
        <div className="rounded-2xl bg-white dark:bg-[#1E1642] border border-[#E5E7EB] overflow-x-auto">
          <table className="w-full text-xs text-right">
            <thead className="bg-purple-50 text-[#4C1D95] font-extrabold">
              <tr>
                <th className="p-3">المرجع</th>
                <th className="p-3">المحفظة</th>
                <th className="p-3">النوع</th>
                <th className="p-3">المبلغ</th>
                <th className="p-3">العمولة</th>
                <th className="p-3">الوصف</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB]">
              {txs.map((t) => (
                <tr key={t.id}>
                  <td className="p-3 font-mono-tabular font-bold">{t.referenceNo}</td>
                  <td className="p-3 font-mono-tabular">{t.walletNumber}</td>
                  <td className="p-3">{t.opType}</td>
                  <td className={`p-3 font-mono-tabular font-bold ${t.direction === 'CREDIT' ? 'text-emerald-600' : 'text-red-600'}`}>
                    {t.direction === 'CREDIT' ? '+' : '-'}{fmt(t.amountMinor, t.currency)}
                  </td>
                  <td className="p-3 font-mono-tabular">{fmt(t.feeMinor, t.currency)}</td>
                  <td className="p-3">{t.descriptionAr}</td>
                </tr>
              ))}
              {txs.length === 0 && <tr><td colSpan={6} className="p-8 text-center text-[#64748B]">لا توجد حركات مالية بعد.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {/* 6. STATEMENTS */}
      {section === 'statements' && (
        <div className="rounded-2xl bg-white dark:bg-[#1E1642] border border-[#E5E7EB] p-5 text-xs space-y-3">
          <p className="font-bold text-[#4C1D95]">افتح أي ملف مواطن (ملف 360°) لإصدار كشف حساب رسمي PDF مختوم مع رمز QR، أو استعرض الكشوف الصادرة من مركز المستندات.</p>
          <button type="button" onClick={() => setSection('citizens')} className="px-4 py-2 rounded-xl bg-[#6D28D9] text-white font-bold">
            الانتقال إلى إدارة المواطنين
          </button>
        </div>
      )}

      {/* 7. FEES & COMMISSIONS (ZERO-FEE INTERNAL TRANSFER LOCK) */}
      {section === 'fees' && (
        <div className="space-y-4">
          <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-4 text-xs text-emerald-900 font-bold flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 shrink-0" />
            قاعدة إلزامية مفعّلة على مستوى الخادم وقاعدة البيانات: رسوم التحويل الداخلي بين محافظ نبض كاش = 0.00 دائماً ولا يمكن زيادتها.
          </div>

          <form onSubmit={handleSaveFee} className="rounded-2xl bg-white dark:bg-[#1E1642] border border-[#E5E7EB] p-4 grid grid-cols-2 sm:grid-cols-6 gap-2.5 items-end text-xs">
            <input placeholder="رمز القاعدة" value={feeForm.ruleCode} onChange={(e) => setFeeForm({ ...feeForm, ruleCode: e.target.value })} className="p-2 rounded-xl border border-[#E5E7EB]" />
            <select value={feeForm.opType} onChange={(e) => setFeeForm({ ...feeForm, opType: e.target.value })} className="p-2 rounded-xl border border-[#E5E7EB]">
              <option value="WITHDRAWAL">WITHDRAWAL</option>
              <option value="DEPOSIT">DEPOSIT</option>
              <option value="EXTERNAL_TRANSFER">EXTERNAL_TRANSFER</option>
              <option value="SERVICE_PURCHASE">SERVICE_PURCHASE</option>
              <option value="MERCHANT_PAYMENT">MERCHANT_PAYMENT</option>
              <option value="INTERNAL_TRANSFER">INTERNAL_TRANSFER (0.00)</option>
            </select>
            <select value={feeForm.currency} onChange={(e) => setFeeForm({ ...feeForm, currency: e.target.value })} className="p-2 rounded-xl border border-[#E5E7EB]">
              <option value="ILS">ILS</option><option value="USD">USD</option><option value="JOD">JOD</option><option value="EGP">EGP</option>
            </select>
            <input placeholder="نسبة bps (100=1%)" value={feeForm.percentBps} onChange={(e) => setFeeForm({ ...feeForm, percentBps: e.target.value })} className="p-2 rounded-xl border border-[#E5E7EB]" />
            <input placeholder="ثابت (وحدة فرعية)" value={feeForm.fixedMinor} onChange={(e) => setFeeForm({ ...feeForm, fixedMinor: e.target.value })} className="p-2 rounded-xl border border-[#E5E7EB]" />
            <button type="submit" className="p-2 rounded-xl bg-[#6D28D9] text-white font-extrabold">حفظ القاعدة</button>
          </form>

          <div className="rounded-2xl bg-white dark:bg-[#1E1642] border border-[#E5E7EB] overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead className="bg-purple-50 text-[#4C1D95] font-extrabold">
                <tr><th className="p-3">الرمز</th><th className="p-3">نوع العملية</th><th className="p-3">العملة</th><th className="p-3">النسبة %</th><th className="p-3">ثابت</th><th className="p-3">ملاحظة</th></tr>
              </thead>
              <tbody className="divide-y divide-[#E5E7EB]">
                {feeRules.map((r) => (
                  <tr key={r.id}>
                    <td className="p-3 font-mono-tabular font-bold">{r.ruleCode}</td>
                    <td className="p-3">{r.opType}</td>
                    <td className="p-3 font-mono-tabular">{r.currency}</td>
                    <td className="p-3 font-mono-tabular">{(r.percentBps / 100).toFixed(2)}%</td>
                    <td className="p-3 font-mono-tabular">{fmt(r.fixedMinor, r.currency)}</td>
                    <td className="p-3 text-[#64748B]">{r.noteAr}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 8. AID PROGRAMS */}
      {section === 'aid_programs' && (
        <div className="space-y-4">
          <form onSubmit={handleCreateProgram} className="rounded-2xl bg-white dark:bg-[#1E1642] border border-[#E5E7EB] p-4 grid grid-cols-1 sm:grid-cols-6 gap-2.5 text-xs">
            <input required placeholder="اسم البرنامج" value={progForm.nameAr} onChange={(e) => setProgForm({ ...progForm, nameAr: e.target.value })} className="p-2 rounded-xl border border-[#E5E7EB] sm:col-span-2" />
            <input placeholder="نوع المساعدة" value={progForm.aidType} onChange={(e) => setProgForm({ ...progForm, aidType: e.target.value })} className="p-2 rounded-xl border border-[#E5E7EB]" />
            <select value={progForm.currency} onChange={(e) => setProgForm({ ...progForm, currency: e.target.value })} className="p-2 rounded-xl border border-[#E5E7EB]">
              <option value="ILS">ILS</option><option value="USD">USD</option><option value="JOD">JOD</option><option value="EGP">EGP</option>
            </select>
            <input placeholder="الميزانية" value={progForm.budgetTotal} onChange={(e) => setProgForm({ ...progForm, budgetTotal: e.target.value })} className="p-2 rounded-xl border border-[#E5E7EB]" />
            <button type="submit" className="p-2 rounded-xl bg-[#6D28D9] text-white font-extrabold">إنشاء برنامج</button>
          </form>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {programs.map((p) => (
              <div key={p.id} className="rounded-2xl bg-white dark:bg-[#1E1642] border border-[#E5E7EB] p-4 text-xs space-y-1">
                <div className="flex justify-between font-extrabold text-[#2E1065] dark:text-white">
                  <span>{p.nameAr}</span><span className="font-mono-tabular text-[#6D28D9]">{p.programCode}</span>
                </div>
                <div className="text-[#64748B]">المصروف: {fmt(p.budgetDisbursedMinor, p.currency)} / {fmt(p.budgetTotalMinor, p.currency)}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 9. BENEFICIARIES */}
      {section === 'beneficiaries' && (
        <div className="rounded-2xl bg-white dark:bg-[#1E1642] border border-[#E5E7EB] overflow-x-auto">
          <table className="w-full text-xs text-right">
            <thead className="bg-purple-50 text-[#4C1D95] font-extrabold">
              <tr><th className="p-3">الاسم</th><th className="p-3">الهوية</th><th className="p-3">الجوال</th><th className="p-3">المبلغ</th><th className="p-3">الحالة</th><th className="p-3">إجراء</th></tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB]">
              {beneficiaries.map((b) => (
                <tr key={b.id}>
                  <td className="p-3 font-bold">{b.fullNameQuad}</td>
                  <td className="p-3 font-mono-tabular">{b.nationalIdNormalized}</td>
                  <td className="p-3 font-mono-tabular" dir="ltr">{b.phoneE164}</td>
                  <td className="p-3 font-mono-tabular">{fmt(b.approvedAmountMinor, b.currency)}</td>
                  <td className="p-3 font-bold">{b.status}</td>
                  <td className="p-3 flex gap-1.5">
                    {b.status === 'REGISTERED' && (
                      <button
                        type="button"
                        onClick={async () => {
                          const headers = await getAuthHeaders();
                          await fetch(`/api/admin/nabd/v2/aid/beneficiaries/${b.id}/status`, {
                            method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'APPROVED' }),
                          });
                          await loadAll();
                        }}
                        className="px-2.5 py-1 rounded-lg bg-[#6D28D9] text-white font-bold"
                      >
                        اعتماد
                      </button>
                    )}
                    {b.status === 'APPROVED' && programs[0] && (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            const headers = await getAuthHeaders();
                            await parseApiJson(await fetch('/api/admin/nabd/v2/aid/disburse', {
                              method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
                              body: JSON.stringify({ programId: b.programId || programs[0].id, beneficiaryId: b.id }),
                            }));
                            setNotice({ kind: 'success', text: 'تم الصرف الفعلي وإضافة الرصيد للمحفظة.' });
                            await loadAll();
                          } catch (err) {
                            setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'تعذر الصرف.' });
                          }
                        }}
                        className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-bold"
                      >
                        صرف فعلي
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {beneficiaries.length === 0 && <tr><td colSpan={6} className="p-8 text-center text-[#64748B]">لا توجد أسر مستفيدة مستوردة بعد.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {/* 10. EXCEL IMPORT WITH DEDUPLICATION */}
      {section === 'excel_import' && (
        <div className="rounded-2xl bg-white dark:bg-[#1E1642] border border-[#E5E7EB] p-5 space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-extrabold text-[#2E1065] dark:text-white">استيراد المستفيدين من Excel مع منع التكرار</h3>
              <p className="text-[#64748B] mt-0.5">يفحص تكرار رقم الهوية ورقم الجوال داخل الملف وقاعدة البيانات ويعرض تقريراً قبل الحفظ النهائي.</p>
            </div>
            <a
              href="/api/admin/nabd/v2/aid/excel-template"
              className="px-4 py-2.5 rounded-xl bg-emerald-600 text-white font-extrabold inline-flex items-center gap-1.5"
            >
              <Download className="w-4 h-4" />
              تحميل نموذج Excel الرسمي (.xlsx)
            </a>
          </div>

          <div className="flex flex-wrap gap-3 items-center">
            <input type="file" accept=".xlsx,.xls,.csv" onChange={(e) => handleExcelFileSelect(e.target.files?.[0])} className="text-xs" />
            <select value={importProgramId} onChange={(e) => setImportProgramId(e.target.value)} className="p-2 rounded-xl border border-[#E5E7EB]">
              <option value="">ربط ببرنامج (اختياري)</option>
              {programs.map((p) => <option key={p.id} value={p.id}>{p.nameAr}</option>)}
            </select>
            <button type="button" onClick={() => handleRunExcelImport(false)} className="px-4 py-2 rounded-xl bg-[#0EA5E9] text-white font-bold">
              فحص وتدقيق فقط (Dry-Run)
            </button>
            <button type="button" onClick={() => handleRunExcelImport(true)} className="px-4 py-2 rounded-xl bg-[#6D28D9] text-white font-bold">
              اعتماد واستيراد الصالح فقط
            </button>
          </div>

          {importReport && (
            <div className="space-y-3 pt-2">
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-center font-bold">
                <div className="p-2.5 rounded-xl bg-slate-100">الإجمالي: {importReport.totalRows}</div>
                <div className="p-2.5 rounded-xl bg-emerald-100 text-emerald-800">صالح: {importReport.validCount}</div>
                <div className="p-2.5 rounded-xl bg-amber-100 text-amber-800">مكرر ملف/قاعدة: {importReport.duplicateInFileCount + importReport.duplicateDbCount}</div>
                <div className="p-2.5 rounded-xl bg-purple-100 text-purple-800">مراجعة: {importReport.needsReviewCount}</div>
                <div className="p-2.5 rounded-xl bg-red-100 text-red-800">مرفوض: {importReport.rejectedCount}</div>
              </div>
              <div className="max-h-60 overflow-y-auto border border-[#E5E7EB] rounded-xl divide-y divide-[#E5E7EB]">
                {importReport.rows.map((r) => (
                  <div key={r.rowNumber} className="p-2.5 flex justify-between gap-2">
                    <span>سطر {r.rowNumber}: <strong>{r.fullNameQuad}</strong> ({r.nationalIdNormalized})</span>
                    <span className="font-bold text-[#6D28D9]">{r.verdict} — {r.reasonAr}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 11. REPORTS EXPORT */}
      {section === 'reports' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {[
            { type: 'citizens', label: 'تقرير المواطنين والأرصدة' },
            { type: 'frozen', label: 'تقرير الحسابات المجمدة' },
            { type: 'beneficiaries', label: 'تقرير الأسر المستفيدة' },
            { type: 'aid', label: 'تقرير برامج المساعدات' },
            { type: 'operations', label: 'تقرير الحركات المالية' },
            { type: 'commissions', label: 'تقرير الرسوم والعمولات' },
          ].map((rep) => (
            <button
              key={rep.type}
              type="button"
              onClick={() => handleDownloadAuthenticatedFile(`/api/admin/nabd/v2/reports/${rep.type}/xlsx`, `NABD-CASH-${rep.type}.xlsx`)}
              className="p-4 rounded-2xl bg-white dark:bg-[#1E1642] border border-[#E5E7EB] hover:border-[#6D28D9] flex items-center justify-between text-xs font-extrabold"
            >
              <span>{rep.label}</span>
              <Download className="w-4 h-4 text-[#6D28D9]" />
            </button>
          ))}
        </div>
      )}

      {/* 12. DOCUMENTS CENTER */}
      {section === 'documents' && (
        <div className="rounded-2xl bg-white dark:bg-[#1E1642] border border-[#E5E7EB] divide-y divide-[#E5E7EB] text-xs">
          {docs.length === 0 ? (
            <div className="p-8 text-center text-[#64748B]">لا توجد مستندات مؤرشفة بعد.</div>
          ) : (
            docs.map((d) => (
              <div key={d.id} className="p-4 flex items-center justify-between gap-3">
                <div>
                  <div className="font-extrabold">{d.titleAr}</div>
                  <div className="text-[#64748B] font-mono-tabular">{d.docType} · {d.referenceNo}</div>
                </div>
                {d.storagePath.endsWith('/pdf') && (
                  <button
                    type="button"
                    onClick={() => handleDownloadAuthenticatedFile(d.storagePath, `${d.referenceNo || d.id}.pdf`)}
                    className="px-3 py-1.5 rounded-lg bg-[#6D28D9] text-white font-bold"
                  >
                    تحميل PDF
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* 13. LEGACY V1 SUITE (Providers, Services, Payment Gateways, Merchant API) */}
      {section === 'legacy_suite' && <NabdAdminSuite />}

      {/* 14. RBAC ROLES MATRIX */}
      {section === 'rbac' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {rbacRoles.map((r) => (
            <div key={r.code} className="rounded-2xl bg-white dark:bg-[#1E1642] border border-[#E5E7EB] p-4 space-y-1.5 text-xs">
              <div className="font-extrabold text-[#6D28D9]">{r.label}</div>
              <div className="font-mono-tabular text-[10px] text-[#64748B]">{r.code}</div>
              <p className="text-[#334155] dark:text-slate-300 leading-relaxed">{r.scope}</p>
            </div>
          ))}
        </div>
      )}

      {/* 15. AUDIT LOGS */}
      {section === 'audit' && (
        <div className="rounded-2xl bg-white dark:bg-[#1E1642] border border-[#E5E7EB] divide-y divide-[#E5E7EB] text-xs">
          {auditLogs.map((a) => (
            <div key={a.id} className="p-3.5 flex flex-wrap justify-between gap-2">
              <div><strong className="text-[#6D28D9]">{a.action}</strong> — {a.detail}</div>
              <div className="font-mono-tabular text-[#64748B]">{a.actorRole} · {a.createdAt.slice(0, 19).replace('T', ' ')}</div>
            </div>
          ))}
          {auditLogs.length === 0 && <div className="p-8 text-center text-[#64748B]">سجل التدقيق فارغ حالياً.</div>}
        </div>
      )}

      {/* 16. BRANDING & OFFICIAL TRANSPARENT PNG STAMP */}
      {section === 'branding' && (
        <div className="rounded-2xl bg-white dark:bg-[#1E1642] border border-[#E5E7EB] p-5 space-y-4 text-xs max-w-2xl">
          <h3 className="text-sm font-extrabold text-[#2E1065] dark:text-white">إعدادات الهوية والختم الرسمي الشفاف لكشوف الحساب</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input value={branding.companyNameAr} onChange={(e) => setBranding({ ...branding, companyNameAr: e.target.value })} placeholder="اسم الشركة" className="p-2.5 rounded-xl border border-[#E5E7EB]" />
            <input value={branding.supportPhone} onChange={(e) => setBranding({ ...branding, supportPhone: e.target.value })} placeholder="هاتف الدعم" className="p-2.5 rounded-xl border border-[#E5E7EB]" />
          </div>
          <div className="p-4 rounded-2xl border border-dashed border-purple-300 space-y-2">
            <label className="font-bold flex items-center gap-2"><Upload className="w-4 h-4 text-[#6D28D9]" /> رفع صورة الختم الرسمي (PNG شفافة)</label>
            <input type="file" accept="image/png" onChange={(e) => handleStampUpload(e.target.files?.[0])} />
            {branding.officialStampPngDataUrl && (
              <img src={branding.officialStampPngDataUrl} alt="الختم الرسمي" className="h-24 w-24 object-contain mt-2 border rounded-xl p-1 bg-white" />
            )}
          </div>
          <button type="button" onClick={handleSaveBranding} className="px-5 py-2.5 rounded-xl bg-[#6D28D9] text-white font-extrabold">
            حفظ الهوية والختم الرسمي
          </button>
        </div>
      )}

      {/* ADD CITIZEN MODAL */}
      {addModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-4">
          <form onSubmit={handleCreateCitizen} className="w-full max-w-md rounded-3xl bg-white dark:bg-[#1E1642] p-6 space-y-3 text-xs shadow-2xl">
            <div className="flex justify-between items-center">
              <h4 className="font-extrabold text-sm text-[#2E1065] dark:text-white">إضافة مواطن جديد (فحص تفرد الهوية والجوال)</h4>
              <button type="button" onClick={() => setAddModalOpen(false)}><X className="w-5 h-5" /></button>
            </div>
            <input required placeholder="الاسم الرباعي الكامل" value={newCitizen.fullNameQuad} onChange={(e) => setNewCitizen({ ...newCitizen, fullNameQuad: e.target.value })} className="w-full p-2.5 rounded-xl border border-[#E5E7EB]" />
            <input required placeholder="رقم الهوية (فريد)" value={newCitizen.nationalId} onChange={(e) => setNewCitizen({ ...newCitizen, nationalId: e.target.value })} className="w-full p-2.5 rounded-xl border border-[#E5E7EB]" />
            <input required placeholder="رقم الجوال (مثال 0591234567)" value={newCitizen.phone} onChange={(e) => setNewCitizen({ ...newCitizen, phone: e.target.value })} className="w-full p-2.5 rounded-xl border border-[#E5E7EB]" />
            <input placeholder="المحافظة" value={newCitizen.governorate} onChange={(e) => setNewCitizen({ ...newCitizen, governorate: e.target.value })} className="w-full p-2.5 rounded-xl border border-[#E5E7EB]" />
            <input placeholder="البريد الإلكتروني (اختياري)" value={newCitizen.email} onChange={(e) => setNewCitizen({ ...newCitizen, email: e.target.value })} className="w-full p-2.5 rounded-xl border border-[#E5E7EB]" />
            <button type="submit" className="w-full py-2.5 rounded-xl bg-[#6D28D9] text-white font-extrabold">حفظ الملف</button>
          </form>
        </div>
      )}

      {/* 360° CITIZEN PROFILE DRAWER */}
      {profile && (
        <div className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-4" onClick={() => setProfile(null)}>
          <div className="w-full max-w-4xl max-h-[90vh] overflow-y-auto rounded-3xl bg-white dark:bg-[#1E1642] p-6 space-y-5 text-xs shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex justify-between items-start gap-3 border-b border-[#E5E7EB] pb-3">
              <div>
                <h3 className="text-lg font-extrabold text-[#2E1065] dark:text-white">{profile.citizen.fullNameQuad}</h3>
                <div className="font-mono-tabular text-[#64748B]">
                  {profile.citizen.walletNumber} · {profile.citizen.customerCode} · {profile.citizen.nationalIdNormalized} · {profile.citizen.phoneE164} · <strong>{profile.citizen.status}</strong>
                </div>
              </div>
              <button type="button" onClick={() => setProfile(null)}><X className="w-5 h-5" /></button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {(['ILS', 'USD', 'JOD', 'EGP'] as const).map((c) => (
                <div key={c} className="p-3 rounded-xl bg-purple-50 dark:bg-purple-950/40 font-mono-tabular">
                  <div className="text-[10px] text-[#64748B]">{c}</div>
                  <div className="font-extrabold text-sm">{fmt(profile.citizen.balancesMinor[c], c)}</div>
                </div>
              ))}
            </div>

            {/* Deposit / Withdraw + Virtual Card Issuance */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="p-3.5 rounded-2xl border border-[#E5E7EB] space-y-2">
                <div className="font-extrabold">إيداع / سحب مالي</div>
                <div className="flex gap-2">
                  <input type="number" step="any" value={depositAmt} onChange={(e) => setDepositAmt(e.target.value)} placeholder="المبلغ" className="flex-1 p-2 rounded-xl border border-[#E5E7EB]" />
                  <select value={depositCur} onChange={(e) => setDepositCur(e.target.value as typeof depositCur)} className="p-2 rounded-xl border border-[#E5E7EB]">
                    <option value="ILS">ILS</option><option value="USD">USD</option><option value="JOD">JOD</option><option value="EGP">EGP</option>
                  </select>
                </div>
                <div className="flex gap-2">
                  <button type="button" onClick={() => handleDepositOrWithdraw('deposit')} className="flex-1 py-2 rounded-xl bg-emerald-600 text-white font-bold">إيداع</button>
                  <button type="button" onClick={() => handleDepositOrWithdraw('withdraw')} className="flex-1 py-2 rounded-xl bg-red-600 text-white font-bold">سحب</button>
                </div>
              </div>

              <div className="p-3.5 rounded-2xl border border-[#E5E7EB] space-y-2">
                <div className="font-extrabold">تجميد وتقييد الحساب (Backend-Enforced)</div>
                <div className="flex gap-2">
                  <select value={freezeType} onChange={(e) => setFreezeType(e.target.value as typeof freezeType)} className="p-2 rounded-xl border border-[#E5E7EB]">
                    <option value="FULL">تجميد كلي</option>
                    <option value="TRANSFERS">إيقاف التحويلات</option>
                    <option value="WITHDRAWAL">إيقاف السحب</option>
                    <option value="PURCHASE">إيقاف الشراء</option>
                    <option value="DEPOSIT">إيقاف الإيداع</option>
                    <option value="TEMPORARY">إيقاف مؤقت</option>
                  </select>
                  <input value={freezeReason} onChange={(e) => setFreezeReason(e.target.value)} placeholder="السبب الداخلي" className="flex-1 p-2 rounded-xl border border-[#E5E7EB]" />
                </div>
                <button type="button" onClick={handleApplyRestriction} className="w-full py-2 rounded-xl bg-amber-600 text-white font-bold">تطبيق التقييد</button>
              </div>
            </div>

            {profile.activeRestrictions.length > 0 && (
              <div className="space-y-1.5">
                <div className="font-extrabold text-red-600">القيود النشطة حالياً:</div>
                {profile.activeRestrictions.map((r) => (
                  <div key={r.id} className="p-2.5 rounded-xl bg-red-50 flex justify-between items-center">
                    <span><strong>{r.restrictionType}</strong> — {r.reasonInternal}</span>
                    <button type="button" onClick={() => handleLiftRestriction(r.id)} className="px-3 py-1 rounded-lg bg-emerald-600 text-white font-bold">فك التجميد</button>
                  </div>
                ))}
              </div>
            )}

            {/* Statement Options & Issue Virtual Card */}
            <div className="p-3.5 rounded-2xl border border-[#E5E7EB] space-y-2">
              <div className="font-extrabold">إصدار كشف حساب رسمي PDF مع الختم ورمز QR</div>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                <select value={stmtCur} onChange={(e) => setStmtCur(e.target.value as typeof stmtCur)} className="p-2 rounded-xl border border-[#E5E7EB]">
                  <option value="ILS">ILS</option><option value="USD">USD</option><option value="JOD">JOD</option><option value="EGP">EGP</option>
                </select>
                <input type="date" value={stmtFrom} onChange={(e) => setStmtFrom(e.target.value)} className="p-2 rounded-xl border border-[#E5E7EB]" />
                <input type="date" value={stmtTo} onChange={(e) => setStmtTo(e.target.value)} className="p-2 rounded-xl border border-[#E5E7EB]" />
                <select value={stmtMode} onChange={(e) => setStmtMode(e.target.value as typeof stmtMode)} className="p-2 rounded-xl border border-[#E5E7EB]">
                  <option value="DETAILED">تفصيلي</option><option value="SUMMARY">مختصر</option>
                </select>
                <button type="button" onClick={handleGenerateStatement} className="py-2 rounded-xl bg-[#6D28D9] text-white font-bold">إصدار الكشف</button>
              </div>
              {profile.statements.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-2">
                  {profile.statements.slice(0, 4).map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => handleDownloadAuthenticatedFile(`/api/nabd/v2/statements/${st.id}/pdf`, `${st.statementNumber}.pdf`)}
                      className="px-3 py-1.5 rounded-lg bg-purple-100 text-[#4C1D95] font-bold"
                    >
                      PDF: {st.statementNumber} ({st.currency})
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E5E7EB] pt-3">
              <div className="flex flex-wrap gap-2">
                {(['ILS', 'USD', 'JOD', 'EGP'] as const).map((c) => (
                  <button key={c} type="button" onClick={() => handleIssueCardForCitizen(profile.citizen.id, c)} className="px-3 py-1.5 rounded-lg bg-sky-600 text-white font-bold">
                    + بطاقة {c}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => handleOpenDeletionWizard(profile.citizen.id)}
                className="px-4 py-2 rounded-xl bg-red-700 text-white font-extrabold inline-flex items-center gap-1.5"
              >
                <Trash2 className="w-4 h-4" />
                حذف / تعطيل الحساب الآمن (6 مراحل)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 6-STAGE SAFE ACCOUNT DELETION WIZARD */}
      {deleteWizard && (
        <div className="fixed inset-0 z-[60] bg-black/65 flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-3xl bg-white dark:bg-[#1E1642] p-6 space-y-4 text-xs shadow-2xl">
            <div className="flex justify-between items-center">
              <h4 className="font-extrabold text-sm text-red-700">معالج الحذف الآمن متعدد المراحل</h4>
              <button type="button" onClick={() => setDeleteWizard(null)}><X className="w-5 h-5" /></button>
            </div>
            <div className="p-3 rounded-xl bg-slate-100 dark:bg-white/5 space-y-1">
              <div><strong>العميل:</strong> {deleteWizard.scan.summary.fullNameQuad} ({deleteWizard.scan.summary.walletNumber})</div>
              <div><strong>الحركات المحتفظ بها محاسبياً:</strong> {deleteWizard.scan.summary.txCount} حركة (لن تُحذف أبداً)</div>
            </div>
            {!deleteWizard.scan.canDelete ? (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 space-y-1">
                <div className="font-extrabold">تم حظر الحذف لوجود موانع مالية غير مسوّاة:</div>
                {deleteWizard.scan.blockers.map((b) => (
                  <div key={b.code}>• {b.labelAr}: {b.detail}</div>
                ))}
              </div>
            ) : (
              <>
                <select value={deleteMode} onChange={(e) => setDeleteMode(e.target.value as typeof deleteMode)} className="w-full p-2.5 rounded-xl border border-[#E5E7EB]">
                  <option value="SOFT_DISABLE">تعطيل تشغيلي فقط (SOFT_DISABLE)</option>
                  <option value="PII_ERASURE">محو/تعتيم البيانات الشخصية مع إبقاء الدفتر المحاسبي (PII_ERASURE)</option>
                </select>
                <textarea value={deleteReason} onChange={(e) => setDeleteReason(e.target.value)} rows={3} placeholder="السبب الإداري الموثق للحذف..." className="w-full p-2.5 rounded-xl border border-[#E5E7EB]" />
                <label className="flex items-center gap-2 font-bold">
                  <input type="checkbox" checked={deleteReauth} onChange={(e) => setDeleteReauth(e.target.checked)} />
                  أؤكد إعادة المصادقة وأخذ نسخة احتياطية مشفرة قبل التنفيذ.
                </label>
                <button type="button" onClick={handleExecuteDeletion} className="w-full py-2.5 rounded-xl bg-red-700 text-white font-extrabold">
                  تنفيذ الحذف الآمن الآن
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
